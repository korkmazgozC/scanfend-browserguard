// Pure DLP decision logic (no DOM), unit-tested separately.
import { strictestAction, type Action, type DataType, type Policy } from '@sbg/contracts';
import { scan, type Counts, type Match } from '@sbg/detectors-tr';

export interface Evaluation {
  action: Action;
  counts: Counts;
  matches: Match[];
  truncated: boolean;
  /** The text was longer than DLP_MAX_CHARS; the action already includes the policy's oversize rule. */
  oversize: boolean;
}

/** Full-text scan limit. Linear detectors scan 5 MB in ~35 ms; above this the policy decides. */
export const DLP_MAX_CHARS = 5_000_000;

export const TEXT_FILE_EXT = new Set(['txt', 'csv', 'json', 'md']);
export const MAX_TEXT_FILE_BYTES = 2 * 1024 * 1024;

export function detectedTypes(counts: Counts): DataType[] {
  return (Object.keys(counts) as DataType[]).filter((k) => (counts[k] ?? 0) > 0);
}

/** Values the user may approve in one page before the oldest approvals are forgotten. */
export const MAX_APPROVED_VALUES = 500;

/** A detected value as a key: its type and its characters without spaces, dashes or case. */
function valueKey(text: string, m: Match): string {
  return `${m.type}:${text.slice(m.start, m.end).replace(/[\s-]/g, '').toLowerCase()}`;
}

/**
 * Remembers the values the user approved (warn + reason). Kept only in the content script's
 * memory: an approval covers those values, never other values of the same type (code review).
 */
export function approveValues(approved: ReadonlySet<string>, text: string, matches: readonly Match[]): Set<string> {
  const next = new Set(approved);
  for (const m of matches) {
    const k = valueKey(text, m);
    next.delete(k); // re-insert as the newest
    next.add(k);
  }
  while (next.size > MAX_APPROVED_VALUES) {
    const oldest = next.values().next().value;
    if (oldest === undefined) break;
    next.delete(oldest);
  }
  return next;
}

/** True when every detected value was approved before. */
export function allApproved(text: string, matches: readonly Match[], approved: ReadonlySet<string>): boolean {
  return matches.every((m) => approved.has(valueKey(text, m)));
}

export function addCounts(a: Counts, b: Counts): Counts {
  const out: Counts = { ...a };
  for (const k of detectedTypes(b)) out[k] = (out[k] ?? 0) + (b[k] ?? 0);
  return out;
}

/**
 * Returns undefined when nothing is detected or DLP is off. Text over DLP_MAX_CHARS cannot be
 * fully checked: the policy's `dlp.oversize` (default block) applies even if the scanned part is
 * clean, and `mask` is escalated to `block` because masking would let the unscanned tail through.
 */
export type DlpSiteKind = 'ai' | 'messaging';

/** The policy DLP applies on a site kind: messaging apps use the AI rules unless `dlp.messaging` is off. */
export function dlpPolicyFor(policy: Policy, kind: DlpSiteKind): Policy {
  if (kind === 'ai' || policy.dlp.messaging !== false) return policy;
  return { ...policy, dlp: { ...policy.dlp, enabled: false } };
}

export function evaluate(text: string, policy: Policy): Evaluation | undefined {
  if (!policy.dlp.enabled || text.length === 0) return undefined;
  const r = scan(text, { maxChars: DLP_MAX_CHARS });
  const types = detectedTypes(r.counts);
  if (!r.truncated) {
    if (types.length === 0) return undefined;
    return { action: strictestAction(policy, types), counts: r.counts, matches: r.matches, truncated: false, oversize: false };
  }
  const oversize: Action = policy.mode === 'monitor_only' ? 'monitor' : (policy.dlp.oversize ?? 'block');
  let action = stricter(strictestAction(policy, types), oversize);
  if (action === 'mask') action = 'block';
  return { action, counts: r.counts, matches: r.matches, truncated: true, oversize: true };
}

const RANK: Record<Action, number> = { monitor: 0, warn: 1, mask: 2, block: 3 };
export function stricter(a: Action, b: Action): Action {
  return RANK[b] > RANK[a] ? b : a;
}

/** "mask" for a file that cannot be rewritten (ADR-0019): the policy's choice, block by default. */
export function unmaskableAction(action: Action, policy: Policy): Action {
  return action === 'mask' ? (policy.dlp.unmaskableFiles ?? 'block') : action;
}

export function fileExt(name: string): string {
  const dot = name.lastIndexOf('.');
  // Letters and digits only: the extension is reported to the server (Event.fileMeta.ext).
  return dot >= 0 ? name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) : '';
}

export function isScannableFile(name: string, size: number): boolean {
  return TEXT_FILE_EXT.has(fileExt(name)) && size <= MAX_TEXT_FILE_BYTES;
}
