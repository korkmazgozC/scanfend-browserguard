// MSSP multi-tenant console (docs/adr/0023-mssp-coklu-kiraci-konsolu.md): the memberships of the
// signed-in identity, switching the session to another membership, and the customer overview.
//
// A membership is an admin row of the SAME verified OIDC identity in another tenant; it is found
// only through console_memberships(<hash of the caller's own live session token>), so the request
// never names a tenant (CLAUDE.md rule 7) and cannot reach an identity other than its own.
import { ConsoleMsspOverview, ConsoleSwitchInput, ConsoleTenants, MSSP_OVERVIEW_DAYS, planState, type ConsoleMsspSummary } from '@sbg/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { SESSION_COOKIE, hashSessionToken, newSessionToken, readCookie, requireAdmin, serializeCookie } from '../auth/console-session.js';
import { can } from '../auth/rbac.js';
import type { ConsoleSession, ConsoleStore, Membership } from '../db/console-store.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';

export interface ConsoleMsspDeps {
  store: ConsoleStore;
  sessionAuth: preHandlerAsyncHookHandler;
  sameOrigin: preHandlerAsyncHookHandler;
  /** Per identity: tenant switches. */
  switchLimiter: RateLimiter;
  /** Per identity: overview requests (each one runs one tenant transaction per membership). */
  overviewLimiter: RateLimiter;
  now: () => number;
}

const NoQuery = z.object({}).strict();

/**
 * Rate-limit key of the person behind the session: stable across switches (the smallest admin id
 * of the identity's memberships), so switching back and forth does not reset the window.
 */
function identityKey(admin: ConsoleSession, memberships: readonly Membership[]): string {
  const ids = memberships.map((m) => m.adminId).sort();
  return `identity:${ids[0] ?? admin.adminId}`;
}

export function registerConsoleMssp(app: FastifyInstance, deps: ConsoleMsspDeps): void {
  /** Hash of the caller's own session token; the session preHandler has already verified it. */
  const sessionHash = (request: FastifyRequest): Buffer => {
    requireAdmin(request);
    const v = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (v === null) throw new Error('console session cookie missing on route');
    return hashSessionToken(v);
  };
  const limited = (request: FastifyRequest, reply: FastifyReply, limiter: RateLimiter, key: string): FastifyReply | null => {
    const r = limiter.hit(key);
    if (r.allowed) return null;
    request.log.info({ mssp: 'rate_limited' }, 'console mssp requests limited');
    return sendError(request, reply.header('retry-after', String(r.retryAfterSec)), 429, 'rate_limited');
  };

  app.get('/api/v1/console/session/tenants', { preHandler: deps.sessionAuth }, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!NoQuery.safeParse(request.query).success) return sendError(request, reply, 400, 'invalid_request');
    const hash = sessionHash(request);
    const memberships = await deps.store.memberships(hash);
    return ConsoleTenants.parse({
      tenants: memberships.map((m) => ({ adminId: m.adminId, tenantName: m.tenantName, role: m.role, current: m.adminId === admin.adminId })),
    });
  });

  app.post('/api/v1/console/session/switch', { preHandler: [deps.sameOrigin, deps.sessionAuth] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const body = ConsoleSwitchInput.safeParse(request.body);
    if (!body.success) return sendError(request, reply, 400, 'invalid_request');
    const hash = sessionHash(request);
    const memberships = await deps.store.memberships(hash);
    const hit = limited(request, reply, deps.switchLimiter, identityKey(admin, memberships));
    if (hit !== null) return hit;

    // An admin id of another identity and a non-existent one look the same: 404, nothing else.
    const target = memberships.find((m) => m.adminId === body.data.adminId);
    if (target === undefined) {
      request.log.info({ consoleSwitch: 'not_found' }, 'console tenant switch rejected');
      return sendError(request, reply, 404, 'not_found');
    }
    if (target.adminId === admin.adminId) return sendError(request, reply, 409, 'conflict');

    const token = newSessionToken();
    const ok = await deps.store.switchSession({
      from: { tenantId: admin.tenantId, adminId: admin.adminId, idHash: hash },
      to: { tenantId: target.tenantId, adminId: target.adminId, idHash: hashSessionToken(token) },
      // A TOTP step-up of the source tenant is NOT carried over; only the IdP's MFA of the login.
      idpMfa: admin.idpMfa,
      // Login time and absolute expiry stay those of the OIDC login: switching never extends a session.
      createdAt: admin.createdAt,
      expiresAt: admin.expiresAt,
    });
    if (!ok) return sendError(request, reply, 401, 'unauthorized');
    const maxAgeSec = Math.max(0, Math.floor((admin.expiresAt.getTime() - deps.now()) / 1000));
    reply.header('set-cookie', serializeCookie(SESSION_COOKIE, token, { maxAgeSec, sameSite: 'Strict' }));
    return reply.code(204).send();
  });

  app.get('/api/v1/console/mssp/overview', { preHandler: deps.sessionAuth }, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!NoQuery.safeParse(request.query).success) return sendError(request, reply, 400, 'invalid_request');
    const hash = sessionHash(request);
    const memberships = await deps.store.memberships(hash);
    const hit = limited(request, reply, deps.overviewLimiter, identityKey(admin, memberships));
    if (hit !== null) return hit;

    const rows = [];
    // One RLS-scoped transaction per membership, each with the tenant id from the membership row.
    for (const m of memberships) {
      let summary: ConsoleMsspSummary | null = null;
      if (can(m.role, 'events:read') && can(m.role, 'devices:read')) {
        const info = await deps.store.planInfo(m.tenantId);
        const activity = await deps.store.tenantActivity(m.tenantId, MSSP_OVERVIEW_DAYS);
        summary = {
          planState: planState(info.plan, info.now.getTime()),
          plan: info.plan?.name ?? null,
          seatLimit: info.plan?.seatLimit ?? null,
          activeSeats: info.activeSeats,
          eventsByType: activity.byType,
          lastEventAt: activity.lastEventAt?.toISOString() ?? null,
        };
      }
      rows.push({ adminId: m.adminId, tenantName: m.tenantName, role: m.role, current: m.adminId === admin.adminId, summary });
    }
    return ConsoleMsspOverview.parse({ days: MSSP_OVERVIEW_DAYS, rows });
  });
}
