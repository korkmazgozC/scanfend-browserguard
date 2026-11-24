// @vitest-environment happy-dom
// Console SPA: hostile event data renders as text only; API responses are contract-checked.
import { randomUUID } from 'node:crypto';
import { DEFAULT_POLICY, type ConsoleEventsResponse, type ConsoleMe, type ConsolePolicyResponse } from '@sbg/contracts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiFailure, createApi } from '../src/api.js';
import { App } from '../src/App.js';
import { detailOf, siteOf } from '../src/format.js';
import { fromDraft, validateDraft } from '../src/pages/Policy.js';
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
function setValue(el: HTMLTextAreaElement | HTMLSelectElement, value: string) {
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
    expect(host.textContent).toContain('Politikayı değiştirmek için MFA ile giriş yapmalısınız.');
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
    expect(button(host, 'Kaydet')?.disabled).toBe(false);
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    expect(saved).toBe(true);
    expect(bodies[0]).toMatchObject({
      expectedVersion: 3,
      policy: { mode: 'monitor_only', dlp: { actions: { tckn: 'mask' }, allowedAiTools: ['chatgpt'] } },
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
