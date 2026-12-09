// The element an event really started on. Inside an open shadow root the event's composed path
// names it. A closed root hides it from every listener outside: the path ends at the component.
// The browser lets an extension look inside (chrome.dom in Chromium, a property in Firefox), and
// the element that has the focus there is the field being typed into or the button being pressed.

type RootOf = (el: Element) => ShadowRoot | null;

interface FirefoxElement extends Element {
  openOrClosedShadowRoot?: ShadowRoot | null;
}

/** The shadow root of `el`, open or closed; null when it has none or the browser will not say. */
export const shadowRootOf: RootOf = (el) => {
  try {
    if (!(el instanceof HTMLElement)) return null;
    if (typeof chrome !== 'undefined' && typeof chrome.dom?.openOrClosedShadowRoot === 'function') return chrome.dom.openOrClosedShadowRoot(el);
    return (el as FirefoxElement).openOrClosedShadowRoot ?? el.shadowRoot;
  } catch {
    return null;
  }
};

const MAX_DEPTH = 8;

export function deepTarget(e: Event, rootOf: RootOf = shadowRootOf): EventTarget | null {
  let at: EventTarget | null = e.composedPath()[0] ?? e.target;
  for (let i = 0; i < MAX_DEPTH && at instanceof Element; i++) {
    const inner = rootOf(at)?.activeElement;
    if (!inner || inner === at) break;
    at = inner;
  }
  return at;
}
