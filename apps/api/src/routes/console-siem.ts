// SIEM export settings (ADR-0021): owner/admin only. Writes need an MFA session, the same Origin
// check as policy saves and a writable plan; every change is audited. Secrets, URLs and hosts
// never reach the log or the audit target.
import { X509Certificate, randomUUID } from 'node:crypto';
import {
  ConsoleSiemSecret,
  ConsoleSiemSettings,
  ConsoleSiemTestResult,
  ConsoleSiemUpdate,
  SIEM_SYSLOG_DEFAULT_PORT,
  parseWebhookUrl,
  type SiemErrorCode,
  type SiemTransport,
} from '@sbg/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { requireAdmin, requirePermission, requireWritablePlan } from '../auth/console-session.js';
import type { ConsoleStore } from '../db/console-store.js';
import type { SiemSettingsRow, SiemStore } from '../db/siem-store.js';
import { sendError } from '../lib/errors.js';
import type { RateLimiter } from '../lib/rate-limit.js';
import { testEvent } from '../siem/format.js';
import { deriveSiemKey, newWebhookSecret, openWebhookSecret, sealWebhookSecret } from '../siem/secret.js';
import type { Transports } from '../siem/transport.js';

export interface ConsoleSiemDeps {
  store: ConsoleStore;
  siem: SiemStore;
  secretKey: Buffer;
  transports: Transports;
  sessionAuth: preHandlerAsyncHookHandler;
  sameOrigin: preHandlerAsyncHookHandler;
  /** Per-tenant limiter for test deliveries. */
  testLimiter: RateLimiter;
  now: () => number;
  /**
   * SIEM_ALLOW_PRIVATE_NETWORKS: targets may be on the operator's own network. A tenant admin must
   * not learn from error codes which internal hosts and ports exist, so every network-level code
   * is shown to the tenant (response, status, audit log) as connect_failed; the log keeps detail.
   */
  allowPrivate?: boolean;
}

const NETWORK_CODES: ReadonlySet<SiemErrorCode> = new Set<SiemErrorCode>([
  'dns_failed',
  'connect_failed',
  'timeout',
  'tls_failed',
  'http_redirect',
  'http_client_error',
  'http_server_error',
]);

/** The error code a tenant may see (see ConsoleSiemDeps.allowPrivate). */
export function tenantErrorCode(code: SiemErrorCode, allowPrivate: boolean): SiemErrorCode {
  return allowPrivate && NETWORK_CODES.has(code) ? 'connect_failed' : code;
}

const EmptyBody = z.union([z.undefined(), z.null(), z.object({}).strict()]);
const NoQuery = z.object({}).strict();

/** Every PEM block must parse as an X.509 certificate. */
export function caPemValid(pem: string): boolean {
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+?-----END CERTIFICATE-----/g) ?? [];
  if (blocks.length === 0) return false;
  try {
    for (const b of blocks) new X509Certificate(b);
    return true;
  } catch {
    return false;
  }
}

/** The URL parser of the runtime must agree with the contract's parser (no parser differential). */
function webhookUrlValid(value: string): boolean {
  const ours = parseWebhookUrl(value);
  if (ours === null) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
    const port = url.port === '' ? 443 : Number(url.port);
    return url.protocol === 'https:' && url.username === '' && url.password === '' && url.hash === '' && host === ours.host && port === ours.port;
  } catch {
    return false;
  }
}

export function toConsoleSiem(row: SiemSettingsRow | null, allowPrivate = false): ConsoleSiemSettings {
  const lastError = row?.lastErrorCode ?? null;
  return ConsoleSiemSettings.parse({
    webhook: { enabled: row?.webhookEnabled ?? false, url: row?.webhookUrl ?? null, hasSecret: (row?.webhookSecretEnc ?? null) !== null },
    syslog: {
      enabled: row?.syslogEnabled ?? false,
      host: row?.syslogHost ?? null,
      port: row?.syslogPort ?? SIEM_SYSLOG_DEFAULT_PORT,
      caPem: row?.syslogCaPem ?? null,
    },
    status: {
      lastSuccessAt: row?.lastSuccessAt?.toISOString() ?? null,
      lastErrorAt: row?.lastErrorAt?.toISOString() ?? null,
      lastErrorCode: lastError === null ? null : tenantErrorCode(lastError, allowPrivate),
      lastErrorTransport: row?.lastErrorTransport ?? null,
    },
    updatedAt: row?.updatedAt.toISOString() ?? null,
    updatedBy: row?.updatedBy ?? null,
  });
}

export function registerConsoleSiem(app: FastifyInstance, deps: ConsoleSiemDeps): void {
  const key = deriveSiemKey(deps.secretKey);
  const auth = deps.sessionAuth;
  const writablePlan = requireWritablePlan(deps.store);
  const write = { preHandler: [deps.sameOrigin, auth, requirePermission('siem:write'), writablePlan] };
  const actor = (request: FastifyRequest): string => `admin:${requireAdmin(request).adminId}`;

  app.get('/api/v1/console/siem', { preHandler: [auth, requirePermission('siem:read')] }, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!NoQuery.safeParse(request.query).success) return sendError(request, reply, 400, 'invalid_request');
    return toConsoleSiem(await deps.siem.getSettings(admin.tenantId), deps.allowPrivate === true);
  });

  app.put('/api/v1/console/siem', write, async (request, reply) => {
    const admin = requireAdmin(request);
    const body = ConsoleSiemUpdate.safeParse(request.body);
    if (!body.success) return sendError(request, reply, 400, 'invalid_request');
    const { webhook, syslog } = body.data;
    if (webhook.url !== null && !webhookUrlValid(webhook.url)) return sendError(request, reply, 400, 'invalid_request');
    if (syslog.caPem !== null && !caPemValid(syslog.caPem)) return sendError(request, reply, 400, 'invalid_request');
    const saved = await deps.siem.saveSettings(admin.tenantId, body.data, actor(request));
    // Enabling the webhook needs a secret first (POST …/rotate-secret).
    if (!saved.ok) return sendError(request, reply, 409, 'conflict');
    return toConsoleSiem(await deps.siem.getSettings(admin.tenantId), deps.allowPrivate === true);
  });

  app.post('/api/v1/console/siem/rotate-secret', write, async (request, reply) => {
    const admin = requireAdmin(request);
    if (!EmptyBody.safeParse(request.body).success) return sendError(request, reply, 400, 'invalid_request');
    const secret = newWebhookSecret();
    await deps.siem.rotateSecret(admin.tenantId, sealWebhookSecret(key, admin.tenantId, secret), actor(request));
    reply.header('cache-control', 'no-store');
    // Shown exactly once: only the sealed form is stored and GET never returns it.
    return ConsoleSiemSecret.parse({ secret });
  });

  app.post('/api/v1/console/siem/test', write, async (request: FastifyRequest, reply: FastifyReply) => {
    const admin = requireAdmin(request);
    if (!EmptyBody.safeParse(request.body).success) return sendError(request, reply, 400, 'invalid_request');
    const s = await deps.siem.getSettings(admin.tenantId);
    if (s === null || (!s.webhookEnabled && !s.syslogEnabled)) return sendError(request, reply, 409, 'conflict');
    // Only real deliveries count against the per-tenant limit.
    const hit = deps.testLimiter.hit(admin.tenantId);
    if (!hit.allowed) return sendError(request, reply.header('retry-after', String(hit.retryAfterSec)), 429, 'rate_limited');
    const event = testEvent(randomUUID(), new Date(deps.now()));
    const results: { transport: SiemTransport; ok: boolean; errorCode: SiemErrorCode | null }[] = [];
    if (s.webhookEnabled) {
      const secret = s.webhookSecretEnc === null ? null : openWebhookSecret(key, admin.tenantId, s.webhookSecretEnc);
      const r =
        secret === null || s.webhookUrl === null
          ? ({ ok: false, code: 'secret_missing' } as const)
          : await deps.transports.webhook({ url: s.webhookUrl, secret }, [event]);
      results.push({ transport: 'webhook', ok: r.ok, errorCode: r.ok ? null : r.code });
    }
    if (s.syslogEnabled && s.syslogHost !== null) {
      const r = await deps.transports.syslog({ host: s.syslogHost, port: s.syslogPort, caPem: s.syslogCaPem }, [event]);
      results.push({ transport: 'syslog', ok: r.ok, errorCode: r.ok ? null : r.code });
    }
    const summary = (list: typeof results) => list.map((r) => `${r.transport}=${r.ok ? 'ok' : (r.errorCode ?? 'error')}`).join(',');
    // Operator log: full detail. Tenant (response and audit log): see ConsoleSiemDeps.allowPrivate.
    request.log.info({ siemTest: summary(results) }, 'siem test delivery');
    const shown = results.map((r) => ({ ...r, errorCode: r.errorCode === null ? null : tenantErrorCode(r.errorCode, deps.allowPrivate === true) }));
    await deps.store.audit(admin.tenantId, actor(request), 'siem.test', summary(shown));
    return ConsoleSiemTestResult.parse({ results: shown });
  });
}
