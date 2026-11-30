// @vitest-environment happy-dom
// ADR-0015: the options page form round-trips a policy and rejects bad domains before saving.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { buildActionRows, fillForm, parseDomains, readForm } from '../src/pages/settings-form.js';
import { PersonalPolicy } from '../src/shared/settings.js';

// happy-dom replaces URL, so resolve the path with node:path.
const page = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/pages/options.html'), 'utf8');

beforeEach(() => {
  // The real options page markup, parsed inertly (scripts do not run) and adopted.
  const parsed = new DOMParser().parseFromString(page.replace(/<link[^>]*>/g, ''), 'text/html');
  document.body.replaceChildren(...Array.from(parsed.body.childNodes).map((n) => document.adoptNode(n)));
  const actions = document.getElementById('actions');
  if (actions) buildActionRows(document, actions, (k) => k);
});

describe('options form', () => {
  it('round-trips the default policy as a valid personal policy', () => {
    fillForm(document, DEFAULT_POLICY, false);
    const r = readForm(document, DEFAULT_POLICY);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(PersonalPolicy.safeParse(r.policy).success).toBe(true);
    expect(r.policy.dlp.actions).toEqual(DEFAULT_POLICY.dlp.actions);
    expect(r.policy.password).toEqual(DEFAULT_POLICY.password);
    expect(r.policy.clickfix).toEqual(DEFAULT_POLICY.clickfix);
  });

  it('stores the action for files that cannot be masked, leaving block as the absent default', () => {
    const warn: Policy = { ...DEFAULT_POLICY, dlp: { ...DEFAULT_POLICY.dlp, unmaskableFiles: 'warn' } };
    fillForm(document, warn, false);
    const select = document.getElementById('unmaskable') as HTMLSelectElement;
    expect(select.value).toBe('warn');
    const kept = readForm(document, warn);
    expect(kept.ok && kept.policy.dlp.unmaskableFiles).toBe('warn');
    select.value = 'block';
    const back = readForm(document, warn);
    if (!back.ok) throw new Error('expected ok');
    expect('unmaskableFiles' in back.policy.dlp).toBe(false);
    expect(PersonalPolicy.safeParse(back.policy).success).toBe(true);
  });

  it('stores the AiTM action, leaving block as the absent default (ADR-0020)', () => {
    const warn: Policy = { ...DEFAULT_POLICY, phishing: { ...DEFAULT_POLICY.phishing, aitm: 'warn' } };
    fillForm(document, warn, false);
    const select = document.getElementById('aitm') as HTMLSelectElement;
    expect(select.value).toBe('warn');
    const kept = readForm(document, warn);
    expect(kept.ok && kept.policy.phishing.aitm).toBe('warn');
    select.value = 'block';
    const back = readForm(document, warn);
    if (!back.ok) throw new Error('expected ok');
    expect('aitm' in back.policy.phishing).toBe(false);
    expect(PersonalPolicy.safeParse(back.policy).success).toBe(true);
  });

  it('reads changed values and drops organisation-only fields', () => {
    const managed: Policy = { ...DEFAULT_POLICY, version: 12, privacyNoticeUrl: 'https://example.com/n' };
    fillForm(document, managed, false);
    (document.getElementById('act-card') as HTMLSelectElement).value = 'mask';
    (document.getElementById('clickfix-action') as HTMLSelectElement).value = 'warn';
    (document.getElementById('messaging') as HTMLInputElement).checked = false;
    (document.getElementById('pw-allow') as HTMLTextAreaElement).value = 'Intranet.Example.com, intranet.example.com\nwiki.example.com';
    const r = readForm(document, managed);
    if (!r.ok) throw new Error('expected ok');
    expect(r.policy.version).toBe(0);
    expect(r.policy.privacyNoticeUrl).toBeUndefined();
    expect(r.policy.dlp.actions.card).toBe('mask');
    expect(r.policy.dlp.messaging).toBe(false);
    expect(r.policy.clickfix.action).toBe('warn');
    expect(r.policy.password.allowDomains).toEqual(['intranet.example.com', 'wiki.example.com']);
  });

  it('names the domains it cannot accept', () => {
    fillForm(document, DEFAULT_POLICY, false);
    (document.getElementById('pw-idp') as HTMLTextAreaElement).value = 'login.microsoftonline.com\nhttps://bad/x\n';
    expect(readForm(document, DEFAULT_POLICY)).toEqual({ ok: false, invalidDomains: ['https://bad/x'] });
    expect(parseDomains('  a.example.com ;; b.example.com ')).toEqual({ domains: ['a.example.com', 'b.example.com'], invalid: [] });
  });

  it('is read-only when the organisation manages the browser', () => {
    fillForm(document, DEFAULT_POLICY, true);
    const fields = document.querySelectorAll<HTMLInputElement>('#settings input, #settings select, #settings textarea, #settings button');
    expect(fields.length).toBeGreaterThan(10);
    for (const el of Array.from(fields)) expect(el.disabled).toBe(true);
  });
});
