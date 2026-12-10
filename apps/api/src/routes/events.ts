import { AI_CATALOG, catalogDomain, messagingDomain } from '@sbg/ai-catalog';
import { CLOCK_SKEW_MS, DATA_TYPES, type DeviceVersions, Event, MAX_BATCH, ReportedVersion, VERSION_HEADERS } from '@sbg/contracts';
import { redactReason } from '@sbg/detectors-tr';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { requireDevice } from '../auth/device.js';
import type { Store } from '../db/store.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';

export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** The envelope is strict; each event is checked on its own so one bad event cannot sink a batch. */
const IncomingBatch = z.object({ events: z.array(z.unknown()).min(1).max(MAX_BATCH) }).strict();
const KNOWN_COUNTS = new Set<string>(DATA_TYPES);
const KNOWN_AI_TOOLS = new Set<string>(AI_CATALOG.map((t) => t.key));

/**
 * Count keys of data types this server does not know yet (a newer extension) are dropped, so the
 * rest of the event is kept. Only the key set changes: every other field is still validated
 * strictly by `Event`, and an unknown key name is never stored.
 */
function parseIncomingEvent(raw: unknown): Event | undefined {
  if (typeof raw === 'object' && raw !== null && 'counts' in raw) {
    const counts: unknown = raw.counts;
    if (typeof counts === 'object' && counts !== null && !Array.isArray(counts)) {
      const known = Object.fromEntries(Object.entries(counts).filter(([k]) => KNOWN_COUNTS.has(k)));
      raw = { ...raw, counts: known };
    }
  }
  const parsed = Event.safeParse(raw);
  if (!parsed.success) return undefined;
  return sanitize(parsed.data);
}

/** dlp and ai_usage events only ever come from catalogued AI tools or messaging apps (ADR-0011). */
function isCatalogDomain(domain: string): boolean {
  return catalogDomain(domain) === domain || messagingDomain(domain) === domain;
}

/**
 * Defence in depth (pentest finding BG-001): a device holding its secret can skip the extension,
 * so the server repeats the extension's own rules. The reason is masked again; an AI tool key this
 * server's catalog does not know (a newer extension, or a crafted request) is dropped, and so is a
 * non-catalog domain on dlp/ai_usage events. Other event types keep their registrable domain
 * (a phishing domain is the point of the event).
 */
function sanitize(event: Event): Event | undefined {
  const { aiTool, overrideReason, domain, extensions, ...rest } = event;
  const tool = aiTool !== undefined && KNOWN_AI_TOOLS.has(aiTool) ? aiTool : undefined;
  const catalogOnly = event.type === 'dlp' || event.type === 'ai_usage';
  // An ai_usage event names a catalogued tool by definition; without one it carries nothing.
  if (event.type === 'ai_usage' && tool === undefined) return undefined;
  const keepDomain = domain !== undefined && (!catalogOnly || isCatalogDomain(domain));
  return {
    ...rest,
    ...(tool !== undefined ? { aiTool: tool } : {}),
    ...(keepDomain ? { domain } : {}),
    ...(overrideReason !== undefined ? { overrideReason: redactReason(overrideReason) } : {}),
    // Extension names come from other publishers; long digit runs are masked like a reason.
    ...(extensions !== undefined ? { extensions: extensions.map((x) => ({ ...x, name: redactReason(x.name) })) } : {}),
  };
}

/** ADR-0030: a header that is missing, repeated or oddly shaped is ignored, never an error. */
function reportedVersions(headers: Record<string, string | string[] | undefined>): DeviceVersions {
  const one = (name: string) => {
    const parsed = ReportedVersion.safeParse(headers[name]);
    return parsed.success ? parsed.data : undefined;
  };
  const extensionVersion = one(VERSION_HEADERS.extension);
  const browserVersion = one(VERSION_HEADERS.browser);
  return { ...(extensionVersion !== undefined ? { extensionVersion } : {}), ...(browserVersion !== undefined ? { browserVersion } : {}) };
}

export interface EventsDeps {
  store: Store;
  deviceAuth: preHandlerAsyncHookHandler;
  deviceLimiter: RateLimiter;
  now: () => number;
}

export function registerEvents(app: FastifyInstance, deps: EventsDeps): void {
  app.post('/api/v1/events', { preHandler: deps.deviceAuth }, async (request, reply) => {
    const device = requireDevice(request);

    const limit = deps.deviceLimiter.hit(device.deviceId);
    if (!limit.allowed) {
      reply.header('retry-after', String(limit.retryAfterSec));
      return sendError(request, reply, 429, 'rate_limited');
    }

    const parsed = IncomingBatch.safeParse(request.body);
    if (!parsed.success) return sendError(request, reply, 400, 'invalid_request');
    const valid = parsed.data.events.map(parseIncomingEvent).filter((e): e is Event => e !== undefined);
    // Rejected events are acknowledged, not stored: a retry could never make them valid.
    const rejected = parsed.data.events.length - valid.length;
    if (rejected > 0) request.log.warn({ rejected }, 'events rejected');

    // Events outside [now - 90 days, now + skew] are acknowledged but not stored: older ones are
    // past retention, future ones come from a broken clock. Acknowledging stops endless retries.
    const t = deps.now();
    // A heartbeat only says "this device is alive": ingestEvents records that on the device row.
    // Storing one row per device per minute buried the real events (reports and exports scan them).
    const events = valid.filter((e) => {
      const ts = Date.parse(e.ts);
      return e.type !== 'heartbeat' && ts >= t - RETENTION_MS && ts <= t + CLOCK_SKEW_MS;
    });

    const stored = await deps.store.ingestEvents(device, events, reportedVersions(request.headers));
    return { accepted: valid.length, stored, rejected };
  });
}
