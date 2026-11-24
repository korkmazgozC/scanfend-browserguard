// Shared Playwright harness: the built extension loaded into Chromium, real hostnames routed to
// local fixtures (content scripts run on the real hostnames), a default test policy.
import { chromium, expect, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = fileURLToPath(new URL('.', import.meta.url));
const dist = join(here, '../../dist');
const malicious = join(here, '../../../../test/malicious-pages');
const fixture = (p: string) => readFileSync(p, 'utf8');

function chromiumPath(): string | undefined {
  if (process.env.SBG_CHROMIUM) return process.env.SBG_CHROMIUM;
  const cache = join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!existsSync(cache)) return undefined;
  const dirs = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const d of dirs) {
    const exe = join(cache, d, 'chrome-win64', 'chrome.exe');
    if (existsSync(exe)) return exe;
  }
  return undefined;
}

export const DEFAULT_TEST_POLICY = {
  version: 1,
  mode: 'enforce',
  dlp: {
    enabled: true,
    actions: { tckn: 'warn', vkn: 'warn', iban: 'mask', card: 'block', email_bulk: 'warn', phone_bulk: 'warn' },
    allowedAiTools: [],
  },
  password: { enabled: true, idpDomains: ['login.microsoftonline.com', 'accounts.google.com'], allowDomains: [] },
  phishing: { enabled: true, blocklistVersion: 'test' },
  clickfix: { enabled: true, action: 'block' },
};

export const test = base.extend<{ context: BrowserContext; sw: Worker; page: Page }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const executablePath = chromiumPath();
    const context = await chromium.launchPersistentContext('', {
      // Without an explicit binary, 'chromium' picks the full browser in new headless mode; the
      // default headless shell (used on Linux CI) cannot load extensions.
      ...(executablePath ? { executablePath } : { channel: 'chromium' }),
      headless: true,
      // SBG_LANG picks the browser UI language (chrome.i18n), e.g. for store screenshots.
      ...(process.env['SBG_LANG'] !== undefined ? { locale: process.env['SBG_LANG'] } : {}),
      args: [
        `--disable-extensions-except=${dist}`,
        `--load-extension=${dist}`,
        '--headless=new',
        ...(process.env['SBG_LANG'] !== undefined ? [`--lang=${process.env['SBG_LANG']}`] : []),
      ],
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const route = (pattern: string, body: string) =>
      context.route(pattern, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }));
    await route('https://chatgpt.com/**', fixture(join(here, 'fixtures/ai-chat.html')));
    await route('https://web.whatsapp.com/**', fixture(join(here, 'fixtures/messaging.html')));
    await route('https://mail.google.com/**', fixture(join(here, 'fixtures/webmail.html')));
    await route('https://notmail.sbg-test.com/**', fixture(join(here, 'fixtures/webmail.html')));
    await route('https://clickfix.sbg-test.com/**', fixture(join(malicious, 'clickfix.html')));
    await route('https://micros0ft-login.sbg-test.com/**', fixture(join(malicious, 'fake-login.html')));
    await route('https://login.microsoftonline.com/**', fixture(join(malicious, 'fake-login.html')));
    await route('https://evil.sbg-test.com/**', fixture(join(malicious, 'fake-login.html')));
    await route('https://xss.sbg-test.com/**', fixture(join(malicious, 'xss-event.html')));
    await route('https://realms.sbg-test.com/**', fixture(join(malicious, 'clickfix-realms.html')));
    await route('https://edevlet-dogrulama.sbg-test.com/**', fixture(join(malicious, 'fake-edevlet.html')));
    await route('https://giris.turkiye.gov.tr/**', fixture(join(malicious, 'fake-edevlet.html')));
    await route('https://yurtici-teslimat.sbg-test.com/**', fixture(join(malicious, 'fake-cargo.html')));
    await route('https://haber.sbg-test.com/**', fixture(join(malicious, 'bank-news.html')));
    await route('https://phish.sbg-blocked.com/**', '<h1>phish</h1>');
    await route('https://safe.sbg-test.com/**', '<h1>safe</h1><textarea></textarea>');
    await use(context);
    await context.close();
  },
  sw: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await sw.evaluate(async (policy) => {
      await chrome.storage.local.set({ policy: { policy, etag: 'test' }, blocklist: { version: 'test', domains: ['sbg-blocked.com'] } });
    }, DEFAULT_TEST_POLICY);
    await use(sw);
  },
  page: async ({ context, sw }, use) => {
    void sw;
    // The welcome tab opens on install; use a fresh page.
    await use(await context.newPage());
  },
});

export const cardShown = (page: Page) => page.locator('sbg-guard-ui').count();

export async function pasteText(page: Page, selector: string, text: string) {
  await page.evaluate(
    ([sel, value]) => {
      const el = document.querySelector(sel as string) as HTMLElement;
      el.focus();
      const dt = new DataTransfer();
      dt.setData('text/plain', value as string);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    [selector, text],
  );
}


export { expect };
