// @vitest-environment happy-dom
// Console SPA: hostile event data renders as text only; API responses are contract-checked.
import { randomUUID } from 'node:crypto';
import type { ConsoleEventsResponse, ConsoleMe } from '@sbg/contracts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiFailure, createApi } from '../src/api.js';
import { App } from '../src/App.js';
import { detailOf, siteOf } from '../src/format.js';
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
  const impl = async (input: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${input}`);
    const path = input.split('?')[0] ?? input;
    const route = routes[`${init?.method ?? 'GET'} ${path}`];
    return route === undefined ? json(404, { error: 'not_found', requestId: 'x' }) : route();
  };
  return { impl, calls };
}

async function render(fetchRoutes: Record<string, () => Response>, path = '/') {
  const { impl, calls } = fakeFetch(fetchRoutes);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<App api={createApi(impl)} initialLang="tr" path={path} />);
  });
  // Let pending fetch promises settle.
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  return { host, calls, unmount: () => act(() => root.unmount()) };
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
