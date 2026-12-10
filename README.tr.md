# Scanfend Browser Guard

[![ci](https://github.com/korkmazgozC/scanfend-browserguard/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/korkmazgozC/scanfend-browserguard/actions/workflows/ci.yml)
[![Lisans: AGPL-3.0](https://img.shields.io/badge/lisans-AGPL--3.0-blue.svg)](LICENSE)
[![Sürüm](https://img.shields.io/github/v/release/korkmazgozC/scanfend-browserguard?label=s%C3%BCr%C3%BCm)](https://github.com/korkmazgozC/scanfend-browserguard/releases/latest)

[English](README.md) · **Türkçe**

**Türkiye'deki kurumlar için tarayıcıda veri sızıntısı önleme ve kimlik avı koruması.**

Scanfend Browser Guard, kişisel verilerin ve gizli anahtarların üretken yapay zeka araçlarına
sızmasını önleyen, kimlik avı ve ClickFix saldırılarını engelleyen yönetilebilir bir Chrome ve Edge
eklentisidir. Tüm kararlar tarayıcıda, cihazda verilir. İsteğe bağlı, kurumun kendi sunucusu
politikayı dağıtır ve olay sayılarını toplar; içerik hiçbir zaman sunucuya ulaşmaz.

<p>
  <img src="docs/store/screenshots/tr/01-dlp-block.png" alt="Yapay zeka sohbetine yapıştırılan kart numarası engellendi" width="49%">
  <img src="docs/store/screenshots/tr/03-clickfix.png" alt="Panoya komut yazmaya çalışan ClickFix sayfası engellendi" width="49%">
</p>

## Neden Browser Guard

| | |
| --- | --- |
| **Türk verisi için tasarlandı** | Sağlama algoritmasıyla doğrulanan T.C. kimlik no, VKN, TR IBAN ve kart dedektörleri; e-Devlet, Türk bankaları, kargo ve e-ticaret markalarını taklit eden sayfalara karşı kimlik avı tespiti; KVKK uyum kanıt paketi. |
| **Gizlilik esaslı** | İçerik, istemler, şifreler ve tarama geçmişi cihazdan çıkmaz. Sunucu yalnızca hangi kuralın, hangi alan adında, kaç kez çalıştığını görür. |
| **Kurumsal dağıtım** | Grup İlkesi (GPO), Intune, Google Admin veya macOS profiliyle zorunlu kurulur. İmzalı paket kendini günceller; kullanıcı eklentiyi kaldıramaz. |
| **Kendi sunucunuzda, açık kaynak** | AGPL-3.0. Docker Compose ile tek Linux sunucu, kullanıcı sınırı yok, veri üçüncü taraflarla paylaşılmaz. |

## Yetenekler

| Alan | Ne yapar |
| --- | --- |
| **Yapay zekada veri sızıntısı önleme (DLP)** | ChatGPT, Gemini, Copilot, Claude ve katalogdaki diğer yapay zeka araçlarına yapıştırılan, sürüklenen, yazılan veya yüklenen metni, dosyaları (Word, Excel, PowerPoint, OpenDocument, PDF) ve görselleri (cihazda OCR) tarar. Veri türü başına: izle, gerekçe isteyerek uyar, maskele veya engelle. |
| **Mesajlaşmada DLP** | Aynı kurallar WhatsApp Web ve Telegram Web mesaj kutusunda. |
| **Kimlik avı koruması** | Microsoft ve Google giriş sayfası taklitleri (markayı yalnızca logo olarak gösterenler dahil; logo cihazda renklerinden tanınır), Türk marka taklitleri (e-Devlet ve banka logoları cihazda biçimlerinden tanınır), araya giren (Evilginx türü) vekil giriş sayfaları ve kurumun engel listesi. İsteğe bağlı: sunucu, T.C. Siber Güvenlik Başkanlığı'nın (USOM) zararlı alan adı listesini günde bir kez çekip engel listesine ekler (varsayılan kapalı). |
| **Şifre tekrar kullanımı** | Kurumsal şifrenin dış sitelerde gönderilmesini durdurur; şifre bellekte tek yönlü özetle karşılaştırılır, saklanmaz ve gönderilmez. |
| **ClickFix** | Panoya komut yazıp kullanıcıdan çalıştırmasını isteyen sayfaları engeller. Sayfanın okunur biçimde gösterdiği kurulum komutları kopyalanabilir; gizlenmiş komutlar kopyalanamaz. |
| **IBAN değişikliği dolandırıcılığı** | Gmail ve web Outlook'ta yeni banka hesabı bildiren e-postalarda, benzer görünen gönderen alan adları dahil, uyarı verir. |
| **Görünürlük** | Gölge yapay zeka kullanım raporu, risk puanlı tarayıcı eklentisi envanteri, cihaz durumu. |
| **Entegrasyonlar** | HTTPS webhook (imzalı JSON) veya TLS üzerinden Syslog (CEF) ile SIEM aktarımı. |
| **Farkındalık** | Zararsız kimlik avı ve ClickFix tatbikatları; yalnızca toplu sonuçlar. |
| **Uyum** | KVKK 12. madde kanıt paketi (PDF, dönem sonundaki politikayla), değiştirilemez denetim kaydı ve silme talepleri için yalnızca operatörün çalıştırabildiği kiracı silme. |
| **Çok kiracılı yapı** | MSSP konsolu: birden çok müşteri kurumu tek girişle yönetme. |

## Gizlilik

**Cihazdan hiçbir zaman çıkmaz:** yapıştırılan veya yazılan metin, istemler, form ve dosya
içerikleri, şifreler ve şifre özetleri, tam web adresleri, tarama geçmişi ve tespit edilen değerin
kendisi.

**Sunucuya gönderilir** (sabit şema, `packages/contracts/src/event.ts`): olay türü ve zamanı, kayıtlı
alan adı, yapay zeka aracının katalog anahtarı, uygulanan işlem ve kanal, veri türü başına sayılar,
kullanıcının isteğe bağlı yazdığı gerekçe (kişisel veriler cihazda ve sunucuda yeniden maskelenir),
dosya uzantısı ve boyutu, eklenti envanteri ve tatbikat sonuçları.

Olaylar 90 gün sonra silinir. KVKK ve GDPR kapsamında veri sorumlusu kurumdur; kendi sunucunuzda
çalıştırdığınızda hiçbir üçüncü taraf veri almaz. Çalışan, kurumuna gönderilen kayıtları eklentinin
ayarlar sayfasında gönderildiği haliyle görebilir. Gizlilik politikası: [`PRIVACY.md`](PRIVACY.md).

## Nasıl çalışır

```
 Çalışanın tarayıcısı                          Scanfend sunucusu (tek sunucu, Docker Compose)
┌─────────────────────────────────┐   HTTPS   ┌──────────────────────────────────────────┐
│ Eklenti (Manifest V3)           │ ────────► │ Caddy (TLS, güvenlik başlıkları)         │
│  içerik betikleri               │  olay     │  ├─ /api  → Fastify API (Zod, RLS)       │
│   DLP · kimlik avı · ClickFix   │  sayıları │  └─ /     → Yönetim konsolu (React)      │
│  servis çalışanı                │ ◄──────── │ PostgreSQL 16 (kiracı başına satır       │
│   kayıt · politika · kuyruk     │  politika │   düzeyinde güvenlik)                    │
└─────────────────────────────────┘           │ Günlük bakım (90 gün saklama)            │
                                              └──────────────────────────────────────────┘
```

Eklenti yerleşik politikasıyla tek başına çalışır. Kurumlar merkezi politika, raporlama ve yönetim
konsolu için sunucuyu ekler. Ayrıntılar: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Kurulum

**Bireysel kullanım.** [Son sürümden](https://github.com/korkmazgozC/scanfend-browserguard/releases/latest)
`scanfend-browser-guard-<sürüm>.zip` dosyasını indirip açın, `chrome://extensions` veya
`edge://extensions` sayfasında **Geliştirici modu**nu açın ve **Paketlenmemiş öğe yükle**'yi seçin.
Hesap veya sunucu gerekmez; her sürümde tekrarlayın. Mağaza yayını planlanıyor.

**Kurumsal kullanım.**

1. **Sunucu.** Docker kurulu, alan adı olan bir Linux sunucuda:

   ```bash
   git clone https://github.com/korkmazgozC/scanfend-browserguard.git /opt/sbg && cd /opt/sbg
   sudo bash infra/setup.sh --domain guard.example.com --email it@example.com \
        --org "Example Ltd." --admin-email it@example.com --google
   ```

   Betik gizli anahtarları üretir, yığını başlatır, kurumu oluşturur, ilk sahibi davet eder ve
   `tenantId`, `apiBaseUrl` ile kayıt jetonunu yazar. Giriş Google veya Microsoft Entra ID (OIDC)
   ile yapılır. İşletim, güncelleme ve yedekleme: [`infra/README.md`](infra/README.md).
   İnternetten erişilemeyen sunucularda kurumun kendi TLS sertifikası kullanılabilir
   (`--tls-cert`, `--tls-key`). Ulusal zararlı alan adı listesi `infra/.env` içinde
   `SBG_INTEL_TR_NATIONAL=true` ile açılır; kaynağın kullanım koşulları için
   [ADR-0029](docs/adr/0029-ulusal-zararli-baglanti-listesi.md). Bu ikisi ve logo tanımanın Türk
   markaları 0.8.5 sonrası sürümlerdedir.
2. **Eklenti.** İmzalı paketi [`deploy/`](deploy/) altındaki şablonlarla (GPO / Intune, Google
   Admin, macOS) zorunlu kurun. Eklenti kimliği `nboopkbmmaeimchbhnadgfjmaobiobpl`, güncelleme
   adresi `https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml`.
   Chrome ve Edge mağaza dışı paketi yalnızca yönetilen cihazlarda kabul eder. Adım adım:
   [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).
3. **Politika.** `https://<alan adınız>/` adresinde oturum açıp politikayı ayarlayın. Bir pilot
   grupta **Yalnızca izle** moduyla başlayın. Konsol kılavuzu:
   [`docs/KONSOL-KILAVUZU.md`](docs/KONSOL-KILAVUZU.md).

**Desteklenen tarayıcılar:** Chrome ve Edge (yönetilen dağıtım); Brave ve Opera (elle kurulum);
Firefox 140 ve üstü (yayımlandığında imzalı `.xpi`).

## Güvenlik

- Her değişiklik gitleaks, ESLint güvenlik kuralları, Semgrep, CodeQL, OSV-Scanner, Trivy, SBOM
  üretimi ve manifest izin kapısından; ayrıca birim, PostgreSQL entegrasyon ve eklenti yüklü
  Playwright testlerinden geçer. Sürümlerde OWASP ZAP ve tekrarlanabilir derleme kontrolü de
  çalışır.
- Sürüm dosyaları imzalı kaynak kanıtı (SLSA build provenance) taşır: indirdiğiniz dosyanın bu
  depodan, bu etiketten, CI'da derlendiğini kendiniz doğrulayabilirsiniz:
  `gh attestation verify scanfend-browser-guard-<sürüm>.zip --repo korkmazgozC/scanfend-browserguard`
  (0.8.5 sonrası sürümler).
- Eklenti, mimari karar kaydı (ADR) olmadan yeni izin istemez; içerik betikleri sayfaya HTML
  yazmaz ve sayfadan komut almaz.
- Tehdit modeli ve kontroller: [`docs/SECURITY.md`](docs/SECURITY.md). Güvenlik incelemesi
  geçmişi: [`docs/SECURITY-REVIEW-S4-07.md`](docs/SECURITY-REVIEW-S4-07.md).
- **Zafiyet bildirimi:** [`SECURITY.md`](SECURITY.md) dosyasında anlatılan GitHub özel zafiyet
  bildirimini kullanın; lütfen herkese açık issue açmayın. Kritik düzeltme hedefi: 72 saat.

## Dokümanlar

| Doküman | İçerik |
| --- | --- |
| [`docs/KONSOL-KILAVUZU.md`](docs/KONSOL-KILAVUZU.md) | Yönetim konsolu kılavuzu ve çalışanın gördükleri |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | GPO, Intune, Google Admin ve macOS ile eklenti dağıtımı |
| [`infra/README.md`](infra/README.md) | Sunucu kurulumu, bakım, yedekleme ve geri yükleme |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Mimari, API, veri modeli, olay ve politika şemaları |
| [`docs/SECURITY.md`](docs/SECURITY.md) | Güvenlik kuralları, tehdit modeli, CI kapıları |
| [`docs/DETECTORS.md`](docs/DETECTORS.md) | Türk veri dedektörleri ve test vektörleri |
| [`docs/TESPIT-OLCUMU.md`](docs/TESPIT-OLCUMU.md) | Kimlik avı tespit ölçümü |
| [`docs/PRD.md`](docs/PRD.md) · [`docs/ROADMAP.md`](docs/ROADMAP.md) | Ürün gereksinimleri ve yol haritası |
| [`docs/adr/`](docs/adr/) | Mimari karar kayıtları |
| [`CHANGELOG.md`](CHANGELOG.md) · [`docs/releases/`](docs/releases/) | Sürüm geçmişi ve notları |

## Proje durumu

Sürüm 0.x. Listelenen tüm özellikler tamamlandı ve otomatik testlerle doğrulanıyor; her
değişiklikte CI'da baştan sona sunucu kurulumu da çalışır. Eklenti GitHub sürümlerinde imzalı paket
olarak dağıtılıyor; Chrome Web Store ve Edge Add-ons yayını planlanıyor. Kurum geneline yaymadan
önce bir pilot grupta yalnızca izleme moduyla başlamanızı öneririz.

## Geliştirme

Gereksinimler: Node.js 22, pnpm, Docker.

```bash
pnpm install
pnpm build        # tüm paketler; eklenti apps/extension/dist altında
pnpm lint         # ESLint, güvenlik kuralları, manifest izin kapısı
pnpm typecheck
pnpm test         # birim ve entegrasyon (Testcontainers ile PostgreSQL)
pnpm test:e2e     # Playwright, eklenti yüklü Chromium
```

```
apps/extension      Eklenti (Manifest V3)
apps/api            API (Fastify), operatör CLI, bakım
apps/console        Yönetim konsolu (React)
packages/           Ortak sözleşmeler, Türk veri dedektörleri, yapay zeka kataloğu, SQL göçleri
infra/  deploy/     Sunucu yığını ve cihaz dağıtım şablonları
docs/               Ürün, mimari, güvenlik ve işletim dokümanları
```

Mühendislik kuralları (içerik cihazdan çıkmaz, tek ağ modülü, HTML enjeksiyonu yok, yeni izin ADR
ister): [`CLAUDE.md`](CLAUDE.md). Katkı: [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Lisans ve ticari kullanım

Scanfend Browser Guard, [GNU Affero Genel Kamu Lisansı v3.0](LICENSE) ile özgür yazılımdır.

- **Kurum içinde kullanım** ücretsizdir; kodu değiştirmek dahil, kullanıcı sınırı ve lisans ücreti
  yoktur.
- **Değiştirilmiş bir sürümü ağ üzerinden sunmak** (örneğin barındırılan hizmet olarak),
  değişikliklerin aynı lisansla yayımlanmasını gerektirir.
- **Ticari lisans:** kapalı bir ürüne katmak veya AGPL yükümlülükleri olmadan hizmet olarak sunmak
  için ayrı bir ticari lisans alınabilir. Barındırılan hizmet planlanıyor.

İletişim: "Ticari lisans" başlıklı bir issue açın veya geliştiriciye
[GitHub profili](https://github.com/korkmazgozC) üzerinden ulaşın.

"Scanfend" adı ve logosu AGPL kapsamında değildir; çatallanan projeler başka bir ad kullanmalıdır.
Yazılım garantisiz sunulur (AGPL §15–16).
