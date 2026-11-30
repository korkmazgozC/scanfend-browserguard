// Shared Playwright harness: the built extension loaded into Chromium, real hostnames routed to
// local fixtures (content scripts run on the real hostnames), a default test policy.
import { chromium, expect, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { build } from 'esbuild';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const here = fileURLToPath(new URL('.', import.meta.url));
/**
 * Managed mode needs storage.managed, which only the OS policy store can provide; the dev build
 * (dist-e2e) also reads `devManagedConfig` from storage.local, so most specs run on it. Personal
 * mode (ADR-0015) runs on the release build (dist) with nothing configured.
 */
const builds = { managed: join(here, '../../dist-e2e'), personal: join(here, '../../dist') } as const;
export type Mode = keyof typeof builds;
const TEST_MANAGED_CONFIG = {
  tenantId: '6f1d2b7e-8c1a-4b9e-9d2f-1a2b3c4d5e6f',
  enrollmentToken: 'e2e-enrollment-token-not-real',
  // Nothing listens there: enrollment fails fast and the events stay in the queue for the asserts.
  apiBaseUrl: 'https://127.0.0.1:9',
};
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

/**
 * Realistic site fixtures (test/e2e/sites/*.ts): each live site's composer with its real editor
 * library, served at https://<host>/sbg-fixture so the content script sees the real hostname.
 */
export const SITE_HOSTS = {
  chatgpt: 'chatgpt.com',
  gemini: 'gemini.google.com',
  claude: 'claude.ai',
  copilot: 'copilot.com',
  perplexity: 'www.perplexity.ai',
  deepseek: 'chat.deepseek.com',
} as const;
export type SiteKey = keyof typeof SITE_HOSTS;
export const siteUrl = (key: SiteKey) => `https://${SITE_HOSTS[key]}/sbg-fixture`;

let bundles: Promise<Map<string, string>> | undefined;
function siteBundles(): Promise<Map<string, string>> {
  bundles ??= Promise.all(
    Object.keys(SITE_HOSTS).map(async (key) => {
      const out = await build({
        entryPoints: [join(here, 'sites', `${key}.ts`)],
        bundle: true,
        write: false,
        format: 'iife',
        platform: 'browser',
        target: 'chrome120',
        define: { 'process.env.NODE_ENV': '"production"' },
        logLevel: 'silent',
      });
      return [key, out.outputFiles[0]?.text ?? ''] as const;
    }),
  ).then((entries) => new Map(entries));
  return bundles;
}

const sitePage = (key: string) =>
  `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>${key} (site fixture)</title></head><body><script src="/sbg-fixture.js"></script></body></html>`;

export const DEFAULT_TEST_POLICY = {
  version: 1,
  mode: 'enforce',
  dlp: {
    enabled: true,
    actions: { tckn: 'warn', vkn: 'warn', iban: 'mask', card: 'block', email_bulk: 'warn', phone_bulk: 'warn', secret: 'warn' },
    allowedAiTools: [],
  },
  password: { enabled: true, idpDomains: ['login.microsoftonline.com', 'accounts.google.com'], allowDomains: [] },
  phishing: { enabled: true, blocklistVersion: 'test' },
  clickfix: { enabled: true, action: 'block' },
};

export const test = base.extend<{ mode: Mode; context: BrowserContext; sw: Worker; page: Page }>({
  mode: ['managed', { option: true }],
  context: async ({ mode }, use) => {
    const dist = builds[mode];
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
    await route('https://login.m1crosoft-sso.sbg-test.com/**', fixture(join(malicious, 'aitm-microsoft.html')));
    await route('https://login.live.com/**', fixture(join(malicious, 'aitm-microsoft.html')));
    await route('https://evil.sbg-test.com/**', fixture(join(malicious, 'fake-login.html')));
    await route('https://xss.sbg-test.com/**', fixture(join(malicious, 'xss-event.html')));
    await route('https://realms.sbg-test.com/**', fixture(join(malicious, 'clickfix-realms.html')));
    await route('https://edevlet-dogrulama.sbg-test.com/**', fixture(join(malicious, 'fake-edevlet.html')));
    await route('https://giris.turkiye.gov.tr/**', fixture(join(malicious, 'fake-edevlet.html')));
    await route('https://yurtici-teslimat.sbg-test.com/**', fixture(join(malicious, 'fake-cargo.html')));
    await route('https://haber.sbg-test.com/**', fixture(join(malicious, 'bank-news.html')));
    await route('https://phish.sbg-blocked.com/**', '<h1>phish</h1>');
    await route('https://safe.sbg-test.com/**', '<h1>safe</h1><textarea></textarea>');
    // Registered last so they win over the host-wide routes above.
    const js = await siteBundles();
    for (const [key, host] of Object.entries(SITE_HOSTS)) {
      await context.route(`https://${host}/sbg-fixture*`, (r) =>
        r.request().url().endsWith('.js')
          ? r.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: js.get(key) ?? '' })
          : r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: sitePage(key) }),
      );
    }
    await use(context);
    await context.close();
  },
  sw: async ({ context, mode }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    if (mode === 'managed') {
      await sw.evaluate(
        async ([policy, cfg]) => {
          await chrome.storage.local.set({
            devManagedConfig: cfg,
            managedMode: true,
            policy: { policy, etag: 'test' },
            blocklist: { version: 'test', domains: ['sbg-blocked.com'] },
          });
        },
        [DEFAULT_TEST_POLICY, TEST_MANAGED_CONFIG] as const,
      );
    }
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
