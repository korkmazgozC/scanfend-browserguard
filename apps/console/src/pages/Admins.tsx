// Console admins (ADR-0024): list for owner/admin; invite, role change and removal for owners with
// an MFA session. Owners cannot change or remove themselves here (lock-out guard; the operator CLI
// remains the escape hatch). E-mails render as React text only. Black, grey and white only
// (page-scoped styles in styles.css: .manage).
import { AdminEmail, ConsoleRole, type ConsoleAdmin, type ConsoleAdminsResponse, type ConsoleMe, type LoginProvider } from '@sbg/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiFailure } from '../api.js';
import { useApp } from '../App.js';
import { formatRelative, formatTime } from '../format.js';
import type { MessageKey } from '../i18n.js';

const PROVIDER_LABEL: Record<ConsoleAdmin['provider'], MessageKey> = {
  google: 'provider_google',
  entra: 'provider_entra',
  generic: 'provider_generic',
  other: 'provider_other',
};

/** Message for a failed management call (stable API error codes first). */
export function adminErrorKey(err: unknown): MessageKey {
  if (!(err instanceof ApiFailure)) return 'error_generic';
  if (err.code === 'last_owner') return 'admins_err_last_owner';
  if (err.code === 'self_change') return 'admins_err_self';
  if (err.code === 'mfa_required') return 'admins_err_mfa';
  if (err.status === 409) return 'admins_err_duplicate';
  if (err.status === 404) return 'admins_err_not_found';
  if (err.status === 400) return 'admins_err_invalid';
  if (err.status === 429) return 'admins_err_rate';
  if (err.status === 403) return 'error_forbidden';
  return 'error_generic';
}

type Pending = { kind: 'role'; adminId: string; role: ConsoleRole } | { kind: 'remove'; adminId: string } | null;
type Notice = { ok: boolean; key: MessageKey } | null;

export function AdminsPage({ me }: { me: ConsoleMe }) {
  const { api, lang, t } = useApp();
  const [data, setData] = useState<ConsoleAdminsResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error'>('loading');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [email, setEmail] = useState('');
  const [provider, setProvider] = useState<LoginProvider | ''>('');
  const [role, setRole] = useState<ConsoleRole>('viewer');
  const [emailError, setEmailError] = useState(false);

  const canManage = me.permissions.includes('admins:manage');
  const editable = canManage && me.mfa;

  const load = useCallback(() => {
    setStatus('loading');
    api
      .admins()
      .then((d) => {
        setData(d);
        setProvider((p) => (p !== '' && d.providers.includes(p) ? p : (d.providers[0] ?? '')));
        setStatus('idle');
      })
      .catch(() => setStatus('error'));
  }, [api]);
  useEffect(load, [load]);

  const run = (fn: () => Promise<void>, done: MessageKey) => {
    setBusy(true);
    setNotice(null);
    fn()
      .then(() => {
        setNotice({ ok: true, key: done });
        load();
      })
      .catch((err: unknown) => setNotice({ ok: false, key: adminErrorKey(err) }))
      .finally(() => {
        setBusy(false);
        setPending(null);
      });
  };

  const onInvite = (e: FormEvent) => {
    e.preventDefault();
    if (!editable || provider === '') return;
    const value = email.trim().toLowerCase();
    if (!AdminEmail.safeParse(value).success) {
      setEmailError(true);
      return;
    }
    setEmailError(false);
    run(async () => {
      await api.inviteAdmin({ email: value, provider, role });
      setEmail('');
    }, 'admins_invited');
  };

  const confirmText = (p: NonNullable<Pending>, a: ConsoleAdmin): string =>
    p.kind === 'role' ? t('admins_role_confirm', a.email, t(`role_${p.role}`)) : t(a.state === 'invited' ? 'admins_cancel_confirm' : 'admins_remove_confirm', a.email);

  const now = Date.now();
  const providers = data?.providers ?? [];

  return (
    <div className="stack manage">
      <section className="card">
        <div className="toolbar">
          <h1>{t('admins_title')}</h1>
          <button type="button" onClick={load} disabled={status === 'loading'}>
            {t('events_refresh')}
          </button>
        </div>
        <p className="hint">{t('admins_intro')}</p>
        {!canManage && <p className="note">{t('admins_readonly_role')}</p>}
        {canManage && !me.mfa && <p className="note">{t('admins_readonly_mfa')}</p>}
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
                <th>{t('admins_col_email')}</th>
                <th>{t('admins_col_provider')}</th>
                <th>{t('admins_col_role')}</th>
                <th>{t('admins_col_state')}</th>
                <th>{t('admins_col_2fa')}</th>
                <th>{t('admins_col_last_login')}</th>
                {canManage && <th>{t('admins_col_actions')}</th>}
              </tr>
            </thead>
            <tbody>
              {data?.admins.map((a) => (
                <tr key={a.adminId} data-admin={a.adminId}>
                  <td>
                    {a.email}
                    {a.self && <span className="muted"> {t('admins_you')}</span>}
                  </td>
                  <td>{t(PROVIDER_LABEL[a.provider])}</td>
                  <td>
                    {canManage && !a.self ? (
                      <select
                        aria-label={t('admins_col_role')}
                        name={`role-${a.adminId}`}
                        value={pending?.kind === 'role' && pending.adminId === a.adminId ? pending.role : a.role}
                        disabled={!editable || busy}
                        onChange={(e) => {
                          const next = ConsoleRole.parse(e.target.value);
                          setPending(next === a.role ? null : { kind: 'role', adminId: a.adminId, role: next });
                        }}
                      >
                        {ConsoleRole.options.map((r) => (
                          <option key={r} value={r}>
                            {t(`role_${r}`)}
                          </option>
                        ))}
                      </select>
                    ) : (
                      t(`role_${a.role}`)
                    )}
                  </td>
                  <td>{t(a.state === 'invited' ? 'admins_state_invited' : 'admins_state_active')}</td>
                  <td>{t(a.totp ? 'admins_2fa_yes' : 'admins_2fa_no')}</td>
                  <td className="nowrap" title={a.lastLoginAt === null ? '' : formatTime(lang, a.lastLoginAt)}>
                    {a.lastLoginAt === null ? t('admins_never') : formatRelative(lang, a.lastLoginAt, now)}
                  </td>
                  {canManage && (
                    <td className="nowrap">
                      {pending !== null && pending.adminId === a.adminId ? (
                        <span className="confirm">
                          <span>{confirmText(pending, a)}</span>{' '}
                          <button
                            type="button"
                            data-confirm={a.adminId}
                            disabled={busy}
                            onClick={() => {
                              const p = pending;
                              if (p.kind === 'role') run(() => api.setAdminRole(a.adminId, p.role), 'admins_role_done');
                              else run(() => api.removeAdmin(a.adminId), 'admins_removed');
                            }}
                          >
                            {t('admins_yes')}
                          </button>{' '}
                          <button type="button" disabled={busy} onClick={() => setPending(null)}>
                            {t('devices_revoke_cancel')}
                          </button>
                        </span>
                      ) : (
                        !a.self && (
                          <button type="button" className="link" data-remove={a.adminId} disabled={!editable || busy} onClick={() => setPending({ kind: 'remove', adminId: a.adminId })}>
                            {t(a.state === 'invited' ? 'admins_cancel_invite' : 'admins_remove')}
                          </button>
                        )
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {status === 'loading' && <p className="muted">{t('loading')}</p>}
        <p className="hint">{t('admins_session_hint')}</p>
      </section>

      {canManage && (
        <form className="card" onSubmit={onInvite} noValidate>
          <h2>{t('admins_invite_title')}</h2>
          <p className="hint">{t('admins_invite_intro')}</p>
          {data !== null && providers.length === 0 && <p className="note">{t('admins_no_providers')}</p>}
          <fieldset disabled={!editable || busy || providers.length === 0}>
            <div className="grid">
              <label className="field">
                <span>{t('admins_email')}</span>
                <input name="invite.email" type="email" inputMode="email" autoComplete="off" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
                {emailError && (
                  <span className="field-error" role="alert">
                    {t('admins_err_email')}
                  </span>
                )}
              </label>
              <label className="field">
                <span>{t('admins_provider')}</span>
                <select name="invite.provider" value={provider} onChange={(e) => setProvider(providers.find((p) => p === e.target.value) ?? '')}>
                  {providers.map((p) => (
                    <option key={p} value={p}>
                      {t(PROVIDER_LABEL[p])}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>{t('admins_col_role')}</span>
                <select name="invite.role" value={role} onChange={(e) => setRole(ConsoleRole.parse(e.target.value))}>
                  {ConsoleRole.options.map((r) => (
                    <option key={r} value={r}>
                      {t(`role_${r}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="actions">
              <button type="submit" className="primary">
                {t('admins_invite')}
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
