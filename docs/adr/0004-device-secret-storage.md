# ADR-0004: Cihaz sırrının sunucuda şifreli (AES-256-GCM) saklanması

- Durum: Önerildi
- Tarih: 2026-11-24

## Bağlam

`docs/ARCHITECTURE.md` cihaz kimlik doğrulamasını şöyle tanımlar:
`Authorization: Device <deviceId>.<HMAC-SHA256(deviceSecret, METHOD|PATH|TS|sha256(body))>`
ve `deviceSecret` için "sunucuda Argon2id özeti olarak saklanır" der.

Bu iki gereksinim birlikte çalışamaz. HMAC simetrik bir imzadır: sunucunun imzayı
doğrulamak için **aynı anahtarla** HMAC'i yeniden hesaplaması gerekir. Argon2id tek yönlü
bir özettir; özetten sır geri elde edilemez, dolayısıyla sunucu `HMAC(deviceSecret, ...)`
değerini hesaplayamaz. Argon2id sadece sırrın **kendisi** her istekte gönderildiğinde
(parola gibi) işe yarar; bu da sırrı her istekte ağa koymak ve her istekte ~50–100 ms
bellek-yoğun hesap yapmak demektir (dakikada 60 istek × binlerce cihaz).

Seçenekler:

1. **Sırrı her istekte gönder, Argon2id ile doğrula (bearer token).** İmza yok; gövde ve
   zaman damgası bütünlüğü kaybolur, tekrar oynatma (replay) koruması zayıflar, CPU maliyeti yüksek.
2. **Sırrı düz metin sakla.** Veritabanı dökümü veya yedek sızıntısı tüm cihazları ele geçirir.
3. **Sırrı sunucu anahtarıyla şifreli sakla (AES-256-GCM), HMAC'i koru.** Seçilen.
4. Asimetrik imza (cihazda Ed25519/ECDSA anahtar çifti, sunucuda sadece genel anahtar).
   En güçlü seçenek; ancak eklentide WebCrypto anahtar yönetimi ve sözleşme değişikliği
   ister. MVP sonrası için aday (bkz. Sonuçlar).

## Karar

- `deviceSecret` = 32 rastgele bayt, base64url (43 karakter), sadece kayıt yanıtında bir kez döner.
- Sunucuda `devices.secret_enc` sütununda `AES-256-GCM` ile şifreli saklanır.
  Biçim: `sürüm(1) || iv(12) || etiket(16) || şifreli metin`; `deviceId` ek doğrulanmış veri
  (AAD) olarak bağlanır, böylece bir satırdaki şifreli sır başka cihaz satırına kopyalanırsa açılmaz.
- Anahtar `SBG_SECRET_KEY` ortam değişkeninden gelir (32 bayt, base64); veritabanında ve
  yedeklerde bulunmaz. Yedek sızıntısı tek başına cihaz sırlarını açığa çıkarmaz.
- HMAC anahtarı, `deviceSecret` dizgesinin UTF-8 baytlarıdır. İmzalanan dizge
  `canonicalRequest(METHOD, PATH, X-Ts, sha256hex(gövde))`; `PATH` sorgu dizgesi olmadan
  istek yolu (`/api/v1/events`), `X-Ts` milisaniye cinsinden Unix zamanı (ondalık dizge).
- Karşılaştırma `timingSafeEqual` ile; bilinmeyen cihazda da sahte anahtarla aynı HMAC
  hesaplanır (zamanlama ile cihaz kimliği keşfi zorlaşır).
- ±5 dk saat toleransı (`CLOCK_SKEW_MS`) ve bu pencere boyunca kabul edilen imzaların bellekte
  tutulmasıyla aynı isteğin tekrar oynatılması reddedilir.
- Sır, kiracı belirlenmeden önce `device_auth_lookup(device_id)` adlı dar kapsamlı
  `SECURITY DEFINER` fonksiyonuyla okunur (sadece iptal edilmemiş cihaz; sadece kiracı,
  şifreli sır, e-posta döner). Diğer tüm sorgular `withTenant` + RLS ile çalışır.

## Sonuçlar

- (+) HMAC imzası korunur: gövde, yol ve zaman damgası bütünlüğü; sır ağda dolaşmaz.
- (+) Veritabanı/yedek sızıntısı tek başına yeterli değildir; saldırganın ayrıca API
  sürecinin ortamındaki `SBG_SECRET_KEY` anahtarını da ele geçirmesi gerekir.
- (−) API süreci ele geçirilirse anahtar ve tüm sırlar açığa çıkar (Argon2id'de de API süreci
  ele geçirilince gelen sırlar okunabilirdi; fark, toplu açığa çıkmadır).
- (−) `SBG_SECRET_KEY` kaybı tüm cihazların yeniden kaydını gerektirir; çevrimdışı kopya şart.
- Anahtar rotasyonu: sürüm baytı ileride anahtar kimliği için kullanılacak; şimdilik tek anahtar.
- `docs/ARCHITECTURE.md` içindeki "Argon2id özeti" ifadesi bu ADR kabul edilince güncellenmelidir.
- Yeniden değerlendirme: ilk kurumsal müşteri veya pentest sonrası seçenek 4 (asimetrik imza).
