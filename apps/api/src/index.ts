import { OpenIdService } from './auth/oidc.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { PgConsoleStore } from './db/console-store.js';
import { PgManageStore } from './db/manage-store.js';
import { PgSiemStore } from './db/siem-store.js';
import { PgStore } from './db/store.js';
import { createTransports } from './siem/transport.js';
import { loggerOptions } from './lib/logger.js';
import { buildServer } from './server.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  const app = buildServer({
    store: new PgStore(pool),
    secretKey: config.secretKey,
    trustProxyHops: config.trustProxyHops,
    ownHosts: config.ownHosts,
    ...(config.console !== null
      ? {
          console: {
            store: new PgConsoleStore(pool),
            oidc: new OpenIdService(config.console.providers),
            publicOrigin: config.console.publicOrigin,
            siem: {
              store: new PgSiemStore(pool),
              transports: createTransports({ allowPrivate: config.siemAllowPrivateNetworks }),
              allowPrivate: config.siemAllowPrivateNetworks,
            },
            manage: { store: new PgManageStore(pool), providers: config.console.providers.map((p) => ({ id: p.kind, issuer: p.issuer })) },
          },
        }
      : {}),
    logger: loggerOptions(config.logLevel),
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
