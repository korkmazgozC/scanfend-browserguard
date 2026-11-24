import type { Blocklist } from '@sbg/contracts';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { requireDevice } from '../auth/device.js';
import type { Store } from '../db/store.js';
import { computeEtag, ifNoneMatchHits } from '../lib/etag.js';

/** Matches the Blocklist contract maximum. */
export const MAX_BLOCKLIST = 50_000;

export interface IntelDeps {
  store: Store;
  deviceAuth: preHandlerAsyncHookHandler;
}

export function registerIntel(app: FastifyInstance, deps: IntelDeps): void {
  app.get('/api/v1/intel/blocklist', { preHandler: deps.deviceAuth }, async (request, reply) => {
    const device = requireDevice(request);
    const domains = await deps.store.getBlocklist(device.tenantId, MAX_BLOCKLIST);

    // Version = content hash of the merged, sorted list: changes on any add or removal.
    const version = computeEtag(domains.join('\n'));
    reply.header('etag', `"${version}"`);
    if (ifNoneMatchHits(request.headers['if-none-match'], version)) return reply.code(304).send();

    const body: Blocklist = { version, domains };
    return body;
  });
}
