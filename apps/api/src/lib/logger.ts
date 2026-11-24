import type { FastifyRequest, FastifyServerOptions } from 'fastify';
import { requestPath } from '../auth/device.js';

/**
 * Logger options for every entry point. Requests are logged as method, path WITHOUT the query
 * string (OIDC callbacks carry code/state there) and correlation id only: no headers, cookies,
 * bodies, tokens, secrets or e-mail addresses (docs/SECURITY.md §4).
 */
export function loggerOptions(level: string): NonNullable<FastifyServerOptions['logger']> {
  return {
    level,
    serializers: {
      req: (req: FastifyRequest) => ({ id: req.id, method: req.method, url: requestPath(req.url) }),
    },
    redact: { paths: ['req.headers', 'headers.authorization', 'headers.cookie'], remove: true },
  };
}
