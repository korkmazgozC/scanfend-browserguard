import { describe, expect, it } from 'vitest';
import { ConsoleSiemUpdate, isCertificatePem, isSiemHost, parseWebhookUrl, SiemEvent } from '../src/index.js';

const PEM = `-----BEGIN CERTIFICATE-----\nMIIBszCCAVmgAwIBAgIUQ0FGRQ==\nAAAA\n-----END CERTIFICATE-----\n`;

describe('SIEM webhook URL', () => {
  it('accepts https URLs with host, optional port, path and query', () => {
    expect(parseWebhookUrl('https://siem.example.com/hook')).toEqual({ host: 'siem.example.com', port: 443 });
    expect(parseWebhookUrl('https://siem.example.com:8443/a/b?x=1')).toEqual({ host: 'siem.example.com', port: 8443 });
    expect(parseWebhookUrl('https://203.0.113.5')).toEqual({ host: '203.0.113.5', port: 443 });
    expect(parseWebhookUrl('https://[2001:db8::1]:9000/x')).toEqual({ host: '2001:db8::1', port: 9000 });
  });
  it.each([
    'http://siem.example.com/hook',
    'https://user:pw@siem.example.com/hook',
    'https://token@siem.example.com/',
    'https://siem.example.com/#frag',
    'https://siem.example.com:0/',
    'https://siem.example.com:65536/',
    'https://siem.example.com:08/',
    'https://SIEM.example.com/',
    'https://siem/',
    'https:///path',
    'https://siem.example.com/a b',
    'https://siem.example.com/\n',
    'https://[::1/',
    'https://[nope]/',
    `https://${'a'.repeat(250)}.com/`,
    `https://siem.example.com/${'x'.repeat(2048)}`,
  ])('rejects %s', (url) => {
    expect(parseWebhookUrl(url)).toBeNull();
  });
});

describe('SIEM syslog host and CA', () => {
  it('host is a lowercase DNS name or an IP literal', () => {
    for (const ok of ['siem.example.com', '198.51.100.7', '2001:db8::7']) expect(isSiemHost(ok)).toBe(true);
    for (const bad of ['', 'siem', 'Siem.example.com', 'siem.example.com:6514', '[2001:db8::7]', 'a b.com', `${'a'.repeat(254)}`]) expect(isSiemHost(bad)).toBe(false);
  });
  it('CA must be PEM certificate blocks only', () => {
    expect(isCertificatePem(PEM)).toBe(true);
    expect(isCertificatePem(PEM + PEM)).toBe(true);
    expect(isCertificatePem('-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----')).toBe(false);
    expect(isCertificatePem(`${PEM}garbage`)).toBe(false);
    expect(isCertificatePem('-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----')).toBe(false);
    expect(isCertificatePem('-----BEGIN CERTIFICATE-----\n<script>\n-----END CERTIFICATE-----')).toBe(false);
    expect(isCertificatePem(`-----BEGIN CERTIFICATE-----\n${'A'.repeat(16_400)}\n-----END CERTIFICATE-----`)).toBe(false);
  });
});

describe('ConsoleSiemUpdate', () => {
  const off = { webhook: { enabled: false, url: null }, syslog: { enabled: false, host: null, port: 6514, caPem: null } };
  it('an enabled transport needs its target; unknown fields are refused', () => {
    expect(ConsoleSiemUpdate.safeParse(off).success).toBe(true);
    expect(ConsoleSiemUpdate.safeParse({ ...off, webhook: { enabled: true, url: null } }).success).toBe(false);
    expect(ConsoleSiemUpdate.safeParse({ ...off, syslog: { ...off.syslog, enabled: true } }).success).toBe(false);
    expect(ConsoleSiemUpdate.safeParse({ ...off, syslog: { ...off.syslog, port: 0 } }).success).toBe(false);
    expect(ConsoleSiemUpdate.safeParse({ ...off, tenantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' }).success).toBe(false);
    expect(ConsoleSiemUpdate.safeParse({ ...off, webhook: { enabled: true, url: 'https://siem.example.com/h', secret: 'x' } }).success).toBe(false);
  });
});

describe('SiemEvent', () => {
  const base = {
    id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    type: 'dlp',
    ts: '2026-11-30T10:00:00.000Z',
    receivedAt: '2026-11-30T10:00:01.000Z',
    deviceId: '1b4e28ba-2fa1-41d2-883f-0016d3cca427',
    userEmail: null,
  };
  it('carries only the contract fields', () => {
    expect(SiemEvent.safeParse(base).success).toBe(true);
    expect(SiemEvent.safeParse({ ...base, type: 'siem_test' }).success).toBe(true);
    expect(SiemEvent.safeParse({ ...base, extensions: [] }).success).toBe(false);
    expect(SiemEvent.safeParse({ ...base, text: 'x' }).success).toBe(false);
  });
});
