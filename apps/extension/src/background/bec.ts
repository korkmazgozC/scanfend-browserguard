// Device-local memory of sender domains seen in web mail (ADR-0009). Only truncated
// HMAC-SHA256 digests are stored, keyed by a random per-device key; no domain is kept in clear
// text and nothing here ever reaches transport.ts.
import { getDomain, getDomainWithoutSuffix } from 'tldts';
import { MIN_LOOKALIKE_NAME, deletionNeighborhood } from '../shared/bec.js';
import { getItem, setItem, type StorageValue } from '../shared/storage.js';

export const MAX_KNOWN_DOMAINS = 1000;
const enc = new TextEncoder();

function toB64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

async function hmacKey(): Promise<CryptoKey> {
  let raw = await getItem('becKey');
  if (!raw) {
    raw = toB64(crypto.getRandomValues(new Uint8Array(32)));
    await setItem('becKey', raw);
  }
  const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('raw', bytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

/** 96-bit truncated HMAC, base64 (16 chars). */
async function digest(key: CryptoKey, value: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(value));
  return toB64(new Uint8Array(mac).slice(0, 12));
}

interface Parsed {
  domain: string;
  name: string;
}

/** eTLD+1 and its name part (`tedarikci.com.tr` → `tedarikci`). */
function parse(raw: string): Parsed | undefined {
  const domain = getDomain(raw.toLowerCase(), { allowPrivateDomains: true });
  const name = domain ? getDomainWithoutSuffix(domain, { allowPrivateDomains: true }) : null;
  return domain && name ? { domain, name } : undefined;
}

type Known = StorageValue<'becKnown'>;

async function fingerprint(key: CryptoKey, p: Parsed): Promise<{ e: string; n: string[] }> {
  const e = await digest(key, `d:${p.domain}`);
  const n = p.name.length >= MIN_LOOKALIKE_NAME ? await Promise.all(deletionNeighborhood(p.name).map((v) => digest(key, `n:${v}`))) : [];
  return { e, n };
}

function verdict(known: Known, fp: { e: string; n: string[] }): { known: boolean; lookalike: boolean } {
  if (known.some((k) => k.e === fp.e)) return { known: true, lookalike: false };
  const neighbors = new Set(known.flatMap((k) => k.n));
  return { known: false, lookalike: fp.n.some((x) => neighbors.has(x)) };
}

/** Is the sender domain remembered, or a look-alike of a remembered one? */
export async function checkSenderDomain(raw: string): Promise<{ known: boolean; lookalike: boolean }> {
  const p = parse(raw);
  if (!p) return { known: false, lookalike: false };
  const known = (await getItem('becKnown')) ?? [];
  return verdict(known, await fingerprint(await hmacKey(), p));
}

/** Remembers new sender domains; a look-alike of a remembered domain is never learned. */
export async function learnSenderDomains(raws: readonly string[]): Promise<void> {
  const known = (await getItem('becKnown')) ?? [];
  const key = await hmacKey();
  let changed = false;
  for (const raw of new Set(raws)) {
    const p = parse(raw);
    if (!p) continue;
    const fp = await fingerprint(key, p);
    const v = verdict(known, fp);
    if (v.known || v.lookalike) continue;
    known.push(fp);
    changed = true;
  }
  if (changed) await setItem('becKnown', known.slice(-MAX_KNOWN_DOMAINS));
}
