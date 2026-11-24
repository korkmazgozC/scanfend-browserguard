// S3-05: server-side extension risk score (PRD F7).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ALL_SITES_WEIGHT, PERMISSION_WEIGHTS, SOME_SITES_WEIGHT, UNREVIEWED_INSTALL_WEIGHT, extensionRisk } from '../../src/lib/extension-risk.js';

describe('extensionRisk', () => {
  it('scores harmless extensions low and powerful ones high', () => {
    expect(extensionRisk([], 'normal')).toBe(0);
    expect(extensionRisk(['storage', 'alarms'], 'normal')).toBe(0);
    expect(extensionRisk(['tabs'], 'normal')).toBe(10);
    expect(extensionRisk(['<all_urls>', 'cookies', 'webRequest', 'webRequestBlocking'], 'normal')).toBe(100);
    expect(extensionRisk(['debugger', 'nativeMessaging'], 'normal')).toBe(75);
  });

  it('counts any-site access once and specific hosts once', () => {
    expect(extensionRisk(['<all_urls>', '*://*/*', 'https://*/*'], 'normal')).toBe(3 * ALL_SITES_WEIGHT > 100 ? 100 : 3 * ALL_SITES_WEIGHT);
    expect(extensionRisk(['https://a.example/*', 'https://b.example/*'], 'normal')).toBe(SOME_SITES_WEIGHT);
    expect(extensionRisk(['tabs', 'tabs'], 'normal')).toBe(PERMISSION_WEIGHTS['tabs']);
  });

  it('raises sideloaded/unpacked and halves IT force-installed extensions', () => {
    expect(extensionRisk(['tabs'], 'development')).toBe(10 + UNREVIEWED_INSTALL_WEIGHT);
    expect(extensionRisk(['tabs'], 'sideload')).toBe(10 + UNREVIEWED_INSTALL_WEIGHT);
    expect(extensionRisk(['<all_urls>', 'tabs'], 'admin')).toBe(25);
  });

  it('ignores prototype names sent by a hostile device', () => {
    expect(extensionRisk(['valueOf', 'constructor', '__proto__', 'toString', 'hasOwnProperty'], 'normal')).toBe(0);
  });

  it('is always an integer in 0..100 and never lower with more permissions', () => {
    const perm = fc.oneof(fc.constantFrom(...Object.keys(PERMISSION_WEIGHTS), '<all_urls>', 'https://x.example/*'), fc.string({ maxLength: 20 }));
    const install = fc.constantFrom('normal', 'admin', 'development', 'sideload', 'other');
    fc.assert(
      fc.property(fc.array(perm, { maxLength: 30 }), perm, install, (perms, extra, it) => {
        const a = extensionRisk(perms, it);
        const b = extensionRisk([...perms, extra], it);
        return Number.isInteger(a) && a >= 0 && a <= 100 && b >= a;
      }),
    );
  });
});
