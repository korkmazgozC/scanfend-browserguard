// Devices and health (S4-02). Health comes from the server (last heartbeat; thresholds in
// @sbg/contracts deviceHealth). User e-mails and versions are rendered as React text only.
import { DeviceHealth, type ConsoleDevice, type ConsoleDevicesResponse, type ConsoleMe, type DevicesCursor } from '@sbg/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiFailure } from '../api.js';
import { useApp } from '../App.js';
import { formatLastDay, formatRelative, formatTime } from '../format.js';

const BROWSER_LABEL: Record<string, string> = { chrome: 'Chrome', edge: 'Edge', other: '—' };

type RevokeNotice = 'done' | 'mfa' | 'error' | null;

export function DevicesPage({ me }: { me: ConsoleMe }) {
  const { api, lang, t, plan, reloadPlan } = useApp();
  const [filter, setFilter] = useState<DeviceHealth | ''>('');
  // Pages are appended ("load more"); the summary always covers every device of the tenant.
  const [devices, setDevices] = useState<ConsoleDevice[] | null>(null);
  const [summary, setSummary] = useState<ConsoleDevicesResponse['summary'] | undefined>(undefined);
  const [next, setNext] = useState<DevicesCursor | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error'>('loading');
  // ADR-0014: revoking frees a seat. Two clicks (ask, confirm) instead of a browser dialog.
  const canRevoke = me.permissions.includes('devices:write');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeNotice, setRevokeNotice] = useState<RevokeNotice>(null);

  // Only the newest request may fill the list: an answer for an earlier filter can arrive later.
  const latest = useRef(0);
  const load = useCallback(
    (cursor: DevicesCursor | null) => {
      const mine = ++latest.current;
      setStatus('loading');
      api
        .devices({ ...(filter !== '' ? { health: filter } : {}), ...(cursor !== null ? { cursor } : {}) })
        .then((page) => {
          if (mine !== latest.current) return;
          setDevices((prev) => {
            if (cursor === null || prev === null) return page.devices;
            // A device that reported in between moves to a later page: show it once.
            const have = new Set(prev.map((d) => d.id));
            return [...prev, ...page.devices.filter((d) => !have.has(d.id))];
          });
          setSummary(page.summary);
          setNext(page.next);
          setStatus('idle');
        })
        .catch(() => mine === latest.current && setStatus('error'));
    },
    [api, filter],
  );

  useEffect(() => load(null), [load]);

  const revoke = (id: string) => {
    setRevoking(true);
    api
      .revokeDevice(id)
      .then(() => {
        setRevokeNotice('done');
        load(null);
        reloadPlan();
      })
      .catch((err: unknown) => {
        // 403 here is the MFA requirement (the button is only shown with devices:write).
        setRevokeNotice(err instanceof ApiFailure && err.status === 403 ? 'mfa' : 'error');
      })
      .finally(() => {
        setRevoking(false);
        setConfirming(null);
      });
  };

  const total = summary === undefined ? 0 : DeviceHealth.options.reduce((n, h) => n + (summary[h] ?? 0), 0);
  const stale = summary?.stale ?? 0;
  const now = Date.now();

  return (
    <section className="card">
      <div className="toolbar">
        <h1>{t('devices_title')}</h1>
        <label>
          {t('devices_filter')}{' '}
          <select value={filter} onChange={(e) => setFilter(e.target.value === '' ? '' : DeviceHealth.parse(e.target.value))}>
            <option value="">{t('events_filter_all')}</option>
            {DeviceHealth.options.map((h) => (
              <option key={h} value={h}>
                {t(`health_${h}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => load(null)} disabled={status === 'loading'}>
          {t('events_refresh')}
        </button>
      </div>

      {summary !== undefined && (
        <ul className="summary" aria-label={t('devices_summary')}>
          <li>
            <strong>{total}</strong> {t('devices_total')}
          </li>
          {DeviceHealth.options.map((h) => (
            <li key={h} className={`h-${h}`}>
              <strong>{summary[h] ?? 0}</strong> {t(`health_${h}`)}
            </li>
          ))}
        </ul>
      )}

      {plan !== null && (
        <p className="plan-line" data-plan={plan.plan ?? 'unlimited'}>
          {plan.plan === null || plan.seatLimit === null || plan.endsAt === null
            ? t('plan_line_unlimited', plan.activeSeats)
            : t('plan_line', t(`plan_name_${plan.plan}`), plan.activeSeats, plan.seatLimit, formatLastDay(lang, plan.endsAt))}{' '}
          <span className="muted">{t('plan_seat_hint')}</span>
        </p>
      )}

      {revokeNotice !== null && (
        <p role="status" className={revokeNotice === 'done' ? 'banner ok' : 'banner danger'}>
          {t(revokeNotice === 'done' ? 'devices_revoke_done' : revokeNotice === 'mfa' ? 'devices_revoke_mfa' : 'error_generic')}
        </p>
      )}

      {stale > 0 && (
        <p role="alert" className="banner danger">
          {t('devices_stale_banner', stale)}
        </p>
      )}
      <p className="hint">{t('devices_health_hint')}</p>

      {status === 'error' && (
        <p role="alert" className="error">
          {t('error_generic')}
        </p>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('col_user')}</th>
              <th>{t('devices_col_health')}</th>
              <th>{t('devices_col_last_seen')}</th>
              <th>{t('devices_col_browser')}</th>
              <th>{t('devices_col_extension')}</th>
              <th>{t('devices_col_os')}</th>
              <th>{t('devices_col_enrolled')}</th>
              {canRevoke && <th>{t('devices_col_actions')}</th>}
            </tr>
          </thead>
          <tbody>
            {devices?.map((d) => (
              <tr key={d.id} data-health={d.health}>
                <td>{d.userEmail ?? t('user_unknown')}</td>
                <td>
                  <span className={`badge h-${d.health}`}>{t(`health_${d.health}`)}</span>
                </td>
                <td className="nowrap" title={d.lastSeenAt === null ? '' : formatTime(lang, d.lastSeenAt)}>
                  {d.lastSeenAt === null ? t('devices_never_seen') : formatRelative(lang, d.lastSeenAt, now)}
                </td>
                <td className="nowrap">
                  {BROWSER_LABEL[d.browser] ?? d.browser} {d.browserVersion}
                </td>
                <td>{d.extensionVersion}</td>
                <td>{d.os}</td>
                <td className="nowrap">{formatTime(lang, d.enrolledAt)}</td>
                {canRevoke && (
                  <td className="nowrap">
                    {d.health !== 'revoked' && confirming !== d.id && (
                      <button type="button" className="link" data-revoke={d.id} onClick={() => setConfirming(d.id)}>
                        {t('devices_revoke')}
                      </button>
                    )}
                    {confirming === d.id && (
                      <span className="confirm">
                        <span>{t('devices_revoke_confirm')}</span>{' '}
                        <button type="button" className="danger" data-revoke-confirm={d.id} disabled={revoking} onClick={() => revoke(d.id)}>
                          {t('devices_revoke_yes')}
                        </button>{' '}
                        <button type="button" disabled={revoking} onClick={() => setConfirming(null)}>
                          {t('devices_revoke_cancel')}
                        </button>
                      </span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {status === 'idle' && devices?.length === 0 && <p className="muted">{t('devices_empty')}</p>}
      {status === 'loading' && <p className="muted">{t('loading')}</p>}
      {next !== null && status === 'idle' && (
        <button type="button" data-devices-more onClick={() => load(next)}>
          {t('events_load_more')}
        </button>
      )}
    </section>
  );
}
