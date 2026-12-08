#!/usr/bin/env sh
# SPEC §5.1: starts the release copied to /opt/pharmaqms, in the order the restricted database
# account needs (ops/staging/README.md "Database accounts"). Run on the server from the repo root:
#   sh ops/staging/update.sh
# 1. db-indexes            create this release's collections and indexes, as the administrator
# 2. sync-db-role.sh       let the app account edit the new collections that are not append-only
# 3. docker compose up     build and start; the server refuses to start if 1 or 2 was missed
# 4. sync-db-role.sh --check   prove the append-only collections still accept only reads and inserts
set -eu
cd "$(dirname "$0")/../.."

docker compose build
docker compose run --rm --build db-indexes
sh ops/staging/sync-db-role.sh
docker compose up -d

# The server checks the database before it listens; wait for it (up to 3 minutes).
tries=0
until curl -fsS -o /dev/null http://127.0.0.1:4000/api/v1/health; do
  tries=$((tries + 1))
  if [ "$tries" -ge 36 ]; then
    echo "The server did not become healthy. Its last log lines:" >&2
    docker compose logs --tail 40 server >&2
    exit 1
  fi
  sleep 5
done
echo "server healthy"

sh ops/staging/sync-db-role.sh --check
