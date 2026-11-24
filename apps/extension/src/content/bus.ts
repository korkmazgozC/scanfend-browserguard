import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { PolicyReply, PwCheckReply, type ContentMessage, type EventDraft } from '../shared/messages.js';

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

export async function checkPassword(password: string): Promise<boolean | undefined> {
  const reply = PwCheckReply.safeParse(await send({ kind: 'pwCheck', password }));
  return reply.success ? reply.data.reuse : undefined;
}

export function capturePassword(password: string): void {
  void send({ kind: 'pwCapture', password });
}
