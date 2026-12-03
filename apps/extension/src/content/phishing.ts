// Look-alike sign-in page heuristics (PRD F5, second bullet). Pure scoring is separated from the
// DOM so it can be unit-tested against test/malicious-pages/fake-login.html.
import { type TrPageSignals, classifyInputs } from '../shared/tr-brands.js';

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
  hasPasswordField: boolean;
  hasEmailField: boolean;
  /** ids / names / image sources and alts, lowercased and joined. */
  markers: string;
}

const RE_BRAND_MS = /microsoft|office ?365|outlook|onedrive|sharepoint|entra|azure ad/i;
const RE_BRAND_G = /google|gmail/i;
const RE_LOGIN_PHRASES =
  /sign in to your account|hesabınızda oturum açın|can['’]t access your account|hesabınıza erişemiyor musunuz|stay signed in|oturumunuz açık kalsın mı|enter password|parolayı girin|use your google account|google hesabınızı kullanın|forgot email|e-postanızı mı unuttunuz|to continue to/i;
const RE_MARKERS = /loginfmt|idsibutton9|i0116|i0118|identifierid|passwd|microsoft_logo|ms-logo|googlelogo|aadcdn|msauth|logincdn/i;

// Brand mentions that are not a claim to be the brand: notices, store badges and the names of
// "sign in with …" buttons. Removed before the brand check (docs/TESPIT-OLCUMU.md).
const RE_NOT_A_CLAIM = [
  /protected by recaptcha[^.]*/gi,
  /google (?:privacy policy|terms of service|gizlilik politikası|hizmet şartları)/gi,
  /google play|play store|app store|microsoft store/gi,
  /\b(?:sign|log) ?(?:in|up) (?:with|using|via) (?:google|microsoft|apple)\b|\bcontinue with (?:google|microsoft|apple)\b/gi,
  /\b(?:google|microsoft|apple|facebook) ile (?:giriş|oturum|devam|kayıt|kaydol|üye|bağlan)/gi,
];
// Inside a control, "sign in with your Microsoft account" is an SSO button as well. In prose it is
// what a phishing page says, so it stays there.
const RE_CONTROL_SSO = /(?:google|microsoft|office ?365|outlook)(?: 365)? (?:hesab[ıi]yla|hesab[ıi]n[ıi]zla|account)/gi;
// Shared-document lures that ask for the mailbox password to "view" a file.
const RE_DOC_LURE =
  /\b(?:view|open|download|access) (?:the |this |your )?(?:shared |secure )?(?:document|file|pdf)\b|belgeyi (?:görüntüle|indir|aç)|dosyayı (?:görüntüle|indir|aç)/i;

export const PHISHING_THRESHOLD = 5;

const stripNotClaims = (s: string) => RE_NOT_A_CLAIM.reduce((acc, re) => acc.replace(re, ' '), s);
const namesBrand = (s: string) => RE_BRAND_MS.test(s) || RE_BRAND_G.test(s);

export function scoreLookalike(s: PageSignals): number {
  if (!s.hasPasswordField && !s.hasEmailField) return 0;
  let score = 2; // credential form present
  const claim = stripNotClaims(`${s.title}\n${s.prose ?? s.text}`);
  const controls = stripNotClaims(s.controls ?? '').replace(RE_CONTROL_SSO, ' ');
  if (namesBrand(claim)) score += 2;
  else if (namesBrand(controls)) score += 1; // provider pickers, but also plain SSO buttons
  const allText = `${s.title}\n${s.text}`;
  if (RE_LOGIN_PHRASES.test(allText)) score += 1;
  if (RE_DOC_LURE.test(allText)) score += 1;
  if (RE_MARKERS.test(s.markers)) score += 2;
  if (s.hasPasswordField) score += 1;
  return score;
}

const NON_TEXT_PARENTS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
const SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT
const CONTROL = 'a, button, label, select, [role="button"]';

interface TextParts {
  all: string;
  prose: string;
  controls: string;
}

/** Text nodes split by where they sit (see pageText for why not innerText). */
function textParts(doc: Document, max: number): TextParts {
  if (!doc.body) return { all: '', prose: '', controls: '' };
  const all: string[] = [];
  const prose: string[] = [];
  const controls: string[] = [];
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
    if (inside('footer')) continue;
    (inside(CONTROL) ? controls : prose).push(v);
  }
  const join = (a: string[]) => a.join(' ').slice(0, max);
  return { all: join(all), prose: join(prose), controls: join(controls) };
}

/**
 * Body text from text nodes, skipping script/style. Deliberately not body.innerText: innerText
 * forces layout from the isolated world, which starts lazy image loads there and makes Chrome log
 * "cross-world-for-csp" preload mismatches against the extension (and fetch the images twice).
 */
export function pageText(doc: Document, max: number): string {
  return textParts(doc, max).all;
}

export function collectSignals(doc: Document): PageSignals {
  const title = doc.title.slice(0, 300);
  const hasPasswordField = doc.querySelector('input[type="password"]') !== null;
  const hasEmailField =
    doc.querySelector('input[type="email"], input[name="loginfmt"], input[name="identifier"], input[autocomplete="username"]') !== null;
  // No credential field means score 0 (see scoreLookalike), so skip the text walk entirely.
  if (!hasPasswordField && !hasEmailField) return { title, text: '', hasPasswordField, hasEmailField, markers: '' };
  const markers: string[] = [];
  for (const el of Array.from(doc.querySelectorAll('input[id], input[name], img, form[action]')).slice(0, 200)) {
    markers.push(el.id, el.getAttribute('name') ?? '', el.getAttribute('src') ?? '', el.getAttribute('alt') ?? '', el.getAttribute('action') ?? '');
  }
  const parts = textParts(doc, 20_000);
  return {
    title,
    text: parts.all,
    prose: parts.prose,
    controls: parts.controls,
    hasPasswordField,
    hasEmailField,
    markers: markers.join(' ').toLowerCase().slice(0, 50_000),
  };
}

const SKIP_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'checkbox', 'radio', 'image', 'reset', 'file', 'search']);

/** Signals for the Turkish brand check (ADR-0010); null when no sensitive input exists. */
export function collectTrSignals(doc: Document, host: string): TrPageSignals | null {
  const descriptors: string[] = [];
  for (const el of Array.from(doc.querySelectorAll('input')).slice(0, 200)) {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (SKIP_INPUT_TYPES.has(type)) continue;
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
  return { host, title: doc.title.slice(0, 300), text: pageText(doc, 20_000), logos: logos.join(' ').slice(0, 20_000), sensitive };
}
