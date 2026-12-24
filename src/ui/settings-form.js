/**
 * The download settings form, shared by the Ayarlar page, the queue page and the popup (where it is
 * not shown: it gives a run its settings and lock).
 *
 * There is one set of settings (chrome.storage.local): the form is filled from there as soon as it
 * is made, whichever tab is open, follows a change made elsewhere, and writes only what the user
 * changed. It never writes before it has been filled: an empty form would put the defaults over the
 * user's choices.
 *
 * While a run or a queue goes on, the form shows the settings it goes on with (lock) and what
 * shapes the files cannot be changed.
 */
(function initKatipSettingsForm(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  /* The groups of fields, as both pages show them. */
  const BLOCKS = {
    location: `
      <div class="field">
        <span class="field-label">İndirme yeri</span>
        <div class="location">
          <span id="locationText" class="location-text">Okunuyor…</span>
          <button id="changeLocationBtn" class="link" type="button">Değiştir</button>
        </div>
        <p id="locationWarning" class="notice" data-tone="warn" hidden>
          Seçilen klasöre yazma izni yenilenmelidir.
          <button id="renewLocationBtn" class="link" type="button">İzni yenile</button>
        </p>
      </div>
      <label class="field" id="rootFolderField">
        <span class="field-label">İndirme klasöründeki ana klasör</span>
        <input id="rootFolderInput" type="text" maxlength="36" placeholder="UYAP_Evraklar" autocomplete="off">
      </label>
`,
    pace: `
      <div class="field-pair">
        <label class="field">
          <span class="field-label">Aynı anda</span>
          <select id="concurrencySelect">
            <option value="1">1</option>
            <option value="2">2</option>
            <option value="3">3</option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">Bekleme (ms)</span>
          <input id="delayInput" type="number" min="200" max="10000" step="100" value="600" inputmode="numeric">
        </label>
      </div>
`,
    skip: `
      <label class="check">
        <input id="skipCompletedCheckbox" type="checkbox" checked>
        <span>Daha önce indirilen evrakları atla</span>
      </label>
`,
    structure: `
      <fieldset class="layout" id="structureFieldset">
        <legend class="field-label">Klasör yapısı</legend>
        <div id="structureOptions" class="layout-groups"></div>
      </fieldset>
`,
    attachments: `
      <fieldset class="layout" id="attachmentFieldset">
        <legend class="field-label">Eklerin yerleşimi</legend>
        <div id="attachmentOptions" class="layout-options"></div>
      </fieldset>
`,
    preview: `
      <div class="field">
        <span class="field-label">Örnek</span>
        <pre class="layout-preview" id="layoutPreview" aria-label="Örnek klasör ve dosya adları"></pre>
        <span class="field-hint">Her bilgi yolda bir kez yer alır: üst klasörün taşıdığı esas, evrak türü ya da evrak adı dosya adında tekrarlanmaz. Klasör adları UYAP’taki gibidir.</span>
      </div>
`,
    recent: `
      <label class="check">
        <input id="dedupRecentCheckbox" type="checkbox" checked>
        <span>“Son 20 evrak” tekrarlarını atla; yalnızca orada bulunan evrakları “Diğer Evraklar” klasörüne kaydet</span>
      </label>
`,
    overlay: `
      <label class="check">
        <input id="showOverlayCheckbox" type="checkbox" checked>
        <span>İndirme sürerken UYAP sayfasında küçük ilerleme paneli göster</span>
      </label>
`,
    convert: `
      <fieldset class="layout" id="convertFieldset">
        <legend class="field-label">Dönüştürme ve birleşik PDF</legend>
        <div id="convertOptions" class="layout-options"></div>
        <label class="check">
          <input id="keepOriginalsCheckbox" type="checkbox">
          <span>Özgün dosyaları da kaydet</span>
        </label>
        <label class="check sub-check" id="keepVariantsRow" hidden>
          <input id="keepVariantsCheckbox" type="checkbox">
          <span>Aynı alan için farklı değerler taşıyan UDF’lerin özgününü kaydet<span class="check-hint">UYAP’ta da PDF’te de yalnızca ilk değer görünür; diğer değerler dizine yazılır.</span></span>
        </label>
        <span class="field-hint" id="convertHint"></span>
        <details class="sub-details" id="mergeDetails">
          <summary>PDF’e çevirme, birleşik PDF ve arşiv ayarları</summary>
          <div class="sub-settings">
            <div class="field" id="pdfKindsField">
              <span class="field-label">PDF’e çevrilecek dosya türleri</span>
              <div class="check-group" id="pdfKindsList"></div>
              <div class="radio-row sub-check" id="tableModeRow">
                <label class="radio"><input type="radio" name="tableMode" value="fit"><span>Sayfaya sığdır</span></label>
                <label class="radio"><input type="radio" name="tableMode" value="actual"><span>Gerçek boyut</span></label>
              </div>
              <span class="field-hint">İşareti kaldırılan türdeki dosyalar PDF’e çevrilmez: özgün hâlleriyle kaydedilir, birleşik PDF’te yerlerine bilgi sayfası konur; işaretsiz arşivler açılmaz. İşaretin sonradan kaldırılması, daha önce yalnızca PDF olarak kaydedilmiş dosyaların özgününü geri getirmez.</span>
              <span class="field-hint" id="unsupportedKindsHint"><strong>PDF’e çevrilmeyen dosyalar:</strong> Word belgeleri (DOC, DOCX) ve RTF · OpenDocument belgeleri (ODT, ODS, ODP) · PowerPoint sunumları · Excel ikili çalışma kitapları (XLSB) · iPhone fotoğrafları (HEIC, HEIF) ve SVG çizimleri · bazı eski ya da özel biçimli TIFF dosyaları · e-posta dosyaları (EML, MSG) · RAR ve 7-Zip arşivleri (içleri de açılamaz) · ses ve video dosyaları · şifreli ya da bozuk dosyalar. Bunlar özgün hâlleriyle kaydedilir; birleşik PDF’te yerlerine bilgi sayfası konur.</span>
            </div>
            <div class="field">
              <span class="field-label">Arşivlerin içeriği klasöre ayrı dosya olarak çıkarılsın</span>
              <div class="radio-row" id="extractRow">
                <label class="radio"><input type="radio" name="extractArchives" value="off"><span>Hayır</span></label>
                <label class="radio"><input type="radio" name="extractArchives" value="unmerged"><span>Yalnızca PDF’e eklenemeyenler</span></label>
                <label class="radio"><input type="radio" name="extractArchives" value="all"><span>Tümü</span></label>
              </div>
            </div>
            <label class="check">
              <input id="includeDataFilesCheckbox" type="checkbox">
              <span>Veri, imza ve paket dosyalarını da PDF’e al<span class="check-hint">Okunmak için hazırlanmamış dosyalar: XML ve JSON verileri, kayıt (log) dosyaları (.log), e-Yazışma paketleri (.eyp), ayrı e-imza dosyaları (.p7s, .sgn, .imz, .sig), sertifikalar (.cer, .crt), zaman damgaları (.tsr) ve paket yapı dosyaları (.rels, .psmdcp). İşaretsizse bu dosyalar PDF’e alınmaz, özgün hâlleriyle kaydedilir. İşaretliyse içerikleri metin olarak PDF’e eklenir; e-Yazışma paketinin üst yazısı ve ekleri belge olarak eklenir.</span></span>
            </label>
            <label class="check" id="renumberUnmergedRow">
              <input id="renumberUnmergedCheckbox" type="checkbox">
              <span>Birleşime girmeyen ekleri ek-001’den numaralandır (özgün dosyalar kaydedilmediğinde)</span>
            </label>
            <label class="check">
              <input id="insertNewCheckbox" type="checkbox" checked>
              <span>Yeni evrakları var olan dava birleşiğine tarih sırasına göre ekle<span class="check-hint">Özgünleri klasörde bulunmayan evrakların sayfaları var olan birleşik PDF’ten alınır ve bütün bölümler yeniden yazılır. İşaretsizse böyle bir birleşik PDF’e dokunulmaz; yeni evraklar klasörde, ayarlara göre kaydedildikleri biçimde kalır.</span></span>
            </label>
            <div class="field">
              <span class="field-label">Dava birleşiğinde tekrarlanan evraklar</span>
              <div class="radio-row" id="duplicatesRow">
                <label class="radio"><input type="radio" name="mergeDuplicates" value="first"><span>Bir kez, ilk geçtiği yerde</span></label>
                <label class="radio"><input type="radio" name="mergeDuplicates" value="last"><span>Bir kez, son geçtiği yerde</span></label>
                <label class="radio"><input type="radio" name="mergeDuplicates" value="all"><span>Her geçtiği yerde</span></label>
              </div>
            </div>
            <label class="check">
              <input id="repeatNotesCheckbox" type="checkbox">
              <span>Atlanan yinelemeler için yer imi notu yaz</span>
            </label>
            <label class="check">
              <input id="skipRepeatingCheckbox" type="checkbox">
              <span>Ana evrakı ve eklerini yineleyen arşivleri kaydetme (yerine “-yineleme.txt” notu yazılır)</span>
            </label>
            <label class="check">
              <input id="coverDetailsCheckbox" type="checkbox" checked>
              <span>Dava birleşiğinin kapağında taraf ve dosya ayrıntı bilgileri</span>
            </label>
            <label class="check">
              <input id="keepTogetherCheckbox" type="checkbox" checked>
              <span>Ana evrak ekleriyle aynı bölümde kalsın</span>
            </label>
            <div class="field-pair">
              <label class="field">
                <span class="field-label">En büyük bölüm (MB)</span>
                <input id="maxPartMBInput" type="number" min="1" max="600" step="1" placeholder="otomatik" inputmode="numeric">
              </label>
              <label class="field">
                <span class="field-label">En çok sayfa</span>
                <input id="maxPartPagesInput" type="number" min="1" max="10000" step="1" placeholder="otomatik" inputmode="numeric">
              </label>
            </div>
            <span class="field-hint">Boş bırakılırsa birleşik PDF ölçülen teknik sınıra (600 MB, 10 000 sayfa) yaklaşınca bölümlere ayrılır; girilen değerler bölümleri yalnızca küçültür.</span>
          </div>
        </details>
      </fieldset>
`,
    caseLog: `
      <label class="check">
        <input id="saveCaseLogCheckbox" type="checkbox" checked>
        <span>İşlem kaydını dava klasörüne de yaz<span class="check-hint" id="saveCaseLogHint"></span></span>
      </label>
      <label class="check">
        <input id="openIndexCheckbox" type="checkbox" checked>
        <span>İndirme bitince dava dizinini aç<span class="check-hint">Tek dava indirmesi bitince dava klasöründeki dizin.html, eklentinin “Dava dizini” sayfasında açılır (kuyrukta ve eşitlemede açılmaz; oradan “Dizini aç” ile açılabilir). Yalnızca seçilen indirme klasöründe: Chrome indirme klasöründeki dosyaları eklenti okuyamadığı için orada dizin açılamaz, “Klasörü göster” kullanılır.</span></span>
      </label>
`,
    session: `
      <label class="check">
        <input id="pageRefreshCheckbox" type="checkbox">
        <span><span id="pageRefreshLabel"></span><span class="check-hint" id="pageRefreshHint"></span></span>
      </label>
`
  };
  // The popup shows everything one after another; a page shows first what a download of several
  // cases needs most.
  const POPUP_ORDER = ['location', 'pace', 'session', 'skip', 'structure', 'attachments', 'preview', 'recent', 'overlay', 'convert', 'caseLog'];
  const PAGE_FIRST = ['location', 'pace', 'session', 'structure', 'attachments', 'preview', 'convert', 'skip', 'caseLog'];
  const PAGE_MORE = ['recent', 'overlay'];
  // The Ayarlar page: one section per category.
  const SECTIONS = Object.freeze([
    Object.freeze({ id: 'indirme', title: 'İndirme', blocks: ['location', 'pace', 'session', 'skip', 'recent', 'overlay', 'caseLog'] }),
    Object.freeze({ id: 'klasor', title: 'Klasör düzeni', blocks: ['structure', 'attachments', 'preview'] }),
    Object.freeze({ id: 'donusturme', title: 'Dönüştürme', blocks: ['convert'] })
  ]);

  /** "Keep the originals as well" means something only when a mode is chosen. */
  const CONVERT_HINTS = {
    none: 'Dosyalar UYAP’tan geldiği gibi kaydedilir. Dava dosyasının birleşik PDF’i, indirme bittiğinde özetteki “Birleşik PDF oluştur…” ile ya da klasör eşitleme sayfasından yine oluşturulabilir.',
    pdf: 'PDF’e çevrilen dosyaların özgünü kaydedilmez; e-imzalı özgün belge UYAP’tan gelen dosyadır, saklanması için “Özgün dosyaları da kaydet” işaretlenir. PDF’e giremeyen içeriğinin tamamı yanına çıkarılan arşivin kendisi de kaydedilmez (arşiv yapısı saklanmaz); çıkarma kapalıysa arşiv kaydedilir. PDF’e çevrilemeyen dosya her durumda kaydedilir. Chrome indirme klasörüne indirmede özgünler kaydedilir; PDF’ler klasör eşitleme sayfasında oluşturulur.',
    merged: 'Özgün dosyalar klasöre kaydedilir; birleşik PDF bunlardan ayrıca oluşturulur. İşaret kaldırılırsa hangi dosyaların kaydedilmeyeceği burada yazılır.',
    mergedNoOriginals: 'Dikkat — işaret kaldırıldığı için şu dosyaların özgünü klasöre yazılmaz: (1) içeriği birleşik PDF’e tümüyle giren dosyalar; (2) PDF’e giremeyen içeriğinin tamamı yanına çıkarılan arşivler (arşiv dosyasının kendisi); (3) “Her dosyayı PDF’e çevir ve …” kipinde PDF’e tümüyle dönen, eki olmayan evrakların dosyaları. Bu dosyaların içeriği birleşik PDF’te ya da çıkarılan dosyalardadır, ancak özgün dosyanın kendisi (e-imzası, UDF biçimi, arşiv yapısı) saklanmaz. İçeriği PDF’e girmeyen ya da eksik giren hiçbir dosya atlanmaz; aynı evrak numaralı ama içeriği farklı dosya da kaydedilir (UYAP’ın her indirmede yenilediği doğrulama kodu içerik farkı sayılmaz). Dosyalar birleşik PDF yazılana kadar tarayıcının bu eklentiye ayrılmış alanında bekler; indirme durdurulur, hata verir ya da sekme kapanırsa tümü klasöre yazılır (dava kuyruğunda yarım kalıp yeniden sıraya giren davanın dosyaları, sırası gelene kadar beklemeyi sürdürür). Birleşik PDF’teki dosyaların listesi (yol, boyut, SHA-256) PDF’in içinde saklanır; eşitleme, dizin ve bütünlük raporu bu dosyaları “birleşik PDF’te” olarak gösterir.',
    downloads: 'İndirme yeri Chrome indirme klasörü olduğu için bu kutu değiştirilemez: Chrome, evrakları UYAP’tan geldiği gibi kaydeder; eklenti bu klasördeki dosyaları okuyamadığı için PDF’ler ve birleşik PDF’ler indirme sırasında değil, klasör eşitleme sayfasında dava klasörü seçilince oluşturulur. Özgün dosyaların kaydedilmemesi için Ayarlar › İndirme yeri › Değiştir ile bir klasör seçilmelidir.',
    documentOnly: 'Eki olmayan evraklar bu seçimden bağımsız olarak olduğu gibi kaydedilir; seçim yalnızca eki olan evrakları ve eklerini etkiler.'
  };

  /** A small sample case planned with the real planner, drawn as a folder tree. */
  const SAMPLE_CASE = {
    title: '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası',
    caseNo: '2024/999',
    courtName: 'Örnek 1. Asliye Hukuk Mahkemesi',
    caseType: 'Hukuk Dava Dosyası'
  };
  function sampleItems(withRecentOnly) {
    const root = 'Örnek 1. Asliye Hukuk Mahkemesi 2024/999';
    const folder = [root, 'Tüm Evraklar', '2024/999 (Hukuk Dava Dosyası)', 'Genel Müzekkere (2)'];
    const tip = (no, date) => ({ birimEvrakNo: no, onayTarihi: date });
    // server: the name UYAP gives the saved file, which carries the global evrak no.
    const items = [
      { ref: 'a', label: 'Genel Müzekkere 16/04/2024', meta: tip('1101', '16/04/2024'), folderSegments: folder, childCount: 1,
        globalNo: '4512345601', server: 'evrak_4512345601.udf' },
      { ref: 'a1', parentRef: 'a', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: folder,
        parentGlobalNo: '4512345601', server: 'evrak_4512345602.pdf' },
      { ref: 'b', label: 'Genel Müzekkere 20/04/2024', meta: tip('1102', '20/04/2024'), folderSegments: folder, childCount: 0,
        server: 'evrak_4512345603.udf' }
    ];
    if (withRecentOnly) {
      items.push({ ref: 'c', label: 'Ara Karar 02/12/2026', meta: tip('9001', '02/12/2026'),
        folderSegments: [root, 'Dosyaya Eklenen Son 20 Evrak'], inRecentFolder: true, childCount: 0, server: 'evrak_4512345604.udf' });
    }
    return items;
  }

  function drawTree(paths) {
    const lines = [];
    const opened = [];
    for (const path of paths) {
      const parts = path.split('/');
      const dirs = parts.slice(0, -1);
      let same = 0;
      while (same < dirs.length && same < opened.length && dirs[same] === opened[same]) same += 1;
      opened.length = same;
      for (let i = same; i < dirs.length; i += 1) {
        lines.push(`${'  '.repeat(i)}${dirs[i]}\\`);
        opened.push(dirs[i]);
      }
      lines.push(`${'  '.repeat(dirs.length)}${parts[parts.length - 1]}`);
    }
    return lines.join('\n');
  }

  function makeRadio(name, opt, container) {
    const label = document.createElement('label');
    label.className = 'layout-option';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = name;
    input.value = opt.value;
    const text = document.createElement('span');
    const title = document.createElement('span');
    title.className = 'layout-option-title';
    title.textContent = opt.title;
    const desc = document.createElement('span');
    desc.className = 'layout-option-desc';
    desc.textContent = opt.description;
    text.append(title, desc);
    label.append(input, text);
    container.append(label);
    return input;
  }

  /** The settings that differ between two whole sets: only these are written. */
  function changedSettings(before, after) {
    const out = {};
    for (const k of Object.keys(after || {})) if (!before || before[k] !== after[k]) out[k] = after[k];
    return out;
  }

  /** One line for a closed form: "İndirme yeri: … · klasör yapısı · dönüştürme". */
  function describeSettings(settings, locationName) {
    const s = ns.sanitizeSettings(settings);
    const structure = ns.FOLDER_STRUCTURE_GROUPS.flatMap((g) => g.options).find((o) => o.value === s.folderStructure);
    const mode = ns.CONVERT_MODE_OPTIONS.find((o) => o.value === s.convertMode);
    return [
      locationName ? `İndirme yeri: ${locationName}` : '',
      structure ? `Klasör yapısı: ${structure.title}` : '',
      mode ? `Dönüştürme: ${mode.title}` : ''
    ].filter(Boolean).join(' · ');
  }

  /**
   * @param {HTMLElement} host an empty element
   * @param {{ layout?: 'popup'|'page'|'settings', onChange?: (change: object, all: object) => void,
   *           onLocation?: (loc: { folder: string, consent: boolean, granted: boolean }) => void,
   *           openFolderPage: (renew: boolean) => void, renewLocation: () => Promise<void> }} options
   */
  function createSettingsForm(host, options) {
    const { sanitizeSettings, STORAGE_KEYS, planItems, finalizeRelativeFilename } = ns;
    const { FOLDER_KEYS, loadFolderRecord, folderPermission } = ns.folderStore;
    const defaults = sanitizeSettings({});

    host.classList.add('settings-form');
    const html = (names) => names.map((n) => BLOCKS[n]).join('');
    host.innerHTML = options.layout === 'settings'
      ? SECTIONS.map((sec) => `<section class="set-section panel" data-cat="${sec.id}" aria-labelledby="set-${sec.id}-title"><div class="panel-head"><h2 id="set-${sec.id}-title">${sec.title}</h2></div><div class="panel-body settings-form">${html(sec.blocks)}</div></section>`).join('')
      : options.layout === 'page'
        ? `${html(PAGE_FIRST)}<details class="sub-details" id="moreSettings"><summary>Diğer ayarlar</summary><div class="sub-settings">${html(PAGE_MORE)}</div></details>`
        : html(POPUP_ORDER);

    const els = {};
    for (const el of host.querySelectorAll('[id]')) els[el.id] = el;
    const named = (name) => Array.from(host.querySelectorAll(`input[name="${name}"]`));

    const structureRadios = [];
    for (const group of ns.FOLDER_STRUCTURE_GROUPS) {
      const box = document.createElement('div');
      box.className = 'layout-group';
      const heading = document.createElement('p');
      heading.className = 'layout-group-title';
      heading.textContent = group.title;
      const list = document.createElement('div');
      list.className = 'layout-options';
      box.append(heading, list);
      els.structureOptions.append(box);
      for (const opt of group.options) structureRadios.push(makeRadio('folderStructure', opt, list));
    }
    const attachmentRadios = ns.ATTACHMENT_LAYOUT_OPTIONS.map((opt) => makeRadio('attachmentLayout', opt, els.attachmentOptions));
    const convertRadios = ns.CONVERT_MODE_OPTIONS.map((opt) => makeRadio('convertMode', opt, els.convertOptions));
    const tableRadios = named('tableMode');
    // "PDF’e çevrilecek dosya türleri": one box per kind; the table size under the tables
    const kindBoxes = ns.PDF_KINDS.map((k) => {
      const label = document.createElement('label');
      label.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.kind = k.key;
      input.checked = true;
      const text = document.createElement('span');
      text.textContent = k.title;
      if (k.hint) {
        const hint = document.createElement('span');
        hint.className = 'check-hint';
        hint.textContent = k.hint;
        text.append(hint);
      }
      label.append(input, text);
      els.pdfKindsList.append(label);
      return input;
    });
    const tableBox = kindBoxes.find((b) => b.dataset.kind === 'table');
    tableBox.closest('label').after(els.tableModeRow);
    const extractRadios = named('extractArchives');
    const duplicateRadios = named('mergeDuplicates');

    // Filled from the storage; nothing is written before that.
    let stored = null;
    // The settings on screen as they were put there (what the user changed is told from them).
    let shown = null;
    let lock = { shape: false, pace: false, settings: null };
    // The user's choice is kept while a mode that decides it on its own is selected.
    let keepOriginalsChoice = false;
    let location = { folder: '', consent: false, granted: true };

    const numberOrZero = (input) => {
      const n = Number.parseInt(input.value, 10);
      return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const checkedValue = (radios, fallback) => {
      const checked = radios.find((r) => r.checked);
      return checked ? checked.value : fallback;
    };
    const setChecked = (radios, value, fallback) => {
      const target = radios.find((r) => r.value === value) || radios.find((r) => r.value === fallback) || radios[0];
      target.checked = true;
    };

    function syncConvertControls() {
      els.saveCaseLogHint.textContent = location.folder
        ? 'Her indirmenin kaydı log.txt dosyasının sonuna eklenir; önceki kayıtlar korunur.'
        : 'Chrome indirme klasöründe var olan dosyaya ekleme yapılamadığı için her indirmenin kaydı ayrı dosyaya yazılır (log-YYYYAAGGSSDDss.txt).';
      const mode = checkedValue(convertRadios, defaults.convertMode);
      const merged = mode === 'document' || mode === 'pdfDocument' || mode === 'case';
      const box = els.keepOriginalsCheckbox;
      if (box.dataset.forced !== 'true') keepOriginalsChoice = box.checked;
      // Into Chrome's download folder the originals are always saved in every mode: Chrome writes them,
      // and the extension can neither hold them back nor read them there (PDFs are made on the
      // folder-sync page).
      const intoDownloads = mode !== 'none' && !location.folder;
      box.dataset.forced = mode === 'none' || intoDownloads ? 'true' : 'false';
      // "Olduğu gibi kaydet" keeps every original: shown ticked (and locked) so as not to mislead.
      box.checked = mode === 'none' || intoDownloads ? true : keepOriginalsChoice;
      box.disabled = box.dataset.forced === 'true' || lock.shape;
      // Only when the originals are not kept anyway
      els.keepVariantsRow.hidden = mode === 'none' || intoDownloads || box.checked;
      els.tableModeRow.hidden = !tableBox.checked;
      const noOriginals = merged && !intoDownloads && !box.checked;
      const hint = CONVERT_HINTS[intoDownloads ? 'downloads' : noOriginals ? 'mergedNoOriginals' : merged ? 'merged' : mode] || '';
      els.convertHint.textContent = mode === 'document' && !intoDownloads ? `${hint} ${CONVERT_HINTS.documentOnly}` : hint;
      els.convertHint.dataset.tone = noOriginals ? 'warn' : '';
    }

    function renderLayoutPreview() {
      const settings = {
        folderStructure: checkedValue(structureRadios, defaults.folderStructure),
        attachmentLayout: checkedValue(attachmentRadios, defaults.attachmentLayout),
        deduplicateRecentFolder: els.dedupRecentCheckbox.checked,
        rootFolderName: 'UYAP_Evraklar'
      };
      const items = sampleItems(true);
      const result = planItems(items, SAMPLE_CASE, settings, null);
      if (!result.stems) {
        els.layoutPreview.textContent = '';
        return;
      }
      // Paths are shown from the case folder on, as the files are saved.
      const paths = result.stems.map((stem, i) => finalizeRelativeFilename(stem, items[i].server, '').split('/').slice(1).join('/'));
      els.layoutPreview.textContent = drawTree(paths);
    }

    /** The settings as the form shows them; those without a field keep their stored value. */
    function collect() {
      return sanitizeSettings({
        ...(shown || {}),
        rootFolderName: els.rootFolderInput.value,
        maxConcurrency: Number.parseInt(els.concurrencySelect.value, 10),
        delayMs: Number.parseInt(els.delayInput.value, 10),
        skipCompleted: els.skipCompletedCheckbox.checked,
        folderStructure: checkedValue(structureRadios, defaults.folderStructure),
        attachmentLayout: checkedValue(attachmentRadios, defaults.attachmentLayout),
        deduplicateRecentFolder: els.dedupRecentCheckbox.checked,
        showInPageOverlay: els.showOverlayCheckbox.checked,
        pageRefresh: els.pageRefreshCheckbox.checked,
        saveCaseLog: els.saveCaseLogCheckbox.checked,
        openIndexAfterDownload: els.openIndexCheckbox.checked,
        convertMode: checkedValue(convertRadios, defaults.convertMode),
        keepOriginals: els.keepOriginalsCheckbox.dataset.forced === 'true' ? keepOriginalsChoice : els.keepOriginalsCheckbox.checked,
        keepVariantOriginals: els.keepVariantsCheckbox.checked,
        tableMode: checkedValue(tableRadios, defaults.tableMode),
        skipPdfKinds: kindBoxes.filter((b) => !b.checked).map((b) => b.dataset.kind),
        extractArchives: checkedValue(extractRadios, defaults.extractArchives),
        renumberUnmerged: els.renumberUnmergedCheckbox.checked,
        includeDataFiles: els.includeDataFilesCheckbox.checked,
        mergeDuplicates: checkedValue(duplicateRadios, defaults.mergeDuplicates),
        mergeInsertNew: els.insertNewCheckbox.checked,
        mergeRepeatNotes: els.repeatNotesCheckbox.checked,
        skipRepeatingArchives: els.skipRepeatingCheckbox.checked,
        mergeCoverDetails: els.coverDetailsCheckbox.checked,
        mergeKeepTogether: els.keepTogetherCheckbox.checked,
        mergeMaxPartMB: numberOrZero(els.maxPartMBInput),
        mergeMaxPartPages: numberOrZero(els.maxPartPagesInput)
      });
    }

    function fill(settings) {
      const s = sanitizeSettings(settings);
      shown = s;
      // A text being typed is left as it is.
      if (document.activeElement !== els.rootFolderInput) els.rootFolderInput.value = s.rootFolderName;
      if (document.activeElement !== els.delayInput) els.delayInput.value = String(s.delayMs);
      els.concurrencySelect.value = String(s.maxConcurrency);
      els.skipCompletedCheckbox.checked = s.skipCompleted;
      setChecked(structureRadios, s.folderStructure, defaults.folderStructure);
      setChecked(attachmentRadios, s.attachmentLayout, defaults.attachmentLayout);
      els.dedupRecentCheckbox.checked = s.deduplicateRecentFolder;
      els.showOverlayCheckbox.checked = s.showInPageOverlay;
      els.pageRefreshCheckbox.checked = s.pageRefresh;
      els.saveCaseLogCheckbox.checked = s.saveCaseLog;
      els.openIndexCheckbox.checked = s.openIndexAfterDownload;
      setChecked(convertRadios, s.convertMode, defaults.convertMode);
      els.keepOriginalsCheckbox.checked = s.keepOriginals;
      els.keepOriginalsCheckbox.dataset.forced = 'false';
      keepOriginalsChoice = s.keepOriginals;
      els.keepVariantsCheckbox.checked = s.keepVariantOriginals;
      setChecked(tableRadios, s.tableMode, defaults.tableMode);
      for (const b of kindBoxes) b.checked = !s.skipPdfKinds.includes(b.dataset.kind);
      setChecked(extractRadios, s.extractArchives, defaults.extractArchives);
      els.renumberUnmergedCheckbox.checked = s.renumberUnmerged;
      els.includeDataFilesCheckbox.checked = s.includeDataFiles;
      els.insertNewCheckbox.checked = s.mergeInsertNew;
      els.repeatNotesCheckbox.checked = s.mergeRepeatNotes;
      setChecked(duplicateRadios, s.mergeDuplicates, defaults.mergeDuplicates);
      els.skipRepeatingCheckbox.checked = s.skipRepeatingArchives;
      els.coverDetailsCheckbox.checked = s.mergeCoverDetails;
      els.keepTogetherCheckbox.checked = s.mergeKeepTogether;
      if (document.activeElement !== els.maxPartMBInput) els.maxPartMBInput.value = s.mergeMaxPartMB ? String(s.mergeMaxPartMB) : '';
      if (document.activeElement !== els.maxPartPagesInput) els.maxPartPagesInput.value = s.mergeMaxPartPages ? String(s.mergeMaxPartPages) : '';
      renderLayoutPreview();
      syncConvertControls();
    }

    /** The run's own settings while one goes on, the stored ones otherwise. */
    function refill() {
      const source = lock.settings || stored;
      if (!source) return;
      const s = sanitizeSettings(source);
      if (!shown || Object.keys(changedSettings(shown, s)).length) fill(s);
    }

    async function read() {
      const got = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
      return sanitizeSettings((got && got[STORAGE_KEYS.SETTINGS]) || {});
    }

    // Changes not yet in the storage, and the writing of them, one after another: choices made quickly
    // one after the other must not put each other back.
    let pending = {};
    let writing = Promise.resolve();
    async function writePending() {
      const change = pending;
      if (!Object.keys(change).length) return;
      await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: sanitizeSettings({ ...(await read()), ...change }) });
      const rest = { ...pending };
      for (const k of Object.keys(change)) if (rest[k] === change[k]) delete rest[k];
      pending = rest;
    }

    async function save() {
      if (!stored || !shown) return;
      const all = collect();
      const change = changedSettings(shown, all);
      if (!Object.keys(change).length) return;
      shown = all;
      if (lock.settings) lock.settings = { ...lock.settings, ...change };
      stored = sanitizeSettings({ ...stored, ...change });
      pending = { ...pending, ...change };
      writing = writing.then(writePending).catch(() => {});
      await writing;
      if (options.onChange) options.onChange(change, stored);
    }

    const shapeInputs = [
      els.rootFolderInput, els.skipCompletedCheckbox, els.dedupRecentCheckbox, els.saveCaseLogCheckbox,
      ...structureRadios, ...attachmentRadios, ...convertRadios,
      els.keepOriginalsCheckbox, els.keepVariantsCheckbox, els.renumberUnmergedCheckbox, els.includeDataFilesCheckbox,
      els.insertNewCheckbox, els.repeatNotesCheckbox, ...duplicateRadios, els.skipRepeatingCheckbox, els.coverDetailsCheckbox, els.keepTogetherCheckbox,
      els.maxPartMBInput, els.maxPartPagesInput, ...tableRadios, ...kindBoxes, ...extractRadios
    ];
    const paceInputs = [els.concurrencySelect, els.delayInput];
    const pageInputs = [els.showOverlayCheckbox, els.pageRefreshCheckbox, els.openIndexCheckbox];

    /**
     * @param {{ shape: boolean, pace: boolean, page?: boolean, settings?: object|null }} next shape:
     *   what decides the files; pace: how fast; page: the panel on the page and the session; settings:
     *   those of the run, shown instead of the stored ones
     */
    function setLock(next) {
      lock = { shape: Boolean(next.shape), pace: Boolean(next.pace), page: Boolean(next.page), settings: next.settings || null };
      refill();
      for (const input of shapeInputs) input.disabled = lock.shape;
      for (const input of paceInputs) input.disabled = lock.pace;
      for (const input of pageInputs) input.disabled = lock.page;
      els.changeLocationBtn.disabled = lock.shape;
      syncConvertControls();
    }

    /** Chrome's download folder was chosen knowingly on the "İndirme yeri" page. */
    async function chromeFolderConsented() {
      try {
        const got = await chrome.storage.local.get(STORAGE_KEYS.CHROME_FOLDER_CONSENT);
        const rec = got && got[STORAGE_KEYS.CHROME_FOLDER_CONSENT];
        return Boolean(rec && rec.confirmedAt);
      } catch {
        return false;
      }
    }

    async function refreshLocation() {
      const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
      const folder = rec && rec.handle ? rec.handle.name : '';
      const consent = folder ? false : await chromeFolderConsented();
      const granted = !folder || (await folderPermission(rec.handle, false).catch(() => 'denied')) === 'granted';
      location = { folder, consent, granted };
      els.locationText.textContent = folder || (consent ? 'Chrome indirme klasörü' : 'Seçilmedi');
      els.locationText.title = folder ? `Seçilen klasör: ${folder}` : '';
      els.locationWarning.hidden = granted;
      els.rootFolderField.hidden = Boolean(folder) || !consent;
      syncConvertControls();
      if (options.onLocation) options.onLocation(location);
      return location;
    }

    els.pageRefreshLabel.textContent = ns.PAGE_REFRESH.LABEL;
    els.pageRefreshHint.textContent = 'Kapalıyken UYAP oturumu sona erince işlem duraklar; portala yeniden giriş yapılıp “Devam et” ile sürdürülür. Açıkken uzun işlemlerde sayfa yaklaşık 10 dakikada bir yenilenir; bu, süren işlem yarıda kesilmesin diye portalın oturum zaman aşımını ertelemeye çalışır, oturumun sona ermesini kesin olarak önlemez. Açmak için bilgilendirme okunup onaylanır. Bu ayar yalnızca oturum süresi için yapılan yenilemeyi belirler. Kâtip davalara portalın sayfaları arasında geçerek ulaşır; bu geçişlerde (kuyrukta sıradaki davaya geçerken, dava listesi sorgulanırken, takip denetiminde) sayfa, ayar kapalıyken de yeniden yüklenir. Bu ayar kapalıyken de, indirme sürerken istenen kısa bir iş için sayfa yenilenebilir; iş bitince indirme kaldığı yerden sürer. Ayar açık da kapalı da olsa, portaldan “Güvenli Çıkış” yapılana kadar bilgisayarın başından ayrılmamak önerilir.';
    // Turned on only after the explanation is read and accepted (the notice writes the setting).
    els.pageRefreshCheckbox.addEventListener('change', async (e) => {
      if (!els.pageRefreshCheckbox.checked) return;
      e.stopImmediatePropagation();
      els.pageRefreshCheckbox.checked = false;
      if (!ns.createWatchNotice) return;
      if (!pageRefreshNotice) pageRefreshNotice = ns.createWatchNotice();
      await ns.pageRefreshUi.askConsent(pageRefreshNotice).catch(() => false);
    });
    let pageRefreshNotice = null;
    for (const input of [...shapeInputs, ...paceInputs, ...pageInputs]) input.addEventListener('change', save);
    for (const r of convertRadios) r.addEventListener('change', syncConvertControls);
    els.keepOriginalsCheckbox.addEventListener('change', syncConvertControls);
    tableBox.addEventListener('change', syncConvertControls);
    for (const input of [...structureRadios, ...attachmentRadios, els.dedupRecentCheckbox]) input.addEventListener('change', renderLayoutPreview);
    // Stored while it is typed: the popup may be closed before a "change" event comes.
    let rootTimer = null;
    els.rootFolderInput.addEventListener('input', () => {
      clearTimeout(rootTimer);
      rootTimer = setTimeout(save, 250);
    });
    els.changeLocationBtn.addEventListener('click', () => options.openFolderPage(false));
    els.renewLocationBtn.addEventListener('click', () => options.renewLocation());

    fill(defaults);
    shown = null;

    const ready = read().then((s) => {
      stored = s;
      refill();
    }).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      const change = area === 'local' ? changes[STORAGE_KEYS.SETTINGS] : null;
      if (!change || !change.newValue) return;
      stored = sanitizeSettings({ ...change.newValue, ...pending });
      refill();
    });

    return {
      ready,
      setLock,
      refreshLocation,
      /** Everything the form holds, or null while it has not been filled. */
      values: () => (stored && shown ? collect() : null),
      stored: () => stored,
      location: () => location
    };
  }

  const exported = { createSettingsForm, changedSettings, describeSettings, BLOCKS, POPUP_ORDER, PAGE_FIRST, PAGE_MORE, SECTIONS };
  ns.settingsForm = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
