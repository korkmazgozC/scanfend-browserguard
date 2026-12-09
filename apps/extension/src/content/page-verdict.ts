// The phishing decision for one page (PRD F5, F11, F16), separated from the warning UI so that
// the same code path can be measured against the page corpus (test/corpus, docs/TESPIT-OLCUMU.md).
import type { Policy } from '@sbg/contracts';
import { type TrBrandMatch, matchTrBrand } from '../shared/tr-brands.js';
import { type ProxiedLogin, collectBootScripts, collectLoginFields, detectProxiedLogin } from './aitm.js';
import { PHISHING_THRESHOLD, collectSignals, collectTrSignals, isOfficialHost, scoreLookalike } from './phishing.js';

export type PageVerdict =
  | { kind: 'aitm'; brand: ProxiedLogin }
  | { kind: 'lookalike' }
  | { kind: 'tr'; match: TrBrandMatch };

/** Undefined when the page looks fine, is on an official host, or phishing checks are off. */
export function pageVerdict(doc: Document, host: string, policy: Policy): PageVerdict | undefined {
  if (!policy.phishing.enabled) return undefined;
  if (isOfficialHost(host, [...policy.password.idpDomains, ...policy.password.allowDomains])) return undefined;
  // ADR-0020: the genuine page on this host is an AiTM proxy; checked before look-alikes.
  const proxied = detectProxiedLogin(collectBootScripts(doc), collectLoginFields(doc));
  if (proxied) return { kind: 'aitm', brand: proxied };
  if (scoreLookalike(collectSignals(doc, host)) >= PHISHING_THRESHOLD) return { kind: 'lookalike' };
  const tr = collectTrSignals(doc, host); // ADR-0010: Turkish brands
  const match = tr ? matchTrBrand(tr) : undefined;
  return match ? { kind: 'tr', match } : undefined;
}
