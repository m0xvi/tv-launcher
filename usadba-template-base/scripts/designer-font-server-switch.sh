#!/usr/bin/env bash
# Server-specific switch after building commit 30c5abc. No database restore or migration.
set -Eeuo pipefail
umask 077
MAIN=smart-hotel-tv
OLD=smart-hotel-tv-before-fonts
CANDIDATE=smart-hotel-tv-fonts-candidate
WORKER=smart-hotel-tv-font-worker
NET=smart-hotel-tv-font-private
BASE=sha256:62cfc7912f05bf921dda5765d3a03eb4b1514b40c4e01c2119779c9eb79a8a4a
NEW=sha256:8918d3b30ea228559252e5e288ce83023ccb7417c9312b1795863ce2ac8e89ea
WORKER_IMAGE=sha256:e3a5baa6fa92a38a1a88d691d31661406c476c1f0183a44553d2470ea4d9921f
DATA=/opt/smart-hotel-tv/data
LOCK="$DATA/hotel-tv.db.designer-pilot.lock"
STEP=проверка
trap 'rc=$?; if [ "$rc" -ne 0 ]; then echo "ОШИБКА: $STEP. Пришлите вывод; не повторяйте команду."; fi' EXIT
command -v lsof >/dev/null
command -v curl >/dev/null
test "$(docker inspect --format '{{.State.Running}}' "$MAIN")" = true
test "$(docker inspect --format '{{.Image}}' "$MAIN")" = "$BASE"
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$MAIN")" = smart-hotel-tv_default
test "$(docker inspect --format '{{len .Mounts}}' "$MAIN")" = 1
test "$(docker inspect --format '{{range .Mounts}}{{.Type}} {{.Source}} {{.Destination}} {{.RW}}{{end}}' "$MAIN")" = "bind $DATA /app/data true"
for image in "$NEW" "$WORKER_IMAGE"; do docker image inspect "$image" >/dev/null; done
for name in "$OLD" "$CANDIDATE" "$WORKER"; do
  if docker inspect "$name" >/dev/null 2>&1; then echo "Контейнер $name уже существует."; exit 1; fi
done
if docker network inspect "$NET" >/dev/null 2>&1; then echo "Сеть $NET уже существует."; exit 1; fi
TOKEN=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
[[ "$TOKEN" =~ ^[0-9a-f]{64}$ ]]
export FONT_WORKER_TOKEN="$TOKEN"
WORK=$(mktemp -d /tmp/tv-font-switch-XXXXXXXX)
echo "Служебная папка: $WORK"
STEP='запуск обработчика'
docker network create --internal "$NET" >/dev/null
docker run -d --name "$WORKER" --network "$NET" --network-alias font-worker \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,nodev,size=24m,mode=1777 \
  --cap-drop ALL --security-opt no-new-privileges:true --memory 256m --cpus 0.75 \
  --pids-limit 32 --init --restart unless-stopped -e FONT_WORKER_TOKEN "$WORKER_IMAGE" >/dev/null
STEP='проверка обработчика на реальном шрифте'
docker run --rm --pull=never --network "$NET" -e FONT_WORKER_TOKEN --entrypoint node "$NEW" -e '
  const fs = require("node:fs");
  const name = fs.readdirSync("/app/dist/assets").find(n => /^inter-cyrillic-400-normal-.*\.woff2$/.test(n));
  if (!name) throw Error("Test font missing");
  const bytes = fs.readFileSync("/app/dist/assets/" + name);
  (async () => {
    for (let i = 0; i < 15; i++) {
      try {
        const r = await fetch("http://font-worker:9081/sanitize", { method: "POST", headers: { Authorization: `Bearer ${process.env.FONT_WORKER_TOKEN}`, "Content-Type": "application/octet-stream" }, body: bytes, signal: AbortSignal.timeout(10000) });
        const data = Buffer.from(await r.arrayBuffer());
        if (r.status === 200 && r.headers.get("content-type") === "font/ttf" && data.subarray(0,4).toString("hex") === "00010000") { console.log("Обработчик проверен на кириллическом шрифте."); return; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw Error("Font worker check failed");
  })().catch(() => { console.error("Обработчик не прошёл проверку."); process.exitCode = 1; });
'
STEP='подготовка контейнера приложения'
docker inspect "$MAIN" > "$WORK/old-inspect.json"
docker run --rm --pull=never --network none --read-only \
  --mount "type=bind,source=$WORK,target=/work" -e "NEW_IMAGE=$NEW" -e FONT_WORKER_TOKEN \
  --entrypoint node "$NEW" -e '
    const fs = require("node:fs");
    const i = JSON.parse(fs.readFileSync("/work/old-inspect.json", "utf8"))[0];
    const env = (i.Config.Env || []).filter(v => !v.startsWith("FONT_UPLOADS_ENABLED=") && !v.startsWith("FONT_WORKER_TOKEN="));
    env.push("FONT_UPLOADS_ENABLED=1", "FONT_WORKER_TOKEN=" + process.env.FONT_WORKER_TOKEN);
    const config = { ...i.Config, Env: env, Image: process.env.NEW_IMAGE, HostConfig: i.HostConfig };
    const endpoints = {};
    for (const [name, net] of Object.entries(i.NetworkSettings.Networks || {})) {
      const aliases = (net.Aliases || []).filter(a => a !== i.Id && a !== i.Id.slice(0,12));
      const endpoint = {}; if (aliases.length) endpoint.Aliases = aliases; if (net.IPAMConfig) endpoint.IPAMConfig = net.IPAMConfig;
      endpoints[name] = endpoint;
    }
    if (Object.keys(endpoints).length) config.NetworkingConfig = { EndpointsConfig: endpoints };
    fs.writeFileSync("/work/create.json", JSON.stringify(config), { mode: 0o600 });
  '
API=$(docker version --format '{{.Server.APIVersion}}')
[[ "$API" =~ ^[0-9]+\.[0-9]+$ ]]
HTTP=$(curl --unix-socket /var/run/docker.sock -sS --max-time 60 -o "$WORK/create-response.json" -w '%{http_code}' \
  -H 'Content-Type: application/json' --data-binary "@$WORK/create.json" \
  "http://localhost/v${API}/containers/create?name=$CANDIDATE")
test "$HTTP" = 201
# The inspect files contain secrets. The stopped container is the rollback copy.
rm -f -- "$WORK/old-inspect.json" "$WORK/create.json" "$WORK/create-response.json"
docker update --restart=no "$CANDIDATE" >/dev/null
STEP='остановка основного сервиса'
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
  RECOVERY=$(mktemp -d "$DATA/designer-lock-fonts-XXXXXXXX")
  mv -- "$LOCK" "$RECOVERY/stale.lock"
  echo "Старая блокировка сохранена: $RECOVERY/stale.lock"
fi
STEP='запуск приложения'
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
    docker update --restart=unless-stopped "$MAIN" >/dev/null
    echo "Готово. Предыдущий контейнер: $OLD"
    exit 0
  fi
  sleep 1
done
echo 'Сервер не ответил за 45 секунд.'
exit 1
