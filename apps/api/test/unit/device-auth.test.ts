import { randomBytes, randomUUID } from 'node:crypto';
import { CLOCK_SKEW_MS, DEFAULT_POLICY } from '@sbg/contracts';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAuthorization, requestPath, signRequest } from '../../src/auth/device.js';
import { buildServer } from '../../src/server.js';
import { FakeStore } from '../helpers/fake-store.js';
import { makeEvent, signedInject } from '../helpers/signed.js';

const TENANT = randomUUID();

describe('device HMAC authentication', () => {
  let key: Buffer;
  let store: FakeStore;
  let app: FastifyInstance;
  let device: { deviceId: string; secret: string };

  beforeEach(async () => {
    key = randomBytes(32);
    store = new FakeStore();
    device = store.addDevice(key, TENANT);
    app = buildServer({ store, secretKey: key });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
  });

  it('accepts a correctly signed GET', async () => {
    const res = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ policy: { ...DEFAULT_POLICY, phishing: { enabled: true, blocklistVersion: expect.any(String) } } });
  });

  it('accepts a correctly signed POST and ignores the query string in the canonical path', async () => {
    const res = await signedInject(app, {
      method: 'POST',
      url: '/api/v1/events?x=1',
      body: { events: [makeEvent()] },
      ...device,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ accepted: 1, stored: 1, rejected: 0 });
  });

  it('rejects a bad signature with 401', async () => {
    const res = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, secret: 'wrong-secret' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthorized', requestId: expect.any(String) });
  });

  it('rejects a body that differs from the signed body with 401', async () => {
    const res = await signedInject(app, {
      method: 'POST',
      url: '/api/v1/events',
      body: { events: [makeEvent()] },
      signBody: JSON.stringify({ events: [makeEvent()] }),
      ...device,
    });
    expect(res.statusCode).toBe(401);
    expect(store.events.size).toBe(0);
  });

  it('rejects clock skew beyond ±5 minutes with 401', async () => {
    const past = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, ts: Date.now() - CLOCK_SKEW_MS - 5_000 });
    const future = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, ts: Date.now() + CLOCK_SKEW_MS + 5_000 });
    expect(past.statusCode).toBe(401);
    expect(future.statusCode).toBe(401);
  });

  it('accepts skew inside the window', async () => {
    // A server that started earlier than the window (requests signed before a start are refused).
    let t = Date.now();
    const running = buildServer({ store, secretKey: key, now: () => t });
    await running.ready();
    t += 2 * CLOCK_SKEW_MS;
    try {
      const res = await signedInject(running, { method: 'GET', url: '/api/v1/policy', ...device, ts: t - CLOCK_SKEW_MS + 10_000 });
      expect(res.statusCode).toBe(200);
    } finally {
      await running.close();
    }
  });

  it('refuses requests signed before the server started (no replay after a restart)', async () => {
    const before = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, ts: Date.now() - 60_000 });
    expect(before.statusCode).toBe(401);
  });

  it('rejects a revoked or unknown device with 401', async () => {
    const revoked = store.addDevice(key, TENANT, { revoked: true });
    const r1 = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...revoked });
    const r2 = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, deviceId: randomUUID() });
    expect(r1.statusCode).toBe(401);
    expect(r2.statusCode).toBe(401);
  });

  it('rejects a secret sealed under another server key', async () => {
    const other = store.addDevice(randomBytes(32), TENANT);
    const res = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...other });
    expect(res.statusCode).toBe(401);
  });

  it('rejects missing or malformed headers with 401', async () => {
    const noAuth = await app.inject({ method: 'GET', url: '/api/v1/policy' });
    const badScheme = await app.inject({
      method: 'GET',
      url: '/api/v1/policy',
      headers: { authorization: `Bearer ${device.deviceId}`, 'x-ts': String(Date.now()) },
    });
    const sig = signRequest(device.secret, 'GET', '/api/v1/policy', String(Date.now()), '');
    const noTs = await app.inject({ method: 'GET', url: '/api/v1/policy', headers: { authorization: `Device ${device.deviceId}.${sig}` } });
    const isoTs = await app.inject({
      method: 'GET',
      url: '/api/v1/policy',
      headers: { authorization: `Device ${device.deviceId}.${sig}`, 'x-ts': new Date().toISOString() },
    });
    for (const r of [noAuth, badScheme, noTs, isoTs]) expect(r.statusCode).toBe(401);
  });

  it('rejects an exact replay of an accepted request', async () => {
    const ts = Date.now();
    const first = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, ts });
    const replay = await signedInject(app, { method: 'GET', url: '/api/v1/policy', ...device, ts });
    expect(first.statusCode).toBe(200);
    expect(replay.statusCode).toBe(401);
  });

  it('uses the tenant from the device row, never from the request', async () => {
    const otherTenant = randomUUID();
    store.policies.set(otherTenant, { ...DEFAULT_POLICY, version: 99 });
    const res = await signedInject(app, {
      method: 'GET',
      url: `/api/v1/policy?tenantId=${otherTenant}`,
      ...device,
      headers: { 'x-tenant-id': otherTenant },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().policy.version).toBe(0);
  });
});

describe('parseAuthorization / requestPath', () => {
  it('parses a valid header and rejects variants', () => {
    const id = randomUUID();
    const sig = randomBytes(32).toString('base64url');
    expect(parseAuthorization(`Device ${id}.${sig}`)).toMatchObject({ deviceId: id });
    expect(parseAuthorization(`Device ${id}.${sig}=`)).toBeNull();
    expect(parseAuthorization(`Device ${id}.${randomBytes(16).toString('base64url')}`)).toBeNull();
    expect(parseAuthorization(`Device not-a-uuid.${sig}`)).toBeNull();
    expect(parseAuthorization(undefined)).toBeNull();
  });

  it('strips the query string', () => {
    expect(requestPath('/api/v1/policy?a=b')).toBe('/api/v1/policy');
    expect(requestPath('/api/v1/policy')).toBe('/api/v1/policy');
  });
});
