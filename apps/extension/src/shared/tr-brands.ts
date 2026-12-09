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

const b = (id: string, name: string, category: TrBrandCategory, domains: string[], pattern: RegExp, hostTokens: string[]): TrBrand => ({
  id,
  name,
  category,
  domains,
  pattern,
  hostTokens,
});

// Amazon's country sites.
const AMAZON_DOMAINS = [
  'amazon.com.tr',
  'amazon.com',
  'amazon.de',
  'amazon.co.uk',
  'amazon.fr',
  'amazon.it',
  'amazon.es',
  'amazon.nl',
  'amazon.se',
  'amazon.pl',
  'amazon.com.be',
  'amazon.ae',
  'amazon.sa',
  'amazon.eg',
  'amazon.in',
  'amazon.co.jp',
  'amazon.ca',
  'amazon.com.mx',
  'amazon.com.br',
  'amazon.com.au',
  'amazon.sg',
  'amazon.ie',
  'amazon.co.za',
  'amazon.cn',
];

/**
 * Hosting platforms whose own name contains a brand. Anyone can put a page there, so they are
 * not official hosts; the platform's name is only left out when looking for a brand in a host.
 */
const PLATFORM_SUFFIXES = ['amazoncognito.com', 'amazonaws.com'];

export const TR_BRANDS: readonly TrBrand[] = [
  // Public services (every *.gov.tr host is trusted as well)
  b('edevlet', 'e-Devlet', 'gov', ['turkiye.gov.tr'], /e-?devlet|turkiye\.gov\.tr/, ['edevlet', 'turkiyegov']),
  b('gib', 'Gelir İdaresi (GİB)', 'gov', ['gib.gov.tr'], /gelir idaresi|hazir ?beyan|interaktif vergi dairesi|\bgib\b/, ['gib', 'hazirbeyan', 'gelirida']),
  b('sgk', 'SGK', 'gov', ['sgk.gov.tr'], /sosyal guvenlik kurumu|\bsgk\b|e-?bildirge/, ['sgk']),
  b('hgs', 'HGS', 'gov', ['kgm.gov.tr'], /\bhgs\b|hizli gecis/, ['hgs']),
  b('mhrs', 'MHRS', 'gov', ['mhrs.gov.tr'], /\bmhrs\b|merkezi hekim randevu/, ['mhrs']),
  b('enabiz', 'e-Nabız', 'gov', ['enabiz.gov.tr'], /e-?nabiz/, ['enabiz']),
  // Banks and payment
  b('ziraat', 'Ziraat Bankası', 'bank', ['ziraatbank.com.tr', 'ziraatkatilim.com.tr', 'ziraatyatirim.com.tr'], /ziraat ?bank(?:asi)?|ziraat katilim/, [
    'ziraat',
  ]),
  b('isbank', 'İş Bankası', 'bank', ['isbank.com.tr', 'maximum.com.tr', 'isyatirim.com.tr'], /is ?bankasi|isbank|\biscep\b|maximum ?kart/, [
    'isbank',
    'isbankasi',
    'iscep',
  ]),
  b(
    'garanti',
    'Garanti BBVA',
    'bank',
    ['garantibbva.com.tr', 'garanti.com.tr', 'garantibbvayatirim.com.tr', 'garantibbvaemeklilik.com.tr', 'bonus.com.tr'],
    /garanti ?bbva|bonus ?kart/,
    ['garanti'],
  ),
  b('akbank', 'Akbank', 'bank', ['akbank.com', 'akbank.com.tr', 'akyatirim.com.tr', 'axess.com.tr'], /akbank|\baxess\b/, ['akbank']),
  b('yapikredi', 'Yapı Kredi', 'bank', ['yapikredi.com.tr', 'yapikrediyatirim.com.tr', 'ykyatirim.com.tr', 'worldcard.com.tr'], /yapi ?kredi|world ?kart/, ['yapikredi']),
  b('halkbank', 'Halkbank', 'bank', ['halkbank.com.tr', 'halkbankkobi.com.tr', 'halkyatirim.com.tr', 'paraf.com.tr'], /halk ?bank(?:asi)?|\bparaf\b/, [
    'halkbank',
  ]),
  b('vakifbank', 'VakıfBank', 'bank', ['vakifbank.com.tr', 'vakifkatilim.com.tr', 'vakifyatirim.com.tr'], /vakif ?bank(?:asi)?/, ['vakifbank']),
  b('qnb', 'QNB', 'bank', ['qnb.com.tr', 'qnbfinansbank.com', 'qnbesolutions.com.tr'], /\bqnb\b|finansbank|cardfinans/, ['qnb', 'finansbank']),
  b('denizbank', 'DenizBank', 'bank', ['denizbank.com', 'denizbank.at', 'denizbank.de', 'denizyatirim.com'], /deniz ?bank/, ['denizbank']),
  b('ing', 'ING', 'bank', ['ing.com.tr', 'ingbank.com.tr'], /\bing ?bank|\bing turkiye/, ['ingbank']),
  b('enpara', 'Enpara', 'bank', ['enpara.com'], /enpara/, ['enpara']),
  b('teb', 'TEB', 'bank', ['teb.com.tr', 'cepteteb.com.tr', 'tebyatirim.com.tr'], /turk ekonomi bankasi|\bteb\b/, ['teb']),
  b('kuveytturk', 'Kuveyt Türk', 'bank', ['kuveytturk.com.tr'], /kuveyt ?turk/, ['kuveytturk']),
  b('papara', 'Papara', 'bank', ['papara.com'], /\bpapara\b/, ['papara']),
  // Cargo
  b('ptt', 'PTT', 'cargo', ['ptt.gov.tr', 'pttavm.com'], /\bptt\b/, ['ptt']),
  b('yurtici', 'Yurtiçi Kargo', 'cargo', ['yurticikargo.com'], /yurtici ?kargo/, ['yurtici']),
  b('aras', 'Aras Kargo', 'cargo', ['araskargo.com.tr'], /aras ?kargo/, ['aras', 'araskargo']),
  b('mng', 'MNG Kargo', 'cargo', ['mngkargo.com.tr', 'dhlecommerce.com.tr'], /mng ?kargo/, ['mng', 'mngkargo']),
  b('surat', 'Sürat Kargo', 'cargo', ['suratkargo.com.tr'], /surat ?kargo/, ['suratkargo']),
  b('hepsijet', 'HepsiJET', 'cargo', ['hepsijet.com'], /hepsi ?jet/, ['hepsijet']),
  // E-commerce
  b('trendyol', 'Trendyol', 'ecommerce', ['trendyol.com'], /trendyol/, ['trendyol']),
  b('hepsiburada', 'Hepsiburada', 'ecommerce', ['hepsiburada.com'], /hepsiburada/, ['hepsiburada']),
  b('n11', 'n11', 'ecommerce', ['n11.com'], /\bn11\b/, ['n11']),
  b('amazon', 'Amazon', 'ecommerce', AMAZON_DOMAINS, /\bamazon\b/, ['amazon']),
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
  ecommerce: /cekilis|kazandiniz|hediye (?:ceki|kazan)|odul kazan|puanlariniz|iade (?:talebi|ucreti)|siparisiniz iptal|hesabiniz askiya/,
};

const TR_ASCII: Record<string, string> = {
  ı: 'i',
  ş: 's',
  ç: 'c',
  ğ: 'g',
  ö: 'o',
  ü: 'u',
  â: 'a',
  î: 'i',
  û: 'u',
};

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
/** Host tokens that are everyday Turkish words as well ("garanti": warranty, "getir": bring). */
const EVERYDAY_TOKENS = new Set(['garanti', 'aras', 'getir', 'ziraat']);

function hostWithoutPlatform(host: string): string {
  const h = host.toLowerCase();
  const platform = PLATFORM_SUFFIXES.find((d) => under(h, d));
  return platform === undefined ? h : h.slice(0, Math.max(0, h.length - platform.length - 1));
}

/** The brand whose name appears in a (non-official) host, if any. */
export function brandInHost(host: string): TrBrand | undefined {
  const h = hostWithoutPlatform(host);
  const parts = new Set(h.split(/[.-]/));
  const joined = h.replace(/[.-]/g, '');
  return TR_BRANDS.find((x) => x.hostTokens.some((tk) => (tk.length >= LONG_TOKEN ? joined.includes(tk) : parts.has(tk))));
}

/**
 * True when the host spells the brand out as a word of its own ("isbank-onay.example"), with a
 * name that is nothing but the brand. "uzatilmisgaranti" and "garanti-merkezi" are not that.
 */
export function hostIsBrandWord(host: string, brand: TrBrand): boolean {
  const parts = new Set(hostWithoutPlatform(host).split(/[.-]/));
  return brand.hostTokens.some((tk) => parts.has(tk) && !EVERYDAY_TOKENS.has(tk));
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
  /** Id of the one brand whose logo is pictured above that input (content/tr-logo.ts). */
  logoBrand?: string;
}

export const TR_PHISHING_THRESHOLD = 6;
/** Brand in the title only (not in the host) and nothing but a password asked for. */
export const TR_TITLE_ONLY_THRESHOLD = 8;
/**
 * Brands whose logo alone (no name in the title or host) says whose page this claims to be, when
 * the page also uses the wording of these scams. Shops show the logo of their cargo firm or
 * marketplace next to a card form, so for those a logo only supports a name.
 */
const LOGO_CLAIMS: ReadonlySet<TrBrandCategory> = new Set(['gov', 'bank']);

// Words a brand's own page title is made of, next to the brand name (folded).
const TITLE_WORDS = new Set(
  (
    'internet sube subesi bireysel kurumsal giris girisi mobil sifre sifresi dogrulama guvenli guvenlik online bankacilik bankaciligi ' +
    'hesap hesabim musteri islem islemleri kapisi turkiye resmi bankasi bank kart karti sorgu sorgulama basvuru teslimat gonderi takip ' +
    'kargo odeme login sign in oturum ac acma hosgeldiniz hos geldiniz as tc com tr www anasayfa ana sayfa portal ve ile icin ' +
    // greetings and prompts of a log-in page, which a copy often puts in its title
    'sayin degerli musterimiz musterilerimiz kullanici adi parola parolanizi sifrenizi giriniz girin lutfen yap yapin yapiniz e posta eposta sistemi ekrani sayfasi'
  ).split(' '),
);

/** True when a folded title is the brand name plus only such words: "garanti bbva internet subesi". */
export function isBrandPageTitle(foldedTitle: string, brand: TrBrand): boolean {
  const rest = foldedTitle.split(brand.pattern).join(' ');
  return rest.split(/[^a-z0-9]+/).every((w) => w.length < 2 || TITLE_WORDS.has(w));
}

export interface TrBrandMatch {
  brand: TrBrand;
  score: number;
}

/**
 * The impersonated brand when the page asks for sensitive data, names the brand in its title or
 * host or shows its logo, and is not on an official domain. Mentions in body text alone never count (news, shops).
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
    const pictured = brand.id === s.logoBrand;
    const lure = LURES[brand.category].test(`${title} ${text}`);
    const logoOnly = !host && !titled && pictured && lure && LOGO_CLAIMS.has(brand.category);
    if (!host && !titled && !logoOnly) continue;
    const inText = brand.pattern.test(text);
    const logo = pictured || brand.pattern.test(logos) || brand.hostTokens.some((tk) => logos.includes(tk));
    // A brand's letters inside a host say little on their own ("uzatilmisgaranti", a warranty
    // shop): the page must name the brand as well, or use the wording of these scams. A host
    // that spells out a brand name as its own word needs no second sign.
    if (host && !titled && !inText && !logo && !lure && !hostIsBrandWord(s.host, brand)) continue;
    // There the logo counts as a host does.
    const score = fieldScore + (host ? 3 : 0) + (titled ? 2 : 0) + (inText ? 1 : 0) + (logoOnly ? 3 : logo ? 1 : 0) + (lure ? 2 : 0);
    // A title that names the brand next to an ordinary log-in box is also what a forum thread, a
    // news story or a complaints page about the brand looks like. Unless the title reads like the
    // brand's own page ("X İnternet Şubesi"), every other sign is needed there.
    const aboutBrand = !host && s.sensitive === 'password' && !isBrandPageTitle(title, brand);
    const needed = aboutBrand ? TR_TITLE_ONLY_THRESHOLD : TR_PHISHING_THRESHOLD;
    if (score >= needed && (!best || score > best.score)) best = { brand, score };
  }
  return best;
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
