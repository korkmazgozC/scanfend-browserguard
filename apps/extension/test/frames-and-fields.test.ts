// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { frameHost } from '../src/content/frame-host.js';
import { isOtherControl } from '../src/content/password.js';

describe('frameHost', () => {
  it('uses the own address of the frame when it has one', () => {
    expect(frameHost({ hostname: 'Login.Example.com' }, 'https://other.example')).toBe('login.example.com');
  });
  it('an about:blank or srcdoc frame runs as the page that made it', () => {
    expect(frameHost({ hostname: '' }, 'https://evil.example:8443')).toBe('evil.example');
  });
  it('data:, file: and sandboxed frames have no host', () => {
    for (const origin of ['null', 'file://', 'chrome-extension://abc', '']) expect(frameHost({ hostname: '' }, origin)).toBe('');
  });
});

describe('isOtherControl (identity provider page)', () => {
  const page = () => {
    document.body.replaceChildren();
    const form = document.createElement('form');
    const field = document.createElement('input');
    field.type = 'password';
    field.id = 'pw';
    const mk = (tag: string, text: string, attrs: Record<string, string> = {}) => {
      const el = document.createElement(tag);
      el.textContent = text;
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    const submit = mk('button', 'Sign in');
    const show = mk('button', '', { 'aria-label': 'Show password', type: 'button' });
    const toggle = mk('button', '👁', { 'aria-pressed': 'false', type: 'button' });
    const forgot = mk('a', 'Şifremi unuttum');
    form.append(field, submit, show, toggle, forgot);
    const other = document.createElement('form');
    const search = mk('button', 'Search');
    other.append(search);
    const loose = mk('div', 'Next', { role: 'button' });
    document.body.append(form, other, loose);
    return { field, submit, show, toggle, forgot, search, loose };
  };
  it('a submit button, a loose "Next" button and the field itself are a sign-in', () => {
    const p = page();
    expect(isOtherControl(p.submit, p.field)).toBe(false);
    expect(isOtherControl(p.loose, p.field)).toBe(false);
    expect(isOtherControl(p.field, p.field)).toBe(false);
  });
  it('show-password, forgot-password and buttons of another form are not', () => {
    const p = page();
    for (const el of [p.show, p.toggle, p.forgot, p.search]) expect(isOtherControl(el, p.field)).toBe(true);
  });
});
