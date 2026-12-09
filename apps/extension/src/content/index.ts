// Content script entry (isolated world, all frames, document_start). Fail-open: any error is
// reported as an `error` event and the page keeps working (CLAUDE.md rule 10).
import { findAiTool, findMessagingApp } from '@sbg/ai-catalog';
import { t } from '../shared/i18n.js';
import { aitmAction } from './aitm.js';
import { keepPolicyFresh, loadPolicy, policyRef, reportError, sendEvent, sendRaw } from './bus.js';
import { isWebmailHost } from '../shared/bec.js';
import { installBecGuard } from './bec.js';
import { installClickfixBridge } from './clickfix-bridge.js';
import { installDlp } from './dlp.js';
import { scheduleDrill } from './drill.js';
import { frameHost } from './frame-host.js';
import { installPasswordGuard } from './password.js';
import { pageVerdict } from './page-verdict.js';
import { installCardShield, showCard } from './ui/card.js';

function guard(code: string, fn: () => void): void {
  try {
    fn();
  } catch {
    reportError(code);
  }
}

const LATE_CHECK_MS = 2000;
const MAX_LATE_CHECKS = 15;

function schedulePhishingCheck(host: string, policyReady: Promise<void>): void {
  let done = false;
  const run = () =>
    guard('phishing', () => {
      const p = policyRef.current;
      if (done) return;
      const verdict = pageVerdict(document, host, p);
      if (!verdict) return;
      done = true;
      if (verdict.kind === 'aitm') {
        if (aitmAction(p) === 'block') {
          void sendRaw({ kind: 'aitmBlock', brand: verdict.brand });
          return;
        }
        sendEvent({ type: 'phishing_warn', action: 'warn', channel: 'page' });
        void showCard({ variant: 'block', title: t('aitm_title'), body: t(`aitm_body_${verdict.brand}`, [host]) });
        return;
      }
      let title = t('phish_title');
      let body = t('phish_body', [host]);
      if (verdict.kind === 'tr') {
        body = t('phish_tr_body', [verdict.match.brand.name, host]);
        title = t(`phish_tr_title_${verdict.match.brand.category}`); // a cargo scam is not a "sign-in page"
      }
      sendEvent({ type: 'phishing_warn', action: 'warn', channel: 'page' });
      void showCard({ variant: 'block', title, body });
    });
  // Decide with the real policy, not the defaults: AiTM may be set to warn (ADR-0020).
  // Single-page apps draw the sign-in form late, or only after a click: look again when the page
  // changes, at most every two seconds and a limited number of times.
  let checks = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    const observer = new MutationObserver(() => {
      if (done || checks >= MAX_LATE_CHECKS) return observer.disconnect();
      timer ??= setTimeout(() => {
        timer = undefined;
        checks += 1;
        run();
      }, LATE_CHECK_MS);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  };
  const start = () =>
    void policyReady.then(() => {
      run();
      setTimeout(run, 2500); // SPA login pages render late
      // Logos are judged by their pixels, which exist only once the images have loaded.
      if (document.readyState !== 'complete') window.addEventListener('load', run, { once: true });
      guard('phishing_watch', watch);
    });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

function main(): void {
  const host = frameHost(location, self.origin);
  if (!host) return; // data:, file:, sandboxed frames
  const isTop = window === window.top;
  const policyReady = loadPolicy();
  keepPolicyFresh();

  guard('card_shield_init', installCardShield); // first: must precede page listeners

  guard('clickfix_init', installClickfixBridge);
  guard('password_init', () => installPasswordGuard(host));

  const tool = findAiTool(host);
  if (tool) {
    guard('dlp_init', () => installDlp(tool));
    if (isTop) sendEvent({ type: 'ai_usage', channel: 'page' });
  }
  const messaging = tool ? undefined : findMessagingApp(host);
  if (messaging) guard('dlp_messaging_init', () => installDlp(messaging, 'messaging'));
  if (isTop && isWebmailHost(host)) guard('bec_init', installBecGuard);
  if (isTop && !tool && !messaging) schedulePhishingCheck(host, policyReady);
  // ADR-0013: the service worker decides whether this page gets the drill.
  if (isTop && !tool && !messaging && !isWebmailHost(host)) guard('drill_init', () => scheduleDrill(() => reportError('drill')));
}

guard('content_init', main);
