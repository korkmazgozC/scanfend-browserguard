import type { DataType } from '@sbg/contracts';

export function t(key: string, subs?: string[]): string {
  try {
    return chrome.i18n.getMessage(key, subs) || key;
  } catch {
    return key;
  }
}

/** "TC kimlik no (2), IBAN (1)" — counts only, never values. */
export function describeCounts(counts: Partial<Record<DataType, number>>): string {
  return Object.entries(counts)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([type, n]) => (type.endsWith('_bulk') ? t(`type_${type}`) : `${t(`type_${type}`)} (${String(n)})`))
    .join(', ');
}
