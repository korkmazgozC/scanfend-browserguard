-- 0004: narrowly scoped SECURITY DEFINER lookups used BEFORE the tenant is known.
--
-- Why: the API connects as sbg_app, which is subject to FORCE ROW LEVEL SECURITY on every
-- tenant table. Two requests must find a row before any tenant context exists:
--   * POST /api/v1/enroll  - find the enrollment token by its SHA-256 hash;
--   * device-authenticated requests - find the device (tenant + encrypted secret) by device id.
-- Instead of a BYPASSRLS app role or a permissive "OR app.tenant_id IS NULL" policy, these two
-- functions run as the owner, take exact-match keys only, return the minimum columns needed and
-- only for usable rows (not expired / not revoked). They cannot enumerate or list anything.
-- After the lookup the API switches to withTenant(tenant_id from the returned row) for all
-- further reads and writes, so RLS governs everything else.
--
-- The owner role must be superuser or BYPASSRLS (true for POSTGRES_USER in docker-compose).

-- Returns the token id + tenant id only if the hash matches, belongs to the CLAIMED tenant,
-- is not revoked and not expired. Checking the claimed tenant means a token leaked from tenant A
-- cannot be used to enroll into tenant B, and the managed-policy tenantId must agree with the token.
CREATE FUNCTION enroll_lookup(p_tenant_id uuid, p_token_hash bytea)
RETURNS TABLE (token_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT t.id, t.tenant_id
  FROM enrollment_tokens t
  WHERE t.token_hash = p_token_hash
    AND t.tenant_id = p_tenant_id
    AND t.revoked_at IS NULL
    AND t.expires_at > now()
$$;

-- Returns tenant id, encrypted secret and email for a non-revoked device; nothing otherwise.
CREATE FUNCTION device_auth_lookup(p_device_id uuid)
RETURNS TABLE (tenant_id uuid, secret_enc bytea, user_email text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT d.tenant_id, d.secret_enc, d.user_email
  FROM devices d
  WHERE d.id = p_device_id
    AND d.revoked_at IS NULL
$$;

REVOKE ALL ON FUNCTION enroll_lookup(uuid, bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION device_auth_lookup(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION enroll_lookup(uuid, bytea) TO sbg_app;
GRANT EXECUTE ON FUNCTION device_auth_lookup(uuid) TO sbg_app;
