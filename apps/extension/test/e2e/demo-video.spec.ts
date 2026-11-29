// A short launch demo video from the real built extension in personal mode, on neutral local demo
// pages. Opt-in, not part of the e2e run:
//   SBG_DEMO=1 SBG_LANG=tr SBG_VIDEO_DIR=<dir> pnpm --filter @sbg/extension exec playwright test demo-video
// Frames (JPEG) and an ffmpeg concat list land in SBG_VIDEO_DIR:
//   ffmpeg -f concat -safe 0 -i frames.txt -r 30 -pix_fmt yuv420p demo.mp4
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { aiChatDemo, fakeVerifyDemo } from './fixtures/store-demo.js';
import { cardShown, expect, pasteText, test } from './harness.js';

const lang = process.env['SBG_LANG'] === 'en' ? 'en' : 'tr';
const T =
  lang === 'tr'
    ? {
        sub: 'Kişisel verinin yapay zeka araçlarına sızmasını tarayıcıda durdurur.',
        sub2: 'Açık kaynak · Veri cihazdan çıkmaz · Chrome ve Edge',
        card: 'Yapay zeka sohbetine kart numarası yapıştırılıyor…',
        cardDone: 'Engellendi: metin sohbete hiç ulaşmadı.',
        tckn: 'T.C. kimlik numarası: önce gerekçe sorulur.',
        settings: 'Ayarlar: her veri türü için izle, uyar, maskele veya engelle.',
        iban: 'IBAN artık maskeleniyor.',
        clickfix: 'Sahte doğrulama sayfası panoya komut koymaya çalışıyor…',
        clickfixDone: 'ClickFix saldırısı durduruldu.',
        endA: 'Kişisel kullanım: hesap yok, sunucu yok.',
        endB: 'Kurumlar için: kendi sunucunuz, merkezi politika.',
        reason: 'Müşteri onayı var',
      }
    : {
        sub: 'Stops personal data leaking into AI tools, right in the browser.',
        sub2: 'Open source · Data never leaves the device · Chrome and Edge',
        card: 'A card number is pasted into an AI chat…',
        cardDone: 'Blocked: the text never reached the chat.',
        tckn: 'A national ID number: a reason is asked first.',
        settings: 'Settings: monitor, warn, mask or block each data type.',
        iban: 'The IBAN is now masked.',
        clickfix: 'A fake verification page tries to put a command on the clipboard…',
        clickfixDone: 'ClickFix attack stopped.',
        endA: 'For yourself: no account, no server.',
        endB: 'For organisations: your own server, central policy.',
        reason: 'Customer consent given',
      };
const TITLE = 'Scanfend Browser Guard';
const REPO = 'github.com/korkmazgozC/scanfend-browserguard';

test.skip(
  process.env['SBG_DEMO'] !== '1' || process.env['SBG_VIDEO_DIR'] === undefined,
  'demo video is opt-in (SBG_DEMO=1, SBG_VIDEO_DIR)',
);
test.use({ mode: 'personal' });
test.setTimeout(120_000);

test.beforeEach(async ({ context }) => {
  const html = (body: string) => ({ status: 200, contentType: 'text/html; charset=utf-8', body });
  await context.route('https://chatgpt.com/**', (r) => r.fulfill(html(aiChatDemo(lang))));
  await context.route('https://clickfix.sbg-test.com/**', (r) => r.fulfill(html(fakeVerifyDemo(lang))));
});

/** A caption pill at the top of the page (muted autoplay needs captions), built with textContent. */
async function caption(page: Page, text: string, at: 'top' | 'bottom' = 'top') {
  await page.evaluate(([t, pos]) => {
    let el = document.getElementById('demo-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'demo-caption';
      el.style.cssText =
        'position:fixed;left:50%;' + (pos === 'top' ? 'top:18px;' : 'bottom:28px;') + 'transform:translateX(-50%);z-index:2147483646;background:#111;color:#fff;' +
        'font:600 20px "Segoe UI",system-ui,sans-serif;padding:12px 22px;border-radius:12px;' +
        'box-shadow:0 6px 24px rgba(0,0,0,.25);max-width:90vw;text-align:center';
      document.documentElement.appendChild(el);
    }
    el.textContent = t;
  }, [text, at] as const);
}

type Line = { text: string; size: number; weight: number; color: string };
async function slate(page: Page, lines: Line[]) {
  await page.goto('about:blank');
  await page.evaluate((ls) => {
    document.body.style.cssText =
      'margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;' +
      'background:#0d0d0d;font-family:"Segoe UI",system-ui,sans-serif';
    for (const l of ls) {
      const d = document.createElement('div');
      d.textContent = l.text;
      d.style.cssText = `font-size:${l.size}px;font-weight:${l.weight};color:${l.color};text-align:center;padding:0 40px`;
      document.body.appendChild(d);
    }
  }, lines);
}

/** Grabs screenshots in a loop; each frame lasts until the next one. */
function recorder(page: Page, dir: string) {
  mkdirSync(dir, { recursive: true });
  const frames: { file: string; at: number }[] = [];
  let on = true;
  const loop = (async () => {
    while (on) {
      const at = Date.now();
      const file = `f${String(frames.length).padStart(5, '0')}.jpg`;
      const ok = await page
        .screenshot({ path: join(dir, file), type: 'jpeg', quality: 90 })
        .then(() => true)
        .catch(() => false);
      if (ok) frames.push({ file, at });
      else await new Promise((r) => setTimeout(r, 30));
    }
  })();
  return async () => {
    on = false;
    await loop;
    const lines = frames.map(
      (f, i) => `file '${f.file}'\nduration ${(((frames[i + 1]?.at ?? f.at + 100) - f.at) / 1000).toFixed(3)}`,
    );
    const last = frames.at(-1);
    if (last) lines.push(`file '${last.file}'`);
    writeFileSync(join(dir, 'frames.txt'), `${lines.join('\n')}\n`);
  };
}

test('launch demo', async ({ page, sw }) => {
  const id = new URL(sw.url()).host;
  const wait = (ms: number) => page.waitForTimeout(ms);
  await page.goto('about:blank');
  const stop = recorder(page, process.env['SBG_VIDEO_DIR'] ?? '');

  await slate(page, [
    { text: TITLE, size: 54, weight: 700, color: '#fff' },
    { text: T.sub, size: 26, weight: 400, color: '#d0d0d0' },
    { text: T.sub2, size: 20, weight: 400, color: '#8a8a8a' },
  ]);
  await wait(3500);

  await page.goto('https://chatgpt.com/');
  await caption(page, T.card);
  await wait(1800);
  await pasteText(page, '#prompt-textarea', 'kart 4969653287101221');
  await expect.poll(() => cardShown(page)).toBe(1);
  await wait(1200);
  await caption(page, T.cardDone);
  await wait(3000);

  await page.goto('https://chatgpt.com/');
  await caption(page, T.tckn);
  await wait(1200);
  await pasteText(page, '#prompt-textarea', 'TC 20433218148');
  await expect.poll(() => cardShown(page)).toBe(1);
  await wait(1000);
  await page.keyboard.type(T.reason, { delay: 70 });
  await wait(2500);

  await page.goto(`chrome-extension://${id}/pages/options.html`);
  await expect(page.locator('#settings')).toBeVisible();
  await caption(page, T.settings, 'bottom');
  await wait(2500);
  await page.locator('#act-iban').scrollIntoViewIfNeeded();
  await page.selectOption('#act-iban', 'mask');
  await wait(1200);
  await page.click('#save');
  await expect(page.locator('#status')).not.toHaveText('');
  await wait(1800);

  await page.goto('https://chatgpt.com/');
  await caption(page, T.iban);
  await wait(800);
  await pasteText(page, '#prompt-textarea', 'IBAN TR820082101034131647525534');
  await expect(page.locator('#prompt-textarea')).toHaveValue(/^IBAN \S*\*/);
  await wait(3200);

  await page.goto('https://clickfix.sbg-test.com/');
  await caption(page, T.clickfix);
  await wait(2200);
  await page.click('#verify');
  await expect.poll(() => cardShown(page)).toBe(1);
  await wait(1000);
  await caption(page, T.clickfixDone);
  await wait(3000);

  await slate(page, [
    { text: TITLE, size: 48, weight: 700, color: '#fff' },
    { text: T.endA, size: 26, weight: 400, color: '#d0d0d0' },
    { text: T.endB, size: 26, weight: 400, color: '#d0d0d0' },
    { text: `AGPL-3.0 · ${REPO}`, size: 22, weight: 400, color: '#8a8a8a' },
  ]);
  await wait(4500);
  await stop();
});
