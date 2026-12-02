// Text carried by a paste or a drop. Some apps put only rich text (text/html) on the clipboard;
// its visible text is scanned too (code review). The HTML is never parsed into a document: a
// small converter drops tags and decodes entities, and the result is only ever used as text.
import { DLP_MAX_CHARS } from './dlp-core.js';

const BREAK_TAGS = new Set(['br', 'p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'table']);
const CELL_TAGS = new Set(['td', 'th']);
// Elements skipped with their content, and how each one closes (fixed patterns, no input in them).
const SKIP_CLOSE = new Map<string, RegExp>([
  ['script', /<\/script/gi],
  ['style', /<\/style/gi],
  ['template', /<\/template/gi],
  ['noscript', /<\/noscript/gi],
]);
const NAMED = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', String.fromCharCode(0xa0)],
]);
const ENTITY = /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi;

function decodeEntities(text: string): string {
  // One pass: a decoded "&" never starts another entity.
  return text.replace(ENTITY, (whole, dec: string | undefined, hex: string | undefined, name: string | undefined) => {
    const code = dec !== undefined ? Number(dec) : hex !== undefined ? parseInt(hex, 16) : undefined;
    if (code !== undefined) return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    return NAMED.get((name ?? '').toLowerCase()) ?? whole;
  });
}

/** Visible text of an HTML fragment, for scanning and plain-text insertion only. */
export function htmlToText(html: string): string {
  let out = '';
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      out += decodeEntities(html.slice(i));
      break;
    }
    out += decodeEntities(html.slice(i, lt));
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    const tag = /^<\/?([a-z][a-z0-9]*)/i.exec(html.slice(lt, lt + 32));
    if (!tag) {
      out += '<'; // a stray "<" in text
      i = lt + 1;
      continue;
    }
    const gt = html.indexOf('>', lt);
    if (gt < 0) break; // unclosed tag at the end
    const name = (tag[1] ?? '').toLowerCase();
    const closing = html[lt + 1] === '/';
    i = gt + 1;
    const skipClose = closing ? undefined : SKIP_CLOSE.get(name);
    if (skipClose) {
      // Case-insensitive search from here; toLowerCase() could shift indexes (e.g. "İ").
      skipClose.lastIndex = i;
      const end = skipClose.exec(html);
      i = end ? end.index : html.length;
      continue;
    }
    if (BREAK_TAGS.has(name) && out.length > 0 && !out.endsWith('\n')) out += '\n';
    else if (CELL_TAGS.has(name) && !closing && out.length > 0 && !/\s$/.test(out)) out += ' ';
  }
  return out.trim();
}

export function transferText(data: Pick<DataTransfer, 'getData'>): string {
  const plain = data.getData('text/plain');
  if (plain) return plain;
  const html = data.getData('text/html');
  if (!html) return '';
  // Too large to convert cheaply: scan it as it is, so DLP_MAX_CHARS and the oversize rule apply.
  if (html.length > DLP_MAX_CHARS) return html;
  return htmlToText(html);
}
