# Mağaza listesi — Türkçe

**Ad:** Scanfend Browser Guard

**Kategori:** Verimlilik → Araçlar (Edge: Verimlilik)

**Kısa açıklama (≤132 karakter):**
Yapay zeka araçlarına kişisel veri sızıntısını, kimlik avını ve ClickFix saldırılarını tarayıcıda, cihazda durdurur.

**Uzun açıklama:**

Scanfend Browser Guard, Chrome ve Edge için ücretsiz ve açık kaynak bir koruma eklentisidir.
Tarayıcıdaki riskleri, veri cihazdan çıkmadan durdurur. Hem kişisel olarak hem de kurumda
kullanılabilir.

Yapay zekaya veri sızıntısı (DLP)
• TC kimlik no, vergi kimlik no, TR IBAN ve kart numarasını ChatGPT, Gemini, Copilot, Claude ve
  benzeri araçlara yapıştırılırken veya gönderilirken yakalar.
• Aynı kuralları WhatsApp Web ve Telegram Web mesaj kutusunda da uygular.
• Politikaya göre izler, uyarır (gerekçe ister), maskeler veya engeller.
• Algılama tamamen tarayıcıda çalışır. Metnin kendisi hiçbir zaman sunucuya gönderilmez.

Kimlik avı
• Kurumsal oturum açma sayfanızı taklit eden sitelere şifre girilmesini fark eder.
• e-Devlet, banka, kargo ve e-ticaret sitelerini taklit edip şifre, T.C. kimlik no, kart veya SMS
  kodu isteyen sayfaları markanın adıyla uyarır.
• Engelleme listesindeki adresleri açılmadan engelleme sayfasına yönlendirir.

IBAN değişikliği dolandırıcılığı
• Gmail ve Outlook web postasında "hesap numaramız değişti" diyen e-postalarda ve yazıştığınız
  firmaların alan adlarını taklit eden gönderenlerde uyarır.

ClickFix
• "Robot olmadığınızı doğrulayın, Win+R'ye basıp yapıştırın" tuzağını, sayfanın panoya komut
  yazdığı anda durdurur.

Kimlik avı ve ClickFix tatbikatı
• Kurumunuz başlattığında sıradan bir sitede bir kez zararsız bir sahte pencere gösterir, ardından
  kısa bir açıklama yapar. Kuruma yalnızca toplam sayılar raporlanır.

Gölge yapay zeka görünürlüğü
• Hangi yapay zeka araçlarının kullanıldığını yalnızca sayı olarak raporlar: araç adı ve gün başına
  kullanım. İçerik yoktur.

Gizlilik tasarımın parçasıdır
• Sunucuya giden her olay sabit bir şemadadır: olay türü, zaman, alan adı (yalnızca kök alan, yol
  ve sorgu yok), algılanan veri türlerinin sayısı.
• Kuruma KVKK m.12 teknik tedbirleri için kanıt paketi (PDF) sağlar.
• Yapıştırılan metin, form içeriği, şifre, şifre özeti, tam URL ve tarama geçmişi toplanmaz.

Kendiniz için
Kurun, hemen korusun. Hesap veya sunucu gerekmez ve hiçbir yere veri gönderilmez. Neyin izleneceğini,
uyarılacağını, maskeleneceğini veya engelleneceğini araç çubuğundaki simgeye tıklayıp seçin.

Kurumunuz için
Yöneticiler eklentiyi grup politikası, Intune, Google Yönetici Konsolu veya macOS profiliyle dağıtır
ve kurumun kendi Scanfend sunucusuna bağlar (ücretsiz, açık kaynak, kullanıcı sınırı yok). Politika
yönetim konsolundan gelir; kurumun yönettiği tarayıcıda ayarlar salt okunurdur.

Kaynak kodu ve kurulum: https://github.com/korkmazgozC/scanfend-browserguard
Destek: https://github.com/korkmazgozC/scanfend-browserguard/issues
