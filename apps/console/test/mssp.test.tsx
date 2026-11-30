// @vitest-environment happy-dom
// ADR-0023: tenant switcher in the header and the customer overview page. Both appear only with
// two or more memberships; switching posts the ADMIN id and reloads the session; values are text.
import { randomUUID } from 'node:crypto';
import type { ConsoleMe, ConsoleMsspOverview, ConsoleTenants } from '@sbg/contracts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiFailure, createApi } from '../src/api.js';
import { App } from '../src/App.js';
import { eventSummary, eventTotal } from '../src/pages/Customers.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const XSS = '<img src=x onerror="window.__pwned=1">';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const OWNER: ConsoleMe = { email: 'soc@mssp.example.test', role: 'owner', mfa: true, permissions: ['events:read', 'devices:read'] };
const VIEWER: ConsoleMe = { email: 'soc@mssp.example.test', role: 'viewer', mfa: false, permissions: ['events:read', 'devices:read'] };
const ID_A = randomUUID();
const ID_B = randomUUID();
const ID_C = randomUUID();

const TWO: ConsoleTenants = {
  tenants: [
    { adminId: ID_A, tenantName: 'Alfa A.Ş.', role: 'owner', current: true },
    { adminId: ID_B, tenantName: XSS, role: 'viewer', current: false },
  ],
};

const OVERVIEW: ConsoleMsspOverview = {
  days: 7,
  rows: [
    {
      adminId: ID_A,
      tenantName: 'Alfa A.Ş.',
      role: 'owner',
      current: true,
      summary: { planState: 'active', plan: 'standard', seatLimit: 50, activeSeats: 12, eventsByType: { dlp: 3, clickfix: 1 }, lastEventAt: '2026-11-29T10:00:00.000Z' },
    },
    {
      adminId: ID_B,
      tenantName: XSS,
      role: 'viewer',
      current: false,
      summary: { planState: 'expired', plan: null, seatLimit: null, activeSeats: 0, eventsByType: {}, lastEventAt: null },
    },
    { adminId: ID_C, tenantName: 'Gama', role: 'viewer', current: false, summary: null },
  ],
};

const EMPTY_EVENTS = { events: [], next: null };

async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

async function render(routes: Record<string, () => Response>, path = '/') {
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
  await act(async () => {
    root.render(<App api={createApi(impl)} initialLang="tr" path={path} />);
  });
  await settle();
  return { host, calls, bodies };
}

const tabs = (host: HTMLElement) => [...host.querySelectorAll('nav.tabs a')].map((a) => a.textContent);

async function choose(select: HTMLSelectElement, value: string) {
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('tenant switcher (ADR-0023)', () => {
  it('a single-tenant admin sees no switcher and no Customers tab', async () => {
    const one: ConsoleTenants = { tenants: [{ adminId: ID_A, tenantName: 'Alfa A.Ş.', role: 'owner', current: true }] };
    const { host, calls } = await render({
      'GET /api/v1/console/me': () => json(200, OWNER),
      'GET /api/v1/console/session/tenants': () => json(200, one),
      'GET /api/v1/console/events': () => json(200, EMPTY_EVENTS),
    });
    expect(calls).toContain('GET /api/v1/console/session/tenants');
    expect(host.querySelector('.tenant-switcher')).toBeNull();
    expect(tabs(host)).not.toContain('Müşteriler');
  });

  it('an older server without the endpoint (404) behaves like a single tenant', async () => {
    const { host } = await render({
      'GET /api/v1/console/me': () => json(200, OWNER),
      'GET /api/v1/console/events': () => json(200, EMPTY_EVENTS),
    });
    expect(host.querySelector('.tenant-switcher')).toBeNull();
    expect(tabs(host)).not.toContain('Müşteriler');
  });

  it('two memberships: names and roles as plain text; switching posts the admin id and reloads the session', async () => {
    let me = OWNER;
    let tenants = TWO;
    const { host, calls, bodies } = await render({
      'GET /api/v1/console/me': () => json(200, me),
      'GET /api/v1/console/session/tenants': () => json(200, tenants),
      'GET /api/v1/console/events': () => json(200, EMPTY_EVENTS),
      'POST /api/v1/console/session/switch': () => {
        me = VIEWER;
        tenants = { tenants: TWO.tenants.map((m) => ({ ...m, current: m.adminId === ID_B })) };
        return new Response(null, { status: 204 });
      },
    });
    const select = host.querySelector<HTMLSelectElement>('.tenant-switcher select');
    if (select === null) throw new Error('no switcher');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      [ID_A, 'Alfa A.Ş. · Sahip'],
      [ID_B, `${XSS} · İzleyici`],
    ]);
    expect(select.value).toBe(ID_A);
    expect(host.querySelector('img[src="x"]')).toBeNull();
    expect(tabs(host)).toContain('Müşteriler');

    const before = calls.filter((c) => c === 'GET /api/v1/console/me').length;
    await choose(select, ID_B);
    expect(calls).toContain('POST /api/v1/console/session/switch');
    expect(bodies).toContainEqual({ adminId: ID_B });
    // No tenant id is ever sent.
    expect(JSON.stringify(bodies)).not.toContain('tenant');
    expect(calls.filter((c) => c === 'GET /api/v1/console/me').length).toBe(before + 1);
    expect(host.querySelector('.who')?.textContent).toContain('İzleyici');
    expect(host.querySelector<HTMLSelectElement>('.tenant-switcher select')?.value).toBe(ID_B);
  });

  it('a refused switch shows a message and keeps the current tenant; 401 returns to login', async () => {
    let status = 429;
    const { host } = await render({
      'GET /api/v1/console/me': () => json(200, OWNER),
      'GET /api/v1/console/session/tenants': () => json(200, TWO),
      'GET /api/v1/console/events': () => json(200, EMPTY_EVENTS),
      'GET /api/v1/console/auth/providers': () => json(200, { providers: ['google'] }),
      'POST /api/v1/console/session/switch': () => json(status, { error: 'x', requestId: 'r' }),
    });
    const select = () => host.querySelector<HTMLSelectElement>('.tenant-switcher select');
    await choose(select() as HTMLSelectElement, ID_B);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Çok sık kurum değiştirildi. Bir dakika sonra tekrar deneyin.');
    expect(select()?.value).toBe(ID_A);
    status = 404;
    await choose(select() as HTMLSelectElement, ID_B);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Kuruma geçilemedi. Sayfayı yenileyip tekrar deneyin.');
    status = 401;
    await choose(select() as HTMLSelectElement, ID_B);
    expect(host.textContent).toContain('Google ile giriş yap');
  });
});

describe('customer overview page (ADR-0023)', () => {
  it('shows aggregates per membership as text, no access rows, and switches from a row', async () => {
    const { host, calls, bodies } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/session/tenants': () => json(200, TWO),
        'GET /api/v1/console/mssp/overview': () => json(200, OVERVIEW),
        'POST /api/v1/console/session/switch': () => new Response(null, { status: 204 }),
      },
      '/customers',
    );
    expect(host.querySelector('h1')?.textContent).toBe('Müşteriler');
    const rows = [...host.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(3);
    const cells = (i: number) => [...(rows[i]?.querySelectorAll('td') ?? [])].map((td) => td.textContent);
    expect(cells(0).slice(0, 5)).toEqual(['Alfa A.Ş.', 'Sahip', 'Etkin · Standart', '12 / 50', '4Veri sızıntısı: 3 · ClickFix: 1']);
    expect(cells(0)[6]).toBe('Şu anki kurum');
    expect(cells(1)).toEqual([XSS, 'İzleyici', 'Süresi doldu (salt okunur)', '0', 'Olay yok', 'Hiç', 'Bu kuruma geç']);
    expect(cells(2)).toEqual(['Gama', 'İzleyici', 'Bu kurumda özet için yetkiniz yok', 'Bu kuruma geç']);
    expect(host.querySelector('img[src="x"]')).toBeNull();
    expect(host.querySelector('thead')?.textContent).toContain('Olaylar (son 7 gün)');

    const button = rows[2]?.querySelector('button');
    await act(async () => button?.click());
    await settle();
    expect(bodies).toContainEqual({ adminId: ID_C });
    expect(calls.filter((c) => c === 'GET /api/v1/console/mssp/overview').length).toBe(2);
  });

  it('the page is not offered with a single membership even on its URL', async () => {
    const one: ConsoleTenants = { tenants: [{ adminId: ID_A, tenantName: 'Alfa A.Ş.', role: 'owner', current: true }] };
    const { host, calls } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/session/tenants': () => json(200, one),
        'GET /api/v1/console/mssp/overview': () => json(200, OVERVIEW),
      },
      '/customers',
    );
    expect(calls).not.toContain('GET /api/v1/console/mssp/overview');
    expect(host.querySelector('table')).toBeNull();
  });

  it('a rate-limited overview says so', async () => {
    const { host } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/session/tenants': () => json(200, TWO),
        'GET /api/v1/console/mssp/overview': () => json(429, { error: 'rate_limited', requestId: 'r' }),
      },
      '/customers',
    );
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Özet çok sık yenilendi. Bir dakika sonra tekrar deneyin.');
  });

  it('rejects memberships or overview responses outside the contract (e.g. a tenant id)', async () => {
    const api = createApi(async (input: string) =>
      input.includes('overview')
        ? json(200, { ...OVERVIEW, rows: [{ ...OVERVIEW.rows[0], tenantId: randomUUID() }] })
        : json(200, { tenants: [{ ...TWO.tenants[0], tenantId: randomUUID() }] }),
    );
    await expect(api.msspOverview()).rejects.toBeInstanceOf(ApiFailure);
    await expect(api.tenants()).rejects.toBeInstanceOf(ApiFailure);
  });

  it('summarises event counts in the fixed type order, in both languages', () => {
    expect(eventSummary('en', { clickfix: 1, dlp: 2 })).toBe('Data leak: 2 · ClickFix: 1');
    expect(eventSummary('tr', {})).toBe('');
    expect(eventTotal({ dlp: 2, error: 5 })).toBe(7);
  });
});
