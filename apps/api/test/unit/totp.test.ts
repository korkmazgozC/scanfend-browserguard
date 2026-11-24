// TOTP (RFC 6238) and recovery codes for console 2FA (docs/adr/0007-konsol-totp-2fa.md).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  RECOVERY_CODE_COUNT,
  base32Decode,
  base32Encode,
  hashRecoveryCode,
  newRecoveryCodes,
  newTotpSecret,
  otpauthUri,
  sealTotpSecret,
  openTotpSecret,
  deriveTotpKey,
  stepOf,
  totpAt,
  verifyTotp,
} from '../../src/auth/totp.js';

// RFC 6238 Appendix B (SHA-1 seed), truncated to 6 digits.
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');
const RFC_VECTORS: Array<[number, string]> = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
];

describe('totp', () => {
  it('matches the RFC 6238 SHA-1 test vectors', () => {
    for (const [sec, code] of RFC_VECTORS) expect(totpAt(RFC_SECRET, stepOf(sec * 1000)), String(sec)).toBe(code);
  });

  it('base32 round-trips and decodes the RFC 4648 alphabet case-insensitively, ignoring spaces', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw 6ytb oi')?.toString()).toBe('foobar');
    expect(base32Decode('MZXW1')).toBeNull();
    fc.assert(fc.property(fc.uint8Array({ minLength: 0, maxLength: 64 }), (b) => base32Decode(base32Encode(Buffer.from(b)))?.equals(Buffer.from(b)) === true));
  });

  it('accepts the current step and one step of drift, never older than the last used step', () => {
    const secret = newTotpSecret();
    expect(secret).toHaveLength(20);
    const now = 1_795_536_000_000;
    const step = stepOf(now);
    expect(verifyTotp(secret, totpAt(secret, step), now, 0)).toEqual({ ok: true, step });
    expect(verifyTotp(secret, totpAt(secret, step - 1), now, 0)).toEqual({ ok: true, step: step - 1 });
    expect(verifyTotp(secret, totpAt(secret, step + 1), now, 0)).toEqual({ ok: true, step: step + 1 });
    expect(verifyTotp(secret, totpAt(secret, step - 2), now, 0).ok).toBe(false);
    // Replay: the same code (or an older step) after it was used.
    expect(verifyTotp(secret, totpAt(secret, step), now, step).ok).toBe(false);
    expect(verifyTotp(secret, totpAt(secret, step - 1), now, step - 1).ok).toBe(false);
    for (const bad of ['', '12345', '1234567', 'abcdef', ' 123456']) expect(verifyTotp(secret, bad, now, 0).ok, bad).toBe(false);
  });

  it('builds an otpauth URI without leaking anything but issuer, account and secret', () => {
    const uri = new URL(otpauthUri({ account: 'owner@gmail.example', secret: Buffer.from('foobar') }));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe('/Scanfend Browser Guard:owner@gmail.example');
    expect(Object.fromEntries(uri.searchParams)).toEqual({ secret: 'MZXW6YTBOI', issuer: 'Scanfend Browser Guard', algorithm: 'SHA1', digits: '6', period: '30' });
  });

  it('seals the secret bound to the admin id', () => {
    const key = deriveTotpKey(Buffer.alloc(32, 7));
    const secret = newTotpSecret();
    const sealed = sealTotpSecret(key, 'admin-a', secret);
    expect(openTotpSecret(key, 'admin-a', sealed)?.equals(secret)).toBe(true);
    expect(openTotpSecret(key, 'admin-b', sealed)).toBeNull();
    expect(openTotpSecret(deriveTotpKey(Buffer.alloc(32, 8)), 'admin-a', sealed)).toBeNull();
  });

  it('recovery codes are unique, readable and hashed after normalisation', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    for (const c of codes) expect(c).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    const first = codes[0] ?? '';
    expect(hashRecoveryCode(first.toUpperCase().replace('-', ' '))?.equals(hashRecoveryCode(first) ?? Buffer.alloc(0))).toBe(true);
    expect(hashRecoveryCode('short')).toBeNull();
    expect(hashRecoveryCode('x'.repeat(200))).toBeNull();
  });
});
