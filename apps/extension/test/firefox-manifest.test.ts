// ADR-0022: the Firefox manifest is derived from the Chromium one.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GECKO_ID, toFirefoxManifest, updatesJson } from '../tools/firefox.mjs';

const chromium = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../manifest.json'), 'utf8')) as Record<string, unknown>;

describe('Firefox manifest', () => {
  const ff = toFirefoxManifest({ ...chromium, key: 'k', update_url: 'https://example.com/u.xml' }) as Record<string, unknown> & {
    permissions: string[];
    host_permissions: string[];
    background: unknown;
    content_scripts: Record<string, unknown>[];
    browser_specific_settings: { gecko: Record<string, unknown> };
    content_security_policy: unknown;
  };

  it('runs the background as an event page and drops Chromium-only keys and permissions', () => {
    expect(ff.background).toEqual({ scripts: ['background.js'], type: 'module' });
    expect(ff.permissions).not.toContain('offscreen');
    expect(ff.permissions).not.toContain('identity');
    expect(ff.permissions).toEqual(expect.arrayContaining(['storage', 'alarms', 'management', 'declarativeNetRequest']));
    for (const key of ['minimum_chrome_version', 'key', 'update_url', 'storage']) expect(ff).not.toHaveProperty(key);
    for (const cs of ff.content_scripts) expect(cs).not.toHaveProperty('match_origin_as_fallback');
    expect(ff.content_scripts[0]).toMatchObject({ world: 'MAIN', js: ['clipboard-hook.js'] });
  });

  it('keeps the same host permissions and page CSP and never adds a permission', () => {
    expect(ff.host_permissions).toEqual(chromium['host_permissions']);
    expect(ff.content_security_policy).toEqual(chromium['content_security_policy']);
    for (const p of ff.permissions) expect(chromium['permissions']).toContain(p);
  });

  it('carries a fixed add-on id, and an update URL only when asked', () => {
    expect(ff.browser_specific_settings.gecko).toMatchObject({ id: GECKO_ID, strict_min_version: '140.0' });
    expect(ff.browser_specific_settings.gecko).not.toHaveProperty('update_url');
    const signed = toFirefoxManifest(chromium, { updateUrl: 'https://example.com/updates.json' }) as { browser_specific_settings: { gecko: Record<string, unknown> } };
    expect(signed.browser_specific_settings.gecko['update_url']).toBe('https://example.com/updates.json');
  });

  it('does not change the Chromium manifest it was given', () => {
    const before = JSON.stringify(chromium);
    toFirefoxManifest(chromium);
    expect(JSON.stringify(chromium)).toBe(before);
  });
});

describe('Firefox updates.json', () => {
  it('lists the version and https link under the add-on id', () => {
    const json = JSON.parse(updatesJson({ version: '0.7.0', link: 'https://example.com/a.xpi' })) as unknown;
    expect(json).toEqual({ addons: { [GECKO_ID]: { updates: [{ version: '0.7.0', update_link: 'https://example.com/a.xpi' }] } } });
    expect(() => updatesJson({ version: 'v0.7', link: 'https://example.com/a.xpi' })).toThrow();
    expect(() => updatesJson({ version: '0.7.0', link: 'http://example.com/a.xpi' })).toThrow();
  });
});
