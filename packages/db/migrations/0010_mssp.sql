-- 0010: MSSP multi-tenant console (docs/adr/0023-mssp-coklu-kiraci-konsolu.md).
--
-- One person may now be an admin of several tenants: one admins row PER TENANT, each bound to the
-- same verified OIDC identity (oidc_issuer, oidc_sub) after its first login, each with its own role
-- and its own TOTP. There is no cross-tenant role and no super-user. Access to a customer tenant is
-- granted exactly as before: the tenant (operator CLI) invites the person's e-mail for an issuer.
--
-- RLS is unchanged. The only new pre-tenant path is console_memberships(session hash): given a LIVE
-- console session token hash it returns the (admin id, tenant id, tenant name, role) rows of the
-- session's own identity. The identity is derived inside the function from the session; there is
-- no free identity/tenant parameter, so nothing can be enumerated without a live session token.

-- Identity and invite uniqueness become per tenant (was: global, "one identity = one tenant" v1).
DROP INDEX admins_identity_idx;
CREATE UNIQUE INDEX admins_identity_idx ON admins (tenant_id, oidc_issuer, oidc_sub) WHERE oidc_sub IS NOT NULL;
CREATE INDEX admins_identity_lookup_idx ON admins (oidc_issuer, oidc_sub) WHERE oidc_sub IS NOT NULL;
DROP INDEX admins_invite_idx;
CREATE UNIQUE INDEX admins_invite_idx ON admins (tenant_id, oidc_issuer, lower(email));

-- MFA that came from the IdP at login (amr or the operator's MFA-enforced flag). `mfa` may later be
-- raised by a TOTP step-up of THIS tenant's admin row; only idp_mfa is carried into a switched session.
-- Sessions created before this migration count as "no IdP MFA" (fail closed).
ALTER TABLE console_sessions ADD COLUMN idp_mfa boolean NOT NULL DEFAULT false;

-- Login: binds every pending invite of this issuer + e-mail in tenants where the identity is not yet
-- bound, then returns ONE admin row: the one used most recently (last_login_at, also set by a tenant
-- switch), so a single-tenant admin behaves exactly as before.
DROP FUNCTION admin_login_lookup(text, text, text);
CREATE FUNCTION admin_login_lookup(p_issuer text, p_sub text, p_email text)
RETURNS TABLE (admin_id uuid, tenant_id uuid, role text, email text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_issuer IS NULL OR p_issuer = '' OR p_sub IS NULL OR p_sub = '' THEN
    RETURN;
  END IF;

  IF p_email IS NOT NULL AND p_email <> '' THEN
    UPDATE admins a SET oidc_sub = p_sub
    WHERE a.oidc_issuer = p_issuer AND a.oidc_sub IS NULL AND lower(a.email) = lower(p_email)
      AND NOT EXISTS (
        SELECT 1 FROM admins b
        WHERE b.tenant_id = a.tenant_id AND b.oidc_issuer = p_issuer AND b.oidc_sub = p_sub
      );
  END IF;

  RETURN QUERY
    UPDATE admins a SET last_login_at = now()
    WHERE a.id = (
      SELECT c.id FROM admins c
      WHERE c.oidc_issuer = p_issuer AND c.oidc_sub = p_sub
      ORDER BY c.last_login_at DESC NULLS LAST, c.created_at, c.id
      LIMIT 1
    )
    RETURNING a.id, a.tenant_id, a.role, a.email;
END
$$;
REVOKE ALL ON FUNCTION admin_login_lookup(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_login_lookup(text, text, text) TO sbg_app;

-- The session lookup also returns idp_mfa (needed to build a switched session).
DROP FUNCTION console_session_lookup(bytea);
CREATE FUNCTION console_session_lookup(p_id_hash bytea)
RETURNS TABLE (tenant_id uuid, admin_id uuid, role text, email text, mfa boolean, idp_mfa boolean, created_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.tenant_id, a.id, a.role, a.email, s.mfa, s.idp_mfa, s.created_at, s.expires_at
  FROM console_sessions s
  JOIN admins a ON a.id = s.admin_id AND a.tenant_id = s.tenant_id
  WHERE s.id_hash = p_id_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
$$;
REVOKE ALL ON FUNCTION console_session_lookup(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION console_session_lookup(bytea) TO sbg_app;

-- Memberships of the identity behind a LIVE session: one row per tenant where the same
-- (oidc_issuer, oidc_sub) has a bound admin row (pending invites are not memberships). Returns
-- nothing for an unknown, revoked or expired session hash. Ids, tenant name and role only.
CREATE FUNCTION console_memberships(p_id_hash bytea)
RETURNS TABLE (admin_id uuid, tenant_id uuid, tenant_name text, role text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT m.id, m.tenant_id, t.name, m.role
  FROM console_sessions s
  JOIN admins me ON me.id = s.admin_id AND me.tenant_id = s.tenant_id
  JOIN admins m ON m.oidc_issuer = me.oidc_issuer AND m.oidc_sub = me.oidc_sub
  JOIN tenants t ON t.id = m.tenant_id
  WHERE s.id_hash = p_id_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND me.oidc_sub IS NOT NULL
  ORDER BY t.name, m.tenant_id
  LIMIT 100
$$;
REVOKE ALL ON FUNCTION console_memberships(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION console_memberships(bytea) TO sbg_app;
