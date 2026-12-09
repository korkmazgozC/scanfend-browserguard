-- 0013: every stored policy version is kept (KVKK evidence pack, ADR-0012).
--
-- `policies` holds only the current version, so a pack for a past period printed today's policy.
-- The console now writes one row here in the same transaction as every policy save; the pack
-- reads the version that was in force at the end of the requested period.
--
-- Append-only for sbg_app: SELECT and INSERT only. Rows are kept for as long as the tenant
-- exists (a policy body holds settings, no personal data; `actor` is "admin:<id>" like audit_log).

SELECT assert_can_bypass_rls();

CREATE TABLE policy_history (
  tenant_id  uuid NOT NULL REFERENCES tenants (id) ON DELETE CASCADE,
  version    integer NOT NULL,
  policy     jsonb NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  actor      text NOT NULL CHECK (char_length(actor) <= 255),
  PRIMARY KEY (tenant_id, version)
);
CREATE INDEX policy_history_changed_idx ON policy_history (tenant_id, changed_at);
ALTER TABLE policy_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE policy_history FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_history
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

GRANT SELECT, INSERT ON policy_history TO sbg_app;

-- The current version of every tenant becomes its first history row. Versions saved before this
-- migration were never stored: a pack for a period before `changed_at` of this row keeps the
-- earlier behaviour (current policy plus a note).
INSERT INTO policy_history (tenant_id, version, policy, changed_at, actor)
SELECT tenant_id, version, body, updated_at, updated_by FROM policies;
