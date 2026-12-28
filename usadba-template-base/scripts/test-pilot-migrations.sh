#!/usr/bin/env bash
# Test candidate server/migrations against a restored COPY, never the live data mount.
set -euo pipefail
if [[ $# != 4 ]]; then
  echo 'Usage: test-pilot-migrations.sh APP_DIR PATCH BACKUP_DIR OLD_IMAGE_ID' >&2
  exit 2
fi
APP=$(realpath "$1"); PATCH=$(realpath "$2"); BACKUP=$(realpath "$3"); IMAGE=$4
if [[ ! "$IMAGE" =~ ^sha256:[a-f0-9]{64}$ ]]; then echo 'Use the exact old image ID.' >&2; exit 2; fi
printf '%s  %s\n' a35517bcb30009e8c24a419b92715b31b8e70ed1635556a084837b4490cc2799 "$PATCH" | sha256sum -c -
test -d "$APP/server" && test -d "$APP/db" && test -f "$BACKUP/manifest.json"
docker image inspect "$IMAGE" >/dev/null
umask 077
WORK=$(mktemp -d /tmp/hotel-tv-migration-test-XXXXXXXX)
mkdir "$WORK/source" "$WORK/data"
echo "Private test files: $WORK"
# Only backend source and migrations are staged. No .env or live data is mounted.
cp -a "$APP/server" "$APP/db" "$WORK/source/"
(
  cd "$WORK/source"
  git apply --check -p2 --include='server/*' --include='db/*' "$PATCH"
  git apply -p2 --include='server/*' --include='db/*' "$PATCH"
)
test -f "$WORK/source/db/migrations/009_tv_appearance_editor.sql"
test -f "$WORK/source/db/migrations/010_tv_fonts.sql"
echo 'Restoring a fresh isolated copy...'
docker run --rm --pull=never --network none --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 \
  -e HOME=/tmp -e DB_PATH=/restore/hotel-tv.db -e UPLOADS_DIR=/restore/uploads \
  --mount "type=bind,source=$BACKUP,target=/backup,readonly" \
  --mount "type=bind,source=$WORK/data,target=/restore" \
  --entrypoint sh "$IMAGE" -c 'set -eu; cd /app; npm run restore -- /backup; cmp /backup/hotel-tv.db /restore/hotel-tv.db'
VERIFY_JS=$(cat <<'JS'
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const db = new DatabaseSync('/restore/hotel-tv.db', { readOnly: true });
const backup = JSON.parse(fs.readFileSync('/backup/manifest.json', 'utf8'));
for (const version of ['009_tv_appearance_editor.sql', '010_tv_fonts.sql']) {
  if (!db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(version)) throw new Error(`Migration missing: ${version}`);
}
if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('Database integrity failed');
for (const table of ['properties', 'rooms', 'users', 'devices']) {
  const n = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  if (backup.rowCounts[table] !== n) throw new Error(`Unexpected row count in ${table}`);
}
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='tv_fonts'").get()) throw new Error('Font table missing');
if (!db.prepare('PRAGMA table_info(properties)').all().some(c => c.name === 'tv_appearance_json')) throw new Error('Appearance column missing');
db.close();
console.log('Migrations 009 and 010 present; integrity and selected row counts OK.');
JS
)
echo 'Starting candidate backend on the isolated copy (no network or published ports)...'
docker run --rm --pull=never --network none --read-only \
  --tmpfs /tmp:rw,nosuid,nodev,size=64m --cap-drop ALL --security-opt no-new-privileges --pids-limit 128 \
  -e HOME=/tmp -e DB_PATH=/restore/hotel-tv.db -e UPLOADS_DIR=/restore/uploads \
  -e FONT_UPLOADS_ENABLED=0 \
  -e JWT_SECRET=12a456b890c234d678e012f456a890b234c678d012e456f890a234b678c012d3 \
  -e VERIFY_JS="$VERIFY_JS" \
  --mount "type=bind,source=$BACKUP,target=/backup,readonly" \
  --mount "type=bind,source=$WORK/data,target=/restore" \
  --mount "type=bind,source=$WORK/source/server,target=/app/server,readonly" \
  --mount "type=bind,source=$WORK/source/db,target=/app/db,readonly" \
  --entrypoint sh "$IMAGE" -c '
    set -eu
    cd /app
    tsx server/index.ts >/tmp/test-server.log 2>&1 &
    pid=$!
    ready=0
    for attempt in $(seq 1 30); do
      if wget -q -T 1 -t 1 -O /dev/null http://127.0.0.1:3001/api/health 2>/dev/null; then ready=1; break; fi
      if ! kill -0 "$pid" 2>/dev/null; then break; fi
      sleep 1
    done
    if [ "$ready" != 1 ]; then echo "Candidate backend failed to become healthy; test stopped." >&2; exit 1; fi
    echo "Candidate backend health OK."
    node --no-warnings --input-type=module -e "$VERIFY_JS"
    kill "$pid" 2>/dev/null || true
  '
echo "Test complete. Private test files retained at $WORK; do not share their contents."
echo 'The live application, database, and TV were not modified by this test.'
