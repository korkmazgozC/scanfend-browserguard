# Saha testi: gerçek sunucu ve yönetilen cihaz

CI her değişiklikte sunucuyu `infra/setup.sh` ile baştan kurup bir cihaz kaydediyor ve eklentiyi
Chromium'da test ediyor. Üç şey ise CI'da denenemez ve bir şirkete "kullanın" demeden önce elle
bir kez yapılmalıdır. Bu belge o üç testin adımlarıdır. Sonuçlar `docs/ROADMAP.md` içindeki
S1-08 ve F2-08 maddelerine yazılır.

## 1. Gerçek sunucu ve alan adı (S1-08)

Gerekenler: Docker kurulu bir Linux sunucu (2 vCPU, 4 GB RAM yeterli), sunucunun IP'sine yönlenmiş
bir alan adı (ör. `guard.ornek.com`), 80 ve 443 portları açık.

1. Sunucuda depoyu indirin ve kurun:

   ```bash
   git clone https://github.com/korkmazgozC/scanfend-browserguard.git && cd scanfend-browserguard
   sudo bash infra/setup.sh --domain guard.ornek.com --email it@ornek.com --org "Deneme" \
     --admin-email it@ornek.com --google
   ```

2. Kontrol edin:
   - [ ] Komut `tenantId`, `apiBaseUrl` ve kayıt anahtarını yazdırdı.
   - [ ] `https://guard.ornek.com` geçerli bir Let's Encrypt sertifikasıyla açılıyor (tarayıcıda
     kilit simgesi, uyarı yok).
   - [ ] Konsola Google hesabıyla giriş yapılabiliyor (davet edilen e-posta).
   - [ ] `curl -sI https://guard.ornek.com/api/v1/policy` → 401 (imzasız istek reddediliyor).
3. Yedek ve geri yükleme (`infra/README.md` yedek bölümü):
   - [ ] Kendi bilgisayarınızda `age-keygen` ile anahtar üretip genel anahtarı `.env` dosyasına
     yazdınız; özel anahtar sunucuda **yok**.
   - [ ] `sudo bash infra/backup.sh` bir `.age` dosyası üretti.
   - [ ] Bu dosyayı boş bir PostgreSQL'e geri yüklediniz ve konsoldaki cihazlar/olaylar göründü.
4. Güncelleme: `git pull` ve `sudo bash infra/setup.sh` (aynı seçeneklerle) veriyi silmeden
   yeni sürümü getiriyor.

## 2. Yönetilen cihazda zorunlu kurulum (F2-08)

Chrome ve Edge mağaza dışı paketi **yalnızca yönetilen cihaza** kurar. Kişisel bir Windows
bilgisayar kayıt defterine politika yazmak bu yüzden yetmez. Seçenekler:

- **En kolayı, Chrome Enterprise Core (ücretsiz):** Google Yönetici Konsolu'nda bir kayıt
  anahtarı üretilir, Windows'ta `CloudManagementEnrollmentToken` politikasıyla Chrome kaydedilir.
  Bunun için bir Google Workspace veya ücretsiz Cloud Identity alanı gerekir.
  `docs/DEPLOYMENT.md` §4.
- **Entra ID'ye katılmış bir Windows ve Intune:** `deploy/windows/scanfend-policy.ps1` betiği
  Intune'dan çalıştırılır. `docs/DEPLOYMENT.md` §3.
- **Etki alanına (Active Directory) katılmış bir Windows:** GPO. `docs/DEPLOYMENT.md` §2.

Kontrol listesi:

- [ ] `chrome://policy` sayfasında `ExtensionInstallForcelist` ve `3rdparty` yapılandırması
  (`tenantId`, `apiBaseUrl`, `enrollmentToken`) görünüyor, durumu "Tamam".
- [ ] Eklenti kendiliğinden kuruldu, kimliği `nboopkbmmaeimchbhnadgfjmaobiobpl`, kaldırılamıyor.
- [ ] Ayarlar sayfası "kurumunuz yönetiyor" diyor ve salt okunur.
- [ ] Konsolun **Cihazlar** sekmesinde cihaz göründü; bir yapay zeka sitesine test kart numarası
  yapıştırınca **Olaylar** sekmesine `dlp / block` düştü (içerik görünmeden).
- [ ] Yeni bir sürüm etiketlendikten sonra eklenti en geç birkaç saatte kendini güncelledi
  (`chrome://extensions` → sürüm). Hemen denemek için: **Güncelle** düğmesi.

## 3. İmza anahtarının yedeği (bakımcı)

`D:\browser-guard\private\scanfend-extension-signing.pem` kaybolursa yeni anahtarla imzalanan
paketin kimliği değişir ve her kurumun politikayı yeniden dağıtması gerekir.

- [ ] Dosyayı internete bağlı olmayan **iki** yere kopyalayın (ör. şifreli bir USB bellek ve
  parola yöneticisinin güvenli not alanı). Bulut senkronizasyonlu bir klasöre koymayın.
- [ ] Yedekten geri okumayı deneyin: `node apps/extension/tools/crx.mjs id --key <yedek.pem>`
  çıktısı `nboopkbmmaeimchbhnadgfjmaobiobpl` olmalı.
- [ ] GitHub'daki `CRX_PRIVATE_KEY` sırrı aynı anahtarı taşıyor (son sürümün `.crx` kimliği aynı).
