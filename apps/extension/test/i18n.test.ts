// t() must still produce real text when chrome.i18n is gone: after an extension update or reload,
// content scripts left in open tabs are orphaned ("Extension context invalidated") but keep
// protecting the page, so their cards must stay readable.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/shared/i18n.js';
import en from '../locales/en.json';
import tr from '../locales/tr.json';

const orphaned = () =>
  vi.stubGlobal('chrome', {
    i18n: {
      getMessage: () => {
        throw new Error('Extension context invalidated.');
      },
    },
  });

describe('i18n fallback', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses chrome.i18n when it works', () => {
    vi.stubGlobal('chrome', { i18n: { getMessage: () => 'from chrome' } });
    expect(t('dlp_warn_title')).toBe('from chrome');
  });

  it('falls back to the bundled Turkish text in an orphaned content script', () => {
    orphaned();
    vi.stubGlobal('navigator', { language: 'tr-TR' });
    expect(t('dlp_warn_title')).toBe('Kişisel veri uyarısı');
    expect(t('dlp_warn_body', ['Google Gemini', 'TC kimlik no (1)'])).toContain('Google Gemini aracına');
    expect(t('dlp_warn_body', ['Google Gemini', 'TC kimlik no (1)'])).toContain('TC kimlik no (1)');
    expect(t('dlp_warn_body', ['x', 'y'])).not.toMatch(/\$[A-Z0-9_]+\$/);
  });

  it('uses English for an English browser and Turkish (default_locale) otherwise', () => {
    orphaned();
    vi.stubGlobal('navigator', { language: 'en-GB' });
    expect(t('dlp_warn_title')).toBe('Personal data warning');
    vi.stubGlobal('navigator', { language: 'de-DE' });
    expect(t('dlp_warn_title')).toBe('Kişisel veri uyarısı');
  });

  it('every DLP card body has a messaging variant (ADR-0011) with the same placeholders', () => {
    for (const lang of [tr, en] as Record<string, { message: string; placeholders?: object }>[]) {
      for (const [key, m] of Object.entries(lang)) {
        if (!/^dlp_.*_body$/.test(key)) continue;
        const variant = lang[`${key}_msg`];
        expect(variant, key).toBeDefined();
        expect(Object.keys(variant?.placeholders ?? {}), key).toEqual(Object.keys(m.placeholders ?? {}));
      }
    }
    // Pin the language: the runner's own locale (en-US on CI) must not decide the bundled text.
    orphaned();
    vi.stubGlobal('navigator', { language: 'tr-TR' });
    expect(t('dlp_block_body_msg', ['WhatsApp', 'kart numarası (1)'])).toContain('WhatsApp üzerinden');
    expect(t('dlp_block_body_msg', ['WhatsApp', 'x'])).not.toContain('aracına');
  });

  it('the manifest name and description fit the store limits (45 and 132 characters)', () => {
    for (const lang of [tr, en] as Record<string, { message: string }>[]) {
      expect(lang.appName?.message.length).toBeLessThanOrEqual(45);
      expect(lang.appDescription?.message.length).toBeLessThanOrEqual(132);
    }
  });

  it('also works when chrome.i18n returns an empty string, and unknown keys stay keys', () => {
    vi.stubGlobal('chrome', { i18n: { getMessage: () => '' } });
    vi.stubGlobal('navigator', { language: 'tr' });
    expect(t('btn_continue')).not.toBe('btn_continue');
    expect(t('no_such_key')).toBe('no_such_key');
  });
});
