# Mimari — Scanfend Browser Guard

**İlke:** Karar cihazda verilir; sunucuya sadece olay özeti gider.

```
Tarayıcı (Chrome / Edge)                          Sunucu (Türkiye, tek VM)
┌──────────────────────────────────────┐          ┌──────────────────────────┐
│ main-world/clipboard-hook.ts         │          │ Caddy (TLS)              │
│   └─ CustomEvent ──┐                 │          │   ├─ /api  → Fastify     │
│ content/ (izole)   ▼                 │          │   └─ /     → console SPA │
│   dlp.ts  password.ts  phishing.ts   │  HTTPS   │ Fastify API              │
│   ui/ (closed Shadow DOM)            │◄────────►│   enroll/policy/events/  │
│        │ chrome.runtime.sendMessage  │  olay +  │   intel/console          │
│ background/ (service worker)         │  politika│ PostgreSQL 16 (RLS)      │
│   enroll  policy  queue  transport   │          │ report worker (PDF)      │
│   inventory  dnr-rules  heartbeat    │          └──────────────────────────┘
└──────────────────────────────────────┘
```

## Repo yapısı

```text
apps/
  extension/
    manifest.json
    managed_schema.json
    src/background/   index.ts enroll.ts policy.ts queue.ts transport.ts inventory.ts dnr.ts heartbeat.ts
    src/content/      index.ts dlp.ts file-text.ts office.ts legacy-office.ts pdf.ts password.ts phishing.ts clickfix-bridge.ts ui/
    src/offscreen/    ocr.ts (ADR-0019: Tesseract OCR, offscreen belgede)
    src/main-world/   clipboard-hook.ts
    src/pages/        blocked.html blocked.ts welcome.html welcome.ts
    src/shared/       messages.ts (Zod şemaları) storage.ts logger.ts
    locales/          tr.json en.json
  api/
    src/routes/       enroll.ts policy.ts events.ts intel.ts console/*.ts
    src/auth/         device.ts oidc.ts rbac.ts
    src/db/           pool.ts with-tenant.ts siem-store.ts intel-store.ts
    src/siem/         format.ts (CEF, RFC 5424/5425, imza) address.ts (SSRF) transport.ts worker.ts (ADR-0021)
    src/intel/        hostname.ts (alan adı denetimi, asla engellenmez) feed.ts (ulusal liste istemcisi) worker.ts blocklist.ts (cihaza giden liste) (ADR-0029)
    src/cli/          admin.ts maintenance.ts siem.ts (dist/siem.js, `siem` servisi) intel.ts (dist/intel.js, `intel` servisi)
  console/            React + Vite
packages/
  detectors-tr/       tckn.ts vkn.ts iban.ts card.ts bulk.ts scan.ts index.ts
  ai-catalog/         catalog.ts (alan adı → araç adı, giriş seçicileri)
  contracts/          event.ts policy.ts enroll.ts siem.ts manage.ts (Zod, eklenti, API ve konsol ortak)
  db/                 migrations/*.sql
infra/                docker-compose.yml Caddyfile backup.sh
test/malicious-pages/ fake-login.html clickfix.html xss-event.html
docs/
```

## Manifest (MVP, değişmesi ADR ister)

```json
{
  "manifest_version": 3,
  "name": "__MSG_appName__",
  "default_locale": "tr",
  "minimum_chrome_version": "120",
  "permissions": ["storage", "alarms", "management", "declarativeNetRequest", "identity", "identity.email", "offscreen"],
  "host_permissions": ["<all_urls>"],
  "background": { "service_worker": "background.js", "type": "module" },
  "storage": { "managed_schema": "managed_schema.json" },
  "content_scripts": [
    { "matches": ["<all_urls>"], "js": ["clipboard-hook.js"], "run_at": "document_start", "all_frames": true,
      "match_about_blank": true, "match_origin_as_fallback": true, "world": "MAIN" },
    { "matches": ["<all_urls>"], "js": ["content.js"], "run_at": "document_start", "all_frames": true,
      "match_about_blank": true, "match_origin_as_fallback": true }
  ],
  "content_security_policy": { "extension_pages": "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'" },
  "web_accessible_resources": []
}
```

Notlar:
- `externally_connectable` tanımlanmaz (web sayfaları eklentiye mesaj gönderemez).
- `offscreen` ve `'wasm-unsafe-eval'` (ADR-0019): yüklenen veya yapıştırılan resimler, pakete
  gömülü Tesseract (WebAssembly) ile `pages/offscreen.html` içinde okunur. İçerik betiği resmi
  servis çalışanına (`ocr` mesajı), o da offscreen belgeye iletir; belge yalnızca servis
  çalışanından gelen istekleri kabul eder ve 2 dakika boşta kalınca kapatılır.
- `identity.email`: yönetilen profilde `chrome.identity.getProfileUserInfo` ile kullanıcı e-postası.
- `match_about_blank` + `match_origin_as_fallback`: pano kancası `about:blank`, `srcdoc`, `blob:` çerçevelerine
  ve `window.open('')` pencerelerine de girer. Aksi halde sayfa taze bir çerçevenin kancasız
  `writeText`/`setData` işlevini kendi nesnesi üzerinde çağırıp ClickFix korumasını atlatabilir (S4-07).
- DLP mantığı `content.js` içinde sadece AI kataloğundaki alan adlarında etkinleşir.

## Yönetilen politika şeması (`managed_schema.json`)

```json
{
  "type": "object",
  "properties": {
    "tenantId": { "type": "string" },
    "enrollmentToken": { "type": "string" },
    "apiBaseUrl": { "type": "string" },
    "privacyNoticeUrl": { "type": "string" }
  }
}
```

## Mesaj ve veri sözleşmeleri (`packages/contracts`)

```ts
// event.ts — sunucuya giden TEK olay biçimi. Alan eklemek ADR ister.
export const EventType = z.enum([
  'dlp', 'ai_usage', 'password_reuse', 'phishing_block', 'phishing_warn',
  'clickfix', 'extension_inventory', 'heartbeat', 'error',
  'bec_warn', // ADR-0009: IBAN değişikliği dolandırıcılığı; domain = web posta servisi
  'drill',    // ADR-0013: kimlik avı/ClickFix tatbikatı; domain YOK
]);

export const Event = z.object({
  id: z.string().uuid(),                 // cihazda üretilir, tekrar gönderimde idempotent
  type: EventType,
  ts: z.string().datetime(),
  domain: z.string().max(253).optional(), // sadece eTLD+1, yol ve sorgu YOK
  aiTool: z.string().regex(CODE).optional(), // katalog anahtarı; sunucu bilmediğini düşürür
  action: z.enum(['monitor', 'warn', 'warn_override', 'mask', 'block']).optional(),
  channel: z.enum(['paste', 'submit', 'file', 'drop', 'clipboard_write', 'page', 'navigation', 'copy']).optional(),
  counts: z.record(z.enum(['tckn', 'vkn', 'iban', 'card', 'email_bulk', 'phone_bulk', 'secret']), z.number().int().min(0).max(10000)).optional(),
  overrideReason: z.string().max(200).optional(), // gerekçe; redactReason ile cihazda ve sunucuda maskelenir
  fileMeta: z.object({ ext: z.string().regex(/^[a-z0-9]{0,10}$/), sizeKb: z.number().int() }).optional(),
  extensions: z.array(z.object({
    id: z.string().max(64), name: z.string().max(128), version: z.string().max(32),
    permissions: z.array(z.string().max(128)).max(100), installType: z.string().max(32),
  })).max(500).optional(),
  errorCode: z.string().regex(CODE).optional(), // CODE = /^[A-Za-z0-9_.:-]{1,64}$/, serbest metin değil
  // ADR-0013: yalnızca hizmet çalışanı doldurur; alan adı, URL veya içerik yok
  drill: z.object({ campaign: z.string().uuid(), scenario: z.enum(['login', 'clickfix']),
    outcome: z.enum(['shown', 'failed', 'closed']) }).strict().optional(),
}).strict();

export const EventBatch = z.object({ events: z.array(Event).min(1).max(200) }).strict();
```

Olayda **asla** bulunmaz: metin içeriği, eşleşen değerler, şifre veya özeti, tam URL,
sayfa başlığı, DOM parçası.

## API

| Uç | Kimlik | Açıklama |
| --- | --- | --- |
| `POST /api/v1/enroll` | enrollmentToken | `{tenantId, enrollmentToken, deviceInfo}` → `{deviceId, deviceSecret}`; plan reddederse 403 `seat_limit_reached` / `plan_expired` (ADR-0014) |
| `GET /api/v1/policy` | cihaz | Güncel politika + `etag`; `If-None-Match` destekler. `phishing.blocklistVersion` sunucuda doldurulur: cihazın o an alacağı engel listesinin sürümü (ADR-0029); eklenti listeyi yalnızca bu değer değişince indirir |
| `POST /api/v1/events` | cihaz | `EventBatch`; 200 olaya kadar; cihaz başı 60 istek/dk. Zarf katıdır (400); olaylar tek tek doğrulanır, geçersiz olan kaydedilmeden atlanır, `counts` içindeki bilinmeyen veri türü anahtarları düşürülür (yeni eklenti, eski sunucu). Yanıt: `{ accepted, stored, rejected }`. İsteğe bağlı `x-sbg-ext-version` ve `x-sbg-browser-version` başlıkları cihaz satırındaki sürümleri günceller; biçime uymayan başlık yok sayılır (ADR-0030) |
| `GET /api/v1/intel/blocklist` | cihaz | Engel listesi, en fazla 50.000 alan adı: önce kurumun kendi kayıtlarının tamamı, kalan yere genel liste (elle eklenenler, sonra ulusal liste en yeniden eskiye; ADR-0029). Alfabetik sıralı; sürüm = içerik özeti |
| `/api/v1/console/*` | OIDC oturumu + RBAC | Konsol uçları |
| `GET /api/v1/console/devices?health=&limit=&afterRevoked=&afterTs=&afterId=` | `devices:read` | Cihaz listesi + sağlık (`active` < 15 dk, `quiet` < 72 sa, `stale`, `revoked`), kiracı geneli özet. Sayfalı (keyset): sıra iptal edilmemişler önce, en uzun süredir görülmeyen önce, sonra kimlik; `limit` varsayılan 100, en fazla 500; yanıttaki `next` bir sonraki sayfanın imlecidir, son sayfada `null` |
| `GET /api/v1/console/reports/kvkk.pdf?from=&to=&lang=` | `compliance:read` (owner, admin) | KVKK uyum kanıt paketi (ADR-0012): teknik tedbirler, dönemdeki politika değişiklikleri ve değiştiren yönetici e-postası, `audit_log_verify()` sonucu, olay sayıları, cihaz kapsaması; varsayılan 30 gün, en fazla 90; `report.download` denetim kaydı |
| `GET /api/v1/console/reports/shadow-ai.pdf?from=&to=&lang=` | `reports:read` | Gölge AI Raporu PDF (sunucuda pdfkit + DejaVu Sans), İstanbul günleri, en fazla 90 gün, yönetici başına hız sınırı, `report.download` denetim kaydı; yalnızca sayılar |
| `GET /api/v1/console/mfa`, `POST …/mfa/setup\|confirm\|verify\|reset` | oturum (tüm roller) | TOTP iki adımlı doğrulama: kurulum (girişten sonra 15 dk), onay + 10 kurtarma kodu, oturumu MFA'ya yükseltme, sıfırlama (MFA gerekli) — ADR-0007 |
| `GET /api/v1/console/drills` | `reports:read` | Tatbikat sonuçları (ADR-0013): kampanya ve senaryo başına cihaz sayısı (gösterildi, düştü, fark etti), son 90 gün; kimin düştüğü yok. `drill` olayları `GET /console/events` listesinde hiç dönmez |
| `GET /api/v1/console/plan` | `devices:read` | Plan (ADR-0014): durum (`unlimited`, `active`, `grace`, `expired`), plan adı, kullanıcı sınırı, tolerans dahil üst sınır, kullanıcı (koltuk) sayısı, tarihler |
| `POST /api/v1/console/devices/:id/revoke` | `devices:write` (owner, admin) + MFA | Cihazı iptal eder, koltuğu boşaltır; `device.revoke` denetim kaydı. Süre bitince de çalışır |
| `GET /api/v1/console/extensions` | `devices:read` | Eklenti envanteri, eklenti kimliği başına bir satır: en yüksek risk puanı, cihaz sayısı, son görülen ad/sürüm/izinler; en riskli önce, en fazla 500 |
| `GET /api/v1/console/audit?limit=&beforeSeq=` | `audit:read` (tüm roller) | Denetim kaydı, en yeni önce (`chain_seq` ile sayfalama, en fazla 200); yapan e-postası aynı kiracının `admins` tablosundan; `chainBrokenAt` = `audit_log_verify()` |
| `GET/PUT /api/v1/console/policy`, `GET /api/v1/console/policy/history` | `policy:read` / `policy:write` + MFA | Sürümlü politika (iyimser eşzamanlılık, 409), denetim kaydından değişiklik geçmişi |
| `GET/PUT /api/v1/console/siem` | `siem:read` / `siem:write` (owner, admin) + MFA | SIEM aktarımı (ADR-0021): webhook (https URL) ve Syslog/TLS (host, port, isteğe bağlı CA PEM) ayarları, `hasSecret`, son durum (kodlar); `siem.update` denetim kaydı. Webhook'u anahtarsız açmak 409 |
| `POST /api/v1/console/siem/rotate-secret` | `siem:write` + MFA | Yeni webhook HMAC anahtarı, yanıtta **bir kez**; mühürlü saklanır; `siem.secret_rotate` |
| `POST /api/v1/console/siem/test` | `siem:write` + MFA | Açık yollara tek bir `siem_test` olayı; yol başına `ok` / hata kodu; kurum başına 6/dk; `siem.test` |
| `GET /api/v1/console/session/tenants` | oturum (tüm roller) | ADR-0023: oturumdaki kimliğin üyelikleri (`adminId`, kiracı adı, rol, `current`); kiracı kimliği yok, en fazla 100 |
| `POST /api/v1/console/session/switch` | oturum + Origin | ADR-0023: `{ adminId }` (başka kimliğin/olmayan yönetici 404, kendisi 409); yeni oturum çerezi, eski oturum iptal; giriş zamanı ve bitiş korunur; yalnızca IdP MFA'sı taşınır, TOTP taşınmaz; kişi başına 10/dk; `session.switch_out` (kaynak) + `session.switch_in` (hedef) |
| `GET /api/v1/console/mssp/overview` | oturum; satır başına o kiracıdaki rol (`events:read` + `devices:read`) | ADR-0023: her üyelik için yalnızca toplamlar: plan durumu/adı, kullanıcı sınırı, aktif kullanıcı, son 7 gün olay sayısı türe göre, son olay (tatbikat ve kalp atışı hariç); üyelik başına bir `withTenant`; kişi başına 20/dk |
| `GET /api/v1/console/admins` | `admins:read` (owner, admin) | ADR-0024: kiracının yöneticileri (e-posta, sağlayıcı veya `other`, rol, `invited`/`active`, 2FA, son giriş, `self`) ve bu sunucuda tanımlı giriş sağlayıcıları (yalnızca kimlikler); en fazla 500 |
| `POST /api/v1/console/admins` | `admins:manage` (owner) + MFA + Origin | ADR-0024: `{ email, provider, role }` (sıkı e-posta, yalnızca tanımlı sağlayıcı; `tenantId` 400); aynı kiracı + issuer + e-posta 409; `admin.invite` (`<adminId>:<rol>`) |
| `POST /api/v1/console/admins/:id/role`, `…/:id/remove` | `admins:manage` + MFA + Origin | ADR-0024: başka kiracının/olmayan yönetici 404; kendisi 409 `self_change`; sahip satırları `FOR UPDATE` ile kilitli, son sahip 409 `last_owner`, yarışta düşürülen işlem yapan 403; hedefin bu kiracıdaki oturumları iptal, kaldırmada TOTP + kurtarma kodları silinir; `admin.role_change` (`<id>:<eski>-><yeni>`) / `admin.remove` (`<id>:<rol>`) |
| `GET /api/v1/console/enrollment-tokens` | `tokens:read` (owner, admin) | ADR-0024: `deployment` (`tenantId`, `apiBaseUrl` = genel köken) ve jetonlar: kimlik, oluşturma, bitiş, iptal, kaydolan cihaz sayısı; jeton/özet asla; en yeni önce, en fazla 200 |
| `POST /api/v1/console/enrollment-tokens` | `tokens:write` + MFA + Origin + yazılabilir plan | ADR-0024: `{ days }` 1–365 (varsayılan 90); jeton CLI ile aynı üretilir (32 bayt base64url, yalnızca SHA-256 saklanır), yanıtta **bir kez**; `enrollment_token.create` (`<tokenId>`) |
| `POST /api/v1/console/enrollment-tokens/:id/revoke` | `tokens:write` + MFA + Origin | ADR-0024: başka kiracının/olmayan 404, zaten iptal 409; kayıtlı cihazlar çalışır; `enrollment_token.revoke` (`<tokenId>`) |

ADR-0024 yönetim yazmaları yönetici başına dakikada 20 ile sınırlıdır (`manageWritesPerMinute`).

Plan süresi ve 14 günlük ek süre bitince (ADR-0014) `PUT /console/policy`, SIEM yazma uçları ve
iki PDF ucu ve kayıt jetonu oluşturma 403 `plan_expired` döner; okuma uçları, cihaz iptali, jeton
iptali, yönetici yönetimi (ADR-0024) ve cihaz uçları çalışmaya devam eder.

Cihaz kimlik doğrulaması: `Authorization: Device <deviceId>.<HMAC-SHA256(deviceSecret, method|path|ts|sha256(body))>`
ve `X-Ts` başlığı; ±5 dakika saat toleransı; `deviceSecret` sunucuda Argon2id özeti olarak saklanır.

## Veritabanı (özet)

```sql
-- Her tabloda tenant_id ve RLS:
-- ALTER TABLE x ENABLE ROW LEVEL SECURITY;
-- CREATE POLICY tenant_isolation ON x USING (tenant_id = current_setting('app.tenant_id')::uuid);
tenants(id, name, created_at)
enrollment_tokens(id, tenant_id, token_hash, expires_at, revoked_at)
devices(id, tenant_id, secret_hash, user_email, browser, last_seen_at, revoked_at)
policies(tenant_id, version, body jsonb, updated_by, updated_at)
policy_history(tenant_id, version, policy jsonb, changed_at, actor)   -- 0013: her politika kaydı aynı işlemde buraya da yazılır; sbg_app yalnızca SELECT + INSERT; KVKK paketi dönem sonunda yürürlükte olan sürümü buradan okur; kiracı var oldukça saklanır
events(id, tenant_id, device_id, type, ts, received_at, payload jsonb, ingest_seq)   -- aylık bölümleme, 90 gün saklama (`maintenance` servisi, günlük)
  -- ingest_seq (0015, ADR-0026): BEFORE INSERT tetikleyicisi kiracı başına işlem kilidi alıp genel diziden atar; SIEM imlecinin sırası
ai_usage_daily(tenant_id, user_email, ai_tool, day, visits)   -- 90 günden eski satırlar günlük bakımda silinir (0012)
extensions(tenant_id, device_id, ext_id, name, version, permissions, risk_score, seen_at)  -- risk_score: ingest'te 0–100 (izin ağırlıkları, tüm siteler, sideload; admin kurulumu yarı)
admins(id, tenant_id, oidc_issuer, oidc_sub, email, role, last_login_at)   -- oidc_sub NULL = bekleyen davet (ADR-0006)
  -- ADR-0024: konsoldan davet/rol/kaldırma RLS altında (sbg_app); son sahip koruması sahip satırlarında FOR UPDATE
  -- ADR-0023 (0010): (tenant_id, oidc_issuer, oidc_sub) ve (tenant_id, oidc_issuer, lower(email)) tekil;
  -- aynı kimlik birden çok kiracıda ayrı satır (kendi rolü, kendi TOTP'si) = üyelik
console_sessions(id_hash, tenant_id, admin_id, mfa, idp_mfa, created_at, expires_at, revoked_at)   -- sadece SHA-256 özeti
  -- idp_mfa: girişte IdP'den gelen MFA (amr / operatör beyanı); kiracı değiştirmede yalnızca bu taşınır
admin_totp(admin_id, tenant_id, secret_enc, confirmed_at, last_step)   -- AES-256-GCM, ADR-0007
admin_recovery_codes(admin_id, tenant_id, code_hash, used_at)   -- sadece SHA-256 özeti
audit_log(id, tenant_id, actor, action, target, ts, prev_hash, hash)   -- append-only
  -- tek istisna (0014, ADR-0025): tenant_erase() içinde, tablo sahibi olarak, silinen kiracının satırları
tenant_erasures(id, erased_tenant_id, erased_at, row_counts jsonb)   -- 0014: kiracıya bağlı değil, kişisel veri yok, sbg_app okuyamaz
-- tenant_erase(tenant, tam ad): SECURITY DEFINER, EXECUTE yalnızca sahip rolünde (infra/erase-tenant.sh);
--   tenant_id sütunu olan her tabloyu siler, listesinde olmayan bir tablo varsa hata verir
former_admins(id, tenant_id, email, removed_at)   -- 0011: kaldırılan yöneticinin e-postası; admin_emails görünümü (admins ∪ former_admins, security_invoker) denetim/politika/SIEM "kim" sütunlarını besler
tenant_plans(tenant_id, plan, seat_limit, starts_at, ends_at, updated_at)   -- ADR-0014; sbg_app yalnızca SELECT, satır yoksa sınırsız
-- koltuk = kullanıcı: tenant_active_seats(), tenant_user_has_seat() (0008)
siem_settings(tenant_id, webhook_enabled, webhook_url, webhook_secret_enc, syslog_enabled, syslog_host, syslog_port,
              syslog_ca_pem, cursor_seq, consecutive_failures, next_attempt_at,
              last_success_at, last_error_at, last_error_code, last_error_transport, updated_by, updated_at)
  -- ADR-0021 (0009): secret AES-256-GCM; hata yalnızca kod (last_error_transport NULL = olay okuması başarısız)
  -- ADR-0026 (0015): imleç = son teslim edilen olayın events.ingest_seq değeri
-- siem_due_tenants(limit): SECURITY DEFINER, yalnızca teslim zamanı gelmiş kiracı kimlikleri (siem çalışanı)
-- console_memberships(session_hash): SECURITY DEFINER (0010, ADR-0023), CANLI oturumun kimliğinin
--   üyelikleri (admin_id, tenant_id, tenant_name, role); kimlik oturumdan türetilir, serbest parametre yok
-- admin_login_lookup (0010): bekleyen tüm davetleri bağlar, en son kullanılan üyeliği döndürür
-- events_tenant_ingest_idx (tenant_id, ingest_seq): SIEM teslim sırası
blocklist_domains(tenant_id, domain, added_at)   -- kurumun kendi engel kayıtları (RLS)
global_blocklist_domains(domain, added_at, source, listed_at)   -- tenant_id ve RLS yok; sbg_app yalnızca SELECT
  -- ADR-0029 (0016): source NULL = elle eklenmiş, 'tr-national' = ulusal zararlı bağlantı listesi; listed_at = beslemedeki tarih
-- intel_replace_tr_national(alan adları, tarihler): SECURITY DEFINER, EXECUTE sbg_app; yalnızca 'tr-national'
--   satırlarını tek işlemde değiştirir (en fazla 50.000), diğer satırlara dokunmaz
```

### SIEM teslim çalışanı (ADR-0021, ADR-0026)

`siem` compose servisi (`node dist/siem.js`, `internal` + `egress`, salt okunur, `cap_drop: ALL`)
`sbg_app` rolüyle bağlanır, sahip kimliği taşımaz. `SBG_SECRET_KEY` de taşımaz: yalnızca webhook
imza anahtarlarını açan türetilmiş anahtarı, ağı olmayan tek seferlik `siem-key` servisinin
`siem_key` birimine yazdığı dosyadan okur. 30 saniyede bir `siem_due_tenants()` ile
teslim zamanı gelen kurumları bulur; her biri için `withTenant` içinde imleçten sonraki en fazla
500 olayı (`drill` ve `heartbeat` hariç) `ingest_seq` sırasıyla okur, açık yollara (webhook: 200'lük
POST'lar, Syslog: tek TLS bağlantısında RFC 5425 çerçeveler) gönderir ve hepsi kabul edince imleci
ilerletir. Bekleme süresi yoktur: `ingest_seq` kiracı başına işlem kilidi altında atandığı için
geç tamamlanan bir kayıt işlemi imlecin gerisinde kalamaz (0015). Hata (teslim veya olay okuması):
imleç kalır, kod saklanır, 30 sn → 15 dk üstel bekleme. Hedef adresler çözülür,
iç/ayrılmış adresler reddedilir, bağlantı çözülen adrese sabitlenir (`SIEM_ALLOW_PRIVATE_NETWORKS`).

### Ulusal zararlı bağlantı listesi çalışanı (ADR-0029)

`intel` compose servisi (`node dist/intel.js`, `internal` + `egress`, salt okunur, `cap_drop: ALL`)
varsayılan olarak kapalıdır ve boşta bekler (veritabanı bağlantısı ve ağ çağrısı yok).
`SBG_INTEL_TR_NATIONAL=true` ile açılınca başlangıçta ve sonra 24 saatte bir
`https://siberguvenlik.gov.tr/api/address/index` adresinden (adres kodda sabit) son
`SBG_INTEL_TR_WINDOW_DAYS` günün (varsayılan 180) `domain` kayıtlarını sayfa sayfa okur: en fazla
12 sayfa, 45.000 alan adı. Her yanıt Zod ile ayrıştırılır; düz alan adı olmayan kayıtlar ve
"asla engellenmez" kurallarıyla çakışanlar (`gov.tr`, kimlik sağlayıcılar, sunucunun kendi adı)
atılır. Sonuç `intel_replace_tr_national()` ile tek işlemde yazılır. Herhangi bir sayfa başarısız
olursa hiçbir şey yazılmaz, önceki liste kalır, 15 dk → 6 sa üstel bekleme uygulanır. Servis
`sbg_app` ile bağlanır; sahip kimliği ve `SBG_SECRET_KEY` taşımaz. Giden istekte kiracı veya cihaz
verisi yoktur. Kişisel kullanım modu (sunucusuz) bu listeyi almaz.

Cihaza giden liste `intel/blocklist.ts` içinde kurulur: kurumun kendi kayıtları hiçbir zaman
kesilmez; genel kayıtlara "asla engellenmez" süzgeci (ek olarak kurumun `password.idpDomains`
adları) burada bir kez daha uygulanır.

Uygulama kullanıcısı tablo sahibi değildir (RLS atlanamaz). `with-tenant.ts` her istekte
`SET LOCAL app.tenant_id` yapan bir işlem sarmalayıcısıdır; başka yoldan sorgu yasak.

## Politika biçimi (`packages/contracts/policy.ts`)

```ts
export const Action = z.enum(['monitor', 'warn', 'mask', 'block']);
export const Policy = z.object({
  version: z.number().int(),
  mode: z.enum(['monitor_only', 'enforce']),   // Gölge AI Raporu = monitor_only
  dlp: z.object({
    enabled: z.boolean(),
    actions: z.record(z.enum(['tckn','vkn','iban','card','email_bulk','phone_bulk','secret']), Action),
    allowedAiTools: z.array(z.string()),      // bu araçlarda DLP yine çalışır, sadece "izinli" raporlanır
    oversize: z.enum(['warn', 'block']).optional(), // 5 MB üstü metin (tam taranamaz); yoksa block
    messaging: z.boolean().optional(),        // ADR-0011: WhatsApp/Telegram Web'de de uygula; yoksa açık
  }),
  password: z.object({ enabled: z.boolean(), idpDomains: z.array(z.string()), allowDomains: z.array(z.string()),
    reuse: z.enum(['warn', 'block']).optional() }),   // ADR-0031: yoksa warn (kullanıcı o sitede devam edebilir)
  phishing: z.object({ enabled: z.boolean(), blocklistVersion: z.string() }),
  clickfix: z.object({ enabled: z.boolean(), action: z.enum(['warn', 'block']) }),
  bec: z.object({ enabled: z.boolean() }).optional(), // ADR-0009; yoksa etkin
  privacyNoticeUrl: z.string().url().optional(),
}).strict();
```

## Eklenti iç akışları

**Mesajlaşma DLP'si (ADR-0011):** `MESSAGING_CATALOG` (`@sbg/ai-catalog`) sitelerinde
`installDlp(app, 'messaging')` çalışır; politika `dlpPolicyFor(policy, 'messaging')` ile alınır
(`dlp.messaging === false` ise DLP kapalı). Metin yapıştırma ve Enter yalnızca besteci
seçicilerinde denetlenir. Servis çalışanı bu sitelerden gelen `dlp` olayına `aiTool` koymaz,
`domain` olarak katalog alan adını yazar; `ai_usage` üretmez.

**Türkiye kimlik avı paketi (ADR-0010):** `schedulePhishingCheck` Microsoft/Google taklidi
bulamazsa `collectTrSignals` çalışır: sayfada şifre, T.C. kimlik, kart veya SMS kodu alanı yoksa
metin hiç okunmaz. Varsa `shared/tr-brands.ts` kataloğundaki markalar puanlanır (alan 2/3, marka
alan adında 3, başlıkta 2, metinde 1, logo/favicon 1, kategoriye özgü tuzak ifadesi 2; eşik 6).
Marka başlıkta veya alan adında yoksa puanlanmaz. Olay mevcut `phishing_warn`; marka olayda yok.

**IBAN değişikliği dolandırıcılığı (ADR-0009):** yalnızca üst çerçevede ve `WEBMAIL_HOSTS`
(Gmail, Outlook, Yandex, Yahoo) üzerinde `content/bec.ts` çalışır. `MutationObserver` + 1,5 sn
gecikmeyle açık iletideki IBAN'ları `@sbg/detectors-tr` ile bulur; gönderen alan adı başlık
özniteliğinden (`email`, `data-hovercard-id`, `title`, `aria-label`) veya `<adres>` metninden
okunur. Puan: değişiklik dili 3, benzer alan adı 3, ücretsiz posta / bilinmeyen gönderen / aciliyet
1'er; eşik 3. Gönderen bilinirliği `becCheck` / `becLearn` mesajlarıyla servis çalışanına sorulur;
orada alan adı yalnızca cihaza özgü anahtarla HMAC-SHA256 (12 bayt) özet ve silme komşuluğu
özetleri olarak saklanır (`becKnown`, en fazla 1000). Uyarı kartı bilgi verir, hiçbir şeyi
engellemez; işaretli IBAN kopyalanırsa ikinci kart (`channel: 'copy'`). Olayda yalnızca web posta
servisinin alan adı bulunur.

**DLP (yapıştırma):** `content/dlp.ts` → `paste` olayını capture fazında dinler →
`clipboardData.getData('text/plain')` → `detectors-tr.scan()` → politika eylemi:
`block` ise `preventDefault()` + uyarı; `mask` ise `preventDefault()` + maskelenmiş metni
`document.execCommand('insertText')` ile ekle; `warn` ise `preventDefault()` + uyarı kartı,
kullanıcı "Devam et" derse gerekçe al ve orijinal metni ekle. Her durumda olay kuyruğa.

**ClickFix:** `main-world/clipboard-hook.ts` sayfa kodundan önce çalışır;
`navigator.clipboard.writeText`, `navigator.clipboard.write` ve `DataTransfer.prototype.setData`
sarılır, orijinal referanslar kapanışta saklanır, sarmalayıcılar `Object.defineProperty`
ile yazılamaz yapılır. Komut deseni görülürse yazma reddedilir ve
`document.dispatchEvent(new CustomEvent('__sbg_cf', {detail: "<tür>\n<metin>"}))` ile izole
dünyaya haber verilir (metin en fazla 4096 karakter; cihazdan çıkmaz). Sayfa bu olayı taklit
edebilir; bu sadece sahte uyarı üretir, korumayı atlatmaz (bkz. SECURITY.md).
`clickfix.action = 'warn'` ise kartta "Yine de kopyala" vardır: kullanıcı gerekçe yazarsa komutu
izole dünyadaki eklenti kodu kopyalar (ADR-0008); `block` ise yalnızca engel kartı.

**Kuyruk:** Olaylar `chrome.storage.local` içinde en fazla 5.000 olay; 30 sn'de bir veya
50 olayda bir toplu gönderim; üstel geri çekilme; dolarsa en eski `ai_usage` olayları atılır.

**Service worker uykusu:** Durum bellekte tutulmaz; `chrome.alarms` ile 1 dk kalp atışı,
5 dk politika çekme, 24 saat envanter.
