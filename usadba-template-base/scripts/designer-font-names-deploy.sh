#!/usr/bin/env bash
# Server-specific update; requires the existing private font worker and pilot DB.
set -Eeuo pipefail
umask 077
MAIN=smart-hotel-tv
OLD=smart-hotel-tv-before-font-names
CANDIDATE=smart-hotel-tv-font-names-candidate
NET=smart-hotel-tv-font-private
WORKER=smart-hotel-tv-font-worker
BASE=sha256:8918d3b30ea228559252e5e288ce83023ccb7417c9312b1795863ce2ac8e89ea
DATA=/opt/smart-hotel-tv/data
LOCK="$DATA/hotel-tv.db.designer-pilot.lock"
ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
STEP=проверка
trap 'rc=$?; if [ "$rc" -ne 0 ]; then echo "ОШИБКА: $STEP. Пришлите вывод и не повторяйте команду."; fi' EXIT
command -v lsof >/dev/null
command -v curl >/dev/null
test "$(docker inspect --format '{{.State.Running}}' "$MAIN")" = true
test "$(docker inspect --format '{{.Image}}' "$MAIN")" = "$BASE"
test "$(docker inspect --format '{{.State.Running}}' "$WORKER")" = true
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$MAIN")" = smart-hotel-tv_default
test "$(docker inspect --format '{{len .Mounts}}' "$MAIN")" = 1
test "$(docker inspect --format '{{range .Mounts}}{{.Type}} {{.Source}} {{.Destination}} {{.RW}}{{end}}' "$MAIN")" = "bind $DATA /app/data true"
docker network inspect "$NET" >/dev/null
for name in "$OLD" "$CANDIDATE"; do
  if docker inspect "$name" >/dev/null 2>&1; then echo "Контейнер $name уже существует."; exit 1; fi
done
STEP='проверка связи с обработчиком'
docker exec "$MAIN" node -e '
  const fs = require("node:fs");
  const file = fs.readdirSync("/app/dist/assets").find(n => /^inter-cyrillic-400-normal-.*\.woff2$/.test(n));
  if (!file || process.env.FONT_UPLOADS_ENABLED !== "1" || !process.env.FONT_WORKER_TOKEN) process.exit(1);
  fetch("http://font-worker:9081/sanitize", { method: "POST", headers: { Authorization: `Bearer ${process.env.FONT_WORKER_TOKEN}`, "Content-Type": "application/octet-stream" }, body: fs.readFileSync("/app/dist/assets/" + file), signal: AbortSignal.timeout(15000) }).then(async r => {
    const data = Buffer.from(await r.arrayBuffer());
    if (r.status !== 200 || r.headers.get("content-type") !== "font/ttf" || data.subarray(0,4).toString("hex") !== "00010000") throw Error();
    console.log("Обработчик шрифтов отвечает.");
  }).catch(() => { console.error("Обработчик шрифтов не отвечает."); process.exitCode=1; });
'
STEP='сборка обновления'
docker build --build-arg VITE_DESIGNER_PILOT_UI=1 -t smart-hotel-tv:designer-font-names "$ROOT"
NEW=$(docker image inspect --format '{{.Id}}' smart-hotel-tv:designer-font-names)
[[ "$NEW" =~ ^sha256:[0-9a-f]{64}$ ]]
WORK=$(mktemp -d /tmp/tv-font-names-switch-XXXXXXXX)
echo "Служебная папка: $WORK"
STEP='подготовка контейнера'
docker inspect "$MAIN" > "$WORK/old-inspect.json"
docker run --rm --pull=never --network none --read-only --mount "type=bind,source=$WORK,target=/work" \
  -e "NEW_IMAGE=$NEW" --entrypoint node "$NEW" -e '
    const fs = require("node:fs");
    const i = JSON.parse(fs.readFileSync("/work/old-inspect.json", "utf8"))[0];
    const config = { ...i.Config, Image: process.env.NEW_IMAGE, HostConfig: i.HostConfig };
    const name = "smart-hotel-tv_default"; const net = i.NetworkSettings.Networks[name];
    if (!net) throw Error("Default network missing");
    const aliases = (net.Aliases || []).filter(a => a !== i.Id && a !== i.Id.slice(0,12));
    const endpoint = {}; if (aliases.length) endpoint.Aliases = aliases; if (net.IPAMConfig) endpoint.IPAMConfig = net.IPAMConfig;
    config.NetworkingConfig = { EndpointsConfig: { [name]: endpoint } };
    fs.writeFileSync("/work/create.json", JSON.stringify(config), { mode: 0o600 });
  '
API=$(docker version --format '{{.Server.APIVersion}}')
[[ "$API" =~ ^[0-9]+\.[0-9]+$ ]]
HTTP=$(curl --unix-socket /var/run/docker.sock -sS --max-time 60 -o "$WORK/create-response.json" -w '%{http_code}' \
  -H 'Content-Type: application/json' --data-binary "@$WORK/create.json" \
  "http://localhost/v${API}/containers/create?name=$CANDIDATE")
test "$HTTP" = 201
rm -f -- "$WORK/old-inspect.json" "$WORK/create.json" "$WORK/create-response.json"
docker update --restart=no "$CANDIDATE" >/dev/null
STEP='остановка сервиса'
test "$(docker inspect --format '{{.Image}}' "$MAIN")" = "$BASE"
docker update --restart=no "$MAIN" >/dev/null
docker stop -t 30 "$MAIN"
STEP='проверка блокировки'
FILES=("$DATA/hotel-tv.db")
for file in "$DATA/hotel-tv.db-wal" "$DATA/hotel-tv.db-shm" "$DATA/hotel-tv.db-journal" "$LOCK"; do
  if [ -e "$file" ]; then FILES+=("$file"); fi
done
set +e
lsof -nP -- "${FILES[@]}"
STATUS=$?
set -e
if [ "$STATUS" -ne 1 ]; then echo 'Файлы базы открыты или проверка не удалась.'; exit 1; fi
if [ -e "$LOCK" ]; then
  RECOVERY=$(mktemp -d "$DATA/designer-lock-font-names-XXXXXXXX")
  mv -- "$LOCK" "$RECOVERY/stale.lock"
  echo "Старая блокировка сохранена: $RECOVERY/stale.lock"
fi
STEP='запуск обновления'
docker rename "$MAIN" "$OLD"
docker rename "$CANDIDATE" "$MAIN"
docker start "$MAIN" >/dev/null
docker network connect "$NET" "$MAIN"
STEP='проверка приложения'
for i in $(seq 1 45); do
  if curl -fsS -o /dev/null --max-time 2 http://127.0.0.1:3001/api/health 2>/dev/null; then
    VIEW=$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3001/api/designer/view)
    PAGE=$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3001/designer)
    FONTS=$(curl -sS -o /dev/null -w '%{http_code}' http://127.0.0.1:3001/api/designer/fonts)
    echo "Сервер: 200; дизайнер без входа: $VIEW; страница: $PAGE; шрифты без входа: $FONTS"
    test "$VIEW" = 401 && test "$PAGE" = 200 && test "$FONTS" = 401
    docker exec "$MAIN" node -e '
      fetch("http://font-worker:9081/sanitize", { method:"POST", headers:{Authorization:`Bearer ${process.env.FONT_WORKER_TOKEN}`, "Content-Type":"application/octet-stream"}, body:Buffer.alloc(12), signal:AbortSignal.timeout(10000) }).then(r => { if(r.status!==422) throw Error(); console.log("Связь с обработчиком работает."); }).catch(() => { console.error("Нет связи с обработчиком."); process.exitCode=1; });
    '
    docker update --restart=unless-stopped "$MAIN" >/dev/null
    echo "Готово. Предыдущий контейнер: $OLD"
    exit 0
  fi
  sleep 1
done
echo 'Сервер не ответил за 45 секунд.'
exit 1
