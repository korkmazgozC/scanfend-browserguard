// The ONLY module allowed to touch the network (CLAUDE.md rule 2). Every outgoing body is
// built from a Zod schema here, so nothing outside the documented contracts can be sent.
import {
  Blocklist,
  DeviceVersions,
  EnrollRequest,
  EnrollResponse,
  EventBatch,
  Policy,
  PolicyResponse,
  VERSION_HEADERS,
  canonicalRequest,
} from '@sbg/contracts';
import type { z } from 'zod';
import type { DeviceCreds } from '../shared/storage.js';

const TIMEOUT_MS = 15_000;

export class TransportError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super(code);
    this.name = 'TransportError';
  }
}

const enc = new TextEncoder();

function b64url(bytes: ArrayBuffer): string {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(body: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(body));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** `Authorization: Device <deviceId>.<b64url(HMAC-SHA256(secret, METHOD|PATH|TS|SHA256(body)))>` */
export async function signRequest(
  creds: Pick<DeviceCreds, 'deviceId' | 'deviceSecret'>,
  method: string,
  path: string,
  body: string,
  now: number = Date.now(),
): Promise<Record<string, string>> {
  const ts = String(now);
  const key = await crypto.subtle.importKey('raw', enc.encode(creds.deviceSecret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(canonicalRequest(method, path, ts, await sha256Hex(body))));
  return { Authorization: `Device ${creds.deviceId}.${b64url(sig)}`, 'X-Ts': ts };
}

function endpoint(apiBaseUrl: string, path: string): URL {
  const url = new URL(path, apiBaseUrl);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new TransportError('insecure_api_url');
  }
  return url;
}

async function request(url: URL, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal, credentials: 'omit', cache: 'no-store', redirect: 'error' });
  } catch {
    throw new TransportError('network');
  } finally {
    clearTimeout(timer);
  }
}

async function parseJson<T>(res: Response, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await res.json().catch(() => undefined));
  if (!parsed.success) throw new TransportError('bad_response', res.status);
  return parsed.data;
}

async function signedFetch(creds: DeviceCreds, method: 'GET' | 'POST', path: string, body = '', extra: Record<string, string> = {}) {
  const url = endpoint(creds.apiBaseUrl, path);
  const headers: Record<string, string> = { ...extra, ...(await signRequest(creds, method, url.pathname, body)) };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  return request(url, method === 'POST' ? { method, headers, body } : { method, headers });
}

export async function enroll(apiBaseUrl: string, req: EnrollRequest): Promise<EnrollResponse> {
  const body = JSON.stringify(EnrollRequest.parse(req));
  const res = await request(endpoint(apiBaseUrl, '/api/v1/enroll'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  if (!res.ok) throw new TransportError('enroll_failed', res.status);
  return parseJson(res, EnrollResponse);
}

export type PolicyFetch = { status: 'not_modified' } | { status: 'ok'; etag: string; policy: Policy };

export async function fetchPolicy(creds: DeviceCreds, etag?: string): Promise<PolicyFetch> {
  const res = await signedFetch(creds, 'GET', '/api/v1/policy', '', etag ? { 'If-None-Match': etag } : {});
  if (res.status === 304) return { status: 'not_modified' };
  if (!res.ok) throw new TransportError('policy_failed', res.status);
  const body = await parseJson(res, PolicyResponse);
  const policy = Policy.safeParse(body.policy);
  if (!policy.success) throw new TransportError('bad_policy', res.status);
  return { status: 'ok', etag: body.etag, policy: policy.data };
}

/** ADR-0030: only the two version strings, and only when they have the expected shape. */
function versionHeaders(versions: DeviceVersions): Record<string, string> {
  const parsed = DeviceVersions.safeParse(versions);
  if (!parsed.success) return {};
  const { extensionVersion, browserVersion } = parsed.data;
  return {
    ...(extensionVersion !== undefined ? { [VERSION_HEADERS.extension]: extensionVersion } : {}),
    ...(browserVersion !== undefined ? { [VERSION_HEADERS.browser]: browserVersion } : {}),
  };
}

export async function postEvents(creds: DeviceCreds, batch: EventBatch, versions: DeviceVersions = {}): Promise<void> {
  // Re-parse: the strict schema guarantees no field outside the Event contract is sent.
  const body = JSON.stringify(EventBatch.parse(batch));
  const res = await signedFetch(creds, 'POST', '/api/v1/events', body, versionHeaders(versions));
  if (!res.ok) throw new TransportError('events_failed', res.status);
}

export async function fetchBlocklist(creds: DeviceCreds): Promise<Blocklist> {
  const res = await signedFetch(creds, 'GET', '/api/v1/intel/blocklist');
  if (!res.ok) throw new TransportError('blocklist_failed', res.status);
  return parseJson(res, Blocklist);
}
