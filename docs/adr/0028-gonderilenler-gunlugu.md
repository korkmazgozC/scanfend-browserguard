# ADR-0028: Çalışan, kurumuna gönderilen kayıtları kendi tarayıcısında görebilir

- Durum: Kabul edildi
- Tarih: 2026-12-10
- İlgili: ADR-0015 (ayarlar sayfası), `packages/contracts/src/event.ts` (olay şeması)

## Bağlam

Ürünün temel vaadi "içerik cihazdan çıkmaz, sunucuya yalnızca sayılar gider"dir. Bunu bugüne kadar
kaynak kodu okuyabilen biri doğrulayabiliyordu. Yönetilen bir tarayıcıdaki çalışan ise kurumuna
tam olarak neyin gönderildiğini göremiyordu. Bir izleme aracına güven, kullanıcının onu
denetleyebilmesiyle kurulur; KVKK'nın aydınlatma yükümlülüğü de aynı yöndedir.

## Karar

1. **Gönderilenler günlüğü.** Servis çalışanı, sunucunun kabul ettiği her olay paketini
   `chrome.storage.local` içindeki `sentLog` anahtarına ekler: en yeni 200 olay, gönderildiği
   haliyle. Yalnızca iki fark vardır: olay kimliği (`id`) tutulmaz ve eklenti envanteri liste
   yerine sayı olarak tutulur (olay başına 500 girdiye kadar çıkabildiği için).
2. **Ayarlar sayfasında tablo (yalnızca yönetilen kip).** "Kurumunuza gönderilenler": zaman,
   kayıt türü, site veya araç, işlem ve ayrıntı (veri türü sayıları, dosya uzantısı ve boyutu,
   kullanıcının yazdığı maskelenmiş gerekçe, hata kodu, tatbikat sonucu). Gönderilmeyi bekleyen
   olaylar ayrıca işaretlenir. Hücreler `textContent` ile doldurulur.
3. **Yalnızca eklentinin kendi sayfası okuyabilir** (`getActivity`, `sender.url` denetimi). İçerik
   betikleri depoya zaten erişemez (`TRUSTED_CONTEXTS`).
4. Reddedilen (400) ya da gönderilemeyen paket günlüğe yazılmaz: günlük "gönderildi" der, o yüzden
   yalnızca sunucunun aldığı olayları içerir. Kayıt silindiğinde (yeniden kayıt) günlük de silinir.
5. Kişisel kipte günlük yoktur, çünkü hiçbir şey gönderilmez; sayfa bunu zaten söyler.

## Sonuçlar

- Yeni izin, yeni ağ çağrısı, yeni olay alanı yok. Günlük hiçbir yere gönderilmez.
- Günlükte, zaten gönderilmiş olandan fazlası yoktur: yapıştırılan metin, dosya içeriği, şifre ve
  tam adres olay şemasında bulunmadığı için burada da bulunmaz.
- Cihazı kullanan başka biri son 200 olayın alan adlarını görebilir. Bu bilgi tarayıcı geçmişinde
  zaten vardır; yine de kayıt sayısı 200 ile sınırlıdır.
- Kurum bu tabloyu kapatamaz. Bu bilerek böyledir: denetlenebilirlik, yönetici tercihine bağlı
  olursa güven sağlamaz.
