// Look-alike sign-in page heuristics (PRD F5, second bullet). Pure scoring is separated from the
// DOM so it can be unit-tested against test/malicious-pages/fake-login.html.
import { type TrPageSignals, classifyInputs } from '../shared/tr-brands.js';
import { shownTrLogo } from './tr-logo.js';
import { showsBrandLogo } from './brand-logo.js';

export { OFFICIAL_LOGIN_DOMAINS, isOfficialHost } from '../shared/official-hosts.js';

export interface PageSignals {
  title: string;
  /** All visible text (login phrases). */
  text: string;
  /**
   * Text outside links, buttons, labels and the footer: where a page claims to be the brand.
   * Absent means `text`. A brand named only in a control is weaker evidence; in the footer, none.
   */
  prose?: string;
  /** Text of links, buttons and labels (SSO buttons, provider pickers). */
  controls?: string;
  /**
   * Headings and logo alt texts: with the title, where a page says whose sign-in page it is.
   * Absent means `prose` (stand-ins without a DOM). A brand named only in running text is weak.
   */
  headings?: string;
  hasPasswordField: boolean;
  hasEmailField: boolean;
  /** ids / names / image sources and alts, lowercased and joined. */
  markers: string;
  /** A Microsoft or Google mark is drawn above the password field (brand-logo.ts). */
  brandLogo?: boolean;
  /**
   * The sign-in form is the on-premises Outlook one of this very host: it posts to /owa/auth.owa
   * here and returns to this host. Absent means "judge by the form action in `markers`".
   */
  owaOwnForm?: boolean;
}

const RE_BRAND_MS = /microsoft|office ?365|outlook|onedrive|sharepoint|entra|azure ad/i;
const RE_BRAND_G = /google|gmail/i;
// Wording of the genuine Microsoft and Google sign-in pages. Generic phrases ("enter password",
// "to continue to") are left out: every sign-in page has them.
const RE_LOGIN_PHRASES =
  /sign in to your account|hesabınızda oturum açın|can['’]t access your account|hesabınıza erişemiyor musunuz|stay signed in|oturumunuz açık kalsın mı|parolayı girin|use your google account|google hesabınızı kullanın|forgot email|e-postanızı mı unuttunuz/i;
const RE_MARKERS = /loginfmt|idsibutton9|i0116|i0118|identifierid|microsoft_logo|ms-logo|googlelogo|aadcdn|msauth|logincdn/i;

// Brand mentions that are not a claim to be the brand: notices, store badges and the names of
// "sign in with …" buttons. Removed before the brand check (docs/TESPIT-OLCUMU.md).
const RE_NOT_A_CLAIM = [
  /protected by recaptcha[^.]*/gi,
  /google (?:privacy policy|terms of service|gizlilik politikası|hizmet şartları)/gi,
  /google play|play store|app store|microsoft store/gi,
  /\b(?:sign|log) ?(?:in|up) (?:with|using|via) (?:google|microsoft|apple)\b|\bcontinue with (?:google|microsoft|apple)\b/gi,
  /\b(?:google|microsoft|apple|facebook) ile (?:giriş|oturum|devam|kayıt|kaydol|üye|bağlan)/gi,
  // Products a page may mention without claiming to be their sign-in page.
  /google chrome|microsoft edge|(?:google|microsoft) authenticator|microsoft teams|google (?:maps|analytics|fonts|translate|çeviri)/gi,
  /(?:©|\(c\)|copyright)[\s\d]{0,10}(?:microsoft|google)[^.\n]{0,40}/gi,
];
// Inside a control, "sign in with your Microsoft account" is an SSO button as well. In prose it is
// what a phishing page says, so it stays there.
const RE_CONTROL_SSO = /(?:google|microsoft|office ?365|outlook)(?: 365)? (?:hesab[ıi]yla|hesab[ıi]n[ıi]zla|account)/gi;
// Shared-document lures that ask for the mailbox password to "view" a file.
const RE_DOC_LURE =
  /\b(?:view|open|download|access) (?:the |this |your )?(?:shared |secure )?(?:document|file|pdf)\b|belgeyi (?:görüntüle|indir|aç)|dosyayı (?:görüntüle|indir|aç)/i;

// Running text that asks for the Microsoft / Google account password ("sign in with your
// Microsoft 365 account to listen"). An SSO button says the same, so controls are not searched.
const RE_ACCOUNT_ASK =
  /(?:microsoft|office ?365|google|outlook)(?: 365)? (?:hesab[ıi]n[ıi]zla|hesab[ıi]yla|account)[^.\n]{0,40}(?:oturum aç|giriş yap|sign in|log in)|(?:sign|log) in with your (?:microsoft|office ?365|google|outlook)[^.\n]{0,20}account/i;
// The on-premises Outlook sign-in page: its own form posts to /owa/auth.owa, a copy posts elsewhere.
const RE_OWA_TITLE = /^\s*outlook(?: web (?:app|access))?\s*$/i;
const RE_OWA_ACTION = /\/owa\/auth\.owa/i;

export const PHISHING_THRESHOLD = 5;

const stripNotClaims = (s: string) => RE_NOT_A_CLAIM.reduce((acc, re) => acc.replace(re, ' '), s);
const namesBrand = (s: string) => RE_BRAND_MS.test(s) || RE_BRAND_G.test(s);

export function scoreLookalike(s: PageSignals): number {
  if (!s.hasPasswordField && !s.hasEmailField) return 0;
  let score = 2; // credential form present
  const prose = s.prose ?? s.text;
  const claim = stripNotClaims(`${s.title}\n${s.headings ?? prose}`);
  const weak = `${stripNotClaims(prose)}\n${stripNotClaims(s.controls ?? '').replace(RE_CONTROL_SSO, ' ')}`;
  const asks = RE_ACCOUNT_ASK.test(prose);
  // A picture of the mark above a password box says whose page this claims to be, without a word.
  const logo = s.brandLogo === true && s.hasPasswordField;
  if (namesBrand(claim) || asks || logo) score += 2;
  else if (namesBrand(weak)) score += 1; // running text, provider pickers, plain SSO buttons
  const allText = `${s.title}\n${s.text}`;
  const phrase = RE_LOGIN_PHRASES.test(allText);
  const owaCopy = RE_OWA_TITLE.test(s.title) && s.hasPasswordField && !(s.owaOwnForm ?? RE_OWA_ACTION.test(s.markers));
  const lure = RE_DOC_LURE.test(allText) || asks || owaCopy;
  const markers = RE_MARKERS.test(s.markers);
  if (phrase) score += 1;
  if (lure) score += 1;
  if (markers) score += 2;
  if (s.hasPasswordField) score += 1;
  // A brand name next to a password box is not enough (an on-premises Outlook, an intranet):
  // the page must also copy the genuine page's wording or markup, or bait with a document.
  if (!phrase && !lure && !markers && !logo) return Math.min(score, PHISHING_THRESHOLD - 1);
  return score;
}

const NON_TEXT_PARENTS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
const SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT
const CONTROL = 'a, button, label, select, [role="button"]';

interface TextParts {
  all: string;
  prose: string;
  controls: string;
  headings: string;
}

const FOOTER = 'footer, #footer, .footer, [role="contentinfo"]';
const HEADING = 'h1, h2, h3, [role="heading"]';

/** Text nodes split by where they sit (see pageText for why not innerText). */
function textParts(doc: Document, max: number): TextParts {
  if (!doc.body) return { all: '', prose: '', controls: '', headings: '' };
  const all: string[] = [];
  const prose: string[] = [];
  const controls: string[] = [];
  const headings: string[] = [];
  const walker = doc.createTreeWalker(doc.body, SHOW_TEXT);
  let length = 0;
  for (let n = walker.nextNode(); n !== null && length < max; n = walker.nextNode()) {
    const parent = n.parentElement;
    if (NON_TEXT_PARENTS.has(parent?.tagName ?? '')) continue;
    const v = n.nodeValue ?? '';
    all.push(v);
    length += v.length + 1;
    // closest() is absent on minimal stand-ins: everything then counts as prose.
    const inside = (sel: string) => typeof parent?.closest === 'function' && parent.closest(sel) !== null;
    if (inside(FOOTER)) continue;
    if (inside(CONTROL)) {
      controls.push(v);
      continue;
    }
    prose.push(v);
    if (inside(HEADING)) headings.push(v);
  }
  const join = (a: string[]) => a.join(' ').slice(0, max);
  return {
    all: join(all),
    prose: join(prose),
    controls: join(controls),
    headings: join(headings),
  };
}

/**
 * Body text from text nodes, skipping script/style. Deliberately not body.innerText: innerText
 * forces layout from the isolated world, which starts lazy image loads there and makes Chrome log
 * "cross-world-for-csp" preload mismatches against the extension (and fetch the images twice).
 */
export function pageText(doc: Document, max: number): string {
  return textParts(doc, max).all;
}

/** The on-premises Outlook form of `host` itself: posts to /owa/auth.owa here, returns here. */
function isOwnOwaForm(doc: Document, host: string): boolean {
  const hostOf = (url: string | null | undefined): string | undefined => {
    try {
      return url ? new URL(url, `https://${host}/`).hostname.toLowerCase() : undefined;
    } catch {
      return undefined;
    }
  };
  for (const form of Array.from(doc.querySelectorAll('form[action]')).slice(0, 20)) {
    const action = form.getAttribute('action') ?? '';
    if (!RE_OWA_ACTION.test(action) || hostOf(action) !== host) continue;
    const destination = form.querySelector('input[name="destination"]')?.getAttribute('value');
    if (hostOf(destination) === host) return true;
  }
  return false;
}

export function collectSignals(doc: Document, host?: string): PageSignals {
  const title = doc.title.slice(0, 300);
  const password = doc.querySelector('input[type="password"]');
  const hasPasswordField = password !== null;
  const hasEmailField = doc.querySelector('input[type="email"], input[name="loginfmt"], input[name="identifier"], input[autocomplete="username"]') !== null;
  // No credential field means score 0 (see scoreLookalike), so skip the text walk entirely.
  if (!hasPasswordField && !hasEmailField) return { title, text: '', hasPasswordField, hasEmailField, markers: '' };
  const markers: string[] = [];
  const logoAlts: string[] = [];
  for (const el of Array.from(doc.querySelectorAll('input[id], input[name], img, form[action]')).slice(0, 200)) {
    markers.push(el.id, el.getAttribute('name') ?? '', el.getAttribute('src') ?? '', el.getAttribute('alt') ?? '', el.getAttribute('action') ?? '');
    if (el.tagName === 'IMG' && (typeof el.closest !== 'function' || el.closest(`${FOOTER}, ${CONTROL}`) === null)) logoAlts.push(el.getAttribute('alt') ?? '');
  }
  const parts = textParts(doc, 20_000);
  return {
    title,
    text: parts.all,
    prose: parts.prose,
    controls: parts.controls,
    headings: `${parts.headings}\n${logoAlts.join(' ').slice(0, 2000)}`,
    hasPasswordField,
    hasEmailField,
    markers: markers.join(' ').toLowerCase().slice(0, 50_000),
    brandLogo: password !== null && showsBrandLogo(doc, password),
    ...(host === undefined ? {} : { owaOwnForm: isOwnOwaForm(doc, host.toLowerCase()) }),
  };
}

const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'checkbox', 'radio', 'image', 'reset', 'file', 'search']);

/** Signals for the Turkish brand check (ADR-0010); null when no sensitive input exists. */
export function collectTrSignals(doc: Document, host: string): TrPageSignals | null {
  const descriptors: string[] = [];
  let first: Element | undefined;
  for (const el of Array.from(doc.querySelectorAll('input')).slice(0, 200)) {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (SKIP_INPUT_TYPES.has(type)) continue;
    first ??= el;
    const label = el.id ? (doc.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent ?? '') : '';
    descriptors.push(
      [type, el.name, el.id, el.getAttribute('placeholder'), el.getAttribute('autocomplete'), el.getAttribute('aria-label'), label.slice(0, 100)].join(' '),
    );
  }
  const sensitive = classifyInputs(descriptors);
  if (sensitive === 'none') return null; // no text walk on ordinary pages
  const logos: string[] = [];
  for (const el of Array.from(doc.querySelectorAll('img, link[rel~="icon"]')).slice(0, 200)) {
    logos.push(el.getAttribute('src') ?? '', el.getAttribute('alt') ?? '', el.getAttribute('href') ?? '');
  }
  const logoBrand = first && shownTrLogo(doc, first);
  return {
    host,
    title: doc.title.slice(0, 300),
    text: pageText(doc, 20_000),
    logos: logos.join(' ').slice(0, 20_000),
    sensitive,
    ...(logoBrand === undefined ? {} : { logoBrand }),
  };
}
