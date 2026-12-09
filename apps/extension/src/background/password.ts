// Password reuse detection (PRD F4, ADR-0003). The password exists only in memory for the
// duration of the hash; only PBKDF2 outputs are stored, and never leave the device.
import { getItem, setItem } from '../shared/storage.js';

export const PBKDF2_ITERATIONS = 600_000;
const MAX_HASHES = 5;

const enc = new TextEncoder();

function toB64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function fromB64(s: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

let saltLock: Promise<unknown> = Promise.resolve();
/**
 * Serialized: one click on a sign-in button reports the password twice (click and submit), and
 * two first-time callers would otherwise each create a salt and store hashes that never match.
 */
function deviceSalt(): Promise<Uint8Array<ArrayBuffer>> {
  const run = async () => {
    const stored = await getItem('pwSalt');
    if (stored) return fromB64(stored);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    await setItem('pwSalt', toB64(salt));
    return salt;
  };
  const next = saltLock.then(run, run);
  saltLock = next.catch(() => undefined);
  return next;
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: await deviceSalt(), iterations },
    key,
    256,
  );
  return toB64(new Uint8Array(bits));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Called when a password is submitted on a corporate IdP sign-in page. */
export async function capturePassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<void> {
  const h = await hashPassword(password, iterations);
  const old = (await getItem('pwHashes')) ?? [];
  await setItem('pwHashes', [h, ...old.filter((x) => x !== h)].slice(0, MAX_HASHES));
}

/** True when the password matches a captured corporate password hash. */
export async function isReusedPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<boolean> {
  const hashes = (await getItem('pwHashes')) ?? [];
  if (hashes.length === 0) return false; // nothing captured yet: skip the expensive hash
  const h = await hashPassword(password, iterations);
  let match = false;
  for (const x of hashes) match = constantTimeEqual(x, h) || match;
  return match;
}

/**
 * Checks one tab may ask for per minute. A page could otherwise drive the check with values of
 * its own and read the verdict (code review: reuse oracle); each check also costs a full PBKDF2
 * run. Typing a password needs only a few checks (the content script debounces and caches).
 */
export const PW_CHECKS_PER_MINUTE = 20;

export type BudgetVerdict = 'ok' | 'first_denial' | 'denied';

/** Sliding-window budget per key (tab id). Kept in memory: a worker restart starts afresh. */
export function createCheckBudget(max: number, windowMs: number, now: () => number = Date.now) {
  const tabs = new Map<number, { hits: number[]; denied: boolean }>();
  return (key: number): BudgetVerdict => {
    const ts = now();
    for (const [k, v] of tabs) {
      v.hits = v.hits.filter((h) => ts - h < windowMs);
      if (v.hits.length === 0 && k !== key) tabs.delete(k);
    }
    const entry = tabs.get(key) ?? { hits: [], denied: false };
    tabs.set(key, entry);
    if (entry.hits.length < max) {
      entry.hits.push(ts);
      entry.denied = false;
      return 'ok';
    }
    if (entry.denied) return 'denied';
    entry.denied = true;
    return 'first_denial';
  };
}
