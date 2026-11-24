# ADR-0011: WhatsApp Web ve Telegram Web'de DLP

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-25)
- Tarih: 2026-11-25

## Bağlam

Kişisel veri sızıntısı yalnızca yapay zeka araçlarına değil, iş yerinde de kullanılan WhatsApp
Web ve Telegram Web üzerinden kişisel hesaplara da olur (müşteri TCKN'si, IBAN, kart). DLP şu ana
kadar yalnızca AI kataloğundaki sitelerde çalışıyordu ve `dlp` olayı her zaman `aiTool` taşıyordu.

## Karar

1. Kapsam (kullanıcı kararı): `web.whatsapp.com` ve `web.telegram.org`. Slack, Teams, Discord
   kapsam dışı (kurum içi meşru paylaşım, yanlış engel riski).
2. Kurallar (kullanıcı kararı): AI araçlarıyla **aynı** veri türü eylemleri ve 5 MB kuralı.
   Yeni isteğe bağlı politika alanı `dlp.messaging: boolean` (yoksa açık); kapalıysa DLP yalnızca
   mesajlaşma uygulamalarında devre dışı kalır. Konsolda DLP bölümünde ayar.
3. Raporlama (kullanıcı kararı): ayrı. `packages/ai-catalog` içinde ayrı `MESSAGING_CATALOG`.
   Bu sitelerden gelen `dlp` olayında `aiTool` **yoktur**; `domain` katalogdaki alan adıdır
   (`web.whatsapp.com`). `ai_usage` olayı üretilmez. Rapor tablosunda "WhatsApp (mesajlaşma)".
   Yeni olay türü veya alanı yok; `domain` mevcut alandır ve servis çalışanı tarafından gönderen
   URL'den türetilir (içerik betiği seçemez).
4. Yalnızca mesaj kutusu korunur: metin yapıştırma ve Enter ile gönderme, katalogdaki besteci
   seçicilerine uyan alanlarda denetlenir (arama kutusu denetlenmez). Gönder düğmesi ve dosya
   ekleme/sürükle-bırak/yapıştırma AI ile aynıdır.
5. Kişi, telefon numarası, sohbet adı veya mesaj içeriği hiçbir olayda yer almaz; tam URL
   (sohbet kimliği içerebilir) zaten hiçbir zaman gönderilmez.

## Sonuçlar

- WhatsApp/Telegram DOM'u değişirse besteci seçicileri güncellenmelidir; genel `contenteditable`
  yedeği bilinçli olarak kullanılmaz (arama kutusunu korumamak için).
- Uyarı kartı metinleri "… aracına" ifadesini kullanır; mesajlaşma için ayrı metin gerekirse
  yerelleştirme anahtarları eklenir.
