# Mağaza hazırlığı (S4-06)

Chrome Web Store ve Microsoft Edge Add-ons için yükleme paketi.

| Dosya | Ne için |
| --- | --- |
| `listing.tr.md`, `listing.en.md` | Mağaza adı, kısa açıklama, uzun açıklama, kategori |
| `permissions.md` | İzin gerekçeleri ve CWS "Gizlilik uygulamaları" sekmesinin cevapları |
| `privacy-policy.tr.html`, `privacy-policy.en.html` | Gizlilik politikası; herkese açık bir URL'de yayınlanmalı |
| `screenshots/{tr,en}/*.png` | 1280x800 ekran görüntüleri (5 sahne) |
| `promo-small-440x280.png` | Küçük tanıtım görseli |
| `../../apps/extension/icons/` | 16/32/48/128 simgeler (`icon.svg` kaynaktan) |

## Yeniden üretme

Simgeler, tanıtım görseli ve ekran görüntüleri gerçek derlenmiş eklentiden üretilir:

```bash
pnpm --filter @sbg/extension build
cd apps/extension
SBG_STORE_SHOTS=1 SBG_LANG=tr npx playwright test store-screenshots   # simgeler + TR
SBG_STORE_SHOTS=1 SBG_LANG=en npx playwright test store-screenshots   # EN
```

Logo değişirse yalnızca `apps/extension/icons/icon.svg` değiştirilir ve komut yeniden çalıştırılır.

## Yayın öncesi açık kalemler

- [x] Gerçek Scanfend logosu: `icon.svg`, Scanfend Cihaz Durumu ile aynı uygulama simgesi.
- [ ] Gizlilik politikasındaki `[…]` yer tutucuları: şirket unvanı, adres, iletişim e-postası, MERSİS/vergi no.
- [ ] Gizlilik politikasının yayınlanacağı URL (ör. `https://scanfend.com/browser-guard/gizlilik`).
- [x] 90 günlük olay silme işi: compose `maintenance` servisi (günlük `events_maintenance()`).
- [ ] Mağaza dağıtım modu: kurumsal ürün olduğu için **Unlisted (liste dışı)** önerilir; kurulum
      yönetici politikasıyla (`ExtensionInstallForcelist`) yapılır.
- [ ] Yayından sonra mağaza kimliği ile yönetilen politika anahtarı yolu güncellenir
      (`…\3rdparty\extensions\<mağaza-kimliği>\policy`).
