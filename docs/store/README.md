# Mağaza yayını (Chrome Web Store, Edge Add-ons)

Eklenti mağazada **herkese açık** yayınlanır: kişisel kullanıcı tek tıkla kurar ve güncellemeleri
otomatik alır; kurumlar mağaza kimliğiyle zorunlu kurar. Mağaza yayını olana kadar kurumlar GitHub
sürümlerindeki imzalı paketi kullanır (ADR-0016). Mağaza kimliği imzalı paketin kimliğinden
(`nboopkbmmaeimchbhnadgfjmaobiobpl`) **farklı** olur.

| Dosya | Ne için |
| --- | --- |
| `listing.tr.md`, `listing.en.md` | Mağaza adı, kısa açıklama, uzun açıklama, kategori |
| `permissions.md` | Tek amaç, izin gerekçeleri, "Gizlilik uygulamaları" cevapları, Edge test notu |
| `../../PRIVACY.md` | Gizlilik politikası (TR + EN); mağazaya GitHub adresi verilir |
| `screenshots/{tr,en}/*.png` | 1280x800 ekran görüntüleri (5 sahne) |
| `promo-small-440x280.png` | Küçük tanıtım görseli |
| `../../apps/extension/icons/` | 16/32/48/128 simgeler (`icon.svg` kaynaktan) |

Yüklenecek paket: GitHub sürümündeki `scanfend-browser-guard-vX.Y.Z.zip` (CI'da yeniden
üretilebilir derleme; `key` ve `update_url` içermez, mağazalar bu alanları kabul etmez).

## Gönderim adımları

Hesap açma, ödeme ve gönderme sizin işinizdir; aşağıdaki metinleri kopyalayıp yapıştırmanız yeter.

### Chrome Web Store

1. <https://chrome.google.com/webstore/devconsole> adresinde geliştirici hesabı açın: tek seferlik
   kayıt ücreti (5 USD), Google hesabında iki adımlı doğrulama zorunlu. Yayıncı adı olarak
   "Scanfend" gibi bir ad yazabilirsiniz; şirket gerekmez (bireysel hesap).
2. **Yeni öğe** → zip dosyasını yükleyin.
3. **Mağaza girişi** sekmesi: `listing.en.md` (varsayılan dil İngilizce) ve **Türkçe** dil ekleyip
   `listing.tr.md`. Kategori, simge (128), ekran görüntüleri (`screenshots/en`, `screenshots/tr`),
   küçük tanıtım görseli.
4. **Gizlilik uygulamaları** sekmesi: `permissions.md` içindeki tek amaç, izin gerekçeleri, uzak
   kod "Hayır", veri kullanımı tablosu ve üç onay kutusu; gizlilik politikası adresi.
5. **Dağıtım** sekmesi: **Herkese açık**, tüm bölgeler.
6. **İncelemeye gönder.** İnceleme genelde birkaç gün sürer; `<all_urls>` ve `management` izinleri
   nedeniyle daha uzun sürebilir.

### Microsoft Edge Add-ons

1. <https://partner.microsoft.com/dashboard/microsoftedge> adresinde Partner Center'a kaydolun
   (ücretsiz, bireysel hesap).
2. **Create new extension** → aynı zip dosyası.
3. **Availability:** Public, tüm pazarlar.
4. **Properties:** kategori Productivity, gizlilik politikası adresi, `permissions.md` içindeki
   "Edge Add-ons" cevapları.
5. **Store listings:** Türkçe ve İngilizce için `listing.*.md` metinleri ve ekran görüntüleri.
6. **Notes for certification:** `permissions.md` içindeki test notu. **Publish.**

### Yayından sonra

- İki mağaza kimliğini (32 harf) not edin ve bir issue/PR ile `docs/DEPLOYMENT.md` §1.1 tablosuna,
  README'nin "Deployment" ("Kurulum") bölümüne ve `docs/releases/` notlarına ekleyin.
- Yeni sürüm: etiketi itin, CI zip'i üretir; aynı zip'i iki mağazaya "yeni paket" olarak yükleyin.

## Yeniden üretme

Simgeler, tanıtım görseli ve ekran görüntüleri gerçek derlenmiş eklentiden üretilir:

```bash
pnpm --filter @sbg/extension build
cd apps/extension
SBG_STORE_SHOTS=1 SBG_LANG=tr npx playwright test store-screenshots   # simgeler + TR
SBG_STORE_SHOTS=1 SBG_LANG=en npx playwright test store-screenshots   # EN
```

Logo değişirse yalnızca `apps/extension/icons/icon.svg` değiştirilir ve komut yeniden çalıştırılır.
