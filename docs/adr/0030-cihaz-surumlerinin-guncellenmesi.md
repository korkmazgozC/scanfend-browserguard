# ADR-0030: Cihaz, çalışan eklenti ve tarayıcı sürümünü her olay gönderiminde bildirir

- Durum: Kabul edildi (kullanıcı onayı 2026-12-10)
- Tarih: 2026-12-10
- İlgili: `packages/contracts/src/enroll.ts` (`DeviceInfo`, `VERSION_HEADERS`), ADR-0028

## Bağlam

Eklenti ve tarayıcı sürümü sunucuya yalnızca kayıt (enroll) sırasında gidiyordu. Cihaz satırı o
günkü değerleri taşımaya devam ediyor, konsolun "Cihazlar" sayfası aylar önce kaydolmuş bir cihaz
için ilk kurulan sürümü gösteriyordu. Yönetici, hangi cihazın eski sürümde kaldığını göremiyordu;
bir güvenlik düzeltmesinin sahaya ulaşıp ulaşmadığı da bu tablodan okunamıyordu.

## Karar

1. **İki istek başlığı.** Eklenti `POST /api/v1/events` isteğine `x-sbg-ext-version` ve
   `x-sbg-browser-version` başlıklarını ekler. Değerler kayıt sırasında zaten gönderilen
   `extensionVersion` ve `browserVersion` ile aynı kaynaktan okunur (manifest, `userAgentData`).
2. **Olay alanı değil, başlık.** Olay şeması katıdır: yeni bir alan, henüz güncellenmemiş bir
   sunucuda olayın reddedilmesine ve cihazın "sessiz" görünmesine yol açardı. Tanınmayan başlık
   ise yok sayılır. Olay şeması değişmedi.
3. **Biçim.** Her iki tarafta aynı kural (`ReportedVersion`): harf veya rakamla başlayan, yalnızca
   harf, rakam, nokta, tire ve alt çizgi içeren en çok 32 karakter. Eklenti bu biçime uymayan
   değeri hiç göndermez; sunucu uymayan, eksik veya yinelenen başlığı yok sayar ve isteği yine
   kabul eder.
4. **Sunucu.** `last_seen_at` güncellenirken aynı sorguda `extension_version` ve `browser_version`
   da yazılır; başlık yoksa eski değer kalır (eski eklenti, yeni sunucu). Yeni tablo, sütun veya
   göç yok.
5. Başlıklar imzaya dahil değildir. İstek zaten cihazın kendi anahtarıyla imzalanır ve TLS
   üzerinden gider; değerleri değiştirebilecek tek taraf cihazın kendisidir ve yanlış bir sürüm
   bildirmek ona yalnızca kendi satırında yanlış bir etiket kazandırır.

## Sonuçlar

- Yeni izin yok, yeni uç yok, yeni olay alanı yok. Cihazdan çıkan veri türleri değişmedi: iki
  sürüm bilgisi kayıt sırasında zaten gönderiliyordu, artık güncel tutuluyor.
- Konsoldaki sürüm, cihazın bir sonraki olay gönderiminde (en geç bir dakika içinde) düzelir.
  Eski eklenti çalıştıran cihazlar başlık göndermediği için kayıt günündeki değerde kalır; bunlar
  eklenti güncellenince düzelir.
- Çalışanın gördüğü "Kurumunuza gönderilenler" tablosu (ADR-0028) olayları listeler; sürüm
  başlıkları olay olmadığı için orada görünmez. Aydınlatma metinlerinde "eklenti ve tarayıcı
  sürümü" zaten cihaz bilgisi olarak geçer.
