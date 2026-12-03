# Gizlilik politikası

**Ürün:** Kâtip – UYAP Vatandaş Toplu Evrak İndirici (Chrome eklentisi)
**Geliştirici:** Mustafa Tosun · [www.mustafatosun.net](https://www.mustafatosun.net)
**Yürürlük tarihi:** 4 Aralık 2026

## Özet

Kâtip hiçbir kişisel veriyi toplamaz, dışarıya göndermez, satmaz veya üçüncü kişilerle paylaşmaz. Eklenti yalnızca kullanıcının bilgisayarında çalışır ve yalnızca UYAP Vatandaş Portal (`vatandas.uyap.gov.tr`) sayfasında işlem yapar. Kullanım koşulları [kullanıcı sözleşmesinde](SOZLESME.md) yer alır.

## İşlenen bilgiler ve amaçları

| Bilgi | Nerede işlenir | Amaç | Saklama |
|---|---|---|---|
| Açık dava dosyasının başlığı ve evrak listesi (evrak adları, tarihleri, klasörleri) | Yalnızca `vatandas.uyap.gov.tr` sekmesinde, bellekte | Evrakları bulmak, dosya adlarını oluşturmak | Saklanmaz; sekme kapanınca silinir |
| Evrak dosyalarının kendisi | Chrome’un indirme işlemi; ayarlarda veya eşitlemede bir klasör seçildiyse eklentinin yazma belgesi | Kullanıcının istediği klasöre kaydetmek | Yalnızca kullanıcının bilgisayarında, kullanıcının seçtiği klasörde; eklenti kopya tutmaz |
| İndirme yeri olarak seçilen klasöre erişim kaydı (klasör adı ve Chrome’un verdiği erişim anahtarı; tam yol değil) | Eklentinin tarayıcıdaki yerel veritabanı (IndexedDB) | Seçimi hatırlamak ve evrakları o klasöre yazmak | Kullanıcı “Chrome indirme klasörünü kullan” diyene veya eklentiyi kaldırana kadar |
| Tamamlanan evrakların tek yönlü SHA-256 özetleri | `chrome.storage.local` (tarayıcının yerel deposu) | Yarım kalan indirmeye kaldığı yerden devam etmek | Kullanıcı “indirme geçmişini sıfırla” diyene veya eklentiyi kaldırana kadar |
| Eklenti ayarları (klasör adı, klasör yapısı, ek yerleşimi, hız vb.) | `chrome.storage.local` | Ayarları hatırlamak | Eklenti kaldırılana kadar |
| Uzun yollar için yapılan kısaltma seçimi (kullanıcının girdiği dava klasörü adı ya da evrak türlerinin kısa biçimleri), dava dosyasının tek yönlü özetiyle eşleştirilmiş olarak | `chrome.storage.local` | Sonraki indirmelerde ve eşitlemede aynı adları kullanmak | Kullanıcı “indirme geçmişini sıfırla” diyene veya eklentiyi kaldırana kadar |
| Kullanıcı sözleşmesinin kabul kaydı (sözleşme sürümü ve kabul tarihi) | `chrome.storage.local` | Sözleşme kabul edilmeden işlem yapılmamasını sağlamak; sözleşme değiştiğinde yeniden onay istemek | Eklenti kaldırılana kadar |
| Eşitleme için seçilen klasördeki dosyaların adları ve boyutları | Eşitleme sayfasında, bellekte | Klasörü dava dosyasıyla karşılaştırmak | Saklanmaz |

Özetler, evrak kimliği (`evrak_id`), ad veya içerik barındırmaz ve geri çözülemez.

## İşlenmeyen bilgiler

- Parola, e-Devlet veya e-İmza bilgileri
- Çerezler, oturum anahtarları veya portalın evrak kimlikleri
- Evrak içerikleri: Chrome’un indirme klasörü kullanıldığında eklenti dosyaları okumaz. Bir klasör seçildiğinde evrak, yalnızca o klasöre yazılmak üzere bellekte bir kez işlenir; incelenmez, saklanmaz ve hiçbir yere gönderilmez.
- Tarama geçmişi, konum veya cihaz bilgileri

## Ağ bağlantıları

Eklentinin kendi sunucusu yoktur ve herhangi bir sunucuya istek göndermez. Analitik, reklam veya hata raporlama aracı içermez. Evraklar, kullanıcının açık oturumu üzerinden doğrudan UYAP Vatandaş Portal’dan indirilir. Bir klasör seçildiğinde, evrak gerektiğinde aynı oturumla ve yalnızca UYAP Vatandaş Portal’dan yeniden istenebilir.

## İzinler

| İzin | Neden gerekli |
|---|---|
| `vatandas.uyap.gov.tr` erişimi | Evrak ağacını okumak ve portalın “Kaydet” akışını başlatmak |
| `downloads` | İndirmelerin tamamlandığını izlemek, dosyaları doğru klasöre ve adla kaydetmek, oturum sona erdiğinde gelen hata sayfasını silmek |
| `storage` | Ayarları ve tamamlanan evrakların özetlerini yerel olarak saklamak |
| `scripting` | Eklenti kurulmadan önce açılmış UYAP sekmesinde çalışabilmek |
| `offscreen` | Kullanıcı bir indirme yeri seçtiğinde, evrakları o klasöre yazan görünmez eklenti belgesini çalıştırmak |

## Verilerin silinmesi

- Bir dava dosyasının indirme geçmişi, eklenti penceresindeki **Ayarlar › Bu dosyanın indirme geçmişini sıfırla** ile silinir.
- Eklenti Chrome’dan kaldırıldığında tüm yerel kayıtlar Chrome tarafından silinir.
- İndirilen evraklar kullanıcının bilgisayarındadır ve kullanıcı tarafından yönetilir.

## Çocukların gizliliği

Eklenti 18 yaşından küçüklere yönelik değildir ve hiçbir kullanıcıdan veri toplamaz.

## Değişiklikler

Bu politika değişirse güncel metin bu sayfada yayımlanır ve yürürlük tarihi güncellenir.

## İletişim

Sorular için: [www.mustafatosun.net](https://www.mustafatosun.net) veya projenin GitHub sayfasındaki “Issues” bölümü.
