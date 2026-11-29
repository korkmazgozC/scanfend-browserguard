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
