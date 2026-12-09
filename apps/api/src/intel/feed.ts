// National malicious-address feed client (ADR-0029): T.C. Siber Güvenlik Başkanlığı (formerly
// USOM). The only request ever made is
//   GET https://siberguvenlik.gov.tr/api/address/index?type=domain&per-page=..&page=..&date_gte=YYYY-MM-DD
// Host, path and parameter names are constants; nothing about tenants, devices or this server is
// sent. Responses are parsed with Zod, entries that are not plain DNS names are dropped, bodies
// are never logged. Failures are reduced to stable codes.
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';
import https from 'node:https';
import type { ConnectionOptions } from 'node:tls';
import { z } from 'zod';
import { pinnedLookup, resolveTarget, systemResolver, type Resolver } from '../siem/address.js';
import { feedHostname, isProtected, type Protection } from './hostname.js';

export const FEED_HOST = 'siberguvenlik.gov.tr';
export const FEED_PATH = '/api/address/index';
export const FEED_PAGE_SIZE = 5000;
/** Hard stop for one refresh, whatever pageCount the feed reports. */
export const FEED_MAX_PAGES = 12;
/** Newest entries kept per refresh; leaves room for tenant entries under the 50,000 contract cap. */
export const FEED_MAX_DOMAINS = 45_000;
export const FEED_MAX_PAGE_BYTES = 8 * 1024 * 1024;
export const FEED_TIMEOUT_MS = 30_000;
export const FEED_PAGE_PAUSE_MS = 1000;
export const FEED_USER_AGENT = 'Scanfend-Browser-Guard';
export const WINDOW_DAYS_DEFAULT = 180;
export const WINDOW_DAYS_MAX = 365;
const DAY_MS = 24 * 60 * 60 * 1000;

export type FeedErrorCode =
  | 'dns_failed'
  | 'address_blocked'
  | 'connect_failed'
  | 'tls_failed'
  | 'timeout'
  | 'http_redirect'
  | 'http_status'
  | 'too_large'
  | 'invalid_response'
  | 'empty_feed';

export type PageResult = { ok: true; body: string } | { ok: false; code: FeedErrorCode };
/** Fetches one page; `query` is the already encoded query string. */
export type FetchPage = (query: string) => Promise<PageResult>;

const FeedEntry = z.object({
  url: z.string().max(2048),
  type: z.string().max(32),
  date: z.string().max(64),
});

const FeedPage = z.object({
  page: z.number().int().min(0),
  pageCount: z.number().int().min(0),
  models: z.array(z.unknown()).max(10_000),
});

export interface FeedDomain {
  domain: string;
  /** ISO 8601 instant of the feed's `date`. */
  listedAt: string;
}

export interface ParsedPage {
  page: number;
  pageCount: number;
  /** Raw entry count, before validation (0 ends paging). */
  received: number;
  domains: FeedDomain[];
}

const FEED_DATE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})/;

/**
 * The feed's "YYYY-MM-DD hh:mm:ss[.ffffff]" as epoch ms. The feed states no zone; Turkey time
 * (UTC+3, no DST) is assumed. Only the order and the window depend on it. null when malformed.
 */
export function feedDateMs(value: string): number | null {
  const m = FEED_DATE.exec(value);
  if (m === null) return null;
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}+03:00`);
  return Number.isNaN(ms) ? null : ms;
}

export interface ParseOptions extends Protection {
  /** Entries listed before this instant are dropped. */
  notBeforeMs: number;
  nowMs: number;
}

/** Parses one response body. null when it is not the documented shape. Never throws. */
export function parseFeedPage(body: string, opts: ParseOptions): ParsedPage | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const page = FeedPage.safeParse(json);
  if (!page.success) return null;
  const domains: FeedDomain[] = [];
  for (const raw of page.data.models) {
    const entry = FeedEntry.safeParse(raw);
    if (!entry.success || entry.data.type !== 'domain') continue;
    const domain = feedHostname(entry.data.url);
    if (domain === null || isProtected(domain, opts)) continue;
    const listed = feedDateMs(entry.data.date);
    if (listed === null || listed < opts.notBeforeMs) continue;
    // A date in the future would keep an entry at the top of the list for ever.
    domains.push({ domain, listedAt: new Date(Math.min(listed, opts.nowMs)).toISOString() });
  }
  return { page: page.data.page, pageCount: page.data.pageCount, received: page.data.models.length, domains };
}

export function windowStartMs(nowMs: number, windowDays: number): number {
  return nowMs - windowDays * DAY_MS;
}

/** Query string of one page request. Only constants, a page number and a calendar date. */
export function feedQuery(page: number, notBeforeMs: number): string {
  const q = new URLSearchParams({ type: 'domain', 'per-page': String(FEED_PAGE_SIZE), page: String(page), date_gte: new Date(notBeforeMs).toISOString().slice(0, 10) });
  return q.toString();
}

export interface CollectOptions extends Protection {
  fetchPage: FetchPage;
  nowMs: number;
  windowDays: number;
  /** Pause between pages (politeness towards the source). */
  pause: (ms: number) => Promise<void>;
  maxDomains?: number;
  maxPages?: number;
}

export type CollectResult = { ok: true; domains: FeedDomain[]; pages: number } | { ok: false; code: FeedErrorCode; pages: number };

/**
 * Pages through the window, newest first, until the feed is exhausted or a cap is reached.
 * All or nothing: any failed or malformed page fails the whole refresh, so a partial list is
 * never handed on. The result is de-duplicated, newest first, at most `maxDomains` long.
 */
export async function collectFeed(opts: CollectOptions): Promise<CollectResult> {
  const maxDomains = opts.maxDomains ?? FEED_MAX_DOMAINS;
  const maxPages = opts.maxPages ?? FEED_MAX_PAGES;
  const notBeforeMs = windowStartMs(opts.nowMs, opts.windowDays);
  const newest = new Map<string, string>();
  let pages = 0;
  for (let page = 0; page < maxPages; page++) {
    if (page > 0) await opts.pause(FEED_PAGE_PAUSE_MS);
    const res = await opts.fetchPage(feedQuery(page, notBeforeMs));
    if (!res.ok) return { ok: false, code: res.code, pages };
    const parsed = parseFeedPage(res.body, { notBeforeMs, nowMs: opts.nowMs, ...(opts.hosts !== undefined ? { hosts: opts.hosts } : {}) });
    if (parsed === null) return { ok: false, code: 'invalid_response', pages };
    pages += 1;
    for (const d of parsed.domains) {
      const seen = newest.get(d.domain);
      if (seen === undefined || seen < d.listedAt) newest.set(d.domain, d.listedAt);
    }
    if (parsed.received === 0 || page + 1 >= parsed.pageCount || newest.size >= maxDomains) break;
  }
  if (newest.size === 0) return { ok: false, code: 'empty_feed', pages };
  const domains = [...newest.entries()]
    .map(([domain, listedAt]) => ({ domain, listedAt }))
    .sort((a, b) => (a.listedAt === b.listedAt ? (a.domain < b.domain ? -1 : 1) : a.listedAt < b.listedAt ? 1 : -1))
    .slice(0, maxDomains);
  return { ok: true, domains, pages };
}

export type FeedRequestFn = (options: RequestOptions & ConnectionOptions, callback: (res: IncomingMessage) => void) => ClientRequest;

export interface FeedClientOptions {
  resolver?: Resolver;
  timeoutMs?: number;
  maxBytes?: number;
  /** Test seam: plain http.request against a local server. Default: https.request. */
  request?: FeedRequestFn;
  /** Test seam only (local server); production always uses 443 and public addresses. */
  port?: number;
  allowPrivate?: boolean;
}

const TLS_CODE = /^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|HOSTNAME_MISMATCH|EPROTO$)/;

function errorCodeOf(err: unknown): FeedErrorCode {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'ETIMEDOUT' || code === 'ABORT_ERR') return 'timeout';
  if (typeof code === 'string' && TLS_CODE.test(code)) return 'tls_failed';
  return 'connect_failed';
}

/**
 * The production page fetcher: HTTPS to the fixed host only, certificate verification on, the
 * name resolved once and the connection pinned to a public address, redirects never followed,
 * one overall timeout and a response size limit.
 */
export function createFeedClient(opts: FeedClientOptions = {}): FetchPage {
  const resolver = opts.resolver ?? systemResolver;
  const timeoutMs = opts.timeoutMs ?? FEED_TIMEOUT_MS;
  const maxBytes = opts.maxBytes ?? FEED_MAX_PAGE_BYTES;
  const request: FeedRequestFn = opts.request ?? ((o, cb) => https.request(o, cb));

  return async (query) => {
    const resolved = await resolveTarget(FEED_HOST, opts.allowPrivate === true, resolver);
    if (!resolved.ok) return resolved;
    return new Promise<PageResult>((resolve) => {
      let done = false;
      const finish = (r: PageResult): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(r);
        req.destroy();
      };
      const req = request(
        {
          minVersion: 'TLSv1.2',
          rejectUnauthorized: true,
          servername: FEED_HOST,
          method: 'GET',
          host: FEED_HOST,
          port: opts.port ?? 443,
          path: `${FEED_PATH}?${query}`,
          lookup: pinnedLookup(resolved.target),
          agent: false,
          headers: { accept: 'application/json', 'user-agent': FEED_USER_AGENT },
        },
        (res) => {
          const status = res.statusCode ?? 0;
          if (status !== 200) {
            res.resume();
            finish({ ok: false, code: status >= 300 && status < 400 ? 'http_redirect' : 'http_status' });
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > maxBytes) finish({ ok: false, code: 'too_large' });
            else chunks.push(chunk);
          });
          res.on('end', () => finish({ ok: true, body: Buffer.concat(chunks).toString('utf8') }));
          res.on('error', (err) => finish({ ok: false, code: errorCodeOf(err) }));
        },
      );
      const timer = setTimeout(() => finish({ ok: false, code: 'timeout' }), timeoutMs);
      req.on('error', (err) => finish({ ok: false, code: errorCodeOf(err) }));
      req.end();
    });
  };
}
