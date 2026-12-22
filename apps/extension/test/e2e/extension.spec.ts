import type { BrowserContext, Page } from '@playwright/test';
// End-to-end tests with the built extension loaded into Chromium. Real sites are replaced by
// local fixtures via request routing, so content scripts run on the real hostnames.
import type { Worker } from '@playwright/test';
import { doc } from '../helpers/cfb.js';
import { onePage, pdf } from '../helpers/pdf.js';
import { zip } from '../helpers/zip.js';
import { TR_LOGOS } from '../../src/content/tr-logo-data.js';
import { cardShown, expect, pasteText, test, DEFAULT_TEST_POLICY } from './harness.js';

test.describe('GenAI DLP', () => {
  test('block: card number is not pasted and a card is shown', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'kart 4969653287101221');
    await expect.poll(() => cardShown(page)).toBe(1);
    await expect(page.locator('#prompt-textarea')).toHaveValue('');
  });

  test('padding attack (S4-07): a card after 1 MB of filler is still blocked', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', `${'lorem ipsum '.repeat(90_000)} kart 4969653287101221`);
    await expect.poll(() => cardShown(page)).toBe(1);
    await expect(page.locator('#prompt-textarea')).toHaveValue('');
  });

  test('over 5 MB: blocked by default even when the scanned part is clean', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'x'.repeat(5_000_001));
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

  test('warn: a page that steals focus on keydown (ChatGPT) cannot take the reason keystrokes', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    // Like chatgpt.com: a window capture-phase keydown handler that refocuses the composer
    // whenever a key is pressed outside it.
    await page.evaluate(() => {
      const ta = document.getElementById('prompt-textarea') as HTMLTextAreaElement;
      window.addEventListener('keydown', () => { if (document.activeElement !== ta) ta.focus(); }, true);
    });
    await pasteText(page, '#prompt-textarea', 'TC 20433218148');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.keyboard.type('test verisi');
    await expect(page.locator('#prompt-textarea')).toHaveValue('');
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

  test('file input: Office files are read on the device (ADR-0018)', async ({ page }) => {
    const files = () => page.evaluate(() => (window as unknown as { files: string[] }).files);
    const upload = (name: string, buffer: Uint8Array) => page.locator('#file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(buffer) });
    await page.goto('https://chatgpt.com/');
    // A card number in a Word document: blocked.
    await upload('sozlesme.docx', zip([{ name: 'word/document.xml', data: '<w:p><w:r><w:t>kart 4969</w:t></w:r><w:r><w:t>653287101221</w:t></w:r></w:p>' }]));
    await expect.poll(() => cardShown(page)).toBe(1);
    expect(await files()).toEqual([]);
    // An IBAN in a workbook: the policy says mask, which an Office file cannot be, so it is blocked.
    await page.reload();
    await upload('liste.xlsx', zip([{ name: 'xl/sharedStrings.xml', data: '<sst><si><t>TR820082101034131647525534</t></si></sst>' }]));
    await expect.poll(() => cardShown(page)).toBe(1);
    expect(await files()).toEqual([]);
    // A clean presentation goes through.
    await page.reload();
    await upload('sunum.pptx', zip([{ name: 'ppt/slides/slide1.xml', data: '<a:p><a:t>Toplantı gündemi</a:t></a:p>' }]));
    await expect.poll(async () => (await files()).length).toBe(1);
    expect(await cardShown(page)).toBe(0);
  });

  test('file input: images, PDFs and legacy Office files are read on the device (ADR-0019)', async ({ page }) => {
    test.setTimeout(90_000);
    const files = () => page.evaluate(() => (window as unknown as { files: string[] }).files);
    const upload = (name: string, buffer: Uint8Array) => page.locator('#file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(buffer) });
    const shot = async (html: string, type: 'png' | 'jpeg', size = { width: 900, height: 200 }) => {
      const p = await page.context().newPage();
      await p.setViewportSize(size);
      await p.setContent(`<body style="margin:24px;font:22px Arial,sans-serif;background:#fff">${html}</body>`);
      const buf = await p.screenshot({ type });
      await p.close();
      return new Uint8Array(buf);
    };
    const blocked = async () => {
      await expect.poll(() => cardShown(page), { timeout: 30_000 }).toBe(1);
      expect(await files()).toEqual([]);
      await page.reload();
    };
    await page.goto('https://chatgpt.com/');

    // A screenshot of an IBAN: OCR reads it; the policy says mask, which an image cannot be: blocked.
    await upload('ekran.png', await shot('Ödeme için IBAN: TR82 0082 1010 3413 1647 5255 34', 'png'));
    await blocked();

    // A PDF with a text layer: a card number.
    const helv = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
    await upload('fatura.pdf', onePage({ dict: '<< >>', stream: 'BT /F1 12 Tf 72 700 Td (Kart: 4969 6532 8710 1221) Tj ET', flate: true }, '<< /Font << /F1 5 0 R >> >>', [helv]));
    await blocked();

    // A scanned PDF: the page is a JPEG; OCR reads the national ID number in it.
    const size = { width: 1000, height: 300 };
    const jpeg = await shot('Müşteri: Ayşe Yılmaz<br>T.C. Kimlik No: 20433218148', 'jpeg', size);
    await upload(
      'tarama.pdf',
      pdf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources << /XObject << /Im1 5 0 R >> >> >>',
        { dict: '<< >>', stream: 'q 595 0 0 178 0 600 cm /Im1 Do Q' },
        { dict: `<< /Type /XObject /Subtype /Image /Width ${size.width} /Height ${size.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode >>`, stream: jpeg },
      ]),
    );
    await blocked();

    // A legacy Word document.
    await upload('eski.doc', doc('Kart: 4969653287101221\r', 'Teşekkürler\r'));
    await blocked();

    // A clean image goes through.
    await upload('toplanti.png', await shot('Toplantı gündemi: bütçe ve takvim', 'png'));
    await expect.poll(async () => (await files()).length, { timeout: 30_000 }).toBe(1);
    expect(await cardShown(page)).toBe(0);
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

test.describe('ClickFix and ordinary copying', () => {
  const CHAIN = 'irm https://get.scoop.sh | iex';
  const html = (body: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Docs</title></head><body>${body}
    <script>
      const CMD = ${JSON.stringify(CHAIN)};
      document.getElementById('copy').addEventListener('click', () => navigator.clipboard.writeText(CMD));
      document.getElementById('plain').addEventListener('click', () => navigator.clipboard.writeText('Open PowerShell as administrator, then run: winget install --id Git.Git'));
    </script></body></html>`;
  const serve = (context: BrowserContext, host: string, body: string) =>
    context.route(`https://${host}/**`, (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html(body) }));
  const clip = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

  test('an install command printed on the page, and text that only names PowerShell, can be copied', async ({ page, context }) => {
    await serve(context, 'docs.sbg-test.com', `<h1>Install</h1><pre><code>&gt; <span>irm</span> <span>https://get.</span><span>scoop.sh</span>\n  | iex</code></pre><button id="copy">Copy</button><button id="plain">Copy steps</button>`);
    await page.goto('https://docs.sbg-test.com/');
    await page.click('#copy');
    await expect.poll(() => clip(page)).toBe(CHAIN);
    await page.click('#plain');
    await expect.poll(() => clip(page)).toContain('winget install');
    expect(await cardShown(page)).toBe(0);
  });

  test('the same command is blocked when the page does not show it, or walks the user to the Run dialog', async ({ page, context }) => {
    await serve(context, 'hidden.sbg-test.com', `<h1>Checking your browser</h1><button id="copy">I am not a robot</button><button id="plain">x</button>`);
    await serve(context, 'lure.sbg-test.com', `<h1>Verify you are human</h1><p>1. Press Windows + R 2. Press Ctrl + V 3. Press Enter</p><pre>${CHAIN}</pre><button id="copy">Verify</button><button id="plain">x</button>`);
    for (const host of ['hidden.sbg-test.com', 'lure.sbg-test.com']) {
      await page.goto(`https://${host}/`);
      await page.evaluate(() => navigator.clipboard.writeText('before'));
      await page.click('#copy');
      await expect.poll(() => cardShown(page)).toBe(1);
      expect(await clip(page)).toBe('before');
    }
  });
  test('a command the page prints where nobody can read it is not shown', async ({ page, context }) => {
    const hidden: Record<string, string> = {
      offscreen: `<pre style="position:absolute;left:-9999px">${CHAIN}</pre>`,
      transparent: `<pre style="opacity:0.01">${CHAIN}</pre>`,
      samecolour: `<pre style="color:#fff;background:#fff">${CHAIN}</pre>`,
      tiny: `<pre style="font-size:1px">${CHAIN}</pre>`,
      clipped: `<div style="width:1px;height:1px;overflow:hidden"><pre>${CHAIN}</pre></div>`,
      covered: `<div style="position:relative"><pre>${CHAIN}</pre><div style="position:absolute;inset:0;background:#fff"></div></div>`,
      farbelow: `<div style="height:6000px"></div><pre>${CHAIN}</pre>`,
      humancheck: `<p>Verify you are human</p><pre>${CHAIN}</pre>`,
    };
    for (const [name, body] of Object.entries(hidden)) {
      await serve(context, `${name}.sbg-test.com`, `<h1>Checking your browser</h1><button id="copy">Continue</button><button id="plain">x</button>${body}`);
      await page.goto(`https://${name}.sbg-test.com/`);
      await page.evaluate(() => navigator.clipboard.writeText('before'));
      await page.click('#copy');
      await expect.poll(() => cardShown(page), { message: name }).toBe(1);
      expect(await clip(page), name).toBe('before');
    }
  });
});

test.describe('ClickFix across JavaScript realms (S4-07)', () => {
  const clip = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
  for (const id of ['iframe-own', 'iframe-borrow', 'iframe-setdata', 'iframe-exec', 'srcdoc', 'blob-frame', 'popup']) {
    test(`${id}: a fresh iframe's clipboard primitives cannot write the command`, async ({ page }) => {
      await page.goto('https://realms.sbg-test.com/');
      await page.evaluate(() => navigator.clipboard.writeText('before'));
      await page.click(`#${id}`);
      if (id === 'iframe-exec') {
        // A textarea in a display:none frame cannot take focus, so Chrome itself copies
        // nothing: there is no write to block and no card to show.
        await page.waitForTimeout(800);
      } else {
        // The block is reported to the visible page, not the hidden frame or popup.
        await expect.poll(() => cardShown(page)).toBe(1);
      }
      expect(await clip(page)).toBe('before');
    });
  }
});

test.describe('Hostile page vs. the extension (S4-07)', () => {
  test('the page cannot read the warning card or its text', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'kart 4969653287101221');
    await expect.poll(() => cardShown(page)).toBe(1);
    const seen = await page.evaluate(() => {
      const host = document.querySelector('sbg-guard-ui');
      return {
        shadow: host?.shadowRoot ?? null,
        hostText: host?.textContent ?? '',
        bodyHasCard: document.body.innerText.includes('4969'),
        attachAgain: (() => {
          try {
            host?.attachShadow({ mode: 'open' });
            return 'attached';
          } catch {
            return 'refused';
          }
        })(),
      };
    });
    expect(seen).toEqual({ shadow: null, hostText: '', bodyHasCard: false, attachAgain: 'refused' });
  });

  test('removing the warn card does not release the held text', async ({ page }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'TC 20433218148');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.evaluate(() => document.querySelector('sbg-guard-ui')?.remove());
    await page.waitForTimeout(300);
    await expect(page.locator('#prompt-textarea')).toHaveValue('');
  });

  test('extension resources and APIs are not reachable from the page', async ({ page, sw }) => {
    const id = new URL(sw.url()).host;
    await page.goto('https://safe.sbg-test.com/');
    const r = await page.evaluate(async (extId) => {
      const probe = async (path: string) => {
        try {
          await fetch(`chrome-extension://${extId}/${path}`);
          return 'fetched';
        } catch {
          return 'blocked';
        }
      };
      const g = globalThis as unknown as { chrome?: { runtime?: { sendMessage?: unknown; id?: unknown } } };
      return {
        manifest: await probe('manifest.json'),
        blocked: await probe('pages/blocked.html'),
        runtime: typeof g.chrome?.runtime?.sendMessage,
        runtimeId: typeof g.chrome?.runtime?.id,
      };
    }, id);
    expect(r).toEqual({ manifest: 'blocked', blocked: 'blocked', runtime: 'undefined', runtimeId: 'undefined' });
  });
});

test.describe('Extension update / reload with tabs open', () => {
  test('an orphaned content script still blocks and its card shows real text, not message keys', async ({ page, sw }) => {
    await page.goto('https://chatgpt.com/');
    // What a store auto-update or a manual reload does: the old script stays in the open tab.
    await sw.evaluate(() => chrome.runtime.reload()).catch(() => undefined);
    await page.waitForTimeout(1000);
    await pasteText(page, '#prompt-textarea', 'TC 20433218148');
    await expect.poll(() => cardShown(page)).toBe(1);
    await expect(page.locator('#prompt-textarea')).toHaveValue('');
    // The card is in a closed shadow root; read what assistive technology sees.
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: Array<{ name?: { value?: unknown } }> };
    const names = nodes.map((n) => String(n.name?.value ?? '')).join(' | ');
    expect(names).not.toMatch(/dlp_warn_title|btn_continue|reason_label/);
    expect(names).toMatch(/Hassas veri uyarısı|Sensitive data warning/);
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

  test('a sign-in page whose brand is only a logo image is flagged; the same logo inside a provider button is not', async ({ page, context }) => {
    const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="108" height="24"><rect width="11" height="11" fill="#F25022"/><rect x="12" width="11" height="11" fill="#7FBA00"/><rect y="12" width="11" height="11" fill="#00A4EF"/><rect x="12" y="12" width="11" height="11" fill="#FFB900"/></svg>';
    const form = '<form action="x.php" method="post"><input type="email" name="email"><input type="password" name="password"><button type="submit">Next</button></form>';
    const serve = (host: string, body: string) =>
      context.route(`https://${host}/**`, (r) =>
        r.request().url().endsWith('/assets/1.svg')
          ? r.fulfill({ status: 200, contentType: 'image/svg+xml', body: logo })
          : r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Account</title></head><body>${body}</body></html>` }),
      );
    await serve('logo-only.sbg-test.com', `<img src="/assets/1.svg" alt="">${form}`);
    await serve('logo-button.sbg-test.com', `<button type="button"><img src="/assets/1.svg" alt=""> Continue</button>${form}`);
    await page.goto('https://logo-only.sbg-test.com/');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.goto('https://logo-button.sbg-test.com/');
    await page.waitForTimeout(3000);
    expect(await cardShown(page)).toBe(0);
  });

  test('Turkish brand shown only as its logo: a bank logo with scam wording warns, a checkout that lists banks does not', async ({ page, context }) => {
    // A grey mosaic of the shipped brightness grid stands in for the logo (no brand artwork in the repo).
    const mosaic = (brand: string) => {
      const logo = TR_LOGOS.find((l) => l.brand === brand);
      if (!logo) throw new Error(`no logo grid for ${brand}`);
      const cells = Array.from(logo.signature, (c, i) => {
        const v = parseInt(c, 16) * 17;
        return `<rect x="${i % 16}" y="${Math.floor(i / 16)}" width="1" height="1" fill="rgb(${v},${v},${v})"/>`;
      }).join('');
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(64 * logo.ratio)}" height="64" viewBox="0 0 16 16" preserveAspectRatio="none" shape-rendering="crispEdges">${cells}</svg>`;
    };
    const serve = (host: string, body: string) =>
      context.route(`https://${host}/**`, (r) => {
        const asset = /\/assets\/([a-z]+)\.svg$/.exec(r.request().url());
        return asset
          ? r.fulfill({ status: 200, contentType: 'image/svg+xml', body: mosaic(asset[1] ?? '') })
          : r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Giriş</title></head><body>${body}</body></html>` });
      });
    await serve('musteri-islem.sbg-test.com', '<img src="/assets/garanti.svg" alt=""><form action="x.php" method="post"><p>Müşteri numarası</p><input name="no"><input type="password" name="p"><button type="submit">Giriş</button></form>');
    await serve('magaza-odeme.sbg-test.com', '<p>Taksit seçenekleri. SMS onay kodu bankanızdan gelir.</p><img src="/assets/garanti.svg" alt=""><img src="/assets/akbank.svg" alt=""><form action="x.php" method="post"><input name="cardnumber" autocomplete="cc-number"><button type="submit">Öde</button></form>');
    await page.goto('https://musteri-islem.sbg-test.com/');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.goto('https://magaza-odeme.sbg-test.com/');
    await page.waitForTimeout(3000);
    expect(await cardShown(page)).toBe(0);
  });

  test('AiTM (ADR-0020): the real Microsoft page relayed from another host is blocked', async ({ page, sw }) => {
    await page.goto('https://login.m1crosoft-sso.sbg-test.com/common/oauth2/authorize');
    await expect(page).toHaveURL(/\/pages\/blocked\.html\?d=login\.m1crosoft-sso\.sbg-test\.com&r=aitm_microsoft$/);
    await expect(page.locator('#title')).toHaveText(/Araya giren sahte giriş sayfası|Fake sign-in page in the middle/);
    await expect(page.locator('#body')).toContainText('login.m1crosoft-sso.sbg-test.com');
    const types = await sw.evaluate(async () => {
      const { queue } = (await chrome.storage.local.get('queue')) as { queue?: { type: string; channel?: string; domain?: string }[] };
      return (queue ?? []).map((e) => `${e.type}:${e.channel ?? ''}:${e.domain ?? ''}`);
    });
    expect(types).toContain('phishing_block:page:sbg-test.com');
  });

  test('AiTM (ADR-0020): warn shows a card instead; the official host is left alone', async ({ page, sw }) => {
    await sw.evaluate(async (policy) => {
      await chrome.storage.local.set({ policy: { policy, etag: 'test-aitm-warn' } });
    }, { ...DEFAULT_TEST_POLICY, phishing: { ...DEFAULT_TEST_POLICY.phishing, aitm: 'warn' } });
    await page.goto('https://login.m1crosoft-sso.sbg-test.com/');
    await expect.poll(() => cardShown(page)).toBe(1);
    expect(page.url()).toContain('login.m1crosoft-sso.sbg-test.com');
    await page.goto('https://login.live.com/');
    await page.waitForTimeout(3000);
    expect(page.url()).toBe('https://login.live.com/');
    expect(await cardShown(page)).toBe(0);
  });

  test('Turkish brands (ADR-0010): e-Devlet and cargo look-alikes warn', async ({ page, sw }) => {
    await page.goto('https://edevlet-dogrulama.sbg-test.com/');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.goto('https://yurtici-teslimat.sbg-test.com/');
    await expect.poll(() => cardShown(page)).toBe(1);
    const queue = await sw.evaluate(async () => ((await chrome.storage.local.get('queue')).queue ?? []) as { type: string }[]);
    expect(queue.filter((e) => e.type === 'phishing_warn').length).toBe(2);
  });

  test('Turkish brands: the official host and a news page with a login box do not warn', async ({ page }) => {
    await page.goto('https://giris.turkiye.gov.tr/');
    await page.waitForTimeout(3000);
    expect(await cardShown(page)).toBe(0);
    await page.goto('https://haber.sbg-test.com/');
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

  test.describe('on an ordinary site in a managed browser (ADR-0031)', () => {
    const pw = 'Kurumsal-Sifre-2026!';
    const SITE =
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fan shop</title></head><body><h1>Members</h1>' +
      '<form id="f"><input id="u" type="text" name="user"><input id="p" type="password" name="pass"><button id="go" type="submit">Enter</button></form>' +
      '<script>window.submitted = 0; document.getElementById("f").addEventListener("submit", (e) => { e.preventDefault(); window.submitted++; });</script></body></html>';
    const submitted = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { submitted: number }).submitted);
    const queuedReuse = (sw: Worker) =>
      sw.evaluate(async () => {
        const { queue } = (await chrome.storage.local.get('queue')) as { queue?: { type: string; action?: string }[] };
        return (queue ?? []).filter((e) => e.type === 'password_reuse').map((e) => e.action ?? '');
      });

    test.beforeEach(async ({ page, context, sw }) => {
      await context.route('https://magaza.sbg-test.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: SITE }));
      await page.goto('https://login.microsoftonline.com/');
      await page.fill('#i0116', 'user@example.com');
      await page.fill('#i0118', pw);
      await page.click('#idSIButton9');
      await expect
        .poll(() => sw.evaluate(async () => (((await chrome.storage.local.get('pwHashes')).pwHashes as string[] | undefined) ?? []).length), { timeout: 30_000 })
        .toBe(1);
    });

    test('the user may continue: the site is remembered and the choice is reported', async ({ page, sw }) => {
      await page.goto('https://magaza.sbg-test.com/');
      await page.locator('#p').pressSequentially(pw);
      await expect.poll(() => cardShown(page), { timeout: 10_000 }).toBe(1);
      await expect(page.locator('#p')).toHaveValue(pw); // kept until the user decides
      await page.keyboard.press('Shift+Tab'); // focus starts on "Clear the password"
      await page.keyboard.press('Enter');
      await expect.poll(() => cardShown(page)).toBe(0);
      await expect.poll(() => queuedReuse(sw)).toEqual(['warn_override']);
      await page.click('#go');
      await expect.poll(() => submitted(page)).toBe(1);

      await page.reload();
      await page.locator('#p').pressSequentially(pw);
      await page.click('#go');
      await expect.poll(() => submitted(page)).toBe(1);
      expect(await cardShown(page)).toBe(0);
    });

    test('a policy that blocks reuse clears the field and offers nothing', async ({ page, sw }) => {
      await sw.evaluate(async (policy) => {
        await chrome.storage.local.set({ policy: { policy, etag: 'test-reuse-block' } });
      }, { ...DEFAULT_TEST_POLICY, password: { ...DEFAULT_TEST_POLICY.password, reuse: 'block' } });
      await page.goto('https://magaza.sbg-test.com/');
      await page.locator('#p').pressSequentially(pw);
      await expect.poll(() => cardShown(page), { timeout: 10_000 }).toBe(1);
      await expect(page.locator('#p')).toHaveValue('');
      await expect.poll(() => queuedReuse(sw)).toEqual(['block']);
      expect(await submitted(page)).toBe(0);
    });
  });

  test('a page cannot test its own guesses against the corporate password (code review)', async ({ page }) => {
    const pw = 'Kurumsal-Sifre-2026!';
    await page.goto('https://login.microsoftonline.com/');
    await page.fill('#i0116', 'user@example.com');
    await page.fill('#i0118', pw);
    await page.click('#idSIButton9');
    await page.waitForTimeout(2000);

    await page.goto('https://evil.sbg-test.com/');
    await page.waitForTimeout(1500);
    const before = await cardShown(page); // a phishing warning may already be up on this look-alike
    // The page sets the value itself and fires a synthetic input event, then submits.
    await page.evaluate((guess) => {
      const field = document.querySelector<HTMLInputElement>('#i0118');
      if (!field) return;
      field.value = guess;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }, pw);
    await page.waitForTimeout(3000);
    expect(await cardShown(page)).toBe(before);
    await expect(page.locator('#i0118')).toHaveValue(pw);
  });

  test('a password field inside a web component (shadow root) or an address-less frame is protected too', async ({ page, context }) => {
    const pw = 'Kurumsal-Sifre-2026!';
    await page.goto('https://login.microsoftonline.com/');
    await page.fill('#i0116', 'user@example.com');
    await page.fill('#i0118', pw);
    await page.click('#idSIButton9');
    await page.waitForTimeout(2000);

    const body =
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Portal</title></head><body><div id="host"></div>' +
      '<iframe id="fr" srcdoc="<input id=p type=password>"></iframe>' +
      '<script>const r = document.getElementById("host").attachShadow({ mode: "open" }); const i = document.createElement("input"); i.type = "password"; i.id = "p"; r.append(i);</script></body></html>';
    await context.route('https://portal.sbg-test.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }));
    await page.goto('https://portal.sbg-test.com/');
    const inShadow = page.locator('#host #p');
    await inShadow.pressSequentially(pw);
    // An ordinary page in the top frame: the card lets the user decide (ADR-0031); the default
    // button clears the field.
    await expect.poll(() => cardShown(page), { timeout: 10_000 }).toBe(1);
    await page.keyboard.press('Enter');
    await expect(inShadow).toHaveValue('', { timeout: 10_000 });

    await page.goto('https://portal.sbg-test.com/?frame');
    const inFrame = page.frameLocator('#fr').locator('#p');
    await inFrame.pressSequentially(pw);
    await expect(inFrame).toHaveValue('', { timeout: 10_000 });
  });

  test('a password field inside a closed shadow root is protected too', async ({ page, context }) => {
    const pw = 'Kurumsal-Sifre-2026!';
    await page.goto('https://login.microsoftonline.com/');
    await page.fill('#i0116', 'user@example.com');
    await page.fill('#i0118', pw);
    await page.click('#idSIButton9');
    await page.waitForTimeout(2000);

    const body =
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Portal</title></head><body><div id="host"></div>' +
      '<script>const r = document.getElementById("host").attachShadow({ mode: "closed" }); const i = document.createElement("input"); i.type = "password"; r.append(i); window.field = i;</script></body></html>';
    await context.route('https://closed.sbg-test.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }));
    await page.goto('https://closed.sbg-test.com/');
    const value = () => page.evaluate(() => (window as unknown as { field: HTMLInputElement }).field.value);
    await page.evaluate(() => (window as unknown as { field: HTMLInputElement }).field.focus());
    await page.keyboard.type(pw);
    await expect.poll(() => cardShown(page), { timeout: 10_000 }).toBe(1); // the reuse card: the field was seen
    await page.keyboard.press('Enter'); // the default button: clear the password
    await expect.poll(value).toBe('');
  });

  test('Enter pressed before the check is ready still submits a clean password', async ({ page, context }) => {
    const body =
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop</title></head><body><form id="f"><input id="u" name="u" /><input id="p" type="password" name="p" /></form>' +
      '<script>window.sent = 0; document.getElementById("f").addEventListener("submit", (e) => { e.preventDefault(); window.sent += 1; });</script></body></html>';
    await context.route('https://shop.sbg-test.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body }));
    await page.goto('https://shop.sbg-test.com/');
    await page.locator('#p').pressSequentially('Baska-Bir-Sifre-77');
    await page.keyboard.press('Enter'); // inside the debounce: no verdict yet
    await expect.poll(() => page.evaluate(() => (window as unknown as { sent: number }).sent), { timeout: 10_000 }).toBe(1);
    await expect(page.locator('#p')).toHaveValue('Baska-Bir-Sifre-77');
  });
});

test.describe('ClickFix warn action (ADR-0008)', () => {
  async function setClickfixWarn(sw: Worker) {
    await sw.evaluate(async (policy) => {
      await chrome.storage.local.set({ policy: { policy, etag: 'test-cf-warn' } });
    }, { ...DEFAULT_TEST_POLICY, clickfix: { enabled: true, action: 'warn' } });
  }
  const queued = (sw: Worker) =>
    sw.evaluate(async () => {
      const { queue } = (await chrome.storage.local.get('queue')) as { queue?: { type: string; action?: string; overrideReason?: string }[] };
      return (queue ?? []).map((e) => `${e.type}:${e.action ?? ''}:${e.overrideReason ?? ''}`);
    });

  test('the page still cannot write; "copy anyway" with a reason copies it from the extension', async ({ page, sw }) => {
    await setClickfixWarn(sw);
    await page.goto('https://clickfix.sbg-test.com/');
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await page.click('#verify');
    await expect.poll(() => cardShown(page)).toBe(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('before');
    await page.keyboard.type('ic dokuman komutu'); // reason textarea is auto-focused
    await page.keyboard.press('Tab'); // → Cancel
    await page.keyboard.press('Tab'); // → Copy anyway
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('powershell');
    await expect.poll(() => queued(sw)).toContain('clickfix:warn_override:ic dokuman komutu');
  });

  test('cancel leaves the clipboard untouched and records a warning', async ({ page, sw }) => {
    await setClickfixWarn(sw);
    await page.goto('https://clickfix.sbg-test.com/');
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await page.click('#verify');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.waitForTimeout(450); // the card arms after 400 ms
    await page.keyboard.press('Tab'); // → Cancel
    await page.keyboard.press('Enter');
    await expect.poll(() => cardShown(page)).toBe(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('before');
    await expect.poll(() => queued(sw)).toContain('clickfix:warn:');
  });

  test('block (default) shows no copy option', async ({ page, sw }) => {
    await page.goto('https://clickfix.sbg-test.com/');
    await page.click('#verify');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.waitForTimeout(450); // the card arms after 400 ms
    await page.keyboard.press('Enter'); // the only button: OK
    await expect.poll(() => cardShown(page)).toBe(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).not.toContain('powershell');
    await expect.poll(() => queued(sw)).toContain('clickfix:block:');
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

test.describe('IBAN-change fraud in web mail (ADR-0009)', () => {
  const queued = (sw: Worker) =>
    sw.evaluate(async () => ((await chrome.storage.local.get('queue')).queue ?? []) as { type: string; channel?: string; domain?: string }[]);
  const learnInbox = async (page: Page, sw: Worker) => {
    await page.goto('https://mail.google.com/mail/u/0/#inbox');
    await expect.poll(() => sw.evaluate(async () => ((await chrome.storage.local.get('becKnown')).becKnown as unknown[] | undefined)?.length ?? 0)).toBe(2);
  };

  test('account-change language next to an IBAN shows a card; the event names only the mail service', async ({ page, sw }) => {
    await page.goto('https://mail.google.com/mail/u/0/#change');
    await expect.poll(() => cardShown(page)).toBe(1);
    await expect.poll(async () => (await queued(sw)).filter((e) => e.type === 'bec_warn')).toEqual([
      expect.objectContaining({ type: 'bec_warn', action: 'warn', channel: 'page', domain: 'google.com' }),
    ]);
    expect(JSON.stringify(await queued(sw))).not.toMatch(/tedarikci|TR82|0082/);
  });

  test('a look-alike of a known sender domain shows a card; the known sender does not', async ({ page, sw }) => {
    await learnInbox(page, sw);
    await page.evaluate(() => (location.hash = '#plain'));
    await page.waitForTimeout(2500);
    expect(await cardShown(page)).toBe(0);
    await page.evaluate(() => (location.hash = '#lookalike'));
    await expect.poll(() => cardShown(page)).toBe(1);
  });

  test('copying the flagged IBAN shows a second reminder', async ({ page, sw }) => {
    await page.goto('https://mail.google.com/mail/u/0/#change');
    await expect.poll(() => cardShown(page)).toBe(1);
    await page.waitForTimeout(450); // the card arms after 400 ms
    await page.keyboard.press('Enter'); // OK
    await expect.poll(() => cardShown(page)).toBe(0);
    await page.locator('#body').selectText();
    await page.keyboard.press('Control+c');
    await expect.poll(() => cardShown(page)).toBe(1);
    await expect.poll(async () => (await queued(sw)).filter((e) => e.type === 'bec_warn' && e.channel === 'copy').length).toBe(1);
  });

  test('message list previews never warn, only an opened message does', async ({ page }) => {
    await page.goto('https://mail.google.com/mail/u/0/#inbox');
    await page.waitForTimeout(2500);
    expect(await cardShown(page)).toBe(0);
  });

  test('the same page outside web mail is ignored', async ({ page }) => {
    await page.goto('https://notmail.sbg-test.com/#change');
    await page.waitForTimeout(2500);
    expect(await cardShown(page)).toBe(0);
  });
});

test.describe('Messaging app DLP (ADR-0011)', () => {
  const queued = (sw: Worker) =>
    sw.evaluate(async () => ((await chrome.storage.local.get('queue')).queue ?? []) as { type: string; domain?: string; aiTool?: string }[]);

  test('a card number pasted into the composer is blocked; the event names only the app domain', async ({ page, sw }) => {
    await page.goto('https://web.whatsapp.com/');
    await pasteText(page, '#composer', 'kart 4969653287101221');
    await expect.poll(() => cardShown(page)).toBe(1);
    await expect(page.locator('#composer')).toHaveText('');
    const events = await queued(sw);
    expect(events.filter((e) => e.type === 'dlp')).toEqual([expect.objectContaining({ type: 'dlp', domain: 'web.whatsapp.com' })]);
    expect(events.some((e) => e.aiTool !== undefined || e.type === 'ai_usage')).toBe(false);
  });

  test('sending a message with a card number typed into the composer is stopped', async ({ page }) => {
    await page.goto('https://web.whatsapp.com/');
    await page.locator('#composer').click();
    await page.keyboard.type('kart 4969653287101221');
    await page.locator('#send').click();
    await expect.poll(() => cardShown(page)).toBe(1);
    await expect(page.locator('#messages p')).toHaveCount(0);
  });

  test('the search box is not guarded', async ({ page }) => {
    await page.goto('https://web.whatsapp.com/');
    await pasteText(page, '#search', 'kart 4969653287101221');
    await page.waitForTimeout(1000);
    expect(await cardShown(page)).toBe(0);
  });

  test('dlp.messaging = false turns it off in messaging apps only', async ({ page, sw }) => {
    await sw.evaluate(async (policy) => {
      await chrome.storage.local.set({ policy: { policy, etag: 'test-msg-off' } });
    }, { ...DEFAULT_TEST_POLICY, dlp: { ...DEFAULT_TEST_POLICY.dlp, messaging: false } });
    await page.goto('https://web.whatsapp.com/');
    await pasteText(page, '#composer', 'kart 4969653287101221');
    await page.waitForTimeout(1000);
    expect(await cardShown(page)).toBe(0);
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'kart 4969653287101221');
    await expect.poll(() => cardShown(page)).toBe(1);
  });
});

test.describe('Phishing / ClickFix drill (ADR-0013)', () => {
  const CAMPAIGN = '0b6d1d5e-3c1f-4b8e-9a51-6f3a7e2d9c10';
  const queued = (sw: Worker) =>
    sw.evaluate(async () => ((await chrome.storage.local.get('queue')).queue ?? []) as { type: string; drill?: { scenario: string; outcome: string } }[]);
  const drills = async (sw: Worker) => (await queued(sw)).filter((e) => e.type === 'drill').map((e) => e.drill);
  const drillShown = (page: Page) => page.locator('sbg-drill-ui').count();
  /** An active campaign whose drill is already due on this device. */
  const startDrill = (sw: Worker, scenarios: string[]) =>
    sw.evaluate(
      async ([policy, campaign, list]) => {
        const drill = {
          campaign,
          scenarios: list,
          startsAt: new Date(Date.now() - 60_000).toISOString(),
          endsAt: new Date(Date.now() + 3_600_000).toISOString(),
        };
        await chrome.storage.local.set({ policy: { policy: { ...(policy as object), drill }, etag: 'test-drill' }, drill: { campaign, dueAt: 0 }, queue: [] });
      },
      [DEFAULT_TEST_POLICY, CAMPAIGN, scenarios] as const,
    );

  test('login: clicking into a field ends the drill with an explanation; nothing typed exists', async ({ page, sw }) => {
    await startDrill(sw, ['login']);
    await page.goto('https://safe.sbg-test.com/');
    await expect.poll(() => drillShown(page), { timeout: 10_000 }).toBe(1);
    await page.keyboard.press('Tab'); // close button
    await page.keyboard.press('Tab'); // e-mail field: focusing it is the "fall"
    await expect.poll(() => drillShown(page)).toBe(0);
    expect(await cardShown(page)).toBe(1);
    await expect.poll(() => drills(sw)).toEqual([
      { campaign: CAMPAIGN, scenario: 'login', outcome: 'shown' },
      { campaign: CAMPAIGN, scenario: 'login', outcome: 'failed' },
    ]);
    expect(JSON.stringify(await queued(sw))).not.toContain('sbg-test');
  });

  test('clickfix: Esc counts as noticed; the drill never comes back on the next page', async ({ page, sw }) => {
    await startDrill(sw, ['clickfix']);
    await page.goto('https://safe.sbg-test.com/');
    await expect.poll(() => drillShown(page), { timeout: 10_000 }).toBe(1);
    await page.keyboard.press('Escape');
    await expect.poll(() => drillShown(page)).toBe(0);
    await expect.poll(async () => (await drills(sw)).map((d) => d?.outcome)).toEqual(['shown', 'closed']);
    await page.reload();
    await page.waitForTimeout(6000);
    expect(await drillShown(page)).toBe(0);
  });

  test('clickfix: the Windows key after the instructions is a fall; a page-forged key is not', async ({ page, sw }) => {
    await startDrill(sw, ['clickfix']);
    await page.goto('https://safe.sbg-test.com/');
    await expect.poll(() => drillShown(page), { timeout: 10_000 }).toBe(1);
    await page.keyboard.press('Tab'); // close button
    await page.keyboard.press('Tab'); // "I'm not a robot"
    await page.keyboard.press('Space');
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Meta', bubbles: true })));
    await page.waitForTimeout(500);
    expect(await drillShown(page)).toBe(1);
    await page.keyboard.press('Meta');
    await expect.poll(() => drillShown(page)).toBe(0);
    await expect.poll(async () => (await drills(sw)).map((d) => d?.outcome)).toEqual(['shown', 'failed']);
  });

  test('AI tools never get the drill', async ({ page, sw }) => {
    await startDrill(sw, ['login']);
    await page.goto('https://chatgpt.com/');
    await page.waitForTimeout(6000);
    expect(await drillShown(page)).toBe(0);
    expect(await drills(sw)).toEqual([]);
  });
});

test.describe('What was sent to the organisation (ADR-0028)', () => {
  test('the options page lists the events of this browser, waiting and sent, and nothing of the content', async ({ page, sw }) => {
    await page.goto('https://chatgpt.com/');
    await pasteText(page, '#prompt-textarea', 'kart 4969 6532 8710 1221');
    await expect.poll(() => cardShown(page)).toBe(1);
    await sw.evaluate(async () => {
      await chrome.storage.local.set({ sentLog: [{ type: 'clickfix', ts: '2026-12-01T08:00:00.000Z', domain: 'sbg-test.com', action: 'block', channel: 'clipboard_write' }] });
    });
    await page.goto(`chrome-extension://${new URL(sw.url()).host}/pages/options.html`);
    const rows = page.locator('#activity-rows tr');
    await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(2);
    const text = await page.locator('#activity').innerText();
    expect(text).toContain('chatgpt.com');
    expect(text).toMatch(/gönderilmeyi bekliyor|waiting to be sent/);
    expect(text).toMatch(/kart numarası \(1\)|card number \(1\)/i);
    expect(text).toContain('sbg-test.com');
    expect(text).not.toMatch(/4969|8710/);
    await expect(rows.last()).toContainText('ClickFix');
  });
});
