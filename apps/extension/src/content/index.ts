// Content script entry (isolated world, all frames, document_start). Fail-open: any error is
// reported as an `error` event and the page keeps working (CLAUDE.md rule 10).
import { findAiTool, findMessagingApp } from '@sbg/ai-catalog';
import { t } from '../shared/i18n.js';
import { aitmAction, collectBootScripts, collectLoginFields, detectProxiedLogin } from './aitm.js';
import { loadPolicy, policyRef, reportError, sendEvent, sendRaw } from './bus.js';
import { isWebmailHost } from '../shared/bec.js';
import { installBecGuard } from './bec.js';
import { installClickfixBridge } from './clickfix-bridge.js';
import { installDlp } from './dlp.js';
import { scheduleDrill } from './drill.js';
import { installPasswordGuard } from './password.js';
import { matchTrBrand } from '../shared/tr-brands.js';
import { PHISHING_THRESHOLD, collectSignals, collectTrSignals, isOfficialHost, scoreLookalike } from './phishing.js';
import { installCardShield, showCard } from './ui/card.js';

function guard(code: string, fn: () => void): void {
  try {
    fn();
  } catch {
    reportError(code);
  }
}

function schedulePhishingCheck(host: string, policyReady: Promise<void>): void {
  let done = false;
  const run = () =>
    guard('phishing', () => {
      const p = policyRef.current;
      if (done || !p.phishing.enabled) return;
      if (isOfficialHost(host, [...p.password.idpDomains, ...p.password.allowDomains])) return;
      // ADR-0020: the genuine page on this host is an AiTM proxy; checked before look-alikes.
      const proxied = detectProxiedLogin(collectBootScripts(document), collectLoginFields(document));
      if (proxied) {
        done = true;
        if (aitmAction(p) === 'block') {
          void sendRaw({ kind: 'aitmBlock', brand: proxied });
          return;
        }
        sendEvent({ type: 'phishing_warn', action: 'warn', channel: 'page' });
        void showCard({ variant: 'block', title: t('aitm_title'), body: t(`aitm_body_${proxied}`, [host]) });
        return;
      }
      let body: string | undefined;
      let title = t('phish_title');
      if (scoreLookalike(collectSignals(document)) >= PHISHING_THRESHOLD) body = t('phish_body', [host]);
      else {
        const tr = collectTrSignals(document, host); // ADR-0010: Turkish brands
        const match = tr ? matchTrBrand(tr) : undefined;
        if (match) {
          body = t('phish_tr_body', [match.brand.name, host]);
          title = t(`phish_tr_title_${match.brand.category}`); // a cargo scam is not a "sign-in page"
        }
      }
      if (body === undefined) return;
      done = true;
      sendEvent({ type: 'phishing_warn', action: 'warn', channel: 'page' });
      void showCard({ variant: 'block', title, body });
    });
  // Decide with the real policy, not the defaults: AiTM may be set to warn (ADR-0020).
  const start = () =>
    void policyReady.then(() => {
      run();
      setTimeout(run, 2500); // SPA login pages render late
    });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

function main(): void {
  const host = location.hostname.toLowerCase();
  if (!host) return; // about:blank, data:, file: etc.
  const isTop = window === window.top;
  const policyReady = loadPolicy();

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
