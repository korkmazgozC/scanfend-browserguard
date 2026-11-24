import { createHash } from 'node:crypto';

/** Strong ETag value (without quotes) over a canonical JSON string. */
export function computeEtag(canonicalJson: string): string {
  return createHash('sha256').update(canonicalJson, 'utf8').digest('hex').slice(0, 32);
}

/** RFC 9110 If-None-Match evaluation; accepts quoted/unquoted and weak (W/) entity tags. */
export function ifNoneMatchHits(header: string | string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const raw = Array.isArray(header) ? header.join(',') : header;
  for (const part of raw.split(',')) {
    const tag = part.trim().replace(/^W\//, '').replace(/^"(.*)"$/, '$1');
    if (tag === '*' || tag === etag) return true;
  }
  return false;
}

/** Deterministic JSON: object keys sorted recursively. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    // Object.fromEntries defines own properties, so a "__proto__" key cannot alter the prototype.
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}
