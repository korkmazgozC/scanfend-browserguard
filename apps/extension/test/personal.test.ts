// ADR-0015: personal mode. Without managed configuration the extension makes no network calls,
// keeps no event queue and takes its policy from the options page.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { EXT_ID, callMessageListener, installFakeChrome, type FakeChrome } from './fake-chrome.js';

const fake: FakeChrome = installFakeChrome();
const fetchMock = vi.fn(async () => new Response('{}', { status: 500 }));
vi.stubGlobal('fetch', fetchMock);

const OPTIONS = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/pages/options.html`, tab: { id: 9 }, frameId: 0 };
const AI = { id: EXT_ID, url: 'https://chatgpt.com/c/1', tab: { id: 3 }, frameId: 0 };
const MANAGED = { tenantId: '6f1d2b7e-8c1a-4b9e-9d2f-1a2b3c4d5e6f', enrollmentToken: 'enroll-token-0123456789', apiBaseUrl: 'https://api.example.test' };

const send = (msg: unknown, sender: object = OPTIONS) => callMessageListener(fake, msg, sender);
const mine: Policy = {
  ...DEFAULT_POLICY,
  dlp: { ...DEFAULT_POLICY.dlp, actions: { ...DEFAULT_POLICY.dlp.actions, card: 'warn', iban: 'block' }, messaging: false },
  password: { ...DEFAULT_POLICY.password, idpDomains: ['login.microsoftonline.com', 'sso.example.com'] },
  clickfix: { enabled: true, action: 'warn' },
};

beforeAll(async () => {
  await import('../src/background/index.js');
});

afterEach(() => {
  fake.managed = {};
  delete fake.store.localPolicy;
  delete fake.store.pwKeptSites;
});

describe('personal mode (no managed configuration)', () => {
  it('protects with the built-in policy and reports itself as not managed', async () => {
    expect(await send({ kind: 'getPolicy' }, AI)).toEqual({ policy: DEFAULT_POLICY });
    expect(await send({ kind: 'getSettings' })).toEqual({ managed: false, policy: DEFAULT_POLICY, keptSites: [] });
    expect(await send({ kind: 'getWelcomeInfo' })).toEqual({ managed: false });
  });

  it('saves the options-page policy and applies it to pages', async () => {
    expect(await send({ kind: 'saveSettings', policy: mine })).toEqual({ ok: true });
    expect(fake.store.localPolicy).toEqual(mine);
    expect(await send({ kind: 'getPolicy' }, AI)).toEqual({ policy: mine });
    expect(await send({ kind: 'resetSettings' })).toEqual({ ok: true });
    expect(await send({ kind: 'getPolicy' }, AI)).toEqual({ policy: DEFAULT_POLICY });
  });

  it('refuses a policy that is not a plain personal policy', async () => {
    const bad: Policy[] = [
      { ...mine, password: { ...mine.password, idpDomains: ['not a domain'] } },
      { ...mine, password: { ...mine.password, enabled: true, idpDomains: [] } },
      { ...mine, version: 7 },
      { ...mine, privacyNoticeUrl: 'https://example.com/notice' },
      {
        ...mine,
        drill: { campaign: '0b9d6c35-3a3f-4a43-9f8a-2b1b9b3f0c11', scenarios: ['login'], startsAt: '2026-11-01T00:00:00Z', endsAt: '2026-11-02T00:00:00Z' },
      },
    ];
    for (const policy of bad) expect(await send({ kind: 'saveSettings', policy })).toEqual({ ok: false });
    expect(fake.store.localPolicy).toBeUndefined();
  });

  it('answers settings messages only from its own pages', async () => {
    expect(await send({ kind: 'getSettings' }, AI)).toBeUndefined();
    expect(await send({ kind: 'saveSettings', policy: mine }, AI)).toBeUndefined();
    expect(await send({ kind: 'resetSettings' }, AI)).toBeUndefined();
    expect(fake.store.localPolicy).toBeUndefined();
  });

  it('two reports of the first password at once share one salt and store one hash', async () => {
    const IDP = { id: EXT_ID, url: 'https://accounts.google.com/signin', tab: { id: 4 }, frameId: 0 };
    delete fake.store.pwSalt;
    delete fake.store.pwHashes;
    await Promise.all([send({ kind: 'pwCapture', password: 'Correct-Horse-9!' }, IDP), send({ kind: 'pwCapture', password: 'Correct-Horse-9!' }, IDP)]);
    expect(fake.store.pwHashes).toHaveLength(1);
  });

  it('offers to keep using a reused password on a site, and remembers the choice (top frame only)', async () => {
    const IDP = { id: EXT_ID, url: 'https://accounts.google.com/signin', tab: { id: 4 }, frameId: 0 };
    const SITE = { id: EXT_ID, url: 'https://orcid.example.org/signin?x=1', tab: { id: 5 }, frameId: 0 };
    const FRAME = { ...SITE, frameId: 2 };
    await send({ kind: 'pwCapture', password: 'Correct-Horse-9!' }, IDP);
    expect(await send({ kind: 'pwCheck', password: 'Correct-Horse-9!' }, FRAME)).toEqual({ reuse: true });
    expect(await send({ kind: 'pwAllowSite' }, FRAME)).toEqual({ ok: false });
    expect(await send({ kind: 'pwAllowSite' }, { ...SITE, url: 'about:blank' })).toEqual({ ok: false });
    expect(fake.store.localPolicy).toBeUndefined();
    expect(await send({ kind: 'pwCheck', password: 'Correct-Horse-9!' }, SITE)).toEqual({ reuse: true, canAllow: true });
    expect(await send({ kind: 'pwAllowSite' }, SITE)).toEqual({ ok: true });
    expect(await send({ kind: 'pwAllowSite' }, SITE)).toEqual({ ok: true });
    expect(fake.store.pwKeptSites).toEqual(['orcid.example.org']);
    expect(await send({ kind: 'pwCheck', password: 'Correct-Horse-9!' }, SITE)).toEqual({ reuse: false });
    // Only the password check is relaxed: the policy, and so the phishing checks, are untouched.
    expect(fake.store.localPolicy).toBeUndefined();
    expect(await send({ kind: 'getPolicy' }, SITE)).toEqual({ policy: DEFAULT_POLICY });
    // Exact host only, and a name the policy schema would refuse (an intranet host) also works.
    expect(await send({ kind: 'pwCheck', password: 'Correct-Horse-9!' }, { ...SITE, url: 'https://evil.orcid.example.org/' })).toEqual({ reuse: true, canAllow: true });
    expect(await send({ kind: 'pwAllowSite' }, { ...SITE, url: 'http://intranet/login' })).toEqual({ ok: true });
    expect(fake.store.pwKeptSites).toEqual(['orcid.example.org', 'intranet']);
  });

  it('the settings page shows, edits and resets the kept sites', async () => {
    fake.store.pwKeptSites = ['orcid.example.org'];
    expect(await send({ kind: 'getSettings' })).toEqual({ managed: false, policy: DEFAULT_POLICY, keptSites: ['orcid.example.org'] });
    expect(await send({ kind: 'saveSettings', policy: mine, keptSites: ['a.example.com'] })).toEqual({ ok: true });
    expect(fake.store.pwKeptSites).toEqual(['a.example.com']);
    expect(await send({ kind: 'saveSettings', policy: mine })).toEqual({ ok: true });
    expect(fake.store.pwKeptSites).toEqual(['a.example.com']);
    expect(await send({ kind: 'resetSettings' })).toEqual({ ok: true });
    expect(fake.store.pwKeptSites).toBeUndefined();
  });

  it('a managed browser offers it unless the organisation blocks reuse (ADR-0031)', async () => {
    const SITE = { id: EXT_ID, url: 'https://orcid.example.org/signin', tab: { id: 6 }, frameId: 0 };
    const withReuse = (reuse?: 'warn' | 'block') => ({
      policy: { ...DEFAULT_POLICY, password: { ...DEFAULT_POLICY.password, ...(reuse ? { reuse } : {}) } },
      etag: 't',
    });
    fake.managed = MANAGED;
    fake.store.managedMode = true;
    delete fake.store.pwKeptSites;
    try {
      // Default (field absent) and an explicit warn: the user may keep the password on the site.
      for (const reuse of [undefined, 'warn'] as const) {
        fake.store.policy = withReuse(reuse);
        delete fake.store.pwKeptSites;
        expect(await send({ kind: 'pwCheck', password: 'Correct-Horse-9!' }, SITE)).toEqual({ reuse: true, canAllow: true, managed: true });
        expect(await send({ kind: 'pwCheck', password: 'Correct-Horse-9!' }, { ...SITE, frameId: 3 })).toEqual({ reuse: true });
        expect(await send({ kind: 'pwAllowSite' }, { ...SITE, frameId: 3 })).toEqual({ ok: false });
        expect(await send({ kind: 'pwAllowSite' }, SITE)).toEqual({ ok: true });
        expect(fake.store.pwKeptSites).toEqual(['orcid.example.org']);
        expect(await send({ kind: 'pwCheck', password: 'Correct-Horse-9!' }, SITE)).toEqual({ reuse: false });
      }
      // The organisation blocks reuse: nothing is offered or accepted, and a site kept earlier
      // no longer counts.
      fake.store.policy = withReuse('block');
      expect(await send({ kind: 'pwCheck', password: 'Correct-Horse-9!' }, SITE)).toEqual({ reuse: true });
      delete fake.store.pwKeptSites;
      expect(await send({ kind: 'pwAllowSite' }, SITE)).toEqual({ ok: false });
      expect(fake.store.pwKeptSites).toBeUndefined();
      expect(fake.store.localPolicy).toBeUndefined();
    } finally {
      delete fake.store.policy;
      delete fake.store.pwKeptSites;
      fake.managed = {};
      fake.store.managedMode = false;
    }
  });

  it('keeps no event queue and makes no network call', async () => {
    await send({ kind: 'event', event: { type: 'dlp', action: 'block', channel: 'paste', counts: { card: 1 } } }, AI);
    await send({ kind: 'event', event: { type: 'ai_usage', channel: 'page' } }, AI);
    const onInstalled = fake.events.onInstalled?.listeners[0] as unknown as (d: { reason: string }) => void;
    onInstalled({ reason: 'install' });
    await new Promise((r) => setTimeout(r, 50));
    expect(fake.store.queue ?? []).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('opens the settings when the toolbar icon is clicked', () => {
    const onClicked = fake.events.actionClicked?.listeners[0] as unknown as () => void;
    onClicked();
    expect(fake.optionsOpened).toBe(1);
  });
});

describe('managed mode', () => {
  it('ignores the personal policy and refuses changes', async () => {
    fake.store.localPolicy = mine;
    fake.managed = MANAGED;
    // Chrome reports the new configuration; boot() re-reads it.
    (fake.events.managedChanged?.listeners[0] as unknown as () => void)();
    await vi.waitFor(() => expect(fake.store.managedMode).toBe(true));
    const reply = (await send({ kind: 'getSettings' })) as { managed: boolean; policy: Policy };
    expect(reply.managed).toBe(true);
    expect(reply.policy).toEqual(DEFAULT_POLICY);
    expect(await send({ kind: 'saveSettings', policy: DEFAULT_POLICY })).toEqual({ ok: false });
    expect(await send({ kind: 'resetSettings' })).toEqual({ ok: false });
    expect(fake.store.localPolicy).toEqual(mine);
    expect(await send({ kind: 'getWelcomeInfo' })).toEqual({ managed: true });
  });
});
