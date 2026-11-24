// Turkish brand impersonation (ADR-0010): public services, banks, cargo firms and e-commerce
// sites whose look-alike pages ask for a password, T.C. kimlik no, card or SMS code. The catalog
// ships with the extension (no network). Pure functions: the content script collects the signals.

export type TrBrandCategory = 'gov' | 'bank' | 'cargo' | 'ecommerce';

export interface TrBrand {
  id: string;
  /** Shown on the warning card. */
  name: string;
  category: TrBrandCategory;
  /** Official registrable domains; subdomains are official too. */
  domains: readonly string[];
  /** Brand mention in folded (lowercase, dotless-i) title / text. */
  pattern: RegExp;
  /** Brand names inside a host: 6+ letters match anywhere, shorter ones only as a whole label part. */
  hostTokens: readonly string[];
}

const b = (
  id: string,
  name: string,
  category: TrBrandCategory,
  domains: string[],
  pattern: RegExp,
  hostTokens: string[],
): TrBrand => ({ id, name, category, domains, pattern, hostTokens });

export const TR_BRANDS: readonly TrBrand[] = [
  // Public services (every *.gov.tr host is trusted as well)
  b('edevlet', 'e-Devlet', 'gov', ['turkiye.gov.tr'], /e-?devlet|turkiye\.gov\.tr/, ['edevlet', 'turkiyegov']),
  b('gib', 'Gelir İdaresi (GİB)', 'gov', ['gib.gov.tr'], /gelir idaresi|hazir ?beyan|interaktif vergi dairesi|\bgib\b/, ['gib', 'hazirbeyan', 'gelirida']),
  b('sgk', 'SGK', 'gov', ['sgk.gov.tr'], /sosyal guvenlik kurumu|\bsgk\b|e-?bildirge/, ['sgk']),
  b('hgs', 'HGS', 'gov', ['kgm.gov.tr'], /\bhgs\b|hizli gecis/, ['hgs']),
  b('mhrs', 'MHRS', 'gov', ['mhrs.gov.tr'], /\bmhrs\b|merkezi hekim randevu/, ['mhrs']),
  b('enabiz', 'e-Nabız', 'gov', ['enabiz.gov.tr'], /e-?nabiz/, ['enabiz']),
  // Banks and payment
  b('ziraat', 'Ziraat Bankası', 'bank', ['ziraatbank.com.tr'], /ziraat/, ['ziraat']),
  b('isbank', 'İş Bankası', 'bank', ['isbank.com.tr'], /is ?bankasi|isbank|\biscep\b|maximum ?kart/, ['isbank', 'isbankasi', 'iscep']),
  b('garanti', 'Garanti BBVA', 'bank', ['garantibbva.com.tr'], /garanti ?bbva|bonus ?kart/, ['garanti']),
  b('akbank', 'Akbank', 'bank', ['akbank.com'], /akbank|\baxess\b/, ['akbank']),
  b('yapikredi', 'Yapı Kredi', 'bank', ['yapikredi.com.tr'], /yapi ?kredi|world ?kart/, ['yapikredi']),
  b('halkbank', 'Halkbank', 'bank', ['halkbank.com.tr'], /halk ?bank|\bparaf\b/, ['halkbank']),
  b('vakifbank', 'VakıfBank', 'bank', ['vakifbank.com.tr'], /vakif ?bank/, ['vakifbank']),
  b('qnb', 'QNB', 'bank', ['qnb.com.tr'], /\bqnb\b|finansbank|cardfinans/, ['qnb', 'finansbank']),
  b('denizbank', 'DenizBank', 'bank', ['denizbank.com'], /deniz ?bank/, ['denizbank']),
  b('ing', 'ING', 'bank', ['ing.com.tr'], /\bing ?bank|\bing turkiye/, ['ingbank']),
  b('enpara', 'Enpara', 'bank', ['enpara.com'], /enpara/, ['enpara']),
  b('teb', 'TEB', 'bank', ['teb.com.tr'], /turk ekonomi bankasi|\bteb\b/, ['teb']),
  b('kuveytturk', 'Kuveyt Türk', 'bank', ['kuveytturk.com.tr'], /kuveyt ?turk/, ['kuveytturk']),
  b('papara', 'Papara', 'bank', ['papara.com'], /papara/, ['papara']),
  // Cargo
  b('ptt', 'PTT', 'cargo', ['ptt.gov.tr', 'pttavm.com'], /\bptt\b/, ['ptt']),
  b('yurtici', 'Yurtiçi Kargo', 'cargo', ['yurticikargo.com'], /yurtici ?kargo/, ['yurtici']),
  b('aras', 'Aras Kargo', 'cargo', ['araskargo.com.tr'], /aras ?kargo/, ['aras', 'araskargo']),
  b('mng', 'MNG Kargo', 'cargo', ['mngkargo.com.tr'], /mng ?kargo/, ['mng', 'mngkargo']),
  b('surat', 'Sürat Kargo', 'cargo', ['suratkargo.com.tr'], /surat ?kargo/, ['suratkargo']),
  b('hepsijet', 'HepsiJET', 'cargo', ['hepsijet.com'], /hepsi ?jet/, ['hepsijet']),
  // E-commerce
  b('trendyol', 'Trendyol', 'ecommerce', ['trendyol.com'], /trendyol/, ['trendyol']),
  b('hepsiburada', 'Hepsiburada', 'ecommerce', ['hepsiburada.com'], /hepsiburada/, ['hepsiburada']),
  b('n11', 'n11', 'ecommerce', ['n11.com'], /\bn11\b/, ['n11']),
  b('amazon', 'Amazon', 'ecommerce', ['amazon.com.tr', 'amazon.com'], /amazon/, ['amazon']),
  b('getir', 'Getir', 'ecommerce', ['getir.com'], /\bgetir\b/, ['getir']),
  b('yemeksepeti', 'Yemeksepeti', 'ecommerce', ['yemeksepeti.com'], /yemek ?sepeti/, ['yemeksepeti']),
];

/** Card payment pages that show bank logos legitimately (3-D Secure, payment gateways). */
const PAYMENT_GATEWAYS = ['bkm.com.tr', 'iyzico.com', 'paytr.com', 'param.com.tr', 'sipay.com.tr'];

/** Phrases these scams use, per category (folded text). */
const LURES: Record<TrBrandCategory, RegExp> = {
  gov: /e-?devlet sifre|kimlik numara|vergi iade|borc sorgula|ceza odeme|trafik cezasi|bakiye yukle|odenmemis|prim borcu|kimlik dogrulama/,
  bank: /internet sube|musteri numara|sube giris|tek kullanimlik|sms (?:sifre|onay|kodu)|mobil onay|hesabiniz (?:askiya|bloke|kilit)|bilgilerinizi guncell/,
  cargo: /gumruk|teslim edilemedi|adres(?:inizi)? (?:guncell|dogrula)|kargonuz|gonderiniz|paketiniz|ek ucret|teslimat ucreti/,
  ecommerce: /cekilis|kazandiniz|hediye|odul|puanlariniz|iade (?:talebi|ucreti)|siparisiniz iptal|hesabiniz askiya/,
};

const TR_ASCII: Record<string, string> = { ı: 'i', ş: 's', ç: 'c', ğ: 'g', ö: 'o', ü: 'u', â: 'a', î: 'i', û: 'u' };

/** Lowercase ASCII-ish form: Turkish letters folded (İ/ı → i, ş → s, ç → c, ğ → g, ö → o, ü → u). */
export function fold(s: string): string {
  return s
    .replace(/İ/g, 'i')
    .toLowerCase()
    .replace(/̇/g, '')
    .replace(/[ışçğöüâîû]/g, (c) => TR_ASCII[c] ?? c);
}

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** Catalog domains, any *.gov.tr host and card payment gateways. */
export function isTrustedHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h.endsWith('.gov.tr')) return true;
  return [...PAYMENT_GATEWAYS, ...TR_BRANDS.flatMap((x) => x.domains)].some((d) => under(h, d));
}

const LONG_TOKEN = 6;

/** The brand whose name appears in a (non-official) host, if any. */
export function brandInHost(host: string): TrBrand | undefined {
  const h = host.toLowerCase();
  const parts = new Set(h.split(/[.-]/));
  const joined = h.replace(/[.-]/g, '');
  return TR_BRANDS.find((x) => x.hostTokens.some((tk) => (tk.length >= LONG_TOKEN ? joined.includes(tk) : parts.has(tk))));
}

export type SensitiveField = 'none' | 'password' | 'identity' | 'card' | 'otp';

export interface TrPageSignals {
  host: string;
  title: string;
  text: string;
  /** Image sources / alts and favicon links. */
  logos: string;
  /** The most sensitive input on the page. */
  sensitive: SensitiveField;
}

export const TR_PHISHING_THRESHOLD = 6;

export interface TrBrandMatch {
  brand: TrBrand;
  score: number;
}

/**
 * The impersonated brand when the page asks for sensitive data, names the brand in its title or
 * host, and is not on an official domain. Mentions in body text alone never count (news, shops).
 */
export function matchTrBrand(s: TrPageSignals): TrBrandMatch | undefined {
  if (s.sensitive === 'none' || isTrustedHost(s.host)) return undefined;
  const title = fold(s.title);
  const text = fold(s.text);
  const logos = fold(s.logos);
  const inHost = brandInHost(s.host);
  const fieldScore = s.sensitive === 'password' ? 2 : 3;
  let best: TrBrandMatch | undefined;
  for (const brand of TR_BRANDS) {
    const host = brand === inHost;
    const titled = brand.pattern.test(title);
    if (!host && !titled) continue;
    const score =
      fieldScore +
      (host ? 3 : 0) +
      (titled ? 2 : 0) +
      (brand.pattern.test(text) ? 1 : 0) +
      (brand.pattern.test(logos) || brand.hostTokens.some((tk) => logos.includes(tk)) ? 1 : 0) +
      (LURES[brand.category].test(`${title} ${text}`) ? 2 : 0);
    if (!best || score > best.score) best = { brand, score };
  }
  return best && best.score >= TR_PHISHING_THRESHOLD ? best : undefined;
}

const RE_IDENTITY = /tckn|tc ?kimlik|kimlik ?no|kimlik numara|identity|national.?id/;
const RE_CARD = /cc-number|cc-csc|cc-exp|card.?number|cardno|kart ?no|kart numara|\bcvv|\bcvc|son kullanma/;
const RE_OTP = /one-time-code|\botp\b|sms|dogrulama kodu|onay kodu/;

/** Most sensitive kind among input descriptors (type, name, id, placeholder, autocomplete, label). */
export function classifyInputs(descriptors: readonly string[]): SensitiveField {
  let out: SensitiveField = 'none';
  for (const raw of descriptors) {
    const d = fold(raw);
    if (RE_CARD.test(d)) return 'card';
    if (RE_IDENTITY.test(d)) out = 'identity';
    else if (RE_OTP.test(d) && out !== 'identity') out = 'otp';
    else if (out === 'none' && /\bpassword\b|sifre|parola/.test(d)) out = 'password';
  }
  return out;
}
