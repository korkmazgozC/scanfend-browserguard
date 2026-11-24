// AES-256-GCM envelope for device secrets at rest (docs/adr/0004-device-secret-storage.md).
// Layout: version(1) || iv(12) || tag(16) || ciphertext. The device id is bound as AAD so a
// ciphertext copied onto another device row does not decrypt.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 1;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = 1 + IV_LEN + TAG_LEN;

export function sealSecret(key: Buffer, deviceId: string, plaintext: string): Buffer {
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LEN });
  cipher.setAAD(Buffer.from(deviceId, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), ct]);
}

/** Returns null when the envelope is malformed or fails authentication. */
export function openSecret(key: Buffer, deviceId: string, sealed: Buffer): string | null {
  if (sealed.length <= HEADER_LEN || sealed[0] !== VERSION) return null;
  try {
    const iv = sealed.subarray(1, 1 + IV_LEN);
    const tag = sealed.subarray(1 + IV_LEN, HEADER_LEN);
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_LEN });
    decipher.setAAD(Buffer.from(deviceId, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(sealed.subarray(HEADER_LEN)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
