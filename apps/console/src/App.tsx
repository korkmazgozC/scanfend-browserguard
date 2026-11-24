import type { ConsoleMe } from '@sbg/contracts';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ApiFailure, type Api } from './api.js';
import { translate, type Lang, type MessageKey } from './i18n.js';
import { EventsPage } from './pages/Events.js';
import { LoginPage } from './pages/Login.js';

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

type State = { kind: 'loading' } | { kind: 'login' } | { kind: 'ready'; me: ConsoleMe } | { kind: 'error' };

export function App({ api, initialLang, path }: { api: Api; initialLang: Lang; path: string }) {
  const [lang, setLang] = useState<Lang>(initialLang);
  const [state, setState] = useState<State>(path === '/login' ? { kind: 'login' } : { kind: 'loading' });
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
        {state.kind === 'ready' && <EventsPage />}
      </main>
    </AppContext.Provider>
  );
}
