#!/usr/bin/env bash
# Disposable CI-only worker smoke test. Requires Docker Compose, Node dependencies and network for image builds.
set -euo pipefail
cd "$(dirname "$0")/../.."
export JWT_SECRET='ci-only-jwt-secret-0123456789abcdef0123456789abcdef'
export FONT_WORKER_TOKEN='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
compose=(docker compose -p fontworker-ci -f docker-compose.yml -f docker-compose.font-worker.yml)
cleanup() { "${compose[@]}" down --remove-orphans --volumes >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
"${compose[@]}" config --quiet
"${compose[@]}" up -d --build --no-deps font-worker
id=$("${compose[@]}" ps -q font-worker)
test -n "$id"
for i in $(seq 1 30); do
  if docker exec "$id" node -e "fetch('http://127.0.0.1:9081/').then(() => process.exit(0)).catch(() => process.exit(1))" >/dev/null 2>&1; then break; fi
  if [ "$i" = 30 ]; then docker logs "$id"; echo 'Worker failed to start' >&2; exit 1; fi
  sleep 2
done

docker inspect "$id" | python3 -c '
import json,sys
c=json.load(sys.stdin)[0]; h=c["HostConfig"]; cfg=c["Config"]
assert cfg["User"] == "10001:10001", cfg["User"]
assert not h["Privileged"] and h["ReadonlyRootfs"]
assert "ALL" in h["CapDrop"]
assert any("no-new-privileges" in x for x in h["SecurityOpt"])
assert h["Memory"] == 256*1024*1024 and h["NanoCpus"] == 750000000 and h["PidsLimit"] == 32
assert "/tmp" in h["Tmpfs"] and "noexec" in h["Tmpfs"]["/tmp"]
assert not h["PortBindings"]
assert len(c["NetworkSettings"]["Networks"]) == 1
print("Container configuration: restrictions present; no published port.")
'
docker network inspect fontworker-ci_font-worker-private | python3 -c 'import json,sys; assert json.load(sys.stdin)[0]["Internal"]; print("Worker network: internal.")'

docker exec "$id" node --input-type=module -e '
import fs from "node:fs";
import assert from "node:assert/strict";
assert.equal(process.getuid(), 10001);
assert.throws(() => fs.writeFileSync("/font-smoke", "test"));
fs.writeFileSync("/tmp/font-smoke", "test"); fs.unlinkSync("/tmp/font-smoke");
const mount = fs.readFileSync("/proc/mounts", "utf8").split("\n").find(x => x.split(" ")[1] === "/tmp");
assert.ok(mount && mount.includes("noexec"));
console.log("Runtime: non-root, read-only root, writable noexec /tmp.");
'

docker exec -i "$id" node --input-type=module -e '
import assert from "node:assert/strict";
let chunks=[]; for await (const chunk of process.stdin) chunks.push(chunk);
const font=Buffer.concat(chunks);
const url="http://127.0.0.1:9081/sanitize";
const headers={Authorization:`Bearer ${process.env.FONT_WORKER_TOKEN}`, "Content-Type":"application/octet-stream"};
const unauthorized=await fetch(url,{method:"POST",body:font,headers:{"Content-Type":"application/octet-stream"}});
assert.equal(unauthorized.status,401);
const response=await fetch(url,{method:"POST",headers,body:font});
assert.equal(response.status,200, await response.clone().text());
assert.equal(response.headers.get("content-type"),"font/ttf");
const output=Buffer.from(await response.arrayBuffer());
assert.equal(output.subarray(0,4).toString("hex"),"00010000");
const invalid=await fetch(url,{method:"POST",headers,body:Buffer.from("774f46320000000000000000","hex")});
assert.notEqual(invalid.status,200);
console.log("Container HTTP: authentication, valid Cyrillic font and damaged font checked.");
' < node_modules/@fontsource/inter/files/inter-cyrillic-400-normal.woff2

echo 'Font worker container smoke test passed.'
