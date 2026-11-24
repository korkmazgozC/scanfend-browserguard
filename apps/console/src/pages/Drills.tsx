// Drill results (ADR-0013): device counts per campaign and scenario only. Who fell for a drill is
// never shown (and never sent by the API).
import type { ConsoleDrillRow, ConsoleDrillsResponse } from '@sbg/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../App.js';
import { formatTime } from '../format.js';

/** "3 (%25)"; the share is of devices that were shown the drill. */
export function share(n: number, of: number): string {
  return of === 0 ? String(n) : `${String(n)} (%${String(Math.round((n / of) * 100))})`;
}

/** Shown but neither failed nor closed: the user left the page without reacting. */
export function noReaction(r: ConsoleDrillRow): number {
  return Math.max(0, r.shown - r.failed - r.closed);
}

export function DrillsPage() {
  const { api, lang, t } = useApp();
  const [data, setData] = useState<ConsoleDrillsResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error'>('loading');

  const load = useCallback(() => {
    setStatus('loading');
    api
      .drills()
      .then((d) => {
        setData(d);
        setStatus('idle');
      })
      .catch(() => setStatus('error'));
  }, [api]);

  useEffect(load, [load]);

  return (
    <section className="card">
      <div className="toolbar">
        <h1>{t('drills_title')}</h1>
        <button type="button" onClick={load} disabled={status === 'loading'}>
          {t('events_refresh')}
        </button>
      </div>
      <p className="hint">{t('drills_intro')}</p>
      {status === 'error' && (
        <p role="alert" className="error">
          {t('error_generic')}
        </p>
      )}
      {data !== null && data.rows.length === 0 && <p className="muted">{t('drills_empty')}</p>}
      {data !== null && data.rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('drills_col_started')}</th>
                <th>{t('drills_col_scenario')}</th>
                <th>{t('drills_col_shown')}</th>
                <th>{t('drills_col_failed')}</th>
                <th>{t('drills_col_closed')}</th>
                <th>{t('drills_col_none')}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.campaign}:${r.scenario}`} data-campaign={r.campaign}>
                  <td>{formatTime(lang, r.firstSeen)}</td>
                  <td>{t(`drills_scenario_${r.scenario}`)}</td>
                  <td>{r.shown}</td>
                  <td className={r.failed > 0 ? 'warn-text' : undefined}>{share(r.failed, r.shown)}</td>
                  <td>{share(r.closed, r.shown)}</td>
                  <td>{share(noReaction(r), r.shown)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">{t('drills_privacy')}</p>
    </section>
  );
}
