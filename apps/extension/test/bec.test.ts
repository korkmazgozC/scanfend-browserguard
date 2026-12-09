import { describe, expect, it } from 'vitest';
import {
  BEC_THRESHOLD,
  becReason,
  becScore,
  deletionNeighborhood,
  emailDomains,
  isFreemail,
  isWebmailHost,
  skeleton,
  textSignals,
} from '../src/shared/bec.js';

const near = (a: string, b: string) => {
  const nb = new Set(deletionNeighborhood(b));
  return deletionNeighborhood(a).some((x) => nb.has(x));
};
const none = { change: false, urgent: false, freemail: false, unknown: false, lookalike: false };

describe('BEC text signals', () => {
  it.each([
    'Merhaba, banka hesabımız değişmiştir. Ödemeleri aşağıdaki IBAN’a yapınız.',
    'IBAN bilgimiz güncellenmiştir.',
    'Lütfen yeni IBAN numaramızı kullanın.',
    'Our bank details have changed, please remit to the account below.',
    'Please use our new bank account for this invoice.',
    'Hesap numaramız değişti, ödemeyi yeni hesabımıza yapınız.',
    'Banka bilgilerimiz güncellendi.',
    'Please note that our account details have changed.',
    'Kindly update your records: new IBAN below.',
    // The same announcement without the word "changed".
    'Ödemelerinizi bundan sonra aşağıdaki hesaba yapınız.',
    'Bu tarihten itibaren ödemeler şu IBAN numarasına yapılacaktır.',
    'Eski hesabımızı kullanmayınız.',
    'From now on, please send all payments to the account below.',
    'Payments should going forward be made to this IBAN.',
    'Our previous account is no longer in use.',
  ])('change language: %s', (text) => {
    expect(textSignals(text).change).toBe(true);
  });

  it.each([
    'Fatura ektedir. IBAN: TR..',
    'Toplantı notları ektedir.',
    'Account statement for October.',
    // Everyday accounting language (code review 09.12.2026).
    'Güncel hesap ekstreniz ekte yer almaktadır.',
    'Cari hesap mutabakatı için güncel ekstreniz ektedir.',
    'Banka hesap bilgilerimiz aşağıdadır, güncel kur üzerinden hesaplanmıştır.',
    'Hesap numaramız değişmemiştir.',
    'IBAN bilgimizi değiştirmedik.',
    'Your payment status has been updated.',
    'Your account information was updated successfully.',
    'Please renew account subscription before the end of the month.',
    'Yeni hesap dönemi için fiyat listemiz ektedir.',
    'Ödemenizi aldık, teşekkür ederiz. Bundan sonra faturalar e-posta ile gönderilecektir.',
    'Eski hesap ekstreleriniz arşivde durmaktadır.',
    'From now on invoices are sent by email.',
    'Your previous account statement is attached.',
  ])('no change language: %s', (text) => {
    expect(textSignals(text).change).toBe(false);
  });

  it('urgency in Turkish and English, as whole words', () => {
    expect(textSignals('Ödemenin bugün yapılması gerekiyor').urgent).toBe(true);
    expect(textSignals('ACİL: fatura').urgent).toBe(false); // dotted capital İ does not fold to "acil"
    expect(textSignals('acil ödeme').urgent).toBe(true);
    expect(textSignals('Please pay immediately').urgent).toBe(true);
    expect(textSignals('todays report').urgent).toBe(false);
  });
});

describe('BEC score', () => {
  it('change language or a look-alike sender alone reach the threshold', () => {
    expect(becScore({ ...none, change: true })).toBeGreaterThanOrEqual(BEC_THRESHOLD);
    expect(becScore({ ...none, lookalike: true })).toBeGreaterThanOrEqual(BEC_THRESHOLD);
  });
  it('weak signals need all three together', () => {
    expect(becScore({ ...none, unknown: true, urgent: true })).toBeLessThan(BEC_THRESHOLD);
    expect(becScore({ ...none, unknown: true, urgent: true, freemail: true })).toBeGreaterThanOrEqual(BEC_THRESHOLD);
  });
  it('reason picks the most specific explanation', () => {
    expect(becReason({ ...none, lookalike: true, change: true })).toBe('lookalike');
    expect(becReason({ ...none, change: true })).toBe('change');
    expect(becReason({ ...none, sibling: true, unknown: true })).toBe('sibling');
    expect(becScore({ ...none, sibling: true, unknown: true })).toBeGreaterThanOrEqual(BEC_THRESHOLD);
    expect(becScore({ ...none, unknown: true, urgent: true })).toBeLessThan(BEC_THRESHOLD);
    expect(becReason({ ...none, unknown: true, urgent: true, freemail: true })).toBe('generic');
  });
});

describe('look-alike domains (deletion neighborhoods)', () => {
  it.each([
    ['garantii', 'garanti'], // insertion
    ['garnti', 'garanti'], // deletion
    ['garanto', 'garanti'], // substitution
    ['gaarnti', 'garanti'], // adjacent swap
    ['rnicrosoft', 'microsoft'], // rn → m
    ['paypa1', 'paypal'], // 1 → l
    ['tedarikci-tr', 'tedarikcitr'], // hyphen
    ['tedarikci-tr', 'tedarikci'], // impersonation suffix
    ['secure-akbank', 'akbank'], // impersonation prefix
    ['garanti-odeme', 'garanti'],
  ])('%s looks like %s', (a, b) => {
    expect(near(a, b)).toBe(true);
  });
  it.each([
    ['akbank', 'garanti'],
    ['ornekfirma', 'tedarikci'],
    ['trendyol', 'kontrol'], // affix stripping never shortens below 5 letters
  ])('%s does not look like %s', (a, b) => {
    expect(near(a, b)).toBe(false);
  });
  it('skeleton folds confusables', () => {
    expect(skeleton('Rn1cr0soft')).toBe(skeleton('microsoft'));
  });
});

describe('helpers', () => {
  it('extracts lowercase e-mail domains', () => {
    expect(emailDomains('Ali <ali@Tedarikci.com.tr>, x@y.co')).toEqual(['tedarikci.com.tr', 'y.co']);
    expect(emailDomains('no address here')).toEqual([]);
    expect(emailDomains('Write to a@b.example.com. Thanks; bad@x..com, n@localhost')).toEqual(['b.example.com']);
  });
  it('knows web mail hosts and free mail domains', () => {
    expect(isWebmailHost('mail.google.com')).toBe(true);
    expect(isWebmailHost('mail.yandex.com.tr')).toBe(true);
    expect(isWebmailHost('evil-mail.google.com.example')).toBe(false);
    expect(isFreemail('gmail.com')).toBe(true);
    expect(isFreemail('garanti.com.tr')).toBe(false);
  });
});
