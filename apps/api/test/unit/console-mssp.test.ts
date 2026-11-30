// ADR-0023: MSSP multi-tenant console. Memberships of the session's own identity only, tenant switch
// (Origin check, 404 for foreign admin ids, new session, old one revoked, MFA not carried over unless
// it came from the IdP, same expiry, audit in both tenants, rate limit) and the customer overview.
import { randomBytes, randomUUID } from 'node:crypto';
import { DEFAULT_POLICY, type Event } from '@sbg/contracts';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, hashSessionToken, newSessionToken, readCookie } from '../../src/auth/console-session.js';
import type { OidcService } from '../../src/auth/oidc.js';
import type { Role } from '../../src/auth/rbac.js';
import { buildServer } from '../../src/server.js';
import { FakeConsoleStore } from '../helpers/fake-console-store.js';
import { FakeStore } from '../helpers/fake-store.js';

const ORIGIN = 'https://guard.example.test';
const ISSUER = 'https://idp.example.test';
const A = randomUUID();
const B = randomUUID();
const C = randomUUID();

const noOidc: OidcService = {
  providerIds: () => [],
  begin: () => Promise.reject(new Error('unused')),
  complete: () => Promise.reject(new Error('unused')),
};

function newCookie(res: LightMyRequestResponse): string | null {
  const raw = res.headers['set-cookie'];
  const lines = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  const line = lines.find((l) => l.startsWith(`${SESSION_COOKIE}=`));
  return line === undefined ? null : line;
}

describe('console MSSP API', () => {
  let store: FakeConsoleStore;
  let app: FastifyInstance;
  let now: number;

  beforeEach(async () => {
    now = Date.parse('2026-11-30T09:00:00.000Z');
    store = new FakeConsoleStore();
    store.now = () => now;
    store.tenantNames.set(A, 'Alfa A.Ş.');
    store.tenantNames.set(B, 'Beta Ltd.');
    store.tenantNames.set(C, 'Gama Holding');
    app = buildServer({
      store: new FakeStore(),
      secretKey: randomBytes(32),
      now: () => now,
      limits: { sessionSwitchPerMinute: 4, msspOverviewPerMinute: 3 },
      console: { store, oidc: noOidc, publicOrigin: ORIGIN },
    });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
  });

  /** One person (same issuer + sub) with an admin row in each of the given tenants. */
  function person(memberships: readonly (readonly [string, Role])[], sub = `sub-${randomUUID()}`) {
    const email = `staff-${randomUUID().slice(0, 6)}@mssp.example.test`;
    return memberships.map(([tenantId, role]) => store.invite(tenantId, ISSUER, email, role, sub));
  }

  async function session(adminId: string, tenantId: string, opts: { mfa?: boolean; idpMfa?: boolean; ttlMs?: number } = {}) {
    const token = newSessionToken();
    await store.createSession({
      idHash: hashSessionToken(token),
      tenantId,
      adminId,
      mfa: opts.mfa ?? opts.idpMfa ?? false,
      idpMfa: opts.idpMfa ?? false,
      expiresAt: new Date(now + (opts.ttlMs ?? 3_600_000)),
    });
    return { token, cookie: `${SESSION_COOKIE}=${token}` };
  }

  const switchTo = (cookie: string | null, adminId: unknown, origin: string | null = ORIGIN) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/console/session/switch',
      payload: JSON.stringify({ adminId }),
      headers: { 'content-type': 'application/json', ...(cookie === null ? {} : { cookie }), ...(origin === null ? {} : { origin }) },
    });
  const get = (url: string, cookie: string | null) => app.inject({ method: 'GET', url, headers: cookie === null ? {} : { cookie } });
  const tokenOf = (res: LightMyRequestResponse): string => {
    const line = newCookie(res);
    return line === null ? '' : (readCookie(line.split(';')[0], SESSION_COOKIE) ?? '');
  };

  it('every MSSP endpoint is 401 without a session', async () => {
    expect((await get('/api/v1/console/session/tenants', null)).statusCode).toBe(401);
    expect((await get('/api/v1/console/mssp/overview', null)).statusCode).toBe(401);
    expect((await switchTo(null, randomUUID())).statusCode).toBe(401);
    expect((await get('/api/v1/console/session/tenants', `${SESSION_COOKIE}=${newSessionToken()}`)).statusCode).toBe(401);
  });

  it('lists only the memberships of the session identity, the current one marked; no tenant ids', async () => {
    const [inA, inB] = person([[A, 'owner'], [B, 'viewer']]);
    person([[A, 'admin'], [C, 'owner']]); // another person, also in A
    store.invite(C, ISSUER, 'pending@mssp.example.test', 'owner'); // unbound invite: not a membership
    if (inA === undefined || inB === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A);
    const res = await get('/api/v1/console/session/tenants', s.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      tenants: [
        { adminId: inA.adminId, tenantName: 'Alfa A.Ş.', role: 'owner', current: true },
        { adminId: inB.adminId, tenantName: 'Beta Ltd.', role: 'viewer', current: false },
      ],
    });
    expect(res.body).not.toContain(A);
    expect(res.body).not.toContain(B);
    expect(res.body).not.toContain(C);
  });

  it('a different issuer with the same sub is a different identity', async () => {
    const [inA] = person([[A, 'owner']], 'shared-sub');
    store.invite(B, 'https://other-idp.example.test', 'x@mssp.example.test', 'owner', 'shared-sub');
    if (inA === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A);
    expect((await get('/api/v1/console/session/tenants', s.cookie)).json<{ tenants: unknown[] }>().tenants).toHaveLength(1);
  });

  it('switch needs the console Origin and a valid body', async () => {
    const [inA, inB] = person([[A, 'owner'], [B, 'owner']]);
    if (inA === undefined || inB === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A);
    expect((await switchTo(s.cookie, inB.adminId, null)).statusCode).toBe(403);
    expect((await switchTo(s.cookie, inB.adminId, 'https://evil.example')).statusCode).toBe(403);
    expect((await switchTo(s.cookie, 'not-a-uuid')).statusCode).toBe(400);
    const extra = await app.inject({
      method: 'POST',
      url: '/api/v1/console/session/switch',
      payload: JSON.stringify({ adminId: inB.adminId, tenantId: B }),
      headers: { 'content-type': 'application/json', cookie: s.cookie, origin: ORIGIN },
    });
    expect(extra.statusCode).toBe(400);
    expect(store.auditLog).toEqual([]);
    expect((await store.findSession(hashSessionToken(s.token)))?.tenantId).toBe(A);
  });

  it('an admin id of another identity and an unknown one are both 404 with the same body shape; nothing changes', async () => {
    const [inA] = person([[A, 'owner']]);
    const [otherInC] = person([[C, 'owner']]);
    if (inA === undefined || otherInC === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A);
    const foreign = await switchTo(s.cookie, otherInC.adminId);
    const unknown = await switchTo(s.cookie, randomUUID());
    expect(foreign.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
    expect(Object.keys(foreign.json<object>())).toEqual(Object.keys(unknown.json<object>()));
    expect(foreign.json()).toMatchObject({ error: 'not_found' });
    expect(newCookie(foreign)).toBeNull();
    expect(store.auditLog).toEqual([]);
    expect((await store.findSession(hashSessionToken(s.token)))?.tenantId).toBe(A);
  });

  it('switching to the current membership is 409 and keeps the session', async () => {
    const [inA] = person([[A, 'owner'], [B, 'owner']]);
    if (inA === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A);
    expect((await switchTo(s.cookie, inA.adminId)).statusCode).toBe(409);
    expect(await store.findSession(hashSessionToken(s.token))).not.toBeNull();
  });

  it('switch issues a new session cookie for the target admin, revokes the old one, keeps the expiry and audits both tenants', async () => {
    const [inA, inB] = person([[A, 'owner'], [B, 'admin']]);
    if (inA === undefined || inB === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A, { ttlMs: 2 * 3_600_000 });
    const before = await store.findSession(hashSessionToken(s.token));
    now += 60_000;
    const res = await switchTo(s.cookie, inB.adminId);
    expect(res.statusCode).toBe(204);
    const line = newCookie(res) ?? '';
    expect(line).toMatch(/^__Host-sbg_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=7140$/);
    const token = tokenOf(res);
    expect(token).not.toBe(s.token);

    // Old session is dead everywhere; the new one belongs to the target tenant and admin.
    expect(await store.findSession(hashSessionToken(s.token))).toBeNull();
    expect((await get('/api/v1/console/me', s.cookie)).statusCode).toBe(401);
    const next = await store.findSession(hashSessionToken(token));
    expect(next).toMatchObject({ tenantId: B, adminId: inB.adminId, role: 'admin' });
    expect(next?.expiresAt.getTime()).toBe(before?.expiresAt.getTime());
    expect(next?.createdAt.getTime()).toBe(before?.createdAt.getTime());
    const me = await get('/api/v1/console/me', `${SESSION_COOKIE}=${token}`);
    expect(me.json()).toMatchObject({ role: 'admin', email: inB.email });

    // Audit: one entry per tenant, no secrets and no hint of the other tenant.
    expect(store.auditLog.map((r) => [r.tenantId, r.actor, r.action, r.target])).toEqual([
      [A, `admin:${inA.adminId}`, 'session.switch_out', ''],
      [B, `admin:${inB.adminId}`, 'session.switch_in', ''],
    ]);
    const audit = JSON.stringify(store.auditLog);
    expect(audit).not.toContain(s.token);
    expect(audit).not.toContain(token);
    expect(audit).not.toContain(hashSessionToken(token).toString('hex'));

    // The old cookie cannot be used to switch again (session fixation / replay).
    expect((await switchTo(s.cookie, inB.adminId)).statusCode).toBe(401);
  });

  it('a TOTP step-up does not carry over: target writes need MFA in the target tenant', async () => {
    const [inA, inB] = person([[A, 'owner'], [B, 'owner']]);
    if (inA === undefined || inB === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A, { mfa: true, idpMfa: false });
    const res = await switchTo(s.cookie, inB.adminId);
    expect(res.statusCode).toBe(204);
    const cookie = `${SESSION_COOKIE}=${tokenOf(res)}`;
    expect((await get('/api/v1/console/me', cookie)).json()).toMatchObject({ mfa: false });
    const put = await app.inject({
      method: 'PUT',
      url: '/api/v1/console/policy',
      payload: JSON.stringify({ expectedVersion: 0, policy: DEFAULT_POLICY }),
      headers: { 'content-type': 'application/json', cookie, origin: ORIGIN },
    });
    expect(put.json()).toMatchObject({ error: 'mfa_required' });
  });

  it('IdP MFA (amr / enforced flag) carries over like a fresh login would; an expired target plan is read-only', async () => {
    const [inA, inB] = person([[A, 'owner'], [B, 'owner']]);
    if (inA === undefined || inB === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A, { idpMfa: true });
    const res = await switchTo(s.cookie, inB.adminId);
    const cookie = `${SESSION_COOKIE}=${tokenOf(res)}`;
    expect((await get('/api/v1/console/me', cookie)).json()).toMatchObject({ mfa: true });
    expect(store.auditLog.at(-1)).toMatchObject({ tenantId: B, action: 'session.switch_in', target: 'mfa:idp' });
    const put = () =>
      app.inject({
        method: 'PUT',
        url: '/api/v1/console/policy',
        payload: JSON.stringify({ expectedVersion: 0, policy: DEFAULT_POLICY }),
        headers: { 'content-type': 'application/json', cookie, origin: ORIGIN },
      });
    expect((await put()).statusCode).toBe(200);
    store.plans.set(B, { name: 'standard', seatLimit: 10, startsAt: new Date(now - 400 * 86_400_000), endsAt: new Date(now - 30 * 86_400_000) });
    expect((await put()).json()).toMatchObject({ error: 'plan_expired' });
  });

  it('a revoked or removed source session cannot switch; a removed target membership is 404', async () => {
    const [inA, inB] = person([[A, 'owner'], [B, 'owner']]);
    if (inA === undefined || inB === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A);
    store.admins.splice(store.admins.indexOf(inB), 1);
    expect((await switchTo(s.cookie, inB.adminId)).statusCode).toBe(404);
    await store.revokeSession(A, hashSessionToken(s.token));
    expect((await switchTo(s.cookie, inB.adminId)).statusCode).toBe(401);
  });

  it('a failure after revoking signs the person out instead of leaving two sessions', async () => {
    const [inA, inB] = person([[A, 'owner'], [B, 'owner']]);
    if (inA === undefined || inB === undefined) throw new Error('seed');
    const s = await session(inA.adminId, A);
    store.failSwitchIn = true;
    expect((await switchTo(s.cookie, inB.adminId)).statusCode).toBe(500);
    expect(await store.findSession(hashSessionToken(s.token))).toBeNull();
    expect([...store.sessions.values()].filter((x) => !x.revoked)).toEqual([]);
  });

  it('switching is rate-limited per person, across switches', async () => {
    const [inA, inB] = person([[A, 'owner'], [B, 'owner']]);
    if (inA === undefined || inB === undefined) throw new Error('seed');
    let cookie = (await session(inA.adminId, A)).cookie;
    for (let i = 0; i < 4; i++) {
      const res = await switchTo(cookie, i % 2 === 0 ? inB.adminId : inA.adminId);
      expect(res.statusCode).toBe(204);
      cookie = `${SESSION_COOKIE}=${tokenOf(res)}`;
    }
    const limited = await switchTo(cookie, inB.adminId);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    // Another person is not affected.
    const [otherA, otherB] = person([[A, 'admin'], [B, 'admin']]);
    if (otherA === undefined || otherB === undefined) throw new Error('seed');
    expect((await switchTo((await session(otherA.adminId, A)).cookie, otherB.adminId)).statusCode).toBe(204);
    now += 61_000;
    expect((await switchTo(cookie, inB.adminId)).statusCode).toBe(204);
  });

  describe('customer overview', () => {
    const ev = (type: Event['type'], ts: number): Event => ({ id: randomUUID(), type, ts: new Date(ts).toISOString() }) as Event;

    it('returns aggregates only for the identity memberships (viewer included), never other tenants', async () => {
      const [inA, inB] = person([[A, 'owner'], [B, 'viewer']]);
      if (inA === undefined || inB === undefined) throw new Error('seed');
      store.plans.set(A, { name: 'standard', seatLimit: 50, startsAt: new Date(now - 86_400_000), endsAt: new Date(now + 300 * 86_400_000) });
      store.devices.push(
        { id: randomUUID(), tenantId: A, userEmail: 'u1@a.example', browser: 'chrome', browserVersion: '1', extensionVersion: '1', os: 'win', enrolledAt: new Date(now - 86_400_000), lastSeenAt: new Date(now), revokedAt: null },
        { id: randomUUID(), tenantId: A, userEmail: 'U1@a.example', browser: 'edge', browserVersion: '1', extensionVersion: '1', os: 'win', enrolledAt: new Date(now - 86_400_000), lastSeenAt: new Date(now), revokedAt: null },
        { id: randomUUID(), tenantId: C, userEmail: 'c@c.example', browser: 'chrome', browserVersion: '1', extensionVersion: '1', os: 'win', enrolledAt: new Date(now), lastSeenAt: new Date(now), revokedAt: null },
      );
      const recent = now - 3_600_000;
      store.events.push(
        { tenantId: A, userEmail: 'u1@a.example', event: ev('dlp', recent) },
        { tenantId: A, userEmail: 'u1@a.example', event: ev('dlp', recent - 1000) },
        { tenantId: A, userEmail: 'u1@a.example', event: ev('clickfix', now - 10 * 86_400_000) },
        { tenantId: A, userEmail: 'u1@a.example', event: ev('heartbeat', now) },
        { tenantId: A, userEmail: 'u1@a.example', event: ev('drill', now) },
        { tenantId: B, userEmail: 'u@b.example', event: ev('clickfix', now - 9 * 86_400_000) },
        { tenantId: C, userEmail: 'c@c.example', event: ev('dlp', now) },
      );
      const s = await session(inA.adminId, A);
      const res = await get('/api/v1/console/mssp/overview', s.cookie);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        days: 7,
        rows: [
          {
            adminId: inA.adminId,
            tenantName: 'Alfa A.Ş.',
            role: 'owner',
            current: true,
            summary: { planState: 'active', plan: 'standard', seatLimit: 50, activeSeats: 1, eventsByType: { dlp: 2 }, lastEventAt: new Date(recent).toISOString() },
          },
          {
            adminId: inB.adminId,
            tenantName: 'Beta Ltd.',
            role: 'viewer',
            current: false,
            summary: { planState: 'unlimited', plan: null, seatLimit: null, activeSeats: 0, eventsByType: {}, lastEventAt: new Date(now - 9 * 86_400_000).toISOString() },
          },
        ],
      });
      // Nothing about user e-mails, device ids, event ids or the foreign tenant.
      for (const needle of ['u1@a.example', 'u@b.example', 'c@c.example', 'Gama', A, B, C]) expect(res.body).not.toContain(needle);
    });

    it('a single-tenant admin gets one row; requests are rate-limited per person', async () => {
      const [inA] = person([[A, 'viewer']]);
      if (inA === undefined) throw new Error('seed');
      const s = await session(inA.adminId, A);
      const first = await get('/api/v1/console/mssp/overview', s.cookie);
      expect(first.json<{ rows: unknown[] }>().rows).toHaveLength(1);
      expect((await get('/api/v1/console/mssp/overview', s.cookie)).statusCode).toBe(200);
      expect((await get('/api/v1/console/mssp/overview', s.cookie)).statusCode).toBe(200);
      expect((await get('/api/v1/console/mssp/overview', s.cookie)).statusCode).toBe(429);
      // A tenant id in the query is never read: the request is refused as invalid.
      expect((await get(`/api/v1/console/mssp/overview?tenantId=${B}`, s.cookie)).statusCode).toBe(400);
      expect((await get(`/api/v1/console/session/tenants?tenantId=${B}`, s.cookie)).statusCode).toBe(400);
      now += 61_000;
      expect((await get('/api/v1/console/mssp/overview', s.cookie)).statusCode).toBe(200);
    });
  });
});
