import type { ConsoleMe, ConsoleMembership, ConsolePlan } from '@sbg/contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiFailure, type Api } from './api.js';
import { formatLastDay } from './format.js';
import { translate, type Lang, type MessageKey } from './i18n.js';
import { planBanner } from './plan.js';
import { AdminsPage } from './pages/Admins.js';
import { AuditPage } from './pages/Audit.js';
import { CustomersPage } from './pages/Customers.js';
import { DeploymentPage } from './pages/Deployment.js';
import { DevicesPage } from './pages/Devices.js';
import { DrillsPage } from './pages/Drills.js';
import { EventsPage } from './pages/Events.js';
import { ExtensionsPage } from './pages/Extensions.js';
import { IntegrationsPage } from './pages/Integrations.js';
import { LoginPage } from './pages/Login.js';
import { PolicyPage } from './pages/Policy.js';
import { ReportPage } from './pages/Report.js';
import { SecurityPage } from './pages/Security.js';

interface Ctx {
  api: Api;
  lang: Lang;
  t: (key: MessageKey, ...subs: (string | number)[]) => string;
  /** ADR-0014: null until loaded, when it failed, or without devices:read. */
  plan: ConsolePlan | null;
  reloadPlan: () => void;
}

const AppContext = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const ctx = useContext(AppContext);
  if (ctx === null) throw new Error('AppContext missing');
  return ctx;
}

type Route = 'events' | 'devices' | 'extensions' | 'policy' | 'drills' | 'report' | 'audit' | 'integrations' | 'deployment' | 'admins' | 'security' | 'customers';
const ROUTES: Record<Route, string> = {
  events: '/',
  devices: '/devices',
  extensions: '/extensions',
  policy: '/policy',
  drills: '/drills',
  report: '/report',
  audit: '/audit',
  integrations: '/integrations',
  deployment: '/deployment',
  admins: '/admins',
  security: '/security',
  customers: '/customers',
};
const NAV_LABEL = {
  events: 'nav_events',
  devices: 'nav_devices',
  extensions: 'nav_extensions',
  policy: 'nav_policy',
  drills: 'nav_drills',
  report: 'nav_report',
  audit: 'nav_audit',
  integrations: 'nav_integrations',
  deployment: 'nav_deployment',
  admins: 'nav_admins',
  security: 'nav_security',
  customers: 'nav_customers',
} as const satisfies Record<
  Route,
  MessageKey
>;
const routeOf = (path: string): Route => (Object.entries(ROUTES).find(([, p]) => p === path)?.[0] as Route | undefined) ?? 'events';

type State = { kind: 'loading' } | { kind: 'login' } | { kind: 'ready'; me: ConsoleMe } | { kind: 'error' };

export function App({ api, initialLang, path }: { api: Api; initialLang: Lang; path: string }) {
  const [lang, setLang] = useState<Lang>(initialLang);
  const [state, setState] = useState<State>(path === '/login' ? { kind: 'login' } : { kind: 'loading' });
  const [route, setRoute] = useState<Route>(routeOf(path));
  const [plan, setPlan] = useState<ConsolePlan | null>(null);
  // ADR-0023: memberships of the signed-in identity; the switcher and the customer overview only
  // appear with two or more. null = not loaded or failed (single-tenant behaviour).
  const [tenants, setTenants] = useState<ConsoleMembership[] | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<'failed' | 'rate_limited' | null>(null);
  const t = useCallback((key: MessageKey, ...subs: (string | number)[]) => translate(lang, key, ...subs), [lang]);
  const canSeePlan = state.kind === 'ready' && state.me.permissions.includes('devices:read');
  const reloadPlan = useCallback(() => {
    if (!canSeePlan) return;
    api
      .plan()
      .then(setPlan)
      .catch(() => setPlan(null));
  }, [api, canSeePlan]);
  useEffect(reloadPlan, [reloadPlan]);
  const ctx = useMemo(() => ({ api, lang, t, plan, reloadPlan }), [api, lang, t, plan, reloadPlan]);
  const banner = planBanner(plan);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    if (state.kind !== 'loading') return;
    api
      .me()
      .then((me) => setState({ kind: 'ready', me }))
      .catch((err: unknown) => setState(err instanceof ApiFailure && err.status === 401 ? { kind: 'login' } : { kind: 'error' }));
  }, [api, state.kind]);

  const ready = state.kind === 'ready';
  useEffect(() => {
    if (!ready) return;
    api
      .tenants()
      .then((r) => setTenants(r.tenants))
      .catch(() => setTenants(null));
  }, [api, ready]);
  const multiTenant = tenants !== null && tenants.length >= 2;
  const currentTenant = tenants?.find((m) => m.current) ?? null;

  /** Switches the session to another membership, then reloads everything for the new tenant. */
  const switchTenant = useCallback(
    (adminId: string) => {
      setSwitching(true);
      setSwitchError(null);
      api
        .switchTenant(adminId)
        .then(() => {
          setPlan(null);
          setTenants(null);
          setState({ kind: 'loading' });
        })
        .catch((err: unknown) => {
          if (err instanceof ApiFailure && err.status === 401) setState({ kind: 'login' });
          else setSwitchError(err instanceof ApiFailure && err.status === 429 ? 'rate_limited' : 'failed');
        })
        .finally(() => setSwitching(false));
    },
    [api],
  );

  useEffect(() => {
    const onPop = () => setRoute(routeOf(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = useCallback((r: Route) => {
    if (window.location.pathname !== ROUTES[r]) window.history.pushState(null, '', ROUTES[r]);
    setRoute(r);
  }, []);

  /** Re-reads the session (e.g. after a TOTP step-up) without leaving the page. */
  const refreshMe = useCallback(() => {
    api
      .me()
      .then((me) => setState({ kind: 'ready', me }))
      .catch(() => undefined);
  }, [api]);

  const logout = useCallback(() => {
    api
      .logout()
      .catch(() => undefined)
      .finally(() => setState({ kind: 'login' }));
  }, [api]);

  const toggleLang = <button type="button" className="link" onClick={() => setLang(lang === 'tr' ? 'en' : 'tr')}>{t('lang_switch')}</button>;

  return (
    <AppContext.Provider value={ctx}>
      <header className="topbar">
        <div className="brand">
          <img className="logo" src="/favicon.svg" alt="" width={24} height={24} />
          <strong>{t('brand')}</strong>
          <span className="muted">{t('console')}</span>
        </div>
        <div className="session">
          {toggleLang}
          {state.kind === 'ready' && (
            <>
              {multiTenant && currentTenant !== null && (
                <label className="tenant-switcher">
                  <span className="muted">{t('tenant_switcher_label')}</span>{' '}
                  <select
                    value={currentTenant.adminId}
                    disabled={switching}
                    onChange={(e) => {
                      if (e.target.value !== currentTenant.adminId) switchTenant(e.target.value);
                    }}
                  >
                    {tenants.map((m) => (
                      <option key={m.adminId} value={m.adminId}>
                        {m.tenantName} · {t(`role_${m.role}`)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {switchError !== null && (
                <span role="alert" className="error">
                  {t(switchError === 'rate_limited' ? 'tenant_switch_rate_limited' : 'tenant_switch_failed')}
                </span>
              )}
              <span className="who" title={t(state.me.mfa ? 'mfa_on' : 'mfa_off')}>
                {state.me.email} · {t(`role_${state.me.role}`)}
                {!state.me.mfa && <span className="badge warn">{t('mfa_missing_badge')}</span>}
              </span>
              <button type="button" onClick={logout}>{t('logout')}</button>
            </>
          )}
        </div>
      </header>
      <main>
        {state.kind === 'loading' && <p className="muted">{t('loading')}</p>}
        {state.kind === 'error' && <p role="alert" className="error">{t('error_generic')}</p>}
        {state.kind === 'login' && <LoginPage />}
        {state.kind === 'ready' && (
          <>
            <nav className="tabs" aria-label={t('nav_label')}>
              {(['events', 'devices', 'extensions', 'policy', 'drills', 'report', 'audit', 'integrations', 'deployment', 'admins', 'security', 'customers'] as const)
                // ADR-0021: SIEM settings are owner/admin only; the tab is hidden for viewers.
                .filter((r) => r !== 'integrations' || state.me.permissions.includes('siem:read'))
                // ADR-0024: deployment values/tokens and the admin list are owner/admin only.
                .filter((r) => r !== 'deployment' || state.me.permissions.includes('tokens:read'))
                .filter((r) => r !== 'admins' || state.me.permissions.includes('admins:read'))
                // ADR-0023: the customer overview only exists for people with two or more tenants.
                .filter((r) => r !== 'customers' || multiTenant)
                .map((r) => (
                <a
                  key={r}
                  href={ROUTES[r]}
                  aria-current={route === r ? 'page' : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    go(r);
                  }}
                >
                  {t(NAV_LABEL[r])}
                </a>
              ))}
            </nav>
            {!state.me.mfa && state.me.role !== 'viewer' && route !== 'security' && (
              <p className="banner warn">
                {t('mfa_banner')}{' '}
                <a
                  href={ROUTES.security}
                  onClick={(e) => {
                    e.preventDefault();
                    go('security');
                  }}
                >
                  {t('mfa_banner_action')}
                </a>
              </p>
            )}
            {banner !== null && plan !== null && (
              <p className={`banner ${banner.kind === 'near' ? 'warn' : 'danger'}`} data-plan-banner={banner.kind}>
                {banner.kind === 'expired' && t('plan_banner_expired', plan.endsAt === null ? '' : formatLastDay(lang, plan.endsAt))}
                {banner.kind === 'grace' &&
                  t(
                    'plan_banner_grace',
                    plan.endsAt === null ? '' : formatLastDay(lang, plan.endsAt),
                    plan.graceEndsAt === null ? '' : formatLastDay(lang, plan.graceEndsAt),
                  )}
                {banner.kind === 'full' && t('plan_banner_full', plan.activeSeats, plan.seatLimit ?? 0)}
                {banner.kind === 'over' && t('plan_banner_over', plan.activeSeats, plan.seatLimit ?? 0, plan.seatAllowance ?? 0)}
                {banner.kind === 'near' && t('plan_banner_near', plan.activeSeats, plan.seatLimit ?? 0)}
              </p>
            )}
            {route === 'events' && <EventsPage />}
            {route === 'devices' && <DevicesPage me={state.me} />}
            {route === 'extensions' && <ExtensionsPage />}
            {route === 'policy' && <PolicyPage me={state.me} />}
            {route === 'drills' && <DrillsPage />}
            {route === 'report' && <ReportPage me={state.me} />}
            {route === 'audit' && <AuditPage />}
            {route === 'integrations' && state.me.permissions.includes('siem:read') && <IntegrationsPage me={state.me} />}
            {route === 'deployment' && state.me.permissions.includes('tokens:read') && <DeploymentPage me={state.me} />}
            {route === 'admins' && state.me.permissions.includes('admins:read') && <AdminsPage me={state.me} />}
            {route === 'security' && <SecurityPage onSessionChange={refreshMe} />}
            {route === 'customers' && multiTenant && <CustomersPage onSwitch={switchTenant} switching={switching} />}
          </>
        )}
      </main>
    </AppContext.Provider>
  );
}
