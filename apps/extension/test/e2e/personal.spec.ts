// ADR-0015: personal mode on the release build. Nothing is configured: the built-in policy
// protects, the options page changes it, and no event is kept.
import type { Worker } from '@playwright/test';
import { cardShown, expect, pasteText, test } from './harness.js';

test.use({ mode: 'personal' });

const extId = (sw: Worker) => new URL(sw.url()).host;
const queue = (sw: Worker) => sw.evaluate(async () => ((await chrome.storage.local.get('queue')).queue ?? []) as unknown[]);

test('the welcome page explains personal use and links to the settings', async ({ page, sw }) => {
  await page.goto(`chrome-extension://${extId(sw)}/pages/welcome.html`);
  await expect(page.locator('#settings')).toBeVisible();
  await expect(page.locator('#intro')).not.toHaveText('');
  await expect(page.locator('#intro')).not.toHaveText(/irketiniz|company installed/);
});

test('built-in policy blocks a card; the settings page turns it into a warning', async ({ page, sw }) => {
  await page.goto('https://chatgpt.com/');
  await pasteText(page, '#prompt-textarea', 'kart 4969653287101221');
  await expect.poll(() => cardShown(page)).toBe(1);
  await expect(page.locator('#prompt-textarea')).toHaveValue('');

  const options = await page.context().newPage();
  await options.goto(`chrome-extension://${extId(sw)}/pages/options.html`);
  await expect(options.locator('#mode-personal')).toBeVisible();
  await expect(options.locator('#act-card')).toHaveValue('block');
  await options.selectOption('#act-card', 'mask');
  await options.click('#save');
  await expect(options.locator('#status')).not.toHaveText('');
  await expect.poll(() => sw.evaluate(async () => ((await chrome.storage.local.get('localPolicy')).localPolicy as { dlp: { actions: { card: string } } } | undefined)?.dlp.actions.card)).toBe('mask');

  await page.reload();
  await pasteText(page, '#prompt-textarea', 'kart 4969653287101221');
  await expect(page.locator('#prompt-textarea')).toHaveValue(`kart ${'*'.repeat(16)}`);
  expect(await queue(sw)).toEqual([]);

  await options.reload();
  await expect(options.locator('#act-card')).toHaveValue('mask');
  await options.click('#reset');
  await expect(options.locator('#act-card')).toHaveValue('block');
});

test('a bad domain is named and nothing is saved', async ({ page, sw }) => {
  await page.goto(`chrome-extension://${extId(sw)}/pages/options.html`);
  await page.fill('#pw-allow', 'intranet.example.com\nhttps://nope/');
  await page.click('#save');
  await expect(page.locator('#status')).toContainText('https://nope/');
  expect(await sw.evaluate(async () => (await chrome.storage.local.get('localPolicy')).localPolicy)).toBeUndefined();
});

test('a secret key pasted into an AI tool asks for a reason by default (ADR-0017)', async ({ page }) => {
  await page.goto('https://chatgpt.com/');
  // Assembled at run time so the source holds no token-shaped literal for secret scanners.
  const token = ['gh', 'p_', 'AbCdEf0123'.repeat(4).slice(0, 36)].join('');
  await pasteText(page, '#prompt-textarea', `deploy token: ${token}`);
  await expect.poll(() => cardShown(page)).toBe(1);
  await expect(page.locator('#prompt-textarea')).toHaveValue('');
});

test.describe('a reused password on an ordinary site (personal mode)', () => {
  const pw = 'Kisisel-Sifre-2026!';
  const SITE =
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Journal portal</title></head><body><h1>Researcher sign in</h1>' +
    '<form id="f"><input id="u" type="text" name="user"><input id="p" type="password" name="pass"><button id="go" type="submit">Sign in</button></form>' +
    '<script>window.submitted = 0; document.getElementById("f").addEventListener("submit", (e) => { e.preventDefault(); window.submitted++; });</script></body></html>';
  const submitted = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { submitted: number }).submitted);
  const allowList = (sw: Worker) =>
    sw.evaluate(async () => (await chrome.storage.local.get('pwKeptSites')).pwKeptSites as string[] | undefined);

  test.beforeEach(async ({ page, context, sw }) => {
    await context.route('https://dergi.sbg-test.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: SITE }));
    await page.goto('https://login.microsoftonline.com/');
    await page.fill('#i0116', 'user@example.com');
    await page.fill('#i0118', pw);
    await page.click('#idSIButton9');
    // PBKDF2 runs in the service worker and can take seconds on a slow machine.
    await expect
      .poll(() => sw.evaluate(async () => (((await chrome.storage.local.get('pwHashes')).pwHashes as string[] | undefined) ?? []).length), { timeout: 30_000 })
      .toBe(1);
  });

  test('the user can keep using it: the site is remembered and sign-in goes through', async ({ page, sw }) => {
    await page.goto('https://dergi.sbg-test.com/');
    await page.locator('#p').pressSequentially(pw);
    await expect.poll(() => cardShown(page), { timeout: 10_000 }).toBe(1);
    await expect(page.locator('#p')).toHaveValue(pw); // kept until the user decides
    await page.keyboard.press('Shift+Tab'); // focus starts on "Clear the password"
    await page.keyboard.press('Enter');
    await expect.poll(() => cardShown(page)).toBe(0);
    await expect.poll(() => allowList(sw)).toEqual(['dergi.sbg-test.com']);
    await expect(page.locator('#p')).toHaveValue(pw);
    await page.click('#go');
    await expect.poll(() => submitted(page)).toBe(1);

    await page.reload();
    await page.locator('#p').pressSequentially(pw);
    await page.click('#go');
    await expect.poll(() => submitted(page)).toBe(1);
    expect(await cardShown(page)).toBe(0);
  });

  test('the default button clears the password and nothing is remembered', async ({ page, sw }) => {
    await page.goto('https://dergi.sbg-test.com/');
    await page.locator('#p').pressSequentially(pw);
    await expect.poll(() => cardShown(page), { timeout: 10_000 }).toBe(1);
    await page.keyboard.press('Enter');
    await expect(page.locator('#p')).toHaveValue('');
    expect(await submitted(page)).toBe(0);
    expect(await allowList(sw)).toBeUndefined();
    // Typing it again asks again, instead of leaving a form that does nothing.
    await expect.poll(() => cardShown(page)).toBe(0);
    await page.locator('#p').pressSequentially(pw);
    await expect.poll(() => cardShown(page), { timeout: 10_000 }).toBe(1);
  });

  test('a page that looks like a fake sign-in page gets no such offer', async ({ page, sw }) => {
    await page.goto('https://evil.sbg-test.com/');
    await page.locator('#i0118').pressSequentially(pw);
    // The plain block card: the field is cleared at once and there is no second button to reach.
    await expect(page.locator('#i0118')).toHaveValue('', { timeout: 10_000 });
    expect(await cardShown(page)).toBe(1);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(500);
    expect(await allowList(sw)).toBeUndefined();
  });
});
