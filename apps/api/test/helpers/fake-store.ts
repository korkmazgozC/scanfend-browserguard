// In-memory Store for unit tests (no database). Mirrors the PgStore contract, including the
// "tenant only from the device row" rule: every method is keyed by the tenant id it is given.
import { randomBytes, randomUUID } from 'node:crypto';
import type { DeviceVersions, Event } from '@sbg/contracts';
import type { BlocklistParts, DeviceAuthRecord, EnrollOutcome, EnrollmentMatch, NewDevice, Store } from '../../src/db/store.js';
import { sealSecret } from '../../src/lib/secret-box.js';

export class FakeStore implements Store {
  readonly tokens = new Map<string, EnrollmentMatch & { expired: boolean; revoked: boolean }>();
  readonly devices = new Map<string, DeviceAuthRecord & { revoked: boolean }>();
  readonly policies = new Map<string, unknown>();
  readonly events = new Map<string, { tenantId: string; event: Event }>();
  readonly blocklists = new Map<string, string[]>();
  globalBlocklist: string[] = [];
  blocklistReads = 0;
  /** ADR-0014: tenants whose plan refuses new devices (the real check is in PgStore). */
  readonly refuseEnroll = new Map<string, 'seat_limit_reached' | 'plan_expired'>();

  addToken(tenantId: string, tokenHash: Buffer, opts: { expired?: boolean; revoked?: boolean } = {}): void {
    this.tokens.set(`${tenantId}:${tokenHash.toString('hex')}`, {
      tokenId: randomUUID(),
      tenantId,
      expired: opts.expired ?? false,
      revoked: opts.revoked ?? false,
    });
  }

  /** Registers a device and returns its plaintext secret. */
  addDevice(key: Buffer, tenantId: string, opts: { revoked?: boolean; userEmail?: string } = {}): { deviceId: string; secret: string } {
    const deviceId = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    this.devices.set(deviceId, {
      deviceId,
      tenantId,
      secretEnc: sealSecret(key, deviceId, secret),
      userEmail: opts.userEmail ?? null,
      revoked: opts.revoked ?? false,
    });
    return { deviceId, secret };
  }

  async findEnrollmentToken(claimedTenantId: string, tokenHash: Buffer): Promise<EnrollmentMatch | null> {
    const t = this.tokens.get(`${claimedTenantId}:${tokenHash.toString('hex')}`);
    if (t === undefined || t.expired || t.revoked) return null;
    return { tokenId: t.tokenId, tenantId: t.tenantId };
  }

  async createDevice(d: NewDevice): Promise<EnrollOutcome> {
    const refused = this.refuseEnroll.get(d.tenantId);
    if (refused !== undefined) return { ok: false, reason: refused };
    this.devices.set(d.id, {
      deviceId: d.id,
      tenantId: d.tenantId,
      secretEnc: d.secretEnc,
      userEmail: d.info.userEmail ?? null,
      revoked: false,
    });
    return { ok: true };
  }

  async findDevice(deviceId: string): Promise<DeviceAuthRecord | null> {
    const d = this.devices.get(deviceId);
    if (d === undefined || d.revoked) return null;
    return { deviceId: d.deviceId, tenantId: d.tenantId, secretEnc: d.secretEnc, userEmail: d.userEmail };
  }

  async getPolicy(tenantId: string): Promise<unknown> {
    return this.policies.get(tenantId) ?? null;
  }

  /** Last versions reported per device (ADR-0030). */
  readonly versions = new Map<string, DeviceVersions>();

  async ingestEvents(device: DeviceAuthRecord, events: readonly Event[], versions: DeviceVersions = {}): Promise<number> {
    this.versions.set(device.deviceId, { ...this.versions.get(device.deviceId), ...versions });
    let n = 0;
    for (const e of events) {
      const key = `${device.tenantId}:${e.id}:${e.ts}`;
      if (this.events.has(key)) continue;
      this.events.set(key, { tenantId: device.tenantId, event: e });
      n += 1;
    }
    return n;
  }

  async getBlocklist(tenantId: string, limit: number): Promise<BlocklistParts> {
    this.blocklistReads += 1;
    const tenant = [...new Set(this.blocklists.get(tenantId) ?? [])].sort().slice(0, limit);
    // globalBlocklist is kept in the order the real store returns it (newest first).
    const global = [...new Set(this.globalBlocklist)].filter((d) => !tenant.includes(d)).slice(0, Math.max(limit - tenant.length, 0));
    return { tenant, global };
  }
}
