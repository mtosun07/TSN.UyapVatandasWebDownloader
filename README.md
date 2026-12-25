<p align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="Kâtip simgesi">
</p>

<h1 align="center">Kâtip</h1>

<p align="center">
  UYAP Vatandaş Portal’daki bir dava dosyasının tüm evraklarını ve eklerini,<br>
  klasör düzeni korunarak tek seferde bilgisayara indiren ücretsiz Chrome eklentisi.
</p>

<p align="center">
  <a href="https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/releases/latest"><img src="https://img.shields.io/github/v/release/mtosun07/TSN.UyapVatandasWebDownloader?label=s%C3%BCr%C3%BCm&color=blue" alt="Son sürüm"></a>
  <a href="#lisans"><img src="https://img.shields.io/badge/lisans-Kamu%20Yarar%C4%B1%20Bireysel%20Kullan%C4%B1m%201.0-blue" alt="Lisans: Kamu Yararı Bireysel Kullanım Lisansı 1.0"></a>
  <a href="#kurulum"><img src="https://img.shields.io/badge/Chrome-110%2B-blue" alt="Chrome 110 ve üzeri"></a>
  <a href="#kapsam"><img src="https://img.shields.io/badge/kapsam-UYAP%20Vatanda%C5%9F%20Portal-blue" alt="Kapsam: yalnızca UYAP Vatandaş Portal"></a>
</p>

<p align="center">
  <a href="https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/releases/latest"><b>Son sürümü indir</b></a> ·
  <a href="#kurulum">Kurulum</a> ·
  <a href="#kullanım">Kullanım</a> ·
  <a href="#özellikler">Özellikler</a> ·
  <a href="#sık-sorulan-sorular">Sık sorulan sorular</a> ·
  <a href="CHANGELOG.md">Değişiklikler</a>
</p>

<p align="center">
  <img src="docs/acilir-pencere.png" width="360" alt="Eklenti penceresi: açık dava dosyası, evrak sayıları ve Tümünü indir düğmesi">
  &nbsp;&nbsp;
  <img src="docs/indirme-suruyor.png" width="360" alt="Eklenti penceresi: indirme sürüyor, 37 dosyadan 16’sı indirildi">
</p>

> **Resmî bir uygulama değildir.** Kâtip; T.C. Adalet Bakanlığı, UYAP, e-Devlet veya herhangi bir kamu kurumuyla bağlantılı değildir ve bu kurumlarca onaylanmamıştır. “UYAP” adı yalnızca eklentinin çalıştığı hizmeti belirtmek için geçer. Kâtip, kamu yararı amacıyla, ücretsiz ve bağımsız olarak geliştirilmiştir.
> Portalda yalnızca kullanıcının kendi oturumuyla zaten erişebildiği evraklar, portalın kendi indirme işlemiyle (“Kaydet” ile aynı işlem) indirilir.

> **Kamu yararı bildirimi.** Bu yazılım kamu yararına geliştirilmiştir; yalnızca gerçek kişilerin kişisel kullanımına açıktır. Kurumlar (şirketler, dernekler, vakıflar, kamu kurum ve kuruluşları dahil), ticari ve mesleki kullanım lisans dışıdır ([Lisans](#lisans)).

> **Kapsam.** Kâtip yalnızca **UYAP Vatandaş Portal** (`vatandas.uyap.gov.tr`) için geliştirilmiştir. **Avukat Portal** ve diğer UYAP portallarında çalışması garanti edilmez; bu portallarda kullanılması amaçlanmamıştır.

> **Kullanıcı sözleşmesi.** Eklenti, [kullanıcı sözleşmesi](SOZLESME.md) ilk açılışta tam metin olarak gösterilip açıkça kabul edilmeden hiçbir işlem yapmaz. Kullanım kararı ve sonuçları kullanıcıya aittir; güncelleme veya destek garantisi verilmez.

---

## İçindekiler

| Konu | Bölümler |
|---|---|
| **Başlangıç** | [Ne işe yarar](#ne-işe-yarar) · [Ekran görüntüleri](#ekran-görüntüleri) · [Kapsam](#kapsam) · [Özellikler](#özellikler) · [Kurulum](#kurulum) · [Kullanım](#kullanım) |
| **İndirme** | [Seçerek indirme ve yeni evraklar](#seçerek-indirme-ve-yeni-evraklar) · [Birden çok davanın indirilmesi](#birden-çok-davanın-indirilmesi) · [Aynı anda birden çok iş](#aynı-anda-birden-çok-iş) · [Eklerin sayısı ve “Ekleri Göster”](#eklerin-sayısı-ve-ekleri-göster) · [Oturum süresi dolduğunda](#oturum-süresi-dolduğunda) · [Önceki indirme klasörüyle eşitleme](#önceki-indirme-klasörüyle-eşitleme) |
| **İndirilen dosyalar** | [Dava dosyası dizini ve bütünlük raporu](#dava-dosyası-dizini-ve-bütünlük-raporu) · [İndirilen davalar](#i̇ndirilen-davalar) · [Dava klasörünü ZIP olarak kaydetme](#dava-klasörünü-zip-olarak-kaydetme) · [PDF’e çevirme ve birleşik PDF](#pdfe-çevirme-ve-birleşik-pdf) · [Klasör düzeni ve dosya adları](#klasör-düzeni-ve-dosya-adları) |
| **Takip ve kişisel** | [Dava takibi](#dava-takibi) · [Duruşmalar](#duruşmalar) · [Notlar](#notlar) · [Hatırlatıcılar](#hatırlatıcılar) |
| **Portal** | [UYAP Vatandaş Portal’da Kâtip](#uyap-vatandaş-portalda-kâtip) · [Dava dosyası gizleme ve gizliliğin kaldırılması](#dava-dosyası-gizleme-ve-gizliliğin-kaldırılması) |
| **Ayarlar ve veriler** | [Görünüm ve ayarlar](#görünüm-ve-ayarlar) · [Yedekleme ve geri yükleme](#yedekleme-ve-geri-yükleme) · [Kâtip parolası ve etkinlik kaydı](#kâtip-parolası-ve-etkinlik-kaydı) · [Tanılama dosyası](#tanılama-dosyası) · [Tüm verileri sıfırla](#tüm-verileri-sıfırla) · [Hakkında ve güncellemeler](#hakkında-ve-güncellemeler) |
| **Proje** | [Gizlilik](#gizlilik) · [Kullanıcı sözleşmesi](#kullanıcı-sözleşmesi) · [Sık sorulan sorular](#sık-sorulan-sorular) · [Geliştirme](#geliştirme) · [Katkıda bulunma](#katkıda-bulunma) · [Lisans](#lisans) |

## Ne işe yarar

UYAP Vatandaş Portal’da bir dava dosyasındaki evraklar ağaç biçiminde listelenir ve her evrak tek tek seçilip kaydedilir. Yüzlerce, hatta binlerce evrak içeren dosyalarda bu işlem saatler alır.

Kâtip bu işi kullanıcı adına yapar: dosyadaki bütün klasörleri, alt klasörleri, sayfaları ve ekleri dolaşır; her evrak için portalın kendi indirme işlemini (evraka çift tıklama; portal bunu bağlamamışsa “Kaydet” menüsü) kullanır ve dosyaları anlaşılır adlarla, düzenli klasörlere kaydeder.

## Ekran görüntüleri

Görüntülerdeki dava, mahkeme ve kişi bilgileri örnektir. Görüntüye basıldığında ilgili bölüm açılır.

<table>
  <tr>
    <td width="50%" valign="top">
      <a href="#birden-çok-davanın-indirilmesi"><img src="docs/birden-cok-dava.png" alt="Birden çok dava"></a><br>
      <b>Birden çok dava</b><br>Davalar listeden seçilir, sırayla kendi klasörlerine iner.
    </td>
    <td width="50%" valign="top">
      <a href="#dava-dosyası-dizini-ve-bütünlük-raporu"><img src="docs/dava-dizini.png" alt="Dava dizini"></a><br>
      <b>Dava dizini</b><br>İndirilen evraklar aranır, süzülür ve dizinden açılır.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="#dava-takibi"><img src="docs/dava-takibi.png" alt="Dava takibi"></a><br>
      <b>Dava takibi</b><br>Takip edilen davalara eklenen yeni evraklar gösterilir.
    </td>
    <td width="50%" valign="top">
      <a href="#duruşmalar"><img src="docs/durusmalar.png" alt="Duruşmalar"></a><br>
      <b>Duruşmalar</b><br>Duruşmalar sorgulanır; takvim ya da e-tablo olarak kaydedilir.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <a href="#notlar"><img src="docs/notlar.png" alt="Notlar"></a><br>
      <b>Notlar</b><br>Davaya ya da evraka bağlı, şifreli saklanan notlar.
    </td>
    <td width="50%" valign="top">
      <a href="#hatırlatıcılar"><img src="docs/hatirlaticilar.png" alt="Hatırlatıcılar"></a><br>
      <b>Hatırlatıcılar</b><br>Bir kez, yinelenen ya da tarihsiz hatırlatıcılar.
    </td>
  </tr>
</table>

## Kapsam

| Portal | Durum |
|---|---|
| UYAP Vatandaş Portal (`vatandas.uyap.gov.tr`) | Desteklenir |
| UYAP Avukat Portal | Desteklenmez; çalışması garanti edilmez |
| Diğer UYAP portalları (Kurum, Bilirkişi, Arabulucu vb.) | Desteklenmez; çalışması garanti edilmez |

Eklenti penceresi, Vatandaş Portal dışındaki bir sayfada açıldığında bu kapsam bilgisi gösterilir ve hiçbir işlem yapılmaz.

## Özellikler

- **Tek tıkla tüm dosya.** Ana evraklar, ekler, iç içe klasörler ve sayfalama tek seferde dolaşılır.
- **Birden çok dava, tek seferde.** Bütün davaların listesi (seçilen yargı türlerinde) alınır, tablodan seçilen davalar sırayla açılıp kendi klasörlerine indirilir.
- **İşler sıraya girer.** Bir iş sürerken istenen başka iş reddedilmez, sıraya alınır. Süren indirme, kısa işlere (duruşma sorgusu, dava listesi, gizleme gibi) iki evrak arasında yer verir ve kaldığı evraktan sürer. Süren ve bekleyen işler her Kâtip sayfasında ve **İşler** sayfasında görünür.
- **Duruşma takvimi.** Duruşmalar UYAP’ın Duruşma Sorgulama sayfasından, istenen dönem için 30 günlük sorgularla okunur; süzülüp seçilen duruşmalar takvim dosyası (.ics), e-tablo (.xlsx), CSV ya da metin olarak kaydedilir. Son okunan duruşmalar saklanır; yeni duruşma olup olmadığı tek düğmeyle denetlenir.
- **Seçerek indirme.** Evraklar türe, tarih aralığına ve metne göre süzülüp UYAP’taki klasör düzeninde tek tek işaretlenerek indirilebilir; dosya adları seçimden bağımsızdır.
- **Son indirmeden bu yana yeni evraklar.** Dava dosyası açıldığında son indirmeden sonra eklenen evraklar araç çubuğundaki simgede sayılır; **Yalnızca yenileri indir** ile tek tıkla indirilir ve dizinde “Yeni” olarak işaretlenir.
- **Dava takibi.** Seçilen davalar, her biri kendi sıklığıyla ve saatiyle (varsayılan günde bir, saat 17:30) yeni evrak için izlenir. Süresi dolan davalar Chrome açılınca ve takip saatinde hatırlatılır, UYAP’a girişte ya da açık UYAP sekmesinde denetlenmesi sorulur; denetim kendiliğinden başlamaz. Bulunan yeni evraklar tek tıkla indirilir.
- **İndirme yeri seçimi.** İlk indirmeden önce UYAP evrakları için bir klasör seçilir; seçim hatırlanır. Chrome’un indirme klasörü de seçilebilir; bu durumda kullanılamayan özellikler önceden listelenir ve onay alınır. Yedek, etkinlik kaydı ve hatırlatıcı kaydı istenirse aynı klasörün içinde tutulur; bütün klasör izinleri tek düğmeyle yenilenir.
- **UYAP ile aynı klasör yapısı.** Evraklar `İndirilenler\UYAP_Evraklar\<Dosya No - Mahkeme>\` (veya seçilen klasördeki `<Dosya No - Mahkeme>\`) altında, portalda görünen klasör düzeniyle (esas › evrak türü) saklanır. UYAP klasör yapısını korumayan iki seçenek ve üç ek yerleşimi de sunulur.
- **Sıralanabilir dosya adları.** `20240416-4512345601-genelmuzekkere-anaevrak.udf` biçiminde tarih, global evrak numarası ve evrak türüyle adlandırılır; ekler ana evrakın hemen arkasında sıralanır. Uzun yollarda klasörler korunur, yalnızca adın tür kısmı kısaltılır.
- **“Son 20 Evrak” tekrarı yok.** “Dosyaya Eklenen Son 20 Evrak” klasöründeki kayıtlar, tüm sayfalar okunduktan sonra “Tüm Evraklar” altındakilerle evrak kimliği ve tarih–numara–tür bilgisiyle karşılaştırılır; yalnızca orada bulunanlar “Diğer Evraklar” klasörüne kaydedilir.
- **Uzun yollar sessizce kısaltılmaz.** İndirme başlamadan bütün dosya yolları hesaplanır; sınırı aşan yol varsa dava klasörünün mü yoksa dosya adlarındaki evrak türlerinin mi kısaltılacağı kullanıcıya sorulur.
- **Binlerce evrakta kararlı çalışma.** Eşzamanlı indirme sınırı, evraklar arası bekleme, duraklatma, devam ettirme ve durdurma desteklenir.
- **Kaldığı yerden devam.** Tamamlanan evraklar hatırlanır; işlem yeniden başlatıldığında yalnızca eksikler indirilir.
- **Oturum düşmesine karşı koruma.** Portalın oturum süresi dolduğunda gönderdiği hata sayfası (Hata.html) evrak sanılıp kaydedilmez; indirme duraklatılır ve yeniden girişten sonra devam edilir.
- **Sayfa yenileme (isteğe bağlı, varsayılan olarak kapalı).** Açılırsa uzun işlemlerde sayfa 10 dakikada bir yenilenir; dava dosyası, açıldığı sorguyla yeniden bulunup açılır ve işlem kaldığı yerden sürer. Amaç süren işlemin yarıda kesilmemesidir; oturumun sona ermesi kesin olarak önlenmez. Açılmadan önce ne anlama geldiği anlatılır ve onay istenir.
- **Klasörle eşitleme.** Daha önce indirilmiş bir klasör dava dosyasıyla birebir karşılaştırılır; hatalı dosyalar ayıklanır, yalnızca eksikler indirilir.
- **Dava dosyası dizini.** Her indirme ve eşitleme sonunda dava klasörüne, evrakları kronolojik sırayla listeleyen, sıralanıp süzülebilen ve dosyalara bağlantı veren `dizin.html` ile Excel’de açılan `dizin.csv` yazılır; internet bağlantısı gerekmez. Seçilen klasöre indirilen davanın dizini indirme bitince eklentinin **Dava dizini** sayfasında kendiliğinden açılır.
- **İndirilen davalar.** İndirilen ve eşitlenen davalar, klasörleri ve dizinleri tek tabloda görünür; klasörü ya da dizini bulunamayan dava eşitlenebilir, indirme geçmişi silinebilir. Bu kayıt bilgisayarda şifreli tutulur.
- **İlk indirmeden önce klasör denetimi.** İndirme geçmişi olmayan bir dava, seçilen klasörde aynı adlı dava klasörü varsa indirmeden önce taranır; var olan dosyalar yeniden indirilmez, beklenmeyen dosya görülürse indirme başlamadan sorulur.
- **Bütünlük raporu.** Evrakların SHA-256 özetleri, boyutları, kaydedilme zamanları ve UYAP’taki kaynak bilgileriyle `butunluk-raporu.txt` üretilir; dosyaların sonradan değişip değişmediği bu raporla denetlenebilir.
- **İndirme özeti.** İndirme bitince ana evrak ve ek sayıları, indirilen toplam boyut, hatalar ve uzantısız gelen evraklar tek bakışta gösterilir; seçilen klasöre indirildiyse **Dizini aç** ile dava dizini açılır, Chrome indirme klasörüne indirildiyse **Klasörü göster** ile dava klasörü gösterilir, **Birleşik PDF oluştur…** ile dava dosyası tek PDF’te birleştirilir, **ZIP olarak kaydet…** ile dava klasörü tek ZIP dosyası olarak kaydedilir.
- **Tek ZIP.** Dava klasörü, klasör yapısı korunarak tek bir ZIP dosyası olarak kaydedilebilir; ZIP bilgisayarda oluşturulur ve boyut sınırı yoktur.
- **Uzantısız gelen evraklar.** Portalın uzantısız gönderdiği evrakların türü, kaydedilmeden önce içeriğinden belirlenir; tür açıkça anlaşılıyorsa evrak doğru uzantıyla kaydedilir, anlaşılamıyorsa olduğu gibi kaydedilir. Her biri işlem kaydında ve eklenti penceresinde bildirilir.
- **PDF’e çevirme.** İstenirse UYAP belgeleri (UDF), TIFF ve diğer görüntüler, HTML, metin, elektronik tablolar ve arşivlerin içeriği bilgisayarda PDF’e çevrilir; UDF’deki metin, tablo, görsel, liste, üst ve alt bilgi korunur, metin aranabilir ve kopyalanabilir.
- **Birleşik PDF.** Eki olan evraklar ekleriyle ya da dava dosyasının tamamı tarih sırasıyla, kapak ve yer imleriyle tek PDF’te birleştirilir; büyük dava dosyaları bölümlere ayrılır.
- **Sessiz kayıp yok.** Özgün dosyaların kaydedilmemesi seçildiğinde bile, içeriği PDF’e tümüyle girmeyen hiçbir dosya atlanmaz; indirme yarıda kalırsa bekleyen dosyalar klasöre yazılır.
- **Dava dosyası gizleme.** Dava dosyalarının portal üzerinden gizlenmesi ve gizliliğin kaldırılması için portalın Dosya Gizleme ve Dosya Gizliliği Kaldırma adımları, seçilen dava dosyaları için, kullanıcının tek onayıyla yürütülür (eklenti penceresindeki **Dosya gizliliği** sayfası ya da takip sayfası); hiçbir zaman kendiliğinden yapılmaz.
- **Notlar ve hatırlatıcılar.** Davalara, evraklara ya da hiçbir şeye bağlı kişisel notlar ve tek seferlik, yinelenen ya da tarihsiz hatırlatıcılar; zamanı gelen hatırlatma simgede, eklenti penceresinde ve isteğe bağlı masaüstü bildirimiyle gösterilir. Hepsi bu bilgisayarda şifreli saklanır.
- **Portalda Kâtip (isteğe bağlı).** Dava listelerine, dava dosyası penceresine ve Duruşma Sorgulama’ya Kâtip’in düğmeleri, işaretleri ve Notlar, Hatırlatıcılar sekmeleri eklenir; bu öğeler eklenirken portalın hiçbir öğesi gizlenmez ya da değiştirilmez.
- **Yedekleme.** Kâtip’in bütün kayıtları parolayla şifrelenmiş tek bir dosyaya yedeklenir, birleştirilerek ya da değiştirilerek geri yüklenir; otomatik yedek alınabilir.
- **Etkinlik kaydı (isteğe bağlı).** Kâtip’te yapılan işlemler kuantum sonrası şifrelemeyle (ML-KEM-768), yalnızca eklenerek ve özet zinciriyle kaydedilir; kayıt yalnızca Kâtip parolasıyla okunur.
- **İki tasarım.** Sade ve Defter tasarımları, açık ve koyu kipte; sistemin kipine kendiliğinden uyar.
- **Hakkında ve güncelleme denetimi.** Sürüm, lisans, sözleşme ve gizlilik metinleri eklentinin içinden okunur; yeni bir sürüm olup olmadığı GitHub’daki herkese açık sürüm listesinden öğrenilir (kapatılabilir). Kâtip kendini güncellemez.
- **Tamamen ücretsiz.** Evrak sayısı sınırı, lisans anahtarı veya üyelik yoktur.

## Kurulum

Kâtip, Chrome Web Mağazası’nda yayımlanmamaktadır; Chrome’un geliştirici moduyla kurulur. Chrome 110 veya üzeri gerekir (etkinlik kaydı için Chrome 155 veya üzeri).

### Sürüm paketinden (geliştirici modu)

1. Kâtip için **adında sürüm numarası olmayan**, kalıcı bir klasör açılır (örneğin `C:\Katip`). Chrome eklentiyi bu klasörden çalıştırır; klasör sonradan silinmez, taşınmaz ve adı değiştirilmez.
2. [Sürümler](https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/releases/latest) sayfasından `katip-<sürüm>.zip` dosyası indirilir ve **içindekiler doğrudan bu klasöre** çıkarılır: `manifest.json` dosyası `C:\Katip` klasörünün hemen içinde durmalıdır. Windows’un “Tümünü ayıkla” penceresi `katip-<sürüm>` adında yeni bir klasör önerir; hedef olarak `C:\Katip` yazılmalıdır.
3. Chrome adres çubuğuna `chrome://extensions` yazılır.
4. Sağ üstteki **Geliştirici modu** açılır.
5. **Paketlenmemiş öğe yükle** düğmesiyle `C:\Katip` klasörü seçilir.
6. Araç çubuğundaki yapboz simgesinden Kâtip’in yanındaki iğneye basılarak simge sabitlenebilir.

### Güncelleme

1. Süren indirme, kuyruk ya da başka bir iş varsa bitmesi beklenir.
2. **Yedek alınır:** menüdeki **Yedekleme** sayfasında. Yedek, biten işin kayıtlarını da içersin diye işten sonra alınır. Kayıtlar eklentinin klasöründe değil Chrome’da durur; yedek, bir yanlışlığa karşı güvencedir.
3. Yeni `katip-<sürüm>.zip` dosyası indirilir; `C:\Katip` klasörünün **içindeki eski dosyalar silinir** ve yeni paketin içindekiler **aynı klasöre** çıkarılır.
4. `chrome://extensions` sayfasında Kâtip kartındaki **yenile** (⟳) düğmesine basılır ve açık UYAP sekmesi yenilenir.
5. Kartta yeni sürüm numarası görülür. Kullanıcı sözleşmesi ya da lisans değiştiyse Kâtip yeniden onay ister.

> **Yapılmaması gerekenler.** Kâtip kartındaki **Kaldır** düğmesine basılmaz: Chrome bütün kayıtları (ayarlar, notlar, hatırlatıcılar, takip listesi, indirme geçmişi) siler. Yeni sürüm başka bir klasöre çıkarılıp yeniden yüklenmez: Chrome onu ayrı bir eklenti sayar ve kayıtlar yeni kurulumda görünmez.

**Kayıtlar görünmüyorsa** yeni sürüm başka bir klasörden yüklenmiştir. Eski kart duruyorsa yeni kart kaldırılır, 3. ve 4. adımlar eski klasörle yinelenir. Eski kart kaldırıldıysa **Yedekleme › Geri yükle** ile yedek açılır ve indirme yeri yeniden seçilir.

### Kaynak koddan (geliştirici modu)

Bu depo indirilip bir klasöre çıkarılır ve yukarıdaki 3–6. adımlar deponun kök klasörüyle (içinde `manifest.json` bulunan klasör) uygulanır.

### Önerilen Chrome ayarı

Her evrak için “Farklı kaydet” penceresi açılmaması için `chrome://settings/downloads` sayfasındaki **İndirmeden önce her dosyanın nereye kaydedileceğini sor** seçeneği kapalı olmalıdır.

## Kullanım

İlk indirmeden önce indirme yeri seçilir: eklenti penceresindeki **İndirme yerini seç** (ya da Ayarlar › İndirme yeri › **Değiştir**) ile açılan sayfada UYAP evrakları için bir klasör seçilmesi önerilir. Bu sayfada Chrome’un indirme klasörü de seçilebilir; seçilmeden önce bu durumda kullanılamayan özellikler ve beklenmeyebilecek davranışlar (PDF’lerin ve bütünlük raporunun indirme sırasında oluşturulmaması, “daha önce indirilen evrakların” Chrome’un indirme kayıtlarına göre belirlenmesi, evrakların Chrome’un indirme listesinde görünmesi vb.) listelenir ve onay istenir. İndirme yeri seçilmeden ya da Chrome indirme klasörü onaylanmadan indirme başlatılmaz.

**Klasör izinleri.** Chrome kapanıp açıldığında seçilen klasörlere yazma izni düşer. **İndirme yeri** sayfasındaki **Kâtip’in yazdığı klasörler** listesi indirme yerini, otomatik yedeğin, etkinlik kaydının ve hatırlatıcı kaydının klasörlerini izin durumlarıyla gösterir; **Klasör izinlerini yenile** eksik izinlerin hepsini birlikte ister. Chrome 122 ve sonrasında, bu sayfadan basılınca çıkan soruda **Her ziyarette izin ver** seçilirse izin bütün klasörler için kalıcı olur ve bir daha sorulmaz; daha eski Chrome’da izin her açılışta yeniden verilir. İzin eksikse eklenti penceresinde de tek satır ve aynı düğme görünür; Chrome oradan istenen izni soru göstermeden verebilir, bu izin kalıcı değildir. İzin yenilenince bekleyen yedek ve kayıtlar kendiliğinden yazılır.

**`_katip` klasörü.** Otomatik yedek, etkinlik kaydının klasördeki kopyası ve hatırlatıcı kaydı için ayrı klasör seçmek yerine, her birinin kendi sayfasındaki **İndirme yerinin içinde tut** kullanılabilir. Dosyalar indirme yerinin içindeki `_katip` klasörüne (`yedek`, `etkinlik-kaydi`, `hatirlatici-kaydi`) yazılır ve ayrıca izin gerekmez. **Bu durumda yedek, evraklarla aynı diskte durur: disk bozulursa ikisi birlikte kaybolur.** Önceden seçilmiş klasörler değişmez, hiçbir dosya taşınmaz; indirme yeri sonradan değiştirilirse bu kayıtlar, düğmeye yeniden basılana kadar önceki yerde sürer. `_katip` dava klasörü sayılmaz: eşitlemede, klasör taramasında ve ZIP’te dışarıda kalır.

1. UYAP Vatandaş Portal’a (`vatandas.uyap.gov.tr`) e-Devlet veya e-İmza ile giriş yapılır.
2. İndirilecek dava dosyası açılır ve **Evrak** sekmesine geçilir. Sekme açık değilse eklenti penceresindeki **Evrak sekmesini aç** düğmesi de kullanılabilir.
3. Araç çubuğundaki Kâtip simgesine basılır. Pencerede dosya numarası, mahkeme ve bulunan evrak sayıları görünür.
4. **Tümünü indir** düğmesine basılır. İlerleme hem eklenti penceresinde hem de UYAP sayfasının sağ altındaki küçük panelde izlenebilir.
5. İndirilemeyen evrak olursa işlem sonunda listelenir ve **Başarısız evrakları yeniden dene** düğmesiyle yalnızca bunlar indirilir.
6. İndirme bitince eklenti penceresinde **İndirme özeti** görünür: ana evrak ve ek sayıları (indirilen, zaten var olan, hatalı), indirilen toplam boyut, indirme yolu, uzantısız gelen evraklar, oluşturulan PDF’ler ve dizinin (ve varsa bütünlük raporunun) yazılıp yazılmadığı. Seçilen klasöre indirildiyse **Dizini aç** dava dizinini eklentinin sayfasında açar (ayarlarda **İndirme bitince dava dizinini aç** işaretliyse kendiliğinden de açılır); Chrome indirme klasörüne indirildiyse **Klasörü göster** düğmesi dava klasörünü `dizin.html` seçili olarak gösterir.
7. Yapılan işlemler **İşlem kaydı** bölümünde görünür. **Tüm işlem kaydını aç** ile son 30 günde bütün davalarda yapılan işlemler ayrı sayfada, üç sütunlu bir tabloda (tarih ve saat, dava, açıklama) açılır. Sayfa son satırlarla açılır, **Daha eski satırları göster** ile geriye gidilir; kayıt davaya göre süzülebilir, kopyalanabilir ya da bütün satırlarıyla metin dosyası olarak kaydedilebilir. Her indirmenin ve dava birleşiğinin başında, ayrıca duraklatılan indirme sürdürüldüğünde, uygulanan ayarlar da (dönüştürme, özgün dosyalar, arşiv içeriği vb.) kayda yazılır. Davanın kaydı kendi klasörüne de [yazılır](#dava-dosyası-dizini-ve-bütünlük-raporu). Kayıt bu bilgisayarda şifreli tutulur ve Chrome kapanınca silinmez; 30 günü dolan satırlar, kayıt 20 MB’a ulaşırsa da en eski satırlar silinir. Süresiz saklamak için metin dosyası kullanılır.

İndirme, dava kuyruğu, takip denetimi, dava listesinin okunması ve duruşma sorgusu durdurulmadan önce onay istenir; onay penceresinde ne kadarının bittiği ve nelerin yerinde kalacağı yazar.

Bir indirme duraklatıldığında indirme yeri, klasör yapısı, dönüştürme ve birleşik PDF ayarları değiştirilemez; indirme başladığı ayarlarla sürer. Bu ayarların değiştirilmesi için indirme durdurulur ve ardından **Kalanları indir** kullanılır.

Yalnızca bazı evrakların indirilmesi ve son indirmeden bu yana eklenen evraklar için bkz. [Seçerek indirme ve yeni evraklar](#seçerek-indirme-ve-yeni-evraklar); birçok davanın art arda indirilmesi için bkz. [Birden çok davanın indirilmesi](#birden-çok-davanın-indirilmesi).

> İlk toplu indirmede Chrome, `vatandas.uyap.gov.tr` sitesinin birden çok dosya indirmesine izin verilip verilmeyeceğini sorabilir. Soru yanıtlanana kadar yeni indirme başlamaz; Kâtip bu durumda indirmeyi duraklatır, nedenini (İşler sayfasında ve bildirimde de) yazar ve bekleyen evrakı başarısız saymaz. Soruda **İzin ver** seçilip eklentide **Devam et** düğmesine basılmalıdır. Soru görünmüyor, adres çubuğunda “Birden fazla dosya indirme engellendi” simgesi çıkıyorsa izin bu simgeden verilir. Bu izin, Chrome’un güvenlik kuralı gereği yalnızca kullanıcı tarafından verilebilir.

> İndirme sürerken (duraklatılmışken de) aynı UYAP sekmesinden elle evrak indirilmemelidir. Bu sırada sekmeden gelen ve Kâtip’in beklediği hiçbir evrakla eşleşmeyen indirmeler, önceki bir denemeye geç gelen yanıt sayılır ve dava klasörü dışına kaydedilmemesi için silinir; durum işlem kaydına yazılır. İndirme bittikten sonra yapılan elle indirmelere dokunulmaz.

## Seçerek indirme ve yeni evraklar

### Seçerek indirme

1. Dava dosyası ve Evrak sekmesi açıkken eklenti penceresinde **Seçerek** düğmesine basılır. Yeni sekmede seçim sayfası açılır ve dava dosyasının bütün sayfaları okunur; bu sırada hiçbir dosya indirilmez.
2. Evraklar UYAP’taki klasör düzeninde (klasör › ana evrak › ekler) listelenir. Her satırda tarih, evrak adı, tür ve evrak numaraları; son indirmeden bu yana eklenen evraklarda **Yeni**, daha önce indirilmiş evraklarda **İndirilmiş** (indirme yeri olarak bir klasör seçildiyse dosyası klasörde bulunanlarda **Klasörde**) işareti yer alır.
3. Liste; evrak türü, tarih aralığı ve metinle süzülür; **Yalnızca yeni evraklar** ve **Yalnızca indirilmemiş olanlar** seçenekleri vardır. Süzgeçler ana evraka uygulanır, ekler ana evrakıyla birlikte görünür. Tarih aralığı seçiliyken tarihi bilinmeyen evraklar gösterilmez.
4. Evraklar onay kutularıyla işaretlenir: ana evrak işaretlenince ekleri de işaretlenir, ekler tek tek kaldırılabilir; klasör kutusu ve **Görünenlerin tümünü seç** düğmesi o anda görünen evrakların hepsini seçer.
5. **Seçilenleri indir** ile indirme UYAP sekmesinde, **Ayarlar** sayfasındaki indirme ayarlarıyla (indirme yeri, klasör düzeni, hız, “Daha önce indirilen evrakları atla”) başlar; ilerleme eklenti penceresinde ve UYAP sayfasındaki panelde izlenir.

Dosya adları her zaman dava dosyasının bütün evrak listesine göre belirlenir: bir evrak seçilerek de, bütün dosyayla birlikte de indirilse aynı adı alır. Bu sayede seçerek indirilmiş bir klasör, sonradan **Tümünü indir** ya da eşitlemeyle tamamlanabilir. Seçim yalnızca o indirme için kullanılır, saklanmaz; indirme sırasında sayfa [sayfa yenileme ayarı](#sayfa-yenileme-ayarı) gereği yenilenirse seçim korunur. Seçimden sonra dava dosyasına eklenen evraklar indirilmez; seçilen bir evrak indirme başladığında listede bulunamazsa işlem kaydında bildirilir.

[Dizinde](#dava-dosyası-dizini-ve-bütünlük-raporu) davanın bütün evrakları yer alır; seçilmediği için indirilmeyen ve klasörde bulunmayan evraklar “Seçilmedi (indirilmedi)” durumuyla gösterilir.

### Son indirmeden bu yana yeni evraklar

Bir dava dosyasının indirmesi ya da klasörle eşitlemesi tamamlandığında, dosyanın o andaki evrak listesi (yalnızca evrakların kimlik özetleri ve listeleme zamanı) tarayıcıda saklanır. Daha sonra listede bulunup o kayıtta bulunmayan evraklar “yeni” sayılır. Bu kayıt, takip edilmeyen davalardan en son işlem yapılan 60’ı için tutulur; takip edilen davalar bu sınırın dışındadır.

- UYAP’ta bir dava dosyası açıldığında Kâtip, açık sayfadaki evrak listesini eklenti penceresinin yaptığı gibi (hiçbir yere tıklamadan) okur; yeni evrak varsa araç çubuğundaki simgede mavi **+N** işareti belirir.
- Eklenti penceresinde dava kartında “Son indirmeden (tarih ve saat) bu yana N yeni evrak var.” satırı ve **Yalnızca yenileri indir** düğmesi görünür. Birden çok sayfalı dosyalarda açılışta yalnızca açık sayfa okunur; sayı “yaklaşık” ve “açık sayfada” diye belirtilir, kesin sayı **Tüm sayfaları say** ile görülür. **Yalnızca yenileri indir** her durumda bütün sayfaları okur ve yenileri o anda belirler.
- Yeni evraklar `dizin.html` içinde **Yeni** işaretiyle gösterilir ve **Yalnızca yeni evraklar** seçeneğiyle süzülebilir; `dizin.csv` dosyasında “Yeni evrak” sütununda “Evet” yazar. İşaretler, son indirmeden bu yana eklenen evraklar içindir ve bir sonraki tamamlanan indirmeyle güncellenir.
- Seçerek indirmede seçilmeyen evraklar da listelenmiş sayılır; sonraki açılışta “yeni” gösterilmez. Eksik evraklar **Tümünü indir** (ya da **Kalanları indir**) ve eşitlemeyle tamamlanır.
- Kayıt, ilk indirmeden önce bulunmaz: daha önce indirme geçmişi olan bir dosyada geçmişte kaydı olmayan evraklar yeni sayılır; hiç indirilmemiş bir dosyada yeni evrak gösterilmez.
- Durdurulan ya da hatayla biten indirmeler ve eklenti penceresinin açılması kaydı değiştirmez. Eklenti penceresindeki **Bu davanın indirme geçmişi › Bu dava dosyasının indirme geçmişini sıfırla** bu kaydı da siler; takip edilen davada karşılaştırma listesi korunur. Bu düğme bir dava dosyası açıkken (hangi sekmesi açık olursa olsun) görünür ve silmeden önce neyin silineceğini, sonraki indirmenin bundan nasıl etkileneceğini yazarak onay ister; indirilmiş dosyalara dokunmaz.

## Birden çok davanın indirilmesi

<p align="center">
  <img src="docs/birden-cok-dava.png" width="760" alt="Birden çok dava sayfası: dava listesi, seçilen davalar ve indirme sırası">
</p>

1. UYAP Vatandaş Portal’a giriş yapılmış bir sekme açıkken eklenti penceresindeki **Birden çok dava indir…** düğmesine ya da **Birden çok dava** satırına basılır.
2. Yeni sekmede açılan sayfada **Listesi alınacak yargı türleri** işaretlenir (varsayılan: hepsi) ve **Tüm davaları listele** düğmesine basılır. Kâtip, UYAP sekmesinde Dosya Sorgulama’da her yargı türü için bütün mahkemeleri, Danıştay Dosya Sorgulama’da davası bulunan her daireyi sorgular; takip sayfasındaki dava listesi de bununla güncellenir (bkz. [Dava listesi](#dava-listesi)). Daha önce alınmış bir liste varsa sayfa açılınca alınış zamanıyla gösterilir.
3. Davalar bir tabloda görünür: yargı türü, mahkeme ya da daire, esas no, dosya türü, açılış tarihi, durum, taraf rolü ve bu tarayıcıdaki son indirme. Tablo sütun başlıklarına tıklanarak sıralanır; metin, mahkeme, dosya türü, taraf rolü ve durumla süzülür. Süzgeçler birbirine bağlıdır: mahkeme seçilince öteki süzgeçlerde yalnızca o mahkemenin davalarında bulunan seçenekler kalır; seçeneklerin yanında dava sayısı yazar. **Yalnızca bu tarayıcıda hiç indirilmemiş davalar** seçeneği vardır. Aynı dava birden çok taraf rolüyle listeleniyorsa tek satırda gösterilir. Davalar onay kutularıyla işaretlenir; liste başka yargı türleriyle yeniden alınırsa önceki seçimler korunur.
4. **Seçilenleri sırayla indir** ile kuyruk başlar. Her dava, sayfadaki **İndirme ayarları** satırında özetlenen ayarlarla (indirme yeri, klasör düzeni, dönüştürme) bütün evraklarıyla kendi klasörüne indirilir; “Daha önce indirilen evrakları atla” açıksa inmiş evraklar atlanır. Kuyruk sürerken seçilen davalar kuyruğun sonuna eklenir; kuyruğun ayarları değişmez.

Her davadan sonra UYAP sayfası yenilenir ve sıradaki dava, seçildiği sorgu yeniden yapılarak listeden açılır. Bu nedenle kuyruk sürerken UYAP sekmesinde işlem yapılmamalı ve sekme kapatılmamalıdır; başka sekmelerde çalışılabilir. Kuyruk, dava birleşikleri dahil, başladığı ayarlarla biter; arada yapılan ayar değişiklikleri sonraki indirmelerde geçerli olur.

**İndirme ayarları.** Satıra basıldığında ayarların tamamı aynı sayfada açılır ve değiştirilebilir. Bunlar **Ayarlar** sayfasındaki indirme ayarlarıyla aynıdır; birinde yapılan değişiklik diğerinde de geçerli olur. Kuyruk sürerken ayarlar yalnızca görüntülenir. Durdurulmuş bir kuyruğun kalan davaları, kuyruğun başladığı ayarlarla indirilir; yeni ayarların bu davalarda geçerli olması için davalar listeden yeniden seçilir.

**Kuyruğun yönetilmesi.** İlerleme kuyruk sayfasında dava dava görünür. İnmekte olan dava için evrak sayıları, yüzde, yapılan işlem ve işlem kaydının son satırları da aynı sayfada gösterilir; UYAP sekmesinin ekranda olması gerekmez. **İşlem kaydını aç (bütün davalar)** ile kuyruktaki bütün davaların kaydı, kuyruk bittikten sonra da açılabilir.

- **Duraklat / Devam et:** Kuyruk kaldığı yerden sürer.
- **Bu davayı atla:** İnmekte olan dava bırakılır, sıradakine geçilir.
- **Bu davayı en sona bırak:** Dava kuyruğun sonuna alınır; sırası gelince kalan evrakları indirilir. Bekleyen davalar tek tek atlanabilir.
- **İndirme sırası:** Kuyruk başlamadan önce seçilen davalar “İndirme sırası” listesinde, kuyruk sürerken de sıradaki davalar kuyruk listesinde sürüklenerek ya da satır seçiliyken Alt+↑ / Alt+↓ ile sıralanır. İnmekte olan dava yerinden oynatılamaz.
- **Kuyruğu durdur:** Onaydan sonra kuyruk durur; kalan davalar listede bekler ve **Kalan … davayla sürdür** ile sürdürülebilir.

Bu işlemlerin hiçbirinde inmiş dosyalar silinmez.

**Sorun çıktığında.**

- Bir davada bazı evraklar indirilemezse dava “Eksikle tamamlandı” olarak işaretlenir ve kuyruk sürer. Açılamayan, listede bulunamayan ya da indirmesi hatayla yarıda kalan dava kuyruğun sonuna alınır ve sayfa yenilendikten sonra bir kez daha kendiliğinden denenir; ikinci denemede de olmazsa “İndirilemedi” olarak, nedeniyle birlikte gösterilir. Bu davalar sonda **Eksik kalan N davayı yeniden dene** ile tekrar kuyruğa alınır.
- UYAP bazı davalarda Evrak sekmesini hiç göstermez. Böyle bir dava “Evraklar gösterilmiyor” olarak işaretlenir ve kuyruk sıradaki davayla sürer.
- Art arda üç dava açılamazsa, portal yanıt vermiyor olabileceği için kuyruk duraklatılır. Bir davanın ikinci denemesi bu sayıya ayrıca eklenmez.
- UYAP oturumu sona ererse ya da indirme klasörünün yazma izni kalkarsa kuyruk duraklatılır; yeniden giriş yapıldıktan ya da izin verildikten sonra **Devam et** ile yarım kalan davadan sürer.
- Dosya yolu çok uzun olan ve [kısaltma seçimi](#uzun-yollar) gerektiren davalar sona bırakılır; öbür davalar bitince seçim eklenti penceresinde sorulur.
- UYAP sekmesi kapanırsa kuyruk duraklatılır ve başka bir UYAP sekmesinde sürdürülebilir. **Tarayıcı tamamen kapatılırsa kuyruk listesi kaybolur;** kalan davalar yeniden seçilir, inmiş evraklar atlanır.

**Bilinmesi gerekenler.**

- **Dava dosyasının tamamını birleştir** seçiliyse birleşik PDF sayfası her davanın sonunda kendiliğinden çalışır ve kuyruk onu bekler. Birleştirme tamamlanınca sayfa kapanır (portalın evrak listesinden kalkan bir evrak ilk kez saptandıysa açık kalır); tamamlanamazsa bekleyen özgün dosyalar klasöre yazılır, sayfa açık kalır ve kuyruk sürer. Özgünler kaydedilmiyorsa, yarım kalıp yeniden ele alınacak davanın inmiş dosyaları o dava bitene kadar eklentiye ayrılmış alanda bekler; dava atlanır, kuyruk durdurulur ya da UYAP sekmesi kapanırsa klasöre yazılır.
- Dava klasörünün adı esas numarası ve mahkemeden oluşur. Bu ikisi aynı, türü farklı olan davalar aynı klasöre düşeceği için birlikte seçilemez; sayfa hangi davaların çakıştığını gösterir.
- Portal bir sorguda en çok 1.000 kayıt gönderir. Daha uzun listelerde yalnızca gönderilen kayıtlar görünür ve bu durum sayfada belirtilir; sorgu mahkeme ya da açılış tarihiyle daraltılıp liste parça parça okunmalıdır.

## Aynı anda birden çok iş

Kâtip’in UYAP sekmesinde yürüttüğü işler tek sıradadır: hangi UYAP sekmesinde istenirse istensin aynı anda tek iş yürür. Bir iş sürerken istenen başka iş reddedilmez, sıraya alınır ve sırası gelince kendiliğinden başlar.

| Süren iş | Bekleyen kısa işe ne zaman yer verir |
|---|---|
| İndirme (tek dava ya da kuyruktaki dava) | İki evrak arasında; iş bitince kaldığı evraktan sürer |
| Dava kuyruğu | İki dava arasında da |
| Takip denetimi | İki dava arasında |

Kısa işler duruşma sorgusu, dava listesinin okunması, gizleme ve gizliliği kaldırma, eşitleme için dava açma ve evrak listesinin okunmasıdır. Uzun işler (indirme, dava kuyruğu, takip denetimi) birbirinin bitmesini bekler.

- **Ara verme.** Ara verilirken UYAP sayfası yenilenir, dönüşte dava dosyası açıldığı sorguyla yeniden açılır; bu, [sayfa yenileme ayarı](#sayfa-yenileme-ayarı) kapalıyken de yapılır. İnmiş evraklar yeniden indirilmez. Davanın hangi sorguyla açıldığı bilinmiyorsa indirme ara vermez, bekleyen iş bitmesini bekler.
- **Duraklatılmış indirme** UYAP sekmesini bekleyen kısa işe bırakır ve iş bitince yine duraklatılmış olarak bekler.
- **Bekleyen indirme**, başladığı andaki kayıtlı ayarlarla yürür. Sırada en çok 50 iş bekler; aynı iş ikinci kez sıraya girmez.
- **Oturum sona erer, UYAP sekmesi portaldan ayrılır ya da kapanırsa** sıra durur, bekleyen işler kaybolmaz. Yeniden girişten sonra sayfada tek soru sorulur (**Sürdür** / **Sonra**); “Sonra” denirse sıra **İşler** sayfasındaki ya da eklenti penceresindeki **Sırayı sürdür** düğmesiyle sürer. Chrome kapanınca sıra silinir.

**İşler sayfası.** Menüdeki **İşler** sayfası süren işi, bekleyenleri nedenleriyle, biten ve durdurulan işleri ve son 20 bildirimi gösterir. Süren iş her Kâtip sayfasının menüsündeki şeritte ve eklenti penceresinde de görünür; şeride basılınca aynı bilgiler bir panelde açılır. İşler buradan duraklatılır, sürdürülür, durdurulur; bekleyen iş sıradan çıkarılır.

**Bildirimler.** Bir işin sonucu, sayfanın neresinde olunursa olsun pencerenin üstünde kartla gösterilir. Başarı ve bilgi kartları birkaç saniye sonra kapanır; uyarı ve hatalar kapatılana kadar, süren bir durumu anlatanlar (örneğin duraklatılan indirme) durum geçene kadar kalır.

## Duruşmalar

<p align="center">
  <img src="docs/durusmalar.png" width="760" alt="Duruşmalar sayfası: gelecek duruşmalar ve tarih aralığıyla sorgu">
</p>

Eklenti penceresindeki **Duruşmalar** satırı yeni sekmede duruşmalar sayfasını açar. Duruşmalar, açık UYAP sekmesi üzerinden portalın **Duruşma Sorgulama** sayfasından okunur; sorgu yalnızca bu sayfadaki düğmelerle başlar.

1. **Dönem seçilir.**
   - **Gelecek duruşmalar:** bugünden itibaren gün, hafta, ay ya da yıl olarak bir süre (varsayılan 1 yıl; en az 1 gün, en çok 2 yıl).
   - **Tarih aralığıyla:** başlangıç ve bitiş tarihi (varsayılan: 2 yıl öncesinden bugüne). Geçmiş duruşmalar da bu yolla alınır. Başlangıç en erken 01.01.2000, bitiş en geç bugünden 2 yıl sonrası olabilir.

   Portal bir sorguda en çok 30 günü gösterdiği için dönem, en çok 30 günlük ardışık sorgulara bölünür. Sorgu sayısı ve tahmini süre düğmenin üstünde yazar (ör. 1 yıl: 13 sorgu, yaklaşık 2 dakika).
2. **Onay verilir.** Sorgudan önce açılan pencerede (aşağıdaki **Yeni duruşma var mı, denetle** dışında) yapılacak sorgu sayısı, dönem ve tahmini süre gösterilir; sorguların portala kullanıcı adına gönderildiği ve portalın kullanım koşullarına uygun kullanımın kullanıcının sorumluluğunda olduğu belirtilir. **Vazgeç** ile hiçbir sorgu yapılmaz.
3. **Sorgular yapılır.** Kâtip, UYAP sekmesinde Duruşma Sorgulama’yı açar, her parçanın tarihlerini yazıp sorgular ve listeyi okur; sorgular arasında kısa bir süre bekler. İlerleme sayfada gösterilir. **Sorguyu durdur** ile, onaydan sonra, işlem istenildiği an durur; o ana kadar bulunan duruşmalar sayfa kapatılana kadar listede kalır ve kaydedilebilir. Sorguyu duruşmalar sayfası yürütür; portal sayfasını yeniden yüklese de sorgu kaldığı yerden sürer, ancak duruşmalar sayfası kapatılırsa sorgu durur. Sorgular sürerken UYAP sekmesinde işlem yapılmamalıdır. İndirme, dava kuyruğu ya da takip denetimi sürerken istenen sorgu [sıraya alınır](#aynı-anda-birden-çok-iş) ve süren iş ara verince başlar; bu sırada duruşmalar sayfası açık kalmalıdır.
4. **Duruşmalar süzülüp seçilir.** Bulunan duruşmaların tamamı listelenir ve kayda alınır. Liste, **Yalnızca gelecek tarihli duruşmalar** seçeneğiyle ve sonuç türlerinin (ör. “Günü Verildi”) onay kutularıyla daraltılabilir. Liste metinle aranabilir; her duruşma kendi onay kutusuyla kayda alınır ya da çıkarılır.
5. **Kaydedilir.** **Seçilenleri kaydet**, görünen ve işaretli duruşmaları seçilen dosya türlerinde kaydeder:
   - **Takvim (.ics):** Google Takvim, Outlook ve telefon takvimlerine aktarılabilir. UYAP duruşmanın bitiş saatini göstermediği için her duruşma bir saat olarak yer alır; istenirse bir gün önceden hatırlatma eklenir (varsayılan: açık). Her duruşmanın değişmeyen bir kimliği vardır; bunu tanıyan takvimler yeniden içe aktarmada kopya oluşturmaz, ancak Outlook (masaüstü) gibi bazıları aynı duruşmayı ikinci kez ekler: yeniden aktarmadan önce eskileri silinmelidir.
   - **E-tablo (.xlsx):** başlık ve dönem bilgisi tablonun üstünde; başlık satırı renkli, sabit, süzgeçli ve her basılı sayfada yinelenir; günler sırayla gölgelenir, geçmiş duruşmalar gri, gelecek tarihli “Günü Verildi” sonuçları yeşil yazılır; tarih ve saat sütunları gerçek tarih ve saat hücreleridir; sayfa yatay ve genişliğe sığdırılmış basılır.
   - **CSV** (Excel’in Türkçe ayarlarıyla doğrudan açılır) ve **metin (.txt)** (duruşmalar günlere göre).

   Dosya adı `durusmalar-YYYYAAGG-YYYYAAGG.<uzantı>` biçimindedir (sorgulanan dönem). Dosyalar seçilen indirme klasörüne, klasör seçilmediyse Chrome indirme klasöründeki Kâtip klasörüne (varsayılan `UYAP_Evraklar`) yazılır; aynı adlı dosyanın üzerine yazılmaz, yenisi numaralanır.

**Son okunan duruşmalar.** Tamamlanan son sorgunun duruşmaları bu bilgisayarda şifreli saklanır; sayfa sonraki açılışta onlarla ve okunma tarihiyle açılır. Yeni bir sorgu öncekinin yerini alır; durdurulan ya da hatayla biten sorgu saklanmaz, önceki okuma yerinde kalır. **Yeni duruşma var mı, denetle** seçili süre için gelecek duruşmaları yeniden sorgular ve öncekinde bulunmayanları **Yeni** diye işaretler. Dönem, sorgu sayısı ve süre düğmenin yanında yazar, ayrıca onay penceresi açılmaz; yeni işareti yalnızca önceki okumanın da kapsadığı günler için konur. Kayıt **Saklanan sonucu sil** ile ya da **Tüm verileri sıfırla** ile silinir ve yedeğe girmez. Süresiz saklamak için duruşmalar dosyaya kaydedilir.

## Dava takibi

<p align="center">
  <img src="docs/dava-takibi.png" width="760" alt="Dava takibi sayfası: takip edilen davalar, sıklıkları, son denetimler ve yeni evrak sayıları">
</p>

Dava takibi, seçilen davalarda son indirmeden bu yana yeni evrak eklenip eklenmediğini belirli aralıklarla denetlemeyi kolaylaştırır. Takip listesi bu bilgisayarda saklanır ve Chrome kapatılınca silinmez; bu nedenle **dava takibi yalnızca kişinin kendi kullanımındaki, başkalarıyla paylaşılmayan bir cihazda kullanılmalıdır** (bilgisayar, işletim sistemi kullanıcı hesabı ve tarayıcı profili kişiye özel olmak üzere). Kişinin kendi güvenliği için, portaldan “Güvenli Çıkış” yapılana kadar bilgisayarın başından ayrılmamak önerilir. Liste davaların adlarını da içerir; şifreli saklanır ve hiçbir yere gönderilmez.

**Takibe alma.** Başlıca yollar:

- UYAP sekmesinde dava dosyası açıkken eklenti penceresinde **Davayı takip et**. Düğme dava penceresi açılır açılmaz görünür; Evrak sekmesi açık değilse açılır ve davanın evrak listesi hemen okunur.
- Takip sayfasındaki **Dava listesi** tablosunda davalar seçilip **Seçilenleri takip et**.
- **Birden çok dava indir** sayfasında listelerden davalar seçilip **Seçilenleri takip et** (farklı sorgulardan seçilebilir). Bu davalar ilk kez, bir sonraki denetimde okunur.

Takip edilebilecek dava sayısında sınır yoktur. Ancak her denetimde takip süresi dolan her dava portalda tek tek açıldığı için çok sayıda dava denetimi uzatır ve portala insan kullanımının üzerinde yük bindirebilir; takip edilen dava sayısı 20’yi aşınca takip sayfasında uyarı gösterilir ve bu sayının üzerine dava alınırken onay istenir. Takip edilen dava sayısının ve sıklığın seçimi ile bunun sonuçları kullanıcıya aittir ([kullanıcı sözleşmesi](SOZLESME.md) Madde 6.8). Davalar, açıldıkları sorguyla (yargı türü, birim, mahkeme vb.) yeniden bulunur; sorgu sonucunda artık görünmeyen dava (örneğin kapanmış dava) bir kez esas numarasıyla aranır.

**Takip sıklığı ve saati.** Her davanın kendi sıklığı vardır: **Günde bir** (varsayılan), **2 günde bir**, **Haftada bir** ya da girilen gün sayısı (1–365). Sıklığın yanında her dava için ayrı bir **takip saati** seçilir (varsayılan **17:30**). Süre takvim günüyle ve davanın son denetiminden sayılır; seçilen gün sayısı geçtiğinde davanın takip saatinde dolar: “Günde bir” ve 17:30 seçili davada, dün hangi saatte denetlenmiş olursa olsun süre bugün 17:30’da dolar. Hiç denetlenmemiş dava hemen süresi dolmuş sayılır. Saatler bilgisayarın saatine (saat dilimine) göredir; bir sonraki denetimin anı kaydedildiği için bilgisayarın saati ya da saat dilimi sonradan değişirse kaymaz. Yeni eklenen davaların sıklığı ve saati takip sayfasındaki ayarlardan alınır.

**Denetim.** Denetim hiçbir zaman kendiliğinden başlamaz:

- Takip süresi dolan dava varsa, UYAP Vatandaş Portal’a giriş yapıldığında sayfada **Şimdi denetle / Bu seferlik atla / Sonra** sorusu çıkar. Soru UYAP oturumunun başında bir kez sorulur; oturum sürerken başka bir davanın takip saati gelirse, giriş yapılmış UYAP sekmesi açıksa soru o dava için bir kez daha sorulur (sekme görünmüyorsa sekmeye geçildiğinde). Saat geldiğinde Chrome açık değilse, soru Chrome açılıp UYAP’a giriş yapıldığında sorulur.
- Denetim takip sayfasındaki **Şimdi denetle** ya da eklenti penceresindeki **Takip süresi dolan davaları denetle** ile de başlatılabilir (süresi dolan dava yoksa bütün davalar denetlenir). Bu düğmeler yalnızca UYAP Vatandaş Portal’a giriş yapılmış bir sekme açıkken görünür; Kâtip portalı hiçbir durumda kendisi açmaz ve giriş sayfasına yönlendirmez. Hatırlatma ya da masaüstü bildirimi yalnızca takip sayfasını açar.

Denetimde sayfa bir kez yenilenir, davalar sorgularıyla sırayla açılır ve evrak listelerinin bütün sayfaları okunur; dava başına genellikle 15–25 saniye sürer. Bu sırada o sekmede işlem yapılmamalıdır. Başka bir iş sürerken istenen denetim [sıraya alınır](#aynı-anda-birden-çok-iş); süren denetim de bekleyen kısa işlere iki dava arasında yer verir. UYAP oturumu sona ererse denetim durur ve denetlenmeyen davalar sonraki girişte yeniden sorulur.

**Yeni evrak** sayılan, davanın bu tarayıcıda son tamamlanan indirmesinde (ya da eşitlemesinde) listelenmeyen evraktır; böyle bir kaydı olmayan dava takibe alındığında ilk okunan liste taban olur. Denetimde “Ekleri Göster” bağlantıları açılmaz: portalın bir evrak için bildirdiği ek sayısı arttıysa artan ekler yeni sayılır. Ek sayısı değişmeden eklerin değişmesi denetimde görülmez; klasörün güncelliği kritikse belirli aralıklarla [eşitleme](#önceki-indirme-klasörüyle-eşitleme) yapılmalıdır.

**Portal üzerinden görüntülenemeyen dava.** Takip edilen dava kendi sorgusunda ve esas numarasıyla açık ve kapalı davalarda yapılan aramada bulunamazsa (gizlendiği, başka bir birime gönderildiği ya da başka bir nedenle portalda görünmediği için) o denetimde takipten kendiliğinden çıkarılır ve “artık portal üzerinden görüntülenemediği için” takibinin durdurulduğu adıyla bildirilir. Davanın gizlenip gizlenmediğine bakılmaz ve bildirimde bu yazılmaz; Kâtip ile gizlenen dava da aynı biçimde bildirilir. Bildirim denetim sonucunda, takip sayfasındaki **Takipten çıkarılan davalar** bölümünde, eklenti penceresinde ve işlem kaydında yer alır. Dava listesinin tam okunan bir yargı türünde artık görünmeyen takipteki dava da aynı biçimde takipten çıkarılır. İndirilmiş dosyalara dokunulmaz; dava yeniden görünürse yeniden takibe alınabilir.

**Durum değişiklikleri.** Takip edilen davanın portaldaki durumu (sorgu sonucundaki “Dosya Durumu”) her denetimde ve dava listesi alındığında okunur; her değişiklik bildirilir: “Açık” → “Açık (Durdurulmuş : …)” gibi parantez içindeki değişiklikler ve “Açık” → “Kapalı” dahil. Değişiklik takip sayfasında **Durum değişikliğini gördüm** denene kadar gösterilir ve işlem kaydına yazılır. Kapalı davalara da evrak eklenebildiği için hiçbir dava kapalı göründüğü için takipten çıkmaz; dava takipten, kullanıcı çıkarırsa ya da yukarıda anlatıldığı gibi portal üzerinden artık görüntülenemezse çıkar.

### Dava listesi

Takip sayfasındaki **Tüm davaların listesini al** (liste alındıktan sonra **Listeyi yenile**), Dosya Sorgulama’da seçilen her yargı türü için bütün mahkemeleri, Danıştay Dosya Sorgulama’da ise davası bulunan her daireyi (portal Danıştay’da yalnızca kullanıcının davası olan daireleri sunar ve “Tümü” seçeneği yoktur) sorgular ve kullanıcının dava listesini çıkarır. Anayasa Mahkemesi bireysel başvuruları kapsam dışıdır. Takip sayfasındaki **Listesi alınacak yargı türleri** kutularının hepsi varsayılan olarak işaretlidir; hepsi işaretliyken formun sunduğu bütün yargı türleri ve Danıştay sorgulanır, işareti kaldırılan yargı türleri sorgulanmaz.

- Portal açık ve kapalı davaları birlikte listeler (formdaki Açık/Kapalı seçimi portalın sayfasında kullanılmıyor). Durumu “Kapalı” ile başlayan dava kapalı, diğerleri (“Açık”, “Açık (Durdurulmuş : …)”, “İstinafta” vb.) açık sayılır. Sayfalarda açık ve kapalı davalar birlikte gösterilir; durum süzgeciyle daraltılabilir.
- **Tablo.** Takip sayfasında listedeki davalar bir tabloda gösterilir: yargı türü, mahkeme ya da daire, esas no, dosya türü, açılış tarihi, durum, taraf rolü ve takip bilgisi. Tablo yargı türü, durum (varsayılan **Tümü**) ve metinle süzülür; durum seçenekleri seçilen yargı türündekilere iner ve yanlarında dava sayısı yazar. Sütun başlıklarına tıklanarak sıralanır.
- **Saklama.** Son alınan listenin satırları (mahkeme, esas no, dosya türü, açılış tarihi, durum, taraf rolü) bu bilgisayarda şifreli saklanır; Chrome kapanınca silinmez ve sayfa sonraki açılışta onlarla açılır. Liste yenilenince yerini yenisi alır; tablonun altındaki **Saklanan listeyi sil** ile silinir ve yedeğe girmez. Değişiklikleri bulmaya yarayan kayıt (satırların geri çözülemeyen özetleri, yargı türü başına dava sayıları, son alınış zamanı ve seçimler) ayrıca tutulur.
- **Dosyaya kaydetme.** Tablonun altındaki **Listeyi dosyaya kaydet** bölümünde, tabloda o an gösterilen davalar gösterildikleri sırayla e-tablo (.xlsx), CSV ya da metin (.txt) olarak kaydedilir.
- **Değişiklikler.** Her alışta önceki listeyle karşılaştırılır: **yeni dava** (önceki listede olmayan; takip sayfasındaki **Yeni açılan davaları bildir** seçimine — Bildirme / Bütün yargı türlerinde / Yalnızca seçilen yargı türlerinde — giren yargı türlerinde), **kapanan dava** (önceki listede açık, şimdi kapalı) ve **listede artık görünmeyen dava** bildirilir; bir yargı türünün ilk listesi taban alınır. Takip edilen bir dava, yargı türünün listesi tam okunduğu hâlde (1.000 kayıt sınırında kalmadan ve sorgu hata vermeden) listede görünmüyorsa takipten kendiliğinden çıkarılır; adı işlem kaydında, UYAP sekmesindeki sonuç kartında ve takip sayfasındaki değişikliklerde bildirilir. Durumu “Kapalı” görünen dava takipten çıkmaz. Değişiklikler takip sayfasında **Değişiklikleri gördüm** denene kadar gösterilir.
- **1.000 kayıt sınırı.** Portal bir sorguda en çok 1.000 kayıt gönderir. Liste bu sayıya ulaşırsa bilinen sayfalayıcılar denenir (portalın kendi sayfa numaraları, sonra tablonun “Sonraki” bağlantısı) ve yalnızca yeni kayıt getirirlerse kullanılır. İlerlenemezse hata verilmez, “1.000 dava dosyası listelendi; dahası olabilir, eklenti devamını göremiyor” uyarısı gösterilir ve o yargı türünde listeden çıkan dava bildirilmez. Aynı yöntem **Birden çok dava indir** sayfasında okunan listelerde de uygulanır.
- **Listede tutulacak davalar.** Takip sayfasında **Tümü** (varsayılan), **Yalnızca açık davalar** ya da **Yalnızca açık olmayan davalar** seçilebilir. Portal açık ve kapalı davaları her zaman birlikte gönderdiği için seçim sorguyu değiştirmez; listede sayılan, gösterilen ve yeni dava olarak bildirilen davaları belirler. Takip edilen davanın kapanması ve durum değişikliği her durumda bildirilir.
- **Liste takibi.** Liste ilk kez alınınca düzenli yenileme açılır; sıklık varsayılan olarak **Ayda bir**dir ve **Günde bir**e kadar düşürülebilir (**Haftada bir** ya da 1–365 gün de seçilebilir). Listenin de davalardan ayrı bir saati vardır (varsayılan **17:30**). Süresi dolunca dava takibi gibi Chrome açılışında ve saatinde hatırlatılır, UYAP oturumunun başında ya da açık UYAP sekmesinde sorulur; denetim önce listeyi yeniler, sonra takip süresi dolan davaları açar. Liste takibi takip sayfasındaki **Düzenli yenileme** bölümünden kapatılabilir.
- **Kullanım.** Liste alınınca sonuç UYAP sekmesinde bir kartla, takip sayfasında sayfanın üstünde (sayfa o sırada önündeyse kartla da), eklenti penceresinde ve, UYAP sekmesi görünmüyorsa ve izin verildiyse, masaüstü bildirimiyle gösterilir. Takip sayfasında tablodaki davalar işaretlenip **Seçilenleri takip et** ile takibe alınabilir; takip edilen davalar aynı tablodan **Seçilenleri takipten çıkar** ile (onayla) çıkarılabilir. Danıştay listesinde taraf rolü sütunu olmadığı için Danıştay davalarında rol boş kalır. **Birden çok dava indir** sayfasındaki **Tüm davaları listele** dava listesini UYAP sekmesinde yeniden alır ve aynı sütunlarla, süzülüp sıralanabilen bir tabloda seçime açar (takip sayfasındaki liste de bununla güncellenir).

**Hatırlatma.** Takip süresi dolan dava (ya da yenileme süresi dolan dava listesi) varsa Chrome açılınca ve, Chrome açıksa, takip saati geldiğinde eklenti simgesinde süresi dolan dava sayısı (turuncu) gösterilir ve eklenti penceresinde şu soru çıkar:

- **Tamam:** denetim, UYAP’a giriş yapıldığında sorulur; pencere bu Chrome oturumunda aynı davalar için yeniden sormaz.
- **Bu seferlik atla:** süresi dolan davaların bu dönemi denetlenmeden geçilir; süre bir dönem sonra, davanın takip saatinde yeniden dolar.
- **Takibi bırak:** süresi dolan davalar, onaydan sonra takip listesinden çıkarılır.

Hatırlatma takip sayfasından kapatılabilir; isteğe bağlı olarak (biten denetimin sonucuyla birlikte) masaüstü bildirimiyle de gösterilir (varsayılan: kapalı; açılınca Chrome bildirim izni ister). **Takip sürelerini denetle** düğmesi hatırlatmayı istenildiği an yapar. Chrome açılırken sekme açılmaz.

**Sonuç ve indirme.** Denetim sonunda UYAP sekmesinde bulunanlar yazar; sonuç takip sayfasında ve eklenti penceresinde de gösterilir, masaüstü bildirimi açıksa UYAP sekmesi görünmezken bildirimle de iletilir; yeni evraklar simgede mavi “+N”, eklenti penceresinde ve takip sayfasında gösterilir. **Yenileri indir**, yeni evrakı olan davaları [dava kuyruğuyla](#birden-çok-davanın-indirilmesi), yalnızca son indirmeden bu yana eklenen evrakları ve o anki indirme ayarlarıyla indirir.

**Takip sayfası** (eklenti penceresindeki **Dava takibi** satırı) davaları, sıklıklarını ve saatlerini, son denetimlerini, evrak ve yeni evrak sayılarını ve sonraki denetimin gününü ve saatini gösterir. Davalar portaldaki tam başlıklarıyla gösterilir; adı henüz bilinmeyen davada eksik kısım açıkça yazılır. **Takipten çıkar** ve **Takip listesini kaldır** ile liste silinir; indirilmiş dosyalara dokunulmaz.

## Dava dosyası gizleme ve gizliliğin kaldırılması

UYAP Vatandaş Portal, kullanıcının bir dava dosyasını gizlemesine izin verir (UYAP İşlemlerim › Dosya Gizleme) ve gizlenen dava dosyalarının listesini ayrı bir sayfada gösterir (Dosya Gizliliği Kaldırma). Kâtip bu sayfalardaki adımları (menü, yargı türü, esas numarasıyla sorgu, listede dava dosyasının bulunması) kullanıcı adına yürütebilir:

- **Gizleme:** eklenti penceresindeki **Dosya gizliliği** satırıyla açılan sayfada ya da takip sayfasındaki dava listesi tablosunda dava dosyaları işaretlenip **Seçilenleri gizle…** düğmesine basılır. Liste, son alınan dava listesidir; alınmadıysa ya da eskidiyse **Dosya gizliliği** sayfasındaki **Dava listesini al** ile alınır. Danıştay dava dosyaları gizlenemez.
- **Gizliliği kaldırma:** aynı sayfada **Listeyi portaldan oku** ile portal üzerinden gizlenmiş dava dosyaları listelenir; dava dosyaları işaretlenip **Seçilenlerin gizliliğini kaldır…** düğmesine basılır. Bu liste sayfada kapalı gelir, **Listeyi göster** ile açılır.
- **Tablolar:** iki tablo da aranır, süzülür (gizlenecekler yargı türü, mahkeme, dosya türü ve durumla; gizlenmiş olanlar birim ve dosya türüyle) ve sütun başlığına tıklanarak sıralanır. Tümünü seçme kutusu yalnızca görünen satırları alır. Süzgeç nedeniyle görünmeyen seçili dava da işleme girer; sayısı tablonun üstünde yazar ve onay penceresinde bütün davalar listelenir.
- **İndirilmekte olan dava:** gizlenmek istenen dava indirme kuyruğunda bekliyorsa ya da indiriliyorsa sorulur: **Önce indir, sonra gizle**, **Kuyruktan çıkar ve gizle** ya da **Vazgeç**. Gizlenen dava portal sorgularında listelenmeyebileceği için sonradan indirilemeyebilir. Önce indirilmesi seçilen davada indirme eksik biterse gizleme başlatılmaz ve nedeni yazar.

> **Uyarı.** Gizlenen dava dosyası, gizliliği kaldırılana kadar UYAP Vatandaş Portal’da, e-Devlet’te ve portala bağlı öteki resmî uygulamalarda görünmeyebilir. Dava dosyası UYAP’tan silinmez. Portal üzerinden gizlenmiş dava dosyası Kâtip’te de listelenmez, takip edilemez ve indirilemez; takip ediliyorsa takipten çıkarılır. Özellik yalnızca sonuçları bilinerek kullanılmalıdır.

Gizleme ve gizliliğin kaldırılması **hiçbir zaman kendiliğinden yapılmaz**; birden çok dava dosyası seçilebilir. Düğmeye basılınca Kâtip, giriş yapılmış UYAP sekmesinde ilk dava dosyasını portalın sayfasında bulur ve portalın onay sorusunu açar; kullanıcı portala yönlendirilmez. Eklentinin sayfasında tek bir onay penceresi gösterilir: Kâtip’in uyarısı, seçilen dava dosyaları ve portalın ilk dava dosyası için sorduğu sorunun metni. Birden çok dava dosyası seçildiyse onayın yalnızca gösterilen soru için geçerli olduğu da yazılır. İşlem Kâtip tarafından kendiliğinden geri alınmaz: gizleme, Kâtip ile yalnızca portalın Dosya Gizliliği Kaldırma sayfasında görünen dava dosyaları için geri alınabilir; gizliliğin kaldırılması ise dava dosyasının yeniden gizlenmesiyle. Kullanıcı burada onaylarsa Kâtip bu soruyu kullanıcı adına **Onayla** ile yanıtlar ve dava dosyalarını sırayla işler; portalın sorusu farklı olan dava dosyasında **İptal**’e basılır, işlem yapılmaz ve bu, sonuçta belirtilir. Kullanıcı vazgeçerse ya da 5 dakika (bekleyen başka iş varsa 2 dakika) içinde yanıt vermezse portalda **İptal**’e basılır ve hiçbir dava dosyasına dokunulmaz; süre dolduğunda onay penceresi bunu yazar ve yalnızca **Kapat** düğmesi kalır. Sonuç her dava dosyası için işlemin başlatıldığı sayfada (takip sayfası ya da **Dosya gizliliği** sayfası) ve işlem kaydında yazar. İş sürerken UYAP sekmesinde başka işlem yapılmamalıdır. Süren iş **İptal et…** ile durdurulabilir; o ana kadar işlenen dava dosyaları olduğu gibi kalır. Gizleme sürerken istenen öteki işler ve başka bir iş sürerken istenen gizleme [sıraya alınır](#aynı-anda-birden-çok-iş); sıradaki gizlemenin onay sorusu, sırası gelince açık Kâtip sayfalarında bildirilir. Bir seferde en çok 200 dava dosyası seçilebilir; daha çoğu seçildiğinde hiçbir işlem yapılmaz.

Portal üzerinden gizlenmiş dava dosyalarının listesi (birim, dosya no, dosya türü, açılış tarihi) yalnızca tarayıcının oturum belleğinde tutulur ve Chrome kapatılınca silinir. Portalın bu listeyle gönderdiği ad soyad bilgisi okunmaz. Ayrıntılar: [Kullanıcı sözleşmesi](SOZLESME.md) madde 6.10, [Gizlilik politikası](GIZLILIK.md).

## Eklerin sayısı ve “Ekleri Göster”

UYAP, bir evrakın eklerini evrak ağacında ancak evrakın altındaki **Ekleri Göster (N)** bağlantısına tıklanınca listeler. Kâtip bu bağlantıları indirme, seçerek indirme ya da eşitleme başlayınca sırayla kendiliğinden açar; öncesinde hiçbir bağlantıya tıklamaz.

- **İndirmeden önce** eklenti penceresindeki ek ve toplam dosya sayıları UYAP’ın bildirdiği sayılardır ve “en çok” notuyla gösterilir. Kesin sayılar ekler açılınca belli olur.
- **Sayı farkı.** UYAP bazı evrakların eki olduğunu bildirir, ancak bağlantı açıldığında “görüntülenebilir eki bulunmamaktadır” yanıtını verir ya da bildirdiğinden az ek listeler. Bu durumda indirilen dosya sayısı, UYAP’ın bildirdiği sayıdan az olur. Fark; eklenti penceresinde, indirme özetinde ve işlem kaydında hesabıyla (bildirilen, listelenen, gösterilmeyen) yazılır, ilgili evraklar dizinde ve bütünlük raporunda belirtilir.
- **Nedeni.** Gösterilmeyen eklerin, dava dosyasında kendi başına zaten listelenen belgeler olması beklenir; portal, aynı belge iki kez görünmesin diye böyle davranıyor olabilir. Portal hangi belge olduklarını bildirmediği için Kâtip bunu doğrulayamaz.
- **Açılamayan ekler.** Portal bir evrakın eklerini açmazsa indirme hatayla biter ve evrakın adı yazılır; **Kalanları indir** ile yalnızca eksikler yeniden denenir. Eşitleme ve seçerek indirme, eksik okunmuş bir listeyle sürdürülmez.

## Oturum süresi dolduğunda

### Sayfa yenileme ayarı

UYAP oturumu, sayfa yenilenmeden geçen yaklaşık 30 dakikanın sonunda sona erer; evrak indirmek bu süreyi uzatmaz. **Ayarlar › Uzun işlemlerde sayfayı gerektiğinde yenile** seçeneği iki biçimde çalışır:

- **Kapalı (varsayılan):** Kâtip sayfayı oturum süresini uzatmak için hiçbir zaman yenilemez. Oturum sona erince indirme ya da dava kuyruğu duraklar, takip denetimi durur ve sonraki girişte yeniden sorulur (indirme başarısız sayılmaz; yarım kalan evrak yeniden denenir ve bu, otomatik yeniden deneme hakkından düşülmez). Eklenti simgesinde kırmızı **!** belirir, sayfada ve eklenti penceresinde yeniden giriş yapılması gerektiği yazar; masaüstü bildirimlerine izin verildiyse ayrıca bildirim gösterilir. Portala yeniden giriş yapıldıktan sonra işlem **Devam et** ile kaldığı yerden sürer (ayrıntılar aşağıda, [Hata sayfası geldiğinde](#hata-sayfası-geldiğinde)); duran iş sırası için yeniden girişte sayfada **Sürdür** / **Sonra** sorusu da çıkar. Giriş işlemi hiçbir koşulda eklenti tarafından yapılmaz. Ayar kapalıyken uzun bir işlem (indirme, dava kuyruğu, takip denetimi) başlatılmadan önce bu durum hatırlatılır ve ayar, öneri yapılmadan gösterilir.
- **Açık:** kullanıcı tarafından, ne anlama geldiğini anlatan metin okunup onay kutusu işaretlenerek açılır. Açıkken aşağıdaki biçimde çalışır; bu, süren işlem yarıda kesilmesin diye portalın oturum zaman aşımını işlem süresince ertelemeye çalışır. Oturumun sona ermesi yine de kesin olarak önlenmez; sona ererse işlem, ayar kapalıyken olduğu gibi duraklar. Kullanımın portalın kullanım koşulları ve mevzuat bakımından değerlendirilmesi ve sonuçları kullanıcıya aittir ([kullanıcı sözleşmesi](SOZLESME.md) Madde 6 ve 7).

Kurulumdan ve güncellemeden sonra ilk açılışta iki durumun ne anlama geldiği bir kez anlatılır. Ayar açık da kapalı da olsa, kişinin kendi güvenliği için portaldan “Güvenli Çıkış” yapılana kadar bilgisayarın başından ayrılmamak önerilir.

Ayar yalnızca oturum süresi için yapılan yenilemeyi belirler. Kâtip davalara portalın sayfaları arasında geçerek ulaştığı için sayfa; kuyrukta sıradaki davaya geçerken, dava listesi sorgulanırken, takip denetiminde ve süren indirme [kısa bir işe yer verirken](#aynı-anda-birden-çok-iş) ayar kapalıyken de yeniden yüklenir.

Ayar açıkken:

- İndirme sürerken, sayfanın son yüklenmesinden 10 dakika sonra, inmekte olan evraklar bitince yeni evrak başlatılmadan sayfa yenilenir.
- Yenilenen sayfada Kâtip, açılan sayfayı tanıyarak dava dosyasına geri döner: duyuru ya da bilgilendirme pencereleri yalnızca **Kapat** düğmeleriyle kapatılır (**Tekrar Gösterme**, **Okudum** gibi seçeneklere dokunulmaz), sol menüden **Dosya Sorgulama** (ya da **Danıştay Dosya Sorgulama**) açılır, dava dosyasının açıldığı sorgu aynı seçimlerle yeniden yapılır, sonuç listesinde dosya bulunur (liste sayfalıysa sayfalar dolaşılır), **Dosya Görüntüle** ile açılır ve **Evrak** sekmesine geçilir.
- İndirme aynı ayarlarla ve aynı adlarla sürer; tamamlanan evraklar yeniden indirilmez. Sayfa yenilendiğinde dava dosyasının evrak listesi değişmişse sayfalar yeniden okunur.
- Taraf bilgileri ve dosya ayrıntı bilgileri yenilemelerden sonra, dizin yazılmadan önce yeniden okunur.
- Dava dosyası yeniden açılamazsa (ör. sorgu sonucunda bulunamazsa) indirme duraklatılır ve nedeni gösterilir; dava dosyası elle açılıp **Devam et** düğmesine basıldığında indirme kaldığı yerden sürer.
- Dava kuyruğunda birleşik PDF beklenirken ve uzun bir takip denetiminde de aynı aralıkla yenilenir.
- Bu özellik, dava dosyası **Dosya Sorgulama** ya da **Danıştay Dosya Sorgulama** sayfasından açıldığında çalışır; dosya başka bir yoldan açıldıysa sayfa yenilenmez ve durum işlem kaydına yazılır.
- Yenileme sırasında kullanılan bilgiler (sorgu seçimleri, kalan evrakların listesi) yalnızca tarayıcının oturum belleğinde tutulur; portalın evrak kimlikleri en çok 15 dakika kalır; ayrıntılar [gizlilik politikasında](GIZLILIK.md).

### Hata sayfası geldiğinde

Portal, evrak yerine `Hata.html` adlı bir hata sayfası gönderebilir. Bu sayfa yalnızca oturum sonlandığında değil, portalın tek bir evrakı veremediği durumlarda da (örneğin evrakın e-Yazışma paketi bozuksa) gelir; bu durumlarda sayfa aynıdır, yalnızca içindeki “Hata Mesajı” farklıdır. Kâtip sayfanın metnini okuyarak bunları ayırır. UYAP’ın evrak adıyla (`evrak_<numara>.html`) gönderdiği HTML dosyaları, birkaç yüz bayt bile olsa (örneğin KEP İletisi bildirimleri) evrak olarak kaydedilir. Hata sayfası hiçbir durumda diske kaydedilmez; ilgili evrak “indirildi” sayılmaz.

**Oturum sona erdiyse** (UYAP’ın iletisi “Doğrulama hatası. Lütfen tekrar deneyiniz.”, “Zaman Aşımı” başlıklı sayfa ya da giriş sayfası):

- İndirme otomatik olarak duraklatılır, eklenti simgesinde kırmızı **!** işareti belirir.
- Yeniden giriş yapıldıktan sonra:
  - **Sayfa yenilenmediyse** eklenti penceresindeki **Giriş yaptım, devam et** düğmesine basılır.
  - **Sayfa yenilendiyse** dava dosyası yeniden açılıp **Kalanları indir** düğmesine basılır. Tamamlanan evraklar atlanır.

**UYAP erişimi reddettiyse** (iletide `Http.status:403` geçer): oturum büyük olasılıkla sona ermiştir, ancak ileti bunu kesin olarak söylemez. İndirme ilk evrakta duraklatılır ve evrak başarısız sayılmaz:

- Yeniden giriş yapıldıktan sonra, sayfa yenilenmediyse **Devam et** düğmesine basılır; aynı evrak yeniden denenir. Sayfa yenilendiyse dava dosyası yeniden açılıp **Kalanları indir** düğmesine basılır.
- Oturum açık olduğu hâlde hata yineleniyorsa **Sonraki evrakları dene** ile o evrak başarısız sayılıp indirme sürdürülür.

**UYAP’ın belge deposu evrakı veremediyse** (iletide “Döküman saklama sistemine ulaşırken hata oluştu” geçer) ya da hata sayfası boş geldiyse veya okunamadıysa: bu durumun birkaç dakika içinde geçtiği görülmüştür. Evrak başarısız sayılmadan önce 30 saniye, 1 dakika ve 2 dakika arayla kendiliğinden yeniden denenir; beklendiği eklenti penceresinde ve işlem kaydında yazar. Üç denemede de verilemezse aşağıdaki gibi başarısız sayılır.

**Evrak verilemediyse** (başka herhangi bir ileti):

- Yalnızca o evrak başarısız sayılır; UYAP’ın iletisi işlem kaydına ve başarısız evraklar listesine yazılır. Evrak kendiliğinden yeniden denenmez; indirme sonraki evrakla sürer ve sonunda **Başarısız evrakları yeniden dene** ile yeniden denenebilir.
- İleti tanınmazsa da evrak aynı biçimde başarısız sayılır.
- Art arda üç evrak için hata sayfası gelirse indirme duraklatılır; portal geçici bir sorun yaşıyor olabilir. İki seçenek eklenti penceresinde, dava kuyruğunda ayrıca kuyruk sayfasında sunulur:
  - **Devam et:** son evrak yeniden denenir; yine art arda üç hata gelirse indirme yeniden duraklatılır.
  - **Sonraki evrakları dene:** son evrak başarısız sayılır ve indirme, hata sayfası gelse de durmadan sonuna kadar sürer (oturum sonunda yine duraklatılır).
- Portalın hata verdiği evraklar bir süre sonra çoğu zaman indirilebilir; **Başarısız evrakları yeniden dene** ile yeniden denenebilir. Yeniden denemede de art arda üç hata gelirse indirme duraklatılır.

## Önceki indirme klasörüyle eşitleme

Daha önce (örneğin başka bir bilgisayarda ya da oturum düşmesi yaşanmış bir indirmede) oluşturulmuş klasörden devam etmek için kullanılır.

1. Dava dosyası ve Evrak sekmesi açıkken eklenti penceresinde **Eşitle** düğmesine basılır. Yeni sekmede eşitleme sayfası açılır.
2. **Listeyi oku** ile dava dosyasındaki tüm evraklar okunur. Bu adımda hiçbir dosya indirilmez.
3. **Klasör seç** ile önceki indirme klasörü seçilir (örneğin `Masaüstü\UYAP_Evraklar\2024-999 - Örnek 1. Asliye Hukuk Mahkemesi`). Bir üst klasör olan `UYAP_Evraklar` da seçilebilir.
4. Sonuç tablosunda klasörde doğrulanan, indirilecek ve hatalı dosya sayıları görünür.
   - Klasör adı dava dosyasıyla uyuşmuyorsa ya da klasörde bu dosyaya ait olmayan dosyalar varsa *“Bu klasördeki dosyalar bu dava dosyasına ait değil gibi görünüyor”* uyarısı gösterilir. Bu durumda eşitleme, ancak **yine de devam edilsin** kutusu işaretlenirse yapılır.
5. **Eşitle** ile doğrulanan evraklar tamamlandı olarak işaretlenir ve (seçiliyse) hatalı dosyalar silinir; dava klasörüne güncel [dizin ve bütünlük raporu](#dava-dosyası-dizini-ve-bütünlük-raporu) yazılır. Ardından **Eksik evrakları indir** ile yalnızca eksikler indirilir; indirme bitince dizin ve rapor yeniden yazılır.

Klasörde uzantısız kaydedilmiş evraklar (örneğin önceki bir sürümle indirilmiş olanlar) varsa sonuç bölümünde ayrıca listelenir: her birinin türünün içeriğinden anlaşılıp anlaşılmadığı gösterilir ve ne yapılacağı sorulur. **Uzantılı kopyalarını oluştur** seçilirse türü anlaşılan her evrakın yanına aynı içerikle ve doğru uzantıyla bir kopya yazılır (örneğin `…-ek-001-4512345602` yanında `…-ek-001-4512345602.xls`); **Dokunma** seçilirse hiçbir dosya değiştirilmez. Özgün dosyalar her durumda olduğu gibi kalır; kopyalar eşitlemede eklentinin ürettiği dosyalar arasında sayılır.

Aynı evrakın “ (1)”, “ (2)” gibi ikinci kopyaları (aynı global evrak numarasını taşıyan dosyalar) sonuç bölümünde ayrıca listelenir ve istenmedikçe dokunulmaz. **İkinci kopyaları sil…** ile, onay verildikten sonra, içeriği ilk kopyayla bayt bayt aynı olan kopyalar klasörden silinir; içeriği farklı olan kopyaya ve ilk kopyaya dokunulmaz.

**Adı ve tarihi aynı evraklar.** Evraklar, portalın her evraka bağladığı çift tıklamayla indirilir; böylece tam o satırın evrakı iner. Portalın açılır menüsündeki **Kaydet**, menünün bağlı olduğu satırı indirdiği için adı ve tarihi aynı evraklarda (örneğin aynı gün tarihli birkaç tebliğ mazbatası) başka bir satırın evrakını verebilir; menü yalnızca portal çift tıklama bağlamadığında kullanılır. Gelen evrakın global evrak numarasıyla adlandırılmış bir dosya klasörde zaten varsa yeniden yazılmaz (“ (1)” kopyası oluşmaz): çift tıklamayla indirmede bu dosya evrakın kendi dosyasıdır ve evrak “zaten kayıtlı” sayılır; menüyle indirmede ise yalnızca dosyanın o satıra ait olduğu kesinse “zaten kayıtlı” sayılır, değilse evrak indirilemedi sayılır, yeniden denenir ve işlem kaydına yazılır. Boş (yarım kalmış) dosya kayıtlı sayılmaz. Adı ve tarihi aynı evraklardan bazılarının dosyası klasörde yoksa, bulunan dosyaların hangi evraka ait olduğu adlarından anlaşılamaz; **Kalanları indir** bu gruptaki evrakların hepsini yeniden ister, klasörde bulunan dosyalar yeniden yazılmaz, eksik olanlar kaydedilir ve dizinde her evrak kendi dosyasına bağlanır. Hangi indirme yolunun kullanıldığı işlem kaydına yazılır.

Eşitlemenin doğru sonuç vermesi için **Ayarlar** bölümündeki seçeneklerin (özellikle klasör yapısı ve ek yerleşimi) ilk indirmedeki gibi bırakılması gerekir. Uzun yollar için indirmede yapılan kısaltma seçimi dava dosyası için saklanır ve eşitlemede de kullanılır.

## Dava dosyası dizini ve bütünlük raporu

<p align="center">
  <img src="docs/dava-dizini.png" width="760" alt="Dava dizini: evrak sayıları, süzgeçler ve evrak listesi">
</p>

Her indirmenin (yeniden denemeler dahil) ve her eşitlemenin sonunda dava klasörüne aşağıdaki dosyalar yazılır. İşlem kaydı dışındakiler önceki sürümlerinin üzerine yazılır; bu dosyalarda yapılan değişiklikler korunmaz. Bu dosyalar eşitlemede “eklentinin ürettiği dosyalar” arasında sayılır; evrak ya da yabancı dosya sayılmaz.

| Dosya | İçerik | Ne zaman |
|---|---|---|
| `dizin.html` | Evrakların kronolojik listesi (ekler ait oldukları evrakın hemen altında): tarih, evrak adı, tür, global evrak no, birim evrak no, esas, dosyaya bağlantı, boyut ve durum (klasörde, birleşik PDF’te, klasörde bulunamadı, indirilemedi, seçilmedi, türü anlaşılamadığı için uzantısız); son indirmeden bu yana eklenen evraklarda **Yeni** işareti. Dosyanın yanında varsa **PDF** kopyasına ve evrakın **Birleşik** PDF’ine, üstte dava dosyasının birleşik PDF’ine bağlantı verilir. Davada ayrıca ana evrak olarak bulunan ekte, o evrakın sırası yazar. Sütun başlıklarıyla sıralanır; metin, esas, tür (seçilen esastakiler) ve tarih aralığıyla süzülür; “yalnızca ana evraklar”, “yalnızca klasörde olmayanlar” ve (yeni evrak varsa) “yalnızca yeni evraklar” seçenekleri vardır. Açık ve koyu tema desteklenir. Tarayıcıda internet bağlantısı olmadan açılır; bağlantılar dava klasörüne göredir. PDF ve görüntüler tarayıcıda açılır; tarayıcının açamadığı türlerde (UDF, TIFF, Office belgeleri, arşivler) bağlantıya tıklandığında dosyanın tam yolu panoya kopyalanır ve dosya Dosya Gezgini’nin adres çubuğuna yapıştırılarak kendi programıyla açılır. | Her indirme ve eşitleme sonunda |
| `dizin.csv` | Aynı liste, tablo biçiminde (UYAP klasörü, dosya yolu, “Yeni evrak” ve “Not” sütunları dahil). Türkçe karakterlerin Excel’de doğru görünmesi için UTF-8 (BOM’lu), sütunlar noktalı virgülle ayrılmıştır. | Her indirme ve eşitleme sonunda |
| `taraflar.txt` | Dava dosyasının tarafları, UYAP’taki Taraf Bilgileri sekmesinde göründüğü gibi: rollerine göre gruplanmış ve numaralanmış olarak ad, tip (kişi/kurum) ve vekiller. Aynı liste `dizin.html` içinde, başlığın altındaki katlanabilir **Taraflar** bölümünde rol ve metinle süzülebilir biçimde yer alır (50’den fazla tarafta bölüm kapalı açılır). | Her indirme ve eşitleme sonunda, taraf bilgileri okunabildiyse |
| `dosya_ayrinti_bilgileri.txt` | UYAP’taki Dosya Ayrıntı Bilgileri sekmesindeki alanlar (ör. dosya türü, dava konusu, karar tarihi, karar no, karar sonucu, dosya durumu), sekmedeki sırayla “Alan : Değer” satırları olarak. Aynı bilgiler `dizin.html` içinde, **Taraflar** bölümünün üstündeki **Dosya Ayrıntı Bilgileri** bölümünde yer alır. Bu sekme Danıştay dosyalarında gösterilir. | Her indirme ve eşitleme sonunda, sekme portalda gösteriliyor ve okunabildiyse |
| `butunluk-raporu.txt` | Klasördeki her evrakın SHA-256 özeti, boyutu, kaydedilme zamanı ve kaynak bilgisi (UYAP Vatandaş Portal; evrak adı, tarihi, türü, global evrak no, birim evrak no, esas, UYAP klasörü, ana evrak ya da ek); özgünü kaydedilmeyip birleşik PDF’te bulunan evrakların ayrı listesi; klasörde bulunamayan evrakların listesi. | Evraklar bir klasöre yazıldığında (ayarlarda indirme yeri ya da eşitleme sayfasında klasör seçildiğinde) her indirme sonunda; ayrıca her eşitleme sonunda |
| `log.txt` ya da `log-YYYYAAGGSSDDss.txt` | Davanın işlem kaydı: her satırda tarih, saat ve yapılan işlem; her indirmenin başında uygulanan ayarlar. Seçilen klasöre indirmede tek `log.txt` tutulur: dosya varsa yeni satırlar sonuna eklenir, içindekiler değiştirilmez. Her kaydın ilk satırında dava dosyasının tam adı yazar. Klasördeki `log.txt` başka bir davanın kaydıysa (örneğin elle taşınmışsa) ya da Kâtip’in oluşturmadığı bir dosyaysa ona dokunulmaz; davanın kaydı `log-2.txt` dosyasına yazılır ve durum işlem kaydında bildirilir. Chrome indirme klasöründeki dosyalar eklenti tarafından okunamadığı için orada her indirmenin kaydı, başlama zamanını taşıyan ayrı bir dosyaya yazılır. | **Ayarlar › İşlem kaydını dava klasörüne de yaz** işaretliyse (varsayılan: açık): seçilen klasöre indirirken indirme sürerken 30 saniyede bir ve her uyarı ya da hatadan birkaç saniye sonra; indirme duraklatıldığında, durduğunda ve bittiğinde, dava birleşiğinden sonra ve UYAP sekmesi kapandığında. Evrak listesi okunamadan biten indirmede dava klasörü belli olmadığı için yazılmaz |

Taraf bilgileri indirme ve eşitleme taramasının başında Taraf Bilgileri sekmesinden okunur; ardından Evrak sekmesine dönülür. Binlerce taraflı dosyalarda tarayıcıyı kilitlememek için tablonun bütün satırları ekrana çizdirilmez (“Tümü” seçilmez): satırlar sayfanın tablo verisinden, bu mümkün değilse yüzer satırlık sayfalarla okunur. Okunan taraf sayısı UYAP’ın gösterdiği toplamla karşılaştırılır; eksik kalırsa dosyada ve dizinde “liste eksik olabilir” uyarısı yer alır. Taraf bilgileri okunamazsa indirme sürer, durum indirme özetinde ve işlem kaydında bildirilir ve `taraflar.txt` yazılmaz. Sekmedeki gizli iç numara okunmaz.

Dosya ayrıntı bilgileri de tarama başında okunur. Sekme dava dosyası açıldığında dolmuşsa doğrudan okunur, boşsa açılıp yüklenmesi beklenir ve Evrak sekmesine dönülür. Sekme portalda gösterilmiyorsa ya da alan–değer tablosu içermiyorsa dosya yazılmaz; sekme zamanında yüklenmezse indirme sürer ve durum özette bildirilir.

Chrome indirme klasörüne indirmede eklenti, kaydedilen dosyaları okuyamaz. Bu nedenle bu kipte indirme sonunda yalnızca dizin yazılır (dosyaların yerleri Chrome’un indirme listesinden bulunur); bütünlük raporu, [eşitleme sayfasında](#önceki-indirme-klasörüyle-eşitleme) dava klasörü seçilip **Eşitle** düğmesine basıldığında üretilir. Evrakı ikinci kez indirmek gerekmez.

Rapordaki özetler, raporun oluşturulduğu anda klasördeki dosyalardan hesaplanır. Bir dosyanın özeti daha sonra yeniden hesaplandığında aynı çıkıyorsa dosya o andan beri değişmemiştir. Denetleme için komutlar dava klasöründe çalıştırılır:

- Linux: `sha256sum -c butunluk-raporu.txt` (rapordaki her evrak satırı bu komutun beklediği biçimdedir; diğer satırlar `#` ile başlar)
- Windows (PowerShell), tek dosya: `Get-FileHash -Algorithm SHA256 -LiteralPath "<dosya yolu>"`; bütün dosyalar için kullanılabilecek komut raporun başında yer alır.

### Dizinin eklentide açılması

Seçilen klasöre indirilen bir davanın dizini, eklentinin **Dava dizini** sayfasında açılır: dizin klasörden okunur ve eklenti işlevlerine, klasöre ve internete erişemeyen yalıtılmış bir çerçevede gösterilir. Dizindeki bağlantılar dava klasöründeki dosyayı açar: PDF, görüntü ve metin dosyaları yeni sekmede, HTML evraklar bağlantıları kapalı olarak yine eklentinin sayfasında gösterilir; tarayıcının açamadığı türlerde (UDF, TIFF, Office belgeleri, arşivler) dosyanın klasördeki yolu gösterilir ve panoya kopyalanır. Yalnızca dava klasörünün içindeki dosyalar açılır; eklenti bu sayfada hiçbir dosyayı değiştirmez. Chrome seçilen klasörün tam yolunu eklentiye vermediği için yol, seçilen klasörün adından başlayarak yazılır.

- **Ayarlar › İndirme bitince dava dizinini aç** (varsayılan: açık): tek bir dava indirmesi bittiğinde dizin kendiliğinden açılır. Birden çok dava indirilirken ve eşitlemede açılmaz.
- Eklenti penceresinde indirme özetindeki ve dava kartındaki **Dizini aç**, sayfanın sağ altındaki kartta **Dizini aç**, ayrıca **İndirilen davalar** sayfası dizini istenince açar.
- Chrome indirme klasöründe eklenti dosyaları okuyamadığı için dizin eklentide açılamaz; bunun yerine **Klasörü göster** ile dava klasörü Dosya Gezgini’nde gösterilir ve `dizin.html` oradan açılır.

## İndirilen davalar

Eklenti penceresindeki **İndirilen davalar** satırı, bu Chrome profilinde indirilen ya da eşitlenen davaları tablo olarak gösterir: dava adı, dava klasörü, son indirme zamanı, indirme yeri ve durum. Tablo aranabilir, durumuna göre süzülebilir ve sütunlarına göre sıralanabilir. Durum, klasör yalnızca okunarak belirlenir:

| Durum | Anlamı ve yapılabilecekler |
|---|---|
| Dizin var | **Dizini aç** ile dizin eklentinin sayfasında açılır |
| Dizin dosyası bulunamadı | Dava klasörü yerinde ama `dizin.html` yok; **Eşitle** ile dizin yeniden yazılır |
| Klasör bulunamadı | Dava klasörü taşınmış ya da silinmiş olabilir; **Eşitle** (yeni yerinde) ya da **İndirme geçmişini sil** |
| Klasör izni gerekiyor | Chrome klasöre erişim iznini yeniden soruyor; **İzin ver**. Önceden kullanılmış indirme yerlerinin izni de buradan verilir |
| Chrome indirme klasörü | Eklenti bu klasörü okuyamaz; **Klasörü göster** |

**Eşitle**, davayı açık ve giriş yapılmış UYAP sekmesinde, indirildiği sorguyla (bulunamazsa esas numarasıyla) açar ve ardından [eşitleme sayfasını](#önceki-indirme-klasörüyle-eşitleme) açar. Kâtip UYAP’ı hiçbir durumda kendisi açmaz; açık bir UYAP sekmesi yoksa portala giriş yapılması istenir.

**İndirme geçmişini sil**, seçilen davaların bu listedeki kaydını, hangi evrakların indirildiği bilgisini ve son indirmeden bu yana yeni evrakları bulmaya yarayan listeyi siler (takip edilen davada bu liste, aradaki yeni evraklar bildirilebilsin diye korunur). Dava klasörleri ve dosyalar silinmez. Silmeden önce ne silineceği yazılarak onay istenir. Önceki sürümlerde indirilen davalar listede görünmez; yeniden indirildiğinde ya da eşitlendiğinde eklenir.

Eklenti penceresinde açık davanın son indirme zamanı ve yeri gösterilir; dava daha önce şu anki indirme yerinden başka bir yere indirildiyse, dosyaların iki yere bölünmemesi için uyarı çıkar.

### İndirme geçmişi olmayan dava

Bir dava için Kâtip’te indirme geçmişi yoksa (ilk kez indiriliyorsa ya da geçmişi silinmişse) indirme başlamadan:

- **Seçilen klasörde** aynı adlı dava klasörü varsa klasör, [eşitlemedeki](#önceki-indirme-klasörüyle-eşitleme) gibi dava dosyasıyla karşılaştırılır (yalnızca dosya adları ve boyutları okunur; klasörde bütünlük raporu varsa boyutlar onunla da karşılaştırılır). Uyuşmayan bir şey yoksa klasörde bulunan evraklar yeniden indirilmez, eksikler indirilir; **Daha önce indirilen evrakları atla** kapalı olsa da “ (1)” kopyası oluşmaz. Eşleşmeyen dosya, boş ya da hatalı dosya, ikinci kopya ya da bütünlük raporundakinden farklı boyut görülürse indirme başlamaz ve sorulur: **Eşitleme sayfasında incele**, **Yine de indir** (klasörde bulunan evraklar yeniden indirilmez, eşleşmeyen dosyalara dokunulmaz) ya da **Vazgeç**.
- **Chrome indirme klasöründe** eklenti klasörü göremediği için indirmeden önce bilgi verilir ve aynı seçenekler sunulur: dava daha önce oraya indirildiyse evraklar yeniden iner ve dosyalar “ (1)” gibi ekli adlarla ikinci kez kaydedilir.
- **Birden çok dava indirilirken** soru gerektiren davada kuyruk bekler; seçenekler **Kuyruğu durdur, eşitleme sayfasında incele**, **Bu davayı atla** ve **Yine de indir**’dir. Soru UYAP sayfasında ve eklenti penceresinde gösterilir; kuyruk sayfasında da yazılır.

## Dava klasörünü ZIP olarak kaydetme

Dava klasörü, içindeki bütün dosyalarla ve klasör yapısı korunarak tek bir ZIP dosyası olarak kaydedilebilir; örneğin dosyayı bir başkasıyla paylaşmak ya da arşivlemek için. ZIP bu bilgisayarda oluşturulur, hiçbir dosya dışarı gönderilmez ve dava klasöründeki dosyalar değiştirilmez.

ZIP iki yerden başlatılır:

- **İndirme özeti:** indirme bitince eklenti penceresindeki **ZIP olarak kaydet…** düğmesi.
- **Eşitleme sayfası:** dava klasörü seçildikten sonra **Eşitle** düğmesinin yanındaki **ZIP olarak kaydet…** düğmesi. Dizin ve bütünlük raporunun ZIP’te güncel olması için önce **Eşitle**’ye basılabilir.

Düğme yeni bir sekmede ZIP sayfasını açar. Sayfada dava klasöründeki dosya sayısı ve toplam boyut gösterilir; ZIP oluşturulmadan hemen önce sıkıştırma biçimi seçilir:

| Seçenek | Açıklama |
|---|---|
| **Hızlı** (varsayılan) | PDF, UDF, görüntü, arşiv, Office (DOCX/XLSX/PPTX), ses ve video dosyaları olduğu gibi saklanır; bu türler zaten sıkıştırılmış olduğundan yeniden sıkıştırmak çok az yer kazandırır. Metin, HTML, CSV, XML ve diğer türler sıkıştırılır. |
| **Tümünü sıkıştır** | Bütün dosyalar sıkıştırılır. ZIP biraz daha küçük olur; büyük dava dosyalarında belirgin şekilde daha uzun sürer. |

**İçerik.** Dava klasöründe ne varsa ZIP’e girer: özgün evraklar, Kâtip’in ürettiği dosyalar (`dizin.html`, `dizin.csv`, `butunluk-raporu.txt`, `taraflar.txt`, `dosya_ayrinti_bilgileri.txt`, işlem kaydı, PDF kopyaları, birleşik PDF’ler, arşivlerden çıkarılan dosyalar, uzantılı kopyalar) ve klasöre sonradan eklenen dosyalar. ZIP’in içinde dava klasörü adıyla tek bir üst klasör bulunur; açıldığında dava klasörü olduğu gibi ortaya çıkar. Yalnızca geçici ve sistem dosyaları (yarım kalmış indirmeler `.crdownload`, `.tmp`, `desktop.ini`, `Thumbs.db`, `.DS_Store`, Office kilit dosyaları `~$…`) ve Kâtip’in kendi kayıtlarını tuttuğu `_katip` klasörü dışarıda bırakılır.

**Ad ve yer.** ZIP’in adı dava klasörünün adı ve oluşturulma zamanıdır: `<dava klasörü>-YYYYMMDDHHmmss.zip` (ör. `2024-999 - Örnek 1. Asliye Hukuk Mahkemesi-20261206143005.zip`).

| İndirme yeri | ZIP’in kaydedildiği yer |
|---|---|
| Ayarlarda seçilen klasör | Dava klasörünün yanına (içine değil). Aynı adlı dosya varsa üzerine yazılmaz, adına “ (1)” eklenir. |
| Chrome indirme klasörü | Chrome, eklentilerin indirme klasöründeki dosyaları okumasına izin vermez; bu nedenle ZIP sayfasında **Dava klasörünü seç** ile dava klasörü (ya da onu içeren klasör) seçilir. ZIP’in yeri ve adı kaydetme penceresinde belirlenir. |
| Eşitleme sayfasından | Kaydetme penceresinde belirlenir. |

ZIP, dava klasörünün içine değil yanına ya da başka bir yere kaydedilmelidir; dava klasörünün içine kaydedilirse sonraki eşitlemede yabancı dosya olarak görünür.

**Büyük dava dosyaları.** Boyut sınırı yoktur. Dosyalar teker teker okunup parça parça sıkıştırılarak doğrudan diske yazılır; bellekte aynı anda yalnızca küçük bir parça tutulur. 4 GB’ı ya da 65.535 dosyayı aşan arşivler ZIP64 biçiminde yazılır (Windows 10 ve 11 Dosya Gezgini ile açılır). Dosya adlarındaki Türkçe karakterler korunur. İşlem **Durdur** ile kesilebilir; durdurulan ya da hata veren ZIP diskte yarım dosya bırakmaz.

## PDF’e çevirme ve birleşik PDF

Kâtip, indirilen evrakları UYAP’ın gönderdiği biçimde bırakabilir, PDF’e çevirebilir ya da tek PDF’te birleştirebilir. İşlem yalnızca bu bilgisayarda yapılır; hiçbir dosya dışarı gönderilmez. Seçim **Ayarlar › Dönüştürme ve birleşik PDF** bölümündedir.

| Seçenek | Sonuç |
|---|---|
| **Olduğu gibi kaydet** (varsayılan) | Evraklar UYAP’ın gönderdiği biçimde kaydedilir. |
| **Her dosyayı PDF’e çevir** | Çevrilebilen her dosya `<evrak adı>.pdf` olarak kaydedilir; bir arşivin içeriği arşivin adını taşıyan tek PDF’te toplanır, PDF’e giremeyenler [ayara göre](#arşivler-zip-uyap-evrak-paketi-e-yazışma-paketi) arşivin yanına çıkarılır. |
| **Eki olan evrakları ekleriyle birleştir** | Eki olan her evrak için ana evrak, ekleri ve arşivlerin içeriği tek PDF’te birleştirilir. Eki olmayan evraklar olduğu gibi kaydedilir. |
| **Her dosyayı PDF’e çevir ve eki olan evrakları ekleriyle birleştir** | Eki olan evraklar ekleriyle birleştirilir; eki olmayan evrakların dosyaları PDF olarak kaydedilir. |
| **Dava dosyasının tamamını birleştir** | İndirme bitince birleşik PDF sayfası açılır; bütün evraklar tarih sırasıyla, kapak ve yer imleriyle tek PDF’te (gerekirse bölümler hâlinde) birleştirilir. |

Dava dosyasının birleşik PDF’i, seçenekten bağımsız olarak indirme özetindeki ve eşitleme sayfasındaki **Birleşik PDF oluştur…** düğmesiyle de oluşturulabilir.

> Bu seçenekler, indirme yeri olarak bir klasör seçildiğinde indirme sırasında uygulanır. Chrome indirme klasöründeki dosyaları eklenti okuyamadığı için orada evraklar her durumda özgün biçimleriyle kaydedilir; PDF’ler, [eşitleme sayfasında](#önceki-indirme-klasörüyle-eşitleme) dava klasörü seçildiğinde oluşturulur.

### Özgün dosyaların kaydedilmesi

**Özgün dosyaları da kaydet** kutusu varsayılan olarak işaretli değildir. Kutu yalnızca PDF’e çevirme ve birleştirme seçeneklerinde etkilidir; **Olduğu gibi kaydet** seçeneğinde ve Chrome indirme klasöründe özgünler her zaman kaydedilir.

| Kutu | Sonuç |
|---|---|
| İşaretli | UYAP’tan gelen dosyalar klasöre kaydedilir; PDF’ler bunların yanında ayrıca oluşturulur. |
| İşaretsiz | İçeriği PDF’e **tümüyle** giren dosyanın özgünü klasöre yazılmaz. |

Özgünü kaydedilmeyen dosyanın içeriği PDF’tedir; ancak özgün dosyanın kendisi, **e-imzası** ve biçimi (UDF, arşiv yapısı vb.) saklanmaz. E-imzalı özgün belge UYAP’tan gelen dosyadır; saklanması gerekiyorsa kutu işaretlenmelidir.

Kutu işaretli değilken altında **Aynı alan için farklı değerler taşıyan UDF’lerin özgününü kaydet** seçeneği görünür (varsayılan: kapalı; [ayrıntılar](#uyap-belgelerinin-udf-görünümü)). Sonradan işaretlenmesi, daha önce yalnızca PDF olarak kaydedilmiş belgelerin özgününü getirmez.

Kutu işaretli olmasa da şu dosyaların özgünü her zaman kaydedilir:

- PDF’e çevrilemeyen dosyalar ([liste](#pdfe-çevrilmeyen-dosyalar)) ve **PDF’e çevrilecek dosya türleri** ayarında işareti kaldırılan türdeki dosyalar
- İçeriğinin bir bölümü PDF’e girmeyen dosyalar; örneğin:
  - sayfaya sığmayan ya da okunamayan bölümü, çizilemeyen görseli bulunan belgeler
  - PDF’in yazı tiplerinde bulunmayan harf ya da işaret içeren belgeler (PDF’te yerinde “�” görünür)
  - üstü çizili metin içeren HTML sayfaları (çizgi PDF’e aktarılmaz) ve verisinin bir bölümü eksik olan TIFF görüntüleri
  - gizli satır, sütun ya da sayfası; resmi, grafiği, açıklaması ya da sonucu dosyaya kaydedilmemiş formülü bulunan elektronik tablolar
  - içine başka dosyalar iliştirilmiş PDF’ler (birleşik PDF’e yalnızca sayfalar alınır)
  - sayfalarında betik, program açma, form gönderme ya da ortam oynatma bulunan PDF’ler (bunlar birleşik PDF’e alınmaz; web bağlantıları ve belge içi bağlantılar korunur)
  - yapısı olağan olmayan UDF’ler (aynı adla iki içerik dosyası, arşiv dizininde görünmeyen veri): UYAP editöründe görünen içerik PDF’tekinden farklı olabilir
  - hareketli görüntüler (PDF’e ilk kare alınır)
- İçindeki dosyaların tamamı PDF’e girmeyen arşivler (giremeyen içeriğin tamamı [arşivin yanına çıkarıldıysa](#arşivler-zip-uyap-evrak-paketi-e-yazışma-paketi) arşivin kendisi kaydedilmez)
- PDF’e alınmayan [veri, imza ve paket dosyaları](#veri-imza-ve-paket-dosyaları)
- Numarası aynı olup içeriği farklı olan dosyalar (UYAP’ın her indirmede yenilediği doğrulama kodu içerik farkı sayılmaz)

**Bekletilen dosyalar.** Birleştirme seçeneklerinde özgünler kaydedilmeyecekse, indirilen dosyalar birleşik PDF yazılana kadar tarayıcının eklentiye ayrılmış özel dosya alanında bekler ve işlem kaydında “(birleşik PDF için bekliyor)” notuyla gösterilir. Birleşik PDF yazılınca ona tümüyle girenler silinir, diğerleri klasöre yazılır.

| Durum | Bekleyen dosyalar |
|---|---|
| İndirme durdurulur ya da hata verir | Tümü klasöre yazılır |
| UYAP sekmesi ya da birleşik PDF sayfası kapatılır | Tümü klasöre yazılır |
| Tarayıcı kapanır | Tarayıcı yeniden açıldığında klasörün yazma izni sürüyorsa kendiliğinden klasöre yazılır. İzin yenilenmesi gerekiyorsa eklenti simgesinde **!** işareti görünür ve dosyalar eklenti penceresindeki **Klasöre yaz** düğmesiyle yazılır |

Klasörde aynı adlı ve aynı içerikli dosya varsa yeniden yazılmaz; içeriği farklıysa dosya “ (1)” ekiyle yazılır. Bekleyen dosyalar varken eklentinin kaldırılması bu dosyaları da siler.

**Sonradan özgünlerin istenmesi.** Özgünleri kaydedilmemiş bir dava dosyası, **Olduğu gibi kaydet** seçeneğiyle ya da **Özgün dosyaları da kaydet** işaretliyken yeniden indirildiğinde eksik özgünler indirilir; daha önce oluşturulan PDF’ler yerinde kalır.

### Hangi dosyalar PDF’e çevrilir

| Dosya | PDF’teki karşılığı |
|---|---|
| PDF | Olduğu gibi |
| UYAP belgesi (UDF) | Biçimiyle dönüştürülür ([ayrıntılar](#uyap-belgelerinin-udf-görünümü)) |
| TIFF (çok sayfalı dahil), JPEG, PNG, GIF, BMP, WebP | Her görüntü ya da TIFF sayfası bir sayfa |
| HTML | Sadeleştirilmiş görünüm (metin ve tablolar); betikler çalıştırılmaz, dış kaynaklar yüklenmez |
| Düz metin (TXT) | Metin sayfaları |
| Elektronik tablo (XLSX, XLS, CSV) | Varsayılan olarak çevrilmez (aşağıdaki ayar). Çevrilirse tablo sayfaları (hücrelerde görünen değerler; tarih ve sayılar Türkçe biçimde); sayfaya sığdırılır ya da gerçek boyutta dökülür |
| Arşiv (ZIP, UYAP evrak paketi, e-Yazışma paketi) | İçindeki dosyalar, arşivin yerinde ve sırasıyla |
| XML, JSON, e-imza ve paket dosyaları | Varsayılan olarak alınmaz |

**PDF’e çevrilecek dosya türleri** ayarında yukarıdaki türler (UYAP belgeleri, fotoğraf ve görüntüler, taranmış belgeler (TIFF), elektronik tablolar, web sayfaları, düz metin, arşivlerin içeriği) ayrı ayrı seçilir; varsayılan olarak elektronik tablolar dışında hepsi işaretlidir. Geniş tablolar PDF sayfasında okunamayabileceği ve formül, sıralama gibi özellikleri yalnızca özgün dosyada bulunduğu için tablolar varsayılan olarak Excel dosyası olarak kaydedilir. İşareti kaldırılan türdeki dosyalar PDF’e çevrilemeyen dosyalar gibi işlem görür: özgün hâlleriyle kaydedilir, birleşik PDF’te yerlerine bilgi sayfası konur; işaretsiz arşivler açılmaz. İşaretin sonradan kaldırılması, daha önce yalnızca PDF olarak kaydedilmiş dosyaların özgününü geri getirmez. Elektronik tabloların sayfaya sığdırılıp sığdırılmayacağı, tabloların kutusunun altında seçilir.

#### PDF’e çevrilmeyen dosyalar

Şu dosyalar Kâtip tarafından PDF’e çevrilmez; özgün hâlleriyle kaydedilir, birleşik PDF’te yerlerine bilgi sayfası konur:

- Word belgeleri (DOC, DOCX) ve RTF belgeleri
- OpenDocument belgeleri (ODT, ODS, ODP) ve PowerPoint sunumları (PPT, PPTX)
- Excel ikili çalışma kitapları (XLSB)
- HEIC/HEIF fotoğrafları (iPhone) ve SVG çizimleri
- Bazı eski ya da özel biçimli TIFF dosyaları (döşemeli, düzlemsel, eski JPEG sıkıştırmalı)
- E-posta dosyaları (EML, MSG)
- RAR ve 7-Zip arşivleri (içleri de açılmaz)
- Ses ve video dosyaları, şifreli ya da bozuk dosyalar, türü anlaşılamayan dosyalar
- Açıldığında olağan dışı büyüyen dosyalar: 100 milyon pikselden büyük PNG, GIF, BMP ve WebP görüntüleri, bellekte 512 MB’ı aşan TIFF sayfaları, 300.000 hücreden geniş alana yayılan tablolar ve metni 5 milyon karakteri aşan belgeler

RTF, e-posta ve SVG dosyaları metin dosyasıdır; ama olduğu gibi PDF’e yazıldıklarında belge yerine biçim kodlarını gösterecekleri için içeriklerinden tanınır ve çevrilmez.

Türler dosyanın uzantısından değil içeriğinden belirlenir; örneğin `.zip` uzantısıyla gönderilen bir UDF, UYAP belgesi olarak çevrilir; UDF’nin yanında başka dosyalar da varsa bunlar belgenin ardından eklenir. Birleşik PDF’te, PDF’e eklenemeyen bir dosyanın yerine adını, yerini, türünü, boyutunu, SHA-256 özetini ve eklenememe nedenini gösteren bir bilgi sayfası konur. Aynı adda Kâtip’in üretmediği bir PDF varsa üzerine yazılmaz.

Dava klasöründe önceden bulunan ve PDF kopyası olmayan dosyaların kopyası da, PDF’e çevirme seçeneği açıkken, indirme ya da eşitleme sonunda oluşturulur.

#### Arşivler (ZIP, UYAP evrak paketi, e-Yazışma paketi)

Arşivler iç içe olanlarla birlikte açılır ve içerikleri PDF’e yer imleriyle yerleştirilir. İlgili ayarlar **PDF’e çevirme, birleşik PDF ve arşiv ayarları** bölümündedir:

- **Arşivlerin içeriği klasöre ayrı dosya olarak çıkarılsın:** **Hayır** (varsayılan), **Yalnızca PDF’e eklenemeyenler** ya da **Tümü**. Çıkarılan dosyalar arşivin yanına `<arşiv adı>-001-<ad>.<uzantı>` biçiminde yazılır. İçindeki dosyaların hiçbiri PDF’e giremeyen bir arşivde de (örneğin yalnızca XLSB dosyaları içeren bir ZIP) dosyalar ayara göre çıkarılır; o zaman arşivin PDF’ine dosyaların bilgi sayfaları yazılır. İçinde e-Yazışma paketi varsa, imzaları geçerli kalsın diye bütün olarak çıkarılır. Adı `.bin` ya da `.dat` ile biten ve türü içeriğinden anlaşılan dosya, anlaşılan uzantıyla çıkarılır (`rapor.7z.bin` → `…-rapor.7z`). Program, betik, kısayol ve disk kalıbı dosyaları (EXE, JS, BAT, LNK, ISO ve benzerleri) hiçbir seçenekte çıkarılmaz; arşivde kalır ve arşiv de kaydedilir. Arşivde boş gösterilip içinde veri bulunan, paketin bilinen parçalarından olmayan ya da sistem dosyası adı taşıyan belgeler sessizce atlanmaz: PDF’e eklenir ya da eklenemediği yazılır. Arşivin PDF’inde, PDF’e eklenemeyen dosyanın bilgi sayfası dosyanın klasördeki yerini bu ayara göre yazar: arşivin içinde ya da adının sonu belirtilerek arşivin yanında.
- **Ana evrakı ve eklerini yineleyen arşivleri kaydetme:** UYAP bazı evrakların yanında, ana evrakı ve eklerini yeniden içeren bir arşiv de gönderir. Seçenek açıksa, yalnızca aynı evrakın dosyalarını bayt bayt yineleyen arşiv kaydedilmez; yerine arşivin adını, boyutunu, özetini ve yinelenen dosyaları listeleyen `<arşiv adı>-yineleme.txt` notu yazılır.
- **Onay gerektiren arşivler:** 10.000’den fazla dosya, açılmış hâliyle 4 GB’tan büyük içerik, sekizden derin iç içelik ya da olağandışı sıkıştırma oranı bulunan arşivler kendiliğinden işlenmez. Arşiv özgün hâliyle kaydedilir, indirme özetinde (eşitlemede ve birleşik PDF sayfasında da) listelenir ve **Yine de işle** ile işlenir.

#### Veri, imza ve paket dosyaları

Şu dosyalar okunmak üzere hazırlanmış belgeler olmadığı için PDF’e alınmaz ve özgün hâlleriyle kaydedilir:

| Ne | Uzantılar |
|---|---|
| Veri dosyaları | XML (`.xml` ve içeriği XML olan uzantısız dosyalar), JSON (`.json`) |
| Kayıt (log) dosyaları | `.log` |
| e-Yazışma paketleri | `.eyp` |
| Ayrı e-imza dosyaları | `.p7s`, `.sgn`, `.imz`, `.sig` |
| Sertifikalar | `.cer`, `.crt` |
| Zaman damgaları | `.tsr` |
| Paket yapı dosyaları | `.rels`, `.psmdcp` |

**Veri, imza ve paket dosyalarını da PDF’e al** işaretliyse içerikleri metin olarak PDF’e eklenir; e-Yazışma paketinin üst yazısı ve ekleri belge olarak eklenir. Sistem dosyaları (`__MACOSX`, `.DS_Store`, `Thumbs.db`, `desktop.ini`, `~$…`) hiçbir durumda PDF’e alınmaz.

### Evrak birleşiği

Eki olan evrakın birleşik PDF’i evrakın yanına `<evrak adı>-birlesik.pdf`, evrak kendi klasöründeyse `birlesik.pdf` adıyla yazılır. Önce ana evrak, ardından ekler UYAP’taki sırayla yer alır; her dosyanın bir yer imi vardır. Davada ayrıca ana evrak olarak bulunan bir ekin yer iminde o evrakın adı ve tarihi yazar, örneğin “Ek 1 — Borca İtiraz Talebi (02.03.2026)”. Aynı evrakın içeriği aynı olan dosyaları bir kez eklenir.

Özgünler kaydedilmiyorken **Birleşime girmeyen ekleri ek-001’den numaralandır** ayarı açılırsa, birleşik PDF’e girmediği için kaydedilen ekler `ek-001`’den başlayarak numaralanır; kapalıyken UYAP’taki ek numaraları korunur.

### Dava dosyasının birleşik PDF’i

Birleşik PDF ayrı bir sayfada oluşturulur. Başlamadan önce ayarlar yalnızca o PDF için değiştirilebilir; ilerleme gösterilir ve işlem durdurulabilir. Sonuç, dava klasörüne `dava-dosyasi-birlesik.pdf` adıyla yazılır; ardından dizin ve bütünlük raporu yenilenir.

- **Sıra ve kapak.** Evraklar tarih sırasıyla, her evrak ekleriyle birlikte yer alır. Kapakta evrak aralığı, klasörde bulunamayan evraklar, içeriğe ilişkin notlar ve (ayar açıksa) taraf ve dosya ayrıntı bilgileri bulunur.
- **Tekrarlanan evraklar.** Bir evrak davada hem kendi başına hem başka bir evrakın eki olarak bulunabilir. **Dava birleşiğinde tekrarlanan evraklar** ayarı, aynı evrak numarasını taşıyan ya da içeriği aynı olan evrakın nerede yer alacağını belirler: **Her geçtiği yerde** (varsayılan), **Bir kez, ilk geçtiği yerde** ya da **Bir kez, son geçtiği yerde**. Numarası aynı olduğu için atlanan evrakın içeriği farklıysa özgünü kaydedilir. **Atlanan yinelemeler için yer imi notu yaz** ayarı, atlanan dosyaların yerine nerede bulunduklarını gösteren yer imleri ekler.
- **Bölümler.** Bir PDF en çok 600 MB ve 10.000 sayfa olur; daha büyük dava dosyaları `dava-dosyasi-birlesik-1.pdf`, `-2.pdf` … bölümlerine ayrılır. Ayarlardan daha küçük sınırlar girilebilir. **Ana evrak ekleriyle aynı bölümde kalsın** açıkken (varsayılan) bir evrak, tek başına sınırı aşmadıkça bölünmez.
- **Güncellik.** Klasördeki dosyalar ve ayarlar değişmediyse birleşik PDF yeniden oluşturulmaz; istenirse **Yine de yeniden oluştur** kullanılır.
- **Yeni evraklar.** Davaya sonradan gelen evraklar, birleşik PDF’te tarih sırasındaki yerlerine eklenir; var olan bir evraka gelen yeni ek o evrakın altına girer. Özgünleri klasörde bulunmayan evrakların sayfaları var olan birleşik PDF’ten alınır, bu nedenle yeniden indirilmeleri gerekmez. Bütün bölümler yeniden yazılır; kaç yeni evrak ekleneceği **Birleşik PDF oluştur** düğmesinin üstünde gösterilir. Dönüştürme ayarlarındaki değişiklikler birleşik PDF’ten alınan sayfalara uygulanmaz; kapak ve bölüm ayarları PDF’in tamamına uygulanır.
- **Eklemenin kapatılması.** **Yeni evrakları var olan dava birleşiğine tarih sırasına göre ekle** ayarı (varsayılan: açık) kapatılırsa, özgünleri klasörde bulunmayan evraklar içeren birleşik PDF’e dokunulmaz. Yeni evraklar klasörde, dönüştürme ayarlarına göre kaydedildikleri biçimde kalır ve sayfada kaç yeni evrakın eklenmediği yazar.
- **Portal listesinden kalkan evraklar.** Birleşik PDF’te bulunan bir evrak portalın evrak listesinde artık yoksa sayfaları tarih sırasındaki yerinde korunur. Bu evraklar birleşik PDF sayfasında, işlem kaydında ve birleşik PDF’in kapağında belirtilir. İstenmeyenler, sayfadaki **Birleşik PDF’ten çıkarılacak evrakları seç** bölümünde işaretlenip onaylanarak çıkarılabilir. Klasörde özgünü bulunmayan bir evrakın sayfaları çıkarıldıktan sonra geri getirilemez; klasördeki dosyalara dokunulmaz.
- **Güvenli yazma.** Birleşik PDF kendi sayfalarından yeniden oluşturulurken yeni bölümler önce `dava-dosyasi-birlesik….yeni.pdf` adıyla yazılır, denetlenir ve ancak ondan sonra eskilerinin yerine konur; bu sırada diskte birleşik PDF kadar ek yer gerekir. İşlem yarıda kalırsa bir sonraki oluşturmada tamamlanır ya da eski birleşik PDF’le sürdürülür.

> **E-imza.** Elektronik imzalı PDF’lerin imzaları birleşik PDF’te geçerli değildir; imza yalnızca özgün dosyada doğrulanabilir. Birleşik PDF ve PDF kopyaları özgün belgenin yerine geçmez.

### Birleşik PDF’in dosya listesi

Her birleşik PDF, içine tümüyle giren dosyaların yolunu, boyutunu ve SHA-256 özetini kendi içinde saklar. Özgünü kaydedilmeyen dosyalar bu liste sayesinde tanınır:

- Eşitlemede ve sonraki indirmelerde eksik sayılmaz, yeniden indirilmez.
- `dizin.html` ve `dizin.csv` içinde “Birleşik PDF’te” durumuyla ve ilgili PDF’e bağlantıyla gösterilir.
- Bütünlük raporunda, özetlerinin birleştirme sırasında hesaplandığı belirtilerek ayrı bölümde listelenir.

Dava dosyasının birleşik PDF’i ayrıca hangi evrakın hangi sayfalarda olduğunu saklar; yeni evraklar bu bilgiyle araya eklenir.

Bu tanıma, birleşik PDF dava klasöründe kaldığı sürece geçerlidir; PDF silinirse ya da başka bir programla yeniden kaydedilirse dosyalar eksik görünür ve yeniden indirilir.

### UYAP belgelerinin (UDF) görünümü

UDF, UYAP’ın kendi belge biçimidir ve UYAP Doküman Editörü ile açılır.

- **Düzen.** Sayfa boyutu ve yönü (A4, A5; dikey, yatay), kenar boşlukları, paragraf hizalaması ve girintileri, sekmeler, kalın/italik/altı çizili yazı, madde işaretli ve numaralı listeler (Türk alfabesiyle a), b), c), ç) …), tablolar, belgedeki görseller, üst bilgi, alt bilgi ve sayfa numaraları UDF’deki gibi yerleştirilir. Sayfadan uzun tablo satırları sonraki sayfalarda sürer.
- **Şablonla üretilen belgeler.** UYAP’ın şablondan ürettiği belgelerde (tevzi formu, takip talebi, tensip tutanağı gibi) alanlar, yinelenen tablo satırları ve imza bölümü belgenin içindeki veriden doldurulur; değeri olmayan alan boş bırakılır, verisi olmayan isteğe bağlı satır yazılmaz. Bir alanın değeri PDF’e yerleştirilemezse özgün UDF her ayarda saklanır.
- **Aynı alanda farklı değerler.** Bazı UDF’lerde (posta reddiyat fişi, kesinleşme şerhi gibi) aynı alan için birbirinden farklı birden çok değer bulunur. PDF’e, UYAP’ın çıktısında olduğu gibi **ilk değer** yazılır. Alanın adı işlem kaydında; yazılan ve yazılmayan değerler, o evrakın satırında olmak üzere `dizin.html` ve `dizin.csv` (**Not** sütunu) dosyalarında belirtilir. Özgün dosyaların kaydedilmediği durumda bu belgelerin özgünü de varsayılan olarak kaydedilmez; **Aynı alan için farklı değerler taşıyan UDF’lerin özgününü kaydet** işaretlenirse yalnızca bunların özgünü saklanır.
- **UYAP bilgileri.** Belgede bulunuyorsa UYAP’ın çıktılarında olduğu gibi her sayfanın altına “UYAP Bilişim Sistemindeki bu dokümana … ile erişebilirsiniz.” satırı ve UYAP doğrulama adresini (`https://evrakdogrula.uyap.gov.tr/…`) taşıyan karekod eklenir; karekod PDF’te bağlantı olarak da tıklanabilir.
- **Kopya notu.** Son sayfanın altında, kopyanın Kâtip ile üretildiği, belge e-imzalıysa e-imzanın özgün UDF dosyasında olduğu ve varsa UYAP doğrulama kodu küçük bir satırla belirtilir. Sayfanın altında belgenin kendi alt bilgisi varsa not sayfanın üst kenarına yazılır; orası da doluysa not yazılmaz (kaynak dosyanın adı ve doğrulama kodu PDF’in özelliklerinde de bulunur).
- **Yazı tipleri.** Times New Roman, Arial ve Courier New ile aynı karakter genişliklerine sahip Liberation yazı tipleri kullanılır; böylece satırlar UYAP’taki düzene yakın kırılır. PDF’e yalnızca kullanılan karakterler gömülür; metin aranabilir ve kopyalanabilir.
- **Dönüştürülemeyen belge.** Bir UDF dönüştürülemezse UDF olarak kaydedilir; durum işlem kaydında ve indirme özetinde bildirilir. İndirme başarısız sayılmaz.

## Klasör düzeni ve dosya adları

### Klasör yapısı

**Ayarlar › Klasör yapısı** bölümünde seçenekler iki grupta sunulur:

| Grup | Seçenek | Açıklama |
|---|---|---|
| UYAP klasör yapısını koruyanlar | **UYAP’taki klasör yapısı** (varsayılan) | Klasörler UYAP’taki gibi açılır: esas › evrak türü. |
| UYAP klasör yapısını korumayanlar | **Tüm evraklar dava klasöründe** | Esas ve evrak türü klasörü açılmaz; bütün evraklar doğrudan dava klasörüne kaydedilir. |
| | **Her esas için ayrı klasör** | Dava klasöründe her esas için bir klasör açılır; evrak türü klasörü açılmaz. |

- **Dava klasörü** `<esas no> - <mahkeme>` biçimindedir (örn. `2024-999 - Örnek 1. Asliye Hukuk Mahkemesi`) ve kısaltılmaz.
- **“Tüm Evraklar” klasörü** yalnızca yanında başka bir klasör oluştuğunda açılır. Bu klasör “Diğer Evraklar” ya da “Dosyaya Eklenen Son 20 Evrak” olabilir. Aksi halde esas klasörleri doğrudan dava klasöründe yer alır. Sonradan böyle bir klasör oluşur ya da ortadan kalkarsa yeni evraklar yeni düzene göre kaydedilir; daha önce kaydedilen dosyalar taşınmaz, bulundukları yerde tanınır ve yeniden indirilmez.
- **“Son 20 evrak” tekrarlarını atla** açıkken, yalnızca “Dosyaya Eklenen Son 20 Evrak” klasöründe bulunan evraklar “Diğer Evraklar” klasörüne kaydedilir. “Tüm evraklar dava klasöründe” seçeneğinde bu evraklar da doğrudan dava klasörüne kaydedilir.
- **Bu ayar kapalıyken** her klasör yapısında dava klasörü altında ayrıca “Dosyaya Eklenen Son 20 Evrak” klasörü açılır ve oradaki bütün evraklar bu klasöre kaydedilir.
- UYAP’taki klasör adlarının sonundaki evrak sayısı (örneğin “Beyan Dilekçesi (10)”) yerel klasör adına aktarılmaz.

### Eklerin yerleşimi

Her klasör yapısında geçerlidir:

| Seçenek | Açıklama |
|---|---|
| **Ana evrakın yanında** (varsayılan) | Ana evrak ve ekleri aynı klasöre yan yana kaydedilir. |
| **Eki olan evraklar kendi klasöründe** | Eki olan her ana evrak, ekleriyle birlikte ayrı bir klasöre kaydedilir; eki olmayanlar klasör açılmadan kaydedilir. |
| **Her ana evrak kendi klasöründe** | Eki olsun olmasın her ana evrak için ayrı klasör açılır. |

### Dosya ve klasör adları

**Her bilgi yolda bir kez yer alır.** Bir evrakın tam adı şu parçalardan oluşur:

```
YYYYMMDD-<esasno><esasturu>-<evrakno>-<evrakturu><sonek>.<uzantı>
```

| Parça | Açıklama |
|---|---|
| `YYYYMMDD` | Evrakın onay tarihi (yoksa sisteme gönderildiği tarih) |
| `esasno` | Esas numarası, ayırıcısız (`2024/999` → `2024999`); esası belirlenemeyen evraklarda `dosyanoyok` |
| `esasturu` | Esas türü, sadeleştirilmiş ve esas numarasına bitişik (`2024999hukukdavadosyasi`); esas belirlenemiyorsa yer almaz |
| `evrakno` | Global evrak numarası: UYAP’ın kaydedilen evraka verdiği addaki numara (`evrak_4512345601.udf` → `4512345601`); numarası bilinmeyen evraklarda `nosuz` |
| `evrakturu` | UYAP evrak türü/klasör adı, Türkçe karakterler sadeleştirilerek yalnızca `a-z0-9` ile (örn. `gerekcelikararevraki`) |
| `sonek` | Eki olan ana evrakta `-anaevrak`; eklerde `-ek-001-<ekin global evrak no’su>`, `-ek-002-…` …; eki olmayan ana evrakta yoktur |
| `uzantı` | UYAP’ın gönderdiği uzantı; uzantısız gönderilen dosyada içerikten belirlenen uzantı (bkz. aşağıda) |

**Global evrak numarası** UYAP’ta her evrakın tek numarasıdır; aynı evrak farklı esaslarda farklı birim evrak numarasıyla görünebildiği hâlde global numarası değişmez. Bu nedenle dosya adlarında global evrak numarası kullanılır; birim evrak numarası [dizinde, CSV’de ve bütünlük raporunda](#dava-dosyası-dizini-ve-bütünlük-raporu) global numarayla birlikte gösterilir. Eki olan bir ana evrakın numarası UYAP ağacından (eklerinin bilgisinden) indirmeden önce bilinir; diğer evrakların numarası UYAP evrakı gönderdiğinde, verdiği dosya adından okunur. Portal bir evrakı numarasız adla gönderirse (örneğin alternatif kaydetme akışında) o evrakın adında `nosuz` yer alır.

Üst klasörün zaten taşıdığı parça adda tekrarlanmaz:

- **Esas** (`esasno` + `esasturu`), UYAP’taki esas klasörü bulunan yapılarda (UYAP’taki klasör yapısı, her esas için ayrı klasör) adlara eklenmez.
- **Evrak türü**, UYAP’taki klasör yapısında evrak türü klasöründen anlaşıldığı için adlara eklenmez.
- **Evrak klasörü** açılan düzenlerde klasör, evrakın adını taşır. İçindeki dosyalar yalnızca rollerini taşır: `anaevrak`, `ek-001-<no>`, `ek-002-<no>` …; eki olmayan ana evrak `evrak` adını alır.
- “Diğer Evraklar” ve “Dosyaya Eklenen Son 20 Evrak” klasörleri esas ya da tür bilgisi taşımadığından, bu klasörlerdeki adlar tam haliyle kalır. Bu klasörlerdeki bir evrakın esası, aynı evrak “Tüm Evraklar” altında bulunuyorsa oradan alınır; bulunmuyorsa `dosyanoyok` yazılır.

| Klasör yapısı | Ana evrakın yanında | Evrak klasöründe |
|---|---|---|
| UYAP’taki klasör yapısı | `…\Genel Müzekkere\20240416-4512345601-anaevrak.udf` | `…\Genel Müzekkere\20240416-4512345601\anaevrak.udf` |
| Her esas için ayrı klasör | `…\2024-999 (Hukuk Dava Dosyası)\20240416-4512345601-genelmuzekkere-anaevrak.udf` | `…\2024-999 (Hukuk Dava Dosyası)\20240416-4512345601-genelmuzekkere\anaevrak.udf` |
| Tüm evraklar dava klasöründe | `…\20240416-2024999hukukdavadosyasi-4512345601-genelmuzekkere-anaevrak.udf` | `…\20240416-2024999hukukdavadosyasi-4512345601-genelmuzekkere\anaevrak.udf` |

Örnek (varsayılan seçenekler, “Son 20 Evrak” klasöründe yalnızca orada bulunan bir evrak var):

```
UYAP_Evraklar\2024-999 - Örnek 1. Asliye Hukuk Mahkemesi\
├── Tüm Evraklar\
│   ├── 2024-999 (Hukuk Dava Dosyası)\
│   │   ├── Genel Müzekkere\
│   │   │   ├── 20240416-4512345601-anaevrak.udf
│   │   │   ├── 20240416-4512345601-ek-001-4512345602.zip
│   │   │   └── 20240420-4512345603.udf
│   │   └── Reddiyat Fişi (Posta Reddiyat)\
│   │       └── 20240419-4512345610.udf
│   └── 2024-1001 (Hukuk Tevzi Dosyası)\…
└── Diğer Evraklar\
    └── 20261202-dosyanoyok-4512345604-arakarar.udf
```

Dosyalar adlarını klasörleriyle birlikte anlamlı kılar; bir dosya klasöründen çıkarıldığında (örneğin e-postaya eklendiğinde) adı tek başına esas ve türü göstermeyebilir.

Farklı evraklar global numaralarıyla ayrıldığı için adlar, UYAP’ın aynı tarihli evrakları her açılışta farklı sırayla listelemesinden etkilenmez. Yalnızca hiçbir numara taşımayan (`nosuz`) iki ana evrak aynı adı alacaksa ikincisinin adı sonekten önce `-2`, `-3` ile ayrılır (`20250514-nosuz-2-anaevrak.udf`); böylece her evrakın ekleri kendi ana evrakının hemen arkasında kalır.

UYAP aynı evrakı ağaçta birden fazla yerde gösterebilir; örneğin bir kesinleşme şerhi hem kendi klasöründe ana evrak olarak hem de birkaç bildirim yazısının eki olarak listelenir. Böyle bir evrak, UYAP’ta listelendiği her yerde ayrı bir dosya olarak kaydedilir; böylece her ana evrakın bütün ekleri kendi yanında bulunur. Yalnızca “Dosyaya Eklenen Son 20 Evrak” klasöründeki kopyalar, “Tüm Evraklar” altında da bulunuyorsa ayrıca kaydedilmez.

### Uzantısız gönderilen evraklar

Portal bazı evrakları uzantısız gönderir (sunucunun verdiği ad `evrak_<global evrak no>` biçimindedir; numara yine dosya adına alınır). Böyle bir evrak diske yazılmadan önce içeriğinin ilk baytlarından incelenir; sunucunun bildirdiği içerik türü tek başına yeterli sayılmaz.

- **Tür açıkça anlaşılıyorsa** evrak Kâtip’in adlandırma kurallarıyla ve o türün uzantısıyla kaydedilir. Açıkça anlaşılan türler: PDF, UDF, ZIP, Excel (XLSX ve eski XLS), Word (DOCX ve eski DOC), PowerPoint (PPTX ve eski PPT), OpenDocument, RTF, RAR, 7z, PNG, JPEG, GIF, BMP, WebP, TIFF, HEIC/HEIF, SVG, imzası belirgin ses ve video biçimleri; HTML ve XML yalnızca ilk satırında kendini bildiriyorsa. Eski Office dosyaları birbirinden dosyanın iç dizini okunarak ayrılır.
- **Tür anlaşılamıyorsa** evrak olduğu gibi, Kâtip’in adlandırma kurallarıyla ve uzantısız kaydedilir; PDF’e çevirme ve birleştirme gibi işlemlerin dışında kalır.
- Evrakın içeriği hiçbir durumda değiştirilmez; yalnızca kaydedilirken verilen ad belirlenir.
- Uzantısız gelen her evrak için yapılan işlem işlem kaydına yazılır; eklenti penceresinde sayılar ve **Uzantısız gelen evraklar** listesi gösterilir. Türü anlaşılamayan ya da kaydedilemeyen evrak varsa indirme bitince ayrıca uyarı verilir.

Chrome indirme klasörüne indirmede bu evraklar Chrome’un kendi indirmesi diske yazılmadan iptal edilerek portaldan okunur ve Chrome indirme klasörüne doğru adla kaydedilir.

### Uzun yollar

Windows, çok uzun dosya yollarını açamayabilir. Bu nedenle indirme klasörüne göre yol uzunluğu 230 karakterle sınırlıdır. İndirme başlamadan bütün sayfalar okunur ve her dosyanın yolu hesaplanır:

- **Sınır aşılmıyorsa** hiçbir şey sorulmaz ve hiçbir ad kısaltılmaz.
- **Sınır aşılıyorsa** indirme başlamadan bekler ve eklenti penceresinde, uygulanabilen seçenekler sunulur:
  - **Dava klasörünün adını kısalt:** Yeni dava klasörü adı, gösterilen azami uzunlukta kullanıcı tarafından girilir. Dosya adları değişmez.
  - **Dosya adlarında en uzun evrak türlerini kısalt:** En uzun evrak türleri, gereken ortak uzunluğa kadar kısaltılır.
  - **Dosya adlarında bütün evrak türlerini eşit kısalt:** Her evrak türü aynı sayıda karakter kısaltılır.
  - **Dava klasörünün adını kısalt, gerekirse evrak türlerini de:** Dava klasörü kullanıcının girdiği adla açılır. Yollar yine sınırı aşarsa en uzun evrak türleri gereken ortak uzunluğa indirilir. Tek başına hiçbir yöntemin yetmediği durumlar içindir.

Evrak türü kısaltması yalnızca türün dosya adında yer aldığı yapılarda sunulur; UYAP’taki klasör yapısında tür, kısaltılmayan UYAP klasöründen anlaşıldığı için bu seçenekler yer almaz. Evrak türü kısaltılırken aynı türdeki her dosyada aynı kısa biçim kullanılır. Farklı türler aynı kısa biçime düşmez; çakışanların sonuna numara eklenir. Dava klasörü dışındaki klasörler hiçbir seçenekte kısaltılmaz. Yapılan seçim dava dosyası için saklanır; sonraki indirmelerde ve klasör eşitlemede aynı adlar kullanılır. Eklenti penceresindeki **Bu dava dosyasının indirme geçmişini sıfırla** ile seçim de silinir.

## Görünüm ve ayarlar

<p align="center">
  <img src="docs/gorunum-koyu.png" width="760" alt="Ayarlar › Görünüm: Defter tasarımı, koyu kip">
</p>

Kâtip’in sayfaları iki tasarımla, her biri açık ve koyu kipte gösterilir: **Sade** (açık gri zemin, beyaz yüzeyler, mavi vurgu) ve **Defter** (kâğıt ve mürekkep görünümü, bordo vurgu, kutular yerine çizgiler). Seçim **Ayarlar › Görünüm** bölümünde yapılır: Tasarım (**Sade** / **Defter**) ve Kip (**Sistem** / **Açık** / **Koyu**); varsayılan Sade ve Sistem’dir. Seçim açık bütün Kâtip sayfalarına, eklenti penceresine ve UYAP sekmesindeki Kâtip kartlarına hemen yansır; dava klasörüne yazılan dizin ve PDF kapakları bu seçimden etkilenmez.

**Ayarlar** sayfası eklenti penceresindeki dişli düğmesiyle açılır ve bölümlere ayrılır: İndirme, Klasör düzeni, Dönüştürme, Takip, Hatırlatıcılar, Görünüm, Portal, Yedekleme ve Gelişmiş. Değişiklikler hemen kaydedilir. İndirme ya da dava kuyruğu sürerken dosyaların biçimini belirleyen ayarlar kilitli gösterilir.

Tam sayfalarda solda bir menü bulunur: **Açık dava** ve **İşler**; İndirme (**Birden çok dava**, **İndirilen davalar**); Takip (**Dava takibi**, **Duruşmalar**); Kişisel (**Notlar**, **Hatırlatıcılar**); Portal (**Dosya gizliliği**); altta **Yedekleme**, **Ayarlar** ve **Hakkında**. Menünün altında UYAP’ın durumu yazar: “Portalda oturum açık”, “Portalda oturum yok” ya da “UYAP sekmesi açık değil”; süren bir iş varsa ilerlemesi de burada görünür. Eklenti penceresinden ve menüden açılan sayfalar tek bir Kâtip sekmesinde gösterilir; bitmemiş bir seçimi olan sayfadan ayrılmadan önce sorulur.

## Notlar

Davalara, evraklara ya da hiçbir şeye bağlı olmayan kişisel notlar yazılabilir. Notlarda uzunluk ve sayı sınırı yoktur; metin ve bağlantılar (dava, evrak) sonradan değiştirilebilir ya da kaldırılabilir. Not silinmeden önce onay istenir; kaydedilmemiş değişiklikler sorulmadan atılmaz.

<p align="center">
  <img src="docs/notlar.png" width="760" alt="Notlar sayfası: davaya, evraka bağlı ve bağımsız notlar">
</p>

- **Kişisel › Notlar** sayfasında bütün notlar listelenir; metinle aranır, türe (dava, evrak, bağımsız) ve davaya göre süzülür.
- **Açık dava** sayfasında davanın notları gösterilir: dava notları, evrak notları ve evrakı artık listede bulunamayan notlar. Portal evrakın adını ya da bilgilerini değiştirirse not silinmez; ayrı gösterilir ve başka bir evraka bağlanabilir. Evrak listesindeki her evrakın yanında not ekleme düğmesi ve not sayısı bulunur.
- Eklenti penceresinde açık davanın not sayısı, **Notları göster** ve **Not ekle**; İndirilen davalar ve Dava takibi tablolarında dava satırlarında not sayısı ve not ekleme; dava dizini sayfasında davanın notları yan bölümde gösterilir.

Notlar yalnızca bu bilgisayarda, eklentinin yerel veritabanında, her not ayrı bir kayıtta ve cihaz anahtarıyla şifreli saklanır ([Gizlilik](#gizlilik)); dava klasörüne, dizin dosyalarına ve ZIP’e yazılmaz. Evrak, portalın evrak kimliğiyle değil, evrakın bilgilerinden hesaplanan özetiyle tanınır. İndirme geçmişinin silinmesi ya da davanın takipten çıkarılması notları silmez.

## Hatırlatıcılar

Kişisel hatırlatıcılar bir başlık (zorunlu) ve isteğe bağlı açıklamayla kurulur; bir kez, yinelenen ya da tarihsiz (yapılacak iş) olabilir. Bir ya da birden çok davaya, evraka ve nota bağlanabilir ya da bağımsız olabilir; bağlantılar kaldırılabilir, her özellik sonradan değiştirilebilir. Girilen tarih ve saat bilgisayarın saat dilimine göredir.

<p align="center">
  <img src="docs/hatirlaticilar.png" width="760" alt="Hatırlatıcılar sayfası: zamanı gelenler, yaklaşanlar ve tarihsiz hatırlatıcılar">
</p>

- **Yinelenme.** **Standart** seçenekler başlangıç gününe göre adlandırılır (Her gün, Hafta içi her gün, Her hafta, İki haftada bir, Her ay, Her yıl). **Gelişmiş…** seçeneklerle her N saatte, günde, haftada, ayda ya da yılda bir; haftanın ya da ayın birden çok günü; “ayın 1. ve 3. cumartesisi”, “ayın son iş günü” gibi kurallar; gün içinde birden çok saat; bitiş tarihi ya da tekrar sayısı; hariç tutulan tarihler; hafta sonuna denk gelince önceki cuma ya da sonraki pazartesi; “yapıldıktan sonra yeniden say” seçilebilir. Kural bir cümleyle yazılır ve sonraki beş hatırlatma gösterilir. Resmî tatiller ve adli tatil hesaba katılmaz.
- **Hatırlatma anında** **Yapıldı**, **… sonra hatırlat** (varsayılan 6 saat), **Bu seferlik atla** (yinelenenlerde) ya da **Tamamen durdur** seçilir. Durdurulan hatırlatıcı silinmez; Durdurulanlar bölümünden yeniden başlatılabilir.
- **Gösterim.** Zamanı gelen hatırlatma eklenti simgesinde sayıyla, eklenti penceresinin üstünde kartla ve, seçilirse, **Yapıldı** ve erteleme düğmeli masaüstü bildirimiyle gösterilir; bildirim gösterilemezse istenirse küçük bir Kâtip penceresi açılır. Bildirimde yalnızca başlık yazar; istenirse o da gizlenir. Chrome kapalıyken ya da bilgisayar uykudayken gelen hatırlatma Chrome açılınca “geç gösterildi” diye gösterilir. İsteğe bağlı **Chrome kapalıyken de hatırlat** seçeneği Chrome’un arka planda çalışma iznini (`background`) ister.
- **Kişisel › Hatırlatıcılar** sayfasında Zamanı gelenler, Yaklaşanlar, Tarihsiz, Tamamlananlar ve Durdurulanlar bölümleri, arama ve dava süzgeci, **İşlem kaydı** ve **Ayarlar** sekmeleri bulunur. Açık dava sayfasında davanın hatırlatıcıları, evrak satırlarında ve not kartlarında hatırlatıcı ekleme düğmesi vardır.

Hatırlatıcılar ve işlem kayıtları yalnızca bu bilgisayarda, cihaz anahtarıyla şifreli saklanır. İstenirse hatırlatıcı işlemleri seçilen bir klasördeki `katip-hatirlatici-kaydi.csv` dosyasına da yazılır (şifresiz; açıklamalar ve bağlantılar yazılmaz). Klasör ayrıca seçilebilir ya da **İndirme yerinin içinde tut** ile `_katip › hatirlatici-kaydi` kullanılır.

## UYAP Vatandaş Portal’da Kâtip

**Portala Kâtip özelliklerini ekle** seçilirse (varsayılan: **Hiçbiri**) Kâtip’in düğmeleri, işaretleri ve sekmeleri portalın sayfalarına eklenir. Seçim kurulumda, sözleşmeyle birlikte ve hiçbir seçenek seçili gelmeden sorulur; sonradan **Ayarlar › Portal** bölümünden değiştirilebilir ve ekran ekran kapatılabilir. “Hiçbiri” yalnızca portalın sayfalarına eklenen öğeleri kapatır; ilerleme kartı ve soru kartları yine gösterilir.

Kâtip öğeleri portalın sayfalarına yalnızca eklenir: bu sırada portalın hiçbir öğesi gizlenmez, taşınmaz ya da değiştirilmez. Eklenen her öğe kendi yalıtılmış alanında durur ve Kâtip işaretini taşır; üzerine gelince “Kâtip eklentisi ekledi” yazar. Portalın düzeni değişmiş ve öğenin yeri bulunamamışsa öğe gösterilmez ve işlem kaydına yazılır; portal çalışmayı sürdürür. Kullanıcının başlattığı işlemler sırasında ise Kâtip portalı kullanıcının yapacağı gibi kullanır: evrak klasörlerini açar, sorgu alanlarını doldurur, taraflar tablosunu sayfa başına 100 satıra çevirir ve okuduğu liste satırlarına görünmeyen bir işaret koyar; açılan klasörler ve tablonun satır sayısı işlemden sonra öyle kalır.

- **Ana sayfa ve menü:** sol menünün altında Kâtip kutusu; ana sayfada süresi dolan takipler, yeni evrakı olan davalar ve zamanı gelen hatırlatmalarla Kâtip şeridi.
- **Dosya Sorgulama ve Danıştay Dosya Sorgulama:** her satırda seçim kutusu, durum işaretleri (**Takipte**, **İndirildi** ve tarihi, yeni evrak, not ve hatırlatıcı sayısı) ve **Kâtip** menüsü (**İndir**, **Seçerek indir…**, **Yalnızca yenileri indir**, **Takip et** / **Takibi bırak**, **Not ekle…**, **Hatırlatıcı ekle…**, **Dizini aç**, **Eşitle…**); listenin üstünde **Seçilenleri indir**, **Seçilenleri takip et** ve **Seçilenleri gizle…**.
- **Dava dosyası penceresi:** Kâtip araç şeridi (**Tümünü indir**, **Yalnızca yenileri indir**, **Seçerek indir…**, **Davayı takip et**, **Eşitle…**, **Dizini aç**) ve **Notlar**, **Hatırlatıcılar** sekmeleri; sekmelerin içi Kâtip’in kendi sayfasıdır, notlar ve hatırlatıcılar portalın sayfasına yazılmaz. Evrak sekmesinde ağacın üstünde seçim çubuğu (**Tümünü seç**, **Yenileri seç**, **Türe göre seç…**, **Seçilenleri indir**; evrak listesi birden çok sayfaysa bu düğmeler açık sayfadaki evrakları seçer ve seçim öteki sayfalara geçince korunur), her evrakın yanında seçim kutusu, **Yeni**, **İndirildi** ve not işaretleri. İşaretler yalnızca kimliği kesin olan evraklarda gösterilir.
- **Duruşma Sorgulama:** her satırda **Takvime ekle** (.ics) ve **Hatırlatıcı oluştur…**; bütün duruşmaları Kâtip ile sorgulama.
- **Dosya Gizleme ve Dosya Gizliliği Kaldırma:** Kâtip’in tek onaylı [gizleme sayfası](#dava-dosyası-gizleme-ve-gizliliğin-kaldırılması).

Safahat sekmesine, giriş ve e-Devlet, oturum sonu, ödeme, harç, dava açılış, e-Tebligat, kişisel bilgiler, başvuru ve dilekçe sayfalarına hiçbir öğe eklenmez.

## Yedekleme ve geri yükleme

Menüdeki **Yedekleme** sayfasında (eklenti penceresinin alt sırasında da) Kâtip’in kayıtları tek bir `.tsnkatip.backup` dosyasına yedeklenir: ayarlar ve görünüm, dava takibi listesi ve dava listesinin kaydı, indirilen davalar, indirme geçmişi, ad kısaltma kararları, notlar, hatırlatıcılar ve işlem kayıtları, sayfa tercihleri ve (açıksa) etkinlik kaydı. **İndirilen evraklar ve klasörler yedeğe girmez.**

- Yedek parolayla şifrelenir (en az 12 karakter; PBKDF2-SHA-256 ile 600.000 yineleme ve AES-GCM 256). Elle yedekte [Kâtip parolası](#kâtip-parolası) ya da yalnızca o yedek için ayrı bir parola kullanılır. Kâtip parolayı saklamaz; parola unutulursa yedek açılamaz.
- **Geri yükleme:** dosya ve parola girilince bölüm başına sayılarla önizleme gösterilir; bölümler tek tek seçilir. **Birleştir** (önerilen) hiçbir şey silmez, eksikleri ekler; **Değiştir** seçilen bölümleri yedektekiyle değiştirir ve silinecekler onaydan önce sayılarıyla gösterilir. Bu bilgisayarda okunamayan bir kaydın üzerine yazılmaz; yedekteki karşılığının alınamadığı bildirilir. Yedekte hiç kaydı olmayan bölüm **Değiştir** seçildiğinde işaretsiz gelir; işaretlenirse bu bilgisayarda o bölümdeki kayıtların tümü silinir. Yazmadan önce bu bilgisayardaki kayıtlar bir güvenlik yedeğine alınır; bu yedek, açılan yedeğin parolasıyla değil Kâtip parolasıyla (belirlenmemişse o sırada yazılan bir parolayla) şifrelenir; yazma yarıda kalırsa önceki hâle dönülür. Etkinlik kaydı hiçbir kipte silinmez ya da değiştirilmez; yedekteki kayıt ayrı olarak eklenir.
- Yedeğe klasör izinleri, bu bilgisayarın şifreleme anahtarı ve onaylar (sözleşme, sayfa yenileme, Chrome indirme klasörü) girmez: geri yüklemeden sonra indirme yeri yeniden seçilir. İşlem kaydı, son okunan duruşmalar ve dava listesinin satırları da girmez; bunlar istenirse kendi sayfalarından dosyaya kaydedilir.
- **Otomatik yedek** (varsayılan: kapalı): günde, haftada (varsayılan) ya da ayda bir, seçilen bir klasöre, indirme yerinin içine (`_katip › yedek`; evraklarla aynı diskte durduğu için disk bozulursa ikisi birlikte kaybolur) ya da, yedeğin güvenli bir yere taşınması gerektiği uyarısıyla, Chrome indirme klasöründeki `Kâtip Yedekleri` klasörüne alınır ve Kâtip parolasıyla şifrelenir. Son yedekten sonra veri değişmediyse yedek alınmaz (etkinlik kaydının yeni satırları tek başına değişiklik sayılmaz; kayıt bir sonraki yedeğe girer). Son 3, 5 (varsayılan), 10 ya da hepsi saklanır; yalnızca Kâtip’in kendi aldığı otomatik yedekler silinir, elle alınanlara dokunulmaz. Yedek alınamazsa Yedekleme sayfasında ve eklenti penceresinde bildirilir; neden klasör izniyse izin yenilenince kendiliğinden alınır.

## Kâtip parolası ve etkinlik kaydı

Bu bölümdeki seçenekler **Ayarlar › Gelişmiş** sekmesindedir.

<p align="center">
  <img src="docs/ayarlar-gelismis.png" width="760" alt="Ayarlar › Gelişmiş: Kâtip parolası, etkinlik kaydı, tanılama dosyası ve tüm verileri sıfırla">
</p>

### Kâtip parolası

Kâtip parolası etkinlik kaydının okunmasını ve otomatik yedeği korur; elle yedek alınırken de önerilir. Parola en az 12 karakterdir ve hiçbir yerde saklanmaz; yalnızca doğrulanması için gereken bilgi tutulur. Parola değiştirildiğinde etkinlik kaydının tamamı yeni parolayla açılır, otomatik yedeğin anahtarı da yenilenir (önceden alınmış otomatik yedekler eski parolayla açılır). Parola unutulursa **Parolamı unuttum** ile yeni parola belirlenir ve etkinlik kaydı yeni bir kesimle sürer: eski kısım silinmez, eski parola hatırlanırsa okuma sayfasında açılır ve tek onayla şimdiki parolaya geçirilebilir.

### Etkinlik kaydı

Etkinlik kaydı açıksa Kâtip’te yapılan işlemler bu bilgisayarda kaydedilir: tıklamalar ve seçimler, ayar ve izin değişiklikleri, indirmeler ve sayıları, PDF kopyaları, birleşik PDF, ZIP ve eşitlemenin sonuçları, takip denetimlerinin sonuçları, UYAP oturumunun açılıp kapanması ve sayfa yenileme, Duruşma Sorgulama’nın sonuç sayısı, dava dosyası gizleme, not ve hatırlatıcı işlemleri, gösterilen hatırlatmalar, güncelleme denetimi, yedekler, hatalar ve otomatik işler. Her satırda UTC zamanı, işlemi kimin yaptığı (kullanıcı, Kâtip, otomatik), olay, yer, sayılar ve seçimler, sonuç ve gerekirse davanın portaldaki tam başlığı bulunur. **Evrak ve taraf adları, not ve hatırlatıcı metinleri, kullanıcının yazdığı hiçbir metin, klasör ve dosya yolları kayda yazılmaz**; bir metin alanı için yalnızca “değiştirildi” yazılır.

- **Seçim:** kurulumda sözleşmeyle birlikte, hiçbir seçenek seçili gelmeden sorulur (**Açık** / **Kapalı**); sonradan Ayarlar › Gelişmiş’ten değiştirilebilir. Sözleşme kabul edilmeden hiçbir satır yazılmaz.
- **Şifreleme:** satırlar kuantum sonrası açık anahtarlı şifrelemeyle (ML-KEM-768, AES-GCM 256) yazılır. Yazma anahtarı en çok 100 satırda ya da 15 dakikada bir yenilenir ve yalnızca bellekte durur; Kâtip önceki anahtarlarla yazılmış satırları okuyamaz. Kayıt yalnızca Kâtip parolasıyla, ayrı bir okuma sayfasında açılır. ML-KEM Chrome 155’ten beri Chrome’dadır; daha eski Chrome’da kayıt tutulmaz ve nedeni sözleşme ekranında ve Ayarlar › Gelişmiş’te yazılır.
- **Zincir:** her kayıt bir öncekinin SHA-256 özetini taşır. **Zinciri denetle** parola istemeden bütün kayıtları denetler ve bozulmuş, eksilmiş ya da araya eklenmiş kaydı gösterir. Bu denetim kazara bozulmayı gösterir; eklentiye erişebilen biri kaydı baştan yeniden kurabileceği için kaydın güvenliği, doğruluğu ve saklanması kullanıcının sorumluluğundadır.
- **Okuma:** **Kaydı oku…** ile açılan sayfada kayıt tarih aralığına, türe, kimin yaptığına ve metne göre süzülür; yalnızca hatalar gösterilebilir. **Açık metin olarak kaydet (CSV)…** süzülen satırları şifresiz bir dosyaya yazar; kaydetmeden önce dosyanın şifresiz olduğu ve dava başlıkları içerdiği yazılır. Zaman bilgisayarın saat diliminde gösterilir, kayıtta UTC kalır.
- **Klasöre de yazma:** istenirse kayıt seçilen bir klasöre ya da indirme yerinin içindeki `_katip › etkinlik-kaydi` klasörüne de, aynı şifreli biçimde yazılır: aylık `katip-etkinlik-YYYY-AA.tsnlog` dosyaları, parola sarmalarını içeren anahtarlık, internete bağlanmayan bir okuyucu sayfa (`katip-etkinlik-okuyucu.html`) ve dosya biçimini anlatan metin. Okuyucu sayfa Kâtip kurulu olmasa da kaydı parolayla açar. Okuyucu sayfada önce kayıt klasörü seçilir, ardından Kâtip parolası yazılır. Klasöre başkaları da yazabiliyorsa kayıt bu sayfa yerine **Kaydı oku…** ile açılmalıdır; Kâtip okuyucu sayfanın değiştirildiğini görürse onu yeniden yazar ve Ayarlar › Gelişmiş’te bildirir. Kâtip bu klasörden hiçbir dosya silmez. Klasöre yazılamazsa (örneğin izin yenilenmediyse) eklenti penceresinde ve Ayarlar › Gelişmiş’te uyarı gösterilir; kayıtlar Kâtip’te bekler ve izin verilince eksiksiz yazılır.
- **Silme:** kayıt yalnızca eklenir; tek başına silinmez. Silmenin tek yolu [Tüm verileri sıfırla](#tüm-verileri-sıfırla) içindeki **Etkinlik kaydını da sil** kutusudur.

## Tanılama dosyası

**Ayarlar › Gelişmiş › Tanılama dosyası oluştur…** bir sorunun bildirilmesi için sürümleri, kişisel olmayan ayarları, izinleri, sayıları, portal uyumsuzluklarını ve bu oturumun hata satırlarını (dava bilgisi çıkarılmış olarak) içeren bir metin dosyası hazırlar. Dosyanın tamamı kaydedilmeden önce gösterilir; **Kaydet…** ile dosyaya yazılır ya da panoya kopyalanır. Kâtip dosyayı hiçbir zaman kendiliğinden göndermez. Sorun, GitHub’daki depoda **Security › Report a vulnerability** yoluyla gizli olarak bildirilebilir ve dosyanın içeriği bildirime eklenebilir; herkese açık Issues bölümüne eklenmemelidir ([SECURITY.md](SECURITY.md)).

## Tüm verileri sıfırla

**Ayarlar › Gelişmiş › Tüm verileri sıfırla…** Kâtip’in bu Chrome profilinde tuttuğu her şeyi siler ve Kâtip’i ilk kurulduğu hâline döndürür: ayarlar, onaylar, notlar, hatırlatıcılar, indirme geçmişi, takip listesi, dava listesi, son okunan duruşmalar, işlem kaydı, klasör erişim kayıtları, otomatik yedeğin anahtarı ve oturum belleği; verilmiş isteğe bağlı izinler (bildirim, arka planda çalışma) geri alınır. İki onay istenir (ikincisinde “sıfırla” yazılır); sürmekte olan işler önce durdurulur (dosya gizleme işi sürüyorsa sıfırlama yapılmaz; iş bittikten sonra yapılabilir), ardından kullanıcı sözleşmesi yeniden sorulur. **Etkinlik kaydını da sil** kutusu varsayılan olarak işaretlidir; işaret kaldırılırsa etkinlik kaydı ve onu okumaya yarayan Kâtip parolası korunur. **İndirilen evraklara, klasörlere, yedek dosyalarına ve klasöre yazılmış kayıt dosyalarına dokunulmaz.** Birleşik PDF’i beklerken klasöre yazılamamış özgün dosyalar da silinmez; bunlar, indirme yeri yeniden seçildikten sonra eklenti penceresinden klasöre yazılabilir. Sıfırlamadan önce son yedeğin durumu ve Yedekleme sayfasının bağlantısı gösterilir.

## Hakkında ve güncellemeler

Eklenti penceresinin altındaki **Hakkında** satırı ayrı bir sayfa açar: sürüm, kamu yararı bildirimi, lisans (Kamu Yararı Bireysel Kullanım Lisansı 1.0), kullanıcı sözleşmesi, gizlilik politikası, değişiklik günlüğü, üçüncü taraf lisansları, geliştirici, kaynak kodu, hata ve güvenlik bildirimi yolları. Belgelerin “Metni” bağlantıları yüklü sürümün paketindeki kopyayı ağa bağlanmadan açar; “GitHub’da” bağlantıları güncel hâlini yeni sekmede açar. Bağlantılar yalnızca tıklanınca açılır.

**Güncelleme denetimi.** Kâtip, yeni bir sürüm olup olmadığını GitHub’daki herkese açık sürüm listesinden öğrenir; yalnızca tam sürümler sayılır. **Güncellemeleri kendiliğinden denetle** ayarı: **Açık (haftada bir)** (varsayılan), **Açık (ayda bir)**, **Kapalı**. Kendiliğinden denetim Chrome açıldığında ya da eklenti penceresi açıldığında, seçilen süre dolmuşsa yapılır; **Güncellemeleri denetle** düğmesi (eklenti penceresinde Hakkında satırının altında ve Hakkında sayfasında) denetimi hemen yapar. Ayar ilk kurulumda sözleşme sayfasında da gösterilir ve sözleşme kabul edilmeden değiştirilebilir; sözleşme kabul edilmeden hiçbir denetim yapılmaz. İstekte dava, evrak, ayar ya da kişisel bilgi gönderilmez; GitHub, her web isteğinde olduğu gibi isteğin geldiği IP adresini ve tarayıcı bilgisini görebilir.

Yeni sürüm bulunduğunda eklenti penceresinde ve Hakkında sayfasında gösterilir (Chrome bildirim izni verildiyse bir kez masaüstü bildirimiyle de): sürüm sayfası, yeni sürümün lisansı ve kullanıcı sözleşmesi bağlantılarıyla. **Kâtip kendini güncellemez ve hiçbir şey indirmez.** Hakkında sayfasındaki kart güncellemenin adımlarını yazar, süren iş varsa uyarır ve **Önce yedek al** düğmesini gösterir; adımlar [Güncelleme](#güncelleme) bölümündedir. Yeni sürümü Chrome ayrı bir eklenti sayacaksa kartta kayıtların kendiliğinden geçmeyeceği ve yedekten geri yüklenmesi gerektiği yazar. Yeni sürümde kullanıcı sözleşmesi ya da lisans değiştiyse, yeni metinler okunup kabul edilmeden Kâtip kullanılamaz.

## Gizlilik

- Dava, evrak ve kişisel bilgi dışarıya gönderilmez. Eklenti evraklar için yalnızca `vatandas.uyap.gov.tr` sayfasında, kullanıcının açık oturumu içinde çalışır; bunun dışındaki tek bağlantı, kapatılabilen güncelleme denetimidir (GitHub’daki herkese açık sürüm listesi; [Hakkında ve güncellemeler](#hakkında-ve-güncellemeler)).
- Parola, çerez ve oturum anahtarı saklanmaz; evrak içeriği aşağıda belirtilen geçici bekletme dışında saklanmaz. Portalın evrak kimlikleri (`evrak_id`) kalıcı olarak saklanmaz; yalnızca sayfa yenilenirken ya da indirme başka bir işe yer verirken, kalan evrakların listesiyle birlikte tarayıcının oturum belleğinde en çok 15 dakika tutulur.
- Tamamlanan evraklar, kimlik bilgisi içermeyen tek yönlü SHA-256 özetleriyle yalnızca tarayıcının yerel deposunda hatırlanır. “Yeni evrak” tespiti için son tamamlanan indirmedeki evrak listesi de aynı biçimde (yalnızca özetler ve listeleme zamanı) saklanır. Özetler de **şifreli** tutulur; Kâtip sayfalarının adreslerinde yer almaz. Seçerek indirmedeki seçim saklanmaz.
- Dava kuyruğunun, iş sırasının ve son bildirimlerin kaydı yalnızca tarayıcının oturum belleğinde tutulur ve dava adı içermez; bekleyen işin sorgusunda esas numarası bulunabilir. Tarayıcı kapanınca silinir.
- İşlem kaydı (30 gün, en çok 20 MB), son okunan duruşmalar ve son alınan dava listesi bu bilgisayarda cihaz anahtarıyla **şifreli** tutulur; yedeğe girmez.
- Dava takip listesi (davaların adları ve özetleri, sorgu seçimleri, esas yılı ve sırası, sıklıkları ve saatleri, sonraki denetimin anı ve son denetimlerin sonuçları) tarayıcının yerel deposunda tümüyle **şifreli** saklanır ve Chrome kapatılınca silinmez.
- İndirilen davaların kaydı (dava adı, dava klasörü, son indirme zamanı, indirme yeri), dava takip listesi, indirme geçmişi ve uzun yollar için girilen dava klasörü adı tarayıcının yerel deposunda yalnızca **şifreli** tutulur (AES-GCM; anahtar, bu Chrome profilinde oluşturulan ve dışa aktarılamayan bir cihaz anahtarıdır, parola sorulmaz). Şifreleme, profil dosyalarında ve yedeklerde okunabilir metin bırakmaz ve başka eklentilerin ya da sitelerin okumasını engeller; **aynı Chrome profilini kullanan kişiye karşı koruma sağlamaz**. Bu nedenle eklenti yalnızca kişinin kendi kullanımındaki, başkalarıyla paylaşılmayan bir cihazda (bilgisayar, işletim sistemi kullanıcı hesabı ve tarayıcı profili kişiye özel olmak üzere) kullanılmalıdır.
- Notlar, hatırlatıcılar ve hatırlatıcıların işlem kaydı yalnızca bu bilgisayarda, cihaz anahtarıyla **şifreli** tutulur; dava klasörüne yazılmaz. İstenirse seçilen klasöre yazılan hatırlatıcı işlem kaydı (`katip-hatirlatici-kaydi.csv`) şifresizdir ve açıklama ya da bağlantı içermez.
- Etkinlik kaydı yalnızca kullanıcı açarsa tutulur ve kuantum sonrası açık anahtarlı şifrelemeyle yazılır; yalnızca Kâtip parolasıyla okunur. Kayda evrak ve taraf adları, not ve hatırlatıcı metinleri, yazılan metinler ve dosya yolları girmez ([Kâtip parolası ve etkinlik kaydı](#kâtip-parolası-ve-etkinlik-kaydı)).
- Yedek dosyaları kullanıcının parolasıyla şifrelenir; Kâtip parolası ve yedek parolaları saklanmaz. Otomatik yedekte yalnızca Kâtip parolasından türetilen, dışarı aktarılamayan anahtar tutulur.
- Tanılama dosyası kişisel bilgi çıkarılarak hazırlanır, kaydedilmeden önce tamamı gösterilir ve hiçbir zaman kendiliğinden gönderilmez. **Tüm verileri sıfırla** Kâtip’in bu Chrome profilindeki bütün kayıtlarını siler; klasöre yazılmayı bekleyen özgün dosyalar silinmez.
- Birleşik PDF seçeneklerinde özgün dosyalar kaydedilmiyorsa, indirilen dosyalar birleşik PDF yazılana kadar tarayıcının eklentiye ayrılmış özel dosya alanında bekler; ardından silinir ya da dava klasörüne yazılır.
- Dava dosyası dizini, taraf bilgileri, bütünlük raporu ve PDF’ler yalnızca dava klasörüne yazılır; eklenti bu bilgileri ayrıca saklamaz.
- Ayrıntılar: [Gizlilik politikası](GIZLILIK.md)

## Kullanıcı sözleşmesi

Kâtip’in kullanımı [kullanıcı sözleşmesine](SOZLESME.md) tabidir. Sözleşme ilk açılışta tam metin olarak gösterilir; onay bölümü metnin sonundadır ve onay kutusu ancak sözleşmenin sonuna inildiğinde etkinleşir (sayfanın altındaki şerit okunan oranı gösterir). Kutucuk işaretlenip **Kabul ediyorum** düğmesine basılmadan eklenti hiçbir işlem yapmaz. Sözleşme kabul edilmeden açılmak istenen bir Kâtip sayfası, kabulden sonra **Açılmak istenen sayfayı aç** ile açılır. Onay, sözleşme sürümü ve lisansın adıyla birlikte yalnızca tarayıcıda saklanır. Sözleşmenin yeni bir sürümü yayımlandığında yeniden onay istenir. Metin, **Hakkında** sayfasındaki **Kullanıcı sözleşmesi › Metni** bağlantısıyla her zaman yeniden okunabilir. Kurulumda sözleşmeyle birlikte portala Kâtip öğelerinin eklenip eklenmeyeceği ve etkinlik kaydının tutulup tutulmayacağı da, hiçbir seçenek seçili gelmeden sorulur.

Özetle: Kâtip yalnızca gerçek kişilerin kişisel kullanımı içindir; kişi, bizzat tarafı veya ilgilisi olduğu dava dosyaları için, veli ya da vasi ise kanunen temsil ettiği kişinin dava dosyaları için kullanabilir. Sözleşme yalnızca gerçek kişilerle kurulur; kurumlar (kamu kurum ve kuruluşları dahil) Kâtip’i kullanamaz, kurum adına, ticari ve mesleki kullanım yasaktır. Yazılım kamu yararı amacıyla ve ücretsiz sunulur; kullanım kararı ve sonuçları kullanıcıya aittir; güncelleme veya destek garantisi yoktur; eklenti yalnızca kullanıcının bilgisayarında çalışır ve dışarıya veri aktarmaz. Uygunluk, incelemeye açık kaynak kodu incelenerek değerlendirilebilir. Sözleşme ile [lisans](#lisans) arasında çelişki olursa lisans uygulanır.

## Sık sorulan sorular

**Kaç evrak indirilebilir?**
Evrak sayısı sınırı yoktur; binlerce evrak içeren dava dosyalarında çalışacak biçimde tasarlanmıştır.

**Avukat Portal’da çalışır mı?**
Hayır. Kâtip yalnızca UYAP Vatandaş Portal (`vatandas.uyap.gov.tr`) için geliştirilmiştir. Avukat Portal ve diğer UYAP portallarında çalışması garanti edilmez.

**İndirme sürerken başka sekmeye geçilebilir mi?**
Geçilebilir. Chrome, birkaç dakikadan uzun süre arka planda kalan sekmelerin zamanlayıcılarını dakikada bire kadar yavaşlatır; Kâtip’in bekleme adımları bu nedenle eklentinin arka plan servisi tarafından yönetilir ve indirme arka planda da aynı hızla sürer. UYAP sekmesi kapatılmamalıdır. Sayfa yenileme ayarı açıksa sayfa Kâtip tarafından yenilenebilir; bu sırada sekmede başka bir işlem yapılmamalıdır.

**İndirme sırasında sayfa neden yenileniyor?**
Sayfa yenileme ayarı açıksa Kâtip, uzun işlemlerde sayfayı 10 dakikada bir yenileyip dava dosyasını yeniden açar ([Sayfa yenileme ayarı](#sayfa-yenileme-ayarı)). Ayar varsayılan olarak kapalıdır; açıldıysa **Ayarlar** sayfasından kapatılabilir. Dava kuyruğu ise ayardan bağımsız olarak her davadan sonra sayfayı bir kez yenileyip sıradaki davayı açar; indirme başka bir işe [yer verirken](#aynı-anda-birden-çok-iş) de sayfa yenilenir.

**İndirme sürerken duruşma sorgulanabilir ya da dava listesi alınabilir mi?**
Evet. İş sıraya alınır; indirme iki evrak arasında ara verir, iş bitince kaldığı evraktan kendiliğinden sürer ([Aynı anda birden çok iş](#aynı-anda-birden-çok-iş)).

**İndirme yarıda kaldı, baştan mı başlamalıyım?**
Hayır. Aynı dava dosyasında **Kalanları indir** düğmesine basılması yeterlidir; tamamlanan evraklar atlanır. İndirme geçmişi silinmişse ya da başka bir bilgisayardan devam ediliyorsa [klasörle eşitleme](#önceki-indirme-klasörüyle-eşitleme) kullanılır.

**“Daha önce indirilen evrakları atla” neye göre karar verir?**
Ayarlarda bir indirme yeri seçildiyse, evrakın dosyasının o klasördeki dava klasöründe bulunup bulunmadığına göre: klasörden silinmiş evrak yeniden indirilir; klasörde bulunan evrak, indirme geçmişinde kaydı olmasa da yeniden indirilmez ve “ (1)” kopyası oluşmaz. İndirme geçmişi olmayan davada klasör indirmeden önce ayrıca denetlenir ([İndirme geçmişi olmayan dava](#i̇ndirme-geçmişi-olmayan-dava)); bu durumda ayar kapalı olsa da klasörde bulunan evraklar yeniden indirilmez. Klasör denetlenirken yalnızca dosya adları ve boyutları okunur. Chrome indirme klasörü eklenti tarafından okunamadığı için orada tek kural uygulanır: **Chrome indirme klasörüne indirilmiş olarak indirme geçmişinde kayıtlı evrak indirilmiş sayılır; Chrome dosyanın silindiğini bildirirse kayıt geçmişten düşer.** Chrome bunu indirme listesindeki kayıt için bildirir (listeye bakıldıktan birkaç saniye sonra); kayıt Chrome’un indirme listesinden de silinmişse bildirim gelmez ve evrak indirilmiş sayılmaya devam eder, böylece “ (1)” kopyası oluşmaz. Seçilen bir klasöre indirilmiş evraklar Chrome indirme klasöründe indirilmiş sayılmaz. Bilinmeyen durumlarda eklenti penceresindeki **Bu dava dosyasının indirme geçmişini sıfırla** ya da [klasörle eşitleme](#önceki-indirme-klasörüyle-eşitleme) kullanılır.

Eklenti penceresindeki **Kalanları indir** düğmesi ve “… daha önce indirilmiş” satırı da aynı ölçüye göre gösterilir: seçilen klasörde pencere açılınca klasördeki dosyalar sayılır (çok sayfalı dosyalarda **Tüm sayfaları say** ile bütün liste okunduktan sonra); indirme yapılacak yerde dava dosyasından hiçbir evrak yoksa düğme **Tümünü indir** olarak görünür.

**Araç çubuğundaki simgede “+3” gibi mavi bir işaret neden çıkıyor?**
Açık dava dosyasında son indirmeden bu yana eklenen evrak sayısını gösterir ([Son indirmeden bu yana yeni evraklar](#son-indirmeden-bu-yana-yeni-evraklar)). Eklenti penceresindeki **Yalnızca yenileri indir** ile bu evraklar indirildiğinde işaret kalkar.

**Dosyalar nereye kaydediliyor?**
İlk indirmeden önce seçilen yere: **İndirme yeri** sayfasında seçilen klasöre (önerilen; seçim hatırlanır ve dava klasörleri doğrudan o klasörün içine açılır) ya da, bu kipte kullanılamayan özellikler okunup onaylandıysa, Chrome’un indirme klasörü altında ayarlardan değiştirilebilen ana klasör adıyla (varsayılan `UYAP_Evraklar`). Seçim **Ayarlar › İndirme yeri › Değiştir** ile değiştirilebilir. Chrome eklentilerin indirmelerini yalnızca kendi indirme klasörüne yönlendirebildiğinden, başka bir klasör seçildiğinde evraklar Kâtip tarafından o klasöre yazılır. Chrome yeniden başlatıldıktan sonra izin yeniden gerekir; Chrome 122 ve sonrasında **İndirme yeri** sayfasından yenilenirken **Her ziyarette izin ver** seçilirse kalıcı olur ([Kullanım](#kullanım)).

**Eşitlemede eksik evraklar nereye indiriliyor?**
Eşitleme sayfasında seçilen klasöre. Dava klasörünü içeren üst klasör seçildiyse, bu klasörün sonraki indirmeler için de indirme yeri olarak hatırlanması seçilebilir.

**Bütünlük raporu neden Chrome indirme klasöründe oluşmuyor?**
Chrome, eklentilerin indirme klasöründeki dosyaları okumasına izin vermez; SHA-256 özeti ise dosyanın kendisi okunarak hesaplanır. Evrakları portaldan ikinci kez indirmemek için rapor, eşitleme sayfasında dava klasörü seçildiğinde üretilir. Ayarlarda bir indirme yeri seçilmişse rapor her indirmenin sonunda kendiliğinden yazılır.

**Özgün dosyalar kaydedilmeden oluşturulan PDF’ler özgün belgenin yerine geçer mi?**
Hayır. PDF bir kopyadır; e-imza yalnızca UYAP’tan gelen özgün dosyada doğrulanabilir. Özgünler gerektiğinde **Özgün dosyaları da kaydet** işaretlenip dava dosyası yeniden indirilir; klasörde yalnızca PDF’i bulunan evrakların özgünleri indirilir.

**İndirilen dosya sayısı neden UYAP’ın gösterdiğinden az?**
UYAP, eki olduğunu bildirdiği bazı evrakların ekini göstermez. Farkın hesabı indirme özetinde ve işlem kaydında yazar ([Eklerin sayısı ve “Ekleri Göster”](#eklerin-sayısı-ve-ekleri-göster)).

**“Evraklar gösterilmiyor” ne anlama geliyor?**
UYAP, kullanıcının evraklarını görüntüleme yetkisinin bulunmadığı davalarda (örneğin bazı değişik iş dosyalarında) Evrak sekmesini göstermez. Kâtip yalnızca portalın gösterdiği evrakları indirir; gizlenen sekmeye basmaz ve evrakları başka yoldan istemez.

**Eklenti simgesinde “!” işareti ne anlama geliyor?**
UYAP oturumu sona ermiş, indirme ya da dava kuyruğu duraklamış ya da eksikle bitmiş veya tarayıcı kapandığı için klasöre yazılmamış dosyalar kalmış olabilir. Eklenti penceresi hangisinin geçerli olduğunu ve yapılacak işlemi (**Giriş yaptım, devam et**, **Devam et** ya da **Klasöre yaz**) gösterir.

**Portal arayüzü değişirse ne olur?**
Beklenmeyen bir sayfa yapısıyla karşılaşıldığında işlem güvenli biçimde durdurulur ve açıklayıcı bir mesaj gösterilir. İşlem kaydına, hangi ekranda hangi öğenin bulunamadığı “UYAP sayfası beklenen yapıda değil: …” ile başlayan bir satırla yazılır; bu satırda dava ya da evrak bilgisi yer almaz, dava klasöründeki `log.txt` dosyasına da yazılmaz. Satırın hata bildirimine eklenmesi düzeltmeyi hızlandırır. Kâtip portalla ilgili tanımlarını hiçbir sunucudan yüklemediği için düzeltme yeni bir sürümle gelir; güncelleme denetimi açıksa yeni sürüm [bildirilir](#hakkında-ve-güncellemeler).

**Notlar, hatırlatıcılar ve takip listesi başka bir bilgisayara nasıl taşınır?**
**Yedekleme** sayfasında alınan yedek dosyası öteki bilgisayardaki Kâtip’te parolasıyla geri yüklenir ([Yedekleme ve geri yükleme](#yedekleme-ve-geri-yükleme)). Kayıtlar her bilgisayarın kendi anahtarıyla şifrelendiği için profil klasörünün kopyalanması yeterli değildir. İndirilen evraklar yedeğe girmez; klasörler ayrıca taşınır ve indirme yeri yeniden seçilir.

**Kâtip parolası unutulursa ne olur?**
Etkinlik kaydının o ana kadarki kısmı ve Kâtip parolasıyla alınmış yedekler o parola olmadan açılamaz; Kâtip parolayı saklamadığı için kurtarılamaz. **Parolamı unuttum** ile yeni parola belirlenir; kayıt yeni bir kesimle sürer ve eski kısım silinmez, eski parola hatırlanırsa yeniden açılabilir ([Kâtip parolası](#kâtip-parolası)).

**Avukatlar, şirketler ve kamu kurumları Kâtip’i kullanabilir mi?**
Hayır. Kâtip yalnızca gerçek kişilerin kişisel kullanımı içindir. Kurumlar (şirketler, dernekler, vakıflar, kamu kurum ve kuruluşları dahil) kullanamaz; bir kurumun çalışanı, yöneticisi, temsilcisi ya da yüklenicisi sıfatıyla kurum adına kullanım da lisans dışıdır. Avukatların, hukuk bürolarının ve danışmanların müvekkil ya da müşteri dava dosyaları için kullanımı ile işletme işleri için kullanım mesleki kullanımdır ve lisans dışıdır. Bir avukatın ya da işletme sahibinin, mesleğiyle veya işletmesiyle ilgisi olmayan kendi dava dosyaları için kullanımı kişisel kullanımdır. Veli ve vasi, kanunen temsil ettiği kişinin dava dosyaları için kullanabilir.

**Kâtip değiştirilip yayımlanabilir mi?**
Gerçek kişiler, kendi adlarına, Kâtip’i değiştirip yayımlayabilir: hak sahibine ve kaynağa atıf yapılarak, kamu yararı bildirimi korunarak, yalnızca aynı lisansla, ücretsiz olarak, bağış ya da başka bir menfaat kabul edilmeden, kaynak kodu okunabilir biçimde ve “Kâtip” adı ile simgesi kullanılmadan. Koşulların tamamı [LICENSE](LICENSE) dosyasının 4. maddesindedir.

**Kâtip ya da değiştirilmiş bir sürümü bir eklenti mağazasında yayımlanabilir mi?**
Hayır. Kodun aynen veya değiştirilerek, ücretli ya da ücretsiz olarak Chrome Web Mağazası gibi eklenti veya uygulama mağazalarında başkalarınca yayımlanması lisansta ticari kullanım sayılır ve yasaktır; Kâtip’i mağazalarda yayımlama hakkı yalnızca hak sahibine aittir. Kaynak kodunun GitHub gibi kod barındırma platformlarında ücretsiz paylaşılması bu yasağın dışındadır.

**Bir kurum için izin nasıl alınır?**
Lisansın izin vermediği kullanımlar (kurumların kullanımı, ticari ve mesleki kullanım, mağazalarda yayımlama) yalnızca hak sahibinin önceden verdiği yazılı izinle ya da hak sahibiyle yapılacak ayrı bir sözleşmeyle mümkündür. Talep, [www.mustafatosun.net](https://www.mustafatosun.net) adresindeki iletişim kanallarından iletilebilir.

## Geliştirme

Proje derleme adımı gerektirmez; Chrome Manifest V3 ve sade JavaScript ile yazılmıştır.

```
├── manifest.json
├── _locales/tr/           Eklenti adı ve açıklaması
├── icons/                 Eklenti simgeleri
├── src/
│   ├── background/        Servis çalışanı: indirme takibi, dosya adlandırma, yerel kayıtlar, hatırlatmalar, otomatik yedek;
│   │                      etkinlik kaydının tek yazarı (activity-writer.js)
│   ├── portal/            UYAP sayfasıyla ilgili her şey: portalın öğe adları, seçicileri, metinleri ve sınırları (definitions.js);
│   │                      ekranlara göre işlemler (sorgu, dava listesi, dava penceresi, evrak ağacı ve ekler, kaydetme,
│   │                      taraflar ve ayrıntılar, duruşma sorgulama, yüklenme ve hata durumu); beklenen öğelerin denetimi (compat.js)
│   ├── content/           UYAP sekmesinde indirme akışı (sıra, duraklatma, yeniden deneme, kuyruk), sayfadaki ilerleme paneli
│   │                      ve portala eklenen Kâtip öğelerinin yerleri (portal-items.js; öğelerin kendisi portal/additions.js)
│   ├── popup/             Eklenti penceresi
│   ├── sync/              Klasörle eşitleme sayfası
│   ├── select/            Açık dava sayfası: davanın özeti, evrak listesi, notları ve hatırlatıcıları, seçerek indirme
│   ├── case-tab/          Dava dosyası penceresine eklenen Notlar ve Hatırlatıcılar sekmelerinin içi
│   ├── notes/             Notlar sayfası
│   ├── reminders/         Hatırlatıcılar sayfası ve zamanı gelen hatırlatmaların küçük penceresi
│   ├── backup/            Yedekleme ve geri yükleme sayfası
│   ├── settings/          Ayarlar sayfası; Gelişmiş sekmesi (Kâtip parolası, etkinlik kaydı, tanılama, sıfırlama)
│   ├── activity/          Etkinlik kaydının okuma sayfası, çevrim dışı okuyucunun kalıbı ve kayıt biçiminin anlatımı
│   ├── jobs/              İşler sayfası: süren, bekleyen ve biten işler, son bildirimler
│   ├── queue/             Birden çok davayı seçme ve dava kuyruğu sayfası
│   ├── hearings/          Duruşmaları sorgulama, süzme ve takvim, e-tablo, CSV ya da metin olarak kaydetme sayfası
│   ├── zip/               Dava klasörünü tek ZIP olarak kaydetme sayfası
│   ├── merge/             Dava dosyasının birleşik PDF’ini oluşturma sayfası
│   ├── log/               İşlem kaydının tamamını gösteren sayfa
│   ├── index/             Dava dizini sayfası: dizin.html’i seçilen klasörden okuyup yalıtılmış çerçevede (frame.html), HTML evrakları betiksiz ve bağlantısız (document-view.js) gösterir
│   ├── cases/             İndirilen davalar sayfası
│   ├── watch/             Dava takibi ve dava listesi sayfası
│   ├── hidden/            Dosya gizliliği sayfası (dava dosyalarının portal üzerinden gizlenmesi ve gizliliğin kaldırılması)
│   ├── about/             Hakkında sayfası, güncelleme denetimi ve paketteki belgelerin görüntüleyicisi
│   ├── agreement/         Kullanıcı sözleşmesi ve onay sayfası
│   ├── folder/            İndirme yeri seçimi sayfası
│   ├── writer/            Görünmez yazma belgesi: evrakları seçilen klasöre yazar, indirme sonrası adımları
│   │                      (PDF kopyaları, birleşik PDF’ler, dava dosyası dizini, bütünlük raporu) çalıştırır;
│   │                      dönüştürücüler (UDF, TIFF ve CCITT, görüntü, HTML, metin, elektronik tablo) ve PDF birleştirme
│   ├── shared/            Ortak modüller: klasör düzeni ve adlandırma, özetleme, klasör karşılaştırma,
│   │                      içerikten dosya türü tespiti (uzantısız gelen evraklar dahil), eklentinin ürettiği dosyaların adları,
│   │                      dava dosyası dizini ve bütünlük raporunun biçimi, seçerek indirme ve yeni evrakların tespiti,
│   │                      iş sırası (work-order.js), dava başına karşılaştırma listeleri (known-docs.js), Kâtip’in yazdığı
│   │                      klasörler ve izinleri (folder-places.js), dava listesinin dosyaya yazılması (case-list-files.js),
│   │                      dava kuyruğunun kaydı ve kuralları, duruşma sorgusunun dönemi ve duruşma dosyaları (takvim, CSV, metin),
│   │                      biçimli e-tablo yazıcısı (.xlsx),
│   │                      ZIP yazıcı ve okuyucu (tarayıcının sıkıştırma desteğiyle, ek kütüphanesiz),
│   │                      arşiv çözümleyici (UYAP evrak paketi, e-Yazışma paketi), birleşik PDF’i bekleyen özgünler,
│   │                      UDF okuyucu, TrueType yazı tipi okuyucu ve alt küme üretici, karekod üretici,
│   │                      şifreli kayıtlar (cihaz anahtarı, AES-GCM) ve indirilen davaların kaydı, notlar ve hatırlatıcılar
│   │                      (yinelenme kuralları), yedek dosyasının biçimi, etkinlik kaydı (ML-KEM-768, SHA-256 zinciri),
│   │                      Kâtip parolası, tanılama dosyası
│   └── ui/                Ortak tasarım değişkenleri, iki tasarım ve iki kip (tokens.css, theme.js), sayfaların ortak çerçevesi
│                          ve menüsü (shell.js) ve paylaşılan arayüz parçaları (ayar formu, not ve hatırlatıcı kartları,
│                          gizleme onayı, güncelleme bilgisi, belgelerin Markdown çizicisi; iş şeridi ve paneli (work-ui.js,
│                          work-turn.js), bildirimler (notify.js), tablolarda süzme ve sıralama (table-tools.js), dosyaya
│                          kaydetme (save-files.js))
├── vendor/                Pakete gömülü üçüncü taraf bileşenler: pdf-lib, SheetJS, Liberation yazı tipleri (lisanslarıyla)
├── tests/                 Birim ve uçtan uca testler, sahte UYAP sayfası, HTML okuyucu, kişisel veri içermeyen sentetik örnek dosyalar
├── scripts/paketle.mjs    Kurulum paketi (ZIP) üretir
├── docs/                  README görselleri
├── LICENSE                Lisans metni
├── SOZLESME.md            Kullanıcı sözleşmesi (eklentide de gösterilir)
├── GIZLILIK.md            Gizlilik politikası
├── CHANGELOG.md           Değişiklik günlüğü
└── UCUNCU-TARAF-LISANSLAR.md  Pakete gömülü kütüphanelerin lisans bildirimi
                           (LICENSE ve dört belge pakete de girer; Hakkında sayfasında gösterilir)
```

Gereksinim: Node.js 24.7 veya üzeri (testlerdeki ML-KEM için), uçtan uca testler için Google Chrome.

```bash
# Birim testleri
node --test tests/unit.test.mjs

# Uçtan uca testler (yerel sahte UYAP sunucusu + gerçek Chrome)
node tests/e2e-chrome.test.mjs

# Kurulum paketi (varsayılan: proje klasörünün yanındaki katip-paket/)
node scripts/paketle.mjs [hedef-klasör]
```

Uçtan uca testlerde Chrome yolu `CHROME_BIN` ortam değişkeniyle değiştirilebilir; `E2E_SKIP_FALLBACK=1` uzun süren alternatif indirme senaryosunu atlar. Planlanan klasör ve dosya adları her platformda denetlenir; Linux’taki başsız Chrome dosya adı önerilerini uygulamadığından, diskteki adların denetimi yalnızca Windows’ta (veya `E2E_STRICT_NAMING=1` ile) zorunlu tutulur. `tests/merge-load.mjs`, birleşik PDF’in teknik sınırlarının ölçüldüğü yük testidir; düzenli testlerin parçası değildir.

## Katkıda bulunma

Hata bildirimleri, öneriler ve kod katkıları memnuniyetle karşılanır. Katkılar yalnızca gerçek kişilerden, [lisansla](#lisans) ve lisansın 6. maddesindeki izinle kabul edilir. Ayrıntılar [CONTRIBUTING.md](CONTRIBUTING.md) dosyasındadır. Güvenlik açıkları için [SECURITY.md](SECURITY.md) dosyasındaki yol izlenmelidir.

## Lisans

© 2026 Mustafa Tosun · [www.mustafatosun.net](https://www.mustafatosun.net)

Kâtip’in 2.0.0 ve sonraki sürümleri **Kamu Yararı Bireysel Kullanım Lisansı** (sürüm 1.0) ile yayımlanmaktadır. Bu yazılım kamu yararına geliştirilmiştir; yalnızca gerçek kişilerin kişisel kullanımına açıktır.

Özet (bağlayıcı değildir; bağlayıcı olan [LICENSE](LICENSE) dosyasındaki metindir):

- **Kullanım:** Yalnızca gerçek kişiler, kişisel amaçla, bizzat tarafı veya ilgilisi olduğu dava dosyaları için kullanabilir; veli ve vasi, kanunen temsil ettiği kişinin dava dosyaları için kullanabilir.
- **Kurumlar:** Şirketler, kooperatifler, dernekler, vakıflar, kamu kurum ve kuruluşları ve öteki kurumlar Kâtip’i kullanamaz, çoğaltamaz, değiştiremez ve dağıtamaz. Kurum adına, hesabına veya yararına kullanım (çalışan, yönetici, temsilci, yüklenici veya stajyer sıfatıyla) yasaktır.
- **Ticari ve mesleki kullanım:** Her biçimiyle yasaktır. Müvekkil veya müşteri dava dosyaları ile işletme ve serbest meslek işleri için kullanım bu kapsamdadır.
- **Mağazalar:** Kodun aynen veya değiştirilerek, ücretli ya da ücretsiz olarak eklenti veya uygulama mağazalarında başkalarınca yayımlanması yasaktır; bu hak yalnızca hak sahibine aittir.
- **Değiştirme ve paylaşma:** Gerçek kişiler Kâtip’i kopyalayabilir, değiştirebilir ve kendi adlarına paylaşabilir. Türetilen çalışmalar atıf yapılarak ve kamu yararı bildirimi korunarak, yalnızca aynı lisansla, ücretsiz, bağış ya da başka bir menfaat kabul edilmeden, kaynak kodu okunabilir biçimde ve “Kâtip” adı ile simgesi kullanılmadan yayımlanır.
- **Yazılı izin:** Lisansın izin vermediği her kullanım yalnızca hak sahibinin önceden verdiği yazılı izinle mümkündür.
- **Sona erdirme:** Hak sahibi lisansı, duyuruyla, ileriye dönük olarak sona erdirebilir; lisansa aykırı davranan kişinin hakları kendiliğinden sona erer.

Kurumların kullanımı ile ticari ve mesleki kullanım yasak olduğu için Kâtip, Open Source Initiative tanımı kapsamında “açık kaynak” sayılmaz; kaynak kodu incelemeye açık, yalnızca gerçek kişilerin kişisel kullanımına izin verilen bir yazılımdır.

Önceki sürümler: Kâtip’in 1.0.0 ve 1.1.0 sürümleri Creative Commons Atıf-GayriTicari-AynıLisanslaPaylaş 4.0 Uluslararası (CC BY-NC-SA 4.0) lisansıyla yayımlanmıştır; bu sürümler bakımından o lisansla tanınmış haklar değişmez.

Tam metin: [LICENSE](LICENSE)

Pakete gömülü üçüncü taraf kütüphaneler kendi lisanslarına tabidir; liste ve lisanslar [UCUNCU-TARAF-LISANSLAR.md](UCUNCU-TARAF-LISANSLAR.md) belgesindedir.
