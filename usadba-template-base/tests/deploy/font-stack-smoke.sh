#!/usr/bin/env bash
# Disposable GitHub Actions stack only. Never run against an existing hotel server.
set -euo pipefail
if [ "${GITHUB_ACTIONS:-}" != 'true' ]; then echo 'This test is restricted to disposable GitHub Actions runners.' >&2; exit 2; fi
cd "$(dirname "$0")/../.."
export JWT_SECRET='ci-only-jwt-secret-0123456789abcdef0123456789abcdef'
export FONT_WORKER_TOKEN='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
export DEFAULT_ADMIN_EMAIL='font-ci@example.test'
export DEFAULT_ADMIN_PASSWORD='Temporary-Font-CI-Password-12345'
temp=$(mktemp -d)
compose=(docker compose -p fontstack-ci -f docker-compose.yml -f docker-compose.font-worker.yml -f "$temp/ci-overlay.yml")
cleanup() { "${compose[@]}" down --remove-orphans --volumes >/dev/null 2>&1 || true; rm -rf "$temp"; }
trap cleanup EXIT
cat > "$temp/ci-overlay.yml" <<'YAML'
services:
  smart-hotel-tv:
    ports: !reset []
    volumes:
      - font-stack-ci-data:/app/data
volumes:
  font-stack-ci-data:
YAML
"${compose[@]}" config --format json | python3 -c '
import json,sys
s=json.load(sys.stdin)["services"]["smart-hotel-tv"]
assert not s.get("ports")
data=[v for v in s["volumes"] if v["target"] == "/app/data"]
assert len(data)==1 and data[0]["type"]=="volume" and data[0]["source"]=="font-stack-ci-data"
'
"${compose[@]}" up -d --build
app=$("${compose[@]}" ps -q smart-hotel-tv)
worker=$("${compose[@]}" ps -q font-worker)
test -n "$app" && test -n "$worker"
wait_worker() {
  for i in $(seq 1 45); do
    if docker exec "$worker" node -e "fetch('http://127.0.0.1:9081/').then(() => process.exit(0)).catch(() => process.exit(1))" >/dev/null 2>&1; then return; fi
    if [ "$i" = 45 ]; then docker logs "$worker"; echo 'Worker failed to start' >&2; return 1; fi
    sleep 2
  done
}
wait_app() {
  for i in $(seq 1 60); do
    if docker exec "$app" node -e "fetch('http://127.0.0.1:3001/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" >/dev/null 2>&1; then return; fi
    if [ "$i" = 60 ]; then docker logs "$app"; echo 'Application failed to start' >&2; return 1; fi
    sleep 2
  done
}
wait_worker; wait_app
docker inspect "$app" | python3 -c '
import json,sys
c=json.load(sys.stdin)[0]; assert not c["HostConfig"]["PortBindings"]
nets=c["NetworkSettings"]["Networks"]; assert len(nets)==2 and any(n.endswith("font-worker-private") for n in nets)
print("Application has private worker network and no host port in CI.")
'
docker cp tests/deploy/font-stack-smoke.mjs "$app:/tmp/font-stack-smoke.mjs"
docker cp node_modules/@fontsource/inter/files/inter-cyrillic-400-normal.woff2 "$app:/tmp/font-stack-smoke.woff2"
docker exec -e PHASE=setup "$app" node /tmp/font-stack-smoke.mjs
"${compose[@]}" stop font-worker
docker exec -e PHASE=worker-down "$app" node /tmp/font-stack-smoke.mjs
"${compose[@]}" start font-worker
wait_worker
"${compose[@]}" restart smart-hotel-tv
wait_app
docker exec -e PHASE=verify "$app" node /tmp/font-stack-smoke.mjs
echo 'Disposable font application/worker stack checks passed.'
