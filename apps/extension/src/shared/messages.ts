// Runtime message contracts between content scripts / pages and the service worker.
// Every message is parsed with Zod on receipt (CLAUDE.md rules 5 and 8).
import { DataType, DrillScenario, Event, EventAction, EventChannel, Policy } from '@sbg/contracts';
import { z } from 'zod';

const Counts = z.partialRecord(DataType, z.number().int().min(0).max(10000));

/**
 * What a content script may report. The service worker adds id, ts, domain and aiTool itself,
 * derived from `sender.url` — the page can never choose them.
 */
export const EventDraft = z
  .object({
    type: z.enum(['dlp', 'ai_usage', 'password_reuse', 'phishing_warn', 'clickfix', 'bec_warn', 'error']),
    action: EventAction.optional(),
    channel: EventChannel.optional(),
    counts: Counts.optional(),
    overrideReason: z.string().max(200).optional(),
    fileMeta: z.object({ ext: z.string().regex(/^[a-z0-9]{0,10}$/), sizeKb: z.number().int().min(0) }).strict().optional(),
    errorCode: z.string().max(64).optional(),
  })
  .strict();
export type EventDraft = z.infer<typeof EventDraft>;

const Password = z.string().min(1).max(512);

export const OCR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/avif'] as const;
/** Base64 of an image of at most 20 MB. */
export const OcrImage = z
  .object({ mime: z.enum(OCR_MIME_TYPES), data: z.string().min(1).max(28_000_000) })
  .strict();
export type OcrImage = z.infer<typeof OcrImage>;
/** Service worker → offscreen document (ADR-0019). */
export const OffscreenRequest = z.object({ target: z.literal('offscreen'), kind: z.literal('ocr'), image: OcrImage }).strict();
export type OffscreenRequest = z.infer<typeof OffscreenRequest>;
const SenderDomain = z.string().min(3).max(253);

/** Hosts where a personal user keeps a reused password (edited on the options page). */
export const KeptSites = z.array(z.string().min(1).max(253)).max(500);

export const ContentMessage = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('event'), event: EventDraft }).strict(),
  z.object({ kind: z.literal('getPolicy') }).strict(),
  z.object({ kind: z.literal('getWelcomeInfo') }).strict(),
  // Passwords travel only content script → service worker over the extension IPC channel,
  // are hashed immediately and are never stored, queued or logged.
  z.object({ kind: z.literal('pwCapture'), password: Password }).strict(),
  z.object({ kind: z.literal('pwCheck'), password: Password }).strict(),
  // Personal mode only (ADR-0015): the user chose to keep using a reused password on this site.
  // No payload: the service worker takes the host from sender.url (top frame of a tab only).
  z.object({ kind: z.literal('pwAllowSite') }).strict(),
  // ADR-0009: sender domains from web mail; accepted only from web mail hosts, hashed at once.
  z.object({ kind: z.literal('becCheck'), domain: SenderDomain }).strict(),
  z.object({ kind: z.literal('becLearn'), domains: z.array(SenderDomain).max(50) }).strict(),
  // ADR-0013: top frame only; the service worker decides whether and which drill to show.
  z.object({ kind: z.literal('drillClaim') }).strict(),
  z.object({ kind: z.literal('drillOutcome'), outcome: z.enum(['failed', 'closed']) }).strict(),
  // ADR-0015: options page only (checked against sender.url); saving is refused while managed.
  z.object({ kind: z.literal('getSettings') }).strict(),
  z.object({ kind: z.literal('saveSettings'), policy: Policy, keptSites: KeptSites.optional() }).strict(),
  z.object({ kind: z.literal('resetSettings') }).strict(),
  // ADR-0028: the options page shows what this browser sent to the organisation's server.
  z.object({ kind: z.literal('getActivity') }).strict(),
  // ADR-0019: an image the user is uploading or pasting into an AI tool, read on the device by the
  // offscreen OCR document. The image and the recognised text are never stored, queued or logged.
  z.object({ kind: z.literal('ocr'), image: OcrImage }).strict(),
  // ADR-0020: the top frame of a tab found a proxied Microsoft / Google sign-in page. The service
  // worker re-checks the host and the policy before it moves the tab to the blocked page.
  z.object({ kind: z.literal('aitmBlock'), brand: z.enum(['microsoft', 'google']) }).strict(),
]);
export type ContentMessage = z.infer<typeof ContentMessage>;

export const PolicyReply = z.object({ policy: Policy }).strict();
export type PolicyReply = z.infer<typeof PolicyReply>;
/**
 * `canAllow`: the card may offer to keep using the password on this site (a personal browser, or
 * a managed one whose policy does not block reuse, ADR-0031). `managed` picks the wording.
 */
export const PwCheckReply = z.object({ reuse: z.boolean(), canAllow: z.boolean().optional(), managed: z.boolean().optional() }).strict();
export type PwCheckReply = z.infer<typeof PwCheckReply>;
export const BecCheckReply = z.object({ known: z.boolean(), lookalike: z.boolean(), sibling: z.boolean().optional() }).strict();
export type BecCheckReply = z.infer<typeof BecCheckReply>;
export const DrillClaimReply = z.object({ scenario: DrillScenario.nullable() }).strict();
export type DrillClaimReply = z.infer<typeof DrillClaimReply>;
export const WelcomeInfoReply = z.object({ privacyNoticeUrl: z.string().url().optional(), managed: z.boolean().optional() }).strict();
export type WelcomeInfoReply = z.infer<typeof WelcomeInfoReply>;
export const SettingsReply = z.object({ managed: z.boolean(), policy: Policy, keptSites: KeptSites.optional() }).strict();
export type SettingsReply = z.infer<typeof SettingsReply>;
/**
 * ADR-0028: one event as it was sent, kept on the device for the user to read. The extension
 * inventory is kept as a count (the list is up to 500 entries per event).
 */
export const SentItem = Event.omit({ id: true, extensions: true }).extend({ extensionCount: z.number().int().min(0).max(500).optional() }).strict();
export type SentItem = z.infer<typeof SentItem>;
export const SENT_LOG_MAX = 200;
export const ActivityReply = z.object({ managed: z.boolean(), queued: z.array(SentItem).max(SENT_LOG_MAX), sent: z.array(SentItem).max(SENT_LOG_MAX) }).strict();
export type ActivityReply = z.infer<typeof ActivityReply>;
export const SaveReply = z.object({ ok: z.boolean() }).strict();
export type SaveReply = z.infer<typeof SaveReply>;
export const OcrReply = z.object({ text: z.string().max(2_000_000) }).strict();
export type OcrReply = z.infer<typeof OcrReply>;
