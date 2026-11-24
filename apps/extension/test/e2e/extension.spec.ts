// End-to-end tests with the built extension loaded into Chromium. Real sites are replaced by
// local fixtures via request routing, so content scripts run on the real hostnames.
import { chromium, expect, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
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

const DEFAULT_TEST_POLICY = {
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

const test = base.extend<{ context: BrowserContext; sw: Worker; page: Page }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const executablePath = chromiumPath();
    const context = await chromium.launchPersistentContext('', {
      ...(executablePath ? { executablePath } : {}),
      headless: true,
      args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--headless=new'],
    });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const route = (pattern: string, body: string) =>
      context.route(pattern, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }));
    await route('https://chatgpt.com/**', fixture(join(here, 'fixtures/ai-chat.html')));
    await route('https://clickfix.sbg-test.com/**', fixture(join(malicious, 'clickfix.html')));
    await route('https://micros0ft-login.sbg-test.com/**', fixture(join(malicious, 'fake-login.html')));
    await route('https://login.microsoftonline.com/**', fixture(join(malicious, 'fake-login.html')));
    await route('https://evil.sbg-test.com/**', fixture(join(malicious, 'fake-login.html')));
    await route('https://xss.sbg-test.com/**', fixture(join(malicious, 'xss-event.html')));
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

const cardShown = (page: Page) => page.locator('sbg-guard-ui').count();

async function pasteText(page: Page, selector: string, text: string) {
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

test.describe('GenAI DLP', () => {
  test('block: card number is not pasted and a card is shown', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'kart 4969653287101221');
    await expect.poll(() => cardShown(page)).toBe(1);
    await expect(page.locator('#prompt-textarea')).toHaveValue('');
  });

  test('mask: IBAN is pasted as *** and the value never reaches the page', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'IBAN TR820082101034131647525534 lütfen');
    await expect(page.locator('#prompt-textarea')).toHaveValue(`IBAN ${'*'.repeat(26)} lütfen`);
  });

  test('warn: continue with a reason inserts the original text', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'TC 20433218148');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.keyboard.type('test verisi'); // reason textarea is auto-focused
    await page.keyboard.press('Tab'); // → Cancel
    await page.keyboard.press('Tab'); // → Continue
    await page.keyboard.press('Enter');
    await expect(page.locator('#prompt-textarea')).toHaveValue('TC 20433218148');
  });

  test('submit: Enter with a card number is blocked; clean text is sent', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    const ta = page.locator('#prompt-textarea');
    await ta.fill('merhaba');
    await ta.press('Enter');
    await expect.poll(() => page.evaluate(() => (window as unknown as { sent: string[] }).sent)).toEqual(['merhaba']);
    await ta.fill('kart 4969 6532 8710 1221');
    await ta.press('Enter');
    await expect.poll(() => cardShown(page)).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { sent: string[] }).sent)).toEqual(['merhaba']);
  });

  test('file input: card numbers in a .csv are blocked', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await page.locator('#file').setInputFiles({ name: 'liste.csv', mimeType: 'text/csv', buffer: Buffer.from('ad,kart\nx,4969653287101221\n') });
    await expect.poll(() => cardShown(page)).toBe(1);
    expect(await page.evaluate(() => (window as unknown as { files: string[] }).files)).toEqual([]);
  });

  test('DLP is inactive outside the AI catalog', async ({ page }) => {
    await page.goto('https://safe.sbg-test.com/');
    await pasteText(page, 'textarea', 'kart 4969653287101221');
    await page.waitForTimeout(300);
    expect(await cardShown(page)).toBe(0);
  });
});

test.describe('ClickFix', () => {
  test('page cannot write a command to the clipboard; normal copy works', async ({ page }) => {
    await page.goto('https://clickfix.sbg-test.com/');
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await page.click('#verify');
    await expect.poll(() => cardShown(page)).toBe(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('before');

    await page.reload();
    await page.click('#verify-exec');
    expect(await page.evaluate(() => (window as unknown as { results: { exec: boolean } }).results.exec)).toBe(false);
    await page.reload(); // the warning card's backdrop (correctly) blocks further clicks
    await page.click('#verify-setdata');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('before');

    await page.reload();
    await page.click('#copy-safe');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('npm install preact');
  });

  test('forged events cannot inject HTML or remove the hook', async ({ page }) => {
    await page.goto('https://xss.sbg-test.com/');
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({ xss: (window as unknown as { __xss: number }).__xss, unhooked: (window as unknown as { __unhooked: boolean }).__unhooked }));
    expect(r).toEqual({ xss: 0, unhooked: false });
  });
});

test.describe('Phishing', () => {
  test('look-alike Microsoft login on a foreign domain is flagged', async ({ page }) => {
    await page.goto('https://micros0ft-login.sbg-test.com/');
    await expect.poll(() => cardShown(page)).toBe(1);
  });

  test('the same page on the real Microsoft host is not flagged', async ({ page }) => {
    await page.goto('https://login.microsoftonline.com/');
    await page.waitForTimeout(3000);
    expect(await cardShown(page)).toBe(0);
  });

  test('blocklisted domain is replaced by the extension blocked page', async ({ page }) => {
    await page.goto('https://phish.sbg-blocked.com/').catch(() => undefined);
    await expect.poll(() => page.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/pages\/blocked\.html\?d=sbg-blocked\.com$/);
    await expect(page.locator('#body')).toContainText('sbg-blocked.com');
  });
});

test.describe('Password reuse', () => {
  test('corporate password typed on another site is cleared and not submitted', async ({ page }) => {
    const pw = 'Kurumsal-Sifre-2026!';
    await page.goto('https://login.microsoftonline.com/');
    await page.fill('#i0116', 'user@example.com');
    await page.fill('#i0118', pw);
    await page.click('#idSIButton9');
    // PBKDF2 600k runs in the service worker; give it time to store the hash.
    await page.waitForTimeout(2000);

    await page.goto('https://evil.sbg-test.com/');
    await page.locator('#i0118').pressSequentially(pw);
    await expect.poll(() => cardShown(page), { timeout: 10_000 }).toBe(1);
    await expect(page.locator('#i0118')).toHaveValue('');
    expect(await page.evaluate(() => (window as unknown as { submitted: number }).submitted)).toBe(0);
  });
});

test.describe('monitor_only mode (S4-03 trial)', () => {
  async function setMonitorOnly(sw: Worker) {
    await sw.evaluate(async (policy) => {
      await chrome.storage.local.set({ policy: { policy, etag: 'test-monitor' } });
    }, { ...DEFAULT_TEST_POLICY, mode: 'monitor_only' });
  }
  const queued = (sw: Worker) =>
    sw.evaluate(async () => {
      const { queue } = (await chrome.storage.local.get('queue')) as { queue?: { type: string; action?: string }[] };
      return (queue ?? []).map((e) => `${e.type}:${e.action ?? ''}`);
    });

  test('password reuse is recorded as monitor; the field is kept and nothing is blocked', async ({ page, sw }) => {
    await setMonitorOnly(sw);
    const pw = 'Kurumsal-Sifre-2026!';
    await page.goto('https://login.microsoftonline.com/');
    await page.fill('#i0116', 'user@example.com');
    await page.fill('#i0118', pw);
    await page.click('#idSIButton9');
    await page.waitForTimeout(2000);

    await page.goto('https://evil.sbg-test.com/');
    await page.locator('#i0118').pressSequentially(pw);
    await expect.poll(() => queued(sw), { timeout: 10_000 }).toContain('password_reuse:monitor');
    // (This fixture is also a Microsoft look-alike, so a phishing warning card may be present;
    // the password card is identified by the field being cleared and a `block` event.)
    await expect(page.locator('#i0118')).toHaveValue(pw);
    expect(await queued(sw)).not.toContain('password_reuse:block');
  });

  test('DLP only records; phishing blocklist and ClickFix still block', async ({ page, sw }) => {
    await setMonitorOnly(sw);
    await page.goto('https://chatgpt.com/');
    // A synthetic paste never inserts text by itself; what matters is that it is not cancelled.
    const notCancelled = await page.evaluate(() => {
      const el = document.querySelector('#prompt-textarea') as HTMLElement;
      el.focus();
      const dt = new DataTransfer();
      dt.setData('text/plain', 'kart 4969653287101221');
      return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    expect(notCancelled).toBe(true);
    await expect.poll(() => queued(sw), { timeout: 10_000 }).toContain('dlp:monitor');
    expect(await cardShown(page)).toBe(0);

    await page.goto('https://clickfix.sbg-test.com/');
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await page.click('#verify');
    await expect.poll(() => cardShown(page)).toBe(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('before');

    await page.goto('https://phish.sbg-blocked.com/').catch(() => undefined);
    await expect.poll(() => page.url()).toMatch(/\/pages\/blocked\.html\?d=sbg-blocked\.com$/);
  });
});
