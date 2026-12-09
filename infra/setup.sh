#!/usr/bin/env bash
# Scanfend Browser Guard: one-command server setup (docs/DEPLOYMENT.md, infra/README.md).
#
# On a Linux host with Docker, from the repository root:
#   sudo bash infra/setup.sh --domain guard.example.com --email it@example.com \
#        --org "Example Ltd." --admin-email it@example.com --google
#
# What it does:
#   1. writes infra/.env with fresh random secrets (mode 600; an existing file is kept as is);
#   2. builds the admin console in a throwaway Node container (no Node needed on the host);
#   3. starts the stack (Caddy + API + PostgreSQL) and waits until HTTPS answers;
#   4. with --org: creates the organisation, invites the first console owner and prints the three
#      values the extension needs (tenantId, enrollmentToken, apiBaseUrl).
#
# Console sign-in needs an OIDC app (Google or Microsoft Entra ID). Pass the client id and secret
# as environment variables, not flags (flags end up in the shell history):
#   SBG_OIDC_GOOGLE_CLIENT_ID=… SBG_OIDC_GOOGLE_CLIENT_SECRET=… sudo -E bash infra/setup.sh … --google
#   SBG_OIDC_ENTRA_ISSUER=https://login.microsoftonline.com/<directory-id>/v2.0 \
#   SBG_OIDC_ENTRA_CLIENT_ID=… SBG_OIDC_ENTRA_CLIENT_SECRET=… sudo -E bash infra/setup.sh … --entra
# Without them the script asks (secrets are read without echo). Redirect URI to register:
#   https://<domain>/api/v1/console/auth/callback
#
# A server the internet cannot reach cannot get a Let's Encrypt certificate. Give it one from
# your own certificate authority instead (PEM; the certificate first, then its intermediates):
#   sudo bash infra/setup.sh --domain guard.corp.example --email it@example.com \
#        --tls-cert /root/guard.crt --tls-key /root/guard.key …
# The same two options on an installed server replace the certificate (renewal).
#
# --env-only writes infra/.env and stops (CI, or to review it before starting).
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ENV_FILE=${SBG_ENV_FILE:-$ROOT/infra/.env}
COMPOSE=(docker compose -f "$ROOT/infra/docker-compose.yml" --env-file "$ENV_FILE")

DOMAIN=${SBG_DOMAIN:-}
EMAIL=${ACME_EMAIL:-}
ORG=''
ADMIN_EMAIL=''
IDP=''
ENV_ONLY=0
TOKEN_DAYS=90
TLS_CERT=''
TLS_KEY=''
TLS_DIR=$ROOT/infra/tls

die() { echo "setup: $*" >&2; exit 1; }
say() { echo "==> $*"; }
usage() { sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN=${2:-}; shift 2 ;;
    --email) EMAIL=${2:-}; shift 2 ;;
    --org) ORG=${2:-}; shift 2 ;;
    --admin-email) ADMIN_EMAIL=${2:-}; shift 2 ;;
    --google) IDP=google; shift ;;
    --entra) IDP=entra; shift ;;
    --no-oidc) IDP=none; shift ;;
    --env-only) ENV_ONLY=1; shift ;;
    --tls-cert) TLS_CERT=${2:-}; shift 2 ;;
    --tls-key) TLS_KEY=${2:-}; shift 2 ;;
    -h|--help) usage 0 ;;
    *) echo "setup: unknown option $1" >&2; usage 2 ;;
  esac
done

interactive() { [ -t 0 ]; }
ask() { # ask VAR "question" [secret]
  local __v
  interactive || die "missing $1 (give it as an option or environment variable)"
  if [ "${3:-}" = secret ]; then read -r -s -p "$2: " __v; echo; else read -r -p "$2: " __v; fi
  printf -v "$1" '%s' "$__v"
}

is_host() { [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$ ]]; }
is_email() { [[ "$1" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; }
one_line() { [[ "$1" != *$'\n'* && "$1" != *'"'* && "$1" != *'$'* && "$1" != *'`'* && "$1" != *'\'* ]]; }

command -v openssl >/dev/null || die 'openssl is required'
if [ "$ENV_ONLY" = 0 ]; then
  command -v docker >/dev/null || die 'Docker is required: https://docs.docker.com/engine/install/'
  docker compose version >/dev/null 2>&1 || die 'Docker Compose v2 is required (docker compose …)'
  command -v curl >/dev/null || die 'curl is required'
fi

# ---- 0. the organisation's own certificate (optional, ADR-0027) -----------------------------
fingerprint() { openssl x509 -noout -fingerprint -sha256 | sed 's/^.*=//'; }
check_tls() { # check_tls HOST: the files are a certificate for HOST and its private key
  [ -n "$TLS_CERT" ] && [ -n "$TLS_KEY" ] || die '--tls-cert and --tls-key go together'
  # Caddy runs as root in its container without CAP_DAC_OVERRIDE: it can read a root-only key
  # only if root owns it.
  [ "$(id -u)" = 0 ] || die 'run as root (sudo) with --tls-cert, so that only root can read the installed private key'
  [ -r "$TLS_CERT" ] || die "cannot read the certificate: $TLS_CERT"
  [ -r "$TLS_KEY" ] || die "cannot read the private key: $TLS_KEY"
  openssl x509 -in "$TLS_CERT" -noout 2>/dev/null || die "not a PEM certificate: $TLS_CERT"
  local cert_pub key_pub
  cert_pub=$(openssl x509 -in "$TLS_CERT" -noout -pubkey | openssl pkey -pubin -outform DER 2>/dev/null | openssl dgst -sha256)
  key_pub=$(openssl pkey -in "$TLS_KEY" -pubout -outform DER -passin pass: 2>/dev/null | openssl dgst -sha256) \
    || die "not an unencrypted PEM private key: $TLS_KEY (remove the passphrase first)"
  [ "$cert_pub" = "$key_pub" ] || die 'the private key does not belong to the certificate'
  openssl x509 -in "$TLS_CERT" -noout -checkend 0 >/dev/null || die 'the certificate has expired'
  openssl x509 -in "$TLS_CERT" -noout -checkhost "$1" | grep -q 'does match' \
    || die "the certificate is not valid for $1 (it must list the name as a subject alternative name)"
  openssl x509 -in "$TLS_CERT" -noout -checkend 2592000 >/dev/null || say 'warning: the certificate expires within 30 days'
}
install_tls() {
  mkdir -p "$TLS_DIR"
  install -m 644 "$TLS_CERT" "$TLS_DIR/cert.pem"
  install -m 600 "$TLS_KEY" "$TLS_DIR/key.pem"
  say "installed the certificate in $TLS_DIR (key: root only, mode 600)"
}

# ---- 1. infra/.env -------------------------------------------------------------------------
write_env() {
  [ -n "$DOMAIN" ] || ask DOMAIN 'Domain for this server (DNS must point here), e.g. guard.example.com'
  is_host "$DOMAIN" || die "not a domain name: $DOMAIN"
  [ -n "$EMAIL" ] || ask EMAIL 'E-mail for security.txt (and Let'"'"'s Encrypt, unless you bring your own certificate)'
  is_email "$EMAIL" || die "not an e-mail address: $EMAIL"
  [ -z "$TLS_CERT$TLS_KEY" ] || check_tls "$DOMAIN"

  if [ -z "$IDP" ]; then
    if [ -n "${SBG_OIDC_GOOGLE_CLIENT_ID:-}" ]; then IDP=google
    elif [ -n "${SBG_OIDC_ENTRA_CLIENT_ID:-}" ]; then IDP=entra
    elif interactive; then ask IDP 'Console sign-in: google, entra or none'
    else IDP=none; fi
  fi
  local g_id='' g_secret='' e_iss='' e_id='' e_secret=''
  case "$IDP" in
    google)
      g_id=${SBG_OIDC_GOOGLE_CLIENT_ID:-}; g_secret=${SBG_OIDC_GOOGLE_CLIENT_SECRET:-}
      [ -n "$g_id" ] || ask g_id 'Google OAuth client id'
      [ -n "$g_secret" ] || ask g_secret 'Google OAuth client secret' secret ;;
    entra)
      e_iss=${SBG_OIDC_ENTRA_ISSUER:-}; e_id=${SBG_OIDC_ENTRA_CLIENT_ID:-}; e_secret=${SBG_OIDC_ENTRA_CLIENT_SECRET:-}
      [ -n "$e_iss" ] || ask e_iss 'Entra issuer (https://login.microsoftonline.com/<directory-id>/v2.0)'
      [[ "$e_iss" =~ ^https://login\.microsoftonline\.com/[0-9a-fA-F-]{36}/v2\.0$ ]] || die 'the Entra issuer must be single-tenant: https://login.microsoftonline.com/<directory-id>/v2.0'
      [ -n "$e_id" ] || ask e_id 'Entra application (client) id'
      [ -n "$e_secret" ] || ask e_secret 'Entra client secret' secret ;;
    none) ;;
    *) die "unknown sign-in provider: $IDP (google, entra or none)" ;;
  esac
  for v in "$g_id" "$g_secret" "$e_iss" "$e_id" "$e_secret"; do one_line "$v" || die 'OIDC values must be one line without quotes, $, ` or \'; done

  local expires
  expires=$(date -u -d '+364 days' +%Y-%m-%dT00:00:00Z 2>/dev/null || date -u -v+364d +%Y-%m-%dT00:00:00Z)
  umask 077
  mkdir -p "$(dirname "$ENV_FILE")"
  {
    echo "# Written by infra/setup.sh on $(date -u +%Y-%m-%d). Keep it secret; keep an offline copy of"
    echo "# SBG_SECRET_KEY (losing it makes every device enroll again). Never commit this file."
    echo "SBG_DOMAIN=$DOMAIN"
    echo "ACME_EMAIL=$EMAIL"
    [ -z "$TLS_CERT" ] || echo "SBG_TLS_FILES=1"
    echo "SECURITY_CONTACT=mailto:$EMAIL"
    echo "# security.txt expiry (RFC 9116): renew yearly."
    echo "SECURITY_TXT_EXPIRES=$expires"
    echo "POSTGRES_DB=sbg"
    echo "POSTGRES_USER=sbg_owner"
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 32)"
    echo "SBG_APP_PASSWORD=$(openssl rand -hex 32)"
    echo "SBG_SECRET_KEY=$(openssl rand -base64 32)"
    echo "LOG_LEVEL=info"
    echo "CONSOLE_DIST=../apps/console/dist"
    [ -z "$g_id" ] || { echo "SBG_OIDC_GOOGLE_CLIENT_ID=$g_id"; echo "SBG_OIDC_GOOGLE_CLIENT_SECRET=$g_secret"; }
    [ -z "$e_id" ] || { echo "SBG_OIDC_ENTRA_ISSUER=$e_iss"; echo "SBG_OIDC_ENTRA_CLIENT_ID=$e_id"; echo "SBG_OIDC_ENTRA_CLIENT_SECRET=$e_secret"; }
    echo "# Backups (infra/backup.sh): set an age public key and a directory, then schedule it."
    echo "# AGE_RECIPIENT=age1…"
    echo "# BACKUP_DIR=/mnt/backup/sbg"
    echo "BACKUP_RETENTION_DAYS=30"
  } > "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  say "wrote $ENV_FILE (secrets generated, mode 600)"
}

if [ -f "$ENV_FILE" ]; then
  [ "$ENV_ONLY" = 0 ] || die "$ENV_FILE already exists; it is never overwritten"
  say "keeping the existing $ENV_FILE"
else
  write_env
fi
env_get() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1; }
DOMAIN=$(env_get SBG_DOMAIN)
[ -n "$DOMAIN" ] || die "SBG_DOMAIN is missing in $ENV_FILE"
if [ -n "$TLS_CERT$TLS_KEY" ]; then
  check_tls "$DOMAIN"
  install_tls
  # The one line this script adds to an existing infra/.env: switching to the installed files.
  [ "$(env_get SBG_TLS_FILES)" = 1 ] || { echo 'SBG_TLS_FILES=1' >> "$ENV_FILE"; say "set SBG_TLS_FILES=1 in $ENV_FILE"; }
fi
[ "$ENV_ONLY" = 0 ] || exit 0

# ---- 2. admin console ----------------------------------------------------------------------
if [ "$(env_get CONSOLE_DIST)" = '../apps/console/dist' ]; then
  say 'building the admin console (Node container)'
  docker run --rm -v "$ROOT:/src" -w /src node:22-alpine sh -euc \
    'corepack enable >/dev/null && pnpm install --frozen-lockfile --reporter=silent && pnpm --filter @sbg/console run build >/dev/null && chown -R '"$(id -u):$(id -g)"' node_modules apps packages'
fi

# ---- 3. stack ------------------------------------------------------------------------------
say 'starting the stack (first run builds the API image: a few minutes)'
"${COMPOSE[@]}" up -d --build
say "waiting for https://$DOMAIN"
ok=0
for _ in $(seq 120); do
  if curl -sk --resolve "$DOMAIN:443:127.0.0.1" -o /dev/null -f "https://$DOMAIN/.well-known/security.txt"; then ok=1; break; fi
  sleep 2
done
if [ "$ok" = 0 ]; then
  "${COMPOSE[@]}" logs --tail 40
  die 'the stack did not answer on HTTPS within 4 minutes (see the logs above)'
fi
if [ "$(env_get SBG_TLS_FILES)" = 1 ]; then
  [ -r "$TLS_DIR/cert.pem" ] || die "SBG_TLS_FILES=1 but $TLS_DIR/cert.pem is missing (run again with --tls-cert and --tls-key)"
  # A replaced certificate is read when Caddy starts.
  [ -z "$TLS_CERT" ] || "${COMPOSE[@]}" restart caddy >/dev/null
  want=$(fingerprint < "$TLS_DIR/cert.pem")
  got=''
  for _ in $(seq 30); do
    got=$(openssl s_client -connect 127.0.0.1:443 -servername "$DOMAIN" </dev/null 2>/dev/null | fingerprint 2>/dev/null || true)
    [ "$got" != "$want" ] || break
    sleep 2
  done
  [ "$got" = "$want" ] || die "the server does not present the installed certificate (docker compose logs caddy)"
  say 'the server presents your certificate'
fi
say 'stack is up'

# ---- 4. organisation, first owner, enrollment token ----------------------------------------
admin() { "${COMPOSE[@]}" run --rm -T migrate node dist/admin.js "$@"; }
if [ -z "$ORG" ]; then
  if interactive; then ask ORG 'Organisation name (empty: skip, create it later with sbg-admin)'; fi
fi
if [ -n "$ORG" ]; then
  [ -n "$ADMIN_EMAIL" ] || ask ADMIN_EMAIL 'E-mail of the first console owner'
  is_email "$ADMIN_EMAIL" || die "not an e-mail address: $ADMIN_EMAIL"
  if [ -n "$(env_get SBG_OIDC_GOOGLE_CLIENT_ID)" ]; then issuer=google
  elif [ -n "$(env_get SBG_OIDC_ENTRA_ISSUER)" ]; then issuer=$(env_get SBG_OIDC_ENTRA_ISSUER)
  else issuer=''; fi

  tenant=$(admin tenant:create "$ORG" | sed -n 's/^tenantId: //p')
  [ -n "$tenant" ] || die 'creating the organisation failed'
  if [ -n "$issuer" ]; then admin admin:invite "$tenant" "$issuer" "$ADMIN_EMAIL" owner >/dev/null; fi
  token_out=$(admin token:create "$tenant" "$TOKEN_DAYS")
  token=$(sed -n 's/^enrollmentToken: //p' <<<"$token_out")
  [ -n "$token" ] || die 'creating the enrollment token failed'

  cat <<EOF

Scanfend Browser Guard is running.

  Admin console   https://$DOMAIN/   (sign in as $ADMIN_EMAIL)
  tenantId        $tenant
  apiBaseUrl      https://$DOMAIN
  enrollmentToken $token
                  (shown only now, valid $TOKEN_DAYS days; paste it straight into your deployment tool)

Deploy the extension (docs/DEPLOYMENT.md). Windows / Intune, as administrator:
  .\\scanfend-policy.ps1 -TenantId $tenant -ApiBaseUrl https://$DOMAIN -EnrollmentToken <token above>

Next: schedule backups (infra/backup.sh) and keep an offline copy of $ENV_FILE.
EOF
  [ -n "$issuer" ] || echo 'No console sign-in is configured: add an OIDC app to infra/.env and run this script again.'
else
  cat <<EOF

Scanfend Browser Guard is running at https://$DOMAIN/.
Create your organisation and enrollment token: infra/README.md, "İlk kiracı, yönetici ve kayıt anahtarı".
EOF
fi
