// @vitest-environment happy-dom
// ADR-0022: Firefox has no chrome.offscreen; its background page has a document, so the OCR page
// runs there in a hidden frame instead. Chromium keeps the offscreen document (ADR-0019).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sent: unknown[] = [];
const alarms: string[] = [];

function stubChrome(withOffscreen: boolean) {
  const offscreen = {
    hasDocument: vi.fn(async () => false),
    createDocument: vi.fn(async () => undefined),
    closeDocument: vi.fn(async () => undefined),
    Reason: { BLOBS: 'BLOBS' },
  };
  vi.stubGlobal('chrome', {
    runtime: {
      getURL: (p: string) => `moz-extension://abc/${p}`,
      sendMessage: async (m: unknown) => {
        sent.push(m);
        return { text: 'okundu' };
      },
    },
    alarms: { create: async (name: string) => void alarms.push(name) },
    ...(withOffscreen ? { offscreen } : {}),
  });
  return offscreen;
}

const IMAGE = { mime: 'image/png' as const, data: 'aGVsbG8=' };

beforeEach(() => {
  vi.resetModules();
  sent.length = 0;
  alarms.length = 0;
  document.body.replaceChildren();
});
afterEach(() => vi.unstubAllGlobals());

// happy-dom does not load frame sources; fire the load event the browser would.
function loadFramesSoon() {
  const timer = setInterval(() => {
    for (const f of Array.from(document.querySelectorAll('iframe'))) f.dispatchEvent(new Event('load'));
  }, 5);
  return () => clearInterval(timer);
}

describe('OCR host', () => {
  it('uses the offscreen document where the API exists (Chromium)', async () => {
    const offscreen = stubChrome(true);
    const { recogniseImage, closeOffscreen } = await import('../src/background/ocr.js');
    expect(await recogniseImage(IMAGE)).toEqual({ text: 'okundu' });
    expect(offscreen.createDocument).toHaveBeenCalledTimes(1);
    expect(document.querySelector('iframe')).toBeNull();
    await closeOffscreen();
    expect(offscreen.hasDocument).toHaveBeenCalled();
  });

  it('falls back to one hidden frame in the background page (Firefox) and removes it when idle', async () => {
    stubChrome(false);
    const stop = loadFramesSoon();
    const { recogniseImage, closeOffscreen } = await import('../src/background/ocr.js');
    expect(await recogniseImage(IMAGE)).toEqual({ text: 'okundu' });
    expect(await recogniseImage(IMAGE)).toEqual({ text: 'okundu' });
    stop();
    const frames = document.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect(frames[0]?.getAttribute('src')).toBe('moz-extension://abc/pages/offscreen.html');
    expect(sent).toEqual([
      { target: 'offscreen', kind: 'ocr', image: IMAGE },
      { target: 'offscreen', kind: 'ocr', image: IMAGE },
    ]);
    expect(alarms).toContain('ocrIdle');
    await closeOffscreen();
    expect(document.querySelector('iframe')).toBeNull();
  });
});

describe('OCR assets (ADR-0022)', () => {
  it('are taken from the two asset scripts and refused when one is missing', async () => {
    const { provideModel, provideWasm, takeAssets } = await import('../src/offscreen/assets.js');
    expect(() => takeAssets()).toThrow('ocr_assets');
    provideWasm(new Uint8Array([0, 97, 115, 109]));
    expect(() => takeAssets()).toThrow('ocr_assets');
    provideModel(new Uint8Array([31, 139]));
    expect(takeAssets()).toEqual({ wasm: new Uint8Array([0, 97, 115, 109]), modelGz: new Uint8Array([31, 139]) });
  });
});
