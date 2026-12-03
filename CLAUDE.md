# Scanfend Browser Guard — Claude Code çalışma kuralları

Bu dosya her oturumda okunur. Buradaki kurallar pazarlık konusu değildir.
Ayrıntılar `docs/` altındadır; bir işe başlamadan önce ilgili dokümanı oku.

## Ürün tek cümlede

Chrome ve Edge için kurumsal Manifest V3 eklentisi: yapay zeka araçlarına Türk kişisel
verisi (TCKN, VKN, TR IBAN, kart) sızmasını, kimlik avını ve ClickFix saldırılarını
**tarayıcıda, cihazda** durdurur. Sunucu sadece politika dağıtır ve olay özeti toplar.

## Dokümanlar

| Dosya | Ne zaman oku |
| --- | --- |
| `docs/PRD.md` | Bir özelliğin ne yapması gerektiğinden emin değilsen |
| `docs/ARCHITECTURE.md` | Yeni dosya, modül, API ucu veya tablo eklemeden önce |
| `docs/SECURITY.md` | Her PR'dan önce; izin, ağ çağrısı, DOM veya kimlik koduna dokunuyorsan mutlaka |
| `docs/DETECTORS.md` | `packages/detectors-tr` üzerinde çalışırken |
| `docs/SECURITY-REVIEW-S4-07.md` | Yayın öncesi güvenlik turu: bulgular, saldırgan sayfa seti, açık kalan hesap/süreç maddeleri |
| `docs/MANUAL-TEST.md` | Kurulu eklentiyi elle denerken: yerel test sayfaları (`scripts/manual-test`), senaryolar, beklenen sonuçlar |
| `docs/PENTEST-KONSOL-PLANI.md` | Konsol yetkilendirme pentest turu: sahte IdP ortamı, A/B/C test kurumları, K1–K8 vakaları |
| `docs/SAHA-TESTI.md` | Yayın öncesi elle yapılan saha testleri: gerçek sunucu, yönetilen cihaz, imza anahtarı yedeği |
| `docs/TESPIT-OLCUMU.md` | Kimlik avı tespitini değiştirirken: sayfa seti, oranlar, bilinen kaçırmalar |
| `docs/DEPLOYMENT.md` | Kurulum yolları (GPO, Intune, Google Admin, macOS) veya yönetilen yapılandırma değişirse |
| `docs/ROADMAP.md` | Sıradaki işi seçerken; görevler ve kabul kriterleri burada |
| `docs/adr/` | Mimari bir kararı değiştirmek istiyorsan (yeni ADR yaz, eskisini silme) |

## Mutlak kurallar (ihlal = PR reddedilir)

1. **İçerik cihazdan çıkmaz.** Yapıştırılan metin, form içeriği, şifre, şifre özeti, tam URL
   ve tarama geçmişi hiçbir koşulda ağa veya loga gitmez. Sunucuya giden olay sadece
   `docs/ARCHITECTURE.md` içindeki `Event` şemasındaki alanları taşır.
2. **Ağ çağrısı tek modülden.** Eklentide `fetch` sadece `apps/extension/src/background/transport.ts`
   içinde kullanılır. Başka yerde `fetch`, `XMLHttpRequest`, `WebSocket`, `sendBeacon` lint hatasıdır.
3. **Uzak kod yok.** `eval`, `new Function`, `setTimeout(string)`, uzak `<script>` yasak.
4. **DOM'a HTML yazma yok.** `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`,
   `dangerouslySetInnerHTML` yasak. Uyarı arayüzü kapalı Shadow DOM içinde `textContent` ile.
5. **Sayfa düşmandır.** İçerik betikleri sayfadan komut almaz; `window.postMessage` dinlenmez.
   `chrome.runtime.onMessage` her mesajda `sender.id === chrome.runtime.id` kontrol eder ve
   mesajı Zod ile parse eder.
6. **Yeni izin = durdur.** `manifest.json` içindeki `permissions` / `host_permissions` değişirse
   CI durur. İzin eklemen gerekiyorsa önce kullanıcıya sor ve bir ADR yaz.
7. **Kiracı kimliği sadece token'dan.** API'de `tenant_id` istek gövdesinden veya sorgu
   parametresinden asla okunmaz. Her sorgu RLS oturum değişkeniyle çalışır.
8. **Her sınır Zod ile parse edilir:** HTTP gövdesi, eklenti mesajları, `chrome.storage`
   okumaları, yönetilen politika (`storage.managed`).
9. **`any` yasak**, `// @ts-ignore` yasak. `// @ts-expect-error` sadece açıklama ile.
10. **Fail-open:** Eklentideki hata sayfayı bozmaz; hatayı yakalar, `error` olayı üretir.
11. **Sır yok:** Kodda, testte, fixture'da, commit'te gerçek anahtar, token, TCKN, IBAN yok.
    Test verisi sadece `docs/DETECTORS.md` içindeki üretilmiş vektörler.

## Teknoloji

- pnpm monorepo, Node.js 22 LTS, TypeScript `strict` + `noUncheckedIndexedAccess`
- Eklenti: Manifest V3, esbuild, Preact (sadece uyarı arayüzü)
- API: Fastify + Zod, PostgreSQL 16 (RLS), `pg` sürücüsü, ORM yok (parametreli SQL)
- Konsol: React + Vite
- Test: Vitest, fast-check, Testcontainers, Playwright (eklenti yüklü Chromium)
- Altyapı: Docker Compose + Caddy, tek sunucu

## Komutlar

```bash
pnpm install
pnpm build                 # tüm paketler
pnpm test                  # birim + entegrasyon
pnpm test:e2e              # Playwright, eklenti yüklü
pnpm lint                  # ESLint + güvenlik kuralları
pnpm typecheck
pnpm dev:ext               # eklentiyi izleme modunda derle (apps/extension/dist)
docker compose -f infra/docker-compose.yml up -d   # API + PostgreSQL + Caddy
```

Bir işi bitirmeden önce `pnpm lint && pnpm typecheck && pnpm test` yeşil olmalı.

## Çalışma şekli

- İşleri `docs/ROADMAP.md` sırasıyla yap. Bir görevi bitirince kabul kriterlerini tek tek
  kontrol et ve görevi `[x]` olarak işaretle.
- Önce test yaz (özellikle dedektörler, politika motoru, yetki kontrolleri), sonra kodu.
- Küçük commit'ler, Conventional Commits (`feat(extension): ...`, `fix(api): ...`).
- Emin olmadığın bir ürün kararında tahmin etme, kullanıcıya sor.
- Kod ve kod yorumları İngilizce; kullanıcıya görünen metinler `locales/tr.json` ve
  `locales/en.json` içinde.

## Bitti tanımı

- [ ] Kabul kriterleri sağlandı
- [ ] Testler yazıldı ve geçiyor; dedektörlerde %100 dal kapsamı
- [ ] `pnpm lint && pnpm typecheck` temiz
- [ ] Yeni API ucu varsa yetki testi ve çapraz kiracı testi var
- [ ] Yeni izin, yeni ağ çağrısı veya yeni olay alanı yok; varsa ADR + kullanıcı onayı
- [ ] Kullanıcı metinleri TR/EN
