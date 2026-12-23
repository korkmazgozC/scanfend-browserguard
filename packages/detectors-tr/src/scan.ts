import { findSecrets } from './secrets.js';
import { isValidCard, isValidIban, isValidTckn, isValidVkn } from './validators.js';

export type DataType = 'tckn' | 'vkn' | 'iban' | 'card' | 'email_bulk' | 'phone_bulk' | 'secret';
/** Position only — the matched value is never returned. */
export interface Match {
  type: DataType;
  start: number;
  end: number;
}
export type Counts = Partial<Record<DataType, number>>;
export interface ScanResult {
  counts: Counts;
  matches: Match[];
  truncated: boolean;
}

export const DEFAULT_MAX_CHARS = 200_000;
export const BULK_THRESHOLD = 5;
const VKN_CONTEXT_CHARS = 40;

// All patterns are linear: no nested quantifiers, and each starts with a lookbehind so that a
// long run of candidate characters is attempted from a single start position only.
const RE_TCKN = /(?<!\d)[1-9]\d{10}(?!\d)/g;
const RE_VKN = /(?<!\d)\d{10}(?!\d)/g;
const RE_IBAN = /(?<![A-Za-z0-9])TR\d{2}(?: ?\d{4}){5} ?\d{2}(?!\d)/gi;
// Plain run, or a 4-digit first group followed by separated groups (every valid grouping starts so).
const RE_CARD = /(?<![\d-])(?:\d{15,19}|\d{4}(?:[ -]\d{1,6}){2,4})(?!\d)/g;
const RE_EMAIL = /(?<![\w.%+-])[\w.%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/g;
const RE_PHONE = /(?<![\d+])(?:\+?90|0)? ?5\d{2} ?\d{3} ?\d{2} ?\d{2}(?!\d)/g;

const RE_ASSET_NAME = /@\dx\.[A-Za-z]{2,5}$|\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|map)$/i;

const VKN_CONTEXT = ['vkn', 'vergi no', 'vergi kimlik', 'v.d.', 'vergi dairesi', 'tax id'];

/** Case- and Turkish-dotted/dotless-i–insensitive normalisation for keyword matching. */
function normalize(s: string): string {
  return s.replace(/[İIı]/g, 'i').toLowerCase();
}

function hasVknContext(text: string, start: number, end: number): boolean {
  const before = normalize(text.slice(Math.max(0, start - VKN_CONTEXT_CHARS), start));
  const after = normalize(text.slice(end, end + VKN_CONTEXT_CHARS));
  return VKN_CONTEXT.some((k) => before.includes(k) || after.includes(k));
}

/** Longest prefix of a card candidate (ending on a group boundary) that is a valid card, or 0. */
function validCardPrefix(candidate: string): number {
  // Count the digits as the prefix shrinks, so that only prefixes of a card length are validated.
  let digits = 0;
  for (let i = 0; i < candidate.length; i++) if (isDigit(candidate.charAt(i))) digits++;
  for (let end = candidate.length; end >= 15; end--) {
    const onBoundary = !isDigit(candidate.charAt(end));
    if (onBoundary && CARD_LENGTHS.has(digits) && isValidCard(candidate.slice(0, end))) return end;
    if (isDigit(candidate.charAt(end - 1))) digits--;
  }
  return 0;
}

const CARD_LENGTHS: ReadonlySet<number> = new Set([15, 16, 19]);

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

export function scan(input: string, opts?: { maxChars?: number }): ScanResult {
  const maxChars = opts?.maxChars ?? DEFAULT_MAX_CHARS;
  const truncated = input.length > maxChars;
  const text = truncated ? input.slice(0, maxChars) : input;
  const matches: Match[] = [];
  const counts: Counts = {};
  // Digits inside a key or token are part of the secret, not a separate ID or card number.
  const secrets = findSecrets(text);
  const inSecret = (start: number, end: number) => secrets.some((s) => start >= s.start && end <= s.end);
  const add = (type: DataType, start: number, end: number) => {
    if (type !== 'secret' && inSecret(start, end)) return;
    matches.push({ type, start, end });
    counts[type] = (counts[type] ?? 0) + 1;
  };

  for (const m of text.matchAll(RE_TCKN)) {
    if (isValidTckn(m[0])) add('tckn', m.index, m.index + m[0].length);
  }
  for (const m of text.matchAll(RE_VKN)) {
    const end = m.index + m[0].length;
    if (isValidVkn(m[0]) && hasVknContext(text, m.index, end)) add('vkn', m.index, end);
  }
  // Digit groups in the middle of a spaced IBAN can pass the card check; they are the IBAN.
  const ibans: Match[] = [];
  for (const m of text.matchAll(RE_IBAN)) {
    if (!isValidIban(m[0].replace(/ /g, '').toUpperCase())) continue;
    add('iban', m.index, m.index + m[0].length);
    ibans.push({ type: 'iban', start: m.index, end: m.index + m[0].length });
  }
  const inIban = (start: number, end: number) => ibans.some((i) => start < i.end && end > i.start);
  // Card candidates may swallow neighbouring numbers; try shorter prefixes, then later starts.
  const cardRe = new RegExp(RE_CARD);
  for (let m = cardRe.exec(text); m !== null; m = cardRe.exec(text)) {
    const len = validCardPrefix(m[0]);
    if (len > 0 && !inIban(m.index, m.index + len)) add('card', m.index, m.index + len);
    cardRe.lastIndex = m.index + Math.max(len, 1);
  }

  for (const s of secrets) add('secret', s.start, s.end);

  // "logo@2x.png" is an image file name, not an address.
  const address = (v: string) => (/\.[A-Za-z]{2,}$/.test(v) && !RE_ASSET_NAME.test(v) ? v.toLowerCase() : null);
  bulk(text, RE_EMAIL, 'email_bulk', address, matches, counts, inSecret);
  bulk(text, RE_PHONE, 'phone_bulk', (v) => v.replace(/\D/g, '').slice(-10), matches, counts, inSecret);

  matches.sort((a, b) => a.start - b.start);
  return { counts, matches, truncated };
}

/** Bulk types are reported as a single count (1) once ≥ threshold distinct values are seen. */
function bulk(
  text: string,
  re: RegExp,
  type: DataType,
  key: (value: string) => string | null,
  matches: Match[],
  counts: Counts,
  skip: (start: number, end: number) => boolean,
): void {
  const found: Match[] = [];
  const distinct = new Set<string>();
  for (const m of text.matchAll(re)) {
    const k = key(m[0]);
    if (k === null || skip(m.index, m.index + m[0].length)) continue;
    distinct.add(k);
    found.push({ type, start: m.index, end: m.index + m[0].length });
  }
  if (distinct.size >= BULK_THRESHOLD) {
    counts[type] = 1;
    matches.push(...found);
  }
}

/** Replaces every matched character with '*', preserving length. */
export function mask(text: string, matches: readonly Match[]): string {
  if (matches.length === 0) return text;
  const chars = text.split('');
  for (const m of matches) {
    for (let i = m.start; i < m.end; i++) chars[i] = '*';
  }
  return chars.join('');
}
