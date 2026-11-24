// Data access for the admin console. Like Store, routes depend on the interface only.
// Every tenant-scoped method takes the tenant id from the authenticated SESSION (never from the
// request) and runs inside withTenant, so RLS applies to every statement.
import { Event, type Policy } from '@sbg/contracts';
import type pg from 'pg';
import type { Role } from '../auth/rbac.js';
import { createWithTenant, type WithTenant } from './with-tenant.js';

export interface AdminIdentity {
  adminId: string;
  tenantId: string;
  role: Role;
  email: string;
}

export interface ConsoleSession extends AdminIdentity {
  mfa: boolean;
  expiresAt: Date;
}

export interface NewConsoleSession {
  idHash: Buffer;
  tenantId: string;
  adminId: string;
  mfa: boolean;
  expiresAt: Date;
}

export interface EventCursor {
  ts: string;
  id: string;
}

export interface EventQuery {
  limit: number;
  type?: string;
  before?: EventCursor;
}

export interface EventRow {
  event: Event;
  userEmail: string | null;
}

export interface StoredPolicy {
  version: number;
  body: unknown;
  updatedAt: Date;
}

export type PolicyUpdateResult = { ok: true; version: number } | { ok: false; currentVersion: number };

export interface ConsoleStore {
  /** Pre-tenant (SECURITY DEFINER admin_login_lookup): bound identity, or claims a pending invite. */
  adminLogin(issuer: string, sub: string, email: string | null): Promise<AdminIdentity | null>;
  createSession(session: NewConsoleSession): Promise<void>;
  /** Pre-tenant (SECURITY DEFINER console_session_lookup): live session with the CURRENT role. */
  findSession(idHash: Buffer): Promise<ConsoleSession | null>;
  revokeSession(tenantId: string, idHash: Buffer): Promise<void>;
  listEvents(tenantId: string, query: EventQuery): Promise<EventRow[]>;
  getPolicy(tenantId: string): Promise<StoredPolicy | null>;
  /** Optimistic concurrency on version; writes the audit log in the same transaction. */
  updatePolicy(tenantId: string, expectedVersion: number, policy: Policy, actor: string): Promise<PolicyUpdateResult>;
  audit(tenantId: string, actor: string, action: string, target: string): Promise<void>;
}

export class PgConsoleStore implements ConsoleStore {
  private readonly withTenant: WithTenant;

  constructor(private readonly pool: pg.Pool) {
    this.withTenant = createWithTenant(pool);
  }

  async adminLogin(issuer: string, sub: string, email: string | null): Promise<AdminIdentity | null> {
    const res = await this.pool.query<{ admin_id: string; tenant_id: string; role: Role; email: string }>(
      'SELECT admin_id, tenant_id, role, email FROM admin_login_lookup($1, $2, $3)',
      [issuer, sub, email],
    );
    const row = res.rows[0];
    return row === undefined ? null : { adminId: row.admin_id, tenantId: row.tenant_id, role: row.role, email: row.email };
  }

  async createSession(s: NewConsoleSession): Promise<void> {
    await this.withTenant(s.tenantId, async (c) => {
      await c.query(
        'INSERT INTO console_sessions (id_hash, tenant_id, admin_id, mfa, expires_at) VALUES ($1, $2, $3, $4, $5)',
        [s.idHash, s.tenantId, s.adminId, s.mfa, s.expiresAt],
      );
    });
  }

  async findSession(idHash: Buffer): Promise<ConsoleSession | null> {
    const res = await this.pool.query<{
      tenant_id: string;
      admin_id: string;
      role: Role;
      email: string;
      mfa: boolean;
      expires_at: Date;
    }>('SELECT tenant_id, admin_id, role, email, mfa, expires_at FROM console_session_lookup($1)', [idHash]);
    const row = res.rows[0];
    if (row === undefined) return null;
    return { tenantId: row.tenant_id, adminId: row.admin_id, role: row.role, email: row.email, mfa: row.mfa, expiresAt: row.expires_at };
  }

  async revokeSession(tenantId: string, idHash: Buffer): Promise<void> {
    await this.withTenant(tenantId, (c) =>
      c.query('UPDATE console_sessions SET revoked_at = now() WHERE id_hash = $1 AND revoked_at IS NULL', [idHash]),
    );
  }

  async listEvents(tenantId: string, q: EventQuery): Promise<EventRow[]> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ payload: unknown; user_email: string | null }>(
        `SELECT e.payload, d.user_email
         FROM events e
         LEFT JOIN devices d ON d.id = e.device_id
         WHERE ($1::text IS NULL OR e.type = $1)
           AND ($2::timestamptz IS NULL OR (e.ts, e.id) < ($2::timestamptz, $3::uuid))
           AND e.ts > now() - interval '90 days'
         ORDER BY e.ts DESC, e.id DESC
         LIMIT $4`,
        [q.type ?? null, q.before?.ts ?? null, q.before?.id ?? null, q.limit],
      );
      const rows: EventRow[] = [];
      for (const r of res.rows) {
        // Stored payloads were validated on ingest; re-parse so the console never renders
        // anything outside the Event contract.
        const parsed = Event.safeParse(r.payload);
        if (parsed.success) rows.push({ event: parsed.data, userEmail: r.user_email });
      }
      return rows;
    });
  }

  async getPolicy(tenantId: string): Promise<StoredPolicy | null> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ version: number; body: unknown; updated_at: Date }>(
        'SELECT version, body, updated_at FROM policies WHERE tenant_id = $1',
        [tenantId],
      );
      const row = res.rows[0];
      return row === undefined ? null : { version: row.version, body: row.body, updatedAt: row.updated_at };
    });
  }

  async updatePolicy(tenantId: string, expectedVersion: number, policy: Policy, actor: string): Promise<PolicyUpdateResult> {
    return this.withTenant(tenantId, async (c) => {
      const cur = await c.query<{ version: number }>('SELECT version FROM policies WHERE tenant_id = $1 FOR UPDATE', [tenantId]);
      const currentVersion = cur.rows[0]?.version ?? 0;
      if (currentVersion !== expectedVersion) return { ok: false, currentVersion };
      const version = currentVersion + 1;
      const body = JSON.stringify({ ...policy, version });
      await c.query(
        `INSERT INTO policies (tenant_id, version, body, updated_by, updated_at) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (tenant_id) DO UPDATE SET version = EXCLUDED.version, body = EXCLUDED.body,
           updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [tenantId, version, body, actor],
      );
      await c.query('INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, $3, $4)', [
        tenantId,
        actor,
        'policy.update',
        `v${version}`,
      ]);
      return { ok: true, version };
    });
  }

  async audit(tenantId: string, actor: string, action: string, target: string): Promise<void> {
    await this.withTenant(tenantId, (c) =>
      c.query('INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, $3, $4)', [tenantId, actor, action, target]),
    );
  }
}
