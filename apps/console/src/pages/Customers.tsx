// ADR-0023: customer overview for a person who administers several tenants (MSSP). Aggregates only
// (plan state, users, event counts, last event); details need a switch into that tenant, where the
// person's role and two-step verification of THAT tenant apply.
import { EventType, type ConsoleMsspOverview, type ConsoleMsspSummary } from '@sbg/contracts';
import { useCallback, useEffect, useState } from 'react';
import { ApiFailure } from '../api.js';
import { useApp } from '../App.js';
import { formatTime } from '../format.js';
import type { Lang, MessageKey } from '../i18n.js';
import { translate } from '../i18n.js';

/** "Data leak: 2 · ClickFix: 1" in the fixed event-type order; empty when there are none. */
export function eventSummary(lang: Lang, byType: ConsoleMsspSummary['eventsByType']): string {
  return EventType.options
    .filter((type) => (byType[type] ?? 0) > 0)
    .map((type) => `${translate(lang, `type_${type}` as MessageKey)}: ${String(byType[type] ?? 0)}`)
    .join(' · ');
}

export function eventTotal(byType: ConsoleMsspSummary['eventsByType']): number {
  return Object.values(byType).reduce((sum, n) => sum + n, 0);
}

export function CustomersPage({ onSwitch, switching }: { onSwitch: (adminId: string) => void; switching: boolean }) {
  const { api, lang, t } = useApp();
  const [data, setData] = useState<ConsoleMsspOverview | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error' | 'rate_limited'>('loading');

  const load = useCallback(() => {
    setStatus('loading');
    api
      .msspOverview()
      .then((d) => {
        setData(d);
        setStatus('idle');
      })
      .catch((err: unknown) => setStatus(err instanceof ApiFailure && err.status === 429 ? 'rate_limited' : 'error'));
  }, [api]);

  useEffect(load, [load]);

  return (
    <section className="card">
      <div className="toolbar">
        <h1>{t('customers_title')}</h1>
        <button type="button" onClick={load} disabled={status === 'loading'}>
          {t('events_refresh')}
        </button>
      </div>
      <p className="hint">{t('customers_intro', data?.days ?? 7)}</p>
      {status === 'error' && (
        <p role="alert" className="error">
          {t('error_generic')}
        </p>
      )}
      {status === 'rate_limited' && (
        <p role="alert" className="error">
          {t('customers_rate_limited')}
        </p>
      )}
      {data !== null && data.rows.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('customers_col_tenant')}</th>
                <th>{t('customers_col_role')}</th>
                <th>{t('customers_col_plan')}</th>
                <th>{t('customers_col_users')}</th>
                <th>{t('customers_col_events', data.days)}</th>
                <th>{t('customers_col_last_event')}</th>
                <th>{t('customers_col_action')}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.adminId} data-admin={r.adminId} aria-current={r.current ? 'true' : undefined}>
                  <td>
                    <strong>{r.tenantName}</strong>
                  </td>
                  <td>{t(`role_${r.role}`)}</td>
                  {r.summary === null ? (
                    <td colSpan={4} className="muted">
                      {t('customers_no_access')}
                    </td>
                  ) : (
                    <>
                      <td>
                        {t(`customers_plan_${r.summary.planState}`)}
                        {r.summary.plan !== null && ` · ${t(`plan_name_${r.summary.plan}`)}`}
                      </td>
                      <td>{r.summary.seatLimit === null ? String(r.summary.activeSeats) : `${String(r.summary.activeSeats)} / ${String(r.summary.seatLimit)}`}</td>
                      <td>
                        {eventTotal(r.summary.eventsByType) === 0 ? (
                          <span className="muted">{t('customers_no_events')}</span>
                        ) : (
                          <>
                            <strong>{eventTotal(r.summary.eventsByType)}</strong>
                            <div className="muted">{eventSummary(lang, r.summary.eventsByType)}</div>
                          </>
                        )}
                      </td>
                      <td>{r.summary.lastEventAt === null ? <span className="muted">{t('customers_never')}</span> : formatTime(lang, r.summary.lastEventAt)}</td>
                    </>
                  )}
                  <td>
                    {r.current ? (
                      <span className="muted">{t('customers_current')}</span>
                    ) : (
                      <button type="button" disabled={switching} onClick={() => onSwitch(r.adminId)}>
                        {t('customers_switch')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint">{t('customers_privacy')}</p>
    </section>
  );
}
