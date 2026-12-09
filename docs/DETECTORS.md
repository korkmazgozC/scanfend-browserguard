# Türk veri dedektörleri — `packages/detectors-tr`

Saf TypeScript, bağımlılıksız, hem eklentide hem API'de çalışır. Her dedektör önce aday
bulur (doğrusal regex), sonra kontrol algoritmasıyla doğrular. Düz regex tek başına
kullanılmaz; hatalı alarmın ana kaynağı budur.

## Genel arayüz

```ts
export type DataType = 'tckn' | 'vkn' | 'iban' | 'card' | 'email_bulk' | 'phone_bulk';
export interface Match { type: DataType; start: number; end: number } // değer DÖNDÜRÜLMEZ
export interface ScanResult { counts: Partial<Record<DataType, number>>; matches: Match[]; truncated: boolean }
export function scan(text: string, opts?: { maxChars?: number }): ScanResult; // varsayılan maxChars 200_000; eklenti DLP'si 5_000_000 ile çağırır
export function mask(text: string, matches: Match[]): string; // eşleşmeleri '*' ile değiştirir, uzunluğu korur
```

Kurallar:
- `matches` sadece konum taşır; değerler loglanmaz, olaya konmaz. Konumlar sadece `mask()` için.
- Sınır: bir aday sayının hemen önünde veya arkasında başka rakam varsa aday değildir
  (`(?<!\d)` ve `(?!\d)`).
- Tüm regex'ler iç içe niceleyicisiz, doğrusal; `fast-check` ile 200 KB rastgele girdide
  < 50 ms testi (ReDoS koruması).
- Performans hedefi: 10 KB metin < 5 ms.

## TCKN (11 hane)

1. 11 rakam, ilk rakam 0 değil.
2. `d10 = ((d1+d3+d5+d7+d9) × 7 − (d2+d4+d6+d8)) mod 10` (negatif mod'a dikkat: `((x % 10) + 10) % 10`)
3. `d11 = (d1 + … + d10) mod 10`

## VKN (10 hane)

Algoritma (ilk 9 hane, i = 0..8, soldan):

```ts
let sum = 0;
for (let i = 0; i < 9; i++) {
  const t = (digit[i] + (9 - i)) % 10;
  let p = (t * 2 ** (9 - i)) % 9;
  if (t !== 0 && p === 0) p = 9;
  sum += p;
}
const check = (10 - (sum % 10)) % 10; // digit[9] ile eşleşmeli
```

**Önemli:** Rastgele 10 haneli sayıların yaklaşık %10'u bu kontrolü geçer (ör. 5xx ile
başlayan telefon numaraları). Bu yüzden VKN **sadece bağlam varsa** sayılır: adayın 40
karakter öncesinde veya sonrasında (büyük/küçük harf ve Türkçe karakter duyarsız)
`vkn`, `vergi no`, `vergi kimlik`, `v.d.`, `vergi dairesi`, `tax id` geçmeli.
Bu algoritma yayın öncesi Gelir İdaresi kaynaklı en az bir gerçek, kamuya açık şirket VKN'si
ile doğrulanmalı (fixture'a konmaz, tek seferlik manuel kontrol).

## TR IBAN (26 karakter)

1. Boşluklar kaldırılır, büyük harfe çevrilir; `TR` + 24 rakam.
2. 5–9. karakterler banka kodu, 10. karakter rezerv (`0`).
3. İlk 4 karakter sona taşınır, harfler sayıya çevrilir (A=10 … Z=35), `mod 97 === 1`.
   Büyük sayı için parça parça mod al (BigInt kullanma; performans).
4. Aday regex boşluklu yazımı da yakalar: `TR\d{2}(?:\s?\d{4}){5}\s?\d{2}`.

## Kart

1. 15, 16 veya 19 hane; boşluk veya tire ile 4'lü gruplar kabul.
2. Önek: `4` (Visa), `51–55` / `2221–2720` (Mastercard), `34` / `37` (Amex, 15 hane),
   `9792` (Troy), `6` (Discover/UnionPay, 16–19 hane).
3. Luhn kontrolü.
4. Geçerli bir IBAN'ın içinde kalan aday kart sayılmaz (boşluklu yazılmış IBAN'ın orta grupları
   önek ve Luhn kontrolünü geçebilir).

## Toplu e-posta / telefon

- `email_bulk`: metinde ≥ 5 **farklı** e-posta adresi (basit, doğrusal desen).
- `phone_bulk`: ≥ 5 farklı TR cep telefonu: `(?:\+?90|0)?\s?5\d{2}\s?\d{3}\s?\d{2}\s?\d{2}`.
- Sayım tek bir değer olarak (1) raporlanır; tek tek adres sayısı raporlanmaz.
- Görsel dosya adları (`logo@2x.png`, `…@site.svg`) e-posta adresi sayılmaz.

## Gizli anahtar ve token (`secret`, ADR-0017)

`src/secrets.ts`. Değer değil yalnızca konum döner; sayım adet olarak raporlanır.

- PEM özel anahtarı: `-----BEGIN (… ){0,3}PRIVATE KEY( BLOCK)?-----` başlığından bitiş satırına
  kadar (en fazla 20.000 karakter); bitiş satırı yoksa başlığı izleyen base64 gövde.
- PuTTY özel anahtar dosyası: `PuTTY-User-Key-File-N:` başlığından `Private-MAC` satırının sonuna.
- Önekli tokenlar: `AKIA`/`ASIA` + 16, `gh[pousr]_` + 36+, `github_pat_`, `glpat-`,
  `xox[abposr]-`, `AIza` + 35, `[sr]k_live_`, `sk-` + 20+, JWT (`eyJ….eyJ….…`).
- Parolalı adres: `şema://kullanıcı:parola@…` (adresin tamamı).
- Açık anahtar (`ssh-ed25519`, `ssh-rsa`, `BEGIN PUBLIC KEY`) ve sertifika **yakalanmaz**.
- Belgelerdeki yer tutucular **yakalanmaz**: parolası `<password>`, `${DB_PASS}`, `{{password}}`,
  `xxx`, `***` olan adresler ve `…EXAMPLE` ile biten örnek erişim anahtarı. Parolası `password`,
  `secret`, `changeme` gibi bir kelime olan adres yalnızca sunucu adı gerçek olamayacaksa yer
  tutucudur (`db`, `localhost`, `127.0.0.1`, `db.example.com`, `pg.internal`, `<host>`,
  `your-cluster…`); gerçek bir sunucu adında (`db.firma.com.tr`, `10.0.4.12`) yakalanır.
- Gizli bilginin içindeki rakamlar ve e-posta biçimli parçalar diğer türlere sayılmaz.
- Varsayılan eylem `warn`; bu türden önce kaydedilmiş politikalarda da `warn` (`configuredAction`).

Test vektörleri kaynakta anahtar biçiminde yazılmaz; testler onları çalışma anında parçalardan
ve dolgu gövdelerden birleştirir (gitleaks ve semgrep gizli bilgi taraması için). Hiçbiri gerçek
bir anahtar değildir.

## Test vektörleri (kodla üretildi ve doğrulandı; gerçek kişi/hesap değildir)

| Tip | Geçerli | Geçersiz (son hane değiştirildi) |
| --- | --- | --- |
| TCKN | `20433218148`, `70013389034`, `93863794032` | `20433218149` |
| VKN | `2654235111`, `6155940784`, `1618495937` | `2654235112` |
| TR IBAN | `TR820082101034131647525534`, `TR920081801928327648350305`, `TR550051004139537672423884` | `TR820082101034131647525535` |
| Kart | `4969653287101221` (Visa), `5691669784801842` (MC aralığı dışı önek testi için), `9792514627048286` (Troy) | `4969653287101222` |

Notlar:
- `5691…` Luhn'u geçer ama `56` Mastercard aralığında değildir; dedektör **yakalamamalı**
  (önek testi).
- VKN vektörleri sadece bağlamla birlikte yakalanmalı: `"Vergi No: 2654235111"` → 1,
  `"2654235111"` → 0.
- Ek negatif testler: `05321234567` (telefon, TCKN değil), `12345678901` (kontrol hatası),
  `00000000000`, metin içinde `TR82 0082 1010 3413 1647 5255 34` (boşluklu IBAN → 1).
- `TR67 0007 6084 2684 6563 2122 33` (üretilmiş geçerli IBAN): orta grupları `6084 2684 6563 2122`
  kart önek ve Luhn kontrolünü geçer; sonuç yalnızca `iban: 1` olmalı.

## Property-based testler

- `fast-check` ile üretilen her geçerli TCKN/IBAN/kart, rastgele metne gömülünce yakalanır.
- Geçerli değerin tek bir hanesi değiştirilince yakalanmaz (kart ve IBAN için garanti;
  TCKN için `d10/d11` değişimi).
- `mask(text, scan(text).matches)` sonrası `scan()` sıfır döner ve metin uzunluğu korunur.
