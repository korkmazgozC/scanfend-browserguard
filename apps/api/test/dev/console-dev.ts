// Local console development stack: migrations + demo seed + fake IdP + API on :3000.
// NOT for production. Usage (PostgreSQL must be running, e.g. `docker run -p 55432:5432 ...`):
//   SBG_DEV_OWNER_URL=postgres://postgres:<pw>@localhost:55432/postgres pnpm --filter @sbg/api run dev:console
// then `pnpm --filter @sbg/console dev` and open http://localhost:5173
import { randomBytes, randomUUID } from 'node:crypto';
import { runMigrations } from '@sbg/db';
import pg from 'pg';
import { OpenIdService } from '../../src/auth/oidc.js';
import { PgConsoleStore } from '../../src/db/console-store.js';
import { PgManageStore } from '../../src/db/manage-store.js';
import { createPool } from '../../src/db/pool.js';
import { PgSiemStore } from '../../src/db/siem-store.js';
import { PgStore } from '../../src/db/store.js';
import { loggerOptions } from '../../src/lib/logger.js';
import { sealSecret } from '../../src/lib/secret-box.js';
import { buildServer } from '../../src/server.js';
import { createTransports } from '../../src/siem/transport.js';
import { startFakeIdp } from '../helpers/fake-oidc.js';

const ownerUrl = process.env['SBG_DEV_OWNER_URL'];
if (ownerUrl === undefined) throw new Error('set SBG_DEV_OWNER_URL');
const CONSOLE_ORIGIN = 'http://localhost:5173';
const IDP_PORT = 4400;

const appPassword = randomBytes(18).toString('base64url');
const migrationsDir = process.env['SBG_DEV_MIGRATIONS_DIR'];
await runMigrations({ connectionString: ownerUrl, appPassword, ...(migrationsDir !== undefined ? { migrationsDir } : {}) });
const owner = new pg.Pool({ connectionString: ownerUrl });
const key = randomBytes(32);
const idp = await startFakeIdp({
  port: IDP_PORT,
  browserUsers: [
    { label: 'owner@demo.example.test (owner, MFA)', user: { sub: 'dev-owner', email: 'owner@demo.example.test', emailVerified: true, amr: ['pwd', 'mfa'] } },
    { label: 'admin@gmail.example.test (admin, Gmail-like, no IdP MFA -> TOTP)', user: { sub: 'dev-gmail-admin', email: 'admin@gmail.example.test', emailVerified: true, amr: ['pwd'] } },
    { label: 'viewer@demo.example.test (viewer)', user: { sub: 'dev-viewer', email: 'viewer@demo.example.test', emailVerified: true, amr: ['pwd'] } },
    { label: 'stranger@other.example.test (not invited)', user: { sub: 'dev-stranger', email: 'stranger@other.example.test', emailVerified: true } },
  ],
});

// Demo seed (idempotent per run: a fresh tenant each start).
const tenantId = randomUUID();
await owner.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [tenantId, 'Demo A.S.']);
// ADR-0014: a small trial so the plan line and the "near the limit" band are visible.
await owner.query("INSERT INTO tenant_plans (tenant_id, plan, seat_limit, ends_at) VALUES ($1, 'trial', 4, now() + interval '20 days')", [tenantId]);
await owner.query("DELETE FROM admins WHERE oidc_issuer = $1", [idp.issuer]);
for (const [email, role] of [['owner@demo.example.test', 'owner'], ['admin@gmail.example.test', 'admin'], ['viewer@demo.example.test', 'viewer']] as const) {
  await owner.query('INSERT INTO admins (tenant_id, oidc_issuer, email, role) VALUES ($1, $2, $3, $4)', [tenantId, idp.issuer, email, role]);
}
const deviceId = randomUUID();
await owner.query(
  `INSERT INTO devices (id, tenant_id, secret_enc, user_email, browser, browser_version, extension_version, os)
   VALUES ($1, $2, $3, 'ayse.yilmaz@demo.example.test', 'chrome', '142', '0.1.0', 'win')`,
  [deviceId, tenantId, sealSecret(key, deviceId, randomBytes(32).toString('base64url'))],
);
await owner.query("UPDATE devices SET last_seen_at = now() - interval '2 minutes', enrolled_at = now() - interval '40 days' WHERE id = $1", [deviceId]);
// Devices in every health state (S4-02): last seen, enrolled ago, revoked.
for (const [email, browser, seen, enrolled, revoked] of [
  ['mehmet.kaya@demo.example.test', 'edge', '9 hours', '30 days', false],
  ['zeynep.demir@demo.example.test', 'chrome', '5 days', '60 days', false],
  ['can.ozturk@demo.example.test', 'edge', null, '12 days', false],
  ['eski.laptop@demo.example.test', 'chrome', '20 days', '200 days', true],
] as const) {
  const id = randomUUID();
  await owner.query(
    `INSERT INTO devices (id, tenant_id, secret_enc, user_email, browser, browser_version, extension_version, os, enrolled_at, last_seen_at, revoked_at)
     VALUES ($1, $2, $3, $4, $5, '141', '0.1.0', 'win', now() - $6::interval,
             CASE WHEN $7::text IS NULL THEN NULL ELSE now() - $7::interval END, CASE WHEN $8 THEN now() - interval '1 day' ELSE NULL END)`,
    [id, tenantId, sealSecret(key, id, randomBytes(32).toString('base64url')), email, browser, enrolled, seen, revoked],
  );
}
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const demo = [
  { type: 'dlp', ts: minutesAgo(3), domain: 'chatgpt.com', aiTool: 'chatgpt', action: 'block', channel: 'paste', counts: { card: 1 } },
  { type: 'dlp', ts: minutesAgo(9), domain: 'gemini.google.com', aiTool: 'gemini', action: 'warn_override', channel: 'submit', counts: { tckn: 2, iban: 1 }, overrideReason: 'Test verisi <img src=x onerror=alert(1)>' },
  { type: 'dlp', ts: minutesAgo(15), domain: 'claude.ai', aiTool: 'claude', action: 'mask', channel: 'file', counts: { email_bulk: 1 }, fileMeta: { ext: 'csv', sizeKb: 42 } },
  { type: 'clickfix', ts: minutesAgo(30), domain: 'verify-human.example', action: 'block', channel: 'clipboard_write' },
  { type: 'phishing_warn', ts: minutesAgo(45), domain: 'micros0ft-login.example', action: 'warn', channel: 'page' },
  { type: 'phishing_block', ts: minutesAgo(50), domain: 'bad-site.example', action: 'block', channel: 'navigation' },
  { type: 'password_reuse', ts: minutesAgo(70), domain: 'forum.example', action: 'block' },
  { type: 'ai_usage', ts: minutesAgo(80), domain: 'chatgpt.com', aiTool: 'chatgpt' },
  { type: 'extension_inventory', ts: minutesAgo(120), extensions: [{ id: 'a'.repeat(32), name: '<script>alert(1)</script>', version: '1.0', permissions: ['tabs'], installType: 'normal' }] },
  { type: 'error', ts: minutesAgo(200), errorCode: 'dlp_scan_failed' },
  { type: 'heartbeat', ts: minutesAgo(1) },
];
for (const e of demo) {
  const event = { id: randomUUID(), ...e };
  await owner.query('INSERT INTO events (id, tenant_id, device_id, type, ts, payload) VALUES ($1, $2, $3, $4, $5, $6)', [
    event.id,
    tenantId,
    deviceId,
    event.type,
    event.ts,
    JSON.stringify(event),
  ]);
}

// Report rollups (S4-03): daily AI usage and scored extensions, as ingest would write them.
for (let d = 0; d < 14; d++) {
  for (const [user, tool, visits] of [
    ['user1@demo.example.test', 'chatgpt', 6],
    ['user2@demo.example.test', 'chatgpt', 3],
    ['user1@demo.example.test', 'gemini', 2],
    ['user3@demo.example.test', 'claude', 1],
  ] as const) {
    await owner.query(
      `INSERT INTO ai_usage_daily (tenant_id, user_email, ai_tool, day, visits)
       VALUES ($1, $2, $3, (now() AT TIME ZONE 'Europe/Istanbul')::date - $4::int, $5)`,
      [tenantId, user, tool, d, visits + (d % 3)],
    );
  }
}
for (const [extId, name, perms, risk] of [
  ['b'.repeat(32), 'Free VPN Proxy', ['proxy', '<all_urls>', 'webRequest'], 80],
  ['c'.repeat(32), 'Coupon Finder', ['tabs', 'cookies', '<all_urls>'], 75],
  ['d'.repeat(32), 'Dark Reader', ['storage', '<all_urls>'], 40],
] as const) {
  await owner.query(
    `INSERT INTO extensions (tenant_id, device_id, ext_id, name, version, install_type, permissions, risk_score)
     VALUES ($1, $2, $3, $4, '1.0.0', 'normal', $5, $6)`,
    [tenantId, deviceId, extId, name, JSON.stringify(perms), risk],
  );
}

// Two more organisations for authorisation testing (docs/PENTEST-KONSOL-PLANI.md):
// B: owner@demo is also a viewer there (MSSP switch); C: owned by stranger@, owner@demo is no member.
async function seedTenant(name: string, members: readonly (readonly [string, 'owner' | 'admin' | 'viewer'])[]) {
  const id = randomUUID();
  await owner.query('INSERT INTO tenants (id, name) VALUES ($1, $2)', [id, name]);
  for (const [email, role] of members) {
    await owner.query('INSERT INTO admins (tenant_id, oidc_issuer, email, role) VALUES ($1, $2, $3, $4)', [id, idp.issuer, email, role]);
  }
  const device = randomUUID();
  await owner.query(
    `INSERT INTO devices (id, tenant_id, secret_enc, user_email, browser, browser_version, extension_version, os)
     VALUES ($1, $2, $3, 'user@other.example.test', 'chrome', '142', '0.8.0', 'win')`,
    [device, id, sealSecret(key, device, randomBytes(32).toString('base64url'))],
  );
  return { id, device };
}
const tenantB = await seedTenant('Demo B Ltd.', [['owner@demo.example.test', 'viewer'], ['viewer@demo.example.test', 'owner']]);
const tenantC = await seedTenant('Demo C Ltd.', [['stranger@other.example.test', 'owner']]);

const appUrl = new URL(ownerUrl);
appUrl.username = 'sbg_app';
appUrl.password = appPassword;
const pool = createPool(appUrl.toString());
const app = buildServer({
  store: new PgStore(pool),
  secretKey: key,
  logger: loggerOptions('info'),
  console: {
    store: new PgConsoleStore(pool),
    oidc: new OpenIdService([{ id: 'generic', kind: 'generic', issuer: idp.issuer, clientId: idp.clientId, clientSecret: idp.clientSecret, allowInsecureIssuer: true }]),
    publicOrigin: CONSOLE_ORIGIN,
    manage: { store: new PgManageStore(pool), providers: [{ id: 'generic', issuer: idp.issuer }] },
    // Production rules: private networks refused (ADR-0021), as SIEM_ALLOW_PRIVATE_NETWORKS=false.
    siem: { store: new PgSiemStore(pool), transports: createTransports({ allowPrivate: false }), allowPrivate: false },
  },
});
await app.listen({ port: 3000, host: '127.0.0.1' });
process.stdout.write(
  `console dev API on :3000, fake IdP ${idp.issuer}, tenant ${tenantId}\n` +
    `tenant B ${tenantB.id} (device ${tenantB.device}), tenant C ${tenantC.id} (device ${tenantC.device})\n`,
);
