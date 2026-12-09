# Altyapı — tek sunucu kurulumu

ADR-0002 gereği tüm sistem tek bir sanal sunucuda Docker Compose ile çalışır:

| Servis | Görev | Dışarı açık mı |
| --- | --- | --- |
| `caddy` | TLS (Let's Encrypt ya da kurumun kendi sertifikası), `/api/*` → API, `/` → konsol statik dosyaları, güvenlik başlıkları | Evet (80, 443) |
| `api` | Fastify API, `sbg_app` rolüyle bağlanır (tablo sahibi değil, RLS atlanamaz) | Hayır |
| `migrate` | Açılışta migrasyonları sahip rolüyle çalıştırır, `sbg_app` şifresini ayarlar, sonra çıkar | Hayır |
| `postgres` | PostgreSQL 16, veriler `pgdata` biriminde | Hayır |
| `maintenance` | Günlük bakım (bölümler, 90 gün saklama), sahip rolüyle | Hayır |
| `siem-key` | Her açılışta bir kez: SIEM çalışanının anahtarını `SBG_SECRET_KEY`'den türetip `siem_key` birimine yazar, sonra çıkar; ağı yok (ADR-0026) | Hayır |
| `siem` | SIEM teslim çalışanı, `sbg_app` rolüyle; `SBG_SECRET_KEY` taşımaz | Hayır (yalnızca dışarı çıkış) |
| `intel` | Ulusal zararlı bağlantı listesi (ADR-0029), **varsayılan kapalı**: kapalıyken boşta bekler, ağa çıkmaz. `sbg_app` rolüyle; `SBG_SECRET_KEY` taşımaz | Hayır (açıkken yalnızca `siberguvenlik.gov.tr:443` çıkışı) |

## Gereksinimler

- Docker Engine 24+ ve Docker Compose v2
- Sunucuya yönlenmiş bir alan adı (A/AAAA kaydı). Let's Encrypt için 80 ve 443 internetten
  erişilebilir olmalı; değilse kurumun kendi sertifikasını verin (aşağıda)
- Yedek için: `age` (ve isteğe bağlı `rclone`)

## Tek komutla kurulum

```bash
git clone https://github.com/korkmazgozC/scanfend-browserguard.git /opt/sbg && cd /opt/sbg
SBG_OIDC_GOOGLE_CLIENT_ID=… SBG_OIDC_GOOGLE_CLIENT_SECRET=…   sudo -E bash infra/setup.sh --domain guard.ornek.com.tr --email it@ornek.com.tr        --org "Örnek A.Ş." --admin-email it@ornek.com.tr --google
```

Betik sırasıyla: `infra/.env` dosyasını rastgele sırlarla yazar (izin 600; dosya varsa dokunmaz),
konsolu geçici bir Node konteynerinde derler, sistemi başlatır ve HTTPS yanıt verene kadar bekler,
kurumu oluşturur, ilk konsol sahibini davet eder ve `tenantId`, `apiBaseUrl`, `enrollmentToken`
değerlerini **bir kez** ekrana yazar. Eksik değerleri sorar (sırlar ekranda görünmez). Microsoft
için `--entra` ve `SBG_OIDC_ENTRA_ISSUER` / `_CLIENT_ID` / `_CLIENT_SECRET`. Yalnızca `.env`
üretmek için `--env-only`. Betik tekrar çalıştırılabilir; mevcut veriye ve sırlara dokunmaz.

### İnternetten erişilemeyen sunucu: kurumun kendi sertifikası (ADR-0027)

Sunucu yalnızca iç ağdan erişilebiliyorsa Let's Encrypt sertifika veremez. Kendi sertifika
otoritenizden (ör. AD CS) sunucu adı için bir sertifika alın ve kuruluma verin:

```bash
sudo -E bash infra/setup.sh --domain guard.kurum.local --email it@kurum.example \
     --tls-cert /root/guard.crt --tls-key /root/guard.key --org "Kurum" --admin-email it@kurum.example --google
```

- `--tls-cert`: PEM; önce sunucu sertifikası, ardından ara sertifikalar. Sertifika sunucu adını
  **SAN** alanında taşımalı. `--tls-key`: parolasız PEM özel anahtar.
- Betik dosyaları kurmadan önce denetler (anahtar sertifikaya ait mi, ad tutuyor mu, süresi
  dolmuş mu) ve sonunda sunucunun bu sertifikayı sunduğunu doğrular. Dosyalar `infra/tls/` altına
  kopyalanır; anahtarı yalnızca root okur. Bu seçenek `sudo` ile çalıştırılmalıdır.
- **Yenileme:** aynı iki seçenekle betiği yeniden çalıştırın (`sudo bash infra/setup.sh --tls-cert … --tls-key …`).
  Otomatik yenileme yoktur; bitiş tarihini takviminize yazın.
- **Cihazlar** kurum kök sertifikasına güvenmelidir (etki alanındaki cihazlarda AD CS kökü zaten
  dağıtılır). Eklenti geçersiz sertifikayı kabul etmez.
- **Hâlâ gereken internet erişimi:** kurulum sırasında imajların indirilmesi ve konsol girişi için
  API'den Google / Microsoft'a **dışarı doğru** 443. İçeri doğru erişim gerekmez.

**Elle kurulum** (betik yerine):

```bash
cp infra/.env.example infra/.env
# infra/.env içindeki TÜM değerleri değiştir:
#   şifreler:        openssl rand -hex 32
#   SBG_SECRET_KEY:  openssl rand -base64 32
docker compose -f infra/docker-compose.yml up -d --build
```

**Güncelleme:** `git pull` ve ardından `sudo bash infra/setup.sh` (konsolu yeniden derler, imajları
yeniler, migrasyonları çalıştırır).

Compose, `infra/.env` dosyasını otomatik okur. Açılış sırası: `postgres` sağlıklı →
`migrate` başarıyla biter → `api` → `caddy`. Durum kontrolü:

```bash
docker compose -f infra/docker-compose.yml ps
docker compose -f infra/docker-compose.yml logs migrate     # "migrations: N applied ..."
curl -sI https://$SBG_DOMAIN/ | grep -i strict-transport    # HSTS başlığı gelmeli
```

## İlk kiracı, yönetici ve kayıt anahtarı (yönetim komutu)

Kurulumdan sonra şirket (kiracı), ilk konsol yöneticisi ve eklentinin cihaz kaydı için anahtar
`admin.js` komutuyla oluşturulur. Komut `migrate` servisinin sahip bağlantısıyla çalışır:

```bash
SBG="docker compose -f infra/docker-compose.yml run --rm migrate node dist/admin.js"
$SBG tenant:create "Örnek A.Ş."                              # tenantId: ...
$SBG admin:invite <tenantId> google sahip@gmail.com owner     # Gmail veya Google Workspace
$SBG admin:invite <tenantId> https://login.microsoftonline.com/<dizin-kimliği>/v2.0 it@ornek.com.tr admin
$SBG token:create <tenantId> 90                               # enrollmentToken bir kez yazdırılır
$SBG admin:list <tenantId>                                    # davet / aktif / 2FA durumu
$SBG token:revoke <tokenId>
```

Kayıt anahtarının **sadece SHA-256 özeti** saklanır. Anahtar yalnızca yönetilen politikaya
(`enrollmentToken`) yazılır; ekrandan kopyaladıktan sonra terminal geçmişini temizleyin.
Her komut denetim kaydına `operator` olarak yazılır.

Eklentiyi bu değerlerle cihazlara dağıtmak için: [`docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md)
(GPO, Intune, Google Yönetici Konsolu, macOS).

## Yönetim konsolu (OIDC girişi)

Konsol statik dosyalarını derleyip Caddy'ye verin ve en az bir kimlik sağlayıcı tanımlayın:

```bash
pnpm --filter @sbg/console build          # apps/console/dist
# infra/.env:
#   CONSOLE_DIST=../apps/console/dist
#   SBG_OIDC_ENTRA_ISSUER=https://login.microsoftonline.com/<dizin-kimliği>/v2.0
#   SBG_OIDC_ENTRA_CLIENT_ID=...  SBG_OIDC_ENTRA_CLIENT_SECRET=...
#   (veya SBG_OIDC_GOOGLE_CLIENT_ID / SBG_OIDC_GOOGLE_CLIENT_SECRET)
#   Entra uygulamasında "Token configuration → Add optional claim → ID → xms_edov" ekleyin:
#   e-posta alanı doğrulanmamış hesaplar daveti alamaz (docs/SECURITY.md, nOAuth satırı).
docker compose -f infra/docker-compose.yml up -d --build
```

Sağlayıcıda kaydedilecek yönlendirme adresi: `https://$SBG_DOMAIN/api/v1/console/auth/callback`.
Entra için **tek kiracılı** (dizin kimliğiyle) issuer zorunludur; `common`/`organizations` reddedilir.

**İlk yönetici daveti.** Yönetici satırı e-posta ve issuer ile davet olarak eklenir; ilk girişte
kimlik sağlayıcının `sub` değeri bu satıra bağlanır (sonraki girişler `sub` ile eşleşir).
Google'da e-posta yalnızca `email_verified=true` ise kabul edilir.

```bash
docker compose -f infra/docker-compose.yml exec -T postgres   psql -U "${POSTGRES_USER:-sbg_owner}" -d "${POSTGRES_DB:-sbg}" <<'SQL'
INSERT INTO admins (tenant_id, oidc_issuer, email, role)
VALUES ('<tenant_id>', 'https://login.microsoftonline.com/<dizin-kimliği>/v2.0', 'it@ornek.com.tr', 'owner');
SQL
```

Roller: `owner` (her şey), `admin` (politika yazma), `viewer` (salt okuma). Oturum 8 saat sürer.

**Kişisel Gmail hesapları.** Google girişi kurumsal (Workspace) hesap gerektirmez; Gmail ile de
çalışır. Google Cloud Console'da OAuth istemcisini **External** kullanıcı tipiyle oluşturun ve
yöneticiyi Gmail adresiyle davet edin (issuer `https://accounts.google.com`).

**MFA.** Politika değiştirmek için oturumun MFA ile açılmış sayılması gerekir. Üç yol vardır:

1. ID token `amr` içinde `mfa` taşır (sağlayıcı gönderiyorsa).
2. Sağlayıcı için `SBG_OIDC_ENTRA_MFA_ENFORCED=true` / `SBG_OIDC_GOOGLE_MFA_ENFORCED=true`.
   Bunu **yalnızca** kimlik sağlayıcı konsol kullanıcılarının hepsine MFA'yı zorunlu kılıyorsa
   açın: Entra'da konsol uygulamasına "MFA gerektir" Koşullu Erişim kuralı; Google Workspace'te
   2 Adımlı Doğrulama zorunluluğu. **Kişisel Gmail hesapları için açmayın.**
3. **Konsolda iki adımlı doğrulama (TOTP, ADR-0007).** Yönetici "Güvenlik" sekmesinde
   Google/Microsoft Authenticator kurar (girişten sonraki 15 dakika içinde) ve 10 kurtarma kodu
   alır. Sonraki girişlerde politika değiştirmeden önce 6 haneli kodu girer. Gmail için önerilen yol.

Hiçbiri yoksa giriş salt okumadır (konsolda "Doğrulanmadı" rozeti ve bir uyarı bandı görünür).
Denetim kaydında MFA'nın kaynağı görünür: `mfa:amr`, `mfa:idp_policy`, `mfa:totp`, `mfa:recovery`.

**Son çare: doğrulama uygulamasını sıfırlama.** Telefonunu ve kurtarma kodlarını kaybeden bir
yönetici için, sunucuda (yönetici kimliğini e-postadan bulup) TOTP kaydını silin. Bir sonraki
girişte yeniden kurulum açılır. Bu işlemi kimliği doğrulanmış bir talep üzerine yapın.

```bash
docker compose -f infra/docker-compose.yml exec -T postgres   psql -U "${POSTGRES_USER:-sbg_owner}" -d "${POSTGRES_DB:-sbg}" <<'SQL'
DELETE FROM admin_totp WHERE admin_id = (SELECT id FROM admins WHERE lower(email) = lower('it@ornek.com.tr'));
DELETE FROM admin_recovery_codes WHERE admin_id = (SELECT id FROM admins WHERE lower(email) = lower('it@ornek.com.tr'));
INSERT INTO audit_log (tenant_id, actor, action, target)
  SELECT tenant_id, 'operator', 'mfa.reset', 'operator' FROM admins WHERE lower(email) = lower('it@ornek.com.tr');
SQL
```

## Günlük bakım (bölümler + 90 gün saklama)

`events` tablosu aylık bölümlenmiştir. `maintenance` servisi (compose yığınının parçası, ayrıca
kurulum gerekmez) açılışta ve sonra her 24 saatte bir sahip rolüyle `events_maintenance()`
çalıştırır: gelecek ayların bölümlerini açar ve 90 günden eski olayları siler (KVKK, SECURITY.md).
Hata olursa bir saat sonra yeniden dener.

Son çalışmayı görmek için:

```bash
docker compose -f infra/docker-compose.yml logs --tail 5 maintenance
# 2026-11-24T17:30:00.000Z maintenance ok deleted=0
```

`maintenance failed code=…` satırı görürsen kod bir PostgreSQL hata kodudur. Elle çalıştırmak için:

```bash
docker compose -f infra/docker-compose.yml exec -T postgres psql -U sbg_owner -d sbg -c "SELECT events_maintenance();"
```

## Ulusal zararlı bağlantı listesi (isteğe bağlı)

T.C. Siber Güvenlik Başkanlığı'nın (eski adıyla USOM) yayımladığı zararlı alan adları, cihazlara
giden engel listesine eklenebilir. Varsayılan olarak **kapalıdır**. Karar, gönderilen veri ve
sınırlar: `docs/adr/0029-ulusal-zararli-baglanti-listesi.md`.

Açmak için `infra/.env` dosyasına ekleyin ve servisi yeniden oluşturun:

```bash
SBG_INTEL_TR_NATIONAL=true
# SBG_INTEL_TR_WINDOW_DAYS=180   # 1-365; en yeni N gün, en fazla 45.000 alan adı
docker compose -f infra/docker-compose.yml --env-file infra/.env up -d intel
docker compose -f infra/docker-compose.yml logs --tail 5 intel
# 2026-12-10T09:00:07.000Z intel tr-national ok domains=30412 pages=7
```

- Servis başlarken ve sonra 24 saatte bir `https://siberguvenlik.gov.tr` adresine HTTPS GET
  yapar; istekte yalnızca tarih süzgeci vardır. Güvenlik duvarında bu adrese 443 çıkışı gerekir.
- `intel tr-national failed code=…` satırı: çekim başarısız, **önceki liste yerinde kalır**,
  servis 15 dakikadan başlayıp 6 saate kadar artan aralıklarla yeniden dener. Kodlar:
  `dns_failed`, `address_blocked`, `connect_failed`, `tls_failed`, `timeout`, `http_redirect`,
  `http_status`, `too_large`, `invalid_response` (biçim değişmiş), `empty_feed`, `db_failed`.
- Cihazlar listeyi bir sonraki politika yoklamasında (5 dk) alır; yaklaşık 1 MB, yalnızca liste
  değiştiğinde yeniden indirilir.
- `gov.tr` adları, yaygın kimlik sağlayıcılar, bu sunucunun adı ve kurumların politikadaki kimlik
  sağlayıcı adları bu listeden hiçbir zaman engellenmez. Kurumun kendi kayıtları her zaman önceliklidir.
- Liste üçüncü taraf verisidir ve hatalı kayıt içerebilir; kurum bazında istisna yoktur.
- Kullanım koşulları (`https://siberguvenlik.gov.tr/yasal-uyarilar`) içeriğin yazılı izin olmadan
  yeniden dağıtılmasını kısıtlar. Kendi kurumunuzun cihazları için kullanmak API'nin belgelenen
  amacıdır; listeyi başka kurumlara sunacaksanız önce Başkanlıktan yazılı izin alın.

Kapatmak: değeri `false` yapıp `up -d intel` çalıştırın. Bu yeni çekimi durdurur, saklı listeyi
silmez. Listeyi cihazlardan da kaldırmak için:

```bash
docker compose -f infra/docker-compose.yml exec -T postgres psql -U sbg_owner -d sbg \
  -c "DELETE FROM global_blocklist_domains WHERE source = 'tr-national';"
```

## Yedekleme

`infra/backup.sh`: `pg_dump | gzip | age` zinciriyle şifreli yedeği **ayrı bir diske/konuma**
(`BACKUP_DIR`) yazar; `BACKUP_REMOTE` tanımlıysa `rclone` ile sunucu dışına da kopyalar.
Şifre çözme anahtarı (age özel anahtarı) bu sunucuda **bulunmaz**; sadece genel anahtar
(`AGE_RECIPIENT`) kullanılır.

```bash
age-keygen -o backup-key.txt          # güvenli, çevrimdışı bir makinede
# çıktıdaki "public key: age1..." değerini infra/.env içinde AGE_RECIPIENT yap
```

```cron
15 3 * * * cd /opt/sbg && set -a && . infra/.env && set +a && infra/backup.sh >> /var/log/sbg-backup.log 2>&1
```

Geri yükleme (özel anahtarın olduğu makinede):

```bash
age --decrypt -i backup-key.txt sbg-<zaman>.sql.gz.age | gunzip | psql -U sbg_owner -d sbg
```

Geri yükleme ayda bir boş bir ortamda denenmelidir.

## Bir kurumu silme

KVKK silme talebi veya sözleşme sonu için `infra/erase-tenant.sh <tenantId>` (kurumun tam adını
sorar, geri alınamaz). Adımlar ve yedeklerle ilgili notlar: [`docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md) §11,
karar: ADR-0025.

## Güvenlik notları

- Sadece Caddy port yayınlar; `postgres` ve `api` `internal` ağdadır (dışarı çıkışı yok).
- API, `X-Forwarded-For` başlığına yalnızca bir vekil sıçraması (Caddy) kadar güvenir
  (`TRUST_PROXY_HOPS=1`); kayıt hız sınırı bu IP'ye göre uygulanır.
- `SBG_SECRET_KEY` kaybolursa tüm cihazlar yeniden kayıt olmalıdır; anahtarın çevrimdışı
  bir kopyasını sakla (ADR-0004).
- Konteynerler `read_only`, `cap_drop: ALL`, `no-new-privileges` ile çalışır; API imajı
  `node` (root olmayan) kullanıcısıyla çalışır.
- Yapılacak: imajları özet (digest) ile sabitlemek, Trivy taraması (SECURITY.md §6).
