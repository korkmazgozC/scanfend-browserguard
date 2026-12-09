// Sender memory (ADR-0009): which domains count as look-alikes of a remembered one.
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeChrome, type FakeChrome } from './fake-chrome.js';
import { checkSenderDomain, learnSenderDomains } from '../src/background/bec.js';

const fake: FakeChrome = installFakeChrome();

beforeEach(() => {
  delete fake.store.becKnown;
  delete fake.store.becKey;
});

describe('sender memory', () => {
  it('a one-letter change of a remembered name is a look-alike and is never learned', async () => {
    await learnSenderDomains(['tedarikci.com.tr']);
    expect(await checkSenderDomain('tedarikci.com.tr')).toEqual({ known: true, lookalike: false });
    expect(await checkSenderDomain('tedarikcl.com.tr')).toEqual({ known: false, lookalike: true });
    await learnSenderDomains(['tedarikcl.com.tr']);
    expect(await checkSenderDomain('tedarikcl.com.tr')).toEqual({ known: false, lookalike: true });
  });

  it('the same name under another suffix is new, not a look-alike, marked as a sibling, and is learned', async () => {
    await learnSenderDomains(['firma.com.tr']);
    expect(await checkSenderDomain('firma.com')).toEqual({ known: false, lookalike: false, sibling: true });
    expect(await checkSenderDomain('firma.de')).toEqual({ known: false, lookalike: false, sibling: true });
    expect(await checkSenderDomain('baskafirma.com')).toEqual({ known: false, lookalike: false });
    await learnSenderDomains(['firma.com']);
    expect(await checkSenderDomain('firma.com')).toEqual({ known: true, lookalike: false });
  });

  it('free mail providers are never look-alikes of each other', async () => {
    await learnSenderDomains(['hotmail.com', 'gmail.com']);
    expect(await checkSenderDomain('gmx.com')).toEqual({ known: false, lookalike: false });
    expect((await checkSenderDomain('hotmai1.com')).lookalike).toBe(true); // not a provider: still a forgery
  });

  it('many first checks at once share one key, and no learned domain is lost', async () => {
    await Promise.all(['a-firma.com', 'b-sirket.com', 'c-kurum.org', 'd-ortak.net'].map((d) => learnSenderDomains([d])));
    for (const d of ['a-firma.com', 'b-sirket.com', 'c-kurum.org', 'd-ortak.net']) expect((await checkSenderDomain(d)).known).toBe(true);
  });
});
