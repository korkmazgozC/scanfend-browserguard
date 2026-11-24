-- 0006: console TOTP second factor and recovery codes (docs/adr/0007-konsol-totp-2fa.md).
--
-- admin_totp.secret_enc is AES-256-GCM sealed with a key derived from the server key (the
-- admin id is bound as AAD). last_step is the last accepted RFC 6238 time step: a code for the
-- same or an older step is rejected (replay). Recovery codes are stored as SHA-256 only.
-- A console session is upgraded to MFA in place (console_sessions.mfa) after a TOTP check.

CREATE TABLE admin_totp (
  admin_id     uuid PRIMARY KEY REFERENCES admins (id) ON DELETE CASCADE,
  tenant_id    uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  secret_enc   bytea NOT NULL CHECK (octet_length(secret_enc) <= 256),
  confirmed_at timestamptz,
  last_step    bigint NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_totp_tenant_idx ON admin_totp (tenant_id);
ALTER TABLE admin_totp ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_totp FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON admin_totp
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

CREATE TABLE admin_recovery_codes (
  admin_id  uuid NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  code_hash bytea NOT NULL CHECK (octet_length(code_hash) = 32),
  used_at   timestamptz,
  PRIMARY KEY (admin_id, code_hash)
);
CREATE INDEX admin_recovery_codes_tenant_idx ON admin_recovery_codes (tenant_id);
ALTER TABLE admin_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_recovery_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON admin_recovery_codes
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON admin_totp TO sbg_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON admin_recovery_codes TO sbg_app;

-- The session lookup now also returns created_at (TOTP enrollment needs a fresh login).
DROP FUNCTION console_session_lookup(bytea);
CREATE FUNCTION console_session_lookup(p_id_hash bytea)
RETURNS TABLE (tenant_id uuid, admin_id uuid, role text, email text, mfa boolean, created_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.tenant_id, a.id, a.role, a.email, s.mfa, s.created_at, s.expires_at
  FROM console_sessions s
  JOIN admins a ON a.id = s.admin_id AND a.tenant_id = s.tenant_id
  WHERE s.id_hash = p_id_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
$$;
REVOKE ALL ON FUNCTION console_session_lookup(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION console_session_lookup(bytea) TO sbg_app;
