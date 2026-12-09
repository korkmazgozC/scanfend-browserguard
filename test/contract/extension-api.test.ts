// Contract test: the extension's real transport.ts talks to the real Fastify server over HTTP.
// Guards against the two halves drifting apart (signing, paths, status codes, schemas).
import { randomBytes, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { DEFAULT_POLICY } from '@sbg/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enroll, fetchBlocklist, fetchPolicy, postEvents } from '../../apps/extension/src/background/transport.js';
import { hashEnrollmentToken } from '../../apps/api/src/routes/enroll.js';
import { buildServer } from '../../apps/api/src/server.js';
import { FakeStore } from '../../apps/api/test/helpers/fake-store.js';

const TENANT = randomUUID();
let app: FastifyInstance;
let store: FakeStore;
let base: string;

beforeAll(async () => {
  store = new FakeStore();
  app = buildServer({ store, secretKey: randomBytes(32) });
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${String((app.server.address() as AddressInfo).port)}`;
});
afterAll(async () => {
  await app.close();
});

describe('extension transport ↔ API', () => {
  it('enrolls, fetches policy (+304), posts events and fetches the blocklist', async () => {
    const token = randomBytes(24).toString('base64url');
    store.addToken(TENANT, hashEnrollmentToken(token));
    store.globalBlocklist = ['phish.example.org'];

    const res = await enroll(base, {
      tenantId: TENANT,
      enrollmentToken: token,
      deviceInfo: { browser: 'chrome', browserVersion: '131', extensionVersion: '0.1.0', os: 'Windows' },
    });
    const creds = { ...res, apiBaseUrl: base, tenantId: TENANT };

    const p1 = await fetchPolicy(creds);
    // phishing.blocklistVersion is filled in by the server (ADR-0029).
    expect(p1).toMatchObject({ status: 'ok', policy: { ...DEFAULT_POLICY, phishing: { enabled: true, blocklistVersion: expect.any(String) } } });
    if (p1.status !== 'ok') throw new Error('unreachable');
    expect(await fetchPolicy(creds, p1.etag)).toEqual({ status: 'not_modified' });

    await postEvents(creds, {
      events: [
        { id: randomUUID(), type: 'error', errorCode: 'test', ts: new Date().toISOString() },
        { id: randomUUID(), type: 'dlp', ts: new Date().toISOString(), domain: 'chatgpt.com', aiTool: 'chatgpt', action: 'block', channel: 'paste', counts: { tckn: 1 } },
      ],
    });
    expect([...store.events.values()].filter((e) => e.tenantId === TENANT)).toHaveLength(2);

    const list = await fetchBlocklist(creds);
    expect(list.domains).toContain('phish.example.org');
    // The extension fetches the list again only when this differs from its stored copy.
    expect(p1.policy.phishing.blocklistVersion).toBe(list.version);
  });

  it('rejects a wrong device secret', async () => {
    const token = randomBytes(24).toString('base64url');
    store.addToken(TENANT, hashEnrollmentToken(token));
    const res = await enroll(base, {
      tenantId: TENANT,
      enrollmentToken: token,
      deviceInfo: { browser: 'edge', browserVersion: '131', extensionVersion: '0.1.0', os: 'Windows' },
    });
    const creds = { ...res, deviceSecret: randomBytes(32).toString('base64url'), apiBaseUrl: base, tenantId: TENANT };
    await expect(fetchPolicy(creds)).rejects.toMatchObject({ code: 'policy_failed', status: 401 });
  });
});
