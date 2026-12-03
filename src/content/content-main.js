(function initUyapContentMain(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  if (ns.__contentMainInitialized) {
    return;
  }
  ns.__contentMainInitialized = true;

  const {
    DEFAULT_SETTINGS,
    STORAGE_KEYS,
    LIMITS,
    PORT_NAMES,
    MSG,
    RUN_STATUS,
    PORTAL_STATUS,
    DOWNLOAD_MODE,
    sanitizeSettings,
    AGREEMENT_REQUIRED_MESSAGE,
    isAgreementAccepted,
    readAgreementRecord,
    createPathPlanner,
    planItems,
    buildShorteningDecision,
    completeCombinedDecision,
    SHORTENING_MODES,
    createRealFolderIndex,
    selectRecentOnlyItems,
    buildEvrakIdentityKey,
    finalizeRelativeFilename,
    buildCaseSignature,
    sha256Hex,
    sleep,
    isPortalBusy,
    inspectPortalState,
    activateEvrakTab,
    expandAllFoldersOnCurrentPage,
    navigateToPage,
    collectPageItems,
    findCaseContainer,
    findEvrakTabState,
    findDocumentTreeRoot,
    cleanupSecondaryOverlays,
    selectItemAndClickSave,
    InPageOverlayPill
  } = ns;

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
      this.pauseReason = ''; // '' | 'USER' | 'SESSION_EXPIRED' | 'PORTAL'
      this.sessionCheckpoint = null; // { pausedAt, completedCount, totalCount, reason } (no PII)
      this.warningBanner = '';
      this.lastError = '';
      this.recentLogs = [];
      this.failedItems = []; // In-memory descriptors for retry (never persisted to disk)

      this.abortController = null;
      this.pauseResolvers = [];
      // Long paths: what the user is asked while the run waits, and the callback for the answer
      this.namingDecision = null;
      this.namingChoiceResolver = null;
      this.uiMutex = new AsyncMutex();

      // Active download waiters keyed by triggerToken
      this.downloadWaiters = new Map();

      // Session-scoped sets (cleared on new case)
      this.sessionPlanner = null;
      this.writeTarget = null; // null: Chrome download folder | 'root' | 'sync'
      this.sessionSeenEvrakIds = new Set();
      this.sessionCompletedHashes = new Set();

      // MAIN-world bridge communication
      this.bridgeNonce = '';
      this.bridgePendingReplies = new Map();
      this.bridgeMarkerCounter = 0;

      // Background keepalive port
      this.bgPort = null;
      this.heartbeatTimer = null;

      this.overlay = new InPageOverlayPill({
        onPause: () => this.pauseBatch(),
        onResume: () => {
          if (
            this.pauseReason === 'SESSION_EXPIRED' &&
            !window.confirm('UYAP Vatandaş Portal\'a yeniden giriş yaptınız mı?\n\nGiriş yapmadan devam edilirse portal yine hata sayfası döndürür ve indirme tekrar duraklar.')
          ) {
            return;
          }
          this.resumeBatch();
        },
        onStop: () => this.stopBatch()
      });

      this._setupMainBridgeListener();
      this.settingsReady = this._loadInitialSettings();
      // Every wait of the extension in this tab goes through the background wake service.
      this.wakeCallbacks = new Map();
      this.wakeSeq = 0;
      globalThis.UyapDownloader.scheduleWake = (ms, cb) => this._scheduleWake(ms, cb);
      // Settings saved elsewhere (popup closed while typing, another UYAP tab) are picked up at once.
      chrome.storage.onChanged.addListener((changes, area) => {
        const change = area === 'local' ? changes[STORAGE_KEYS.SETTINGS] : null;
        if (change && change.newValue) {
          this.settings = sanitizeSettings(change.newValue);
          this._emitStateUpdate();
        }
      });
      this._setupRuntimeListeners();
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

    _setupMainBridgeListener() {
      window.addEventListener('message', (event) => {
        if (event.source !== window || !event.data || event.data.__uyapBridgeDir !== 'FROM_MAIN') {
          return;
        }
        if (!this.bridgeNonce || event.data.nonce !== this.bridgeNonce) {
          return;
        }
        const resolver = this.bridgePendingReplies.get(event.data.reqId);
        if (resolver) {
          this.bridgePendingReplies.delete(event.data.reqId);
          resolver(event.data.result);
        }
      });
    }

    _callMainBridge(action, payload = {}, timeoutMs = 4000) {
      if (!this.bridgeNonce) {
        return Promise.resolve({ ok: false, error: 'Bridge not initialized' });
      }
      const reqId = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          this.bridgePendingReplies.delete(reqId);
          resolve({ ok: false, error: 'Bridge timeout' });
        }, timeoutMs);

        this.bridgePendingReplies.set(reqId, (res) => {
          clearTimeout(timer);
          resolve(res || { ok: false });
        });

        window.postMessage(
          {
            __uyapBridgeDir: 'TO_MAIN',
            nonce: this.bridgeNonce,
            reqId,
            action,
            payload
          },
          window.location.origin === 'null' ? '*' : window.location.origin
        );
      });
    }

    async _triggerMainWorldClick(el) {
      if (!el || !this.bridgeNonce) return;
      const markerAttr = 'data-uyap-dl-click-target';
      const markerVal = `t_${(this.bridgeMarkerCounter += 1)}`;
      el.setAttribute(markerAttr, markerVal);
      try {
        await this._callMainBridge('JQUERY_CLICK', { markerAttr, markerVal }, 2000);
      } finally {
        el.removeAttribute(markerAttr);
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
          if (this._isRunActive()) {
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
      if (this._isRunActive()) {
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

    _log(level, text) {
      const entry = {
        ts: Date.now(),
        level,
        text: String(text || '')
      };
      this.recentLogs.unshift(entry);
      if (this.recentLogs.length > LIMITS.MAX_RECENT_LOGS) {
        this.recentLogs.length = LIMITS.MAX_RECENT_LOGS;
      }
    }

    _emitStateUpdate() {
      const snapshot = this.getPublicState();
      this.overlay.update(snapshot);
      try {
        chrome.runtime.sendMessage({ type: MSG.STATE_PUSH, state: snapshot }).catch(() => {});
      } catch {
        // Ignore when popup is closed
      }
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
        pauseReason: this.pauseReason,
        sessionCheckpoint: this.sessionCheckpoint,
        namingDecision: this.namingDecision,
        lastError: this.lastError,
        failedCount: this.failedItems.length,
        failedPreview: this.failedItems.slice(0, 100).map((f) => ({
          label: f.isAttachment && f.parentLabel ? `${f.parentLabel} › ${f.label}` : f.label,
          pageNumber: f.pageNumber,
          error: f.error || 'İndirme başarısız'
        })),
        recentLogs: this.recentLogs.slice(0, 40)
      };
    }

    async _sendBgMessage(type, payload = {}) {
      return chrome.runtime.sendMessage({ type, ...payload });
    }

    async refreshCurrentPageScan(expandFolders = false) {
      if (this._isRunActive() || this.runStatus === RUN_STATUS.SCANNING) {
        return this.getPublicState();
      }

      if (expandFolders) {
        await expandAllFoldersOnCurrentPage(document, null);
      }

      const inspected = await inspectPortalState(document, this.settings);
      this.portalStatus = inspected.portalStatus;
      this.portalMessage = inspected.message || '';

      if (inspected.caseInfo) {
        const nextCaseHash = await sha256Hex(buildCaseSignature(inspected.caseInfo.title));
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

      if (this.caseHash) {
        try {
          const cpResp = await this._sendBgMessage(MSG.GET_SESSION_CHECKPOINT, { caseHash: this.caseHash });
          this.sessionCheckpoint = cpResp && cpResp.checkpoint ? cpResp.checkpoint : null;
        } catch {
          // keep previous value
        }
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
        let alreadyCompletedCount = 0;

        if (items.length > 0 && this.caseHash) {
          try {
            const resp = await this._sendBgMessage(MSG.QUERY_COMPLETED_HASHES, {
              caseHash: this.caseHash,
              docHashes: items.map((it) => it.docHash)
            });
            if (resp && Array.isArray(resp.completedHashes)) {
              const doneSet = new Set(resp.completedHashes);
              for (const it of items) {
                if (doneSet.has(it.docHash) || this.sessionCompletedHashes.has(it.docHash)) {
                  alreadyCompletedCount += 1;
                }
              }
            }
          } catch {
            // Ignore storage lookup error
          }
        }

        const isSinglePage = !this.pagination.hasPagination || this.pagination.totalPages <= 1;
        const attachmentTotal = items.filter((it) => it.isAttachment).length;
        this.scanSummary = {
          mainDocCount: items.length - attachmentTotal,
          attachmentCount: attachmentTotal,
          uniqueCount: items.length,
          duplicateRecentSkipped: recentSkipped,
          alreadyCompletedCount,
          isAllPagesScanned: isSinglePage,
          scannedPagesCount: 1
        };
      }

      this._emitStateUpdate();
      return this.getPublicState();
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
      this.abortController = new AbortController();
      const signal = this.abortController.signal;
      this._emitStateUpdate();

      try {
        const bridgeResp = await this._sendBgMessage(MSG.PREPARE_MAIN_BRIDGE);
        if (bridgeResp && bridgeResp.nonce) {
          this.bridgeNonce = bridgeResp.nonce;
        }

        const initial = await inspectPortalState(document, this.settings);
        if (initial.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
          await activateEvrakTab(document, signal);
        }

        const readyState = await inspectPortalState(document, this.settings);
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

        const scanPlan = this._createRunPlan();
        const allDocHashes = [];
        let mainCount = 0;
        let attCount = 0;
        let dupSkipped = 0;

        for (let p = 1; p <= totalPages; p += 1) {
          this.currentActionText = `Sayfalar taranıyor (${p} / ${totalPages})...`;
          this._emitStateUpdate();

          await navigateToPage(p, document, signal, (el) => this._triggerMainWorldClick(el));
          await expandAllFoldersOnCurrentPage(document, signal);

          const caseContainer = findCaseContainer(document);
          const evrakTab = findEvrakTabState(caseContainer, document);
          const treeRoot = findDocumentTreeRoot(evrakTab.pane);
          const pageResult = await collectPageItems(treeRoot, this.caseInfo, p, this.settings);

          const plannedItems = await this._dedupeItems(pageResult.items, scanPlan);
          for (const item of plannedItems) {
            allDocHashes.push(item.docHash);
            if (item.isAttachment) attCount += 1;
            else mainCount += 1;
          }
        }

        for (const item of await this._resolveRecentItems(scanPlan)) {
          allDocHashes.push(item.docHash);
          if (item.isAttachment) attCount += 1;
          else mainCount += 1;
        }
        dupSkipped += scanPlan.recentSkipped;

        // Return back to page 1 ready for download
        if (totalPages > 1 && startPage === 1) {
          await navigateToPage(1, document, signal, (el) => this._triggerMainWorldClick(el));
        }

        let alreadyCompletedCount = 0;
        if (allDocHashes.length > 0 && this.caseHash) {
          const resp = await this._sendBgMessage(MSG.QUERY_COMPLETED_HASHES, {
            caseHash: this.caseHash,
            docHashes: allDocHashes
          });
          if (resp && Array.isArray(resp.completedHashes)) {
            alreadyCompletedCount = resp.completedHashes.length;
          }
        }

        const latestPag = (await inspectPortalState(document, this.settings)).pagination || this.pagination;
        this.pagination = latestPag;
        this.scanSummary = {
          mainDocCount: mainCount,
          attachmentCount: attCount,
          uniqueCount: mainCount + attCount,
          duplicateRecentSkipped: dupSkipped,
          alreadyCompletedCount,
          isAllPagesScanned: true,
          scannedPagesCount: totalPages
        };
        this.currentActionText = `Tarama tamamlandı: Toplam ${mainCount + attCount} dosya bulundu.`;
        this.runStatus = RUN_STATUS.IDLE;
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
        collisions: [],
        realIndex: createRealFolderIndex(),
        recentQueue: [],
        recentSeenIds: new Set(),
        recentSeenKeys: new Set(),
        recentSkippedRefs: new Set(),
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
            if (runPlan.recentSeenIds.has(item.inMemoryEvrakId)) continue;
            runPlan.recentSeenIds.add(item.inMemoryEvrakId);
          }
          runPlan.recentQueue.push(item);
          continue;
        }

        if (item.inMemoryEvrakId) {
          if (runPlan.seenEvrakIds.has(item.inMemoryEvrakId)) continue;
          runPlan.seenEvrakIds.add(item.inMemoryEvrakId);
        } else if (runPlan.seenHashes.has(item.docHash)) {
          continue;
        }

        // Two different tree entries (different evrak_id) can carry identical visible metadata
        // (name, date, birim evrak no, type). The first occurrence keeps the plain identity; every
        // further occurrence gets an identity derived from its order in the tree, so it is never
        // mistaken for the first one.
        if (item.inMemoryEvrakId && !item.identityCollision) {
          const baseHash = item.docHash;
          const occurrence = (runPlan.hashOccurrences.get(baseHash) || 0) + 1;
          runPlan.hashOccurrences.set(baseHash, occurrence);
          if (occurrence > 1) {
            item.identityCollision = occurrence;
            item.docHash = await sha256Hex(`${item.canonicalSignature}|occ:${occurrence}`);
            runPlan.collisions.push(item);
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
     * Reads every page of the case (no download) and returns the unique items in natural order:
     * the entries of the real folders page by page, then the kept "Son 20 Evrak" entries.
     */
    async _scanAllPages(totalPages, signal, { stable = false, describe = null } = {}) {
      const runPlan = this._createRunPlan();
      const items = [];
      for (let page = 1; page <= totalPages; page += 1) {
        await this._waitIfPausedOrAborted(signal);
        this.progress.currentPage = page;
        this.currentActionText = describe ? describe(page, totalPages) : `Sayfa ${page} / ${totalPages} taranıyor...`;
        this._emitStateUpdate();

        await navigateToPage(page, document, signal, (el) => this._triggerMainWorldClick(el));
        await expandAllFoldersOnCurrentPage(document, signal);

        const caseContainer = findCaseContainer(document);
        if (!caseContainer) {
          throw new Error('Tarama sırasında dava dosyası penceresi kapandı.');
        }
        const evrakTab = findEvrakTabState(caseContainer, document);
        const treeRoot = findDocumentTreeRoot(evrakTab.pane);
        if (!treeRoot) {
          throw new Error(`Sayfa ${page} üzerinde evrak ağacı tanınamadı.`);
        }
        const pageResult = stable
          ? await this._collectStablePageItems(page, signal)
          : await collectPageItems(treeRoot, this.caseInfo, page, this.settings);
        items.push(...(await this._dedupeItems(pageResult.items, runPlan)));
      }
      items.push(...(await this._resolveRecentItems(runPlan)));
      return { items, runPlan };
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

    async _loadNamingDecision() {
      if (!this.caseHash) return null;
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEYS.NAMING_DECISIONS);
        const all = (stored && stored[STORAGE_KEYS.NAMING_DECISIONS]) || {};
        const rec = all[this.caseHash];
        return rec && rec.decision ? rec.decision : null;
      } catch {
        return null;
      }
    }

    async _saveNamingDecision(decision) {
      if (!this.caseHash) return;
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEYS.NAMING_DECISIONS);
        const all = { ...((stored && stored[STORAGE_KEYS.NAMING_DECISIONS]) || {}) };
        all[this.caseHash] = { decision, savedAt: Date.now() };
        const keys = Object.keys(all).sort((a, b) => (all[b].savedAt || 0) - (all[a].savedAt || 0));
        for (const k of keys.slice(LIMITS.MAX_STORED_NAMING_DECISIONS)) delete all[k];
        await chrome.storage.local.set({ [STORAGE_KEYS.NAMING_DECISIONS]: all });
      } catch {
        // The decision then applies to this run only
      }
    }

    async _clearNamingDecision() {
      if (!this.caseHash) return;
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEYS.NAMING_DECISIONS);
        const all = { ...((stored && stored[STORAGE_KEYS.NAMING_DECISIONS]) || {}) };
        if (all[this.caseHash]) {
          delete all[this.caseHash];
          await chrome.storage.local.set({ [STORAGE_KEYS.NAMING_DECISIONS]: all });
        }
      } catch {
        // ignore
      }
    }

    /**
     * Walks every page/folder (read-only, no download) and returns the exact relative file stems the
     * downloader would produce for this case. Used by the folder-sync page to compare a folder on disk
     * with the case. Contains no evrak_id; nothing here is persisted.
     */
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
        const bridgeResp = await this._sendBgMessage(MSG.PREPARE_MAIN_BRIDGE);
        if (bridgeResp && bridgeResp.nonce) {
          this.bridgeNonce = bridgeResp.nonce;
        }

        let inspected = await inspectPortalState(document, this.settings);
        if (inspected.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
          await activateEvrakTab(document, signal);
          inspected = await inspectPortalState(document, this.settings);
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
        const { items } = await this._scanAllPages(totalPages, signal, {
          stable: true,
          describe: (page, total) => `Eşitleme taraması: sayfa ${page} / ${total}...`
        });
        const planner = await this._planScannedItems(items, signal, { interactive: false });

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
          await navigateToPage(1, document, signal, (el) => this._triggerMainWorldClick(el));
        }

        this.scanSummary = {
          ...this.scanSummary,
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
          caseFolderName: planner.caseFolder,
          rootFolderName: planner.rootFolder,
          folderStructure: planner.structure,
          attachmentLayout: planner.attachmentLayout,
          totalPages,
          entries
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
    async _collectStablePageItems(page, signal) {
      const readOnce = async () => {
        await expandAllFoldersOnCurrentPage(document, signal);
        const caseContainer = findCaseContainer(document);
        if (!caseContainer) throw new Error('Tarama sırasında dava dosyası penceresi kapandı.');
        const evrakTab = findEvrakTabState(caseContainer, document);
        const treeRoot = findDocumentTreeRoot(evrakTab.pane);
        if (!treeRoot) throw new Error(`Sayfa ${page} üzerinde evrak ağacı tanınamadı.`);
        const result = await collectPageItems(treeRoot, this.caseInfo, page, this.settings);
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

    async afterFolderSyncApplied() {
      this.sessionCompletedHashes.clear();
      this.sessionSeenEvrakIds.clear();
      this.failedItems = [];
      this.sessionCheckpoint = null;
      this._log('info', 'Klasör eşitlemesi uygulandı: diskte doğrulanan evraklar tamamlandı olarak işaretlendi.');
      return this.refreshCurrentPageScan(false);
    }

    _resetSessionStateForNewCase() {
      this.sessionPlanner = null;
      this.sessionSeenEvrakIds.clear();
      this.sessionCompletedHashes.clear();
      this.failedItems = [];
      this.recentLogs = [];
      this.warningBanner = '';
      this.lastError = '';
      this.downloadMode = DOWNLOAD_MODE.PRIMARY_EVENTS;
    }

    async _waitIfPausedOrAborted(signal) {
      if (signal && signal.aborted) {
        throw new DOMException('İşlem durduruldu.', 'AbortError');
      }
      while (this.runStatus === RUN_STATUS.PAUSED) {
        await new Promise((resolve) => {
          this.pauseResolvers.push(resolve);
        });
        if (signal && signal.aborted) {
          throw new DOMException('İşlem durduruldu.', 'AbortError');
        }
      }
    }

    pauseBatch(reasonBanner = '', reasonCode = 'USER') {
      if (this.runStatus !== RUN_STATUS.RUNNING) return this.getPublicState();
      this.runStatus = RUN_STATUS.PAUSED;
      this.pauseReason = reasonCode || 'USER';
      if (reasonBanner) {
        this.warningBanner = reasonBanner;
      }
      this.currentActionText = 'İndirme duraklatıldı. “Devam et” ile kaldığı yerden sürer.';
      this._log('warn', 'İndirme duraklatıldı.');
      this._emitStateUpdate();
      return this.getPublicState();
    }

    resumeBatch() {
      if (this.runStatus !== RUN_STATUS.PAUSED) return this.getPublicState();
      const wasSessionPause = this.pauseReason === 'SESSION_EXPIRED';
      this.runStatus = RUN_STATUS.RUNNING;
      this.pauseReason = '';
      this.warningBanner = '';
      this.currentActionText = 'İndirme kaldığı yerden devam ediyor...';
      if (wasSessionPause) {
        this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '' }).catch(() => {});
      }
      this._log('info', 'İndirme devam ettirildi.');
      const resolvers = this.pauseResolvers.splice(0, this.pauseResolvers.length);
      for (const r of resolvers) r();
      this._emitStateUpdate();
      return this.getPublicState();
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
        this.currentActionText = 'UYAP oturumu sona erdi. Yeniden giriş bekleniyor.';
        this._log('error', `Oturum sona erdi (${item && item.label ? item.label : 'evrak'}): ${err && err.message ? err.message : ''}`);
        const checkpoint = {
          completedCount: this.progress.completed + this.progress.skipped,
          totalCount: this.progress.total,
          reason: 'SESSION_EXPIRED'
        };
        this.sessionCheckpoint = { ...checkpoint, pausedAt: Date.now() };
        if (this.caseHash) {
          await this._sendBgMessage(MSG.SAVE_SESSION_CHECKPOINT, {
            caseHash: this.caseHash,
            checkpoint
          }).catch(() => {});
        }
        this._sendBgMessage(MSG.SET_BADGE_STATE, { text: '!', color: '#dc2626' }).catch(() => {});
        this._emitStateUpdate();
      }
    }

    stopBatch() {
      if (!this._isRunActive() && this.runStatus !== RUN_STATUS.SCANNING) {
        return this.getPublicState();
      }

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
      this.currentActionText = 'İndirme kullanıcı tarafından durduruldu.';
      this._log('warn', 'İndirme durduruldu.');
      this._closeBackgroundPortIfIdle();
      this._emitStateUpdate();
      return this.getPublicState();
    }

    _handleDownloadEvent(evt) {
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
      } else if (evt.stage === 'complete') {
        waiter.resolveCompleted(evt);
      } else if (evt.stage === 'interrupted') {
        const err = new Error(`Chrome indirme hatası: ${evt.error || 'Bilinmeyen hata'}`);
        err.code = evt.error === 'USER_CANCELED' ? 'USER_CANCELED' : 'DOWNLOAD_INTERRUPTED';
        waiter.rejectCompleted(err);
      } else if (evt.stage === 'session_expired') {
        // UYAP returned Hata.html / login page instead of the document: session is gone.
        const err = new Error(
          evt.error || 'UYAP oturumu sona erdi; sunucu gerçek evrak yerine hata sayfası döndürdü.'
        );
        err.code = 'SESSION_EXPIRED';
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
        resolveDirect: (v) => resolveDirect(v),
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
        const waitSliceMs = isPortalBusy(document) ? 500 : Math.min(1000, remainingMs);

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

        if (!isPortalBusy(document)) {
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
          directWrite: Boolean(this.writeTarget)
        });

        await this._callMainBridge('ARM_CAPTURE', { durationMs: 14000 });

        saveOutcome = await selectItemAndClickSave(item, document, {
          signal,
          hasDownloadStarted: () => waiter.createdSettled,
          triggerMainClick: (el) => this._triggerMainWorldClick(el),
          timeoutMs: this.settings.itemStartTimeoutMs
        });

        const createdEvt = await this._awaitCreatedWithTimeout(
          waiter,
          this.settings.earlyEventDetectMs,
          signal
        );

        if (createdEvt && this.writeTarget) {
          // PRIMARY FLOW, DIRECT WRITE: Chrome's download was cancelled before reaching the disk;
          // the document is taken from the page and written into the chosen folder.
          const directEvt = await this._awaitDirectReady(waiter, signal);
          await cleanupSecondaryOverlays(saveOutcome.preClickOverlays, saveOutcome.treeRoot, document, signal);
          if (directEvt.completedByChrome) {
            await this._callMainBridge('CLEAR_CAPTURE');
            this._log('warn', `"${displayLabel}" Chrome indirme klasörüne kaydedildi (seçilen klasöre yazılamadı).`);
            await sleep(this._computeJitteredDelay(), signal);
            safeReleaseMutex();
            return { ok: true, downloadId: directEvt.downloadId, mode: DOWNLOAD_MODE.PRIMARY_EVENTS };
          }
          const bytes = await this._acquireDocumentBytes(directEvt.url, directEvt.mime);
          await this._callMainBridge('CLEAR_CAPTURE');
          await this._writeToChosenFolder(plannedStem, directEvt.rawFilename, bytes);
          this.downloadMode = DOWNLOAD_MODE.DIRECT_WRITE;
          await sleep(this._computeJitteredDelay(), signal);
          safeReleaseMutex();
          return { ok: true, downloadId: null, mode: DOWNLOAD_MODE.DIRECT_WRITE };
        }

        if (createdEvt) {
          // PRIMARY FLOW SUCCEEDED
          await this._callMainBridge('CLEAR_CAPTURE');
          await cleanupSecondaryOverlays(saveOutcome.preClickOverlays, saveOutcome.treeRoot, document, signal);

          // If concurrency > 1, allow next UI trigger after polite delay while current transfer finishes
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
            mode: DOWNLOAD_MODE.PRIMARY_EVENTS
          };
        }

        // Early detection: chrome.downloads.onCreated did not fire within earlyEventDetectMs
        this._log('warn', `"${item.label}" için Chrome indirme olayı alınamadı; alternatif akış devreye alınıyor.`);

        const bridgeCaptureResp = await this._callMainBridge('GET_CAPTURED', { includeDataUrl: true }, 6000);
        const captured = bridgeCaptureResp && bridgeCaptureResp.captured ? bridgeCaptureResp.captured : null;
        await cleanupSecondaryOverlays(saveOutcome.preClickOverlays, saveOutcome.treeRoot, document, signal);

        const candidateUrl =
          (captured && (captured.dataUrl || captured.url)) ||
          (saveOutcome && saveOutcome.fallbackDomUrl) ||
          '';
        const candidateMime = (captured && captured.mime) || 'application/pdf';
        const targetRelFilename = finalizeRelativeFilename(plannedStem, '', candidateMime);

        // DIRECT WRITE: the captured document is written into the chosen folder
        if (this.writeTarget && candidateUrl) {
          await this._sendBgMessage(MSG.CANCEL_PENDING_DOWNLOAD, { triggerToken, preserveAsLateOrphanGuard: true });
          const bytes = captured && captured.dataUrl
            ? { dataUrl: captured.dataUrl, mime: candidateMime, size: captured.size || 0 }
            : await this._acquireDocumentBytes(candidateUrl, candidateMime);
          await this._callMainBridge('CLEAR_CAPTURE');
          this._checkNotErrorPage(bytes);
          await this._writeToChosenFolder(plannedStem, '', bytes);
          this.downloadMode = DOWNLOAD_MODE.DIRECT_WRITE;
          await sleep(this._computeJitteredDelay(), signal);
          safeReleaseMutex();
          return { ok: true, downloadId: null, mode: DOWNLOAD_MODE.DIRECT_WRITE };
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
            await this._callMainBridge('CLEAR_CAPTURE');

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
              mode: DOWNLOAD_MODE.FALLBACK_API_DOWNLOAD
            };
          }
        }

        // FALLBACK TIER 2: Explicit MAIN-world Anchor Save when chrome.downloads API cannot ingest blob/events
        if ((captured && (captured.url || captured.dataUrl)) || (saveOutcome && saveOutcome.fallbackDomUrl)) {
          const anchorResp = await this._callMainBridge('ANCHOR_SAVE_FALLBACK', {
            url: (captured && captured.url) || saveOutcome.fallbackDomUrl || '',
            filename: targetRelFilename
          });
          await this._callMainBridge('CLEAR_CAPTURE');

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

        await this._callMainBridge('CLEAR_CAPTURE');
        // Keep a short-lived guard: if UYAP answers this click late, the late file is discarded
        // instead of landing outside the case folder (Desktop / Downloads root) with a raw server name.
        await this._sendBgMessage(MSG.CANCEL_PENDING_DOWNLOAD, { triggerToken, preserveAsLateOrphanGuard: true });

        const noEventErr = new Error(
          'Kaydet seçeneğine basıldı ancak Chrome indirme olayı veya indirilebilir dosya verisi alınamadı.'
        );
        noEventErr.code = 'NO_DOWNLOAD_EVENT';
        throw noEventErr;
      } catch (err) {
        await this._callMainBridge('CLEAR_CAPTURE').catch(() => {});
        await this._sendBgMessage(MSG.CANCEL_PENDING_DOWNLOAD, { triggerToken }).catch(() => {});
        if (saveOutcome && saveOutcome.preClickOverlays) {
          await cleanupSecondaryOverlays(saveOutcome.preClickOverlays, saveOutcome.treeRoot, document, null).catch(() => {});
        }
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
     * Obtains the document as a data URL: from the blob the page created (captured in the MAIN
     * world), otherwise by reading the download address within the page's own session.
     */
    async _acquireDocumentBytes(url, mimeHint) {
      const resp = await this._callMainBridge('GET_CAPTURED', { includeDataUrl: true }, 8000).catch(() => null);
      const cap = resp && resp.captured;
      if (cap && cap.dataUrl && (!url || !url.startsWith('blob:') || !cap.url || cap.url === url)) {
        const captured = { dataUrl: cap.dataUrl, mime: cap.mime || mimeHint || '', size: cap.size || 0 };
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
      const bytes = { dataUrl, mime: blob.type || mimeHint || '', size: blob.size };
      this._checkNotErrorPage(bytes);
      return bytes;
    }

    /** A small HTML answer is UYAP's error / login page, never a real document. */
    _checkNotErrorPage(bytes) {
      const mime = String((bytes && bytes.mime) || '').toLowerCase();
      if (mime.includes('text/html') && bytes.size >= 0 && bytes.size <= LIMITS.MAX_ERROR_HTML_BYTES) {
        const err = new Error('UYAP oturumu sona erdi; sunucu gerçek evrak yerine hata sayfası döndürdü (dosya yazılmadı).');
        err.code = 'SESSION_EXPIRED';
        throw err;
      }
    }

    async _writeToChosenFolder(plannedStem, rawFilename, bytes) {
      const rel = finalizeRelativeFilename(plannedStem, rawFilename || '', bytes.mime || '');
      // The chosen folder takes the place of "<Chrome download folder>/<root folder name>".
      const relPath = rel.split('/').slice(1).join('/');
      const payload = { target: 'katip-writer', action: 'write', key: this.writeTarget, relPath, dataUrl: bytes.dataUrl };
      let resp = await chrome.runtime.sendMessage(payload).catch(() => null);
      if (!resp) {
        await this._sendBgMessage(MSG.ENSURE_WRITER).catch(() => null);
        resp = await chrome.runtime.sendMessage(payload).catch(() => null);
      }
      if (!resp || !resp.ok) {
        const err = new Error((resp && resp.error) || 'Dosya seçilen klasöre yazılamadı.');
        err.code = (resp && resp.code) || 'WRITE_FAILED';
        throw err;
      }
      return resp;
    }

    /**
     * Decides where this run writes: the folder chosen on the sync page, the remembered download
     * folder, or (null) Chrome's download folder.
     */
    async _resolveWriteTarget(requested) {
      const key = requested === 'sync' ? 'sync' : 'root';
      let st = null;
      try {
        st = await this._sendBgMessage(MSG.WRITER_STATUS, { key });
      } catch {
        st = null;
      }
      if (!st || !st.ok || !st.configured) {
        if (key === 'sync') {
          throw new Error('Eşitleme sayfasında seçilen klasöre erişilemedi. Klasör eşitleme sayfasında yeniden seçilmelidir.');
        }
        return null;
      }
      if (st.permission !== 'granted') {
        const err = new Error(
          key === 'sync'
            ? `“${st.name}” klasörüne yazma izni yok. Klasör eşitleme sayfasında yeniden seçilmelidir.`
            : `İndirme klasörüne (“${st.name}”) yazma izni yenilenmelidir: eklenti penceresinde Ayarlar › İndirme yeri › “İzni yenile”.`
        );
        err.code = 'FOLDER_PERMISSION';
        throw err;
      }
      return key;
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
            if (res && res.ok) {
              this.progress.completed += 1;
              statsTracker.consecutiveEarlyNoEventFailures = 0;
              this.sessionCompletedHashes.add(item.docHash);
              if (item.inMemoryEvrakId) {
                this.sessionSeenEvrakIds.add(item.inMemoryEvrakId);
              }
              await this._sendBgMessage(MSG.MARK_HASH_COMPLETED, {
                caseHash: this.caseHash,
                docHash: item.docHash,
                downloadId: res.downloadId || null
              }).catch(() => {});

              const displayLabel = item.isAttachment && item.parentLabel
                ? `${item.parentLabel} › ${item.label}`
                : item.label;
              this._log('ok', `İndirildi: ${displayLabel}`);
              this._emitStateUpdate();
              return true;
            }
          } catch (err) {
            if (err && err.name === 'AbortError') {
              throw err;
            }
            lastErr = err;

            if (err.code === 'SESSION_EXPIRED') {
              await this._pauseForSessionExpiry(item, err);
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1; // same item is retried after the user re-logs in and confirms
              continue;
            }

            // Critical portal-level conditions: pause immediately instead of burning through items
            if (err.code === 'FOLDER_PERMISSION' || err.code === 'FOLDER_MISSING') {
              this.pauseBatch(`${err.message} İzin yenilendikten sonra “Devam et” düğmesine basın.`);
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1;
              continue;
            }

            if (err.code === 'CASE_CLOSED' || err.code === 'UNEXPECTED_DOM') {
              this.pauseBatch(err.message);
              await this._waitIfPausedOrAborted(signal);
              attempt -= 1; // retry this item once user resolves and clicks Resume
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
              this._log('warn', `Yeniden deneniyor (${attempt}/${maxAttempts - 1}): ${item.label}. Neden: ${err.message}`);
              await sleep(1400 * attempt, signal);
            }
          }
        }

        // Item exhausted retries -> record failure
        this.progress.failed += 1;
        const errMsg = lastErr && lastErr.message ? lastErr.message : 'İndirme başarısız';
        if (this.failedItems.length < LIMITS.MAX_FAILED_REPORT_ITEMS) {
          this.failedItems.push({
            ...item,
            plannedStem,
            error: errMsg
          });
        }
        this._log('error', `Başarısız: ${item.label}. Neden: ${errMsg}`);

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
              'İlk denemelerde indirme başlatılamadı. Chrome adres çubuğunun sağında "Çoklu dosya indirme / Açılır pencere engellendi" simgesi varsa izin verin; ardından “Devam et” düğmesine basın.'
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
          const idx = cursor;
          cursor += 1;
          if (idx >= itemsToDownload.length) {
            return;
          }
          await this._processItemWithRetries(itemsToDownload[idx], signal, statsTracker);
        }
      };

      const workers = [];
      for (let w = 0; w < workerCount; w += 1) {
        workers.push(runWorker());
      }
      await Promise.all(workers);
    }

    /** Skips items recorded as completed, then downloads the rest of an already planned list. */
    async _downloadPlannedItems(plannedItems, signal, statsTracker) {
      if (!plannedItems || plannedItems.length === 0) return;

      if (!this.scanSummary.isAllPagesScanned) {
        this.progress.total += plannedItems.length;
      } else if (this.progress.total < this.progress.completed + this.progress.skipped + this.progress.failed + plannedItems.length) {
        this.progress.total = this.progress.completed + this.progress.skipped + this.progress.failed + plannedItems.length;
      }

      let persistedDoneSet = new Set();
      if (this.settings.skipCompleted) {
        const qResp = await this._sendBgMessage(MSG.QUERY_COMPLETED_HASHES, {
          caseHash: this.caseHash,
          docHashes: plannedItems.map((it) => it.docHash)
        }).catch(() => null);
        if (qResp && Array.isArray(qResp.completedHashes)) {
          persistedDoneSet = new Set(qResp.completedHashes);
        }
      }

      const actionableItems = [];
      for (const item of plannedItems) {
        const alreadyDone =
          this.settings.skipCompleted &&
          (persistedDoneSet.has(item.docHash) || this.sessionCompletedHashes.has(item.docHash));
        if (alreadyDone) {
          this.progress.skipped += 1;
          if (item.inMemoryEvrakId) this.sessionSeenEvrakIds.add(item.inMemoryEvrakId);
          this.sessionCompletedHashes.add(item.docHash);
        } else {
          actionableItems.push(item);
        }
      }

      this._emitStateUpdate();
      if (actionableItems.length > 0) {
        await this._runItemsPool(actionableItems, signal, statsTracker);
      }
    }

    async startBatch(customSettings = null) {
      if (this._isRunActive()) {
        return this.getPublicState();
      }

      if (customSettings) {
        this.settings = sanitizeSettings({ ...this.settings, ...customSettings });
        await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: this.settings }).catch(() => {});
      }

      this.abortController = new AbortController();
      const signal = this.abortController.signal;

      this.runStatus = RUN_STATUS.RUNNING;
      this.pauseReason = '';
      this.warningBanner = '';
      this.lastError = '';
      this.failedItems = [];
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
      this._ensureBackgroundPort();
      this._emitStateUpdate();

      try {
        const bridgeResp = await this._sendBgMessage(MSG.PREPARE_MAIN_BRIDGE);
        if (bridgeResp && bridgeResp.nonce) {
          this.bridgeNonce = bridgeResp.nonce;
        }

        let inspected = await inspectPortalState(document, this.settings);
        if (inspected.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
          this.currentActionText = '"Evrak" sekmesi açılıyor...';
          this._emitStateUpdate();
          await activateEvrakTab(document, signal);
          inspected = await inspectPortalState(document, this.settings);
        }

        if (inspected.portalStatus !== PORTAL_STATUS.READY) {
          throw new Error(inspected.message || 'İndirilecek açık evrak ağacı bulunamadı.');
        }

        const nextCaseHash = await sha256Hex(buildCaseSignature(inspected.caseInfo.title));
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

        const statsTracker = { consecutiveEarlyNoEventFailures: 0 };

        // 1) Every page is read first, so that every path (and whether any of them is too long)
        //    is known before the first document is saved.
        const { items, runPlan } = await this._scanAllPages(totalPages, signal, {
          describe: (page, total) => (total > 1
            ? `Evrak listesi hazırlanıyor: sayfa ${page} / ${total}...`
            : 'Evrak listesi hazırlanıyor...')
        });
        if (runPlan.recentSkipped > 0) {
          this._log('info', `“Son 20 evrak” klasöründeki ${runPlan.recentSkipped} kayıt “Tüm Evraklar” altında da bulunduğu için ayrıca indirilmedi.`);
        }

        // 2) Paths for the whole list at once; waits for the user's choice when paths are too long.
        await this._planScannedItems(items, signal, { interactive: true });
        const mainCount = items.filter((it) => !it.isAttachment).length;
        this.scanSummary = {
          ...this.scanSummary,
          mainDocCount: mainCount,
          attachmentCount: items.length - mainCount,
          uniqueCount: items.length,
          duplicateRecentSkipped: runPlan.recentSkipped,
          isAllPagesScanned: true,
          scannedPagesCount: totalPages
        };
        this.progress.total = items.length;
        this._emitStateUpdate();

        // 3) Download page by page, in tree order.
        const byPage = new Map();
        for (const item of items) {
          const p = item.pageNumber || 1;
          if (!byPage.has(p)) byPage.set(p, []);
          byPage.get(p).push(item);
        }
        for (const page of Array.from(byPage.keys()).sort((x, y) => x - y)) {
          await this._waitIfPausedOrAborted(signal);
          this.progress.currentPage = page;
          this.currentActionText = totalPages > 1
            ? `Sayfa ${page} / ${totalPages} indiriliyor...`
            : 'Evraklar indiriliyor...';
          this._emitStateUpdate();
          await navigateToPage(page, document, signal, (el) => this._triggerMainWorldClick(el));
          await expandAllFoldersOnCurrentPage(document, signal);
          await this._downloadPlannedItems(byPage.get(page), signal, statsTracker);
        }

        // The whole tree was walked: any stored "interrupted by session timeout" checkpoint is obsolete.
        this.sessionCheckpoint = null;
        await this._sendBgMessage(MSG.CLEAR_SESSION_CHECKPOINT, { caseHash: this.caseHash }).catch(() => {});

        if (this.failedItems.length > 0) {
          this.runStatus = RUN_STATUS.COMPLETED_WITH_ERRORS;
          this.currentActionText = `Tamamlandı: ${this.progress.completed} indirildi, ${this.progress.skipped} atlandı, ${this.failedItems.length} başarısız.`;
          this._log('warn', this.currentActionText);
        } else {
          this.runStatus = RUN_STATUS.COMPLETED;
          this.currentActionText = `Tüm evraklar tamamlandı! (${this.progress.completed} indirildi, ${this.progress.skipped} daha önce indirilmişti)`;
          this._log('ok', this.currentActionText);
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          this.runStatus = RUN_STATUS.STOPPED;
          this.currentActionText = 'İndirme durduruldu.';
        } else {
          this.runStatus = RUN_STATUS.ERROR;
          this.lastError = err && err.message ? err.message : String(err);
          this.currentActionText = `Hata nedeniyle durdu: ${this.lastError}`;
          this._log('error', this.currentActionText);
        }
      } finally {
        this.abortController = null;
        this._closeBackgroundPortIfIdle();
        await this.refreshCurrentPageScan(false).catch(() => {});
        this._emitStateUpdate();
      }

      return this.getPublicState();
    }

    async retryFailedItems() {
      if (this._isRunActive()) {
        return this.getPublicState();
      }
      if (this.failedItems.length === 0) {
        return this.getPublicState();
      }

      const toRetry = this.failedItems.splice(0, this.failedItems.length);
      this.abortController = new AbortController();
      const signal = this.abortController.signal;

      this.runStatus = RUN_STATUS.RUNNING;
      this.warningBanner = '';
      this.lastError = '';
      this.progress.failed = 0;
      this.progress.total = this.progress.completed + this.progress.skipped + toRetry.length;
      this.currentActionText = `${toRetry.length} başarısız evrak yeniden deneniyor...`;
      this._ensureBackgroundPort();
      this._emitStateUpdate();

      try {
        const bridgeResp = await this._sendBgMessage(MSG.PREPARE_MAIN_BRIDGE);
        if (bridgeResp && bridgeResp.nonce) {
          this.bridgeNonce = bridgeResp.nonce;
        }

        // Group failed items by pageNumber ascending
        const byPage = new Map();
        for (const item of toRetry) {
          const p = item.pageNumber || 1;
          if (!byPage.has(p)) byPage.set(p, []);
          byPage.get(p).push(item);
        }

        const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
        const statsTracker = { consecutiveEarlyNoEventFailures: 0 };

        for (const page of sortedPages) {
          await this._waitIfPausedOrAborted(signal);
          this.progress.currentPage = page;
          await navigateToPage(page, document, signal, (el) => this._triggerMainWorldClick(el));
          await expandAllFoldersOnCurrentPage(document, signal);
          await this._runItemsPool(byPage.get(page), signal, statsTracker);
        }

        if (this.failedItems.length > 0) {
          this.runStatus = RUN_STATUS.COMPLETED_WITH_ERRORS;
          this.currentActionText = `Yeniden deneme bitti: ${this.failedItems.length} evrak hâlâ başarısız.`;
        } else {
          this.runStatus = RUN_STATUS.COMPLETED;
          this.currentActionText = 'Yeniden denenen tüm evraklar başarıyla indirildi!';
        }
      } catch (err) {
        if (err && err.name === 'AbortError') {
          this.runStatus = RUN_STATUS.STOPPED;
        } else {
          this.runStatus = RUN_STATUS.ERROR;
          this.lastError = err && err.message ? err.message : String(err);
          this.currentActionText = `Hata: ${this.lastError}`;
        }
      } finally {
        this.abortController = null;
        this._closeBackgroundPortIfIdle();
        this._emitStateUpdate();
      }

      return this.getPublicState();
    }

    async updateSettings(nextSettings) {
      this.settings = sanitizeSettings({ ...this.settings, ...(nextSettings || {}) });
      await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: this.settings }).catch(() => {});
      if (this.runStatus === RUN_STATUS.IDLE) {
        await this.refreshCurrentPageScan(false);
      } else {
        this._emitStateUpdate();
      }
      return this.getPublicState();
    }

    async clearCurrentCaseHistory() {
      this.sessionCompletedHashes.clear();
      this.sessionSeenEvrakIds.clear();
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
          switch (message.type) {
            case MSG.GET_STATE:
              if (this.runStatus === RUN_STATUS.IDLE) {
                return this.refreshCurrentPageScan(false);
              }
              return this.getPublicState();

            case MSG.SCAN_CURRENT_PAGE:
              return this.refreshCurrentPageScan(Boolean(message.expandFolders));

            case MSG.SCAN_ALL_PAGES:
              return this.scanAllPagesPreStart();

            case MSG.ACTIVATE_EVRAK_TAB:
              await activateEvrakTab(document, null);
              return this.refreshCurrentPageScan(false);

            case MSG.START_BATCH:
              if (!this._isRunActive()) {
                // Throws (shown to the user) when the chosen folder needs its permission renewed.
                this.writeTarget = await this._resolveWriteTarget(message.writeTarget || '');
              }
              // Fire batch asynchronously and return initial running state immediately so popup never times out
              this.startBatch(message.settings || null);
              await sleep(60);
              return this.getPublicState();

            case MSG.PAUSE_BATCH:
              return this.pauseBatch();

            case MSG.RESUME_BATCH:
              return this.resumeBatch();

            case MSG.CANCEL_SCAN:
              if (this.runStatus === RUN_STATUS.SCANNING && this.abortController) {
                this.abortController.abort();
              }
              return this.getPublicState();

            case MSG.STOP_BATCH:
              return this.stopBatch();

            case MSG.RESOLVE_NAMING:
              return this.resolveNamingChoice(message.choice);

            case MSG.RETRY_FAILED:
              if (!this._isRunActive()) {
                this.writeTarget = await this._resolveWriteTarget(this.writeTarget === 'sync' ? 'sync' : '');
              }
              this.retryFailedItems();
              await sleep(60);
              return this.getPublicState();

            case MSG.UPDATE_SETTINGS:
              return this.updateSettings(message.settings);

            case MSG.CLEAR_CASE_HISTORY:
              return this.clearCurrentCaseHistory();

            case MSG.BUILD_SYNC_MANIFEST:
              return this.buildSyncManifest();

            case MSG.FOLDER_SYNC_APPLIED:
              return this.afterFolderSyncApplied();

            case MSG.DOWNLOAD_EVENT:
              this._handleDownloadEvent(message.payload);
              return { ok: true };

            default:
              return null;
          }
        };

        handleAsync()
          .then((res) => sendResponse({ ok: true, state: res }))
          .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }));

        return true; // keep sendResponse channel open
      });
    }
  }

  ns.controller = new UyapContentController();
})(typeof globalThis !== 'undefined' ? globalThis : self);
