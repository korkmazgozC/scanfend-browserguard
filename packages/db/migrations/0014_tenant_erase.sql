-- 0014: operator-only erasure of a whole tenant (docs/adr/0025-kiraci-silme.md).
--
-- Until now a tenant could not be deleted at all: audit_log references tenants with ON DELETE
-- RESTRICT and its triggers refuse every DELETE. A KVKK erasure request or the end of a contract
-- needs a way to remove everything a tenant ever stored, including its audit chain.
--
-- tenant_erase(tenant id, exact tenant name) is the only path:
--   * EXECUTE is revoked from PUBLIC: sbg_app (API, SIEM worker) can never call it. It is run by
--     the operator on the server as the owner role (infra/erase-tenant.sh).
--   * It deletes the tenant's rows in every table that has a tenant_id column, then the tenant,
--     and refuses to start when such a table exists that it does not know (a later migration that
--     adds a tenant table must add it to the list below).
--   * audit_log stays append-only for everybody else. The trigger lets a DELETE through only when
--     BOTH hold: the statement runs as the owner of audit_log (true inside this SECURITY DEFINER
--     function; sbg_app can never become that role) and the transaction-local marker
--     sbg.erasing_tenant names the tenant of the row. The marker alone is worth nothing: any role
--     may set a custom setting, which is why the role is checked as well. UPDATE and TRUNCATE are
--     refused for every role, as before.
--   * One row in tenant_erasures records what happened: tenant id, time, row counts per table.
--     No names, no e-mails. Not tenant-scoped and not readable by sbg_app.

SELECT assert_can_bypass_rls();

CREATE TABLE tenant_erasures (
  id               bigserial PRIMARY KEY,
  erased_tenant_id uuid NOT NULL,
  erased_at        timestamptz NOT NULL DEFAULT now(),
  row_counts       jsonb NOT NULL
);
-- RLS with no policy and no grant: invisible to every role that cannot bypass RLS.
ALTER TABLE tenant_erasures ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_erasures FORCE ROW LEVEL SECURITY;
REVOKE ALL ON tenant_erasures FROM PUBLIC;
REVOKE ALL ON tenant_erasures FROM sbg_app;

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('sbg.erasing_tenant', true) = OLD.tenant_id::text
       AND current_user = (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = TG_RELID) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION 'audit_log is append-only';
END
$$;

CREATE FUNCTION tenant_erase(p_tenant uuid, p_confirm_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  -- Children before the rows they reference. Every table with a tenant_id column must be here.
  v_tables text[] := ARRAY[
    'console_sessions', 'admin_recovery_codes', 'admin_totp', 'former_admins', 'admins',
    'extensions', 'events', 'ai_usage_daily', 'devices', 'enrollment_tokens',
    'blocklist_domains', 'siem_settings', 'tenant_plans', 'policy_history', 'policies',
    'audit_log'
  ];
  v_name      text;
  v_unhandled text;
  v_table     text;
  v_rows      bigint;
  v_counts    jsonb := '{}'::jsonb;
BEGIN
  PERFORM assert_can_bypass_rls();
  IF p_tenant IS NULL OR p_confirm_name IS NULL THEN
    RAISE EXCEPTION 'tenant_erase: tenant id and tenant name are required';
  END IF;

  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO v_unhandled
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
  WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
    AND c.relname <> ALL (v_tables);
  IF v_unhandled IS NOT NULL THEN
    RAISE EXCEPTION 'tenant_erase: table(s) with tenant_id are not handled: %', v_unhandled;
  END IF;

  -- Locks the tenant: concurrent inserts that reference it wait, then fail on the foreign key.
  SELECT t.name INTO v_name FROM tenants t WHERE t.id = p_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'tenant_erase: no such tenant';
  END IF;
  IF v_name <> p_confirm_name THEN
    RAISE EXCEPTION 'tenant_erase: the name does not match this tenant';
  END IF;

  PERFORM set_config('sbg.erasing_tenant', p_tenant::text, true);
  FOREACH v_table IN ARRAY v_tables LOOP
    EXECUTE format('DELETE FROM %I WHERE tenant_id = $1', v_table) USING p_tenant;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object(v_table, v_rows);
  END LOOP;
  PERFORM set_config('sbg.erasing_tenant', '', true);

  DELETE FROM tenants WHERE id = p_tenant;
  INSERT INTO tenant_erasures (erased_tenant_id, row_counts) VALUES (p_tenant, v_counts);
  RETURN v_counts;
END
$$;

REVOKE ALL ON FUNCTION tenant_erase(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION tenant_erase(uuid, text) FROM sbg_app;
