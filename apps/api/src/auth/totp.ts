// Console TOTP second factor (RFC 6238: HMAC-SHA1, 6 digits, 30 s) and recovery codes.
// See docs/adr/0007-konsol-totp-2fa.md. Codes and secrets are never logged.
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { openSecret, sealSecret } from '../lib/secret-box.js';

export const TOTP_ISSUER = 'Scanfend Browser Guard';
export const TOTP_PERIOD_SEC = 30;
export const TOTP_DIGITS = 6;
/** Accepted clock drift in steps on either side. */
export const TOTP_DRIFT = 1;
export const RECOVERY_CODE_COUNT = 10;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const KEY_INFO = 'sbg/console/totp';
const CODE = /^\d{6}$/;

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET.charAt((value >>> (bits - 5)) & 31);
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET.charAt((value << (5 - bits)) & 31);
  return out;
}

/** Decodes unpadded RFC 4648 base32 (case-insensitive, spaces ignored); null on invalid input. */
export function base32Decode(text: string): Buffer | null {
  const clean = text.replace(/ /g, '').toUpperCase();
  if (clean.length > 1024) return null;
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    value = ((value << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function newTotpSecret(): Buffer {
  return randomBytes(20);
}

export function stepOf(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SEC);
}

export function totpAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const bin = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

export type TotpResult = { ok: true; step: number } | { ok: false };

/** Checks `code` against now ± drift; steps at or before `lastStep` are rejected (replay). */
export function verifyTotp(secret: Buffer, code: string, nowMs: number, lastStep: number): TotpResult {
  if (!CODE.test(code)) return { ok: false };
  const current = stepOf(nowMs);
  const given = Buffer.from(code, 'ascii');
  let match: number | null = null;
  // Compare every candidate in constant time; do not stop at the first match.
  for (let s = current - TOTP_DRIFT; s <= current + TOTP_DRIFT; s++) {
    if (timingSafeEqual(Buffer.from(totpAt(secret, s), 'ascii'), given) && s > lastStep && match === null) match = s;
  }
  return match === null ? { ok: false } : { ok: true, step: match };
}

export function otpauthUri(p: { account: string; secret: Buffer }): string {
  const label = encodeURIComponent(`${TOTP_ISSUER}:${p.account}`);
  const q = new URLSearchParams({
    secret: base32Encode(p.secret),
    issuer: TOTP_ISSUER,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SEC),
  });
  return `otpauth://totp/${label}?${q.toString()}`;
}

/** Separate key for TOTP secrets, derived from the server key. */
export function deriveTotpKey(secretKey: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', secretKey, Buffer.alloc(0), KEY_INFO, 32));
}

export function sealTotpSecret(key: Buffer, adminId: string, secret: Buffer): Buffer {
  return sealSecret(key, `${KEY_INFO}/${adminId}`, secret.toString('base64'));
}

export function openTotpSecret(key: Buffer, adminId: string, sealed: Buffer): Buffer | null {
  const plain = openSecret(key, `${KEY_INFO}/${adminId}`, sealed);
  return plain === null ? null : Buffer.from(plain, 'base64');
}

/** 10 single-use codes like "k3m7q-x2v9a" (50 bits each). Shown once; only hashes are stored. */
export function newRecoveryCodes(): string[] {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODE_COUNT) {
    const s = base32Encode(randomBytes(7)).slice(0, 10).toLowerCase();
    codes.add(`${s.slice(0, 5)}-${s.slice(5)}`);
  }
  return [...codes];
}

/** Normalises (case, dashes, spaces) and hashes a recovery code; null if it cannot be one. */
export function hashRecoveryCode(input: string): Buffer | null {
  if (input.length > 64) return null;
  const norm = input.toLowerCase().replace(/[\s-]/g, '');
  if (!/^[a-z2-7]{10}$/.test(norm)) return null;
  return createHash('sha256').update(norm, 'utf8').digest();
}
