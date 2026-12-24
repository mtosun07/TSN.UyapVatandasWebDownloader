(function initUyapConstants(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const { ADDRESS } = (ns.portal && ns.portal.definitions) || require('../portal/definitions.js');

  const DEFAULT_SETTINGS = Object.freeze({
    maxConcurrency: 1,
    delayMs: 600,
    skipCompleted: true,
    deduplicateRecentFolder: true,
    folderStructure: 'uyapTree',
    attachmentLayout: 'sideBySide',
    rootFolderName: 'UYAP_Evraklar',
    itemStartTimeoutMs: 35000,
    earlyEventDetectMs: 12000,
    confirmedPrimaryWaitMs: 30000,
    transferStallTimeoutMs: 45000,
    maxAutoRetries: 1,
    showInPageOverlay: true,
    // Page refresh (PAGE_REFRESH): off unless the user turns it on knowingly, after its explanation.
    // On: while a download, a queue or a watch check runs, the page is reloaded every
    // SESSION_REFRESH.INTERVAL_MS at a safe point and the case is opened again; this postpones the
    // portal's session timeout (30 minutes without a reload). Off: the page is never reloaded to that
    // end; when the session ends the run pauses until the user logs in again and presses “Devam et”.
    pageRefresh: false,
    // The log of a case is written into its folder as well: added to log.txt in the chosen folder,
    // a file of its own for every run in Chrome's download folder (session-log.js)
    saveCaseLog: true,
    // When a single case's download ends, its index (dizin.html) is opened on the extension's case
    // index page (chosen folder only; not in a queue)
    openIndexAfterDownload: true,
    // Conversion and merged PDFs (CONVERT_MODES). Off by default: files are saved as UYAP sends them.
    // When a mode is chosen, the originals that went into a PDF are not saved unless keepOriginals is
    // on; a file that could not be converted or merged is always saved. Only where Kâtip writes the
    // files itself (the chosen folder): in Chrome's download folder Chrome saves the originals and
    // the PDFs are made on the folder-sync page.
    convertMode: 'none',
    keepOriginals: false,
    // With keepOriginals off: the original of a UDF that holds different values for one field (the
    // PDF shows the first, as UYAP does) is saved as well
    keepVariantOriginals: false,
    // Spreadsheets in a PDF: 'fit' (fit to the page), 'actual' (actual size)
    tableMode: 'fit',
    // Kinds of files not turned into PDFs (PDF_KINDS keys): such a file is handled as one that cannot
    // be converted (its original is saved, a merged PDF has an information page). Spreadsheets are
    // left out by default: on a page they may not be readable, and their original is what is used.
    skipPdfKinds: ['table'],
    // Contents of archives written as separate files: 'off', 'unmerged' (only what could not go into
    // the PDF), 'all'
    extractArchives: 'off',
    // Attachments saved because they could not go into the merged PDF: numbered from ek-001
    renumberUnmerged: false,
    // An archive that only repeats the document's own files is not saved; a note takes its place
    skipRepeatingArchives: false,
    // XML, JSON, e-signatures, e-Yazışma packages … into PDFs as well (file-type.js nonContentKind)
    includeDataFiles: false,
    // Case merge: a document or file met again — MERGE_DUPLICATE_OPTIONS
    mergeDuplicates: 'all',
    // A case merged PDF whose originals are not in the folder: new documents are put into it, at their
    // place in time (off: it is left as it is)
    mergeInsertNew: true,
    // Bookmarks for what a merged PDF leaves out as a repeat ("… ile aynı", repeating archives)
    mergeRepeatNotes: false,
    // Merged PDFs: the parties and the details of the case on the cover; parts
    mergeCoverDetails: true,
    mergeKeepTogether: true,
    mergeMaxPartMB: 0,
    mergeMaxPartPages: 0
  });

  /**
   * Conversion modes (settings.convertMode):
   *  none      files are saved as UYAP sends them;
   *  pdf       every file that can be converted is saved as a PDF ("<name>.pdf");
   *  document  a document with attachments gets one PDF of the main document, its attachments and
   *            the contents of its archives ("<name>-birlesik.pdf");
   *  pdfDocument  both: a document with attachments as in "document", every other file as in "pdf";
   *  case      the whole case in one PDF (dava-dosyasi-birlesik.pdf), made on the merge page that
   *            opens when the download has finished.
   */
  const CONVERT_MODE_OPTIONS = Object.freeze([
    {
      value: 'none',
      title: 'Olduğu gibi kaydet',
      description: 'Evraklar UYAP’ın gönderdiği biçimde kaydedilir.'
    },
    {
      value: 'pdf',
      title: 'Her dosyayı PDF’e çevir',
      description: 'UDF, TIFF, görüntü, HTML, metin ve tablo dosyaları PDF olarak kaydedilir; arşivlerin içeriği arşivin adını taşıyan tek PDF’te toplanır.'
    },
    {
      value: 'document',
      title: 'Eki olan evrakları ekleriyle birleştir',
      description: 'Ana evrak, ekleri ve arşivlerin içeriği tek PDF’te birleştirilir (“…-birlesik.pdf”). Eki olmayan evraklar olduğu gibi kaydedilir.'
    },
    {
      value: 'pdfDocument',
      title: 'Her dosyayı PDF’e çevir ve eki olan evrakları ekleriyle birleştir',
      description: 'Eki olan evraklar ekleriyle tek PDF’te birleştirilir (“…-birlesik.pdf”); eki olmayan evrakların dosyaları PDF olarak kaydedilir.'
    },
    {
      value: 'case',
      title: 'Dava dosyasının tamamını birleştir',
      description: 'İndirme bitince dava dosyası birleşik PDF sayfası açılır; bütün evraklar zaman sırasıyla, kapak sayfasıyla tek PDF’te (gerekirse bölümler hâlinde) birleştirilir.'
    }
  ]);
  const CONVERT_MODES = Object.freeze(CONVERT_MODE_OPTIONS.map((o) => o.value));
  /** Modes that merge the documents that have attachments / that make PDF copies of files. */
  const mergesDocuments = (mode) => mode === 'document' || mode === 'pdfDocument';
  const convertsFiles = (mode) => mode === 'pdf' || mode === 'pdfDocument';
  const TABLE_MODES = Object.freeze(['fit', 'actual']);

  /**
   * "PDF’e çevrilecek dosya türleri": the kinds of files the extension can turn into PDFs (keys as in
   * file-type.js PDF_KIND_KEYS). title: the form; short: the log.
   */
  const PDF_KINDS = Object.freeze([
    { key: 'udf', title: 'UYAP belgeleri (UDF)', short: 'UYAP belgeleri' },
    { key: 'image', title: 'Fotoğraf ve görüntüler (JPEG, PNG, GIF, BMP, WebP)', short: 'fotoğraf ve görüntüler' },
    { key: 'tiff', title: 'Taranmış belgeler (TIFF, çok sayfalı dahil)', short: 'TIFF' },
    { key: 'table', title: 'Elektronik tablolar (XLSX, XLS, CSV)', short: 'elektronik tablolar', hint: 'Varsayılan olarak işaretsiz: geniş tablolar PDF sayfasında okunamayabilir; işaretsizken Excel dosyası olduğu gibi kaydedilir.' },
    { key: 'html', title: 'Web sayfaları (HTML)', short: 'web sayfaları' },
    { key: 'text', title: 'Düz metin (TXT)', short: 'düz metin' },
    { key: 'archive', title: 'Arşivlerin içeriği (ZIP)', short: 'arşivler' }
  ]);

  /** A list of PDF_KINDS keys, in their order; the old "tables: PDF’e ekleme" adds the tables. */
  function sanitizePdfKinds(list, withTables = false) {
    const given = new Set(Array.isArray(list) ? list : []);
    if (withTables) given.add('table');
    return PDF_KINDS.map((k) => k.key).filter((k) => given.has(k));
  }
  const EXTRACT_MODES = Object.freeze(['off', 'unmerged', 'all']);
  /** Case merge: where a document or file met again (same global evrak no or SHA-256) is kept. */
  const MERGE_DUPLICATE_OPTIONS = Object.freeze([
    { value: 'first', title: 'Bir kez, ilk geçtiği yerde' },
    { value: 'last', title: 'Bir kez, son geçtiği yerde' },
    { value: 'all', title: 'Her geçtiği yerde' }
  ]);
  const MERGE_DUPLICATES = Object.freeze(MERGE_DUPLICATE_OPTIONS.map((o) => o.value));
  /** Measured technical limits of one merged PDF (merged-pdf.js TECHNICAL_LIMITS). */
  const MERGE_PART_LIMITS = Object.freeze({ MB: 600, PAGES: 10000 });

  /**
   * Keeping the UYAP session alive during a long download (reload, find the case again, go on).
   * What the reloaded page needs is kept in the browser's session memory (chrome.storage.session:
   * never written to disk, cleared when the browser closes) until the download goes on.
   */
  const SESSION_REFRESH = Object.freeze({
    // Used only with the page refresh setting on (PAGE_REFRESH)
    INTERVAL_MS: 10 * 60 * 1000,
    // The kept record is used only by a page that loads within this time after it was kept.
    RECORD_TTL_MS: 15 * 60 * 1000,
    // Finding the case again may take this long before the download pauses and the user is asked.
    NAV_TIMEOUT_MS: 3 * 60 * 1000,
    STORAGE_PREFIX: 'katip_yenile_surdur_',
    // The test portal (tests/mock-uyap-portal.html) may shorten the interval with this attribute
    // on its <html> element; never below MIN_TEST_INTERVAL_MS.
    TEST_INTERVAL_ATTR: 'data-katip-test-yenileme-ms',
    MIN_TEST_INTERVAL_MS: 2000
  });

  // A document UYAP's document store did not give (or an empty error page, seen with it) is asked
  // again after these waits before it counts as failed. The test portal may shorten them.
  const STORAGE_RETRY = Object.freeze({
    WAITS_MS: Object.freeze([30000, 60000, 120000]),
    TEST_WAIT_ATTR: 'data-katip-test-depo-ms'
  });

  /**
   * Folder structure of the case folder, offered in two groups: the one that keeps the UYAP tree and
   * the ones that do not. Keys are stored in settings; titles/descriptions are shown in the settings.
   */
  const FOLDER_STRUCTURE_GROUPS = Object.freeze([
    {
      title: 'UYAP klasör yapısını koruyanlar',
      options: [
        {
          value: 'uyapTree',
          title: 'UYAP’taki klasör yapısı',
          description: 'Klasörler UYAP’taki gibi açılır: esas › evrak türü. “Tüm Evraklar” klasörü yalnızca yanında başka bir klasör (“Diğer Evraklar” ya da “Dosyaya Eklenen Son 20 Evrak”) oluştuğunda açılır.'
        }
      ]
    },
    {
      title: 'UYAP klasör yapısını korumayanlar',
      options: [
        {
          value: 'flat',
          title: 'Tüm evraklar dava klasöründe',
          description: 'Evrak türü ve esas klasörü açılmaz; bütün evraklar doğrudan dava klasörüne kaydedilir.'
        },
        {
          value: 'byEsas',
          title: 'Her esas için ayrı klasör',
          description: 'Dava klasöründe her esas için bir klasör açılır; evrak türü klasörü açılmaz.'
        }
      ]
    }
  ]);
  const FOLDER_STRUCTURE_VALUES = FOLDER_STRUCTURE_GROUPS.flatMap((g) => g.options.map((o) => o.value));

  /** Where attachments are placed; applies to every folder structure. */
  const ATTACHMENT_LAYOUT_OPTIONS = Object.freeze([
    {
      value: 'sideBySide',
      title: 'Ana evrakın yanında',
      description: 'Ana evrak ve ekleri aynı klasöre yan yana kaydedilir; ekler, ad sırasında ait oldukları evrakın hemen arkasında yer alır.'
    },
    {
      value: 'withAttachments',
      title: 'Eki olan evraklar kendi klasöründe',
      description: 'Eki olan her ana evrak, ekleriyle birlikte ayrı bir klasöre kaydedilir. Eki olmayan evraklar klasör açılmadan kaydedilir.'
    },
    {
      value: 'perDocument',
      title: 'Her ana evrak kendi klasöründe',
      description: 'Eki olsun olmasın her ana evrak için ayrı bir klasör açılır; ekler bu klasöre kaydedilir.'
    }
  ]);
  const ATTACHMENT_LAYOUT_VALUES = ATTACHMENT_LAYOUT_OPTIONS.map((o) => o.value);

  const STORAGE_KEYS = Object.freeze({
    SETTINGS: 'uyap_dl_settings_v1',
    COMPLETED_INDEX: 'uyap_dl_completed_hashes_v1',
    SESSION_CHECKPOINTS: 'uyap_dl_session_checkpoints_v1',
    AGREEMENT: 'katip_sozlesme_onayi',
    // Long-path decisions (shorter case folder name or shortened document types), per case
    NAMING_DECISIONS: 'katip_ad_kisaltma_kararlari_v1',
    // Documents listed when a case's last download or folder sync was completed (identities and the
    // time of that listing, per case): "new documents since the last download"
    KNOWN_DOCS: 'katip_bilinen_evraklar_v1',
    // The user chose Chrome's download folder knowingly, after the list of what it cannot do
    // ({ confirmedAt }). Without it and without a chosen folder no download starts.
    CHROME_FOLDER_CONSENT: 'katip_chrome_klasoru_onayi_v1',
    // Choices of the hearings page (period ahead, file kinds, reminder); no hearing is stored
    HEARING_PREFS: 'katip_durusma_tercihleri_v1',
    // Choices of the watch page (days between checks of a case taken in, reminder, desktop
    // notification); the list of watched cases is kept by shared/case-watch.js
    WATCH_PREFS: 'katip_takip_tercihleri_v2',
    // The same choices of earlier builds (minutes between turns); removed when the extension is updated
    OLD_WATCH_PREFS: 'katip_takip_tercihleri_v1',
    // The user turned the page refresh on after reading its explanation ({ at, text }: when, and the
    // version of the text accepted)
    PAGE_REFRESH_CONSENT: 'katip_sayfa_yenileme_onayi',
    // The explanation of the page refresh setting is to be shown once ({ pending, reason, wasOn }),
    // after the extension is installed or updated
    PAGE_REFRESH_INFO: 'katip_sayfa_yenileme_bilgisi',
    // Choices of the reminders: default time and snooze, desktop notification, title hidden in
    // it, Chrome closed, small window, the separate log file and how far it has been written
    REMINDER_PREFS: 'katip_hatirlatici_tercihleri_v1',
    // Kâtip's additions to the portal's pages (shared/portal-additions.js): “add” or “none”, and a
    // switch for each screen
    PORTAL_ADDITIONS: 'katip_portal_eklemeleri_v1'
  });

  /*
   * The page refresh setting (settings.pageRefresh). Off by default; turned on only with the user's
   * explicit consent after the explanation below. The texts are shown on the pages of the extension
   * and in the UYAP tab; none of them recommends either choice.
   */
  const PAGE_REFRESH = Object.freeze({
    TITLE: 'Sayfa yenileme',
    LABEL: 'Uzun işlemlerde sayfayı gerektiğinde yenile',
    TEXT_VERSION: 1,
    // Both choices, told once after installing or updating
    INFO: 'Kâtip’in ayarlarında “Sayfa yenileme” adlı bir seçenek vardır; şu anda kapalıdır.\n\n' +
      'Kapalıyken: Kâtip, UYAP sayfasını oturum süresini uzatmak için yenilemez. UYAP oturumu, sayfa yenilenmeden geçen yaklaşık 30 dakikanın sonunda sona erer; ' +
      'bu sırada süren uzun bir indirme, dava kuyruğu ya da takip denetimi duraklar ve portala yeniden giriş yapıldıktan sonra eklentide “Devam et” ile kaldığı yerden sürer.\n\n' +
      'Açıkken: uzun işlemlerde sayfa yaklaşık 10 dakikada bir, işlem güvenli bir noktadayken yenilenir ve dava dosyası yeniden açılır; böylece portalın oturum zaman aşımı işlem süresince ertelenmeye çalışılır; oturumun sona ermesi yine de kesin olarak önlenemez. ' +
      'Açılmadan önce ayrıca bilgilendirme yapılır ve onay istenir.\n\n' +
      'İki durumda da, kendi güvenliğiniz için, portaldan “Güvenli Çıkış” yapana kadar bilgisayarın başından ayrılmamanız önerilir.',
    WAS_ON: 'Bu seçeneğin önceki sürümdeki karşılığı varsayılan olarak açıktı; bu sürümle kapatıldı ve ancak bilgilendirme okunup onaylanarak açılabilir.',
    // Before turning it on (explicit consent)
    CONSENT: 'Sayfa yenileme açıkken, uzun süren indirme, dava kuyruğu ve takip denetimi sırasında UYAP sayfası yaklaşık 10 dakikada bir, işlem güvenli bir noktadayken yenilenir; dava dosyası yeniden açılır ve işlem kaldığı yerden sürer.\n\n' +
      'Ne anlama gelir: UYAP oturumu, sayfa yenilenmeden geçen yaklaşık 30 dakikanın sonunda kendiliğinden sona erer. Sayfanın yenilenmesi, süren işlem yarıda kesilmesin diye bu zaman aşımını işlem süresince ertelemeye çalışır; oturumun sona ermesini kesin olarak önlemez (oturum yine sona ererse işlem duraklar ve yeniden giriş gerekir). Oturum, siz bilgisayarın başında olmasanız da işlem bitene kadar açık kalabilir.\n\n' +
      'Hukuki yönden: oturum zaman aşımı, portalın erişim güvenliği için koyduğu bir sınırdır. Yenileme, sizin başlattığınız işlem için, sizin oturumunuzla ve sizin adınıza yapılır. ' +
      'Bu ayarın portalın kullanım koşulları ve bilişim sistemlerine ilişkin mevzuat (5237 sayılı Türk Ceza Kanunu’nun bilişim alanındaki suçlara ilişkin hükümleri dahil) bakımından değerlendirilmesi ve kullanılmasından doğabilecek bütün sonuçlar size aittir (Kullanıcı sözleşmesi Madde 6 ve 7).\n\n' +
      'Oturum açıkken bilgisayarın başından ayrılırsanız portaldaki bilgilerinize başkaları erişebilir; kendi güvenliğiniz için, ayar açık da kapalı da olsa, portaldan “Güvenli Çıkış” yapana kadar bilgisayarın başından ayrılmamanız önerilir.',
    CONSENT_CHECK: 'Okudum; sayfa yenilemenin ne anlama geldiğini ve sorumluluğun bana ait olduğunu kabul ediyorum.',
    CONSENT_BUTTON: 'Sayfa yenilemeyi aç',
    // Before a long work while it is off
    OFF_WARNING: 'Sayfa yenileme ayarı kapalı. İşlem sürerken UYAP oturumu sona ererse portala yeniden giriş yapmanız ve işlemin sürmesi için eklentide “Devam et” düğmesine basmanız gerekecek. Kendi güvenliğiniz için, portaldan “Güvenli Çıkış” yapana kadar bilgisayarın başından ayrılmamanız önerilir.'
  });

  // A list as long as the portal's limit whose rest could not be read: told as a warning
  const LIST_LIMIT_WARNING = '1.000 dava dosyası listelendi; dahası olabilir, eklenti devamını göremiyor.';

  const LIMITS = Object.freeze({
    MAX_STORED_CASES: 60,
    MAX_HASHES_PER_CASE: 20000,
    MAX_RECENT_LOGS: 200,
    // The whole log of the page's runs (oldest first), kept in memory only; past this the oldest
    // lines are dropped and counted.
    MAX_FULL_LOG: 100000,
    MAX_FAILED_REPORT_ITEMS: 2000,
    MAX_RELATIVE_PATH_LENGTH: 230,
    MAX_ROOT_FOLDER_LENGTH: 36,
    MAX_STORED_NAMING_DECISIONS: 60,
    // Cases of one hiding work (hide or show again); more are refused, never left out silently
    MAX_HIDE_ITEMS: 200,
    PORT_HEARTBEAT_MS: 18000,
    MAX_ERROR_HTML_BYTES: 1200
  });

  const PORT_NAMES = Object.freeze({
    CONTENT_SESSION: 'uyap-dl-content-session',
    POPUP_STREAM: 'uyap-dl-popup-stream'
  });

  const MSG = Object.freeze({
    // Popup <-> Background / Content
    ENSURE_CONTENT_READY: 'ENSURE_CONTENT_READY',
    GET_STATE: 'GET_STATE',
    // A Kâtip page asks whether the portal of this tab is logged in (the menu of the shell)
    PORTAL_SESSION: 'PORTAL_SESSION',
    // UYAP tab → background: new lines of the log of this browser session (shared/session-log.js)
    APPEND_LOG: 'APPEND_LOG',
    // … → background: the log lines of a case are written into its folder (saveCaseLog)
    SAVE_CASE_LOG: 'SAVE_CASE_LOG',
    // Extension's pages → background: lines of the log and the cases in it (kept sealed; shared/session-log.js)
    LOG_READ: 'LOG_READ',
    SCAN_CURRENT_PAGE: 'SCAN_CURRENT_PAGE',
    SCAN_ALL_PAGES: 'SCAN_ALL_PAGES',
    ACTIVATE_EVRAK_TAB: 'ACTIVATE_EVRAK_TAB',
    START_BATCH: 'START_BATCH',
    PAUSE_BATCH: 'PAUSE_BATCH',
    RESUME_BATCH: 'RESUME_BATCH',
    STOP_BATCH: 'STOP_BATCH',
    RETRY_FAILED: 'RETRY_FAILED',
    UPDATE_SETTINGS: 'UPDATE_SETTINGS',
    CLEAR_CASE_HISTORY: 'CLEAR_CASE_HISTORY',
    BUILD_SYNC_MANIFEST: 'BUILD_SYNC_MANIFEST',
    FOLDER_SYNC_APPLIED: 'FOLDER_SYNC_APPLIED',
    CANCEL_SCAN: 'CANCEL_SCAN',
    RESOLVE_NAMING: 'RESOLVE_NAMING',
    // Popup -> UYAP tab: the answer to the check before the download of a case without a history
    RESOLVE_PRECHECK: 'RESOLVE_PRECHECK',
    STATE_PUSH: 'STATE_PUSH',

    // Content <-> Background Download Coordinator
    PREPARE_MAIN_BRIDGE: 'PREPARE_MAIN_BRIDGE',
    REGISTER_PENDING_DOWNLOAD: 'REGISTER_PENDING_DOWNLOAD',
    CANCEL_PENDING_DOWNLOAD: 'CANCEL_PENDING_DOWNLOAD',
    TRIGGER_FALLBACK_DOWNLOAD: 'TRIGGER_FALLBACK_DOWNLOAD',
    QUERY_COMPLETED_HASHES: 'QUERY_COMPLETED_HASHES',
    MARK_HASH_COMPLETED: 'MARK_HASH_COMPLETED',
    MARK_HASHES_BULK_COMPLETED: 'MARK_HASHES_BULK_COMPLETED',
    SAVE_SESSION_CHECKPOINT: 'SAVE_SESSION_CHECKPOINT',
    GET_SESSION_CHECKPOINT: 'GET_SESSION_CHECKPOINT',
    CLEAR_SESSION_CHECKPOINT: 'CLEAR_SESSION_CHECKPOINT',
    SET_BADGE_STATE: 'SET_BADGE_STATE',
    DOWNLOAD_EVENT: 'DOWNLOAD_EVENT',
    HEARTBEAT: 'HEARTBEAT',

    // Background-driven timer: waits of the UYAP tab are ended by the service worker, so Chrome's
    // throttling of hidden tabs does not slow a running job down.
    WAKE_REQUEST: 'WAKE_REQUEST',
    WAKE: 'WAKE',

    // Direct writing into a folder chosen by the user (offscreen writer document)
    ENSURE_WRITER: 'ENSURE_WRITER',
    WRITER_STATUS: 'WRITER_STATUS',
    // A page of Kâtip → background: a folder's permission was given (shared/folder-places.js): what waited
    // for it is written. Background → pages: the folders are looked at again.
    FOLDERS_RENEWED: 'FOLDERS_RENEWED',
    FOLDERS_CHANGED: 'FOLDERS_CHANGED',

    // Post-processing after a finished download (runs in the writer document)
    RUN_POSTPROCESS: 'RUN_POSTPROCESS',
    SAVE_GENERATED_DOWNLOAD: 'SAVE_GENERATED_DOWNLOAD',

    // Keeping the session alive: the tab keeps what the reloaded page needs and is reloaded; the
    // reloaded page takes it back; it is cleared once the download goes on (or ends).
    SAVE_REFRESH_RECORD: 'SAVE_REFRESH_RECORD',
    TAKE_REFRESH_RECORD: 'TAKE_REFRESH_RECORD',
    CLEAR_REFRESH_RECORD: 'CLEAR_REFRESH_RECORD',
    // Selective download and new documents
    BUILD_SELECTION_LIST: 'BUILD_SELECTION_LIST',
    GET_KNOWN_DOCS: 'GET_KNOWN_DOCS',
    GET_KNOWN_TIMES: 'GET_KNOWN_TIMES',
    SAVE_KNOWN_DOCS: 'SAVE_KNOWN_DOCS',
    // A downloaded document's file was found deleted: the open case's counts are read again
    DOWNLOAD_HISTORY_CHANGED: 'DOWNLOAD_HISTORY_CHANGED',
    // Merged PDFs: what the case merge page needs from the tab; archives past the automatic
    // limits processed after the user's approval ("Yine de işle"); the merge page opened at the end
    // of a run in the "case" mode
    GET_MERGE_JOB: 'GET_MERGE_JOB',
    APPROVE_ARCHIVES: 'APPROVE_ARCHIVES',
    OPEN_MERGE_PAGE: 'OPEN_MERGE_PAGE',
    // Originals waiting for their merged PDF (held-originals.js) written into their folder
    FLUSH_HELD: 'FLUSH_HELD',
    // Queue of cases (shared/case-queue.js). Queue page → UYAP tab: the result list on
    // screen, start, go on, try again, and leave the case under way (skip it, or put it at the end).
    READ_CASE_LIST: 'READ_CASE_LIST',
    QUEUE_START: 'QUEUE_START',
    QUEUE_RESUME: 'QUEUE_RESUME',
    QUEUE_RETRY: 'QUEUE_RETRY',
    QUEUE_LEAVE_CASE: 'QUEUE_LEAVE_CASE',
    // UYAP tab, queue page, merge page → background: the queue’s record and every change of it;
    // reload of the UYAP tab before the next case
    GET_QUEUE: 'GET_QUEUE',
    QUEUE_ACTION: 'QUEUE_ACTION',
    QUEUE_RELOAD: 'QUEUE_RELOAD',
    // UYAP tab → queue page: what could not be saved of a finished case (shown, not stored)
    QUEUE_CASE_REPORT: 'QUEUE_CASE_REPORT',
    // Popup → queue page already open: the UYAP tab to read the list from
    QUEUE_PAGE_TAB: 'QUEUE_PAGE_TAB',
    // Hearings. Hearings page → UYAP tab: query Duruşma Sorgulama for a period (after the
    // user's approval on the page), stop, how far it is and what it found. Hearings page →
    // background: a file of hearings saved in Chrome's download folder.
    HEARINGS_STEP: 'HEARINGS_STEP',
    HEARINGS_STOP: 'HEARINGS_STOP',
    HEARINGS_LOG: 'HEARINGS_LOG',
    SAVE_HEARINGS_FILE: 'SAVE_HEARINGS_FILE',
    // The last finished reading of the hearings, kept sealed by the background (op: get, save, forget)
    HEARINGS_KEPT: 'HEARINGS_KEPT',
    // Watch page → background: a file of the list of cases saved in Chrome's download folder
    SAVE_CASE_LIST_FILE: 'SAVE_CASE_LIST_FILE',
    // Watching cases for new documents (shared/case-watch.js). Any page → background: the
    // list, the check under way and every change of them; the due cases recalled (“Takip sürelerini
    // denetle”) or the reminder answered; a check started in a portal tab (“Şimdi denetle”); the
    // watched cases with new documents downloaded by a queue (“Yenileri indir”). UYAP tab →
    // background: a logged-in portal page was loaded (or the session was seen to end). Popup → UYAP
    // tab: the open case is taken into the watch and checked. Background → UYAP tab: a check is to
    // start; the check was changed elsewhere.
    GET_WATCH: 'GET_WATCH',
    WATCH_ACTION: 'WATCH_ACTION',
    WATCH_REMIND: 'WATCH_REMIND',
    WATCH_CHECK_NOW: 'WATCH_CHECK_NOW',
    // The list of cases: its rows from the UYAP tab, the end of a reading, the user's choices
    CASE_LIST_ACTION: 'CASE_LIST_ACTION',
    WATCH_DOWNLOAD_NEW: 'WATCH_DOWNLOAD_NEW',
    WATCH_DONE: 'WATCH_DONE',
    // UYAP tab -> background: the session ended and the work paused (desktop notification, if allowed)
    SESSION_ENDED_NOTICE: 'SESSION_ENDED_NOTICE',
    WATCH_PORTAL: 'WATCH_PORTAL',
    WATCH_OPEN_CASE: 'WATCH_OPEN_CASE',
    WATCH_CHECK: 'WATCH_CHECK',
    WATCH_CHANGED: 'WATCH_CHANGED',
    // Background -> UYAP tab: the time of day of the watch came; a logged-in page asks once
    WATCH_TIME: 'WATCH_TIME',
    // The encrypted records, kept by the background only (the device key is in the
    // extension's IndexedDB, which the UYAP tab cannot reach). UYAP tab -> background: the long-path
    // decision of a case (get/set/clear); a case was downloaded or synced; whether a case has a
    // download history. Pages -> background: the downloaded cases; their history removed; the case
    // index page opened; a case opened in the UYAP tab for a folder sync (background -> UYAP tab).
    NAMING_DECISION: 'NAMING_DECISION',
    CASE_DOWNLOADED: 'CASE_DOWNLOADED',
    CASE_RECORD_GET: 'CASE_RECORD_GET',
    CASES_LIST: 'CASES_LIST',
    CASES_REMOVE: 'CASES_REMOVE',
    // Notes, kept by the background only (shared/notes.js). Pages -> background: the notes
    // (all or of one case); a note saved or deleted; the counts per case and document; the cases a
    // note can be bound to. Background -> pages: the notes changed.
    NOTES_LIST: 'NOTES_LIST',
    NOTE_SAVE: 'NOTE_SAVE',
    NOTE_DELETE: 'NOTE_DELETE',
    NOTES_COUNT: 'NOTES_COUNT',
    NOTES_CASES: 'NOTES_CASES',
    NOTES_CHANGED: 'NOTES_CHANGED',
    // Reminders, kept by the background only (shared/reminders.js). Pages -> background: the
    // reminders; the counts; a reminder saved, answered (done, snooze, skip, stop, restart) or
    // deleted; the log (in pages); the separate log file written now. Background -> pages: changed.
    REMINDERS_LIST: 'REMINDERS_LIST',
    REMINDERS_COUNT: 'REMINDERS_COUNT',
    REMINDER_SAVE: 'REMINDER_SAVE',
    REMINDER_ACT: 'REMINDER_ACT',
    REMINDER_DELETE: 'REMINDER_DELETE',
    REMINDERS_LOG: 'REMINDERS_LOG',
    REMINDER_LOG_FILE: 'REMINDER_LOG_FILE',
    REMINDERS_LOG_CLEAR: 'REMINDERS_LOG_CLEAR',
    REMINDERS_CHANGED: 'REMINDERS_CHANGED',
    // Backup and restore (shared/backup.js), done by the background only. Pages -> background:
    // what there is to back up (and the automatic backup's state); a backup (manual or the safety
    // backup before a restore); a backup file opened for its preview; a restore; the automatic
    // backup's choices; the automatic backup now. Background -> pages: changed.
    BACKUP_SUMMARY: 'BACKUP_SUMMARY',
    BACKUP_CREATE: 'BACKUP_CREATE',
    BACKUP_SAVED: 'BACKUP_SAVED',
    BACKUP_PREVIEW: 'BACKUP_PREVIEW',
    BACKUP_RESTORE: 'BACKUP_RESTORE',
    BACKUP_AUTO_SET: 'BACKUP_AUTO_SET',
    BACKUP_AUTO_NOW: 'BACKUP_AUTO_NOW',
    BACKUP_CHANGED: 'BACKUP_CHANGED',
    OPEN_INDEX_PAGE: 'OPEN_INDEX_PAGE',
    CASE_OPEN_FOR_SYNC: 'CASE_OPEN_FOR_SYNC',
    OPEN_CASE_FOR_SYNC: 'OPEN_CASE_FOR_SYNC',
    // UYAP tab -> background: a step of opening the case for a folder sync (begin/done/fail); the
    // way is kept over the page reloads the portal's menu makes
    SYNC_OPEN_STEP: 'SYNC_OPEN_STEP',
    // UYAP tab running a check -> background: the cases its query and esas no search did not find
    // leave the watch ({ rows }: the hidden cases the portal lists, or null when not read)
    WATCH_GONE: 'WATCH_GONE',
    // Extension pages -> background: the notes of cases taken out of the watch were seen
    WATCH_REMOVED_SEEN: 'WATCH_REMOVED_SEEN',
    // Extension pages -> background: hide cases, show hidden ones again, or read the list of hidden
    // cases, in a logged-in UYAP tab (each case was agreed to on the page); the state of that work
    HIDE_JOB_START: 'HIDE_JOB_START',
    HIDE_JOB_GET: 'HIDE_JOB_GET',
    HIDE_JOB_CONSENT: 'HIDE_JOB_CONSENT',
    // Background -> UYAP tab: go on with that work; UYAP tab -> background: a step of it
    // (begin/item/fail), kept over the page reloads the portal's menu makes
    HIDE_JOB_RUN: 'HIDE_JOB_RUN',
    HIDE_JOB_STEP: 'HIDE_JOB_STEP',
    // UYAP tab -> background: whether a work goes on or waits in any UYAP tab (nothing is begun or asked
    // about by itself then)
    PORTAL_BUSY: 'PORTAL_BUSY',
    // The line of the works (shared/work-order.js). UYAP tab -> background: a work is asked for; a page was
    // loaded (whose turn is it); a step of a work given the turn. Background -> UYAP tab: the work whose
    // turn came is to be begun there. Extension pages -> background: how a page's own waiting work stands
    WORK_ASK: 'WORK_ASK',
    WORK_TURN: 'WORK_TURN',
    WORK_STEP: 'WORK_STEP',
    WORK_RUN: 'WORK_RUN',
    // A UYAP tab asks whether it is to give way now ({ yield }); told to a tab whose paused run is to give its page up
    WORK_YIELD: 'WORK_YIELD',
    WORK_TICKET: 'WORK_TICKET',
    // The line of works that stopped is gone on with, or left for later
    WORK_RELEASE: 'WORK_RELEASE',
    // To a UYAP tab: the page is free for the question about the line that stopped
    WORK_OFFER: 'WORK_OFFER',
    // Extension pages -> background: the works in the UYAP tabs (shared/work-order.js) with the names of
    // their cases; a line told on a page, for the list of what was told; an ended work taken off the
    // list; the hiding work cancelled, or a waiting work taken out of the line. Page -> hearings page: its query is stopped from another page
    WORK_GET: 'WORK_GET',
    WORK_NOTE: 'WORK_NOTE',
    WORK_DISMISS: 'WORK_DISMISS',
    WORK_CANCEL: 'WORK_CANCEL',
    WORK_STOP_HEARINGS: 'WORK_STOP_HEARINGS',
    // Extension pages -> background: the state of the look for a new version, its preference, a look now
    UPDATE_STATE: 'UPDATE_STATE',
    UPDATE_PREF: 'UPDATE_PREF',
    UPDATE_CHECK: 'UPDATE_CHECK',
    // Extension pages -> background: whether the agreement was accepted (src/ui/agreement-gate.js,
    // which names this value itself: it runs before this file is loaded)
    AGREEMENT_STATE: 'AGREEMENT_STATE',
    // Kâtip's additions to the portal. UYAP tab -> background: a page of Kâtip opened (one of the
    // menu's, with a case or a new note/reminder at most); the counts an addition shows (numbers,
    // states and dates only: no title, no text)
    PORTAL_OPEN_PAGE: 'PORTAL_OPEN_PAGE',
    PORTAL_COUNTS: 'PORTAL_COUNTS',
    // Kâtip's tabs in the case window (case-tab page in a frame) -> its UYAP tab: the case open there
    // (title and digest); UYAP tab -> that frame: a note or reminder of one document is to be written
    CASE_TAB_CASE: 'CASE_TAB_CASE',
    CASE_TAB_ACTION: 'CASE_TAB_ACTION',
    // The activity log, the Kâtip password, resetting, the diagnostics file. Extension pages and
    // UYAP tabs -> background: a line for the log (only kinds of the catalog; never typed text).
    // Extension pages -> background: the log's state; on/off; the reading page's password check, its
    // records and keyring; the chain checked; old segments moved to the current password; the folder
    // copy on/off and written now. The password: its state, set, changed, forgotten, checked. Resetting:
    // what it would do, and doing it. The diagnostics file's text. Background -> pages: the log or the
    // password changed; everything was reset (the pages go back to the agreement).
    ACTIVITY_EVENT: 'ACTIVITY_EVENT',
    ACTIVITY_INFO: 'ACTIVITY_INFO',
    ACTIVITY_SET: 'ACTIVITY_SET',
    ACTIVITY_UNLOCK: 'ACTIVITY_UNLOCK',
    ACTIVITY_RECORDS: 'ACTIVITY_RECORDS',
    ACTIVITY_KEYRING: 'ACTIVITY_KEYRING',
    ACTIVITY_VERIFY: 'ACTIVITY_VERIFY',
    ACTIVITY_MOVE: 'ACTIVITY_MOVE',
    ACTIVITY_FOLDER: 'ACTIVITY_FOLDER',
    ACTIVITY_CHANGED: 'ACTIVITY_CHANGED',
    PASSWORD_STATE: 'PASSWORD_STATE',
    PASSWORD_SET: 'PASSWORD_SET',
    PASSWORD_CHANGE: 'PASSWORD_CHANGE',
    PASSWORD_FORGOT: 'PASSWORD_FORGOT',
    PASSWORD_CHECK: 'PASSWORD_CHECK',
    RESET_INFO: 'RESET_INFO',
    RESET_ALL: 'RESET_ALL',
    KATIP_RESET: 'KATIP_RESET',
    DIAGNOSTICS: 'DIAGNOSTICS'
  });

  const RUN_STATUS = Object.freeze({
    IDLE: 'IDLE',
    SCANNING: 'SCANNING',
    RUNNING: 'RUNNING',
    PAUSED: 'PAUSED',
    // Paths too long: the run waits until the user chooses how names are shortened
    AWAITING_DECISION: 'AWAITING_DECISION',
    STOPPING: 'STOPPING',
    COMPLETED: 'COMPLETED',
    COMPLETED_WITH_ERRORS: 'COMPLETED_WITH_ERRORS',
    STOPPED: 'STOPPED',
    ERROR: 'ERROR'
  });

  const PORTAL_STATUS = Object.freeze({
    READY: 'READY',
    EMPTY_CASE: 'EMPTY_CASE',
    EVRAK_TAB_INACTIVE: 'EVRAK_TAB_INACTIVE',
    // The portal hides the Evrak tab of this case: the user may not see its documents there
    EVRAK_TAB_NOT_SHOWN: 'EVRAK_TAB_NOT_SHOWN',
    PORTAL_BUSY: 'PORTAL_BUSY',
    NO_CASE_OPEN: 'NO_CASE_OPEN',
    UNEXPECTED_DOM: 'UNEXPECTED_DOM',
    UNSUPPORTED_TAB: 'UNSUPPORTED_TAB'
  });

  const DOWNLOAD_MODE = Object.freeze({
    PRIMARY_EVENTS: 'PRIMARY_EVENTS',
    FALLBACK_API_DOWNLOAD: 'FALLBACK_API_DOWNLOAD',
    FALLBACK_ANCHOR_SAVE: 'FALLBACK_ANCHOR_SAVE',
    DIRECT_WRITE: 'DIRECT_WRITE'
  });

  /**
   * Post-processing steps run for the case folder at the end of every download and folder sync
   * (src/writer/case-index-steps.js): the case index (dizin.html, dizin.csv) and the integrity
   * report (butunluk-raporu.txt); before them, by the conversion mode, the PDF copies of the files
   * that do not have one yet (src/writer/udf-pdf-step.js) or the merged PDFs of the documents
   * (src/writer/merged-pdf-steps.js). The case merged PDF is made on the merge page (src/merge/).
   */
  const CASE_OUTPUT_STEPS = Object.freeze({
    PDF_COPY: 'pdf-copy',
    DOCUMENT_MERGED: 'document-merged-pdf',
    CASE_MERGED: 'case-merged-pdf',
    CASE_MERGED_CHECK: 'case-merged-check',
    INDEX: 'case-index',
    REPORT: 'integrity-report'
  });

  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    // Portal load principle (CONTRIBUTING.md): at most 3 documents at a time and at least 200 ms
    // between two of them keep the requests at the pace of a person using the portal. These bounds
    // are chosen on purpose and are not to be loosened; SOZLESME 6.3 refers to them.
    const maxConcurrency = Math.min(3, Math.max(1, Number.parseInt(src.maxConcurrency, 10) || DEFAULT_SETTINGS.maxConcurrency));
    const delayMs = Math.min(10000, Math.max(200, Number.parseInt(src.delayMs, 10) || DEFAULT_SETTINGS.delayMs));
    // A missing or unreadable value means the default (one automatic retry), never "no retry".
    const retriesRaw = Number.parseInt(src.maxAutoRetries, 10);
    const maxAutoRetries = Math.min(3, Math.max(0, Number.isFinite(retriesRaw) ? retriesRaw : DEFAULT_SETTINGS.maxAutoRetries));
    const rootFolderName = typeof src.rootFolderName === 'string' && src.rootFolderName.trim()
      ? src.rootFolderName.trim().slice(0, 36)
      : DEFAULT_SETTINGS.rootFolderName;

    return {
      maxConcurrency,
      delayMs,
      skipCompleted: src.skipCompleted !== false,
      deduplicateRecentFolder: src.deduplicateRecentFolder !== false,
      folderStructure: FOLDER_STRUCTURE_VALUES.includes(src.folderStructure) ? src.folderStructure : DEFAULT_SETTINGS.folderStructure,
      attachmentLayout: ATTACHMENT_LAYOUT_VALUES.includes(src.attachmentLayout) ? src.attachmentLayout : DEFAULT_SETTINGS.attachmentLayout,
      rootFolderName,
      itemStartTimeoutMs: Math.max(10000, Number.parseInt(src.itemStartTimeoutMs, 10) || DEFAULT_SETTINGS.itemStartTimeoutMs),
      earlyEventDetectMs: Math.max(2000, Number.parseInt(src.earlyEventDetectMs, 10) || DEFAULT_SETTINGS.earlyEventDetectMs),
      confirmedPrimaryWaitMs: Math.max(10000, Number.parseInt(src.confirmedPrimaryWaitMs, 10) || DEFAULT_SETTINGS.confirmedPrimaryWaitMs),
      transferStallTimeoutMs: DEFAULT_SETTINGS.transferStallTimeoutMs,
      maxAutoRetries,
      showInPageOverlay: src.showInPageOverlay !== false,
      // Only a value the user set knowingly turns it on: “keepSessionAlive” of earlier versions
      // (on by default) is not carried over (PAGE_REFRESH).
      pageRefresh: src.pageRefresh === true,
      saveCaseLog: src.saveCaseLog !== false,
      openIndexAfterDownload: src.openIndexAfterDownload !== false,
      ...sanitizeConvertSettings(src)
    };
  }

  /**
   * After the extension is installed or updated: the page refresh setting of earlier versions
   * (“keepSessionAlive”, on by default) is not kept; the setting starts off and the user is told
   * once (PAGE_REFRESH.INFO). Gives { settings } to store (null: nothing to change) and { info }
   * to store under STORAGE_KEYS.PAGE_REFRESH_INFO (null: nothing to tell).
   * @param {object|undefined} stored  the stored settings
   * @param {string} reason  chrome.runtime.onInstalled reason ('install', 'update', …)
   */
  function pageRefreshMigration(stored, reason) {
    const had = Boolean(stored && typeof stored === 'object');
    if (reason === 'install') return { settings: null, info: { pending: true, reason: 'install', wasOn: false } };
    if (reason !== 'update' || (had && 'pageRefresh' in stored)) return { settings: null, info: null };
    if (!had) return { settings: null, info: { pending: true, reason: 'update', wasOn: false } };
    // Builds before this one stored the old setting explicitly (on by default); 1.1.0 had none.
    const wasOn = had && stored.keepSessionAlive === true;
    const settings = { ...stored, pageRefresh: false };
    delete settings.keepSessionAlive;
    return { settings, info: { pending: true, reason: 'update', wasOn } };
  }

  /**
   * Conversion and merged-PDF settings. Settings stored before the modes existed ("PDF copy of UDF
   * documents": udfPdfCopy, udfKeepOriginal) are carried over to the "pdf" mode.
   */
  function sanitizeConvertSettings(src) {
    const intIn = (v, max) => {
      const n = Number.parseInt(v, 10);
      return Number.isFinite(n) && n >= 1 ? Math.min(max, n) : 0;
    };
    let convertMode = CONVERT_MODES.includes(src.convertMode) ? src.convertMode : '';
    let keepOriginals = src.keepOriginals === true;
    if (!convertMode) {
      convertMode = src.udfPdfCopy === true ? 'pdf' : DEFAULT_SETTINGS.convertMode;
      if (src.keepOriginals === undefined) keepOriginals = src.udfPdfCopy === true && src.udfKeepOriginal === true;
    }
    return {
      convertMode,
      keepOriginals,
      keepVariantOriginals: src.keepVariantOriginals === true,
      tableMode: TABLE_MODES.includes(src.tableMode) ? src.tableMode : DEFAULT_SETTINGS.tableMode,
      // "Elektronik tablolar: PDF’e ekleme" of earlier versions is the tables left unticked.
      skipPdfKinds: sanitizePdfKinds(Array.isArray(src.skipPdfKinds) ? src.skipPdfKinds : DEFAULT_SETTINGS.skipPdfKinds, src.tableMode === 'none'),
      extractArchives: EXTRACT_MODES.includes(src.extractArchives) ? src.extractArchives : DEFAULT_SETTINGS.extractArchives,
      renumberUnmerged: src.renumberUnmerged === true,
      skipRepeatingArchives: src.skipRepeatingArchives === true,
      includeDataFiles: src.includeDataFiles === true,
      mergeDuplicates: MERGE_DUPLICATES.includes(src.mergeDuplicates) ? src.mergeDuplicates : DEFAULT_SETTINGS.mergeDuplicates,
      mergeInsertNew: src.mergeInsertNew !== false,
      mergeRepeatNotes: src.mergeRepeatNotes === true,
      mergeCoverDetails: src.mergeCoverDetails !== false,
      mergeKeepTogether: src.mergeKeepTogether !== false,
      mergeMaxPartMB: intIn(src.mergeMaxPartMB, MERGE_PART_LIMITS.MB),
      mergeMaxPartPages: intIn(src.mergeMaxPartPages, MERGE_PART_LIMITS.PAGES)
    };
  }

  /** Options of the merge engine (merged-pdf.js normalizeOptions) from the settings. */
  function mergeOptionsOf(settings) {
    const s = sanitizeConvertSettings(settings || {});
    return {
      keepTogether: s.mergeKeepTogether,
      maxPartMB: s.mergeMaxPartMB,
      maxPartPages: s.mergeMaxPartPages,
      coverDetails: s.mergeCoverDetails,
      tableMode: s.tableMode,
      skipPdfKinds: s.skipPdfKinds,
      extractArchives: s.extractArchives,
      keepVariantOriginals: s.keepVariantOriginals,
      renumberUnmerged: s.renumberUnmerged,
      includeDataFiles: s.includeDataFiles,
      duplicates: s.mergeDuplicates,
      insertNew: s.mergeInsertNew,
      repeatNotes: s.mergeRepeatNotes
    };
  }

  const EXTRACT_TITLES = Object.freeze({ off: 'çıkarılmaz', unmerged: 'yalnızca PDF’e eklenemeyenler çıkarılır', all: 'tümü çıkarılır' });
  const TABLE_TITLES = Object.freeze({ fit: 'sayfaya sığdırılır', actual: 'gerçek boyut' });

  /** The choices of a merge (mergeOptionsOf) as the log tells them. */
  function mergeOptionsText(options, { caseMerge = false } = {}) {
    const o = options || {};
    const duplicates = MERGE_DUPLICATE_OPTIONS.find((x) => x.value === o.duplicates);
    const skipped = sanitizePdfKinds(o.skipPdfKinds, o.tableMode === 'none');
    return [
      skipped.length
        ? `PDF’e çevrilmeyen türler: ${PDF_KINDS.filter((k) => skipped.includes(k.key)).map((k) => k.short).join(', ')}`
        : 'PDF’e çevrilen türler: tümü',
      `arşiv içeriği: ${EXTRACT_TITLES[o.extractArchives] || EXTRACT_TITLES.off}`,
      skipped.includes('table') ? '' : `elektronik tablolar: ${TABLE_TITLES[o.tableMode] || TABLE_TITLES.fit}`,
      `veri, imza ve paket dosyaları: ${o.includeDataFiles ? 'PDF’e alınır' : 'PDF’e alınmaz'}`,
      caseMerge && duplicates ? `tekrarlanan evraklar: ${duplicates.title.toLocaleLowerCase('tr-TR')}` : '',
      caseMerge ? `yeni evraklar var olan dava birleşiğine: ${o.insertNew === false ? 'eklenmez' : 'tarih sırasına göre eklenir'}` : '',
      caseMerge ? `kapakta taraf ve ayrıntı bilgileri: ${o.coverDetails === false ? 'hayır' : 'evet'}` : '',
      o.keepTogether === false ? 'ekler ana evraktan ayrı bölüme geçebilir' : '',
      o.maxPartMB ? `en büyük bölüm: ${o.maxPartMB} MB` : '',
      o.maxPartPages ? `en çok sayfa: ${o.maxPartPages}` : ''
    ].filter(Boolean).join(' · ');
  }

  /**
   * The settings a download goes on with, in one line of its log: what is in the folder at the end
   * can then be explained (the form may show other settings by that time).
   * @param {boolean} toFolder into the chosen folder (otherwise Chrome's download folder)
   */
  function runSettingsText(settings, toFolder) {
    const s = sanitizeSettings(settings);
    const titleOf = (list, value) => ((list.find((o) => o.value === value) || {}).title || value);
    const mode = titleOf(CONVERT_MODE_OPTIONS, s.convertMode);
    const converting = toFolder && s.convertMode !== 'none';
    return [
      `indirme yeri: ${toFolder ? 'seçilen klasör' : 'Chrome indirme klasörü'}`,
      `klasör yapısı: ${titleOf(FOLDER_STRUCTURE_GROUPS.flatMap((g) => g.options), s.folderStructure)}`,
      `eklerin yerleşimi: ${titleOf(ATTACHMENT_LAYOUT_OPTIONS, s.attachmentLayout)}`,
      `dönüştürme: ${mode}${!toFolder && s.convertMode !== 'none' ? ' (Chrome indirme klasöründe indirme sırasında uygulanmaz)' : ''}`,
      converting ? `özgün dosyalar: ${s.keepOriginals ? 'kaydedilir' : 'PDF’e tümüyle girenler kaydedilmez'}` : '',
      converting ? mergeOptionsText(mergeOptionsOf(s), { caseMerge: s.convertMode === 'case' }) : '',
      converting && !s.keepOriginals && s.keepVariantOriginals ? 'farklı değer taşıyan UDF’lerin özgünü kaydedilir' : '',
      converting && !s.keepOriginals && s.renumberUnmerged ? 'birleşime girmeyen ekler ek-001’den numaralanır' : '',
      converting && s.skipRepeatingArchives ? 'yineleyen arşivler kaydedilmez' : '',
      `daha önce indirilenler: ${s.skipCompleted ? 'atlanır' : 'yeniden indirilir'}`,
      `“Son 20 evrak” tekrarları: ${s.deduplicateRecentFolder ? 'atlanır' : 'indirilir'}`,
      `aynı anda: ${s.maxConcurrency}, bekleme: ${s.delayMs} ms`,
      `sayfa yenileme: ${s.pageRefresh ? 'açık' : 'kapalı'}`,
      `dava klasöründe işlem kaydı: ${!s.saveCaseLog ? 'yazılmaz' : toFolder ? 'log.txt dosyasına eklenir' : 'her indirme için ayrı dosyaya yazılır'}`
    ].filter(Boolean).join(' · ');
  }

  /**
   * Version of the end-user agreement (SOZLESME.md). When the text changes in a way that requires
   * new consent, this value is raised; every user is then asked to accept the new version.
   */
  /**
   * Hiding cases on the portal: the warnings agreed to on the extension's pages, for every
   * case, before anything is done. The portal's own question is answered by the user.
   */
  const HIDING_TEXT = Object.freeze({
    HIDE_WARNING: 'Gizlenen dava dosyası, gizliliği kaldırılana kadar UYAP Vatandaş Portal’da, e-Devlet’te ve portala bağlı öteki resmî uygulamalarda görünmeyebilir. Dava dosyası UYAP’tan silinmez. Portal üzerinden gizlenmiş dava dosyası Kâtip’te de listelenmez, takip edilemez ve indirilemez; takip ediliyorsa takipten çıkarılır.',
    UNHIDE_WARNING: 'Gizliliği kaldırılan dava dosyası UYAP Vatandaş Portal’da, e-Devlet’te ve portala bağlı öteki resmî uygulamalarda yeniden görüntülenebilir ve sorgulanabilir.',
    HIDE_STEP: 'Kâtip, dava dosyalarını UYAP sekmesinde portalın “Dosya Gizleme” sayfasında tek tek gizler. Portal her dava dosyası için bir onay sorusu sorar; ilk dava dosyasının sorusu aşağıda gösterilir. Burada onaylarsanız Kâtip portalın sorularını sizin adınıza “Onayla” ile yanıtlar. Vazgeçerseniz ya da {süre} içinde yanıt vermezseniz portalda “İptal”e basılır ve hiçbir dava dosyasına dokunulmaz. İşlem sürerken UYAP sekmesinde başka işlem yapılmamalıdır.',
    UNHIDE_STEP: 'Kâtip, dava dosyalarının gizliliğini UYAP sekmesinde portalın “Dosya Gizliliği Kaldırma” sayfasında tek tek kaldırır. Portal her dava dosyası için bir onay sorusu sorar; ilk dava dosyasının sorusu aşağıda gösterilir. Burada onaylarsanız Kâtip portalın sorularını sizin adınıza “Onayla” ile yanıtlar. Vazgeçerseniz ya da {süre} içinde yanıt vermezseniz portalda “İptal”e basılır ve hiçbir dava dosyasına dokunulmaz. İşlem sürerken UYAP sekmesinde başka işlem yapılmamalıdır.',
    QUESTION_WAIT: 'Portalın onay sorusu UYAP sekmesinden alınıyor…',
    QUESTION_ONE: 'Portalın onay sorusu:',
    QUESTION_FIRST: 'Portalın ilk dava dosyası için sorduğu onay sorusu:',
    QUESTION_NONE: 'Portalın onay sorusu alınamadı; hiçbir dava dosyasında işlem yapılmadı.',
    HIDE_MULTI_NOTE: 'Portalın öteki dava dosyaları için sorduğu soru farklı olabilir. Onayınız yalnızca burada gösterilen soru içindir: aynı soru seçilen bütün dava dosyaları için “Onayla” ile yanıtlanır; sorusu farklı olan dava dosyasında “İptal”e basılır, işlem yapılmaz ve bu, sonuçta belirtilir. Gizleme, Kâtip tarafından kendiliğinden geri alınmaz. Kâtip ile geri alma yalnızca portalın “Dosya Gizliliği Kaldırma” sayfasında görünen dava dosyaları için yapılabilir (eklenti penceresindeki “Dosya gizliliği” sayfası). Devam etmek istiyor musunuz?',
    UNHIDE_MULTI_NOTE: 'Portalın öteki dava dosyaları için sorduğu soru farklı olabilir. Onayınız yalnızca burada gösterilen soru içindir: aynı soru seçilen bütün dava dosyaları için “Onayla” ile yanıtlanır; sorusu farklı olan dava dosyasında “İptal”e basılır, işlem yapılmaz ve bu, sonuçta belirtilir. Gizliliğin kaldırılması, Kâtip tarafından kendiliğinden geri alınmaz. Kâtip ile geri alma, dava dosyalarının yeniden gizlenmesiyle (takip sayfası ya da “Dosya gizliliği” sayfası) yapılabilir. Devam etmek istiyor musunuz?',
    // The window stays open after the question came: when the work no longer waits for the answer, why
    CONSENT_EXPIRED: 'Onay süresi ({süre}) doldu; portalda “İptal”e basıldı, hiçbir dava dosyasında işlem yapılmadı.',
    CONSENT_ENDED: 'İşlem sona erdi; onay verilmediği için hiçbir dava dosyasında işlem yapılmadı.',
    CONSENT_CANCELLED: 'İşlem iptal edildi; portalda “İptal”e basılır, onay bekleyen hiçbir dava dosyasında işlem yapılmaz.',
    CONSENT_ELSEWHERE: 'Portalın sorusu başka bir Kâtip sayfasında yanıtlandı; sonuç o sayfada ve işlem kaydında yazar.'
  });

  // How long the user's answer to the portal's question is awaited; the shorter one when another work waits
  // for the end of this one as the question comes
  /**
   * The key of a folder chosen on the sync page (folder-store.js saveSyncFolder): one of its own for each
   * choice, so that a download into it, waiting in the line or giving way, never finds another case's
   * folder there. 'sync': the one record of the earlier versions.
   */
  const isSyncFolderKey = (key) => /^sync(:[0-9a-f]{16})?$/.test(String(key || ''));

  const HIDE_CONSENT = Object.freeze({ MS: 5 * 60 * 1000, BUSY_MS: 2 * 60 * 1000 });
  const minutesText = (ms) => `${Math.max(1, Math.round(Number(ms) / 60000))} dakika`;

  /** A text of HIDING_TEXT with the time the user has (ms; not known before the question came: both are told). */
  function hidingText(key, ms = 0) {
    const time = ms ? minutesText(ms) : `${minutesText(HIDE_CONSENT.MS)} (bekleyen başka iş varsa ${minutesText(HIDE_CONSENT.BUSY_MS)})`;
    return HIDING_TEXT[key].replace('{süre}', time);
  }

  /*
   * The messages that begin a work in a UYAP tab: they would lead the portal page elsewhere, read its
   * lists or download. Each asks for its turn first (shared/work-order.js): it is begun, or it waits in the
   * line. Pausing, stopping and reading the state are never asked about. Hiding cases and opening a
   * case for a folder sync are asked for by the background itself.
   *   short: a queue gives way to it between two cases; case: it is about the open case, which is opened
   *   again when its turn comes; list: about the result list on screen; page: led by a page of Kâtip,
   *   which waits for its answer; resume: a work that stands is gone on with
   */
  const PORTAL_WORK = (() => {
    const SPECS = Object.freeze({
      [MSG.START_BATCH]: { kind: 'download', case: true },
      [MSG.RETRY_FAILED]: { kind: 'download', case: true },
      [MSG.RESUME_BATCH]: { kind: 'download', resume: true },
      [MSG.QUEUE_START]: { kind: 'queue' },
      [MSG.QUEUE_RESUME]: { kind: 'queue', resume: true },
      [MSG.QUEUE_RETRY]: { kind: 'queue', resume: true },
      [MSG.SCAN_ALL_PAGES]: { kind: 'scan', short: true, case: true },
      [MSG.BUILD_SELECTION_LIST]: { kind: 'scan', what: 'selection', short: true, case: true, page: true },
      [MSG.BUILD_SYNC_MANIFEST]: { kind: 'scan', what: 'manifest', short: true, case: true, page: true },
      [MSG.ACTIVATE_EVRAK_TAB]: { kind: 'scan', what: 'evrakTab', short: true, case: true },
      [MSG.READ_CASE_LIST]: { kind: 'scan', what: 'screenList', short: true, list: true, page: true },
      [MSG.HEARINGS_STEP]: { kind: 'hearings', short: true, page: true },
      [MSG.WATCH_CHECK]: { kind: 'watch' },
      [MSG.WATCH_OPEN_CASE]: { kind: 'watch', what: 'watchOpen', short: true, case: true }
    });
    /** What a message begins ({ kind, short, … }), null when it begins no work. */
    function specOf(message) {
      const type = message && message.type;
      if (type === MSG.WATCH_CHECK && message.list === 'only') return { kind: 'list', short: true };
      return (type && Object.prototype.hasOwnProperty.call(SPECS, type) && SPECS[type]) || null;
    }
    return Object.freeze({ specOf });
  })();

  /**
   * The cases a page asks to hide or to show again, in the shape the UYAP tab looks for them:
   * { list, over (more than a work takes: nothing is done), dropped (rows that cannot be hidden, left
   * out and told) }. An esas no alone does not tell a case: the unit, the type and the opening date are
   * part of what tells it. A row given twice is done once.
   */
  function cleanHideItems(kind, items) {
    const all = Array.isArray(items) ? items : [];
    if (kind === 'read') return { list: [{}], over: 0, dropped: 0 };
    if (all.length > LIMITS.MAX_HIDE_ITEMS) return { list: [], over: all.length, dropped: 0 };
    if (kind === 'hide') {
      const list = all.map((x) => {
        const m = String((x && x.no) || '').match(/^\s*(\d{4})\s*\/\s*(\d+)\s*$/);
        const key = String((x && x.key) || '');
        if (!m || !/^\d{1,4}$/.test(key) || !String((x && x.court) || '').trim()) return null;
        return { h: /^[0-9a-f]{64}$/.test(String(x.h || '')) ? x.h : '', key, no: `${m[1]}/${m[2]}`, esas: { yil: m[1], sira: m[2] }, court: String(x.court).trim(), type: String(x.type || ''), opened: String(x.opened || '').trim() };
      }).filter(Boolean);
      return { list, over: 0, dropped: all.length - list.length };
    }
    const seen = new Set();
    const named = all.map((x) => (x && String(x.no || '').trim() ? { no: String(x.no).trim(), unit: String(x.unit || '').trim(), type: String(x.type || ''), opened: String(x.opened || '').trim() } : null));
    const list = named.filter((x) => x && !seen.has(`${x.no}|${x.unit}|${x.type}|${x.opened}`) && seen.add(`${x.no}|${x.unit}|${x.type}|${x.opened}`));
    return { list, over: 0, dropped: named.filter((x) => !x).length };
  }

  /*
   * Names inside a line of the log (a document's, a file's) are marked where the line is written. The
   * log of the browser session shows the line as it is; the activity log gets it with every marked
   * name left out: a name is not always known by its form (one written in small letters is not).
   */
  const logNames = (() => {
    const OPEN = '\uE000';
    const CLOSE = '\uE001';
    const MARKS = /[\uE000\uE001]/g;
    return Object.freeze({
      mark: (name) => `${OPEN}${String(name === undefined || name === null ? '' : name).replace(MARKS, '')}${CLOSE}`,
      /** The line as the user reads it. */
      shown: (text) => String(text === undefined || text === null ? '' : text).replace(MARKS, ''),
      /** The line without its marked names; null when none is marked (the line is then given as it is). */
      bare: (text) => {
        const t = String(text === undefined || text === null ? '' : text);
        return t.includes(OPEN) ? t.replace(/\uE000[^\uE001]*(?:\uE001|$)/g, '…').replace(MARKS, '') : null;
      }
    });
  })();

  const AGREEMENT_VERSION = '2.2';
  // The licence accepted with the agreement (LICENSE); named in the consent and kept with the record
  const LICENSE_NAME = 'Kamu Yararı Bireysel Kullanım Lisansı 1.0';
  const AGREEMENT_PAGE = 'src/agreement/agreement.html';
  const AGREEMENT_REQUIRED_MESSAGE =
    'Kâtip, kullanıcı sözleşmesi okunup kabul edilmeden kullanılamaz. Sözleşmeyi eklenti penceresindeki “Sözleşmeyi oku” düğmesiyle açabilirsiniz.';

  function isAgreementAccepted(record) {
    return Boolean(record && record.version === AGREEMENT_VERSION && Number(record.acceptedAt) > 0);
  }

  /** Reads the locally stored acceptance record (version + time). Nothing leaves the browser. */
  async function readAgreementRecord() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return null;
    try {
      const stored = await chrome.storage.local.get(STORAGE_KEYS.AGREEMENT);
      return (stored && stored[STORAGE_KEYS.AGREEMENT]) || null;
    } catch {
      return null;
    }
  }

  /** Only the UYAP Vatandaş Portal is supported; every other page is refused. */
  function isSupportedPortalUrl(urlString) {
    if (!urlString || typeof urlString !== 'string') {
      return false;
    }
    try {
      const parsed = new URL(urlString);
      return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === ADDRESS.HOST;
    } catch {
      return false;
    }
  }

  /** Avukat Portal and the other UYAP portals: recognised only to explain that they are not supported. */
  function isOtherUyapPortalUrl(urlString) {
    try {
      const host = new URL(urlString).hostname.toLowerCase();
      return (host === ADDRESS.DOMAIN || host.endsWith(`.${ADDRESS.DOMAIN}`)) && host !== ADDRESS.HOST;
    } catch {
      return false;
    }
  }

  /*
   * Kâtip's elements in the portal's pages. The portal's own scripts (or one that got into them) share the
   * page: they must neither read what Kâtip shows there nor press its buttons in the user's place. So the
   * shadow roots are closed there and only a real click or key counts. On the extension's own pages there
   * is no one else. TEST_BUILD is true only in the copy the browser tests make for themselves; the package
   * is not made with it (scripts/paketle.mjs).
   */
  const TEST_BUILD = false;
  const ownPage = () => typeof location !== 'undefined' && location.protocol === 'chrome-extension:';
  const portalElements = {
    get test() { return exported.TEST_BUILD === true; },
    shadowMode: () => (portalElements.test || ownPage() ? 'open' : 'closed'),
    byUser: (e) => portalElements.test || ownPage() || Boolean(e && e.isTrusted === true),
    /** For a box to tick: a click that is not the user's changes nothing. */
    onlyByUser: (el) => el.addEventListener('click', (e) => { if (!portalElements.byUser(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true)
  };

  const exported = {
    TEST_BUILD,
    portalElements,
    DEFAULT_SETTINGS,
    SESSION_REFRESH,
    PAGE_REFRESH,
    STORAGE_RETRY,
    FOLDER_STRUCTURE_GROUPS,
    ATTACHMENT_LAYOUT_OPTIONS,
    STORAGE_KEYS,
    LIST_LIMIT_WARNING,
    HIDING_TEXT,
    HIDE_CONSENT,
    isSyncFolderKey,
    hidingText,
    minutesText,
    PORTAL_WORK,
    cleanHideItems,
    logNames,
    LIMITS,
    PORT_NAMES,
    MSG,
    RUN_STATUS,
    PORTAL_STATUS,
    DOWNLOAD_MODE,
    CASE_OUTPUT_STEPS,
    CONVERT_MODE_OPTIONS,
    CONVERT_MODES,
    mergesDocuments,
    convertsFiles,
    MERGE_DUPLICATE_OPTIONS,
    MERGE_DUPLICATES,
    TABLE_MODES,
    PDF_KINDS,
    sanitizePdfKinds,
    EXTRACT_MODES,
    MERGE_PART_LIMITS,
    sanitizeSettings,
    pageRefreshMigration,
    sanitizeConvertSettings,
    mergeOptionsOf,
    mergeOptionsText,
    runSettingsText,
    isSupportedPortalUrl,
    isOtherUyapPortalUrl,
    AGREEMENT_VERSION,
    LICENSE_NAME,
    AGREEMENT_PAGE,
    AGREEMENT_REQUIRED_MESSAGE,
    isAgreementAccepted,
    readAgreementRecord
  };

  Object.assign(ns, exported);

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
