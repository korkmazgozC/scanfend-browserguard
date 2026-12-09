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

- `phish/` (22): Microsoft 365 ve Google klonları (TR/EN), resmî logoyu dışarıdan çeken klon,
  OneDrive ve Adobe PDF paylaşım tuzakları, Outlook Web App, sesli mesaj tuzağı, AiTM vekil
  sayfaları, e-Devlet, banka internet şube, SMS kodu, PTT gümrük, HGS, kargo adresi, çekiliş.
- `benign/` (33): sahte sayfalara en çok benzeyen normal sayfalar: kendi giriş formunun yanında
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
  gönderen kopya yakalanır.
- Türk markaları: bankaların grup alan adları ve Amazon ülke siteleri resmî listeye eklendi. Ana
  makinede marka harflerinin geçmesi tek başına yetmez. Başlığı markanın kendi sayfası gibi
  okunmayan (forum, haber, şikâyet) ve yalnızca parola soran sayfada tüm işaretler aranır.
- Microsoft ulusal bulut ve Entra External ID alan adları resmî giriş listesine eklendi.

## Sınırlar

- Set elle yazıldı ve düzeltmeyle birlikte hazırlandı; bu yüzden oranlar gerçek dünyadaki oranı
  değil, bilinen kalıplardaki davranışı gösterir. PRD'deki hedefler (yakalama > %98, yanlış alarm
  < %1) ancak gerçek örneklerle ölçülebilir: pilot cihazlardaki `phishing_warn` olaylarının
  gözden geçirilmesi ve izinli bir kimlik avı örnek setiyle.
- Engel listesi (DNR) bu ölçümde yok; o, listedeki alan adlarına bağlıdır.
- Yeni bir yanlış alarm bildirildiğinde önce buraya sayfa eklenir, sonra kod düzeltilir. Yeni bir
  kaçırma ise önce özel olarak kaydedilir; sayfası düzeltmeyle birlikte sete girer.
