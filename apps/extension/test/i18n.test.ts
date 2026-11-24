// t() must still produce real text when chrome.i18n is gone: after an extension update or reload,
// content scripts left in open tabs are orphaned ("Extension context invalidated") but keep
// protecting the page, so their cards must stay readable.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../src/shared/i18n.js';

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

  it('also works when chrome.i18n returns an empty string, and unknown keys stay keys', () => {
    vi.stubGlobal('chrome', { i18n: { getMessage: () => '' } });
    vi.stubGlobal('navigator', { language: 'tr' });
    expect(t('btn_continue')).not.toBe('btn_continue');
    expect(t('no_such_key')).toBe('no_such_key');
  });
});
