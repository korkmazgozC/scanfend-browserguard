// IBAN-change fraud (BEC) signals for web mail (ADR-0009). Pure functions shared by the content
// script (text signals, sender extraction) and the service worker (domain memory). Nothing here
// touches the network or storage.

/** Web mail hosts where the guard runs (exact host match). */
export const WEBMAIL_HOSTS: readonly string[] = [
  'mail.google.com',
  'outlook.office.com',
  'outlook.office365.com',
  'outlook.live.com',
  'mail.yandex.com.tr',
  'mail.yandex.com',
  'mail.yahoo.com',
];

export function isWebmailHost(host: string): boolean {
  return WEBMAIL_HOSTS.includes(host.toLowerCase());
}

const FREEMAIL = new Set([
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'hotmail.com.tr',
  'outlook.com',
  'outlook.com.tr',
  'live.com',
  'msn.com',
  'yahoo.com',
  'yahoo.com.tr',
  'yandex.com',
  'yandex.com.tr',
  'yandex.ru',
  'icloud.com',
  'me.com',
  'aol.com',
  'mail.ru',
  'proton.me',
  'protonmail.com',
  'gmx.com',
]);

export function isFreemail(domain: string): boolean {
  return FREEMAIL.has(domain.toLowerCase());
}


/**
 * "Our bank account / IBAN has changed", "please use our new IBAN" (TR + EN). Affirmative forms
 * only: "güncel hesap ekstreniz", "hesap numaramız değişmemiştir" and "account information was
 * updated" (a service notice) are everyday mail, not a change of payee.
 */
const CHANGE = [
  /(?:iban|hesap (?:numara|bilgi)\p{L}*|banka (?:hesab|hesap|bilgi)\p{L}*)[^.\n]{0,40}?(?:değişti(?!rme)|degisti(?!rme)|değişmiş|degismis|güncellendi|güncellenmiş|guncellendi|guncellenmis|yenilendi|yenilenmiş|yenilenmis)/iu,
  /(?:yeni|değişen|degisen) (?:iban|hesap numara|hesap bilgi|banka hesab|hesab[ıi]m[ıi]z)/iu,
  /(?:güncel|guncel) (?:iban|banka hesap numara|banka hesap bilgi)/iu,
  /(?:bank|banking|iban|remittance|our account|our payment) (?:account )?(?:details|information|info|number)[^.\n]{0,40}?(?:has changed|have changed|changed|has been updated|have been updated)/iu,
  /(?<![a-z])new (?:bank|iban|banking|account details|account number)/iu,
  // "From now on pay into this account": the same announcement without the word "changed".
  /ödeme\p{L}*[^.\n]{0,40}?(?:bundan sonra|bundan böyle|artık|bu tarihten itibaren)[^.\n]{0,60}?(?:hesab|iban)/iu,
  /(?:bundan sonra|bundan böyle|artık|bu tarihten itibaren)[^.\n]{0,40}?ödeme\p{L}*[^.\n]{0,60}?(?:hesab|iban)/iu,
  /eski (?:iban|hesab\p{L}*|hesap numara\p{L}*)[^.\n]{0,40}?(?:kullanmay|geçersiz|gecersiz|kapat|kapan|iptal)/iu,
  /(?:from now on|going forward|effective immediately|with immediate effect|henceforth)[^.\n]{0,80}?(?:payments?|remit|transfer|invoice)[^.\n]{0,80}?(?:account|iban|bank)/iu,
  /(?:payments?|remittances?|transfers?)[^.\n]{0,40}?(?:from now on|going forward|henceforth)[^.\n]{0,80}?(?:account|iban|bank)/iu,
  /(?:old|previous|former) (?:bank )?(?:account|iban)[^.\n]{0,40}?(?:no longer|closed|not be used|do not use|is invalid|been frozen|under audit)/iu,
];
// Whole words, Unicode-aware: JS \b treats Turkish letters as non-word characters.
const URGENT = /(?<!\p{L})(?:acil|ivedi|bugün|bugun|hemen|en geç|en gec|urgent|urgently|immediately|today|asap)(?!\p{L})/iu;

export interface TextSignals {
  change: boolean;
  urgent: boolean;
}

export function textSignals(text: string): TextSignals {
  // The patterns are written with single spaces; line breaks stay, they end a sentence.
  const flat = text.replace(/[^\S\n]+/g, ' ');
  return { change: CHANGE.some((re) => re.test(flat)), urgent: URGENT.test(text) };
}

export interface BecSignals extends TextSignals {
  /** Sender uses a free mail provider. */
  freemail: boolean;
  /** Sender domain not in the device's memory. */
  unknown: boolean;
  /** Sender domain resembles, but is not, a remembered domain. */
  lookalike: boolean;
  /** Sender domain is new and has the exact name of a remembered domain under another suffix. */
  sibling?: boolean;
}

export const BEC_THRESHOLD = 3;

/**
 * IBAN required by the caller. Change language or a lookalike sender alone reach the threshold;
 * so does a new sender that carries a remembered name under another suffix (it is also unknown).
 */
export function becScore(s: BecSignals): number {
  return (s.change ? 3 : 0) + (s.lookalike ? 3 : 0) + (s.sibling ? 2 : 0) + (s.freemail ? 1 : 0) + (s.unknown ? 1 : 0) + (s.urgent ? 1 : 0);
}

export type BecReason = 'lookalike' | 'change' | 'sibling' | 'generic';

/** Which explanation the card shows (most specific first). */
export function becReason(s: BecSignals): BecReason {
  if (s.lookalike) return 'lookalike';
  if (s.change) return 'change';
  if (s.sibling) return 'sibling';
  return 'generic';
}

const EMAIL = /[A-Za-z0-9._%+-]{1,64}@([A-Za-z0-9.-]{3,253})/g;
const DOMAIN_END = /\.[a-z]{2,24}$/;

/** Lowercase domains of the e-mail addresses in a string, in order. */
export function emailDomains(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(EMAIL)) {
    const d = (m[1] ?? '').toLowerCase().replace(/\.+$/, '');
    if (DOMAIN_END.test(d) && !d.startsWith('.') && !d.includes('..')) out.push(d);
  }
  return out;
}

/** Folds single characters attackers swap for look-alikes (`0`/`o`, `1`/`l`/`i`, hyphens). */
function foldChars(name: string): string {
  return name
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/0/g, 'o')
    .replace(/[1i]/g, 'l')
    .replace(/3/g, 'e')
    .replace(/5/g, 's')
    .replace(/-/g, '');
}

/** Folds look-alike characters and pairs, so `rn`/`m` and `0`/`o` compare equal. */
export function skeleton(name: string): string {
  return foldChars(name.toLowerCase().replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd'));
}

/** Names shorter than this are too short for edit-distance look-alike checks. */
export const MIN_LOOKALIKE_NAME = 5;

// Words impersonators bolt onto a real name: tedarikci-tr, garanti-odeme, secure-akbank.
const AFFIX = '(?:tr|turkiye|turkey|online|secure|guvenli|destek|support|odeme|payment|finans|finance|muhasebe|fatura|invoice)';
const AFFIX_RE = new RegExp(`^(?:${AFFIX}-?)+|(?:-?${AFFIX})+$`, 'g');

/** The name without impersonation affixes; the name itself when nothing (or everything) is stripped. */
export function stripAffixes(name: string): string {
  const s = name.toLowerCase().replace(AFFIX_RE, '');
  return s.length >= MIN_LOOKALIKE_NAME ? s : name.toLowerCase();
}

/**
 * The skeleton plus every single-character deletion of it (SymSpell). Two names within one
 * insertion, deletion, substitution or adjacent swap share at least one entry, so look-alikes are
 * found by comparing hashes of these sets without storing any domain in clear text. Built from
 * both the full skeleton and the single-character fold, because folding `rn` → `m` would hide a
 * plain edit next to a real "rn" (garanti / garnti).
 */
export function deletionNeighborhood(name: string): string[] {
  const out = new Set<string>();
  const bases = [name, stripAffixes(name)].flatMap((n) => [skeleton(n), foldChars(n)]);
  for (const s of new Set(bases)) {
    if (s.length < MIN_LOOKALIKE_NAME) continue;
    out.add(s);
    for (let i = 0; i < s.length; i++) out.add(s.slice(0, i) + s.slice(i + 1));
  }
  return [...out];
}
