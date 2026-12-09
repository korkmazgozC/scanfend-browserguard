// ADR-0028: the user can read what this browser sent to the organisation's server.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Event } from '@sbg/contracts';
import { EXT_ID, callMessageListener, installFakeChrome, type FakeChrome } from './fake-chrome.js';
import { SENT_LOG_MAX, SentItem } from '../src/shared/messages.js';
import { activityRows } from '../src/pages/activity-view.js';

const fake: FakeChrome = installFakeChrome();
const post = vi.fn<(creds: unknown, body: unknown) => Promise<undefined>>(async () => undefined);
class TransportError extends Error {
  constructor(public status: number) {
    super('transport');
  }
}
vi.mock('../src/background/transport.js', () => ({ postEvents: (c: unknown, b: unknown) => post(c, b), TransportError, getPolicy: vi.fn(), enroll: vi.fn(), getBlocklist: vi.fn() }));

const creds = { deviceId: '6f1d2b7e-8c1a-4b9e-9d2f-1a2b3c4d5e6f', deviceSecret: 's'.repeat(32), apiBaseUrl: 'https://api.example.test', tenantId: '6f1d2b7e-8c1a-4b9e-9d2f-1a2b3c4d5e6f' };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ev = (n: number, extra: Partial<Event> = {}): Event => ({ id: uuid(n), type: 'dlp', ts: new Date(Date.UTC(2026, 11, 10, 9, 0, n % 60, n % 1000)).toISOString(), domain: 'chatgpt.com', action: 'block', channel: 'paste', counts: { card: 1 }, ...extra });
const OPTIONS = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/pages/options.html`, tab: { id: 9 }, frameId: 0 };
const AI = { id: EXT_ID, url: 'https://chatgpt.com/c/1', tab: { id: 3 }, frameId: 0 };

let queue: typeof import('../src/background/queue.js');
beforeAll(async () => {
  queue = await import('../src/background/queue.js');
});
beforeEach(() => {
  post.mockReset();
  post.mockResolvedValue(undefined);
  delete fake.store.queue;
  delete fake.store.sentLog;
  delete fake.store.flushState;
});

describe('the sent log', () => {
  it('keeps an event as it was sent, without its id and with the inventory as a count', () => {
    const item = queue.toSentItem(ev(1, { type: 'extension_inventory', extensions: [{ id: 'a'.repeat(32), name: 'X', version: '1', installType: 'normal', permissions: [] }] }));
    expect(item).not.toHaveProperty('id');
    expect(item).not.toHaveProperty('extensions');
    expect(item.extensionCount).toBe(1);
    expect(SentItem.safeParse(item).success).toBe(true);
    expect(queue.toSentItem(ev(2))).not.toHaveProperty('extensionCount');
  });

  it('keeps only the newest entries', () => {
    const log = queue.rememberSent([], Array.from({ length: SENT_LOG_MAX + 30 }, (_v, i) => ev(i)));
    expect(log).toHaveLength(SENT_LOG_MAX);
    expect(log[0]?.ts).toBe(ev(30).ts);
  });

  it('a delivered batch is logged; a failed or refused one is not', async () => {
    fake.store.queue = [ev(1), ev(2)];
    expect(await queue.flush(async () => creds)).toBe(2);
    expect(fake.store.sentLog).toHaveLength(2);

    fake.store.queue = [ev(3)];
    post.mockRejectedValueOnce(new Error('offline'));
    expect(await queue.flush(async () => creds, () => Date.now() + 10 * 60 * 60_000)).toBe(0);
    expect(fake.store.sentLog).toHaveLength(2);

    delete fake.store.flushState;
    post.mockRejectedValueOnce(new TransportError(400));
    expect(await queue.flush(async () => creds)).toBe(1); // poison batch: dropped, never delivered
    expect(fake.store.sentLog).toHaveLength(2);
  });
});

describe('getActivity', () => {
  beforeAll(async () => {
    await import('../src/background/index.js');
  });
  it('answers only the extension’s own pages, and has nothing to show in personal mode', async () => {
    fake.store.sentLog = [queue.toSentItem(ev(1))];
    expect(await callMessageListener(fake, { kind: 'getActivity' }, AI)).toBeUndefined();
    expect(await callMessageListener(fake, { kind: 'getActivity' }, OPTIONS)).toEqual({ managed: false, queued: [], sent: [] });
  });
});

describe('the table on the options page', () => {
  const t = (k: string, subs: string[] = []) => [k, ...subs].join('|');
  it('lists waiting events first, then sent ones, newest first, with every field that was sent', () => {
    const rows = activityRows(
      {
        queued: [queue.toSentItem(ev(5, { action: 'warn_override', overrideReason: 'müşteri onayı', fileMeta: { ext: 'xlsx', sizeKb: 12 } }))],
        sent: [queue.toSentItem(ev(1)), queue.toSentItem(ev(3, { type: 'error', errorCode: 'pw_rate_limited', action: undefined, counts: undefined, domain: undefined }))],
      },
      t,
      (ts) => ts.slice(11, 19),
    );
    expect(rows.map((r) => r.pending)).toEqual([true, false, false]);
    expect(rows[0]).toMatchObject({ time: '09:00:05 (act_pending)', type: 'act_type_dlp', where: 'chatgpt.com', action: 'act_action_warn_override' });
    expect(rows[0]?.detail).toContain('act_file|xlsx|12');
    expect(rows[0]?.detail).toContain('act_reason|müşteri onayı');
    expect(rows[1]).toMatchObject({ time: '09:00:03', type: 'act_type_error', where: '', action: '', detail: 'act_error|pw_rate_limited' });
    expect(rows[2]?.time).toBe('09:00:01');
  });

  it('names the inventory and the drill without listing more than was sent', () => {
    const rows = activityRows({ queued: [], sent: [{ type: 'extension_inventory', ts: ev(1).ts, extensionCount: 7 }, { type: 'drill', ts: ev(2).ts, drill: { campaign: uuid(9), scenario: 'login', outcome: 'failed' } }] }, t, (ts) => ts);
    expect(rows.map((r) => r.detail)).toEqual(['login: failed', 'act_extensions|7']);
  });
});
