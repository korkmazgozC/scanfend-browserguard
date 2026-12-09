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

## Ek (2026-12-09): hangi komut engellenir

İlk kural, içinde `powershell`, `certutil`, `iex` gibi tek bir kelime geçen her panoya yazmayı
engelliyordu. Bu, kurulum komutlarını ve "Copy code" düğmelerini de durduruyordu.

- **Her zaman engellenir (saldırı işaretleri):** kodlanmış ya da gizli pencereli PowerShell,
  ağdan çalıştıran `mshta` / `certutil -urlcache` / `bitsadmin /transfer` / `regsvr32` /
  `rundll32`, `conhost --headless`, `start /min`, indirici başlatan `cmd /c`, ve sonuna
  "robot değilim / doğrulama kodu" yorumu eklenmiş kabuk komutu.
- **İndir ve çalıştır zinciri** (`irm … | iex`, `curl … | sh`, `iex (…DownloadString…)`): gerçek
  kurulum komutları da böyledir. Yalnızca komut sayfada kullanıcıya gösterilmiyorsa ya da sayfa
  kullanıcıyı Çalıştır penceresine yapıştırmaya yönlendiriyorsa engellenir.
- **Diğer her şey** (yalnızca bir araç adı geçen metin, `winget install`, `cmd /c dir`) serbesttir.
- Sayfa metni uyarısı (ikinci katman) artık bir insan doğrulaması bahanesi ister ve üç ifadenin
  birbirine yakın olmasını arar; "Win+R … regedit … Ctrl+V" anlatan yardım yazıları uyarı vermez.

Sayfa metni, sayfa kodu çalışmadan önce yakalanan `innerText` erişimcisiyle okunur. Yeni izin, ağ
çağrısı veya olay alanı yok.
