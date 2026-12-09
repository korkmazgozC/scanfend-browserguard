// Static checks on the SQL migrations (no database needed). The behavioural RLS / role tests
// run against PostgreSQL in apps/api/test/integration/postgres.test.ts (Testcontainers).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MIGRATIONS_DIR, listMigrations } from '../src/migrate.js';

async function allSql(): Promise<{ file: string; sql: string }[]> {
  const files = await listMigrations(DEFAULT_MIGRATIONS_DIR);
  return Promise.all(files.map(async (file) => ({ file, sql: await readFile(join(DEFAULT_MIGRATIONS_DIR, file), 'utf8') })));
}

describe('migrations', () => {
  it('are numbered, ordered and unique', async () => {
    const files = await listMigrations(DEFAULT_MIGRATIONS_DIR);
    expect(files.length).toBeGreaterThan(0);
    const numbers = files.map((f) => f.slice(0, 4));
    expect(new Set(numbers).size).toBe(numbers.length);
    expect([...files].sort()).toEqual(files);
  });

  it('every CREATE TABLE with tenant_id enables + forces RLS and has a tenant_isolation policy', async () => {
    const sql = (await allSql()).map((s) => s.sql).join('\n');
    const tables = [...sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\)/g)];
    expect(tables.length).toBeGreaterThan(5);
    for (const [, name, body] of tables) {
      if (name === undefined || body === undefined || !/\btenant_id\b/.test(body)) continue;
      expect(sql, name).toContain(`ALTER TABLE ${name} ENABLE ROW LEVEL SECURITY;`);
      expect(sql, name).toContain(`ALTER TABLE ${name} FORCE ROW LEVEL SECURITY;`);
      expect(sql, name).toContain(`CREATE POLICY tenant_isolation ON ${name}`);
    }
  });

  it('SECURITY DEFINER functions pin search_path and are not executable by PUBLIC', async () => {
    const sql = (await allSql()).map((s) => s.sql).join('\n');
    const definers: string[] = [];
    for (const chunk of sql.split('CREATE FUNCTION ').slice(1)) {
      const header = chunk.split('$$')[0] ?? '';
      if (!header.includes('SECURITY DEFINER')) continue;
      expect(header).toContain('SET search_path = public, pg_temp');
      definers.push(chunk.slice(0, chunk.indexOf('(')));
    }
    // A later migration may redefine a function (DROP + CREATE); every definition is checked above.
    expect([...new Set(definers)].sort()).toEqual([
      'admin_login_lookup',
      'console_memberships',
      'console_session_lookup',
      'device_auth_lookup',
      'enroll_lookup',
      'events_assign_ingest_seq',
      'intel_replace_tr_national',
      'siem_due_tenants',
      'tenant_erase',
    ]);
    for (const fn of definers) expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${fn}\\(`));
  });

  it('never grants UPDATE/DELETE on audit_log to the app role', async () => {
    const sql = (await allSql()).map((s) => s.sql).join('\n');
    expect(sql).not.toMatch(/GRANT[^;]*(UPDATE|DELETE)[^;]*ON audit_log/);
  });

  it('keeps policy_history append-only and tenant erasure out of reach of the app role', async () => {
    const sql = (await allSql()).map((s) => s.sql).join('\n');
    expect(sql).toMatch(/GRANT SELECT, INSERT ON policy_history TO sbg_app;/);
    expect(sql).not.toMatch(/GRANT[^;]*(UPDATE|DELETE)[^;]*ON policy_history/);
    expect(sql).not.toMatch(/GRANT[^;]*tenant_erase/);
    expect(sql).not.toMatch(/GRANT[^;]*tenant_erasures/);
    expect(sql).not.toMatch(/GRANT[^;]*events_ingest_seq/);
  });

  it('tenant_erase lists every table that is created with a tenant_id column', async () => {
    const sql = (await allSql()).map((s) => s.sql).join('\n');
    const tables = [...sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\)/g)].filter(([, , body]) => /\btenant_id\b/.test(body ?? '')).map(([, name]) => name ?? '');
    const fn = sql.slice(sql.indexOf('CREATE FUNCTION tenant_erase('));
    const listed = [...(fn.slice(fn.indexOf('ARRAY['), fn.indexOf('];')).matchAll(/'(\w+)'/g))].map(([, name]) => name ?? '');
    expect(tables.length).toBeGreaterThan(10);
    expect([...listed].sort()).toEqual([...tables].sort());
  });
});
