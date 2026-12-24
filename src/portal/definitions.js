/**
 * Everything Kâtip knows about UYAP Vatandaş Portal's pages, as data: element ids, selectors,
 * attributes, texts, column names, limits and waiting times, screen by screen. No behaviour.
 *
 * When the portal renames something, the correction is made here and nowhere else; when it does a
 * thing in another way, the module of that screen (src/portal/) changes as well. The rest of the
 * extension must not use these values directly (tests/unit.test.mjs checks it).
 *
 * The definitions are part of the package and are never fetched: a change of the portal needs a new
 * version. Folder names, tooltips and file names of the portal are read by naming.js, signature.js
 * and folder-sync.js, whose outputs (file names, docHash) must stay the same.
 *
 * Loaded first on every page that loads constants.js.
 */
(function initPortalDefinitions(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  ns.portal = ns.portal || {};

  const HOST = 'vatandas.uyap.gov.tr';

  const ADDRESS = {
    NAME: 'UYAP Vatandaş Portal',
    HOST,
    ORIGIN: `https://${HOST}`,
    // For chrome.tabs.query
    TAB_PATTERN: `https://${HOST}/*`,
    // The other portals of UYAP, recognised only to say that they are not supported
    DOMAIN: 'uyap.gov.tr'
  };

  // Files the portal sends
  const FILES = {
    // "evrak_1234567890.pdf"; also without an extension, and with Chrome's " (1)"
    GLOBAL_NO: /^evrak_(\d{1,20})(?: \(\d+\))?(?:\.[A-Za-z0-9]{1,10})?$/i,
    DOCUMENT: /^evrak_\d+(\.[a-z0-9]{1,8})?$/i
  };

  // The page sent instead of a document ("Hata.html") and the login page. What the messages mean:
  // see error-page.js.
  const ERROR_PAGE = {
    FILE_NAMES: ['hata.html', 'hata.htm', 'error.html', 'error.htm', 'login.html', 'login.jsp', 'giris.html', 'giris.jsp', 'oturum.html'],
    REPEATED_NAME: /^hata\s*\(\d+\)\.html?$/i,
    SERVER_PAGE_EXTENSION: '.jsp',
    ADDRESS_PARTS: ['kill_session', '/hata.html', '/hata.jsp', '/error.jsp', '/login.jsp', '/giris.jsp'],
    LOGIN_NAME: /^(login|giris|oturum)\.(html?|jsp)$/,
    LOGIN_ADDRESS_PARTS: ['kill_session', '/login.jsp', '/giris.jsp'],
    ERROR_NAME_START: /^hata/,
    // As found in a folder (an older version saved it)
    SAVED_NAME: /^hata( \(\d+\))?\.html?$/,
    // (\uFFFD: the last letter of “Mesajı” in a page of the older Turkish encoding read as UTF-8)
    MESSAGE_CELL: /Hata\s*Mesaj[ıi\uFFFD]\s*:?\s*<\/b>\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/i,
    // Lower case, Turkish rules
    SESSION_MESSAGES: [/doğrulama\s*hatası/],
    // The portal's login page given instead of a document (no “Hata Mesajı” cell in it): its two texts together
    // (SESSION_ENDED.LOGIN_TEXTS), or its word to the user that their session is over. A document of a case that
    // reads as a page speaks of the oturum of a court, never of “oturumunuz”.
    LOGIN_PAGE: /<(?:!doctype html|html|body)\b/i,
    LOGIN_PAGE_TEXTS: [/e-devlet kapısı[\s\S]*giriş yap|giriş yap[\s\S]*e-devlet kapısı/, /oturumunuz[^.]{0,60}(?:sonlan|sona er)/],
    // Seen on 2026-12-24, after “Güvenli Çıkış” in another tab: asked for a document, the portal answers with a page
    // of its own (4 KB, status 200) that holds neither the cell nor the login texts; its title tells it.
    TIMEOUT_TITLE: /<title>[^<]*\|\s*zaman aşımı\s*<\/title>/,
    DENIED_MESSAGES: [/http\.?status\s*:\s*403(?!\d)/],
    // UYAP's document store did not give the document at that moment: seen to pass after a while
    STORAGE_MESSAGES: [/döküman saklama sistemine/, /doküman saklama sistemine/, /dssreadexception/],
    DOCUMENT_MESSAGES: [
      /sorun devam ediyorsa/,
      /e-?yazışma paketi/
    ]
  };

  const LOADING = {
    // Blocking AJAX screens (Metronic)
    SCREENS: [
      '.blockUI.blockOverlay',
      '.blockUI.blockMsg',
      '.loading-message',
      '.page-spinner-bar',
      '#dosya_evrak_bilgileri_result .blockUI',
      '#modal-dialog .blockUI'
    ],
    // pace.js
    INDICATOR: '.pace',
    INDICATOR_ACTIVE_CLASS: 'pace-active',
    INDICATOR_INACTIVE_CLASS: 'pace-inactive',
    IDLE_TIMEOUT_MS: 25000,
    // How long the page must have no request under way before the indicator of a hidden tab is passed
    // over; the longer one when the page cannot say whether it has any.
    HIDDEN_IDLE_MS: 600,
    HIDDEN_IDLE_UNKNOWN_MS: 5000
  };

  // Windows and messages over the page
  const WINDOWS = {
    MODAL: '.modal',
    MODAL_CLASS: 'modal',
    BOOTBOX_CLASS: 'bootbox',
    TOOLTIP_CLASS: 'tooltip',
    OVERLAYS: '.modal, .bootbox, [role="dialog"], [role="menu"], .popover, .context-menu-list, .dropdown-menu, .ui-dialog, .swal2-container, .sweet-alert, .vakata-context, .b-m-mpanel, #jqContextMenu, .menu-top, .menu',
    MENU_OR_DIALOG: '.modal, .bootbox, [role="dialog"], [role="menu"], .popover, .context-menu-list, .dropdown-menu, .b-m-mpanel, #jqContextMenu, .vakata-context, .menu',
    MENUS_IN_TREE: '.context-menu-list, .dropdown-menu, .popover, .b-m-mpanel, #jqContextMenu, [role="menu"]',
    MESSAGES: '.modal, .bootbox, .toast, .alert, .sweet-alert, [role="alertdialog"]',
    BUTTONS: 'button, a.btn',
    ALL_BUTTONS: 'button, a.btn, input[type="button"]',
    // The one button an information window is closed with ("Tekrar Gösterme" is never pressed)
    CLOSE_TEXT: 'kapat',
    HEADER_CLOSE: '.modal-header .close, .modal-header [data-dismiss="modal"]',
    CLOSE_BUTTONS: [
      'button[data-dismiss="modal"]',
      '.bootbox-close-button',
      '.modal-header button.close',
      '.ui-dialog-titlebar-close',
      '.swal2-close'
    ],
    CLOSE_TEXTS: ['kapat', 'iptal', 'vazgeç', 'tamam'],
    SESSION_TEXTS: ['oturum süreniz', 'oturumunuz sonlanmıştır', 'yeniden giriş yap', 'sisteme giriş'],
    ERROR_TEXTS: [
      'hata oluştu',
      'evrak bulunamadı',
      'evrak görüntülenemedi',
      'yetkiniz bulunmamaktadır',
      'erişim yetkiniz',
      'dosya okunamadı'
    ],
    ERROR_CLASSES: ['toast-error', 'alert-danger']
  };

  // The login page or an error page in place of the portal: any text of LOGIN_TEXTS, or
  // SESSION_WORD with one of ENDED_WORDS
  const SESSION_ENDED = {
    SESSION_WORD: 'oturum',
    ENDED_WORDS: ['sonlan', 'sona er'],
    LOGIN_TEXTS: ['e-devlet kapısı', 'giriş yap']
  };

  // The page after logging in (seen on 2026-12-19): its announcements are only there. The content
  // area of every page, and the body of a page's first panel.
  const HOME = {
    MARK: '#duyuruPanelMainContainer',
    CONTENT: '.page-content',
    PAGE_BODY: '.page-content .portlet-body'
  };

  // Left menu: ul#menuUL, links a#a_<id> (href "javascript:menuButtonClick(...)")
  const MENU = {
    ROOT_ID: 'menuUL',
    // Sorgulama İşlemleri (parent), Dosya Sorgulama, Danıştay Dosya Sorgulama, Duruşma Sorgulama
    LINK_IDS: { PARENT: 'a_15360', DOSYA: 'a_12573', DANISTAY: 'a_28934', DURUSMA: 'a_12577' },
    // UYAP İşlemlerim (parent), Dosya Gizleme, Dosya Gizliliği Kaldırma (seen on 2026-12-17)
    HIDING_LINK_IDS: { PARENT: 'a_30209', HIDE: 'a_15104', HIDDEN: 'a_21250' }
  };

  /*
   * Hiding cases (UYAP İşlemlerim, seen on 2026-12-17). Dosya Gizleme has the form of Dosya Sorgulama
   * (select#yargiTuru …) under other ids: its general query button has no id and #btnQueryDoc is its
   * query by esas no (DosyaSorgula.dosyaSorgula(1)); the page is told by its title. Its list has the
   * columns of the query list without "Dosya Türü"; every row has "Dosyayı Gizle", which asks the
   * portal's own question (bootbox.confirm) and, confirmed, hides the case and queries again.
   * Dosya Gizliliği Kaldırma lists the hidden cases (a box for each, #btnView "Seçili Dosyaları
   * Göster", the same question); the portal's answer also holds the name of the person, which the
   * page does not show and the extension does not read.
   */
  const HIDING = {
    PAGE_TITLE: '.caption-subject',
    HIDE_PAGE_TITLE: 'dosya gizleme',
    // Pages that reuse the form of Dosya Sorgulama for something else, by their title as the portal
    // writes it (seen 2026-12-19): İcra Daireleri IBAN Sorgula
    OTHER_QUERY_TITLES: ['İcra Daireleri Iban Sorgula'],
    ESAS_BUTTON_ID: 'btnQueryDoc',
    HIDE_BUTTON: 'button',
    HIDE_BUTTON_TEXT: 'dosyayı gizle',
    HIDDEN_BUTTON_ID: 'btnView',
    HIDDEN_BOX: 'input.gizliDosyalar',
    HIDDEN_COLUMN: { UNIT: 'birim adı', NO: 'dosya no', TYPE: 'dosya türü', OPENED: 'açılış tarihi' },
    // The portal's question (bootbox.confirm): its text, and its buttons “Onayla” and “İptal” (seen on
    // the portal, 2026-12-17). A button is pressed only when it has the text looked for. “Onayla” is
    // pressed only after the user agreed on the extension's page to the portal's question shown there.
    CONFIRM: '.bootbox.bootbox-confirm',
    CONFIRM_TEXT: '.bootbox-body',
    CONFIRM_BUTTON: { confirm: 'button[data-bb-handler="confirm"]', cancel: 'button[data-bb-handler="cancel"]' },
    CONFIRM_BUTTON_TEXT: { confirm: 'onayla', cancel: 'iptal' },
    // Waits: the question to appear (and to go after it is answered), the list to be drawn again
    CONFIRM_SHOW_MS: 10000,
    AFTER_ANSWER_MS: 20000,
    LIST_WAIT_MS: 30000
  };

  /*
   * Dosya Sorgulama: select#yargiTuru, select#yargiBirimi, select#mahkeme (options depend on the
   * yargı türü), radios "dosyaDurumu", button#btnQueryDoc; other query tabs (esas no, açılış and
   * kapanış tarihi) with #btnQueryDoc1..3. Danıştay: select#danistayDairesi, #btnQueryDocDanistay.
   * Duruşma Sorgulama uses the same ids (#btnQueryDoc, #dosya_listesi_table and the date fields)
   * for its own form and list (HEARINGS); only the Dosya Sorgulama form has select#yargiTuru.
   */
  const QUERY = {
    DOSYA_BUTTON_IDS: ['btnQueryDoc', 'btnQueryDoc1', 'btnQueryDoc2', 'btnQueryDoc3'],
    GENERAL_BUTTON_ID: 'btnQueryDoc',
    // The pane of the general query, and the form of a query page (its first)
    GENERAL_TAB: '#tab_genel_sorgula',
    PAGE_FORM: '.page-content .portlet-body form',
    DANISTAY_BUTTON_ID: 'btnQueryDocDanistay',
    // Only on the form of Dosya Sorgulama, only on that of Danıştay Dosya Sorgulama
    DOSYA_MARK_ID: 'yargiTuru',
    DANISTAY_MARK_ID: 'danistayDairesi',
    // In the order they are set (the court list depends on the yargı türü)
    FIELD_IDS: [
      'yargiTuru', 'yargiBirimi', 'mahkeme', 'dosyaYil', 'dosyaSira',
      'baslangicTarihi', 'bitisTarihi', 'dosyaKapanisBaslangicTarihi', 'dosyaKapanisBitisTarihi',
      'danistayDairesi'
    ],
    // These load the court list again and clear the other fields: set before them
    FIRST_FIELD_IDS: ['yargiTuru', 'yargiBirimi'],
    COURT_FIELD_ID: 'mahkeme',
    RADIO_NAMES: ['dosyaDurumu', 'dosyaAcilisTarihAraligi', 'dosyaKapanisTarihAraligi'],
    // “Esas No İle Sorgula” (DosyaSorgula.dosyaSorgula(1)): yargı türü and a four-digit year are
    // required; the court and the number may be left empty. Open (1) or closed (0) cases.
    ESAS_BUTTON_ID: 'btnQueryDoc1',
    ESAS_FIELDS: { TYPE: 'yargiTuru', UNIT: 'yargiBirimi', COURT: 'mahkeme', YEAR: 'dosyaYil', NUMBER: 'dosyaSira' },
    STATUS_RADIO: { NAME: 'dosyaDurumu', OPEN: '1', CLOSED: '0' },
    // The options of select#yargiTuru (seen on 2026-12-13); the portal may offer others, which are
    // shown by their value. Danıştay Dosya Sorgulama is a menu of its own.
    TYPE_NAMES: Object.freeze({
      0: 'Ceza', 1: 'Hukuk', 2: 'İcra', 5: 'Adli Tıp', 6: 'İdari Yargı', 11: 'Satış Memurluğu',
      25: 'Arabuluculuk', 26: 'Tazminat Komisyonu Başkanlığı', danistay: 'Danıştay'
    })
  };

  // Result of a query: a DataTables table; columns by their header, lower case
  const LIST_COLUMN = {
    ROLE: 'taraf rolü',
    COURT: 'mahkeme adı',
    NO: 'esas no',
    TYPE: 'dosya türü',
    OPENED: 'dosya açılış tarihi',
    STATUS: 'dosya durumu',
    // Danıştay
    UNIT: 'birim',
    UNIT_NO: 'dosya no'
  };
  const CASE_LIST = {
    TABLE_ID: 'dosya_listesi_table',
    INFO_ID: 'dosya_listesi_table_info',
    PREVIOUS_ID: 'dosya_listesi_table_previous',
    NEXT_ID: 'dosya_listesi_table_next',
    HEADER_CELLS: 'thead tr:first-child th',
    ROWS: 'tbody tr',
    EMPTY_CELL: 'td.dataTables_empty',
    // "Dosya Görüntüle" of a row
    OPEN_BUTTON: 'button, a.btn',
    // The same, for Kâtip's additions (the button of Dosya Gizleme's rows is another: btn-danger)
    ROW_OPEN_BUTTON: '#dosya_listesi_table tbody tr td button.btn-default',
    COLUMN: LIST_COLUMN,
    COLUMNS: Object.values(LIST_COLUMN),
    // "24 Kayıttan 1 - 15 Arası Kayıtlar"
    TOTAL: /([\d.]+)\s+kayıttan/i,
    // The portal's own pager (jQuery bootpag), for lists longer than one answer. Seen only empty
    // (`total: 0`); the page it is set to is not sent with the query (2026-12-17), so it may do nothing.
    PORTAL_PAGES: '#dynamic_page li[data-lp]',
    PORTAL_PAGE_SKIP_CLASSES: ['disabled', 'active'],
    // The portal sends at most this many records for one query ("Her sayfada en fazla 1000 kayıt")
    LIMIT: 1000,
    // "Dosya Durumu" of a closed case begins with this word ("Kapalı ( 17.11.2026 09:28:23 )",
    // "Kapalı (İnfaz)(05/11/2025) ( … )"); every other status ("Açık", "Açık (Durdurulmuş : …)",
    // "İstinafta" …) is an open case (the portal adds the closing date only to status 1, Kapalı).
    CLOSED_STATUS_PREFIX: 'kapalı',
    PAGE_WAIT_MS: 15000,
    // Rows drawn before a query (the extension's own mark): an empty list drawn after it is the answer
    OLD_ROW_ATTR: 'data-katip-onceki'
  };

  /*
   * Duruşma Sorgulama (seen on 2026-12-13): a date range (#baslangicTarihi, #bitisTarihi, "dd.mm.yyyy",
   * a bootstrap-datepicker range), ready ranges (radios "aralikSecenegi": 1 gün … 1 ay), the number
   * of days chosen ("Toplam 30 Gün Seçilidir.") and #btnQueryDoc. The result is #dosya_listesi_table,
   * as for Dosya Sorgulama: Birim, Dosya No, Dosya Türü, Duruşma Tarihi ("15.01.2027 09:55:00",
   * Turkish time; data-order: its UTC milliseconds), İşlem, Sonuç and a last column without a header
   * (#eDurusmaLabel; empty in every example). The list holds every case of the user, past dates too.
   * One query covers at most 30 days, also for past dates (the user, on the portal).
   */
  const HEARING_COLUMN = {
    UNIT: 'birim',
    NO: 'dosya no',
    TYPE: 'dosya türü',
    DATE: 'duruşma tarihi',
    ACTION: 'işlem',
    RESULT: 'sonuç',
    // The column without a header
    EXTRA: ''
  };
  const HEARINGS = {
    // The ready ranges are only on the Duruşma Sorgulama page (Dosya Sorgulama has a day count of
    // the same id for its own date range)
    MARK: 'input[name="aralikSecenegi"]',
    DAYS_ID: 'secili_gun_sayisi',
    FROM_ID: 'baslangicTarihi',
    TO_ID: 'bitisTarihi',
    BUTTON_ID: 'btnQueryDoc',
    // "Toplam 30 Gün Seçilidir."
    DAYS_TEXT: /(\d+)\s*g[üu]n/i,
    // "15.01.2027 09:55:00"
    DATE_TEXT: /^(\d{2})\.(\d{2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/,
    COLUMN: HEARING_COLUMN,
    COLUMNS: Object.values(HEARING_COLUMN),
    // Rows of the result drawn before a query; the mark is the extension's own, the portal knows nothing of it
    OLD_ROW_ATTR: 'data-katip-onceki',
    // The last cell of a hearing (no header; empty in every example). Not the one cell of an empty
    // list (“Gösterilecek kayıt bulunamadı.”, td.dataTables_empty), which is no hearing
    ROW_LAST_CELL: '#dosya_listesi_result tr td:last-child:not(.dataTables_empty)',
    OPEN_WAIT_MS: 30000,
    QUERY_WAIT_MS: 60000,
    // A query whose list came without new rows: the redraw is taken as done this long after the page went quiet
    QUIET_MS: 4000
  };
  // What the pages of the extension plan with (a query is never longer)
  const HEARING_LIMITS = {
    MAX_DAYS: 30
  };

  // DataTables, used by the result list and by Taraf Bilgileri
  const TABLE = {
    DISABLED_CLASS: 'disabled',
    HIDDEN_CLASS: 'hidden',
    DATA_WAIT_MS: 15000
  };

  // A page number of the portal's pagers (bootpag)
  const PAGE_NUMBER_ATTR = 'data-lp';

  /*
   * The case window. Dosya Sorgulama: div#dosya_goruntule_modal.modal > div#modal-dialog; Danıştay:
   * div#dosya_goruntule.modal (its dialog has no id). A modal element may keep the "in" class while
   * it is hidden, so only what is actually visible counts.
   */
  const CASE_WINDOW = {
    MODAL_IDS: ['dosya_goruntule_modal', 'dosya_goruntule'],
    INSIDE: '#dosya_goruntule_modal, #dosya_goruntule',
    DIALOG_ID: 'modal-dialog',
    DIALOG: '.modal-dialog',
    OPEN_DIALOGS: '.modal.in, .modal.show, .modal[style*="display: block"], [role="dialog"], .modal-dialog',
    // What tells a case window from another dialog
    MARKS: '#dosyaTitle, #dosya_goruntule_ul, #dosya_evrak_bilgileri_tab, #browser, ul.filetree, [evrak_id], [data-evrak-id]',
    // Tabs drawn in the page itself, without a window
    INLINE_IDS: ['dosya_goruntule_tab', 'dosya_evrak_bilgileri_tab', 'dosya_evrak_bilgileri_result'],
    INLINE_FRAME: '.portlet, .panel, .tabbable, main, body',
    TITLE_ID: 'dosyaTitle',
    TITLE: '#dosyaTitle',
    TAB_BAR: '#dosya_goruntule_ul',
    TITLES: ['#dosyaTitle', '.modal-header .modal-title', '.modal-header h4', '.modal-header h3', '.portlet-title .caption'],
    ROOT_FOLDER: '#browser > li > span.folder, ul.filetree > li > span.folder',
    // "<Esas No> - <Mahkeme> - <Dosya Türü>"; Danıştay "<Daire> <Dosya No>"
    TITLE_SEPARATOR: /\s+-\s+/,
    CASE_NO: /\b(\d{4}\s*\/\s*\d+)\b/,
    TRAILING_CASE_NO: /^(.*\S)\s+(\d{4}\s*\/\s*\d+)$/,
    TAB_LINKS: '.nav-tabs a, [role="tab"]',
    ACTIVE_TAB_CLASS: 'active'
  };

  const EVRAK_TAB = {
    LINKS: ['#li_dosya_evrak_bilgileri a', 'a[href="#dosya_evrak_bilgileri_tab"]', 'a[href*="evrak_bilgileri"]'],
    LINK_TEXTS: ['evrak', 'evraklar', 'dosya evrakları'],
    PANE_ID: 'dosya_evrak_bilgileri_tab',
    PANE: '#dosya_evrak_bilgileri_tab',
    RESULT_ID: 'dosya_evrak_bilgileri_result',
    RESULT: '#dosya_evrak_bilgileri_result',
    TREE_WITHOUT_TABS: '#browser, ul.filetree',
    EMPTY_TEXTS: ['evrak bulunamadı', 'evrak bulunmamaktadır', 'kayıt bulunamadı', 'gösterilecek evrak yok'],
    OPEN_WAIT_MS: 12000
  };

  const EVRAK_PAGES = {
    TOTAL_ID: 'pageTotalSpan',
    NUMBER_ID: 'pageNumberSpan',
    PAGER: '#dynamic_doc_page, .pagination.bootpag, ul.pagination',
    // Entries of the pager: numbers (PAGE_NUMBER_ATTR) and one step back or forth
    CURRENT: 'li.active',
    USABLE: 'li:not(.disabled):not(.active)',
    PREVIOUS: 'li.prev:not(.disabled)',
    NEXT: 'li.next:not(.disabled)',
    STEP_CLASSES: ['prev', 'next'],
    CLICKED: 'a, button, span',
    WAIT_MS: 25000
  };

  // The document tree (jquery.treeview); the jstree names are for a portal version not seen so far
  const TREE = {
    ROOTS: [
      '#browser',
      '#dosya_evrak_bilgileri_result ul.filetree',
      'ul.filetree',
      'ul.treeview',
      '.treeview > ul',
      '[role="tree"]',
      '.jstree-container-ul'
    ],
    // Any other list holding documents
    OTHER_LISTS: 'ul, ol, table, .list-group',
    NOT_TREE: '.pagination, .nav-tabs, .bootpag',
    ID_ATTRS: ['evrak_id', 'data-evrak-id', 'evrakid'],
    // The main document of an attachment: its global evrak no, unencrypted, in ana_evrak_id
    PARENT_NO_ATTR: 'ana_evrak_id',
    PARENT_ATTRS: ['ana_evrak_id', 'data-parent-evrak-id'],
    TOOLTIP_ATTRS: ['data-original-title', 'title'],
    LABEL_ATTR: 'data-sid',
    FILES: 'span.file, a.file, [evrak_id], [data-evrak-id], [evrakid], [role="treeitem"].file',
    FILE_IN_ROW: 'span.file, a.file, [evrak_id], [data-evrak-id]',
    // A document of #browser (not “Ekleri Göster”, which is span.ek_yukle)
    DOCUMENT_ROWS: '#browser span.file[evrak_id]',
    MAIN_DOCUMENTS: '[evrak_id]:not([ana_evrak_id]):not(.ek_yukle), [data-evrak-id]:not([data-parent-evrak-id])',
    FILE_CLASS: 'file',
    FOLDER_CLASS: 'folder',
    OTHER_FOLDER_CLASS: 'tree-folder',
    ROOT_CLASS: 'treeview',
    ROW_FOLDER: ':scope > span.folder',
    COLLAPSED_ROWS: 'li.expandable, li.closed, li.jstree-closed, [role="treeitem"][aria-expanded="false"]',
    EXPANDABLE_CLASS: 'expandable',
    CLOSED_CLASS: 'closed',
    EXPANDED_CLASS: 'collapsable',
    TOGGLE_CLASS: 'hitarea',
    TOGGLE_CLASSES: ['hitarea', 'jstree-ocl', 'tree-toggle'],
    // Rows whose content is asked from the portal only when they are opened
    LAZY_CLASS: 'hasChildren',
    LAZY_CLASSES: ['hasChildren', 'jstree-closed'],
    LAZY_PLACEHOLDER: ':scope > ul > li > span.placeholder',
    // "Dosyaya Eklenen Son 20 Evrak"
    RECENT_FOLDER: /son\s*\d+\s*evrak/i,
    ALL_DOCUMENTS_FOLDER: /^t[üu]m\s+evraklar$/i,
    // "Beyan Dilekçesi (10)"
    FOLDER_COUNT: /\s*\(\s*\d+\s*\)$/,
    // "2024/999 (Hukuk Dava Dosyası)"
    ESAS_FOLDER: /^(\d{4})\s*[/-]\s*(\d+)\s*\((.+)\)$/,
    // The portal redraws the tree without always showing a loading screen
    WAIT_MS: 15000
  };

  // "Anahtar: değer" lines of a document's tooltip, the first rule that fits counts (lower case)
  const TOOLTIP = [
    { field: 'birimEvrakNo', includes: ['birim evrak no'], is: ['evrak no'] },
    { field: 'onayTarihi', includes: ['onaylandığı tarih', 'onay tarihi'], is: [] },
    { field: 'sistemTarihi', includes: ['sisteme gönderildiği tarih', 'gönderildiği tarih'], is: [] },
    { field: 'gonderenDosyaNo', includes: ['gönderen dosya no'], is: [] },
    { field: 'gonderenYer', includes: ['gönderen yer'], is: [] },
    { field: 'turu', includes: [], is: ['türü', 'evrak türü'] },
    { field: 'tipi', includes: [], is: ['tipi'] }
  ];

  /*
   * "Ekleri Göster (N)": since an update of the portal, the tree lists the attachments of a main
   * document only after this link is clicked. The link (span.ek_yukle) carries the main document's
   * evrak_id, but it is not a document. The portal puts the attachments in its place, or a line
   * saying that the document has no attachment that can be shown.
   */
  const ATTACHMENTS = {
    LINK_CLASS: 'ek_yukle',
    LINK: '.ek_yukle',
    COUNT_ATTR: 'ek_sayisi',
    COUNT_TEXT: /\((\d+)\)/,
    NONE_TEXT: /ek(i|leri)?\s+bulunmamaktad/,
    // How long the portal may take to answer one click, and how long the link may stay after the
    // portal's loading screen has closed before the click counts as unanswered
    WAIT_MS: 30000,
    SETTLE_MS: 3000,
    // Links opened one after another under one main document (an answer may hold a further link)
    MAX_LINKS: 200
  };

  // The click menu of a document ("Görüntüle" / "Kaydet") and the viewers it may open
  const SAVE = {
    WORDS: ['kaydet', 'indir', 'save', 'download'],
    TEXT: /\b(kaydet|indir)\b/i,
    TEXT_START: /^(kaydet|indir)\b/,
    ATTR_TEXT: /\b(kaydet|indir|download|save)\b/,
    SAVE_WORD: 'kaydet',
    DOWNLOAD_WORD: 'indir',
    VIEW_WORD: 'görüntüle',
    PREVIEW_WORDS: ['görüntüle', 'ön izleme', 'önizleme'],
    EXACT_TEXTS: [
      'kaydet',
      'bilgisayara kaydet',
      'evrakı kaydet',
      'evraki kaydet',
      'dosyayı kaydet',
      'dosyayi kaydet',
      'pdf olarak kaydet',
      'udf olarak kaydet',
      'indir',
      'evrakı indir',
      'evraki indir',
      'dosyayı indir'
    ],
    OTHER_ACTIONS: ['evrak gönder', 'ön izlemeyi', 'önizlemeyi', 'kapat', 'iptal', 'vazgeç', 'sil', 'reddet', 'görüntüle'],
    ICON_IDS: ['download', 'downloadButton'],
    ICONS: '.fa-download, .fa-save, .fa-floppy-o, .glyphicon-floppy-save, .glyphicon-download-alt',
    PREVIEW_TOOLBARS: '[id*="onizleme"], [id*="preview"], [id*="goruntule"], [class*="preview"], [class*="viewer"], .btn-toolbar'
  };

  /*
   * Taraf Bilgileri: a DataTables table: Rol, Tipi, a hidden column with an internal number, Adı,
   * Vekil ("[A, B]"), İşlem. The hidden internal number is never read.
   */
  const PARTY_COLUMN = { ROLE: 'rol', TYPE: 'tipi', NAME: 'adı', LAWYERS: 'vekil' };
  const PARTIES = {
    LINKS: ['#li_dosya_taraf_bilgileri a', 'a[href="#dosya_taraf_bilgileri_tab"]'],
    LINK_TEXT: 'taraf bilgileri',
    TABLE_ID: 'taraf_listesi_table',
    INFO_ID: 'taraf_listesi_table_info',
    NEXT_ID: 'taraf_listesi_table_next',
    LENGTH: 'select[name="taraf_listesi_table_length"]',
    HEADER_CELLS: 'thead tr:first-child th, thead tr:first-child td',
    ROWS: 'tbody tr',
    EMPTY_CELL: 'td.dataTables_empty',
    COLUMN: PARTY_COLUMN,
    COLUMNS: Object.values(PARTY_COLUMN),
    // "3,173 Kayıttan 1 - 10 Arası Kayıtlar" ("," or "." as thousands separator)
    RANGE: /([\d.,]+)\s*Kay[ıi]ttan\s*([\d.,]+)\s*-\s*([\d.,]+)/i,
    TOTAL: /([\d.,]+)\s*Kay[ıi]ttan/i,
    // "Tümü" is never chosen: with thousands of parties drawing them all freezes the browser
    PAGE_LENGTH: '100',
    TAB_WAIT_MS: 60000,
    PAGE_WAIT_MS: 30000
  };

  /*
   * Dosya Ayrıntı Bilgileri (Danıştay cases; “Dosya Bilgileri” in hukuk and icra cases, seen on 2026-12-23;
   * ceza cases have no link to it), filled when the case window opens: a table
   * whose label cells are bold ("Dosya Türü", "Karar No", …), each followed by its value cell.
   */
  const CASE_DETAILS = {
    LINKS: ['#li_dosya_ayrinti_bilgileri a', 'a[href="#dosya_ayrinti_bilgileri_tab"]'],
    PANE_ID: 'dosya_ayrinti_bilgileri_tab',
    PANE: '#dosya_ayrinti_bilgileri_tab',
    LABEL_STYLE: /font-weight:(bold|[6-9]00)/,
    LABEL_TAG: /^(B|STRONG)$/,
    WAIT_MS: 20000
  };

  /*
   * What each screen must hold for Kâtip to work on it, for telling which part of the portal has
   * changed (compat.js). shownBy: the screen is on view when one of these is found — visible: and
   * visible — and none of notWith is. A part fits when one of its selectors is found (inCase: in
   * the case window) or, for a table, when one of the sets of columns is there. onDemand: looked at only where the code needs
   * the part, as it may be missing for a good reason at other times. The names are written to the log.
   */
  const byIds = (ids) => ids.map((id) => `#${id}`);
  const SCREENS = {
    menu: {
      name: 'Sol menü',
      shownBy: [`#${MENU.ROOT_ID}`],
      parts: {
        parent: { name: '“Sorgulama İşlemleri” menüsü', any: [`#${MENU.LINK_IDS.PARENT}`] },
        dosya: { name: '“Dosya Sorgulama” bağlantısı', any: [`#${MENU.LINK_IDS.DOSYA}`] },
        danistay: { name: '“Danıştay Dosya Sorgulama” bağlantısı', any: [`#${MENU.LINK_IDS.DANISTAY}`] },
        durusma: { name: '“Duruşma Sorgulama” bağlantısı', any: [`#${MENU.LINK_IDS.DURUSMA}`], onDemand: true }
      }
    },
    hearingQuery: {
      name: 'Duruşma Sorgulama',
      shownBy: [HEARINGS.MARK],
      // …under its own title (İşlem Sorgulama and Ödeme İşlemi Sorgulama have the same date range, seen 2026-12-19)
      titles: { sel: HIDING.PAGE_TITLE, any: ['duruşma sorgulama'] },
      parts: {
        dates: { name: 'tarih aralığı alanları', any: [`#${HEARINGS.FROM_ID}`] },
        button: { name: 'sorgu düğmesi', any: [`#${HEARINGS.BUTTON_ID}`] },
        columns: {
          name: 'duruşma listesi sütunları',
          table: `#${CASE_LIST.TABLE_ID}`,
          headers: CASE_LIST.HEADER_CELLS,
          columns: [[HEARING_COLUMN.DATE, HEARING_COLUMN.UNIT, HEARING_COLUMN.NO]]
        }
      }
    },
    dosyaQuery: {
      name: 'Dosya Sorgulama',
      shownBy: [`#${QUERY.DOSYA_MARK_ID}`],
      // Not on a page that holds the same form under another title (İcra Daireleri IBAN Sorgula)
      notTitles: { sel: HIDING.PAGE_TITLE, any: HIDING.OTHER_QUERY_TITLES },
      parts: {
        court: { name: 'mahkeme alanı', any: [`#${QUERY.COURT_FIELD_ID}`] },
        button: { name: 'sorgu düğmesi', any: byIds(QUERY.DOSYA_BUTTON_IDS) }
      }
    },
    danistayQuery: {
      name: 'Danıştay Dosya Sorgulama',
      shownBy: [`#${QUERY.DANISTAY_MARK_ID}`],
      parts: {
        button: { name: 'sorgu düğmesi', any: [`#${QUERY.DANISTAY_BUTTON_ID}`] }
      }
    },
    caseList: {
      name: 'Dava listesi',
      shownBy: [`#${CASE_LIST.TABLE_ID}`],
      // The same table on Duruşma Sorgulama is the list of hearings, on Dosya Gizliliği Kaldırma the
      // list of hidden cases (its own columns: Birim Adı, Dosya No, Dosya Türü)
      notWith: [HEARINGS.MARK, `#${HIDING.HIDDEN_BUTTON_ID}`],
      // Only under a query form (Dosya Sorgulama, Dosya Gizleme, Danıştay): other pages of the portal
      // (Tamamlanmayan Dosyalar of Dava Açılış, Anayasa Mahkemesi…) use the same table id for their own lists
      withAny: [`#${QUERY.DOSYA_MARK_ID}`, `#${QUERY.DANISTAY_MARK_ID}`],
      parts: {
        columns: {
          name: 'liste sütunları',
          table: `#${CASE_LIST.TABLE_ID}`,
          headers: CASE_LIST.HEADER_CELLS,
          columns: [[LIST_COLUMN.NO, LIST_COLUMN.COURT], [LIST_COLUMN.UNIT, LIST_COLUMN.UNIT_NO]]
        }
      }
    },
    caseWindow: {
      name: 'Dava dosyası penceresi',
      shownBy: byIds(CASE_WINDOW.MODAL_IDS),
      visible: true,
      inCase: true,
      parts: {
        title: { name: 'dava başlığı', any: [CASE_WINDOW.TITLE] },
        evrakTab: { name: '“Evrak” sekmesi', any: EVRAK_TAB.LINKS },
        partiesTab: { name: '“Taraf Bilgileri” sekmesi', any: PARTIES.LINKS }
      }
    },
    evrakTab: {
      name: 'Evrak sekmesi',
      shownBy: [EVRAK_TAB.PANE],
      visible: true,
      inCase: true,
      parts: {
        tree: { name: 'evrak ağacı', any: TREE.ROOTS },
        documents: { name: 'ağaçtaki evrak satırları', any: [TREE.FILE_IN_ROW], onDemand: true },
        pages: { name: 'sayfa numaraları', any: [EVRAK_PAGES.PAGER, `#${EVRAK_PAGES.TOTAL_ID}`] }
      }
    },
    // Looked for only while a document is being saved
    saveMenu: {
      name: 'Evrak menüsü',
      shownBy: [],
      parts: {
        save: { name: '“Kaydet” seçeneği', onDemand: true }
      }
    },
    partiesTab: {
      name: 'Taraf Bilgileri sekmesi',
      shownBy: [`#${PARTIES.TABLE_ID}`],
      visible: true,
      inCase: true,
      parts: {
        table: { name: 'taraf listesi', any: [`#${PARTIES.TABLE_ID}`] },
        info: { name: 'kayıt sayısı satırı', any: [`#${PARTIES.INFO_ID}`] },
        columns: {
          name: 'liste sütunları',
          table: `#${PARTIES.TABLE_ID}`,
          headers: PARTIES.HEADER_CELLS,
          columns: [[PARTY_COLUMN.ROLE, PARTY_COLUMN.NAME]]
        }
      }
    },
    // Screens that only Kâtip's additions look for (seen on 2026-12-19)
    home: {
      name: 'Ana sayfa',
      shownBy: [HOME.MARK],
      parts: {}
    },
    hidePage: {
      name: 'Dosya Gizleme',
      // The form of Dosya Sorgulama without its own esas no button (there, #btnQueryDoc is the esas no query)
      shownBy: [`#${QUERY.DOSYA_MARK_ID}`],
      notWith: [`#${QUERY.ESAS_BUTTON_ID}`, HEARINGS.MARK],
      // …under its own title (İcra Daireleri IBAN Sorgula has the same form, seen 2026-12-19)
      titles: { sel: HIDING.PAGE_TITLE, any: [HIDING.HIDE_PAGE_TITLE] },
      parts: {}
    },
    hiddenPage: {
      name: 'Dosya Gizliliği Kaldırma',
      shownBy: [`#${HIDING.HIDDEN_BUTTON_ID}`],
      parts: {}
    },
    detailsTab: {
      name: 'Dosya Ayrıntı Bilgileri sekmesi',
      shownBy: [],
      parts: {
        fields: { name: 'alan adı ve değer hücreleri', onDemand: true }
      }
    }
  };

  /*
   * Kâtip's additions to the portal (additions.js): where each one goes. A slot names its screen
   * (SCREENS key, for “on view”), the user's switch it follows (shared/portal-additions.js), the
   * elements it is put next to (any: the first found, or every one with each), and how (place: after,
   * before, append, prepend). inCase: looked for in the case window; visible: only on a visible
   * element; block: the addition takes a line of its own. Filled screen by screen from the portal's
   * pages as they are (ornekler); a slot not found is not shown and is told once (compat).
   */
  const ADDITIONS = {
    // Above the home page's content (its announcements)
    homeStrip: { screen: 'home', pref: 'home', name: 'ana sayfanın içerik alanı', any: [HOME.CONTENT], place: 'prepend', block: true },
    // Under the portal's menu, outside its list (the menu's own script is not touched)
    menuBox: { screen: 'menu', pref: 'menu', name: 'menünün altı', any: [`#${MENU.ROOT_ID}`], place: 'after', block: true },
    // Dosya Sorgulama: at the end of its general query (not on Dosya Gizleme, whose form is the same)
    queryDosya: { screen: 'dosyaQuery', pref: 'query', name: 'genel sorgu bölümü', any: [QUERY.GENERAL_TAB], with: [`#${CASE_WINDOW.MODAL_IDS[0]}`], notWith: [HEARINGS.MARK], place: 'append', block: true },
    queryDanistay: { screen: 'danistayQuery', pref: 'query', name: 'sorgu formu', any: [QUERY.PAGE_FORM], place: 'append', block: true },
    // Result list: next to every row's “Dosya Görüntüle”, and above the table
    listRow: { screen: 'caseList', pref: 'list', name: 'satırdaki “Dosya Görüntüle” düğmesi', any: [CASE_LIST.ROW_OPEN_BUTTON], each: true, visible: true, notOn: ['hidePage', 'hiddenPage'], optional: true, place: 'after' },
    listBar: { screen: 'caseList', pref: 'list', name: 'listenin üstü', any: [`#${CASE_LIST.TABLE_ID}_wrapper`], visible: true, notOn: ['hidePage', 'hiddenPage'], optional: true, place: 'before', block: true },
    // Case window: a bar under its title, Kâtip's tabs at the end of its tab bar and their pane under it
    caseBar: { screen: 'caseWindow', pref: 'caseWindow', name: 'dava başlığının altı', any: [CASE_WINDOW.TITLE], inCase: true, place: 'after', block: true },
    caseTabs: { screen: 'caseWindow', pref: 'caseWindow', name: 'sekme çubuğu', any: [CASE_WINDOW.TAB_BAR], inCase: true, place: 'append' },
    casePane: { screen: 'caseWindow', pref: 'caseWindow', name: 'sekme çubuğunun altı', any: [CASE_WINDOW.TAB_BAR], inCase: true, place: 'after', block: true },
    // Evrak tab: a bar above the tree and one addition after every document of it
    evrakBar: { screen: 'evrakTab', pref: 'evrak', name: 'evrak ağacının üstü', any: [TREE.ROOTS[0]], inCase: true, visible: true, place: 'before', block: true },
    evrakDoc: { screen: 'evrakTab', pref: 'evrak', name: 'ağaçtaki evrak satırları', any: [TREE.DOCUMENT_ROWS], inCase: true, each: true, optional: true, place: 'after' },
    // Duruşma Sorgulama: at the end of its form, and in the last (empty, headless) cell of every row
    hearingBar: { screen: 'hearingQuery', pref: 'hearing', name: 'sorgu formu', any: [QUERY.PAGE_FORM], place: 'append', block: true },
    hearingRow: { screen: 'hearingQuery', pref: 'hearing', name: 'duruşma satırlarının son hücresi', any: [HEARINGS.ROW_LAST_CELL], each: true, optional: true, place: 'append' },
    // Dosya Gizleme and Dosya Gizliliği Kaldırma: above the page's content
    hideBar: { screen: 'hidePage', pref: 'hiding', name: 'sayfanın içeriği', any: [HOME.PAGE_BODY], place: 'prepend', block: true },
    hiddenBar: { screen: 'hiddenPage', pref: 'hiding', name: 'sayfanın içeriği', any: [HOME.PAGE_BODY], place: 'prepend', block: true }
  };

  function freezeAll(value) {
    if (value && typeof value === 'object' && !(value instanceof RegExp) && !Object.isFrozen(value)) {
      Object.values(value).forEach(freezeAll);
      Object.freeze(value);
    }
    return value;
  }

  const exported = freezeAll({
    ADDRESS,
    FILES,
    ERROR_PAGE,
    LOADING,
    WINDOWS,
    SESSION_ENDED,
    HOME,
    MENU,
    QUERY,
    HIDING,
    CASE_LIST,
    TABLE,
    PAGE_NUMBER_ATTR,
    CASE_WINDOW,
    EVRAK_TAB,
    EVRAK_PAGES,
    TREE,
    TOOLTIP,
    ATTACHMENTS,
    SAVE,
    PARTIES,
    CASE_DETAILS,
    HEARINGS,
    HEARING_LIMITS,
    SCREENS,
    ADDITIONS
  });

  ns.portal.definitions = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
