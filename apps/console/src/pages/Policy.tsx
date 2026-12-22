// Policy editor (S4-01). Versioned with optimistic concurrency: the save carries the version the
// form was loaded from; a 409 means another admin saved first. The form is validated with the
// same PolicyInput contract the API enforces, and all values render as React text/attributes.
import { AI_CATALOG } from '@sbg/ai-catalog';
import {
  Action,
  DATA_TYPES,
  DrillScenario,
  configuredAction,
  MAX_DRILL_DAYS,
  PolicyInput,
  type ConsoleMe,
  type ConsolePolicyHistory,
  type ConsolePolicyResponse,
  type Policy,
  type PolicySection,
} from '@sbg/contracts';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiFailure } from '../api.js';
import { useApp } from '../App.js';
import { formatTime } from '../format.js';
import type { MessageKey } from '../i18n.js';
import { isReadOnly } from '../plan.js';

interface Draft {
  policy: Policy;
  idpDomains: string;
  allowDomains: string;
  privacyNoticeUrl: string;
}

type Notice = { kind: 'ok' | 'error'; text: string } | null;
type FieldErrors = Partial<Record<'idpDomains' | 'allowDomains' | 'privacyNoticeUrl', string>>;

export const DRILL_DAY_CHOICES = [1, 3, 7, MAX_DRILL_DAYS] as const;

/** A new campaign starting now (ADR-0013); it reaches devices once the policy is saved. */
export function newDrill(scenarios: readonly DrillScenario[], days: number, now: number): NonNullable<Policy['drill']> {
  return {
    campaign: crypto.randomUUID(),
    scenarios: DrillScenario.options.filter((s) => scenarios.includes(s)),
    startsAt: new Date(now).toISOString(),
    endsAt: new Date(now + days * 86_400_000).toISOString(),
  };
}

const lines = (s: string): string[] =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim().toLowerCase())
    .filter((l) => l !== '');

function toDraft(p: Policy): Draft {
  return {
    policy: p,
    idpDomains: p.password.idpDomains.join('\n'),
    allowDomains: p.password.allowDomains.join('\n'),
    privacyNoticeUrl: p.privacyNoticeUrl ?? '',
  };
}

/** The Policy the draft describes (domain textareas and the optional URL folded back in). */
export function fromDraft(d: Draft): Policy {
  const out: Policy = {
    ...d.policy,
    password: { ...d.policy.password, idpDomains: lines(d.idpDomains), allowDomains: lines(d.allowDomains) },
  };
  delete out.privacyNoticeUrl;
  const url = d.privacyNoticeUrl.trim();
  if (url !== '') out.privacyNoticeUrl = url;
  return out;
}

/** Field errors for the draft, using the API's own validation contract. */
export function validateDraft(d: Draft, t: (k: MessageKey, ...s: (string | number)[]) => string): { policy: Policy | null; errors: FieldErrors } {
  const candidate = fromDraft(d);
  const parsed = PolicyInput.safeParse(candidate);
  if (parsed.success) return { policy: parsed.data, errors: {} };
  const errors: FieldErrors = {};
  for (const issue of parsed.error.issues) {
    const [top, key, index] = issue.path;
    if (top === 'privacyNoticeUrl') errors.privacyNoticeUrl ??= t('policy_err_url');
    if (top === 'password' && (key === 'idpDomains' || key === 'allowDomains')) {
      const list = candidate.password[key];
      const msg =
        typeof index === 'number'
          ? t('policy_err_domain', list[index] ?? '')
          : issue.message === 'duplicate domain'
            ? t('policy_err_duplicate')
            : t('policy_err_idp_required');
      errors[key] ??= msg;
    }
  }
  return { policy: null, errors: Object.keys(errors).length > 0 ? errors : { privacyNoticeUrl: t('policy_invalid') } };
}

export function PolicyPage({ me }: { me: ConsoleMe }) {
  const { api, lang, t, plan } = useApp();
  const [loaded, setLoaded] = useState<ConsolePolicyResponse | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [history, setHistory] = useState<ConsolePolicyHistory['entries']>([]);
  const [status, setStatus] = useState<'loading' | 'idle' | 'saving' | 'error'>('loading');
  const [notice, setNotice] = useState<Notice>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [drillScenarios, setDrillScenarios] = useState<DrillScenario[]>([...DrillScenario.options]);
  const [drillDays, setDrillDays] = useState<number>(7);

  const canWrite = me.permissions.includes('policy:write');
  const readOnly = isReadOnly(plan);
  const editable = canWrite && me.mfa && !readOnly;

  const load = useCallback(async () => {
    const [p, h] = await Promise.all([api.policy(), api.policyHistory()]);
    setLoaded(p);
    setDraft(toDraft(p.policy));
    setHistory(h.entries);
    setErrors({});
  }, [api]);

  useEffect(() => {
    load()
      .then(() => setStatus('idle'))
      .catch(() => setStatus('error'));
  }, [load]);

  const dirty = useMemo(
    () => loaded !== null && draft !== null && JSON.stringify(fromDraft(draft)) !== JSON.stringify(loaded.policy),
    [loaded, draft],
  );

  if (status === 'loading' && draft === null) return <p className="muted">{t('loading')}</p>;
  if (loaded === null || draft === null) {
    return (
      <p role="alert" className="error">
        {t('error_generic')}
      </p>
    );
  }

  const p = draft.policy;
  const set = (policy: Policy) => {
    setDraft({ ...draft, policy });
    setNotice(null);
  };
  const setText = (key: 'idpDomains' | 'allowDomains' | 'privacyNoticeUrl', value: string) => {
    setDraft({ ...draft, [key]: value });
    setNotice(null);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!editable) return;
    const v = validateDraft(draft, t);
    setErrors(v.errors);
    if (v.policy === null) {
      setNotice({ kind: 'error', text: t('policy_invalid') });
      return;
    }
    setStatus('saving');
    api
      .savePolicy(loaded.version, v.policy)
      .then(async (saved) => {
        await load();
        setNotice(saved.changes.length === 0 ? { kind: 'ok', text: t('policy_no_changes') } : { kind: 'ok', text: t('policy_saved', saved.version) });
        setStatus('idle');
      })
      .catch(async (err: unknown) => {
        if (err instanceof ApiFailure && err.status === 409) {
          await load().catch(() => undefined);
          setNotice({ kind: 'error', text: t('policy_conflict') });
        } else if (err instanceof ApiFailure && err.status === 400) {
          setNotice({ kind: 'error', text: t('policy_invalid') });
        } else if (err instanceof ApiFailure && err.status === 403) {
          setNotice({ kind: 'error', text: t('error_forbidden') });
        } else {
          setNotice({ kind: 'error', text: t('error_generic') });
        }
        setStatus('idle');
      });
  };

  const meta =
    loaded.updatedAt === null
      ? t('policy_meta_default')
      : t('policy_meta', loaded.version, formatTime(lang, loaded.updatedAt), loaded.updatedBy ?? t('policy_meta_unknown_actor'));
  const disabled = !editable || status === 'saving';
  const sectionList = (changes: PolicySection[]) => changes.map((c) => t(`section_${c}`)).join(', ');

  return (
    <div className="stack">
      <form className="card policy" onSubmit={onSubmit} noValidate>
        <div className="toolbar">
          <h1>{t('policy_title')}</h1>
          <span className="muted">{meta}</span>
        </div>
        {!canWrite && <p className="note">{t('policy_readonly_role')}</p>}
        {canWrite && !me.mfa && <p className="note warn-text">{t('policy_readonly_mfa')}</p>}
        {canWrite && readOnly && <p className="note warn-text">{t('plan_readonly')}</p>}

        <fieldset disabled={disabled}>
          <legend>{t('policy_mode')}</legend>
          {(['enforce', 'monitor_only'] as const).map((m) => (
            <label key={m} className="choice">
              <input type="radio" name="mode" value={m} checked={p.mode === m} onChange={() => set({ ...p, mode: m })} />{' '}
              {t(`policy_mode_${m}`)}
            </label>
          ))}
          <p className="hint">{t('policy_mode_hint')}</p>
        </fieldset>

        <fieldset disabled={disabled}>
          <legend>{t('policy_dlp')}</legend>
          <label className="choice">
            <input type="checkbox" name="dlp.enabled" checked={p.dlp.enabled} onChange={(e) => set({ ...p, dlp: { ...p.dlp, enabled: e.target.checked } })} />{' '}
            {t('policy_enabled')}
          </label>
          <div className="grid" role="group" aria-label={t('policy_dlp_actions')}>
            {DATA_TYPES.map((dt) => (
              <label key={dt} className="field">
                <span>{t(`data_${dt}`)}</span>
                <select
                  name={`dlp.actions.${dt}`}
                  value={configuredAction(p, dt)}
                  onChange={(e) => set({ ...p, dlp: { ...p.dlp, actions: { ...p.dlp.actions, [dt]: Action.parse(e.target.value) } } })}
                >
                  {Action.options.map((a) => (
                    <option key={a} value={a}>
                      {t(`policy_action_${a}`)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <label className="field">
            <span>{t('policy_dlp_oversize')}</span>
            <select
              name="dlp.oversize"
              value={p.dlp.oversize ?? 'block'}
              onChange={(e) => set({ ...p, dlp: { ...p.dlp, oversize: e.target.value === 'warn' ? 'warn' : 'block' } })}
            >
              <option value="block">{t('policy_action_block')}</option>
              <option value="warn">{t('policy_action_warn')}</option>
            </select>
          </label>
          <p className="hint">{t('policy_dlp_oversize_hint')}</p>
          <label className="field">
            <span>{t('policy_dlp_unmaskable')}</span>
            <select
              name="dlp.unmaskableFiles"
              value={p.dlp.unmaskableFiles ?? 'block'}
              onChange={(e) => {
                const v = e.target.value;
                // Block is the default: stored as an absent field, which older extensions accept.
                const dlp = { ...p.dlp };
                delete dlp.unmaskableFiles;
                set({ ...p, dlp: v === 'warn' || v === 'monitor' ? { ...dlp, unmaskableFiles: v } : dlp });
              }}
            >
              <option value="block">{t('policy_action_block')}</option>
              <option value="warn">{t('policy_action_warn')}</option>
              <option value="monitor">{t('policy_action_monitor')}</option>
            </select>
          </label>
          <p className="hint">{t('policy_dlp_unmaskable_hint')}</p>
          <label className="choice">
            <input
              type="checkbox"
              name="dlp.messaging"
              checked={p.dlp.messaging !== false}
              onChange={(e) => set({ ...p, dlp: { ...p.dlp, messaging: e.target.checked } })}
            />{' '}
            {t('policy_dlp_messaging')}
          </label>
          <p className="hint">{t('policy_dlp_messaging_hint')}</p>
          <h2>{t('policy_ai_tools')}</h2>
          <p className="hint">{t('policy_ai_tools_hint')}</p>
          <div className="grid">
            {AI_CATALOG.map((tool) => (
              <label key={tool.key} className="choice">
                <input
                  type="checkbox"
                  name={`dlp.allowedAiTools.${tool.key}`}
                  checked={p.dlp.allowedAiTools.includes(tool.key)}
                  onChange={(e) => {
                    const keys = new Set(p.dlp.allowedAiTools);
                    if (e.target.checked) keys.add(tool.key);
                    else keys.delete(tool.key);
                    // Catalog order keeps the saved list stable (no spurious "dlp changed").
                    set({ ...p, dlp: { ...p.dlp, allowedAiTools: AI_CATALOG.map((x) => x.key).filter((k) => keys.has(k)) } });
                  }}
                />{' '}
                {tool.name}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={disabled}>
          <legend>{t('policy_password')}</legend>
          <label className="choice">
            <input
              type="checkbox"
              name="password.enabled"
              checked={p.password.enabled}
              onChange={(e) => set({ ...p, password: { ...p.password, enabled: e.target.checked } })}
            />{' '}
            {t('policy_enabled')}
          </label>
          {(['idpDomains', 'allowDomains'] as const).map((key) => (
            <label key={key} className="field">
              <span>{t(key === 'idpDomains' ? 'policy_idp_domains' : 'policy_allow_domains')}</span>
              <textarea
                name={`password.${key}`}
                rows={3}
                spellCheck={false}
                value={draft[key]}
                aria-invalid={errors[key] !== undefined}
                onChange={(e) => setText(key, e.target.value)}
              />
              <span className="hint">{t('policy_domains_hint')}</span>
              {errors[key] !== undefined && <span className="error">{errors[key]}</span>}
            </label>
          ))}
          <label className="field">
            <span>{t('policy_pw_reuse')}</span>
            <select
              name="password.reuse"
              value={p.password.reuse ?? 'warn'}
              onChange={(e) => {
                // Warn is the default: stored as an absent field, which older extensions accept.
                const password = { ...p.password };
                delete password.reuse;
                set({ ...p, password: e.target.value === 'block' ? { ...password, reuse: 'block' } : password });
              }}
            >
              <option value="warn">{t('policy_pw_reuse_warn')}</option>
              <option value="block">{t('policy_action_block')}</option>
            </select>
          </label>
          <p className="hint">{t('policy_pw_reuse_hint')}</p>
        </fieldset>

        <fieldset disabled={disabled}>
          <legend>{t('policy_phishing')}</legend>
          <label className="choice">
            <input
              type="checkbox"
              name="phishing.enabled"
              checked={p.phishing.enabled}
              onChange={(e) => set({ ...p, phishing: { ...p.phishing, enabled: e.target.checked } })}
            />{' '}
            {t('policy_enabled')}
          </label>
          <label className="field">
            <span>{t('policy_aitm')}</span>
            <select
              name="phishing.aitm"
              value={p.phishing.aitm ?? 'block'}
              onChange={(e) => {
                // Block is the default: stored as an absent field, which older extensions accept.
                const phishing = { ...p.phishing };
                delete phishing.aitm;
                set({ ...p, phishing: e.target.value === 'warn' ? { ...phishing, aitm: 'warn' } : phishing });
              }}
            >
              <option value="block">{t('policy_action_block')}</option>
              <option value="warn">{t('policy_action_warn')}</option>
            </select>
          </label>
          <p className="hint">{t('policy_aitm_hint')}</p>
          <p className="hint">{t('policy_blocklist_version', p.phishing.blocklistVersion)}</p>
        </fieldset>

        <fieldset disabled={disabled}>
          <legend>{t('policy_bec')}</legend>
          <label className="choice">
            <input
              type="checkbox"
              name="bec.enabled"
              checked={p.bec?.enabled !== false}
              onChange={(e) => set({ ...p, bec: { enabled: e.target.checked } })}
            />{' '}
            {t('policy_enabled')}
          </label>
          <p className="hint">{t('policy_bec_hint')}</p>
        </fieldset>

        <fieldset disabled={disabled}>
          <legend>{t('policy_clickfix')}</legend>
          <label className="choice">
            <input
              type="checkbox"
              name="clickfix.enabled"
              checked={p.clickfix.enabled}
              onChange={(e) => set({ ...p, clickfix: { ...p.clickfix, enabled: e.target.checked } })}
            />{' '}
            {t('policy_enabled')}
          </label>
          <label className="field">
            <span>{t('policy_clickfix_action')}</span>
            <select
              name="clickfix.action"
              value={p.clickfix.action}
              onChange={(e) => set({ ...p, clickfix: { ...p.clickfix, action: e.target.value === 'warn' ? 'warn' : 'block' } })}
            >
              <option value="block">{t('policy_clickfix_block')}</option>
              <option value="warn">{t('policy_clickfix_warn')}</option>
            </select>
          </label>
          <p className="hint">{t('policy_clickfix_hint')}</p>
        </fieldset>

        <fieldset disabled={disabled} data-section="drill">
          <legend>{t('policy_drill')}</legend>
          <p className="hint">{t('policy_drill_hint')}</p>
          {p.drill !== undefined && (
            <p className={Date.parse(p.drill.endsAt) > Date.now() ? 'ok-text' : 'muted'}>
              {t(
                Date.parse(p.drill.endsAt) > Date.now() ? 'policy_drill_active' : 'policy_drill_ended',
                formatTime(lang, p.drill.startsAt),
                formatTime(lang, p.drill.endsAt),
                p.drill.scenarios.map((s) => t(`drills_scenario_${s}`)).join(', '),
              )}
              {loaded.policy.drill?.campaign !== p.drill.campaign && <> {t('policy_drill_unsaved')}</>}
            </p>
          )}
          {p.drill !== undefined && Date.parse(p.drill.endsAt) > Date.now() ? (
            <button
              type="button"
              onClick={() => {
                const next = { ...p };
                delete next.drill;
                set(next);
              }}
            >
              {t('policy_drill_stop')}
            </button>
          ) : (
            <>
              <div className="grid">
                {DrillScenario.options.map((s) => (
                  <label key={s} className="choice">
                    <input
                      type="checkbox"
                      name={`drill.scenarios.${s}`}
                      checked={drillScenarios.includes(s)}
                      onChange={(e) => setDrillScenarios(e.target.checked ? [...drillScenarios, s] : drillScenarios.filter((x) => x !== s))}
                    />{' '}
                    {t(`drills_scenario_${s}`)}
                  </label>
                ))}
              </div>
              <label className="field">
                <span>{t('policy_drill_days')}</span>
                <select name="drill.days" value={drillDays} onChange={(e) => setDrillDays(Number(e.target.value))}>
                  {DRILL_DAY_CHOICES.map((d) => (
                    <option key={d} value={d}>
                      {t('policy_drill_days_n', d)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" disabled={drillScenarios.length === 0} onClick={() => set({ ...p, drill: newDrill(drillScenarios, drillDays, Date.now()) })}>
                {t('policy_drill_start')}
              </button>
            </>
          )}
          <p className="hint">{t('policy_drill_save_hint')}</p>
        </fieldset>

        <fieldset disabled={disabled}>
          <legend>{t('policy_privacy_url')}</legend>
          <label className="field">
            <input
              type="url"
              name="privacyNoticeUrl"
              inputMode="url"
              placeholder="https://"
              value={draft.privacyNoticeUrl}
              aria-label={t('policy_privacy_url')}
              aria-invalid={errors.privacyNoticeUrl !== undefined}
              onChange={(e) => setText('privacyNoticeUrl', e.target.value)}
            />
            {errors.privacyNoticeUrl !== undefined && <span className="error">{errors.privacyNoticeUrl}</span>}
          </label>
        </fieldset>

        {notice !== null && (
          <p role={notice.kind === 'error' ? 'alert' : 'status'} className={notice.kind === 'error' ? 'error' : 'ok-text'}>
            {notice.text}
          </p>
        )}
        {editable && (
          <div className="actions">
            <button type="submit" className="primary" disabled={!dirty || status === 'saving'}>
              {status === 'saving' ? t('policy_saving') : t('policy_save')}
            </button>
            <button
              type="button"
              disabled={!dirty || status === 'saving'}
              onClick={() => {
                setDraft(toDraft(loaded.policy));
                setErrors({});
                setNotice(null);
              }}
            >
              {t('policy_reset')}
            </button>
          </div>
        )}
      </form>

      <section className="card">
        <h2>{t('policy_history')}</h2>
        {history.length === 0 ? (
          <p className="muted">{t('policy_history_empty')}</p>
        ) : (
          <ol className="history">
            {history.map((h) => (
              <li key={h.version}>
                {t('policy_history_entry', h.version, formatTime(lang, h.ts), h.actor ?? t('policy_meta_unknown_actor'))}
                {h.changes.length > 0 && <span className="muted"> — {sectionList(h.changes)}</span>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
