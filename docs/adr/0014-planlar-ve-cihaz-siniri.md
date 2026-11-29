# ADR-0014: Planlar, cihaz sınırı ve deneme süresi

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-25)
- Tarih: 2026-11-25

## Bağlam

Ürün satışa çıkacak. Chrome Web Store ve Edge Add-ons ödeme almıyor (Chrome Web Store ödemeleri
2020–2021'de kaldırıldı), bu yüzden eklenti mağazada ücretsiz yayınlanır ve ücret konsol/API
hizmeti için kurum başına abonelikle alınır. Eklenti kayıt anahtarı olmadan sunucuya olay
gönderemez ve politika alamaz; yine de cihazda `DEFAULT_POLICY` ile korur (fail-open).

Şu an API bir kiracıya sınırsız cihaz kaydettiriyor, kiracının planı veya bitiş tarihi yok ve
konsolda cihaz iptali (revoke) yok. Satış için kiracı başına bir plan, cihaz sınırı ve süre
gerekir.

Kısıtlar:
- Fail-open: sınır hiçbir zaman çalışan bir cihazın korumasını kapatmaz.
- Eklentiye yeni izin, yeni ağ çağrısı veya yeni olay alanı eklenmez.
- Plan bilgisi kiracı yöneticisinin değiştirebileceği bir yerde durmaz (kendi kendine sınır
  yükseltme olmasın).

## Karar

### 1. Veri modeli

Yeni tablo `tenant_plans` (kiracı başına tek satır, RLS'li):

| Alan | Tür | Not |
| --- | --- | --- |
| `tenant_id` | uuid PK | `tenants.id` |
| `plan` | `'trial' \| 'standard' \| 'enterprise'` | |
| `seat_limit` | int, 1–100000 | etkin cihaz sınırı |
| `starts_at`, `ends_at` | timestamptz | `ends_at` dahil değil |
| `updated_at` | timestamptz | |

Uygulama rolü (`sbg_app`) bu tabloyu **yalnızca okur**. Yazma, sahip bağlantısıyla çalışan
operatör komutlarıyla yapılır (`dist/admin.js`):

- `tenant:create "<ad>" [--trial]`: kiracıyı açar; plansız (sınırsız), `--trial` ile deneme planıyla
  (2026-11-29 ekine bakın).
- `plan:set <tenantId> <trial|standard|enterprise> <cihaz> <YYYY-AA-GG>`: plan verilen günün
  sonunda (İstanbul saati) biter.
- `plan:clear <tenantId>`: planı kaldırır (sınırsız). `plan:show <tenantId>`: durum ve etkin
  cihaz sayısı.

Konsolda veya API'de plan değiştiren uç yoktur. Her değişiklik `plan.update` denetim kaydı olarak
yazılır (aktör: `operator`; hedef `standard:250:2027-12-01`, `trial:25` veya `unlimited`).

Planı olmayan kiracı (mevcut kurulumlar, kendi sunucusunda çalışanlar) **sınırsız** sayılır;
böylece bu değişiklik mevcut kurulumları bozmaz.

### 2. Etkin cihaz sayımı

Etkin cihaz = iptal edilmemiş ve son 30 gün içinde görülmüş cihaz (hiç görülmediyse kayıt
zamanı). Böylece yeniden kurulan tarayıcılar ve emekli bilgisayarlar zamanla kendiliğinden
düşer. Sayım `deviceHealth` ile aynı yerde, `@sbg/contracts` içinde tek sabitle tanımlanır.

Konsola **cihaz iptali** eklenir (Cihazlar sekmesi, `devices:write`, yalnızca `owner`/`admin`,
MFA, `device.revoke` denetim kaydı). İptal edilen cihazın imzası artık kabul edilmez (401);
eklenti cihazda son aldığı politikayla korumaya devam eder ama raporlamaz. Yeniden kaydolması için
eklentinin yeniden kurulması gerekir (kayıt anahtarı sızdıysa `token:revoke`).

### 3. Sınırın uygulanması: yalnızca kayıt anında

- `POST /api/v1/enroll`: etkin cihaz sayısı `seat_limit` değerine ulaştıysa **403
  `seat_limit_reached`**. Sayım ve ekleme aynı işlemde, kiracı satırı kilitlenerek yapılır
  (eşzamanlı kayıtlarda sınır aşılmasın; `pg_advisory_xact_lock`).
- Zaten kayıtlı cihazlar hiçbir durumda kesilmez: politika, olay ve kalp atışı uçları sınıra
  bakmaz.
- Reddedilen eklenti cihazda varsayılan politikayla korumaya devam eder ve mevcut geri çekilme
  aralığıyla yeniden dener. Yer açılınca (iptal veya 30 gün) kendiliğinden kaydolur.
- **Tolerans:** sınırın %10 üstüne kadar (en az 2 cihaz) kayıt kabul edilir, konsolda uyarı
  gösterilir. Toplu dağıtımda birkaç fazla cihazın korumasız kalmasını önler.

### 4. Deneme süresi ve sürenin bitmesi

- Yeni kiracı **deneme** planıyla başlar: **30 gün, 25 cihaz**.
- `ends_at` geçtikten sonra **14 gün ek süre**: her şey çalışır, konsolda kırmızı bant.
- Ek süre de bitince:
  - Yeni kayıt reddedilir (403 `plan_expired`).
  - Konsol **salt okunur** olur: politika kaydı, rapor ve KVKK paketi indirme kapanır; olaylar,
    cihazlar ve denetim kaydı görülebilir.
  - Kayıtlı cihazlar **son politikayla korumaya devam eder** ve olay göndermeye devam eder
    (veri kaybı olmasın, yenileme anında rapor eksiksiz olsun). 90 günlük saklama süresi aynen
    işler.
  - Hiçbir veri silinmez. Kiracı silme ayrı, açık bir talep işidir.

### 5. Özellik kısıtlaması yok (v1)

Planlar yalnızca cihaz sayısı ve süre ile ayrılır; tüm korumalar her planda açıktır. Koruma
kapatmak güvenlik ürünü için kötü bir satış sinyalidir ve test yüzeyini büyütür.

### 6. Konsol

- Cihazlar sekmesinin üstünde: "Plan: Standart · 212 / 250 etkin cihaz · Bitiş 01.12.2027".
- %90'da sarı, sınırda ve süre bitince kırmızı bant (tüm sekmelerde). Metinler TR/EN.
- Yeni uç `GET /api/v1/console/plan` (`devices:read`, tüm roller): plan, sınır, etkin sayı,
  tarihler, durum (`active` | `grace` | `expired` | `unlimited`).

### 7. Ödeme ve faturalama: bu ADR'nin dışında

v1'de satış ve tahsilat elle yapılır (teklif, fatura, havale veya ödeme bağlantısı); plan,
operatör komutuyla güncellenir. Yerel ödeme sağlayıcısıyla (iyzico/PayTR) otomatik abonelik,
API'ye yeni bir dış ağ çağrısı ve webhook ekler; ayrı bir ADR gerektirir.

## Kullanıcı kararları (2026-11-25)

1. Deneme: 30 gün, 25 cihaz; kredi kartı istenmez, operatör kiracıyı oluşturunca başlar.
2. Planlar yalnızca cihaz sayısı ve süreyle ayrılır; özellik kısıtlaması yok.
3. Sınırın %10 üstüne (en az 2 cihaz) tolerans.
4. Şimdilik yalnızca barındırılan hizmet (SaaS). Müşterinin kendi sunucusunda kurulum ve imzalı
   lisans dosyası, gerekirse ayrı bir ADR ile gelir.
5. Süre ve ek süre bitince konsol salt okunur; cihazlar korumaya ve olay göndermeye devam eder.

## Sonuçlar

- Eklentide değişiklik yok: yeni izin, ağ çağrısı veya olay alanı yok. Yalnızca kayıt hatası
  kodları (`seat_limit_reached`, `plan_expired`) loglanır, kullanıcıya kart gösterilmez.
- Yeni migrasyon (`tenant_plans`, cihaz iptal sütunu kullanımı), yeni operatör komutu, iki yeni
  konsol ucu (`GET /console/plan`, cihaz iptali) ve rol matrisinde `devices:write`.
- Testler: sınır ve tolerans, eşzamanlı kayıt yarışı, ek süre ve süre bitimi geçişleri, planı
  olmayan kiracının sınırsız kalması, `sbg_app` rolünün plan yazamaması (PostgreSQL), konsolun
  salt okunur modda politika kaydı ve rapor indirmeye 403 `plan_expired` dönmesi.
- PRD'ye "Planlar ve lisans" bölümü, ROADMAP'e yeni madde eklenir (kabul sonrası).

## Ek (2026-11-25): koltuk = kullanıcı

Kullanıcı kararıyla koltuk **cihaz değil kullanıcı** olarak sayılır (§2 ve §3 buna göre okunur):

- Koltuk: kiracının etkin cihazlarındaki (iptal edilmemiş, son 30 günde görülmüş) farklı e-posta
  adresi, büyük/küçük harf duyarsız. E-postası olmayan her etkin cihaz ayrı koltuktur.
- Tanım tek yerde: SQL `tenant_active_seats` ve `tenant_user_has_seat` (migrasyon 0008); TypeScript
  karşılığı `activeSeats` (`@sbg/contracts`, sahte depo ve testler için).
- Kayıt: e-postası zaten koltuk tutan bir kullanıcının yeni tarayıcısı, sınır dolu olsa da kabul
  edilir. Yeni kullanıcı veya e-postasız cihaz, koltuk sayısı tolerans dahil üst sınıra ulaştıysa
  403 `seat_limit_reached` alır.
- Konsol ve operatör komutu "etkin cihaz" yerine "kullanıcı" gösterir.


## Ek (2026-11-29): açık kaynak, kendi kurulumu sınırsız

Depo AGPL-3.0 ile herkese açılıyor (kullanıcı kararı). Kendi sunucusunu kuran kurum ücretsiz ve
sınırsız kullanabilmeli:

- `tenant:create "<ad>"` artık plan satırı yazmaz: kiracı sınırsızdır, süre ve kullanıcı sınırı yoktur.
- Deneme yalnızca barındırılan hizmette, operatörün bilinçli seçimiyle açılır:
  `tenant:create "<ad>" --trial` (30 gün, 25 kullanıcı; §1).
- Plan, sınır ve salt okunur konsol mekanizması değişmedi; yalnızca varsayılan değişti.
