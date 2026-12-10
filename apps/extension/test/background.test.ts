import { createHash, createHmac } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_POLICY, type Event } from '@sbg/contracts';
import { EXT_ID, callMessageListener, installFakeChrome, type FakeChrome } from './fake-chrome.js';
import { PW_CHECKS_PER_MINUTE, createCheckBudget } from '../src/background/password.js';

const fake: FakeChrome = installFakeChrome();
(globalThis as unknown as { __DEV__: boolean }).__DEV__ = true;

// Capture every network body. The real background code is exercised end to end.
const bodies: string[] = [];
const fetchMock = vi.fn(async (input: URL | string, init?: RequestInit) => {
  const url = new URL(String(input));
  if (typeof init?.body === 'string') bodies.push(init.body);
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
  switch (url.pathname) {
    case '/api/v1/enroll':
      return json({ deviceId: '0b9d6c35-3a3f-4a43-9f8a-2b1b9b3f0c11', deviceSecret: 's'.repeat(43) });
    case '/api/v1/policy':
      return json({ etag: '"v1"', policy: { ...DEFAULT_POLICY, version: 1 } });
    case '/api/v1/intel/blocklist':
      return json({ version: '0', domains: [] });
    case '/api/v1/events':
      return json({ accepted: 1 });
    default:
      return json({}, 404);
  }
});
vi.stubGlobal('fetch', fetchMock);

const TENANT = '6f1d2b7e-8c1a-4b9e-9d2f-1a2b3c4d5e6f';
const IDP = { id: EXT_ID, url: 'https://login.microsoftonline.com/common/login', tab: { id: 1 } };
const EVIL = { id: EXT_ID, url: 'https://evil-login.example.net/x?y=1', tab: { id: 2 } };
const AI = { id: EXT_ID, url: 'https://chatgpt.com/c/123?q=secret', tab: { id: 3 } };
const PASSWORD = 'Correct-Horse-9!';

beforeAll(async () => {
  fake.store.devManagedConfig = { tenantId: TENANT, enrollmentToken: 'enroll-token-0123456789', apiBaseUrl: 'https://api.example.test' };
  await import('../src/background/index.js');
});

const queue = () => (fake.store.queue ?? []) as Event[];

describe('alarms', () => {
  it('a reload (alarms cleared) sends the inventory once, not again a minute later', async () => {
    fake.alarms.clear();
    const onInstalled = fake.events.onInstalled?.listeners[0] as unknown as (d: { reason: string }) => void;
    onInstalled({ reason: 'update' });
    await vi.waitFor(() => expect(fake.alarms.size).toBe(4));
    // onInstalled already sent the inventory, so its alarm must first fire a full period later.
    expect(fake.alarms.get('inventory')).toEqual({ periodInMinutes: 24 * 60, delayInMinutes: 24 * 60 });
  });
});

describe('wake-up bursts', () => {
  it('several onInstalled events in a row send one heartbeat and one inventory', async () => {
    await new Promise((r) => setTimeout(r, 50)); // let earlier boots finish
    fake.store.queue = [];
    bodies.length = 0;
    delete fake.store.lastBootAt;
    delete fake.store.lastInventoryAt;
    // Events leave either still queued or already flushed to the API.
    const sent = (type: string) =>
      [...queue(), ...bodies.flatMap((b) => (JSON.parse(b) as { events?: Event[] }).events ?? [])].filter((e) => e.type === type).length;
    const onInstalled = fake.events.onInstalled?.listeners[0] as unknown as (d: { reason: string }) => void;
    onInstalled({ reason: 'update' });
    onInstalled({ reason: 'update' });
    await vi.waitFor(() => expect(sent('extension_inventory')).toBe(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(sent('extension_inventory')).toBe(1);
    expect(sent('heartbeat')).toBe(1);
  });
});

describe('BEC sender memory (ADR-0009)', () => {
  const MAIL = { id: EXT_ID, url: 'https://mail.google.com/mail/u/0/#inbox/abc', tab: { id: 4 } };
  const check = (domain: string, sender: object = MAIL) => callMessageListener(fake, { kind: 'becCheck', domain }, sender);

  it('learns domains as hashes only and spots look-alikes of them', async () => {
    await callMessageListener(fake, { kind: 'becLearn', domains: ['tedarikci.com.tr', 'garanti.com.tr'] }, MAIL);
    const stored = JSON.stringify(fake.store.becKnown);
    expect(stored).not.toMatch(/tedarikci|garanti/);
    expect(await check('mail.tedarikci.com.tr')).toEqual({ known: true, lookalike: false });
    expect(await check('tedarikcii.com')).toEqual({ known: false, lookalike: true });
    expect(await check('garnti.com.tr')).toEqual({ known: false, lookalike: true });
    expect(await check('akbank.com')).toEqual({ known: false, lookalike: false });
  });

  it('never learns a look-alike of a remembered domain', async () => {
    await callMessageListener(fake, { kind: 'becLearn', domains: ['tedarikci-tr.com'] }, MAIL);
    expect(await check('tedarikci-tr.com')).toEqual({ known: false, lookalike: true });
  });

  it('ignores pages that are not web mail', async () => {
    const before = JSON.stringify(fake.store.becKnown);
    await callMessageListener(fake, { kind: 'becLearn', domains: ['evil.example.com'] }, AI);
    expect(JSON.stringify(fake.store.becKnown)).toBe(before);
    expect(await check('tedarikci.com.tr', AI)).toBeUndefined();
  });
});

describe('background message boundary', () => {
  it('rejects messages from other extensions', async () => {
    expect(await callMessageListener(fake, { kind: 'getPolicy' }, { id: 'other', url: AI.url })).toBe('__rejected__');
  });
  it('rejects malformed messages', async () => {
    expect(await callMessageListener(fake, { kind: 'getPolicy', extra: 1 }, AI)).toBe('__rejected__');
    expect(await callMessageListener(fake, { kind: 'runScript', code: 'x' }, AI)).toBe('__rejected__');
  });
  it('answers getPolicy', async () => {
    expect(await callMessageListener(fake, { kind: 'getPolicy' }, AI)).toMatchObject({ policy: { dlp: { enabled: true } } });
  });
});

describe('events', () => {
  beforeEach(() => {
    fake.store.queue = [];
  });
  it('derives domain/aiTool from the sender URL, never the full URL', async () => {
    await callMessageListener(fake, { kind: 'event', event: { type: 'dlp', action: 'block', channel: 'paste', counts: { tckn: 1 } } }, AI);
    const [e] = queue();
    expect(e).toMatchObject({ type: 'dlp', domain: 'chatgpt.com', aiTool: 'chatgpt', counts: { tckn: 1 } });
    expect(JSON.stringify(e)).not.toContain('/c/123');
  });
  it('messaging DLP events carry the app domain and no aiTool; messaging never yields ai_usage', async () => {
    const WA = { id: EXT_ID, url: 'https://web.whatsapp.com/chat/905551112233', tab: { id: 4 } };
    await callMessageListener(fake, { kind: 'event', event: { type: 'dlp', action: 'block', channel: 'submit', counts: { iban: 1 } } }, WA);
    await callMessageListener(fake, { kind: 'event', event: { type: 'ai_usage', channel: 'page' } }, WA);
    expect(queue()).toHaveLength(1);
    const [e] = queue();
    expect(e).toMatchObject({ type: 'dlp', domain: 'web.whatsapp.com', counts: { iban: 1 } });
    expect(e?.aiTool).toBeUndefined();
    expect(JSON.stringify(e)).not.toContain('905551112233');
  });
  it('drops dlp events from non-catalog sites', async () => {
    await callMessageListener(fake, { kind: 'event', event: { type: 'dlp', action: 'block' } }, EVIL);
    expect(queue()).toHaveLength(0);
  });
  it('masks personal data typed into the override reason', async () => {
    await callMessageListener(
      fake,
      { kind: 'event', event: { type: 'dlp', action: 'warn_override', channel: 'paste', overrideReason: 'müşteri 20433218148 onayladı' } },
      AI,
    );
    expect(queue()[0]?.overrideReason).toBe(`müşteri ${'*'.repeat(11)} onayladı`);
  });
  it('rate-limits ai_usage to one visit per 30 minutes per host', async () => {
    fake.store.aiVisits = {};
    await callMessageListener(fake, { kind: 'event', event: { type: 'ai_usage', channel: 'page' } }, AI);
    await callMessageListener(fake, { kind: 'event', event: { type: 'ai_usage', channel: 'page' } }, AI);
    expect(queue().filter((e) => e.type === 'ai_usage')).toHaveLength(1);
  });
  it('counts one visit when several tabs report at once (code review)', async () => {
    fake.store.aiVisits = {};
    fake.store.queue = [];
    const msg = { kind: 'event', event: { type: 'ai_usage', channel: 'page' } };
    await Promise.all([1, 2, 3].map((id) => callMessageListener(fake, msg, { ...AI, tab: { id } })));
    expect(queue().filter((e) => e.type === 'ai_usage')).toHaveLength(1);
  });
});

describe('password check budget (code review: reuse oracle)', () => {
  it('allows a fixed number of checks per tab per window', () => {
    let now = 0;
    const take = createCheckBudget(2, 60_000, () => now);
    expect(take(1)).toBe('ok');
    expect(take(1)).toBe('ok');
    expect(take(1)).toBe('first_denial');
    expect(take(1)).toBe('denied');
    expect(take(2)).toBe('ok'); // other tabs are independent
    now = 60_000;
    expect(take(1)).toBe('ok');
    expect(take(1)).toBe('ok');
    expect(take(1)).toBe('first_denial');
  });
  it('stops checking after too many checks from one tab and records one error', async () => {
    await callMessageListener(fake, { kind: 'pwCapture', password: PASSWORD }, IDP);
    const captured = fake.store.pwHashes;
    fake.store.pwHashes = []; // cheap checks while the budget is used up
    const SPAM = { id: EXT_ID, url: 'https://spam.example.org/', tab: { id: 77 } };
    for (let i = 0; i < PW_CHECKS_PER_MINUTE; i++) await callMessageListener(fake, { kind: 'pwCheck', password: `guess-${i}` }, SPAM);
    fake.store.pwHashes = captured;
    fake.store.queue = [];
    expect(await callMessageListener(fake, { kind: 'pwCheck', password: PASSWORD }, SPAM)).toEqual({ reuse: false });
    expect(await callMessageListener(fake, { kind: 'pwCheck', password: PASSWORD }, SPAM)).toEqual({ reuse: false });
    expect(queue().filter((e) => e.type === 'error' && e.errorCode === 'pw_rate_limited')).toHaveLength(1);
  });
  it('answers no check that does not come from a tab', async () => {
    await callMessageListener(fake, { kind: 'pwCapture', password: PASSWORD }, IDP);
    expect(await callMessageListener(fake, { kind: 'pwCheck', password: PASSWORD }, { id: EXT_ID, url: 'https://evil-login.example.net/' })).toEqual({ reuse: false });
  });
});

describe('password reuse (S3-01 acceptance)', () => {
  it('blocks reuse on another site and never sends the password or its hash', async () => {
    // Shorter PBKDF2 is NOT used here: this is the production path (600k iterations).
    await callMessageListener(fake, { kind: 'pwCapture', password: PASSWORD }, IDP);
    const hashes = fake.store.pwHashes as string[];
    expect(hashes).toHaveLength(1);

    expect(await callMessageListener(fake, { kind: 'pwCheck', password: PASSWORD }, EVIL)).toEqual({ reuse: true });
    expect(await callMessageListener(fake, { kind: 'pwCheck', password: 'other-password' }, EVIL)).toEqual({ reuse: false });
    // On the IdP itself the check is skipped.
    expect(await callMessageListener(fake, { kind: 'pwCheck', password: PASSWORD }, IDP)).toEqual({ reuse: false });

    await callMessageListener(fake, { kind: 'event', event: { type: 'password_reuse', action: 'block', channel: 'submit' } }, EVIL);
    const evt = queue().find((e) => e.type === 'password_reuse');
    expect(evt?.domain).toBe('example.net');

    // Force a flush through the real transport.
    const flushAlarm = fake.events.onAlarm?.listeners[0] as unknown as (a: { name: string }) => void;
    flushAlarm({ name: 'flush' });
    await vi.waitFor(() => expect(bodies.some((b) => b.includes('password_reuse'))).toBe(true));

    const all = bodies.join('\n');
    expect(all).not.toContain(PASSWORD);
    for (const h of hashes) expect(all).not.toContain(h);
    expect(all).not.toContain(String(fake.store.pwSalt));
    expect(JSON.stringify(fake.store.queue)).not.toContain(PASSWORD);
  }, 30_000);
});

describe('transport signing', () => {
  it('signs METHOD|PATH|TS|sha256(body) with HMAC-SHA256 (base64url)', async () => {
    const { signRequest } = await import('../src/background/transport.js');
    const creds = { deviceId: '0b9d6c35-3a3f-4a43-9f8a-2b1b9b3f0c11', deviceSecret: 'k'.repeat(43) };
    const h = await signRequest(creds, 'POST', '/api/v1/events', '{"a":1}', 1_700_000_000_000);
    const bodyHash = createHash('sha256').update('{"a":1}').digest('hex');
    const expected = createHmac('sha256', creds.deviceSecret).update(`POST|/api/v1/events|1700000000000|${bodyHash}`).digest('base64url');
    expect(h).toEqual({ Authorization: `Device ${creds.deviceId}.${expected}`, 'X-Ts': '1700000000000' });
  });
  it('refuses to send events with fields outside the contract', async () => {
    const { postEvents } = await import('../src/background/transport.js');
    const creds = { deviceId: '0b9d6c35-3a3f-4a43-9f8a-2b1b9b3f0c11', deviceSecret: 'k'.repeat(43), apiBaseUrl: 'https://api.example.test', tenantId: TENANT };
    const bad = { id: crypto.randomUUID(), type: 'dlp', ts: new Date().toISOString(), text: 'leak' } as unknown as Event;
    await expect(postEvents(creds, { events: [bad] })).rejects.toThrow();
  });
  it('sends the running versions as headers, never in the body (ADR-0030)', async () => {
    const { postEvents } = await import('../src/background/transport.js');
    const creds = { deviceId: '0b9d6c35-3a3f-4a43-9f8a-2b1b9b3f0c11', deviceSecret: 'k'.repeat(43), apiBaseUrl: 'https://api.example.test', tenantId: TENANT };
    const beat = { id: crypto.randomUUID(), type: 'heartbeat' as const, ts: new Date().toISOString() };
    const headersOf = () => (fetchMock.mock.calls.at(-1)?.[1]?.headers ?? {}) as Record<string, string>;
    await postEvents(creds, { events: [beat] }, { extensionVersion: '0.9.0', browserVersion: '158' });
    expect(headersOf()).toMatchObject({ 'x-sbg-ext-version': '0.9.0', 'x-sbg-browser-version': '158' });
    expect(bodies.at(-1)).toBe(JSON.stringify({ events: [beat] }));
    // Anything that is not a plain version string is left out altogether.
    await postEvents(creds, { events: [beat] }, { extensionVersion: 'a b\r\nX: y' });
    expect(Object.keys(headersOf()).some((h) => h.startsWith('x-sbg-'))).toBe(false);
    await postEvents(creds, { events: [beat] });
    expect(Object.keys(headersOf()).some((h) => h.startsWith('x-sbg-'))).toBe(false);
  });
  it('reads the running versions without throwing', async () => {
    const { deviceVersions } = await import('../src/background/enroll.js');
    const v = deviceVersions();
    expect(v.extensionVersion === undefined || /^[\w.-]{1,32}$/.test(v.extensionVersion)).toBe(true);
  });
  it('refuses plain-http API URLs (except localhost)', async () => {
    const { postEvents } = await import('../src/background/transport.js');
    const creds = { deviceId: '0b9d6c35-3a3f-4a43-9f8a-2b1b9b3f0c11', deviceSecret: 'k'.repeat(43), apiBaseUrl: 'http://api.example.test', tenantId: TENANT };
    const ok = { id: crypto.randomUUID(), type: 'heartbeat' as const, ts: new Date().toISOString() };
    await expect(postEvents(creds, { events: [ok] })).rejects.toThrow('insecure_api_url');
  });
});

describe('blocklist navigation', () => {
  it('redirects blocklisted navigations to the extension blocked page', async () => {
    fake.store.blocklist = { version: '7', domains: ['phish.example.org'] };
    const listener = fake.events.tabsOnUpdated?.listeners[0] as unknown as (id: number, info: { url?: string }) => void;
    listener(9, { url: 'https://login.phish.example.org/path?token=abc' });
    await vi.waitFor(() => expect(fake.tabsUpdated).toHaveLength(1));
    expect(fake.tabsUpdated[0]?.url).toBe(`chrome-extension://${EXT_ID}/pages/blocked.html?d=phish.example.org`);
    await vi.waitFor(() => expect(queue().find((e) => e.type === 'phishing_block')?.domain).toBe('example.org'));
  });
});

describe('AiTM proxy block (ADR-0020)', () => {
  const PROXY = { id: EXT_ID, url: 'https://login.m1crosoft-sso.example.net/common/oauth2/authorize?x=1', tab: { id: 11 }, frameId: 0 };
  const block = (sender: object = PROXY) => callMessageListener(fake, { kind: 'aitmBlock', brand: 'microsoft' }, sender);
  const withPhishing = (phishing: object, password: object = {}) => {
    fake.store.policy = {
      etag: '"va"',
      policy: { ...DEFAULT_POLICY, version: 10, phishing: { ...DEFAULT_POLICY.phishing, ...phishing }, password: { ...DEFAULT_POLICY.password, ...password } },
    };
  };
  beforeEach(() => {
    fake.store.queue = [];
    fake.tabsUpdated.length = 0;
    withPhishing({});
  });

  it('moves the tab to the blocked page and records a page block with the registrable domain', async () => {
    await block();
    expect(fake.tabsUpdated).toEqual([
      { tabId: 11, url: `chrome-extension://${EXT_ID}/pages/blocked.html?d=login.m1crosoft-sso.example.net&r=aitm_microsoft` },
    ]);
    const ev = queue().find((e) => e.type === 'phishing_block');
    expect(ev).toMatchObject({ action: 'block', channel: 'page', domain: 'example.net' });
    expect(JSON.stringify(queue())).not.toContain('oauth2');
  });

  it('does nothing for frames, official or allowed hosts, warn, or phishing off', async () => {
    await block({ ...PROXY, frameId: 2 });
    await block({ ...PROXY, url: 'https://login.microsoftonline.com/common/login' });
    withPhishing({}, { allowDomains: ['example.net'] });
    await block();
    withPhishing({ aitm: 'warn' });
    await block();
    withPhishing({ enabled: false });
    await block();
    expect(fake.tabsUpdated).toEqual([]);
    expect(queue().filter((e) => e.type === 'phishing_block')).toEqual([]);
  });
});

describe('drill (ADR-0013)', () => {
  const CAMPAIGN = '0b6d1d5e-3c1f-4b8e-9a51-6f3a7e2d9c10';
  const NEWS = { id: EXT_ID, url: 'https://haber.example.com/gundem/1?u=42', tab: { id: 5 }, frameId: 0 };
  const claim = (sender: object = NEWS) => callMessageListener(fake, { kind: 'drillClaim' }, sender);
  const outcome = (o: string, sender: object = NEWS) => callMessageListener(fake, { kind: 'drillOutcome', outcome: o }, sender);
  const withDrill = (drill: object | undefined) => {
    fake.store.policy = { etag: '"vd"', policy: { ...DEFAULT_POLICY, version: 9, ...(drill ? { drill } : {}) } };
  };
  const active = (scenarios = ['login']) => ({
    campaign: CAMPAIGN,
    scenarios,
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 86_400_000).toISOString(),
  });

  beforeEach(() => {
    fake.store.queue = [];
    delete fake.store.drill;
    vi.spyOn(Math, 'random').mockReturnValue(0); // due right away, first scenario
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('no campaign, no drill', async () => {
    withDrill(undefined);
    expect(await claim()).toEqual({ scenario: null });
    expect(queue()).toHaveLength(0);
  });

  it('shows one drill per campaign and device; the event has no domain or URL', async () => {
    withDrill(active());
    expect(await claim()).toEqual({ scenario: 'login' });
    expect(await claim()).toEqual({ scenario: null });
    const [e] = queue();
    expect(e).toMatchObject({ type: 'drill', drill: { campaign: CAMPAIGN, scenario: 'login', outcome: 'shown' } });
    expect(e?.domain).toBeUndefined();
    expect(JSON.stringify(e)).not.toContain('haber');
  });

  it('records a single outcome; later reports and reports without a drill are ignored', async () => {
    withDrill(active(['clickfix']));
    await outcome('failed');
    expect(queue()).toHaveLength(0);
    await claim();
    await outcome('failed');
    await outcome('closed');
    expect(queue().map((e) => e.drill?.outcome)).toEqual(['shown', 'failed']);
    expect(queue()[1]?.drill?.scenario).toBe('clickfix');
  });

  it('waits for the random due time and never runs outside the window', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    withDrill(active());
    expect(await claim()).toEqual({ scenario: null });
    withDrill({ ...active(), startsAt: new Date(Date.now() + 60_000).toISOString() });
    expect(await claim()).toEqual({ scenario: null });
    expect(queue()).toHaveLength(0);
  });

  it('skips sub-frames, AI tools, messaging, web mail, IdP and trusted Turkish brand hosts', async () => {
    withDrill(active());
    for (const url of [
      'https://chatgpt.com/',
      'https://web.whatsapp.com/',
      'https://mail.google.com/mail/u/0/',
      'https://login.microsoftonline.com/x',
      'https://www.turkiye.gov.tr/',
      'https://api.example.test/console',
    ]) {
      expect(await claim({ ...NEWS, url })).toEqual({ scenario: null });
    }
    expect(await claim({ ...NEWS, frameId: 3 })).toEqual({ scenario: null });
    expect(queue()).toHaveLength(0);
    expect(await claim()).toEqual({ scenario: 'login' });
  });

  it('a new campaign gives the device a new drill', async () => {
    withDrill(active());
    await claim();
    withDrill({ ...active(), campaign: '5a1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d' });
    expect(await claim()).toEqual({ scenario: 'login' });
  });
});
