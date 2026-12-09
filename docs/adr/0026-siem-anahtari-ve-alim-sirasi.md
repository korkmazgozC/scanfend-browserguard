# ADR-0026: SIEM çalışanına amaca özel anahtar ve alım sırasına göre imleç

- Durum: Kabul edildi (kod incelemesi 2026-12-10)
- Tarih: 2026-12-10
- İlgili: ADR-0021 (SIEM aktarımı), ADR-0004 (cihaz anahtarı saklama), ADR-0007 (TOTP)
- Yerini aldığı ADR: ADR-0021 §5'in üç noktasını değiştirir: çalışanın `SBG_SECRET_KEY` taşıması,
  `(received_at, id)` imleci ve bekleme süresi. ADR-0021'in geri kalanı geçerlidir.

## Bağlam

1. **Anahtar.** `siem` servisi dışarıya ağ erişimi olan tek arka plan servisidir ve ortamında ana
   anahtarı (`SBG_SECRET_KEY`) taşıyordu. İhtiyacı olan tek şey webhook imza anahtarlarını açan,
   ana anahtardan HKDF ile türetilmiş anahtardır. Ana anahtar ayrıca cihaz anahtarlarını
   (ADR-0004) ve TOTP sırlarını (ADR-0007) korur; çalışanın bunlara ihtiyacı yoktur.
2. **İmleç.** Çalışan olayları `(received_at, id)` sırasıyla okuyordu. `received_at` kayıt
   işleminin **başladığı** andır. Geç tamamlanan bir işlemin satırı, imleç ilerledikten sonra
   imlecin gerisinde görünür hale gelebilir. Bunu önlemek için yalnızca belli bir süreden eski
   satırlar okunuyordu; bu bir tahmindi ve olayları o süre kadar geciktiriyordu.
3. **Okuma hataları.** Olay okuması hata verdiğinde veya zaman aşımına uğradığında yalnızca log
   satırı yazılıyordu; kiracının hata sayacı ve konsoldaki durum değişmiyordu.

## Karar

### 1. Çalışan yalnızca türetilmiş anahtarı alır

- Yeni tek seferlik compose servisi `siem-key` (`node dist/siem.js derive-key`): ana anahtardan
  `deriveSiemKey` ile (HKDF-SHA-256, `sbg/siem/webhook-secret`) türetilen anahtarı `siem_key`
  birimindeki dosyaya (mod 600) yazar ve çıkar. **Ağı yoktur** (`network_mode: none`).
- `siem` servisi birimi salt okunur bağlar, anahtarı `SBG_SIEM_KEY_FILE` ile okur. Ortamında
  `SBG_SECRET_KEY` **yoktur** ve kod onu okumaz; yalnızca ana anahtar verilirse çalışan başlamaz.
  Compose dışı kurulumlar için `SBG_SIEM_KEY` (base64) da kabul edilir.
- HKDF tek yönlüdür: türetilmiş anahtardan ana anahtar veya diğer amaçların anahtarları elde
  edilemez.
- **Geçiş.** Türetme belirleyicidir ve API aynı türetmeyi kullanmaya devam eder; saklı webhook
  anahtarları yeniden mühürlenmez. `infra/.env` değişmez. Mevcut kurulum için
  `git pull && docker compose … up -d --build` yeterlidir: `siem-key` her `up`'ta çalışır.
  Ana anahtar değiştirilirse bir sonraki `up` dosyayı günceller.

Düşünülen alternatif: `infra/setup.sh`'nin `.env`'ye ayrı bir `SBG_SIEM_KEY` yazması. Mevcut
kurulumlarda elle adım gerektirdiği (betik var olan `.env`'ye dokunmaz) ve iki anahtarın birbirinden
kopabildiği için seçilmedi.

### 2. İmleç: `events.ingest_seq`

Migrasyon `0015_siem_ingest_seq.sql`.

- Her olay satırı eklenirken bir `BEFORE INSERT` tetikleyicisi önce **kiracı başına** bir işlem
  kilidi (`pg_advisory_xact_lock`) alır, sonra tek bir genel diziden `ingest_seq` atar. Kilit
  işlem bitene kadar tutulur.
- Aynı kiracı için iki işlemin kilit aralıkları çakışmaz ve bir işlem dizi değerlerini kilidi
  tutarken alır. Dolayısıyla A işleminin satırı B'ninkinden küçük `ingest_seq` taşıyorsa, A, B
  kilidi almadan önce bitmiştir. PostgreSQL bir işlemi kilitlerini bırakmadan önce yeni
  görüntülere (snapshot) görünür kılar; yani B'yi görebilen her sorgu A'yı da görür.
- Çalışan tek ifadeyle `ingest_seq > imleç ORDER BY ingest_seq` okur ve imleci teslim ettiği en
  büyük değere taşır. O kiracının daha küçük değerli her satırı o sorguya görünürdü (veya geri
  alınmıştı); sonraki her satır daha büyük değer alır. **Atlama ve yineleme olmaz; bekleme
  süresi kalktı**, olaylar işlenir işlenmez okunabilir.
- `pg_snapshot_xmin` + `xid8` sütunu yaklaşımı da değerlendirildi. İşlem kimlikleri
  `pg_dump`/geri yükleme sonrasında yeni kümede baştan başlar; saklı imleçler ve satır değerleri
  eski kümeden kalır ve yeni satırlar imlecin gerisinde doğar. Dizi değerleri ise yedekle birlikte
  taşınır. Bu yüzden kilit + dizi seçildi.
- **Bedel.** Aynı kiracının kayıt işlemleri sırayla çalışır (birkaç milisaniye sürerler); farklı
  kiracılar birbirini beklemez. Tek sunuculu hedef ölçekte (ADR-0002) kabul edilebilir.
- Tetikleyici işlevi `SECURITY DEFINER`'dır: `sbg_app` diziye erişemez, isteğin verdiği
  `ingest_seq` her zaman ezilir. Bölümlenmiş tabloda tanımlıdır, sonradan eklenen bölümlere
  PostgreSQL kopyalar.
- **Geçiş.** Var olan satırlara eski sıra olan `(received_at, id)` ile değer verilir ve her
  kiracının imleci aynı konuma karşılık gelen `cursor_seq` değerine çevrilir; yükseltmede olay
  atlanmaz, yeniden gönderilmez (entegrasyon testi 0012'den yükseltir). `cursor_received_at` ve
  `cursor_id` sütunları kaldırıldı.
- SIEM açıldığında imleç kiracının o anda kayıtlı en yeni olayına alınır (önceden "şimdi").

### 3. Okuma hataları sayılır

Olay okuması veya ayar okuması hata verirse kiracının hata sayacı artar, kod saklanır
(`timeout`: ifade zaman aşımı, SQLSTATE 57014; diğerleri `internal_error`), aktarım yolu boş
bırakılır ve üstel bekleme uygulanır. Konsol bunu diğer teslim hataları gibi gösterir.

## Sonuçlar

- Dışarıya açık servisin ele geçirilmesi artık cihaz anahtarlarını ve TOTP sırlarını açığa
  çıkaran anahtarı vermez.
- SIEM teslimi tahmine değil kanıtlanabilir bir sıraya dayanır ve 30 saniye daha erken gelir.
- Yeni bir birim (`siem_key`) ve tek seferlik bir servis eklendi; `docker compose ps -a` çıktısında
  `siem-key` "Exited (0)" olarak görünür, bu beklenen durumdur.
- Kayıt ucu kiracı başına sıralı çalışır; çok yüksek hacimli tek bir kiracı için bu bir üst
  sınırdır ve ölçülmelidir.
