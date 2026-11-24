// Drill trigger (ADR-0013). A short while after a top-level page is loaded and visible, ask the
// service worker whether this device's drill is due here; it alone decides and picks the scenario.
import { t } from '../shared/i18n.js';
import { DrillClaimReply } from '../shared/messages.js';
import { sendRaw } from './bus.js';
import { showCard } from './ui/card.js';
import { showDrill, type DrillResult } from './ui/drill.js';

/** Let the user settle on the page first (ms after load and visibility). */
export const DRILL_DELAY_MS = 4000;

/** Explanation key prefix for a scenario and outcome, e.g. drill_login_failed_body. */
export function explanationKeys(scenario: 'login' | 'clickfix', result: DrillResult): { title: string; body: string } {
  return { title: `drill_${result}_title`, body: `drill_${scenario}_${result}_body` };
}

async function run(): Promise<void> {
  const reply = DrillClaimReply.safeParse(await sendRaw({ kind: 'drillClaim' }));
  if (!reply.success || reply.data.scenario === null) return;
  const scenario = reply.data.scenario;
  const result = await showDrill(scenario);
  void sendRaw({ kind: 'drillOutcome', outcome: result });
  const keys = explanationKeys(scenario, result);
  await showCard({ variant: 'info', title: t(keys.title), body: t(keys.body) });
}

export function scheduleDrill(onError: () => void): void {
  let started = false;
  const go = () => {
    if (started || document.visibilityState !== 'visible') return;
    started = true;
    document.removeEventListener('visibilitychange', go);
    setTimeout(() => run().catch(onError), DRILL_DELAY_MS);
  };
  const start = () => {
    go();
    if (!started) document.addEventListener('visibilitychange', go);
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}
