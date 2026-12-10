import { z } from 'zod';

export const DeviceInfo = z
  .object({
    browser: z.enum(['chrome', 'edge', 'other']),
    browserVersion: z.string().max(32),
    extensionVersion: z.string().max(32),
    os: z.string().max(32),
    userEmail: z.string().email().max(254).optional(),
  })
  .strict();
export type DeviceInfo = z.infer<typeof DeviceInfo>;

/**
 * ADR-0030: the versions a device runs now, sent as request headers with every event batch so the
 * console does not keep showing the versions from the day of enrolment. Headers, not event
 * fields: a server that does not know them ignores them instead of rejecting the batch.
 */
export const VERSION_HEADERS = { extension: 'x-sbg-ext-version', browser: 'x-sbg-browser-version' } as const;
export const ReportedVersion = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
export const DeviceVersions = z
  .object({ extensionVersion: ReportedVersion.optional(), browserVersion: ReportedVersion.optional() })
  .strict();
export type DeviceVersions = z.infer<typeof DeviceVersions>;

export const EnrollRequest = z
  .object({
    tenantId: z.string().uuid(),
    enrollmentToken: z.string().min(16).max(256),
    deviceInfo: DeviceInfo,
  })
  .strict();
export type EnrollRequest = z.infer<typeof EnrollRequest>;

export const EnrollResponse = z
  .object({
    deviceId: z.string().uuid(),
    deviceSecret: z.string().min(32).max(256),
  })
  .strict();
export type EnrollResponse = z.infer<typeof EnrollResponse>;

export const PolicyResponse = z.object({ etag: z.string().max(128), policy: z.unknown() }).strict();
export type PolicyResponse = z.infer<typeof PolicyResponse>;

export const Blocklist = z
  .object({ version: z.string().max(64), domains: z.array(z.string().max(253)).max(50_000) })
  .strict();
export type Blocklist = z.infer<typeof Blocklist>;

/** Canonical string signed by the device: METHOD|PATH|TS|SHA256_HEX(BODY) */
export function canonicalRequest(method: string, path: string, ts: string, bodySha256Hex: string): string {
  return `${method.toUpperCase()}|${path}|${ts}|${bodySha256Hex}`;
}

export const CLOCK_SKEW_MS = 5 * 60 * 1000;
