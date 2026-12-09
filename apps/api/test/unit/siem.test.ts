// ADR-0021: SIEM export. CEF escaping/format, RFC 5424/5425 framing, webhook signature, SSRF
// address filter and pinning, transports against local servers, and the worker cursor logic.
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http, { type IncomingMessage } from 'node:http';
import net, { type AddressInfo } from 'node:net';
import type { SiemEvent } from '@sbg/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { isAllowedAddress, pinnedLookup, resolveTarget, type Resolver } from '../../src/siem/address.js';
import {
  PRODUCT_VERSION,
  cefExtensionEscape,
  cefHeaderEscape,
  cefSeverity,
  countsText,
  formatCef,
  formatSyslog,
  octetFrame,
  syslogSeverity,
  testEvent,
  toSiemEvent,
  webhookSignature,
} from '../../src/siem/format.js';
import { deriveSiemKey, newWebhookSecret, openWebhookSecret, sealWebhookSecret } from '../../src/siem/secret.js';
import { createTransports, errorCodeOf, type ConnectFn, type DeliveryResult, type RequestFn, type Transports } from '../../src/siem/transport.js';
import { BACKOFF_MAX_SEC, SIEM_INTERVAL_MS, backoffSec, deliverTenant, pgCode, readErrorCode, siemTick, startSiemLoop } from '../../src/siem/worker.js';
import { EnvError, loadSiemKey, writeSiemKeyFile } from '../../src/cli/siem.js';
import { FakeSiemStore } from '../helpers/fake-siem-store.js';

const DEVICE = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
const ev = (over: Partial<SiemEvent> = {}): SiemEvent => ({
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  type: 'dlp',
  ts: '2026-11-30T10:00:00.000Z',
  receivedAt: '2026-11-30T10:00:01.000Z',
  deviceId: DEVICE,
  userEmail: 'user@corp.example.test',
  ...over,
});

describe('CEF', () => {
  it('escapes backslash and pipe in header fields, line breaks become spaces', () => {
    expect(cefHeaderEscape('a|b\\c')).toBe('a\\|b\\\\c');
    expect(cefHeaderEscape('x\r\ny\tz')).toBe('x  y z');
    expect(cefHeaderEscape('a=b')).toBe('a=b');
  });
  it('escapes backslash, equals and newlines in extension values; pipes stay', () => {
    expect(cefExtensionEscape('a=b')).toBe('a\\=b');
    expect(cefExtensionEscape('c:\\temp')).toBe('c:\\\\temp');
    expect(cefExtensionEscape('l1\nl2\r\nl3\rl4')).toBe('l1\\nl2\\nl3\\rl4');
    expect(cefExtensionEscape('a|b')).toBe('a|b');
    expect(cefExtensionEscape('\u0000x\u007f')).toBe(' x ');
    // Escaping happens once, backslash first: "\=" becomes "\\\=".
    expect(cefExtensionEscape('\\=')).toBe('\\\\\\=');
  });

  it('formats a DLP event with the documented field mapping', () => {
    const line = formatCef(
      ev({
        action: 'warn_override',
        domain: 'chatgpt.com',
        aiTool: 'chatgpt',
        channel: 'paste',
        counts: { iban: 2, tckn: 1 },
        overrideReason: 'ticket=42 | ok\nthanks',
        fileMeta: { ext: 'csv', sizeKb: 3 },
      }),
    );
    expect(line).toBe(
      `CEF:0|Scanfend|Browser Guard|${PRODUCT_VERSION}|dlp|Sensitive data sent to a web application|7|` +
        'rt=1796032800000 externalId=7c9e6679-7425-40de-944b-e07fc1f90ae7 deviceExternalId=1b4e28ba-2fa1-41d2-883f-0016d3cca427 ' +
        'suser=user@corp.example.test act=warn_override dhost=chatgpt.com cs1Label=channel cs1=paste cs2Label=aiTool cs2=chatgpt ' +
        'cs3Label=counts cs3=tckn:1,iban:2 fileType=csv fsize=3072 reason=ticket\\=42 | ok\\nthanks',
    );
  });

  it('maps extension counts, error codes and omits absent fields', () => {
    expect(formatCef(ev({ type: 'extension_inventory', userEmail: null, extensionCount: 12 }))).toMatch(/\|1\|rt=\d+ externalId=\S+ deviceExternalId=\S+ cn1Label=extensionCount cn1=12$/);
    expect(formatCef(ev({ type: 'error', errorCode: 'E_PARSE' }))).toMatch(/reason=E_PARSE$/);
    expect(formatCef(ev({ type: 'clickfix' }))).not.toMatch(/act=|dhost=|cs\d/);
  });

  it('severity depends on type and DLP action; syslog severity follows it', () => {
    expect(cefSeverity({ type: 'dlp', action: 'block' })).toBe(7);
    expect(cefSeverity({ type: 'dlp', action: 'mask' })).toBe(5);
    expect(cefSeverity({ type: 'dlp', action: 'monitor' })).toBe(4);
    expect(cefSeverity({ type: 'dlp', action: 'warn' })).toBe(6);
    expect(cefSeverity({ type: 'clickfix' })).toBe(9);
    expect([10, 9, 8, 7, 6, 5, 4, 3, 2, 0].map(syslogSeverity)).toEqual([2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  });

  it('counts text keeps the data type order', () => {
    expect(countsText(undefined)).toBeNull();
    expect(countsText({})).toBeNull();
    expect(countsText({ card: 1, tckn: 0 })).toBe('tckn:0,card:1');
  });

  it('PRODUCT_VERSION matches apps/api/package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(PRODUCT_VERSION).toBe(pkg.version);
  });
});

describe('syslog framing (RFC 5424 + RFC 5425)', () => {
  it('builds the RFC 5424 header with facility 13 and the event type as MSGID', () => {
    const msg = formatSyslog(ev({ type: 'clickfix' }));
    // PRI = 13 * 8 + 2 (crit for CEF 9)
    expect(msg.startsWith('<106>1 2026-11-30T10:00:00.000Z scanfend browser-guard - clickfix - CEF:0|Scanfend|')).toBe(true);
  });
  it('octet counting uses the UTF-8 byte length', () => {
    expect(octetFrame('abc').toString('utf8')).toBe('3 abc');
    const frame = octetFrame('ş€');
    expect(frame.toString('utf8')).toBe('5 ş€');
  });
});

describe('webhook signature and secret storage', () => {
  it('is v1=hex(HMAC-SHA256(secret, "<ts>.<body>"))', () => {
    const secret = 'test-secret-not-real';
    const expected = createHmac('sha256', secret).update('1795860000.{"events":[]}').digest('hex');
    expect(webhookSignature(secret, 1795860000, '{"events":[]}')).toBe(`v1=${expected}`);
    expect(webhookSignature(secret, 1795860001, '{"events":[]}')).not.toBe(`v1=${expected}`);
  });
  it('secrets are 43-char base64url, sealed per tenant', () => {
    const key = deriveSiemKey(randomBytes(32));
    const s = newWebhookSecret();
    expect(s).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const a = randomUUID();
    const sealed = sealWebhookSecret(key, a, s);
    expect(sealed.toString('utf8')).not.toContain(s);
    expect(openWebhookSecret(key, a, sealed)).toBe(s);
    expect(openWebhookSecret(key, randomUUID(), sealed)).toBeNull();
  });
  it('toSiemEvent reduces the extension list to its size', () => {
    const out = toSiemEvent(
      { id: randomUUID(), type: 'extension_inventory', ts: '2026-11-30T10:00:00.000Z', extensions: [{ id: 'a', name: 'A', version: '1', permissions: [], installType: 'normal' }] },
      { receivedAt: new Date('2026-11-30T10:00:01.000Z'), deviceId: DEVICE, userEmail: null },
    );
    expect(out).toMatchObject({ extensionCount: 1, receivedAt: '2026-11-30T10:00:01.000Z', deviceId: DEVICE });
    expect(out).not.toHaveProperty('extensions');
  });
});

describe('SSRF address filter', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '100.64.0.1', '169.254.1.1',
    '192.0.2.1', '198.18.0.1', '::1', 'fc00::1', 'fd12:3456::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', '64:ff9b::a00:1', '2002:a00:1::1',
  ])('private %s: refused by default, allowed with SIEM_ALLOW_PRIVATE_NETWORKS', (ip) => {
    expect(isAllowedAddress(ip, false)).toBe(false);
    expect(isAllowedAddress(ip, true)).toBe(true);
  });
  it.each(['0.0.0.0', '0.1.2.3', '224.0.0.1', '239.255.255.250', '255.255.255.255', '240.0.0.1', '169.254.169.254', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '100.100.100.200', '::', 'ff02::1', 'fd00:ec2::254'])(
    'never allowed: %s',
    (ip) => {
      expect(isAllowedAddress(ip, false)).toBe(false);
      expect(isAllowedAddress(ip, true)).toBe(false);
    },
  );
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111'])('public %s is allowed', (ip) => {
    expect(isAllowedAddress(ip, false)).toBe(true);
  });
  it('non-IP input is never allowed', () => {
    expect(isAllowedAddress('localhost', true)).toBe(false);
  });

  it('resolves once and refuses when ANY answer is blocked; DNS errors are a code', async () => {
    const resolver = (map: Record<string, string[]>): Resolver => async (h) => (map[h] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    const r = resolver({ 'ok.example.com': ['93.184.215.14'], 'mixed.example.com': ['93.184.215.14', '10.0.0.5'], 'rebind.example.com': ['127.0.0.1'] });
    expect(await resolveTarget('ok.example.com', false, r)).toEqual({ ok: true, target: { address: '93.184.215.14', family: 4 } });
    expect(await resolveTarget('mixed.example.com', false, r)).toEqual({ ok: false, code: 'address_blocked' });
    expect(await resolveTarget('rebind.example.com', false, r)).toEqual({ ok: false, code: 'address_blocked' });
    expect(await resolveTarget('none.example.com', false, r)).toEqual({ ok: false, code: 'dns_failed' });
    expect(await resolveTarget('x.example.com', false, async () => Promise.reject(new Error('ENOTFOUND')))).toEqual({ ok: false, code: 'dns_failed' });
    expect(await resolveTarget('10.0.0.1', false, r)).toEqual({ ok: false, code: 'address_blocked' });
    expect(await resolveTarget('2606:4700::1', false, r)).toEqual({ ok: true, target: { address: '2606:4700::1', family: 6 } });
  });

  it('the pinned lookup answers with the validated address in both callback shapes', () => {
    const lookup = pinnedLookup({ address: '93.184.215.14', family: 4 });
    const seen: unknown[] = [];
    lookup('evil.example.com', { all: true }, (_e, a) => seen.push(a));
    lookup('evil.example.com', {}, (_e, a, f) => seen.push([a, f]));
    expect(seen).toEqual([[{ address: '93.184.215.14', family: 4 }], ['93.184.215.14', 4]]);
  });

  it('error codes never carry the message', () => {
    expect(errorCodeOf(Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:6514'), { code: 'ECONNREFUSED' }))).toBe('connect_failed');
    expect(errorCodeOf({ code: 'CERT_HAS_EXPIRED' })).toBe('tls_failed');
    expect(errorCodeOf({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })).toBe('tls_failed');
    expect(errorCodeOf({ code: 'ETIMEDOUT' })).toBe('timeout');
    expect(errorCodeOf(null)).toBe('connect_failed');
  });
});

// Transports against local plain servers: the TLS client is replaced by http.request / net.connect
// through the documented test seams; the resolver maps the test host name to 127.0.0.1.
describe('transports', () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const c of closers.splice(0)) await c();
  });
  const localResolver: Resolver = async () => [{ address: '127.0.0.1', family: 4 }];
  const plainRequest: RequestFn = (o, cb) => http.request(o, cb);
  const plainConnect: ConnectFn = (o, ready) => net.connect({ host: o.host ?? '', port: o.port ?? 0, ...(o.lookup !== undefined ? { lookup: o.lookup } : {}) }, ready);

  async function httpServer(handler: (req: IncomingMessage, body: string, res: http.ServerResponse) => void): Promise<number> {
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString('utf8')));
      req.on('end', () => handler(req, body, res));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    closers.push(() => new Promise((r) => server.close(() => r())));
    return (server.address() as AddressInfo).port;
  }

  it('webhook: signed JSON batches of at most 200, pinned to the resolved address', async () => {
    const seen: { headers: IncomingMessage['headers']; body: string; url: string | undefined }[] = [];
    const port = await httpServer((req, body, res) => {
      seen.push({ headers: req.headers, body, url: req.url });
      res.writeHead(204).end();
    });
    const t = createTransports({ allowPrivate: true, resolver: localResolver, request: plainRequest, nowSec: () => 1795860000 });
    const events = Array.from({ length: 450 }, () => ev({ id: randomUUID() }));
    const secret = 'local-test-secret';
    expect(await t.webhook({ url: `https://siem.example.test:${port}/hook?x=1`, secret }, events)).toEqual({ ok: true });
    expect(seen.map((s) => (JSON.parse(s.body) as { events: unknown[] }).events.length)).toEqual([200, 200, 50]);
    for (const s of seen) {
      expect(s.url).toBe('/hook?x=1');
      expect(s.headers['content-type']).toBe('application/json');
      expect(s.headers['x-scanfend-timestamp']).toBe('1795860000');
      expect(s.headers['x-scanfend-signature']).toBe(webhookSignature(secret, 1795860000, s.body));
      expect(s.headers.host).toBe(`siem.example.test:${port}`);
    }
  });

  it('webhook: redirects are not followed; 4xx/5xx are failures; private targets refused by default', async () => {
    let hits = 0;
    const port = await httpServer((req, _b, res) => {
      hits += 1;
      if (req.url === '/redirect') res.writeHead(302, { location: 'http://169.254.169.254/' }).end();
      else if (req.url === '/bad') res.writeHead(401).end();
      else res.writeHead(503).end();
    });
    const t = createTransports({ allowPrivate: true, resolver: localResolver, request: plainRequest });
    const url = (p: string) => ({ url: `https://siem.example.test:${port}${p}`, secret: 's' });
    expect(await t.webhook(url('/redirect'), [ev()])).toEqual({ ok: false, code: 'http_redirect' });
    expect(await t.webhook(url('/bad'), [ev()])).toEqual({ ok: false, code: 'http_client_error' });
    expect(await t.webhook(url('/down'), [ev()])).toEqual({ ok: false, code: 'http_server_error' });
    expect(hits).toBe(3);
    const strict = createTransports({ allowPrivate: false, resolver: localResolver, request: plainRequest });
    expect(await strict.webhook(url('/ok'), [ev()])).toEqual({ ok: false, code: 'address_blocked' });
    expect(hits).toBe(3);
    expect(await t.webhook({ url: `http://siem.example.test:${port}/`, secret: 's' }, [ev()])).toEqual({ ok: false, code: 'internal_error' });
  });

  it('webhook: times out', async () => {
    const port = await httpServer(() => undefined); // never answers
    const t = createTransports({ allowPrivate: true, resolver: localResolver, request: plainRequest, timeoutMs: 100 });
    expect(await t.webhook({ url: `https://siem.example.test:${port}/`, secret: 's' }, [ev()])).toEqual({ ok: false, code: 'timeout' });
  });

  it('syslog: one connection, octet-counted RFC 5424 frames; connection errors are codes', async () => {
    const received: Buffer[] = [];
    const server = net.createServer((s) => s.on('data', (d: Buffer) => received.push(d)));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    closers.push(() => new Promise((r) => server.close(() => r())));
    const port = (server.address() as AddressInfo).port;
    const t = createTransports({ allowPrivate: true, resolver: localResolver, connect: plainConnect });
    const events = [ev({ type: 'clickfix' }), ev({ id: randomUUID(), overrideReason: 'line1\nline2' })];
    expect(await t.syslog({ host: 'siem.example.test', port, caPem: null }, events)).toEqual({ ok: true });
    await new Promise((r) => setTimeout(r, 50));
    const all = Buffer.concat(received).toString('utf8');
    const frames: string[] = [];
    let rest = all;
    while (rest.length > 0) {
      const sp = rest.indexOf(' ');
      const len = Number(rest.slice(0, sp));
      const bytes = Buffer.from(rest.slice(sp + 1), 'utf8');
      frames.push(bytes.subarray(0, len).toString('utf8'));
      rest = bytes.subarray(len).toString('utf8');
    }
    expect(frames).toHaveLength(2);
    expect(frames[0]).toMatch(/^<106>1 \S+ scanfend browser-guard - clickfix - CEF:0\|/);
    expect(frames[1]).toContain('reason=line1\\nline2');
    expect(frames.join('')).not.toMatch(/\n/);

    const closed = net.createServer();
    await new Promise<void>((r) => closed.listen(0, '127.0.0.1', r));
    const deadPort = (closed.address() as AddressInfo).port;
    await new Promise((r) => closed.close(r));
    expect(await t.syslog({ host: 'siem.example.test', port: deadPort, caPem: null }, events)).toEqual({ ok: false, code: 'connect_failed' });
    const strict = createTransports({ allowPrivate: false, resolver: localResolver, connect: plainConnect });
    expect(await strict.syslog({ host: 'siem.example.test', port, caPem: null }, events)).toEqual({ ok: false, code: 'address_blocked' });
  });

  it('the default TLS transports verify certificates and require TLS 1.2+', async () => {
    const seen: Record<string, unknown>[] = [];
    const capture = (o: Record<string, unknown>) => {
      seen.push(o);
      throw Object.assign(new Error('stop'), { code: 'ECONNREFUSED' });
    };
    const t = createTransports({
      allowPrivate: false,
      resolver: async () => [{ address: '93.184.215.14', family: 4 }],
      request: (o) => capture(o as Record<string, unknown>),
      connect: (o) => capture(o as Record<string, unknown>),
    });
    await expect(t.webhook({ url: 'https://siem.example.com/h', secret: 's' }, [ev()])).rejects.toThrow('stop');
    await expect(t.syslog({ host: 'siem.example.com', port: 6514, caPem: 'PEM' }, [ev()])).rejects.toThrow('stop');
    for (const o of seen) expect(o).toMatchObject({ minVersion: 'TLSv1.2', rejectUnauthorized: true, servername: 'siem.example.com', host: 'siem.example.com' });
    expect(seen[0]).toMatchObject({ agent: false, port: 443, path: '/h' });
    expect(seen[1]).toMatchObject({ ca: 'PEM', port: 6514 });
  });
});

describe('delivery worker', () => {
  const T = randomUUID();
  const key = deriveSiemKey(randomBytes(32));

  function setup(over: { webhook?: boolean; syslog?: boolean; results?: DeliveryResult[] } = {}) {
    const store = new FakeSiemStore();
    const calls: { transport: string; ids: string[] }[] = [];
    const results = [...(over.results ?? [])];
    const next = async (transport: string, events: readonly SiemEvent[]): Promise<DeliveryResult> => {
      calls.push({ transport, ids: events.map((e) => e.id) });
      return results.shift() ?? { ok: true };
    };
    const transports: Transports = { webhook: (_t, e) => next('webhook', e), syslog: (_t, e) => next('syslog', e) };
    const secret = 'worker-test-secret';
    store.rows.set(T, {
      webhookEnabled: over.webhook ?? true,
      webhookUrl: 'https://siem.example.com/h',
      webhookSecretEnc: sealWebhookSecret(key, T, secret),
      syslogEnabled: over.syslog ?? false,
      syslogHost: 'siem.example.com',
      syslogPort: 6514,
      syslogCaPem: null,
      cursor: { seq: '0' },
      consecutiveFailures: 0,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastErrorCode: null,
      lastErrorTransport: null,
      updatedAt: new Date(),
      updatedBy: null,
      nextAttemptAt: 0,
    });
    // The n-th event ever added has ingest sequence n.
    const add = (n: number) => {
      const ids: string[] = [];
      for (let i = 0; i < n; i++) {
        const id = `00000000-0000-4000-8000-${String(store.events.length).padStart(12, '0')}`;
        ids.push(id);
        store.events.push({ tenantId: T, cursor: { seq: String(store.events.length + 1) }, event: ev({ id }) });
      }
      return ids;
    };
    const lines: string[] = [];
    return { store, calls, add, lines, deps: { store, transports, key, log: (l: string) => lines.push(l) } };
  }

  it('delivers oldest first in batches of 500 and advances the cursor after each accepted batch', async () => {
    const s = setup({ syslog: true });
    const ids = s.add(1200);
    s.store.events.push({ tenantId: randomUUID(), cursor: { seq: '1201' }, event: ev() });
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'delivered', events: 1200 });
    expect(s.calls.map((c) => [c.transport, c.ids.length])).toEqual([
      ['webhook', 500], ['syslog', 500], ['webhook', 500], ['syslog', 500], ['webhook', 200], ['syslog', 200],
    ]);
    expect(s.calls.flatMap((c) => (c.transport === 'webhook' ? c.ids : []))).toEqual(ids);
    expect((await s.store.getSettings(T))?.cursor.seq).toBe('1200');
    // Nothing new: idle, no transport call.
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'idle' });
    expect(s.calls).toHaveLength(6);
  });

  it('on failure keeps the cursor, stores only the code and backs off; the retry resends (at-least-once)', async () => {
    const s = setup({ syslog: true, results: [{ ok: true }, { ok: false, code: 'tls_failed' }] });
    const ids = s.add(3);
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'failed', transport: 'syslog', code: 'tls_failed', delivered: 0 });
    const after = await s.store.getSettings(T);
    expect(after?.cursor.seq).toBe('0');
    expect(after).toMatchObject({ lastErrorCode: 'tls_failed', lastErrorTransport: 'syslog', consecutiveFailures: 1 });
    expect(s.store.failures.at(-1)?.retryAfterSec).toBe(30);
    expect(await s.store.dueTenants(10)).toEqual([]);
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'delivered', events: 3 });
    expect(s.calls.filter((c) => c.transport === 'webhook').map((c) => c.ids)).toEqual([ids, ids]);
    expect(await s.store.getSettings(T)).toMatchObject({ consecutiveFailures: 0, cursor: { seq: '3' } });
  });

  it('a failed or timed-out read counts as a failure: code stored, back-off, cursor kept, nothing sent', async () => {
    const s = setup();
    s.add(2);
    const realRead = s.store.readEvents.bind(s.store);
    s.store.readEvents = async () => Promise.reject(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'failed', transport: null, code: 'timeout', delivered: 0 });
    expect(await s.store.getSettings(T)).toMatchObject({ consecutiveFailures: 1, lastErrorCode: 'timeout', lastErrorTransport: null, cursor: { seq: '0' } });
    expect(s.store.failures.at(-1)).toMatchObject({ transport: null, retryAfterSec: 30 });
    expect(s.lines).toEqual([`siem read failed tenant=${T} code=57014`]);
    expect(s.calls).toEqual([]);

    // Any other read error (connection lost, ...) is an internal_error; the count keeps growing.
    const row = s.store.rows.get(T);
    if (row !== undefined) row.nextAttemptAt = 0;
    s.store.readEvents = async () => Promise.reject(new Error('Connection terminated unexpectedly'));
    await siemTick(s.deps);
    expect(await s.store.getSettings(T)).toMatchObject({ consecutiveFailures: 2, lastErrorCode: 'internal_error' });
    expect(s.store.failures.at(-1)?.retryAfterSec).toBe(60);
    expect(s.lines.at(-1)).toBe(`siem failed tenant=${T} transport=read code=internal_error delivered=0`);
    expect(s.lines.join('')).not.toContain('Connection terminated');
    expect(readErrorCode(Object.assign(new Error('x'), { code: '57014' }))).toBe('timeout');

    // The read works again: both events are delivered, the failure count is cleared.
    s.store.readEvents = realRead;
    if (row !== undefined) row.nextAttemptAt = 0;
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'delivered', events: 2 });
    expect(await s.store.getSettings(T)).toMatchObject({ consecutiveFailures: 0, cursor: { seq: '2' } });
  });

  it('the tick counts a failure when the settings cannot be read at all', async () => {
    const s = setup();
    s.add(1);
    const realGet = s.store.getSettings.bind(s.store);
    s.store.getSettings = async () => Promise.reject(Object.assign(new Error('boom'), { code: '57014' }));
    await siemTick(s.deps);
    s.store.getSettings = realGet;
    expect(s.lines).toEqual([`siem error tenant=${T} code=57014`]);
    expect(await s.store.getSettings(T)).toMatchObject({ consecutiveFailures: 1, lastErrorCode: 'timeout', lastErrorTransport: null });
    // Recording the failure may fail as well (database down): the tick still never throws.
    const t = setup();
    t.store.getSettings = async () => Promise.reject(new Error('down'));
    t.store.markFailed = async () => Promise.reject(new Error('down'));
    await expect(siemTick(t.deps)).resolves.toBeUndefined();
  });

  it('back-off doubles up to 15 minutes', () => {
    expect([0, 1, 2, 3, 6, 20].map(backoffSec)).toEqual([30, 30, 60, 120, 900, BACKOFF_MAX_SEC]);
  });

  it('a missing or undecryptable webhook secret is a secret_missing failure, nothing is sent', async () => {
    const s = setup();
    s.add(2);
    const row = s.store.rows.get(T);
    if (row !== undefined) row.webhookSecretEnc = randomBytes(40);
    expect(await deliverTenant(s.deps, T)).toMatchObject({ kind: 'failed', code: 'secret_missing' });
    expect(s.calls).toEqual([]);
  });

  it('skips events that failed the contract but still moves past them', async () => {
    const s = setup({ webhook: true });
    const ids = s.add(2);
    const first = s.store.events[0];
    if (first !== undefined) first.event = null;
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'delivered', events: 1 });
    expect(s.calls[0]?.ids).toEqual([ids[1]]);
    expect((await s.store.getSettings(T))?.cursor.seq).toBe('2');
  });

  it('stops when the cursor moved underneath (settings re-saved during delivery)', async () => {
    const s = setup({ webhook: true });
    s.add(600);
    const realMark = s.store.markDelivered.bind(s.store);
    s.store.markDelivered = async () => false;
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'idle' });
    expect(s.calls).toHaveLength(1);
    s.store.markDelivered = realMark;
  });

  it('disabled tenants are idle; the tick logs counts and codes only', async () => {
    const s = setup({ webhook: false, syslog: false });
    expect(await deliverTenant(s.deps, T)).toEqual({ kind: 'idle' });
    const t = setup({ results: [{ ok: false, code: 'http_server_error' }] });
    t.add(1);
    await siemTick(t.deps);
    expect(t.lines).toEqual([`siem failed tenant=${T} transport=webhook code=http_server_error delivered=0`]);
    expect(t.lines.join('')).not.toMatch(/siem\.example\.com|worker-test-secret/);
    const u = setup();
    u.store.dueTenants = async () => Promise.reject(Object.assign(new Error('password authentication failed for "x"'), { code: '28P01' }));
    await siemTick(u.deps);
    expect(u.lines).toEqual(['siem due-tenants failed code=28P01']);
    expect(pgCode(new Error('x'))).toBe('unknown');
  });

  it('the loop runs at once and then every 30 seconds', async () => {
    const s = setup();
    const delays: number[] = [];
    const pending: (() => void)[] = [];
    startSiemLoop({ ...s.deps, schedule: (fn, ms) => { delays.push(ms); pending.push(fn); } });
    pending.shift()?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(delays).toEqual([0, SIEM_INTERVAL_MS]);
  });

  it('the synthetic test event is a valid SiemEvent', () => {
    const e = testEvent(randomUUID(), new Date('2026-11-30T10:00:00.000Z'));
    expect(e).toMatchObject({ type: 'siem_test', userEmail: null });
    expect(formatCef(e)).toContain('|siem_test|SIEM test event|1|');
  });
});

describe('worker key material (ADR-0026)', () => {
  const master = randomBytes(32);
  const derived = deriveSiemKey(master).toString('base64');
  const memory = () => {
    const files = new Map<string, string>();
    return {
      files,
      io: {
        read: (p: string) => {
          const v = files.get(p);
          if (v === undefined) throw new Error('ENOENT');
          return v;
        },
        write: (p: string, c: string) => void files.set(p, c),
      },
    };
  };

  it('derive-key writes the purpose key only; the worker loads it from the file', () => {
    const m = memory();
    writeSiemKeyFile({ SBG_SECRET_KEY: master.toString('base64'), SBG_SIEM_KEY_FILE: '/run/k' }, m.io);
    expect(m.files.get('/run/k')).toBe(`${derived}\n`);
    expect(m.files.get('/run/k')).not.toContain(master.toString('base64'));
    // Running it again gives the same file (the compose service runs on every `up`).
    writeSiemKeyFile({ SBG_SECRET_KEY: master.toString('base64'), SBG_SIEM_KEY_FILE: '/run/k' }, m.io);
    expect(m.files.get('/run/k')).toBe(`${derived}\n`);

    const key = loadSiemKey({ SBG_SIEM_KEY_FILE: '/run/k' }, m.io);
    expect(key.equals(deriveSiemKey(master))).toBe(true);
    // The loaded key opens what the API sealed with the key it derives from SBG_SECRET_KEY.
    const tenant = randomUUID();
    expect(openWebhookSecret(key, tenant, sealWebhookSecret(deriveSiemKey(master), tenant, 's3'))).toBe('s3');
  });

  it('the worker also accepts the key inline and never falls back to SBG_SECRET_KEY', () => {
    const m = memory();
    expect(loadSiemKey({ SBG_SIEM_KEY: derived }, m.io).toString('base64')).toBe(derived);
    expect(() => loadSiemKey({ SBG_SECRET_KEY: master.toString('base64') }, m.io)).toThrow(EnvError);
    expect(() => loadSiemKey({ SBG_SIEM_KEY: 'c2hvcnQ=' }, m.io)).toThrow('invalid environment: SBG_SIEM_KEY');
    expect(() => loadSiemKey({ SBG_SIEM_KEY_FILE: '/missing' }, m.io)).toThrow('invalid environment: SBG_SIEM_KEY_FILE');
    m.files.set('/bad', 'not a key');
    expect(() => loadSiemKey({ SBG_SIEM_KEY_FILE: '/bad' }, m.io)).toThrow('invalid environment: SBG_SIEM_KEY_FILE');
  });

  it('derive-key names the wrong variable and never prints a value', () => {
    const m = memory();
    expect(() => writeSiemKeyFile({ SBG_SIEM_KEY_FILE: '/run/k' }, m.io)).toThrow('invalid environment: SBG_SECRET_KEY');
    expect(() => writeSiemKeyFile({ SBG_SECRET_KEY: master.toString('base64'), SBG_SIEM_KEY_FILE: '' }, m.io)).toThrow('invalid environment: SBG_SIEM_KEY_FILE');
    const short = randomBytes(31).toString('base64').padEnd(44, 'A');
    expect(() => writeSiemKeyFile({ SBG_SECRET_KEY: `${short}AAAAAAAA`, SBG_SIEM_KEY_FILE: '/run/k' }, m.io)).toThrow('invalid environment: SBG_SECRET_KEY');
    expect(m.files.size).toBe(0);
  });
});
