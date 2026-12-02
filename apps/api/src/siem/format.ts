// SIEM payload formats (ADR-0021): CEF over RFC 5424 syslog with RFC 5425 octet-counting framing,
// and the signed JSON webhook body. Pure functions; the transports live in transport.ts.
import { createHmac } from 'node:crypto';
import { DATA_TYPES, type Event, type SiemEvent, type SiemEventType } from '@sbg/contracts';

/** Product version in the CEF header; a unit test keeps it equal to apps/api/package.json. */
export const PRODUCT_VERSION = '0.8.1';
export const CEF_VENDOR = 'Scanfend';
export const CEF_PRODUCT = 'Browser Guard';
/** RFC 5424 HOSTNAME / APP-NAME of every message. */
export const SYSLOG_HOSTNAME = 'scanfend';
export const SYSLOG_APP_NAME = 'browser-guard';
/** RFC 5424 facility 13: log audit. */
export const SYSLOG_FACILITY = 13;
export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

// C0 controls and DEL other than CR/LF (handled separately) are replaced by a space.
// eslint-disable-next-line no-control-regex
const OTHER_CONTROLS = /[\x00-\x09\x0b\x0c\x0e-\x1f\x7f]/g;

/** CEF header field: backslash and pipe escaped; line breaks and controls become spaces. */
export function cefHeaderEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ').replace(OTHER_CONTROLS, ' ');
}

/** CEF extension value: backslash and equals escaped; CR/LF become \r / \n; other controls spaces. */
export function cefExtensionEscape(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/=/g, '\\=')
    .replace(/\r\n|\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(OTHER_CONTROLS, ' ');
}

const NAMES: Record<SiemEventType, { name: string; severity: number }> = {
  dlp: { name: 'Sensitive data sent to a web application', severity: 6 },
  ai_usage: { name: 'AI tool used', severity: 2 },
  password_reuse: { name: 'Corporate password entered on another site', severity: 8 },
  phishing_block: { name: 'Phishing page blocked', severity: 8 },
  phishing_warn: { name: 'Phishing page warning', severity: 6 },
  clickfix: { name: 'ClickFix clipboard attack', severity: 9 },
  bec_warn: { name: 'IBAN change warning in web mail', severity: 7 },
  drill: { name: 'Security drill', severity: 1 },
  extension_inventory: { name: 'Browser extension inventory', severity: 1 },
  heartbeat: { name: 'Heartbeat', severity: 0 },
  error: { name: 'Extension error', severity: 3 },
  siem_test: { name: 'SIEM test event', severity: 1 },
};

/** CEF severity 0-10. DLP depends on what happened to the data. */
export function cefSeverity(e: Pick<SiemEvent, 'type' | 'action'>): number {
  if (e.type === 'dlp') {
    if (e.action === 'warn_override' || e.action === 'block') return 7;
    if (e.action === 'mask') return 5;
    if (e.action === 'monitor') return 4;
  }
  return NAMES[e.type].severity;
}

/** RFC 5424 severity from the CEF severity: 9-10 crit, 7-8 err, 5-6 warning, 3-4 notice, else info. */
export function syslogSeverity(cef: number): number {
  if (cef >= 9) return 2;
  if (cef >= 7) return 3;
  if (cef >= 5) return 4;
  if (cef >= 3) return 5;
  return 6;
}

/** "tckn:1,iban:2" in the fixed data type order; zero counts are kept (they were reported). */
export function countsText(counts: SiemEvent['counts']): string | null {
  if (counts === undefined) return null;
  const parts = DATA_TYPES.filter((k) => counts[k] !== undefined).map((k) => `${k}:${counts[k] ?? 0}`);
  return parts.length === 0 ? null : parts.join(',');
}

/** CEF extension key/value pairs in a fixed order (see the mapping table in ADR-0021). */
export function cefExtensions(e: SiemEvent): [string, string][] {
  const out: [string, string][] = [
    ['rt', String(Date.parse(e.ts))],
    ['externalId', e.id],
    ['deviceExternalId', e.deviceId],
  ];
  const add = (k: string, v: string | number | null | undefined) => {
    if (v !== undefined && v !== null) out.push([k, String(v)]);
  };
  add('suser', e.userEmail);
  add('act', e.action);
  add('dhost', e.domain);
  if (e.channel !== undefined) out.push(['cs1Label', 'channel'], ['cs1', e.channel]);
  if (e.aiTool !== undefined) out.push(['cs2Label', 'aiTool'], ['cs2', e.aiTool]);
  const counts = countsText(e.counts);
  if (counts !== null) out.push(['cs3Label', 'counts'], ['cs3', counts]);
  if (e.fileMeta !== undefined) out.push(['fileType', e.fileMeta.ext], ['fsize', String(e.fileMeta.sizeKb * 1024)]);
  if (e.extensionCount !== undefined) out.push(['cn1Label', 'extensionCount'], ['cn1', String(e.extensionCount)]);
  add('reason', e.overrideReason ?? e.errorCode);
  return out;
}

export function formatCef(e: SiemEvent): string {
  const header = ['CEF:0', CEF_VENDOR, CEF_PRODUCT, PRODUCT_VERSION, e.type, NAMES[e.type].name, String(cefSeverity(e))]
    .map((f, i) => (i === 0 ? f : cefHeaderEscape(f)))
    .join('|');
  const ext = cefExtensions(e)
    .map(([k, v]) => `${k}=${cefExtensionEscape(v)}`)
    .join(' ');
  return `${header}|${ext}`;
}

/** RFC 5424 message: <PRI>1 TIMESTAMP HOSTNAME APP-NAME PROCID MSGID STRUCTURED-DATA MSG. */
export function formatSyslog(e: SiemEvent): string {
  const pri = SYSLOG_FACILITY * 8 + syslogSeverity(cefSeverity(e));
  const ts = new Date(e.ts).toISOString();
  return `<${pri}>1 ${ts} ${SYSLOG_HOSTNAME} ${SYSLOG_APP_NAME} - ${e.type} - ${formatCef(e)}`;
}

/** RFC 5425 octet-counting frame: "<byte length> <message>". */
export function octetFrame(message: string): Buffer {
  const body = Buffer.from(message, 'utf8');
  return Buffer.concat([Buffer.from(`${body.length} `, 'ascii'), body]);
}

/** X-Scanfend-Signature: v1=<hex HMAC-SHA256(secret, `${timestamp}.${body}`)>. */
export function webhookSignature(secret: string, timestampSec: number, body: string): string {
  return `v1=${createHmac('sha256', secret).update(`${timestampSec}.${body}`, 'utf8').digest('hex')}`;
}

/** A stored Event as exported: the extension list is reduced to its size (as in the console). */
export function toSiemEvent(event: Event, ctx: { receivedAt: Date; deviceId: string; userEmail: string | null }): SiemEvent {
  // Drill events are never exported (ADR-0013); drop the field defensively all the same.
  const { extensions, drill, ...rest } = event;
  void drill;
  const out: SiemEvent = { ...rest, receivedAt: ctx.receivedAt.toISOString(), deviceId: ctx.deviceId, userEmail: ctx.userEmail };
  if (extensions !== undefined) out.extensionCount = extensions.length;
  return out;
}

/** The synthetic event sent by the console's test button. */
export function testEvent(id: string, now: Date): SiemEvent {
  return { id, type: 'siem_test', ts: now.toISOString(), receivedAt: now.toISOString(), deviceId: NIL_UUID, userEmail: null };
}
