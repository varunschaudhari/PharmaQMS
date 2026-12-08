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
| mongo, redis | 127.0.0.1 only | Database (authentication required, see below) and job queue |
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
docker compose up -d mongo                            # the database first
sh ops/staging/sync-db-role.sh                        # its accounts (see "Database accounts")
docker compose up -d --build                          # build and start everything
sh ops/staging/sync-db-role.sh --check                # covers the collections the server just created
docker compose run --rm seed                          # load the demo data (safe to repeat)
```

The demo password for every user is `SEED_DEMO_PASSWORD` in `/opt/pharmaqms/.env`. It is also
the e-signature credential. The user list is printed at the end of the seed.

## Updating to a newer commit

```sh
git -c core.autocrlf=false archive --format=tar HEAD | ssh root@SERVER "tar -x -C /opt/pharmaqms"
ssh root@SERVER "cd /opt/pharmaqms && sh ops/staging/sync-db-role.sh && docker compose up -d --build && sh ops/staging/sync-db-role.sh --check"
```

Run the database role sync both before and after `up`. The first run covers the existing
collections; the second covers any collection the new release created at start-up. Until the second
run, a new collection can be read and added to, but not updated.

`server/.env` and `.env` are not in the archive, so they are kept. Run the seed again only if
the release adds sample data. It only adds missing items.

## Database accounts (SPEC §5.1)

MongoDB runs with authentication (`--auth`). There are three accounts, with passwords in `.env`
(`sh ops/staging/setup-env.sh` adds any that are missing; it never changes existing ones):

| Account | Used by | Rights |
|---|---|---|
| `pharmaqms_app` | server, seed | role `pharmaqmsApp`: read and insert in every collection; update and delete only outside the append-only collections |
| `pharmaqms_backup` | backup | MongoDB's built-in `backup` role (mongodump) |
| `pharmaqms_admin` | maintenance only | `root`; never used by the application |

The append-only collections are `auditEvents`, `signatures`, `logbookEntries`,
`roomCleaningEntries` and `trainingAssessmentAttempts`. The application's own code refuses every
edit to them too; the database account is the second, independent control that SPEC §5.1 asks
for ("insert-only privileges"). `sh ops/staging/sync-db-role.sh --check` proves it: it tries to
update and delete in each of them as the application account and expects to be refused.

`ops/backup/restore.sh` needs the admin account in its target URI, for example
`mongodb://pharmaqms_admin:<password>@127.0.0.1:27017/pharmaqms?authSource=admin`.

Enabling authentication on a database that ran without it (done on staging on 2026-12-08):

1. Back up the database.
2. Copy the new release to the server.
3. `sh ops/staging/setup-env.sh pharmaeqms.tech` adds the three passwords to `.env`.
4. `sh ops/staging/sync-db-role.sh` creates the accounts while authentication is still off.
5. `docker compose up -d --build` restarts the database with `--auth`, and the server and backup
   with their accounts.
6. `sh ops/staging/sync-db-role.sh --check`.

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
