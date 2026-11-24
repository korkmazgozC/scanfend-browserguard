import type { ConsoleMe } from '@sbg/contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiFailure, type Api } from './api.js';
import { translate, type Lang, type MessageKey } from './i18n.js';
import { AuditPage } from './pages/Audit.js';
import { DevicesPage } from './pages/Devices.js';
import { DrillsPage } from './pages/Drills.js';
import { EventsPage } from './pages/Events.js';
import { ExtensionsPage } from './pages/Extensions.js';
import { LoginPage } from './pages/Login.js';
import { PolicyPage } from './pages/Policy.js';
import { ReportPage } from './pages/Report.js';
import { SecurityPage } from './pages/Security.js';

interface Ctx {
  api: Api;
  lang: Lang;
  t: (key: MessageKey, ...subs: (string | number)[]) => string;
}

const AppContext = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const ctx = useContext(AppContext);
  if (ctx === null) throw new Error('AppContext missing');
  return ctx;
}

type Route = 'events' | 'devices' | 'extensions' | 'policy' | 'drills' | 'report' | 'audit' | 'security';
const ROUTES: Record<Route, string> = {
  events: '/',
  devices: '/devices',
  extensions: '/extensions',
  policy: '/policy',
  drills: '/drills',
  report: '/report',
  audit: '/audit',
  security: '/security',
};
const NAV_LABEL = {
  events: 'nav_events',
  devices: 'nav_devices',
  extensions: 'nav_extensions',
  policy: 'nav_policy',
  drills: 'nav_drills',
  report: 'nav_report',
  audit: 'nav_audit',
  security: 'nav_security',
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
  const t = useCallback((key: MessageKey, ...subs: (string | number)[]) => translate(lang, key, ...subs), [lang]);
  const ctx = useMemo(() => ({ api, lang, t }), [api, lang, t]);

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
              {(['events', 'devices', 'extensions', 'policy', 'drills', 'report', 'audit', 'security'] as const).map((r) => (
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
            {route === 'events' && <EventsPage />}
            {route === 'devices' && <DevicesPage />}
            {route === 'extensions' && <ExtensionsPage />}
            {route === 'policy' && <PolicyPage me={state.me} />}
            {route === 'drills' && <DrillsPage />}
            {route === 'report' && <ReportPage me={state.me} />}
            {route === 'audit' && <AuditPage />}
            {route === 'security' && <SecurityPage onSessionChange={refreshMe} />}
          </>
        )}
      </main>
    </AppContext.Provider>
  );
}
