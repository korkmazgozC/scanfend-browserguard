// Builds outgoing events. domain/aiTool are derived here from the browser-reported sender URL;
// a content script (or a page that compromised it) can never choose them.
import { catalogDomain, findAiTool, messagingDomain } from '@sbg/ai-catalog';
import { Event, isHostname } from '@sbg/contracts';
import { mask, scan } from '@sbg/detectors-tr';
import { getDomain } from 'tldts';
import type { EventDraft } from '../shared/messages.js';

export function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
}

/** Registrable domain (eTLD+1) only — never a path, query or full URL. */
export function registrableDomain(host: string | undefined): string | undefined {
  if (!host) return undefined;
  const d = getDomain(host, { allowPrivateDomains: true }) ?? host;
  return isHostname(d) ? d : undefined;
}

function baseEvent(type: Event['type']): Pick<Event, 'id' | 'ts' | 'type'> {
  return { id: crypto.randomUUID(), ts: new Date().toISOString(), type };
}

export function buildEvent(draft: EventDraft, senderUrl: string | undefined): Event | undefined {
  const host = hostOf(senderUrl);
  const candidate: Record<string, unknown> = { ...baseEvent(draft.type), ...draft };
  const messaging = host && draft.type === 'dlp' ? messagingDomain(host) : undefined;
  if (messaging) {
    candidate.domain = messaging; // ADR-0011: messaging apps are not AI tools (no aiTool)
  } else if (draft.type === 'dlp' || draft.type === 'ai_usage') {
    const tool = host ? findAiTool(host) : undefined;
    const domain = host ? catalogDomain(host) : undefined;
    if (!tool || !domain) return undefined; // only catalog sites may produce these
    candidate.aiTool = tool.key;
    candidate.domain = domain;
  } else {
    const domain = registrableDomain(host);
    if (domain) candidate.domain = domain;
  }
  if (draft.overrideReason !== undefined) {
    // The free-text reason must not carry the very data it justifies.
    candidate.overrideReason = mask(draft.overrideReason, scan(draft.overrideReason).matches);
  }
  const parsed = Event.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

export function systemEvent(type: 'heartbeat' | 'error' | 'extension_inventory' | 'phishing_block', extra: Partial<Event> = {}): Event | undefined {
  const parsed = Event.safeParse({ ...baseEvent(type), ...extra });
  return parsed.success ? parsed.data : undefined;
}
