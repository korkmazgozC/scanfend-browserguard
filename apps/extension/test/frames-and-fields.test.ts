// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { frameHost } from '../src/content/frame-host.js';
import { deepTarget } from '../src/content/deep-target.js';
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
    const oddSubmit = mk('button', 'Back to my account', { type: 'submit' });
    const oddLoose = mk('div', 'Back', { role: 'button' });
    form.append(field, submit, show, toggle, forgot, oddSubmit, oddLoose);
    const other = document.createElement('form');
    const search = mk('button', 'Search');
    other.append(search);
    const loose = mk('div', 'Next', { role: 'button' });
    document.body.append(form, other, loose);
    return { field, submit, show, toggle, forgot, search, loose, oddSubmit, oddLoose };
  };
  it('a submit button, a loose "Next" button and the field itself are a sign-in', () => {
    const p = page();
    expect(isOtherControl(p.submit, p.field)).toBe(false);
    expect(isOtherControl(p.loose, p.field)).toBe(false);
    expect(isOtherControl(p.field, p.field)).toBe(false);
  });
  it('the submit button of the form is a sign-in whatever its label says; a loose box with that label is not', () => {
    const p = page();
    expect(isOtherControl(p.oddSubmit, p.field)).toBe(false);
    expect(isOtherControl(p.oddLoose, p.field)).toBe(true);
  });
  it('show-password, forgot-password and buttons of another form are not', () => {
    const p = page();
    for (const el of [p.show, p.toggle, p.forgot, p.search]) expect(isOtherControl(el, p.field)).toBe(true);
  });
});

describe('deepTarget', () => {
  const eventOn = (el: Element) => {
    let seen: Event | undefined;
    document.addEventListener('input', (e) => (seen = e), { once: true, capture: true });
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    if (!seen) throw new Error('event not seen');
    return seen;
  };

  it('is the element itself on an ordinary page', () => {
    document.body.replaceChildren();
    const field = document.createElement('input');
    document.body.append(field);
    expect(deepTarget(eventOn(field), () => null)).toBe(field);
  });

  it('follows the focus through nested roots the browser lets the extension open', () => {
    document.body.replaceChildren();
    const outer = document.createElement('div');
    const inner = document.createElement('div');
    const field = document.createElement('input');
    document.body.append(outer);
    const roots = new Map<Element, { activeElement: Element | null }>([
      [outer, { activeElement: inner }],
      [inner, { activeElement: field }],
    ]);
    expect(deepTarget(eventOn(outer), (el) => (roots.get(el) as ShadowRoot | undefined) ?? null)).toBe(field);
  });

  it('stays on the component when nothing inside has the focus, and never loops', () => {
    document.body.replaceChildren();
    const host = document.createElement('div');
    document.body.append(host);
    expect(deepTarget(eventOn(host), () => ({ activeElement: null }) as ShadowRoot)).toBe(host);
    expect(deepTarget(eventOn(host), () => ({ activeElement: host }) as unknown as ShadowRoot)).toBe(host);
    const other = document.createElement('div');
    expect(deepTarget(eventOn(host), (el) => ({ activeElement: el === host ? other : host }) as unknown as ShadowRoot)).toBeInstanceOf(Element);
  });
});
