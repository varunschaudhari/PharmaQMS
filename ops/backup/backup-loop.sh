#!/usr/bin/env bash
# SPEC.md §5.4 "Backups: automated daily" — runs inside the `backup` service (mongo:7 image, which
# ships mongodump + mongosh). Once a day at BACKUP_TIME_UTC it writes, into /backups:
#   pharmaqms-<UTC timestamp>.archive.gz     gzip'd mongodump archive of the whole database
#   pharmaqms-<UTC timestamp>.counts.json    per-collection document counts taken just BEFORE
#                                            the dump (used by verify-restore.sh)
#   pharmaqms-<UTC timestamp>.archive.gz.sha256
# and deletes sets older than RETENTION_DAYS. A backup also runs at start-up when the newest
# archive is more than 24 h old, so a host that was down overnight doesn't silently skip a day.
set -euo pipefail

MONGO_URI="${MONGO_URI:?MONGO_URI is required}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_TIME_UTC="${BACKUP_TIME_UTC:-20:30}" # 02:00 IST
RETENTION_DAYS="${RETENTION_DAYS:-30}"

log() { echo "[backup $(date -u +%Y-%m-%dT%H:%M:%SZ)] $*"; }

run_backup() {
  local stamp base
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  base="${BACKUP_DIR}/pharmaqms-${stamp}"
  mkdir -p "${BACKUP_DIR}"

  # Counts first: regulated collections are append-only or soft-delete only (Iron Rules 2/3), so a
  # write that lands during the dump can only make the archive LARGER than these numbers.
  mongosh "${MONGO_URI}" --quiet --eval '
    const counts = {};
    db.getCollectionNames().sort().forEach((name) => { counts[name] = db.getCollection(name).countDocuments({}); });
    print(JSON.stringify({ takenAt: new Date().toISOString(), database: db.getName(), counts }));
  ' > "${base}.counts.json"

  mongodump --uri="${MONGO_URI}" --archive="${base}.archive.gz" --gzip
  (cd "${BACKUP_DIR}" && sha256sum "$(basename "${base}.archive.gz")" > "$(basename "${base}.archive.gz").sha256")
  log "wrote $(basename "${base}.archive.gz") ($(du -h "${base}.archive.gz" | cut -f1))"

  find "${BACKUP_DIR}" -maxdepth 1 -name 'pharmaqms-*' -type f -mtime "+${RETENTION_DAYS}" -print -delete | sed 's/^/[backup] pruned /' || true
}

newest_age_seconds() {
  local newest
  newest="$(ls -1t "${BACKUP_DIR}"/pharmaqms-*.archive.gz 2>/dev/null | head -n 1 || true)"
  if [[ -z "${newest}" ]]; then echo 999999999; return; fi
  echo $(( $(date -u +%s) - $(stat -c %Y "${newest}") ))
}

seconds_until_next_run() {
  local now target
  now="$(date -u +%s)"
  target="$(date -u -d "today ${BACKUP_TIME_UTC}" +%s)"
  if (( target <= now )); then target="$(date -u -d "tomorrow ${BACKUP_TIME_UTC}" +%s)"; fi
  echo $(( target - now ))
}

if [[ "${1:-}" == "--once" ]]; then
  run_backup
  exit 0
fi

log "started: daily at ${BACKUP_TIME_UTC} UTC, keeping ${RETENTION_DAYS} days in ${BACKUP_DIR}"
if (( $(newest_age_seconds) > 86400 )); then
  log "newest backup is older than 24h (or none exists) — running one now"
  run_backup || log "ERROR: start-up backup failed"
fi

while true; do
  wait_s="$(seconds_until_next_run)"
  log "next backup in ${wait_s}s"
  sleep "${wait_s}"
  run_backup || log "ERROR: scheduled backup failed"
done
