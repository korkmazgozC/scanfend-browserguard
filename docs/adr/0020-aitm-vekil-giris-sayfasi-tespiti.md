# ADR-0020: Araya giren (AiTM) vekil giriş sayfalarının tespiti

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-30: "Engelle"; yönetici uyar'a çevirebilir)
- Tarih: 2026-11-30

## Bağlam

Evilginx, EvilProxy, Tycoon 2FA gibi araçlar kimlik avını "araya girerek" (adversary-in-the-middle,
AiTM) yapar: kullanıcı saldırganın alan adını açar, saldırganın sunucusu gerçek Microsoft veya
Google giriş sayfasını arka planda çekip olduğu gibi aktarır. Kullanıcı gerçek sayfayı görür,
şifresini ve çok adımlı doğrulama kodunu girer; saldırgan oturum çerezini alır ve MFA'yı aşmış olur.

Mevcut taklit sayfa sezgisi (PRD F5) başlık, metin ve form işaretleriyle puan verir ve yalnızca uyarır.
Vekil sayfa gerçek sayfanın kendisi olduğundan bu sezgiye de takılır; ama ayırt edici bir işareti
daha vardır ve bu işaret yanlış alarm olasılığını çok düşürür.

## Karar

1. **İşaret:** Gerçek giriş sayfaları sunucunun doldurduğu bir başlangıç verisiyle gelir:
   - Microsoft Entra (`login.microsoftonline.com`): satır içi betik `$Config={...}` ile başlar;
     `"urlPost"` ve `"sFTName"` anahtarlarını taşır.
   - Microsoft hesabı (`login.live.com`): satır içi betik `var ServerData = {...}` ile başlar;
     `"urlPost"` ve `"sFTTag"` anahtarlarını taşır.
   - Google (`accounts.google.com`): satır içi betik `window.WIZ_global_data = {...}` ile başlar
     ve sayfada Google'ın hesap (`#identifierId`, `name="identifier"`) veya şifre (`name="Passwd"`)
     alanı vardır.

   El yapımı taklitlerde bu veri yoktur. Bu veri resmi olmayan bir alan adında görülürse sayfa
   vekildir. Betiğin bu ifadeyle **başlaması** gerekir (yalnızca geçmesi yetmez); sayfa başına en
   fazla 200 satır içi betiğin ilk 200 karakterine bakılır. Uzak betik (`src`) okunmaz.
2. **Resmi alan adları:** taklit sayfa sezgisiyle aynı liste (`apps/extension/src/shared/official-hosts.ts`)
   artı politikadaki kimlik sağlayıcı ve izinli alan adları. Kendi alan adında Microsoft girişi
   kullanan kurum (Entra External ID özel alan adı) o adresi şifre korumasının izinli alan
   adlarına ekler.
3. **Eylem:** varsayılan **engelle**: içerik betiği servis çalışanına `aitmBlock` mesajı gönderir;
   servis çalışanı mesajın sekmenin üst çerçevesinden geldiğini, alan adının resmi/izinli
   olmadığını ve politikanın engelle dediğini **yeniden kontrol eder**, sekmeyi engel sayfasına
   (`blocked.html?d=<host>&r=aitm_microsoft|aitm_google`) yönlendirir. Engel sayfası bu nedene özel
   açıklama gösterir. Politikada `phishing.aitm = 'warn'` ise uyarı kartı gösterilir. Konsolda ve
   kişisel ayarlar sayfasında "Araya giren sahte giriş sayfası (AiTM)" seçimi.
4. **Politika uyumu:** `phishing.aitm` 0.7.0 ile geldi. Daha eski eklentiler bu alanı taşıyan
   politikayı reddedip öncekini kullanır; bu yüzden "Engelle" alan yazılmadan saklanır
   (ADR-0019'daki `unmaskableFiles` ile aynı yol).
5. **Zamanlama:** kontrol, eklentinin politikası yüklendikten sonra `DOMContentLoaded`'da ve
   2,5 saniye sonra bir kez daha çalışır. İkinci kontrol geç oluşturulan sayfalar içindir.
6. **Olay:** değişmez. Engellemede `phishing_block` (`channel: 'page'`, `action: 'block'`,
   yalnızca kayıtlı alan adı, eTLD+1), uyarıda `phishing_warn`. URL, yol, betik içeriği ve
   marka bilgisi gönderilmez.
7. **İzin:** yeni izin yok. Sekme yönlendirmesi mevcut `chrome.tabs.update` ile yapılır.

## Sonuçlar

- Gerçek sayfayı aktaran vekiller daha şifre yazılmadan engellenir. Başlangıç verisini silen veya
  değiştiren bir vekil bu işarete takılmaz; o durumda taklit sayfa sezgisi (uyarı) ve engel
  listesi devrede kalır.
- Microsoft veya Google başlangıç verilerinin biçimini değiştirirse işaret eskiyebilir; testler
  bugünkü biçimi sabitler (`apps/extension/test/aitm.test.ts`). Biçim değişirse tespit sessizce
  devre dışı kalır, yanlış alarm üretmez.
- Çerez hırsızlığından sonraki adımlar (oturumun başka cihazda kullanılması) eklentinin göremediği
  yerdedir; kimlik sağlayıcının oturum korumaları (ör. Entra'da token bağlama, koşullu erişim)
  önerilir.
