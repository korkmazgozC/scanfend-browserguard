// Helpers for reading from / writing plain text into page editors. Writes go through
// execCommand('insertText') (text only, never HTML) so frameworks see a normal input event.

export type Editable = HTMLTextAreaElement | HTMLInputElement | HTMLElement;

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel']);
const CE_SELECTOR = '[contenteditable=""],[contenteditable="true"],[contenteditable="plaintext-only"]';

export function editableFrom(target: EventTarget | null): Editable | undefined {
  if (!(target instanceof Element)) return undefined;
  if (target instanceof HTMLTextAreaElement) return target;
  if (target instanceof HTMLInputElement) return TEXT_INPUT_TYPES.has(target.type) ? target : undefined;
  const ce = target.closest(CE_SELECTOR);
  return ce instanceof HTMLElement ? ce : undefined;
}

function isField(el: Editable): el is HTMLTextAreaElement | HTMLInputElement {
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
}

export function readText(el: Editable): string {
  return isField(el) ? el.value : el.innerText;
}

export interface SavedSelection {
  start?: number;
  end?: number;
  range?: Range;
}

export function saveSelection(el: Editable): SavedSelection {
  if (isField(el)) return { start: el.selectionStart ?? el.value.length, end: el.selectionEnd ?? el.value.length };
  const sel = document.getSelection();
  return sel && sel.rangeCount > 0 ? { range: sel.getRangeAt(0).cloneRange() } : {};
}

function restoreSelection(el: Editable, saved: SavedSelection): void {
  if (isField(el)) {
    if (saved.start !== undefined && saved.end !== undefined) el.setSelectionRange(saved.start, saved.end);
    return;
  }
  const sel = document.getSelection();
  if (saved.range && sel) {
    sel.removeAllRanges();
    sel.addRange(saved.range);
  }
}

function setFieldValue(el: HTMLTextAreaElement | HTMLInputElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** Inserts plain text at the (saved) caret. */
export function insertText(el: Editable, text: string, saved?: SavedSelection): void {
  el.focus();
  if (saved) restoreSelection(el, saved);
  if (document.execCommand('insertText', false, text)) return;
  if (isField(el)) {
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    setFieldValue(el, el.value.slice(0, start) + text + el.value.slice(end));
  } else {
    el.append(document.createTextNode(text));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/** Replaces the whole editor content with plain text. */
export function replaceAll(el: Editable, text: string): void {
  el.focus();
  if (isField(el)) {
    el.select();
  } else {
    const sel = document.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    sel?.removeAllRanges();
    sel?.addRange(range);
  }
  if (document.execCommand('insertText', false, text)) return;
  if (isField(el)) setFieldValue(el, text);
  else {
    el.textContent = text;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
