// SIEM delivery loop (ADR-0021), run by the `siem` compose service (dist/siem.js).
// Every 30 s, for each due tenant: read events after the cursor (oldest first, at most 500),
// hand them to every enabled transport, and advance the cursor only when all of them accepted
// the batch (at-least-once). On failure the cursor stays, a code is stored and the tenant backs
// off exponentially. A failed or timed-out database read counts as a failure too (transport
// null). Logs carry tenant ids, counts and codes only.
import { SIEM_READ_BATCH_MAX, type SiemErrorCode, type SiemEvent, type SiemTransport } from '@sbg/contracts';
import type { SiemEventRow, SiemStore } from '../db/siem-store.js';
import { openWebhookSecret } from './secret.js';
import type { DeliveryResult, Transports } from './transport.js';

export const SIEM_INTERVAL_MS = 30_000;
/** Batches per tenant per tick (keeps one busy tenant from starving the others). */
export const SIEM_MAX_ROUNDS = 10;
export const SIEM_DUE_LIMIT = 200;
export const BACKOFF_BASE_SEC = 30;
export const BACKOFF_MAX_SEC = 15 * 60;

/** 30 s, 60 s, 120 s, ... capped at 15 minutes. */
export function backoffSec(failures: number): number {
  const n = Math.max(1, failures);
  return Math.min(BACKOFF_MAX_SEC, BACKOFF_BASE_SEC * 2 ** Math.min(n - 1, 10));
}

export interface WorkerDeps {
  store: SiemStore;
  transports: Transports;
  /** The purpose-specific key (deriveSiemKey); the worker process never holds SBG_SECRET_KEY itself. */
  key: Buffer;
  log: (line: string) => void;
}

export type TenantOutcome =
  | { kind: 'idle' }
  | { kind: 'delivered'; events: number }
  | { kind: 'failed'; transport: SiemTransport | null; code: SiemErrorCode; delivered: number };

async function fail(deps: WorkerDeps, tenantId: string, failures: number, transport: SiemTransport | null, code: SiemErrorCode, delivered: number): Promise<TenantOutcome> {
  await deps.store.markFailed(tenantId, transport, code, backoffSec(failures + 1));
  return { kind: 'failed', transport, code, delivered };
}

/** SQLSTATE 57014 (query_canceled) is what statement_timeout raises. */
export function readErrorCode(err: unknown): SiemErrorCode {
  return pgCode(err) === '57014' ? 'timeout' : 'internal_error';
}

export async function deliverTenant(deps: WorkerDeps, tenantId: string): Promise<TenantOutcome> {
  const s = await deps.store.getSettings(tenantId);
  if (s === null || (!s.webhookEnabled && !s.syslogEnabled)) return { kind: 'idle' };

  let secret: string | null = null;
  if (s.webhookEnabled) {
    secret = s.webhookSecretEnc === null ? null : openWebhookSecret(deps.key, tenantId, s.webhookSecretEnc);
    if (secret === null || s.webhookUrl === null) return fail(deps, tenantId, s.consecutiveFailures, 'webhook', 'secret_missing', 0);
  }

  const send: { transport: SiemTransport; run: (events: readonly SiemEvent[]) => Promise<DeliveryResult> }[] = [];
  if (secret !== null && s.webhookUrl !== null) {
    const target = { url: s.webhookUrl, secret };
    send.push({ transport: 'webhook', run: (ev) => deps.transports.webhook(target, ev) });
  }
  if (s.syslogEnabled && s.syslogHost !== null) {
    const target = { host: s.syslogHost, port: s.syslogPort, caPem: s.syslogCaPem };
    send.push({ transport: 'syslog', run: (ev) => deps.transports.syslog(target, ev) });
  }

  let cursor = s.cursor;
  let delivered = 0;
  for (let round = 0; round < SIEM_MAX_ROUNDS; round++) {
    let rows: SiemEventRow[];
    try {
      rows = await deps.store.readEvents(tenantId, cursor, SIEM_READ_BATCH_MAX);
    } catch (err) {
      deps.log(`siem read failed tenant=${tenantId} code=${pgCode(err)}`);
      return fail(deps, tenantId, s.consecutiveFailures, null, readErrorCode(err), delivered);
    }
    const last = rows[rows.length - 1];
    if (last === undefined) break;
    const events = rows.flatMap((r) => (r.event === null ? [] : [r.event]));
    if (events.length > 0) {
      for (const t of send) {
        const r = await t.run(events);
        if (!r.ok) return fail(deps, tenantId, s.consecutiveFailures, t.transport, r.code, delivered);
      }
    }
    // The settings changed meanwhile (e.g. SIEM was turned off and on): stop, the next tick re-reads them.
    if (!(await deps.store.markDelivered(tenantId, cursor, last.cursor))) break;
    delivered += events.length;
    cursor = last.cursor;
    if (rows.length < SIEM_READ_BATCH_MAX) break;
  }
  return delivered === 0 ? { kind: 'idle' } : { kind: 'delivered', events: delivered };
}

/** One pass over the due tenants. Never throws. */
export async function siemTick(deps: WorkerDeps): Promise<void> {
  let tenants: string[];
  try {
    tenants = await deps.store.dueTenants(SIEM_DUE_LIMIT);
  } catch (err) {
    deps.log(`siem due-tenants failed code=${pgCode(err)}`);
    return;
  }
  for (const tenantId of tenants) {
    try {
      const out = await deliverTenant(deps, tenantId);
      if (out.kind === 'delivered') deps.log(`siem ok tenant=${tenantId} events=${out.events}`);
      if (out.kind === 'failed') deps.log(`siem failed tenant=${tenantId} transport=${out.transport ?? 'read'} code=${out.code} delivered=${out.delivered}`);
    } catch (err) {
      deps.log(`siem error tenant=${tenantId} code=${pgCode(err)}`);
      // Settings could not be read or a result could not be stored: count it, so the console shows
      // the failure and the tenant backs off. The failure count is unknown here: shortest back-off.
      try {
        await deps.store.markFailed(tenantId, null, readErrorCode(err), backoffSec(1));
      } catch {
        // The database is unreachable; the next tick tries again.
      }
    }
  }
}

/** A PostgreSQL SQLSTATE when there is one; never the error message. */
export function pgCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code) ? code : 'unknown';
}

export interface LoopDeps extends WorkerDeps {
  schedule: (fn: () => void, ms: number) => void;
}

export function startSiemLoop(deps: LoopDeps): void {
  const tick = () => {
    void siemTick(deps).then(() => deps.schedule(tick, SIEM_INTERVAL_MS));
  };
  deps.schedule(tick, 0);
}
