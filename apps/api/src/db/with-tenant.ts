import type pg from 'pg';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TenantClient = Pick<pg.PoolClient, 'query'>;
export type WithTenant = <T>(tenantId: string, fn: (client: TenantClient) => Promise<T>) => Promise<T>;

/**
 * The ONLY query path for tenant data: one transaction with `app.tenant_id` set
 * transaction-locally (set_config(..., true) == SET LOCAL), so RLS scopes every statement and
 * the setting cannot leak to the next user of the pooled connection.
 */
export function createWithTenant(pool: pg.Pool): WithTenant {
  return async function withTenant<T>(tenantId: string, fn: (client: TenantClient) => Promise<T>): Promise<T> {
    if (!UUID.test(tenantId)) throw new Error('withTenant: invalid tenant id');
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true;
      }
      throw err;
    } finally {
      // A connection whose ROLLBACK failed is destroyed instead of being returned to the pool.
      client.release(broken);
    }
  };
}
