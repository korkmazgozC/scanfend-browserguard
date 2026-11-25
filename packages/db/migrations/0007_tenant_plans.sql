-- 0007: plans, device seat limit and trial (docs/adr/0014-planlar-ve-cihaz-siniri.md).
--
-- One row per tenant. A tenant WITHOUT a row is unlimited (installs that predate plans).
-- sbg_app may only READ this table: the plan is written by the operator CLI with the owner
-- connection, so no console or device request can raise its own limit.

CREATE TABLE tenant_plans (
  tenant_id  uuid PRIMARY KEY REFERENCES tenants (id) ON DELETE CASCADE,
  plan       text NOT NULL CHECK (plan IN ('trial', 'standard', 'enterprise')),
  seat_limit integer NOT NULL CHECK (seat_limit BETWEEN 1 AND 100000),
  starts_at  timestamptz NOT NULL DEFAULT now(),
  ends_at    timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
ALTER TABLE tenant_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_plans
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

GRANT SELECT ON tenant_plans TO sbg_app;

-- Seat counting reads devices by tenant and recency.
CREATE INDEX devices_seat_idx ON devices (tenant_id, (coalesce(last_seen_at, enrolled_at))) WHERE revoked_at IS NULL;
