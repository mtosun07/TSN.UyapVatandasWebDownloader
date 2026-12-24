(function initUyapContentMain(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  if (ns.__contentMainInitialized) {
    return;
  }
  ns.__contentMainInitialized = true;

  const {
    DEFAULT_SETTINGS,
    SESSION_REFRESH,
    STORAGE_RETRY,
    STORAGE_KEYS,
    LIMITS,
    PORT_NAMES,
    MSG,
    RUN_STATUS,
    PORTAL_STATUS,
    DOWNLOAD_MODE,
    CASE_OUTPUT_STEPS,
    mergeOptionsOf,
    runSettingsText,
    mergesDocuments,
    convertsFiles,
    sanitizeSettings,
    AGREEMENT_REQUIRED_MESSAGE,
    PORTAL_WORK,
    isSyncFolderKey,
    logNames,
    isAgreementAccepted,
    readAgreementRecord,
    createPathPlanner,
    planItems,
    buildShorteningDecision,
    completeCombinedDecision,
    SHORTENING_MODES,
    createRealFolderIndex,
    selectRecentOnlyItems,
    attachmentGapOf,
    attachmentsNotShown,
    buildEvrakIdentityKey,
    stripFolderCount,
    finalizeRelativeFilename,
    globalNoFromServerName,
    isSurelyRowsOwn,
    GLOBAL_NO_PLACEHOLDER,
    needsContentTypeCheck,
    describeIndexDocuments,
    buildCaseSignature,
    formatCaseFolderName,
    sha256Hex,
    InPageOverlayPill
  } = ns;
  const { resolveContentExtension, mimeForExtension } = ns.fileType;
  const { refreshRecord, selection: selectionLib, caseQueue, caseWatch } = ns;
  // Everything about the portal's page goes through these modules (src/portal/); this file only
  // decides what is done and in which order.
  const { bridge, caseList, caseTabs, caseWindow, compat, documentTree, navigation, pageState, query: portalQuery, hearings: portalHearings, hiding } = ns.portal;
  // Times the list of hidden cases is tried at the end of a check (the page may reload on the way)
  const { sleep } = ns.portal.dom;
  const { isPortalBusy } = ns.portal.loading;
  const { selectItemAndClickSave } = ns.portal.saveDocument;
  const { classifyErrorPage, documentErrorText, ERROR_PAGE_KIND } = ns.portal.errorPage;
  const {
    inspectPortalState,
    inspectPortalStateSettled,
    activateEvrakTab,
    expandAllFoldersOnCurrentPage,
    navigateToPage,
    openAttachmentsOf,
    mainDocumentCount
  } = documentTree;

  /** Error pages in a row (not a session end) after which the download is paused. */
  const ERROR_PAGE_STREAK_LIMIT = 3;
  // Hiding: the background decides when the answer to the portal's question is too late (5 min);
  // this is only the longest the UYAP tab waits should the background not answer.
  const HIDE_CONSENT_MS = 6 * 60 * 1000;
  // How long a document being written into the chosen folder may take before the run pauses
  const WRITER_WAIT_MS = 10 * 60 * 1000;

  /** Text of a data: URL (UTF-8); null if it cannot be read. */
  function dataUrlText(dataUrl) {
    try {
      const str = String(dataUrl || '');
      const comma = str.indexOf(',');
      if (comma < 0) return null;
      const meta = str.slice(0, comma);
      const payload = str.slice(comma + 1);
      if (/;base64/i.test(meta)) {
        const bin = atob(payload);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder('utf-8').decode(bytes);
      }
      return decodeURIComponent(payload);
    } catch {
      return null;
    }
  }

  const isDataUrl = (u) => typeof u === 'string' && u.startsWith('data:');

  /** Where a document may come from: the portal, what its page made (blob:), or the bytes themselves (data:). */
  function isPortalDocumentUrl(u) {
    if (isDataUrl(u)) return true;
    try {
      return typeof u === 'string' && u !== '' && new URL(u, location.href).origin === location.origin;
    } catch {
      return false;
    }
  }

  /**
   * The portal's click menu answered an entry with a document whose global evrak no is already saved
   * (the menu can stay attached to another row with the same name and date): no copy is written, the
   * entry fails and is tried again. With the double-click download, which names the entry itself,
   * the same answer means the entry's own file is already there (see _downloadSingleItemOnce).
   */
  function wrongDocumentError(existingName, { existingDownloadId = null, globalNo = '' } = {}) {
    const err = new Error(
      `UYAP bu satır için başka bir satırın evrakını gönderdi (klasörde zaten bulunan “${existingName}”); kopya yazılmadı, evrak yeniden denenecek.`
    );
    err.code = 'WRONG_DOCUMENT';
    err.existingName = existingName;
    err.existingDownloadId = existingDownloadId;
    err.globalNo = globalNo;
    return err;
  }

  /**
   * The portal's click menu answered an attachment with the document another attachment of the same
   * name ("Ek 1" of another main document) already brought in this run: nothing is written, the
   * entry fails and is tried again; it is never saved as this attachment.
   */
  /** FNV-1a digest of a text (8 hex digits); used only to compare two values in memory. */
  function shortDigest(text) {
    let h = 0x811c9dc5;
    const s = String(text || '');
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  function wrongAttachmentError(globalNo) {
    const err = new Error(
      `UYAP bu ek için başka bir evrakın aynı adlı ekini (evrak no ${globalNo || '?'}) gönderdi; dosya yazılmadı, ek yeniden denenecek. Portal çift tıklama indirmesine izin vermediğinde “Kaydet” menüsü aynı adlı başka bir satırda kalabiliyor.`
    );
    err.code = 'WRONG_DOCUMENT';
    err.attachment = true;
    err.globalNo = globalNo;
    return err;
  }

  // Outcome of a document UYAP sent without an extension (see _resolveTypedRelPath).
  const TYPE_CHECK = Object.freeze({ FOUND: 'found', NOT_FOUND: 'notFound', FAILED: 'failed' });

  /**
   * Where an entry stands in the tree: its evrak id, whether it is a main document or an attachment
   * (and of which main document, at which position) and its folder. UYAP lists the same evrak in
   * several places (a main document in one folder, an attachment of other documents, an entry of
   * "Son 20 Evrak"); each place is a document of its own. Only the same place seen twice (the same
   * entry repeated, e.g. on another page) is a duplicate. The order of entries with the same date
   * changes each time the case is opened, so "the first one seen" must never decide what is kept.
   */
  function treePositionKey(item) {
    const folders = (Array.isArray(item.folderSegments) ? item.folderSegments : [])
      .map((seg) => stripFolderCount(seg))
      .join('/');
    const place = item.isAttachment
      ? `A:${item.parentEvrakId || item.parentRef || ''}:${Number(item.attachmentIndex) || 0}`
      : 'M';
    return `${item.inMemoryEvrakId}|${place}|${folders}`;
  }

  /** Global evrak no the tree tells for an entry: its own (main document) or its main document's. */
  function knownGlobalNo(item) {
    return String((item && (item.isAttachment ? item.parentGlobalNo : item.globalNo)) || '');
  }

  // Name of the file the details are written to (generated-files.js → GENERATED_NAMES.CASE_DETAILS).
  const CASE_DETAILS_FILE = 'dosya_ayrinti_bilgileri.txt';

  // What happened to each document of the last full run (item.runOutcome); kept in memory only.
  // NOT_SELECTED: left out by a selective download or "only new documents" (never downloaded).
  const RUN_OUTCOME = Object.freeze({
    DOWNLOADED: 'downloaded',
    SKIPPED: 'skipped',
    FAILED: 'failed',
    NOT_SELECTED: 'notSelected'
  });
  // What a run downloads: every document, the ones chosen on the selection page, or the new ones.
  const RUN_MODE = Object.freeze({ ALL: 'all', SELECTION: 'selection', NEW: 'new' });
  // Toolbar badge colour for "new documents since the last download".
  const NEW_BADGE_COLOR = '#2563eb';

  /** Documents in a row whose attachments the portal does not open, after which no more are tried. */
  const ATTACHMENT_FAILURE_STREAK_LIMIT = 3;

  // Told when the download history could not be written (the files themselves are saved all the same)
  const HISTORY_NOT_KEPT = 'İndirme geçmişi tarayıcıya kaydedilemedi; kaydedilen dosyalar bundan etkilenmez, ancak bu evraklar sonraki indirmede yeniden indirilebilir.';

  /** "A, B, C ve 4 evrak daha" */
  function listLabels(items, max = 12, wrap = (label) => label) {
    const labels = items.slice(0, max).map((it) => wrap(it.label));
    return labels.join(', ') + (items.length > max ? ` ve ${items.length - max} evrak daha` : '');
  }

  /** Thrown out of the download loop at a safe point when the page is to be reloaded or given to a waiting work. */
  function refreshSignal() {
    const err = new Error('Sayfa yenilenecek.');
    err.code = 'SESSION_REFRESH';
    return err;
  }

  class AsyncMutex {
    constructor() {
      this._queue = [];
      this._locked = false;
    }

    acquire() {
      return new Promise((resolve) => {
        if (!this._locked) {
          this._locked = true;
          resolve(() => this._release());
        } else {
          this._queue.push(resolve);
        }
      });
    }

    _release() {
      const next = this._queue.shift();
      if (next) {
        next(() => this._release());
      } else {
        this._locked = false;
      }
    }
  }

  /** Settings a running (or paused) download takes over at once; the others wait for the next run. */
  // The list of cases: the yargı türü read first (the form then tells which ones it offers),
  // and those of the portal known when the form cannot be read. Names as the form shows them.
  const { QUERY } = ns.portal.definitions;
  const { LIST_LIMIT_WARNING } = ns;
  const DEFAULT_LIST_KEYS = Object.freeze([...Object.keys(QUERY.TYPE_NAMES).filter((k) => /^\d+$/.test(k)), 'danistay']);
  const FIRST_LIST_KEY = DEFAULT_LIST_KEYS[0];
  const typeNameOf = (key) => QUERY.TYPE_NAMES[key] || `Yargı türü ${key}`;

  const LIVE_SETTING_KEYS = Object.freeze(['maxConcurrency', 'delayMs', 'showInPageOverlay', 'pageRefresh']);

  /** A document whose saving takes longer than this has its phases written to the log. */
  const SLOW_ITEM_MS = 20000;

  /** Kâtip's additions to the portal are told of a changed state at most this often. */
  const ADDITIONS_SHOW_MS = 3000;

  /**
   * So many downloads begun since the user pressed a button show that Chrome lets the portal start
   * several (the first one after a press needs no permission).
   */
  const MULTI_DOWNLOAD_KNOWN = 2;
  // How often a run that waits for UYAP's document store looks whether a short work waits for its page
  const STORAGE_LOOK_MS = 5000;
  const MULTI_DOWNLOAD_TEXT = 'Evrakın indirilmesi başlamadı. Chrome, adres çubuğunun yanında bu sitenin birden çok dosya indirmesi için izin soruyor olabilir. Soruda “İzin ver” seçildikten sonra “Devam et” düğmesine basılmalıdır; bekleyen evrak yeniden denenir.';

  class UyapContentController {
    constructor() {
      this.settings = { ...DEFAULT_SETTINGS };
      this.runStatus = RUN_STATUS.IDLE;
      this.portalStatus = PORTAL_STATUS.NO_CASE_OPEN;
      this.portalMessage = '';
      this.downloadMode = DOWNLOAD_MODE.PRIMARY_EVENTS;

      this.caseInfo = null;
      this.caseHash = '';
      this.pagination = { currentPage: 1, totalPages: 1, hasPagination: false };
      this.scanSummary = {
        mainDocCount: 0,
        attachmentCount: 0,
        uniqueCount: 0,
        duplicateRecentSkipped: 0,
        alreadyCompletedCount: 0,
        isAllPagesScanned: false,
        scannedPagesCount: 0
      };

      this.progress = {
        total: 0,
        completed: 0,
        skipped: 0,
        failed: 0,
        inFlight: 0,
        currentPage: 1,
        totalPages: 1,
        startedAt: 0
      };

      this.currentActionText = '';
      this.downloadsSincePress = 0;
      this.pauseReason = ''; // '' | 'USER' | 'SESSION_EXPIRED' | 'SESSION_MAYBE' | 'PORTAL' | 'ERROR_STREAK' | 'MULTI_DOWNLOAD'
      this.sessionOverHere = false; // found out by a run paused in this page, which keeps the portal's menu
      this.errorPageStreak = 0; // error pages (not a session end) in a row
      this.errorStreakGuardOff = false; // “Sonraki evrakları dene” chosen in this run
      this.deniedGuardOff = false; // the same, chosen when UYAP refused access
      this.streakDecision = ''; // answer to the error-streak (or refused access) pause: 'retry' | 'skip'
      this.sessionCheckpoint = null; // { pausedAt, completedCount, totalCount, reason } (no PII)
      this.warningBanner = '';
      this.lastError = '';
      this.recentLogs = [];
      this.fullLog = []; // every line since the page opened, oldest first (memory only)
      this.fullLogDropped = 0;
      // Lines not yet handed to the log of the browser session (session-log.js)
      this.unsentLog = [];
      this.logSentAt = 0;
      this.logTimer = null;
      // Parts of the portal's page told as not found, with the time of the last line about each
      this.mismatchAt = new Map();
      this.failedItems = []; // In-memory descriptors for retry (never persisted to disk)
      // Documents UYAP sent without an extension in this run: { label, outcome, ext, typeLabel, error }
      this.typeChecks = [];
      this.pdfCopies = [];
      // SHA-256 of the files saved for each document in this run (for archives that repeat them)
      this.docHashes = new Map();
      this.archiveApprovals = [];
      // Every planned document of the last full run (in memory; used again by "retry failed") and the
      // summary shown when it has finished (counts, size, case index and integrity report).
      this.lastRunItems = null;
      // Parties read from Taraf Bilgileri and details read from Dosya Ayrıntı Bilgileri for the case
      // outputs; memory only, never stored.
      this.lastParties = null;
      this.lastCaseDetails = null;
      this.runBytes = 0;
      this.runDownloadVia = '';
      this.finishSummary = null;

      // Keeping the session alive (SESSION_REFRESH): the query the case was opened from (seen when
      // the user pressed the query button; memory only), how many times this run reloaded the page,
      // and how many document entries each page of the tree held when it was read.
      this.lastQuery = null;
      this.refreshCount = 0;
      this.refreshEnabled = false;
      this.refreshRequested = false;
      // Giving way to a short work that waits (shared/work-order.js): the query the case is found by again
      // (null: the run keeps its page), whether the page is to be given up at the next safe point (yieldAsked:
      // for a paused run, asked by the background), whether documents are being downloaded, the record of a
      // run that came back paused and has not opened its case yet; resumedRun: gone on with after a page load
      this.refreshQuery = null;
      this.yieldAsked = false;
      this.yieldOff = false;
      this.downloading = false;
      this.awayRecord = null;
      this.resumedRun = false;
      this.retryRun = false; // the documents that failed are tried again
      this.pageFileCounts = new Map();
      // Documents settled since this page was loaded: a reloaded page downloads at least one before
      // it may be reloaded again (no reload loop when finding the case takes long).
      this.settledSinceLoad = 0;

      this.abortController = null;
      this.pauseResolvers = [];
      // Long paths: what the user is asked while the run waits, and the callback for the answer
      this.namingDecision = null;
      this.namingChoiceResolver = null;
      // A case without a download history whose folder needs a look before the download:
      // what the user is asked, the callback for the answer, and whether the files found in the
      // chosen folder are skipped even with "Daha önce indirilen evrakları atla" off
      this.preCheck = null;
      this.preCheckResolver = null;
      this.forceSkipExisting = false;
      this.uiMutex = new AsyncMutex();

      // Active download waiters keyed by triggerToken
      this.downloadWaiters = new Map();

      // Session-scoped sets (cleared on new case)
      this.sessionPlanner = null;
      this.writeTarget = null; // null: Chrome download folder | 'root' | the key of a folder chosen on the sync page
      this.sessionSeenEvrakIds = new Set();
      this.sessionCompletedHashes = new Set();
      // Documents of the current run found in the chosen folder (see _folderPresenceSet).
      this.folderPresence = null;

      // Selective download and new documents: what this run downloads (RUN_MODE; with a
      // selection, the identities chosen — memory only, and in the session refresh record), the new
      // documents of the open case ({ baseline, at, count, exact }), the identities of the last
      // folder-sync listing (kept as "known" when the sync is applied) and the last automatic check.
      this.runMode = RUN_MODE.ALL;
      this.runSelection = null;
      this.newInfo = null;
      this.lastManifestHashes = null;
      this.autoCheckSignature = '';
      this.autoCheckTimer = null;
      this.badgeText = '';

      // Queue of cases: its record as last answered by the background and whether this tab
      // runs it; the case of it this page works on ({ h, action, decision, merge, opened } —
      // action: how the case was left early); work between cases; waiting for the case's merge page
      // (and whether that page has taken what it needs); the result list on screen; why the last
      // run failed.
      this.queue = null;
      this.queueIsMine = false;
      this.queueRun = null;
      this.queueWaiting = false;
      this.queueMergeWait = false;
      this.mergeJobTaken = false;
      this.caseList = null;
      this.lastErrorCode = '';

      // Hearings: the step of a hearings run under way, and how long other work is refused (see
      // hearingStep). Nothing found is kept here: the hearings page holds it.
      this.hearingLeaseUntil = 0;
      this.hearingStepController = null;

      // Watching cases: the check running in this page ({ controller, id, lists: queries
      // whose list was read in it }); the question of the session start being shown; the notices.
      this.watchRun = null;
      this.watchAsking = false;
      this.watchNotice = ns.createWatchNotice();
      // Identities read by the last full scan of the open case (scanAllPagesPreStart), and the
      // attachments of its main documents (selection.attachmentsOf)
      this.lastScanHashes = null;
      this.lastScanAttachments = null;
      // The count of all pages (“Tüm sayfaları say”): { caseHash, totalPages, pages: page → signature,
      // items, summary }. Memory only; let go when it no longer holds (selection.fullScanHolds)
      this.fullScan = null;
      // What the last full reading of the open case's tree found, row by row (the Evrak tab's
      // additions): { caseHash, totalPages, mains (main documents per page), byRef: page|place →
      // { base, h } } — base: the identity made from the row alone, h: the one the whole list gave it
      this.treeKnown = null;

      // Background keepalive port
      this.bgPort = null;
      this.heartbeatTimer = null;

      this.overlay = new InPageOverlayPill({
        onPause: () => this.pauseBatch(),
        onResume: async () => {
          if (
            this.pauseReason === 'SESSION_EXPIRED' &&
            !window.confirm('UYAP Vatandaş Portal\'a yeniden giriş yaptınız mı?\n\nGiriş yapmadan devam edilirse portal yine hata sayfası döndürür ve indirme tekrar duraklar.')
          ) {
            return;
          }
          // Its turn is asked for, as when it is asked for on a page: another work may go on meanwhile
          this._inTurn({ type: MSG.RESUME_BATCH }, () => this.resumeBatch())
            .then((got) => (got.queued ? this._tellOnCard(got.queued.text) : null))
            .catch((err) => {
              const text = (err && err.message) || String(err);
              this._log('warn', text, { general: true });
              this._tellOnCard(text);
            });
        },
        onStop: () => this.stopBatch(),
        onOpenIndex: () => {
          const fs = this.finishSummary;
          const id = fs && fs.outputs ? fs.outputs.indexDownloadId : null;
          this._sendBgMessage(MSG.OPEN_INDEX_PAGE, fs && fs.target === 'downloads'
            ? { caseHash: this.caseHash, showDownload: Number.isInteger(id) ? id : 0 }
            : { caseHash: this.caseHash, active: true }).catch(() => null);
        }
      });

      bridge.init({
        requestNonce: () => this._sendBgMessage(MSG.PREPARE_MAIN_BRIDGE),
        warn: (text) => this._log('warn', text)
      });
      compat.onMismatch((entry) => this._logMismatch(entry));
      this.settingsReady = this._loadInitialSettings();
      // Every wait of the extension in this tab goes through the background wake service.
      this.wakeCallbacks = new Map();
      this.wakeSeq = 0;
      globalThis.UyapDownloader.scheduleWake = (ms, cb) => this._scheduleWake(ms, cb);
      // Settings saved elsewhere (popup closed while typing, another UYAP tab) are picked up at once.
      chrome.storage.onChanged.addListener((changes, area) => {
        const change = area === 'local' ? changes[STORAGE_KEYS.SETTINGS] : null;
        if (change && change.newValue) {
          this.settings = this._settingsForRun(sanitizeSettings(change.newValue));
          this._emitStateUpdate();
        }
      });
      this._setupRuntimeListeners();
      pageState.watchFailedRequests();
      window.addEventListener('pagehide', () => this._sendLog());
      document.addEventListener('visibilitychange', () => { if (document.hidden) this._sendLog(); });
      // The query the user makes last (button and form values); memory only.
      portalQuery.watchQueries((query) => { this.lastQuery = query; });
      // New documents are looked for when a case window opens (no clicks; see _scheduleAutoCheck).
      this._setupAutoCheck();
      // Kâtip's additions to the portal's pages, when the user chose them
      this._setupPortalAdditions();
      // The page goes on with the work whose turn it is.
      this.settingsReady.catch(() => {}).then(() => this._continueWork()).catch((err) => this._log('error', `Süren iş sürdürülemedi: ${(err && err.message) || err}`, { general: true }));
      // A download of the page before this one is over when nothing here goes on with it: told once, after
      // the works kept over a page load had their turn (they tell their own state)
      this.settingsReady.catch(() => {}).then(() => sleep(STARTED_TELL_MS)).then(() => this._emitStateUpdate()).catch(() => {});
    }

    /**
     * On load: the background is asked whose turn it is (WORK_TURN), and that work goes on here, if it is
     * this tab's. When it does not answer, every work kept over a page load is asked for its own
     * record, one after another, as each of them looks for a work of this tab only.
     */
    async _continueWork() {
      let turn = null;
      for (let i = 0; i < 3 && !turn; i += 1) {
        if (i) await sleep(700);
        const resp = await this._sendBgMessage(MSG.WORK_TURN).catch(() => null);
        if (resp && resp.ok) turn = resp;
        // Answered, but not now (the agreement is not accepted): the works look at that themselves
        else if (resp) break;
      }
      if (!turn) return this._continueKeptWorks();
      switch (turn.run) {
        case 'refresh':
          await this._resumeIfRefreshed({ paused: turn.paused === true }).catch(() => {});
          return this._continueQueue();
        case 'queue': return this._continueQueue();
        case 'syncOpen': return this._continueSyncOpen();
        case 'hide': return this._continueHideJob();
        case 'watch': return this._continueWatch();
        case 'request': return this._runTurn(turn.id);
        default: return this._continueWatch({ mayRun: false });
      }
    }

    _continueKeptWorks() {
      // A page reloaded by Kâtip to keep the session alive finds its way back to the case and goes on.
      // A page reloaded for the next case of a queue opens that case.
      return this.settingsReady
        .then(() => this._resumeIfRefreshed())
        .catch(() => {})
        .then(() => this._continueQueue())
        .catch((err) => this._log('error', `Dava kuyruğu sürdürülemedi: ${(err && err.message) || err}`))
        // A case being opened for a folder sync (the portal's menu reloaded the page on the way)
        .then(() => this._continueSyncOpen())
        .catch(() => false)
        // Hiding cases asked for on the extension's pages (the portal's menu reloaded the page on the way)
        .then((opening) => (opening ? true : this._continueHideJob()))
        .catch(() => false)
        .then((busy) => (busy ? null : this._continueWatch()))
        .catch((err) => this._log('error', `Dava takibi sürdürülemedi: ${(err && err.message) || err}`, { general: true }));
    }

    async _loadInitialSettings() {
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
        if (stored && stored[STORAGE_KEYS.SETTINGS]) {
          this.settings = sanitizeSettings(stored[STORAGE_KEYS.SETTINGS]);
        }
      } catch {
        // Keep defaults
      }
    }

    _ensureBackgroundPort() {
      if (this.bgPort) return;
      try {
        const port = chrome.runtime.connect({ name: PORT_NAMES.CONTENT_SESSION });
        this.bgPort = port;

        port.onMessage.addListener((msg) => {
          if (msg && msg.type === MSG.DOWNLOAD_EVENT) {
            this._handleDownloadEvent(msg.payload);
          } else if (msg && msg.type === MSG.WAKE) {
            const fire = this.wakeCallbacks.get(msg.id);
            if (fire) fire();
          }
        });

        port.onDisconnect.addListener(() => {
          this.bgPort = null;
          if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
          }
          // Reconnect automatically if batch is still active
          if (this._isRunActive() || this._hearingsRunning() || this.hideRunning || this.syncOpening) {
            setTimeout(() => this._ensureBackgroundPort(), 500);
          }
        });

        this.heartbeatTimer = setInterval(() => {
          if (this.bgPort) {
            try {
              this.bgPort.postMessage({ type: MSG.HEARTBEAT, runStatus: this.runStatus });
            } catch {
              // Handled by onDisconnect
            }
          }
        }, LIMITS.PORT_HEARTBEAT_MS);
      } catch {
        this.bgPort = null;
      }
    }

    /**
     * Schedules cb after ms. A normal timer is always armed (it fires on time in a visible tab);
     * while the background connection is open, the service worker is asked to send a wake-up as
     * well, which arrives on time even when Chrome throttles this hidden tab. Whichever comes
     * first ends the wait. Long waits are split so the service worker never idles out meanwhile.
     */
    _scheduleWake(ms, cb) {
      const deadline = Date.now() + Math.max(0, Number(ms) || 0);
      let done = false;
      let wakeId = null;
      let timer = null;

      const cleanup = () => {
        if (timer) clearTimeout(timer);
        if (wakeId !== null) this.wakeCallbacks.delete(wakeId);
        wakeId = null;
      };
      const fire = () => {
        if (done) return;
        const remaining = deadline - Date.now();
        if (remaining > 15) {
          cleanup();
          arm(remaining);
          return;
        }
        done = true;
        cleanup();
        cb();
      };
      const arm = (delay) => {
        timer = setTimeout(fire, delay);
        if (this.bgPort) {
          wakeId = (this.wakeSeq += 1);
          this.wakeCallbacks.set(wakeId, fire);
          try {
            this.bgPort.postMessage({ type: MSG.WAKE_REQUEST, id: wakeId, ms: Math.min(delay, 20000) });
          } catch {
            this.wakeCallbacks.delete(wakeId);
            wakeId = null;
          }
        }
      };

      arm(Math.max(0, deadline - Date.now()));
      return () => {
        done = true;
        cleanup();
      };
    }

    /** A download run is in progress (also while paused or waiting for a naming decision). */
    _isRunActive() {
      return (
        this.runStatus === RUN_STATUS.RUNNING ||
        this.runStatus === RUN_STATUS.PAUSED ||
        this.runStatus === RUN_STATUS.AWAITING_DECISION
      );
    }

    _closeBackgroundPortIfIdle() {
      // The works that open it again when it drops (onDisconnect above) are the works it is kept for
      if (this._isRunActive() || this._hearingsRunning() || this.hideRunning || this.syncOpening) {
        return;
      }
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.bgPort) {
        try {
          this.bgPort.disconnect();
        } catch {
          // ignore
        }
        this.bgPort = null;
      }
    }

    /** @param {{ general?: boolean }} [opts] general: a line of the queue, not of the case open now */
    _log(level, text, { general = false } = {}) {
      // Names marked in the line (logNames.mark): shown as they are; the activity log gets the line without them
      const bare = logNames.bare(text);
      const entry = {
        ts: Date.now(),
        level,
        text: logNames.shown(text)
      };
      this.recentLogs.unshift(entry);
      if (this.recentLogs.length > LIMITS.MAX_RECENT_LOGS) {
        this.recentLogs.length = LIMITS.MAX_RECENT_LOGS;
      }
      this.fullLog.push(entry);
      if (this.fullLog.length > LIMITS.MAX_FULL_LOG) {
        const drop = this.fullLog.length - LIMITS.MAX_FULL_LOG + 1000;
        this.fullLog.splice(0, drop);
        this.fullLogDropped += drop;
      }
      this.unsentLog.push({ ...entry, c: general ? '' : (this.caseInfo && this.caseInfo.title) || '', ...(bare === null ? {} : { a: bare }) });
      // Told at once when it matters (the page may go away), otherwise at most once a second. In a
      // hidden tab at once as well: Chrome may hold its timers back for a minute.
      if (level === 'error' || level === 'warn' || document.hidden || Date.now() - this.logSentAt > 1000) this._sendLog();
      else if (!this.logTimer) this.logTimer = setTimeout(() => this._sendLog(), 1000);
      if (!general) this._scheduleCaseLogSave(level);
    }

    /**
     * While a run writes into the chosen folder, the case's log.txt is brought up to date every 30
     * seconds, and a few seconds after a warning or an error: the log of the browser session is in
     * memory only and is gone if the extension goes down. (In Chrome's download folder every writing
     * is a file of its own: written at the end and at a pause, as before.)
     */
    _scheduleCaseLogSave(level) {
      if (!this.caseLogTitle || !this.writeTarget || !this._isRunActive()) return;
      const urgent = level === 'warn' || level === 'error';
      if (this.caseLogTimer && (!urgent || this.caseLogTimerUrgent)) return;
      clearTimeout(this.caseLogTimer);
      this.caseLogTimerUrgent = urgent;
      this.caseLogTimer = setTimeout(() => {
        this.caseLogTimer = null;
        this._saveCaseLog();
      }, urgent ? 2000 : 30000);
    }

    /** The page is reloaded for every case of a queue: the background keeps the log of them all. */
    _sendLog() {
      clearTimeout(this.logTimer);
      this.logTimer = null;
      if (!this.unsentLog.length) return;
      const entries = this.unsentLog.splice(0);
      this.logSentAt = Date.now();
      try {
        chrome.runtime.sendMessage({ type: MSG.APPEND_LOG, entries }).catch(() => {});
      } catch {
        // The extension was reloaded: this page is no longer its own
      }
    }

    /**
     * The case's log goes into its folder from now on (or no longer, by the settings): log.txt in the
     * chosen folder, a file of its own for this run in Chrome's download folder. Nothing waits for
     * the writing: the background does it, one after another, also when this page is gone.
     * @param {object[]} items planned entries: they tell the case folder
     */
    _beginCaseLog(items, { resumed = false } = {}) {
      const title = (this.caseInfo && this.caseInfo.title) || '';
      const names = this._caseFolderNamesOf(items || []);
      const on = this.settings.saveCaseLog && names;
      this.caseLogTitle = on ? title : '';
      this.caseLogFailed = false;
      this.caseLogOthersTold = false;
      if (!title) return;
      if (!on) {
        this._sendBgMessage(MSG.SAVE_CASE_LOG, { file: { title, stop: true } }).catch(() => {});
        return;
      }
      const where = this.writeTarget
        ? { key: this.writeTarget }
        // Every writing is a download of its own there: the first one is at the end (or at a pause).
        : { downloads: true, rootFolderName: names.rootFolderName, later: true };
      this._saveCaseLog({ ...where, caseFolderName: names.caseFolderName, since: this.runLogSince || 0, resumed });
    }

    /** The lines since the last time are written; what cannot be written now waits. */
    async _saveCaseLog(where = {}) {
      if (!this.caseLogTitle) return;
      this._sendLog();
      const resp = await this._sendBgMessage(MSG.SAVE_CASE_LOG, { file: { ...where, title: this.caseLogTitle, until: Date.now() } })
        .catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
      if (resp && Array.isArray(resp.others) && resp.others.length && !this.caseLogOthersTold) {
        this.caseLogOthersTold = true;
        const list = resp.others.map((o) => `${o.name} (${o.owner ? `“${o.owner}” davasının kaydı` : 'Kâtip’in oluşturmadığı bir dosya'})`).join(', ');
        this._log('warn', `Dava klasöründe bu davaya ait olmayan işlem kaydı dosyası var: ${list}. Dosyaya dokunulmadı; bu davanın kaydı ${resp.name} dosyasına yazılıyor.`);
      }
      if ((!resp || !resp.ok) && !this.caseLogFailed) {
        this.caseLogFailed = true;
        this._log('warn', `İşlem kaydı dava klasörüne yazılamadı: ${(resp && resp.error) || 'bilinmeyen hata'} Yazılamayan satırlar bir sonraki yazmada eklenir; işlem kaydı sayfasında da durur.`);
      }
    }

    _logRunSettings() {
      this._log('info', `Bu indirmede uygulanan ayarlar${this.queueRun ? ' (kuyruğun başladığı ayarlar)' : ''}: ${runSettingsText(this.settings, Boolean(this.writeTarget))}.`);
    }

    /**
     * Writes down what the portal shows when something went wrong: the kinds of error the portal
     * gives are learned from it. At most once in 20 seconds.
     */
    _logPageState(why) {
      const now = Date.now();
      if (now - (this.pageStateAt || 0) < 20000) return;
      this.pageStateAt = now;
      let page = '';
      try {
        page = pageState.describePage();
      } catch (err) {
        page = `okunamadı (${(err && err.message) || err})`;
      }
      const failed = pageState.recentFailedRequests(120000).slice(-6).map((f) => `${f.path} → ${f.status}`);
      this._log('warn', `Portalın o andaki durumu (${why}): ${page}${failed.length ? `; hata veren istekler: ${failed.join(', ')}` : ''}.`);
      this._checkPortalParts();
    }

    /** Writes down what the screens on view do not hold although Kâtip needs it. */
    _checkPortalParts() {
      try {
        compat.check().forEach((entry) => this._logMismatch(entry));
      } catch (err) {
        this._log('warn', `UYAP sayfasının yapısı denetlenemedi: ${(err && err.message) || err}`, { general: true });
      }
    }

    /**
     * A part of the portal's page that was not found. The line names the screen and the part only,
     * without the case; the same part is told once in ten minutes.
     */
    _logMismatch(entry) {
      const key = `${entry.screen}|${entry.part}`;
      const now = Date.now();
      if (now - (this.mismatchAt.get(key) || -Infinity) < 600000) return;
      this.mismatchAt.set(key, now);
      this._log('warn', compat.mismatchText(entry), { general: true });
    }

    /*
     * Kâtip's additions to the portal (src/portal/additions.js, content/portal-items.js): made only
     * after the agreement was accepted and while the user's choice has them on for the screen
     * (shared/portal-additions.js); taken away at once when the choice is turned off. A place not found
     * is told once in the log; the portal goes on working.
     */
    _setupPortalAdditions() {
      const pa = ns.portalAdditions;
      if (!pa || !ns.portal.additions || !ns.portalItems) return;
      let prefs = pa.normalize(null);
      let accepted = false;
      this.portalItems = ns.portalItems.create(this._portalItemsEnv());
      const keeper = ns.portal.additions.keepOnPage({
        // The Evrak tab's additions stay away while a work of Kâtip runs in this tab (it walks the
        // tree); they come back when it ends (_emitStateUpdate)
        isOn: (screen) => accepted && pa.isOn(prefs, screen) && !(screen === 'evrak' && this._katipBusy()),
        build: this.portalItems.build,
        onMissing: (entry) => this._log('warn', ns.portal.additions.missingText(entry, null), { general: true })
      });
      this.portalKeeper = keeper;
      const apply = () => {
        if (accepted && pa.anyOn(prefs)) {
          if (keeper.running) keeper.reconcile();
          else keeper.start();
        } else {
          keeper.stop();
          keeper.clear();
        }
      };
      const load = async () => {
        const got = await chrome.storage.local.get(STORAGE_KEYS.PORTAL_ADDITIONS).catch(() => ({}));
        prefs = pa.normalize(got && got[STORAGE_KEYS.PORTAL_ADDITIONS]);
        accepted = isAgreementAccepted(await readAgreementRecord());
        apply();
      };
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && (changes[STORAGE_KEYS.PORTAL_ADDITIONS] || changes[STORAGE_KEYS.AGREEMENT])) load().catch(() => {});
      });
      load().catch(() => {});
    }

    /** What Kâtip's additions may ask and do (content/portal-items.js): only what Kâtip already does. */
    _portalItemsEnv() {
      let countsAt = 0;
      let countsCache = null;
      const counts = async (hs = []) => {
        if (!hs.length && countsCache && Date.now() - countsAt < 15000) return countsCache;
        const resp = await this._sendBgMessage(MSG.PORTAL_COUNTS, { hs, docs: [] });
        if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'Kâtip’ten yanıt alınamadı.');
        if (!hs.length) { countsCache = resp; countsAt = Date.now(); }
        return resp;
      };
      const openPage = (page, { caseHash = '', hash = '', draft = null } = {}) =>
        this._sendBgMessage(MSG.PORTAL_OPEN_PAGE, draft ? { page, caseHash, hash, draft } : { page, caseHash, hash }).catch(() => null);

      // The states of the rows of the result list: asked together (one message for the rows drawn),
      // kept a few seconds
      const rowCache = new Map();
      const waiting = new Map();
      let flushTimer = null;
      const flush = async () => {
        flushTimer = null;
        const batch = new Map(waiting);
        waiting.clear();
        const resp = await counts([...batch.keys()]).catch(() => null);
        for (const [h, done] of batch) {
          const c = resp && resp.cases ? resp.cases[h] || null : null;
          if (c) rowCache.set(h, { at: Date.now(), c });
          for (const fn of done) fn(c);
        }
      };
      const rowCounts = (h) => {
        const hit = rowCache.get(h);
        if (hit && Date.now() - hit.at < 5000) return Promise.resolve(hit.c);
        return new Promise((resolve) => {
          waiting.set(h, [...(waiting.get(h) || []), resolve]);
          if (!flushTimer) flushTimer = setTimeout(flush, 60);
        });
      };
      const busyNow = () => this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING || Boolean(this.watchRun) ||
        this._hearingsRunning() || Boolean(this.queueRun || this.queueWaiting || this.queueMergeWait || this.hideRunning || this.syncOpening);
      const listMenu = () => (portalQuery.isDanistayQueryPage() ? 'danistay' : 'dosya');
      // The query the list on screen was made with (the queue and the watch open its cases with it)
      const listQuery = () => {
        const menu = listMenu();
        const q = this.lastQuery && this.lastQuery.menu === menu ? this.lastQuery : portalQuery.readVisibleQueryForm();
        if (!portalQuery.isValidQuery(q)) throw new Error('Dava listesinin hangi sorguyla açıldığı anlaşılamadı. Sorgu yeniden yapılmalıdır.');
        return q;
      };
      // A row's case window is opened by the portal's own “Dosya Görüntüle” (as the queue opens a case)
      const openRowCase = async (row, anchor) => {
        if (!caseList.openListRow(anchor)) throw new Error('Satırın “Dosya Görüntüle” düğmesi bulunamadı.');
        const until = Date.now() + 20000;
        while (Date.now() < until) {
          await sleep(300);
          const info = caseWindow.openCaseInfo();
          if (info && info.title && (await sha256Hex(buildCaseSignature(info.title))) === row.h) return;
        }
        throw new Error('Dava dosyası penceresi açılamadı; dava portalda açıldıktan sonra yeniden denenebilir.');
      };

      const env = {
        gone: () => {
          try {
            return !(chrome.runtime && chrome.runtime.id);
          } catch {
            return true;
          }
        },
        openPage,
        rowCounts,
        forget: (hs) => { for (const h of hs || []) rowCache.delete(h); },
        listInfo: () => ({ menu: listMenu(), busy: busyNow() }),
        rowCase: async (anchor) => {
          const r = caseList.caseOfListRow(anchor);
          if (!r || !r.title) return null;
          return { ...r, h: await sha256Hex(buildCaseSignature(r.title)) };
        },
        listAct: (name, rows, anchor) => this._portalListAct(env, { name, rows, anchor, listQuery, openRowCase, busyNow }),
        // The Evrak tab: its rows as Kâtip knows them, what is done with the chosen documents
        evrakRows: () => this._evrakRowsNow(),
        evrakDocOf: async (anchor) => {
          const rows = await this._evrakRowsNow();
          return rows ? rows.byEl.get(anchor) || null : null;
        },
        evrakInfo: () => ({ busy: busyNow() }),
        evrakAct: (name, docs, caseHash) => this._portalEvrakAct(name, docs, caseHash),
        onPortalTab: (fn) => ns.portal.additions.onCaseTabClick(fn),
        // A row of Duruşma Sorgulama: the calendar file is saved by the Duruşmalar page (its way of
        // saving), the reminder is made on the Hatırlatıcılar page; the hearing goes there in memory
        hearingAct: async (name, anchor) => {
          if (!isAgreementAccepted(await readAgreementRecord())) throw new Error(AGREEMENT_REQUIRED_MESSAGE);
          const r = portalHearings.hearingOfRow(anchor);
          if (!r) throw new Error('Duruşma satırı okunamadı.');
          const pad = (n) => String(n).padStart(2, '0');
          const hearing = { day: `${r.date.y}-${pad(r.date.mo)}-${pad(r.date.d)}`, time: `${pad(r.date.h)}:${pad(r.date.mi)}`, unit: r.unit, no: r.no, type: r.type };
          if (name === 'ics') {
            await openPage('hearings', { draft: { hearing } });
            return 'Takvim dosyası Duruşmalar sayfasında kaydedilir; sonuç orada yazar.';
          }
          // The case as the result list names it (the same digest as its notes and reminders)
          const title = [r.no, r.unit, r.type].filter(Boolean).join(' - ');
          await openPage('reminders', { draft: { h: await sha256Hex(buildCaseSignature(title)), title, hearing } });
          return '';
        },
        counts: () => counts(),
        frameUrl: (kind) => chrome.runtime.getURL(`src/case-tab/case-tab.html?k=${kind === 'hatirlaticilar' ? 'hatirlaticilar' : 'notlar'}`),
        caseNow: async () => {
          const info = caseWindow.openCaseInfo();
          if (!info || !info.title) return null;
          const h = await sha256Hex(buildCaseSignature(info.title));
          const c = ((await counts([h]).catch(() => null)) || { cases: {} }).cases[h] || {};
          const same = h === this.caseHash;
          return {
            caseHash: h,
            watched: Boolean(c.watched),
            downloadedAt: c.downloadedAt || 0,
            canIndex: Boolean(c.downloadedAt),
            newCount: same && this.newInfo ? Number(this.newInfo.count) || 0 : 0,
            // Only one page was read, or attachments are counted as UYAP announces them
            newAbout: Boolean(same && this.newInfo && (!this.newInfo.exact || this.newInfo.announced)),
            busy: this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING || Boolean(this.watchRun) || this._hearingsRunning() ||
              Boolean(this.hideRunning || this.syncOpening)
          };
        },
        act: async (name) => {
          if (!isAgreementAccepted(await readAgreementRecord())) throw new Error(AGREEMENT_REQUIRED_MESSAGE);
          if (this._isRunActive() || this.watchRun || this._hearingsRunning()) throw new Error('Bu sekmede Kâtip’in bir işi sürüyor; bitince yeniden deneyin.');
          if (name === 'index' || name === 'sync' || name === 'select') {
            // The case on screen, not the one last read in this tab (another case after a queue)
            const info = caseWindow.openCaseInfo();
            if (!info || !info.title) throw new Error('Açık dava dosyası okunamadı.');
            const h = await sha256Hex(buildCaseSignature(info.title));
            // With the case in its address: a page left open on another case reads this one
            if (name === 'select') return openPage('case', { caseHash: h }).then(() => '');
            await this._sendBgMessage(MSG.OPEN_INDEX_PAGE, name === 'sync' ? { caseHash: h, sync: true } : { caseHash: h, active: true });
            return '';
          }
          if (name === 'watch') {
            await this.refreshCurrentPageScan(false);
            const got = await this._inTurn({ type: MSG.WATCH_OPEN_CASE }, () => this.watchOpenCase());
            this.portalKeeper.update();
            return got.queued ? got.queued.text : 'Dava takibe alındı; evrak listesi okunuyor.';
          }
          if (name === 'download' || name === 'onlyNew') {
            if (!(await ns.pageRefreshUi.beforeLongRun(this.watchNotice).catch(() => false))) return '';
            await this.refreshCurrentPageScan(false);
            const target = await this._writeTargetOrFolderPage();
            const got = await this._inTurn({ type: MSG.START_BATCH, onlyNew: name === 'onlyNew' }, () => {
              this.writeTarget = target;
              return this._beginRun(() => this.startBatch(null, { onlyNew: name === 'onlyNew' }));
            });
            return got.queued ? got.queued.text : 'İndirme başladı; ilerleme sayfadaki Kâtip kartında ve eklenti penceresinde görünür.';
          }
          return '';
        }
      };
      return env;
    }

    /**
     * What the Evrak tab's additions do, with the documents chosen there (identities only):
     * download them (as the Açık dava page's “Seçilenleri indir”), a note of one of them (in Kâtip's
     * Notlar tab of this window), or read the whole list (its rows' marks need it on a tree of more
     * pages). Only from the case open now.
     */
    async _portalEvrakAct(name, docs, caseHash) {
      if (!isAgreementAccepted(await readAgreementRecord())) throw new Error(AGREEMENT_REQUIRED_MESSAGE);
      if (this._katipBusy()) throw new Error('Bu sekmede Kâtip’in bir işi sürüyor; bitince yeniden deneyin.');
      const rows = await this._evrakRowsNow();
      if (!rows || rows.caseHash !== caseHash) throw new Error('Açık dava dosyası değişti; seçim yeniden yapılmalıdır.');
      const list = (Array.isArray(docs) ? docs : []).filter((d) => d && /^[0-9a-f]{64}$/.test(String(d.h || '')));
      if (name === 'read') {
        if (!(await ns.pageRefreshUi.beforeLongRun(this.watchNotice).catch(() => false))) return '';
        const got = await this._inTurn({ type: MSG.SCAN_ALL_PAGES }, () => this.scanAllPagesPreStart());
        this._evrakCache = null;
        if (got.queued) return got.queued.text;
        return this.treeKnown && this.treeKnown.caseHash === caseHash ? 'Evrak listesi okundu.' : 'Evrak listesi okunamadı.';
      }
      if (name === 'download') {
        if (!list.length) throw new Error('Evrak seçilmedi.');
        if (!(await ns.pageRefreshUi.beforeLongRun(this.watchNotice).catch(() => false))) return '';
        await this.refreshCurrentPageScan(false);
        if (this.caseHash !== caseHash) throw new Error('Açık dava dosyası değişti; seçim yeniden yapılmalıdır.');
        const target = await this._writeTargetOrFolderPage();
        const selection = [...new Set(list.map((d) => d.h))];
        const got = await this._inTurn({ type: MSG.START_BATCH, selection }, () => {
          this.writeTarget = target;
          return this._beginRun(() => this.startBatch(null, { selection }));
        });
        return got.queued ? got.queued.text : 'İndirme başladı; ilerleme sayfadaki Kâtip kartında ve eklenti penceresinde görünür.';
      }
      if (name === 'note' && list.length === 1) {
        const d = list[0];
        const doc = { h: d.h, label: String(d.label || ''), date: String(d.date || ''), type: String(d.type || ''), evrakNo: String(d.evrakNo || ''), globalNo: String(d.globalNo || ''), att: d.isAttachment === true };
        // The Notlar tab of this window opens a note of the document (it answers once it is ready)
        const until = Date.now() + 10000;
        while (Date.now() < until) {
          const resp = await chrome.runtime.sendMessage({ type: MSG.CASE_TAB_ACTION, k: 'notes', doc }).catch(() => null);
          if (resp && resp.ok) return '';
          await sleep(300);
        }
        throw new Error('Kâtip’in Notlar sekmesi yanıt vermedi; sekme açıldıktan sonra yeniden denenebilir.');
      }
      throw new Error('Geçersiz istek.');
    }

    /**
     * What the additions of the result list do, with the cases of their rows: only what Kâtip
     * already does — the queue (“İndir”, “Seçilenleri indir”), the watch, a note or reminder on Kâtip's
     * page, the index, the folder sync, the hiding page (which asks as always).
     */
    async _portalListAct(env, { name, rows, anchor, listQuery, openRowCase, busyNow }) {
      if (!isAgreementAccepted(await readAgreementRecord())) throw new Error(AGREEMENT_REQUIRED_MESSAGE);
      const list = (Array.isArray(rows) ? rows : []).filter((r) => r && /^[0-9a-f]{64}$/.test(String(r.h || '')) && r.title);
      if (!list.length) throw new Error('Seçili dava yok.');
      const one = list[0];
      if (name === 'note' || name === 'reminder') {
        await env.openPage(name === 'note' ? 'notes' : 'reminders', { draft: { h: one.h, title: one.title } });
        return '';
      }
      if (name === 'index') {
        await this._sendBgMessage(MSG.OPEN_INDEX_PAGE, { caseHash: one.h, active: true });
        return '';
      }
      if (busyNow()) throw new Error('Bu sekmede Kâtip’in bir işi sürüyor; bitince yeniden deneyin.');
      if (name === 'hide') {
        const q = listQuery();
        const key = String((q.fields && q.fields[QUERY.ESAS_FIELDS.TYPE]) || '');
        if (q.menu !== 'dosya' || !/^\d{1,4}$/.test(key)) throw new Error('Danıştay dava dosyaları portal üzerinden gizlenemez.');
        await env.openPage('hidden', { draft: { rows: list.map((r) => ({ h: r.h, key, no: r.no, court: r.court, type: r.type, opened: r.opened || '', status: r.status })) } });
        return 'Seçilen davalar “Dosya gizliliği” sayfasında işaretli olarak açıldı; gizleme orada onaylanır.';
      }
      if (name === 'select' || name === 'sync') {
        await openRowCase(one, anchor);
        if (name === 'select') {
          await env.openPage('case', { caseHash: one.h });
          return '';
        }
        return env.act('sync');
      }
      if (name === 'watch' || name === 'unwatch') {
        const before = await this._sendBgMessage(MSG.GET_WATCH).catch(() => null);
        if (name === 'unwatch') {
          for (const r of list) await this._watchAction({ type: 'remove', h: r.h });
          return list.length > 1 ? `${list.length} dava takipten çıkarıldı.` : 'Dava takipten çıkarıldı.';
        }
        const query = listQuery();
        const prefs = await readWatchPrefs();
        const had = new Set(before && before.watch ? before.watch.cases.map((c) => c.h) : []);
        const total = had.size + list.filter((r) => !had.has(r.h)).length;
        if (total > caseWatch.MANY_CASES) {
          const choice = await this.watchNotice.show({ title: 'Kâtip: çok sayıda dava', text: caseWatch.manyCasesText(total), buttons: [{ id: 'no', label: 'Vazgeç' }, { id: 'yes', label: 'Takibe al', primary: true }] }).catch(() => 'no');
          if (choice !== 'yes') return '';
        }
        const resp = await this._watchAction({ type: 'add', cases: list.map((r) => ({ h: r.h, q: 0, no: r.no || '', title: r.title || '' })), queries: [query], every: prefs.every, time: prefs.time });
        if (!resp || !resp.ok) throw new Error(list.length > 1 ? 'Seçilen davalar zaten takip ediliyor.' : 'Dava zaten takip ediliyor.');
        const added = list.filter((r) => !had.has(r.h));
        // The title the digest was made from: the watch page finds the case's name by it
        for (const r of added) this.unsentLog.push({ ts: Date.now(), level: 'info', text: 'Dava takibe alındı; takip süresi dolduğu için UYAP Vatandaş Portal’a girişte denetlenmesi sorulur.', c: r.title });
        this._sendLog();
        const left = list.length - added.length;
        return `${added.length > 1 ? `${added.length} dava` : 'Dava'} takibe alındı${left ? ` (${left} dava zaten takip ediliyordu)` : ''}; ilk denetim UYAP oturumunun başında sorulur.`;
      }
      if (name === 'download' || name === 'onlyNew') {
        const query = listQuery();
        const clashes = caseQueue.folderClashes(list.map((r) => ({ h: r.h, folder: formatCaseFolderName({ title: r.title }) })));
        if (clashes.length) {
          throw new Error(`Şu klasör adları birden çok seçili davada aynı: ${clashes.map((c) => `“${c.folder}”`).join(', ')}. Her klasör adı için yalnızca bir dava seçilmeli.`);
        }
        if (!(await ns.pageRefreshUi.beforeLongRun(this.watchNotice).catch(() => false))) return '';
        await this._writeTargetOrFolderPage();
        const cases = list.map((r) => ({ h: r.h, q: 0 }));
        const got = await this._inTurn({ type: MSG.QUEUE_START, cases, queries: [query], onlyNew: name === 'onlyNew' }, () => this.startQueue(cases, [query], { onlyNew: name === 'onlyNew' }));
        if (got.queued) return got.queued.text;
        return `${list.length > 1 ? `${list.length} dava` : 'Dava'} indirme sırasına alındı; ilerleme sayfadaki Kâtip kartında ve “Birden çok dava” sayfasında görünür.`;
      }
      return '';
    }

    _emitStateUpdate() {
      // A work began or ended: the Evrak tab's additions go or come back at once
      if (this.portalKeeper && this.portalKeeper.running) {
        const busy = this._katipBusy();
        if (busy !== Boolean(this._busyShown)) {
          this._busyShown = busy;
          this._evrakCache = null;
          this.portalKeeper.reconcile();
          this.additionsShownAt = 0;
        }
      }
      this._showStateOnAdditions();
      const snapshot = this.getPublicState();
      this.overlay.update(snapshot);
      try {
        chrome.runtime.sendMessage({ type: MSG.STATE_PUSH, state: snapshot }).catch(() => {});
      } catch {
        // Ignore when popup is closed
      }
    }

    /**
     * Kâtip's additions show the state too: told at once when a work begins or ends, otherwise at most
     * every few seconds. A state that comes sooner is told when the time is up: the last one is never
     * dropped (buttons closed for a short reading would stay closed after it).
     */
    _showStateOnAdditions() {
      if (!this.portalKeeper || !this.portalKeeper.running) return;
      const wait = (this.additionsShownAt || 0) + ADDITIONS_SHOW_MS - Date.now();
      if (wait > 0) {
        if (!this.additionsTimer) {
          this.additionsTimer = setTimeout(() => {
            this.additionsTimer = null;
            this._showStateOnAdditions();
          }, wait);
        }
        return;
      }
      this.additionsShownAt = Date.now();
      this.portalKeeper.update();
    }

    getPublicState() {
      return {
        runStatus: this.runStatus,
        portalStatus: this.portalStatus,
        portalMessage: this.portalMessage,
        downloadMode: this.downloadMode,
        caseInfo: this.caseInfo,
        caseHash: this.caseHash,
        pagination: this.pagination,
        scanSummary: this.scanSummary,
        progress: { ...this.progress },
        settings: { ...this.settings },
        currentActionText: this.currentActionText,
        warningBanner: this.warningBanner,
        notShownAttachments: this.notShownAttachments || null,
        pauseReason: this.pauseReason,
        sessionCheckpoint: this.sessionCheckpoint,
        namingDecision: this.namingDecision,
        preCheck: this.preCheck,
        lastError: this.lastError,
        failedCount: this.failedItems.length,
        failedPreview: this.failedItems.slice(0, 100).map((f) => ({
          label: f.isAttachment && f.parentLabel ? `${f.parentLabel} › ${f.label}` : f.label,
          pageNumber: f.pageNumber,
          error: f.error || 'İndirme başarısız'
        })),
        typeCheckSummary: this._typeCheckSummary(),
        finishSummary: this.finishSummary,
        sessionRefresh: { enabled: this.refreshEnabled, count: this.refreshCount },
        newInfo: this.newInfo,
        runMode: this.runMode,
        caseList: this.caseList,
        queue: this._queueState(),
        work: this._workState(),
        recentLogs: this.recentLogs.slice(0, 40),
        logCount: this.fullLog.length + this.fullLogDropped
      };
    }

    /**
     * What this tab works at, for the background's order of works (shared/work-order.js): kept: a work
     * whose record the background keeps itself; the hearings query's lease; whether it was stopped.
     */
    _workState() {
      return {
        // The queue's case is in this page's memory: loading the page again would end it
        held: Boolean(this.queueRun || this.queueMergeWait) && this._isRunActive(),
        // A download the user began here is this tab's own, also beside a paused queue of this tab
        open: Boolean(this.runOpen),
        gives: this.runStatus === RUN_STATUS.PAUSED ? this._pageCanBeGiven() !== '' : Boolean(this.runOpen && this.refreshQuery && !this.yieldOff),
        kept: this.queueRun || this.queueWaiting || this.queueMergeWait ? 'queue' : this.watchRun ? 'watch' : this.hideRunning ? 'hide' : this.syncOpening ? 'syncOpen' : '',
        hearingsUntil: this._hearingsRunning() ? this.hearingLeaseUntil : 0,
        hearingsEnded: Boolean(this.hearingsEnded),
        hearingsStopped: Boolean(this.hearingsStopped)
      };
    }

    /** Counts (and a preview) of the documents UYAP sent without an extension in this run. */
    _typeCheckSummary() {
      const count = (o) => this.typeChecks.filter((t) => t.outcome === o).length;
      return {
        total: this.typeChecks.length,
        found: count(TYPE_CHECK.FOUND),
        notFound: count(TYPE_CHECK.NOT_FOUND),
        failed: count(TYPE_CHECK.FAILED),
        preview: this.typeChecks.slice(0, 100).map((t) => ({ ...t }))
      };
    }

    _recordTypeCheck(item, outcome, info = {}) {
      const label = item.isAttachment && item.parentLabel ? `${item.parentLabel} › ${item.label}` : item.label;
      const entry = {
        label,
        outcome,
        ext: info.ext || '',
        typeLabel: info.typeLabel || '',
        error: info.error || ''
      };
      this.typeChecks.push(entry);
      if (outcome === TYPE_CHECK.FOUND) {
        this._log('ok', `Uzantısız gelen evrak: ${label}. İçeriğinden türü anlaşıldı (${entry.typeLabel}); “.${entry.ext}” uzantısıyla kaydedildi.`);
      } else if (outcome === TYPE_CHECK.NOT_FOUND) {
        this._log('warn', `Uzantısız gelen evrak: ${logNames.mark(label)}. Türü içeriğinden anlaşılamadı; dosya olduğu gibi, uzantısız kaydedildi.`);
      } else {
        this._log('error', `Uzantısız gelen evrak: ${logNames.mark(label)}. Kaydedilemedi. Neden: ${entry.error ? logNames.mark(entry.error) : 'bilinmiyor'}`);
      }
    }

    /**
     * PDF copy of a UDF saved into the chosen folder (writer.js): made next to the UDF, made in its
     * place (only the PDF kept), or not made (the UDF is saved as usual).
     */
    /** The document a file belongs to (a main document and its attachments), for this run. */
    _documentKeyOf(item) {
      if (!item) return '';
      const folders = (Array.isArray(item.folderSegments) ? item.folderSegments : []).map((seg) => stripFolderCount(seg)).join('/');
      const id = item.isAttachment ? (item.parentEvrakId || item.parentRef || '') : item.inMemoryEvrakId;
      return id ? `${id}|${folders}` : '';
    }

    /**
     * What the writer does with a file as it is saved (settings): a PDF copy ("Her dosyayı PDF’e
     * çevir"), archive contents written out, an archive that repeats the document's own files left
     * out. null when none of these is on.
     */
    _convertFor(item, rel) {
      const s = this.settings;
      const hold = this._holdsOriginal(item);
      // "Her dosyayı PDF’e çevir ve eki olan evrakları ekleriyle birleştir": a document that has no
      // attachments is converted as in "pdf"; one with attachments is merged as in "document".
      const asPdf = s.convertMode === 'pdf' || (s.convertMode === 'pdfDocument' && !this._hasAttachments(item));
      if (!asPdf && !s.skipRepeatingArchives && !hold) return null;
      const key = this._documentKeyOf(item);
      return {
        mode: asPdf ? 'pdf' : 'none',
        hold,
        // Of which case of the queue: kept waiting when the case is interrupted and gone on with later
        holdCase: hold && this.queueRun ? this.queueRun.h : '',
        renumberUnmerged: Boolean(s.renumberUnmerged),
        includeDataFiles: Boolean(s.includeDataFiles),
        keepOriginals: Boolean(s.keepOriginals),
        keepVariantOriginals: Boolean(s.keepVariantOriginals),
        tableMode: s.tableMode,
        skipPdfKinds: s.skipPdfKinds || [],
        extractArchives: asPdf ? s.extractArchives : 'off',
        skipRepeatingArchives: Boolean(s.skipRepeatingArchives) && Boolean(key),
        known: (key && this.docHashes.get(key)) || [],
        prefixLength: String(rel || '').split('/')[0].length + 1
      };
    }

    /**
     * Merged modes with "Özgün dosyaları da kaydet" off, into a chosen folder: the original waits in
     * the extension's own storage until its merged PDF is made (held-originals.js). In the
     * "document" mode only documents that have attachments are merged; the others go to the folder.
     */
    _holdingOn() {
      const s = this.settings;
      return Boolean(this.writeTarget) && !s.keepOriginals && (mergesDocuments(s.convertMode) || s.convertMode === 'case');
    }

    /**
     * After the case outputs: in the "case" mode the merge page opens (it settles the waiting
     * originals); otherwise whatever still waits is written into the folder.
     */
    async _afterCaseOutputs(outputs) {
      if (this.settings.convertMode === 'case' && this.writeTarget && outputs) {
        this.mergeJobTaken = false;
        const resp = await this._sendBgMessage(MSG.OPEN_MERGE_PAGE, this.queueRun ? { queueCase: this.queueRun.h } : {}).catch(() => null);
        if (resp && resp.ok !== false) {
          if (this.queueRun) this.queueRun.merge = true;
          return;
        }
      }
      await this._flushHeld();
    }

    /** The current setting keeps the originals: as UYAP sends them, or next to their PDFs. */
    _wantsOriginals() {
      const s = this.settings;
      return s.convertMode === 'none' || Boolean(s.keepOriginals);
    }

    _holdsOriginal(item) {
      if (!this._holdingOn()) return false;
      if (this.settings.convertMode === 'case') return true;
      return this._hasAttachments(item);
    }

    /** The document of the entry has attachments in the run's list (it gets a merged PDF). */
    _hasAttachments(item) {
      const key = this._documentKeyOf(item);
      if (!key) return false;
      const items = this.lastRunItems || [];
      if (this._withAttachments && this._withAttachments.items === items) return this._withAttachments.keys.has(key);
      const keys = new Set(items.filter((it) => it.isAttachment).map((it) => this._documentKeyOf(it)).filter(Boolean));
      this._withAttachments = { items, keys };
      return keys.has(key);
    }

    /**
     * Originals still waiting (the run stopped or failed, or nothing will merge them): written into
     * the folder now.
     */
    async _flushHeld() {
      if (!this.writeTarget || !this._holdingOn()) return;
      const names = this._caseFolderNamesOf(this.lastRunItems || []);
      // (Stopped before the case was open again after a page load: its list is not known here)
      if (!names) return this.resumedRun && !this.queueRun ? this._flushOwnHeld() : undefined;
      const resp = await this._askWriter({ target: 'katip-writer', action: 'heldFlush', filter: { key: this.writeTarget, caseFolderName: names.caseFolderName } }).catch(() => null);
      if (resp && resp.ok && resp.count) {
        const failed = (resp.failed || []).length;
        this._log(failed ? 'warn' : 'info', failed
          ? `Birleşik PDF beklenen ${resp.count} özgün dosyadan ${resp.count - failed} tanesi klasöre yazıldı; ${failed} tanesi yazılamadı (eklenti açıldığında yeniden önerilir).`
          : `Birleşik PDF beklenen ${resp.count} özgün dosya klasöre yazıldı.`);
      }
    }

    /** Records what the writer did with a file beyond saving it (PDF copy, extraction, repeat note). */
    _recordConvert(item, resp, relPath) {
      const label = item ? (item.isAttachment && item.parentLabel ? `${item.parentLabel} › ${item.label}` : item.label) : '';
      const key = this._documentKeyOf(item);
      if (key && Array.isArray(resp.hashes) && resp.hashes.length) {
        this.docHashes.set(key, [...(this.docHashes.get(key) || []), ...resp.hashes]);
      }
      if (resp.repeatNote) {
        this.pdfCopies.push({ label, outcome: 'repeat', path: resp.path });
        this._log('ok', `${label}: arşivdeki ${resp.repeatNote.files} dosyanın tamamı evrakın kaydedilen dosyalarıyla aynı olduğu için arşiv kaydedilmedi; yerine not yazıldı (${resp.path.split('/').pop()}).`);
        return;
      }
      if (resp.converted) {
        this.pdfCopies.push({ label, outcome: resp.pdfOnly ? 'pdfOnly' : 'made', path: resp.converted.path });
        const note = (resp.converted.warnings || []).length ? ` (${resp.converted.warnings.join(' ')})` : '';
        this._log('ok', resp.placeholderOnly
          ? `${label}: arşivdeki dosyaların hiçbiri PDF’e eklenemedi; dosyalar arşivin yanına çıkarıldı, adları ve özetleri PDF’e yazıldı (${resp.converted.pages} sayfa).`
          : resp.pdfOnly
          ? `${label}: PDF olarak kaydedildi (${resp.converted.pages} sayfa)${note}.`
          : `${label}: PDF kopyası oluşturuldu (${resp.converted.pages} sayfa)${note}.`);
        this._logVariants([{ document: label, variants: resp.converted.variants }]);
      }
      if (resp.pdfError) {
        this.pdfCopies.push({ label, outcome: 'failed', error: resp.pdfError });
        this._log('warn', `${logNames.mark(label)}: PDF kopyası oluşturulamadı; dosya özgün haliyle kaydedildi. Neden: ${logNames.mark(resp.pdfError)}`);
      }
      if (Array.isArray(resp.extracted) && resp.extracted.length) {
        this.pdfCopies.push({ label, outcome: 'extracted', count: resp.extracted.length });
        this._log('ok', `${label}: arşivden ${resp.extracted.length} dosya çıkarıldı.`);
      }
      if (resp.leftOut) this._log('ok', `${label}: içeriğinin tamamı PDF’te ve yanına çıkarılan dosyalarda bulunduğu için arşivin kendisi kaydedilmedi.`);
      if (resp.extractError) {
        this.pdfCopies.push({ label, outcome: 'extractFailed', error: resp.extractError });
        // The reason may name the files inside the archive
        this._log('warn', `${logNames.mark(label)}: ${logNames.mark(resp.extractError)}`);
      }
      if (Array.isArray(resp.approval)) {
        // Path in the case folder (as the folder steps name it)
        const caseRel = String(relPath || '').split('/').slice(1, -1).concat(String(resp.path || '').split('/').pop()).join('/');
        this._addApprovals([{ path: caseRel, title: label, reasons: resp.approval }]);
        this._log('warn', `${logNames.mark(label)}: arşiv otomatik işleme sınırlarını aşıyor (${resp.approval.join('; ')}); PDF’e çevrilmedi, özgün haliyle kaydedildi. Özetteki “Yine de işle” ile işlenebilir.`);
      }
    }

    /**
     * UDFs that hold different values for one field: the PDF shows the first one (as UYAP does).
     * Only the names of the fields are logged; the values are in the index, in the case folder.
     */
    _logVariants(list) {
      for (const x of list || []) {
        const fields = [...new Set((x.variants || []).map((v) => `“${v.field}”`))];
        if (!fields.length) continue;
        this._log('warn', `${logNames.mark(x.document)}: UDF’de ${fields.join(', ')} ${fields.length > 1 ? 'alanları' : 'alanı'} için birbirinden farklı değerler var; PDF’e ilk değer yazıldı. Diğer değerler dizin.html ve dizin.csv’dedir.`);
      }
    }

    /** Archives waiting for the user's approval (past the automatic limits), listed once each. */
    _addApprovals(list) {
      for (const a of list || []) {
        if (!a || !a.path) continue;
        if (this.archiveApprovals.some((x) => x.path === a.path)) continue;
        this.archiveApprovals.push({ path: a.path, title: a.title || a.path.split('/').pop(), reasons: Array.isArray(a.reasons) ? a.reasons.map(String) : [] });
      }
    }

    _pdfCopySummary() {
      const list = this.pdfCopies || [];
      const n = (o) => list.filter((x) => x.outcome === o).length;
      return {
        mode: this.settings.convertMode,
        enabled: convertsFiles(this.settings.convertMode),
        keepOriginal: Boolean(this.settings.keepOriginals),
        made: n('made'),
        pdfOnly: n('pdfOnly'),
        failed: n('failed'),
        repeat: n('repeat'),
        extracted: list.filter((x) => x.outcome === 'extracted').reduce((s, x) => s + x.count, 0),
        extractFailed: n('extractFailed'),
        failedList: list.filter((x) => x.outcome === 'failed').slice(0, 50).map((x) => ({ label: x.label, error: x.error })),
        afterwards: 0,
        afterwardsFailed: 0,
        afterwardsMessage: ''
      };
    }

    /**
     * Separate notice at the end of a run when a document sent without an extension could not be
     * typed or could not be saved.
     */
    _typeCheckEndNotice() {
      const s = this._typeCheckSummary();
      if (s.notFound + s.failed === 0) return '';
      const parts = [];
      if (s.notFound > 0) parts.push(`${s.notFound} evrakın türü içeriğinden anlaşılamadı; bu dosyalar uzantısız kaydedildi`);
      if (s.failed > 0) parts.push(`${s.failed} evrak kaydedilemedi`);
      return `Uzantısız gelen ${s.total} evraktan ${parts.join(', ')}. Ayrıntılar “Uzantısız gelen evraklar” listesindedir.`;
    }

    async _sendBgMessage(type, payload = {}) {
      return chrome.runtime.sendMessage({ type, ...payload });
    }

    /** What became of a button of the page's card, on the card itself. */
    _tellOnCard(text) {
      this.currentActionText = text;
      this._emitStateUpdate();
    }

    /**
     * The UYAP session was seen to be over by a work that ends with it: the works that wait are not begun one
     * after another to find the same; the user is asked about them after the next login.
     */
    _sessionOver() {
      return this._sendBgMessage(MSG.WATCH_PORTAL, { ended: true }).catch(() => null);
    }

    // ---------- The turn (shared/work-order.js) ----------

    /** Whether a work goes on or waits in any UYAP tab; not known (no answer): none. */
    async _lineBusy() {
      const resp = await this._sendBgMessage(MSG.PORTAL_BUSY).catch(() => null);
      return Boolean(resp && resp.ok && resp.busy);
    }

    /** The digest of the case open on the page now; '' when none is. */
    async _openCaseHash() {
      const info = caseWindow.openCaseInfo();
      return info && info.title ? sha256Hex(buildCaseSignature(info.title)) : '';
    }

    /** How the turn of this message is asked for: { req, request }; null: it needs none. */
    async _turnRequest(message) {
      const spec = PORTAL_WORK.specOf(message);
      if (!spec) return null;
      const T = message.type;
      const req = { id: message.ticket || '', kind: spec.kind, what: spec.what || '', short: spec.short === true, page: spec.page === true, key: spec.what || spec.kind };
      // The settings chosen with it are stored when it is put in the line; it begins with those stored then
      const { type, ticket, settings, ...payload } = message;
      const request = { type, payload };
      if (T === MSG.RESUME_BATCH) req.source = this.queueRun || this.queueWaiting ? 'queue' : 'tab';
      if (T === MSG.QUEUE_RESUME) req.source = 'queue';
      if (T === MSG.QUEUE_START || T === MSG.QUEUE_RETRY) {
        const q = await this._loadQueue();
        // More cases for the queue under way: it takes them in itself
        if (caseQueue.isActive(q)) return null;
        if (T === MSG.QUEUE_RETRY && q && q.state === caseQueue.QUEUE_STATE.STOPPED) req.source = 'queue';
        const hs = T === MSG.QUEUE_START ? (Array.isArray(message.cases) ? message.cases : []).map((c) => c && c.h) : message.hs;
        req.key = `queue:${(await sha256Hex(JSON.stringify(hs || []))).slice(0, 32)}`;
      }
      if (spec.case) {
        const open = await this._openCaseHash();
        const given = String(message.caseHash || '');
        // A page of Kâtip names its case: another one may have been opened here since
        req.h = given || open;
        request.query = [message.query, given && given !== this.caseHash ? null : this.lastQuery || portalQuery.readVisibleQueryForm()].find((q) => portalQuery.isValidQuery(q)) || null;
        req.key = `${req.key}:${req.h}`;
        req.needs = Boolean(req.h);
        req.later = Boolean(given) && given !== open;
      }
      if (spec.list) {
        const list = caseList.visibleCaseList();
        const query = list && this.lastQuery && this.lastQuery.menu === list.menu ? this.lastQuery : portalQuery.readVisibleQueryForm();
        request.query = portalQuery.isValidQuery(query) ? query : null;
        request.list = true;
        req.needs = Boolean(request.query);
      }
      request.h = req.h || '';
      // The documents that could not be downloaded are in this page's memory only
      if (T === MSG.RETRY_FAILED) request.again = { selection: this.failedItems.map((f) => f.docHash).filter(Boolean), writeTarget: isSyncFolderKey(this.writeTarget) ? this.writeTarget : '' };
      return { req, request };
    }

    /**
     * A work is begun in its turn: run() at once when nothing else goes on in any UYAP tab, else it waits in
     * the line ({ queued: { id, text } }) and is begun when its turn comes (_runTurn). Throws when it is
     * not taken in, with the reason. Gives { result } of run().
     */
    async _inTurn(message, run) {
      // Asked for again while it goes on here: as before, nothing new is begun
      const begins = message.type === MSG.START_BATCH || message.type === MSG.RETRY_FAILED;
      if (begins && this._isRunActive() && !this.queueRun && !this.watchRun) return { result: await run() };
      // The run before it has ended on the page, but is still counting or writing its last file: a moment, not the line
      for (let i = 0; PORTAL_WORK.specOf(message) && this.runOpen && !this._isRunActive() && i < 300; i += 1) await sleep(100);
      const asked = await this._turnRequest(message);
      if (!asked) return { result: await run() };
      // How this tab stands now goes with it: the end of its last run may not have been told yet
      const { runStatus, caseHash, progress, pauseReason, work } = this.getPublicState();
      const answer = await this._sendBgMessage(MSG.WORK_ASK, { ...asked, state: { runStatus, caseHash, progress, pauseReason, work } }).catch(() => null);
      if (answer && (answer.error || answer.ok === false)) throw new Error(answer.error || 'İş sıraya alınamadı.');
      if (answer && answer.queued) {
        if (message.settings) await this._storeSettings(message.settings);
        this._log('info', answer.queued.text, { general: true });
        return { queued: answer.queued };
      }
      const id = (answer && answer.go) || '';
      // Told before this message is answered: a work asked for right after the answer finds the turn free. (The
      // background waits a moment before it begins the next work, which may load this page again.)
      const over = (op, extra = {}) => (id ? this._sendBgMessage(MSG.WORK_STEP, { op, id, ...extra }).catch(() => null) : null);
      let result;
      try {
        result = await run();
      } catch (err) {
        await over('fail', { error: this._withoutCaseName((err && err.message) || String(err)) });
        throw err;
      }
      // (A hearings query goes on with its next step: its page ends it.)
      if (message.type !== MSG.HEARINGS_STEP) await over('done');
      return { result };
    }

    /**
     * The turn of a work that waited has come: the case (or the result list) it is about is opened again
     * when it is no longer on the page (the portal's menu may load the page again: the loaded page goes on
     * from here), then what was asked for is done. A page of Kâtip that leads its work is told it may go on.
     */
    /** The page is let go by the work before (its last file, its last answer); false: it is not, or a run is paused in it. */
    async _pageFree({ mine = '' } = {}) {
      const until = Date.now() + PAGE_FREE_MS;
      const free = () => !this._watchBusy() && !this.syncOpening && !this.hideRunning && !this.runOpen && (!this.turnRunning || this.turnRunning === mine);
      while (Date.now() < until && !(mine && this.turnStopped === mine)) {
        if ([RUN_STATUS.PAUSED, RUN_STATUS.AWAITING_DECISION].includes(this.runStatus)) return false;
        if (free()) return true;
        // Waits in a hidden tab are woken by the background (the run before may have let the connection go)
        this._ensureBackgroundPort();
        await sleep(100);
      }
      return free() && !(mine && this.turnStopped === mine);
    }

    /** The background took the turn back while the case of the work was being opened here. */
    _stopTurn(id) {
      if (this.turnRunning === id) {
        this.turnStopped = id;
        if (this.turnController) this.turnController.abort();
      }
      return { ok: true };
    }

    async _runTurn(id) {
      // Sent by the background and asked for on load: the same work once
      if (this.turnRunning === id) return;
      // The one before it has ended, but its last step is still being answered
      for (const until = Date.now() + PAGE_FREE_MS; this.turnRunning && Date.now() < until;) await sleep(100);
      if (this.turnRunning) return;
      this.turnStopped = '';
      this.turnRunning = id;
      const step = (op, extra = {}) => this._sendBgMessage(MSG.WORK_STEP, { op, id, ...extra }).catch(() => null);
      try {
        const begun = await step('begin');
        if (!begun || !begun.ok || !begun.request) return;
        const { request } = begun;
        try {
          if (pageState.isSessionEndedPage()) throw Object.assign(new Error('UYAP oturumu sona ermiş; portala yeniden giriş yapıldıktan sonra yeniden denenmelidir.'), { code: 'SESSION_EXPIRED' });
          if (!isAgreementAccepted(await readAgreementRecord())) throw new Error(AGREEMENT_REQUIRED_MESSAGE);
          const goesOn = PORTAL_WORK.specOf({ type: request.type, ...request.payload })?.resume === true;
          const free = goesOn || (await this._pageFree({ mine: id }));
          // Given up meanwhile: the turn is another work's
          if (this.turnStopped === id) return;
          if (!free) throw new Error('UYAP sekmesinde süren ya da duraklatılmış bir işlem var.');
          await this._openForTurn(request);
          // From here on a page load ends the work (or its own record goes on with it)
          const told = await step('ready');
          if (begun.page || !told || !told.ok) return;
          const retry = request.type === MSG.RETRY_FAILED && !this.failedItems.length;
          await this._act(retry ? { type: MSG.START_BATCH, ...request.again } : { type: request.type, ...request.payload });
          await step('done');
        } catch (err) {
          const text = this._withoutCaseName((err && err.message) || String(err));
          this._log('warn', `Sırası gelen iş başlatılamadı: ${text}`, { general: true });
          // The session is over: the work stays in the line, which stops until the user has logged in and said so
          await step('fail', { error: text, session: Boolean(err && err.code === 'SESSION_EXPIRED') });
        }
      } finally {
        this.turnRunning = '';
      }
    }

    async _openForTurn(request) {
      const onScreen = request.h ? (await this._openCaseHash()) === request.h : !request.list || Boolean(caseList.visibleCaseList());
      if (!onScreen) {
        if (!portalQuery.isValidQuery(request.query)) {
          throw new Error(request.h
            ? 'Dava dosyası UYAP sekmesinde artık açık değil ve hangi sorguyla açıldığı bilinmiyor. Dava dosyası portalda açılıp yeniden denenmelidir.'
            : 'UYAP sekmesinde dava listesi artık görünmüyor; sorgu yeniden yapılmalıdır.');
        }
        this._ensureBackgroundPort();
        const controller = new AbortController();
        this.turnController = controller;
        try {
          // The portal's menu links run "javascript:" addresses: clicked in the page's world.
          await Promise.race([bridge.prepare().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 10000))]);
          await navigation.navigateToCase({
            caseHash: request.h || null, query: request.query, signal: controller.signal,
            hooks: this._navigationHooks(request.h ? 'Sıradaki iş için dava açılıyor: ' : 'Sıradaki iş için dava listesi açılıyor: '),
            timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS, ...(request.h ? {} : { untilList: true })
          });
          this.lastQuery = request.query;
          if (request.h) await activateEvrakTab().catch(() => {});
        } finally {
          this.turnController = null;
          this.currentActionText = '';
          this._closeBackgroundPortIfIdle();
        }
      }
      if (request.h && this.runStatus === RUN_STATUS.IDLE) await this.refreshCurrentPageScan(false).catch(() => null);
      else if (request.h) await this._followCaseWindow().catch(() => null);
    }

    /** A download is begun; answered once it shows as begun (or is over already), not when it ends. */
    async _beginRun(run) {
      let over = false;
      Promise.resolve(run()).catch((err) => this._log('error', `İndirme başlatılamadı: ${(err && err.message) || err}`)).finally(() => { over = true; });
      await sleep(60);
      for (let i = 0; i < 100 && !over && !this._isRunActive(); i += 1) await sleep(50);
      return this.getPublicState();
    }

    /**
     * A record the background could not write (its store is full or cannot be read) is told in the
     * log: once for each kind of record until one is written again, not for every document.
     */
    _storeAnswer(kind, resp, text) {
      if (!this.storeFailed) this.storeFailed = new Set();
      if (resp && resp.ok !== false) {
        this.storeFailed.delete(kind);
        return true;
      }
      if (!this.storeFailed.has(kind)) {
        this.storeFailed.add(kind);
        this._log('warn', `${text} Neden: ${(resp && resp.error) || 'Kâtip’in arka planından yanıt alınamadı'}.`);
      }
      return false;
    }

    /** A line of the activity log (written by the background only when the log is on): the case by its title, counts only. */
    _activity(entry) {
      const dava = (this.caseInfo && this.caseInfo.title) || '';
      this._sendBgMessage(MSG.ACTIVITY_EVENT, { entry: { y: 'katip', yer: 'portal', dava, ...entry } }).catch(() => {});
    }

    /** Records what happened to a document; a retried copy updates the document of the full run. */
    _markRunOutcome(item, outcome) {
      item.runOutcome = outcome;
      this.settledSinceLoad += 1;
      const i = item.runIndex;
      if (this.lastRunItems && Number.isInteger(i) && this.lastRunItems[i] && this.lastRunItems[i] !== item) {
        this.lastRunItems[i].runOutcome = outcome;
      }
    }

    /**
     * Writes the case index (dizin.html, dizin.csv) and, where the files can be read back, the
     * integrity report (butunluk-raporu.txt) into the case folder; both are replaced on every run.
     * A failure never fails the download: it is reported in the finish summary and the log.
     * @returns {Promise<{ index, report, indexDownloadId, message }|null>}
     */
    /** Root and case folder names of a run, exactly as on disk (same sanitation as the saved documents). */
    _caseFolderNamesOf(items) {
      const planned = (items || []).find((it) => it && it.plannedStem);
      if (!planned) return null;
      const parts = finalizeRelativeFilename(planned.plannedStem, 'x.pdf', '').split('/');
      if (parts.length < 3) return null;
      return { rootFolderName: parts[0], caseFolderName: parts[1] };
    }

    _appVersion() {
      try {
        return chrome.runtime.getManifest().version || '';
      } catch {
        return '';
      }
    }

    /**
     * What the case merge page needs to merge the case of the last run (?tabId=): the folder, the
     * documents in UYAP order (as for the case index), parties and details for the cover.
     */
    getMergeJob() {
      const items = this.lastRunItems;
      if (!items || !items.length) return { ok: false, error: 'Bu sekmede bitmiş bir indirme yok. Önce dava dosyası indirilmeli ya da klasör eşitleme sayfasından dava klasörü seçilmelidir.' };
      if (this._isRunActive() && !this.queueMergeWait) return { ok: false, error: 'İndirme sürerken birleşik PDF oluşturulamaz.' };
      const names = this._caseFolderNamesOf(items);
      if (!names) return { ok: false, error: 'Dava klasörünün adı bulunamadı.' };
      this.mergeJobTaken = true;
      const documents = describeIndexDocuments(items, this.caseInfo, this.settings).map((d, i) => ({
        ...d,
        runOutcome: items[i].runOutcome || '',
        isNew: Boolean(items[i].isNew)
      }));
      return {
        ok: true,
        target: this.writeTarget ? 'folder' : 'downloads',
        folderKey: this.writeTarget || '',
        caseFolderName: names.caseFolderName,
        rootFolderName: names.rootFolderName,
        data: {
          caseTitle: (this.caseInfo && this.caseInfo.title) || names.caseFolderName,
          rootFolderName: names.rootFolderName,
          appVersion: this._appVersion(),
          generatedAt: Date.now(),
          documents,
          parties: this.lastParties && this.lastParties.ok ? { total: this.lastParties.total, rows: this.lastParties.rows } : null,
          details: this._caseDetailsData()
        }
      };
    }

    /**
     * "Yine de işle": archives past the automatic limits are processed with the user's approval
     * (PDF copy or the documents' merged PDFs, by the setting); the summary follows.
     */
    async approveArchives(paths) {
      if (this._isRunActive()) throw new Error('İndirme sürerken bu işlem yapılamaz.');
      if (!this.lastRunItems) throw new Error('Bu sekmede bitmiş bir indirme yok.');
      const wanted = new Set((Array.isArray(paths) ? paths : []).map(String));
      const list = this.archiveApprovals.filter((a) => wanted.has(a.path)).map((a) => a.path);
      if (!list.length) throw new Error('Onay bekleyen arşiv bulunamadı.');
      const outputs = await this._writeCaseOutputs(this.lastRunItems, { approvedArchives: list });
      this.currentActionText = '';
      this.finishSummary = this._buildFinishSummary(outputs);
      this._emitStateUpdate();
      // Answered like the other requests of the popup: the state (an error is thrown).
      return this.getPublicState();
    }

    /** Steps of the end of a run, by the conversion setting (the case merge runs on its own page). */
    _caseOutputSteps() {
      const mode = this.settings.convertMode;
      const first = [
        ...(convertsFiles(mode) ? [CASE_OUTPUT_STEPS.PDF_COPY] : []),
        ...(mergesDocuments(mode) ? [CASE_OUTPUT_STEPS.DOCUMENT_MERGED] : [])
      ];
      return [...first, CASE_OUTPUT_STEPS.INDEX, CASE_OUTPUT_STEPS.REPORT];
    }

    /**
     * @param {object} [extra] { approvedArchives: paths in the case folder the user approved past
     *   the automatic limits ("Yine de işle") }
     */
    async _writeCaseOutputs(items, extra = {}) {
      const names = this._caseFolderNamesOf(items);
      if (!names) return null;
      const { rootFolderName, caseFolderName } = names;
      const documents = describeIndexDocuments(items, this.caseInfo, this.settings).map((d, i) => ({
        ...d,
        runOutcome: items[i].runOutcome || '',
        isNew: Boolean(items[i].isNew)
      }));
      const version = this._appVersion();
      const mode = this.settings.convertMode;
      const pdfWork = mode === 'pdf' ? 'PDF kopyaları, ' : mode === 'document' ? 'Evrakların birleşik PDF’leri, ' : mode === 'pdfDocument' ? 'PDF kopyaları, evrakların birleşik PDF’leri, ' : '';
      this.currentActionText = this.writeTarget
        ? `${pdfWork}dava dosyası dizini ve bütünlük raporu hazırlanıyor…`.replace(/^./, (c) => c.toLocaleUpperCase('tr-TR'))
        : 'Dava dosyası dizini hazırlanıyor…';
      this._emitStateUpdate();

      const outcome = {
        index: 'failed',
        report: 'skipped',
        indexDownloadId: null,
        message: '',
        parties: this._partiesOutcomeBase(),
        details: this._caseDetailsOutcomeBase()
      };
      let resp = null;
      try {
        resp = await this._sendBgMessage(MSG.RUN_POSTPROCESS, {
          job: {
            caseFolderName,
            rootFolderName,
            processors: this._caseOutputSteps(),
            target: this.writeTarget ? { kind: 'folder', key: this.writeTarget } : { kind: 'downloads' },
            data: {
              caseTitle: (this.caseInfo && this.caseInfo.title) || caseFolderName,
              rootFolderName,
              appVersion: version,
              generatedAt: Date.now(),
              documents,
              parties: this.lastParties && this.lastParties.ok ? { total: this.lastParties.total, rows: this.lastParties.rows } : null,
              details: this._caseDetailsData(),
              lookupSavedFiles: !this.writeTarget,
              mergeOptions: mergeOptionsOf(this.settings),
              settleHeld: mergesDocuments(mode) && this._holdingOn() ? 'document' : '',
              // The documents that are merged get no PDF copies of their files
              pdfCopyUnattachedOnly: mode === 'pdfDocument',
              approvedArchives: Array.isArray(extra.approvedArchives) ? extra.approvedArchives : []
            }
          }
        });
      } catch (err) {
        resp = { ok: false, error: err && err.message ? err.message : String(err) };
      }

      const produced = (resp && Array.isArray(resp.produced)) ? resp.produced : [];
      const errors = (resp && Array.isArray(resp.errors)) ? resp.errors : [];
      const skipped = (resp && Array.isArray(resp.skipped)) ? resp.skipped : [];
      const html = produced.find((p) => p.path === 'dizin.html');
      if (html && produced.some((p) => p.path === 'dizin.csv')) {
        outcome.index = 'written';
        outcome.indexDownloadId = typeof html.downloadId === 'number' ? html.downloadId : null;
        this._log('ok', 'Dava dosyası dizini yazıldı: dizin.html, dizin.csv.');
      }
      if (outcome.parties.status === 'read' || outcome.parties.status === 'partial') {
        if (produced.some((p) => p.path === 'taraflar.txt')) {
          this._log(outcome.parties.status === 'partial' ? 'warn' : 'ok',
            outcome.parties.status === 'partial'
              ? `Taraf bilgileri yazıldı (taraflar.txt); liste eksik olabilir: ${outcome.parties.read} / ${outcome.parties.total} taraf okunabildi.`
              : 'Taraf bilgileri yazıldı: taraflar.txt.');
        } else {
          outcome.parties = { ...outcome.parties, status: 'failed' };
        }
      }
      if (outcome.details.status === 'read') {
        if (produced.some((p) => p.path === CASE_DETAILS_FILE)) {
          this._log('ok', `Dosya ayrıntı bilgileri yazıldı: ${CASE_DETAILS_FILE}.`);
        } else {
          outcome.details = { ...outcome.details, status: 'failed' };
        }
      }
      if (produced.some((p) => p.path === 'butunluk-raporu.txt')) {
        outcome.report = 'written';
        this._log('ok', 'Bütünlük raporu yazıldı: butunluk-raporu.txt.');
      } else if (errors.some((e) => e.processor === CASE_OUTPUT_STEPS.REPORT)) {
        outcome.report = 'failed';
      } else if (skipped.some((x) => x.processor === CASE_OUTPUT_STEPS.REPORT)) {
        outcome.report = 'skipped';
      }
      // PDF copies made at the end for files already in the folder; merged PDFs of the documents
      const stepOf = (p) => p.processor;
      const isPdfStep = (x) => stepOf(x) === CASE_OUTPUT_STEPS.PDF_COPY;
      const isMergeStep = (x) => stepOf(x) === CASE_OUTPUT_STEPS.DOCUMENT_MERGED;
      const results = (resp && resp.results) || {};
      const pc = results.pdfCopy || null;
      outcome.pdfCopies = {
        made: pc ? pc.made.length : 0,
        extracted: pc ? pc.extracted.length : 0,
        failed: 0,
        message: ''
      };
      for (const e of errors.filter(isPdfStep)) {
        outcome.pdfCopies.failed += 1;
        outcome.pdfCopies.message = e.message || '';
        this._log('warn', e.message ? logNames.mark(e.message) : 'Bazı dosyaların PDF kopyası oluşturulamadı.');
      }
      if (outcome.pdfCopies.made > 0) this._log('ok', `Klasörde bulunan ${outcome.pdfCopies.made} dosyanın PDF kopyası oluşturuldu.`);
      if (pc) this._logVariants(pc.made.map((m) => ({ document: m.source, variants: m.variants })));
      if (outcome.pdfCopies.extracted > 0) this._log('ok', `Arşivlerden ${outcome.pdfCopies.extracted} dosya çıkarıldı.`);
      const pdfSkip = skipped.find(isPdfStep);
      if (pdfSkip) outcome.pdfCopies.message = pdfSkip.message;
      const dm = results.documentMerged || null;
      outcome.documentMerged = {
        ran: this._caseOutputSteps().includes(CASE_OUTPUT_STEPS.DOCUMENT_MERGED),
        made: dm ? dm.made.length : 0,
        parts: dm ? dm.made.reduce((n, m) => n + m.parts.length, 0) : 0,
        upToDate: dm ? dm.upToDate : 0,
        notOurs: dm ? dm.notOurs.length : 0,
        unmerged: dm ? dm.unmerged.length : 0,
        extracted: dm ? dm.extracted.length : 0,
        failed: errors.some(isMergeStep),
        message: (errors.find(isMergeStep) || skipped.find(isMergeStep) || {}).message || ''
      };
      if (outcome.documentMerged.made > 0) this._log('ok', `${outcome.documentMerged.made} evrakın birleşik PDF’i oluşturuldu.`);
      if (outcome.documentMerged.extracted > 0) this._log('ok', `Arşivlerden ${outcome.documentMerged.extracted} dosya klasöre çıkarıldı: ${dm.extracted.slice(0, 10).map((x) => x.path).join(', ')}${dm.extracted.length > 10 ? ' …' : ''}`);
      if (dm && Array.isArray(dm.variants)) {
        const byDocument = new Map();
        for (const v of dm.variants) {
          const name = [v.document, v.title, v.inner].filter(Boolean).join(' › ');
          if (!byDocument.has(name)) byDocument.set(name, { document: name, variants: [] });
          byDocument.get(name).variants.push(v);
        }
        this._logVariants([...byDocument.values()]);
      }
      outcome.variants = (results.caseIndex && Number(results.caseIndex.variants)) || 0;
      if (outcome.documentMerged.notOurs > 0) this._log('warn', `${outcome.documentMerged.notOurs} evrakın birleşik PDF’i, aynı adda Kâtip’in üretmediği bir dosya bulunduğu için yazılmadı: ${dm.notOurs.map((n) => logNames.mark(n)).join(', ')}`);
      if (outcome.documentMerged.failed) this._log('warn', outcome.documentMerged.message);
      const heldOut = resp && resp.held;
      if (heldOut) {
        outcome.documentMerged.held = heldOut;
        if (heldOut.dropped) this._log('ok', `${heldOut.dropped} özgün dosya birleşik PDF’lerde yer aldığı için klasöre ayrıca yazılmadı (birleşik PDF’in dosya listesinde kayıtlı).`);
        if (heldOut.written) this._log('info', `Birleşik PDF’e girmeyen ya da eksik giren ${heldOut.written} özgün dosya klasöre yazıldı.`);
        if (heldOut.failed && heldOut.failed.length) this._log('warn', `${heldOut.failed.length} özgün dosya klasöre yazılamadı; eklenti penceresinden yeniden yazılabilir.`);
      }
      this._addApprovals([...((pc && pc.approvals) || []), ...((dm && dm.approvals) || [])]);
      // Approved archives that went through are no longer waiting.
      const approvedNow = new Set(Array.isArray(extra.approvedArchives) ? extra.approvedArchives : []);
      if (approvedNow.size) {
        const still = new Set([...((pc && pc.approvals) || []), ...((dm && dm.approvals) || [])].map((x) => x.path));
        this.archiveApprovals = this.archiveApprovals.filter((x) => !approvedNow.has(x.path) || still.has(x.path));
      }
      const problems = [];
      if (!resp || (resp.ok === false && errors.length === 0)) {
        problems.push((resp && resp.error) || 'İşlem sonrası adımlar çalıştırılamadı.');
      }
      for (const e of errors) if (!isPdfStep(e) && !isMergeStep(e)) problems.push(e.message || 'İşlem tamamlanamadı.');
      if (outcome.index !== 'written' && problems.length > 0) {
        this._log('error', `Dava dosyası dizini yazılamadı: ${problems.join(' ')} Dizin, klasör eşitleme sayfasında ya da davanın sonraki indirmesinde yeniden oluşturulur.`);
      } else if (outcome.report === 'failed') {
        this._log('error', `Bütünlük raporu yazılamadı: ${problems.join(' ')}`);
      }
      outcome.message = problems.join(' ');
      return outcome;
    }

    /**
     * What the finish summary tells about the details of the case: 'read' (with the number of
     * fields), 'notRead' (the tab is shown but could not be read) or 'absent' (no such tab).
     */
    _caseDetailsOutcomeBase() {
      const d = this.lastCaseDetails;
      if (!d || !d.shown) return { status: 'absent', fields: 0, message: '' };
      if (!d.ok) return { status: 'notRead', fields: 0, message: d.message || '' };
      return { status: 'read', fields: d.fields.length, message: '' };
    }

    /** The details handed to the case outputs; null when there are none. */
    _caseDetailsData() {
      const d = this.lastCaseDetails;
      return d && d.ok && d.fields.length > 0 ? { fields: d.fields } : null;
    }

    /** Back to the Evrak tab after another tab of the case window was opened. */
    async _returnToEvrakTab(signal) {
      this.currentActionText = '"Evrak" sekmesine dönülüyor...';
      this._emitStateUpdate();
      await activateEvrakTab(signal);
      const back = await inspectPortalStateSettled(signal);
      if (back.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
        await activateEvrakTab(signal);
      }
    }

    /** What reading another tab of the case window tells and asks while it runs. */
    _tabReadHooks(signal, text) {
      const show = (t) => {
        this.currentActionText = t;
        this._emitStateUpdate();
      };
      return {
        signal,
        pause: (s) => this._waitIfPausedOrAborted(s),
        onOpen: () => show(`${text}…`),
        onProgress: (read, total) => show(`${text}… (${read} / ${total})`)
      };
    }

    /**
     * Reads the tab of the case's details (“Dosya Ayrıntı Bilgileri” in Danıştay cases, “Dosya Bilgileri” in
     * hukuk and icra cases, not there in ceza cases), then returns to the Evrak tab when another one was
     * opened. A tab with another layout is left alone (no file is written).
     * Nothing is stored; a failure never stops the download (it is reported).
     * @returns {Promise<{ shown, ok, fields, message }>}
     */
    async _readCaseDetails(signal) {
      const absent = { shown: false, ok: false, fields: [], message: '' };
      const { shown, loaded, fields, opened, name } = await caseTabs.readCaseDetails(this._tabReadHooks(signal, 'Dosya ayrıntı bilgileri okunuyor'));
      // Told, so that the missing file is not taken for an error (no word of it was the rule before)
      if (!shown) {
        this._log('info', `Bu dava dosyasında “Dosya Ayrıntı Bilgileri” (“Dosya Bilgileri”) sekmesi bulunmadı; ${CASE_DETAILS_FILE} yazılmayacak.`);
        return absent;
      }
      if (opened) await this._returnToEvrakTab(signal);
      if (fields.length > 0) {
        this._log('info', `Dosya ayrıntı bilgileri okundu: ${fields.length} alan.`);
        return { shown: true, ok: true, fields, message: '' };
      }
      if (loaded) {
        this._log('info', `“${name}” sekmesinde alan–değer bilgisi bulunmadı; ${CASE_DETAILS_FILE} yazılmayacak.`);
        return absent;
      }
      const message = `“${name}” sekmesi zamanında yüklenmedi.`;
      this._log('warn', `Dosya ayrıntı bilgileri okunamadı: ${message} İndirme sürüyor; ${CASE_DETAILS_FILE} yazılmayacak.`);
      return { shown: true, ok: false, fields: [], message };
    }

    /** What the finish summary tells about the parties of the case (no names). */
    _partiesOutcomeBase() {
      const p = this.lastParties;
      if (!p) return { status: 'notRead', total: 0, read: 0, message: '' };
      if (!p.ok) return { status: 'notRead', total: 0, read: 0, message: p.message || '' };
      return { status: p.complete ? 'read' : 'partial', total: p.total, read: p.rows.length, message: '' };
    }

    /**
     * Reads the parties of the case (Taraf Bilgileri tab), then returns to the Evrak tab. Nothing is
     * stored; a failure never stops the download (it is reported).
     * @returns {Promise<{ ok, total, rows, complete, message }>}
     */
    async _readParties(signal) {
      const result = await caseTabs.readParties(this._tabReadHooks(signal, 'Taraf bilgileri okunuyor'));
      if (!result.opened) return result;
      await this._returnToEvrakTab(signal);
      if (result.ok) {
        const note = result.complete ? '' : ` (UYAP ${result.total} taraf gösteriyor; liste eksik olabilir)`;
        this._log(result.complete ? 'info' : 'warn', `Taraf bilgileri okundu: ${result.rows.length} taraf${note}.`);
      } else {
        this._log('warn', `Taraf bilgileri okunamadı: ${result.message} İndirme sürüyor; taraflar.txt yazılmayacak.`);
      }
      return result;
    }

    /** Counts of the last full run (retries included), its size and what was written at the end. */
    _buildFinishSummary(outputs) {
      const items = this.lastRunItems || [];
      const tally = (att) => {
        const list = items.filter((it) => Boolean(it.isAttachment) === att);
        const n = (o) => list.filter((it) => it.runOutcome === o).length;
        return { total: list.length, downloaded: n(RUN_OUTCOME.DOWNLOADED), skipped: n(RUN_OUTCOME.SKIPPED), failed: n(RUN_OUTCOME.FAILED) };
      };
      const t = this._typeCheckSummary();
      return {
        finishedAt: Date.now(),
        target: this.writeTarget ? 'folder' : 'downloads',
        // Single ZIP of the case folder: what the ZIP page needs to find the folder.
        zip: (() => {
          const names = this._caseFolderNamesOf(items);
          return names ? { caseFolderName: names.caseFolderName, folderKey: this.writeTarget || '' } : null;
        })(),
        main: tally(false),
        attachments: tally(true),
        bytes: this.runBytes,
        // How the portal handed the documents over ('dblclick' | 'menu' | ''); the log line that says it
        // scrolls out of the popup's last 30 lines on a long run.
        via: this.runDownloadVia || '',
        typeCheck: { total: t.total, found: t.found, notFound: t.notFound, failed: t.failed },
        attachmentGaps: (() => {
          const g = this._attachmentGaps(items);
          const missing = attachmentsNotShown([...g.notShown, ...g.fewer]);
          return {
            notRead: g.notRead.length,
            notShown: g.notShown.length,
            fewer: g.fewer.length,
            missing: missing.attachments,
            // What UYAP announces for the whole case; 0 when only a part of it was downloaded.
            announced: this.runMode === RUN_MODE.ALL ? items.length + missing.attachments : 0,
            listed: items.length
          };
        })(),
        pdfCopy: (() => {
          const pc = this._pdfCopySummary();
          const after = outputs && outputs.pdfCopies;
          if (after) {
            pc.afterwards = after.made;
            pc.afterwardsFailed = after.failed;
            pc.afterwardsMessage = after.message;
            pc.extracted += after.extracted || 0;
          }
          return pc;
        })(),
        documentMerged: (outputs && outputs.documentMerged) || null,
        // Archives past the automatic limits, waiting for "Yine de işle"
        approvals: (this.archiveApprovals || []).slice(0, 50),
        selection: {
          mode: this.runMode,
          chosen: items.filter((it) => it.runOutcome !== RUN_OUTCOME.NOT_SELECTED).length,
          total: items.length,
          newCount: items.filter((it) => it.isNew).length
        },
        outputs: outputs || {
          index: 'failed',
          report: 'skipped',
          indexDownloadId: null,
          message: '',
          parties: this._partiesOutcomeBase(),
          details: this._caseDetailsOutcomeBase()
        }
      };
    }

    async refreshCurrentPageScan(expandFolders = false) {
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) {
        return this.getPublicState();
      }

      if (expandFolders) {
        // “Listeyi yenile”: the count of all pages is not relied on any more
        this.fullScan = null;
        await expandAllFoldersOnCurrentPage();
      }

      // The reading waits several times. A work begun or a case opened meanwhile has its own numbers:
      // what was read before it is let go, never written over them (the next reading brings it anew).
      const working = () => this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING;
      const inspected = await inspectPortalState();
      const nextCaseHash = inspected.caseInfo ? await sha256Hex(buildCaseSignature(inspected.caseInfo.title)) : '';
      if (working()) return this.getPublicState();
      if (inspected.caseInfo) {
        const open = caseWindow.openCaseInfo();
        if (!open || open.title !== inspected.caseInfo.title) return this.getPublicState();
      }
      this.portalStatus = inspected.portalStatus;
      this.portalMessage = inspected.message || '';

      if (inspected.caseInfo) {
        if (this.caseHash && this.caseHash !== nextCaseHash) {
          // Different case opened: reset session state cleanly
          this._resetSessionStateForNewCase();
        }
        this.caseInfo = inspected.caseInfo;
        this.caseHash = nextCaseHash;
      }

      if (inspected.pagination) {
        this.pagination = inspected.pagination;
      }

      const caseHash = this.caseHash;
      const outdated = () => this.caseHash !== caseHash || working();
      if (caseHash) {
        try {
          const cpResp = await this._sendBgMessage(MSG.GET_SESSION_CHECKPOINT, { caseHash });
          if (outdated()) return this.getPublicState();
          this.sessionCheckpoint = cpResp && cpResp.checkpoint ? cpResp.checkpoint : null;
        } catch {
          // keep previous value
        }
        if (outdated()) return this.getPublicState();
      }

      // The open window asks for the state every two seconds: reading the open page again must not
      // put its count in the place of the count of all pages.
      if (this.fullScan && (inspected.portalStatus === PORTAL_STATUS.READY || inspected.portalStatus === PORTAL_STATUS.EMPTY_CASE)) {
        if (inspected.portalStatus === PORTAL_STATUS.READY && selectionLib.fullScanHolds(this.fullScan, {
          caseHash: this.caseHash,
          totalPages: this.pagination.totalPages,
          page: this.pagination.currentPage,
          items: inspected.items
        })) {
          await this._showFullScan(outdated);
          this._emitStateUpdate();
          return this.getPublicState();
        }
        this.fullScan = null;
      }

      if (inspected.portalStatus === PORTAL_STATUS.READY || inspected.portalStatus === PORTAL_STATUS.EMPTY_CASE) {
        let items = inspected.items || [];
        let recentSkipped = 0;
        const singlePage = !(inspected.pagination && inspected.pagination.totalPages > 1);
        if (this.caseInfo) {
          const plan = this._createRunPlan();
          items = await this._dedupeItems(items, plan);
          // With several pages, "Son 20 Evrak" entries can only be judged after all pages are read
          // ("Tüm sayfaları say"); until then they are left out of the counts.
          if (singlePage) {
            items = items.concat(await this._resolveRecentItems(plan));
            recentSkipped = plan.recentSkipped;
          }
        }
        const isSinglePage = !this.pagination.hasPagination || this.pagination.totalPages <= 1;
        const already = await this._countAlreadyDownloaded(items, isSinglePage);
        if (outdated()) return this.getPublicState();
        const alreadyCompletedCount = already.count;

        // Attachments behind unopened "Ekleri Göster" links are counted as UYAP announces them; the
        // links are opened only when a download, a folder sync or a selection list is started.
        const waiting = items.filter((it) => !it.isAttachment && it.pendingAttachments > 0);
        const pending = waiting.reduce((n, it) => n + it.pendingAttachments, 0);
        // The opened links' numbers are no longer in the tree: the last scan's count is used.
        const notShown = attachmentsNotShown(items);
        if (waiting.length > 0 || !this.notShownAttachments || notShown.attachments > this.notShownAttachments.attachments) {
          this.notShownAttachments = notShown;
        }
        const attachmentTotal = items.filter((it) => it.isAttachment).length;
        this.scanSummary = {
          mainDocCount: items.length - attachmentTotal,
          attachmentCount: attachmentTotal + pending,
          uniqueCount: items.length + pending,
          pendingAttachmentDocs: waiting.length,
          pendingAttachments: pending,
          duplicateRecentSkipped: recentSkipped,
          alreadyCompletedCount,
          completedSource: already.source,
          isAllPagesScanned: isSinglePage,
          scannedPagesCount: 1
        };
        // With several pages only the open page is read here: the count is a lower bound until
        // every page is counted ("Tüm sayfaları say") or a download reads the whole list.
        const r = await this._updateNewInfo(items.filter((it) => !it.identityUnsure).map((it) => it.docHash), isSinglePage);
        if (r && this.newInfo && this.newInfo.count > 0) {
          this._addAnnounced(waiting.filter((it) => r.newHashes.has(it.docHash)));
        }
      }

      this._emitStateUpdate();
      return this.getPublicState();
    }

    /** The count of all pages, with what was downloaded and what is new worked out anew. */
    async _showFullScan(outdated) {
      const full = this.fullScan;
      const already = await this._countAlreadyDownloaded(full.items, true);
      const r = await this._updateNewInfo(full.items.filter((it) => !it.identityUnsure).map((it) => it.docHash), true);
      if (r && this.newInfo) {
        // Attachments not opened yet come with their new main document, as in the count of one page
        this._addAnnounced(full.items.filter((it) => !it.isAttachment && it.pendingAttachments > 0 && r.newHashes.has(it.docHash)));
      }
      if (outdated() || this.fullScan !== full) return;
      this.scanSummary = { ...full.summary, alreadyCompletedCount: already.count, completedSource: already.source };
    }

    /* ------------------------------------------------------------------------------------------
     * New documents since the last download
     *
     * When a case's download or folder sync is completed, the identities (docHash) of its list are
     * kept with the time of that listing (MSG.SAVE_KNOWN_DOCS). A document is new when it is in
     * the list now but was not then (selection.computeNewHashes; the download history serves as
     * the baseline until such a record exists). Opening the extension window does not change it.
     * ---------------------------------------------------------------------------------------- */

    /**
     * New documents among the given identities of a case: the one last read in this tab, unless told
     * otherwise (the Evrak tab shows a case before anything of Kâtip has read it).
     */
    async _newHashesFor(hashes, caseHash = this.caseHash) {
      const list = Array.isArray(hashes) ? hashes : [];
      let known = null;
      let history = null;
      if (caseHash) {
        try {
          const resp = await this._sendBgMessage(MSG.GET_KNOWN_DOCS, { caseHash });
          known = resp && resp.known ? resp.known : null;
        } catch {
          known = null;
        }
        if (!known && list.length > 0) {
          try {
            const resp = await this._sendBgMessage(MSG.QUERY_COMPLETED_HASHES, { caseHash, docHashes: list });
            history = resp && Array.isArray(resp.completedHashes) ? resp.completedHashes : null;
          } catch {
            history = null;
          }
        }
      }
      return { ...selectionLib.computeNewHashes(list, known, history), known };
    }

    /** Updates the new-document count of the open case (exact: the whole list was read). */
    async _updateNewInfo(hashes, exact) {
      if (!this.caseHash) {
        this.newInfo = null;
        return null;
      }
      const caseHash = this.caseHash;
      const r = await this._newHashesFor(hashes, caseHash);
      // Another case was opened meanwhile: its number is not this one
      if (this.caseHash !== caseHash) return null;
      this.newInfo = { baseline: r.baseline, at: r.at, count: r.newHashes.size, exact: Boolean(exact) };
      this._updateNewBadge();
      return r;
    }

    /** The attachments of new documents not opened yet, as many as UYAP announces (it may list more or fewer). */
    _addAnnounced(docs) {
      const n = docs.reduce((sum, it) => sum + it.pendingAttachments, 0);
      this.newInfo.count += n;
      if (n > 0) this.newInfo.announced = true;
      this._updateNewBadge();
    }

    /** "+N" on the toolbar icon for this tab while no download or scan runs. */
    _updateNewBadge() {
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) return;
      const n = this.newInfo ? this.newInfo.count : 0;
      const text = n > 0 ? `+${n > 99 ? 99 : n}` : '';
      this.badgeText = text;
      this._sendBgMessage(MSG.SET_BADGE_STATE, { text, color: NEW_BADGE_COLOR }).catch(() => {});
    }

    /**
     * Keeps the list of a completed download or sync as the case's known documents, with the number
     * of attachments of each main document (from the entries, or as already counted). A watched case
     * has no new documents after it.
     */
    async _saveKnownDocs(hashes, items = null, attachments = null) {
      if (!this.caseHash || !Array.isArray(hashes)) return false;
      const per = attachments || (Array.isArray(items) ? selectionLib.attachmentsOf(items) : null);
      const att = per ? selectionLib.attachmentTotals(per) : undefined;
      const resp = await this._sendBgMessage(MSG.SAVE_KNOWN_DOCS, { caseHash: this.caseHash, hashes, att }).catch(() => null);
      if (!this._storeAnswer('known', resp, 'Davanın evrak listesi tarayıcıya kaydedilemedi; yeni evraklar bu listeyle belirlendiği için bu davada yeni evrak sayısı ve dava takibi önceki kayda göre çalışır.')) return false;
      this.newInfo = { baseline: selectionLib.BASELINE.KNOWN, at: Number(resp.at) || Date.now(), count: 0, exact: true };
      this._watchAction({ type: 'seen', h: this.caseHash }).catch(() => {});
      return true;
    }

    _queryOfOpenCase() {
      const q = this.lastQuery || portalQuery.readVisibleQueryForm();
      return portalQuery.isValidQuery(q) ? q : null;
    }

    /** Watches the page for a case window being opened or its list changing (debounced). */
    _setupAutoCheck() {
      if (pageState.watchChanges(() => this._scheduleAutoCheck())) this._scheduleAutoCheck();
    }

    _scheduleAutoCheck() {
      if (this.autoCheckTimer) return;
      this.autoCheckTimer = setTimeout(() => {
        this.autoCheckTimer = null;
        this._autoCheckNew().catch(() => {});
      }, 1500);
    }

    /**
     * When a case window is open and its list differs from the last check, the open page is read
     * as the extension window reads it (no clicks) and the toolbar badge shows the new documents.
     */
    async _autoCheckNew() {
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) return;
      if (!caseWindow.isCaseOpen()) {
        this.autoCheckSignature = '';
        if (await this._followCaseWindow()) this._emitStateUpdate();
        return;
      }
      const signature = documentTree.listFingerprint();
      if (!signature) return;
      if (signature === this.autoCheckSignature) return;
      if (!isAgreementAccepted(await readAgreementRecord())) return;
      await this.settingsReady;
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) return;
      this.autoCheckSignature = signature;
      await this.refreshCurrentPageScan(false);
    }

    /**
     * After a run the state is not read from the page again, so that its summary stays. When the case
     * window was closed meanwhile, no case is shown as open; opened again, the case comes back with
     * its summary (another case starts anew).
     * @returns {Promise<boolean>} true when what is open has changed
     */
    async _followCaseWindow() {
      const ended = [RUN_STATUS.COMPLETED, RUN_STATUS.COMPLETED_WITH_ERRORS, RUN_STATUS.STOPPED, RUN_STATUS.ERROR];
      if (!ended.includes(this.runStatus) || this.queueRun) return false;
      const before = this.portalStatus;
      const info = caseWindow.openCaseInfo();
      if (info) {
        // Opened again: read until its Evrak tab is shown, then left as it is. Another case may have
        // been opened before the closing of the last one was noticed.
        if (before === PORTAL_STATUS.READY || before === PORTAL_STATUS.EMPTY_CASE) {
          if (!info.caseNo || !this.caseHash || (await sha256Hex(buildCaseSignature(info.title))) === this.caseHash) return false;
        }
        await this.refreshCurrentPageScan(false);
        return true;
      }
      if (before === PORTAL_STATUS.NO_CASE_OPEN) return false;
      this.portalStatus = PORTAL_STATUS.NO_CASE_OPEN;
      this.portalMessage = 'Açık bir dava dosyası penceresi bulunamadı. Lütfen UYAP Vatandaş Portal\'da dava dosyasını açın.';
      return true;
    }

    /**
     * Optional pre-start full scan across all paginated pages (triggered when user clicks "Tüm Sayfaları Say").
     */
    async scanAllPagesPreStart() {
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) {
        return this.getPublicState();
      }

      this.runStatus = RUN_STATUS.SCANNING;
      // Tree walks run while the user may be on another tab (sync page): waits use the wake service.
      this._ensureBackgroundPort();
      this.lastError = '';
      this.fullScan = null;
      this.abortController = new AbortController();
      const signal = this.abortController.signal;
      this._emitStateUpdate();

      try {
        await bridge.prepare();

        const initial = await inspectPortalStateSettled(signal);
        if (initial.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
          await activateEvrakTab(signal);
        }

        const readyState = await inspectPortalStateSettled(signal);
        if (readyState.portalStatus !== PORTAL_STATUS.READY) {
          this.portalStatus = readyState.portalStatus;
          this.portalMessage = readyState.message;
          this.runStatus = RUN_STATUS.IDLE;
          this._emitStateUpdate();
          return this.getPublicState();
        }

        this.caseInfo = readyState.caseInfo;
        this.caseHash = await sha256Hex(buildCaseSignature(this.caseInfo.title));
        const totalPages = readyState.pagination.totalPages || 1;
        const startPage = readyState.pagination.currentPage || 1;

        this._checkPortalParts();
        const scanPlan = this._createRunPlan();
        const allItems = [];
        const pages = new Map();
        let mainCount = 0;
        let attCount = 0;
        let dupSkipped = 0;
        let pendingDocs = 0;
        let pending = 0;
        const countPending = (item) => {
          if (item.isAttachment || !(item.pendingAttachments > 0)) return;
          pendingDocs += 1;
          pending += item.pendingAttachments;
        };

        for (let p = 1; p <= totalPages; p += 1) {
          this.currentActionText = `Sayfalar taranıyor (${p} / ${totalPages})...`;
          this._emitStateUpdate();

          await navigateToPage(p, signal);
          await expandAllFoldersOnCurrentPage(signal);

          const pageResult = await documentTree.readPage(this.caseInfo, p);
          pages.set(p, selectionLib.pageSignature(pageResult.items));

          const plannedItems = await this._dedupeItems(pageResult.items, scanPlan);
          for (const item of plannedItems) {
            countPending(item);
            allItems.push(item);
            if (item.isAttachment) attCount += 1;
            else mainCount += 1;
          }
        }

        for (const item of await this._resolveRecentItems(scanPlan)) {
          countPending(item);
          allItems.push(item);
          if (item.isAttachment) attCount += 1;
          else mainCount += 1;
        }
        dupSkipped += scanPlan.recentSkipped;

        // Return back to page 1 ready for download
        if (totalPages > 1 && startPage === 1) {
          await navigateToPage(1, signal);
        }

        const already = await this._countAlreadyDownloaded(allItems, true);
        const alreadyCompletedCount = already.count;

        this.lastScanHashes = allItems.filter((it) => !it.identityUnsure).map((it) => it.docHash);
        this.lastScanAttachments = selectionLib.attachmentsOf(allItems);
        this._rememberTree(allItems, totalPages);
        await this._updateNewInfo(this.lastScanHashes, true);
        const latestPag = (await inspectPortalState()).pagination || this.pagination;
        this.pagination = latestPag;
        this.scanSummary = {
          mainDocCount: mainCount,
          attachmentCount: attCount + pending,
          uniqueCount: mainCount + attCount + pending,
          pendingAttachmentDocs: pendingDocs,
          pendingAttachments: pending,
          duplicateRecentSkipped: dupSkipped,
          alreadyCompletedCount,
          completedSource: already.source,
          isAllPagesScanned: true,
          scannedPagesCount: totalPages
        };
        if (totalPages > 1) this.fullScan = { caseHash: this.caseHash, totalPages, pages, items: allItems, summary: this.scanSummary };
        this.currentActionText = `Tarama tamamlandı: Toplam ${mainCount + attCount + pending} dosya bulundu.`;
        this.runStatus = RUN_STATUS.IDLE;
        this._updateNewBadge();
      } catch (err) {
        if (err && err.name === 'AbortError') {
          this.runStatus = RUN_STATUS.IDLE;
          this.currentActionText = 'Tarama durduruldu.';
        } else {
          this.runStatus = RUN_STATUS.ERROR;
          this.lastError = err && err.message ? err.message : String(err);
        }
      } finally {
        this.abortController = null;
        this._closeBackgroundPortIfIdle();
        this._emitStateUpdate();
      }

      return this.getPublicState();
    }

    _createRunPlan() {
      return {
        seenEvrakIds: new Set(),
        seenHashes: new Set(),
        hashOccurrences: new Map(),
        firstByHash: new Map(),
        collisions: [],
        realIndex: createRealFolderIndex(),
        recentQueue: [],
        recentSeenIds: new Set(),
        recentSeenKeys: new Set(),
        recentSkippedRefs: new Set(),
        recentIdentities: new Set(),
        // Attachments announced by the "Ekleri Göster" links opened in this scan
        announced: new Map(),
        recentResolved: false,
        recentSkipped: 0
      };
    }

    /**
     * Removes in-run duplicates (same evrak listed on several pages); the remaining items keep their
     * natural order. Paths are assigned afterwards for the whole list at once (_planScannedItems),
     * identically for the download run and for the folder-sync manifest.
     *
     * Entries of "Dosyaya Eklenen Son 20 Evrak" are held back (runPlan.recentQueue): the same
     * document may be listed under "Tüm Evraklar" on a later page. They are released by
     * _resolveRecentItems() once every page has been read.
     */
    async _dedupeItems(items, runPlan) {
      const out = [];
      // The recent folder may be repeated on several pages, with re-issued evrak_id values. Its
      // entries are recognised by identity plus their order on the page, so a repeated listing is
      // queued only once while two distinct entries with the same identity are both kept.
      const pageIdentityCount = new Map();
      for (const item of items || []) {
        // The identity made from the row alone, before the list's other rows changed it (treeKnown)
        if (!item.baseHash) item.baseHash = item.docHash;
        if (item.inRecentFolder && !runPlan.recentResolved) {
          if (item.isAttachment) {
            if (runPlan.recentSkippedRefs.has(item.parentRef)) continue;
          } else {
            const identity = buildEvrakIdentityKey(item.label, item.meta);
            const occ = (pageIdentityCount.get(identity) || 0) + 1;
            pageIdentityCount.set(identity, occ);
            const key = `${identity}#${occ}`;
            const seenById = Boolean(item.inMemoryEvrakId && runPlan.recentSeenIds.has(item.inMemoryEvrakId));
            if (seenById || runPlan.recentSeenKeys.has(key)) {
              runPlan.recentSkippedRefs.add(item.ref);
              continue;
            }
            runPlan.recentSeenKeys.add(key);
          }
          if (item.inMemoryEvrakId) {
            const placeKey = treePositionKey(item);
            if (runPlan.recentSeenIds.has(placeKey)) continue;
            runPlan.recentSeenIds.add(placeKey);
          }
          runPlan.recentQueue.push(item);
          continue;
        }

        if (item.inMemoryEvrakId) {
          const placeKey = treePositionKey(item);
          if (runPlan.seenEvrakIds.has(placeKey)) continue;
          runPlan.seenEvrakIds.add(placeKey);
        } else if (runPlan.seenHashes.has(item.docHash)) {
          continue;
        }

        // Two different tree entries (different evrak_id) can carry identical visible metadata
        // (name, date, birim evrak no, type). When the tree tells their global evrak no (a main
        // document with attachments, or an attachment through its main document), both are told
        // apart by that number, whatever order UYAP lists them in. Otherwise the first occurrence
        // keeps the plain identity and every further occurrence gets an identity derived from its
        // order in the tree, so it is never mistaken for the first one.
        if (item.inMemoryEvrakId && !item.identityCollision && !item.numberKeyed) {
          const baseHash = item.docHash;
          const occurrence = (runPlan.hashOccurrences.get(baseHash) || 0) + 1;
          runPlan.hashOccurrences.set(baseHash, occurrence);
          if (occurrence === 1) {
            runPlan.firstByHash.set(baseHash, item);
          } else {
            const first = runPlan.firstByHash.get(baseHash);
            const itemNo = knownGlobalNo(item);
            const firstNo = first ? knownGlobalNo(first) : '';
            if (itemNo && firstNo && itemNo !== firstNo) {
              if (!first.numberKeyed) {
                runPlan.seenHashes.delete(first.docHash);
                first.docHash = await sha256Hex(`${first.canonicalSignature}|no:${firstNo}`);
                first.numberKeyed = true;
                runPlan.seenHashes.add(first.docHash);
              }
              item.docHash = await sha256Hex(`${item.canonicalSignature}|no:${itemNo}`);
              item.numberKeyed = true;
            } else {
              // Their attachments, once opened, may still tell them apart by number.
              if (item.pendingAttachments > 0 || (first && first.pendingAttachments > 0)) {
                item.identityUnsure = true;
                if (first) first.identityUnsure = true;
              }
              item.identityCollision = occurrence;
              item.docHash = await sha256Hex(`${item.canonicalSignature}|occ:${occurrence}`);
              runPlan.collisions.push(item);
            }
          }
        }

        runPlan.seenHashes.add(item.docHash);
        if (!item.inRecentFolder) runPlan.realIndex.add(item);
        out.push(item);
      }
      return out;
    }

    /**
     * Called after the last page: entries of "Dosyaya Eklenen Son 20 Evrak" that also exist under
     * "Tüm Evraklar" (matched by evrak_id or by date + Birim Evrak No + type) are dropped; the rest
     * are kept ("Diğer Evraklar"). With the setting turned off, every entry is kept in a folder
     * named as in UYAP.
     */
    async _resolveRecentItems(runPlan) {
      if (runPlan.recentResolved) return [];
      runPlan.recentResolved = true;
      const queue = runPlan.recentQueue.splice(0, runPlan.recentQueue.length);
      if (queue.length === 0) return [];
      let candidates = queue;
      if (this.settings.deduplicateRecentFolder !== false) {
        const selection = selectRecentOnlyItems(queue, runPlan.realIndex);
        candidates = selection.kept;
        runPlan.recentSkipped += selection.skipped;
      }
      const before = candidates.length;
      const planned = await this._dedupeItems(candidates, runPlan);
      runPlan.recentSkipped += before - planned.length;
      return planned;
    }

    /**
     * Main documents of "Son 20 Evrak" whose attachments need not be opened: they are dropped from
     * the list anyway, because the document is under "Tüm Evraklar" of the same page or was already
     * listed in the recent folder of an earlier page.
     */
    _recentRefsToLeave(pageItems, page, runPlan) {
      const recent = pageItems.filter((it) => it.inRecentFolder && !it.isAttachment);
      const leave = new Set();
      if (recent.length === 0) return leave;
      for (const it of recent) {
        const key = buildEvrakIdentityKey(it.label, it.meta);
        if (page === 1) runPlan.recentIdentities.add(key);
        else if (runPlan.recentIdentities.has(key)) leave.add(it.ref);
      }
      if (this.settings.deduplicateRecentFolder !== false) {
        const index = createRealFolderIndex();
        for (const it of pageItems) index.add(it);
        const kept = new Set(selectRecentOnlyItems(recent, index).kept.map((it) => it.ref));
        for (const it of recent) if (!kept.has(it.ref)) leave.add(it.ref);
      }
      return leave;
    }

    /**
     * Reads the open page with the attachments of its documents: the portal lists attachments only
     * after "Ekleri Göster" is clicked on each document, so the links are opened first. A document
     * whose attachments the portal does not open keeps pendingAttachments > 0 and is reported.
     */
    async _readPageItems(page, signal, runPlan) {
      const read = async () => {
        const result = await documentTree.readPage(this.caseInfo, page);
        for (const it of result.items) {
          if (it.isAttachment) continue;
          // What an opened link had announced is no longer in the tree: kept for the whole scan.
          const key = `${it.ref}|${it.label}`;
          const known = runPlan.announced.get(key) || 0;
          if (it.announcedAttachments > known) runPlan.announced.set(key, it.announcedAttachments);
          else it.announcedAttachments = known;
        }
        return result;
      };

      let result = await read();
      const gaveUp = new Set();
      let streak = 0;
      // Read again after opening; a tree drawn again meanwhile holds unopened links once more.
      for (let round = 0; round < 4; round += 1) {
        const leave = this._recentRefsToLeave(result.items, page, runPlan);
        const waiting = result.items.filter((it) => !it.isAttachment && it.pendingAttachments > 0 && !leave.has(it.ref) && !gaveUp.has(it.ref));
        if (waiting.length === 0 || streak >= ATTACHMENT_FAILURE_STREAK_LIMIT) break;
        const before = this.currentActionText;
        for (let i = 0; i < waiting.length; i += 1) {
          await this._waitIfPausedOrAborted(signal);
          this.currentActionText = `Ekler portalda açılıyor (Ekleri Göster): ${i + 1} / ${waiting.length}...`;
          this._emitStateUpdate();
          const res = await openAttachmentsOf(waiting[i], signal);
          if (res.ok) {
            streak = 0;
          } else {
            streak += 1;
            gaveUp.add(waiting[i].ref);
            this._log('warn', `${logNames.mark(waiting[i].label)}: ekleri portalda açılamadı (${logNames.mark(res.message || 'neden bildirilmedi')}).`);
            if (streak >= ATTACHMENT_FAILURE_STREAK_LIMIT) {
              this._log('warn', `UYAP art arda ${streak} evrakın eklerini açmadığı için bu sayfadaki diğer ekler denenmedi.`);
              break;
            }
          }
          await sleep(120, signal);
        }
        this.currentActionText = before;
        this._emitStateUpdate();
        result = await read();
      }
      return result;
    }

    /** Documents of a list whose announced attachments are not (all) in it, by kind. */
    _attachmentGaps(items) {
      const out = { notRead: [], notShown: [], fewer: [] };
      for (const it of items || []) {
        if (it.runOutcome === RUN_OUTCOME.NOT_SELECTED) continue;
        const gap = attachmentGapOf(it);
        if (gap) out[gap].push(it);
      }
      return out;
    }

    /** A list that must be complete (folder sync, selection) is refused while attachments are unread. */
    _requireAttachmentsRead(items) {
      const { notRead } = this._attachmentGaps(items);
      if (notRead.length === 0) return;
      throw new Error(
        `UYAP ${notRead.length} evrakın eklerini açmadığı için evrak listesi eksik okundu (${listLabels(notRead, 5)}). ` +
          'Bir süre sonra yeniden denenmelidir.'
      );
    }

    _logAttachmentGaps(items) {
      const { notRead, notShown, fewer } = this._attachmentGaps(items);
      this.notShownAttachments = attachmentsNotShown(items);
      const missing = this.notShownAttachments.attachments;
      if (missing > 0) {
        this._log('info', `UYAP’ın bildirdiği toplam: ${items.length + missing} dosya. Portalda listelenen: ${items.length}; bildirilip gösterilmeyen ek: ${missing}.`);
      }
      if (notShown.length > 0) {
        this._log('warn', `UYAP ${notShown.length} evrakın eki olduğunu bildiriyor ancak “Ekleri Göster” açıldığında ek göstermiyor; bu ekler indirilemez (dava dosyasında kendi başına zaten listelenen belgeler olmaları beklenir; portal hangi belge olduklarını bildirmez): ${listLabels(notShown, 12, logNames.mark)}.`);
      }
      if (fewer.length > 0) {
        this._log('warn', `UYAP ${fewer.length} evrakta bildirdiğinden az ek gösteriyor: ${fewer.slice(0, 12).map((it) => `${logNames.mark(it.label)} (bildirilen ${it.announcedAttachments}, gösterilen ${it.childCount})`).join(', ')}.`);
      }
      if (notRead.length > 0) {
        this._log('warn', `${notRead.length} evrakın ekleri portalda açılamadığı için bu indirmede inmeyecek: ${listLabels(notRead, 12, logNames.mark)}.`);
      }
    }

    /**
     * Compares the main documents of a page (outside “Son 20 Evrak”) with the earlier pages:
     * repeats — the earlier page that lists exactly the same documents in the same folders (the
     * portal repeated the whole tree); again — how many documents look like one of an earlier page
     * but have another id. Those are kept: two documents may look the same (see _dedupeItems).
     */
    _comparePage(page, pageItems, pageDocs) {
      const docs = (pageItems || []).filter((it) => !it.isAttachment && !it.inRecentFolder);
      const keyOf = (it) => `${(it.folderSegments || []).map((x) => stripFolderCount(x)).join('/')}|${buildEvrakIdentityKey(it.label, it.meta)}`;
      const keys = docs.map(keyOf).sort();
      const signature = keys.join('\n');
      const ids = new Set();
      const before = new Set();
      let repeats = 0;
      for (const [n, p] of pageDocs) {
        if (p.signature === signature && docs.length > 0 && !repeats) repeats = n;
        p.keys.forEach((k) => before.add(k));
        p.ids.forEach((id) => ids.add(id));
      }
      // One or two documents may be others that look the same: a repetition is told only from a
      // longer list, or from the entries' own ids.
      if (repeats && docs.length < 3 && !docs.every((it) => ids.has(it.inMemoryEvrakId))) repeats = 0;
      const again = repeats ? 0 : docs.filter((it) => before.has(keyOf(it)) && !ids.has(it.inMemoryEvrakId)).length;
      pageDocs.set(page, { signature, keys, ids: docs.map((it) => it.inMemoryEvrakId).filter(Boolean) });
      return { repeats, again };
    }

    /**
     * Reads every page of the case (no download) and returns the unique items in natural order:
     * the entries of the real folders page by page, then the kept "Son 20 Evrak" entries.
     */
    async _scanAllPages(totalPages, signal, { stable = false, describe = null } = {}) {
      const runPlan = this._createRunPlan();
      const items = [];
      const pageDocs = new Map();
      this.pageFileCounts = new Map();
      this._checkPortalParts();
      for (let page = 1; page <= totalPages; page += 1) {
        await this._waitIfPausedOrAborted(signal);
        this.progress.currentPage = page;
        this.currentActionText = describe ? describe(page, totalPages) : `Sayfa ${page} / ${totalPages} taranıyor...`;
        this._emitStateUpdate();

        await navigateToPage(page, signal);
        await expandAllFoldersOnCurrentPage(signal);

        const pageResult = stable
          ? await this._collectStablePageItems(page, signal, runPlan)
          : await this._readPageItems(page, signal, runPlan);
        if (!caseWindow.isCaseOpen()) {
          throw new Error('Tarama sırasında dava dosyası penceresi kapandı.');
        }
        this.pageFileCounts.set(page, mainDocumentCount());
        // The tree may be repeated on a later page with newly issued ids: every page is compared
        // with the earlier ones before anything is downloaded.
        const seen = this._comparePage(page, pageResult.items, pageDocs);
        if (seen.repeats) {
          this._log('warn', `Sayfa ${page}, sayfa ${seen.repeats} ile aynı evrakları listeliyor; yinelenen liste ayrıca indirilmeyecek.`);
        } else if (seen.again > 0) {
          this._log('info', `Sayfa ${page}: ${seen.again} evrakın görünen bilgileri önceki sayfalardaki bir evrakla aynı; ayrı evrak olabilecekleri için listede tutuldu.`);
        }
        const pageItems = seen.repeats ? pageResult.items.filter((it) => it.inRecentFolder) : pageResult.items;
        items.push(...(await this._dedupeItems(pageItems, runPlan)));
      }
      items.push(...(await this._resolveRecentItems(runPlan)));
      if (stable) this._requireAttachmentsRead(items);
      this._logAttachmentGaps(items);
      this._rememberTree(items, totalPages);
      return { items, runPlan };
    }

    /**
     * Keeps, for the Evrak tab's additions, the identity every row got in a full reading of the tree:
     * a row's own identity (base) may change by the list's other pages (|no:, |occ:N); a row the
     * reading was unsure of is left out. Memory only, for the open case.
     */
    _rememberTree(items, totalPages) {
      const byRef = new Map();
      for (const it of items || []) {
        if (!it || !it.ref || !it.baseHash || it.identityUnsure) continue;
        byRef.set(it.ref, { base: it.baseHash, h: it.docHash });
      }
      this.treeKnown = { caseHash: this.caseHash, totalPages: Number(totalPages) || 1, mains: new Map(this.pageFileCounts || []), byRef, at: Date.now() };
    }

    /**
     * The rows of the Evrak tab now drawn, each with its identity only where it is certain (the
     * review's rule): a tree of one page is read as a download reads it (_dedupeItems, the recent
     * folder after); on a tree of more pages a row takes the identity the last full reading gave it,
     * only when its own identity and place are the same. A row of “Son 20 Evrak”, of a page not read,
     * or unsure, gets no marks and no box. Nothing of the page is touched (document-tree.js reads).
     *   → { caseHash, page, totalPages, reason: '' | 'pages' | 'lazy', byEl: Map(el → doc), docs }
     */
    async _evrakRowsNow() {
      // Every row's addition asks, and the signature reads the whole tree: read anew for each row, the
      // work grew with the square of the rows and a tree of many documents froze the tab.
      if (!this._treeNow) {
        this._treeNow = ns.portal.dom.oncePerTurn(() => {
          const open = caseWindow.openCaseInfo();
          return { info: open, sig: open && open.title ? documentTree.treeSignature() : '' };
        });
      }
      const { info, sig } = this._treeNow();
      if (!info || !info.title) {
        this.treeKnown = null;
        this._evrakCache = null;
        return null;
      }
      const cached = this._evrakCache;
      if (cached && sig && cached.sig === sig && Date.now() - cached.at < 4000) return cached.value;
      // Every row's addition asks at once: one reading serves them all
      if (this._evrakPending && this._evrakPending.sig === sig) return this._evrakPending.job;
      const job = this._readEvrakRows(info, sig);
      this._evrakPending = { sig, job };
      try {
        return await job;
      } finally {
        if (this._evrakPending && this._evrakPending.job === job) this._evrakPending = null;
      }
    }

    async _readEvrakRows(info, sig) {
      const caseHash = await sha256Hex(buildCaseSignature(info.title));
      const read = await documentTree.readTreeRows(info);
      if (!read) return null;
      const copies = read.rows.map((r) => ({ ...r.item }));
      const elOf = new Map(read.rows.map((r) => [r.item.ref, r.el]));
      const sure = new Map(); // ref -> item with its final identity
      let reason = '';
      const known = this.treeKnown && this.treeKnown.caseHash === caseHash ? this.treeKnown : null;
      if (read.totalPages === 1 && !read.lazy) {
        const plan = this._createRunPlan();
        const out = await this._dedupeItems(copies, plan);
        out.push(...(await this._resolveRecentItems(plan)));
        for (const it of out) if (!it.inRecentFolder && !it.identityUnsure && !it.identityCollision) sure.set(it.ref, it);
      } else if (known && known.totalPages === read.totalPages && (!known.mains.has(read.page) || known.mains.get(read.page) === read.mains)) {
        for (const it of copies) {
          const k = known.byRef.get(it.ref);
          if (k && k.base === it.docHash && !it.inRecentFolder) sure.set(it.ref, { ...it, docHash: k.h });
        }
      } else {
        reason = read.lazy ? 'lazy' : 'pages';
      }
      const items = [...sure.values()].filter((it) => elOf.get(it.ref));
      const described = describeIndexDocuments(items, info, this.settings);
      const hashes = items.map((it) => it.docHash);
      // Asked for the case on screen: this.caseHash is the case last read in this tab — another one
      // after a queue, none before the first work — and its history would mark these rows wrongly.
      const fresh = hashes.length ? await this._newHashesFor(hashes, caseHash).catch(() => null) : null;
      const newSet = fresh && fresh.baseline !== selectionLib.BASELINE.NONE ? fresh.newHashes : new Set();
      const done = hashes.length ? await this._historyHashes(items, '', caseHash) : new Set();
      const inSession = caseHash === this.caseHash ? this.sessionCompletedHashes : new Set();
      const counts = hashes.length ? await this._sendBgMessage(MSG.PORTAL_COUNTS, { hs: [], docs: hashes }).catch(() => null) : null;
      const byRefH = new Map(items.map((it) => [it.ref, it.docHash]));
      const byEl = new Map();
      const docs = items.map((it, i) => {
        const d = described[i];
        const doc = {
          h: it.docHash,
          parentH: it.isAttachment ? byRefH.get(it.parentRef) || '' : '',
          label: d.label,
          date: d.date,
          type: d.type,
          evrakNo: d.evrakNo,
          globalNo: d.globalNo,
          isAttachment: Boolean(it.isAttachment),
          isNew: newSet.has(it.docHash),
          done: done.has(it.docHash) || inSession.has(it.docHash),
          notes: counts && counts.docs && counts.docs[it.docHash] ? Number(counts.docs[it.docHash].notes) || 0 : 0
        };
        byEl.set(elOf.get(it.ref), doc);
        return doc;
      });
      const value = { caseHash, page: read.page, totalPages: read.totalPages, reason, byEl, docs };
      this._evrakCache = { sig, at: Date.now(), value };
      return value;
    }

    /** Whether a work of Kâtip runs in this tab (the Evrak tab's additions are taken away meanwhile). */
    _katipBusy() {
      return this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING || this.runStatus === RUN_STATUS.STOPPING ||
        Boolean(this.watchRun) || this._hearingsRunning() || Boolean(this.queueRun || this.queueWaiting || this.queueMergeWait) ||
        Boolean(this.hideRunning || this.syncOpening);
    }

    /**
     * Assigns every scanned item its relative path. When a path would be longer than the limit, the
     * decision stored for this case is used; without one, the run waits for the user's choice
     * (interactive) or stops with an explanation (folder sync).
     */
    async _planScannedItems(items, signal, { interactive }) {
      const stored = await this._loadNamingDecision();
      let result = planItems(items, this.caseInfo, this.settings, stored);

      if (result.needsDecision) {
        const report = result.report;
        if (!interactive) {
          const err = new Error(
            'Bu dava dosyasında bazı dosya yolları çok uzun ve nasıl kısaltılacakları henüz seçilmedi. ' +
              'Önce eklenti penceresinden indirme başlatılarak kısaltma seçimi yapılmalıdır.'
          );
          err.code = 'NAMING_DECISION_REQUIRED';
          throw err;
        }
        if (!report.anyFeasible) {
          throw new Error(
            `Bazı dosya yolları ${report.limit} karakter sınırını aşıyor (en uzunu ${report.longest} karakter) ` +
              've dava klasörü adı ya da evrak türleri kısaltılarak sınırın altına indirilemiyor. ' +
              'Ayarlardan ana klasör adı kısaltılabilir ya da daha az klasör açan bir klasör yapısı veya ek yerleşimi seçilebilir.'
          );
        }

        let errorText = '';
        for (;;) {
          const choice = await this._awaitNamingChoice(report, signal, errorText);
          let decision = buildShorteningDecision(report, choice);
          const namesFolder = choice && (choice.mode === SHORTENING_MODES.CASE_FOLDER || choice.mode === SHORTENING_MODES.COMBINED);
          if (!decision) {
            errorText = namesFolder
              ? `Klasör adı boş olamaz ve en fazla ${report.options[choice.mode].maxLength} karakter olabilir.`
              : 'Bu seçenek kullanılamıyor; başka bir seçenek seçilmelidir.';
            continue;
          }
          if (decision.mode === SHORTENING_MODES.COMBINED) {
            decision = completeCombinedDecision(items, this.caseInfo, this.settings, decision);
            if (!decision) {
              errorText = 'Bu klasör adıyla evrak türleri kısaltılsa da yollar sınırın altına inmiyor; daha kısa bir ad girilmelidir.';
              continue;
            }
          }
          const next = planItems(items, this.caseInfo, this.settings, decision);
          if (next.needsDecision || !next.decisionUsed) {
            errorText = 'Bu seçimle bütün yollar sınırın altına inmedi; başka bir seçenek seçilmelidir.';
            continue;
          }
          await this._saveNamingDecision(decision);
          const typeCount = decision.typeSlugMap ? Object.keys(decision.typeSlugMap).length : 0;
          this._log('info', [
            decision.caseFolderName ? `dava klasörü adı “${decision.caseFolderName}” olarak belirlendi` : '',
            typeCount ? `${typeCount} evrak türünün dosya adındaki karşılığı kısaltıldı` : ''
          ].filter(Boolean).join('; ').replace(/^./, (c) => `Uzun yollar için ${c}`));
          result = next;
          break;
        }
      }

      items.forEach((item, i) => {
        item.plannedStem = result.stems[i];
      });
      return result.planner;
    }

    /** Waits until the user picks a way of shortening long paths in the extension window. */
    _awaitNamingChoice(report, signal, errorText = '') {
      return new Promise((resolve, reject) => {
        if (signal && signal.aborted) {
          reject(new DOMException('İşlem durduruldu.', 'AbortError'));
          return;
        }
        const onAbort = () => {
          cleanup();
          reject(new DOMException('İşlem durduruldu.', 'AbortError'));
        };
        const cleanup = () => {
          if (signal) signal.removeEventListener('abort', onAbort);
          this.namingChoiceResolver = null;
          this.namingDecision = null;
          this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '' }).catch(() => {});
        };
        this.namingChoiceResolver = (choice) => {
          cleanup();
          if (this.runStatus === RUN_STATUS.AWAITING_DECISION) this.runStatus = RUN_STATUS.RUNNING;
          this.currentActionText = 'Seçim alındı; dosya yolları yeniden hesaplanıyor...';
          this._emitStateUpdate();
          resolve(choice || null);
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        this.namingDecision = { ...report, errorText };
        this.runStatus = RUN_STATUS.AWAITING_DECISION;
        this.currentActionText =
          `${report.overflowCount} dosyanın yolu ${report.limit} karakter sınırını aşıyor. ` +
          'Nasıl kısaltılacağı eklenti penceresinden seçilmelidir.';
        if (!errorText) this._log('warn', this.currentActionText);
        this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '?', color: '#d97706' }).catch(() => {});
        this._emitStateUpdate();
      });
    }

    resolveNamingChoice(choice) {
      if (this.runStatus === RUN_STATUS.AWAITING_DECISION && typeof this.namingChoiceResolver === 'function') {
        this.namingChoiceResolver(choice && typeof choice === 'object' ? choice : null);
      }
      return this.getPublicState();
    }

    /*
     * Long-path decisions are kept encrypted by the background (the device key is out of reach of
     * this tab): asked for, saved and cleared with MSG.NAMING_DECISION.
     */
    async _loadNamingDecision() {
      if (!this.caseHash) return null;
      const resp = await this._sendBgMessage(MSG.NAMING_DECISION, { op: 'get', caseHash: this.caseHash }).catch(() => null);
      return resp && resp.ok && resp.decision ? resp.decision : null;
    }

    async _saveNamingDecision(decision) {
      if (!this.caseHash) return;
      // When it cannot be kept the decision applies to this run only
      await this._sendBgMessage(MSG.NAMING_DECISION, { op: 'set', caseHash: this.caseHash, decision }).catch(() => null);
    }

    async _clearNamingDecision() {
      if (!this.caseHash) return;
      await this._sendBgMessage(MSG.NAMING_DECISION, { op: 'clear', caseHash: this.caseHash }).catch(() => null);
    }

    /**
     * The case goes into the encrypted record of downloaded cases (title, case folder, when, where;
     * the query it was opened with and its esas no, to open it again for a folder sync).
     * @param {{ kind: 'folder', key: string }|{ kind: 'downloads' }|null} target
     */
    async _noteDownloadedCase(target, names, indexId = 0) {
      if (!this.caseHash || !names || !names.caseFolderName) return;
      const title = (this.caseInfo && this.caseInfo.title) || '';
      const no = title.split(' - ')[0] || '';
      const esas = caseWatch.esasOf(no) || caseWatch.esasOf(title);
      await this._sendBgMessage(MSG.CASE_DOWNLOADED, {
        caseHash: this.caseHash,
        title,
        folder: names.caseFolderName,
        root: names.rootFolderName || '',
        target,
        indexId: Number.isInteger(indexId) ? indexId : 0,
        query: this.lastQuery || null,
        esas
      }).catch(() => null);
    }

    _runTarget() {
      return this.writeTarget ? { kind: 'folder', key: this.writeTarget } : { kind: 'downloads' };
    }

    /**
     * Walks every page/folder (read-only, no download) and returns the exact relative file stems the
     * downloader would produce for this case. Used by the folder-sync page to compare a folder on disk
     * with the case. Contains no evrak_id; nothing here is persisted.
     */
    /**
     * The case's whole list for the selection page (src/select): every page is read as for a
     * folder sync, paths are planned with the stored long-path decision, and each document tells
     * whether it is new and whether it was downloaded already (chosen folder: its file is there;
     * Chrome's download folder: the download history). Moves back to page 1 afterwards.
     */
    async buildSelectionList() {
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING || this.runStatus === RUN_STATUS.STOPPING) {
        throw new Error('İndirme veya tarama sürerken seçim listesi hazırlanamaz. Önce işlem durdurulmalıdır.');
      }
      this.runStatus = RUN_STATUS.SCANNING;
      this._ensureBackgroundPort();
      this.lastError = '';
      this.abortController = new AbortController();
      const signal = this.abortController.signal;
      this.currentActionText = 'Seçerek indirme için evrak listesi hazırlanıyor...';
      this._emitStateUpdate();

      try {
        await bridge.prepare();

        let inspected = await inspectPortalStateSettled(signal);
        if (inspected.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
          await activateEvrakTab(signal);
          inspected = await inspectPortalStateSettled(signal);
        }
        if (inspected.portalStatus !== PORTAL_STATUS.READY) {
          throw new Error(inspected.message || 'Evrak ağacı hazır değil.');
        }
        const nextCaseHash = await sha256Hex(buildCaseSignature(inspected.caseInfo.title));
        if (this.caseHash && this.caseHash !== nextCaseHash) this._resetSessionStateForNewCase();
        this.caseInfo = inspected.caseInfo;
        this.caseHash = nextCaseHash;

        const totalPages = Math.max(1, inspected.pagination.totalPages || 1);
        const { items } = await this._scanAllPages(totalPages, signal, {
          stable: true,
          describe: (page, total) => (total > 1 ? `Seçim listesi hazırlanıyor: sayfa ${page} / ${total}...` : 'Seçim listesi hazırlanıyor...')
        });
        let planned = true;
        try {
          await this._planScannedItems(items, signal, { interactive: false });
        } catch (err) {
          if (!err || err.code !== 'NAMING_DECISION_REQUIRED') throw err;
          planned = false;
        }
        if (totalPages > 1) {
          await navigateToPage(1, signal);
        }

        const hashes = items.map((it) => it.docHash);
        const newResult = await this._updateNewInfo(hashes, true);
        const done = await this._downloadedHashes(items, planned, signal);
        const docs = describeIndexDocuments(items, this.caseInfo, this.settings).map((d, i) => ({
          key: d.key,
          parentKey: d.parentKey,
          h: items[i].docHash,
          label: d.label,
          date: d.date,
          type: d.type,
          evrakNo: d.evrakNo,
          globalNo: d.globalNo,
          folders: d.folders,
          isAttachment: d.isAttachment,
          attachmentIndex: d.attachmentIndex,
          isNew: newResult ? newResult.newHashes.has(items[i].docHash) : false,
          done: done.set ? done.set.has(items[i].docHash) : false
        }));
        const mainCount = docs.filter((d) => !d.isAttachment).length;
        this.scanSummary = {
          ...this.scanSummary,
          pendingAttachmentDocs: 0,
          pendingAttachments: 0,
          mainDocCount: mainCount,
          attachmentCount: docs.length - mainCount,
          uniqueCount: docs.length,
          isAllPagesScanned: true,
          scannedPagesCount: totalPages
        };
        this.currentActionText = `Seçim listesi hazır: ${docs.length} evrak/ek.`;
        return {
          caseTitle: this.caseInfo.title,
          caseHash: this.caseHash,
          // Sent back with what is asked for this case: the queue may open another one here meanwhile
          query: this._queryOfOpenCase(),
          totalPages,
          docs,
          newInfo: this.newInfo,
          doneSource: done.source,
          doneMessage: done.message || ''
        };
      } catch (err) {
        this.lastError = err && err.message ? err.message : String(err);
        this.currentActionText = `Seçim listesi hazırlanamadı: ${this.lastError}`;
        throw err;
      } finally {
        this.runStatus = RUN_STATUS.IDLE;
        this.abortController = null;
        this._closeBackgroundPortIfIdle();
        this._updateNewBadge();
        this._emitStateUpdate();
      }
    }

    /**
     * How many listed documents a download would not fetch again, shown before a download:
     *  - Chrome's download folder: the download history (entries whose file is gone from Chrome's
     *    download list are dropped; documents written to a chosen folder do not count) → 'history';
     *  - chosen folder: the files in that folder, when the list is complete and the paths can be
     *    planned without asking (→ 'folder'); otherwise unknown until a download reads the folder
     *    (→ 'unknown', count 0).
     * The chosen folder is read again at most every few seconds for the same case, list and place.
     * @returns {Promise<{ count: number, source: 'history'|'folder'|'unknown' }>}
     */
    async _countAlreadyDownloaded(items, complete) {
      const none = { count: 0, source: 'history' };
      if (!this.caseHash || !Array.isArray(items) || items.length === 0) return none;
      let target = null;
      try {
        target = await this._resolveWriteTarget('');
      } catch {
        return { count: 0, source: 'unknown' };
      }
      if (!target) {
        const set = await this._historyHashes(items, 'downloads');
        let count = 0;
        for (const it of items) if (set.has(it.docHash) || this.sessionCompletedHashes.has(it.docHash)) count += 1;
        return { count, source: 'history' };
      }
      const key = `${this.caseHash}|${target}|${complete ? 1 : 0}|${items.length}|${items[0].docHash}|${items[items.length - 1].docHash}`;
      const cached = this._alreadyCache;
      if (cached && cached.key === key && Date.now() - cached.at < 8000) return cached.value;
      let value;
      if (!complete) {
        value = { count: 0, source: 'unknown' };
      } else {
        // Planned on copies: the open page's items keep their state.
        const copies = items.map((it) => ({ ...it }));
        let planned = true;
        try {
          await this._planScannedItems(copies, null, { interactive: false });
        } catch {
          planned = false;
        }
        if (!planned) {
          value = { count: 0, source: 'unknown' };
        } else {
          const res = await this._downloadedHashes(copies, true, null);
          value = res.source === 'folder'
            ? { count: copies.filter((it) => res.set.has(it.docHash)).length, source: 'folder' }
            : { count: 0, source: 'unknown' };
        }
      }
      this._alreadyCache = { key, at: Date.now(), value };
      return value;
    }

    /**
     * Which documents were downloaded already, as a download would decide it: in the chosen folder
     * by its files (when the paths are known), otherwise by the download history.
     * @returns {Promise<{ set: Set<string>|null, source: 'folder'|'history'|'none', message?: string }>}
     */
    async _downloadedHashes(items, planned, signal) {
      let target = null;
      try {
        target = await this._resolveWriteTarget('');
      } catch (err) {
        target = null;
        const viaHistory = await this._historyHashes(items, 'folder');
        return { set: viaHistory, source: 'history', message: err && err.message ? err.message : '' };
      }
      if (target && planned) {
        // The items and folder are passed in: the tab's own run state (a finished run's items and
        // folder, which the summary and the merge page read) is not touched meanwhile.
        const set = await this._folderPresenceSet(signal, { quiet: true, items, key: target });
        if (set) return { set: new Set(set), source: 'folder' };
      }
      return { set: await this._historyHashes(items, target ? 'folder' : 'downloads'), source: 'history' };
    }

    async _historyHashes(items, location = '', caseHash = this.caseHash) {
      if (!caseHash || items.length === 0) return new Set();
      const resp = await this._sendBgMessage(MSG.QUERY_COMPLETED_HASHES, {
        caseHash,
        docHashes: items.map((it) => it.docHash),
        location
      }).catch(() => null);
      if (caseHash === this.caseHash) this._forgetStale(resp);
      return new Set(resp && Array.isArray(resp.completedHashes) ? resp.completedHashes : []);
    }

    /** Documents whose file is gone from Chrome's download folder are no longer "done in this session". */
    _forgetStale(resp) {
      if (resp && Array.isArray(resp.staleHashes)) {
        for (const h of resp.staleHashes) this.sessionCompletedHashes.delete(h);
      }
    }

    async buildSyncManifest() {
      if (
        this._isRunActive() ||
        this.runStatus === RUN_STATUS.SCANNING ||
        this.runStatus === RUN_STATUS.STOPPING
      ) {
        throw new Error('İndirme veya tarama sürerken klasör eşitlemesi yapılamaz. Lütfen önce işlemi durdurun.');
      }

      this.runStatus = RUN_STATUS.SCANNING;
      // Tree walks run while the user may be on another tab (sync page): waits use the wake service.
      this._ensureBackgroundPort();
      this.lastError = '';
      this.abortController = new AbortController();
      const signal = this.abortController.signal;
      this.currentActionText = 'Klasör eşitlemesi için evrak listesi taranıyor...';
      this._emitStateUpdate();

      try {
        await bridge.prepare();

        let inspected = await inspectPortalStateSettled(signal);
        if (inspected.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
          await activateEvrakTab(signal);
          inspected = await inspectPortalStateSettled(signal);
        }
        if (inspected.portalStatus !== PORTAL_STATUS.READY) {
          throw new Error(inspected.message || 'Evrak ağacı hazır değil.');
        }

        const nextCaseHash = await sha256Hex(buildCaseSignature(inspected.caseInfo.title));
        if (this.caseHash && this.caseHash !== nextCaseHash) {
          this._resetSessionStateForNewCase();
        }
        this.caseInfo = inspected.caseInfo;
        this.caseHash = nextCaseHash;

        const totalPages = Math.max(1, inspected.pagination.totalPages || 1);
        this.lastCaseDetails = await this._readCaseDetails(signal);
        this.lastParties = await this._readParties(signal);
        const { items } = await this._scanAllPages(totalPages, signal, {
          stable: true,
          describe: (page, total) => `Eşitleme taraması: sayfa ${page} / ${total}...`
        });
        const planner = await this._planScannedItems(items, signal, { interactive: false });
        // Kept as the case's known documents once the sync is applied (afterFolderSyncApplied).
        this.lastManifestHashes = {
          caseHash: this.caseHash,
          hashes: items.map((it) => it.docHash),
          attachments: selectionLib.attachmentsOf(items),
          names: this._caseFolderNamesOf(items)
        };
        const newResult = await this._newHashesFor(this.lastManifestHashes.hashes);

        const entries = [];
        let mainCount = 0;
        let attCount = 0;
        for (const item of items) {
          if (item.isAttachment) attCount += 1;
          else mainCount += 1;
          entries.push({
            h: item.docHash,
            c: item.identityCollision || 0,
            stem: item.plannedStem,
            label: item.isAttachment && item.parentLabel ? `${item.parentLabel} › ${item.label}` : item.label
          });
        }

        if (totalPages > 1) {
          await navigateToPage(1, signal);
        }

        this.scanSummary = {
          ...this.scanSummary,
          pendingAttachmentDocs: 0,
          pendingAttachments: 0,
          mainDocCount: mainCount,
          attachmentCount: attCount,
          uniqueCount: entries.length,
          isAllPagesScanned: true,
          scannedPagesCount: totalPages
        };
        this.currentActionText = `Eşitleme taraması tamamlandı: ${entries.length} evrak/ek.`;

        return {
          caseTitle: this.caseInfo.title,
          caseHash: this.caseHash,
          query: this._queryOfOpenCase(),
          known: { hashes: this.lastManifestHashes.hashes, attachments: this.lastManifestHashes.attachments, names: this.lastManifestHashes.names },
          caseFolderName: planner.caseFolder,
          rootFolderName: planner.rootFolder,
          folderStructure: planner.structure,
          attachmentLayout: planner.attachmentLayout,
          totalPages,
          entries,
          // For the case index and the integrity report written at the end of a folder sync.
          indexDocuments: describeIndexDocuments(items, this.caseInfo, this.settings).map((d, i) => ({
            ...d,
            isNew: newResult.newHashes.has(items[i].docHash)
          })),
          // Parties for taraflar.txt and dizin.html (null when they could not be read).
          parties: this.lastParties && this.lastParties.ok ? { total: this.lastParties.total, rows: this.lastParties.rows } : null,
          partiesMessage: this.lastParties && !this.lastParties.ok ? this.lastParties.message : '',
          // Details for dosya_ayrinti_bilgileri.txt and dizin.html (null when there are none).
          details: this._caseDetailsData()
        };
      } catch (err) {
        this.lastError = err && err.message ? err.message : String(err);
        this.currentActionText = `Eşitleme taraması başarısız: ${this.lastError}`;
        throw err;
      } finally {
        this.runStatus = RUN_STATUS.IDLE;
        this.abortController = null;
        this._closeBackgroundPortIfIdle();
        this._emitStateUpdate();
      }
    }

    /**
     * Reads the tree of the current page until two consecutive readings list exactly the same entries.
     * A partially rendered tree must never be taken as the full evrak list of the case.
     */
    async _collectStablePageItems(page, signal, runPlan) {
      const readOnce = async () => {
        await expandAllFoldersOnCurrentPage(signal);
        const result = await this._readPageItems(page, signal, runPlan);
        const leave = this._recentRefsToLeave(result.items, page, runPlan);
        this._requireAttachmentsRead(result.items.filter((it) => !leave.has(it.ref)));
        const fingerprint = result.items.map((it) => `${it.inMemoryEvrakId || ''}#${it.docHash}`).join('|');
        return { result, fingerprint };
      };

      let previous = await readOnce();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await sleep(700, signal);
        const current = await readOnce();
        if (current.fingerprint === previous.fingerprint) {
          return current.result;
        }
        previous = current;
      }
      throw new Error(
        `Sayfa ${page} üzerindeki evrak listesi tutarlı okunamadı (her okumada farklı sonuç). Sayfa yenilenip tarama tekrarlanmalıdır.`
      );
    }

    /** @param {string} [folderKey] the folder store key of the synced folder ('' when not known) */
    async afterFolderSyncApplied(folderKey = '', synced = null) {
      // The case that was synced is not the one open here now (a queue went on in this tab): what was
      // read of it came back with the message, and the run of the case open here is left as it is
      const here = Boolean(synced && synced.caseHash && synced.caseHash === this.caseHash && !this._isRunActive());
      if (synced && synced.caseHash && !(here && this.lastManifestHashes && this.lastManifestHashes.caseHash === this.caseHash)) {
        const known = synced.known || {};
        const names = known.names || {};
        if (Array.isArray(known.hashes)) {
          const resp = await this._sendBgMessage(MSG.SAVE_KNOWN_DOCS, { caseHash: synced.caseHash, hashes: known.hashes, att: known.attachments ? selectionLib.attachmentTotals(known.attachments) : undefined }).catch(() => null);
          this._storeAnswer('known', resp, 'Davanın evrak listesi tarayıcıya kaydedilemedi; yeni evraklar bu listeyle belirlendiği için bu davada yeni evrak sayısı ve dava takibi önceki kayda göre çalışır.');
          this._watchAction({ type: 'seen', h: synced.caseHash }).catch(() => {});
        }
        if (names.caseFolderName) {
          const title = String(synced.title || '');
          await this._sendBgMessage(MSG.CASE_DOWNLOADED, {
            caseHash: synced.caseHash, title, folder: names.caseFolderName, root: names.rootFolderName || '', target: folderKey ? { kind: 'folder', key: folderKey } : null,
            indexId: 0, query: synced.query || null, esas: caseWatch.esasOf(title.split(' - ')[0] || '') || caseWatch.esasOf(title)
          }).catch(() => null);
        }
        if (!here) {
          this._log('info', 'Klasör eşitlemesi uygulandı: diskte doğrulanan evraklar tamamlandı olarak işaretlendi.', { general: true });
          return this.getPublicState();
        }
      }
      if (this.lastManifestHashes && this.lastManifestHashes.caseHash === this.caseHash) {
        await this._saveKnownDocs(this.lastManifestHashes.hashes, null, this.lastManifestHashes.attachments);
        await this._noteDownloadedCase(folderKey ? { kind: 'folder', key: folderKey } : null, this.lastManifestHashes.names);
      }
      this.sessionCompletedHashes.clear();
      this.sessionSeenEvrakIds.clear();
      this._alreadyCache = null;
      this.failedItems = [];
      this.sessionCheckpoint = null;
      this._log('info', 'Klasör eşitlemesi uygulandı: diskte doğrulanan evraklar tamamlandı olarak işaretlendi.');
      return this.refreshCurrentPageScan(false);
    }

    _resetSessionStateForNewCase() {
      // Nothing of the previous case's run stays on screen (progress, status, summary).
      if (!this._isRunActive() && this.runStatus !== RUN_STATUS.SCANNING && this.runStatus !== RUN_STATUS.STOPPING) {
        this.runStatus = RUN_STATUS.IDLE;
      }
      this._resetRunView();
      this.notShownAttachments = null;
      this.sessionCheckpoint = null;
      this.sessionPlanner = null;
      this.newInfo = null;
      this.lastManifestHashes = null;
      this.lastParties = null;
      this.lastCaseDetails = null;
      this.sessionSeenEvrakIds.clear();
      this.sessionCompletedHashes.clear();
      this.treeKnown = null;
      this.fullScan = null;
      this._evrakCache = null;
      this.failedItems = [];
      this.typeChecks = [];
      this.pdfCopies = [];
      // SHA-256 of the files saved for each document in this run (for archives that repeat them)
      this.docHashes = new Map();
      this.archiveApprovals = [];
      this.errorPageStreak = 0;
      this.errorStreakGuardOff = false;
      this.deniedGuardOff = false;
      this.lastRunItems = null;
      this.runBytes = 0;
      this.runDownloadVia = '';
      this.finishSummary = null;
      this.recentLogs = [];
      this.warningBanner = '';
      this.lastError = '';
      this.downloadMode = DOWNLOAD_MODE.PRIMARY_EVENTS;
    }

    /** Progress, status text and the last run's summary back to "nothing has run yet". */
    _resetRunView() {
      this.progress = {
        total: 0,
        completed: 0,
        skipped: 0,
        failed: 0,
        inFlight: 0,
        currentPage: 1,
        totalPages: 1,
        startedAt: 0
      };
      this.pauseReason = '';
      this.currentActionText = '';
      this.finishSummary = null;
      this.failedItems = [];
      this.typeChecks = [];
      this.pdfCopies = [];
      // SHA-256 of the files saved for each document in this run (for archives that repeat them)
      this.docHashes = new Map();
      this.archiveApprovals = [];
      this.lastRunItems = null;
      this.folderPresence = null;
      this.runBytes = 0;
      this.runDownloadVia = '';
      this.warningBanner = '';
      this.lastError = '';
      this._alreadyCache = null;
    }

    /** Waits before a document UYAP's document store did not give is asked again (test portal: shorter). */
    _storageWaits() {
      const test = Number.parseInt(ns.portal.dom.testValue(STORAGE_RETRY.TEST_WAIT_ATTR), 10);
      return test > 0 ? STORAGE_RETRY.WAITS_MS.map(() => test) : [...STORAGE_RETRY.WAITS_MS];
    }

    /**
     * The wait before a document is asked for again. Up to a few minutes in all: a short work that waits is not
     * held back by it, the run gives way (the document is asked for when it goes on).
     */
    async _waitForStore(ms, signal) {
      for (const until = Date.now() + ms; Date.now() < until;) {
        await sleep(Math.min(STORAGE_LOOK_MS, Math.max(1, until - Date.now())), signal);
        // (Paused and asked for its page: _waitIfPausedOrAborted gives it.)
        if (this.runStatus === RUN_STATUS.PAUSED && this.yieldAsked) return;
        if (Date.now() < until && this.downloading && (await this._isYieldDue())) throw refreshSignal();
      }
    }

    async _waitIfPausedOrAborted(signal) {
      if (signal && signal.aborted) {
        throw new DOMException('İşlem durduruldu.', 'AbortError');
      }
      while (this.runStatus === RUN_STATUS.PAUSED) {
        if (this.yieldAsked && this._pageCanBeGiven() === 'record') throw refreshSignal();
        await new Promise((resolve) => {
          this.pauseResolvers.push(resolve);
        });
        if (signal && signal.aborted) {
          throw new DOMException('İşlem durduruldu.', 'AbortError');
        }
      }
    }

    pauseBatch(reasonBanner = '', reasonCode = 'USER') {
      if (this.watchRun) return this._stopWatchCheck();
      if (this.runStatus !== RUN_STATUS.RUNNING) return this.getPublicState();
      this.runStatus = RUN_STATUS.PAUSED;
      this.pauseReason = reasonCode || 'USER';
      if (reasonBanner) {
        this.warningBanner = reasonBanner;
      }
      if (this.queueRun || this.queueWaiting) {
        this._queueAction({ type: 'pause', reason: this.pauseReason, text: this._withoutCaseName(reasonBanner) }).catch(() => {});
      }
      this.currentActionText = 'İndirme duraklatıldı. “Devam et” ile kaldığı yerden sürer.';
      this._log('warn', reasonBanner ? `İndirme duraklatıldı: ${reasonBanner}` : 'İndirme duraklatıldı.');
      this._saveCaseLog();
      this._emitStateUpdate();
      return this.getPublicState();
    }

    resumeBatch({ skipFailing = false } = {}) {
      if (this.runStatus !== RUN_STATUS.PAUSED) return this.getPublicState();
      this.yieldAsked = false;
      const wasSessionPause = this.pauseReason === 'SESSION_EXPIRED' || this.pauseReason === 'SESSION_MAYBE';
      this.sessionOverHere = false;
      if (this.queueRun || this.queueWaiting) this._queueAction({ type: 'resume' }).catch(() => {});
      // In a queue, a case whose window was closed meanwhile is opened again from the list.
      if (this.queueRun && this.queueRun.opened && !caseWindow.isCaseOpen()) {
        this._leaveQueueCase('restart');
        return this.getPublicState();
      }
      if (this.pauseReason === 'ERROR_STREAK' || this.pauseReason === 'SESSION_MAYBE') this.streakDecision = skipFailing ? 'skip' : 'retry';
      this.runStatus = RUN_STATUS.RUNNING;
      this.pauseReason = '';
      this.warningBanner = '';
      this.downloadsSincePress = 0;
      this.currentActionText = 'İndirme kaldığı yerden devam ediyor...';
      if (wasSessionPause) {
        this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '' }).catch(() => {});
      }
      this._log('info', 'İndirme devam ettirildi.');
      this._logRunSettings();
      const resolvers = this.pauseResolvers.splice(0, this.pauseResolvers.length);
      for (const r of resolvers) r();
      this._emitStateUpdate();
      return this.getPublicState();
    }

    /**
     * Reads the error page UYAP sent instead of a document and tells a session end from a problem
     * with this document (portal/error-page.js). The page is read within the page's own
     * session: from the data the page created, or from its address (same site or blob only).
     */
    async _classifyErrorPage(err) {
      if (err && err.sessionByAddress) return { kind: ERROR_PAGE_KIND.SESSION, message: '' };
      let html = null;
      try {
        const cap = await bridge.call('GET_CAPTURED', { includeDataUrl: true }, 3000).catch(() => null);
        const c = cap && cap.captured;
        if (c && c.dataUrl && /html/i.test(String(c.mime || '')) && (!err.errorPageUrl || !c.url || c.url === err.errorPageUrl)) {
          html = dataUrlText(c.dataUrl);
        }
        const url = String((err && err.errorPageUrl) || '');
        if (html === null && url) {
          const parsed = new URL(url, location.href);
          if (parsed.protocol === 'blob:' || parsed.origin === location.origin) {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 6000);
            try {
              const resp = await fetch(parsed.href, { credentials: 'include', signal: ctrl.signal });
              // An error page is small. What is larger (asked again, UYAP may give the document itself)
              // is not read at all.
              if ((Number(resp.headers.get('content-length')) || 0) > 64 * 1024) {
                ctrl.abort();
              } else {
                const buf = await resp.arrayBuffer();
                if (buf.byteLength <= 64 * 1024) html = new TextDecoder('utf-8').decode(buf);
              }
            } finally {
              clearTimeout(timer);
            }
          }
        }
      } catch {
        html = null;
      }
      return classifyErrorPage(html);
    }

    /**
     * Called when UYAP answers a Kaydet click with Hata.html / login page (session timeout).
     * The batch is paused (never skipped forward) and a non-PII checkpoint is stored so that
     * the run can be continued even if the page is reloaded by the re-login.
     */
    async _pauseForSessionExpiry(item, err) {
      if (this.runStatus === RUN_STATUS.RUNNING) {
        this.pauseBatch(
          'UYAP oturumunuz sona erdi; portal gerçek evrak yerine hata sayfası (Hata.html) gönderdi ve bu dosya kaydedilmedi. ' +
            'İndirme duraklatıldı. UYAP\'a yeniden giriş yapın. Sayfa yenilenmediyse “Giriş yaptım, devam et” düğmesine basın. ' +
            'Sayfa yenilendiyse dava dosyasını yeniden açıp “Kalanları indir” düğmesine basın; tamamlanan evraklar atlanır.',
          'SESSION_EXPIRED'
        );
        this.sessionOverHere = true;
        this.currentActionText = 'UYAP oturumu sona erdi. Yeniden giriş bekleniyor.';
        this._logPageState('oturum sona erdi');
        this._log('error', `Oturum sona erdi (${item && item.label ? logNames.mark(item.label) : 'evrak'}): ${err && err.message ? err.message : ''}${err && err.detail ? ` [${logNames.mark(err.detail)}]` : ''}`);
        await this._keepSessionCheckpoint('SESSION_EXPIRED');
      }
    }

    /**
     * UYAP refused access (403): the session is probably over, but that is not certain. Paused at
     * the first such answer; “Devam et” asks for this document again, “Sonraki evrakları dene” goes
     * on without it.
     */
    async _pauseForDeniedAccess(verdict) {
      if (this.runStatus !== RUN_STATUS.RUNNING) return;
      this.streakDecision = '';
      this.pauseBatch(
        `UYAP bu evraka erişimi reddetti${verdict.message ? ` (ileti: “${verdict.message}”)` : ''}. UYAP oturumu sona ermiş olabilir. ` +
          'UYAP’a yeniden giriş yapın. Sayfa yenilenmediyse “Devam et” bu evrakı yeniden dener. ' +
          'Sayfa yenilendiyse dava dosyasını yeniden açıp “Kalanları indir” düğmesine basın; tamamlanan evraklar atlanır. ' +
          'Oturum açık olduğu hâlde bu hata yineleniyorsa “Sonraki evrakları dene” bu evrakı başarısız sayar ve indirmeyi, hata gelse de durmadan sürdürür.',
        'SESSION_MAYBE'
      );
      this._logPageState('erişim reddedildi');
      await this._keepSessionCheckpoint('SESSION_MAYBE');
    }

    /** The run can be continued even if the page is reloaded by the new login. */
    async _keepSessionCheckpoint(reason) {
      const checkpoint = {
        completedCount: this.progress.completed + this.progress.skipped,
        totalCount: this.progress.total,
        reason
      };
      this.sessionCheckpoint = { ...checkpoint, pausedAt: Date.now() };
      if (this.caseHash) {
        await this._sendBgMessage(MSG.SAVE_SESSION_CHECKPOINT, {
          caseHash: this.caseHash,
          checkpoint
        }).catch(() => {});
      }
      this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '!', color: '#dc2626' }).catch(() => {});
      if (reason === 'SESSION_EXPIRED') {
        this._sendBgMessage(MSG.SESSION_ENDED_NOTICE, { what: this.queueRun || this.queueWaiting ? 'Dava kuyruğu' : 'İndirme' }).catch(() => {});
      }
      this._emitStateUpdate();
    }

    stopBatch() {
      if (this.watchRun) return this._stopWatchCheck();
      if (!this._isRunActive() && this.runStatus !== RUN_STATUS.SCANNING) {
        return this.getPublicState();
      }
      // “Durdur” stops the whole queue; its remaining cases stay in the list.
      if (this.queueRun || this.queueWaiting) {
        if (this.queueRun) this.queueRun.action = 'stop';
        this._queueAction({ type: 'stop' }).catch(() => {});
      }
      return this._abortRun();
    }

    /** Ends the run under way; what was saved stays. */
    _abortRun() {
      this.runStatus = RUN_STATUS.STOPPING;
      if (this.abortController) {
        this.abortController.abort();
      }
      const resolvers = this.pauseResolvers.splice(0, this.pauseResolvers.length);
      for (const r of resolvers) r();

      // Reject any active download waiters
      for (const [, waiter] of this.downloadWaiters) {
        waiter.rejectAll(new DOMException('İşlem durduruldu.', 'AbortError'));
      }
      this.downloadWaiters.clear();

      this.runStatus = RUN_STATUS.STOPPED;
      this.pauseReason = '';
      this.refreshRequested = false;
      // (A reading stopped here is no run: the record kept for this tab is that of the download which gave way to it)
      if (this.runOpen) this._sendBgMessage(MSG.CLEAR_REFRESH_RECORD).catch(() => {});
      this.currentActionText = 'İndirme kullanıcı tarafından durduruldu.';
      this._log('warn', 'İndirme durduruldu.');
      this._closeBackgroundPortIfIdle();
      this._emitStateUpdate();
      return this.getPublicState();
    }

    _handleDownloadEvent(evt) {
      if (evt && evt.stage === 'late_discarded') {
        // A portal download that belonged to no document in progress (e.g. a late answer to an
        // attempt that had already failed or been stopped): removed instead of left in Chrome's
        // download folder under UYAP's own name.
        this._log('warn', `Hiçbir evrakla eşleşmeyen geç bir indirme (${evt.name ? logNames.mark(evt.name) : 'adı bilinmiyor'}) silindi; dava klasörü dışına kaydedilmedi.`);
        // It may come after the run's log was written into the case folder
        if (this.writeTarget && !this._isRunActive()) this._saveCaseLog();
        this._emitStateUpdate();
        return;
      }
      if (!evt || !evt.triggerToken) return;
      const waiter = this.downloadWaiters.get(evt.triggerToken);
      if (!waiter) return;

      if (evt.stage === 'created') {
        waiter.downloadId = evt.downloadId;
        waiter.lastProgressAt = Date.now();
        waiter.resolveCreated(evt);
      } else if (evt.stage === 'progress') {
        waiter.lastProgressAt = Date.now();
        if (evt.waitingSaveDialog) {
          this.warningBanner =
            'Chrome dosya kaydetme penceresinin onaylanmasını bekliyor olabilir. Kesintisiz indirme için Chrome Ayarlar > İndirilenler > "Her dosya için nereye kaydedileceğini sor" ayarını kapatın.';
          this._emitStateUpdate();
        }
      } else if (evt.stage === 'direct_ready') {
        waiter.lastProgressAt = Date.now();
        waiter.resolveDirect(evt);
      } else if (evt.stage === 'named') {
        waiter.lastProgressAt = Date.now();
        if (!waiter.namedEvt) waiter.namedEvt = evt;
        waiter.resolveNamed(evt);
      } else if (evt.stage === 'complete') {
        waiter.resolveCompleted(evt);
      } else if (evt.stage === 'wrong_document' && evt.attachment) {
        waiter.rejectCompleted(wrongAttachmentError(String(evt.globalNo || '')));
      } else if (evt.stage === 'wrong_document') {
        waiter.rejectCompleted(wrongDocumentError(String(evt.sameAs || '').split('/').pop(), {
          existingDownloadId: Number(evt.existingDownloadId) > 0 ? Number(evt.existingDownloadId) : null,
          globalNo: String(evt.globalNo || '')
        }));
      } else if (evt.stage === 'interrupted') {
        const err = new Error(`Chrome indirme hatası: ${evt.error || 'Bilinmeyen hata'}`);
        err.code = evt.error === 'USER_CANCELED' ? 'USER_CANCELED' : 'DOWNLOAD_INTERRUPTED';
        waiter.rejectCompleted(err);
      } else if (evt.stage === 'session_expired') {
        // UYAP returned an error page (Hata.html) or a login page instead of the document. Whether
        // the session is over or only this document cannot be given is decided from the page's
        // text (_classifyErrorPage).
        const err = new Error(evt.error || 'UYAP gerçek evrak yerine hata sayfası (Hata.html) gönderdi.');
        err.code = 'ERROR_PAGE';
        err.detail = evt.detail || '';
        err.errorPageUrl = evt.url || '';
        err.sessionByAddress = Boolean(evt.sessionByAddress);
        waiter.downloadId = evt.downloadId || waiter.downloadId;
        // Created may not have been signalled yet (error caught at onCreated): settle both sides.
        waiter.resolveCreated({ ...evt, sessionExpired: true });
        waiter.rejectCompleted(err);
      }
    }

    _createDownloadWaiter(triggerToken) {
      let resolveCreated;
      let rejectCreated;
      let resolveCompleted;
      let rejectCompleted;

      const createdPromise = new Promise((res, rej) => {
        resolveCreated = res;
        rejectCreated = rej;
      });
      const completedPromise = new Promise((res, rej) => {
        resolveCompleted = res;
        rejectCompleted = rej;
      });
      let resolveDirect;
      const directPromise = new Promise((res) => {
        resolveDirect = res;
      });
      // Chrome mode: the service worker has given the download its name (no hand-over follows).
      let resolveNamed;
      const namedPromise = new Promise((res) => {
        resolveNamed = res;
      });
      // Stopping rejects both promises; either may not be awaited yet at that moment (for example
      // while the "Kaydet" menu is still being opened). Rejections are always observed here so they
      // never surface as uncaught errors.
      createdPromise.catch(() => {});
      completedPromise.catch(() => {});

      const waiter = {
        triggerToken,
        downloadId: null,
        lastProgressAt: Date.now(),
        createdSettled: false,
        completedSettled: false,
        createdPromise,
        completedPromise,
        directPromise,
        namedPromise,
        resolveDirect: (v) => resolveDirect(v),
        resolveNamed: (v) => resolveNamed(v),
        resolveCreated: (v) => {
          if (!waiter.createdSettled) {
            waiter.createdSettled = true;
            resolveCreated(v);
          }
        },
        rejectCreated: (e) => {
          if (!waiter.createdSettled) {
            waiter.createdSettled = true;
            rejectCreated(e);
          }
        },
        resolveCompleted: (v) => {
          if (!waiter.completedSettled) {
            waiter.completedSettled = true;
            resolveCompleted(v);
          }
        },
        rejectCompleted: (e) => {
          if (!waiter.completedSettled) {
            waiter.completedSettled = true;
            rejectCompleted(e);
          }
        },
        rejectAll: (e) => {
          waiter.rejectCreated(e);
          waiter.rejectCompleted(e);
        }
      };

      this.downloadWaiters.set(triggerToken, waiter);
      return waiter;
    }

    async _awaitCreatedWithTimeout(waiter, timeoutMs, signal) {
      const hardCapMs = Math.max(timeoutMs, Number(this.settings.itemStartTimeoutMs) || 25000);
      const startedAt = Date.now();
      let idleElapsedMs = 0;
      let lastTickAt = startedAt;

      while (true) {
        if (signal && signal.aborted) {
          throw new DOMException('İşlem durduruldu.', 'AbortError');
        }
        if (waiter.createdSettled) {
          return waiter.createdPromise;
        }

        const remainingMs = Math.max(150, timeoutMs - idleElapsedMs);
        const waitSliceMs = isPortalBusy() ? 500 : Math.min(1000, remainingMs);

        const race = await Promise.race([
          waiter.createdPromise.then((val) => ({ settled: true, val })),
          sleep(waitSliceMs, signal).then(() => ({ settled: false }))
        ]);

        if (race.settled) {
          return race.val;
        }

        const now = Date.now();
        const wallDelta = Math.max(0, now - lastTickAt);
        lastTickAt = now;

        if (now - startedAt >= hardCapMs) {
          return null;
        }

        if (!isPortalBusy()) {
          idleElapsedMs += wallDelta;
          if (idleElapsedMs >= timeoutMs) {
            return null;
          }
        }
      }
    }

    async _awaitCompletionProgressAware(waiter, stallTimeoutMs, signal) {
      while (true) {
        if (signal && signal.aborted) {
          throw new DOMException('İşlem durduruldu.', 'AbortError');
        }

        const raceResult = await Promise.race([
          waiter.completedPromise.then((res) => ({ done: true, res })),
          sleep(2000, signal).then(() => ({ done: false }))
        ]);

        if (raceResult.done) {
          return raceResult.res;
        }

        const idleMs = Date.now() - waiter.lastProgressAt;
        if (idleMs > stallTimeoutMs) {
          const err = new Error('İndirme aktarımı zaman aşımına uğradı (veri akışı durdu).');
          err.code = 'TRANSFER_STALLED';
          throw err;
        }
      }
    }

    /**
     * Executes a single item download using:
     * 1. Primary UI -> Kaydet -> chrome.downloads event flow
     * 2. Early detection & explicit Fallback flow (chrome.downloads.download or Anchor Save) if onCreated does not fire.
     */
    async _downloadSingleItemOnce(item, plannedStem, signal) {
      const triggerToken =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `tok_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      const waiter = this._createDownloadWaiter(triggerToken);
      let releaseMutex = await this.uiMutex.acquire();
      let mutexReleased = false;
      const safeReleaseMutex = () => {
        if (!mutexReleased) {
          mutexReleased = true;
          releaseMutex();
        }
      };

      let saveOutcome = null;
      let clickAttempted = false;

      try {
        await this._waitIfPausedOrAborted(signal);

        const displayLabel = item.isAttachment && item.parentLabel
          ? `${item.parentLabel} › ${item.label}`
          : item.label;
        this.currentActionText = `İndiriliyor: ${displayLabel}`;
        this._emitStateUpdate();

        await this._sendBgMessage(MSG.REGISTER_PENDING_DOWNLOAD, {
          triggerToken,
          plannedStem,
          label: displayLabel,
          directWrite: Boolean(this.writeTarget),
          // An attachment: its name ("ek 1") and its main document's global no; with the click menu
          // the service worker refuses a document another same-name attachment already brought.
          attachmentLabel: item.isAttachment && item.parentGlobalNo ? String(item.label || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR') : '',
          attachmentParent: item.isAttachment ? String(item.parentGlobalNo || '') : '',
          // A short digest of the row's evrak_id (kept in memory only): two rows that carry the same
          // evrak_id are the same document listed under two main documents.
          attachmentRef: item.isAttachment && item.inMemoryEvrakId ? shortDigest(item.inMemoryEvrakId) : '',
          ownRow: Boolean(item.sharedAttachmentOk)
        });

        await bridge.call('ARM_CAPTURE', { durationMs: 14000 });

        // From here on UYAP may answer this click even if the attempt fails or is stopped.
        clickAttempted = true;
        const phase = { start: Date.now() };
        saveOutcome = await selectItemAndClickSave(item, {
          signal,
          hasDownloadStarted: () => waiter.createdSettled,
          timeoutMs: this.settings.itemStartTimeoutMs
        });
        if (!this.runDownloadVia && saveOutcome) {
          this.runDownloadVia = saveOutcome.via === 'dblclick' ? 'dblclick' : 'menu';
          this._log('info', this.runDownloadVia === 'dblclick'
            ? 'Evraklar portalın çift tıklama indirmesiyle indiriliyor.'
            : 'Portal evraklara çift tıklama indirmesi bağlamadığı için evraklar “Kaydet” menüsüyle indiriliyor.');
        }

        phase.clicked = Date.now();
        const createdEvt = await this._awaitCreatedWithTimeout(
          waiter,
          this.settings.earlyEventDetectMs,
          signal
        );
        phase.created = Date.now();

        if (createdEvt && this.writeTarget) {
          // PRIMARY FLOW, DIRECT WRITE: Chrome's download was cancelled before reaching the disk;
          // the document is taken from the page and written into the chosen folder.
          const directEvt = await this._awaitDirectReady(waiter, signal);
          await saveOutcome.cleanup(signal);
          if (directEvt.completedByChrome) {
            await bridge.call('CLEAR_CAPTURE');
            this._log('warn', `"${logNames.mark(displayLabel)}" Chrome indirme klasörüne kaydedildi (seçilen klasöre yazılamadı).`);
            await sleep(this._computeJitteredDelay(), signal);
            safeReleaseMutex();
            return { ok: true, downloadId: directEvt.downloadId, mode: DOWNLOAD_MODE.PRIMARY_EVENTS };
          }
          if (needsContentTypeCheck(directEvt.rawFilename || '', directEvt.mime || '')) item.sentWithoutExtension = true;
          phase.ready = Date.now();
          const bytes = await this._acquireDocumentBytes(directEvt.url, directEvt.mime, directEvt.rawFilename);
          phase.read = Date.now();
          await bridge.call('CLEAR_CAPTURE');
          const written = await this._writeToChosenFolder(plannedStem, directEvt.rawFilename, bytes, {
            ownRow: saveOutcome.via === 'dblclick',
            item
          });
          phase.written = Date.now();
          if (phase.written - phase.start > SLOW_ITEM_MS) {
            const sec = (a, b) => ((phase[b] - phase[a]) / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1 });
            this._log(
              'warn',
              `${displayLabel}: kaydedilmesi ${sec('start', 'written')} sn sürdü (evrakın seçilip indirmenin başlatılması ${sec('start', 'clicked')} sn, ` +
                `portalın yanıtı ${sec('clicked', 'ready')} sn, verinin alınması ${sec('ready', 'read')} sn, klasöre yazma ${sec('read', 'written')} sn).`
            );
          }
          this.downloadMode = DOWNLOAD_MODE.DIRECT_WRITE;
          await this._delayAfterSaved(signal);
          safeReleaseMutex();
          return {
            ok: true,
            downloadId: null,
            mode: DOWNLOAD_MODE.DIRECT_WRITE,
            typeCheck: written.existing ? null : written.typeCheck,
            size: written.existing ? 0 : written.size,
            existing: Boolean(written.existing),
            existingName: written.existingName || '',
            globalNo: written.globalNo || ''
          };
        }

        if (createdEvt) {
          // Chrome's download folder: a document UYAP sends without an extension is handed over
          // before Chrome writes it (see the service worker). Its type is read from its content and
          // it is saved into Chrome's download folder under the planned name with that extension.
          const handover = await this._awaitNamingOrHandover(waiter, signal);
          if (handover) {
            item.sentWithoutExtension = true;
            await saveOutcome.cleanup(signal);
            const bytes = await this._acquireDocumentBytes(handover.url, handover.mime, handover.rawFilename);
            await bridge.call('CLEAR_CAPTURE');
            const saved = await this._saveTypedToDownloads(plannedStem, handover.rawFilename, bytes);
            await this._delayAfterSaved(signal);
            safeReleaseMutex();
            return { ok: true, downloadId: saved.downloadId || null, mode: DOWNLOAD_MODE.PRIMARY_EVENTS, typeCheck: saved.typeCheck, size: saved.size };
          }

          // PRIMARY FLOW SUCCEEDED
          await bridge.call('CLEAR_CAPTURE');
          await saveOutcome.cleanup(signal);

          // If concurrency > 1, allow next UI trigger after polite delay while current transfer finishes
          if (this.settings.maxConcurrency > 1) {
            await sleep(this._computeJitteredDelay(), signal);
            safeReleaseMutex();
          }

          let completedEvt;
          try {
            completedEvt = await this._awaitCompletionProgressAware(
              waiter,
              this.settings.transferStallTimeoutMs,
              signal
            );
          } catch (err) {
            // Double-click download, or surely this entry's own: its document was already saved from this tab.
            if (!(err && err.code === 'WRONG_DOCUMENT' && !err.attachment && (saveOutcome.via === 'dblclick' || this._isSurelyOwn(item, err.globalNo)))) throw err;
            return {
              ok: true,
              downloadId: err.existingDownloadId,
              mode: DOWNLOAD_MODE.PRIMARY_EVENTS,
              existing: true,
              existingName: err.existingName || '',
              globalNo: err.globalNo || ''
            };
          }

          if (this.settings.maxConcurrency <= 1) {
            await sleep(this._computeJitteredDelay(), signal);
            safeReleaseMutex();
          }

          return {
            ok: true,
            downloadId: completedEvt.downloadId,
            mode: DOWNLOAD_MODE.PRIMARY_EVENTS,
            size: completedEvt.fileSize,
            globalNo: (waiter.namedEvt && waiter.namedEvt.globalNo) || ''
          };
        }

        // Early detection: chrome.downloads.onCreated did not fire within earlyEventDetectMs
        this._log('warn', `"${logNames.mark(item.label)}" için Chrome indirme olayı alınamadı; alternatif akış devreye alınıyor.`);

        const bridgeCaptureResp = await bridge.call('GET_CAPTURED', { includeDataUrl: true }, 6000);
        const captured = bridgeCaptureResp && bridgeCaptureResp.captured ? bridgeCaptureResp.captured : null;
        await saveOutcome.cleanup(signal);

        // The page can answer in the bridge's place: only an address of the portal, or the bytes themselves, is taken
        const candidateUrl = [captured && captured.dataUrl, captured && captured.url, saveOutcome && saveOutcome.fallbackDomUrl]
          .find((u) => isPortalDocumentUrl(u)) || '';
        const candidateMime = (captured && captured.mime) || 'application/pdf';
        const targetRelFilename = finalizeRelativeFilename(plannedStem, '', candidateMime);

        // DIRECT WRITE: the captured document is written into the chosen folder
        if (this.writeTarget && candidateUrl) {
          await this._sendBgMessage(MSG.CANCEL_PENDING_DOWNLOAD, { triggerToken, preserveAsLateOrphanGuard: true });
          const bytes = captured && isDataUrl(captured.dataUrl)
            ? { dataUrl: captured.dataUrl, mime: candidateMime, size: captured.size || 0 }
            : await this._acquireDocumentBytes(candidateUrl, candidateMime);
          await bridge.call('CLEAR_CAPTURE');
          this._checkNotErrorPage(bytes);
          const written = await this._writeToChosenFolder(plannedStem, '', bytes, {
            ownRow: saveOutcome.via === 'dblclick',
            item
          });
          this.downloadMode = DOWNLOAD_MODE.DIRECT_WRITE;
          await this._delayAfterSaved(signal);
          safeReleaseMutex();
          return {
            ok: true,
            downloadId: null,
            mode: DOWNLOAD_MODE.DIRECT_WRITE,
            typeCheck: written.existing ? null : written.typeCheck,
            size: written.existing ? 0 : written.size,
            existing: Boolean(written.existing),
            existingName: written.existingName || '',
            globalNo: written.globalNo || ''
          };
        }

        // FALLBACK TIER 1: Direct chrome.downloads.download API from background SW
        if (candidateUrl) {
          const fbApiResp = await this._sendBgMessage(MSG.TRIGGER_FALLBACK_DOWNLOAD, {
            triggerToken,
            url: candidateUrl,
            filename: targetRelFilename
          });

          if (fbApiResp && fbApiResp.ok && fbApiResp.downloadId) {
            this.downloadMode = DOWNLOAD_MODE.FALLBACK_API_DOWNLOAD;
            await bridge.call('CLEAR_CAPTURE');

            if (this.settings.maxConcurrency > 1) {
              await sleep(this._computeJitteredDelay(), signal);
              safeReleaseMutex();
            }

            const completedEvt = await this._awaitCompletionProgressAware(
              waiter,
              this.settings.transferStallTimeoutMs,
              signal
            );

            if (this.settings.maxConcurrency <= 1) {
              await sleep(this._computeJitteredDelay(), signal);
              safeReleaseMutex();
            }

            return {
              ok: true,
              downloadId: completedEvt.downloadId,
              mode: DOWNLOAD_MODE.FALLBACK_API_DOWNLOAD,
              size: completedEvt.fileSize
            };
          }
        }

        // FALLBACK TIER 2: Explicit MAIN-world Anchor Save when chrome.downloads API cannot ingest blob/events
        if ((captured && (captured.url || captured.dataUrl)) || (saveOutcome && saveOutcome.fallbackDomUrl)) {
          const anchorResp = await bridge.call('ANCHOR_SAVE_FALLBACK', {
            url: (captured && captured.url) || saveOutcome.fallbackDomUrl || '',
            filename: targetRelFilename
          });
          await bridge.call('CLEAR_CAPTURE');

          if (anchorResp && anchorResp.ok) {
            this.downloadMode = DOWNLOAD_MODE.FALLBACK_ANCHOR_SAVE;
            if (!this.warningBanner) {
              this.warningBanner =
                'Alternatif doğrudan kaydetme akışı aktif: Chrome indirme olayları alınamadığı için dosyalar doğrudan tarayıcı üzerinden kaydediliyor.';
            }
            // Wait briefly in case onCreated fires for the synthetic anchor
            const lateCreated = await this._awaitCreatedWithTimeout(waiter, 1200, signal);
            if (lateCreated) {
              const completedEvt = await this._awaitCompletionProgressAware(
                waiter,
                this.settings.transferStallTimeoutMs,
                signal
              );
              await sleep(this._computeJitteredDelay(), signal);
              safeReleaseMutex();
              return {
                ok: true,
                downloadId: completedEvt.downloadId,
                mode: DOWNLOAD_MODE.PRIMARY_EVENTS
              };
            }

            await this._sendBgMessage(MSG.CANCEL_PENDING_DOWNLOAD, { triggerToken });
            await sleep(this._computeJitteredDelay(), signal);
            safeReleaseMutex();
            return {
              ok: true,
              downloadId: null,
              mode: DOWNLOAD_MODE.FALLBACK_ANCHOR_SAVE
            };
          }
        }

        await bridge.call('CLEAR_CAPTURE');
        // Keep a short-lived guard: if UYAP answers this click late, the late file is discarded
        // instead of landing outside the case folder (Desktop / Downloads root) with a raw server name.
        await this._sendBgMessage(MSG.CANCEL_PENDING_DOWNLOAD, { triggerToken, preserveAsLateOrphanGuard: true });

        const noEventErr = new Error(
          'Kaydet seçeneğine basıldı ancak Chrome indirme olayı veya indirilebilir dosya verisi alınamadı.'
        );
        noEventErr.code = 'NO_DOWNLOAD_EVENT';
        throw noEventErr;
      } catch (err) {
        await bridge.call('CLEAR_CAPTURE').catch(() => {});
        if (err && err.attachment && saveOutcome) err.via = saveOutcome.via || '';
        // A late answer to this click (after an error or a stop) is discarded by the background
        // instead of being saved under UYAP's own name outside the case folder.
        await this._sendBgMessage(MSG.CANCEL_PENDING_DOWNLOAD, { triggerToken, preserveAsLateOrphanGuard: clickAttempted }).catch(() => {});
        if (saveOutcome) await saveOutcome.cleanup().catch(() => {});
        throw err;
      } finally {
        this.downloadWaiters.delete(triggerToken);
        safeReleaseMutex();
      }
    }

    /** Waits for the background to hand over a direct-write download (or report its outcome). */
    async _awaitDirectReady(waiter, signal) {
      const stallMs = Math.max(15000, Number(this.settings.transferStallTimeoutMs) || 45000);
      const startedAt = Date.now();
      while (true) {
        if (signal && signal.aborted) throw new DOMException('İşlem durduruldu.', 'AbortError');
        const race = await Promise.race([
          waiter.directPromise.then((evt) => ({ evt })),
          waiter.completedPromise.then((evt) => ({ evt: { ...evt, completedByChrome: true } })),
          sleep(1000, signal).then(() => null)
        ]);
        if (race) return race.evt;
        if (Date.now() - startedAt > stallMs) {
          const err = new Error('Evrak verisi zamanında alınamadı.');
          err.code = 'TRANSFER_STALLED';
          throw err;
        }
      }
    }

    /**
     * Chrome mode: waits until the service worker has either named the download (null is returned
     * and Chrome saves it) or handed it over because UYAP sent it without an extension (the
     * hand-over event is returned). A finished or failed download also ends the wait; its outcome is
     * then taken by the usual completion wait.
     */
    async _awaitNamingOrHandover(waiter, signal) {
      const stallMs = Math.max(15000, Number(this.settings.transferStallTimeoutMs) || 45000);
      const startedAt = Date.now();
      while (true) {
        if (signal && signal.aborted) throw new DOMException('İşlem durduruldu.', 'AbortError');
        const race = await Promise.race([
          waiter.directPromise.then((evt) => ({ evt })),
          waiter.namedPromise.then(() => ({ evt: null })),
          waiter.completedPromise.then(() => ({ evt: null }), () => ({ evt: null })),
          sleep(1000, signal).then(() => null)
        ]);
        if (race) return race.evt;
        if (Date.now() - startedAt > stallMs) return null;
      }
    }

    /**
     * Final relative path of a document (with the root folder). When UYAP sent no extension the
     * content decides it: only a type the content states unmistakably gives an extension, otherwise
     * the file keeps none. The bytes are never changed. typeCheck reports the outcome (null when UYAP
     * sent an extension).
     */
    async _resolveTypedRelPath(plannedStem, rawFilename, bytes) {
      const mime = (bytes && bytes.mime) || '';
      if (!needsContentTypeCheck(rawFilename || '', mime)) {
        return { rel: finalizeRelativeFilename(plannedStem, rawFilename || '', mime), typeCheck: null };
      }
      let found = { found: false, ext: '', label: '' };
      try {
        const data = new Uint8Array(await (await fetch(bytes.dataUrl)).arrayBuffer());
        found = resolveContentExtension(data);
      } catch {
        // unreadable content: kept without an extension
      }
      return {
        rel: finalizeRelativeFilename(plannedStem, rawFilename || '', mime, found.found ? found.ext : ''),
        typeCheck: { found: Boolean(found.found), ext: found.found ? found.ext : '', label: found.found ? found.label : '' }
      };
    }

    /** Sends a request to the writer document, creating it first when needed. */
    async _askWriter(payload, { strict = false } = {}) {
      // The writer runs in the extension's own process: when that process goes down (it has, on a
      // file the table reader could not handle) an answer may never come, or not come twice. A
      // document being saved (strict) then pauses the run instead of leaving it waiting.
      const TIMEOUT = Symbol('timeout');
      const ask = () => Promise.race([
        chrome.runtime.sendMessage(payload).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(TIMEOUT), WRITER_WAIT_MS))
      ]);
      let resp = await ask();
      if (!resp) {
        await this._sendBgMessage(MSG.ENSURE_WRITER).catch(() => null);
        resp = await ask();
      }
      if (strict && (resp === TIMEOUT || !resp)) {
        const err = new Error(resp === TIMEOUT
          ? `Kâtip’in dosyaları klasöre yazan bölümü ${Math.round(WRITER_WAIT_MS / 60000)} dakikadır yanıt vermiyor.`
          : 'Kâtip’in dosyaları klasöre yazan bölümü üst üste iki kez yanıt vermeden kapandı; eklenti çökmüş olabilir.');
        err.code = 'WRITER_UNRESPONSIVE';
        throw err;
      }
      return resp === TIMEOUT ? null : resp;
    }

    /**
     * Chrome mode, document sent without an extension: saved into Chrome's download folder under
     * the planned name, with the extension its content states (or none). Saved through the writer
     * document, which gives Chrome the bytes unchanged.
     */
    async _saveTypedToDownloads(plannedStem, rawFilename, bytes) {
      const { rel, typeCheck } = await this._resolveTypedRelPath(plannedStem, rawFilename, bytes);
      const resp = await this._askWriter({
        target: 'katip-writer',
        action: 'saveDownload',
        relPath: rel,
        dataUrl: bytes.dataUrl,
        mime: typeCheck && typeCheck.ext ? mimeForExtension(typeCheck.ext) : 'application/octet-stream'
      });
      if (!resp || !resp.ok) {
        const err = new Error((resp && resp.error) || 'Evrak Chrome indirme klasörüne kaydedilemedi.');
        err.code = (resp && resp.code) || 'WRITE_FAILED';
        throw err;
      }
      return { downloadId: resp.downloadId || null, typeCheck, size: resp.size };
    }

    /**
     * Obtains the document as a data URL: from the blob the page created (captured in the MAIN
     * world), otherwise by reading the download address within the page's own session.
     */
    async _acquireDocumentBytes(url, mimeHint, rawName = '') {
      const sentName = String(rawName || '').split(/[\\/]/).pop();
      const resp = await bridge.call('GET_CAPTURED', { includeDataUrl: true }, 8000).catch(() => null);
      const cap = resp && resp.captured;
      if (cap && isDataUrl(cap.dataUrl) && (!url || !url.startsWith('blob:') || !cap.url || cap.url === url)) {
        const captured = { dataUrl: cap.dataUrl, mime: cap.mime || mimeHint || '', size: cap.size || 0, via: 'sayfanın oluşturduğu veri', sentName };
        this._checkNotErrorPage(captured);
        return captured;
      }
      if (!url) {
        const err = new Error('Evrak verisi alınamadı.');
        err.code = 'NO_DOWNLOAD_EVENT';
        throw err;
      }
      // Only addresses of the portal itself (or blobs it created) are read, never another site.
      let parsed = null;
      try {
        parsed = new URL(url, location.href);
      } catch {
        parsed = null;
      }
      if (!parsed || !(parsed.protocol === 'blob:' || parsed.origin === location.origin)) {
        const err = new Error('Evrak adresi portala ait olmadığı için okunmadı.');
        err.code = 'DOWNLOAD_INTERRUPTED';
        throw err;
      }
      const r = await fetch(parsed.href, { credentials: 'include' });
      if (!r.ok) {
        const err = new Error(`Evrak verisi alınamadı (HTTP ${r.status}).`);
        err.code = 'DOWNLOAD_INTERRUPTED';
        throw err;
      }
      const blob = await r.blob();
      // The portal answered with a web page where Chrome had reported a document: the address
      // cannot be read again (e.g. a form submission). Nothing is written in that case.
      const hint = String(mimeHint || '').toLowerCase();
      if (String(blob.type).toLowerCase().includes('text/html') && hint && !hint.includes('html')) {
        const err = new Error('Evrak, seçilen klasöre yazılmak üzere portaldan yeniden alınamadı.');
        err.code = 'DOWNLOAD_INTERRUPTED';
        throw err;
      }
      if (blob.size > 45 * 1024 * 1024) {
        const err = new Error('Evrak 45 MB’tan büyük olduğu için seçilen klasöre yazılamadı.');
        err.code = 'WRITE_FAILED';
        throw err;
      }
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      const bytes = {
        dataUrl,
        mime: blob.type || mimeHint || '',
        size: blob.size,
        sentName,
        via: `adres yeniden okundu (${parsed.protocol === 'blob:' ? 'blob' : `${parsed.host}${parsed.pathname}`}; Chrome’un bildirdiği tür: ${mimeHint || 'yok'})`
      };
      this._checkNotErrorPage(bytes);
      return bytes;
    }

    /**
     * A small HTML answer is taken for UYAP's error / login page only when it did not come under a
     * document's name ("evrak_<no>"): real HTML documents can be a few hundred bytes (a KEP
     * İletisi notice of 571 bytes has been seen).
     */
    _checkNotErrorPage(bytes) {
      const mime = String((bytes && bytes.mime) || '').toLowerCase();
      if (/^evrak_\d+(\.[a-z0-9]{1,8})?$/i.test(String((bytes && bytes.sentName) || '').trim())) return;
      if (mime.includes('text/html') && bytes.size >= 0 && bytes.size <= LIMITS.MAX_ERROR_HTML_BYTES) {
        const verdict = classifyErrorPage(dataUrlText(bytes.dataUrl));
        const detail = [
          `denetim: evrak okunurken küçük HTML yanıt (en çok ${LIMITS.MAX_ERROR_HTML_BYTES} bayt)`,
          bytes.sentName ? `UYAP’ın gönderdiği ad: ${bytes.sentName}` : '',
          bytes.via ? `kaynak: ${bytes.via}` : '',
          `tür: ${mime}`,
          `boyut: ${bytes.size} bayt`
        ].filter(Boolean).join('; ');
        const err = new Error(verdict.kind === ERROR_PAGE_KIND.SESSION
          ? 'UYAP oturumu sona erdi; sunucu gerçek evrak yerine hata sayfası döndürdü (dosya yazılmadı).'
          : 'UYAP gerçek evrak yerine hata sayfası döndürdü (dosya yazılmadı).');
        err.code = 'ERROR_PAGE';
        err.verdict = verdict;
        err.detail = detail;
        throw err;
      }
    }

    /** Whether a document sent under this number, asked through the click menu, is surely the entry's own. */
    _isSurelyOwn(item, globalNo) {
      const items = this.lastRunItems || [];
      // (A document tried again is a copy of its row in the run's list)
      const row = item && items.find((x) => x === item || (x && x.docHash && x.docHash === item.docHash));
      return Boolean(row) && isSurelyRowsOwn(row, items, globalNo);
    }

    /**
     * Writes a document into the chosen folder. When the name holds the global evrak no UYAP sent the
     * document under (numbers are unique) and a file of that name is already there, nothing is
     * written: with the double-click download (ownRow) the file is this entry's own and the result
     * says so (existing); with the click menu it may be another row's document (the menu can stay on
     * another row with the same name and date): unless it is surely this row's (_isSurelyOwn) the entry
     * fails and is tried again.
     */
    async _writeToChosenFolder(plannedStem, rawFilename, bytes, { ownRow = false, item = null } = {}) {
      const { rel, typeCheck } = await this._resolveTypedRelPath(plannedStem, rawFilename, bytes);
      // The chosen folder takes the place of "<Chrome download folder>/<root folder name>".
      const relPath = rel.split('/').slice(1).join('/');
      const sentName = String(rawFilename || '').split(/[\\/]/).pop();
      // (With the click menu also when the tree told the number the name holds, and that very one came: its
      // file would be written once more, numbered)
      const told = !ownRow && item && !item.isAttachment ? String(item.globalNo || '') : '';
      const sameDocument = /^evrak_\d+/i.test(sentName) && (String(plannedStem || '').includes(GLOBAL_NO_PLACEHOLDER)
        || Boolean(told && told === String(globalNoFromServerName(sentName) || '') && String(plannedStem || '').includes(told)));
      const globalNo = sameDocument ? String(globalNoFromServerName(sentName) || '') : '';
      const convert = this._convertFor(item, rel);
      const resp = await this._askWriter({ target: 'katip-writer', action: 'write', key: this.writeTarget, relPath, dataUrl: bytes.dataUrl, sameDocument, convert }, { strict: true });
      // An original waits for its merged PDF: it is written into the folder if this tab is closed.
      if (resp && resp.held && !this._heldWatched) {
        this._heldWatched = true;
        this._sendBgMessage(MSG.FLUSH_HELD, { watch: true }).catch(() => { this._heldWatched = false; });
      }
      if (item) item.waitsForMerge = Boolean(resp && resp.held);
      if (resp && resp.held && this._heldNotedFor !== this.lastRunItems) {
        this._heldNotedFor = this.lastRunItems;
        this._log('info', this.settings.convertMode === 'case'
          ? '“Özgün dosyaları da kaydet” işaretli olmadığı için inen dosyalar klasöre hemen yazılmaz; dava dosyasının birleşik PDF’i oluşturulana kadar eklentide bekler. İndirme durdurulursa klasöre yazılır.'
          : '“Özgün dosyaları da kaydet” işaretli olmadığı için eki olan evrakların dosyaları klasöre hemen yazılmaz; indirme sonunda birleşik PDF’leri oluşturulana kadar eklentide bekler. İndirme durdurulursa klasöre yazılır.');
      }
      if (resp && resp.ok && !resp.existing && convert) this._recordConvert(item, resp, relPath);
      if (!resp || !resp.ok) {
        const err = new Error((resp && resp.error) || 'Dosya seçilen klasöre yazılamadı.');
        err.code = (resp && resp.code) || 'WRITE_FAILED';
        throw err;
      }
      const existingName = relPath.split('/').pop();
      if (resp.existing) {
        if (!ownRow && !this._isSurelyOwn(item, globalNo)) throw wrongDocumentError(existingName, { globalNo });
        return { ...resp, existing: true, existingName, globalNo, typeCheck };
      }
      return { ...resp, typeCheck, globalNo };
    }

    /**
     * Decides where this run writes: the folder chosen on the sync page, the remembered download
     * folder, or (null) Chrome's download folder.
     */
    /**
     * Where documents are written: null (Chrome's download folder) only when no folder is chosen.
     * When the state of the chosen folder cannot be read (the background or the writer document is
     * not ready yet), an error is raised: a chosen folder is never replaced by Chrome's download
     * folder without notice.
     */
    async _resolveWriteTarget(requested) {
      const sync = isSyncFolderKey(requested);
      const key = sync ? requested : 'root';
      let st = null;
      for (let attempt = 0; attempt < 3 && !(st && st.ok); attempt += 1) {
        if (attempt > 0) await sleep(400);
        try {
          st = await this._sendBgMessage(MSG.WRITER_STATUS, { key });
        } catch {
          st = null;
        }
      }
      if (!st || !st.ok) {
        const err = new Error(
          sync
            ? 'Eşitleme sayfasında seçilen klasörün durumu okunamadı; indirme başlatılmadı. Bir süre sonra yeniden denenmelidir.'
            : 'İndirme yerinin durumu okunamadı; indirme başlatılmadı. Bir süre sonra yeniden denenmelidir.'
        );
        err.code = 'FOLDER_STATUS';
        throw err;
      }
      if (!st.configured) {
        if (sync) {
          throw new Error('Eşitleme sayfasında seçilen klasöre erişilemedi. Klasör eşitleme sayfasında yeniden seçilmelidir.');
        }
        // Chrome's download folder only when it was chosen knowingly (the list of its limits was
        // read on the "İndirme yeri" page).
        if (!(await this._chromeFolderConsented())) {
          const err = new Error('İndirme yeri seçilmedi; indirme başlatılmadı. Eklenti penceresinde “İndirme yerini seç” ile UYAP evrakları için bir klasör seçilmeli ya da Chrome indirme klasörü bilerek seçilmelidir.');
          err.code = 'LOCATION_NOT_CHOSEN';
          throw err;
        }
        return null;
      }
      if (st.permission !== 'granted') {
        const err = new Error(
          sync
            ? `“${st.name}” klasörüne yazma izni yok. Klasör eşitleme sayfasında yeniden seçilmelidir.`
            : `İndirme klasörüne (“${st.name}”) yazma izni yenilenmelidir: Ayarlar sayfasında İndirme › İndirme yeri › “İzni yenile”.`
        );
        err.code = 'FOLDER_PERMISSION';
        throw err;
      }
      return key;
    }

    /**
     * The write target for a download started from an addition on the portal. When the folder is not
     * chosen or its permission is gone (Chrome takes a one-time permission back once no page of Kâtip
     * is open), the “İndirme yeri” page is opened: only there can the user give it.
     */
    async _writeTargetOrFolderPage() {
      try {
        return await this._resolveWriteTarget('');
      } catch (err) {
        const code = err && err.code;
        if (code !== 'FOLDER_PERMISSION' && code !== 'LOCATION_NOT_CHOSEN') throw err;
        const resp = await this._sendBgMessage(MSG.PORTAL_OPEN_PAGE, { page: 'folder' }).catch(() => null);
        if (!resp || !resp.ok) throw err;
        throw new Error(code === 'FOLDER_PERMISSION'
          ? 'İndirme klasörüne yazma izni yenilenmelidir. Açılan “İndirme yeri” sayfasında “Klasör izinlerini yenile” düğmesine basıldıktan sonra indirme buradan yeniden başlatılmalıdır.'
          : 'İndirme yeri seçilmedi. Açılan “İndirme yeri” sayfasında seçim yapıldıktan sonra indirme buradan yeniden başlatılmalıdır.');
      }
    }

    async _chromeFolderConsented() {
      try {
        const key = STORAGE_KEYS.CHROME_FOLDER_CONSENT;
        const stored = await chrome.storage.local.get(key);
        return Boolean(stored && stored[key] && stored[key].confirmedAt);
      } catch {
        return false;
      }
    }

    /**
     * The polite pause after a document has been saved by Kâtip itself (chosen folder, or a typed
     * copy in Chrome's download folder). A stop during the pause does not undo the save: the
     * document is reported as downloaded (history, counters, index) and the stop takes effect
     * before the next document. Without this, a document saved just before "Durdur" was on disk
     * but unrecorded, and a later run counted it as new and as "already there".
     */
    async _delayAfterSaved(signal) {
      try {
        await sleep(this._computeJitteredDelay(), signal);
      } catch (err) {
        if (!err || err.name !== 'AbortError') throw err;
      }
    }

    _computeJitteredDelay() {
      const base = Math.max(200, Number(this.settings.delayMs) || 600);
      const jitter = Math.floor(Math.random() * 140);
      return base + jitter;
    }

    async _processItemWithRetries(item, signal, statsTracker) {
      if (!item.plannedStem) {
        if (!this.sessionPlanner) this.sessionPlanner = createPathPlanner(this.caseInfo, this.settings);
        item.plannedStem = this.sessionPlanner.plan(item);
      }
      const plannedStem = item.plannedStem;

      const maxAttempts = 1 + Math.max(0, Number(this.settings.maxAutoRetries) || 0);
      let lastErr = null;

      this.progress.inFlight += 1;
      this._emitStateUpdate();

      try {
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
          await this._waitIfPausedOrAborted(signal);
          try {
            const res = await this._downloadSingleItemOnce(item, plannedStem, signal);
            if (res && res.ok) this.errorPageStreak = 0;
            if (res && res.ok && res.globalNo) item.savedGlobalNo = String(res.globalNo);
            if (res && res.ok && res.existing) {
              // The entry's own file is already saved (its name holds the number UYAP sent it under).
              this.progress.skipped += 1;
              this._markRunOutcome(item, RUN_OUTCOME.SKIPPED);
              statsTracker.consecutiveEarlyNoEventFailures = 0;
              this.sessionCompletedHashes.add(item.docHash);
              if (item.inMemoryEvrakId) this.sessionSeenEvrakIds.add(item.inMemoryEvrakId);
              this._storeAnswer('history', await this._sendBgMessage(MSG.MARK_HASH_COMPLETED, {
                caseHash: this.caseHash,
                docHash: item.docHash,
                downloadId: res.downloadId || null,
                location: this.writeTarget ? 'folder' : 'downloads'
              }).catch(() => null), HISTORY_NOT_KEPT);
              const label = item.isAttachment && item.parentLabel ? `${item.parentLabel} › ${item.label}` : item.label;
              this._log('info', `Dosyası zaten kayıtlı: ${label} (“${res.existingName}”); kopya yazılmadı.`);
              this._emitStateUpdate();
              return true;
            }
            if (res && res.ok) {
              this.downloadsSincePress += 1;
              this.progress.completed += 1;
              this._markRunOutcome(item, RUN_OUTCOME.DOWNLOADED);
              if (Number(res.size) > 0) this.runBytes += Number(res.size);
              this._emitStateUpdate();
              statsTracker.consecutiveEarlyNoEventFailures = 0;
              this.sessionCompletedHashes.add(item.docHash);
              if (item.inMemoryEvrakId) {
                this.sessionSeenEvrakIds.add(item.inMemoryEvrakId);
              }
              this._storeAnswer('history', await this._sendBgMessage(MSG.MARK_HASH_COMPLETED, {
                caseHash: this.caseHash,
                docHash: item.docHash,
                downloadId: res.downloadId || null,
                location: this.writeTarget ? 'folder' : 'downloads'
              }).catch(() => null), HISTORY_NOT_KEPT);

              const displayLabel = item.isAttachment && item.parentLabel
                ? `${item.parentLabel} › ${item.label}`
                : item.label;
              this._log('ok', `İndirildi: ${displayLabel}${item.waitsForMerge ? ' (birleşik PDF için bekliyor)' : ''}`);
              if (res.typeCheck) {
                this._recordTypeCheck(item, res.typeCheck.found ? TYPE_CHECK.FOUND : TYPE_CHECK.NOT_FOUND, {
                  ext: res.typeCheck.ext,
                  typeLabel: res.typeCheck.label
                });
              }
              this._emitStateUpdate();
              return true;
            }
          } catch (err) {
            // (SESSION_REFRESH: paused, and its page is given to a waiting work; the document is begun again later.)
            if (err && (err.name === 'AbortError' || err.code === 'SESSION_REFRESH')) {
              throw err;
            }
            lastErr = err;

            if (err.code === 'ERROR_PAGE') {
              // Only UYAP's session message stops the download; any other error page is a problem
              // with this document: it is reported as failed (no automatic retry) and the download
              // goes on. Three error pages in a row pause it (session or portal trouble).
              const verdict = err.verdict || (await this._classifyErrorPage(err));
              if (verdict.kind === ERROR_PAGE_KIND.SESSION) {
                this.errorPageStreak = 0;
                const sessionErr = new Error(`UYAP oturumu sona erdi${verdict.message ? ` (UYAP’ın iletisi: “${verdict.message}”)` : ''}.`);
                sessionErr.detail = err.detail || '';
                await this._pauseForSessionExpiry(item, sessionErr);
                await this._waitIfPausedOrAborted(signal);
                attempt -= 1; // same item is retried after the user re-logs in and confirms
                continue;
              }
              if (verdict.kind === ERROR_PAGE_KIND.DENIED && !this.deniedGuardOff) {
                this.errorPageStreak = 0;
                this._log('warn', `${logNames.mark(item.label)}: ${documentErrorText(verdict, logNames.mark)}${err.detail ? ` [${logNames.mark(err.detail)}]` : ''}`);
                await this._pauseForDeniedAccess(verdict);
                await this._waitIfPausedOrAborted(signal);
                if (this.streakDecision !== 'skip') {
                  attempt -= 1;
                  continue;
                }
                this.deniedGuardOff = true;
                this.errorStreakGuardOff = true;
                this._log('info', 'Sonraki evraklar deneniyor; hata sayfası gelse de indirme duraklatılmayacak (oturum sonu iletisi dışında).');
                lastErr = new Error(documentErrorText(verdict));
                lastErr.code = 'DOCUMENT_ERROR';
                break;
              }
              // UYAP's document store (or an empty error page, seen with it): asked again after a
              // while; seen to give the document a few minutes later.
              if (verdict.kind === ERROR_PAGE_KIND.STORAGE || verdict.kind === ERROR_PAGE_KIND.UNREADABLE) {
                item.storageWaits = (item.storageWaits || 0) + 1;
                const waits = this._storageWaits();
                if (item.storageWaits <= waits.length) {
                  const ms = waits[item.storageWaits - 1];
                  const label = item.isAttachment && item.parentLabel ? `${item.parentLabel} › ${item.label}` : item.label;
                  const when = ms >= 60000 ? `${Math.round(ms / 60000)} dakika` : `${Math.max(1, Math.round(ms / 1000))} saniye`;
                  this._log('warn', `${logNames.mark(label)}: ${documentErrorText(verdict, logNames.mark)}. Geçici olabilir; ${when} sonra yeniden denenecek (${item.storageWaits}/${waits.length}).`);
                  this.currentActionText = `UYAP evrakı şu an veremedi; “${label}” ${when} sonra yeniden denenecek (${item.storageWaits}/${waits.length}).`;
                  this._emitStateUpdate();
                  try {
                    await this._waitForStore(ms, signal);
                    await this._waitIfPausedOrAborted(signal);
                  } catch (waitErr) {
                    // Cut short for a short work: this try was not made
                    if (waitErr && waitErr.code === 'SESSION_REFRESH') item.storageWaits -= 1;
                    throw waitErr;
                  }
                  attempt -= 1;
                  continue;
                }
              }
              this.errorPageStreak = (this.errorPageStreak || 0) + 1;
              lastErr = new Error(documentErrorText(verdict));
              lastErr.code = 'DOCUMENT_ERROR';
              // UYAP's message and the name it sent are marked, as the document's name is
              this._log('warn', `${logNames.mark(item.label)}: ${documentErrorText(verdict, logNames.mark)}${err.detail ? ` [${logNames.mark(err.detail)}]` : ''}`);
              if (![ERROR_PAGE_KIND.DOCUMENT, ERROR_PAGE_KIND.STORAGE].includes(verdict.kind)) this._logPageState('tanınmayan hata sayfası');
              if (this.errorPageStreak >= ERROR_PAGE_STREAK_LIMIT && !this.errorStreakGuardOff) {
                // “Devam et”: this document is tried again and a new streak pauses again.
                // “Sonraki evrakları dene”: this document fails and the run goes on to the end
                // without pausing for error pages (a session end still pauses).
                this.errorPageStreak = 0;
                this.streakDecision = '';
                this.pauseBatch(
                  `UYAP art arda ${ERROR_PAGE_STREAK_LIMIT} evrak için hata sayfası (Hata.html) gönderdi${verdict.message ? ` (son ileti: “${verdict.message}”)` : ''}. ` +
                    'Portal geçici bir sorun yaşıyor olabilir. “Devam et” bu evrakı yeniden dener; “Sonraki evrakları dene” bu evrakı başarısız sayar ve indirmeyi, hata gelse de durmadan sürdürür. ' +
                    'Başarısız evraklar indirme sonunda “Başarısız evrakları yeniden dene” ile denenebilir.',
                  'ERROR_STREAK'
                );
                await this._waitIfPausedOrAborted(signal);
                if (this.streakDecision === 'skip') {
                  this.errorStreakGuardOff = true;
                  this._log('info', 'Sonraki evraklar deneniyor; hata sayfası gelse de indirme duraklatılmayacak (oturum sonu dışında).');
                  break;
                }
                attempt -= 1;
                continue;
              }
              break;
            }

            if (err.code === 'WRONG_DOCUMENT' && err.attachment && err.via === 'dblclick' && !item.sharedAttachmentOk) {
              // Asked by double click (the row itself): the same document is an attachment of
              // another main document too. Asked once more and saved.
              item.sharedAttachmentOk = true;
              attempt -= 1;
              continue;
            }

            if (err.code === 'SESSION_EXPIRED') {
              await this._pauseForSessionExpiry(item, err);
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1; // same item is retried after the user re-logs in and confirms
              continue;
            }

            // Critical portal-level conditions: pause immediately instead of burning through items
            if (err.code === 'WRITER_UNRESPONSIVE') {
              const label = item.isAttachment && item.parentLabel ? `${item.parentLabel} › ${item.label}` : item.label;
              this.pauseBatch(`${err.message} İndirme “${label}” evrakında duraklatıldı; inen dosyalar yerinde. Sayfa yenilenip dava dosyası yeniden açıldıktan sonra “Kalanları indir” ile sürdürülebilir; aynı evrakta yinelenirse bu evrak elle indirilip bildirilmelidir.`);
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1;
              continue;
            }

            if (err.code === 'FOLDER_PERMISSION' || err.code === 'FOLDER_MISSING') {
              this.pauseBatch(`${err.message} İzin yenilendikten sonra “Devam et” düğmesine basın.`);
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1;
              continue;
            }

            if (err.code === 'CASE_CLOSED' || err.code === 'UNEXPECTED_DOM') {
              this._logPageState('dava penceresi beklenen hâlde değil');
              this.pauseBatch(err.message);
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1; // retry this item once user resolves and clicks Resume
              continue;
            }

            // Chrome lets a page start one download by itself and asks the user before the next ones;
            // until that is answered no download begins. The document is not counted as failed: it is
            // tried again after “Devam et” (once; then it is an ordinary failure).
            if (err.code === 'NO_DOWNLOAD_EVENT' && this.downloadsSincePress < MULTI_DOWNLOAD_KNOWN && !item.multiDownloadAsked) {
              item.multiDownloadAsked = true;
              this.pauseBatch(MULTI_DOWNLOAD_TEXT, caseQueue.PAUSE.CHROME);
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1;
              continue;
            }

            if (err.code === 'USER_CANCELED') {
              this.pauseBatch(
                'Dosya kaydetme penceresi iptal edildi. Toplu indirme için Chrome Ayarlar > İndirilenler > "Her dosya için nereye kaydedileceğini sor" seçeneğini kapatıp “Devam et” düğmesine basın.'
              );
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1;
              continue;
            }

            if (attempt < maxAttempts) {
              this._log('warn', `Yeniden deneniyor (${attempt}/${maxAttempts - 1}): ${logNames.mark(item.label)}. Neden: ${logNames.mark(err.message || String(err))}`);
              await sleep(1400 * attempt, signal);
            }
          }
        }

        // Item exhausted retries -> record failure
        this.progress.failed += 1;
        this._markRunOutcome(item, RUN_OUTCOME.FAILED);
        this._emitStateUpdate();
        const errMsg = lastErr && lastErr.message ? lastErr.message : 'İndirme başarısız';
        if (this.failedItems.length < LIMITS.MAX_FAILED_REPORT_ITEMS) {
          this.failedItems.push({
            ...item,
            plannedStem,
            error: errMsg
          });
        }
        this._log('error', `Başarısız: ${logNames.mark(item.label)}. Neden: ${logNames.mark(errMsg)}`);
        if (!lastErr || lastErr.code !== 'DOCUMENT_ERROR') this._logPageState('evrak indirilemedi');
        if (item.sentWithoutExtension) {
          this._recordTypeCheck(item, TYPE_CHECK.FAILED, { error: errMsg });
        }

        // A slow UYAP response for this item may still arrive. Give the background late-orphan guard
        // time to absorb it so it can never be bound to (and saved under the name of) the next item.
        if (lastErr && lastErr.code === 'NO_DOWNLOAD_EVENT') {
          await sleep(8000, signal);
        }

        // Early circuit breaker: if 0 downloads succeeded so far and first 2 items failed with NO_DOWNLOAD_EVENT / SAVE_OPTION_NOT_FOUND
        if (
          this.progress.completed === 0 &&
          lastErr &&
          (lastErr.code === 'NO_DOWNLOAD_EVENT' || lastErr.code === 'SAVE_OPTION_NOT_FOUND')
        ) {
          statsTracker.consecutiveEarlyNoEventFailures += 1;
          if (statsTracker.consecutiveEarlyNoEventFailures >= 2) {
            this.pauseBatch(
              'İlk denemelerde indirme başlatılamadı. Chrome adres çubuğunun sağında "Çoklu dosya indirme / Açılır pencere engellendi" simgesi varsa izin verin; ardından “Devam et” düğmesine basın.',
              lastErr.code === 'NO_DOWNLOAD_EVENT' ? caseQueue.PAUSE.CHROME : 'USER'
            );
          }
        }

        this._emitStateUpdate();
        return false;
      } finally {
        this.progress.inFlight = Math.max(0, this.progress.inFlight - 1);
        this._emitStateUpdate();
      }
    }

    async _runItemsPool(itemsToDownload, signal, statsTracker) {
      let cursor = 0;
      const workerCount = Math.min(
        Math.max(1, Number(this.settings.maxConcurrency) || 1),
        Math.max(1, itemsToDownload.length)
      );

      const runWorker = async () => {
        while (true) {
          await this._waitIfPausedOrAborted(signal);
          // A reload is due, or a short work waits for the page: no new document is started; the ones under
          // way finish first.
          if (this.refreshRequested || this._isRefreshDue() || (cursor < itemsToDownload.length && (await this._isYieldDue()))) {
            this.refreshRequested = true;
            return;
          }
          const idx = cursor;
          cursor += 1;
          if (idx >= itemsToDownload.length) {
            return;
          }
          await this._processItemWithRetries(itemsToDownload[idx], signal, statsTracker);
        }
      };
      // A paused run whose page is given away stops waiting where it is; the others finish theirs first
      const work = () => runWorker().catch((err) => {
        if (!err || err.code !== 'SESSION_REFRESH') throw err;
        this.refreshRequested = true;
      });

      const workers = [];
      for (let w = 0; w < workerCount; w += 1) {
        workers.push(work());
      }
      await Promise.all(workers);
      if (this.refreshRequested) throw refreshSignal();
    }

    /** Skips items recorded as completed, then downloads the rest of an already planned list. */
    async _downloadPlannedItems(plannedItems, signal, statsTracker) {
      if (!plannedItems || plannedItems.length === 0) return;

      if (!this.scanSummary.isAllPagesScanned) {
        this.progress.total += plannedItems.length;
      } else if (this.progress.total < this.progress.completed + this.progress.skipped + this.progress.failed + plannedItems.length) {
        this.progress.total = this.progress.completed + this.progress.skipped + this.progress.failed + plannedItems.length;
      }
      this._emitStateUpdate();

      // Chosen folder: a document is skipped only when its file is in the folder (the download
      // history cannot tell whether a file was deleted or another folder was chosen). Chrome's
      // download folder cannot be listed: the history (and Chrome's download list) decides there.
      // A case without a history whose folder was found by the check before the download: the
      // files already there are skipped whatever the setting, so that no " (1)" copy is made.
      const skipOn = this.settings.skipCompleted || (this.forceSkipExisting && Boolean(this.writeTarget));
      const onDisk = skipOn && this.writeTarget ? await this._folderPresenceSet(signal) : null;
      let persistedDoneSet = new Set();
      if (this.settings.skipCompleted && !onDisk) {
        const qResp = await this._sendBgMessage(MSG.QUERY_COMPLETED_HASHES, {
          caseHash: this.caseHash,
          docHashes: plannedItems.map((it) => it.docHash),
          location: this.writeTarget ? 'folder' : 'downloads'
        }).catch(() => null);
        this._forgetStale(qResp);
        if (qResp && Array.isArray(qResp.completedHashes)) {
          persistedDoneSet = new Set(qResp.completedHashes);
        }
      }

      const actionableItems = [];
      const foundOnDisk = [];
      for (const item of plannedItems) {
        const alreadyDone = skipOn && (onDisk
          ? onDisk.has(item.docHash) && !(onDisk.uncertain && onDisk.uncertain.has(item.docHash))
          : (persistedDoneSet.has(item.docHash) || this.sessionCompletedHashes.has(item.docHash)));
        if (alreadyDone) {
          this.progress.skipped += 1;
          this._markRunOutcome(item, RUN_OUTCOME.SKIPPED);
          if (item.inMemoryEvrakId) this.sessionSeenEvrakIds.add(item.inMemoryEvrakId);
          this.sessionCompletedHashes.add(item.docHash);
          if (onDisk) foundOnDisk.push(item.docHash);
        } else {
          actionableItems.push(item);
        }
      }
      if (this.progress.skipped > 0) this._emitStateUpdate();
      if (foundOnDisk.length > 0) {
        // Kept in the history as found in the folder (as the folder-sync page does).
        this._storeAnswer('history', await this._sendBgMessage(MSG.MARK_HASHES_BULK_COMPLETED, {
          caseHash: this.caseHash,
          docHashes: foundOnDisk,
          replaceExisting: false,
          location: 'folder'
        }).catch(() => null), HISTORY_NOT_KEPT);
      }

      this._emitStateUpdate();
      if (actionableItems.length > 0) {
        await this._runItemsPool(actionableItems, signal, statsTracker);
      }
    }

    /**
     * Documents of this run whose file is already in the chosen folder (a Set of docHash), read once
     * per run; null when the folder could not be listed (the download history then decides).
     */
    async _folderPresenceSet(signal, { quiet = false, items = null, key = null } = {}) {
      // Without items: the current run's documents and folder (the result is kept for the run).
      const own = !items;
      if (own && this.folderPresence) return this.folderPresence;
      const all = ((own ? this.lastRunItems : items) || []).filter((it) => it && it.plannedStem && it.docHash);
      if (all.length === 0) return null;
      const parts = finalizeRelativeFilename(all[0].plannedStem, 'x.pdf', '').split('/');
      if (parts.length < 3) return null;
      await this._waitIfPausedOrAborted(signal);
      if (!quiet) {
        this.currentActionText = 'Seçilen klasördeki dosyalar denetleniyor…';
        this._emitStateUpdate();
      }
      const resp = await this._askWriter({
        target: 'katip-writer',
        action: 'presence',
        key: own ? this.writeTarget : key,
        rootFolderName: parts[0],
        caseFolderName: parts[1],
        entries: all.map((it) => ({ h: it.docHash, stem: it.plannedStem, g: String((!it.isAttachment && (it.globalNo || it.savedGlobalNo)) || '') })),
        wantOriginals: this._wantsOriginals()
      });
      if (!resp || !resp.ok || !Array.isArray(resp.presentHashes)) {
        if (quiet) return null;
        this._log('warn', `Seçilen klasördeki dosyalar denetlenemedi (${(resp && resp.error) || 'bilinmeyen hata'}); daha önce indirilen evraklar indirme geçmişine göre atlanacak.`);
        return null;
      }
      const presence = new Set(resp.presentHashes);
      if (own) this.folderPresence = presence;
      // Entries with the same name and date whose files cannot be told apart while some of them are
      // missing (see analyzeFolderAgainstManifest): downloaded again; a file already there is not
      // written twice, and the download tells which entry it belongs to.
      presence.uncertain = new Set(Array.isArray(resp.uncertainHashes) ? resp.uncertainHashes : []);
      if (quiet) return presence;
      const historyResp = await this._sendBgMessage(MSG.QUERY_COMPLETED_HASHES, {
        caseHash: this.caseHash,
        docHashes: all.map((it) => it.docHash)
      }).catch(() => null);
      const missingFromFolder = historyResp && Array.isArray(historyResp.completedHashes)
        ? historyResp.completedHashes.filter((h) => !presence.has(h)).length
        : 0;
      if (missingFromFolder > 0) {
        this._log('warn', `Daha önce indirildiği kayıtlı ${missingFromFolder} evrak seçilen klasörde bulunamadı; bu evraklar yeniden indirilecek.`);
      }
      const copyOnly = Array.isArray(resp.copyOnlyHashes) ? resp.copyOnlyHashes.length : 0;
      if (copyOnly > 0) {
        this._log('info', `Klasörde ${copyOnly} evrakın özgün dosyası yok; yalnızca eklentinin daha önce oluşturduğu PDF’i ya da birleşik PDF’teki kaydı var (önceki indirmenin ayarı özgünleri saklamıyordu). Geçerli ayar özgün dosyaları sakladığı için bu evrakların özgünleri indirilecek.`);
      }
      const uncertainCount = presence.uncertain.size;
      const surelyPresent = presence.size - uncertainCount;
      if (surelyPresent > 0) {
        this._log('info', `Seçilen klasörde dosyası bulunan ${surelyPresent} evrak yeniden indirilmeyecek.`);
      }
      if (uncertainCount > 0) {
        this._log('info', `Adı ve tarihi aynı evraklardan bazılarının dosyası eksik; klasördeki ${uncertainCount} dosyanın hangi evraka ait olduğu adından anlaşılamadığı için bu evraklar da yeniden istenecek. Klasörde zaten bulunan dosya yeniden yazılmaz.`);
      }
      this.currentActionText = 'Evraklar indiriliyor...';
      this._emitStateUpdate();
      return presence;
    }

    /**
     * Marks the entries a selective or "only new" run leaves out (RUN_OUTCOME.NOT_SELECTED) and
     * reports it; returns how many entries the run downloads. Entries already settled keep their
     * outcome.
     */
    _applyRunSelection(items, { quiet = false } = {}) {
      if (!this.runSelection) return items.length;
      const { chosen, notChosen, unknownCount } = selectionLib.resolveSelection(items, this.runSelection);
      for (const it of notChosen) {
        if (!it.runOutcome) it.runOutcome = RUN_OUTCOME.NOT_SELECTED;
      }
      if (!quiet) {
        if (this.runMode === RUN_MODE.NEW) {
          this._log('info', chosen.length > 0
            ? `Yalnızca son indirmeden bu yana eklenen ${chosen.length} evrak indirilecek; diğer ${notChosen.length} evrak indirilmeyecek.`
            : 'Son indirmeden bu yana eklenen evrak bulunmadı; indirilecek evrak yok.');
        } else {
          this._log('info', `Seçilen ${chosen.length} evrak indirilecek; seçilmeyen ${notChosen.length} evrak indirilmeyecek.`);
          if (unknownCount > 0) {
            this._log('warn', `Seçilen ${unknownCount} evrak dava dosyasının güncel listesinde bulunamadı (liste seçimden sonra değişmiş olabilir); bu evraklar indirilmedi.`);
          }
        }
      }
      return chosen.length;
    }

    /**
     * @param {object|null} customSettings
     * @param {{ selection?: string[], onlyNew?: boolean }} [options] selection: identities chosen on
     *   the selection page; onlyNew: only the documents new since the last download.
     */
    async startBatch(customSettings = null, options = {}) {
      if (this._isRunActive()) {
        return this.getPublicState();
      }
      const opts = options || {};
      this.runMode = opts.onlyNew ? RUN_MODE.NEW : (Array.isArray(opts.selection) ? RUN_MODE.SELECTION : RUN_MODE.ALL);
      this.runSelection = this.runMode === RUN_MODE.SELECTION ? new Set(opts.selection) : null;

      if (customSettings) {
        this.settings = await this._storeSettings(customSettings);
      } else if (!this.queueRun) {
        // Changed meanwhile on another page (a case of a queue keeps the queue's settings)
        await this._loadInitialSettings();
      }

      this.abortController = new AbortController();
      const signal = this.abortController.signal;

      // The page is this run's until its last file is written (_afterRun)
      this.runOpen = true;
      this.runLogSince = Date.now();
      this.caseLogTitle = '';
      this.errorPageStreak = 0;
      this.errorStreakGuardOff = false;
      this.deniedGuardOff = false;
      this.runStatus = RUN_STATUS.RUNNING;
      this.pauseReason = '';
      this.warningBanner = '';
      this.lastError = '';
      this.lastErrorCode = '';
      if (!this.queueRun) this.downloadsSincePress = 0;
      this.failedItems = [];
      this.typeChecks = [];
      this.pdfCopies = [];
      // SHA-256 of the files saved for each document in this run (for archives that repeat them)
      this.docHashes = new Map();
      this.archiveApprovals = [];
      this.lastRunItems = null;
      this.runBytes = 0;
      this.runDownloadVia = '';
      this.finishSummary = null;
      this.refreshCount = 0;
      this.resumedRun = false;
      this.retryRun = false;
      this.yieldOff = false;
      this.yieldAsked = false;
      // (The queue opened its case with lastQuery.)
      this.refreshQuery = this._queryToReturn();
      this._alreadyCache = null;
      this.folderPresence = null;
      this.forceSkipExisting = false;
      this.progress = {
        total: this.scanSummary.isAllPagesScanned ? this.scanSummary.uniqueCount : 0,
        completed: 0,
        skipped: 0,
        failed: 0,
        inFlight: 0,
        currentPage: 1,
        totalPages: 1,
        startedAt: Date.now()
      };
      this.currentActionText = 'UYAP dava dosyası hazırlanıyor...';
      this._activity({ k: 'indirme', o: 'dava-indirme-basladi', m: 'Dava indirmesi başladı', a: { kip: this.runSelection ? (this.runMode === RUN_MODE.NEW ? 'yeniler' : 'secerek') : 'tumu', kuyruk: Boolean(this.queueRun), evrak: this.progress.total || undefined } });
      this._ensureBackgroundPort();
      this._emitStateUpdate();

      try {
        await bridge.prepare();

        this.currentActionText = 'Evrak listesinin hazır olması bekleniyor...';
        let inspected = await inspectPortalStateSettled(signal);
        if (inspected.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
          this.currentActionText = '"Evrak" sekmesi açılıyor...';
          this._emitStateUpdate();
          await activateEvrakTab(signal);
          inspected = await inspectPortalStateSettled(signal);
        }

        if (inspected.portalStatus !== PORTAL_STATUS.READY) {
          // The log and the queue page tell which case it was
          if (this.queueRun && !this.caseInfo && inspected.caseInfo) this.caseInfo = inspected.caseInfo;
          const err = new Error(inspected.message || 'İndirilecek açık evrak ağacı bulunamadı.');
          err.code = inspected.portalStatus;
          throw err;
        }

        const nextCaseHash = await sha256Hex(buildCaseSignature(inspected.caseInfo.title));
        if (this.queueRun && this.queueRun.h !== nextCaseHash) {
          const err = new Error('Açık olan dava dosyası, kuyruktaki dava değil.');
          err.code = 'WRONG_CASE';
          throw err;
        }
        if (this.caseHash !== nextCaseHash) {
          this._resetSessionStateForNewCase();
        }
        this.caseInfo = inspected.caseInfo;
        this.caseHash = nextCaseHash;
        this.sessionPlanner = null;
        this.sessionSeenEvrakIds.clear();

        const totalPages = Math.max(1, inspected.pagination.totalPages || 1);
        this.progress.totalPages = totalPages;
        this._log('info', `Toplu indirme başlatıldı: ${this.caseInfo.title} (${totalPages} sayfa)`);
        this._logRunSettings();
        // A note of an earlier run left half way is not true any more once the case is downloaded
        // again; a new interruption writes its own.
        {
          this.sessionCheckpoint = null;
          this._sendBgMessage(MSG.CLEAR_SESSION_CHECKPOINT, { caseHash: this.caseHash }).catch(() => {});
        }

        // Details and parties of the case (dosya_ayrinti_bilgileri.txt, taraflar.txt, their sections
        // in dizin.html); read before the documents.
        this.lastCaseDetails = await this._readCaseDetails(signal);
        this.lastParties = await this._readParties(signal);

        const statsTracker = { consecutiveEarlyNoEventFailures: 0 };

        // 1) Every page is read first, so that every path (and whether any of them is too long)
        //    is known before the first document is saved.
        const { items, runPlan } = await this._scanAllPages(totalPages, signal, {
          describe: (page, total) => (total > 1
            ? `Evrak listesi hazırlanıyor: sayfa ${page} / ${total}...`
            : 'Evrak listesi hazırlanıyor...')
        });
        if (runPlan.recentSkipped > 0) {
          this._log('info', `“Son 20 evrak” klasöründeki ${runPlan.recentSkipped} kayıt “Tüm Evraklar” altında da bulunduğu için ayrıca indirilmedi; bu kayıtlar indirilecek evrak sayısına (${items.length}) dâhil değildir.`);
        }

        // 2) Paths for the whole list at once; waits for the user's choice when paths are too long.
        await this._planScannedItems(items, signal, { interactive: this._mayAskNaming() });
        items.forEach((item, i) => {
          item.runIndex = i;
          item.runOutcome = '';
        });
        this.lastRunItems = items;
        this._beginCaseLog(items);
        // New documents are marked (dizin); a selective or "only new" run leaves the rest out. Paths
        // were planned on the whole list, so a document's name never depends on the selection.
        const newResult = await this._newHashesFor(items.map((it) => it.docHash));
        for (const it of items) it.isNew = newResult.newHashes.has(it.docHash);
        if (this.runMode === RUN_MODE.NEW) this.runSelection = new Set(newResult.newHashes);
        const chosenCount = this._applyRunSelection(items);
        const mainCount = items.filter((it) => !it.isAttachment).length;
        this.scanSummary = {
          ...this.scanSummary,
          pendingAttachmentDocs: 0,
          pendingAttachments: 0,
          mainDocCount: mainCount,
          attachmentCount: items.length - mainCount,
          uniqueCount: items.length,
          duplicateRecentSkipped: runPlan.recentSkipped,
          isAllPagesScanned: true,
          scannedPagesCount: totalPages
        };
        this.progress.total = chosenCount;
        this._emitStateUpdate();

        // 3) A case without a download history: its folder is looked at before anything is
        //    downloaded (and the user asked when something does not fit).
        await this._preDownloadCheck(items, signal);

        // 4) Download page by page, in tree order (on the way the page is reloaded when the session
        //    is kept alive), then the case outputs.
        this._prepareSessionRefresh();
        await this._downloadAndFinish(items, totalPages, signal, statsTracker);
      } catch (err) {
        this._handleRunError(err);
      } finally {
        await this._afterRun();
      }

      return this.getPublicState();
    }

    _handleRunError(err) {
      if (err && err.name === 'AbortError') {
        this.runStatus = RUN_STATUS.STOPPED;
        this.currentActionText = err.preCheckText || 'İndirme durduruldu.';
      } else {
        this.runStatus = RUN_STATUS.ERROR;
        this.lastError = err && err.message ? err.message : String(err);
        this.lastErrorCode = (err && err.code) || '';
        const notShown = this.lastErrorCode === PORTAL_STATUS.EVRAK_TAB_NOT_SHOWN;
        this.currentActionText = notShown ? this.lastError : `Hata nedeniyle durdu: ${this.lastError}`;
        this._log(notShown ? 'warn' : 'error', this.currentActionText);
        if (![PORTAL_STATUS.EMPTY_CASE, PORTAL_STATUS.EVRAK_TAB_NOT_SHOWN, 'NAMING_DECISION_REQUIRED'].includes(this.lastErrorCode)) this._logPageState('indirme durdu');
      }
      this._sendBgMessage(MSG.CLEAR_REFRESH_RECORD).catch(() => {});
    }

    async _afterRun() {
      // Told at once: a work in another tab does not wait for the count below
      this._emitStateUpdate();
      try {
        await this._closeRun();
      } finally {
        this.runOpen = false;
        this._emitStateUpdate();
      }
    }

    async _closeRun() {
      const ended = { [RUN_STATUS.COMPLETED]: 'tamam', [RUN_STATUS.COMPLETED_WITH_ERRORS]: 'hata', [RUN_STATUS.STOPPED]: 'iptal', [RUN_STATUS.ERROR]: 'hata' }[this.runStatus];
      if (ended) {
        const p = this.progress || {};
        this._activity({
          k: 'indirme',
          o: this.runStatus === RUN_STATUS.STOPPED ? 'dava-indirme-durduruldu' : this.runStatus === RUN_STATUS.ERROR ? 'dava-indirme-hata' : 'dava-indirme-bitti',
          m: this.runStatus === RUN_STATUS.STOPPED ? 'Dava indirmesi durduruldu' : this.runStatus === RUN_STATUS.ERROR ? 'Dava indirmesi hatayla durdu' : 'Dava indirmesi bitti',
          a: { evrak: p.total || undefined, inen: p.completed || 0, atlanan: p.skipped || 0, hatali: (this.failedItems || []).length, kuyruk: Boolean(this.queueRun) },
          s: ended,
          kod: this.runStatus === RUN_STATUS.ERROR ? String(this.lastErrorCode || '') : ''
        });
      }
      // Stopped or failed: the originals waiting for a merged PDF are written into the folder.
      // (In a queue _finishQueueCase decides: a case that will be gone on with keeps them waiting.)
      if ((this.runStatus === RUN_STATUS.STOPPED || this.runStatus === RUN_STATUS.ERROR) && !this.queueRun) await this._flushHeld();
      // In a queue the case's last lines are still to come (_finishQueueCase).
      if (!this.queueRun) this._saveCaseLog();
      this.abortController = null;
      this.refreshEnabled = false;
      this.refreshRequested = false;
      this._closeBackgroundPortIfIdle();
      // In a queue the page is about to be reloaded for the next case: nothing is counted again.
      if (!this.queueRun) await this.refreshCurrentPageScan(false).catch(() => {});
    }

    /**
     * Downloads the planned entries page by page (entries this run has already settled, before a
     * reload, are left alone), then writes the case outputs and the summary. When the session is
     * kept alive, the page is reloaded at a safe point on the way and the reloaded page goes on.
     */
    async _downloadAndFinish(items, totalPages, signal, statsTracker, { verifyPages = false } = {}) {
      for (;;) {
        try {
          await this._downloadPages(items, totalPages, signal, statsTracker, verifyPages);
          break;
        } catch (err) {
          if (!err || err.code !== 'SESSION_REFRESH') throw err;
          await this._performSessionRefresh(items, totalPages, signal);
          // Reached only when the page was not reloaded: the download goes on without reloads.
        }
      }

      // (Not when only the documents that failed were tried again, before and after giving way.)
      if (!this.retryRun) {
        // The whole tree was walked: any stored "interrupted by session timeout" checkpoint is obsolete.
        this.sessionCheckpoint = null;
        await this._sendBgMessage(MSG.CLEAR_SESSION_CHECKPOINT, { caseHash: this.caseHash }).catch(() => {});

        // The whole list was walked: it becomes the case's known documents ("new since the last
        // download" is measured against it from now on).
        await this._saveKnownDocs(items.map((it) => it.docHash), items);
      }

      // Parties and details are not kept over a reload (they are personal data); they are read
      // again for the case outputs.
      if (this.resumedRun && !this.lastCaseDetails) {
        this.lastCaseDetails = await this._readCaseDetails(signal);
      }
      if (this.resumedRun && !this.lastParties) {
        this.lastParties = await this._readParties(signal);
      }
      const outputs = await this._writeCaseOutputs(items);
      await this._noteDownloadedCase(this._runTarget(), this._caseFolderNamesOf(items), outputs ? outputs.indexDownloadId : 0);

      const unread = this._attachmentGaps(items).notRead;
      if (this.failedItems.length > 0 || unread.length > 0) {
        this.runStatus = RUN_STATUS.COMPLETED_WITH_ERRORS;
        this.currentActionText = `Tamamlandı: ${this.progress.completed} indirildi, ${this.progress.skipped} atlandı, ${this.failedItems.length} başarısız${unread.length > 0 ? `; ${unread.length} evrakın ekleri portalda açılamadı` : ''}.`;
        this._log('warn', this.currentActionText);
      } else {
        this.runStatus = RUN_STATUS.COMPLETED;
        // In the chosen folder a document is skipped because its file is there (see 1.11).
        const skippedText = this.writeTarget ? 'klasörde zaten vardı' : 'daha önce indirilmişti';
        this.currentActionText = this.runSelection
          ? `${this.runMode === RUN_MODE.NEW ? 'Yeni evraklar' : 'Seçilen evraklar'} tamamlandı! (${this.progress.completed} indirildi, ${this.progress.skipped} ${skippedText})`
          : `Tüm evraklar tamamlandı! (${this.progress.completed} indirildi, ${this.progress.skipped} ${skippedText})`;
        this._log('ok', this.currentActionText);
      }
      const typeNotice = this._typeCheckEndNotice();
      if (typeNotice) {
        this.warningBanner = typeNotice;
        this._log('warn', typeNotice);
      }
      if (unread.length > 0) {
        const noticeOf = (wrap) => `${unread.length} evrakın ekleri portalda açılamadığı için indirilmedi: ${listLabels(unread, 5, wrap)}. Bir süre sonra “Kalanları indir” ile yeniden denenmelidir.`;
        this.warningBanner = [typeNotice, noticeOf()].filter(Boolean).join(' ');
        this._log('warn', noticeOf(logNames.mark));
      }
      this.finishSummary = this._buildFinishSummary(outputs);
      this._alreadyCache = null;
      // "Birleşik PDF (dava)": the merge page opens (it reads the case folder chosen for the run).
      await this._afterCaseOutputs(outputs);
      // A single case (not a queue): its index opens on the extension's page, when chosen. In
      // Chrome's download folder the extension cannot read it.
      if (!this.queueRun && this.writeTarget && this.settings.openIndexAfterDownload !== false && outputs && outputs.index === 'written') {
        await this._sendBgMessage(MSG.OPEN_INDEX_PAGE, { caseHash: this.caseHash, active: true }).catch(() => null);
      }
    }

    async _downloadPages(items, totalPages, signal, statsTracker, verifyPages) {
      this.downloading = true;
      try {
        await this._downloadEachPage(items, totalPages, signal, statsTracker, verifyPages);
      } finally {
        this.downloading = false;
      }
    }

    async _downloadEachPage(items, totalPages, signal, statsTracker, verifyPages) {
      const byPage = new Map();
      for (const item of items) {
        if (item.runOutcome) continue;
        const p = item.pageNumber || 1;
        if (!byPage.has(p)) byPage.set(p, []);
        byPage.get(p).push(item);
      }
      for (const page of Array.from(byPage.keys()).sort((x, y) => x - y)) {
        await this._waitIfPausedOrAborted(signal);
        if (this._isRefreshDue() || (await this._isYieldDue())) throw refreshSignal();
        this.progress.currentPage = page;
        this.currentActionText = totalPages > 1
          ? `Sayfa ${page} / ${totalPages} indiriliyor...`
          : 'Evraklar indiriliyor...';
        this._emitStateUpdate();
        await navigateToPage(page, signal);
        await expandAllFoldersOnCurrentPage(signal);
        if (verifyPages && this.pageFileCounts.has(page)) {
          // After a reload the kept list is used only while the page still holds the same entries.
          if (mainDocumentCount() !== this.pageFileCounts.get(page)) {
            const err = new Error('Dava dosyasının evrak listesi değişmiş.');
            err.code = 'TREE_CHANGED';
            throw err;
          }
        }
        await this._downloadPlannedItems(byPage.get(page), signal, statsTracker);
      }
    }

    /* ------------------------------------------------------------------------------------------
     * Keeping the UYAP session alive (SESSION_REFRESH)
     *
     * The session ends after 30 minutes without a page reload; downloading does not extend it.
     * While a download runs, the page is reloaded every SESSION_REFRESH.INTERVAL_MS (counted from
     * the page's own load) at a safe point (no document under way). Before that, what the
     * reloaded page needs is handed to the service worker (chrome.storage.session); the reloaded
     * page takes it back, finds the case again through the query it was opened from, and goes on.
     * ---------------------------------------------------------------------------------------- */

    _refreshIntervalMs() {
      return refreshRecord.refreshIntervalMs(
        ns.portal.dom.testValue(SESSION_REFRESH.TEST_INTERVAL_ATTR),
        SESSION_REFRESH.INTERVAL_MS,
        SESSION_REFRESH.MIN_TEST_INTERVAL_MS
      );
    }

    _isRefreshDue() {
      if (!this.refreshEnabled || !this.settings.pageRefresh || this.runStatus !== RUN_STATUS.RUNNING) return false;
      if (this.resumedRun && this.settledSinceLoad === 0) return false;
      return Date.now() - performance.timeOrigin >= this._refreshIntervalMs();
    }

    /**
     * Whether a short work waits for the page: asked of the background before each document (or case of the
     * watch). Not answered: the work under way goes on, the short one waits for the next one.
     */
    async _isYieldDue({ watch = false } = {}) {
      if (this.runStatus !== RUN_STATUS.RUNNING || (!watch && (!this.refreshQuery || this.yieldOff))) return false;
      const resp = await Promise.race([this._sendBgMessage(MSG.WORK_YIELD).catch(() => null), sleep(3000).then(() => null)]);
      return Boolean(resp && resp.ok && resp.yield) && this.runStatus === RUN_STATUS.RUNNING;
    }

    /**
     * How the page of a paused run can be given to another work: 'record' — the run is put away as before a
     * page refresh; 'load' — nothing of it is in this page's memory only (the queue opens its case, or waits
     * for the merge page, from its own record); '' — it cannot.
     */
    _pageCanBeGiven() {
      if (this.yieldOff) return '';
      if (this.awayRecord || (this.downloading && this.refreshQuery)) return 'record';
      if (this.runOpen) return '';
      if (this.queueMergeWait) return this.mergeJobTaken || this.mergeWaitReloaded ? 'load' : '';
      return this.queueRun && !this.queueRun.opened ? 'load' : '';
    }

    /** The background tells that a short work waits for the page of this paused run. */
    giveWay() {
      const how = this.runStatus === RUN_STATUS.PAUSED && !this.yieldAsked ? this._pageCanBeGiven() : '';
      if (!how) return { ok: true };
      this.yieldAsked = true;
      if (how === 'record') for (const r of this.pauseResolvers.splice(0, this.pauseResolvers.length)) r();
      else this._sendBgMessage(MSG.QUEUE_RELOAD).catch(() => null);
      return { ok: true };
    }

    /** The query the open case is found by again; null when it is not known. */
    _queryToReturn() {
      const q = this.lastQuery || portalQuery.readVisibleQueryForm();
      return portalQuery.isValidQuery(q) ? q : null;
    }

    /** Decides at the start of the downloads whether this run can reload the page on the way. */
    _prepareSessionRefresh(query = null) {
      this.refreshRequested = false;
      this.refreshEnabled = false;
      // With the page refresh setting off the page is never reloaded to postpone the session's end:
      // when the session ends the run pauses and goes on after the user logs in again.
      // (A short work the user asks for meanwhile is another matter: the run gives way to it: _isYieldDue.)
      const q = query || this._queryToReturn();
      this.refreshQuery = q;
      if (!this.settings.pageRefresh) return;
      if (!q) {
        this._log('info', 'Dava dosyası sorgu sayfasından açılmadığı için indirme sırasında sayfa yenilenmeyecek; UYAP oturumu uzun indirmelerde sona erebilir.');
        return;
      }
      this.refreshEnabled = true;
    }

    /**
     * Hands what the reloaded page needs to the service worker, which reloads the tab: for the page refresh
     * setting, or to give the page to a short work that waits. Returns only when the page was not
     * reloaded; the download then goes on without reloads.
     */
    async _performSessionRefresh(items, totalPages, signal, { selection = null } = {}) {
      this.refreshRequested = false;
      const paused = this._pauseToKeep();
      const refresh = !paused && this._isRefreshDue();
      const seen = new Set();
      const hashes = [];
      for (const it of items) {
        const key = this._documentKeyOf(it);
        const list = key && !seen.has(key) ? this.docHashes.get(key) : null;
        if (!list || !list.length || !it.docHash) continue;
        seen.add(key);
        hashes.push([it.docHash, list]);
      }
      const record = {
        v: refreshRecord.RECORD_VERSION,
        caseHash: this.caseHash,
        settings: { ...this.settings },
        writeTarget: this.writeTarget || null,
        query: this.refreshQuery,
        totalPages,
        pageFileCounts: Array.from(this.pageFileCounts.entries()),
        items: refreshRecord.serializeItemsForRefresh(items, this.caseInfo),
        failedErrors: this.failedItems.map((f) => [f.docHash, f.error || '']),
        progress: {
          completed: this.progress.completed,
          skipped: this.progress.skipped,
          failed: this.progress.failed,
          total: this.progress.total,
          startedAt: this.progress.startedAt
        },
        paused,
        refresh,
        queue: Boolean(this.queueRun),
        retry: Boolean(this.retryRun),
        // For the summary at the end (the paths are those in the case folder)
        approvals: this.archiveApprovals,
        pdfCopies: this.pdfCopies.map(({ outcome, count, error, label }) => (error ? { outcome, count, error, label } : { outcome, count })),
        // What the files saved so far hold (digests), for archives that repeat them; choices made in this run
        fileHashes: hashes,
        skipExisting: this.forceSkipExisting,
        guardsOff: [this.errorStreakGuardOff, this.deniedGuardOff],
        runBytes: this.runBytes,
        typeChecks: this.typeChecks.slice(0, 200),
        downloadMode: this.downloadMode,
        refreshCount: this.refreshCount + (refresh ? 1 : 0),
        // Selective or "only new" run: the identities chosen (no evrak_id, no titles).
        runMode: selection ? RUN_MODE.SELECTION : this.runMode,
        selection: selection || (this.runSelection ? Array.from(this.runSelection) : null)
      };
      await this._leavePage(record, signal, refresh);
      if (this.runStatus === RUN_STATUS.RUNNING) this.currentActionText = 'Evraklar indiriliyor...';
      this._emitStateUpdate();
    }

    /** Why this run is paused, for the page that puts it back so; null when it runs. */
    _pauseToKeep() {
      return this.runStatus === RUN_STATUS.PAUSED ? { reason: this.pauseReason || 'USER', banner: this._withoutCaseName(this.warningBanner), checkpoint: this.sessionCheckpoint } : null;
    }

    /** The run is put away and the page is loaded again. refresh: for the page refresh setting. Returns only when it was not. */
    async _leavePage(record, signal, refresh) {
      this.yieldAsked = false;
      const why = refresh ? 'Sayfa yenileme ayarı gereği sayfa yenileniyor' : 'Bekleyen kısa bir işe yer verilmek üzere sayfa yenileniyor';
      if (refresh || !record.paused) this.currentActionText = `${why}...`;
      this._log('info', record.paused
        ? 'Duraklatılmış indirme, sekmesini bekleyen kısa bir işe bırakıyor; iş bitince yine duraklatılmış olarak bekleyecek.'
        : `${why}; dava dosyası yeniden açılıp indirme kaldığı yerden sürecek.`);
      if (this.writeTarget) this._saveCaseLog();
      this._emitStateUpdate();
      let resp = null;
      try {
        resp = await this._sendBgMessage(MSG.SAVE_REFRESH_RECORD, { record });
      } catch (err) {
        resp = { ok: false, error: err && err.message ? err.message : String(err) };
      }
      if (resp && resp.ok) {
        this._activity(refresh
          ? { k: 'portal', o: 'sayfa-yenileme-basladi', m: 'Sayfa yenileme ayarı gereği sayfa yenileniyor', a: { yenileme: record.refreshCount, evrak: this.progress.total || undefined, inen: this.progress.completed || undefined } }
          : { k: 'portal', o: 'ara-verme-basladi', m: 'İndirme, bekleyen kısa bir işe yer verdi', a: { evrak: this.progress.total || undefined, inen: this.progress.completed || undefined } });
        // The tab is being reloaded: this page's work ends here.
        await sleep(20000, signal);
        this._log('warn', 'Sayfa yenilenemedi; indirme bu sayfada, yenileme yapılmadan sürüyor.');
        this._activity({ k: 'portal', o: 'sayfa-yenilenemedi', m: 'Sayfa yenilenemedi; indirme yenilemesiz sürüyor', s: 'hata' });
      } else {
        this._activity({ k: 'portal', o: 'sayfa-yenileme-kaydedilemedi', m: 'Sayfa yenilemesi için gereken bilgiler saklanamadı', s: 'hata', kod: String((resp && resp.error) || '') });
        this._log('warn', `Sayfa yenilemesi için gereken bilgiler saklanamadı (${(resp && resp.error) || 'bilinmeyen hata'}); indirme sayfa yenilenmeden sürüyor.`);
      }
      await this._sendBgMessage(MSG.CLEAR_REFRESH_RECORD).catch(() => {});
      this.refreshEnabled = false;
      this.yieldOff = true;
      this.yieldAsked = false;
    }

    /**
     * On load: a page Kâtip reloaded goes back to the case and on. paused: the run is put back as it was
     * paused, and nothing is done on the portal until the user goes on with it (null: as the record tells).
     */
    async _resumeIfRefreshed({ paused = null } = {}) {
      let record = null;
      try {
        const resp = await this._sendBgMessage(MSG.TAKE_REFRESH_RECORD);
        record = resp && resp.record ? resp.record : null;
      } catch {
        record = null;
      }
      if (!record) return;
      const usable = refreshRecord.isRecordUsable(record, Date.now(), SESSION_REFRESH.RECORD_TTL_MS) &&
        portalQuery.isValidQuery(record.query) &&
        isAgreementAccepted(await readAgreementRecord()) &&
        !this._isRunActive();
      if (!usable) {
        await this._sendBgMessage(MSG.CLEAR_REFRESH_RECORD).catch(() => {});
        return;
      }
      const pause = paused === null ? Boolean(record.paused) : paused;
      const queueRun = await this._attachQueueRun(record.caseHash, pause);
      if (record.queue && !queueRun) {
        // Its queue was stopped meanwhile: it is not gone on with as a download of its own
        await this._sendBgMessage(MSG.CLEAR_REFRESH_RECORD).catch(() => {});
        return;
      }
      if (!queueRun) {
        await this._resumeAfterRefresh(record, pause);
        return;
      }
      this.queueWaiting = true;
      try {
        await this._resumeAfterRefresh(record, pause);
        await this._finishQueueCase();
      } finally {
        this.queueWaiting = false;
      }
    }

    /** A run that paused as the session ended is offered to go on once the user is logged in, as when its page holds nothing of it. */
    async _offerQueueAgain() {
      for (const until = Date.now() + 10000; !portalQuery.isMenuShown() && Date.now() < until;) await sleep(500);
      if (this.runStatus === RUN_STATUS.PAUSED && portalQuery.isMenuShown() && !pageState.isSessionEndedPage()) await this._askLineAfterLogin();
    }

    /** The run as it was paused, before anything of it is told. */
    _showPaused(record) {
      const was = record.paused || {};
      const q = this.queueRun ? this.queue : null;
      this.runStatus = RUN_STATUS.PAUSED;
      this.pauseReason = was.reason || (q && q.pauseReason) || 'USER';
      this.warningBanner = was.banner || (q && q.pauseText) || '';
      this.sessionCheckpoint = was.checkpoint || null;
      this.currentActionText = 'İndirme duraklatıldı. “Devam et” ile kaldığı yerden sürer.';
      this.awayRecord = record;
    }

    /** A run put back paused waits here for the user; its page may be asked for by another short work meanwhile. */
    async _waitRestored(record, signal) {
      this._log('info', 'Sayfa yenilendi; duraklatılmış indirme yine duraklatılmış olarak bekliyor.');
      this._offerQueueAgain().catch(() => {});
      await this._waitHere(record, signal);
    }

    /**
     * Waits while paused without the case open: when a short work asks for the page, the record is put away again.
     * While it waits, only the lean record stays (the entries are in this page's memory); gone on with, the whole
     * one is kept again until the case is open: the portal's menu may load the page on the way.
     */
    async _waitHere(record, signal) {
      const keep = (r) => this._sendBgMessage(MSG.SAVE_REFRESH_RECORD, { record: r, stay: true }).catch(() => null);
      const waits = this.runStatus === RUN_STATUS.PAUSED;
      const reason = this.pauseReason;
      this.awayRecord = record;
      try {
        if (waits) await keep({ ...refreshRecord.leanRecord(record), paused: this._pauseToKeep() });
        for (;;) {
          try {
            await this._waitIfPausedOrAborted(signal);
            // “Sonraki evrakları dene”: the document that failed is tried once more, then the run goes on past such ones
            if (waits && this.streakDecision === 'skip' && ['ERROR_STREAK', 'SESSION_MAYBE'].includes(reason)) {
              this.errorStreakGuardOff = true;
              if (reason === 'SESSION_MAYBE') this.deniedGuardOff = true;
            }
            if (waits) {
              record.guardsOff = [this.errorStreakGuardOff, this.deniedGuardOff];
              await keep({ ...record, paused: null });
            }
            return;
          } catch (err) {
            if (!err || err.code !== 'SESSION_REFRESH') throw err;
            await this._leavePage({ ...record, paused: this._pauseToKeep(), refresh: false }, signal, false);
          }
        }
      } finally {
        this.awayRecord = null;
      }
    }

    async _resumeAfterRefresh(record, paused = false) {
      this.runOpen = true;
      this.resumedRun = true;
      this.yieldOff = false;
      this.yieldAsked = false;
      this.abortController = new AbortController();
      const signal = this.abortController.signal;
      this.settings = sanitizeSettings(record.settings);
      this.runStatus = RUN_STATUS.RUNNING;
      this.pauseReason = '';
      this.warningBanner = '';
      this.lastError = '';
      this.finishSummary = null;
      this.folderPresence = null;
      this.retryRun = record.retry === true;
      this.archiveApprovals = Array.isArray(record.approvals) ? record.approvals : [];
      this.pdfCopies = Array.isArray(record.pdfCopies) ? record.pdfCopies : [];
      this.caseHash = record.caseHash;
      this.refreshCount = Number(record.refreshCount) || 0;
      this.forceSkipExisting = record.skipExisting === true;
      [this.errorStreakGuardOff, this.deniedGuardOff] = Array.isArray(record.guardsOff) ? record.guardsOff.map(Boolean) : [false, false];
      // Known before it is looked at: what waits for its merged PDF is written there when the run is stopped now
      this.writeTarget = record.writeTarget || null;
      this.refreshQuery = record.query;
      this.runMode = Object.values(RUN_MODE).includes(record.runMode) ? record.runMode : RUN_MODE.ALL;
      this.runSelection = this.runMode !== RUN_MODE.ALL && Array.isArray(record.selection) ? new Set(record.selection) : null;
      if (!this.runSelection) this.runMode = RUN_MODE.ALL;
      this.typeChecks = Array.isArray(record.typeChecks) ? record.typeChecks : [];
      this.runBytes = Number(record.runBytes) || 0;
      if (record.downloadMode) this.downloadMode = record.downloadMode;
      const kept = record.progress || {};
      this.progress = {
        total: Number(kept.total) || (Array.isArray(record.items) ? record.items.length : 0),
        completed: Number(kept.completed) || 0,
        skipped: Number(kept.skipped) || 0,
        failed: Number(kept.failed) || 0,
        inFlight: 0,
        currentPage: 1,
        totalPages: Math.max(1, Number(record.totalPages) || 1),
        startedAt: Number(kept.startedAt) || Date.now()
      };
      this.downloadsSincePress = this.progress.completed;
      this.currentActionText = `${record.refresh ? 'Oturum yenileniyor' : 'İndirme sürdürülüyor'}: sayfanın yüklenmesi bekleniyor...`;
      if (paused) this._showPaused(record);
      this._ensureBackgroundPort();
      if (!paused) this._log('info', record.refresh ? `Sayfa yenileme ayarı gereği sayfa yenilendi (${this.refreshCount}. yenileme); dava dosyası yeniden açılıyor.` : 'Sayfa yenilendi; ara veren indirme için dava dosyası yeniden açılıyor.');
      this._emitStateUpdate();

      try {
        if (paused) await this._waitRestored(record, signal);
        this.writeTarget = record.writeTarget ? await this._resolveWriteTarget(record.writeTarget) : null;
        await bridge.prepare();

        const inspected = await this._navigateBackToCase(record, signal);
        if (this.queueRun) this.queueRun.opened = true;
        this.caseInfo = inspected.caseInfo;
        this.sessionPlanner = null;
        this.sessionSeenEvrakIds.clear();
        await this._sendBgMessage(MSG.CLEAR_REFRESH_RECORD).catch(() => {});
        this._log('info', 'Dava dosyası yeniden açıldı; indirme kaldığı yerden sürüyor.');
        if (!record.refresh) this._activity({ k: 'portal', o: 'ara-verme-bitti', m: 'Ara veren indirme için dava dosyası yeniden açıldı, indirme sürüyor', a: { evrak: this.progress.total || undefined, inen: this.progress.completed || undefined }, s: 'tamam' });
        else this._activity({ k: 'portal', o: 'sayfa-yenileme-dondu', m: 'Sayfa yenilendi; dava dosyası yeniden açıldı, indirme sürüyor', a: { yenileme: this.refreshCount, evrak: this.progress.total || undefined, inen: this.progress.completed || undefined }, s: 'tamam' });
        this.runLogSince = this.runLogSince || Date.now();

        const totalPages = Math.max(1, (inspected.pagination && inspected.pagination.totalPages) || 1);
        this.progress.totalPages = totalPages;
        const statsTracker = { consecutiveEarlyNoEventFailures: 0 };
        const failedErrors = new Map(Array.isArray(record.failedErrors) ? record.failedErrors : []);
        // Outcome of every entry settled before the reload, by its identity (docHash).
        const settled = new Map();
        const savedNos = new Map();
        for (const [h, outcome, no] of refreshRecord.outcomesOf(record)) {
          settled.set(h, outcome);
          if (no) savedNos.set(h, no);
        }

        let items = null;
        if (Array.isArray(record.items) && !record.rescan && totalPages === Number(record.totalPages)) {
          items = refreshRecord.restoreItemsFromRefresh(record.items, this.caseInfo);
          await this._planScannedItems(items, signal, { interactive: this._mayAskNaming() });
          this.pageFileCounts = new Map(Array.isArray(record.pageFileCounts) ? record.pageFileCounts : []);
        }
        this._prepareSessionRefresh(record.query);

        for (;;) {
          if (!items) {
            // The kept list cannot be used (too large to keep, or the case's list has changed):
            // the pages are read again; entries settled before the reload keep their outcome.
            const scanned = await this._scanAllPages(totalPages, signal, {
              describe: (page, total) => (total > 1 ? `Evrak listesi yeniden hazırlanıyor: sayfa ${page} / ${total}...` : 'Evrak listesi yeniden hazırlanıyor...')
            });
            items = scanned.items;
            await this._planScannedItems(items, signal, { interactive: this._mayAskNaming() });
            items.forEach((it) => {
              it.runOutcome = settled.get(it.docHash) || '';
              if (savedNos.has(it.docHash)) it.savedGlobalNo = savedNos.get(it.docHash);
            });
            // The known documents are unchanged until this run ends: new ones are marked again,
            // and the selection of the run applies to the list read now.
            const newResult = await this._newHashesFor(items.map((it) => it.docHash));
            for (const it of items) it.isNew = newResult.newHashes.has(it.docHash);
            this._applyRunSelection(items, { quiet: true });
          }
          this._adoptResumedItems(items, failedErrors);
          const hashes = new Map(Array.isArray(record.fileHashes) ? record.fileHashes : []);
          for (const it of items) if (hashes.has(it.docHash) && !this.docHashes.has(this._documentKeyOf(it))) this.docHashes.set(this._documentKeyOf(it), hashes.get(it.docHash));
          // The case folder is known from the paths planned again (the kept list holds no paths).
          if (!this.caseLogTitle) this._beginCaseLog(items, { resumed: true });
          try {
            await this._downloadAndFinish(items, totalPages, signal, statsTracker, { verifyPages: true });
            break;
          } catch (err) {
            if (!err || err.code !== 'TREE_CHANGED') throw err;
            this._log('warn', 'Dava dosyasının evrak listesi sayfa yenilendikten sonra değişmiş; sayfalar yeniden okunuyor.');
            for (const it of items) {
              if (it.runOutcome && it.docHash) settled.set(it.docHash, it.runOutcome);
              if (it.savedGlobalNo) savedNos.set(it.docHash, it.savedGlobalNo);
            }
            items = null;
          }
        }
      } catch (err) {
        this._handleRunError(err);
      } finally {
        await this._afterRun();
      }
    }

    /** Takes over the entries of a resumed run: what was settled before the reload is kept. */
    _adoptResumedItems(items, failedErrors) {
      items.forEach((item, i) => {
        item.runIndex = i;
      });
      this.lastRunItems = items;
      this.failedItems = items
        .filter((it) => it.runOutcome === RUN_OUTCOME.FAILED)
        .slice(0, LIMITS.MAX_FAILED_REPORT_ITEMS)
        .map((it) => ({ ...it, error: failedErrors.get(it.docHash) || 'İndirme başarısız' }));
      for (const it of items) {
        if (it.runOutcome === RUN_OUTCOME.DOWNLOADED || it.runOutcome === RUN_OUTCOME.SKIPPED) {
          this.sessionCompletedHashes.add(it.docHash);
        }
      }
      const mainCount = items.filter((it) => !it.isAttachment).length;
      this.scanSummary = {
        ...this.scanSummary,
        pendingAttachmentDocs: 0,
        pendingAttachments: 0,
        mainDocCount: mainCount,
        attachmentCount: items.length - mainCount,
        uniqueCount: items.length,
        isAllPagesScanned: true,
        scannedPagesCount: this.progress.totalPages
      };
      const inRun = items.filter((it) => it.runOutcome !== RUN_OUTCOME.NOT_SELECTED);
      const settledCount = inRun.filter((it) => it.runOutcome).length;
      // Counts kept over the reload stay; the total follows the list now in hand.
      this.progress.total = Math.max(inRun.length, settledCount);
      this._emitStateUpdate();
    }

    /**
     * "Eşitle" on the downloaded cases page: the case is opened here with the query it was
     * downloaded with (then by its esas no), as the queue opens its cases; the folder sync page
     * opened next reads it. Nothing is started while another work runs in this tab.
     */
    async openCaseForSync() {
      await this._pageFree();
      if (this._isRunActive() || this.queueRun || this.queueWaiting || this.watchRun || this.hideRunning) {
        throw new Error('UYAP sekmesinde süren bir işlem var; bittikten sonra yeniden deneyin.');
      }
      // (Not _runInBackground: that marks the tab as busy with a queue, which this work checks.)
      Promise.resolve().then(() => this._continueSyncOpen()).catch((err) => {
        this._log('error', `Eşitleme için dava açılamadı: ${(err && err.message) || err}`, { general: true });
      });
      return this.getPublicState();
    }

/**
     * Hiding cases, showing hidden ones again, reading the list of hidden cases, asked for on
     * the extension's pages. The work is kept in the background (MSG.HIDE_JOB_STEP) over the page
     * reloads the portal's menu makes. The portal's own question is answered only as the user said on
     * the extension's page, where it was shown to them (_answerPortal).
     */
    async runHideJob({ again = false, at = 0 } = {}) {
      // again: told to go on with a work begun before, which this page may do already. (A new work waits
      // until the one before it, whose last step is still being answered, lets the page go.)
      if (again && this.hideRunning) return this.getPublicState();
      if (!(await this._pageFree()) || this._watchBusy() || this.syncOpening || this.hideRunning) {
        // Closed here too: the background may have stopped while this was waited for
        await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'fail', at, result: { error: 'UYAP sekmesinde süren bir işlem vardı.' } }).catch(() => null);
        throw new Error('UYAP sekmesinde süren bir işlem var; bittikten sonra yeniden deneyin.');
      }
      Promise.resolve().then(() => this._continueHideJob(at)).catch((err) => {
        this._log('error', `Dava dosyası gizleme: ${(err && err.message) || err}`, { general: true });
      });
      return this.getPublicState();
    }

    /**
     * Every step tells which work it belongs to (at): the background may have ended that work and begun
     * another in this tab, which a late step must not touch. A page loaded again does not know it before
     * its first step is answered.
     */
    async _continueHideJob(at = 0) {
      const HIDE_CUT_LOG = 'Dava dosyası gizleme: bir adım tamamlanamadığı için işlem yarıda kaldı. Kalan dava dosyaları için işlem yapılmadı; sonuç Kâtip’in gizleme sayfasındadır.';
      const HIDE_CUT_TEXT = 'İşlem yarıda kaldı: bir adım tamamlanamadı (Kâtip’in arka planından yanıt gelmedi ya da adım hata verdi).';
      if (this.hideRunning || this.syncOpening || this._watchBusy()) return false;
      // (Set before the first step is asked for: told to begin twice, it works once.)
      this.hideRunning = true;
      const first = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'begin', at }).catch(() => null);
      // Not answered at all: were the work this tab's, its record would say “running” with nobody working
      // on it. It is closed (the background does nothing when the work is over or is not this tab's).
      if (!first) {
        const closed = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'fail', at, result: { error: HIDE_CUT_TEXT } }).catch(() => null);
        if (closed && closed.ok) this._log('warn', HIDE_CUT_LOG, { general: true });
      }
      if (!first || !first.ok || !first.job || first.job.state !== 'running') {
        this.hideRunning = false;
        return false;
      }
      this.hideRunning = true;
      this._ensureBackgroundPort();
      const controller = new AbortController();
      const { signal } = controller;
      // Whether the background's record may still say “running” when this page stops working on it
      let open = true;
      const over = (resp) => Boolean(resp && resp.ok && resp.job && resp.job.state !== 'running');
      try {
        await Promise.race([bridge.prepare().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 10000))]);
        let job = first.job;
        at = job.at;
        for (;;) {
          const item = job.items[job.i];
          if (!item) break;
          let result;
          try {
            if (job.kind === 'hide') result = await this._hideOne(item, job, signal, `Dava dosyası gizleme (${job.i + 1} / ${job.items.length}): `);
            else if (job.kind === 'unhide') result = await this._unhideOne(item, job, signal, `Gizliliği kaldırma (${job.i + 1} / ${job.items.length}): `);
            else result = { outcome: 'done', rows: await this._readHiddenFiles(signal, 'Gizli dava dosyaları listesi okunuyor: ') };
          } catch (err) {
            if (err && err.name === 'AbortError') throw err;
            if (err && err.code === 'SESSION_EXPIRED') {
              await this._sessionOver();
              const told = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'fail', at, result: { error: 'UYAP oturumu sona erdi.' } }).catch(() => null);
              if (told && told.ok) open = false;
              this._log('warn', 'Dava dosyası gizleme: UYAP oturumu sona erdiği için işlem yarıda kaldı.', { general: true });
              break;
            }
            result = { outcome: 'failed', error: this._withoutCaseName((err && err.message) || String(err)) };
          }
          const next = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'item', at, result }).catch(() => null);
          if (over(next)) open = false;
          if (!next || !next.ok || !next.job || next.job.state !== 'running') break;
          const again = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'begin', at }).catch(() => null);
          if (over(again)) open = false;
          if (!again || !again.ok || !again.job || again.job.state !== 'running') break;
          job = again.job;
        }
      } finally {
        // A step that was not answered, or an error on the way: the record would say “running” until its
        // time limit and every other work in every UYAP tab would be refused meanwhile. It is closed as
        // cut off (the background does nothing when the work is over or is not this tab's).
        if (open) {
          const closed = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'fail', at, result: { error: HIDE_CUT_TEXT } }).catch(() => null);
          if (closed && closed.ok) this._log('warn', HIDE_CUT_LOG, { general: true });
        }
        this.hideRunning = false;
        this.currentActionText = '';
        this._closeBackgroundPortIfIdle();
        this._emitStateUpdate();
      }
      return true;
    }

    /**
     * The portal's question, after its button was pressed. The first question of the work is shown on
     * the extension's page that started it (MSG.HIDE_JOB_STEP 'asked') and the user's answer there is
     * awaited (for the time the background tells; then taken as no). With the user's yes every question of the
     * work is answered with “Onayla”; otherwise with “İptal”, and nothing is done.
     * { answer: 'yes' | 'no' | 'none' (no question came) | 'failed' (the button was not found), other }
     * other: this question is not the one the user saw.
     */
    async _answerPortal(job, signal, prefix) {
      this.currentActionText = `${prefix}portalın onay sorusu bekleniyor...`;
      this._emitStateUpdate();
      const text = await hiding.waitForQuestion(signal);
      if (!text) return { answer: 'none' };
      let consent = job.consent;
      let seen = job.question || '';
      if (consent !== 'yes') {
        const asked = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'asked', at: job.at, result: { text } }).catch(() => null);
        seen = (asked && asked.job && asked.job.question) || text;
        this.currentActionText = `${prefix}Kâtip penceresinde onayınız bekleniyor; portalın sorusu orada gösterilir.`;
        this._emitStateUpdate();
        consent = await this._waitHideConsent(signal, job.at);
      }
      // Cancelled on a page of Kâtip since the answer was given: the open question is turned down
      if (consent === 'yes') {
        const still = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'consent', at: job.at }).catch(() => null);
        if (!still || !still.ok || still.consent !== 'yes') consent = 'no';
      }
      // Only the question the user saw is answered in the user's name; it is read again as the button is pressed
      if (consent === 'yes' && seen === text) {
        this.currentActionText = `${prefix}portalın sorusu “Onayla” ile yanıtlanıyor...`;
        this._emitStateUpdate();
        const pressed = await hiding.answerQuestion('confirm', signal, undefined, text);
        if (pressed !== 'other') return { answer: pressed ? 'yes' : 'failed' };
        consent = 'other';
      } else if (consent === 'yes') consent = 'other';
      this.currentActionText = `${prefix}portalın sorusu “İptal” ile yanıtlanıyor...`;
      this._emitStateUpdate();
      await hiding.answerQuestion('cancel', signal);
      return { answer: consent === 'other' ? 'other' : 'no' };
    }

    /** The user's answer on the extension's page: 'yes' or 'no' (also when none came in time). */
    async _waitHideConsent(signal, at) {
      const end = Date.now() + HIDE_CONSENT_MS;
      while (Date.now() < end) {
        const r = await this._sendBgMessage(MSG.HIDE_JOB_STEP, { op: 'consent', at }).catch(() => null);
        if (r && r.ok && (r.consent === 'yes' || r.consent === 'no')) return r.consent;
        if (r && !r.ok) return 'no';
        await sleep(700, signal);
      }
      return 'no';
    }

    /** The result of a case from the portal's answer (before the list is looked at again). */
    _answerResult(a) {
      if (a.answer === 'none') return { outcome: 'failed', error: 'Portalın onay sorusu açılmadı.' };
      if (a.answer === 'no') return { outcome: 'declined' };
      if (a.answer === 'other') return { outcome: 'failed', error: 'Portalın bu dava dosyası için sorduğu soru, onaylanan sorudan farklıydı; “İptal” ile yanıtlandı ve işlem yapılmadı. İşlem portalda elle yapılabilir' };
      if (a.answer === 'failed') return { outcome: 'failed', error: 'Portalın onay sorusunda “Onayla” düğmesi bulunamadı.' };
      return null;
    }

    /** One case is hidden: found in the list of Dosya Gizleme by its esas no, its “Dosyayı Gizle” pressed. */
    async _hideOne(item, job, signal, prefix) {
      const queries = portalQuery.hideQueries(item.key, item.esas);
      if (!queries.length) return { outcome: 'failed', error: 'Dava dosyasının yargı türü ya da esas numarası bilinmiyor.' };
      let row = null;
      for (const query of queries) {
        this.currentActionText = `${prefix}dava dosyası Dosya Gizleme sayfasında aranıyor...`;
        this._emitStateUpdate();
        const res = await navigation.navigateToCase({ caseHash: null, query, signal, hooks: this._navigationHooks(prefix), timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS, untilList: true });
        if (res && res.list) row = await hiding.findHideRow(item, signal);
        if (row) break;
      }
      // The list has no Dosya Türü column: when more than one row fits, none of them is pressed.
      if (row && row.ambiguous) {
        return { outcome: 'failed', error: 'Dosya Gizleme listesinde aynı mahkemede bu esas numarasıyla birden çok dava dosyası var ve liste dosya türünü göstermediği için hangisinin gizleneceği kesinleştirilemedi; hiçbiri gizlenmedi. Gizleme portalda elle yapılabilir' };
      }
      if (!row) return { outcome: 'notfound' };
      await bridge.nativeClick(row.button);
      const a = await this._answerPortal(job, signal, prefix);
      const told = this._answerResult(a);
      if (told) return told;
      // Confirmed, the portal hides the case and queries again: the case leaves the list.
      const gone = await hiding.waitHidden(item, signal);
      return { outcome: gone ? 'done' : 'notdone' };
    }

    /** One hidden case is shown again: its box ticked in Dosya Gizliliği Kaldırma, “Seçili Dosyaları Göster” pressed. */
    async _unhideOne(item, job, signal, prefix) {
      await this._openHiddenList(signal, prefix);
      await hiding.clearTicks(signal);
      const row = await hiding.findHiddenRow(item, signal);
      if (!row || !row.box) return { outcome: 'notfound' };
      // Only this case is chosen (a box the user ticked on the page is left out).
      if (!(await hiding.tickOnly(row))) return { outcome: 'failed', error: 'Dava dosyasının seçim kutusu işaretlenemedi.' };
      if (!(await hiding.pressShowHidden())) return { outcome: 'failed', error: 'Portalın “Seçili Dosyaları Göster” düğmesi bulunamadı.' };
      const a = await this._answerPortal(job, signal, prefix);
      const told = this._answerResult(a);
      if (told) return told;
      const gone = await hiding.waitShown(item, signal);
      if (!gone) return { outcome: 'notdone' };
      // The list as the portal shows it now (a case it lists in two rows leaves it in both).
      const rows = await hiding.readHiddenRows(signal).catch((err) => {
        if (err && err.name === 'AbortError') throw err;
        return null;
      });
      return { outcome: 'done', ...(rows ? { rows } : {}) };
    }

    /** Leads the page to Dosya Gizliliği Kaldırma and waits for its list. */
    async _openHiddenList(signal, prefix) {
      this.currentActionText = `${prefix}“Dosya Gizliliği Kaldırma” açılıyor...`;
      this._emitStateUpdate();
      await navigation.navigateToCase({ caseHash: null, query: portalQuery.hiddenListQuery(), signal, hooks: this._navigationHooks(prefix), timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS, untilForm: true });
      const shown = await hiding.waitHiddenList(signal);
      if (!shown) throw new Error('Gizli dava dosyaları listesi yüklenmedi.');
      await sleep(500, signal);
    }

    /** The hidden cases the portal lists ({ unit, no, type, opened }; the person's name is not read). */
    async _readHiddenFiles(signal, prefix) {
      await this._openHiddenList(signal, prefix);
      this.currentActionText = `${prefix}liste okunuyor...`;
      this._emitStateUpdate();
      return hiding.readHiddenRows(signal);
    }

    /**
     * End of a check: the cases neither their query nor their esas no found leave the watch,
     * told as no longer seen on the portal (whether one was hidden is not looked at, nor told).
     */
    async _endGoneCases() {
      const resp = await this._sendBgMessage(MSG.WATCH_GONE, {}).catch(() => null);
      if (!resp || !resp.ok) return 'stop';
      // Named on the card of this tab; the background wrote them into the log and kept them for the pages.
      this._removedNames = [...(this._removedNames || []), ...(resp.removed || []).map((x) => x.text)];
      return 'next';
    }

    /**
     * The way to a case asked for by “Eşitle” (MSG.SYNC_OPEN_STEP keeps it in the background over
     * the page reloads the portal's menu makes): on every page load, while it lasts, the case is
     * looked for with its query, then by its esas no; once open, the folder sync page is opened.
     */
    async _continueSyncOpen() {
      if (this.syncOpening || this.hideRunning || this._isRunActive() || this.queueRun || this.queueWaiting || this.watchRun) return false;
      const step = await this._sendBgMessage(MSG.SYNC_OPEN_STEP, { op: 'begin' }).catch(() => null);
      if (!step || !step.ok || !step.rec) return false;
      const rec = step.rec;
      this.syncOpening = true;
      this._ensureBackgroundPort();
      // The portal's menu links run "javascript:" addresses: clicked in the page's world.
      await Promise.race([bridge.prepare().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 10000))]);
      const queries = [rec.query, ...portalQuery.esasNoQueries(rec.query, rec.esas || null)];
      const controller = new AbortController();
      let lastErr = null;
      try {
        for (let i = 0; i < queries.length; i += 1) {
          try {
            await navigation.navigateToCase({
              caseHash: rec.caseHash,
              query: queries[i],
              signal: controller.signal,
              hooks: this._navigationHooks('Eşitleme için dava açılıyor: '),
              timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS
            });
            this.lastQuery = queries[i];
            lastErr = null;
            break;
          } catch (err) {
            lastErr = err;
            if (!err || err.code !== 'REFRESH_CASE_NOT_FOUND') break;
          }
        }
        this.currentActionText = '';
        if (lastErr) {
          const text = lastErr.code === 'REFRESH_CASE_NOT_FOUND'
            ? 'Dava portaldaki sorguda bulunamadı. Davayı UYAP’ta kendiniz açıp eklenti penceresindeki “Eşitle” ile eşitleyebilirsiniz.'
            : `Dava açılamadı: ${(lastErr && lastErr.message) || lastErr}`;
          this._log('warn', `Eşitleme için dava açılamadı: ${(lastErr && lastErr.message) || lastErr}`, { general: true });
          if (lastErr.code === 'SESSION_EXPIRED') await this._sessionOver();
          await this._sendBgMessage(MSG.SYNC_OPEN_STEP, { op: 'fail', error: text }).catch(() => null);
          return true;
        }
        await activateEvrakTab().catch(() => {});
        await this.refreshCurrentPageScan(false).catch(() => null);
        this._log('info', 'Eşitleme için dava açıldı; klasör eşitleme sayfası açılıyor.');
        await this._sendBgMessage(MSG.SYNC_OPEN_STEP, { op: 'done' }).catch(() => null);
        return true;
      } finally {
        this.syncOpening = false;
        this._closeBackgroundPortIfIdle();
        this._emitStateUpdate();
      }
    }

    /**
     * Before the first download of a case (no download history in this profile): in the chosen
     * folder the case folder, when it is there, is looked at as a folder sync would. When nothing is
     * out of place the missing documents are downloaded and those there are skipped (no " (1)"
     * copies, whatever "Daha önce indirilen evrakları atla" says); otherwise the run waits for the
     * user: look at it on the folder sync page, download anyway or give up. In Chrome's download
     * folder, which the extension cannot read, the user is told before the download and asked the
     * same. In a queue the queue waits at this case; giving up skips the case.
     */
    async _preDownloadCheck(items, signal) {
      const st = await this._sendBgMessage(MSG.CASE_RECORD_GET, { caseHash: this.caseHash }).catch(() => null);
      if (!st || !st.ok || st.hasHistory) return;
      const names = this._caseFolderNamesOf(items);
      if (!names) return;
      let folderFound = false;
      let ask = null;
      if (this.writeTarget) {
        await this._waitIfPausedOrAborted(signal);
        this.currentActionText = 'Bu dava için indirme geçmişi yok; seçilen klasör denetleniyor…';
        this._emitStateUpdate();
        const all = items.filter((it) => it && it.plannedStem && it.docHash);
        const resp = await this._askWriter({
          target: 'katip-writer',
          action: 'presence',
          key: this.writeTarget,
          rootFolderName: names.rootFolderName,
          caseFolderName: names.caseFolderName,
          entries: all.map((it) => ({ h: it.docHash, stem: it.plannedStem, g: String((!it.isAttachment && (it.globalNo || it.savedGlobalNo)) || '') })),
          wantOriginals: this._wantsOriginals(),
          preCheck: true
        }).catch(() => null);
        if (!resp || !resp.ok || !resp.check) {
          this._log('warn', `Seçilen klasör indirmeden önce denetlenemedi (${(resp && resp.error) || 'bilinmeyen hata'}); indirme olağan kurallarla sürüyor.`);
          return;
        }
        const c = resp.check;
        if (!c.exists) return;
        folderFound = true;
        const problems = [];
        if (c.foreign.length) problems.push(`${c.foreign.length} dosya bu davanın evrak listesiyle eşleşmiyor (başka bir klasör düzeniyle ya da başka ayarlarla indirilmiş, elle eklenmiş ya da başka bir davaya ait olabilir)`);
        if (c.broken.length) problems.push(`${c.broken.length} dosya boş ya da hatalı görünüyor`);
        if (c.duplicates.length) problems.push(`${c.duplicates.length} dosya aynı evrakın ikinci kopyası (“ (1)” gibi)`);
        if (c.sizes.length) problems.push(`${c.sizes.length} dosyanın boyutu klasördeki bütünlük raporunda yazandan farklı`);
        if (!problems.length) {
          // The folder is listed again with the run's usual check (which tells what it finds).
          this.forceSkipExisting = true;
          this._log('info', `Bu dava için indirme geçmişi yok; seçilen klasörde dava klasörü bulundu ve indirmeden önce tarandı: ${c.matched} dosya bu davanın evraklarıyla eşleşti, sorun görülmedi. Klasörde bulunan evraklar yeniden indirilmeyecek, eksikler indirilecek.`);
          return;
        }
        const samples = [...c.foreign, ...c.broken, ...c.duplicates, ...c.sizes].slice(0, 5);
        ask = {
          kind: 'folder',
          text: `Bu dava için Kâtip’te indirme geçmişi yok, ancak seçilen klasörde “${names.caseFolderName}” klasörü var. Klasör indirmeden önce tarandı: ${c.matched} dosya bu davanın evraklarıyla eşleşti; şunlar beklenenle uyuşmuyor:\n• ${problems.join('\n• ')}` +
            `${samples.length ? `\nÖrnek: ${samples.join(', ')}` : ''}\n\n` +
            'Eşitleme sayfasında klasör ayrıntılı incelenebilir. “Yine de indir” seçilirse klasörde bulunan evraklar yeniden indirilmez, eksikler indirilir; eşleşmeyen dosyalara dokunulmaz.',
          problems
        };
      } else {
        ask = {
          kind: 'downloads',
          text: `Bu dava için Kâtip’te indirme geçmişi yok. Dava daha önce Chrome indirme klasörüne (“${names.rootFolderName}\\${names.caseFolderName}”) indirildiyse eklenti oradaki dosyaları göremez: evraklar yeniden indirilir ve var olan dosyalar silinmez, yeni dosyalar “ (1)” gibi ekli adlarla ikinci kez kaydedilir.\n\n` +
            'Eşitleme sayfasında dava klasörü seçilerek önce karşılaştırma yapılabilir. Dava bu klasöre ilk kez indiriliyorsa “Yine de indir” seçilebilir.',
          problems: []
        };
      }
      const choice = await this._askPreCheck(ask, signal);
      if (choice === 'download') {
        if (folderFound) this.forceSkipExisting = true;
        this._log('info', ask.kind === 'folder'
          ? 'İndirme öncesi denetimde uyuşmayan dosyalar görüldü; kullanıcı “Yine de indir”i seçti. Klasörde bulunan evraklar yeniden indirilmeyecek, eşleşmeyen dosyalara dokunulmadı.'
          : 'Bu dava için indirme geçmişi yok; kullanıcı Chrome indirme klasörüne indirmeyi seçti.');
        return;
      }
      const stop = new Error('İndirme başlatılmadı.');
      stop.name = 'AbortError';
      if (choice === 'inspect') {
        await this._sendBgMessage(MSG.OPEN_INDEX_PAGE, { caseHash: this.caseHash, sync: true }).catch(() => null);
        stop.preCheckText = this.queueRun
          ? 'Dava kuyruğu durduruldu; klasör eşitleme sayfası açıldı. Kalan davalar kuyruk sayfasından sürdürülebilir.'
          : 'İndirme başlatılmadı; klasör eşitleme sayfası açıldı.';
        this._log('info', stop.preCheckText);
        if (this.queueRun) this.stopBatch();
        throw stop;
      }
      stop.preCheckText = this.queueRun ? 'Dava atlandı; kuyruk sürüyor.' : 'İndirme başlatılmadı.';
      this._log('info', this.queueRun ? 'İndirme öncesi denetim: dava atlandı.' : 'İndirme öncesi denetim: indirme başlatılmadı (Vazgeç).');
      if (this.queueRun) this._leaveQueueCase('skip');
      throw stop;
    }

    /** Asks the question of the check before the download (popup and the UYAP page). */
    _askPreCheck(ask, signal) {
      const inQueue = Boolean(this.queueRun);
      const buttons = [
        { id: 'inspect', label: inQueue ? 'Kuyruğu durdur, eşitleme sayfasında incele' : 'Eşitleme sayfasında incele' },
        { id: 'skip', label: inQueue ? 'Bu davayı atla' : 'Vazgeç' },
        { id: 'download', label: 'Yine de indir', primary: true }
      ];
      return new Promise((resolve) => {
        const done = (choice) => {
          if (!this.preCheckResolver) return;
          this.preCheckResolver = null;
          this.preCheck = null;
          if (this.watchNotice && this.watchNotice.open) this.watchNotice.cancel();
          if (this.runStatus === RUN_STATUS.AWAITING_DECISION) this.runStatus = RUN_STATUS.RUNNING;
          this.currentActionText = '';
          this._emitStateUpdate();
          resolve(choice);
        };
        this.preCheckResolver = done;
        this.preCheck = { kind: ask.kind, text: ask.text, buttons, queue: inQueue };
        this.runStatus = RUN_STATUS.AWAITING_DECISION;
        this.currentActionText = 'İndirme öncesi denetim: seçim bekleniyor.';
        this._emitStateUpdate();
        this._log('warn', ask.kind === 'folder'
          ? `İndirme öncesi denetim: seçilen klasördeki dava klasöründe beklenenle uyuşmayan dosyalar var (${ask.problems.join('; ')}); seçim bekleniyor.`
          : 'İndirme öncesi denetim: bu dava için indirme geçmişi yok ve indirme yeri Chrome indirme klasörü; seçim bekleniyor.');
        if (signal) signal.addEventListener('abort', () => done('skip'), { once: true });
        if (this.watchNotice) {
          this.watchNotice.show({ title: 'Kâtip: indirmeden önce', text: ask.text, buttons })
            .then((id) => { if (id && id !== 'cancel') done(id); })
            .catch(() => {});
        }
      });
    }

    resolvePreCheck(choice) {
      if (this.preCheckResolver && ['inspect', 'skip', 'download'].includes(choice)) this.preCheckResolver(choice);
      return this.getPublicState();
    }

    /** What the way to a case needs to know and tells while it runs. */
    _navigationHooks(prefix) {
      return {
        hashTitle: (title) => sha256Hex(buildCaseSignature(title)),
        onStep: (text) => {
          this.currentActionText = `${prefix}${text}...`;
          this._emitStateUpdate();
        }
      };
    }

    /**
     * Leads the reloaded page back to the case (navigation.navigateToCase) and opens its Evrak tab.
     * When that fails, the download pauses and the user is asked to open the case; “Devam et”
     * tries again from whatever page is shown then.
     */
    async _navigateBackToCase(record, signal) {
      const hooks = this._navigationHooks(record.refresh ? 'Oturum yenileniyor: ' : 'İndirme sürdürülüyor: ');
      for (;;) {
        await this._waitHere(record, signal);
        try {
          await navigation.navigateToCase({
            caseHash: record.caseHash,
            query: record.query,
            signal,
            hooks,
            timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS
          });
          let inspected = await inspectPortalStateSettled(signal);
          if (inspected.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
            await activateEvrakTab(signal);
            inspected = await inspectPortalStateSettled(signal);
          }
          if (inspected.portalStatus === PORTAL_STATUS.READY &&
            (await sha256Hex(buildCaseSignature(inspected.caseInfo.title))) === record.caseHash) {
            if (this.pauseReason) {
              this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '' }).catch(() => {});
            }
            return inspected;
          }
          const err = new Error(inspected.message || 'Dava dosyasının evrak listesi açılamadı.');
          err.code = 'REFRESH_NAV_FAILED';
          throw err;
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
          const expired = err && err.code === 'SESSION_EXPIRED';
          // In a queue the case is marked as not finished and the next one follows.
          this._logPageState('sayfa yenilendikten sonra dava açılamadı');
          if (this.queueRun && !expired) throw err;
          this._log('error', `Sayfa yenilendikten sonra dava dosyası açılamadı: ${err && err.message ? err.message : err}`);
          this.pauseBatch(
            expired
              ? `${err.message} UYAP’a yeniden giriş yapılıp dava dosyası açıldıktan sonra “Devam et” düğmesine basılmalıdır; indirme kaldığı yerden sürer.`
              : `${err && err.message ? err.message : 'Dava dosyası açılamadı.'} Dava dosyası elle açılıp “Devam et” düğmesine basılmalıdır; indirme kaldığı yerden sürer.`,
            expired ? 'SESSION_EXPIRED' : 'REFRESH_FAILED'
          );
          this.awayRecord = record;
          this.currentActionText = 'Sayfa yenilendikten sonra dava dosyası açılamadı; kullanıcı bekleniyor.';
          this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '!', color: '#dc2626' }).catch(() => {});
          this._emitStateUpdate();
        }
      }
    }

    /* ------------------------------------------------------------------------------------------
     * Queue of cases
     *
     * The user chooses cases on the queue page from the result list on screen. This page then works
     * through them: the page is reloaded before every case (nothing of the previous case's window is
     * left, and the session's time starts again), the case is found through its query as after a
     * session refresh, and it is downloaded like any other run. The record (case-queue.js) is kept
     * by the background; the case names are not in it.
     * ---------------------------------------------------------------------------------------- */

    _queueState() {
      const q = this.queue;
      if (!q) return null;
      return {
        state: q.state,
        mine: Boolean(this.queueIsMine),
        pauseReason: q.pauseReason,
        pauseText: q.pauseText,
        phase: q.phase,
        current: q.current,
        ...caseQueue.summaryOf(q)
      };
    }

    async _loadQueue() {
      const resp = await this._sendBgMessage(MSG.GET_QUEUE).catch(() => null);
      if (!resp || !resp.ok) return this.queue;
      this.queue = resp.queue || null;
      this.queueIsMine = Boolean(resp.queue && Number.isInteger(resp.tabId) && resp.queue.tabId === resp.tabId);
      return this.queue;
    }

    async _queueAction(action) {
      const resp = await this._sendBgMessage(MSG.QUEUE_ACTION, { action });
      if (resp && resp.ok) {
        this.queue = resp.queue || null;
        // (Cases may be added from another tab: the queue stays with the one that runs it.)
        if (action.type !== 'add') this.queueIsMine = true;
        this._emitStateUpdate();
      }
      return resp || { ok: false };
    }

    _withoutCaseName(text) {
      const title = (this.caseInfo && this.caseInfo.title) || '';
      const parts = title.split(/\s+-\s+/);
      return caseQueue.withoutCaseName(text, title ? [title, formatCaseFolderName(this.caseInfo), ...parts.slice(0, 2)] : []);
    }

    /** Whether a long-path choice may be asked now: in a queue only once the other cases are done. */
    _mayAskNaming() {
      return !this.queueRun || Boolean(this.queueRun.decision);
    }

    /** The result list on screen with every record its table holds (queue page). */
    // ---------- Hearings (Duruşma Sorgulama) ----------

    /**
     * A hearings run is led by the hearings page, one step at a time (MSG.HEARINGS_STEP): the page's
     * menu link loads the whole portal page again, which ends this script, so the run cannot live here.
     * While steps come, other work that would lead the page elsewhere is refused (a lease, renewed by
     * every step and ended by MSG.HEARINGS_STOP).
     */
    _hearingsRunning() {
      return Date.now() < (this.hearingLeaseUntil || 0);
    }

    /**
     * One step: { action: 'open' } leads the page to Duruşma Sorgulama; { action: 'query', from, to }
     * makes one query and reads its list. A failure is answered, not thrown: { failed, code, message }.
     */
    async hearingStep(message) {
      const action = String(message.action || '');
      if (action !== 'open' && action !== 'query') throw new Error('Geçersiz duruşma adımı.');
      if (!this._hearingsRunning()) {
        if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING || this.runStatus === RUN_STATUS.STOPPING || this.queueRun || this.queueWaiting || this.queueMergeWait) {
          throw new Error('Bu sekmede bir indirme ya da tarama sürüyor. Duruşmalar, o bittikten sonra sorgulanabilir.');
        }
      }
      const begins = !this._hearingsRunning();
      this.hearingLeaseUntil = Date.now() + HEARING_LEASE_MS;
      if (begins) this.hearingsStopped = false;
      this.hearingsEnded = false;
      // Told at every step: the lease goes on
      this._emitStateUpdate();
      if (this.hearingStepController) this.hearingStepController.abort();
      const controller = new AbortController();
      this.hearingStepController = controller;
      const { signal } = controller;
      // Waits in this tab are woken by the background, so a hidden UYAP tab is not slowed down.
      this._ensureBackgroundPort();
      try {
        await Promise.race([bridge.prepare().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 10000))]);
        if (action === 'open') {
          await portalHearings.openHearingPage({ signal });
          return { ready: true };
        }
        const res = await portalHearings.queryHearings({ from: String(message.from || ''), to: String(message.to || ''), signal });
        return { rows: res.rows, total: res.total, days: res.days, limitReached: res.limitReached, limit: caseList.LIST_LIMIT };
      } catch (err) {
        if (err && err.name === 'AbortError') return { failed: true, code: 'ABORTED', message: 'İşlem durduruldu.' };
        if (err && err.code === 'SESSION_EXPIRED') await this._sessionOver();
        return { failed: true, code: (err && err.code) || '', message: (err && err.message) || String(err) };
      } finally {
        if (this.hearingStepController === controller) this.hearingStepController = null;
        this.hearingLeaseUntil = Date.now() + HEARING_LEASE_MS;
      }
    }

    /** The step under way is stopped; with end, the run is over and other work is allowed again. */
    stopHearings(message) {
      if (this.hearingStepController) this.hearingStepController.abort();
      if (message && message.end) {
        this.hearingLeaseUntil = 0;
        this.hearingsEnded = true;
        this._emitStateUpdate();
      } else this.hearingsStopped = true;
      return { stopped: true };
    }

    /** Lines of the hearings page for the log of this tab. */
    hearingLog(message) {
      const entries = Array.isArray(message.entries) ? message.entries.slice(0, 50) : [];
      for (const e of entries) {
        const level = ['info', 'warn', 'error'].includes(e && e.level) ? e.level : 'info';
        this._log(level, String((e && e.text) || '').slice(0, 1000), { general: true });
      }
      return { logged: entries.length };
    }

    async readCaseList() {
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) throw new Error('İndirme ya da tarama sürerken dava listesi okunamaz.');
      const list = caseList.visibleCaseList();
      if (!list) {
        caseList.reportUnknownList();
        throw new Error('UYAP sekmesinde dava listesi görünmüyor. Sol menüden “Dosya Sorgulama” (ya da “Danıştay Dosya Sorgulama”) açılıp sorgu yapılmalı, liste göründükten sonra yeniden denenmelidir.');
      }
      const query = this.lastQuery && this.lastQuery.menu === list.menu ? this.lastQuery : portalQuery.readVisibleQueryForm();
      if (!query) throw new Error('Dava listesinin hangi sorguyla açıldığı anlaşılamadı. Sorgu yeniden yapılmalıdır.');
      await bridge.prepare().catch(() => {});
      // A list as long as the portal's limit: the known pagers are tried (caseList.readBeyondLimit).
      const beyond = await caseList.readBeyondLimit(await caseList.readAllRows(list));
      const rows = beyond.rows;
      const hashed = (await this._hashListRows(rows)).map((r) => ({ ...r, folder: formatCaseFolderName({ title: r.title }) }));
      return {
        query,
        menu: list.menu,
        rows: hashed,
        listed: rows.length,
        total: list.total,
        more: beyond.more
      };
    }

    async startQueue(cases, queries, { onlyNew = false } = {}) {
      const qs = Array.isArray(queries) ? queries : [];
      if (!qs.length || !qs.every((q) => portalQuery.isValidQuery(q))) throw new Error('Dava listesinin sorgu bilgisi okunamadı; liste yeniden okunmalıdır.');
      // One queue at a time: more cases go to the end of the one under way (it keeps its settings)
      const now = await this._loadQueue();
      if (caseQueue.isActive(now)) {
        const added = await this._queueAction({ type: 'add', cases, queries: qs, onlyNew: onlyNew === true });
        if (!added.ok) throw new Error('Seçilen davalar zaten kuyrukta bekliyor.');
        const n = added.queue.cases.filter((c) => !caseQueue.isFinal(c.status)).length - now.cases.filter((c) => !caseQueue.isFinal(c.status)).length;
        const text = `${n > 0 ? `${n} dava` : 'Seçilen davalar'} ${now.state === caseQueue.QUEUE_STATE.PAUSED ? 'duraklatılmış' : 'süren'} dava kuyruğunun sonuna eklendi.`;
        this._log('info', text, { general: true });
        return { ...this.getPublicState(), told: text };
      }
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) throw new Error('Bu sekmede bir indirme ya da tarama sürüyor; bitince yeniden denenmelidir.');
      const writeTarget = await this._resolveWriteTarget('');
      // The queue keeps the settings as they are stored now, to its end.
      await this._loadInitialSettings();
      const resp = await this._queueAction({ type: 'start', cases, queries: qs, settings: { ...this.settings }, writeTarget, onlyNew: onlyNew === true });
      if (!resp.ok) {
        throw new Error(resp.queue && caseQueue.isActive(resp.queue)
          ? 'Sürmekte olan bir dava kuyruğu var. Yeni kuyruk, o bittikten ya da durdurulduktan sonra başlatılabilir.'
          : 'Dava kuyruğu başlatılamadı.');
      }
      this._log('info', `Dava kuyruğu başlatıldı (${resp.queue.cases.length} dava${resp.queue.onlyNew ? '; yalnızca son indirmeden bu yana eklenen evraklar' : ''}).`, { general: true });
      this._runInBackground(() => this._reloadForQueue());
      return this.getPublicState();
    }

    /** “Devam et” of the queue: the run paused in this page goes on, else the next case is opened. */
    async resumeQueue() {
      if (this.runStatus === RUN_STATUS.PAUSED && (this.queueRun || this.queueWaiting)) return this.resumeBatch();
      if (this.queueMergeWait) {
        await this._queueAction({ type: 'resume' });
        return this.getPublicState();
      }
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) throw new Error('Bu sekmede bir indirme ya da tarama sürüyor.');
      await this._resolveWriteTarget('');
      const resp = await this._queueAction({ type: 'resume' });
      if (!resp.ok) throw new Error('Sürdürülecek dava kuyruğu bulunamadı.');
      this._afterQueueWake(resp.queue);
      return this.getPublicState();
    }

    async retryQueueCases(hs) {
      const busy = this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING;
      if (busy && !(this.queueRun || this.queueWaiting)) throw new Error('Bu sekmede bir indirme ya da tarama sürüyor.');
      if (!busy) await this._resolveWriteTarget('');
      const was = await this._loadQueue();
      const resp = await this._queueAction({ type: 'retry', hs });
      if (!resp.ok) throw new Error('Yeniden denenecek dava bulunamadı.');
      // A queue that runs takes them in its course (it may have given way to another work in this tab)
      if (!busy && !(was && was.state === caseQueue.QUEUE_STATE.RUNNING)) this._afterQueueWake(resp.queue);
      return this.getPublicState();
    }

    _afterQueueWake(q) {
      this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '' }).catch(() => {});
      if (q.state !== caseQueue.QUEUE_STATE.RUNNING) return;
      this._runInBackground(() => (q.phase === 'merge' ? this._waitForQueueMerge() : this._reloadForQueue()));
    }

    /** Work that goes on after the message was answered. */
    _runInBackground(fn) {
      this.queueWaiting = true;
      Promise.resolve().then(fn).catch((err) => {
        if (!err || err.name !== 'AbortError') this._log('error', `Dava kuyruğu: ${(err && err.message) || err}`, { general: true });
      }).finally(() => {
        this.queueWaiting = false;
        this._emitStateUpdate();
      });
    }

    /** Skips the case under way (“skip”) or puts it at the end of the queue (“defer”). */
    async leaveQueueCase(how, stay = false) {
      if (!this.queueRun || !this._isRunActive()) throw new Error('Şu anda indirilen bir kuyruk davası yok.');
      this._leaveQueueCase(how === 'defer' ? 'defer' : 'skip', stay);
      return this.getPublicState();
    }

    /** stay: a queue the user has paused stays paused (its case is only taken out). */
    _leaveQueueCase(action, stay = false) {
      if (!this.queueRun) return;
      this.queueRun.action = action;
      if (this.runStatus === RUN_STATUS.PAUSED && !stay) this._queueAction({ type: 'resume' }).catch(() => {});
      this._log('info', action === 'skip' ? 'Dava atlandı.' : action === 'defer' ? 'Dava kuyruğun sonuna bırakıldı.' : 'Dava yeniden açılacak.');
      this._abortRun();
    }

    _beginQueueWork(text) {
      this.abortController = new AbortController();
      this.runStatus = RUN_STATUS.RUNNING;
      this.pauseReason = '';
      this.warningBanner = '';
      this.lastError = '';
      this.currentActionText = text;
      this._ensureBackgroundPort();
      this._emitStateUpdate();
      return this.abortController.signal;
    }

    _endQueueWork(status, text) {
      this.runStatus = status;
      this.currentActionText = text;
      this.abortController = null;
      this._closeBackgroundPortIfIdle();
      this._emitStateUpdate();
    }

    /** Reloads the page; the reloaded page opens the next case (_continueQueue). */
    async _reloadForQueue() {
      const signal = this._beginQueueWork('Dava kuyruğu: sıradaki davaya geçiliyor; sayfa yenileniyor...');
      await this._sendBgMessage(MSG.QUEUE_RELOAD).catch(() => null);
      await sleep(30000, signal);
      // Reached only when the page was not reloaded.
      this._endQueueWork(RUN_STATUS.ERROR, 'Sayfa yenilenemediği için dava kuyruğu duraklatıldı.');
      await this._pauseQueue(caseQueue.PAUSE.RELOAD, 'Sayfa yenilenemediği için kuyruk duraklatıldı.');
    }

    async _pauseQueue(reason, text) {
      await this._queueAction({ type: 'pause', reason, text: this._withoutCaseName(text) });
      this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '!', color: '#dc2626' }).catch(() => {});
      this._log('warn', text);
    }

    /** On load: the queue this tab runs goes on with its next case (or waits for the merge page). */
    async _continueQueue() {
      if (this._isRunActive() || this.queueRun || this.queueWaiting) return;
      const q = await this._loadQueue();
      if (!q || !this.queueIsMine || q.state !== caseQueue.QUEUE_STATE.RUNNING) return;
      if (!isAgreementAccepted(await readAgreementRecord())) return;
      this.queueWaiting = true;
      try {
        if (q.phase === 'merge') await this._waitForQueueMerge();
        else await this._runNextQueueCase(q);
      } catch (err) {
        if (!err || err.name !== 'AbortError') throw err;
      } finally {
        this.queueWaiting = false;
        this._emitStateUpdate();
      }
    }

    /** After the page was loaded again in the middle of a queue's case: the run belongs to that case. */
    async _attachQueueRun(caseHash, paused = false) {
      const q = await this._loadQueue();
      if (!q || !this.queueIsMine || !caseQueue.isActive(q) || q.current !== caseHash) return null;
      if (q.state === caseQueue.QUEUE_STATE.PAUSED && !paused) await this._queueAction({ type: 'resume' });
      const c = caseQueue.findCase(q, caseHash);
      // (opened: its window is open again only once the run was gone on with)
      this.queueRun = { h: caseHash, action: '', decision: Boolean(c && c.decision), merge: false, opened: !paused };
      return this.queueRun;
    }

    async _runNextQueueCase(q) {
      const c = caseQueue.nextCase(q);
      if (!c) return;
      if (c.status === caseQueue.CASE_STATUS.RUNNING && c.tries >= caseQueue.MAX_TRIES) {
        const resp = await this._queueAction({ type: 'end', h: c.h, outcome: caseQueue.CASE_STATUS.FAILED, partial: true, error: 'Sayfa bu davanın indirilmesi sırasında birkaç kez yeniden yüklendi.' });
        await this._advanceQueue(resp.queue);
        return;
      }
      const began = await this._queueAction({ type: 'begin', h: c.h });
      if (!began.ok) return;
      const place = caseQueue.summaryOf(began.queue);
      const query = q.queries[c.q];
      this.settings = sanitizeSettings(q.settings);
      this.queueRun = { h: c.h, action: '', decision: Boolean(c.decision), merge: false, opened: false };
      this.caseInfo = null;
      this.caseHash = '';
      this._resetSessionStateForNewCase();
      const prefix = `Dava ${place.index} / ${place.total}: `;
      const signal = this._beginQueueWork(`${prefix}sayfanın yüklenmesi bekleniyor...`);
      let problem = null;
      try {
        const target = await this._resolveWriteTarget('');
        if (q.writeTarget && !target) {
          const err = new Error('Kuyruğun başlatıldığı indirme klasörü artık seçili değil.');
          err.code = 'FOLDER_CHANGED';
          throw err;
        }
        this.writeTarget = target;
        // Originals an earlier case could not write into the folder (permission) are written now.
        await this._flushOwnHeld();
        await bridge.prepare();
        await navigation.navigateToCase({
          caseHash: c.h,
          query,
          signal,
          hooks: this._navigationHooks(prefix),
          timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS
        });
        await this._waitIfPausedOrAborted(signal);
        this.queueRun.opened = true;
        this.lastQuery = query;
        this.runStatus = RUN_STATUS.IDLE;
      } catch (err) {
        problem = err || new Error('Dava dosyası açılamadı.');
      }
      if (!problem) {
        // A queue of the watch (“Yenileri indir”) downloads the documents new since the last download.
        await this.startBatch(null, { onlyNew: (typeof c.onlyNew === 'boolean' ? c.onlyNew : q.onlyNew) === true });
      } else if (problem.name !== 'AbortError') {
        this.lastError = problem.message || String(problem);
        this.lastErrorCode = problem.code || '';
        this.runStatus = RUN_STATUS.ERROR;
        this._log('error', `Dava dosyası açılamadı: ${this.lastError}`);
        this._logPageState('dava açılamadı');
      }
      await this._finishQueueCase();
    }

    /**
     * Originals this tab still has waiting for a merged PDF are written into their folder, except
     * those of the cases the queue will come back to: their merged PDF is still to be made, and
     * written now they would stay next to it.
     * @param {{ release?: string, all?: boolean }} [which] release: a case that has just ended; all:
     *   the queue was stopped
     */
    async _flushOwnHeld(which = {}) {
      if (!this.writeTarget) return;
      const resp = await this._sendBgMessage(MSG.FLUSH_HELD, { own: true, ...which }).catch(() => null);
      const failed = resp && Array.isArray(resp.failed) ? resp.failed.length : 0;
      if (resp && resp.written) this._log('info', `Birleşik PDF’i oluşturulamayan evrakların ${resp.written} özgün dosyası klasöre yazıldı.`);
      if (failed) this._log('warn', `Birleşik PDF bekleyen ${failed} özgün dosya klasöre yazılamadı; tarayıcıdaki eklenti alanında bekliyor ve yeniden yazılacak.`);
    }

    /** Notes how the case ended and goes on with the queue. */
    async _finishQueueCase() {
      const run = this.queueRun;
      if (!run) return;
      const S = caseQueue.CASE_STATUS;
      const p = this.progress;
      const counts = {
        total: p.total,
        downloaded: p.completed,
        skipped: p.skipped,
        failed: p.failed,
        unreadAttachments: this.lastRunItems ? this._attachmentGaps(this.lastRunItems).notRead.length : 0,
        approvals: this.archiveApprovals.length,
        indexFailed: this.finishSummary && this.finishSummary.outputs && this.finishSummary.outputs.index === 'failed' ? 1 : 0,
        bytes: this.runBytes
      };
      const started = p.completed + p.skipped + p.failed > 0;
      const action = { type: 'end', h: run.h, counts, merge: run.merge };
      let pause = null;
      this._reportQueueCase(run.h);

      if (run.action === 'stop') {
        this.queueRun = null;
        await this._flushOwnHeld({ all: true });
        this._saveCaseLog();
        await this._loadInitialSettings();
        await this._loadQueue();
        this.currentActionText = 'Dava kuyruğu durduruldu. Kalan davalar kuyruk sayfasından sürdürülebilir.';
        this._emitStateUpdate();
        return;
      }
      if (run.action === 'skip') Object.assign(action, { outcome: S.SKIPPED, partial: started });
      else if (run.action === 'defer') Object.assign(action, { outcome: S.WAITING, toEnd: true, partial: started });
      else if (run.action === 'restart') Object.assign(action, { outcome: S.WAITING, partial: started });
      else if (this.runStatus === RUN_STATUS.COMPLETED) action.outcome = S.DONE;
      else if (this.runStatus === RUN_STATUS.COMPLETED_WITH_ERRORS) action.outcome = S.PARTIAL;
      else {
        const code = this.lastErrorCode;
        if (code === 'NAMING_DECISION_REQUIRED') action.outcome = S.DECISION;
        else if (code === PORTAL_STATUS.EMPTY_CASE) action.outcome = S.EMPTY;
        else if (code === PORTAL_STATUS.EVRAK_TAB_NOT_SHOWN) action.outcome = S.HIDDEN;
        else if (code === 'SESSION_EXPIRED') {
          Object.assign(action, { outcome: S.WAITING, partial: started });
          pause = [caseQueue.PAUSE.SESSION, 'UYAP oturumu sona ermiş. Yeniden giriş yapılıp kuyruk sürdürülmelidir.'];
        } else if (/^(FOLDER|LOCATION)_/.test(code)) {
          Object.assign(action, { outcome: S.WAITING, partial: started });
          pause = [caseQueue.PAUSE.FOLDER, this.lastError];
        } else {
          Object.assign(action, { outcome: S.FAILED, error: this._withoutCaseName(this.lastError), partial: started });
        }
      }
      // Paused before the case is put back, so that nothing starts meanwhile.
      if (pause) await this._pauseQueue(pause[0], pause[1]);
      // A case that could not be opened or downloaded is tried once more at the end (case-queue.js).
      const record = action.outcome === S.FAILED ? caseQueue.findCase(await this._loadQueue(), run.h) : null;
      const triedAgain = Boolean(record) && (Number(record.retried) || 0) < caseQueue.AUTO_RETRIES;
      if (triedAgain) this._log('warn', 'Dava kuyruğun sonuna alındı; sayfa yenilendikten sonra bir kez daha denenecek.');
      const comesBack = action.outcome === S.WAITING || action.outcome === S.DECISION || triedAgain;
      if (!run.merge) await this._flushOwnHeld(comesBack ? {} : { release: run.h });
      this._saveCaseLog();
      const resp = await this._queueAction(action);
      this.queueRun = null;
      await this._advanceQueue(resp.queue);
    }

    /** What could not be saved, told to the queue page if it is open (shown there, stored nowhere). */
    _reportQueueCase(h) {
      const failed = this.failedItems.slice(0, 200).map((f) => ({
        label: f.isAttachment && f.parentLabel ? `${f.parentLabel} › ${f.label}` : f.label,
        error: f.error || 'İndirme başarısız'
      }));
      const notes = this.fullLog
        .filter((l) => l.level === 'warn' || l.level === 'error')
        .slice(-100)
        .map((l) => ({ ts: l.ts, level: l.level, text: l.text }));
      try {
        chrome.runtime
          .sendMessage({ type: MSG.QUEUE_CASE_REPORT, h, title: (this.caseInfo && this.caseInfo.title) || '', failed, notes })
          .catch(() => {});
      } catch {
        // No page is listening
      }
    }

    async _advanceQueue(q) {
      const QS = caseQueue.QUEUE_STATE;
      if (!q) return;
      if (q.state === QS.RUNNING && q.phase === 'merge') {
        await this._waitForQueueMerge();
        return;
      }
      if (q.state === QS.RUNNING && caseQueue.nextCase(q)) {
        await this._reloadForQueue();
        return;
      }
      if (q.state === QS.DONE) {
        const sum = caseQueue.summaryOf(q);
        const bad = sum.failed + sum.partial + sum.hidden;
        this._sendBgMessage(MSG.SET_BADGE_STATE, bad ? { text: '!', color: '#dc2626' } : { text: '✓', color: '#15803d' }).catch(() => {});
        this._log(bad ? 'warn' : 'ok', [
          `Dava kuyruğu bitti: ${sum.total} davadan ${sum.done + sum.empty} tanesi tamamlandı`,
          sum.partial ? `${sum.partial} tanesinde indirilemeyen evrak var` : '',
          sum.hidden ? `${sum.hidden} tanesinin evraklarını UYAP göstermiyor` : '',
          sum.failed ? `${sum.failed} tanesi açılamadı` : '',
          sum.skipped ? `${sum.skipped} tanesi atlandı` : ''
        ].filter(Boolean).join(', ') + '.', { general: true });
        // The settings the user may have changed meanwhile apply from now on.
        await this._loadInitialSettings();
      } else if (q.state === QS.PAUSED && q.pauseReason === caseQueue.PAUSE.STREAK) {
        this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '!', color: '#dc2626' }).catch(() => {});
        this._log('warn', q.pauseText, { general: true });
      }
      this._emitStateUpdate();
    }

    /**
     * Waits until the case's merge page has finished (or was closed); then the originals it left are
     * written and the queue goes on. A long merge does not let the session end: the page is
     * reloaded on the way once the merge page has what it needs.
     */
    async _waitForQueueMerge() {
      const reloadedHere = this.runStatus === RUN_STATUS.IDLE;
      const before = reloadedHere ? RUN_STATUS.COMPLETED : this.runStatus;
      const signal = this._beginQueueWork('Dava kuyruğu: birleşik PDF sayfasının işini bitirmesi bekleniyor...');
      this.queueMergeWait = true;
      this.mergeWaitReloaded = reloadedHere;
      let ended = null;
      try {
        while (!ended) {
          await this._waitIfPausedOrAborted(signal);
          const q = await this._loadQueue();
          if (q && q.state === caseQueue.QUEUE_STATE.PAUSED) {
            await sleep(1500, signal);
            continue;
          }
          if (!q || q.phase !== 'merge') {
            ended = q || { state: caseQueue.QUEUE_STATE.STOPPED };
            break;
          }
          if (this.settings.pageRefresh && (this.mergeJobTaken || reloadedHere) &&
            Date.now() - performance.timeOrigin >= this._refreshIntervalMs()) {
            this.currentActionText = 'Dava kuyruğu: birleşik PDF beklenirken sayfa yenileme ayarı gereği sayfa yenileniyor...';
            this._emitStateUpdate();
            await this._sendBgMessage(MSG.QUEUE_RELOAD).catch(() => null);
            await sleep(30000, signal);
          }
          await sleep(1500, signal);
        }
      } finally {
        this.queueMergeWait = false;
      }
      await this._flushOwnHeld();
      this._endQueueWork(before, ended.state === caseQueue.QUEUE_STATE.DONE ? 'Dava kuyruğu bitti.' : '');
      await this._advanceQueue(ended);
    }

    /* ------------------------------------------------------------------------------------------
     * Watching cases for new documents
     *
     * The list of watched cases and the check under way are kept by the background
     * (shared/case-watch.js). Nothing starts by itself: at the start of a UYAP session (its first
     * logged-in portal page) this page asks whether the due cases are to be checked now. A check
     * reloads the page once, then opens its cases one after another through their queries, as a
     * queue does (a case no longer listed is looked up once by its esas no), reads every page of each
     * case's list without opening “Ekleri Göster” links, and notes how many documents are new since
     * the case's last download (KNOWN_DOCS; a case without that record takes the list read now as
     * its baseline). The portal's menu reloads the page; the reloaded page goes on with the check.
     * ---------------------------------------------------------------------------------------- */

    async _watchState() {
      const resp = await this._sendBgMessage(MSG.GET_WATCH).catch(() => null);
      return resp && resp.ok ? resp : null;
    }

    async _watchAction(action) {
      const resp = await this._sendBgMessage(MSG.WATCH_ACTION, { action }).catch(() => null);
      return resp || { ok: false };
    }

    /** Work in this tab that a check must not break into. */
    _watchBusy() {
      return this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING || this.runStatus === RUN_STATUS.STOPPING ||
        Boolean(this.queueRun || this.queueWaiting || this.queueMergeWait || this.watchRun || this.namingDecision || this.hideRunning) ||
        this._hearingsRunning();
    }

    /**
     * On load: a check under way in this tab goes on. Otherwise a logged-in portal page is reported
     * to the background, which says whether it starts a UYAP session in which the user is to be
     * asked about the due cases; the login or error page tells that the session has ended.
     */
    async _continueWatch({ mayRun = true } = {}) {
      const told = this._tellLoggedIn().catch(() => {});
      const st = await this._watchState();
      // (Not when another work has the turn: its page load is not this check's.)
      if (st && st.run && st.run.tabId === st.tabId && !(st.run.away && !mayRun && !(await this._lineBusy()))) {
        if (!mayRun) return;
        if (!isAgreementAccepted(await readAgreementRecord())) return;
        await this._runWatchCheck(st.run.id);
        return;
      }
      if (pageState.isSessionEndedPage()) {
        this._sendBgMessage(MSG.WATCH_PORTAL, { ended: true }).catch(() => {});
        return;
      }
      // The menu of a logged-in page may be drawn a moment after the page has loaded.
      const until = Date.now() + 10000;
      while (!portalQuery.isMenuShown() && Date.now() < until) await sleep(500);
      if (!portalQuery.isMenuShown()) return;
      await told;
      const idle = await this._watchIdle();
      // The line stopped when the session ended or the tab left the portal: offered to go on, only by the user.
      if (idle && (await this._askLineAfterLogin())) return;
      const answer = await this._sendBgMessage(MSG.WATCH_PORTAL, { idle }).catch(() => null);
      if (answer && answer.ask && Array.isArray(answer.due) && (answer.due.length || answer.listDue)) {
        this._askWatchCheck(answer.due, answer.listDue === true).catch((err) => this._log('error', `Dava takibi: ${(err && err.message) || err}`, { general: true }));
      }
    }

    /** Logged in: the line may be asked about, and a run the user had paused, put away as the session ended, gets this page back. */
    async _tellLoggedIn() {
      for (const until = Date.now() + 10000; !portalQuery.isMenuShown() && Date.now() < until;) await sleep(500);
      if (portalQuery.isMenuShown() && !pageState.isSessionEndedPage()) await this._sendBgMessage(MSG.WORK_RELEASE, { login: true });
    }

    /**
     * Whether this page may ask about what fell due. While a work goes on or waits (in whichever UYAP tab)
     * nothing is asked, and the question is not spent either (the background marks it as asked when it
     * answers “ask”): a check that begins by itself never goes before what the user asked for.
     */
    async _watchIdle() {
      return !this._watchBusy() && isAgreementAccepted(await readAgreementRecord()) && !(await this._lineBusy());
    }

    /**
     * The time of day of the watch came while this tab is open: a logged-in page that is free
     * asks once about what fell due (when it is looked at); nothing starts by itself.
     */
    async _watchTimeCame() {
      // (Another question of Kâtip on this page, that of a paused queue, is not taken away: asked at a later load.)
      if (this.watchAsking || this.lineAsking || this.watchNotice.open || pageState.isSessionEndedPage() || !portalQuery.isMenuShown()) return;
      const st = await this._watchState();
      if (st && st.run) return;
      const idle = await this._watchIdle();
      const answer = await this._sendBgMessage(MSG.WATCH_PORTAL, { idle, timed: true }).catch(() => null);
      if (answer && answer.ask && Array.isArray(answer.due) && (answer.due.length || answer.listDue)) {
        this._askWatchCheck(answer.due, answer.listDue === true).catch((err) => this._log('error', `Dava takibi: ${(err && err.message) || err}`, { general: true }));
      }
    }

    /**
     * The user is logged in again after the line of works stopped (the session ended, the tab left the portal
     * or was closed): nothing of it goes on by itself; the page asks once for all of it (“Sürdür”; “Sonra”:
     * not asked again until the line stops anew). True when the question was shown.
     */
    async _askLineAfterLogin() {
      if (this.lineAsking) return true;
      const heldNow = async () => {
        const line = await this._sendBgMessage(MSG.PORTAL_BUSY).catch(() => null);
        return line && line.ok && line.held && line.held.count ? line.held : null;
      };
      if (!(await heldNow())) return false;
      // (Not _runInBackground: an unanswered question does not keep the page from other works.)
      const asking = async () => {
        await this._whenVisible();
        // Looked at later: answered on another page meanwhile, or fewer works are left
        const held = await heldNow();
        if (!held) return;
        const choice = await this.watchNotice.show({
          title: 'Kâtip: iş sırası',
          text: held.text,
          buttons: [
            { id: 'later', label: 'Sonra' },
            { id: 'go', label: 'Sürdür', primary: true }
          ]
        });
        if (choice === 'later') await this._sendBgMessage(MSG.WORK_RELEASE, { later: true });
        if (choice !== 'go') return;
        if (!(await ns.pageRefreshUi.beforeLongRun(this.watchNotice).catch(() => false))) return;
        // The background gives the turns: one work goes on at a time, in the tab it was in
        const resp = await this._sendBgMessage(MSG.WORK_RELEASE);
        if (resp && resp.ok) return;
        const text = (resp && resp.error) || 'İş sırası sürdürülemedi: Kâtip’in arka planından yanıt alınamadı.';
        this._log('error', text, { general: true });
        await this._tellOnNotice(text);
      };
      this.lineAsking = true;
      asking().catch((err) => { if (!err || err.name !== 'AbortError') this._log('error', `İş sırası: ${(err && err.message) || err}`, { general: true }); })
        .finally(() => { this.lineAsking = false; });
      return true;
    }

    /** The line has become free after this page was loaded: it asks now, unless it is logged out or asks something already. */
    async _offerLine() {
      if (this.watchAsking || this.watchNotice.open || pageState.isSessionEndedPage() || !portalQuery.isMenuShown()) return;
      // (The page of the work that has just ended may need a moment to be let go.)
      for (let i = 0; i < 10; i += 1) {
        if (i) await sleep(500);
        if (this.watchAsking || this.watchNotice.open) return;
        if (await this._watchIdle()) return void (await this._askLineAfterLogin());
      }
    }

    /** What became of the answer to a question of this page, where the question was. */
    _tellOnNotice(text) {
      return this.watchNotice.show({ title: 'Kâtip', text, buttons: [{ id: 'ok', label: 'Tamam', primary: true }] });
    }

    /** Resolves when the tab is looked at (a hidden tab asks its question then). */
    _whenVisible() {
      if (!document.hidden) return Promise.resolve();
      return new Promise((resolve) => {
        const listening = new AbortController();
        document.addEventListener('visibilitychange', () => {
          if (document.hidden) return;
          listening.abort();
          resolve();
        }, { signal: listening.signal });
      });
    }

    /** The question at the start of a UYAP session: the due cases are checked only when the user says so. */
    async _askWatchCheck(due, listDue = false) {
      if (this.watchAsking) return;
      this.watchAsking = true;
      try {
        await this._whenVisible();
        if (this._watchBusy()) {
          // Never shown: not spent for this UYAP session either, a later page load asks
          await this._sendBgMessage(MSG.WATCH_PORTAL, { unasked: true }).catch(() => null);
          return;
        }
        // (A work begun meanwhile, in whichever tab: the question is shown all the same — unseen, it would be
        // spent for this UYAP session — and “Şimdi denetle” waits in the line.)
        const n = due.length;
        const minutes = Math.max(1, Math.round((n * 25 + (listDue ? 60 : 0)) / 60));
        const what = [n ? `takip süresi dolan ${n} dava` : '', listDue ? 'yenileme süresi dolan dava listesi' : ''].filter(Boolean).join(' ve ');
        const steps = [listDue ? 'seçilen her yargı türü için dava listesi sorgulanır' : '', n ? 'davalar sorgularıyla sırayla açılır ve evrak listeleri okunur' : ''].filter(Boolean).join(', ');
        const choice = await this.watchNotice.show({
          title: 'Kâtip: dava takibi',
          text: `${what.replace(/^./, (x) => x.toLocaleUpperCase('tr-TR'))} var. Denetimde sayfa bir kez yenilenir, ${steps} (yaklaşık ${minutes} dakika). Bu sırada portalda işlem yapılmamalıdır.`,
          buttons: [
            { id: 'later', label: 'Sonra' },
            { id: 'skip', label: 'Bu seferlik atla' },
            { id: 'go', label: 'Şimdi denetle', primary: true }
          ]
        });
        if (choice === 'go') {
          if (!(await ns.pageRefreshUi.beforeLongRun(this.watchNotice).catch(() => false))) return;
          // The answer may have come long after the question
          const text = await this._inTurn({ type: MSG.WATCH_CHECK, hs: due, list: listDue }, () => this.startWatchCheck(due, { list: listDue }))
            .then((got) => (got.queued ? got.queued.text : ''))
            .catch((err) => {
              const why = `Denetim başlatılamadı: ${(err && err.message) || err}`;
              this._log('warn', `Dava takibi: ${why}`, { general: true });
              return why;
            });
          if (text) await this._tellOnNotice(text);
        } else if (choice === 'skip') {
          if (n) await this._watchAction({ type: 'skip', hs: due });
          if (listDue) await this._sendBgMessage(MSG.CASE_LIST_ACTION, { action: { type: 'skip' } }).catch(() => null);
          this._log('info', `Dava takibi: ${what} için denetim bu seferlik atlandı; sonraki denetim bir dönem sonra, takip saatinde.`, { general: true });
        } else if (choice === 'later') {
          this._log('info', 'Dava takibi: süresi dolan davaların denetimi sonraya bırakıldı. Denetim, takip sayfasından ya da eklenti penceresinden başlatılabilir.', { general: true });
        }
      } finally {
        this.watchAsking = false;
      }
    }

    /**
     * Starts a check in this tab: the given cases, else the due ones, else every watched case. The
     * page is reloaded; the reloaded page makes the check.
     */
    /**
     * list: 'only' — only the list of cases is read (“Listeyi yenile”, “Tüm davaların listesini al”);
     * true / false — read it with the cases or not; null — read it when it is due.
     */
    async startWatchCheck(hs, { list = null, types = null } = {}) {
      if (this._watchBusy()) {
        throw new Error('Bu sekmede bir indirme, tarama, dava kuyruğu ya da duruşma sorgusu sürüyor; bittikten sonra yeniden denenmelidir.');
      }
      if (pageState.isSessionEndedPage()) throw new Error('UYAP oturumu açık değil; portala giriş yapıldıktan sonra yeniden denenmelidir.');
      const st = await this._watchState();
      if (!st) throw new Error('Takip bilgisi okunamadı.');
      if (st.run && !st.run.away) throw new Error('Bir takip denetimi zaten sürüyor.');
      const listOnly = list === 'only';
      const readList = listOnly || list === true || (list === null && st.listDue === true);
      let cases = [];
      if (!listOnly && st.watch) {
        cases = Array.isArray(hs) && hs.length ? hs : st.due;
        if (!cases.length && !readList) cases = st.watch.cases.map((c) => c.h);
      }
      if (!cases.length && !readList) throw new Error('Takip edilen dava yok.');
      // “Hepsi”: the kinds are told once the Dosya Sorgulama form is on screen (listKeys)
      // types: chosen for this reading only (all ticked: as “Hepsi”)
      const own = Array.isArray(types) ? caseWatch.cleanTypes(types) : null;
      const listKeys = readList ? (Array.isArray(own) ? own : caseWatch.listKeysOf(own === 'all' ? null : st.caseList, null)) : undefined;
      const began = await this._watchAction({ type: 'begin', hs: cases, ...(readList ? { listKeys } : {}) });
      if (!began.ok || !began.run) throw new Error(began.run ? 'Bir takip denetimi zaten sürüyor.' : 'Denetim başlatılamadı.');
      if (this.watchNotice.open) this.watchNotice.cancel();
      this._removedNames = [];
      this._log('info', `Dava takibi: ${[began.run.hs.length ? `${began.run.hs.length} dava denetleniyor` : '', readList ? 'dava listesi alınıyor' : ''].filter(Boolean).join('; ')}.`, { general: true });
      this.currentActionText = 'Dava takibi: denetim için sayfa yenileniyor...';
      this._emitStateUpdate();
      this._runInBackground(() => this._sendBgMessage(MSG.QUEUE_RELOAD).catch(() => null));
      return this.getPublicState();
    }

    /**
     * “Davayı takip et”: the open case is taken into the watch and its list is read at once (no
     * reload, no query); a case without a finished download takes that list as its baseline.
     */
    async watchOpenCase() {
      if (!this.caseHash || !this.caseInfo) throw new Error('Takip edilecek açık bir dava dosyası yok.');
      const query = this.lastQuery || portalQuery.readVisibleQueryForm();
      if (!portalQuery.isValidQuery(query)) {
        throw new Error('Dava dosyasının hangi sorguyla açıldığı anlaşılamadı. Sorgu yeniden yapılıp dava dosyası açıldıktan sonra takip başlatılmalıdır.');
      }
      if (this._watchBusy()) throw new Error('Bu sekmede bir indirme ya da tarama sürüyor; bitince yeniden denenmelidir.');
      const prefs = await readWatchPrefs();
      const h = this.caseHash;
      const resp = await this._watchAction({ type: 'add', cases: [{ h, q: 0, no: this.caseInfo.caseNo || '', title: this.caseInfo.title || '' }], queries: [query], every: prefs.every, time: prefs.time });
      if (!resp.ok) throw new Error('Dava zaten takip ediliyor.');
      this._log('info', `Dava takibe alındı (${caseWatch.everyText(prefs.every).toLocaleLowerCase('tr-TR')}, saat ${prefs.time} ile denetlenir); evrak listesi şimdi okunuyor.`);
      // Begun before this is answered: the check has the turn this work was given
      const began = await this._watchAction({ type: 'begin', hs: [h] });
      if (began.ok && began.run) this._runInBackground(() => this._runWatchCheck(began.run.id, { inPlace: true }));
      return this.getPublicState();
    }

    /** The check was changed elsewhere (stopped on the watch page, its cases taken out). */
    onWatchChanged(run) {
      if (this.watchRun && (!run || run.id !== this.watchRun.id)) {
        this.watchRun.controller.abort();
        if (this.runStatus === RUN_STATUS.SCANNING && this.abortController) this.abortController.abort();
      }
      return { ok: true };
    }

    /** “Duraklat” or “Durdur” of the popup while a check runs: the check stops where it is. */
    _stopWatchCheck() {
      this._watchAction({ type: 'stop' }).catch(() => {});
      this._log('warn', 'Dava takibi: denetim durduruldu; denetlenmeyen davalar süreleri dolduğu sürece sonraki oturumda yeniden sorulur.', { general: true });
      if (this.watchRun) this.watchRun.controller.abort();
      if (this.runStatus === RUN_STATUS.SCANNING && this.abortController) this.abortController.abort();
      return this.getPublicState();
    }

    /**
     * Looks at the cases of the check under way, one after another, until every one is done.
     * inPlace: the one case is the open one (“Davayı takip et”): it is read where it is.
     */
    async _runWatchCheck(runId, { inPlace = false } = {}) {
      if (this.watchRun) return;
      const controller = new AbortController();
      const { signal } = controller;
      this.watchRun = { controller, id: runId, lists: new Set() };
      this.watchRunStartedAt = Date.now();
      this.runStatus = RUN_STATUS.RUNNING;
      this.pauseReason = '';
      this.lastError = '';
      this.currentActionText = 'Dava takibi: davalar denetleniyor...';
      this._ensureBackgroundPort();
      this._emitStateUpdate();
      let reloading = false;
      try {
        await bridge.prepare().catch(() => {});
        for (;;) {
          if (signal.aborted) throw new DOMException('İşlem durduruldu.', 'AbortError');
          const st = await this._watchState();
          const run = st && st.run;
          if (!run || run.id !== runId || run.tabId !== st.tabId) break;
          // A short work waits: it is done between two cases, the page loaded for it goes on with it first
          if (!inPlace && (await this._isYieldDue({ watch: true }))) {
            this.currentActionText = 'Dava takibi: bekleyen kısa bir işe yer verilmek üzere sayfa yenileniyor...';
            this._emitStateUpdate();
            reloading = true;
            await this._sendBgMessage(MSG.QUEUE_RELOAD).catch(() => null);
            await sleep(30000, signal);
            reloading = false;
            continue;
          }
          // The list of cases is read first: one yargı türü after another, then compared.
          if (run.list && !run.list.ended) {
            const key = caseWatch.nextListKey(run) || (!run.list.told ? FIRST_LIST_KEY : '');
            const outcome = key ? await this._readCaseListType(st, run, key, signal) : await this._finishCaseList(run);
            if (outcome === 'stop') break;
            continue;
          }
          const c = caseWatch.nextCaseOfRun(run, st.watch);
          // Cases not found leave the watch.
          if (!c && !run.goneEnded && caseWatch.goneOfRun(run, st.watch).length) {
            if ((await this._endGoneCases()) === 'stop') break;
            continue;
          }
          if (!c) {
            const ended = await this._watchAction({ type: 'end' });
            if (ended.ok) this._endWatchCheck(st.watch, ended.watch, run, inPlace);
            break;
          }
          // With the page refresh setting on, a long check reloads the page on the way (1.10); the
          // reloaded page goes on. Off: never (the check stops when the session ends).
          if (!inPlace && this.settings.pageRefresh && (run.done.length > 0 || (run.list && run.list.done.length > 0)) && Date.now() - performance.timeOrigin >= this._refreshIntervalMs()) {
            this.currentActionText = 'Dava takibi: sayfa yenileme ayarı gereği sayfa yenileniyor...';
            this._emitStateUpdate();
            reloading = true;
            await this._sendBgMessage(MSG.QUEUE_RELOAD).catch(() => null);
            await sleep(30000, signal);
            reloading = false;
            continue;
          }
          if ((await this._checkWatchCase(st.watch, c, signal, inPlace)) === 'stop') break;
        }
      } catch (err) {
        if (!err || err.name !== 'AbortError') this._log('error', `Dava takibi: ${(err && err.message) || err}`, { general: true });
      } finally {
        this.watchRun = null;
        if (!reloading) {
          this.runStatus = RUN_STATUS.IDLE;
          this.currentActionText = '';
          this.abortController = null;
          this._closeBackgroundPortIfIdle();
          this._emitStateUpdate();
          if (inPlace) await this.refreshCurrentPageScan(false).catch(() => {});
        }
      }
    }

    /** Opens one case of the check and notes what its list holds. Gives 'stop' when the check must end. */
    async _checkWatchCase(w, c, signal, inPlace) {
      const S = caseWatch.CASE_STATUS;
      const began = await this._watchAction({ type: 'caseBegin', h: c.h });
      if (!began.ok || !began.run) return began.run ? 'next' : 'stop';
      const tries = Number(began.run.tries && began.run.tries[c.h]) || 0;
      const end = (outcome, extra = {}) => this._watchAction({ type: 'caseEnd', h: c.h, outcome, ...extra });
      const place = `${began.run.done.length + 1} / ${began.run.hs.length}`;
      const prefix = `Dava takibi (dava ${place}): `;
      if (tries > caseWatch.MAX_CASE_TRIES) {
        this._log('warn', 'Dava takibi: sayfa bir davanın denetimi sırasında birkaç kez yeniden yüklendi; dava bu denetimde atlandı.', { general: true });
        await end(S.UNREACHED, { error: 'Sayfa bu davanın denetimi sırasında birkaç kez yeniden yüklendi.' });
        return 'next';
      }
      if (!inPlace) {
        this.caseInfo = null;
        this.caseHash = '';
        this.lastScanHashes = null;
        this._resetSessionStateForNewCase();
        this.runStatus = RUN_STATUS.RUNNING;
        this.currentActionText = `${prefix}dava dosyası açılıyor...`;
        this._emitStateUpdate();
        try {
          await this._openWatchedCase(c, w, signal, prefix);
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
          const msg = this._withoutCaseName((err && err.message) || String(err));
          if (err && err.code === 'SESSION_EXPIRED') {
            this._sendBgMessage(MSG.WATCH_PORTAL, { ended: true }).catch(() => {});
            await this._watchAction({ type: 'stop' });
            this._log('warn', 'Dava takibi: UYAP oturumu sona erdiği için denetim durduruldu. Denetlenmeyen davalar, yeniden giriş yapıldığında sorulur.', { general: true });
            this._sendBgMessage(MSG.SESSION_ENDED_NOTICE, { text: 'Takip denetimi durdu. Denetlenmeyen davalar, portala yeniden giriş yapıldığında sorulur.' }).catch(() => {});
            return 'stop';
          }
          this._logPageState('takip edilen dava açılamadı');
          if (err && err.code === 'REFRESH_CASE_NOT_FOUND') {
            this._log('warn', 'Dava takibi: bir dava, sorgu sonucunda ve esas numarasıyla (açık ve kapalı) yapılan aramada bulunamadı; denetimin sonunda takipten çıkarılır.', { general: true });
            await end(S.MISSING, { error: 'Dava, sorgu sonucunda ve esas numarasıyla yapılan aramada bulunamadı.' });
          } else {
            this._log('warn', `Dava takibi: bir dava açılamadı: ${msg}`, { general: true });
            await end(S.UNREACHED, { error: msg });
          }
          return 'next';
        }
      }
      await this._readWatchedCase(c, end, signal, prefix);
      return 'next';
    }

    /** Reads every page of the open case's list and notes the new documents (and its baseline). */
    async _readWatchedCase(c, end, signal, prefix) {
      const S = caseWatch.CASE_STATUS;
      this.currentActionText = `${prefix}evrak listesi okunuyor...`;
      this.runStatus = RUN_STATUS.IDLE;
      await this.scanAllPagesPreStart();
      if (signal.aborted) throw new DOMException('İşlem durduruldu.', 'AbortError');
      const scanned = this.runStatus === RUN_STATUS.IDLE && Array.isArray(this.lastScanHashes);
      this.runStatus = RUN_STATUS.RUNNING;
      // A full scan leaves the identities it read; a case without documents tells so instead.
      const status = scanned ? PORTAL_STATUS.READY : this.portalStatus;
      if (this.lastError || (status !== PORTAL_STATUS.READY && status !== PORTAL_STATUS.EMPTY_CASE) || this.caseHash !== c.h) {
        const msg = this._withoutCaseName(this.lastError || this.portalMessage || (this.caseHash !== c.h ? 'Açık olan dava dosyası takip edilen dava değil.' : 'Davanın evrak listesi okunamadı.'));
        this._log('warn', `Dava takibi: evrak listesi okunamadı: ${msg}`);
        await end(S.UNREACHED, { error: msg });
        return;
      }
      const empty = status === PORTAL_STATUS.EMPTY_CASE;
      const hashes = empty ? [] : this.lastScanHashes || [];
      const attachments = empty ? {} : this.lastScanAttachments || {};
      // Documents counted as the extension window counts them: attachments behind unopened
      // “Ekleri Göster” links included.
      const pending = Object.values(attachments).reduce((n, e) => n + (Number(e.pending) || 0), 0);
      const r = await this._newHashesFor(hashes);
      let newCount = 0;
      let baseline = false;
      let baseKept = true;
      if (r.baseline !== selectionLib.BASELINE.KNOWN) {
        // No list kept for the case: the list read now is what later documents are compared with.
        baseKept = await this._saveKnownDocs(hashes, null, attachments);
        baseline = true;
      } else {
        newCount = r.newHashes.size + selectionLib.newAttachmentCount(attachments, r.known, r.newHashes);
      }
      const rec = await this._watchState().then((st) => (st ? caseWatch.findCase(st.watch, c.h) : null)).catch(() => null);
      if (baseline && !baseKept) {
        this._log('warn', `Dava takibi: şimdiki evrak listesi (${hashes.length + pending} evrak) saklanamadığı için taban alınamadı; liste saklanana kadar bu davada yeni evrak bildirilemez.`);
      } else if (baseline) {
        this._log('info', `Dava takibi: davanın bu tarayıcıda saklanmış bir evrak listesi olmadığı için şimdiki evrak listesi (${hashes.length + pending} evrak) taban alındı; bundan sonra eklenenler yeni sayılır.`);
      } else if (!rec || rec.status !== S.CHECKED || rec.newCount !== newCount) {
        this._log(newCount ? 'warn' : 'info', newCount ? `Dava takibi: son tamamlanan indirmeden bu yana ${newCount} yeni evrak var.` : 'Dava takibi: yeni evrak yok.');
      }
      // The case's title goes with it: a watched case of an earlier build gets its name
      await end(S.CHECKED, { newCount, total: hashes.length + pending, baseline, title: (this.caseInfo && this.caseInfo.title) || '' });
    }

    /** Leads the page to the case through its query; a case not listed is looked up by its esas no. */
    async _openWatchedCase(c, w, signal, prefix) {
      const query = w.queries[c.q];
      const queries = [query, ...portalQuery.esasNoQueries(query, c.esas)];
      let lastErr = null;
      for (let i = 0; i < queries.length; i += 1) {
        if (i > 0) this.currentActionText = `${prefix}dava sorgu sonucunda bulunamadı; esas numarasıyla aranıyor...`;
        const hooks = this._navigationHooks(prefix);
        // The statuses of the watched cases this query lists: read once per query and check.
        if (this.watchRun && i === 0 && !this.watchRun.lists.has(c.q)) hooks.onList = () => this._readWatchedStates(c.q);
        // A case looked up by its esas no: that list shows its status (e.g. closed).
        if (this.watchRun && i > 0) hooks.onList = () => this._readWatchedStates(`esas:${c.h}:${i}`);
        try {
          await navigation.navigateToCase({ caseHash: c.h, query: queries[i], signal, hooks, timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS });
          this.lastQuery = queries[i];
          if (i > 0) this._log('info', 'Dava takibi: dava, esas numarasıyla yapılan aramada bulundu.');
          return;
        } catch (err) {
          if (!err || err.code !== 'REFRESH_CASE_NOT_FOUND') throw err;
          lastErr = err;
        }
      }
      throw lastErr;
    }

    /**
     * The rows of a list as the extension keeps them: by the case's hash (a case is listed once for
     * every role of the user in it), with its status and whether it is closed.
     */
    async _hashListRows(rows) {
      const byHash = new Map();
      for (const row of rows) {
        const h = await sha256Hex(buildCaseSignature(row.title));
        const prev = byHash.get(h);
        if (prev) {
          if (row.role && !prev.role.split(', ').includes(row.role)) prev.role = [prev.role, row.role].filter(Boolean).join(', ');
          continue;
        }
        byHash.set(h, { ...row, h, closed: caseList.isClosedStatus(row.status) });
      }
      return Array.from(byHash.values());
    }

    /** Statuses of the watched cases a query's list shows; a changed status is told. */
    async _readWatchedStates(q) {
      if (!this.watchRun || this.watchRun.lists.has(q)) return;
      this.watchRun.lists.add(q);
      try {
        const shown = caseList.visibleCaseList();
        if (!shown) return;
        await this._noteWatchedStates(await this._hashListRows(await caseList.readAllRows(shown)));
      } catch (err) {
        this._log('warn', `Dava takibi: sorgunun dava listesi okunamadı: ${(err && err.message) || err}`, { general: true });
      }
    }

    /** Puts the statuses of watched cases among rows into the watch and logs the changes. */
    async _noteWatchedStates(rows) {
      const st = await this._watchState();
      const w = st && st.watch;
      if (!w) return;
      const items = rows.filter((r) => caseWatch.findCase(w, r.h) && r.status).map((r) => ({ h: r.h, state: r.status }));
      if (!items.length) return;
      const resp = await this._watchAction({ type: 'states', items });
      if (!resp.ok || !resp.watch) return;
      for (const it of items) {
        const before = caseWatch.findCase(w, it.h);
        const after = caseWatch.findCase(resp.watch, it.h);
        if (!before || !after || !before.state || before.state === after.state) continue;
        const row = rows.find((r) => r.h === it.h);
        this._log('warn', `Dava takibi: ${(row && row.title) || 'takip edilen dava'}: durumu değişti: “${before.state}” → “${after.state}”.`, { general: true });
      }
    }

    /**
     * One yargı türü of the list of cases: Dosya Sorgulama with every court; the rows are kept
     * by the background (session memory) and the type is marked read. Gives 'stop' when the session
     * ended.
     */
    async _readCaseListType(st, run, key, signal) {
      const name = typeNameOf(key);
      const prefix = `Dava listesi (${name}): `;
      this.currentActionText = `${prefix}sorgulanıyor...`;
      this.runStatus = RUN_STATUS.RUNNING;
      this._emitStateUpdate();
      let rows = null;
      let more = false;
      try {
        if (key === 'danistay') {
          rows = await this._readDanistayList(prefix, signal);
        } else {
          const res = await navigation.navigateToCase({ caseHash: null, query: portalQuery.generalQuery(key), signal, hooks: this._navigationHooks(prefix), timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS, untilList: true });
          if (!run.list.told) {
            // “Hepsi”: every yargı türü the form offers now, and Danıştay
            const offered = portalQuery.typeOptions();
            const keys = caseWatch.listKeysOf(st.caseList, offered.length ? offered : DEFAULT_LIST_KEYS);
            await this._watchAction({ type: 'listKeys', keys });
          }
          let got = [];
          if (res && res.list) {
            const shown = caseList.visibleCaseList();
            got = shown ? await caseList.readAllRows(shown) : [];
            const beyond = await caseList.readBeyondLimit(got, { signal });
            got = beyond.rows;
            more = beyond.more;
          }
          rows = await this._hashListRows(got);
        }
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
        if (err && err.code === 'SESSION_EXPIRED') {
          this._sendBgMessage(MSG.WATCH_PORTAL, { ended: true }).catch(() => {});
          await this._watchAction({ type: 'stop' });
          this._log('warn', 'Dava takibi: UYAP oturumu sona erdiği için denetim durduruldu. Denetlenmeyenler, yeniden giriş yapıldığında sorulur.', { general: true });
          this._sendBgMessage(MSG.SESSION_ENDED_NOTICE, { text: 'Takip denetimi durdu. Denetlenmeyenler, portala yeniden giriş yapıldığında sorulur.' }).catch(() => {});
          return 'stop';
        } else {
          this._logPageState('dava listesi sorgulanamadı');
          this._log('warn', `Dava listesi: ${name} sorgulanamadı: ${this._withoutCaseName((err && err.message) || String(err))}`, { general: true });
        }
      }
      // Not kept, it is not read: the end of the reading would compare with the rows of the time before
      let kept = null;
      if (rows) {
        kept = await this._sendBgMessage(MSG.CASE_LIST_ACTION, { action: { type: 'rows', key, rows, more, listed: rows.length, query: key === 'danistay' ? null : portalQuery.generalQuery(key) } }).catch(() => null);
      }
      if (rows && !(kept && kept.ok)) this._log('warn', `Dava listesi: ${name} okundu ama saklanamadı${kept && kept.error ? ` (${this._withoutCaseName(kept.error)})` : ''}; bu yargı türü alınmamış sayıldı.`, { general: true });
      else if (rows) {
        const closed = rows.filter((r) => r.closed).length;
        this._log('info', `Dava listesi: ${name}: ${rows.length} dava (${rows.length - closed} açık, ${closed} kapalı).`, { general: true });
        if (more) this._log('warn', `Dava listesi: ${name}: ${LIST_LIMIT_WARNING}`, { general: true });
      }
      await this._watchAction({ type: 'listDone', key, ok: Boolean(rows && kept && kept.ok) });
      return 'next';
    }

    /**
     * Danıştay Dosya Sorgulama has no “Tümü”: its form lists only the daireler holding a case of the
     * user; each is queried in turn. Every row carries the query of its dairesi (a case taken into
     * the watch is found by it).
     */
    async _readDanistayList(prefix, signal) {
      const hooks = this._navigationHooks(prefix);
      const nav = (query, opts) => navigation.navigateToCase({ caseHash: null, query, signal, hooks, timeoutMs: SESSION_REFRESH.NAV_TIMEOUT_MS, ...opts });
      await nav(portalQuery.danistayQuery(''), { untilForm: true });
      // The daireler come a moment after the form opens.
      let units = null;
      for (let i = 0; i < 60 && units === null; i += 1) {
        units = portalQuery.danistayUnits();
        if (units === null) await sleep(250, signal);
      }
      const all = [];
      for (const unit of units || []) {
        const query = portalQuery.danistayQuery(unit);
        const res = await nav(query, { untilList: true });
        if (!res || !res.list) continue;
        const shown = caseList.visibleCaseList();
        const got = shown ? await caseList.readAllRows(shown) : [];
        for (const row of await this._hashListRows(got)) all.push({ ...row, query });
      }
      return all;
    }

    /** The reading of the list is compared with the last one: new, closed and no longer listed cases. */
    async _finishCaseList(run) {
      const resp = await this._sendBgMessage(MSG.CASE_LIST_ACTION, { action: { type: 'finish', keys: run.list.ok || [] } }).catch(() => null);
      const parts = [];
      if (resp && resp.ok) {
        const sum = resp.summary || {};
        const d = resp.diff || { fresh: [], closed: [], gone: [], baseline: [] };
        for (const x of d.fresh) this._log('warn', `Dava listesi: yeni dava${x.closed ? ' (kapalı)' : ''}: ${x.title || 'adı okunamadı'}.`, { general: true });
        for (const x of d.closed) this._log('warn', `Dava listesi: kapandı: ${x.title || 'adı okunamadı'}.`, { general: true });
        for (const x of d.gone) this._log('warn', `Dava listesi: listede artık görünmüyor: ${x.title || 'adı bu oturumda bilinmiyor'}.`, { general: true });
        for (const x of resp.changed || []) this._log('warn', `Dava takibi: ${x.title || 'takip edilen dava'}: durumu değişti: “${x.from}” → “${x.to}”.`, { general: true });
        const removed = resp.removed || [];
        // Named on the card of this tab only (the stored result holds counts only).
        this._removedNames = removed.map((x) => caseWatch.removedText({ ...x, why: 'list' }));
        for (const x of removed) {
          const name = x.title || caseWatch.partialName(x.kind, x.no);
          this._log('warn', `Dava takibi: ${name}: dava listesinde artık görünmediği için takipten çıkarıldı.`, { general: true });
        }
        if (d.baseline.length) this._log('info', `Dava listesi: ${d.baseline.map(typeNameOf).join(', ')} için ilk liste taban alındı; bundan sonraki değişiklikler bildirilir.`, { general: true });
        const read = (run.list.ok || []).map(typeNameOf);
        const kept = sum.keep === 'open' ? `${sum.open || 0} açık dava` : sum.keep === 'closed' ? `${sum.closed || 0} açık olmayan dava` : `${sum.open || 0} açık, ${sum.closed || 0} kapalı dava`;
        parts.push(`dava listesinde ${kept} (okunan: ${read.length ? read.join(', ') : 'yok'})`);
        if (removed.length) parts.push(`${removed.length} dava listede artık görünmediği için takipten çıkarıldı (adları işlem kaydında)`);
        if (d.fresh.length) parts.push(`${d.fresh.length} yeni dava`);
        if (d.closed.length) parts.push(`${d.closed.length} dava kapandı`);
        if (d.gone.length) parts.push(`${d.gone.length} dava listede artık görünmüyor`);
        if (sum.more && sum.more.length) parts.push(`${sum.more.map(typeNameOf).join(', ')}: ${LIST_LIMIT_WARNING.replace(/\.$/, '')}`);
      } else {
        parts.push('dava listesi alınamadı');
      }
      const failed = (run.list.done || []).filter((k) => !(run.list.ok || []).includes(k));
      if (failed.length) parts.push(`${failed.map(typeNameOf).join(', ')} sorgulanamadı`);
      await this._watchAction({ type: 'listEnd', text: parts.join('; ') });
      return 'next';
    }

    /** What the check found: written into the log and shown on the page (“Yenileri indir”). */
    _endWatchCheck(before, after, run, inPlace) {
      const w = after || before;
      const cases = run.hs.map((h) => caseWatch.findCase(w, h)).filter(Boolean);
      const S = caseWatch.CASE_STATUS;
      const withNew = cases.filter((c) => c.newCount > 0);
      const newDocs = withNew.reduce((n, c) => n + c.newCount, 0);
      const unreached = cases.filter((c) => c.status === S.UNREACHED).length;
      const missing = cases.filter((c) => c.status === S.MISSING).length;
      const removed = Array.isArray(run.gone) ? run.gone.length : 0;
      const since = Number(run.startedAt) || 0;
      const changed = w && Array.isArray(w.cases) ? w.cases.filter((c) => c.stateChange && c.stateChange.at >= since).length : 0;
      const parts = [
        cases.length ? (newDocs ? `${withNew.length} davada toplam ${newDocs} yeni evrak var` : 'yeni evrak yok') : '',
        unreached ? `${unreached} davanın evrak listesi okunamadı` : '',
        missing ? `${missing} dava bulunamadı` : '',
        removed ? `${removed} dava dosyası artık portal üzerinden görüntülenemediği için takipten çıkarıldı (adları takip sayfasında ve işlem kaydında)` : '',
        changed ? `takip edilen ${changed} davanın durumu değişti (ayrıntılar takip sayfasında ve işlem kaydında)` : '',
        run.list && run.list.text ? run.list.text : ''
      ].filter(Boolean);
      const text = `Dava takibi: ${cases.length + removed ? `${cases.length + removed} dava denetlendi` : 'dava listesi alındı'}; ${parts.join('; ')}.`;
      this._log(unreached || missing ? 'warn' : 'info', text, { general: true });
      // The activity log: counts only; the check is of many cases, so no case is named
      this._activity({
        k: 'takip',
        o: 'takip-denetimi-bitti',
        m: 'Takip denetimi bitti',
        dava: '',
        a: { dava: cases.length, yeni_evrakli_dava: withNew.length, yeni_evrak: newDocs, ulasilamayan: unreached || undefined, bulunamayan: missing || undefined, takipten_cikan: removed || undefined, durumu_degisen: changed || undefined, liste: run.list ? true : undefined },
        s: unreached || missing ? 'hata' : 'tamam'
      });
      // Told on the extension's pages too (and by a desktop notification when this tab is not in view).
      const told = text.replace(/^Dava takibi: /, '').replace(/^./, (x) => x.toLocaleUpperCase('tr-TR'));
      this._sendBgMessage(MSG.WATCH_DONE, { text: told, newDocs, hidden: document.hidden === true }).catch(() => {});
      if (inPlace) return;
      const buttons = newDocs
        ? [{ id: 'page', label: 'Takip sayfası' }, { id: 'close', label: 'Kapat' }, { id: 'download', label: 'Yenileri indir', primary: true }]
        : [{ id: 'page', label: 'Takip sayfası' }, { id: 'close', label: 'Tamam', primary: true }];
      this.watchNotice.show({
        title: 'Kâtip: dava takibi',
        text: `${told}${newDocs ? ' Yeni evraklar, dava kuyruğuyla ve o anki ayarlarla indirilebilir.' : ''}${this._removedNames && this._removedNames.length ? `\n\nTakipten çıkarılan davalar:\n${this._removedNames.join('\n')}` : ''}`,
        buttons
      }).then(async (choice) => {
        if (choice === 'page') await this._sendBgMessage(MSG.WATCH_REMIND, { open: true }).catch(() => null);
        if (choice === 'download') {
          if (!(await ns.pageRefreshUi.beforeLongRun(this.watchNotice).catch(() => false))) return;
          const resp = await this._sendBgMessage(MSG.WATCH_DOWNLOAD_NEW, {}).catch((err) => ({ ok: false, error: err && err.message }));
          if (!resp || !resp.ok) this._log('error', `Dava takibi: yeni evraklar indirilemedi: ${(resp && resp.error) || 'bilinmeyen hata'}`, { general: true });
        }
      }).catch(() => {});
    }

    /** Documents that failed, page by page in the order of the tree. */
    async _retryEachPage(items, signal, statsTracker) {
      const byPage = new Map();
      for (const item of items) {
        const p = item.pageNumber || 1;
        if (!byPage.has(p)) byPage.set(p, []);
        byPage.get(p).push(item);
      }
      for (const page of Array.from(byPage.keys()).sort((a, b) => a - b)) {
        await this._waitIfPausedOrAborted(signal);
        this.progress.currentPage = page;
        await navigateToPage(page, signal);
        await expandAllFoldersOnCurrentPage(signal);
        await this._runItemsPool(byPage.get(page), signal, statsTracker);
      }
    }

    async retryFailedItems() {
      if (this._isRunActive()) {
        return this.getPublicState();
      }
      if (this.failedItems.length === 0) {
        return this.getPublicState();
      }

      const toRetry = this.failedItems.splice(0, this.failedItems.length);
      this.finishSummary = null;
      // A new attempt: three error pages in a row pause it again (the user may go on anyway).
      this.errorPageStreak = 0;
      this.errorStreakGuardOff = false;
      this.deniedGuardOff = false;
      this.runOpen = true;
      // The documents retried here are reported again by this run.
      this.typeChecks = this.typeChecks.filter((t) => t.outcome !== TYPE_CHECK.FAILED);
      this.abortController = new AbortController();
      const signal = this.abortController.signal;

      this.runStatus = RUN_STATUS.RUNNING;
      this.warningBanner = '';
      this.lastError = '';
      this.folderPresence = null;
      this.yieldAsked = false;
      // Gone on with after giving way by the list of the run before; without it the page is kept
      this.yieldOff = !this.lastRunItems;
      this.retryRun = true;
      this.refreshQuery = this.refreshQuery || this._queryToReturn();
      this.progress.failed = 0;
      this.progress.total = this.progress.completed + this.progress.skipped + toRetry.length;
      this.currentActionText = `${toRetry.length} başarısız evrak yeniden deneniyor...`;
      this.runLogSince = Date.now();
      this._log('info', this.currentActionText);
      this._logRunSettings();
      this._beginCaseLog(this.lastRunItems);
      this._ensureBackgroundPort();
      this._emitStateUpdate();

      try {
        await bridge.prepare();

        const statsTracker = { consecutiveEarlyNoEventFailures: 0 };
        for (const item of toRetry) item.runOutcome = '';
        const left = () => toRetry.filter((item) => !item.runOutcome);
        for (;;) {
          this.downloading = true;
          try {
            await this._retryEachPage(left(), signal, statsTracker);
            break;
          } catch (err) {
            if (!err || err.code !== 'SESSION_REFRESH') throw err;
            // Its page is given to a short work: the loaded page goes on with what is not tried yet, and only with
            // that (a run stopped half way has documents nobody asked for now)
            const wanted = new Set(left().map((item) => item.docHash));
            const items = this.lastRunItems.map((it) => (wanted.has(it.docHash) ? { ...it, runOutcome: '' } : it.runOutcome ? it : { ...it, runOutcome: RUN_OUTCOME.NOT_SELECTED }));
            await this._performSessionRefresh(items, this.progress.totalPages, signal, { selection: [...wanted] });
          } finally {
            this.downloading = false;
          }
        }

        const outputs = this.lastRunItems ? await this._writeCaseOutputs(this.lastRunItems) : null;
        if (outputs) await this._noteDownloadedCase(this._runTarget(), this._caseFolderNamesOf(this.lastRunItems), outputs.indexDownloadId);
        if (this._holdingOn()) await this._afterCaseOutputs(outputs);

        if (this.failedItems.length > 0) {
          this.runStatus = RUN_STATUS.COMPLETED_WITH_ERRORS;
          this.currentActionText = `Yeniden deneme bitti: ${this.failedItems.length} evrak hâlâ başarısız.`;
        } else {
          this.runStatus = RUN_STATUS.COMPLETED;
          this.currentActionText = 'Yeniden denenen tüm evraklar başarıyla indirildi!';
        }
        this._log(this.failedItems.length > 0 ? 'warn' : 'ok', this.currentActionText);
        const typeNotice = this._typeCheckEndNotice();
        if (typeNotice) {
          this.warningBanner = typeNotice;
          this._log('warn', typeNotice);
        }
        if (this.lastRunItems) this.finishSummary = this._buildFinishSummary(outputs);
        this._alreadyCache = null;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          this.runStatus = RUN_STATUS.STOPPED;
        } else {
          this.runStatus = RUN_STATUS.ERROR;
          this.lastError = err && err.message ? err.message : String(err);
          this.currentActionText = `Hata: ${this.lastError}`;
          this._log('error', this.currentActionText);
        }
        // Stopped or failed: the originals waiting for a merged PDF are written into the folder.
        await this._flushHeld();
      } finally {
        this.abortController = null;
        this.runOpen = false;
        this._closeBackgroundPortIfIdle();
        this._saveCaseLog();
        this._emitStateUpdate();
      }

      return this.getPublicState();
    }

    /**
     * A run (also while paused or waiting for a decision) keeps the settings it started with: its
     * files are planned, converted and merged by them to the end. Only its pace and the options of
     * the page itself follow a change; the rest applies to the next run.
     */
    _settingsForRun(next) {
      if (!this._isRunActive() && this.runStatus !== RUN_STATUS.SCANNING && !this.queueRun) return next;
      const out = { ...this.settings };
      for (const k of LIVE_SETTING_KEYS) if (k in next) out[k] = next[k];
      return out;
    }

    /** The user's settings as stored, with a change put over them; what a run uses is apart. */
    async _storeSettings(change) {
      let stored = null;
      try {
        const got = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
        stored = got && got[STORAGE_KEYS.SETTINGS];
      } catch {
        // Not readable now: what this tab holds is the base
      }
      const next = sanitizeSettings({ ...(stored || this.settings), ...(change || {}) });
      await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next }).catch(() => {});
      return next;
    }

    async updateSettings(nextSettings) {
      // A run goes on with its own settings; the choice itself is stored whole for the next one.
      // Without settings: the popup has stored them already (written here again, two quick choices
      // could put each other back).
      if (nextSettings) {
        this.settings = this._settingsForRun(await this._storeSettings(nextSettings));
      } else {
        const got = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS).catch(() => null);
        if (got && got[STORAGE_KEYS.SETTINGS]) this.settings = this._settingsForRun(sanitizeSettings(got[STORAGE_KEYS.SETTINGS]));
      }
      if (this.runStatus === RUN_STATUS.IDLE) {
        await this.refreshCurrentPageScan(false);
      } else {
        this._emitStateUpdate();
      }
      return this.getPublicState();
    }

    /** Only the history of the case open now, and only while nothing runs (never of a closed one). */
    async clearCurrentCaseHistory(caseHash = '') {
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING || this.runStatus === RUN_STATUS.STOPPING || this.queueRun || this.queueWaiting) {
        throw new Error('İndirme ya da tarama sürerken indirme geçmişi sıfırlanamaz.');
      }
      const info = caseWindow.openCaseInfo();
      const openHash = info && info.title ? await sha256Hex(buildCaseSignature(info.title)) : '';
      if (!openHash) throw new Error('Açık bir dava dosyası olmadığı için hiçbir indirme geçmişi silinmedi.');
      if (caseHash && caseHash !== openHash) throw new Error('Portalda bu arada başka bir dava dosyası açıldı; hiçbir indirme geçmişi silinmedi.');
      if (this.caseHash !== openHash) await this.refreshCurrentPageScan(false);
      this.sessionCompletedHashes.clear();
      this.sessionSeenEvrakIds.clear();
      // The case starts over: the last run's progress, summary and "interrupted" notice go too.
      if (!this._isRunActive() && this.runStatus !== RUN_STATUS.SCANNING && this.runStatus !== RUN_STATUS.STOPPING) {
        this.runStatus = RUN_STATUS.IDLE;
        this._resetRunView();
      }
      this.sessionCheckpoint = null;
      this._alreadyCache = null;
      if (this.caseHash) {
        await this._sendBgMessage(MSG.CLEAR_CASE_HISTORY, { caseHash: this.caseHash }).catch(() => {});
        // A stored long-path decision belongs to the history: the next run asks again if needed.
        await this._clearNamingDecision();
      }
      this._log('info', 'Bu dava dosyası için tamamlanan indirme geçmişi sıfırlandı.');
      return this.refreshCurrentPageScan(false);
    }

    _setupRuntimeListeners() {
      chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
        if (!message || !message.type) return false;

        const handleAsync = async () => {
          // Stored settings must be in place before any message is answered; otherwise the popup
          // would show (and later save back) the defaults, losing the user's choices.
          await this.settingsReady;
          // Nothing is read from or done on the portal before the user agreement is accepted.
          // Pausing and stopping stay available so a running job can always be halted.
          const alwaysAllowed = message.type === MSG.PAUSE_BATCH || message.type === MSG.STOP_BATCH ||
            message.type === MSG.CANCEL_SCAN || message.type === MSG.DOWNLOAD_EVENT;
          if (!alwaysAllowed && !isAgreementAccepted(await readAgreementRecord())) {
            throw new Error(AGREEMENT_REQUIRED_MESSAGE);
          }
          // One work at a time in all the UYAP tabs: what begins one waits for its turn. (Pausing and
          // stopping never wait.)
          const got = await this._inTurn(message, () => this._act(message));
          return got.queued ? { state: this.getPublicState(), queued: got.queued } : { state: got.result };
        };

        handleAsync()
          .then((res) => sendResponse({ ok: true, ...res }))
          .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }));

        return true; // keep sendResponse channel open
      });
    }

    /** What a message asks for is done (its turn, when it needs one, was given). */
    async _act(message) {
      switch (message.type) {
        // The turn of a work that waited here has come (_runTurn asks for what it was)
        case MSG.WORK_RUN:
          if (message.stop === true) return this._stopTurn(String(message.id || ''));
          this._runTurn(String(message.id || '')).catch(() => {});
          return { ok: true };

        // Nothing goes on any more: the question about the line that stopped can be shown
        case MSG.WORK_OFFER:
          this._offerLine().catch(() => {});
          return { ok: true };

        // A short work waits for the page of the run paused here
        case MSG.WORK_YIELD:
          return this.giveWay();

        case MSG.HEARINGS_STEP:
          return this.hearingStep(message);

        case MSG.HEARINGS_STOP:
          return this.stopHearings(message);

        case MSG.HEARINGS_LOG:
          return this.hearingLog(message);

        case MSG.READ_CASE_LIST:
          return this.readCaseList();

        case MSG.WATCH_OPEN_CASE:
          return this.watchOpenCase();

        case MSG.OPEN_CASE_FOR_SYNC:
          return this.openCaseForSync();

        case MSG.WATCH_CHECK:
          return this.startWatchCheck(message.hs, { list: message.list === 'only' || message.list === true ? message.list : null, types: Array.isArray(message.types) ? message.types : null });

        case MSG.WATCH_CHANGED:
          return this.onWatchChanged(message.run);

        case MSG.WATCH_TIME:
          this._watchTimeCame().catch(() => {});
          return { ok: true };

        case MSG.HIDE_JOB_RUN:
          return this.runHideJob({ again: message.again === true, at: Number(message.at) || 0 });

        case MSG.QUEUE_START:
          return this.startQueue(message.cases, message.queries, { onlyNew: message.onlyNew === true });

        case MSG.QUEUE_RESUME:
          return this.resumeQueue();

        case MSG.QUEUE_RETRY:
          return this.retryQueueCases(message.hs);

        case MSG.QUEUE_LEAVE_CASE:
          return this.leaveQueueCase(message.how, message.stay === true);

        case MSG.PORTAL_SESSION:
          // Whether the portal of this tab is logged in, and the settings a run here goes on with
          // (the Ayarlar page locks what shapes its files); nothing of the page or the case is sent.
          return {
            ok: true,
            // (A page that stays open keeps its menu after the session is over: the run paused in it found that
            // out. One that comes back paused to a page loaded since tells the reason, but its page is logged in.)
            loggedIn: !pageState.isSessionEndedPage() && portalQuery.isMenuShown() && !(this.sessionOverHere && this.runStatus === RUN_STATUS.PAUSED && this.pauseReason === 'SESSION_EXPIRED'),
            ended: pageState.isSessionEndedPage(),
            hiding: Boolean(this.hideRunning),
            runStatus: this.runStatus,
            runSettings: this.runStatus === RUN_STATUS.IDLE ? null : this.settings
          };

        case MSG.CASE_TAB_CASE: {
          // Kâtip's tabs in the case window: only which case is open, read without a scan
          const info = caseWindow.openCaseInfo();
          const title = info && info.title ? info.title : '';
          return { title, caseHash: title ? await sha256Hex(buildCaseSignature(title)) : '' };
        }

        case MSG.GET_STATE:
          if (!this._isRunActive()) {
            this.caseList = caseList.visibleCaseList();
            await this._loadQueue();
          }
          if (this.runStatus === RUN_STATUS.IDLE) {
            return this.refreshCurrentPageScan(false);
          }
          await this._followCaseWindow();
          {
            // The page's progress card shows the same counts as the popup.
            const snapshot = this.getPublicState();
            this.overlay.update(snapshot);
            return snapshot;
          }

        case MSG.SCAN_CURRENT_PAGE:
          return this.refreshCurrentPageScan(Boolean(message.expandFolders));

        case MSG.SCAN_ALL_PAGES:
          return this.scanAllPagesPreStart();

        case MSG.ACTIVATE_EVRAK_TAB:
          await activateEvrakTab();
          return this.refreshCurrentPageScan(false);

        case MSG.START_BATCH:
          if (!this._isRunActive()) {
            // Throws (shown to the user) when the chosen folder needs its permission renewed.
            this.writeTarget = await this._resolveWriteTarget(message.writeTarget || '');
          }
          // Fire batch asynchronously and return initial running state immediately so popup never times out
          return this._beginRun(() => this.startBatch(message.settings || null, {
            selection: Array.isArray(message.selection) ? message.selection : undefined,
            onlyNew: Boolean(message.onlyNew)
          }));

        case MSG.PAUSE_BATCH:
          return this.pauseBatch();

        case MSG.RESUME_BATCH:
          return this.resumeBatch({ skipFailing: message.skipFailing === true });

        case MSG.CANCEL_SCAN:
          if (this.runStatus === RUN_STATUS.SCANNING && this.abortController) {
            this.abortController.abort();
          }
          return this.getPublicState();

        case MSG.STOP_BATCH:
          return this.stopBatch();

        case MSG.RESOLVE_NAMING:
          return this.resolveNamingChoice(message.choice);

        case MSG.RESOLVE_PRECHECK:
          return this.resolvePreCheck(String(message.choice || ''));

        case MSG.RETRY_FAILED:
          if (!this._isRunActive()) {
            this.writeTarget = await this._resolveWriteTarget(isSyncFolderKey(this.writeTarget) ? this.writeTarget : '');
          }
          return this._beginRun(() => this.retryFailedItems());

        case MSG.UPDATE_SETTINGS:
          return this.updateSettings(message.settings);

        case MSG.CLEAR_CASE_HISTORY:
          return this.clearCurrentCaseHistory(String(message.caseHash || ''));

        case MSG.BUILD_SYNC_MANIFEST:
          return this.buildSyncManifest();

        case MSG.BUILD_SELECTION_LIST:
          return this.buildSelectionList();

        case MSG.FOLDER_SYNC_APPLIED:
          return this.afterFolderSyncApplied(typeof message.folderKey === 'string' ? message.folderKey : '', message.synced && typeof message.synced === 'object' ? message.synced : null);

        case MSG.GET_MERGE_JOB:
          return this.getMergeJob();

        case MSG.APPROVE_ARCHIVES:
          return this.approveArchives(message.paths);

        case MSG.DOWNLOAD_HISTORY_CHANGED:
          // A downloaded file was deleted: counts and the start button follow (when idle).
          this._forgetStale(message);
          return this.refreshCurrentPageScan(false);

        case MSG.DOWNLOAD_EVENT:
          this._handleDownloadEvent(message.payload);
          return { ok: true };

        default:
          return null;
      }
    }
  }

  // How long other work waits after a step of a hearings run (the page sends the next one
  // well before; it ends the lease itself when the run is over).
  const HEARING_LEASE_MS = 3 * 60 * 1000;

  // How long a work whose turn came waits for the page to be let go by the one before.
  const PAGE_FREE_MS = 30 * 1000;

  // How long after the page has loaded its state is told, whether a work goes on here or not.
  const STARTED_TELL_MS = 4000;

  /** Choices of the watch page (shared with the popup and the queue page). */
  async function readWatchPrefs() {
    const got = await chrome.storage.local.get(STORAGE_KEYS.WATCH_PREFS).catch(() => ({}));
    return caseWatch.cleanPrefs(got && got[STORAGE_KEYS.WATCH_PREFS]);
  }

  ns.controller = new UyapContentController();
})(typeof globalThis !== 'undefined' ? globalThis : self);
