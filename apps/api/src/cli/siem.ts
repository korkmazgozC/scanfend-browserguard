// SIEM delivery worker (dist/siem.js, ADR-0021), run by the `siem` compose service.
// Connects as sbg_app (DATABASE_URL), never as the owner: the service has outbound network
// access, so it holds no credential that can bypass row level security.
//
// Key material (ADR-0026): the worker only ever opens webhook signing secrets, so it gets the
// key derived for that purpose and nothing else. SBG_SECRET_KEY (which also protects device
// secrets and TOTP secrets) is not part of its environment and is not read here.
//   node dist/siem.js              the worker; key from SBG_SIEM_KEY_FILE or SBG_SIEM_KEY
//   node dist/siem.js derive-key   one-shot (`siem-key` compose service, no network): derives the
//                                  key from SBG_SECRET_KEY and writes it to SBG_SIEM_KEY_FILE
// Logs carry tenant ids, event counts and error codes only.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { decodeSecretKey } from '../config.js';
import { createPool } from '../db/pool.js';
import { PgSiemStore } from '../db/siem-store.js';
import { deriveSiemKey } from '../siem/secret.js';
import { createTransports } from '../siem/transport.js';
import { startSiemLoop } from '../siem/worker.js';

const WorkerEnv = z.object({
  DATABASE_URL: z.string().min(1),
  /** The derived key, base64 (32 bytes). */
  SBG_SIEM_KEY: z.string().min(40).max(64).optional(),
  /** File holding the same value (written by `derive-key`). Takes precedence. */
  SBG_SIEM_KEY_FILE: z.string().min(1).max(4096).optional(),
  SIEM_ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).optional(),
});

const DeriveEnv = z.object({
  SBG_SECRET_KEY: z.string().min(40),
  SBG_SIEM_KEY_FILE: z.string().min(1).max(4096),
});

export class EnvError extends Error {
  constructor(readonly names: string) {
    super(`invalid environment: ${names}`);
    this.name = 'EnvError';
  }
}

type EnvMap = Record<string, string | undefined>;
// docker compose passes unset optional variables as empty strings: treat them as unset.
const present = (env: EnvMap): EnvMap => Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
const namesOf = (err: z.ZodError): string => [...new Set(err.issues.map((i) => String(i.path[0])))].join(', ');

export interface KeyFiles {
  read: (path: string) => string;
  /** Must replace the file atomically and keep it private to the service user. */
  write: (path: string, content: string) => void;
}

const nodeFiles: KeyFiles = {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- path comes from the operator's environment, not from a request
  read: (path) => readFileSync(path, 'utf8'),
  write: (path, content) => {
    const tmp = `${path}.tmp`;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path comes from the operator's environment, not from a request
    writeFileSync(tmp, content, { mode: 0o600 });
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- path comes from the operator's environment, not from a request
    renameSync(tmp, path);
  },
};

function decodeSiemKey(value: string, name: string): Buffer {
  const key = Buffer.from(value.trim(), 'base64');
  if (key.length !== 32) throw new EnvError(name);
  return key;
}

/** The worker's key: from the key file when one is configured, else from SBG_SIEM_KEY. */
export function loadSiemKey(env: EnvMap, files: KeyFiles = nodeFiles): Buffer {
  const file = env['SBG_SIEM_KEY_FILE'];
  if (file !== undefined && file !== '') {
    let text: string;
    try {
      text = files.read(file);
    } catch {
      throw new EnvError('SBG_SIEM_KEY_FILE');
    }
    return decodeSiemKey(text, 'SBG_SIEM_KEY_FILE');
  }
  const inline = env['SBG_SIEM_KEY'];
  if (inline === undefined || inline === '') throw new EnvError('SBG_SIEM_KEY');
  return decodeSiemKey(inline, 'SBG_SIEM_KEY');
}

/** `derive-key`: writes base64(deriveSiemKey(SBG_SECRET_KEY)) to SBG_SIEM_KEY_FILE. Idempotent. */
export function writeSiemKeyFile(env: EnvMap, files: KeyFiles = nodeFiles): void {
  const parsed = DeriveEnv.safeParse(present(env));
  if (!parsed.success) throw new EnvError(namesOf(parsed.error));
  let secretKey: Buffer;
  try {
    secretKey = decodeSecretKey(parsed.data.SBG_SECRET_KEY);
  } catch {
    throw new EnvError('SBG_SECRET_KEY');
  }
  files.write(parsed.data.SBG_SIEM_KEY_FILE, `${deriveSiemKey(secretKey).toString('base64')}\n`);
}

function runWorker(): void {
  const env = WorkerEnv.safeParse(present(process.env));
  if (!env.success) throw new EnvError(namesOf(env.error));
  const key = loadSiemKey(env.data);
  const pool = createPool(env.data.DATABASE_URL);
  startSiemLoop({
    store: new PgSiemStore(pool),
    transports: createTransports({ allowPrivate: env.data.SIEM_ALLOW_PRIVATE_NETWORKS === 'true' }),
    key,
    log: (line) => process.stdout.write(`${new Date().toISOString()} ${line}\n`),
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

function main(): void {
  try {
    if (process.argv[2] === 'derive-key') {
      writeSiemKeyFile(process.env);
      process.stdout.write('siem key written\n');
    } else {
      runWorker();
    }
  } catch (err) {
    // Only which variable is wrong, never a value or a path.
    process.stderr.write(`${err instanceof EnvError ? err.message : 'siem: failed to start'}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
