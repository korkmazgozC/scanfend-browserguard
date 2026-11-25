# Scanfend Browser Guard

**[Türkçe](#türkçe) · [English](#english)**

Chrome ve Edge için kurumsal tarayıcı koruması: yapay zeka araçlarına kişisel veri sızıntısını,
kimlik avını ve ClickFix saldırılarını **tarayıcıda, cihazda** durdurur.

Enterprise browser protection for Chrome and Edge: stops personal-data leaks to AI tools,
phishing and ClickFix attacks **in the browser, on the device**.

> Özel depo. Tüm hakları saklıdır. · Private repository. All rights reserved.

---

## Türkçe

### İçindekiler

1. [Ürün nedir?](#1-ürün-nedir)
2. [Neyi korur?](#2-neyi-korur)
3. [Gizlilik: ne toplanır, ne toplanmaz](#3-gizlilik-ne-toplanır-ne-toplanmaz)
4. [Mimari](#4-mimari)
5. [Hızlı başlangıç (geliştirici)](#5-hızlı-başlangıç-geliştirici)
6. [Sunucu kurulumu](#6-sunucu-kurulumu)
7. [Eklentiyi cihazlara dağıtma](#7-eklentiyi-cihazlara-dağıtma)
8. [Yönetim konsolu kullanım kılavuzu](#8-yönetim-konsolu-kullanım-kılavuzu)
9. [Çalışanın gördükleri](#9-çalışanın-gördükleri)
10. [Güvenlik ve zafiyet bildirimi](#10-güvenlik-ve-zafiyet-bildirimi)
11. [Depo yapısı ve dokümanlar](#11-depo-yapısı-ve-dokümanlar)

### 1. Ürün nedir?

Scanfend Browser Guard üç parçadan oluşur:

| Parça | Ne yapar |
| --- | --- |
| **Eklenti** (Chrome / Edge, Manifest V3) | Çalışanın tarayıcısında çalışır. Tüm algılama ve engelleme burada, cihazda yapılır. |
| **Sunucu** (API + PostgreSQL) | Kurum politikasını eklentilere dağıtır, olay **özetlerini** toplar. İçerik görmez. |
| **Yönetim konsolu** (web) | BT/güvenlik ekibi politikayı düzenler, olayları ve cihazları izler, rapor alır. |

Eklenti kurum yöneticisi tarafından grup ilkesi (GPO), Intune veya Google Yönetici Konsolu ile
**zorunlu** kurulur. Kullanıcı kaldıramaz veya kapatamaz.

### 2. Neyi korur?

| Koruma | Açıklama |
| --- | --- |
| **Yapay zekaya veri sızıntısı (DLP)** | ChatGPT, Gemini, Copilot, Claude ve katalogdaki diğer araçlara TC kimlik no, vergi kimlik no, TR IBAN, kart numarası, toplu e-posta veya telefon yapıştırılması, sürüklenmesi, gönderilmesi ya da metin dosyası olarak yüklenmesi. Veri türü başına eylem seçilir: **izle, uyar** (gerekçe ister), **maskele** veya **engelle**. 5 MB'a kadar metnin tamamı taranır. Daha büyük metne politika karar verir (varsayılan: engelle). |
| **Mesajlaşmada veri sızıntısı** | Aynı kurallar **WhatsApp Web** ve **Telegram Web** mesaj kutusunda da uygulanır (yalnızca mesaj kutusu; arama kutusu ve sohbet içeriği okunmaz). Politikadan ayrıca kapatılabilir. Olaylar yapay zeka kullanımına sayılmaz. |
| **Kimlik avı** | Kurumsal oturum açma sayfanızı (Microsoft, Google) taklit eden siteler işaretlenir. **Türkiye paketi:** e-Devlet ve kamu siteleri, bankalar, kargo ve e-ticaret firmalarını taklit edip şifre, T.C. kimlik no, kart veya SMS kodu isteyen sayfalar markanın adıyla uyarılır. Engel listesindeki alan adları açılmadan eklentinin engelleme sayfasına yönlendirilir. |
| **IBAN değişikliği dolandırıcılığı** | Gmail ve Outlook web postasında "hesap numaramız değişti" diyen ve yeni bir IBAN veren e-posta açıldığında uyarı çıkar; gönderen alan adı daha önce yazıştığınız bir alan adına benziyorsa (ör. `tedarikcii.com.tr`) ayrıca uyarır. IBAN'ı kopyalarken bir kez daha hatırlatır. Gönderen alan adları yalnızca cihazda, özet olarak tutulur. |
| **Şifre yeniden kullanımı** | Kurumsal şifre kurum dışı bir sitede yazılırsa alan temizlenir ve gönderim durdurulur. Şifre yalnızca bellekte, tek yönlü özet (PBKDF2) olarak karşılaştırılır, hiçbir yere gönderilmez. |
| **ClickFix** | "Robot olmadığınızı doğrulayın: Win+R'ye basın, yapıştırın" tuzağı. Sayfa panoya komut yazmaya çalıştığı anda engellenir. Sayfadaki bu tür yönergeler ayrıca uyarılır. |
| **Gölge yapay zeka görünürlüğü** | Hangi yapay zeka araçlarının kaç kez kullanıldığı günlük sayı olarak raporlanır (PDF). |
| **Eklenti envanteri** | Cihazlardaki diğer tarayıcı eklentileri ve izinleri toplanır. En riskli 10 eklenti raporda listelenir. |
| **Kimlik avı ve ClickFix tatbikatı** | Konsoldan başlatılan zararsız tatbikat: her cihaz kampanya süresinde bir kez sahte bir oturum açma penceresi veya sahte CAPTCHA görür, ardından Türkçe kısa bir açıklama alır. Sonuçlar yalnızca toplam sayıdır. |
| **KVKK uyum kanıt paketi** | KVKK m.12 kapsamındaki teknik tedbirlerin, politika geçmişinin ve olay sayılarının yer aldığı PDF (yalnızca sahip ve yönetici). |

**İzleme modu (`monitor_only`):** Deneme döneminde DLP yalnızca kaydeder, engellemez. Kimlik avı
engel listesi ve ClickFix yine engeller.

### 3. Gizlilik: ne toplanır, ne toplanmaz

**Cihazdan asla çıkmayanlar:** Yapıştırılan veya yazılan metin, istemler, form ve dosya içerikleri,
şifreler ve şifre özetleri, tam web adresleri, tarama geçmişi, algılanan değerin kendisi.

**Sunucuya giden olay** sabit bir şemadadır (`packages/contracts/src/event.ts`, `.strict()`):

- olay türü ve zamanı;
- alan adının kök kısmı (ör. `example.com`, yol/sorgu yok);
- yapay zeka aracının katalog anahtarı;
- uygulanan eylem ve kanal;
- algılanan veri türlerinin **sayısı**;
- kullanıcının yazdığı gerekçe (en fazla 200 karakter);
- dosya uzantısı ve boyutu;
- eklenti envanteri;
- tatbikat: kampanya kimliği, senaryo ve sonuç (alan adı yok).

**Diğer kurallar:**

- Olaylar 90 gün sonra otomatik silinir.
- Kurum (işveren) veri sorumlusu, Scanfend veri işleyendir (KVKK / GDPR).
- Mağaza gizlilik politikası: `docs/store/privacy-policy.tr.html`.

### 4. Mimari

```
 Çalışanın tarayıcısı                          Scanfend sunucusu (tek sunucu, Docker Compose)
┌─────────────────────────────────┐   HTTPS   ┌──────────────────────────────────────────┐
│ Eklenti                         │ ────────► │ Caddy (TLS, güvenlik başlıkları)         │
│  içerik betikleri (sayfada)     │  özet     │  ├─ /api  → Fastify API (Zod, RLS)       │
│   DLP · kimlik avı · ClickFix   │  olaylar  │  └─ /     → Yönetim konsolu (React)      │
│  arka plan (service worker)     │ ◄──────── │ PostgreSQL 16 (kiracı başına satır       │
│   kayıt · politika · kuyruk     │  politika │   güvenliği, aylık bölümleme)            │
└─────────────────────────────────┘           │ maintenance (günlük: 90 gün silme)       │
                                              └──────────────────────────────────────────┘
```

Ayrıntı: `docs/ARCHITECTURE.md`.

### 5. Hızlı başlangıç (geliştirici)

Gereksinimler: Node.js 22, pnpm 12, Docker (entegrasyon testleri ve yığın için).

```bash
pnpm install
pnpm build            # tüm paketler (eklenti: apps/extension/dist)
pnpm lint             # ESLint + güvenlik kuralları + manifest izin kapısı
pnpm typecheck
pnpm test             # birim + entegrasyon (Testcontainers ile PostgreSQL)
pnpm test:e2e         # Playwright, eklenti yüklü Chromium
pnpm dev:ext          # eklentiyi izleme modunda derle
```

Eklentiyi elle denemek için:

1. `chrome://extensions` sayfasını açın.
2. **Geliştirici modu**nu açın.
3. **Paketlenmemiş öğe yükle** ile `apps/extension/dist` klasörünü seçin.

Çalışma kuralları (içerik cihazdan çıkmaz, `fetch` tek modülde, `innerHTML` yasak, yeni izin = ADR
gibi): `CLAUDE.md`. Her değişiklikten önce `pnpm lint && pnpm typecheck && pnpm test` yeşil
olmalıdır.

### 6. Sunucu kurulumu

Tek bir Linux sunucuda Docker Compose ile kurulur. Ayrıntılı adımlar: `infra/README.md`.

```bash
cp infra/.env.example infra/.env      # değerleri doldurun (parolalar: openssl rand -hex 32)
docker compose -f infra/docker-compose.yml --env-file infra/.env up -d --build
```

Servisler:

| Servis | Görev |
| --- | --- |
| `caddy` | Dışarıya açık tek servis. TLS (Let's Encrypt), güvenlik başlıkları. |
| `api` | Fastify API. |
| `postgres` | Veritabanı. |
| `migrate` | Şema güncellemesi; açılışta bir kez çalışır. |
| `maintenance` | Günlük bakım: bölümleri açar, 90 günden eski olayları siler. |

**İlk kurum, yönetici ve kayıt jetonu** (operatör komutu):

```bash
alias sbg-admin='docker compose -f infra/docker-compose.yml run --rm -T migrate node dist/admin.js'
sbg-admin tenant:create "Örnek A.Ş."                  # 30 günlük, 25 kullanıcılık denemeyle başlar
sbg-admin admin:invite <tenantId> google it@ornek.com.tr owner
sbg-admin token:create <tenantId> 90
sbg-admin plan:set <tenantId> standard 250 2027-12-01  # satın alınca: plan, kullanıcı sınırı, son gün
```

Planlar, kullanıcı sınırı ve süre bitince olanlar: ADR-0014; fiyatlar: `docs/PRICING.md`.

Yedekleme (`infra/backup.sh`, şifreli ve sunucu dışı) ve geri yükleme de `infra/README.md`
içindedir.

### 7. Eklentiyi cihazlara dağıtma

Adım adım kılavuz: **`docs/DEPLOYMENT.md`**. Hazır şablonlar `deploy/` klasöründe:

| Ortam | Şablon |
| --- | --- |
| GPO / Intune (Windows) | `deploy/windows/scanfend-policy.ps1`: Chrome ve Edge için zorunlu kurulum ve yapılandırma |
| Google Yönetici Konsolu | `deploy/google-admin/policy-for-extensions.json` |
| macOS (Jamf, Intune, Kandji) | `deploy/macos/scanfend-browser-guard.mobileconfig` |

Eklentiye verilen üç değer: `tenantId`, `enrollmentToken`, `apiBaseUrl` (https). İsteğe bağlı
olarak `privacyNoticeUrl` (çalışan aydınlatma metni) de verilebilir.

### 8. Yönetim konsolu kullanım kılavuzu

#### 8.1 Giriş ve roller

Konsol adresi `https://<alan-adınız>/`.

- Giriş **Google** veya **Microsoft Entra ID** hesabıyla yapılır. Yalnızca önceden davet edilmiş
  e-postalar girebilir.
- Oturum 8 saat sürer. Çerezler HttpOnly, Secure ve SameSite=Strict'tir.

| Rol | Görür | Değiştirir |
| --- | --- | --- |
| **Sahip** (owner) | Her şey | Politika, yöneticiler |
| **Yönetici** (admin) | Her şey | Politika |
| **İzleyici** (viewer) | KVKK kanıt paketi dışında her şey | Hiçbir şey |

Yönetici ekleme şimdilik operatör komutuyla yapılır (`admin:invite`).

#### 8.2 İki adımlı doğrulama (Güvenlik sekmesi)

Politika değiştirmek için oturumun ikinci faktörle doğrulanmış olması gerekir. Kimlik sağlayıcınız
bunu garanti etmiyorsa (ör. kişisel Gmail):

1. **Güvenlik** sekmesine gidin. Bu adım girişten sonraki 15 dakika içinde yapılmalıdır.
2. QR kodu Google Authenticator, Microsoft Authenticator veya benzeri bir uygulamayla okutun.
3. Uygulamadaki 6 haneli kodu girin.
4. Size gösterilen **10 kurtarma kodunu** güvenli bir yere kaydedin. Her biri bir kez kullanılır.

Sonraki girişlerde politika değiştirmeden önce 6 haneli kod istenir. Telefon kaybolursa kurtarma
kodu kullanın. Hepsi kaybolduysa operatör sıfırlama adımı `infra/README.md` içindedir.

#### 8.3 Olaylar

Son olaylar: DLP (izlendi, uyarıldı, uyarı aşıldı, maskelendi, engellendi), kimlik avı, şifre
yeniden kullanımı, ClickFix, IBAN dolandırıcılığı uyarısı, eklenti envanteri, hatalar. Olay türüne
göre süzülebilir. Uyarıyı aşan kullanıcının yazdığı gerekçe burada görünür. Mesajlaşma olaylarında
"Site" sütununda uygulamanın alan adı (ör. `web.whatsapp.com`) görünür. İçerik hiçbir zaman
görünmez, çünkü sunucuya hiç gelmez. Tatbikat olayları bu listede gösterilmez (bkz. 8.10).

#### 8.4 Cihazlar

Kayıtlı her cihaz için:

- durum ve son görülme zamanı;
- tarayıcı, eklenti sürümü ve işletim sistemi;
- kayıt tarihi.

72 saattir kalp atışı gelmeyen cihaz **kırmızı** görünür. Bu, eklentinin kaldırıldığını veya
cihazın kapalı olduğunu gösterebilir.

#### 8.5 Eklentiler

Cihazlarda kurulu tarayıcı eklentileri, günde bir kez toplanır. Her eklenti için ad, kimlik, sürüm,
kurulum türü, izinler, kaç cihazda görüldüğü ve 0-100 risk puanı gösterilir. Puan izinlere ve kurulum
türüne göre sunucuda hesaplanır: **70 ve üstü Yüksek** (kırmızı), **40 ve üstü Orta**. En riskliler
üstte listelenir. Eklentinin içeriği veya tarama verisi toplanmaz.

#### 8.6 Politika

| Ayar | Açıklama |
| --- | --- |
| **Mod** | `Uygula` (normal) veya `Yalnızca izle` (deneme: DLP engellemez, yalnızca kaydeder) |
| **DLP: veri türüne göre eylem** | TCKN, VKN, IBAN, kart, toplu e-posta, toplu telefon için ayrı ayrı: İzle / Uyar / Maskele / Engelle |
| **DLP: 5 MB üstü metin** | Tam taranamayan büyük metin: Engelle (önerilen) veya Uyar |
| **DLP: mesajlaşma uygulamaları** | Aynı kuralları WhatsApp Web ve Telegram Web'de de uygula (varsayılan açık) |
| **İzinli yapay zeka araçları** | Kurumun onayladığı araçlar. DLP yine çalışır, raporda "izinli" görünür. |
| **Şifre koruması** | Kurumsal oturum açma alan adları (IdP) ve şifrenin girilebileceği ek alan adları |
| **Kimlik avı** | Engel listesi açık/kapalı |
| **ClickFix** | Açık/kapalı; Uyar veya Engelle |
| **IBAN değişikliği dolandırıcılığı** | Web postada uyarı açık/kapalı |
| **Kimlik avı ve ClickFix tatbikatı** | Senaryolar ve süre (1–14 gün) seçilip **Kampanya başlat**; etkin kampanya **Kampanyayı durdur** ile bitirilir (bkz. 8.10) |

Kaydedince yeni sürüm oluşur. Eklentiler birkaç dakika içinde alır. Aynı anda iki yönetici
değiştirirse ikincisi uyarılır ve güncel sürüm yeniden yüklenir. Her değişiklik değiştirilemez
denetim kaydına (hash zinciri) yazılır.

#### 8.7 Rapor (Gölge AI Raporu)

Tarih aralığı seçin (en fazla 90 gün) ve Türkçe ya da İngilizce PDF indirin. Raporda:

- kapsanan cihaz sayısı;
- yapay zeka araçlarının kullanım sayıları;
- izinli ve izinsiz araç ayrımı;
- DLP olay özetleri;
- en riskli 10 tarayıcı eklentisi.

Yalnızca sayılar vardır, içerik yoktur. Deneme döneminde `Yalnızca izle` moduyla birlikte
kullanılması önerilir.

#### 8.8 KVKK uyum kanıt paketi

Rapor sekmesindeki ikinci kart; yalnızca **sahip** ve **yönetici** görür. Dönem varsayılan olarak
son 30 gündür (en fazla 90). Türkçe veya İngilizce PDF'te:

1. **Teknik tedbirler:** her koruma, desteklediği KVKK tedbir alanı, dönem sonundaki durumu ve
   dönemdeki olay sayısı;
2. **Politika geçmişi:** dönemdeki değişiklikler (sürüm, tarih, değişen bölümler, değiştiren
   yöneticinin e-postası) ve denetim kaydı hash zincirinin doğrulama sonucu;
3. **Olay özetleri:** veri türü × eylem ve diğer korumaların toplamları (yalnızca sayılar);
4. **Kapsama ve veri minimizasyonu:** cihaz durumu ve ürünün neyi toplamadığına dair beyan.

Belge hukuki görüş değildir. Her indirme denetim kaydına yazılır.

#### 8.9 Denetim kaydı

Konsol ve sunucu operatörü işlemlerinin değiştirilemez kaydı: girişler, iki adımlı doğrulama,
politika değişiklikleri, rapor indirmeleri, davet ve kayıt anahtarı işlemleri. Her kayıtta zaman,
yapan kişi, işlem ve kısa ayrıntı vardır. Kayıtlar birbirine hash zinciriyle bağlıdır ve sayfa her
açıldığında sunucuda doğrulanır. Zincir bozulursa (kayıt veritabanında değiştirilmişse) kırmızı
uyarı çıkar. Bütün roller görebilir.

#### 8.10 Tatbikat

1. **Politika** → **Kimlik avı ve ClickFix tatbikatı**: senaryoları (sahte oturum açma penceresi,
   ClickFix sahte CAPTCHA) ve süreyi seçip **Kampanya başlat**, ardından **Kaydet** (iki adımlı
   doğrulama gerekir).
2. Her cihaz kampanya süresinde rastgele bir anda, sıradan bir sitede tatbikatı **bir kez** görür.
   Yapay zeka araçları, mesajlaşma, web posta, kimlik sağlayıcı sayfaları ve bankalar/e-Devlet
   gibi güvenilir sitelerde gösterilmez.
3. Tatbikat zararsızdır: giriş alanları salt okunurdur (yazılan hiçbir şey yoktur), panoya bir şey
   kopyalanmaz. Alana tıklamak, "Doğrula" düğmesi veya Windows tuşu "tuzağa düştü"; kapatma veya
   Esc "fark etti" sayılır.
4. **Tatbikat** sekmesi kampanya ve senaryo başına cihaz sayılarını ve oranları gösterir:
   gösterildi, tuzağa düştü, fark etti, tepki yok. Kimin düştüğü kaydedilmez ve gösterilmez.

### 9. Çalışanın gördükleri

- **İlk kurulumda** bir karşılama sayfası açılır: eklenti ne yapar, ne toplar, ne toplamaz.
  Kurumunuz bağlantı verdiyse aydınlatma metni de buradadır.
- **Engelle:** "Hassas veri engellendi" kartı. İçerik yapıştırılmaz veya gönderilmez.
- **Uyar:** Kart gerekçe ister. Gerekçe yazılıp "Devam" denirse içerik gider ve işlem kaydedilir.
- **Maskele:** Kişisel veriler `*` ile değiştirilerek yapıştırılır.
- **Kimlik avı / engel listesi:** Sayfa yerine eklentinin engelleme sayfası açılır. Türk marka
  taklitlerinde kart, taklit edilen markayı ve sayfa türünü söyler (ör. "Olası sahte kargo sayfası").
- **ClickFix:** "Şüpheli komut engellendi" kartı. Komut panoya ulaşmaz.
- **IBAN değişikliği:** Açılan e-postada uyarı kartı; IBAN kopyalanırken bir hatırlatma daha.
- **Mesajlaşma:** WhatsApp/Telegram mesaj kutusunda DLP kartları ("… WhatsApp üzerinden
  gönderilemez").
- **Tatbikat:** Bir kez sahte bir pencere, ardından "Bu bir güvenlik tatbikatıydı" açıklaması.

Kartlar sayfadan yalıtılmış bir katmanda gösterilir. Sayfa kartı okuyamaz veya değiştiremez.

### 10. Güvenlik ve zafiyet bildirimi

- Güvenlik ilkeleri ve tehdit modeli: `docs/SECURITY.md`.
- Son yayın öncesi güvenlik turu (bulgular, ZAP sonuçları, saldırgan sayfa testleri):
  `docs/SECURITY-REVIEW-S4-07.md`.
- CI her değişiklikte şunları çalıştırır: gitleaks, ESLint güvenlik kuralları, Semgrep, CodeQL,
  OSV-Scanner, Trivy, SBOM ve manifest izin kapısı. Sürümlerde OWASP ZAP ve tekrarlanabilir build
  kontrolü de çalışır.
- Zafiyet bildirimi: sunucudaki `/.well-known/security.txt` adresindeki iletişim. Kritik bulgu için
  72 saatte yama hedeflenir.

### 11. Depo yapısı ve dokümanlar

```
apps/extension     Eklenti (MV3): içerik betikleri, arka plan, uyarı arayüzü, e2e testleri
apps/api           API (Fastify), operatör komutu, günlük bakım
apps/console       Yönetim konsolu (React + Vite)
packages/contracts Ortak Zod şemaları (olay, politika, konsol)
packages/detectors-tr  TCKN / VKN / IBAN / kart dedektörleri
packages/ai-catalog    Yapay zeka araçları kataloğu
packages/db        SQL göçleri (RLS)
infra/             Docker Compose, Caddy, yedekleme, ZAP kuralları
deploy/            GPO / Intune / Google Admin / macOS şablonları
docs/              PRD, mimari, güvenlik, dedektörler, yol haritası, ADR'ler, mağaza, dağıtım
test/malicious-pages  Saldırgan test sayfaları
```

| Doküman | İçerik |
| --- | --- |
| `docs/PRD.md` | Ürün gereksinimleri |
| `docs/ARCHITECTURE.md` | Mimari, API uçları, tablolar, olay ve politika şemaları |
| `docs/SECURITY.md` | Güvenlik kuralları, tehdit modeli, CI kapıları |
| `docs/DETECTORS.md` | Dedektörler ve test vektörleri |
| `docs/ROADMAP.md` | Yol haritası ve kabul kriterleri |
| `docs/DEPLOYMENT.md` | Dağıtım kılavuzu |
| `docs/MANUAL-TEST.md` | Kurulu eklentiyi elle deneme senaryoları |
| `docs/adr/` | Mimari kararlar |
| `docs/store/` | Mağaza metinleri, gizlilik politikası, ekran görüntüleri |
| `infra/README.md` | Sunucu kurulumu, bakım, yedekleme |

---

## English

### Contents

1. [What is it?](#1-what-is-it)
2. [What does it protect against?](#2-what-does-it-protect-against)
3. [Privacy: what is and is not collected](#3-privacy-what-is-and-is-not-collected)
4. [Architecture](#4-architecture)
5. [Quick start (developers)](#5-quick-start-developers)
6. [Server installation](#6-server-installation)
7. [Deploying the extension](#7-deploying-the-extension)
8. [Admin console user guide](#8-admin-console-user-guide)
9. [What employees see](#9-what-employees-see)
10. [Security and vulnerability reporting](#10-security-and-vulnerability-reporting)
11. [Repository layout and documents](#11-repository-layout-and-documents)

### 1. What is it?

Scanfend Browser Guard has three parts:

| Part | What it does |
| --- | --- |
| **Extension** (Chrome / Edge, Manifest V3) | Runs in the employee's browser. All detection and blocking happens here, on the device. |
| **Server** (API + PostgreSQL) | Distributes the organisation's policy to extensions and collects event **summaries**. It never sees content. |
| **Admin console** (web) | IT/security staff edit the policy, monitor events and devices, and download reports. |

Administrators **force-install** the extension through Group Policy (GPO), Intune or the Google
Admin console. Users cannot remove or disable it.

### 2. What does it protect against?

| Protection | Description |
| --- | --- |
| **Data leaks to AI tools (DLP)** | Turkish national ID numbers, tax IDs, TR IBANs, card numbers, and bulk email addresses or phone numbers pasted, dropped, submitted or uploaded as text files to ChatGPT, Gemini, Copilot, Claude and the other catalogued tools. The action is set per data type: **monitor, warn** (asks for a reason), **mask** or **block**. Text up to 5 MB is scanned in full. For larger text the policy decides (default: block). |
| **Data leaks in messaging** | The same rules apply in the **WhatsApp Web** and **Telegram Web** message box (the message box only; the search box and chats are not read). It can be turned off separately in the policy. These events do not count as AI usage. |
| **Phishing** | Sites imitating your corporate sign-in page (Microsoft, Google) are flagged. **Turkey pack:** pages that imitate e-Devlet and other government sites, banks, delivery and e-commerce companies and ask for a password, national ID, card or SMS code are flagged with the brand's name. Blocklisted domains are redirected to the extension's block page before they load. |
| **IBAN-change fraud** | In Gmail and Outlook on the web, opening an email that says "our account number has changed" and gives a new IBAN shows a warning; it warns again if the sender's domain looks like one you have corresponded with (e.g. `tedarikcii.com.tr`). Copying the IBAN shows one more reminder. Sender domains are kept only on the device, as digests. |
| **Password reuse** | If the corporate password is typed on an outside site, the field is cleared and the submission stopped. The password is compared only in memory as a one-way hash (PBKDF2) and is never sent anywhere. |
| **ClickFix** | The "verify you are human: press Win+R and paste" trap. Blocked the moment a page tries to write a command to the clipboard. Such instructions on a page are also flagged. |
| **Shadow AI visibility** | Which AI tools are used, and how often, reported as daily counts (PDF). |
| **Extension inventory** | Other browser extensions on devices and their permissions are collected. The 10 riskiest appear in the report. |
| **Phishing and ClickFix drills** | A harmless drill started from the console: during the campaign each device sees a fake sign-in window or a fake CAPTCHA once, followed by a short explanation. Results are totals only. |
| **KVKK compliance evidence pack** | A PDF with the technical measures under KVKK Article 12, the policy history and event counts (owners and admins only). |

**Monitor-only mode:** During a trial, DLP only records and never blocks. The phishing blocklist and
ClickFix protection still block.

### 3. Privacy: what is and is not collected

**Never leaves the device:** pasted or typed text, prompts, form and file contents, passwords and
password hashes, full web addresses, browsing history, the detected value itself.

**Events sent to the server** follow a fixed schema (`packages/contracts/src/event.ts`, `.strict()`):

- event type and time;
- the registrable domain (e.g. `example.com`, no path or query);
- the AI tool's catalog key;
- the action taken and the channel;
- **counts** of the detected data types;
- the reason a user typed (max. 200 characters);
- file extension and size;
- the extension inventory;
- drills: campaign id, scenario and outcome (no domain).

**Other rules:**

- Events are deleted automatically after 90 days.
- The organisation (employer) is the data controller; Scanfend is the data processor (GDPR / KVKK).
- Store privacy policy: `docs/store/privacy-policy.en.html`.

### 4. Architecture

```
 Employee's browser                            Scanfend server (single host, Docker Compose)
┌─────────────────────────────────┐   HTTPS   ┌──────────────────────────────────────────┐
│ Extension                       │ ────────► │ Caddy (TLS, security headers)            │
│  content scripts (in the page)  │  event    │  ├─ /api  → Fastify API (Zod, RLS)       │
│   DLP · phishing · ClickFix     │  summaries│  └─ /     → Admin console (React)        │
│  background (service worker)    │ ◄──────── │ PostgreSQL 16 (row-level security per    │
│   enrol · policy · queue        │  policy   │   tenant, monthly partitions)            │
└─────────────────────────────────┘           │ maintenance (daily: 90-day deletion)     │
                                              └──────────────────────────────────────────┘
```

Details: `docs/ARCHITECTURE.md`.

### 5. Quick start (developers)

Requirements: Node.js 22, pnpm 12, Docker (for integration tests and the stack).

```bash
pnpm install
pnpm build            # all packages (extension: apps/extension/dist)
pnpm lint             # ESLint + security rules + manifest permission gate
pnpm typecheck
pnpm test             # unit + integration (PostgreSQL via Testcontainers)
pnpm test:e2e         # Playwright, Chromium with the extension loaded
pnpm dev:ext          # build the extension in watch mode
```

To try the extension by hand:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Use **Load unpacked** and select `apps/extension/dist`.

Working rules (content never leaves the device, `fetch` in one module only, no `innerHTML`, a new
permission requires an ADR, and so on): `CLAUDE.md`. Before every change,
`pnpm lint && pnpm typecheck && pnpm test` must be green.

### 6. Server installation

The server runs on a single Linux host with Docker Compose. Step-by-step instructions are in
`infra/README.md`.

```bash
cp infra/.env.example infra/.env      # fill in the values (passwords: openssl rand -hex 32)
docker compose -f infra/docker-compose.yml --env-file infra/.env up -d --build
```

Services:

| Service | Role |
| --- | --- |
| `caddy` | The only public service. TLS (Let's Encrypt), security headers. |
| `api` | Fastify API. |
| `postgres` | Database. |
| `migrate` | Schema updates; runs once at start-up. |
| `maintenance` | Daily maintenance: creates partitions, deletes events older than 90 days. |

**First tenant, administrator and enrolment token** (operator CLI):

```bash
alias sbg-admin='docker compose -f infra/docker-compose.yml run --rm -T migrate node dist/admin.js'
sbg-admin tenant:create "Example Ltd."                 # starts on a 30-day, 25-user trial
sbg-admin admin:invite <tenantId> google it@example.com owner
sbg-admin token:create <tenantId> 90
sbg-admin plan:set <tenantId> standard 250 2027-12-01  # after purchase: plan, user limit, last day
```

Plans, the user limit and what happens on expiry: ADR-0014; prices: `docs/PRICING.md` (Turkish).

Backups (`infra/backup.sh`, encrypted and off-site) and restore are also described in
`infra/README.md`.

### 7. Deploying the extension

Step-by-step guide (in Turkish): **`docs/DEPLOYMENT.md`**. Ready-made templates are in `deploy/`:

| Environment | Template |
| --- | --- |
| GPO / Intune (Windows) | `deploy/windows/scanfend-policy.ps1`: force install and configuration for Chrome and Edge |
| Google Admin console | `deploy/google-admin/policy-for-extensions.json` |
| macOS (Jamf, Intune, Kandji) | `deploy/macos/scanfend-browser-guard.mobileconfig` |

The extension receives three values: `tenantId`, `enrollmentToken` and `apiBaseUrl` (https).
Optionally it can also receive `privacyNoticeUrl` (your employee privacy notice).

### 8. Admin console user guide

#### 8.1 Sign-in and roles

The console is at `https://<your-domain>/`.

- Sign in with a **Google** or **Microsoft Entra ID** account. Only invited email addresses can
  sign in.
- Sessions last 8 hours. Cookies are HttpOnly, Secure and SameSite=Strict.

| Role | Can see | Can change |
| --- | --- | --- |
| **Owner** | Everything | Policy, administrators |
| **Admin** | Everything | Policy |
| **Viewer** | Everything except the KVKK evidence pack | Nothing |

Administrators are currently added with the operator CLI (`admin:invite`).

#### 8.2 Two-step verification (Security tab)

Changing the policy requires a session verified with a second factor. If your identity provider
does not guarantee this (e.g. personal Gmail):

1. Open the **Security** tab. This must be done within 15 minutes of signing in.
2. Scan the QR code with Google Authenticator, Microsoft Authenticator or a similar app.
3. Enter the 6-digit code from the app.
4. Store the **10 recovery codes** you are shown somewhere safe. Each works once.

On later sign-ins you enter a 6-digit code before changing the policy. If you lose your phone, use
a recovery code. If all are lost, the operator reset procedure is in `infra/README.md`.

#### 8.3 Events

Recent events: DLP (monitored, warned, warning overridden, masked, blocked), phishing, password
reuse, ClickFix, IBAN fraud warnings, extension inventory and errors. You can filter by event type.
The reason typed by a user who overrode a warning appears here. For messaging events the "Site"
column shows the app's domain (e.g. `web.whatsapp.com`). Content never appears, because it never
reaches the server. Drill events are not listed here (see 8.10).

#### 8.4 Devices

For each enrolled device you see:

- its status and when it was last seen;
- browser, extension version and operating system;
- enrolment date.

A device with no heartbeat for 72 hours shows **red**. This may mean the extension was removed or
the device is off.

#### 8.5 Extensions

Browser extensions installed on the devices, collected once a day. Each row shows the name, id,
version, install type, permissions, how many devices have it, and a 0-100 risk score. The score is
computed on the server from permissions and install type: **70 and above is High** (red), **40 and
above Medium**. The riskiest are listed first. No extension content or browsing data is collected.

#### 8.6 Policy

| Setting | Description |
| --- | --- |
| **Mode** | `Enforce` (normal) or `Monitor only` (trial: DLP records but does not block) |
| **DLP: action per data type** | Separately for national ID, tax ID, IBAN, card, bulk email, bulk phone: Monitor / Warn / Mask / Block |
| **DLP: text over 5 MB** | Large text that cannot be fully scanned: Block (recommended) or Warn |
| **DLP: messaging apps** | Apply the same rules in WhatsApp Web and Telegram Web (on by default) |
| **Allowed AI tools** | Tools your organisation has approved. DLP still runs; they show as "allowed" in the report. |
| **Password protection** | Corporate sign-in (IdP) domains and extra domains where the password may be used |
| **Phishing** | Blocklist on/off |
| **ClickFix** | On/off; Warn or Block |
| **IBAN-change fraud** | Web mail warning on/off |
| **Phishing and ClickFix drill** | Choose scenarios and a duration (1–14 days), then **Start campaign**; end an active one with **Stop campaign** (see 8.10) |

Saving creates a new version, and extensions pick it up within minutes. If two administrators edit
at the same time, the second one is warned and the latest version is reloaded. Every change is
written to a tamper-evident audit log (hash chain).

#### 8.7 Report (Shadow AI Report)

Choose a date range (up to 90 days) and download a PDF in Turkish or English. The report contains:

- the number of devices covered;
- usage counts per AI tool;
- allowed versus unapproved tools;
- DLP event summaries;
- the 10 riskiest browser extensions.

It contains numbers only, no content. It works well together with `Monitor only` mode during a
trial.

#### 8.8 KVKK compliance evidence pack

The second card on the Report tab; only **owners** and **admins** see it. The period defaults to
the last 30 days (up to 90). The Turkish or English PDF contains:

1. **Technical measures:** each protection, the KVKK measure area it supports, its state at the end
   of the period and its event count;
2. **Policy history:** changes in the period (version, date, changed sections, email of the admin
   who made it) and the audit log hash chain verification result;
3. **Event summary:** data type × action and totals for the other protections (counts only);
4. **Coverage and data minimisation:** device health and a statement of what the product never
   collects.

It is not legal advice. Every download is written to the audit log.

#### 8.9 Audit log

A tamper-evident record of console and server operator actions: sign-ins, two-step verification,
policy changes, report downloads, invitations and enrollment token actions. Each entry shows the
time, who did it, the action and a short detail. Entries are linked by a hash chain that the
server verifies every time the page opens. If the chain is broken (an entry was altered in the
database) a red alert is shown. All roles can view it.

#### 8.10 Drills

1. **Policy** → **Phishing and ClickFix drill**: choose the scenarios (fake sign-in window, ClickFix
   fake CAPTCHA) and the duration, click **Start campaign**, then **Save** (two-step verification
   required).
2. During the campaign each device sees the drill **once**, at a random moment on an ordinary site.
   It never appears on AI tools, messaging, web mail, identity provider pages or trusted sites such
   as banks and e-Devlet.
3. The drill is harmless: the sign-in fields are read-only (nothing typed exists) and nothing is
   copied to the clipboard. Clicking a field, the "Verify" button or the Windows key counts as
   "fell for it"; closing or Esc counts as "noticed".
4. The **Drills** tab shows device counts and shares per campaign and scenario: shown, fell for it,
   noticed, no reaction. Who fell for it is neither recorded nor shown.

### 9. What employees see

- **On first install** a welcome page explains what the extension does, what it collects and what
  it does not. If your organisation provided a link, the privacy notice is there too.
- **Block:** a "Sensitive data blocked" card. The content is not pasted or sent.
- **Warn:** the card asks for a reason. If the user enters one and clicks "Continue", the content
  goes through and the action is recorded.
- **Mask:** personal data is pasted with `*` in its place.
- **Phishing / blocklist:** the extension's block page opens instead of the site. For Turkish
  brand look-alikes the card names the brand and the kind of page (e.g. "Possible fake delivery
  page").
- **ClickFix:** a "Suspicious command blocked" card. The command never reaches the clipboard.
- **IBAN change:** a warning card on the opened email, and one more reminder when the IBAN is copied.
- **Messaging:** DLP cards in the WhatsApp/Telegram message box ("… cannot be sent via WhatsApp").
- **Drill:** a fake window once, then a "This was a security drill" explanation.

Cards are shown in a layer isolated from the page. The page cannot read or change them.

### 10. Security and vulnerability reporting

- Security principles and threat model: `docs/SECURITY.md`.
- Latest pre-release security review (findings, ZAP results, hostile-page tests):
  `docs/SECURITY-REVIEW-S4-07.md`.
- CI runs these on every change: gitleaks, ESLint security rules, Semgrep, CodeQL, OSV-Scanner,
  Trivy, SBOM and the manifest permission gate. Releases also run OWASP ZAP and a reproducible
  build check.
- To report a vulnerability, use the contact in the server's `/.well-known/security.txt`. The
  target for a critical fix is 72 hours.

### 11. Repository layout and documents

```
apps/extension     Extension (MV3): content scripts, background, warning UI, e2e tests
apps/api           API (Fastify), operator CLI, daily maintenance
apps/console       Admin console (React + Vite)
packages/contracts Shared Zod schemas (event, policy, console)
packages/detectors-tr  National ID / tax ID / IBAN / card detectors
packages/ai-catalog    AI tool catalog
packages/db        SQL migrations (RLS)
infra/             Docker Compose, Caddy, backups, ZAP rules
deploy/            GPO / Intune / Google Admin / macOS templates
docs/              PRD, architecture, security, detectors, roadmap, ADRs, store, deployment
test/malicious-pages  Hostile test pages
```

| Document | Contents |
| --- | --- |
| `docs/PRD.md` | Product requirements |
| `docs/ARCHITECTURE.md` | Architecture, API endpoints, tables, event and policy schemas |
| `docs/SECURITY.md` | Security rules, threat model, CI gates |
| `docs/DETECTORS.md` | Detectors and test vectors |
| `docs/ROADMAP.md` | Roadmap and acceptance criteria |
| `docs/DEPLOYMENT.md` | Deployment guide |
| `docs/MANUAL-TEST.md` | Manual test scenarios for the installed extension (in Turkish) |
| `docs/adr/` | Architecture decisions |
| `docs/store/` | Store texts, privacy policy, screenshots |
| `infra/README.md` | Server installation, maintenance, backups |
