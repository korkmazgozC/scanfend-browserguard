import pg from 'pg';

/** Connection pool for the sbg_app role (non-owner, subject to RLS). */
export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    application_name: 'sbg-api',
  });
  // An idle client error must not crash the process; the client is discarded by pg.
  pool.on('error', () => undefined);
  return pool;
}
