#!/usr/bin/env bash
# Read-only inventory, not a readiness verdict. No secrets, config, backups or logs are printed.
set -u
container=${1:-smart-hotel-tv}
if [[ ! "$container" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]]; then
  echo 'Invalid container name.' >&2
  exit 2
fi
printf '%s\n' '=== Smart Hotel TV: read-only inventory ==='
printf 'Time (UTC): '; date -u '+%Y-%m-%d %H:%M:%S' || true
printf 'Host architecture: '; uname -m || true
printf 'Current directory: %s\n' "$PWD"
if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  printf 'Git HEAD: '; git rev-parse HEAD || true
  # Do not show changed filenames or contents; status is intentionally read-only.
  if status=$(git --no-optional-locks status --porcelain 2>/dev/null); then
    if [[ -n "$status" ]]; then echo 'Git working tree: changes present'; else echo 'Git working tree: clean'; fi
  else echo 'Git working tree: unknown'; fi
else echo 'Git checkout: not detected in current directory'; fi
if command -v df >/dev/null 2>&1; then
  echo 'Filesystem containing current directory:'; df -hP . || true
fi
if command -v docker >/dev/null 2>&1; then
  if docker inspect "$container" >/dev/null 2>&1; then
    echo "Container: $container"
    # Explicitly select fields; never dump container configuration or environment.
    docker inspect --format 'State: {{.State.Status}} | health: {{if .State.Health}}{{.State.Health.Status}}{{else}}not configured{{end}} | image ID: {{.Image}}' "$container" || true
    docker inspect --format '{{range .Mounts}}Mount: {{.Type}} {{.Source}} -> {{.Destination}}{{println}}{{end}}' "$container" || true
  else echo "Container $container: not found or Docker access denied"; fi
else echo 'Docker: command not found'; fi
if command -v curl >/dev/null 2>&1; then
  code=$(curl --noproxy '*' --silent --output /dev/null --connect-timeout 2 --max-time 5 --write-out '%{http_code}' http://127.0.0.1:3001/api/health 2>/dev/null) || code=unreachable
  echo "Local HTTP health status: $code (does not verify the database, TV or external access)"
else echo 'Local HTTP health status: curl not installed'; fi
printf '%s\n' 'Inventory only: no backup, restore, update, restart or network change was performed.'
printf '%s\n' 'Review paths and identifiers before sharing. Never send .env, tokens, passwords, keys or backup contents.'
