# ADR-0027: Kurumun kendi TLS sertifikasıyla kurulum

- Durum: Kabul edildi (kullanıcı onayı 2026-12-10)
- Tarih: 2026-12-10
- İlgili: ADR-0002 (tek sunucu, Docker Compose + Caddy)

## Bağlam

Sunucu sertifikasını Caddy, Let's Encrypt'ten kendisi alıyordu. Bunun için sunucunun 80/443
portlarına internetten erişilebilmesi gerekir. Kamu kurumlarında ve birçok şirkette yönetim
sunucuları yalnızca iç ağdan erişilebilir; bu ağlarda kurulum çalışmıyordu (pilot geri bildirimi
beklenen ilk engel, `PILOT-HIZLI-BASLANGIC.md`). Eklenti yalnızca `https://` adrese bağlanır ve
bu değişmeyecek; dolayısıyla çözüm sertifikanın kaynağını seçilebilir yapmaktır.

## Karar

1. **İki sertifika kaynağı.** Varsayılan değişmez (Caddy sertifikayı kendisi alır). İsteğe bağlı
   olarak kurum kendi sertifika otoritesinden (ör. AD CS) aldığı sertifikayı verir:
   `infra/setup.sh --tls-cert <zincir.pem> --tls-key <anahtar.pem>`.
2. **Betik kurmadan önce denetler:** dosya PEM sertifika mı, özel anahtar sertifikaya ait mi,
   süresi dolmuş mu, sertifika `SBG_DOMAIN` için geçerli mi (SAN). Herhangi biri tutmazsa hiçbir
   şey değişmez. 30 günden az kalmışsa uyarır.
3. **Dosyalar `infra/tls/` altına kopyalanır** (git'e girmez): `cert.pem` 644, `key.pem` 600 ve
   sahibi root. Bu yüzden bu seçenek root ile çalıştırılmalıdır; Caddy konteynerde root olarak ama
   `CAP_DAC_OVERRIDE` olmadan çalışır, başkasına ait 600 dosyayı okuyamaz. Dizin Caddy'ye salt
   okunur bağlanır.
4. **Anahtar `infra/.env` içinde tek satır:** `SBG_TLS_FILES=1`. Compose bunu Caddyfile'daki
   `tls /certs/cert.pem /certs/key.pem` satırına çevirir. Mevcut bir kurulumda betik `.env`
   dosyasına yalnızca bu satırı ekler.
5. **Doğrulama:** betik yığın ayağa kalkınca sunucunun gerçekten kurulan sertifikayı sunduğunu
   parmak izinden denetler. CI'daki kurulum işi, yalnızca o otoriteye güvenen bir istemcinin
   bağlanabildiğini ve yanlış ad / yanlış anahtarın reddedildiğini sınar.
6. **Yenileme:** aynı komut yeni dosyalarla tekrar çalıştırılır; Caddy yeniden başlatılır (birkaç
   saniyelik kesinti). Otomatik yenileme yoktur; süre takibi kurumdadır.

## Kapsam dışı (bilerek)

- **İstemci güveni.** Cihazların kurum kök sertifikasına güvenmesi gerekir (etki alanındaki
  cihazlarda AD CS kökü zaten dağıtılır). Eklenti sertifika doğrulamasını gevşetmez; kendi
  imzaladığı sertifikayı "yine de kabul et" seçeneği yoktur ve olmayacak.
- **Konsol girişi.** Konsol Google veya Microsoft Entra ID ile açılır; API konteynerinin bu
  sağlayıcılara **dışarı doğru** 443 erişimi gerekir. İçeri doğru erişim gerekmez. İnternete hiç
  çıkmayan bir ağ için kurum içi bir kimlik sağlayıcı (AD FS, Keycloak) desteği ayrı bir karardır.
- **Kurulum sırasında internet.** İmajlar ve bağımlılıklar kurulumda indirilir. Tamamen kapalı
  ağ için hazır imaj paketi ayrı bir iştir.
- İstemci sertifikası (mTLS) ve ACME'nin kurum içi bir otoriteye yönlendirilmesi.

## Sonuçlar

- Yeni izin, yeni olay alanı, eklentide yeni ağ çağrısı yok. API kodu değişmedi.
- Özel anahtar diskte şifresiz durur (Caddy başka türlü okuyamaz); koruması dosya izni ve sunucu
  erişimidir. `infra/.env` ile aynı güven düzeyi.
- Süresi dolan sertifika bağlantıyı keser: eklentiler politikayı ve olayları gönderemez, yerel
  koruma (son alınan politika) çalışmaya devam eder.
