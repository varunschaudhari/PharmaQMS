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
| db-indexes | none, run on demand | Creates the release's collections and indexes as the database administrator (see "Database accounts") |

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
sh ops/staging/update.sh                              # collections and indexes, role, start, check
docker compose run --rm seed                          # load the demo data (safe to repeat)
```

The demo password for every user is `SEED_DEMO_PASSWORD` in `/opt/pharmaqms/.env`. It is also
the e-signature credential. The user list is printed at the end of the seed.

## Updating to a newer commit

```sh
git -c core.autocrlf=false archive --format=tar HEAD | ssh root@SERVER "tar -x -C /opt/pharmaqms"
ssh root@SERVER "cd /opt/pharmaqms && sh ops/staging/update.sh"
```

`ops/staging/update.sh` runs four steps in this order:

1. `docker compose run --rm --build db-indexes` creates any collection or index the release adds,
   as the database administrator (the application's account cannot).
2. `sh ops/staging/sync-db-role.sh` lets the application's account edit the new collections
   that are not append-only.
3. `docker compose up -d` builds and starts the release. The server checks the database before
   it starts: if a collection or index is missing, or the account's rights do not match the
   append-only list, it logs each problem and does not start.
4. `sh ops/staging/sync-db-role.sh --check` proves the append-only collections still accept only
   reads and inserts.

If the server does not start, `docker compose logs server` names the step that was missed.

`server/.env` and `.env` are not in the archive, so they are kept. Run the seed again only if
the release adds sample data. It only adds missing items.

## Database accounts (SPEC §5.1)

MongoDB runs with authentication (`--auth`). There are three accounts, with passwords in `.env`
(`sh ops/staging/setup-env.sh` adds any that are missing; it never changes existing ones):

| Account | Used by | Rights |
|---|---|---|
| `pharmaqms_app` | server, seed | role `pharmaqmsApp`: read and insert in every collection; update and delete only outside the append-only collections; no creating collections or indexes |
| `pharmaqms_backup` | backup | MongoDB's built-in `backup` role (mongodump) |
| `pharmaqms_admin` | db-indexes, maintenance | `root`; never used by the application server |

The append-only collections are `auditEvents`, `signatures`, `logbookEntries`,
`roomCleaningEntries` and `trainingAssessmentAttempts`. The application's own code refuses every
edit to them too; the database account is the second, independent control that SPEC §5.1 asks
for ("insert-only privileges"). `sh ops/staging/sync-db-role.sh --check` proves it: it tries to
update, delete and add an index in each of them as the application account and expects to be
refused.

The application's account cannot create collections or indexes either. An index with
`expireAfterSeconds` on an append-only collection would make MongoDB delete its documents, so only
the administrator creates indexes, in the db-indexes step. With `MONGODB_RESTRICTED_ACCOUNT=1` (set
for the server and the seed in `docker-compose.staging.yml`) the application doesn't try to create
them, and checks at start-up that they exist.

`ops/backup/restore.sh` needs the admin account in its target URI, for example
`mongodb://pharmaqms_admin:<password>@127.0.0.1:27017/pharmaqms?authSource=admin`.

Enabling authentication on a database that ran without it (done on staging on 2026-12-08):

1. Back up the database.
2. Copy the new release to the server.
3. `sh ops/staging/setup-env.sh pharmaeqms.tech` adds the three passwords to `.env`.
4. `sh ops/staging/sync-db-role.sh` creates the accounts while authentication is still off.
5. `sh ops/staging/update.sh` restarts the database with `--auth`, and the server and backup
   with their accounts, then runs the check.

## Starting again from an empty database

```sh
docker compose down
docker volume rm pharmaqms-staging_mongo-data
docker compose up -d mongo
sh ops/staging/sync-db-role.sh       # a new database has no accounts: creates them again
sh ops/staging/update.sh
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
