// @vitest-environment happy-dom
// Code review: a clipboard or drop that carries only rich text (text/html) is scanned too.
import { describe, expect, it } from 'vitest';
import { DLP_MAX_CHARS } from '../src/content/dlp-core.js';
import { transferText } from '../src/content/transfer-text.js';

const data = (items: Record<string, string>) => ({ getData: (type: string) => items[type] ?? '' });

describe('transferText', () => {
  it('prefers text/plain', () => {
    expect(transferText(data({ 'text/plain': 'düz', 'text/html': '<b>zengin</b>' }))).toBe('düz');
  });
  it('reads the visible text of text/html when there is no plain text', () => {
    expect(transferText(data({ 'text/html': '<table><tr><td>TC</td><td>20433218148</td></tr></table>' }))).toContain('20433218148');
  });
  it('never runs or loads anything from the HTML', () => {
    const html = '<img src=x onerror="window.__sbgHit=1"><script>window.__sbgHit=1</script>ok';
    expect(transferText(data({ 'text/html': html }))).toContain('ok');
    expect((window as unknown as { __sbgHit?: number }).__sbgHit).toBeUndefined();
  });
  it('returns HTML too large to parse as it is, so the oversize rule applies', () => {
    const huge = `<p>${'x'.repeat(DLP_MAX_CHARS)}</p>`;
    expect(transferText(data({ 'text/html': huge }))).toBe(huge);
  });
  it('returns an empty string when there is no text', () => {
    expect(transferText(data({}))).toBe('');
  });
});
