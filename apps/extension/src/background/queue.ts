// Persistent event queue in storage.local (ARCHITECTURE "Kuyruk"): max 5,000 events, batch send
// every 30 s or at 50 events, exponential backoff, drop heartbeats, then ai_usage, first when full.
import { MAX_BATCH, type Event } from '@sbg/contracts';
import { SENT_LOG_MAX, type SentItem } from '../shared/messages.js';
import { getItem, setItem, type DeviceCreds } from '../shared/storage.js';
import { deviceVersions } from './enroll.js';
import { TransportError, postEvents } from './transport.js';

export const MAX_QUEUE = 5000;
export const FLUSH_THRESHOLD = 50;
const BASE_BACKOFF_MS = 30_000;
const MAX_BACKOFF_MS = 60 * 60_000;

// Service-worker JS is single threaded, but storage calls interleave across awaits; serialise.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

/** When full: the oldest heartbeat goes first, then the oldest ai_usage, then the oldest event. */
export function trimQueue(queue: Event[], max = MAX_QUEUE): Event[] {
  let q = queue;
  while (q.length > max) {
    let idx = q.findIndex((e) => e.type === 'heartbeat');
    if (idx < 0) idx = q.findIndex((e) => e.type === 'ai_usage');
    q = idx >= 0 ? [...q.slice(0, idx), ...q.slice(idx + 1)] : q.slice(1);
  }
  return q;
}

/** ADR-0028: what the options page shows for one event (no id; the inventory as a count). */
export function toSentItem(event: Event): SentItem {
  const item: SentItem & { id?: string; extensions?: unknown } = { ...event };
  delete item.id;
  delete item.extensions;
  return event.extensions === undefined ? item : { ...item, extensionCount: event.extensions.length };
}

/** The log keeps the newest SENT_LOG_MAX events. */
export function rememberSent(log: SentItem[], batch: Event[]): SentItem[] {
  return [...log, ...batch.map(toSentItem)].slice(-SENT_LOG_MAX);
}

/** Adds an event; returns the new queue length. */
export function enqueue(event: Event): Promise<number> {
  return serial(async () => {
    const q = trimQueue([...((await getItem('queue')) ?? []), event]);
    await setItem('queue', q);
    return q.length;
  });
}

export function queueLength(): Promise<number> {
  return serial(async () => ((await getItem('queue')) ?? []).length);
}

/** Sends queued events in batches of ≤ 200. Returns the number of events removed from the queue. */
export function flush(getCreds: () => Promise<DeviceCreds | undefined>, now: () => number = Date.now): Promise<number> {
  return serial(async () => {
    const state = (await getItem('flushState')) ?? { failures: 0, backoffUntil: 0 };
    if (state.backoffUntil > now()) return 0;
    const creds = await getCreds();
    if (!creds) return 0;
    let sent = 0;
    for (;;) {
      const batch = ((await getItem('queue')) ?? []).slice(0, MAX_BATCH);
      if (batch.length === 0) break;
      try {
        await postEvents(creds, { events: batch }, deviceVersions());
        await setItem('sentLog', rememberSent((await getItem('sentLog')) ?? [], batch));
      } catch (err) {
        // A 400 can never succeed on retry (poison batch): drop it instead of blocking the queue.
        if (!(err instanceof TransportError && err.status === 400)) {
          const failures = state.failures + 1;
          const delay = Math.min(BASE_BACKOFF_MS * 2 ** (failures - 1), MAX_BACKOFF_MS);
          await setItem('flushState', { failures, backoffUntil: now() + delay });
          return sent;
        }
      }
      const ids = new Set(batch.map((e) => e.id));
      await setItem('queue', ((await getItem('queue')) ?? []).filter((e) => !ids.has(e.id)));
      sent += batch.length;
    }
    await setItem('flushState', { failures: 0, backoffUntil: 0 });
    return sent;
  });
}
