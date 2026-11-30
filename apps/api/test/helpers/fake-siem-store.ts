// In-memory SiemStore for unit tests. Mirrors PgSiemStore: rows are keyed by tenant; the cursor
// is an ISO string here (PostgreSQL text in production), compared with the event id as tiebreaker.
import type { ConsoleSiemUpdate, SiemErrorCode, SiemEvent, SiemTransport } from '@sbg/contracts';
import { siemAuditTarget, type SiemCursor, type SiemEventRow, type SiemSaveResult, type SiemSettingsRow, type SiemStore } from '../../src/db/siem-store.js';
import { NIL_UUID } from '../../src/siem/format.js';
import type { FakeConsoleStore } from './fake-console-store.js';

export class FakeSiemStore implements SiemStore {
  readonly rows = new Map<string, SiemSettingsRow & { nextAttemptAt: number }>();
  readonly events: { tenantId: string; cursor: SiemCursor; event: SiemEvent | null }[] = [];
  readonly failures: { tenantId: string; transport: SiemTransport; code: SiemErrorCode; retryAfterSec: number }[] = [];
  now: () => number = Date.now;

  constructor(private readonly consoleStore?: FakeConsoleStore) {}

  private blank(): SiemSettingsRow & { nextAttemptAt: number } {
    return {
      webhookEnabled: false,
      webhookUrl: null,
      webhookSecretEnc: null,
      syslogEnabled: false,
      syslogHost: null,
      syslogPort: 6514,
      syslogCaPem: null,
      cursor: { receivedAt: new Date(this.now()).toISOString(), id: NIL_UUID },
      consecutiveFailures: 0,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastErrorCode: null,
      lastErrorTransport: null,
      updatedAt: new Date(this.now()),
      updatedBy: null,
      nextAttemptAt: this.now(),
    };
  }

  async getSettings(tenantId: string): Promise<SiemSettingsRow | null> {
    const r = this.rows.get(tenantId);
    if (r === undefined) return null;
    const { nextAttemptAt: _n, ...row } = r;
    void _n;
    return { ...row, cursor: { ...row.cursor } };
  }

  async saveSettings(tenantId: string, input: ConsoleSiemUpdate, actor: string): Promise<SiemSaveResult> {
    const prev = this.rows.get(tenantId) ?? this.blank();
    if (input.webhook.enabled && prev.webhookSecretEnc === null) return { ok: false, reason: 'secret_missing' };
    const resetCursor = !(prev.webhookEnabled || prev.syslogEnabled) && (input.webhook.enabled || input.syslog.enabled);
    this.rows.set(tenantId, {
      ...prev,
      webhookEnabled: input.webhook.enabled,
      webhookUrl: input.webhook.url,
      syslogEnabled: input.syslog.enabled,
      syslogHost: input.syslog.host,
      syslogPort: input.syslog.port,
      syslogCaPem: input.syslog.caPem,
      updatedAt: new Date(this.now()),
      updatedBy: this.emailOf(actor),
      consecutiveFailures: 0,
      nextAttemptAt: this.now(),
      cursor: resetCursor ? { receivedAt: new Date(this.now()).toISOString(), id: NIL_UUID } : prev.cursor,
    });
    await this.consoleStore?.audit(tenantId, actor, 'siem.update', siemAuditTarget(input));
    return { ok: true, resetCursor };
  }

  async rotateSecret(tenantId: string, sealed: Buffer, actor: string): Promise<void> {
    const prev = this.rows.get(tenantId) ?? this.blank();
    this.rows.set(tenantId, { ...prev, webhookSecretEnc: sealed, updatedAt: new Date(this.now()), updatedBy: this.emailOf(actor) });
    await this.consoleStore?.audit(tenantId, actor, 'siem.secret_rotate', 'webhook');
  }

  async dueTenants(limit: number): Promise<string[]> {
    return [...this.rows.entries()]
      .filter(([, r]) => (r.webhookEnabled || r.syslogEnabled) && r.nextAttemptAt <= this.now())
      .map(([t]) => t)
      .slice(0, limit);
  }

  async readEvents(tenantId: string, after: SiemCursor, limit: number): Promise<SiemEventRow[]> {
    const gt = (a: SiemCursor, b: SiemCursor) => a.receivedAt > b.receivedAt || (a.receivedAt === b.receivedAt && a.id > b.id);
    return this.events
      .filter((e) => e.tenantId === tenantId && gt(e.cursor, after))
      .sort((x, y) => (gt(x.cursor, y.cursor) ? 1 : -1))
      .slice(0, limit)
      .map((e) => ({ cursor: e.cursor, event: e.event }));
  }

  async markDelivered(tenantId: string, from: SiemCursor, to: SiemCursor): Promise<boolean> {
    const r = this.rows.get(tenantId);
    if (r === undefined || r.cursor.receivedAt !== from.receivedAt || r.cursor.id !== from.id) return false;
    Object.assign(r, { cursor: { ...to }, lastSuccessAt: new Date(this.now()), consecutiveFailures: 0, nextAttemptAt: this.now() });
    return true;
  }

  async markFailed(tenantId: string, transport: SiemTransport, code: SiemErrorCode, retryAfterSec: number): Promise<void> {
    this.failures.push({ tenantId, transport, code, retryAfterSec });
    const r = this.rows.get(tenantId);
    if (r === undefined) return;
    Object.assign(r, {
      lastErrorAt: new Date(this.now()),
      lastErrorCode: code,
      lastErrorTransport: transport,
      consecutiveFailures: r.consecutiveFailures + 1,
      nextAttemptAt: this.now() + retryAfterSec * 1000,
    });
  }

  private emailOf(actor: string): string | null {
    return this.consoleStore?.admins.find((a) => `admin:${a.adminId}` === actor)?.email ?? null;
  }
}
