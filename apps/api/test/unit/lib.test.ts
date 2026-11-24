import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decodeSecretKey, loadConfig } from '../../src/config.js';
import { canonicalJson, computeEtag, ifNoneMatchHits } from '../../src/lib/etag.js';
import { RateLimiter } from '../../src/lib/rate-limit.js';
import { openSecret, sealSecret } from '../../src/lib/secret-box.js';

describe('secret-box (AES-256-GCM)', () => {
  it('round-trips and binds the device id as AAD', () => {
    const key = randomBytes(32);
    const id = randomUUID();
    const sealed = sealSecret(key, id, 'device-secret-value');
    expect(openSecret(key, id, sealed)).toBe('device-secret-value');
    expect(openSecret(key, randomUUID(), sealed)).toBeNull();
    expect(openSecret(randomBytes(32), id, sealed)).toBeNull();
  });

  it('rejects tampered or malformed envelopes', () => {
    const key = randomBytes(32);
    const id = randomUUID();
    const sealed = sealSecret(key, id, 'x');
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    expect(openSecret(key, id, tampered)).toBeNull();
    expect(openSecret(key, id, Buffer.alloc(10))).toBeNull();
    const badVersion = Buffer.from(sealed);
    badVersion[0] = 9;
    expect(openSecret(key, id, badVersion)).toBeNull();
  });
});

describe('etag helpers', () => {
  it('canonical JSON is key-order independent', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: 3 } })).toBe('{"a":{"c":3,"d":[2,{"x":2,"y":1}]},"b":1}');
    expect(computeEtag(canonicalJson({ a: 1, b: 2 }))).toBe(computeEtag(canonicalJson({ b: 2, a: 1 })));
  });

  it('matches quoted, weak, lists and wildcard', () => {
    expect(ifNoneMatchHits('"abc"', 'abc')).toBe(true);
    expect(ifNoneMatchHits('W/"abc"', 'abc')).toBe(true);
    expect(ifNoneMatchHits('"x", "abc"', 'abc')).toBe(true);
    expect(ifNoneMatchHits('*', 'abc')).toBe(true);
    expect(ifNoneMatchHits(['"x"', '"abc"'], 'abc')).toBe(true);
    expect(ifNoneMatchHits('"x"', 'abc')).toBe(false);
    expect(ifNoneMatchHits(undefined, 'abc')).toBe(false);
  });
});

describe('RateLimiter', () => {
  it('allows `limit` hits per window and resets afterwards', () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, 10, () => t);
    expect(rl.hit('a').allowed).toBe(true);
    expect(rl.hit('a').allowed).toBe(true);
    const third = rl.hit('a');
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSec).toBe(1);
    expect(rl.hit('b').allowed).toBe(true);
    t = 1000;
    expect(rl.hit('a').allowed).toBe(true);
  });

  it('bounds memory by evicting the oldest key', () => {
    const rl = new RateLimiter(1, 60_000, 2, () => 0);
    rl.hit('a');
    rl.hit('b');
    rl.hit('c');
    // 'a' was evicted, so it starts a fresh window.
    expect(rl.hit('a').allowed).toBe(true);
  });
});

describe('config', () => {
  it('requires a 32-byte key and never echoes values in errors', () => {
    expect(() => decodeSecretKey(randomBytes(16).toString('base64'))).toThrow();
    const key = randomBytes(32).toString('base64');
    expect(loadConfig({ DATABASE_URL: 'postgres://u@h/d', SBG_SECRET_KEY: key }).secretKey).toHaveLength(32);
    try {
      loadConfig({ DATABASE_URL: 'postgres://user:sentinel-value@h/d' });
      expect.unreachable();
    } catch (err) {
      expect(String(err)).toContain('SBG_SECRET_KEY');
      expect(String(err)).not.toContain('sentinel-value');
    }
  });
});
