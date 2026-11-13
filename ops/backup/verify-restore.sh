#!/usr/bin/env bash
# SPEC.md §5.4 "tested restore procedure" / §5.5 vendor qualification pack. Restores a backup
# archive into a THROWAWAY mongo:7 container (never the live database) and checks it:
#   1. the archive's SHA-256 matches the checksum written at backup time
#   2. mongorestore completes without error
#   3. every collection counted at backup time exists after restore with at least that many
#      documents (regulated data is append-only / soft-delete only, so counts never shrink)
#   4. the append-only audit trail (auditEvents) and signatures were restored and are non-empty
#      whenever they were non-empty at backup time
# Writes a plain-text evidence report next to the archive and exits non-zero on any failure.
#
# Usage (from the repo root, Docker required):
#   ops/backup/verify-restore.sh                      # newest archive in .data/backups
#   ops/backup/verify-restore.sh path/to/pharmaqms-<stamp>.archive.gz
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-.data/backups}"
ARCHIVE="${1:-$(ls -1t "${BACKUP_DIR}"/pharmaqms-*.archive.gz 2>/dev/null | head -n 1 || true)}"
if [[ -z "${ARCHIVE}" || ! -f "${ARCHIVE}" ]]; then
  echo "No backup archive found (looked in ${BACKUP_DIR})." >&2
  exit 2
fi

# Keep the directory exactly as given (no `cd && pwd`): on Windows/Git Bash that rewrites C:/… into
# /c/…, which the Windows docker CLI then misreads.
ARCHIVE_DIR="$(dirname "${ARCHIVE}")"
ARCHIVE_NAME="$(basename "${ARCHIVE}")"
BASE="${ARCHIVE_NAME%.archive.gz}"
COUNTS_FILE="${ARCHIVE_DIR}/${BASE}.counts.json"
REPORT="${ARCHIVE_DIR}/${BASE}.restore-test.txt"
CONTAINER="pharmaqms-restore-test-$$"
STATUS="PASS"

report() { echo "$*" | tee -a "${REPORT}"; }
fail() { STATUS="FAIL"; report "FAIL: $*"; }
cleanup() { docker rm -f "${CONTAINER}" >/dev/null 2>&1 || true; }
trap cleanup EXIT

: > "${REPORT}"
report "PharmaQMS backup restore test"
report "Archive:   ${ARCHIVE_NAME}"
report "Run at:    $(date -u +%Y-%m-%dT%H:%M:%SZ) (UTC)"
report "Host:      $(hostname)"

# 1. Checksum
if [[ -f "${ARCHIVE_DIR}/${ARCHIVE_NAME}.sha256" ]]; then
  if (cd "${ARCHIVE_DIR}" && sha256sum -c "${ARCHIVE_NAME}.sha256" >/dev/null 2>&1); then
    report "OK:   SHA-256 checksum matches"
  else
    fail "SHA-256 checksum does not match ${ARCHIVE_NAME}.sha256"
  fi
else
  fail "checksum file ${ARCHIVE_NAME}.sha256 is missing"
fi

# 2. Restore into a throwaway container (no published ports — it is never reachable).
docker run -d --name "${CONTAINER}" mongo:7 >/dev/null
for _ in $(seq 1 60); do
  if docker exec "${CONTAINER}" mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' >/dev/null 2>&1; then break; fi
  sleep 1
done
docker cp "${ARCHIVE}" "${CONTAINER}:/tmp/restore.archive.gz"
if docker exec "${CONTAINER}" mongorestore --archive=/tmp/restore.archive.gz --gzip --quiet; then
  report "OK:   mongorestore completed"
else
  fail "mongorestore exited with an error"
fi

# 3 + 4. Compare per-collection counts against what was recorded at backup time.
if [[ ! -f "${COUNTS_FILE}" ]]; then
  fail "counts manifest ${BASE}.counts.json is missing"
else
  docker cp "${COUNTS_FILE}" "${CONTAINER}:/tmp/counts.json"
  if ! docker exec "${CONTAINER}" mongosh --quiet --eval '
      const expected = JSON.parse(fs.readFileSync("/tmp/counts.json", "utf8"));
      const target = db.getSiblingDB(expected.database);
      let ok = true;
      print(`Database:  ${expected.database} (counts taken ${expected.takenAt})`);
      for (const [name, count] of Object.entries(expected.counts)) {
        const actual = target.getCollection(name).countDocuments({});
        const good = actual >= count;
        if (!good) ok = false;
        print(`${good ? "OK:  " : "FAIL:"} ${name}: expected >= ${count}, restored ${actual}`);
      }
      for (const critical of ["auditEvents", "signatures"]) {
        if ((expected.counts[critical] ?? 0) > 0 && target.getCollection(critical).countDocuments({}) === 0) {
          ok = false;
          print(`FAIL: ${critical} is empty after restore`);
        }
      }
      if (!ok) quit(1);
    ' | tee -a "${REPORT}"; then
    STATUS="FAIL"
  fi
fi

report "RESULT:    ${STATUS}"
[[ "${STATUS}" == "PASS" ]]
