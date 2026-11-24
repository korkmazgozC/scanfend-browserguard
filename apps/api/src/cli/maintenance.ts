// Daily database maintenance (dist/maintenance.js), run by the `maintenance` compose service as
// the OWNER role: creates the upcoming monthly `events` partitions and deletes events older than
// 90 days (events_maintenance(), migration 0002; SECURITY.md: events are deleted after 90 days).
//
// Runs once at start, then every 24 hours; after a failure it retries in an hour. Logs carry only
// the deleted row count or the Postgres error code, never error text or connection strings.
import { pathToFileURL } from 'node:url';
import pg from 'pg';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const RETRY_MS = 60 * 60 * 1000;

interface Queryable {
  query: (sql: string) => Promise<{ rows: Array<{ deleted?: string | null }> }>;
}

export async function runEventsMaintenance(db: Queryable): Promise<number> {
  // bigint comes back as text from pg; cast explicitly so the shape is fixed.
  const res = await db.query('SELECT events_maintenance()::text AS deleted');
  const raw = res.rows[0]?.deleted;
  return raw === undefined || raw === null ? 0 : Number(raw);
}

export interface TickDeps {
  run: () => Promise<number>;
  log: (line: string) => void;
}

/** Runs maintenance once; returns the delay until the next run. Never throws. */
export async function maintenanceTick(deps: TickDeps): Promise<number> {
  try {
    const deleted = await deps.run();
    deps.log(`maintenance ok deleted=${deleted}`);
    return DAY_MS;
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    deps.log(`maintenance failed code=${typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code) ? code : 'unknown'}`);
    return RETRY_MS;
  }
}

export interface LoopDeps extends TickDeps {
  schedule: (fn: () => void, ms: number) => void;
}

export function startMaintenanceLoop(deps: LoopDeps): void {
  const tick = () => {
    void maintenanceTick(deps).then((delay) => deps.schedule(tick, delay));
  };
  deps.schedule(tick, 0);
}

function main(): void {
  const url = process.env['DATABASE_URL_OWNER'];
  if (url === undefined || url === '') {
    process.stderr.write('DATABASE_URL_OWNER is not set\n');
    process.exitCode = 2;
    return;
  }
  // A fresh connection per run: nothing is held open between daily runs.
  const run = async () => {
    const client = new pg.Client({ connectionString: url, application_name: 'sbg-maintenance' });
    await client.connect();
    try {
      return await runEventsMaintenance(client);
    } finally {
      await client.end();
    }
  };
  startMaintenanceLoop({
    run,
    log: (line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`),
    schedule: (fn, ms) => void setTimeout(fn, ms),
  });
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => process.exit(0));
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
