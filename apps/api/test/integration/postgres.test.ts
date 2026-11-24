// Integration tests against a real PostgreSQL 16 (Testcontainers). They are SKIPPED when no
// container runtime is reachable (e.g. Docker Desktop not running) or SBG_SKIP_DOCKER_TESTS=1.
import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { DEFAULT_POLICY, MAX_BATCH } from '@sbg/contracts';
import { runMigrations } from '@sbg/db';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { getContainerRuntimeClient } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../../src/db/pool.js';
import { PgStore } from '../../src/db/store.js';
import { createWithTenant, type WithTenant } from '../../src/db/with-tenant.js';
import { sealSecret } from '../../src/lib/secret-box.js';
import { hashEnrollmentToken } from '../../src/routes/enroll.js';
import { buildServer } from '../../src/server.js';
import { makeEvent, signedInject } from '../helpers/signed.js';

async function dockerAvailable(): Promise<boolean> {
  if (process.env['SBG_SKIP_DOCKER_TESTS'] === '1') return false;
  try {
    await getContainerRuntimeClient();
    return true;
  } catch {
    return false;
  }
}

const HAS_DOCKER = await dockerAvailable();
if (!HAS_DOCKER) {
  process.stdout.write('[postgres.test] no container runtime: integration tests SKIPPED\n');
}

/** Every table that must be tenant-isolated (tenants is keyed by id instead of tenant_id). */
const TENANT_TABLES = [
  'enrollment_tokens',
  'devices',
  'policies',
  'events',
  'ai_usage_daily',
  'extensions',
  'admins',
  'audit_log',
  'blocklist_domains',
] as const;

interface Tenant {
  id: string;
  validToken: string;
  expiredToken: string;
  revokedToken: string;
  deviceId: string;
  deviceSecret: string;
}

describe.skipIf(!HAS_DOCKER)('PostgreSQL integration (RLS, roles, API)', () => {
  let container: StartedPostgreSqlContainer;
  let owner: pg.Pool;
  let appPool: pg.Pool;
  let withTenant: WithTenant;
  let app: FastifyInstance;
  const key = randomBytes(32);
  let A: Tenant;
  let B: Tenant;

  async function seedTenant(name: string): Promise<Tenant> {
    const id = randomUUID();
    const t: Tenant = {
      id,
      validToken: randomBytes(24).toString('base64url'),
      expiredToken: randomBytes(24).toString('base64url'),
      revokedToken: randomBytes(24).toString('base64url'),
      deviceId: randomUUID(),
      deviceSecret: randomBytes(32).toString('base64url'),
    };
    // Seeding runs as the owner (superuser in the container), which bypasses RLS.
    await owner.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [id, name]);
    await owner.query(
      `INSERT INTO enrollment_tokens (tenant_id, token_hash, expires_at, revoked_at) VALUES
         ($1, $2, now() + interval '1 day', NULL),
         ($1, $3, now() - interval '1 minute', NULL),
         ($1, $4, now() + interval '1 day', now())`,
      [id, hashEnrollmentToken(t.validToken), hashEnrollmentToken(t.expiredToken), hashEnrollmentToken(t.revokedToken)],
    );
    await owner.query(
      `INSERT INTO devices (id, tenant_id, secret_enc, user_email, browser, browser_version, extension_version, os)
       VALUES ($1, $2, $3, $4, 'chrome', '131', '0.1.0', 'win')`,
      [t.deviceId, id, sealSecret(key, t.deviceId, t.deviceSecret), `user@${name}.example`],
    );
    await owner.query("INSERT INTO policies (tenant_id, version, body, updated_by) VALUES ($1, 3, $2, 'seed')", [
      id,
      JSON.stringify({ ...DEFAULT_POLICY, version: 3 }),
    ]);
    await owner.query(
      "INSERT INTO events (id, tenant_id, device_id, type, ts, payload) VALUES ($1, $2, $3, 'heartbeat', now(), '{}')",
      [randomUUID(), id, t.deviceId],
    );
    await owner.query("INSERT INTO ai_usage_daily (tenant_id, user_email, ai_tool, day, visits) VALUES ($1, 'u', 'chatgpt', current_date, 1)", [id]);
    await owner.query(
      "INSERT INTO extensions (tenant_id, device_id, ext_id, name, version, install_type) VALUES ($1, $2, 'ext', 'Ext', '1', 'normal')",
      [id, t.deviceId],
    );
    await owner.query("INSERT INTO admins (tenant_id, oidc_sub, email, role) VALUES ($1, $2, 'admin@example.test', 'owner')", [id, `sub-${name}`]);
    await owner.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'seed', 'tenant.create', '')", [id]);
    await owner.query('INSERT INTO blocklist_domains (tenant_id, domain) VALUES ($1, $2)', [id, `${name}-only.example`]);
    return t;
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const ownerUrl = container.getConnectionUri();
    const appPassword = randomBytes(18).toString('base64url');
    const first = await runMigrations({ connectionString: ownerUrl, appPassword });
    expect(first.applied.length).toBeGreaterThan(0);
    const second = await runMigrations({ connectionString: ownerUrl });
    expect(second.applied).toEqual([]);

    const appUrl = new URL(ownerUrl);
    appUrl.username = 'sbg_app';
    appUrl.password = appPassword;
    owner = new pg.Pool({ connectionString: ownerUrl });
    appPool = createPool(appUrl.toString());
    withTenant = createWithTenant(appPool);

    A = await seedTenant('alpha');
    B = await seedTenant('beta');
    await owner.query("INSERT INTO global_blocklist_domains (domain) VALUES ('global.example')");

    app = buildServer({ store: new PgStore(appPool), secretKey: key });
    await app.ready();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await appPool?.end();
    await owner?.end();
    await container?.stop();
  });

  describe('roles and RLS configuration', () => {
    it('sbg_app is not superuser, cannot bypass RLS and owns no relation', async () => {
      const role = await owner.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
        "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'sbg_app'",
      );
      expect(role.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
      const owned = await owner.query(
        `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND pg_get_userbyid(c.relowner) = 'sbg_app'`,
      );
      expect(owned.rows).toEqual([]);
    });

    it('every table with tenant_id (and tenants) has RLS enabled and forced', async () => {
      const res = await owner.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
        `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
           AND (c.relname = 'tenants' OR EXISTS (
             SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped))`,
      );
      const names = res.rows.map((r) => r.relname);
      for (const t of TENANT_TABLES) expect(names).toContain(t);
      for (const r of res.rows) expect({ table: r.relname, rls: r.relrowsecurity, force: r.relforcerowsecurity }).toEqual({ table: r.relname, rls: true, force: true });
    });

    it('queries without a tenant context fail closed', async () => {
      await expect(appPool.query('SELECT * FROM devices')).rejects.toThrow();
    });
  });

  describe('cross-tenant isolation', () => {
    it('tenant A sees none of tenant B rows in any table', async () => {
      await withTenant(A.id, async (c) => {
        for (const table of TENANT_TABLES) {
          const res = await c.query<{ mine: number; foreign: number }>(
            `SELECT count(*) FILTER (WHERE tenant_id = $1)::int AS mine,
                    count(*) FILTER (WHERE tenant_id <> $1)::int AS foreign
             FROM ${table}`,
            [A.id],
          );
          expect({ table, ...res.rows[0] }).toMatchObject({ table, foreign: 0 });
          expect(res.rows[0]?.mine).toBeGreaterThan(0);
        }
        const tenants = await c.query<{ id: string }>('SELECT id FROM tenants');
        expect(tenants.rows.map((r) => r.id)).toEqual([A.id]);
        const direct = await c.query('SELECT id FROM devices WHERE id = $1', [B.deviceId]);
        expect(direct.rowCount).toBe(0);
      });
    });

    it('tenant A cannot write or modify tenant B rows', async () => {
      await expect(
        withTenant(A.id, (c) => c.query("INSERT INTO blocklist_domains (tenant_id, domain) VALUES ($1, 'x.example')", [B.id])),
      ).rejects.toThrow(/row-level security/);
      const upd = await withTenant(A.id, (c) => c.query('UPDATE devices SET revoked_at = now() WHERE tenant_id = $1', [B.id]));
      expect(upd.rowCount).toBe(0);
      const del = await withTenant(A.id, (c) => c.query('DELETE FROM admins WHERE tenant_id = $1', [B.id]));
      expect(del.rowCount).toBe(0);
    });

    it('the app role cannot read B through the API with A credentials', async () => {
      const res = await signedInject(app, { method: 'GET', url: '/api/v1/intel/blocklist', deviceId: A.deviceId, secret: A.deviceSecret });
      expect(res.statusCode).toBe(200);
      expect(res.json().domains).toEqual(['alpha-only.example', 'global.example']);
    });

    it('enroll_lookup refuses a valid token presented for another tenant', async () => {
      const res = await appPool.query('SELECT * FROM enroll_lookup($1, $2)', [B.id, hashEnrollmentToken(A.validToken)]);
      expect(res.rowCount).toBe(0);
    });
  });

  describe('audit_log', () => {
    it('is append-only for the app role and keeps a valid hash chain', async () => {
      await withTenant(A.id, async (c) => {
        await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'admin', 'policy.update', 'v4')", [A.id]);
        await c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'admin', 'device.revoke', 'd1')", [A.id]);
        const verify = await c.query<{ broken: string | null }>('SELECT audit_log_verify() AS broken');
        expect(verify.rows[0]?.broken).toBeNull();
      });
      await expect(withTenant(A.id, (c) => c.query("UPDATE audit_log SET actor = 'x'"))).rejects.toThrow(/permission denied/);
      await expect(withTenant(A.id, (c) => c.query('DELETE FROM audit_log'))).rejects.toThrow(/permission denied/);
      await expect(owner.query("UPDATE audit_log SET actor = 'x'")).rejects.toThrow(/append-only/);
    });
  });

  describe('maintenance', () => {
    it('events_maintenance runs as owner and is not executable by the app role', async () => {
      await expect(owner.query('SELECT events_maintenance()')).resolves.toBeDefined();
      await expect(appPool.query('SELECT events_maintenance()')).rejects.toThrow(/permission denied/);
    });

    it('events_purge deletes events older than 90 days', async () => {
      const oldId = randomUUID();
      await owner.query(
        "INSERT INTO events (id, tenant_id, device_id, type, ts, payload) VALUES ($1, $2, $3, 'heartbeat', now() - interval '120 days', '{}')",
        [oldId, A.id, A.deviceId],
      );
      await owner.query('SELECT events_purge()');
      const left = await owner.query('SELECT 1 FROM events WHERE id = $1', [oldId]);
      expect(left.rowCount).toBe(0);
    });
  });

  describe('API against PostgreSQL', () => {
    const info = { browser: 'edge', browserVersion: '131', extensionVersion: '0.1.0', os: 'win' };

    it('enroll: valid token 201, expired/revoked 401', async () => {
      const ok = await app.inject({
        method: 'POST',
        url: '/api/v1/enroll',
        payload: { tenantId: A.id, enrollmentToken: A.validToken, deviceInfo: { ...info, userEmail: 'new@alpha.example' } },
      });
      expect(ok.statusCode).toBe(201);
      const { deviceId, deviceSecret } = ok.json<{ deviceId: string; deviceSecret: string }>();
      const row = await owner.query<{ tenant_id: string; secret_enc: Buffer }>('SELECT tenant_id, secret_enc FROM devices WHERE id = $1', [deviceId]);
      expect(row.rows[0]?.tenant_id).toBe(A.id);
      expect(row.rows[0]?.secret_enc.includes(Buffer.from(deviceSecret))).toBe(false);

      for (const t of [A.expiredToken, A.revokedToken]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/v1/enroll',
          remoteAddress: '10.9.9.9',
          payload: { tenantId: A.id, enrollmentToken: t, deviceInfo: info },
        });
        expect(res.statusCode).toBe(401);
      }
    });

    it('invalid signature 401', async () => {
      const res = await signedInject(app, { method: 'GET', url: '/api/v1/policy', deviceId: A.deviceId, secret: B.deviceSecret });
      expect(res.statusCode).toBe(401);
    });

    it('policy ETag round-trip returns 304', async () => {
      const first = await signedInject(app, { method: 'GET', url: '/api/v1/policy', deviceId: A.deviceId, secret: A.deviceSecret });
      expect(first.statusCode).toBe(200);
      expect(first.json().policy.version).toBe(3);
      const second = await signedInject(app, {
        method: 'GET',
        url: '/api/v1/policy',
        deviceId: A.deviceId,
        secret: A.deviceSecret,
        headers: { 'if-none-match': String(first.headers.etag) },
      });
      expect(second.statusCode).toBe(304);
    });

    it(`events: ${MAX_BATCH + 1} events 400; ingest is idempotent and aggregates ai_usage once`, async () => {
      const tooMany = await signedInject(app, {
        method: 'POST',
        url: '/api/v1/events',
        deviceId: B.deviceId,
        secret: B.deviceSecret,
        body: { events: Array.from({ length: MAX_BATCH + 1 }, () => makeEvent()) },
      });
      expect(tooMany.statusCode).toBe(400);

      const batch = {
        events: [
          makeEvent({ type: 'ai_usage', aiTool: 'claude', domain: 'claude.ai' }),
          makeEvent({ type: 'ai_usage', aiTool: 'claude', domain: 'claude.ai' }),
          makeEvent({
            type: 'extension_inventory',
            extensions: [{ id: 'abc', name: 'Some Ext', version: '1.0', permissions: ['tabs'], installType: 'normal' }],
          }),
        ],
      };
      const send = () => signedInject(app, { method: 'POST', url: '/api/v1/events', deviceId: B.deviceId, secret: B.deviceSecret, body: batch });
      expect((await send()).json()).toEqual({ accepted: 3, stored: 3 });
      expect((await send()).json()).toEqual({ accepted: 3, stored: 0 });

      const usage = await owner.query<{ visits: number; user_email: string }>(
        "SELECT visits, user_email FROM ai_usage_daily WHERE tenant_id = $1 AND ai_tool = 'claude'",
        [B.id],
      );
      expect(usage.rows).toEqual([{ visits: 2, user_email: 'user@beta.example' }]);
      const ext = await owner.query('SELECT ext_id FROM extensions WHERE device_id = $1', [B.deviceId]);
      expect(ext.rows).toEqual([{ ext_id: 'abc' }]);
      const seen = await owner.query<{ last_seen_at: Date | null }>('SELECT last_seen_at FROM devices WHERE id = $1', [B.deviceId]);
      expect(seen.rows[0]?.last_seen_at).not.toBeNull();
      // Stored under B only.
      const leaked = await owner.query("SELECT 1 FROM events WHERE tenant_id = $1 AND type = 'ai_usage'", [A.id]);
      expect(leaked.rowCount).toBe(0);
    });
  });
});
