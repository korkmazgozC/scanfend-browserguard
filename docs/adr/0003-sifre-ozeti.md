# ADR-0003: Şifre tekrar tespiti için cihazda PBKDF2 özeti

- Durum: Kabul edildi
- Tarih: 2026-11-24

## Bağlam

Kurumsal şifrenin şirket dışı bir sitede yazılmasını yakalamak için şifreyi karşılaştırmak
gerekir; şifreyi saklamak veya ağa göndermek kabul edilemez.

## Karar

IdP giriş sayfasında gönderilen şifreden, kurulumda üretilen 16 baytlık cihaz tuzu ile
PBKDF2-SHA256 (600.000 iterasyon, WebCrypto) özeti alınır ve `chrome.storage.local` içinde
saklanır. Başka alan adında şifre alanı gönderilmeden önce aynı hesap yapılır ve karşılaştırılır.
Özet ve şifre hiçbir zaman `transport.ts`'e ulaşmaz.

## Sonuçlar

- (+) Şifre ve özet cihazdan çıkmaz.
- (−) PBKDF2 hesabı ~100–300 ms sürer; sadece gönderim anında ve şifre alanı doluyken yapılır.
- (−) Cihazı ele geçiren saldırgan özeti çevrimdışı kırmayı deneyebilir; yüksek iterasyon
  ve cihaza özgü tuz bunu yavaşlatır. Bu risk, şifrenin zaten aynı cihazda tarayıcıda
  bulunduğu gerçeğiyle birlikte kabul edilmiştir.
