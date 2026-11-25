-- 0008: seats are counted per USER, not per browser install (ADR-0014, user decision 2026-11-25).
--
-- A seat is one distinct e-mail (case-insensitive) among the tenant's active devices; an active
-- device without an e-mail is a seat of its own. Active = not revoked and seen (or enrolled)
-- within the window. Someone using Chrome and Edge, or two computers, takes one seat.
--
-- SECURITY INVOKER: called by sbg_app inside withTenant, RLS still applies; the operator CLI
-- calls it with the owner connection.

CREATE FUNCTION tenant_active_seats(p_tenant_id uuid, p_window_secs double precision)
RETURNS integer
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT count(DISTINCT coalesce(lower(d.user_email), 'device:' || d.id::text))::int
  FROM devices d
  WHERE d.tenant_id = p_tenant_id
    AND d.revoked_at IS NULL
    AND coalesce(d.last_seen_at, d.enrolled_at) > now() - make_interval(secs => p_window_secs)
$$;

-- True when this e-mail already holds a seat: another device of the same person does not need one.
CREATE FUNCTION tenant_user_has_seat(p_tenant_id uuid, p_email text, p_window_secs double precision)
RETURNS boolean
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT p_email IS NOT NULL AND EXISTS (
    SELECT 1 FROM devices d
    WHERE d.tenant_id = p_tenant_id
      AND d.revoked_at IS NULL
      AND lower(d.user_email) = lower(p_email)
      AND coalesce(d.last_seen_at, d.enrolled_at) > now() - make_interval(secs => p_window_secs)
  )
$$;

REVOKE ALL ON FUNCTION tenant_active_seats(uuid, double precision) FROM PUBLIC;
REVOKE ALL ON FUNCTION tenant_user_has_seat(uuid, text, double precision) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tenant_active_seats(uuid, double precision) TO sbg_app;
GRANT EXECUTE ON FUNCTION tenant_user_has_seat(uuid, text, double precision) TO sbg_app;

CREATE INDEX devices_seat_email_idx ON devices (tenant_id, lower(user_email)) WHERE revoked_at IS NULL;
