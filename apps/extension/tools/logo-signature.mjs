// Computes the brightness grid of a logo (src/content/tr-logo.ts) for tr-logo-data.ts.
//   node tools/logo-signature.mjs <brand-id>=<image url or file> [...]
// The picture is drawn by Chromium exactly as the content script draws it; only the grid is
// printed, the picture is not stored. Run it again when a brand changes its logo.
/* global fetch, document */
import { chromium } from '@playwright/test';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const TYPES = { svg: 'image/svg+xml', png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

async function bytes(source) {
  if (!/^https:\/\//.test(source)) {
    const ext = source.split('.').pop()?.toLowerCase() ?? '';
    return { body: await readFile(source), type: TYPES[ext] ?? 'image/png' };
  }
  const res = await fetch(source, { headers: { 'user-agent': 'Mozilla/5.0 logo-signature' } });
  if (!res.ok) throw new Error(`${source}: HTTP ${res.status}`);
  const header = (res.headers.get('content-type') ?? '').split(';')[0].trim();
  const ext = new URL(source).pathname.split('.').pop()?.toLowerCase() ?? '';
  return { body: Buffer.from(await res.arrayBuffer()), type: header.startsWith('image/') ? header : (TYPES[ext] ?? 'image/png') };
}

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/content/tr-logo.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  write: false,
  logLevel: 'silent',
});
const { logoSignature } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);

const browser = await chromium.launch(process.env.SBG_CHROMIUM ? { executablePath: process.env.SBG_CHROMIUM } : {});
const page = await browser.newPage();
try {
  for (const arg of process.argv.slice(2)) {
    const at = arg.indexOf('=');
    const brand = arg.slice(0, at);
    const { body, type } = await bytes(arg.slice(at + 1));
    await page.setContent('<!doctype html><img id="logo">');
    const drawn = await page.evaluate(
      async ([src]) => {
        const img = document.getElementById('logo');
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, 64, 64);
        return { ratio: img.naturalWidth / img.naturalHeight, data: Array.from(ctx.getImageData(0, 0, 64, 64).data) };
      },
      [`data:${type};base64,${body.toString('base64')}`],
    );
    const signature = logoSignature(drawn.data);
    if (!signature) {
      process.stdout.write(`  // ${brand}: no contrast over white, not usable\n`);
      continue;
    }
    process.stdout.write(`  { brand: '${brand}', ratio: ${drawn.ratio.toFixed(2)}, signature: '${signature}' },\n`);
  }
} finally {
  await browser.close();
}
