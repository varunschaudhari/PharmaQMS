#!/usr/bin/env sh
# Creates the staging environment's configuration once (never overwrites):
#   server/.env  fresh JWT and signing secrets; WhatsApp in console mode, so nothing is sent
#   .env         compose settings: files, project name, public host name, demo password, and the
#                database account passwords (MONGO_*; added to an existing .env if missing)
# Usage (from the repo root on the server):
#   sh ops/staging/setup-env.sh <public-host-name> [extra host names, space-separated]
set -eu
cd "$(dirname "$0")/../.."
HOST="${1:?usage: sh ops/staging/setup-env.sh <public-host-name> [extra host names]}"
ALIASES="${2:-}"
secret() { openssl rand -hex 32; }

if [ -f server/.env ]; then
  echo "server/.env exists — left unchanged"
else
  sed -e "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=$(secret)|" \
      -e "s|^JWT_REFRESH_SECRET=.*|JWT_REFRESH_SECRET=$(secret)|" \
      -e "s|^JWT_SIGNING_SECRET=.*|JWT_SIGNING_SECRET=$(secret)|" \
      -e "s|^WHATSAPP_TRANSPORT=.*|WHATSAPP_TRANSPORT=console|" \
      -e "s|^WHATSAPP_WEBHOOK_VERIFY_TOKEN=.*|WHATSAPP_WEBHOOK_VERIFY_TOKEN=$(secret)|" \
      server/.env.example > server/.env
  chmod 600 server/.env
  echo "server/.env created"
fi

if [ -f .env ]; then
  echo ".env exists — left unchanged"
else
  # Meets the PLT-1 password policy: upper and lower case, a digit and a special character.
  {
    echo "COMPOSE_PROJECT_NAME=pharmaqms-staging"
    echo "COMPOSE_FILE=docker-compose.yml:docker-compose.staging.yml"
    echo "STAGING_HOST=$HOST"
    echo "STAGING_ALIASES=$ALIASES"
    echo "SEED_DEMO_PASSWORD=Pqms-$(openssl rand -hex 5)-Ab1"
  } > .env
  chmod 600 .env
  echo ".env created (demo password: see SEED_DEMO_PASSWORD in .env)"
fi

# SPEC §5.1: database accounts (hex, so they are safe inside connection strings). Added only when
# missing; existing values are never changed. Then: sh ops/staging/sync-db-role.sh
for key in MONGO_ADMIN_PASSWORD MONGO_APP_PASSWORD MONGO_BACKUP_PASSWORD; do
  if ! grep -q "^${key}=" .env; then
    echo "${key}=$(secret)" >> .env
    echo "${key} added to .env"
  fi
done
