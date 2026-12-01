# ADR-0024: Konsoldan yönetici ve kayıt jetonu yönetimi

- Durum: Kabul edildi (yol haritası F2-20, 2026-12-01)
- Tarih: 2026-12-01
- İlgili: ADR-0006 (konsol OIDC, davet), ADR-0007 (TOTP), ADR-0014 (planlar), ADR-0023 (MSSP, kiracı başına yönetici satırı)

## Bağlam

Konsol yöneticileri ve cihaz kayıt jetonları bugüne kadar yalnızca sunucudaki operatör CLI'si ile
yönetilebiliyordu (`apps/api/src/cli/admin.ts`: `admin:invite`, `admin:list`, `token:create`,
`token:revoke`). Kendi sunucusunu kuran bir şirket, ilk sahipten sonra her yeni yönetici, ayrılan
her çalışan ve her yeni dağıtım jetonu için sunucuya SSH ile girmek zorundaydı. CLI, sahip
(owner) bağlantısıyla RLS'yi atlayarak çalışır; günlük işler için bu gereğinden fazla yetkidir.

Hedef: ilk sahip CLI ile oluşturulduktan sonra kurum her şeyi konsoldan yönetebilsin. CLI kurtarma
yolu (kilitlenme, ilk kurulum) olarak kalır.

## Karar

### 1. İzinler

| İzin | Roller | MFA | Kapsam |
| --- | --- | --- | --- |
| `admins:read` (yeni) | owner, admin | hayır | Yönetici listesi: e-posta, sağlayıcı, rol, durum, 2FA, son giriş |
| `admins:manage` (vardı) | owner | evet | Davet, rol değiştirme, kaldırma |
| `tokens:read` (yeni) | owner, admin | hayır | Jeton listesi ve dağıtım değerleri (`tenantId`, `apiBaseUrl`) |
| `tokens:write` (yeni) | owner, admin | evet | Jeton oluşturma ve iptal |

- **İzleyici (viewer) yönetici listesini görmez:** liste diğer yöneticilerin e-postalarını ve 2FA
  durumunu içerir; saldırı yüzeyi bilgisi olarak sahip/yönetici ile sınırlandı.
- **Yönetici yönetimi yalnızca sahipte kalır** (ADR-0006): bir yönetici kendisinden yüksek bir rolü
  veremez, bir sahibi düşüremez.
- **`devices:write` yeniden kullanılmadı, ayrı `tokens:write` eklendi.** Cihaz iptali bir koltuğu
  boşaltır ve yetkiyi daraltır; jeton oluşturmak ise kuruma yeni cihaz kaydetme hakkı dağıtır
  (sızan jetonla sahte cihaz kaydı, `docs/DEPLOYMENT.md` §7). İki işlemin riski farklıdır ve
  ileride farklı rollere verilebilmeleri gerekir. Bugün roller aynıdır (owner, admin) ve
  `tokens:write` `MFA_REQUIRED` listesindedir.

### 2. Uçlar

Hepsi oturum + RBAC; yazmalar ayrıca Origin kontrolü (`requireSameOrigin`), MFA ve yönetici başına
hız sınırı (dakikada 20 yazma, `manageWritesPerMinute`). Gövdeler `.strict()` Zod şemalarıdır
(`packages/contracts/src/manage.ts`); gövdede veya sorguda `tenantId` 400 alır (kural 7). Kiracı
her zaman oturumdan gelir.

- `GET /api/v1/console/admins` → yöneticiler (en fazla 500) ve **bu sunucuda tanımlı giriş
  sağlayıcıları** (yalnızca kimlikler: `google`, `entra`, `generic`; sır yok). Satırda `provider`,
  satırın issuer'ı bu sunucuda tanımlı değilse `other` olur.
- `POST /api/v1/console/admins` `{ email, provider, role }` → 201. E-posta sıkı doğrulanır (tek
  adres, görünen ad / boşluk / virgül yok, en fazla 254 karakter) ve küçük harfe çevrilir.
  Sağlayıcı bu sunucuda tanımlı değilse 400 (öyle bir davetle asla giriş yapılamazdı). Aynı
  kiracıda aynı issuer + e-posta 409 (`admins_invite_idx`, ADR-0023).
- `POST /api/v1/console/admins/:id/role` `{ role }` → 204.
- `POST /api/v1/console/admins/:id/remove` `{}` → 204. Bekleyen daveti iptal etmek de budur.
- `GET /api/v1/console/enrollment-tokens` → `{ deployment: { tenantId, apiBaseUrl }, tokens }`.
  Jeton başına kimlik, oluşturma, bitiş, iptal zamanı ve **o jetonla kaydolmuş cihaz sayısı**
  (iptal edilmiş cihazlar dahil). Jeton veya özeti asla dönmez. En yeni önce, en fazla 200.
- `POST /api/v1/console/enrollment-tokens` `{ days? }` (1–365, varsayılan 90) → 201
  `{ tokenId, token, expiresAt, deployment }`. Jeton CLI ile **aynı fonksiyonla** üretilir
  (`apps/api/src/lib/enrollment-token.ts`: 32 rastgele bayt, base64url; yalnızca SHA-256 saklanır).
- `POST /api/v1/console/enrollment-tokens/:id/revoke` `{}` → 204; zaten iptal 409. Kayıtlı
  cihazlar kendi cihaz anahtarlarıyla çalışmaya devam eder (CLI ile aynı).

Yönetici ve jeton kimlikleri yol parametresidir; her sorgu `withTenant` içinde ve ayrıca
`tenant_id = $1` ile çalışır. Başka kiracının kimliği ile bilinmeyen kimlik **aynı 404**'ü alır.

### 3. Kilitlenmeye karşı korumalar

- **Kendine dokunma yok:** sahip kendi rolünü değiştiremez, kendini kaldıramaz (409
  `self_change`). Kişi kendini yanlışlıkla dışarıda bırakamaz; gerekirse CLI kullanılır.
- **Son sahip:** rol değişikliği ve kaldırma tek işlemde (`withTenant`) şu sırayla çalışır:
  1. Kiracının **tüm sahip satırları** `SELECT … FOR UPDATE` ile, `id` sırasıyla kilitlenir (iki
     işlem aynı sırayla kilitlediği için kilitlenme/deadlock olmaz).
  2. İşlemi yapan kişinin **hâlâ sahip** olduğu bu kilitli kümede yeniden kontrol edilir; değilse
     403. İstek başındaki oturum kontrolü bu yarışı göremez.
  3. Hedef satır kilitlenir; yoksa 404.
  4. Hedef sahipse ve kalan sahip olmayacaksa 409 `last_owner`.

  READ COMMITTED'da beklemeden sonra kilitli satırlar yeniden değerlendirilir. İki sahip aynı anda
  birbirini düşürmeye veya kaldırmaya çalışırsa ilki kazanır, ikincisi "artık sahip değil" (403)
  alır; kiracıda her zaman bir sahip kalır (PostgreSQL entegrasyon testi). Sahip satırlarını
  kilitlemek için `tenants` üzerinde `FOR UPDATE` kullanılamadı: `sbg_app`'in `tenants` üzerinde
  UPDATE yetkisi yok ve olmamalı. Kendine dokunma yasağı yüzünden 4. adım API üzerinden normalde
  tetiklenemez; ileride değişecek kurallara karşı ikinci savunma olarak bırakıldı.

### 4. Oturumlar ve ikinci faktör

- Rol değişikliği (düşürme **ve** yükseltme) hedefin bu kiracıdaki tüm konsol oturumlarını hemen
  iptal eder. Oturum araması rolü her istekte zaten yeniden okur (ADR-0006); iptal ayrıca açık
  sayfaların eski yetkiyle devam etmesini ve yükseltilen rolün eski bir MFA adım yükseltmesine
  dayanmasını engeller. Kişi yeni rolüyle yeniden giriş yapar.
- Kaldırma: oturumlar iptal edilir, `admin_totp` ve `admin_recovery_codes` satırları silinir,
  sonra `admins` satırı silinir (yabancı anahtarlar da zincirleme siler; açık silme niyeti şemadan
  bağımsız tutar).
- **ADR-0023 korunur:** yönetici satırları kiracı başınadır. Bir MSSP personelinin bir kiracıdaki
  satırı kaldırıldığında veya rolü değiştiğinde, aynı kimliğin diğer kiracılardaki satırları,
  TOTP'leri ve oturumları değişmez (birim ve entegrasyon testi).

### 5. Plan (ADR-0014)

- **Jeton oluşturma** yazılabilir plan ister (süre ve ek süre bitmişse 403 `plan_expired`): yeni
  jeton yeni kayıt demektir.
- **Jeton iptali ve yönetici yönetimi plan bitince de çalışır.** Ayrılan bir çalışanı çıkarmak ve
  sızan bir jetonu iptal etmek güvenlik işlemidir; ücretli bir özellik değildir.

### 6. Denetim kaydı

Eylem adları CLI ile aynıdır; yapan `admin:<id>`:

| Eylem | Hedef (`target`) |
| --- | --- |
| `admin.invite` | `<adminId>:<rol>` |
| `admin.role_change` | `<adminId>:<eski>-><yeni>` |
| `admin.remove` | `<adminId>:<rol>` |
| `enrollment_token.create` | `<tokenId>` |
| `enrollment_token.revoke` | `<tokenId>` |

E-posta hedefe yazılmaz: denetim kaydını izleyici de okur, yönetici listesini okuyamaz. Jeton ve
özeti hiçbir zaman yazılmaz. Kayıt, değişiklikle aynı işlemdedir (hash zinciri, 0003).

### 7. Jetonun bir kez gösterilmesi ve loglar

- Jeton yalnızca oluşturma yanıtında döner (`cache-control: no-store`). Liste, denetim kaydı ve
  sunucu logu jetonu veya özetini içermez. İstek logu yalnızca yöntem, sorgusuz yol ve korelasyon
  kimliğidir (`apps/api/src/lib/logger.ts`); yanıt gövdeleri loglanmaz. Birim testi logu yakalayıp
  jetonun geçmediğini doğrular.
- Konsol jetonu bir kez gösterir: "bir daha gösterilmez" uyarısı, kopyala düğmeleri ve dolu
  değerler: `tenantId`, `apiBaseUrl` ve `deploy/windows/scanfend-policy.ps1` komut satırı.
  "Kopyaladım" denince jeton bellekten atılır.

### 8. `tenantId`'nin konsolda gösterilmesi

ADR-0023, MSSP uçlarının tarayıcıya kiracı kimliği göndermemesini istemişti (kiracılar arası
üyelik bilgisi sızmasın diye). Dağıtım sayfası ise **yalnızca oturumun kendi kiracısının**
kimliğini, yalnızca `tokens:read` (owner, admin) rolüne gösterir. Bu değer gizli değildir: yönetilen
politikada her cihaza dağıtılır ve kullanıcı `chrome://policy` ile görebilir. Kiracı kimliği yine
hiçbir istekte girdi olarak kabul edilmez (kural 7); başka kiracıların kimlikleri hiçbir uçtan
dönmez. `apiBaseUrl` sunucunun genel kökenidir (`SBG_PUBLIC_URL`, konsol ve API aynı kökende).

### 9. Konsol

- Yeni sekmeler: **Dağıtım** (`/deployment`, `tokens:read`) ve **Yöneticiler** (`/admins`,
  `admins:read`). İzni olmayan rolde sekme görünmez ve istek atılmaz.
- Yöneticiler: tablo (e-posta, giriş sağlayıcısı, rol, durum, 2FA, son giriş); sahip için satırda
  rol seçimi ve kaldırma (iki adımlı onay, tarayıcı diyaloğu yok), davet formu (yalnızca tanımlı
  sağlayıcılar). Kendi satırında işlem yoktur. API'nin hata kodları (`last_owner`, `self_change`,
  `mfa_required`, çakışma) ayrı mesajlarla gösterilir; bunun için konsol hata gövdesindeki kararlı
  kodu okur.
- Dağıtım: `tenantId` ve `apiBaseUrl` (kopyalanabilir), jeton listesi (kısa kimlik = ilk 8
  karakter, tarihler, geçerli/süresi doldu/iptal, cihaz sayısı), geçerlilik günüyle oluşturma.
- Siyah/gri/beyaz (`styles.css` `.manage`), tüm değerler React metni; her yanıt sözleşmeyle parse
  edilir. Metinler TR/EN.

### 10. Veritabanı

Göç gerekmedi. `sbg_app` 0001/0005/0006 ile `admins` (SELECT/INSERT/UPDATE/DELETE),
`enrollment_tokens` (SELECT/INSERT/UPDATE), `console_sessions` (SELECT/INSERT/UPDATE),
`admin_totp` ve `admin_recovery_codes` (DELETE dahil) yetkilerine zaten sahip. Tüm bu tablolarda
`tenant_isolation` politikası komut belirtmeden (`FOR ALL`) `USING` + `WITH CHECK` ile tanımlı;
INSERT/UPDATE/DELETE de kapsanır. Yeni SECURITY DEFINER fonksiyonu yok. Silinen yöneticinin
oturum satırlarını yabancı anahtar zincirlemesi siler (referans eylemleri tablo sahibi olarak
çalışır; `sbg_app`'e `console_sessions` üzerinde DELETE verilmedi).

## Değerlendirilen seçenekler

- **CLI'yi konsoldan çağırmak / sahip bağlantısı:** reddedildi; RLS dışı bir yol olurdu.
- **Yeni SECURITY DEFINER "yönetici değiştir" fonksiyonu:** reddedildi; her şey RLS altında
  mümkün, kilit de `sbg_app` yetkileriyle alınabiliyor.
- **Danışma kilidi (`pg_advisory_xact_lock`) ile son sahip koruması:** çalışırdı; sahip satırlarını
  kilitlemek aynı sonucu ayrı bir kilit anahtarı tanımlamadan verir ve bu satırları değiştiren her
  işlemle (ör. doğrudan SQL ile rol değişikliği) de sıralanır.
- **Yöneticiye kendi rolünü düşürme izni:** reddedildi; tek tıkla kilitlenme riski.
- **Davet e-postası göndermek:** kapsam dışı; sunucu e-posta göndermez (ağ çağrısı ve SMTP sırrı
  eklerdi). Kişiye konsol adresi elle iletilir.
- **`devices:write` ile jetonları yönetmek:** reddedildi (bkz. §1).

## Sonuçlar

- (+) Kendi kurulumunda ilk sahipten sonra günlük yönetim konsoldan; CLI yalnızca ilk kurulum ve
  kurtarma için.
- (+) Tüm yazmalar RLS altında, MFA'lı, Origin kontrollü, hız sınırlı ve denetim kayıtlı.
- (+) Rol değişikliği ve kaldırma anında etkili; son sahip yarışları veritabanı kilidiyle kapalı.
- (−) Davet edilen kişiye haber elle verilir.
- (−) Kişi kendi rolünü konsoldan değiştiremez; tek sahip başka birini sahip yapıp sonra o kişiden
  kendisini düşürmesini isteyebilir veya CLI kullanılır.
- (−) Yönetici listesi 500, jeton listesi 200 satırla sınırlı (sayfalama yok).
