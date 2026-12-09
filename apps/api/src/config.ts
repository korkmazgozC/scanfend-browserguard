import { z } from 'zod';
import type { OidcProviderConfig } from './auth/oidc.js';
import { hostOfUrl } from './intel/hostname.js';

const Env = z.object({
  DATABASE_URL: z.string().min(1),
  /** 32 random bytes, base64 (std or url-safe). Encrypts device secrets at rest (ADR-0004). */
  SBG_SECRET_KEY: z.string().min(40),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** Number of trusted proxy hops in front of the API (Caddy = 1). 0 disables X-Forwarded-For. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Public origin of console + API, e.g. https://guard.example.com. Required for the console. */
  SBG_PUBLIC_URL: z.string().url().optional(),
  /** Entra ID: single-tenant issuer https://login.microsoftonline.com/<directory-id>/v2.0 */
  SBG_OIDC_ENTRA_ISSUER: z.string().url().optional(),
  SBG_OIDC_ENTRA_CLIENT_ID: z.string().min(1).max(255).optional(),
  SBG_OIDC_ENTRA_CLIENT_SECRET: z.string().min(1).max(1024).optional(),
  SBG_OIDC_GOOGLE_CLIENT_ID: z.string().min(1).max(255).optional(),
  SBG_OIDC_GOOGLE_CLIENT_SECRET: z.string().min(1).max(1024).optional(),
  /** "true" only if the IdP enforces MFA for every console user (ADR-0006). */
  SBG_OIDC_ENTRA_MFA_ENFORCED: z.enum(['true', 'false']).optional(),
  SBG_OIDC_GOOGLE_MFA_ENFORCED: z.enum(['true', 'false']).optional(),
  /** ADR-0021: "true" lets SIEM targets resolve to private/loopback/link-local addresses (on-premises SIEM). */
  SIEM_ALLOW_PRIVATE_NETWORKS: z.enum(['true', 'false']).optional(),
});

export interface Config {
  databaseUrl: string;
  secretKey: Buffer;
  port: number;
  host: string;
  trustProxyHops: number;
  logLevel: string;
  /** ADR-0021: SIEM targets may be private addresses (SIEM_ALLOW_PRIVATE_NETWORKS=true). */
  siemAllowPrivateNetworks: boolean;
  /** Host of SBG_PUBLIC_URL; never blocked through the global blocklist (ADR-0029). */
  ownHosts: string[];
  /** null when the console is disabled (no public URL or no OIDC provider configured). */
  console: { publicOrigin: string; providers: OidcProviderConfig[] } | null;
}

const ENTRA_ISSUER = /^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]{36}\/v2\.0$/;

/** Public origin (scheme://host[:port]); https required except for localhost development. */
export function publicOriginOf(value: string): string {
  const url = new URL(value);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw new Error('SBG_PUBLIC_URL must be https');
  return url.origin;
}

export function decodeSecretKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('SBG_SECRET_KEY must decode to exactly 32 bytes');
  return key;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // docker compose passes unset optional variables as empty strings: treat them as unset.
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = Env.safeParse(present);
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
    siemAllowPrivateNetworks: e.SIEM_ALLOW_PRIVATE_NETWORKS === 'true',
    ownHosts: [hostOfUrl(e.SBG_PUBLIC_URL)].filter((h): h is string => h !== null),
    console: consoleConfig(e),
  };
}

function consoleConfig(e: z.infer<typeof Env>): Config['console'] {
  const providers: OidcProviderConfig[] = [];
  if (e.SBG_OIDC_ENTRA_ISSUER !== undefined || e.SBG_OIDC_ENTRA_CLIENT_ID !== undefined) {
    if (e.SBG_OIDC_ENTRA_ISSUER === undefined || e.SBG_OIDC_ENTRA_CLIENT_ID === undefined || e.SBG_OIDC_ENTRA_CLIENT_SECRET === undefined) {
      throw new Error('invalid environment: SBG_OIDC_ENTRA_* (issuer, client id and secret are all required)');
    }
    // Multi-tenant endpoints (common/organizations) would let any Entra directory assert e-mails.
    if (!ENTRA_ISSUER.test(e.SBG_OIDC_ENTRA_ISSUER)) throw new Error('invalid environment: SBG_OIDC_ENTRA_ISSUER must be a single-tenant v2.0 issuer');
    providers.push({ id: 'entra', kind: 'entra', issuer: e.SBG_OIDC_ENTRA_ISSUER, clientId: e.SBG_OIDC_ENTRA_CLIENT_ID, clientSecret: e.SBG_OIDC_ENTRA_CLIENT_SECRET, mfaEnforcedByIdp: e.SBG_OIDC_ENTRA_MFA_ENFORCED === 'true' });
  }
  if (e.SBG_OIDC_GOOGLE_CLIENT_ID !== undefined || e.SBG_OIDC_GOOGLE_CLIENT_SECRET !== undefined) {
    if (e.SBG_OIDC_GOOGLE_CLIENT_ID === undefined || e.SBG_OIDC_GOOGLE_CLIENT_SECRET === undefined) {
      throw new Error('invalid environment: SBG_OIDC_GOOGLE_* (client id and secret are both required)');
    }
    providers.push({ id: 'google', kind: 'google', issuer: 'https://accounts.google.com', clientId: e.SBG_OIDC_GOOGLE_CLIENT_ID, clientSecret: e.SBG_OIDC_GOOGLE_CLIENT_SECRET, mfaEnforcedByIdp: e.SBG_OIDC_GOOGLE_MFA_ENFORCED === 'true' });
  }
  if (providers.length === 0) return null;
  if (e.SBG_PUBLIC_URL === undefined) throw new Error('invalid environment: SBG_PUBLIC_URL is required when an OIDC provider is configured');
  return { publicOrigin: publicOriginOf(e.SBG_PUBLIC_URL), providers };
}
