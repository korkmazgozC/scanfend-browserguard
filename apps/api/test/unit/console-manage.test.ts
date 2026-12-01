// ADR-0024: console management of admins and enrollment tokens. Authentication, RBAC (viewer and
// admin limits), MFA, Origin, strict bodies (tenantId in body/query rejected), tenant isolation
// (another tenant's ids look unknown), self and last-owner guards, session revocation, the token
// shown exactly once and never in lists, logs or the audit log, rate limits and audit rows.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, hashSessionToken, newSessionToken } from '../../src/auth/console-session.js';
import type { OidcService } from '../../src/auth/oidc.js';
import type { Role } from '../../src/auth/rbac.js';
import type { AdminChangeResult } from '../../src/db/manage-store.js';
import { loggerOptions } from '../../src/lib/logger.js';
import { buildServer, type ServerDeps } from '../../src/server.js';
import { FakeConsoleStore } from '../helpers/fake-console-store.js';
import { FakeManageStore } from '../helpers/fake-manage-store.js';
import { FakeStore } from '../helpers/fake-store.js';

const ORIGIN = 'https://guard.example.test';
const GOOGLE = 'https://accounts.google.com';
const ENTRA = 'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0';
const A = randomUUID();
const B = randomUUID();
const DAY = 86_400_000;

const noOidc: OidcService = {
  providerIds: () => ['google', 'entra'],
  begin: () => Promise.reject(new Error('unused')),
  complete: () => Promise.reject(new Error('unused')),
};

describe('console management API (admins, enrollment tokens)', () => {
  let cs: FakeConsoleStore;
  let ms: FakeManageStore;
  let app: FastifyInstance;
  let now: number;
  let logLines: string[];

  async function start(extra: Partial<ServerDeps> = {}, store: FakeManageStore = ms): Promise<void> {
    logLines = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, done) {
        logLines.push(chunk.toString('utf8'));
        done();
      },
    });
    app = buildServer({
      store: new FakeStore(),
      secretKey: randomBytes(32),
      now: () => now,
      logger: { ...(loggerOptions('debug') as object), stream },
      limits: { manageWritesPerMinute: 30 },
      console: {
        store: cs,
        oidc: noOidc,
        publicOrigin: ORIGIN,
        manage: { store, providers: [{ id: 'google', issuer: GOOGLE }, { id: 'entra', issuer: ENTRA }] },
      },
      ...extra,
    });
    await app.ready();
  }

  beforeEach(async () => {
    now = Date.parse('2026-12-01T09:00:00.000Z');
    cs = new FakeConsoleStore();
    cs.now = () => now;
    ms = new FakeManageStore(cs);
    await start();
  });
  afterEach(async () => {
    await app.close();
  });

  async function session(tenantId: string, role: Role, opts: { mfa?: boolean; email?: string; sub?: string } = {}): Promise<{ adminId: string; cookie: string }> {
    const admin = cs.invite(tenantId, GOOGLE, opts.email ?? `${role}-${randomUUID().slice(0, 6)}@corp.example.test`, role, opts.sub ?? `sub-${randomUUID()}`);
    const token = newSessionToken();
    const mfa = opts.mfa ?? true;
    await cs.createSession({ idHash: hashSessionToken(token), tenantId, adminId: admin.adminId, mfa, idpMfa: mfa, expiresAt: new Date(now + 3_600_000) });
    return { adminId: admin.adminId, cookie: `${SESSION_COOKIE}=${token}` };
  }

  const get = (cookie: string | null, url: string) => app.inject({ method: 'GET', url, headers: cookie === null ? {} : { cookie } });
  const post = (cookie: string | null, url: string, payload: unknown = {}, headers: Record<string, string> = { origin: ORIGIN }) =>
    app.inject({ method: 'POST', url, payload: JSON.stringify(payload), headers: { 'content-type': 'application/json', ...(cookie === null ? {} : { cookie }), ...headers } });
  const invite = (cookie: string, body: unknown) => post(cookie, '/api/v1/console/admins', body);
  const setRole = (cookie: string, id: string, role: unknown) => post(cookie, `/api/v1/console/admins/${id}/role`, { role });
  const remove = (cookie: string, id: string) => post(cookie, `/api/v1/console/admins/${id}/remove`);
  const createToken = (cookie: string, body: unknown = {}) => post(cookie, '/api/v1/console/enrollment-tokens', body);
  const revokeToken = (cookie: string, id: string) => post(cookie, `/api/v1/console/enrollment-tokens/${id}/revoke`);
  const manageAudit = (tenantId: string) =>
    cs.auditLog.filter((r) => r.tenantId === tenantId && (r.action.startsWith('admin.') || r.action.startsWith('enrollment_token.')));

  describe('authentication, roles, MFA and Origin', () => {
    it('every endpoint is 401 without a session', async () => {
      const id = randomUUID();
      for (const url of ['/api/v1/console/admins', '/api/v1/console/enrollment-tokens']) expect((await get(null, url)).statusCode, url).toBe(401);
      for (const url of ['/api/v1/console/admins', `/api/v1/console/admins/${id}/role`, `/api/v1/console/admins/${id}/remove`, '/api/v1/console/enrollment-tokens', `/api/v1/console/enrollment-tokens/${id}/revoke`]) {
        expect((await post(null, url, { role: 'viewer' })).statusCode, url).toBe(401);
      }
    });

    it('viewer gets 403 everywhere; admin reads admins and manages tokens but cannot manage admins', async () => {
      const viewer = await session(A, 'viewer');
      expect((await get(viewer.cookie, '/api/v1/console/admins')).statusCode).toBe(403);
      expect((await get(viewer.cookie, '/api/v1/console/enrollment-tokens')).statusCode).toBe(403);
      expect((await invite(viewer.cookie, { email: 'x@corp.example.test', provider: 'google', role: 'viewer' })).statusCode).toBe(403);
      expect((await createToken(viewer.cookie)).statusCode).toBe(403);

      const admin = await session(A, 'admin');
      expect((await get(admin.cookie, '/api/v1/console/admins')).statusCode).toBe(200);
      const inv = await invite(admin.cookie, { email: 'x@corp.example.test', provider: 'google', role: 'viewer' });
      expect(inv.statusCode).toBe(403);
      expect(inv.json().error).toBe('forbidden');
      expect((await setRole(admin.cookie, viewer.adminId, 'admin')).statusCode).toBe(403);
      expect((await remove(admin.cookie, viewer.adminId)).statusCode).toBe(403);
      expect((await get(admin.cookie, '/api/v1/console/enrollment-tokens')).statusCode).toBe(200);
      expect((await createToken(admin.cookie)).statusCode).toBe(201);
      expect(cs.admins.find((a) => a.adminId === viewer.adminId)?.role).toBe('viewer');
    });

    it('writes need an MFA session; reads do not', async () => {
      const owner = await session(A, 'owner', { mfa: false });
      const other = await session(A, 'viewer');
      expect((await get(owner.cookie, '/api/v1/console/admins')).statusCode).toBe(200);
      expect((await get(owner.cookie, '/api/v1/console/enrollment-tokens')).statusCode).toBe(200);
      for (const res of [
        await invite(owner.cookie, { email: 'x@corp.example.test', provider: 'google', role: 'viewer' }),
        await setRole(owner.cookie, other.adminId, 'admin'),
        await remove(owner.cookie, other.adminId),
        await createToken(owner.cookie),
        await revokeToken(owner.cookie, randomUUID()),
      ]) {
        expect(res.statusCode).toBe(403);
        expect(res.json().error).toBe('mfa_required');
      }
      expect(manageAudit(A)).toEqual([]);
    });

    it('writes need the console Origin and a same-origin fetch', async () => {
      const owner = await session(A, 'owner');
      const body = { email: 'x@corp.example.test', provider: 'google', role: 'viewer' };
      expect((await post(owner.cookie, '/api/v1/console/admins', body, {})).statusCode).toBe(403);
      expect((await post(owner.cookie, '/api/v1/console/admins', body, { origin: 'https://evil.example' })).statusCode).toBe(403);
      expect((await post(owner.cookie, '/api/v1/console/enrollment-tokens', {}, { origin: ORIGIN, 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
      expect(cs.admins.filter((a) => a.tenantId === A)).toHaveLength(1);
      expect(ms.tokens).toEqual([]);
    });

    it('/me lists the new permissions per role', async () => {
      const owner = await session(A, 'owner');
      const admin = await session(A, 'admin');
      const viewer = await session(A, 'viewer');
      const perms = async (c: string) => ((await get(c, '/api/v1/console/me')).json() as { permissions: string[] }).permissions;
      expect(await perms(owner.cookie)).toEqual(expect.arrayContaining(['admins:read', 'admins:manage', 'tokens:read', 'tokens:write']));
      expect(await perms(admin.cookie)).toEqual(expect.arrayContaining(['admins:read', 'tokens:read', 'tokens:write']));
      expect(await perms(admin.cookie)).not.toContain('admins:manage');
      for (const p of ['admins:read', 'admins:manage', 'tokens:read', 'tokens:write']) expect(await perms(viewer.cookie)).not.toContain(p);
    });
  });

  describe('admins', () => {
    it('lists only this tenant: provider, state, 2FA, last sign-in, self; plus configured providers', async () => {
      const owner = await session(A, 'owner', { email: 'owner@corp.example.test' });
      const pending = cs.invite(A, ENTRA, 'pending@corp.example.test', 'viewer');
      const legacy = cs.invite(A, 'https://login.microsoftonline.com/99999999-2222-3333-4444-555555555555/v2.0', 'legacy@corp.example.test', 'admin', 'sub-legacy');
      cs.totp.set(owner.adminId, { tenantId: A, secretEnc: Buffer.alloc(8), confirmed: true, lastStep: 1 });
      ms.lastLogin.set(owner.adminId, new Date(now - 60_000));
      cs.invite(B, GOOGLE, 'stranger@other.example.test', 'owner', 'sub-b');
      const res = await get(owner.cookie, '/api/v1/console/admins');
      expect(res.statusCode).toBe(200);
      const body = res.json() as { admins: { adminId: string; email: string; provider: string; state: string; totp: boolean; self: boolean; lastLoginAt: string | null }[]; providers: string[] };
      expect(body.providers).toEqual(['google', 'entra']);
      expect(body.admins.map((a) => a.email)).toEqual(['legacy@corp.example.test', 'owner@corp.example.test', 'pending@corp.example.test']);
      const by = (id: string) => body.admins.find((a) => a.adminId === id);
      expect(by(owner.adminId)).toMatchObject({ provider: 'google', role: 'owner', state: 'active', totp: true, self: true, lastLoginAt: new Date(now - 60_000).toISOString() });
      expect(by(pending.adminId)).toMatchObject({ provider: 'entra', role: 'viewer', state: 'invited', totp: false, self: false, lastLoginAt: null });
      expect(by(legacy.adminId)).toMatchObject({ provider: 'other', state: 'active' });
      expect(JSON.stringify(body)).not.toContain('stranger@');
      expect(JSON.stringify(body)).not.toContain('sub-');
    });

    it('rejects any query string (no tenant from the request)', async () => {
      const owner = await session(A, 'owner');
      expect((await get(owner.cookie, `/api/v1/console/admins?tenantId=${B}`)).statusCode).toBe(400);
      expect((await get(owner.cookie, `/api/v1/console/enrollment-tokens?tenantId=${B}`)).statusCode).toBe(400);
    });

    it('invite: 201, lower-cased, audited by admin id and role; duplicate is 409; other tenant is independent', async () => {
      const owner = await session(A, 'owner');
      const res = await invite(owner.cookie, { email: 'New.Person@Corp.Example.test', provider: 'entra', role: 'admin' });
      expect(res.statusCode).toBe(201);
      const created = res.json() as { adminId: string; email: string; provider: string; role: string; state: string };
      expect(created).toMatchObject({ email: 'new.person@corp.example.test', provider: 'entra', role: 'admin', state: 'invited', self: false, totp: false });
      const row = cs.admins.find((a) => a.adminId === created.adminId);
      expect(row).toMatchObject({ tenantId: A, issuer: ENTRA, sub: null, role: 'admin' });
      expect(manageAudit(A).map((r) => [r.actor, r.action, r.target])).toEqual([[`admin:${owner.adminId}`, 'admin.invite', `${created.adminId}:admin`]]);
      expect(manageAudit(A)[0]?.target).not.toContain('@');

      const dup = await invite(owner.cookie, { email: 'new.person@corp.example.test', provider: 'entra', role: 'viewer' });
      expect(dup.statusCode).toBe(409);
      expect(dup.json().error).toBe('conflict');
      // Same e-mail with another provider is another identity (ADR-0023).
      expect((await invite(owner.cookie, { email: 'new.person@corp.example.test', provider: 'google', role: 'viewer' })).statusCode).toBe(201);
      const ownerB = await session(B, 'owner');
      expect((await invite(ownerB.cookie, { email: 'new.person@corp.example.test', provider: 'entra', role: 'viewer' })).statusCode).toBe(201);
    });

    it('invite body is strict: tenantId, unknown fields, bad e-mails, unconfigured provider, bad role are 400', async () => {
      const owner = await session(A, 'owner');
      const ok = { email: 'ok@corp.example.test', provider: 'google', role: 'viewer' };
      const bad: unknown[] = [
        { ...ok, tenantId: B },
        { ...ok, extra: true },
        { ...ok, email: 'not-an-email' },
        { ...ok, email: ' ok@corp.example.test' },
        { ...ok, email: 'Name <ok@corp.example.test>' },
        { ...ok, email: 'a,b@corp.example.test' },
        { ...ok, email: `${'a'.repeat(250)}@x.test` },
        { ...ok, provider: 'generic' },
        { ...ok, provider: 'github' },
        { ...ok, role: 'superuser' },
        { email: ok.email, role: 'viewer' },
        [],
        null,
      ];
      for (const b of bad) {
        const res = await invite(owner.cookie, b);
        expect(res.statusCode, JSON.stringify(b)).toBe(400);
      }
      expect(cs.admins.filter((a) => a.tenantId === A)).toHaveLength(1);
      expect(manageAudit(A)).toEqual([]);
    });

    it('role change: 204, audited, revokes the target sessions in this tenant only; same role is a no-op', async () => {
      const owner = await session(A, 'owner');
      const sub = `sub-${randomUUID()}`;
      const target = await session(A, 'admin', { email: 'soc@msp.example.test', sub });
      // The same person in another tenant (ADR-0023): row and session stay untouched.
      const elsewhere = await session(B, 'owner', { email: 'soc@msp.example.test', sub });
      expect((await setRole(owner.cookie, target.adminId, 'admin')).statusCode).toBe(204);
      expect(manageAudit(A)).toEqual([]);
      expect((await get(target.cookie, '/api/v1/console/me')).statusCode).toBe(200);

      expect((await setRole(owner.cookie, target.adminId, 'viewer')).statusCode).toBe(204);
      expect(cs.admins.find((a) => a.adminId === target.adminId)?.role).toBe('viewer');
      expect((await get(target.cookie, '/api/v1/console/me')).statusCode).toBe(401);
      expect((await get(elsewhere.cookie, '/api/v1/console/me')).json()).toMatchObject({ role: 'owner' });
      expect(manageAudit(A).map((r) => [r.actor, r.action, r.target])).toEqual([[`admin:${owner.adminId}`, 'admin.role_change', `${target.adminId}:admin->viewer`]]);

      // Promotion also starts a fresh session (the role is re-read at the next sign-in).
      const t2 = await session(A, 'viewer');
      expect((await setRole(owner.cookie, t2.adminId, 'owner')).statusCode).toBe(204);
      expect((await get(t2.cookie, '/api/v1/console/me')).statusCode).toBe(401);
      expect((await setRole(owner.cookie, t2.adminId, 'nope')).statusCode).toBe(400);
      expect((await post(owner.cookie, `/api/v1/console/admins/${t2.adminId}/role`, { role: 'admin', tenantId: A })).statusCode).toBe(400);
    });

    it('remove: deletes the row, its 2FA and recovery codes, revokes its sessions; also cancels an invite', async () => {
      const owner = await session(A, 'owner');
      const sub = `sub-${randomUUID()}`;
      const target = await session(A, 'admin', { email: 'leaver@corp.example.test', sub });
      const elsewhere = await session(B, 'admin', { email: 'leaver@corp.example.test', sub });
      cs.totp.set(target.adminId, { tenantId: A, secretEnc: Buffer.alloc(8), confirmed: true, lastStep: 1 });
      cs.recovery.set(`${target.adminId}:aa`, { tenantId: A, adminId: target.adminId, used: false });
      expect((await remove(owner.cookie, target.adminId)).statusCode).toBe(204);
      expect(cs.admins.some((a) => a.adminId === target.adminId)).toBe(false);
      expect(cs.totp.has(target.adminId)).toBe(false);
      expect([...cs.recovery.values()].some((r) => r.adminId === target.adminId)).toBe(false);
      expect((await get(target.cookie, '/api/v1/console/me')).statusCode).toBe(401);
      expect((await get(elsewhere.cookie, '/api/v1/console/me')).statusCode).toBe(200);
      expect(manageAudit(A).map((r) => [r.action, r.target])).toEqual([['admin.remove', `${target.adminId}:admin`]]);

      const pending = cs.invite(A, GOOGLE, 'pending@corp.example.test', 'viewer');
      expect((await remove(owner.cookie, pending.adminId)).statusCode).toBe(204);
      expect(cs.admins.some((a) => a.adminId === pending.adminId)).toBe(false);
      expect((await remove(owner.cookie, pending.adminId)).statusCode).toBe(404);
      expect((await post(owner.cookie, `/api/v1/console/admins/${randomUUID()}/remove`, { tenantId: A })).statusCode).toBe(400);
    });

    it("another tenant's admin id is the same 404 as an unknown id; a malformed id is 400", async () => {
      const owner = await session(A, 'owner');
      const foreign = await session(B, 'admin');
      for (const id of [foreign.adminId, randomUUID()]) {
        const r1 = await setRole(owner.cookie, id, 'viewer');
        const r2 = await remove(owner.cookie, id);
        expect([r1.statusCode, r1.json().error, r2.statusCode, r2.json().error]).toEqual([404, 'not_found', 404, 'not_found']);
      }
      expect(cs.admins.find((a) => a.adminId === foreign.adminId)?.role).toBe('admin');
      expect((await get(foreign.cookie, '/api/v1/console/me')).statusCode).toBe(200);
      expect((await setRole(owner.cookie, 'not-a-uuid', 'viewer')).statusCode).toBe(400);
      expect((await remove(owner.cookie, '..%2F..%2Fx')).statusCode).toBe(400);
      expect(manageAudit(A)).toEqual([]);
      expect(manageAudit(B)).toEqual([]);
    });

    it('an owner cannot change their own role or remove themselves (409 self_change)', async () => {
      const owner = await session(A, 'owner');
      await session(A, 'owner');
      for (const res of [await setRole(owner.cookie, owner.adminId, 'admin'), await remove(owner.cookie, owner.adminId)]) {
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('self_change');
      }
      expect(cs.admins.find((a) => a.adminId === owner.adminId)?.role).toBe('owner');
    });

    it('owners can demote and remove each other while one owner remains', async () => {
      const o1 = await session(A, 'owner');
      const o2 = await session(A, 'owner');
      expect((await setRole(o1.cookie, o2.adminId, 'admin')).statusCode).toBe(204);
      expect(cs.admins.filter((a) => a.tenantId === A && a.role === 'owner').map((a) => a.adminId)).toEqual([o1.adminId]);
    });

    it('maps store guards: last_owner is 409, an actor demoted concurrently is 403', async () => {
      class Guarded extends FakeManageStore {
        next: AdminChangeResult = { ok: false, reason: 'last_owner' };
        override async changeAdminRole(): Promise<AdminChangeResult> {
          return this.next;
        }
        override async removeAdmin(): Promise<AdminChangeResult> {
          return this.next;
        }
      }
      await app.close();
      const guarded = new Guarded(cs);
      await start({}, guarded);
      const owner = await session(A, 'owner');
      const other = await session(A, 'owner');
      for (const res of [await setRole(owner.cookie, other.adminId, 'admin'), await remove(owner.cookie, other.adminId)]) {
        expect(res.statusCode).toBe(409);
        expect(res.json().error).toBe('last_owner');
      }
      guarded.next = { ok: false, reason: 'not_owner' };
      expect((await remove(owner.cookie, other.adminId)).statusCode).toBe(403);
    });

    it('rate limits management writes per admin', async () => {
      await app.close();
      await start({ limits: { manageWritesPerMinute: 2 } });
      const owner = await session(A, 'owner');
      const owner2 = await session(A, 'owner');
      expect((await invite(owner.cookie, { email: 'a1@corp.example.test', provider: 'google', role: 'viewer' })).statusCode).toBe(201);
      expect((await createToken(owner.cookie)).statusCode).toBe(201);
      const limited = await invite(owner.cookie, { email: 'a2@corp.example.test', provider: 'google', role: 'viewer' });
      expect(limited.statusCode).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect((await invite(owner2.cookie, { email: 'a2@corp.example.test', provider: 'google', role: 'viewer' })).statusCode).toBe(201);
      now += 61_000;
      expect((await createToken(owner.cookie)).statusCode).toBe(201);
    });
  });

  describe('enrollment tokens', () => {
    it('create returns the token once with the deployment values; only its SHA-256 is stored', async () => {
      const admin = await session(A, 'admin');
      const res = await createToken(admin.cookie);
      expect(res.statusCode).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = res.json() as { tokenId: string; token: string; expiresAt: string; deployment: { tenantId: string; apiBaseUrl: string } };
      expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(body.token, 'base64url')).toHaveLength(32);
      expect(body.deployment).toEqual({ tenantId: A, apiBaseUrl: ORIGIN });
      expect(body.expiresAt).toBe(new Date(now + 90 * DAY).toISOString());
      const stored = ms.tokens.find((t) => t.tokenId === body.tokenId);
      expect(stored?.tenantId).toBe(A);
      expect(stored?.hash.equals(createHash('sha256').update(body.token, 'utf8').digest())).toBe(true);

      // Never again: not in the list, the audit log or the server log.
      const list = await get(admin.cookie, '/api/v1/console/enrollment-tokens');
      const text = list.body;
      expect(text).not.toContain(body.token);
      expect(text).not.toContain(stored?.hash.toString('hex') ?? 'x');
      expect(text).not.toContain(stored?.hash.toString('base64') ?? 'x');
      expect(list.json()).toEqual({
        deployment: { tenantId: A, apiBaseUrl: ORIGIN },
        tokens: [{ tokenId: body.tokenId, createdAt: new Date(now).toISOString(), expiresAt: body.expiresAt, revokedAt: null, devices: 0 }],
      });
      expect(manageAudit(A).map((r) => [r.actor, r.action, r.target])).toEqual([[`admin:${admin.adminId}`, 'enrollment_token.create', body.tokenId]]);
      const log = logLines.join('');
      expect(log).toContain('/api/v1/console/enrollment-tokens');
      expect(log).not.toContain(body.token);
    });

    it('validity is 1..365 days (default 90); the body is strict', async () => {
      const owner = await session(A, 'owner');
      const one = await createToken(owner.cookie, { days: 1 });
      expect(one.statusCode).toBe(201);
      expect(one.json().expiresAt).toBe(new Date(now + DAY).toISOString());
      expect((await createToken(owner.cookie, { days: 365 })).statusCode).toBe(201);
      for (const b of [{ days: 0 }, { days: 366 }, { days: 1.5 }, { days: '30' }, { days: 30, tenantId: B }, { token: 'mine' }, []]) {
        expect((await createToken(owner.cookie, b)).statusCode, JSON.stringify(b)).toBe(400);
      }
      expect(ms.tokens).toHaveLength(2);
    });

    it('lists only this tenant, newest first, with enrolled device counts', async () => {
      const owner = await session(A, 'owner');
      const first = (await createToken(owner.cookie)).json() as { tokenId: string };
      now += 1000;
      const second = (await createToken(owner.cookie, { days: 30 })).json() as { tokenId: string };
      ms.tokenDevices.set(first.tokenId, 3);
      const ownerB = await session(B, 'owner');
      await createToken(ownerB.cookie);
      const list = (await get(owner.cookie, '/api/v1/console/enrollment-tokens')).json() as { tokens: { tokenId: string; devices: number }[] };
      expect(list.tokens.map((t) => [t.tokenId, t.devices])).toEqual([
        [second.tokenId, 0],
        [first.tokenId, 3],
      ]);
    });

    it('revoke: 204 and audited; again 409; unknown or another tenant 404; malformed 400', async () => {
      const owner = await session(A, 'owner');
      const t = (await createToken(owner.cookie)).json() as { tokenId: string };
      const ownerB = await session(B, 'owner');
      const foreign = (await createToken(ownerB.cookie)).json() as { tokenId: string };
      expect((await revokeToken(owner.cookie, foreign.tokenId)).statusCode).toBe(404);
      expect((await revokeToken(owner.cookie, randomUUID())).statusCode).toBe(404);
      expect(ms.tokens.find((x) => x.tokenId === foreign.tokenId)?.revokedAt).toBeNull();
      expect((await revokeToken(owner.cookie, 'abc')).statusCode).toBe(400);
      expect((await post(owner.cookie, `/api/v1/console/enrollment-tokens/${t.tokenId}/revoke`, { tenantId: A })).statusCode).toBe(400);
      expect((await revokeToken(owner.cookie, t.tokenId)).statusCode).toBe(204);
      const again = await revokeToken(owner.cookie, t.tokenId);
      expect(again.statusCode).toBe(409);
      const list = (await get(owner.cookie, '/api/v1/console/enrollment-tokens')).json() as { tokens: { revokedAt: string | null }[] };
      expect(list.tokens[0]?.revokedAt).toBe(new Date(now).toISOString());
      expect(manageAudit(A).map((r) => [r.action, r.target])).toEqual([
        ['enrollment_token.create', t.tokenId],
        ['enrollment_token.revoke', t.tokenId],
      ]);
    });

    it('expired plan: creating a token is 403 plan_expired, revoking and listing still work', async () => {
      const owner = await session(A, 'owner');
      const t = (await createToken(owner.cookie)).json() as { tokenId: string };
      cs.plans.set(A, { name: 'standard', seatLimit: 10, startsAt: new Date(now - 90 * DAY), endsAt: new Date(now - 30 * DAY) });
      const res = await createToken(owner.cookie);
      expect(res.statusCode).toBe(403);
      expect(res.json().error).toBe('plan_expired');
      expect((await get(owner.cookie, '/api/v1/console/enrollment-tokens')).statusCode).toBe(200);
      expect((await revokeToken(owner.cookie, t.tokenId)).statusCode).toBe(204);
      // Admin management stays available after expiry (removing a leaver is a security action).
      const viewer = await session(A, 'viewer');
      expect((await remove(owner.cookie, viewer.adminId)).statusCode).toBe(204);
    });
  });

  it('routes are absent when management is not configured', async () => {
    await app.close();
    app = buildServer({ store: new FakeStore(), secretKey: randomBytes(32), now: () => now, console: { store: cs, oidc: noOidc, publicOrigin: ORIGIN } });
    await app.ready();
    const owner = await session(A, 'owner');
    expect((await get(owner.cookie, '/api/v1/console/admins')).statusCode).toBe(404);
  });
});
