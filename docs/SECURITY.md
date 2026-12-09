# Güvenlik — Scanfend Browser Guard

Tarayıcı eklentisi, müşterinin her sayfasını görebilen ve otomatik güncellenen bir
yazılımdır. Tek bir zafiyet veya ele geçirilmiş güncelleme markayı bitirir. Bu dosyadaki
kontroller kod incelemesinin kontrol listesidir.

## 1. Tedarik zinciri ve yayın (en büyük risk)

Aralık 2024'te bir güvenlik firmasının Chrome Web Store hesabı phishing ile ele geçirildi
ve zararlı sürüm tüm kullanıcılarına otomatik dağıldı. Kontroller:

- [ ] Yayıncı hesabı ayrı, şirket adına; giriş sadece donanım güvenlik anahtarıyla (2 anahtar)
- [ ] Chrome Web Store "verified uploads" açık; imza anahtarı çevrimdışı
- [ ] Paket sadece CI'da, etiketli commit'ten, tekrarlanabilir build ile üretilir
- [ ] Yayın iki kişi onayı ister; önce iç kiracı, 48 saat sonra müşteriler
- [ ] Kurumsal müşteri için sürüm sabitleme (kendi güncelleme sunucumuzdan)
- [ ] Bağımlılıklar kilitli; yeni paket eklemek gerekçe ister; `postinstall` betikleri incelenir

## 2. Eklentiye özgü kurallar

| Kural | Neden | Nasıl doğrulanır |
| --- | --- | --- |
| `externally_connectable` yok | Web sayfası eklentiye mesaj göndermesin | Manifest testi |
| `onMessage` içinde `sender.id` + Zod | Başka eklenti/sayfa sahte komut göndermesin | Birim testi |
| `window.postMessage` dinlenmez | Sayfa komut veremesin | ESLint kuralı |
| Uyarı UI kapalı Shadow DOM + `textContent` | Sayfa UI'ı okuyamasın, XSS olmasın | ESLint + e2e |
| Uyarıda eşleşen değer gösterilmez | Sayfa uyarıdan veri okuyamasın | Birim testi |
| `web_accessible_resources` boş | Sayfa eklenti kaynaklarını parmak izi için kullanamasın | Manifest testi |
| Engelleme sayfası eklenti sayfası | Saldırgan sayfa değiştiremesin | e2e |
| `fetch` sadece `transport.ts` | İçerik sızıntısı tek noktadan denetlensin | ESLint `no-restricted-globals` |
| Şifre sadece bellekte, hemen PBKDF2 | Şifre diske/ağa gitmesin | Birim testi: `transport` mock'u şifre içeren gövde görürse test kırılır |

## 3. Tehdit modeli (STRIDE)

| Tehdit | Senaryo | Kontrol |
| --- | --- | --- |
| Spoofing | Sahte cihaz kaydı | Kayıt anahtarı sadece yönetilen politikada; süreli, iptal edilebilir; IP başı kayıt hız sınırı |
| Spoofing | Sayfanın `__sbg_cf` olayını taklit etmesi | Sadece sahte uyarı üretir; olay başı hız sınırı (dakikada 3) |
| Tampering | Sayfanın pano kancasını kaldırması veya taze bir çerçeveden kancasız işlev ödünç alması | Kanca `document_start`'ta, sarmalayıcılar `defineProperty` ile kilitli; `about:blank`/`srcdoc`/`blob:` çerçeveleri ve açılır pencereler de kancalanır (e2e: `clickfix-realms.html`); ikinci katman metin deseni |
| Tampering | Kullanıcının eklentiyi kapatması | Zorunlu kurulum; 72 saattir kalp atışı gelmeyen cihaz konsolda kırmızı + uyarı bandı (S4-02) |
| Repudiation | Yöneticinin politikayı gevşetip inkarı | `audit_log` append-only, hash zinciri |
| Info disclosure | İçerik/şifre sızıntısı | Kural 1 ve 2; `Event` şeması `.strict()` |
| Info disclosure | Sırrı ele geçirilmiş bir cihazın eklentiyi atlayıp serbest metin alanlarıyla veri taşıması (pentest BG-001) | `aiTool` ve `errorCode` yalnızca kod biçiminde (`/^[A-Za-z0-9_.:-]{1,64}$/`), `fileMeta.ext` yalnızca harf/rakam; sunucu kataloğunda olmayan `aiTool` düşürülür, katalog aracı olmayan `ai_usage` olayı reddedilir; `dlp`/`ai_usage` olaylarında katalog dışı `domain` düşürülür; `overrideReason` ve eklenti adları sunucuda da `redactReason` ile maskelenir (dedektör eşleşmeleri ve 8+ haneli her rakam dizisi). **Kalan:** kimlik avı/ClickFix olaylarının `domain` alanı (kayıtlı alan adı) doğası gereği her alan adını alabilir; sırrı çalınan cihaz bu alanla sınırlı veri taşıyabilir, cihaz iptali ile kapanır |
| Info disclosure | Denetim kaydı zinciri doğrulamasıyla (tüm zincir taraması) veritabanını yormak | Doğrulama sonucu kiracı başına 60 sn önbellekte |
| Repudiation | Kaldırılan yöneticinin geçmiş işlemlerinin kimliksiz kalması | `former_admins` (0011): e-posta kaldırmadan önce saklanır; denetim, politika geçmişi, KVKK paketi ve SIEM ayarı bu kişiyi göstermeye devam eder |
| Spoofing | Entra'da değiştirilebilir `email`/UPN ile başkasının davetini almak (nOAuth sınıfı) | Tek kiracılı issuer; `xms_edov=false` olan e-posta reddedilir (UPN'e düşülmez), konuk UPN'i (`#EXT#`) kullanılmaz; ilk girişten sonra satır `sub`'a bağlanır. Operatör Entra'da `xms_edov` isteğe bağlı talebini açmalı |
| Info disclosure | SIEM test sonuçlarından iç ağ taraması (`SIEM_ALLOW_PRIVATE_NETWORKS=true`) | Ayar açıkken ağ hata kodları kiracıya (yanıt, durum, denetim kaydı) `connect_failed` olarak gösterilir; ayrıntı yalnızca sunucu günlüğünde |
| Spoofing | Yeniden başlatmadan sonra yakalanmış imzalı isteği tekrar oynatmak (tekrar önbelleği bellekte) | Süreç başlamadan önce imzalanmış istek (`X-Ts` < başlangıç) reddedilir; saati geride kalan cihaz kısa süre 401 alır ve yeniden dener. Birden çok API örneği çalıştırılırsa tekrar önbelleği paylaşılmalıdır (şu an tek örnek, ADR-0002) |
| Info disclosure | Sayfanın parola alanına kendi tahminini yazıp sahte `input` olayıyla tekrar kontrolünü tetiklemesi ve alanın temizlenmesinden kurum parolasını doğrulaması | Yalnızca güvenilir (`isTrusted`) girişle yazılmış değer kontrol edilir; betikle konan değer ne yazarken ne gönderirken kontrol edilir. Servis çalışanında sekme başına dakikada 20 kontrol (`pw_rate_limited`). Tarayıcı dışı bir parola yöneticisinin betikle doldurduğu değer bu yüzden kontrol edilmez |
| Info disclosure | DLP uyarısında bir değeri onaylayıp aynı türden başka bir değeri uyarısız göndermek | Onay sayıya değil değere bağlıdır (değerler yalnızca içerik betiğinin belleğinde, en fazla 500) |
| Info disclosure | Kiracılar arası IDOR | RLS + `with-tenant.ts`; çapraz kiracı testleri |
| Info disclosure | Konsolda saldırgan kontrollü veri (eklenti adı, gerekçe) ile XSS | Tümü düz metin render; CSP; React'te HTML render yok |
| DoS | Dev metin ile dedektörü kilitlemek / dolgu ile DLP'yi atlatmak | DLP metnin tamamını 5 MB'a kadar tarar (~35 ms); üstünde politika `dlp.oversize` karar verir (varsayılan `block`, `mask` hiçbir zaman); regex'ler doğrusal (ReDoS testi) |
| Info disclosure / EoP | Yöneticinin SIEM hedefini iç ağa veya meta veri adresine (SSRF) yönlendirmesi | Ad bir kez çözülür, her adres denetlenir, bağlantı adrese sabitlenir; özel aralıklar yalnızca operatör ayarıyla; meta veri her zaman reddedilir; yalnızca hata kodu döner (ADR-0021) |
| Info disclosure | SIEM'e gönderilen veri | Yalnızca `SiemEvent` şeması (olay özeti, cihaz kimliği, kullanıcı e-postası); tatbikat olayları gönderilmez; açma/değiştirme/anahtar yenileme denetim kaydında |
| Tampering / DoS | Üçüncü taraf engel listesindeki hatalı veya kötü niyetli bir kaydın kurumu kimlik sağlayıcısından veya sunucudan koparması (ADR-0029) | Yalnızca düz alan adı kabul edilir; `gov.tr`, sabit kimlik sağlayıcı listesi, sunucunun kendi adı, kurumun `idpDomains` adları ve bunları kapsayan üst adlar genel listeden hiçbir zaman engellenmez (yazarken ve cihaza verirken iki kez süzülür); kurumun kendi kayıtları kesilmez; liste varsayılan kapalı |
| Info disclosure | Ulusal liste çekilirken sunucudan veri sızması (ADR-0029) | İstek yalnızca sabit parametreler, sayfa numarası ve tarih taşır; kiracı, cihaz, kullanıcı verisi yok; adres kodda sabit, yönlendirme izlenmez; yanıt gövdesi loglanmaz |
| DoS | Olay yağmuru | Cihaz 60 istek/dk, toplu 200 olay, gövde 256 KB |
| EoP | `viewer` rolünün politika değiştirmesi | Her konsol ucunda RBAC; rol başına yetki testi |
| Info disclosure | MSSP üyelik sorgusuyla başka kimliklerin veya kiracıların listelenmesi | `console_memberships` yalnızca canlı oturum özeti alır, kimliği oturumdan türetir; serbest kimlik/kiracı parametresi yok; MSSP uçları kiracı kimliği döndürmez (ADR-0023). Yalnızca Dağıtım sayfası oturumun **kendi** kiracı kimliğini owner/admin'e gösterir (yönetilen politikada zaten dağıtılan, gizli olmayan değer; ADR-0024) |
| EoP | Kiracı değiştirmeyle üye olunmayan kiracıya geçmek | Gövdede yalnızca `adminId`; hedef oturumdaki kimliğin üyeliklerinden aranır, başka kimliğin veya olmayan yöneticinin kimliği aynı 404; hedef kiracı kimliği üyelik satırından; Origin kontrolü; kişi başına 10/dk; entegrasyon testi (ADR-0023) |
| EoP | Kaynak kiracıdaki MFA ile hedefte yazma / değiştirerek oturum uzatma | Yeni oturumda yalnızca girişteki IdP MFA'sı (`idp_mfa`), TOTP adım yükseltmesi taşınmaz; giriş zamanı ve mutlak bitiş korunur; yeni belirteç, eski oturum iptal (sabitleme yok) (ADR-0023) |
| Info disclosure | Müşteri özetinde veya denetim kaydında başka müşterilerin sızması | Özet yalnızca kimliğin üyeliklerine ait toplamlar (sayılar), üyelik başına RLS altında; `session.switch_out`/`switch_in` kayıtlarında hedef kiracı yok (ADR-0023) |
| EoP | Yöneticinin kendisinden yüksek rol vermesi, sahibi düşürmesi veya başka kiracının yöneticisine dokunması | Davet/rol/kaldırma yalnızca `admins:manage` (owner) + MFA + Origin; yönetici kimliği yol parametresi, sorgu `withTenant` + `tenant_id` ile; başka kiracının kimliği bilinmeyenle aynı 404; gövde `.strict()`, `tenantId` 400; birim + PostgreSQL testleri (ADR-0024) |
| DoS / EoP | Kurumun sahipsiz kalması (kendini kaldırma, iki sahibin aynı anda birbirini düşürmesi) | Sahip kendi rolünü değiştiremez, kendini kaldıramaz (409); sahip satırları `FOR UPDATE` ile kilitlenip işlem yapanın hâlâ sahip olduğu ve son sahip kontrolü aynı işlemde; yarış entegrasyon testi; CLI kurtarma yolu (ADR-0024) |
| EoP | Kaldırılan veya rolü değişen yöneticinin açık oturumla devam etmesi | Rol her istekte yeniden okunur; ayrıca rol değişikliği ve kaldırma o kiracıdaki oturumları hemen iptal eder, kaldırmada TOTP ve kurtarma kodları silinir; MSSP kişisinin diğer kiracılardaki satırları etkilenmez (ADR-0024) |
| Spoofing / Info disclosure | Konsoldan oluşturulan kayıt jetonunun sızması | Yalnızca `tokens:write` (owner, admin) + MFA + Origin; jeton yanıtta bir kez (`no-store`), yalnızca SHA-256 saklanır; liste, denetim kaydı ve log jetonu/özeti içermez (test); iptal anında yeni kayıtları durdurur; yönetici başına 20 yazma/dk (ADR-0024) |
| EoP | Konsol oturum çalma | HttpOnly, Secure, SameSite=Strict çerez; 8 saat; yönetici işlemleri için MFA zorunlu: OIDC `amr` içinde `mfa` veya IdP'de zorunlu MFA beyanı (ADR-0006) ya da konsolda TOTP adım yükseltme; tekrar oynatma koruması, kurtarma kodları sadece özet, yönetici başına 5 deneme/5 dk (ADR-0007) |

## 4. API ve konsol kuralları

- OWASP ASVS 5.0 Seviye 2 hedeflenir.
- Tüm girdiler Zod `.strict()`; gövde boyutu sınırlı.
- SQL sadece parametreli; string birleştirme lint ile yasak.
- Hata yanıtları genel; ayrıntı sadece logda, korelasyon kimliğiyle.
- Güvenlik başlıkları: HSTS, CSP (`default-src 'self'`), `X-Content-Type-Options`,
  `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`.
- Loglarda içerik, token, `deviceSecret`, e-posta (tam) yok; kullanıcı kimliği HMAC ile takma ad.
- Konsoldan üretilen kayıt jetonu (ADR-0024) yalnızca oluşturma yanıtında döner; istek logu yöntem,
  sorgusuz yol ve korelasyon kimliğinden ibarettir, yanıt gövdesi loglanmaz. Denetim kaydında
  yalnızca jeton kimliği, yönetici işlemlerinde yalnızca yönetici kimliği ve rol (e-posta değil).
- **Sunucudan dışarı bağlantılar** yalnızca şunlardır: OIDC sağlayıcıları (API), SIEM aktarımı
  (ADR-0021; `siem` servisi ve konsoldaki test düğmesi için API) ve, işletmeci açarsa, ulusal
  zararlı bağlantı listesi (ADR-0029; `intel` servisi, aşağıda). SIEM hedefi bir kez çözülür,
  dönen her adres genel tekil yayın adresi olmalıdır (geri döngü, RFC 1918, bağlantı yerel, CGNAT,
  ULA, çok noktaya yayın, belirtilmemiş ve meta veri adresleri reddedilir; özel aralıklar yalnızca
  `SIEM_ALLOW_PRIVATE_NETWORKS=true` ile), bağlantı çözülen adrese sabitlenir (DNS rebinding yok),
  yalnızca TLS 1.2+ ve sertifika doğrulaması açık, yönlendirme izlenmez, 10 sn zaman aşımı.
  Hata metni saklanmaz ve loglanmaz, yalnızca sabit kod. `siem` servisi sahip (BYPASSRLS) değil
  `sbg_app` kimliğiyle çalışır. Webhook HMAC anahtarı AES-256-GCM mühürlü saklanır, bir kez gösterilir.
- **Ulusal zararlı bağlantı listesi (ADR-0029), varsayılan kapalı.** `SBG_INTEL_TR_NATIONAL=true`
  ile `intel` servisi günde bir kez T.C. Siber Güvenlik Başkanlığı'nın listesini çeker:
  `GET https://siberguvenlik.gov.tr/api/address/index` (yalnızca `type=domain`, sayfa ve tarih
  süzgeci). Giden istekte kiracı, cihaz veya kullanıcı verisi yoktur; `User-Agent` yalnızca ürün
  adıdır. Adres yapılandırılamaz. Yalnızca HTTPS, TLS 1.2+, sertifika doğrulaması açık; ad bir
  kez çözülür, özel/ayrılmış adres reddedilir, bağlantı çözülen adrese sabitlenir; yönlendirme
  izlenmez; 30 sn zaman aşımı, sayfa başına 8 MiB, en fazla 12 sayfa ve 45.000 kayıt. Yanıt Zod
  ile ayrıştırılır, düz alan adı olmayan her kayıt atılır, gövde ve kayıtlar loglanmaz. Liste tek
  işlemde değiştirilir; hata halinde önceki liste kalır. Servis `sbg_app` ile bağlanır (tabloda
  yalnızca SELECT + tek dar işlev), `SBG_SECRET_KEY` taşımaz. Eklenti değişmez: cihazlar listeyi
  kendi sunucularından alır. Sınırlar: liste üçüncü taraf verisidir ve hata içerebilir; yalnızca
  en yeni kayıtlar (varsayılan 180 gün) sığar; kişisel kullanım modu bu listeyi almaz.

## 5. KVKK

KVKK'nın 16.09.2026 tarihli 2026/2035 sayılı ilke kararı: önceden aydınlatma, amaçla
sınırlı ve ölçülü denetim; gizli izleme hukuka aykırı; log incelemesi de veri işleme.

- Tarama geçmişi toplanmaz; sadece katalogdaki AI/SaaS alan adları için günlük sayılar.
- İçerik ve eşleşen değerler cihazdan çıkmaz.
- İlk çalıştırmada kullanıcı bilgilendirilir (F9).
- Olaylar 90 gün sonra silinir (zamanlanmış iş + test): compose `maintenance` servisi her gün `events_maintenance()` çalıştırır (`apps/api/src/cli/maintenance.ts`).
- Silme talebi ve sözleşme sonu: bir kurumun tüm verisi, denetim kaydı dahil, operatör tarafından
  sunucuda silinir (`infra/erase-tenant.sh`, ADR-0025, `docs/DEPLOYMENT.md` §11). API rolü bu
  işlevi çağıramaz; geriye yalnızca kişisel veri içermeyen bir silme kaydı kalır.
- KVKK kanıt paketi, istenen dönemin sonunda yürürlükte olan politikayı basar (`policy_history`);
  politika sürümleri kurum var oldukça saklanır (ayar içerir, kişisel veri içermez).
- SIEM aktarımı (ADR-0021) müşterinin kendi açtığı bir aktarımdır: olay özetleri ve cihaz
  kullanıcısının e-postası müşterinin seçtiği sisteme gider; o sistemdeki saklama müşterinin
  sorumluluğundadır. Varsayılan kapalıdır, ilk açılışta geçmiş olaylar gönderilmez.
- Scanfend veri işleyen, müşteri veri sorumlusu; veri işleme sözleşmesi şablonu satış paketinde.

## 6. CI güvenlik kapıları

| Aşama | Araç | Geçme koşulu |
| --- | --- | --- |
| Her commit | gitleaks, ESLint (güvenlik kuralları), `tsc` | 0 bulgu |
| Her PR | Semgrep, CodeQL, OSV-Scanner, testler, manifest izin farkı | Kritik/yüksek 0; izin değişikliği yok |
| Her build | SBOM (CycloneDX), Trivy (API imajı) | Kritik 0 |
| Her sürüm | OWASP ZAP (API + konsol), `test/malicious-pages` e2e | Yeni yüksek 0 |
| İlk gelirden sonra | Bağımsız pentest | Kritik/yüksek 0 |

ESLint'te zorunlu kurallar: `no-eval`, `no-implied-eval`, `no-new-func`,
`no-restricted-properties` (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`),
`no-restricted-globals` (`fetch`, `XMLHttpRequest`, `WebSocket` — `transport.ts` hariç),
`@typescript-eslint/no-explicit-any`, `eslint-plugin-security`.

## 7. Zafiyet bildirimi

`/.well-known/security.txt`, `security@` adresi; kritik bulgu için 72 saatte yama hedefi.
