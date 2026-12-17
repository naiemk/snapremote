#!/usr/bin/env bash
# Pull latest images, migrate (api entrypoint), health-check.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p uploads backups
docker compose pull -q
docker compose up -d --remove-orphans
for i in $(seq 1 40); do
  if docker exec sr-api wget -qO- http://127.0.0.1:3000/healthz >/dev/null 2>&1; then echo "api healthy"; break; fi
  [ "$i" = 40 ] && { echo "api NOT healthy"; docker logs --tail 40 sr-api; exit 1; }
  sleep 3
done
docker image prune -f >/dev/null
docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' sr-postgres sr-api sr-shop sr-backoffice
