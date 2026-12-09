// ADR-0021: SIEM console API. RBAC (viewer 403), MFA, Origin check, plan, validation, audit
// entries, secret shown once and sealed, test delivery, tenant isolation.
import { randomBytes, randomUUID } from 'node:crypto';
import type { ConsoleSiemUpdate, SiemEvent } from '@sbg/contracts';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, hashSessionToken, newSessionToken } from '../../src/auth/console-session.js';
import type { OidcService } from '../../src/auth/oidc.js';
import type { Role } from '../../src/auth/rbac.js';
import { buildServer } from '../../src/server.js';
import { caPemValid } from '../../src/routes/console-siem.js';
import { deriveSiemKey, openWebhookSecret } from '../../src/siem/secret.js';
import type { DeliveryResult, Transports } from '../../src/siem/transport.js';
import { FakeConsoleStore } from '../helpers/fake-console-store.js';
import { FakeSiemStore } from '../helpers/fake-siem-store.js';
import { FakeStore } from '../helpers/fake-store.js';

const ORIGIN = 'https://guard.example.test';
const A = randomUUID();
const B = randomUUID();
const URL_A = 'https://siem.corp-a.example.com/hooks/scanfend?source=bg';

const noOidc: OidcService = {
  providerIds: () => [],
  begin: () => Promise.reject(new Error('unused')),
  complete: () => Promise.reject(new Error('unused')),
};

const settings = (over: { webhook?: Partial<ConsoleSiemUpdate['webhook']>; syslog?: Partial<ConsoleSiemUpdate['syslog']> } = {}): ConsoleSiemUpdate => ({
  webhook: { enabled: false, url: null, ...over.webhook },
  syslog: { enabled: false, host: null, port: 6514, caPem: null, ...over.syslog },
});

describe('console SIEM API', () => {
  let consoleStore: FakeConsoleStore;
  let siem: FakeSiemStore;
  let app: FastifyInstance;
  let secretKey: Buffer;
  let sent: { transport: string; target: unknown; events: readonly SiemEvent[] }[];
  let nextResult: DeliveryResult;
  let now: number;

  beforeEach(async () => {
    now = Date.parse('2026-11-30T09:00:00.000Z');
    consoleStore = new FakeConsoleStore();
    consoleStore.now = () => now;
    siem = new FakeSiemStore(consoleStore);
    siem.now = () => now;
    secretKey = randomBytes(32);
    sent = [];
    nextResult = { ok: true };
    const transports: Transports = {
      webhook: async (target, events) => {
        sent.push({ transport: 'webhook', target, events });
        return nextResult;
      },
      syslog: async (target, events) => {
        sent.push({ transport: 'syslog', target, events });
        return nextResult;
      },
    };
    app = buildServer({
      store: new FakeStore(),
      secretKey,
      now: () => now,
      limits: { siemTestsPerMinute: 3 },
      console: { store: consoleStore, oidc: noOidc, publicOrigin: ORIGIN, siem: { store: siem, transports } },
    });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
  });

  async function session(tenantId: string, role: Role, mfa = true): Promise<{ adminId: string; cookie: string }> {
    const admin = consoleStore.invite(tenantId, 'https://idp.example.test', `${role}-${randomUUID().slice(0, 6)}@corp.example.test`, role, `sub-${randomUUID()}`);
    const token = newSessionToken();
    await consoleStore.createSession({ idHash: hashSessionToken(token), tenantId, adminId: admin.adminId, mfa, idpMfa: mfa, expiresAt: new Date(now + 3_600_000) });
    return { adminId: admin.adminId, cookie: `${SESSION_COOKIE}=${token}` };
  }

  const write = (cookie: string, method: 'PUT' | 'POST', url: string, payload: unknown = {}, origin: string | null = ORIGIN) =>
    app.inject({ method, url, payload: JSON.stringify(payload), headers: { cookie, 'content-type': 'application/json', ...(origin === null ? {} : { origin }) } });
  const get = (cookie: string) => app.inject({ method: 'GET', url: '/api/v1/console/siem', headers: { cookie } });

  it('GET without a session is 401; defaults are off with no secret', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/v1/console/siem' })).statusCode).toBe(401);
    const owner = await session(A, 'owner');
    const res = await get(owner.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      webhook: { enabled: false, url: null, hasSecret: false },
      syslog: { enabled: false, host: null, port: 6514, caPem: null },
      status: { lastSuccessAt: null, lastErrorAt: null, lastErrorCode: null, lastErrorTransport: null },
      updatedAt: null,
      updatedBy: null,
    });
  });

  it('viewer gets 403 on every SIEM endpoint, admin and owner do not', async () => {
    const viewer = await session(A, 'viewer');
    expect((await get(viewer.cookie)).statusCode).toBe(403);
    expect((await write(viewer.cookie, 'PUT', '/api/v1/console/siem', settings())).statusCode).toBe(403);
    expect((await write(viewer.cookie, 'POST', '/api/v1/console/siem/rotate-secret')).statusCode).toBe(403);
    expect((await write(viewer.cookie, 'POST', '/api/v1/console/siem/test')).statusCode).toBe(403);
    for (const role of ['admin', 'owner'] as const) {
      const s = await session(A, role);
      expect((await get(s.cookie)).statusCode).toBe(200);
      expect((await write(s.cookie, 'PUT', '/api/v1/console/siem', settings())).statusCode).toBe(200);
    }
    expect(consoleStore.auditLog.filter((r) => r.action.startsWith('siem.')).map((r) => r.action)).toEqual(['siem.update', 'siem.update']);
  });

  it('writes need an MFA session and the console Origin; reads do not need MFA', async () => {
    const noMfa = await session(A, 'admin', false);
    expect((await get(noMfa.cookie)).statusCode).toBe(200);
    for (const [method, url] of [['PUT', '/api/v1/console/siem'], ['POST', '/api/v1/console/siem/rotate-secret'], ['POST', '/api/v1/console/siem/test']] as const) {
      const r = await write(noMfa.cookie, method, url, method === 'PUT' ? settings() : {});
      expect(r.statusCode, url).toBe(403);
      expect(r.json().error).toBe('mfa_required');
    }
    const admin = await session(A, 'admin');
    expect((await write(admin.cookie, 'PUT', '/api/v1/console/siem', settings(), 'https://evil.example')).statusCode).toBe(403);
    expect((await write(admin.cookie, 'POST', '/api/v1/console/siem/rotate-secret', {}, null)).statusCode).toBe(403);
    const crossSite = await app.inject({
      method: 'POST',
      url: '/api/v1/console/siem/test',
      payload: '{}',
      headers: { cookie: admin.cookie, origin: ORIGIN, 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
    });
    expect(crossSite.statusCode).toBe(403);
    expect(consoleStore.auditLog).toEqual([]);
  });

  it('rotate returns the secret once, stores it sealed, and audits without the value', async () => {
    const admin = await session(A, 'admin');
    const res = await write(admin.cookie, 'POST', '/api/v1/console/siem/rotate-secret');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { secret } = res.json() as { secret: string };
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const row = siem.rows.get(A);
    expect(row?.webhookSecretEnc?.toString('latin1')).not.toContain(secret);
    expect(openWebhookSecret(deriveSiemKey(secretKey), A, row?.webhookSecretEnc ?? Buffer.alloc(0))).toBe(secret);
    const after = await get(admin.cookie);
    expect(after.json().webhook.hasSecret).toBe(true);
    expect(after.body).not.toContain(secret);
    const second = (await write(admin.cookie, 'POST', '/api/v1/console/siem/rotate-secret')).json() as { secret: string };
    expect(second.secret).not.toBe(secret);
    const audit = consoleStore.auditLog.filter((r) => r.tenantId === A);
    expect(audit.map((r) => [r.action, r.target, r.actor])).toEqual([
      ['siem.secret_rotate', 'webhook', `admin:${admin.adminId}`],
      ['siem.secret_rotate', 'webhook', `admin:${admin.adminId}`],
    ]);
    expect(JSON.stringify(consoleStore.auditLog)).not.toContain(secret);
    expect((await write(admin.cookie, 'POST', '/api/v1/console/siem/rotate-secret', { tenantId: B })).statusCode).toBe(400);
  });

  it('enabling the webhook needs a secret first; saves are audited without URLs or hosts', async () => {
    const admin = await session(A, 'admin');
    const on = settings({ webhook: { enabled: true, url: URL_A }, syslog: { enabled: true, host: 'syslog.corp-a.example.com', port: 6514 } });
    expect((await write(admin.cookie, 'PUT', '/api/v1/console/siem', on)).statusCode).toBe(409);
    await write(admin.cookie, 'POST', '/api/v1/console/siem/rotate-secret');
    const res = await write(admin.cookie, 'PUT', '/api/v1/console/siem', on);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      webhook: { enabled: true, url: URL_A, hasSecret: true },
      syslog: { enabled: true, host: 'syslog.corp-a.example.com', port: 6514 },
      updatedBy: expect.stringMatching(/^admin-/),
    });
    const update = consoleStore.auditLog.find((r) => r.action === 'siem.update');
    expect(update?.target).toBe('webhook=on,syslog=on');
    expect(JSON.stringify(consoleStore.auditLog)).not.toContain('corp-a.example.com');
  });

  it('enabling starts the cursor at the newest stored event (no history dump); later saves keep it', async () => {
    const admin = await session(A, 'admin');
    const before = siem.rows.get(A)?.cursor;
    expect(before).toBeUndefined();
    await write(admin.cookie, 'PUT', '/api/v1/console/siem', settings({ syslog: { enabled: true, host: 'syslog.corp-a.example.com' } }));
    const first = siem.rows.get(A)?.cursor;
    expect(first).toEqual({ seq: '0' });
    now += 60_000;
    // Three events arrive and are delivered; a fourth is stored while SIEM is off.
    for (const seq of ['1', '2', '3']) siem.events.push({ tenantId: A, cursor: { seq }, event: null });
    const row = siem.rows.get(A);
    if (row !== undefined) row.cursor = { seq: '3' };
    const moved = siem.rows.get(A)?.cursor;
    await write(admin.cookie, 'PUT', '/api/v1/console/siem', settings({ syslog: { enabled: true, host: 'syslog2.corp-a.example.com' } }));
    expect(siem.rows.get(A)?.cursor).toEqual(moved);
    await write(admin.cookie, 'PUT', '/api/v1/console/siem', settings());
    siem.events.push({ tenantId: A, cursor: { seq: '4' }, event: null });
    siem.events.push({ tenantId: B, cursor: { seq: '9' }, event: null });
    await write(admin.cookie, 'PUT', '/api/v1/console/siem', settings({ syslog: { enabled: true, host: 'syslog.corp-a.example.com' } }));
    expect(siem.rows.get(A)?.cursor).toEqual({ seq: '4' });
  });

  it.each([
    ['http URL', settings({ webhook: { url: 'http://siem.example.com/h' } })],
    ['credentials in URL', settings({ webhook: { url: 'https://u:p@siem.example.com/h' } })],
    ['port 0', settings({ syslog: { host: 'siem.example.com', port: 0 } })],
    ['port 65536', settings({ syslog: { host: 'siem.example.com', port: 65536 } })],
    ['host with port', settings({ syslog: { host: 'siem.example.com:6514' } })],
    ['long host', settings({ syslog: { host: `${'a'.repeat(250)}.com` } })],
    ['enabled without host', settings({ syslog: { enabled: true } })],
    ['CA that is not a certificate', settings({ syslog: { host: 'siem.example.com', caPem: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----' } })],
  ])('rejects %s with 400', async (_name, body) => {
    const admin = await session(A, 'admin');
    expect((await write(admin.cookie, 'PUT', '/api/v1/console/siem', body)).statusCode).toBe(400);
  });

  it('rejects a tenant id smuggled in the body (tenant only from the session)', async () => {
    const admin = await session(A, 'admin');
    expect((await write(admin.cookie, 'PUT', '/api/v1/console/siem', { ...settings(), tenantId: B })).statusCode).toBe(400);
    expect(siem.rows.has(B)).toBe(false);
  });

  it('test sends one synthetic event per enabled transport, returns codes, audits and is rate limited', async () => {
    const admin = await session(A, 'admin');
    expect((await write(admin.cookie, 'POST', '/api/v1/console/siem/test')).statusCode).toBe(409);
    await write(admin.cookie, 'POST', '/api/v1/console/siem/rotate-secret');
    await write(admin.cookie, 'PUT', '/api/v1/console/siem', settings({ webhook: { enabled: true, url: URL_A }, syslog: { enabled: true, host: 'syslog.corp-a.example.com' } }));
    nextResult = { ok: false, code: 'tls_failed' };
    const res = await write(admin.cookie, 'POST', '/api/v1/console/siem/test');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      results: [
        { transport: 'webhook', ok: false, errorCode: 'tls_failed' },
        { transport: 'syslog', ok: false, errorCode: 'tls_failed' },
      ],
    });
    expect(sent.map((s) => [s.transport, s.events.length, s.events[0]?.type])).toEqual([['webhook', 1, 'siem_test'], ['syslog', 1, 'siem_test']]);
    expect(sent[0]?.target).toMatchObject({ url: URL_A });
    expect(consoleStore.auditLog.at(-1)).toMatchObject({ action: 'siem.test', target: 'webhook=tls_failed,syslog=tls_failed' });
    nextResult = { ok: true };
    expect((await write(admin.cookie, 'POST', '/api/v1/console/siem/test')).json().results[0]).toEqual({ transport: 'webhook', ok: true, errorCode: null });
    // The test does not touch the delivery status.
    expect(siem.rows.get(A)?.lastErrorCode).toBeNull();
    expect((await write(admin.cookie, 'POST', '/api/v1/console/siem/test')).statusCode).toBe(200);
    expect((await write(admin.cookie, 'POST', '/api/v1/console/siem/test')).statusCode).toBe(429);
  });

  it('with private networks allowed, network error details are collapsed for the tenant (no port-scan oracle)', async () => {
    const transports: Transports = { webhook: async () => nextResult, syslog: async () => nextResult };
    const priv = buildServer({
      store: new FakeStore(),
      secretKey,
      now: () => now,
      console: { store: consoleStore, oidc: noOidc, publicOrigin: ORIGIN, siem: { store: siem, transports, allowPrivate: true } },
    });
    await priv.ready();
    try {
      const admin = await session(A, 'admin');
      const send = (method: 'PUT' | 'POST', url: string, payload: unknown = {}) =>
        priv.inject({ method, url, payload: JSON.stringify(payload), headers: { cookie: admin.cookie, 'content-type': 'application/json', origin: ORIGIN } });
      await send('PUT', '/api/v1/console/siem', settings({ syslog: { enabled: true, host: '10.0.0.5' } }));
      for (const code of ['tls_failed', 'timeout', 'dns_failed', 'http_client_error'] as const) {
        nextResult = { ok: false, code };
        const res = await send('POST', '/api/v1/console/siem/test');
        expect(res.json()).toEqual({ results: [{ transport: 'syslog', ok: false, errorCode: 'connect_failed' }] });
        expect(consoleStore.auditLog.at(-1)).toMatchObject({ action: 'siem.test', target: 'syslog=connect_failed' });
      }
      const row = siem.rows.get(A);
      if (row !== undefined) row.lastErrorCode = 'tls_failed';
      const status = await priv.inject({ method: 'GET', url: '/api/v1/console/siem', headers: { cookie: admin.cookie } });
      expect(status.json().status.lastErrorCode).toBe('connect_failed');
    } finally {
      await priv.close();
    }
  });

  it('expired plan makes SIEM writes 403 plan_expired, reads still work', async () => {
    const admin = await session(A, 'admin');
    consoleStore.plans.set(A, { name: 'standard', seatLimit: 10, startsAt: new Date(now - 90 * 86_400_000), endsAt: new Date(now - 30 * 86_400_000) });
    const r = await write(admin.cookie, 'PUT', '/api/v1/console/siem', settings());
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe('plan_expired');
    expect((await get(admin.cookie)).statusCode).toBe(200);
  });

  it('tenants are isolated: B never sees or changes A', async () => {
    const a = await session(A, 'owner');
    const b = await session(B, 'owner');
    await write(a.cookie, 'POST', '/api/v1/console/siem/rotate-secret');
    await write(a.cookie, 'PUT', '/api/v1/console/siem', settings({ webhook: { enabled: true, url: URL_A } }));
    const seenByB = await get(b.cookie);
    expect(seenByB.json()).toMatchObject({ webhook: { enabled: false, url: null, hasSecret: false } });
    expect(seenByB.body).not.toContain('corp-a');
    expect((await write(b.cookie, 'POST', '/api/v1/console/siem/test')).statusCode).toBe(409);
    await write(b.cookie, 'PUT', '/api/v1/console/siem', settings());
    expect(siem.rows.get(A)?.webhookEnabled).toBe(true);
    expect(consoleStore.auditLog.filter((r) => r.tenantId === B).map((r) => r.action)).toEqual(['siem.update']);
  });

  it('caPemValid parses every block', () => {
    expect(caPemValid('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----')).toBe(false);
    expect(caPemValid('nothing')).toBe(false);
  });
});
