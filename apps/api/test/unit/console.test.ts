// S1-07: console OIDC login, sessions, RBAC (viewer -> 403 on policy write), CSRF, events list.
import { randomBytes, randomUUID } from 'node:crypto';
import { DEFAULT_POLICY, DEVICE_ACTIVE_MS, DEVICE_STALE_MS, deviceHealth, type Event } from '@sbg/contracts';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, STATE_COOKIE, readCookie } from '../../src/auth/console-session.js';
import { OpenIdService, emailFromClaims } from '../../src/auth/oidc.js';
import { base32Decode, stepOf, totpAt } from '../../src/auth/totp.js';
import { PERMISSIONS, can, permissionsOf, type Role } from '../../src/auth/rbac.js';
import { loadConfig } from '../../src/config.js';
import { AUDIT_VERIFY_TTL_MS } from '../../src/routes/console.js';
import { buildServer } from '../../src/server.js';
import { parsePolicyAuditTarget, policyAuditTarget } from '../../src/db/console-store.js';
import { FakeConsoleStore } from '../helpers/fake-console-store.js';
import { startFakeIdp, type FakeIdp, type FakeUser } from '../helpers/fake-oidc.js';
import { FakeStore } from '../helpers/fake-store.js';

const ORIGIN = 'https://guard.example.test';
const A = randomUUID();
const B = randomUUID();

function setCookies(res: LightMyRequestResponse): string[] {
  const h = res.headers['set-cookie'];
  return h === undefined ? [] : Array.isArray(h) ? h : [h];
}

function cookieValue(res: LightMyRequestResponse, name: string): string | null {
  const line = setCookies(res).find((c) => c.startsWith(`${name}=`));
  return line === undefined ? null : readCookie(line.split(';')[0], name);
}

describe('RBAC matrix', () => {
  const matrix: Record<Role, Record<keyof typeof PERMISSIONS, boolean>> = {
    owner: { 'events:read': true, 'devices:read': true, 'reports:read': true, 'compliance:read': true, 'audit:read': true, 'policy:read': true, 'policy:write': true, 'devices:write': true, 'siem:read': true, 'siem:write': true, 'admins:read': true, 'admins:manage': true, 'tokens:read': true, 'tokens:write': true },
    admin: { 'events:read': true, 'devices:read': true, 'reports:read': true, 'compliance:read': true, 'audit:read': true, 'policy:read': true, 'policy:write': true, 'devices:write': true, 'siem:read': true, 'siem:write': true, 'admins:read': true, 'admins:manage': false, 'tokens:read': true, 'tokens:write': true },
    viewer: { 'events:read': true, 'devices:read': true, 'reports:read': true, 'compliance:read': false, 'audit:read': true, 'policy:read': true, 'policy:write': false, 'devices:write': false, 'siem:read': false, 'siem:write': false, 'admins:read': false, 'admins:manage': false, 'tokens:read': false, 'tokens:write': false },
  };
  it.each(Object.entries(matrix))('%s', (role, perms) => {
    for (const [perm, allowed] of Object.entries(perms)) expect(can(role as Role, perm as keyof typeof PERMISSIONS), perm).toBe(allowed);
    expect(permissionsOf(role as Role)).toEqual(Object.entries(perms).filter(([, v]) => v).map(([k]) => k));
  });
});

describe('emailFromClaims', () => {
  const base = { iss: 'https://idp', sub: 's' };
  it('google/generic: only verified e-mail', () => {
    expect(emailFromClaims('google', { ...base, email: 'a@x.test', email_verified: true })).toBe('a@x.test');
    expect(emailFromClaims('google', { ...base, email: 'a@x.test', email_verified: false })).toBeNull();
    expect(emailFromClaims('generic', { ...base, email: 'a@x.test' })).toBeNull();
  });
  it('entra: email or UPN from the single-tenant directory', () => {
    expect(emailFromClaims('entra', { ...base, email: 'a@x.test' })).toBe('a@x.test');
    expect(emailFromClaims('entra', { ...base, preferred_username: 'u@x.test' })).toBe('u@x.test');
    expect(emailFromClaims('entra', { ...base, preferred_username: 'not-an-email' })).toBeNull();
  });
  it('entra: refuses an e-mail Entra marks unverified and guest UPNs (code review, nOAuth class)', () => {
    expect(emailFromClaims('entra', { ...base, email: 'a@x.test', xms_edov: true })).toBe('a@x.test');
    expect(emailFromClaims('entra', { ...base, email: 'a@x.test', xms_edov: false })).toBeNull();
    expect(emailFromClaims('entra', { ...base, email: 'a@x.test', xms_edov: '0' })).toBeNull();
    expect(emailFromClaims('entra', { ...base, email: 'a@x.test', xms_edov: 'false' })).toBeNull();
    // An unverified e-mail does not fall back to the UPN either.
    expect(emailFromClaims('entra', { ...base, email: 'a@x.test', xms_edov: false, preferred_username: 'a@x.test' })).toBeNull();
    expect(emailFromClaims('entra', { ...base, preferred_username: 'a_x.test#EXT#@host.onmicrosoft.com' })).toBeNull();
  });
});

describe('console config', () => {
  const base = { DATABASE_URL: 'postgres://x', SBG_SECRET_KEY: randomBytes(32).toString('base64') };
  it('is disabled without providers (empty compose variables count as unset)', () => {
    expect(loadConfig(base).console).toBeNull();
    expect(loadConfig({ ...base, SBG_PUBLIC_URL: ORIGIN, SBG_OIDC_ENTRA_ISSUER: '', SBG_OIDC_GOOGLE_CLIENT_ID: '' }).console).toBeNull();
  });
  it('requires a single-tenant Entra issuer and an https public URL', () => {
    const entra = { SBG_OIDC_ENTRA_CLIENT_ID: 'id', SBG_OIDC_ENTRA_CLIENT_SECRET: 's' };
    expect(() => loadConfig({ ...base, ...entra, SBG_PUBLIC_URL: ORIGIN, SBG_OIDC_ENTRA_ISSUER: 'https://login.microsoftonline.com/common/v2.0' })).toThrow(/single-tenant/);
    const issuer = `https://login.microsoftonline.com/${randomUUID()}/v2.0`;
    expect(() => loadConfig({ ...base, ...entra, SBG_OIDC_ENTRA_ISSUER: issuer })).toThrow(/SBG_PUBLIC_URL/);
    expect(() => loadConfig({ ...base, ...entra, SBG_OIDC_ENTRA_ISSUER: issuer, SBG_PUBLIC_URL: 'http://guard.example.test' })).toThrow(/https/);
    const ok = loadConfig({ ...base, ...entra, SBG_OIDC_ENTRA_ISSUER: issuer, SBG_PUBLIC_URL: `${ORIGIN}/ignored/path` });
    expect(ok.console?.publicOrigin).toBe(ORIGIN);
    expect(ok.console?.providers.map((p) => p.id)).toEqual(['entra']);
  });

  it('MFA-enforced-by-IdP flag is opt-in per provider and must be exactly "true"', () => {
    const issuer = `https://login.microsoftonline.com/${randomUUID()}/v2.0`;
    const env = { ...base, SBG_PUBLIC_URL: ORIGIN, SBG_OIDC_ENTRA_ISSUER: issuer, SBG_OIDC_ENTRA_CLIENT_ID: 'id', SBG_OIDC_ENTRA_CLIENT_SECRET: 's', SBG_OIDC_GOOGLE_CLIENT_ID: 'g', SBG_OIDC_GOOGLE_CLIENT_SECRET: 's' };
    const flags = (extra: Record<string, string>) => loadConfig({ ...env, ...extra }).console?.providers.map((p) => [p.id, p.mfaEnforcedByIdp]);
    expect(flags({})).toEqual([['entra', false], ['google', false]]);
    expect(flags({ SBG_OIDC_ENTRA_MFA_ENFORCED: 'true' })).toEqual([['entra', true], ['google', false]]);
    expect(flags({ SBG_OIDC_GOOGLE_MFA_ENFORCED: 'true' })).toEqual([['entra', false], ['google', true]]);
    expect(() => loadConfig({ ...env, SBG_OIDC_GOOGLE_MFA_ENFORCED: 'yes' })).toThrow(/SBG_OIDC_GOOGLE_MFA_ENFORCED/);
  });
});

describe('console API', () => {
  let idp: FakeIdp;
  let store: FakeConsoleStore;
  let app: FastifyInstance;
  let now: number;

  beforeAll(async () => {
    idp = await startFakeIdp();
  });
  afterAll(async () => {
    await idp.close();
  });

  beforeEach(async () => {
    now = Date.now();
    store = new FakeConsoleStore();
    store.now = () => now;
    const oidc = new OpenIdService([
      { id: 'generic', kind: 'generic', issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureIssuer: true },
    ]);
    app = buildServer({
      store: new FakeStore(),
      secretKey: randomBytes(32),
      now: () => now,
      limits: { consoleLoginPerMinute: 50 },
      console: { store, oidc, publicOrigin: ORIGIN },
    });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
  });

  async function startLogin(): Promise<{ location: string; state: string }> {
    const res = await app.inject({ method: 'GET', url: '/api/v1/console/auth/login?provider=generic' });
    expect(res.statusCode).toBe(302);
    const state = cookieValue(res, STATE_COOKIE);
    expect(state).not.toBeNull();
    return { location: String(res.headers.location), state: state ?? '' };
  }

  async function callback(path: string, state: string | null): Promise<LightMyRequestResponse> {
    return app.inject({ method: 'GET', url: path, headers: state === null ? {} : { cookie: `${STATE_COOKIE}=${state}` } });
  }

  async function login(user: FakeUser): Promise<string> {
    const { location, state } = await startLogin();
    const res = await callback(idp.authorize(location, user), state);
    expect(res.statusCode, String(res.headers.location)).toBe(302);
    expect(res.headers.location).toBe('/');
    const session = cookieValue(res, SESSION_COOKIE);
    if (session === null) throw new Error('no session cookie');
    return session;
  }

  const asAdmin = (session: string, extra: Record<string, string> = {}) => ({ cookie: `${SESSION_COOKIE}=${session}`, ...extra });

  async function sessionFor(role: Role, opts: { mfa?: boolean; tenant?: string } = {}): Promise<string> {
    const email = `${role}-${randomUUID().slice(0, 8)}@corp.example.test`;
    store.invite(opts.tenant ?? A, idp.issuer, email, role);
    return login({ sub: randomUUID(), email, emailVerified: true, ...(opts.mfa === true ? { amr: ['pwd', 'mfa'] } : {}) });
  }

  describe('login', () => {
    it('lists configured providers', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/auth/providers' });
      expect(res.json()).toEqual({ providers: ['generic'] });
    });

    it('redirects to the IdP with PKCE S256, state, nonce and the public redirect_uri', async () => {
      const { location } = await startLogin();
      const u = new URL(location);
      expect(u.origin).toBe(idp.issuer);
      expect(u.searchParams.get('code_challenge_method')).toBe('S256');
      expect(u.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/v1/console/auth/callback`);
      expect(u.searchParams.get('state')?.length).toBeGreaterThanOrEqual(16);
      expect(u.searchParams.get('nonce')?.length).toBeGreaterThanOrEqual(16);
      expect(u.searchParams.get('scope')).toBe('openid email profile');
    });

    it('state cookie is __Host-, HttpOnly, Secure, SameSite=Lax and short-lived', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/auth/login?provider=generic' });
      const line = setCookies(res).find((c) => c.startsWith(STATE_COOKIE));
      expect(line).toMatch(/; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=600$/);
    });

    it('rejects an unknown provider', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/auth/login?provider=google' });
      expect(res.statusCode).toBe(400);
    });

    it('claims an invite on first login, sets a Strict session cookie and audits the login', async () => {
      const admin = store.invite(A, idp.issuer, 'Owner@Corp.example.test', 'owner');
      const { location, state } = await startLogin();
      const res = await callback(idp.authorize(location, { sub: 'sub-1', email: 'owner@corp.example.test', emailVerified: true, amr: ['mfa'] }), state);
      expect(res.headers.location).toBe('/');
      const line = setCookies(res).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
      expect(line).toMatch(/; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=28800$/);
      expect(setCookies(res).some((c) => c.startsWith(`${STATE_COOKIE}=;`))).toBe(true);
      expect(admin.sub).toBe('sub-1');
      expect(store.auditLog).toContainEqual(expect.objectContaining({ tenantId: A, actor: `admin:${admin.adminId}`, action: 'console.login_mfa', target: 'mfa:amr' }));
      const stored = [...store.sessions.values()][0];
      expect(stored?.mfa).toBe(true);
      // Only the hash is stored.
      expect([...store.sessions.keys()][0]).not.toContain(Buffer.from(cookieValue(res, SESSION_COOKIE) ?? '', 'base64url').toString('hex'));
    });

    it('a bound identity logs in by sub even if the e-mail changed', async () => {
      store.invite(A, idp.issuer, 'old@corp.example.test', 'viewer', 'sub-2');
      const session = await login({ sub: 'sub-2', email: 'new@corp.example.test', emailVerified: true });
      const me = await app.inject({ method: 'GET', url: '/api/v1/console/me', headers: asAdmin(session) });
      expect(me.json()).toMatchObject({ email: 'old@corp.example.test', role: 'viewer' });
    });

    it('unknown identities and unverified e-mails are not authorized', async () => {
      store.invite(A, idp.issuer, 'pending@corp.example.test', 'owner');
      for (const user of [
        { sub: 'x1', email: 'stranger@corp.example.test', emailVerified: true },
        { sub: 'x2', email: 'pending@corp.example.test', emailVerified: false },
        { sub: 'x3', email: 'pending@corp.example.test' },
      ]) {
        const { location, state } = await startLogin();
        const res = await callback(idp.authorize(location, user), state);
        expect(res.headers.location).toBe('/login?error=not_authorized');
        expect(cookieValue(res, SESSION_COOKIE)).toBeNull();
      }
      expect(store.admins[0]?.sub).toBeNull();
      expect(store.sessions.size).toBe(0);
    });

    it('fails closed on missing/forged state cookie, state mismatch, nonce mismatch, IdP error and expiry', async () => {
      store.invite(A, idp.issuer, 'o@corp.example.test', 'owner');
      const user = { sub: 's', email: 'o@corp.example.test', emailVerified: true };
      const cases: (() => Promise<LightMyRequestResponse>)[] = [
        async () => {
          const { location } = await startLogin();
          return callback(idp.authorize(location, user), null);
        },
        async () => {
          const { location } = await startLogin();
          return callback(idp.authorize(location, user), randomBytes(80).toString('base64url'));
        },
        async () => {
          const first = await startLogin();
          const second = await startLogin();
          return callback(idp.authorize(first.location, user), second.state);
        },
        async () => {
          const { location, state } = await startLogin();
          return callback(idp.authorize(location, user, { state: 'x'.repeat(43) }), state);
        },
        async () => {
          const { location, state } = await startLogin();
          return callback(idp.authorize(location, user, { nonce: 'n'.repeat(43) }), state);
        },
        async () => {
          const { state } = await startLogin();
          return callback('/api/v1/console/auth/callback?error=access_denied&state=x', state);
        },
        async () => {
          const { location, state } = await startLogin();
          now += 11 * 60 * 1000;
          return callback(idp.authorize(location, user), state);
        },
      ];
      for (const [i, run] of cases.entries()) {
        const res = await run();
        expect(res.headers.location, `case ${i}`).toBe('/login?error=login_failed');
        expect(cookieValue(res, SESSION_COOKIE), `case ${i}`).toBeNull();
      }
      expect(store.sessions.size).toBe(0);
    });

    it('rate-limits login attempts per IP', async () => {
      const limited = buildServer({
        store: new FakeStore(),
        secretKey: randomBytes(32),
        limits: { consoleLoginPerMinute: 2 },
        console: { store, oidc: new OpenIdService([]), publicOrigin: ORIGIN },
      });
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await limited.inject({ method: 'GET', url: '/api/v1/console/auth/login?provider=generic' })).headers.location);
      expect(codes[2]).toBe('/login?error=rate_limited');
      await limited.close();
    });
  });

  describe('MFA enforced by the IdP (ADR-0006)', () => {
    it('a provider flagged as MFA-enforcing grants write without amr, and the audit records the source', async () => {
      const enforced = buildServer({
        store: new FakeStore(),
        secretKey: randomBytes(32),
        console: {
          store,
          oidc: new OpenIdService([
            { id: 'generic', kind: 'generic', issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureIssuer: true, mfaEnforcedByIdp: true },
          ]),
          publicOrigin: ORIGIN,
        },
      });
      const admin = store.invite(A, idp.issuer, 'idp-mfa@corp.example.test', 'admin');
      const start = await enforced.inject({ method: 'GET', url: '/api/v1/console/auth/login?provider=generic' });
      const cb = await enforced.inject({
        method: 'GET',
        url: idp.authorize(String(start.headers.location), { sub: 'idp-mfa', email: 'idp-mfa@corp.example.test', emailVerified: true }),
        headers: { cookie: `${STATE_COOKIE}=${cookieValue(start, STATE_COOKIE) ?? ''}` },
      });
      const session = cookieValue(cb, SESSION_COOKIE) ?? '';
      expect(store.auditLog).toContainEqual(expect.objectContaining({ tenantId: A, actor: `admin:${admin.adminId}`, action: 'console.login_mfa', target: 'mfa:idp_policy' }));
      const put = await enforced.inject({
        method: 'PUT',
        url: '/api/v1/console/policy',
        headers: asAdmin(session, { origin: ORIGIN }),
        payload: { expectedVersion: 0, policy: DEFAULT_POLICY },
      });
      expect(put.statusCode).toBe(200);
      await enforced.close();
    });

    it('without the flag the same login stays read-only; amr logins record mfa:amr', async () => {
      await sessionFor('admin');
      expect(store.auditLog.at(-1)).toMatchObject({ action: 'console.login', target: '' });
      await sessionFor('admin', { mfa: true });
      expect(store.auditLog.at(-1)).toMatchObject({ action: 'console.login_mfa', target: 'mfa:amr' });
    });
  });

  describe('sessions', () => {
    it('/me requires a valid session', async () => {
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/me' })).statusCode).toBe(401);
      const bogus = await app.inject({ method: 'GET', url: '/api/v1/console/me', headers: asAdmin(randomBytes(32).toString('base64url')) });
      expect(bogus.statusCode).toBe(401);
      expect(setCookies(bogus).some((c) => c.startsWith(`${SESSION_COOKIE}=;`))).toBe(true);
      const session = await sessionFor('viewer');
      const me = await app.inject({ method: 'GET', url: '/api/v1/console/me', headers: asAdmin(session) });
      expect(me.statusCode).toBe(200);
      expect(me.json()).toMatchObject({ role: 'viewer', mfa: false, permissions: ['events:read', 'devices:read', 'reports:read', 'audit:read', 'policy:read'] });
    });

    it('expires after 8 hours', async () => {
      const session = await sessionFor('viewer');
      now += 8 * 60 * 60 * 1000 + 1;
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/me', headers: asAdmin(session) })).statusCode).toBe(401);
    });

    it('logout revokes the session (same-origin only)', async () => {
      const session = await sessionFor('admin');
      const cross = await app.inject({ method: 'POST', url: '/api/v1/console/auth/logout', headers: asAdmin(session, { origin: 'https://evil.example' }) });
      expect(cross.statusCode).toBe(403);
      const res = await app.inject({ method: 'POST', url: '/api/v1/console/auth/logout', headers: asAdmin(session, { origin: ORIGIN }) });
      expect(res.statusCode).toBe(204);
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/me', headers: asAdmin(session) })).statusCode).toBe(401);
    });

    it('a role change applies to existing sessions', async () => {
      const session = await sessionFor('admin', { mfa: true });
      const admin = store.admins[0];
      if (admin === undefined) throw new Error('no admin');
      admin.role = 'viewer';
      const res = await app.inject({
        method: 'PUT',
        url: '/api/v1/console/policy',
        headers: asAdmin(session, { origin: ORIGIN }),
        payload: { expectedVersion: 0, policy: DEFAULT_POLICY },
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('policy (acceptance: viewer gets 403)', () => {
    const put = (session: string, body: unknown, origin: string | null = ORIGIN) =>
      app.inject({ method: 'PUT', url: '/api/v1/console/policy', headers: asAdmin(session, origin === null ? {} : { origin }), payload: body as object });

    it('every role can read; an absent policy reads as the default at version 0', async () => {
      for (const role of ['viewer', 'admin', 'owner'] as const) {
        const res = await app.inject({ method: 'GET', url: '/api/v1/console/policy', headers: asAdmin(await sessionFor(role)) });
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ version: 0, policy: DEFAULT_POLICY, updatedAt: null, updatedBy: null });
      }
    });

    it('viewer gets 403 on policy write, even with MFA', async () => {
      const res = await put(await sessionFor('viewer', { mfa: true }), { expectedVersion: 0, policy: DEFAULT_POLICY });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'forbidden' });
      expect(store.policies.size).toBe(0);
    });

    it('admin without MFA gets 403 mfa_required', async () => {
      const res = await put(await sessionFor('admin'), { expectedVersion: 0, policy: DEFAULT_POLICY });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toMatchObject({ error: 'mfa_required' });
    });

    it('admin with MFA writes a new version, audited; stale version -> 409', async () => {
      const session = await sessionFor('admin', { mfa: true });
      const policy = { ...DEFAULT_POLICY, mode: 'monitor_only' as const };
      const ok = await put(session, { expectedVersion: 0, policy });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toEqual({ version: 1, changes: ['mode'] });
      expect(store.auditLog.at(-1)).toMatchObject({ tenantId: A, action: 'policy.update', target: 'v1:mode' });
      const read = await app.inject({ method: 'GET', url: '/api/v1/console/policy', headers: asAdmin(session) });
      expect(read.json()).toMatchObject({ version: 1, policy: { ...policy, version: 1 } });
      expect(read.json<{ updatedBy: string }>().updatedBy).toMatch(/^admin-.*@corp\.example\.test$/);
      expect((await put(session, { expectedVersion: 0, policy })).statusCode).toBe(409);
    });

    it('S4-01: history lists versions with actor and changed sections; viewers can read it', async () => {
      const owner = await sessionFor('owner', { mfa: true });
      const base = { ...DEFAULT_POLICY };
      expect((await put(owner, { expectedVersion: 0, policy: { ...base, mode: 'monitor_only' } })).json()).toEqual({ version: 1, changes: ['mode'] });
      const v2 = {
        ...base,
        mode: 'monitor_only' as const,
        dlp: { ...base.dlp, actions: { ...base.dlp.actions, tckn: 'block' as const }, allowedAiTools: ['chatgpt'] },
        clickfix: { enabled: true, action: 'warn' as const },
      };
      expect((await put(owner, { expectedVersion: 1, policy: v2 })).json()).toEqual({ version: 2, changes: ['dlp', 'clickfix'] });
      const viewer = await sessionFor('viewer');
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/policy/history', headers: asAdmin(viewer) });
      expect(res.statusCode).toBe(200);
      const entries = res.json<{ entries: { version: number; actor: string; changes: string[] }[] }>().entries;
      expect(entries.map((e) => [e.version, e.changes])).toEqual([
        [2, ['dlp', 'clickfix']],
        [1, ['mode']],
      ]);
      expect(entries[0]?.actor).toMatch(/^owner-/);
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/policy/history' })).statusCode).toBe(401);
    });

    it('S4-01: saving without changes creates no version; blocklistVersion is server-managed', async () => {
      const owner = await sessionFor('owner', { mfa: true });
      const same = await put(owner, { expectedVersion: 0, policy: DEFAULT_POLICY });
      expect(same.json()).toEqual({ version: 0, changes: [] });
      expect(store.policies.size).toBe(0);
      const tampered = { ...DEFAULT_POLICY, mode: 'monitor_only' as const, phishing: { enabled: true, blocklistVersion: 'attacker' } };
      expect((await put(owner, { expectedVersion: 0, policy: tampered })).json()).toEqual({ version: 1, changes: ['mode'] });
      const read = await app.inject({ method: 'GET', url: '/api/v1/console/policy', headers: asAdmin(owner) });
      expect(read.json<{ policy: { phishing: { blocklistVersion: string } } }>().policy.phishing.blocklistVersion).toBe(DEFAULT_POLICY.phishing.blocklistVersion);
    });

    it('S4-01: rejects invalid domains, unknown AI tools, non-https notice URLs and empty IdP lists', async () => {
      const owner = await sessionFor('owner', { mfa: true });
      const p = DEFAULT_POLICY;
      const bad = [
        { ...p, password: { ...p.password, idpDomains: ['https://login.example.com/path'] } },
        { ...p, password: { ...p.password, allowDomains: ['intranet.example.com', 'intranet.example.com'] } },
        { ...p, password: { ...p.password, idpDomains: [] } },
        { ...p, dlp: { ...p.dlp, allowedAiTools: ['not-a-catalog-tool'] } },
        { ...p, privacyNoticeUrl: 'http://example.com/kvkk' },
      ];
      for (const [i, policy] of bad.entries()) expect((await put(owner, { expectedVersion: 0, policy })).statusCode, `case ${i}`).toBe(400);
      expect(store.policies.size).toBe(0);
      const ok = { ...p, password: { ...p.password, enabled: false, idpDomains: [] }, privacyNoticeUrl: 'https://example.com/kvkk' };
      expect((await put(owner, { expectedVersion: 0, policy: ok })).statusCode).toBe(200);
    });

    it('rejects invalid bodies and cross-site writes', async () => {
      const session = await sessionFor('owner', { mfa: true });
      expect((await put(session, { expectedVersion: 0, policy: { ...DEFAULT_POLICY, extra: 1 } })).statusCode).toBe(400);
      expect((await put(session, { expectedVersion: 0, policy: DEFAULT_POLICY, tenantId: B })).statusCode).toBe(400);
      expect((await put(session, { expectedVersion: 0, policy: DEFAULT_POLICY }, null)).statusCode).toBe(403);
      expect((await put(session, { expectedVersion: 0, policy: DEFAULT_POLICY }, 'https://evil.example')).statusCode).toBe(403);
      const sfs = await app.inject({
        method: 'PUT',
        url: '/api/v1/console/policy',
        headers: asAdmin(session, { origin: ORIGIN, 'sec-fetch-site': 'same-site' }),
        payload: { expectedVersion: 0, policy: DEFAULT_POLICY },
      });
      expect(sfs.statusCode).toBe(403);
      expect(store.policies.size).toBe(0);
    });
  });

  describe('events', () => {
    function addEvent(tenantId: string, e: Partial<Event> & { ts: string }): Event {
      const event: Event = { id: randomUUID(), type: 'dlp', ...e };
      store.events.push({ tenantId, userEmail: 'user@corp.example.test', event });
      return event;
    }

    it('lists only the session tenant events, newest first, without extension details', async () => {
      addEvent(A, { ts: '2026-11-20T10:00:00.000Z', domain: 'chatgpt.com', counts: { tckn: 2 }, action: 'warn' });
      addEvent(A, {
        ts: '2026-11-21T10:00:00.000Z',
        type: 'extension_inventory',
        extensions: [{ id: 'abc', name: '<img src=x onerror=alert(1)>', version: '1', permissions: [], installType: 'normal' }],
      });
      addEvent(B, { ts: '2026-11-22T10:00:00.000Z', domain: 'b-only.example' });
      const session = await sessionFor('viewer');
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/events', headers: asAdmin(session) });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ events: Record<string, unknown>[] }>();
      expect(body.events.map((e) => e['type'])).toEqual(['extension_inventory', 'dlp']);
      expect(body.events[0]).toMatchObject({ extensionCount: 1 });
      expect(body.events[0]).not.toHaveProperty('extensions');
      expect(JSON.stringify(body)).not.toContain('b-only.example');
    });

    it('ignores any tenant id in the query string', async () => {
      addEvent(B, { ts: '2026-11-22T10:00:00.000Z' });
      const res = await app.inject({ method: 'GET', url: `/api/v1/console/events?tenantId=${B}`, headers: asAdmin(await sessionFor('owner')) });
      expect(res.statusCode).toBe(400);
    });

    it('paginates with a (ts, id) cursor and filters by type', async () => {
      for (let i = 0; i < 5; i++) addEvent(A, { ts: `2026-11-2${i}T10:00:00.000Z`, type: i % 2 === 0 ? 'dlp' : 'clickfix' });
      const session = await sessionFor('viewer');
      const first = await app.inject({ method: 'GET', url: '/api/v1/console/events?limit=2', headers: asAdmin(session) });
      const p1 = first.json<{ events: { ts: string }[]; next: { beforeTs: string; beforeId: string } | null }>();
      expect(p1.events.map((e) => e.ts.slice(8, 10))).toEqual(['24', '23']);
      expect(p1.next).not.toBeNull();
      const second = await app.inject({
        method: 'GET',
        url: `/api/v1/console/events?limit=2&beforeTs=${p1.next?.beforeTs ?? ''}&beforeId=${p1.next?.beforeId ?? ''}`,
        headers: asAdmin(session),
      });
      expect(second.json<{ events: { ts: string }[] }>().events.map((e) => e.ts.slice(8, 10))).toEqual(['22', '21']);
      const dlp = await app.inject({ method: 'GET', url: '/api/v1/console/events?type=dlp', headers: asAdmin(session) });
      expect(dlp.json<{ events: unknown[]; next: unknown }>()).toMatchObject({ next: null });
      expect(dlp.json<{ events: unknown[] }>().events).toHaveLength(3);
      for (const bad of ['limit=0', 'limit=201', 'type=nope', `beforeTs=2026-11-20T10:00:00.000Z`]) {
        expect((await app.inject({ method: 'GET', url: `/api/v1/console/events?${bad}`, headers: asAdmin(session) })).statusCode, bad).toBe(400);
      }
    });

    it('requires a session', async () => {
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/events' })).statusCode).toBe(401);
    });
  });

  describe('drill results (ADR-0013)', () => {
    const campaign = '0b6d1d5e-3c1f-4b8e-9a51-6f3a7e2d9c10';
    const row = { campaign, scenario: 'login' as const, firstSeen: new Date('2026-11-20T10:00:00.000Z'), shown: 12, failed: 3, closed: 5 };

    it('every role reads its own tenant counts; drill events never appear in the event list', async () => {
      store.drills.set(A, [row]);
      store.drills.set(B, [{ ...row, shown: 99 }]);
      store.events.push({
        tenantId: A,
        userEmail: 'user@corp.example.test',
        event: { id: randomUUID(), type: 'drill', ts: '2026-11-20T10:00:00.000Z', drill: { campaign, scenario: 'login', outcome: 'failed' } },
      });
      const session = await sessionFor('viewer');
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/drills', headers: asAdmin(session) });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ rows: [{ ...row, firstSeen: '2026-11-20T10:00:00.000Z' }] });
      const events = await app.inject({ method: 'GET', url: '/api/v1/console/events', headers: asAdmin(session) });
      expect(events.json<{ events: unknown[] }>().events).toEqual([]);
      const filtered = await app.inject({ method: 'GET', url: '/api/v1/console/events?type=drill', headers: asAdmin(session) });
      expect(filtered.json<{ events: unknown[] }>().events).toEqual([]);
    });

    it('rejects query parameters (incl. a tenant id) and requires a session', async () => {
      const session = await sessionFor('owner');
      expect((await app.inject({ method: 'GET', url: `/api/v1/console/drills?tenantId=${B}`, headers: asAdmin(session) })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/drills' })).statusCode).toBe(401);
    });
  });

  describe('TOTP second factor (ADR-0007)', () => {
    const MFA = '/api/v1/console/mfa';
    const post = (session: string, path: string, payload?: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: `${MFA}${path}`, headers: asAdmin(session, { origin: ORIGIN }), ...(payload === undefined ? {} : { payload }) });
    const status = async (session: string) => (await app.inject({ method: 'GET', url: MFA, headers: asAdmin(session) })).json();
    const putPolicy = (session: string) =>
      app.inject({ method: 'PUT', url: '/api/v1/console/policy', headers: asAdmin(session, { origin: ORIGIN }), payload: { expectedVersion: 0, policy: DEFAULT_POLICY } });

    async function enroll(session: string): Promise<{ secret: Buffer; recoveryCodes: string[] }> {
      const setup = await post(session, '/setup');
      expect(setup.statusCode).toBe(200);
      expect(setup.headers['cache-control']).toBe('no-store');
      const secret = base32Decode(setup.json<{ secret: string }>().secret) ?? Buffer.alloc(0);
      const confirm = await post(session, '/confirm', { code: totpAt(secret, stepOf(now)) });
      expect(confirm.statusCode).toBe(200);
      return { secret, recoveryCodes: confirm.json<{ recoveryCodes: string[] }>().recoveryCodes };
    }

    it('an admin without IdP MFA enrolls, the same session becomes MFA and can write the policy', async () => {
      const session = await sessionFor('admin');
      expect(await status(session)).toEqual({ enrolled: false, sessionMfa: false, canEnroll: true, recoveryCodesLeft: 0 });
      expect((await putPolicy(session)).json()).toMatchObject({ error: 'mfa_required' });

      const setup = await post(session, '/setup');
      const body = setup.json<{ secret: string; otpauthUri: string }>();
      expect(body.otpauthUri).toContain(`secret=${body.secret}`);
      // Wrong code: rejected, session unchanged.
      expect((await post(session, '/confirm', { code: '000000' })).json()).toMatchObject({ error: 'invalid_code' });
      const secret = base32Decode(body.secret) ?? Buffer.alloc(0);
      const confirm = await post(session, '/confirm', { code: totpAt(secret, stepOf(now)) });
      expect(confirm.statusCode).toBe(200);
      expect(confirm.json<{ recoveryCodes: string[] }>().recoveryCodes).toHaveLength(10);
      expect(await status(session)).toEqual({ enrolled: true, sessionMfa: true, canEnroll: false, recoveryCodesLeft: 10 });
      expect((await putPolicy(session)).statusCode).toBe(200);
      expect(store.auditLog.map((r) => r.action)).toContain('mfa.enroll');
      // The secret is stored sealed, never in clear.
      const stored = [...store.totp.values()][0];
      expect(stored?.secretEnc.includes(secret)).toBe(false);
      // A confirmed authenticator cannot be overwritten.
      expect((await post(session, '/setup')).statusCode).toBe(409);
    });

    it('a later login steps up with a code; the same code cannot be replayed', async () => {
      const email = `stepup-${randomUUID().slice(0, 8)}@gmail.example`;
      store.invite(A, idp.issuer, email, 'owner');
      const user = { sub: randomUUID(), email, emailVerified: true };
      const first = await login(user);
      const { secret } = await enroll(first);

      now += 60_000;
      const second = await login(user);
      expect(await status(second)).toMatchObject({ enrolled: true, sessionMfa: false });
      const code = totpAt(secret, stepOf(now));
      expect((await post(second, '/verify', { code })).statusCode).toBe(204);
      expect(await status(second)).toMatchObject({ sessionMfa: true });
      expect(store.auditLog.at(-1)).toMatchObject({ action: 'console.mfa_stepup', target: 'mfa:totp' });

      const third = await login(user);
      expect((await post(third, '/verify', { code })).json()).toMatchObject({ error: 'invalid_code' });
      expect(await status(third)).toMatchObject({ sessionMfa: false });
    });

    it('recovery codes work once, case- and dash-insensitively', async () => {
      const email = `rec-${randomUUID().slice(0, 8)}@gmail.example`;
      store.invite(A, idp.issuer, email, 'admin');
      const user = { sub: randomUUID(), email, emailVerified: true };
      const { recoveryCodes } = await enroll(await login(user));
      const code = recoveryCodes[3] ?? '';
      const s2 = await login(user);
      expect((await post(s2, '/verify', { recoveryCode: code.toUpperCase().replace('-', '') })).statusCode).toBe(204);
      expect(await status(s2)).toMatchObject({ sessionMfa: true, recoveryCodesLeft: 9 });
      expect(store.auditLog.at(-1)).toMatchObject({ target: 'mfa:recovery' });
      const s3 = await login(user);
      expect((await post(s3, '/verify', { recoveryCode: code })).statusCode).toBe(400);
    });

    it('enrollment needs a fresh login; verify is rate-limited per admin; reset needs MFA', async () => {
      const session = await sessionFor('admin');
      now += 16 * 60_000;
      expect(await status(session)).toMatchObject({ canEnroll: false });
      expect((await post(session, '/setup')).json()).toMatchObject({ error: 'reauth_required' });
      expect((await post(session, '/verify', { code: '123456' })).statusCode).toBe(409);
      expect((await post(session, '/reset')).json()).toMatchObject({ error: 'mfa_required' });

      const fresh = await sessionFor('admin');
      await enroll(fresh);
      const codes: number[] = [];
      // 1 attempt was used by /confirm; 4 more wrong ones are allowed, then 429.
      for (let i = 0; i < 5; i++) codes.push((await post(fresh, '/verify', { code: '000000' })).statusCode);
      expect(codes).toEqual([400, 400, 400, 400, 429]);
      expect((await post(fresh, '/reset')).statusCode).toBe(204);
      expect(await status(fresh)).toMatchObject({ enrolled: false });
    });

    it('rejects malformed bodies, cross-origin posts and missing sessions; tenants are isolated', async () => {
      const session = await sessionFor('viewer');
      for (const bad of [{}, { code: '12345' }, { code: 123456 }, { code: '123456', extra: 1 }, { recoveryCode: 'x' }]) {
        expect((await post(session, '/verify', bad)).statusCode, JSON.stringify(bad)).toBe(400);
      }
      const cross = await app.inject({ method: 'POST', url: `${MFA}/setup`, headers: asAdmin(session, { origin: 'https://evil.example' }) });
      expect(cross.statusCode).toBe(403);
      expect((await app.inject({ method: 'GET', url: MFA })).statusCode).toBe(401);
      // An admin of tenant B never sees tenant A's authenticator.
      const a = await sessionFor('admin');
      await enroll(a);
      const b = await sessionFor('admin', { tenant: B });
      expect(await status(b)).toMatchObject({ enrolled: false });
    });
  });

  describe('Shadow AI report (S4-03)', () => {
    const URL_ = '/api/v1/console/reports/shadow-ai.pdf';

    it('any role downloads a PDF for its own tenant; the download is audited', async () => {
      store.reports.set(A, {
        tenantName: 'Alpha A.Ş.',
        policy: null,
        devices: 3,
        users: 2,
        aiUsage: [{ tool: 'chatgpt', users: 2, visits: 10 }],
        dlp: [{ tool: 'chatgpt', type: 'card', count: 1 }],
        dlpActions: [{ key: 'monitor', count: 1 }],
        extensions: [],
        clickfix: { total: 0, domains: [] },
        passwordReuse: { total: 0, domains: [] },
      });
      const res = await app.inject({ method: 'GET', url: `${URL_}?from=2026-11-01&to=2026-11-14&lang=en`, headers: asAdmin(await sessionFor('viewer')) });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe('attachment; filename="shadow-ai-report_2026-11-01_2026-11-14.pdf"');
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
      expect(store.reportCalls).toEqual([{ tenantId: A, range: { from: '2026-11-01', to: '2026-11-14' } }]);
      expect(store.auditLog.at(-1)).toMatchObject({ tenantId: A, action: 'report.download', target: 'shadow-ai:2026-11-01..2026-11-14' });
    });

    it('defaults to the last 14 days in Turkish', async () => {
      now = Date.parse('2026-11-24T10:00:00.000Z');
      const res = await app.inject({ method: 'GET', url: URL_, headers: asAdmin(await sessionFor('admin')) });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="golge-ai-raporu_2026-11-11_2026-11-24.pdf"');
    });

    it('rejects bad ranges, unknown params and missing sessions; rate-limits per admin', async () => {
      now = Date.parse('2026-11-24T10:00:00.000Z');
      const session = await sessionFor('owner');
      for (const bad of ['from=2026-01-01&to=2026-11-24', 'to=2026-12-01', 'lang=de', `tenantId=${B}`, 'from=x']) {
        expect((await app.inject({ method: 'GET', url: `${URL_}?${bad}`, headers: asAdmin(session) })).statusCode, bad).toBe(400);
      }
      expect(store.reportCalls).toHaveLength(0);
      expect((await app.inject({ method: 'GET', url: URL_ })).statusCode).toBe(401);
      const codes: number[] = [];
      for (let i = 0; i < 7; i++) codes.push((await app.inject({ method: 'GET', url: URL_, headers: asAdmin(session) })).statusCode);
      expect(codes).toEqual([200, 200, 200, 200, 200, 200, 429]);
    });
  });

  describe('KVKK evidence pack (ADR-0012)', () => {
    const URL_ = '/api/v1/console/reports/kvkk.pdf';

    it('owner and admin download their own tenant pack; viewers are refused; the download is audited', async () => {
      store.compliance.set(A, {
        tenantName: 'Alpha A.Ş.',
        policy: null,
        devices: { active: 2, quiet: 0, stale: 1, revoked: 0 },
        reportingDevices: 2,
        policyChanges: [{ version: 2, ts: new Date('2026-11-10T08:00:00Z'), actor: 'owner@alpha.example', changes: ['dlp'] }], policyChangedAfter: false,
        chainBrokenAt: null,
        events: [{ type: 'dlp', action: 'block', messaging: false, count: 1 }],
        dlp: [{ type: 'card', action: 'block', count: 1 }],
      });
      expect((await app.inject({ method: 'GET', url: URL_, headers: asAdmin(await sessionFor('viewer')) })).statusCode).toBe(403);
      expect(store.complianceCalls).toHaveLength(0);
      for (const role of ['owner', 'admin'] as const) {
        const res = await app.inject({ method: 'GET', url: `${URL_}?from=2026-11-01&to=2026-11-14&lang=en`, headers: asAdmin(await sessionFor(role)) });
        expect(res.statusCode, role).toBe(200);
        expect(res.headers['content-type']).toBe('application/pdf');
        expect(res.headers['content-disposition']).toBe('attachment; filename="kvkk-evidence-pack_2026-11-01_2026-11-14.pdf"');
        expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
      }
      expect(store.complianceCalls.every((c) => c.tenantId === A)).toBe(true);
      expect(store.auditLog.at(-1)).toMatchObject({ tenantId: A, action: 'report.download', target: 'kvkk:2026-11-01..2026-11-14' });
    });

    it('defaults to the last 30 days in Turkish and ignores a tenant id in the query', async () => {
      now = Date.parse('2026-11-25T10:00:00.000Z');
      const res = await app.inject({ method: 'GET', url: URL_, headers: asAdmin(await sessionFor('owner')) });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="kvkk-kanit-paketi_2026-10-27_2026-11-25.pdf"');
      expect((await app.inject({ method: 'GET', url: `${URL_}?tenantId=${B}`, headers: asAdmin(await sessionFor('owner')) })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: URL_ })).statusCode).toBe(401);
      expect(store.complianceCalls.map((c) => c.tenantId)).toEqual([A]);
    });
  });

  describe('plans and device revoke (ADR-0014)', () => {
    const DAY = 24 * 60 * 60_000;
    function device(tenantId: string, lastSeenAgoMs: number, revoked = false, userEmail: string | null = null): string {
      const id = randomUUID();
      store.devices.push({
        tenantId,
        id,
        userEmail,
        browser: 'edge',
        browserVersion: '142',
        extensionVersion: '0.1.0',
        os: 'win',
        enrolledAt: new Date(now - 60 * DAY),
        lastSeenAt: new Date(now - lastSeenAgoMs),
        revokedAt: revoked ? new Date(now - DAY) : null,
      });
      return id;
    }
    const plan = (endsInMs: number, seatLimit = 10) => ({
      name: 'standard' as const,
      seatLimit,
      startsAt: new Date(now - 100 * DAY),
      endsAt: new Date(now + endsInMs),
    });
    const getPlan = async (session: string) => app.inject({ method: 'GET', url: '/api/v1/console/plan', headers: asAdmin(session) });

    it('a tenant without a plan is unlimited; seats count devices seen in the last 30 days, not revoked', async () => {
      device(A, DAY);
      device(A, 29 * DAY);
      device(A, 31 * DAY);
      device(A, DAY, true);
      device(B, DAY);
      // One person on Chrome and Edge is one seat.
      device(A, DAY, false, 'ayse@corp.example.test');
      device(A, 2 * DAY, false, 'AYSE@corp.example.test');
      const res = await getPlan(await sessionFor('viewer'));
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        state: 'unlimited',
        plan: null,
        seatLimit: null,
        seatAllowance: null,
        activeSeats: 3,
        startsAt: null,
        endsAt: null,
        graceEndsAt: null,
      });
    });

    it('reports an active plan with its allowance, then grace, then expired', async () => {
      store.plans.set(A, plan(10 * DAY, 250));
      const session = await sessionFor('viewer');
      expect((await getPlan(session)).json()).toMatchObject({ state: 'active', plan: 'standard', seatLimit: 250, seatAllowance: 275 });
      store.plans.set(A, plan(-DAY));
      expect((await getPlan(session)).json()).toMatchObject({ state: 'grace' });
      const expired = plan(-15 * DAY);
      store.plans.set(A, expired);
      const body = (await getPlan(session)).json<{ state: string; graceEndsAt: string }>();
      expect(body.state).toBe('expired');
      expect(Date.parse(body.graceEndsAt)).toBe(expired.endsAt.getTime() + 14 * DAY);
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/plan' })).statusCode).toBe(401);
      expect((await app.inject({ method: 'GET', url: `/api/v1/console/plan?tenantId=${B}`, headers: asAdmin(session) })).statusCode).toBe(400);
    });

    it('after the grace period policy saves and report downloads are refused; reads keep working', async () => {
      store.plans.set(A, plan(-15 * DAY));
      const owner = await sessionFor('owner', { mfa: true });
      const save = await app.inject({
        method: 'PUT',
        url: '/api/v1/console/policy',
        headers: asAdmin(owner, { origin: ORIGIN }),
        payload: { expectedVersion: 0, policy: DEFAULT_POLICY },
      });
      expect(save.statusCode).toBe(403);
      expect(save.json()).toMatchObject({ error: 'plan_expired' });
      expect(store.policies.size).toBe(0);
      for (const url of ['/api/v1/console/reports/shadow-ai.pdf', '/api/v1/console/reports/kvkk.pdf']) {
        const res = await app.inject({ method: 'GET', url, headers: asAdmin(owner) });
        expect(res.statusCode, url).toBe(403);
        expect(res.json(), url).toMatchObject({ error: 'plan_expired' });
      }
      expect(store.reportCalls).toHaveLength(0);
      expect(store.complianceCalls).toHaveLength(0);
      for (const url of ['/api/v1/console/events', '/api/v1/console/devices', '/api/v1/console/policy', '/api/v1/console/audit']) {
        expect((await app.inject({ method: 'GET', url, headers: asAdmin(owner) })).statusCode, url).toBe(200);
      }
      // Other tenants are not affected.
      const other = await sessionFor('owner', { mfa: true, tenant: B });
      const saveB = await app.inject({
        method: 'PUT',
        url: '/api/v1/console/policy',
        headers: asAdmin(other, { origin: ORIGIN }),
        payload: { expectedVersion: 0, policy: DEFAULT_POLICY },
      });
      expect(saveB.statusCode).toBe(200);
    });

    it('admin with MFA revokes a device of its own tenant, audited; it then counts as revoked and frees the seat', async () => {
      const id = device(A, DAY);
      const session = await sessionFor('admin', { mfa: true });
      const revoke = (devId: string, s = session, extra: Record<string, string> = { origin: ORIGIN }) =>
        app.inject({ method: 'POST', url: `/api/v1/console/devices/${devId}/revoke`, headers: asAdmin(s, extra) });
      const res = await revoke(id);
      expect(res.statusCode).toBe(204);
      expect(store.auditLog.at(-1)).toMatchObject({ tenantId: A, action: 'device.revoke', target: id });
      expect((await getPlan(session)).json()).toMatchObject({ activeSeats: 0 });
      const list = await app.inject({ method: 'GET', url: '/api/v1/console/devices', headers: asAdmin(session) });
      expect(list.json<{ devices: { id: string; health: string }[] }>().devices.find((d) => d.id === id)?.health).toBe('revoked');
      // Already revoked, unknown, other tenant -> 404; bad id -> 400.
      expect((await revoke(id)).statusCode).toBe(404);
      expect((await revoke(randomUUID())).statusCode).toBe(404);
      const other = device(B, DAY);
      expect((await revoke(other)).statusCode).toBe(404);
      expect(store.devices.find((d) => d.id === other)?.revokedAt).toBeNull();
      expect((await revoke('not-a-uuid')).statusCode).toBe(400);
    });

    it('revoke needs devices:write, MFA and the console origin; it stays allowed after expiry', async () => {
      const id = device(A, DAY);
      const call = (s: string, extra: Record<string, string>) =>
        app.inject({ method: 'POST', url: `/api/v1/console/devices/${id}/revoke`, headers: asAdmin(s, extra) });
      expect((await call(await sessionFor('viewer', { mfa: true }), { origin: ORIGIN })).statusCode).toBe(403);
      const noMfa = await call(await sessionFor('admin'), { origin: ORIGIN });
      expect(noMfa.json()).toMatchObject({ error: 'mfa_required' });
      const owner = await sessionFor('owner', { mfa: true });
      expect((await call(owner, { origin: 'https://evil.example.test' })).statusCode).toBe(403);
      expect(store.devices.find((d) => d.id === id)?.revokedAt).toBeNull();
      store.plans.set(A, plan(-30 * DAY));
      expect((await call(owner, { origin: ORIGIN })).statusCode).toBe(204);
    });
  });

  describe('devices (S4-02)', () => {
    const MIN = 60_000;
    function addDevice(tenantId: string, lastSeenAgoMs: number | null, opts: { enrolledAgoMs?: number; revoked?: boolean; email?: string } = {}) {
      const id = randomUUID();
      store.devices.push({
        tenantId,
        id,
        userEmail: opts.email ?? `${id.slice(0, 6)}@corp.example.test`,
        browser: 'chrome',
        browserVersion: '142',
        extensionVersion: '0.1.0',
        os: 'win',
        enrolledAt: new Date(now - (opts.enrolledAgoMs ?? 30 * 24 * 60 * MIN)),
        lastSeenAt: lastSeenAgoMs === null ? null : new Date(now - lastSeenAgoMs),
        revokedAt: opts.revoked === true ? new Date(now - MIN) : null,
      });
      return id;
    }

    it('lists the session tenant devices worst-first with health and a tenant-wide summary', async () => {
      const active = addDevice(A, 2 * MIN);
      const quiet = addDevice(A, 20 * 60 * MIN);
      const stale = addDevice(A, 80 * 60 * MIN);
      const never = addDevice(A, null);
      const fresh = addDevice(A, null, { enrolledAgoMs: MIN });
      const revoked = addDevice(A, 2 * MIN, { revoked: true });
      addDevice(B, 2 * MIN, { email: 'b-only@corp.example.test' });
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/devices', headers: asAdmin(await sessionFor('viewer')) });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ devices: { id: string; health: string }[]; summary: Record<string, number>; next: unknown }>();
      expect(body.devices.map((d) => [d.id, d.health])).toEqual([
        [never, 'stale'],
        [stale, 'stale'],
        [quiet, 'quiet'],
        [active, 'active'],
        [fresh, 'active'],
        [revoked, 'revoked'],
      ]);
      expect(body.summary).toEqual({ stale: 2, quiet: 1, active: 2, revoked: 1 });
      expect(body.next).toBeNull();
      expect(JSON.stringify(body)).not.toContain('b-only');
    });

    it('pages through the whole list with a keyset cursor: same order, nothing twice, nothing missing', async () => {
      const expected = [
        addDevice(A, null),
        addDevice(A, 80 * 60 * MIN),
        addDevice(A, 20 * 60 * MIN),
        addDevice(A, 3 * MIN),
        addDevice(A, 2 * MIN),
        addDevice(A, 30 * MIN, { revoked: true }),
        addDevice(A, MIN, { revoked: true }),
      ];
      addDevice(B, 2 * MIN);
      const session = await sessionFor('viewer');
      type Page = { devices: { id: string }[]; summary: Record<string, number>; next: { afterRevoked: boolean; afterTs: string; afterId: string } | null };
      const seen: string[] = [];
      let url = '/api/v1/console/devices?limit=3';
      for (let pages = 0; pages < 10; pages++) {
        const res = await app.inject({ method: 'GET', url, headers: asAdmin(session) });
        expect(res.statusCode).toBe(200);
        const page = res.json<Page>();
        // The summary is tenant-wide on every page.
        expect(page.summary).toEqual({ stale: 2, quiet: 1, active: 2, revoked: 2 });
        seen.push(...page.devices.map((d) => d.id));
        if (page.next === null) break;
        expect(page.devices).toHaveLength(3);
        url = `/api/v1/console/devices?limit=3&afterRevoked=${String(page.next.afterRevoked)}&afterTs=${encodeURIComponent(page.next.afterTs)}&afterId=${page.next.afterId}`;
      }
      expect(seen).toEqual(expected);

      // The cursor works together with the health filter and never crosses into another tenant.
      const first = await app.inject({ method: 'GET', url: '/api/v1/console/devices?limit=1&health=revoked', headers: asAdmin(session) });
      const p1 = first.json<Page>();
      expect(p1.devices.map((d) => d.id)).toEqual([expected[5]]);
      const n = p1.next;
      if (n === null) throw new Error('expected a second page');
      const second = await app.inject({
        method: 'GET',
        url: `/api/v1/console/devices?limit=1&health=revoked&afterRevoked=${String(n.afterRevoked)}&afterTs=${encodeURIComponent(n.afterTs)}&afterId=${n.afterId}`,
        headers: asAdmin(session),
      });
      expect(second.json<Page>()).toMatchObject({ devices: [{ id: expected[6] }], next: null });
    });

    it('rejects a partial or malformed cursor and an out-of-range limit', async () => {
      const session = await sessionFor('viewer');
      const id = randomUUID();
      for (const bad of [
        'limit=0',
        'limit=501',
        'afterRevoked=false',
        `afterId=${id}`,
        `afterRevoked=false&afterTs=2026-11-30T10:00:00.000Z`,
        `afterRevoked=maybe&afterTs=2026-11-30T10:00:00.000Z&afterId=${id}`,
        `afterRevoked=false&afterTs=yesterday&afterId=${id}`,
        `afterRevoked=false&afterTs=2026-11-30T10:00:00.000Z&afterId=1`,
      ]) {
        expect((await app.inject({ method: 'GET', url: `/api/v1/console/devices?${bad}`, headers: asAdmin(session) })).statusCode, bad).toBe(400);
      }
    });

    it('filters by health, rejects unknown params, requires a session', async () => {
      addDevice(A, 2 * MIN);
      const staleId = addDevice(A, 100 * 60 * MIN);
      const session = await sessionFor('viewer');
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/devices?health=stale', headers: asAdmin(session) });
      const body = res.json<{ devices: { id: string }[]; summary: Record<string, number> }>();
      expect(body.devices.map((d) => d.id)).toEqual([staleId]);
      expect(body.summary).toEqual({ stale: 1, quiet: 0, active: 1, revoked: 0 });
      for (const bad of ['health=red', `tenantId=${B}`, 'offset=1']) {
        expect((await app.inject({ method: 'GET', url: `/api/v1/console/devices?${bad}`, headers: asAdmin(session) })).statusCode, bad).toBe(400);
      }
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/devices' })).statusCode).toBe(401);
    });

    it('never exposes device secrets or enrollment links', async () => {
      addDevice(A, MIN);
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/devices', headers: asAdmin(await sessionFor('owner')) });
      expect(Object.keys(res.json<{ devices: object[] }>().devices[0] ?? {}).sort()).toEqual(
        ['browser', 'browserVersion', 'enrolledAt', 'extensionVersion', 'health', 'id', 'lastSeenAt', 'os', 'userEmail'].sort(),
      );
    });
  });

  describe('audit log (PRD F8)', () => {
    it('a viewer sees what happened, not who the admins are or which role they hold (ADR-0024)', async () => {
      const session = await sessionFor('viewer');
      const owner = store.invite(A, idp.issuer, 'owner-hidden@corp.example.test', 'owner');
      await store.audit(A, `admin:${owner.adminId}`, 'policy.update', 'v2:mode');
      await store.audit(A, `admin:${owner.adminId}`, 'admin.invite', `${owner.adminId}:admin`);
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/audit', headers: asAdmin(session) });
      const entries = res.json<{ entries: { actorEmail: string | null; action: string; target: string }[] }>().entries;
      expect(entries.find((e) => e.action === 'policy.update')).toMatchObject({ actorEmail: null, target: 'v2:mode' });
      expect(entries.find((e) => e.action === 'admin.invite')).toMatchObject({ actorEmail: null, target: '' });
      expect(res.body).not.toContain('owner-hidden');
    });

    it('lists the session tenant entries newest first with the actor resolved; never another tenant', async () => {
      const session = await sessionFor('admin');
      const owner = store.invite(A, idp.issuer, 'owner-audit@corp.example.test', 'owner');
      await store.audit(A, 'operator', 'tenant.create', '');
      await store.audit(A, `admin:${owner.adminId}`, 'policy.update', 'v2:mode');
      await store.audit(A, 'admin:00000000-0000-0000-0000-000000000000', 'console.logout', '');
      await store.audit(B, 'operator', 'b-only.action', 'b-only');
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/audit', headers: asAdmin(session) });
      expect(res.statusCode).toBe(200);
      const body = res.json<{
        entries: { seq: number; actorKind: string; actorEmail: string | null; action: string; target: string }[];
        next: unknown;
        chainBrokenAt: number | null;
      }>();
      const mine = body.entries.filter((e) => ['tenant.create', 'policy.update', 'console.logout'].includes(e.action));
      expect(mine.map((e) => [e.action, e.actorKind, e.actorEmail, e.target])).toEqual([
        ['console.logout', 'admin', null, ''],
        ['policy.update', 'admin', 'owner-audit@corp.example.test', 'v2:mode'],
        ['tenant.create', 'operator', null, ''],
      ]);
      const seqs = body.entries.map((e) => e.seq);
      expect(seqs).toEqual([...seqs].sort((x, y) => y - x));
      expect(body.next).toBeNull();
      expect(body.chainBrokenAt).toBeNull();
      expect(JSON.stringify(body)).not.toContain('b-only');
    });

    it('pages with beforeSeq and reports a broken hash chain', async () => {
      const session = await sessionFor('admin');
      for (let i = 0; i < 5; i++) await store.audit(A, 'operator', `x.${String(i)}`, '');
      const first = await app.inject({ method: 'GET', url: '/api/v1/console/audit?limit=2', headers: asAdmin(session) });
      const p1 = first.json<{ entries: { seq: number }[]; next: { beforeSeq: number } | null }>();
      expect(p1.entries).toHaveLength(2);
      expect(p1.next).toEqual({ beforeSeq: p1.entries[1]?.seq });
      const cursor = String(p1.next?.beforeSeq);
      const second = await app.inject({ method: 'GET', url: `/api/v1/console/audit?limit=2&beforeSeq=${cursor}`, headers: asAdmin(session) });
      const p2 = second.json<{ entries: { seq: number }[] }>();
      expect(p2.entries).toHaveLength(2);
      expect(p2.entries.every((e) => e.seq < Number(cursor))).toBe(true);
      store.brokenChains.set(A, 3);
      // The verification is cached per tenant for a minute (it scans the whole chain).
      const cached = await app.inject({ method: 'GET', url: '/api/v1/console/audit', headers: asAdmin(session) });
      expect(cached.json<{ chainBrokenAt: number | null }>().chainBrokenAt).toBeNull();
      now += AUDIT_VERIFY_TTL_MS + 1;
      const broken = await app.inject({ method: 'GET', url: '/api/v1/console/audit', headers: asAdmin(session) });
      expect(broken.json<{ chainBrokenAt: number | null }>().chainBrokenAt).toBe(3);
    });

    it('verifies the chain once per tenant and minute however many pages are read (pentest review)', async () => {
      const session = await sessionFor('viewer');
      let calls = 0;
      const original = store.auditChainBrokenAt.bind(store);
      store.auditChainBrokenAt = async (tenantId: string) => {
        calls += 1;
        return original(tenantId);
      };
      for (let i = 0; i < 10; i++) await app.inject({ method: 'GET', url: '/api/v1/console/audit', headers: asAdmin(session) });
      expect(calls).toBe(1);
    });

    it('rejects unknown or invalid params and requires a session', async () => {
      const session = await sessionFor('viewer');
      for (const bad of ['limit=0', 'limit=201', 'beforeSeq=abc', 'beforeSeq=0', `tenantId=${B}`]) {
        expect((await app.inject({ method: 'GET', url: `/api/v1/console/audit?${bad}`, headers: asAdmin(session) })).statusCode, bad).toBe(400);
      }
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/audit' })).statusCode).toBe(401);
    });
  });

  describe('extensions (PRD F7/F8)', () => {
    function addExtension(
      tenantId: string,
      deviceId: string,
      extId: string,
      opts: { name?: string; version?: string; risk?: number | null; seenAgoMs?: number } = {},
    ) {
      store.extensions.push({
        tenantId,
        deviceId,
        extId,
        name: opts.name ?? `Ext ${extId}`,
        version: opts.version ?? '1.0.0',
        installType: 'normal',
        permissions: ['storage', '<all_urls>'],
        risk: opts.risk === undefined ? 10 : opts.risk,
        seenAt: new Date(now - (opts.seenAgoMs ?? 0)),
      });
    }

    it('aggregates per extension across the session tenant devices, highest risk first', async () => {
      const d1 = randomUUID();
      const d2 = randomUUID();
      addExtension(A, d1, 'aaaa', { risk: 20, version: '1.0.0', seenAgoMs: 60_000 });
      addExtension(A, d2, 'aaaa', { risk: 20, version: '1.1.0' });
      addExtension(A, d1, 'bbbb', { risk: 90 });
      addExtension(A, d1, 'cccc', { risk: null });
      addExtension(B, randomUUID(), 'b-only-ext', { risk: 100, name: 'b-only' });
      const res = await app.inject({ method: 'GET', url: '/api/v1/console/extensions', headers: asAdmin(await sessionFor('viewer')) });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ extensions: { extId: string; devices: number; version: string; risk: number | null }[]; truncated: boolean }>();
      expect(body.extensions.map((e) => [e.extId, e.risk, e.devices, e.version])).toEqual([
        ['bbbb', 90, 1, '1.0.0'],
        ['aaaa', 20, 2, '1.1.0'],
        ['cccc', null, 1, '1.0.0'],
      ]);
      expect(body.truncated).toBe(false);
      expect(JSON.stringify(body)).not.toContain('b-only');
      expect(Object.keys(body.extensions[0] ?? {}).sort()).toEqual(
        ['devices', 'extId', 'installType', 'lastSeenAt', 'name', 'permissions', 'risk', 'version'].sort(),
      );
    });

    it('rejects params and requires a session', async () => {
      const session = await sessionFor('viewer');
      expect((await app.inject({ method: 'GET', url: `/api/v1/console/extensions?tenantId=${B}`, headers: asAdmin(session) })).statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/api/v1/console/extensions' })).statusCode).toBe(401);
    });
  });
});

describe('device health thresholds (S4-02)', () => {
  const now = Date.parse('2026-11-24T12:00:00.000Z');
  const at = (agoMs: number) => new Date(now - agoMs);
  const enrolledAt = at(10 * DEVICE_STALE_MS);
  it('active < 15 min <= quiet < 72 h <= stale; revoked wins; never-seen counts from enrollment', () => {
    expect(deviceHealth({ lastSeenAt: at(0), enrolledAt, revokedAt: null }, now)).toBe('active');
    expect(deviceHealth({ lastSeenAt: at(DEVICE_ACTIVE_MS - 1), enrolledAt, revokedAt: null }, now)).toBe('active');
    expect(deviceHealth({ lastSeenAt: at(DEVICE_ACTIVE_MS), enrolledAt, revokedAt: null }, now)).toBe('quiet');
    expect(deviceHealth({ lastSeenAt: at(DEVICE_STALE_MS - 1), enrolledAt, revokedAt: null }, now)).toBe('quiet');
    expect(deviceHealth({ lastSeenAt: at(DEVICE_STALE_MS), enrolledAt, revokedAt: null }, now)).toBe('stale');
    expect(deviceHealth({ lastSeenAt: null, enrolledAt, revokedAt: null }, now)).toBe('stale');
    expect(deviceHealth({ lastSeenAt: null, enrolledAt: at(1000), revokedAt: null }, now)).toBe('active');
    expect(deviceHealth({ lastSeenAt: at(0), enrolledAt, revokedAt: at(0) }, now)).toBe('revoked');
    expect(DEVICE_ACTIVE_MS).toBe(15 * 60_000);
    expect(DEVICE_STALE_MS).toBe(72 * 3_600_000);
  });
});

describe('policy audit target (S4-01)', () => {
  it('round-trips and tolerates legacy or unknown sections', () => {
    expect(parsePolicyAuditTarget(policyAuditTarget(7, ['mode', 'dlp']))).toEqual({ version: 7, changes: ['mode', 'dlp'] });
    expect(parsePolicyAuditTarget('v4')).toEqual({ version: 4, changes: [] });
    expect(parsePolicyAuditTarget('v5:mode,bogus')).toEqual({ version: 5, changes: ['mode'] });
    for (const junk of ['', 'x1', 'v', 'v-1', 'v1234567890', 'vabc:mode', `v1:${'a,'.repeat(200)}`]) {
      expect(parsePolicyAuditTarget(junk), junk.slice(0, 20)).toBeNull();
    }
  });
});
