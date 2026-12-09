// National-list refresh loop (ADR-0029), run by the `intel` compose service (dist/intel.js).
// At start and then once a day: collect the feed window and replace the stored list in one
// database call. A failed refresh changes nothing (the previous list stays) and is retried with
// exponential back-off. Logs carry counts and codes only, never response bodies or entries.
import type { IntelStore } from '../db/intel-store.js';
import { collectFeed, type FeedErrorCode, type FetchPage } from './feed.js';

export const INTEL_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const INTEL_BACKOFF_BASE_MS = 15 * 60 * 1000;
export const INTEL_BACKOFF_MAX_MS = 6 * 60 * 60 * 1000;

/** 15 min, 30 min, 1 h, ... capped at 6 hours. */
export function intelBackoffMs(failures: number): number {
  const n = Math.max(1, failures);
  return Math.min(INTEL_BACKOFF_MAX_MS, INTEL_BACKOFF_BASE_MS * 2 ** Math.min(n - 1, 10));
}

export interface RefreshDeps {
  store: IntelStore;
  fetchPage: FetchPage;
  windowDays: number;
  /** Hosts that must never be blocked in addition to the built-in list (the server's own name). */
  protectedHosts: readonly string[];
  now: () => number;
  pause: (ms: number) => Promise<void>;
  log: (line: string) => void;
}

export type RefreshOutcome = { ok: true; domains: number; pages: number } | { ok: false; code: FeedErrorCode | 'db_failed' };

/** SQLSTATE when there is one; never the error message. */
function pgCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code) ? code : 'unknown';
}

/** One refresh. Never throws. */
export async function refreshNationalList(deps: RefreshDeps): Promise<RefreshOutcome> {
  let collected;
  try {
    collected = await collectFeed({ fetchPage: deps.fetchPage, nowMs: deps.now(), windowDays: deps.windowDays, pause: deps.pause, hosts: deps.protectedHosts });
  } catch {
    collected = { ok: false as const, code: 'connect_failed' as const, pages: 0 };
  }
  if (!collected.ok) {
    deps.log(`intel tr-national failed code=${collected.code} pages=${collected.pages}`);
    return { ok: false, code: collected.code };
  }
  try {
    const stored = await deps.store.replaceTrNational(collected.domains);
    deps.log(`intel tr-national ok domains=${stored} pages=${collected.pages}`);
    return { ok: true, domains: stored, pages: collected.pages };
  } catch (err) {
    deps.log(`intel tr-national failed code=db_failed sqlstate=${pgCode(err)}`);
    return { ok: false, code: 'db_failed' };
  }
}

export interface IntelLoopDeps extends RefreshDeps {
  schedule: (fn: () => void, ms: number) => void;
}

export function startIntelLoop(deps: IntelLoopDeps): void {
  let failures = 0;
  const tick = (): void => {
    void refreshNationalList(deps).then((out) => {
      failures = out.ok ? 0 : failures + 1;
      deps.schedule(tick, out.ok ? INTEL_INTERVAL_MS : intelBackoffMs(failures));
    });
  };
  deps.schedule(tick, 0);
}
