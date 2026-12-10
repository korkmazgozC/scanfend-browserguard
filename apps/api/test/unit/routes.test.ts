import { randomBytes, randomUUID } from 'node:crypto';
import { DEFAULT_POLICY, MAX_BATCH } from '@sbg/contracts';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashEnrollmentToken } from '../../src/routes/enroll.js';
import { buildServer } from '../../src/server.js';
import { FakeStore } from '../helpers/fake-store.js';
import { makeEvent, signedInject } from '../helpers/signed.js';

const TENANT = randomUUID();
const DEVICE_INFO = { browser: 'chrome', browserVersion: '131.0', extensionVersion: '0.1.0', os: 'win' };

function token(): string {
  return randomBytes(24).toString('base64url');
}

describe('API routes (in-memory store)', () => {
  let key: Buffer;
  let store: FakeStore;
  let app: FastifyInstance;
  let device: { deviceId: string; secret: string };

  beforeEach(async () => {
    key = randomBytes(32);
    store = new FakeStore();
    device = store.addDevice(key, TENANT);
    app = buildServer({ store, secretKey: key, limits: { eventsPerMinute: 5, enrollPerMinute: 3 } });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
  });

  describe('POST /api/v1/enroll', () => {
    it('enrolls with a valid token and the returned secret authenticates', async () => {
      const t = token();
      store.addToken(TENANT, hashEnrollmentToken(t));
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/enroll',
        payload: { tenantId: TENANT, enrollmentToken: t, deviceInfo: DEVICE_INFO },
      });
      expect(res.statusCode).toBe(201);
      const body = res.json<{ deviceId: string; deviceSecret: string }>();
      expect(Buffer.from(body.deviceSecret, 'base64url')).toHaveLength(32);
      // Stored encrypted, never in clear.
      expect(store.devices.get(body.deviceId)?.secretEnc.includes(Buffer.from(body.deviceSecret))).toBe(false);
      const policy = await signedInject(app, { method: 'GET', url: '/api/v1/policy', deviceId: body.deviceId, secret: body.deviceSecret });
      expect(policy.statusCode).toBe(200);
    });

    it.each(['seat_limit_reached', 'plan_expired'] as const)('returns 403 %s when the plan refuses the device (ADR-0014)', async (reason) => {
      const t = token();
      store.addToken(TENANT, hashEnrollmentToken(t));
      store.refuseEnroll.set(TENANT, reason);
      const before = store.devices.size;
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/enroll',
        payload: { tenantId: TENANT, enrollmentToken: t, deviceInfo: DEVICE_INFO },
      });
      expect(res.statusCode).toBe(403);
      expect(res.json<{ error: string }>().error).toBe(reason);
      expect(store.devices.size).toBe(before);
    });

    it('returns 401 for expired, revoked, unknown or other-tenant tokens', async () => {
      const expired = token();
      const revoked = token();
      const valid = token();
      store.addToken(TENANT, hashEnrollmentToken(expired), { expired: true });
      store.addToken(TENANT, hashEnrollmentToken(revoked), { revoked: true });
      store.addToken(TENANT, hashEnrollmentToken(valid));
      const cases = [
        { tenantId: TENANT, enrollmentToken: expired },
        { tenantId: TENANT, enrollmentToken: revoked },
        { tenantId: TENANT, enrollmentToken: token() },
        { tenantId: randomUUID(), enrollmentToken: valid },
      ];
      for (const [i, c] of cases.entries()) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/enroll',
          remoteAddress: `10.0.0.${i + 1}`,
          payload: { ...c, deviceInfo: DEVICE_INFO },
        });
        expect(res.statusCode).toBe(401);
      }
    });

    it('rejects unknown fields with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/enroll',
        payload: { tenantId: TENANT, enrollmentToken: token(), deviceInfo: DEVICE_INFO, admin: true },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid_request', requestId: expect.any(String) });
    });

    it('rate-limits enrollment per IP', async () => {
      const codes: number[] = [];
      for (let i = 0; i < 4; i++) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/enroll',
          payload: { tenantId: TENANT, enrollmentToken: token(), deviceInfo: DEVICE_INFO },
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual([401, 401, 401, 429]);
    });

    it('a roll-out behind one address is not slowed down: only failed attempts count', async () => {
      const valid = token();
      store.addToken(TENANT, hashEnrollmentToken(valid));
      const codes: number[] = [];
      for (let i = 0; i < 8; i++) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/enroll',
          remoteAddress: '10.9.9.9',
          payload: { tenantId: TENANT, enrollmentToken: valid, deviceInfo: DEVICE_INFO },
        });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual(Array(8).fill(201));
    });
  });

  describe('POST /api/v1/events', () => {
    it(`accepts ${MAX_BATCH} events and rejects ${MAX_BATCH + 1} with 400`, async () => {
      const ok = await signedInject(app, {
        method: 'POST',
        url: '/api/v1/events',
        body: { events: Array.from({ length: MAX_BATCH }, () => makeEvent()) },
        ...device,
      });
      expect(ok.statusCode).toBe(200);
      const tooMany = await signedInject(app, {
        method: 'POST',
        url: '/api/v1/events',
        body: { events: Array.from({ length: MAX_BATCH + 1 }, () => makeEvent()) },
        ...device,
      });
      expect(tooMany.statusCode).toBe(400);
    });

    it('records the versions the device reports in its headers (ADR-0030)', async () => {
      const send = (headers: Record<string, string>) =>
        signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [makeEvent({ type: 'heartbeat' })] }, headers, ...device });
      expect((await send({ 'x-sbg-ext-version': '0.9.0', 'x-sbg-browser-version': '158' })).statusCode).toBe(200);
      expect(store.versions.get(device.deviceId)).toEqual({ extensionVersion: '0.9.0', browserVersion: '158' });
      // A value of the wrong shape is ignored; the batch is still accepted and the old value stays.
      const odd = await send({ 'x-sbg-ext-version': '<script>', 'x-sbg-browser-version': 'x'.repeat(33) });
      expect(odd.statusCode).toBe(200);
      expect((await send({})).statusCode).toBe(200);
      expect(store.versions.get(device.deviceId)).toEqual({ extensionVersion: '0.9.0', browserVersion: '158' });
    });

    it('rejects unknown fields on the batch with 400', async () => {
      const extraOnBatch = await signedInject(app, {
        method: 'POST',
        url: '/api/v1/events',
        body: { events: [makeEvent()], tenantId: randomUUID() },
        ...device,
      });
      const notArray = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: 'x' }, ...device });
      for (const r of [extraOnBatch, notArray]) expect(r.statusCode).toBe(400);
      expect(store.events.size).toBe(0);
    });

    it('skips an invalid event without losing the rest of the batch', async () => {
      const good = makeEvent();
      const res = await signedInject(app, {
        method: 'POST',
        url: '/api/v1/events',
        body: {
          events: [
            makeEvent({ text: 'pasted content' }),
            makeEvent({ domain: 'https://example.com/path' }),
            makeEvent({ type: 'some_future_type' }),
            'not an event',
            good,
          ],
        },
        ...device,
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ accepted: 1, stored: 1, rejected: 4 });
      expect([...store.events.values()].map((v) => v.event.id)).toEqual([good.id]);
      expect(JSON.stringify([...store.events.values()])).not.toContain('pasted content');
    });

    it('drops count keys of data types it does not know and keeps the event (newer extensions)', async () => {
      const e = makeEvent({ type: 'dlp', action: 'warn', counts: { tckn: 1, some_future_type: 3 } });
      const long = makeEvent({ type: 'dlp', action: 'warn', counts: { ['x'.repeat(100)]: 1 } });
      const res = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [e, long] }, ...device });
      expect(res.json()).toEqual({ accepted: 2, stored: 2, rejected: 0 });
      expect([...store.events.values()].find((v) => v.event.id === e.id)?.event.counts).toEqual({ tckn: 1 });
      expect(JSON.stringify([...store.events.values()])).not.toContain('some_future_type');
    });

    it('redacts personal data and long digit runs in the override reason (BG-001, defence in depth)', async () => {
      // A device holding its secret can skip the extension's own masking; the server masks again.
      const e = makeEvent({ type: 'dlp', action: 'warn_override', overrideReason: 'musteri 12345678901 kart 4969653287101221 gonderildi' });
      const res = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [e] }, ...device });
      expect(res.json()).toEqual({ accepted: 1, stored: 1, rejected: 0 });
      const stored = [...store.events.values()].find((v) => v.event.id === e.id)?.event;
      expect(stored?.overrideReason).toBe(`musteri ${'*'.repeat(11)} kart ${'*'.repeat(16)} gonderildi`);
    });

    it('drops an aiTool that is not in the catalog and rejects free-text error codes', async () => {
      const known = makeEvent({ type: 'ai_usage', domain: 'chatgpt.com', aiTool: 'chatgpt' });
      const unknown = makeEvent({ type: 'dlp', action: 'warn', domain: 'chatgpt.com', aiTool: 'not_in_catalog' });
      const badCode = makeEvent({ type: 'error', errorCode: 'customer data here' });
      const goodCode = makeEvent({ type: 'error', errorCode: 'msg_event:TypeError' });
      const res = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [known, unknown, badCode, goodCode] }, ...device });
      expect(res.json()).toEqual({ accepted: 3, stored: 3, rejected: 1 });
      const byId = (id: unknown) => [...store.events.values()].find((v) => v.event.id === id)?.event;
      expect(byId(known.id)?.aiTool).toBe('chatgpt');
      expect(byId(unknown.id)).toBeDefined();
      expect(byId(unknown.id)?.aiTool).toBeUndefined();
      expect(byId(badCode.id)).toBeUndefined();
      expect(byId(goodCode.id)?.errorCode).toBe('msg_event:TypeError');
    });

    it('keeps catalog domains only on dlp/ai_usage events and rejects ai_usage without a catalog tool', async () => {
      const ok = makeEvent({ type: 'ai_usage', domain: 'chatgpt.com', aiTool: 'chatgpt' });
      const forged = makeEvent({ type: 'dlp', action: 'warn', domain: 'x20433218148.example.com', aiTool: 'chatgpt', counts: { tckn: 1 } });
      const noTool = makeEvent({ type: 'ai_usage', domain: 'chatgpt.com' });
      const phishing = makeEvent({ type: 'phishing_block', domain: 'login-example.com' });
      const res = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [ok, forged, noTool, phishing] }, ...device });
      expect(res.json()).toEqual({ accepted: 3, stored: 3, rejected: 1 });
      const byId = (id: unknown) => [...store.events.values()].find((v) => v.event.id === id)?.event;
      expect(byId(ok.id)?.domain).toBe('chatgpt.com');
      expect(byId(forged.id)).toBeDefined();
      expect(byId(forged.id)?.domain).toBeUndefined();
      expect(byId(noTool.id)).toBeUndefined();
      expect(byId(phishing.id)?.domain).toBe('login-example.com');
    });

    it('masks digit runs in extension names and accepts only plain file extensions', async () => {
      const inv = makeEvent({
        type: 'extension_inventory',
        extensions: [{ id: 'a'.repeat(32), name: 'Helper 4969653287101221', version: '1.0', permissions: [], installType: 'normal' }],
      });
      const badExt = makeEvent({ type: 'dlp', action: 'warn', domain: 'chatgpt.com', aiTool: 'chatgpt', fileMeta: { ext: 'x y', sizeKb: 1 } });
      const res = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [inv, badExt] }, ...device });
      expect(res.json()).toEqual({ accepted: 1, stored: 1, rejected: 1 });
      const stored = [...store.events.values()].find((v) => v.event.id === inv.id)?.event;
      expect(stored?.extensions?.[0]?.name).toBe(`Helper ${'*'.repeat(16)}`);
    });

    it('acknowledges a heartbeat without storing it', async () => {
      const before = store.events.size;
      const res = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [makeEvent({ type: 'heartbeat', errorCode: undefined }), makeEvent()] }, ...device });
      expect(res.json()).toEqual({ accepted: 2, stored: 1, rejected: 0 });
      expect(store.events.size).toBe(before + 1);
      expect([...store.events.values()].some((e) => e.event.type === 'heartbeat')).toBe(false);
    });

    it('is idempotent on event id', async () => {
      const e = makeEvent();
      const a = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [e] }, ...device });
      const b = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [e] }, ...device });
      expect(a.json()).toEqual({ accepted: 1, stored: 1, rejected: 0 });
      expect(b.json()).toEqual({ accepted: 1, stored: 0, rejected: 0 });
    });

    it('acknowledges but does not store events outside the retention/clock window', async () => {
      const old = makeEvent({ ts: new Date(Date.now() - 91 * 24 * 3600 * 1000).toISOString() });
      const future = makeEvent({ ts: new Date(Date.now() + 3600 * 1000).toISOString() });
      const res = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [old, future] }, ...device });
      expect(res.json()).toEqual({ accepted: 2, stored: 0, rejected: 0 });
    });

    it('rate-limits per device', async () => {
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) {
        const res = await signedInject(app, { method: 'POST', url: '/api/v1/events', body: { events: [makeEvent()] }, ...device });
        codes.push(res.statusCode);
      }
      expect(codes).toEqual([200, 200, 200, 200, 200, 429]);
    });

    it('rejects bodies over 256 KB with 413 and non-JSON with 415', async () => {
      const big = await signedInject(app, {
        method: 'POST',
        url: '/api/v1/events',
        body: { events: [makeEvent({ errorCode: 'x'.repeat(300 * 1024) })] },
        ...device,
      });
      expect(big.statusCode).toBe(413);
      const text = await app.inject({ method: 'POST', url: '/api/v1/events', headers: { 'content-type': 'text/plain' }, payload: 'hi' });
      expect(text.statusCode).toBe(415);
    });
  });

  describe('GET /api/v1/policy', () => {
    it('returns the default policy and honours If-None-Match with 304', async () => {
      const first = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device });
      const body = first.json<{ etag: string; policy: unknown }>();
      // phishing.blocklistVersion is filled in by the server (ADR-0029): the version of the (empty) list.
      expect(body.policy).toEqual({ ...DEFAULT_POLICY, phishing: { ...DEFAULT_POLICY.phishing, blocklistVersion: expect.stringMatching(/^[0-9a-f]{32}$/) } });
      expect(first.headers.etag).toBe(`"${body.etag}"`);
      const quoted = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, headers: { 'if-none-match': `"${body.etag}"` } });
      expect(quoted.statusCode).toBe(304);
      expect(quoted.body).toBe('');
      const bare = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, headers: { 'if-none-match': body.etag } });
      expect(bare.statusCode).toBe(304);
      const stale = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, headers: { 'if-none-match': '"old"' } });
      expect(stale.statusCode).toBe(200);
    });

    it('serves the tenant policy and changes the etag when it changes', async () => {
      const a = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device });
      store.policies.set(TENANT, { ...DEFAULT_POLICY, version: 7, mode: 'monitor_only' });
      const b = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device });
      expect(b.json().policy.version).toBe(7);
      expect(b.json().etag).not.toBe(a.json().etag);
    });

    it('returns 500 (generic) when the stored policy violates the contract', async () => {
      store.policies.set(TENANT, { ...DEFAULT_POLICY, evil: true });
      const res = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error', requestId: expect.any(String) });
    });
  });

  describe('GET /api/v1/intel/blocklist', () => {
    it('merges tenant and global lists with a content version', async () => {
      store.blocklists.set(TENANT, ['evil.example', 'bad.example']);
      store.blocklists.set(randomUUID(), ['other-tenant.example']);
      store.globalBlocklist = ['global.example', 'bad.example'];
      const res = await signedInject(app, { method: 'GET', url: '/api/v1/intel/blocklist', ...device });
      const body = res.json<{ version: string; domains: string[] }>();
      expect(body.domains).toEqual(['bad.example', 'evil.example', 'global.example']);
      expect(body.version).toMatch(/^[0-9a-f]{32}$/);
      const again = await signedInject(app, { method: 'GET', url: '/api/v1/intel/blocklist', ...device, headers: { 'if-none-match': `"${body.version}"` } });
      expect(again.statusCode).toBe(304);
    });
  });

  describe('blocklist version in the policy (ADR-0029)', () => {
    it('the policy carries the version of the list the device would receive, so an unchanged list is not fetched again', async () => {
      store.blocklists.set(TENANT, ['evil.example']);
      store.globalBlocklist = ['national.example'];
      store.policies.set(TENANT, { ...DEFAULT_POLICY, version: 4, phishing: { enabled: true, blocklistVersion: 'stored-value' } });
      const list = (await signedInject(app, { method: 'GET', url: '/api/v1/intel/blocklist', ...device })).json<{ version: string; domains: string[] }>();
      expect(list.domains).toEqual(['evil.example', 'national.example']);
      const policy = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device });
      expect(policy.json().policy.phishing.blocklistVersion).toBe(list.version);
      const again = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, headers: { 'if-none-match': String(policy.headers.etag) } });
      expect(again.statusCode).toBe(304);
    });

    it('a changed list changes the policy etag once the device has fetched it', async () => {
      const before = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device });
      store.globalBlocklist = ['national.example'];
      const list = (await signedInject(app, { method: 'GET', url: '/api/v1/intel/blocklist', ...device })).json<{ version: string }>();
      const after = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, headers: { 'if-none-match': String(before.headers.etag) } });
      expect(after.statusCode).toBe(200);
      expect(after.json().policy.phishing.blocklistVersion).toBe(list.version);
    });

    it("global entries never block a protected host; another tenant's entries and policy do not leak in", async () => {
      const other = randomUUID();
      store.blocklists.set(other, ['other-tenant.example']);
      store.policies.set(other, { ...DEFAULT_POLICY, password: { ...DEFAULT_POLICY.password, idpDomains: ['evil.example'] } });
      store.policies.set(TENANT, { ...DEFAULT_POLICY, password: { ...DEFAULT_POLICY.password, idpDomains: ['sso.corp.example'] } });
      store.globalBlocklist = ['evil.example', 'login.microsoftonline.com', 'sso.corp.example', 'corp.example', 'nvi.gov.tr'];
      const res = await signedInject(app, { method: 'GET', url: '/api/v1/intel/blocklist', ...device });
      expect(res.json().domains).toEqual(['evil.example']);
    });

    it('requires device authentication', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/v1/intel/blocklist' });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('cross-cutting', () => {
    it('sets security headers and a correlation id on every response, including errors', async () => {
      const res = await app.inject({ method: 'GET', url: '/nope' });
      expect(res.statusCode).toBe(404);
      expect(res.headers['strict-transport-security']).toContain('max-age=');
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
      expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.headers['x-request-id']).toBe(res.json().requestId);
    });

    it('ignores a client-supplied request id', async () => {
      const res = await app.inject({ method: 'GET', url: '/nope', headers: { 'request-id': 'attacker' } });
      expect(res.json().requestId).not.toBe('attacker');
    });

    it('rejects malformed JSON with a generic 400', async () => {
      const res = await app.inject({ method: 'POST', url: '/api/v1/enroll', headers: { 'content-type': 'application/json' }, payload: '{"a":' });
      expect(res.statusCode).toBe(400);
      expect(Object.keys(res.json()).sort()).toEqual(['error', 'requestId']);
    });
  });
});
