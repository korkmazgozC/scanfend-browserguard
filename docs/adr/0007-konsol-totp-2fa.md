# ADR-0007: Konsolda TOTP ile iki adımlı doğrulama ve kişisel Google hesapları

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-24)
- Tarih: 2026-11-24
- ADR-0006 madde 6'yı genişletir (onu geçersiz kılmaz).

## Bağlam

Her şirketin kurumsal kimlik sağlayıcısı (Entra ID, Google Workspace) yoktur. Küçük
işletmeler konsola kişisel Gmail hesabıyla girmek ister. ADR-0006'ya göre:

- Google ID token'ında `amr` yoktur. Bu yüzden Google girişleri MFA'lı sayılmaz.
- `SBG_OIDC_GOOGLE_MFA_ENFORCED=true` bir operatör beyanıdır. Kişisel Gmail hesaplarında
  iki adımlı doğrulamanın açık olduğunu kimse garanti edemez.

Sonuç olarak Gmail ile giren bir yönetici politikayı ya hiç değiştiremez, ya da tek şifreyle
değiştirebilir. İkisi de kabul edilemez.

## Karar

1. **Kişisel Google hesapları kabul edilir.** Google girişinde `email_verified=true` yeterlidir
   (ADR-0006 madde 3). Davet, Google issuer'ı ve e-posta ile yapılır. Gmail ile Workspace
   arasında fark yoktur.
2. **Konsolda TOTP (RFC 6238).** Parametreler:
   - HMAC-SHA1, 6 hane, 30 saniye, ±1 adım tolerans (Google Authenticator, Microsoft
     Authenticator ve 1Password ile uyumlu).
   - Sır 160 bittir ve sadece sunucuda tutulur. Sunucu anahtarından HKDF ile türetilen ayrı bir
     anahtarla AES-256-GCM ile mühürlenir; AAD, yönetici kimliğidir (`admin_totp.secret_enc`).
   - **Tekrar oynatma koruması:** Kabul edilen son zaman adımı saklanır. Aynı veya daha eski
     adıma ait kod reddedilir.
3. **Adım yükseltme (step-up).** OIDC girişi MFA'sız bir oturum açar (salt okuma; ADR-0006
   değişmedi). Yönetici TOTP kodunu girdiğinde **aynı oturum** MFA'lı olur. Kaynak
   denetim kaydına yazılır (`mfa:totp`). IdP `amr=mfa` gönderiyorsa veya operatör bayrağı
   açıksa TOTP sorulmaz.
4. **Kurulum.** TOTP kurulumu sadece **taze** bir oturumda yapılabilir: girişten sonraki
   15 dakika içinde. Kurulum, ilk geçerli kodla onaylanır. Onaylanmış bir TOTP'nin üzerine
   yeni kurulum yazılamaz. Sıfırlamak için önce MFA'lı oturum gerekir.
5. **Kurtarma kodları.** Onay anında 10 adet tek kullanımlık kod üretilir ve **bir kez**
   gösterilir. Veritabanında sadece SHA-256 özetleri saklanır. Kurtarma kodu da oturumu
   yükseltir; denetim kaydına `mfa:recovery` olarak yazılır.
6. **Kaba kuvvet koruması.** Doğrulama, yönetici başına 5 dakikada 5 deneme ile sınırlıdır.
   Başarısız denemeler loglanır; kodun kendisi loglanmaz.
7. **Son çare.** Tüm cihazlarını ve kurtarma kodlarını kaybeden sahip (owner) için çözüm,
   operatörün sunucuda SQL ile `admin_totp` satırını silmesidir (infra/README). Bu işlem bir
   sonraki girişte yeniden kurulumu açar.

## Sonuçlar

- (+) Gmail, Workspace ve Entra'da aynı güvence: politika değişikliği iki faktör ister.
- (+) Yeni dış servis yok. TOTP `node:crypto` ile yazıldı. QR kod tarayıcıda çiziliyor
  (`uqr`, bağımlılığı yok; SVG `rect` olarak React ile, HTML enjeksiyonu yok).
- (−) TOFU riski: Çalınmış bir oturum çerezi, sahibi henüz TOTP kurmadıysa, ilk 15 dakika
  içinde TOTP kurabilir. Kurulum denetim kaydına yazılır (`mfa.enroll`).
- (−) WebAuthn/passkey daha güçlüdür; Faz 2'de eklenebilir.
