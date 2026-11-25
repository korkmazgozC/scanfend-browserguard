// Shared helpers for the site fixtures (bundled by the e2e harness, run in the page).
// Each fixture rebuilds a site's prompt composer as seen on the live site (see the header of each
// file), with the same editor library, and records what the SITE would send: the text is read from
// the editor's own state (ProseMirror doc, Quill delta, Lexical state, React state), not the DOM.

export interface SiteState {
  /** Prompts the site sent. */
  sent: string[];
  /** Text of files the site received through its file input. */
  files: string[];
}

declare global {
  interface Window {
    __site: SiteState;
  }
}

export const state: SiteState = { sent: [], files: [] };
window.__site = state;

type Kid = Node | string;

/** Builds an element with attributes (any tag, including custom elements); never parses HTML. */
export function h(tag: string, attrs: Record<string, string> = {}, ...kids: Kid[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) el.append(k);
  return el;
}

/** Records a send; empty prompts are not sent (as on the live sites). */
export function record(text: string): boolean {
  const t = text.trim();
  if (t === '') return false;
  state.sent.push(t);
  return true;
}

/** Hidden file input as the sites use it (opened by an attach button). */
export function fileInput(attrs: Record<string, string> = {}): HTMLInputElement {
  const input = h('input', { type: 'file', hidden: '', multiple: '', ...attrs }) as HTMLInputElement;
  input.addEventListener('change', () => {
    for (const f of Array.from(input.files ?? [])) void f.text().then((t) => state.files.push(t));
  });
  return input;
}

export function attachButton(label: string, input: HTMLInputElement, tag = 'button'): HTMLElement {
  const btn = h(tag, tag === 'button' ? { type: 'button', 'aria-label': label } : { role: 'button', tabindex: '0', 'aria-label': label });
  btn.addEventListener('click', () => input.click());
  return btn;
}
