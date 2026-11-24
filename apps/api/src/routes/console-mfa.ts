// Console TOTP second factor: status, enrollment, step-up, reset (docs/adr/0007-konsol-totp-2fa.md).
// Codes and secrets never reach the log. Every route: same-origin check (POST) -> session.
import { ConsoleMfaConfirmed, ConsoleMfaSetup, ConsoleMfaStatus, MfaCode, MfaVerifyInput } from '@sbg/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { SESSION_COOKIE, hashSessionToken, readCookie, requireAdmin } from '../auth/console-session.js';
import {
  base32Encode,
  deriveTotpKey,
  hashRecoveryCode,
  newRecoveryCodes,
  newTotpSecret,
  openTotpSecret,
  otpauthUri,
  sealTotpSecret,
  verifyTotp,
} from '../auth/totp.js';
import type { ConsoleSession, ConsoleStore } from '../db/console-store.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';

/** Enrollment is only allowed this long after the OIDC login (fresh session). */
export const MFA_ENROLL_WINDOW_MS = 15 * 60_000;

export interface ConsoleMfaDeps {
  store: ConsoleStore;
  secretKey: Buffer;
  sessionAuth: preHandlerAsyncHookHandler;
  sameOrigin: preHandlerAsyncHookHandler;
  /** Per-admin limiter for code checks (ADR-0007: 5 attempts / 5 minutes). */
  verifyLimiter: RateLimiter;
  now: () => number;
}

const actor = (a: ConsoleSession): string => `admin:${a.adminId}`;

export function registerConsoleMfa(app: FastifyInstance, deps: ConsoleMfaDeps): void {
  const key = deriveTotpKey(deps.secretKey);
  const read = { preHandler: deps.sessionAuth };
  const write = { preHandler: [deps.sameOrigin, deps.sessionAuth] };
  const fresh = (a: ConsoleSession): boolean => deps.now() - a.createdAt.getTime() <= MFA_ENROLL_WINDOW_MS;
  const sessionHash = (request: FastifyRequest): Buffer | null => {
    const v = readCookie(request.headers.cookie, SESSION_COOKIE);
    return v === null ? null : hashSessionToken(v);
  };
  const limited = (request: FastifyRequest, reply: FastifyReply, a: ConsoleSession): FastifyReply | null => {
    const r = deps.verifyLimiter.hit(a.adminId);
    if (r.allowed) return null;
    request.log.info({ mfa: 'rate_limited' }, 'console mfa attempts limited');
    return sendError(request, reply.header('retry-after', String(r.retryAfterSec)), 429, 'rate_limited');
  };

  app.get('/api/v1/console/mfa', read, async (request, reply) => {
    const admin = requireAdmin(request);
    const t = await deps.store.getTotp(admin.tenantId, admin.adminId);
    const enrolled = t?.confirmed === true;
    reply.header('cache-control', 'no-store');
    return ConsoleMfaStatus.parse({
      enrolled,
      sessionMfa: admin.mfa,
      canEnroll: !enrolled && fresh(admin),
      recoveryCodesLeft: enrolled ? t.recoveryLeft : 0,
    });
  });

  app.post('/api/v1/console/mfa/setup', write, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!fresh(admin)) return sendError(request, reply, 403, 'reauth_required');
    const secret = newTotpSecret();
    if (!(await deps.store.startTotp(admin.tenantId, admin.adminId, sealTotpSecret(key, admin.adminId, secret)))) {
      return sendError(request, reply, 409, 'conflict');
    }
    reply.header('cache-control', 'no-store');
    return ConsoleMfaSetup.parse({ secret: base32Encode(secret), otpauthUri: otpauthUri({ account: admin.email, secret }) });
  });

  app.post('/api/v1/console/mfa/confirm', write, async (request, reply) => {
    const admin = requireAdmin(request);
    const body = MfaCode.safeParse(request.body);
    if (!body.success) return sendError(request, reply, 400, 'invalid_request');
    const hit = limited(request, reply, admin);
    if (hit !== null) return hit;
    const hash = sessionHash(request);
    const t = await deps.store.getTotp(admin.tenantId, admin.adminId);
    if (hash === null || t === null || t.confirmed) return sendError(request, reply, 409, 'conflict');
    const secret = openTotpSecret(key, admin.adminId, t.secretEnc);
    const check = secret === null ? { ok: false as const } : verifyTotp(secret, body.data.code, deps.now(), 0);
    if (!check.ok) {
      request.log.info({ mfa: 'confirm_failed' }, 'console mfa code rejected');
      return sendError(request, reply, 400, 'invalid_code');
    }
    const codes = newRecoveryCodes();
    const hashes = codes.map((c) => hashRecoveryCode(c)).filter((h): h is Buffer => h !== null);
    if (!(await deps.store.confirmTotp(admin.tenantId, admin.adminId, check.step, hashes, hash))) {
      return sendError(request, reply, 409, 'conflict');
    }
    await deps.store.audit(admin.tenantId, actor(admin), 'mfa.enroll', 'mfa:totp');
    reply.header('cache-control', 'no-store');
    return ConsoleMfaConfirmed.parse({ recoveryCodes: codes });
  });

  app.post('/api/v1/console/mfa/verify', write, async (request, reply) => {
    const admin = requireAdmin(request);
    const body = MfaVerifyInput.safeParse(request.body);
    if (!body.success) return sendError(request, reply, 400, 'invalid_request');
    const hit = limited(request, reply, admin);
    if (hit !== null) return hit;
    const hash = sessionHash(request);
    const t = await deps.store.getTotp(admin.tenantId, admin.adminId);
    if (hash === null || t === null || !t.confirmed) return sendError(request, reply, 409, 'conflict');

    let ok: boolean;
    let source = 'mfa:totp';
    if ('code' in body.data) {
      const secret = openTotpSecret(key, admin.adminId, t.secretEnc);
      const check = secret === null ? { ok: false as const } : verifyTotp(secret, body.data.code, deps.now(), t.lastStep);
      ok = check.ok && (await deps.store.stepUpTotp(admin.tenantId, admin.adminId, check.step, hash));
    } else {
      const codeHash = hashRecoveryCode(body.data.recoveryCode);
      source = 'mfa:recovery';
      ok = codeHash !== null && (await deps.store.stepUpRecovery(admin.tenantId, admin.adminId, codeHash, hash));
    }
    if (!ok) {
      request.log.info({ mfa: 'verify_failed' }, 'console mfa code rejected');
      return sendError(request, reply, 400, 'invalid_code');
    }
    await deps.store.audit(admin.tenantId, actor(admin), 'console.mfa_stepup', source);
    return reply.code(204).send();
  });

  app.post('/api/v1/console/mfa/reset', write, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!admin.mfa) return sendError(request, reply, 403, 'mfa_required');
    await deps.store.resetTotp(admin.tenantId, admin.adminId);
    await deps.store.audit(admin.tenantId, actor(admin), 'mfa.reset', '');
    return reply.code(204).send();
  });
}
