# Elle test rehberi (kurulu eklenti + yerel sunucu)

Bu rehber, eklentinin bütün özelliklerini kendi Chrome/Edge tarayıcınızda tek tek denemeniz
içindir. Otomatik testlerin (`pnpm test`, `pnpm test:e2e`) yerine geçmez; ürünü kullanıcı gözüyle
görmeyi sağlar.

Kullanılan değerler `docs/DETECTORS.md` içindeki **üretilmiş test vektörleridir**; gerçek kişi veya
hesap değildir. Gerçek kişisel veri ya da gerçek parola kullanmayın.

## 0. Hazırlık

1. Yerel sunucu çalışıyor olmalı (`docker compose -f infra/docker-compose.yml up -d`).
   Konsol: `https://localhost`.
2. Eklenti `apps/extension/dist` klasöründen yüklü ve kayıtlı olmalı. Konsolda **Cihazlar**
   sekmesinde cihazınız yeşil görünür.
3. Test sayfalarını başlatın:

   ```bash
   node scripts/manual-test/server.mjs
   ```

   Sonra `http://localhost:8787` adresini açın: bütün bağlantılar ve kopyalanacak metinler orada.
   Her senaryo kendi adresinde çalışır (`clickfix.localhost`, `idp.localhost` …). Chrome
   `*.localhost` adreslerini otomatik olarak bu bilgisayara yönlendirir.
4. Kod değiştiyse `pnpm --filter @sbg/extension run build`, ardından `chrome://extensions`
   sayfasında eklentide **yenile**. Yeni kod yalnızca **yenilenen sekmelerde** çalışır: açık
   sekmelerde F5'e basın.
5. Konsolda politika değiştirdiğinizde eklenti değişikliği **en geç 5 dakikada** alır. Hemen
   denemek için eklentiyi `chrome://extensions` sayfasında yenileyin.

Her adımın sonunda konsolda **Olaylar** sekmesine bakın: olay türü, eylem ve alan adı görünür,
yapıştırdığınız içerik **görünmez** (sunucuya hiç gitmez).

## 1. Yapay zekaya veri sızıntısı (DLP)

Yalnızca katalogdaki yapay zeka sitelerinde çalışır: ChatGPT, Gemini, Copilot, Claude, DeepSeek,
Perplexity, Grok, Mistral. Metni mesaj kutusuna **yapıştırın** (Ctrl+V). Varsayılan politika:

| # | Yapıştırılan | Beklenen | Konsolda olay |
| --- | --- | --- | --- |
| 1.1 | Kart `4969653287101221` | Metin yapıştırılmaz, "engellendi" kartı | `dlp` / `block` |
| 1.2 | TCKN `20433218148` | Uyarı kartı: gerekçe yazıp **Devam** → metin olduğu gibi yapıştırılır; **Vazgeç** → hiçbir şey yapıştırılmaz | `dlp` / `warn_override` (gerekçeyle) veya `warn` |
| 1.3 | IBAN `TR820082101034131647525534` | Metin yapıştırılır ama IBAN `***` olur | `dlp` / `mask` |
| 1.4 | `Vergi No: 2654235111` | Uyarı (VKN yalnızca "vergi no" gibi bir bağlamla sayılır) | `dlp` / `warn` |
| 1.5 | 5 farklı e-posta adresi | Uyarı (toplu e-posta) | `dlp` / `warn` |
| 1.6 | `20433218149 TR820082101034131647525535 4969653287101222` | Hiçbir şey olmaz (kontrol hanesi geçersiz) | yok |
| 1.7 | Kart numarasını **yazıp** Enter'a basın | Mesaj gönderilmez, engel kartı | `dlp` / `block` |
| 1.8 | `kartlar.csv` dosyasını (test sayfasından indirin) siteye ekleyin | Dosya eklenmez | `dlp` / `block` |
| 1.8b | Word'de içinde `4969653287101221` yazan bir belge kaydedip (`.docx`) siteye ekleyin; aynısını Excel (`.xlsx`) ile TC kimlik no `20433218148` için deneyin | Word: engellenir. Excel: uyarı kartı. IBAN içeren bir `.xlsx` engellenir (Office dosyası maskelenemez) | `dlp` / `block`, `warn` |
| 1.8c | Test sayfasındaki IBAN satırının ekran görüntüsünü alıp (Win+Shift+S) sohbet kutusuna yapıştırın; aynı satırı bir Word belgesine yazıp PDF olarak kaydedip ekleyin | İkisi de engellenir (resim ve PDF maskelenemez). İlk resimde 1-2 sn beklenebilir | `dlp` / `block` |
| 1.8d | Kart numarası yazan bir sayfayı yazdırıp tarayıcıdan geçirin veya telefonla fotoğraflayıp `.jpg` olarak ekleyin | Engellenir; bulanık veya eğik fotoğrafta kaçabilir (OCR sınırı) | `dlp` / `block` |
| 1.9 | Aynı metinler katalog dışı bir sitede (ör. `diger-site.localhost`) | Hiçbir şey olmaz | yok |
| 1.10 | Test sayfasındaki SSH özel anahtarı, GitHub token'ı veya AWS anahtarı + parolalı adres | Uyarı kartı, türü "gizli anahtar veya token" | `dlp` / `warn` |
| 1.11 | Test sayfasındaki açık anahtar (`ssh-ed25519 …`) | Hiçbir şey olmaz | yok |
| 1.12 | Ayarlarda "Gizli anahtar ve token" → **Maskele**, kaydet, sekmeyi yenile, 1.10'u tekrarla | Anahtar `***` olarak yapıştırılır | `dlp` / `mask` |

Not: 1.2'de **Devam** derseniz test numarası gerçekten yapay zeka sitesine gönderilir. Bu bir
test vektörüdür, sorun yoktur; yine de mesajı göndermeden silebilirsiniz.

## 2. ClickFix (panoya zararlı komut)

| # | Adım | Beklenen | Olay |
| --- | --- | --- | --- |
| 2.1 | `clickfix.localhost` → **Ben robot değilim** | "Şüpheli komut engellendi" kartı; panoda PowerShell komutu **yok** (Not Defteri'ne yapıştırıp bakın) | `clickfix` / `block` |
| 2.2 | Aynı sayfa → **Kodu kopyala** | Normal kopyalama çalışır, kart çıkmaz | yok |
| 2.3 | `realms.localhost` → iframe / srcdoc / blob / açılır pencere düğmeleri | Hepsinde komut panoya yazılmaz; görünen sayfada "Şüpheli komut engellendi" kartı çıkar. İstisna: **iframe: execCommand** kart göstermez, çünkü gizli çerçevedeki metin kutusu odak alamadığı için Chrome zaten hiçbir şey kopyalamaz | `clickfix` / `block` (execCommand hariç) |
| 2.4 | Konsolda **Politika → ClickFix: Uyar** yapın, kaydedin, eklentiyi yenileyin, 2.1'i tekrarlayın | "Şüpheli komut" kartında **Yine de kopyala** ve **Vazgeç** var. Vazgeç: panoya bir şey yazılmaz. Yine de kopyala (gerekçe yazarak): komut panoya yazılır | Vazgeç: `clickfix` / `warn`; Yine de kopyala: `clickfix` / `warn_override` + gerekçe |
| 2.5 | ClickFix'i yeniden **Engelle** yapın | 2.1 gibi: kart yalnızca bilgi verir, kopyalama yok | `clickfix` / `block` |

## 3. Kimlik avı

| # | Adım | Beklenen | Olay |
| --- | --- | --- | --- |
| 3.1 | `micros0ft-login.localhost` | Microsoft taklidi giriş sayfası için uyarı kartı | `phishing_warn` |
| 3.1d | `m1crosoft-sso.localhost` (gerçek Microsoft sayfasının başlangıç verisi) | Sayfa yerine "Araya giren sahte giriş sayfası" engel sayfası gelir (ADR-0020). Konsolda **Politika → AiTM: Uyar** yapılırsa engel yerine uyarı kartı | `phishing_block` (Uyar'da `phishing_warn`) |
| 3.1a | `edevlet-dogrulama.localhost` | "Bu sayfa e-Devlet sayfasına benziyor…" kartı (ADR-0010) | `phishing_warn` |
| 3.1b | `yurtici-teslimat.localhost` | "…Yurtiçi Kargo sayfasına benziyor…" kartı | `phishing_warn` |
| 3.1c | `haber.localhost` (banka haberi + site girişi) | Kart **çıkmaz** | — |
| 3.2 | `engelli.localhost` | Sayfa açılmaz; yerine eklentinin "Bu site engellendi" sayfası gelir | `phishing_block` |

3.2 için alan adı kiracının engel listesinde olmalı. Konsolda henüz engel listesi ekranı yok;
yerel denemede şu komutla eklenir (yerel deneme veritabanında bir kez yapılmıştır):

```bash
docker exec sbg-postgres-1 psql -U sbg_owner -d sbg -c "insert into blocklist_domains (tenant_id, domain) select id, 'engelli.localhost' from tenants on conflict do nothing"
```

Eklenti listeyi en geç 5 dakikada alır.

## 4. Kurumsal parolanın başka sitede kullanılması

1. Konsol → **Politika** → Şifre koruması → "Kurumsal oturum açma alan adları" listesine
   `idp.localhost` ekleyin ve kaydedin (iki adımlı doğrulama kodu istenir). Eklentiyi yenileyin.
2. `idp.localhost` → test parolası `Deneme-Parola-2026` ile **Giriş yap**. Eklenti parolanın
   tuzlanmış özetini **yalnızca cihazda** saklar.
3. `diger-site.localhost` → aynı parolayı yazın.
   **Beklenen:** parola alanı temizlenir, uyarı kartı çıkar, form gönderilmez ("Form gönderildi"
   yazısı görünmez). Olay: `password_reuse` / `block`.
4. Farklı bir parola yazın: form normal gönderilir.

Gerçek Google/Microsoft parolanızla da çalışır (`accounts.google.com` ve
`login.microsoftonline.com` varsayılan listede), ama test için gerekmez.

## 5. Yalnızca izle modu (deneme dönemi)

1. Konsol → **Politika** → Mod: **Yalnızca izle** → kaydet, eklentiyi yenileyin.
2. 1.1'i tekrarlayın: metin **yapıştırılır**, kart çıkmaz; konsolda `dlp` / `monitor`.
3. 4.3'ü tekrarlayın: form gönderilir; konsolda `password_reuse` / `monitor`.
4. 2.1 ve 3.2 yine **engellenir** (ClickFix ve engel listesi izleme modunda da korur).
5. Bitince modu **Uygula**'ya geri alın.

## 6. Politika değişikliği

1. DLP eylemlerinden kartı **Uyar** yapın, kaydedin, eklentiyi yenileyin: 1.1 artık uyarı verir.
2. 5 MB üstü metin ayarını **Uyar** yapın ve çok büyük bir metin yapıştırın: uyarı verir (Engelle
   iken engellenir).
3. Değişiklikleri varsayılana döndürün.

## 7. Konsol

| # | Adım | Beklenen |
| --- | --- | --- |
| 7.1 | Gmail ile giriş | Konsol açılır; davet edilmemiş bir hesap giremez |
| 7.2 | **Güvenlik** → iki adımlı doğrulama | QR kod, 6 haneli kod, 10 kurtarma kodu |
| 7.3 | **Olaylar** → türe göre süz | Yukarıdaki olaylar; içerik yok, yalnızca tür/eylem/alan adı/sayılar |
| 7.4 | **Cihazlar** | Cihazınız, son görülme, tarayıcı/eklenti sürümü |
| 7.5 | **Eklentiler** | Cihazlardaki tarayıcı eklentileri, en riskli üstte; risk puanı (Yüksek ≥ 70, Orta ≥ 40), cihaz sayısı, izinler. Envanter günde bir kez gelir; ilk gün boş olabilir |
| 7.6 | **Denetim kaydı** | Giriş, politika değişikliği, rapor indirme vb. kim/ne zaman; üstte "Hash zinciri doğrulandı" |
| 7.7 | **Rapor** → TR ve EN PDF | Yapay zeka kullanımı, DLP özetleri, riskli eklentiler (yalnızca sayılar) |
| 7.7a | **Rapor** → **KVKK Uyum Kanıt Paketi** → PDF indir (sahip/yönetici) | 4 bölüm: teknik tedbirler, politika geçmişi (değiştiren e-postası, "Hash zinciri doğrulandı"), olay özetleri, kapsama; görüntüleyici rolünde kart görünmez |
| 7.8 | Dil düğmesi (English / Türkçe) | Bütün ekranlar dil değiştirir |

## 8. IBAN değişikliği dolandırıcılığı (web posta)

Kendi Gmail (veya Outlook/Yandex/Yahoo) hesabınıza kendinizden bir e-posta gönderin; gövdede
`docs/DETECTORS.md` test IBAN'ı (`TR82 0082 1010 3413 1647 5255 34`) olsun.

| # | Adım | Beklenen |
| --- | --- | --- |
| 8.1 | Gövde: "Banka hesabımız değişmiştir, ödemeleri yeni IBAN'a yapınız: TR82…" → iletiyi açın | ~2 sn içinde "Olası IBAN dolandırıcılığı" kartı; konsolda `bec_warn` / Sayfa / alan adı `google.com` |
| 8.2 | Kartı kapatın, IBAN'ı seçip kopyalayın | İkinci kart (kopyalama hatırlatması); konsolda `bec_warn` / Kopyalama |
| 8.3 | Gövde yalnızca "Fatura ektedir. IBAN: TR82…" (değişiklik dili yok), tanıdık gönderen | Kart çıkmaz |
| 8.4 | Konsol → Politika → "IBAN dolandırıcılığı uyarısı" kapalı → kaydet, eklentiyi yenileyin, 8.1 | Kart çıkmaz. Bitince açın |

Benzer alan adı senaryosu (`tedarikcii.com.tr`) gerçek posta gerektirdiği için e2e testiyle
doğrulanır (`apps/extension/test/e2e`, "web mail").

## 9. WhatsApp Web ve Telegram Web DLP (ADR-0011)

WhatsApp Web'de kendinize mesaj ("Siz" sohbeti) veya Telegram'da "Kayıtlı Mesajlar" kullanın.

| # | Adım | Beklenen |
| --- | --- | --- |
| 9.1 | Mesaj kutusuna `kart 4969653287101221` yapıştırın | Engellenir, kart çıkar; konsolda `dlp` / alan adı `web.whatsapp.com`, AI aracı boş |
| 9.2 | Aynı metni arama kutusuna yapıştırın | Kart çıkmaz |
| 9.3 | Konsol → Politika → "Mesajlaşma uygulamalarında da uygula" kapalı → kaydet, eklentiyi yenileyin, 9.1 | Kart çıkmaz; ChatGPT'de hâlâ engellenir. Bitince açın |

## 10. Kimlik avı ve ClickFix tatbikatı (ADR-0013)

Gerçek kampanyada tatbikat, süre içinde rastgele bir anda çıkar. Elle denemek için eklentiyi
`node apps/extension/build.mjs --drill-now` ile derleyip yeniden yükleyin: tatbikat kampanya
başlar başlamaz çıkar. Bitince normal derlemeye (`node apps/extension/build.mjs`) dönün.

| # | Adım | Beklenen |
| --- | --- | --- |
| 10.1 | Konsol → Politika → Tatbikat: yalnızca "Sahte oturum açma penceresi", 1 gün → **Kampanya başlat** → Kaydet | "Etkin kampanya" yazar; Denetim'de `policy.update` (Kimlik avı tatbikatı) |
| 10.2 | Eklentinin politikayı alması için en fazla 5 dk bekleyin (veya eklentiyi yenileyin), `http://haber.localhost:8787/` açın | Yaklaşık 4 sn sonra "Oturumunuzun süresi doldu" penceresi |
| 10.3 | E-posta alanına tıklayın | Pencere kapanır, "Bu bir güvenlik tatbikatıydı" açıklaması çıkar; alana hiçbir şey yazılamaz |
| 10.4 | Sayfayı yenileyin | Tatbikat tekrar çıkmaz (kampanya başına bir kez) |
| 10.5 | Konsol → Tatbikat | Sahte oturum açma: Gösterildi 1, Tuzağa düştü 1 (%100); Olaylar sekmesinde tatbikat olayı yok |
| 10.6 | Politika → **Kampanyayı durdur**, yalnızca "ClickFix sahte CAPTCHA" ile yeni kampanya → Kaydet; politikayı alınca 10.2 | "Robot olmadığınızı doğrulayın"; kutuyu işaretleyin → Win+R talimatı; × ile kapatın → "Doğru davrandınız" açıklaması; panoda değişiklik yok |
| 10.7 | ChatGPT, WhatsApp Web, Gmail, `turkiye.gov.tr` | Tatbikat hiç çıkmaz |

## 11. Brave, Opera ve Firefox (ADR-0022)

| # | Adım | Beklenen |
| --- | --- | --- |
| 11.1 | Brave veya Opera: `dist` klasörünü paketlenmemiş yükleyin, 1.1 ve 3.1'i tekrarlayın | Chrome ile aynı kartlar |
| 11.2 | Firefox: `node build.mjs --browser=firefox`, `about:debugging` → **Bu Firefox** → **Geçici eklenti yükle** → `dist-firefox/manifest.json` | Eklenti yüklenir, hata yok |
| 11.3 | Firefox'ta 1.1 (yapıştırma) ve 3.1 (taklit sayfa) | Chrome ile aynı kartlar |
| 11.4 | Firefox'ta ChatGPT'ye `scanfend-test-ekran.png` yükleyin | Resim OCR ile okunur (ilk resimde 1-2 sn); politika eylemi uygulanır |

## Bittiğinde

- Test sunucusunu durdurun (Ctrl+C).
- `idp.localhost` alan adını politikadan çıkarabilirsiniz.
- Engel listesi kaydını silmek için:

  ```bash
  docker exec sbg-postgres-1 psql -U sbg_owner -d sbg -c "delete from blocklist_domains where domain = 'engelli.localhost'"
  ```
