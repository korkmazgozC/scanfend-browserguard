-- 0012: retention of what is not an event partition (code review 09.12.2026).
--
-- 1. Heartbeats are no longer stored (the API updates devices.last_seen_at instead). One row per
--    device per minute made up almost all of `events`; the rows already there are removed.
-- 2. ai_usage_daily holds who used which AI tool on which day. It was never deleted, while
--    SECURITY.md promises 90 days for event data. The daily job now applies the same period.

CREATE OR REPLACE FUNCTION events_maintenance() RETURNS bigint
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  i integer;
  v_deleted bigint;
BEGIN
  FOR i IN -1..3 LOOP
    PERFORM events_create_partition((date_trunc('month', now() AT TIME ZONE 'UTC') + make_interval(months => i))::date);
  END LOOP;
  v_deleted := events_purge(interval '90 days');
  -- events_purge has checked that this role may bypass row level security.
  DELETE FROM ai_usage_daily WHERE day < (now() AT TIME ZONE 'Europe/Istanbul')::date - 90;
  RETURN v_deleted;
END
$$;

REVOKE ALL ON FUNCTION events_maintenance() FROM PUBLIC;

-- Only a role that bypasses RLS can see the rows; any other migration role leaves them to expire.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
    DELETE FROM events WHERE type = 'heartbeat';
  END IF;
END
$$;
