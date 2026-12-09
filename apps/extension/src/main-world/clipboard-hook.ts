// ClickFix guard (PRD F6). Runs in the page's MAIN world at document_start, before any page code.
// Every primitive used after startup is captured now, so page code that later patches
// Reflect, RegExp, Blob, Selection, etc. cannot blind or bypass the checks. Wrappers are
// installed non-writable and non-configurable. No chrome.* APIs exist here.
import { MAX_HOOK_TEXT, commandVerdict, looksLikeClickfixInstructions, shownOnPage, type RegexTest } from '../shared/clickfix-patterns.js';

/**
 * Where block notifications go. A frame without a URL of its own (about:blank, about:srcdoc,
 * blob:, or an empty window.open popup) has no content-script bridge and is usually hidden, so
 * the notification climbs to the nearest same-origin ancestor (or opener) that has a real URL:
 * the page the user sees shows the card and records the event. Cross-origin access throws and
 * stops the climb. Resolved once at document_start, before page code runs in this frame.
 */
function notifyTarget(): Document {
  let target = document;
  try {
    let w: Window = window;
    for (let i = 0; i < 8; i++) {
      const scheme = w.location.protocol;
      if (scheme !== 'about:' && scheme !== 'blob:') break;
      const up = (w.parent !== w ? w.parent : (w.opener as Window | null)) ?? undefined;
      if (up === undefined || up === w) break;
      target = up.document; // throws for a cross-origin ancestor
      w = up;
    }
  } catch {
    /* keep the last reachable document */
  }
  return target;
}

(() => {
  try {
    const apply = Reflect.apply;
    const defineProperty = Object.defineProperty;
    const getDesc = Object.getOwnPropertyDescriptor;
    const reTest = RegExp.prototype.test;
    const test: RegexTest = (re, s) => apply(reTest, re, [s]) as boolean;
    const strToLower = String.prototype.toLowerCase;
    const strSlice = String.prototype.slice;
    const PromiseCtor = Promise;
    const resolved = (): Promise<void> => new PromiseCtor<void>((r) => r());
    const dispatch = EventTarget.prototype.dispatchEvent;
    const CustomEventCtor = CustomEvent;
    const doc = notifyTarget();
    const blobText = Blob.prototype.text;
    const arrayFrom = Array.from;

    // Detail is "<kind>\n<blocked text>" (a string: objects do not cross worlds). The isolated world
    // only uses the text for the user's own "copy anyway" in warn mode (ADR-0008); it never leaves
    // the device. One extra character marks text that was too long to offer.
    const notify = (kind: string, text: string): void => {
      try {
        const detail = `${kind}\n${apply(strSlice, text, [0, MAX_HOOK_TEXT + 1]) as string}`;
        apply(dispatch, doc, [new CustomEventCtor('__sbg_cf', { detail })]);
      } catch {
        /* ignore */
      }
    };
    const toStr = (v: unknown): string => `${v as string}`; // coerce ONCE; reuse the primitive
    // What this frame shows the user right now, read through getters captured before page code ran.
    const ownDoc = document;
    const bodyGet = getDesc(Document.prototype, 'body')?.get;
    const innerTextGet = getDesc(HTMLElement.prototype, 'innerText')?.get;
    const strIndexOf = String.prototype.indexOf;
    const find = (haystack: string, needle: string): boolean => (apply(strIndexOf, haystack, [needle]) as number) >= 0;
    const pageText = (): string => {
      try {
        const body = bodyGet ? (apply(bodyGet, ownDoc, []) as HTMLElement | null) : null;
        return body && innerTextGet ? (apply(innerTextGet, body, []) as string) : '';
      } catch {
        return '';
      }
    };
    /**
     * Attack hallmarks are always stopped. A download-and-run command is what real installers
     * look like, so it is stopped only when the page does not show it to the user, or when the
     * page walks the user through pasting it into the Run dialog.
     */
    const bad = (s: string): boolean => {
      const verdict = commandVerdict(s, test);
      if (verdict === 'none') return false;
      if (verdict === 'strong') return true;
      const shown = pageText();
      return !shownOnPage(s, shown, find) || looksLikeClickfixInstructions(shown, test);
    };
    const lock = (target: object, name: string, value: unknown): void => {
      const d = getDesc(target, name);
      defineProperty(target, name, { value, writable: false, configurable: false, enumerable: d?.enumerable ?? false });
    };

    // navigator.clipboard.writeText
    if (typeof Clipboard !== 'undefined') {
      const writeText = Clipboard.prototype.writeText;
      const write = Clipboard.prototype.write;
      const typesGet = typeof ClipboardItem !== 'undefined' ? getDesc(ClipboardItem.prototype, 'types')?.get : undefined;
      const getType = typeof ClipboardItem !== 'undefined' ? ClipboardItem.prototype.getType : undefined;

      lock(Clipboard.prototype, 'writeText', function (this: Clipboard, data: unknown): Promise<void> {
        const s = toStr(data);
        if (bad(s)) {
          notify('writeText', s);
          return resolved(); // pretend success: the page gets no signal
        }
        return apply(writeText, this, [s]) as Promise<void>;
      });

      lock(Clipboard.prototype, 'write', async function (this: Clipboard, items: ClipboardItems): Promise<void> {
        const list = apply(arrayFrom, Array, [items]) as ClipboardItem[];
        if (typesGet && getType) {
          for (let i = 0; i < list.length; i++) {
            const item = list[i];
            if (item === undefined) continue;
            const types = apply(typesGet, item, []) as readonly string[];
            for (let j = 0; j < types.length; j++) {
              const type = types[j];
              if (type === undefined) continue;
              const lower = apply(strToLower, type, []) as string;
              if (lower !== 'text/plain' && lower !== 'text/html') continue;
              const blob = (await apply(getType, item, [type])) as Blob;
              const text = (await apply(blobText, blob, [])) as string;
              if (bad(text)) {
                notify('write', text);
                return;
              }
            }
          }
        }
        return apply(write, this, [list]) as Promise<void>;
      });
    }

    // DataTransfer.setData — used from 'copy' event handlers.
    const setData = DataTransfer.prototype.setData;
    lock(DataTransfer.prototype, 'setData', function (this: DataTransfer, format: unknown, data: unknown): void {
      const f = toStr(format);
      const s = toStr(data);
      const kind = apply(strSlice, apply(strToLower, f, []), [0, 4]) as string;
      if ((kind === 'text' || kind === 'html') && bad(s)) {
        notify('setData', s);
        return;
      }
      apply(setData, this, [f, s]);
    });

    // document.execCommand('copy') of a (usually hidden) selected textarea.
    const execCommand = Document.prototype.execCommand;
    const activeGet = getDesc(Document.prototype, 'activeElement')?.get;
    const getSelection = Document.prototype.getSelection;
    const selToString = Selection.prototype.toString;
    const taValue = getDesc(HTMLTextAreaElement.prototype, 'value')?.get;
    const taStart = getDesc(HTMLTextAreaElement.prototype, 'selectionStart')?.get;
    const taEnd = getDesc(HTMLTextAreaElement.prototype, 'selectionEnd')?.get;
    const inValue = getDesc(HTMLInputElement.prototype, 'value')?.get;
    const inStart = getDesc(HTMLInputElement.prototype, 'selectionStart')?.get;
    const inEnd = getDesc(HTMLInputElement.prototype, 'selectionEnd')?.get;
    const TA = HTMLTextAreaElement;
    const IN = HTMLInputElement;

    const fieldSelection = (el: Element, v?: () => unknown, a?: () => unknown, b?: () => unknown): string => {
      if (!v || !a || !b) return '';
      const value = apply(v, el, []) as string;
      const start = (apply(a, el, []) as number | null) ?? 0;
      const end = (apply(b, el, []) as number | null) ?? value.length;
      return apply(strSlice, value, [start, end]) as string;
    };
    const selectedText = (d: Document): string => {
      const active = activeGet ? (apply(activeGet, d, []) as Element | null) : null;
      if (active instanceof TA) return fieldSelection(active, taValue, taStart, taEnd);
      if (active instanceof IN) {
        try {
          return fieldSelection(active, inValue, inStart, inEnd);
        } catch {
          return ''; // input types without selection support throw
        }
      }
      const sel = apply(getSelection, d, []) as Selection | null;
      return sel ? (apply(selToString, sel, []) as string) : '';
    };

    lock(Document.prototype, 'execCommand', function (this: Document, ...args: unknown[]): boolean {
      const cmd = apply(strToLower, toStr(args[0]), []) as string;
      const selected = cmd === 'copy' || cmd === 'cut' ? selectedText(this) : '';
      if (selected !== '' && bad(selected)) {
        notify('execCommand', selected);
        return false;
      }
      return apply(execCommand, this, args) as boolean;
    });
  } catch {
    // Fail open: never break the page.
  }
})();
