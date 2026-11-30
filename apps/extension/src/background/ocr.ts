// Relays OCR requests from content scripts to the OCR page (ADR-0019), creating it on demand and
// closing it after a quiet period to free its memory. Chromium hosts the page in an offscreen
// document. Firefox has no offscreen API, but its background page has a document, so the same page
// runs there in a hidden frame (ADR-0022).
import { OcrReply, type OcrImage } from '../shared/messages.js';

const OFFSCREEN_URL = 'pages/offscreen.html';
export const OCR_IDLE_ALARM = 'ocrIdle';
const IDLE_MINUTES = 2;

type OffscreenApi = typeof chrome.offscreen;

/** Undefined in Firefox (and in browsers that leave the offscreen API out). */
function offscreenApi(): OffscreenApi | undefined {
  return (chrome as { offscreen?: OffscreenApi }).offscreen;
}

let creating: Promise<void> | undefined;
let frame: HTMLIFrameElement | undefined;

async function openFrame(): Promise<void> {
  const el = document.createElement('iframe');
  el.src = chrome.runtime.getURL(OFFSCREEN_URL);
  el.hidden = true;
  const loaded = new Promise<void>((resolve) => el.addEventListener('load', () => resolve(), { once: true }));
  document.body.append(el);
  await loaded;
  frame = el;
}

async function ensureOcrPage(): Promise<void> {
  const api = offscreenApi();
  if (api) {
    if (await api.hasDocument()) return;
    creating ??= api
      .createDocument({
        url: OFFSCREEN_URL,
        reasons: [api.Reason.BLOBS],
        justification: 'On-device text recognition of images uploaded to AI tools, so personal data in them can be detected.',
      })
      .finally(() => {
        creating = undefined;
      });
    await creating;
    return;
  }
  if (frame) return;
  creating ??= openFrame().finally(() => {
    creating = undefined;
  });
  await creating;
}

export async function recogniseImage(image: OcrImage): Promise<OcrReply | undefined> {
  await ensureOcrPage();
  await chrome.alarms.create(OCR_IDLE_ALARM, { delayInMinutes: IDLE_MINUTES });
  const reply = OcrReply.safeParse(await chrome.runtime.sendMessage({ target: 'offscreen', kind: 'ocr', image }));
  await chrome.alarms.create(OCR_IDLE_ALARM, { delayInMinutes: IDLE_MINUTES });
  return reply.success ? reply.data : undefined;
}

export async function closeOffscreen(): Promise<void> {
  const api = offscreenApi();
  if (api) {
    if (await api.hasDocument()) await api.closeDocument();
    return;
  }
  frame?.remove();
  frame = undefined;
}
