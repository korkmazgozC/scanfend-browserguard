import type { FastifyRequest } from 'fastify';
import { requestPath } from './auth/device.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { PgStore } from './db/store.js';
import { buildServer } from './server.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  const app = buildServer({
    store: new PgStore(pool),
    secretKey: config.secretKey,
    trustProxyHops: config.trustProxyHops,
    logger: {
      level: config.logLevel,
      // Log method, path (no query string) and correlation id only: no headers, bodies,
      // tokens, secrets or e-mail addresses (docs/SECURITY.md §4).
      serializers: {
        req: (req: FastifyRequest) => ({ id: req.id, method: req.method, url: requestPath(req.url) }),
      },
      redact: { paths: ['req.headers', 'headers.authorization'], remove: true },
    },
  });

  const shutdown = (): void => {
    app
      .close()
      .then(() => pool.end())
      .catch(() => undefined)
      .finally(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  await app.listen({ port: config.port, host: config.host });
}

main().catch((err: unknown) => {
  process.stderr.write(`api failed to start: ${err instanceof Error ? err.message : 'unknown error'}\n`);
  process.exit(1);
});
