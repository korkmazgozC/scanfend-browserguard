import { DEFAULT_POLICY, Policy, type PolicyResponse } from '@sbg/contracts';
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { requireDevice } from '../auth/device.js';
import type { Store } from '../db/store.js';
import { sendError } from '../lib/errors.js';
import { canonicalJson, computeEtag, ifNoneMatchHits } from '../lib/etag.js';
import type { BlocklistService } from '../intel/blocklist.js';

export interface PolicyDeps {
  store: Store;
  blocklist: BlocklistService;
  deviceAuth: preHandlerAsyncHookHandler;
}

export function registerPolicy(app: FastifyInstance, deps: PolicyDeps): void {
  app.get('/api/v1/policy', { preHandler: deps.deviceAuth }, async (request, reply) => {
    const device = requireDevice(request);
    const stored = await deps.store.getPolicy(device.tenantId);

    let policy: Policy = DEFAULT_POLICY;
    if (stored !== null) {
      const parsed = Policy.safeParse(stored);
      if (!parsed.success) {
        // Never hand out a policy that does not match the contract; the extension keeps its last one.
        request.log.error({ policyInvalid: true }, 'stored policy failed validation');
        return sendError(request, reply, 500, 'internal_error');
      }
      policy = parsed.data;
    }

    // phishing.blocklistVersion is server-managed: the version of the list this tenant's devices
    // would receive now. The extension fetches the list again only when it differs from its copy.
    const blocklistVersion = await deps.blocklist.version(device.tenantId, policy.password.idpDomains);
    policy = { ...policy, phishing: { ...policy.phishing, blocklistVersion } };

    const etag = computeEtag(canonicalJson(policy));
    reply.header('etag', `"${etag}"`);
    if (ifNoneMatchHits(request.headers['if-none-match'], etag)) return reply.code(304).send();

    const body: PolicyResponse = { etag, policy };
    return body;
  });
}
