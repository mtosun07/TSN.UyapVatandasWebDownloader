(function initKatipPopup() {
  'use strict';

  const {
    MSG,
    RUN_STATUS,
    PORTAL_STATUS,
    DOWNLOAD_MODE,
    AGREEMENT_PAGE,
    isAgreementAccepted,
    readAgreementRecord,
    SHORTENING_MODES
  } = globalThis.UyapDownloader;
  const ns = globalThis.UyapDownloader;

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

    portalNoticeCard: $('portalNoticeCard'),
    portalNoticeText: $('portalNoticeText'),
    lastRunText: $('lastRunText'),
    activateEvrakTabBtn: $('activateEvrakTabBtn'),
    refreshBtn: $('refreshBtn'),

    caseCard: $('caseCard'),
    caseLoading: $('caseLoading'),
    caseLoadingHint: $('caseLoadingHint'),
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
    historyBlock: $('historyBlock'),
    historyCase: $('historyCase'),
    historyConfirm: $('historyConfirm'),
    historyConfirmTitle: $('historyConfirmTitle'),
    historyEffect: $('historyEffect'),
    historyYesBtn: $('historyYesBtn'),
    historyNoBtn: $('historyNoBtn'),
    historyDone: $('historyDone'),
    dedupNoteRow: $('dedupNoteRow'),
    dedupNoteText: $('dedupNoteText'),
    pendingAttachmentsRow: $('pendingAttachmentsRow'),
    pendingAttachmentsText: $('pendingAttachmentsText'),
    notShownRow: $('notShownRow'),
    notShownText: $('notShownText'),
    newDocsRow: $('newDocsRow'),
    newDocsText: $('newDocsText'),
    onlyNewBtn: $('onlyNewBtn'),
    selectBtn: $('selectBtn'),
    multiBtn: $('multiBtn'),
    workStrips: $('workStrips'),
    hearingsBtn: $('hearingsBtn'),
    watchStrip: $('watchStrip'),
    watchStateText: $('watchStateText'),
    watchRemind: $('watchRemind'),
    watchRemindText: $('watchRemindText'),
    watchAckBtn: $('watchAckBtn'),
    watchSkipBtn: $('watchSkipBtn'),
    watchDropBtn: $('watchDropBtn'),
    watchDropAsk: $('watchDropAsk'),
    watchDropText: $('watchDropText'),
    watchDropYesBtn: $('watchDropYesBtn'),
    watchDropNoBtn: $('watchDropNoBtn'),
    watchNote: $('watchNote'),
    watchOpenBtn: $('watchOpenBtn'),
    watchCheckBtn: $('watchCheckBtn'),
    watchNowBtn: $('watchNowBtn'),
    watchNewBtn: $('watchNewBtn'),
    watchCaseBtn: $('watchCaseBtn'),
    watchCaseTitle: $('watchCaseTitle'),
    watchCaseDesc: $('watchCaseDesc'),
    watchResult: $('watchResult'),
    watchRemoved: $('watchRemoved'),
    watchBtn: $('watchBtn'),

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
    skipFailingBtn: $('skipFailingBtn'),
    stopBtn: $('stopBtn'),
    retryFailedBtn: $('retryFailedBtn'),

    folderSyncBtn: $('folderSyncBtn'),
    failedSection: $('failedSection'),
    typeCheckLine: $('typeCheckLine'),
    finishSummary: $('finishSummary'),
    finishList: $('finishList'),
    openFolderBtn: $('openFolderBtn'),
    openIndexBtn: $('openIndexBtn'),
    lastDownloadRow: $('lastDownloadRow'),
    lastDownloadText: $('lastDownloadText'),
    caseIndexBtn: $('caseIndexBtn'),
    placeWarn: $('placeWarn'),
    casesBtn: $('casesBtn'),
    notesBtn: $('notesBtn'),
    remindersBtn: $('remindersBtn'),
    remindersDesc: $('remindersDesc'),
    remStrip: $('remStrip'),
    remStateText: $('remStateText'),
    remDueList: $('remDueList'),
    remMoreText: $('remMoreText'),
    remOpenBtn: $('remOpenBtn'),
    notesDesc: $('notesDesc'),
    caseNotesRow: $('caseNotesRow'),
    caseNotesText: $('caseNotesText'),
    caseNotesBtn: $('caseNotesBtn'),
    caseNoteAddBtn: $('caseNoteAddBtn'),
    hiddenBtn: $('hiddenBtn'),
    zipBtn: $('zipBtn'),
    mergeBtn: $('mergeBtn'),
    finishApprovals: $('finishApprovals'),
    finishApprovalList: $('finishApprovalList'),
    approveArchivesBtn: $('approveArchivesBtn'),
    typeCheckSection: $('typeCheckSection'),
    typeCheckCount: $('typeCheckCount'),
    typeCheckList: $('typeCheckList'),
    failedSummaryCount: $('failedSummaryCount'),
    failedList: $('failedList'),

    runSettingsLock: $('runSettingsLock'),
    locationMissing: $('locationMissing'),
    chooseLocationBtn: $('chooseLocationBtn'),

    namingCard: $('namingCard'),
    namingText: $('namingText'),
    namingForm: $('namingForm'),
    namingOptions: $('namingOptions'),
    namingError: $('namingError'),
    namingSubmitBtn: $('namingSubmitBtn'),
    heldNotice: $('heldNotice'),
    heldText: $('heldText'),
    heldWriteBtn: $('heldWriteBtn'),
    heldDone: $('heldDone'),

    settingsBtn: $('settingsBtn'),
    footSettingsBtn: $('footSettingsBtn'),
    queuePageBtn: $('queuePageBtn'),
    logsSection: $('logsSection'),
    logsList: $('logsList'),
    logsEmpty: $('logsEmpty'),
    logsAllLink: $('logsAllLink')
  };

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  /* A case without a download history: the run waits for the answer to the check before it */
  let preCheckKey = '';
  function renderPreCheck(pc) {
    const card = $('preCheckCard');
    show(card, Boolean(pc));
    const key = pc ? JSON.stringify(pc) : '';
    if (key === preCheckKey) return;
    preCheckKey = key;
    if (!pc) return;
    $('preCheckText').textContent = pc.text || '';
    $('preCheckButtons').replaceChildren(...(pc.buttons || []).map((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `btn ${b.primary ? 'btn-primary' : 'btn-secondary'}`;
      btn.textContent = b.label;
      btn.addEventListener('click', () => {
        sendToTab(MSG.RESOLVE_PRECHECK, { choice: b.id });
      });
      return btn;
    }));
  }

  /* Long paths: the run waits for one of the offered ways of shortening */
  let namingRenderKey = '';
  function renderNamingCard(decision) {
    show(els.namingCard, Boolean(decision));
    if (!decision) {
      namingRenderKey = '';
      return;
    }
    const key = JSON.stringify({ ...decision, errorText: '' });
    setNotice(els.namingError, decision.errorText || '');
    if (key === namingRenderKey) return; // keep what the user is typing
    namingRenderKey = key;

    const opts = decision.options || {};
    els.namingText.textContent =
      `${fmt(decision.overflowCount)} dosyanın yolu ${fmt(decision.limit)} karakter sınırını aşıyor ` +
      `(en uzunu ${fmt(decision.longest)} karakter). Windows bu uzunluktaki yolları açamayabilir. ` +
      'İndirme, aşağıdaki seçeneklerden biri seçilene kadar bekler; seçim bu dava dosyası için saklanır.';

    const caseOpt = opts[SHORTENING_MODES.CASE_FOLDER] || { feasible: false };
    const eqOpt = opts[SHORTENING_MODES.EQUALIZE] || { feasible: false, changes: [] };
    const unOpt = opts[SHORTENING_MODES.UNIFORM] || { feasible: false, changes: [] };

    const items = [];
    const addOption = (mode, title, description, feasible, extra) => {
      const label = document.createElement('label');
      label.className = 'layout-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'namingMode';
      input.value = mode;
      input.disabled = !feasible;
      const text = document.createElement('span');
      const t = document.createElement('span');
      t.className = 'layout-option-title';
      t.textContent = title;
      const d = document.createElement('span');
      d.className = 'layout-option-desc';
      d.textContent = description;
      text.append(t, d);
      if (extra) text.append(extra);
      label.append(input, text);
      items.push(label);
      return input;
    };

    // 1) a shorter case folder name
    const caseExtra = document.createElement('span');
    caseExtra.className = 'naming-extra';
    const caseInput = document.createElement('input');
    caseInput.type = 'text';
    caseInput.className = 'naming-input';
    caseInput.id = 'namingCaseFolderInput';
    caseInput.autocomplete = 'off';
    caseInput.value = decision.caseFolderName || '';
    caseInput.setAttribute('aria-label', 'Yeni dava klasörü adı');
    const count = document.createElement('span');
    count.className = 'naming-count';
    const updateCount = () => {
      const len = Array.from(caseInput.value.trim()).length;
      count.textContent = `${fmt(len)} / en fazla ${fmt(caseOpt.maxLength || 0)} karakter`;
      count.dataset.over = len > (caseOpt.maxLength || 0) ? '1' : '';
    };
    caseInput.addEventListener('input', updateCount);
    updateCount();
    caseExtra.append(caseInput, count);
    const caseRadio = addOption(
      SHORTENING_MODES.CASE_FOLDER,
      'Dava klasörünün adını kısalt',
      caseOpt.feasible
        ? `Dosya adları değişmez. Dava klasörü “${decision.caseFolderName}” (${fmt(caseOpt.currentLength)} karakter) yerine en fazla ${fmt(caseOpt.maxLength)} karakterlik bir adla açılır.`
        : 'Dava klasörünün adı kısaltılarak bütün yollar sınırın altına inmiyor.',
      caseOpt.feasible,
      caseOpt.feasible ? caseExtra : null
    );
    caseInput.addEventListener('focus', () => {
      if (!caseRadio.disabled) caseRadio.checked = true;
    });

    const typesNote = decision.typesInFoldersOnly
      ? 'Uzun yollardaki dosya adlarında evrak türü yer almıyor (tür, UYAP’taki evrak türü klasöründen anlaşılıyor); bu yüzden evrak türlerini kısaltmak yolu kısaltmaz.'
      : 'Evrak türleri kısaltılarak bütün yollar sınırın altına inmiyor.';
    const changeList = (changes) => {
      const ul = document.createElement('ul');
      ul.className = 'naming-changes';
      for (const c of changes) {
        const li = document.createElement('li');
        li.textContent = `${c.from} → ${c.to}`;
        ul.append(li);
      }
      return ul;
    };

    // 2) the longest document types to one common length
    addOption(
      SHORTENING_MODES.EQUALIZE,
      'Dosya adlarında en uzun evrak türlerini kısalt',
      eqOpt.feasible
        ? `Klasör adları değişmez. ${fmt(eqOpt.maxTypeLength)} karakterden uzun evrak türleri, dosya adlarında ${fmt(eqOpt.maxTypeLength)} karaktere indirilir; aynı türdeki her dosyada aynı kısaltma kullanılır.`
        : typesNote,
      eqOpt.feasible,
      eqOpt.feasible ? changeList(eqOpt.changes) : null
    );

    // 3) every document type by the same amount
    addOption(
      SHORTENING_MODES.UNIFORM,
      'Dosya adlarında bütün evrak türlerini eşit kısalt',
      unOpt.feasible
        ? `Klasör adları değişmez. Her evrak türü, dosya adlarında ${fmt(unOpt.cutBy)} karakter kısaltılır (en az 4 karakter kalır); aynı türdeki her dosyada aynı kısaltma kullanılır.`
        : typesNote,
      unOpt.feasible,
      unOpt.feasible ? changeList(unOpt.changes) : null
    );

    // 4) both: a shorter case folder name, then the longest types as far as still needed
    const comOpt = opts[SHORTENING_MODES.COMBINED] || { feasible: false };
    const comExtra = document.createElement('span');
    comExtra.className = 'naming-extra';
    const comInput = document.createElement('input');
    comInput.type = 'text';
    comInput.className = 'naming-input';
    comInput.id = 'namingCombinedFolderInput';
    comInput.autocomplete = 'off';
    comInput.value = decision.caseFolderName || '';
    comInput.setAttribute('aria-label', 'Yeni dava klasörü adı');
    const comCount = document.createElement('span');
    comCount.className = 'naming-count';
    const updateComCount = () => {
      const len = Array.from(comInput.value.trim()).length;
      comCount.textContent = `${fmt(len)} / en fazla ${fmt(comOpt.maxLength || 0)} karakter`;
      comCount.dataset.over = len > (comOpt.maxLength || 0) ? '1' : '';
    };
    comInput.addEventListener('input', updateComCount);
    updateComCount();
    comExtra.append(comInput, comCount);
    const comRadio = addOption(
      SHORTENING_MODES.COMBINED,
      'Dava klasörünün adını kısalt, gerekirse evrak türlerini de',
      comOpt.feasible
        ? 'Dava klasörü girilen adla açılır. Yollar yine sınırı aşarsa, dosya adlarında en uzun evrak türleri gereken ortak uzunluğa indirilir. Klasör adı ne kadar kısa olursa evrak türleri o kadar az kısaltılır.'
        : 'Dava klasörünün adı ve evrak türleri birlikte kısaltılsa da bütün yollar sınırın altına inmiyor.',
      comOpt.feasible,
      comOpt.feasible ? comExtra : null
    );
    comInput.addEventListener('focus', () => {
      if (!comRadio.disabled) comRadio.checked = true;
    });

    els.namingOptions.replaceChildren(...items);
    const first = els.namingOptions.querySelector('input[type="radio"]:not(:disabled)');
    if (first) first.checked = true;
  }

  els.namingForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const checked = els.namingOptions.querySelector('input[name="namingMode"]:checked');
    if (!checked) return;
    const choice = { mode: checked.value };
    if (checked.value === SHORTENING_MODES.CASE_FOLDER || checked.value === SHORTENING_MODES.COMBINED) {
      const input = document.getElementById(
        checked.value === SHORTENING_MODES.CASE_FOLDER ? 'namingCaseFolderInput' : 'namingCombinedFolderInput'
      );
      choice.caseFolderName = input ? input.value.trim() : '';
    }
    sendToTab(MSG.RESOLVE_NAMING, { choice });
  });

  let activeTabId = null;
  let tabReady = false;
  let activeTabUrl = '';
  let agreementPending = false;
  // Download location is a folder chosen by the user: skipping then follows the folder.
  let locationIsFolder = false;
  let pollInterval = null;

  try {
    els.versionText.textContent = `v${chrome.runtime.getManifest().version.replace(/\.0$/, '')}`;
  } catch {
    // ignore
  }

  /** True when the user has text selected inside el (rebuilding el would drop the selection). */
  function hasSelectionIn(el) {
    const sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
    const node = sel.getRangeAt(0).commonAncestorContainer;
    return el.contains(node) || node.contains(el);
  }

  /** Replaces el's children with build()'s nodes only when key changed and nothing is selected in it. */
  function replaceListIfChanged(el, key, build) {
    if (el.dataset.renderKey === key || hasSelectionIn(el)) return;
    el.dataset.renderKey = key;
    el.replaceChildren(...build());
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

  let pendingApprovalPaths = [];

  /**
   * Until the tab answers with the counts, the popup says that they are being made. A quick answer
   * shows nothing of it; the case card, when already there, stays.
   */
  let loadingTimers = [];
  function startLoading() {
    stopLoading();
    loadingTimers = [
      setTimeout(() => {
        setStatus('Evraklar sayılıyor', 'busy');
        if (!els.caseCard.hidden) return;
        show(els.portalNoticeCard, false);
        els.caseLoadingHint.hidden = true;
        show(els.caseLoading, true);
      }, 200),
      setTimeout(() => { els.caseLoadingHint.hidden = false; }, 4000)
    ];
  }

  function stopLoading() {
    for (const t of loadingTimers) clearTimeout(t);
    loadingTimers = [];
    show(els.caseLoading, false);
  }

  async function sendToTab(type, payload = {}) {
    if (!activeTabId) return null;
    setNotice(els.errorBanner, shownStateError);
    try {
      const resp = await chrome.tabs.sendMessage(activeTabId, { type, ...payload });
      stopLoading();
      if (resp && resp.ok && resp.state) {
        renderState(resp.state);
        // Another work goes on in a UYAP tab: this one waits in the line
        if (resp.queued) ns.notify.show({ tone: 'info', key: 'sira', text: resp.queued.text });
      } else if (resp && !resp.ok && resp.error) {
        setNotice(els.errorBanner, resp.error);
      }
      return resp;
    } catch (err) {
      stopLoading();
      setNotice(els.errorBanner, 'UYAP sekmesiyle bağlantı kurulamadı. Sayfayı yenileyip tekrar deneyin.');
      return null;
    }
  }

  /* The state of the UYAP tab in view, as told last. */
  let tabState = null;
  const myQueue = () => {
    const q = tabState && tabState.queue;
    // One that gave way is led by its own strip: the window's buttons are for what the tab does now
    if (ns.workUi.queueGaveWay()) return null;
    return q && q.mine && ['running', 'paused'].includes(q.state) ? q : null;
  };

  /**
   * The works in the UYAP tabs, in any of them. The download of the tab in view is shown by the window
   * itself; the queue this tab runs is led with the window's own buttons.
   */
  function drawWorks() {
    ns.workUi.popupStrip(els.workStrips, {
      shown: (job) => !(job.source === `tab:${activeTabId}` && ['download', 'scan'].includes(job.kind)),
      led: (job) => job.kind === 'queue' && Boolean(myQueue()),
      extra: (job) => {
        const q = job.kind === 'queue' ? myQueue() : null;
        const onCase = q && q.current && q.phase !== 'merge' && [RUN_STATUS.RUNNING, RUN_STATUS.PAUSED, RUN_STATUS.AWAITING_DECISION].includes(tabState.runStatus);
        if (!onCase) return [];
        const link = (text, act, how) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'link';
          b.dataset.act = act;
          b.textContent = text;
          b.addEventListener('click', () => sendToTab(MSG.QUEUE_LEAVE_CASE, { how }));
          return b;
        };
        return [link('Bu davayı atla', 'skip', 'skip'), ...(q.waiting > 1 ? [link('Bu davayı en sona bırak', 'defer', 'defer')] : [])];
      }
    });
  }

  /** The buttons and the strip of the queue follow the tab's state. */
  function renderQueue(state) {
    tabState = state || null;
    els.stopBtn.textContent = myQueue() ? 'Kuyruğu durdur' : 'Durdur';
    drawWorks();
  }

  function renderNotReady(portalStatus, message, canActivateTab = false, historyState = null) {
    show(els.multiBtn, false);
    stopLoading();
    setStatus({
      [PORTAL_STATUS.EVRAK_TAB_INACTIVE]: 'Evrak sekmesi kapalı',
      [PORTAL_STATUS.EVRAK_TAB_NOT_SHOWN]: 'Evraklar gösterilmiyor'
    }[portalStatus] || 'Dosya açık değil', 'neutral');
    show(els.portalNoticeCard, true);
    els.portalNoticeText.textContent = message || 'UYAP Vatandaş Portal’da bir dava dosyası açın.';
    show(els.activateEvrakTabBtn, canActivateTab);
    show(els.lastRunText, false);

    show(els.caseCard, false);
    show(els.progressCard, false);
    show(els.startBtn, false);
    show(els.onlyNewBtn, false);
    show(els.selectBtn, false);
    show(els.activeControlsRow, false);
    show(els.retryFailedBtn, false);
    show(els.folderSyncBtn, false);
    settingsForm.setLock({});
    els.runSettingsLock.hidden = true;
    renderHistory(historyState);
    renderLogs([]);
    renderNamingCard(null);
    renderPreCheck(null);
    renderTypeChecks(null, false);
    renderFinishSummary(null, false);
  }

  /** Documents UYAP sent without an extension in this run: counts and one line each. */
  function renderTypeChecks(summary, visible) {
    const t = summary && summary.total > 0 ? summary : null;
    show(els.typeCheckLine, Boolean(t) && visible);
    show(els.typeCheckSection, Boolean(t));
    if (!t) return;
    const parts = [];
    if (t.found > 0) parts.push(`${fmt(t.found)} evrakın türü içeriğinden anlaşıldı`);
    if (t.notFound > 0) parts.push(`${fmt(t.notFound)} evrakın türü anlaşılamadı`);
    if (t.failed > 0) parts.push(`${fmt(t.failed)} evrak kaydedilemedi`);
    els.typeCheckLine.textContent = `Uzantısız gelen: ${fmt(t.total)} (${parts.join(', ')})`;
    els.typeCheckCount.textContent = fmt(t.total);
    els.typeCheckList.replaceChildren(
      ...(t.preview || []).map((x) => {
        const li = document.createElement('li');
        const title = document.createElement('span');
        title.className = 'fail-title';
        title.textContent = x.label;
        const r = document.createElement('span');
        r.className = 'fail-reason';
        r.dataset.outcome = x.outcome;
        if (x.outcome === 'found') r.textContent = `${x.typeLabel}; “.${x.ext}” uzantısıyla kaydedildi`;
        else if (x.outcome === 'notFound') r.textContent = 'Türü anlaşılamadı; uzantısız kaydedildi';
        else r.textContent = `Kaydedilemedi: ${x.error || 'bilinmeyen hata'}`;
        li.append(title, r);
        return li;
      })
    );
  }

  function formatBytes(n) {
    const v = Number(n) || 0;
    if (v < 1024) return `${fmt(v)} B`;
    const units = ['KB', 'MB', 'GB'];
    let x = v / 1024;
    let u = 0;
    while (x >= 1024 && u < units.length - 1) {
      x /= 1024;
      u += 1;
    }
    return `${new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(x)} ${units[u]}`;
  }

  // Chrome's download folder: the case folder is shown with the index selected (no extra permission).
  let finishIndexDownloadId = null;

  /** Summary of a finished run: counts, size, documents without an extension, index and report. */
  function renderFinishSummary(summary, visible) {
    const s = visible && summary ? summary : null;
    show(els.finishSummary, Boolean(s));
    if (!s) return;
    const rows = [];
    const add = (term, text, tone = '') => rows.push({ term, text, tone });
    const tallyText = (t) => {
      const parts = [];
      if (t.downloaded > 0) parts.push(`${fmt(t.downloaded)} indirildi`);
      if (t.skipped > 0) parts.push(`${fmt(t.skipped)} zaten vardı`);
      if (t.failed > 0) parts.push(`${fmt(t.failed)} hata`);
      return parts.length ? parts.join(' · ') : `${fmt(t.total)}`;
    };
    if (s.main && s.main.total > 0) add('Ana evrak', tallyText(s.main), s.main.failed > 0 ? 'error' : '');
    if (s.attachments && s.attachments.total > 0) add('Ek', tallyText(s.attachments), s.attachments.failed > 0 ? 'error' : '');
    const g = s.attachmentGaps || {};
    if (g.notRead > 0) add('Açılamayan ekler', `${fmt(g.notRead)} evrakın ekleri portalda açılamadı ve indirilmedi; “Kalanları indir” ile yeniden denenebilir`, 'error');
    if (g.missing > 0) {
      add('Gösterilmeyen ekler',
        `${g.announced > 0 ? `UYAP’ın bildirdiği toplam ${fmt(g.announced)}, portalda listelenen ${fmt(g.listed)}, gösterilmeyen ek ${fmt(g.missing)}` : `UYAP’ın bildirdiği ${fmt(g.missing)} ek portalda gösterilmiyor`}. ` +
          'Bu eklerin, dava dosyasında kendi başına zaten listelenen belgeler olması beklenir; portal, aynı belge iki kez görünmesin diye böyle davranıyor olabilir. Portal hangi belge olduklarını bildirmediği için bu doğrulanamaz; hangi evrakların eki oldukları dizin.html’de ve işlem kaydında yazar.', 'warn');
    }
    const sl = s.selection || {};
    if (sl.mode === 'selection') add('Seçim', `${fmt(sl.total)} evraktan seçilen ${fmt(sl.chosen)} evrak`);
    else if (sl.mode === 'new') add('Seçim', sl.chosen > 0 ? `Yalnızca yeni evraklar (${fmt(sl.chosen)})` : 'Yeni evrak yoktu');
    add('Boyut', `${formatBytes(s.bytes)} indirildi`);
    if (s.via === 'dblclick') add('İndirme yolu', 'Portalın çift tıklama indirmesi');
    else if (s.via === 'menu') add('İndirme yolu', '“Kaydet” menüsü (portal çift tıklama indirmesine izin vermedi; başka bir satırdan gelen dosyalar yazılmadı)', 'warn');
    const t = s.typeCheck || {};
    if (t.total > 0) {
      const parts = [];
      if (t.found > 0) parts.push(`${fmt(t.found)} evrakın türü içeriğinden anlaşıldı`);
      if (t.notFound > 0) parts.push(`${fmt(t.notFound)} evrakın türü anlaşılamadı`);
      if (t.failed > 0) parts.push(`${fmt(t.failed)} evrak kaydedilemedi`);
      add('Uzantısız gelen', `${fmt(t.total)} (${parts.join(', ')})`, t.notFound + t.failed > 0 ? 'warn' : '');
    }
    const pc = s.pdfCopy || {};
    if (pc.enabled) {
      if (s.target === 'downloads') {
        add('PDF kopyası', 'Chrome indirme klasöründe oluşturulmaz; klasör eşitleme sayfasında dava klasörü seçildiğinde oluşturulur.');
      } else {
        const parts = [];
        if (pc.pdfOnly > 0) parts.push(`${fmt(pc.pdfOnly)} dosya PDF olarak kaydedildi`);
        if (pc.made > 0) parts.push(`${fmt(pc.made)} dosyanın PDF kopyası oluşturuldu`);
        if (pc.afterwards > 0) parts.push(`klasörde bulunan ${fmt(pc.afterwards)} dosyanın PDF kopyası oluşturuldu`);
        if (pc.failed > 0) parts.push(`${fmt(pc.failed)} dosyanın PDF kopyası oluşturulamadı (özgün dosya kaydedildi; ayrıntı işlem kaydında)`);
        if (pc.afterwardsFailed > 0) parts.push(pc.afterwardsMessage || 'bazı dosyaların PDF kopyası oluşturulamadı');
        add('PDF kopyası', parts.length ? parts.join(' · ') : 'PDF’e çevrilecek dosya yoktu ya da kopyaları zaten vardı', pc.failed + pc.afterwardsFailed > 0 ? 'warn' : parts.length ? 'ok' : '');
      }
    }
    const dm = s.documentMerged;
    if (dm && dm.ran) {
      if (s.target === 'downloads') {
        add('Birleşik PDF', 'Chrome indirme klasöründe oluşturulmaz; klasör eşitleme sayfasında dava klasörü seçildiğinde oluşturulur.');
      } else {
        const parts = [];
        if (dm.made > 0) parts.push(`${fmt(dm.made)} evrakın birleşik PDF’i oluşturuldu${dm.parts > dm.made ? ` (${fmt(dm.parts)} bölüm)` : ''}`);
        if (dm.upToDate > 0) parts.push(`${fmt(dm.upToDate)} evrakınki zaten günceldi`);
        if (dm.unmerged > 0) parts.push(`${fmt(dm.unmerged)} arşiv içeriği PDF’e eklenemedi (yer tutucu sayfayla)`);
        if (dm.notOurs > 0) parts.push(`${fmt(dm.notOurs)} evrakınki, aynı adda başka bir dosya bulunduğu için yazılmadı`);
        if (dm.failed) parts.push(dm.message || 'bazı evrakların birleşik PDF’i oluşturulamadı');
        add('Birleşik PDF', parts.length ? parts.join(' · ') : 'Eki olan evrak yoktu', dm.failed || dm.notOurs > 0 ? 'warn' : parts.length ? 'ok' : '');
      }
    }
    const extracted = (pc.extracted || 0) + ((dm && dm.extracted) || 0);
    if (extracted > 0) add('Arşivden çıkarılan', `${fmt(extracted)} dosya arşivlerinin yanına yazıldı`, 'ok');
    if (s.outputs && s.outputs.variants > 0) add('Farklı değerli alan', `${fmt(s.outputs.variants)} evrakın UDF’sinde aynı alan için farklı değerler var; PDF’e ilk değer yazıldı (ayrıntı dizinde)`);
    if (pc.repeat > 0) add('Yineleyen arşiv', `${fmt(pc.repeat)} arşiv, evrakın kaydedilen dosyalarını yinelediği için kaydedilmedi (yerine not yazıldı)`);
    const o = s.outputs || {};
    if (o.index === 'written') add('Dizin', 'dizin.html ve dizin.csv yazıldı', 'ok');
    else add('Dizin', `Yazılamadı${o.message ? `: ${o.message}` : ''}`, 'error');
    if (o.report === 'written') add('Bütünlük raporu', 'butunluk-raporu.txt yazıldı', 'ok');
    else if (o.report === 'failed') add('Bütünlük raporu', `Yazılamadı${o.message ? `: ${o.message}` : ''}`, 'error');
    else if (s.target === 'downloads') add('Bütünlük raporu', 'Chrome indirme klasöründe üretilmez; klasör eşitleme sayfasında dava klasörü seçildiğinde üretilir.');
    const p = o.parties || {};
    if (p.status === 'read') add('Taraflar', `taraflar.txt yazıldı (${fmt(p.read)} taraf)`, 'ok');
    else if (p.status === 'partial') add('Taraflar', `taraflar.txt yazıldı; liste eksik olabilir (${fmt(p.read)} / ${fmt(p.total)} taraf okunabildi)`, 'warn');
    else if (p.status === 'failed') add('Taraflar', 'taraflar.txt yazılamadı', 'error');
    else if (p.status === 'notRead') add('Taraflar', `Taraf bilgileri okunamadı${p.message ? `: ${p.message}` : ''}`, 'warn');
    const d = o.details || {};
    if (d.status === 'read') add('Dosya ayrıntıları', `dosya_ayrinti_bilgileri.txt yazıldı (${fmt(d.fields)} alan)`, 'ok');
    else if (d.status === 'failed') add('Dosya ayrıntıları', 'dosya_ayrinti_bilgileri.txt yazılamadı', 'error');
    else if (d.status === 'notRead') add('Dosya ayrıntıları', `Dosya ayrıntı bilgileri okunamadı${d.message ? `: ${d.message}` : ''}`, 'warn');
    replaceListIfChanged(els.finishList, JSON.stringify(rows), () =>
      rows.flatMap((r) => {
        const dt = document.createElement('dt');
        dt.textContent = r.term;
        const dd = document.createElement('dd');
        dd.textContent = r.text;
        if (r.tone) dd.dataset.tone = r.tone;
        return [dt, dd];
      })
    );
    finishIndexDownloadId = typeof o.indexDownloadId === 'number' ? o.indexDownloadId : null;
    show(els.openFolderBtn, s.target === 'downloads');
    show(els.openIndexBtn, s.target === 'folder' && o.index === 'written');
    show(els.zipBtn, Boolean(s.zip && s.zip.caseFolderName));
    // The case merge reads the files back: only where the case folder was chosen.
    show(els.mergeBtn, Boolean(s.zip && s.zip.caseFolderName) && s.target === 'folder');
    const approvals = Array.isArray(s.approvals) ? s.approvals : [];
    els.finishApprovalList.replaceChildren(...approvals.map((a) => {
      const li = document.createElement('li');
      li.textContent = `${a.title}${a.reasons && a.reasons.length ? ` — ${a.reasons.join('; ')}` : ''}`;
      return li;
    }));
    show(els.finishApprovals, approvals.length > 0 && s.target === 'folder');
    pendingApprovalPaths = approvals.map((a) => a.path);
  }

  async function openDownloadFolder() {
    try {
      if (typeof finishIndexDownloadId === 'number') {
        const found = await chrome.downloads.search({ id: finishIndexDownloadId });
        if (found && found[0] && found[0].exists !== false) {
          chrome.downloads.show(finishIndexDownloadId);
          return;
        }
      }
      chrome.downloads.showDefaultFolder();
    } catch {
      chrome.downloads.showDefaultFolder();
    }
  }

  function formatTimestamp(ms) {
    if (!ms) return '';
    try {
      return new Date(ms).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  let newDocsCount = 0;

  /** "New documents since the last download" line of the case card. */
  function renderNewDocs(info) {
    const n = info && info.baseline !== 'none' ? Number(info.count) || 0 : 0;
    newDocsCount = n;
    const since = info && info.baseline === 'known' && info.at ? `Son indirmeden (${formatTimestamp(info.at)})` : 'Son indirmeden';
    let text = '';
    if (n > 0) {
      text = info.exact
        ? `${since} bu yana ${fmt(n)} yeni evrak var.`
        : `${since} bu yana açık sayfada ${fmt(n)} yeni evrak var; diğer sayfalarda da olabilir (“Tüm sayfaları say”).`;
    } else if (info && info.baseline === 'known' && info.exact) {
      text = `${since} bu yana yeni evrak yok.`;
    }
    show(els.newDocsRow, Boolean(text));
    els.newDocsText.textContent = text;
  }

  /*
   * The watch of cases: the list and the check under way are read from the background (they
   * hold no case name), on any tab. Due cases are recalled here (“Tamam / Bu seferlik atla / Takibi
   * bırak”) unless the reminder is switched off on the watch page. “Davayı takip et” is offered
   * for the open case while nothing runs.
   */
  let watchInfo = null;
  let watchReadAt = 0;
  let watchDropOpen = false;
  let lastState = null;

  async function readWatch() {
    const resp = await chrome.runtime.sendMessage({ type: MSG.GET_WATCH }).catch(() => null);
    if (resp && resp.ok) watchInfo = resp;
    watchReadAt = Date.now();
    renderWatch(lastState);
  }

  // The list or the check changed (another page, the UYAP tab): shown at once.
  chrome.storage.onChanged.addListener((changes, area) => {
    const cw = globalThis.UyapDownloader.caseWatch;
    if ((area === 'local' && (changes[cw.LIST_KEY] || changes[cw.CASE_LIST_KEY])) || (area === 'session' && (changes[cw.RUN_KEY] || changes[cw.RESULT_KEY]))) readWatch().catch(() => {});
  });

  function watchNote(text) {
    els.watchNote.textContent = text || '';
    show(els.watchNote, Boolean(text));
  }

  function renderWatch(state) {
    const cw = globalThis.UyapDownloader.caseWatch;
    const info = watchInfo;
    const w = info ? info.watch : null;
    const run = info ? info.run : null;
    const caseList = info ? info.caseList : null;
    const listDue = Boolean(info && info.listDue);
    // Only while cases are watched (the list of cases has its own reminder on the watch page and the badge),
    // or while cases taken out of the watch are to be told
    const removed = (info && info.removed) || [];
    show(els.watchStrip, Boolean(w) || removed.length > 0);
    els.watchRemoved.textContent = removed.length
      ? `${fmt(removed.length)} dava takipten çıkarıldı: ${removed.slice(0, 3).map((x) => x.text).join(' ')}${removed.length > 3 ? ' …' : ''} Ayrıntılar takip sayfasında.`
      : '';
    show(els.watchRemoved, removed.length > 0);
    if (!w) els.watchStateText.textContent = 'takip edilen dava yok';
    for (const el of [els.watchRemind, els.watchDropAsk, els.watchNowBtn, els.watchNewBtn, els.watchResult]) if (!w) show(el, false);
    if (w) {
      const sum = cw.summaryOf(w, Date.now());
      const ls = cw.caseListSummary(caseList);
      els.watchStateText.textContent = [
        `${fmt(sum.total)} dava takip ediliyor`,
        run ? (run.list && !run.list.ended ? 'dava listesi alınıyor' : run.away ? `denetim ara verdi (${fmt(run.done.length)} / ${fmt(run.hs.length)})` : `denetleniyor (${fmt(Math.min(run.done.length + 1, run.hs.length))} / ${fmt(run.hs.length)})`) : '',
        !run && sum.due ? `${fmt(sum.due)} davanın takip süresi doldu` : '',
        !run && listDue ? 'dava listesinin yenileme süresi doldu' : '',
        sum.newDocs ? `${fmt(sum.newDocs)} yeni evrak` : '',
        sum.changed ? `${fmt(sum.changed)} davanın durumu değişti` : '',
        ls.fresh ? `listede ${fmt(ls.fresh)} yeni dava` : '',
        ls.closedNew ? `${fmt(ls.closedNew)} dava kapandı` : '',
        ls.gone ? `${fmt(ls.gone)} dava listede görünmüyor` : ''
      ].filter(Boolean).join(' · ');
      // What the last check of this browser session found, for a day at most.
      const result = info.result && Date.now() - info.result.at < 24 * 3600 * 1000 && !run ? info.result : null;
      els.watchResult.textContent = result ? `Son denetim (${new Date(result.at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}): ${result.text}` : '';
      show(els.watchResult, Boolean(result));
      const due = info.due.length;
      const remind = Boolean(info.prefs && info.prefs.remind) && (due > 0 || listDue) && !info.acked && !run;
      show(els.watchRemind, remind && !watchDropOpen);
      const what = [due ? `takip süresi dolan ${fmt(due)} dava` : '', listDue ? 'yenileme süresi dolan dava listesi' : ''].filter(Boolean).join(' ve ');
      els.watchRemindText.textContent = `${what.replace(/^./, (x) => x.toLocaleUpperCase('tr-TR'))} var. ${info.portalTabId ? 'Denetim aşağıdaki düğmeyle hemen yapılabilir ya da sonraki UYAP girişinde sorulur.' : 'Denetim, UYAP Vatandaş Portal’a kendiniz giriş yaptığınızda sorulur; Kâtip portalı açmaz.'}`;
      els.watchDropText.textContent = `Takip süresi dolan ${fmt(due)} dava takip listesinden çıkarılsın mı? İndirilmiş dosyalara dokunulmaz.`;
      show(els.watchDropAsk, watchDropOpen && due > 0);
      show(els.watchNowBtn, Boolean(info.portalTabId) && !run);
      els.watchNowBtn.textContent = due ? `Takip süresi dolan davaları denetle (${fmt(due)})` : 'Takip edilen davaları denetle';
      show(els.watchDropBtn, due > 0);
      show(els.watchNewBtn, Boolean(info.portalTabId) && !run && sum.newDocs > 0);
    }
    const ready = Boolean(state) && Boolean(state.caseHash) && Boolean(state.caseInfo && state.caseInfo.title) &&
      // As soon as the case window is open, whichever tab it shows (the Evrak tab is opened to read the list).
      [PORTAL_STATUS.READY, PORTAL_STATUS.EMPTY_CASE, PORTAL_STATUS.EVRAK_TAB_INACTIVE].includes(state.portalStatus) &&
      ![RUN_STATUS.RUNNING, RUN_STATUS.PAUSED, RUN_STATUS.STOPPING, RUN_STATUS.SCANNING, RUN_STATUS.AWAITING_DECISION].includes(state.runStatus);
    const watched = Boolean(w && state) && w.cases.some((c) => c.h === state.caseHash);
    show(els.watchCaseBtn, ready && !watched && !run && !(state.queue && (state.queue.state === 'running' || state.queue.state === 'paused')));
    show(els.watchCaseDesc, !els.watchCaseBtn.hidden);
    els.watchCaseTitle.textContent = 'Davayı takip et';
    els.watchCaseDesc.textContent = `Dava takip listesine alınır ve evrak listesi şimdi okunur${state && state.portalStatus === PORTAL_STATUS.EVRAK_TAB_INACTIVE ? ' (Evrak sekmesi açılır)' : ''}. Takip süresi (varsayılan günde bir) dolunca UYAP’a girişte denetlenmesi sorulur. Yalnızca size özel, başkalarıyla paylaşılmayan bir cihazda ve tarayıcı profilinde kullanın.`;
  }

  let shownStateError = '';
  function renderState(state) {
    if (!state || agreementPending) return;
    stopLoading();
    lastState = state;
    renderQueue(state);
    if (Date.now() - watchReadAt > 3000) readWatch().catch(() => {});
    else renderWatch(state);

    setNotice(els.warningBanner, state.warningBanner || '');
    // Written when it changes: the state comes every two seconds, and what a button pressed here was
    // answered would be wiped before it is read
    const stateError = state.runStatus === RUN_STATUS.ERROR ? state.lastError || '' : '';
    if (stateError !== shownStateError) {
      shownStateError = stateError;
      setNotice(els.errorBanner, stateError);
    }

    if (state.downloadMode === DOWNLOAD_MODE.FALLBACK_API_DOWNLOAD) {
      setNotice(els.modeNotice, 'Chrome indirme olayları alınamadığı için evraklar doğrudan indirme yoluyla kaydediliyor.');
    } else if (state.downloadMode === DOWNLOAD_MODE.FALLBACK_ANCHOR_SAVE) {
      setNotice(els.modeNotice, 'Chrome indirme olayları alınamadığı için evraklar tarayıcı üzerinden doğrudan kaydediliyor.');
    } else {
      setNotice(els.modeNotice, '');
    }

    const isAwaitingDecision = state.runStatus === RUN_STATUS.AWAITING_DECISION;
    const isWorking =
      isAwaitingDecision ||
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
          true,
          state
        );
      } else if (state.caseInfo && state.caseInfo.title && state.portalStatus === PORTAL_STATUS.EVRAK_TAB_NOT_SHOWN) {
        renderNotReady(state.portalStatus, `“${state.caseInfo.title}” açık. ${state.portalMessage}`, false);
      } else {
        renderNotReady(state.portalStatus, state.portalMessage, false);
      }
      const last = state.finishSummary && state.portalStatus === PORTAL_STATUS.NO_CASE_OPEN ? splitCaseTitle((state.caseInfo && state.caseInfo.title) || '').number : '';
      els.lastRunText.textContent = last ? `Son indirme: ${last}. Özeti, dava dosyası yeniden açıldığında görünür.` : '';
      show(els.lastRunText, Boolean(last));
      if (state.caseList) {
        // The list stays in the page behind the window of a case: what that window shows is told then.
        if (state.portalStatus === PORTAL_STATUS.NO_CASE_OPEN) {
          setStatus('Dava listesi açık', 'neutral');
          els.portalNoticeText.textContent = 'Ekranda dava listesi var. Tek dava için davanın “Dosya Görüntüle” düğmesine basılıp Evrak sekmesi açılmalıdır; birden çok dava listeden seçilerek sırayla indirilebilir.';
        }
      }
      // The list of every case is read by the queue page itself: offered on any portal page with no case open.
      if (state.caseList || state.portalStatus === PORTAL_STATUS.NO_CASE_OPEN) show(els.multiBtn, !(state.queue && (state.queue.state === 'running' || state.queue.state === 'paused')));
      return;
    }

    show(els.portalNoticeCard, false);
    // Between two cases of a queue no case is open yet.
    const betweenCases = Boolean(state.queue && state.queue.mine && isWorking && !(state.caseInfo && state.caseInfo.title));
    show(els.caseCard, !betweenCases);

    const isSessionPause = state.runStatus === RUN_STATUS.PAUSED && state.pauseReason === 'SESSION_EXPIRED';
    switch (state.runStatus) {
      case RUN_STATUS.RUNNING:
        // While the page is reloaded and the case opened again (page refresh setting)
        setStatus(
          betweenCases
            ? 'Dava açılıyor'
            : /^Sayfa yenileme ayarı gereği/.test(state.currentActionText || '') ? 'Sayfa yenileniyor' : 'İndiriliyor',
          'busy'
        );
        break;
      case RUN_STATUS.SCANNING:
        setStatus('Sayfalar taranıyor', 'busy');
        break;
      case RUN_STATUS.AWAITING_DECISION:
        setStatus('Seçim bekleniyor', 'warn');
        break;
      case RUN_STATUS.STOPPING:
        setStatus('Durduruluyor', 'busy');
        break;
      case RUN_STATUS.PAUSED:
        if (state.pauseReason === 'SESSION_MAYBE') setStatus('Oturum kapanmış olabilir', 'error');
        else setStatus(isSessionPause ? 'Oturum sona erdi' : 'Duraklatıldı', isSessionPause ? 'error' : 'warn');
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
        `Önceki indirme${when ? ` (${when})` : ''} ${cp.reason === 'SESSION_MAYBE' ? 'UYAP erişimi reddettiği için yarıda kaldı (oturum sona ermiş olabilir)' : 'UYAP oturumu sona erdiği için yarıda kaldı'}` +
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

    // Counted where the download goes: in the chosen folder by its files, in Chrome's download
    // folder by the download history (files deleted since are not counted).
    const prevCompleted = summary.alreadyCompletedCount || 0;
    const completedUnknown = summary.completedSource === 'unknown';
    show(els.completedHistoryRow, prevCompleted > 0 || (completedUnknown && locationIsFolder));
    els.completedHistoryText.textContent = completedUnknown
      ? 'Seçilen klasörde dosyası bulunan evraklar yeniden indirilmeyecek; klasör, indirme başlayınca denetlenir.'
      : summary.completedSource === 'folder'
        ? `${fmt(prevCompleted)} evrakın dosyası seçilen klasörde bulunuyor; bunlar yeniden indirilmeyecek.`
        : `${fmt(prevCompleted)} evrak daha önce indirilmiş; yeniden indirilmeyecek.`;
    // With “skip what was downloaded” off all of them are downloaded again
    const formNow = settingsForm.values();
    const skipsDone = !formNow || formNow.skipCompleted !== false;
    if (!skipsDone) {
      show(els.completedHistoryRow, prevCompleted > 0);
      els.completedHistoryText.textContent = `${fmt(prevCompleted)} evrak daha önce indirilmiş; “Daha önce indirilen evrakları atla” kapalı olduğu için yeniden indirilecek.`;
    }

    renderLastDownload(state);
    renderCaseNotes(state);
    renderNewDocs(state.newInfo);

    const dup = summary.duplicateRecentSkipped || 0;
    show(els.dedupNoteRow, dup > 0);
    els.dedupNoteText.textContent = `“Son 20 evrak” klasöründeki ${fmt(dup)} kayıt “Tüm Evraklar” altında da bulunduğu için ayrıca sayılmadı.`;

    const pendingAtts = summary.pendingAttachments || 0;
    show(els.pendingAttachmentsRow, pendingAtts > 0);
    els.pendingAttachmentsText.textContent = `UYAP ${fmt(summary.pendingAttachmentDocs)} evrakın ${fmt(pendingAtts)} eki olduğunu bildiriyor. Ekler; indirme, seçerek indirme ya da eşitleme başlayınca kendiliğinden açılır. Portal bunların bir bölümünü göstermeyebilir; kesin sayı o zaman belli olur.`;
    // Until the attachments are opened, the numbers are what UYAP announces: an upper bound.
    for (const el of [els.attachmentCount, els.totalUniqueCount]) el.dataset.atmost = pendingAtts > 0 ? 'true' : 'false';
    const notShown = (state.notShownAttachments && state.notShownAttachments.attachments) || 0;
    show(els.notShownRow, notShown > 0);
    els.notShownText.textContent = pendingAtts > 0
      ? `UYAP’ın bildirdiği ${fmt(notShown)} ek portalda gösterilmediği için sayıya girmiyor.`
      : `UYAP toplam ${fmt((summary.uniqueCount || 0) + notShown)} dosya bildiriyor, ancak ${fmt(notShown)} eki portalda göstermiyor; indirilebilen dosya sayısı ${fmt(summary.uniqueCount)}. Gösterilmeyen eklerin, dava dosyasında kendi başına zaten listelenen belgeler olması beklenir; portal, aynı belge iki kez görünmesin diye böyle davranıyor olabilir.`;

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
    renderTypeChecks(state.typeCheckSummary, showProgress);
    renderFinishSummary(state.finishSummary, showProgress && !isWorking);

    // Controls
    show(els.onlyNewBtn, false);
    show(els.selectBtn, false);
    if (state.runStatus === RUN_STATUS.RUNNING || state.runStatus === RUN_STATUS.STOPPING) {
      show(els.startBtn, false);
      show(els.activeControlsRow, true);
      show(els.pauseBtn, true);
      show(els.resumeBtn, false);
      show(els.skipFailingBtn, false);
      show(els.stopBtn, true);
      show(els.retryFailedBtn, false);
    } else if (state.runStatus === RUN_STATUS.PAUSED) {
      show(els.startBtn, false);
      show(els.activeControlsRow, true);
      show(els.pauseBtn, false);
      show(els.resumeBtn, true);
      show(els.skipFailingBtn, state.pauseReason === 'ERROR_STREAK' || state.pauseReason === 'SESSION_MAYBE');
      show(els.stopBtn, true);
      els.resumeBtn.textContent = isSessionPause ? 'Giriş yaptım, devam et' : 'Devam et';
      show(els.retryFailedBtn, false);
    } else if (state.runStatus === RUN_STATUS.SCANNING || isAwaitingDecision) {
      show(els.startBtn, false);
      show(els.activeControlsRow, true);
      show(els.pauseBtn, false);
      show(els.resumeBtn, false);
      show(els.skipFailingBtn, false);
      show(els.stopBtn, true);
      show(els.retryFailedBtn, false);
    } else {
      const failedCount = state.failedCount || 0;
      show(els.activeControlsRow, false);
      // After a run with failures, retrying them is the one obvious next step.
      show(els.startBtn, !(state.runStatus === RUN_STATUS.COMPLETED_WITH_ERRORS && failedCount > 0));
      const canStart = (summary.uniqueCount || 0) > 0 || pag.totalPages > 1;
      els.startBtn.disabled = !canStart;
      // "Remaining" only when something of this case is already where the download goes.
      const resumeLike = (skipsDone && prevCompleted > 0) || Boolean(cp);
      els.startBtn.textContent = resumeLike ? 'Kalanları indir' : 'Tümünü indir';
      show(els.onlyNewBtn, canStart && newDocsCount > 0);
      els.onlyNewBtn.disabled = !canStart;
      els.onlyNewBtn.textContent = `Yalnızca yenileri indir (${state.newInfo && (!state.newInfo.exact || state.newInfo.announced) ? 'yaklaşık ' : ''}${fmt(newDocsCount)})`;
      show(els.selectBtn, canStart);

      show(els.retryFailedBtn, failedCount > 0);
      els.retryFailedBtn.className = `btn btn-wide ${els.startBtn.hidden ? 'btn-primary' : 'btn-secondary'}`;
      els.retryFailedBtn.textContent = `Başarısız ${fmt(failedCount)} evrakı yeniden dene`;
    }
    show(els.folderSyncBtn, !isWorking);
    renderNamingCard(isAwaitingDecision ? state.namingDecision : null);
    renderPreCheck(isAwaitingDecision ? state.preCheck : null);

    const disableInputs =
      state.runStatus === RUN_STATUS.RUNNING || state.runStatus === RUN_STATUS.SCANNING || isAwaitingDecision;
    // A paused run goes on with the settings it started with: what shapes its files (place, folder
    // layout, conversion) stays locked until it ends or is stopped; its pace may be changed.
    const isPaused = state.runStatus === RUN_STATUS.PAUSED;
    const lockRunSettings = disableInputs || isPaused;
    settingsForm.setLock({ shape: lockRunSettings, pace: disableInputs, settings: lockRunSettings ? state.settings : null });
    els.runSettingsLock.hidden = !isPaused;
    renderHistory(isWorking ? null : state);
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
    renderLogs(Array.isArray(state.recentLogs) ? state.recentLogs : []);
  }

  // Lines in the log of the browser session (every case since the browser was opened)
  let sessionLines = 0;
  let pageLines = 0;

  /** The last lines of this page; the whole log, also of the cases before it, is one click away. */
  function renderLogs(logs) {
    pageLines = logs.length;
    show(els.logsSection, pageLines > 0 || sessionLines > 0);
    show(els.logsList, pageLines > 0);
    show(els.logsEmpty, pageLines === 0);
    replaceListIfChanged(els.logsList, `${logs.length}|${logs.length ? `${logs[0].ts}|${logs[0].text}` : 0}`, () =>
      logs.map((entry) => {
        const li = document.createElement('li');
        li.dataset.level = entry.level || '';
        const time = document.createElement('time');
        time.textContent = new Date(entry.ts).toLocaleTimeString('tr-TR');
        li.append(time, document.createTextNode(entry.text));
        return li;
      })
    );
  }

  async function countSessionLog() {
    const meta = await chrome.runtime.sendMessage({ type: MSG.LOG_READ, limit: 0 }).catch(() => null);
    sessionLines = meta && meta.ok ? meta.total - meta.first : 0;
    show(els.logsSection, !agreementPending && (pageLines > 0 || sessionLines > 0));
  }

  /*
   * The open case in the encrypted record of downloaded cases (asked from the background): when and
   * where it was last downloaded, and a warning when the download location is another one now (the
   * case's files would be split between two places).
   */
  let lastDownloadFor = '';
  let lastDownloadInfo = null;

  function renderLastDownload(state) {
    const h = state && state.caseHash ? state.caseHash : '';
    if (h !== lastDownloadFor) {
      lastDownloadFor = h;
      lastDownloadInfo = null;
      if (h) loadLastDownload(h).catch(() => {});
    }
    paintLastDownload();
  }

  async function loadLastDownload(h) {
    const resp = await chrome.runtime.sendMessage({ type: MSG.CASE_RECORD_GET, caseHash: h }).catch(() => null);
    const rec = resp && resp.ok ? resp.record : null;
    const warn = rec && rec.loc ? await placeWarning(rec).catch(() => '') : '';
    if (h !== lastDownloadFor) return;
    lastDownloadInfo = { h, rec, warn };
    paintLastDownload();
  }

  function paintLastDownload() {
    const info = lastDownloadInfo && lastDownloadInfo.h === lastDownloadFor ? lastDownloadInfo : null;
    const rec = info ? info.rec : null;
    show(els.lastDownloadRow, Boolean(rec));
    show(els.placeWarn, Boolean(info && info.warn));
    if (!rec) return;
    const place = !rec.loc ? 'yeri bilinmiyor' : rec.loc.kind === 'downloads' ? 'Chrome indirme klasörü' : `“${rec.loc.name}” klasörü`;
    const at = rec.at ? new Date(rec.at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '';
    els.lastDownloadText.textContent = `Son indirme: ${[at, place].filter(Boolean).join(' · ')}.`;
    show(els.caseIndexBtn, Boolean(rec.loc));
    els.caseIndexBtn.textContent = rec.loc && rec.loc.kind === 'downloads' ? 'Klasörü göster' : 'Dizini aç';
    els.placeWarn.textContent = info.warn || '';
  }

  /** '' when the case would go where it went last time; else what the user should know. */
  async function placeWarning(rec) {
    const fsx = globalThis.UyapDownloader.folderStore;
    const root = await fsx.loadFolderRecord(fsx.FOLDER_KEYS.ROOT).catch(() => null);
    const rootHandle = root && root.handle ? root.handle : null;
    const tail = 'Aynı davanın dosyaları iki yere bölünmesin diye indirme yeri Ayarlar’dan değiştirilebilir.';
    if (rec.loc.kind === 'downloads') {
      return rootHandle ? `Bu dava daha önce Chrome indirme klasörüne indirildi; şu anki indirme yeri “${rootHandle.name}” klasörü. ${tail}` : '';
    }
    const loc = await fsx.loadLocation(rec.loc.id).catch(() => null);
    if (!loc) return '';
    if (!rootHandle) return `Bu dava daha önce “${loc.name}” klasörüne indirildi; şu anki indirme yeri Chrome indirme klasörü. ${tail}`;
    let same = false;
    try {
      if (rec.loc.inCase) {
        const path = await rootHandle.resolve(loc.handle);
        same = Array.isArray(path) && path.length === 1 && path[0] === rec.folder;
      } else {
        same = await rootHandle.isSameEntry(loc.handle);
      }
    } catch {
      same = false;
    }
    return same ? '' : `Bu dava daha önce “${loc.name}” klasörüne indirildi; şu anki indirme yeri “${rootHandle.name}” klasörü. ${tail}`;
  }

  els.caseIndexBtn.addEventListener('click', () => {
    const rec = lastDownloadInfo && lastDownloadInfo.rec;
    if (!rec) return;
    chrome.runtime.sendMessage(rec.loc && rec.loc.kind === 'downloads'
      ? { type: MSG.OPEN_INDEX_PAGE, caseHash: rec.h, showDownload: rec.indexId || 0 }
      : { type: MSG.OPEN_INDEX_PAGE, caseHash: rec.h, active: true }).catch(() => {});
    window.close();
  });
  els.openIndexBtn.addEventListener('click', () => {
    if (!lastDownloadFor) return;
    chrome.runtime.sendMessage({ type: MSG.OPEN_INDEX_PAGE, caseHash: lastDownloadFor, active: true }).catch(() => {});
    window.close();
  });
  // Hakkında, and the look for a new version (never before the agreement was accepted)
  const openAbout = async () => {
    await ns.shell.openPage('about', { keepOpen: true });
    window.close();
  };
  const openSettings = async () => {
    await ns.shell.openPage('settings', { keepOpen: true });
    window.close();
  };
  els.settingsBtn.addEventListener('click', openSettings);
  els.footSettingsBtn.addEventListener('click', openSettings);
  // Yedekleme; a failed automatic backup is told here (the folder's permission, mostly).
  const openBackup = async () => {
    await ns.shell.openPage('backup', { query: '#otomatik' });
    window.close();
  };
  document.getElementById('backupBtn').addEventListener('click', async () => {
    await ns.shell.openPage('backup', { keepOpen: true });
    window.close();
  });
  document.getElementById('backupNoticeBtn').addEventListener('click', openBackup);
  const showBackupNotice = () => chrome.storage.local.get(['katip_otomatik_yedek_v1', 'katip_otomatik_yedek_durumu']).then((got) => {
    const prefs = got && got.katip_otomatik_yedek_v1;
    const st = got && got.katip_otomatik_yedek_durumu;
    const failed = Boolean(prefs && prefs.on === true && st && st.error);
    document.getElementById('backupNotice').hidden = !failed;
    document.getElementById('backupNotice').dataset.why = failed ? String(st.errorCode || '') : '';
    if (failed) {
      document.getElementById('backupNoticeText').textContent = st.errorCode === 'FOLDER_PERMISSION'
        ? 'Otomatik yedek alınamadı: yedek klasörünün izni yenilenmeli.'
        : 'Otomatik yedek alınamadı.';
    }
  }).catch(() => {});
  // The activity log's folder copy: when it could not be written, told here as on Gelişmiş
  document.getElementById('activityNoticeBtn').addEventListener('click', async () => {
    await ns.shell.openPage('settings', { query: '#gelismis' });
    window.close();
  });
  const showActivityNotice = () => chrome.storage.local.get(['katip_etkinlik_v1', 'katip_etkinlik_klasor_v1']).then((got) => {
    const log = got && got.katip_etkinlik_v1;
    const folder = got && got.katip_etkinlik_klasor_v1;
    document.getElementById('activityNotice').hidden = !(log && log.on === true && folder && folder.on === true && folder.error);
  }).catch(() => {});
  // Every folder whose permission is gone, in one line with one button; the lines above that tell the same
  // of a single folder are left out then.
  const { folderPlaces } = ns;
  async function showFolderNotices() {
    await Promise.all([showBackupNotice(), showActivityNotice()]);
    const missing = agreementPending ? [] : folderPlaces.missingOf(await folderPlaces.list());
    document.getElementById('foldersNotice').hidden = !missing.length;
    if (!missing.length) return;
    document.getElementById('foldersNoticeText').textContent = `Klasöre yazma izni yenilenmeli: ${missing.map((p) => p.name).join(', ')}.`;
    const gone = new Set(missing.map((p) => p.key));
    if (gone.has('yedek') && document.getElementById('backupNotice').dataset.why === 'FOLDER_PERMISSION') document.getElementById('backupNotice').hidden = true;
    if (gone.has('etkinlik-kaydi')) document.getElementById('activityNotice').hidden = true;
  }
  document.getElementById('foldersNoticeBtn').addEventListener('click', async () => {
    const btn = document.getElementById('foldersNoticeBtn');
    btn.disabled = true;
    const res = await folderPlaces.renewAll().finally(() => { btn.disabled = false; });
    // Not given: the page tells what can be done
    if (res.missing.length && !res.given) openFolderPage(true);
    settingsForm.refreshLocation();
    await showFolderNotices();
  });
  showBackupNotice();
  showActivityNotice();
  document.getElementById('aboutBtn').addEventListener('click', openAbout);
  document.getElementById('updateNoticeBtn').addEventListener('click', openAbout);
  const showNewer = (st) => {
    const newer = st && st.ok ? st.newer : null;
    document.getElementById('updateNotice').hidden = !newer;
    if (newer) document.getElementById('updateNoticeText').textContent = `Kâtip ${newer.version} yayımlandı; yeni sürümün lisansı ve kurulumu Hakkında sayfasında.${newer.newId ? ' Bu sürümde kayıtlar kendiliğinden taşınmaz: güncellemeden önce yedek alınmalıdır.' : ''}`;
  };
  const updateUi = ns.bindUpdateControls({ button: document.getElementById('updateCheckBtn'), text: document.getElementById('updateText') }, showNewer);

  els.hiddenBtn.addEventListener('click', async () => {
    await ns.shell.openPage('hidden', { keepOpen: true });
    window.close();
  });
  /*
   * Notes: the count of the open case's notes and of every note, asked of the background
   * (the notes are sealed; only the counts come here). Their pages show and change them.
   */
  let noteCounts = null;
  let notesCaseHash = '';

  async function loadNoteCounts() {
    const resp = await chrome.runtime.sendMessage({ type: MSG.NOTES_COUNT }).catch(() => null);
    noteCounts = resp && resp.ok ? resp : null;
    paintNotes();
  }

  function renderCaseNotes(state) {
    notesCaseHash = state && state.caseHash && state.caseInfo && state.caseInfo.title ? state.caseHash : '';
    paintNotes();
  }

  function paintNotes() {
    const total = noteCounts ? noteCounts.total : 0;
    els.notesDesc.textContent = total ? `${fmt(total)} not · dava, evrak ve bağımsız notlar` : 'Dava, evrak ve bağımsız notlar';
    const n = noteCounts && notesCaseHash ? (noteCounts.byCase[notesCaseHash] || 0) : 0;
    show(els.caseNotesRow, Boolean(notesCaseHash && noteCounts));
    els.caseNotesText.textContent = n ? `Bu davada ${fmt(n)} not var.` : 'Bu davaya not yazılmamış.';
    show(els.caseNotesBtn, n > 0);
  }

  // The notes are on the Açık dava page. The case is in its address: a page left open on another
  // case is loaded again, so that nothing is shown or written for the earlier one.
  const caseQuery = (tabId) => {
    const params = new URLSearchParams();
    if (notesCaseHash) params.set('dava', notesCaseHash.toLowerCase());
    if (tabId) params.set('tabId', String(tabId));
    return params.toString() ? `?${params}` : '';
  };
  els.caseNotesBtn.addEventListener('click', async () => {
    await ns.shell.openPage('case', { query: `${caseQuery()}#notlar` });
    window.close();
  });
  els.caseNoteAddBtn.addEventListener('click', async () => {
    await ns.shell.openPage('case', { query: `${caseQuery()}#yeni-not` });
    window.close();
  });
  els.notesBtn.addEventListener('click', async () => {
    await ns.shell.openPage('notes', { keepOpen: true });
    window.close();
  });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === MSG.NOTES_CHANGED) loadNoteCounts().catch(() => {});
    return false;
  });
  loadNoteCounts().catch(() => {});

  /*
   * Reminders: the reminders whose time has come, each with its answers (a card above the
   * others, as the watch's strip), and the row of their page with the counts.
   */
  const remUi = ns.remindersUi;
  const REM_SHOWN = 3;
  async function loadReminders() {
    if (agreementPending || !remUi) return;
    const [due, counts] = await Promise.all([remUi.api.due().catch(() => null), remUi.api.counts().catch(() => null)]);
    const list = (due && due.reminders) || [];
    const prefs = (due && due.prefs) || (await remUi.readPrefs());
    els.remDueList.replaceChildren(...list.slice(0, REM_SHOWN).map((r) => remUi.renderReminder(r, {
      now: (due && due.now) || Date.now(),
      prefs,
      compact: true,
      showLinks: true,
      onChanged: () => loadReminders().catch(() => {}),
      onError: (e) => { els.remMoreText.textContent = e.message; show(els.remMoreText, true); }
    })));
    els.remStateText.textContent = list.length ? `zamanı gelen ${fmt(list.length)} hatırlatma` : '';
    els.remMoreText.textContent = list.length > REM_SHOWN ? `Ve ${fmt(list.length - REM_SHOWN)} hatırlatma daha; Hatırlatıcılar sayfasında.` : '';
    show(els.remMoreText, list.length > REM_SHOWN);
    show(els.remStrip, list.length > 0 && !agreementPending);
    const active = counts ? counts.active : 0;
    els.remindersDesc.textContent = counts && counts.due
      ? `${fmt(counts.due)} zamanı gelen · ${fmt(active)} etkin hatırlatıcı`
      : active ? `${fmt(active)} etkin hatırlatıcı` : 'Bir kez, yinelenen ve tarihsiz hatırlatıcılar';
  }
  els.remOpenBtn.addEventListener('click', async () => {
    await ns.shell.openPage('reminders', { keepOpen: true });
    window.close();
  });
  els.remindersBtn.addEventListener('click', async () => {
    await ns.shell.openPage('reminders', { keepOpen: true });
    window.close();
  });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === MSG.REMINDERS_CHANGED) loadReminders().catch(() => {});
    return false;
  });
  loadReminders().catch(() => {});

  els.casesBtn.addEventListener('click', async () => {
    await ns.shell.openPage('cases', { keepOpen: true });
    window.close();
  });
  // The record changed (a download ended, a history removed): read again.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[globalThis.UyapDownloader.downloadedCases.KEY] && lastDownloadFor) {
      lastDownloadInfo = null;
      loadLastDownload(lastDownloadFor).catch(() => {});
    }
  });

  let historyShownFor = '';
  const CASE_OPEN = [PORTAL_STATUS.READY, PORTAL_STATUS.EMPTY_CASE, PORTAL_STATUS.EVRAK_TAB_INACTIVE];
  /** The case whose history can be reset: the one open now (on any tab), while nothing runs; else nothing. */
  function renderHistory(state) {
    const inQueue = state && state.queue && state.queue.mine && state.queue.state !== 'stopped' && state.queue.state !== 'done';
    const open = state && !inQueue && state.caseHash && state.caseInfo && state.caseInfo.title && CASE_OPEN.includes(state.portalStatus);
    const key = open ? state.caseHash : '';
    show(els.historyBlock, Boolean(key));
    if (key === historyShownFor) return;
    historyShownFor = key;
    show(els.historyConfirm, false);
    show(els.clearHistoryBtn, true);
    setNotice(els.historyDone, '');
    const no = key ? splitCaseTitle(state.caseInfo.title).number : '';
    els.historyCase.textContent = key ? `Açık dava: ${no}. Kâtip’in bu davayla ilgili indirme kayıtlarını siler; dosyalara dokunmaz.` : '';
    els.historyConfirmTitle.textContent = `${no} davasının indirme geçmişi sıfırlansın mı?`;
  }

  function renderAgreementGate() {
    stopLoading();
    setStatus('Sözleşme onayı bekleniyor', 'warn');
    show(els.agreementCard, true);
    for (const el of [els.portalNoticeCard, els.caseCard, els.progressCard, els.startBtn,
      els.activeControlsRow, els.retryFailedBtn, els.folderSyncBtn, els.hearingsBtn, els.casesBtn, els.hiddenBtn, els.notesBtn, els.remindersBtn, els.remStrip, els.watchBtn, els.watchCaseBtn, els.watchCaseDesc, els.queuePageBtn, els.settingsBtn, els.footSettingsBtn, document.getElementById('backupBtn'), els.logsSection, els.namingCard]) {
      show(el, false);
    }
  }

  async function initializePopup() {
    try {
      if (!isAgreementAccepted(await readAgreementRecord())) {
        agreementPending = true;
        els.locationMissing.hidden = true;
        renderAgreementGate();
        return;
      }
      agreementPending = false;
      show(els.agreementCard, false);
      show(els.settingsBtn, true);
      showFolderNotices().catch(() => {});
      // Once after installing or updating: what the page refresh setting means, both ways.
      ns.pageRefreshUi.showInfoOnce(popupNotice()).catch(() => {});
      settingsForm.refreshLocation();
      countSessionLog();
      readWatch().catch(() => {});
      // Automatically only when the chosen time has passed since the last look
      chrome.runtime.sendMessage({ type: MSG.UPDATE_CHECK, auto: true }).then(() => updateUi.refresh()).catch(() => {});
      const tab = await resolveTargetTab();
      if (!tab || typeof tab.id !== 'number') {
        renderNotReady(PORTAL_STATUS.UNSUPPORTED_TAB, 'Etkin sekme bilgisi alınamadı.');
        return;
      }
      activeTabId = tab.id;
      activeTabUrl = tab.url || '';

      startLoading();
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

      tabReady = true;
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
  els.rescanBtn.addEventListener('click', () => {
    startLoading();
    sendToTab(MSG.SCAN_CURRENT_PAGE, { expandFolders: true });
  });
  els.activateEvrakTabBtn.addEventListener('click', () => {
    startLoading();
    sendToTab(MSG.ACTIVATE_EVRAK_TAB);
  });
  els.scanAllPagesBtn.addEventListener('click', () => sendToTab(MSG.SCAN_ALL_PAGES));

  let noticeOfPopup = null;
  const popupNotice = () => (noticeOfPopup = noticeOfPopup || ns.createWatchNotice());
  /** With the page refresh setting off, a long work is begun only after the user is told about it. */
  const beforeLongRun = () => ns.pageRefreshUi.beforeLongRun(popupNotice()).catch(() => false);
  /** The settings sent with a run: the form, with the page refresh as stored (it may have been turned on just now). */
  async function runSettings() {
    const got = await chrome.storage.local.get(ns.STORAGE_KEYS.SETTINGS).catch(() => ({}));
    return { ...settingsForm.values(), pageRefresh: ns.sanitizeSettings((got && got[ns.STORAGE_KEYS.SETTINGS]) || {}).pageRefresh };
  }

  els.startBtn.addEventListener('click', async () => {
    if (!(await beforeLongRun())) return;
    // A chosen download folder whose access lapsed (Chrome restart) is renewed right here, with
    // the click as the required user gesture; the run is not started without it.
    if (!(await ensureLocationAccess())) return;
    await settingsForm.ready;
    sendToTab(MSG.START_BATCH, { settings: await runSettings() });
  });

  els.onlyNewBtn.addEventListener('click', async () => {
    if (!(await beforeLongRun())) return;
    if (!(await ensureLocationAccess())) return;
    await settingsForm.ready;
    sendToTab(MSG.START_BATCH, { settings: await runSettings(), onlyNew: true });
  });
  els.selectBtn.addEventListener('click', async () => {
    if (!activeTabId) return;
    // The Açık dava page of this UYAP tab, in the one Kâtip tab
    await ns.shell.openPage('case', { query: caseQuery(activeTabId) });
    window.close();
  });

  const openQueuePage = async (read) => {
    const tabId = activeTabId ? `?tabId=${activeTabId}` : '';
    // One queue page at a time: the open one is brought forward and told of this UYAP tab.
    const opened = await ns.shell.openPage('queue', { query: tabId, keepOpen: true });
    if (opened.same && activeTabId) await chrome.runtime.sendMessage({ type: MSG.QUEUE_PAGE_TAB, tabId: activeTabId, read }).catch(() => {});
    window.close();
  };
  // One hearings page at a time: the open one is brought forward.
  els.hearingsBtn.addEventListener('click', async () => {
    await ns.shell.openPage('hearings', { query: activeTabId ? `?tabId=${activeTabId}` : '', keepOpen: true });
    window.close();
  });
  // One watch page at a time: the open one is brought forward.
  const openWatchPage = async () => {
    await ns.shell.openPage('watch', { keepOpen: true });
    window.close();
  };
  els.watchBtn.addEventListener('click', openWatchPage);
  els.watchOpenBtn.addEventListener('click', openWatchPage);
  const watchSend = async (message, failText) => {
    const resp = await chrome.runtime.sendMessage(message).catch(() => null);
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || failText);
    return resp;
  };
  const watchClick = (button, fn) => button.addEventListener('click', async () => {
    button.disabled = true;
    setNotice(els.errorBanner, '');
    try {
      await fn();
    } catch (err) {
      setNotice(els.errorBanner, (err && err.message) || String(err));
    } finally {
      button.disabled = false;
      await readWatch();
    }
  });
  const dueNow = () => (watchInfo && Array.isArray(watchInfo.due) ? watchInfo.due : []);
  watchClick(els.watchAckBtn, async () => {
    await watchSend({ type: MSG.WATCH_REMIND, ack: true }, 'Hatırlatma kapatılamadı.');
    watchNote('Denetim, UYAP Vatandaş Portal’a giriş yapıldığında sorulur.');
  });
  watchClick(els.watchSkipBtn, async () => {
    const n = dueNow().length;
    if (n) await watchSend({ type: MSG.WATCH_ACTION, action: { type: 'skip', hs: dueNow() } }, 'Denetim atlanamadı.');
    if (watchInfo && watchInfo.listDue) await watchSend({ type: MSG.CASE_LIST_ACTION, action: { type: 'skip' } }, 'Dava listesinin yenilenmesi atlanamadı.');
    watchNote(`${n ? `${fmt(n)} davanın denetimi` : 'Dava listesinin yenilenmesi'} bu seferlik atlandı; sonraki denetim bir dönem sonra, takip saatinde.`);
  });
  els.watchDropBtn.addEventListener('click', () => { watchDropOpen = true; renderWatch(lastState); });
  els.watchDropNoBtn.addEventListener('click', () => { watchDropOpen = false; renderWatch(lastState); });
  watchClick(els.watchDropYesBtn, async () => {
    const n = dueNow().length;
    watchDropOpen = false;
    await watchSend({ type: MSG.WATCH_ACTION, action: { type: 'drop', hs: dueNow() } }, 'Davalar takipten çıkarılamadı.');
    watchNote(`${fmt(n)} dava takip listesinden çıkarıldı.`);
  });
  watchClick(els.watchCheckBtn, async () => {
    const resp = await watchSend({ type: MSG.WATCH_REMIND }, 'Takip süreleri denetlenemedi.');
    watchNote(resp.due ? '' : 'Takip süresi dolan dava yok.');
  });
  watchClick(els.watchNowBtn, async () => {
    if (!(await beforeLongRun())) return;
    const resp = await watchSend({ type: MSG.WATCH_CHECK_NOW }, 'Denetim başlatılamadı.');
    watchNote(resp.queued ? resp.queued.text : 'Denetim UYAP sekmesinde başladı; sonucu takip sayfasında ve işlem kaydında görülebilir.');
  });
  watchClick(els.watchNewBtn, async () => {
    if (!(await beforeLongRun())) return;
    if (!(await ensureLocationAccess())) return;
    await watchSend({ type: MSG.WATCH_DOWNLOAD_NEW }, 'Yeni evraklar indirilemedi.');
    window.close();
  });
  els.watchCaseBtn.addEventListener('click', async () => {
    els.watchCaseBtn.disabled = true;
    try {
      // Past MANY_CASES the load and its responsibility are told first.
      const cw = ns.caseWatch;
      const total = (watchInfo && watchInfo.watch ? watchInfo.watch.cases.length : 0) + 1;
      if (total > cw.MANY_CASES) {
        const choice = await popupNotice().show({ title: 'Kâtip: çok sayıda dava', text: cw.manyCasesText(total), buttons: [{ id: 'no', label: 'Vazgeç' }, { id: 'yes', label: 'Takibe al', primary: true }] }).catch(() => 'no');
        if (choice !== 'yes') return;
      }
      const resp = await chrome.tabs.sendMessage(activeTabId, { type: MSG.WATCH_OPEN_CASE }).catch(() => null);
      if (!resp || !resp.ok) {
        setNotice(els.errorBanner, (resp && resp.error) || 'Dava takibe alınamadı.');
        return;
      }
      watchNote(resp.queued ? resp.queued.text : 'Dava takibe alındı; evrak listesi okunuyor.');
      await readWatch();
    } finally {
      els.watchCaseBtn.disabled = false;
    }
  });
  els.multiBtn.addEventListener('click', () => openQueuePage(true));
  els.queuePageBtn.addEventListener('click', () => openQueuePage(false));
  ns.workUi.onDraw(() => {
    els.stopBtn.textContent = myQueue() ? 'Kuyruğu durdur' : 'Durdur';
    drawWorks();
  });

  els.pauseBtn.addEventListener('click', () => sendToTab(MSG.PAUSE_BATCH));
  els.resumeBtn.addEventListener('click', async () => {
    if (!(await ensureLocationAccess())) return;
    sendToTab(MSG.RESUME_BATCH);
  });
  els.skipFailingBtn.addEventListener('click', async () => {
    if (!(await ensureLocationAccess())) return;
    sendToTab(MSG.RESUME_BATCH, { skipFailing: true });
  });
  els.stopBtn.addEventListener('click', async () => {
    const q = myQueue();
    const p = (tabState && tabState.progress) || {};
    const scanning = tabState && tabState.runStatus === RUN_STATUS.SCANNING;
    const asked = { state: tabState && tabState.runStatus === RUN_STATUS.RUNNING ? 'running' : 'paused' };
    const watching = Boolean(tabState && tabState.work && tabState.work.kept === 'watch');
    const job = watching ? ns.workUi.jobOf('watch', 'list') || { kind: 'list', progress: {} } : q
      ? { ...asked, kind: 'queue', progress: { done: q.finished, total: q.total } }
      : { ...asked, kind: scanning ? 'scan' : 'download', progress: { done: (p.completed || 0) + (p.skipped || 0) + (p.failed || 0), total: p.total || 0 } };
    if (await ns.workUi.confirmStop(job)) sendToTab(MSG.STOP_BATCH);
  });
  els.retryFailedBtn.addEventListener('click', async () => {
    if (!(await ensureLocationAccess())) return;
    sendToTab(MSG.RETRY_FAILED);
  });
  els.openFolderBtn.addEventListener('click', openDownloadFolder);
  // Single ZIP of the case folder: the ZIP page reads what it needs from the UYAP tab.
  els.zipBtn.addEventListener('click', async () => {
    if (!activeTabId) return;
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/zip/zip.html?tabId=${activeTabId}`) });
    window.close();
  });
  // The whole log since the browser was opened (log page, separate tab).
  els.logsAllLink.addEventListener('click', async (event) => {
    event.preventDefault();
    await chrome.tabs.create({ url: chrome.runtime.getURL('src/log/log.html') });
  });
  // Case merge page (separate tab): it reads what it needs from the UYAP tab.
  els.mergeBtn.addEventListener('click', async () => {
    if (!activeTabId) return;
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/merge/merge.html?tabId=${activeTabId}`) });
    window.close();
  });
  // "Yine de işle": archives past the automatic limits, processed with the user's approval.
  els.approveArchivesBtn.addEventListener('click', async () => {
    if (!pendingApprovalPaths.length) return;
    els.approveArchivesBtn.disabled = true;
    els.approveArchivesBtn.textContent = 'İşleniyor…';
    try {
      await sendToTab(MSG.APPROVE_ARCHIVES, { paths: pendingApprovalPaths });
    } finally {
      els.approveArchivesBtn.disabled = false;
      els.approveArchivesBtn.textContent = 'Yine de işle';
    }
  });
  // Resetting the history asks first: what goes, what stays and what the next download will do.
  els.clearHistoryBtn.addEventListener('click', () => {
    const s = settingsForm.values();
    const skip = !s || s.skipCompleted;
    els.historyEffect.textContent = !skip
      ? 'Ayarlarda “Daha önce indirilen evrakları atla” kapalı olduğu için sonraki indirmede bütün evraklar zaten yeniden indirilir.'
      : locationIsFolder
        ? 'Sonraki indirmede, seçilen klasörde dosyası bulunan evraklar yine atlanır; klasörde bulunmayanlar indirilir. Bütün evrakların yeniden inmesi için “Daha önce indirilen evrakları atla” kapatılmalıdır.'
        : 'Sonraki indirmede bütün evraklar yeniden indirilir. Önceki dosyalar Chrome indirme klasöründe duruyorsa “ (1)” ekli kopyaları oluşur.';
    setNotice(els.historyDone, '');
    show(els.clearHistoryBtn, false);
    show(els.historyConfirm, true);
    els.historyConfirm.scrollIntoView({ block: 'nearest' });
    els.historyNoBtn.focus();
  });
  const closeHistoryConfirm = () => {
    show(els.historyConfirm, false);
    show(els.clearHistoryBtn, true);
  };
  els.historyNoBtn.addEventListener('click', closeHistoryConfirm);
  els.historyYesBtn.addEventListener('click', async () => {
    const no = els.historyConfirmTitle.textContent.split(' davasının')[0];
    els.historyYesBtn.disabled = true;
    try {
      const resp = await sendToTab(MSG.CLEAR_CASE_HISTORY, { caseHash: historyShownFor });
      closeHistoryConfirm();
      if (resp && resp.ok) ns.notify.result(els.historyDone, `${no} davasının indirme geçmişi sıfırlandı. İndirilmiş dosyalar yerinde duruyor.`, 'ok', { kept: 'Bir davanın indirme geçmişi sıfırlandı.' });
    } finally {
      els.historyYesBtn.disabled = false;
    }
  });

  els.folderSyncBtn.addEventListener('click', async () => {
    if (!activeTabId) return;
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/sync/sync.html?tabId=${activeTabId}`) });
    window.close();
  });

  // Download location (folder chosen on the "İndirme yeri" page)
  const { FOLDER_KEYS, loadFolderRecord, heldFolderRecord, folderPermission } = globalThis.UyapDownloader.folderStore;
  const CONSENT_KEY = globalThis.UyapDownloader.STORAGE_KEYS.CHROME_FOLDER_CONSENT;
  /** Chrome's download folder was chosen knowingly on the "İndirme yeri" page. */
  async function chromeFolderConsented() {
    try {
      const stored = await chrome.storage.local.get(CONSENT_KEY);
      return Boolean(stored && stored[CONSENT_KEY] && stored[CONSENT_KEY].confirmedAt);
    } catch {
      return false;
    }
  }

  function openFolderPage(renew = false) {
    chrome.tabs.create({ url: chrome.runtime.getURL(`src/folder/folder.html${renew ? '?renew=1' : ''}`) });
    window.close();
  }

  // The settings are stored by the form itself; the UYAP tab is told at once.
  const settingsForm = globalThis.UyapDownloader.settingsForm.createSettingsForm($('settingsForm'), {
    layout: 'popup',
    onChange: () => { if (activeTabId && tabReady) sendToTab(MSG.UPDATE_SETTINGS); },
    onLocation: (loc) => {
      locationIsFolder = Boolean(loc.folder);
      els.locationMissing.hidden = Boolean(loc.folder) || loc.consent || agreementPending;
    },
    openFolderPage,
    renewLocation: async () => { if (await ensureLocationAccess()) setNotice(els.errorBanner, ''); }
  });

  /**
   * Returns true when downloads can be written: Chrome's download folder is used, or the chosen
   * folder is (again) accessible. Chrome then offers "allow on every visit"; once chosen, the
   * question is not asked again after a restart.
   */
  async function ensureLocationAccess() {
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
    if (!rec || !rec.handle) {
      if (await chromeFolderConsented()) return true;
      // No download location yet: the "İndirme yeri" page explains the choice.
      openFolderPage(false);
      return false;
    }
    let permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    const asked = permission !== 'granted';
    if (asked) {
      permission = await folderPermission(rec.handle, true).catch(() => 'denied');
    }
    if (permission === 'granted') {
      // The answer may have opened the other folders too
      await chrome.runtime.sendMessage({ type: asked ? MSG.FOLDERS_RENEWED : MSG.ENSURE_WRITER }).catch(() => null);
      settingsForm.refreshLocation();
      return true;
    }
    openFolderPage(true);
    return false;
  }

  /*
   * Originals that waited for a merged PDF and were not written into their folder: the browser was
   * closed meanwhile (the folder's permission has to be granted again), or writing failed. Those of
   * a tab that is still open are its own and left alone.
   */
  const heldStore = globalThis.UyapDownloader.heldOriginals;
  let orphanHeld = [];
  async function orphanHeldOriginals() {
    if (!heldStore) return [];
    const metas = await heldStore.list().catch(() => []);
    if (!metas.length) return [];
    const got = await chrome.storage.session.get('katip_tarayici_acilis').catch(() => ({}));
    const since = Number(got && got.katip_tarayici_acilis) || 0;
    const out = [];
    for (const m of metas) {
      const alive = Number.isInteger(m.owner) && m.at >= since && (await chrome.tabs.get(m.owner).then(() => true, () => false));
      if (!alive) out.push(m);
    }
    return out;
  }
  async function renderHeld() {
    orphanHeld = await orphanHeldOriginals();
    const cases = new Set(orphanHeld.map((m) => m.caseFolderName));
    setNotice(els.heldText, orphanHeld.length
      ? `Klasöre yazılmamış ${orphanHeld.length} özgün dosya bekliyor (${[...cases].join(', ')}). Birleşik PDF’leri tamamlanmadan tarayıcı kapanmış ya da yazma başarısız olmuş.`
      : '');
    els.heldNotice.hidden = !orphanHeld.length;
  }
  els.heldWriteBtn.addEventListener('click', async () => {
    els.heldWriteBtn.disabled = true;
    setNotice(els.heldDone, '');
    try {
      // The folder's permission is asked here (a click is needed for it).
      const ids = [];
      for (const key of new Set(orphanHeld.map((m) => m.key))) {
        const rec = await heldFolderRecord(key).catch(() => null);
        if (!rec || !rec.handle) continue;
        const permission = await folderPermission(rec.handle, true).catch(() => 'denied');
        if (permission === 'granted') ids.push(...orphanHeld.filter((m) => m.key === key).map((m) => m.id));
      }
      const asked = orphanHeld.filter((m) => ids.includes(m.id));
      const leftOut = orphanHeld.length - asked.length;
      const cases = [...new Set(asked.map((m) => m.caseFolderName))].join(', ');
      if (!ids.length) {
        setNotice(els.errorBanner, 'Bekleyen dosyaların klasörüne yazma izni verilmedi ya da klasör bilgisi bulunamadı.');
        return;
      }
      setNotice(els.heldText, `${ids.length} özgün dosya klasöre yazılıyor…`);
      const resp = await chrome.runtime.sendMessage({ type: MSG.FLUSH_HELD, filter: { ids } }).catch(() => null);
      const failed = resp && Array.isArray(resp.failed) ? resp.failed.length : 0;
      const done = resp && resp.ok !== false ? (Number(resp.written) || 0) + (Number(resp.same) || 0) : 0;
      if (!resp || resp.ok === false) setNotice(els.errorBanner, (resp && resp.error) || 'Bekleyen dosyalar klasöre yazılamadı.');
      else if (failed) setNotice(els.errorBanner, `${failed} dosya klasöre yazılamadı: ${resp.failed.map((f) => f.message).join(' ')}`);
      else setNotice(els.errorBanner, leftOut ? `${leftOut} dosyanın klasörüne yazma izni verilmedi ya da klasör bilgisi bulunamadı; bu dosyalar beklemeye devam ediyor.` : '');
      if (done) {
        const same = Number(resp.same) || 0;
        setNotice(els.heldDone, `${done} özgün dosya klasöre yazıldı${failed ? '' : ` (${cases})`}${same ? `; ${same} tanesi klasörde zaten aynısıyla bulunuyordu` : ''}.`);
      }
    } finally {
      els.heldWriteBtn.disabled = false;
      await renderHeld();
    }
  });
  renderHeld().catch(() => {});

  els.chooseLocationBtn.addEventListener('click', () => openFolderPage(false));
  const openAgreementPage = () => {
    chrome.tabs.create({ url: chrome.runtime.getURL(AGREEMENT_PAGE) });
    window.close();
  };
  els.openAgreementBtn.addEventListener('click', openAgreementPage);

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg && msg.type === MSG.FOLDERS_CHANGED) {
      showFolderNotices().catch(() => {});
      settingsForm.refreshLocation();
    }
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
