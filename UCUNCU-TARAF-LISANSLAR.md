# Üçüncü taraf lisansları

Kâtip, PDF kopyası, birleşik PDF ve elektronik tablo okuma işlemleri için başka geliştiricilerin yazdığı aşağıdaki kütüphaneleri kullanır. Bu kütüphaneler eklenti paketine gömülü olarak dağıtılır; internetten kod yüklenmez ve hiçbir kütüphane dışarıya veri göndermez.

Kütüphaneler kendi lisanslarına tabidir. Kâtip’in lisansı ([LICENSE](LICENSE)) bu kütüphanelerin lisanslarını değiştirmez ve kapsamaz.

## Düzen

- Her kütüphane `vendor/<kütüphane-adı>/` klasöründe, değiştirilmeden tutulur.
- Klasörde kütüphanenin dağıtılan dosyası ile özgün lisans metni (`LICENSE`) bulunur.
- Her kütüphane bu belgede adı, sürümü, kaynağı, lisansı ve klasörüyle listelenir.
- Paketleme betiği (`scripts/paketle.mjs`) `vendor/` klasöründeki her kütüphanenin bu belgede listelendiğini ve lisans metninin bulunduğunu denetler; eksik varsa paket üretilmez.

## Kütüphaneler

### pdf-lib 1.17.1

- Klasör: `vendor/pdf-lib/`
- Kaynak: https://github.com/Hopding/pdf-lib
- Lisans: MIT (`vendor/pdf-lib/LICENSE`)
- Paketlenmiş alt bileşenler: pako 1.0.11 (MIT ve Zlib), @pdf-lib/upng 1.0.1 (MIT), @pdf-lib/standard-fonts 1.0.0 (MIT), tslib 1.x (Apache 2.0); lisans metinleri `vendor/pdf-lib/PAKETLENEN-LISANSLAR.txt` dosyasındadır.
- Kullanıldığı yer: PDF kopyalarının oluşturulması (UYAP belgeleri, görüntüler, TIFF, metin, HTML ve tablolar) ve PDF birleştirme.

### Liberation Fonts 2.1.5

- Klasör: `vendor/liberation-fonts/`
- Kaynak: https://github.com/liberationfonts/liberation-fonts
- Lisans: SIL Open Font License 1.1 (`vendor/liberation-fonts/LICENSE`)
- Dosyalar: Liberation Serif (düz, kalın, italik, kalın italik), Liberation Sans (düz, kalın, italik, kalın italik), Liberation Mono (düz, kalın). Yazı tipi dosyaları değiştirilmeden dağıtılır; üretilen PDF dosyalarına yalnızca kullanılan karakterler gömülür (lisans, yazı tipleriyle oluşturulan belgeleri kapsamaz).
- Kullanıldığı yer: PDF kopyalarında Türkçe karakterli metin (UDF, metin, HTML ve tablo dökümleri). Liberation Serif, Sans ve Mono; Times New Roman, Arial ve Courier New ile aynı karakter genişliklerine sahiptir, bu nedenle satırlar UYAP’taki düzene yakın kırılır.

### SheetJS Community Edition 0.20.3

- Klasör: `vendor/sheetjs/`
- Kaynak: https://cdn.sheetjs.com/ (resmî dağıtım; dosya: `xlsx.full.min.js`)
- Lisans: Apache License 2.0 (`vendor/sheetjs/LICENSE`)
- Kullanıldığı yer: Excel (XLSX, XLS) ve CSV eklerinin okunup PDF’e tablo olarak dökülmesi. Yalnızca okuma için kullanılır.
