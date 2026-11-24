# ADR-0013: Gömülü kimlik avı ve ClickFix tatbikatı

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-25)
- Tarih: 2026-11-25

## Bağlam

ROADMAP F2-05: konsoldan başlatılan zararsız bir tatbikat, kullanıcıya Türkçe kısa açıklama ve
yalnızca sayı olarak raporlanan sonuçlar. Kimlik avı tatbikatları genellikle e-postayla yapılır;
eklenti ise tarayıcıda olduğu için sahte sayfayı e-posta veya dış sunucu olmadan doğrudan
gösterebilir.

## Karar

1. **Kampanya politikanın parçasıdır.** Yeni isteğe bağlı bölüm
   `drill: { campaign (uuid), scenarios ('login' | 'clickfix', en az bir), startsAt, endsAt }`.
   Kampanya en fazla 14 gün sürer (kullanıcı kararı: kampanya, rastgele zaman). Başlatma ve
   durdurma, politika kaydıdır: iki adımlı doğrulama, sürüm ve `policy.update` denetim kaydı
   (`drill` bölümü) olduğu gibi geçerlidir. Yeni yazma ucu yoktur.
2. **Gösterim: gerçek sitede kaplama** (kullanıcı kararı). Eklenti, kampanya penceresinde cihaz
   başına rastgele bir an seçer (`chrome.storage.local`), o andan sonra açılan ilk uygun sayfanın
   üst çerçevesinde, kapalı Shadow DOM içinde sahte bir pencere gösterir. Her cihaz bir kampanyada
   **en fazla bir kez** tatbikat görür. Uygun olmayan sayfalar: yapay zeka araçları, mesajlaşma
   uygulamaları, web posta, kimlik sağlayıcı ve izinli alan adları, Türkiye marka kataloğundaki
   güvenilir alan adları (bankalar, `*.gov.tr`), konsolun/API'nin kendi alan adı.
3. **Senaryolar** (kullanıcı kararı, ikisi de):
   - `login`: "Oturumunuzun süresi doldu" başlıklı genel bir kurumsal giriş penceresi. Alanlar
     salt okunurdur; kullanıcı bir alana tıkladığı anda tatbikat "düştü" sayılır ve açıklama
     gösterilir. Böylece hiçbir tuş vuruşu ve değer oluşmaz, okunmaz, gönderilmez.
   - `clickfix`: sahte "Robot olmadığınızı doğrulayın" kutusu; işaretlenince "Win+R, Ctrl+V,
     Enter" talimatı çıkar. Talimat görünürken Windows tuşuna basmak veya "Doğrula" düğmesi
     "düştü" sayılır. Panoya hiçbir şey yazılmaz.
   - Kapatma düğmesi veya Esc "fark etti" sayılır. Her iki sonuçta da Türkçe kısa açıklama
     (ne olduğu, gerçek saldırıda ne olurdu, neye dikkat edilmeli) gösterilir.
4. **Yeni olay türü ve alanı** (kullanıcı onayı, 2026-11-25): `type: 'drill'` ve
   `drill: { campaign, scenario, outcome: 'shown' | 'failed' | 'closed' }`. Olay alan adı, URL
   veya içerik taşımaz. Olayı içerik betiği değil, hizmet çalışanı kendi kaydından üretir;
   senaryo ve kampanya kimliğini sayfa seçemez.
5. **Sonuçlar yalnızca toplam sayıdır** (kullanıcı kararı). Yeni uç
   `GET /api/v1/console/drills` (`reports:read`): kampanya başına senaryo bazında cihaz sayıları
   (gösterildi, düştü, fark etti). Tatbikat olayları konsolun olay listesinde gösterilmez; böylece
   kimin düştüğü konsolda görülemez.
6. Tatbikat, "Yalnızca izle" modunda da çalışır (eğitimdir, engelleme değildir).

## Sonuçlar

- Yeni eklenti izni veya ağ çağrısı yok; yeni olay türü ve alanı var (bu ADR).
- Veritabanı tablosunda olay `payload` içinde tutulduğu için göç gerekmez.
- Konsolda olay listesine `drill` filtresi eklenmez; ayrı "Tatbikat" sayfası yalnızca toplamları
  gösterir. Küçük ekiplerde (ör. tek cihaz) toplam sayının da kişiyi gösterebileceği konsol
  sayfasında belirtilir.
- Kullanıcı tatbikatı ancak sayfaya baktığında görür; tepki vermeden sekmeyi kapatırsa yalnızca
  "gösterildi" kaydı olur ("tepki yok").
