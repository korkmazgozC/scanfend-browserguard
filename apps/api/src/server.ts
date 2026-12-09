import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { createConsoleAuth, requireSameOrigin } from './auth/console-session.js';
import { createDeviceAuth, ReplayCache } from './auth/device.js';
import type { OidcService } from './auth/oidc.js';
import type { ConsoleStore } from './db/console-store.js';
import type { ManageStore } from './db/manage-store.js';
import type { SiemStore } from './db/siem-store.js';
import type { Transports } from './siem/transport.js';
import type { Store } from './db/store.js';
import { type ErrorCode, sendError } from './lib/errors.js';
import { RateLimiter } from './lib/rate-limit.js';
import { registerConsole } from './routes/console.js';
import { registerConsoleAuth } from './routes/console-auth.js';
import { registerConsoleManage, type ManageProvider } from './routes/console-manage.js';
import { registerConsoleMfa } from './routes/console-mfa.js';
import { registerConsoleMssp } from './routes/console-mssp.js';
import { registerConsoleReports } from './routes/console-reports.js';
import { registerConsoleSiem } from './routes/console-siem.js';
import { reportFontPaths } from './report/fonts.js';
import { registerEnroll } from './routes/enroll.js';
import { registerEvents } from './routes/events.js';
import { BlocklistService } from './intel/blocklist.js';
import { registerIntel } from './routes/intel.js';
import { registerPolicy } from './routes/policy.js';

export const BODY_LIMIT = 256 * 1024;

export interface ServerDeps {
  store: Store;
  /** 32-byte AES-256-GCM key for device secrets at rest. */
  secretKey: Buffer;
  logger?: FastifyServerOptions['logger'];
  /** Trusted reverse-proxy hops (Caddy = 1); 0 = use the socket address. */
  trustProxyHops?: number;
  now?: () => number;
  /** Requests per minute. Defaults: events 60/device, enroll 10/IP. */
  limits?: { eventsPerMinute?: number; enrollPerMinute?: number; enrollTotalPerMinute?: number; consoleLoginPerMinute?: number; reportsPerMinute?: number; mfaAttemptsPer5Min?: number; siemTestsPerMinute?: number; sessionSwitchPerMinute?: number; msspOverviewPerMinute?: number; manageWritesPerMinute?: number };
  /** Admin console API; omitted when no OIDC provider is configured. */
  console?: ConsoleServerDeps;
  /** Host names of this server; never blocked through the global blocklist (ADR-0029). */
  ownHosts?: readonly string[];
}

export interface ConsoleServerDeps {
  store: ConsoleStore;
  oidc: OidcService;
  /** Public origin, e.g. https://guard.example.com: OIDC redirect_uri base and CSRF Origin check. */
  publicOrigin: string;
  /** SIEM export settings (ADR-0021); the routes are absent when omitted. */
  /** allowPrivate: SIEM_ALLOW_PRIVATE_NETWORKS (network error details are then hidden from tenants). */
  siem?: { store: SiemStore; transports: Transports; allowPrivate?: boolean };
  /**
   * ADR-0024: admin and enrollment token management; the routes are absent when omitted.
   * providers: the sign-in providers configured on this server (id + issuer, no secrets).
   */
  manage?: { store: ManageStore; providers: readonly ManageProvider[] };
}

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains',
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cache-control': 'no-store',
};

const STATUS_CODES: Readonly<Record<number, ErrorCode>> = {
  400: 'invalid_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
};

export function buildServer(deps: ServerDeps): FastifyInstance {
  const now = deps.now ?? Date.now;
  const hops = deps.trustProxyHops ?? 0;
  const app = Fastify({
    logger: deps.logger ?? false,
    bodyLimit: BODY_LIMIT,
    // Trust X-Forwarded-For only from the configured number of proxy hops (Caddy).
    trustProxy: (_address: string, hop: number) => hop < hops,
    // Correlation ids are generated server-side; a client-supplied id is never trusted.
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    return503OnClosing: true,
  });

  app.decorateRequest('rawBody', null);
  app.decorateRequest('device', null);
  app.decorateRequest('admin', null);

  // Only JSON is accepted. The raw bytes are kept because devices sign sha256(body).
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: BODY_LIMIT }, (request, body, done) => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, 'utf8');
    request.rawBody = raw;
    parseJson(request, raw.toString('utf8'), done);
  });

  app.addHook('onSend', async (request, reply, payload) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) reply.header(name, value);
    reply.header('x-request-id', request.id);
    return payload;
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    const code = STATUS_CODES[status];
    if (status < 500 && code !== undefined) {
      // Client errors: log the code only. Parser messages can quote body fragments.
      request.log.info({ errCode: error.code ?? 'unknown', status }, 'request rejected');
      return sendError(request, reply, status, code);
    }
    request.log.error({ errCode: error.code ?? 'unknown', errName: error.name, stack: error.stack }, 'request failed');
    return sendError(request, reply, 500, 'internal_error');
  });

  app.setNotFoundHandler((request, reply) => sendError(request, reply, 404, 'not_found'));

  const deviceAuth = createDeviceAuth({ store: deps.store, secretKey: deps.secretKey, now, replay: new ReplayCache() });
  const deviceLimiter = new RateLimiter(deps.limits?.eventsPerMinute ?? 60, 60_000, 100_000, now);
  const ipLimiter = new RateLimiter(deps.limits?.enrollPerMinute ?? 10, 60_000, 100_000, now);
  const ipTotalLimiter = new RateLimiter(deps.limits?.enrollTotalPerMinute ?? 300, 60_000, 100_000, now);

  app.get('/healthz', async () => ({ ok: true }));
  registerEnroll(app, { store: deps.store, secretKey: deps.secretKey, ipLimiter, ipTotalLimiter });
  const blocklist = new BlocklistService({ store: deps.store, now, ...(deps.ownHosts !== undefined ? { ownHosts: deps.ownHosts } : {}) });
  registerPolicy(app, { store: deps.store, blocklist, deviceAuth });
  registerEvents(app, { store: deps.store, deviceAuth, deviceLimiter, now });
  registerIntel(app, { store: deps.store, blocklist, deviceAuth });

  if (deps.console !== undefined) {
    const c = deps.console;
    const sessionAuth = createConsoleAuth(c.store);
    const sameOrigin = requireSameOrigin(c.publicOrigin);
    registerConsoleAuth(app, {
      store: c.store,
      oidc: c.oidc,
      secretKey: deps.secretKey,
      publicOrigin: c.publicOrigin,
      loginLimiter: new RateLimiter(deps.limits?.consoleLoginPerMinute ?? 20, 60_000, 100_000, now),
      sessionAuth,
      sameOrigin,
      now,
    });
    registerConsole(app, { store: c.store, sessionAuth, sameOrigin, now });
    registerConsoleMfa(app, {
      store: c.store,
      secretKey: deps.secretKey,
      sessionAuth,
      sameOrigin,
      verifyLimiter: new RateLimiter(deps.limits?.mfaAttemptsPer5Min ?? 5, 5 * 60_000, 10_000, now),
      now,
    });
    registerConsoleMssp(app, {
      store: c.store,
      sessionAuth,
      sameOrigin,
      switchLimiter: new RateLimiter(deps.limits?.sessionSwitchPerMinute ?? 10, 60_000, 10_000, now),
      overviewLimiter: new RateLimiter(deps.limits?.msspOverviewPerMinute ?? 20, 60_000, 10_000, now),
      now,
    });
    registerConsoleReports(app, {
      store: c.store,
      sessionAuth,
      limiter: new RateLimiter(deps.limits?.reportsPerMinute ?? 6, 60_000, 10_000, now),
      fonts: reportFontPaths(),
      now,
    });
    if (c.manage !== undefined) {
      registerConsoleManage(app, {
        store: c.store,
        manage: c.manage.store,
        providers: c.manage.providers,
        // The API and the console share one public origin (Caddy); devices use it as apiBaseUrl.
        apiBaseUrl: c.publicOrigin,
        sessionAuth,
        sameOrigin,
        writeLimiter: new RateLimiter(deps.limits?.manageWritesPerMinute ?? 20, 60_000, 10_000, now),
      });
    }
    if (c.siem !== undefined) {
      registerConsoleSiem(app, {
        store: c.store,
        siem: c.siem.store,
        secretKey: deps.secretKey,
        transports: c.siem.transports,
        allowPrivate: c.siem.allowPrivate === true,
        sessionAuth,
        sameOrigin,
        testLimiter: new RateLimiter(deps.limits?.siemTestsPerMinute ?? 6, 60_000, 10_000, now),
        now,
      });
    }
  }

  return app;
}
