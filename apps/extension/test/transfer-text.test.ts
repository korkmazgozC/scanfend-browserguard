// Code review: a clipboard or drop that carries only rich text (text/html) is scanned too.
import { describe, expect, it } from 'vitest';
import { DLP_MAX_CHARS } from '../src/content/dlp-core.js';
import { htmlToText, transferText } from '../src/content/transfer-text.js';

const data = (items: Record<string, string>) => ({ getData: (type: string) => items[type] ?? '' });

describe('transferText', () => {
  it('prefers text/plain', () => {
    expect(transferText(data({ 'text/plain': 'düz', 'text/html': '<b>zengin</b>' }))).toBe('düz');
  });
  it('reads the visible text of text/html when there is no plain text', () => {
    expect(transferText(data({ 'text/html': '<table><tr><td>TC</td><td>20433218148</td></tr></table>' }))).toContain('20433218148');
  });
  it('returns HTML too large to convert as it is, so the oversize rule applies', () => {
    const huge = `<p>${'x'.repeat(DLP_MAX_CHARS)}</p>`;
    expect(transferText(data({ 'text/html': huge }))).toBe(huge);
  });
  it('returns an empty string when there is no text', () => {
    expect(transferText(data({}))).toBe('');
  });
});

describe('htmlToText', () => {
  it('drops tags and keeps cells apart', () => {
    expect(htmlToText('<td>TC</td><td>20433218148</td>')).toBe('TC 20433218148');
    expect(htmlToText('a<br>b<p>c</p>')).toBe('a\nb\nc');
  });
  it('drops script, style and comments with their content', () => {
    expect(htmlToText('x<script>var a = "<b>";</script><style>b{}</style><!-- 20433218148 -->y')).toBe('xy');
    expect(htmlToText('İİ<SCRIPT>x</Script>TC 20433218148')).toBe('İİTC 20433218148');
  });
  it('decodes entities once (no double decoding)', () => {
    expect(htmlToText('a &amp; b &lt;i&gt; &#50;&#x30; &nbsp;c &amp;lt;')).toBe(`a & b <i> 20 ${String.fromCharCode(0xa0)}c &lt;`);
  });
  it('is not confused by tag or entity names of object properties', () => {
    expect(htmlToText('<constructor>a</constructor> &constructor; &__proto__; b')).toBe('a &constructor; &__proto__; b');
  });
  it('keeps text after a stray < and ignores an unclosed tag', () => {
    expect(htmlToText('1 < 2')).toBe('1 < 2');
    expect(htmlToText('abc<div')).toBe('abc');
  });
});
