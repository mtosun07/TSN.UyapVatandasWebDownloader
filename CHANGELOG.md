# Değişiklik günlüğü

Bu dosyada her sürümdeki önemli değişiklikler listelenir. Sürüm numaraları [anlamsal sürümleme](https://semver.org/lang/tr/) kurallarına uyar.

## Yayımlanmamış

## 1.1.0 – 2026-12-04

### Eklenenler

- Klasör yapısı seçeneklerinin iki grupta sunulması: UYAP klasör yapısını koruyan (UYAP’taki klasör yapısı) ve korumayan (tüm evraklar dava klasöründe, her esas için ayrı klasör)
- Eklerin yerleşiminin klasör yapısından ayrı bir ayar olarak her yapıda geçerli olması: ana evrakın yanında, eki olan evraklar kendi klasöründe, her ana evrak kendi klasöründe
- Ayarlarda, seçilen klasör yapısı ve ek yerleşimine göre örnek klasör ağacı gösterilmesi
- Uzun dosya yollarının indirme başlamadan hesaplanması; yol sınırı aşıldığında dava klasörü adının ya da dosya adlarındaki evrak türlerinin nasıl kısaltılacağının kullanıcıya sorulması ve seçimin dava dosyası için saklanması
- “Son 20 tekrarlarını atla” ayarı kapalıyken her klasör yapısında “Dosyaya Eklenen Son 20 Evrak” klasörünün ayrıca oluşturulması

### Değişenler

- Dosya ve klasör adlarında her bilginin yolda bir kez yer alması: üst klasörün taşıdığı esas ve evrak türü dosya adında tekrarlanmaz; evrak klasöründeki dosyalar yalnızca `anaevrak`, `ek-001` … adlarını alır
- Esas numarasının dosya adlarında ayırıcısız yazılması (`2024/999` → `2024999`); esası belirlenemeyen evraklarda `dosyanoyok` yazılması
- “Tüm Evraklar” klasörünün yalnızca yanında başka bir klasör (“Diğer Evraklar” ya da “Dosyaya Eklenen Son 20 Evrak”) oluştuğunda açılması
- Dava klasörü adının hiçbir durumda kısaltılmaması
- Ana klasör adı için 36 karakter sınırının her yerde aynı uygulanması
- İndirmenin, bütün sayfalar okunup bütün yollar hesaplandıktan sonra başlaması

### Uyumluluk

- 1.0 ile indirilmiş klasörler yeni adlandırmayla eşleşmez; bu klasörlerle eşitleme yapılırken evraklar eksik görünür. Yeni adlandırmayla temiz bir klasöre indirme yapılması önerilir.

## 1.0.0 – 2026-12

İlk genel sürüm.

- UYAP Vatandaş Portal’da açık dava dosyasının tanınması; dosya numarası, mahkeme, ana evrak ve ek sayılarının indirmeden önce gösterilmesi
- Tüm klasörlerin, alt klasörlerin, eklerin ve sayfaların tek seferde dolaşılması; portalın “Kaydet” akışıyla indirme
- UYAP’taki klasör yapısının (“Tüm Evraklar” › esas › evrak türü) yerel klasörlerde korunması
- Dört klasörleme seçeneği: ekler ana evrakın yanında (varsayılan), ekli evraklar kendi klasöründe, her ana evrak kendi klasöründe, tüm evraklar tek klasörde
- Tarih, birim evrak numarası ve evrak türüyle başlayan sıralanabilir dosya adları
- “Dosyaya Eklenen Son 20 Evrak” kayıtlarının “Tüm Evraklar” altındakilerle karşılaştırılması; yalnızca orada bulunanların “Diğer Evraklar” klasörüne kaydedilmesi
- İndirme yeri seçimi: evrakların Chrome indirme klasörüne ya da kullanıcının seçtiği bir klasöre kaydedilmesi, seçimin hatırlanması
- Önceki indirme klasörüyle eşitleme: klasörün dava dosyasıyla karşılaştırılması, uyumsuzluk uyarısı, hatalı dosyaların ayıklanması ve yalnızca eksiklerin indirilmesi
- Oturum süresi dolduğunda gelen hata sayfasının kaydedilmemesi, indirmenin duraklatılması ve yeniden girişten sonra devam edilmesi
- Eşzamanlı indirme sınırı, bekleme süresi, duraklatma, devam ettirme ve durdurma; arka plandaki sekmede de aynı hızla çalışma
- Başarısız evrakların raporlanması ve yeniden denenmesi; tamamlanan evrakların tekrar indirilmemesi
- Kullanıcı sözleşmesi: ilk açılışta tam metin, açık onay alınmadan hiçbir işlem yapılmaması, sözleşme değiştiğinde yeniden onay istenmesi
- Yalnızca UYAP Vatandaş Portal’da çalışma; diğer sayfalarda kapsam bilgisinin gösterilmesi
- UYAP sayfasında küçük ilerleme paneli; açık ve koyu tema desteği
