import { z } from 'zod';

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  /** 32 random bytes, base64 (std or url-safe). Encrypts device secrets at rest (ADR-0004). */
  SBG_SECRET_KEY: z.string().min(40),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** Number of trusted proxy hops in front of the API (Caddy = 1). 0 disables X-Forwarded-For. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export interface Config {
  databaseUrl: string;
  secretKey: Buffer;
  port: number;
  host: string;
  trustProxyHops: number;
  logLevel: string;
}

export function decodeSecretKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('SBG_SECRET_KEY must decode to exactly 32 bytes');
  return key;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // Report only which variables are wrong, never their values.
    const names = [...new Set(parsed.error.issues.map((i) => String(i.path[0])))].join(', ');
    throw new Error(`invalid environment: ${names}`);
  }
  const e = parsed.data;
  return {
    databaseUrl: e.DATABASE_URL,
    secretKey: decodeSecretKey(e.SBG_SECRET_KEY),
    port: e.PORT,
    host: e.HOST,
    trustProxyHops: e.TRUST_PROXY_HOPS,
    logLevel: e.LOG_LEVEL,
  };
}
