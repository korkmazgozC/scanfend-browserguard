import { z } from 'zod';
import { DataType, DrillOutcome, DrillScenario } from './common.js';

// The ONLY event shape that may leave the device. Adding a field requires an ADR.
export const EventType = z.enum([
  'dlp',
  'ai_usage',
  'password_reuse',
  'phishing_block',
  'phishing_warn',
  'clickfix',
  /** IBAN-change fraud warning in web mail (ADR-0009). */
  'bec_warn',
  /** Embedded phishing / ClickFix drill (ADR-0013). */
  'drill',
  'extension_inventory',
  'heartbeat',
  'error',
]);
export type EventType = z.infer<typeof EventType>;

export const EventAction = z.enum(['monitor', 'warn', 'warn_override', 'mask', 'block']);
export type EventAction = z.infer<typeof EventAction>;
export const EventChannel = z.enum(['paste', 'submit', 'file', 'drop', 'clipboard_write', 'page', 'navigation', 'copy']);
export type EventChannel = z.infer<typeof EventChannel>;

export const ExtensionInfo = z
  .object({
    id: z.string().max(64),
    name: z.string().max(128),
    version: z.string().max(32),
    permissions: z.array(z.string().max(128)).max(100),
    installType: z.string().max(32),
  })
  .strict();
export type ExtensionInfo = z.infer<typeof ExtensionInfo>;

const LABEL = /^[a-z0-9]$|^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;

/** Lowercase hostname with ≥ 2 labels; rejects scheme, path, port, query. */
export function isHostname(value: string): boolean {
  if (value.length > 253) return false;
  const labels = value.split('.');
  return labels.length >= 2 && labels.every((l) => LABEL.test(l));
}

/** Hostname only (eTLD+1 expected): no scheme, path, port or query. */
export const Domain = z.string().max(253).refine(isHostname, 'invalid domain');

/** A fixed code, never free text: catalog keys and error codes (pentest finding BG-001). */
const CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

export const Event = z
  .object({
    id: z.string().uuid(),
    type: EventType,
    ts: z.string().datetime(),
    domain: Domain.optional(),
    /** Catalog key (`@sbg/ai-catalog`); the server drops keys it does not know. */
    aiTool: z.string().regex(CODE).optional(),
    action: EventAction.optional(),
    channel: EventChannel.optional(),
    counts: z.partialRecord(DataType, z.number().int().min(0).max(10000)).optional(),
    /** Masked with `redactReason` on the device and again on the server. */
    overrideReason: z.string().max(200).optional(),
    fileMeta: z.object({ ext: z.string().regex(/^[a-z0-9]{0,10}$/), sizeKb: z.number().int().min(0) }).strict().optional(),
    extensions: z.array(ExtensionInfo).max(500).optional(),
    errorCode: z.string().regex(CODE).optional(),
    /** ADR-0013: no domain, URL or content; the service worker fills it from its own state. */
    drill: z.object({ campaign: z.string().uuid(), scenario: DrillScenario, outcome: DrillOutcome }).strict().optional(),
  })
  .strict();
export type Event = z.infer<typeof Event>;

export const MAX_BATCH = 200;
export const EventBatch = z.object({ events: z.array(Event).min(1).max(MAX_BATCH) }).strict();
export type EventBatch = z.infer<typeof EventBatch>;
