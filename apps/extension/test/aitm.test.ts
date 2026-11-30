// @vitest-environment happy-dom
// ADR-0020: a genuine Microsoft or Google sign-in page served from another host is an
// adversary-in-the-middle (AiTM) proxy. The page's own bootstrap data gives it away.
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { aitmAction, collectBootScripts, detectProxiedLogin } from '../src/content/aitm.js';

// Shapes of the real pages' inline bootstrap scripts (values are made up).
const MS_CONFIG =
  '//<![CDATA[\n$Config={"fShowPersistentCookiesWarning":false,"urlPost":"/common/login","sFTName":"flowToken","sFT":"x","correlationId":"00000000-0000-0000-0000-000000000000"};\n//]]>';
const MSA_SERVER_DATA = 'var ServerData = {"urlPost":"https://login.live.com/ppsecure/post.srf","sFTTag":"<input type=\\"hidden\\">"};';
const GOOGLE_WIZ = 'window.WIZ_global_data = {"Qzxixc":"S1","w2btAe":"%.@.null"};';

const none = { identifier: false, password: false };

describe('detectProxiedLogin', () => {
  it('recognises the Microsoft Entra sign-in bootstrap ($Config)', () => {
    expect(detectProxiedLogin([MS_CONFIG], none)).toBe('microsoft');
  });

  it('recognises the Microsoft account bootstrap (ServerData)', () => {
    expect(detectProxiedLogin([MSA_SERVER_DATA], none)).toBe('microsoft');
  });

  it('needs both Microsoft keys, so a page that only mentions $Config is not flagged', () => {
    expect(detectProxiedLogin(['$Config={"urlPost":"/x"}'], none)).toBeUndefined();
    expect(detectProxiedLogin(['$Config={"sFTName":"flowToken"}'], none)).toBeUndefined();
    expect(detectProxiedLogin(['var ServerData = {"urlPost":"/x"}'], none)).toBeUndefined();
    expect(detectProxiedLogin(['var app = {}; // $Config={"urlPost":1,"sFTName":2}'], none)).toBeUndefined();
  });

  it('recognises the Google sign-in page only with its sign-in fields', () => {
    expect(detectProxiedLogin([GOOGLE_WIZ], { identifier: true, password: false })).toBe('google');
    expect(detectProxiedLogin([GOOGLE_WIZ], { identifier: false, password: true })).toBe('google');
    expect(detectProxiedLogin([GOOGLE_WIZ], none)).toBeUndefined();
  });

  it('ignores hand-made look-alikes and ordinary pages', () => {
    expect(detectProxiedLogin([], { identifier: true, password: true })).toBeUndefined();
    expect(detectProxiedLogin(['window.dataLayer = [];', 'console.log("Sign in to your account")'], none)).toBeUndefined();
  });
});

describe('collectBootScripts', () => {
  beforeEach(() => document.body.replaceChildren());

  const addScript = (text: string, src?: string) => {
    const s = document.createElement('script');
    s.type = 'text/plain'; // keep happy-dom from running it
    if (src) s.setAttribute('src', src);
    s.textContent = text;
    document.body.append(s);
  };

  it('returns only inline scripts that start with a known bootstrap', () => {
    addScript('window.dataLayer = [];');
    addScript(MS_CONFIG);
    addScript(GOOGLE_WIZ, 'https://example.com/x.js');
    addScript(`  ${GOOGLE_WIZ}`);
    expect(collectBootScripts(document)).toEqual([MS_CONFIG, `  ${GOOGLE_WIZ}`]);
  });

  it('caps the number of scripts looked at', () => {
    for (let i = 0; i < 300; i++) addScript('var a = 1;');
    addScript(MS_CONFIG);
    expect(collectBootScripts(document)).toEqual([]);
  });
});

describe('aitmAction', () => {
  it('blocks by default and follows the policy', () => {
    expect(aitmAction(DEFAULT_POLICY)).toBe('block');
    const warn: Policy = { ...DEFAULT_POLICY, phishing: { ...DEFAULT_POLICY.phishing, aitm: 'warn' } };
    expect(aitmAction(warn)).toBe('warn');
  });
});
