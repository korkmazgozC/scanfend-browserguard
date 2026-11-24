# ADR-0002: MVP'de tek sunucu, Docker Compose

- Durum: Kabul edildi
- Tarih: 2026-11-24

## Bağlam

Bütçe küçük ve sistemi tek kişi işletecek. İlk hedef 2.000 kullanıcıya kadar.

## Karar

Türkiye'de tek sanal sunucu (4 vCPU / 8 GB), Docker Compose ile API + PostgreSQL + Caddy.
Günlük şifreli yedek başka bir konuma. Kubernetes, yönetilen veritabanı ve kuyruk servisi yok.

## Sonuçlar

- (+) Düşük maliyet; tek kişi işletebilir.
- (−) Tek arıza noktası. Eklenti çevrimdışı çalışabildiği için kesinti korumayı durdurmaz,
  sadece olay gönderimini geciktirir.
- Geçiş koşulu: 2.000 kullanıcı veya ilk kurumsal SLA talebinde yeniden değerlendir.
