// Enrollment tokens (docs/ARCHITECTURE.md, ADR-0024): 32 random bytes, base64url, shown once.
// Only the SHA-256 is stored; tokens are high-entropy, so a fast hash is enough (no password KDF).
import { createHash, randomBytes } from 'node:crypto';

export function hashEnrollmentToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

/** A new token and the hash to store. Used by the operator CLI and the console alike. */
export function newEnrollmentToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashEnrollmentToken(token) };
}
