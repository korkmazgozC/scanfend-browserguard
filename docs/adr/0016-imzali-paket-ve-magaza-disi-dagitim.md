# ADR-0016: İmzalı paket ve mağaza dışı kurumsal dağıtım

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-29)
- Tarih: 2026-11-29

## Bağlam

Kurumsal zorunlu kurulum (`ExtensionInstallForcelist`) bir eklenti kimliği ve bir güncelleme adresi
ister. Eklenti henüz Chrome Web Store ve Edge Add-ons'ta değil; zip ile "paketlenmemiş" yükleme
her makinede farklı kimlik verir ve kendini güncellemez. Kurumlar mağaza yayınını beklemeden
eklentiyi dağıtabilmeli; mağaza yayını da ayrıca yapılacak (kullanıcı kararı).

## Karar

1. **Sabit kimlik.** Bir RSA-2048 imza anahtarı üretildi. Açık yarısı `apps/extension/signing.json`
   içinde; eklenti kimliği `nboopkbmmaeimchbhnadgfjmaobiobpl`. Özel anahtar depoda **yoktur**:
   GitHub'da `CRX_PRIVATE_KEY` sırrı olarak durur, yedeği bakımcıdadır.
2. **İki paket.** `node build.mjs` (mağaza / paketlenmemiş) manifest'e `key` ve `update_url`
   koymaz; mağazalar bu alanları kabul etmez. `node build.mjs --channel=crx` ikisini de ekler.
3. **CRX3.** `apps/extension/tools/crx.mjs` paketi CRX3 biçiminde imzalar (RSA PKCS#1 v1.5,
   SHA-256). Çıktı, aynı zip ve anahtarla Chrome'un `--pack-extension` çıktısıyla bayt bayt aynıdır
   (2026-11-29'da denendi). Birim testi başlığı ayrıştırır ve imzayı Chrome gibi doğrular.
4. **Güncelleme.** Sürüm etiketinde CI `.crx` ve `updates.xml` üretip GitHub Release'e yükler.
   Manifest'teki `update_url` ve dağıtım şablonları
   `https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml`
   adresini kullanır; bu adres her zaman en son **tam** sürüme gider. Bu yüzden yalnızca `-` ekli
   etiketler (`v1.2.0-rc.1`) ön sürüm olarak yayınlanır.
5. **Şablonlar.** Windows betiği varsayılan olarak imzalı paketi kurar (`-Source SelfHosted`),
   `-Source Store` ile mağaza kimliklerini kullanır. macOS profili ve DEPLOYMENT.md aynı kimlik ve
   adresle hazırdır.

## Sonuçlar

- Chrome ve Edge mağaza dışı paketi yalnızca yönetilen cihazlarda (etki alanı, Entra ID, MDM,
  Chrome Enterprise Core) zorunlu kurar. Yönetilmeyen kişisel bilgisayar için mağaza veya
  paketlenmemiş yükleme gerekir.
- Mağaza yayınlarının kimliği farklı olacaktır; iki kaynak aynı cihazda birlikte kullanılmaz.
- İmza anahtarı kaybolursa kimlik değişir ve tüm kurumların politikası güncellenmelidir. Anahtar
  sızarsa saldırgan aynı kimlikle paket imzalayabilir ama GitHub sürümüne yükleyemez; yine de
  anahtar döndürülür ve kurumlara duyurulur (SECURITY.md).
- Kurumlar güncellemeyi GitHub'dan alır. Kendi yansısını isteyen kurum `.crx` ve `updates.xml`
  dosyalarını kendi sunucusuna koyup `ExtensionSettings` içinde `override_update_url` kullanabilir
  (şablonlarda yok, gerekirse eklenir).
