# Yönetim konsolu kılavuzu

[English](CONSOLE-GUIDE.md) · **Türkçe**

BT ve güvenlik ekiplerinin Scanfend Browser Guard yönetim konsolunu nasıl kullandığı ve çalışanların tarayıcıda ne gördüğü. Kurulum: [README](../README.tr.md#kurulum) ve [`DEPLOYMENT.md`](DEPLOYMENT.md).

## 1. Giriş ve roller

Konsol adresi `https://<alan-adınız>/`.

- Giriş **Google** veya **Microsoft Entra ID** hesabıyla yapılır. Yalnızca önceden davet edilmiş
  e-postalar girebilir.
- Oturum 8 saat sürer. Çerezler HttpOnly, Secure ve SameSite=Strict'tir.

| Rol | Görür | Değiştirir |
| --- | --- | --- |
| **Sahip** (owner) | Her şey | Politika, yöneticiler, kayıt jetonları |
| **Yönetici** (admin) | Her şey | Politika, kayıt jetonları |
| **İzleyici** (viewer) | KVKK kanıt paketi, yönetici listesi ve Dağıtım sekmesi dışında her şey | Hiçbir şey |

Sahip, **Yöneticiler** sekmesinde yönetici davet eder, rolünü değiştirir ve kaldırır. Sahip ve
yönetici, **Dağıtım** sekmesinde kayıt jetonu oluşturur ve iptal eder; sekme `tenantId` ve
`apiBaseUrl` değerlerini ve yeni jetonu bir kez, hazır Windows komut satırıyla gösterir (ADR-0024).
Operatör komutu (`admin:invite`, `token:create`) çalışmaya devam eder.

## 2. İki adımlı doğrulama (Güvenlik sekmesi)

Politika değiştirmek için oturumun ikinci faktörle doğrulanmış olması gerekir. Kimlik sağlayıcınız
bunu garanti etmiyorsa (ör. kişisel Gmail):

1. **Güvenlik** sekmesine gidin. Bu adım girişten sonraki 15 dakika içinde yapılmalıdır.
2. QR kodu Google Authenticator, Microsoft Authenticator veya benzeri bir uygulamayla okutun.
3. Uygulamadaki 6 haneli kodu girin.
4. Size gösterilen **10 kurtarma kodunu** güvenli bir yere kaydedin. Her biri bir kez kullanılır.

Sonraki girişlerde politika değiştirmeden önce 6 haneli kod istenir. Telefon kaybolursa kurtarma
kodu kullanın. Hepsi kaybolduysa operatör sıfırlama adımı `infra/README.md` içindedir.

## 3. Olaylar

Son olaylar: DLP (izlendi, uyarıldı, uyarı aşıldı, maskelendi, engellendi), kimlik avı, şifre
yeniden kullanımı, ClickFix, IBAN dolandırıcılığı uyarısı, eklenti envanteri, hatalar. Olay türüne
göre süzülebilir. Uyarıyı aşan kullanıcının yazdığı gerekçe burada görünür. Mesajlaşma olaylarında
"Site" sütununda uygulamanın alan adı (ör. `web.whatsapp.com`) görünür. İçerik hiçbir zaman
görünmez, çünkü sunucuya hiç gelmez. Tatbikat olayları bu listede gösterilmez (bkz. §10).

## 4. Cihazlar

Kayıtlı her cihaz için:

- durum ve son görülme zamanı;
- tarayıcı, eklenti sürümü ve işletim sistemi;
- kayıt tarihi.

72 saattir kalp atışı gelmeyen cihaz **kırmızı** görünür. Bu, eklentinin kaldırıldığını veya
cihazın kapalı olduğunu gösterebilir.

Liste en kötü durumdaki cihazlarla başlar ve 100'er cihaz yüklenir; **Daha fazla yükle** sonraki
sayfayı getirir. Üstteki özet sayılar kurumun bütün cihazlarını kapsar.

## 5. Eklentiler

Cihazlarda kurulu tarayıcı eklentileri, günde bir kez toplanır. Her eklenti için ad, kimlik, sürüm,
kurulum türü, izinler, kaç cihazda görüldüğü ve 0-100 risk puanı gösterilir. Puan izinlere ve kurulum
türüne göre sunucuda hesaplanır: **70 ve üstü Yüksek** (kırmızı), **40 ve üstü Orta**. En riskliler
üstte listelenir. Eklentinin içeriği veya tarama verisi toplanmaz.

## 6. Politika

| Ayar | Açıklama |
| --- | --- |
| **Mod** | `Uygula` (normal) veya `Yalnızca izle` (deneme: DLP engellemez, yalnızca kaydeder) |
| **DLP: veri türüne göre eylem** | TCKN, VKN, IBAN, kart, toplu e-posta, toplu telefon, gizli anahtar ve token için ayrı ayrı: İzle / Uyar / Maskele / Engelle |
| **DLP: maskelenemeyen dosyalar** | Bir tür için Maskele seçiliyken resim, PDF ve Office dosyaları: Engelle (varsayılan) / Uyar / İzle |
| **DLP: 5 MB üstü metin** | Tam taranamayan büyük metin: Engelle (önerilen) veya Uyar |
| **DLP: mesajlaşma uygulamaları** | Aynı kuralları WhatsApp Web ve Telegram Web'de de uygula (varsayılan açık) |
| **İzinli yapay zeka araçları** | Kurumun onayladığı araçlar. DLP yine çalışır, raporda "izinli" görünür. |
| **Şifre koruması** | Kurumsal oturum açma alan adları (IdP) ve şifrenin girilebileceği ek alan adları |
| **Kimlik avı** | Engel listesi açık/kapalı; araya giren sahte giriş sayfası (AiTM): Engelle (varsayılan) / Uyar |
| **ClickFix** | Açık/kapalı; Uyar veya Engelle |
| **IBAN değişikliği dolandırıcılığı** | Web postada uyarı açık/kapalı |
| **Kimlik avı ve ClickFix tatbikatı** | Senaryolar ve süre (1–14 gün) seçilip **Kampanya başlat**; etkin kampanya **Kampanyayı durdur** ile bitirilir (bkz. §10) |

Kaydedince yeni sürüm oluşur. Eklentiler birkaç dakika içinde alır. Aynı anda iki yönetici
değiştirirse ikincisi uyarılır ve güncel sürüm yeniden yüklenir. Her değişiklik değiştirilemez
denetim kaydına (hash zinciri) yazılır.

## 7. Rapor (Gölge AI Raporu)

Tarih aralığı seçin (en fazla 90 gün) ve Türkçe ya da İngilizce PDF indirin. Raporda:

- kapsanan cihaz sayısı;
- yapay zeka araçlarının kullanım sayıları;
- izinli ve izinsiz araç ayrımı;
- DLP olay özetleri;
- en riskli 10 tarayıcı eklentisi.

Yalnızca sayılar vardır, içerik yoktur. Deneme döneminde `Yalnızca izle` moduyla birlikte
kullanılması önerilir.

## 8. KVKK uyum kanıt paketi

Rapor sekmesindeki ikinci kart; yalnızca **sahip** ve **yönetici** görür. Dönem varsayılan olarak
son 30 gündür (en fazla 90). Türkçe veya İngilizce PDF'te:

1. **Teknik tedbirler:** her koruma, desteklediği KVKK tedbir alanı, dönem sonundaki durumu ve
   dönemdeki olay sayısı. Durum, dönemin sonunda yürürlükte olan politikadan okunur; 0.8.5'ten önce
   kaydedilmiş politikalar için geçmiş tutulmadığından o dönemlerde bugünkü politika basılır ve
   belgede bu not yer alır;
2. **Politika geçmişi:** dönemdeki değişiklikler (sürüm, tarih, değişen bölümler, değiştiren
   yöneticinin e-postası) ve denetim kaydı hash zincirinin doğrulama sonucu;
3. **Olay özetleri:** veri türü × eylem ve diğer korumaların toplamları (yalnızca sayılar);
4. **Kapsama ve veri minimizasyonu:** cihaz durumu ve ürünün neyi toplamadığına dair beyan.

Belge hukuki görüş değildir. Her indirme denetim kaydına yazılır.

## 9. Denetim kaydı

Konsol ve sunucu operatörü işlemlerinin değiştirilemez kaydı: girişler, iki adımlı doğrulama,
politika değişiklikleri, rapor indirmeleri, davet ve kayıt anahtarı işlemleri. Her kayıtta zaman,
yapan kişi, işlem ve kısa ayrıntı vardır. Kayıtlar birbirine hash zinciriyle bağlıdır ve sayfa her
açıldığında sunucuda doğrulanır. Zincir bozulursa (kayıt veritabanında değiştirilmişse) kırmızı
uyarı çıkar. Bütün roller görebilir.

## 10. Tatbikat

1. **Politika** → **Kimlik avı ve ClickFix tatbikatı**: senaryoları (sahte oturum açma penceresi,
   ClickFix sahte CAPTCHA) ve süreyi seçip **Kampanya başlat**, ardından **Kaydet** (iki adımlı
   doğrulama gerekir).
2. Her cihaz kampanya süresinde rastgele bir anda, sıradan bir sitede tatbikatı **bir kez** görür.
   Yapay zeka araçları, mesajlaşma, web posta, kimlik sağlayıcı sayfaları ve bankalar/e-Devlet
   gibi güvenilir sitelerde gösterilmez.
3. Tatbikat zararsızdır: giriş alanları salt okunurdur (yazılan hiçbir şey yoktur), panoya bir şey
   kopyalanmaz. Alana tıklamak, "Doğrula" düğmesi veya Windows tuşu "tuzağa düştü"; kapatma veya
   Esc "fark etti" sayılır.
4. **Tatbikat** sekmesi kampanya ve senaryo başına cihaz sayılarını ve oranları gösterir:
   gösterildi, tuzağa düştü, fark etti, tepki yok. Kimin düştüğü kaydedilmez ve gösterilmez.

## 11. Çalışanın gördükleri

- **İlk kurulumda** bir karşılama sayfası açılır: eklenti ne yapar, ne toplar, ne toplamaz.
  Kurumunuz bağlantı verdiyse aydınlatma metni de buradadır.
- **Gönderilenler:** eklentinin ayarlar sayfasında (araç çubuğundaki simge) çalışan, bu tarayıcının
  kurum sunucusuna gönderdiği son 200 kaydı gönderildiği haliyle görür (ADR-0028). Bu tablo
  konsoldan kapatılamaz.
- **Engelle:** "Hassas veri engellendi" kartı. İçerik yapıştırılmaz veya gönderilmez.
- **Uyar:** Kart gerekçe ister. Gerekçe yazılıp "Devam" denirse içerik gider ve işlem kaydedilir.
- **Maskele:** Kişisel veriler `*` ile değiştirilerek yapıştırılır.
- **Kimlik avı / engel listesi:** Sayfa yerine eklentinin engelleme sayfası açılır. Türk marka
  taklitlerinde kart, taklit edilen markayı ve sayfa türünü söyler (ör. "Olası sahte kargo sayfası").
- **ClickFix:** "Şüpheli komut engellendi" kartı. Komut panoya ulaşmaz.
- **IBAN değişikliği:** Açılan e-postada uyarı kartı; IBAN kopyalanırken bir hatırlatma daha.
- **Mesajlaşma:** WhatsApp/Telegram mesaj kutusunda DLP kartları ("… WhatsApp üzerinden
  gönderilemez").
- **Tatbikat:** Bir kez sahte bir pencere, ardından "Bu bir güvenlik tatbikatıydı" açıklaması.

Kartlar sayfadan yalıtılmış bir katmanda gösterilir. Sayfa kartı okuyamaz veya değiştiremez.
