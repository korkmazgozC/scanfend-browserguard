# ADR-0031: Yönetilen tarayıcıda şifre tekrar kullanımı varsayılan olarak uyarır, engellemez

- Durum: Kabul edildi (kullanıcı kararı 2026-12-22)
- Tarih: 2026-12-22
- İlgili: ADR-0003 (şifre özeti), ADR-0015 eki (kişisel modda "bu sitede devam et"), PRD F4

## Bağlam

Yönetilen (kurumsal) tarayıcıda, kimlik sağlayıcıdaki giriş şifresinin aynısı başka bir sitede
yazılınca eklenti alanı siliyor ve gönderimi seçenek sunmadan durduruyordu. Çalışanların bir
bölümü aynı şifreyi kendi hesaplarında da kullanıyor (akademik hesap, alışveriş sitesi). Bu
sitelerin her biri için yöneticinin izinli alan adı eklemesi gerekiyordu; eklenmeyen her sitede
çalışan giriş yapamıyor, eklentiyi kapatmanın yolunu arıyordu. Kişisel modda bu sorun ADR-0015
ekiyle çözülmüştü; kurumsal modda sürüyordu.

Şifre korumasının asıl amacı tekrar kullanımı yasaklamak değil, kurumsal şifrenin sahte bir
sayfaya yazılmasını önlemektir.

## Karar

1. **Yeni politika alanı `password.reuse`: `warn` | `block`, isteğe bağlı.** Alan yoksa `warn`.
   - `warn`: kullanıcıya kart gösterilir; şifre kullanıcı karar verene kadar alanda kalır.
     "Şifreyi sil" (varsayılan düğme) alanı temizler ve `password_reuse` / `block` olayı
     gönderir. "Bu sitede kullanmaya devam et" siteyi cihazdaki `pwKeptSites` listesine ekler,
     gönderimi serbest bırakır ve `password_reuse` / `warn_override` olayı gönderir.
   - `block`: bugüne kadarki davranış. Alan silinir, gönderim durur, seçenek sunulmaz.
2. **Sahte görünen sayfada seçenek yoktur.** Sayfa kimlik avı denetiminden (`pageVerdict`)
   geçemiyorsa, ya da alan bir alt çerçevedeyse, politika ne derse desin engellenir. Kişisel
   moddaki kuralla aynıdır.
3. **Hatırlanan site yalnızca şifre kartını susturur.** `pwKeptSites` tam ana makine adıyla
   eşleşir ve siteyi kimlik avı denetimlerinden muaf tutmaz; politikanın izinli alan adlarından
   ayrıdır. Yönetici sonradan `block` seçerse hatırlanan siteler sayılmaz.
4. **Yönetici görür.** Kullanıcının devam etmesi, olay şemasında zaten bulunan `warn_override`
   eylemiyle kaydedilir (alan adı ile; şifre veya özet olmadan). Yeni olay alanı yoktur.
5. **Kart metni** kurumsal modda iş hesabından söz eder ve seçimin kuruma bildirildiğini söyler.
6. **Konsol.** Politika sayfasında "Giriş şifresi başka bir sitede yazılırsa" seçimi: "Uyar,
   kullanıcı devam edebilsin" (varsayılan) ve "Engelle".

## Uyumluluk

Politika şeması katıdır: 0.9.2'den eski eklentiler `password.reuse` alanını taşıyan politikayı
reddeder ve son geçerli politikalarını kullanmaya devam eder. Bu yüzden varsayılan değer (`warn`)
alan olmadan saklanır; alan yalnızca yönetici `block` seçtiğinde yazılır. Eski eklentiler zaten
her zaman engellediği için `block` seçen bir kurumda davranışları isteğe uygundur, ancak o
politikanın diğer değişikliklerini eklenti güncellenene kadar almazlar (ADR-0020'deki `aitm`
alanıyla aynı ödünleşim).

## Sonuçlar

- **Varsayılan davranış değişti:** eklentiyi 0.9.2'ye güncelleyen kurumlarda, sahte görünmeyen
  sitelerde çalışan artık kendi kararıyla devam edebilir. Eski davranışı isteyen yönetici
  politikada "Engelle"yi seçer.
- Koruma zayıflar: çalışan, denetimlerimizin sahte olarak tanımadığı bir sayfada "devam et"e
  basarsa kurumsal şifresini o sayfaya verir. Karşılığında kart bunu açıkça söyler, varsayılan
  düğme şifreyi siler ve seçim yöneticiye olay olarak ulaşır.
- Yeni izin, yeni ağ çağrısı, yeni olay alanı yok. `monitor_only` kipi değişmedi (kart yok,
  yalnızca kayıt).
- Yönetilen tarayıcıda kullanıcı hatırlanan siteler listesini ayarlar sayfasından düzenleyemez
  (sayfa salt okunurdur); liste yalnızca karttaki seçimle büyür.
