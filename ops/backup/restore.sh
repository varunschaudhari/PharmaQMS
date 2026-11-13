#!/usr/bin/env bash
# SPEC.md §5.4 disaster recovery: restores a backup archive INTO A LIVE DATABASE, replacing the
# collections it contains (mongorestore --drop). Deliberately hard to run by accident: it needs the
# archive, the target URI, and an explicit confirmation flag, and it verifies the checksum first.
# Always run ops/backup/verify-restore.sh on the archive beforehand.
#
# Usage:
#   ops/backup/restore.sh <archive.gz> <target-mongodb-uri> --i-understand-this-replaces-data
#
# The target URI must include the database name (e.g. mongodb://localhost:27019/pharmaqms).
# mongorestore/sha256sum must be on PATH — or run it inside the backup container:
#   docker compose run --rm --entrypoint bash -v "$PWD/ops/backup:/ops:ro" backup \
#     /ops/restore.sh /backups/<archive.gz> mongodb://mongo:27017/pharmaqms --i-understand-this-replaces-data
set -euo pipefail

ARCHIVE="${1:-}"
TARGET_URI="${2:-}"
CONFIRM="${3:-}"

if [[ -z "${ARCHIVE}" || -z "${TARGET_URI}" || "${CONFIRM}" != "--i-understand-this-replaces-data" ]]; then
  sed -n '2,15p' "$0"
  exit 2
fi
if [[ ! -f "${ARCHIVE}" ]]; then
  echo "Archive not found: ${ARCHIVE}" >&2
  exit 2
fi

ARCHIVE_DIR="$(dirname "${ARCHIVE}")"
ARCHIVE_NAME="$(basename "${ARCHIVE}")"
if ! (cd "${ARCHIVE_DIR}" && sha256sum -c "${ARCHIVE_NAME}.sha256"); then
  echo "Checksum verification failed — refusing to restore ${ARCHIVE_NAME}." >&2
  exit 1
fi

SOURCE_DB="$(basename "${ARCHIVE_NAME%.archive.gz}" | sed 's/^pharmaqms-.*$/pharmaqms/')"
TARGET_DB="$(echo "${TARGET_URI}" | sed -E 's#^mongodb(\+srv)?://[^/]+/([^?]+).*$#\2#')"

echo "Restoring ${ARCHIVE_NAME} into ${TARGET_URI} (database '${TARGET_DB}', collections in the archive are replaced)…"
mongorestore --uri="${TARGET_URI}" --archive="${ARCHIVE}" --gzip --drop \
  --nsFrom="${SOURCE_DB}.*" --nsTo="${TARGET_DB}.*"
echo "Restore complete at $(date -u +%Y-%m-%dT%H:%M:%SZ) (UTC). Record this restore in the validation-pack CHANGELOG / incident log."
