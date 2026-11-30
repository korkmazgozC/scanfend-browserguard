// @vitest-environment happy-dom
// ADR-0021: Integrations (SIEM) page: form validation with the shared contract, save body,
// secret shown once, test results, status, and the tab hidden for viewers.
import type { ConsoleMe, ConsoleSiemSettings } from '@sbg/contracts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApi } from '../src/api.js';
import { App } from '../src/App.js';
import { toSiemDraft, validateSiemDraft } from '../src/pages/Integrations.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const XSS = '<img src=x onerror="window.__pwned=1">';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const ADMIN: ConsoleMe = { email: 'admin@corp.example.test', role: 'admin', mfa: true, permissions: ['events:read', 'siem:read', 'siem:write'] };
const VIEWER: ConsoleMe = { email: 'viewer@corp.example.test', role: 'viewer', mfa: true, permissions: ['events:read', 'policy:read'] };

const OFF: ConsoleSiemSettings = {
  webhook: { enabled: false, url: null, hasSecret: false },
  syslog: { enabled: false, host: null, port: 6514, caPem: null },
  status: { lastSuccessAt: null, lastErrorAt: null, lastErrorCode: null, lastErrorTransport: null },
  updatedAt: null,
  updatedBy: null,
};

async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

async function render(routes: Record<string, () => Response>, path = '/integrations') {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const impl = async (input: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${input.split('?')[0] ?? input}`;
    calls.push(key);
    if (typeof init?.body === 'string') bodies.push(JSON.parse(init.body));
    return routes[key]?.() ?? json(404, { error: 'not_found', requestId: 'x' });
  };
  window.history.replaceState(null, '', path);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<App api={createApi(impl)} initialLang="tr" path={path} />));
  await settle();
  return { host, calls, bodies };
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text);
const input = (host: HTMLElement, name: string) => host.querySelector(`[name="${name}"]`) as HTMLInputElement;

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('validateSiemDraft', () => {
  const base = toSiemDraft(OFF);
  it('builds the request body: trimmed URL, lowercase host, default port', () => {
    const v = validateSiemDraft({ ...base, webhookEnabled: true, webhookUrl: ' https://siem.example.com/h ', syslogEnabled: true, syslogHost: 'SIEM.Example.com', syslogPort: '' });
    expect(v.errors).toEqual({});
    expect(v.input).toEqual({
      webhook: { enabled: true, url: 'https://siem.example.com/h' },
      syslog: { enabled: true, host: 'siem.example.com', port: 6514, caPem: null },
    });
  });
  it('maps contract issues to field messages', () => {
    expect(validateSiemDraft({ ...base, webhookEnabled: true }).errors).toEqual({ webhookUrl: 'siem_err_url_required' });
    expect(validateSiemDraft({ ...base, webhookUrl: 'http://siem.example.com' }).errors).toEqual({ webhookUrl: 'siem_err_url' });
    expect(validateSiemDraft({ ...base, syslogEnabled: true }).errors).toEqual({ syslogHost: 'siem_err_host_required' });
    expect(validateSiemDraft({ ...base, syslogHost: 'siem.example.com:6514' }).errors).toEqual({ syslogHost: 'siem_err_host' });
    expect(validateSiemDraft({ ...base, syslogPort: '70000' }).errors).toEqual({ syslogPort: 'siem_err_port' });
    expect(validateSiemDraft({ ...base, syslogPort: '6x' }).errors).toEqual({ syslogPort: 'siem_err_port' });
    expect(validateSiemDraft({ ...base, syslogCaPem: 'not a cert' }).errors).toEqual({ syslogCaPem: 'siem_err_ca' });
  });
});

describe('Integrations page', () => {
  it('is hidden for viewers (no tab, no request)', async () => {
    const { host, calls } = await render({ 'GET /api/v1/console/me': () => json(200, VIEWER), 'GET /api/v1/console/events': () => json(200, { events: [], next: null }) });
    expect([...host.querySelectorAll('nav a')].map((a) => a.textContent)).not.toContain('Entegrasyonlar');
    expect(calls).not.toContain('GET /api/v1/console/siem');
  });

  it('saves the form, shows the secret once, runs a test and renders status codes as text', async () => {
    let current: ConsoleSiemSettings = {
      ...OFF,
      status: { lastSuccessAt: '2026-11-30T08:00:00.000Z', lastErrorAt: '2026-11-30T09:00:00.000Z', lastErrorCode: 'tls_failed', lastErrorTransport: 'syslog' },
      updatedBy: XSS.slice(0, 40),
      updatedAt: '2026-11-30T07:00:00.000Z',
    };
    const { host, calls, bodies } = await render({
      'GET /api/v1/console/me': () => json(200, ADMIN),
      'GET /api/v1/console/siem': () => json(200, current),
      'PUT /api/v1/console/siem': () => {
        current = { ...current, webhook: { enabled: true, url: 'https://siem.example.com/h', hasSecret: true } };
        return json(200, current);
      },
      'POST /api/v1/console/siem/rotate-secret': () => json(200, { secret: 'A'.repeat(43) }),
      'POST /api/v1/console/siem/test': () => json(200, { results: [{ transport: 'webhook', ok: false, errorCode: 'address_blocked' }] }),
    });
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Entegrasyonlar');
    expect(host.querySelector('h1')?.textContent).toBe('SIEM aktarımı');
    expect(host.querySelector('[data-testid="siem-status"]')?.textContent).toContain('TLS / sertifika hatası');
    expect(host.querySelector('img[src="x"]')).toBeNull();
    expect(host.textContent).toContain(XSS.slice(0, 40));

    await act(async () => button(host, 'İmza anahtarı oluştur')?.click());
    await settle();
    expect(host.querySelector('[data-testid="siem-secret"] code')?.textContent).toBe('A'.repeat(43));
    expect(button(host, 'İmza anahtarını yenile')).toBeDefined();

    await act(async () => input(host, 'webhook.enabled').click());
    await act(async () => setValue(input(host, 'webhook.url'), 'https://siem.example.com/h'));
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    expect(calls).toContain('PUT /api/v1/console/siem');
    expect(bodies.at(-1)).toEqual({
      webhook: { enabled: true, url: 'https://siem.example.com/h' },
      syslog: { enabled: false, host: null, port: 6514, caPem: null },
    });
    expect(host.textContent).toContain('Ayarlar kaydedildi.');

    await act(async () => button(host, 'Test olayı gönder')?.click());
    await settle();
    expect(host.querySelector('[data-testid="siem-test-results"]')?.textContent).toBe('HTTPS webhook: adres engellendi (iç ağ veya ayrılmış adres)');
  });

  it('invalid input is not sent; a 409 explains the secret comes first; no MFA means read-only', async () => {
    const { host, calls } = await render({
      'GET /api/v1/console/me': () => json(200, ADMIN),
      'GET /api/v1/console/siem': () => json(200, OFF),
      'PUT /api/v1/console/siem': () => json(409, { error: 'conflict', requestId: 'r' }),
    });
    await act(async () => input(host, 'syslog.enabled').click());
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    expect(calls).not.toContain('PUT /api/v1/console/siem');
    expect(host.textContent).toContain('Syslog açıkken sunucu gerekli.');
    await act(async () => input(host, 'syslog.enabled').click());
    await act(async () => input(host, 'webhook.enabled').click());
    await act(async () => setValue(input(host, 'webhook.url'), 'https://siem.example.com/h'));
    await act(async () => button(host, 'Kaydet')?.click());
    await settle();
    expect(host.textContent).toContain('Webhook’u açmak için önce imza anahtarı oluşturun.');

    document.body.replaceChildren();
    const noMfa = await render({ 'GET /api/v1/console/me': () => json(200, { ...ADMIN, mfa: false }), 'GET /api/v1/console/siem': () => json(200, OFF) });
    expect(noMfa.host.textContent).toContain('iki adımlı doğrulamayı tamamlayın');
    expect(button(noMfa.host, 'Kaydet')?.disabled).toBe(true);
  });
});
