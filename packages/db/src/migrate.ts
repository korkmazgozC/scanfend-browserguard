// Tiny migration runner: applies packages/db/migrations/NNNN_*.sql in order, once each,
// each file in its own transaction, under an advisory lock. Runs as the OWNER role.
//
// CLI:  DATABASE_URL_OWNER=postgres://owner:...@host/db [SBG_APP_PASSWORD=...] node src/migrate.ts
// When SBG_APP_PASSWORD is set, the sbg_app role gets LOGIN with that password (the password is
// passed as a bind parameter, never interpolated into SQL text and never logged).
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

export const DEFAULT_MIGRATIONS_DIR = fileURLToPath(new URL('../migrations/', import.meta.url));

const FILE_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/;
const LOCK_KEY = 4_242_001;

export interface MigrateOptions {
  connectionString: string;
  migrationsDir?: string;
  appPassword?: string | undefined;
  log?: (line: string) => void;
}

export interface MigrateResult {
  applied: string[];
  skipped: string[];
}

export async function listMigrations(dir: string): Promise<string[]> {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- dir is the repo's own migrations folder, not user input
  const entries = await readdir(dir);
  return entries.filter((f) => FILE_PATTERN.test(f)).sort();
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export async function runMigrations(opts: MigrateOptions): Promise<MigrateResult> {
  const dir = opts.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
  const log = opts.log ?? (() => undefined);
  const client = new pg.Client({ connectionString: opts.connectionString, application_name: 'sbg-migrate' });
  await client.connect();
  const result: MigrateResult = { applied: [], skipped: [] };
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY,
         checksum text NOT NULL,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const done = await client.query<{ name: string; checksum: string }>('SELECT name, checksum FROM schema_migrations');
    const applied = new Map(done.rows.map((r) => [r.name, r.checksum]));

    for (const file of await listMigrations(dir)) {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- file names come from listMigrations (pattern-checked)
      const sql = await readFile(join(dir, file), 'utf8');
      const checksum = sha256Hex(sql);
      const previous = applied.get(file);
      if (previous !== undefined) {
        if (previous !== checksum) throw new Error(`migration ${file} was modified after it was applied`);
        result.skipped.push(file);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [file, checksum]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
      result.applied.push(file);
      log(`applied ${file}`);
    }

    if (opts.appPassword !== undefined && opts.appPassword.length > 0) {
      await setAppPassword(client, opts.appPassword);
      log('sbg_app login configured');
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    await client.end();
  }
  return result;
}

async function setAppPassword(client: pg.Client, password: string): Promise<void> {
  // ALTER ROLE cannot take bind parameters; pass the password through a transaction-local
  // setting and quote it with format(%L) server-side.
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('sbg.app_password', $1, true)", [password]);
    await client.query(
      `DO $$ BEGIN
         EXECUTE format('ALTER ROLE sbg_app WITH LOGIN PASSWORD %L', current_setting('sbg.app_password'));
       END $$`,
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

async function main(): Promise<void> {
  const connectionString = process.env['DATABASE_URL_OWNER'];
  if (connectionString === undefined || connectionString === '') {
    throw new Error('DATABASE_URL_OWNER is required');
  }
  const res = await runMigrations({
    connectionString,
    migrationsDir: process.env['MIGRATIONS_DIR'] ?? DEFAULT_MIGRATIONS_DIR,
    appPassword: process.env['SBG_APP_PASSWORD'],
    log: (line) => process.stdout.write(`${line}\n`),
  });
  process.stdout.write(`migrations: ${res.applied.length} applied, ${res.skipped.length} already present\n`);
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    // Never print the connection string; only the error message.
    process.stderr.write(`migration failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exitCode = 1;
  });
}
