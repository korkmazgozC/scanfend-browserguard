// ocr-wasm.js: the Tesseract WebAssembly engine (see assets.ts).
import wasm from 'tesseract.js-core/tesseract-core-simd-lstm.wasm';
import { provideWasm } from './assets.js';

provideWasm(wasm);
