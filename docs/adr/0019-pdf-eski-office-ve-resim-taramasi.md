# ADR-0019: PDF, eski Office dosyaları ve resimlerin cihazda taranması (OCR)

- Durum: Kabul edildi (kullanıcı kararı, 2026-11-29: "Tam OCR ekle"; taranmış PDF'ler resim
  kuralına uyar)
- Tarih: 2026-11-29

## Bağlam

ADR-0018 ile Word, Excel, PowerPoint ve OpenDocument dosyaları taranmaya başladı. PDF, eski ikili
Office biçimleri (`.doc`, `.xls`) ve resimler (ekran görüntüsü, fotoğraf, taranmış belge) ise
yalnızca tür ve boyutla kaydediliyordu. Kişisel veri yapay zeka araçlarına sıklıkla bu yollarla
gider: bir müşteri ekranının görüntüsü yapıştırılır, bir fatura PDF'i ya da kimlik kartı fotoğrafı
yüklenir.

## Karar

1. **PDF** (`apps/extension/src/content/pdf.ts`): yeni bağımlılık olmadan küçük bir okuyucu.
   Nesneler dosyada aranır (`n g obj`), PDF 1.5 nesne akışları açılır, sayfa ağacı izlenir ve her
   sayfanın içerik akışındaki metin işleçleri (`Tj`, `TJ`, `'`, `"`, form XObject'leri) yürütülür.
   Glif kodları yazı tipinin `ToUnicode` haritasıyla, yoksa kodlamasıyla (WinAnsi, MacRoman,
   `Differences` ve Türkçe glif adları) karaktere çevrilir. Satır ve sözcük araları konumlardan
   kestirilir; tek tek yerleştirilen rakamlar birleşir. Filtreler: Flate (PNG öngörücüleriyle),
   ASCIIHex, ASCII85; JPEG (DCT) resimler olduğu gibi alınır.
2. **Taranmış PDF:** metin katmanında 16'dan az harf ve rakam olan sayfa "taranmış" sayılır. Bu
   sayfalardaki resimler (JPEG, 8 bit gri/RGB, 1 bit siyah-beyaz) OCR'a verilir; dosya başına en
   fazla 10 resim. CCITT, JBIG2 ve JPEG 2000 resimler okunamaz.
3. **Eski Office** (`apps/extension/src/content/legacy-office.ts`): OLE2 bileşik dosya okuyucusu.
   Word 97 ve sonrası `.doc` için parça tablosu (`WordDocument` + `0Table`/`1Table`), Excel 97 ve
   sonrası `.xls` (BIFF8) için paylaşılan metinler (`CONTINUE` kayıtları dahil) ile sayı, RK,
   MULRK ve formül sonucu hücreleri okunur.
4. **Resimler ve OCR:** `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.bmp`, `.avif` (en fazla
   20 MB) ve panodan yapıştırılan resimler Tesseract ile **cihazda** okunur:
   - Motor: `tesseract.js-core` 6.1.2 (WebAssembly, SIMD, yalnız LSTM), Türkçe model
     `@tesseract.js-data/tur` 4.0.0_best_int. Lisanslar Apache-2.0 (motor, model verisi) ve MIT
     (paketleme); AGPL-3.0 ile uyumlu.
   - Motor ve model **eklenti paketinin içine gömülüdür** (`offscreen.js`, ~7 MB). Çalışma
     anında hiçbir şey indirilmez; `fetch` kuralı (CLAUDE.md kural 2) değişmez.
   - OCR bir **offscreen belgede** çalışır (`apps/extension/src/offscreen/ocr.ts`): içerik betiği
     resmi servis çalışanına, o da offscreen belgeye iletir. Offscreen belge yalnızca servis
     çalışanından (sekmesi olmayan eklenti bağlamı) gelen, Zod ile doğrulanmış istekleri işler;
     resimleri sırayla okur, 2 dakika boşta kalınca kapatılır.
   - Resim en fazla 40 megapiksel olabilir; 4000 pikselden büyük kenar küçültülür, 1200 pikselden
     küçük ekran görüntüleri iki kat büyütülür. Bir resmin okunması 30 saniyeyi aşarsa dosya
     taranamadı sayılır.
5. **Yeni izin:** `offscreen`. **CSP:** eklenti sayfalarına `'wasm-unsafe-eval'` eklendi
   (WebAssembly derlemesi için; `eval` ve uzak betik hâlâ yasak). Manifest güvenlik kapısı
   (`scripts/check-manifest-permissions.mjs`) yalnızca bu ifadeye izin verecek şekilde güncellendi.
6. **Maskeleme yok:** PDF, eski Office ve resim dosyaları yeniden yazılamaz; politika "maskele"
   diyorsa varsayılan olarak **engellenir** (ADR-0018 ile aynı). Yönetici bunu değiştirebilir
   (kullanıcı kararı, 2026-11-29): politikada `dlp.unmaskableFiles` = `block` (varsayılan, alan
   yok) / `warn` / `monitor`. Konsolda ve kişisel ayarlar sayfasında "Maskelenemeyen dosyalar"
   seçimi. Office dosyaları (ADR-0018) da bu ayara uyar. Alan 0.6.0 ile geldi: daha eski eklentiler
   bu alanı taşıyan politikayı reddedip öncekini kullanır; bu yüzden "Engelle" alan yazılmadan
   saklanır.
7. **Fail-open:** şifreli PDF, şifreli `.doc`/`.xls`, Word 6/95 ve BIFF5, okunamayan resim
   biçimi, OCR hatası veya zaman aşımı: dosya önceki gibi geçer, yalnızca tür ve boyut kaydedilir.
   OCR yanıt vermezse `error` olayı (`dlp_ocr`) üretilir.
8. **Olay:** değişmez. Resim, tanınan metin ve dosya adı hiçbir yere gönderilmez, kaydedilmez.

## Sonuçlar

- Eklenti paketi ~0,6 MB'tan ~7,5 MB'a çıkar. Offscreen belge açıkken bellekte ~100-200 MB yer
  tutar; 2 dakika boşta kalınca kapanır.
- İlk resimde motor yüklenir (~1 sn); sonraki ekran görüntüleri genellikle 1 saniyenin altında
  okunur. Büyük taramalar birkaç saniye sürebilir; dosya bu sırada tutulur.
- OCR kusursuz değildir: düşük çözünürlüklü, eğik, el yazısı veya çok küçük yazılı resimlerde
  değerler kaçabilir. Sağlama algoritmaları (TCKN, VKN, IBAN, kart) yanlış okunan değerin yanlış
  alarma dönüşmesini büyük ölçüde önler.
- Şifreli PDF'ler (yalnızca sahip parolasıyla kısıtlananlar dahil), CCITT/JBIG2 ile sıkıştırılmış
  siyah-beyaz taramalar, eski PowerPoint (`.ppt`) ve HEIC fotoğraflar taranmaz.
- Mağaza incelemesinde `offscreen` izni ve `'wasm-unsafe-eval'` için gerekçe gerekir
  (`docs/store/permissions.md`).
