// SIEM settings and delivery state (ADR-0021). Console methods and delivery-worker methods share
// one store; every tenant-scoped method runs inside withTenant (RLS). Only dueTenants() runs
// before a tenant is known, through the SECURITY DEFINER function siem_due_tenants().
import { Event, SIEM_EXCLUDED_TYPES, SiemErrorCode, SiemTransport, type ConsoleSiemUpdate, type SiemEvent } from '@sbg/contracts';
import type pg from 'pg';
import { toSiemEvent } from '../siem/format.js';
import { createWithTenant, type WithTenant } from './with-tenant.js';

/** Position in (received_at, id) order. receivedAt is PostgreSQL timestamptz text (exact, microseconds). */
export interface SiemCursor {
  receivedAt: string;
  id: string;
}

export interface SiemSettingsRow {
  webhookEnabled: boolean;
  webhookUrl: string | null;
  webhookSecretEnc: Buffer | null;
  syslogEnabled: boolean;
  syslogHost: string | null;
  syslogPort: number;
  syslogCaPem: string | null;
  cursor: SiemCursor;
  consecutiveFailures: number;
  lastSuccessAt: Date | null;
  lastErrorAt: Date | null;
  lastErrorCode: SiemErrorCode | null;
  lastErrorTransport: SiemTransport | null;
  updatedAt: Date;
  /** E-mail of the saving admin (resolved from `admin:<id>`), null if unknown/removed. */
  updatedBy: string | null;
}

export interface SiemEventRow {
  cursor: SiemCursor;
  /** null when the stored payload no longer matches the Event contract (skipped, cursor still advances). */
  event: SiemEvent | null;
}

export type SiemSaveResult = { ok: true; resetCursor: boolean } | { ok: false; reason: 'secret_missing' };

/** audit_log.target for siem.update: which transports are on (never URLs, hosts or secrets). */
export function siemAuditTarget(s: ConsoleSiemUpdate): string {
  return `webhook=${s.webhook.enabled ? 'on' : 'off'},syslog=${s.syslog.enabled ? 'on' : 'off'}`;
}

/** Events are read this long after they were received, so a still-open ingest transaction cannot be skipped. */
export const SIEM_SETTLE_SECONDS = 10;

export interface SiemStore {
  getSettings(tenantId: string): Promise<SiemSettingsRow | null>;
  /**
   * Upserts the settings and writes `siem.update` to the audit log in the same transaction.
   * Turning SIEM on (no transport enabled before) moves the cursor to now; any save clears the back-off.
   */
  saveSettings(tenantId: string, input: ConsoleSiemUpdate, actor: string): Promise<SiemSaveResult>;
  /** Stores a new sealed webhook secret (creating the row if needed) and audits `siem.secret_rotate`. */
  rotateSecret(tenantId: string, sealed: Buffer, actor: string): Promise<void>;
  /** Worker: tenants with an enabled transport whose back-off has elapsed. */
  dueTenants(limit: number): Promise<string[]>;
  /** Worker: events after the cursor, oldest first, excluding drills and heartbeats. */
  readEvents(tenantId: string, after: SiemCursor, limit: number): Promise<SiemEventRow[]>;
  /** Worker: moves the cursor from `from` to `to` (only if it is still at `from`); clears the error back-off. */
  markDelivered(tenantId: string, from: SiemCursor, to: SiemCursor): Promise<boolean>;
  /** Worker: records a failed attempt (code only) and the next attempt time. */
  markFailed(tenantId: string, transport: SiemTransport, code: SiemErrorCode, retryAfterSec: number): Promise<void>;
}

interface Row {
  webhook_enabled: boolean;
  webhook_url: string | null;
  webhook_secret_enc: Buffer | null;
  syslog_enabled: boolean;
  syslog_host: string | null;
  syslog_port: number;
  syslog_ca_pem: string | null;
  cursor_received_at: string;
  cursor_id: string;
  consecutive_failures: number;
  last_success_at: Date | null;
  last_error_at: Date | null;
  last_error_code: string | null;
  last_error_transport: string | null;
  updated_at: Date;
  email: string | null;
}

export class PgSiemStore implements SiemStore {
  private readonly withTenant: WithTenant;

  constructor(private readonly pool: pg.Pool) {
    this.withTenant = createWithTenant(pool);
  }

  async getSettings(tenantId: string): Promise<SiemSettingsRow | null> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<Row>(
        `SELECT s.webhook_enabled, s.webhook_url, s.webhook_secret_enc, s.syslog_enabled, s.syslog_host, s.syslog_port,
                s.syslog_ca_pem, s.cursor_received_at::text AS cursor_received_at, s.cursor_id, s.consecutive_failures,
                s.last_success_at, s.last_error_at, s.last_error_code, s.last_error_transport, s.updated_at, a.email
         FROM siem_settings s
         LEFT JOIN admin_emails a ON a.tenant_id = s.tenant_id AND s.updated_by = 'admin:' || a.id::text
         WHERE s.tenant_id = $1`,
        [tenantId],
      );
      const r = res.rows[0];
      if (r === undefined) return null;
      const code = SiemErrorCode.safeParse(r.last_error_code);
      const transport = SiemTransport.safeParse(r.last_error_transport);
      return {
        webhookEnabled: r.webhook_enabled,
        webhookUrl: r.webhook_url,
        webhookSecretEnc: r.webhook_secret_enc,
        syslogEnabled: r.syslog_enabled,
        syslogHost: r.syslog_host,
        syslogPort: r.syslog_port,
        syslogCaPem: r.syslog_ca_pem,
        cursor: { receivedAt: r.cursor_received_at, id: r.cursor_id },
        consecutiveFailures: r.consecutive_failures,
        lastSuccessAt: r.last_success_at,
        lastErrorAt: r.last_error_at,
        lastErrorCode: code.success ? code.data : null,
        lastErrorTransport: transport.success ? transport.data : null,
        updatedAt: r.updated_at,
        updatedBy: r.email,
      };
    });
  }

  async saveSettings(tenantId: string, input: ConsoleSiemUpdate, actor: string): Promise<SiemSaveResult> {
    return this.withTenant(tenantId, async (c) => {
      const prev = await c.query<{ on: boolean; has_secret: boolean }>(
        `SELECT (webhook_enabled OR syslog_enabled) AS on, webhook_secret_enc IS NOT NULL AS has_secret
         FROM siem_settings WHERE tenant_id = $1 FOR UPDATE`,
        [tenantId],
      );
      const wasOn = prev.rows[0]?.on ?? false;
      const hasSecret = prev.rows[0]?.has_secret ?? false;
      if (input.webhook.enabled && !hasSecret) return { ok: false, reason: 'secret_missing' };
      const resetCursor = !wasOn && (input.webhook.enabled || input.syslog.enabled);
      const values = [tenantId, input.webhook.enabled, input.webhook.url, input.syslog.enabled, input.syslog.host, input.syslog.port, input.syslog.caPem, actor];
      // The row is locked above. INSERT ... ON CONFLICT is not used: CHECK constraints would be
      // evaluated on the proposed row, which never carries the stored secret.
      if (prev.rows.length === 0) {
        await c.query(
          `INSERT INTO siem_settings (tenant_id, webhook_enabled, webhook_url, syslog_enabled, syslog_host, syslog_port, syslog_ca_pem, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          values,
        );
      } else {
        await c.query(
          `UPDATE siem_settings SET webhook_enabled = $2, webhook_url = $3, syslog_enabled = $4, syslog_host = $5,
                  syslog_port = $6, syslog_ca_pem = $7, updated_by = $8, updated_at = now(),
                  consecutive_failures = 0, next_attempt_at = now(),
                  cursor_received_at = CASE WHEN $9 THEN now() ELSE cursor_received_at END,
                  cursor_id = CASE WHEN $9 THEN '00000000-0000-0000-0000-000000000000'::uuid ELSE cursor_id END
           WHERE tenant_id = $1`,
          [...values, resetCursor],
        );
      }
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'siem.update', $3)", [tenantId, actor, siemAuditTarget(input)]);
      return { ok: true, resetCursor };
    });
  }

  async rotateSecret(tenantId: string, sealed: Buffer, actor: string): Promise<void> {
    await this.withTenant(tenantId, async (c) => {
      await c.query(
        `INSERT INTO siem_settings (tenant_id, webhook_secret_enc, updated_by, updated_at) VALUES ($1, $2, $3, now())
         ON CONFLICT (tenant_id) DO UPDATE SET webhook_secret_enc = EXCLUDED.webhook_secret_enc,
           updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [tenantId, sealed, actor],
      );
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'siem.secret_rotate', 'webhook')", [tenantId, actor]);
    });
  }

  async dueTenants(limit: number): Promise<string[]> {
    const res = await this.pool.query<{ tenant_id: string }>('SELECT tenant_id FROM siem_due_tenants($1)', [limit]);
    return res.rows.map((r) => r.tenant_id);
  }

  async readEvents(tenantId: string, after: SiemCursor, limit: number): Promise<SiemEventRow[]> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ id: string; device_id: string; received_text: string; received_at: Date; payload: unknown; user_email: string | null }>(
        `SELECT e.id, e.device_id, e.received_at::text AS received_text, e.received_at, e.payload, d.user_email
         FROM events e
         LEFT JOIN devices d ON d.id = e.device_id
         WHERE e.tenant_id = $1
           AND (e.received_at, e.id) > ($2::timestamptz, $3::uuid)
           AND e.received_at < now() - make_interval(secs => $5)
           AND NOT (e.type = ANY ($6::text[]))
           AND e.ts > now() - interval '90 days'
         ORDER BY e.received_at, e.id
         LIMIT $4`,
        [tenantId, after.receivedAt, after.id, limit, SIEM_SETTLE_SECONDS, SIEM_EXCLUDED_TYPES],
      );
      return res.rows.map((r) => {
        // Stored payloads were validated on ingest; re-parse so nothing outside the contract is exported.
        const parsed = Event.safeParse(r.payload);
        const ok = parsed.success && parsed.data.id === r.id && !SIEM_EXCLUDED_TYPES.includes(parsed.data.type);
        return {
          cursor: { receivedAt: r.received_text, id: r.id },
          event: ok ? toSiemEvent(parsed.data, { receivedAt: r.received_at, deviceId: r.device_id, userEmail: r.user_email }) : null,
        };
      });
    });
  }

  async markDelivered(tenantId: string, from: SiemCursor, to: SiemCursor): Promise<boolean> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query(
        `UPDATE siem_settings SET cursor_received_at = $4::timestamptz, cursor_id = $5::uuid, last_success_at = now(),
                consecutive_failures = 0, next_attempt_at = now()
         WHERE tenant_id = $1 AND cursor_received_at = $2::timestamptz AND cursor_id = $3::uuid`,
        [tenantId, from.receivedAt, from.id, to.receivedAt, to.id],
      );
      return res.rowCount === 1;
    });
  }

  async markFailed(tenantId: string, transport: SiemTransport, code: SiemErrorCode, retryAfterSec: number): Promise<void> {
    await this.withTenant(tenantId, (c) =>
      c.query(
        `UPDATE siem_settings SET last_error_at = now(), last_error_code = $2, last_error_transport = $3,
                consecutive_failures = consecutive_failures + 1, next_attempt_at = now() + make_interval(secs => $4)
         WHERE tenant_id = $1`,
        [tenantId, code, transport, retryAfterSec],
      ),
    );
  }
}
