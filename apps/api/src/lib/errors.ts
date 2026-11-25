import type { FastifyReply, FastifyRequest } from 'fastify';

export type ErrorCode =
  | 'invalid_request'
  | 'unauthorized'
  | 'forbidden'
  | 'mfa_required'
  | 'reauth_required'
  | 'invalid_code'
  | 'conflict'
  | 'not_found'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'rate_limited'
  | 'seat_limit_reached'
  | 'plan_expired'
  | 'internal_error';

/** Generic error body: a stable code and the correlation id; details only go to the log. */
export function sendError(request: FastifyRequest, reply: FastifyReply, status: number, error: ErrorCode): FastifyReply {
  return reply.code(status).send({ error, requestId: request.id });
}
