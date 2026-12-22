import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { PolicyReply, PwCheckReply, SaveReply, type ContentMessage, type EventDraft } from '../shared/messages.js';

/** Mutable holder: starts with safe defaults, replaced once the service worker answers. */
export const policyRef: { current: Policy } = { current: DEFAULT_POLICY };

async function send(msg: ContentMessage): Promise<unknown> {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch {
    return undefined; // extension reloaded / context invalidated: fail open
  }
}

/** Raw message to the service worker; the caller parses the reply with Zod. */
export function sendRaw(msg: ContentMessage): Promise<unknown> {
  return send(msg);
}

export function sendEvent(event: EventDraft): void {
  void send({ kind: 'event', event });
}

export function reportError(code: string): void {
  sendEvent({ type: 'error', errorCode: code.slice(0, 64) });
}

export async function loadPolicy(): Promise<void> {
  const reply = PolicyReply.safeParse(await send({ kind: 'getPolicy' }));
  if (reply.success) policyRef.current = reply.data.policy;
}

export const POLICY_REFRESH_MS = 60_000;

/**
 * A tab can stay open for days; ask for the policy again when the user comes back to it (at most
 * once a minute), so a changed policy does not wait for a reload.
 */
export function keepPolicyFresh(doc: Document = document, now: () => number = Date.now): void {
  let last = now();
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState !== 'visible' || now() - last < POLICY_REFRESH_MS) return;
    last = now();
    void loadPolicy();
  });
}

export const PW_CHECK_TIMEOUT_MS = 5000;

/** Undefined when the worker does not answer in time: a held sign-in must not wait for ever. */
export async function checkPassword(password: string, timeoutMs = PW_CHECK_TIMEOUT_MS): Promise<PwCheckReply | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), timeoutMs);
  });
  const reply = PwCheckReply.safeParse(await Promise.race([send({ kind: 'pwCheck', password }), late]));
  clearTimeout(timer);
  return reply.success ? reply.data : undefined;
}

/** Remember that the user keeps using this password on this site (ADR-0015, ADR-0031). */
export async function allowPasswordSite(): Promise<boolean> {
  const reply = SaveReply.safeParse(await send({ kind: 'pwAllowSite' }));
  return reply.success && reply.data.ok;
}

export function capturePassword(password: string): void {
  void send({ kind: 'pwCapture', password });
}
