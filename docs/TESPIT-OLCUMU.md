# Kimlik avı tespit ölçümü

Eklentinin sayfa kararı (`apps/extension/src/content/page-verdict.ts`: AiTM, benzer giriş sayfası,
Türk markaları) bir sayfa setine karşı ölçülür. Set ve ölçüm testi:
`apps/extension/test/corpus/` ve `apps/extension/test/corpus.test.ts`.

```bash
pnpm vitest run apps/extension/test/corpus.test.ts
```

Test her sahte sayfanın yakalandığını (belgelenmiş istisnalar hariç) ve her normal sayfanın sessiz
kaldığını doğrular; oranları `[corpus]` satırlarında yazar. CI'da her değişiklikte çalışır.

## Set

- `phish/` (20): Microsoft 365 ve Google klonları (TR/EN), resmî logoyu dışarıdan çeken klon,
  OneDrive ve Adobe PDF paylaşım tuzakları, Outlook Web App, sesli mesaj tuzağı, AiTM vekil
  sayfaları, e-Devlet, banka internet şube, SMS kodu, PTT gümrük, HGS, kargo adresi, çekiliş.
- `benign/` (18): sahte sayfalara en çok benzeyen normal sayfalar: kendi giriş formunun yanında
  "Google ile giriş" düğmeleri, reCAPTCHA notu, mağaza rozetleri, alt bilgide iş ortağı yazısı,
  "Sign in with Google" anlatan belge, banka taksit listesi olan ödeme sayfası, haberler.

Her sayfanın ana makinesi `<meta name="sbg-host">` ile verilir. Bilinen bir kaçırma
`<meta name="sbg-known-miss">` ile gerekçesiyle işaretlenir ve orana dahil edilir.

## Sonuç (03.12.2026)

| | Yakalama | Yanlış alarm |
| --- | --- | --- |
| Düzeltmeden önce | 19/20 | 9/18 |
| Düzeltmeden sonra | 19/20 | 0/18 |

Düzeltme: marka adı yalnızca sayfanın kendi metninde (bağlantı, düğme, etiket ve alt bilgi
dışında) güçlü kanıt sayılır; düğmelerde zayıf kanıttır. "Google ile giriş", "Continue with
Microsoft", reCAPTCHA notu ve mağaza rozetleri marka iddiası sayılmaz. Belge paylaşım tuzağı
ifadeleri ("view the document") ek sinyal oldu.

Bilinen kaçırma: markayı yalnızca adı değiştirilmiş bir logo görseliyle gösteren sayfa. Metin ve
işaretlerde marka yoksa görsel eşleştirme gerekir; şu an kapsam dışı.

## Sınırlar

- Set elle yazıldı ve düzeltmeyle birlikte hazırlandı; bu yüzden oranlar gerçek dünyadaki oranı
  değil, bilinen kalıplardaki davranışı gösterir. PRD'deki hedefler (yakalama > %98, yanlış alarm
  < %1) ancak gerçek örneklerle ölçülebilir: pilot cihazlardaki `phishing_warn` olaylarının
  gözden geçirilmesi ve izinli bir kimlik avı örnek setiyle.
- Engel listesi (DNR) bu ölçümde yok; o, listedeki alan adlarına bağlıdır.
- Yeni bir yanlış alarm veya kaçırma bildirildiğinde önce buraya sayfa eklenir, sonra kod düzeltilir.
