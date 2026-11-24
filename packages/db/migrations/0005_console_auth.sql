-- 0005: console administrators (OIDC identities) and server-side console sessions.
--
-- An administrator is identified by (oidc_issuer, oidc_sub). The issuer is part of the key:
-- `sub` is only unique within one issuer. Before the first login an admin row is an INVITE:
-- oidc_sub is NULL and the row is claimed on the first login whose ID token has the same issuer
-- and the same e-mail (see admin_login_lookup). An identity belongs to exactly one tenant (v1).
--
-- Console sessions are random 256-bit tokens held only in an HttpOnly cookie; only their
-- SHA-256 hash is stored. Like devices, a session must be found before the tenant is known, so
-- the lookup is a narrowly scoped SECURITY DEFINER function (exact hash match, live rows only).

ALTER TABLE admins ADD COLUMN oidc_issuer text NOT NULL DEFAULT '' CHECK (char_length(oidc_issuer) <= 255);
ALTER TABLE admins ALTER COLUMN oidc_issuer DROP DEFAULT;
ALTER TABLE admins ALTER COLUMN oidc_sub DROP NOT NULL;
ALTER TABLE admins ADD COLUMN last_login_at timestamptz;
ALTER TABLE admins DROP CONSTRAINT admins_tenant_id_oidc_sub_key;
CREATE UNIQUE INDEX admins_identity_idx ON admins (oidc_issuer, oidc_sub) WHERE oidc_sub IS NOT NULL;
CREATE UNIQUE INDEX admins_invite_idx ON admins (oidc_issuer, lower(email));
CREATE INDEX admins_tenant_idx ON admins (tenant_id);

CREATE TABLE console_sessions (
  id_hash    bytea PRIMARY KEY CHECK (octet_length(id_hash) = 32),
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  admin_id   uuid NOT NULL REFERENCES admins (id) ON DELETE CASCADE,
  mfa        boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX console_sessions_tenant_idx ON console_sessions (tenant_id);
CREATE INDEX console_sessions_admin_idx ON console_sessions (admin_id);
ALTER TABLE console_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE console_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON console_sessions
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

GRANT SELECT, INSERT, UPDATE ON console_sessions TO sbg_app;

-- Resolves an OIDC login to an admin. Returns the bound admin for (issuer, sub); otherwise
-- claims a pending invite with the same issuer and e-mail (case-insensitive) by binding the sub.
-- Returns nothing for unknown identities. The caller (API) has already validated the ID token
-- signature, issuer, audience, nonce and expiry, and passes the e-mail only when the IdP
-- asserted it (Google: email_verified = true; Entra: single-tenant issuer configured by the operator).
CREATE FUNCTION admin_login_lookup(p_issuer text, p_sub text, p_email text)
RETURNS TABLE (admin_id uuid, tenant_id uuid, role text, email text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_issuer IS NULL OR p_issuer = '' OR p_sub IS NULL OR p_sub = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
    UPDATE admins a SET last_login_at = now()
    WHERE a.oidc_issuer = p_issuer AND a.oidc_sub = p_sub
    RETURNING a.id, a.tenant_id, a.role, a.email;
  IF FOUND THEN
    RETURN;
  END IF;

  IF p_email IS NULL OR p_email = '' THEN
    RETURN;
  END IF;

  RETURN QUERY
    UPDATE admins a SET oidc_sub = p_sub, last_login_at = now()
    WHERE a.oidc_issuer = p_issuer AND a.oidc_sub IS NULL AND lower(a.email) = lower(p_email)
    RETURNING a.id, a.tenant_id, a.role, a.email;
END
$$;

-- Returns the live session (not expired, not revoked) with the admin's CURRENT role, so a role
-- change or admin removal takes effect on the next request.
CREATE FUNCTION console_session_lookup(p_id_hash bytea)
RETURNS TABLE (tenant_id uuid, admin_id uuid, role text, email text, mfa boolean, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.tenant_id, a.id, a.role, a.email, s.mfa, s.expires_at
  FROM console_sessions s
  JOIN admins a ON a.id = s.admin_id AND a.tenant_id = s.tenant_id
  WHERE s.id_hash = p_id_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
$$;

REVOKE ALL ON FUNCTION admin_login_lookup(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION console_session_lookup(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_login_lookup(text, text, text) TO sbg_app;
GRANT EXECUTE ON FUNCTION console_session_lookup(bytea) TO sbg_app;
