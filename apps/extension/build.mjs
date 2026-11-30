// Builds the extension into apps/extension/dist. `--dev` enables the storage.local test
// config (S1-06); `--watch` rebuilds on change. Release builds never contain dev code paths.
import { context, build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toFirefoxManifest } from './tools/firefox.mjs';

const dev = process.argv.includes('--dev');
const watch = process.argv.includes('--watch');
// Manual testing only (docs/MANUAL-TEST.md §10): a drill is due as soon as the campaign starts.
const drillNow = process.argv.includes('--drill-now');
// `--channel=crx`: the self-hosted package (ADR-0016) carries the public key (fixed extension id)
// and the update URL. Store and unpacked builds carry neither: the stores reject both fields.
const crx = process.argv.includes('--channel=crx');
// `--browser=firefox` (ADR-0022): Firefox manifest and target; `--channel=xpi` adds the update URL
// of the self-distributed signed .xpi.
const firefox = process.argv.includes('--browser=firefox');
const xpi = process.argv.includes('--channel=xpi');
if (crx && firefox) throw new Error('--channel=crx is for Chromium builds');
if (xpi && !firefox) throw new Error('--channel=xpi needs --browser=firefox');
const root = fileURLToPath(new URL('.', import.meta.url));
// `--out=<dir>` builds elsewhere (the e2e tests use a dev build in dist-e2e next to the release dist).
const outArg = process.argv.find((a) => a.startsWith('--out='));
const out = outArg ? resolve(root, outArg.slice('--out='.length)) : `${root}${firefox ? 'dist-firefox' : 'dist'}`;

rmSync(out, { recursive: true, force: true });
mkdirSync(`${out}/pages`, { recursive: true });

const common = {
  bundle: true,
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  target: [firefox ? 'firefox128' : 'chrome120'],
  legalComments: 'none',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  define: { __DEV__: JSON.stringify(dev), __DRILL_NOW__: JSON.stringify(drillNow) },
  logLevel: 'info',
};

const entries = [
  { entryPoints: [`${root}src/background/index.ts`], outfile: `${out}/background.js`, format: 'esm' },
  { entryPoints: [`${root}src/content/index.ts`], outfile: `${out}/content.js`, format: 'iife' },
  { entryPoints: [`${root}src/main-world/clipboard-hook.ts`], outfile: `${out}/clipboard-hook.js`, format: 'iife' },
  { entryPoints: [`${root}src/pages/blocked.ts`], outfile: `${out}/pages/blocked.js`, format: 'iife' },
  { entryPoints: [`${root}src/pages/welcome.ts`], outfile: `${out}/pages/welcome.js`, format: 'iife' },
  { entryPoints: [`${root}src/pages/options.ts`], outfile: `${out}/pages/options.js`, format: 'iife' },
  // ADR-0019: OCR engine and Turkish model, embedded so nothing is fetched at run time. The
  // Emscripten glue only reaches for Node's modules when it runs under Node.
  {
    entryPoints: [`${root}src/offscreen/ocr.ts`],
    outfile: `${out}/offscreen.js`,
    format: 'iife',
    external: ['fs', 'path', 'crypto'],
  },
  // ADR-0022: engine and model in their own scripts, each under addons.mozilla.org's 5 MB limit.
  { entryPoints: [`${root}src/offscreen/wasm-script.ts`], outfile: `${out}/ocr-wasm.js`, format: 'iife', loader: { '.wasm': 'binary' } },
  { entryPoints: [`${root}src/offscreen/model-script.ts`], outfile: `${out}/ocr-model.js`, format: 'iife', loader: { '.gz': 'binary' } },
];

function copyStatic() {
  let manifest = JSON.parse(readFileSync(`${root}manifest.json`, 'utf8'));
  manifest.version = JSON.parse(readFileSync(`${root}package.json`, 'utf8')).version;
  const signing = JSON.parse(readFileSync(`${root}signing.json`, 'utf8'));
  if (crx) {
    manifest.key = signing.publicKey;
    manifest.update_url = signing.updateUrl;
  }
  if (firefox) {
    const updateUrl = xpi ? signing.updateUrl.replace(/updates\.xml$/, 'updates-firefox.json') : undefined;
    manifest = toFirefoxManifest(manifest, updateUrl ? { updateUrl } : {});
  }
  writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2));
  if (!firefox) cpSync(`${root}managed_schema.json`, `${out}/managed_schema.json`);
  cpSync(`${root}src/pages/blocked.html`, `${out}/pages/blocked.html`);
  cpSync(`${root}src/pages/welcome.html`, `${out}/pages/welcome.html`);
  cpSync(`${root}src/pages/options.html`, `${out}/pages/options.html`);
  cpSync(`${root}src/pages/offscreen.html`, `${out}/pages/offscreen.html`);
  cpSync(`${root}src/pages/page.css`, `${out}/pages/page.css`);
  // Licences of the third-party code bundled into the package (Apache-2.0 asks for the text).
  const bundled = ['preact', 'zod', 'tldts', 'tesseract.js-core'];
  const notices = bundled.map((p) => `==== ${p} ====\n\n${readFileSync(`${root}node_modules/${p}/LICENSE`, 'utf8').trim()}\n`);
  notices.push(
    '==== @tesseract.js-data/tur (tur.traineddata, 4.0.0_best_int) ====\n\n' +
      'Trained model from https://github.com/tesseract-ocr/tessdata_best, Apache License 2.0 (text above, under tesseract.js-core);\n' +
      'packaged by the tesseract.js project, MIT License.\n',
  );
  writeFileSync(`${out}/THIRD_PARTY_LICENSES.txt`, notices.join('\n'));
  mkdirSync(`${out}/icons`, { recursive: true });
  for (const size of [16, 32, 48, 128]) cpSync(`${root}icons/icon-${size}.png`, `${out}/icons/icon-${size}.png`);
  for (const lang of ['tr', 'en']) {
    // locales/<lang>.json is authored in chrome.i18n "messages.json" format.
    mkdirSync(`${out}/_locales/${lang}`, { recursive: true });
    cpSync(`${root}locales/${lang}.json`, `${out}/_locales/${lang}/messages.json`);
  }
}

copyStatic();
if (watch) {
  for (const e of entries) await (await context({ ...common, ...e })).watch();
  console.log('watching…');
} else {
  await Promise.all(entries.map((e) => build({ ...common, ...e })));
}
