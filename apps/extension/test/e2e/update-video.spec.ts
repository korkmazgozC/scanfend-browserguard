// A short "what's new" video (0.5.0–0.8.0) from the real built extension in personal mode, on
// neutral local demo pages. Opt-in, not part of the e2e run:
//   SBG_DEMO=1 SBG_LANG=tr SBG_VIDEO_DIR=<dir> pnpm --filter @sbg/extension exec playwright test update-video
// Frames (JPEG) and an ffmpeg concat list land in SBG_VIDEO_DIR (see demo-video.spec.ts).
import type { Page } from '@playwright/test';
import { zip } from '../helpers/zip.js';
import { caption, recorder, slate } from './fixtures/demo-recorder.js';
import { aiChatDemo } from './fixtures/store-demo.js';
import { cardShown, expect, pasteText, test } from './harness.js';

const lang = process.env['SBG_LANG'] === 'en' ? 'en' : 'tr';
const T =
  lang === 'tr'
    ? {
        title: 'Yeni neler var?',
        sub: 'Scanfend Browser Guard 0.8.0',
        shot: 'Yapay zeka sohbetine kart numarası içeren bir ekran görüntüsü ekleniyor…',
        shotDone: 'Resimdeki yazı cihazda okundu (OCR): engellendi.',
        xlsx: 'Excel dosyasında T.C. kimlik numarası…',
        xlsxDone: 'Word, Excel, PowerPoint ve PDF de taranıyor.',
        secret: 'Bir GitHub token’ı yapıştırılıyor…',
        secretDone: 'Gizli anahtar ve token’lar için uyarı.',
        aitm: 'Gerçek Microsoft giriş sayfası sahte bir adresten aktarılıyor (Evilginx gibi)…',
        aitmDone: 'MFA’yı aşan sahte giriş sayfası, parola yazılmadan engellendi.',
        also: 'Ayrıca',
        list: [
          'Firefox, Brave ve Opera desteği',
          'SIEM aktarımı: imzalı webhook, Syslog/CEF',
          'Yöneticiler ve kayıt jetonları konsoldan',
          'MSSP: birden çok kurum tek konsolda',
        ],
        end: 'İçerik cihazdan çıkmaz · Açık kaynak',
        caption: 'ekran.png',
      }
    : {
        title: "What's new?",
        sub: 'Scanfend Browser Guard 0.8.0',
        shot: 'A screenshot with a card number is attached to an AI chat…',
        shotDone: 'The text in the image is read on the device (OCR): blocked.',
        xlsx: 'A national ID number in an Excel file…',
        xlsxDone: 'Word, Excel, PowerPoint and PDF are scanned too.',
        secret: 'A GitHub token is pasted…',
        secretDone: 'A warning for secret keys and tokens.',
        aitm: 'The real Microsoft sign-in page relayed from a fake address (Evilginx-style)…',
        aitmDone: 'MFA-bypassing fake sign-in page blocked before a password is typed.',
        also: 'Also',
        list: [
          'Firefox, Brave and Opera',
          'SIEM export: signed webhook, Syslog/CEF',
          'Admins and enrolment tokens in the console',
          'MSSP: several organisations in one console',
        ],
        end: 'Content never leaves the device · Open source',
        caption: 'screen.png',
      };
const TITLE = 'Scanfend Browser Guard';
const REPO = 'github.com/korkmazgozC/scanfend-browserguard';

test.skip(
  process.env['SBG_DEMO'] !== '1' || process.env['SBG_VIDEO_DIR'] === undefined,
  'demo video is opt-in (SBG_DEMO=1, SBG_VIDEO_DIR)',
);
test.use({ mode: 'personal' });
test.setTimeout(180_000);

test.beforeEach(async ({ context }) => {
  const html = (body: string) => ({ status: 200, contentType: 'text/html; charset=utf-8', body });
  await context.route('https://chatgpt.com/**', (r) => r.fulfill(html(aiChatDemo(lang, true))));
});

/** A picture of a payment note, rendered in a separate page (what a user would screenshot). */
async function screenshotOf(page: Page, text: string): Promise<Buffer> {
  const p = await page.context().newPage();
  await p.setViewportSize({ width: 900, height: 200 });
  await p.setContent(`<body style="margin:24px;font:24px Arial,sans-serif;background:#fff;color:#111">${text}</body>`);
  const buf = await p.screenshot({ type: 'png' });
  await p.close();
  return buf;
}

/** Shows the file about to be attached as a thumbnail above the composer (textContent + data URL). */
async function preview(page: Page, png: Buffer, name: string) {
  await page.evaluate(
    ([src, label]) => {
      const box = document.createElement('figure');
      box.id = 'demo-preview';
      box.style.cssText =
        'position:fixed;left:50%;bottom:120px;transform:translateX(-50%);margin:0;background:#fff;border:1px solid #d5d9e0;' +
        'border-radius:12px;padding:10px;box-shadow:0 6px 24px rgba(0,0,0,.12);z-index:2147483645';
      const img = document.createElement('img');
      img.src = src;
      img.style.cssText = 'display:block;width:540px;border-radius:6px';
      const cap = document.createElement('figcaption');
      cap.textContent = `📎 ${label}`;
      cap.style.cssText = 'font:14px "Segoe UI",sans-serif;color:#555;margin-top:6px';
      box.append(img, cap);
      document.body.appendChild(box);
    },
    [`data:image/png;base64,${png.toString('base64')}`, name] as const,
  );
}

test('update demo', async ({ page }) => {
  const wait = (ms: number) => page.waitForTimeout(ms);
  const upload = (name: string, buffer: Uint8Array) =>
    page.locator('#file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(buffer) });
  await page.goto('about:blank');
  const stop = recorder(page, process.env['SBG_VIDEO_DIR'] ?? '');

  await slate(page, [
    { text: T.title, size: 54, weight: 700, color: '#fff' },
    { text: T.sub, size: 26, weight: 400, color: '#bdbdbd' },
  ]);
  await wait(2500);

  // 1. A screenshot with a card number (test vector from docs/DETECTORS.md): OCR on the device.
  const png = await screenshotOf(page, 'Ödeme bilgisi — Kart: 4969 6532 8710 1221');
  await page.goto('https://chatgpt.com/');
  await caption(page, T.shot);
  await preview(page, png, T.caption);
  await wait(2200);
  await upload(T.caption, png);
  await expect.poll(() => cardShown(page), { timeout: 30_000 }).toBe(1);
  await page.evaluate(() => document.getElementById('demo-preview')?.remove());
  await caption(page, T.shotDone);
  await wait(3200);

  // 2. An Excel file with a national ID number.
  await page.goto('https://chatgpt.com/');
  await caption(page, T.xlsx);
  await wait(1600);
  await upload('musteriler.xlsx', zip([{ name: 'xl/sharedStrings.xml', data: '<sst><si><t>Ayşe Yılmaz</t></si><si><t>20433218148</t></si></sst>' }]));
  await expect.poll(() => cardShown(page), { timeout: 30_000 }).toBe(1);
  await wait(800);
  await caption(page, T.xlsxDone);
  await wait(3000);

  // 3. A secret token, assembled at run time (no token-shaped literal in the source).
  await page.goto('https://chatgpt.com/');
  await caption(page, T.secret);
  await wait(1400);
  const token = ['gh', 'p_', 'AbCdEf0123'.repeat(4).slice(0, 36)].join('');
  await pasteText(page, '#prompt-textarea', `deploy token: ${token}`);
  await expect.poll(() => cardShown(page)).toBe(1);
  await wait(800);
  await caption(page, T.secretDone);
  await wait(2800);

  // 4. AiTM: the real Microsoft bootstrap data on a foreign host is blocked.
  await slate(page, [{ text: T.aitm, size: 30, weight: 600, color: '#fff' }]);
  await wait(2600);
  await page.goto('https://login.m1crosoft-sso.sbg-test.com/common/oauth2/authorize');
  await expect(page).toHaveURL(/\/pages\/blocked\.html\?/);
  await wait(600);
  await caption(page, T.aitmDone, 'bottom');
  await wait(3600);

  await slate(page, [
    { text: T.also, size: 40, weight: 700, color: '#fff' },
    ...T.list.map((text) => ({ text: `• ${text}`, size: 26, weight: 400, color: '#d0d0d0' })),
  ]);
  await wait(4200);

  await slate(page, [
    { text: TITLE, size: 48, weight: 700, color: '#fff' },
    { text: T.end, size: 24, weight: 400, color: '#d0d0d0' },
    { text: `AGPL-3.0 · ${REPO}`, size: 22, weight: 400, color: '#8a8a8a' },
  ]);
  await wait(3500);
  await stop();
});
