/**
 * Merge page: the whole case in one PDF ("dava-dosyasi-birlesik.pdf", in parts when it is too
 * large), made on this computer by the "case-merged-pdf" step (merged-pdf-steps.js); the case
 * index and the integrity report are written again afterwards, so they list the merged PDF.
 *
 * Opened from
 *  - the finish summary of the popup, or at the end of a run in the "Birleşik PDF (dava)" mode
 *    (?tabId=<UYAP tab>): the documents, parties and details of the finished run and the folder it
 *    was written to are asked from the UYAP tab (MSG.GET_MERGE_JOB). A run into Chrome's download
 *    folder cannot be read back: the user picks the case folder here;
 *  - the folder-sync page (?kaynak=esitleme&is=<token>): the case folder picked there (folder store,
 *    FOLDER_KEYS.MERGE, removed once taken); the documents are asked from the folder-sync page,
 *    which must stay open until the page has them.
 *
 * A case merged PDF that is there already is looked at when the page opens (the "case-merged-check"
 * step): how many new documents will be put into it, and which of its documents are no longer in
 * UYAP's list, is told above the button. Those no longer listed stay in the PDF unless they are
 * ticked there and the question before the merge is answered.
 *
 * In a queue of cases (&kuyruk=<the case's name in this session>) the page starts by itself with the queue's
 * settings, tells the queue how it ended (QUEUE_ACTION mergeEnded) and closes when nothing is left
 * for the user to see; the queue waits for it before the next case.
 *
 * Settings of this merge start from the extension's settings and are not stored. Converted copies
 * wait in the browser's private file area (OPFS) while the PDF is made and are removed afterwards,
 * also when the merge is stopped or fails.
 */
(function initKatipMergePage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG, AGREEMENT_REQUIRED_MESSAGE, isAgreementAccepted, readAgreementRecord, CASE_OUTPUT_STEPS, STORAGE_KEYS } = ns;
  const { FOLDER_KEYS, loadFolderRecord, clearFolderRecord, folderPermission } = ns.folderStore;
  const pp = ns.postprocess;

  const $ = (id) => document.getElementById(id);
  const els = {
    caseName: $('caseName'),
    errorBox: $('errorBox'),
    queueNote: $('queueNote'),
    sourceText: $('sourceText'),
    sourceWarn: $('sourceWarn'),
    pickBtn: $('pickBtn'),
    grantBtn: $('grantBtn'),
    optionsCard: $('optionsCard'),
    coverDetailsCheckbox: $('coverDetailsCheckbox'),
    keepTogetherCheckbox: $('keepTogetherCheckbox'),
    maxPartMBInput: $('maxPartMBInput'),
    maxPartPagesInput: $('maxPartPagesInput'),
    insertNewCheckbox: $('insertNewCheckbox'),
    repeatNotesCheckbox: $('repeatNotesCheckbox'),
    includeDataFilesCheckbox: $('includeDataFilesCheckbox'),
    pdfKindsList: $('pdfKindsList'),
    tableModeRow: $('tableModeRow'),
    heldText: $('heldText'),
    insertText: $('insertText'),
    goneText: $('goneText'),
    leaveOutBox: $('leaveOutBox'),
    leaveOutDetails: $('leaveOutDetails'),
    leaveOutCount: $('leaveOutCount'),
    leaveOutList: $('leaveOutList'),
    leaveOutDialog: $('leaveOutDialog'),
    leaveOutText: $('leaveOutText'),
    leaveOutNames: $('leaveOutNames'),
    leaveOutCancelBtn: $('leaveOutCancelBtn'),
    leaveOutOkBtn: $('leaveOutOkBtn'),
    targetText: $('targetText'),
    startBtn: $('startBtn'),
    stopBtn: $('stopBtn'),
    progressBox: $('progressBox'),
    meter: $('meter'),
    meterFill: $('meterFill'),
    progressText: $('progressText'),
    statusText: $('statusText'),
    resultCard: $('resultCard'),
    partsBlock: $('partsBlock'),
    partsList: $('partsList'),
    goneBlock: $('goneBlock'),
    goneList: $('goneList'),
    approvalsBlock: $('approvalsBlock'),
    approvalsList: $('approvalsList'),
    approveBtn: $('approveBtn'),
    unmergedBlock: $('unmergedBlock'),
    unmergedList: $('unmergedList'),
    missingBlock: $('missingBlock'),
    missingList: $('missingList')
  };

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  function formatBytes(n) {
    const units = ['bayt', 'KB', 'MB', 'GB', 'TB'];
    let x = Number(n) || 0;
    let u = 0;
    while (x >= 1024 && u < units.length - 1) {
      x /= 1024;
      u += 1;
    }
    if (u === 0) return `${fmt(x)} ${units[0]}`;
    return `${new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(x)} ${units[u]}`;
  }

  function showError(text) {
    els.errorBox.textContent = text || '';
    els.errorBox.hidden = !text;
  }

  function setStatus(text, tone = '') {
    els.statusText.textContent = text || '';
    if (tone) els.statusText.dataset.tone = tone;
    else delete els.statusText.dataset.tone;
  }

  const state = {
    caseFolderName: '',
    rootFolderName: '',
    data: null, // job data (documents, parties, details, case title)
    source: '', // 'folder' (stored handle) | 'pick' (the user picks the case folder here)
    recordHandle: null,
    recordStrip: false,
    folderHandle: null, // handle the post-processing target is made from
    folderStrip: false, // that handle is the case folder itself
    approved: [], // archives the user approved past the automatic limits
    pendingApprovals: [],
    running: false,
    controller: null,
    defaults: null, // merge options from the extension's settings
    queueCase: '', // case of a queue this page works for
    outcome: null, // { ok, error } of the last merge
    check: null, // what the merged PDF in the folder holds against the case ("case-merged-check")
    checkNo: 0, // the latest look at it: an earlier one that ends later tells nothing
    leaveOut: new Set(), // documents gone from UYAP's list that are ticked to be taken out
    goneNew: 0, // documents found to be gone from UYAP's list for the first time
    queueDone: false, // the queue was told how this page's merge ended; the page is the user's
    heldKey: '', // folder record of the run: originals of it may wait for this merge
    heldCount: 0
  };

  // ---------------------------------------------------------------------------
  // Originals waiting for this merge (held-originals.js): the run was made with "Özgün dosyaları
  // da kaydet" off. Once the merged PDF is written, the originals in it are dropped and the others
  // written into the folder; when the merge is stopped or fails, or this page is closed, all of
  // them are written into the folder.
  // ---------------------------------------------------------------------------

  const held = ns.heldOriginals;

  function heldDeps() {
    return {
      folderHandleFor: async () => ({ handle: state.recordHandle, stripCaseFolder: state.recordStrip }),
      writeNewFile: ns.safeWrite.writeNewFile
    };
  }

  async function heldMetas() {
    if (!state.heldKey || !held) return [];
    return held.list({ key: state.heldKey, caseFolderName: state.caseFolderName }).catch(() => []);
  }

  function renderHeld() {
    els.heldText.hidden = !state.heldCount;
    els.heldText.textContent = state.heldCount
      ? `${fmt(state.heldCount)} özgün dosya, “Özgün dosyaları da kaydet” kapalı olduğu için tarayıcının bu eklentiye ayrılmış alanında bu birleşik PDF’i bekliyor. Birleşik PDF yazılınca içinde yer alanlar silinir, yer almayanlar klasöre yazılır; oluşturma durdurulur, başarısız olur ya da bu sayfa kapatılırsa hepsi klasöre yazılır.`
      : '';
  }

  /** Takes over the waiting originals from the UYAP tab: they are written if this page is closed. */
  async function takeOverHeld() {
    if (!state.heldKey || !held) return;
    const tab = await chrome.tabs.getCurrent().catch(() => null);
    if (tab && Number.isInteger(tab.id)) {
      await held.claim({ key: state.heldKey, caseFolderName: state.caseFolderName }, tab.id).catch(() => 0);
      await chrome.runtime.sendMessage({ type: MSG.FLUSH_HELD, watch: true }).catch(() => null);
    }
    state.heldCount = (await heldMetas()).length;
    renderHeld();
  }

  // ---------------------------------------------------------------------------
  // Settings of this merge
  // ---------------------------------------------------------------------------

  const radios = (name) => [...document.querySelectorAll(`input[name="${name}"]`)];
  const setRadio = (name, value) => {
    const list = radios(name);
    const target = list.find((r) => r.value === value) || list[0];
    if (target) target.checked = true;
  };
  const radioValue = (name) => {
    const r = radios(name).find((x) => x.checked);
    return r ? r.value : '';
  };
  const numberOrZero = (input) => {
    const n = Number.parseInt(input.value, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  async function loadDefaults() {
    let settings;
    try {
      const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
      settings = ns.sanitizeSettings(stored[STORAGE_KEYS.SETTINGS]);
      if (state.queueCase) {
        // A queue ends with the settings it was started with, also when others are chosen meanwhile.
        const resp = await chrome.runtime.sendMessage({ type: MSG.GET_QUEUE }).catch(() => null);
        if (resp && resp.queue && resp.queue.settings) settings = ns.sanitizeSettings(resp.queue.settings);
      }
    } catch {
      settings = ns.sanitizeSettings({});
    }
    const o = ns.mergeOptionsOf(settings);
    els.coverDetailsCheckbox.checked = o.coverDetails;
    els.keepTogetherCheckbox.checked = o.keepTogether;
    els.maxPartMBInput.value = o.maxPartMB ? String(o.maxPartMB) : '';
    els.maxPartPagesInput.value = o.maxPartPages ? String(o.maxPartPages) : '';
    setRadio('tableMode', o.tableMode);
    for (const b of kindBoxes) b.checked = !(o.skipPdfKinds || []).includes(b.dataset.kind);
    syncTableRow();
    setRadio('extractArchives', o.extractArchives);
    setRadio('duplicates', o.duplicates);
    els.insertNewCheckbox.checked = o.insertNew;
    els.repeatNotesCheckbox.checked = o.repeatNotes;
    els.includeDataFilesCheckbox.checked = o.includeDataFiles;
    state.defaults = o;
  }

  function mergeOptions() {
    return {
      ...(state.defaults || {}),
      duplicates: radioValue('duplicates') || 'all',
      insertNew: els.insertNewCheckbox.checked,
      repeatNotes: els.repeatNotesCheckbox.checked,
      includeDataFiles: els.includeDataFilesCheckbox.checked,
      coverDetails: els.coverDetailsCheckbox.checked,
      keepTogether: els.keepTogetherCheckbox.checked,
      maxPartMB: numberOrZero(els.maxPartMBInput),
      maxPartPages: numberOrZero(els.maxPartPagesInput),
      tableMode: radioValue('tableMode') || 'fit',
      skipPdfKinds: kindBoxes.filter((b) => !b.checked).map((b) => b.dataset.kind),
      extractArchives: radioValue('extractArchives') || 'off'
    };
  }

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
  function syncTableRow() {
    els.tableModeRow.hidden = !tableBox.checked;
  }
  tableBox.addEventListener('change', syncTableRow);

  function settingInputs() {
    return [
      els.coverDetailsCheckbox,
      els.keepTogetherCheckbox,
      els.maxPartMBInput,
      els.maxPartPagesInput,
      ...radios('tableMode'),
      ...kindBoxes,
      ...radios('extractArchives'),
      ...radios('duplicates'),
      els.insertNewCheckbox,
      els.repeatNotesCheckbox,
      els.includeDataFilesCheckbox
    ];
  }

  // ---------------------------------------------------------------------------
  // The case folder
  // ---------------------------------------------------------------------------

  function renderTarget() {
    els.targetText.textContent = `Birleşik PDF “${state.caseFolderName}” klasörüne ${ns.GENERATED_NAMES.CASE_MERGED_PDF} adıyla yazılır (bölümlere ayrılırsa “-1”, “-2” …). Klasördeki dosyalar değişmemişse ve ayarlar aynıysa yeniden oluşturulmaz. Ardından dizin ve bütünlük raporu yenilenir.`;
  }

  /** "3 yeni evrak ve 1 yeni ek" */
  function newText(r) {
    return [r.newDocuments ? `${fmt(r.newDocuments)} yeni evrak` : '', r.newAttachments ? `${fmt(r.newAttachments)} yeni ek` : ''].filter(Boolean).join(' ve ');
  }

  function renderCheck() {
    const c = state.check;
    let text = '';
    if (c && c.exists) {
      const added = newText(c);
      if (c.onlyInPdf && !c.readable) text = 'Klasördeki birleşik PDF’te hangi evrakın hangi sayfalarda olduğu kayıtlı değil; yeni evraklar bu PDF’e eklenemez ve PDF olduğu gibi bırakılır.';
      else if (c.onlyInPdf && !els.insertNewCheckbox.checked) text = added ? `${added} birleşik PDF’e eklenmeyecek; klasörde, ayarlara göre kaydedildiği biçimde kalacak.` : '';
      else if (added) text = `${added} eklenecek; birleşik PDF’in bütün bölümleri yeniden yazılacak.`;
    }
    els.insertText.textContent = text;
    els.insertText.hidden = !text;
    const gone = ((c && c.gone) || []).map((x) => x.title);
    // After a merge the result says it.
    els.goneText.hidden = !gone.length || Boolean(state.outcome);
    els.goneText.textContent = gone.length
      ? `Birleşik PDF’teki ${fmt(gone.length)} evrak portalın evrak listesinde bulunamadı; sayfaları birleşik PDF’te korunur: ${gone.slice(0, 5).join('; ')}${gone.length > 5 ? ` … ve ${fmt(gone.length - 5)} tane daha` : ''}.`
      : '';
    renderLeaveOut();
  }

  /** The documents that can be taken out: none when the merged PDF will be left as it is. */
  function removable() {
    const c = state.check;
    if (!c || !c.exists || !c.readable || (c.onlyInPdf && !els.insertNewCheckbox.checked)) return [];
    return c.gone || [];
  }

  const ticked = () => removable().filter((x) => state.leaveOut.has(x));

  function renderLeaveOut() {
    const list = removable();
    els.leaveOutBox.hidden = !list.length;
    els.leaveOutCount.textContent = fmt(ticked().length);
    els.leaveOutList.replaceChildren(...list.map((x) => {
      const label = document.createElement('label');
      label.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = state.leaveOut.has(x);
      input.addEventListener('change', () => {
        if (input.checked) state.leaveOut.add(x);
        else state.leaveOut.delete(x);
        els.leaveOutCount.textContent = fmt(ticked().length);
      });
      const text = document.createElement('span');
      text.textContent = x.title;
      label.append(input, text);
      return label;
    }));
  }

  /** Taking pages out may be the end of them: asked before it is done. */
  function confirmLeaveOut(items) {
    els.leaveOutText.textContent = `${fmt(items.length)} evrak yeni birleşik PDF’e alınmayacak. Klasörde özgünü bulunmayanların sayfaları geri getirilemez; portalın evrak listesinde de bulunmadıkları için yeniden indirilemezler.`;
    els.leaveOutNames.replaceChildren(...items.map((x) => {
      const li = document.createElement('li');
      li.textContent = x.title;
      return li;
    }));
    return new Promise((resolve) => {
      // The buttons answer by themselves: Chrome holds the close event back while the tab is hidden.
      const answer = (ok) => () => {
        resolve(ok);
        els.leaveOutDialog.close();
      };
      els.leaveOutOkBtn.onclick = answer(true);
      els.leaveOutCancelBtn.onclick = answer(false);
      els.leaveOutDialog.onclose = () => resolve(false); // Esc
      els.leaveOutDialog.showModal();
      els.leaveOutCancelBtn.focus();
    });
  }

  /** The merge as asked for on the page: with the documents ticked to be taken out. */
  async function requestMerge(force) {
    const items = ticked();
    if (items.length && !(await confirmLeaveOut(items))) return;
    await startMerge(force, items.flatMap((x) => x.paths));
  }

  function clearCheck() {
    state.check = null;
    state.leaveOut.clear();
    renderCheck();
    state.checkNo += 1;
    return state.checkNo;
  }

  /** Looks at the merged PDF in the folder; nothing is written. Not telling anything is no error. */
  async function checkExisting() {
    const no = clearCheck();
    if (!state.folderHandle) return;
    const handle = state.folderHandle;
    let target = pp.createFolderTarget(handle, { stripCaseFolder: state.folderStrip, caseFolderName: state.caseFolderName });
    const metas = state.source === 'folder' ? await heldMetas() : [];
    if (metas.length) target = held.overlayTarget(target, metas);
    const report = await pp.runPostProcess({
      caseFolderName: state.caseFolderName, rootFolderName: state.rootFolderName,
      processors: [CASE_OUTPUT_STEPS.CASE_MERGED_CHECK], data: { ...state.data, generatedAt: Date.now() }
    }, target).catch(() => null);
    // Started or another folder picked meanwhile: what was found no longer holds.
    if (state.running || no !== state.checkNo) return;
    state.check = (report && report.results && report.results.caseCheck) || null;
    renderCheck();
  }

  function useFolder(handle, strip, text) {
    state.folderHandle = handle;
    state.folderStrip = strip;
    els.pickBtn.hidden = state.source !== 'pick';
    els.grantBtn.hidden = true;
    els.sourceText.textContent = text;
    els.optionsCard.hidden = false;
    state.outcome = null;
    renderTarget();
    // In a queue the page starts by itself.
    if (!state.queueCase) checkExisting().catch(() => {});
  }

  async function openStoredFolder(request) {
    const permission = await folderPermission(state.recordHandle, request).catch(() => 'denied');
    if (permission !== 'granted') {
      els.sourceText.textContent = `“${state.recordHandle.name}” klasörüne erişim izni yenilenmelidir.`;
      els.grantBtn.hidden = false;
      return;
    }
    if (!state.recordStrip) {
      const inner = await state.recordHandle.getDirectoryHandle(state.caseFolderName).catch(() => null);
      if (!inner) {
        els.sourceText.textContent = '';
        showError(`“${state.recordHandle.name}” klasöründe “${state.caseFolderName}” dava klasörü bulunamadı. Klasör taşınmış ya da adı değiştirilmiş olabilir.`);
        return;
      }
      useFolder(state.recordHandle, false, `“${state.recordHandle.name}” klasöründeki “${state.caseFolderName}” dava klasörü.`);
      return;
    }
    useFolder(state.recordHandle, true, `“${state.recordHandle.name}” dava klasörü.`);
  }

  async function pickCaseFolder() {
    showError('');
    let picked;
    try {
      picked = await window.showDirectoryPicker({ id: 'katip-birlesik-klasor', mode: 'readwrite', startIn: 'downloads' });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showError(`Klasör açılamadı: ${err.message}`);
      return;
    }
    els.sourceWarn.hidden = true;
    if (picked.name !== state.caseFolderName) {
      // The folder that contains the case folder may have been picked.
      const inner = await picked.getDirectoryHandle(state.caseFolderName).catch(() => null);
      if (inner) {
        useFolder(picked, false, `Seçilen klasör: “${picked.name}” (içindeki “${state.caseFolderName}” dava klasörü).`);
        return;
      }
      els.sourceWarn.textContent = `Seçilen klasörün adı (“${picked.name}”) beklenen dava klasörü adıyla aynı değil. Doğru klasör seçildiyse devam edilebilir.`;
      els.sourceWarn.hidden = false;
    }
    useFolder(picked, true, `Seçilen klasör: “${picked.name}”.`);
  }

  // ---------------------------------------------------------------------------
  // Making the merged PDF
  // ---------------------------------------------------------------------------

  const PHASES = {
    check: 'Klasördeki dosyalar denetleniyor…',
    collect: 'Evraklar PDF’e çevriliyor',
    write: 'Birleşik PDF yazılıyor',
    save: 'Bölüm kaydediliyor',
    // After the PDF: the index and the report are written (they read every file of the folder).
    done: 'Dizin ve bütünlük raporu yazılıyor…'
  };

  let lastPaint = 0;
  function paintProgress(p, force = false) {
    const now = Date.now();
    if (!force && now - lastPaint < 150 && p.phase !== 'done') return;
    lastPaint = now;
    const pct = p.total > 0 ? Math.min(100, Math.floor((p.done / p.total) * 100)) : 0;
    els.meterFill.style.width = `${pct}%`;
    els.meter.setAttribute('aria-valuenow', String(pct));
    const label = PHASES[p.phase] || '';
    const part = p.parts > 1 ? ` · bölüm ${fmt(p.part)}/${fmt(p.parts)}` : '';
    const count = p.phase === 'collect' ? ` · ${fmt(p.done)} / ${fmt(p.total)} evrak` : (p.phase === 'write' || p.phase === 'save') ? ` · ${fmt(p.done)} / ${fmt(p.total)} sayfa` : '';
    els.progressText.textContent = `${label}${count}${part}${p.title ? ` · ${p.title}` : ''}`;
  }

  function setRunning(on) {
    state.running = on;
    els.startBtn.hidden = on;
    els.stopBtn.hidden = !on;
    els.stopBtn.disabled = false;
    els.pickBtn.disabled = on;
    els.approveBtn.disabled = on;
    for (const input of settingInputs()) input.disabled = on;
  }

  function fillList(block, list, items, text) {
    list.replaceChildren(...items.slice(0, 200).map((x) => {
      const li = document.createElement('li');
      li.textContent = text(x);
      return li;
    }));
    if (items.length > 200) {
      const li = document.createElement('li');
      li.textContent = `… ve ${fmt(items.length - 200)} tane daha`;
      list.append(li);
    }
    block.hidden = items.length === 0;
  }

  function renderResult(r) {
    const parts = (r && r.parts) || [];
    fillList(els.partsBlock, els.partsList, parts, (p) => [p.name, p.pages ? `${fmt(p.pages)} sayfa` : '', p.size ? formatBytes(p.size) : ''].filter(Boolean).join(' · '));
    state.pendingApprovals = (r && r.approvals) || [];
    fillList(els.goneBlock, els.goneList, (r && r.gone) || [], (t) => t);
    fillList(els.approvalsBlock, els.approvalsList, state.pendingApprovals, (a) => `${a.title || a.path}${a.reasons && a.reasons.length ? ` — ${a.reasons.join('; ')}` : ''}`);
    fillList(els.unmergedBlock, els.unmergedList, (r && r.unmerged) || [], (u) => `${u.path}${u.inner ? ` › ${u.inner}` : ''} — ${u.reason}`);
    fillList(els.missingBlock, els.missingList, (r && r.missing) || [], (m) => m);
    els.resultCard.hidden = !r;
  }

  const INSERT_LABEL = 'Yeni evrakları var olan dava birleşiğine tarih sırasına göre ekle';

  /** Why the merged PDF was left as it is, and where the new documents are. */
  function keptText(r) {
    const added = newText(r);
    if (r.keptWhy === 'off') return `Birleşik PDF’e dokunulmadı: “${INSERT_LABEL}” işaretli değil ve birleşik PDF’teki bazı evrakların özgünleri klasörde yok. ${added ? `${added} birleşik PDF’e eklenmedi, klasörde.` : 'Eklenmeyen yeni evrak yok.'}`;
    if (r.keptWhy === 'noMap') return 'Birleşik PDF’e dokunulmadı: içindeki bazı evrakların özgünleri klasörde yok ve bu PDF’te hangi evrakın hangi sayfalarda olduğu kayıtlı değil. Yeni evraklar birleşik PDF’e eklenmedi, klasörde.';
    if (r.keptWhy === 'shared') return `Birleşik PDF’e dokunulmadı: çıkarılmak istenen bir evrakın içeriği, birleşik PDF’te kalacak başka bir evrakın yerine de geçiyor. O evrak işaretlenmeden yeniden oluşturulabilir. ${added ? `${added} birleşik PDF’e eklenmedi, klasörde.` : ''}`.trim();
    return `Birleşik PDF’e dokunulmadı: yeniden oluşturulsaydı içindeki bazı evraklar eksik kalacaktı. ${added ? `${added} birleşik PDF’e eklenmedi, klasörde.` : ''}`.trim();
  }

  /** A line in the log of the browser session (shared/session-log.js), under the case's title. */
  function tellLog(level, text) {
    const c = (state.data && state.data.caseTitle) || '';
    chrome.runtime.sendMessage({ type: MSG.APPEND_LOG, entries: [{ ts: Date.now(), level, text, c }] }).catch(() => {});
  }

  /** The end of a merge in the activity log: the case by its full title, counts only. */
  function tellActivity(line) {
    if (!line || !ns.shell || !ns.shell.activityLine) return;
    ns.shell.activityLine({ k: 'uretim', dava: (state.data && state.data.caseTitle) || '', ...line, a: { ...(line.a || {}), kuyruk: Boolean(state.queueCase) || undefined } });
  }

  async function startMerge(force = false, leaveOut = []) {
    if (state.running || !state.folderHandle) return;
    showError('');
    setStatus('');
    const permission = await folderPermission(state.folderHandle, true).catch(() => 'denied');
    if (permission !== 'granted') {
      showError('Klasöre yazma izni verilmediği için birleşik PDF oluşturulamadı.');
      return;
    }
    setRunning(true);
    state.outcome = { ok: false, error: 'Birleşik PDF oluşturulamadı.' };
    state.goneNew = 0;
    clearCheck();
    els.progressBox.hidden = false;
    paintProgress({ phase: 'check', done: 0, total: 0 }, true);
    state.controller = new AbortController();
    tellLog('info', `Dava dosyasının birleşik PDF’i oluşturuluyor. Uygulanan ayarlar: ${ns.mergeOptionsText(mergeOptions(), { caseMerge: true })}.`);
    let settler = null;
    // The line of the activity log, written when the merge ends (also when it fails)
    let line = { o: 'birlesik-pdf-hata', m: 'Dava dosyasının birleşik PDF’i oluşturulamadı', s: 'hata' };
    try {
      let target = pp.createFolderTarget(state.folderHandle, { stripCaseFolder: state.folderStrip, caseFolderName: state.caseFolderName });
      const metas = state.source === 'folder' ? await heldMetas() : [];
      if (metas.length) {
        settler = held.createSettler(metas, target, 'caseMerged', heldDeps());
        target = held.overlayTarget(target, metas);
      }
      const report = await pp.runPostProcess({
        caseFolderName: state.caseFolderName,
        rootFolderName: state.rootFolderName,
        processors: [CASE_OUTPUT_STEPS.CASE_MERGED, CASE_OUTPUT_STEPS.INDEX, CASE_OUTPUT_STEPS.REPORT],
        signal: state.controller.signal,
        onProgress: (p) => paintProgress(p),
        data: {
          ...state.data,
          generatedAt: Date.now(),
          mergeOptions: mergeOptions(),
          approvedArchives: state.approved,
          mergeForce: Boolean(force),
          mergeLeaveOut: leaveOut
        }
      }, target, settler ? settler.hooks : null);
      if (settler) {
        await settler.finish();
        const sum = settler.summary();
        settler = null;
        state.heldCount = (await heldMetas()).length;
        renderHeld();
        if (sum && sum.failed.length) showError(`${fmt(sum.failed.length)} özgün dosya klasöre yazılamadı: ${sum.failed.map((f) => f.message).join(' ')} Eklenti penceresinden yeniden yazılabilir.`);
      }
      const r = (report.results && report.results.caseMerged) || null;
      const stepError = report.errors.find((e) => e.processor === CASE_OUTPUT_STEPS.CASE_MERGED);
      const others = report.errors.filter((e) => e.processor !== CASE_OUTPUT_STEPS.CASE_MERGED);
      if (stepError && stepError.code === 'ABORTED') {
        state.outcome = { ok: false, error: 'Birleşik PDF oluşturma durduruldu.' };
        line = { o: 'birlesik-pdf-durduruldu', m: 'Birleşik PDF oluşturma durduruldu', s: 'iptal' };
        setStatus(r && r.inserted
          ? 'Birleşik PDF oluşturma durduruldu. Önceki birleşik PDF değiştirilmedi; geçici kopyalar silindi.'
          : 'Birleşik PDF oluşturma durduruldu. Yarım kalan bölümler bir sonraki oluşturmada yenilenir; geçici kopyalar silindi.');
        els.progressBox.hidden = true;
        renderResult(null);
        return;
      }
      if (stepError) {
        state.outcome = { ok: false, error: stepError.message };
        line = { ...line, kod: String(stepError.code || stepError.message || '') };
        setStatus(`Birleşik PDF oluşturulamadı: ${stepError.message}`, 'error');
        els.progressBox.hidden = true;
        renderResult(r);
        return;
      }
      state.outcome = { ok: true, error: '' };
      // Finished: the result below replaces the progress bar.
      els.progressBox.hidden = true;
      const extracted = r && r.extracted ? r.extracted.length : 0;
      const gone = (r && r.gone) || [];
      state.goneNew = (r && r.goneNew) || 0;
      const leftOut = (r && r.leftOut) || [];
      const tail = [
        leftOut.length ? `${fmt(leftOut.length)} evrak birleşik PDF’ten çıkarıldı: ${leftOut.slice(0, 5).join('; ')}${leftOut.length > 5 ? ` … ve ${fmt(leftOut.length - 5)} tane daha` : ''}.` : '',
        gone.length ? `${fmt(gone.length)} evrak portalın evrak listesinde bulunamadı; birleşik PDF’teki sayfaları korundu.` : '',
        report.results && report.results.caseIndex && report.results.caseIndex.variants > 0 ? `${fmt(report.results.caseIndex.variants)} evrakın UDF’sinde aynı alan için farklı değerler var; PDF’e ilk değer yazıldı (ayrıntı dizinde).` : '',
        extracted > 0 ? `Arşivlerden ${fmt(extracted)} dosya klasöre çıkarıldı.` : '',
        others.length ? `Dizin ya da bütünlük raporu yazılamadı: ${others.map((e) => e.message).join(' ')}` : 'Dizin ve bütünlük raporu yenilendi.'
      ].filter(Boolean).join(' ');
      const added = (r && (r.newDocuments || 0) + (r.newAttachments || 0)) || 0;
      const counts = { [r && r.kept ? 'eklenmeyen' : 'eklenen']: added || undefined, portalda_olmayan: gone.length || undefined, cikarilan_evrak: leftOut.length || undefined, cikarilan: extracted || undefined, birlesmeyen: (r && r.unmerged ? r.unmerged.length : 0) || undefined, onay_bekleyen: (r && r.approvals ? r.approvals.length : 0) || undefined, dizin_rapor: others.length ? 'yazilamadi' : 'yazildi' };
      if (r && r.kept) {
        line = { o: 'birlesik-pdf-korundu', m: 'Var olan birleşik PDF’e dokunulmadı', s: others.length ? 'hata' : 'tamam', a: { neden: r.keptWhy, ...counts } };
        setStatus(`${keptText(r)} ${tail}`, others.length ? 'error' : 'warn');
        els.startBtn.textContent = 'Yeniden oluştur';
        state.forceNext = false;
      } else if (r && r.upToDate) {
        line = { o: 'birlesik-pdf-guncel', m: 'Birleşik PDF zaten güncel', s: others.length ? 'hata' : 'tamam', a: counts };
        setStatus(`Birleşik PDF zaten güncel (klasördeki dosyalar ve ayarlar değişmemiş). ${tail}`, others.length ? 'error' : 'ok');
        els.startBtn.textContent = 'Yine de yeniden oluştur';
        state.forceNext = true;
      } else {
        const parts = (r && r.parts) || [];
        const pages = parts.reduce((s, p) => s + (p.pages || 0), 0);
        line = { o: 'birlesik-pdf-olusturuldu', m: 'Dava dosyasının birleşik PDF’i oluşturuldu', s: others.length ? 'hata' : 'tamam', a: { bolum: parts.length, sayfa: pages, ...counts } };
        setStatus(`Birleşik PDF kaydedildi: ${parts.length > 1 ? `${fmt(parts.length)} bölüm, ` : ''}${fmt(pages)} sayfa. ${r && r.inserted && added ? `${newText(r)} tarih sırasındaki yerine eklendi. ` : ''}${tail}`, others.length ? 'error' : 'ok');
        els.startBtn.textContent = 'Yeniden oluştur';
        state.forceNext = false;
      }
      renderResult(r);
    } catch (err) {
      state.outcome = { ok: false, error: (err && err.message) || String(err) };
      line = { ...line, kod: String((err && (err.code || err.message)) || err) };
      setStatus(`Birleşik PDF oluşturulamadı: ${(err && err.message) || String(err)}`, 'error');
      els.progressBox.hidden = true;
    } finally {
      // Stopped or failed before the merge step settled them: every waiting original is written.
      if (settler) {
        await settler.finish().catch(() => {});
        state.heldCount = (await heldMetas()).length;
        renderHeld();
      }
      state.controller = null;
      tellLog(state.outcome.ok ? 'ok' : 'warn', els.statusText.textContent || (state.outcome.ok ? 'Dava dosyasının birleşik PDF’i oluşturuldu.' : state.outcome.error));
      tellActivity(line);
      // Written into the case folder as well when the download keeps the case's log there
      if (state.data && state.data.caseTitle) await chrome.runtime.sendMessage({ type: MSG.SAVE_CASE_LOG, file: { title: state.data.caseTitle } }).catch(() => null);
      setRunning(false);
      // Documents no longer listed can also be taken out afterwards (a queue closes the page itself).
      if (!state.queueCase || state.queueDone) checkExisting().catch(() => {});
    }
  }

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------

  async function jobFromTab(tabId) {
    let resp;
    try {
      resp = await chrome.tabs.sendMessage(tabId, { type: MSG.GET_MERGE_JOB });
    } catch {
      resp = null;
    }
    if (!resp) throw new Error('İndirme bilgisi UYAP sekmesinden alınamadı. Sekme kapanmış ya da yenilenmiş olabilir; birleşik PDF, klasör eşitleme sayfasından da oluşturulabilir.');
    if (!resp.ok) throw new Error(resp.error || 'İndirme bilgisi alınamadı.');
    // The tab answers { ok, state: <its answer> }.
    const job = resp.state;
    if (!job || !job.ok) throw new Error((job && job.error) || 'İndirme bilgisi alınamadı.');
    return job;
  }

  async function jobFromSync(token) {
    let resp;
    try {
      resp = await chrome.runtime.sendMessage({ type: MSG.GET_MERGE_JOB, token });
    } catch {
      resp = null;
    }
    if (!resp || !resp.ok) throw new Error('Dava bilgisi klasör eşitleme sayfasından alınamadı. Eşitleme sayfası kapanmış olabilir; birleşik PDF oradaki düğmeyle yeniden açılmalıdır.');
    return resp;
  }

  /** The queue goes on with its next case; the message holds neither the case's name nor its folder's. */
  async function tellQueue(ok, error) {
    if (!state.queueCase) return;
    const names = [state.caseFolderName, (state.data && state.data.caseTitle) || ''];
    await chrome.runtime.sendMessage({
      type: MSG.QUEUE_ACTION,
      action: { type: 'mergeEnded', h: state.queueCase, ok, error: ok ? '' : ns.caseQueue.withoutCaseName(error, names) }
    }).catch(() => null);
  }

  async function runForQueue() {
    let outcome;
    try {
      await init();
      if (!state.folderHandle) {
        outcome = { ok: false, error: els.errorBox.textContent || els.sourceText.textContent || 'Dava klasörü açılamadı.' };
      } else {
        await startMerge(false);
        outcome = state.outcome || { ok: false, error: els.errorBox.textContent || 'Birleşik PDF oluşturulamadı.' };
      }
    } catch (err) {
      showError(`Sayfa hazırlanamadı: ${(err && err.message) || err}`);
      outcome = { ok: false, error: (err && err.message) || String(err) };
    }
    await tellQueue(outcome.ok, outcome.error);
    // Left open when there is something to read or to decide (an error, archives to approve,
    // documents that have just gone from UYAP's list).
    if (outcome.ok && !state.pendingApprovals.length && !state.goneNew && !state.heldCount && els.errorBox.hidden) {
      const tab = await chrome.tabs.getCurrent().catch(() => null);
      if (tab) chrome.tabs.remove(tab.id).catch(() => {});
      return;
    }
    state.queueDone = true;
    checkExisting().catch(() => {});
    els.queueNote.textContent = 'Dava kuyruğu sıradaki davayla sürüyor; bu sayfa, görülmesi ya da karar verilmesi gereken bir durum olduğu için açık bırakıldı.';
  }

  async function init() {
    if (!isAgreementAccepted(await readAgreementRecord())) {
      showError(AGREEMENT_REQUIRED_MESSAGE);
      els.sourceText.textContent = '';
      return;
    }
    await loadDefaults();
    const params = new URLSearchParams(window.location.search);
    try {
      if (params.get('kaynak') === 'esitleme') {
        const rec = await loadFolderRecord(FOLDER_KEYS.MERGE).catch(() => null);
        if (!rec || !rec.handle) throw new Error('Klasör bilgisi bulunamadı. Birleşik PDF, klasör eşitleme sayfasındaki düğmeyle yeniden açılmalıdır.');
        await clearFolderRecord(FOLDER_KEYS.MERGE).catch(() => {});
        const job = await jobFromSync(params.get('is') || '');
        state.caseFolderName = job.caseFolderName || rec.caseFolderName || rec.handle.name;
        state.rootFolderName = job.rootFolderName || '';
        state.data = job.data;
        state.source = 'folder';
        state.recordHandle = rec.handle;
        state.recordStrip = true;
      } else {
        const tabId = Number.parseInt(params.get('tabId') || '', 10);
        if (!Number.isFinite(tabId) || tabId <= 0) {
          throw new Error('UYAP sekmesi bilgisi bulunamadı. Bu sayfa eklenti penceresindeki düğmeyle açılmalıdır.');
        }
        const job = await jobFromTab(tabId);
        state.caseFolderName = job.caseFolderName;
        state.rootFolderName = job.rootFolderName || '';
        state.data = job.data;
        if (job.folderKey) {
          const rec = await loadFolderRecord(job.folderKey).catch(() => null);
          if (!rec || !rec.handle) throw new Error('İndirme yapılan klasörün bilgisi bulunamadı.');
          state.source = 'folder';
          state.recordHandle = rec.handle;
          state.recordStrip = Boolean(rec.stripCaseFolder);
          state.heldKey = job.folderKey;
        } else {
          state.source = 'pick';
        }
      }
    } catch (err) {
      els.sourceText.textContent = '';
      els.caseName.textContent = 'Algılanamadı';
      showError(err.message);
      return;
    }

    els.caseName.textContent = state.caseFolderName;
    if (state.source === 'pick') {
      els.sourceText.textContent = 'Evraklar Chrome indirme klasörüne kaydedildi. Chrome, eklentilerin bu klasördeki dosyaları okumasına izin vermediği için dava klasörünün seçilmesi gerekir (seçici indirme klasöründe açılır).';
      els.pickBtn.hidden = false;
      return;
    }
    await takeOverHeld().catch(() => {});
    try {
      await openStoredFolder(false);
    } catch (err) {
      showError(`Klasör okunamadı: ${err.message}`);
    }
  }

  els.pickBtn.addEventListener('click', pickCaseFolder);
  els.grantBtn.addEventListener('click', async () => {
    showError('');
    try {
      await openStoredFolder(true);
    } catch (err) {
      showError(`Klasör okunamadı: ${err.message}`);
    }
  });
  els.startBtn.addEventListener('click', () => requestMerge(Boolean(state.forceNext)));
  els.stopBtn.addEventListener('click', () => {
    if (state.controller) state.controller.abort();
    els.stopBtn.disabled = true;
  });
  // "Yine de işle": the archives past the automatic limits go in with the user's approval.
  els.approveBtn.addEventListener('click', () => {
    const paths = state.pendingApprovals.map((a) => a.path).filter(Boolean);
    if (!paths.length) return;
    state.approved = [...new Set([...state.approved, ...paths])];
    requestMerge(true);
  });
  els.insertNewCheckbox.addEventListener('change', renderCheck);
  for (const input of settingInputs()) {
    input.addEventListener('change', () => {
      state.forceNext = false;
      if (els.startBtn.textContent !== 'Birleşik PDF oluştur') els.startBtn.textContent = 'Yeniden oluştur';
    });
  }
  // Closing the page: the background writes the waiting originals into the folder (it was told so).
  window.addEventListener('beforeunload', (e) => {
    if (state.running || state.heldCount) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // The case is under a name of this session in the address (shell.caseRef)
  const queueRef = new URLSearchParams(window.location.search).get('kuyruk') || '';
  els.queueNote.hidden = !queueRef;
  if (queueRef) {
    state.queueCase = queueRef;
    ns.shell.caseOfAddress(`?dava=${queueRef}`).then((at) => {
      state.queueCase = at.h || queueRef;
      return runForQueue();
    });
  } else {
    init().catch((err) => {
      els.sourceText.textContent = '';
      showError(`Sayfa hazırlanamadı: ${(err && err.message) || err}`);
    });
  }
})();
