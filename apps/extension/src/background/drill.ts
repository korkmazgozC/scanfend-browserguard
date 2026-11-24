// Embedded phishing / ClickFix drill (ADR-0013). The service worker owns the per-device state:
// which campaign, when the drill is due, which scenario was shown and its single outcome. A
// content script can only ask "is a drill due here?" and report "failed"/"closed"; it never
// chooses the campaign, the scenario or the event fields.
import { findAiTool, findMessagingApp } from '@sbg/ai-catalog';
import { Event, type DrillScenario, type Policy } from '@sbg/contracts';
import { isWebmailHost } from '../shared/bec.js';
import { getItem, setItem, type DrillState } from '../shared/storage.js';
import { isTrustedHost } from '../shared/tr-brands.js';

declare const __DRILL_NOW__: boolean | undefined;

/** Random moment in the part of the campaign window that is still ahead. */
export function pickDueAt(drill: NonNullable<Policy['drill']>, now: number, rand: number): number {
  const start = Math.max(now, Date.parse(drill.startsAt));
  const end = Date.parse(drill.endsAt);
  if (!(end > start)) return Number.MAX_SAFE_INTEGER; // window already over: never due
  if (typeof __DRILL_NOW__ !== 'undefined' && __DRILL_NOW__) return start; // `build.mjs --drill-now` only
  return start + Math.floor(rand * (end - start));
}

function inList(host: string, list: readonly string[]): boolean {
  return list.some((d) => {
    const x = d.toLowerCase();
    return host === x || host.endsWith(`.${x}`);
  });
}

/** Pages where a fake login or CAPTCHA would confuse or disrupt real work (ADR-0013 §2). */
export function drillEligibleHost(host: string, policy: Policy, apiHost: string | undefined): boolean {
  if (findAiTool(host) || findMessagingApp(host) || isWebmailHost(host) || isTrustedHost(host)) return false;
  if (inList(host, [...policy.password.idpDomains, ...policy.password.allowDomains])) return false;
  return host !== apiHost; // the console itself (same host as the API)
}

function drillEvent(state: DrillState, scenario: DrillScenario, outcome: 'shown' | 'failed' | 'closed'): Event | undefined {
  const parsed = Event.safeParse({
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    type: 'drill',
    drill: { campaign: state.campaign, scenario, outcome },
  });
  return parsed.success ? parsed.data : undefined;
}

// Serializes read-modify-write of the state so two tabs can never both claim the drill.
let lock: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = lock.then(fn, fn);
  lock = next.catch(() => undefined);
  return next;
}

export interface Claim {
  scenario: DrillScenario | null;
  event?: Event;
}

/** Called for a top-frame page load: shows the drill at most once per campaign and device. */
export function claimDrill(policy: Policy, host: string | undefined, apiHost: string | undefined, now = Date.now(), rand = Math.random): Promise<Claim> {
  return serial(async () => {
    const drill = policy.drill;
    if (!drill || !host) return { scenario: null };
    if (now < Date.parse(drill.startsAt) || now >= Date.parse(drill.endsAt)) return { scenario: null };
    let state = await getItem('drill');
    if (state?.campaign !== drill.campaign) {
      state = { campaign: drill.campaign, dueAt: pickDueAt(drill, now, rand()) };
      await setItem('drill', state);
    }
    if (state.scenario !== undefined || now < state.dueAt) return { scenario: null };
    if (!drillEligibleHost(host, policy, apiHost)) return { scenario: null };
    const scenario = drill.scenarios[Math.floor(rand() * drill.scenarios.length)] ?? drill.scenarios[0];
    if (scenario === undefined) return { scenario: null };
    const claimed: DrillState = { ...state, scenario };
    await setItem('drill', claimed);
    const event = drillEvent(claimed, scenario, 'shown');
    return event ? { scenario, event } : { scenario };
  });
}

/** The single outcome of the drill this device was shown; later reports are ignored. */
export function drillOutcome(outcome: 'failed' | 'closed'): Promise<Event | undefined> {
  return serial(async () => {
    const state = await getItem('drill');
    if (!state?.scenario || state.outcome !== undefined) return undefined;
    await setItem('drill', { ...state, outcome });
    return drillEvent(state, state.scenario, outcome);
  });
}
