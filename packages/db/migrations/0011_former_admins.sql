-- 0011: keep the e-mail of removed admins for the audit trail (code review after pentest round 1).
--
-- Console views name the actor of audit entries, policy versions and SIEM settings by joining the
-- live admins table. Since admins can be removed from the console (ADR-0024), every earlier entry
-- of a removed admin lost its e-mail, so the KVKK evidence pack could no longer say who loosened a
-- policy. removeAdmin now copies (id, tenant, e-mail) here first; admin_emails is the union both
-- joins read. The view runs with the caller's rights (security_invoker), so RLS applies to both.

CREATE TABLE former_admins (
  id         uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  email      text NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX former_admins_tenant_idx ON former_admins (tenant_id);
ALTER TABLE former_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE former_admins FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON former_admins
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);
GRANT SELECT, INSERT ON former_admins TO sbg_app;

CREATE VIEW admin_emails WITH (security_invoker = true) AS
  SELECT id, tenant_id, email FROM admins
  UNION ALL
  SELECT id, tenant_id, email FROM former_admins;
GRANT SELECT ON admin_emails TO sbg_app;
