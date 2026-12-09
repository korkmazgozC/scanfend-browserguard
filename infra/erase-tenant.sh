#!/usr/bin/env bash
# Erases ONE tenant and everything stored for it (docs/adr/0025-kiraci-silme.md,
# docs/DEPLOYMENT.md §11): devices, events, policy and its history, admins, sessions, SIEM
# settings and the tenant's audit chain. There is no undo.
#
# Runs tenant_erase() inside the postgres container as the OWNER role; the API role cannot call
# it. The tenant's exact name is asked for on the terminal and must match. From the repository
# root, on the server:
#   sudo bash infra/erase-tenant.sh <tenantId>
# List tenants and their ids:
#   docker compose -f infra/docker-compose.yml run --rm migrate node dist/admin.js tenant:list
#
# Optional env (e.g. from infra/.env):
#   POSTGRES_USER / POSTGRES_DB  default sbg_owner / sbg.
#
# Backups made before the erasure still contain the tenant until they age out
# (BACKUP_RETENTION_DAYS, infra/backup.sh); remove them earlier if the request requires it.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ENV_FILE="${SBG_ENV_FILE:-${SCRIPT_DIR}/.env}"
env_get() { [ -f "${ENV_FILE}" ] && sed -n "s/^$1=//p" "${ENV_FILE}" | tail -n 1 || true; }
PG_USER="${POSTGRES_USER:-$(env_get POSTGRES_USER)}"
PG_DB="${POSTGRES_DB:-$(env_get POSTGRES_DB)}"
PG_USER="${PG_USER:-sbg_owner}"
PG_DB="${PG_DB:-sbg}"
COMPOSE=(docker compose -f "${SCRIPT_DIR}/docker-compose.yml")
[ -f "${ENV_FILE}" ] && COMPOSE+=(--env-file "${ENV_FILE}")

die() { echo "erase-tenant: $*" >&2; exit 1; }

TENANT="${1:-}"
[ $# -eq 1 ] || die "usage: infra/erase-tenant.sh <tenantId>"
[[ "${TENANT}" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]] || die "not a tenant id: ${TENANT}"
# The name is typed by a person, never passed as an argument or piped in.
[ -t 0 ] || die "run this on a terminal (the tenant name is asked for interactively)"

# psql variables (:'name') are quoted by psql itself; nothing typed here becomes SQL text.
psql_owner() { "${COMPOSE[@]}" exec -T postgres psql --no-psqlrc --quiet --tuples-only --no-align -v ON_ERROR_STOP=1 --username="${PG_USER}" --dbname="${PG_DB}" "$@"; }

devices="$(psql_owner -v tenant="${TENANT}" <<'SQL'
SELECT count(*) FROM devices WHERE tenant_id = :'tenant'::uuid;
SQL
)" || die "cannot reach the database (is the stack running?)"

echo "Tenant ${TENANT}: ${devices} device(s) on record."
echo "Everything stored for this tenant will be deleted, including its audit log. This cannot be undone."
read -r -p "Type the tenant's exact name to erase it: " NAME
[ -n "${NAME}" ] || die "no name given; nothing was deleted"

psql_owner -v tenant="${TENANT}" -v name="${NAME}" <<'SQL' || die "nothing was deleted"
SELECT 'erased, rows per table: ' || tenant_erase(:'tenant'::uuid, :'name')::text;
SQL
echo "Tenant ${TENANT} erased. A record without personal data was written to tenant_erasures."
