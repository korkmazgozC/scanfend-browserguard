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
