import { randomUUID } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { signRequest } from '../../src/auth/device.js';

export interface SignedRequest {
  method: 'GET' | 'POST';
  url: string;
  deviceId: string;
  secret: string;
  body?: unknown;
  /** Override X-Ts (epoch ms). */
  ts?: number;
  /** Sign a different body than the one sent (tampering test). */
  signBody?: string;
  headers?: Record<string, string>;
}

let lastTs = 0;

/** Strictly increasing epoch ms: identical requests signed in the same ms would be replays. */
function nextTs(): number {
  lastTs = Math.max(Date.now(), lastTs + 1);
  return lastTs;
}

/** Sends a request signed exactly like the extension does (see src/auth/device.ts). */
export async function signedInject(app: FastifyInstance, r: SignedRequest): Promise<LightMyRequestResponse> {
  const raw = r.body === undefined ? '' : JSON.stringify(r.body);
  const ts = String(r.ts ?? nextTs());
  const path = r.url.split('?')[0] ?? r.url;
  const sig = signRequest(r.secret, r.method, path, ts, r.signBody ?? raw);
  const headers: Record<string, string> = {
    authorization: `Device ${r.deviceId}.${sig}`,
    'x-ts': ts,
    ...(r.headers ?? {}),
  };
  if (r.body !== undefined) headers['content-type'] = 'application/json';
  return app.inject({ method: r.method, url: r.url, headers, ...(r.body === undefined ? {} : { payload: raw }) });
}

export function makeEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: randomUUID(), type: 'error', errorCode: 'test', ts: new Date().toISOString(), ...overrides };
}
