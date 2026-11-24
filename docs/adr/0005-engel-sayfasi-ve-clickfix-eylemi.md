# ADR-0005: Engelleme sayfasına yönlendirme ve ClickFix `warn` eylemi

- Durum: Önerildi. Karar 2 (ClickFix `warn`) ADR-0008 ile genişletildi; son "bilinen sınır" maddesi S4-07 ile kapandı (`match_origin_as_fallback`).
- Tarih: 2026-11-24

## Bağlam

1. `declarativeNetRequest` ile bir eklenti sayfasına `redirect` yapmak, o sayfanın
   `web_accessible_resources` içinde olmasını gerektirir. SECURITY.md §2 bu listenin boş
   kalmasını istiyor (parmak izi riski).
2. ClickFix kancası sayfanın MAIN dünyasında çalışır ve `chrome.*` API'lerine erişemez.
   Politikadaki `clickfix.action` değerini MAIN dünyaya taşımanın her yolu (DOM olayı,
   öznitelik) sayfa tarafından taklit edilebilir; bu da sayfanın korumayı `warn`'a düşürmesine
   izin verirdi.

## Karar

1. Engel listesi DNR `block` kuralıyla uygulanır (sayfa içeriği hiç yüklenmez). Service worker
   `tabs.onUpdated` ile engellenen ana çerçeve gezintisini görür ve sekmeyi
   `chrome.tabs.update` ile kendi `pages/blocked.html` sayfamıza taşır. Yeni izin gerekmez
   (`<all_urls>` host izni URL'yi görmeye yeter), `web_accessible_resources` boş kalır.
2. MAIN dünyadaki kanca komut desenli pano yazımını **her zaman** reddeder. `clickfix.action`
   yalnızca izole dünyadaki uyarı metnini/olayı etkiler; `warn` modu yazımı serbest bırakmaz.

## Sonuçlar

- (+) İzin ve manifest değişmeden, sayfanın taklit edemeyeceği şekilde koruma.
- (−) Engelleme sayfası, kısa bir an tarayıcının "engellendi" hata sayfasından sonra görünür.
- (−) `clickfix.action = warn` beklenen "uyar ama izin ver" davranışını vermez; meşru
  "PowerShell komutunu kopyala" butonları olan iç dokümantasyon sitelerinde kullanıcı komutu
  elle seçip kopyalamalıdır. Ürün kararı gerekirse ayrı ADR ile değiştirilir.
- (−) Bilinen sınır: sayfa yeni bir `about:blank` iframe'in pano API'sini kullanırsa kanca
  atlanabilir (`match_origin_as_fallback` manifest değişikliği gerektirir). İkinci katman
  (talimat metni sezgisi) bu durumda uyarı üretir.
