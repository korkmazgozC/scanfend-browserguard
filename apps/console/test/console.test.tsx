// @vitest-environment happy-dom
// Console SPA: hostile event data renders as text only; API responses are contract-checked.
import { randomUUID } from 'node:crypto';
import { DEFAULT_POLICY, type ConsoleEventsResponse, type ConsoleMe, type ConsolePlan, type ConsolePolicyResponse } from '@sbg/contracts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiFailure, createApi } from '../src/api.js';
import { App } from '../src/App.js';
import { detailOf, formatLastDay, formatRelative, siteOf } from '../src/format.js';
import { isReadOnly, planBanner } from '../src/plan.js';
import { fromDraft, validateDraft } from '../src/pages/Policy.js';
import { addDays, istanbulToday, rangeError, reportUrl } from '../src/pages/Report.js';
import { groupSecret } from '../src/pages/Security.js';
import { detectLang, translate } from '../src/i18n.js';
import en from '../locales/en.json';
import tr from '../locales/tr.json';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const XSS = '<img src=x onerror="window.__pwned=1">';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function fakeFetch(routes: Record<string, () => Response>) {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const impl = async (input: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${input}`);
    if (typeof init?.body === 'string') bodies.push(JSON.parse(init.body));
    const path = input.split('?')[0] ?? input;
    const route = routes[`${init?.method ?? 'GET'} ${path}`];
    return route === undefined ? json(404, { error: 'not_found', requestId: 'x' }) : route();
  };
  return { impl, calls, bodies };
}

async function render(fetchRoutes: Record<string, () => Response>, path = '/') {
  const { impl, calls, bodies } = fakeFetch(fetchRoutes);
  window.history.replaceState(null, '', path);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<App api={createApi(impl)} initialLang="tr" path={path} />);
  });
  // Let pending fetch promises settle.
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  return { host, calls, bodies, unmount: () => act(() => root.unmount()) };
}

const ME: ConsoleMe = { email: 'viewer@corp.example.test', role: 'viewer', mfa: false, permissions: ['events:read', 'policy:read'] };

afterEach(() => {
  document.body.replaceChildren();
});

describe('locales', () => {
  it('TR and EN have the same keys', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(tr).sort());
  });
  it('detects language and substitutes placeholders as text', () => {
    expect(detectLang('en-US')).toBe('en');
    expect(detectLang('tr-TR')).toBe('tr');
    expect(detectLang(undefined)).toBe('tr');
    expect(translate('en', 'detail_reason', XSS)).toBe(`Reason: ${XSS}`);
  });
});

describe('format', () => {
  it('summarises counts, files, reasons, extensions and errors', () => {
    const e = {
      id: randomUUID(),
      type: 'dlp' as const,
      ts: '2026-11-24T10:00:00.000Z',
      userEmail: null,
      domain: 'chatgpt.com',
      aiTool: 'chatgpt',
      counts: { tckn: 2, iban: 0, card: 1 },
      fileMeta: { ext: 'csv', sizeKb: 12 },
      overrideReason: 'ok',
      extensionCount: 3,
      errorCode: 'E1',
    };
    expect(siteOf(e)).toBe('chatgpt (chatgpt.com)');
    expect(detailOf('tr', e)).toEqual(['TCKN: 2, Kart: 1', 'Dosya: .csv, 12 KB', 'Gerekçe: ok', '3 eklenti', 'Hata kodu: E1']);
  });
});

describe('format: oversize DLP events (5 MB rule)', () => {
  it('a text DLP event without data types says it was too large to check; file or typed events do not', () => {
    const base = { id: randomUUID(), type: 'dlp' as const, ts: '2026-11-24T10:00:00.000Z', userEmail: null, action: 'warn' as const, channel: 'paste' as const };
    expect(detailOf('tr', base)).toEqual(['5 MB üstü metin: tamamı denetlenemedi']);
    expect(detailOf('tr', { ...base, counts: { tckn: 1 } }).join(' ')).not.toContain('5 MB');
    expect(detailOf('tr', { ...base, fileMeta: { ext: 'csv', sizeKb: 3 } }).join(' ')).not.toContain('5 MB');
    expect(detailOf('tr', { ...base, type: 'clickfix' })).toEqual([]);
  });
});

describe('api client', () => {
  it('rejects responses outside the contract', async () => {
    const api = createApi(async () => json(200, { ...ME, role: 'superadmin' }));
    await expect(api.me()).rejects.toBeInstanceOf(ApiFailure);
  });
  it('maps HTTP errors to ApiFailure with the status', async () => {
    const api = createApi(async () => json(403, { error: 'forbidden', requestId: 'r' }));
    await expect(api.me()).rejects.toMatchObject({ status: 403 });
  });
});

describe('App', () => {
  it('shows the login page with configured providers when there is no session', async () => {
    const { host } = await render({
      'GET /api/v1/console/me': () => json(401, { error: 'unauthorized', requestId: 'r' }),
      'GET /api/v1/console/auth/providers': () => json(200, { providers: ['entra', 'google'] }),
    });
    const links = [...host.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['Microsoft ile giriş yap', '/api/v1/console/auth/login?provider=entra'],
      ['Google ile giriş yap', '/api/v1/console/auth/login?provider=google'],
    ]);
  });

  it('renders hostile event fields as plain text (no elements, no handlers)', async () => {
    const page: ConsoleEventsResponse = {
      events: [
        {
          id: randomUUID(),
          type: 'dlp',
          ts: '2026-11-24T10:00:00.000Z',
          userEmail: 'user@corp.example.test',
          domain: 'chatgpt.com',
          action: 'warn_override',
          channel: 'paste',
          counts: { tckn: 1 },
          overrideReason: XSS,
        },
        { id: randomUUID(), type: 'error', ts: '2026-11-24T09:00:00.000Z', userEmail: null, errorCode: XSS.slice(0, 60) },
      ],
      next: null,
    };
    const { host } = await render({
      'GET /api/v1/console/me': () => json(200, ME),
      'GET /api/v1/console/events': () => json(200, page),
    });
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(host.querySelector('tbody img')).toBeNull();
    expect(host.textContent).toContain(`Gerekçe: ${XSS}`);
    expect(host.textContent).toContain('Uyarı aşıldı');
    expect(host.textContent).toContain('viewer@corp.example.test · İzleyici');
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('logs out via POST and returns to the login page', async () => {
    const { host, calls } = await render({
      'GET /api/v1/console/me': () => json(200, ME),
      'GET /api/v1/console/events': () => json(200, { events: [], next: null }),
      'POST /api/v1/console/auth/logout': () => new Response(null, { status: 204 }),
      'GET /api/v1/console/auth/providers': () => json(200, { providers: ['google'] }),
    });
    expect(host.textContent).toContain('Gösterilecek olay yok.');
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Çıkış');
    await act(async () => button?.click());
    for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(calls).toContain('POST /api/v1/console/auth/logout');
    expect(host.textContent).toContain('Konsola giriş');
  });

  it('shows a generic error when the session check fails unexpectedly', async () => {
    const { host } = await render({ 'GET /api/v1/console/me': () => json(500, { error: 'internal_error', requestId: 'r' }) });
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Bir hata oluştu. Lütfen sayfayı yenileyin.');
  });
});

const settle = async () => {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
const ADMIN: ConsoleMe = { email: 'admin@corp.example.test', role: 'admin', mfa: true, permissions: ['events:read', 'policy:read', 'policy:write'] };
const POLICY_V3: ConsolePolicyResponse = {
  version: 3,
  policy: { ...DEFAULT_POLICY, version: 3 },
  updatedAt: '2026-11-24T10:00:00.000Z',
  updatedBy: 'owner@corp.example.test',
};
const HISTORY = {
  entries: [
    { version: 3, ts: '2026-11-24T10:00:00.000Z', actor: XSS.slice(0, 40), changes: ['dlp', 'clickfix'] },
    { version: 2, ts: '2026-11-23T10:00:00.000Z', actor: null, changes: ['mode'] },
  ],
};
const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text);
const policyRoutes = (me: ConsoleMe, extra: Record<string, () => Response> = {}) => ({
  'GET /api/v1/console/me': () => json(200, me),
  'GET /api/v1/console/policy': () => json(200, POLICY_V3),
  'GET /api/v1/console/policy/history': () => json(200, HISTORY),
  'GET /api/v1/console/events': () => json(200, { events: [], next: null }),
  ...extra,
});
function setValue(el: HTMLTextAreaElement | HTMLSelectElement | HTMLInputElement, value: string) {
  const proto = Object.getPrototypeOf(el) as object;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

describe('policy page (S4-01)', () => {
  it('navigates between events and policy with history.pushState', async () => {
    const { host } = await render(policyRoutes(ME));
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Olaylar');
    const link = [...host.querySelectorAll('nav a')].find((a) => a.textContent === 'Politika') as HTMLAnchorElement;
    await act(async () => link.click());
    await settle();
    expect(window.location.pathname).toBe('/policy');
    expect(host.querySelector('h1')?.textContent).toBe('Politika');
  });

  it('viewer: read-only form, metadata and hostile history actor rendered as text', async () => {
    const { host } = await render(policyRoutes(ME), '/policy');
    expect(host.textContent).toContain('Rolünüz politikayı yalnızca görüntüleyebilir.');
    expect(host.textContent).toContain('owner@corp.example.test');
    expect(button(host, 'Kaydet')).toBeUndefined();
    expect([...host.querySelectorAll('fieldset')].every((f) => f.disabled)).toBe(true);
    expect(host.querySelectorAll('.history li')).toHaveLength(2);
    expect(host.querySelector('.history img')).toBeNull();
    expect(host.textContent).toContain('DLP, ClickFix');
    expect(host.textContent).toContain('bilinmeyen yönetici');
  });

  it('admin without MFA cannot edit and is told why', async () => {
    const { host } = await render(policyRoutes({ ...ADMIN, mfa: false }), '/policy');
    expect(host.textContent).toContain('Politikayı değiştirmek için Güvenlik sekmesinden iki adımlı doğrulamayı tamamlayın.');
    expect(button(host, 'Kaydet')).toBeUndefined();
  });

  it('admin with MFA saves the edited policy with the loaded version', async () => {
    let saved = false;
    const { host, bodies } = await render(
      policyRoutes(ADMIN, {
        'PUT /api/v1/console/policy': () => {
          saved = true;
          return json(200, { version: 4, changes: ['mode', 'dlp'] });
        },
      }),
      '/policy',
    );
    expect(button(host, 'Kaydet')?.disabled).toBe(true);
    const monitor = host.querySelector('input[name="mode"][value="monitor_only"]') as HTMLInputElement;
    await act(async () => monitor.click());
    const tckn = host.querySelector('select[name="dlp.actions.tckn"]') as HTMLSelectElement;
    await act(async () => setValue(tckn, 'mask'));
    const chatgpt = host.querySelector('input[name="dlp.allowedAiTools.chatgpt"]') as HTMLInputElement;
    await act(async () => chatgpt.click());
    const oversize = host.querySelector('select[name="dlp.oversize"]') as HTMLSelectElement;
    expect(oversize.value).toBe('block');
    await act(async () => setValue(oversize, 'warn'));
    const unmaskable = host.querySelector('select[name="dlp.unmaskableFiles"]') as HTMLSelectElement;
    expect(unmaskable.value).toBe('block');
    await act(async () => setValue(unmaskable, 'warn'));
    const reuse = host.querySelector('select[name="password.reuse"]') as HTMLSelectElement;
    expect(reuse.value).toBe('warn');
    await act(async () => setValue(reuse, 'block'));
    const aitm = host.querySelector('select[name="phishing.aitm"]') as HTMLSelectElement;
    expect(aitm.value).toBe('block');
    await act(async () => setValue(aitm, 'warn'));
    expect(button(host, 'Kaydet')?.disabled).toBe(false);
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    expect(saved).toBe(true);
    expect(bodies[0]).toMatchObject({
      expectedVersion: 3,
      policy: { mode: 'monitor_only', dlp: { actions: { tckn: 'mask' }, allowedAiTools: ['chatgpt'], oversize: 'warn', unmaskableFiles: 'warn' }, password: { reuse: 'block' }, phishing: { aitm: 'warn' } },
    });
    expect(host.querySelector('[role="status"]')?.textContent).toContain('sürüm 4');
  });

  it('409: shows the conflict message and reloads the latest version', async () => {
    const { host, calls } = await render(
      policyRoutes(ADMIN, { 'PUT /api/v1/console/policy': () => json(409, { error: 'conflict', requestId: 'r' }) }),
      '/policy',
    );
    const monitor = host.querySelector('input[name="mode"][value="monitor_only"]') as HTMLInputElement;
    await act(async () => monitor.click());
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('başka bir yönetici');
    expect(calls.filter((c) => c === 'GET /api/v1/console/policy')).toHaveLength(2);
    expect((host.querySelector('input[name="mode"][value="enforce"]') as HTMLInputElement).checked).toBe(true);
  });

  it('invalid domains are caught before any request is sent', async () => {
    const { host, calls } = await render(policyRoutes(ADMIN), '/policy');
    const idp = host.querySelector('textarea[name="password.idpDomains"]') as HTMLTextAreaElement;
    await act(async () => setValue(idp, 'login.example.com\nhttps://evil.example.com/x'));
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    expect(calls.some((c) => c.startsWith('PUT'))).toBe(false);
    expect(host.textContent).toContain('Geçersiz alan adı: https://evil.example.com/x');
    expect(idp.getAttribute('aria-invalid')).toBe('true');
  });
});

describe('drills (ADR-0013)', () => {
  const CAMPAIGN = '0b6d1d5e-3c1f-4b8e-9a51-6f3a7e2d9c10';

  it('admin starts a campaign from the policy page; it is sent on save with both scenarios and 7 days', async () => {
    const { host, bodies } = await render(policyRoutes(ADMIN, { 'PUT /api/v1/console/policy': () => json(200, { version: 4, changes: ['drill'] }) }), '/policy');
    const section = host.querySelector('[data-section="drill"]') as HTMLElement;
    await act(async () => button(section, 'Kampanya başlat')?.click());
    expect(section.textContent).toContain('Politikayı kaydedince geçerli olur.');
    expect(button(section, 'Kampanyayı durdur')).toBeDefined();
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    const drill = (bodies[0] as { policy: { drill: { scenarios: string[]; startsAt: string; endsAt: string } } }).policy.drill;
    expect(drill.scenarios).toEqual(['login', 'clickfix']);
    expect(Date.parse(drill.endsAt) - Date.parse(drill.startsAt)).toBe(7 * 86_400_000);
  });

  it('stopping an active campaign removes it from the policy', async () => {
    const active = {
      ...POLICY_V3,
      policy: { ...POLICY_V3.policy, drill: { campaign: CAMPAIGN, scenarios: ['login' as const], startsAt: new Date(Date.now() - 3_600_000).toISOString(), endsAt: new Date(Date.now() + 86_400_000).toISOString() } },
    };
    const { host, bodies } = await render(
      policyRoutes(ADMIN, { 'GET /api/v1/console/policy': () => json(200, active), 'PUT /api/v1/console/policy': () => json(200, { version: 4, changes: ['drill'] }) }),
      '/policy',
    );
    const section = host.querySelector('[data-section="drill"]') as HTMLElement;
    expect(section.textContent).toContain('Etkin kampanya');
    await act(async () => button(section, 'Kampanyayı durdur')?.click());
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    expect(bodies[0]).toMatchObject({ expectedVersion: 3 });
    expect((bodies[0] as { policy: object }).policy).not.toHaveProperty('drill');
  });

  it('results page shows device counts and shares only; drill events are not a filter on the events page', async () => {
    const rows = [{ campaign: CAMPAIGN, scenario: 'login', firstSeen: '2026-11-20T10:00:00.000Z', shown: 20, failed: 5, closed: 12 }];
    const { host } = await render(
      { 'GET /api/v1/console/me': () => json(200, ME), 'GET /api/v1/console/drills': () => json(200, { rows }) },
      '/drills',
    );
    const cells = [...host.querySelectorAll('tbody td')].map((td) => td.textContent);
    expect(cells.slice(1)).toEqual(['Sahte oturum açma penceresi', '20', '5 (%25)', '12 (%60)', '3 (%15)']);
    document.body.replaceChildren();
    const events = await render({ 'GET /api/v1/console/me': () => json(200, ME), 'GET /api/v1/console/events': () => json(200, { events: [], next: null }) });
    expect([...events.host.querySelectorAll('option')].map((o) => o.getAttribute('value'))).not.toContain('drill');
  });
});

describe('policy draft helpers', () => {
  const t = (k: string, ...s: (string | number)[]) => [k, ...s].join('|');
  const draft = (over: Partial<{ idpDomains: string; allowDomains: string; privacyNoticeUrl: string }>) => ({
    policy: DEFAULT_POLICY,
    idpDomains: 'login.microsoftonline.com',
    allowDomains: '',
    privacyNoticeUrl: '',
    ...over,
  });
  it('folds textareas (trimmed, lower-cased, blank lines dropped) and omits an empty URL', () => {
    const p = fromDraft(draft({ idpDomains: ' Login.Example.com \n\n sso.example.com ' }));
    expect(p.password.idpDomains).toEqual(['login.example.com', 'sso.example.com']);
    expect('privacyNoticeUrl' in p).toBe(false);
  });
  it('maps contract issues to field messages', () => {
    expect(validateDraft(draft({ allowDomains: 'a.example.com\na.example.com' }), t).errors).toEqual({ allowDomains: 'policy_err_duplicate' });
    expect(validateDraft(draft({ idpDomains: '' }), t).errors).toEqual({ idpDomains: 'policy_err_idp_required' });
    expect(validateDraft(draft({ privacyNoticeUrl: 'http://example.com' }), t).errors).toEqual({ privacyNoticeUrl: 'policy_err_url' });
    expect(validateDraft(draft({ privacyNoticeUrl: 'https://example.com/kvkk' }), t).policy?.privacyNoticeUrl).toBe('https://example.com/kvkk');
  });
});

describe('devices page (S4-02)', () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const device = (over: Record<string, unknown>) => ({
    id: randomUUID(),
    userEmail: 'user@corp.example.test',
    browser: 'chrome',
    browserVersion: '142',
    extensionVersion: '0.1.0',
    os: 'win',
    enrolledAt: '2026-10-01T10:00:00.000Z',
    lastSeenAt: ago(2 * 60_000),
    health: 'active',
    ...over,
  });
  const LIST = {
    devices: [
      device({ userEmail: XSS.slice(0, 40), lastSeenAt: null, health: 'stale', browser: 'edge' }),
      device({ lastSeenAt: ago(80 * 3_600_000), health: 'stale' }),
      device({ lastSeenAt: ago(5 * 3_600_000), health: 'quiet' }),
      device({}),
    ],
    summary: { stale: 2, quiet: 1, active: 1, revoked: 0 },
    next: null,
  };

  it('shows the summary, the 72-hour warning and per-device health; hostile values stay text', async () => {
    const { host, calls } = await render(
      { 'GET /api/v1/console/me': () => json(200, ME), 'GET /api/v1/console/devices': () => json(200, LIST) },
      '/devices',
    );
    expect(calls).toContain('GET /api/v1/console/devices');
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Cihazlar');
    expect(host.querySelector('.summary')?.textContent).toContain('4 cihaz');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('2 cihazdan 72 saattir');
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.getAttribute('data-health'))).toEqual(['stale', 'stale', 'quiet', 'active']);
    expect(rows[0]?.textContent).toContain('Kayıttan beri görülmedi');
    expect(rows[0]?.textContent).toContain('Edge 142');
    expect(rows[2]?.textContent).toContain('5 saat önce');
    expect(host.querySelector('tbody img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('filters by health through the API and hides the warning when nothing is stale', async () => {
    const { host, calls } = await render(
      {
        'GET /api/v1/console/me': () => json(200, ME),
        'GET /api/v1/console/devices': () => json(200, { devices: [], summary: { stale: 0, quiet: 0, active: 0, revoked: 0 }, next: null }),
      },
      '/devices',
    );
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain('Gösterilecek cihaz yok.');
    const select = host.querySelector('select') as HTMLSelectElement;
    await act(async () => setValue(select, 'stale'));
    await settle();
    expect(calls).toContain('GET /api/v1/console/devices?health=stale');
  });

  it('loads further pages with the cursor of the previous one and appends them once', async () => {
    const first = device({ lastSeenAt: ago(90 * 3_600_000), health: 'stale' });
    const second = device({ lastSeenAt: ago(6 * 3_600_000), health: 'quiet' });
    const cursor = { afterRevoked: false, afterTs: '2026-11-20T10:00:00.123456Z', afterId: first.id };
    const urls: string[] = [];
    const api = createApi(async (input) => {
      urls.push(input);
      if (input.startsWith('/api/v1/console/me')) return json(200, ME);
      if (!input.startsWith('/api/v1/console/devices')) return json(404, { error: 'not_found', requestId: 'x' });
      const summary = { stale: 1, quiet: 1, active: 0, revoked: 0 };
      // The second page repeats the first device (it moved while paging) and adds a new one.
      return input.includes('afterId=') ? json(200, { devices: [first, second], summary, next: null }) : json(200, { devices: [first], summary, next: cursor });
    });
    window.history.replaceState(null, '', '/devices');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<App api={api} initialLang="tr" path="/devices" />);
    });
    await settle();
    expect(host.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(host.textContent).not.toContain('İlk ');
    const more = host.querySelector('[data-devices-more]') as HTMLButtonElement;
    expect(more.textContent).toBe('Daha fazla yükle');
    await act(async () => more.click());
    await settle();
    expect(urls.at(-1)).toBe(`/api/v1/console/devices?afterRevoked=false&afterTs=${encodeURIComponent(cursor.afterTs)}&afterId=${first.id}`);
    expect([...host.querySelectorAll('tbody tr')].map((r) => r.getAttribute('data-health'))).toEqual(['stale', 'quiet']);
    expect(host.querySelector('.summary')?.textContent).toContain('2 cihaz');
    expect(host.querySelector('[data-devices-more]')).toBeNull();
    await act(() => root.unmount());
  });

  it('rejects a devices response outside the contract', async () => {
    const api = createApi(async () => json(200, { ...LIST, devices: [{ ...LIST.devices[0], secret: 'x' }] }));
    await expect(api.devices()).rejects.toBeInstanceOf(ApiFailure);
  });

  it('formats relative times in both languages', () => {
    const now = Date.parse('2026-11-24T12:00:00.000Z');
    expect(formatRelative('tr', '2026-11-24T11:55:00.000Z', now)).toBe('5 dakika önce');
    expect(formatRelative('en', '2026-11-21T12:00:00.000Z', now)).toBe('3 days ago');
    expect(formatRelative('en', '2026-11-24T11:59:40.000Z', now)).toBe('this minute');
  });
});

describe('extensions page (PRD F7/F8)', () => {
  const ext = (over: Record<string, unknown>) => ({
    extId: 'abcdefghijklmnopabcdefghijklmnop',
    name: 'Ext',
    version: '1.0.0',
    installType: 'normal',
    risk: 10,
    devices: 1,
    permissions: ['storage'],
    lastSeenAt: new Date(Date.now() - 3_600_000).toISOString(),
    ...over,
  });
  const LIST = {
    extensions: [
      ext({ extId: 'high', name: XSS.slice(0, 40), risk: 85, devices: 3, permissions: ['<all_urls>', 'cookies', 'debugger'] }),
      ext({ extId: 'medium', name: 'Medium', risk: 45 }),
      ext({ extId: 'none', name: 'Unscored', risk: null }),
    ],
    truncated: false,
  };

  it('lists extensions with risk level, device count and permissions as plain text', async () => {
    const { host, calls } = await render(
      { 'GET /api/v1/console/me': () => json(200, ME), 'GET /api/v1/console/extensions': () => json(200, LIST) },
      '/extensions',
    );
    expect(calls).toContain('GET /api/v1/console/extensions');
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Eklentiler');
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows.map((r) => r.getAttribute('data-risk'))).toEqual(['high', 'medium', 'unknown']);
    expect(rows[0]?.textContent).toContain('85');
    expect(rows[0]?.textContent).toContain('Yüksek');
    expect(rows[0]?.textContent).toContain('<all_urls>, cookies, debugger');
    expect(rows[2]?.textContent).toContain('Puanlanmadı');
    expect(host.querySelector('tbody img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('rejects an extensions response outside the contract', async () => {
    const api = createApi(async () => json(200, { ...LIST, extensions: [{ ...LIST.extensions[0], deviceIds: ['x'] }] }));
    await expect(api.extensions()).rejects.toBeInstanceOf(ApiFailure);
  });
});

describe('audit log page (PRD F8)', () => {
  const entry = (seq: number, over: Record<string, unknown> = {}) => ({
    seq,
    ts: '2026-11-24T10:00:00.000Z',
    actorKind: 'admin',
    actorEmail: 'owner@corp.example.test',
    action: 'policy.update',
    target: 'v2:mode',
    ...over,
  });

  it('shows entries with readable actions and actors, the chain status, and pages with beforeSeq', async () => {
    const { host, calls } = await render(
      {
        'GET /api/v1/console/me': () => json(200, ME),
        'GET /api/v1/console/audit': () =>
          json(200, {
            entries: [
              entry(3),
              entry(2, { actorKind: 'admin', actorEmail: null, action: 'console.logout', target: '' }),
              entry(1, { actorKind: 'operator', actorEmail: null, action: XSS.slice(0, 60), target: XSS.slice(0, 60) }),
            ],
            next: { beforeSeq: 1 },
            chainBrokenAt: null,
          }),
      },
      '/audit',
    );
    expect(calls).toContain('GET /api/v1/console/audit?limit=50');
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Denetim kaydı');
    expect(host.querySelector('.banner')?.textContent).toContain('doğrulandı');
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows[0]?.textContent).toContain('Politika değiştirildi');
    expect(rows[0]?.textContent).toContain('owner@corp.example.test');
    expect(rows[1]?.textContent).toContain('Konsoldan çıkış');
    expect(rows[1]?.textContent).toContain('Silinmiş yönetici');
    expect(rows[2]?.textContent).toContain('Sunucu operatörü');
    expect(host.querySelector('tbody img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    const more = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Daha eski kayıtlar');
    await act(async () => more?.click());
    await settle();
    expect(calls).toContain('GET /api/v1/console/audit?limit=50&beforeSeq=1');
  });

  it('warns when the hash chain does not verify', async () => {
    const { host } = await render(
      {
        'GET /api/v1/console/me': () => json(200, ME),
        'GET /api/v1/console/audit': () => json(200, { entries: [entry(1)], next: null, chainBrokenAt: 7 }),
      },
      '/audit',
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('7');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('bozulmuş');
  });
});

describe('report page (S4-03)', () => {
  it('defaults to the last 14 Istanbul days and links to the PDF without any API call', async () => {
    const { host, calls } = await render({ 'GET /api/v1/console/me': () => json(200, ME) }, '/report');
    // Only the shell's session and membership (ADR-0023) reads; the report page itself calls nothing.
    expect(calls).toEqual(['GET /api/v1/console/me', 'GET /api/v1/console/session/tenants']);
    const today = istanbulToday(Date.now());
    const link = host.querySelector<HTMLAnchorElement>('a.button.primary');
    expect(link?.textContent).toBe('PDF indir');
    expect(link?.getAttribute('href')).toBe(reportUrl(addDays(today, -13), today, 'tr'));
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Rapor');
  });

  it('shows the KVKK evidence pack (ADR-0012) only with compliance:read, defaulting to 30 days', async () => {
    const viewer = await render({ 'GET /api/v1/console/me': () => json(200, ME) }, '/report');
    expect(viewer.host.querySelector('[data-report="kvkk"]')).toBeNull();
    document.body.replaceChildren();
    const owner: ConsoleMe = { ...ADMIN, role: 'owner', permissions: [...ADMIN.permissions, 'reports:read', 'compliance:read'] };
    const { host } = await render({ 'GET /api/v1/console/me': () => json(200, owner) }, '/report');
    const today = istanbulToday(Date.now());
    const link = host.querySelector<HTMLAnchorElement>('[data-report="kvkk"] a.button.primary');
    expect(link?.getAttribute('href')).toBe(reportUrl(addDays(today, -29), today, 'tr', 'kvkk'));
    expect(host.querySelector('[data-report="kvkk"] h1')?.textContent).toBe('KVKK Uyum Kanıt Paketi');
  });

  it('validates the range like the API', () => {
    const today = '2026-11-24';
    expect(rangeError('2026-11-11', today, today)).toBeNull();
    expect(rangeError('2026-11-25', today, today)).toBe('order');
    expect(rangeError('2026-11-20', '2026-11-25', today)).toBe('future');
    expect(rangeError('2026-08-26', today, today)).toBe('too_long');
    expect(rangeError('2026-08-27', today, today)).toBeNull();
    expect(rangeError('2026-02-30', today, today)).toBe('invalid');
    expect(rangeError('', today, today)).toBe('invalid');
    expect(istanbulToday(Date.parse('2026-11-23T21:30:00.000Z'))).toBe('2026-11-24');
    expect(reportUrl('2026-11-01', '2026-11-14', 'en')).toBe('/api/v1/console/reports/shadow-ai.pdf?from=2026-11-01&to=2026-11-14&lang=en');
  });
});

describe('security page: two-step verification (ADR-0007)', () => {
  const NO_MFA: ConsoleMe = { ...ADMIN, mfa: false };
  const SETUP = { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', otpauthUri: 'otpauth://totp/Scanfend%20Browser%20Guard:admin%40corp.example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' };
  const CODES = [...'abcdefghij'].map((c) => `abcd${c}-efgh${c}`);
  const submit = async (host: HTMLElement) => {
    const form = host.querySelector('form');
    await act(async () => form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  };
  const enterCode = async (host: HTMLElement, code: string) => {
    const input = host.querySelector<HTMLInputElement>('input[name="code"]');
    if (input === null) throw new Error('no code input');
    await act(async () => setValue(input, code));
  };

  it('a non-MFA admin sees a banner that leads to the security tab; viewers do not', async () => {
    const { host } = await render(policyRoutes(NO_MFA, { 'GET /api/v1/console/mfa': () => json(200, { enrolled: false, sessionMfa: false, canEnroll: true, recoveryCodesLeft: 0 }) }), '/');
    const link = [...host.querySelectorAll('.banner a')].find((a) => a.textContent === 'Doğrula') as HTMLAnchorElement;
    expect(link).toBeDefined();
    await act(async () => link.click());
    for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(window.location.pathname).toBe('/security');
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Güvenlik');
    expect(host.querySelector('.banner')).toBeNull();
    const viewer = await render(policyRoutes(ME), '/');
    expect(viewer.host.querySelector('.banner')).toBeNull();
  });

  it('sets up an authenticator: QR as SVG rects, grouped manual key, code confirm, recovery codes once, session refreshed', async () => {
    let me: ConsoleMe = NO_MFA;
    const { host, calls, bodies } = await render(
      {
        'GET /api/v1/console/me': () => json(200, me),
        'GET /api/v1/console/mfa': () => json(200, { enrolled: false, sessionMfa: false, canEnroll: true, recoveryCodesLeft: 0 }),
        'POST /api/v1/console/mfa/setup': () => json(200, SETUP),
        'POST /api/v1/console/mfa/confirm': () => {
          me = { ...NO_MFA, mfa: true };
          return json(200, { recoveryCodes: CODES });
        },
      },
      '/security',
    );
    await act(async () => button(host, 'Kurulumu başlat')?.click());
    for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
    const svg = host.querySelector('svg.qr');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.querySelectorAll('rect').length).toBeGreaterThan(100);
    expect(host.querySelector('code.secret')?.textContent).toBe('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
    await enterCode(host, '123456');
    await submit(host);
    expect(bodies).toContainEqual({ code: '123456' });
    expect([...host.querySelectorAll('.recovery-codes code')].map((c) => c.textContent)).toEqual(CODES);
    expect(calls.filter((c) => c === 'GET /api/v1/console/me')).toHaveLength(2);
    expect(host.querySelector('.who .badge')).toBeNull();
  });

  it('steps up with a code or a recovery code and shows clear errors', async () => {
    let status = 400;
    const { host, bodies } = await render(
      {
        'GET /api/v1/console/me': () => json(200, NO_MFA),
        'GET /api/v1/console/mfa': () => json(200, { enrolled: true, sessionMfa: false, canEnroll: false, recoveryCodesLeft: 7 }),
        'POST /api/v1/console/mfa/verify': () => (status === 204 ? new Response(null, { status: 204 }) : json(status, { error: 'x', requestId: 'r' })),
      },
      '/security',
    );
    await enterCode(host, '000000');
    await submit(host);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Kod hatalı veya süresi geçmiş. Uygulamadaki güncel kodu girin.');
    status = 429;
    await submit(host);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Çok fazla deneme. 5 dakika sonra tekrar deneyin.');
    status = 204;
    await act(async () => button(host, 'Telefonum yanımda değil: kurtarma kodu kullan')?.click());
    await enterCode(host, 'abcde-fghij');
    await submit(host);
    expect(bodies.at(-1)).toEqual({ recoveryCode: 'abcde-fghij' });
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it('asks to sign in again when the setup window has passed', async () => {
    const { host } = await render(
      { 'GET /api/v1/console/me': () => json(200, NO_MFA), 'GET /api/v1/console/mfa': () => json(200, { enrolled: false, sessionMfa: false, canEnroll: false, recoveryCodesLeft: 0 }) },
      '/security',
    );
    expect(host.textContent).toContain('girişten sonraki 15 dakika içinde');
    expect(button(host, 'Kurulumu başlat')).toBeUndefined();
  });

  it('rejects an MFA setup response outside the contract', async () => {
    const api = createApi(async () => json(200, { ...SETUP, secret: 'not-base32!' }));
    await expect(api.mfaSetup()).rejects.toBeInstanceOf(ApiFailure);
    expect(groupSecret('ABCDEFGH')).toBe('ABCD EFGH');
  });
});

describe('plans and device revoke (ADR-0014)', () => {
  const PLAN: ConsolePlan = {
    state: 'active',
    plan: 'trial',
    seatLimit: 25,
    seatAllowance: 28,
    activeSeats: 12,
    startsAt: '2026-11-01T09:00:00.000Z',
    endsAt: '2026-12-01T21:00:00.000Z',
    graceEndsAt: '2026-12-15T21:00:00.000Z',
  };
  const OWNER: ConsoleMe = {
    email: 'owner@corp.example.test',
    role: 'owner',
    mfa: true,
    permissions: ['events:read', 'devices:read', 'reports:read', 'compliance:read', 'audit:read', 'policy:read', 'policy:write', 'devices:write', 'admins:manage'],
  };
  const DEV = {
    id: randomUUID(),
    userEmail: 'user@corp.example.test',
    browser: 'chrome',
    browserVersion: '142',
    extensionVersion: '0.1.0',
    os: 'win',
    enrolledAt: '2026-10-01T10:00:00.000Z',
    lastSeenAt: new Date().toISOString(),
    health: 'active',
  };
  const LIST = { devices: [DEV], summary: { active: 1 }, next: null };

  it('picks the banner: nothing below 90 %, then near, over the limit, at the allowance, grace and expired', () => {
    expect(planBanner(null)).toBeNull();
    expect(planBanner({ ...PLAN, state: 'unlimited', plan: null, seatLimit: null, seatAllowance: null })).toBeNull();
    expect(planBanner({ ...PLAN, activeSeats: 22 })).toBeNull();
    expect(planBanner({ ...PLAN, activeSeats: 23 })).toEqual({ kind: 'near' });
    expect(planBanner({ ...PLAN, activeSeats: 25 })).toEqual({ kind: 'near' });
    expect(planBanner({ ...PLAN, activeSeats: 26 })).toEqual({ kind: 'over' });
    expect(planBanner({ ...PLAN, activeSeats: 28 })).toEqual({ kind: 'full' });
    expect(planBanner({ ...PLAN, state: 'grace' })).toEqual({ kind: 'grace' });
    expect(planBanner({ ...PLAN, state: 'expired' })).toEqual({ kind: 'expired' });
    expect(isReadOnly({ ...PLAN, state: 'grace' })).toBe(false);
    expect(isReadOnly({ ...PLAN, state: 'expired' })).toBe(true);
    // The plan ends at the start of the next Istanbul day; the last valid day is shown.
    expect(formatLastDay('tr', '2026-12-01T21:00:00.000Z')).toBe('1 Ara 2026');
    expect(formatLastDay('en', '2026-12-01T21:00:00.000Z')).toBe('1 Dec 2026');
  });

  it('devices page shows the plan line; an owner revokes a device after confirming, then the list and plan reload', async () => {
    let planCalls = 0;
    const { host, calls } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/plan': () => {
          planCalls += 1;
          return json(200, PLAN);
        },
        'GET /api/v1/console/devices': () => json(200, LIST),
        [`POST /api/v1/console/devices/${DEV.id}/revoke`]: () => new Response(null, { status: 204 }),
      },
      '/devices',
    );
    expect(host.querySelector('.plan-line')?.textContent).toContain('Plan: Deneme · 12 / 25 kullanıcı · 1 Ara 2026 tarihine kadar geçerli.');
    expect(host.querySelector('[data-plan-banner]')).toBeNull();
    const ask = host.querySelector<HTMLButtonElement>(`[data-revoke="${DEV.id}"]`);
    expect(ask?.textContent).toBe('İptal et');
    await act(async () => ask?.click());
    expect(calls.filter((c) => c.startsWith('POST'))).toEqual([]);
    expect(host.textContent).toContain('Bu cihaz iptal edilsin mi?');
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-revoke-confirm="${DEV.id}"]`)?.click());
    await settle();
    expect(calls).toContain(`POST /api/v1/console/devices/${DEV.id}/revoke`);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Cihaz iptal edildi.');
    expect(calls.filter((c) => c === 'GET /api/v1/console/devices')).toHaveLength(2);
    expect(planCalls).toBe(2);
  });

  it('viewers see the plan but no revoke column; an unlimited tenant reads as unlimited', async () => {
    const viewer: ConsoleMe = { ...ME, permissions: ['events:read', 'devices:read', 'policy:read'] };
    const { host } = await render(
      {
        'GET /api/v1/console/me': () => json(200, viewer),
        'GET /api/v1/console/plan': () => json(200, { ...PLAN, state: 'unlimited', plan: null, seatLimit: null, seatAllowance: null, endsAt: null, startsAt: null, graceEndsAt: null }),
        'GET /api/v1/console/devices': () => json(200, LIST),
      },
      '/devices',
    );
    expect(host.querySelector('.plan-line')?.textContent).toContain('Plan: Sınırsız · 12 kullanıcı.');
    expect(host.querySelector('[data-revoke]')).toBeNull();
    expect(host.textContent).not.toContain('İşlem');
  });

  it('near the limit and over it, every tab shows the seat banner', async () => {
    const { host } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/plan': () => json(200, { ...PLAN, activeSeats: 26 }),
        'GET /api/v1/console/events': () => json(200, { events: [], next: null }),
      },
      '/',
    );
    const banner = host.querySelector('[data-plan-banner]');
    expect(banner?.getAttribute('data-plan-banner')).toBe('over');
    expect(banner?.className).toContain('danger');
    expect(banner?.textContent).toContain('Kullanıcı sınırı aşıldı: 26 / 25 kullanıcı. 28 kullanıcıya ulaşınca');
  });

  it('expired: red banner, the policy form is locked and report downloads are gone', async () => {
    const expired = { ...PLAN, state: 'expired' as const };
    const routes = { ...policyRoutes(OWNER), 'GET /api/v1/console/plan': () => json(200, expired) };
    const policy = await render(routes, '/policy');
    expect(policy.host.querySelector('[data-plan-banner="expired"]')?.textContent).toContain('Planınızın süresi doldu (son gün 1 Ara 2026). Konsol salt okunur');
    expect(policy.host.textContent).toContain('Planınızın süresi dolduğu için konsol salt okunur.');
    const fieldsets = [...policy.host.querySelectorAll('fieldset')];
    expect(fieldsets.length).toBeGreaterThan(0);
    expect(fieldsets.every((f) => f.disabled)).toBe(true);
    document.body.replaceChildren();

    const report = await render(routes, '/report');
    expect(report.host.querySelectorAll('a.button.primary')).toHaveLength(0);
    expect(report.host.querySelectorAll('button.primary[disabled]')).toHaveLength(2);
  });

  it('a 403 on revoke explains the two-step verification requirement', async () => {
    const { host } = await render(
      {
        'GET /api/v1/console/me': () => json(200, { ...OWNER, mfa: false }),
        'GET /api/v1/console/plan': () => json(200, PLAN),
        'GET /api/v1/console/devices': () => json(200, LIST),
        [`POST /api/v1/console/devices/${DEV.id}/revoke`]: () => json(403, { error: 'mfa_required', requestId: 'r' }),
      },
      '/devices',
    );
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-revoke="${DEV.id}"]`)?.click());
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-revoke-confirm="${DEV.id}"]`)?.click());
    await settle();
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Cihaz iptali için Güvenlik sekmesinden iki adımlı doğrulamayı tamamlayın.');
  });

  it('rejects a plan response outside the contract', async () => {
    const api = createApi(async () => json(200, { ...PLAN, tenantId: randomUUID() }));
    await expect(api.plan()).rejects.toBeInstanceOf(ApiFailure);
  });
});
