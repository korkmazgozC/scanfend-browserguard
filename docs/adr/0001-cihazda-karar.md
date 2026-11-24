# ADR-0001: Tespit ve karar cihazda verilir

- Durum: Kabul edildi
- Tarih: 2026-11-24

## Bağlam

Ürün çalışanın yapıştırdığı metni, yazdığı şifreyi ve ziyaret ettiği sayfaları görebilir.
KVKK 2026/2035 ilke kararı ölçülülük ve önceden aydınlatma istiyor. Bütçe küçük; sunucu
maliyeti düşük kalmalı.

## Karar

Tüm dedektörler ve politika eylemleri eklentide çalışır. Sunucu sadece politika dağıtır ve
`Event` şemasındaki özet olayları toplar. İçerik, eşleşen değerler, şifre/özet ve tarama
geçmişi cihazdan çıkmaz.

## Sonuçlar

- (+) KVKK uyumu satış argümanı olur; tek ucuz sunucu yeter; ağ gecikmesi yok.
- (−) Dedektör güncellemeleri eklenti sürümüyle dağıtılır (uzak kod yasak). Kural verisi
  (alan adı listeleri, eşikler) politikadan gelebilir, kod gelemez.
- (−) Sunucu tarafında içerik bazlı adli inceleme yapılamaz; bu bilinçli bir tercihtir.
