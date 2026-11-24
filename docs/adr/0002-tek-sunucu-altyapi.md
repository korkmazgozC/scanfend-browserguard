# ADR-0002: MVP'de tek sunucu, Docker Compose

- Durum: Kabul edildi
- Tarih: 2026-11-24

## Bağlam

Nakit bütçe aylık 100 USD'nin altında. İlk hedef 2.000 kullanıcıya kadar.

## Karar

Türkiye'de tek sanal sunucu (4 vCPU / 8 GB), Docker Compose ile API + PostgreSQL + Caddy.
Günlük şifreli yedek başka bir konuma. Kubernetes, yönetilen veritabanı ve kuyruk servisi yok.

## Sonuçlar

- (+) Aylık 30–60 USD; tek kişi işletebilir.
- (−) Tek arıza noktası. Eklenti çevrimdışı çalışabildiği için kesinti korumayı durdurmaz,
  sadece olay gönderimini geciktirir.
- Geçiş koşulu: 2.000 kullanıcı veya ilk kurumsal SLA talebinde yeniden değerlendir.
