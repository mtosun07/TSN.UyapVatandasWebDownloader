<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Kâtip simgesi">
</p>

<h1 align="center">Kâtip</h1>

<p align="center">
  UYAP Vatandaş Portal’daki bir dava dosyasının tüm evraklarını ve eklerini,<br>
  klasör düzeni korunarak tek seferde bilgisayara indiren ücretsiz Chrome eklentisi.
</p>

<p align="center">
  <img src="docs/acilir-pencere.png" width="380" alt="Kâtip açılır penceresi: dava dosyası ve evrak sayıları">
</p>

> **Resmî bir uygulama değildir.** Kâtip, T.C. Adalet Bakanlığı veya UYAP ile bağlantılı değildir; kamu yararı amacıyla, ücretsiz ve bağımsız olarak geliştirilmiştir.
> Portalda yalnızca kullanıcının kendi oturumuyla zaten erişebildiği evraklar, portalın kendi “Kaydet” işlemiyle indirilir.

> **Kapsam.** Kâtip yalnızca **UYAP Vatandaş Portal** (`vatandas.uyap.gov.tr`) için geliştirilmiştir. **Avukat Portal** ve diğer UYAP portallarında çalışması garanti edilmez; bu portallarda kullanılması amaçlanmamıştır.

> **Kullanıcı sözleşmesi.** Eklenti, [kullanıcı sözleşmesi](SOZLESME.md) ilk açılışta tam metin olarak gösterilip açıkça kabul edilmeden hiçbir işlem yapmaz. Kullanım kararı ve sonuçları kullanıcıya aittir; güncelleme veya destek garantisi verilmez.

---

## İçindekiler

- [Ne işe yarar](#ne-işe-yarar)
- [Kapsam](#kapsam)
- [Özellikler](#özellikler)
- [Kurulum](#kurulum)
- [Kullanım](#kullanım)
- [Oturum süresi dolduğunda](#oturum-süresi-dolduğunda)
- [Önceki indirme klasörüyle eşitleme](#önceki-indirme-klasörüyle-eşitleme)
- [Klasör düzeni ve dosya adları](#klasör-düzeni-ve-dosya-adları)
- [Gizlilik](#gizlilik)
- [Kullanıcı sözleşmesi](#kullanıcı-sözleşmesi)
- [Sık sorulan sorular](#sık-sorulan-sorular)
- [Geliştirme](#geliştirme)
- [Katkıda bulunma](#katkıda-bulunma)
- [Lisans](#lisans)

## Ne işe yarar

UYAP Vatandaş Portal’da bir dava dosyasındaki evraklar ağaç biçiminde listelenir ve her evrak tek tek seçilip kaydedilir. Yüzlerce, hatta binlerce evrak içeren dosyalarda bu işlem saatler alır.

Kâtip bu işi kullanıcı adına yapar: dosyadaki bütün klasörleri, alt klasörleri, sayfaları ve ekleri dolaşır; her evrak için portalın normal “Kaydet” akışını kullanır ve dosyaları anlaşılır adlarla, düzenli klasörlere kaydeder.

## Kapsam

| Portal | Durum |
|---|---|
| UYAP Vatandaş Portal (`vatandas.uyap.gov.tr`) | Desteklenir |
| UYAP Avukat Portal | Desteklenmez; çalışması garanti edilmez |
| Diğer UYAP portalları (Kurum, Bilirkişi, Arabulucu vb.) | Desteklenmez; çalışması garanti edilmez |

Eklenti penceresi, Vatandaş Portal dışındaki bir sayfada açıldığında bu kapsam bilgisi gösterilir ve hiçbir işlem yapılmaz.

## Özellikler

- **Tek tıkla tüm dosya.** Ana evraklar, ekler, iç içe klasörler ve sayfalama tek seferde dolaşılır.
- **İndirme yeri seçimi.** Evraklar varsayılan olarak Chrome’un indirme klasörüne kaydedilir; ayarlardan istenen herhangi bir klasör seçilebilir ve seçim hatırlanır.
- **UYAP ile aynı klasör yapısı.** Evraklar `İndirilenler\UYAP_Evraklar\<Dosya No - Mahkeme>\` (veya seçilen klasördeki `<Dosya No - Mahkeme>\`) altında, portalda görünen klasör düzeniyle (“Tüm Evraklar” › esas › evrak türü) saklanır. Dört klasörleme seçeneği sunulur.
- **Sıralanabilir dosya adları.** `20240416-1101-genelmuzekkere-anaevrak.udf` biçiminde tarih, birim evrak numarası ve evrak türüyle adlandırılır; ekler ana evrakın hemen arkasında sıralanır. Uzun yollarda klasörler korunur, yalnızca adın tür kısmı kısaltılır.
- **“Son 20 Evrak” tekrarı yok.** “Dosyaya Eklenen Son 20 Evrak” klasöründeki kayıtlar, tüm sayfalar okunduktan sonra “Tüm Evraklar” altındakilerle evrak kimliği ve tarih–numara–tür bilgisiyle karşılaştırılır; yalnızca orada bulunanlar “Diğer Evraklar” klasörüne kaydedilir.
- **Binlerce evrakta kararlı çalışma.** Eşzamanlı indirme sınırı, evraklar arası bekleme, duraklatma, devam ettirme ve durdurma desteklenir.
- **Kaldığı yerden devam.** Tamamlanan evraklar hatırlanır; işlem yeniden başlatıldığında yalnızca eksikler indirilir.
- **Oturum düşmesine karşı koruma.** Portalın oturum süresi dolduğunda gönderdiği hata sayfası (Hata.html) evrak sanılıp kaydedilmez; indirme duraklatılır ve yeniden girişten sonra devam edilir.
- **Klasörle eşitleme.** Daha önce indirilmiş bir klasör dava dosyasıyla birebir karşılaştırılır; hatalı dosyalar ayıklanır, yalnızca eksikler indirilir.
- **Tamamen ücretsiz.** Evrak sayısı sınırı, lisans anahtarı veya üyelik yoktur.

## Kurulum

### Chrome Web Mağazası’ndan

Mağaza sayfasındaki **Chrome’a ekle** düğmesiyle kurulur. Kurulumdan sonra araç çubuğundaki yapboz simgesinden Kâtip’in yanındaki iğneye basılarak simge sabitlenebilir.

### Kaynak koddan (geliştirici modu)

1. Bu depo indirilir ve bir klasöre çıkarılır.
2. Chrome adres çubuğuna `chrome://extensions` yazılır.
3. Sağ üstteki **Geliştirici modu** açılır.
4. **Paketlenmemiş öğe yükle** düğmesiyle deponun kök klasörü (içinde `manifest.json` bulunan klasör) seçilir.

### Önerilen Chrome ayarı

Her evrak için “Farklı kaydet” penceresi açılmaması için `chrome://settings/downloads` sayfasındaki **İndirmeden önce her dosyanın nereye kaydedileceğini sor** seçeneği kapalı olmalıdır.

## Kullanım

1. UYAP Vatandaş Portal’a (`vatandas.uyap.gov.tr`) e-Devlet veya e-İmza ile giriş yapılır.
2. İndirilecek dava dosyası açılır ve **Evrak** sekmesine geçilir. Sekme açık değilse eklenti penceresindeki **Evrak sekmesini aç** düğmesi de kullanılabilir.
3. Araç çubuğundaki Kâtip simgesine basılır. Pencerede dosya numarası, mahkeme ve bulunan evrak sayıları görünür.
4. **Tümünü indir** düğmesine basılır. İlerleme hem eklenti penceresinde hem de UYAP sayfasının sağ altındaki küçük panelde izlenebilir.
5. İndirilemeyen evrak olursa işlem sonunda listelenir ve **Başarısız evrakları yeniden dene** düğmesiyle yalnızca bunlar indirilir.

> İlk toplu indirmede Chrome adres çubuğunda “Birden fazla dosya indirme engellendi” simgesi çıkarsa, simgeye basılıp `vatandas.uyap.gov.tr` için **her zaman izin ver** seçilmeli ve eklentide **Devam et** düğmesine basılmalıdır. Bu izin, Chrome’un güvenlik kuralı gereği yalnızca kullanıcı tarafından verilebilir.

## Oturum süresi dolduğunda

Portal, bir süre sonra oturumu sonlandırır ve evrak yerine küçük bir hata sayfası göndermeye başlar. Bu durumda:

- Hata sayfası diske kaydedilmeden silinir; ilgili evrak “indirildi” sayılmaz.
- İndirme otomatik olarak duraklatılır, eklenti simgesinde kırmızı **!** işareti belirir.
- Yeniden giriş yapıldıktan sonra:
  - **Sayfa yenilenmediyse** eklenti penceresindeki **Giriş yaptım, devam et** düğmesine basılır.
  - **Sayfa yenilendiyse** dava dosyası yeniden açılıp **Kalanları indir** düğmesine basılır. Tamamlanan evraklar atlanır.

## Önceki indirme klasörüyle eşitleme

Daha önce (örneğin başka bir bilgisayarda ya da oturum düşmesi yaşanmış bir indirmede) oluşturulmuş klasörden devam etmek için kullanılır.

1. Dava dosyası ve Evrak sekmesi açıkken eklenti penceresinde **Önceki indirme klasörüyle eşitle** satırına basılır. Yeni sekmede eşitleme sayfası açılır.
2. **Listeyi oku** ile dava dosyasındaki tüm evraklar okunur. Bu adımda hiçbir dosya indirilmez.
3. **Klasör seç** ile önceki indirme klasörü seçilir (örneğin `Masaüstü\UYAP_Evraklar\2024-999 - Örnek 1. Asliye Hukuk Mahkemesi`). Bir üst klasör olan `UYAP_Evraklar` da seçilebilir.
4. Sonuç tablosunda klasörde doğrulanan, indirilecek ve hatalı dosya sayıları görünür.
   - Klasör adı dava dosyasıyla uyuşmuyorsa ya da klasörde bu dosyaya ait olmayan dosyalar varsa *“Bu klasördeki dosyalar bu dava dosyasına ait değil gibi görünüyor”* uyarısı gösterilir. Bu durumda eşitleme, ancak **yine de devam edilsin** kutusu işaretlenirse yapılır.
5. **Eşitle** ile doğrulanan evraklar tamamlandı olarak işaretlenir ve (seçiliyse) hatalı dosyalar silinir. Ardından **Eksik evrakları indir** ile yalnızca eksikler indirilir.

Eşitlemenin doğru sonuç vermesi için **Ayarlar** bölümündeki seçeneklerin (özellikle klasör düzeni) ilk indirmedeki gibi bırakılması gerekir.

## Klasör düzeni ve dosya adları

### Klasörleme seçenekleri

**Ayarlar › Evrakların klasör düzeni** bölümünden seçilir:

| Seçenek | Açıklama |
|---|---|
| **Ekler ana evrakın yanında** (varsayılan) | Ana evrak ve ekleri aynı tür klasörüne yan yana kaydedilir. |
| **Ekli evraklar kendi klasöründe** | Eki olan her ana evrak, ekleriyle birlikte ayrı bir klasöre kaydedilir; eki olmayanlar klasör açılmadan kaydedilir. |
| **Her ana evrak kendi klasöründe** | Eki olsun olmasın her ana evrak için ayrı klasör açılır. |
| **Tüm evraklar tek klasörde** | UYAP klasör yapısı uygulanmaz; bütün evraklar dava klasörüne kaydedilir, esas bilgisi dosya adına eklenir. |

Örnek (varsayılan düzen):

```
UYAP_Evraklar\2024-999 - Örnek 1. Asliye Hukuk Mahkemesi\
├── Tüm Evraklar\
│   ├── 2024-999 (Hukuk Dava Dosyası)\
│   │   ├── Genel Müzekkere\
│   │   │   ├── 20240416-1101-genelmuzekkere-anaevrak.udf
│   │   │   ├── 20240416-1101-genelmuzekkere-ek-001.zip
│   │   │   └── 20240420-1102-genelmuzekkere.udf
│   │   └── Reddiyat Fişi (Posta Reddiyat)\
│   │       └── 20240419-1103-reddiyatfisipostareddiyat.udf
│   └── 2024-1001 (Hukuk Tevzi Dosyası)\…
└── Diğer Evraklar\           (yalnızca “Son 20 Evrak” klasöründe bulunanlar)
```

UYAP’taki klasör adlarının sonundaki evrak sayısı (örneğin “Beyan Dilekçesi (10)”) yerel klasör adına aktarılmaz.

### Dosya adı biçimi

```
YYYYMMDD-<evrakno>-<evrakturu><sonek>.<uzantı>
```

| Parça | Açıklama |
|---|---|
| `YYYYMMDD` | Evrakın onay tarihi (yoksa sisteme gönderildiği tarih) |
| `evrakno` | Birim evrak numarası; numarası olmayan evraklarda `nosuz` |
| `evrakturu` | UYAP evrak türü/klasör adı, Türkçe karakterler sadeleştirilerek yalnızca `a-z0-9` ile (örn. `gerekcelikararevraki`) |
| `sonek` | Eki olan ana evrakta `-anaevrak`, eklerde `-ek-001`, `-ek-002` …; eki olmayan ana evrakta yoktur |
| `uzantı` | UYAP’ın gönderdiği uzantı; uzantısız gönderilen dosyalar uzantısız bırakılır |

“Tüm evraklar tek klasörde” seçeneğinde esas bilgisi eklenir:

```
YYYYMMDD-<esasno>-<esasturu>-<evrakno>-<evrakturu><sonek>.<uzantı>
20240416-2024-999-hukukdavadosyasi-1101-genelmuzekkere-anaevrak.udf
```

Aynı adı alacak ikinci bir evrakta ad, sonekten önce `-2`, `-3` ile ayrılır (`…-genelmuzekkere-2-anaevrak.udf`, `…-genelmuzekkere-2-ek-001.pdf`); böylece her evrakın ekleri kendi ana evrakının hemen arkasında kalır.

## Gizlilik

- Hiçbir veri dışarıya gönderilmez. Eklenti yalnızca `vatandas.uyap.gov.tr` sayfasında, kullanıcının açık oturumu içinde çalışır; başka hiçbir sunucuyla bağlantı kurmaz.
- Parola, çerez, oturum anahtarı, evrak içeriği veya portalın evrak kimlikleri (`evrak_id`) saklanmaz.
- Tamamlanan evraklar, kimlik bilgisi içermeyen tek yönlü SHA-256 özetleriyle yalnızca tarayıcının yerel deposunda hatırlanır.
- Ayrıntılar: [Gizlilik politikası](GIZLILIK.md)

## Kullanıcı sözleşmesi

Kâtip’in kullanımı [kullanıcı sözleşmesine](SOZLESME.md) tabidir. Sözleşme ilk açılışta tam metin olarak gösterilir; kutucuk işaretlenip **Kabul ediyorum** düğmesine basılmadan eklenti hiçbir işlem yapmaz. Onay, sözleşme sürümüyle birlikte yalnızca tarayıcıda saklanır. Sözleşmenin yeni bir sürümü yayımlandığında yeniden onay istenir. Metin, eklenti penceresindeki **Ayarlar › Kullanıcı sözleşmesini oku** bağlantısıyla her zaman yeniden okunabilir.

Özetle: yazılım kamu yararı amacıyla ve ücretsiz sunulur; kullanım kararı ve sonuçları kullanıcıya aittir; güncelleme veya destek garantisi yoktur; eklenti yalnızca kullanıcının bilgisayarında çalışır ve dışarıya veri aktarmaz. Uygunluk, herkese açık kaynak kodu incelenerek değerlendirilebilir.

## Sık sorulan sorular

**Kaç evrak indirilebilir?**
Evrak sayısı sınırı yoktur; binlerce evrak içeren dava dosyalarında çalışacak biçimde tasarlanmıştır.

**Avukat Portal’da çalışır mı?**
Hayır. Kâtip yalnızca UYAP Vatandaş Portal (`vatandas.uyap.gov.tr`) için geliştirilmiştir. Avukat Portal ve diğer UYAP portallarında çalışması garanti edilmez.

**İndirme sürerken başka sekmeye geçilebilir mi?**
Geçilebilir. Chrome, birkaç dakikadan uzun süre arka planda kalan sekmelerin zamanlayıcılarını dakikada bire kadar yavaşlatır; Kâtip’in bekleme adımları bu nedenle eklentinin arka plan servisi tarafından yönetilir ve indirme arka planda da aynı hızla sürer. UYAP sekmesi kapatılmamalı ve sayfası yenilenmemelidir.

**İndirme yarıda kaldı, baştan mı başlamalıyım?**
Hayır. Aynı dava dosyasında **Kalanları indir** düğmesine basılması yeterlidir; tamamlanan evraklar atlanır. İndirme geçmişi silinmişse ya da başka bir bilgisayardan devam ediliyorsa [klasörle eşitleme](#önceki-indirme-klasörüyle-eşitleme) kullanılır.

**Dosyalar nereye kaydediliyor?**
Varsayılan olarak Chrome’un indirme klasörü altında, ayarlardan değiştirilebilen ana klasör adıyla (varsayılan `UYAP_Evraklar`). **Ayarlar › İndirme yeri › Değiştir** ile başka bir klasör seçilebilir; seçim hatırlanır ve dava klasörleri doğrudan o klasörün içine açılır. Chrome eklentilerin indirmelerini yalnızca kendi indirme klasörüne yönlendirebildiğinden, başka bir klasör seçildiğinde evraklar Kâtip tarafından o klasöre yazılır. Chrome yeniden başlatıldıktan sonraki ilk indirmede izin bir kez daha sorulur; bu soruda her ziyarette izin verme seçeneği seçilirse izin kalıcı olur ve bir daha sorulmaz.

**Eşitlemede eksik evraklar nereye indiriliyor?**
Eşitleme sayfasında seçilen klasöre. Dava klasörünü içeren üst klasör seçildiyse, bu klasörün sonraki indirmeler için de indirme yeri olarak hatırlanması seçilebilir.

**Portal arayüzü değişirse ne olur?**
Beklenmeyen bir sayfa yapısıyla karşılaşıldığında işlem güvenli biçimde durdurulur ve açıklayıcı bir mesaj gösterilir. Böyle bir durumun hata bildirimi olarak iletilmesi düzeltmeyi hızlandırır.

## Geliştirme

Proje derleme adımı gerektirmez; Chrome Manifest V3 ve sade JavaScript ile yazılmıştır.

```
├── manifest.json
├── _locales/tr/           Eklenti adı ve açıklaması
├── icons/                 Eklenti simgeleri
├── src/
│   ├── background/        Servis çalışanı: indirme takibi, dosya adlandırma, yerel kayıtlar
│   ├── content/           UYAP sayfasında çalışan betikler: evrak ağacı, sayfalama, Kaydet akışı
│   ├── popup/             Eklenti penceresi
│   ├── sync/              Klasörle eşitleme sayfası
│   ├── agreement/         Kullanıcı sözleşmesi ve onay sayfası
│   ├── folder/            İndirme yeri seçimi sayfası
│   ├── writer/            Evrakları seçilen klasöre yazan görünmez belge
│   ├── shared/            Ortak modüller: klasör düzeni ve adlandırma, özetleme, klasör karşılaştırma
│   └── ui/                Ortak tasarım değişkenleri
├── tests/                 Birim ve uçtan uca testler, sahte UYAP sayfası
├── scripts/paketle.mjs    Kurulum paketi (ZIP) üretir
├── docs/                  README görselleri
└── SOZLESME.md            Kullanıcı sözleşmesi (eklentide de gösterilir)
```

Gereksinim: Node.js 20 veya üzeri, uçtan uca testler için Google Chrome.

```bash
# Birim testleri
node --test tests/unit.test.mjs

# Uçtan uca testler (yerel sahte UYAP sunucusu + gerçek Chrome)
node tests/e2e-chrome.test.mjs

# Kurulum paketi (varsayılan: proje klasörünün yanındaki katip-paket/)
node scripts/paketle.mjs [hedef-klasör]
```

Uçtan uca testlerde Chrome yolu `CHROME_BIN` ortam değişkeniyle değiştirilebilir; `E2E_SKIP_FALLBACK=1` uzun süren alternatif indirme senaryosunu atlar. Planlanan klasör ve dosya adları her platformda denetlenir; Linux’taki başsız Chrome dosya adı önerilerini uygulamadığından, diskteki adların denetimi yalnızca Windows’ta (veya `E2E_STRICT_NAMING=1` ile) zorunlu tutulur.

## Katkıda bulunma

Hata bildirimleri, öneriler ve kod katkıları memnuniyetle karşılanır. Ayrıntılar [CONTRIBUTING.md](CONTRIBUTING.md) dosyasındadır. Güvenlik açıkları için [SECURITY.md](SECURITY.md) dosyasındaki yol izlenmelidir.

## Lisans

© 2026 Mustafa Tosun · [www.mustafatosun.net](https://www.mustafatosun.net)

Kâtip, [Creative Commons Atıf-GayriTicari-AynıLisanslaPaylaş 4.0 Uluslararası (CC BY-NC-SA 4.0)](https://creativecommons.org/licenses/by-nc-sa/4.0/deed.tr) lisansıyla yayımlanmaktadır:

- **Atıf:** Kullanımda ve türetilen çalışmalarda Mustafa Tosun’a ve bu projeye atıf yapılması zorunludur.
- **Gayriticari:** Ticari amaçla kullanılamaz, satılamaz, ücretli bir hizmetin parçası yapılamaz.
- **Aynı lisansla paylaşım:** Türetilen çalışmalar yalnızca aynı lisansla paylaşılabilir; ticari kullanıma izin veren başka bir lisansla yeniden lisanslanamaz.

Ticari kullanım yasağı nedeniyle Kâtip, Open Source Initiative tanımı kapsamında “açık kaynak” sayılmaz; kaynak kodu herkesin incelemesine açık, ticari olmayan kullanıma izin verilen bir yazılımdır.

Tam metin: [LICENSE](LICENSE)
