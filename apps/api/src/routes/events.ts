import { CLOCK_SKEW_MS, EventBatch } from '@sbg/contracts';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { requireDevice } from '../auth/device.js';
import type { Store } from '../db/store.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';

export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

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

    const parsed = EventBatch.safeParse(request.body);
    if (!parsed.success) return sendError(request, reply, 400, 'invalid_request');

    // Events outside [now - 90 days, now + skew] are acknowledged but not stored: older ones are
    // past retention, future ones come from a broken clock. Acknowledging stops endless retries.
    const t = deps.now();
    const events = parsed.data.events.filter((e) => {
      const ts = Date.parse(e.ts);
      return ts >= t - RETENTION_MS && ts <= t + CLOCK_SKEW_MS;
    });

    const stored = await deps.store.ingestEvents(device, events);
    return { accepted: parsed.data.events.length, stored };
  });
}
