// The blocklist a device receives (ADR-0029): the tenant's own domains, all of them, plus global
// domains for the room that is left under the contract cap. Global entries that would block a
// protected host (never-block list, this server, the tenant's sign-in providers) are left out
// here as well, whatever is stored. The result is sorted, so its version (content hash) only
// changes when the content does.
//
// The version is also what the policy carries as phishing.blocklistVersion: the extension fetches
// the list again only when the two differ. Versions are cached briefly per tenant so that a
// policy poll does not read the whole list.
import { DEFAULT_POLICY, Policy, type Blocklist } from '@sbg/contracts';
import type { Store } from '../db/store.js';
import { computeEtag } from '../lib/etag.js';
import { isProtected } from './hostname.js';

/** Matches the Blocklist contract maximum. */
export const MAX_BLOCKLIST = 50_000;
export const VERSION_TTL_MS = 60_000;
const VERSION_CACHE_MAX = 10_000;

export interface BlocklistServiceOptions {
  store: Store;
  /** Hosts of this server (public origin); never blocked through the global list. */
  ownHosts?: readonly string[];
  now?: () => number;
  limit?: number;
}

/** Sign-in provider hosts of a stored policy; the defaults when it is missing or invalid. */
export function idpDomainsOf(storedPolicy: unknown): readonly string[] {
  const parsed = Policy.safeParse(storedPolicy);
  return (parsed.success ? parsed.data : DEFAULT_POLICY).password.idpDomains;
}

export class BlocklistService {
  private readonly versions = new Map<string, { version: string; at: number }>();
  private readonly now: () => number;
  private readonly limit: number;

  constructor(private readonly opts: BlocklistServiceOptions) {
    this.now = opts.now ?? Date.now;
    this.limit = opts.limit ?? MAX_BLOCKLIST;
  }

  /** The current list of a tenant. `idpDomains`: the tenant policy's sign-in provider hosts. */
  async get(tenantId: string, idpDomains: readonly string[]): Promise<Blocklist> {
    const parts = await this.opts.store.getBlocklist(tenantId, this.limit);
    const hosts = [...(this.opts.ownHosts ?? []), ...idpDomains];
    const domains = [...new Set([...parts.tenant, ...parts.global.filter((d) => !isProtected(d, { hosts }))])].sort().slice(0, this.limit);
    const version = computeEtag(domains.join('\n'));
    if (this.versions.size >= VERSION_CACHE_MAX) this.versions.clear();
    this.versions.set(tenantId, { version, at: this.now() });
    return { version, domains };
  }

  /** The list version, at most VERSION_TTL_MS old. */
  async version(tenantId: string, idpDomains: readonly string[]): Promise<string> {
    const hit = this.versions.get(tenantId);
    if (hit !== undefined && this.now() - hit.at < VERSION_TTL_MS) return hit.version;
    return (await this.get(tenantId, idpDomains)).version;
  }
}
