// @vitest-environment happy-dom
// ADR-0024: Admins and Deployment pages. Tabs hidden without permission, invite flow and errors,
// role change / removal confirmation, the enrollment token shown once with the deployment values,
// XSS-safe rendering and error handling.
import { randomUUID } from 'node:crypto';
import type { ConsoleAdmin, ConsoleAdminsResponse, ConsoleEnrollmentTokensResponse, ConsoleMe } from '@sbg/contracts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiFailure, createApi } from '../src/api.js';
import { App } from '../src/App.js';
import { adminErrorKey } from '../src/pages/Admins.js';
import { parseDays, tokenErrorKey, tokenState } from '../src/pages/Deployment.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const XSS = '<img src=x onerror="window.__pwned=1">@evil.example';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, error: string) => json(status, { error, requestId: 'r' });

const ALL = ['events:read', 'devices:read', 'reports:read', 'audit:read', 'policy:read'] as const;
const OWNER: ConsoleMe = { email: 'owner@corp.example.test', role: 'owner', mfa: true, permissions: [...ALL, 'admins:read', 'admins:manage', 'tokens:read', 'tokens:write'] };
const ADMIN: ConsoleMe = { email: 'admin@corp.example.test', role: 'admin', mfa: true, permissions: [...ALL, 'admins:read', 'tokens:read', 'tokens:write'] };
const VIEWER: ConsoleMe = { email: 'viewer@corp.example.test', role: 'viewer', mfa: true, permissions: [...ALL] };

const TENANT = '7d0f6a4e-2b1c-4c8e-9f00-1234567890ab';
const SELF = randomUUID();
const OTHER = randomUUID();
const PENDING = randomUUID();
const admin = (over: Partial<ConsoleAdmin>): ConsoleAdmin => ({
  adminId: randomUUID(),
  email: 'x@corp.example.test',
  provider: 'google',
  role: 'viewer',
  state: 'active',
  totp: false,
  lastLoginAt: null,
  createdAt: '2026-11-01T08:00:00.000Z',
  self: false,
  ...over,
});
const ADMINS: ConsoleAdminsResponse = {
  admins: [
    admin({ adminId: SELF, email: 'owner@corp.example.test', role: 'owner', totp: true, self: true, lastLoginAt: '2026-12-01T08:00:00.000Z' }),
    admin({ adminId: OTHER, email: XSS, role: 'admin', provider: 'entra' }),
    admin({ adminId: PENDING, email: 'pending@corp.example.test', state: 'invited', provider: 'other' }),
  ],
  providers: ['google', 'entra'],
};
const TOKEN_ID = randomUUID();
const TOKENS: ConsoleEnrollmentTokensResponse = {
  deployment: { tenantId: TENANT, apiBaseUrl: 'https://guard.example.test' },
  tokens: [
    { tokenId: TOKEN_ID, createdAt: '2026-11-01T08:00:00.000Z', expiresAt: '2099-01-30T08:00:00.000Z', revokedAt: null, devices: 12 },
    { tokenId: randomUUID(), createdAt: '2026-10-01T08:00:00.000Z', expiresAt: '2026-10-02T08:00:00.000Z', revokedAt: null, devices: 0 },
    { tokenId: randomUUID(), createdAt: '2026-09-01T08:00:00.000Z', expiresAt: '2099-01-01T08:00:00.000Z', revokedAt: '2026-09-02T08:00:00.000Z', devices: 3 },
  ],
};
const NEW_TOKEN = 'Q'.repeat(42) + 'w';

async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

async function render(routes: Record<string, () => Response>, path: string) {
  const calls: string[] = [];
  const bodies: { key: string; body: unknown }[] = [];
  const impl = async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url.split('?')[0] ?? url}`;
    calls.push(key);
    if (typeof init?.body === 'string') bodies.push({ key, body: JSON.parse(init.body) });
    return routes[key]?.() ?? err(404, 'not_found');
  };
  window.history.replaceState(null, '', path);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<App api={createApi(impl)} initialLang="tr" path={path} />));
  await settle();
  return { host, calls, bodies };
}

const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === text);
const tabs = (host: HTMLElement) => [...host.querySelectorAll('nav a')].map((a) => a.textContent);
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('pure helpers', () => {
  it('maps API errors to messages by code first', () => {
    expect(adminErrorKey(new ApiFailure(409, 'last_owner'))).toBe('admins_err_last_owner');
    expect(adminErrorKey(new ApiFailure(409, 'self_change'))).toBe('admins_err_self');
    expect(adminErrorKey(new ApiFailure(409, 'conflict'))).toBe('admins_err_duplicate');
    expect(adminErrorKey(new ApiFailure(403, 'mfa_required'))).toBe('admins_err_mfa');
    expect(adminErrorKey(new ApiFailure(403, 'forbidden'))).toBe('error_forbidden');
    expect(adminErrorKey(new ApiFailure(404))).toBe('admins_err_not_found');
    expect(adminErrorKey(new ApiFailure(429))).toBe('admins_err_rate');
    expect(adminErrorKey(new Error('x'))).toBe('error_generic');
    expect(tokenErrorKey(new ApiFailure(403, 'plan_expired'))).toBe('plan_readonly');
    expect(tokenErrorKey(new ApiFailure(409, 'conflict'))).toBe('tokens_err_revoked');
  });
  it('validates days and derives token state', () => {
    expect([parseDays('90'), parseDays(' 1 '), parseDays('365'), parseDays('0'), parseDays('366'), parseDays('1.5'), parseDays('-3'), parseDays('')]).toEqual([90, 1, 365, null, null, null, null, null]);
    const now = Date.parse('2026-12-01T00:00:00.000Z');
    expect(TOKENS.tokens.map((t) => tokenState(t, now))).toEqual(['active', 'expired', 'revoked']);
  });
});

describe('navigation', () => {
  it('viewers see neither tab and never request admins or tokens', async () => {
    const { host, calls } = await render({ 'GET /api/v1/console/me': () => json(200, VIEWER), 'GET /api/v1/console/events': () => json(200, { events: [], next: null }) }, '/admins');
    expect(tabs(host)).not.toContain('Yöneticiler');
    expect(tabs(host)).not.toContain('Dağıtım');
    expect(calls).not.toContain('GET /api/v1/console/admins');
    expect(calls).not.toContain('GET /api/v1/console/enrollment-tokens');
  });
});

describe('Admins page', () => {
  it('lists admins as text (XSS-safe) with provider, state, 2FA and last sign-in; no actions for the admin role', async () => {
    const { host } = await render({ 'GET /api/v1/console/me': () => json(200, ADMIN), 'GET /api/v1/console/admins': () => json(200, ADMINS) }, '/admins');
    expect(tabs(host)).toEqual(expect.arrayContaining(['Yöneticiler', 'Dağıtım']));
    expect(host.querySelector('h1')?.textContent).toBe('Konsol yöneticileri');
    expect(host.querySelector('img[src="x"]')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    const row = host.querySelector(`[data-admin="${OTHER}"]`);
    expect(row?.textContent).toContain(XSS);
    expect(row?.textContent).toContain('Microsoft Entra ID');
    expect(host.querySelector(`[data-admin="${PENDING}"]`)?.textContent).toContain('Davet edildi');
    expect(host.querySelector(`[data-admin="${PENDING}"]`)?.textContent).toContain('Diğer (bu sunucuda tanımlı değil)');
    expect(host.querySelector(`[data-admin="${SELF}"]`)?.textContent).toContain('(siz)');
    expect(host.querySelector(`[data-admin="${SELF}"]`)?.textContent).toContain('Kurulu');
    expect(host.textContent).toContain('yalnızca sahip rolündedir');
    expect(host.querySelector('select')).toBeNull();
    expect(host.querySelector('[data-remove]')).toBeNull();
    expect(host.querySelector('form')).toBeNull();
  });

  it('owner invites: validates the e-mail, offers only configured providers, sends the body and reloads', async () => {
    let list = ADMINS;
    const { host, calls, bodies } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/admins': () => json(200, list),
        'POST /api/v1/console/admins': () => {
          const created = admin({ email: 'new@corp.example.test', state: 'invited', role: 'admin' });
          list = { ...list, admins: [...list.admins, created] };
          return json(201, created);
        },
      },
      '/admins',
    );
    const providerSelect = host.querySelector('select[name="invite.provider"]') as HTMLSelectElement;
    expect([...providerSelect.options].map((o) => o.value)).toEqual(['google', 'entra']);
    // The own row has no role select and no remove button.
    expect(host.querySelector(`select[name="role-${SELF}"]`)).toBeNull();
    expect(host.querySelector(`[data-remove="${SELF}"]`)).toBeNull();

    const email = host.querySelector('input[name="invite.email"]') as HTMLInputElement;
    await act(async () => setValue(email, 'Name <x@corp.example.test>'));
    await act(async () => button(host, 'Davet et')?.click());
    await settle();
    expect(calls).not.toContain('POST /api/v1/console/admins');
    expect(host.textContent).toContain('Tek bir e-posta adresi girin');

    await act(async () => setValue(email, ' New@Corp.Example.test '));
    await act(async () => setValue(providerSelect, 'entra'));
    await act(async () => setValue(host.querySelector('select[name="invite.role"]') as HTMLSelectElement, 'admin'));
    await act(async () => button(host, 'Davet et')?.click());
    await settle();
    expect(bodies.find((b) => b.key === 'POST /api/v1/console/admins')?.body).toEqual({ email: 'new@corp.example.test', provider: 'entra', role: 'admin' });
    expect(host.querySelector('[data-notice="ok"]')?.textContent).toContain('Davet kaydedildi');
    expect(host.textContent).toContain('new@corp.example.test');
    expect(calls.filter((c) => c === 'GET /api/v1/console/admins')).toHaveLength(2);
  });

  it('shows the API reason: duplicate, last owner, self, MFA', async () => {
    let next = err(409, 'conflict');
    const { host } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/admins': () => json(200, ADMINS),
        'POST /api/v1/console/admins': () => next,
        [`POST /api/v1/console/admins/${OTHER}/remove`]: () => next,
      },
      '/admins',
    );
    await act(async () => setValue(host.querySelector('input[name="invite.email"]') as HTMLInputElement, 'dup@corp.example.test'));
    await act(async () => button(host, 'Davet et')?.click());
    await settle();
    expect(host.querySelector('[data-notice="error"]')?.textContent).toBe('Bu e-posta bu giriş sağlayıcısı için zaten davet edilmiş.');

    for (const [res, text] of [
      [err(409, 'last_owner'), 'Kurumda en az bir sahip kalmalıdır.'],
      [err(409, 'self_change'), 'Kendi rolünüzü değiştiremez, kendinizi kaldıramazsınız.'],
      [err(403, 'mfa_required'), 'Bu değişiklik iki adımlı doğrulama ister. Güvenlik sekmesinde tamamlayın.'],
    ] as const) {
      next = res;
      await act(async () => (host.querySelector(`[data-remove="${OTHER}"]`) as HTMLButtonElement).click());
      await act(async () => (host.querySelector(`[data-confirm="${OTHER}"]`) as HTMLButtonElement).click());
      await settle();
      expect(host.querySelector('[data-notice="error"]')?.textContent).toBe(text);
    }
  });

  it('role change and removal ask first, then call the API by admin id', async () => {
    const { host, calls, bodies } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/admins': () => json(200, ADMINS),
        [`POST /api/v1/console/admins/${OTHER}/role`]: () => new Response(null, { status: 204 }),
        [`POST /api/v1/console/admins/${PENDING}/remove`]: () => new Response(null, { status: 204 }),
      },
      '/admins',
    );
    await act(async () => setValue(host.querySelector(`select[name="role-${OTHER}"]`) as HTMLSelectElement, 'viewer'));
    expect(calls).not.toContain(`POST /api/v1/console/admins/${OTHER}/role`);
    expect(host.querySelector(`[data-admin="${OTHER}"]`)?.textContent).toContain('Açık oturumları kapatılır');
    await act(async () => (host.querySelector(`[data-confirm="${OTHER}"]`) as HTMLButtonElement).click());
    await settle();
    expect(bodies.find((b) => b.key === `POST /api/v1/console/admins/${OTHER}/role`)?.body).toEqual({ role: 'viewer' });
    expect(host.querySelector('[data-notice="ok"]')?.textContent).toContain('Rol değişti');

    const cancel = host.querySelector(`[data-remove="${PENDING}"]`) as HTMLButtonElement;
    expect(cancel.textContent).toBe('Daveti iptal et');
    await act(async () => cancel.click());
    expect(host.querySelector(`[data-admin="${PENDING}"]`)?.textContent).toContain('için davet iptal edilsin mi?');
    await act(async () => (host.querySelector(`[data-confirm="${PENDING}"]`) as HTMLButtonElement).click());
    await settle();
    expect(calls).toContain(`POST /api/v1/console/admins/${PENDING}/remove`);
    expect(host.querySelector('[data-notice="ok"]')?.textContent).toBe('Kaldırıldı.');
  });

  it('an owner without MFA sees the note and disabled controls; a failed load shows an error', async () => {
    const { host } = await render({ 'GET /api/v1/console/me': () => json(200, { ...OWNER, mfa: false }), 'GET /api/v1/console/admins': () => json(200, ADMINS) }, '/admins');
    expect(host.textContent).toContain('Yöneticileri değiştirmek için Güvenlik sekmesinde');
    expect((host.querySelector(`[data-remove="${OTHER}"]`) as HTMLButtonElement).disabled).toBe(true);
    expect(button(host, 'Davet et')?.closest('fieldset')?.disabled).toBe(true);

    document.body.replaceChildren();
    const broken = await render({ 'GET /api/v1/console/me': () => json(200, OWNER), 'GET /api/v1/console/admins': () => json(200, { admins: 'nope' }) }, '/admins');
    expect(broken.host.querySelector('[role="alert"].error')?.textContent).toContain('Bir hata oluştu');
  });
});

describe('Deployment page', () => {
  it('shows tenantId and apiBaseUrl, the token list without tokens, states and device counts', async () => {
    const { host } = await render({ 'GET /api/v1/console/me': () => json(200, ADMIN), 'GET /api/v1/console/enrollment-tokens': () => json(200, TOKENS) }, '/deployment');
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe('Dağıtım');
    expect(host.querySelector('[data-testid="deployment-values"] [data-value="tenantId"]')?.textContent).toBe(TENANT);
    expect(host.querySelector('[data-testid="deployment-values"] [data-value="apiBaseUrl"]')?.textContent).toBe('https://guard.example.test');
    const rows = [...host.querySelectorAll('tr[data-token]')];
    expect(rows.map((r) => r.getAttribute('data-state'))).toEqual(['active', 'expired', 'revoked']);
    expect(rows[0]?.textContent).toContain(TOKEN_ID.slice(0, 8));
    expect(rows[0]?.textContent).not.toContain(TOKEN_ID.slice(9));
    expect(rows[0]?.textContent).toContain('12');
    expect(rows[2]?.querySelector('[data-revoke]')).toBeNull();
  });

  it('creates a token, shows it once with copy buttons and a filled command line, then forgets it', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { host, calls, bodies } = await render(
      {
        'GET /api/v1/console/me': () => json(200, OWNER),
        'GET /api/v1/console/enrollment-tokens': () => json(200, TOKENS),
        'POST /api/v1/console/enrollment-tokens': () =>
          json(201, { tokenId: randomUUID(), token: NEW_TOKEN, expiresAt: '2027-01-01T08:00:00.000Z', deployment: TOKENS.deployment }),
      },
      '/deployment',
    );
    const days = host.querySelector('input[name="token.days"]') as HTMLInputElement;
    expect(days.value).toBe('90');
    await act(async () => setValue(days, '400'));
    await act(async () => button(host, 'Jeton oluştur')?.click());
    await settle();
    expect(calls).not.toContain('POST /api/v1/console/enrollment-tokens');
    expect(host.textContent).toContain('1 ile 365 arasında');

    await act(async () => setValue(days, '30'));
    await act(async () => button(host, 'Jeton oluştur')?.click());
    await settle();
    expect(bodies.find((b) => b.key === 'POST /api/v1/console/enrollment-tokens')?.body).toEqual({ days: 30 });
    const once = host.querySelector('[data-testid="token-once"]');
    expect(once?.textContent).toContain('yalnızca şimdi gösterilir');
    expect(once?.querySelector('[data-value="token"]')?.textContent).toBe(NEW_TOKEN);
    expect(once?.querySelector('[data-value="command"]')?.textContent).toBe(
      `.\\scanfend-policy.ps1 -TenantId ${TENANT} -EnrollmentToken ${NEW_TOKEN} -ApiBaseUrl https://guard.example.test`,
    );
    const copyToken = [...(once?.querySelectorAll('button') ?? [])].find((b) => b.getAttribute('aria-label') === 'Kopyala: enrollmentToken');
    await act(async () => copyToken?.click());
    await settle();
    expect(writeText).toHaveBeenCalledWith(NEW_TOKEN);
    expect(copyToken?.textContent).toBe('Kopyalandı');

    await act(async () => button(host, 'Kopyaladım')?.click());
    expect(host.querySelector('[data-testid="token-once"]')).toBeNull();
    expect(host.textContent).not.toContain(NEW_TOKEN);
  });

  it('revokes after confirmation; errors are explained; no MFA or an expired plan disables creation', async () => {
    const { host, calls } = await render(
      {
        'GET /api/v1/console/me': () => json(200, ADMIN),
        'GET /api/v1/console/enrollment-tokens': () => json(200, TOKENS),
        [`POST /api/v1/console/enrollment-tokens/${TOKEN_ID}/revoke`]: () => err(409, 'conflict'),
      },
      '/deployment',
    );
    await act(async () => (host.querySelector(`[data-revoke="${TOKEN_ID}"]`) as HTMLButtonElement).click());
    expect(calls).not.toContain(`POST /api/v1/console/enrollment-tokens/${TOKEN_ID}/revoke`);
    await act(async () => (host.querySelector(`[data-revoke-confirm="${TOKEN_ID}"]`) as HTMLButtonElement).click());
    await settle();
    expect(calls).toContain(`POST /api/v1/console/enrollment-tokens/${TOKEN_ID}/revoke`);
    expect(host.querySelector('[data-notice="error"]')?.textContent).toBe('Bu jeton zaten iptal edilmiş.');

    document.body.replaceChildren();
    const noMfa = await render({ 'GET /api/v1/console/me': () => json(200, { ...ADMIN, mfa: false }), 'GET /api/v1/console/enrollment-tokens': () => json(200, TOKENS) }, '/deployment');
    expect(noMfa.host.textContent).toContain('Jeton oluşturmak veya iptal etmek için');
    expect(button(noMfa.host, 'Jeton oluştur')?.closest('fieldset')?.disabled).toBe(true);

    document.body.replaceChildren();
    const expired = await render(
      {
        'GET /api/v1/console/me': () => json(200, ADMIN),
        'GET /api/v1/console/enrollment-tokens': () => json(200, TOKENS),
        'GET /api/v1/console/plan': () =>
          json(200, { state: 'expired', plan: 'standard', seatLimit: 10, seatAllowance: 11, activeSeats: 3, startsAt: '2026-01-01T00:00:00.000Z', endsAt: '2026-10-01T00:00:00.000Z', graceEndsAt: '2026-10-15T00:00:00.000Z' }),
      },
      '/deployment',
    );
    expect(button(expired.host, 'Jeton oluştur')?.closest('fieldset')?.disabled).toBe(true);
    // Revoking stays possible after expiry.
    expect((expired.host.querySelector(`[data-revoke="${TOKEN_ID}"]`) as HTMLButtonElement).disabled).toBe(false);
  });

  it('a response outside the contract is an error, never rendered', async () => {
    const { host } = await render(
      {
        'GET /api/v1/console/me': () => json(200, ADMIN),
        'GET /api/v1/console/enrollment-tokens': () => json(200, { ...TOKENS, deployment: { tenantId: TENANT, apiBaseUrl: `${'java'}script:alert(1)` } }),
      },
      '/deployment',
    );
    expect(host.textContent).not.toContain('alert(1)');
    expect(host.querySelector('[role="alert"].error')?.textContent).toContain('Bir hata oluştu');
  });
});
