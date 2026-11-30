# ADR-0006: Konsol kimlik doğrulaması (OIDC, oturum, davet, MFA)

- Durum: Kabul edildi (MFA seçeneği 2026-11-24'te belirlendi; seçim kullanıcı tarafından Claude'a bırakıldı)
- Tarih: 2026-11-24

## Bağlam

PRD F8 ve SECURITY.md §3: konsola Microsoft Entra ID veya Google ile OIDC girişi; roller
`owner`, `admin`, `viewer`; HttpOnly + Secure + SameSite=Strict çerez, 8 saat; yönetici
işlemleri için OIDC `amr` içinde `mfa` zorunlu.

## Karar

1. **Sunucu tarafı OIDC istemcisi (BFF).** API, yetkilendirme kodu + PKCE (S256) akışını
   `openid-client` ile yürütür. Token'lar tarayıcıya hiç gitmez. `state`, `nonce` ve PKCE
   doğrulayıcısı, AES-256-GCM ile mühürlenmiş 10 dakikalık bir `__Host-sbg_oidc` çerezinde
   (SameSite=Lax, IdP dönüşü için) tutulur. Anahtar, sunucu anahtarından HKDF ile türetilir.
2. **Sunucu tarafı oturum.** `__Host-sbg_session` 256 bit rastgele değerdir. Veritabanında
   sadece SHA-256 özeti tutulur (`console_sessions`, RLS). Oturum 8 saat sonra mutlak olarak
   biter. Her istekte rol yeniden okunur; rol değişikliği veya yöneticinin silinmesi hemen
   etkili olur. Çıkış oturumu iptal eder.
3. **Kimlik = (issuer, sub).** `sub` yalnızca bir issuer içinde benzersizdir. Yönetici önce
   **davet** olarak eklenir (issuer + e-posta + rol, `sub` boş). İlk girişte e-posta
   eşleşirse `sub` bağlanır; sonraki girişler sadece `sub` ile eşleşir. E-posta yalnızca
   sağlayıcı ona kefil olduğunda kabul edilir:
   - Google'da `email_verified=true` olmalıdır.
   - Entra'da issuer **tek kiracılı** olmalıdır. Bu durumda e-postayı/UPN'i müşterinin kendi
     dizini yönetir. `common` ve `organizations` adresleri yapılandırmada reddedilir
     (nOAuth tipi e-posta sahteciliği).
   - v1'de bir kimlik yalnızca tek bir kiracıya aittir. (ADR-0023 ile kalktı: aynı kimlik her
     kiracıda ayrı yönetici satırıyla birden çok kiracıya üye olabilir.)
4. **Kiracı bilinmeden yapılan sorgular**, cihaz akışındaki gibi dar kapsamlı
   SECURITY DEFINER fonksiyonlarıyla yapılır: `admin_login_lookup` ve
   `console_session_lookup`. Kiracı belli olduktan sonra her şey `withTenant` ile ve RLS
   altında çalışır.
5. **RBAC + CSRF.** Her konsol ucu tek bir izin bildirir (`apps/api/src/auth/rbac.ts`).
   Durum değiştiren istekler iki koşulu birlikte sağlamalıdır:
   - `Origin` tam olarak konsol kökeni olmalı ve `Sec-Fetch-Site` (varsa) `same-origin` olmalıdır;
   - SameSite=Strict çerez taşınmalıdır.
6. **MFA:** `policy:write` ve `admins:manage` izinleri MFA ile açılmış bir oturum gerektirir.
   Bir oturum iki durumda MFA'lı sayılır:
   - ID token `amr` içinde `mfa` taşıyorsa;
   - operatör o sağlayıcı için `SBG_OIDC_<ENTRA|GOOGLE>_MFA_ENFORCED=true` ayarlamışsa. Bu ayar
     "MFA'yı kimlik sağlayıcı zorunlu kılıyor" beyanıdır (Entra Koşullu Erişim, Google
     2 Adımlı Doğrulama zorunluluğu).

   Ayar varsayılan olarak kapalıdır; kapalıyken `amr`'siz girişler salt okumadır.
   MFA'nın kaynağı denetim kaydına yazılır (`mfa:amr` / `mfa:idp_policy`).

## Sonuçlar

- (+) Tarayıcıda token yok, oturum iptal edilebilir, kiracı yalıtımı RLS ile korunuyor.
- (+) Yönetici eklemek için `sub` bilmek gerekmez; e-posta davetiyle başlanır.
- (−) **MFA seçimi (karar verildi):**
  - Google ID token'larında `amr` talebi yoktur.
  - Entra v2 ID token'larında da `amr` varsayılan olarak gelmeyebilir.
  - Kural 6 olduğu gibi uygulanırsa, gerçek sağlayıcılarla politika değiştirilemeyebilir.
  - Seçenekler:
    - (a) Sağlayıcı başına "MFA IdP tarafında zorunlu" bayrağı (Entra Koşullu Erişim /
      Google Workspace 2SV politikasına güvenmek).
    - (b) Entra için `acrs`/`amr` talebini zorunlu kılmak, Google'ı salt okuma ile sınırlamak.
    - (c) Konsolda ek bir TOTP/WebAuthn adımı.
  - **Seçilen: (a).** Gerekçe: Kurumlar MFA'yı zaten kimlik sağlayıcıda zorunlu kılıyor.
    Konsolda ikinci bir faktör kurmak (c) bu aşamada büyük iş ve kullanıcıya ek sürtünme
    demek. (b) ise Google müşterilerini yazma yetkisinden mahrum bırakırdı.
  - Varsayılan güvenlidir (bayrak kapalı = `amr` zorunlu). Bayrak bir operatör beyanıdır ve
    yanlış beyanda MFA garantisi kaybolur. Bu nedenle kaynak denetim kaydına yazılır.
  - (c) yüksek güvence isteyen müşteriler için Faz 2'de yeniden değerlendirilebilir.
- (−) Bilinen sınır: aynı e-posta, aynı issuer altında yalnızca bir kiracıya davet edilebilir
  (MSSP çoklu kiracı Faz 2; ADR-0023 ile çözüldü).
