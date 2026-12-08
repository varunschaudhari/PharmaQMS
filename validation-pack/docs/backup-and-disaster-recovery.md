# PharmaQMS — Backup, Restore & Disaster Recovery

SPEC.md §5.4 ("Backups: automated daily, tested restore procedure documented") and §5.5.

## 1. What is backed up

Everything that defines the regulated record lives in MongoDB:

- the audit trail
- e-signatures
- documents and versions (metadata)
- training, equipment, rooms, lots
- users, roles and tenants

Uploaded files (document versions, certificates, logbook photos) live in the configured file
storage. **They are not in the database dump** and must be backed up with the storage they're in;
see §5.

## 2. Automated daily backup

The `backup` service in `docker-compose.yml` runs `ops/backup/backup-loop.sh` in a `mongo:7`
container:

| Item | Value |
|---|---|
| Schedule | Daily at `BACKUP_TIME_UTC` (default 20:30 UTC = 02:00 IST). Also runs at start-up if the newest backup is more than 24 hours old, so downtime never silently skips a day. |
| Method | `mongodump --archive --gzip` of the whole `pharmaqms` database, as the `pharmaqms_backup` account (MongoDB's built-in `backup` role; on staging and production the database requires authentication) |
| Files per run | `pharmaqms-<UTC stamp>.archive.gz`, its `.sha256` checksum, and `.counts.json` (per-collection document counts taken just before the dump) |
| Location | `./.data/backups` on the Docker host |
| Retention | `RETENTION_DAYS` (default 30); older sets are deleted automatically |
| Monitoring | `docker compose logs backup`; each run logs the archive name and size, and failures are logged as `ERROR` |

Run a backup on demand:

```
docker compose run --rm backup /ops/backup-loop.sh --once
```

## 3. Restore verification (tested restore)

`ops/backup/verify-restore.sh [archive]` restores an archive into a **throwaway** `mongo:7`
container (no published ports, removed afterwards), never the live database, and checks:

1. The SHA-256 checksum matches the one written at backup time.
2. `mongorestore` completes without error.
3. Every collection counted at backup time is present, with at least that many documents.
   Regulated data is append-only or soft-delete only, so counts never legitimately shrink.
4. `auditEvents` and `signatures` are non-empty whenever they were non-empty at backup time.

It writes a plain-text evidence report next to the archive (`*.restore-test.txt`), ending in
`RESULT: PASS` or `RESULT: FAIL`, and exits non-zero on failure.

**Required cadence:** run it monthly, and after any change to the backup set-up. File each report
with the validation records.

### Rehearsal evidence (development, 2026-11-13)

This rehearsal used a synthetic database: 250 audit events, 12 signatures and 40 equipment records.

- **Good archive:** `RESULT: PASS`. Checksum OK, restore OK, all counts matched.
- **Deliberately tampered archive:** `RESULT: FAIL`. The checksum mismatch was detected.
- **`restore.sh` without its confirmation flag:** refused, with exit code 2.

Repeat this on the production host after deployment and file the report as the qualification
evidence.

## 4. Disaster recovery procedure

1. Pick the archive: the newest one whose restore test passed. Copy it, with its `.sha256`, to the
   recovery host.
2. Run `ops/backup/verify-restore.sh <archive>` and continue only on `RESULT: PASS`.
3. Stop the `server` service so no writes happen during the restore.
4. Restore:
   ```
   ops/backup/restore.sh <archive> mongodb://<host>:<port>/pharmaqms --i-understand-this-replaces-data
   ```
   This verifies the checksum first, then runs `mongorestore --drop`. To run it from inside the
   compose network, see the header of `restore.sh`. Where the database requires authentication,
   the URI must use the administrator account (`pharmaqms_admin`, password in `.env`): the
   application's account cannot drop or rewrite the audit trail, by design. Afterwards run
   `docker compose run --rm db-indexes` (a backup from an older release may lack newer indexes),
   `sh ops/staging/sync-db-role.sh` and `sh ops/staging/sync-db-role.sh --check`.
5. Restore the uploaded-files storage to the same point in time (see §5).
6. Start `server`. It checks the database first and does not start if a collection, an index or
   an account right is missing (`docker compose logs server` names it). Spot-check a document, an equipment record and their History tabs. Confirm the
   newest audit events date from just before the backup time.
7. Record the incident, the archive used and the data-loss window in the validation-pack change
   log or incident log.

**Recovery objectives** (defaults; to be agreed with the customer):
- **RPO:** 24 hours (daily backup).
- **RTO:** under 4 hours (restore of a single-site database).

## 5. Responsibilities and limits

**Off-site copy.** `./.data/backups` sits on the same host as the database, so on its own it
protects against corruption and operator error but **not** against losing the host. The opt-in
`backup-offsite` service provides the off-site copy:
1. Copy `ops/backup/offsite.env.example` to `ops/backup/offsite.env` (gitignored) and set the
   remote: S3 in an India region per SPEC §11 question 6, Azure, GCS or SFTP.
2. Start it with `docker compose --profile offsite up -d backup-offsite`.

Every hour it copies new backup sets with `rclone`, verifies them by checksum (`rclone check`),
and writes `./.data/backups/offsite-status.txt` (`result=OK` or `FAILED`). Alert on `FAILED` or
on a stale `last_run_utc`. It **never deletes** on the remote, so a compromised host can't erase
the off-site copies. Set retention with the bucket's lifecycle or object-lock policy, at least as
long as the local 30 days.

Rehearsal (development, 2026-11-13): copy and checksum verification to a stand-in remote →
`result=OK`; a misconfigured remote → `result=FAILED`, exit code 1.

**Uploaded files.** Back up the file-storage location (local disk volume, or S3 versioning and
replication) on the same schedule.

**Consistency.** A standalone `mongodump` is not a point-in-time snapshot. Writes during the dump
can appear in the archive, but regulated data is never deleted or rewritten. For point-in-time
recovery, run MongoDB as a replica set and use `--oplog`, or use MongoDB Atlas continuous backup.

**Access.** Backups contain all tenant data, including personal data. Restrict access to the
backup directory and its off-site copy, and encrypt the off-site copy at rest.
