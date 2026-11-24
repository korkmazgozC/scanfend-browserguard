import type { DataType } from '@sbg/contracts';
import en from '../../locales/en.json';
import tr from '../../locales/tr.json';

interface Message {
  message: string;
  placeholders?: Record<string, { content: string }>;
}
type Messages = Record<string, Message | undefined>;

/**
 * Bundled copy of the messages. After an extension update or reload, content scripts left in open
 * tabs are orphaned: chrome.i18n throws ("Extension context invalidated") but the script keeps
 * protecting the page, so its cards fall back to these texts instead of showing raw keys.
 * Language: English for an English browser, otherwise Turkish (the manifest's default_locale).
 */
function bundled(key: string, subs: readonly string[] = []): string {
  const lang = typeof navigator !== 'undefined' && /^en(-|$)/i.test(navigator.language ?? '') ? (en as Messages) : (tr as Messages);
  const m = lang[key] ?? (tr as Messages)[key];
  if (!m) return key;
  const arg = (ref: string) => {
    const i = /^\$(\d)$/.exec(ref)?.[1];
    return i === undefined ? '' : (subs[Number(i) - 1] ?? '');
  };
  return m.message
    .replace(/\$([A-Za-z0-9_]+)\$/g, (_all, name: string) => {
      const ph = m.placeholders?.[name.toLowerCase()];
      return ph ? arg(ph.content) : '';
    })
    .replace(/\$\d/g, arg);
}

export function t(key: string, subs?: string[]): string {
  try {
    const s = chrome.i18n.getMessage(key, subs);
    if (s) return s;
  } catch {
    // orphaned content script (extension updated/reloaded): use the bundled copy
  }
  return bundled(key, subs);
}

/** "TC kimlik no (2), IBAN (1)" — counts only, never values. */
export function describeCounts(counts: Partial<Record<DataType, number>>): string {
  return Object.entries(counts)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([type, n]) => (type.endsWith('_bulk') ? t(`type_${type}`) : `${t(`type_${type}`)} (${String(n)})`))
    .join(', ');
}
