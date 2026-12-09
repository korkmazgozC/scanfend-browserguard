// Data access for the admin console. Like Store, routes depend on the interface only.
// Every tenant-scoped method takes the tenant id from the authenticated SESSION (never from the
// request) and runs inside withTenant, so RLS applies to every statement.
import {
  DataType,
  DEFAULT_POLICY,
  DrillScenario,
  DEVICE_ACTIVE_MS,
  DEVICE_STALE_MS,
  DeviceHealth,
  Event,
  EventType,
  PlanName,
  Policy,
  PolicySection,
  SEAT_WINDOW_MS,
  changedSections,
} from '@sbg/contracts';
import type { ComplianceRaw, PolicyChange } from '../compliance/model.js';
import type pg from 'pg';
import type { Role } from '../auth/rbac.js';
import type { CountRow, ReportRange, ReportRaw } from '../report/model.js';
import { createWithTenant, type TenantClient, type WithTenant } from './with-tenant.js';

export interface AdminIdentity {
  adminId: string;
  tenantId: string;
  role: Role;
  email: string;
}

export interface ConsoleSession extends AdminIdentity {
  mfa: boolean;
  /** MFA asserted by the IdP at login (amr / operator flag); unlike `mfa`, not raised by TOTP. */
  idpMfa: boolean;
  createdAt: Date;
  expiresAt: Date;
}

/** Console TOTP state of one admin (docs/adr/0007-konsol-totp-2fa.md). */
export interface TotpRecord {
  secretEnc: Buffer;
  confirmed: boolean;
  lastStep: number;
  recoveryLeft: number;
}

export interface NewConsoleSession {
  idHash: Buffer;
  tenantId: string;
  adminId: string;
  mfa: boolean;
  /** MFA from the IdP at login; carried into a switched session (ADR-0023). */
  idpMfa: boolean;
  expiresAt: Date;
}

/** ADR-0023: one admin row of the session's identity (same OIDC issuer + subject) in one tenant. */
export interface Membership {
  adminId: string;
  tenantId: string;
  tenantName: string;
  role: Role;
}

/**
 * ADR-0023: replace the session of `from` (revoked, `session.switch_out` audited in its tenant) by a
 * new session of `to` (`session.switch_in` audited in its tenant). The new session keeps the login
 * time and the absolute expiry of the old one; its MFA is the IdP MFA of the login only.
 */
export interface SessionSwitch {
  from: { tenantId: string; adminId: string; idHash: Buffer };
  to: { tenantId: string; adminId: string; idHash: Buffer };
  idpMfa: boolean;
  createdAt: Date;
  expiresAt: Date;
}

/** ADR-0023: event aggregates of one tenant for the customer overview (counts only). */
export interface TenantActivity {
  byType: Partial<Record<EventType, number>>;
  lastEventAt: Date | null;
}

/** Event types left out of the customer overview: drills (ADR-0013) and liveness noise. */
export const OVERVIEW_EXCLUDED_TYPES: ReadonlySet<EventType> = new Set<EventType>(['drill', 'heartbeat']);

export interface EventCursor {
  ts: string;
  id: string;
}

export interface EventQuery {
  limit: number;
  type?: string;
  before?: EventCursor;
}

/** One page of events and where the next page starts (null on the last page). */
export interface EventPage {
  rows: EventRow[];
  next: EventCursor | null;
}

export interface EventRow {
  event: Event;
  userEmail: string | null;
}

export interface DeviceRow {
  id: string;
  userEmail: string | null;
  browser: 'chrome' | 'edge' | 'other';
  browserVersion: string;
  extensionVersion: string;
  os: string;
  enrolledAt: Date;
  lastSeenAt: Date | null;
  health: DeviceHealth;
}

/**
 * Keyset position in the device list order (not revoked first, then longest without contact,
 * then id). `contact` is coalesce(last_seen_at, enrolled_at) as an ISO timestamp with the
 * database's microseconds, so two devices seen in the same millisecond are not skipped.
 */
export interface DeviceCursor {
  revoked: boolean;
  contact: string;
  id: string;
}

export interface DeviceQuery {
  health?: DeviceHealth;
  limit: number;
  after?: DeviceCursor;
}

/** One page of devices and where the next page starts (null on the last page). */
export interface DeviceList {
  devices: DeviceRow[];
  summary: Record<DeviceHealth, number>;
  next: DeviceCursor | null;
}


export interface AuditRow {
  seq: number;
  ts: Date;
  /** Raw actor: "admin:<id>", "operator", ... */
  actor: string;
  /** E-mail when the actor is a (still existing) admin of the tenant. */
  actorEmail: string | null;
  action: string;
  target: string;
}

export interface ExtensionRow {
  extId: string;
  name: string;
  version: string;
  installType: string;
  risk: number | null;
  devices: number;
  permissions: string[];
  lastSeenAt: Date;
}

/** ADR-0013: distinct devices per drill campaign and scenario (never which ones). */
export interface DrillResultRow {
  campaign: string;
  scenario: DrillScenario;
  firstSeen: Date;
  shown: number;
  failed: number;
  closed: number;
}

export interface PlanInfo {
  plan: { name: PlanName; seatLimit: number; startsAt: Date; endsAt: Date } | null;
  activeSeats: number;
  now: Date;
}

export interface StoredPolicy {
  version: number;
  body: unknown;
  updatedAt: Date;
  /** E-mail of the saving admin (resolved from `admin:<id>`), null if unknown/removed. */
  updatedBy: string | null;
}

export type PolicyUpdateResult =
  | { ok: true; version: number; changes: PolicySection[] }
  | { ok: false; currentVersion: number };

export interface PolicyHistoryEntry {
  version: number;
  ts: Date;
  actor: string | null;
  changes: PolicySection[];
}

/** audit_log.target for policy.update: "v<version>:<section,section>". */
export function policyAuditTarget(version: number, changes: readonly PolicySection[]): string {
  return `v${version}:${changes.join(',')}`;
}

/** Inverse of policyAuditTarget; also accepts pre-S4-01 targets ("v<n>"). Unknown sections are dropped. */
export function parsePolicyAuditTarget(target: string): { version: number; changes: PolicySection[] } | null {
  if (target.length > 200 || !target.startsWith('v')) return null;
  const sep = target.indexOf(':');
  const num = target.slice(1, sep === -1 ? undefined : sep);
  if (!/^\d{1,9}$/.test(num)) return null;
  const rest = sep === -1 ? '' : target.slice(sep + 1);
  const changes = rest.split(',').filter((c): c is PolicySection => PolicySection.safeParse(c).success);
  return { version: Number(num), changes };
}

/**
 * The next stored policy: version assigned by the server; phishing.blocklistVersion is
 * server-managed and always carried over from the previous version.
 */
export function nextPolicy(prev: Policy, input: Policy, version: number): Policy {
  return { ...input, version, phishing: { ...input.phishing, blocklistVersion: prev.phishing.blocklistVersion } };
}

export interface ConsoleStore {
  /** Pre-tenant (SECURITY DEFINER admin_login_lookup): bound identity, or claims a pending invite. */
  adminLogin(issuer: string, sub: string, email: string | null): Promise<AdminIdentity | null>;
  createSession(session: NewConsoleSession): Promise<void>;
  /** Pre-tenant (SECURITY DEFINER console_session_lookup): live session with the CURRENT role. */
  findSession(idHash: Buffer): Promise<ConsoleSession | null>;
  revokeSession(tenantId: string, idHash: Buffer): Promise<void>;
  /** Pre-tenant (SECURITY DEFINER console_memberships): memberships of a LIVE session's identity. */
  memberships(idHash: Buffer): Promise<Membership[]>;
  /** False (nothing changed) when the old session is no longer live. */
  switchSession(sw: SessionSwitch): Promise<boolean>;
  /** Event counts by type over the last `days` days and the newest event (drill/heartbeat excluded). */
  tenantActivity(tenantId: string, days: number): Promise<TenantActivity>;
  listEvents(tenantId: string, query: EventQuery): Promise<EventPage>;
  /**
   * Devices with health (see deviceHealth in @sbg/contracts), worst first and, within a health,
   * longest without contact first, one page at a time. The summary counts ALL devices of the tenant.
   */
  listDevices(tenantId: string, query: DeviceQuery): Promise<DeviceList>;
  getPolicy(tenantId: string): Promise<StoredPolicy | null>;
  /**
   * Optimistic concurrency on version; writes the audit log (with the changed sections) in the
   * same transaction, and the new version to policy_history. A save without changes creates no
   * version (changes = []).
   */
  updatePolicy(tenantId: string, expectedVersion: number, policy: Policy, actor: string): Promise<PolicyUpdateResult>;
  policyHistory(tenantId: string, limit: number): Promise<PolicyHistoryEntry[]>;
  /** Audit log entries, newest first (chain_seq DESC), optionally before a chain_seq. */
  listAudit(tenantId: string, query: { limit: number; beforeSeq?: number }): Promise<AuditRow[]>;
  /** Verifies the tenant's whole hash chain: null when intact, else the first bad chain_seq. */
  auditChainBrokenAt(tenantId: string): Promise<number | null>;
  /** One row per extension id over all devices of the tenant: highest risk first (unscored last), then most devices. */
  listExtensions(tenantId: string, limit: number): Promise<ExtensionRow[]>;
  /** Aggregates for the Shadow AI report over Istanbul calendar days [from, to]. */
  reportData(tenantId: string, range: ReportRange): Promise<ReportRaw>;
  /** Inputs of the KVKK evidence pack (ADR-0012) over Istanbul calendar days [from, to]. */
  complianceData(tenantId: string, range: ReportRange): Promise<ComplianceRaw>;
  /** ADR-0013: drill campaigns of the last 90 days, newest first. */
  drillResults(tenantId: string): Promise<DrillResultRow[]>;
  /** ADR-0014: the tenant's plan (null = unlimited), active seats and the database clock. */
  planInfo(tenantId: string): Promise<PlanInfo>;
  /**
   * ADR-0014: revokes a device of the tenant and writes `device.revoke` to the audit log in the
   * same transaction. False if no such non-revoked device exists in this tenant.
   */
  revokeDevice(tenantId: string, deviceId: string, actor: string): Promise<boolean>;
  getTotp(tenantId: string, adminId: string): Promise<TotpRecord | null>;
  /** Stores a pending (unconfirmed) secret, replacing an earlier pending one; false if a confirmed one exists. */
  startTotp(tenantId: string, adminId: string, secretEnc: Buffer): Promise<boolean>;
  /**
   * Confirms the pending secret at `step`, replaces the recovery codes and upgrades the session
   * to MFA, in one transaction. False if there is no pending secret.
   */
  confirmTotp(tenantId: string, adminId: string, step: number, recoveryHashes: readonly Buffer[], sessionHash: Buffer): Promise<boolean>;
  /** Records `step` as used (only if newer than the last one) and upgrades the session; false on replay. */
  stepUpTotp(tenantId: string, adminId: string, step: number, sessionHash: Buffer): Promise<boolean>;
  /** Burns an unused recovery code and upgrades the session; false if unknown or already used. */
  stepUpRecovery(tenantId: string, adminId: string, codeHash: Buffer, sessionHash: Buffer): Promise<boolean>;
  /** Removes the TOTP secret and recovery codes of the admin. */
  resetTotp(tenantId: string, adminId: string): Promise<void>;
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
        'INSERT INTO console_sessions (id_hash, tenant_id, admin_id, mfa, idp_mfa, expires_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [s.idHash, s.tenantId, s.adminId, s.mfa, s.idpMfa, s.expiresAt],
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
      idp_mfa: boolean;
      created_at: Date;
      expires_at: Date;
    }>('SELECT tenant_id, admin_id, role, email, mfa, idp_mfa, created_at, expires_at FROM console_session_lookup($1)', [idHash]);
    const row = res.rows[0];
    if (row === undefined) return null;
    return {
      tenantId: row.tenant_id,
      adminId: row.admin_id,
      role: row.role,
      email: row.email,
      mfa: row.mfa,
      idpMfa: row.idp_mfa,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    };
  }

  async revokeSession(tenantId: string, idHash: Buffer): Promise<void> {
    await this.withTenant(tenantId, (c) =>
      c.query('UPDATE console_sessions SET revoked_at = now() WHERE id_hash = $1 AND revoked_at IS NULL', [idHash]),
    );
  }

  async memberships(idHash: Buffer): Promise<Membership[]> {
    const res = await this.pool.query<{ admin_id: string; tenant_id: string; tenant_name: string; role: Role }>(
      'SELECT admin_id, tenant_id, tenant_name, role FROM console_memberships($1)',
      [idHash],
    );
    return res.rows.map((r) => ({ adminId: r.admin_id, tenantId: r.tenant_id, tenantName: r.tenant_name, role: r.role }));
  }

  async switchSession(sw: SessionSwitch): Promise<boolean> {
    // Two tenant transactions, each under its own RLS context. The old session is revoked FIRST:
    // if the second step fails the person is signed out (fail closed), never signed in twice.
    const revoked = await this.withTenant(sw.from.tenantId, async (c) => {
      const res = await c.query(
        `UPDATE console_sessions SET revoked_at = now()
         WHERE id_hash = $1 AND admin_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
        [sw.from.idHash, sw.from.adminId],
      );
      if (res.rowCount !== 1) return false;
      // No target: the source tenant must not learn which other tenants the person manages.
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'session.switch_out', '')", [
        sw.from.tenantId,
        `admin:${sw.from.adminId}`,
      ]);
      return true;
    });
    if (!revoked) return false;
    await this.withTenant(sw.to.tenantId, async (c) => {
      await c.query(
        `INSERT INTO console_sessions (id_hash, tenant_id, admin_id, mfa, idp_mfa, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $4, $5, $6)`,
        [sw.to.idHash, sw.to.tenantId, sw.to.adminId, sw.idpMfa, sw.createdAt, sw.expiresAt],
      );
      await c.query('UPDATE admins SET last_login_at = now() WHERE id = $1', [sw.to.adminId]);
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'session.switch_in', $3)", [
        sw.to.tenantId,
        `admin:${sw.to.adminId}`,
        sw.idpMfa ? 'mfa:idp' : '',
      ]);
    });
    return true;
  }

  async tenantActivity(tenantId: string, days: number): Promise<TenantActivity> {
    const types = EventType.options.filter((t) => !OVERVIEW_EXCLUDED_TYPES.has(t));
    return this.withTenant(tenantId, async (c) => {
      const counts = await c.query<{ type: string; n: number }>(
        `SELECT e.type, count(*)::int AS n FROM events e
         WHERE e.tenant_id = $1 AND e.type = ANY($2::text[]) AND e.ts > now() - make_interval(days => $3)
         GROUP BY e.type`,
        [tenantId, types, days],
      );
      // One index lookup per type on events_tenant_type_ts_idx instead of scanning heartbeats.
      const last = await c.query<{ last: Date | null }>(
        `SELECT max(x.last) AS last
         FROM unnest($2::text[]) AS t(type)
         CROSS JOIN LATERAL (SELECT max(e.ts) AS last FROM events e WHERE e.tenant_id = $1 AND e.type = t.type) x`,
        [tenantId, types],
      );
      const byType: Partial<Record<EventType, number>> = {};
      for (const r of counts.rows) {
        const t = EventType.safeParse(r.type);
        if (t.success) byType[t.data] = r.n;
      }
      return { byType, lastEventAt: last.rows[0]?.last ?? null };
    });
  }

  async listEvents(tenantId: string, q: EventQuery): Promise<EventPage> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ payload: unknown; user_email: string | null; id: string; ts: Date }>(
        `SELECT e.payload, d.user_email, e.id, e.ts
         FROM events e
         LEFT JOIN devices d ON d.id = e.device_id
         WHERE ($1::text IS NULL OR e.type = $1)
           AND e.type <> 'drill' -- ADR-0013: who fell for a drill is never listed
           AND ($2::timestamptz IS NULL OR (e.ts, e.id) < ($2::timestamptz, $3::uuid))
           AND e.ts > now() - interval '90 days'
         ORDER BY e.ts DESC, e.id DESC
         LIMIT $4`,
        [q.type ?? null, q.before?.ts ?? null, q.before?.id ?? null, q.limit + 1],
      );
      const rows: EventRow[] = [];
      const page = res.rows.slice(0, q.limit);
      for (const r of page) {
        // Stored payloads were validated on ingest; re-parse so the console never renders
        // anything outside the Event contract.
        const parsed = Event.safeParse(r.payload);
        if (parsed.success) rows.push({ event: parsed.data, userEmail: r.user_email });
      }
      // The cursor comes from the stored row, not from what parsed: a row an older contract wrote
      // is left out of the page but must not end the listing early.
      const last = page[page.length - 1];
      return { rows, next: res.rows.length > q.limit && last !== undefined ? { ts: last.ts.toISOString(), id: last.id } : null };
    });
  }

  async listDevices(tenantId: string, q: DeviceQuery): Promise<DeviceList> {
    // Same thresholds as deviceHealth(); the database clock decides "now".
    const healthSql = `CASE WHEN revoked_at IS NOT NULL THEN 'revoked'
        WHEN coalesce(last_seen_at, enrolled_at) > now() - make_interval(secs => $2) THEN 'active'
        WHEN coalesce(last_seen_at, enrolled_at) > now() - make_interval(secs => $3) THEN 'quiet'
        ELSE 'stale' END`;
    const params = [tenantId, DEVICE_ACTIVE_MS / 1000, DEVICE_STALE_MS / 1000];
    return this.withTenant(tenantId, async (c) => {
      const rows = await c.query<{
        id: string;
        user_email: string | null;
        browser: DeviceRow['browser'];
        browser_version: string;
        extension_version: string;
        os: string;
        enrolled_at: Date;
        last_seen_at: Date | null;
        health: string;
        revoked: boolean;
        contact_text: string;
      }>(
        // (revoked, contact, id) is the old "worst health first" order: among devices that are not
        // revoked, health is a function of the contact time (stale = oldest). Unlike the health
        // itself it does not change while someone pages through the list.
        `SELECT d.*, to_char(d.contact AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS contact_text FROM (
           SELECT id, user_email, browser, browser_version, extension_version, os, enrolled_at, last_seen_at,
                  revoked_at IS NOT NULL AS revoked, coalesce(last_seen_at, enrolled_at) AS contact,
                  ${healthSql} AS health
           FROM devices WHERE tenant_id = $1
         ) d
         WHERE ($4::text IS NULL OR d.health = $4)
           AND ($5::boolean IS NULL OR (d.revoked, d.contact, d.id) > ($5::boolean, $6::timestamptz, $7::uuid))
         ORDER BY d.revoked, d.contact, d.id
         LIMIT $8`,
        [...params, q.health ?? null, q.after?.revoked ?? null, q.after?.contact ?? null, q.after?.id ?? null, q.limit + 1],
      );
      const page = rows.rows.slice(0, q.limit);
      const last = page[page.length - 1];
      const counts = await c.query<{ health: string; n: string }>(
        `SELECT ${healthSql} AS health, count(*)::text AS n FROM devices WHERE tenant_id = $1 GROUP BY 1`,
        params,
      );
      const summary: Record<DeviceHealth, number> = { stale: 0, quiet: 0, active: 0, revoked: 0 };
      for (const r of counts.rows) summary[DeviceHealth.parse(r.health)] = Number(r.n);
      return {
        summary,
        next: rows.rows.length > q.limit && last !== undefined ? { revoked: last.revoked, contact: last.contact_text, id: last.id } : null,
        devices: page.map((r) => ({
          id: r.id,
          userEmail: r.user_email,
          browser: r.browser,
          browserVersion: r.browser_version,
          extensionVersion: r.extension_version,
          os: r.os,
          enrolledAt: r.enrolled_at,
          lastSeenAt: r.last_seen_at,
          health: DeviceHealth.parse(r.health),
        })),
      };
    });
  }

  async getPolicy(tenantId: string): Promise<StoredPolicy | null> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ version: number; body: unknown; updated_at: Date; email: string | null }>(
        `SELECT p.version, p.body, p.updated_at, a.email
         FROM policies p LEFT JOIN admin_emails a ON p.updated_by = 'admin:' || a.id::text
         WHERE p.tenant_id = $1`,
        [tenantId],
      );
      const row = res.rows[0];
      return row === undefined ? null : { version: row.version, body: row.body, updatedAt: row.updated_at, updatedBy: row.email };
    });
  }

  async updatePolicy(tenantId: string, expectedVersion: number, policy: Policy, actor: string): Promise<PolicyUpdateResult> {
    return this.withTenant(tenantId, async (c) => {
      const cur = await c.query<{ version: number; body: unknown }>('SELECT version, body FROM policies WHERE tenant_id = $1 FOR UPDATE', [
        tenantId,
      ]);
      const currentVersion = cur.rows[0]?.version ?? 0;
      if (currentVersion !== expectedVersion) return { ok: false, currentVersion };
      const stored = Policy.safeParse(cur.rows[0]?.body);
      const prev = stored.success ? stored.data : DEFAULT_POLICY;
      const version = currentVersion + 1;
      const next = nextPolicy(prev, policy, version);
      const changes = changedSections(prev, next);
      if (changes.length === 0) return { ok: true, version: currentVersion, changes };
      const body = JSON.stringify(next);
      // FOR UPDATE locks nothing while the tenant has no policy row yet: two first saves both read
      // version 0. The second one waits here on the key and then finds the version moved on.
      const saved = await c.query(
        `INSERT INTO policies (tenant_id, version, body, updated_by, updated_at) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (tenant_id) DO UPDATE SET version = EXCLUDED.version, body = EXCLUDED.body,
           updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
         WHERE policies.version = $5
         RETURNING version`,
        [tenantId, version, body, actor, expectedVersion],
      );
      if (saved.rows.length === 0) {
        const now = await c.query<{ version: number }>('SELECT version FROM policies WHERE tenant_id = $1', [tenantId]);
        return { ok: false, currentVersion: now.rows[0]?.version ?? 0 };
      }
      // Same transaction, same timestamp as policies.updated_at: the evidence pack reads the
      // version that was in force at the end of a past period from here (migration 0013).
      await c.query('INSERT INTO policy_history (tenant_id, version, policy, changed_at, actor) VALUES ($1, $2, $3, now(), $4)', [
        tenantId,
        version,
        body,
        actor,
      ]);
      await c.query('INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, $3, $4)', [
        tenantId,
        actor,
        'policy.update',
        policyAuditTarget(version, changes),
      ]);
      return { ok: true, version, changes };
    });
  }

  async policyHistory(tenantId: string, limit: number): Promise<PolicyHistoryEntry[]> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ target: string; ts: Date; email: string | null }>(
        `SELECT l.target, l.ts, a.email
         FROM audit_log l LEFT JOIN admin_emails a ON l.actor = 'admin:' || a.id::text
         WHERE l.action = 'policy.update'
         ORDER BY l.chain_seq DESC
         LIMIT $1`,
        [limit],
      );
      const out: PolicyHistoryEntry[] = [];
      for (const r of res.rows) {
        const t = parsePolicyAuditTarget(r.target);
        if (t !== null) out.push({ version: t.version, ts: r.ts, actor: r.email, changes: t.changes });
      }
      return out;
    });
  }

  async listAudit(tenantId: string, q: { limit: number; beforeSeq?: number }): Promise<AuditRow[]> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ seq: string; ts: Date; actor: string; action: string; target: string; email: string | null }>(
        `SELECT l.chain_seq AS seq, l.ts, l.actor, l.action, l.target, a.email
         FROM audit_log l LEFT JOIN admin_emails a ON a.tenant_id = l.tenant_id AND l.actor = 'admin:' || a.id::text
         WHERE l.tenant_id = $1 AND ($3::bigint IS NULL OR l.chain_seq < $3)
         ORDER BY l.chain_seq DESC
         LIMIT $2`,
        [tenantId, q.limit, q.beforeSeq ?? null],
      );
      return res.rows.map((r) => ({ seq: Number(r.seq), ts: r.ts, actor: r.actor, actorEmail: r.email, action: r.action, target: r.target }));
    });
  }

  async auditChainBrokenAt(tenantId: string): Promise<number | null> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ bad: string | null }>('SELECT audit_log_verify() AS bad');
      const bad = res.rows[0]?.bad ?? null;
      return bad === null ? null : Number(bad);
    });
  }

  async listExtensions(tenantId: string, limit: number): Promise<ExtensionRow[]> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{
        ext_id: string;
        name: string;
        version: string;
        install_type: string;
        risk: number | null;
        devices: number;
        permissions: unknown;
        last_seen: Date;
      }>(
        `SELECT ext_id,
                (array_agg(name ORDER BY seen_at DESC))[1] AS name,
                (array_agg(version ORDER BY seen_at DESC))[1] AS version,
                (array_agg(install_type ORDER BY seen_at DESC))[1] AS install_type,
                max(risk_score)::int AS risk,
                count(DISTINCT device_id)::int AS devices,
                (array_agg(permissions ORDER BY seen_at DESC))[1] AS permissions,
                max(seen_at) AS last_seen
         FROM extensions x
         WHERE x.tenant_id = $1 AND EXISTS (SELECT 1 FROM devices d WHERE d.id = x.device_id AND d.revoked_at IS NULL)
         GROUP BY ext_id
         ORDER BY risk DESC NULLS LAST, devices DESC, ext_id
         LIMIT $2`,
        [tenantId, limit],
      );
      return res.rows.map((r) => ({
        extId: r.ext_id,
        name: r.name,
        version: r.version,
        installType: r.install_type,
        risk: r.risk,
        devices: r.devices,
        permissions: Array.isArray(r.permissions) ? r.permissions.filter((x): x is string => typeof x === 'string') : [],
        lastSeenAt: r.last_seen,
      }));
    });
  }

  async reportData(tenantId: string, range: ReportRange): Promise<ReportRaw> {
    // [$2, $3] are inclusive Europe/Istanbul days; events are filtered on [start, end).
    const span = `e.ts >= ($2::date)::timestamp AT TIME ZONE 'Europe/Istanbul'
                  AND e.ts < ($3::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul'`;
    const p = [tenantId, range.from, range.to];
    return this.withTenant(tenantId, async (c) => {
      const tenant = await c.query<{ name: string }>('SELECT name FROM tenants WHERE id = $1', [tenantId]);
      const policy = await c.query<{ body: unknown }>('SELECT body FROM policies WHERE tenant_id = $1', [tenantId]);
      const cover = await c.query<{ devices: number; users: number }>(
        `SELECT count(DISTINCT e.device_id)::int AS devices, count(DISTINCT nullif(lower(d.user_email), ''))::int AS users
         FROM events e LEFT JOIN devices d ON d.id = e.device_id
         WHERE e.tenant_id = $1 AND ${span}`,
        p,
      );
      const usage = await c.query<{ tool: string; users: number; visits: number }>(
        `SELECT ai_tool AS tool, count(DISTINCT nullif(lower(user_email), ''))::int AS users, sum(visits)::int AS visits
         FROM ai_usage_daily WHERE tenant_id = $1 AND day BETWEEN $2::date AND $3::date
         GROUP BY ai_tool`,
        p,
      );
      const dlp = await c.query<{ tool: string; type: string; count: number }>(
        `SELECT coalesce(e.payload->>'aiTool', e.payload->>'domain', '') AS tool, x.key AS type, sum(x.value::int)::int AS count
         FROM events e CROSS JOIN LATERAL jsonb_each_text(coalesce(e.payload->'counts', '{}'::jsonb)) AS x
         WHERE e.tenant_id = $1 AND e.type = 'dlp' AND ${span}
         GROUP BY 1, 2`,
        p,
      );
      const actions = await c.query<{ key: string; count: number }>(
        `SELECT coalesce(e.payload->>'action', '') AS key, count(*)::int AS count
         FROM events e WHERE e.tenant_id = $1 AND e.type = 'dlp' AND ${span}
         GROUP BY 1 ORDER BY 2 DESC, 1`,
        p,
      );
      const ext = await c.query<{ ext_id: string; name: string; risk: number; devices: number; permissions: unknown }>(
        `SELECT ext_id, max(name) AS name, max(risk_score)::int AS risk, count(DISTINCT device_id)::int AS devices,
                (array_agg(permissions ORDER BY seen_at DESC))[1] AS permissions
         FROM extensions x
         WHERE x.tenant_id = $1 AND x.risk_score > 0
           AND EXISTS (SELECT 1 FROM devices d WHERE d.id = x.device_id AND d.revoked_at IS NULL)
         GROUP BY ext_id ORDER BY risk DESC, devices DESC, ext_id LIMIT 500`,
        [tenantId],
      );
      const byDomain = async (type: string) => {
        const res = await c.query<{ key: string; count: number; total: number }>(
          `SELECT coalesce(e.payload->>'domain', '') AS key, count(*)::int AS count, (sum(count(*)) OVER ())::int AS total
           FROM events e WHERE e.tenant_id = $1 AND e.type = $4 AND ${span}
           GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5`,
          [...p, type],
        );
        return {
          total: res.rows[0]?.total ?? 0,
          domains: res.rows.map((r): CountRow => ({ key: r.key === '' ? '—' : r.key, count: r.count })),
        };
      };
      const dlpRows: ReportRaw['dlp'] = [];
      for (const r of dlp.rows) {
        const type = DataType.safeParse(r.type);
        if (type.success) dlpRows.push({ tool: r.tool, type: type.data, count: r.count });
      }
      return {
        tenantName: tenant.rows[0]?.name ?? '',
        policy: policy.rows[0]?.body ?? null,
        devices: cover.rows[0]?.devices ?? 0,
        users: cover.rows[0]?.users ?? 0,
        aiUsage: usage.rows,
        dlp: dlpRows,
        dlpActions: actions.rows,
        extensions: ext.rows.map((r) => ({
          extId: r.ext_id,
          name: r.name,
          risk: r.risk,
          devices: r.devices,
          permissions: Array.isArray(r.permissions) ? r.permissions.filter((x): x is string => typeof x === 'string') : [],
        })),
        clickfix: await byDomain('clickfix'),
        passwordReuse: await byDomain('password_reuse'),
      };
    });
  }

  async complianceData(tenantId: string, range: ReportRange): Promise<ComplianceRaw> {
    const span = (col: string) => `${col} >= ($2::date)::timestamp AT TIME ZONE 'Europe/Istanbul'
                  AND ${col} < ($3::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul'`;
    const p = [tenantId, range.from, range.to];
    const devices = (await this.listDevices(tenantId, { limit: 1 })).summary;
    return this.withTenant(tenantId, async (c) => {
      const tenant = await c.query<{ name: string }>('SELECT name FROM tenants WHERE id = $1', [tenantId]);
      const policy = await c.query<{ body: unknown }>('SELECT body FROM policies WHERE tenant_id = $1', [tenantId]);
      const reporting = await c.query<{ n: number }>(
        `SELECT count(DISTINCT e.device_id)::int AS n FROM events e WHERE e.tenant_id = $1 AND ${span('e.ts')}`,
        p,
      );
      const changes = await c.query<{ target: string; ts: Date; email: string | null }>(
        `SELECT l.target, l.ts, a.email
         FROM audit_log l LEFT JOIN admin_emails a ON a.tenant_id = l.tenant_id AND l.actor = 'admin:' || a.id::text
         WHERE l.tenant_id = $1 AND l.action = 'policy.update' AND ${span('l.ts')}
         ORDER BY l.chain_seq ASC
         LIMIT 500`,
        p,
      );
      // The version in force at the end of the period. Saves made before migration 0013 have no
      // history row: then the current policy is printed and, when it changed after the period,
      // the pack says so.
      const inForce = await c.query<{ policy: unknown }>(
        `SELECT h.policy FROM policy_history h
         WHERE h.tenant_id = $1 AND h.changed_at < ($2::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul'
         ORDER BY h.changed_at DESC, h.version DESC
         LIMIT 1`,
        [tenantId, range.to],
      );
      const later = await c.query(
        `SELECT 1 FROM audit_log l
         WHERE l.tenant_id = $1 AND l.action = 'policy.update' AND l.ts >= ($2::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul' LIMIT 1`,
        [tenantId, range.to],
      );
      const chain = await c.query<{ bad: string | null }>('SELECT audit_log_verify() AS bad');
      const events = await c.query<{ type: string; action: string; messaging: boolean; count: number }>(
        `SELECT e.type, coalesce(e.payload->>'action', '') AS action,
                (e.type = 'dlp' AND e.payload->>'aiTool' IS NULL) AS messaging, count(*)::int AS count
         FROM events e
         WHERE e.tenant_id = $1 AND ${span('e.ts')}
           AND e.type IN ('dlp', 'phishing_warn', 'phishing_block', 'clickfix', 'password_reuse', 'bec_warn')
         GROUP BY 1, 2, 3`,
        p,
      );
      const dlp = await c.query<{ type: string; action: string; count: number }>(
        `SELECT x.key AS type, coalesce(e.payload->>'action', '') AS action, sum(x.value::int)::int AS count
         FROM events e CROSS JOIN LATERAL jsonb_each_text(coalesce(e.payload->'counts', '{}'::jsonb)) AS x
         WHERE e.tenant_id = $1 AND e.type = 'dlp' AND ${span('e.ts')}
         GROUP BY 1, 2`,
        p,
      );
      const policyChanges: PolicyChange[] = [];
      for (const r of changes.rows) {
        const t = parsePolicyAuditTarget(r.target);
        if (t !== null) policyChanges.push({ version: t.version, ts: r.ts, actor: r.email, changes: t.changes });
      }
      const dlpRows: ComplianceRaw['dlp'] = [];
      for (const r of dlp.rows) {
        const type = DataType.safeParse(r.type);
        if (type.success) dlpRows.push({ type: type.data, action: r.action, count: r.count });
      }
      const bad = chain.rows[0]?.bad ?? null;
      return {
        tenantName: tenant.rows[0]?.name ?? '',
        policy: inForce.rows[0]?.policy ?? policy.rows[0]?.body ?? null,
        devices,
        reportingDevices: reporting.rows[0]?.n ?? 0,
        policyChanges,
        policyChangedAfter: inForce.rows.length === 0 && later.rows.length > 0,
        chainBrokenAt: bad === null ? null : Number(bad),
        events: events.rows,
        dlp: dlpRows,
      };
    });
  }

  async drillResults(tenantId: string): Promise<DrillResultRow[]> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ campaign: string; scenario: string; first_seen: Date; shown: number; failed: number; closed: number }>(
        `SELECT e.payload->'drill'->>'campaign' AS campaign, e.payload->'drill'->>'scenario' AS scenario,
                min(e.ts) AS first_seen,
                count(DISTINCT e.device_id) FILTER (WHERE e.payload->'drill'->>'outcome' = 'shown')::int AS shown,
                count(DISTINCT e.device_id) FILTER (WHERE e.payload->'drill'->>'outcome' = 'failed')::int AS failed,
                count(DISTINCT e.device_id) FILTER (WHERE e.payload->'drill'->>'outcome' = 'closed')::int AS closed
         FROM events e
         WHERE e.tenant_id = $1 AND e.type = 'drill' AND e.ts > now() - interval '90 days'
         GROUP BY 1, 2
         ORDER BY min(e.ts) DESC
         LIMIT 200`,
        [tenantId],
      );
      const rows: DrillResultRow[] = [];
      for (const r of res.rows) {
        const scenario = DrillScenario.safeParse(r.scenario);
        if (!scenario.success || r.campaign === null) continue;
        rows.push({ campaign: r.campaign, scenario: scenario.data, firstSeen: r.first_seen, shown: r.shown, failed: r.failed, closed: r.closed });
      }
      return rows;
    });
  }

  async planInfo(tenantId: string): Promise<PlanInfo> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ plan: string | null; seat_limit: number | null; starts_at: Date | null; ends_at: Date | null; seats: number; now: Date }>(
        `SELECT p.plan, p.seat_limit, p.starts_at, p.ends_at, now() AS now, tenant_active_seats($1, $2) AS seats
         FROM (SELECT 1) one LEFT JOIN tenant_plans p ON p.tenant_id = $1`,
        [tenantId, SEAT_WINDOW_MS / 1000],
      );
      const r = res.rows[0];
      if (r === undefined) throw new Error('planInfo: no row');
      const name = PlanName.safeParse(r.plan);
      const plan =
        name.success && r.seat_limit !== null && r.starts_at !== null && r.ends_at !== null
          ? { name: name.data, seatLimit: r.seat_limit, startsAt: r.starts_at, endsAt: r.ends_at }
          : null;
      return { plan, activeSeats: r.seats, now: r.now };
    });
  }

  async revokeDevice(tenantId: string, deviceId: string, actor: string): Promise<boolean> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query('UPDATE devices SET revoked_at = now() WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL', [tenantId, deviceId]);
      if (res.rowCount !== 1) return false;
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'device.revoke', $3)", [tenantId, actor, deviceId]);
      return true;
    });
  }

  async getTotp(tenantId: string, adminId: string): Promise<TotpRecord | null> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ secret_enc: Buffer; confirmed: boolean; last_step: string; recovery_left: number }>(
        `SELECT t.secret_enc, t.confirmed_at IS NOT NULL AS confirmed, t.last_step,
                (SELECT count(*)::int FROM admin_recovery_codes r WHERE r.admin_id = t.admin_id AND r.used_at IS NULL) AS recovery_left
         FROM admin_totp t WHERE t.admin_id = $1`,
        [adminId],
      );
      const row = res.rows[0];
      return row === undefined
        ? null
        : { secretEnc: row.secret_enc, confirmed: row.confirmed, lastStep: Number(row.last_step), recoveryLeft: row.recovery_left };
    });
  }

  async startTotp(tenantId: string, adminId: string, secretEnc: Buffer): Promise<boolean> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query(
        `INSERT INTO admin_totp (admin_id, tenant_id, secret_enc) VALUES ($1, $2, $3)
         ON CONFLICT (admin_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, last_step = 0, created_at = now()
         WHERE admin_totp.confirmed_at IS NULL`,
        [adminId, tenantId, secretEnc],
      );
      return res.rowCount === 1;
    });
  }

  async confirmTotp(tenantId: string, adminId: string, step: number, recoveryHashes: readonly Buffer[], sessionHash: Buffer): Promise<boolean> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query(
        'UPDATE admin_totp SET confirmed_at = now(), last_step = $2 WHERE admin_id = $1 AND confirmed_at IS NULL',
        [adminId, step],
      );
      if (res.rowCount !== 1) return false;
      await c.query('DELETE FROM admin_recovery_codes WHERE admin_id = $1', [adminId]);
      await c.query(
        'INSERT INTO admin_recovery_codes (admin_id, tenant_id, code_hash) SELECT $1, $2, unnest($3::bytea[])',
        [adminId, tenantId, recoveryHashes],
      );
      await this.upgradeSession(c, adminId, sessionHash);
      return true;
    });
  }

  async stepUpTotp(tenantId: string, adminId: string, step: number, sessionHash: Buffer): Promise<boolean> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query(
        'UPDATE admin_totp SET last_step = $2 WHERE admin_id = $1 AND confirmed_at IS NOT NULL AND last_step < $2',
        [adminId, step],
      );
      if (res.rowCount !== 1) return false;
      await this.upgradeSession(c, adminId, sessionHash);
      return true;
    });
  }

  async stepUpRecovery(tenantId: string, adminId: string, codeHash: Buffer, sessionHash: Buffer): Promise<boolean> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query(
        `UPDATE admin_recovery_codes SET used_at = now()
         WHERE admin_id = $1 AND code_hash = $2 AND used_at IS NULL
           AND EXISTS (SELECT 1 FROM admin_totp t WHERE t.admin_id = $1 AND t.confirmed_at IS NOT NULL)`,
        [adminId, codeHash],
      );
      if (res.rowCount !== 1) return false;
      await this.upgradeSession(c, adminId, sessionHash);
      return true;
    });
  }

  async resetTotp(tenantId: string, adminId: string): Promise<void> {
    await this.withTenant(tenantId, async (c) => {
      await c.query('DELETE FROM admin_recovery_codes WHERE admin_id = $1', [adminId]);
      await c.query('DELETE FROM admin_totp WHERE admin_id = $1', [adminId]);
    });
  }

  private async upgradeSession(c: TenantClient, adminId: string, sessionHash: Buffer): Promise<void> {
    await c.query(
      'UPDATE console_sessions SET mfa = true WHERE id_hash = $1 AND admin_id = $2 AND revoked_at IS NULL AND expires_at > now()',
      [sessionHash, adminId],
    );
  }

  async audit(tenantId: string, actor: string, action: string, target: string): Promise<void> {
    await this.withTenant(tenantId, (c) =>
      c.query('INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, $3, $4)', [tenantId, actor, action, target]),
    );
  }
}
