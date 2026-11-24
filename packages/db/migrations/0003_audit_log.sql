-- 0003: append-only audit log with a per-tenant hash chain.
--
-- hash = sha256(prev_hash || canonical(row)); the first row of a tenant chains on 32 zero bytes.
-- chain_seq is assigned under a per-tenant advisory lock, so the chain order is well defined
-- even when concurrent transactions obtain bigserial ids out of order.
-- UPDATE/DELETE/TRUNCATE are revoked from sbg_app AND blocked by triggers for every role.

CREATE TABLE audit_log (
  id        bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants (id) ON DELETE RESTRICT,
  chain_seq bigint NOT NULL,
  actor     text NOT NULL CHECK (char_length(actor) <= 255),
  action    text NOT NULL CHECK (char_length(action) <= 64),
  target    text NOT NULL DEFAULT '' CHECK (char_length(target) <= 255),
  ts        timestamptz NOT NULL DEFAULT now(),
  prev_hash bytea NOT NULL,
  hash      bytea NOT NULL,
  UNIQUE (tenant_id, chain_seq)
);
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON audit_log
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

CREATE FUNCTION audit_log_row_digest(p_prev bytea, p_tenant uuid, p_seq bigint, p_actor text,
                                     p_action text, p_target text, p_ts timestamptz) RETURNS bytea
LANGUAGE sql IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT sha256(p_prev || convert_to(
    concat_ws('|', p_tenant::text, p_seq::text, p_actor, p_action, p_target,
              to_char(p_ts AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
    'UTF8'))
$$;

CREATE FUNCTION audit_log_chain() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev bytea;
  v_seq  bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('audit_log:' || NEW.tenant_id::text, 0));
  SELECT a.hash, a.chain_seq INTO v_prev, v_seq
  FROM audit_log a
  WHERE a.tenant_id = NEW.tenant_id
  ORDER BY a.chain_seq DESC
  LIMIT 1;
  NEW.prev_hash := coalesce(v_prev, '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea);
  NEW.chain_seq := coalesce(v_seq, 0) + 1;
  NEW.ts := now();
  NEW.hash := audit_log_row_digest(NEW.prev_hash, NEW.tenant_id, NEW.chain_seq, NEW.actor,
                                   NEW.action, NEW.target, NEW.ts);
  RETURN NEW;
END
$$;

CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_chain();

CREATE FUNCTION audit_log_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END
$$;

CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();
CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_immutable();

-- Returns the first chain_seq whose hash does not verify for the CURRENT tenant
-- (runs as the caller, under RLS), or NULL when the whole chain is intact.
CREATE FUNCTION audit_log_verify() RETURNS bigint
LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  r      record;
  v_prev bytea := '\x0000000000000000000000000000000000000000000000000000000000000000'::bytea;
  v_seq  bigint := 0;
BEGIN
  FOR r IN SELECT * FROM audit_log ORDER BY chain_seq LOOP
    v_seq := v_seq + 1;
    IF r.chain_seq <> v_seq OR r.prev_hash <> v_prev
       OR r.hash <> audit_log_row_digest(r.prev_hash, r.tenant_id, r.chain_seq, r.actor, r.action, r.target, r.ts) THEN
      RETURN r.chain_seq;
    END IF;
    v_prev := r.hash;
  END LOOP;
  RETURN NULL;
END
$$;

GRANT SELECT, INSERT ON audit_log TO sbg_app;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO sbg_app;
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM sbg_app;
REVOKE ALL ON FUNCTION audit_log_verify() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit_log_verify() TO sbg_app;
