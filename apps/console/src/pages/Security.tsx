// Two-step verification (TOTP) for the console: setup, step-up and reset (docs/adr/0007).
// The QR code is drawn as SVG <rect>s by React from a boolean matrix; no HTML is injected.
import type { ConsoleMfaSetup, ConsoleMfaStatus } from '@sbg/contracts';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { encode } from 'uqr';
import { ApiFailure } from '../api.js';
import { useApp } from '../App.js';
import type { MessageKey } from '../i18n.js';

export function QrCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  const cells: { x: number; y: number }[] = [];
  data.forEach((row, y) => row.forEach((on, x) => on && cells.push({ x, y })));
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      {cells.map(({ x, y }) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#000" />
      ))}
    </svg>
  );
}

/** Groups a base32 secret in fours for manual entry. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

function errorKey(err: unknown): MessageKey {
  if (err instanceof ApiFailure) {
    if (err.status === 400) return 'mfa_error_code';
    if (err.status === 429) return 'mfa_error_rate';
    if (err.status === 403) return 'mfa_error_reauth';
  }
  return 'error_generic';
}

type View =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'status'; status: ConsoleMfaStatus }
  | { kind: 'setup'; setup: ConsoleMfaSetup }
  | { kind: 'codes'; codes: string[] };

export function SecurityPage({ onSessionChange }: { onSessionChange: () => void }) {
  const { api, t } = useApp();
  const [view, setView] = useState<View>({ kind: 'loading' });
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [message, setMessage] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .mfaStatus()
      .then((status) => setView({ kind: 'status', status }))
      .catch(() => setView({ kind: 'error' }));
  }, [api]);

  useEffect(load, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await fn();
    } catch (err) {
      setMessage(errorKey(err));
    } finally {
      setBusy(false);
    }
  };

  const startSetup = () =>
    run(async () => {
      setView({ kind: 'setup', setup: await api.mfaSetup() });
      setCode('');
    });

  const confirm = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const { recoveryCodes } = await api.mfaConfirm(code.trim());
      setCode('');
      setView({ kind: 'codes', codes: recoveryCodes });
      onSessionChange();
    });
  };

  const verify = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api.mfaVerify(useRecovery ? { recoveryCode: code.trim() } : { code: code.trim() });
      setCode('');
      onSessionChange();
      load();
    });
  };

  const reset = () => {
    if (!window.confirm(t('mfa_reset_confirm'))) return;
    void run(async () => {
      await api.mfaReset();
      load();
    });
  };

  const codeField = (labelKey: MessageKey, recovery: boolean) => (
    <label className="field">
      <span>{t(labelKey)}</span>
      <input
        name="code"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        inputMode={recovery ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        maxLength={recovery ? 32 : 6}
        pattern={recovery ? undefined : '\\d{6}'}
        required
      />
    </label>
  );

  return (
    <section className="card security">
      <h1>{t('mfa_title')}</h1>
      <p>{t('mfa_intro')}</p>
      {view.kind === 'loading' && <p className="muted">{t('loading')}</p>}
      {view.kind === 'error' && <p role="alert" className="error">{t('error_generic')}</p>}

      {view.kind === 'status' && view.status.enrolled && view.status.sessionMfa && (
        <>
          <p className="ok-text">{t('mfa_session_ok')}</p>
          <p className="hint">{t('mfa_recovery_left', view.status.recoveryCodesLeft)}</p>
          <button type="button" onClick={reset} disabled={busy}>{t('mfa_reset')}</button>
        </>
      )}

      {view.kind === 'status' && view.status.enrolled && !view.status.sessionMfa && (
        <form onSubmit={verify}>
          <p>{t('mfa_verify_intro')}</p>
          {codeField(useRecovery ? 'mfa_recovery_label' : 'mfa_code_label', useRecovery)}
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>{t('mfa_verify')}</button>
            <button type="button" className="link" onClick={() => { setUseRecovery(!useRecovery); setCode(''); }}>
              {t(useRecovery ? 'mfa_use_app' : 'mfa_use_recovery')}
            </button>
          </div>
        </form>
      )}

      {view.kind === 'status' && !view.status.enrolled && view.status.sessionMfa && (
        <p className="ok-text">{t('mfa_idp_ok')}</p>
      )}

      {view.kind === 'status' && !view.status.enrolled && !view.status.sessionMfa && (
        view.status.canEnroll ? (
          <>
            <p>{t('mfa_setup_intro')}</p>
            <button type="button" className="primary" onClick={() => void startSetup()} disabled={busy}>{t('mfa_setup_start')}</button>
          </>
        ) : (
          <p className="note warn-text">{t('mfa_setup_relogin')}</p>
        )
      )}

      {view.kind === 'setup' && (
        <form onSubmit={confirm}>
          <ol className="steps">
            <li>{t('mfa_step_app')}</li>
            <li>{t('mfa_step_scan')}</li>
          </ol>
          <QrCode text={view.setup.otpauthUri} label={t('mfa_qr_label')} />
          <p className="hint">{t('mfa_manual_key')}</p>
          <code className="secret">{groupSecret(view.setup.secret)}</code>
          <ol className="steps" start={3}>
            <li>{t('mfa_step_code')}</li>
          </ol>
          {codeField('mfa_code_label', false)}
          <button type="submit" className="primary" disabled={busy}>{t('mfa_confirm')}</button>
        </form>
      )}

      {view.kind === 'codes' && (
        <>
          <p className="ok-text">{t('mfa_enrolled')}</p>
          <p className="note warn-text">{t('mfa_codes_once')}</p>
          <ul className="recovery-codes">
            {view.codes.map((c) => (
              <li key={c}><code>{c}</code></li>
            ))}
          </ul>
          <button type="button" className="primary" onClick={load}>{t('mfa_codes_saved')}</button>
        </>
      )}

      {message !== null && <p role="alert" className="error">{t(message)}</p>}
    </section>
  );
}
