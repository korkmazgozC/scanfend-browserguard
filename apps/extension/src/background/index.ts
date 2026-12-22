// Service worker entry. No state is kept in memory between wake-ups; everything is in
// chrome.storage.local and driven by chrome.alarms (ARCHITECTURE "Service worker uykusu").
import { type Event, passwordReuseAction } from '@sbg/contracts';
import { isWebmailHost } from '../shared/bec.js';
import {
  ContentMessage,
  type BecCheckReply,
  type DrillClaimReply,
  type OcrReply,
  type PolicyReply,
  type PwCheckReply,
  type SaveReply,
  type SettingsReply,
  type ActivityReply,
  SENT_LOG_MAX,
  type WelcomeInfoReply,
} from '../shared/messages.js';
import { isOfficialHost } from '../shared/official-hosts.js';
import { PersonalPolicy } from '../shared/settings.js';
import { errorCode, logCode } from '../shared/logger.js';
import { getItem, removeItem, setItem, type DeviceCreds } from '../shared/storage.js';
import { isManaged, readManagedConfig, refreshManagedMode } from './config.js';
import { checkSenderDomain, learnSenderDomains } from './bec.js';
import { blockedDomainFor } from './dnr.js';
import { claimDrill, drillOutcome } from './drill.js';
import { ensureEnrolled } from './enroll.js';
import { buildEvent, hostOf, registrableDomain, systemEvent } from './events.js';
import { collectInventory } from './inventory.js';
import { OCR_IDLE_ALARM, closeOffscreen, recogniseImage } from './ocr.js';
import { PW_CHECKS_PER_MINUTE, capturePassword, createCheckBudget, isReusedPassword } from './password.js';
import { currentPolicy, refreshPolicy } from './policy.js';
import { FLUSH_THRESHOLD, enqueue, flush, toSentItem } from './queue.js';

const ALARMS: Record<string, number> = { flush: 0.5, heartbeat: 1, policy: 5, inventory: 24 * 60 };
const AI_VISIT_WINDOW_MS = 30 * 60_000;
const pwBudget = createCheckBudget(PW_CHECKS_PER_MINUTE, 60_000);
// Chrome may wake the worker with several onInstalled / storage.managed.onChanged events in a row
// (seen as 2-13 heartbeats and up to 4 inventories within seconds of one reload).
const BOOT_DEDUPE_MS = 10_000;
const INVENTORY_DEDUPE_MS = 60_000;

let stampLock: Promise<unknown> = Promise.resolve();
let keptLock: Promise<unknown> = Promise.resolve();
/** True (and records now) unless `key` was stamped within `windowMs`; serialized within one worker. */
function firstWithin(key: 'lastBootAt' | 'lastInventoryAt', windowMs: number): Promise<boolean> {
  const run = async () => {
    const now = Date.now();
    const last = await getItem(key);
    if (last !== undefined && now - last >= 0 && now - last < windowMs) return false;
    await setItem(key, now);
    return true;
  };
  const next = stampLock.then(run, run);
  stampLock = next.catch(() => undefined);
  return next;
}

async function credsOrUndefined(): Promise<DeviceCreds | undefined> {
  try {
    return await ensureEnrolled();
  } catch (err) {
    logCode(errorCode('enroll', err));
    return undefined;
  }
}

async function record(event: Event | undefined): Promise<void> {
  // Personal mode (ADR-0015): nothing is reported, so nothing is kept. This also keeps events from
  // before a later enrollment from ever reaching an organisation.
  if (!event || !(await isManaged())) return;
  const len = await enqueue(event);
  if (len >= FLUSH_THRESHOLD) void flush(credsOrUndefined);
}

async function recordError(code: string): Promise<void> {
  await record(systemEvent('error', { errorCode: code.slice(0, 64) }));
}

/** Fail-open wrapper: errors become `error` events, never exceptions (CLAUDE.md rule 10). */
async function guarded(code: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    logCode(errorCode(code, err));
    await recordError(errorCode(code, err)).catch(() => undefined);
  }
}

// The first run waits a full period: boot() has just done the policy sync, heartbeat and flush,
// and onInstalled has just sent the inventory. Chrome clears alarms on update/reload, so a
// shorter first delay sent the daily inventory twice within a minute.
async function ensureAlarms(): Promise<void> {
  for (const [name, period] of Object.entries(ALARMS)) {
    if (!(await chrome.alarms.get(name))) {
      await chrome.alarms.create(name, { periodInMinutes: period, delayInMinutes: period });
    }
  }
}

async function syncPolicy(): Promise<void> {
  const creds = await credsOrUndefined();
  if (creds) await refreshPolicy(creds);
}

async function inventory(): Promise<void> {
  if (!(await firstWithin('lastInventoryAt', INVENTORY_DEDUPE_MS))) return;
  await record(systemEvent('extension_inventory', { extensions: await collectInventory() }));
}

/**
 * Device secret, password digests and the queue are for the worker and the extension's own pages.
 * Content scripts run inside web pages and never read storage, so they lose access to it.
 */
async function lockStorage(): Promise<void> {
  await chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' as chrome.storage.AccessLevel });
}

async function boot(): Promise<void> {
  await guarded('storage', lockStorage);
  await guarded('managed', async () => void (await refreshManagedMode()));
  await guarded('alarms', ensureAlarms);
  await guarded('policy', syncPolicy);
  if (await firstWithin('lastBootAt', BOOT_DEDUPE_MS)) await record(systemEvent('heartbeat'));
  await guarded('flush', async () => void (await flush(credsOrUndefined)));
}

async function showWelcomeOnce(): Promise<void> {
  if (await getItem('welcomeShown')) return;
  await setItem('welcomeShown', true);
  await chrome.tabs.create({ url: chrome.runtime.getURL('pages/welcome.html') });
}

chrome.runtime.onInstalled.addListener((details) => {
  void (async () => {
    if (details.reason === chrome.runtime.OnInstalledReason.INSTALL) await guarded('welcome', showWelcomeOnce);
    await boot();
    await guarded('inventory', inventory);
  })();
});

chrome.runtime.onStartup.addListener(() => void boot());

chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage().catch(() => undefined));

chrome.storage.managed.onChanged.addListener(() => void boot());

chrome.alarms.onAlarm.addListener((alarm) => {
  switch (alarm.name) {
    case 'flush':
      void guarded('flush', async () => void (await flush(credsOrUndefined)));
      break;
    case 'heartbeat':
      void record(systemEvent('heartbeat'));
      break;
    case 'policy':
      void guarded('policy', syncPolicy);
      break;
    case 'inventory':
      void guarded('inventory', inventory);
      break;
    case OCR_IDLE_ALARM:
      void guarded('ocr_close', closeOffscreen);
      break;
  }
});

// ---- Blocklisted navigations → our own blocked page -------------------------------------
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  const host = hostOf(changeInfo.url);
  if (!host) return;
  void guarded('blocklist', async () => {
    const policy = await currentPolicy();
    if (!policy.phishing.enabled) return;
    const blocked = await blockedDomainFor(host);
    if (!blocked) return;
    const domain = registrableDomain(blocked); // events carry eTLD+1 only
    const page = new URL(chrome.runtime.getURL('pages/blocked.html'));
    page.searchParams.set('d', blocked); // the blocklist entry itself (comes from policy)
    await chrome.tabs.update(tabId, { url: page.toString() });
    await record(systemEvent('phishing_block', { channel: 'navigation', action: 'block', ...(domain ? { domain } : {}) }));
  });
});

// ---- Messages from our own content scripts and pages ------------------------------------
function hostInList(host: string | undefined, list: readonly string[]): boolean {
  if (!host) return false;
  return list.some((d) => {
    const x = d.toLowerCase();
    return host === x || host.endsWith(`.${x}`);
  });
}

function isOwnPage(sender: chrome.runtime.MessageSender): boolean {
  return sender.url?.startsWith(chrome.runtime.getURL('')) === true;
}

let aiVisitLock: Promise<unknown> = Promise.resolve();
/** One ai_usage per host per window; serialized so tabs reporting at once count once. */
function aiVisitAllowed(senderUrl: string | undefined): Promise<boolean> {
  const next = aiVisitLock.then(() => aiVisitCheck(senderUrl), () => aiVisitCheck(senderUrl));
  aiVisitLock = next.catch(() => undefined);
  return next;
}

async function aiVisitCheck(senderUrl: string | undefined): Promise<boolean> {
  const host = hostOf(senderUrl);
  if (!host) return false;
  const visits = (await getItem('aiVisits')) ?? {};
  const now = Date.now();
  const last = visits[host];
  if (last !== undefined && now - last < AI_VISIT_WINDOW_MS) return false;
  const pruned = Object.fromEntries(Object.entries(visits).filter(([, ts]) => now - ts < AI_VISIT_WINDOW_MS));
  await setItem('aiVisits', { ...pruned, [host]: now });
  return true;
}

type Reply = ActivityReply | PolicyReply | PwCheckReply | BecCheckReply | DrillClaimReply | WelcomeInfoReply | SettingsReply | SaveReply | OcrReply | undefined;

async function handle(msg: ContentMessage, sender: chrome.runtime.MessageSender): Promise<Reply> {
  const policy = await currentPolicy();
  // A frame without an address of its own (about:blank, srcdoc) reports the origin it runs as.
  const host = hostOf(sender.url) ?? hostOf(sender.origin);
  switch (msg.kind) {
    case 'getPolicy':
      return { policy };
    case 'getWelcomeInfo': {
      if (!isOwnPage(sender)) return undefined;
      if (!(await isManaged())) return { managed: false };
      const url = policy.privacyNoticeUrl ?? (await readManagedConfig())?.privacyNoticeUrl;
      return url ? { privacyNoticeUrl: url, managed: true } : { managed: true };
    }
    // ADR-0015: the options page. An organisation's policy can never be changed from here.
    case 'getSettings':
      if (!isOwnPage(sender)) return undefined;
      if (await isManaged()) return { managed: true, policy };
      return { managed: false, policy, keptSites: (await getItem('pwKeptSites')) ?? [] };
    // ADR-0028: what this browser sent, and what waits to be sent, for the user to read.
    case 'getActivity':
      if (!isOwnPage(sender)) return undefined;
      if (!(await isManaged())) return { managed: false, queued: [], sent: [] };
      return { managed: true, queued: ((await getItem('queue')) ?? []).slice(-SENT_LOG_MAX).map(toSentItem), sent: (await getItem('sentLog')) ?? [] };
    case 'saveSettings': {
      if (!isOwnPage(sender)) return undefined;
      const parsed = PersonalPolicy.safeParse(msg.policy);
      if (!parsed.success || (await refreshManagedMode())) return { ok: false };
      await setItem('localPolicy', parsed.data);
      if (msg.keptSites !== undefined) await setItem('pwKeptSites', msg.keptSites);
      return { ok: true };
    }
    case 'resetSettings':
      if (!isOwnPage(sender)) return undefined;
      if (await refreshManagedMode()) return { ok: false };
      await removeItem('localPolicy');
      await removeItem('pwKeptSites');
      return { ok: true };
    case 'event':
      if (msg.event.type === 'ai_usage' && !(await aiVisitAllowed(sender.url))) return undefined;
      await record(buildEvent(msg.event, sender.url));
      return undefined;
    case 'pwCapture':
      if (policy.password.enabled && hostInList(host, policy.password.idpDomains)) await capturePassword(msg.password);
      return undefined;
    case 'pwCheck': {
      const allowed = hostInList(host, policy.password.idpDomains) || hostInList(host, policy.password.allowDomains);
      const tabId = sender.tab?.id;
      if (!policy.password.enabled || allowed || tabId === undefined) return { reuse: false };
      const managed = await isManaged();
      // ADR-0031: in a managed browser the organisation's policy decides whether the user may
      // keep the password on a site; a kept site counts only while it does.
      const mayKeep = !managed || passwordReuseAction(policy) === 'warn';
      if (mayKeep && host !== undefined && ((await getItem('pwKeptSites')) ?? []).includes(host)) return { reuse: false };
      const budget = pwBudget(tabId);
      if (budget !== 'ok') {
        if (budget === 'first_denial') await recordError('pw_rate_limited');
        return { reuse: false };
      }
      const reuse = await isReusedPassword(msg.password);
      if (!reuse || !mayKeep || sender.frameId !== 0) return { reuse };
      return managed ? { reuse, canAllow: true, managed: true } : { reuse, canAllow: true };
    }
    // The user's own choice on the reuse card. Kept apart from the policy's allow list on purpose:
    // that list also marks a host as official for the phishing checks, this one only stops the
    // password card. Exact host, top frame of a tab; in a managed browser only when the
    // organisation's policy lets the user decide (ADR-0031).
    case 'pwAllowSite': {
      if (sender.frameId !== 0 || sender.tab === undefined || !host) return { ok: false };
      if (!policy.password.enabled || ((await refreshManagedMode()) && passwordReuseAction(policy) === 'block')) return { ok: false };
      const run = async () => {
        const kept = (await getItem('pwKeptSites')) ?? [];
        if (!kept.includes(host)) await setItem('pwKeptSites', [...kept, host].slice(-500));
      };
      const next = keptLock.then(run, run);
      keptLock = next.catch(() => undefined);
      await next;
      return { ok: true };
    }
    // Only web mail pages may query or grow the sender memory (ADR-0009).
    case 'becCheck':
      return host && isWebmailHost(host) ? await checkSenderDomain(msg.domain) : undefined;
    case 'becLearn':
      if (host && isWebmailHost(host) && policy.bec?.enabled !== false) await learnSenderDomains(msg.domains);
      return undefined;
    // ADR-0013: only a top-level page of a tab may show or finish a drill.
    case 'drillClaim': {
      if (sender.frameId !== 0 || sender.tab === undefined) return { scenario: null };
      const claim = await claimDrill(policy, host, hostOf((await getItem('device'))?.apiBaseUrl));
      await record(claim.event);
      return { scenario: claim.scenario };
    }
    // ADR-0019: only from a page in a tab (a content script), for the DLP file check.
    case 'ocr':
      return sender.tab === undefined ? undefined : await recogniseImage(msg.image);
    case 'drillOutcome':
      if (sender.frameId === 0 && sender.tab !== undefined) await record(await drillOutcome(msg.outcome));
      return undefined;
    // ADR-0020: only the top frame of a tab; the host and the policy are checked again here.
    case 'aitmBlock': {
      const tabId = sender.tab?.id;
      if (sender.frameId !== 0 || tabId === undefined || !host) return undefined;
      if (!policy.phishing.enabled || (policy.phishing.aitm ?? 'block') !== 'block') return undefined;
      if (isOfficialHost(host, [...policy.password.idpDomains, ...policy.password.allowDomains])) return undefined;
      const page = new URL(chrome.runtime.getURL('pages/blocked.html'));
      page.searchParams.set('d', host);
      page.searchParams.set('r', `aitm_${msg.brand}`);
      await chrome.tabs.update(tabId, { url: page.toString() });
      const domain = registrableDomain(host); // events carry eTLD+1 only
      await record(systemEvent('phishing_block', { channel: 'page', action: 'block', ...(domain ? { domain } : {}) }));
      return undefined;
    }
  }
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const parsed = ContentMessage.safeParse(raw);
  if (!parsed.success) return false;
  handle(parsed.data, sender).then(sendResponse, (err: unknown) => {
    // Never include the message (it may hold a password) in the error.
    void recordError(errorCode(`msg_${parsed.data.kind}`, err));
    sendResponse(undefined);
  });
  return true;
});
