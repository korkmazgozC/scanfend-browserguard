// Minimal OIDC provider for tests: discovery, JWKS, authorization code + PKCE, RS256 ID tokens.
// It runs on 127.0.0.1 over plain HTTP, so the client must allow insecure requests (tests only).
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';

export interface FakeUser {
  sub: string;
  email?: string;
  emailVerified?: boolean;
  preferredUsername?: string;
  amr?: string[];
}

interface PendingCode {
  user: FakeUser;
  clientId: string;
  redirectUri: string;
  nonce: string;
  challenge: string;
}

export interface FakeIdp {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** Simulates the user signing in at the authorization URL; returns the callback URL (path + query). */
  authorize(authorizationUrl: string, user: FakeUser, opts?: { nonce?: string; state?: string }): string;
  close(): Promise<void>;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString('utf8');
}

export interface FakeIdpOptions {
  port?: number;
  /** Dev only: users offered on a browser sign-in page at GET /authorize. */
  browserUsers?: { label: string; user: FakeUser }[];
}

export async function startFakeIdp(opts: FakeIdpOptions = {}): Promise<FakeIdp> {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const clientId = 'console-test';
  const clientSecret = randomBytes(16).toString('hex');
  const codes = new Map<string, PendingCode>();
  let issuer = '';

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', issuer);
      const json = (status: number, body: unknown): void => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
        return json(200, {
          issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'],
          subject_types_supported: ['public'],
          id_token_signing_alg_values_supported: ['RS256'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
        });
      }
      if (req.method === 'GET' && url.pathname === '/jwks') return json(200, { keys: [jwk] });
      if (req.method === 'GET' && url.pathname === '/authorize' && opts.browserUsers !== undefined) {
        // Static dev sign-in page: one link per preset user (labels are fixed strings from the dev script).
        const links = opts.browserUsers
          .map((u, i) => `<li><a href="/authorize/approve?user=${i}&${url.searchParams.toString().replace(/&/g, '&amp;')}">${u.label}</a></li>`)
          .join('');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'" });
        res.end(`<!doctype html><title>Fake IdP</title><h1>Fake IdP (dev)</h1><ul>${links}</ul>`);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/authorize/approve' && opts.browserUsers !== undefined) {
        const preset = opts.browserUsers[Number(url.searchParams.get('user'))];
        if (preset === undefined) return json(400, { error: 'invalid_request' });
        url.searchParams.delete('user');
        const location = issueCode(`${issuer}/authorize?${url.searchParams.toString()}`, preset.user, {});
        res.writeHead(302, { location });
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        const form = new URLSearchParams(await readBody(req));
        let id = form.get('client_id');
        let secret = form.get('client_secret');
        const basic = req.headers.authorization;
        if (basic?.startsWith('Basic ') === true) {
          const [u, p] = Buffer.from(basic.slice(6), 'base64').toString('utf8').split(':');
          id = decodeURIComponent(u ?? '');
          secret = decodeURIComponent(p ?? '');
        }
        const code = form.get('code') ?? '';
        const pending = codes.get(code);
        codes.delete(code);
        const verifier = form.get('code_verifier') ?? '';
        const challenge = createHash('sha256').update(verifier).digest('base64url');
        if (
          pending === undefined ||
          id !== clientId ||
          secret !== clientSecret ||
          pending.clientId !== id ||
          form.get('redirect_uri') !== pending.redirectUri ||
          challenge !== pending.challenge
        ) {
          return json(400, { error: 'invalid_grant' });
        }
        const u = pending.user;
        const claims: Record<string, unknown> = { nonce: pending.nonce };
        if (u.email !== undefined) claims['email'] = u.email;
        if (u.emailVerified !== undefined) claims['email_verified'] = u.emailVerified;
        if (u.preferredUsername !== undefined) claims['preferred_username'] = u.preferredUsername;
        if (u.amr !== undefined) claims['amr'] = u.amr;
        const idToken = await new SignJWT(claims)
          .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
          .setIssuer(issuer)
          .setAudience(clientId)
          .setSubject(u.sub)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(privateKey);
        return json(200, { access_token: randomBytes(16).toString('hex'), token_type: 'Bearer', expires_in: 300, id_token: idToken });
      }
      return json(404, { error: 'not_found' });
    })().catch(() => {
      res.writeHead(500);
      res.end();
    });
  });


  function issueCode(authorizationUrl: string, user: FakeUser, opts: { nonce?: string; state?: string }): string {
    const a = new URL(authorizationUrl);
    if (a.origin !== issuer || a.pathname !== '/authorize') throw new Error('not our authorization endpoint');
    const p = a.searchParams;
    if (p.get('response_type') !== 'code' || p.get('code_challenge_method') !== 'S256') throw new Error('PKCE S256 code flow expected');
    const code = randomBytes(16).toString('base64url');
    codes.set(code, {
      user,
      clientId: p.get('client_id') ?? '',
      redirectUri: p.get('redirect_uri') ?? '',
      nonce: opts.nonce ?? p.get('nonce') ?? '',
      challenge: p.get('code_challenge') ?? '',
    });
    const cb = new URL(p.get('redirect_uri') ?? '');
    cb.searchParams.set('code', code);
    cb.searchParams.set('state', opts.state ?? p.get('state') ?? '');
    return cb.href;
  }

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    get issuer() {
      return issuer;
    },
    clientId,
    clientSecret,
    authorize(authorizationUrl, user, o = {}) {
      const cb = new URL(issueCode(authorizationUrl, user, o));
      return `${cb.pathname}${cb.search}`;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
