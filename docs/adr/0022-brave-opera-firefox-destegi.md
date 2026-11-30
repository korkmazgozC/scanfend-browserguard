# ADR-0022: Brave, Opera ve Firefox desteği

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-30: Firefox için paket + AMO imza adımı; AMO
  hesabını kullanıcı açar)
- Tarih: 2026-11-30

## Bağlam

Eklenti Chrome ve Edge için yazıldı. Kurumlarda Brave ve Firefox da kullanılıyor; Opera daha çok
bireysel kullanıcılarda. Brave ve Opera Chromium tabanlıdır ve aynı paketi çalıştırır. Firefox
Manifest V3'ü destekler ama birkaç noktada ayrılır:

- Arka plan bir servis çalışanı değil, **olay sayfasıdır** (`background.scripts`).
- `chrome.offscreen` yoktur (OCR, ADR-0019). Buna karşılık olay sayfasının bir `document`'i vardır.
- `chrome.identity.getProfileUserInfo` yoktur; tarayıcı profilinin e-postası okunamaz.
- Yönetilen yapılandırma `managed_schema` ile değil, `policies.json` içindeki `3rdparty`
  bölümüyle gelir.
- Mozilla, mağaza dışı dağıtılan eklentileri de imzalar (AMO "unlisted" kanalı); imzasız eklenti
  kalıcı olarak kurulamaz.

## Karar

1. **Tek kaynak, iki manifest.** `apps/extension/manifest.json` Chromium içindir. Firefox
   manifesti derlemede ondan üretilir (`apps/extension/tools/firefox.mjs`,
   `node build.mjs --browser=firefox` → `dist-firefox/`):
   - arka plan `background.scripts` (modül);
   - `offscreen`, `identity` ve `identity.email` izinleri, `minimum_chrome_version`,
     `storage.managed_schema` ve içerik betiklerindeki `match_origin_as_fallback` çıkarılır;
   - `browser_specific_settings.gecko`: kimlik `browser-guard@scanfend`, en düşük sürüm 140 (ESR),
     `data_collection_permissions.required = ["browsingActivity", "websiteActivity"]` (kurumsal
     modda olay özetleri kurumun kendi sunucusuna gider; kişisel modda hiçbir şey gönderilmez).
   - Firefox manifesti Chromium'dakinden **fazla izin içeremez**; test bunu denetler. İzin kapısı
     (CLAUDE.md kural 6) Chromium manifestinde kalır.
2. **OCR Firefox'ta:** `chrome.offscreen` yoksa OCR sayfası (`pages/offscreen.html`) olay
   sayfasının belgesinde gizli bir çerçevede açılır; mesajlaşma ve doğrulama aynıdır (sekmesi
   olmayan eklenti göndericisi). 2 dakika boşta kalınca çerçeve kaldırılır.
   - Mozilla'nın denetleyicisi 5 MB'tan büyük dosyayı ayrıştırmaz ve hata sayar. Bu yüzden OCR
     motoru üç betiğe bölündü: `ocr-wasm.js` (WebAssembly, ~3,7 MB), `ocr-model.js` (Türkçe model,
     ~2,7 MB) ve `offscreen.js` (kod). İlk ikisi baytlarını sayfanın genel nesnesine bırakır;
     `fetch` kuralı (CLAUDE.md kural 2) değişmez. Tüm tarayıcılarda aynı yapı kullanılır.
   - `chrome.declarativeNetRequest` sabit listeleri (`RuleActionType`, `ResourceType`) Firefox'ta
     yoktur; kurallar aynı değerleri düz metin olarak kullanır.
3. **Dağıtım:**
   - Brave: Chromium politikaları (`BraveSoftware\Brave`), imzalı CRX ve aynı kimlik.
     `deploy/windows/scanfend-policy.ps1 -Browser Brave`.
   - Opera: kurumsal politika desteklemediği için yalnızca kişisel kullanım (paketlenmemiş yükleme).
   - Firefox: `deploy/firefox/policies.json` (`ExtensionSettings` ile zorunlu kurulum,
     `3rdparty.Extensions` ile yapılandırma).
4. **CI:** her derlemede Firefox paketi üretilir ve Mozilla'nın `web-ext lint` aracıyla
   denetlenir (sürümü sabit). Sürüm etiketinde Firefox `.zip`'i her zaman yayınlanır;
   `AMO_JWT_ISSUER` / `AMO_JWT_SECRET` sırları tanımlıysa `web-ext sign --channel unlisted` ile
   imzalı `.xpi` ve `updates-firefox.json` (gecko `update_url`) de eklenir. Sırlar yoksa adım bir
   uyarıyla atlanır, sürüm yine çıkar.
5. **Değişmeyenler:** olay şeması, ağ çağrıları (yalnızca `transport.ts`), içerik betikleri ve
   politika aynıdır. Kayıt sırasında `browser` alanı Brave, Opera ve Firefox için `other` gelir
   (sözleşme değişmez; eski sunucular yeni değeri reddederdi).

## Sonuçlar

- Firefox için uçtan uca tarayıcı testi yoktur (Playwright, Firefox'ta MV3 eklentisi
  yükleyemiyor). Firefox'a özgü yollar birim testleriyle (manifest dönüşümü, OCR çerçevesi) ve
  `web-ext lint` ile denetlenir; elle deneme `docs/MANUAL-TEST.md`'de.
- İmzalı `.xpi` için bakımcının ücretsiz bir AMO hesabı açıp API anahtarlarını GitHub sırlarına
  eklemesi gerekir. Bu yapılana kadar Firefox'ta kalıcı kurulum yoktur; `.zip` yalnızca
  `about:debugging` ile geçici yüklenebilir.
- Brave ve Opera, Chrome paketinin aynısıdır; ayrı test yolu açılmadı. Opera'da kurumsal mod yok.
