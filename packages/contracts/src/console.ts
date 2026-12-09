import { z } from 'zod';
import { DataType, DrillScenario } from './common.js';
import { Domain, EventAction, EventChannel, EventType, isHostname } from './event.js';
import { PlanName, PlanState } from './plan.js';
import { MAX_DRILL_DAYS, Policy } from './policy.js';

// Shapes exchanged between the API and the admin console SPA. The console parses every
// response with these schemas and renders all values as plain text.

export const ConsoleRole = z.enum(['owner', 'admin', 'viewer']);
export type ConsoleRole = z.infer<typeof ConsoleRole>;

export const ConsolePermission = z.enum(['events:read', 'devices:read', 'reports:read', 'compliance:read', 'audit:read', 'policy:read', 'policy:write', 'devices:write', 'siem:read', 'siem:write', 'admins:read', 'admins:manage', 'tokens:read', 'tokens:write']);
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

// MSSP multi-tenant console (docs/adr/0023-mssp-coklu-kiraci-konsolu.md). A membership is one admin
// row of the signed-in identity in one tenant; it is addressed by its ADMIN id, never a tenant id.
export const MEMBERSHIPS_MAX = 100;

export const ConsoleMembership = z
  .object({
    adminId: z.string().uuid(),
    tenantName: z.string().min(1).max(200),
    role: ConsoleRole,
    /** The membership of the current session. */
    current: z.boolean(),
  })
  .strict();
export type ConsoleMembership = z.infer<typeof ConsoleMembership>;

export const ConsoleTenants = z.object({ tenants: z.array(ConsoleMembership).max(MEMBERSHIPS_MAX) }).strict();
export type ConsoleTenants = z.infer<typeof ConsoleTenants>;

export const ConsoleSwitchInput = z.object({ adminId: z.string().uuid() }).strict();
export type ConsoleSwitchInput = z.infer<typeof ConsoleSwitchInput>;

/** Window of the per-tenant event counts on the customer overview. */
export const MSSP_OVERVIEW_DAYS = 7;

/** Aggregates of one tenant: numbers only, no event, device or user detail. */
export const ConsoleMsspSummary = z
  .object({
    planState: PlanState,
    plan: PlanName.nullable(),
    seatLimit: z.number().int().min(1).nullable(),
    /** Users holding a seat (same definition as the plan / seat logic, ADR-0014). */
    activeSeats: z.number().int().min(0),
    /** Events of the last MSSP_OVERVIEW_DAYS days by type (drill and heartbeat excluded). */
    eventsByType: z.partialRecord(EventType, z.number().int().min(0)),
    /** Newest event (drill and heartbeat excluded) within the retention period. */
    lastEventAt: z.string().datetime().nullable(),
  })
  .strict();
export type ConsoleMsspSummary = z.infer<typeof ConsoleMsspSummary>;

export const ConsoleMsspRow = ConsoleMembership.extend({
  /** null when the role in that tenant may not read events and devices. */
  summary: ConsoleMsspSummary.nullable(),
}).strict();
export type ConsoleMsspRow = z.infer<typeof ConsoleMsspRow>;

export const ConsoleMsspOverview = z
  .object({ days: z.literal(MSSP_OVERVIEW_DAYS), rows: z.array(ConsoleMsspRow).max(MEMBERSHIPS_MAX) })
  .strict();
export type ConsoleMsspOverview = z.infer<typeof ConsoleMsspOverview>;

// Console TOTP second factor (docs/adr/0007-konsol-totp-2fa.md).
export const ConsoleMfaStatus = z
  .object({
    /** A confirmed authenticator exists for this admin. */
    enrolled: z.boolean(),
    /** The current session is MFA-backed (IdP amr/flag or a TOTP step-up). */
    sessionMfa: z.boolean(),
    /** Enrollment is possible now: not enrolled and the login is fresh. */
    canEnroll: z.boolean(),
    recoveryCodesLeft: z.number().int().min(0).max(10),
  })
  .strict();
export type ConsoleMfaStatus = z.infer<typeof ConsoleMfaStatus>;

export const ConsoleMfaSetup = z
  .object({
    secret: z.string().regex(/^[A-Z2-7]{32}$/),
    otpauthUri: z.string().startsWith('otpauth://totp/').max(512),
  })
  .strict();
export type ConsoleMfaSetup = z.infer<typeof ConsoleMfaSetup>;

export const MfaCode = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
export type MfaCode = z.infer<typeof MfaCode>;

export const MfaVerifyInput = z.union([MfaCode, z.object({ recoveryCode: z.string().min(10).max(32) }).strict()]);
export type MfaVerifyInput = z.infer<typeof MfaVerifyInput>;

export const ConsoleMfaConfirmed = z
  .object({ recoveryCodes: z.array(z.string().regex(/^[a-z2-7]{5}-[a-z2-7]{5}$/)).length(10) })
  .strict();
export type ConsoleMfaConfirmed = z.infer<typeof ConsoleMfaConfirmed>;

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
    counts: z.partialRecord(DataType, z.number().int().min(0).max(10000)).optional(),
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
export const PolicySection = z.enum(['mode', 'dlp', 'password', 'phishing', 'clickfix', 'bec', 'drill', 'privacyNoticeUrl']);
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
  if (p.drill !== undefined) {
    const span = Date.parse(p.drill.endsAt) - Date.parse(p.drill.startsAt);
    if (!(span > 0 && span <= MAX_DRILL_DAYS * 86_400_000)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['drill', 'endsAt'], message: 'invalid campaign span' });
    }
    if (new Set(p.drill.scenarios).size !== p.drill.scenarios.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['drill', 'scenarios'], message: 'duplicate scenario' });
    }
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

/**
 * Device health from the last heartbeat (S4-02; thresholds chosen 2026-11-24). The extension
 * sends a heartbeat every minute while the browser runs, so "quiet" usually means the browser is
 * closed; "stale" (no contact for 72 h) is the "extension may be disabled/removed" warning.
 * A device that never sent events counts from its enrollment.
 */
export const DEVICE_ACTIVE_MS = 15 * 60_000;
export const DEVICE_STALE_MS = 72 * 60 * 60_000;
export const DeviceHealth = z.enum(['stale', 'quiet', 'active', 'revoked']);
export type DeviceHealth = z.infer<typeof DeviceHealth>;

export function deviceHealth(d: { lastSeenAt: Date | null; enrolledAt: Date; revokedAt: Date | null }, now: number): DeviceHealth {
  if (d.revokedAt !== null) return 'revoked';
  const age = now - (d.lastSeenAt ?? d.enrolledAt).getTime();
  if (age < DEVICE_ACTIVE_MS) return 'active';
  if (age < DEVICE_STALE_MS) return 'quiet';
  return 'stale';
}

export const ConsoleDevice = z
  .object({
    id: z.string().uuid(),
    userEmail: z.string().max(254).nullable(),
    browser: z.enum(['chrome', 'edge', 'other']),
    browserVersion: z.string().max(32),
    extensionVersion: z.string().max(32),
    os: z.string().max(32),
    enrolledAt: z.string().datetime(),
    lastSeenAt: z.string().datetime().nullable(),
    health: DeviceHealth,
  })
  .strict();
export type ConsoleDevice = z.infer<typeof ConsoleDevice>;

export const DEVICES_PAGE_MAX = 500;
export const DEVICES_PAGE_DEFAULT = 100;

/**
 * Where the next page of devices starts: the last device of this page in list order (not revoked
 * first, then longest without contact, then id). afterTs carries the server's microseconds.
 */
export const DevicesCursor = z.object({ afterRevoked: z.boolean(), afterTs: z.string().datetime(), afterId: z.string().uuid() }).strict();
export type DevicesCursor = z.infer<typeof DevicesCursor>;

export const ConsoleDevicesResponse = z
  .object({
    devices: z.array(ConsoleDevice).max(DEVICES_PAGE_MAX),
    /** Counts over ALL devices of the tenant (not just this page). */
    summary: z.partialRecord(DeviceHealth, z.number().int().min(0)),
    /** null on the last page. */
    next: DevicesCursor.nullable(),
  })
  .strict();
export type ConsoleDevicesResponse = z.infer<typeof ConsoleDevicesResponse>;

// Audit log (PRD F8): the tenant's append-only, hash-chained record of console/operator actions.
export const AUDIT_PAGE_MAX = 200;

export const ConsoleAuditEntry = z
  .object({
    seq: z.number().int().min(1),
    ts: z.string().datetime(),
    /** admin: a console admin (email if still known); operator: the server CLI; other: anything else. */
    actorKind: z.enum(['admin', 'operator', 'other']),
    actorEmail: z.string().max(254).nullable(),
    action: z.string().max(64),
    target: z.string().max(255),
  })
  .strict();
export type ConsoleAuditEntry = z.infer<typeof ConsoleAuditEntry>;

export const ConsoleAuditResponse = z
  .object({
    entries: z.array(ConsoleAuditEntry).max(AUDIT_PAGE_MAX),
    next: z.object({ beforeSeq: z.number().int().min(1) }).strict().nullable(),
    /** Result of verifying the whole hash chain of the tenant: null = intact, else the first bad seq. */
    chainBrokenAt: z.number().int().min(1).nullable(),
  })
  .strict();
export type ConsoleAuditResponse = z.infer<typeof ConsoleAuditResponse>;

// Browser extensions seen on the tenant's devices (PRD F7/F8), one row per extension id.
/** Risk score thresholds shared by the console and the Shadow AI report. */
export const EXTENSION_RISK_HIGH = 70;
export const EXTENSION_RISK_MEDIUM = 40;
export const EXTENSIONS_PAGE_MAX = 500;

export const ConsoleExtension = z
  .object({
    extId: z.string().max(64),
    name: z.string().max(128),
    /** Most recently reported version. */
    version: z.string().max(32),
    installType: z.string().max(32),
    /** 0-100, null when not scored. */
    risk: z.number().int().min(0).max(100).nullable(),
    devices: z.number().int().min(0),
    permissions: z.array(z.string().max(128)).max(100),
    lastSeenAt: z.string().datetime(),
  })
  .strict();
export type ConsoleExtension = z.infer<typeof ConsoleExtension>;

export const ConsoleExtensionsResponse = z
  .object({
    extensions: z.array(ConsoleExtension).max(EXTENSIONS_PAGE_MAX),
    /** More extensions exist than were returned (highest risk first). */
    truncated: z.boolean(),
  })
  .strict();
export type ConsoleExtensionsResponse = z.infer<typeof ConsoleExtensionsResponse>;

// Drill results (ADR-0013): device counts per campaign and scenario only, never who.
export const ConsoleDrillRow = z
  .object({
    campaign: z.string().uuid(),
    scenario: DrillScenario,
    /** First drill event of the campaign (≈ start). */
    firstSeen: z.string().datetime(),
    shown: z.number().int().min(0),
    failed: z.number().int().min(0),
    closed: z.number().int().min(0),
  })
  .strict();
export type ConsoleDrillRow = z.infer<typeof ConsoleDrillRow>;
export const ConsoleDrillsResponse = z.object({ rows: z.array(ConsoleDrillRow).max(200) }).strict();
export type ConsoleDrillsResponse = z.infer<typeof ConsoleDrillsResponse>;

export const ApiError = z.object({ error: z.string().max(64), requestId: z.string().max(64) }).strict();
export type ApiError = z.infer<typeof ApiError>;
