// Operator CLI: first set-up (tenant, first owner) and recovery. Day-to-day admin and enrollment
// token management is in the console (docs/adr/0024-konsoldan-yonetici-ve-jeton-yonetimi.md).
// Runs with the OWNER connection like the migration runner, inside the stack:
//   docker compose -f infra/docker-compose.yml run --rm migrate node dist/admin.js <command>
// Enrollment tokens are printed ONCE and only their SHA-256 is stored.
import { pathToFileURL } from 'node:url';
import { MAX_SEATS, PlanName, SEAT_WINDOW_MS, TRIAL_DAYS, TRIAL_SEATS, planState, seatAllowance } from '@sbg/contracts';
import pg from 'pg';
import { z } from 'zod';
import { Role } from '../auth/rbac.js';
import { newEnrollmentToken } from '../lib/enrollment-token.js';

export const GOOGLE_ISSUER = 'https://accounts.google.com';
const ENTRA_ISSUER = /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/;

export const USAGE = `Scanfend Browser Guard - operator CLI

  tenant:create "<company name>" [--trial]               create a tenant (unlimited; --trial: ${TRIAL_DAYS}-day, ${TRIAL_SEATS}-user trial), print its id
  tenant:list                                            list tenants
  admin:invite <tenantId> <google|issuer> <email> <role> invite a console admin (role: owner|admin|viewer)
  admin:list <tenantId>                                  list admins and whether 2FA is set up
  token:create <tenantId> [days=90]                      create an enrollment token (printed once)
  token:revoke <tokenId>                                 revoke an enrollment token
  plan:set <tenantId> <trial|standard|enterprise> <seats> <YYYY-MM-DD>
                                                         set the plan; it ends after that day (Istanbul time)
  plan:clear <tenantId>                                  remove the plan (unlimited, no end date)
  plan:show <tenantId>                                   show the plan and active users (seats)

Issuer: "google" (Gmail and Google Workspace) or a single-tenant Entra ID issuer
https://login.microsoftonline.com/<directory-id>/v2.0`;

const Uuid = z.string().uuid();
const Email = z
  .string()
  .max(254)
  .email()
  .transform((e) => e.toLowerCase());
const Issuer = z
  .string()
  .max(255)
  .transform((s) => (s === 'google' ? GOOGLE_ISSUER : s))
  .refine((s) => s === GOOGLE_ISSUER || ENTRA_ISSUER.test(s), 'issuer must be "google" or a single-tenant Entra v2.0 issuer');
const Days = z
  .string()
  .regex(/^\d{1,3}$/)
  .transform(Number)
  .refine((n) => n >= 1 && n <= 365, 'days must be 1..365');

/** Last day of the plan, inclusive: a real calendar date from 2020 to 2099. */
const EndDate = z
  .string()
  .regex(/^20\d\d-\d\d-\d\d$/)
  .refine((d) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d);
  }, 'date must be YYYY-MM-DD');
const Seats = z
  .string()
  .regex(/^\d{1,6}$/)
  .transform(Number)
  .refine((n) => n >= 1 && n <= MAX_SEATS, `seats must be 1..${MAX_SEATS}`);

export type Command =
  | { kind: 'tenant:create'; name: string; trial: boolean }
  | { kind: 'tenant:list' }
  | { kind: 'admin:invite'; tenantId: string; issuer: string; email: string; role: Role }
  | { kind: 'admin:list'; tenantId: string }
  | { kind: 'token:create'; tenantId: string; days: number }
  | { kind: 'token:revoke'; tokenId: string }
  | { kind: 'plan:set'; tenantId: string; plan: PlanName; seats: number; until: string }
  | { kind: 'plan:clear'; tenantId: string }
  | { kind: 'plan:show'; tenantId: string };

export type Parsed = { ok: true; cmd: Command } | { ok: false; error: string };

const TenantName = z.string().trim().min(1).max(200);

const SCHEMAS = {
  'tenant:create': z
    .union([z.tuple([TenantName]), z.tuple([TenantName, z.literal('--trial')])])
    .transform(([name, flag]) => ({ kind: 'tenant:create' as const, name, trial: flag === '--trial' })),
  'tenant:list': z.tuple([]).transform(() => ({ kind: 'tenant:list' as const })),
  'admin:invite': z
    .tuple([Uuid, Issuer, Email, Role])
    .transform(([tenantId, issuer, email, role]) => ({ kind: 'admin:invite' as const, tenantId, issuer, email, role })),
  'admin:list': z.tuple([Uuid]).transform(([tenantId]) => ({ kind: 'admin:list' as const, tenantId })),
  'token:create': z
    .union([z.tuple([Uuid]), z.tuple([Uuid, Days])])
    .transform(([tenantId, days]) => ({ kind: 'token:create' as const, tenantId, days: days ?? 90 })),
  'token:revoke': z.tuple([Uuid]).transform(([tokenId]) => ({ kind: 'token:revoke' as const, tokenId })),
  'plan:set': z
    .tuple([Uuid, PlanName, Seats, EndDate])
    .transform(([tenantId, plan, seats, until]) => ({ kind: 'plan:set' as const, tenantId, plan, seats, until })),
  'plan:clear': z.tuple([Uuid]).transform(([tenantId]) => ({ kind: 'plan:clear' as const, tenantId })),
  'plan:show': z.tuple([Uuid]).transform(([tenantId]) => ({ kind: 'plan:show' as const, tenantId })),
} as const;

export function parseCommand(argv: readonly string[]): Parsed {
  const [name, ...args] = argv;
  if (name === undefined || !Object.hasOwn(SCHEMAS, name)) return { ok: false, error: USAGE };
  const r = SCHEMAS[name as keyof typeof SCHEMAS].safeParse(args);
  if (!r.success) return { ok: false, error: `${r.error.issues.map((i) => i.message).join('; ')}\n\n${USAGE}` };
  return { ok: true, cmd: r.data };
}

type Query = Pick<pg.Pool, 'query'>;

export async function runCommand(db: Query, cmd: Command, out: (line: string) => void): Promise<void> {
  switch (cmd.kind) {
    case 'tenant:create': {
      const r = await db.query<{ id: string }>('INSERT INTO tenants (name) VALUES ($1) RETURNING id', [cmd.name]);
      const id = r.rows[0]?.id;
      await db.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'tenant.create', '')", [id]);
      out(`tenantId: ${id ?? ''}`);
      // ADR-0014 (2026-11-29): self-hosted tenants are unlimited; the hosted service opens trials.
      if (!cmd.trial) {
        out('plan: none (unlimited)');
        return;
      }
      const plan = await db.query<{ ends_at: Date }>(
        `INSERT INTO tenant_plans (tenant_id, plan, seat_limit, ends_at)
         VALUES ($1, 'trial', $2, now() + make_interval(days => $3)) RETURNING ends_at`,
        [id, TRIAL_SEATS, TRIAL_DAYS],
      );
      await db.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'plan.update', $2)", [
        id,
        `trial:${TRIAL_SEATS}`,
      ]);
      out(`trial: ${TRIAL_SEATS} users until ${plan.rows[0]?.ends_at.toISOString() ?? ''}`);
      return;
    }
    case 'tenant:list': {
      const r = await db.query<{ id: string; name: string; devices: number; plan: string }>(
        `SELECT t.id, t.name,
                (SELECT count(*)::int FROM devices d WHERE d.tenant_id = t.id AND d.revoked_at IS NULL) AS devices,
                coalesce(p.plan || ':' || p.seat_limit || ' until ' || to_char(p.ends_at AT TIME ZONE 'Europe/Istanbul', 'YYYY-MM-DD HH24:MI'),
                         'unlimited') AS plan
         FROM tenants t LEFT JOIN tenant_plans p ON p.tenant_id = t.id ORDER BY t.created_at`,
      );
      for (const row of r.rows) out(`${row.id}  ${row.name}  (${row.devices} devices, ${row.plan})`);
      return;
    }
    case 'admin:invite': {
      const r = await db.query(
        `INSERT INTO admins (tenant_id, oidc_issuer, email, role) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, oidc_issuer, lower(email)) DO NOTHING`,
        [cmd.tenantId, cmd.issuer, cmd.email, cmd.role],
      );
      if (r.rowCount !== 1) throw new CliError(`${cmd.email} is already invited to this tenant for this sign-in provider`);
      await db.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'admin.invite', $2)", [cmd.tenantId, cmd.role]);
      out(`invited ${cmd.email} as ${cmd.role}; sign in at the console with ${cmd.issuer === GOOGLE_ISSUER ? 'Google' : 'Microsoft'}`);
      return;
    }
    case 'admin:list': {
      const r = await db.query<{ email: string; role: string; bound: boolean; totp: boolean; last: Date | null }>(
        `SELECT a.email, a.role, a.oidc_sub IS NOT NULL AS bound,
                EXISTS (SELECT 1 FROM admin_totp t WHERE t.admin_id = a.id AND t.confirmed_at IS NOT NULL) AS totp,
                a.last_login_at AS last
         FROM admins a WHERE a.tenant_id = $1 ORDER BY a.email`,
        [cmd.tenantId],
      );
      for (const a of r.rows) {
        out(`${a.email}  ${a.role}  ${a.bound ? 'active' : 'invited'}  2fa:${a.totp ? 'yes' : 'no'}  last:${a.last?.toISOString() ?? '-'}`);
      }
      return;
    }
    case 'token:create': {
      const { token, hash } = newEnrollmentToken();
      const r = await db.query<{ id: string }>(
        `INSERT INTO enrollment_tokens (tenant_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(days => $3)) RETURNING id`,
        [cmd.tenantId, hash, cmd.days],
      );
      await db.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'enrollment_token.create', $2)", [
        cmd.tenantId,
        r.rows[0]?.id,
      ]);
      out(`tokenId: ${r.rows[0]?.id ?? ''}`);
      out(`enrollmentToken: ${token}`);
      out(`expires in ${cmd.days} days. Put the token into the managed policy; it is not stored and cannot be shown again.`);
      return;
    }
    case 'token:revoke': {
      const r = await db.query<{ tenant_id: string }>(
        'UPDATE enrollment_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING tenant_id',
        [cmd.tokenId],
      );
      const tenantId = r.rows[0]?.tenant_id;
      if (tenantId === undefined) throw new CliError('no active token with this id');
      await db.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'enrollment_token.revoke', $2)", [
        tenantId,
        cmd.tokenId,
      ]);
      out('revoked');
      return;
    }
    case 'plan:set': {
      // The plan ends at the start of the day AFTER `until`, Istanbul time (ADR-0014).
      const r = await db.query<{ ends_at: Date }>(
        `INSERT INTO tenant_plans (tenant_id, plan, seat_limit, ends_at)
         VALUES ($1, $2, $3, (($4::date + 1)::timestamp AT TIME ZONE 'Europe/Istanbul'))
         ON CONFLICT (tenant_id) DO UPDATE SET plan = EXCLUDED.plan, seat_limit = EXCLUDED.seat_limit,
           ends_at = EXCLUDED.ends_at, updated_at = now()
         RETURNING ends_at`,
        [cmd.tenantId, cmd.plan, cmd.seats, cmd.until],
      );
      await db.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'plan.update', $2)", [
        cmd.tenantId,
        `${cmd.plan}:${cmd.seats}:${cmd.until}`,
      ]);
      out(`${cmd.plan}: ${cmd.seats} users until ${r.rows[0]?.ends_at.toISOString() ?? ''}`);
      return;
    }
    case 'plan:clear': {
      const r = await db.query('DELETE FROM tenant_plans WHERE tenant_id = $1', [cmd.tenantId]);
      if (r.rowCount !== 1) throw new CliError('this tenant has no plan');
      await db.query("INSERT INTO audit_log (tenant_id, actor, action, target) VALUES ($1, 'operator', 'plan.update', 'unlimited')", [
        cmd.tenantId,
      ]);
      out('plan removed: unlimited');
      return;
    }
    case 'plan:show': {
      const r = await db.query<{ plan: string | null; seat_limit: number | null; ends_at: Date | null; seats: number }>(
        `SELECT p.plan, p.seat_limit, p.ends_at, tenant_active_seats(t.id, $2) AS seats
         FROM tenants t LEFT JOIN tenant_plans p ON p.tenant_id = t.id WHERE t.id = $1`,
        [cmd.tenantId, SEAT_WINDOW_MS / 1000],
      );
      const row = r.rows[0];
      if (row === undefined) throw new CliError('no tenant with this id');
      if (row.plan === null || row.seat_limit === null || row.ends_at === null) {
        out(`unlimited · ${row.seats} active users`);
        return;
      }
      const state = planState({ endsAt: row.ends_at }, Date.now());
      out(
        `${row.plan} · ${row.seats} / ${row.seat_limit} active users (enrollment up to ${seatAllowance(row.seat_limit)}) · ends ${row.ends_at.toISOString()} · ${state}`,
      );
      return;
    }
  }
}

export class CliError extends Error {}

async function main(): Promise<number> {
  const parsed = parseCommand(process.argv.slice(2));
  if (!parsed.ok) {
    process.stderr.write(`${parsed.error}\n`);
    return 2;
  }
  const url = process.env['DATABASE_URL_OWNER'];
  if (url === undefined || url === '') {
    process.stderr.write('DATABASE_URL_OWNER is not set (run through the migrate service)\n');
    return 2;
  }
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await runCommand(pool, parsed.cmd, (line) => process.stdout.write(`${line}\n`));
    return 0;
  } catch (err) {
    // Only our own messages or the Postgres error code; never connection strings.
    const msg = err instanceof CliError ? err.message : `database error ${(err as { code?: string }).code ?? ''}`.trim();
    process.stderr.write(`${msg}\n`);
    return 1;
  } finally {
    await pool.end();
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
