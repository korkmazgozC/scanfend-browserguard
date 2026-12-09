import { useEffect, useState } from 'react';
import { loginUrl } from '../api.js';
import { useApp } from '../App.js';
import type { MessageKey } from '../i18n.js';

const ERRORS: Record<string, MessageKey> = {
  not_authorized: 'login_error_not_authorized',
  login_failed: 'login_error_login_failed',
  rate_limited: 'login_error_rate_limited',
};

const PROVIDER_LABEL: Record<string, MessageKey> = {
  entra: 'login_with_entra',
  google: 'login_with_google',
  generic: 'login_with_generic',
};

export function LoginPage() {
  const { api, t } = useApp();
  const [providers, setProviders] = useState<string[] | null>(null);
  const code = new URLSearchParams(window.location.search).get('error') ?? '';
  // Own keys only: "constructor" is on every object and is not a message key.
  const errorKey = Object.hasOwn(ERRORS, code) ? ERRORS[code] : undefined;

  useEffect(() => {
    api
      .providers()
      .then((p) => setProviders(p.providers))
      .catch(() => setProviders([]));
  }, [api]);

  return (
    <section className="card login">
      <h1>{t('login_title')}</h1>
      <p className="muted">{t('login_intro')}</p>
      {errorKey !== undefined && (
        <p role="alert" className="error">
          {t(errorKey)}
        </p>
      )}
      {providers === null && <p className="muted">{t('loading')}</p>}
      {providers !== null && providers.length === 0 && <p className="error">{t('login_no_providers')}</p>}
      <div className="providers">
        {providers?.map((p) => (
          <a key={p} className="button primary" href={loginUrl(p)}>
            {t(PROVIDER_LABEL[p] ?? 'login_with_generic')}
          </a>
        ))}
      </div>
    </section>
  );
}
