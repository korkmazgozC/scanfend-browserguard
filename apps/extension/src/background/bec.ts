// Device-local memory of sender domains seen in web mail (ADR-0009). Only truncated
// HMAC-SHA256 digests are stored, keyed by a random per-device key; no domain is kept in clear
// text and nothing here ever reaches transport.ts.
import { getDomain, getDomainWithoutSuffix } from 'tldts';
import { MIN_LOOKALIKE_NAME, deletionNeighborhood, isFreemail } from '../shared/bec.js';
import { getItem, setItem, type StorageValue } from '../shared/storage.js';

export const MAX_KNOWN_DOMAINS = 1000;
const enc = new TextEncoder();

function toB64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

let lock: Promise<unknown> = Promise.resolve();
/** One at a time: a mail list sends many checks at once, and two would each create a key or lose a write. */
function serial<T>(run: () => Promise<T>): Promise<T> {
  const next = lock.then(run, run);
  lock = next.catch(() => undefined);
  return next;
}

async function hmacKey(): Promise<CryptoKey> {
  const raw = await serial(async () => {
    const stored = await getItem('becKey');
    if (stored) return stored;
    const fresh = toB64(crypto.getRandomValues(new Uint8Array(32)));
    await setItem('becKey', fresh);
    return fresh;
  });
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

type Fingerprint = { e: string; n: string[]; m: string };

/** `e`: the domain; `m`: its name exactly as written; `n`: the name's look-alike neighbourhood. */
async function fingerprint(key: CryptoKey, p: Parsed): Promise<Fingerprint> {
  const e = await digest(key, `d:${p.domain}`);
  const m = await digest(key, `m:${p.name}`);
  const n = p.name.length >= MIN_LOOKALIKE_NAME ? await Promise.all(deletionNeighborhood(p.name).map((v) => digest(key, `n:${v}`))) : [];
  return { e, n, m };
}

export interface SenderVerdict {
  known: boolean;
  lookalike: boolean;
  /** New to this device, with the exact name of a remembered domain under another suffix. */
  sibling?: true;
}

function verdict(known: Known, fp: Fingerprint): SenderVerdict {
  if (known.some((k) => k.e === fp.e)) return { known: true, lookalike: false };
  // The same name, letter for letter, under another suffix (firma.com / firma.com.tr) is the same
  // company far more often than a forgery: new to this device, not a look-alike, and learned like
  // any other. It is also how a payee is forged, so the first mail from it that carries an IBAN
  // gets a card. Entries remembered before this digest existed keep the old behaviour.
  if (known.some((k) => k.m === fp.m)) return { known: false, lookalike: false, sibling: true };
  const neighbors = new Set(known.flatMap((k) => k.n));
  return { known: false, lookalike: fp.n.some((x) => neighbors.has(x)) };
}

/** Is the sender domain remembered, or a look-alike of a remembered one? */
export async function checkSenderDomain(raw: string): Promise<SenderVerdict> {
  const p = parse(raw);
  if (!p) return { known: false, lookalike: false };
  const known = (await getItem('becKnown')) ?? [];
  const v = verdict(known, await fingerprint(await hmacKey(), p));
  // Free mail providers have near-twin names of their own (hotmail / hotmai1 is a forgery, but
  // gmx / gmail is not); the sender's own address there is covered by the free-mail signal.
  return isFreemail(p.domain) ? { known: v.known, lookalike: false } : v;
}

/** Remembers new sender domains; a look-alike of a remembered domain is never learned. */
export async function learnSenderDomains(raws: readonly string[]): Promise<void> {
  const key = await hmacKey();
  await serial(async () => {
    const known = (await getItem('becKnown')) ?? [];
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
  });
}
