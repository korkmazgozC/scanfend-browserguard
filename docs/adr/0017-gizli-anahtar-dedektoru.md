# ADR-0017: Gizli anahtar ve token dedektörü

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-29)
- Tarih: 2026-11-29

## Bağlam

Bir kullanıcı, yapay zeka aracına yapıştırılan SSH anahtarı gibi gizli bilgiler için uyarı istedi.
Yazılımcılar hata ayıklarken yapılandırma dosyalarını, ortam değişkenlerini ve log çıktılarını
sohbete yapıştırıyor. Bunların içindeki özel anahtar, API anahtarı ve token sızarsa o anahtarın
açtığı sunucu veya hesap ele geçirilebilir. Eklenti şimdiye kadar yalnızca kişisel veriyi (TCKN,
VKN, IBAN, kart, toplu e-posta ve telefon) tanıyordu.

## Karar

1. **Yeni veri türü `secret`.** `DataType` listesine eklenir. Politikada diğer türler gibi
   izle, uyar, maskele veya engelle seçilir. Olay sayımında yalnızca adet taşır (`counts.secret`);
   değer, tür alt kırılımı (hangi servis) veya konum gönderilmez.
2. **Neler tanınır** (`packages/detectors-tr/src/secrets.ts`):
   - PEM özel anahtarları: `BEGIN … PRIVATE KEY` başlığı (OpenSSH, RSA, EC, DSA, PKCS#8,
     şifreli, PGP), başlıktan bitiş satırına kadar; bitiş satırı yoksa gövdeyle birlikte.
   - PuTTY özel anahtar dosyası (`PuTTY-User-Key-File-`).
   - Belirgin önekli tokenlar: AWS erişim anahtarı kimliği, GitHub, GitLab, Slack, Google API
     anahtarı, Stripe canlı anahtarı, `sk-` önekli API anahtarları (OpenAI, Anthropic vb.), JWT.
   - Parola içeren bağlantı adresleri (`postgres://kullanıcı:parola@sunucu`).
   - **Tanınmaz:** açık anahtarlar (`ssh-ed25519 AAAA…`, `BEGIN PUBLIC KEY`) ve sertifikalar.
     Paylaşılmaları zararsızdır; uyarı yorgunluğu yaratmamak için sessiz kalınır.
   - Önekli olmayan genel "parola=…" kalıpları ve entropi tahmini kullanılmaz: yanlış alarmı
     yüksektir.
3. **Varsayılan eylem: uyar.** Kişisel kullanımda ve yeni politikalarda `secret: 'warn'`.
   Kullanıcı gerekçe yazarak devam edebilir; isteyen engellemeye çevirir.
4. **Eski politikalar.** Bu türden önce kaydedilmiş bir politikada (konsol veya ayarlar sayfası)
   `secret` girdisi yoktur. Eksik girdi diğer türlerde `monitor` sayılır; `secret` için
   `configuredAction()` `warn` döner, böylece yeni koruma sessiz başlamaz. Konsol ve ayarlar sayfası
   da bu değeri gösterir.
5. **Çakışma.** Bir anahtarın veya tokenın içindeki rakamlar ayrıca TCKN, kart veya telefon
   sayılmaz; içindeki e-posta biçimli parçalar toplu e-posta sayımına girmez.
6. **Metinler.** Uyarı kartları artık "kişisel veri" yerine "hassas veri" der, çünkü gizli
   anahtar kişisel veri değildir.

## Sonuçlar

- Yeni izin ve yeni ağ çağrısı yok. Olay şemasına yeni alan eklenmez; `counts` anahtarlarına
  `secret` değeri eklenir. Bu yüzden kullanıcı onayı alındı.
- **Sürüm uyumu:** yeni eklenti eski bir sunucuya `counts.secret` içeren olay gönderirse eski
  sunucunun katı şeması o olayın içinde olduğu toplu gönderimin tamamını reddeder; eklenti
  böyle bir gönderimi yeniden denemez, atar (en fazla 200 olay kaybolur). Kurumlar sunucuyu eklentiyle aynı anda veya önce
  güncellemelidir (sürüm notunda belirtilir).
- Test vektörleri kaynakta anahtar biçiminde yazılmaz, çalışma anında parçalardan birleştirilir;
  böylece gitleaks ve semgrep gizli bilgi taraması depoyu temiz görmeye devam eder.
- Dedektör paketinin adı (`detectors-tr`) değişmedi; gizli anahtar tanıma Türkiye'ye özgü olmasa
  da aynı tarama ve maskeleme hattını kullanır.
