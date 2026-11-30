-- 0009: SIEM export settings and delivery state (docs/adr/0021-siem-aktarimi.md).
--
-- One row per tenant, created on the first save in the console. The webhook HMAC secret is
-- AES-256-GCM sealed with a key derived from the server key (tenant id bound as AAD); the API
-- returns it exactly once when it is rotated. Delivery is at-least-once: the cursor is the last
-- delivered (received_at, id) of `events` and only advances after every enabled transport
-- accepted the batch. Error state holds stable codes only, never error text.
--
-- The delivery worker (dist/siem.js) connects as sbg_app, like the API: it finds the tenants
-- that are due through siem_due_tenants() (SECURITY DEFINER, returns tenant ids only) and then
-- reads settings and events of each tenant inside withTenant, so RLS applies to everything else.
-- No owner/BYPASSRLS credential is given to a container that has outbound network access.

CREATE TABLE siem_settings (
  tenant_id            uuid PRIMARY KEY REFERENCES tenants (id) ON DELETE CASCADE,
  webhook_enabled      boolean NOT NULL DEFAULT false,
  webhook_url          text CHECK (char_length(webhook_url) <= 2048 AND webhook_url LIKE 'https://%'),
  webhook_secret_enc   bytea CHECK (octet_length(webhook_secret_enc) <= 256),
  syslog_enabled       boolean NOT NULL DEFAULT false,
  syslog_host          text CHECK (char_length(syslog_host) BETWEEN 1 AND 253),
  syslog_port          integer NOT NULL DEFAULT 6514 CHECK (syslog_port BETWEEN 1 AND 65535),
  syslog_ca_pem        text CHECK (char_length(syslog_ca_pem) <= 16384),
  -- Last delivered event; set to (now(), nil uuid) whenever SIEM goes from off to on, so the
  -- history before enabling is never dumped.
  cursor_received_at   timestamptz NOT NULL DEFAULT now(),
  cursor_id            uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  next_attempt_at      timestamptz NOT NULL DEFAULT now(),
  last_success_at      timestamptz,
  last_error_at        timestamptz,
  last_error_code      text CHECK (last_error_code ~ '^[a-z_]{1,32}$'),
  last_error_transport text CHECK (last_error_transport IN ('webhook', 'syslog')),
  updated_by           text CHECK (char_length(updated_by) <= 128),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT webhook_enabled OR (webhook_url IS NOT NULL AND webhook_secret_enc IS NOT NULL)),
  CHECK (NOT syslog_enabled OR syslog_host IS NOT NULL)
);
ALTER TABLE siem_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE siem_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON siem_settings
  USING (tenant_id = current_setting('app.tenant_id')::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id')::uuid);

GRANT SELECT, INSERT, UPDATE ON siem_settings TO sbg_app;

-- Delivery reads events in (received_at, id) order per tenant.
CREATE INDEX events_tenant_received_idx ON events (tenant_id, received_at, id);

-- Tenant ids with at least one enabled transport whose back-off has elapsed, longest waiting
-- first. Ids only: settings, secrets and events are read afterwards under RLS.
CREATE FUNCTION siem_due_tenants(p_limit integer)
RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.tenant_id
  FROM siem_settings s
  WHERE (s.webhook_enabled OR s.syslog_enabled)
    AND s.next_attempt_at <= now()
  ORDER BY s.next_attempt_at, s.tenant_id
  LIMIT least(greatest(p_limit, 0), 1000)
$$;
REVOKE ALL ON FUNCTION siem_due_tenants(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION siem_due_tenants(integer) TO sbg_app;
