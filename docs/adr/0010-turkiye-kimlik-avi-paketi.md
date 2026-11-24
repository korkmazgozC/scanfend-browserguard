# ADR-0010: Türkiye kimlik avı paketi (marka taklidi)

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-25)
- Tarih: 2026-11-25

## Bağlam

MVP'deki benzerlik denetimi yalnızca Microsoft ve Google giriş sayfalarını tanır. Türkiye'de en sık
görülen kimlik avı ise e-Devlet / GİB / SGK, banka internet şubeleri, "gümrük ücreti" isteyen kargo
sayfaları ve "çekiliş kazandınız" diyen e-ticaret taklitleridir. Bunlar T.C. kimlik numarası, kart
bilgisi ve SMS kodu ister.

## Karar

1. Kapsam (kullanıcı kararı): kamu (e-Devlet, GİB, SGK, HGS, MHRS, e-Nabız), bankalar ve ödeme
   (14 marka), kargo (PTT, Yurtiçi, Aras, MNG, Sürat, HepsiJET), e-ticaret (Trendyol, Hepsiburada,
   n11, Amazon, Getir, Yemeksepeti). Katalog `apps/extension/src/shared/tr-brands.ts`.
2. Davranış (kullanıcı kararı): **uyarı kartı**, markanın adıyla; hiçbir şey engellenmez. Olay
   mevcut `phishing_warn` (`channel: 'page'`); yeni olay türü veya alanı yok, marka olayda yok.
3. Güncelleme (kullanıcı kararı): resmi alan adı listesi **eklentiyle** gelir; yeni ağ çağrısı,
   izin veya politika alanı yok. Politikanın `password.allowDomains` listesi istisna olarak
   çalışmaya devam eder; `phishing.enabled` kapalıysa bu denetim de kapalıdır.
4. Tespit, yanlış alarmı düşük tutacak biçimde:
   - Sayfada hassas alan (şifre, T.C. kimlik, kart, SMS kodu) yoksa sayfa metni okunmaz.
   - Marka sayfa **başlığında** veya **alan adında** geçmiyorsa puanlanmaz (yalnızca metinde
     anılması — haber, mağaza ödeme sayfası — yetmez).
   - Puan: alan 2 (şifre) / 3 (kimlik, kart, SMS); marka alan adında 3, başlıkta 2, metinde 1,
     logo/favicon 1; kategoriye özgü tuzak ifadesi 2. Eşik 6.
   - Katalogdaki resmi alan adları ve alt alanları, her `*.gov.tr` ve ödeme altyapıları (BKM,
     iyzico, PayTR, Param, Sipay) güvenilir sayılır.
   - Kısa marka adları (`ptt`, `teb`, `aras`, `n11`) alan adında yalnızca tam parça olarak eşleşir.

## Sonuçlar

- Marka adı başlıkta veya alan adında olmayan taklitler (ör. yalnızca logo görseli) kaçabilir;
  bilinçli olarak kesinlik tercih edildi.
- Resmi alan adları değişirse yeni eklenti sürümü gerekir.
