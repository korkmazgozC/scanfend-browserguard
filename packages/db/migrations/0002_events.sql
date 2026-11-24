-- 0002: events, monthly range partitions on ts, 90-day retention.
--
-- The primary key must contain the partition key, so idempotency is on (tenant_id, id, ts).
-- A device re-sending an event re-sends the same id AND ts, so ON CONFLICT DO NOTHING
-- de-duplicates retries.
--
-- Maintenance (partition creation + retention) runs as the OWNER, never as sbg_app:
--   SELECT events_maintenance();   -- daily, see infra/README.md
-- The owner must be a superuser or have BYPASSRLS, because events has FORCE ROW LEVEL SECURITY.

CREATE TABLE events (
  id          uuid NOT NULL,
  tenant_id   uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  device_id   uuid NOT NULL,
  type        text NOT NULL CHECK (char_length(type) <= 32),
  ts          timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  payload     jsonb NOT NULL,
  PRIMARY KEY (tenant_id, id, ts)
) PARTITION BY RANGE (ts);

CREATE INDEX events_tenant_ts_idx ON events (tenant_id, ts);
CREATE INDEX events_tenant_type_ts_idx ON events (tenant_id, type, ts);

ALTER TABLE events ENABLE ROW LEVEL SECURITY;
ALTER TABLE events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON events
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

-- Catches rows outside every monthly partition. Partitions themselves get RLS enabled+forced
-- with NO policy (deny-all); the app only ever reaches rows through the parent table.
CREATE TABLE events_default PARTITION OF events DEFAULT;
ALTER TABLE events_default ENABLE ROW LEVEL SECURITY;
ALTER TABLE events_default FORCE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON events TO sbg_app;

CREATE FUNCTION assert_can_bypass_rls() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'maintenance must run as the owner role with BYPASSRLS (or superuser)';
  END IF;
END
$$;

-- Creates the partition for the month containing p_month (UTC). Rows that already landed in
-- the default partition for that range are moved before the partition is attached.
CREATE FUNCTION events_create_partition(p_month date) RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_from timestamptz := (date_trunc('month', p_month::timestamp)) AT TIME ZONE 'UTC';
  v_to   timestamptz := (date_trunc('month', p_month::timestamp) + interval '1 month') AT TIME ZONE 'UTC';
  v_name text := 'events_y' || to_char(p_month, 'YYYY') || 'm' || to_char(p_month, 'MM');
BEGIN
  PERFORM assert_can_bypass_rls();
  IF to_regclass(v_name) IS NOT NULL THEN
    RETURN v_name;
  END IF;
  EXECUTE format('CREATE TABLE %I (LIKE events INCLUDING DEFAULTS INCLUDING CONSTRAINTS)', v_name);
  EXECUTE format(
    'WITH moved AS (DELETE FROM events_default WHERE ts >= %L AND ts < %L RETURNING *) INSERT INTO %I SELECT * FROM moved',
    v_from, v_to, v_name);
  EXECUTE format('ALTER TABLE events ATTACH PARTITION %I FOR VALUES FROM (%L) TO (%L)', v_name, v_from, v_to);
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_name);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', v_name);
  RETURN v_name;
END
$$;

-- Drops whole partitions older than the retention window, then deletes leftover rows
-- (partial month, default partition). Returns the number of rows deleted by the DELETE step.
CREATE FUNCTION events_purge(p_retain interval DEFAULT interval '90 days') RETURNS bigint
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cutoff  timestamptz := now() - p_retain;
  v_part    record;
  v_month   timestamptz;
  v_deleted bigint;
BEGIN
  PERFORM assert_can_bypass_rls();
  FOR v_part IN
    SELECT c.relname
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = 'events'::regclass AND c.relname ~ '^events_y[0-9]{4}m[0-9]{2}$'
  LOOP
    v_month := make_timestamptz(substr(v_part.relname, 9, 4)::int, substr(v_part.relname, 14, 2)::int, 1, 0, 0, 0, 'UTC');
    IF v_month + interval '1 month' <= v_cutoff THEN
      EXECUTE format('DROP TABLE %I', v_part.relname);
    END IF;
  END LOOP;
  DELETE FROM events WHERE ts < v_cutoff;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END
$$;

-- Daily job: keep partitions for last month .. +3 months and apply 90-day retention.
CREATE FUNCTION events_maintenance() RETURNS bigint
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  i integer;
BEGIN
  FOR i IN -1..3 LOOP
    PERFORM events_create_partition((date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => i))::date);
  END LOOP;
  RETURN events_purge(interval '90 days');
END
$$;

REVOKE ALL ON FUNCTION assert_can_bypass_rls() FROM PUBLIC;
REVOKE ALL ON FUNCTION events_create_partition(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION events_purge(interval) FROM PUBLIC;
REVOKE ALL ON FUNCTION events_maintenance() FROM PUBLIC;

-- Initial partitions: 3 months back (retention window) .. 3 months ahead.
DO $$
DECLARE
  i integer;
BEGIN
  FOR i IN -3..3 LOOP
    PERFORM events_create_partition((date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => i))::date);
  END LOOP;
END
$$;
