#!/usr/bin/env bash
# Replace only the built frontend while retaining the current runtime image and data.
# Container restart invalidates designer sessions; no automatic rollback on failure.
set -Eeuo pipefail
umask 077
MAIN='smart-hotel-tv'
OLD='smart-hotel-tv-before-staff-ui'
CANDIDATE='smart-hotel-tv-staff-ui-candidate'
BASE="${STAFF_UI_BASE:?Set STAFF_UI_BASE}"
COMMIT="${STAFF_UI_COMMIT:?Set STAFF_UI_COMMIT}"
TAG='smart-hotel-tv:staff-ui-update'
DATA='/opt/smart-hotel-tv/data'
if [ "${STAFF_UI_APPLY:-}" != 'replace-main-container' ]; then
  echo 'Set STAFF_UI_APPLY=replace-main-container to enable this operation.' >&2
  exit 2
fi
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
REPO=$(cd -- "$SCRIPT_DIR/../.." && pwd -P)
phase='подготовка'
trap 'rc=$?; if [ "$rc" -ne 0 ]; then echo "ОШИБКА: $phase. Ничего не удаляйте и пришлите вывод."; fi' EXIT

test -S /var/run/docker.sock
test "$(docker inspect --format '{{.State.Running}}' "$MAIN")" = true
test "$(docker inspect --format '{{.Image}}' "$MAIN")" = "$BASE"
test "$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$MAIN")" = 'smart-hotel-tv_default'
test "$(docker inspect --format '{{len .Mounts}}' "$MAIN")" = 1
test "$(docker inspect --format '{{range .Mounts}}{{.Type}} {{.Source}} {{.Destination}} {{.RW}}{{end}}' "$MAIN")" = "bind $DATA /app/data true"
if docker inspect "$OLD" >/dev/null 2>&1 || docker inspect "$CANDIDATE" >/dev/null 2>&1; then
  echo 'Контейнер для обновления или возврата уже существует.'; exit 1
fi
docker exec "$MAIN" node -e 'if (process.env.DESIGNER_PILOT_ENABLED !== "1") process.exit(1)'
TMP=$(mktemp -d /tmp/hotel-tv-staff-ui-XXXXXXXX)
test "$(git -C "$REPO" rev-parse HEAD)" = "$COMMIT" || { echo 'Версия исходников изменилась.'; exit 1; }

cat > "$TMP/Dockerfile" <<'DOCKERFILE'
ARG BASE_IMAGE
FROM node:24-alpine AS frontend
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV VITE_DESIGNER_PILOT_UI=1
RUN npm run build
FROM ${BASE_IMAGE}
RUN rm -rf /app/dist
COPY --from=frontend /app/dist /app/dist
DOCKERFILE

phase='сборка интерфейса'
docker build --build-arg "BASE_IMAGE=$BASE" -f "$TMP/Dockerfile" -t "$TAG" "$REPO/usadba-template-base"
NEW_IMAGE=$(docker image inspect --format '{{.Id}}' "$TAG")
docker run --rm --pull=never --network none --read-only --entrypoint node "$NEW_IMAGE" -e '
  const fs = require("node:fs");
  const p = "/app/dist/assets";
  const content = fs.readdirSync(p).filter(n => n.endsWith(".js")).map(n => fs.readFileSync(`${p}/${n}`, "utf8")).join("\n");
  if (!content.includes("Роль сотрудника") || !content.includes("Дизайнер") || content.includes("Дизайнеры — пилот")) process.exit(1);
  console.log("Новая форма найдена в собранном интерфейсе.");
'

phase='подготовка контейнера'
test "$(docker inspect --format '{{.State.Running}}' "$MAIN")" = true
test "$(docker inspect --format '{{.Image}}' "$MAIN")" = "$BASE"
API_VERSION=$(docker version --format '{{.Server.APIVersion}}')
[[ "$API_VERSION" =~ ^[0-9]+\.[0-9]+$ ]]
docker inspect "$MAIN" > "$TMP/old-inspect.json"
docker run --rm --pull=never --network none --read-only \
  --mount "type=bind,source=$TMP,target=/work" \
  -e "NEW_IMAGE=$NEW_IMAGE" --entrypoint node "$BASE" -e '
    const fs = require("node:fs");
    const i = JSON.parse(fs.readFileSync("/work/old-inspect.json", "utf8"))[0];
    if (!i?.State?.Running || !(i.Config.Env || []).includes("DESIGNER_PILOT_ENABLED=1")) throw Error("Unexpected configuration");
    const config = { ...i.Config, Image: process.env.NEW_IMAGE, HostConfig: i.HostConfig };
    const endpoints = {};
    for (const [name, net] of Object.entries(i.NetworkSettings.Networks || {})) {
      const aliases = (net.Aliases || []).filter(a => a !== i.Id && a !== i.Id.slice(0, 12));
      const endpoint = {};
      if (aliases.length) endpoint.Aliases = aliases;
      if (net.IPAMConfig) endpoint.IPAMConfig = net.IPAMConfig;
      endpoints[name] = endpoint;
    }
    if (Object.keys(endpoints).length) config.NetworkingConfig = { EndpointsConfig: endpoints };
    fs.writeFileSync("/work/create.json", JSON.stringify(config), { mode: 0o600, flag: "wx" });
  '
HTTP=$(curl --unix-socket /var/run/docker.sock -sS --max-time 60 \
  -o "$TMP/create-response.json" -w '%{http_code}' \
  -H 'Content-Type: application/json' --data-binary "@$TMP/create.json" \
  "http://localhost/v${API_VERSION}/containers/create?name=$CANDIDATE")
if [ "$HTTP" != 201 ]; then echo "Не удалось создать контейнер (HTTP $HTTP)."; exit 1; fi

phase='перезапуск основного сервиса'
test "$(docker inspect --format '{{.Image}}' "$MAIN")" = "$BASE"
docker update --restart=no "$MAIN" >/dev/null
docker stop -t 30 "$MAIN" >/dev/null
docker rename "$MAIN" "$OLD"
docker rename "$CANDIDATE" "$MAIN"
docker start "$MAIN" >/dev/null

phase='проверка основного сервиса'
for i in $(seq 1 45); do
  if curl -fsS -o /dev/null --max-time 2 http://127.0.0.1:3001/api/health 2>/dev/null; then
    VIEW=$(curl -sS -o /dev/null --max-time 3 -w '%{http_code}' http://127.0.0.1:3001/api/designer/view || true)
    PAGE=$(curl -sS -o /dev/null --max-time 3 -w '%{http_code}' http://127.0.0.1:3001/designer || true)
    echo "Сервер отвечает. Дизайнер без входа: HTTP $VIEW; страница: HTTP $PAGE."
    echo "Предыдущий контейнер сохранён: $OLD"
    test "$VIEW" = 401 && test "$PAGE" = 200
    exit 0
  fi
  sleep 1
done
echo 'Сервер не ответил за 45 секунд.'
exit 1
