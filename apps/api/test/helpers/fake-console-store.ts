// In-memory ConsoleStore for unit tests. Mirrors PgConsoleStore: tenant-keyed methods only see
// rows of the tenant they are given; session lookup returns the admin's CURRENT role.
import { randomUUID } from 'node:crypto';
import type { Event, Policy } from '@sbg/contracts';
import type { Role } from '../../src/auth/rbac.js';
import type {
  AdminIdentity,
  ConsoleSession,
  ConsoleStore,
  EventQuery,
  EventRow,
  NewConsoleSession,
  PolicyUpdateResult,
  StoredPolicy,
} from '../../src/db/console-store.js';

export interface FakeAdmin {
  adminId: string;
  tenantId: string;
  issuer: string;
  sub: string | null;
  email: string;
  role: Role;
}

export class FakeConsoleStore implements ConsoleStore {
  readonly admins: FakeAdmin[] = [];
  readonly sessions = new Map<string, NewConsoleSession & { revoked: boolean }>();
  readonly events: { tenantId: string; userEmail: string | null; event: Event }[] = [];
  readonly policies = new Map<string, StoredPolicy>();
  readonly auditLog: { tenantId: string; actor: string; action: string; target: string }[] = [];
  now: () => number = Date.now;

  invite(tenantId: string, issuer: string, email: string, role: Role, sub: string | null = null): FakeAdmin {
    const a: FakeAdmin = { adminId: randomUUID(), tenantId, issuer, sub, email, role };
    this.admins.push(a);
    return a;
  }

  async adminLogin(issuer: string, sub: string, email: string | null): Promise<AdminIdentity | null> {
    let a = this.admins.find((x) => x.issuer === issuer && x.sub === sub);
    if (a === undefined && email !== null) {
      a = this.admins.find((x) => x.issuer === issuer && x.sub === null && x.email.toLowerCase() === email.toLowerCase());
      if (a !== undefined) a.sub = sub;
    }
    return a === undefined ? null : { adminId: a.adminId, tenantId: a.tenantId, role: a.role, email: a.email };
  }

  async createSession(s: NewConsoleSession): Promise<void> {
    this.sessions.set(s.idHash.toString('hex'), { ...s, revoked: false });
  }

  async findSession(idHash: Buffer): Promise<ConsoleSession | null> {
    const s = this.sessions.get(idHash.toString('hex'));
    if (s === undefined || s.revoked || s.expiresAt.getTime() <= this.now()) return null;
    const a = this.admins.find((x) => x.adminId === s.adminId && x.tenantId === s.tenantId);
    if (a === undefined) return null;
    return { tenantId: s.tenantId, adminId: a.adminId, role: a.role, email: a.email, mfa: s.mfa, expiresAt: s.expiresAt };
  }

  async revokeSession(tenantId: string, idHash: Buffer): Promise<void> {
    const s = this.sessions.get(idHash.toString('hex'));
    if (s !== undefined && s.tenantId === tenantId) s.revoked = true;
  }

  async listEvents(tenantId: string, q: EventQuery): Promise<EventRow[]> {
    return this.events
      .filter((e) => e.tenantId === tenantId && (q.type === undefined || e.event.type === q.type))
      .sort((x, y) => (x.event.ts === y.event.ts ? y.event.id.localeCompare(x.event.id) : y.event.ts.localeCompare(x.event.ts)))
      .filter((e) => q.before === undefined || e.event.ts < q.before.ts || (e.event.ts === q.before.ts && e.event.id < q.before.id))
      .slice(0, q.limit)
      .map((e) => ({ event: e.event, userEmail: e.userEmail }));
  }

  async getPolicy(tenantId: string): Promise<StoredPolicy | null> {
    return this.policies.get(tenantId) ?? null;
  }

  async updatePolicy(tenantId: string, expectedVersion: number, policy: Policy, actor: string): Promise<PolicyUpdateResult> {
    const currentVersion = this.policies.get(tenantId)?.version ?? 0;
    if (currentVersion !== expectedVersion) return { ok: false, currentVersion };
    const version = currentVersion + 1;
    this.policies.set(tenantId, { version, body: { ...policy, version }, updatedAt: new Date(this.now()) });
    this.auditLog.push({ tenantId, actor, action: 'policy.update', target: `v${version}` });
    return { ok: true, version };
  }

  async audit(tenantId: string, actor: string, action: string, target: string): Promise<void> {
    this.auditLog.push({ tenantId, actor, action, target });
  }
}
