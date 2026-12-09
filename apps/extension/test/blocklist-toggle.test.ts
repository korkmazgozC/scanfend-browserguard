// Block list rules follow the policy: removed when phishing protection is off, back when it is on.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLICY } from '@sbg/contracts';
import { installFakeChrome, type FakeChrome } from './fake-chrome.js';

const fake: FakeChrome = installFakeChrome();
(globalThis as unknown as { __DEV__: boolean }).__DEV__ = true;

let enabled = true;
let version = 1;
let listFetches = 0;
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'Content-Type': 'application/json' } });
vi.stubGlobal(
  'fetch',
  vi.fn(async (input: URL | string) => {
    if (new URL(String(input)).pathname === '/api/v1/policy') {
      version += 1;
      return json({ etag: `"v${version}"`, policy: { ...DEFAULT_POLICY, version, phishing: { ...DEFAULT_POLICY.phishing, enabled, blocklistVersion: '5' } } });
    }
    listFetches += 1;
    return json({ version: '5', domains: ['phish.example.org'] });
  }),
);

const TENANT = '6f1d2b7e-8c1a-4b9e-9d2f-1a2b3c4d5e6f';
const creds = { deviceId: '0b9d6c35-3a3f-4a43-9f8a-2b1b9b3f0c11', deviceSecret: 's'.repeat(43), apiBaseUrl: 'https://api.example.test', tenantId: TENANT };

beforeAll(() => {
  fake.store.devManagedConfig = { tenantId: TENANT, enrollmentToken: 'enroll-token-0123456789', apiBaseUrl: 'https://api.example.test' };
  fake.store.managedMode = true;
});

describe('block list rules', () => {
  it('come back when phishing protection is switched off and on with the same list version', async () => {
    const { refreshPolicy } = await import('../src/background/policy.js');
    await refreshPolicy(creds);
    expect(fake.dynamicRules).toHaveLength(1);
    enabled = false;
    await refreshPolicy(creds);
    expect(fake.dynamicRules).toHaveLength(0);
    enabled = true;
    await refreshPolicy(creds);
    expect(fake.dynamicRules).toHaveLength(1);
    expect(listFetches).toBe(1); // same version: the stored list is reused
  });
});
