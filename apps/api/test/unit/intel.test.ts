// ADR-0029: national malicious-address list. Host name validation, never-block rules, feed page
// parsing, paging and caps, the HTTPS client against a local server, the refresh loop and the
// blocklist a device receives. No test here talks to the real feed.
import { randomUUID } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { DEFAULT_POLICY } from '@sbg/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { IntelEnvError, loadIntelConfig } from '../../src/cli/intel.js';
import type { IntelDomain, IntelStatus, IntelStore } from '../../src/db/intel-store.js';
import { BlocklistService, VERSION_TTL_MS, idpDomainsOf } from '../../src/intel/blocklist.js';
import {
  FEED_HOST,
  FEED_MAX_DOMAINS,
  FEED_MAX_PAGES,
  FEED_PAGE_SIZE,
  FEED_USER_AGENT,
  collectFeed,
  createFeedClient,
  feedDateMs,
  feedQuery,
  parseFeedPage,
  windowStartMs,
  type FeedRequestFn,
  type FetchPage,
  type PageResult,
} from '../../src/intel/feed.js';
import { NEVER_BLOCK, feedHostname, hostOfUrl, isProtected } from '../../src/intel/hostname.js';
import { INTEL_BACKOFF_MAX_MS, INTEL_INTERVAL_MS, intelBackoffMs, refreshNationalList, startIntelLoop } from '../../src/intel/worker.js';
import { FakeStore } from '../helpers/fake-store.js';

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const entry = (url: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 1,
  url,
  type: 'domain',
  desc: 'PH',
  source: 'IH',
  date: '2026-12-09 22:47:06.021911',
  criticality_level: 4,
  connectiontype: 'PH',
  ...over,
});
const pageBody = (models: unknown[], page = 0, pageCount = 1): string => JSON.stringify({ totalCount: models.length, count: models.length, page, pageCount, models });
const parseOpts = { notBeforeMs: windowStartMs(NOW, 180), nowMs: NOW };

describe('feedHostname', () => {
  it.each(['amberterrace.gifts', 'a.b.example.com', 'xn--mnchen-3ya.de', 'my-site.com.tr', '1domain.example'])('accepts %s', (d) => {
    expect(feedHostname(d)).toBe(d);
  });

  it('lower-cases', () => {
    expect(feedHostname('Evil.Example.COM')).toBe('evil.example.com');
  });

  it.each([
    '',
    'localhost',
    'com',
    '192.0.2.10',
    '192.0.2.10:8080',
    '2001:db8::1',
    '[2001:db8::1]',
    'http://evil.example',
    'https://evil.example/login',
    'evil.example/path',
    'evil.example:8443',
    'evil.example?x=1',
    'user@evil.example',
    '*.evil.example',
    'evil.example.',
    '.evil.example',
    'evil..example',
    'evil_site.example',
    '-evil.example',
    'evil-.example',
    'münchen.de',
    'evil.example ',
    ' evil.example',
    'evil.exa mple',
    'evil.example\n',
    'evil.c',
    'a.123',
    `${'a'.repeat(64)}.example`,
    `${'a.'.repeat(130)}example`,
  ])('rejects %j', (d) => {
    expect(feedHostname(d)).toBeNull();
  });

  it('accepts 253 characters and rejects 254', () => {
    const label = 'a'.repeat(61);
    const ok = `${[label, label, label, label].join('.')}.abcde`;
    expect(ok).toHaveLength(253);
    expect(feedHostname(ok)).toBe(ok);
    expect(feedHostname(`a${ok}`)).toBeNull();
  });
});

describe('isProtected', () => {
  it.each(['gov.tr', 'turkiye.gov.tr', 'giris.turkiye.gov.tr', 'google.com', 'accounts.google.com', 'login.microsoftonline.com', 'live.com', 'github.com', 'raw.githubusercontent.com', 'apple.com'])(
    'never blocks %s',
    (d) => {
      expect(isProtected(d)).toBe(true);
    },
  );

  it('refuses a bare shared registry suffix but not a name below it', () => {
    expect(isProtected('com.tr')).toBe(true);
    expect(isProtected('co.uk')).toBe(true);
    expect(isProtected('evil.com.tr')).toBe(false);
  });

  it('refuses a bare hosting platform but not a site on it', () => {
    for (const d of ['github.io', 'web.app', 'blogspot.com', 'pages.dev']) expect(isProtected(d)).toBe(true);
    expect(isProtected('evil-login.web.app')).toBe(false);
  });

  it('look-alikes of protected names are still blocked', () => {
    for (const d of ['google.com.evil.example', 'turkiye-gov.tr.evil.example', 'notgoogle.com', 'gov.tr.example', 'e-devlet-gov.tr-giris.example']) expect(isProtected(d)).toBe(false);
  });

  it('protects extra hosts, their subdomains and their parents', () => {
    const hosts = ['Guard.Corp.Example'];
    expect(isProtected('guard.corp.example', { hosts })).toBe(true);
    expect(isProtected('corp.example', { hosts })).toBe(true); // would cover the server
    expect(isProtected('api.guard.corp.example', { hosts })).toBe(true);
    expect(isProtected('other.example', { hosts })).toBe(false);
    expect(isProtected('guard.corp.example')).toBe(false);
  });

  it('the never-block list is made of valid, lower-case names', () => {
    for (const d of NEVER_BLOCK) expect(feedHostname(d)).toBe(d);
  });

  it('hostOfUrl', () => {
    expect(hostOfUrl('https://Guard.Example.com:8443/x')).toBe('guard.example.com');
    expect(hostOfUrl('not a url')).toBeNull();
    expect(hostOfUrl('')).toBeNull();
    expect(hostOfUrl(undefined)).toBeNull();
  });
});

describe('parseFeedPage', () => {
  it('keeps valid domain entries with their date', () => {
    const p = parseFeedPage(pageBody([entry('amberterrace.gifts'), entry('Second.Example', { date: '2026-12-01 00:00:00' })], 0, 3), parseOpts);
    expect(p).toEqual({
      page: 0,
      pageCount: 3,
      received: 2,
      domains: [
        { domain: 'amberterrace.gifts', listedAt: '2026-12-09T19:47:06.000Z' },
        { domain: 'second.example', listedAt: '2026-11-30T21:00:00.000Z' },
      ],
    });
  });

  it('drops everything that is not a plain, unprotected, in-window domain entry', () => {
    const models = [
      entry('192.0.2.7'),
      entry('192.0.2.7', { type: 'ip' }),
      entry('good.example', { type: 'url' }),
      entry('http://evil.example/a'),
      entry('evil.example/a'),
      entry('turkiye.gov.tr'),
      entry('accounts.google.com'),
      entry('guard.corp.example'),
      entry('old.example', { date: '2020-01-01 00:00:00' }),
      entry('nodate.example', { date: 'yesterday' }),
      entry('baddate.example', { date: '2026-13-45 99:99:99' }),
      entry('x'.repeat(3000)),
      { url: 42, type: 'domain', date: '2026-12-09 22:47:06' },
      { type: 'domain' },
      null,
      'junk',
      [],
      entry('kept.example'),
    ];
    const p = parseFeedPage(pageBody(models), { ...parseOpts, hosts: ['guard.corp.example'] });
    expect(p?.received).toBe(models.length);
    expect(p?.domains.map((d) => d.domain)).toEqual(['kept.example']);
  });

  it('clamps a future date to now', () => {
    const p = parseFeedPage(pageBody([entry('future.example', { date: '2031-01-01 00:00:00' })]), parseOpts);
    expect(p?.domains).toEqual([{ domain: 'future.example', listedAt: new Date(NOW).toISOString() }]);
  });

  it.each([
    'not json',
    '',
    'null',
    '[]',
    '{"models":"x","page":0,"pageCount":1}',
    '{"models":[],"page":-1,"pageCount":1}',
    '{"models":[],"page":0}',
    '<html>maintenance</html>',
    JSON.stringify({ page: 0, pageCount: 1, models: Array.from({ length: 10_001 }, () => 1) }),
  ])('returns null for a body that is not the documented shape (%#)', (body) => {
    expect(parseFeedPage(body, parseOpts)).toBeNull();
  });

  it('feedDateMs', () => {
    expect(feedDateMs('2026-12-09 22:47:06.021911')).toBe(Date.parse('2026-12-09T22:47:06+03:00'));
    expect(feedDateMs('2026-12-09')).toBeNull();
    expect(feedDateMs('')).toBeNull();
  });
});

describe('feedQuery', () => {
  it('carries only constants, the page number and a calendar date', () => {
    const q = new URLSearchParams(feedQuery(3, windowStartMs(NOW, 180)));
    expect(Object.fromEntries(q)).toEqual({ type: 'domain', 'per-page': String(FEED_PAGE_SIZE), page: '3', date_gte: '2026-06-13' });
  });
});

/** A fake feed: `pages[i]` is the body (or failure) of page i; records the queries it was asked. */
function fakeFeed(pages: (string | PageResult)[]): { fetchPage: FetchPage; queries: string[] } {
  const queries: string[] = [];
  return {
    queries,
    fetchPage: async (query) => {
      queries.push(query);
      const page = pages[Number(new URLSearchParams(query).get('page'))];
      if (page === undefined) return { ok: false, code: 'http_status' };
      return typeof page === 'string' ? { ok: true, body: page } : page;
    },
  };
}
const noPause = async (): Promise<void> => undefined;

describe('collectFeed', () => {
  it('pages until pageCount is reached, de-duplicates and returns newest first', async () => {
    const feed = fakeFeed([
      pageBody([entry('c.example', { date: '2026-12-09 10:00:00' }), entry('b.example', { date: '2026-12-08 10:00:00' })], 0, 2),
      pageBody([entry('b.example', { date: '2026-12-07 10:00:00' }), entry('a.example', { date: '2026-12-06 10:00:00' })], 1, 2),
    ]);
    const pauses: number[] = [];
    const res = await collectFeed({ fetchPage: feed.fetchPage, nowMs: NOW, windowDays: 180, pause: async (ms) => void pauses.push(ms) });
    expect(res).toEqual({
      ok: true,
      pages: 2,
      domains: [
        { domain: 'c.example', listedAt: '2026-12-09T07:00:00.000Z' },
        { domain: 'b.example', listedAt: '2026-12-08T07:00:00.000Z' },
        { domain: 'a.example', listedAt: '2026-12-06T07:00:00.000Z' },
      ],
    });
    expect(feed.queries).toHaveLength(2);
    expect(pauses).toHaveLength(1);
    for (const q of feed.queries) expect(new URLSearchParams(q).get('date_gte')).toBe('2026-06-13');
  });

  it('stops on an empty page even when pageCount claims more', async () => {
    const feed = fakeFeed([pageBody([entry('a.example')], 0, 99), pageBody([], 1, 99), pageBody([entry('never.example')], 2, 99)]);
    const res = await collectFeed({ fetchPage: feed.fetchPage, nowMs: NOW, windowDays: 30, pause: noPause });
    expect(res.ok && res.domains.map((d) => d.domain)).toEqual(['a.example']);
    expect(feed.queries).toHaveLength(2);
  });

  it('stops at the page cap', async () => {
    const pages = Array.from({ length: 50 }, (_, i) => pageBody([entry(`d${i}.example`)], i, 1000));
    const feed = fakeFeed(pages);
    const res = await collectFeed({ fetchPage: feed.fetchPage, nowMs: NOW, windowDays: 30, pause: noPause });
    expect(feed.queries).toHaveLength(FEED_MAX_PAGES);
    expect(res.ok && res.domains).toHaveLength(FEED_MAX_PAGES);
  });

  it('stops at the domain cap and keeps the newest', async () => {
    const mk = (from: number): unknown[] => Array.from({ length: 3 }, (_, i) => entry(`n${from + i}.example`, { date: `2026-12-09 10:00:${String(59 - from - i).padStart(2, '0')}` }));
    const feed = fakeFeed([pageBody(mk(0), 0, 3), pageBody(mk(3), 1, 3), pageBody(mk(6), 2, 3)]);
    const res = await collectFeed({ fetchPage: feed.fetchPage, nowMs: NOW, windowDays: 30, pause: noPause, maxDomains: 4 });
    expect(feed.queries).toHaveLength(2);
    expect(res.ok && res.domains.map((d) => d.domain)).toEqual(['n0.example', 'n1.example', 'n2.example', 'n3.example']);
  });

  it('the default domain cap leaves room under the contract maximum', () => {
    expect(FEED_MAX_DOMAINS).toBeLessThan(50_000);
    expect(FEED_MAX_PAGES * FEED_PAGE_SIZE).toBeGreaterThanOrEqual(FEED_MAX_DOMAINS);
  });

  it('fails as a whole when a later page fails or is malformed', async () => {
    const failing = fakeFeed([pageBody([entry('a.example')], 0, 3), { ok: false, code: 'timeout' }]);
    expect(await collectFeed({ fetchPage: failing.fetchPage, nowMs: NOW, windowDays: 30, pause: noPause })).toEqual({ ok: false, code: 'timeout', pages: 1 });
    const broken = fakeFeed([pageBody([entry('a.example')], 0, 3), '<html>']);
    expect(await collectFeed({ fetchPage: broken.fetchPage, nowMs: NOW, windowDays: 30, pause: noPause })).toEqual({ ok: false, code: 'invalid_response', pages: 1 });
  });

  it('treats a feed without any usable entry as a failure', async () => {
    const feed = fakeFeed([pageBody([entry('192.0.2.1'), entry('turkiye.gov.tr')], 0, 1)]);
    expect(await collectFeed({ fetchPage: feed.fetchPage, nowMs: NOW, windowDays: 30, pause: noPause })).toEqual({ ok: false, code: 'empty_feed', pages: 1 });
  });
});

describe('createFeedClient (local server)', () => {
  let server: http.Server | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server === undefined ? resolve() : server.close(() => resolve())));
    server = undefined;
  });

  async function client(handler: (req: IncomingMessage, res: ServerResponse) => void, over: { maxBytes?: number; timeoutMs?: number } = {}): Promise<FetchPage> {
    const srv = http.createServer(handler);
    server = srv;
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = (srv.address() as AddressInfo).port;
    // Plain HTTP stands in for TLS; the TLS options are asserted separately below.
    const request: FeedRequestFn = (o, cb) => http.request({ method: o.method, host: '127.0.0.1', port: o.port, path: o.path, headers: o.headers, agent: false }, cb);
    return createFeedClient({ request, port, allowPrivate: true, resolver: async () => [{ address: '127.0.0.1', family: 4 }], ...over });
  }

  it('sends one GET with a generic user agent and returns the body', async () => {
    const seen: { method?: string; url?: string; ua?: string; extra: string[] }[] = [];
    const fetchPage = await client((req, res) => {
      seen.push({
        ...(req.method !== undefined ? { method: req.method } : {}),
        ...(req.url !== undefined ? { url: req.url } : {}),
        ...(req.headers['user-agent'] !== undefined ? { ua: req.headers['user-agent'] } : {}),
        extra: Object.keys(req.headers).filter((h) => !['host', 'accept', 'user-agent', 'connection'].includes(h)),
      });
      res.setHeader('content-type', 'application/json');
      res.end(pageBody([entry('a.example')]));
    });
    const res = await fetchPage(feedQuery(0, windowStartMs(NOW, 180)));
    expect(res.ok && parseFeedPage(res.body, parseOpts)?.domains.map((d) => d.domain)).toEqual(['a.example']);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.method).toBe('GET');
    expect(seen[0]?.url).toBe(`/api/address/index?type=domain&per-page=${FEED_PAGE_SIZE}&page=0&date_gte=2026-06-13`);
    expect(seen[0]?.ua).toBe(FEED_USER_AGENT);
    expect(FEED_USER_AGENT).not.toMatch(/[@/:]/);
    expect(seen[0]?.extra).toEqual([]);
  });

  it('never follows a redirect', async () => {
    let hits = 0;
    const fetchPage = await client((_req, res) => {
      hits += 1;
      res.writeHead(302, { location: '/api/address/index?page=0' }).end();
    });
    expect(await fetchPage('page=0')).toEqual({ ok: false, code: 'http_redirect' });
    expect(hits).toBe(1);
  });

  it.each([401, 404, 429, 500, 204])('status %i is a failure', async (status) => {
    const fetchPage = await client((_req, res) => void res.writeHead(status).end());
    expect(await fetchPage('page=0')).toEqual({ ok: false, code: 'http_status' });
  });

  it('stops reading past the size limit', async () => {
    const fetchPage = await client((_req, res) => void res.end('x'.repeat(5000)), { maxBytes: 1000 });
    expect(await fetchPage('page=0')).toEqual({ ok: false, code: 'too_large' });
  });

  it('times out', async () => {
    const open: ServerResponse[] = [];
    const fetchPage = await client((_req, res) => void open.push(res), { timeoutMs: 50 });
    expect(await fetchPage('page=0')).toEqual({ ok: false, code: 'timeout' });
    for (const res of open) res.destroy();
  });

  it('reports a refused connection as connect_failed', async () => {
    const fetchPage = await client((_req, res) => void res.end('{}'));
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
    expect(await fetchPage('page=0')).toEqual({ ok: false, code: 'connect_failed' });
  });

  it('asks for TLS to the fixed host with verification on, pinned to the resolved address', async () => {
    const options: Parameters<FeedRequestFn>[0][] = [];
    const request: FeedRequestFn = (o) => {
      options.push(o);
      const req = http.request({ host: '127.0.0.1', port: 9, agent: false });
      queueMicrotask(() => req.destroy(Object.assign(new Error('x'), { code: 'CERT_HAS_EXPIRED' })));
      return req;
    };
    const fetchPage = createFeedClient({ request, resolver: async () => [{ address: '203.0.114.10', family: 4 }] });
    expect(await fetchPage('page=0')).toEqual({ ok: false, code: 'tls_failed' });
    expect(options[0]).toMatchObject({ host: FEED_HOST, servername: FEED_HOST, port: 443, method: 'GET', rejectUnauthorized: true, minVersion: 'TLSv1.2', agent: false });
    expect(FEED_HOST).toBe('siberguvenlik.gov.tr');
    const lookup = options[0]?.lookup;
    const pinned = await new Promise<string>((resolve) => lookup?.('anything.example', {}, (_e, address) => resolve(String(address))));
    expect(pinned).toBe('203.0.114.10');
  });

  it('refuses when the name resolves to a private address or does not resolve', async () => {
    let called = 0;
    const request: FeedRequestFn = () => {
      called += 1;
      throw new Error('must not connect');
    };
    expect(await createFeedClient({ request, resolver: async () => [{ address: '10.0.0.5', family: 4 }] })('page=0')).toEqual({ ok: false, code: 'address_blocked' });
    expect(await createFeedClient({ request, resolver: async () => [] })('page=0')).toEqual({ ok: false, code: 'dns_failed' });
    expect(called).toBe(0);
  });
});

class MemoryIntelStore implements IntelStore {
  list: IntelDomain[] = [{ domain: 'previous.example', listedAt: '2026-12-01T00:00:00.000Z' }];
  fail = false;
  async replaceTrNational(domains: readonly IntelDomain[]): Promise<number> {
    if (this.fail) throw Object.assign(new Error('secret detail'), { code: '57014' });
    this.list = [...domains];
    return domains.length;
  }
  async status(): Promise<IntelStatus> {
    return { domains: this.list.length, refreshedAt: null };
  }
}

describe('refreshNationalList', () => {
  const deps = (store: IntelStore, fetchPage: FetchPage, log: string[]) => ({
    store,
    fetchPage,
    windowDays: 180,
    protectedHosts: ['guard.corp.example'],
    now: () => NOW,
    pause: noPause,
    log: (l: string) => void log.push(l),
  });

  it('replaces the list on success and logs counts only', async () => {
    const store = new MemoryIntelStore();
    const log: string[] = [];
    const out = await refreshNationalList(deps(store, fakeFeed([pageBody([entry('new.example'), entry('corp.example')])]).fetchPage, log));
    expect(out).toEqual({ ok: true, domains: 1, pages: 1 });
    expect(store.list.map((d) => d.domain)).toEqual(['new.example']);
    expect(log).toEqual(['intel tr-national ok domains=1 pages=1']);
  });

  it.each<[string, (string | PageResult)[]]>([
    ['unreachable', [{ ok: false, code: 'connect_failed' }]],
    ['half way', [pageBody([entry('new.example')], 0, 2), { ok: false, code: 'http_status' }]],
    ['malformed', ['{"oops":true}']],
    ['empty', [pageBody([])]],
  ])('keeps the previous list when the fetch fails (%s)', async (_name, pages) => {
    const store = new MemoryIntelStore();
    const log: string[] = [];
    const out = await refreshNationalList(deps(store, fakeFeed(pages).fetchPage, log));
    expect(out.ok).toBe(false);
    expect(store.list.map((d) => d.domain)).toEqual(['previous.example']);
    expect(log.join('\n')).not.toMatch(/example|oops/);
  });

  it('a throwing fetcher or a failing database is a failure, not a crash, and no message is logged', async () => {
    const store = new MemoryIntelStore();
    const log: string[] = [];
    const thrown = await refreshNationalList(deps(store, async () => Promise.reject(new Error('boom')), log));
    expect(thrown).toEqual({ ok: false, code: 'connect_failed' });
    store.fail = true;
    const db = await refreshNationalList(deps(store, fakeFeed([pageBody([entry('new.example')])]).fetchPage, log));
    expect(db).toEqual({ ok: false, code: 'db_failed' });
    expect(log.at(-1)).toBe('intel tr-national failed code=db_failed sqlstate=57014');
    expect(log.join('\n')).not.toMatch(/secret|boom/);
  });
});

describe('startIntelLoop', () => {
  it('runs at start, then daily; backs off after failures and recovers', async () => {
    const store = new MemoryIntelStore();
    const results: PageResult[] = [
      { ok: false, code: 'timeout' },
      { ok: false, code: 'timeout' },
      { ok: true, body: pageBody([entry('new.example')]) },
    ];
    const delays: number[] = [];
    const queue: (() => void)[] = [];
    let settle: (() => void) | undefined;
    startIntelLoop({
      store,
      fetchPage: async () => results.shift() ?? { ok: false, code: 'timeout' },
      windowDays: 180,
      protectedHosts: [],
      now: () => NOW,
      pause: noPause,
      log: () => undefined,
      schedule: (fn, ms) => {
        delays.push(ms);
        queue.push(fn);
        settle?.();
      },
    });
    const runNext = async (): Promise<void> => {
      const done = new Promise<void>((resolve) => (settle = resolve));
      queue.shift()?.();
      await done;
    };
    expect(delays).toEqual([0]);
    await runNext();
    await runNext();
    await runNext();
    expect(delays).toEqual([0, intelBackoffMs(1), intelBackoffMs(2), INTEL_INTERVAL_MS]);
    expect(store.list.map((d) => d.domain)).toEqual(['new.example']);
  });

  it('back-off grows and is capped', () => {
    expect(intelBackoffMs(0)).toBe(intelBackoffMs(1));
    expect(intelBackoffMs(2)).toBe(2 * intelBackoffMs(1));
    expect(intelBackoffMs(50)).toBe(INTEL_BACKOFF_MAX_MS);
    expect(INTEL_INTERVAL_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe('loadIntelConfig', () => {
  it('is off by default and then needs nothing else', () => {
    expect(loadIntelConfig({})).toEqual({ enabled: false });
    expect(loadIntelConfig({ SBG_INTEL_TR_NATIONAL: '' })).toEqual({ enabled: false });
    expect(loadIntelConfig({ SBG_INTEL_TR_NATIONAL: 'false', SBG_INTEL_TR_WINDOW_DAYS: 'junk' })).toEqual({ enabled: false });
  });

  it('on: database url required, window bounded, own host protected', () => {
    expect(loadIntelConfig({ SBG_INTEL_TR_NATIONAL: 'true', DATABASE_URL: 'postgres://x', SBG_INTEL_TR_WINDOW_DAYS: '', SBG_PUBLIC_URL: 'https://Guard.Example.com' })).toEqual({
      enabled: true,
      databaseUrl: 'postgres://x',
      windowDays: 180,
      protectedHosts: ['guard.example.com'],
    });
    expect(loadIntelConfig({ SBG_INTEL_TR_NATIONAL: 'true', DATABASE_URL: 'postgres://x', SBG_INTEL_TR_WINDOW_DAYS: '30' })).toMatchObject({ windowDays: 30, protectedHosts: [] });
    expect(() => loadIntelConfig({ SBG_INTEL_TR_NATIONAL: 'true' })).toThrow(new IntelEnvError('DATABASE_URL'));
    for (const bad of ['0', '366', '1.5', 'abc']) {
      expect(() => loadIntelConfig({ SBG_INTEL_TR_NATIONAL: 'true', DATABASE_URL: 'postgres://x', SBG_INTEL_TR_WINDOW_DAYS: bad })).toThrow(new IntelEnvError('SBG_INTEL_TR_WINDOW_DAYS'));
    }
    expect(() => loadIntelConfig({ SBG_INTEL_TR_NATIONAL: 'yes' })).toThrow(new IntelEnvError('SBG_INTEL_TR_NATIONAL'));
  });

  it('an error names the variable, never a value', () => {
    expect(() => loadIntelConfig({ SBG_INTEL_TR_NATIONAL: 'true', DATABASE_URL: 'postgres://user:pw@h/db', SBG_PUBLIC_URL: 'not-a-url' })).toThrow('invalid environment: SBG_PUBLIC_URL');
  });
});

describe('BlocklistService', () => {
  const TENANT = randomUUID();
  const IDP = DEFAULT_POLICY.password.idpDomains;

  it('tenant entries always come first and are never cut; global entries fill the rest', async () => {
    const store = new FakeStore();
    store.blocklists.set(TENANT, ['zz-own.example', 'aa-own.example', 'mm-own.example']);
    store.globalBlocklist = ['newest.example', 'newer.example', 'aa-own.example', 'older.example', 'oldest.example'];
    const svc = new BlocklistService({ store, limit: 5 });
    const list = await svc.get(TENANT, IDP);
    expect(list.domains).toEqual(['aa-own.example', 'mm-own.example', 'newer.example', 'newest.example', 'zz-own.example']);
    const tiny = await new BlocklistService({ store, limit: 3 }).get(TENANT, IDP);
    expect(tiny.domains).toEqual(['aa-own.example', 'mm-own.example', 'zz-own.example']);
  });

  it("leaves out global entries that would block a protected host, but not the tenant's own", async () => {
    const store = new FakeStore();
    store.blocklists.set(TENANT, ['github.com']);
    store.globalBlocklist = ['evil.example', 'accounts.google.com', 'corp.example', 'sso.partner.example', 'e-okul.gov.tr'];
    const svc = new BlocklistService({ store, ownHosts: ['guard.corp.example'] });
    expect((await svc.get(TENANT, ['sso.partner.example'])).domains).toEqual(['evil.example', 'github.com']);
  });

  it('the version is stable for the same content and changes with it', async () => {
    const store = new FakeStore();
    store.globalBlocklist = ['b.example', 'a.example'];
    const svc = new BlocklistService({ store });
    const v1 = (await svc.get(TENANT, IDP)).version;
    store.globalBlocklist = ['a.example', 'b.example'];
    expect((await svc.get(TENANT, IDP)).version).toBe(v1);
    store.globalBlocklist = ['a.example'];
    expect((await svc.get(TENANT, IDP)).version).not.toBe(v1);
  });

  it('caches the version briefly per tenant', async () => {
    const store = new FakeStore();
    let now = 1_000_000;
    const svc = new BlocklistService({ store, now: () => now });
    const other = randomUUID();
    store.blocklists.set(other, ['other.example']);
    const v = await svc.version(TENANT, IDP);
    expect(await svc.version(TENANT, IDP)).toBe(v);
    expect(store.blocklistReads).toBe(1);
    expect(await svc.version(other, IDP)).not.toBe(v);
    expect(store.blocklistReads).toBe(2);
    now += VERSION_TTL_MS;
    store.globalBlocklist = ['fresh.example'];
    expect(await svc.version(TENANT, IDP)).not.toBe(v);
    expect(store.blocklistReads).toBe(3);
  });

  it('idpDomainsOf falls back to the defaults for a missing or invalid policy', () => {
    expect(idpDomainsOf(null)).toEqual(IDP);
    expect(idpDomainsOf({ junk: true })).toEqual(IDP);
    expect(idpDomainsOf({ ...DEFAULT_POLICY, password: { ...DEFAULT_POLICY.password, idpDomains: ['sso.corp.example'] } })).toEqual(['sso.corp.example']);
  });
});
