// Devices and health (S4-02). Health comes from the server (last heartbeat; thresholds in
// @sbg/contracts deviceHealth). User e-mails and versions are rendered as React text only.
import { DeviceHealth, type ConsoleDevicesResponse } from '@sbg/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../App.js';
import { formatRelative, formatTime } from '../format.js';

const BROWSER_LABEL: Record<string, string> = { chrome: 'Chrome', edge: 'Edge', other: '—' };

export function DevicesPage() {
  const { api, lang, t } = useApp();
  const [filter, setFilter] = useState<DeviceHealth | ''>('');
  const [data, setData] = useState<ConsoleDevicesResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error'>('loading');

  const load = useCallback(() => {
    setStatus('loading');
    api
      .devices(filter === '' ? undefined : filter)
      .then((d) => {
        setData(d);
        setStatus('idle');
      })
      .catch(() => setStatus('error'));
  }, [api, filter]);

  useEffect(load, [load]);

  const summary = data?.summary;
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
        <button type="button" onClick={load} disabled={status === 'loading'}>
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
            </tr>
          </thead>
          <tbody>
            {data?.devices.map((d) => (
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
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {status === 'idle' && data?.devices.length === 0 && <p className="muted">{t('devices_empty')}</p>}
      {status === 'loading' && <p className="muted">{t('loading')}</p>}
      {data?.truncated === true && <p className="muted">{t('devices_truncated', data.devices.length)}</p>}
    </section>
  );
}
