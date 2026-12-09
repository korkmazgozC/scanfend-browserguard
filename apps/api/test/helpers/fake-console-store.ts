// In-memory ConsoleStore for unit tests. Mirrors PgConsoleStore: tenant-keyed methods only see
// rows of the tenant they are given; session lookup returns the admin's CURRENT role.
import type { ComplianceRaw } from '../../src/compliance/model.js';
import { randomUUID } from 'node:crypto';
import { DEFAULT_POLICY, Policy as PolicySchema, activeSeats, changedSections, deviceHealth, type DeviceHealth, type Event, type EventType, type Policy } from '@sbg/contracts';
import type { Role } from '../../src/auth/rbac.js';
import type {
  PlanInfo,
  AdminIdentity,
  AuditRow,
  DrillResultRow,
  ExtensionRow,
  ConsoleSession,
  ConsoleStore,
  DeviceList,
  DeviceQuery,
  DeviceRow,
  EventQuery,
  EventPage,
  EventRow,
  Membership,
  NewConsoleSession,
  SessionSwitch,
  TenantActivity,
  PolicyHistoryEntry,
  PolicyUpdateResult,
  StoredPolicy,
  TotpRecord,
} from '../../src/db/console-store.js';
import { OVERVIEW_EXCLUDED_TYPES, nextPolicy, parsePolicyAuditTarget, policyAuditTarget } from '../../src/db/console-store.js';
import type { ReportRange, ReportRaw } from '../../src/report/model.js';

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
  readonly sessions = new Map<string, NewConsoleSession & { revoked: boolean; createdAt: Date }>();
  readonly totp = new Map<string, { tenantId: string; secretEnc: Buffer; confirmed: boolean; lastStep: number }>();
  readonly recovery = new Map<string, { tenantId: string; adminId: string; used: boolean }>();
  readonly events: { tenantId: string; userEmail: string | null; event: Event }[] = [];
  readonly devices: (Omit<DeviceRow, 'health'> & { tenantId: string; revokedAt: Date | null })[] = [];
  readonly policies = new Map<string, Omit<StoredPolicy, 'updatedBy'>>();
  private readonly policyActors = new Map<string, string>();
  readonly auditLog: { tenantId: string; seq: number; ts: Date; actor: string; action: string; target: string }[] = [];
  /** tenant -> first bad chain_seq (simulates a tampered hash chain). */
  readonly brokenChains = new Map<string, number>();
  readonly extensions: (Omit<ExtensionRow, 'devices' | 'lastSeenAt'> & { tenantId: string; deviceId: string; seenAt: Date })[] = [];
  now: () => number = Date.now;
  /** Canned report aggregates per tenant (the SQL is covered by the PostgreSQL integration test). */
  readonly reports = new Map<string, ReportRaw>();
  readonly reportCalls: { tenantId: string; range: ReportRange }[] = [];
  readonly compliance = new Map<string, ComplianceRaw>();
  readonly drills = new Map<string, DrillResultRow[]>();
  readonly plans = new Map<string, NonNullable<PlanInfo['plan']>>();
  readonly complianceCalls: { tenantId: string; range: ReportRange }[] = [];
  /** Tenant display names (ADR-0023 memberships). */
  readonly tenantNames = new Map<string, string>();
  /** Makes the second step of switchSession fail (simulates a database error). */
  failSwitchIn = false;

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
    this.sessions.set(s.idHash.toString('hex'), { ...s, revoked: false, createdAt: new Date(this.now()) });
  }

  async findSession(idHash: Buffer): Promise<ConsoleSession | null> {
    const s = this.sessions.get(idHash.toString('hex'));
    if (s === undefined || s.revoked || s.expiresAt.getTime() <= this.now()) return null;
    const a = this.admins.find((x) => x.adminId === s.adminId && x.tenantId === s.tenantId);
    if (a === undefined) return null;
    return { tenantId: s.tenantId, adminId: a.adminId, role: a.role, email: a.email, mfa: s.mfa, idpMfa: s.idpMfa, createdAt: s.createdAt, expiresAt: s.expiresAt };
  }

  /** Mirrors console_memberships(): only for a live session, only bound rows of the same identity. */
  async memberships(idHash: Buffer): Promise<Membership[]> {
    const s = this.sessions.get(idHash.toString('hex'));
    if (s === undefined || s.revoked || s.expiresAt.getTime() <= this.now()) return [];
    const me = this.admins.find((x) => x.adminId === s.adminId && x.tenantId === s.tenantId);
    if (me === undefined || me.sub === null) return [];
    return this.admins
      .filter((x) => x.issuer === me.issuer && x.sub === me.sub)
      .map((x) => ({ adminId: x.adminId, tenantId: x.tenantId, tenantName: this.tenantNames.get(x.tenantId) ?? 'Tenant', role: x.role }))
      .sort((x, y) => x.tenantName.localeCompare(y.tenantName) || x.tenantId.localeCompare(y.tenantId));
  }

  async switchSession(sw: SessionSwitch): Promise<boolean> {
    const old = this.sessions.get(sw.from.idHash.toString('hex'));
    if (old === undefined || old.revoked || old.tenantId !== sw.from.tenantId || old.adminId !== sw.from.adminId || old.expiresAt.getTime() <= this.now()) {
      return false;
    }
    old.revoked = true;
    this.pushAudit(sw.from.tenantId, `admin:${sw.from.adminId}`, 'session.switch_out', '');
    if (this.failSwitchIn) throw new Error('simulated failure');
    this.sessions.set(sw.to.idHash.toString('hex'), {
      idHash: sw.to.idHash,
      tenantId: sw.to.tenantId,
      adminId: sw.to.adminId,
      mfa: sw.idpMfa,
      idpMfa: sw.idpMfa,
      expiresAt: sw.expiresAt,
      createdAt: sw.createdAt,
      revoked: false,
    });
    this.pushAudit(sw.to.tenantId, `admin:${sw.to.adminId}`, 'session.switch_in', sw.idpMfa ? 'mfa:idp' : '');
    return true;
  }

  async tenantActivity(tenantId: string, days: number): Promise<TenantActivity> {
    const since = this.now() - days * 86_400_000;
    const byType: Partial<Record<EventType, number>> = {};
    let last: number | null = null;
    for (const e of this.events) {
      if (e.tenantId !== tenantId || OVERVIEW_EXCLUDED_TYPES.has(e.event.type)) continue;
      const ts = Date.parse(e.event.ts);
      if (last === null || ts > last) last = ts;
      if (ts > since) byType[e.event.type] = (byType[e.event.type] ?? 0) + 1;
    }
    return { byType, lastEventAt: last === null ? null : new Date(last) };
  }

  async revokeSession(tenantId: string, idHash: Buffer): Promise<void> {
    const s = this.sessions.get(idHash.toString('hex'));
    if (s !== undefined && s.tenantId === tenantId) s.revoked = true;
  }

  async listEvents(tenantId: string, q: EventQuery): Promise<EventPage> {
    const all = this.events
      .filter((e) => e.tenantId === tenantId && e.event.type !== 'drill' && (q.type === undefined || e.event.type === q.type))
      .sort((x, y) => (x.event.ts === y.event.ts ? y.event.id.localeCompare(x.event.id) : y.event.ts.localeCompare(x.event.ts)))
      .filter((e) => q.before === undefined || e.event.ts < q.before.ts || (e.event.ts === q.before.ts && e.event.id < q.before.id))
      .map((e): EventRow => ({ event: e.event, userEmail: e.userEmail }));
    const rows = all.slice(0, q.limit);
    const last = rows[rows.length - 1];
    return { rows, next: all.length > q.limit && last !== undefined ? { ts: last.event.ts, id: last.event.id } : null };
  }

  async listDevices(tenantId: string, q: DeviceQuery): Promise<DeviceList> {
    const summary: Record<DeviceHealth, number> = { stale: 0, quiet: 0, active: 0, revoked: 0 };
    const rows: DeviceRow[] = [];
    for (const { tenantId: t, revokedAt, ...d } of this.devices) {
      if (t !== tenantId) continue;
      const health = deviceHealth({ lastSeenAt: d.lastSeenAt, enrolledAt: d.enrolledAt, revokedAt }, this.now());
      summary[health] += 1;
      if (q.health === undefined || q.health === health) rows.push({ ...d, health });
    }
    const contact = (d: DeviceRow) => (d.lastSeenAt ?? d.enrolledAt).getTime();
    const revoked = (d: DeviceRow) => (d.health === 'revoked' ? 1 : 0);
    const cmp = (x: { revoked: number; contact: number; id: string }, y: { revoked: number; contact: number; id: string }) =>
      x.revoked - y.revoked || x.contact - y.contact || x.id.localeCompare(y.id);
    const keyOf = (d: DeviceRow) => ({ revoked: revoked(d), contact: contact(d), id: d.id });
    rows.sort((x, y) => cmp(keyOf(x), keyOf(y)));
    const after = q.after === undefined ? null : { revoked: q.after.revoked ? 1 : 0, contact: Date.parse(q.after.contact), id: q.after.id };
    const rest = after === null ? rows : rows.filter((d) => cmp(keyOf(d), after) > 0);
    const page = rest.slice(0, q.limit);
    const last = page[page.length - 1];
    return {
      devices: page,
      summary,
      next: rest.length > q.limit && last !== undefined ? { revoked: last.health === 'revoked', contact: new Date(contact(last)).toISOString(), id: last.id } : null,
    };
  }

  async getPolicy(tenantId: string): Promise<StoredPolicy | null> {
    const p = this.policies.get(tenantId);
    if (p === undefined) return null;
    return { ...p, updatedBy: this.emailOf(this.policyActors.get(tenantId)) };
  }

  async updatePolicy(tenantId: string, expectedVersion: number, policy: Policy, actor: string): Promise<PolicyUpdateResult> {
    const cur = this.policies.get(tenantId);
    const currentVersion = cur?.version ?? 0;
    if (currentVersion !== expectedVersion) return { ok: false, currentVersion };
    const stored = PolicySchema.safeParse(cur?.body);
    const prev = stored.success ? stored.data : DEFAULT_POLICY;
    const version = currentVersion + 1;
    const next = nextPolicy(prev, policy, version);
    const changes = changedSections(prev, next);
    if (changes.length === 0) return { ok: true, version: currentVersion, changes };
    this.policies.set(tenantId, { version, body: next, updatedAt: new Date(this.now()) });
    this.policyActors.set(tenantId, actor);
    this.pushAudit(tenantId, actor, 'policy.update', policyAuditTarget(version, changes));
    return { ok: true, version, changes };
  }

  async policyHistory(tenantId: string, limit: number): Promise<PolicyHistoryEntry[]> {
    const out: PolicyHistoryEntry[] = [];
    for (const row of [...this.auditLog].reverse()) {
      if (row.tenantId !== tenantId || row.action !== 'policy.update') continue;
      const t = parsePolicyAuditTarget(row.target);
      if (t !== null) out.push({ ...t, ts: new Date(this.now()), actor: this.emailOf(row.actor) });
    }
    return out.slice(0, limit);
  }

  private emailOf(actor: string | undefined, tenantId?: string): string | null {
    return this.admins.find((a) => `admin:${a.adminId}` === actor && (tenantId === undefined || a.tenantId === tenantId))?.email ?? null;
  }

  async reportData(tenantId: string, range: ReportRange): Promise<ReportRaw> {
    this.reportCalls.push({ tenantId, range });
    return (
      this.reports.get(tenantId) ?? {
        tenantName: '',
        policy: this.policies.get(tenantId)?.body ?? null,
        devices: 0,
        users: 0,
        aiUsage: [],
        dlp: [],
        dlpActions: [],
        extensions: [],
        clickfix: { total: 0, domains: [] },
        passwordReuse: { total: 0, domains: [] },
      }
    );
  }

  async complianceData(tenantId: string, range: ReportRange): Promise<ComplianceRaw> {
    this.complianceCalls.push({ tenantId, range });
    return (
      this.compliance.get(tenantId) ?? {
        tenantName: '',
        policy: this.policies.get(tenantId)?.body ?? null,
        devices: { active: 0, quiet: 0, stale: 0, revoked: 0 },
        reportingDevices: 0,
        policyChanges: [], policyChangedAfter: false,
        chainBrokenAt: null,
        events: [],
        dlp: [],
      }
    );
  }

  async drillResults(tenantId: string): Promise<DrillResultRow[]> {
    return this.drills.get(tenantId) ?? [];
  }

  async planInfo(tenantId: string): Promise<PlanInfo> {
    const now = this.now();
    const seats = activeSeats(
      this.devices.filter((d) => d.tenantId === tenantId),
      now,
    );
    return { plan: this.plans.get(tenantId) ?? null, activeSeats: seats, now: new Date(now) };
  }

  async revokeDevice(tenantId: string, deviceId: string, actor: string): Promise<boolean> {
    const d = this.devices.find((x) => x.tenantId === tenantId && x.id === deviceId && x.revokedAt === null);
    if (d === undefined) return false;
    d.revokedAt = new Date(this.now());
    this.pushAudit(tenantId, actor, 'device.revoke', deviceId);
    return true;
  }

  async getTotp(tenantId: string, adminId: string): Promise<TotpRecord | null> {
    const t = this.totp.get(adminId);
    if (t === undefined || t.tenantId !== tenantId) return null;
    const recoveryLeft = [...this.recovery.values()].filter((r) => r.adminId === adminId && !r.used).length;
    return { secretEnc: t.secretEnc, confirmed: t.confirmed, lastStep: t.lastStep, recoveryLeft };
  }

  async startTotp(tenantId: string, adminId: string, secretEnc: Buffer): Promise<boolean> {
    const t = this.totp.get(adminId);
    if (t !== undefined && (t.confirmed || t.tenantId !== tenantId)) return false;
    this.totp.set(adminId, { tenantId, secretEnc, confirmed: false, lastStep: 0 });
    return true;
  }

  async confirmTotp(tenantId: string, adminId: string, step: number, hashes: readonly Buffer[], sessionHash: Buffer): Promise<boolean> {
    const t = this.totp.get(adminId);
    if (t === undefined || t.tenantId !== tenantId || t.confirmed) return false;
    t.confirmed = true;
    t.lastStep = step;
    for (const [k, r] of this.recovery) if (r.adminId === adminId) this.recovery.delete(k);
    for (const h of hashes) this.recovery.set(`${adminId}:${h.toString('hex')}`, { tenantId, adminId, used: false });
    this.upgrade(tenantId, adminId, sessionHash);
    return true;
  }

  async stepUpTotp(tenantId: string, adminId: string, step: number, sessionHash: Buffer): Promise<boolean> {
    const t = this.totp.get(adminId);
    if (t === undefined || t.tenantId !== tenantId || !t.confirmed || t.lastStep >= step) return false;
    t.lastStep = step;
    this.upgrade(tenantId, adminId, sessionHash);
    return true;
  }

  async stepUpRecovery(tenantId: string, adminId: string, codeHash: Buffer, sessionHash: Buffer): Promise<boolean> {
    const r = this.recovery.get(`${adminId}:${codeHash.toString('hex')}`);
    if (r === undefined || r.tenantId !== tenantId || r.used || this.totp.get(adminId)?.confirmed !== true) return false;
    r.used = true;
    this.upgrade(tenantId, adminId, sessionHash);
    return true;
  }

  async resetTotp(tenantId: string, adminId: string): Promise<void> {
    if (this.totp.get(adminId)?.tenantId !== tenantId) return;
    this.totp.delete(adminId);
    for (const [k, r] of this.recovery) if (r.adminId === adminId) this.recovery.delete(k);
  }

  private upgrade(tenantId: string, adminId: string, sessionHash: Buffer): void {
    const s = this.sessions.get(sessionHash.toString('hex'));
    if (s !== undefined && s.tenantId === tenantId && s.adminId === adminId && !s.revoked) s.mfa = true;
  }

  async audit(tenantId: string, actor: string, action: string, target: string): Promise<void> {
    this.pushAudit(tenantId, actor, action, target);
  }

  private pushAudit(tenantId: string, actor: string, action: string, target: string): void {
    const seq = this.auditLog.filter((r) => r.tenantId === tenantId).length + 1;
    this.auditLog.push({ tenantId, seq, ts: new Date(this.now()), actor, action, target });
  }

  async listAudit(tenantId: string, q: { limit: number; beforeSeq?: number }): Promise<AuditRow[]> {
    return this.auditLog
      .filter((r) => r.tenantId === tenantId && (q.beforeSeq === undefined || r.seq < q.beforeSeq))
      .sort((x, y) => y.seq - x.seq)
      .slice(0, q.limit)
      .map((r) => ({ seq: r.seq, ts: r.ts, actor: r.actor, actorEmail: this.emailOf(r.actor, tenantId), action: r.action, target: r.target }));
  }

  async auditChainBrokenAt(tenantId: string): Promise<number | null> {
    return this.brokenChains.get(tenantId) ?? null;
  }

  async listExtensions(tenantId: string, limit: number): Promise<ExtensionRow[]> {
    const byId = new Map<string, ExtensionRow & { latest: number; deviceIds: Set<string> }>();
    for (const e of this.extensions) {
      if (e.tenantId !== tenantId) continue;
      const seen = e.seenAt.getTime();
      const cur = byId.get(e.extId);
      if (cur === undefined) {
        byId.set(e.extId, { ...e, devices: 1, lastSeenAt: e.seenAt, latest: seen, deviceIds: new Set([e.deviceId]) });
        continue;
      }
      cur.deviceIds.add(e.deviceId);
      cur.devices = cur.deviceIds.size;
      if (e.risk !== null && (cur.risk === null || e.risk > cur.risk)) cur.risk = e.risk;
      if (seen > cur.latest) Object.assign(cur, { name: e.name, version: e.version, installType: e.installType, permissions: e.permissions, latest: seen, lastSeenAt: e.seenAt });
    }
    const rank = (r: number | null) => (r === null ? -1 : r);
    return [...byId.values()]
      .sort((x, y) => rank(y.risk) - rank(x.risk) || y.devices - x.devices || x.extId.localeCompare(y.extId))
      .slice(0, limit)
      .map(({ extId, name, version, installType, risk, devices, permissions, lastSeenAt }) => ({ extId, name, version, installType, risk, devices, permissions, lastSeenAt }));
  }
}
