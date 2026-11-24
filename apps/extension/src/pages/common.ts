import { t } from '../shared/i18n.js';

/** Fills every [data-i18n] element via textContent (never HTML). */
export function applyI18n(root: ParentNode = document): void {
  document.documentElement.lang = chrome.i18n.getUILanguage().startsWith('tr') ? 'tr' : 'en';
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-i18n]'))) {
    const key = el.dataset.i18n;
    if (key) el.textContent = t(key);
  }
}
