// Receives block notifications from the MAIN-world clipboard hook and runs the second-layer
// instruction-text heuristic (PRD F6). The page can forge `__sbg_cf`; that only produces a
// (rate-limited) warning — it cannot weaken the hook itself (SECURITY.md §3).
// clickfix.action = 'warn' (ADR-0008): the hook still blocks the page's write; the card offers
// "copy anyway", and only the user's click on our closed-shadow card makes the extension copy it.
import { z } from 'zod';
import { MAX_HOOK_TEXT, looksLikeClickfixInstructions, mightContainPasteInstruction } from '../shared/clickfix-patterns.js';
import { t } from '../shared/i18n.js';
import { policyRef, reportError, sendEvent } from './bus.js';
import { showCard } from './ui/card.js';

const MAX_PER_MINUTE = 3;
const TEXT_SCAN_INTERVAL_MS = 1500;
const MAX_TEXT = 30_000;

const HookKind = z.enum(['writeText', 'write', 'setData', 'execCommand']);

export { MAX_HOOK_TEXT };

/** Parses the hook's "<kind>\n<text>" detail. `text` is omitted when empty or too long to offer. */
export function parseHookDetail(detail: unknown): { kind: z.infer<typeof HookKind>; text?: string } | undefined {
  if (typeof detail !== 'string') return undefined;
  const nl = detail.indexOf('\n');
  if (nl < 0) return undefined;
  const kind = HookKind.safeParse(detail.slice(0, nl));
  if (!kind.success) return undefined;
  const text = detail.slice(nl + 1);
  return text.length > 0 && text.length <= MAX_HOOK_TEXT ? { kind: kind.data, text } : { kind: kind.data };
}

export function createRateLimiter(max: number, windowMs: number, now: () => number = Date.now) {
  const hits: number[] = [];
  return () => {
    const ts = now();
    while (hits.length > 0 && ts - (hits[0] ?? ts) >= windowMs) hits.shift();
    if (hits.length >= max) return false;
    hits.push(ts);
    return true;
  };
}

export function installClickfixBridge(): void {
  const allow = createRateLimiter(MAX_PER_MINUTE, 60_000);
  let warnedText = false;

  document.addEventListener('__sbg_cf', (e) => {
    if (!policyRef.current.clickfix.enabled) return;
    const hit = e instanceof CustomEvent ? parseHookDetail(e.detail) : undefined;
    if (!hit || !allow()) return;
    const text = hit.text;
    if (policyRef.current.clickfix.action !== 'warn' || text === undefined) {
      sendEvent({ type: 'clickfix', action: 'block', channel: 'clipboard_write' });
      void showCard({ variant: 'block', title: t('clickfix_title'), body: t('clickfix_body') });
      return;
    }
    void showCard({ variant: 'warn', title: t('clickfix_title'), body: t('clickfix_warn_body'), proceedLabel: t('btn_copy_anyway') }).then(async (res) => {
      if (!res.proceed || !res.reason) {
        sendEvent({ type: 'clickfix', action: 'warn', channel: 'clipboard_write' });
        return;
      }
      // Our own copy, in the isolated world (the page's hooked prototypes are not involved).
      try {
        await navigator.clipboard.writeText(text);
        sendEvent({ type: 'clickfix', action: 'warn_override', channel: 'clipboard_write', overrideReason: res.reason });
      } catch {
        reportError('cf_copy');
      }
    });
  });

  let scheduled = false;
  const scanText = () => {
    scheduled = false;
    if (warnedText || !policyRef.current.clickfix.enabled || !document.body) return;
    // Cheap pre-filter on textContent (no layout) before the layout-dependent innerText.
    if (!mightContainPasteInstruction((document.body.textContent ?? '').slice(0, 200_000))) return;
    if (!looksLikeClickfixInstructions(document.body.innerText.slice(0, MAX_TEXT))) return;
    warnedText = true;
    observer.disconnect();
    sendEvent({ type: 'clickfix', action: 'warn', channel: 'page' });
    void showCard({ variant: 'block', title: t('clickfix_text_title'), body: t('clickfix_text_body') });
  };
  const schedule = () => {
    if (scheduled || warnedText) return;
    scheduled = true;
    setTimeout(scanText, TEXT_SCAN_INTERVAL_MS);
  };
  const observer = new MutationObserver(schedule);
  const start = () => {
    schedule();
    if (document.body) observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
