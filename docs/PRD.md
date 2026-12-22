# PRD — Scanfend Browser Guard v1.0 (MVP)

## Problem

Şirket çalışanları ChatGPT, Gemini, Copilot, Claude ve DeepSeek gibi araçlara müşteri
verisi yapıştırıyor; kimlik avı artık e-posta dışından (Teams, WhatsApp, SMS, arama
reklamı) geliyor ve hepsi tarayıcıda bir sayfa olarak sonuçlanıyor; ClickFix saldırıları
kullanıcıya PowerShell komutu çalıştırtıyor. Global çözümler pahalı,
Türk kişisel verisini tanımıyor ve Türkçe değil.

## Hedef müşteri

Türkiye'de 50–1.000 çalışanlı, Microsoft 365 veya Google Workspace kullanan, KVKK baskısı
altındaki şirketler. Alıcı: BT müdürü / KVKK sorumlusu. Kullanıcı: tüm çalışanlar.

## Personalar

| Persona | İhtiyaç | Gördüğü |
| --- | --- | --- |
| Çalışan | İşini bozmadan uyarılmak | Kısa, Türkçe uyarı kartı; nadiren engelleme sayfası |
| BT yöneticisi | 15 dakikada kurulum, gürültüsüz alarm | Konsol: politika, olaylar, cihaz sağlığı |
| KVKK sorumlusu | Kanıt, rapor, uyumlu tasarım | Gölge AI Raporu PDF, denetim kaydı |

## Özellikler (MVP)

### F1 — Kayıt ve politika
- Yönetici, eklentiyi GPO / Intune / Google Admin ile zorunlu kurar ve yönetilen politika
  ile `tenantId` + `enrollmentToken` verir.
- Eklenti ilk açılışta kaydolur, cihaz kimliği alır, politikayı 5 dakikada bir çeker.
- Sunucuya ulaşılamazsa son politika ile çalışmaya devam eder.

### F2 — GenAI DLP
- Katalogdaki AI sitelerinde: yapıştırma, yazılan metnin gönderimi (Enter / gönder butonu),
  dosya seçimi, sürükle-bırak.
- Dedektörler: TCKN, VKN, TR IBAN, kart (Luhn), toplu e-posta (≥5), toplu telefon (≥5), gizli anahtar ve token (ADR-0017).
- Eylemler (politika ile, veri tipine göre): `monitor`, `warn` (gerekçe sorulur, devam
  edilebilir), `mask` (değerler `***` ile değiştirilerek yapıştırılır), `block`.
- Dosyalar: metin tabanlı dosyalar (`.txt`, `.csv`, `.json`, `.md`) ≤ 2 MB; Office /
  OpenDocument (`.docx`, `.xlsx`, `.pptx`, `.odt`, `.ods`, `.odp`), eski Word/Excel (`.doc`,
  `.xls`) ve PDF dosyaları ≤ 20 MB; resimler (`.png`, `.jpg`, `.gif`, `.webp`, `.bmp`, `.avif`,
  panodan yapıştırılan ekran görüntüleri) ≤ 20 MB cihazda OCR ile içerik olarak taranır. Taranmış
  PDF sayfaları da OCR'dan geçer (ADR-0018, ADR-0019). Bu dosyalar maskelenemez: "maskele"
  varsayılan olarak engeller; yönetici politikada uyar veya izle seçebilir (`dlp.unmaskableFiles`). Taranamayanlar için dosya türü ve boyutu olay olarak kaydedilir.

### F3 — Gölge AI ve SaaS görünürlüğü
- Sadece `packages/ai-catalog` içindeki alan adları için günlük ziyaret sayısı (kullanıcı ×
  alan adı × gün). Katalog dışı hiçbir alan adı kaydedilmez.

### F4 — Şifre koruması
- Kurumsal IdP giriş sayfasında (politikada tanımlı: varsayılan `login.microsoftonline.com`,
  `accounts.google.com`) şifre gönderilirken, cihaza özgü tuzla PBKDF2-SHA256 (600.000
  iterasyon) özeti `chrome.storage.local` içinde saklanır.
- İzinli olmayan bir alan adında şifre alanına yazılan değer gönderilmeden önce özetlenir;
  eşleşirse gönderim durdurulur, kullanıcıya uyarı, sunucuya `password_reuse` olayı (alan
  adı ile, şifre veya özet olmadan).
- Sahte görünmeyen bir sitede kullanıcı kartta "bu sitede kullanmaya devam et"i seçebilir; site
  cihazda hatırlanır ve seçim `warn_override` olarak kaydedilir. Yönetici politikada
  `password.reuse: block` ile bu seçeneği kapatabilir (ADR-0031; kişisel modda ADR-0015 eki).

### F5 — Sahte sayfa ve engel listeleri
- Politikadan gelen engel listesi (yöneticinin eklediği sahte alan adları + ücretsiz phishing listeleri)
  `declarativeNetRequest` dinamik kurallarıyla engelleme sayfasına yönlendirilir.
- Microsoft/Google giriş sayfası görünümü (başlık, logo, form yapısı sezgileri) izinli
  olmayan bir alan adında görülürse uyarı kartı.

### F6 — ClickFix koruması
- Sayfanın panoya yazdığı metin komut deseni içeriyorsa (PowerShell, `mshta`, `cmd /c`,
  `curl ... | sh`, `iex`, base64 kodlu PowerShell) yazma engellenir, uyarı gösterilir,
  `clickfix` olayı üretilir.
- İkinci katman: sayfa metninde "Win+R", "Windows tuşu + R", "Ctrl+V" ve "doğrulama"
  talimat kalıpları birlikte görülürse uyarı.

### F7 — Eklenti envanteri
- Günde bir kez kurulu eklentiler: kimlik, ad, sürüm, izinler, kurulum türü.
- Sunucuda izinlere göre risk puanı (0–100).

### F8 — Konsol
- OIDC ile giriş (Microsoft Entra veya Google), roller: `owner`, `admin`, `viewer`.
- Ekranlar: genel bakış, olaylar, politika, cihazlar (son kalp atışı), eklentiler,
  Gölge AI Raporu (PDF indir), denetim kaydı.

### F9 — İlk çalıştırma bilgilendirmesi
- Eklenti ilk kez çalıştığında kullanıcıya bir kez: ne yaptığı, neyi toplamadığı ve
  şirketin aydınlatma metni bağlantısı (politikadan).

## Faz 2 özellikleri

### F10 — IBAN değişikliği dolandırıcılığı uyarısı (ADR-0009)
- Gmail, Outlook, Yandex ve Yahoo web postasında açılan iletide IBAN varsa ve ileti hesap
  değişikliği bildiriyorsa ya da gönderen daha önce görülmüş bir alan adına benziyorsa
  (`tedarikcii.com.tr`, `tedarikci-tr.com`) uyarı kartı gösterilir.
- İşaretli IBAN kopyalanırken ikinci kez hatırlatılır. Hiçbir şey engellenmez.
- Gönderen alan adları yalnızca cihazda, özetlenmiş olarak tutulur; olay yalnızca
  `bec_warn` + web posta servisi + kanal taşır. Politika: `bec.enabled`.

### F11 — Türkiye kimlik avı paketi (ADR-0010)
- e-Devlet, GİB, SGK, HGS, MHRS, e-Nabız; 14 banka/ödeme markası; PTT ve kargo firmaları;
  Trendyol, Hepsiburada, n11, Amazon, Getir, Yemeksepeti.
- Şifre, T.C. kimlik, kart veya SMS kodu isteyen, markayı başlığında ya da alan adında taşıyan
  ve resmi alan adında olmayan sayfada uyarı kartı (markanın adıyla). Engellemez.
- Resmi alan adı listesi eklentiyle gelir (ağ çağrısı yok); `*.gov.tr` ve ödeme altyapıları
  (BKM, iyzico, PayTR, Param, Sipay) güvenilir sayılır.

### F12 — WhatsApp Web ve Telegram Web DLP (ADR-0011)
- AI araçlarındaki veri türü eylemleri (engelle/uyar/maskele/izle) mesaj kutusuna yapıştırma,
  göndermede ve dosya eklemede de uygulanır. Konsolda ayrı aç/kapa (`dlp.messaging`).
- Olaylar AI kullanımına sayılmaz; raporda "WhatsApp (mesajlaşma)" olarak ayrı görünür.
  Kişi, sohbet veya mesaj bilgisi kaydedilmez.

### F13 — KVKK uyum kanıt paketi (ADR-0012)
- Konsolun Rapor sekmesinden PDF (TR/EN), yalnızca sahip ve yönetici. Dönem varsayılan 30 gün,
  en fazla 90 gün.
- Teknik tedbirler (koruma, tedbir alanı, dönem sonu durumu, olay sayısı); politika geçmişi
  (sürüm, tarih, değişen bölümler, değiştiren yönetici e-postası) ve denetim kaydı zincir
  doğrulaması; olay özetleri (yalnızca sayı); kapsama ve veri minimizasyonu beyanı.
- Hukuki görüş değildir; bu belgede açıkça yazılır.

### F14 — Gömülü kimlik avı ve ClickFix tatbikatı (ADR-0013)
- Yönetici, Politika sekmesinden 1–14 günlük bir kampanya başlatır (senaryolar: sahte oturum açma
  penceresi, ClickFix sahte CAPTCHA). Başlatma/durdurma politika kaydıdır (MFA, sürüm, denetim).
- Her cihaz kampanya süresinde rastgele bir anda, sıradan bir sitede bir kez kaplama görür. Yapay
  zeka araçları, mesajlaşma, web posta, kimlik sağlayıcı ve güvenilir Türk marka siteleri hariç.
- Zararsızdır: giriş alanları salt okunur, panoya hiçbir şey yazılmaz. Alana tıklamak / "Doğrula"
  veya Windows tuşu "düştü", kapatma veya Esc "fark etti" sayılır; her ikisinde Türkçe kısa
  açıklama gösterilir.
- Konsolda "Tatbikat" sekmesi yalnızca cihaz sayılarını ve oranları gösterir; kimin düştüğü
  kaydedilmez ve gösterilmez.

### F15 — Planlar, cihaz sınırı ve deneme süresi (ADR-0014)
- Kendi kurulumunda kurum sınırsızdır (plan yok). Planlar yalnızca barındırılan hizmet içindir:
  orada yeni kurum 30 gün, 25 kullanıcılık denemeyle başlar. Planlar (Deneme, Standart,
  Kurumsal) yalnızca kullanıcı sayısı ve süreyle ayrılır; tüm korumalar her planda açıktır.
- Sayım birimi kullanıcıdır: etkin (iptal edilmemiş, son 30 günde görülmüş) cihazlardaki farklı
  e-posta adresleri; e-postası olmayan her cihaz ayrı sayılır. Sınırın %10 üstüne (en az 2) kadar
  kayıt kabul edilir; sonra yeni kullanıcının cihazı kaydolamaz ama cihazda korumaya devam eder.
  Kayıtlı kullanıcının başka tarayıcısı her zaman kaydolur; kayıtlı cihazlar hiç kesilmez.
- Plan bitince 14 gün ek süre; sonra konsol salt okunur (politika kaydı, rapor yok), yeni cihaz
  kaydolmaz, kayıtlı cihazlar korumaya ve raporlamaya devam eder. Veri silinmez.
- Konsolda plan satırı ve bandı (%90, sınır aşımı, ek süre, süre bitti), cihaz iptali.
- Plan yalnızca operatör komutuyla değişir.

### F16 — Araya giren (AiTM) vekil giriş sayfası tespiti (ADR-0020)
- Gerçek Microsoft (Entra, Microsoft hesabı) veya Google giriş sayfasının başlangıç verisi resmi
  olmayan bir alan adında görülürse sayfa vekil sayılır (Evilginx türü).
- Varsayılan: sekme engel sayfasına yönlendirilir, şifre yazılamaz. Yönetici `phishing.aitm` ile
  uyar'a çevirebilir. Kimlik sağlayıcı ve izinli alan adları hariç.
- Olay `phishing_block` / `phishing_warn`; yeni alan yok.

### F17 — SIEM aktarımı (ADR-0021)
- Yönetici (sahip veya yönetici rolü, iki adımlı doğrulamayla) konsolun Entegrasyonlar
  sekmesinden kurum başına iki yolu ayrı ayrı veya birlikte açar: HTTPS webhook (JSON, istek
  başına en fazla 200 olay, HMAC-SHA256 imzalı) ve TLS üzerinden Syslog (RFC 5425/5424, CEF).
- Gönderilen yalnızca olay özetidir (sunucudaki olay alanları, cihaz kimliği ve kullanıcı
  e-postası); tatbikat ve kalp atışı olayları gönderilmez. İlk açılışta geçmiş dökülmez.
- Webhook imza anahtarı yalnızca oluşturulduğunda bir kez gösterilir; test düğmesi açık yollara
  bir deneme olayı yollar; son başarılı gönderim ve son hata (kod) konsolda görünür.
- Teslim en az bir kezdir; hata olursa olaylar bekletilir ve artan aralıklarla yeniden denenir.
- İç ağ, geri döngü ve meta veri adreslerine bağlanılmaz; kurum içi SIEM için operatör
  `SIEM_ALLOW_PRIVATE_NETWORKS=true` ayarlar (meta veri adresleri yine reddedilir).
- Her değişiklik denetim kaydına yazılır (`siem.update`, `siem.secret_rotate`, `siem.test`).

### F18 — MSSP çoklu kiracı konsolu (ADR-0023)
- Hizmet sağlayıcı personeli birden çok müşteri kurumunu tek girişle yönetir: her müşteri kurumu
  kişiyi kendi yöneticisi olarak davet eder (aynı e-posta, aynı giriş sağlayıcısı); kurum başına
  ayrı rol ve ayrı iki adımlı doğrulama. Kurumlar arası süper kullanıcı yoktur.
- İki veya daha fazla kurumu olan kişi başlıktaki **kurum seçicisi** ile kurum değiştirir. Her
  değiştirmede yeni bir oturum açılır; iki adımlı doğrulama yalnızca kimlik sağlayıcıdan geliyorsa
  taşınır, konsolda yapılan doğrulama hedef kurumda yeniden istenir. Oturum süresi uzamaz.
- **Müşteriler** sayfası her kurum için yalnızca sayıları gösterir: plan durumu, kullanıcı sayısı,
  son 7 günün olay sayıları türe göre, son olay zamanı; satırdan o kuruma geçilir. İzleyici rolü
  de görür. Tatbikat ve kalp atışı olayları sayılmaz.
- Değiştirme her iki kurumun denetim kaydına yazılır (`session.switch_out`, `session.switch_in`);
  kaynak kurum hedef kurumun adını görmez. Süresi dolmuş kurumda konsol salt okunurdur.

### F19 — Konsoldan yönetici ve kayıt jetonu yönetimi (ADR-0024)

- İlk sahip operatör CLI'si ile oluşturulduktan sonra kurum yöneticilerini ve kayıt jetonlarını
  konsoldan yönetir; CLI ilk kurulum ve kurtarma için kalır.
- **Yöneticiler** sekmesi (sahip ve yönetici görür): e-posta, giriş sağlayıcısı, rol, durum
  (davet edildi / etkin), iki adımlı doğrulama, son giriş. Sahip, MFA'lı oturumla davet eder
  (yalnızca sunucuda tanımlı sağlayıcılar), rol değiştirir ve kaldırır; kaldırma bekleyen daveti de
  iptal eder. Rol değişikliği ve kaldırma kişinin bu kurumdaki oturumunu hemen kapatır. Kurumda her
  zaman en az bir sahip kalır; sahip kendi rolünü değiştiremez, kendini kaldıramaz.
- **Dağıtım** sekmesi (sahip ve yönetici): `tenantId` ve `apiBaseUrl`; kayıt jetonları listesi
  (kısa kimlik, tarihler, durum, o jetonla kaydolan cihaz sayısı); 1–365 gün geçerli jeton
  oluşturma (varsayılan 90) ve iptal. Yeni jeton yalnızca bir kez gösterilir; kopyalanabilir
  dağıtım değerleri ve dolu Windows betik komutu ile birlikte.
- Tüm değişiklikler MFA, aynı köken kontrolü, hız sınırı ve denetim kaydıyla.

## Kapsam dışı (v1.0)

Safari (Firefox, Brave ve Opera: ADR-0022); ikili dosya içeriği taraması; oturum
çalma tespiti; yapay zeka ajanı denetimi; mobil.

## Başarı ölçütleri

| Ölçüt | Hedef |
| --- | --- |
| Sayfa yüklenmesine eklenen gecikme | p95 < 50 ms |
| Dedektör hatalı alarm | < %1 |
| Dedektör yakalama | > %98 |
| Kurulumdan ilk olaya | < 10 dakika |
| Açık kritik/yüksek güvenlik bulgusu | 0 |

## Gölge AI Raporu (satış aracı)

14 günlük izleme modunun çıktısı, PDF:
1. Kapak: şirket, tarih aralığı, kapsanan cihaz sayısı
2. Kullanılan AI araçları: araç, kullanıcı sayısı, ziyaret sayısı
3. Hassas veri denemeleri: veri tipi × araç (sadece sayılar)
4. Riskli eklentiler: ilk 10
5. ClickFix ve şifre tekrar olayları
6. Öneriler ve Browser Guard politikası önerisi
