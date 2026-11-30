// Console login (OIDC authorization code + PKCE), callback and logout.
import { ConsoleProviders } from '@sbg/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import {
  STATE_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  STATE_COOKIE_MAX_AGE_SEC,
  clearCookie,
  deriveStateKey,
  hashSessionToken,
  newSessionToken,
  openLoginState,
  readCookie,
  requireAdmin,
  sealLoginState,
  serializeCookie,
} from '../auth/console-session.js';
import { OidcError, type OidcService } from '../auth/oidc.js';
import type { ConsoleStore } from '../db/console-store.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';

export interface ConsoleAuthDeps {
  store: ConsoleStore;
  oidc: OidcService;
  secretKey: Buffer;
  /** Public origin of the console, e.g. https://guard.example.com (no trailing slash). */
  publicOrigin: string;
  loginLimiter: RateLimiter;
  sessionAuth: preHandlerAsyncHookHandler;
  sameOrigin: preHandlerAsyncHookHandler;
  now: () => number;
}

const LoginQuery = z.object({ provider: z.enum(['entra', 'google', 'generic']) }).strict();
// Not .strict(): IdPs append their own parameters (session_state, iss, authuser, hd, ...).
// Only the fields we read are validated; openid-client re-validates code/state/iss itself.
const CallbackQuery = z.object({
  code: z.string().min(1).max(2048).optional(),
  state: z.string().min(1).max(256).optional(),
  error: z.string().max(128).optional(),
});

export const CALLBACK_PATH = '/api/v1/console/auth/callback';

type LoginError = 'login_failed' | 'not_authorized' | 'rate_limited';

export function registerConsoleAuth(app: FastifyInstance, deps: ConsoleAuthDeps): void {
  const stateKey = deriveStateKey(deps.secretKey);
  const redirectUri = `${deps.publicOrigin}${CALLBACK_PATH}`;

  const toLogin = (reply: FastifyReply, error: LoginError): FastifyReply =>
    reply.header('set-cookie', clearCookie(STATE_COOKIE, 'Lax')).redirect(`/login?error=${error}`, 302);

  const limited = (request: FastifyRequest): boolean => !deps.loginLimiter.hit(request.ip).allowed;

  app.get('/api/v1/console/auth/providers', async () => {
    const providers = ConsoleProviders.parse({ providers: deps.oidc.providerIds() });
    return providers;
  });

  app.get('/api/v1/console/auth/login', async (request, reply) => {
    if (limited(request)) return toLogin(reply, 'rate_limited');
    const q = LoginQuery.safeParse(request.query);
    if (!q.success || !deps.oidc.providerIds().includes(q.data.provider)) return sendError(request, reply, 400, 'invalid_request');
    try {
      const { url, state } = await deps.oidc.begin(q.data.provider, redirectUri, deps.now());
      reply.header('set-cookie', serializeCookie(STATE_COOKIE, sealLoginState(stateKey, state), { maxAgeSec: STATE_COOKIE_MAX_AGE_SEC, sameSite: 'Lax' }));
      return reply.redirect(url.href, 302);
    } catch (err) {
      request.log.warn({ oidcError: err instanceof OidcError ? err.code : 'discovery_failed' }, 'console login could not start');
      return toLogin(reply, 'login_failed');
    }
  });

  app.get(CALLBACK_PATH, async (request, reply) => {
    if (limited(request)) return toLogin(reply, 'rate_limited');
    const q = CallbackQuery.safeParse(request.query);
    const state = openLoginState(stateKey, readCookie(request.headers.cookie, STATE_COOKIE));
    if (!q.success || q.data.error !== undefined || state === null) {
      request.log.info({ consoleLogin: 'bad_callback', idpError: q.success ? (q.data.error ?? null) : 'invalid_query' }, 'console login rejected');
      return toLogin(reply, 'login_failed');
    }

    let identity;
    try {
      identity = await deps.oidc.complete(state, new URL(request.url, deps.publicOrigin), deps.now());
    } catch (err) {
      request.log.info({ consoleLogin: err instanceof OidcError ? err.code : 'unexpected' }, 'console login rejected');
      return toLogin(reply, 'login_failed');
    }

    const admin = await deps.store.adminLogin(identity.issuer, identity.sub, identity.email);
    if (admin === null) {
      // No e-mail or sub in the log (docs/SECURITY.md §4); the issuer identifies the provider.
      request.log.info({ consoleLogin: 'not_authorized', issuer: identity.issuer }, 'console login rejected');
      return toLogin(reply, 'not_authorized');
    }

    const token = newSessionToken();
    await deps.store.createSession({
      idHash: hashSessionToken(token),
      tenantId: admin.tenantId,
      adminId: admin.adminId,
      mfa: identity.mfa,
      idpMfa: identity.mfa,
      expiresAt: new Date(deps.now() + SESSION_TTL_MS),
    });
    await deps.store.audit(
      admin.tenantId,
      `admin:${admin.adminId}`,
      identity.mfa ? 'console.login_mfa' : 'console.login',
      identity.mfaSource === null ? '' : `mfa:${identity.mfaSource}`,
    );

    reply.header('set-cookie', [
      clearCookie(STATE_COOKIE, 'Lax'),
      serializeCookie(SESSION_COOKIE, token, { maxAgeSec: SESSION_TTL_MS / 1000, sameSite: 'Strict' }),
    ]);
    return reply.redirect('/', 302);
  });

  app.post('/api/v1/console/auth/logout', { preHandler: [deps.sameOrigin, deps.sessionAuth] }, async (request, reply) => {
    const admin = requireAdmin(request);
    const cookieValue = readCookie(request.headers.cookie, SESSION_COOKIE);
    if (cookieValue !== null) await deps.store.revokeSession(admin.tenantId, hashSessionToken(cookieValue));
    await deps.store.audit(admin.tenantId, `admin:${admin.adminId}`, 'console.logout', '');
    return reply.header('set-cookie', clearCookie(SESSION_COOKIE, 'Strict')).code(204).send();
  });
}
