# ADR-0023: MSSP çoklu kiracı konsolu (kiracı değiştirici + müşteri özeti)

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-30: kiracı değiştirici + müşteri özeti)
- Tarih: 2026-11-30
- İlgili: ADR-0006 (konsol OIDC), ADR-0007 (TOTP), ADR-0014 (planlar), ADR-0021 (SIEM; SECURITY DEFINER deseni)

## Bağlam

Yönetilen güvenlik hizmeti sağlayıcıları (MSSP) ve bilgi işlem hizmeti veren firmalar birden çok
müşteri kurumunu yönetir. ADR-0006'da bir OIDC kimliği yalnızca **bir** kiracıya aitti
(`admins (oidc_issuer, oidc_sub)` ve `admins (oidc_issuer, lower(email))` genel tekil dizinleri).
Aynı e-posta aynı sağlayıcıyla ikinci bir kuruma davet bile edilemiyordu. Sağlayıcı personeli her
müşteri için ayrı hesap açmak zorundaydı.

Kullanıcı kararı: bir MSSP kullanıcısı birden çok müşteri kiracısını **tek konsoldan** yönetir:
başlıkta bir **kiracı değiştirici** ve bir **müşteri özeti** sayfası olur. Kiracı yalıtımı (RLS)
bugünkü kadar sıkı kalır.

## Karar

### 1. Yeni süper kullanıcı yok; üyelik = her kiracıda ayrı yönetici satırı

- Bir kişi kiracılar arasında **yalnızca** her kiracıdaki `admins` satırının aynı doğrulanmış OIDC
  kimliğine bağlı olmasıyla ilişkilenir: `(oidc_issuer, oidc_sub)`. Bu, ilk girişten sonra saklanan
  ve kod tabanındaki en güçlü kararlı tanımlayıcıdır (e-posta değişebilir, `sub` değişmez).
- Her kiracıdaki satırın **kendi rolü** ve **kendi TOTP'si** (ADR-0007) vardır. Bir kiracıdaki
  sahiplik başka bir kiracıda hiçbir yetki vermez.
- Erişim vermek bugünkü gibidir: müşteri kiracısına (operatör CLI'si ile) sağlayıcı personelinin
  e-postası, aynı giriş sağlayıcısı (issuer) için davet edilir. Kiracılar arası rol, grup veya
  "tüm müşterileri gör" yetkisi yoktur.
- Tekillik kiracı başına olur (0010): `admins (tenant_id, oidc_issuer, oidc_sub)` ve
  `admins (tenant_id, oidc_issuer, lower(email))`. Aynı kiracıya aynı e-posta iki kez davet
  edilemez; farklı kiracılara edilebilir.

### 2. Giriş

- `admin_login_lookup` (yeniden tanımlandı): sağlayıcının kefil olduğu e-postayla bekleyen
  **tüm** davetleri bağlar (kimliğin zaten bağlı olduğu kiracılar hariç), sonra **tek** bir satır
  döndürür: en son kullanılanı (`last_login_at`; kiracı değiştirme de günceller). Tek kiracılı bir
  yönetici için davranış aynıdır.
- Girişten sonra gelen yeni bir davet, bir sonraki girişte üyelik olur (davet yalnızca taze bir
  ID token e-postasıyla bağlanır; mevcut oturum davet bağlayamaz).

### 3. Üyelik sorgusu: `console_memberships(oturum özeti)`

- SECURITY DEFINER, `search_path` sabit, `REVOKE ALL FROM PUBLIC`, yalnızca `sbg_app` çalıştırır;
  `packages/db/test/migrations.test.ts` listesinde.
- Girdi **canlı bir konsol oturumunun SHA-256 özeti**dir; serbest kimlik veya kiracı parametresi
  yoktur. Kimlik fonksiyonun içinde oturumdan türetilir. İptal edilmiş, süresi dolmuş veya bilinmeyen
  bir özet hiçbir şey döndürmez. Başka bir kimliğin üyelikleri ancak o kişinin oturum çerezini
  çalarak görülebilir; bu da zaten o kişinin oturumudur.
- Dönen: `(admin_id, tenant_id, tenant_name, role)`, en fazla 100 satır. Bekleyen davetler üyelik
  değildir. Kiracı kimliği API'den tarayıcıya hiç gönderilmez; konsol üyelikleri **yönetici
  kimliğiyle** (`adminId`) tanır. (ADR-0024: yalnızca Dağıtım sayfası, oturumun **kendi** kiracısının
  kimliğini dağıtım için sahip/yöneticiye gösterir; başka kiracıların kimlikleri dönmez.)

### 4. Kiracı değiştirme: `POST /api/v1/console/session/switch`

- Gövde `{ adminId }` (`.strict()`; `tenantId` 400). Kural 7: kiracı kimliği istekten okunmaz,
  hedef kiracı `console_memberships` satırından gelir.
- Sıra: Origin kontrolü (diğer durum değiştiren konsol çağrıları gibi) → oturum → üyelikler →
  kişi başına hız sınırı (dakikada 10; anahtar kimliğin en küçük yönetici kimliği, değiştirmeyle
  sıfırlanmaz) → hedef.
- `adminId` başka bir kimliğe aitse veya hiç yoksa **aynı** 404 `not_found` döner; varlığı
  sızmaz. Kendi üyeliğine geçmek 409.
- Başarıda **yeni** bir oturum belirteci üretilir (giriş ile aynı çerez öznitelikleri:
  `__Host-sbg_session`, HttpOnly, Secure, SameSite=Strict, Path=/), eski oturum iptal edilir.
  Oturum sabitleme mümkün değildir; eski çerezle ikinci bir değiştirme 401 alır.
- Yeni oturum, eski oturumun **giriş zamanını** (`created_at`) ve **mutlak bitişini**
  (`expires_at`) korur: kiracı değiştirmek oturumu uzatmaz ve TOTP kurulumunun "girişten sonra
  15 dk" penceresini (ADR-0007) yeniden açmaz. `Max-Age` kalan süredir.
- **MFA taşınmaz**, yalnızca hedef kiracıda girişte de verilecek olan kısmı taşınır: oturumlara
  `idp_mfa` sütunu eklendi (girişte IdP'nin `amr` değeri veya operatörün "MFA IdP'de zorunlu"
  beyanı). Aynı kimlik aynı girişle hedef kiracıya girse de bu değeri alırdı; bu yüzden yeni
  oturumda `mfa = idp_mfa` olur. Kaynak kiracıdaki **TOTP adım yükseltmesi taşınmaz**; hedef
  kiracıda MFA gerektiren yazmalar o kiracıdaki yönetici satırının TOTP'si ile doğrulanır. Göç
  öncesi oturumlar `idp_mfa = false` sayılır (güvenli varsayılan).
- Uygulama iki ayrı `withTenant` işlemidir, her biri kendi RLS bağlamında: önce kaynakta eski
  oturum iptal + `session.switch_out` denetim kaydı, sonra hedefte yeni oturum + `last_login_at` +
  `session.switch_in`. İkinci adım başarısız olursa kişi oturumsuz kalır (fail-closed), asla iki
  oturumlu değil. Ayrı bir "değiştir" SECURITY DEFINER fonksiyonu yazılmadı: yazma yetkisi
  RLS altında kalsın diye.
- Denetim kayıtlarında hedef alanı boştur (`switch_in`'de IdP MFA varsa `mfa:idp`). Kaynak
  kiracının yöneticileri (izleyici rolü dahil denetim kaydını okur) kişinin **hangi başka**
  müşterileri yönettiğini öğrenmez. Sır, belirteç veya özet yazılmaz.
- Plan durumu hedef kiracıya göre işler: süresi dolmuş bir kiracıya geçilebilir, konsol orada
  salt okunurdur (ADR-0014).

### 5. Müşteri özeti: `GET /api/v1/console/mssp/overview`

- Kimliğin her üyeliği için yalnızca toplamlar: kiracı adı, o kiracıdaki rol, plan durumu ve adı,
  kullanıcı sınırı, aktif kullanıcı (koltuk) sayısı (`tenant_active_seats`, plan/koltuk mantığıyla
  aynı tanım), son 7 günün olay sayıları türe göre, son olay zamanı. Tatbikat (`drill`, ADR-0013)
  ve kalp atışı (`heartbeat`) sayılmaz. Olay, cihaz, kullanıcı e-postası veya kimlik yoktur.
- **En az yetki seçeneği** seçildi: toplamları döndüren yeni bir SECURITY DEFINER fonksiyonu yerine
  her üyelik için ayrı bir `withTenant` sorgusu çalışır (kiracı kimliği üyelik satırından). Olaylar
  ve cihazlar böylece yalnızca RLS altında okunur; tanımlayıcı fonksiyon olay tablosuna erişmez.
- Satır, o kiracıdaki rol `events:read` ve `devices:read` izinlerine sahipse doldurulur (bugün tüm
  roller; izleyici de görür), değilse `summary: null`.
- Her istek üyelik sayısı kadar işlem açtığı için kişi başına dakikada 20 istek sınırı vardır.

### 6. Konsol arayüzü

- `GET /api/v1/console/session/tenants` üyelikleri döndürür (`adminId`, kiracı adı, rol, `current`).
- Başlıktaki **kiracı değiştirici** ve **Müşteriler** sekmesi yalnızca **2 veya daha fazla**
  üyelikte görünür. Değiştirince oturum, plan ve tüm sayfalar hedef kiracı için yeniden yüklenir.
- Müşteriler sayfası siyah/gri/beyaz tablo, her satırda "Bu kuruma geç" düğmesi. Kiracı adları
  düz metin olarak çizilir (kiracı adı müşterinin yazdığı bir değer sayılır). Metinler TR/EN.

## Değerlendirilen seçenekler

- **Kiracılar arası "MSSP" rolü / sağlayıcı kiracısı:** reddedildi. Yeni bir süper kullanıcı ve
  RLS dışında bir yetki yolu demekti; müşteri erişimi kendi davetini yönetemezdi.
- **İstekte kiracı kimliği (başlık veya parametre):** reddedildi (kural 7).
- **Toplamları döndüren SECURITY DEFINER:** reddedildi; aynı sonuç RLS altında elde ediliyor.
- **Tek oturumda kiracı değiştirmek (oturum satırını güncellemek):** reddedildi; yeni belirteç
  oturum sabitlemeyi ve iptal edilmiş belirteçlerin tekrar kullanımını kapatıyor.

## Sonuçlar

- (+) RLS politikaları değişmedi; tüm kiracı verisi yine yalnızca `withTenant` ile okunur.
- (+) Müşteri erişimi davetle verir ve geri alır (`admins` satırını silmek o kiracıdaki üyeliği ve
  oturumu anında bitirir).
- (+) Her kiracıda rol ve TOTP ayrıdır; bir kiracıdaki yükseltme diğerinde yazma yetkisi vermez.
- (−) Bir kimliğin bütün kiracıları tek bir IdP hesabına bağlıdır: o hesabın ele geçirilmesi tüm
  müşterilere erişim demektir. Sağlayıcı personeli için IdP'de MFA zorunlu tutulmalı ve
  hassas kiracılarda TOTP kurulmalıdır (`docs/DEPLOYMENT.md` §1.2).
- (−) Tüm üyeliklerin aynı giriş sağlayıcısı (issuer) ile davet edilmesi gerekir; farklı issuer
  farklı kimliktir.
- (−) Girişten sonra eklenen davet, bir sonraki girişte görünür.
- ADR-0006'daki "v1'de bir kimlik yalnızca tek bir kiracıya aittir" sınırı bu ADR ile kalktı.
