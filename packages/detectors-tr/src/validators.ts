// Check-digit validators. Inputs are candidate strings; nothing here logs or stores values.

/** Numeric value of the digit at index i (caller guarantees a digit). */
const dig = (s: string, i: number): number => s.charCodeAt(i) - 48;

export function isValidTckn(value: string): boolean {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  const odd = dig(value, 0) + dig(value, 2) + dig(value, 4) + dig(value, 6) + dig(value, 8);
  const even = dig(value, 1) + dig(value, 3) + dig(value, 5) + dig(value, 7);
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  if (d10 !== dig(value, 9)) return false;
  return (odd + even + d10) % 10 === dig(value, 10);
}

export function isValidVkn(value: string): boolean {
  if (!/^\d{10}$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const t = (dig(value, i) + (9 - i)) % 10;
    let p = (t * 2 ** (9 - i)) % 9;
    if (t !== 0 && p === 0) p = 9;
    sum += p;
  }
  return (10 - (sum % 10)) % 10 === dig(value, 9);
}

/** Expects an already compacted, upper-cased candidate. */
export function isValidIban(value: string): boolean {
  if (!/^TR\d{24}$/.test(value) || value[9] !== '0') return false;
  // Move the first 4 chars to the end; T=29, R=27. Chunked mod 97, no BigInt.
  const rearranged = `${value.slice(4)}2927${value.slice(2, 4)}`;
  let rem = 0;
  for (let i = 0; i < rearranged.length; i += 7) {
    rem = Number(`${rem}${rearranged.slice(i, i + 7)}`) % 97;
  }
  return rem === 1;
}

function luhn(n: string): boolean {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let x = dig(n, n.length - 1 - i);
    if (i % 2 === 1) {
      x *= 2;
      if (x > 9) x -= 9;
    }
    sum += x;
  }
  return sum % 10 === 0;
}

function allowedLengths(n: string): readonly number[] {
  const p2 = Number(n.slice(0, 2));
  const p4 = Number(n.slice(0, 4));
  if (p2 === 34 || p2 === 37) return [15]; // Amex
  if (p4 === 9792) return [16]; // Troy
  if (n.startsWith('4')) return [16, 19]; // Visa
  if ((p2 >= 51 && p2 <= 55) || (p4 >= 2221 && p4 <= 2720)) return [16]; // Mastercard
  if (n.startsWith('6')) return [16, 19]; // Discover / UnionPay
  return [];
}

// Plain digits, 4-digit groups (last group 1-4), or Amex 4-6-5.
const RE_GROUPING = /^(?:\d+|(?:\d{4}[ -])+\d{1,4}|\d{4}[ -]\d{6}[ -]\d{5})$/;

/** Accepts digits optionally grouped with single spaces or dashes. */
export function isValidCard(raw: string): boolean {
  if (!RE_GROUPING.test(raw)) return false;
  const n = raw.replace(/[ -]/g, '');
  if (!allowedLengths(n).includes(n.length)) return false;
  return luhn(n);
}
