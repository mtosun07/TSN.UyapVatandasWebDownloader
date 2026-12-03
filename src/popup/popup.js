(function initKatipPopup() {
  'use strict';

  const {
    MSG,
    RUN_STATUS,
    PORTAL_STATUS,
    DOWNLOAD_MODE,
    FOLDER_LAYOUT_OPTIONS,
    AGREEMENT_PAGE,
    sanitizeSettings,
    isAgreementAccepted,
    readAgreementRecord
  } = globalThis.UyapDownloader;

  const $ = (id) => document.getElementById(id);
  const els = {
    versionText: $('versionText'),
    statusBadge: $('statusBadge'),
    modeNotice: $('modeNotice'),
    warningBanner: $('warningBanner'),
    errorBanner: $('errorBanner'),
    checkpointBanner: $('checkpointBanner'),

    agreementCard: $('agreementCard'),
    openAgreementBtn: $('openAgreementBtn'),
    readAgreementBtn: $('readAgreementBtn'),

    portalNoticeCard: $('portalNoticeCard'),
    portalNoticeText: $('portalNoticeText'),
    activateEvrakTabBtn: $('activateEvrakTabBtn'),
    refreshBtn: $('refreshBtn'),

    caseCard: $('caseCard'),
    caseKind: $('caseKind'),
    caseNumber: $('caseNumber'),
    caseCourt: $('caseCourt'),
    rescanBtn: $('rescanBtn'),
    mainDocCount: $('mainDocCount'),
    attachmentCount: $('attachmentCount'),
    totalUniqueCount: $('totalUniqueCount'),
    paginationText: $('paginationText'),
    scanAllPagesBtn: $('scanAllPagesBtn'),
    completedHistoryRow: $('completedHistoryRow'),
    completedHistoryText: $('completedHistoryText'),
    clearHistoryBtn: $('clearHistoryBtn'),
    dedupNoteRow: $('dedupNoteRow'),
    dedupNoteText: $('dedupNoteText'),

    progressCard: $('progressCard'),
    progressMeter: $('progressMeter'),
    progressPercentText: $('progressPercentText'),
    progressCountText: $('progressCountText'),
    progressBarFill: $('progressBarFill'),
    dlCompletedCount: $('dlCompletedCount'),
    dlSkippedCount: $('dlSkippedCount'),
    dlFailedCount: $('dlFailedCount'),
    dlPagePill: $('dlPagePill'),
    currentActionText: $('currentActionText'),

    startBtn: $('startBtn'),
    activeControlsRow: $('activeControlsRow'),
    pauseBtn: $('pauseBtn'),
    resumeBtn: $('resumeBtn'),
    stopBtn: $('stopBtn'),
    retryFailedBtn: $('retryFailedBtn'),

    folderSyncBtn: $('folderSyncBtn'),
    failedSection: $('failedSection'),
    failedSummaryCount: $('failedSummaryCount'),
    failedList: $('failedList'),

    rootFolderInput: $('rootFolderInput'),
    rootFolderField: $('rootFolderField'),
    locationText: $('locationText'),
    changeLocationBtn: $('changeLocationBtn'),
    locationWarning: $('locationWarning'),
    renewLocationBtn: $('renewLocationBtn'),
    concurrencySelect: $('concurrencySelect'),
    delayInput: $('delayInput'),
    skipCompletedCheckbox: $('skipCompletedCheckbox'),
    layoutOptions: $('layoutOptions'),
    layoutPreview: $('layoutPreview'),
    dedupRecentCheckbox: $('dedupRecentCheckbox'),
    showOverlayCheckbox: $('showOverlayCheckbox'),

    settingsSection: $('settingsSection'),
    logsSection: $('logsSection'),
    logsList: $('logsList')
  };

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  /* Folder layout options (radio group) with a small example of the resulting names */
  const LAYOUT_PREVIEWS = {
    sideBySide: [
      '…\\2024-999 (Hukuk Dava Dosyası)\\Genel Müzekkere\\',
      '  20240416-1101-genelmuzekkere-anaevrak.udf',
      '  20240416-1101-genelmuzekkere-ek-001.pdf',
      '  20240420-1102-genelmuzekkere.udf'
    ],
    withAttachments: [
      '…\\2024-999 (Hukuk Dava Dosyası)\\Genel Müzekkere\\',
      '  20240416-1101-genelmuzekkere\\',
      '    20240416-1101-genelmuzekkere-anaevrak.udf',
      '    20240416-1101-genelmuzekkere-ek-001.pdf',
      '  20240420-1102-genelmuzekkere.udf'
    ],
    perDocument: [
      '…\\2024-999 (Hukuk Dava Dosyası)\\Genel Müzekkere\\',
      '  20240416-1101-genelmuzekkere\\',
      '    20240416-1101-genelmuzekkere-anaevrak.udf',
      '    20240416-1101-genelmuzekkere-ek-001.pdf',
      '  20240420-1102-genelmuzekkere\\',
      '    20240420-1102-genelmuzekkere.udf'
    ],
    singleFolder: [
      '…\\2024-999 - Örnek 1. Asliye Hukuk Mahkemesi\\',
      '  20240416-2024-999-hukukdavadosyasi-1101-genelmuzekkere-anaevrak.udf',
      '  20240416-2024-999-hukukdavadosyasi-1101-genelmuzekkere-ek-001.pdf',
      '  20240420-2024-999-hukukdavadosyasi-1102-genelmuzekkere.udf'
    ]
  };

  const layoutRadios = FOLDER_LAYOUT_OPTIONS.map((opt, index) => {
    const label = document.createElement('label');
    label.className = 'layout-option';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'folderLayout';
    input.value = opt.value;
    input.checked = index === 0;
    const text = document.createElement('span');
    const title = document.createElement('span');
    title.className = 'layout-option-title';
    title.textContent = index === 0 ? `${opt.title} (önerilen)` : opt.title;
    const desc = document.createElement('span');
    desc.className = 'layout-option-desc';
    desc.textContent = opt.description;
    text.append(title, desc);
    label.append(input, text);
    els.layoutOptions.append(label);
    return input;
  });

  function selectedLayout() {
    const checked = layoutRadios.find((r) => r.checked);
    return checked ? checked.value : FOLDER_LAYOUT_OPTIONS[0].value;
  }

  function renderLayoutPreview(value) {
    els.layoutPreview.textContent = (LAYOUT_PREVIEWS[value] || LAYOUT_PREVIEWS.sideBySide).join('\n');
  }

  function setSelectedLayout(value) {
    const target = layoutRadios.find((r) => r.value === value) || layoutRadios[0];
    target.checked = true;
    renderLayoutPreview(target.value);
  }
  renderLayoutPreview(selectedLayout());

  let activeTabId = null;
  let activeTabUrl = '';
  let settingsInitialized = false;
  let agreementPending = false;
  let pollInterval = null;

  try {
    els.versionText.textContent = `v${chrome.runtime.getManifest().version.replace(/\.0$/, '')}`;
  } catch {
    // ignore
  }

  function show(el, visible) {
    el.hidden = !visible;
  }

  function setNotice(el, text) {
    el.textContent = text || '';
    el.hidden = !text;
  }

  function setStatus(text, tone) {
    els.statusBadge.textContent = text;
    els.statusBadge.dataset.tone = tone;
  }

  /**
   * "2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası"
   *   -> { number: "2024/999", court: "Örnek 1. Asliye Hukuk Mahkemesi", kind: "Hukuk Dava Dosyası" }
   */
  function splitCaseTitle(title) {
    const parts = String(title || '').split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2 && /\d/.test(parts[0])) {
      return { number: parts[0], court: parts[1], kind: parts.slice(2).join(' - ') || 'Dava dosyası' };
    }
    return { number: String(title || 'Açık dava dosyası'), court: '', kind: 'Dava dosyası' };
  }

  async function resolveTargetTab() {
    const params = new URLSearchParams(window.location.search);
    const explicitTabId = Number.parseInt(params.get('tabId') || '', 10);
    if (Number.isFinite(explicitTabId) && explicitTabId > 0) {
      return chrome.tabs.get(explicitTabId);
    }
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs && tabs[0] ? tabs[0] : null;
  }

  async function sendToTab(type, payload = {}) {
    if (!activeTabId) return null;
    try {
      const resp = await chrome.tabs.sendMessage(activeTabId, { type, ...payload });
      if (resp && resp.ok && resp.state) {
        renderState(resp.state);
      } else if (resp && !resp.ok && resp.error) {
        setNotice(els.errorBanner, resp.error);
      }
      return resp;
    } catch (err) {
      setNotice(els.errorBanner, err && err.message ? err.message : 'UYAP sekmesiyle bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.');
      return null;
    }
  }

  function collectSettingsFromForm() {
    return sanitizeSettings({
      rootFolderName: els.rootFolderInput.value,
      maxConcurrency: Number.parseInt(els.concurrencySelect.value, 10),
      delayMs: Number.parseInt(els.delayInput.value, 10),
      skipCompleted: els.skipCompletedCheckbox.checked,
      folderLayout: selectedLayout(),
      deduplicateRecentFolder: els.dedupRecentCheckbox.checked,
      showInPageOverlay: els.showOverlayCheckbox.checked
    });
  }

  function populateSettingsForm(settings) {
    if (!settings || settingsInitialized) return;
    settingsInitialized = true;
    els.rootFolderInput.value = settings.rootFolderName || 'UYAP_Evraklar';
    els.concurrencySelect.value = String(settings.maxConcurrency || 1);
    els.delayInput.value = String(settings.delayMs || 600);
    els.skipCompletedCheckbox.checked = settings.skipCompleted !== false;
    setSelectedLayout(settings.folderLayout);
    els.dedupRecentCheckbox.checked = settings.deduplicateRecentFolder !== false;
    els.showOverlayCheckbox.checked = settings.showInPageOverlay !== false;
  }

  function renderNotReady(portalStatus, message, canActivateTab = false) {
    setStatus(portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE ? 'Evrak sekmesi kapalı' : 'Dosya açık değil', 'neutral');
    show(els.portalNoticeCard, true);
    els.portalNoticeText.textContent = message || 'UYAP Vatandaş Portal’da bir dava dosyası açın.';
    show(els.activateEvrakTabBtn, canActivateTab);

    show(els.caseCard, false);
    show(els.progressCard, false);
    show(els.startBtn, false);
    show(els.activeControlsRow, false);
    show(els.retryFailedBtn, false);
    show(els.folderSyncBtn, false);
  }

  function renderState(state) {
    if (!state || agreementPending) return;
    populateSettingsForm(state.settings);

    setNotice(els.warningBanner, state.warningBanner || '');
    setNotice(els.errorBanner, state.runStatus === RUN_STATUS.ERROR ? state.lastError : '');

    if (state.downloadMode === DOWNLOAD_MODE.FALLBACK_API_DOWNLOAD) {
      setNotice(els.modeNotice, 'Chrome indirme olayları alınamadığı için evraklar doğrudan indirme yoluyla kaydediliyor.');
    } else if (state.downloadMode === DOWNLOAD_MODE.FALLBACK_ANCHOR_SAVE) {
      setNotice(els.modeNotice, 'Chrome indirme olayları alınamadığı için evraklar tarayıcı üzerinden doğrudan kaydediliyor.');
    } else {
      setNotice(els.modeNotice, '');
    }

    const isWorking =
      state.runStatus === RUN_STATUS.RUNNING ||
      state.runStatus === RUN_STATUS.PAUSED ||
      state.runStatus === RUN_STATUS.STOPPING ||
      state.runStatus === RUN_STATUS.SCANNING;

    if (
      !isWorking &&
      state.portalStatus !== PORTAL_STATUS.READY &&
      state.portalStatus !== PORTAL_STATUS.EMPTY_CASE
    ) {
      if (state.caseInfo && state.caseInfo.title && state.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE) {
        renderNotReady(
          state.portalStatus,
          `“${state.caseInfo.title}” açık. Evrakları görmek için Evrak sekmesine geçin.`,
          true
        );
      } else {
        renderNotReady(state.portalStatus, state.portalMessage, false);
      }
      return;
    }

    show(els.portalNoticeCard, false);
    show(els.caseCard, true);

    const isSessionPause = state.runStatus === RUN_STATUS.PAUSED && state.pauseReason === 'SESSION_EXPIRED';
    switch (state.runStatus) {
      case RUN_STATUS.RUNNING:
        setStatus('İndiriliyor', 'busy');
        break;
      case RUN_STATUS.SCANNING:
        setStatus('Sayfalar taranıyor', 'busy');
        break;
      case RUN_STATUS.STOPPING:
        setStatus('Durduruluyor', 'busy');
        break;
      case RUN_STATUS.PAUSED:
        setStatus(isSessionPause ? 'Oturum sona erdi' : 'Duraklatıldı', isSessionPause ? 'error' : 'warn');
        break;
      case RUN_STATUS.COMPLETED:
        setStatus('Tamamlandı', 'ok');
        break;
      case RUN_STATUS.COMPLETED_WITH_ERRORS:
      case RUN_STATUS.ERROR:
        setStatus('Hatalı evrak var', 'error');
        break;
      default:
        setStatus(state.portalStatus === PORTAL_STATUS.EMPTY_CASE ? 'Evrak yok' : 'Hazır', 'ok');
        break;
    }

    // Interrupted-by-session-timeout notice (survives page reload / re-login)
    const cp = state.sessionCheckpoint;
    if (cp && !isWorking) {
      const when = cp.pausedAt ? new Date(cp.pausedAt).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '';
      setNotice(
        els.checkpointBanner,
        `Önceki indirme${when ? ` (${when})` : ''} UYAP oturumu sona erdiği için yarıda kaldı` +
          `${cp.totalCount ? `: ${fmt(cp.completedCount)} / ${fmt(cp.totalCount)}` : ''}. ` +
          'Giriş yaptıysanız “Kalanları indir” ile devam edin; tamamlanan evraklar atlanır.'
      );
    } else {
      setNotice(els.checkpointBanner, '');
    }

    // Case folder
    const title = (state.caseInfo && state.caseInfo.title) || '';
    const parts = splitCaseTitle(title);
    els.caseNumber.textContent = parts.number;
    els.caseCourt.textContent = parts.court;
    show(els.caseCourt, Boolean(parts.court));
    els.caseKind.textContent = parts.kind;
    els.caseCard.title = title;

    const summary = state.scanSummary || {};
    els.mainDocCount.textContent = fmt(summary.mainDocCount);
    els.attachmentCount.textContent = fmt(summary.attachmentCount);
    els.totalUniqueCount.textContent = fmt(summary.uniqueCount);

    const pag = state.pagination || { currentPage: 1, totalPages: 1, hasPagination: false };
    if (pag.totalPages > 1) {
      if (summary.isAllPagesScanned) {
        els.paginationText.textContent = `${fmt(pag.totalPages)} sayfanın tamamı sayıldı`;
        show(els.scanAllPagesBtn, false);
      } else {
        els.paginationText.textContent = `Sayılan: ${fmt(pag.currentPage)}. sayfa / ${fmt(pag.totalPages)}`;
        show(els.scanAllPagesBtn, !isWorking);
      }
    } else {
      els.paginationText.textContent = 'Tek sayfa';
      show(els.scanAllPagesBtn, false);
    }
    show(els.rescanBtn, !isWorking);

    const prevCompleted = summary.alreadyCompletedCount || 0;
    show(els.completedHistoryRow, prevCompleted > 0);
    els.completedHistoryText.textContent = `${fmt(prevCompleted)} evrak daha önce indirilmiş; yeniden indirilmeyecek.`;

    const dup = summary.duplicateRecentSkipped || 0;
    show(els.dedupNoteRow, dup > 0);
    els.dedupNoteText.textContent = `“Son 20 evrak” klasöründeki ${fmt(dup)} kayıt “Tüm Evraklar” altında da bulunduğu için ayrıca sayılmadı.`;

    // Progress
    const p = state.progress || {};
    const showProgress =
      isWorking ||
      state.runStatus === RUN_STATUS.COMPLETED ||
      state.runStatus === RUN_STATUS.COMPLETED_WITH_ERRORS ||
      state.runStatus === RUN_STATUS.STOPPED ||
      (p.completed || 0) + (p.failed || 0) + (p.skipped || 0) > 0;

    show(els.progressCard, showProgress);
    if (showProgress) {
      const processed = (p.completed || 0) + (p.skipped || 0) + (p.failed || 0);
      const total = Math.max(processed, p.total || summary.uniqueCount || 0);
      const pct = total > 0 ? Math.min(100, Math.floor((processed / total) * 100)) : 0;

      els.progressCountText.textContent = `${fmt(processed)} / ${fmt(total)}`;
      els.progressPercentText.textContent = `%${pct}`;
      els.progressBarFill.style.width = `${pct}%`;
      els.progressMeter.setAttribute('aria-valuenow', String(pct));
      els.progressMeter.dataset.state = state.runStatus === RUN_STATUS.PAUSED ? 'paused' : '';
      els.dlCompletedCount.textContent = fmt(p.completed);
      els.dlSkippedCount.textContent = fmt(p.skipped);
      els.dlFailedCount.textContent = fmt(p.failed);
      els.dlPagePill.textContent = `Sayfa ${fmt(p.currentPage || 1)}/${fmt(p.totalPages || pag.totalPages || 1)}`;
      els.currentActionText.textContent = state.currentActionText || 'Hazır';
    }

    // Controls
    if (state.runStatus === RUN_STATUS.RUNNING || state.runStatus === RUN_STATUS.STOPPING) {
      show(els.startBtn, false);
      show(els.activeControlsRow, true);
      show(els.pauseBtn, true);
      show(els.resumeBtn, false);
      show(els.stopBtn, true);
      show(els.retryFailedBtn, false);
    } else if (state.runStatus === RUN_STATUS.PAUSED) {
      show(els.startBtn, false);
      show(els.activeControlsRow, true);
      show(els.pauseBtn, false);
      show(els.resumeBtn, true);
      show(els.stopBtn, true);
      els.resumeBtn.textContent = isSessionPause ? 'Giriş yaptım, devam et' : 'Devam et';
      show(els.retryFailedBtn, false);
    } else if (state.runStatus === RUN_STATUS.SCANNING) {
      show(els.startBtn, false);
      show(els.activeControlsRow, true);
      show(els.pauseBtn, false);
      show(els.resumeBtn, false);
      show(els.stopBtn, true);
      show(els.retryFailedBtn, false);
    } else {
      const failedCount = state.failedCount || 0;
      show(els.activeControlsRow, false);
      // After a run with failures, retrying them is the one obvious next step.
      show(els.startBtn, !(state.runStatus === RUN_STATUS.COMPLETED_WITH_ERRORS && failedCount > 0));
      const canStart = (summary.uniqueCount || 0) > 0 || pag.totalPages > 1;
      els.startBtn.disabled = !canStart;
      const resumeLike =
        state.runStatus === RUN_STATUS.COMPLETED ||
        state.runStatus === RUN_STATUS.STOPPED ||
        prevCompleted > 0 ||
        Boolean(cp);
      els.startBtn.textContent = resumeLike ? 'Kalanları indir' : 'Tümünü indir';

      show(els.retryFailedBtn, failedCount > 0);
      els.retryFailedBtn.className = `btn btn-wide ${els.startBtn.hidden ? 'btn-primary' : 'btn-secondary'}`;
      els.retryFailedBtn.textContent = `Başarısız ${fmt(failedCount)} evrakı yeniden dene`;
    }
    show(els.folderSyncBtn, !isWorking);

    const disableInputs = state.runStatus === RUN_STATUS.RUNNING || state.runStatus === RUN_STATUS.SCANNING;
    for (const input of [
      els.rootFolderInput,
      els.concurrencySelect,
      els.delayInput,
      els.skipCompletedCheckbox,
      els.dedupRecentCheckbox,
      ...layoutRadios
    ]) {
      input.disabled = disableInputs;
    }

    // Failed list
    const failedCount = state.failedCount || 0;
    show(els.failedSection, failedCount > 0);
    if (failedCount > 0 && Array.isArray(state.failedPreview)) {
      els.failedSummaryCount.textContent = fmt(failedCount);
      els.failedList.replaceChildren(
        ...state.failedPreview.map((f) => {
          const li = document.createElement('li');
          const t = document.createElement('span');
          t.className = 'fail-title';
          t.textContent = f.label;
          const r = document.createElement('span');
          r.className = 'fail-reason';
          r.textContent = `Sayfa ${f.pageNumber || 1}: ${f.error}`;
          li.append(t, r);
          return li;
        })
      );
    }

    // Log
    const logs = Array.isArray(state.recentLogs) ? state.recentLogs.slice(0, 30) : [];
    show(els.logsSection, logs.length > 0);
    els.logsList.replaceChildren(
      ...logs.map((entry) => {
        const li = document.createElement('li');
        li.dataset.level = entry.level || '';
        const time = document.createElement('time');
        time.textContent = new Date(entry.ts).toLocaleTimeString('tr-TR');
        li.append(time, document.createTextNode(entry.text));
        return li;
      })
    );
  }

  function renderAgreementGate() {
    setStatus('Sözleşme onayı bekleniyor', 'warn');
    show(els.agreementCard, true);
    for (const el of [els.portalNoticeCard, els.caseCard, els.progressCard, els.startBtn,
      els.activeControlsRow, els.retryFailedBtn, els.folderSyncBtn, els.settingsSection]) {
      show(el, false);
    }
  }

  async function initializePopup() {
    try {
      if (!isAgreementAccepted(await readAgreementRecord())) {
        agreementPending = true;
        renderAgreementGate();
        return;
      }
      agreementPending = false;
      show(els.agreementCard, false);
      show(els.settingsSection, true);
      const tab = await resolveTargetTab();
      if (!tab || typeof tab.id !== 'number') {
        renderNotReady(PORTAL_STATUS.UNSUPPORTED_TAB, 'Etkin sekme bilgisi alınamadı.');
        return;
      }
      activeTabId = tab.id;
      activeTabUrl = tab.url || '';

      const readyResp = await chrome.runtime.sendMessage({
        type: MSG.ENSURE_CONTENT_READY,
        tabId: activeTabId,
        tabUrl: activeTabUrl
      });

      if (!readyResp || !readyResp.ok) {
        renderNotReady(
          (readyResp && readyResp.portalStatus) || PORTAL_STATUS.UNSUPPORTED_TAB,
          (readyResp && readyResp.message) || 'UYAP Vatandaş Portal sekmesini açın.'
        );
        return;
      }

      if (readyResp.state) {
        renderState(readyResp.state);
      } else {
        await sendToTab(MSG.GET_STATE);
      }
    } catch (err) {
      renderNotReady(PORTAL_STATUS.UNSUPPORTED_TAB, err && err.message ? err.message : 'Eklenti başlatılamadı.');
    }
  }

  els.refreshBtn.addEventListener('click', () => initializePopup());
  els.rescanBtn.addEventListener('click', () => sendToTab(MSG.SCAN_CURRENT_PAGE, { expandFolders: true }));
  els.activateEvrakTabBtn.addEventListener('click', () => sendToTab(MSG.ACTIVATE_EVRAK_TAB));
  els.scanAllPagesBtn.addEventListener('click', () => sendToTab(MSG.SCAN_ALL_PAGES));

  els.startBtn.addEventListener('click', async () => {
    // A chosen download folder whose access lapsed (Chrome restart) is renewed right here, with
    // the click as the required user gesture; the run is not started without it.
    if (!(await ensureLocationAccess())) return;
    sendToTab(MSG.START_BATCH, { settings: collectSettingsFromForm() });
  });

  els.pauseBtn.addEventListener('click', () => sendToTab(MSG.PAUSE_BATCH));
  els.resumeBtn.addEventListener('click', async () => {
    if (!(await ensureLocationAccess())) return;
    sendToTab(MSG.RESUME_BATCH);
  });
  els.stopBtn.addEventListener('click', () => sendToTab(MSG.STOP_BATCH));
  els.retryFailedBtn.addEventListener('click', () => sendToTab(MSG.RETRY_FAILED));
  els.clearHistoryBtn.addEventListener('click', () => sendToTab(MSG.CLEAR_CASE_HISTORY));

  els.folderSyncBtn.addEventListener('click', async () => {
    if (!activeTabId) return;
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/sync/sync.html?tabId=${activeTabId}`) });
    window.close();
  });

  // Settings are stored right away (also when the popup is closed while typing, before a "change"
  // event could fire) and then handed to the UYAP tab.
  const persistSettings = async () => {
    const next = sanitizeSettings(collectSettingsFromForm());
    try {
      const key = globalThis.UyapDownloader.STORAGE_KEYS.SETTINGS;
      const stored = await chrome.storage.local.get(key);
      await chrome.storage.local.set({ [key]: { ...((stored && stored[key]) || {}), ...next } });
    } catch {
      // The UYAP tab still receives the settings below
    }
    return next;
  };
  const onSettingChanged = async () => {
    const next = await persistSettings();
    sendToTab(MSG.UPDATE_SETTINGS, { settings: next });
  };
  let rootInputTimer = null;
  els.rootFolderInput.addEventListener('input', () => {
    clearTimeout(rootInputTimer);
    rootInputTimer = setTimeout(persistSettings, 250);
  });

  // Download location (folder chosen on the "İndirme yeri" page)
  const { FOLDER_KEYS, loadFolderRecord, folderPermission } = globalThis.UyapDownloader.folderStore;
  async function renderLocation() {
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
    if (!rec || !rec.handle) {
      els.locationText.textContent = 'Chrome indirme klasörü';
      els.locationText.title = '';
      els.locationWarning.hidden = true;
      els.rootFolderField.hidden = false;
      return;
    }
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    els.locationText.textContent = rec.handle.name;
    els.locationText.title = `Seçilen klasör: ${rec.handle.name}`;
    els.locationWarning.hidden = permission === 'granted';
    els.rootFolderField.hidden = true;
  }
  const openFolderPage = (renew = false) => {
    chrome.tabs.create({ url: chrome.runtime.getURL(`src/folder/folder.html${renew ? '?renew=1' : ''}`) });
    window.close();
  };

  /**
   * Returns true when downloads can be written: Chrome's download folder is used, or the chosen
   * folder is (again) accessible. Chrome then offers "allow on every visit"; once chosen, the
   * question is not asked again after a restart.
   */
  async function ensureLocationAccess() {
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
    if (!rec || !rec.handle) return true;
    let permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    if (permission !== 'granted') {
      permission = await folderPermission(rec.handle, true).catch(() => 'denied');
    }
    if (permission === 'granted') {
      await chrome.runtime.sendMessage({ type: MSG.ENSURE_WRITER }).catch(() => null);
      renderLocation();
      return true;
    }
    openFolderPage(true);
    return false;
  }

  els.changeLocationBtn.addEventListener('click', () => openFolderPage(false));
  els.renewLocationBtn.addEventListener('click', async () => {
    if (await ensureLocationAccess()) setNotice(els.errorBanner, '');
  });
  renderLocation();
  for (const input of [
    els.rootFolderInput,
    els.concurrencySelect,
    els.delayInput,
    els.skipCompletedCheckbox,
    els.dedupRecentCheckbox,
    els.showOverlayCheckbox,
    ...layoutRadios
  ]) {
    input.addEventListener('change', onSettingChanged);
  }
  for (const radio of layoutRadios) {
    radio.addEventListener('change', () => renderLayoutPreview(selectedLayout()));
  }

  const openAgreementPage = () => {
    chrome.tabs.create({ url: chrome.runtime.getURL(AGREEMENT_PAGE) });
    window.close();
  };
  els.openAgreementBtn.addEventListener('click', openAgreementPage);
  els.readAgreementBtn.addEventListener('click', openAgreementPage);

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg && msg.type === MSG.STATE_PUSH && msg.state) {
      if (!sender.tab || sender.tab.id === activeTabId) {
        renderState(msg.state);
      }
    }
  });

  pollInterval = setInterval(() => {
    if (!activeTabId || agreementPending) return;
    chrome.tabs
      .sendMessage(activeTabId, { type: MSG.GET_STATE })
      .then((resp) => {
        if (resp && resp.ok && resp.state) renderState(resp.state);
      })
      .catch(() => {});
  }, 2000);

  window.addEventListener('pagehide', () => {
    if (pollInterval) clearInterval(pollInterval);
  });

  initializePopup();
})();
