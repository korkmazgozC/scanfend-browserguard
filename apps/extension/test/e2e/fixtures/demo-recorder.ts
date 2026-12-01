// Shared by the opt-in demo videos (demo-video.spec.ts, update-video.spec.ts): caption pills,
// full-screen title slates and a screenshot-loop recorder that writes an ffmpeg concat list.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

/** A caption pill at the top of the page (muted autoplay needs captions), built with textContent. */
export async function caption(page: Page, text: string, at: 'top' | 'bottom' = 'top') {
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

export type Line = { text: string; size: number; weight: number; color: string };
export async function slate(page: Page, lines: Line[]) {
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
export function recorder(page: Page, dir: string) {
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
