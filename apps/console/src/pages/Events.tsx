// Events list. Every value is attacker-influenced (extension names, reasons, domains) and is
// rendered ONLY as React text children (docs/SECURITY.md: no HTML rendering in the console).
import { EventType, type ConsoleEvent, type EventsCursor } from '@sbg/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../App.js';
import { actionLabel, channelLabel, detailOf, formatTime, siteOf, typeLabel } from '../format.js';

// ADR-0013: drill events are never listed (the API drops them too).
// Heartbeats are not stored as events (the device list shows when a device was last seen).
const TYPES = EventType.options.filter((x) => x !== 'drill' && x !== 'heartbeat');

export function EventsPage() {
  const { api, lang, t } = useApp();
  const [type, setType] = useState<EventType | ''>('');
  const [events, setEvents] = useState<ConsoleEvent[]>([]);
  const [next, setNext] = useState<EventsCursor | null>(null);
  const [status, setStatus] = useState<'loading' | 'idle' | 'error'>('loading');

  // Only the newest request may fill the list: an answer for an earlier filter can arrive later.
  const latest = useRef(0);
  const load = useCallback(
    (cursor: EventsCursor | null) => {
      const mine = ++latest.current;
      setStatus('loading');
      api
        .events({ ...(type !== '' ? { type } : {}), ...(cursor !== null ? { cursor } : {}) })
        .then((page) => {
          if (mine !== latest.current) return;
          setEvents((prev) => (cursor === null ? page.events : [...prev, ...page.events]));
          setNext(page.next);
          setStatus('idle');
        })
        .catch(() => mine === latest.current && setStatus('error'));
    },
    [api, type],
  );

  useEffect(() => load(null), [load]);

  return (
    <section className="card">
      <div className="toolbar">
        <h1>{t('events_title')}</h1>
        <label>
          {t('events_filter_type')}{' '}
          <select value={type} onChange={(e) => setType(e.target.value === '' ? '' : EventType.parse(e.target.value))}>
            <option value="">{t('events_filter_all')}</option>
            {TYPES.map((v) => (
              <option key={v} value={v}>
                {typeLabel(lang, v)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => load(null)} disabled={status === 'loading'}>
          {t('events_refresh')}
        </button>
      </div>

      {status === 'error' && (
        <p role="alert" className="error">
          {t('error_generic')}
        </p>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('col_time')}</th>
              <th>{t('col_type')}</th>
              <th>{t('col_user')}</th>
              <th>{t('col_site')}</th>
              <th>{t('col_action')}</th>
              <th>{t('col_channel')}</th>
              <th>{t('col_detail')}</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} data-type={e.type}>
                <td className="nowrap">{formatTime(lang, e.ts)}</td>
                <td>
                  <span className={`badge t-${e.type}`}>{typeLabel(lang, e.type)}</span>
                </td>
                <td>{e.userEmail ?? t('user_unknown')}</td>
                <td>{siteOf(e)}</td>
                <td>{actionLabel(lang, e.action)}</td>
                <td>{channelLabel(lang, e.channel)}</td>
                <td>
                  {detailOf(lang, e).map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {status === 'idle' && events.length === 0 && <p className="muted">{t('events_empty')}</p>}
      {status === 'loading' && <p className="muted">{t('loading')}</p>}
      {next !== null && status === 'idle' && (
        <button type="button" onClick={() => load(next)}>
          {t('events_load_more')}
        </button>
      )}
    </section>
  );
}
