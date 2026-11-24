// Look-alike sign-in page heuristics (PRD F5, second bullet). Pure scoring is separated from the
// DOM so it can be unit-tested against test/malicious-pages/fake-login.html.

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

export function collectSignals(doc: Document): PageSignals {
  const markers: string[] = [];
  for (const el of Array.from(doc.querySelectorAll('input[id], input[name], img, form[action]')).slice(0, 200)) {
    markers.push(el.id, el.getAttribute('name') ?? '', el.getAttribute('src') ?? '', el.getAttribute('alt') ?? '', el.getAttribute('action') ?? '');
  }
  return {
    title: doc.title.slice(0, 300),
    text: (doc.body?.innerText ?? '').slice(0, 20_000),
    hasPasswordField: doc.querySelector('input[type="password"]') !== null,
    hasEmailField: doc.querySelector('input[type="email"], input[name="loginfmt"], input[name="identifier"], input[autocomplete="username"]') !== null,
    markers: markers.join(' ').toLowerCase().slice(0, 50_000),
  };
}

export function isOfficialHost(host: string, extra: readonly string[]): boolean {
  return [...OFFICIAL_LOGIN_DOMAINS, ...extra].some((d) => host === d || host.endsWith(`.${d}`));
}
