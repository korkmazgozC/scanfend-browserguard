// esbuild's binary loader turns these imports into Uint8Array (build.mjs).
declare module '*.wasm' {
  const bytes: Uint8Array;
  export default bytes;
}
declare module '*.traineddata.gz' {
  const bytes: Uint8Array;
  export default bytes;
}

// The parts of the tesseract.js-core Emscripten module used by src/offscreen/ocr.ts.
declare module 'tesseract.js-core/tesseract-core-simd-lstm.js' {
  interface TessBaseAPI {
    Init(datapath: null, language: string, oem: number): number;
    SetImageFile(exif: number, angle: number): number;
    Recognize(monitor: null): number;
    GetUTF8Text(): string;
    Clear(): void;
  }
  interface TesseractModule {
    FS: { writeFile(path: string, data: Uint8Array): void; unlink(path: string): void };
    TessBaseAPI: new () => TessBaseAPI;
  }
  const TesseractCore: (options: { wasmBinary: Uint8Array; print?: (s: string) => void; printErr?: (s: string) => void }) => Promise<TesseractModule>;
  export default TesseractCore;
}
