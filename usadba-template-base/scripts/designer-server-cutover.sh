#!/usr/bin/env bash
# Maintenance cutover; requires a stopped service and a previously verified staged snapshot.
# Stops on error; no automatic rollback after replacement. Test on your Docker setup first.
set -Eeuo pipefail
umask 077

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
MAIN='smart-hotel-tv'
OLD='smart-hotel-tv-before-designer'
CANDIDATE='smart-hotel-tv-designer-candidate'
IMAGE="${PILOT_IMAGE:?Set PILOT_IMAGE}"
OLD_IMAGE="${PILOT_OLD_IMAGE:?Set PILOT_OLD_IMAGE}"
DATA='/opt/smart-hotel-tv/data'
STAGE="${PILOT_STAGE:?Set PILOT_STAGE}"
BACKUP="${PILOT_BACKUP:?Set PILOT_BACKUP}"

if [ "${PILOT_APPLY:-}" != 'replace-main-database' ]; then
  echo 'Set PILOT_APPLY=replace-main-database to enable this operation.' >&2
  exit 2
fi
case "$STAGE" in "$DATA"/designer-deploy-*) ;; *) echo 'Invalid stage path.' >&2; exit 2;; esac
case "$BACKUP" in backup-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z) ;; *) echo 'Invalid backup name.' >&2; exit 2;; esac
phase='проверка'
trap 'rc=$?; if [ "$rc" -ne 0 ]; then echo "ОШИБКА на этапе: $phase. Не запускайте старый контейнер вручную и пришлите вывод."; fi' EXIT
command -v lsof >/dev/null
command -v timeout >/dev/null
command -v curl >/dev/null
test -S /var/run/docker.sock
test ! -L "$STAGE"
test "$(realpath -e "$STAGE")" = "$STAGE"
test "$(stat -c %a "$STAGE")" = 700
test "$(docker inspect --format '{{.State.Running}}' "$MAIN")" = false
test "$(docker inspect --format '{{.Image}}' "$MAIN")" = "$OLD_IMAGE"
docker image inspect "$IMAGE" >/dev/null
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$MAIN")" = 'smart-hotel-tv_default'
test "$(docker inspect --format '{{len .Mounts}}' "$MAIN")" = 1
test "$(docker inspect --format '{{range .Mounts}}{{.Type}} {{.Source}} {{.Destination}} {{.RW}}{{end}}' "$MAIN")" = "bind $DATA /app/data true"
test "$(stat -c %h "$STAGE/pilot.db")" = 1
if docker inspect "$OLD" >/dev/null 2>&1 || docker inspect "$CANDIDATE" >/dev/null 2>&1; then
  echo 'Контейнер для возврата или кандидат уже существует.'; exit 1
fi
test -f "$STAGE/source.db" && test ! -L "$STAGE/source.db"
test -f "$STAGE/pilot.db" && test ! -L "$STAGE/pilot.db"
test -f "$STAGE/backups/$BACKUP/manifest.json"
test -f "$DATA/hotel-tv.db" && test ! -L "$DATA/hotel-tv.db"
test ! -e "$STAGE/pre-switch"

FILES=("$DATA/hotel-tv.db")
for suffix in -wal -shm -journal; do
  if test -e "$DATA/hotel-tv.db$suffix"; then FILES+=("$DATA/hotel-tv.db$suffix"); fi
done
set +e
timeout 30s lsof -nP -- "${FILES[@]}" >/dev/null 2>&1
DB_STATUS=$?
timeout 30s lsof -nP +D "$DATA/uploads" >/dev/null 2>&1
MEDIA_STATUS=$?
set -e
if [ "$DB_STATUS" -ne 1 ] || [ "$MEDIA_STATUS" -ne 1 ]; then
  echo 'Есть открытые файлы или проверка не завершилась.'; exit 1
fi

# Check the stopped database against the snapshot and the current uploads against
# the saved inventory. The application data is mounted read-only here.
docker run --rm --pull=never --network none --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m \
  --mount "type=bind,source=$DATA,target=/app/data,readonly" \
  --mount "type=bind,source=$STAGE,target=/check,readonly" \
  --mount "type=bind,source=$SCRIPT_DIR/designer-offline-snapshot-compare.mjs,target=/code/compare.mjs,readonly" \
  --entrypoint node "$IMAGE" --no-warnings /code/compare.mjs \
  /app/data/hotel-tv.db /check/source.db

docker run --rm --pull=never --network none --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m \
  --mount "type=bind,source=$DATA,target=/app/data,readonly" \
  --mount "type=bind,source=$STAGE,target=/check,readonly" \
  -e "BACKUP_NAME=$BACKUP" \
  --entrypoint sh "$IMAGE" -c '
    cd /app
    exec tsx -e '\''
      import fs from "node:fs";
      import { compareMediaInventory } from "./scripts/backup-media-inventory.ts";
      const m = JSON.parse(fs.readFileSync("/check/backups/" + process.env.BACKUP_NAME + "/manifest.json", "utf8"));
      if (m.format !== 2 || !Array.isArray(m.missingMedia) || m.missingMedia.length || !compareMediaInventory("/app/data/uploads", m.mediaInventory).matches) {
        console.error("Медиа изменились или не прошли проверку."); process.exit(1);
      }
      console.log("Медиа не изменились после подготовки.");
    '\''
  '

# Validate a disposable copy of the prepared pilot database using startup preflight.
docker run --rm --pull=never --network none --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m \
  --mount "type=bind,source=$STAGE,target=/check,readonly" \
  --entrypoint sh "$IMAGE" -c '
    set -e
    cp /check/pilot.db /tmp/pilot.db
    cd /app
    exec tsx -e '\''
      import { DatabaseSync } from "node:sqlite";
      import { prepareDesignerPilotRuntime } from "./server/designerPilotRuntime.ts";
      const db = new DatabaseSync("/tmp/pilot.db");
      try {
        db.exec("PRAGMA foreign_keys=ON");
        const runtime = prepareDesignerPilotRuntime("/tmp/pilot.db", "/app/db/migrations", () => db);
        runtime.release();
        console.log("Подготовленная база прошла проверку запуска.");
      } finally { db.close(); }
    '\''
  '

phase='сохранение настроек контейнера'
API_VERSION=$(docker version --format '{{.Server.APIVersion}}')
if [[ ! "$API_VERSION" =~ ^[0-9]+\.[0-9]+$ ]]; then
  echo 'Не удалось определить версию Docker API.'; exit 1
fi
ATTEMPT=$(mktemp -d "$STAGE/cutover-attempt-XXXXXXXX")
docker inspect "$MAIN" > "$ATTEMPT/original-inspect.json"
docker run --rm --pull=never --network none --read-only \
  --mount "type=bind,source=$ATTEMPT,target=/attempt" \
  -e "NEW_IMAGE=$IMAGE" \
  --entrypoint node "$IMAGE" -e '
    const fs = require("node:fs");
    const i = JSON.parse(fs.readFileSync("/attempt/original-inspect.json", "utf8"))[0];
    if (!i || !i.Config || !i.HostConfig || i.State.Running) throw Error("container unavailable");
    const env = i.Config.Env || [];
    if (env.some(e => typeof e !== "string" || e.startsWith("DESIGNER_PILOT_ENABLED="))) throw Error("pilot env already exists");
    const config = { ...i.Config, Image: process.env.NEW_IMAGE, Env: [...env, "DESIGNER_PILOT_ENABLED=1"], HostConfig: i.HostConfig };
    const endpoints = {};
    for (const [name, net] of Object.entries(i.NetworkSettings.Networks || {})) {
      const aliases = (net.Aliases || []).filter(a => a !== i.Id && a !== i.Id.slice(0, 12));
      const endpoint = {};
      if (aliases.length) endpoint.Aliases = aliases;
      if (net.IPAMConfig) endpoint.IPAMConfig = net.IPAMConfig;
      endpoints[name] = endpoint;
    }
    if (Object.keys(endpoints).length) config.NetworkingConfig = { EndpointsConfig: endpoints };
    fs.writeFileSync("/attempt/create-container.json", JSON.stringify(config), { mode: 0o600, flag: "wx" });
  '

phase='создание нового контейнера'
HTTP=$(curl --unix-socket /var/run/docker.sock -sS --max-time 60 \
  -o "$ATTEMPT/docker-create-response.json" -w '%{http_code}' \
  -H 'Content-Type: application/json' \
  --data-binary "@$ATTEMPT/create-container.json" \
  "http://localhost/v${API_VERSION}/containers/create?name=smart-hotel-tv-designer-candidate")
if [ "$HTTP" != 201 ]; then echo "Docker не создал контейнер (HTTP $HTTP)."; exit 1; fi

phase='переключение базы'
docker update --restart=no "$MAIN" >/dev/null
docker rename "$MAIN" "$OLD"
mkdir -m 700 "$STAGE/pre-switch"
for file in "${FILES[@]}"; do mv -- "$file" "$STAGE/pre-switch/"; done
cp --no-clobber -- "$STAGE/pilot.db" "$DATA/hotel-tv.db"
chmod 600 "$DATA/hotel-tv.db"
docker rename "$CANDIDATE" "$MAIN"

phase='запуск нового контейнера'
docker start "$MAIN" >/dev/null
for i in $(seq 1 45); do
  if curl -fsS -o /dev/null --max-time 2 http://127.0.0.1:3001/api/health 2>/dev/null; then
    VIEW=$(curl -sS -o /dev/null --max-time 3 -w '%{http_code}' http://127.0.0.1:3001/api/designer/view || true)
    PAGE=$(curl -sS -o /dev/null --max-time 3 -w '%{http_code}' http://127.0.0.1:3001/designer || true)
    echo "Основной сервер отвечает. Дизайнер без входа: HTTP $VIEW; страница: HTTP $PAGE."
    echo "Прежний контейнер остановлен: $OLD"
    echo "Резервная копия и прежняя база: $STAGE"
    if [ "$VIEW" != 401 ] || [ "$PAGE" != 200 ]; then exit 1; fi
    exit 0
  fi
  sleep 1
done
echo 'Основной сервер не ответил за 45 секунд.'
exit 1
