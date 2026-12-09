# ADR-0025: Kiracı silme (yalnızca operatör)

- Durum: Kabul edildi (kod incelemesi 2026-12-10)
- Tarih: 2026-12-10
- İlgili: ADR-0002 (tek sunucu, sahip rolü), ADR-0012 (KVKK kanıt paketi), ADR-0014 (planlar)
- Yerini aldığı ADR: yok. Hiçbir önceki kararı geçersiz kılmaz; `audit_log` için 0003
  migrasyonundaki "hiçbir rol silemez" kuralına tek ve dar bir istisna ekler.

## Bağlam

Bir kurumu (kiracıyı) sistemden silmenin yolu yoktu. `audit_log.tenant_id`, `tenants` tablosuna
`ON DELETE RESTRICT` ile bağlıdır ve tetikleyiciler her rol için `UPDATE`, `DELETE` ve `TRUNCATE`
işlemlerini reddeder. Bu kasıtlıydı: denetim kaydı değiştirilemez olmalıdır.

İki durumda silmek zorunludur:

1. **KVKK silme talebi.** Veri sorumlusu (müşteri) verilerinin silinmesini ister. Denetim kaydı da
   kişisel veri taşır: yönetici kimlikleri (`admin:<id>`), davet edilen e-postalar (`admin.invite`
   hedefi), cihaz kimlikleri. Zincirin kalması, silme talebinin yerine getirilmemesi demektir.
2. **Sözleşmenin sona ermesi.** Veri işleyen sıfatıyla (SECURITY.md §5) sözleşme bitince müşterinin
   verisini tutmaya devam etmenin hukuki dayanağı kalmaz.

## Karar

### 1. Tek yol: `tenant_erase(p_tenant uuid, p_confirm_name text)`

Migrasyon `0014_tenant_erase.sql`. `SECURITY DEFINER`, `search_path` sabit, `EXECUTE` yetkisi
`PUBLIC`'ten ve `sbg_app`'ten geri alınmıştır. API ve SIEM çalışanı `sbg_app` ile bağlandığı için
bu işlevi **hiçbir istek çağıramaz**; konsolda veya API'de kiracı silen bir uç yoktur ve
eklenmeyecektir. İşlev sunucuda, sahip rolüyle, `infra/erase-tenant.sh` üzerinden çalıştırılır.

- **Ad onayı.** İkinci parametre kiracının tam adıdır (büyük/küçük harf dahil). Eşleşmezse hiçbir
  şey silinmez. Betik adı terminalden sorar; argüman veya boru ile verilemez.
- **Kapsam.** `tenant_id` sütunu olan her tablodaki satırlar (olay bölümleri dahil), sonra
  `tenants` satırı, tek işlemde silinir. Tablo listesi işlevin içinde açıkça yazılıdır. İşlev
  başlamadan önce katalogdan (`pg_attribute`) `tenant_id` sütunu olan tabloları okur; listede
  olmayan bir tablo varsa **hata verip durur**. Yeni bir kiracı tablosu ekleyen migrasyon bu
  listeyi de güncellemek zorundadır; `packages/db/test/migrations.test.ts` aynı şeyi statik olarak
  denetler.
- **Kilit.** İşlev önce `tenants` satırını `FOR UPDATE` ile kilitler; o kiracıya o anda yazmaya
  çalışan istekler bekler, sonra yabancı anahtar hatasıyla reddedilir.

### 2. Denetim zinciri neden siliniyor

Silinen kiracının zinciri **tamamen** kaldırılır. Kısmi silme (yalnızca kişisel alanları boşaltma)
düşünüldü ve reddedildi: satırı değiştirmek özet zincirini bozar, "doğrulanan ama içi boşaltılmış"
bir zincir ise sahte bir güvence verir. Zincir kiracı başınadır (`chain_seq` ve özetler kiracıya
göre hesaplanır), bu yüzden bir kiracının zincirini silmek diğer kiracıların zincirini etkilemez;
onlar doğrulanmaya devam eder (entegrasyon testi).

### 3. `audit_log` tetikleyicisindeki istisna

`audit_log_immutable()` bir `DELETE`'e yalnızca şu iki koşul birlikte sağlanırsa izin verir:

1. İfade `audit_log` tablosunun **sahibi** olarak çalışıyor (`current_user` = tablo sahibi).
   `tenant_erase` `SECURITY DEFINER` olduğu için içinde bu doğrudur. `sbg_app` sahip rolüne
   geçemez ve sahibin yetkisiyle `DELETE` yapan, çağırabildiği bir işlev yoktur.
2. İşlem içi `sbg.erasing_tenant` ayarı silinen satırın kiracısına eşit. İşlev bunu yalnızca
   kendi silme döngüsü boyunca ayarlar ve sonra temizler.

Yalnızca ayara güvenilmedi: özel bir ayarı (GUC) her rol `set_config` ile değiştirebilir, yani
tek başına bir koruma değildir. Ayar burada yetki değil **niyet** işaretidir: sahip rolüyle elle
yazılan bir `DELETE FROM audit_log` yanlışlıkla çalışmaz. `UPDATE` ve `TRUNCATE` her rol için
reddedilmeye devam eder. `sbg_app`'in `audit_log` üzerinde `DELETE` yetkisi zaten yoktur; testte
`DELETE` yetkisi ve `BYPASSRLS` verilmiş ayrı bir rolün de ayarı kendisi yapsa bile
tetikleyicide durduğu doğrulanır.

Sahip rolü her zaman tetikleyiciyi kaldırabilir; bu önceden de böyleydi ve bu karar onu
değiştirmez. Sahip parolası yalnızca `migrate` ve `maintenance` servislerindedir (ADR-0002).

### 4. Silme kaydı: `tenant_erasures`

Her silme tek satır bırakır: silinen kiracı kimliği, zaman, tablo başına silinen satır sayıları.
Ad, e-posta veya başka kişisel veri yoktur. Tablo kiracıya bağlı değildir (`tenant_id` sütunu
yok, yabancı anahtar yok), RLS açık ve politikasızdır, `sbg_app`'e hiçbir yetki verilmemiştir:
API bu tabloyu okuyamaz. Amaç, "bu kiracı ne zaman silindi" sorusuna silme talebinden sonra da
cevap verebilmektir.

### 5. Kapsam dışı

- **Yedekler.** Silmeden önce alınmış şifreli yedekler (`infra/backup.sh`) kiracının verisini
  saklama süresi (`BACKUP_RETENTION_DAYS`, varsayılan 30 gün) dolana kadar içerir. Operatör
  talebe göre bu yedekleri erken siler; `docs/DEPLOYMENT.md` §11 bunu adım olarak yazar.
- **SIEM'e aktarılmış olaylar** müşterinin kendi sistemindedir (ADR-0021).
- **Cihazlar.** Silinen kiracının cihazları bir sonraki istekte 401 alır ve son politikalarıyla
  yerel korumaya döner; eklentinin kaldırılması müşterinin dağıtım aracındadır (DEPLOYMENT §8).
- **Tek kişinin verisini silme** (bir çalışanın olayları) bu kararın konusu değildir.

## Sonuçlar

- KVKK silme talebi ve sözleşme sonu için belgelenmiş, test edilmiş tek bir yol var.
- Denetim kaydının değiştirilemezliği API rolü için aynen sürer; istisna yalnızca sahip rolüyle
  çalışan tek bir işlevdir.
- Yeni kiracı tablosu ekleyen her migrasyon `tenant_erase` listesini güncellemelidir; unutulursa
  işlev ve statik test hata verir, sessizce veri bırakmaz.
- İşlem geri alınamaz. Yanlış kiracıyı silmeye karşı koruma: kimlik + tam ad eşleşmesi.
