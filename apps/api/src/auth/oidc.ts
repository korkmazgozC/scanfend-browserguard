// OIDC authorization-code flow with PKCE for the admin console (Microsoft Entra ID, Google).
// The API is the OIDC client (confidential, server-side); the browser never sees tokens.
// openid-client validates the ID token signature (JWKS), issuer, audience, expiry and nonce.
import * as oidc from 'openid-client';
import { z } from 'zod';

export const ProviderKind = z.enum(['entra', 'google', 'generic']);
export type ProviderKind = z.infer<typeof ProviderKind>;

export interface OidcProviderConfig {
  /** Stable id used in URLs: "entra", "google". */
  id: string;
  kind: ProviderKind;
  /** Exact issuer. Entra: https://login.microsoftonline.com/<directory-id>/v2.0 (single tenant). */
  issuer: string;
  clientId: string;
  clientSecret: string;
  /**
   * The operator asserts that this IdP enforces MFA for every console user (Entra Conditional
   * Access, Google Workspace 2-Step Verification enforcement). Google never sends `amr`, and Entra
   * ID tokens may not; without this flag such sessions stay read-only (ADR-0006). Default false.
   */
  mfaEnforcedByIdp?: boolean;
  /** Tests only: allow an http:// issuer. */
  allowInsecureIssuer?: boolean;
}

/** State kept between /login and /callback (sealed into a short-lived cookie). */
export const LoginState = z
  .object({
    p: z.string().max(32),
    s: z.string().min(16).max(128),
    n: z.string().min(16).max(128),
    v: z.string().min(43).max(128),
    exp: z.number().int(),
  })
  .strict();
export type LoginState = z.infer<typeof LoginState>;

export interface OidcIdentity {
  issuer: string;
  sub: string;
  /** Only set when the provider vouches for it (see emailFromClaims). */
  email: string | null;
  /** Second factor: `amr` contains "mfa" (RFC 8176), or the provider is flagged as MFA-enforcing. */
  mfa: boolean;
  /** Where `mfa` came from; recorded in the audit log. */
  mfaSource: 'amr' | 'idp_policy' | null;
}

export interface OidcService {
  providerIds(): string[];
  begin(providerId: string, redirectUri: string, now: number): Promise<{ url: URL; state: LoginState }>;
  complete(state: LoginState, currentUrl: URL, now: number): Promise<OidcIdentity>;
}

export const LOGIN_STATE_TTL_MS = 10 * 60 * 1000;

const Claims = z.object({
  iss: z.string().min(1).max(255),
  sub: z.string().min(1).max(255),
  email: z.string().email().max(254).optional(),
  email_verified: z.boolean().optional(),
  preferred_username: z.string().max(254).optional(),
  amr: z.array(z.string().max(32)).max(32).optional(),
  /** Entra optional claim "email domain owner verified"; sent as a boolean or as "1"/"0". */
  xms_edov: z.union([z.boolean(), z.string().max(8), z.number()]).optional(),
});

/** True only when Entra explicitly says the e-mail's domain owner is NOT verified. */
function edovFalse(value: boolean | string | number | undefined): boolean {
  return value === false || value === 0 || value === '0' || value === 'false';
}

/**
 * E-mail used to claim a pending admin invite.
 * - google / generic: only when email_verified === true.
 * - entra: the operator configures a single-tenant issuer, so the directory is the customer's own;
 *   `email` (or the UPN in preferred_username) is managed by that directory's administrators.
 *   Both are mutable, so (nOAuth class): an `email` that Entra marks unverified (xms_edov false,
 *   when the operator enables that optional claim) is refused, without falling back to the UPN, and
 *   a guest UPN (#EXT#) is never used. After the first login the row is bound to `sub`.
 */
export function emailFromClaims(kind: ProviderKind, claims: z.infer<typeof Claims>): string | null {
  if (kind === 'entra') {
    if (claims.email !== undefined && edovFalse(claims.xms_edov)) return null;
    const upn = claims.preferred_username?.includes('#EXT#') === true ? undefined : claims.preferred_username;
    const candidate = claims.email ?? upn;
    return candidate !== undefined && z.string().email().safeParse(candidate).success ? candidate : null;
  }
  return claims.email_verified === true && claims.email !== undefined ? claims.email : null;
}

export function mfaOf(amr: readonly string[] | undefined, enforcedByIdp: boolean): Pick<OidcIdentity, 'mfa' | 'mfaSource'> {
  if (amr?.includes('mfa') === true) return { mfa: true, mfaSource: 'amr' };
  if (enforcedByIdp) return { mfa: true, mfaSource: 'idp_policy' };
  return { mfa: false, mfaSource: null };
}

export class OpenIdService implements OidcService {
  private readonly configs = new Map<string, Promise<oidc.Configuration>>();
  private readonly byId: Map<string, OidcProviderConfig>;

  constructor(providers: readonly OidcProviderConfig[]) {
    this.byId = new Map(providers.map((p) => [p.id, p]));
  }

  providerIds(): string[] {
    return [...this.byId.keys()];
  }

  private provider(id: string): OidcProviderConfig {
    const p = this.byId.get(id);
    if (p === undefined) throw new OidcError('unknown_provider');
    return p;
  }

  /** Discovery is lazy and cached; a failed discovery is retried on the next login. */
  private configuration(p: OidcProviderConfig): Promise<oidc.Configuration> {
    let cfg = this.configs.get(p.id);
    if (cfg === undefined) {
      const options = p.allowInsecureIssuer === true ? { execute: [oidc.allowInsecureRequests] } : undefined;
      cfg = oidc.discovery(new URL(p.issuer), p.clientId, p.clientSecret, undefined, options);
      cfg.catch(() => this.configs.delete(p.id));
      this.configs.set(p.id, cfg);
    }
    return cfg;
  }

  async begin(providerId: string, redirectUri: string, now: number): Promise<{ url: URL; state: LoginState }> {
    const p = this.provider(providerId);
    const config = await this.configuration(p);
    const verifier = oidc.randomPKCECodeVerifier();
    const state: LoginState = { p: p.id, s: oidc.randomState(), n: oidc.randomNonce(), v: verifier, exp: now + LOGIN_STATE_TTL_MS };
    const params: Record<string, string> = {
      redirect_uri: redirectUri,
      scope: 'openid email profile',
      response_type: 'code',
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state: state.s,
      nonce: state.n,
    };
    // Always show the account picker; an admin session must not silently reuse another account.
    params['prompt'] = 'select_account';
    return { url: oidc.buildAuthorizationUrl(config, params), state };
  }

  async complete(state: LoginState, currentUrl: URL, now: number): Promise<OidcIdentity> {
    if (state.exp < now) throw new OidcError('state_expired');
    const p = this.provider(state.p);
    const config = await this.configuration(p);
    let tokens: Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>;
    try {
      tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
        pkceCodeVerifier: state.v,
        expectedState: state.s,
        expectedNonce: state.n,
        idTokenExpected: true,
      });
    } catch {
      // Details (which may echo IdP error text) are not propagated.
      throw new OidcError('code_exchange_failed');
    }
    const parsed = Claims.safeParse(tokens.claims());
    if (!parsed.success) throw new OidcError('invalid_claims');
    const claims = parsed.data;
    return {
      issuer: claims.iss,
      sub: claims.sub,
      email: emailFromClaims(p.kind, claims),
      ...mfaOf(claims.amr, p.mfaEnforcedByIdp === true),
    };
  }
}

export class OidcError extends Error {
  constructor(readonly code: 'unknown_provider' | 'state_expired' | 'code_exchange_failed' | 'invalid_claims') {
    super(code);
    this.name = 'OidcError';
  }
}
