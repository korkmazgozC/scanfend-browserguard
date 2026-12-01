// In-memory ManageStore for unit tests. Shares admins, sessions, TOTP and the audit log with a
// FakeConsoleStore and mirrors PgManageStore: tenant-keyed methods only see rows of that tenant.
import { randomUUID } from 'node:crypto';
import type { Role } from '../../src/auth/rbac.js';
import {
  adminAuditTarget,
  roleChangeAuditTarget,
  type AdminChangeResult,
  type AdminInvite,
  type AdminRow,
  type EnrollmentTokenRow,
  type InviteResult,
  type ManageStore,
  type TokenRevokeResult,
} from '../../src/db/manage-store.js';
import type { FakeAdmin, FakeConsoleStore } from './fake-console-store.js';

export interface FakeToken {
  tokenId: string;
  tenantId: string;
  hash: Buffer;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export class FakeManageStore implements ManageStore {
  readonly tokens: FakeToken[] = [];
  /** token id -> devices enrolled with it. */
  readonly tokenDevices = new Map<string, number>();
  readonly lastLogin = new Map<string, Date>();
  readonly createdAt = new Map<string, Date>();

  constructor(private readonly cs: FakeConsoleStore) {}

  private row(a: FakeAdmin): AdminRow {
    return {
      adminId: a.adminId,
      email: a.email,
      issuer: a.issuer,
      role: a.role,
      bound: a.sub !== null,
      totp: this.cs.totp.get(a.adminId)?.confirmed === true,
      lastLoginAt: this.lastLogin.get(a.adminId) ?? null,
      createdAt: this.createdAt.get(a.adminId) ?? new Date(this.cs.now()),
    };
  }

  async listAdmins(tenantId: string, limit: number): Promise<AdminRow[]> {
    return this.cs.admins
      .filter((a) => a.tenantId === tenantId)
      .sort((x, y) => x.email.toLowerCase().localeCompare(y.email.toLowerCase()))
      .slice(0, limit)
      .map((a) => this.row(a));
  }

  async inviteAdmin(tenantId: string, invite: AdminInvite, actor: string): Promise<InviteResult> {
    const dup = this.cs.admins.some((a) => a.tenantId === tenantId && a.issuer === invite.issuer && a.email.toLowerCase() === invite.email.toLowerCase());
    if (dup) return { ok: false, reason: 'duplicate' };
    const a = this.cs.invite(tenantId, invite.issuer, invite.email, invite.role);
    this.createdAt.set(a.adminId, new Date(this.cs.now()));
    await this.cs.audit(tenantId, actor, 'admin.invite', adminAuditTarget(a.adminId, a.role));
    return { ok: true, admin: this.row(a) };
  }

  private check(tenantId: string, actorAdminId: string, targetAdminId: string): { ok: true; target: FakeAdmin; owners: number } | { ok: false; reason: 'not_found' | 'self' | 'not_owner' } {
    if (actorAdminId === targetAdminId) return { ok: false, reason: 'self' };
    const owners = this.cs.admins.filter((a) => a.tenantId === tenantId && a.role === 'owner');
    if (!owners.some((a) => a.adminId === actorAdminId)) return { ok: false, reason: 'not_owner' };
    const target = this.cs.admins.find((a) => a.tenantId === tenantId && a.adminId === targetAdminId);
    if (target === undefined) return { ok: false, reason: 'not_found' };
    return { ok: true, target, owners: owners.length };
  }

  private revokeSessions(tenantId: string, adminId: string): void {
    for (const s of this.cs.sessions.values()) if (s.tenantId === tenantId && s.adminId === adminId) s.revoked = true;
  }

  async changeAdminRole(tenantId: string, actorAdminId: string, targetAdminId: string, role: Role): Promise<AdminChangeResult> {
    const c = this.check(tenantId, actorAdminId, targetAdminId);
    if (!c.ok) return c;
    const from = c.target.role;
    if (from === role) return { ok: true, changed: false };
    if (from === 'owner' && c.owners <= 1) return { ok: false, reason: 'last_owner' };
    c.target.role = role;
    this.revokeSessions(tenantId, targetAdminId);
    await this.cs.audit(tenantId, `admin:${actorAdminId}`, 'admin.role_change', roleChangeAuditTarget(targetAdminId, from, role));
    return { ok: true, changed: true };
  }

  async removeAdmin(tenantId: string, actorAdminId: string, targetAdminId: string): Promise<AdminChangeResult> {
    const c = this.check(tenantId, actorAdminId, targetAdminId);
    if (!c.ok) return c;
    if (c.target.role === 'owner' && c.owners <= 1) return { ok: false, reason: 'last_owner' };
    this.revokeSessions(tenantId, targetAdminId);
    this.cs.totp.delete(targetAdminId);
    for (const [k, r] of this.cs.recovery) if (r.adminId === targetAdminId) this.cs.recovery.delete(k);
    this.cs.admins.splice(this.cs.admins.indexOf(c.target), 1);
    await this.cs.audit(tenantId, `admin:${actorAdminId}`, 'admin.remove', adminAuditTarget(targetAdminId, c.target.role));
    return { ok: true, changed: true };
  }

  private tokenRow(t: FakeToken): EnrollmentTokenRow {
    return { tokenId: t.tokenId, createdAt: t.createdAt, expiresAt: t.expiresAt, revokedAt: t.revokedAt, devices: this.tokenDevices.get(t.tokenId) ?? 0 };
  }

  async listEnrollmentTokens(tenantId: string, limit: number): Promise<EnrollmentTokenRow[]> {
    return this.tokens
      .filter((t) => t.tenantId === tenantId)
      .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime())
      .slice(0, limit)
      .map((t) => this.tokenRow(t));
  }

  async createEnrollmentToken(tenantId: string, tokenHash: Buffer, days: number, actor: string): Promise<EnrollmentTokenRow> {
    const now = this.cs.now();
    const t: FakeToken = { tokenId: randomUUID(), tenantId, hash: tokenHash, createdAt: new Date(now), expiresAt: new Date(now + days * 86_400_000), revokedAt: null };
    this.tokens.push(t);
    await this.cs.audit(tenantId, actor, 'enrollment_token.create', t.tokenId);
    return this.tokenRow(t);
  }

  async revokeEnrollmentToken(tenantId: string, tokenId: string, actor: string): Promise<TokenRevokeResult> {
    const t = this.tokens.find((x) => x.tenantId === tenantId && x.tokenId === tokenId);
    if (t === undefined) return 'not_found';
    if (t.revokedAt !== null) return 'already_revoked';
    t.revokedAt = new Date(this.cs.now());
    await this.cs.audit(tenantId, actor, 'enrollment_token.revoke', tokenId);
    return 'revoked';
  }
}
