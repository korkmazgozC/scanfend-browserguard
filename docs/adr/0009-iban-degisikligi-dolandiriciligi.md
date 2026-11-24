# ADR-0009: Web e-postada IBAN değişikliği dolandırıcılığı uyarısı

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-25)
- Tarih: 2026-11-25

## Bağlam

KOBİ'lerde en çok para kaybettiren saldırılardan biri, tedarikçi veya yönetici gibi yazılan bir
e-postayla ödemenin yeni bir IBAN'a yönlendirilmesidir (iş e-postası dolandırıcılığı, BEC).
Saldırgan ya taklit alan adı kullanır (`garantii.com`, `tedarikci-tr.com`) ya da gerçek ama ele
geçirilmiş bir hesaptan "hesabımız değişti" yazar. E-posta ağ geçitleri metni sunucuda inceler;
biz içeriği cihazdan çıkarmadan, kullanıcının e-postayı okuduğu anda uyarabiliriz.

## Karar (kullanıcı seçimleri)

1. **Kapsam:** web e-posta: Gmail (`mail.google.com`), Outlook (`outlook.office.com`,
   `outlook.office365.com`, `outlook.live.com`), Yandex Mail (`mail.yandex.com.tr`,
   `mail.yandex.com`), Yahoo Mail (`mail.yahoo.com`). Yeni izin gerekmez (içerik betikleri
   zaten `<all_urls>`).
2. **Davranış:** açık e-postada geçerli bir TR IBAN varsa ve sinyaller eşiği geçerse bilgi kartı
   gösterilir ("ödeme yapmadan önce bildiğiniz bir telefondan teyit edin"). Kullanıcı bu IBAN'ı
   kopyalarsa ikinci bir hatırlatma kartı çıkar. Hiçbir şey engellenmez.
3. **Sinyaller** (IBAN zorunlu): hesap/IBAN değişikliği dili (TR/EN) 3 puan; daha önce
   yazışılan bir alan adına benzeyen ama aynı olmayan gönderen 3 puan; ücretsiz e-posta
   gönderen 1; tanınmayan gönderen 1; aciliyet dili 1. Eşik 3.
4. **Cihazda hafıza:** görülen gönderen alan adlarının (eTLD+1) yalnızca **HMAC-SHA256
   özetleri** `chrome.storage.local` içinde tutulur (cihaza özgü rastgele anahtar, en fazla
   1000 alan adı). Benzerlik, karışan karakterler sadeleştirildikten sonra (0→o, 1→l, rn→m …)
   alan adı adının tek karakter silinmiş biçimlerinin özetleri karşılaştırılarak bulunur
   (SymSpell yöntemi; düz metin gerekmez). Bilinen bir alan adına benzeyen yeni bir alan adı
   hafızaya **eklenmez**. Özetler ve alan adları cihazdan çıkmaz.
5. **Olay:** yeni tür `bec_warn`, eylem `warn` (veya izleme modunda `monitor`), kanal `page`
   ya da yeni kanal `copy`. `domain` yalnızca e-posta servisinin alan adıdır (servis çalışanı
   `sender.url`'den türetir). **Gönderenin alan adı, IBAN ve e-posta metni olaya girmez.**
6. **Politika:** `bec.enabled` (isteğe bağlı alan; yoksa açık). `monitor_only` modunda kart
   gösterilmez, olay `monitor` olarak kaydedilir.

## Sonuçlar

- (+) Rakiplerin tarayıcıda yapmadığı, satışta somut karşılığı olan bir koruma.
- (+) Gizlilik: içerik, IBAN ve yazışılan alan adları cihazda kalır; sunucu yalnızca "şu servis
  üzerinde bir uyarı gösterildi" bilgisini alır.
- (−) Web e-posta arayüzleri sık değişir; gönderen ve mesaj gövdesi sezgisel olarak bulunur
  (`[email]` özniteliği, `title`/`aria-label` içindeki adres, `<adres>` metni). Gmail dışı
  servislerde gerçek arayüzde doğrulama gerekir.
- (−) Hafıza boşken (ilk kurulum) benzerlik sinyali çalışmaz; değişiklik dili ve diğer
  sinyaller yine çalışır.
- (−) Ele geçirilmiş gerçek bir hesaptan, değişiklik dili kullanmadan gönderilen IBAN
  yakalanmaz.
