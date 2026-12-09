// ClickFix guard (PRD F6). Runs in the page's MAIN world at document_start, before any page code.
// Every primitive used after startup is captured now, so page code that later patches
// Reflect, RegExp, Blob, Selection, etc. cannot blind or bypass the checks. Wrappers are
// installed non-writable and non-configurable. No chrome.* APIs exist here.
import { MAX_HOOK_TEXT, boxIsReadable, commandVerdict, looksLikeClickfixInstructions, looksLikeHumanCheck, shownOnPage, type RegexTest } from '../shared/clickfix-patterns.js';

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
    // What a person can actually read in the window right now. innerText still lists text that
    // is off screen, transparent, tiny, in the background colour or under another element.
    const win = window;
    const createWalker = Document.prototype.createTreeWalker;
    const nextNode = TreeWalker.prototype.nextNode;
    const nodeValueGet = getDesc(Node.prototype, 'nodeValue')?.get;
    const parentElGet = getDesc(Node.prototype, 'parentElement')?.get;
    const nodeContains = Node.prototype.contains;
    const getStyle = win.getComputedStyle;
    const styleValue = CSSStyleDeclaration.prototype.getPropertyValue;
    const getRect = Element.prototype.getBoundingClientRect;
    const fromPoint = Document.prototype.elementFromPoint;
    const innerWGet = getDesc(win, 'innerWidth')?.get;
    const innerHGet = getDesc(win, 'innerHeight')?.get;
    const reExec = RegExp.prototype.exec;
    const toNumber = Number;
    const MapCtor = Map;
    const mapGet = Map.prototype.get;
    const mapSet = Map.prototype.set;
    const perfNow = Performance.prototype.now;
    const perf = performance;
    const now = (): number => apply(perfNow, perf, []) as number;
    // Computed colours are serialised as rgb(r, g, b) or rgba(r, g, b, a).
    const RE_RGB = /^rgb\((\d{1,3}), (\d{1,3}), (\d{1,3})\)$/;
    const RE_RGBA = /^rgba\((\d{1,3}), (\d{1,3}), (\d{1,3}), ([\d.]{1,12})\)$/;
    const MAX_NODES = 40_000;
    const BUDGET_MS = 300;
    type Rgba = readonly [number, number, number, number];
    const colour = (v: string): Rgba | undefined => {
      const m = (apply(reExec, RE_RGB, [v]) ?? apply(reExec, RE_RGBA, [v])) as RegExpExecArray | null;
      if (m === null) return undefined;
      const a = m[4] === undefined ? 1 : toNumber(m[4]);
      return [toNumber(m[1]), toNumber(m[2]), toNumber(m[3]), a];
    };
    const css = (el: Element, name: string): string => apply(styleValue, apply(getStyle, win, [el]) as CSSStyleDeclaration, [name]) as string;
    const px = (v: string): number => {
      const n = parseFloat(v);
      return n === n ? n : 0;
    };
    const parentOf = (n: Node): Element | null => (parentElGet ? (apply(parentElGet, n, []) as Element | null) : null);
    const diff = (a: number, b: number): number => (a > b ? a - b : b - a);

    /** Undefined means the budget ran out: the caller treats the command as not shown. */
    const readableText = (): string | undefined => {
      const body = bodyGet ? (apply(bodyGet, ownDoc, []) as HTMLElement | null) : null;
      if (!body || !nodeValueGet || !innerWGet || !innerHGet) return '';
      const vw = apply(innerWGet, win, []) as number;
      const vh = apply(innerHGet, win, []) as number;
      const started = now();
      // Box facts are inherited: an element inside a hidden, faded or collapsed box is not shown.
      const boxes = new MapCtor<Element, boolean>();
      const boxShown = (el: Element, depth: number): boolean => {
        const known = apply(mapGet, boxes, [el]) as boolean | undefined;
        if (known !== undefined) return known;
        let ok = true;
        const up = parentOf(el);
        if (up !== null && depth < 60 && !boxShown(up, depth + 1)) ok = false;
        if (ok) {
          if (css(el, 'display') === 'none' || css(el, 'content-visibility') === 'hidden' || px(css(el, 'opacity')) < 0.25) ok = false;
          else if (css(el, 'overflow-x') !== 'visible' || css(el, 'overflow-y') !== 'visible' || css(el, 'clip-path') !== 'none') {
            const r = apply(getRect, el, []) as DOMRect;
            if (r.width < 3 || r.height < 3 || css(el, 'clip-path') !== 'none') ok = false;
          }
        }
        apply(mapSet, boxes, [el, ok]);
        return ok;
      };
      const background = (el: Element): Rgba | undefined => {
        let at: Element | null = el;
        for (let i = 0; at !== null && i < 60; i++) {
          if (css(at, 'background-image') !== 'none') return undefined;
          const c = colour(css(at, 'background-color'));
          if (c === undefined) return undefined;
          if (c[3] >= 0.5) return c;
          at = parentOf(at);
        }
        return [255, 255, 255, 1];
      };
      const texts = new MapCtor<Element, boolean>();
      const textShown = (el: Element): boolean => {
        const known = apply(mapGet, texts, [el]) as boolean | undefined;
        if (known !== undefined) return known;
        let ok = false;
        const r = apply(getRect, el, []) as DOMRect;
        const visibility = css(el, 'visibility');
        if (visibility === 'visible' && boxShown(el, 0)) {
          const fg = colour(css(el, 'color'));
          const bg = fg === undefined ? undefined : background(el);
          const contrast = fg === undefined || bg === undefined ? undefined : Math.max(diff(fg[0], bg[0]), diff(fg[1], bg[1]), diff(fg[2], bg[2]));
          ok = boxIsReadable({
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            viewportWidth: vw,
            viewportHeight: vh,
            fontSize: px(css(el, 'font-size')),
            textIndent: px(css(el, 'text-indent')),
            contrast,
            alpha: fg === undefined ? 1 : fg[3],
          });
          if (ok) {
            // Something else drawn over the middle of the visible part hides it as well.
            const x = (Math.max(r.left, 0) + Math.min(r.right, vw)) / 2;
            const y = (Math.max(r.top, 0) + Math.min(r.bottom, vh)) / 2;
            const hit = apply(fromPoint, ownDoc, [x, y]) as Element | null;
            if (hit !== null && hit !== el && !(apply(nodeContains, el, [hit]) as boolean) && !(apply(nodeContains, hit, [el]) as boolean)) ok = false;
          }
        }
        apply(mapSet, texts, [el, ok]);
        return ok;
      };
      const walker = apply(createWalker, ownDoc, [body, 4]) as TreeWalker; // NodeFilter.SHOW_TEXT
      let out = '';
      for (let i = 0; i < MAX_NODES; i++) {
        const node = apply(nextNode, walker, []) as Node | null;
        if (node === null) return out;
        if ((i & 63) === 63 && now() - started > BUDGET_MS) return undefined;
        const el = parentOf(node);
        if (el !== null && textShown(el)) out += `${(apply(nodeValueGet, node, []) as string | null) ?? ''}`;
      }
      return undefined;
    };
    /**
     * Attack hallmarks are always stopped. A download-and-run command is what real installers
     * look like, so it is stopped only when the user cannot read it in the window, or when the
     * page asks for a human check or walks the user through pasting it into the Run dialog.
     */
    const bad = (s: string): boolean => {
      const verdict = commandVerdict(s, test);
      if (verdict === 'none') return false;
      if (verdict === 'strong') return true;
      const all = pageText();
      if (!shownOnPage(s, all, find) || looksLikeClickfixInstructions(all, test) || looksLikeHumanCheck(all, test)) return true;
      try {
        const readable = readableText();
        return readable === undefined || !shownOnPage(s, readable, find);
      } catch {
        return false; // fail open: the page printed the command and measuring it failed
      }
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
