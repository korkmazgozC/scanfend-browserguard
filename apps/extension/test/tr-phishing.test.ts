import { describe, expect, it } from 'vitest';
import en from '../locales/en.json';
import tr from '../locales/tr.json';
import { TR_BRANDS, TR_PHISHING_THRESHOLD, brandInHost, classifyInputs, hostIsBrandWord, isTrustedHost, matchTrBrand, type TrPageSignals } from '../src/shared/tr-brands.js';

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

describe('Turkish brands: hosts and bare pages', () => {
  const brand = (id: string) => {
    const found = TR_BRANDS.find((x) => x.id === id);
    if (!found) throw new Error(`no brand ${id}`);
    return found;
  };

  it('a hosting platform is nobody\'s official host; its own name is not a brand claim', () => {
    expect(isTrustedHost('bucket.s3.amazonaws.com')).toBe(false);
    expect(isTrustedHost('acme.auth.eu-west-1.amazoncognito.com')).toBe(false);
    expect(brandInHost('acme.auth.eu-west-1.amazoncognito.com')).toBeUndefined();
    expect(brandInHost('isbank-giris.auth.eu-west-1.amazoncognito.com')?.id).toBe('isbank');
    expect(brandOf(page({ host: 'acme.auth.eu-west-1.amazoncognito.com', title: 'Signin', text: 'Sign in with your email and password', sensitive: 'otp' }))).toBeUndefined();
    expect(
      brandOf(page({ host: 'isbank-giris.s3.amazonaws.com', title: 'İş Bankası İnternet Şubesi', text: 'Müşteri numarası Şifre SMS onay kodu', sensitive: 'otp' })),
    ).toBe('isbank');
  });

  it('a host that spells a brand as its own word needs no second sign on the page', () => {
    expect(hostIsBrandWord('isbank-onay.example', brand('isbank'))).toBe(true);
    expect(hostIsBrandWord('garanti-merkezi.example', brand('garanti'))).toBe(false);
    expect(hostIsBrandWord('uzatilmisgaranti.example', brand('garanti'))).toBe(false);
    expect(brandOf(page({ host: 'isbank-onay.example', title: 'Onay', text: 'Kart numaranız', sensitive: 'card' }))).toBe('isbank');
    expect(brandOf(page({ host: 'garanti-merkezi.example', title: 'Ödeme', text: 'Kart numaranız', sensitive: 'card' }))).toBeUndefined();
    expect(brandOf(page({ host: 'uzatilmisgaranti.example', title: 'Ödeme', text: 'Kart numaranız', sensitive: 'card' }))).toBeUndefined();
  });

  it('a title made of the brand and log-in greetings is the page of the brand; a thread about the brand is not', () => {
    const copy = page({ host: 'musteri-giris.online', title: 'Garanti BBVA Sayın Müşterimiz Hoşgeldiniz', text: 'Garanti BBVA Müşteri numarası Parola Giriş', logos: 'garanti-logo.png', sensitive: 'password' });
    expect(brandOf(copy)).toBe('garanti');
    const thread = page({ ...copy, title: 'Garanti BBVA kart aidatı şikayeti', text: `Garanti BBVA kart aidatı. ${'Forum yorumu, başka bir yorum. '.repeat(40)} Giriş yap`, logos: '' });
    expect(brandOf(thread)).toBeUndefined();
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

describe('Turkish brands: the logo as the only claim', () => {
  const bare = { host: 'musteri-islem.online', title: 'Giriş', logos: 'img/l.png' };

  it('a bank or public service logo with the wording of these scams warns', () => {
    expect(brandOf(page({ ...bare, text: 'Müşteri numarası Parola Giriş', sensitive: 'password', logoBrand: 'garanti' }))).toBe('garanti');
    expect(brandOf(page({ ...bare, text: 'SMS şifrenizi girin', sensitive: 'otp', logoBrand: 'akbank' }))).toBe('akbank');
    expect(brandOf(page({ ...bare, text: 'Trafik cezası ödeme', sensitive: 'card', logoBrand: 'edevlet' }))).toBe('edevlet');
  });

  it('the logo without that wording does not warn', () => {
    expect(brandOf(page({ ...bare, text: 'Kullanıcı adı Parola', sensitive: 'password', logoBrand: 'garanti' }))).toBeUndefined();
    expect(brandOf(page({ ...bare, title: 'Ödeme', text: 'Garanti BBVA kartınıza 6 taksit', sensitive: 'card', logoBrand: 'garanti' }))).toBeUndefined();
  });

  it('a shop that shows its cargo firm or marketplace logo next to the card form does not warn', () => {
    expect(brandOf(page({ ...bare, title: 'Ödeme', text: 'Kargonuz Yurtiçi Kargo ile gönderilir', sensitive: 'card', logoBrand: 'yurtici' }))).toBeUndefined();
    expect(brandOf(page({ ...bare, title: 'Ödeme', text: 'İade talebi için Hepsiburada', sensitive: 'card', logoBrand: 'hepsiburada' }))).toBeUndefined();
  });

  it('the logo supports a brand named in the title or host', () => {
    const named = page({ host: 'kargo-takip.online', title: 'Yurtiçi Kargo', text: 'Takip', sensitive: 'card' });
    expect(brandOf(named)).toBeUndefined();
    expect(brandOf({ ...named, logoBrand: 'yurtici' })).toBe('yurtici');
  });

  it('nothing changes on an official host or for an unknown id', () => {
    expect(brandOf(page({ ...bare, host: 'sube.garantibbva.com.tr', text: 'Müşteri numarası', sensitive: 'password', logoBrand: 'garanti' }))).toBeUndefined();
    expect(brandOf(page({ ...bare, text: 'Müşteri numarası', sensitive: 'password', logoBrand: 'nobody' }))).toBeUndefined();
  });
});
