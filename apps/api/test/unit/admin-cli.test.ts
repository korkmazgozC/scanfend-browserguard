// Operator CLI (dist/admin.js): argument parsing and output. SQL is covered by the integration test.
import { describe, expect, it } from 'vitest';
import { GOOGLE_ISSUER, USAGE, parseCommand } from '../../src/cli/admin.js';

describe('admin CLI parseCommand', () => {
  const T = '7d3f2f43-5b52-4b38-9a4f-6a4e3d4b2c10';

  it('parses every command', () => {
    expect(parseCommand(['tenant:create', 'Örnek A.Ş.'])).toEqual({ ok: true, cmd: { kind: 'tenant:create', name: 'Örnek A.Ş.' } });
    expect(parseCommand(['tenant:list'])).toEqual({ ok: true, cmd: { kind: 'tenant:list' } });
    expect(parseCommand(['admin:invite', T, 'google', 'Owner@Gmail.com', 'owner'])).toEqual({
      ok: true,
      cmd: { kind: 'admin:invite', tenantId: T, issuer: GOOGLE_ISSUER, email: 'owner@gmail.com', role: 'owner' },
    });
    const entra = `https://login.microsoftonline.com/${T}/v2.0`;
    expect(parseCommand(['admin:invite', T, entra, 'it@corp.example', 'viewer'])).toMatchObject({ ok: true, cmd: { issuer: entra, role: 'viewer' } });
    expect(parseCommand(['admin:list', T])).toEqual({ ok: true, cmd: { kind: 'admin:list', tenantId: T } });
    expect(parseCommand(['token:create', T])).toEqual({ ok: true, cmd: { kind: 'token:create', tenantId: T, days: 90 } });
    expect(parseCommand(['token:create', T, '30'])).toEqual({ ok: true, cmd: { kind: 'token:create', tenantId: T, days: 30 } });
    expect(parseCommand(['token:revoke', T])).toEqual({ ok: true, cmd: { kind: 'token:revoke', tokenId: T } });
  });

  it('rejects bad input with the usage text', () => {
    for (const argv of [
      [],
      ['nope'],
      ['tenant:create'],
      ['tenant:create', ''],
      ['tenant:create', 'x'.repeat(201)],
      ['admin:invite', 'not-a-uuid', 'google', 'a@b.co', 'owner'],
      ['admin:invite', T, 'http://insecure.example', 'a@b.co', 'owner'],
      ['admin:invite', T, 'https://login.microsoftonline.com/common/v2.0', 'a@b.co', 'owner'],
      ['admin:invite', T, 'google', 'not-an-email', 'owner'],
      ['admin:invite', T, 'google', 'a@b.co', 'root'],
      ['token:create', T, '0'],
      ['token:create', T, '366'],
      ['token:create', T, '1.5'],
      ['tenant:list', 'extra'],
    ]) {
      const r = parseCommand(argv);
      expect(r.ok, argv.join(' ')).toBe(false);
    }
    expect(USAGE).toContain('admin:invite');
  });
});
