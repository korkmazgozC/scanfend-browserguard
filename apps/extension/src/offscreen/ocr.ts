// Offscreen document: on-device text recognition (OCR) for images uploaded or pasted into AI tools
// (ADR-0019). Tesseract (tesseract.js-core, WebAssembly) and its Turkish model are bundled into
// this file, so nothing is downloaded. Only the service worker may ask; the image and the text
// live only for the duration of one request.
import turGz from '@tesseract.js-data/tur/4.0.0_best_int/tur.traineddata.gz';
import TesseractCore from 'tesseract.js-core/tesseract-core-simd-lstm.js';
import wasm from 'tesseract.js-core/tesseract-core-simd-lstm.wasm';
import { OffscreenRequest, type OcrImage, type OcrReply } from '../shared/messages.js';

/** Larger images are not decoded (memory); 40 megapixels covers a 600 dpi A4 scan. */
const MAX_PIXELS = 40_000_000;
/** Tesseract reads text best around this size; larger images are scaled down. */
const MAX_SIDE = 4000;
/** Small screenshots are scaled up: tiny UI text reads better twice as large. */
const UPSCALE_BELOW = 1200;
const OEM_LSTM_ONLY = 1;

async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  const out = await new Response(new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return new Uint8Array(out);
}

type Engine = Awaited<ReturnType<typeof TesseractCore>>;
let engine: Promise<{ core: Engine; api: InstanceType<Engine['TessBaseAPI']> }> | undefined;

function getEngine() {
  engine ??= (async () => {
    const core = await TesseractCore({ wasmBinary: wasm, print: () => undefined, printErr: () => undefined });
    core.FS.writeFile('/tur.traineddata', await gunzip(turGz));
    const api = new core.TessBaseAPI();
    if (api.Init(null, 'tur', OEM_LSTM_ONLY) !== 0) throw new Error('ocr_init');
    return { core, api };
  })();
  return engine;
}

function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Decodes the image and redraws it on white at a size Tesseract reads well, as PNG. */
async function normalise(image: OcrImage): Promise<Uint8Array | undefined> {
  const url = URL.createObjectURL(new Blob([base64Bytes(image.data).slice()], { type: image.mime }));
  try {
    const img = new Image();
    img.src = url;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('ocr_decode'));
    });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (w === 0 || h === 0 || w * h > MAX_PIXELS) return undefined;
    const side = Math.max(w, h);
    const scale = side > MAX_SIDE ? MAX_SIDE / side : side < UPSCALE_BELOW ? 2 : 1;
    const canvas = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    // Transparent screenshots: Tesseract would read transparent as black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function recognise(image: OcrImage): Promise<OcrReply | undefined> {
  const png = await normalise(image);
  if (!png) return undefined;
  const { core, api } = await getEngine();
  core.FS.writeFile('/input', png);
  try {
    if (api.SetImageFile(1, 0) === 1) return undefined;
    api.Recognize(null);
    return { text: api.GetUTF8Text().slice(0, 2_000_000) };
  } finally {
    api.Clear();
    core.FS.unlink('/input');
  }
}

let queue: Promise<unknown> = Promise.resolve();

chrome.runtime.onMessage.addListener((raw: unknown, sender, sendResponse) => {
  // Only the service worker (an extension context outside any tab) may ask.
  if (sender.id !== chrome.runtime.id || sender.tab !== undefined || sender.url?.startsWith(chrome.runtime.getURL('')) !== true) return false;
  const parsed = OffscreenRequest.safeParse(raw);
  if (!parsed.success) return false;
  // One image at a time: Tesseract is single-threaded and holds one image.
  const job = queue.then(() => recognise(parsed.data.image));
  queue = job.catch(() => undefined);
  job.then(sendResponse, () => sendResponse(undefined));
  return true;
});
