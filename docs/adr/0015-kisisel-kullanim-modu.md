# ADR-0015: Kişisel kullanım modu ve ayarlar sayfası

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-29)
- Tarih: 2026-11-29

## Bağlam

Depo herkese açık (AGPL-3.0). Eklentiyi indiren kişi onu hem kendi tarayıcısında sunucusuz hem de
şirketinde sunucuyla rahatça kullanabilmeli. Şimdiye kadar yönetilen yapılandırma
(`storage.managed`) olmayan eklenti `DEFAULT_POLICY` ile koruyordu ama:

- kullanıcı hiçbir ayarı değiştiremiyordu;
- olaylar hiçbir yere gönderilmediği halde `storage.local` kuyruğunda birikiyordu (5.000'e kadar)
  ve sonradan bir kuruma kaydolunca bu eski olaylar kuruma gidebilirdi;
- hoş geldin sayfası ve uyarı kartları "şirketiniz", "kurum politikası" diyordu.

## Karar

1. **İki mod.** `storage.managed` içinde geçerli bir yapılandırma varsa *yönetilen*, yoksa
   *kişisel* mod. Sonuç `managedMode` anahtarında saklanır ve her açılışta (`onInstalled`,
   `onStartup`, `storage.managed.onChanged`) yeniden okunur; tarayıcı oturumunun ilk
   `storage.managed` okuması saniyeler sürebildiği için sayfalar bu bayrağı kullanır.
2. **Politika.** Yönetilen: sunucudan gelen son politika, yoksa `DEFAULT_POLICY`. Kişisel:
   ayarlar sayfasında kaydedilen `localPolicy`, yoksa `DEFAULT_POLICY`. Önceden yönetilmiş bir
   tarayıcıdan kalan sunucu politikası kişisel modda uygulanmaz.
3. **Ayarlar sayfası** (`options_ui`, araç çubuğu simgesine tıklayınca da açılır): veri türü
   başına eylem (izle, uyar, maskele, engelle), 5 MB üstü metin, mesajlaşma uygulamaları, şifre
   koruması ve alan adı listeleri, kimlik avı, IBAN değişikliği, ClickFix. Yönetilen modda salt
   okunur ve "kurumunuz yönetiyor" der.
4. **Mesajlar.** `getSettings`, `saveSettings`, `resetSettings` yalnızca eklentinin kendi
   sayfalarından kabul edilir (`sender.url`), Zod ile ayrıştırılır. Kaydedilen politika
   `PersonalPolicy` olmalıdır: konsoldaki `PolicyInput` kuralları + sürüm 0, tatbikat yok,
   aydınlatma metni adresi yok. Yönetilen modda kaydetme ve sıfırlama reddedilir.
5. **Kişisel modda olay tutulmaz.** Olay kuyruğa hiç yazılmaz; ağ çağrısı yoktur. Sonradan kuruma
   kaydolan tarayıcı kayıttan önceki hiçbir olayı göndermez.
6. **Metinler.** Hoş geldin sayfasının kişisel sürümü var. Uyarı kartları "kurum politikası"
   yerine "koruma ayarları" der; gerekçenin kaydedildiği yalnızca kurumun yönettiği tarayıcıda
   söylenir.

## Sonuçlar

- Yeni izin, yeni ağ çağrısı, yeni olay alanı yok. Manifest'e `action` ve `options_ui` eklendi
  (izin değil).
- Kişisel kullanıcı politikayı kendisi zayıflatabilir (ör. her şeyi "izle"). Bu bilinçli: kendi
  tarayıcısının sahibi odur. Kurumun yönettiği tarayıcıda bu sayfa hiçbir şeyi değiştiremez.
- Uçtan uca testler iki derlemeyle koşar: yönetilen mod `storage.managed` gerektirdiği için
  geliştirme derlemesinde (`dist-e2e`, `devManagedConfig`), kişisel mod yayın derlemesinde
  (`dist`).

## Ek (2026-12-09): şifre tekrar kullanımı kartında "bu sitede devam et"

Kişisel modda kullanıcı, Google veya Microsoft girişindeki şifresinin aynısını kullandığı gerçek
bir siteye (ör. bir akademik hesap) giremiyordu: kart yalnızca engelliyordu ve izinli listeyi
dolduracak bir yönetici yoktu.

- Kişisel modda kartta ikinci bir düğme vardır: "Bu sitede kullanmaya devam et". Seçilirse sitenin
  adı ayrı bir listeye (`pwKeptSites`) eklenir ve giriş gönderilir. Bu liste yalnızca şifre kartını
  susturur; politikanın izinli alan adları gibi siteyi kimlik avı denetiminden muaf tutmaz ve
  yalnızca tam ana makine adıyla eşleşir. Ayarlar sayfasında görünür ve düzenlenir. Varsayılan
  düğme şifreyi siler.
- Yeni mesaj `pwAllowSite` yük taşımaz; alan adı `sender.url` içinden alınır. Yalnızca bir
  sekmenin üst çerçevesinden kabul edilir, yönetilen tarayıcıda reddedilir. `pwCheck` yanıtı bu seçeneğin sunulabileceğini `canAllow` ile bildirir.
- Sayfa sahte giriş sayfası gibi görünüyorsa (`pageVerdict`) seçenek sunulmaz; eski engel kartı
  gösterilir. Düğme yalnızca gerçek (`isTrusted`) tıklamayı kabul eder.
- Yönetilen tarayıcıda davranış değişmedi. Yeni izin, ağ çağrısı veya olay alanı yok.
