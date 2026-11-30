# ADR-0021: SIEM aktarımı (HTTPS webhook ve Syslog/CEF)

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-30: webhook ve Syslog/CEF ikisi de)
- Tarih: 2026-11-30

## Bağlam

Kurumsal müşteriler güvenlik olaylarını tek yerde, kendi SIEM sistemlerinde (Splunk, Microsoft
Sentinel, QRadar, Wazuh, Elastic…) görmek ister. Şimdiye kadar olaylar yalnızca konsolda
listeleniyordu; PRD bu çıkışı "Faz 2" olarak kapsam dışında bırakmıştı. SIEM'ler iki yolu yaygın
olarak kabul eder: HTTPS ile JSON alan bir uç (webhook / HTTP Event Collector) ve TLS üzerinden
Syslog ile CEF biçimi. Sunucu artık kurumun seçtiği bir adrese **dışarı doğru** bağlanacağı için
bu bağlantılar sunucu tarafı istek sahteciliğine (SSRF) karşı korunmalıdır.

## Karar

### 1. Kapsam ve gönderilen veri

- Bir yönetici (sahip veya yönetici rolü) konsolun **Entegrasyonlar** sekmesinde kurum başına
  webhook'u, Syslog'u ya da ikisini birden açar.
- Gönderilen olay `SiemEvent` sözleşmesidir (`packages/contracts/src/siem.ts`): sunucuda saklanan
  `Event` alanları, eklenti listesi yerine yalnızca sayısı (`extensionCount`, konsoldaki gibi),
  ayrıca `receivedAt`, `deviceId` ve cihazın `userEmail` değeri. Şemada olmayan hiçbir alan
  gönderilmez; saklanan yük her gönderimde yeniden `Event` ile doğrulanır. İçerik, URL veya
  eşleşen değer zaten sunucuda yoktur (CLAUDE.md kural 1); yeni olay alanı eklenmez.
- **Gönderilmeyen türler:** `drill` (ADR-0013: tatbikata kimin düştüğü hiçbir yerde listelenmez)
  ve `heartbeat` (dakikada bir canlılık sinyali, SIEM için gürültü).

### 2. HTTPS webhook

- Yalnızca `https://`; URL'de kullanıcı adı/şifre ve `#` yok, en fazla 2048 karakter, alan adı
  küçük harf ve en az iki etiket ya da IP adresi. Sözleşmedeki ayrıştırıcı ile Node `URL`
  ayrıştırıcısı aynı host ve portu vermelidir (ayrıştırıcı farkı ile atlatma yok).
- `POST`, gövde `{ "events": [...] }`, istek başına **en fazla 200 olay**.
- Başlıklar: `X-Scanfend-Timestamp: <unix saniye>` ve
  `X-Scanfend-Signature: v1=<hex HMAC-SHA256(gizli anahtar, "<timestamp>.<gövde>")>`. Anahtar,
  konsolda gösterilen 43 karakterlik dizenin UTF-8 baytlarıdır. Alıcı zaman damgasını (ör. ±5
  dakika) ve imzayı sabit zamanlı karşılaştırmayla doğrulamalıdır.
- 10 saniye zaman aşımı, yönlendirmeler **izlenmez** (3xx = hata), 2xx dışı her yanıt hatadır.
  TLS 1.2+, sertifika doğrulaması her zaman açık.
- **Gizli anahtar:** `POST /api/v1/console/siem/rotate-secret` 256 bit rastgele bir anahtar üretir
  ve yanıtında **yalnızca bir kez** döndürür. Veritabanında `SBG_SECRET_KEY`'den HKDF ile bu amaç
  için türetilen anahtarla AES-256-GCM mühürlü saklanır (kiracı kimliği AAD; TOTP anahtarıyla aynı
  yöntem, ADR-0007). `GET` yalnızca `hasSecret` döndürür. Anahtar olmadan webhook açılamaz (409).

### 3. Syslog (TLS) ve CEF

- Yalnızca TCP + TLS (varsayılan port 6514), en düşük TLS 1.2, sertifika doğrulaması her zaman
  açık; isteğe bağlı özel CA (PEM, en fazla 16 KB, her blok X.509 olarak ayrıştırılır). Özel CA
  verilirse yalnızca o CA'ya güvenilir. Düz TCP/UDP desteklenmez.
- Çerçeveleme RFC 5425 sekizli sayımı: `<bayt uzunluğu> <ileti>`. Başlık RFC 5424:
  `<PRI>1 <zaman> scanfend browser-guard - <olay türü> - <CEF>`; tesis 13 (log audit), önem
  CEF öneminden (9-10 crit, 7-8 err, 5-6 warning, 3-4 notice, diğerleri info).
- CEF: `CEF:0|Scanfend|Browser Guard|<sürüm>|<olay türü>|<ad>|<önem>|<uzantılar>`. Başlıkta `\`
  ve `|` kaçışlanır, satır sonları boşluk olur; uzantı değerlerinde `\`, `=` kaçışlanır, satır
  sonları `\n` / `\r` olur. Diğer denetim karakterleri boşluk olur. Böylece bir ileti hiçbir
  zaman birden fazla satıra veya alana bölünemez (gerekçe metni kullanıcı yazısıdır).
- Önem: `clickfix` 9; `password_reuse`, `phishing_block` 8; `bec_warn` 7; `dlp` eyleme göre
  (`block`, `warn_override` 7; `warn` 6; `mask` 5; `monitor` 4); `phishing_warn` 6; `error` 3;
  `ai_usage` 2; `extension_inventory`, test olayı 1.

**CEF alan eşlemesi:**

| `SiemEvent` alanı | CEF anahtarı | Not |
| --- | --- | --- |
| `ts` | `rt` | Olay zamanı, epoch milisaniye |
| `id` | `externalId` | Olay kimliği (tekrar gönderimde aynı: SIEM tarafında tekilleştirme) |
| `deviceId` | `deviceExternalId` | Cihaz kimliği |
| `userEmail` | `suser` | Kayıtlı cihaz kullanıcısı (varsa) |
| `action` | `act` | `monitor`, `warn`, `warn_override`, `mask`, `block` |
| `domain` | `dhost` | Yalnızca alan adı |
| `channel` | `cs1` (`cs1Label=channel`) | `paste`, `submit`, `file`, … |
| `aiTool` | `cs2` (`cs2Label=aiTool`) | Katalog anahtarı |
| `counts` | `cs3` (`cs3Label=counts`) | `tckn:1,iban:2` (veri türü sırası sabit) |
| `fileMeta.ext` / `fileMeta.sizeKb` | `fileType` / `fsize` | `fsize` bayt (`sizeKb × 1024`) |
| `extensionCount` | `cn1` (`cn1Label=extensionCount`) | Eklenti envanteri |
| `overrideReason`, yoksa `errorCode` | `reason` | |
| `type` | başlıkta imza kimliği | Ad ve önem türe göre |

Tasarım notu: dosya adı sunucuya hiç gelmediği için `fname` yerine CEF'in `fileType` ve `fsize`
alanları kullanılır.

### 4. SSRF koruması

- Hedef ad **bir kez** çözülür; dönen **her** adres izinli olmalıdır (karışık yanıt reddedilir).
  Bağlantı, çözülen adrese sabitlenir (`lookup` her zaman doğrulanan adresi döndürür); ikinci bir
  DNS sorgusu olmadığından DNS yeniden bağlama (rebinding) ile iç ağa yönlenemez. TLS adı ve SNI
  yine yapılandırılan alan adıdır.
- Varsayılan olarak reddedilir: geri döngü, bağlantı yerel (169.254/16, fe80::/10), RFC 1918,
  CGNAT (100.64/10), ULA (fc00::/7), belgeleme ve kıyaslama blokları, NAT64, 6to4, Teredo,
  IPv4-eşlemeli IPv6 biçimleri.
- `SIEM_ALLOW_PRIVATE_NETWORKS=true` (yalnızca kendi kurulumunda, kurum içi SIEM için) bu özel
  aralıklara izin verir. **Her durumda reddedilir:** belirtilmemiş adresler (0.0.0.0/8, ::),
  çok noktaya yayın, 240/4 ve yayın adresi, bulut meta veri adresleri (169.254.169.254,
  100.100.100.200, fd00:ec2::254).
- Hatalar yalnızca sabit kodlarla saklanır ve loglanır (`dns_failed`, `address_blocked`,
  `connect_failed`, `timeout`, `tls_failed`, `http_redirect`, `http_client_error`,
  `http_server_error`, `secret_missing`, `internal_error`); hata metni (adres, URL veya anahtar
  içerebilir) hiçbir yere yazılmaz.

### 5. Teslim çalışanı ve en düşük yetki

- Yeni derlenmiş giriş `dist/siem.js`, yeni compose servisi `siem`: `internal` ve `egress`
  ağları, salt okunur dosya sistemi, `cap_drop: ALL`, `no-new-privileges`, port yok.
- 30 saniyede bir: bekleme süresi dolmuş, en az bir yolu açık kurumlar için imleçten sonraki
  olaylar `(received_at, id)` sırasıyla, en eski önce, en fazla 500 okunur; açık her yola
  gönderilir; **hepsi kabul ettiğinde** imleç ilerler (en az bir kez teslim). Dolu partilerde aynı
  turda en fazla 10 parti işlenir. Hata olursa imleç kalır, kod saklanır, bekleme 30 sn'den
  başlayıp ikiye katlanır (en fazla 15 dk).
- İmleç PostgreSQL `timestamptz` metni olarak (mikrosaniye hassasiyetiyle) taşınır; JavaScript
  `Date` yuvarlaması yüzünden olay atlanmaz veya döngü oluşmaz. Henüz kapanmamış bir kayıt
  işleminin olayını kaçırmamak için yalnızca 10 saniyeden eski `received_at` okunur.
- SIEM kapalıyken açıldığında imleç "şimdi"ye alınır: geçmiş olaylar dökülmez. Kapatılıp tekrar
  açmak da aynı şekilde şimdiden başlar. 90 günlük saklama süresi dolan olaylar zaten silinmiştir.
- **Yetki seçimi:** çalışan, sahip (`BYPASSRLS`) bağlantısıyla **değil**, API ile aynı `sbg_app`
  rolüyle bağlanır. Dışarıya ağ erişimi olan bir konteynere RLS'yi atlayabilen kimlik verilmez.
  Kiracı bilinmeden yapılan tek sorgu `siem_due_tenants(limit)` SECURITY DEFINER işlevidir ve
  yalnızca kiracı kimliklerini döndürür (`device_auth_lookup` ile aynı desen, 0004). Ayarlar,
  mühürlü anahtar ve olaylar sonra `withTenant` içinde, RLS altında okunur. Ayrı bir veritabanı
  rolü (`sbg_siem`) de düşünüldü; API zaten aynı kimlik ve `SBG_SECRET_KEY` ile `egress` ağında
  olduğundan ek bir parola ve migrasyon karmaşası getirip kayda değer bir sınır eklemiyordu.
- Tek sunuculu kurulumda (ADR-0002) tek `siem` örneği çalışır. İmleç güncellemesi "imleç hâlâ
  okunduğu yerdeyse" koşuludur: ayarlar teslim sırasında kaydedilirse eski tur imleci ezmez.

### 6. Konsol API'si

| Uç | Yetki | Açıklama |
| --- | --- | --- |
| `GET /api/v1/console/siem` | `siem:read` (sahip, yönetici) | Ayarlar, `hasSecret`, son durum; izleyici 403 |
| `PUT /api/v1/console/siem` | `siem:write` + MFA + Origin + yazılabilir plan | `siem.update` denetim kaydı (`webhook=on,syslog=off`; URL, host yok) |
| `POST /api/v1/console/siem/rotate-secret` | aynı | Yeni anahtar bir kez; `siem.secret_rotate` |
| `POST /api/v1/console/siem/test` | aynı + kurum başına dakikada 6 | Açık her yola bir `siem_test` olayı; sonuç kodları; `siem.test` (`webhook=ok,syslog=timeout`); teslim durumunu değiştirmez |

Kiracı kimliği yalnızca oturumdan gelir; gövde `.strict()` olduğundan `tenantId` 400 döner.

## Sonuçlar

- Kurumlar olayları kendi SIEM'lerinde ilişkilendirebilir; iki yaygın biçim de desteklenir.
- Sunucu ilk kez kurumun belirlediği adreslere dışarı bağlantı kurar. SSRF koruması, adres
  sabitleme, yalnızca TLS ve kod düzeyinde hata kaydı bu riski sınırlar. Kurum içi SIEM için
  operatörün bilinçli olarak `SIEM_ALLOW_PRIVATE_NETWORKS=true` ayarlaması gerekir.
- En az bir kez teslim: bir yol başarısız olursa, başarılı olan yol da aynı olayları yeniden alır.
  SIEM tarafında `externalId` / `id` ile tekilleştirme önerilir.
- Syslog'un uygulama düzeyi onayı yoktur; başarı "tüm çerçeveler TLS soketine yazıldı" demektir.
- Plan süresi dolunca (ADR-0014) ayarlar salt okunurdur; açık bir aktarım çalışmaya devam eder.
- `SiemEvent` şemasına alan eklemek yeni bir ADR gerektirir (olay şemasıyla aynı kural).
