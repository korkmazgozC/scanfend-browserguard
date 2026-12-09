// Enrollment: one device per browser, a pause after a failure, a clean start for a new organisation.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeChrome, type FakeChrome } from './fake-chrome.js';

const fake: FakeChrome = installFakeChrome();
(globalThis as unknown as { __DEV__: boolean }).__DEV__ = true;
const TENANT = '6f1d2b7e-8c1a-4b9e-9d2f-1a2b3c4d5e6f';
const OTHER = '7a2e3c8f-9d2b-4c0f-8e3a-2b3c4d5e6f70';
let status = 200;
let n = 0;
const fetchMock = vi.fn(async () => {
  await new Promise((r) => setTimeout(r, 5));
  if (status !== 200) return new Response('{}', { status });
  n += 1;
  return new Response(JSON.stringify({ deviceId: `0b1c2d3e-4f50-4a61-8b72-9c8d7e6f5a4${n % 10}`, deviceSecret: 's'.repeat(43) }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
});
vi.stubGlobal('fetch', fetchMock);

const { ensureEnrolled } = await import('../src/background/enroll.js');

beforeEach(() => {
  fake.store = {};
  fake.store.devManagedConfig = { tenantId: TENANT, enrollmentToken: 'enroll-token-0123456789', apiBaseUrl: 'https://api.example.test' };
  fetchMock.mockClear();
  status = 200;
});

describe('enrollment', () => {
  it('callers at the same moment register one device', async () => {
    const all = await Promise.all([ensureEnrolled(), ensureEnrolled(), ensureEnrolled()]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Set(all.map((c) => c?.deviceId)).size).toBe(1);
    await ensureEnrolled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('waits longer after each failure, and starts again once it succeeds', async () => {
    status = 401;
    let t = 1_000_000;
    await expect(ensureEnrolled(() => t)).rejects.toThrow();
    expect(await ensureEnrolled(() => t + 59_000)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    t += 61_000;
    await expect(ensureEnrolled(() => t)).rejects.toThrow();
    expect(await ensureEnrolled(() => t + 119_000)).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    status = 200;
    expect((await ensureEnrolled(() => t + 121_000))?.tenantId).toBe(TENANT);
    expect(fake.store.enrollState).toBeUndefined();
  });

  it('a new organisation does not inherit the old one\'s queue or policy', async () => {
    await ensureEnrolled();
    fake.store.queue = [{ id: 'x' }];
    fake.store.policy = { etag: 'old' };
    fake.store.flushState = { failures: 3, backoffUntil: 9e15 };
    fake.store.devManagedConfig = { tenantId: OTHER, enrollmentToken: 'enroll-token-0123456789', apiBaseUrl: 'https://api.example.test' };
    expect((await ensureEnrolled())?.tenantId).toBe(OTHER);
    expect(fake.store.queue).toBeUndefined();
    expect(fake.store.policy).toBeUndefined();
    expect(fake.store.flushState).toBeUndefined();
  });

  it('a failed move to a new organisation still leaves the old data behind', async () => {
    await ensureEnrolled();
    fake.store.queue = [{ id: 'x' }];
    fake.store.devManagedConfig = { tenantId: OTHER, enrollmentToken: 'enroll-token-0123456789', apiBaseUrl: 'https://api.example.test' };
    status = 500;
    await expect(ensureEnrolled()).rejects.toThrow();
    expect(fake.store.queue).toBeUndefined();
    expect(fake.store.device).toBeUndefined();
  });
});
