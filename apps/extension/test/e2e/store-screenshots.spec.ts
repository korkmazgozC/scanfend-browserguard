// Chrome Web Store / Edge Add-ons screenshots (1280x800) from the real built extension on local
// fixtures. Opt-in, not part of the e2e run:
//   SBG_STORE_SHOTS=1 SBG_LANG=tr pnpm --filter @sbg/extension exec playwright test store-screenshots
// Output: docs/store/screenshots/<lang>/NN-<scene>.png
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { aiChatDemo, fakeVerifyDemo } from './fixtures/store-demo.js';
import { cardShown, expect, here, pasteText, test } from './harness.js';

const lang = process.env['SBG_LANG'] === 'en' ? 'en' : 'tr';
const out = join(here, '../../../../docs/store/screenshots', lang);

test.skip(process.env['SBG_STORE_SHOTS'] !== '1', 'store screenshots are opt-in (SBG_STORE_SHOTS=1)');
test.use({ viewport: { width: 1280, height: 800 } });

// Neutral demo pages replace the bare e2e fixtures (routes added later take precedence).
test.beforeEach(async ({ context }) => {
  const html = (body: string) => ({ status: 200, contentType: 'text/html; charset=utf-8', body });
  await context.route('https://chatgpt.com/**', (r) => r.fulfill(html(aiChatDemo(lang))));
  await context.route('https://clickfix.sbg-test.com/**', (r) => r.fulfill(html(fakeVerifyDemo(lang))));
});

async function shot(page: Page, name: string) {
  mkdirSync(out, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400); // let the card's fade-in finish
  await page.screenshot({ path: join(out, `${name}.png`) });
}

test('01 DLP block: a card number pasted into an AI tool', async ({ page }) => {
  await page.goto('https://chatgpt.com/');
  await pasteText(page, '#prompt-textarea', 'kart 4969653287101221');
  await expect.poll(() => cardShown(page)).toBe(1);
  await shot(page, '01-dlp-block');
});

test('02 DLP warn: a national ID asks for a reason', async ({ page }) => {
  await page.goto('https://chatgpt.com/');
  await pasteText(page, '#prompt-textarea', 'TC 20433218148');
  await expect.poll(() => cardShown(page)).toBe(1);
  await page.keyboard.type(lang === 'tr' ? 'Test verisi, müşteri onayı var' : 'Test data, customer consent');
  await shot(page, '02-dlp-warn');
});

test('03 ClickFix: a page tries to put a command on the clipboard', async ({ page }) => {
  await page.goto('https://clickfix.sbg-test.com/');
  await page.click('#verify');
  await expect.poll(() => cardShown(page)).toBe(1);
  await shot(page, '03-clickfix');
});

test('04 Phishing: a blocklisted site is replaced by the block page', async ({ page }) => {
  await page.goto('https://phish.sbg-blocked.com/').catch(() => undefined);
  await expect.poll(() => page.url()).toMatch(/\/pages\/blocked\.html/);
  await shot(page, '04-blocked-page');
});

test('05 First run: what the extension does and does not collect', async ({ page, sw }) => {
  const id = new URL(sw.url()).host;
  await page.goto(`chrome-extension://${id}/pages/welcome.html`);
  await expect(page.locator('body')).not.toBeEmpty();
  await shot(page, '05-welcome');
});

test('00 icons (16/32/48/128) and the 440x280 promo tile from icons/icon.svg', async ({ page }) => {
  test.skip(lang !== 'tr', 'language independent; rendered once');
  const svg = readFileSync(join(here, '../../icons/icon.svg'), 'utf8');
  const iconDir = join(here, '../../icons');
  for (const size of [16, 32, 48, 128]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    await page.screenshot({ path: join(iconDir, `icon-${size}.png`), omitBackground: true });
  }
  const storeDir = join(here, '../../../../docs/store');
  await page.setViewportSize({ width: 440, height: 280 });
  await page.setContent(`<html><body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 34px;box-sizing:border-box;
    background:linear-gradient(135deg,#0f1b3d,#1d4ed8);font-family:'Segoe UI',system-ui,sans-serif;color:#fff">
    ${svg.replace('<svg ', '<svg width="96" height="96" ')}
    <div><div style="font-size:26px;font-weight:700;line-height:1.15">Scanfend<br>Browser Guard</div>
    <div style="font-size:14px;opacity:.85;margin-top:10px;line-height:1.4">Yapay zekaya veri sızıntısı, kimlik avı<br>ve ClickFix koruması</div></div></body></html>`);
  await page.screenshot({ path: join(storeDir, 'promo-small-440x280.png') });
});
