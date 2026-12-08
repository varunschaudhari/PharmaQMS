#!/usr/bin/env sh
# SPEC §5.1: keeps the application's database account in step with the collections, so the audit
# trail and the other append-only collections stay insert-only for the app. Run on the server from
# the repo root; ops/staging/update.sh runs it after db-indexes and again (--check) after start-up:
#   sh ops/staging/sync-db-role.sh           create the accounts (first run) and update the app role
#   sh ops/staging/sync-db-role.sh --check   ... and prove the app account cannot edit them
# Passwords are read from .env and passed as environment variables, never on the command line.
set -eu
cd "$(dirname "$0")/../.."
# Only the three keys are read: .env is compose configuration, not shell code (values may have spaces).
env_value() { sed -n "s/^$1=//p" .env | tail -n 1; }
MONGO_ADMIN_PASSWORD="$(env_value MONGO_ADMIN_PASSWORD)"
MONGO_APP_PASSWORD="$(env_value MONGO_APP_PASSWORD)"
MONGO_BACKUP_PASSWORD="$(env_value MONGO_BACKUP_PASSWORD)"
: "${MONGO_ADMIN_PASSWORD:?add MONGO_ADMIN_PASSWORD to .env (sh ops/staging/setup-env.sh adds missing ones)}"
export MONGO_ADMIN_PASSWORD MONGO_APP_PASSWORD MONGO_BACKUP_PASSWORD
PRIVILEGE_CHECK=0
if [ "${1:-}" = "--check" ]; then PRIVILEGE_CHECK=1; fi
export PRIVILEGE_CHECK
# Copied in rather than mounted, so this also works on a database container started before it existed.
docker compose cp ops/mongo/app-role.js mongo:/tmp/pharmaqms-app-role.js
docker compose exec -T -e MONGO_ADMIN_PASSWORD -e MONGO_APP_PASSWORD -e MONGO_BACKUP_PASSWORD -e PRIVILEGE_CHECK mongo \
  mongosh --quiet --nodb /tmp/pharmaqms-app-role.js
