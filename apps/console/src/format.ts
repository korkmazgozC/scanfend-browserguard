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
  // A text DLP event without any data type is the 5 MB rule: the text could not be fully checked.
  const found = DATA_TYPES.some((t) => (e.counts?.[t] ?? 0) > 0);
  if (e.type === 'dlp' && !found && e.fileMeta === undefined) parts.push(translate(lang, 'detail_oversize'));
  if (e.fileMeta !== undefined) parts.push(translate(lang, 'detail_file', e.fileMeta.ext, e.fileMeta.sizeKb));
  if (e.overrideReason !== undefined) parts.push(translate(lang, 'detail_reason', e.overrideReason));
  if (e.extensionCount !== undefined) parts.push(translate(lang, 'detail_extensions', e.extensionCount));
  if (e.errorCode !== undefined) parts.push(translate(lang, 'detail_error', e.errorCode));
  return parts;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "5 dakika önce" / "5 minutes ago"; under a minute reads as "now". */
export function formatRelative(lang: Lang, iso: string, now: number): string {
  const diff = Date.parse(iso) - now;
  const rtf = new Intl.RelativeTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { numeric: 'auto' });
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return rtf.format(Math.trunc(diff / ms), unit);
  }
  return rtf.format(0, 'minute');
}

export function formatTime(lang: Lang, iso: string): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: 'Europe/Istanbul',
  }).format(new Date(iso));
}

/**
 * Last calendar day (Istanbul) of a period that ends at `iso` (exclusive): a plan set "until
 * 2027-12-01" ends at 2027-12-02 00:00 Istanbul and reads as 01.12.2027.
 */
export function formatLastDay(lang: Lang, iso: string): string {
  return new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'medium', timeZone: 'Europe/Istanbul' }).format(
    new Date(Date.parse(iso) - 1),
  );
}
