// Console management of admins and enrollment tokens (docs/adr/0024-konsoldan-yonetici-ve-jeton-yonetimi.md).
//
// Every route: [Origin check for writes] -> session -> RBAC (+ MFA for writes) -> per-admin rate
// limit for writes. The tenant always comes from the session (CLAUDE.md rule 7); admins and tokens
// are addressed by their own ids and looked up inside that tenant (RLS + tenant_id), so another
// tenant's id is the same 404 as an unknown one. The enrollment token is returned exactly once by
// the create call; lists, the audit log and the server log never contain it or its hash.
import {
  ADMINS_MAX,
  ConsoleAdmin,
  ConsoleAdminInvite,
  ConsoleAdminRoleInput,
  ConsoleAdminsResponse,
  ConsoleEnrollmentTokenCreated,
  ConsoleEnrollmentTokensResponse,
  ConsoleTokenCreate,
  ENROLLMENT_TOKENS_MAX,
  type ConsoleAdminProvider,
  type ConsoleDeployment,
  type LoginProvider,
} from '@sbg/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requirePermission, requireWritablePlan } from '../auth/console-session.js';
import type { ConsoleStore } from '../db/console-store.js';
import type { AdminChangeResult, AdminRow, EnrollmentTokenRow, ManageStore } from '../db/manage-store.js';
import { newEnrollmentToken } from '../lib/enrollment-token.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';

/** A sign-in provider configured on this server: its id (as on the login page) and exact issuer. */
export interface ManageProvider {
  id: LoginProvider;
  issuer: string;
}

export interface ConsoleManageDeps {
  store: ConsoleStore;
  manage: ManageStore;
  providers: readonly ManageProvider[];
  /** Public origin of the API (the managed policy's apiBaseUrl). */
  apiBaseUrl: string;
  sessionAuth: preHandlerAsyncHookHandler;
  sameOrigin: preHandlerAsyncHookHandler;
  /** Per admin: every management write. */
  writeLimiter: RateLimiter;
}

const NoQuery = z.object({}).strict();
const IdParams = z.object({ id: z.string().uuid() }).strict();
const EmptyBody = z.union([z.undefined(), z.null(), z.object({}).strict()]);

export function registerConsoleManage(app: FastifyInstance, deps: ConsoleManageDeps): void {
  const auth = deps.sessionAuth;
  const writablePlan = requireWritablePlan(deps.store);
  const deployment = (tenantId: string): ConsoleDeployment => ({ tenantId, apiBaseUrl: deps.apiBaseUrl });
  const actor = (request: FastifyRequest): string => `admin:${requireAdmin(request).adminId}`;

  const limited: preHandlerAsyncHookHandler = async function manageRateLimit(request, reply): Promise<FastifyReply | undefined> {
    const hit = deps.writeLimiter.hit(`admin:${requireAdmin(request).adminId}`);
    if (hit.allowed) return undefined;
    request.log.info({ consoleManage: 'rate_limited' }, 'console management writes limited');
    return sendError(request, reply.header('retry-after', String(hit.retryAfterSec)), 429, 'rate_limited');
  };
  const adminsWrite = { preHandler: [deps.sameOrigin, auth, requirePermission('admins:manage'), limited] };

  const providerOf = (issuer: string): ConsoleAdminProvider => deps.providers.find((p) => p.issuer === issuer)?.id ?? 'other';
  const toAdmin = (row: AdminRow, selfId: string): ConsoleAdmin =>
    ConsoleAdmin.parse({
      adminId: row.adminId,
      email: row.email,
      provider: providerOf(row.issuer),
      role: row.role,
      state: row.bound ? 'active' : 'invited',
      totp: row.totp,
      lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      self: row.adminId === selfId,
    });
  const toToken = (t: EnrollmentTokenRow) => ({
    tokenId: t.tokenId,
    createdAt: t.createdAt.toISOString(),
    expiresAt: t.expiresAt.toISOString(),
    revokedAt: t.revokedAt?.toISOString() ?? null,
    devices: t.devices,
  });

  /** Store guard -> HTTP: unknown/foreign 404, self 409, actor no longer owner 403, last owner 409. */
  const changeReply = (request: FastifyRequest, reply: FastifyReply, result: AdminChangeResult): FastifyReply => {
    if (result.ok) return reply.code(204).send();
    request.log.info({ consoleManage: result.reason }, 'console admin change rejected');
    switch (result.reason) {
      case 'not_found':
        return sendError(request, reply, 404, 'not_found');
      case 'self':
        return sendError(request, reply, 409, 'self_change');
      case 'not_owner':
        return sendError(request, reply, 403, 'forbidden');
      case 'last_owner':
        return sendError(request, reply, 409, 'last_owner');
    }
  };

  app.get('/api/v1/console/admins', { preHandler: [auth, requirePermission('admins:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!NoQuery.safeParse(request.query).success) return sendError(request, reply, 400, 'invalid_request');
    const rows = await deps.manage.listAdmins(admin.tenantId, ADMINS_MAX);
    return ConsoleAdminsResponse.parse({ admins: rows.map((r) => toAdmin(r, admin.adminId)), providers: deps.providers.map((p) => p.id) });
  });

  app.post('/api/v1/console/admins', adminsWrite, async (request, reply) => {
    const admin = requireAdmin(request);
    const body = ConsoleAdminInvite.safeParse(request.body);
    if (!body.success) return sendError(request, reply, 400, 'invalid_request');
    // Only providers configured on this server: an invite for any other issuer could never sign in.
    const provider = deps.providers.find((p) => p.id === body.data.provider);
    if (provider === undefined) return sendError(request, reply, 400, 'invalid_request');
    const result = await deps.manage.inviteAdmin(
      admin.tenantId,
      { issuer: provider.issuer, email: body.data.email.toLowerCase(), role: body.data.role },
      actor(request),
    );
    if (!result.ok) return sendError(request, reply, 409, 'conflict');
    return reply.code(201).send(toAdmin(result.admin, admin.adminId));
  });

  app.post('/api/v1/console/admins/:id/role', adminsWrite, async (request, reply) => {
    const admin = requireAdmin(request);
    const params = IdParams.safeParse(request.params);
    const body = ConsoleAdminRoleInput.safeParse(request.body);
    if (!params.success || !body.success) return sendError(request, reply, 400, 'invalid_request');
    // Lock-out guard: the CLI remains the way to change one's own role.
    if (params.data.id === admin.adminId) return changeReply(request, reply, { ok: false, reason: 'self' });
    return changeReply(request, reply, await deps.manage.changeAdminRole(admin.tenantId, admin.adminId, params.data.id, body.data.role));
  });

  app.post('/api/v1/console/admins/:id/remove', adminsWrite, async (request, reply) => {
    const admin = requireAdmin(request);
    const params = IdParams.safeParse(request.params);
    if (!params.success || !EmptyBody.safeParse(request.body).success) return sendError(request, reply, 400, 'invalid_request');
    if (params.data.id === admin.adminId) return changeReply(request, reply, { ok: false, reason: 'self' });
    return changeReply(request, reply, await deps.manage.removeAdmin(admin.tenantId, admin.adminId, params.data.id));
  });

  app.get('/api/v1/console/enrollment-tokens', { preHandler: [auth, requirePermission('tokens:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!NoQuery.safeParse(request.query).success) return sendError(request, reply, 400, 'invalid_request');
    const rows = await deps.manage.listEnrollmentTokens(admin.tenantId, ENROLLMENT_TOKENS_MAX);
    return ConsoleEnrollmentTokensResponse.parse({ deployment: deployment(admin.tenantId), tokens: rows.map(toToken) });
  });

  // ADR-0014: a new token means new enrollments, so it needs a writable plan; revoking does not.
  app.post(
    '/api/v1/console/enrollment-tokens',
    { preHandler: [deps.sameOrigin, auth, requirePermission('tokens:write'), limited, writablePlan] },
    async (request, reply) => {
      const admin = requireAdmin(request);
      const body = ConsoleTokenCreate.safeParse(request.body ?? {});
      if (!body.success) return sendError(request, reply, 400, 'invalid_request');
      const { token, hash } = newEnrollmentToken();
      const row = await deps.manage.createEnrollmentToken(admin.tenantId, hash, body.data.days, actor(request));
      // The only place the token ever leaves the server; nothing about it is logged.
      const created = ConsoleEnrollmentTokenCreated.parse({ tokenId: row.tokenId, token, expiresAt: row.expiresAt.toISOString(), deployment: deployment(admin.tenantId) });
      return reply.code(201).header('cache-control', 'no-store').send(created);
    },
  );

  app.post(
    '/api/v1/console/enrollment-tokens/:id/revoke',
    { preHandler: [deps.sameOrigin, auth, requirePermission('tokens:write'), limited] },
    async (request, reply) => {
      const admin = requireAdmin(request);
      const params = IdParams.safeParse(request.params);
      if (!params.success || !EmptyBody.safeParse(request.body).success) return sendError(request, reply, 400, 'invalid_request');
      const result = await deps.manage.revokeEnrollmentToken(admin.tenantId, params.data.id, actor(request));
      if (result === 'not_found') return sendError(request, reply, 404, 'not_found');
      if (result === 'already_revoked') return sendError(request, reply, 409, 'conflict');
      return reply.code(204).send();
    },
  );
}
