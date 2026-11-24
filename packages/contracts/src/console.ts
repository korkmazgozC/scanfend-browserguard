import { z } from 'zod';
import { DataType } from './common.js';
import { Domain, EventAction, EventChannel, EventType, isHostname } from './event.js';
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
  .object({
    version: z.number().int().min(0),
    policy: Policy,
    updatedAt: z.string().datetime().nullable(),
    /** E-mail of the admin who saved this version; null for the default or a removed admin. */
    updatedBy: z.string().max(254).nullable(),
  })
  .strict();
export type ConsolePolicyResponse = z.infer<typeof ConsolePolicyResponse>;

/** Top-level policy sections an admin can change; recorded in the audit log per version. */
export const PolicySection = z.enum(['mode', 'dlp', 'password', 'phishing', 'clickfix', 'privacyNoticeUrl']);
export type PolicySection = z.infer<typeof PolicySection>;

/** Policy as written from the console: domain lists must be bare hostnames, https notice URL. */
export const PolicyInput = Policy.superRefine((p, ctx) => {
  for (const [key, list] of [['idpDomains', p.password.idpDomains], ['allowDomains', p.password.allowDomains]] as const) {
    list.forEach((d, i) => {
      if (!isHostname(d)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['password', key, i], message: 'invalid domain' });
    });
    if (new Set(list).size !== list.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['password', key], message: 'duplicate domain' });
  }
  if (p.password.enabled && p.password.idpDomains.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['password', 'idpDomains'], message: 'at least one IdP domain' });
  }
  if (p.privacyNoticeUrl !== undefined && !p.privacyNoticeUrl.startsWith('https://')) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['privacyNoticeUrl'], message: 'https required' });
  }
});

export const ConsolePolicyUpdate = z.object({ expectedVersion: z.number().int().min(0), policy: PolicyInput }).strict();

/** PUT /console/policy response; changes = [] means nothing changed and no version was created. */
export const ConsolePolicySaved = z.object({ version: z.number().int().min(0), changes: z.array(PolicySection) }).strict();
export type ConsolePolicySaved = z.infer<typeof ConsolePolicySaved>;

export const ConsolePolicyHistory = z
  .object({
    entries: z
      .array(
        z
          .object({
            version: z.number().int().min(1),
            ts: z.string().datetime(),
            actor: z.string().max(254).nullable(),
            changes: z.array(PolicySection),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();
export type ConsolePolicyHistory = z.infer<typeof ConsolePolicyHistory>;

/** Sections whose content differs (order-insensitive canonical JSON comparison). */
export function changedSections(prev: Policy, next: Policy): PolicySection[] {
  const canon = (v: unknown): string =>
    JSON.stringify(v, (_k, val: unknown) =>
      val !== null && typeof val === 'object' && !Array.isArray(val)
        ? Object.fromEntries(Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
        : val,
    ) ?? 'undefined';
  return PolicySection.options.filter((k) => canon(prev[k]) !== canon(next[k]));
}
export type ConsolePolicyUpdate = z.infer<typeof ConsolePolicyUpdate>;

export const ApiError = z.object({ error: z.string().max(64), requestId: z.string().max(64) }).strict();
export type ApiError = z.infer<typeof ApiError>;
