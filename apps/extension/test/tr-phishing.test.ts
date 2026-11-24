import { describe, expect, it } from 'vitest';
import en from '../locales/en.json';
import tr from '../locales/tr.json';
import { TR_BRANDS, TR_PHISHING_THRESHOLD, brandInHost, classifyInputs, isTrustedHost, matchTrBrand, type TrPageSignals } from '../src/shared/tr-brands.js';

const page = (over: Partial<TrPageSignals>): TrPageSignals => ({
  host: 'example.com',
  title: '',
  text: '',
  logos: '',
  sensitive: 'none',
  ...over,
});
const brandOf = (s: TrPageSignals) => matchTrBrand(s)?.brand.id;

describe('Turkish brand catalog', () => {
  it('every brand has a name, official domains and patterns', () => {
    expect(TR_BRANDS.length).toBeGreaterThanOrEqual(30);
    for (const b of TR_BRANDS) {
      expect(b.name.length).toBeGreaterThan(1);
      expect(b.domains.length).toBeGreaterThan(0);
      for (const d of b.domains) expect(d).toMatch(/^[a-z0-9.-]+\.[a-z]{2,}$/);
    }
    expect(new Set(TR_BRANDS.map((b) => b.id)).size).toBe(TR_BRANDS.length);
  });

  it('covers public services, banks, cargo and e-commerce', () => {
    const cats = new Set(TR_BRANDS.map((b) => b.category));
    expect([...cats].sort()).toEqual(['bank', 'cargo', 'ecommerce', 'gov']);
  });

  it('every category has its own warning title in TR and EN (a cargo scam is not a sign-in page)', () => {
    for (const cat of new Set(TR_BRANDS.map((b) => b.category))) {
      for (const lang of [tr, en] as Record<string, { message: string } | undefined>[]) {
        expect(lang[`phish_tr_title_${cat}`]?.message, cat).toBeTruthy();
      }
    }
    expect(tr.phish_tr_title_cargo.message).not.toContain('giriş');
  });

  it('official, government and payment gateway hosts are trusted', () => {
    expect(isTrustedHost('www.turkiye.gov.tr')).toBe(true);
    expect(isTrustedHost('ivd.gib.gov.tr')).toBe(true);
    expect(isTrustedHost('sube.garantibbva.com.tr')).toBe(true);
    expect(isTrustedHost('www.trendyol.com')).toBe(true);
    expect(isTrustedHost('goguvenliodeme.bkm.com.tr')).toBe(true);
    expect(isTrustedHost('garantibbva.com.tr.evil.xyz')).toBe(false);
    expect(isTrustedHost('turkiye-gov-tr.com')).toBe(false);
  });

  it('finds a brand name inside a host', () => {
    expect(brandInHost('edevlet-giris.com')?.id).toBe('edevlet');
    expect(brandInHost('ptt-kargo-teslimat.xyz')?.id).toBe('ptt');
    expect(brandInHost('www.ziraat-onay.net')?.id).toBe('ziraat');
    expect(brandInHost('aras-kargo-ucret.info')?.id).toBe('aras');
    expect(brandInHost('arastirma.com')).toBeUndefined(); // short tokens need a whole label part
    expect(brandInHost('tingle.com')).toBeUndefined();
  });
});

describe('Turkish brand impersonation score', () => {
  it('fake e-Devlet login asking for TCKN and password', () => {
    const s = page({
      host: 'edevlet-dogrulama.com',
      title: 'e-Devlet Kapısı Kimlik Doğrulama Sistemi',
      text: 'T.C. Kimlik Numarası e-Devlet Şifresi Giriş Yap',
      logos: 'edevlet-logo.png',
      sensitive: 'identity',
    });
    expect(brandOf(s)).toBe('edevlet');
  });

  it('fake bank internet branch on a neutral host', () => {
    expect(
      brandOf(page({ host: 'musteri-giris.online', title: 'Garanti BBVA İnternet Şubesi', text: 'Müşteri numarası veya T.C. kimlik numaranız', sensitive: 'password' })),
    ).toBe('garanti');
  });

  it('fake cargo fee page: brand in host, card form, lure', () => {
    expect(
      brandOf(page({ host: 'yurtici-teslimat.top', title: 'Gönderi Takip', text: 'Kargonuz teslim edilemedi. Gümrük ücreti 24,90 TL', sensitive: 'card' })),
    ).toBe('yurtici');
  });

  it('fake e-commerce prize page', () => {
    expect(brandOf(page({ host: 'cekilis-kazan.shop', title: 'Trendyol Çekiliş', text: 'Tebrikler, kazandınız! Hediye için kart bilgileriniz', sensitive: 'card' }))).toBe(
      'trendyol',
    );
  });

  it('no sensitive field means no warning', () => {
    expect(brandOf(page({ host: 'edevlet-giris.com', title: 'e-Devlet Kapısı', text: 'e-Devlet şifresi', sensitive: 'none' }))).toBeUndefined();
  });

  it('the official site never warns', () => {
    expect(brandOf(page({ host: 'giris.turkiye.gov.tr', title: 'e-Devlet Kapısı', text: 'e-Devlet şifresi', sensitive: 'identity' }))).toBeUndefined();
    expect(brandOf(page({ host: 'sube.garantibbva.com.tr', title: 'Garanti BBVA İnternet Şubesi', sensitive: 'password' }))).toBeUndefined();
  });

  it('a news page about a bank with a site login does not warn', () => {
    expect(
      brandOf(page({ host: 'haberler.example', title: 'Garanti BBVA faiz oranlarını açıkladı', text: 'Garanti BBVA genel müdürü açıkladı. Giriş yap', sensitive: 'password' })),
    ).toBeUndefined();
  });

  it('a shop checkout that mentions a cargo firm does not warn', () => {
    expect(
      brandOf(page({ host: 'ornekmagaza.com', title: 'Ödeme - Örnek Mağaza', text: 'Siparişiniz Yurtiçi Kargo ile teslim edilir', logos: 'yurtici-logo.svg', sensitive: 'card' })),
    ).toBeUndefined();
  });

  it('score is monotonic with the threshold', () => {
    const r = matchTrBrand(page({ host: 'edevlet-giris.com', title: 'e-Devlet Kapısı', text: 'e-Devlet şifresi', sensitive: 'identity' }));
    expect(r?.score).toBeGreaterThanOrEqual(TR_PHISHING_THRESHOLD);
  });
});

describe('sensitive input classification', () => {
  it('ranks card over identity over one-time code over password', () => {
    expect(classifyInputs([])).toBe('none');
    expect(classifyInputs(['text q search'])).toBe('none');
    expect(classifyInputs(['password pass'])).toBe('password');
    expect(classifyInputs(['password pass', 'text sms Doğrulama Kodu'])).toBe('otp');
    expect(classifyInputs(['text tckn T.C. KİMLİK NO', 'password'])).toBe('identity');
    expect(classifyInputs(['text sms', 'text tckn'])).toBe('identity');
    expect(classifyInputs(['text cc-number Kart Numarası', 'text tckn'])).toBe('card');
    expect(classifyInputs(['text e-Devlet Şifresi'])).toBe('password');
  });
});
