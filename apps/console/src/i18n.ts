import en from '../locales/en.json';
import tr from '../locales/tr.json';

export type MessageKey = keyof typeof tr;
export type Lang = 'tr' | 'en';

const CATALOGS: Record<Lang, Record<MessageKey, string>> = { tr, en };

export function detectLang(navigatorLanguage: string | undefined): Lang {
  return navigatorLanguage?.toLowerCase().startsWith('en') === true ? 'en' : 'tr';
}

/** Plain-text message with positional {0}, {1} substitutions (values are never parsed as markup). */
export function translate(lang: Lang, key: MessageKey, ...subs: (string | number)[]): string {
  const template = CATALOGS[lang][key];
  return template.replace(/\{(\d)\}/g, (_m, i: string) => String(subs[Number(i)] ?? ''));
}

export function hasKey(key: string): key is MessageKey {
  return Object.hasOwn(tr, key);
}
