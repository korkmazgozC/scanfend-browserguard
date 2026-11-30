// SSRF protection for SIEM targets (ADR-0021). The target host is resolved once, EVERY resolved
// address must be a public unicast address, and the connection is then pinned to that address
// (no second DNS lookup, so DNS rebinding cannot redirect it).
//
// SIEM_ALLOW_PRIVATE_NETWORKS=true (self-hosted installs with an on-premises SIEM) allows the
// private, loopback, link-local, CGNAT, ULA and documentation ranges. Unspecified, multicast,
// broadcast/reserved and cloud metadata addresses are refused even then.
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';

function list(entries: readonly [string, number, 'ipv4' | 'ipv6'][]): BlockList {
  const b = new BlockList();
  for (const [net, prefix, type] of entries) b.addSubnet(net, prefix, type);
  return b;
}

/** Never reachable, whatever the operator setting. */
const ALWAYS_BLOCKED = list([
  ['0.0.0.0', 8, 'ipv4'], // "this network", unspecified
  ['224.0.0.0', 4, 'ipv4'], // multicast
  ['240.0.0.0', 4, 'ipv4'], // reserved, limited broadcast
  ['169.254.169.254', 32, 'ipv4'], // cloud metadata (AWS, GCP, Azure, ...)
  ['100.100.100.200', 32, 'ipv4'], // cloud metadata (Alibaba)
  ['::', 128, 'ipv6'], // unspecified
  ['ff00::', 8, 'ipv6'], // multicast
  ['fd00:ec2::254', 128, 'ipv6'], // cloud metadata (AWS IPv6)
  ['::ffff:a9fe:a9fe', 128, 'ipv6'], // 169.254.169.254, IPv4-mapped
]);

/** Allowed only with SIEM_ALLOW_PRIVATE_NETWORKS=true. */
const PRIVATE = list([
  ['10.0.0.0', 8, 'ipv4'],
  ['100.64.0.0', 10, 'ipv4'], // CGNAT
  ['127.0.0.0', 8, 'ipv4'], // loopback
  ['169.254.0.0', 16, 'ipv4'], // link-local
  ['172.16.0.0', 12, 'ipv4'],
  ['192.0.0.0', 24, 'ipv4'], // IETF protocol assignments
  ['192.0.2.0', 24, 'ipv4'], // documentation
  ['192.168.0.0', 16, 'ipv4'],
  ['198.18.0.0', 15, 'ipv4'], // benchmarking
  ['198.51.100.0', 24, 'ipv4'], // documentation
  ['203.0.113.0', 24, 'ipv4'], // documentation
  ['::1', 128, 'ipv6'], // loopback
  // IPv4-mapped addresses (::ffff:a.b.c.d, ::ffff:7f00:1) need no entry: node:net BlockList
  // matches them against the IPv4 rules (and an ipv6 rule for ::ffff:0:0/96 would match ALL IPv4).
  ['64:ff9b::', 96, 'ipv6'], // NAT64
  ['64:ff9b:1::', 48, 'ipv6'], // local NAT64
  ['100::', 64, 'ipv6'], // discard
  ['2001::', 23, 'ipv6'], // IETF protocol assignments (incl. Teredo)
  ['2001:db8::', 32, 'ipv6'], // documentation
  ['2002::', 16, 'ipv6'], // 6to4 (can embed any IPv4 address)
  ['fc00::', 7, 'ipv6'], // ULA
  ['fe80::', 10, 'ipv6'], // link-local
  ['fec0::', 10, 'ipv6'], // site-local (deprecated)
]);

const MAPPED_PREFIX = '::ffff:';

/** True when a connection to this literal address is permitted. Non-IP input is never allowed. */
export function isAllowedAddress(address: string, allowPrivate: boolean): boolean {
  // Dotted IPv4-mapped form (::ffff:a.b.c.d) is checked as the IPv4 address it carries.
  const mapped = address.toLowerCase().startsWith(MAPPED_PREFIX) ? address.slice(MAPPED_PREFIX.length) : null;
  if (mapped !== null && isIP(mapped) === 4) return isAllowedAddress(mapped, allowPrivate);
  const family = isIP(address);
  if (family === 0) return false;
  const type = family === 4 ? 'ipv4' : 'ipv6';
  if (ALWAYS_BLOCKED.check(address, type)) return false;
  return allowPrivate || !PRIVATE.check(address, type);
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type Resolver = (host: string) => Promise<ResolvedAddress[]>;

export const systemResolver: Resolver = async (host) => {
  const all = await dnsLookup(host, { all: true, verbatim: true });
  return all.filter((a): a is ResolvedAddress => a.family === 4 || a.family === 6);
};

export type ResolveResult = { ok: true; target: ResolvedAddress } | { ok: false; code: 'dns_failed' | 'address_blocked' };

/** Resolves the host once; refuses if ANY address is not allowed (conservative against mixed answers). */
export async function resolveTarget(host: string, allowPrivate: boolean, resolver: Resolver): Promise<ResolveResult> {
  const literal = isIP(host);
  if (literal !== 0) {
    return isAllowedAddress(host, allowPrivate) ? { ok: true, target: { address: host, family: literal === 4 ? 4 : 6 } } : { ok: false, code: 'address_blocked' };
  }
  let addresses: ResolvedAddress[];
  try {
    addresses = await resolver(host);
  } catch {
    return { ok: false, code: 'dns_failed' };
  }
  const first = addresses[0];
  if (first === undefined) return { ok: false, code: 'dns_failed' };
  if (!addresses.every((a) => isAllowedAddress(a.address, allowPrivate))) return { ok: false, code: 'address_blocked' };
  return { ok: true, target: first };
}

/** A lookup() that always answers with the already validated address (connection pinning). */
export function pinnedLookup(target: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all === true) callback(null, [{ address: target.address, family: target.family }]);
    else callback(null, target.address, target.family);
  };
}
