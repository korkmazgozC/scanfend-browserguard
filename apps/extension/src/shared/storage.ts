// Typed, Zod-validated access to chrome.storage.local. Anything that fails to parse is
// treated as absent (CLAUDE.md rule 8). Only the service worker writes these keys.
import { Blocklist, DrillScenario, Event, Policy } from '@sbg/contracts';
import { z } from 'zod';
import { SENT_LOG_MAX, SentItem } from './messages.js';

export const DeviceCreds = z
  .object({
    deviceId: z.string().uuid(),
    deviceSecret: z.string().min(32).max(256),
    apiBaseUrl: z.string().url(),
    tenantId: z.string().uuid(),
  })
  .strict();
export type DeviceCreds = z.infer<typeof DeviceCreds>;

export const StoredPolicy = z.object({ policy: Policy, etag: z.string().max(128) }).strict();

export const FlushState = z.object({ failures: z.number().int().min(0), backoffUntil: z.number() }).strict();

const B64 = z.string().max(128);

/** ADR-0013: this device's drill for the current campaign (one drill and one outcome at most). */
export const DrillState = z
  .object({
    campaign: z.string().uuid(),
    /** Epoch ms; Number.MAX_SAFE_INTEGER = never (the window was already over). */
    dueAt: z.number().int(),
    scenario: DrillScenario.optional(),
    outcome: z.enum(['failed', 'closed']).optional(),
  })
  .strict();
export type DrillState = z.infer<typeof DrillState>;

const SCHEMAS = {
  device: DeviceCreds,
  policy: StoredPolicy,
  queue: z.array(Event).max(10_000),
  flushState: FlushState,
  /** ADR-0028: the last events that were sent, for the options page. Never sent anywhere. */
  sentLog: z.array(SentItem).max(SENT_LOG_MAX),
  /** Failed enrollments so far and when the next attempt is allowed. */
  enrollState: FlushState,
  blocklist: Blocklist,
  pwSalt: B64,
  pwHashes: z.array(B64).max(5),
  aiVisits: z.record(z.string().max(64), z.number()),
  welcomeShown: z.boolean(),
  drill: DrillState,
  /** Epoch ms of the last boot heartbeat / inventory snapshot (de-duplicates bursts of wake-ups). */
  lastBootAt: z.number(),
  lastInventoryAt: z.number(),
  /** ADR-0009: per-device HMAC key and digests of remembered web mail sender domains. */
  becKey: B64,
  becKnown: z.array(z.object({ e: z.string().max(24), n: z.array(z.string().max(24)).max(200), m: z.string().max(24).optional() }).strict()).max(1000),
  /** Personal mode (ADR-0015): policy chosen on the options page; ignored while managed. */
  localPolicy: Policy,
  /** Personal mode: hosts where the user chose to keep using a reused password. Ignored while managed. */
  pwKeptSites: z.array(z.string().min(1).max(253)).max(500),
  /** Whether managed configuration was present at the last check (storage.managed is slow when cold). */
  managedMode: z.boolean(),
  /** Dev builds only: stands in for storage.managed (ROADMAP S1-06). */
  devManagedConfig: z.unknown(),
} as const;

export type StorageKey = keyof typeof SCHEMAS;
export type StorageValue<K extends StorageKey> = z.infer<(typeof SCHEMAS)[K]>;

export async function getItem<K extends StorageKey>(key: K): Promise<StorageValue<K> | undefined> {
  const raw: Record<string, unknown> = await chrome.storage.local.get(key);
  const parsed = SCHEMAS[key].safeParse(raw[key]);
  return parsed.success ? (parsed.data as StorageValue<K>) : undefined;
}

export async function setItem<K extends StorageKey>(key: K, value: StorageValue<K>): Promise<void> {
  await chrome.storage.local.set({ [key]: value });
}

export async function removeItem(key: StorageKey): Promise<void> {
  await chrome.storage.local.remove(key);
}
