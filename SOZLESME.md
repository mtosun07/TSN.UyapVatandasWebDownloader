# Kâtip – Son Kullanıcı Sözleşmesi

**Yazılım:** Kâtip – UYAP Vatandaş Toplu Evrak İndirici (Chrome eklentisi; proje ve depo adı TSN.UyapVatandasWebDownloader)
**Sözleşme sürümü:** 2.2
**Yürürlük tarihi:** 25 Aralık 2026

> **Önemli bilgilendirme.** Kâtip; kamu yararı amacıyla, ücretsiz ve gönüllü olarak geliştirilmiş, kaynak kodu incelemeye açık bir yazılımdır. Bu yazılım kamu yararına geliştirilmiştir; yalnızca gerçek kişilerin kişisel kullanımına açıktır. Kurumlar (kamu kurum ve kuruluşları dahil) Yazılımı kullanamaz; kurum adına, ticari ve mesleki kullanım yasaktır. T.C. Adalet Bakanlığı, UYAP veya herhangi bir kamu kurumuyla bağlantılı değildir. Yazılım yalnızca kullanıcının bilgisayarında çalışır ve dışarıya dava veya kişisel bilgi aktarmaz; Portal dışındaki tek bağlantısı, kullanıcı kapatmadıkça, yeni sürüm olup olmadığını öğrenmek için GitHub’daki herkese açık sürüm listesinin okunmasıdır. Yazılım “olduğu gibi” sunulur; güncelleme, destek veya belirli bir sonuca ulaşılacağı garantisi verilmez. Yazılımın kullanılıp kullanılmayacağına ilişkin karar ve bu kararın bütün sonuçları kullanıcıya aittir. Yazılım, bu sözleşmenin tamamı okunup kabul edilmeden kullanılamaz.

---

## Madde 1 – Taraflar

1.1. Bu sözleşme; Kâtip yazılımını geliştiren ve yayımlayan **Mustafa Tosun** ([www.mustafatosun.net](https://www.mustafatosun.net)) (bundan sonra “Geliştirici”) ile yazılımı bilgisayarına kuran veya kullanan gerçek kişi (bundan sonra “Kullanıcı”) arasında kurulmuştur.

1.2. Bu sözleşme yalnızca gerçek kişilerle kurulur ve bir Kurum adına kabul edilemez. Kurumlar, kamu kurum ve kuruluşları dahil, Yazılımı kullanamaz; Yazılım bir Kurum adına, hesabına veya yararına kullanılamaz (Madde 5).

## Madde 2 – Tanımlar

Bu sözleşmede geçen;

- **Yazılım:** Kâtip – UYAP Vatandaş Toplu Evrak İndirici adlı Chrome eklentisini, kaynak kodunu, belgelerini, simgelerini ve görsellerini,
- **Portal:** T.C. Adalet Bakanlığı tarafından `https://vatandas.uyap.gov.tr` adresinde sunulan UYAP Vatandaş Portal Bilgi Sistemini,
- **Diğer UYAP portalları:** Avukat Portal, Kurum Portal, Bilirkişi Portal, Arabulucu Portal ve Portal dışındaki diğer bütün UYAP hizmetlerini,
- **Evrak:** Portalda kullanıcının kendi oturumuyla erişebildiği dava dosyası evraklarını ve eklerini,
- **Kişisel veri:** 6698 sayılı Kişisel Verilerin Korunması Kanunu’nda tanımlanan kişisel veriyi,
- **Lisans:** Yazılımın 2.0.0 ve sonraki sürümlerine uygulanan Kamu Yararı Bireysel Kullanım Lisansını (sürüm 1.0); bağlayıcı metni proje içindeki `LICENSE` dosyasındadır,
- **Kişisel kullanım:** Bir gerçek kişinin, kendi kimliğiyle açtığı oturumda, bizzat tarafı veya ilgilisi olduğu dava dosyaları için, hiçbir ticari, mesleki veya kurumsal faaliyetin parçası olmaksızın kendi adına yaptığı kullanımı; veli veya vasinin, kanunen temsil ettiği kişinin dava dosyaları için yaptığı kullanım da kişisel kullanımdır,
- **Kurum:** Gerçek kişi dışındaki her kişi ve topluluğu; şirketler, kooperatifler, dernekler, vakıflar ve diğer özel hukuk tüzel kişileri, kamu tüzel kişileri, kamu kurum ve kuruluşları, kamu kurumu niteliğindeki meslek kuruluşları ile tüzel kişiliği bulunmayan ortaklık ve topluluklar dahil,

ifade eder.

## Madde 3 – Sözleşmenin konusu ve kapsamı

3.1. Bu sözleşmenin konusu, Yazılımın kullanım koşullarının ve tarafların hak ve yükümlülüklerinin belirlenmesidir.

3.2. Yazılım, Portalda açık bulunan bir dava dosyasındaki Evrakların, Portalın kendi “Kaydet” işlemi kullanılarak kullanıcının bilgisayarına toplu olarak kaydedilmesi amacıyla geliştirilmiştir. Yazılım ayrıca, Kullanıcının isteğiyle, kaydedilen Evraklardan kopyalar (PDF kopyaları, birleşik PDF, dizin, ZIP) üretir; birden çok dava dosyasını sırayla indirir; takip edilen dava dosyalarında yeni Evrak olup olmadığını denetler; duruşmaları listeleyip takvim dosyası olarak kaydeder; dava dosyalarının Portal üzerinden gizlenmesi ve gizliliğinin kaldırılması işlemlerinin adımlarını yürütür (Madde 6.8 ve 6.10), Kullanıcının dava dosyalarına, Evraklara ya da bunlardan bağımsız olarak yazdığı kişisel notları saklar ve Kullanıcının oluşturduğu kişisel hatırlatıcıları saklayıp zamanı geldiğinde hatırlatır; bu kayıtları Kullanıcının parolasıyla şifrelenmiş bir yedek dosyasına alır ve yedekten geri yükler (Madde 6.9); Kullanıcı açarsa Yazılımda yapılan işlemlerin şifreli bir etkinlik kaydını tutar, Kullanıcının isteğiyle bir tanılama dosyası hazırlar ve Yazılımın bütün kayıtlarını sıfırlar (Madde 6.11). Kullanıcı seçerse Yazılım, Portalın sayfalarına kendi düğmelerini, işaretlerini ve sekmelerini ekler; bu seçim yapılmasa da, yürüttüğü işlemin ilerlemesini (Kullanıcı ayarlardan kapatmadıkça) ve Kullanıcıya sorduğu soruları Portal sayfasına eklediği kendi kartlarında gösterir. Yazılım bu eklemelerle Portalın hiçbir öğesini gizlemez, taşımaz ya da değiştirmez ve eklediği öğeler aracılığıyla yalnızca yukarıda sayılan işlemleri başlatır. Kullanıcının başlattığı bir işlem sırasında ise Portal sayfasını o işlemin gerektirdiği ölçüde kullanır: sorgu alanlarını doldurur, listeleri, klasörleri ve sekmeleri açar, tablolarda gösterilen satır sayısını artırır; bunlar işlemden sonra sayfada öyle kalabilir.

3.3. **Yazılım yalnızca UYAP Vatandaş Portal (`vatandas.uyap.gov.tr`) için tasarlanmıştır.** Avukat Portal ve Diğer UYAP portallarında çalışması garanti edilmez; bu portallarda kullanılması amaçlanmamıştır ve desteklenmez. Yazılım, Portal dışındaki sayfalarda işlem yapmaz.

3.4. Yazılım; Portala erişim sağlamaz, Portalda kimlik doğrulaması yapmaz, kullanıcının erişim yetkisini genişletmez. Yazılım yalnızca, kullanıcının kendi oturumuyla hâlihazırda görüntüleyebildiği ve kaydedebildiği Evraklar üzerinde, kullanıcının elle yapabileceği işlemleri kullanıcı adına sırayla gerçekleştirir.

## Madde 4 – Sözleşmenin kurulması ve kabul

4.1. Bu sözleşmenin tam metni, 6098 sayılı Türk Borçlar Kanunu’nun genel işlem koşullarına ilişkin hükümleri gözetilerek, Yazılımın ilk kullanımından önce Kullanıcıya gösterilir. Metin ayrıca Yazılımın Hakkında sayfasından ve projenin GitHub sayfasındaki `SOZLESME.md` dosyasından her zaman okunabilir.

4.2. Sözleşme; Kullanıcının metni okuduğunu ve kabul ettiğini belirten kutucuğu işaretlemesi ve “Kabul ediyorum” düğmesine basmasıyla kurulur. Kabul alınmadan Yazılım hiçbir işlem yapmaz.

4.3. Kabul bilgisi (kabul edilen sözleşme sürümü, Lisansın adı ve kabul tarihi) yalnızca Kullanıcının tarayıcısında yerel olarak saklanır; Geliştiriciye veya üçüncü kişilere iletilmez.

4.4. Sözleşmeyi kabul etmeyen Kullanıcının Yazılımı kullanmaması ve bilgisayarından kaldırması gerekir.

## Madde 5 – Lisans

5.1. Yazılım, Lisans koşullarıyla kullanıma sunulmuştur. Lisansın bağlayıcı metni proje içindeki `LICENSE` dosyasında yer alır; Lisansta “Hak Sahibi” olarak anılan kişi, bu sözleşmede Geliştiricidir. Bu madde Lisansın bazı koşullarını özetler; özet Lisansın yerine geçmez.

5.2. Yazılım yalnızca gerçek kişiler tarafından ve yalnızca Kişisel kullanım amacıyla kullanılabilir.

5.3. Kurumlar Yazılımı kullanamaz, çoğaltamaz, değiştiremez ve dağıtamaz; kamu kurum ve kuruluşları bu yasağın kapsamındadır. Yazılım bir Kurum adına, hesabına veya yararına kullanılamaz; çalışan, yönetici, temsilci, yüklenici veya stajyer sıfatıyla yapılan kullanım da bu kapsamdadır.

5.4. Yazılım ticari amaçla ve mesleki amaçla kullanılamaz. Avukatların, hukuk bürosu çalışanlarının, danışmanların ve benzeri kişilerin müvekkil, müşteri veya başka kişilere ait dava dosyaları için kullanımı ile şahıs işletmesi sahiplerinin ve serbest meslek erbabının işletmelerine veya mesleki faaliyetlerine ilişkin dava dosyaları için kullanımı bu yasağın kapsamındadır. Bu kişilerin, meslekleriyle veya işletmeleriyle ilgisi bulunmayan kendi dava dosyaları için yaptığı kullanım Kişisel kullanımdır.

5.5. Yazılımın kodu, aynen veya değiştirilerek, ücretli ya da ücretsiz olarak, eklenti veya uygulama mağazalarında (Chrome Web Mağazası ve benzerleri) başkalarınca yayımlanamaz; bu yayımlama ticari kullanım sayılır. Yazılımı mağazalarda yayımlama hakkı yalnızca Geliştiriciye aittir. Kaynak kodunun herkese açık kod barındırma platformlarında ücretsiz paylaşılması bu yasağın dışındadır.

5.6. Yazılımdan türetilen çalışmalar yalnızca gerçek kişilerce ve kendi adlarına yayımlanabilir. Türetilen çalışmalarda Geliştiriciye ve Yazılımın kaynağına atıf yapılır ve Lisansın kamu yararı bildirimi korunur; çalışma yalnızca aynı Lisansla, ücretsiz olarak ve kaynak kodu okunabilir biçimde dağıtılır; dağıtan kişi bağış, reklam, sponsorluk veya başka bir menfaat talep ve kabul edemez; “Kâtip” adı ve Yazılımın simgesi kullanılamaz (Madde 12.2). Ayrıntılı koşullar Lisansın 4. maddesindedir.

5.7. Lisansın izin vermediği her kullanım, bu arada Kurumların kullanımı, ticari ve mesleki kullanım ile mağazalarda yayımlama, yalnızca Geliştiricinin önceden verdiği yazılı izinle mümkündür.

5.8. Bu sözleşme ile Lisans arasında çelişki bulunması hâlinde Lisans hükümleri uygulanır.

## Madde 6 – Kullanım koşulları ve Kullanıcının yükümlülükleri

6.1. Kullanıcı, Yazılımı yalnızca Kişisel kullanım amacıyla ve yalnızca bizzat tarafı veya ilgilisi olduğu ya da veli veya vasi olarak kanuni temsilcisi sıfatıyla eriştiği dava dosyaları için kullanacağını kabul eder.

6.2. Kullanıcı; Portalın kullanım koşullarına, T.C. Adalet Bakanlığı tarafından yapılan duyurulara ve yürürlükteki mevzuata uygun hareket etmekle yükümlüdür.

6.3. Kullanıcı; Yazılımı Portalın işleyişini bozacak, aşırı yük oluşturacak, güvenlik önlemlerini aşacak veya başkalarının verilerine erişecek biçimde kullanamaz. Yazılımın ayarlarındaki eşzamanlı indirme sayısı ve bekleme süresi bu amaçla sınırlandırılmıştır; bu sınırların kaynak kod değiştirilerek aşılması Kullanıcının sorumluluğundadır.

6.4. İndirilen Evraklar özel hayatın gizliliği, kişisel veriler ve yargılamanın gizliliği bakımından korunması gereken bilgiler içerebilir. Evrakların saklanması, korunması, paylaşılması ve silinmesi tamamen Kullanıcının sorumluluğundadır.

6.5. Kullanıcı, indirilen dosyaların eksiksiz ve doğru olduğunu Portal üzerinden ayrıca kontrol etmekle yükümlüdür. Hukuki süreçlerde ve sürelerin hesaplanmasında Portaldaki asıl kayıtlar esas alınmalıdır.

6.6. Yazılım bir işlem yürütürken Kullanıcının Portaldaki oturumu açıktır. Kullanıcı, kendi güvenliği için, işlem sürerken ve Portaldan güvenli çıkış (“Güvenli Çıkış”) yapana kadar Yazılımın çalıştığı bilgisayarın veya cihazın (tarayıcı, işletim sistemi kullanıcı hesabı ve uzaktan erişimle kullanılan sistemler dahil) başından ayrılmamalı; oturumunun ve cihazının başkalarınca kullanılmasını önlemelidir. Yazılım yalnızca Kullanıcının kendi kullanımındaki, başkalarıyla paylaşılmayan bir cihazda, kullanıcı hesabında ve tarayıcı profilinde kullanılmalıdır (Madde 6.9).

6.7. Yazılımın “Sayfa yenileme” ayarı varsayılan olarak kapalıdır. Ayar açıldığında uzun işlemlerde Portal sayfası belirli aralıklarla yenilenir; bu, süren işlemin yarıda kesilmemesi amacıyla Portalın oturum zaman aşımını işlem süresince ertelemeye çalışır; oturumun sona ermesini kesin olarak önlemez ve Kullanıcının Madde 6.6’daki yükümlülüğünü kaldırmaz. Ayar yalnızca Kullanıcının bu anlamı açıklayan bilgilendirmeyi okuyup açıkça onaylamasıyla açılır. Ayarın açılması ve kullanılmasının Portalın kullanım koşulları ve mevzuat bakımından değerlendirilmesi ve doğabilecek sonuçları Kullanıcıya aittir. Ayar yalnızca oturum süresi için yapılan yenilemeyi belirler: Yazılım, dava dosyalarına Portalın sayfaları arasında geçerek ulaşır ve süren bir indirmeye, Kullanıcının istediği başka bir işe yer vermek üzere ara verebilir; bu geçişlerde ve ara vermelerde sayfa, ayar kapalıyken de yeniden yüklenir. Ayar kapalıyken oturum sona erdiğinde Yazılım işlemi duraklatır; yeniden giriş Kullanıcı tarafından yapılır, Yazılım giriş işlemini hiçbir koşulda gerçekleştirmez.

6.8. Dava takibinde takip edilebilecek dava sayısı sınırlandırılmamıştır. Her denetimde takip süresi dolan her dava Portalda tek tek açılır; çok sayıda dava takibi ve sık denetim, denetimi uzatır ve Portala insan kullanımının üzerinde yük bindirebilir. Takip edilen dava sayısının ve takip sıklığının seçimi ile bunun sonuçları (Madde 7.3’teki sonuçlar dahil) Kullanıcıya aittir.

6.9. Yazılım, Kullanıcının bilgisayarında kalıcı kayıtlar tutar: indirilen ve eşitlenen dava dosyalarının adları, dava klasörlerinin adları, son indirme zamanları ve indirme yerleri; takip edilen davaların adları (esas numarası, mahkeme, dosya türü) ve sorgu seçimleri; uzun dosya yolları için girilen dava klasörü adları; Kullanıcının yazdığı notlar; Kullanıcının oluşturduğu hatırlatıcılar ve bunların işlem kaydı; Yazılımda yapılan işlemlerin, dava adlarını, evrak adlarını ve klasör yollarını içerebilen işlem kaydı (en çok 30 gün); Portaldan son okunan duruşmalar ve son alınan dava listesi. Bu kayıtlar tarayıcı profiline bağlı, dışa aktarılamayan bir anahtarla şifrelenerek saklanır ve hiçbir yere gönderilmez. Kullanıcının isteğiyle seçtiği klasöre yazılan ayrı hatırlatıcı kayıt dosyası şifresizdir; masaüstü bildiriminde gösterilen metni işletim sistemi kendi bildirim merkezinde saklayabilir. Hatırlatmalar yalnızca Yazılımın ve tarayıcının çalıştığı süre içinde gösterilebilir; bilgisayarın kapalı, uykuda olması, tarayıcının kapalı olması ya da bildirim izninin verilmemesi hâlinde gecikebilir veya görülmeyebilir. Hatırlatıcılar resmî tatilleri ve adli tatili hesaba katmaz; yasal sürelerin takibi Kullanıcının sorumluluğundadır. Şifreleme, kayıtları profil dosyalarının ve yedeklerin okunmasına ve başka eklenti ya da sitelere karşı korur; **aynı cihazı, işletim sistemi kullanıcı hesabını veya tarayıcı profilini kullanan kişilere karşı koruma sağlamaz**: bu kişiler Yazılımı açarak kayıtları, dava klasörlerini ve dava dizinlerini görebilir. Kullanıcı, Yazılımı yalnızca kişisel ve başkalarıyla paylaşılmayan bir cihazda, kullanıcı hesabında ve tarayıcı profilinde kullanmayı kabul eder. Yazılımın paylaşılan bir cihazda, kullanıcı hesabında veya tarayıcı profilinde kullanılmasından, kayıtların ya da dava klasörlerinin başkalarınca görülmesinden ve kayıtların korunmasından doğan bütün sonuçlar Kullanıcıya aittir. Kayıtlar Yazılımın ilgili sayfalarından, işlem kaydı ise “Tüm verileri sıfırla” ile silinebilir; Yazılım kaldırıldığında tarayıcı tarafından silinir. Kullanıcının isteğiyle bu kayıtlar, Kullanıcının belirlediği parolayla şifrelenmiş bir yedek dosyasına alınabilir (elle ya da Kullanıcı açarsa otomatik olarak); işlem kaydı, son okunan duruşmalar ve son alınan dava listesi yedeğe girmez. Yazılım parolayı saklamaz; **parola unutulursa yedek açılamaz** ve Geliştirici yedeği açamaz. İndirilen Evraklar ve dava klasörleri yedeğe girmez; bunların ayrıca yedeklenmesi Kullanıcının sorumluluğundadır. Kullanıcının seçimiyle indirme yerinin içinde tutulan yedek, indirilen Evraklarla aynı diskte durur ve onlarla birlikte kaybolabilir. Yedek dosyasının saklandığı yerin güvenliği, yedeğin başkalarıyla paylaşılması ve yedeklerin düzenli alınıp alınmaması Kullanıcının sorumluluğundadır; Yazılım yalnızca kendi aldığı otomatik yedeklerden Kullanıcının seçtiği sayıyı aşan eskilerini siler. Geri yüklemede seçilen kipe göre bu bilgisayardaki kayıtlar yedektekilerle birleştirilir ya da değiştirilir; Yazılım yazmadan önce mevcut kayıtların güvenlik yedeğini alır.

6.10. Yazılım, Kullanıcının isteğiyle, dava dosyalarının Portal üzerinden gizlenmesi ve gizliliğinin kaldırılması için Portalın “Dosya Gizleme” ve “Dosya Gizliliği Kaldırma” işlemlerinin adımlarını Kullanıcı adına yürütebilir. Dava dosyası gizleme ve gizliliğin kaldırılması hiçbir zaman kendiliğinden yapılmaz: Yazılım, Kullanıcının seçtiği dava dosyaları için Portalın onay sorusunu (birden çok dava dosyasında ilk dava dosyasının sorusunu) Yazılımın uyarısıyla birlikte Kullanıcıya gösterir ve Kullanıcının onayını alır; Kullanıcı onaylarsa Yazılım, Portalın seçilen dava dosyaları için sorduğu ve Kullanıcıya gösterilenle aynı olan onay sorularını Kullanıcı adına “Onayla” ile yanıtlar. Birden çok dava dosyasında Portalın öteki dava dosyaları için sorduğu soru farklı olabilir; Kullanıcının onayı yalnızca kendisine gösterilen soruyu kapsar. Sorusu farklı olan dava dosyasında soru “İptal” ile yanıtlanır, işlem yapılmaz ve bu durum sonuçta belirtilir. Gizleme ve gizliliğin kaldırılması Yazılım tarafından kendiliğinden geri alınmaz; Yazılım ile geri alma, gizlemede yalnızca Portalın “Dosya Gizliliği Kaldırma” sayfasında görünen dava dosyaları için, gizliliğin kaldırılmasında ise dava dosyasının yeniden gizlenmesiyle yapılabilir. Kullanıcı onay vermezse ya da süresinde (5 dakika, bekleyen başka bir iş varsa 2 dakika) yanıt vermezse Portalın sorusu “İptal” ile yanıtlanır ve hiçbir dava dosyasında işlem yapılmaz. Gizlenen dava dosyası, gizliliği kaldırılana kadar Portalda, e-Devlet’te ve Portala bağlı öteki resmî uygulamalarda görünmeyebilir ve sorgulanamayabilir; gizleme dava dosyasını UYAP’tan silmez. Portal üzerinden gizlenen dava dosyası Yazılımda da listelenmez, takip edilemez ve indirilemez; takip ediliyorsa takipten çıkarılır. Dava takibinde, takip edilen bir dava sorgusunda ve esas numarasıyla (açık ve kapalı) yapılan aramada ya da eksiksiz okunan dava listesinde bulunamazsa takipten kendiliğinden çıkarılır ve bu durum, davanın gizlenip gizlenmediği belirtilmeden, Kullanıcıya adıyla bildirilir; indirilmiş dosyalara dokunulmaz. Dava dosyası gizlemenin, gizliliğin kaldırılmasının ve gizlenen bir dava dosyasının izlenememesinin bütün sonuçları Kullanıcıya aittir.

6.11. Kullanıcı açarsa Yazılım, Yazılımda yapılan işlemlerin (tıklamalar ve seçimler, ayar değişiklikleri, indirmeler, hatalar, kendiliğinden yapılan işler) zamanını ve özetini, dava dosyalarını esas numarası ve birimiyle anarak, Kullanıcının bilgisayarında şifreli bir etkinlik kaydına yalnızca ekleyerek yazar; Evrak ve taraf adları, not ve hatırlatıcı metinleri ve Kullanıcının yazdığı metinler kayda yazılmaz. Kayıt yalnızca Kullanıcının belirlediği Kâtip parolasıyla okunur; Yazılım parolayı saklamaz. **Kâtip parolası unutulursa o güne kadarki etkinlik kaydı ve bu parolayla alınmış yedekler açılamaz**; Geliştirici bunları açamaz. Etkinlik kaydı Yazılımın bir yardımcı aracıdır; tam, kesintisiz ve hatasız olduğu, her işlemi içerdiği ya da bir uyuşmazlıkta delil olarak kabul edileceği garanti edilmez. Kayıtta kullanılan özet zinciri kayıttaki kazara bozulmayı, kayıt eklenmesini ya da çıkarılmasını gösterebilir; ancak bilgisayara erişebilen birinin kaydı baştan oluşturmasını önleyemez. Kaydın güvenliği, doğruluğu, saklanması, yedeklenmesi ve başkalarıyla paylaşılması Kullanıcının sorumluluğundadır; kayıt Yazılım kaldırıldığında tarayıcı tarafından silinir, Kullanıcının seçtiği klasöre yazılan kopyası ise Kullanıcı tarafından silinene kadar kalır. Tanılama dosyası yalnızca Kullanıcının isteğiyle hazırlanır, kaydedilmeden önce Kullanıcıya gösterilir ve Yazılım tarafından hiçbir yere gönderilmez; dosyanın kişisel bilgi içermediğini denetlemek ve paylaşmak Kullanıcının sorumluluğundadır. “Tüm verileri sıfırla” işlemi Yazılımın bu tarayıcı profilindeki bütün kayıtlarını (Kullanıcı işareti kaldırmadıkça etkinlik kaydı dahil) geri alınamaz biçimde siler; indirilen Evraklara, klasöre yazılmayı bekleyen özgün dosyalara, dava klasörlerine ve yedek dosyalarına dokunmaz. Sıfırlamayla indirme yeri seçimi de silindiğinden, bekleyen özgün dosyalar ancak indirme yeri yeniden seçildikten sonra klasöre yazılabilir.

## Madde 7 – Kullanımın hukuki değerlendirmesi ve sonuçları

7.1. Mevzuat, idari düzenlemeler, Portalın kullanım koşulları veya Kullanıcıya özgü durumlar (meslekî yükümlülükler, işveren veya kurum kuralları, mahkeme kararları, gizlilik kararları ve benzeri kısıtlamalar) nedeniyle Yazılımın kullanılması kısmen veya tamamen yasak, zarar verici ya da beklenti dışı sonuçlara yol açıcı olabilir.

7.2. Kullanıcı, Yazılımı kullanmadan önce kendi hukuki durumunu değerlendirmekle ve gerekirse hukuki danışmanlık almakla yükümlüdür. Kullanımın hukuka uygunluğundan emin olunamaması hâlinde Yazılım kullanılmamalıdır.

7.3. Otomatik veya toplu işlemler ile Kullanıcının açtığı ayarlar (Madde 6.7’deki sayfa yenileme dahil) nedeniyle Portal tarafından erişimin kısıtlanması, oturumun sonlandırılması, hesabın engellenmesi, idari veya hukuki işlem yapılması ve benzeri sonuçların bütün sorumluluğu Kullanıcıya aittir.

7.4. **Yazılımın kullanılıp kullanılmayacağına ilişkin karar tamamen Kullanıcıya aittir.** Yazılımın sunulmuş olması, kullanımının her durumda hukuka uygun olduğu yönünde bir beyan veya güvence niteliği taşımaz.

## Madde 8 – Verilerin işlenmesi ve gizlilik

8.1. Yazılım tamamen Kullanıcının bilgisayarında çalışır. Yazılımın dışarıya veri aktarma amacı yoktur: Geliştiriciye ait bir sunucu bulunmaz; Yazılım analitik, reklam, hata raporlama veya benzeri bir araç içermez ve Portal dışında yalnızca güncelleme denetimi için GitHub’a (`api.github.com`) bağlanır. Güncelleme denetiminde, Kullanıcının seçtiği sıklıkta (varsayılan olarak haftada bir) ya da Kullanıcı istediğinde, Yazılımın GitHub’daki herkese açık sürüm listesi okunur; bu istekte dava, evrak, ayar veya kişisel bilgi gönderilmez. GitHub, her web isteğinde olduğu gibi isteğin geldiği IP adresini ve tarayıcı bilgisini görebilir. Denetim, sözleşme kabul edilmeden hiçbir zaman yapılmaz ve Kullanıcı tarafından kapatılabilir. Yazılım kendini güncellemez ve hiçbir şey indirmez; yeni sürüm yalnızca bildirilir. Yeni bir sürümde sözleşme ya da lisans değiştiyse, yeni metinler kabul edilmeden Yazılım kullanılamaz.

8.2. Yazılımın çalışması sırasında işlenen bilgiler (dava dosyasının başlığı, evrak adları ve tarihleri, ayarlar, tamamlanan evrakların geri çözülemeyen özetleri, Madde 6.9’daki ve 6.11’deki şifreli kayıtlar, Madde 6.10’daki Portal üzerinden gizlenmiş dava dosyaları listesi ve sözleşme kabul kaydı) yalnızca Kullanıcının tarayıcısında ve bilgisayarında bulunur. Geliştirici bu bilgilere erişemez; bu nedenle 6698 sayılı Kişisel Verilerin Korunması Kanunu kapsamında Yazılım aracılığıyla işlenen veriler bakımından veri sorumlusu veya veri işleyen sıfatı taşımaz.

8.3. Evrakların ve bunlarda yer alan kişisel verilerin Kullanıcı tarafından işlenmesi (saklanması, aktarılması, paylaşılması) Kullanıcının kendi sorumluluğundadır. Kullanıcı, bu işlemlerde 6698 sayılı Kanun ve ilgili mevzuata uymakla yükümlüdür.

8.4. Ayrıntılı bilgi [Gizlilik politikası](GIZLILIK.md) belgesinde yer alır.

## Madde 9 – Ücretsizlik, amaç ve ticari faaliyet bulunmaması

9.1. Yazılım, kamu yararı amacıyla ve ücretsiz olarak geliştirilmiştir. Yazılım için hiçbir ad altında ücret, bağış koşulu, abonelik veya üyelik talep edilmez; Yazılımda ücretli özellik, reklam veya satın alma seçeneği bulunmaz. Geliştiricinin gönüllü bağış veya destek kabul etmesi, Yazılımın ücretsizliğini değiştirmez ve Kullanıcıya herhangi bir ödeme yükümlülüğü getirmez.

9.2. Geliştirici, Yazılımı ticari veya meslekî bir faaliyet kapsamında sunmamaktadır. Yazılım aracılığıyla ticari iletişim yapılmaz ve ticari elektronik ileti gönderilmez; bu nedenle 6563 sayılı Elektronik Ticaretin Düzenlenmesi Hakkında Kanun kapsamında bir elektronik ticaret faaliyeti bulunmamaktadır.

9.3. Taraflar arasındaki ilişkinin karşılıksız niteliği gözetilerek, 6502 sayılı Tüketicinin Korunması Hakkında Kanun’da tanımlanan tüketici işleminin unsurlarının oluşmadığı kabul edilir. Bununla birlikte, somut bir olayda bu Kanunun veya diğer mevzuatın emredici hükümlerinin uygulanması gerekiyorsa, bu hükümler saklıdır.

## Madde 10 – Garanti verilmemesi, güncelleme ve destek

10.1. Yazılım “olduğu gibi” ve “mevcut hâliyle” sunulur. Yazılımın kesintisiz, hatasız veya belirli bir amaca uygun çalışacağı, bütün Evrakları eksiksiz indireceği ya da Portalda yapılacak değişikliklerden etkilenmeyeceği garanti edilmez.

10.2. **Yazılım için güncelleme, bakım, hata düzeltme veya destek garantisi verilmez.** Geliştirici; Yazılımı güncellemek, Portaldaki değişikliklere uyarlamak, hata bildirimlerini yanıtlamak veya Yazılımı yayında tutmakla yükümlü değildir. Geliştirici, Yazılımın yayımını herhangi bir zamanda bildirimsiz olarak durdurabilir.

10.3. Portal, T.C. Adalet Bakanlığı tarafından işletilir. Portalın yapısında, erişim kurallarında veya işleyişinde yapılacak değişiklikler Yazılımın kısmen veya tamamen çalışmamasına yol açabilir.

## Madde 11 – Sorumluluğun sınırlandırılması

11.1. Yazılım kamu yararı amacıyla ve karşılıksız olarak sunulduğundan, yürürlükteki mevzuatın izin verdiği en geniş ölçüde, **Yazılımın kurulması, kullanılması veya kullanılamamasından doğan hiçbir zarardan Geliştirici sorumlu tutulamaz.** Bu kapsamda, sınırlama olmaksızın;

- Evrakların eksik, hatalı, bozuk veya yanlış adla kaydedilmesinden,
- veri kaybından, dosyaların üzerine yazılmasından veya silinmesinden,
- hak düşürücü sürelerin veya usul işlemlerinin kaçırılmasından,
- Portal tarafından erişimin kısıtlanması veya engellenmesinden,
- indirilen Evrakların yetkisiz kişilerce ele geçirilmesinden veya paylaşılmasından,
- Kullanıcının mevzuata, Portal kullanım koşullarına veya bu sözleşmeye aykırı kullanımından,
- doğrudan veya dolaylı zararlar, kâr kaybı, itibar kaybı ve üçüncü kişilerin taleplerinden

doğan sorumluluk Kullanıcıya aittir.

11.2. 6098 sayılı Türk Borçlar Kanunu’nun 115. maddesi uyarınca, Geliştiricinin kast veya ağır kusurundan doğan sorumluluğunu önceden kaldıran hükümler kesin olarak hükümsüz olduğundan, bu madde söz konusu hâllere ilişkin emredici hükümleri ortadan kaldırmaz.

11.3. Kullanıcı, Yazılımı bu sözleşmeye veya mevzuata aykırı kullanması nedeniyle Geliştiriciye yöneltilebilecek talep ve davalardan doğan zararları karşılamayı kabul eder.

## Madde 12 – Fikrî mülkiyet hakları

12.1. Yazılım, 5846 sayılı Fikir ve Sanat Eserleri Kanunu kapsamında korunan bir eserdir. Yazılım üzerindeki bütün fikrî mülkiyet hakları, Lisans ile tanınan kullanım hakları saklı kalmak kaydıyla Geliştiriciye aittir.

12.2. “Kâtip” adı, simgesi ve görsel kimliği Geliştiriciye aittir. Yazılımdan türetilen çalışmalar “Kâtip” adını ve Yazılımın simgesini taşıyamaz; Geliştirici tarafından geliştirildiği, desteklendiği veya onaylandığı izlenimini veremez. Lisansa uygun atıf ve “Kâtip’ten türetilmiştir” ifadesi bu yasağın dışındadır. Türetilen çalışmalarda, çalışmanın değiştirilmiş bir sürüm olduğu ve değişikliğin tarihi açıkça belirtilmelidir.

12.3. Portal ve Portaldaki içerik üzerindeki haklar ilgili kamu kurumlarına ve hak sahiplerine aittir. Bu sözleşme, bu haklar üzerinde Kullanıcıya veya Geliştiriciye herhangi bir hak tanımaz.

## Madde 13 – Kaynak kodun incelenmesi

13.1. Yazılımın kaynak kodu incelemeye açıktır ve projenin GitHub sayfasında yayımlanmaktadır. Yazılımın Kullanıcının ihtiyaçlarına, güvenlik beklentilerine ve hukuki durumuna uygun olup olmadığı, kaynak kodlar ve test dosyaları incelenerek değerlendirilebilir. Kaynak kodun incelemeye açık olması, Lisansın tanıdığı haklar dışında bir kullanım hakkı vermez.

13.2. Yayımlanan kurulum paketi ile kaynak kodun aynı olduğuna ilişkin değerlendirme, paketin ve kaynak kodun karşılaştırılmasıyla Kullanıcı tarafından yapılabilir.

## Madde 14 – Üçüncü kişi hizmetleri

14.1. Yazılım; Google Chrome tarayıcısı, GitHub ve Portal gibi üçüncü kişilerce işletilen hizmetler üzerinde çalışır. Bu hizmetlerin kullanımı, ilgili hizmet sağlayıcıların koşullarına tabidir.

14.2. Geliştirici, üçüncü kişi hizmetlerinin erişilebilirliğinden, işleyişinden, içeriğinden ve bu hizmetlerde yapılan değişikliklerden sorumlu değildir.

## Madde 15 – Sözleşmenin değiştirilmesi

15.1. Geliştirici, bu sözleşmeyi mevzuattaki değişiklikler, Yazılımdaki değişiklikler veya ihtiyaç hâlinde güncelleyebilir. Güncel metin, sürüm numarası ve yürürlük tarihiyle birlikte projenin GitHub sayfasında yayımlanır.

15.2. Sözleşmenin yeni bir sürümü Yazılımın güncellenmiş sürümüyle birlikte sunulduğunda, Yazılım yeni metni gösterir ve **yeniden açık onay alınmadan** hiçbir işlem yapmaz. Yeni sürümü kabul etmeyen Kullanıcının Yazılımı kullanmayı bırakması gerekir.

## Madde 16 – Sözleşmenin sona ermesi

16.1. Kullanıcı, Yazılımı bilgisayarından kaldırarak sözleşmeyi her zaman sona erdirebilir. Yazılımın kaldırılmasıyla tarayıcıda yerel olarak saklanan kayıtlar da tarayıcı tarafından silinir; indirilmiş Evraklar Kullanıcının bilgisayarında kalır.

16.2. Kullanıcının bu sözleşmeye veya Lisansa aykırı davranması hâlinde Kullanıcıya tanınan kullanım hakları kendiliğinden sona erer. Lisansın sona erme ve hakların yeniden kazanılmasına ilişkin hükümleri saklıdır. Geliştirici, Lisansın 5.4. maddesi uyarınca Lisansı, Yazılımın kaynağında veya kendi internet sitesinde yapacağı duyuruyla ileriye dönük olarak sona erdirebilir; sona erme tarihinden sonra Yazılım kullanılamaz.

16.3. Sözleşmenin sona ermesi, sona ermeden önceki kullanımdan doğan sorumluluklara ilişkin hükümleri (Madde 7, 11 ve 18) etkilemez.

## Madde 17 – Bildirimler ve iletişim

17.1. Yazılıma ilişkin sorular, hata bildirimleri ve öneriler projenin GitHub sayfasındaki “Issues” bölümü veya [www.mustafatosun.net](https://www.mustafatosun.net) adresindeki iletişim kanalları üzerinden iletilebilir. Bu kanallar üzerinden iletilen bildirimlerin yanıtlanması taahhüt edilmez.

17.2. Güvenlik açıklarının bildirilmesinde `SECURITY.md` dosyasında açıklanan yol izlenir.

## Madde 18 – Uygulanacak hukuk ve yetkili mahkeme

18.1. Bu sözleşmenin yorumlanmasında ve uygulanmasında Türkiye Cumhuriyeti hukuku uygulanır.

18.2. Bu sözleşmeden doğan uyuşmazlıklarda, 6100 sayılı Hukuk Muhakemeleri Kanunu’nun yetkiye ilişkin hükümleri uyarınca yetkili olan Türkiye Cumhuriyeti mahkemeleri ve icra daireleri yetkilidir. Uyuşmazlığın tüketici işleminden doğduğunun kabul edilmesi hâlinde, 6502 sayılı Tüketicinin Korunması Hakkında Kanun’un tüketici hakem heyetleri, arabuluculuk ve tüketici mahkemelerine ilişkin emredici hükümleri saklıdır.

## Madde 19 – Çeşitli hükümler

19.1. Bu sözleşmenin herhangi bir hükmünün geçersiz sayılması, diğer hükümlerin geçerliliğini etkilemez. Geçersiz hüküm, tarafların amacına en yakın geçerli hükümle yorumlanır.

19.2. Geliştiricinin bu sözleşmeden doğan bir hakkı kullanmaması, o haktan vazgeçtiği anlamına gelmez.

19.3. Bu sözleşme; Lisans ve Gizlilik politikası ile birlikte, Yazılımın kullanımına ilişkin taraflar arasındaki anlaşmanın tamamını oluşturur.

## Madde 20 – Yürürlük

20.1. Bu sözleşme 20 maddeden oluşur. Sözleşme, Kullanıcı tarafından Yazılımda açık onay verildiği anda kurulur ve Yazılım kullanıldığı sürece yürürlükte kalır.

20.2. Bu sürüm (2.2) 25 Aralık 2026 tarihinde yürürlüğe girmiştir. Sözleşmenin 2.1 sürümü 24 Aralık 2026, 2.0 sürümü 23 Aralık 2026, 1.0 sürümü 3 Aralık 2026 tarihinde yürürlüğe girmişti.
