import { z } from 'zod';
import { DataType } from './common.js';
import { Domain, EventAction, EventChannel, EventType, isHostname } from './event.js';

// SIEM export (ADR-0021): per-tenant HTTPS webhook (JSON, HMAC-signed) and/or Syslog over TLS
// (RFC 5425) with a CEF payload. Shapes shared by the API, the delivery worker and the console.

export const SIEM_SYSLOG_DEFAULT_PORT = 6514;
export const SIEM_URL_MAX = 2048;
export const SIEM_HOST_MAX = 253;
export const SIEM_CA_PEM_MAX = 16_384;
/** Webhook POST body: at most this many events. */
export const SIEM_WEBHOOK_BATCH_MAX = 200;
/** One delivery round reads at most this many events. */
export const SIEM_READ_BATCH_MAX = 500;

export const SiemTransport = z.enum(['webhook', 'syslog']);
export type SiemTransport = z.infer<typeof SiemTransport>;

/** Stable delivery error codes; never error text (it can carry URLs, hosts or secrets). */
export const SiemErrorCode = z.enum([
  'dns_failed',
  'address_blocked',
  'connect_failed',
  'timeout',
  'tls_failed',
  'http_redirect',
  'http_client_error',
  'http_server_error',
  'secret_missing',
  'internal_error',
]);
export type SiemErrorCode = z.infer<typeof SiemErrorCode>;

const isIpv4 = (v: string): boolean => z.ipv4().safeParse(v).success;
const isIpv6 = (v: string): boolean => z.ipv6().safeParse(v).success;

/** Lowercase DNS name (>= 2 labels) or an IPv4 / IPv6 literal (IPv6 without brackets). */
export function isSiemHost(value: string): boolean {
  if (value.length < 1 || value.length > SIEM_HOST_MAX) return false;
  return isIpv4(value) || isIpv6(value) || isHostname(value);
}

const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;
const PORT = /^[1-9]\d{0,4}$/;

/** Host and port of an https URL accepted as a webhook target, or null when it is not one. */
export function parseWebhookUrl(value: string): { host: string; port: number } | null {
  if (value.length > SIEM_URL_MAX || !PRINTABLE_ASCII.test(value) || !value.startsWith('https://')) return null;
  const rest = value.slice('https://'.length);
  // No fragment; the authority ends at the first "/" or "?".
  if (rest.includes('#')) return null;
  const end = rest.search(/[/?]/);
  const authority = end === -1 ? rest : rest.slice(0, end);
  // Credentials in the URL are refused (they would be stored and shown in clear).
  if (authority.includes('@') || authority === '') return null;
  let host: string;
  let portText: string | null = null;
  if (authority.startsWith('[')) {
    const close = authority.indexOf(']');
    if (close === -1) return null;
    host = authority.slice(1, close);
    const after = authority.slice(close + 1);
    if (after !== '') {
      if (!after.startsWith(':')) return null;
      portText = after.slice(1);
    }
    if (!isIpv6(host)) return null;
  } else {
    const colon = authority.lastIndexOf(':');
    host = colon === -1 ? authority : authority.slice(0, colon);
    if (colon !== -1) portText = authority.slice(colon + 1);
    if (!isSiemHost(host) || isIpv6(host)) return null;
  }
  let port = 443;
  if (portText !== null) {
    if (!PORT.test(portText)) return null;
    port = Number(portText);
    if (port > 65535) return null;
  }
  return { host, port };
}

const CERT_BEGIN = '-----BEGIN CERTIFICATE-----';
const CERT_END = '-----END CERTIFICATE-----';
const BASE64_BODY = /^[A-Za-z0-9+/=\s]+$/;

/** One or more PEM "CERTIFICATE" blocks and nothing else (the API also parses each one). */
export function isCertificatePem(value: string): boolean {
  if (value.length > SIEM_CA_PEM_MAX) return false;
  const parts = value.trim().split(CERT_END);
  if (parts.length < 2 || parts[parts.length - 1]?.trim() !== '') return false;
  return parts.slice(0, -1).every((p) => {
    const block = p.trim();
    if (!block.startsWith(CERT_BEGIN)) return false;
    const body = block.slice(CERT_BEGIN.length);
    return body.trim() !== '' && BASE64_BODY.test(body);
  });
}

export const SiemWebhookUrl = z.string().max(SIEM_URL_MAX).refine((v) => parseWebhookUrl(v) !== null, 'invalid webhook url');
export const SiemHost = z.string().max(SIEM_HOST_MAX).refine(isSiemHost, 'invalid host');
export const SiemPort = z.number().int().min(1).max(65535);
export const SiemCaPem = z.string().max(SIEM_CA_PEM_MAX).refine(isCertificatePem, 'invalid certificate');

export const SiemWebhookInput = z.object({ enabled: z.boolean(), url: SiemWebhookUrl.nullable() }).strict();
export const SiemSyslogInput = z
  .object({ enabled: z.boolean(), host: SiemHost.nullable(), port: SiemPort, caPem: SiemCaPem.nullable() })
  .strict();

/** PUT /api/v1/console/siem. An enabled transport needs its target. */
export const ConsoleSiemUpdate = z
  .object({ webhook: SiemWebhookInput, syslog: SiemSyslogInput })
  .strict()
  .superRefine((s, ctx) => {
    if (s.webhook.enabled && s.webhook.url === null) ctx.addIssue({ code: 'custom', path: ['webhook', 'url'], message: 'url required' });
    if (s.syslog.enabled && s.syslog.host === null) ctx.addIssue({ code: 'custom', path: ['syslog', 'host'], message: 'host required' });
  });
export type ConsoleSiemUpdate = z.infer<typeof ConsoleSiemUpdate>;

export const ConsoleSiemSettings = z
  .object({
    webhook: z.object({ enabled: z.boolean(), url: SiemWebhookUrl.nullable(), hasSecret: z.boolean() }).strict(),
    syslog: z.object({ enabled: z.boolean(), host: SiemHost.nullable(), port: SiemPort, caPem: SiemCaPem.nullable() }).strict(),
    status: z
      .object({
        lastSuccessAt: z.string().datetime().nullable(),
        lastErrorAt: z.string().datetime().nullable(),
        lastErrorCode: SiemErrorCode.nullable(),
        lastErrorTransport: SiemTransport.nullable(),
      })
      .strict(),
    updatedAt: z.string().datetime().nullable(),
    /** E-mail of the admin who last saved the settings; null if never saved or removed. */
    updatedBy: z.string().max(254).nullable(),
  })
  .strict();
export type ConsoleSiemSettings = z.infer<typeof ConsoleSiemSettings>;

/** The new webhook HMAC secret; returned exactly once by POST …/siem/rotate-secret. */
export const ConsoleSiemSecret = z.object({ secret: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
export type ConsoleSiemSecret = z.infer<typeof ConsoleSiemSecret>;

export const ConsoleSiemTestResult = z
  .object({
    results: z
      .array(z.object({ transport: SiemTransport, ok: z.boolean(), errorCode: SiemErrorCode.nullable() }).strict())
      .min(1)
      .max(2),
  })
  .strict();
export type ConsoleSiemTestResult = z.infer<typeof ConsoleSiemTestResult>;

/** Event type of the synthetic event sent by the console's test button. */
export const SIEM_TEST_TYPE = 'siem_test';
export const SiemEventType = z.enum([...EventType.options, SIEM_TEST_TYPE]);
export type SiemEventType = z.infer<typeof SiemEventType>;

/**
 * One exported event: the stored Event fields (extension list reduced to its size, as in the
 * console) plus server-side context. Nothing outside this schema is ever sent to a SIEM.
 */
export const SiemEvent = z
  .object({
    id: z.string().uuid(),
    type: SiemEventType,
    ts: z.string().datetime(),
    receivedAt: z.string().datetime(),
    deviceId: z.string().uuid(),
    userEmail: z.string().max(254).nullable(),
    domain: Domain.optional(),
    aiTool: z.string().max(64).optional(),
    action: EventAction.optional(),
    channel: EventChannel.optional(),
    counts: z.partialRecord(DataType, z.number().int().min(0).max(10000)).optional(),
    overrideReason: z.string().max(200).optional(),
    fileMeta: z.object({ ext: z.string().max(10), sizeKb: z.number().int().min(0) }).strict().optional(),
    extensionCount: z.number().int().min(0).optional(),
    errorCode: z.string().max(64).optional(),
  })
  .strict();
export type SiemEvent = z.infer<typeof SiemEvent>;

/** Webhook request body. */
export const SiemWebhookBody = z.object({ events: z.array(SiemEvent).min(1).max(SIEM_WEBHOOK_BATCH_MAX) }).strict();
export type SiemWebhookBody = z.infer<typeof SiemWebhookBody>;

/** Event types that are never exported: drills (ADR-0013: who fell for one is never listed) and heartbeats (liveness noise). */
export const SIEM_EXCLUDED_TYPES: readonly EventType[] = ['drill', 'heartbeat'];
