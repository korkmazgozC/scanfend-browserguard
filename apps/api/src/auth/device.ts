// Device request authentication (HMAC-SHA256), see docs/ARCHITECTURE.md and ADR-0004.
//
// Wire format:
//   Authorization: Device <deviceId>.<base64url(HMAC-SHA256(key, canonical))>   (no padding)
//   X-Ts: <unix epoch milliseconds, decimal string>
//   key       = UTF-8 bytes of the deviceSecret string returned by /api/v1/enroll
//   canonical = canonicalRequest(METHOD, PATH, X-Ts, sha256hex(raw body bytes))  // '' body for GET
//   PATH      = request path as sent, WITHOUT the query string, e.g. "/api/v1/events"
// The request is rejected (401) on: malformed header, |now - X-Ts| > CLOCK_SKEW_MS, X-Ts before
// this process started, unknown or revoked device, bad signature, or an exact replay of an already
// accepted signature. The replay cache lives in memory; refusing requests signed before the start
// keeps a restart from reopening the skew window (a device whose clock lags just retries).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { CLOCK_SKEW_MS, canonicalRequest } from '@sbg/contracts';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { DeviceAuthRecord, Store } from '../db/store.js';
import { sendError } from '../lib/errors.js';
import { openSecret } from '../lib/secret-box.js';

const AUTH_RE = /^Device ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
const TS_RE = /^\d{1,15}$/;
const SIG_LEN = 32;
const EMPTY_BODY = Buffer.alloc(0);

export function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Path part of a raw request URL (query string removed). */
export function requestPath(url: string): string {
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

/** Reference implementation of the client-side signature (also used by tests). */
export function signRequest(deviceSecret: string, method: string, path: string, ts: string, rawBody: string): string {
  return createHmac('sha256', Buffer.from(deviceSecret, 'utf8'))
    .update(canonicalRequest(method, path, ts, sha256Hex(Buffer.from(rawBody, 'utf8'))), 'utf8')
    .digest('base64url');
}

export interface ParsedAuthorization {
  deviceId: string;
  signature: Buffer;
}

export function parseAuthorization(header: string | undefined): ParsedAuthorization | null {
  if (header === undefined) return null;
  const m = AUTH_RE.exec(header);
  if (m === null) return null;
  const [, deviceId, sig] = m;
  if (deviceId === undefined || sig === undefined) return null;
  const signature = Buffer.from(sig, 'base64url');
  return signature.length === SIG_LEN ? { deviceId: deviceId.toLowerCase(), signature } : null;
}

/** Remembers accepted signatures for the skew window so a captured request cannot be replayed. */
export class ReplayCache {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly ttlMs = 2 * CLOCK_SKEW_MS,
    private readonly maxEntries = 200_000,
  ) {}

  /** Returns false when the key was already seen (replay). */
  remember(key: string, now: number): boolean {
    const exp = this.seen.get(key);
    if (exp !== undefined && exp > now) return false;
    if (this.seen.size >= this.maxEntries) this.prune(now);
    this.seen.set(key, now + this.ttlMs);
    return true;
  }

  private prune(now: number): void {
    for (const [k, exp] of this.seen) if (exp <= now) this.seen.delete(k);
    while (this.seen.size >= this.maxEntries) {
      const oldest = this.seen.keys().next();
      if (oldest.done === true) break;
      this.seen.delete(oldest.value);
    }
  }
}

export interface DeviceAuthDeps {
  store: Store;
  secretKey: Buffer;
  now?: () => number;
  replay?: ReplayCache;
}

// Constant dummy key so unknown devices cost the same HMAC work as known ones.
const DUMMY_KEY = Buffer.alloc(32, 0x5a);

export function createDeviceAuth(deps: DeviceAuthDeps): preHandlerAsyncHookHandler {
  const now = deps.now ?? Date.now;
  const replay = deps.replay ?? new ReplayCache();
  const startedAt = now();

  return async function deviceAuth(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
    const deny = (reason: string): FastifyReply => {
      request.log.info({ authFailure: reason }, 'device auth rejected');
      return sendError(request, reply, 401, 'unauthorized');
    };

    const parsed = parseAuthorization(request.headers.authorization);
    if (parsed === null) return deny('malformed_authorization');

    const tsHeader = request.headers['x-ts'];
    if (typeof tsHeader !== 'string' || !TS_RE.test(tsHeader)) return deny('malformed_ts');
    const t = now();
    if (Math.abs(t - Number(tsHeader)) > CLOCK_SKEW_MS) return deny('clock_skew');
    if (Number(tsHeader) < startedAt) return deny('before_start');

    const device = await deps.store.findDevice(parsed.deviceId);
    const secret = device === null ? null : openSecret(deps.secretKey, device.deviceId, device.secretEnc);
    const key = secret === null ? DUMMY_KEY : Buffer.from(secret, 'utf8');

    const canonical = canonicalRequest(request.method, requestPath(request.url), tsHeader, sha256Hex(request.rawBody ?? EMPTY_BODY));
    const expected = createHmac('sha256', key).update(canonical, 'utf8').digest();
    const valid = timingSafeEqual(expected, parsed.signature);

    if (device === null || secret === null) return deny('unknown_device');
    if (!valid) return deny('bad_signature');
    if (!replay.remember(`${parsed.deviceId}.${parsed.signature.toString('base64url')}`, t)) return deny('replay');

    request.device = device;
    return undefined;
  };
}

/** Authenticated device of the current request; throws if the route forgot the preHandler. */
export function requireDevice(request: FastifyRequest): DeviceAuthRecord {
  if (request.device === null) throw new Error('device authentication missing on route');
  return request.device;
}
