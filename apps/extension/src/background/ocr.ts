// Relays OCR requests from content scripts to the offscreen document (ADR-0019), creating it on
// demand and closing it after a quiet period to free its memory.
import { OcrReply, type OcrImage } from '../shared/messages.js';

const OFFSCREEN_URL = 'pages/offscreen.html';
export const OCR_IDLE_ALARM = 'ocrIdle';
const IDLE_MINUTES = 2;

let creating: Promise<void> | undefined;

async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: [chrome.offscreen.Reason.BLOBS],
      justification: 'On-device text recognition of images uploaded to AI tools, so personal data in them can be detected.',
    })
    .finally(() => {
      creating = undefined;
    });
  await creating;
}

export async function recogniseImage(image: OcrImage): Promise<OcrReply | undefined> {
  await ensureOffscreen();
  await chrome.alarms.create(OCR_IDLE_ALARM, { delayInMinutes: IDLE_MINUTES });
  const reply = OcrReply.safeParse(await chrome.runtime.sendMessage({ target: 'offscreen', kind: 'ocr', image }));
  await chrome.alarms.create(OCR_IDLE_ALARM, { delayInMinutes: IDLE_MINUTES });
  return reply.success ? reply.data : undefined;
}

export async function closeOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) await chrome.offscreen.closeDocument();
}
