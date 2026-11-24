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
  DEVICES_PAGE_MAX,
  DeviceHealth,
  ConsolePolicyHistory,
  ConsoleMe,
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
import { requireAdmin, requirePermission } from '../auth/console-session.js';
import { permissionsOf } from '../auth/rbac.js';
import type { ConsoleStore, EventRow } from '../db/console-store.js';
import { sendError } from '../lib/errors.js';

export interface ConsoleDeps {
  store: ConsoleStore;
  sessionAuth: preHandlerAsyncHookHandler;
  sameOrigin: preHandlerAsyncHookHandler;
}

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

const DevicesQuery = z.object({ health: DeviceHealth.optional() }).strict();

const AuditQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_MAX).default(50),
    beforeSeq: z.coerce.number().int().min(1).optional(),
  })
  .strict();

const NoQuery = z.object({}).strict();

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

  app.get('/api/v1/console/me', { preHandler: auth }, async (request) => {
    const admin = requireAdmin(request);
    return ConsoleMe.parse({ email: admin.email, role: admin.role, mfa: admin.mfa, permissions: permissionsOf(admin.role) });
  });

  app.get('/api/v1/console/events', { preHandler: [auth, requirePermission('events:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const q = EventsQuery.safeParse(request.query);
    if (!q.success) return sendError(request, reply, 400, 'invalid_request');
    const { limit, type, beforeTs, beforeId } = q.data;
    const rows = await deps.store.listEvents(admin.tenantId, {
      limit: limit + 1,
      ...(type !== undefined ? { type } : {}),
      ...(beforeTs !== undefined && beforeId !== undefined ? { before: { ts: beforeTs, id: beforeId } } : {}),
    });
    const page = rows.slice(0, limit).map(toConsoleEvent);
    const last = page[page.length - 1];
    const next = rows.length > limit && last !== undefined ? { beforeTs: last.ts, beforeId: last.id } : null;
    // Parsing the response guarantees nothing outside the console contract is sent.
    return ConsoleEventsResponse.parse({ events: page, next });
  });

  app.get('/api/v1/console/devices', { preHandler: [auth, requirePermission('devices:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const q = DevicesQuery.safeParse(request.query);
    if (!q.success) return sendError(request, reply, 400, 'invalid_request');
    const list = await deps.store.listDevices(admin.tenantId, {
      limit: DEVICES_PAGE_MAX + 1,
      ...(q.data.health !== undefined ? { health: q.data.health } : {}),
    });
    const page = list.devices.slice(0, DEVICES_PAGE_MAX);
    return ConsoleDevicesResponse.parse({
      devices: page.map((d) => ({ ...d, enrolledAt: d.enrolledAt.toISOString(), lastSeenAt: d.lastSeenAt?.toISOString() ?? null })),
      summary: list.summary,
      truncated: list.devices.length > DEVICES_PAGE_MAX,
    });
  });

  app.get('/api/v1/console/audit', { preHandler: [auth, requirePermission('audit:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const q = AuditQuery.safeParse(request.query);
    if (!q.success) return sendError(request, reply, 400, 'invalid_request');
    const { limit, beforeSeq } = q.data;
    const rows = await deps.store.listAudit(admin.tenantId, { limit: limit + 1, ...(beforeSeq !== undefined ? { beforeSeq } : {}) });
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return ConsoleAuditResponse.parse({
      entries: page.map((r) => ({
        seq: r.seq,
        ts: r.ts.toISOString(),
        actorKind: auditActorKind(r.actor),
        actorEmail: r.actorEmail,
        action: r.action,
        target: r.target,
      })),
      next: rows.length > limit && last !== undefined ? { beforeSeq: last.seq } : null,
      chainBrokenAt: await deps.store.auditChainBrokenAt(admin.tenantId),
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
    { preHandler: [deps.sameOrigin, auth, requirePermission('policy:write')] },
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
