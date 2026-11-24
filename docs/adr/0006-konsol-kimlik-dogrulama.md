# ADR-0006: Konsol kimlik doğrulaması (OIDC, oturum, davet, MFA)

- Durum: Önerildi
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
   - v1'de bir kimlik yalnızca tek bir kiracıya aittir.
4. **Kiracı bilinmeden yapılan sorgular**, cihaz akışındaki gibi dar kapsamlı
   SECURITY DEFINER fonksiyonlarıyla yapılır: `admin_login_lookup` ve
   `console_session_lookup`. Kiracı belli olduktan sonra her şey `withTenant` ile ve RLS
   altında çalışır.
5. **RBAC + CSRF.** Her konsol ucu tek bir izin bildirir (`apps/api/src/auth/rbac.ts`).
   Durum değiştiren istekler iki koşulu birlikte sağlamalıdır:
   - `Origin` tam olarak konsol kökeni olmalı ve `Sec-Fetch-Site` (varsa) `same-origin` olmalıdır;
   - SameSite=Strict çerez taşınmalıdır.
6. **MFA:** `policy:write` ve `admins:manage` izinleri, `amr` içinde `mfa` bulunan bir
   oturum gerektirir.

## Sonuçlar

- (+) Tarayıcıda token yok, oturum iptal edilebilir, kiracı yalıtımı RLS ile korunuyor.
- (+) Yönetici eklemek için `sub` bilmek gerekmez; e-posta davetiyle başlanır.
- (−) **Açık soru (ürün kararı):**
  - Google ID token'larında `amr` talebi yoktur.
  - Entra v2 ID token'larında da `amr` varsayılan olarak gelmeyebilir.
  - Kural 6 olduğu gibi uygulanırsa, gerçek sağlayıcılarla politika değiştirilemeyebilir.
  - Seçenekler:
    - (a) Sağlayıcı başına "MFA IdP tarafında zorunlu" bayrağı (Entra Koşullu Erişim /
      Google Workspace 2SV politikasına güvenmek).
    - (b) Entra için `acrs`/`amr` talebini zorunlu kılmak, Google'ı salt okuma ile sınırlamak.
    - (c) Konsolda ek bir TOTP/WebAuthn adımı.
  - Karar verilene kadar kod kuralı olduğu gibi uygular; MFA'sız oturum salt okumadır.
- (−) Bilinen sınır: aynı e-posta, aynı issuer altında yalnızca bir kiracıya davet edilebilir
  (MSSP çoklu kiracı Faz 2).
