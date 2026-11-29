// Text of an uploaded file that is not plain text, for the DLP detectors: Office and OpenDocument
// (ADR-0018), legacy Word/Excel, PDF, and images through on-device OCR (ADR-0019). None of these
// can be rewritten with the values masked. undefined means "not scannable": the caller records
// type and size only (fail-open).
import { OCR_MIME_TYPES, OcrReply, type OcrImage } from '../shared/messages.js';
import { reportError, sendRaw } from './bus.js';
import { LEGACY_OFFICE_FILE_EXT, MAX_LEGACY_OFFICE_FILE_BYTES, extractLegacyText } from './legacy-office.js';
import { MAX_OFFICE_FILE_BYTES, OFFICE_FILE_EXT, extractOfficeText } from './office.js';
import { MAX_PDF_FILE_BYTES, PDF_FILE_EXT, extractPdf, type PdfImage } from './pdf.js';

export const IMAGE_FILE_MIME: Record<string, OcrImage['mime']> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
};
export const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024;
/** OCR of one image; on timeout the file is treated as not scannable. */
export const OCR_TIMEOUT_MS = 30_000;

async function base64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : '');
    r.onerror = () => reject(new Error('read'));
    r.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}

/** Text in an image, read by the offscreen OCR document; undefined if that failed. */
export async function recognise(blob: Blob, mime: OcrImage['mime']): Promise<string | undefined> {
  if (blob.size === 0 || blob.size > MAX_IMAGE_FILE_BYTES) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), OCR_TIMEOUT_MS);
  });
  try {
    const raw = await Promise.race([base64(blob).then((data) => sendRaw({ kind: 'ocr', image: { mime, data } })), timeout]);
    const reply = OcrReply.safeParse(raw);
    if (!reply.success) reportError('dlp_ocr');
    return reply.success ? reply.data.text : undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** A PDF page image as something the OCR document can decode. */
async function pdfImageBlob(img: PdfImage): Promise<{ blob: Blob; mime: OcrImage['mime'] } | undefined> {
  if (img.kind === 'jpeg') return { blob: new Blob([img.data.slice()], { type: 'image/jpeg' }), mime: 'image/jpeg' };
  const rgba = new Uint8ClampedArray(img.width * img.height * 4);
  for (let p = 0, s = 0; p < rgba.length; p += 4, s += img.channels) {
    const r = img.data[s] ?? 0;
    rgba[p] = r;
    rgba[p + 1] = img.channels === 3 ? (img.data[s + 1] ?? 0) : r;
    rgba[p + 2] = img.channels === 3 ? (img.data[s + 2] ?? 0) : r;
    rgba[p + 3] = 255;
  }
  const canvas = new OffscreenCanvas(img.width, img.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;
  ctx.putImageData(new ImageData(rgba, img.width, img.height), 0, 0);
  return { blob: await canvas.convertToBlob({ type: 'image/png' }), mime: 'image/png' };
}

async function pdfText(bytes: Uint8Array): Promise<string | undefined> {
  const pdf = await extractPdf(bytes);
  if (!pdf) return undefined;
  if (pdf.scannedPages === 0) return pdf.text;
  // Scanned pages: their images go through OCR, one at a time.
  const { images } = await pdf.images();
  const parts = [pdf.text];
  for (const img of images) {
    const b = await pdfImageBlob(img);
    const text = b && (await recognise(b.blob, b.mime));
    if (text) parts.push(text);
  }
  return parts.join('\n\n');
}

export async function extractFileText(file: File, ext: string): Promise<string | undefined> {
  if (OFFICE_FILE_EXT.has(ext) && file.size <= MAX_OFFICE_FILE_BYTES) return extractOfficeText(new Uint8Array(await file.arrayBuffer()), ext);
  if (LEGACY_OFFICE_FILE_EXT.has(ext) && file.size <= MAX_LEGACY_OFFICE_FILE_BYTES) return extractLegacyText(new Uint8Array(await file.arrayBuffer()), ext);
  if (ext === PDF_FILE_EXT && file.size <= MAX_PDF_FILE_BYTES) return pdfText(new Uint8Array(await file.arrayBuffer()));
  const mime = IMAGE_FILE_MIME[ext] ?? OCR_MIME_TYPES.find((m) => m === file.type);
  if (mime) return recognise(file, mime);
  return undefined;
}
