# ADR-0018: Office ve OpenDocument dosyalarının cihazda taranması

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-29)
- Tarih: 2026-11-29

## Bağlam

Yapay zeka araçlarına yüklenen dosyalardan yalnızca metin dosyaları (`.txt`, `.csv`, `.json`,
`.md`, en fazla 2 MB) taranıyordu. Gerçek sızıntıların çoğu ise Excel müşteri listesi, Word
sözleşmesi veya PowerPoint sunumuyla oluyor. Bu dosyalar için yalnızca tür ve boyut kaydediliyor,
içerikleri hiç denetlenmiyordu.

## Karar

1. **Desteklenen biçimler:** `.docx`, `.xlsx`, `.pptx`, `.odt`, `.ods`, `.odp`. Hepsi XML
   dosyalarından oluşan zip arşivleridir. Eski ikili biçimler (`.doc`, `.xls`) ve PDF kapsam
   dışıdır; onlar için önceki gibi yalnızca tür ve boyut kaydedilir.
2. **Cihazda okuma** (`apps/extension/src/content/office.ts`): zip dizini elle okunur, yalnızca
   metin taşıyan parçalar tarayıcının yerleşik `DecompressionStream('deflate-raw')` ile açılır
   (Word: gövde, üst/alt bilgi, dipnot, yorum; Excel: paylaşılan metinler ve sayfalar; PowerPoint:
   slaytlar ve notlar; OpenDocument: `content.xml`). Yeni bağımlılık, izin veya ağ çağrısı yok.
   XML etiketleri atılır; paragraf, hücre ve satır sonları ayraç olur. Word bir sayıyı birkaç
   parçaya bölebildiği için paragraf içindeki parçalar ayraçsız birleştirilir.
3. **Sınırlar:** dosya en fazla 20 MB; bir dosyadan açılan toplam XML en fazla 40 MB (zip
   bombası burada durur); en fazla 20.000 arşiv girdisi. Zip64, şifreli girdi, bilinmeyen sıkıştırma
   yöntemi veya bozuk veri: dosya "taranamadı" sayılır ve önceki gibi geçer (fail-open).
4. **Maskeleme yok:** Office dosyası değerleri yıldızlanmış olarak yeniden yazılmaz. Politika
   "maskele" diyorsa Office dosyası **engellenir**. Aynı anda yüklenen bir metin dosyası
   maskelenecek olsa bile, taranmış bir Office dosyası maskeli diye geçirilmez.
5. **Olay:** değişmez. `fileMeta` önceki gibi yalnızca uzantı ve boyut taşır; içerik, dosya adı
   veya parça adı gönderilmez.

## Sonuçlar

- Excel'de 15 haneden uzun sayılar (kart numarası) sayı olarak saklanırsa Excel son haneleri
  sıfırlar ve kart algılanmaz; kart numaraları pratikte metin olarak saklandığı için çoğunlukla
  yakalanır. TCKN ve VKN sayı olarak da yakalanır.
- Büyük dosyalarda okuma birkaç yüz milisaniye sürebilir; dosya bu sırada tutulur, sonra bırakılır
  veya engellenir.
- PDF ve görüntüler (ekran görüntüsü) taranmaz; bunlar için ayrı bir karar gerekir.
