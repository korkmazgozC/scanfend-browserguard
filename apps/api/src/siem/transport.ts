// SIEM transports (ADR-0021): HTTPS webhook and Syslog over TLS. Every connection goes to an
// address validated by address.ts and pinned for the connection. Errors are reduced to stable
// codes (SiemErrorCode); error messages are never kept, they can contain hosts, URLs or secrets.
import type { ClientRequest, IncomingMessage, RequestOptions } from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import tls, { type ConnectionOptions } from 'node:tls';
import type { Duplex } from 'node:stream';
import { SIEM_WEBHOOK_BATCH_MAX, type SiemErrorCode, type SiemEvent } from '@sbg/contracts';
import { pinnedLookup, resolveTarget, systemResolver, type Resolver } from './address.js';
import { PRODUCT_VERSION, formatSyslog, octetFrame, webhookSignature } from './format.js';

export const SIEM_TIMEOUT_MS = 10_000;

export type DeliveryResult = { ok: true } | { ok: false; code: SiemErrorCode };

export interface WebhookTarget {
  url: string;
  secret: string;
}

export interface SyslogTarget {
  host: string;
  port: number;
  caPem: string | null;
}

export interface Transports {
  webhook(target: WebhookTarget, events: readonly SiemEvent[]): Promise<DeliveryResult>;
  syslog(target: SyslogTarget, events: readonly SiemEvent[]): Promise<DeliveryResult>;
}

export type RequestFn = (options: RequestOptions & ConnectionOptions, callback: (res: IncomingMessage) => void) => ClientRequest;
export type ConnectFn = (options: ConnectionOptions, onReady: () => void) => Duplex;

export interface TransportOptions {
  allowPrivate: boolean;
  resolver?: Resolver;
  /** Unix seconds for X-Scanfend-Timestamp. */
  nowSec?: () => number;
  timeoutMs?: number;
  /** Test seams: plain http.request / net.connect against local servers. Default: TLS. */
  request?: RequestFn;
  connect?: ConnectFn;
}

const TLS_CODE = /^(ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|HOSTNAME_MISMATCH|EPROTO$)/;

/** Maps a socket / TLS error to a code; the error message is discarded. */
export function errorCodeOf(err: unknown): SiemErrorCode {
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'ETIMEDOUT' || code === 'ABORT_ERR') return 'timeout';
  if (typeof code === 'string' && TLS_CODE.test(code)) return 'tls_failed';
  return 'connect_failed';
}

/** TLS client options shared by both transports: TLS 1.2+, certificate verification always on. */
function tlsOptions(host: string): ConnectionOptions {
  return {
    minVersion: 'TLSv1.2',
    rejectUnauthorized: true,
    // SNI and certificate name check use the configured name, the socket uses the pinned address.
    ...(isIP(host) === 0 ? { servername: host } : {}),
  };
}

/** Hostname of a URL without IPv6 brackets. */
function urlHost(url: URL): string {
  return url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
}

export function createTransports(opts: TransportOptions): Transports {
  const resolver = opts.resolver ?? systemResolver;
  const timeoutMs = opts.timeoutMs ?? SIEM_TIMEOUT_MS;
  const nowSec = opts.nowSec ?? (() => Math.floor(Date.now() / 1000));
  const request: RequestFn = opts.request ?? ((o, cb) => https.request(o, cb));
  const connect: ConnectFn = opts.connect ?? ((o, ready) => tls.connect(o, ready));

  async function postOnce(url: URL, secret: string, events: readonly SiemEvent[]): Promise<DeliveryResult> {
    const host = urlHost(url);
    const resolved = await resolveTarget(host, opts.allowPrivate, resolver);
    if (!resolved.ok) return resolved;
    const body = JSON.stringify({ events });
    const ts = nowSec();
    return new Promise<DeliveryResult>((resolve) => {
      let done = false;
      const finish = (r: DeliveryResult) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(r);
      };
      const req = request(
        {
          ...tlsOptions(host),
          method: 'POST',
          host,
          port: url.port === '' ? 443 : Number(url.port),
          path: `${url.pathname}${url.search}`,
          lookup: pinnedLookup(resolved.target),
          agent: false,
          headers: {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(body)),
            'user-agent': `Scanfend-Browser-Guard/${PRODUCT_VERSION}`,
            'x-scanfend-timestamp': String(ts),
            'x-scanfend-signature': webhookSignature(secret, ts, body),
          },
        },
        (res) => {
          // The response body is not needed; drain it so the socket can close.
          res.resume();
          const status = res.statusCode ?? 0;
          // Redirects are never followed (node:https does not follow them; a 3xx is a failure).
          if (status >= 200 && status < 300) finish({ ok: true });
          else if (status >= 300 && status < 400) finish({ ok: false, code: 'http_redirect' });
          else if (status >= 400 && status < 500) finish({ ok: false, code: 'http_client_error' });
          else finish({ ok: false, code: 'http_server_error' });
          req.destroy();
        },
      );
      const timer = setTimeout(() => {
        finish({ ok: false, code: 'timeout' });
        req.destroy();
      }, timeoutMs);
      req.on('error', (err) => finish({ ok: false, code: errorCodeOf(err) }));
      req.end(body);
    });
  }

  return {
    async webhook(target, events) {
      let url: URL;
      try {
        url = new URL(target.url);
      } catch {
        return { ok: false, code: 'internal_error' };
      }
      if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return { ok: false, code: 'internal_error' };
      for (let i = 0; i < events.length; i += SIEM_WEBHOOK_BATCH_MAX) {
        const r = await postOnce(url, target.secret, events.slice(i, i + SIEM_WEBHOOK_BATCH_MAX));
        if (!r.ok) return r;
      }
      return { ok: true };
    },

    async syslog(target, events) {
      const resolved = await resolveTarget(target.host, opts.allowPrivate, resolver);
      if (!resolved.ok) return resolved;
      const frames = Buffer.concat(events.map((e) => octetFrame(formatSyslog(e))));
      return new Promise<DeliveryResult>((resolve) => {
        let done = false;
        const finish = (r: DeliveryResult) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          socket.destroy();
          resolve(r);
        };
        const socket = connect(
          {
            ...tlsOptions(target.host),
            host: target.host,
            port: target.port,
            lookup: pinnedLookup(resolved.target),
            ...(target.caPem !== null ? { ca: target.caPem } : {}),
          },
          () => {
            // TCP syslog has no acknowledgement: success = every frame flushed to the socket.
            socket.end(frames, () => finish({ ok: true }));
          },
        );
        const timer = setTimeout(() => finish({ ok: false, code: 'timeout' }), timeoutMs);
        socket.on('error', (err) => finish({ ok: false, code: errorCodeOf(err) }));
      });
    },
  };
}
