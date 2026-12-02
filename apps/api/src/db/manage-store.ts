// Console management of admins and enrollment tokens (docs/adr/0024-konsoldan-yonetici-ve-jeton-yonetimi.md).
// Every method takes the tenant id from the authenticated SESSION and runs inside withTenant, so
// RLS scopes every statement; admin and token ids are additionally matched with `tenant_id = $1`.
import type pg from 'pg';
import type { Role } from '../auth/rbac.js';
import { createWithTenant, type TenantClient, type WithTenant } from './with-tenant.js';

export interface AdminRow {
  adminId: string;
  email: string;
  issuer: string;
  role: Role;
  /** Bound to a sign-in identity (false = pending invite). */
  bound: boolean;
  /** A confirmed TOTP authenticator exists. */
  totp: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface AdminInvite {
  issuer: string;
  /** Lower-case. */
  email: string;
  role: Role;
}

export type InviteResult = { ok: true; admin: AdminRow } | { ok: false; reason: 'duplicate' };

/**
 * not_found: no such admin in this tenant. self: the actor targets their own row. not_owner: the
 * actor is no longer an owner (changed concurrently). last_owner: the tenant would have no owner.
 */
export type AdminChangeResult = { ok: true; changed: boolean } | { ok: false; reason: 'not_found' | 'self' | 'not_owner' | 'last_owner' };

export interface EnrollmentTokenRow {
  tokenId: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  /** Devices enrolled with the token, revoked ones included. */
  devices: number;
}

export type TokenRevokeResult = 'revoked' | 'not_found' | 'already_revoked';

/** audit_log.target for admin.invite / admin.remove: admin id and role (never the e-mail). */
export function adminAuditTarget(adminId: string, role: Role): string {
  return `${adminId}:${role}`;
}

/** audit_log.target for admin.role_change. */
export function roleChangeAuditTarget(adminId: string, from: Role, to: Role): string {
  return `${adminId}:${from}->${to}`;
}

export interface ManageStore {
  /** Admins of the tenant (pending invites included), by e-mail. */
  listAdmins(tenantId: string, limit: number): Promise<AdminRow[]>;
  /** Creates a pending invite and audits `admin.invite`; duplicate (same issuer + e-mail in this tenant) fails. */
  inviteAdmin(tenantId: string, invite: AdminInvite, actor: string): Promise<InviteResult>;
  /**
   * Changes the role under the tenant's owner lock, revokes the target's console sessions in this
   * tenant and audits `admin.role_change`. Setting the current role again changes nothing.
   */
  changeAdminRole(tenantId: string, actorAdminId: string, targetAdminId: string, role: Role): Promise<AdminChangeResult>;
  /**
   * Removes the admin row (cancels a pending invite) under the owner lock: revokes its sessions,
   * deletes its TOTP and recovery codes and audits `admin.remove`. Rows of the same person in other
   * tenants (ADR-0023) are untouched.
   */
  removeAdmin(tenantId: string, actorAdminId: string, targetAdminId: string): Promise<AdminChangeResult>;
  /** Newest first, with the number of devices enrolled with each token. Never the hash. */
  listEnrollmentTokens(tenantId: string, limit: number): Promise<EnrollmentTokenRow[]>;
  /** Stores the SHA-256 of a new token and audits `enrollment_token.create` (target: token id). */
  createEnrollmentToken(tenantId: string, tokenHash: Buffer, days: number, actor: string): Promise<EnrollmentTokenRow>;
  /** Revokes and audits `enrollment_token.revoke`; enrolled devices keep working. */
  revokeEnrollmentToken(tenantId: string, tokenId: string, actor: string): Promise<TokenRevokeResult>;
}

interface AdminDbRow {
  id: string;
  email: string;
  oidc_issuer: string;
  role: Role;
  bound: boolean;
  totp: boolean;
  last_login_at: Date | null;
  created_at: Date;
}

const ADMIN_COLUMNS = `a.id, a.email, a.oidc_issuer, a.role, a.oidc_sub IS NOT NULL AS bound,
  EXISTS (SELECT 1 FROM admin_totp t WHERE t.admin_id = a.id AND t.confirmed_at IS NOT NULL) AS totp,
  a.last_login_at, a.created_at`;

const toAdmin = (r: AdminDbRow): AdminRow => ({
  adminId: r.id,
  email: r.email,
  issuer: r.oidc_issuer,
  role: r.role,
  bound: r.bound,
  totp: r.totp,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
});

interface TokenDbRow {
  id: string;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
  devices: number;
}

const toToken = (r: TokenDbRow): EnrollmentTokenRow => ({
  tokenId: r.id,
  createdAt: r.created_at,
  expiresAt: r.expires_at,
  revokedAt: r.revoked_at,
  devices: r.devices,
});

type Locked = { ok: true; target: { role: Role } } | { ok: false; reason: 'not_found' | 'self' | 'not_owner' };

export class PgManageStore implements ManageStore {
  private readonly withTenant: WithTenant;

  constructor(pool: pg.Pool) {
    this.withTenant = createWithTenant(pool);
  }

  async listAdmins(tenantId: string, limit: number): Promise<AdminRow[]> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<AdminDbRow>(
        `SELECT ${ADMIN_COLUMNS} FROM admins a WHERE a.tenant_id = $1 ORDER BY lower(a.email), a.oidc_issuer, a.id LIMIT $2`,
        [tenantId, limit],
      );
      return res.rows.map(toAdmin);
    });
  }

  async inviteAdmin(tenantId: string, invite: AdminInvite, actor: string): Promise<InviteResult> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ id: string }>(
        `INSERT INTO admins (tenant_id, oidc_issuer, email, role) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, oidc_issuer, lower(email)) DO NOTHING RETURNING id`,
        [tenantId, invite.issuer, invite.email, invite.role],
      );
      const id = res.rows[0]?.id;
      if (id === undefined) return { ok: false, reason: 'duplicate' } as const;
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'admin.invite', $3)", [
        tenantId,
        actor,
        adminAuditTarget(id, invite.role),
      ]);
      const row = await c.query<AdminDbRow>(`SELECT ${ADMIN_COLUMNS} FROM admins a WHERE a.tenant_id = $1 AND a.id = $2`, [tenantId, id]);
      const admin = row.rows[0];
      if (admin === undefined) throw new Error('inviteAdmin: row vanished');
      return { ok: true, admin: toAdmin(admin) } as const;
    });
  }

  /**
   * Serialises owner-affecting changes of one tenant: locks every owner row (in id order, so two
   * transactions cannot deadlock), then re-checks that the actor is STILL an owner and locks the
   * target. A concurrent demotion that committed first is seen here (READ COMMITTED re-evaluates
   * the locked rows), so two owners demoting each other at once cannot both succeed.
   */
  private async lockForChange(c: TenantClient, tenantId: string, actorAdminId: string, targetAdminId: string): Promise<Locked & { owners: number }> {
    if (actorAdminId === targetAdminId) return { ok: false, reason: 'self', owners: 0 };
    const owners = await c.query<{ id: string }>(
      "SELECT id FROM admins WHERE tenant_id = $1 AND role = 'owner' ORDER BY id FOR UPDATE",
      [tenantId],
    );
    const n = owners.rows.length;
    if (!owners.rows.some((r) => r.id === actorAdminId)) return { ok: false, reason: 'not_owner', owners: n };
    const target = await c.query<{ role: Role }>('SELECT role FROM admins WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, targetAdminId]);
    const row = target.rows[0];
    if (row === undefined) return { ok: false, reason: 'not_found', owners: n };
    return { ok: true, target: row, owners: n };
  }

  private async revokeSessions(c: TenantClient, tenantId: string, adminId: string): Promise<void> {
    await c.query('UPDATE console_sessions SET revoked_at = now() WHERE tenant_id = $1 AND admin_id = $2 AND revoked_at IS NULL', [tenantId, adminId]);
  }

  async changeAdminRole(tenantId: string, actorAdminId: string, targetAdminId: string, role: Role): Promise<AdminChangeResult> {
    return this.withTenant(tenantId, async (c): Promise<AdminChangeResult> => {
      const lock = await this.lockForChange(c, tenantId, actorAdminId, targetAdminId);
      if (!lock.ok) return { ok: false, reason: lock.reason };
      const from = lock.target.role;
      if (from === role) return { ok: true, changed: false };
      if (from === 'owner' && lock.owners <= 1) return { ok: false, reason: 'last_owner' };
      await c.query('UPDATE admins SET role = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, targetAdminId, role]);
      await this.revokeSessions(c, tenantId, targetAdminId);
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'admin.role_change', $3)", [
        tenantId,
        `admin:${actorAdminId}`,
        roleChangeAuditTarget(targetAdminId, from, role),
      ]);
      return { ok: true, changed: true };
    });
  }

  async removeAdmin(tenantId: string, actorAdminId: string, targetAdminId: string): Promise<AdminChangeResult> {
    return this.withTenant(tenantId, async (c): Promise<AdminChangeResult> => {
      const lock = await this.lockForChange(c, tenantId, actorAdminId, targetAdminId);
      if (!lock.ok) return { ok: false, reason: lock.reason };
      const role = lock.target.role;
      if (role === 'owner' && lock.owners <= 1) return { ok: false, reason: 'last_owner' };
      // Revoke first (explicit), then remove the second factor and the row. The FKs would cascade
      // too; doing it here keeps the intent visible and independent of the schema.
      await this.revokeSessions(c, tenantId, targetAdminId);
      await c.query('DELETE FROM admin_recovery_codes WHERE tenant_id = $1 AND admin_id = $2', [tenantId, targetAdminId]);
      await c.query('DELETE FROM admin_totp WHERE tenant_id = $1 AND admin_id = $2', [tenantId, targetAdminId]);
      // Keep the e-mail for the audit trail (migration 0011): earlier entries still name the person.
      await c.query('INSERT INTO former_admins (id, tenant_id, email) SELECT id, tenant_id, email FROM admins WHERE tenant_id = $1 AND id = $2', [
        tenantId,
        targetAdminId,
      ]);
      await c.query('DELETE FROM admins WHERE tenant_id = $1 AND id = $2', [tenantId, targetAdminId]);
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'admin.remove', $3)", [
        tenantId,
        `admin:${actorAdminId}`,
        adminAuditTarget(targetAdminId, role),
      ]);
      return { ok: true, changed: true };
    });
  }

  async listEnrollmentTokens(tenantId: string, limit: number): Promise<EnrollmentTokenRow[]> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<TokenDbRow>(
        `SELECT t.id, t.created_at, t.expires_at, t.revoked_at,
                (SELECT count(*)::int FROM devices d WHERE d.tenant_id = t.tenant_id AND d.enrollment_token_id = t.id) AS devices
         FROM enrollment_tokens t WHERE t.tenant_id = $1
         ORDER BY t.created_at DESC, t.id LIMIT $2`,
        [tenantId, limit],
      );
      return res.rows.map(toToken);
    });
  }

  async createEnrollmentToken(tenantId: string, tokenHash: Buffer, days: number, actor: string): Promise<EnrollmentTokenRow> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<TokenDbRow>(
        `INSERT INTO enrollment_tokens (tenant_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))
         RETURNING id, created_at, expires_at, revoked_at, 0 AS devices`,
        [tenantId, tokenHash, days],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('createEnrollmentToken: no row');
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'enrollment_token.create', $3)", [tenantId, actor, row.id]);
      return toToken(row);
    });
  }

  async revokeEnrollmentToken(tenantId: string, tokenId: string, actor: string): Promise<TokenRevokeResult> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ revoked: boolean }>(
        'SELECT revoked_at IS NOT NULL AS revoked FROM enrollment_tokens WHERE tenant_id = $1 AND id = $2 FOR UPDATE',
        [tenantId, tokenId],
      );
      const row = res.rows[0];
      if (row === undefined) return 'not_found';
      if (row.revoked) return 'already_revoked';
      await c.query('UPDATE enrollment_tokens SET revoked_at = now() WHERE tenant_id = $1 AND id = $2', [tenantId, tokenId]);
      await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'enrollment_token.revoke', $3)", [tenantId, actor, tokenId]);
      return 'revoked';
    });
  }
}
