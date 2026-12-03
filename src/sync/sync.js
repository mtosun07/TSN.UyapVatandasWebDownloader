(function initUyapSyncPage() {
  'use strict';

  const {
    MSG,
    RUN_STATUS,
    AGREEMENT_REQUIRED_MESSAGE,
    isAgreementAccepted,
    readAgreementRecord,
    analyzeFolderAgainstManifest
  } = globalThis.UyapDownloader;

  const $ = (id) => document.getElementById(id);
  const els = {
    globalError: $('globalError'),
    caseTitle: $('caseTitle'),
    scanBtn: $('scanBtn'),
    cancelScanBtn: $('cancelScanBtn'),
    scanStatus: $('scanStatus'),
    step1: $('step1'),
    step2: $('step2'),
    expectedFolder: $('expectedFolder'),
    expectedFolderInline: $('expectedFolderInline'),
    pickBtn: $('pickBtn'),
    dirInput: $('dirInput'),
    pickStatus: $('pickStatus'),
    step3: $('step3'),
    step3Placeholder: $('step3Placeholder'),
    resultBlock: $('resultBlock'),
    brokenDetails: $('brokenDetails'),
    foreignDetails: $('foreignDetails'),
    duplicateDetails: $('duplicateDetails'),
    sameIdentityDetails: $('sameIdentityDetails'),
    sameIdentityCount: $('sameIdentityCount'),
    sameIdentityList: $('sameIdentityList'),
    missingDetails: $('missingDetails'),
    stExpected: $('stExpected'),
    stMatched: $('stMatched'),
    stMissing: $('stMissing'),
    stBroken: $('stBroken'),
    mismatchBox: $('mismatchBox'),
    mismatchReasons: $('mismatchReasons'),
    forceContinueCheckbox: $('forceContinueCheckbox'),
    matchBox: $('matchBox'),
    matchTitle: $('matchTitle'),
    matchText: $('matchText'),
    deleteBrokenRow: $('deleteBrokenRow'),
    deleteBrokenCheckbox: $('deleteBrokenCheckbox'),
    deleteBrokenText: $('deleteBrokenText'),
    deleteUnavailableNote: $('deleteUnavailableNote'),
    applyBtn: $('applyBtn'),
    applyStatus: $('applyStatus'),
    startRow: $('startRow'),
    startMissingBtn: $('startMissingBtn'),
    brokenCount: $('brokenCount'),
    brokenList: $('brokenList'),
    foreignCount: $('foreignCount'),
    foreignList: $('foreignList'),
    duplicateCount: $('duplicateCount'),
    duplicateList: $('duplicateList'),
    missingCount: $('missingCount'),
    missingList: $('missingList'),
    targetNote: $('targetNote'),
    rememberRootRow: $('rememberRootRow'),
    rememberRootCheckbox: $('rememberRootCheckbox'),
    rememberRootText: $('rememberRootText')
  };

  const { FOLDER_KEYS, saveFolderRecord, folderPermission } = globalThis.UyapDownloader.folderStore;

  const LIST_LIMIT = 300;
  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  function setStep(el, stateName) {
    el.dataset.state = stateName;
  }

  const state = {
    tabId: null,
    manifest: null,
    pickedName: '',
    dirHandle: null, // FileSystemDirectoryHandle when showDirectoryPicker is used
    fileHandles: new Map(), // relPath(from picked folder) -> { parent: FileSystemDirectoryHandle, name }
    files: [],
    analysis: null,
    applied: false
  };

  function showError(text) {
    els.globalError.textContent = text || '';
    els.globalError.hidden = !text;
  }

  function fillList(ul, rows) {
    ul.innerHTML = '';
    const shown = rows.slice(0, LIST_LIMIT);
    for (const row of shown) {
      const li = document.createElement('li');
      li.textContent = row;
      ul.appendChild(li);
    }
    if (rows.length > shown.length) {
      const li = document.createElement('li');
      li.className = 'muted-note';
      li.textContent = `ve ${fmt(rows.length - shown.length)} dosya daha`;
      ul.appendChild(li);
    }
  }

  function formatBytes(n) {
    if (typeof n !== 'number') return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  async function sendToTab(type, payload = {}) {
    const resp = await chrome.tabs.sendMessage(state.tabId, { type, ...payload });
    if (!resp) throw new Error('UYAP sekmesinden yanıt alınamadı. Sekme kapanmış veya yenilenmiş olabilir.');
    if (!resp.ok) throw new Error(resp.error || 'UYAP sekmesinde işlem başarısız oldu.');
    return resp.state;
  }

  async function init() {
    if (!isAgreementAccepted(await readAgreementRecord())) {
      showError(AGREEMENT_REQUIRED_MESSAGE);
      els.scanBtn.disabled = true;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const tabId = Number.parseInt(params.get('tabId') || '', 10);
    if (!Number.isFinite(tabId) || tabId <= 0) {
      showError('UYAP sekmesi bilgisi bulunamadı. Lütfen bu sayfayı eklenti penceresindeki düğmeyle açın.');
      els.scanBtn.disabled = true;
      return;
    }
    state.tabId = tabId;
    try {
      const st = await sendToTab(MSG.GET_STATE);
      els.caseTitle.textContent = (st && st.caseInfo && st.caseInfo.title) || 'Algılanamadı. UYAP sekmesinde dava dosyasını ve Evrak sekmesini açın.';
    } catch (err) {
      showError(err.message);
    }
  }

  // ---------- Step 1: build manifest ----------
  let scanPoll = null;

  async function runScan() {
    showError('');
    els.scanBtn.disabled = true;
    els.cancelScanBtn.hidden = false;
    els.scanStatus.textContent = 'UYAP sekmesindeki liste okunuyor…';
    scanPoll = setInterval(async () => {
      try {
        const resp = await chrome.tabs.sendMessage(state.tabId, { type: MSG.GET_STATE });
        if (resp && resp.ok && resp.state && resp.state.runStatus === RUN_STATUS.SCANNING && resp.state.currentActionText) {
          els.scanStatus.textContent = resp.state.currentActionText;
        }
      } catch {
        // ignore
      }
    }, 1500);

    try {
      const manifest = await sendToTab(MSG.BUILD_SYNC_MANIFEST);
      if (!manifest || !Array.isArray(manifest.entries)) {
        throw new Error('Evrak listesi alınamadı.');
      }
      state.manifest = manifest;
      els.caseTitle.textContent = manifest.caseTitle;
      els.scanStatus.textContent = `${fmt(manifest.entries.length)} evrak ve ek bulundu (${fmt(manifest.totalPages)} sayfa).`;
      els.expectedFolder.textContent = manifest.caseFolderName;
      els.expectedFolderInline.textContent = manifest.caseFolderName;
      setStep(els.step1, 'done');
      if (els.step2.dataset.state === 'locked') setStep(els.step2, 'active');
      els.pickBtn.disabled = false;
      els.scanBtn.textContent = 'Listeyi yeniden oku';
      els.scanBtn.className = 'btn btn-secondary';
      if (state.files.length > 0) analyzeAndRender();
    } catch (err) {
      els.scanStatus.textContent = '';
      showError(`Tarama başarısız: ${err.message}`);
    } finally {
      clearInterval(scanPoll);
      els.scanBtn.disabled = false;
      els.cancelScanBtn.hidden = true;
    }
  }

  // ---------- Step 2: read folder ----------
  async function walkDirectory(dirHandle, prefix, out) {
    for await (const [name, handle] of dirHandle.entries()) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (handle.kind === 'directory') {
        await walkDirectory(handle, rel, out);
      } else {
        let size = -1;
        try {
          size = (await handle.getFile()).size;
        } catch {
          // unreadable file: keep size unknown
        }
        out.push({ path: rel, size });
        state.fileHandles.set(rel, { parent: dirHandle, name });
        if (out.length % 250 === 0) {
          els.pickStatus.textContent = `Klasör okunuyor: ${fmt(out.length)} dosya`;
        }
      }
    }
  }

  async function pickFolder() {
    showError('');
    state.applied = false;
    els.startRow.hidden = true;
    els.applyStatus.textContent = '';

    if (typeof window.showDirectoryPicker === 'function') {
      let dirHandle;
      try {
        dirHandle = await window.showDirectoryPicker({ id: 'uyap-sync-folder', mode: 'readwrite' });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        showError(`Klasör açılamadı: ${err.message}`);
        return;
      }
      state.dirHandle = dirHandle;
      state.pickedName = dirHandle.name;
      state.fileHandles = new Map();
      const out = [];
      els.pickStatus.textContent = 'Klasör okunuyor…';
      try {
        await walkDirectory(dirHandle, '', out);
      } catch (err) {
        showError(`Klasör okunamadı: ${err.message}`);
        return;
      }
      state.files = out;
      els.pickStatus.textContent = `“${state.pickedName}” klasöründe ${fmt(out.length)} dosya okundu.`;
      analyzeAndRender();
      return;
    }

    // Fallback: classic folder input (read-only; cannot delete broken files)
    els.dirInput.value = '';
    els.dirInput.click();
  }

  els.dirInput.addEventListener('change', () => {
    const list = Array.from(els.dirInput.files || []);
    if (list.length === 0) return;
    state.dirHandle = null;
    state.fileHandles = new Map();
    const firstRel = list[0].webkitRelativePath || list[0].name;
    state.pickedName = firstRel.split('/')[0];
    state.files = list.map((f) => ({
      path: (f.webkitRelativePath || f.name).split('/').slice(1).join('/'),
      size: f.size
    }));
    els.pickStatus.textContent = `“${state.pickedName}” klasöründe ${fmt(state.files.length)} dosya okundu.`;
    analyzeAndRender();
  });

  // ---------- Step 3: analyse ----------
  function analyzeAndRender() {
    if (!state.manifest || state.files.length === 0 && !state.pickedName) return;
    const a = analyzeFolderAgainstManifest(state.manifest, state.files, state.pickedName);
    state.analysis = a;

    setStep(els.step2, 'done');
    setStep(els.step3, 'active');
    els.step3Placeholder.hidden = true;
    els.resultBlock.hidden = false;
    els.stExpected.textContent = fmt(a.expectedCount);
    els.stMatched.textContent = fmt(a.matchedFileCount);
    els.stMissing.textContent = fmt(a.missingEntries.length);
    els.stBroken.textContent = fmt(a.brokenFiles.length);

    els.mismatchReasons.innerHTML = '';
    for (const r of a.reasons) {
      const li = document.createElement('li');
      li.textContent = r;
      els.mismatchReasons.appendChild(li);
    }
    els.mismatchBox.hidden = Boolean(a.verdict !== 'mismatch');
    els.matchBox.hidden = Boolean(a.verdict !== 'match');
    if (a.verdict === 'match') {
      const missing = a.missingEntries.length;
      const broken = a.brokenFiles.length;
      if (missing === 0 && broken === 0) {
        els.matchTitle.textContent = 'Klasör bu dava dosyasıyla birebir uyumlu.';
        els.matchText.textContent = 'Dava dosyasındaki bütün evraklar klasörde doğrulandı; indirilecek evrak yok.';
      } else if (missing === 0) {
        els.matchTitle.textContent = 'Klasör bu dava dosyasına ait; bütün evraklar doğrulandı.';
        els.matchText.textContent = `Klasörde ayrıca ${fmt(broken)} hatalı dosya var; aşağıdaki listeden incelenebilir.`;
      } else {
        els.matchTitle.textContent = 'Klasör bu dava dosyasına ait; eksikler tamamlanabilir.';
        els.matchText.textContent = `${fmt(missing)} evrak klasörde yok ya da hatalı inmiş. Bunlar “Eksik evrakları indir” düğmesiyle indirilir.`;
      }
    }
    els.forceContinueCheckbox.checked = false;

    const prefix = a.layout === 'parent_folder' ? `${state.manifest.caseFolderName}/` : '';
    const kindText = { error_page: 'hata sayfası', empty: 'boş dosya', partial: 'yarım kalmış indirme' };

    const markEmpty = (det, n) => {
      det.dataset.empty = n === 0 ? 'true' : 'false';
      if (n === 0) det.open = false;
    };
    markEmpty(els.brokenDetails, a.brokenFiles.length);
    markEmpty(els.missingDetails, a.missingEntries.length);
    markEmpty(els.foreignDetails, a.foreignFiles.length);
    markEmpty(els.duplicateDetails, a.duplicateFiles.length);
    markEmpty(els.sameIdentityDetails, a.sameIdentityEntries.length);
    els.sameIdentityCount.textContent = fmt(a.sameIdentityEntries.length);
    fillList(
      els.sameIdentityList,
      a.sameIdentityEntries.map((x) => `${x.rel || x.label} (${x.onDisk ? 'klasörde var' : 'klasörde yok, indirilecek'})`)
    );
    els.brokenCount.textContent = fmt(a.brokenFiles.length);
    fillList(els.brokenList, a.brokenFiles.map((f) => `${prefix}${f.path} (${kindText[f.kind] || f.kind}, ${formatBytes(f.size)})`));
    els.foreignCount.textContent = fmt(a.foreignFiles.length);
    fillList(els.foreignList, a.foreignFiles.map((f) => `${prefix}${f.path} (${formatBytes(f.size)})`));
    els.duplicateCount.textContent = fmt(a.duplicateFiles.length);
    fillList(els.duplicateList, a.duplicateFiles.map((f) => `${prefix}${f.path} (ilk kopya: ${f.original})`));
    els.missingCount.textContent = fmt(a.missingEntries.length);
    fillList(els.missingList, a.missingEntries.map((m) => m.rel || m.label));

    const canDelete = Boolean(state.dirHandle) && a.brokenFiles.length > 0;
    els.deleteBrokenRow.hidden = Boolean(!canDelete);
    els.deleteBrokenCheckbox.checked = canDelete;
    els.deleteBrokenText.textContent = `${fmt(a.brokenFiles.length)} hatalı dosyayı klasörden sil. Gerçek evraklara dokunulmaz.`;
    if (!state.dirHandle && a.brokenFiles.length > 0) {
      els.deleteUnavailableNote.hidden = false;
      els.deleteUnavailableNote.textContent =
        'Bu tarayıcıda klasöre yazma izni alınamadığı için hatalı dosyalar otomatik silinemiyor. Listedeki dosyaları elle silebilirsiniz; eksik evraklar yine de doğru adlarla yeniden indirilir.';
    } else {
      els.deleteUnavailableNote.hidden = true;
    }

    els.applyBtn.disabled = false;
    els.applyBtn.textContent = 'Eşitle';
    els.applyBtn.className = 'btn btn-primary';
    els.startRow.hidden = true;
    els.applyStatus.textContent = '';
  }

  // ---------- Apply ----------
  async function deleteBrokenFiles(a) {
    const prefix = a.layout === 'parent_folder' ? `${state.manifest.caseFolderName}/` : '';
    let perm = await state.dirHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      perm = await state.dirHandle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') {
      throw new Error('Klasöre yazma izni verilmediği için hatalı dosyalar silinemedi.');
    }
    let removed = 0;
    const failed = [];
    for (const f of a.brokenFiles) {
      const ref = state.fileHandles.get(`${prefix}${f.path}`);
      if (!ref) {
        failed.push(f.path);
        continue;
      }
      try {
        await ref.parent.removeEntry(ref.name);
        removed += 1;
      } catch {
        failed.push(f.path);
      }
      if (removed % 100 === 0) {
        els.applyStatus.textContent = `Hatalı dosyalar siliniyor: ${fmt(removed)} / ${fmt(a.brokenFiles.length)}`;
      }
    }
    return { removed, failed };
  }

  async function applySync() {
    const a = state.analysis;
    if (!a || !state.manifest) return;
    showError('');

    if (a.verdict === 'mismatch' && !els.forceContinueCheckbox.checked) {
      showError('Klasör bu dava dosyasıyla birebir uyumlu görünmüyor. Doğru klasörü seçin ya da uyarıdaki “yine de devam edilsin” kutusunu işaretleyin.');
      els.mismatchBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    els.applyBtn.disabled = true;
    try {
      let deleteNote = '';
      if (state.dirHandle && els.deleteBrokenCheckbox.checked && a.brokenFiles.length > 0) {
        els.applyStatus.textContent = 'Hatalı dosyalar siliniyor…';
        const res = await deleteBrokenFiles(a);
        deleteNote = ` ${fmt(res.removed)} hatalı dosya silindi.`;
        if (res.failed.length > 0) {
          deleteNote += ` ${fmt(res.failed.length)} dosya silinemedi; listedeki dosyalar elle silinebilir.`;
        }
      }

      els.applyStatus.textContent = 'Tamamlanan evraklar işaretleniyor…';
      const resp = await chrome.runtime.sendMessage({
        type: MSG.MARK_HASHES_BULK_COMPLETED,
        caseHash: state.manifest.caseHash,
        docHashes: a.matchedHashes,
        replaceExisting: true
      });
      if (!resp || !resp.ok) {
        throw new Error((resp && resp.error) || 'İndirme geçmişi güncellenemedi.');
      }

      await sendToTab(MSG.FOLDER_SYNC_APPLIED).catch(() => null);
      state.applied = true;

      els.applyStatus.textContent =
        `Eşitlendi. ${fmt(a.matchedHashes.length)} evrak atlanacak, ${fmt(a.missingEntries.length)} evrak indirilecek.${deleteNote}`;
      setStep(els.step3, 'done');
      els.applyBtn.className = 'btn btn-secondary';
      els.applyBtn.textContent = 'Yeniden eşitle';
      if (a.missingEntries.length > 0) {
        els.startRow.hidden = false;
        els.startMissingBtn.textContent = `Eksik ${fmt(a.missingEntries.length)} evrakı indir`;
        if (state.dirHandle) {
          els.targetNote.textContent = a.layout === 'parent_folder'
            ? `Eksik evraklar “${state.pickedName}” klasöründeki “${state.manifest.caseFolderName}” klasörüne yazılacak.`
            : `Eksik evraklar seçilen “${state.pickedName}” klasörüne yazılacak.`;
          // A folder that contains the case folder can serve as the download location from now on.
          els.rememberRootRow.hidden = a.layout !== 'parent_folder';
          els.rememberRootText.textContent = `“${state.pickedName}” klasörünü bundan sonraki indirmeler için de kullan`;
        } else {
          els.targetNote.textContent =
            'Bu tarayıcıda klasöre doğrudan yazılamadığından eksik evraklar Chrome indirme klasörüne kaydedilecek.';
          els.rememberRootRow.hidden = true;
        }
      }
    } catch (err) {
      showError(`Eşitleme başarısız: ${err.message}`);
    } finally {
      els.applyBtn.disabled = false;
    }
  }

  async function startMissing() {
    if (!state.applied) return;
    els.startMissingBtn.disabled = true;
    try {
      let writeTarget = '';
      if (state.dirHandle) {
        const permission = await folderPermission(state.dirHandle, true).catch(() => 'denied');
        if (permission !== 'granted') {
          throw new Error(`“${state.pickedName}” klasörüne yazma izni verilmedi; eksik evraklar bu klasöre yazılamaz.`);
        }
        await saveFolderRecord(FOLDER_KEYS.SYNC, {
          handle: state.dirHandle,
          // When the case folder itself was picked, the case folder name is not created again inside it.
          stripCaseFolder: !state.analysis || state.analysis.layout !== 'parent_folder'
        });
        if (!els.rememberRootRow.hidden && els.rememberRootCheckbox.checked) {
          await saveFolderRecord(FOLDER_KEYS.ROOT, { handle: state.dirHandle });
        }
        await chrome.runtime.sendMessage({ type: MSG.ENSURE_WRITER }).catch(() => null);
        writeTarget = 'sync';
      }
      await chrome.tabs.update(state.tabId, { active: true });
      const tab = await chrome.tabs.get(state.tabId);
      if (tab && typeof tab.windowId === 'number') {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      await sendToTab(MSG.START_BATCH, { settings: { skipCompleted: true }, writeTarget });
      els.applyStatus.textContent = 'İndirme UYAP sekmesinde başladı. İlerleme, eklenti penceresinde ve UYAP sayfasının sağ altında görünür.';
      els.startRow.hidden = true;
    } catch (err) {
      showError(`İndirme başlatılamadı: ${err.message}`);
    } finally {
      els.startMissingBtn.disabled = false;
    }
  }

  for (const det of [els.brokenDetails, els.missingDetails, els.foreignDetails, els.duplicateDetails, els.sameIdentityDetails]) {
    det.querySelector('summary').addEventListener('click', (e) => {
      if (det.dataset.empty === 'true') e.preventDefault();
    });
  }

  els.scanBtn.addEventListener('click', runScan);
  els.cancelScanBtn.addEventListener('click', () => {
    chrome.tabs.sendMessage(state.tabId, { type: MSG.CANCEL_SCAN }).catch(() => {});
  });
  els.pickBtn.addEventListener('click', pickFolder);
  els.applyBtn.addEventListener('click', applySync);
  els.startMissingBtn.addEventListener('click', startMissing);
  els.forceContinueCheckbox.addEventListener('change', () => showError(''));

  init();
})();
