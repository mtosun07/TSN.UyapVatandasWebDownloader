# Katkıda bulunma

Kâtip’e yapılacak her katkı değerlidir: bir hata bildirimi, bir öneri, bir belge düzeltmesi ya da kod değişikliği.

## Hata bildirimi

Hata bildirimleri GitHub’daki **Issues** bölümünden, “Hata bildirimi” şablonuyla açılır. Bildirimde şu bilgiler bulunmalıdır:

- Kâtip sürümü (eklenti penceresinin üst kısmında yazar) ve Chrome sürümü
- Yapılan adımlar, beklenen sonuç ve görülen sonuç
- Eklenti penceresindeki **İşlem kaydı** bölümünden ilgili satırlar

**Ayarlar › Gelişmiş**’te hazırlanan tanılama dosyası herkese açık Issues bölümüne eklenmez; gerekiyorsa [SECURITY.md](SECURITY.md) dosyasındaki gizli bildirim yoluyla iletilir.

> **Kişisel bilgi paylaşılmamalıdır.** Ekran görüntülerinde ad, T.C. kimlik numarası, dosya numarası, taraf bilgileri veya evrak içerikleri bulunmamalı, bunlar karartılmalıdır. Hiçbir koşulda oturum çerezi, parola veya HAR dosyası paylaşılmamalıdır.

## Öneriler

Yeni özellik önerileri “Öneri” şablonuyla açılır. Önerinin hangi sorunu çözdüğünün açıklanması, değerlendirmeyi kolaylaştırır.

## Kod katkısı

1. Depo çatallanır (fork) ve `main` dalından yeni bir dal açılır: `duzeltme/oturum-uyarisi`, `ozellik/...` gibi.
2. Değişiklik yapılır ve testler çalıştırılır (Node.js 24.7 veya üzeri gerekir; birim testleri Web Crypto’daki ML-KEM’i kullanır):
   ```bash
   node --test tests/unit.test.mjs
   node tests/e2e-chrome.test.mjs
   ```
3. Davranış değişikliği varsa ilgili test eklenir veya güncellenir. UYAP arayüzüne bağlı değişikliklerde `tests/mock-uyap-portal.html` sahte sayfası da güncellenmelidir. Gerçek evraklar kişisel veri içerebileceğinden depoya konmaz; dosya türüne bağlı testlerde `tests/synthetic-files.mjs` ile üretilen sentetik dosyalar kullanılır.
4. Değişiklik `CHANGELOG.md` dosyasının “Yayımlanmamış” bölümüne kısaca yazılır; bölüm yoksa dosyanın başına, son sürümün üstüne açılır.
5. Çekme isteği (pull request) açılır ve şablondaki kontrol listesi doldurulur.

### İlkeler

- **Gizlilik önce gelir.** Hiçbir veri dışarıya gönderilmez; yeni bir ağ bağlantısı, analitik aracı veya uzak kod eklenmez. Portal dışındaki tek bağlantı, sözleşme onayından sonra yapılan ve kapatılabilen güncelleme denetimidir (`src/shared/update-check.js`; GitHub’daki herkese açık sürüm listesi, çerezsiz, kullanıcı verisi olmadan). Çerez saklanmaz; `evrak_id` kalıcı olarak saklanmaz, yalnızca sayfa yenilemesi sırasında tarayıcının oturum belleğinde en çok 15 dakika tutulur. Kalıcı olarak saklanması gereken kişisel bilgiler (dava adı, esas numarası, sorgu seçimleri, klasör adları) yalnızca `src/shared/secure-store.js` ile şifrelenerek ve yalnızca arka plan servisi tarafından yazılır. Dava ve evrak özetleri de şifrelenir (arka plan servisinde `readKept`/`writeKept`): dava adının parçaları tahmin edilebildiği için özet, davayı ele verir. Sayfa adreslerine özet ya da dosya adı yazılmaz (`shell.caseRef`). Sayılar ve ayarlar şifrelenmez. Notlar, hatırlatıcılar ve işlem kayıtları gibi kişisel içerik de aynı yolla, kayıt başına şifrelenir. Yeni bir kayıt türü eklenirse [GIZLILIK.md](GIZLILIK.md) güncellenir.
- **Eklentinin sayfaları dava klasörüne yalnızca okumak için erişir** (dava dizini ve indirilen davalar sayfaları). Dizin ya da evrak HTML’i, eklenti işlevlerine ve internete erişemeyen yalıtılmış çerçevede (`src/index/frame.html`, manifestteki `sandbox`; evrak HTML’i için `src/index/document-view.js`) gösterilir; açılacak yol dava klasörünün içinde mi diye denetlenir (`downloadedCases.safeRelativeSegments`).
- **Etkinlik kaydına yalnızca kodlar ve sayılar yazılır.** Kaydın tek yazarı arka plan servisidir (`src/background/activity-writer.js`); sayfalar bir satırı `ACTIVITY_EVENT` iletisiyle (Kâtip sayfalarında `shell.activityLine`) bildirir. Satırda olay kodu (`o`: küçük harf, rakam ve tire), sabit kısa açıklama, sayılar, seçimler ve gerekirse davanın portaldaki tam başlığı bulunur; evrak ve taraf adları, not ve hatırlatıcı metinleri, kullanıcının yazdığı metinler, dosya ve klasör yolları hiçbir zaman yazılmaz. Satırın biçimi ve şifrelemesi `src/shared/activity-log.js` dosyasındadır; kaydı okuyabilen kod yalnızca okuma sayfasında ve çevrim dışı okuyucuda bulunur.
- **Portala yalnızca ekleme yapılır.** Portalın sayfalarına eklenen Kâtip öğeleri (`src/portal/additions.js`, yerleri `src/content/portal-items.js`) kendi yalıtılmış alanında (gölge DOM) durur ve Kâtip işaretini taşır; portalın hiçbir öğesi gizlenmez, taşınmaz ya da değiştirilmez. Safahat sekmesinde hiçbir işlem kendiliğinden yapılmaz; giriş, ödeme, harç, e-Tebligat, kişisel bilgiler, başvuru ve dilekçe sayfalarına öğe eklenmez.
- **En az izin.** Yeni bir Chrome izni yalnızca kaçınılmazsa ve gerekçesiyle birlikte eklenir.
- **Derleme adımı yok.** Proje sade JavaScript ile yazılır; paket yöneticisi bağımlılığı eklenmez.
- **Üçüncü taraf kütüphaneler pakete gömülür.** Gerekli bir kütüphane, dağıtılan dosyası ve lisans metniyle birlikte değiştirilmeden `vendor/<kütüphane-adı>/` klasörüne konur ve [UCUNCU-TARAF-LISANSLAR.md](UCUNCU-TARAF-LISANSLAR.md) belgesinde listelenir; paketleme betiği bu bildirimi denetler. İnternetten kod yüklenmez.
- **Özgün evraklara dokunulmaz.** İndirme sonrası adımlar (kopya, birleştirme, dizin, rapor) yalnızca `src/shared/generated-files.js` dosyasında tanımlı adlarla yeni dosya yazar; indirilen evrakları değiştirmez ve silmez.
- **Arayüz metinleri Türkçedir** ve kullanıcının anlayacağı sade bir dille yazılır. Düğmeler yaptıkları işi söyler (“Tümünü indir”, “Eşitle”).
- **Tasarım değişkenleri** `src/ui/tokens.css` dosyasındadır; renk ve ölçüler doğrudan bileşenlere yazılmaz. Her sayfa iki tasarımda (Sade, Defter) ve iki kipte (açık, koyu) denetlenir; tarayıcının biçimsiz bıraktığı form öğesi ve yatay taşma bırakılmaz.

### Portal katmanı

UYAP sayfasının yapısına bağlı her şey `src/portal/` klasöründedir; diğer kodlar portalın öğelerine erişmez, yalnızca bu klasördeki modüllerin işlemlerini çağırır ve düz veri alır.

- **Yalnızca adı, kimliği ya da metni değişen öğeler** `src/portal/definitions.js` dosyasında düzeltilir. Bu dosyada yalnızca veri bulunur; seçiciler, sütun adları ve portal metinleri başka hiçbir dosyaya yazılmaz.
- **Portal bir işi başka türlü yapmaya başlarsa** ilgili ekranın modülü değişir: `query.js` (menü ve sorgu), `case-list.js` (dava listesi), `navigation.js` (davaya ulaşma), `case-window.js` (dava penceresi), `document-tree.js` (evrak ağacı ve ekler), `save-document.js` (kaydetme), `case-tabs.js` (taraflar ve ayrıntılar), `hiding.js` (dosya gizleme ve gizli dosyalar listesi), `loading.js` ve `page-state.js` (yüklenme, iletiler), `error-page.js` (hata sayfası).
- **Her ekranda bulunması beklenen öğeler** aynı dosyadaki `SCREENS` bölümünde tanımlıdır; bulunamayan öğe işlem kaydına yazılır (`compat.js`). Bu satırlara sayfadan okunan hiçbir bilgi konmaz.
- Evrak ve klasör adları portal metinlerinden türediği için `naming.js` ve `signature.js` çıktıları değişmemelidir; değişirse indirme geçmişi ve eşitleme eski klasörlerle uyuşmaz.

Bu sınırlar birim testleriyle denetlenir. Yeni bir ekran eklendiğinde tanımı, modülü ve uydurma verili küçük bir HTML parçasıyla testi birlikte eklenir (`tests/mini-dom.mjs`).

### Portal yükü ilkesi

Kâtip’in portala gönderdiği istekler, bir kişinin portalı elle kullanırken göndereceği istekler düzeyinde tutulur. Aşağıdaki sınırlar bu amaçla seçilmiştir; gevşetilmez (eşzamanlılık artırılmaz, beklemeler ve aralıklar kısaltılmaz). Kullanıcı sözleşmesinin 6.3 maddesi bu sınırlara dayanır.

- **Eşzamanlılık ve bekleme** (`src/shared/constants.js`, `sanitizeSettings`): aynı anda en çok 3 evrak; iki evrak arasında en az 200 ms (varsayılan: aynı anda 1, 600 ms).
- **Kendiliğinden istek yok:** arka planda, zamanlayıcıyla ya da tarayıcı açılınca portala istek gönderilmez. Eklentideki zamanlayıcılar yalnızca eklentinin kendi durumunu okur; tek istisna iş sırasıdır: kullanıcının istediği ve sırada bekleyen iş, sırası gelince zamanlayıcıyla da başlayabilir.
- **Dava takibi** (`src/shared/case-watch.js`): denetim yalnızca kullanıcı başlatınca yapılır (UYAP oturumunun başındaki ya da takip saatinde açık UYAP sekmesindeki soru ya da düğme); takip sıklığı en kısa günde birdir (`MIN_EVERY_DAYS`), dava listesininki varsayılan olarak ayda bir. Takip saati kullanıcının bilgisayarının saat dilimiyle okunur, sonraki denetimin anı kayda mutlak zaman (UTC) olarak yazılır (`due`); takibin zamanlayıcısı yalnızca bu anda hatırlatmak ve sormak içindir, denetim başlatmaz. Takip edilen dava sayısında sınır yoktur; takip edilen davaların evrak listesi kaydı 60 dava sınırına (`MAX_STORED_CASES`) sayılmaz ve yerel deponun 10 MB sınırı `unlimitedStorage` izniyle kaldırılmıştır. 20 davayı aşınca (`MANY_CASES`) portal yükü ve sorumluluk uyarısı gösterilir ve bu sayının üzerine dava alınırken onay istenir. Denetimde takip süresi dolan davalar açılır; süresi dolan dava yokken kullanıcı denetimi düğmeyle başlatırsa bütün davalar bir kez açılır.
- **Duruşma sorgusu** (`src/shared/hearings.js`): sorgular arasında en az 1,5 sn (`QUERY_PAUSE_MS`); bir sorgu en çok 30 günü kapsar (portalın sınırı).
- **Sayfa yenileme:** yalnızca kullanıcı ayarı onayla açtıysa ve bir işlem sürerken, en sık 10 dakikada bir (`SESSION_REFRESH.INTERVAL_MS`). Dava kuyruğu ve takip denetimi davaya ulaşmak için davalar arasında sayfayı bir kez yeniler; süren indirme, kullanıcının istediği kısa bir işe yer verirken de sayfa yenilenir.
- **Tek iş:** bütün UYAP sekmeleri için aynı anda tek iş yürür, ötekiler sırada bekler (`src/shared/work-order.js`).
- **Yeniden deneme:** evrak başına otomatik yeniden deneme sayısı ayarlanır (0–3, varsayılan 1; `maxAutoRetries`); belge deposu hatasında bundan ayrı olarak 30 sn, 1 dk ve 2 dk beklenerek en çok 3 kez yeniden denenir (`STORAGE_RETRY`). Oturum sona erdiğinde istek gönderilmeye devam edilmez, işlem duraklar.

Bu ilkeye uymayan bir davranış görülürse hata olarak bildirilmesi rica edilir.

### Kod biçimi

- 2 boşluk girinti, tek tırnak, satır sonunda noktalı virgül.
- Fonksiyon ve değişken adları İngilizce; kullanıcıya görünen metinler Türkçe.
- Açıklama satırları “ne”yi değil “neden”i anlatır.

## Lisans

Kâtip’in 2.0.0 ve sonraki sürümleri [Kamu Yararı Bireysel Kullanım Lisansı](LICENSE) (sürüm 1.0) ile yayımlanır. Katkılar bu lisansla ve lisansın 6. maddesindeki izinle kabul edilir:

- Katkı yalnızca gerçek kişiler tarafından, kendi adlarına gönderilebilir; bir kurum adına ya da bir kurumun çalışanı sıfatıyla gönderilen katkı kabul edilmez.
- Katkı gönderen kişi, katkısının bu lisansla ve hak sahibinin belirleyeceği başka lisanslarla kullanılmasına, çoğaltılmasına, işlenmesine, yayılmasına, umuma iletilmesine, alt lisansa konu edilmesine ve Kâtip üzerindeki mali haklarla birlikte devredilmesine izin vermiş olur.
- Hak sahibi, bir katkıyı kabul etmeden önce bu iznin ayrıca yazılı olarak verilmesini isteyebilir.
