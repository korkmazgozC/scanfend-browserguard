// SIEM delivery worker (dist/siem.js, ADR-0021), run by the `siem` compose service.
// Connects as sbg_app (DATABASE_URL), never as the owner: the service has outbound network
// access, so it holds no credential that can bypass row level security.
// Logs carry tenant ids, event counts and error codes only.
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { decodeSecretKey } from '../config.js';
import { createPool } from '../db/pool.js';
import { PgSiemStore } from '../db/siem-store.js';
import { deriveSiemKey } from '../siem/secret.js';
import { createTransports } from '../siem/transport.js';
import { startSiemLoop } from '../siem/worker.js';

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  SBG_SECRET_KEY: z.string().min(40),
  SIEM_ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).optional(),
});

function main(): void {
  const present = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ''));
  const env = Env.safeParse(present);
  if (!env.success) {
    const names = [...new Set(env.error.issues.map((i) => String(i.path[0])))].join(', ');
    process.stderr.write(`invalid environment: ${names}\n`);
    process.exitCode = 2;
    return;
  }
  let secretKey: Buffer;
  try {
    secretKey = decodeSecretKey(env.data.SBG_SECRET_KEY);
  } catch {
    process.stderr.write('invalid environment: SBG_SECRET_KEY\n');
    process.exitCode = 2;
    return;
  }
  const pool = createPool(env.data.DATABASE_URL);
  startSiemLoop({
    store: new PgSiemStore(pool),
    transports: createTransports({ allowPrivate: env.data.SIEM_ALLOW_PRIVATE_NETWORKS === 'true' }),
    key: deriveSiemKey(secretKey),
    log: (line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`),
    schedule: (fn, ms) => void setTimeout(fn, ms),
  });
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.once(sig, () => {
      pool
        .end()
        .catch(() => undefined)
        .finally(() => process.exit(0));
    });
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
