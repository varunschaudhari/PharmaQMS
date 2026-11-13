#!/bin/sh
# SPEC.md §5.4 backups — the OFF-SITE copy. Runs in the `backup-offsite` service (rclone image,
# opt-in compose profile `offsite`). Every OFFSITE_INTERVAL_MINUTES it copies the nightly backup
# sets from /backups to RCLONE_REMOTE, then verifies them one-way (`rclone check`). It only ever
# COPIES: nothing on the remote is deleted here, so off-site retention is governed by the remote's
# own lifecycle / object-lock policy, never by this host — losing or compromising the host can't
# erase the off-site copies.
#
# Writes /backups/offsite-status.txt after every run (time, result, file count) for monitoring.
set -eu

: "${RCLONE_REMOTE:?RCLONE_REMOTE is required, e.g. offsite:pharmaqms-backups/site-1}"
INTERVAL_MINUTES="${OFFSITE_INTERVAL_MINUTES:-60}"
STATUS_FILE="/backups/offsite-status.txt"

log() { echo "[offsite $(date -u +%Y-%m-%dT%H:%M:%SZ)] $*"; }

sync_once() {
  if rclone copy /backups "${RCLONE_REMOTE}" --include 'pharmaqms-*' --checksum --no-traverse \
    && rclone check /backups "${RCLONE_REMOTE}" --include 'pharmaqms-*' --one-way --checksum; then
    count="$(ls -1 /backups/pharmaqms-*.archive.gz 2>/dev/null | wc -l | tr -d ' ')"
    printf 'last_run_utc=%s\nresult=OK\nremote=%s\nlocal_archives=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${RCLONE_REMOTE}" "${count}" > "${STATUS_FILE}"
    log "OK — ${count} archive set(s) present and verified on ${RCLONE_REMOTE}"
  else
    printf 'last_run_utc=%s\nresult=FAILED\nremote=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${RCLONE_REMOTE}" > "${STATUS_FILE}"
    log "ERROR: off-site copy or verification failed"
    return 1
  fi
}

if [ "${1:-}" = "--once" ]; then
  sync_once
  exit $?
fi

log "started: copying /backups to ${RCLONE_REMOTE} every ${INTERVAL_MINUTES} min"
while true; do
  sync_once || true
  sleep "$((INTERVAL_MINUTES * 60))"
done
