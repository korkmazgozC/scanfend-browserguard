// Look-alike sign-in page heuristics (PRD F5, second bullet). Pure scoring is separated from the
// DOM so it can be unit-tested against test/malicious-pages/fake-login.html.
import { type TrPageSignals, classifyInputs } from '../shared/tr-brands.js';

/** Official sign-in / brand domains where a Microsoft or Google login page is expected. */
export const OFFICIAL_LOGIN_DOMAINS = [
  'microsoftonline.com',
  'microsoft.com',
  'live.com',
  'office.com',
  'office365.com',
  'microsoft365.com',
  'cloud.microsoft',
  'outlook.com',
  'sharepoint.com',
  'windows.net',
  'azure.com',
  'google.com',
  'google.com.tr',
  'gmail.com',
  'youtube.com',
];

export interface PageSignals {
  title: string;
  text: string;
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

export const PHISHING_THRESHOLD = 5;

export function scoreLookalike(s: PageSignals): number {
  if (!s.hasPasswordField && !s.hasEmailField) return 0;
  let score = 2; // credential form present
  const brandText = `${s.title}\n${s.text}`;
  if (RE_BRAND_MS.test(brandText) || RE_BRAND_G.test(brandText)) score += 2;
  if (RE_LOGIN_PHRASES.test(brandText)) score += 1;
  if (RE_MARKERS.test(s.markers)) score += 2;
  if (s.hasPasswordField) score += 1;
  return score;
}

const NON_TEXT_PARENTS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
const SHOW_TEXT = 4; // NodeFilter.SHOW_TEXT

/**
 * Body text from text nodes, skipping script/style. Deliberately not body.innerText: innerText
 * forces layout from the isolated world, which starts lazy image loads there and makes Chrome log
 * "cross-world-for-csp" preload mismatches against the extension (and fetch the images twice).
 */
export function pageText(doc: Document, max: number): string {
  if (!doc.body) return '';
  const walker = doc.createTreeWalker(doc.body, SHOW_TEXT);
  const parts: string[] = [];
  let length = 0;
  for (let n = walker.nextNode(); n !== null && length < max; n = walker.nextNode()) {
    if (NON_TEXT_PARENTS.has(n.parentElement?.tagName ?? '')) continue;
    const v = n.nodeValue ?? '';
    parts.push(v);
    length += v.length + 1;
  }
  return parts.join(' ').slice(0, max);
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
  return {
    title,
    text: pageText(doc, 20_000),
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

export function isOfficialHost(host: string, extra: readonly string[]): boolean {
  return [...OFFICIAL_LOGIN_DOMAINS, ...extra].some((d) => host === d || host.endsWith(`.${d}`));
}
