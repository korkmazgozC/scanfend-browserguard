// Integration tests against a real PostgreSQL 16 (Testcontainers). They are SKIPPED when no
// container runtime is reachable (e.g. Docker Desktop not running) or SBG_SKIP_DOCKER_TESTS=1.
import { runEventsMaintenance } from '../../src/cli/maintenance.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { DEFAULT_POLICY, MAX_BATCH, type SiemEvent } from '@sbg/contracts';
import { runMigrations } from '@sbg/db';
import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { getContainerRuntimeClient } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_COOKIE, STATE_COOKIE, hashSessionToken, newSessionToken, readCookie } from '../../src/auth/console-session.js';
import { OpenIdService } from '../../src/auth/oidc.js';
import { CliError, parseCommand, runCommand, type Command } from '../../src/cli/admin.js';
import { PgConsoleStore } from '../../src/db/console-store.js';
import { PgManageStore } from '../../src/db/manage-store.js';
import { PgSiemStore } from '../../src/db/siem-store.js';
import { createPool } from '../../src/db/pool.js';
import { PgStore } from '../../src/db/store.js';
import { createWithTenant, type WithTenant } from '../../src/db/with-tenant.js';
import { sealSecret } from '../../src/lib/secret-box.js';
import { hashEnrollmentToken } from '../../src/routes/enroll.js';
import { buildServer } from '../../src/server.js';
import { deriveSiemKey, openWebhookSecret } from '../../src/siem/secret.js';
import type { DeliveryResult, Transports } from '../../src/siem/transport.js';
import { deliverTenant } from '../../src/siem/worker.js';
import { startFakeIdp, type FakeIdp, type FakeUser } from '../helpers/fake-oidc.js';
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
  'admin_totp',
  'admin_recovery_codes',
  'enrollment_tokens',
  'devices',
  'policies',
  'events',
  'ai_usage_daily',
  'extensions',
  'admins',
  'console_sessions',
  'audit_log',
  'blocklist_domains',
  'tenant_plans',
  'siem_settings',
  'former_admins',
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
  let consoleApp: FastifyInstance;
  let idp: FakeIdp;
  const ORIGIN = 'https://guard.example.test';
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
    const admin = await owner.query<{ id: string }>(
      "INSERT INTO admins (tenant_id, oidc_issuer, oidc_sub, email, role) VALUES ($1, 'https://seed.idp.test', $2, $3, 'owner') RETURNING id",
      [id, `sub-${name}`, `admin@${name}.example`],
    );
    await owner.query("INSERT INTO console_sessions (id_hash, tenant_id, admin_id, mfa, expires_at) VALUES ($1, $2, $3, false, now() + interval '1 hour')", [
      randomBytes(32),
      id,
      admin.rows[0]?.id,
    ]);
    await owner.query('INSERT INTO admin_totp (admin_id, tenant_id, secret_enc) VALUES ($1, $2, $3)', [admin.rows[0]?.id, id, randomBytes(48)]);
    await owner.query('INSERT INTO admin_recovery_codes (admin_id, tenant_id, code_hash) VALUES ($1, $2, $3)', [admin.rows[0]?.id, id, randomBytes(32)]);
    await owner.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'seed', 'tenant.create', '')", [id]);
    await owner.query('INSERT INTO blocklist_domains (tenant_id, domain) VALUES ($1, $2)', [id, `${name}-only.example`]);
    await owner.query("INSERT INTO tenant_plans (tenant_id, plan, seat_limit, ends_at) VALUES ($1, 'enterprise', 1000, now() + interval '365 days')", [id]);
    await owner.query('INSERT INTO siem_settings (tenant_id, syslog_host) VALUES ($1, $2)', [id, `syslog.${name}.example`]);
    await owner.query('INSERT INTO former_admins (id, tenant_id, email) VALUES ($1, $2, $3)', [randomUUID(), id, `gone@${name}.example`]);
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

    idp = await startFakeIdp();
    consoleApp = buildServer({
      store: new PgStore(appPool),
      secretKey: key,
      // Many logins across the console tests; the login limiter itself is covered by unit tests.
      limits: { consoleLoginPerMinute: 200 },
      console: {
        store: new PgConsoleStore(appPool),
        oidc: new OpenIdService([
          { id: 'generic', kind: 'generic', issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureIssuer: true },
        ]),
        publicOrigin: ORIGIN,
      },
    });
    await consoleApp.ready();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await consoleApp?.close();
    await idp?.close();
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

  describe('code review 09.12.2026', () => {
    it('two first policy saves at the same moment: one wins, the other is told to reload', async () => {
      const id = randomUUID();
      await owner.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [id, 'first-save']);
      const store = new PgConsoleStore(appPool);
      const a = { ...DEFAULT_POLICY, mode: 'monitor_only' as const };
      const b = { ...DEFAULT_POLICY, clickfix: { ...DEFAULT_POLICY.clickfix, enabled: false } };
      const results = await Promise.all([store.updatePolicy(id, 0, a, 'admin:a'), store.updatePolicy(id, 0, b, 'admin:b')]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toEqual({ ok: false, currentVersion: 1 });
      const audit = await owner.query("SELECT count(*)::int AS n FROM audit_log WHERE tenant_id = $1 AND action = 'policy.update'", [id]);
      expect(audit.rows[0]?.n).toBe(1);
    });

    it('the daily job deletes AI usage rows older than 90 days', async () => {
      await owner.query(
        `INSERT INTO ai_usage_daily (tenant_id, user_email, ai_tool, day, visits)
         VALUES ($1, 'old', 'chatgpt', current_date - 120, 1), ($1, 'recent', 'chatgpt', current_date - 30, 1)`,
        [A.id],
      );
      await owner.query('SELECT events_maintenance()');
      const left = await owner.query<{ user_email: string }>("SELECT user_email FROM ai_usage_daily WHERE tenant_id = $1 AND user_email IN ('old', 'recent')", [A.id]);
      expect(left.rows.map((r) => r.user_email)).toEqual(['recent']);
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

    it('the maintenance runner (dist/maintenance.js) purges old events and keeps recent ones', async () => {
      const oldId = randomUUID();
      const newId = randomUUID();
      await owner.query(
        "INSERT INTO events (id, tenant_id, device_id, type, ts, payload) VALUES ($1, $3, $4, 'heartbeat', now() - interval '95 days', '{}'), ($2, $3, $4, 'heartbeat', now() - interval '1 day', '{}')",
        [oldId, newId, A.id, A.deviceId],
      );
      expect(await runEventsMaintenance(owner)).toBeGreaterThanOrEqual(1);
      const left = await owner.query<{ id: string }>('SELECT id FROM events WHERE id = ANY($1::uuid[])', [[oldId, newId]]);
      expect(left.rows.map((r) => r.id)).toEqual([newId]);
      await expect(runEventsMaintenance(appPool)).rejects.toThrow(/permission denied/);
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
            extensions: [{ id: 'abc', name: 'Some Ext', version: '1.0', permissions: ['tabs', '<all_urls>'], installType: 'normal' }],
          }),
        ],
      };
      const send = () => signedInject(app, { method: 'POST', url: '/api/v1/events', deviceId: B.deviceId, secret: B.deviceSecret, body: batch });
      expect((await send()).json()).toEqual({ accepted: 3, stored: 3, rejected: 0 });
      expect((await send()).json()).toEqual({ accepted: 3, stored: 0, rejected: 0 });

      const usage = await owner.query<{ visits: number; user_email: string }>(
        "SELECT visits, user_email FROM ai_usage_daily WHERE tenant_id = $1 AND ai_tool = 'claude'",
        [B.id],
      );
      expect(usage.rows).toEqual([{ visits: 2, user_email: 'user@beta.example' }]);
      const ext = await owner.query('SELECT ext_id, risk_score FROM extensions WHERE device_id = $1', [B.deviceId]);
      expect(ext.rows[0]).toMatchObject({ risk_score: 50 }); // S3-05: <all_urls> 40 + tabs 10
      expect(ext.rows).toEqual([{ ext_id: 'abc', risk_score: 50 }]);
      const seen = await owner.query<{ last_seen_at: Date | null }>('SELECT last_seen_at FROM devices WHERE id = $1', [B.deviceId]);
      expect(seen.rows[0]?.last_seen_at).not.toBeNull();
      // Stored under B only.
      const leaked = await owner.query("SELECT 1 FROM events WHERE tenant_id = $1 AND type = 'ai_usage'", [A.id]);
      expect(leaked.rowCount).toBe(0);
    });
  });

  describe('console against PostgreSQL (S1-07)', () => {
    function cookieFrom(res: { headers: Record<string, unknown> }, name: string): string | null {
      const raw = res.headers['set-cookie'];
      const lines = raw === undefined ? [] : Array.isArray(raw) ? raw.map(String) : [String(raw)];
      const line = lines.find((l) => l.startsWith(`${name}=`));
      return line === undefined ? null : readCookie(line.split(';')[0], name);
    }

    async function login(user: FakeUser): Promise<string | null> {
      const start = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/auth/login?provider=generic' });
      const state = cookieFrom(start, STATE_COOKIE);
      const cb = await consoleApp.inject({
        method: 'GET',
        url: idp.authorize(String(start.headers.location), user),
        headers: { cookie: `${STATE_COOKIE}=${state ?? ''}` },
      });
      return cookieFrom(cb, SESSION_COOKIE);
    }

    async function invite(tenantId: string, email: string, role: string, issuer = idp.issuer): Promise<string> {
      const res = await owner.query<{ id: string }>(
        'INSERT INTO admins (tenant_id, oidc_issuer, email, role) VALUES ($1, $2, $3, $4) RETURNING id',
        [tenantId, issuer, email, role],
      );
      return res.rows[0]?.id ?? '';
    }

    const headers = (session: string, extra: Record<string, string> = {}) => ({ cookie: `${SESSION_COOKIE}=${session}`, ...extra });

    it('first login claims the invite (binds sub); other issuers and unverified e-mails cannot', async () => {
      const id = await invite(A.id, 'Owner@Alpha.example', 'owner');
      await invite(B.id, 'other-issuer@beta.example', 'owner', 'https://elsewhere.idp.test');
      expect(await login({ sub: 'u-other', email: 'other-issuer@beta.example', emailVerified: true })).toBeNull();
      expect(await login({ sub: 'u-unverified', email: 'owner@alpha.example', emailVerified: false })).toBeNull();
      const session = await login({ sub: 'u-owner', email: 'owner@alpha.example', emailVerified: true, amr: ['mfa'] });
      expect(session).not.toBeNull();
      const row = await owner.query<{ oidc_sub: string }>('SELECT oidc_sub FROM admins WHERE id = $1', [id]);
      expect(row.rows[0]?.oidc_sub).toBe('u-owner');
      const s = await owner.query<{ tenant_id: string; mfa: boolean }>('SELECT tenant_id, mfa FROM console_sessions WHERE id_hash = $1', [
        hashSessionToken(session ?? ''),
      ]);
      expect(s.rows[0]).toEqual({ tenant_id: A.id, mfa: true });
      // The claimed invite cannot be claimed again by another sub with the same e-mail.
      expect(await login({ sub: 'u-attacker', email: 'owner@alpha.example', emailVerified: true })).toBeNull();
    });

    it('viewer gets 403 on policy write; MFA owner writes a new audited version', async () => {
      await invite(A.id, 'viewer@alpha.example', 'viewer');
      const viewer = await login({ sub: 'u-viewer', email: 'viewer@alpha.example', emailVerified: true, amr: ['mfa'] });
      const ownerSession = await login({ sub: 'u-owner', email: 'owner@alpha.example', emailVerified: true, amr: ['mfa'] });
      if (viewer === null || ownerSession === null) throw new Error('login failed');

      const current = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/policy', headers: headers(viewer) });
      expect(current.statusCode).toBe(200);
      const { version, policy } = current.json<{ version: number; policy: Record<string, unknown> }>();
      const body = { expectedVersion: version, policy: { ...policy, mode: 'monitor_only' } };

      const denied = await consoleApp.inject({ method: 'PUT', url: '/api/v1/console/policy', headers: headers(viewer, { origin: ORIGIN }), payload: body });
      expect(denied.statusCode).toBe(403);

      const ok = await consoleApp.inject({ method: 'PUT', url: '/api/v1/console/policy', headers: headers(ownerSession, { origin: ORIGIN }), payload: body });
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toEqual({ version: version + 1, changes: ['mode'] });

      const stored = await owner.query<{ version: number; mode: string }>("SELECT version, body->>'mode' AS mode FROM policies WHERE tenant_id = $1", [A.id]);
      expect(stored.rows[0]).toEqual({ version: version + 1, mode: 'monitor_only' });
      const untouched = await owner.query<{ version: number }>('SELECT version FROM policies WHERE tenant_id = $1', [B.id]);
      expect(untouched.rows[0]?.version).toBe(3);
      await withTenant(A.id, async (c) => {
        const audit = await c.query<{ action: string; target: string }>('SELECT action, target FROM audit_log ORDER BY chain_seq DESC LIMIT 1');
        expect(audit.rows[0]).toEqual({ action: 'policy.update', target: `v${version + 1}:mode` });
        const verify = await c.query<{ broken: string | null }>('SELECT audit_log_verify() AS broken');
        expect(verify.rows[0]?.broken).toBeNull();
      });
      // S4-01: metadata + history resolve the actor; saving the same policy again adds no version.
      const meta = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/policy', headers: headers(viewer) });
      expect(meta.json()).toMatchObject({ version: version + 1, updatedBy: 'Owner@Alpha.example' });
      const hist = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/policy/history', headers: headers(viewer) });
      expect(hist.json<{ entries: unknown[] }>().entries[0]).toMatchObject({ version: version + 1, actor: 'Owner@Alpha.example', changes: ['mode'] });
      const again = await consoleApp.inject({
        method: 'PUT',
        url: '/api/v1/console/policy',
        headers: headers(ownerSession, { origin: ORIGIN }),
        payload: { ...body, expectedVersion: version + 1 },
      });
      expect(again.json()).toEqual({ version: version + 1, changes: [] });
      // The device sees the new policy.
      const dev = await signedInject(app, { method: 'GET', url: '/api/v1/policy', deviceId: A.deviceId, secret: A.deviceSecret });
      expect(dev.json().policy).toMatchObject({ version: version + 1, mode: 'monitor_only' });
    });

    it('events list is tenant-isolated; a demoted or removed admin loses access; logout revokes', async () => {
      await invite(B.id, 'admin@beta-team.example', 'admin');
      const session = await login({ sub: 'u-beta', email: 'admin@beta-team.example', emailVerified: true });
      if (session === null) throw new Error('login failed');
      const res = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/events?limit=200', headers: headers(session) });
      expect(res.statusCode).toBe(200);
      const events = res.json<{ events: { userEmail: string | null }[] }>().events;
      expect(events.length).toBeGreaterThan(0);
      for (const e of events) expect(e.userEmail).toBe('user@beta.example');

      await owner.query("UPDATE admins SET role = 'viewer' WHERE oidc_sub = 'u-beta'");
      const me = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/me', headers: headers(session) });
      expect(me.json()).toMatchObject({ role: 'viewer' });

      const out = await consoleApp.inject({ method: 'POST', url: '/api/v1/console/auth/logout', headers: headers(session, { origin: ORIGIN }) });
      expect(out.statusCode).toBe(204);
      expect((await consoleApp.inject({ method: 'GET', url: '/api/v1/console/me', headers: headers(session) })).statusCode).toBe(401);

      const again = await login({ sub: 'u-beta', email: 'admin@beta-team.example', emailVerified: true });
      expect(again).not.toBeNull();
      await owner.query("DELETE FROM admins WHERE oidc_sub = 'u-beta'");
      expect((await consoleApp.inject({ method: 'GET', url: '/api/v1/console/me', headers: headers(again ?? '') })).statusCode).toBe(401);
    });

    it('S4-02: devices list computes health in SQL with the shared thresholds, RLS-isolated', async () => {
      const ids: Record<string, string> = {};
      const seed: [string, string | null, string, boolean][] = [
        // name, last_seen_at offset, enrolled_at offset, revoked
        ['active', '-5 minutes', '-30 days', false],
        ['quiet', '-20 hours', '-30 days', false],
        ['stale', '-73 hours', '-30 days', false],
        ['never', null, '-10 days', false],
        ['fresh', null, '-1 minute', false],
        ['revoked', '-1 minute', '-30 days', true],
      ];
      for (const [name, seen, enrolled, revoked] of seed) {
        ids[name] = randomUUID();
        await owner.query(
          `INSERT INTO devices (id, tenant_id, secret_enc, user_email, browser, browser_version, extension_version, os,
                                enrolled_at, last_seen_at, revoked_at)
           VALUES ($1, $2, $3, $4, 'edge', '142', '0.1.0', 'win', now() + $5::interval,
                   CASE WHEN $6::text IS NULL THEN NULL ELSE now() + $6::interval END, CASE WHEN $7 THEN now() ELSE NULL END)`,
          [ids[name], A.id, randomBytes(40), `${name}@alpha.example`, enrolled, seen, revoked],
        );
      }
      await invite(A.id, 'devices-viewer@alpha.example', 'viewer');
      const session = await login({ sub: 'u-dev-viewer', email: 'devices-viewer@alpha.example', emailVerified: true });
      if (session === null) throw new Error('login failed');
      const res = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/devices', headers: headers(session) });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ devices: { id: string; health: string }[]; summary: Record<string, number> }>();
      const healthOf = new Map(body.devices.map((d) => [d.id, d.health]));
      for (const [name, expected] of [
        ['active', 'active'],
        ['quiet', 'quiet'],
        ['stale', 'stale'],
        ['never', 'stale'],
        ['fresh', 'active'],
        ['revoked', 'revoked'],
      ] as const) {
        expect(healthOf.get(ids[name] ?? ''), name).toBe(expected);
      }
      expect(healthOf.has(A.deviceId)).toBe(true);
      expect(healthOf.has(B.deviceId)).toBe(false);
      expect(Object.values(body.summary).reduce((a, b) => a + b, 0)).toBe(body.devices.length);
      expect(body.devices.map((d) => d.health).slice(0, 2)).toEqual(['stale', 'stale']);
      expect(body.devices.at(-1)?.health).toBe('revoked');
      const onlyStale = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/devices?health=stale', headers: headers(session) });
      expect(onlyStale.json<{ devices: { id: string }[] }>().devices.map((d) => d.id).sort()).toEqual([ids['never'], ids['stale']].sort());
    });

    it('S4-03: report aggregates count only the tenant and the Istanbul-day range', async () => {
      const ev = async (tenant: { id: string; deviceId: string }, type: string, ts: string, extra: Record<string, unknown>) => {
        const id = randomUUID();
        await owner.query('INSERT INTO events (id, tenant_id, device_id, type, ts, payload) VALUES ($1, $2, $3, $4, $5, $6)', [
          id,
          tenant.id,
          tenant.deviceId,
          type,
          ts,
          JSON.stringify({ id, type, ts, ...extra }),
        ]);
      };
      // Range 2026-10-10..2026-10-11 (Istanbul, UTC+3): [2026-10-09T21:00Z, 2026-10-11T21:00Z)
      await ev(A, 'dlp', '2026-10-09T21:00:00.000Z', { aiTool: 'chatgpt', action: 'monitor', counts: { tckn: 2, card: 1 } });
      await ev(A, 'dlp', '2026-10-11T20:59:59.000Z', { aiTool: 'chatgpt', action: 'block', counts: { tckn: 3 } });
      await ev(A, 'dlp', '2026-10-11T21:00:00.000Z', { aiTool: 'chatgpt', action: 'monitor', counts: { tckn: 100 } }); // 12 Oct
      await ev(A, 'dlp', '2026-10-09T20:59:59.000Z', { aiTool: 'chatgpt', action: 'monitor', counts: { tckn: 100 } }); // 9 Oct
      await ev(A, 'clickfix', '2026-10-10T08:00:00.000Z', { domain: 'verify-human.example', action: 'block' });
      await ev(A, 'clickfix', '2026-10-10T09:00:00.000Z', { domain: 'verify-human.example', action: 'block' });
      await ev(A, 'password_reuse', '2026-10-10T10:00:00.000Z', { domain: 'forum.example', action: 'monitor' });
      await ev(B, 'dlp', '2026-10-10T10:00:00.000Z', { aiTool: 'gemini', action: 'monitor', counts: { iban: 50 } });
      await ev(B, 'clickfix', '2026-10-10T10:00:00.000Z', { domain: 'b-only.example' });
      await owner.query(
        `INSERT INTO ai_usage_daily (tenant_id, user_email, ai_tool, day, visits) VALUES
           ($1, 'u1@alpha.example', 'chatgpt', '2026-10-10', 3), ($1, 'u2@alpha.example', 'chatgpt', '2026-10-11', 4),
           ($1, 'u1@alpha.example', 'chatgpt', '2026-10-12', 99), ($2, 'b@beta.example', 'gemini', '2026-10-10', 7)`,
        [A.id, B.id],
      );
      await owner.query(
        `INSERT INTO extensions (tenant_id, device_id, ext_id, name, version, install_type, permissions, risk_score)
         VALUES ($1, $2, 'risky', 'Risky <b>Ext</b>', '1', 'normal', '["<all_urls>","cookies"]', 65),
                ($3, $4, 'b-ext', 'B only', '1', 'normal', '["debugger"]', 45)`,
        [A.id, A.deviceId, B.id, B.deviceId],
      );

      const raw = await new PgConsoleStore(appPool).reportData(A.id, { from: '2026-10-10', to: '2026-10-11' });
      expect(raw.tenantName).toBe('alpha');
      expect(raw.devices).toBe(1);
      expect(raw.aiUsage).toEqual([{ tool: 'chatgpt', users: 2, visits: 7 }]);
      expect(raw.dlp.sort((x, y) => x.type.localeCompare(y.type))).toEqual([
        { tool: 'chatgpt', type: 'card', count: 1 },
        { tool: 'chatgpt', type: 'tckn', count: 5 },
      ]);
      expect(raw.dlpActions).toEqual([
        { key: 'block', count: 1 },
        { key: 'monitor', count: 1 },
      ]);
      expect(raw.clickfix).toEqual({ total: 2, domains: [{ key: 'verify-human.example', count: 2 }] });
      expect(raw.passwordReuse).toEqual({ total: 1, domains: [{ key: 'forum.example', count: 1 }] });
      expect(raw.extensions.find((e) => e.extId === 'risky')).toEqual({
        extId: 'risky',
        name: 'Risky <b>Ext</b>',
        risk: 65,
        devices: 1,
        permissions: ['<all_urls>', 'cookies'],
      });
      expect(JSON.stringify(raw)).not.toMatch(/b-only|B only|gemini|beta/);
    });

    it('ADR-0012: KVKK pack inputs are tenant-isolated, split messaging DLP and list policy changes with the admin', async () => {
      const ev = async (tenant: { id: string; deviceId: string }, type: string, extra: Record<string, unknown>) => {
        const id = randomUUID();
        const ts = new Date().toISOString();
        await owner.query('INSERT INTO events (id, tenant_id, device_id, type, ts, payload) VALUES ($1, $2, $3, $4, $5, $6)', [
          id,
          tenant.id,
          tenant.deviceId,
          type,
          ts,
          JSON.stringify({ id, type, ts, ...extra }),
        ]);
      };
      await ev(A, 'dlp', { aiTool: 'chatgpt', domain: 'chatgpt.com', action: 'mask', counts: { iban: 2 } });
      await ev(A, 'dlp', { domain: 'web.whatsapp.com', action: 'block', counts: { card: 1 } });
      await ev(A, 'bec_warn', { domain: 'google.com', action: 'warn', channel: 'page' });
      await ev(B, 'dlp', { domain: 'web.whatsapp.com', action: 'block', counts: { card: 40 } });
      const adminA = (await owner.query<{ id: string; email: string }>('SELECT id, email FROM admins WHERE tenant_id = $1 ORDER BY email LIMIT 1', [A.id])).rows[0];
      if (adminA === undefined) throw new Error('seed admin missing');
      await withTenant(A.id, (c) =>
        c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, $2, 'policy.update', 'v41:dlp,bec')", [A.id, `admin:${adminA.id}`]),
      );
      await withTenant(B.id, (c) => c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'policy.update', 'v99:mode')", [B.id]));

      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now());
      const raw = await new PgConsoleStore(appPool).complianceData(A.id, { from: today, to: today });
      expect(raw.tenantName).toBe('alpha');
      expect(raw.chainBrokenAt).toBeNull();
      expect(raw.policyChanges.at(-1)).toMatchObject({ version: 41, actor: adminA.email, changes: ['dlp', 'bec'] });
      expect(raw.policyChanges.some((c) => c.version === 99)).toBe(false);
      const dlp = raw.events.filter((e) => e.type === 'dlp');
      expect(dlp.find((e) => e.messaging)).toMatchObject({ action: 'block', count: 1 });
      expect(dlp.find((e) => !e.messaging && e.action === 'mask')).toMatchObject({ count: 1 });
      expect(raw.events.find((e) => e.type === 'bec_warn')).toMatchObject({ count: 1 });
      expect(raw.dlp.find((r) => r.type === 'card')).toEqual({ type: 'card', action: 'block', count: 1 });
      expect(raw.reportingDevices).toBe(1);
      expect(Object.values(raw.devices).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
    });

    it('ADR-0013: drill results count devices per campaign and scenario, tenant-isolated; drills stay out of the event list', async () => {
      const campaign = randomUUID();
      const drill = async (tenant: { id: string; deviceId: string }, scenario: string, outcome: string, c = campaign) => {
        const id = randomUUID();
        const ts = new Date().toISOString();
        await owner.query('INSERT INTO events (id, tenant_id, device_id, type, ts, payload) VALUES ($1, $2, $3, $4, $5, $6)', [
          id,
          tenant.id,
          tenant.deviceId,
          'drill',
          ts,
          JSON.stringify({ id, type: 'drill', ts, drill: { campaign: c, scenario, outcome } }),
        ]);
      };
      await drill(A, 'login', 'shown');
      await drill(A, 'login', 'shown'); // same device twice counts once
      await drill(A, 'login', 'failed');
      await drill(B, 'login', 'shown');
      await drill(B, 'login', 'closed');
      const store = new PgConsoleStore(appPool);
      const rows = (await store.drillResults(A.id)).filter((r) => r.campaign === campaign);
      expect(rows).toEqual([{ campaign, scenario: 'login', firstSeen: expect.any(Date), shown: 1, failed: 1, closed: 0 }]);
      const listed = await store.listEvents(A.id, { limit: 500 });
      expect(listed.rows.some((r) => r.event.type === 'drill')).toBe(false);
      expect((await store.listEvents(A.id, { limit: 10, type: 'drill' })).rows).toEqual([]);
    });

    it('F8: audit log and extension inventory are tenant-isolated; actors resolve; the chain verifies', async () => {
      const store = new PgConsoleStore(appPool);
      const adminA = (await owner.query<{ id: string; email: string }>('SELECT id, email FROM admins WHERE tenant_id = $1 ORDER BY email LIMIT 1', [A.id])).rows[0];
      if (adminA === undefined) throw new Error('seed admin missing');
      await withTenant(A.id, (c) =>
        c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'f8.first', ''), ($1, $2, 'f8.check', 'a-target')", [
          A.id,
          `admin:${adminA.id}`,
        ]),
      );
      await withTenant(B.id, (c) => c.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'b-only.action', 'b-only')", [B.id]));

      const rows = await store.listAudit(A.id, { limit: 200 });
      const check = rows.find((r) => r.action === 'f8.check');
      expect(check).toMatchObject({ actor: `admin:${adminA.id}`, actorEmail: adminA.email, target: 'a-target' });
      expect(rows.find((r) => r.action === 'f8.first')).toMatchObject({ actor: 'operator', actorEmail: null });
      expect(rows.map((r) => r.seq)).toEqual([...rows.map((r) => r.seq)].sort((x, y) => y - x));
      expect(JSON.stringify(rows)).not.toContain('b-only');
      const older = await store.listAudit(A.id, { limit: 200, beforeSeq: check?.seq ?? 0 });
      expect(older.every((r) => r.seq < (check?.seq ?? 0))).toBe(true);
      expect(older.some((r) => r.action === 'f8.first')).toBe(true);
      expect(await store.auditChainBrokenAt(A.id)).toBeNull();

      await owner.query(
        `INSERT INTO extensions (tenant_id, device_id, ext_id, name, version, install_type, permissions, risk_score)
         VALUES ($1, $2, 'f8-high', 'High', '2.0', 'normal', '["<all_urls>"]', 80),
                ($1, $2, 'f8-low', 'Low', '1.0', 'normal', '[]', 5),
                ($3, $4, 'b-f8', 'B only ext', '1', 'normal', '["debugger"]', 99)`,
        [A.id, A.deviceId, B.id, B.deviceId],
      );
      const ext = await store.listExtensions(A.id, 500);
      const ids = ext.map((e) => e.extId);
      expect(ids.indexOf('f8-high')).toBeLessThan(ids.indexOf('f8-low'));
      expect(ids.indexOf('f8-low')).toBeLessThan(ids.indexOf('ext')); // unscored last
      expect(ext.find((e) => e.extId === 'f8-high')).toMatchObject({ name: 'High', version: '2.0', risk: 80, devices: 1, permissions: ['<all_urls>'] });
      expect(JSON.stringify(ext)).not.toMatch(/b-f8|B only ext/);
    });

    it('ADR-0007: TOTP rows are tenant-isolated, steps are single-use and step-up upgrades only the own session', async () => {
      const store = new PgConsoleStore(appPool);
      const adminOf = async (t: Tenant) =>
        (await owner.query<{ id: string }>('SELECT a.id FROM admins a WHERE a.tenant_id = $1 LIMIT 1', [t.id])).rows[0]?.id ?? '';
      const a = await adminOf(A);
      const b = await adminOf(B);
      const sessA = randomBytes(32);
      const sessB = randomBytes(32);
      await store.createSession({ idHash: sessA, tenantId: A.id, adminId: a, mfa: false, idpMfa: false, expiresAt: new Date(Date.now() + 3_600_000) });
      await store.createSession({ idHash: sessB, tenantId: B.id, adminId: b, mfa: false, idpMfa: false, expiresAt: new Date(Date.now() + 3_600_000) });

      await store.resetTotp(A.id, a);
      expect(await store.startTotp(A.id, a, Buffer.from('sealed-a'))).toBe(true);
      expect(await store.startTotp(A.id, a, Buffer.from('sealed-a2'))).toBe(true); // pending may be replaced
      const hashes = Array.from({ length: 10 }, () => randomBytes(32));
      expect(await store.confirmTotp(A.id, a, 100, hashes, sessA)).toBe(true);
      expect(await store.startTotp(A.id, a, Buffer.from('overwrite'))).toBe(false);
      expect(await store.getTotp(A.id, a)).toEqual({ secretEnc: Buffer.from('sealed-a2'), confirmed: true, lastStep: 100, recoveryLeft: 10 });
      expect((await store.findSession(sessA))?.mfa).toBe(true);
      expect((await store.findSession(sessA))?.createdAt).toBeInstanceOf(Date);

      // Tenant B cannot see or touch tenant A's authenticator (RLS), and its session stays non-MFA.
      expect(await store.getTotp(B.id, a)).toBeNull();
      expect(await store.stepUpTotp(B.id, a, 200, sessB)).toBe(false);
      expect(await store.stepUpRecovery(B.id, a, hashes[0] ?? Buffer.alloc(32), sessB)).toBe(false);
      await store.resetTotp(B.id, a);
      expect((await store.getTotp(A.id, a))?.confirmed).toBe(true);
      expect((await store.findSession(sessB))?.mfa).toBe(false);

      // Replay protection and single-use recovery codes.
      expect(await store.stepUpTotp(A.id, a, 100, sessA)).toBe(false);
      expect(await store.stepUpTotp(A.id, a, 101, sessA)).toBe(true);
      expect(await store.stepUpRecovery(A.id, a, hashes[1] ?? Buffer.alloc(32), sessA)).toBe(true);
      expect(await store.stepUpRecovery(A.id, a, hashes[1] ?? Buffer.alloc(32), sessA)).toBe(false);
      expect((await store.getTotp(A.id, a))?.recoveryLeft).toBe(9);
      // Another admin's session hash is never upgraded through this admin's step-up.
      expect(await store.stepUpTotp(A.id, a, 102, sessB)).toBe(true);
      expect((await store.findSession(sessB))?.mfa).toBe(false);

      await expect(appPool.query('SELECT * FROM admin_totp')).rejects.toThrow();
      await store.resetTotp(A.id, a);
      expect(await store.getTotp(A.id, a)).toBeNull();
      const left = await owner.query('SELECT 1 FROM admin_recovery_codes WHERE admin_id = $1', [a]);
      expect(left.rowCount).toBe(0);
    });

    it('operator CLI: tenant, invite, token create/revoke work end to end with enrollment', async () => {
      const lines: string[] = [];
      const run = async (...argv: string[]) => {
        const parsed = parseCommand(argv);
        if (!parsed.ok) throw new Error(parsed.error);
        const cmd: Command = parsed.cmd;
        const out: string[] = [];
        await runCommand(owner, cmd, (l) => out.push(l));
        lines.push(...out);
        return out;
      };
      const tenantId = (await run('tenant:create', 'Gamma Ltd.'))[0]?.replace('tenantId: ', '') ?? '';
      expect(tenantId).toMatch(/^[0-9a-f-]{36}$/);
      await run('admin:invite', tenantId, 'google', 'Boss@Gmail.example', 'owner');
      await expect(run('admin:invite', tenantId, 'google', 'boss@gmail.example', 'viewer')).rejects.toBeInstanceOf(CliError);
      expect(await run('admin:list', tenantId)).toEqual([expect.stringMatching(/^boss@gmail\.example {2}owner {2}invited {2}2fa:no {2}last:-$/)]);
      // The invite is claimed by a Google login with the verified e-mail.
      const store = new PgConsoleStore(appPool);
      expect(await store.adminLogin('https://accounts.google.com', 'g-sub-1', 'boss@gmail.example')).toMatchObject({ tenantId, role: 'owner' });

      const created = await run('token:create', tenantId, '7');
      const tokenId = created[0]?.replace('tokenId: ', '') ?? '';
      const token = created[1]?.replace('enrollmentToken: ', '') ?? '';
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const stored = await owner.query<{ token_hash: Buffer; days: number }>(
        "SELECT token_hash, round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM enrollment_tokens WHERE id = $1",
        [tokenId],
      );
      expect(stored.rows[0]?.days).toBe(7);
      expect(stored.rows[0]?.token_hash.equals(hashEnrollmentToken(token))).toBe(true);
      expect(JSON.stringify(stored.rows)).not.toContain(token);

      const enroll = (t: string) =>
        app.inject({
          method: 'POST',
          url: '/api/v1/enroll',
          remoteAddress: '10.7.7.7',
          payload: { tenantId, enrollmentToken: t, deviceInfo: { browser: 'chrome', browserVersion: '142', extensionVersion: '0.1.0', os: 'win' } },
        });
      expect((await enroll(token)).statusCode).toBe(201);
      expect(await run('token:revoke', tokenId)).toEqual(['revoked']);
      expect((await enroll(token)).statusCode).toBe(401);
      await expect(run('token:revoke', tokenId)).rejects.toBeInstanceOf(CliError);
      const audit = await owner.query<{ action: string }>('SELECT action FROM audit_log WHERE tenant_id = $1 ORDER BY id', [tenantId]);
      // Self-hosted default: no plan row, so no limit and no end date.
      expect(audit.rows.map((r) => r.action)).toEqual(['tenant.create', 'admin.invite', 'enrollment_token.create', 'enrollment_token.revoke']);
      expect(await run('tenant:list')).toContain(`${tenantId}  Gamma Ltd.  (1 devices, unlimited)`);
    });

    describe('ADR-0014: plans, seat limit, trial', () => {
      const deviceInfo = { browser: 'chrome', browserVersion: '142', extensionVersion: '0.1.0', os: 'win' };
      let ip = 0;
      const enroll = (tenantId: string, token: string) => {
        ip += 1;
        return app.inject({
          method: 'POST',
          url: '/api/v1/enroll',
          // A fresh address per call: the per-IP enroll limit is not what is tested here.
          remoteAddress: `10.14.${Math.floor(ip / 250)}.${ip % 250}`,
          payload: { tenantId, enrollmentToken: token, deviceInfo },
        });
      };

      async function planTenant(seatLimit: number, endsInDays: number | null): Promise<{ id: string; token: string }> {
        const id = randomUUID();
        const token = randomBytes(24).toString('base64url');
        await owner.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [id, `plan-${seatLimit}`]);
        await owner.query("INSERT INTO enrollment_tokens (tenant_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')", [
          id,
          hashEnrollmentToken(token),
        ]);
        if (endsInDays !== null) {
          await owner.query(
            `INSERT INTO tenant_plans (tenant_id, plan, seat_limit, starts_at, ends_at)
             VALUES ($1, 'standard', $2, now() - interval '400 days', now() + make_interval(days => $3))`,
            [id, seatLimit, endsInDays],
          );
        }
        return { id, token };
      }

      it('the app role reads only its own plan and can never write one', async () => {
        const own = await withTenant(A.id, (c) => c.query<{ tenant_id: string }>('SELECT tenant_id FROM tenant_plans'));
        expect(own.rows.map((r) => r.tenant_id)).toEqual([A.id]);
        for (const sql of [
          'UPDATE tenant_plans SET seat_limit = 100000 WHERE tenant_id = $1',
          'DELETE FROM tenant_plans WHERE tenant_id = $1',
          "INSERT INTO tenant_plans (tenant_id, plan, seat_limit, ends_at) VALUES ($1, 'enterprise', 100000, now() + interval '9 years')",
        ]) {
          await expect(withTenant(A.id, (c) => c.query(sql, [A.id])), sql).rejects.toThrow(/permission denied/);
        }
      });

      it('enrollment stops at the limit plus tolerance; old and revoked devices free seats; existing devices keep working', async () => {
        const t = await planTenant(1, 30); // allowance: 1 + 2
        const created: { deviceId: string; deviceSecret: string }[] = [];
        for (let i = 0; i < 3; i++) {
          const res = await enroll(t.id, t.token);
          expect(res.statusCode, `device ${i + 1}`).toBe(201);
          created.push(res.json());
        }
        const [first, second] = created;
        if (first === undefined || second === undefined) throw new Error('enroll failed');
        const refused = await enroll(t.id, t.token);
        expect(refused.statusCode).toBe(403);
        expect(refused.json()).toMatchObject({ error: 'seat_limit_reached' });
        expect((await owner.query('SELECT 1 FROM devices WHERE tenant_id = $1', [t.id])).rowCount).toBe(3);
        // Devices already enrolled are never cut off.
        const policy = await signedInject(app, { method: 'GET', url: '/api/v1/policy', deviceId: first.deviceId, secret: first.deviceSecret });
        expect(policy.statusCode).toBe(200);

        // Not seen for 31 days: no longer a seat.
        await owner.query("UPDATE devices SET enrolled_at = now() - interval '40 days', last_seen_at = now() - interval '31 days' WHERE id = $1", [
          first.deviceId,
        ]);
        expect((await enroll(t.id, t.token)).statusCode).toBe(201);
        expect((await enroll(t.id, t.token)).statusCode).toBe(403);

        // Revoking through the console frees a seat, audited; other tenants cannot revoke it.
        const consoleStore = new PgConsoleStore(appPool);
        expect(await consoleStore.revokeDevice(B.id, second.deviceId, 'admin:x')).toBe(false);
        expect(await consoleStore.revokeDevice(t.id, second.deviceId, 'admin:x')).toBe(true);
        expect(await consoleStore.revokeDevice(t.id, second.deviceId, 'admin:x')).toBe(false);
        const audit = await owner.query<{ action: string; target: string }>(
          "SELECT action, target FROM audit_log WHERE tenant_id = $1 AND action = 'device.revoke'",
          [t.id],
        );
        expect(audit.rows).toEqual([{ action: 'device.revoke', target: second.deviceId }]);
        const revokedCall = await signedInject(app, { method: 'GET', url: '/api/v1/policy', deviceId: second.deviceId, secret: second.deviceSecret });
        expect(revokedCall.statusCode).toBe(401);
        expect((await enroll(t.id, t.token)).statusCode).toBe(201);

        expect(await consoleStore.planInfo(t.id)).toMatchObject({ plan: { name: 'standard', seatLimit: 1 }, activeSeats: 3 });
      });

      it('seats are users: a second browser of a seated user enrolls even when full; e-mail case does not matter', async () => {
        const t = await planTenant(1, 30); // allowance 3
        const as = (email: string | null) => {
          ip += 1;
          return app.inject({
            method: 'POST',
            url: '/api/v1/enroll',
            remoteAddress: `10.15.${Math.floor(ip / 250)}.${ip % 250}`,
            payload: { tenantId: t.id, enrollmentToken: t.token, deviceInfo: { ...deviceInfo, ...(email === null ? {} : { userEmail: email }) } },
          });
        };
        expect((await as('ayse@corp.example')).statusCode).toBe(201);
        expect((await as('mehmet@corp.example')).statusCode).toBe(201);
        expect((await as(null)).statusCode).toBe(201); // no e-mail: a seat of its own
        expect((await as('can@corp.example')).statusCode).toBe(403); // 3 seats = allowance
        expect((await as(null)).statusCode).toBe(403);
        expect((await as('AYSE@corp.example')).statusCode).toBe(201); // her Edge: same seat
        const consoleStore = new PgConsoleStore(appPool);
        expect((await consoleStore.planInfo(t.id)).activeSeats).toBe(3);
        expect((await owner.query('SELECT 1 FROM devices WHERE tenant_id = $1', [t.id])).rowCount).toBe(4);
      });

      it('concurrent enrollments never overshoot the allowance', async () => {
        const t = await planTenant(1, 30);
        const results = await Promise.all(Array.from({ length: 10 }, () => enroll(t.id, t.token)));
        const codes = results.map((r) => r.statusCode);
        expect(codes.filter((c) => c === 201)).toHaveLength(3);
        expect(codes.filter((c) => c === 403)).toHaveLength(7);
        expect((await owner.query('SELECT 1 FROM devices WHERE tenant_id = $1', [t.id])).rowCount).toBe(3);
      });

      it('grace keeps enrollment open; after it new devices get plan_expired; no plan means unlimited', async () => {
        const grace = await planTenant(5, -1);
        expect((await enroll(grace.id, grace.token)).statusCode).toBe(201);
        const expired = await planTenant(5, -15);
        const res = await enroll(expired.id, expired.token);
        expect(res.statusCode).toBe(403);
        expect(res.json()).toMatchObject({ error: 'plan_expired' });
        const unlimited = await planTenant(1, null);
        for (let i = 0; i < 5; i++) expect((await enroll(unlimited.id, unlimited.token)).statusCode).toBe(201);

        const consoleStore = new PgConsoleStore(appPool);
        expect(await consoleStore.planInfo(unlimited.id)).toMatchObject({ plan: null, activeSeats: 5 });
        expect((await consoleStore.planInfo(expired.id)).plan?.endsAt.getTime()).toBeLessThan(Date.now() - 14 * 86_400_000);
      });

      it('operator CLI: tenant:create is unlimited, --trial starts a 30-day trial; plan:set ends after the Istanbul day; plan:clear makes it unlimited', async () => {
        const run = async (...argv: string[]) => {
          const parsed = parseCommand(argv);
          if (!parsed.ok) throw new Error(parsed.error);
          const out: string[] = [];
          await runCommand(owner, parsed.cmd, (l) => out.push(l));
          return out;
        };
        const free = await run('tenant:create', 'Epsilon Ltd.');
        expect(free[1]).toBe('plan: none (unlimited)');
        expect(await run('plan:show', free[0]?.replace('tenantId: ', '') ?? '')).toEqual(['unlimited · 0 active users']);

        const created = await run('tenant:create', 'Delta A.Ş.', '--trial');
        const tenantId = created[0]?.replace('tenantId: ', '') ?? '';
        expect(created[1]).toMatch(/^trial: 25 users until /);
        const trial = await owner.query<{ plan: string; seat_limit: number; days: number }>(
          'SELECT plan, seat_limit, round(extract(epoch FROM ends_at - now()) / 86400)::int AS days FROM tenant_plans WHERE tenant_id = $1',
          [tenantId],
        );
        expect(trial.rows[0]).toEqual({ plan: 'trial', seat_limit: 25, days: 30 });
        expect((await run('plan:show', tenantId))[0]).toMatch(/^trial · 0 \/ 25 active users \(enrollment up to 28\) · ends .* · active$/);

        expect(await run('plan:set', tenantId, 'standard', '250', '2027-12-01')).toEqual(['standard: 250 users until 2027-12-01T21:00:00.000Z']);
        await expect(run('plan:set', randomUUID(), 'standard', '1', '2027-12-01')).rejects.toThrow();
        expect(await run('plan:clear', tenantId)).toEqual(['plan removed: unlimited']);
        await expect(run('plan:clear', tenantId)).rejects.toBeInstanceOf(CliError);
        expect(await run('plan:show', tenantId)).toEqual(['unlimited · 0 active users']);
        const audit = await owner.query<{ target: string }>(
          "SELECT target FROM audit_log WHERE tenant_id = $1 AND action = 'plan.update' ORDER BY id",
          [tenantId],
        );
        expect(audit.rows.map((r) => r.target)).toEqual(['trial:25', 'standard:250:2027-12-01', 'unlimited']);
      });
    });

    describe('ADR-0023: MSSP memberships, tenant switch, customer overview', () => {
      const cookieOf = (session: string) => `${SESSION_COOKIE}=${session}`;
      const switchTo = (session: string, adminId: string) =>
        consoleApp.inject({
          method: 'POST',
          url: '/api/v1/console/session/switch',
          payload: JSON.stringify({ adminId }),
          headers: { cookie: cookieOf(session), origin: ORIGIN, 'content-type': 'application/json' },
        });
      const sessionRow = async (session: string) =>
        (
          await owner.query<{ tenant_id: string; admin_id: string; mfa: boolean; idp_mfa: boolean; created_at: Date; expires_at: Date; revoked: boolean }>(
            'SELECT tenant_id, admin_id, mfa, idp_mfa, created_at, expires_at, revoked_at IS NOT NULL AS revoked FROM console_sessions WHERE id_hash = $1',
            [hashSessionToken(session)],
          )
        ).rows[0];
      const insertEvent = (tenant: Tenant, type: string, ago: string) =>
        owner.query(`INSERT INTO events (id, tenant_id, device_id, type, ts, payload) VALUES ($1, $2, $3, $4, now() - $5::interval, '{}')`, [
          randomUUID(),
          tenant.id,
          tenant.deviceId,
          type,
          ago,
        ]);

      it('one identity, several tenants: login claims every invite; memberships, switch and overview stay inside that identity', async () => {
        const M1 = await seedTenant('mssp-one');
        const M2 = await seedTenant('mssp-two');
        // Same e-mail invited in two tenants (per-tenant uniqueness), still unique within one tenant.
        const inM1 = await invite(M1.id, 'Soc@Mssp.example', 'owner');
        const inM2 = await invite(M2.id, 'soc@mssp.example', 'viewer');
        await expect(invite(M1.id, 'SOC@mssp.example', 'viewer')).rejects.toThrow(/duplicate key/);

        const first = await login({ sub: 'u-soc', email: 'soc@mssp.example', emailVerified: true });
        if (first === null) throw new Error('login failed');
        const bound = await owner.query<{ oidc_sub: string }>('SELECT oidc_sub FROM admins WHERE id = ANY($1)', [[inM1, inM2]]);
        expect(bound.rows.map((r) => r.oidc_sub)).toEqual(['u-soc', 'u-soc']);
        const landed = await sessionRow(first);
        expect([M1.id, M2.id]).toContain(landed?.tenant_id);
        const [here, there] = landed?.tenant_id === M1.id ? [inM1, inM2] : [inM2, inM1];

        // Memberships: exactly this identity's two rows, names from the tenants table.
        const list = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/session/tenants', headers: { cookie: cookieOf(first) } });
        expect(list.statusCode).toBe(200);
        expect(list.json()).toEqual({
          tenants: [
            { adminId: inM1, tenantName: 'mssp-one', role: 'owner', current: here === inM1 },
            { adminId: inM2, tenantName: 'mssp-two', role: 'viewer', current: here === inM2 },
          ],
        });
        // The definer function needs a live session hash; it cannot enumerate anything else.
        expect((await appPool.query('SELECT * FROM console_memberships($1)', [randomBytes(32)])).rowCount).toBe(0);
        const seededA = (
          await owner.query<{ id_hash: Buffer }>(
            "SELECT s.id_hash FROM console_sessions s JOIN admins a ON a.id = s.admin_id WHERE s.tenant_id = $1 AND a.oidc_sub = 'sub-alpha' AND s.revoked_at IS NULL LIMIT 1",
            [A.id],
          )
        ).rows[0];
        const ofA = await appPool.query<{ tenant_id: string }>('SELECT tenant_id FROM console_memberships($1)', [seededA?.id_hash]);
        expect(ofA.rows.map((r) => r.tenant_id)).toEqual([A.id]);
        await expect(appPool.query('SELECT * FROM admins')).rejects.toThrow();
        await expect(appPool.query('SELECT * FROM tenants')).rejects.toThrow();

        // The soc identity cannot switch into tenant A (an admin id of another identity): 404.
        const aAdmin = (await owner.query<{ id: string }>("SELECT id FROM admins WHERE tenant_id = $1 AND oidc_sub = 'sub-alpha'", [A.id])).rows[0]?.id ?? '';
        expect((await switchTo(first, aAdmin)).statusCode).toBe(404);
        expect((await sessionRow(first))?.revoked).toBe(false);

        // Switch: new session in the target tenant, old one revoked, same login time and expiry.
        const before = await sessionRow(first);
        const res = await switchTo(first, there);
        expect(res.statusCode).toBe(204);
        const next = cookieFrom(res, SESSION_COOKIE);
        if (next === null) throw new Error('no cookie');
        expect(next).not.toBe(first);
        const after = await sessionRow(next);
        expect((await sessionRow(first))?.revoked).toBe(true);
        expect(after).toMatchObject({ admin_id: there, mfa: false, idp_mfa: false, revoked: false });
        expect(after?.tenant_id).toBe(there === inM1 ? M1.id : M2.id);
        expect(after?.created_at.getTime()).toBe(before?.created_at.getTime());
        expect(after?.expires_at.getTime()).toBe(before?.expires_at.getTime());
        expect((await consoleApp.inject({ method: 'GET', url: '/api/v1/console/me', headers: { cookie: cookieOf(first) } })).statusCode).toBe(401);
        const me = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/me', headers: { cookie: cookieOf(next) } });
        expect(me.json()).toMatchObject({ role: there === inM1 ? 'owner' : 'viewer' });

        // Audit in both tenants, chains intact, no detail about the other tenant.
        const checks: [string, string, string][] = [
          [landed?.tenant_id ?? '', 'session.switch_out', here],
          [after?.tenant_id ?? '', 'session.switch_in', there],
        ];
        for (const [t, action, admin] of checks) {
          await withTenant(t, async (c) => {
            const last = await c.query<{ actor: string; action: string; target: string }>('SELECT actor, action, target FROM audit_log ORDER BY chain_seq DESC LIMIT 1');
            expect(last.rows[0]).toEqual({ actor: `admin:${admin}`, action, target: '' });
            expect((await c.query<{ broken: string | null }>('SELECT audit_log_verify() AS broken')).rows[0]?.broken).toBeNull();
          });
        }

        // RLS unchanged: the target tenant's context sees only its own admins.
        await withTenant(after?.tenant_id ?? '', async (c) => {
          const admins = await c.query<{ tenant_id: string }>('SELECT tenant_id FROM admins');
          expect(new Set(admins.rows.map((r) => r.tenant_id))).toEqual(new Set([after?.tenant_id]));
        });

        // Overview: aggregates for the two memberships only (A's events never counted).
        await insertEvent(M1, 'dlp', '1 hour');
        await insertEvent(M1, 'drill', '1 hour');
        await insertEvent(M2, 'clickfix', '10 days');
        await insertEvent(A, 'dlp', '1 minute');
        const overview = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/mssp/overview', headers: { cookie: cookieOf(next) } });
        expect(overview.statusCode).toBe(200);
        type Row = { tenantName: string; summary: { planState: string; activeSeats: number; eventsByType: Record<string, number>; lastEventAt: string | null } };
        const rows = overview.json<{ rows: Row[] }>().rows;
        expect(rows.map((r) => r.tenantName)).toEqual(['mssp-one', 'mssp-two']);
        expect(rows[0]?.summary).toMatchObject({ planState: 'active', activeSeats: 1, eventsByType: { dlp: 1 } });
        expect(rows[1]?.summary).toMatchObject({ planState: 'active', activeSeats: 1, eventsByType: {} });
        expect(Date.parse(rows[1]?.summary.lastEventAt ?? '')).toBeLessThan(Date.now() - 9 * 86_400_000);
        for (const needle of ['user@mssp-one.example', 'user@alpha.example', A.id, M1.id, M2.id]) expect(overview.body).not.toContain(needle);

        // The next login lands in the tenant used last; a new invite becomes a membership at that login.
        const M3 = await seedTenant('mssp-three');
        const inM3 = await invite(M3.id, 'soc@mssp.example', 'admin');
        const stale = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/session/tenants', headers: { cookie: cookieOf(next) } });
        expect(stale.json<{ tenants: unknown[] }>().tenants).toHaveLength(2);
        const again = await login({ sub: 'u-soc', email: 'soc@mssp.example', emailVerified: true });
        if (again === null) throw new Error('login failed');
        expect((await sessionRow(again))?.admin_id).toBe(there);
        const three = await consoleApp.inject({ method: 'GET', url: '/api/v1/console/session/tenants', headers: { cookie: cookieOf(again) } });
        expect(three.json<{ tenants: { adminId: string }[] }>().tenants.map((t) => t.adminId).sort()).toEqual([inM1, inM2, inM3].sort());
        // Another identity with the same e-mail cannot take over a bound membership.
        expect(await login({ sub: 'u-impostor', email: 'soc@mssp.example', emailVerified: true })).toBeNull();
      });

      it('an IdP-MFA login keeps MFA across a switch; a TOTP step-up does not', async () => {
        const N1 = await seedTenant('mssp-mfa-one');
        const N2 = await seedTenant('mssp-mfa-two');
        await invite(N1.id, 'mfa@mssp.example', 'owner');
        await invite(N2.id, 'mfa@mssp.example', 'owner');
        const s = await login({ sub: 'u-mfa', email: 'mfa@mssp.example', emailVerified: true, amr: ['mfa'] });
        if (s === null) throw new Error('login failed');
        const tenants = (await consoleApp.inject({ method: 'GET', url: '/api/v1/console/session/tenants', headers: { cookie: cookieOf(s) } })).json<{
          tenants: { adminId: string; current: boolean }[];
        }>().tenants;
        const target = tenants.find((t) => !t.current)?.adminId ?? '';
        const res = await switchTo(s, target);
        const next = cookieFrom(res, SESSION_COOKIE) ?? '';
        expect(await sessionRow(next)).toMatchObject({ mfa: true, idp_mfa: true });

        // Simulate a TOTP step-up on a session without IdP MFA: the flag is not carried over.
        await owner.query('UPDATE console_sessions SET mfa = true, idp_mfa = false WHERE id_hash = $1', [hashSessionToken(next)]);
        const back = tenants.find((t) => t.current)?.adminId ?? '';
        const res2 = await switchTo(next, back);
        expect(res2.statusCode).toBe(204);
        expect(await sessionRow(cookieFrom(res2, SESSION_COOKIE) ?? '')).toMatchObject({ mfa: false, idp_mfa: false });
      });
    });

    it('session lookups are exact-match only and invisible across tenants', async () => {
      await expect(appPool.query('SELECT * FROM console_sessions')).rejects.toThrow();
      const res = await appPool.query('SELECT * FROM console_session_lookup($1)', [randomBytes(32)]);
      expect(res.rowCount).toBe(0);
      const none = await appPool.query("SELECT * FROM admin_login_lookup('', 'x', 'a@b.c')");
      expect(none.rowCount).toBe(0);
    });
  });

  describe('SIEM export against PostgreSQL (ADR-0021)', () => {
    let siemApp: FastifyInstance;
    const sent: { transport: string; target: unknown; events: readonly SiemEvent[] }[] = [];
    let fail: DeliveryResult | null = null;
    const transports: Transports = {
      webhook: async (target, events) => {
        sent.push({ transport: 'webhook', target, events });
        return fail ?? { ok: true };
      },
      syslog: async (target, events) => {
        sent.push({ transport: 'syslog', target, events });
        return fail ?? { ok: true };
      },
    };

    beforeAll(async () => {
      siemApp = buildServer({
        store: new PgStore(appPool),
        secretKey: key,
        console: {
          store: new PgConsoleStore(appPool),
          oidc: new OpenIdService([]),
          publicOrigin: ORIGIN,
          siem: { store: new PgSiemStore(appPool), transports },
        },
      });
      await siemApp.ready();
    });
    afterAll(async () => {
      await siemApp?.close();
    });

    async function mfaSession(t: Tenant, role: 'owner' | 'admin' | 'viewer'): Promise<{ cookie: string; adminId: string }> {
      const res = await owner.query<{ id: string }>(
        "INSERT INTO admins (tenant_id, oidc_issuer, oidc_sub, email, role) VALUES ($1, 'https://siem.idp.test', $2, $3, $4) RETURNING id",
        [t.id, `siem-${randomUUID()}`, `siem-${role}-${randomUUID().slice(0, 6)}@corp.example.test`, role],
      );
      const adminId = res.rows[0]?.id ?? '';
      const token = randomBytes(32).toString('base64url');
      await new PgConsoleStore(appPool).createSession({ idHash: hashSessionToken(token), tenantId: t.id, adminId, mfa: true, idpMfa: true, expiresAt: new Date(Date.now() + 3_600_000) });
      return { cookie: `${SESSION_COOKIE}=${token}`, adminId };
    }
    const send = (cookie: string, method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) =>
      siemApp.inject({
        method,
        url,
        headers: { cookie, origin: ORIGIN, ...(payload === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
      });
    const body = (over: { webhook?: boolean; syslog?: boolean; host?: string } = {}) => ({
      webhook: { enabled: over.webhook ?? false, url: 'https://siem.corp-a.example.com/hook' },
      syslog: { enabled: over.syslog ?? false, host: over.host ?? 'syslog.corp-a.example.com', port: 6514, caPem: null },
    });

    it('siem_settings is RLS-isolated; the app role reaches it only in tenant context or via siem_due_tenants (ids only)', async () => {
      await expect(appPool.query('SELECT * FROM siem_settings')).rejects.toThrow();
      const fn = await owner.query<{ prosecdef: boolean; ret: string }>(
        "SELECT p.prosecdef, pg_get_function_result(p.oid) AS ret FROM pg_proc p WHERE p.proname = 'siem_due_tenants'",
      );
      expect(fn.rows[0]).toEqual({ prosecdef: true, ret: 'TABLE(tenant_id uuid)' });
      await withTenant(A.id, async (c) => {
        const rows = await c.query<{ tenant_id: string }>('SELECT tenant_id FROM siem_settings');
        expect(rows.rows.map((r) => r.tenant_id)).toEqual([A.id]);
        const upd = await c.query('UPDATE siem_settings SET syslog_enabled = true WHERE tenant_id = $1', [B.id]);
        expect(upd.rowCount).toBe(0);
      });
      await expect(withTenant(A.id, (c) => c.query('DELETE FROM siem_settings'))).rejects.toThrow(/permission denied/);
      // The schema refuses an enabled webhook without URL and secret, whatever the caller.
      await expect(owner.query('UPDATE siem_settings SET webhook_enabled = true WHERE tenant_id = $1', [A.id])).rejects.toThrow(/check constraint/);
    });

    it('API: viewer 403; MFA admin rotates (sealed at rest), saves and tests with audit entries; B sees nothing of A', async () => {
      const viewer = await mfaSession(A, 'viewer');
      expect((await send(viewer.cookie, 'GET', '/api/v1/console/siem')).statusCode).toBe(403);
      expect((await send(viewer.cookie, 'PUT', '/api/v1/console/siem', body())).statusCode).toBe(403);

      const admin = await mfaSession(A, 'admin');
      const rotated = await send(admin.cookie, 'POST', '/api/v1/console/siem/rotate-secret', {});
      expect(rotated.statusCode).toBe(200);
      const secret = (rotated.json() as { secret: string }).secret;
      const stored = await owner.query<{ webhook_secret_enc: Buffer }>('SELECT webhook_secret_enc FROM siem_settings WHERE tenant_id = $1', [A.id]);
      expect(stored.rows[0]?.webhook_secret_enc.toString('latin1')).not.toContain(secret);
      expect(openWebhookSecret(deriveSiemKey(key), A.id, stored.rows[0]?.webhook_secret_enc ?? Buffer.alloc(0))).toBe(secret);

      const saved = await send(admin.cookie, 'PUT', '/api/v1/console/siem', body({ webhook: true, syslog: true }));
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toMatchObject({ webhook: { enabled: true, hasSecret: true }, syslog: { enabled: true }, updatedBy: expect.stringMatching(/^siem-admin-/) });
      expect(saved.body).not.toContain(secret);

      sent.length = 0;
      const tested = await send(admin.cookie, 'POST', '/api/v1/console/siem/test', {});
      expect(tested.json()).toEqual({ results: [{ transport: 'webhook', ok: true, errorCode: null }, { transport: 'syslog', ok: true, errorCode: null }] });
      expect(sent[0]?.target).toEqual({ url: 'https://siem.corp-a.example.com/hook', secret });

      const audit = await owner.query<{ action: string; target: string; actor: string }>(
        "SELECT action, target, actor FROM audit_log WHERE tenant_id = $1 AND action LIKE 'siem.%' ORDER BY id",
        [A.id],
      );
      expect(audit.rows).toEqual([
        { action: 'siem.secret_rotate', target: 'webhook', actor: `admin:${admin.adminId}` },
        { action: 'siem.update', target: 'webhook=on,syslog=on', actor: `admin:${admin.adminId}` },
        { action: 'siem.test', target: 'webhook=ok,syslog=ok', actor: `admin:${admin.adminId}` },
      ]);
      expect(JSON.stringify(audit.rows)).not.toContain(secret);
      const chain = await withTenant(A.id, (c) => c.query<{ bad: string | null }>('SELECT audit_log_verify() AS bad'));
      expect(chain.rows[0]?.bad).toBeNull();

      const other = await mfaSession(B, 'owner');
      const seen = await send(other.cookie, 'GET', '/api/v1/console/siem');
      expect(seen.json()).toMatchObject({ webhook: { enabled: false, url: null, hasSecret: false }, syslog: { host: 'syslog.beta.example' } });
      expect(seen.body).not.toContain('corp-a');
      expect((await send(other.cookie, 'POST', '/api/v1/console/siem/test', {})).statusCode).toBe(409);

      // Turn A off again so the worker test starts from a known state.
      expect((await send(admin.cookie, 'PUT', '/api/v1/console/siem', body())).statusCode).toBe(200);
    });

    it('worker: starts at enable time, exact (received_at, id) cursor, settle lag, no drills/heartbeats, other tenants invisible, back-off', async () => {
      const store = new PgSiemStore(appPool);
      const admin = await mfaSession(A, 'admin');
      expect((await send(admin.cookie, 'PUT', '/api/v1/console/siem', body({ syslog: true }))).statusCode).toBe(200);
      const enabledAt = await store.getSettings(A.id);
      expect(enabledAt?.cursor.id).toBe('00000000-0000-0000-0000-000000000000');
      // Pretend SIEM was enabled an hour ago; an event from before that must never be exported.
      await owner.query("UPDATE siem_settings SET cursor_received_at = now() - interval '1 hour' WHERE tenant_id = $1", [A.id]);
      const insert = (t: Tenant, id: string, type: string, receivedAt: string) =>
        owner.query('INSERT INTO events (id, tenant_id, device_id, type, ts, received_at, payload) VALUES ($1, $2, $3, $4, now(), $5::timestamptz, $6)', [
          id,
          t.id,
          t.deviceId,
          type,
          receivedAt,
          JSON.stringify({ id, type, ts: new Date().toISOString(), ...(type === 'dlp' ? { action: 'block', counts: { tckn: 1 }, domain: 'chatgpt.com' } : {}) }),
        ]);
      const base = (await owner.query<{ t: string }>("SELECT date_trunc('milliseconds', now() - interval '30 minutes')::text AS t")).rows[0]?.t ?? '';
      const at = async (expr: string) => (await owner.query<{ t: string }>(`SELECT (${expr})::text AS t`, [base])).rows[0]?.t ?? '';
      const first = 'ffffffff-0000-4000-8000-000000000001'; // larger id, earlier microsecond
      const second = '00000000-0000-4000-8000-000000000002';
      await insert(A, randomUUID(), 'dlp', await at("$1::timestamptz - interval '2 hours'"));
      await insert(A, first, 'dlp', await at("$1::timestamptz + interval '1 microsecond'"));
      await insert(A, second, 'dlp', await at("$1::timestamptz + interval '2 microseconds'"));
      await insert(A, randomUUID(), 'heartbeat', await at('$1::timestamptz'));
      await insert(A, randomUUID(), 'drill', await at('$1::timestamptz'));
      await insert(B, randomUUID(), 'dlp', await at('$1::timestamptz'));
      await insert(A, randomUUID(), 'dlp', (await owner.query<{ t: string }>('SELECT now()::text AS t')).rows[0]?.t ?? ''); // within the settle lag

      const s = await store.getSettings(A.id);
      if (s === null) throw new Error('no settings');
      const rows = await store.readEvents(A.id, s.cursor, 10);
      expect(rows.map((r) => r.event?.id)).toEqual([first, second]);
      expect(rows[0]?.event).toMatchObject({ type: 'dlp', userEmail: 'user@alpha.example', deviceId: A.deviceId, counts: { tckn: 1 } });
      // Same millisecond, next microsecond: an exact cursor returns only the second event.
      const afterFirst = await store.readEvents(A.id, rows[0]?.cursor ?? s.cursor, 10);
      expect(afterFirst.map((r) => r.event?.id)).toEqual([second]);

      expect(await store.dueTenants(100)).toContain(A.id);
      expect(await store.dueTenants(100)).not.toContain(B.id);

      const deps = { store, transports, key: deriveSiemKey(key), log: () => undefined };
      sent.length = 0;
      fail = { ok: false, code: 'connect_failed' };
      expect(await deliverTenant(deps, A.id)).toMatchObject({ kind: 'failed', code: 'connect_failed' });
      fail = null;
      const failed = await owner.query<{ last_error_code: string; consecutive_failures: number; waiting: boolean; cursor_id: string }>(
        'SELECT last_error_code, consecutive_failures, next_attempt_at > now() AS waiting, cursor_id FROM siem_settings WHERE tenant_id = $1',
        [A.id],
      );
      expect(failed.rows[0]).toEqual({ last_error_code: 'connect_failed', consecutive_failures: 1, waiting: true, cursor_id: '00000000-0000-0000-0000-000000000000' });
      expect(await store.dueTenants(100)).not.toContain(A.id);

      expect(await deliverTenant(deps, A.id)).toEqual({ kind: 'delivered', events: 2 });
      expect(sent.at(-1)?.events.map((e) => e.id)).toEqual([first, second]);
      const done = await store.getSettings(A.id);
      expect(done).toMatchObject({ consecutiveFailures: 0, cursor: { id: second } });
      expect(done?.lastSuccessAt).toBeInstanceOf(Date);
      expect(await deliverTenant(deps, A.id)).toEqual({ kind: 'idle' });
      // A stale cursor (settings re-saved meanwhile) is not written.
      expect(await store.markDelivered(A.id, s.cursor, rows[0]?.cursor ?? s.cursor)).toBe(false);
    });
  });

  describe('console management against PostgreSQL (ADR-0024)', () => {
    const SEED_ISSUER = 'https://seed.idp.test';
    const GOOGLE = 'https://accounts.google.com';
    let manage: PgManageStore;
    let mgmtApp: FastifyInstance;

    beforeAll(async () => {
      manage = new PgManageStore(appPool);
      mgmtApp = buildServer({
        store: new PgStore(appPool),
        secretKey: key,
        console: {
          store: new PgConsoleStore(appPool),
          oidc: new OpenIdService([]),
          publicOrigin: ORIGIN,
          manage: { store: manage, providers: [{ id: 'google', issuer: GOOGLE }] },
        },
      });
      await mgmtApp.ready();
    });
    afterAll(async () => {
      await mgmtApp?.close();
    });

    const ownerIdOf = async (tenantId: string): Promise<string> =>
      (await owner.query<{ id: string }>("SELECT id FROM admins WHERE tenant_id = $1 AND role = 'owner' ORDER BY created_at LIMIT 1", [tenantId])).rows[0]?.id ?? '';
    const addAdmin = async (tenantId: string, role: string, sub: string | null, email = `${randomUUID().slice(0, 8)}@mgmt.example`): Promise<string> =>
      (
        await owner.query<{ id: string }>('INSERT INTO admins (tenant_id, oidc_issuer, oidc_sub, email, role) VALUES ($1, $2, $3, $4, $5) RETURNING id', [
          tenantId,
          SEED_ISSUER,
          sub,
          email,
          role,
        ])
      ).rows[0]?.id ?? '';
    /** A live MFA session for an admin; returns the cookie header value. */
    const sessionFor = async (tenantId: string, adminId: string): Promise<string> => {
      const token = newSessionToken();
      await owner.query("INSERT INTO console_sessions (id_hash, tenant_id, admin_id, mfa, expires_at) VALUES ($1, $2, $3, true, now() + interval '1 hour')", [
        hashSessionToken(token),
        tenantId,
        adminId,
      ]);
      return `${SESSION_COOKIE}=${token}`;
    };
    const postAs = (cookie: string, url: string, payload: unknown = {}) =>
      mgmtApp.inject({ method: 'POST', url, payload: JSON.stringify(payload), headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' } });

    it('RLS: the app role cannot see, change or create admins and tokens of another tenant', async () => {
      const M = await seedTenant('mgmt-rls-a');
      const N = await seedTenant('mgmt-rls-b');
      const mOwner = await ownerIdOf(M.id);
      const nOwner = await ownerIdOf(N.id);
      expect((await manage.listAdmins(M.id, 500)).map((a) => a.adminId)).toEqual([mOwner]);
      expect(await manage.changeAdminRole(M.id, mOwner, nOwner, 'viewer')).toEqual({ ok: false, reason: 'not_found' });
      expect(await manage.removeAdmin(M.id, mOwner, nOwner)).toEqual({ ok: false, reason: 'not_found' });
      const nTokens = await owner.query<{ id: string }>('SELECT id FROM enrollment_tokens WHERE tenant_id = $1', [N.id]);
      for (const t of nTokens.rows) expect(await manage.revokeEnrollmentToken(M.id, t.id, `admin:${mOwner}`)).toBe('not_found');
      expect((await manage.listEnrollmentTokens(M.id, 200)).some((t) => nTokens.rows.some((n) => n.id === t.tokenId))).toBe(false);

      // Raw statements under M's RLS context cannot touch N, whatever the WHERE clause says.
      await withTenant(M.id, async (c) => {
        expect((await c.query("UPDATE admins SET role = 'viewer' WHERE id = $1", [nOwner])).rowCount).toBe(0);
        expect((await c.query('DELETE FROM admins WHERE id = $1', [nOwner])).rowCount).toBe(0);
        expect((await c.query('UPDATE enrollment_tokens SET revoked_at = now() WHERE tenant_id = $1', [N.id])).rowCount).toBe(0);
        expect((await c.query("UPDATE console_sessions SET revoked_at = now() WHERE tenant_id = $1", [N.id])).rowCount).toBe(0);
        expect((await c.query('DELETE FROM admin_totp WHERE tenant_id = $1', [N.id])).rowCount).toBe(0);
      });
      await expect(
        withTenant(M.id, (c) => c.query("INSERT INTO admins (tenant_id, oidc_issuer, email, role) VALUES ($1, $2, 'x@n.example', 'owner')", [N.id, GOOGLE])),
      ).rejects.toThrow(/row-level security/);
      await expect(
        withTenant(M.id, (c) => c.query("INSERT INTO enrollment_tokens (tenant_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 day')", [N.id, randomBytes(32)])),
      ).rejects.toThrow(/row-level security/);
      const nState = await owner.query<{ role: string; revoked: number; sessions: number }>(
        `SELECT a.role,
                (SELECT count(*)::int FROM enrollment_tokens t WHERE t.tenant_id = a.tenant_id AND t.revoked_at IS NOT NULL) AS revoked,
                (SELECT count(*)::int FROM console_sessions s WHERE s.tenant_id = a.tenant_id AND s.revoked_at IS NULL) AS sessions
         FROM admins a WHERE a.id = $1`,
        [nOwner],
      );
      // Seed: one revoked token and one live session in N, unchanged.
      expect(nState.rows[0]).toEqual({ role: 'owner', revoked: 1, sessions: 1 });
    });

    it('invite, role change and removal: duplicate invite refused, sessions revoked, 2FA rows deleted, other tenants untouched', async () => {
      const M = await seedTenant('mgmt-admins-a');
      const N = await seedTenant('mgmt-admins-b');
      const mOwner = await ownerIdOf(M.id);
      const actor = `admin:${mOwner}`;
      const inv = await manage.inviteAdmin(M.id, { issuer: GOOGLE, email: 'new@mgmt.example', role: 'viewer' }, actor);
      expect(inv).toMatchObject({ ok: true, admin: { email: 'new@mgmt.example', role: 'viewer', bound: false, totp: false, lastLoginAt: null } });
      expect(await manage.inviteAdmin(M.id, { issuer: GOOGLE, email: 'NEW@mgmt.example'.toLowerCase(), role: 'admin' }, actor)).toEqual({ ok: false, reason: 'duplicate' });
      await expect(owner.query("INSERT INTO admins (tenant_id, oidc_issuer, email, role) VALUES ($1, $2, 'New@Mgmt.example', 'admin')", [M.id, GOOGLE])).rejects.toThrow(/duplicate key/);
      expect((await manage.inviteAdmin(N.id, { issuer: GOOGLE, email: 'new@mgmt.example', role: 'admin' }, actor)).ok).toBe(true);
      if (inv.ok) {
        expect(await manage.removeAdmin(M.id, mOwner, inv.admin.adminId)).toEqual({ ok: true, changed: true });
      }

      // The same person (same issuer + sub) is admin in M and owner in N (ADR-0023).
      const sub = `sub-${randomUUID()}`;
      const target = await addAdmin(M.id, 'admin', sub, 'soc@msp.example');
      const elsewhere = await addAdmin(N.id, 'owner', sub, 'soc@msp.example');
      const targetCookie = await sessionFor(M.id, target);
      const elsewhereCookie = await sessionFor(N.id, elsewhere);
      await owner.query('INSERT INTO admin_totp (admin_id, tenant_id, secret_enc, confirmed_at) VALUES ($1, $2, $3, now())', [target, M.id, randomBytes(48)]);
      await owner.query('INSERT INTO admin_recovery_codes (admin_id, tenant_id, code_hash) VALUES ($1, $2, $3)', [target, M.id, randomBytes(32)]);
      await owner.query('INSERT INTO admin_totp (admin_id, tenant_id, secret_enc, confirmed_at) VALUES ($1, $2, $3, now())', [elsewhere, N.id, randomBytes(48)]);
      expect((await manage.listAdmins(M.id, 500)).find((a) => a.adminId === target)).toMatchObject({ bound: true, totp: true, role: 'admin' });

      const me = (cookie: string) => mgmtApp.inject({ method: 'GET', url: '/api/v1/console/me', headers: { cookie } });
      expect((await me(targetCookie)).statusCode).toBe(200);
      expect(await manage.changeAdminRole(M.id, mOwner, target, 'admin')).toEqual({ ok: true, changed: false });
      expect((await me(targetCookie)).statusCode).toBe(200);
      expect(await manage.changeAdminRole(M.id, mOwner, target, 'viewer')).toEqual({ ok: true, changed: true });
      expect((await me(targetCookie)).statusCode).toBe(401);
      const revoked = await owner.query<{ n: number }>('SELECT count(*)::int AS n FROM console_sessions WHERE admin_id = $1 AND revoked_at IS NOT NULL', [target]);
      expect(revoked.rows[0]?.n).toBe(1);

      const again = await sessionFor(M.id, target);
      const consoleStore = new PgConsoleStore(appPool);
      await consoleStore.audit(M.id, `admin:${target}`, 'device.revoke', randomUUID());
      expect(await manage.removeAdmin(M.id, mOwner, target)).toEqual({ ok: true, changed: true });
      // The removed admin's earlier entries still name them (migration 0011).
      const trail = await consoleStore.listAudit(M.id, { limit: 50 });
      expect(trail.find((r) => r.actor === `admin:${target}`)?.actorEmail).toBe('soc@msp.example');
      expect((await consoleStore.listAudit(N.id, { limit: 50 })).some((r) => r.actor === `admin:${target}`)).toBe(false);
      expect((await me(again)).statusCode).toBe(401);
      const left = await owner.query<{ admins: number; totp: number; codes: number; sessions: number }>(
        `SELECT (SELECT count(*)::int FROM admins WHERE id = $1) AS admins,
                (SELECT count(*)::int FROM admin_totp WHERE admin_id = $1) AS totp,
                (SELECT count(*)::int FROM admin_recovery_codes WHERE admin_id = $1) AS codes,
                (SELECT count(*)::int FROM console_sessions WHERE admin_id = $1) AS sessions`,
        [target],
      );
      expect(left.rows[0]).toEqual({ admins: 0, totp: 0, codes: 0, sessions: 0 });
      // N: the same person's row, 2FA and session are untouched.
      expect((await me(elsewhereCookie)).json()).toMatchObject({ role: 'owner' });
      const kept = await owner.query<{ totp: number }>('SELECT count(*)::int AS totp FROM admin_totp WHERE admin_id = $1', [elsewhere]);
      expect(kept.rows[0]?.totp).toBe(1);

      const audit = await owner.query<{ actor: string; action: string; target: string }>(
        "SELECT actor, action, target FROM audit_log WHERE tenant_id = $1 AND action LIKE 'admin.%' ORDER BY chain_seq",
        [M.id],
      );
      expect(audit.rows.map((r) => [r.action, r.target])).toEqual([
        ['admin.invite', `${inv.ok ? inv.admin.adminId : ''}:viewer`],
        ['admin.remove', `${inv.ok ? inv.admin.adminId : ''}:viewer`],
        ['admin.role_change', `${target}:admin->viewer`],
        ['admin.remove', `${target}:viewer`],
      ]);
      expect(audit.rows.every((r) => r.actor === actor)).toBe(true);
      expect(JSON.stringify(audit.rows)).not.toContain('@');
      expect(await withTenant(M.id, async (c) => (await c.query<{ bad: string | null }>('SELECT audit_log_verify() AS bad')).rows[0]?.bad)).toBeNull();
    });

    it('two owners demoting or removing each other at the same time: exactly one wins, one owner always remains', async () => {
      const T = await seedTenant('mgmt-race');
      const seedOwner = await ownerIdOf(T.id);
      // Leave the two racing owners as the only owners of the tenant.
      await owner.query("UPDATE admins SET role = 'admin' WHERE id = $1", [seedOwner]);
      const o1 = await addAdmin(T.id, 'owner', `sub-${randomUUID()}`);
      const o2 = await addAdmin(T.id, 'owner', `sub-${randomUUID()}`);
      for (let round = 0; round < 8; round++) {
        await owner.query("UPDATE admins SET role = 'owner' WHERE id = ANY($1::uuid[])", [[o1, o2]]);
        const [r1, r2] =
          round % 2 === 0
            ? await Promise.all([manage.changeAdminRole(T.id, o1, o2, 'admin'), manage.changeAdminRole(T.id, o2, o1, 'viewer')])
            : await Promise.all([manage.changeAdminRole(T.id, o2, o1, 'admin'), manage.changeAdminRole(T.id, o1, o2, 'admin')]);
        expect([r1, r2].filter((r) => r.ok)).toHaveLength(1);
        expect([r1, r2].filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'not_owner' }]);
        const owners = await owner.query<{ n: number }>("SELECT count(*)::int AS n FROM admins WHERE tenant_id = $1 AND role = 'owner'", [T.id]);
        expect(owners.rows[0]?.n, `round ${round}`).toBe(1);
      }
      // Removal races the same way.
      await owner.query("UPDATE admins SET role = 'owner' WHERE id = ANY($1::uuid[])", [[o1, o2]]);
      const [d1, d2] = await Promise.all([manage.removeAdmin(T.id, o1, o2), manage.removeAdmin(T.id, o2, o1)]);
      expect([d1, d2].filter((r) => r.ok)).toHaveLength(1);
      const remaining = await owner.query<{ n: number }>("SELECT count(*)::int AS n FROM admins WHERE tenant_id = $1 AND role = 'owner'", [T.id]);
      expect(remaining.rows[0]?.n).toBe(1);
    });

    it('API: token created once, enrolls devices (counted), never listed; revoke stops new enrollments only', async () => {
      const M = await seedTenant('mgmt-tokens-a');
      const N = await seedTenant('mgmt-tokens-b');
      const mOwner = await ownerIdOf(M.id);
      const cookie = await sessionFor(M.id, mOwner);
      const created = await postAs(cookie, '/api/v1/console/enrollment-tokens', { days: 30 });
      expect(created.statusCode).toBe(201);
      const body = created.json<{ tokenId: string; token: string; expiresAt: string; deployment: { tenantId: string; apiBaseUrl: string } }>();
      expect(body.deployment).toEqual({ tenantId: M.id, apiBaseUrl: ORIGIN });
      const stored = await owner.query<{ tenant_id: string; token_hash: Buffer; days: number }>(
        'SELECT tenant_id, token_hash, round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM enrollment_tokens WHERE id = $1',
        [body.tokenId],
      );
      expect(stored.rows[0]).toMatchObject({ tenant_id: M.id, days: 30 });
      expect(stored.rows[0]?.token_hash.equals(hashEnrollmentToken(body.token))).toBe(true);

      const enroll = (tenantId: string, t: string, ip: string) =>
        app.inject({
          method: 'POST',
          url: '/api/v1/enroll',
          remoteAddress: ip,
          payload: { tenantId, enrollmentToken: t, deviceInfo: { browser: 'chrome', browserVersion: '142', extensionVersion: '0.1.0', os: 'win' } },
        });
      expect((await enroll(M.id, body.token, '10.24.0.1')).statusCode).toBe(201);
      expect((await enroll(M.id, body.token, '10.24.0.2')).statusCode).toBe(201);
      // A token of M never enrolls into N.
      expect((await enroll(N.id, body.token, '10.24.0.3')).statusCode).toBe(401);

      const list = await mgmtApp.inject({ method: 'GET', url: '/api/v1/console/enrollment-tokens', headers: { cookie } });
      expect(list.statusCode).toBe(200);
      expect(list.body).not.toContain(body.token);
      expect(list.body).not.toContain(stored.rows[0]?.token_hash.toString('hex') ?? 'x');
      const tokens = list.json<{ tokens: { tokenId: string; devices: number; revokedAt: string | null }[] }>().tokens;
      expect(tokens[0]).toMatchObject({ tokenId: body.tokenId, devices: 2, revokedAt: null });
      const nIds = (await owner.query<{ id: string }>('SELECT id FROM enrollment_tokens WHERE tenant_id = $1', [N.id])).rows.map((r) => r.id);
      expect(tokens.some((t) => nIds.includes(t.tokenId))).toBe(false);
      // Seeded tokens of M: the seeded device has no token, so all count 0.
      expect(tokens.slice(1).every((t) => t.devices === 0)).toBe(true);

      expect((await postAs(cookie, `/api/v1/console/enrollment-tokens/${nIds[0] ?? randomUUID()}/revoke`)).statusCode).toBe(404);
      expect((await postAs(cookie, `/api/v1/console/enrollment-tokens/${body.tokenId}/revoke`)).statusCode).toBe(204);
      expect((await postAs(cookie, `/api/v1/console/enrollment-tokens/${body.tokenId}/revoke`)).statusCode).toBe(409);
      expect((await enroll(M.id, body.token, '10.24.0.4')).statusCode).toBe(401);
      const devices = await owner.query<{ n: number }>('SELECT count(*)::int AS n FROM devices WHERE enrollment_token_id = $1 AND revoked_at IS NULL', [body.tokenId]);
      expect(devices.rows[0]?.n).toBe(2);

      const audit = await owner.query<{ action: string; target: string }>(
        "SELECT action, target FROM audit_log WHERE tenant_id = $1 AND action LIKE 'enrollment_token.%' ORDER BY chain_seq",
        [M.id],
      );
      expect(audit.rows).toEqual([
        { action: 'enrollment_token.create', target: body.tokenId },
        { action: 'enrollment_token.revoke', target: body.tokenId },
      ]);
      expect(JSON.stringify(audit.rows)).not.toContain(body.token);
    });

    it('API: invite through the console, cross-tenant admin id 404, self change 409', async () => {
      const M = await seedTenant('mgmt-api-a');
      const N = await seedTenant('mgmt-api-b');
      const mOwner = await ownerIdOf(M.id);
      const nOwner = await ownerIdOf(N.id);
      const cookie = await sessionFor(M.id, mOwner);
      const inv = await postAs(cookie, '/api/v1/console/admins', { email: 'Invitee@Mgmt.example', provider: 'google', role: 'admin' });
      expect(inv.statusCode).toBe(201);
      const row = await owner.query<{ tenant_id: string; oidc_issuer: string; email: string; oidc_sub: string | null }>(
        'SELECT tenant_id, oidc_issuer, email, oidc_sub FROM admins WHERE id = $1',
        [inv.json<{ adminId: string }>().adminId],
      );
      expect(row.rows[0]).toEqual({ tenant_id: M.id, oidc_issuer: GOOGLE, email: 'invitee@mgmt.example', oidc_sub: null });
      // The invite is claimed by the next Google login with that verified e-mail.
      expect(await new PgConsoleStore(appPool).adminLogin(GOOGLE, `g-${randomUUID()}`, 'invitee@mgmt.example')).toMatchObject({ tenantId: M.id, role: 'admin' });
      expect((await postAs(cookie, '/api/v1/console/admins', { email: 'invitee@mgmt.example', provider: 'google', role: 'viewer' })).statusCode).toBe(409);
      expect((await postAs(cookie, '/api/v1/console/admins', { email: 'x@mgmt.example', provider: 'google', role: 'viewer', tenantId: N.id })).statusCode).toBe(400);
      for (const url of [`/api/v1/console/admins/${nOwner}/role`, `/api/v1/console/admins/${nOwner}/remove`]) {
        const res = await postAs(cookie, url, url.endsWith('role') ? { role: 'viewer' } : {});
        expect(res.statusCode, url).toBe(404);
      }
      expect((await owner.query<{ role: string }>('SELECT role FROM admins WHERE id = $1', [nOwner])).rows[0]?.role).toBe('owner');
      const self = await postAs(cookie, `/api/v1/console/admins/${mOwner}/remove`);
      expect(self.statusCode).toBe(409);
      expect(self.json<{ error: string }>().error).toBe('self_change');
      const listed = await mgmtApp.inject({ method: 'GET', url: '/api/v1/console/admins', headers: { cookie } });
      const admins = listed.json<{ admins: { email: string; provider: string; self: boolean }[] }>().admins;
      expect(admins.map((a) => a.email).sort()).toEqual(['admin@mgmt-api-a.example', 'invitee@mgmt.example']);
      expect(admins.find((a) => a.self)?.provider).toBe('other');
    });
  });
});
