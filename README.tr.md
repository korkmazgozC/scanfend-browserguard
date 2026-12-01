# Scanfend Browser Guard

[![ci](https://github.com/korkmazgozC/scanfend-browserguard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/korkmazgozC/scanfend-browserguard/actions/workflows/ci.yml)
[![Lisans: AGPL-3.0](https://img.shields.io/badge/lisans-AGPL--3.0-blue.svg)](LICENSE)

[English](README.md) · **Türkçe**

Bireyler ve kurumlar için ücretsiz, açık kaynak tarayıcı koruması; Türkiye için tasarlandı. Chrome
ve Edge eklentisi, yapay zeka araçlarına kişisel veri ve gizli anahtar sızıntısını (yapıştırılan
metin, ekran görüntüleri, Office dosyaları ve PDF'ler), kimlik avını ve ClickFix saldırılarını **tarayıcıda, cihazda**
durdurur. Tek kişi için tek başına çalışır; kurumlar, politikayı dağıtan ve olay sayılarını toplayan
küçük bir sunucuyu kendileri kurar. Sunucu içeriği hiçbir zaman görmez.

<p>
  <img src="docs/store/screenshots/tr/01-dlp-block.png" alt="Yapay zeka sohbetine yapıştırılan kart numarası engellendi" width="49%">
  <img src="docs/store/screenshots/tr/03-clickfix.png" alt="Panoya komut yazmaya çalışan ClickFix sayfası engellendi" width="49%">
</p>

- **Cihazda.** Algılama tarayıcıda yapılır. Yapıştırılan metin, istemler, şifreler ve tarama geçmişi
  cihazdan çıkmaz; sunucu yalnızca hangi kuralın kaç kez çalıştığını görür.
- **Türk verisi için.** Sağlama algoritmalı T.C. kimlik no, VKN, TR IBAN ve kart dedektörleri;
  e-Devlet, Türk bankaları ve kargo firması taklitlerine karşı kimlik avı uyarısı; KVKK kanıt raporu.
- **Kendi sunucunuzda ücretsiz.** AGPL-3.0, Docker Compose ile tek Linux sunucu, kullanıcı sınırı yok.

> **Durum: v0.x.** Aşağıdaki tüm özellikler çalışıyor ve testlerle doğrulanıyor (birim, PostgreSQL
> entegrasyon, altı yapay zeka sitesinin yazı alanında eklenti yüklü Playwright, CI'da baştan sona
> sunucu kurulumu). Eklenti henüz Chrome Web Store ve Edge Add-ons'ta değil; kurumlar GitHub
> sürümlerindeki imzalı paketi kurar. Önce bir pilot grupta deneyin.

## Başlarken

**Kendiniz için: sunucu ve hesap gerekmez.** Eklenti kurulduğu anda tarayıcınızı yerleşik
politikayla korur. Neyin yalnızca izleneceğini, uyarılacağını, maskeleneceğini veya engelleneceğini
araç çubuğundaki simgesine tıklayarak seçersiniz. Hiçbir yere veri gönderilmez.

- Chrome Web Store ve Edge Add-ons: yakında.
- O zamana kadar: [son sürümden](https://github.com/korkmazgozC/scanfend-browserguard/releases/latest) `scanfend-browser-guard-<sürüm>.zip` dosyasını indirip
  açın, `chrome://extensions` (veya `edge://extensions`) sayfasında **Geliştirici modu**nu açın ve
  **Paketlenmemiş öğe yükle**'ye tıklayın. Paketlenmemiş eklenti kendini güncellemez: her sürümde
  tekrarlayın. Aynı zip **Brave** (`brave://extensions`) ve **Opera** (`opera://extensions`) ile de
  çalışır.
- **Firefox** 140 ve sonrası: sürüm sayfasında imzalı `.xpi` varsa onu kurun; `-firefox.zip`
  yalnızca `about:debugging` üzerinden geçici yüklenebilir (ADR-0022).

**Kurumunuz için.**

1. **Sunucu:** Docker kurulu ve alan adı olan bir Linux sunucuda `sudo bash infra/setup.sh`
   çalıştırın ([§6](#6-sunucu-kurulumu)). Sırları üretir, sistemi başlatır ve eklentinin ihtiyaç
   duyduğu üç değeri yazar.
2. **Eklenti:** GPO, Intune, Google Yönetici Konsolu veya macOS profiliyle zorunlu kurun
   ([§7](#7-eklentiyi-cihazlara-dağıtma)). İmzalı paket yönetilen cihazlara mağaza olmadan kurulur
   ve kendini günceller.
3. **Politika:** `https://<alan-adınız>/` adresindeki yönetim konsoluna girin
   ([§8](#8-yönetim-konsolu-kullanım-kılavuzu)).

## İçindekiler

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
12. [Lisans ve ticari kullanım](#12-lisans-ve-ticari-kullanım)
13. [Katkı](#13-katkı)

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
| **Yapay zekaya veri sızıntısı (DLP)** | ChatGPT, Gemini, Copilot, Claude ve katalogdaki diğer araçlara TC kimlik no, vergi kimlik no, TR IBAN, kart numarası, toplu e-posta veya telefon ile gizli bilgilerin (SSH özel anahtarı, API anahtarı ve token; açık anahtarlar hariç) yapıştırılması, sürüklenmesi, gönderilmesi ya da metin, Word, Excel, PowerPoint, OpenDocument, PDF veya resim dosyası olarak yüklenmesi. Veri türü başına eylem seçilir: **izle, uyar** (gerekçe ister), **maskele** veya **engelle**. 5 MB'a kadar metnin tamamı taranır. Daha büyük metne politika karar verir (varsayılan: engelle). Office dosyaları (eski `.doc` / `.xls` dahil) ve PDF'ler cihazda okunur; resimler ve taranmış PDF sayfaları cihazda OCR ile okunur (Türkçe model pakette, hiçbir şey indirilmez). Bu dosyalar maskelenemez: politika maskele diyorsa engellenir (yönetici bunun yerine uyar veya izle seçebilir). |
| **Mesajlaşmada veri sızıntısı** | Aynı kurallar **WhatsApp Web** ve **Telegram Web** mesaj kutusunda da uygulanır (yalnızca mesaj kutusu; arama kutusu ve sohbet içeriği okunmaz). Politikadan ayrıca kapatılabilir. Olaylar yapay zeka kullanımına sayılmaz. |
| **Kimlik avı** | Kurumsal oturum açma sayfanızı (Microsoft, Google) taklit eden siteler işaretlenir. **Türkiye paketi:** e-Devlet ve kamu siteleri, bankalar, kargo ve e-ticaret firmalarını taklit edip şifre, T.C. kimlik no, kart veya SMS kodu isteyen sayfalar markanın adıyla uyarılır. Engel listesindeki alan adları açılmadan eklentinin engelleme sayfasına yönlendirilir. **AiTM vekilleri:** gerçek Microsoft veya Google giriş sayfasını başka bir adresten aktaran (Evilginx türü, MFA'yı aşan) sayfalar şifre yazılmadan engellenir. |
| **IBAN değişikliği dolandırıcılığı** | Gmail ve Outlook web postasında "hesap numaramız değişti" diyen ve yeni bir IBAN veren e-posta açıldığında uyarı çıkar; gönderen alan adı daha önce yazıştığınız bir alan adına benziyorsa (ör. `tedarikcii.com.tr`) ayrıca uyarır. IBAN'ı kopyalarken bir kez daha hatırlatır. Gönderen alan adları yalnızca cihazda, özet olarak tutulur. |
| **Şifre yeniden kullanımı** | Kurumsal şifre kurum dışı bir sitede yazılırsa alan temizlenir ve gönderim durdurulur. Şifre yalnızca bellekte, tek yönlü özet (PBKDF2) olarak karşılaştırılır, hiçbir yere gönderilmez. |
| **ClickFix** | "Robot olmadığınızı doğrulayın: Win+R'ye basın, yapıştırın" tuzağı. Sayfa panoya komut yazmaya çalıştığı anda engellenir. Sayfadaki bu tür yönergeler ayrıca uyarılır. |
| **Gölge yapay zeka görünürlüğü** | Hangi yapay zeka araçlarının kaç kez kullanıldığı günlük sayı olarak raporlanır (PDF). |
| **Eklenti envanteri** | Cihazlardaki diğer tarayıcı eklentileri ve izinleri toplanır. En riskli 10 eklenti raporda listelenir. |
| **SIEM aktarımı** | Olay özetleri SIEM'inize: HTTPS webhook (imzalı JSON) ve/veya TLS üzerinden Syslog (CEF), konsolun Entegrasyonlar sekmesinden. |
| **MSSP konsolu** | Birden çok müşteri kurumu için tek giriş: kiracı değiştirici ve yalnızca özet sayılar gösteren Müşteriler sekmesi; erişim her kurumda davetle. |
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
- Kurum (işveren) veri sorumlusudur (KVKK / GDPR). Kendi sunucunuzu kurduğunuzda hiçbir üçüncü
  tarafa veri gitmez; barındırılan bir hizmette, hizmeti işleten veri işleyendir.
- Gizlilik politikası (mağazalar da bunu kullanır): `PRIVACY.md`.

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

Tek bir Linux sunucuda (2 vCPU, 4 GB RAM yeterli) Docker Compose ile çalışır. Sunucuya yönlenmiş bir
alan adı ve açık 80/443 portları gerekir. Konsol girişi için Google veya Microsoft Entra ID'de bir
OIDC uygulaması oluşturun; yönlendirme adresi `https://<alan-adınız>/api/v1/console/auth/callback`.

```bash
git clone https://github.com/korkmazgozC/scanfend-browserguard.git /opt/sbg && cd /opt/sbg
sudo bash infra/setup.sh --domain guard.ornek.com.tr --email it@ornek.com.tr \
     --org "Örnek A.Ş." --admin-email it@ornek.com.tr --google
```

`infra/setup.sh` rastgele sırlarla `infra/.env` dosyasını yazar (var olanın üzerine asla yazmaz),
konsolu bir konteynerde derler, sistemi başlatır, HTTPS'i bekler, kurumu oluşturur, sizi konsol
sahibi olarak davet eder ve `tenantId`, `apiBaseUrl` ile 90 günlük `enrollmentToken` değerlerini
yazar. OIDC istemci kimliği ve sırrını sorar (ya da `SBG_OIDC_GOOGLE_*` / `SBG_OIDC_ENTRA_*`
ortam değişkenlerinden okur). Yeniden çalıştırmak güvenlidir. Elle kurulum, güncelleme, yedekleme
ve geri yükleme: `infra/README.md`.

Servisler:

| Servis | Görev |
| --- | --- |
| `caddy` | Dışarıya açık tek servis. TLS (Let's Encrypt), güvenlik başlıkları. |
| `api` | Fastify API. |
| `postgres` | Veritabanı. |
| `migrate` | Şema güncellemesi; açılışta bir kez çalışır. |
| `maintenance` | Günlük bakım: bölümleri açar, 90 günden eski olayları siler. |

**Başka kurum, ilk sahip ve ilk kayıt jetonu** (operatör komutu). İlk sahip giriş yaptıktan sonra
yöneticiler ve kayıt jetonları konsoldan yönetilir (Yöneticiler ve Dağıtım sekmeleri, ADR-0024);
komut satırı kurulum ve kurtarma için kalır:

```bash
alias sbg-admin='docker compose -f infra/docker-compose.yml run --rm -T migrate node dist/admin.js'
sbg-admin tenant:create "Örnek A.Ş."                  # kendi kurulumu: sınırsız
sbg-admin admin:invite <tenantId> google it@ornek.com.tr owner
sbg-admin token:create <tenantId> 90
```

Kendi kurulumunuzdaki kurumda kullanıcı sınırı ve bitiş tarihi yoktur. Planlar ve kullanıcı sınırı
(ADR-0014: `tenant:create --trial`, `plan:set`) yalnızca barındırılan bir hizmet işletmek içindir.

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

Mağaza yayını olana kadar şablonlar GitHub sürümlerindeki **imzalı paketi** kurar:

| Eklenti kimliği | Güncelleme adresi |
| --- | --- |
| `nboopkbmmaeimchbhnadgfjmaobiobpl` | `https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml` |

Kimlik hiç değişmez; tarayıcılar yeni sürümleri kendileri alır. Chrome ve Edge mağaza dışı paketi
yalnızca yönetilen cihazlara kurar (Active Directory veya Entra ID'ye katılmış, MDM'e kayıtlı ya da
Chrome Enterprise Core ile yönetilen). Gerekçe: ADR-0016.

### 8. Yönetim konsolu kullanım kılavuzu

#### 8.1 Giriş ve roller

Konsol adresi `https://<alan-adınız>/`.

- Giriş **Google** veya **Microsoft Entra ID** hesabıyla yapılır. Yalnızca önceden davet edilmiş
  e-postalar girebilir.
- Oturum 8 saat sürer. Çerezler HttpOnly, Secure ve SameSite=Strict'tir.

| Rol | Görür | Değiştirir |
| --- | --- | --- |
| **Sahip** (owner) | Her şey | Politika, yöneticiler, kayıt jetonları |
| **Yönetici** (admin) | Her şey | Politika, kayıt jetonları |
| **İzleyici** (viewer) | KVKK kanıt paketi, yönetici listesi ve Dağıtım sekmesi dışında her şey | Hiçbir şey |

Sahip, **Yöneticiler** sekmesinde yönetici davet eder, rolünü değiştirir ve kaldırır. Sahip ve
yönetici, **Dağıtım** sekmesinde kayıt jetonu oluşturur ve iptal eder; sekme `tenantId` ve
`apiBaseUrl` değerlerini ve yeni jetonu bir kez, hazır Windows komut satırıyla gösterir (ADR-0024).
Operatör komutu (`admin:invite`, `token:create`) çalışmaya devam eder.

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
| **DLP: veri türüne göre eylem** | TCKN, VKN, IBAN, kart, toplu e-posta, toplu telefon, gizli anahtar ve token için ayrı ayrı: İzle / Uyar / Maskele / Engelle |
| **DLP: maskelenemeyen dosyalar** | Bir tür için Maskele seçiliyken resim, PDF ve Office dosyaları: Engelle (varsayılan) / Uyar / İzle |
| **DLP: 5 MB üstü metin** | Tam taranamayan büyük metin: Engelle (önerilen) veya Uyar |
| **DLP: mesajlaşma uygulamaları** | Aynı kuralları WhatsApp Web ve Telegram Web'de de uygula (varsayılan açık) |
| **İzinli yapay zeka araçları** | Kurumun onayladığı araçlar. DLP yine çalışır, raporda "izinli" görünür. |
| **Şifre koruması** | Kurumsal oturum açma alan adları (IdP) ve şifrenin girilebileceği ek alan adları |
| **Kimlik avı** | Engel listesi açık/kapalı; araya giren sahte giriş sayfası (AiTM): Engelle (varsayılan) / Uyar |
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
- Zafiyet bildirimi: [`SECURITY.md`](SECURITY.md) (GitHub üzerinden gizli bildirim). Kritik bulgu
  için 72 saatte yama hedeflenir.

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


### 12. Lisans ve ticari kullanım

Scanfend Browser Guard, **GNU Affero Genel Kamu Lisansı v3.0** ile özgür yazılımdır
([`LICENSE`](LICENSE)).

- **Kurumunuzda ücretsiz kullanın:** sunucuyu kurun, eklentiyi dağıtın, kodu değiştirin. Kullanıcı
  sınırı ve lisans ücreti yoktur.
- **Değiştirdiğiniz bir sürümü başkalarına ağ üzerinden sunarsanız** (örneğin barındırılan hizmet
  olarak), AGPL değişikliklerinizi aynı lisansla yayımlamanızı ister.
- **Ticari lisans:** kapalı kaynak bir ürüne katmak veya AGPL yükümlülükleri olmadan hizmet olarak
  sunmak isterseniz, geliştiriciden ayrı bir ticari lisans alınabilir.
- **Barındırılan hizmet:** sunucuyu kendiniz işletmek istemiyorsanız barındırılan bir seçenek
  planlanıyor.

Ticari lisans veya barındırılan hizmet için "Ticari lisans" başlıklı bir issue açın ya da
geliştiriciye [GitHub profili](https://github.com/korkmazgozC) üzerinden ulaşın.

"Scanfend" adı ve logosu AGPL kapsamında değildir; çatallanan (fork) projeler başka bir ad
kullanmalıdır. Yazılım garantisiz sunulur (AGPL §15–16).

### 13. Katkı

Issue ve pull request'ler memnuniyetle karşılanır: [`CONTRIBUTING.md`](CONTRIBUTING.md). Güvenlik
sorunlarını herkese açık issue yerine [`SECURITY.md`](SECURITY.md) üzerinden bildirin.
