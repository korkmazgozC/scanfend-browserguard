# ADR-0029: Ulusal zararlı bağlantı listesi (isteğe bağlı, sunucu tarafı)

- Durum: Kabul edildi (kullanıcı onayı 2026-12-10: sunucudan yeni bir dışarı bağlantı)
- Tarih: 2026-12-10
- İlgili: ADR-0001 (cihazda karar), ADR-0002 (tek sunucu), ADR-0021 / ADR-0026 (`siem` çalışanı:
  bu servisin örneği), ADR-0015 (kişisel kullanım modu), PRD F5 (engel listesi)

## Bağlam

`global_blocklist_domains` tablosu ve `GET /api/v1/intel/blocklist` ucu baştan beri var, ama
genel liste boştu: cihazlar yalnızca kurumun kendi eklediği alan adlarını alıyordu. Türkiye'de
kimlik avı ve zararlı yazılım alan adlarının en güncel açık kaynağı T.C. Siber Güvenlik
Başkanlığı'nın (eski adıyla USOM) "zararlı bağlantılar" listesidir. Başkanlık bu liste için bir
API yayımlıyor ve API belgesinde amacını şöyle tanımlıyor: listeye otomatik erişilerek güvenlik
duvarı, SIEM, URL filtreleme ve DNS gibi sistemlerin entegre edilebilmesi.

Sınırlar:

- Listenin tamamı yaklaşık 485.000 alan adıdır. `Blocklist` sözleşmesi en fazla 50.000 alan adı
  taşır ve eklenti bunları `declarativeNetRequest` kuralı olarak uygular. Tamamı sığmaz.
- Ölçüm (2026-12-10): son 30 gün ≈ 6.400, 90 gün ≈ 15.500, 180 gün ≈ 30.900, 365 gün ≈ 58.000.
- Eski `getBlocklist` sorgusu kiracı ve genel listeyi birleştirip alfabetik sırayla kesiyordu.
  Genel liste büyüdüğünde bu, kurumun kendi kayıtlarını da kesebilirdi.
- Eklenti listeyi, politikadaki `phishing.blocklistVersion` kendi kopyasının sürümünden farklıysa
  yeniden indirir. Sunucu bu alanı hiç doldurmuyordu (`"0"`); liste her politika yoklamasında
  (5 dakikada bir) yeniden indiriliyordu. Boş listede fark edilmeyen bu davranış, on binlerce
  satırlık listede cihaz başına günde yüzlerce megabayt demektir.

## Karar

### 1. Kaynak ve kullanım koşulları

- Kaynak: `https://siberguvenlik.gov.tr/api/address/index` (eski `usom.gov.tr` adresleri buraya
  yönlenir). API tanımı: `https://siberguvenlik.gov.tr/api/openapi.yaml`.
- Koşullar: `https://siberguvenlik.gov.tr/yasal-uyarilar` (2026-12-10'da okundu). Sayfa otomatik
  erişimi veya ticari kullanımı ayrıca kısıtlamıyor; API belgesi otomatik entegrasyonu açıkça
  amaç olarak sayıyor. Aynı sayfa, site içeriğinin **önceden yazılı izin alınmadan ve kaynak
  gösterilmeden çoğaltılamayacağını, yeniden yayımlanamayacağını ve dağıtılamayacağını** da
  söylüyor. Bu yüzden:
  - Liste depoda, imajda veya eklenti paketinde **yer almaz**. Her kurulum listeyi kendi
    sunucusuyla, kendi cihazlarının filtrelemesi için çeker; bu, API belgesinde sayılan kullanımdır.
  - Listeyi **başka kurumlara** sunan bir işletmeci (ör. birden çok müşteriye hizmet veren bir
    MSSP veya barındırılan hizmet) açmadan önce Başkanlıktan yazılı izin almalıdır. Bu ADR hukuki
    görüş değildir; değerlendirme işletmeciye aittir.
  - Kaynak bu ADR'de, `infra/README.md` ve `docs/SECURITY.md` içinde adıyla belirtilir.
  - Başkanlık içeriğin doğruluğu için garanti vermediğini belirtir; aşağıdaki "asla engellenmez"
    kuralları bunun karşılığıdır.

### 2. Varsayılan kapalı, tek anahtar

`infra/.env` içinde `SBG_INTEL_TR_NATIONAL=true` yazılmadıkça hiçbir şey değişmez. Yeni compose
servisi `intel` (`node dist/intel.js`) kapalıyken boşta bekler: veritabanına bağlanmaz, ağa
çıkmaz (çıkıp yeniden başlatılma döngüsüne girmemesi için çıkmak yerine bekler). Pencere
`SBG_INTEL_TR_WINDOW_DAYS` ile ayarlanır (1–365, varsayılan 180). Adres yapılandırılamaz.

### 3. Sunucudan ne çıkar

Yalnızca şu istek, günde bir kez (ve servis başlarken), sayfa sayısı kadar:

```
GET https://siberguvenlik.gov.tr/api/address/index?type=domain&per-page=5000&page=N&date_gte=YYYY-AA-GG
```

- Giden veri: sabit parametreler, sayfa numarası ve bir takvim tarihi. Kiracı, cihaz, kullanıcı,
  olay veya sunucu adı **gönderilmez**. `User-Agent` yalnızca ürün adıdır, iletişim bilgisi içermez.
  Karşı taraf doğal olarak sunucunun IP adresini görür.
- Eklenti değişmedi: yeni izin, eklentide yeni ağ çağrısı, yeni olay alanı yok. Cihazlar listeyi
  zaten kullandıkları uçtan, kendi sunucularından alır; Başkanlığın sunucusuna bağlanmazlar.

### 4. İsteğin güvenliği (`apps/api/src/intel/feed.ts`)

- Yalnızca HTTPS, sabit ana makine adı, TLS 1.2+, sertifika doğrulaması açık.
- Ad bir kez çözülür; dönen her adres genel tekil yayın adresi olmalıdır ve bağlantı o adrese
  sabitlenir (`siem/address.ts` ile aynı kural, özel ağ istisnası yok).
- Yönlendirme izlenmez (3xx hatadır). Yalnızca 200 kabul edilir.
- İstek başına 30 sn zaman aşımı, sayfa başına 8 MiB sınırı, sayfalar arasında 1 sn bekleme.
- En fazla 12 sayfa ve 45.000 alan adı; besleme en yeniden eskiye sıralıdır, sınıra gelindiğinde
  en yeniler kalmış olur.
- Yanıt gövdesi ve liste kayıtları loglanmaz; log yalnızca sayı ve sabit hata kodu taşır.
- Hata: 15 dk → 6 sa üstel bekleme. Başarı: 24 saat sonra tekrar.

### 5. Doğrulama: yalnızca düz alan adı

Her yanıt Zod ile ayrıştırılır; belgelenen biçimde değilse yenileme tümüyle başarısız sayılır.
Her kayıt için: `type` `domain` olmalı; değer küçük harfe çevrilir ve yalnızca şu koşulda kabul
edilir: en az iki etiket, en fazla 253 karakter, etiketler 1–63 karakter ve yalnızca `a-z 0-9 -`
(IDN yalnızca punycode biçiminde), son etiket sayısal değil. Şema, yol, port, kullanıcı bilgisi,
joker, sondaki nokta, alt çizgi, boşluk, IPv4/IPv6 değeri içeren her kayıt **düzeltilmeden
atılır**. Tarihi okunamayan veya pencerenin dışında kalan kayıt atılır; gelecekteki tarih "şimdi"ye
çekilir. Veritabanındaki `CHECK` kısıtı ikinci bir denetimdir.

### 6. Asla engellenmez

Bir engel kaydı alt alan adlarını da kapsar; üçüncü taraf bir listedeki tek bir hatalı kayıt bir
kurumu kimlik sağlayıcısından veya bu sunucudan koparabilir. Bu yüzden aşağıdakilerle çakışan
(aynısı, altı veya üstü olan) kayıtlar listeye **alınmaz** (`apps/api/src/intel/hostname.ts`):

- `gov.tr` altındaki her ad.
- Kısa sabit liste: `google.com`, `googleapis.com`, `gstatic.com`, `microsoft.com`,
  `microsoftonline.com`, `live.com`, `office.com`, `office365.com`, `windows.net`, `github.com`,
  `githubusercontent.com`, `apple.com`, `icloud.com`, `okta.com`, `auth0.com`. Eklentideki resmî
  alan adı listeleri API paketinden erişilebilir değildir; liste bu yüzden burada, bilerek kısa
  tutulmuştur.
- Sunucunun kendi adı (`SBG_PUBLIC_URL` / `SBG_DOMAIN`) ve onu kapsayan üst alan adları.
- Altında birbirinden bağımsız kurumların ad aldığı kayıt sonekleri tek başına (`com.tr`,
  `org.tr`, `co.uk` gibi) ve yaygın barındırma platformlarının çıplak adı (`github.io`,
  `web.app`, `blogspot.com` gibi; altlarındaki tek tek siteler engellenebilir).

Aynı süzgeç liste cihaza verilirken **bir kez daha** uygulanır (`apps/api/src/intel/blocklist.ts`);
burada kurumun politikasındaki kimlik sağlayıcı adları (`password.idpDomains`) da korunur. Yani
tabloda ne durursa dursun, genel listeden gelen bir kayıt bu adları engelleyemez. Süzgeç yalnızca
genel listeye uygulanır; kurumun kendi eklediği kayıtlar kurumun kararıdır.

### 7. Saklama ve yetki (migrasyon `0016_national_blocklist.sql`)

- `global_blocklist_domains` tablosuna `source` (`'tr-national'`) ve `listed_at` (beslemedeki
  tarih) sütunları eklendi. Elle eklenen satırlarda ikisi de boştur ve yenileme onlara dokunmaz.
- `sbg_app` tabloda **yalnızca SELECT** yetkisini korur. Tek yazma yolu
  `intel_replace_tr_national(alan adları, tarihler)` işlevidir (`SECURITY DEFINER`, `EXECUTE`
  yalnızca `sbg_app`): yalnızca `source = 'tr-national'` satırlarını siler ve yenilerini ekler,
  en fazla 50.000 kayıt kabul eder, tek işlemde çalışır. Hata olursa eski liste aynen kalır;
  okuyan sorgu listenin ya eskisini ya yenisini görür.
- `intel` servisi `sbg_app` ile bağlanır; sahip kimliği ve `SBG_SECRET_KEY` taşımaz.
- **Neden ayrı bir veritabanı rolü değil:** ayrı rol yeni bir parola, dolayısıyla `infra/.env`
  ve kurulum betiğinde değişiklik ve mevcut kurulumlarda elle adım gerektirirdi. Bedeli: API de
  `sbg_app` olduğundan aynı işlevi çağırabilir. İşlev bu yüzden dardır (tek kaynak, biçim
  denetimi, üst sınır) ve "asla engellenmez" süzgeci okuma tarafında da çalışır.
- Beslemeye ulaşılamazsa, yanıt bozuksa veya hiç geçerli kayıt çıkmazsa yenileme başarısızdır ve
  **önceki liste kalır**. Yarım liste hiçbir zaman yazılmaz.

### 8. Cihaza giden liste

- Önce kurumun kendi kayıtları, **hepsi**; kalan yere genel liste: elle eklenenler, sonra ulusal
  liste en yeniden eskiye. Sonuç alfabetik sıralanır; sürüm içeriğin özetidir, içerik değişmedikçe
  değişmez (aynı listeyle yapılan yenileme cihazlarda indirme başlatmaz).
- `GET /api/v1/policy` artık `phishing.blocklistVersion` alanına bu sürümü yazar (alan zaten
  "sunucu yönetir" olarak tanımlıydı). Eklenti listeyi yalnızca sürüm değiştiğinde indirir. Sürüm
  kiracı başına 60 sn önbelleklenir.
- **Neden 180 gün:** 365 gün (≈ 58.000) sözleşme sınırını aşar. 180 gün (≈ 30.900) sınırın
  altında kalır, kurumun kendi kayıtlarına ve listenin büyümesine pay bırakır. Kimlik avı alan
  adlarının çoğu kısa ömürlüdür; yeni kayıtlar eskilerden değerlidir.

## Kapsam dışı (bilerek)

- **Kişisel kullanım modu** (ADR-0015) sunucusuz çalışır ve bu listeyi **almaz**. Eklentiye
  üçüncü taraf bir adrese bağlantı eklenmeyecek.
- Listenin tamamı (485.000) ve 180 günden eski kayıtların çoğu cihazlara gitmez. Bu liste
  kimlik avına karşı tek başına koruma değildir; eklentinin sayfa içi tespitinin yanında ek katmandır.
- `url`, `ip`, `ip6` türündeki kayıtlar alınmaz: tam URL eşleştirmesi eklentide yoktur ve paylaşılan
  barındırma adreslerinde alan adı düzeyinde engel fazla geniştir.
- Kategori (`desc`), kritiklik ve kaynak alanları saklanmaz; engel sayfası hangi listenin
  engellediğini göstermez.
- Kurum bazında açma/kapama ve kurum bazında istisna (genel listeden tek bir adı çıkarma) yoktur.
  Politikada kimlik avı için bir "izinli alan adı" kavramı bulunmadığından sunucu tarafında
  uygulanacak bir istisna da yoktur; anahtar sunucu genelindedir. Yanlış bir kayıt için işletmeci
  listeyi kapatabilir (aşağıda).
- Konsolda liste durumu (kayıt sayısı, son güncelleme) gösterilmez; durum `intel` servisinin
  loglarından ve tablodan okunur.
- Başka ülkelerin veya ticari sağlayıcıların listeleri.

## Sonuçlar

- Sunucunun dışarı bağlantıları üç oldu: OIDC sağlayıcıları, SIEM hedefleri ve (açılırsa) bu liste.
  Güvenlik duvarında `siberguvenlik.gov.tr:443` çıkışı gerekir.
- Açıldığında her cihaz listeyi bir kez (yaklaşık 1 MB) indirir, sonra yalnızca değiştiğinde.
  Liste günde bir kez değişebilir.
- Politika yanıtının `etag` değeri liste değiştiğinde değişir. Bu sürümden sonraki ilk yoklamada
  her cihaz politikayı bir kez yeniden alır (alan `"0"` yerine gerçek sürümü taşır).
- Kapatma: `SBG_INTEL_TR_NATIONAL=false` yapıp servisi yeniden başlatmak yeni çekimi durdurur ama
  saklı satırları silmez. Listeyi cihazlardan kaldırmak için sahip rolüyle
  `DELETE FROM global_blocklist_domains WHERE source = 'tr-national';` çalıştırılır
  (`infra/README.md`).
- Başkanlık API'yi veya koşulları önceden bildirmeden değiştirebilir. Biçim değişirse yenileme
  başarısız olur, son liste kalır ve giderek eskir; loglarda `invalid_response` görülür.
- Beslemedeki tarihlerin saat dilimi belgelenmemiştir; Türkiye saati (UTC+3) varsayıldı. Yalnızca
  sıralamayı ve pencere sınırındaki birkaç saati etkiler.
