# ADR-0008: ClickFix `warn` eylemi = "Yine de kopyala"

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-24)
- Tarih: 2026-11-24
- ADR-0005 karar 2'yi genişletir (onu geçersiz kılmaz).

## Bağlam

Konsolda ClickFix için "Uyar / Engelle" seçimi vardı ama eklenti `clickfix.action` değerini hiç
okumuyordu: komut desenli pano yazımı her zaman engelleniyordu. ADR-0005'e göre MAIN dünyadaki
kanca politikayı göremez; görmesinin her yolu sayfa tarafından taklit edilebilir ve korumayı
düşürmeye izin verirdi. Kurum içi dokümantasyonda "PowerShell komutunu kopyala" düğmeleri meşru
olarak bulunabilir.

## Karar

1. MAIN dünyadaki kanca, politika ne olursa olsun, sayfanın komut desenli pano yazımını **her
   zaman** reddeder (ADR-0005 değişmez).
2. Kanca engellediği metni (en fazla 4096 karakter) `__sbg_cf` olayının `detail` dizesinde
   (`"<tür>\n<metin>"`) izole dünyaya iletir. Metin cihazdan çıkmaz, olaya veya loga yazılmaz.
3. `clickfix.action = 'block'`: engel kartı (yalnızca Tamam). Olay `clickfix` / `block`.
4. `clickfix.action = 'warn'`: uyarı kartı; kullanıcı **gerekçe yazıp "Yine de kopyala"** derse
   komutu izole dünyadaki eklenti kodu panoya yazar. Olay `clickfix` / `warn_override`
   (gerekçeyle); vazgeçerse `clickfix` / `warn`. Metin 4096 karakteri aşarsa kopyalama önerilmez,
   engel kartı gösterilir.

## Sonuçlar

- (+) Konsoldaki ayar artık gerçekten çalışıyor; meşru iç dokümantasyon akışları mümkün.
- (+) Sayfa korumayı düşüremez: kopyalama yalnızca kapalı Shadow DOM içindeki kartta kullanıcının
  kendi tıklamasıyla ve yalnızca yöneticinin `warn` seçtiği durumda olur.
- (−) Sayfa `__sbg_cf` olayını taklit ederek kendi seçtiği bir metin için uyarı kartı
  gösterebilir (dakikada en fazla 3). Bu, gerçek saldırının `warn` modundaki sonucuyla aynıdır:
  kopyalama yine kullanıcının bilinçli onayını ve gerekçesini gerektirir.
- (−) `warn` modunda kullanıcı, uyarıya rağmen zararlı komutu kopyalayabilir. Bu yüzden önerilen
  ve varsayılan değer `block`'tur.
