#!/usr/bin/env bash
# Generic SQLite backup integrity check script for malex-ops-agent.
# Always copies the latest backup file to a temporary file before running
# PRAGMA integrity_check — never opens the live database directly.

set -euo pipefail

BACKUP_DIR="${DB_BACKUP_DIR:-/var/backups/booth}"
DB_NAME="${DB_NAME:-booth}"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/malex-ops-agent"
STATE_FILE="${STATE_DIR}/db-integrity.json"

mkdir -p "${STATE_DIR}"

LATEST_BACKUP="$(find "${BACKUP_DIR}" -maxdepth 1 -type f -name '*.db' -printf '%T@ %p\n' 2>/dev/null | sort -nr | head -n 1 | cut -d' ' -f2-)"
if [ -z "${LATEST_BACKUP}" ]; then
  echo "No SQLite backup found in ${BACKUP_DIR}" >&2
  exit 1
fi

TMP_COPY="$(mktemp "${TMPDIR:-/tmp}/db-integrity.XXXXXX.db")"
trap 'rm -f "${TMP_COPY}"' EXIT

cp -- "${LATEST_BACKUP}" "${TMP_COPY}"
RESULT="$(sqlite3 "${TMP_COPY}" 'PRAGMA integrity_check;' 2>&1 || true)"
NOW_SEC="$(date +%s)"

if [ "${RESULT}" = "ok" ]; then
  OK_JSON="true"
  EXIT_CODE=0
else
  OK_JSON="false"
  EXIT_CODE=1
fi

TMP_STATE="$(mktemp "${STATE_DIR}/.db-integrity.XXXXXX.json")"
cat >"${TMP_STATE}" <<EOF
{"checked_at":${NOW_SEC},"ok":${OK_JSON},"databases":{"${DB_NAME}":{"checked_at":${NOW_SEC},"ok":${OK_JSON}}}}
EOF
mv -f "${TMP_STATE}" "${STATE_FILE}"

echo "integrity_check (${DB_NAME}): ${RESULT}"
exit "${EXIT_CODE}"
