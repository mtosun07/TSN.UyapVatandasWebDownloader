(function initKatipPopup() {
  'use strict';

  const {
    MSG,
    RUN_STATUS,
    PORTAL_STATUS,
    DOWNLOAD_MODE,
    FOLDER_STRUCTURE_GROUPS,
    ATTACHMENT_LAYOUT_OPTIONS,
    AGREEMENT_PAGE,
    sanitizeSettings,
    isAgreementAccepted,
    readAgreementRecord,
    planItems,
    SHORTENING_MODES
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
    structureOptions: $('structureOptions'),
    attachmentOptions: $('attachmentOptions'),
    layoutPreview: $('layoutPreview'),

    namingCard: $('namingCard'),
    namingText: $('namingText'),
    namingForm: $('namingForm'),
    namingOptions: $('namingOptions'),
    namingError: $('namingError'),
    namingSubmitBtn: $('namingSubmitBtn'),
    dedupRecentCheckbox: $('dedupRecentCheckbox'),
    showOverlayCheckbox: $('showOverlayCheckbox'),

    settingsSection: $('settingsSection'),
    logsSection: $('logsSection'),
    logsList: $('logsList')
  };

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  /* Folder structure (two groups) and attachment layout, with an example computed by the planner */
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

  const structureRadios = [];
  for (const group of FOLDER_STRUCTURE_GROUPS) {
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
  const attachmentRadios = ATTACHMENT_LAYOUT_OPTIONS.map((opt) => makeRadio('attachmentLayout', opt, els.attachmentOptions));
  const layoutRadios = [...structureRadios, ...attachmentRadios];
  const defaults = sanitizeSettings({});

  const checkedValue = (radios, fallback) => {
    const checked = radios.find((r) => r.checked);
    return checked ? checked.value : fallback;
  };
  const setChecked = (radios, value, fallback) => {
    const target = radios.find((r) => r.value === value) || radios.find((r) => r.value === fallback) || radios[0];
    target.checked = true;
  };
  const selectedStructure = () => checkedValue(structureRadios, defaults.folderStructure);
  const selectedAttachmentLayout = () => checkedValue(attachmentRadios, defaults.attachmentLayout);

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
    const items = [
      { ref: 'a', label: 'Genel Müzekkere 16/04/2024', meta: tip('1101', '16/04/2024'), folderSegments: folder, childCount: 1, ext: '.udf' },
      { ref: 'a1', parentRef: 'a', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: folder, ext: '.pdf' },
      { ref: 'b', label: 'Genel Müzekkere 20/04/2024', meta: tip('1102', '20/04/2024'), folderSegments: folder, childCount: 0, ext: '.udf' }
    ];
    if (withRecentOnly) {
      items.push({ ref: 'c', label: 'Ara Karar 02/12/2026', meta: tip('9001', '02/12/2026'),
        folderSegments: [root, 'Dosyaya Eklenen Son 20 Evrak'], inRecentFolder: true, childCount: 0, ext: '.udf' });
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

  function renderLayoutPreview() {
    const settings = {
      folderStructure: selectedStructure(),
      attachmentLayout: selectedAttachmentLayout(),
      deduplicateRecentFolder: els.dedupRecentCheckbox.checked,
      rootFolderName: 'UYAP_Evraklar'
    };
    const items = sampleItems(true);
    const result = planItems(items, SAMPLE_CASE, settings, null);
    if (!result.stems) {
      els.layoutPreview.textContent = '';
      return;
    }
    // Paths are shown from the case folder on.
    const paths = result.stems.map((stem, i) => `${stem.split('/').slice(1).join('/')}${items[i].ext}`);
    els.layoutPreview.textContent = drawTree(paths);
  }
  setChecked(structureRadios, defaults.folderStructure, defaults.folderStructure);
  setChecked(attachmentRadios, defaults.attachmentLayout, defaults.attachmentLayout);
  renderLayoutPreview();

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
      folderStructure: selectedStructure(),
      attachmentLayout: selectedAttachmentLayout(),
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
    setChecked(structureRadios, settings.folderStructure, defaults.folderStructure);
    setChecked(attachmentRadios, settings.attachmentLayout, defaults.attachmentLayout);
    els.dedupRecentCheckbox.checked = settings.deduplicateRecentFolder !== false;
    renderLayoutPreview();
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
    renderNamingCard(null);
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
      case RUN_STATUS.AWAITING_DECISION:
        setStatus('Seçim bekleniyor', 'warn');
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
    } else if (state.runStatus === RUN_STATUS.SCANNING || isAwaitingDecision) {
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
    renderNamingCard(isAwaitingDecision ? state.namingDecision : null);

    const disableInputs =
      state.runStatus === RUN_STATUS.RUNNING || state.runStatus === RUN_STATUS.SCANNING || isAwaitingDecision;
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
      els.activeControlsRow, els.retryFailedBtn, els.folderSyncBtn, els.settingsSection, els.namingCard]) {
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
  for (const input of [...layoutRadios, els.dedupRecentCheckbox]) {
    input.addEventListener('change', () => renderLayoutPreview());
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
