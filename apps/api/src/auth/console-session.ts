// Console session authentication, RBAC enforcement and CSRF defence (docs/SECURITY.md §3–4).
//
// Session cookie: __Host-sbg_session = 256-bit random token; HttpOnly; Secure; SameSite=Strict;
// Path=/; 8 h absolute lifetime. Only sha256(token) is stored (console_sessions.id_hash).
// OIDC state cookie: __Host-sbg_oidc, AES-256-GCM sealed, SameSite=Lax (it must survive the
// top-level redirect back from the IdP), 10 minutes.
import { createHash, hkdfSync, randomBytes } from 'node:crypto';
import { planState } from '@sbg/contracts';
import type { FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import type { ConsoleSession, ConsoleStore } from '../db/console-store.js';
import { sendError } from '../lib/errors.js';
import { openSecret, sealSecret } from '../lib/secret-box.js';
import { LOGIN_STATE_TTL_MS, LoginState } from './oidc.js';
import { MFA_REQUIRED, can, type Permission } from './rbac.js';

export const SESSION_COOKIE = '__Host-sbg_session';
export const STATE_COOKIE = '__Host-sbg_oidc';
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

const COOKIE_VALUE = /^[A-Za-z0-9_-]{1,4096}$/;
const STATE_AAD = 'sbg/console/oidc-state';

/** Returns the value of one cookie, or null. Only base64url values are accepted. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (header === undefined || header.length > 8192) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    return COOKIE_VALUE.test(value) ? value : null;
  }
  return null;
}

export function serializeCookie(name: string, value: string, opts: { maxAgeSec: number; sameSite: 'Strict' | 'Lax' }): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=${opts.sameSite}; Max-Age=${opts.maxAgeSec}`;
}

export function clearCookie(name: string, sameSite: 'Strict' | 'Lax'): string {
  return serializeCookie(name, '', { maxAgeSec: 0, sameSite });
}

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** Separate key for the state cookie, derived from the server key (no key reuse across purposes). */
export function deriveStateKey(secretKey: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', secretKey, Buffer.alloc(0), STATE_AAD, 32));
}

export function sealLoginState(key: Buffer, state: LoginState): string {
  return sealSecret(key, STATE_AAD, JSON.stringify(state)).toString('base64url');
}

export function openLoginState(key: Buffer, value: string | null): LoginState | null {
  if (value === null) return null;
  const plain = openSecret(key, STATE_AAD, Buffer.from(value, 'base64url'));
  if (plain === null) return null;
  try {
    const parsed = LoginState.safeParse(JSON.parse(plain));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const STATE_COOKIE_MAX_AGE_SEC = LOGIN_STATE_TTL_MS / 1000;

export function createConsoleAuth(store: ConsoleStore): preHandlerAsyncHookHandler {
  return async function consoleAuth(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
    const cookieValue = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (cookieValue === null) return sendError(request, reply, 401, 'unauthorized');
    const session = await store.findSession(hashSessionToken(cookieValue));
    if (session === null) {
      reply.header('set-cookie', clearCookie(SESSION_COOKIE, 'Strict'));
      return sendError(request, reply, 401, 'unauthorized');
    }
    request.admin = session;
    return undefined;
  };
}

/** Admin of the current request; throws if the route forgot the session preHandler. */
export function requireAdmin(request: FastifyRequest): ConsoleSession {
  if (request.admin === null) throw new Error('console authentication missing on route');
  return request.admin;
}

/** RBAC gate. State-changing permissions also require an MFA-backed session (amr contains "mfa"). */
export function requirePermission(permission: Permission): preHandlerAsyncHookHandler {
  return async function rbac(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
    const admin = requireAdmin(request);
    if (!can(admin.role, permission)) {
      request.log.info({ rbacDenied: permission, role: admin.role }, 'console permission denied');
      return sendError(request, reply, 403, 'forbidden');
    }
    if (MFA_REQUIRED.has(permission) && !admin.mfa) return sendError(request, reply, 403, 'mfa_required');
    return undefined;
  };
}

/**
 * ADR-0014: once the plan and its grace period are over the console is read-only. Put after the
 * RBAC gate on routes that change tenant state or produce reports (policy save, PDF downloads).
 */
export function requireWritablePlan(store: Pick<ConsoleStore, 'planInfo'>): preHandlerAsyncHookHandler {
  return async function writablePlan(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
    const admin = requireAdmin(request);
    const info = await store.planInfo(admin.tenantId);
    if (planState(info.plan, info.now.getTime()) === 'expired') return sendError(request, reply, 403, 'plan_expired');
    return undefined;
  };
}

/**
 * CSRF defence for state-changing console requests, in addition to SameSite=Strict:
 * the Origin header must be exactly the console origin and Sec-Fetch-Site (when sent) same-origin.
 */
export function requireSameOrigin(publicOrigin: string): preHandlerAsyncHookHandler {
  return async function sameOrigin(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
    const origin = request.headers.origin;
    const site = request.headers['sec-fetch-site'];
    if (origin !== publicOrigin || (site !== undefined && site !== 'same-origin')) {
      request.log.info({ csrfRejected: true }, 'cross-origin console request rejected');
      return sendError(request, reply, 403, 'forbidden');
    }
    return undefined;
  };
}
