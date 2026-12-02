// Text carried by a paste or a drop. Some apps put only rich text (text/html) on the clipboard;
// its visible text is scanned too (code review). DOMParser builds an inert document: scripts do
// not run and nothing is loaded, and the result is read with textContent only.
import { DLP_MAX_CHARS } from './dlp-core.js';

export function transferText(data: Pick<DataTransfer, 'getData'>): string {
  const plain = data.getData('text/plain');
  if (plain) return plain;
  const html = data.getData('text/html');
  if (!html) return '';
  // Too large to parse cheaply: scan it as it is, so DLP_MAX_CHARS and the oversize rule apply.
  if (html.length > DLP_MAX_CHARS) return html;
  return new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '';
}
