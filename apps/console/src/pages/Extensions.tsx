// Browser extensions on the tenant's devices (PRD F7/F8). Names and permissions come from the
// devices (untrusted): rendered as React text only.
import { EXTENSION_RISK_HIGH, EXTENSION_RISK_MEDIUM, type ConsoleExtensionsResponse } from '@sbg/contracts';
import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../App.js';
import { formatRelative, formatTime } from '../format.js';

export type RiskLevel = 'high' | 'medium' | 'low' | 'unknown';

export function riskLevel(risk: number | null): RiskLevel {
  if (risk === null) return 'unknown';
  if (risk >= EXTENSION_RISK_HIGH) return 'high';
  return risk >= EXTENSION_RISK_MEDIUM ? 'medium' : 'low';
}

export function ExtensionsPage() {
  const { api, lang, t } = useApp();
  const [data, setData] = useState<ConsoleExtensionsResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error'>('loading');

  const load = useCallback(() => {
    setStatus('loading');
    api
      .extensions()
      .then((d) => {
        setData(d);
        setStatus('idle');
      })
      .catch(() => setStatus('error'));
  }, [api]);

  useEffect(load, [load]);
  const now = Date.now();

  return (
    <section className="card">
      <div className="toolbar">
        <h1>{t('extensions_title')}</h1>
        <button type="button" onClick={load} disabled={status === 'loading'}>
          {t('events_refresh')}
        </button>
      </div>
      <p className="hint">{t('extensions_hint', EXTENSION_RISK_HIGH, EXTENSION_RISK_MEDIUM)}</p>

      {status === 'error' && (
        <p role="alert" className="error">
          {t('error_generic')}
        </p>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('extensions_col_name')}</th>
              <th>{t('extensions_col_risk')}</th>
              <th>{t('extensions_col_devices')}</th>
              <th>{t('extensions_col_version')}</th>
              <th>{t('extensions_col_install')}</th>
              <th>{t('extensions_col_permissions')}</th>
              <th>{t('extensions_col_last_seen')}</th>
            </tr>
          </thead>
          <tbody>
            {data?.extensions.map((e) => {
              const level = riskLevel(e.risk);
              return (
                <tr key={e.extId} data-risk={level}>
                  <td>
                    <div>{e.name}</div>
                    <div className="muted mono small">{e.extId}</div>
                  </td>
                  <td className="nowrap">
                    <span className={`badge r-${level}`}>
                      {e.risk === null ? t('risk_unknown') : `${String(e.risk)} · ${t(`risk_${level}`)}`}
                    </span>
                  </td>
                  <td>{e.devices}</td>
                  <td>{e.version}</td>
                  <td>{e.installType}</td>
                  <td className="perms">{e.permissions.join(', ')}</td>
                  <td className="nowrap" title={formatTime(lang, e.lastSeenAt)}>
                    {formatRelative(lang, e.lastSeenAt, now)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {status === 'idle' && data?.extensions.length === 0 && <p className="muted">{t('extensions_empty')}</p>}
      {status === 'loading' && <p className="muted">{t('loading')}</p>}
      {data?.truncated === true && <p className="muted">{t('extensions_truncated', data.extensions.length)}</p>}
    </section>
  );
}
