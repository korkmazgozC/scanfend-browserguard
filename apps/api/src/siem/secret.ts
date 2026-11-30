// Webhook HMAC secret at rest (ADR-0021): AES-256-GCM with a key derived from SBG_SECRET_KEY for
// this purpose only (HKDF, like the TOTP key), the tenant id bound as AAD.
import { hkdfSync, randomBytes } from 'node:crypto';
import { openSecret, sealSecret } from '../lib/secret-box.js';

const KEY_INFO = 'sbg/siem/webhook-secret';

export function deriveSiemKey(secretKey: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', secretKey, Buffer.alloc(0), KEY_INFO, 32));
}

/** 256-bit random secret, base64url (43 characters). */
export function newWebhookSecret(): string {
  return randomBytes(32).toString('base64url');
}

const aad = (tenantId: string): string => `siem:${tenantId}`;

export function sealWebhookSecret(key: Buffer, tenantId: string, secret: string): Buffer {
  return sealSecret(key, aad(tenantId), secret);
}

export function openWebhookSecret(key: Buffer, tenantId: string, sealed: Buffer): string | null {
  return openSecret(key, aad(tenantId), sealed);
}
