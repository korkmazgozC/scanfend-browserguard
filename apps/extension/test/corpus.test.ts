// @vitest-environment happy-dom
// Phishing page corpus (docs/TESPIT-OLCUMU.md): every page goes through the same decision the
// content script makes (pageVerdict). Pages are hand-written models of common kits and of the
// ordinary sign-in pages that look most like them; none is a copy of a live site.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY } from '@sbg/contracts';
import { pageVerdict } from '../src/content/page-verdict.js';

interface Page {
  file: string;
  phish: boolean;
  host: string;
  knownMiss: string | undefined;
  flagged: boolean;
}

const dir = join(__dirname, 'corpus');

function load(kind: 'phish' | 'benign'): Page[] {
  return readdirSync(join(dir, kind))
    .filter((f) => f.endsWith('.html'))
    .map((file) => {
      const doc = new DOMParser().parseFromString(readFileSync(join(dir, kind, file), 'utf8'), 'text/html');
      const meta = (name: string) => doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? undefined;
      const host = meta('sbg-host');
      if (!host) throw new Error(`${file}: sbg-host missing`);
      return { file, phish: kind === 'phish', host, knownMiss: meta('sbg-known-miss'), flagged: pageVerdict(doc, host, DEFAULT_POLICY) !== undefined };
    });
}

const phish = load('phish');
const benign = load('benign');

describe('phishing corpus', () => {
  it('has enough pages of both kinds', () => {
    expect(phish.length).toBeGreaterThanOrEqual(20);
    expect(benign.length).toBeGreaterThanOrEqual(18);
  });

  it('flags every phishing page except the documented known misses', () => {
    const missed = phish.filter((p) => !p.flagged && !p.knownMiss).map((p) => p.file);
    expect(missed).toEqual([]);
    // A known miss that starts being caught should lose its marker, so the rate stays honest.
    expect(phish.filter((p) => p.flagged && p.knownMiss).map((p) => p.file)).toEqual([]);
  });

  it('leaves every ordinary page alone', () => {
    expect(benign.filter((p) => p.flagged).map((p) => p.file)).toEqual([]);
  });

  it('reports the rates', () => {
    const caught = phish.filter((p) => p.flagged).length;
    const falseAlarms = benign.filter((p) => p.flagged).length;
    process.stdout.write(
      `[corpus] yakalama ${caught}/${phish.length} (%${Math.round((100 * caught) / phish.length)}), ` +
        `yanlış alarm ${falseAlarms}/${benign.length} (%${Math.round((100 * falseAlarms) / benign.length)})\n`,
    );
    for (const p of [...phish, ...benign]) process.stdout.write(`[corpus] ${p.flagged ? 'UYARI ' : 'sessiz'} ${p.phish ? 'P' : 'N'} ${p.file}\n`);
  });
});
