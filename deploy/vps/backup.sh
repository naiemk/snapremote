#!/usr/bin/env bash
# Nightly pg_dump, keep 7.
set -euo pipefail
cd "$(dirname "$0")"
docker exec sr-postgres pg_dump -U snapremote -Fc snapremote > "backups/sr-$(date +%F).dump"
ls -1t backups/sr-*.dump | tail -n +8 | xargs -r rm -f
