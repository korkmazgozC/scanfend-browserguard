// Adversary-in-the-middle (AiTM) sign-in proxies (ADR-0020). A proxy such as Evilginx serves the
// real Microsoft or Google sign-in page from its own host, so it carries the page's genuine
// bootstrap data, which hand-made look-alikes do not. Seen on a host that is not official, the
// page is a proxy. Pure checks are separated from the DOM so they can be unit-tested.
import type { Policy } from '@sbg/contracts';

export type ProxiedLogin = 'microsoft' | 'google';

/** Inline scripts looked at per page, and how far into each one the bootstrap must start. */
const MAX_SCRIPTS = 200;
const HEAD = 200;
const MAX_SCRIPT_CHARS = 2_000_000;

// The bootstrap must open the script (after an optional CDATA comment), not merely appear in it.
const CDATA = '//<![CDATA[';
const RE_MS_CONFIG = /^\$Config\s*=\s*\{/;
const RE_MSA_SERVER_DATA = /^var ServerData\s*=\s*\{/;
const RE_GOOGLE_WIZ = /^window\.WIZ_global_data\s*=\s*\{/;

function bootHead(script: string): string {
  const head = script.slice(0, HEAD).trimStart();
  return head.startsWith(CDATA) ? head.slice(CDATA.length).trimStart() : head;
}

/** Inline scripts that start with a known sign-in bootstrap; at most MAX_SCRIPTS are inspected. */
export function collectBootScripts(doc: Document): string[] {
  const found: string[] = [];
  for (const s of Array.from(doc.getElementsByTagName('script')).slice(0, MAX_SCRIPTS)) {
    if (s.hasAttribute('src')) continue;
    const text = s.textContent ?? '';
    const head = bootHead(text);
    if (RE_MS_CONFIG.test(head) || RE_MSA_SERVER_DATA.test(head) || RE_GOOGLE_WIZ.test(head)) found.push(text.slice(0, MAX_SCRIPT_CHARS));
  }
  return found;
}

export interface LoginFields {
  /** Google's account field (`#identifierId` / `name="identifier"`). */
  identifier: boolean;
  /** Google's password field (`name="Passwd"`). */
  password: boolean;
}

export function collectLoginFields(doc: Document): LoginFields {
  return {
    identifier: doc.querySelector('#identifierId, input[name="identifier"]') !== null,
    password: doc.querySelector('input[name="Passwd"]') !== null,
  };
}

export function detectProxiedLogin(scripts: readonly string[], fields: LoginFields): ProxiedLogin | undefined {
  for (const s of scripts) {
    const head = bootHead(s);
    if (RE_MS_CONFIG.test(head) && s.includes('"urlPost"') && s.includes('"sFTName"')) return 'microsoft';
    if (RE_MSA_SERVER_DATA.test(head) && s.includes('"urlPost"') && s.includes('"sFTTag"')) return 'microsoft';
    if (RE_GOOGLE_WIZ.test(head) && (fields.identifier || fields.password)) return 'google';
  }
  return undefined;
}

/** Absent means block (ADR-0020), the default every extension version accepts. */
export function aitmAction(policy: Policy): 'warn' | 'block' {
  return policy.phishing.aitm ?? 'block';
}
