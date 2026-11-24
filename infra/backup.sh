#!/usr/bin/env bash
# Daily encrypted PostgreSQL backup (ADR-0002): pg_dump | gzip | age -> separate location.
#
# Required env (e.g. from infra/.env):
#   AGE_RECIPIENT   age public key (age1...) of the OFFLINE backup key; the private key never
#                   lives on this server, so a compromised server cannot read old backups.
#   BACKUP_DIR      directory on a SEPARATE disk / mount (NFS, object-storage mount, ...).
# Optional:
#   BACKUP_REMOTE   rclone remote path (e.g. "offsite:sbg-backups"); if set, the file is copied there too.
#   BACKUP_RETENTION_DAYS  local retention, default 30.
#   POSTGRES_USER / POSTGRES_DB  default sbg_owner / sbg.
#
# Cron example (03:15 every day):
#   15 3 * * * cd /opt/sbg && set -a && . infra/.env && set +a && infra/backup.sh >> /var/log/sbg-backup.log 2>&1
set -euo pipefail

: "${AGE_RECIPIENT:?AGE_RECIPIENT is required}"
: "${BACKUP_DIR:?BACKUP_DIR is required}"
POSTGRES_USER="${POSTGRES_USER:-sbg_owner}"
POSTGRES_DB="${POSTGRES_DB:-sbg}"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
COMPOSE=(docker compose -f "${SCRIPT_DIR}/docker-compose.yml")

command -v age >/dev/null 2>&1 || { echo "age is not installed (https://age-encryption.org)" >&2; exit 1; }
mkdir -p "${BACKUP_DIR}"
umask 077

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
final="${BACKUP_DIR}/sbg-${stamp}.sql.gz.age"
tmp="${final}.partial"
trap 'rm -f "${tmp}"' EXIT

# Plain-text dump streamed through gzip and age; nothing unencrypted touches the disk.
"${COMPOSE[@]}" exec -T postgres \
  pg_dump --username="${POSTGRES_USER}" --dbname="${POSTGRES_DB}" --no-owner --no-privileges \
  | gzip -9 \
  | age --encrypt --recipient "${AGE_RECIPIENT}" --output "${tmp}"

# Refuse to keep an empty/truncated file (pipefail already catches failing stages).
if [ ! -s "${tmp}" ]; then
  echo "backup is empty" >&2
  exit 1
fi
mv "${tmp}" "${final}"
trap - EXIT
echo "backup written: ${final}"

if [ -n "${BACKUP_REMOTE:-}" ]; then
  rclone copy "${final}" "${BACKUP_REMOTE}"
  echo "backup copied to remote"
fi

find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'sbg-*.sql.gz.age' -mtime +"${RETENTION_DAYS}" -delete

# Restore (on a trusted machine holding the private key):
#   age --decrypt -i backup-key.txt sbg-<stamp>.sql.gz.age | gunzip | psql -U sbg_owner -d sbg
