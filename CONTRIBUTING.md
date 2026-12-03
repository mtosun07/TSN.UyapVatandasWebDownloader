# Katkıda bulunma

Kâtip’e yapılacak her katkı değerlidir: bir hata bildirimi, bir öneri, bir belge düzeltmesi ya da kod değişikliği.

## Hata bildirimi

Hata bildirimleri GitHub’daki **Issues** bölümünden, “Hata bildirimi” şablonuyla açılır. Bildirimde şu bilgiler bulunmalıdır:

- Kâtip sürümü (eklenti penceresinin üst kısmında yazar) ve Chrome sürümü
- Yapılan adımlar, beklenen sonuç ve görülen sonuç
- Eklenti penceresindeki **İşlem kaydı** bölümünden ilgili satırlar

> **Kişisel bilgi paylaşılmamalıdır.** Ekran görüntülerinde ad, T.C. kimlik numarası, dosya numarası, taraf bilgileri veya evrak içerikleri bulunmamalı, bunlar karartılmalıdır. Hiçbir koşulda oturum çerezi, parola veya HAR dosyası paylaşılmamalıdır.

## Öneriler

Yeni özellik önerileri “Öneri” şablonuyla açılır. Önerinin hangi sorunu çözdüğünün açıklanması, değerlendirmeyi kolaylaştırır.

## Kod katkısı

1. Depo çatallanır (fork) ve `main` dalından yeni bir dal açılır: `duzeltme/oturum-uyarisi`, `ozellik/...` gibi.
2. Değişiklik yapılır ve testler çalıştırılır:
   ```bash
   node --test tests/unit.test.mjs
   node tests/e2e-chrome.test.mjs
   ```
3. Davranış değişikliği varsa ilgili test eklenir veya güncellenir. UYAP arayüzüne bağlı değişikliklerde `tests/mock-uyap-portal.html` sahte sayfası da güncellenmelidir.
4. Değişiklik `CHANGELOG.md` dosyasının “Yayımlanmamış” bölümüne kısaca yazılır.
5. Çekme isteği (pull request) açılır ve şablondaki kontrol listesi doldurulur.

### İlkeler

- **Gizlilik önce gelir.** Hiçbir veri dışarıya gönderilmez; yeni bir ağ bağlantısı, analitik aracı veya uzak kod eklenmez. `evrak_id`, çerez veya kişisel veri kalıcı olarak saklanmaz.
- **En az izin.** Yeni bir Chrome izni yalnızca kaçınılmazsa ve gerekçesiyle birlikte eklenir.
- **Derleme adımı yok.** Proje sade JavaScript ile yazılır; paket yöneticisi bağımlılığı eklenmez.
- **Arayüz metinleri Türkçedir** ve kullanıcının anlayacağı sade bir dille yazılır. Düğmeler yaptıkları işi söyler (“Tümünü indir”, “Eşitle”).
- **Tasarım değişkenleri** `src/ui/tokens.css` dosyasındadır; renk ve ölçüler doğrudan bileşenlere yazılmaz.

### Kod biçimi

- 2 boşluk girinti, tek tırnak, satır sonunda noktalı virgül.
- Fonksiyon ve değişken adları İngilizce; kullanıcıya görünen metinler Türkçe.
- Açıklama satırları “ne”yi değil “neden”i anlatır.

## Lisans

Gönderilen her katkı, projenin lisansı olan [CC BY-NC-SA 4.0](LICENSE) kapsamında yayımlanmayı kabul etmiş sayılır.
