// Receives block notifications from the MAIN-world clipboard hook and runs the second-layer
// instruction-text heuristic (PRD F6). The page can forge `__sbg_cf`; that only produces a
// (rate-limited) warning — it cannot weaken the hook itself (SECURITY.md §3).
import { z } from 'zod';
import { looksLikeClickfixInstructions, mightContainPasteInstruction } from '../shared/clickfix-patterns.js';
import { t } from '../shared/i18n.js';
import { policyRef, sendEvent } from './bus.js';
import { showCard } from './ui/card.js';

const MAX_PER_MINUTE = 3;
const TEXT_SCAN_INTERVAL_MS = 1500;
const MAX_TEXT = 30_000;

const Detail = z.string().max(64);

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
    if (!(e instanceof CustomEvent) || !Detail.safeParse(e.detail).success || !allow()) return;
    sendEvent({ type: 'clickfix', action: 'block', channel: 'clipboard_write' });
    void showCard({ variant: 'block', title: t('clickfix_title'), body: t('clickfix_body') });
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
