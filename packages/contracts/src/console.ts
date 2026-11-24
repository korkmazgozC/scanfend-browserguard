import { z } from 'zod';
import { DataType } from './common.js';
import { Domain, EventAction, EventChannel, EventType } from './event.js';
import { Policy } from './policy.js';

// Shapes exchanged between the API and the admin console SPA. The console parses every
// response with these schemas and renders all values as plain text.

export const ConsoleRole = z.enum(['owner', 'admin', 'viewer']);
export type ConsoleRole = z.infer<typeof ConsoleRole>;

export const ConsolePermission = z.enum(['events:read', 'policy:read', 'policy:write', 'admins:manage']);
export type ConsolePermission = z.infer<typeof ConsolePermission>;

export const ConsoleProviders = z.object({ providers: z.array(z.enum(['entra', 'google', 'generic'])).max(3) }).strict();
export type ConsoleProviders = z.infer<typeof ConsoleProviders>;

export const ConsoleMe = z
  .object({
    email: z.string().max(254),
    role: ConsoleRole,
    mfa: z.boolean(),
    permissions: z.array(ConsolePermission),
  })
  .strict();
export type ConsoleMe = z.infer<typeof ConsoleMe>;

/** An Event as shown in the console: no extension list (only its size) plus the device user. */
export const ConsoleEvent = z
  .object({
    id: z.string().uuid(),
    type: EventType,
    ts: z.string().datetime(),
    userEmail: z.string().max(254).nullable(),
    domain: Domain.optional(),
    aiTool: z.string().max(64).optional(),
    action: EventAction.optional(),
    channel: EventChannel.optional(),
    counts: z.record(DataType, z.number().int().min(0).max(10000)).optional(),
    overrideReason: z.string().max(200).optional(),
    fileMeta: z.object({ ext: z.string().max(10), sizeKb: z.number().int().min(0) }).strict().optional(),
    extensionCount: z.number().int().min(0).optional(),
    errorCode: z.string().max(64).optional(),
  })
  .strict();
export type ConsoleEvent = z.infer<typeof ConsoleEvent>;

export const EventsCursor = z.object({ beforeTs: z.string().datetime(), beforeId: z.string().uuid() }).strict();
export type EventsCursor = z.infer<typeof EventsCursor>;

export const ConsoleEventsResponse = z
  .object({ events: z.array(ConsoleEvent).max(200), next: EventsCursor.nullable() })
  .strict();
export type ConsoleEventsResponse = z.infer<typeof ConsoleEventsResponse>;

export const ConsolePolicyResponse = z
  .object({ version: z.number().int().min(0), policy: Policy, updatedAt: z.string().datetime().nullable() })
  .strict();
export type ConsolePolicyResponse = z.infer<typeof ConsolePolicyResponse>;

export const ConsolePolicyUpdate = z.object({ expectedVersion: z.number().int().min(0), policy: Policy }).strict();
export type ConsolePolicyUpdate = z.infer<typeof ConsolePolicyUpdate>;

export const ApiError = z.object({ error: z.string().max(64), requestId: z.string().max(64) }).strict();
export type ApiError = z.infer<typeof ApiError>;
