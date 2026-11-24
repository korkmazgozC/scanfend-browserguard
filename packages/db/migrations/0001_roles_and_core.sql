-- 0001: application role and core tenant tables.
--
-- Migrations run as the database OWNER role (in infra/docker-compose.yml this is the
-- POSTGRES_USER superuser). The API connects as `sbg_app`, a separate NOLOGIN-by-default,
-- non-owner role, so it can never bypass row level security (RLS) and cannot alter schema.
-- The migration runner gives sbg_app LOGIN + a password from the environment (never from SQL files).
--
-- Every table that carries tenant_id has RLS ENABLED and FORCED with the policy
--   tenant_id = current_setting('app.tenant_id')::uuid
-- current_setting() without missing_ok raises when the variable was never set, and ''::uuid
-- raises when it was reset: a query outside apps/api/src/db/with-tenant.ts fails closed.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sbg_app') THEN
    CREATE ROLE sbg_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
  END IF;
END
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO sbg_app;

-- tenants -----------------------------------------------------------------------------------
CREATE TABLE tenants (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants
  USING (id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (id = current_setting('app.tenant_id')::uuid);

-- enrollment_tokens -------------------------------------------------------------------------
-- Only the SHA-256 hash of the enrollment token is stored. Tokens are high-entropy random
-- strings distributed via managed policy, so a fast hash is sufficient (no password-style KDF).
CREATE TABLE enrollment_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX enrollment_tokens_tenant_idx ON enrollment_tokens (tenant_id);
ALTER TABLE enrollment_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE enrollment_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON enrollment_tokens
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- devices -----------------------------------------------------------------------------------
-- secret_enc = AES-256-GCM(deviceSecret) with a server key; see docs/adr/0004-device-secret-storage.md.
CREATE TABLE devices (
  id                  uuid PRIMARY KEY,
  tenant_id           uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  enrollment_token_id uuid REFERENCES enrollment_tokens (id) ON DELETE SET NULL,
  secret_enc          bytea NOT NULL,
  user_email          text CHECK (char_length(user_email) <= 254),
  browser             text NOT NULL CHECK (browser IN ('chrome', 'edge', 'other')),
  browser_version     text NOT NULL CHECK (char_length(browser_version) <= 32),
  extension_version   text NOT NULL CHECK (char_length(extension_version) <= 32),
  os                  text NOT NULL CHECK (char_length(os) <= 32),
  enrolled_at         timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz,
  revoked_at          timestamptz
);
CREATE INDEX devices_tenant_idx ON devices (tenant_id);
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON devices
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- policies ----------------------------------------------------------------------------------
CREATE TABLE policies (
  tenant_id  uuid PRIMARY KEY REFERENCES tenants (id) ON DELETE CASCADE,
  version    integer NOT NULL,
  body       jsonb NOT NULL,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policies
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- ai_usage_daily ----------------------------------------------------------------------------
-- user_email is '' when the managed profile exposes no email.
CREATE TABLE ai_usage_daily (
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  user_email text NOT NULL DEFAULT '',
  ai_tool    text NOT NULL CHECK (char_length(ai_tool) <= 253),
  day        date NOT NULL,
  visits     integer NOT NULL DEFAULT 0 CHECK (visits >= 0),
  PRIMARY KEY (tenant_id, user_email, ai_tool, day)
);
CREATE INDEX ai_usage_daily_day_idx ON ai_usage_daily (tenant_id, day);
ALTER TABLE ai_usage_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage_daily FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_usage_daily
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- extensions (latest inventory snapshot per device) -----------------------------------------
CREATE TABLE extensions (
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  device_id    uuid NOT NULL REFERENCES devices (id) ON DELETE CASCADE,
  ext_id       text NOT NULL CHECK (char_length(ext_id) <= 64),
  name         text NOT NULL CHECK (char_length(name) <= 128),
  version      text NOT NULL CHECK (char_length(version) <= 32),
  install_type text NOT NULL CHECK (char_length(install_type) <= 32),
  permissions  jsonb NOT NULL DEFAULT '[]'::jsonb,
  risk_score   integer CHECK (risk_score BETWEEN 0 AND 100),
  seen_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, device_id, ext_id)
);
CREATE INDEX extensions_ext_idx ON extensions (tenant_id, ext_id);
ALTER TABLE extensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE extensions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON extensions
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- admins ------------------------------------------------------------------------------------
CREATE TABLE admins (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  oidc_sub   text NOT NULL CHECK (char_length(oidc_sub) <= 255),
  email      text NOT NULL CHECK (char_length(email) <= 254),
  role       text NOT NULL CHECK (role IN ('owner', 'admin', 'viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, oidc_sub)
);
ALTER TABLE admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE admins FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON admins
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- blocklists --------------------------------------------------------------------------------
-- Tenant-specific entries live in an RLS table. The global list (curated by Scanfend, same for
-- every tenant) is a separate table WITHOUT tenant_id and without RLS; the app role may only
-- SELECT it. Keeping the two apart avoids an "OR tenant_id IS NULL" escape hatch in an RLS
-- policy, which would also let a tenant write global rows if INSERT were ever granted.
CREATE TABLE blocklist_domains (
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  domain    text NOT NULL CHECK (char_length(domain) <= 253),
  added_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, domain)
);
ALTER TABLE blocklist_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE blocklist_domains FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON blocklist_domains
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

CREATE TABLE global_blocklist_domains (
  domain   text PRIMARY KEY CHECK (char_length(domain) <= 253),
  added_at timestamptz NOT NULL DEFAULT now()
);

-- grants (least privilege) ------------------------------------------------------------------
GRANT SELECT ON tenants TO sbg_app;
GRANT SELECT, INSERT, UPDATE ON enrollment_tokens TO sbg_app;
GRANT SELECT, INSERT, UPDATE ON devices TO sbg_app;
GRANT SELECT, INSERT, UPDATE ON policies TO sbg_app;
GRANT SELECT, INSERT, UPDATE ON ai_usage_daily TO sbg_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON extensions TO sbg_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON admins TO sbg_app;
GRANT SELECT, INSERT, DELETE ON blocklist_domains TO sbg_app;
GRANT SELECT ON global_blocklist_domains TO sbg_app;
