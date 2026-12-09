# Kimlik avı tespit ölçümü

Eklentinin sayfa kararı (`apps/extension/src/content/page-verdict.ts`: AiTM, benzer giriş sayfası,
Türk markaları) bir sayfa setine karşı ölçülür. Set ve ölçüm testi:
`apps/extension/test/corpus/` ve `apps/extension/test/corpus.test.ts`.

```bash
pnpm vitest run apps/extension/test/corpus.test.ts
```

Test her sahte sayfanın yakalandığını ve her normal sayfanın sessiz
kaldığını doğrular; oranları `[corpus]` satırlarında yazar. CI'da her değişiklikte çalışır.

## Set

- `phish/` (25): Microsoft 365 ve Google klonları (TR/EN), resmî logoyu dışarıdan çeken klon,
  OneDrive ve Adobe PDF paylaşım tuzakları, Outlook Web App, sesli mesaj tuzağı, AiTM vekil
  sayfaları, e-Devlet, banka internet şube, SMS kodu, PTT gümrük, HGS, kargo adresi, çekiliş.
- `benign/` (35): sahte sayfalara en çok benzeyen normal sayfalar: kendi giriş formunun yanında
  "Google ile giriş" düğmeleri, reCAPTCHA notu, mağaza rozetleri, alt bilgide iş ortağı yazısı,
  "Sign in with Google" anlatan belge, banka taksit listesi olan ödeme sayfası, haberler.

Her sayfanın ana makinesi `<meta name="sbg-host">` ile verilir.

## Sonuç (03.12.2026)

| | Yakalama | Yanlış alarm |
| --- | --- | --- |
| Düzeltmeden önce | 19/19 | 9/18 |
| Düzeltmeden sonra | 19/19 | 0/18 |

Düzeltme: marka adı yalnızca sayfanın kendi metninde (bağlantı, düğme, etiket ve alt bilgi
dışında) güçlü kanıt sayılır; düğmelerde zayıf kanıttır. "Google ile giriş", "Continue with
Microsoft", reCAPTCHA notu ve mağaza rozetleri marka iddiası sayılmaz. Belge paylaşım tuzağı
ifadeleri ("view the document") ek sinyal oldu.

Henüz yakalanmayan örnekler açık depoda tutulmaz; düzeltilene kadar bakımcı tarafından özel
olarak izlenir ve düzeltildikten sonra bu sete eklenir.

## Sonuç (09.12.2026): kod incelemesinden çıkan yanlış alarmlar

Sete 15 normal sayfa ve 3 sahte sayfa eklendi (toplam 22 sahte, 33 normal). Yeni normal sayfalar:
şirket içi Outlook (OWA), alt bilgisi `div` olan AD FS, "Google Chrome ile görüntülenir" yazan
kurum girişi, doğrulama uygulaması anlatan giriş, Teams/Outlook'tan söz eden intranet, parola alanı
`passwd` adlı giriş, "Log in to continue to …", bir bankanın grup alan adı, Amazon ülke sitesi,
banka hakkında forum konusu ve haber, kupon sayfası, adında marka harfleri geçen iki site, Amazon
Cognito üzerinde barınan giriş.

| | Yakalama | Yanlış alarm |
| --- | --- | --- |
| Düzeltmeden önce | 22/22 | 15/33 |
| Düzeltmeden sonra | 22/22 | 0/33 |

Düzeltme:

- Marka adı yalnızca başlıkta, başlık etiketlerinde ve logo alt metninde güçlü kanıttır; akan
  metinde zayıftır. Tarayıcı, doğrulama uygulaması ve telif satırı marka iddiası sayılmaz.
- Marka adı + parola kutusu tek başına yetmez: sayfa ayrıca gerçek giriş sayfasının ifadesini ya
  da işaretlemesini taşımalı, belge tuzağı kurmalı veya metinde Microsoft/Google hesabıyla oturum
  açmayı istemelidir. `passwd`, "enter password", "to continue to" gibi genel işaretler çıkarıldı.
- Şirket içi Outlook: formu `/owa/auth.owa` adresine gönderen sayfa gerçek sayılır; başka yere
  gönderen kopya yakalanır. (10.12.2026'da sıkılaştırıldı, aşağıya bakın.)
- Türk markaları: bankaların grup alan adları ve Amazon ülke siteleri resmî listeye eklendi. Ana
  makinede marka harflerinin geçmesi tek başına yetmez. Başlığı markanın kendi sayfası gibi
  okunmayan (forum, haber, şikâyet) ve yalnızca parola soran sayfada tüm işaretler aranır.
- Microsoft ulusal bulut ve Entra External ID alan adları resmî giriş listesine eklendi.

## Sonuç (10.12.2026): önceden özel izlenen kaçırmalar kapatıldı

Sete 3 sahte ve 2 normal sayfa eklendi (toplam 25 sahte, 35 normal). Sonuç: yakalama 25/25,
yanlış alarm 0/35.

- **Markası yalnızca logo olan kopya.** Hiçbir kelimede ve öznitelikte marka geçmeyen, markayı
  yalnızca çizilmiş ya da resim olarak gösteren giriş sayfası artık yakalanır. Microsoft ve Google
  işaretleri dört rengiyle tanınır (`apps/extension/src/content/brand-logo.ts`): sayfa içi SVG'nin
  boya öznitelikleri ve sayfanın kendi yüklediği resimlerin pikselleri cihazda okunur, ağ çağrısı
  yapılmaz. İşaret parola kutusunun üstünde olmalıdır; bağlantı, düğme, gezinme ve alt bilgideki
  işaretler ile "… ile giriş" kutuları marka iddiası sayılmaz.
- **Türk markalarının logosu.** e-Devlet, bankalar (İş Bankası, Garanti BBVA, Akbank, Yapı Kredi,
  VakıfBank), PTT, Yurtiçi Kargo, Aras Kargo ve Hepsiburada logoları biçimlerinden tanınır
  (`apps/extension/src/content/tr-logo.ts`). Hassas alanın üstündeki her resim cihazda 16×16'lık
  bir parlaklık ızgarasına indirgenir ve resmî logoların ızgaralarıyla, en-boy oranıyla birlikte
  karşılaştırılır. Eklentide logoların kendisi değil yalnızca bu ızgaralar bulunur
  (`tr-logo-data.ts`; `tools/logo-signature.mjs` ile üretilir, marka logosunu değiştirince
  yeniden çalıştırılır). Kurallar:
  - Kamu ve banka logosu, başlıkta ve alan adında marka geçmese bile, sayfa bu dolandırıcılıkların
    kalıp sözlerini de kullanıyorsa ("müşteri numarası", "SMS şifresi", "ceza ödeme") marka
    iddiası sayılır.
  - Kargo ve e-ticaret logosu tek başına iddia sayılmaz (mağazalar ödeme formunun yanında kargo
    firmasının logosunu gösterir); başlıkta ya da alan adında geçen markayı destekler.
  - Üstte iki ayrı markanın logosu varsa (taksit seçeneklerini gösteren ödeme sayfası) hiçbiri
    sayılmaz. Bağlantı, düğme, gezinme ve alt bilgideki logolar yine sayılmaz.
  - Ölçüm: birim testleri (ızgara, oran, seyrek logo, iki marka) ve eklenti yüklü tarayıcı testi.
    Sayfa seti happy-dom'da çalıştığı için piksel yolu orada değil tarayıcı testinde ölçülür.
- **Şirket içi Outlook.** Form yalnızca `/owa/auth.owa` yoluna gönderdiği için değil, aynı ana
  makineye gönderdiği **ve** dönüş adresi (`destination`) de aynı ana makine olduğu için gerçek
  sayılır. Başka sunucuya gönderen ya da kopyalandığı sunucunun dönüş adresini taşıyan kopya
  yakalanır.
- **Müşterilerin kendi sayfalarını yayımladığı sağlayıcı alanları** (`*.core.windows.net`,
  `*.cloudapp.azure.com`, `sites.google.com`) artık resmî giriş alanı sayılmaz; oradaki bir giriş
  sayfası sağlayıcının değildir. Kurumun kendi listesine eklediği alan adı yine geçerlidir.
- **Türk markaları.** Amazon'un barındırma alanları (`amazonaws.com`, `amazoncognito.com`) resmî
  listeden çıkarıldı: orada herkes sayfa açabilir. Platformun kendi adı marka iddiası sayılmaz, ama
  alt alan adındaki marka sayılır. Ana makinesi bir markayı kendi başına kelime olarak yazan sayfa
  (gündelik kelime olan "garanti", "aras", "getir", "ziraat" dışında) kart, kimlik no ya da SMS kodu
  istiyorsa sayfada ikinci bir işaret aranmaz. Giriş sayfası selamlamalarından oluşan başlık
  ("Sayın Müşterimiz …") markanın kendi sayfası gibi okunur.
- **Resmî alan adları canlı doğrulandı (10.12.2026).** Listedeki 76 alan adının her biri için
  bankanın ana sitesinden bağlantı, yönlendirme, sertifikadaki kuruluş adı ya da BDDK / TÖDEB
  listesi arandı; 75'i doğrulandı, yanlış çıkan olmadı. `suratkargo.com.tr` yalnızca sitenin kendi
  beyanına dayanıyor. Eklendi: `ykyatirim.com.tr`, `dhlecommerce.com.tr` (MNG Kargo'nun yeni adı),
  `denizyatirim.com`, `amazon.ie`, `amazon.co.za`, `amazon.cn`.

## Sınırlar

- Set elle yazıldı ve düzeltmeyle birlikte hazırlandı; bu yüzden oranlar gerçek dünyadaki oranı
  değil, bilinen kalıplardaki davranışı gösterir. PRD'deki hedefler (yakalama > %98, yanlış alarm
  < %1) ancak gerçek örneklerle ölçülebilir: pilot cihazlardaki `phishing_warn` olaylarının
  gözden geçirilmesi ve izinli bir kimlik avı örnek setiyle.
- Engel listesi (DNR) bu ölçümde yok; o, listedeki alan adlarına bağlıdır.
- Yeni bir yanlış alarm bildirildiğinde önce buraya sayfa eklenir, sonra kod düzeltilir. Yeni bir
  kaçırma ise önce özel olarak kaydedilir; sayfası düzeltmeyle birlikte sete girer.
