// S2-03: DLP on the composers of the main AI sites. Each fixture (test/e2e/sites) rebuilds the
// site's composer with its real editor library (ProseMirror, Quill, Lexical, React); what the site
// would send is read from the editor's own state. Paste goes through the real clipboard (Ctrl+V)
// and typing through the keyboard, as a user would do it.
import type { Page, Worker } from '@playwright/test';
import { cardShown, expect, siteUrl, test, type SiteKey } from './harness.js';

interface Site {
  key: SiteKey;
  composer: string;
  send: string;
  file: string;
}

const SITES: Site[] = [
  { key: 'chatgpt', composer: '#mobile-composer-prompt', send: 'button[data-composer-submit]', file: '#octane-mobile-composer-files-input' },
  { key: 'gemini', composer: 'rich-textarea .ql-editor', send: '.send-button button', file: 'input[type="file"]' },
  { key: 'claude', composer: 'div.ProseMirror', send: 'button[aria-label="Send message"]', file: 'input[data-testid="file-upload"]' },
  { key: 'copilot', composer: '#userInput', send: 'button[data-testid="submit-button"]', file: 'input[type="file"]' },
  { key: 'perplexity', composer: 'div[data-lexical-editor="true"]', send: 'button[aria-label="Gönder"]', file: 'input[type="file"]' },
  { key: 'deepseek', composer: '#chat-input', send: 'div[role="button"].send', file: 'input[type="file"]' },
];

const CARD = '4969653287101221';
const IBAN = 'TR820082101034131647525534';
const TCKN = '20433218148';

const sent = (page: Page) => page.evaluate(() => window.__site.sent);
const received = (page: Page) => page.evaluate(() => window.__site.files);
const shown = (page: Page, site: Site) =>
  page.locator(site.composer).evaluate((el) => (el instanceof HTMLTextAreaElement ? el.value : (el as HTMLElement).innerText).trim());
const queue = (sw: Worker) =>
  sw.evaluate(async () => ((await chrome.storage.local.get('queue')).queue ?? []) as { type: string; action?: string; aiTool?: string; channel?: string }[]);

async function open(page: Page, site: Site) {
  await page.goto(siteUrl(site.key));
  await page.locator(site.composer).waitFor();
  await page.locator(site.composer).focus();
}

async function paste(page: Page, site: Site, text: string) {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.locator(site.composer).focus();
  await page.keyboard.press('ControlOrMeta+V');
}

/** Reason textarea is focused when the warn card opens: Tab → Cancel, Tab → Continue. */
async function warnContinue(page: Page, reason: string) {
  await page.keyboard.type(reason);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
}

async function warnCancel(page: Page) {
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
}

for (const site of SITES) {
  test.describe(`AI site: ${site.key}`, () => {
    test('clean prompts go out with Enter and with the send button; no card', async ({ page }) => {
      await open(page, site);
      await page.keyboard.type('merhaba dünya');
      await page.keyboard.press('Enter');
      await expect.poll(() => sent(page)).toEqual(['merhaba dünya']);
      await page.locator(site.composer).focus();
      await page.keyboard.type('ikinci soru');
      await page.locator(site.send).click();
      await expect.poll(() => sent(page)).toEqual(['merhaba dünya', 'ikinci soru']);
      expect(await cardShown(page)).toBe(0);
    });

    test('block: a pasted card number never reaches the editor; the event names the tool, not the value', async ({ page, sw }) => {
      await open(page, site);
      await paste(page, site, `kart ${CARD}`);
      await expect.poll(() => cardShown(page)).toBe(1);
      expect(await shown(page, site)).toBe('');
      await expect.poll(async () => (await queue(sw)).filter((e) => e.type === 'dlp' && e.action === 'block').map((e) => `${e.aiTool}:${e.channel}`)).toEqual([`${site.key}:paste`]);
      expect(JSON.stringify(await queue(sw))).not.toContain(CARD);
      expect(await sent(page)).toEqual([]);
    });

    test('mask: a pasted IBAN is masked in the editor state and in what is sent', async ({ page }) => {
      await open(page, site);
      await paste(page, site, `IBAN ${IBAN} lütfen`);
      const masked = `IBAN ${'*'.repeat(26)} lütfen`;
      await expect.poll(() => shown(page, site)).toBe(masked);
      await page.locator(site.composer).focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => sent(page)).toEqual([masked]);
    });

    test('warn on send: cancel keeps it unsent; continue with a reason sends the original', async ({ page, sw }) => {
      await open(page, site);
      await page.keyboard.type(`TC ${TCKN} kontrol`);
      await page.keyboard.press('Enter');
      await expect.poll(() => cardShown(page)).toBe(1);
      await warnCancel(page);
      await expect.poll(() => cardShown(page)).toBe(0);
      expect(await sent(page)).toEqual([]);
      await expect.poll(async () => (await queue(sw)).some((e) => e.type === 'dlp' && e.action === 'warn' && e.channel === 'submit')).toBe(true);

      await page.locator(site.composer).focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => cardShown(page)).toBe(1);
      await warnContinue(page, 'test verisi');
      await expect.poll(() => sent(page)).toEqual([`TC ${TCKN} kontrol`]);
      await expect.poll(async () => (await queue(sw)).some((e) => e.action === 'warn_override' && e.aiTool === site.key)).toBe(true);
    });

    test('block on send: a typed card number is not sent with the send button', async ({ page }) => {
      await open(page, site);
      await page.keyboard.type('kart 4969 6532 8710 1221');
      await page.locator(site.send).click();
      await expect.poll(() => cardShown(page)).toBe(1);
      await page.waitForTimeout(200);
      expect(await sent(page)).toEqual([]);
    });

    test('files: a .csv with card numbers is held back; a clean file goes through', async ({ page }) => {
      await open(page, site);
      const input = page.locator(site.file);
      await input.setInputFiles({ name: 'musteriler.csv', mimeType: 'text/csv', buffer: Buffer.from(`ad,kart\nx,${CARD}\n`) });
      await expect.poll(() => cardShown(page)).toBe(1);
      await page.waitForTimeout(200);
      expect(await received(page)).toEqual([]);
      await input.setInputFiles({ name: 'notlar.txt', mimeType: 'text/plain', buffer: Buffer.from('toplanti notlari') });
      await expect.poll(() => received(page)).toEqual(['toplanti notlari']);
    });
  });
}

test.describe('AI site: chatgpt page chrome', () => {
  test("a dialog's own submit button (Kapat) is not the send button", async ({ page }) => {
    const site = SITES[0] as Site;
    await open(page, site);
    await page.keyboard.type(`kart ${CARD}`);
    await page.evaluate(() => (document.getElementById('upsell') as HTMLDialogElement).showModal());
    await page.getByRole('button', { name: 'Kapat' }).click();
    await expect(page.locator('#upsell')).not.toHaveAttribute('open');
    expect(await cardShown(page)).toBe(0);
    expect(await sent(page)).toEqual([]);
  });
});
