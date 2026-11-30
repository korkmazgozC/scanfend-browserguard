// SIEM export settings (ADR-0021): HTTPS webhook and/or Syslog over TLS (CEF). The form is
// validated with the same ConsoleSiemUpdate contract the API enforces. The webhook secret is
// shown once after rotation and never again; all values render as React text/attributes.
// Black, grey and white only (page-scoped styles in styles.css: .integrations).
import {
  ConsoleSiemUpdate,
  SIEM_SYSLOG_DEFAULT_PORT,
  type ConsoleMe,
  type ConsoleSiemSettings,
  type ConsoleSiemTestResult,
  type SiemErrorCode,
} from '@sbg/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiFailure } from '../api.js';
import { useApp } from '../App.js';
import { formatTime } from '../format.js';
import type { MessageKey } from '../i18n.js';
import { isReadOnly } from '../plan.js';

export interface SiemDraft {
  webhookEnabled: boolean;
  webhookUrl: string;
  syslogEnabled: boolean;
  syslogHost: string;
  syslogPort: string;
  syslogCaPem: string;
}

type Field = 'webhookUrl' | 'syslogHost' | 'syslogPort' | 'syslogCaPem';
export type SiemFieldErrors = Partial<Record<Field, MessageKey>>;

export function toSiemDraft(s: ConsoleSiemSettings): SiemDraft {
  return {
    webhookEnabled: s.webhook.enabled,
    webhookUrl: s.webhook.url ?? '',
    syslogEnabled: s.syslog.enabled,
    syslogHost: s.syslog.host ?? '',
    syslogPort: String(s.syslog.port),
    syslogCaPem: s.syslog.caPem ?? '',
  };
}

/** The request body the draft describes, or field errors (same contract as the API). */
export function validateSiemDraft(d: SiemDraft): { input: ConsoleSiemUpdate | null; errors: SiemFieldErrors } {
  const url = d.webhookUrl.trim();
  const host = d.syslogHost.trim().toLowerCase();
  const ca = d.syslogCaPem.trim();
  const portText = d.syslogPort.trim();
  const port = portText === '' ? SIEM_SYSLOG_DEFAULT_PORT : /^\d{1,5}$/.test(portText) ? Number(portText) : Number.NaN;
  const candidate = {
    webhook: { enabled: d.webhookEnabled, url: url === '' ? null : url },
    syslog: { enabled: d.syslogEnabled, host: host === '' ? null : host, port, caPem: ca === '' ? null : `${ca}\n` },
  };
  const parsed = ConsoleSiemUpdate.safeParse(candidate);
  if (parsed.success) return { input: parsed.data, errors: {} };
  const errors: SiemFieldErrors = {};
  for (const issue of parsed.error.issues) {
    const [group, key] = issue.path;
    if (group === 'webhook' && key === 'url') errors.webhookUrl ??= url === '' ? 'siem_err_url_required' : 'siem_err_url';
    if (group === 'syslog' && key === 'host') errors.syslogHost ??= host === '' ? 'siem_err_host_required' : 'siem_err_host';
    if (group === 'syslog' && key === 'port') errors.syslogPort ??= 'siem_err_port';
    if (group === 'syslog' && key === 'caPem') errors.syslogCaPem ??= 'siem_err_ca';
  }
  return { input: null, errors };
}

export const siemErrorKey = (code: SiemErrorCode): MessageKey => `siem_code_${code}`;

type Notice = { text: string } | null;

export function IntegrationsPage({ me }: { me: ConsoleMe }) {
  const { api, lang, t, plan } = useApp();
  const [loaded, setLoaded] = useState<ConsoleSiemSettings | null>(null);
  const [draft, setDraft] = useState<SiemDraft | null>(null);
  const [errors, setErrors] = useState<SiemFieldErrors>({});
  const [state, setState] = useState<'loading' | 'idle' | 'busy' | 'error'>('loading');
  const [notice, setNotice] = useState<Notice>(null);
  const [shownSecret, setShownSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [test, setTest] = useState<ConsoleSiemTestResult | null>(null);

  const canWrite = me.permissions.includes('siem:write');
  const readOnly = isReadOnly(plan);
  const editable = canWrite && me.mfa && !readOnly;

  const load = useCallback(async () => {
    const s = await api.siem();
    setLoaded(s);
    setDraft(toSiemDraft(s));
    setErrors({});
  }, [api]);

  useEffect(() => {
    load()
      .then(() => setState('idle'))
      .catch(() => setState('error'));
  }, [load]);

  if (state === 'loading' && draft === null) return <p className="muted">{t('loading')}</p>;
  if (loaded === null || draft === null) {
    return (
      <p role="alert" className="note">
        {t('error_generic')}
      </p>
    );
  }

  const failText = (err: unknown, conflict: MessageKey): string => {
    if (err instanceof ApiFailure && err.status === 409) return t(conflict);
    if (err instanceof ApiFailure && err.status === 400) return t('siem_invalid');
    if (err instanceof ApiFailure && err.status === 429) return t('siem_test_rate');
    if (err instanceof ApiFailure && err.status === 403) return t('error_forbidden');
    return t('error_generic');
  };

  const run = (fn: () => Promise<void>, conflict: MessageKey) => {
    setState('busy');
    setNotice(null);
    fn()
      .catch((err: unknown) => setNotice({ text: failText(err, conflict) }))
      .finally(() => setState('idle'));
  };

  const set = (patch: Partial<SiemDraft>) => {
    setDraft({ ...draft, ...patch });
    setNotice(null);
  };

  const onSave = (e: FormEvent) => {
    e.preventDefault();
    if (!editable) return;
    const v = validateSiemDraft(draft);
    setErrors(v.errors);
    if (v.input === null) {
      setNotice({ text: t('siem_invalid') });
      return;
    }
    const input = v.input;
    run(async () => {
      const saved = await api.saveSiem(input);
      setLoaded(saved);
      setDraft(toSiemDraft(saved));
      setNotice({ text: t('siem_saved') });
    }, 'siem_err_secret_first');
  };

  const onRotate = () => {
    if (!editable) return;
    if (loaded.webhook.hasSecret && !window.confirm(t('siem_rotate_confirm'))) return;
    run(async () => {
      const r = await api.rotateSiemSecret();
      setShownSecret(r.secret);
      setCopied(false);
      setLoaded({ ...loaded, webhook: { ...loaded.webhook, hasSecret: true } });
    }, 'error_generic');
  };

  const onCopy = () => {
    if (shownSecret === null) return;
    navigator.clipboard
      .writeText(shownSecret)
      .then(() => setCopied(true))
      .catch(() => setCopied(false));
  };

  const onTest = () => {
    if (!editable) return;
    setTest(null);
    run(async () => {
      setTest(await api.testSiem());
    }, 'siem_test_none');
  };

  const fieldError = (f: Field) =>
    errors[f] === undefined ? null : (
      <span className="field-error" role="alert">
        {t(errors[f])}
      </span>
    );
  const disabled = !editable || state === 'busy';
  const st = loaded.status;

  return (
    <div className="stack integrations">
      <form className="card" onSubmit={onSave} noValidate>
        <div className="toolbar">
          <h1>{t('siem_title')}</h1>
          <span className="muted">
            {loaded.updatedAt === null ? t('siem_meta_never') : t('siem_meta', formatTime(lang, loaded.updatedAt), loaded.updatedBy ?? t('policy_meta_unknown_actor'))}
          </span>
        </div>
        <p>{t('siem_intro')}</p>
        {!canWrite && <p className="note">{t('siem_readonly_role')}</p>}
        {canWrite && !me.mfa && <p className="note">{t('siem_readonly_mfa')}</p>}
        {canWrite && readOnly && <p className="note">{t('plan_readonly')}</p>}

        <fieldset disabled={disabled}>
          <legend>{t('siem_webhook')}</legend>
          <label className="choice">
            <input type="checkbox" name="webhook.enabled" checked={draft.webhookEnabled} onChange={(e) => set({ webhookEnabled: e.target.checked })} />{' '}
            {t('siem_enabled')}
          </label>
          <label className="field">
            <span>{t('siem_webhook_url')}</span>
            <input name="webhook.url" type="url" inputMode="url" maxLength={2048} placeholder="https://siem.example.com/hook" value={draft.webhookUrl} onChange={(e) => set({ webhookUrl: e.target.value })} />
            {fieldError('webhookUrl')}
          </label>
          <p className="hint">{t('siem_webhook_hint')}</p>
          <p className="hint">{loaded.webhook.hasSecret ? t('siem_secret_set') : t('siem_secret_none')}</p>
          <div className="actions">
            <button type="button" onClick={onRotate} disabled={disabled}>
              {loaded.webhook.hasSecret ? t('siem_secret_rotate') : t('siem_secret_create')}
            </button>
          </div>
          {shownSecret !== null && (
            <div className="secret-once" data-testid="siem-secret">
              <p className="note">{t('siem_secret_once')}</p>
              <code className="secret">{shownSecret}</code>{' '}
              <button type="button" onClick={onCopy}>
                {copied ? t('siem_copied') : t('siem_copy')}
              </button>
            </div>
          )}
        </fieldset>

        <fieldset disabled={disabled}>
          <legend>{t('siem_syslog')}</legend>
          <label className="choice">
            <input type="checkbox" name="syslog.enabled" checked={draft.syslogEnabled} onChange={(e) => set({ syslogEnabled: e.target.checked })} />{' '}
            {t('siem_enabled')}
          </label>
          <div className="grid">
            <label className="field">
              <span>{t('siem_syslog_host')}</span>
              <input name="syslog.host" maxLength={253} placeholder="siem.example.com" value={draft.syslogHost} onChange={(e) => set({ syslogHost: e.target.value })} />
              {fieldError('syslogHost')}
            </label>
            <label className="field">
              <span>{t('siem_syslog_port')}</span>
              <input name="syslog.port" inputMode="numeric" maxLength={5} value={draft.syslogPort} onChange={(e) => set({ syslogPort: e.target.value })} />
              {fieldError('syslogPort')}
            </label>
          </div>
          <label className="field">
            <span>{t('siem_syslog_ca')}</span>
            <textarea name="syslog.caPem" rows={4} maxLength={16_384} placeholder="-----BEGIN CERTIFICATE-----" value={draft.syslogCaPem} onChange={(e) => set({ syslogCaPem: e.target.value })} />
            {fieldError('syslogCaPem')}
          </label>
          <p className="hint">{t('siem_syslog_hint')}</p>
        </fieldset>

        <div className="actions">
          <button type="submit" className="primary" disabled={disabled}>
            {t('siem_save')}
          </button>
          <button type="button" onClick={onTest} disabled={disabled || !(loaded.webhook.enabled || loaded.syslog.enabled)}>
            {t('siem_test')}
          </button>
        </div>
        {notice !== null && (
          <p role="status" className="note">
            {notice.text}
          </p>
        )}
        {test !== null && (
          <ul className="history" data-testid="siem-test-results">
            {test.results.map((r) => (
              <li key={r.transport}>
                {t(`siem_${r.transport}`)}: {r.ok ? t('siem_test_ok') : t(siemErrorKey(r.errorCode ?? 'internal_error'))}
              </li>
            ))}
          </ul>
        )}
      </form>

      <section className="card">
        <h2>{t('siem_status')}</h2>
        <ul className="history" data-testid="siem-status">
          <li>{st.lastSuccessAt === null ? t('siem_status_never') : t('siem_status_success', formatTime(lang, st.lastSuccessAt))}</li>
          {st.lastErrorAt !== null && st.lastErrorCode !== null && (st.lastSuccessAt === null || st.lastErrorAt > st.lastSuccessAt) && (
            <li>
              <strong>
                {t('siem_status_error', formatTime(lang, st.lastErrorAt), st.lastErrorTransport === null ? '' : t(`siem_${st.lastErrorTransport}`), t(siemErrorKey(st.lastErrorCode)))}
              </strong>
            </li>
          )}
        </ul>
        <p className="hint">{t('siem_status_hint')}</p>
      </section>
    </div>
  );
}
