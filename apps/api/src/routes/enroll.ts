import { randomBytes, randomUUID } from 'node:crypto';
import { EnrollRequest, type EnrollResponse } from '@sbg/contracts';
import type { FastifyInstance } from 'fastify';
import type { Store } from '../db/store.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';
import { hashEnrollmentToken } from '../lib/enrollment-token.js';
import { sealSecret } from '../lib/secret-box.js';

export interface EnrollDeps {
  store: Store;
  secretKey: Buffer;
  /** Failed attempts per address (guessing a token). A roll-out behind one address is not slowed by it. */
  ipLimiter: RateLimiter;
  /** Every request per address, far above any roll-out: bounds the work one address can cause. */
  ipTotalLimiter: RateLimiter;
}

export { hashEnrollmentToken };

export function registerEnroll(app: FastifyInstance, deps: EnrollDeps): void {
  app.post('/api/v1/enroll', async (request, reply) => {
    const total = deps.ipTotalLimiter.hit(request.ip);
    const limit = total.allowed ? deps.ipLimiter.blocked(request.ip) : total;
    if (!limit.allowed) {
      reply.header('retry-after', String(limit.retryAfterSec));
      return sendError(request, reply, 429, 'rate_limited');
    }

    const parsed = EnrollRequest.safeParse(request.body);
    if (!parsed.success) {
      deps.ipLimiter.hit(request.ip);
      return sendError(request, reply, 400, 'invalid_request');
    }
    const { tenantId, enrollmentToken, deviceInfo } = parsed.data;

    // The token is verified against the CLAIMED tenant inside enroll_lookup; the tenant used from
    // here on is the one stored with the token row.
    const match = await deps.store.findEnrollmentToken(tenantId, hashEnrollmentToken(enrollmentToken));
    if (match === null) {
      deps.ipLimiter.hit(request.ip);
      request.log.info({ authFailure: 'enrollment_token' }, 'enroll rejected');
      return sendError(request, reply, 401, 'unauthorized');
    }

    const deviceId = randomUUID();
    const deviceSecret = randomBytes(32).toString('base64url');
    const outcome = await deps.store.createDevice({
      id: deviceId,
      tenantId: match.tenantId,
      enrollmentTokenId: match.tokenId,
      secretEnc: sealSecret(deps.secretKey, deviceId, deviceSecret),
      info: deviceInfo,
    });
    // ADR-0014: refused devices keep protecting locally with the default policy and retry later.
    if (!outcome.ok) {
      request.log.info({ enrollRefused: outcome.reason }, 'enroll refused by plan');
      return sendError(request, reply, 403, outcome.reason);
    }

    const body: EnrollResponse = { deviceId, deviceSecret };
    return reply.code(201).send(body);
  });
}
