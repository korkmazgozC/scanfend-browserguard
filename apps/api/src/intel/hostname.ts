// Host name rules for the national malicious-address feed (ADR-0029).
// A feed entry is only ever used as a plain DNS name; anything else is dropped, never repaired.
// The never-block list exists because a block entry also covers every subdomain: one wrong entry
// in a third-party list must not cut an organisation off from its sign-in provider or this server.

export const MAX_HOSTNAME_LENGTH = 253;
const MAX_LABEL_LENGTH = 63;
const LABEL = /^[a-z0-9-]+$/;
const DIGITS = /^[0-9]+$/;

/**
 * The entry as a lower-case DNS name, or null when it is not one: at least two labels, letters,
 * digits and hyphens only (IDN must already be punycode), no scheme, path, port, user info,
 * wildcard, trailing dot, underscore or IP literal.
 */
export function feedHostname(value: string): string | null {
  if (value.length < 3 || value.length > MAX_HOSTNAME_LENGTH) return null;
  const host = value.toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2) return null;
  for (const label of labels) {
    if (label.length === 0 || label.length > MAX_LABEL_LENGTH) return null;
    if (!LABEL.test(label) || label.startsWith('-') || label.endsWith('-')) return null;
  }
  // A numeric last label is an IPv4 literal (or not a name at all); real TLDs are never numeric.
  const tld = labels[labels.length - 1];
  if (tld === undefined || tld.length < 2 || DIGITS.test(tld)) return null;
  return host;
}

/**
 * Never taken from a feed, whatever it says. Sign-in providers and code/update hosts the product
 * and its console depend on, and every name under gov.tr. Kept short on purpose (ADR-0029).
 */
export const NEVER_BLOCK: readonly string[] = [
  'gov.tr',
  'google.com',
  'googleapis.com',
  'gstatic.com',
  'microsoft.com',
  'microsoftonline.com',
  'live.com',
  'office.com',
  'office365.com',
  'windows.net',
  'github.com',
  'githubusercontent.com',
  'apple.com',
  'icloud.com',
  'okta.com',
  'auth0.com',
];

/**
 * Registry suffixes and hosting platforms under which unrelated organisations hold names. As a block entry one of
 * these would cover all of them, so the bare suffix is refused (names below it are fine).
 */
export const SHARED_SUFFIXES: readonly string[] = [
  'com.tr', 'org.tr', 'net.tr', 'edu.tr', 'gen.tr', 'web.tr', 'info.tr', 'biz.tr', 'name.tr', 'tv.tr', 'bel.tr', 'pol.tr',
  'mil.tr', 'tsk.tr', 'k12.tr', 'av.tr', 'dr.tr', 'bbs.tr', 'tel.tr', 'kep.tr', 'nc.tr', 'gov.nc.tr',
  'co.uk', 'org.uk', 'ac.uk', 'com.au', 'com.br', 'com.cn', 'co.jp', 'co.in', 'co.kr', 'com.mx', 'com.ru', 'co.za',
  // Hosting platforms: every customer site lives under the same name.
  'blogspot.com', 'github.io', 'gitlab.io', 'web.app', 'firebaseapp.com', 'netlify.app', 'vercel.app', 'pages.dev', 'workers.dev', 'r2.dev',
  'herokuapp.com', 'azurewebsites.net', 'amazonaws.com', 'cloudfront.net', 'wixsite.com', 'weebly.com', 'wordpress.com', 'glitch.me',
  'duckdns.org', 'ngrok.io', 'ngrok-free.app', 'onrender.com', 'godaddysites.com', 'webflow.io', 'framer.app', 'repl.co', 'replit.app',
];

function sameOrInside(host: string, zone: string): boolean {
  return host === zone || host.endsWith(`.${zone}`);
}

/** True when blocking `entry` would also block `host` (same name or a parent of it). */
export function covers(entry: string, host: string): boolean {
  return sameOrInside(host, entry);
}

export interface Protection {
  /** Hosts that must stay reachable: the server's own name, a tenant's sign-in providers. */
  hosts?: readonly string[];
}

/**
 * True when `entry` must not be blocked: it lies inside a never-block zone, it is a shared
 * registry suffix, or blocking it would also block a never-block zone or a protected host.
 */
export function isProtected(entry: string, protection: Protection = {}): boolean {
  if (SHARED_SUFFIXES.includes(entry)) return true;
  for (const zone of NEVER_BLOCK) {
    if (sameOrInside(entry, zone) || covers(entry, zone)) return true;
  }
  for (const raw of protection.hosts ?? []) {
    const host = raw.toLowerCase();
    if (sameOrInside(entry, host) || covers(entry, host)) return true;
  }
  return false;
}

/** Host of an origin/URL in lower case, or null when it cannot be parsed. Never throws. */
export function hostOfUrl(value: string | undefined): string | null {
  if (value === undefined || value === '') return null;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === '' ? null : host;
  } catch {
    return null;
  }
}
