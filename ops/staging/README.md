# Staging environment (demo data)

SPEC.md §6 lists dev / staging / prod environments. Staging runs the same Docker images as
production on one Linux server, behind HTTPS, loaded with demo data for testing and design-partner
walkthroughs.

**Staging is not production.** It must never hold real GMP records. Its database must never be
promoted to production either: the audit trail can't be changed and records can't be deleted
(CLAUDE.md Iron Rules 2 and 3), so demo data could never be removed. Production starts from an
empty database.

## What runs

| Service | Exposed | Purpose |
|---|---|---|
| caddy | ports 80 and 443, public | HTTPS (Let's Encrypt) in front of the client |
| client | 127.0.0.1:5174 | React app; its nginx forwards `/api/*` to the server |
| server | 127.0.0.1:4000 | NestJS API (`NODE_ENV=production`) |
| mongo, redis | 127.0.0.1 only | Database and job queue |
| backup | none | Nightly mongodump to `.data/backups` (SPEC §5.4) |
| seed | none, run on demand | Loads the demo tenant, users and sample records |

## First deployment

Prerequisites: Docker with the compose plugin, ports 80 and 443 open, and a DNS A record pointing
the host name (here `pharmaeqms.tech`) at the server. Until that record exists, a temporary
`<ip-with-dashes>.sslip.io` name (for example `189-72-177-39.sslip.io`) can be added as an
alias. It resolves to the IP with no setup, and Caddy gets a certificate for it too.

```sh
# 1. Copy the code to the server (from a developer machine; nothing is pushed anywhere):
git -c core.autocrlf=false archive --format=tar HEAD | ssh root@SERVER "mkdir -p /opt/pharmaqms && tar -x -C /opt/pharmaqms"

# 2. On the server:
cd /opt/pharmaqms
sh ops/staging/setup-env.sh pharmaeqms.tech 189-72-177-39.sslip.io   # creates server/.env and .env once
docker compose up -d --build                          # build and start
docker compose run --rm seed                          # load the demo data (safe to repeat)
```

The demo password for every user is `SEED_DEMO_PASSWORD` in `/opt/pharmaqms/.env`. It is also
the e-signature credential. The user list is printed at the end of the seed.

## Updating to a newer commit

```sh
git -c core.autocrlf=false archive --format=tar HEAD | ssh root@SERVER "tar -x -C /opt/pharmaqms"
ssh root@SERVER "cd /opt/pharmaqms && docker compose up -d --build"
```

`server/.env` and `.env` are not in the archive, so they are kept. Run the seed again only if
the release adds sample data. It only adds missing items.

## Starting again from an empty database

```sh
docker compose down
docker volume rm pharmaqms-staging_mongo-data
docker compose up -d
docker compose run --rm seed
```

## Changing the host name

Edit `STAGING_HOST` (and `STAGING_ALIASES`) in `/opt/pharmaqms/.env`, then run
`docker compose up -d server caddy`. QR codes are built from `STAGING_HOST` each time they are
shown, so existing records pick up the new address; labels printed earlier keep the old one.

## Notes

- Notifications: WhatsApp runs in `console` mode, so nothing is sent; messages appear in
  `docker compose logs server`.
- The client is built for the demo tenant (`VITE_DEFAULT_TENANT_ID`, docker-compose.yml).
- Change Control's document gate (CHG-6) is off by default. Turn it on per document type under
  Settings → Change control to try it.
