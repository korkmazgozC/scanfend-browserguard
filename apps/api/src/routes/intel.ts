import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { requireDevice } from '../auth/device.js';
import type { Store } from '../db/store.js';
import { ifNoneMatchHits } from '../lib/etag.js';
import { idpDomainsOf, type BlocklistService } from '../intel/blocklist.js';

export interface IntelDeps {
  store: Store;
  blocklist: BlocklistService;
  deviceAuth: preHandlerAsyncHookHandler;
}

export function registerIntel(app: FastifyInstance, deps: IntelDeps): void {
  app.get('/api/v1/intel/blocklist', { preHandler: deps.deviceAuth }, async (request, reply) => {
    const device = requireDevice(request);
    const idp = idpDomainsOf(await deps.store.getPolicy(device.tenantId));
    // Version = content hash of the merged, sorted list: changes on any add or removal.
    const body = await deps.blocklist.get(device.tenantId, idp);
    reply.header('etag', `"${body.version}"`);
    if (ifNoneMatchHits(request.headers['if-none-match'], body.version)) return reply.code(304).send();
    return body;
  });
}
