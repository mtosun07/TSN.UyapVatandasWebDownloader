(function initUyapConstants(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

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
    showInPageOverlay: true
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
    NAMING_DECISIONS: 'katip_ad_kisaltma_kararlari_v1'
  });

  const LIMITS = Object.freeze({
    MAX_STORED_CASES: 60,
    MAX_HASHES_PER_CASE: 20000,
    MAX_RECENT_LOGS: 80,
    MAX_FAILED_REPORT_ITEMS: 2000,
    MAX_RELATIVE_PATH_LENGTH: 230,
    MAX_ROOT_FOLDER_LENGTH: 36,
    MAX_STORED_NAMING_DECISIONS: 60,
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
    WRITER_STATUS: 'WRITER_STATUS'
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

  function sanitizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const maxConcurrency = Math.min(3, Math.max(1, Number.parseInt(src.maxConcurrency, 10) || DEFAULT_SETTINGS.maxConcurrency));
    const delayMs = Math.min(10000, Math.max(200, Number.parseInt(src.delayMs, 10) || DEFAULT_SETTINGS.delayMs));
    const maxAutoRetries = Math.min(3, Math.max(0, Number.parseInt(src.maxAutoRetries, 10) ?? DEFAULT_SETTINGS.maxAutoRetries));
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
      showInPageOverlay: src.showInPageOverlay !== false
    };
  }

  /**
   * Version of the end-user agreement (SOZLESME.md). When the text changes in a way that requires
   * new consent, this value is raised; every user is then asked to accept the new version.
   */
  const AGREEMENT_VERSION = '1.0';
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
      return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'vatandas.uyap.gov.tr';
    } catch {
      return false;
    }
  }

  /** Avukat Portal and the other UYAP portals: recognised only to explain that they are not supported. */
  function isOtherUyapPortalUrl(urlString) {
    try {
      const host = new URL(urlString).hostname.toLowerCase();
      return (host === 'uyap.gov.tr' || host.endsWith('.uyap.gov.tr')) && host !== 'vatandas.uyap.gov.tr';
    } catch {
      return false;
    }
  }

  const exported = {
    DEFAULT_SETTINGS,
    FOLDER_STRUCTURE_GROUPS,
    ATTACHMENT_LAYOUT_OPTIONS,
    STORAGE_KEYS,
    LIMITS,
    PORT_NAMES,
    MSG,
    RUN_STATUS,
    PORTAL_STATUS,
    DOWNLOAD_MODE,
    sanitizeSettings,
    isSupportedPortalUrl,
    isOtherUyapPortalUrl,
    AGREEMENT_VERSION,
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
