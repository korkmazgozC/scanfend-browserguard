# Yayın öncesi güvenlik turu (S4-07)

Tarih: 24.11.2026 · Kapsam: eklenti 0.1.0, API, konsol, `infra/` (tek sunucu yığını)

Yöntem:

1. `SECURITY.md` kontrol listesinin her maddesi kodda ve testte arandı.
2. Eklentiye yeni saldırgan sayfalarla saldırıldı (`test/malicious-pages`, Playwright).
3. Yerel üretim yığınına (`https://localhost`, Caddy + API + konsol) OWASP ZAP pasif ve aktif
   taraması yapıldı.

## Özet

| No | Bulgu | Önem | Durum |
| --- | --- | --- | --- |
| B1 | ClickFix kancası taze bir çerçeveden ödünç alınan işlevle atlatılabiliyordu | **Yüksek** | Düzeltildi |
| B2 | DLP yalnızca ilk 200 KB'ı tarıyordu: dolgu + kart numarası denetimsiz geçiyordu | **Yüksek** | Düzeltildi |
| B3 | 90 günlük olay silme işi zamanlanmamıştı (gizlilik politikası vaadi) | Orta | Düzeltildi (S4-06 sırasında) |
| B4 | `security.txt` içinde RFC 9116'nın zorunlu `Expires` alanı yoktu | Düşük | Düzeltildi |
| B5 | COOP/CORP/COEP başlıkları yoktu | Düşük | Düzeltildi |
| B6 | `index.html` için `Cache-Control` yoktu; eksik `/assets/*` dosyası 200 + SPA kabuğu dönüyordu | Düşük | Düzeltildi |
| B7 | SNI göndermeyen istemciler (ör. noktasız ana makine adıyla Java) TLS el sıkışmasında reddediliyordu | Bilgi | Düzeltildi (`default_sni`) |
| B8 | Gizli bir çerçevede engellenen ClickFix denemesinde uyarı kartı görünmez kalır | Düşük | Kabul edildi (aşağıda) |
| B9 | Hata yanıtlarında `Server: Caddy` / `Via: 1.1 Caddy` sızıyor, güvenlik başlıkları eksik; TRACE/TRACK API'ye iletiliyordu (ZAP 40025) | Düşük | Düzeltildi |

### B1: Farklı JavaScript alanından (realm) ödünç işlevle ClickFix

**Saldırı:** Kanca, sayfanın `Clipboard.prototype.writeText`, `DataTransfer.prototype.setData` ve
`Document.prototype.execCommand` işlevlerini kilitliyordu. Ancak sayfa
`document.createElement('iframe')` ile taze bir `about:blank` çerçeve açıp o çerçevenin
**kancasız** işlevini kendi nesnesi üzerinde çağırabiliyordu:

```js
frame.contentWindow.Clipboard.prototype.writeText.call(navigator.clipboard, KOMUT)
```

Aynı yol `copy` olayında `setData`, `blob:` çerçeveler ve `window.open('')` pencereleri için de
çalışıyordu. 7 varyanttan 4'ü komutu panoya yazdı.

**Düzeltme:** İki içerik betiğine `match_about_blank` ve `match_origin_as_fallback` eklendi. Kanca
artık `about:blank`, `srcdoc`, `blob:` çerçevelerde ve açılır pencerelerde de `document_start`'ta
kuruluyor. İzin listesi değişmedi.

**Test:** `test/malicious-pages/clickfix-realms.html` ve e2e "ClickFix across JavaScript realms"
(7 varyant). Düzeltmeden önce 4'ü kırmızı, sonra 7'si yeşil.

### B2: Dolgu ile DLP atlatma

**Saldırı:** `scan()` metnin ilk 200 000 karakterine bakıyordu. 200 KB zararsız metin ve ardından
kart numarası yapıştırınca hiçbir şey algılanmıyor, metin yapay zeka aracına gidiyordu. Belgede
vaat edilen `monitor` olayı da üretilmiyordu.

**Düzeltme (ürün kararı, 24.11.2026):**

- Tarama sınırı 5 MB'a çıkarıldı. Ölçüm: 5 MB ≈ 34 ms.
- 5 MB üstünü yeni politika alanı `dlp.oversize` (`block` | `warn`, varsayılan `block`) belirler.
  Taranan kısım temiz olsa bile bu kural uygulanır.
- `mask` hiçbir zaman uygulanmaz, çünkü taranmamış kuyruk açıkta kalırdı.
- `monitor_only` modunda yalnızca kaydedilir.
- Konsolun Politika sayfasına "5 MB üstü metin" seçimi eklendi (TR/EN).
- Uyarı kartı metinleri TR/EN.

**Test:** Birim testleri (`content-logic.test.ts`, `contracts.test.ts`), konsol testi, e2e
"padding attack" (1 MB dolgu + kart engellendi) ve "over 5 MB" (varsayılan engelle).

### B8: Kabul edilen artık risk

ClickFix denemesi gizli (`display:none`) bir çerçeveden yapılırsa:

- Kanca komutu yine engeller ve olay sunucuya `clickfix/block` olarak gider.
- Uyarı kartı o gizli çerçevenin içinde açıldığı için kullanıcı görmez.
- Sayfadaki "Win+R … yapıştırın" yönergesi ikinci katman metin sezgiseliyle ayrıca uyarılır.

Komut panoya ulaşmadığı için risk düşük kabul edildi. İyileştirme (kartı üst çerçevede göstermek)
Faz 2'ye bırakıldı.

## Saldırgan sayfa e2e seti

| Senaryo | Dosya / test | Sonuç |
| --- | --- | --- |
| Pano: `writeText`, `execCommand`, `copy`+`setData` | `clickfix.html` | Engellendi; normal kopyalama çalışıyor |
| Pano: ödünç işlev (iframe, srcdoc, blob:, açılır pencere) | `clickfix-realms.html` | Engellendi (B1 sonrası) |
| Sahte `__sbg_cf` olayı ile HTML enjeksiyonu, kancayı kaldırma | `xss-event.html` | Etkisiz |
| Uyarı kartını okuma (`shadowRoot`, `textContent`, yeniden `attachShadow`) | e2e "Hostile page" | Okunamıyor |
| Uyarı kartını DOM'dan silerek tutulan metni serbest bırakma | e2e "Hostile page" | Metin serbest kalmıyor |
| Eklenti kaynaklarıyla parmak izi (`chrome-extension://…`), `chrome.runtime` erişimi | e2e "Hostile page" | Erişilemiyor |
| Taklit Microsoft giriş sayfası, engel listesi | `fake-login.html` | İşaretlendi / engellendi |
| Kurumsal şifrenin başka sitede kullanımı | e2e "Password reuse" | Temizlendi, gönderilmedi |
| DLP dolgu saldırısı, 5 MB üstü | e2e "GenAI DLP" | Engellendi (B2 sonrası) |

## OWASP ZAP

Tarama Caddy'nin ağ ad alanında çalıştırıldı (`--network container:sbg-caddy-1`). Böylece
`https://localhost` gerçek yığının kendisidir. Sürüm etiketlerinde aynı tarama CI'da çalışır
(`.github/workflows/ci.yml` → `zap`, kurallar `infra/zap/rules.tsv`).

**Konsol, pasif (baseline):** 66 kontrol geçti, **0 FAIL**, 5 uyarı:

- Cache-Control ve COEP: B5 ve B6 ile düzeltildi.
- `Sec-Fetch-Dest`: Bu bir istek başlığıdır ve tarayıcılar gönderir. Sunucu bulgusu değil.
- "Modern Web Application" ve "Storable Content": Bilgi amaçlı.

**API, aktif (full scan):** 148 kontrol geçti, **0 FAIL**. Enjeksiyon (SQL, OS komutu, kod),
XSS, yol geçişi ve hata ifşası denendi; hiçbiri tutmadı. 2 uyarı:

- CORP eksik: B5 ile düzeltildi.
- "Proxy Disclosure": B9. Başlıklar ortak bir Caddy parçasına (`security_headers`) taşındı ve
  `defer` ile hata yanıtlarına da uygulanıyor. `Server` ve `Via` siliniyor. TRACE/TRACK/CONNECT
  uçta 405 alıyor. Eksik dosyanın 404'ü önbelleğe alınmıyor.

Düzeltmelerden sonra tüm yollarda (`/`, `/api/*`, `/assets/*`; GET, OPTIONS, TRACE) başlıklar elle
doğrulandı. Konsol yeni COOP/COEP başlıklarıyla hatasız yükleniyor.

## `SECURITY.md` kontrol listesi durumu

### §1 Tedarik zinciri

| Madde | Durum |
| --- | --- |
| Yayıncı hesabı şirket adına, 2 donanım anahtarı | **Sizde.** Hesap açılırken yapılmalı |
| CWS "verified uploads", imza anahtarı çevrimdışı | **Sizde.** CWS geliştirici panosu → Hesap |
| Paket sadece CI'da, etiketli commit'ten, tekrarlanabilir build | Var. `package` işi yalnız `v*` etiketinde; iki temiz build özeti karşılaştırılıyor |
| Yayın iki kişi onayı; önce iç kiracı, 48 saat sonra müşteriler | Kısmen. `package` işi `release` ortamına bağlı: GitHub'da bu ortama **zorunlu onaylayıcı ekleyin**. İç kiracı → 48 saat süreci operasyon adımıdır |
| Kurumsal müşteri için sürüm sabitleme | Açık. Kendi güncelleme sunucusu Faz 2 |
| Bağımlılıklar kilitli, `postinstall` incelenir | Var. `--frozen-lockfile`, `.npmrc` `ignore-scripts=true`, Dependabot |

### §2 Eklentiye özgü kurallar

Tümü var ve testli:

- `externally_connectable` yok ve `web_accessible_resources` boş: manifest kapısı ile e2e.
- `sender.id` + Zod kontrolü.
- `postMessage` dinlenmiyor.
- Kapalı Shadow DOM.
- Eşleşen değer gösterilmiyor.
- Engel sayfası eklenti sayfası.
- `fetch` tek modülde.
- Şifre yalnız bellekte ve PBKDF2 ile işleniyor.

### §3 Tehdit modeli

Tüm kontroller kodda var:

- Sahte `__sbg_cf` için hız sınırı dakikada 3.
- Kayıtta IP başı hız sınırı.
- 72 saat kalp atışı gelmeyen cihaz konsolda kırmızı.
- `audit_log` hash zinciri.
- RLS ve çapraz kiracı testleri.
- RBAC ve TOTP.

Tampering ve DoS satırları B1 ve B2 ile güncellendi.

### §4 API ve konsol

- Zod `.strict()`, gövde sınırı 256 KB.
- Parametreli SQL.
- Genel hata ve `requestId`.
- HSTS, CSP, `nosniff`, `no-referrer`, `frame-ancestors 'none'`, şimdi COOP/CORP/COEP da.
- Loglarda gövde, başlık, çerez, sorgu dizesi ve e-posta yok.

### §5 KVKK

- 90 gün silme: `maintenance` servisi.
- İlk çalıştırmada bilgilendirme: karşılama sayfası.
- Veri işleme sözleşmesi şablonu satış paketinde olacak (**sizde**).

### §6 CI kapıları

gitleaks, ESLint, `tsc`, Semgrep, CodeQL, OSV-Scanner, SBOM, Trivy, manifest izin kapısı,
e2e ve **yeni:** sürümde ZAP ile tekrarlanabilir build kontrolü. Hepsi tanımlı. İlk GitHub
çalıştırması depo açılınca doğrulanacak (S1-02).

Bağımsız pentest ilk gelirden sonra yapılacak.

**İlk pentest (02.12.2026, yerel, gri + kara kutu, API yüzeyi):** kritik/yüksek/orta bulgu yok.
Kimlik doğrulama, şema, tekrar koruması, hız/boyut sınırı ve kiracı izolasyonu doğrulandı. Tek
bulgu **BG-001 (düşük):** sırrını bilen bir cihaz eklentiyi atlayıp `overrideReason`, `aiTool`,
`errorCode` alanlarına serbest metin yazabiliyordu. Giderildi: sunucu gerekçeyi `redactReason` ile
yeniden maskeler, katalog dışı `aiTool` düşürülür, `aiTool`/`errorCode` yalnızca kod karakteri kabul
eder. Sıradaki tur: konsol oturumu, RBAC ve MSSP kiracı geçişi (IdP girişi kapsamda).

**Konsol yetkilendirme turu (02.12.2026, yerel, gri kutu, sahte IdP):** 44 vaka (K1–K8), bulgu
yok. Oturum, MFA, rol matrisi (100 istek), kurum izolasyonu, MSSP geçişi, CSRF, iş mantığı ve
SIEM SSRF beklendiği gibi. Ayrıntı ve tekrar komutu: `PENTEST-KONSOL-PLANI.md` §5. Kod incelemesi
turlarında (API ve eklenti) bulunanlar 0.8.1'de kapatıldı (CHANGELOG).

**Tam kapsam turu (03.12.2026, yerel Docker yığını, gri + beyaz kutu + aktif tarama):** bütün
yüzeyler (cihaz API'si, konsol, OIDC, MFA, SIEM, yönetim, MSSP, eklenti, altyapı), bulgu yok.
BG-001 düzeltmesi canlı doğrulandı (gerekçe veritabanında maskeli). Aktif tarama: 50 istek, 0
gözlem. Kapsam sınırı: yığında yalnızca
Google girişi tanımlı olduğundan kimlikli konsol oturumu canlı kurulamadı; konsol katmanı kod
incelemesiyle değerlendirildi. Canlı kimlikli konsol testi için `PENTEST-KONSOL-PLANI.md` §1'deki
sahte IdP ortamı kullanılır (02.12.2026'da 44 vaka otomatik koşuldu).

**Uçtan uca kod incelemesi (09–10.12.2026):** tespit ve yanlış alarm, eklenti doğruluğu, API ve
konsol ayrı ayrı okundu. Bulunanlar 0.8.4 ve 0.8.5'te kapatıldı (CHANGELOG, `TESPIT-OLCUMU.md`,
ADR-0025, ADR-0026). Kapatılmamış bulgular bu depoda tutulmaz.

### §7 Zafiyet bildirimi

`/.well-known/security.txt`: `Contact` ve `Preferred-Languages` vardı. Şimdi `Expires` da var
(`SECURITY_TXT_EXPIRES`, yılda bir yenilenir).

## Yayından önce sizin yapmanız gerekenler

1. Chrome Web Store ve Edge Partner Center yayıncı hesapları şirket adına; girişte iki donanım
   güvenlik anahtarı.
2. Chrome Web Store'da "verified uploads" açılması; imza anahtarının çevrimdışı saklanması.
3. GitHub deposunda `release` ortamına zorunlu onaylayıcı (ikinci kişi).
4. Üretim `infra/.env` içinde `SECURITY_CONTACT` gerçek adres, `SECURITY_TXT_EXPIRES` bir yıl
   içinde bir tarih.
5. Veri işleme sözleşmesi şablonu (hukuk).

## CodeQL (CI, private repo)

The repository is private without GitHub Code Security, so CodeQL results are not uploaded to
code scanning. The `codeql` job gates the SARIF itself (`.github/codeql/gate.py`): any error or
warning fails CI unless it is listed with a reason in `.github/codeql/accepted-findings.tsv`
(matched by rule + file). The first run's 7 warnings were reviewed and accepted there: custom
rate limiter not modelled by CodeQL (5), sealed login-state cookie flagged as clear text (1),
and a test-only fake IdP page (1). The SARIF is kept as the `codeql-sarif` run artifact.
