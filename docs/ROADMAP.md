# Yol haritası ve görevler

Görevleri sırayla yap. Her görev bitince kabul kriterlerini kontrol et ve `[x]` işaretle.
Bir görev 1 günden uzun sürecekse önce alt görevlere böl ve buraya yaz.

## Sprint 1 — İskelet ve uçtan uca ince dilim (2 hafta)

- [x] **S1-01 Monorepo kurulumu**
  - pnpm workspace, `apps/extension`, `apps/api`, `apps/console`, `packages/*`
  - Ortak `tsconfig.base.json` (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
  - Kabul: `pnpm build`, `pnpm test`, `pnpm lint`, `pnpm typecheck` boş projede yeşil
- [x] **S1-02 CI ve güvenlik kapıları**
  - GitHub Actions: lint, typecheck, test, gitleaks, Semgrep, CodeQL, OSV-Scanner
  - ESLint güvenlik kuralları (`docs/SECURITY.md` §6)
  - Manifest izin farkı kontrolü: `permissions`/`host_permissions` değişirse iş başarısız
  - Kabul: kasıtlı `innerHTML` ve `fetch` içeren bir test dalı CI'da kırmızı
  - Durum (2026-11-24): workflow yazıldı ve güvenlik kuralları lokal testle doğrulandı (scripts/security-lint.test.ts); GitHub üzerinde henüz çalıştırılmadı (remote yok).
  - Durum (2026-11-24, 2): SECURITY.md §6 "Her build" eklendi: API imajı için Trivy (kritik = kırmızı) ve CycloneDX SBOM (depo + imaj); sürüm etiketinde (`v*`) mağaza zip paketi; Dependabot (npm, actions, docker). actionlint temiz. Kalan: GitHub deposunda çalıştırmak ve kasıtlı `innerHTML`/`fetch` dalının kırmızı olduğunu görmek.
  - Bitti (2026-11-29): `main` CI'ı GitHub'da yeşil. `ci/gate-check` dalı (kasıtlı `innerHTML` + `fetch`)
    PR'da `checks` işinin Lint adımında iki hatayla kırmızı; dal silindi. Aynı PR'da `secrets` işi
    gitleaks'in PR commit listesini okuyamadığı için (403) düşüyordu: işe `pull-requests: read` izni
    verildi, PR yorumları kapatıldı.
- [x] **S1-03 `packages/contracts`**
  - `Event`, `EventBatch`, `Policy`, `EnrollRequest/Response` Zod şemaları (`docs/ARCHITECTURE.md`)
  - Kabul: bilinmeyen alan içeren olay reddediliyor (test)
- [x] **S1-04 Veritabanı ve RLS**
  - Migrasyonlar: `tenants`, `enrollment_tokens`, `devices`, `policies`, `events`, `audit_log`
  - Uygulama rolü tablo sahibi değil; tüm tablolarda RLS
  - `with-tenant.ts` işlem sarmalayıcısı
  - Kabul: Testcontainers testinde kiracı A, kiracı B'nin hiçbir satırını göremiyor
  - Durum (2026-11-24): Testcontainers (PostgreSQL 16) testleri yeşil: RLS zorunlu, `sbg_app` sahip değil, kiracısız sorgu kapalı, A↔B okuma/yazma izolasyonu.
- [x] **S1-05 API: enroll, policy, events**
  - Cihaz HMAC kimlik doğrulaması, saat toleransı, hız sınırı, gövde boyutu sınırı
  - `GET /policy` ETag desteği
  - Kabul: geçersiz imza 401; süresi geçmiş kayıt anahtarı 401; 201. olay 400; çapraz kiracı testi yeşil
  - Durum (2026-11-24): birim + gerçek PostgreSQL entegrasyon testleri yeşil (geçersiz imza 401, süresi geçmiş/iptal anahtar 401, 201. olay 400, A kimliğiyle B verisi okunamıyor).
- [x] **S1-06 Eklenti iskeleti**
  - Manifest (`docs/ARCHITECTURE.md`), esbuild yapılandırması, `managed_schema.json`
  - `background`: enroll, policy çekme (alarms), kuyruk, `transport.ts`, kalp atışı
  - Geliştirme için `managed` politika yerine `chrome.storage.local` üzerinden test ayarı (sadece dev build)
  - Kabul: eklenti yüklenince 10 sn içinde kaydoluyor, sunucuda `heartbeat` olayı görünüyor
  - Durum (2026-11-24): eklenti↔API sözleşme testi gerçek HTTP ile yeşil (test/contract); gerçek sunucuda uçtan uca henüz denenmedi.
- [x] **S1-07 Konsol iskeleti**
  - OIDC girişi (Entra + Google), RBAC, olay listesi sayfası (düz metin render)
  - Kabul: `viewer` rolü politika ucuna 403 alıyor (test)
  - Durum (2026-11-24): OIDC kod + PKCE (sunucu tarafı), davetle yönetici bağlama, DB oturumu (8 sa, `__Host-` + Strict), RBAC + MFA + Origin kontrolü, olay listesi (TR/EN). `viewer` → `PUT /console/policy` 403: birim + PostgreSQL entegrasyon testi + tarayıcıda doğrulandı. Gerçek Entra/Google ile uçtan uca giriş denenmedi (sahte IdP ile); Google keşfi ve yönlendirmesi compose içinde doğrulandı. MFA: `amr` veya sağlayıcı başına "IdP'de MFA zorunlu" ayarı (ADR-0006, varsayılan kapalı).
- [ ] **S1-08 Altyapı**
  - `infra/docker-compose.yml` (api, postgres, caddy), şifreli günlük yedek betiği
  - Kabul: temiz bir sunucuda tek komutla ayağa kalkıyor; README'de adımlar
  - Durum (2026-11-24): Docker Desktop üzerinde `SBG_DOMAIN=localhost` ile tek komutla ayağa kalktı (postgres sağlıklı → migrate 4/4 → api sağlıklı → caddy). Caddy üzerinden enroll 201, policy 200/304, events 200, blocklist 200, bozuk imza 401; güvenlik başlıkları ve security.txt geliyor, loglarda Authorization/X-Ts yok. Gerçek alan adı + Let's Encrypt ve `backup.sh` (age) temiz bir sunucuda henüz denenmedi.

## Sprint 2 — Dedektörler ve GenAI DLP (2 hafta)

- [x] **S2-01 `packages/detectors-tr`** (`docs/DETECTORS.md`): TCKN, VKN (bağlamlı), IBAN, kart, toplu e-posta/telefon, `scan`, `mask`
  - Kabul: tüm vektör testleri, property-based testler, ReDoS testi, %100 dal kapsamı
- [x] **S2-02 `packages/ai-catalog`**: ChatGPT, Gemini, Copilot, Claude, DeepSeek, Perplexity, Grok, Mistral; alan adı → anahtar, giriş alanı seçicileri
- [x] **S2-03 DLP içerik betiği**: paste, submit (Enter + gönder butonu), dosya seçimi, drop
  - Kabul: 5 ana AI sitesinde Playwright testleri (gerçek site yerine kaydedilmiş DOM kopyaları)
  - Durum (2026-11-24): paste/submit/dosya/drop çalışıyor, tek genel AI fixture ile e2e yeşil; 5 sitenin kayıtlı DOM kopyaları henüz yok.
  - Bitti (2026-11-25): 6 site (`apps/extension/test/e2e/sites/`, `sites.spec.ts`, 37 test): ChatGPT,
    Gemini, Claude, Copilot, Perplexity, DeepSeek. Her biri sitenin gerçek editör kütüphanesiyle
    (ProseMirror, Quill 2, Lexical, React 19 kontrollü alan); gönderilen metin editörün kendi
    durumundan okunur; yapıştırma gerçek pano (Ctrl+V), yazma klavyeyle. Her sitede: temiz metin
    Enter ve butonla gider, kart engellenir (olayda değer yok), IBAN maskelenir, TCKN uyarısı iptal /
    gerekçeyle devam, butonla gönderimde engel, dosyada engel / temiz dosya geçer.
  - ChatGPT, Gemini, Copilot ve Perplexity'nin yapısı canlı sitelerden (oturumsuz, 2026-11-25)
    alındı; Claude ve DeepSeek giriş istediği için katalog seçicileriyle kuruldu. Canlı sitede
    bulunanlar: ChatGPT oturumsuz yazı alanı `textarea#mobile-composer-prompt`, Gemini gönder butonu
    `.send-button button`, Copilot `copilot.com`'a taşınmış (katalogda yoktu, DLP çalışmıyordu),
    Perplexity Lexical editörü (`#ask-input` kalkmış); katalog güncellendi.
  - Testlerin bulduğu iki hata düzeltildi: uyarıda "Devam" sonrası Enter yeniden gönderilirken odak
    yazı alanına dönmüyordu (Quill/Gemini mesajı göndermiyordu); başka bir forma ait submit butonu
    (ChatGPT'deki "Kapat") gönder butonu sanılıyordu.
- [x] **S2-04 Uyarı arayüzü**: kapalı Shadow DOM, Preact, TR/EN, `warn` için gerekçe alanı (≤200 karakter)
- [x] **S2-05 Eylemler**: monitor / warn / mask / block
  - Kabul: `mask` sonrası sitede yapıştırılan metinde değer yok; `block`'ta hiçbir şey yapıştırılmıyor
- [x] **S2-06 AI kullanım sayımı**: `ai_usage` günlük toplama (cihazda), API'de `ai_usage_daily`

## Sprint 3 — Kimlik avı, ClickFix, envanter (2 hafta)

- [x] **S3-01 Şifre koruması** (PRD F4): IdP'de PBKDF2 özeti, başka alan adında eşleşmede engel
  - Kabul: test sayfasında aynı şifre engelleniyor; `transport` mock'u şifre veya özet içeren gövde görmüyor
- [x] **S3-02 Engel listesi**: `/intel/blocklist`, DNR dinamik kuralları, engelleme sayfası
- [x] **S3-03 Sahte giriş sayfası sezgileri**: `test/malicious-pages/fake-login.html` uyarı üretiyor; gerçek Microsoft/Google girişinde uyarı yok
- [x] **S3-04 ClickFix kancası** (MAIN world) + metin deseni ikinci katmanı
  - Kabul: `test/malicious-pages/clickfix.html` panoya komut yazamıyor; normal "kopyala" butonları çalışıyor
- [x] **S3-05 Eklenti envanteri** ve sunucuda risk puanı
  - Durum (2026-11-24): Envanter olayı alınırken her eklentiye 0–100 risk puanı hesaplanır
    (`apps/api/src/lib/extension-risk.ts`): izin ağırlıkları (ör. `debugger`, `nativeMessaging`, `proxy`,
    `cookies`), tüm sitelere erişim, geliştirici/sideload kurulumu; yönetici kurulumu (`admin`) puanı yarıya
    indirir. Puan `extensions.risk_score` içine yazılır ve Gölge AI Raporu'nda ilk 10 riskli eklenti olarak görünür.

## Sprint 4 — Konsol, rapor, yayın (2 hafta)

- [x] **S4-01 Politika ekranı** (sürümlü, denetim kaydına yazılır)
  - Durum (2026-11-24): Konsolda "Politika" sekmesi: mod, veri türü başına DLP eylemi, onaylı AI araçları (katalogdan), şifre koruması (IdP / izinli alan adları), kimlik avı, ClickFix, aydınlatma metni adresi. Her kayıt yeni sürüm + `policy.update` denetim kaydı (`v<n>:<değişen bölümler>`); değişiklik yoksa sürüm oluşmaz. Eşzamanlı düzenlemede 409 + güncel sürüm yeniden yüklenir. Değişiklik geçmişi (sürüm, kim, hangi bölüm) `GET /console/policy/history`. Alan adları ve https zorunluluğu hem konsolda hem API'de aynı Zod şemasıyla (`PolicyInput`) doğrulanır; `blocklistVersion` sunucu yönetir. Yazma: `policy:write` + MFA. Birim, PostgreSQL entegrasyon ve tarayıcı (sahte IdP) ile doğrulandı.
- [x] **S4-02 Cihazlar ve sağlık** (son kalp atışı, eklenti kapalı uyarısı)
  - Durum (2026-11-24): Konsolda "Cihazlar" sekmesi (tüm roller, `devices:read`). Durum son temastan hesaplanır
    (son görülme yoksa kayıt zamanı): **Aktif** < 15 dk, **Sessiz** 15 dk–72 sa (tarayıcı kapalı olabilir),
    **Eklenti kapalı olabilir** > 72 sa (kırmızı, üstte uyarı bandı), **İptal edildi**. Eşikler kullanıcı
    tarafından seçildi; tek kaynak `@sbg/contracts` `deviceHealth`, SQL aynı sabitleri kullanır. Liste en kötü
    durum önce, 100'er cihazlık sayfalarla (0.8.5); özet sayılar kiracının tüm cihazları üzerinden. Birim, PostgreSQL entegrasyon
    (eşikler + RLS) ve tarayıcıda doğrulandı (`docs/screenshots/console-devices.jpg`). Cihaz iptali (revoke) bu
    görevin kapsamında değil.
- [x] **S4-03 Gölge AI Raporu PDF** (PRD'deki 6 bölüm), `monitor_only` modu
  - Durum (2026-11-24): PDF sunucuda üretilir (pdfkit + gömülü DejaVu Sans, Türkçe karakterler tam):
    `GET /api/v1/console/reports/shadow-ai.pdf?from&to&lang` (`reports:read`, tüm roller; yönetici başına hız
    sınırı; her indirme `report.download` denetim kaydı). Dönem İstanbul günleriyle, varsayılan son 14 gün, en
    fazla 90 gün. Bölümler: kapak + özet, AI araçları (kullanıcı/ziyaret), veri türü × araç, riskli eklentiler
    (ilk 10), ClickFix ve şifre tekrarı, öneriler + önerilen politika (hiçbir ayarı gevşetmez). Rapor yalnızca
    sayı içerir; e-posta, içerik, tam URL yok. Konsolda "Rapor" sekmesi (tarih aralığı, dil, "PDF indir").
    `monitor_only` (kullanıcı kararı): DLP ve şifre tekrarı yalnızca `monitor` olayı olarak kaydedilir, kart
    gösterilmez; kimlik avı engel listesi ve ClickFix bu modda da engeller. Birim, PostgreSQL entegrasyon,
    e2e ve tarayıcı (sahte IdP) ile doğrulandı.
- [x] **S4-04 İlk çalıştırma bilgilendirmesi** (F9)
- [x] **S4-05 Dağıtım kılavuzu**: GPO, Intune, Google Admin için adım adım (Türkçe) → `docs/DEPLOYMENT.md`, şablonlar `deploy/`
- [x] **S4-06 Mağaza hazırlığı**: Chrome Web Store ve Edge Add-ons listeleme metinleri, gizlilik politikası, ekran görüntüleri
- [x] **S4-07 Yayın öncesi güvenlik turu**: ZAP, zararlı sayfa e2e seti, `SECURITY.md` kontrol listesinin tamamı → `docs/SECURITY-REVIEW-S4-07.md` (hesap ve süreç maddeleri raporun sonunda, kullanıcıda)
  - Not (2026-11-24, elle test sonrası): PRD F8'in eksik iki konsol ekranı eklendi: **Eklentiler**
    (`GET /console/extensions`, `devices:read`) ve **Denetim kaydı** (`GET /console/audit`, yeni `audit:read`
    izni, tüm roller; hash zinciri her istekte `audit_log_verify()` ile doğrulanır). ClickFix "Uyar" artık
    eklentide uygulanıyor: "Yine de kopyala" (ADR-0008). Birim, PostgreSQL entegrasyon, e2e ve tarayıcıda
    doğrulandı.
  - Not (S4-06): `docs/store/README.md` açık kalemleri (logo, şirket bilgileri) yayından önce kapanmalı. 90 günlük silme işi compose `maintenance` servisi olarak eklendi.

## Faz 2 (MVP sonrası)

Fark yaratan, Türkiye'ye özgü özellikler (kullanıcı kararıyla bu sırada):

- [x] **F2-01 IBAN değişikliği dolandırıcılığı uyarısı** (ADR-0009, PRD F10)
  - Kabul: Gmail/Outlook/Yandex/Yahoo'da değişiklik dili + IBAN → kart; bilinen gönderene benzeyen
    alan adı + IBAN → kart; IBAN yok veya web posta dışı → hiçbir şey; işaretli IBAN kopyalanınca
    ikinci kart; olayda gönderen yok, yalnızca servis alan adı; gönderenler cihazda HMAC özetiyle;
    `bec.enabled` konsoldan kapatılabilir; `monitor_only` modda kart yok, `monitor` olayı.
  - Durum (2026-11-25): birim (sinyaller, puan, benzerlik), servis çalışanı (özet hafızası) ve e2e
    (Gmail benzeri sayfa) testleri geçiyor. Gerçek Outlook/Yahoo/Yandex DOM'u elle doğrulanacak.
- [x] **F2-02 Türkiye kimlik avı paketi** (ADR-0010, PRD F11): e-Devlet, GİB, SGK, bankalar, kargo
  firmaları, Trendyol/Hepsiburada taklitleri
  - Kabul: resmi alan adları listesi; bu markaları taklit eden sayfada (başlık/alan adı + hassas
    alan + resmi olmayan alan adı) markanın adıyla uyarı; resmi alan adlarında, haber sayfalarında
    ve markayı yalnızca metinde anan mağaza ödeme sayfalarında yanlış alarm yok. Liste eklentiyle
    güncellenir (kullanıcı kararı; politika ile güncelleme yok).
  - Durum (2026-11-25): 32 marka; birim (katalog, puan, yanlış alarm örnekleri, alan türü) ve e2e
    (e-Devlet ve kargo taklidi uyarır; resmi alan ve haber sayfası uyarmaz) testleri geçiyor.
- [x] **F2-03 WhatsApp Web ve Telegram Web DLP** (ADR-0011, PRD F12)
  - Kabul: yapıştırma, gönderme ve dosya kanallarında TCKN/VKN/IBAN/kart DLP politikası uygulanır;
    olayda sohbet/kişi bilgisi yok; olay `aiTool` taşımaz ve AI kullanımına sayılmaz; konsoldan
    yalnızca mesajlaşma için kapatılabilir; arama kutusu denetlenmez.
  - Durum (2026-11-25): birim (katalog, politika, olay, rapor) ve e2e (WhatsApp benzeri sayfa:
    yapıştırma, gönder düğmesi, arama kutusu, kapalı ayar) testleri geçiyor. Gerçek WhatsApp ve
    Telegram DOM'u elle doğrulanacak.
- [x] **F2-04 KVKK uyum kanıt paketi (PDF)** (ADR-0012, PRD F13)
  - Kabul: dönem için teknik tedbirler, politika geçmişi (denetim zinciri doğrulaması), olay
    özetleri, kapsama ve veri minimizasyonu; olaylar yalnızca sayı; politika değişikliklerinde
    yönetici e-postası (kullanıcı kararı); TR/EN; yalnızca sahip/yönetici (`compliance:read`);
    her indirme denetim kaydında.
  - Durum (2026-11-25): birim (model, TR/EN içerik, rol matrisi, uç: yetki, varsayılan dönem,
    sorgudaki kiracı kimliği reddi), PostgreSQL entegrasyon (kiracı ayrımı, mesajlaşma DLP ayrımı,
    yönetici e-postası) ve konsol testleri geçiyor.
- [x] **F2-05 Gömülü kimlik avı/ClickFix tatbikatı** (ADR-0013, PRD F14)
  - Kabul: konsoldan başlatılan zararsız tatbikat; kullanıcıya Türkçe mikro açıklama; sonuçlar
    yalnızca sayı olarak raporlanır.
  - Durum (2026-11-25): sözleşme, hizmet çalışanı (kampanya başına tek gösterim, uygun site,
    tek sonuç), e2e (sahte giriş, ClickFix, sayfanın sahte tuş olayı, AI aracında gösterilmeme),
    API (yetki, kiracı ayrımı, olay listesinden çıkarma, PostgreSQL) ve konsol testleri geçiyor.
- [x] **F2-06 Planlar, cihaz sınırı ve deneme süresi** (ADR-0014, PRD F15)
  - Kabul: `tenant_plans` (uygulama rolü yalnızca okur, operatör komutuyla yazılır, `plan.update`
    denetim kaydı); etkin cihaz = iptal edilmemiş ve son 30 günde görülmüş; kayıtta sınır + %10
    tolerans (en az 2), eşzamanlı kayıtta aşım yok; kayıtlı cihazlar hiç kesilmez; deneme 30 gün /
    25 cihaz; bitiş + 14 gün ek süre sonrası yeni kayıt 403 `plan_expired` ve konsol salt okunur;
    planı olmayan kiracı sınırsız; konsolda plan bandı ve cihaz iptali (`devices:write`, MFA).
  - Durum (2026-11-25): sözleşme (tolerans, durum geçişleri), operatör komutları (`plan:set`,
    `plan:clear`, `plan:show`, denemeyle `tenant:create`), API birim (plan ucu, iptal yetki/MFA/
    köken/kiracı, salt okunur kapı) ve PostgreSQL (sınır + tolerans, 30 günlük pencere, iptal,
    10 eşzamanlı kayıtta tam 3, ek süre/bitiş, `sbg_app` plan yazamaz) ile konsol testleri geçiyor.
  - Ek (2026-11-25, kullanıcı kararı): koltuk = kullanıcı (farklı e-posta; e-postasız cihaz ayrı),
    migrasyon 0008; kayıtlı kullanıcının ikinci tarayıcısı sınır dolu olsa da kaydolur.

- [x] **F2-07 Kişisel kullanım modu ve ayarlar sayfası** (ADR-0015)
  - Kabul: yönetilen yapılandırma yoksa ayarlar sayfasındaki politika uygulanır, olay tutulmaz,
    ağ çağrısı yok; yönetilen tarayıcıda sayfa salt okunur ve kaydetme reddedilir; mesajlar yalnızca
    eklentinin kendi sayfalarından; kişisel karşılama sayfası; metinler TR/EN.
  - Durum (2026-11-29): birim (arka plan, form) ve yayın derlemesinde Playwright testleri geçiyor.
- [x] **F2-08 İmzalı paket ve mağaza dışı dağıtım** (ADR-0016)
  - Kabul: sabit kimlik; CI sürüm etiketinde `.crx` + `updates.xml` üretir; şablonlar imzalı paketi
    kurar; özel anahtar depoda yok.
  - Durum (2026-11-29): imzalayıcı Chrome'un paketleyicisiyle bayt bayt aynı çıktı veriyor; kimlik
    Chromium'da doğrulandı. Açık: `CRX_PRIVATE_KEY` sırrı GitHub'a eklenmeli; gerçek bir yönetilen
    cihazda zorunlu kurulum denenmeli.
- [x] **F2-09 Tek komutla sunucu kurulumu** (`infra/setup.sh`)
  - Durum (2026-11-29): `--env-only` birim testleri ve CI'da baştan sona kurulum + cihaz kaydı.
    Gerçek sunucu ve alan adıyla doğrulama S1-08'e bağlı.
- [ ] **F2-10 Mağaza yayını** (Chrome Web Store, Edge Add-ons; `docs/store/README.md`)
  - Hesaplar ve gönderim bakımcıda; yayından sonra mağaza kimlikleri DEPLOYMENT.md'ye eklenir.
  - Durum (2026-11-29): ertelendi; dağıtım şimdilik GitHub Releases (zip ve imzalı CRX) ile.
- [x] **F2-11 Gizli anahtar ve token dedektörü** (ADR-0017)
  - Kabul: özel anahtarlar ve önekli tokenlar yakalanır, açık anahtar yakalanmaz; varsayılan uyar,
    eski politikalarda da uyar; test vektörleri gizli bilgi taramasına takılmaz; %100 dal kapsamı.
  - Durum (2026-11-29): v0.3.0 ile yayında.
- [x] **F2-12 Sunucuda olay bazlı doğrulama**
  - Kabul: geçersiz tek olay paketi düşürmez; bilinmeyen sayım anahtarları atılıp olay saklanır;
    yanıtta `rejected`.
- [x] **F2-13 Office ve OpenDocument dosyalarının taranması** (ADR-0018)
  - Kabul: `.docx/.xlsx/.pptx/.odt/.ods/.odp` cihazda okunur; zip bombası ve bozuk dosya
    taranamadı sayılır; maskele → engelle; e2e testi.
- [ ] **F2-14 Saha testi** (`docs/SAHA-TESTI.md`): gerçek sunucu + alan adı + yedekten geri
  yükleme, yönetilen cihazda zorunlu kurulum ve otomatik güncelleme, imza anahtarı yedeği.
  - Durum (2026-11-29): kullanıcı ilgisi görülene kadar ertelendi; imza anahtarı yedeği tamam.
- [x] **F2-15 PDF, eski Office ve resimlerin taranması (OCR)** (ADR-0019)
  - Kabul: metinli PDF, `.doc`, `.xls` cihazda okunur; resimler ve taranmış PDF sayfaları pakete
    gömülü Tesseract ile offscreen belgede okunur, hiçbir şey indirilmez; şifreli/bozuk dosya ve OCR
    hatası taranamadı sayılır; maskele → engelle; e2e testi (ekran görüntüsü, metinli ve taranmış
    PDF, `.doc`).

- [x] **F2-16 AiTM vekil giriş sayfası tespiti** (ADR-0020)
  - Kabul: gerçek Microsoft/Google sayfasının başlangıç verisi resmi olmayan alan adında → engel
    sayfası (varsayılan) veya uyarı (`phishing.aitm`); resmi, kimlik sağlayıcı ve izinli alan
    adlarında hiçbir şey; servis çalışanı alan adını ve politikayı yeniden kontrol eder; yeni izin
    ve olay alanı yok; e2e testi.
- [x] **F2-17 SIEM aktarımı** (ADR-0021; kullanıcı kararı, 2026-11-30: webhook ve Syslog/CEF ikisi de)
  - Kabul: HMAC imzalı HTTPS webhook ve TLS üzerinden Syslog/CEF; konsolda Entegrasyonlar sekmesi
    (yalnızca sahip/yönetici, MFA, denetim kaydı, sır bir kez gösterilir, deneme gönderimi); SSRF
    koruması (özel ağlar yalnızca `SIEM_ALLOW_PRIVATE_NETWORKS=true` ile, bağlantı çözülen IP'ye
    sabit); en az bir kez teslim, imleç ve geri çekilme; ayrı `siem` servisi; yetki ve çapraz
    kiracı testleri.
  - Açık: gerçek bir SIEM (Splunk, QRadar, Sentinel) ile deneme; özel CA ile Syslog denemesi.
- [x] **F2-18 Brave, Opera ve Firefox desteği** (ADR-0022; kullanıcı kararı: Firefox için paket +
  AMO imza adımı; hesap kullanıcıda)
  - Kabul: Firefox manifesti Chromium'dakinden üretilir ve fazla izin taşımaz; OCR Firefox'ta
    olay sayfasındaki çerçevede çalışır; CI'da `web-ext lint`; sürümde Firefox zip'i ve AMO sırları
    varsa imzalı `.xpi` + `updates-firefox.json`; Brave için dağıtım betiği, Firefox için
    `policies.json` şablonu; Opera yalnızca kişisel kullanım.
  - Açık: AMO hesabı ve `AMO_JWT_ISSUER`/`AMO_JWT_SECRET` sırları (kullanıcı); Firefox'ta elle
    deneme (`docs/MANUAL-TEST.md` §11).
- [x] **F2-19 MSSP çoklu kiracı konsolu** (kullanıcı kararı: kiracı değiştirici + müşteri özeti)
  - Yapıldı (ADR-0023): aynı OIDC kimliği birden çok kiracıda yönetici olabilir; başlıkta kiracı
    değiştirici ve "Müşteriler" sekmesi (yalnızca özet sayılar). Geçişte oturum yenilenir, TOTP
    taşınmaz, süre uzamaz; iki kiracıda da denetim kaydı. Göç 0010.
  - Açık: gerçek IdP ile elle deneme. (Konsoldan davet arayüzü F2-20 ile geldi.)
- [x] **F2-20 Konsoldan yönetici ve kayıt jetonu yönetimi** (ADR-0024)
  - Kabul: "Yöneticiler" sekmesi (owner/admin görür; davet, rol değiştirme, kaldırma yalnızca
    sahip + MFA); yalnızca sunucuda tanımlı sağlayıcılarla davet, aynı kiracıda aynı davet 409;
    rol değişikliği/kaldırma o kiracıdaki oturumları hemen iptal eder, kaldırma TOTP ve kurtarma
    kodlarını siler; son sahip korunur (sahip satırları kilitli, yarış testi), sahip kendine
    dokunamaz; başka kiracının yöneticisi 404; MSSP kişisinin diğer kiracılardaki satırları
    değişmez. "Dağıtım" sekmesi (owner/admin): `tenantId`, `apiBaseUrl`, jeton listesi (cihaz
    sayısıyla), 1–365 gün jeton oluşturma (bir kez gösterilir, kopyala + Windows komut satırı),
    iptal; yeni `admins:read`, `tokens:read`, `tokens:write` (MFA) izinleri; Origin, sıkı gövde,
    yönetici başına hız sınırı, CLI ile aynı denetim eylemleri. Göç gerekmedi.
  - Açık: gerçek IdP ile elle deneme; tarayıcıda elle görsel kontrol.
- [x] **F2-21 Kod incelemesi sonrası sertleştirme** (0.8.4 ve 0.8.5; ADR-0025, ADR-0026)
  - Yapıldı: yanlış alarm düzeltmeleri ve ölçüm seti (25 sahte, 35 normal sayfa; `TESPIT-OLCUMU.md`);
    logodan marka tanıma; ClickFix'te gerçek görünürlük ölçümü; kapalı shadow root; kiracı silme
    (`infra/erase-tenant.sh`); politika geçmişi; türetilmiş SIEM anahtarı ve alım sırasına göre
    aktarım; cihaz listesinde sayfalama. Göç 0012–0015.
  - Açık: canlı sunucuda güncelleme denemesi; kiracı başına sıralı olay alımının yük altında ölçümü.
- [x] **F2-22 Kurumun kendi TLS sertifikasıyla kurulum** (ADR-0027; kullanıcı onayı 2026-12-10)
  - Kabul: `setup.sh --tls-cert/--tls-key` dosyaları kurmadan önce denetler (anahtar eşleşmesi, ad,
    süre), root'a özel kurar, sunulan sertifikayı parmak izinden doğrular; aynı komut yeniler;
    varsayılan (Let's Encrypt) değişmez; CI kurulum işi yalnızca kurum köküne güvenen istemciyle
    bağlanır ve yanlış ad / yanlış anahtarı reddeder.
  - Açık: gerçek bir AD CS sertifikasıyla ve etki alanındaki bir cihazla elle deneme; kurum içi
    kimlik sağlayıcı ve tamamen kapalı ağ (hazır imaj paketi) kapsam dışı.
- [x] **F2-23 Gönderilenler günlüğü** (ADR-0028)
  - Kabul: yönetilen kipte ayarlar sayfası son 200 gönderilen olayı ve bekleyenleri gösterir;
    yalnızca sunucunun aldığı paketler yazılır; yalnızca eklentinin kendi sayfası okur; kişisel
    kipte boş; birim ve e2e testi (içerik görünmez).
- [x] **F2-24 Türk marka logoları ve sürüm kaynak kanıtı**
  - Kabul: resmî logoların parlaklık ızgaraları eklentide; kamu/banka logosu + kalıp söz marka
    iddiası sayılır, kargo/e-ticaret logosu yalnızca destekler, iki marka logosu sayılmaz; birim ve
    e2e testi; sayfa setinde yanlış alarm 0. Sürüm dosyaları `actions/attest-build-provenance` ile
    imzalı kaynak kanıtı taşır.
  - Doğrulandı (0.9.0): kanıt altı sürüm dosyasını, `refs/tags/v0.9.0` etiketini ve derlendiği commit'i taşıyor.
- [x] **F2-25 Ulusal zararlı bağlantı listesi** (ADR-0029; kullanıcı onayı 2026-12-10)
  - Kabul: varsayılan kapalı; açıldığında `intel` servisi listeyi günde bir kez sabit adresten
    çeker, yalnızca düz alan adlarını alır, "asla engellenmez" kuralını yazarken ve cihaza verirken
    uygular; kurumun kendi kayıtları her zaman kalır; hata olursa eski liste kalır; politika gerçek
    liste sürümünü taşır. Birim ve PostgreSQL entegrasyon testleri. Göç 0016.
  - Açık: compose servisinin canlı sunucuda denenmesi; gerçek tarayıcıda on binlerce kayıtla ölçüm;
    konsolda liste durumu.
- [x] **F2-26 Cihaz sürümlerinin güncel tutulması** (ADR-0030; kullanıcı onayı 2026-12-10)
  - Kabul: eklenti her olay gönderiminde eklenti ve tarayıcı sürümünü başlıkla bildirir; sunucu
    cihaz satırını günceller; biçime uymayan veya eksik başlık isteği bozmaz ve eski değeri korur;
    olay şeması değişmez. Birim ve PostgreSQL entegrasyon testleri.
- [x] **F2-27 Yönetilen tarayıcıda şifre tekrar kullanımında kullanıcı kararı** (ADR-0031; kullanıcı kararı 2026-12-22)
  - Kabul: varsayılan `warn`; sahte görünmeyen sitede kullanıcı devam edebilir, site hatırlanır,
    seçim `warn_override` olarak kaydedilir; `password.reuse: block` eski davranışı verir; sahte
    görünen sayfada ve alt çerçevede seçenek yok; konsolda seçim. Birim ve uçtan uca testler.

Diğer: bağımsız pentest.
