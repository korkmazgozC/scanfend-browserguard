// National malicious-address list worker (dist/intel.js, ADR-0029), run by the `intel` compose
// service. Off unless SBG_INTEL_TR_NATIONAL=true: it then stays idle, opens no database
// connection and makes no network call (idling instead of exiting keeps the restart policy from
// starting it over and over).
// Connects as sbg_app (DATABASE_URL), never as the owner, and holds no key at all:
// SBG_SECRET_KEY is not part of its environment and is not read here.
// The feed address is a constant (src/intel/feed.ts); the environment only switches the feed on
// and sets the window. Logs carry counts and error codes only.
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { createPool } from '../db/pool.js';
import { PgIntelStore } from '../db/intel-store.js';
import { WINDOW_DAYS_DEFAULT, WINDOW_DAYS_MAX, createFeedClient } from '../intel/feed.js';
import { hostOfUrl } from '../intel/hostname.js';
import { startIntelLoop } from '../intel/worker.js';

const Switch = z.object({ SBG_INTEL_TR_NATIONAL: z.enum(['true', 'false']).optional() });

const WorkerEnv = z.object({
  DATABASE_URL: z.string().min(1),
  /** Days of the feed to keep, newest first. */
  SBG_INTEL_TR_WINDOW_DAYS: z.coerce.number().int().min(1).max(WINDOW_DAYS_MAX).default(WINDOW_DAYS_DEFAULT),
  /** This server's public origin; its host is never taken from the feed. */
  SBG_PUBLIC_URL: z.string().url().optional(),
});

export class IntelEnvError extends Error {
  constructor(readonly names: string) {
    super(`invalid environment: ${names}`);
    this.name = 'IntelEnvError';
  }
}

type EnvMap = Record<string, string | undefined>;
// docker compose passes unset optional variables as empty strings: treat them as unset.
const present = (env: EnvMap): EnvMap => Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
const namesOf = (err: z.ZodError): string => [...new Set(err.issues.map((i) => String(i.path[0])))].join(', ');

export type IntelConfig = { enabled: false } | { enabled: true; databaseUrl: string; windowDays: number; protectedHosts: string[] };

/** Reads the environment. The other variables are only looked at when the switch is on. */
export function loadIntelConfig(env: EnvMap): IntelConfig {
  const clean = present(env);
  const sw = Switch.safeParse(clean);
  if (!sw.success) throw new IntelEnvError(namesOf(sw.error));
  if (sw.data.SBG_INTEL_TR_NATIONAL !== 'true') return { enabled: false };
  const parsed = WorkerEnv.safeParse(clean);
  if (!parsed.success) throw new IntelEnvError(namesOf(parsed.error));
  const own = hostOfUrl(parsed.data.SBG_PUBLIC_URL);
  return { enabled: true, databaseUrl: parsed.data.DATABASE_URL, windowDays: parsed.data.SBG_INTEL_TR_WINDOW_DAYS, protectedHosts: own === null ? [] : [own] };
}

const IDLE_MS = 24 * 60 * 60 * 1000;

function main(): void {
  const log = (line: string): void => void process.stdout.write(`${new Date().toISOString()} ${line}\n`);
  let config: IntelConfig;
  try {
    config = loadIntelConfig(process.env);
  } catch (err) {
    // Only which variable is wrong, never a value.
    process.stderr.write(`${err instanceof IntelEnvError ? err.message : 'intel: failed to start'}\n`);
    process.exitCode = 2;
    return;
  }
  if (!config.enabled) {
    log('intel tr-national disabled (SBG_INTEL_TR_NATIONAL is not "true"): idle, no network calls');
    const idle = setInterval(() => undefined, IDLE_MS);
    for (const sig of ['SIGTERM', 'SIGINT'] as const) {
      process.once(sig, () => {
        clearInterval(idle);
        process.exit(0);
      });
    }
    return;
  }
  const pool = createPool(config.databaseUrl);
  startIntelLoop({
    store: new PgIntelStore(pool),
    fetchPage: createFeedClient(),
    windowDays: config.windowDays,
    protectedHosts: config.protectedHosts,
    now: Date.now,
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log,
    schedule: (fn, ms) => void setTimeout(fn, ms),
  });
  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.once(sig, () => {
      pool
        .end()
        .catch(() => undefined)
        .finally(() => process.exit(0));
    });
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
