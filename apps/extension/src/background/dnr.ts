// Blocklist enforcement (PRD F5) with declarativeNetRequest dynamic rules.
// Blocked main-frame navigations are then sent to our own blocked page by the service worker
// (chrome.tabs.update), which keeps web_accessible_resources empty (SECURITY.md §2).
import { getItem } from '../shared/storage.js';

const DOMAINS_PER_RULE = 1000;
const FIRST_RULE_ID = 1;

function normalizeDomain(d: string): string | undefined {
  const s = d.trim().toLowerCase().replace(/\.$/, '');
  return /^[a-z0-9.-]{1,253}$/.test(s) && s.includes('.') ? s : undefined;
}

export function buildRules(domains: readonly string[]): chrome.declarativeNetRequest.Rule[] {
  const clean = [...new Set(domains.map(normalizeDomain).filter((d): d is string => d !== undefined))];
  const rules: chrome.declarativeNetRequest.Rule[] = [];
  for (let i = 0; i < clean.length; i += DOMAINS_PER_RULE) {
    rules.push({
      id: FIRST_RULE_ID + rules.length,
      priority: 1,
      // String values, not the chrome.declarativeNetRequest enums: Firefox does not expose those
      // objects (ADR-0022), and the values are the same everywhere.
      action: { type: 'block' as chrome.declarativeNetRequest.RuleActionType },
      condition: {
        requestDomains: clean.slice(i, i + DOMAINS_PER_RULE),
        resourceTypes: ['main_frame', 'sub_frame'] as chrome.declarativeNetRequest.ResourceType[],
      },
    });
  }
  return rules;
}

export async function applyBlocklist(domains: readonly string[]): Promise<void> {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((r) => r.id),
    addRules: buildRules(domains),
  });
}

export async function hasBlockRules(): Promise<boolean> {
  return (await chrome.declarativeNetRequest.getDynamicRules()).length > 0;
}

/** Returns the blocklisted domain matching `host` (exact or parent), if any. */
export function matchBlocked(host: string, blocked: ReadonlySet<string>): string | undefined {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const candidate = labels.slice(i).join('.');
    if (blocked.has(candidate)) return candidate;
  }
  return undefined;
}

let cache: { version: string; set: Set<string> } | undefined;
export async function blockedDomainFor(host: string): Promise<string | undefined> {
  const list = await getItem('blocklist');
  if (!list) return undefined;
  if (cache?.version !== list.version) cache = { version: list.version, set: new Set(list.domains.map((d) => d.toLowerCase())) };
  return matchBlocked(host, cache.set);
}
