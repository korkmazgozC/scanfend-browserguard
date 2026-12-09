// Console data routes. Every route: session preHandler -> RBAC preHandler; tenant from session.
import { AI_CATALOG } from '@sbg/ai-catalog';
import {
  AUDIT_PAGE_MAX,
  ConsoleAuditResponse,
  ConsoleExtensionsResponse,
  EXTENSIONS_PAGE_MAX,
  ConsoleDevicesResponse,
  ConsoleDrillsResponse,
  ConsoleEventsResponse,
  DEVICES_PAGE_DEFAULT,
  DEVICES_PAGE_MAX,
  DeviceHealth,
  ConsolePolicyHistory,
  ConsoleMe,
  ConsolePlan,
  PLAN_GRACE_MS,
  planState,
  seatAllowance,
  ConsolePolicyResponse,
  ConsolePolicySaved,
  ConsolePolicyUpdate,
  DEFAULT_POLICY,
  EventType,
  Policy,
  type ConsoleEvent,
  type Event,
} from '@sbg/contracts';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requirePermission, requireWritablePlan } from '../auth/console-session.js';
import { can, permissionsOf } from '../auth/rbac.js';
import type { ConsoleStore, EventRow } from '../db/console-store.js';
import { sendError } from '../lib/errors.js';

export interface ConsoleDeps {
  store: ConsoleStore;
  sessionAuth: preHandlerAsyncHookHandler;
  sameOrigin: preHandlerAsyncHookHandler;
  now: () => number;
}

/** audit_log_verify() scans the tenant's whole chain: its result is reused for this long. */
export const AUDIT_VERIFY_TTL_MS = 60_000;

const AI_CATALOG_KEYS = new Set(AI_CATALOG.map((t) => t.key));

const EventsQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    type: EventType.optional(),
    beforeTs: z.string().datetime().optional(),
    beforeId: z.string().uuid().optional(),
  })
  .strict()
  .refine((q) => (q.beforeTs === undefined) === (q.beforeId === undefined), 'cursor needs beforeTs and beforeId');

const DevicesQuery = z
  .object({
    health: DeviceHealth.optional(),
    limit: z.coerce.number().int().min(1).max(DEVICES_PAGE_MAX).default(DEVICES_PAGE_DEFAULT),
    afterRevoked: z.enum(['true', 'false']).optional(),
    afterTs: z.string().datetime().optional(),
    afterId: z.string().uuid().optional(),
  })
  .strict()
  .refine(
    (q) => (q.afterRevoked === undefined) === (q.afterTs === undefined) && (q.afterTs === undefined) === (q.afterId === undefined),
    'cursor needs afterRevoked, afterTs and afterId',
  );

const AuditQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_MAX).default(50),
    beforeSeq: z.coerce.number().int().min(1).optional(),
  })
  .strict();

const NoQuery = z.object({}).strict();
const DeviceParams = z.object({ id: z.string().uuid() }).strict();

/** Kind of an audit actor: "admin:<id>" (console), "operator" (server CLI) or anything else. */
export function auditActorKind(actor: string): 'admin' | 'operator' | 'other' {
  if (actor === 'operator') return 'operator';
  return actor.startsWith('admin:') ? 'admin' : 'other';
}

export function toConsoleEvent(row: EventRow): ConsoleEvent {
  const { extensions, ...rest }: Event = row.event;
  const out: ConsoleEvent = { ...rest, userEmail: row.userEmail };
  if (extensions !== undefined) out.extensionCount = extensions.length;
  return out;
}

export function registerConsole(app: FastifyInstance, deps: ConsoleDeps): void {
  const auth = deps.sessionAuth;
  const writablePlan = requireWritablePlan(deps.store);
  // Per tenant: paging through the audit log (or a loop of requests) verifies the chain once a minute.
  const verified = new Map<string, { at: number; brokenAt: number | null }>();
  const chainBrokenAt = async (tenantId: string): Promise<number | null> => {
    const t = deps.now();
    const hit = verified.get(tenantId);
    if (hit !== undefined && t - hit.at < AUDIT_VERIFY_TTL_MS) return hit.brokenAt;
    const brokenAt = await deps.store.auditChainBrokenAt(tenantId);
    if (verified.size >= 10_000) verified.clear();
    verified.set(tenantId, { at: t, brokenAt });
    return brokenAt;
  };

  app.get('/api/v1/console/me', { preHandler: auth }, async (request) => {
    const admin = requireAdmin(request);
    return ConsoleMe.parse({ email: admin.email, role: admin.role, mfa: admin.mfa, permissions: permissionsOf(admin.role) });
  });

  app.get('/api/v1/console/events', { preHandler: [auth, requirePermission('events:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const q = EventsQuery.safeParse(request.query);
    if (!q.success) return sendError(request, reply, 400, 'invalid_request');
    const { limit, type, beforeTs, beforeId } = q.data;
    const page = await deps.store.listEvents(admin.tenantId, {
      limit,
      ...(type !== undefined ? { type } : {}),
      ...(beforeTs !== undefined && beforeId !== undefined ? { before: { ts: beforeTs, id: beforeId } } : {}),
    });
    const next = page.next === null ? null : { beforeTs: page.next.ts, beforeId: page.next.id };
    // Parsing the response guarantees nothing outside the console contract is sent.
    return ConsoleEventsResponse.parse({ events: page.rows.map(toConsoleEvent), next });
  });

  app.get('/api/v1/console/devices', { preHandler: [auth, requirePermission('devices:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const q = DevicesQuery.safeParse(request.query);
    if (!q.success) return sendError(request, reply, 400, 'invalid_request');
    const { health, limit, afterRevoked, afterTs, afterId } = q.data;
    const list = await deps.store.listDevices(admin.tenantId, {
      limit,
      ...(health !== undefined ? { health } : {}),
      ...(afterRevoked !== undefined && afterTs !== undefined && afterId !== undefined
        ? { after: { revoked: afterRevoked === 'true', contact: afterTs, id: afterId } }
        : {}),
    });
    return ConsoleDevicesResponse.parse({
      devices: list.devices.map((d) => ({ ...d, enrolledAt: d.enrolledAt.toISOString(), lastSeenAt: d.lastSeenAt?.toISOString() ?? null })),
      summary: list.summary,
      next: list.next === null ? null : { afterRevoked: list.next.revoked, afterTs: list.next.contact, afterId: list.next.id },
    });
  });

  // ADR-0014: plan, seat limit and the device count it is measured against.
  app.get('/api/v1/console/plan', { preHandler: [auth, requirePermission('devices:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!NoQuery.safeParse(request.query).success) return sendError(request, reply, 400, 'invalid_request');
    const { plan, activeSeats, now } = await deps.store.planInfo(admin.tenantId);
    return ConsolePlan.parse({
      state: planState(plan, now.getTime()),
      plan: plan?.name ?? null,
      seatLimit: plan?.seatLimit ?? null,
      seatAllowance: plan === null ? null : seatAllowance(plan.seatLimit),
      activeSeats,
      startsAt: plan?.startsAt.toISOString() ?? null,
      endsAt: plan?.endsAt.toISOString() ?? null,
      graceEndsAt: plan === null ? null : new Date(plan.endsAt.getTime() + PLAN_GRACE_MS).toISOString(),
    });
  });

  // ADR-0014: revoking frees the seat; the device's signature is refused from now on (401) and
  // the extension falls back to local protection with its last policy. Allowed after expiry too.
  app.post(
    '/api/v1/console/devices/:id/revoke',
    { preHandler: [deps.sameOrigin, auth, requirePermission('devices:write')] },
    async (request, reply) => {
      const admin = requireAdmin(request);
      const params = DeviceParams.safeParse(request.params);
      if (!params.success) return sendError(request, reply, 400, 'invalid_request');
      const ok = await deps.store.revokeDevice(admin.tenantId, params.data.id, `admin:${admin.adminId}`);
      if (!ok) return sendError(request, reply, 404, 'not_found');
      return reply.code(204).send();
    },
  );

  app.get('/api/v1/console/audit', { preHandler: [auth, requirePermission('audit:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const q = AuditQuery.safeParse(request.query);
    if (!q.success) return sendError(request, reply, 400, 'invalid_request');
    const { limit, beforeSeq } = q.data;
    const rows = await deps.store.listAudit(admin.tenantId, { limit: limit + 1, ...(beforeSeq !== undefined ? { beforeSeq } : {}) });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    // ADR-0024: who the admins are and which role each holds is not for viewers. They still see
    // what happened and when.
    const names = can(admin.role, 'admins:read');
    return ConsoleAuditResponse.parse({
      entries: page.map((r) => ({
        seq: r.seq,
        ts: r.ts.toISOString(),
        actorKind: auditActorKind(r.actor),
        actorEmail: names ? r.actorEmail : null,
        action: r.action,
        target: names || !r.action.startsWith('admin.') ? r.target : '',
      })),
      next: rows.length > limit && last !== undefined ? { beforeSeq: last.seq } : null,
      chainBrokenAt: await chainBrokenAt(admin.tenantId),
    });
  });

  // ADR-0013: drill results are device counts per campaign and scenario, never who.
  app.get('/api/v1/console/drills', { preHandler: [auth, requirePermission('reports:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!NoQuery.safeParse(request.query).success) return sendError(request, reply, 400, 'invalid_request');
    const rows = await deps.store.drillResults(admin.tenantId);
    return ConsoleDrillsResponse.parse({ rows: rows.slice(0, 200).map((r) => ({ ...r, firstSeen: r.firstSeen.toISOString() })) });
  });

  // Extension inventory is device data: same permission as the device list.
  app.get('/api/v1/console/extensions', { preHandler: [auth, requirePermission('devices:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!NoQuery.safeParse(request.query).success) return sendError(request, reply, 400, 'invalid_request');
    const rows = await deps.store.listExtensions(admin.tenantId, EXTENSIONS_PAGE_MAX + 1);
    return ConsoleExtensionsResponse.parse({
      extensions: rows.slice(0, EXTENSIONS_PAGE_MAX).map((r) => ({ ...r, lastSeenAt: r.lastSeenAt.toISOString() })),
      truncated: rows.length > EXTENSIONS_PAGE_MAX,
    });
  });

  app.get('/api/v1/console/policy', { preHandler: [auth, requirePermission('policy:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const stored = await deps.store.getPolicy(admin.tenantId);
    if (stored === null) return ConsolePolicyResponse.parse({ version: 0, policy: DEFAULT_POLICY, updatedAt: null, updatedBy: null });
    const policy = Policy.safeParse(stored.body);
    if (!policy.success) {
      request.log.error({ policyInvalid: true }, 'stored policy failed validation');
      return sendError(request, reply, 500, 'internal_error');
    }
    return ConsolePolicyResponse.parse({
      version: stored.version,
      policy: policy.data,
      updatedAt: stored.updatedAt.toISOString(),
      updatedBy: stored.updatedBy,
    });
  });

  app.get('/api/v1/console/policy/history', { preHandler: [auth, requirePermission('policy:read')] }, async (request) => {
    const admin = requireAdmin(request);
    const entries = await deps.store.policyHistory(admin.tenantId, 50);
    return ConsolePolicyHistory.parse({ entries: entries.map((e) => ({ ...e, ts: e.ts.toISOString() })) });
  });

  app.put(
    '/api/v1/console/policy',
    { preHandler: [deps.sameOrigin, auth, requirePermission('policy:write'), writablePlan] },
    async (request, reply) => {
      const admin = requireAdmin(request);
      const body = ConsolePolicyUpdate.safeParse(request.body);
      if (!body.success) return sendError(request, reply, 400, 'invalid_request');
      const unknownTool = body.data.policy.dlp.allowedAiTools.some((k) => !AI_CATALOG_KEYS.has(k));
      if (unknownTool) return sendError(request, reply, 400, 'invalid_request');
      const result = await deps.store.updatePolicy(admin.tenantId, body.data.expectedVersion, body.data.policy, `admin:${admin.adminId}`);
      if (!result.ok) return sendError(request, reply, 409, 'conflict');
      return ConsolePolicySaved.parse({ version: result.version, changes: result.changes });
    },
  );
}
