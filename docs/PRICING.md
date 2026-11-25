# Fiyatlandırma — Scanfend Browser Guard

Kullanıcı kararı, 2026-11-25. Teknik karşılığı: `docs/adr/0014-planlar-ve-cihaz-siniri.md`.
Fiyatlar ürün kodunda yer almaz; plan ve kullanıcı sınırı operatör komutuyla (`plan:set`) verilir.

## Model

- Eklenti Chrome Web Store ve Edge Add-ons'ta **ücretsiz** yayınlanır (mağazalar ödeme almıyor).
  Ücret, kurum başına abonelikle konsol ve API hizmeti için alınır.
- Yalnızca barındırılan hizmet (SaaS). Müşterinin kendi sunucusunda kurulum şimdilik yok.
- **Sayım birimi: kullanıcı.** Son 30 günde görülen, iptal edilmemiş cihazlardaki farklı e-posta
  adresleri sayılır. Aynı kişinin Chrome ve Edge'i veya iki bilgisayarı tek kullanıcıdır. E-postası
  olmayan her cihaz (tarayıcıda kurumsal hesap yoksa) ayrı sayılır.

## Planlar

| Plan | Liste fiyatı (KDV hariç) | Kapsam |
| --- | --- | --- |
| Deneme | Ücretsiz | 30 gün, 25 kullanıcı, kredi kartı yok |
| Standart | Kullanıcı başına aylık **3 $**, yıllık ödeme | En az 25 kullanıcı (yılda en az 900 $) |
| Standart, aylık ödeme | Kullanıcı başına aylık **3,60 $** (+%20) | En az 25 kullanıcı |
| Kurumsal | 500 kullanıcı üstü, teklifle (yol gösterici: 2–2,5 $) | Kurulum desteği, hizmet seviyesi taahhüdü |

- Tüm korumalar her planda açıktır; planlar yalnızca kullanıcı sayısı ve süreyle ayrılır.
- Sınırın %10 üstüne (en az 2 kullanıcı) kadar yeni kayıt kabul edilir; fazlası bir sonraki
  dönemde faturalanır veya plan büyütülür.
- Süre bitince 14 gün ek süre; sonra konsol salt okunur, cihazlar korumaya devam eder.

## Para birimi ve faturalama

- Liste fiyatı **ABD doları**; fatura **TL** kesilir, fatura günündeki TCMB döviz satış kuruyla.
- Fiyatlara KDV dahil değildir.
- v1'de satış ve tahsilat elle yapılır (teklif, fatura, havale veya ödeme bağlantısı).
  Otomatik abonelik (iyzico/PayTR) ayrı bir ADR gerektirir.

## İndirimler

- **İş ortakları** (güvenlik hizmeti veren firmalar, bayiler): %20–30.
- **Hacim:** 500 kullanıcı üstü teklifle.
- Aynı müşteriye iki indirim birlikte uygulanmaz; iş ortağı indirimi hacim teklifinin yerine geçer.

## Piyasa referansı (2026-11-25)

- Push Security: çalışan başına aylık 5 $ (yıllık ödeme), aylık ödemede 6 $, 500 üstü teklifle.
- Palo Alto Prisma Browser (küçük işletme): kullanıcı başına yılda 99 $ (ayda yaklaşık 8,25 $).

Kaynak: Push Security blogu ve bağımsız bir karşılaştırma sitesi (satıcı beyanı). Fiyatlar ilk
pilot müşterilerle yeniden değerlendirilmelidir.
