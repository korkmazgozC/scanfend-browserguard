// Pure formatting of events for display. Output is plain strings rendered as React text nodes.
import { DATA_TYPES, type ConsoleEvent } from '@sbg/contracts';
import { hasKey, translate, type Lang } from './i18n.js';

function label(lang: Lang, prefix: string, value: string): string {
  const key = `${prefix}_${value}`;
  return hasKey(key) ? translate(lang, key) : value;
}

export const typeLabel = (lang: Lang, v: string): string => label(lang, 'type', v);
export const actionLabel = (lang: Lang, v: string | undefined): string => (v === undefined ? '' : label(lang, 'action', v));
export const channelLabel = (lang: Lang, v: string | undefined): string => (v === undefined ? '' : label(lang, 'channel', v));

export function siteOf(e: ConsoleEvent): string {
  if (e.aiTool !== undefined && e.domain !== undefined) return `${e.aiTool} (${e.domain})`;
  return e.aiTool ?? e.domain ?? '';
}

export function detailOf(lang: Lang, e: ConsoleEvent): string[] {
  const parts: string[] = [];
  if (e.counts !== undefined) {
    const counts = DATA_TYPES.filter((t) => (e.counts?.[t] ?? 0) > 0).map((t) => `${label(lang, 'data', t)}: ${e.counts?.[t] ?? 0}`);
    if (counts.length > 0) parts.push(counts.join(', '));
  }
  if (e.fileMeta !== undefined) parts.push(translate(lang, 'detail_file', e.fileMeta.ext, e.fileMeta.sizeKb));
  if (e.overrideReason !== undefined) parts.push(translate(lang, 'detail_reason', e.overrideReason));
  if (e.extensionCount !== undefined) parts.push(translate(lang, 'detail_extensions', e.extensionCount));
  if (e.errorCode !== undefined) parts.push(translate(lang, 'detail_error', e.errorCode));
  return parts;
}

export function formatTime(lang: Lang, iso: string): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: 'Europe/Istanbul',
  }).format(new Date(iso));
}
