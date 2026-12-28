#!/usr/bin/env bash
# Applies the reviewed patch and switches the single Compose service. No backup is created.
set -Eeuo pipefail
if [[ $# != 5 ]]; then
  echo 'Usage: deploy-pilot-candidate.sh APP_DIR STAGE_DIR PATCH CANDIDATE_IMAGE OLD_IMAGE' >&2
  exit 2
fi
APP=$(realpath "$1"); STAGE=$(realpath "$2"); PATCH=$(realpath "$3"); NEW=$4; OLD=$5
EXPECTED_NEW=sha256:8cd8a2cb3c4a418086db995f912b96bd99111cc4767b98a74887c0be7e8ab743
EXPECTED_OLD=sha256:1c24f8a092a67008d0bf169081420af4eb028b12e27f75cddbbeb0f0dec69d63
ROLLBACK=hotel-tv-rollback:pre-visual-20261228
TARGET=smart-hotel-tv-smart-hotel-tv
phase='проверка'
trap 'echo "Остановлено. Этап: $phase. Не повторяйте команду до выяснения состояния контейнера и исходников." >&2' ERR
[[ "$NEW" == "$EXPECTED_NEW" && "$OLD" == "$EXPECTED_OLD" ]]
cd "$APP"
printf '%s  %s\n' a35517bcb30009e8c24a419b92715b31b8e70ed1635556a084837b4490cc2799 "$PATCH" | sha256sum -c -
printf '%s  %s\n' 784045f4114edd65612fdb4874cc15dd382aa9b5aefeb3779c5668977e42dd33 docker-compose.yml | sha256sum -c -
docker image inspect "$NEW" >/dev/null
docker image inspect "$OLD" >/dev/null
if docker image inspect "$ROLLBACK" >/dev/null 2>&1; then
  [[ "$(docker image inspect --format '{{.Id}}' "$ROLLBACK")" == "$OLD" ]] || { echo 'Тег отката уже занят другим образом.' >&2; exit 1; }
fi
[[ "$(docker compose config --images)" == "$TARGET" ]]
COMPOSE_ID=$(docker compose ps -q smart-hotel-tv)
[[ -n "$COMPOSE_ID" && "$(docker inspect --format '{{.Id}}' "$COMPOSE_ID")" == "$(docker inspect --format '{{.Id}}' smart-hotel-tv)" ]]
export PILOT_APP="$APP" PILOT_OLD="$OLD" PILOT_TARGET="$TARGET"
# Compare effective Compose environment (including JWT_SECRET) to the live container, without printing values.
python3 - <<'PY'
import json, os, subprocess, sys

def get(*args):
    p = subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if p.returncode:
        print('Не удалось прочитать конфигурацию Compose или контейнера.', file=sys.stderr); sys.exit(1)
    return json.loads(p.stdout)

config = get('docker', 'compose', 'config', '--format', 'json')
container = get('docker', 'inspect', 'smart-hotel-tv')[0]
svc = config['services']['smart-hotel-tv']
current = dict(x.split('=', 1) for x in container['Config']['Env'] if '=' in x)
desired = svc.get('environment', {})
mismatch = [k for k, v in desired.items() if v is None or current.get(k) != str(v)]
if mismatch or not current.get('JWT_SECRET'):
    print('Переменные Compose отличаются от контейнера; значения не выводятся. Имена: ' + ', '.join(mismatch), file=sys.stderr); sys.exit(1)
labels = container['Config'].get('Labels') or {}
health = (container['State'].get('Health') or {}).get('Status')
if (container['Image'] != os.environ['PILOT_OLD'] or container['Config']['Image'] != os.environ['PILOT_TARGET'] or
    container['State']['Status'] != 'running' or health != 'healthy' or
    labels.get('com.docker.compose.project') != 'smart-hotel-tv' or labels.get('com.docker.compose.service') != 'smart-hotel-tv'):
    print('Образ, состояние или метки контейнера изменились.', file=sys.stderr); sys.exit(1)
mounts = container.get('Mounts', [])
if len(mounts) != 1 or mounts[0]['Type'] != 'bind' or mounts[0]['Destination'] != '/app/data' or os.path.realpath(mounts[0]['Source']) != os.path.realpath(os.path.join(os.environ['PILOT_APP'], 'data')) or not mounts[0]['RW']:
    print('Подключённые данные отличаются от ожидаемых.', file=sys.stderr); sys.exit(1)
expected_networks = {config['networks'][n]['name'] for n in (svc.get('networks') or {'default': {}})}
if set(container['NetworkSettings']['Networks']) != expected_networks:
    print('Сети контейнера отличаются от конфигурации Compose.', file=sys.stderr); sys.exit(1)
bindings = container['HostConfig'].get('PortBindings') or {}
ports = bindings.get('3001/tcp') or []
if set(bindings) != {'3001/tcp'} or len(ports) != 1 or ports[0].get('HostPort') != '3001' or ports[0].get('HostIp', '') not in ('', '0.0.0.0'):
    print('Публикация портов отличается от ожидаемой.', file=sys.stderr); sys.exit(1)
print('Текущие среда, контейнер, данные, сети и порт проверены; значения секретов не выводились.')
PY

git apply --check -p2 "$PATCH"
phase='патч исходников (работающий контейнер ещё не перезапущен)'
git apply -p2 "$PATCH"
# Refuse to launch if current sources differ from the exact staged source used for the tested image.
for item in src public server db scripts tests docs Dockerfile .dockerignore package.json package-lock.json index.html tsconfig.json vite.config.ts postcss.config.cjs tailwind.config.cjs Dockerfile.font-worker docker-compose.font-worker.yml; do
  diff -qr "$APP/$item" "$STAGE/$item"
done
phase='подготовка тегов образов (работающий контейнер ещё не перезапущен)'
docker image tag "$OLD" "$ROLLBACK"
docker image tag "$NEW" "$TARGET"
echo "Старый образ отмечен тегом $ROLLBACK."
phase='перезапуск Compose и миграция действующей базы'
docker compose up -d --no-build --pull never --no-deps smart-hotel-tv
[[ "$(docker inspect --format '{{.Image}}' smart-hotel-tv)" == "$NEW" ]]
ready=0
for attempt in $(seq 1 45); do
  health=$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' smart-hotel-tv 2>/dev/null || true)
  if [[ "$health" == healthy ]] && curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:3001/api/health >/dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
if [[ "$ready" != 1 ]]; then
  echo 'Сервис не стал healthy за 90 секунд. Не восстанавливайте старую базу и не повторяйте команду; пришлите вывод.' >&2
  docker compose ps
  exit 1
fi
docker exec smart-hotel-tv sh -c '[ "${FONT_UPLOADS_ENABLED:-0}" != 1 ]'
phase='завершено'
echo 'Новый образ работает, health OK. Загрузка пользовательских шрифтов выключена.'
echo "Тег старого образа: $ROLLBACK. Существующую резервную копию не изменяли."
docker compose ps
