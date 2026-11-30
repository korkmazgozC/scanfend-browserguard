// The OCR engine's binary assets (ADR-0019), each in its own script so no file in the package
// exceeds the 5 MB that addons.mozilla.org parses (ADR-0022). offscreen.html loads ocr-wasm.js and
// ocr-model.js before offscreen.js; each puts its bytes on the page's global object.

export interface OcrAssets {
  __sbgOcrWasm?: unknown;
  __sbgOcrModel?: unknown;
}

const host = globalThis as typeof globalThis & OcrAssets;

export function provideWasm(bytes: Uint8Array): void {
  host.__sbgOcrWasm = bytes;
}

export function provideModel(bytes: Uint8Array): void {
  host.__sbgOcrModel = bytes;
}

/** The engine and the gzipped Turkish model; throws when a script did not load. */
export function takeAssets(): { wasm: Uint8Array; modelGz: Uint8Array } {
  const { __sbgOcrWasm: wasm, __sbgOcrModel: modelGz } = host;
  if (!(wasm instanceof Uint8Array) || !(modelGz instanceof Uint8Array)) throw new Error('ocr_assets');
  return { wasm, modelGz };
}
