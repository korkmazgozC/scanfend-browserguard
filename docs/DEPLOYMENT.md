# Dağıtım kılavuzu (S4-05)

Bu kılavuz Scanfend Browser Guard eklentisini kurum bilgisayarlarına **zorunlu kurmayı** ve
kurumunuzun Scanfend sunucusuna **otomatik kaydetmeyi** anlatır. Üç yol vardır. Ortamınıza uyanı
seçin, aynı cihaza birden fazlasını uygulamayın.

| Ortam | Bölüm | Chrome | Edge |
| --- | --- | --- | --- |
| Active Directory etki alanı | [GPO](#2-windows-grup-ilkesi-gpo) | ✓ | ✓ |
| Microsoft Intune (Windows) | [Intune](#3-microsoft-intune) | ✓ | ✓ |
| Google Yönetici Konsolu (Chrome Enterprise Core, ChromeOS) | [Google Admin](#4-google-yönetici-konsolu) | ✓ | — |
| macOS (Jamf, Intune, Kandji…) | [macOS](#5-macos) | ✓ | ✓ |

Brave, Chrome ile aynı politikaları okur (§5a); Firefox kendi `policies.json` dosyasıyla kurulur
(§5b). Opera kurumsal politika desteklemez: yalnızca kişisel kullanım (§5c).

Hazır şablonlar `deploy/` klasöründedir:

- `deploy/windows/scanfend-policy.ps1`: Chrome ve Edge için zorunlu kurulum ve yapılandırma
  (Intune betiği, GPO başlangıç betiği veya elle).
- `deploy/google-admin/policy-for-extensions.json`: Google Yönetici Konsolu'na yapıştırılacak JSON.
- `deploy/macos/scanfend-browser-guard.mobileconfig`: macOS yapılandırma profili.
- `deploy/firefox/policies.json`: Firefox için zorunlu kurulum ve yapılandırma (ADR-0022).

## 0. Ne dağıtılıyor?

Her yolda iki şey yapılır:

1. **Zorunlu kurulum:** Eklenti, kimliği ve güncelleme adresiyle `ExtensionInstallForcelist`
   politikasına eklenir. Kullanıcı eklentiyi kaldıramaz veya kapatamaz.
2. **Yönetilen yapılandırma:** Eklentiye özel politika (`3rdparty` / "Policy for extensions"):

| Anahtar | Zorunlu | Örnek | Açıklama |
| --- | --- | --- | --- |
| `tenantId` | Evet | `7d3f2f43-…` | Kurumunuzun kimliği (UUID) |
| `enrollmentToken` | Evet | `kX9…` (43 karakter) | Kayıt jetonu; [bkz. §7](#7-kayıt-jetonu-yönetimi) |
| `apiBaseUrl` | Evet | `https://guard.ornek.com.tr` | Scanfend sunucusu, **https zorunlu** |
| `privacyNoticeUrl` | Hayır | `https://intranet…/aydinlatma` | Çalışan aydınlatma metniniz; eklentinin karşılama sayfasında bağlantı olarak görünür |

Yapılandırma geçersizse (eksik anahtar, UUID olmayan `tenantId`, `http://` adres) eklenti
sunucuya bağlanmaz. Bu durumda yalnızca yerleşik varsayılan politikayla yerel korumalar çalışır.

## 1. Hazırlık

### 1.1 Kurulum kaynağı ve eklenti kimliği

İki kaynaktan birini seçin (ADR-0016):

| Kaynak | Chrome kimliği / güncelleme adresi | Edge kimliği / güncelleme adresi |
| --- | --- | --- |
| **İmzalı paket (önerilen)**: projenin GitHub sürümlerinden, mağaza gerekmez | `nboopkbmmaeimchbhnadgfjmaobiobpl`<br>`https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml` | aynı kimlik ve adres |
| **Mağaza**: Chrome Web Store / Edge Add-ons (yayınlandığında) | mağaza sayfasındaki 32 harf<br>`https://clients2.google.com/service/update2/crx` | Edge Add-ons sayfasındaki 32 harf<br>`https://edge.microsoft.com/extensionwebstorebase/v1/crx` |

İmzalı paket her sürümde CI tarafından aynı anahtarla imzalanır; kimlik hiç değişmez ve tarayıcı
yeni sürümü GitHub'daki en son sürümden kendisi alır. Aşağıdaki örneklerde `<KIMLIK>` ve
`<GUNCELLEME_ADRESI>` bu tablodaki değerlerdir.

> **Mağaza dışı paket yalnızca yönetilen cihazlarda kurulur.** Windows'ta Chrome ve Edge bu
> paketi cihaz Active Directory etki alanına veya Microsoft Entra ID'ye katılmışsa ya da MDM'e
> (Intune vb.) kayıtlıysa kurar; macOS'ta cihaz MDM ile yönetilmelidir. Chrome Enterprise Core
> (Google Yönetici Konsolu) ile kayıtlı tarayıcılarda da çalışır. Yönetilmeyen ev bilgisayarı
> için mağazayı veya kişisel kullanımı (README) kullanın.

### 1.2 Kurum, yönetici ve kayıt jetonu

**Konsol birincil yoldur (ADR-0024).** Sunucuda yalnızca kurum ve **ilk sahip** oluşturulur. İlk
sahip giriş yapıp iki adımlı doğrulamayı tamamladıktan sonra:

- **Yöneticiler** sekmesi (sahip): e-posta, giriş sağlayıcısı (yalnızca bu sunucuda tanımlı olanlar)
  ve rol ile davet; rol değiştirme; kaldırma (bekleyen daveti de iptal eder). Rol değişikliği ve
  kaldırma kişinin bu kurumdaki oturumunu hemen kapatır. Kurumda her zaman en az bir sahip kalır;
  kimse kendi rolünü konsoldan değiştiremez veya kendini kaldıramaz.
- **Dağıtım** sekmesi (sahip ve yönetici): `tenantId` ve `apiBaseUrl` değerleri; 1–365 gün geçerli
  kayıt jetonu oluşturma (varsayılan 90). Jeton **yalnızca bir kez** gösterilir; yanında kopyalanabilir
  `tenantId`, `apiBaseUrl` ve doldurulmuş `deploy/windows/scanfend-policy.ps1` komut satırı vardır.
  Liste jetonun kendisini değil, kısa kimliğini, tarihlerini, durumunu ve o jetonla kaydolan cihaz
  sayısını gösterir.

Operatör komutu ilk kurulum, yeni kurum ve kurtarma (ör. tek sahip erişimini kaybettiyse) için
kalır. Scanfend sunucusunda (operatör) bir kez çalıştırılır:

```bash
cd /opt/sbg
alias sbg-admin='docker compose -f infra/docker-compose.yml run --rm -T migrate node dist/admin.js'

sbg-admin tenant:create "Örnek A.Ş."                                # → tenantId (kendi kurulumu: sınırsız)
sbg-admin admin:invite <tenantId> google it@ornek.com.tr owner      # veya Entra issuer adresi
sbg-admin token:create <tenantId> 90                                # isteğe bağlı: konsoldaki Dağıtım sekmesi de üretir
```

Kendi kurulumunuzda plan gerekmez: kiracı sınırsızdır. Barındırılan hizmette deneme
`tenant:create "<ad>" --trial` ile açılır; satın alınca planı güncelleyin (ADR-0014). Plan verilen
günün sonunda (İstanbul saati) biter:

```bash
sbg-admin plan:set <tenantId> standard 250 2027-12-01             # plan, kullanıcı sınırı, son gün
sbg-admin plan:show <tenantId>                                     # durum ve kullanıcı sayısı
```

Sayım birimi kullanıcıdır (cihazlardaki farklı e-posta adresleri; aynı kişinin Chrome ve Edge'i
tek kullanıcı). Kullanıcı sayısı sınırın %10 üstüne (en az 2) ulaşınca yeni kullanıcıların cihazları
kaydolamaz; cihazda korumaya devam eder ama konsola raporlamaz. Kullanılmayan cihazları konsolda
Cihazlar sekmesinden iptal edin.

**Hizmet sağlayıcı (MSSP) erişimi (ADR-0023).** Bir sağlayıcı personeline birden çok müşteri
kurumunda erişim vermek için kişiyi her müşteri kurumuna ayrı ayrı, **aynı e-posta** ve **aynı
giriş sağlayıcısıyla** davet edin; rol kurum başınadır. Müşteri kurumunun sahibi bunu kendi
konsolundaki Yöneticiler sekmesinden de yapabilir:

```bash
sbg-admin admin:invite <musteriA-tenantId> google soc@saglayici.com.tr admin
sbg-admin admin:invite <musteriB-tenantId> google soc@saglayici.com.tr viewer
```

Davet, kişinin bir sonraki konsol girişinde bağlanır; iki veya daha fazla kurumu olan kişi başlıkta
kurum seçicisini ve Müşteriler sayfasını görür. Erişimi geri almak için o kurumdaki yönetici
satırını kaldırın (o kurumun Yöneticiler sekmesi); oturum o kurumda hemen geçersiz olur, diğer
kurumlardaki erişimi değişmez. Tüm müşteriler tek bir IdP hesabına
bağlandığından sağlayıcı hesaplarında IdP MFA'sını zorunlu tutun (`SBG_OIDC_*_MFA_ENFORCED`
yalnızca bu doğruysa) ve hassas kurumlarda konsolda TOTP kurulmasını isteyin.

`enrollmentToken` (konsolda veya CLI çıktısında) yalnızca bir kez görünür, sunucuda saklanmaz
(yalnızca SHA-256 özeti tutulur). Doğrudan dağıtım aracına yapıştırın. E-posta, sohbet veya bilet
sistemine yazmayın.

### 1.3 Önce pilot

Önce 5–10 cihazlık bir pilot grubunda (ayrı OU, Intune grubu veya Google OU) deneyin.
[§6 Doğrulama](#6-doğrulama) adımları geçince tüm kuruma açın.

## 2. Windows: Grup İlkesi (GPO)

### 2.1 Yönetim şablonları

1. [Chrome Enterprise paketini](https://chromeenterprise.google/download/) ve
   [Microsoft Edge ilke dosyalarını](https://www.microsoft.com/edge/business/download) indirin.
2. `chrome.admx`, `msedge.admx` ve `tr-TR` / `en-US` `.adml` dosyalarını Merkezi Depo'ya kopyalayın:
   `\\<etki-alani>\SYSVOL\<etki-alani>\Policies\PolicyDefinitions`.

### 2.2 Zorunlu kurulum

**Grup İlkesi Yönetimi** → yeni GPO (ör. `Scanfend Browser Guard`) → düzenle:

- **Chrome:** Bilgisayar Yapılandırması → İlkeler → Yönetim Şablonları → Google → Google Chrome →
  Uzantılar → **Zorla yüklenen uygulamaların ve uzantıların listesini yapılandır** → Etkin →
  Göster → değer:
  ```
  nboopkbmmaeimchbhnadgfjmaobiobpl;https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml
  ```
- **Edge:** … → Microsoft Edge → Uzantılar → **Hangi uzantıların sessizce yükleneceğini denetle** →
  Etkin → değer:
  ```
  nboopkbmmaeimchbhnadgfjmaobiobpl;https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml
  ```
  (Mağazadan kuruyorsanız §1.1'deki mağaza kimliği ve adresi.)

### 2.3 Yönetilen yapılandırma

Eklentiye özel politika ADMX ile gelmez. **Grup İlkesi Tercihleri → Kayıt Defteri** ile yazılır:

Bilgisayar Yapılandırması → Tercihler → Windows Ayarları → Kayıt Defteri → Yeni → Kayıt Defteri
Öğesi. Her satır için **Eylem: Güncelleştir**, **Kovan: HKEY_LOCAL_MACHINE**, **Değer türü: REG_SZ**:

| Anahtar yolu | Değer adı | Değer |
| --- | --- | --- |
| `SOFTWARE\Policies\Google\Chrome\3rdparty\extensions\<KIMLIK>\policy` | `tenantId` | kurum kimliği |
| aynı | `enrollmentToken` | kayıt jetonu |
| aynı | `apiBaseUrl` | `https://guard.ornek.com.tr` |
| aynı | `privacyNoticeUrl` | (isteğe bağlı) |
| `SOFTWARE\Policies\Microsoft\Edge\3rdparty\extensions\<KIMLIK>\policy` | aynı dört değer | |

**Alternatif:** 2.2 ve 2.3'ün yerine `deploy/windows/scanfend-policy.ps1` dosyasını GPO **başlangıç
betiği** olarak verin (Bilgisayar Yapılandırması → İlkeler → Windows Ayarları → Betikler → Başlangıç
→ PowerShell Betikleri, parametreler §3.1'deki gibi). Betik her açılışta aynı değerleri yeniden yazar.

### 2.4 Uygulama

GPO'yu pilot OU'ya bağlayın. İstemcide `gpupdate /force` çalıştırın ve tarayıcıyı yeniden başlatın.
Sonra [§6 Doğrulama](#6-doğrulama) adımlarını izleyin.

## 3. Microsoft Intune

### 3.1 Önerilen: platform betiği

1. `deploy/windows/scanfend-policy.ps1` dosyasının bir kopyasını alın. En üstteki `param(...)`
   bloğunda varsayılan değerleri doldurun. Intune platform betiklerine parametre verilemez.
   ```powershell
   [string]$TenantId = '<kurum-kimligi>',
   [string]$EnrollmentToken = '<kayit-jetonu>',
   [string]$ApiBaseUrl = 'https://guard.ornek.com.tr',
   [string]$PrivacyNoticeUrl = '',
   ```
   Betik varsayılan olarak imzalı paketi kurar (`-Source SelfHosted`). Mağazadan kurmak için
   `$Source = 'Store'` yapıp `$ChromeExtensionId` ve `$EdgeExtensionId` değerlerini doldurun.
2. **Intune yönetim merkezi** → Cihazlar → Betikler ve düzeltmeler → **Platform betikleri** → Ekle →
   Windows 10 ve üzeri:
   - Betik: doldurduğunuz kopya.
   - **Bu betiği oturum açmış kullanıcının kimlik bilgileriyle çalıştır: Hayır** (SYSTEM olarak
     çalışır, HKLM'ye yazar).
   - **Betik imza denetimini zorla: Hayır** (betiği kendi sertifikanızla imzalamadıysanız).
   - **Betiği 64 bit PowerShell'de çalıştır: Evet** (32 bit Intune ajanı kayıt defterini
     `WOW6432Node` altına yönlendirir; tarayıcı orayı okumaz).
3. Pilot cihaz grubuna atayın.

Platform betiği her cihazda **bir kez** çalışır. Jetonu yenilediğinizde betik içeriğini güncelleyip
yeniden yükleyin; Intune değişen betiği tekrar çalıştırır. Microsoft 365 E3/E5 lisansınız varsa aynı
betiği **Düzeltmeler (Remediations)** altında zamanlanmış olarak da çalıştırabilirsiniz.

### 3.2 Alternatif: Ayarlar kataloğu + betik

Zorunlu kurulumu Ayarlar kataloğuyla da yapabilirsiniz: Yapılandırma → Yeni ilke → Windows 10 ve
üzeri → Ayarlar kataloğu.

- **Google Chrome › Extensions › Configure the list of force-installed apps and extensions**
- **Microsoft Edge › Extensions › Control which extensions are installed silently**

Değerler §2.2'deki gibidir. Yönetilen yapılandırma (`3rdparty`) için yine §3.1'deki betik gerekir.
Betiği yalnızca yapılandırma için kullanmak isterseniz `ExtensionInstallForcelist` satırını yine
yazar. Aynı değeri yazdığı için çakışma olmaz.

## 4. Google Yönetici Konsolu

Windows/macOS'taki Chrome tarayıcıları **Chrome Enterprise Core** (eski adıyla Chrome Browser Cloud
Management) ile yönetiliyorsa veya ChromeOS cihazlarınız varsa bu yolu kullanın.

> **Dikkat:** Google'ın tarayıcı kaydı için verdiği "kayıt jetonu" ile Scanfend
> `enrollmentToken` farklı şeylerdir. Aşağıdaki JSON'a Scanfend jetonunu yazın.

1. admin.google.com → **Cihazlar → Chrome → Uygulamalar ve uzantılar → Kullanıcılar ve
   tarayıcılar**.
2. Soldan pilot kuruluş birimini (OU) seçin.
3. Sağ alttaki **+** → **Özel uygulama veya uzantı ekle** (Add Chrome app or extension by ID) →
   **Özel bir URL'den** → kimlik: `nboopkbmmaeimchbhnadgfjmaobiobpl`, URL: `https://github.com/korkmazgozC/scanfend-browserguard/releases/latest/download/updates.xml` → Kaydet.
   (Mağaza yayınından sonra: **Chrome Web Store'dan ekle** → mağaza kimliği.)
4. **Yükleme politikası: Zorunlu yükle** (Force install). İsterseniz "Araç çubuğuna sabitle".
5. Sağ paneldeki **Uzantılar için politika** (Policy for extensions) alanına
   `deploy/google-admin/policy-for-extensions.json` içeriğini kendi değerlerinizle yapıştırın:
   ```json
   {
     "tenantId": { "Value": "<kurum-kimligi>" },
     "enrollmentToken": { "Value": "<kayit-jetonu>" },
     "apiBaseUrl": { "Value": "https://guard.ornek.com.tr" },
     "privacyNoticeUrl": { "Value": "https://intranet.ornek.com.tr/aydinlatma-metni" }
   }
   ```
   `privacyNoticeUrl` istemiyorsanız o satırı silin.
6. **Kaydet**. Tarayıcılar politikayı birkaç dakika ile birkaç saat arasında alır. Hızlandırmak için
   `chrome://policy` → **Politikaları yeniden yükle**.

Edge bu konsoldan yönetilemez. Edge için §2 veya §3'ü kullanın.

## 5. macOS

`deploy/macos/scanfend-browser-guard.mobileconfig` dosyasında tüm `__…__` alanlarını doldurun.
Profil imzalı paketi kurar; mağazadan kurmak için kimlik ve güncelleme adresini §1.1'deki mağaza
değerleriyle değiştirin.
Dört `PayloadUUID` için `uuidgen` çıktısını kullanın. Profili MDM'nizden (Jamf Pro, Intune for macOS,
Kandji…) **cihaz** kapsamıyla dağıtın.

Profilde Chrome için zorunlu kurulum ve yapılandırma, Edge için zorunlu kurulum vardır. Edge
yapılandırması için `com.microsoft.Edge.extensions.<KIMLIK>` türünde aynı üç anahtarlı bir
yük ekleyin.

## 5a. Brave

Brave, Chromium politikalarını kendi anahtarı altında okur ve imzalı paketi (§1.1) aynı kimlikle
kurar. Windows'ta `deploy/windows/scanfend-policy.ps1 -Browser Chrome,Edge,Brave …` yeterlidir
(anahtar: `HKLM\Software\Policies\BraveSoftware\Brave`). macOS'ta yük türü
`com.brave.Browser`, Linux'ta politika klasörü `/etc/brave/policies/managed/`. Doğrulama
`brave://policy` sayfasından yapılır.

## 5b. Firefox (ADR-0022)

Firefox 140 (ESR) ve sonrası. Mozilla, kendi dağıttığınız eklentiyi de imzalar; imzalı `.xpi`
sürüm sayfasında yalnızca projenin CI'ında AMO API anahtarları tanımlıysa bulunur.

1. `deploy/firefox/policies.json` dosyasında `<SURUM>` (ör. `v0.7.0`), `<KURUM_KIMLIGI>`,
   `<KAYIT_JETONU>` ve `<SUNUCU_ADRESI>` alanlarını doldurun.
2. Dosyayı Firefox'un kurulum klasöründeki `distribution/` altına koyun
   (Windows: `C:\Program Files\Mozilla Firefox\distribution\policies.json`, macOS:
   `Firefox.app/Contents/Resources/distribution/`, Linux: `/etc/firefox/policies/`). Windows'ta
   aynı politikalar GPO ile de verilebilir (Mozilla'nın ADMX şablonları).
3. Eklenti kimliği `browser-guard@scanfend`. Kurulumdan sonra eklenti yeni sürümleri
   `updates-firefox.json` adresinden kendisi alır.
4. Doğrulama: `about:policies` sayfasında `ExtensionSettings` ve `3rdparty` görünmeli;
   `about:addons` sayfasında eklenti kurulu olmalı.

Firefox'ta tarayıcı profilinin e-postası okunamaz; konsolda e-posta sütunu boş kalır.

## 5c. Opera

Opera, Chrome uzantılarını çalıştırır ama kurumsal politika (zorunlu kurulum, yönetilen
yapılandırma) desteklemez. Eklenti Opera'da yalnızca **kişisel kullanım** modunda çalışır:
sürüm sayfasındaki `.zip` dosyasını açın, `opera://extensions` sayfasında **Geliştirici modu**
ile **Paketlenmemiş uzantı yükle**.

## 6. Doğrulama

Pilot cihazda tarayıcıyı yeniden başlatın ve sırayla kontrol edin:

1. `chrome://policy` (Edge: `edge://policy`):
   - `ExtensionInstallForcelist` satırında kimlik görünmeli.
   - Sayfanın altında **Scanfend Browser Guard** başlığıyla `tenantId`, `enrollmentToken` ve
     `apiBaseUrl` listelenmeli, durum **Tamam** olmalı.
2. `chrome://extensions`: Eklentide "Kuruluşunuz tarafından yüklendi" yazmalı, kaldır düğmesi
   olmamalı.
3. Scanfend konsolu → **Cihazlar**: Cihaz bir dakika içinde görünmeli.
   - E-posta sütunu yalnızca tarayıcı profili kurumsal hesapla oturum açmışsa dolar (Chrome
     senkronizasyonu veya Edge iş hesabı). Yoksa boş kalır, koruma yine çalışır.
4. Konsol → **Cihazlar**: "Son görülme" birkaç dakikada bir güncellenmeli; "Durum" sağlıklı görünmeli.

## 7. Kayıt jetonu yönetimi

Jetonlar konsolun **Dağıtım** sekmesinden yönetilir (sahip ve yönetici, iki adımlı doğrulamalı
oturum; ADR-0024). Operatör komutları (`token:create`, `token:revoke`) aynı işi yapar ve kurtarma
için kalır.

- **Süre:** Konsolda 1–365 gün (CLI: `token:create <tenantId> [gün]`), varsayılan 90 gün. Süre
  dolunca **yeni cihazlar** kaydolamaz. Kayıtlı cihazlar kendi cihaz anahtarlarıyla çalışmaya devam
  eder. Liste her jetonla kaç cihazın kaydolduğunu gösterir.
- **Yenileme:**
  1. Dağıtım sekmesinde yeni jeton oluşturun (gösterilen komut satırı veya değerler).
  2. Dağıtım aracındaki değeri değiştirin.
  3. Yayıldıktan sonra eskisini listeden **İptal et** ile iptal edin (CLI: `token:revoke <tokenId>`).
- Planın süresi ve ek süresi bitmişse (ADR-0014) yeni jeton oluşturulamaz; iptal her zaman
  çalışır.
- **Gizlilik düzeyi:** Jeton bir parola değildir, ama gizli tutulmalıdır.
  - Cihazdaki kullanıcı `chrome://policy` ve kayıt defterinde görebilir; GPO değerleri SYSVOL'da
    etki alanı kullanıcılarınca okunabilir.
  - Jetonu ele geçiren biri kurumunuza **sahte cihaz kaydedip sahte olay gönderebilir**. Konsola
    giremez, mevcut verileri okuyamaz, politikayı değiştiremez.
  - Sızdığından şüphelenirseniz hemen Dağıtım sekmesinden (veya `token:revoke` ile) iptal edip
    yenisini dağıtın.
- Jeton oluşturma ve iptal işlemleri denetim kaydına (`audit_log`) yazılır
  (`enrollment_token.create`, `enrollment_token.revoke`; hedef yalnızca jeton kimliği, jeton asla).
  Konsoldan yapılanlarda yapan, yöneticinin kendisidir.

## 8. Kaldırma

- **GPO / Intune Ayarlar kataloğu:** Zorunlu kurulum satırını ve `3rdparty` kayıt defteri
  öğelerini kaldırın.
- **Betik:**
  ```powershell
  .\scanfend-policy.ps1 -Remove                                   # imzalı paket
  .\scanfend-policy.ps1 -Source Store -ChromeExtensionId <id> -EdgeExtensionId <id> -Remove
  ```
- **Google Admin:** Uzantıyı OU'dan kaldırın veya "Engelle" yapın.

Zorunlu kurulum kalkınca tarayıcı eklentiyi bir sonraki politika yenilemesinde kaldırır.

## 9. Sorun giderme

| Belirti | Olası neden | Çözüm |
| --- | --- | --- |
| `chrome://policy` boş | GPO/Intune uygulanmadı | `gpupdate /force` veya Intune "Eşitle"; `gpresult /h rapor.html` |
| Değerler `WOW6432Node` altında | Intune betiği 32 bit çalıştı | "64 bit PowerShell: Evet" |
| Eklenti kurulmuyor (imzalı paket) | Cihaz etki alanına / Entra ID'ye katılmamış veya MDM'e kayıtlı değil; `github.com` erişimi engelli | Cihazı yönetime alın veya mağazayı kullanın; `github.com` ve `objects.githubusercontent.com` adreslerine 443 açın |
| Eklenti kurulmuyor (mağaza) | Kimlik yanlış ya da mağazada yayında değil | Kimliği mağaza sayfasından kopyalayın; liste dışı yayın yeterli |
| Eklenti kurulu ama konsolda cihaz yok | `apiBaseUrl` `https://` değil, jeton süresi dolmuş/iptal, sunucuya erişim yok | `chrome://policy` değerlerini kontrol edin, yeni jeton dağıtın, güvenlik duvarında `apiBaseUrl` adresine 443 açın |
| Politika "Hata" durumunda | JSON biçimi yanlış (Google Admin) | Her değer `{ "Value": … }` içinde olmalı |
| E-posta sütunu boş | Tarayıcı profili kurumsal hesapla oturum açmamış | Chrome: `BrowserSignin` politikasıyla oturum açmayı zorunlu kılabilirsiniz |
| Sunucu yeniden başladıktan sonra bazı cihazların olayları birkaç dakika gecikiyor (API logunda `before_start`) | Cihaz saati sunucudan geride; yeniden başlamadan önce imzalanmış sayılan istekler tekrar oynatmaya karşı reddedilir | Beklenen davranış: eklenti bekleyip yeniden dener, olay kaybolmaz. Cihazların saatini NTP ile eşitleyin |
| Kurumsal TLS denetimi (SSL inspection) sonrası bağlantı yok | Proxy kendi sertifikasını sunuyor | `apiBaseUrl` alan adını TLS denetiminden muaf tutun |

## 10. SIEM aktarımı (sunucu tarafı)

Olay özetleri kurumun SIEM sistemine HTTPS webhook (imzalı JSON) ve/veya TLS üzerinden Syslog
(CEF) ile gönderilebilir (ADR-0021). Ayarlar konsolun **Entegrasyonlar** sekmesindedir (sahip
veya yönetici, iki adımlı doğrulamayla). Sunucuda operatörün yapacakları:

1. **Servis:** `infra/docker-compose.yml` içindeki `siem` servisi (`node dist/siem.js`) teslimi
   yapar. Diğer servislerle birlikte başlar; ek bir adım gerekmez:

   ```bash
   docker compose -f infra/docker-compose.yml --env-file infra/.env up -d --build
   docker compose -f infra/docker-compose.yml logs -f siem   # yalnızca kiracı kimliği, sayı ve hata kodu
   ```

   Servis `sbg_app` rolüyle bağlanır (RLS geçerli, sahip parolası yok), `internal` ve `egress`
   ağlarındadır, port açmaz, dosya sistemi salt okunurdur. API servisi de konsoldaki **Test olayı
   gönder** düğmesi için aynı hedeflere bağlanır.

   `siem` servisi `SBG_SECRET_KEY` taşımaz (ADR-0026). İhtiyacı olan tek anahtarı, her `up`
   komutunda bir kez çalışıp çıkan, ağı olmayan `siem-key` servisi `siem_key` birimine yazar;
   `docker compose ps -a` çıktısında `siem-key` için "Exited (0)" beklenen durumdur. Eski bir
   sürümden yükseltirken ek adım yoktur: `git pull` ve yukarıdaki `up -d --build` yeterlidir.
   Compose kullanmayan kurulumlarda çalışana `SBG_SIEM_KEY_FILE` (veya `SBG_SIEM_KEY`) verin;
   değeri `SBG_SECRET_KEY=… SBG_SIEM_KEY_FILE=<dosya> node dist/siem.js derive-key` üretir.

2. **Güvenlik duvarı:** sunucudan SIEM hedefine giden bağlantılara izin verin: webhook için
   hedefin HTTPS portu (çoğunlukla 443), Syslog için TLS portu (varsayılan **6514/TCP**). Düz TCP
   veya UDP Syslog desteklenmez.

3. **Kurum içi SIEM (yalnızca kendi kurulumunda):** hedef adı özel bir adrese (RFC 1918
   `10.x`, `172.16–31.x`, `192.168.x`, geri döngü, bağlantı yerel, CGNAT `100.64/10`, IPv6 ULA
   `fc00::/7`) çözülüyorsa bağlantı varsayılan olarak reddedilir (hata kodu `address_blocked`).
   Bu bir SSRF korumasıdır. Kurum ağındaki bir SIEM için `infra/.env` dosyasına ekleyin ve
   servisleri yeniden başlatın:

   ```bash
   SIEM_ALLOW_PRIVATE_NETWORKS=true
   docker compose -f infra/docker-compose.yml --env-file infra/.env up -d api siem
   ```

   Bu ayar açıkken de belirtilmemiş (`0.0.0.0`, `::`), çok noktaya yayın ve bulut meta veri
   adresleri (`169.254.169.254` vb.) her zaman reddedilir. Barındırılan (çok kiracılı) hizmette
   bu ayarı açmayın: bir kiracı yöneticisinin sunucunun iç ağına bağlantı açmasına izin verir.
   Ayar açıkken konsol, ağ düzeyindeki hata kodlarını (`dns_failed`, `timeout`, `tls_failed`,
   `http_*`) kiracıya `connect_failed` olarak gösterir; ayrıntı yalnızca sunucu günlüğündedir
   (`docker compose … logs api siem`). Böylece hata kodlarından iç ağ taranamaz.

4. **Sertifika:** Syslog hedefinin sertifikası her zaman doğrulanır (TLS 1.2+, ad eşleşmesi).
   Kurum içi bir CA kullanılıyorsa CA sertifikasını (PEM) konsoldaki "Özel CA sertifikası"
   alanına yapıştırın; bu durumda yalnızca o CA'ya güvenilir. Webhook hedefi genel kabul görmüş
   bir sertifika kullanmalıdır.

5. **SIEM tarafında doğrulama (webhook):** her istekte `X-Scanfend-Timestamp` (unix saniye) ve
   `X-Scanfend-Signature: v1=<hex>` gelir. Alıcı `HMAC-SHA256(anahtar, "<timestamp>.<ham gövde>")`
   değerini hesaplayıp sabit zamanlı karşılaştırmalı ve zaman damgasını (ör. ±5 dakika)
   denetlemelidir. Teslim en az bir kezdir: aynı olay yeniden gelebilir; `id` alanıyla
   tekilleştirin. Alan eşlemesi ve CEF biçimi: `docs/adr/0021-siem-aktarimi.md`.

| Belirti (konsolda son hata) | Olası neden | Çözüm |
| --- | --- | --- |
| `address_blocked` | Hedef özel/ayrılmış bir adrese çözülüyor | Genel adres kullanın veya kendi kurulumunuzda `SIEM_ALLOW_PRIVATE_NETWORKS=true` |
| `dns_failed` | Ad çözülemiyor | DNS kaydını ve sunucunun DNS erişimini kontrol edin |
| `tls_failed` | Sertifika süresi dolmuş, ad eşleşmiyor veya CA tanınmıyor | Sertifikayı yenileyin ya da kurum CA'sını konsola ekleyin |
| `connect_failed` / `timeout` | Port kapalı, güvenlik duvarı | Sunucudan hedef porta çıkışa izin verin |
| `http_redirect` | Webhook adresi yönlendiriyor (ör. http→https, sonda `/`) | Son adresi doğrudan girin; yönlendirmeler izlenmez |
| `http_client_error` | 401/403/404: imza veya yol hatalı | Anahtarı SIEM'e yeniden girin, adresi kontrol edin |

## 10a. Ulusal zararlı bağlantı listesi (sunucu tarafı, isteğe bağlı)

Sunucu, T.C. Siber Güvenlik Başkanlığı'nın zararlı alan adı listesini günde bir kez çekip
cihazlara giden engel listesine ekleyebilir (ADR-0029). Varsayılan kapalıdır; eklentide veya
yönetilen yapılandırmada değişiklik gerekmez.

| Değişken (`infra/.env`) | Varsayılan | Anlamı |
| --- | --- | --- |
| `SBG_INTEL_TR_NATIONAL` | `false` | `true`: `intel` servisi listeyi çeker |
| `SBG_INTEL_TR_WINDOW_DAYS` | `180` | En yeni kaç günün kayıtları (1–365); en fazla 45.000 alan adı |

Güvenlik duvarı: sunucudan `siberguvenlik.gov.tr` adresine 443/tcp çıkışı. Açma, kapatma, log
satırları ve hata kodları: `infra/README.md` "Ulusal zararlı bağlantı listesi". Sınırlar:
listenin tamamı (yaklaşık 485.000 kayıt) cihaza sığmaz, yalnızca en yeniler gider; liste hatalı
kayıt içerebilir ve kurum bazında istisna yoktur; kişisel kullanım modu bu listeyi almaz;
listeyi başka kurumlara sunacak işletmeciler için kullanım koşulları notu ADR-0029 §1'dedir.

## 11. Bir kurumu (kiracıyı) silme

KVKK silme talebi veya sözleşmenin sona ermesi durumunda bir kurumun **tüm** verisi sunucudan
silinir (ADR-0025): cihazlar, olaylar, politika ve geçmişi, yöneticiler, oturumlar, SIEM ayarları
ve o kurumun denetim kaydı. Konsolda veya API'de bunu yapan bir uç yoktur; işlem yalnızca
sunucuda, veritabanı sahibi rolüyle yapılır ve **geri alınamaz**.

1. Kurumun kimliğini ve adını bulun:

   ```bash
   docker compose -f infra/docker-compose.yml run --rm migrate node dist/admin.js tenant:list
   ```

2. Silin. Betik kurumun **tam adını** terminalden sorar (büyük/küçük harf dahil); ad eşleşmezse
   hiçbir şey silinmez:

   ```bash
   sudo bash infra/erase-tenant.sh <tenantId>
   ```

   Çıktıda tablo başına silinen satır sayıları görünür. Aynı sayılar, kurum kimliği ve zamanla
   birlikte `tenant_erasures` tablosuna yazılır (ad, e-posta veya başka kişisel veri içermez).
   Silme kayıtlarını görmek için:

   ```bash
   docker compose -f infra/docker-compose.yml exec -T postgres \
     psql -U sbg_owner -d sbg -c "SELECT erased_tenant_id, erased_at, row_counts FROM tenant_erasures ORDER BY erased_at"
   ```

3. **Yedekler.** Silmeden önce alınmış yedekler (`infra/backup.sh`) kurumun verisini hâlâ içerir.
   Yerel yedekler `BACKUP_RETENTION_DAYS` (varsayılan 30 gün) sonunda kendiliğinden silinir;
   talep daha kısa bir süre gerektiriyorsa `BACKUP_DIR` ve `BACKUP_REMOTE` altındaki eski
   dosyaları elle silin ve yeni bir yedek alın. Eski bir yedekten geri dönerseniz silme işlemini
   `tenant_erasures` kayıtlarına bakarak yeniden uygulayın.

4. **Cihazlar.** Silinen kurumun cihazları bir sonraki istekte reddedilir ve son politikalarıyla
   yerel korumaya devam eder. Eklentiyi cihazlardan kaldırmak için §8'e bakın.

Kuruma ait olup bu sunucuda olmayan veriler (kurumun kendi SIEM'ine aktarılmış olaylar, indirilmiş
PDF raporlar) kurumun sorumluluğundadır.
