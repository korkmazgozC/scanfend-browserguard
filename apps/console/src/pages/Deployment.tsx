// Deployment (ADR-0024): the values the managed policy needs (tenantId, apiBaseUrl) and the
// enrollment tokens. A new token is shown exactly once, with a copy button and a filled
// deploy/windows/scanfend-policy.ps1 command line; afterwards only its id, dates, state and the
// number of devices enrolled with it are visible. Values render as React text only.
// Black, grey and white only (page-scoped styles in styles.css: .manage).
import {
  ENROLLMENT_TOKEN_DAYS_DEFAULT,
  ENROLLMENT_TOKEN_DAYS_MAX,
  windowsPolicyCommand,
  type ConsoleEnrollmentToken,
  type ConsoleEnrollmentTokenCreated,
  type ConsoleEnrollmentTokensResponse,
  type ConsoleMe,
} from '@sbg/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiFailure } from '../api.js';
import { useApp } from '../App.js';
import { formatTime } from '../format.js';
import type { MessageKey } from '../i18n.js';
import { isReadOnly } from '../plan.js';

export type TokenState = 'active' | 'expired' | 'revoked';

export function tokenState(tok: ConsoleEnrollmentToken, now: number): TokenState {
  if (tok.revokedAt !== null) return 'revoked';
  return Date.parse(tok.expiresAt) <= now ? 'expired' : 'active';
}

/** Validity in whole days 1..365, or null. */
export function parseDays(text: string): number | null {
  if (!/^\d{1,3}$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return n >= 1 && n <= ENROLLMENT_TOKEN_DAYS_MAX ? n : null;
}

export function tokenErrorKey(err: unknown): MessageKey {
  if (!(err instanceof ApiFailure)) return 'error_generic';
  if (err.code === 'mfa_required') return 'tokens_err_mfa';
  if (err.code === 'plan_expired') return 'plan_readonly';
  if (err.status === 409) return 'tokens_err_revoked';
  if (err.status === 404) return 'tokens_err_not_found';
  if (err.status === 429) return 'admins_err_rate';
  if (err.status === 400) return 'tokens_err_days';
  if (err.status === 403) return 'error_forbidden';
  return 'error_generic';
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const { t } = useApp();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`${t('siem_copy')}: ${label}`}
      onClick={() => {
        navigator.clipboard
          .writeText(value)
          .then(() => setCopied(true))
          .catch(() => setCopied(false));
      }}
    >
      {copied ? t('siem_copied') : t('siem_copy')}
    </button>
  );
}

function Value({ label, value, name }: { label: string; value: string; name: string }) {
  return (
    <div className="kv">
      <span className="muted">{label}</span>
      <code className="secret" data-value={name}>
        {value}
      </code>{' '}
      <CopyButton value={value} label={label} />
    </div>
  );
}

type Notice = { ok: boolean; key: MessageKey } | null;

export function DeploymentPage({ me }: { me: ConsoleMe }) {
  const { api, lang, t, plan } = useApp();
  const [data, setData] = useState<ConsoleEnrollmentTokensResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [days, setDays] = useState(String(ENROLLMENT_TOKEN_DAYS_DEFAULT));
  const [daysError, setDaysError] = useState(false);
  const [created, setCreated] = useState<ConsoleEnrollmentTokenCreated | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const canWrite = me.permissions.includes('tokens:write');
  const readOnly = isReadOnly(plan);
  const editable = canWrite && me.mfa;

  const load = useCallback(() => {
    setStatus('loading');
    api
      .enrollmentTokens()
      .then((d) => {
        setData(d);
        setStatus('idle');
      })
      .catch(() => setStatus('error'));
  }, [api]);
  useEffect(load, [load]);

  const onCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!editable || readOnly) return;
    const n = parseDays(days);
    setDaysError(n === null);
    if (n === null) return;
    setBusy(true);
    setNotice(null);
    setCreated(null);
    api
      .createEnrollmentToken(n)
      .then((c) => {
        setCreated(c);
        load();
      })
      .catch((err: unknown) => setNotice({ ok: false, key: tokenErrorKey(err) }))
      .finally(() => setBusy(false));
  };

  const revoke = (tokenId: string) => {
    setBusy(true);
    setNotice(null);
    api
      .revokeEnrollmentToken(tokenId)
      .then(() => {
        setNotice({ ok: true, key: 'tokens_revoked' });
        load();
      })
      .catch((err: unknown) => setNotice({ ok: false, key: tokenErrorKey(err) }))
      .finally(() => {
        setBusy(false);
        setConfirming(null);
      });
  };

  const now = Date.now();
  const d = data?.deployment;

  return (
    <div className="stack manage">
      <section className="card">
        <h1>{t('deploy_title')}</h1>
        <p className="hint">{t('deploy_intro')}</p>
        {d !== undefined && (
          <div data-testid="deployment-values">
            <Value label={t('deploy_tenant_id')} value={d.tenantId} name="tenantId" />
            <Value label={t('deploy_api_base_url')} value={d.apiBaseUrl} name="apiBaseUrl" />
          </div>
        )}
        <p className="hint">{t('deploy_docs_hint')}</p>
      </section>

      <section className="card">
        <div className="toolbar">
          <h2>{t('tokens_title')}</h2>
          <button type="button" onClick={load} disabled={status === 'loading'}>
            {t('events_refresh')}
          </button>
        </div>
        <p className="hint">{t('tokens_intro')}</p>
        {canWrite && !me.mfa && <p className="note">{t('tokens_readonly_mfa')}</p>}
        {canWrite && readOnly && <p className="note">{t('plan_readonly')}</p>}

        {canWrite && (
          <form onSubmit={onCreate} noValidate>
            <fieldset disabled={!editable || readOnly || busy}>
              <label className="field">
                <span>{t('tokens_days')}</span>
                <input name="token.days" inputMode="numeric" maxLength={3} value={days} onChange={(e) => setDays(e.target.value)} />
                {daysError && (
                  <span className="field-error" role="alert">
                    {t('tokens_err_days')}
                  </span>
                )}
              </label>
              <div className="actions">
                <button type="submit" className="primary">
                  {t('tokens_create')}
                </button>
              </div>
            </fieldset>
          </form>
        )}

        {created !== null && (
          <div className="secret-once" data-testid="token-once">
            <p className="note">
              <strong>{t('tokens_once')}</strong>
            </p>
            <Value label={t('deploy_enrollment_token')} value={created.token} name="token" />
            <Value label={t('deploy_tenant_id')} value={created.deployment.tenantId} name="tenantId" />
            <Value label={t('deploy_api_base_url')} value={created.deployment.apiBaseUrl} name="apiBaseUrl" />
            <Value label={t('deploy_windows_command')} value={windowsPolicyCommand(created.deployment, created.token)} name="command" />
            <p className="hint">{t('tokens_expires', formatTime(lang, created.expiresAt))}</p>
            <div className="actions">
              <button type="button" onClick={() => setCreated(null)}>
                {t('tokens_done')}
              </button>
            </div>
          </div>
        )}

        {notice !== null && (
          <p role={notice.ok ? 'status' : 'alert'} className="note" data-notice={notice.ok ? 'ok' : 'error'}>
            {t(notice.key)}
          </p>
        )}
        {status === 'error' && (
          <p role="alert" className="error">
            {t('error_generic')}
          </p>
        )}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('tokens_col_id')}</th>
                <th>{t('tokens_col_created')}</th>
                <th>{t('tokens_col_expires')}</th>
                <th>{t('tokens_col_state')}</th>
                <th>{t('tokens_col_devices')}</th>
                {canWrite && <th>{t('admins_col_actions')}</th>}
              </tr>
            </thead>
            <tbody>
              {data?.tokens.map((tok) => {
                const state = tokenState(tok, now);
                return (
                  <tr key={tok.tokenId} data-token={tok.tokenId} data-state={state}>
                    <td>
                      <code title={tok.tokenId}>{tok.tokenId.slice(0, 8)}</code>
                    </td>
                    <td className="nowrap">{formatTime(lang, tok.createdAt)}</td>
                    <td className="nowrap">{formatTime(lang, tok.expiresAt)}</td>
                    <td>{state === 'revoked' && tok.revokedAt !== null ? t('tokens_state_revoked_at', formatTime(lang, tok.revokedAt)) : t(`tokens_state_${state}`)}</td>
                    <td>{tok.devices}</td>
                    {canWrite && (
                      <td className="nowrap">
                        {state !== 'revoked' && confirming !== tok.tokenId && (
                          <button type="button" className="link" data-revoke={tok.tokenId} disabled={!editable || busy} onClick={() => setConfirming(tok.tokenId)}>
                            {t('tokens_revoke')}
                          </button>
                        )}
                        {confirming === tok.tokenId && (
                          <span className="confirm">
                            <span>{t('tokens_revoke_confirm')}</span>{' '}
                            <button type="button" data-revoke-confirm={tok.tokenId} disabled={busy} onClick={() => revoke(tok.tokenId)}>
                              {t('tokens_revoke')}
                            </button>{' '}
                            <button type="button" disabled={busy} onClick={() => setConfirming(null)}>
                              {t('devices_revoke_cancel')}
                            </button>
                          </span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {status === 'idle' && data?.tokens.length === 0 && <p className="muted">{t('tokens_empty')}</p>}
        {status === 'loading' && <p className="muted">{t('loading')}</p>}
      </section>
    </div>
  );
}
