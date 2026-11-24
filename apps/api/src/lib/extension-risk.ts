// Extension risk score 0-100 from declared permissions and install type (PRD F7, S3-05).
// Additive, explainable model: each permission adds its weight once, the sum is capped at 100.
// Weights reflect what a malicious or compromised extension could do with the permission in a
// corporate browser (read all pages / sessions, intercept traffic, run native code).

/** Any-site host access: read and change every page the user opens. */
const ALL_SITES = new Set(['<all_urls>', '*://*/*', 'http://*/*', 'https://*/*', '*://*/', 'file:///*']);

export const PERMISSION_WEIGHTS: Readonly<Record<string, number>> = {
  debugger: 45,
  nativeMessaging: 30,
  proxy: 30,
  webRequestBlocking: 25,
  cookies: 25,
  clipboardRead: 20,
  management: 20,
  desktopCapture: 20,
  tabCapture: 20,
  webRequest: 15,
  scripting: 15,
  history: 15,
  privacy: 15,
  pageCapture: 15,
  tabs: 10,
  webNavigation: 10,
  downloads: 10,
  contentSettings: 10,
  declarativeNetRequestWithHostAccess: 10,
  declarativeNetRequest: 5,
  clipboardWrite: 5,
  identity: 5,
  'identity.email': 5,
  geolocation: 5,
};
export const ALL_SITES_WEIGHT = 40;
/** Host access to specific sites (counted once, however many patterns). */
export const SOME_SITES_WEIGHT = 10;
/** Installed outside the store (unpacked / sideloaded): no store review. */
export const UNREVIEWED_INSTALL_WEIGHT = 15;

const isHostPattern = (p: string): boolean => p.includes('://') || p === '<all_urls>';

/** The n permissions that contribute most to the score (for the report), strongest first. */
export function topPermissions(permissions: readonly string[], n: number): string[] {
  const weight = (p: string): number =>
    ALL_SITES.has(p) ? ALL_SITES_WEIGHT : Object.hasOwn(PERMISSION_WEIGHTS, p) ? (PERMISSION_WEIGHTS[p] ?? 0) : 0;
  return [...new Set(permissions)]
    .filter((p) => weight(p) > 0)
    .sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))
    .slice(0, n);
}

export function extensionRisk(permissions: readonly string[], installType: string): number {
  let score = 0;
  let someSites = false;
  for (const p of new Set(permissions)) {
    if (ALL_SITES.has(p)) score += ALL_SITES_WEIGHT;
    else if (isHostPattern(p)) someSites = true;
    // Own keys only: permission strings come from the device ("valueOf", "__proto__", ...).
    else if (Object.hasOwn(PERMISSION_WEIGHTS, p)) score += PERMISSION_WEIGHTS[p] ?? 0;
  }
  if (someSites) score += SOME_SITES_WEIGHT;
  if (installType === 'development' || installType === 'sideload') score += UNREVIEWED_INSTALL_WEIGHT;
  // Force-installed by IT policy ("admin"): chosen by the organisation, so halved.
  if (installType === 'admin') score = Math.round(score / 2);
  return Math.min(100, score);
}
