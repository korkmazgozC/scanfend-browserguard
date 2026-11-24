# ADR-0012: KVKK uyum kanıt paketi (PDF)

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-25)
- Tarih: 2026-11-25

## Bağlam

Müşterilerin KVKK m.12 (veri güvenliğine ilişkin yükümlülükler) kapsamında aldıkları teknik
tedbirleri belgelemesi gerekir. Ürün bu tedbirlerin bir kısmını tarayıcıda uygular, ama bunu
gösteren tek belge "Gölge AI Raporu" idi; o da satış amaçlıdır ve politika geçmişi, denetim kaydı
doğrulaması veya veri minimizasyonu beyanı içermez.

## Karar

1. Yeni uç `GET /api/v1/console/reports/kvkk.pdf?from&to&lang`, mevcut PDF altyapısıyla (pdfkit +
   DejaVu Sans) üretilir. Dönem İstanbul günleri, varsayılan **son 30 gün**, en fazla 90 gün
   (olay saklama süresi). Gölge AI raporuyla aynı yönetici başına hız sınırı; her indirme
   `report.download` denetim kaydı (`kvkk:<from>..<to>`).
2. Bölümler (kullanıcı kararı, dördü de):
   - **Teknik tedbirler:** her koruma, desteklediği tedbir alanı (veri kaybı önleme, veri
     maskeleme, kötü amaçlı yazılım ve kimlik avıyla mücadele, yetkisiz erişimin önlenmesi, siber
     güvenlik, yazılım envanteri, log kayıtları), dönem sonundaki durumu ve dönemdeki olay sayısı;
     veri türü başına eylemler.
   - **Politika geçmişi:** dönemdeki `policy.update` denetim kayıtları (sürüm, tarih, değişen
     bölümler, değiştiren yönetici) ve indirme anında `audit_log_verify()` sonucu.
   - **Olay özetleri:** veri türü × eylem ve diğer korumaların toplamları; yalnızca sayı.
   - **Kapsama ve veri minimizasyonu:** cihaz sağlık özeti, dönemde olay gönderen cihaz sayısı ve
     ürünün neyi toplamadığına dair sabit beyanlar.
3. Değiştiren yönetici **e-posta adresiyle** gösterilir (kullanıcı kararı). Paketteki tek kişisel
   veri budur.
4. Erişim (kullanıcı kararı): yeni izin `compliance:read`, yalnızca `owner` ve `admin`.
   `viewer` indiremez; konsol kartı yalnızca bu izinle görünür.
5. "Politika durumu" indirme anındaki kayıtlı politikadır (dönem sonu kabul edilir); geçmiş
   politika gövdeleri saklanmadığından dönem içi durumlar politika geçmişi tablosundan okunur.
6. Belge hukuki görüş değildir; bu açıkça yazılır.

## Sonuçlar

- Yeni ağ çağrısı, eklenti izni veya olay alanı yok.
- Rol matrisi değişti (`compliance:read`); RBAC testleri güncellendi.
- 90 günden uzun dönemler için müşterinin paketleri dönem dönem saklaması gerekir.
