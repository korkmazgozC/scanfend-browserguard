// Test data: only generated vectors from docs/DETECTORS.md or values generated in-test.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isValidCard, isValidIban, isValidTckn, isValidVkn, mask, scan } from '../src/index.js';

const count = (text: string) => scan(text).counts;

/** Appends a Luhn check digit to a digit string (test-data generator). */
function withLuhn(body: string): string {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    let x = Number(body[body.length - 1 - i]);
    if (i % 2 === 0) {
      x *= 2;
      if (x > 9) x -= 9;
    }
    sum += x;
  }
  return `${body}${(10 - (sum % 10)) % 10}`;
}

describe('TCKN', () => {
  it.each(['20433218148', '70013389034', '93863794032'])('detects valid %s', (v) => {
    expect(count(`Müşteri TC: ${v} kayıtlı`)).toEqual({ tckn: 1 });
  });
  it.each(['20433218149', '05321234567', '12345678901', '00000000000'])('rejects %s', (v) => {
    expect(count(v).tckn).toBeUndefined();
  });
  it('rejects when adjacent to other digits', () => {
    expect(count('120433218148').tckn).toBeUndefined();
    expect(count('204332181481').tckn).toBeUndefined();
  });
  it('validates d10 failure separately from d11', () => {
    expect(isValidTckn('20433218158')).toBe(false); // d10 changed
    expect(isValidTckn('2043321814')).toBe(false); // wrong length
  });
});

describe('VKN', () => {
  it.each(['2654235111', '6155940784', '1618495937'])('detects %s only with context', (v) => {
    expect(count(`Vergi No: ${v}`)).toEqual({ vkn: 1 });
    expect(count(v).vkn).toBeUndefined();
  });
  it.each(['VKN', 'vergi kimlik', 'V.D.', 'VERGİ DAİRESİ', 'VERGI NO', 'Tax ID'])('accepts context "%s"', (ctx) => {
    expect(count(`${ctx} 2654235111`).vkn).toBe(1);
  });
  it('accepts trailing context', () => {
    expect(count('2654235111 numaralı vkn')).toEqual({ vkn: 1 });
  });
  it('ignores context further than 40 characters', () => {
    expect(count(`vkn ${'x'.repeat(45)} 2654235111`).vkn).toBeUndefined();
  });
  it('rejects bad check digit even with context', () => {
    expect(count('VKN: 2654235112').vkn).toBeUndefined();
    expect(isValidVkn('265423511')).toBe(false);
  });
  it('handles the t!==0 && p===0 → 9 rule', () => {
    // digit 0 at i=0: t=(0+9)%10=9, p=(9*512)%9=0 → p=9
    expect(isValidVkn('0000000000')).toBe(false);
  });
});

describe('IBAN', () => {
  it.each(['TR820082101034131647525534', 'TR920081801928327648350305', 'TR550051004139537672423884'])(
    'detects %s',
    (v) => {
      expect(count(`IBAN: ${v}`)).toEqual({ iban: 1 });
    },
  );
  it('detects spaced and lowercase IBAN', () => {
    expect(count('hesap TR82 0082 1010 3413 1647 5255 34 lütfen')).toEqual({ iban: 1 });
    expect(count('tr820082101034131647525534')).toEqual({ iban: 1 });
  });
  it('rejects bad check digit and non-zero reserve digit', () => {
    expect(count('TR820082101034131647525535').iban).toBeUndefined();
    expect(isValidIban('TR820082101134131647525534')).toBe(false);
    expect(isValidIban('TR82008210103413164752553')).toBe(false);
  });
  it('rejects when glued to letters', () => {
    expect(count('XTR820082101034131647525534').iban).toBeUndefined();
  });
});

describe('Card', () => {
  it.each(['4969653287101221', '9792514627048286', '4969 6532 8710 1221', '4969-6532-8710-1221'])('detects %s', (v) => {
    expect(count(`kart ${v}`)).toEqual({ card: 1 });
  });
  it('rejects Luhn-valid numbers outside known prefixes', () => {
    expect(count('5691669784801842').card).toBeUndefined();
  });
  it('rejects bad Luhn', () => {
    expect(count('4969653287101222').card).toBeUndefined();
  });
  it('rejects odd grouping', () => {
    expect(count('49696 5328 7101 221').card).toBeUndefined();
  });
  it('validates prefix/length table (generated Luhn-valid numbers)', () => {
    const amex = withLuhn('37' + '1'.repeat(12));
    expect(isValidCard(amex)).toBe(true);
    expect(isValidCard(`${amex.slice(0, 4)} ${amex.slice(4, 10)} ${amex.slice(10)}`)).toBe(true); // 4-6-5
    expect(isValidCard(withLuhn('34' + '2'.repeat(13)))).toBe(false); // Amex must be 15
    expect(isValidCard(withLuhn('4' + '3'.repeat(17)))).toBe(true); // Visa 19
    expect(isValidCard(withLuhn('4' + '3'.repeat(13)))).toBe(false); // Visa 15 not allowed
    expect(isValidCard(withLuhn('53' + '4'.repeat(13)))).toBe(true); // MC 51-55
    expect(isValidCard(withLuhn('2221' + '5'.repeat(11)))).toBe(true); // MC 2-series lower bound
    expect(isValidCard(withLuhn('2720' + '5'.repeat(11)))).toBe(true); // MC 2-series upper bound
    expect(isValidCard(withLuhn('2721' + '5'.repeat(11)))).toBe(false); // above 2-series
    expect(isValidCard(withLuhn('53' + '4'.repeat(16)))).toBe(false); // MC must be 16
    expect(isValidCard(withLuhn('6' + '7'.repeat(17)))).toBe(true); // Discover/UnionPay 19
    expect(isValidCard(withLuhn('6' + '7'.repeat(13)))).toBe(false); // 6-prefix 15 not allowed
    expect(isValidCard(withLuhn('9792' + '1'.repeat(14)))).toBe(false); // Troy must be 16
    expect(isValidCard(withLuhn('1' + '1'.repeat(14)))).toBe(false); // unknown prefix
    expect(isValidCard(withLuhn('4' + '1'.repeat(12)))).toBe(false); // length 14
  });
  it('picks the card out of a longer digit sequence separated by space', () => {
    expect(count('4969653287101221 1234').card).toBe(1);
    expect(count('4969-6532-8710-1221-12').card).toBe(1);
    expect(count('ref 1234 4969 6532 8710 1221').card).toBe(1);
  });
  it('rejects non-digit input', () => {
    expect(isValidCard('abcd efgh ijkl mnop')).toBe(false);
  });
});

describe('bulk email / phone', () => {
  const emails = (n: number) => Array.from({ length: n }, (_, i) => `kisi${i}@ornek.com.tr`).join(', ');
  it('counts email_bulk once when ≥5 distinct addresses', () => {
    expect(count(emails(5))).toEqual({ email_bulk: 1 });
    expect(count(emails(4))).toEqual({});
  });
  it('dedupes case-insensitively', () => {
    expect(count('A@x.com a@x.com a@X.com b@x.com c@x.com d@x.com')).toEqual({});
  });
  it('ignores addresses with a too-short TLD', () => {
    expect(count('a@x.c b@x.c c@x.c d@x.c e@x.c')).toEqual({});
  });
  const phones = ['0532 123 45 67', '+90 533 222 33 44', '5341112233', '905351112233', '0536 111 22 33'];
  it('counts phone_bulk once when ≥5 distinct mobiles', () => {
    expect(count(phones.join('; '))).toEqual({ phone_bulk: 1 });
    expect(count(phones.slice(0, 4).join('; '))).toEqual({});
  });
  it('dedupes phones by national number', () => {
    expect(count(['05321234567', '+905321234567', '5321234567', '0533 111 22 33', '0534 111 22 33'].join(' '))).toEqual({});
  });
});

describe('scan options', () => {
  it('truncates input beyond maxChars', () => {
    const r = scan(`${'a'.repeat(20)} 20433218148`, { maxChars: 10 });
    expect(r.truncated).toBe(true);
    expect(r.counts).toEqual({});
    expect(scan('x').truncated).toBe(false);
  });
  it('never returns matched values, only positions', () => {
    const r = scan('TC 20433218148');
    expect(r.matches).toEqual([{ type: 'tckn', start: 3, end: 14 }]);
    expect(JSON.stringify(r)).not.toContain('20433218148');
  });
});

describe('mask', () => {
  it('replaces matches with * and keeps length', () => {
    const t = 'TC 20433218148 ve IBAN TR82 0082 1010 3413 1647 5255 34.';
    const m = mask(t, scan(t).matches);
    expect(m).toHaveLength(t.length);
    expect(m).toBe(`TC ${'*'.repeat(11)} ve IBAN ${'*'.repeat(32)}.`);
    expect(scan(m).matches).toEqual([]);
  });
  it('returns the text unchanged when there are no matches', () => {
    expect(mask('merhaba', [])).toBe('merhaba');
  });
});

// ---------- property-based ----------
const digits = (n: number) => fc.array(fc.integer({ min: 0, max: 9 }), { minLength: n, maxLength: n });

function makeTckn(d: number[]): string {
  const a = [(Number(d[0]) % 9) + 1, ...d.slice(1, 9)].map(Number);
  const at = (i: number) => Number(a[i]);
  const odd = at(0) + at(2) + at(4) + at(6) + at(8);
  const even = at(1) + at(3) + at(5) + at(7);
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = (odd + even + d10) % 10;
  return [...a, d10, d11].join('');
}
function mod97(s: string): number {
  let r = 0;
  for (const ch of s) r = (r * 10 + Number(ch)) % 97;
  return r;
}
function makeIban(d: number[]): string {
  const bban = `${d.slice(0, 5).join('')}0${d.slice(5, 21).join('')}`;
  const check = 98 - mod97(`${bban}2927` + '00');
  return `TR${String(check).padStart(2, '0')}${bban}`;
}
const makeVisa = (d: number[]): string => withLuhn(`4${d.slice(0, 14).join('')}`);
const noise = fc.string({ maxLength: 50 }).map((s) => s.replace(/[0-9a-zA-Z@+]/g, ' '));
const flip = (v: string, idx: number, delta: number) =>
  v.slice(0, idx) + String((Number(v[idx]) + delta) % 10) + v.slice(idx + 1);

describe('properties', () => {
  it('generated valid TCKN embedded in noise is found; changing d10/d11 is not', () => {
    fc.assert(
      fc.property(digits(9), noise, noise, fc.integer({ min: 1, max: 9 }), fc.constantFrom(9, 10), (d, a, b, delta, idx) => {
        const v = makeTckn(d);
        expect(scan(`${a} ${v} ${b}`).counts.tckn).toBe(1);
        expect(isValidTckn(flip(v, idx, delta))).toBe(false);
      }),
    );
  });
  it('generated valid IBAN is found; any single digit change is not', () => {
    fc.assert(
      fc.property(digits(21), noise, fc.integer({ min: 2, max: 25 }), fc.integer({ min: 1, max: 9 }), (d, a, idx, delta) => {
        const v = makeIban(d);
        expect(scan(`${a} ${v} ${a}`).counts.iban).toBe(1);
        expect(isValidIban(flip(v, idx, delta))).toBe(false);
      }),
    );
  });
  it('generated valid card is found; any single digit change is not', () => {
    fc.assert(
      fc.property(digits(14), noise, fc.integer({ min: 1, max: 15 }), fc.integer({ min: 1, max: 9 }), (d, a, idx, delta) => {
        const v = makeVisa(d);
        expect(scan(`${a} ${v} ${a}`).counts.card).toBe(1);
        expect(isValidCard(flip(v, idx, delta))).toBe(false);
      }),
    );
  });
  it('mask() removes every detection and preserves length', () => {
    fc.assert(
      fc.property(digits(9), digits(21), digits(14), noise, (t, i, c, n) => {
        const text = `${n}${makeTckn(t)} ${makeIban(i)} ${n} ${makeVisa(c)}`;
        const masked = mask(text, scan(text).matches);
        expect(masked).toHaveLength(text.length);
        expect(scan(masked).matches).toEqual([]);
      }),
    );
  });
});

describe('performance / ReDoS', () => {
  const inputs: [string, string][] = [
    ['digits', '1'.repeat(200_000)],
    ['spaced digits', '1 '.repeat(100_000)],
    ['email local parts', 'a'.repeat(200_000)],
    ['dots', 'a.'.repeat(100_000)],
    ['at signs', 'a@'.repeat(100_000)],
    ['TR prefixes', 'TR1'.repeat(66_000)],
    ['dashes', '4-'.repeat(100_000)],
  ];
  it.each(inputs)('200 KB of %s scans in < 50 ms', (_name, input) => {
    scan(input); // warm-up
    const t0 = performance.now();
    scan(input);
    expect(performance.now() - t0).toBeLessThan(50);
  });
  it('random 200 KB input scans in < 50 ms', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 100, unit: fc.constantFrom('1', ' ', '-', 'a', '@', '.', 'T', 'R', '5') }), (unit) => {
        const input = unit.repeat(Math.ceil(200_000 / unit.length)).slice(0, 200_000);
        // Best of three: a shared CI runner can pause any single run; a slow pattern is slow every time.
        let best = Infinity;
        for (let i = 0; i < 3 && best >= 50; i++) {
          const t0 = performance.now();
          scan(input);
          best = Math.min(best, performance.now() - t0);
        }
        expect(best).toBeLessThan(50);
      }),
      { numRuns: 30 },
    );
  });
  it('10 KB realistic text scans in < 5 ms', () => {
    const text = 'Sayın müşteri, TC 20433218148 ve kart 4969 6532 8710 1221 için '.repeat(160).slice(0, 10_000);
    scan(text);
    const t0 = performance.now();
    scan(text);
    expect(performance.now() - t0).toBeLessThan(5);
  });
});

describe('code review 09.12.2026: values that are not what they look like', () => {
  it('digit groups inside a spaced IBAN are not also a card', () => {
    // DETECTORS.md: this IBAN's middle groups pass the card prefix and Luhn checks.
    expect(scan('IBAN: TR67 0007 6084 2684 6563 2122 33').counts).toEqual({ iban: 1 });
    expect(scan('TR67 0007 6084 2684 6563 2122 33 ve kart 4969653287101221').counts).toEqual({ iban: 1, card: 1 });
  });
  it('image file names with a scale suffix are not e-mail addresses', () => {
    expect(scan('bg@2x.png logo@2x.png icon@2x.png hero@3x.png tile@2x.jpg banner@site.svg').counts.email_bulk).toBeUndefined();
    expect(scan('a@x.com b@x.com c@x.com d@x.com e@x.com logo@2x.png').counts.email_bulk).toBe(1);
  });
});
