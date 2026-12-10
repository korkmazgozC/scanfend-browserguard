// Data access for the device-facing API. Routes depend on the `Store` interface only, so auth and
// validation are unit-testable with an in-memory store; PgStore is the production implementation.
import { SEAT_WINDOW_MS, planState, seatAllowance, type DeviceInfo, type DeviceVersions, type Event } from '@sbg/contracts';
import type pg from 'pg';
import { createWithTenant, type WithTenant } from './with-tenant.js';
import { extensionRisk } from '../lib/extension-risk.js';

export interface EnrollmentMatch {
  tokenId: string;
  tenantId: string;
}

export interface NewDevice {
  id: string;
  tenantId: string;
  enrollmentTokenId: string;
  secretEnc: Buffer;
  info: DeviceInfo;
}

/** What device authentication yields. tenantId comes from the device row, never from the request. */
export interface DeviceAuthRecord {
  deviceId: string;
  tenantId: string;
  secretEnc: Buffer;
  userEmail: string | null;
}

/** ADR-0014: why an enrollment was refused; existing devices are never affected. */
export type EnrollOutcome = { ok: true } | { ok: false; reason: 'seat_limit_reached' | 'plan_expired' };

export interface Store {
  /** Pre-tenant lookup (SECURITY DEFINER enroll_lookup); null if unknown, expired, revoked or other tenant. */
  findEnrollmentToken(claimedTenantId: string, tokenHash: Buffer): Promise<EnrollmentMatch | null>;
  /**
   * Inserts the device unless the tenant's plan refuses it (ADR-0014): expired past the grace
   * period, or active seats already at the allowance. Count and insert are serialised per tenant.
   */
  createDevice(device: NewDevice): Promise<EnrollOutcome>;
  /** Pre-tenant lookup (SECURITY DEFINER device_auth_lookup); null if unknown or revoked. */
  findDevice(deviceId: string): Promise<DeviceAuthRecord | null>;
  /** Stored policy body (unvalidated) or null when the tenant has none. */
  getPolicy(tenantId: string): Promise<unknown>;
  /** Idempotent insert; returns the number of newly stored events. */
  /** `versions` (ADR-0030): what the device runs now; a missing value leaves the stored one. */
  ingestEvents(device: DeviceAuthRecord, events: readonly Event[], versions?: DeviceVersions): Promise<number>;
  /**
   * The tenant's own domains (all of them, up to `limit`) and, for the room that is left, global
   * domains the tenant does not list itself: hand-curated rows first, then newest first.
   */
  getBlocklist(tenantId: string, limit: number): Promise<BlocklistParts>;
}

export interface BlocklistParts {
  tenant: string[];
  global: string[];
}

/** ai_usage_daily.day is the Europe/Istanbul calendar day of the event ts (Turkey-first product). */
const USAGE_TZ = 'Europe/Istanbul';

export class PgStore implements Store {
  private readonly withTenant: WithTenant;

  constructor(private readonly pool: pg.Pool) {
    this.withTenant = createWithTenant(pool);
  }

  async findEnrollmentToken(claimedTenantId: string, tokenHash: Buffer): Promise<EnrollmentMatch | null> {
    const res = await this.pool.query<{ token_id: string; tenant_id: string }>(
      'SELECT token_id, tenant_id FROM enroll_lookup($1::uuid, $2::bytea)',
      [claimedTenantId, tokenHash],
    );
    const row = res.rows[0];
    return row === undefined ? null : { tokenId: row.token_id, tenantId: row.tenant_id };
  }

  async createDevice(d: NewDevice): Promise<EnrollOutcome> {
    return this.withTenant(d.tenantId, async (c) => {
      // Serialise enrollments of one tenant so concurrent requests cannot overshoot the allowance.
      await c.query("SELECT pg_advisory_xact_lock(hashtextextended('sbg-enroll:' || $1, 0))", [d.tenantId]);
      const plan = await c.query<{ seat_limit: number; ends_at: Date; now: Date }>(
        'SELECT seat_limit, ends_at, now() AS now FROM tenant_plans WHERE tenant_id = $1',
        [d.tenantId],
      );
      const p = plan.rows[0];
      if (p !== undefined) {
        if (planState({ endsAt: p.ends_at }, p.now.getTime()) === 'expired') return { ok: false, reason: 'plan_expired' };
        // Seats are users (0008): another browser of someone who already holds a seat is free.
        const seats = await c.query<{ n: number; has: boolean }>(
          'SELECT tenant_active_seats($1, $2) AS n, tenant_user_has_seat($1, $3, $2) AS has',
          [d.tenantId, SEAT_WINDOW_MS / 1000, d.info.userEmail ?? null],
        );
        const s = seats.rows[0];
        if (s?.has !== true && (s?.n ?? 0) >= seatAllowance(p.seat_limit)) return { ok: false, reason: 'seat_limit_reached' };
      }
      await c.query(
        `INSERT INTO devices (id, tenant_id, enrollment_token_id, secret_enc, user_email, browser,
                              browser_version, extension_version, os)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          d.id,
          d.tenantId,
          d.enrollmentTokenId,
          d.secretEnc,
          d.info.userEmail ?? null,
          d.info.browser,
          d.info.browserVersion,
          d.info.extensionVersion,
          d.info.os,
        ],
      );
      return { ok: true };
    });
  }

  async findDevice(deviceId: string): Promise<DeviceAuthRecord | null> {
    const res = await this.pool.query<{ tenant_id: string; secret_enc: Buffer; user_email: string | null }>(
      'SELECT tenant_id, secret_enc, user_email FROM device_auth_lookup($1::uuid)',
      [deviceId],
    );
    const row = res.rows[0];
    if (row === undefined) return null;
    return { deviceId, tenantId: row.tenant_id, secretEnc: row.secret_enc, userEmail: row.user_email };
  }

  async getPolicy(tenantId: string): Promise<unknown> {
    return this.withTenant(tenantId, async (c) => {
      const res = await c.query<{ body: unknown }>('SELECT body FROM policies WHERE tenant_id = $1', [tenantId]);
      return res.rows[0]?.body ?? null;
    });
  }

  async ingestEvents(device: DeviceAuthRecord, events: readonly Event[], versions: DeviceVersions = {}): Promise<number> {
    return this.withTenant(device.tenantId, async (c) => {
      await c.query(
        `UPDATE devices SET last_seen_at = now(),
                extension_version = coalesce($2, extension_version),
                browser_version = coalesce($3, browser_version)
         WHERE id = $1`,
        [device.deviceId, versions.extensionVersion ?? null, versions.browserVersion ?? null],
      );
      if (events.length === 0) return 0;

      const inserted = await c.query<{ id: string }>(
        `INSERT INTO events (id, tenant_id, device_id, type, ts, payload)
         SELECT e.id, $1::uuid, $2::uuid, e.type, e.ts, e.payload
         FROM unnest($3::uuid[], $4::text[], $5::timestamptz[], $6::jsonb[]) AS e(id, type, ts, payload)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [
          device.tenantId,
          device.deviceId,
          events.map((e) => e.id),
          events.map((e) => e.type),
          events.map((e) => e.ts),
          events.map((e) => JSON.stringify(e)),
        ],
      );
      const fresh = new Set(inserted.rows.map((r) => r.id));
      const newEvents = events.filter((e) => fresh.has(e.id));

      // Aggregates are updated only for newly stored events, so retries do not double count.
      const usage = newEvents.filter((e) => e.type === 'ai_usage');
      const usageTools: string[] = [];
      const usageTs: string[] = [];
      for (const e of usage) {
        // Catalog key only (the route drops ai_usage events without one).
        const tool = e.aiTool;
        if (tool === undefined) continue;
        usageTools.push(tool);
        usageTs.push(e.ts);
      }
      if (usageTools.length > 0) {
        await c.query(
          `INSERT INTO ai_usage_daily (tenant_id, user_email, ai_tool, day, visits)
           SELECT $1::uuid, $2, u.ai_tool, (u.ts AT TIME ZONE $5)::date, count(*)::int
           FROM unnest($3::text[], $4::timestamptz[]) AS u(ai_tool, ts)
           GROUP BY u.ai_tool, (u.ts AT TIME ZONE $5)::date
           ON CONFLICT (tenant_id, user_email, ai_tool, day)
           DO UPDATE SET visits = ai_usage_daily.visits + EXCLUDED.visits`,
          [device.tenantId, (device.userEmail ?? '').toLowerCase(), usageTools, usageTs, USAGE_TZ],
        );
      }

      // Extension inventory: the newest snapshot in this batch replaces the device's rows.
      let latest: Event | undefined;
      for (const e of newEvents) {
        if (e.type !== 'extension_inventory' || e.extensions === undefined) continue;
        if (latest === undefined || Date.parse(e.ts) >= Date.parse(latest.ts)) latest = e;
      }
      // A snapshot that was queued on the device and arrives late must not replace a newer one.
      if (latest?.extensions !== undefined) {
        const newer = await c.query('SELECT 1 FROM extensions WHERE device_id = $1 AND seen_at > $2::timestamptz LIMIT 1', [device.deviceId, latest.ts]);
        if (newer.rows.length > 0) latest = undefined;
      }
      if (latest?.extensions !== undefined) {
        await c.query('DELETE FROM extensions WHERE device_id = $1', [device.deviceId]);
        await c.query(
          `INSERT INTO extensions (tenant_id, device_id, ext_id, name, version, install_type, permissions, risk_score, seen_at)
           SELECT $1::uuid, $2::uuid, x.id, x.name, x.version, x."installType", x.permissions, x.risk, $4::timestamptz
           FROM jsonb_to_recordset($3::jsonb)
             AS x(id text, name text, version text, "installType" text, permissions jsonb, risk int)
           ON CONFLICT DO NOTHING`,
          [
            device.tenantId,
            device.deviceId,
            JSON.stringify(latest.extensions.map((x) => ({ ...x, risk: extensionRisk(x.permissions, x.installType) }))),
            latest.ts,
          ],
        );
      }
      return fresh.size;
    });
  }

  async getBlocklist(tenantId: string, limit: number): Promise<BlocklistParts> {
    return this.withTenant(tenantId, async (c) => {
      // One statement, one snapshot: a refresh of the global list is seen entirely or not at all.
      const res = await c.query<{ domain: string; own: boolean }>(
        `WITH own AS (
           SELECT domain FROM blocklist_domains WHERE tenant_id = $1 ORDER BY domain LIMIT $2
         )
         SELECT domain, true AS own FROM own
         UNION ALL
         (SELECT g.domain, false AS own
          FROM global_blocklist_domains g
          WHERE NOT EXISTS (SELECT 1 FROM own o WHERE o.domain = g.domain)
          ORDER BY (g.source IS NULL) DESC, coalesce(g.listed_at, g.added_at) DESC, g.domain
          LIMIT greatest($2 - (SELECT count(*) FROM own), 0))`,
        [tenantId, limit],
      );
      const parts: BlocklistParts = { tenant: [], global: [] };
      for (const r of res.rows) (r.own ? parts.tenant : parts.global).push(r.domain);
      return parts;
    });
  }
}
