// Audit log (PRD F8): append-only, hash-chained record of console and operator actions. The server
// verifies the whole chain on every request; a broken chain is shown as an alert. Text only.
import type { ConsoleAuditEntry } from '@sbg/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../App.js';
import { formatTime } from '../format.js';
import { hasKey } from '../i18n.js';

export function AuditPage() {
  const { api, lang, t } = useApp();
  const [entries, setEntries] = useState<ConsoleAuditEntry[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [brokenAt, setBrokenAt] = useState<number | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error'>('loading');

  const load = useCallback(
    (beforeSeq?: number) => {
      setStatus('loading');
      api
        .audit(beforeSeq)
        .then((d) => {
          setEntries((prev) => (beforeSeq === undefined ? d.entries : [...prev, ...d.entries]));
          setNext(d.next?.beforeSeq ?? null);
          setBrokenAt(d.chainBrokenAt);
          setStatus('idle');
        })
        .catch(() => setStatus('error'));
    },
    [api],
  );

  useEffect(() => load(), [load]);

  const actionLabel = (action: string): string => {
    const key = `audit_action_${action.replace(/\./g, '_')}`;
    return hasKey(key) ? t(key) : action;
  };
  const actorLabel = (e: ConsoleAuditEntry): string => {
    if (e.actorKind === 'operator') return t('audit_actor_operator');
    if (e.actorKind === 'admin') return e.actorEmail ?? t('audit_actor_removed');
    return t('audit_actor_other');
  };

  return (
    <section className="card">
      <div className="toolbar">
        <h1>{t('audit_title')}</h1>
        <button type="button" onClick={() => load()} disabled={status === 'loading'}>
          {t('events_refresh')}
        </button>
      </div>

      {brokenAt !== null ? (
        <p role="alert" className="banner danger">
          {t('audit_chain_broken', brokenAt)}
        </p>
      ) : (
        status !== 'error' && entries.length > 0 && <p className="banner ok">{t('audit_chain_ok')}</p>
      )}
      <p className="hint">{t('audit_hint')}</p>

      {status === 'error' && (
        <p role="alert" className="error">
          {t('error_generic')}
        </p>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t('col_time')}</th>
              <th>{t('audit_col_actor')}</th>
              <th>{t('audit_col_action')}</th>
              <th>{t('audit_col_target')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.seq}>
                <td className="muted">{e.seq}</td>
                <td className="nowrap">{formatTime(lang, e.ts)}</td>
                <td>{actorLabel(e)}</td>
                <td>{actionLabel(e.action)}</td>
                <td className="mono">{e.target}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {status === 'idle' && entries.length === 0 && <p className="muted">{t('audit_empty')}</p>}
      {status === 'loading' && <p className="muted">{t('loading')}</p>}
      {next !== null && status !== 'loading' && (
        <button type="button" onClick={() => load(next)}>
          {t('audit_more')}
        </button>
      )}
    </section>
  );
}
