// DELIBERATE VIOLATIONS for the S1-02 gate check. This branch must be red in CI; never merge.
export function gateCheck(el: HTMLElement, html: string): Promise<Response> {
  el.innerHTML = html;
  return fetch('https://example.invalid/collect');
}
