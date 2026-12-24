(function initUyapSyncPage() {
  'use strict';

  const {
    MSG,
    RUN_STATUS,
    CASE_OUTPUT_STEPS,
    AGREEMENT_REQUIRED_MESSAGE,
    isAgreementAccepted,
    readAgreementRecord,
    analyzeFolderAgainstManifest,
    inKatipFolder,
    GENERATED_KIND_LABELS,
    typedCopyName,
    isAllowedGeneratedTarget
  } = globalThis.UyapDownloader;
  const { resolveContentExtension, mimeForExtension } = globalThis.UyapDownloader.fileType;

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
    generatedDetails: $('generatedDetails'),
    generatedCount: $('generatedCount'),
    generatedList: $('generatedList'),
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
    zipBtn: $('zipBtn'),
    mergeBtn: $('mergeBtn'),
    approvalsRow: $('approvalsRow'),
    approvalsList: $('approvalsList'),
    approveBtn: $('approveBtn'),
    zipNote: $('zipNote'),
    applyStatus: $('applyStatus'),
    startRow: $('startRow'),
    startMissingBtn: $('startMissingBtn'),
    brokenCount: $('brokenCount'),
    brokenList: $('brokenList'),
    foreignCount: $('foreignCount'),
    foreignList: $('foreignList'),
    duplicateCount: $('duplicateCount'),
    duplicateList: $('duplicateList'),
    duplicateActions: $('duplicateActions'),
    deleteDuplicatesBtn: $('deleteDuplicatesBtn'),
    duplicateConfirm: $('duplicateConfirm'),
    duplicateConfirmText: $('duplicateConfirmText'),
    confirmDeleteDuplicatesBtn: $('confirmDeleteDuplicatesBtn'),
    cancelDeleteDuplicatesBtn: $('cancelDeleteDuplicatesBtn'),
    duplicateStatus: $('duplicateStatus'),
    missingCount: $('missingCount'),
    missingList: $('missingList'),
    targetNote: $('targetNote'),
    rememberRootRow: $('rememberRootRow'),
    rememberRootCheckbox: $('rememberRootCheckbox'),
    rememberRootText: $('rememberRootText'),
    extensionlessBox: $('extensionlessBox'),
    extensionlessTitle: $('extensionlessTitle'),
    extensionlessText: $('extensionlessText'),
    extensionlessList: $('extensionlessList'),
    extensionlessActions: $('extensionlessActions'),
    extensionlessStatus: $('extensionlessStatus'),
    typedCopyBtn: $('typedCopyBtn'),
    leaveExtensionlessBtn: $('leaveExtensionlessBtn')
  };

  const ns = globalThis.UyapDownloader;
  const { FOLDER_KEYS, saveFolderRecord, saveSyncFolder, folderPermission } = globalThis.UyapDownloader.folderStore;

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
    fileObjects: new Map(), // relPath(from picked folder) -> File (classic folder input; read only)
    files: [],
    // Documents saved without an extension: [{ path, label, hasTypedCopy, result }] (see inspectExtensionless)
    extensionless: [],
    extensionlessAnswered: false,
    analysis: null,
    applied: false,
    // Archives past the automatic limits: waiting for, and given, the user's approval
    pendingApprovals: [],
    approvedArchives: [],
    // Merge page opened from here: it asks for the documents once with this token
    mergeToken: ''
  };

  function showError(text) {
    globalThis.UyapDownloader.notify.result(els.globalError, text, 'error', { away: true, kept: false });
  }

  /** What the sync did, in the activity log: the case by its full title, counts only. */
  function tellActivity(line) {
    const ns = globalThis.UyapDownloader;
    if (!ns.shell || !ns.shell.activityLine) return;
    ns.shell.activityLine({ k: 'uretim', dava: (state.manifest && state.manifest.caseTitle) || '', ...line });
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

  /* The case this page is for, when it was opened for one (“Eşitle” of the downloaded cases): { h, query }. */
  let asked = null;
  /* A reading waiting in the line was given up here (“İptal”). */
  let givenUp = false;

  async function sendToTab(type, payload = {}) {
    const ask = (ticket) => chrome.tabs.sendMessage(state.tabId, { type, ...payload, ...(ticket ? { ticket } : {}) });
    // The list is read when its turn comes; meanwhile it is told what it waits for
    const resp = type === MSG.BUILD_SYNC_MANIFEST
      ? await globalThis.UyapDownloader.workTurn.run(ask, { onWait: (text) => { els.scanStatus.textContent = text; }, stopped: () => givenUp, onTurn: () => { els.scanStatus.textContent = 'UYAP sekmesindeki liste okunuyor…'; } })
      : await ask();
    if (!resp) throw new Error('UYAP sekmesinden yanıt alınamadı. Sekme kapanmış veya yenilenmiş olabilir.');
    if (!resp.ok) throw new Error(resp.error || 'UYAP sekmesinde işlem başarısız oldu.');
    return resp.queued ? { ...resp.state, queuedText: resp.queued.text } : resp.state;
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
    const named = await globalThis.UyapDownloader.shell.caseOfAddress().catch(() => ({ h: '' }));
    if (named.h) {
      const got = await chrome.runtime.sendMessage({ type: MSG.CASE_RECORD_GET, caseHash: named.h }).catch(() => null);
      const rec = got && got.ok ? got.record : null;
      if (rec && rec.query) asked = { h: named.h, query: rec.query, title: rec.title || '' };
    }
    try {
      const st = await sendToTab(MSG.GET_STATE);
      els.caseTitle.textContent = (asked && asked.title) || (st && st.caseInfo && st.caseInfo.title) || 'Algılanamadı. UYAP sekmesinde dava dosyasını ve Evrak sekmesini açın.';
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
    givenUp = false;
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
      const manifest = await sendToTab(MSG.BUILD_SYNC_MANIFEST, asked ? { caseHash: asked.h, query: asked.query } : {});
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
      if (inKatipFolder(rel)) continue;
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
      state.fileObjects = new Map();
      state.extensionlessAnswered = false;
      const out = [];
      els.pickStatus.textContent = 'Klasör okunuyor…';
      try {
        await walkDirectory(dirHandle, '', out);
      } catch (err) {
        showError(`Klasör okunamadı: ${err.message}`);
        return;
      }
      state.files = await withMergedListings(out);
      els.pickStatus.textContent = pickedText(out.length);
      analyzeAndRender();
      return;
    }

    // Fallback: classic folder input (read-only; cannot delete broken files)
    els.dirInput.value = '';
    els.dirInput.click();
  }

  /**
   * Files whose originals were not kept count through the merged PDFs that list them (their path,
   * size and SHA-256 are written into the PDF): they are neither downloaded again nor missing.
   */
  async function withMergedListings(files) {
    const mp = globalThis.UyapDownloader.mergedPdf;
    if (!mp) return files;
    return mp.addMergedListings(files, (p) => readPickedFile(p)).catch(() => files);
  }

  function pickedText(count) {
    const inMerged = state.files.filter((f) => f.inMerged).length;
    return `“${state.pickedName}” klasöründe ${fmt(count)} dosya okundu.${inMerged ? ` Birleşik PDF’lerin dosya listelerinde ayrıca ${fmt(inMerged)} dosya kayıtlı (özgünleri klasörde tutulmamış).` : ''}`;
  }

  els.dirInput.addEventListener('change', async () => {
    const picked = Array.from(els.dirInput.files || []);
    if (picked.length === 0) return;
    const list = picked.filter((f) => !inKatipFolder(String(f.webkitRelativePath || '').split('/').slice(1).join('/')));
    state.dirHandle = null;
    state.fileHandles = new Map();
    state.fileObjects = new Map();
    const firstRel = picked[0].webkitRelativePath || picked[0].name;
    state.pickedName = firstRel.split('/')[0];
    state.files = list.map((f) => {
      const path = (f.webkitRelativePath || f.name).split('/').slice(1).join('/');
      state.fileObjects.set(path, f);
      return { path, size: f.size };
    });
    const count = state.files.length;
    state.files = await withMergedListings(state.files);
    els.pickStatus.textContent = pickedText(count);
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
    // Single ZIP of the picked case folder (needs a folder handle: not with the classic folder input).
    els.zipBtn.hidden = !state.dirHandle;
    els.mergeBtn.hidden = !state.dirHandle;
    els.zipNote.hidden = !state.dirHandle;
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
    // Shown only when the folder holds files produced by the extension (copies, index, report).
    els.generatedDetails.hidden = a.generatedFiles.length === 0;
    if (a.generatedFiles.length === 0) els.generatedDetails.open = false;
    els.generatedCount.textContent = fmt(a.generatedFiles.length);
    fillList(
      els.generatedList,
      a.generatedFiles.map((g) => `${prefix}${g.path} (${(GENERATED_KIND_LABELS && GENERATED_KIND_LABELS[g.kind]) || 'üretilen dosya'})`)
    );
    els.duplicateCount.textContent = fmt(a.duplicateFiles.length);
    fillList(els.duplicateList, a.duplicateFiles.map((f) => `${prefix}${f.path} (ilk kopya: ${f.original})`));
    els.duplicateActions.hidden = !(state.dirHandle && a.duplicateFiles.length > 0);
    els.duplicateConfirm.hidden = true;
    els.missingCount.textContent = fmt(a.missingEntries.length);
    fillList(els.missingList, a.missingEntries.map((m) => m.rel || m.label));

    // Nothing is deleted from a folder that does not look like this case's
    const canDelete = Boolean(state.dirHandle) && a.brokenFiles.length > 0 && a.verdict !== 'mismatch';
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

    inspectExtensionless(a, prefix).catch((err) => {
      els.extensionlessStatus.textContent = `Uzantısız dosyalar incelenemedi: ${err.message}`;
    });
  }

  // ---------- Documents saved without an extension ----------
  async function readPickedFile(fullRel) {
    const ref = state.fileHandles.get(fullRel);
    if (ref) return (await ref.parent.getFileHandle(ref.name)).getFile();
    return state.fileObjects.get(fullRel) || null;
  }

  /**
   * Examines the documents saved earlier without an extension: the type their content states, or
   * that it cannot be told. The originals are only read. The user then decides whether a copy with
   * the extension is made next to each of them or nothing is done.
   */
  async function inspectExtensionless(a, prefix) {
    const list = a.extensionlessFiles || [];
    els.extensionlessBox.hidden = list.length === 0;
    els.extensionlessStatus.textContent = '';
    state.extensionless = [];
    if (list.length === 0) return;
    els.extensionlessText.textContent = 'Dosyaların içeriği okunuyor…';
    els.extensionlessList.innerHTML = '';
    els.extensionlessActions.hidden = true;

    const rows = [];
    for (const f of list) {
      let result = { found: false, ext: '', label: '' };
      try {
        const file = await readPickedFile(`${prefix}${f.path}`);
        if (file) result = resolveContentExtension(new Uint8Array(await file.arrayBuffer()));
      } catch {
        // unreadable: reported as "type cannot be told"
      }
      rows.push({ ...f, result });
    }
    if (state.analysis !== a) return; // another folder was picked meanwhile
    state.extensionless = rows;
    renderExtensionless(prefix);
  }

  function renderExtensionless(prefix) {
    const rows = state.extensionless;
    const canCopy = rows.filter((r) => r.result.found && !r.hasTypedCopy);
    const unknown = rows.filter((r) => !r.result.found);
    els.extensionlessTitle.textContent = `Klasörde uzantısız kaydedilmiş ${fmt(rows.length)} evrak var.`;
    const parts = [];
    const found = rows.length - unknown.length;
    if (found > 0) parts.push(`${fmt(found)} evrakın türü içeriğinden anlaşıldı`);
    if (unknown.length > 0) parts.push(`${fmt(unknown.length)} evrakın türü anlaşılamadı`);
    let text = `${parts.join(', ')}. Özgün dosyalar olduğu gibi kalır.`;
    if (canCopy.length > 0 && !state.extensionlessAnswered) {
      text += state.dirHandle
        ? ' Türü anlaşılan evrakların yanına, aynı içerikle ve doğru uzantıyla birer kopya oluşturulabilir. Ne yapılsın?'
        : ' Bu tarayıcıda klasöre yazılamadığı için kopya oluşturulamıyor; dosyalar elle yeniden adlandırılabilir.';
    }
    els.extensionlessText.textContent = text;
    fillList(
      els.extensionlessList,
      rows.map((r) => {
        if (!r.result.found) return `${prefix}${r.path}: tür anlaşılamadı; dosyaya dokunulmaz`;
        const copy = typedCopyName(r.path.split('/').pop(), r.result.ext);
        return r.hasTypedCopy
          ? `${prefix}${r.path}: ${r.result.label}; uzantılı kopyası (“${copy}”) klasörde var`
          : `${prefix}${r.path}: ${r.result.label}; kopyanın adı “${copy}” olur`;
      })
    );
    els.extensionlessActions.hidden = !(state.dirHandle && canCopy.length > 0 && !state.extensionlessAnswered);
  }

  async function createTypedCopies() {
    const a = state.analysis;
    if (!a || !state.dirHandle) return;
    const prefix = a.layout === 'parent_folder' ? `${state.manifest.caseFolderName}/` : '';
    els.typedCopyBtn.disabled = true;
    els.leaveExtensionlessBtn.disabled = true;
    showError('');
    try {
      let perm = await state.dirHandle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') perm = await state.dirHandle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') throw new Error('Klasöre yazma izni verilmediği için kopyalar oluşturulamadı.');

      let made = 0;
      const failed = [];
      for (const r of state.extensionless.filter((x) => x.result.found && !x.hasTypedCopy)) {
        const ref = state.fileHandles.get(`${prefix}${r.path}`);
        const copyName = ref ? typedCopyName(ref.name, r.result.ext) : '';
        const dir = r.path.split('/').slice(0, -1).join('/');
        const copyRel = dir ? `${dir}/${copyName}` : copyName;
        // Only a generated name next to its original is written; an existing file is never replaced.
        if (!ref || !copyName || !isAllowedGeneratedTarget(copyRel, r.path)) {
          failed.push(r.path);
          continue;
        }
        try {
          let exists = true;
          await ref.parent.getFileHandle(copyName).catch(() => {
            exists = false;
          });
          if (exists) continue;
          const original = await (await ref.parent.getFileHandle(ref.name)).getFile();
          await ns.safeWrite.replaceFile(ref.parent, copyName, new Blob([original], { type: mimeForExtension(r.result.ext) }));
          const fullRel = `${prefix}${copyRel}`;
          state.files.push({ path: fullRel, size: original.size });
          state.fileHandles.set(fullRel, { parent: ref.parent, name: copyName });
          made += 1;
        } catch {
          failed.push(r.path);
        }
      }
      state.extensionlessAnswered = true;
      analyzeAndRender();
      tellActivity({ o: 'uzantili-kopyalar', m: 'Uzantısız dosyaların uzantılı kopyaları oluşturuldu', s: failed.length ? 'hata' : 'tamam', a: { olusturulan: made, olusturulamayan: failed.length || undefined } });
      els.extensionlessStatus.textContent =
        `${fmt(made)} uzantılı kopya oluşturuldu; özgün dosyalara dokunulmadı.` +
        (failed.length > 0 ? ` ${fmt(failed.length)} kopya oluşturulamadı: ${failed.join(', ')}` : '');
    } catch (err) {
      showError(err.message);
    } finally {
      els.typedCopyBtn.disabled = false;
      els.leaveExtensionlessBtn.disabled = false;
    }
  }

  function leaveExtensionless() {
    state.extensionlessAnswered = true;
    renderExtensionless(state.analysis && state.analysis.layout === 'parent_folder' ? `${state.manifest.caseFolderName}/` : '');
    els.extensionlessStatus.textContent = 'Uzantısız dosyalara dokunulmadı.';
  }

  // ---------- Case index and integrity report ----------
  /**
   * Writes dizin.html, dizin.csv and butunluk-raporu.txt into the picked case folder (replacing
   * earlier ones). The documents are read only, to compute their SHA-256.
   * @returns {Promise<string>} one sentence for the status line
   */
  async function writeCaseOutputs(a) {
    if (!state.dirHandle) {
      return ' Bu tarayıcıda klasöre yazılamadığı için dizin ve bütünlük raporu üretilmedi.';
    }
    const pp = globalThis.UyapDownloader.postprocess;
    let perm = await state.dirHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await state.dirHandle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') return ' Klasöre yazma izni verilmediği için dizin ve bütünlük raporu yazılamadı.';
    let version = '';
    try {
      version = chrome.runtime.getManifest().version || '';
    } catch {
      version = '';
    }
    const m = state.manifest;
    const target = pp.createFolderTarget(state.dirHandle, {
      stripCaseFolder: a.layout !== 'parent_folder',
      caseFolderName: m.caseFolderName
    });
    // PDF copies or the documents' merged PDFs (by the setting): made before the index, so it
    // links them. The case merged PDF is made on its own page ("Birleşik PDF oluştur…").
    let settings;
    try {
      const stored = await chrome.storage.local.get(ns.STORAGE_KEYS.SETTINGS);
      settings = ns.sanitizeSettings(stored[ns.STORAGE_KEYS.SETTINGS]);
    } catch {
      settings = ns.sanitizeSettings({});
    }
    const mode = settings.convertMode;
    const pdfOn = ns.convertsFiles(mode);
    const mergeOn = ns.mergesDocuments(mode);
    const firstSteps = [pdfOn ? CASE_OUTPUT_STEPS.PDF_COPY : '', mergeOn ? CASE_OUTPUT_STEPS.DOCUMENT_MERGED : ''].filter(Boolean);
    const first = firstSteps[firstSteps.length - 1] || '';
    if (pdfOn || mergeOn) {
      els.applyStatus.textContent = `${[pdfOn ? 'PDF kopyaları' : '', mergeOn ? 'evrakların birleşik PDF’leri' : ''].filter(Boolean).join(', ')}, dava dosyası dizini ve bütünlük raporu hazırlanıyor…`.replace(/^./, (c) => c.toLocaleUpperCase('tr-TR'));
    }
    const report = await pp.runPostProcess(
      {
        caseFolderName: m.caseFolderName,
        rootFolderName: m.rootFolderName,
        processors: [...firstSteps, CASE_OUTPUT_STEPS.INDEX, CASE_OUTPUT_STEPS.REPORT],
        data: {
          caseTitle: m.caseTitle,
          rootFolderName: m.rootFolderName,
          appVersion: version,
          generatedAt: Date.now(),
          documents: Array.isArray(m.indexDocuments) ? m.indexDocuments : [],
          parties: m.parties || null,
          details: m.details || null,
          mergeOptions: ns.mergeOptionsOf(settings),
          pdfCopyUnattachedOnly: mode === 'pdfDocument',
          approvedArchives: state.approvedArchives
        }
      },
      target
    );
    const isFirst = (p) => firstSteps.includes(p.processor);
    const names = report.produced.filter((p) => !isFirst(p) && p.processor !== CASE_OUTPUT_STEPS.PDF_COPY).map((p) => p.path);
    const results = report.results || {};
    const notes = [];
    if (pdfOn) {
      const pc = results.pdfCopy;
      const made = pc ? pc.made.length : 0;
      notes.push(made > 0 ? `${fmt(made)} dosyanın PDF kopyası oluşturuldu.` : 'PDF kopyası oluşturulacak dosya bulunmadı (kopyalar zaten var).');
      if (pc && pc.extracted.length) notes.push(`Arşivlerden ${fmt(pc.extracted.length)} dosya çıkarıldı.`);
    }
    if (mergeOn) {
      const dm = results.documentMerged;
      const made = dm ? dm.made.length : 0;
      notes.push(made > 0 ? `${fmt(made)} evrakın birleşik PDF’i oluşturuldu.` : 'Oluşturulacak evrak birleşiği bulunmadı (güncel olanlar yeniden oluşturulmaz).');
      if (dm && dm.notOurs.length) notes.push(`Aynı adda Kâtip’in üretmediği dosya bulunduğu için yazılmayan: ${dm.notOurs.join(', ')}.`);
      if (dm && dm.extracted.length) notes.push(`Arşivlerden ${fmt(dm.extracted.length)} dosya çıkarıldı.`);
    }
    if (pdfOn || mergeOn) {
      const pc = results.pdfCopy;
      const dm = results.documentMerged;
      const bad = report.errors.filter((e) => firstSteps.includes(e.processor)).length;
      tellActivity({
        o: 'esitlemede-pdf',
        m: [pdfOn ? 'PDF kopyaları' : '', mergeOn ? 'evrakların birleşik PDF’leri' : ''].filter(Boolean).join(' ve ').replace(/^./, (c) => c.toLocaleUpperCase('tr-TR')) + ' oluşturuldu',
        s: bad ? 'hata' : 'tamam',
        a: { pdf_kopya: pdfOn ? (pc ? pc.made.length : 0) : undefined, evrak_birlesigi: mergeOn ? (dm ? dm.made.length : 0) : undefined, cikarilan: ((pc ? pc.extracted.length : 0) + (dm ? dm.extracted.length : 0)) || undefined, yazilmayan: (dm && dm.notOurs.length) || undefined, hata: bad || undefined }
      });
    }
    const variants = (results.caseIndex && results.caseIndex.variants) || 0;
    if (variants > 0) notes.push(`${fmt(variants)} evrakın UDF’sinde aynı alan için farklı değerler var; PDF’e ilk değer yazıldı (ayrıntı dizinde).`);
    renderApprovals([...((results.pdfCopy && results.pdfCopy.approvals) || []), ...((results.documentMerged && results.documentMerged.approvals) || [])]);
    const pdfNote = notes.length ? ` ${notes.join(' ')}` : '';
    const partiesNote = m.parties ? '' : ` Taraf bilgileri okunamadığı için taraflar.txt yazılmadı${m.partiesMessage ? ` (${m.partiesMessage})` : ''}.`;
    if (report.errors.length > 0) {
      return ` ${names.length > 0 ? `${names.join(', ')} yazıldı; ` : ''}yazılamayan: ${report.errors.map((e) => e.message).join(' ')}${pdfNote}${partiesNote}`;
    }
    return ` ${names.join(', ')} güncellendi.${pdfNote}${partiesNote}`;
  }

  // ---------- Second copies of a document ----------
  async function sameBytes(a, b) {
    if (a.size !== b.size) return false;
    const chunk = 1 << 20;
    for (let at = 0; at < a.size; at += chunk) {
      const [x, y] = await Promise.all([
        a.slice(at, at + chunk).arrayBuffer(),
        b.slice(at, at + chunk).arrayBuffer()
      ]);
      const u = new Uint8Array(x);
      const v = new Uint8Array(y);
      for (let i = 0; i < u.length; i += 1) if (u[i] !== v[i]) return false;
    }
    return true;
  }

  function askDeleteDuplicates() {
    const a = state.analysis;
    if (!a || a.duplicateFiles.length === 0) return;
    els.duplicateStatus.textContent = '';
    els.duplicateConfirmText.textContent =
      `${fmt(a.duplicateFiles.length)} ikinci kopya klasörden silinecek. Yalnızca içeriği ilk kopyayla bayt bayt aynı olanlar silinir; ilk kopyalara dokunulmaz. Silinen dosyalar geri alınamaz.`;
    els.duplicateConfirm.hidden = false;
  }

  /**
   * Removes the second copies (" (1)", " (2)" …) whose content is exactly that of the copy kept for
   * the same document. A copy with other content is left where it is.
   */
  async function deleteDuplicates() {
    const a = state.analysis;
    if (!a || !state.dirHandle) return;
    els.duplicateConfirm.hidden = true;
    const prefix = a.layout === 'parent_folder' ? `${state.manifest.caseFolderName}/` : '';
    let perm = await state.dirHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await state.dirHandle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      els.duplicateStatus.textContent = 'Klasöre yazma izni verilmediği için kopyalar silinemedi.';
      return;
    }
    let removed = 0;
    const differ = [];
    const failed = [];
    const gone = new Set();
    for (const f of a.duplicateFiles) {
      const ref = state.fileHandles.get(`${prefix}${f.path}`);
      const orig = state.fileHandles.get(`${prefix}${f.original}`);
      try {
        if (!ref || !orig) throw new Error('bulunamadı');
        const [copy, first] = await Promise.all([
          ref.parent.getFileHandle(ref.name).then((h) => h.getFile()),
          orig.parent.getFileHandle(orig.name).then((h) => h.getFile())
        ]);
        if (!(await sameBytes(copy, first))) {
          differ.push(f.path);
          continue;
        }
        await ref.parent.removeEntry(ref.name);
        gone.add(`${prefix}${f.path}`);
        removed += 1;
      } catch {
        failed.push(f.path);
      }
    }
    state.files = state.files.filter((x) => !gone.has(x.path));
    for (const p of gone) state.fileHandles.delete(p);
    analyzeAndRender();
    tellActivity({ o: 'ikinci-kopyalar-silindi', m: 'Evrakların ikinci kopyaları silindi', s: failed.length ? 'hata' : 'tamam', a: { silinen: removed, farkli_icerik: differ.length || undefined, silinemeyen: failed.length || undefined } });
    els.duplicateStatus.textContent = [
      `${fmt(removed)} ikinci kopya silindi.`,
      differ.length > 0 ? `İçeriği ilk kopyadan farklı olduğu için silinmeyen ${fmt(differ.length)} dosya: ${differ.join(', ')}.` : '',
      failed.length > 0 ? `Silinemeyen ${fmt(failed.length)} dosya: ${failed.join(', ')}.` : ''
    ].filter(Boolean).join(' ');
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
      let brokenRemoved = 0;
      if (state.dirHandle && els.deleteBrokenCheckbox.checked && a.brokenFiles.length > 0 && a.verdict !== 'mismatch') {
        els.applyStatus.textContent = 'Hatalı dosyalar siliniyor…';
        const res = await deleteBrokenFiles(a);
        brokenRemoved = res.removed;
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

      // The synced folder is kept (as for "download missing") so that the record of downloaded
      // cases knows where the case is.
      let folderKey = '';
      if (state.dirHandle) {
        try {
          folderKey = await keepSyncFolder();
        } catch {
          // The record then does not know the folder
        }
      }
      const m = state.manifest;
      await sendToTab(MSG.FOLDER_SYNC_APPLIED, { folderKey, synced: { caseHash: m.caseHash, title: m.caseTitle, query: m.query, known: m.known } }).catch(() => null);
      state.applied = true;

      els.applyStatus.textContent = 'Dava dosyası dizini ve bütünlük raporu hazırlanıyor…';
      let outputNote = '';
      let outputsOk = true;
      try {
        outputNote = await writeCaseOutputs(a);
      } catch (err) {
        outputsOk = false;
        outputNote = ` Dizin ve bütünlük raporu yazılamadı: ${err.message}`;
      }
      tellActivity({
        o: 'esitlendi',
        m: 'Klasör dava dosyasıyla eşitlendi',
        s: outputsOk ? 'tamam' : 'hata',
        a: {
          uyum: a.verdict,
          beklenen: a.expectedCount,
          eslesen: a.matchedHashes.length,
          eksik: a.missingEntries.length,
          hatali: a.brokenFiles.length,
          yabanci: a.foreignFiles.length,
          ikinci_kopya: a.duplicateFiles.length || undefined,
          uretilen: a.generatedFiles.length || undefined,
          hatali_silinen: brokenRemoved || undefined
        }
      });

      els.applyStatus.textContent =
        `Eşitlendi. ${fmt(a.matchedHashes.length)} evrak atlanacak, ${fmt(a.missingEntries.length)} evrak indirilecek.${deleteNote}${outputNote}`;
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

  // ---------- Archives past the automatic limits ----------
  function renderApprovals(list) {
    state.pendingApprovals = list.filter((x) => x && x.path);
    els.approvalsList.replaceChildren(...state.pendingApprovals.slice(0, 100).map((x) => {
      const li = document.createElement('li');
      li.textContent = `${x.title || x.path}${x.reasons && x.reasons.length ? ` — ${x.reasons.join('; ')}` : ''}`;
      return li;
    }));
    els.approvalsRow.hidden = state.pendingApprovals.length === 0;
  }

  /** "Yine de işle": the PDF steps run again with the user's approval for these archives. */
  async function approveArchives() {
    if (!state.pendingApprovals.length || !state.analysis) return;
    els.approveBtn.disabled = true;
    state.approvedArchives = [...new Set([...state.approvedArchives, ...state.pendingApprovals.map((x) => x.path)])];
    try {
      els.applyStatus.textContent = 'Onaylanan arşivler işleniyor…';
      const note = await writeCaseOutputs(state.analysis);
      els.applyStatus.textContent = `Onaylanan arşivler işlendi.${note}`;
    } catch (err) {
      showError(`Arşivler işlenemedi: ${err.message}`);
    } finally {
      els.approveBtn.disabled = false;
    }
  }

  // ---------- Case merged PDF ----------
  /**
   * Hands the case folder over to the merge page (folder store, FOLDER_KEYS.MERGE) and opens it;
   * the page asks this page for the documents (they are not stored), so this page stays open until
   * the merge page has them.
   */
  async function openMergePage() {
    if (!state.dirHandle || !state.manifest || !state.analysis) return;
    showError('');
    try {
      const m = state.manifest;
      const handle = state.analysis.layout === 'parent_folder'
        ? await state.dirHandle.getDirectoryHandle(m.caseFolderName)
        : state.dirHandle;
      await saveFolderRecord(FOLDER_KEYS.MERGE, { handle, caseFolderName: m.caseFolderName });
      state.mergeToken = crypto.randomUUID();
      await chrome.tabs.create({ url: chrome.runtime.getURL(`src/merge/merge.html?kaynak=esitleme&is=${state.mergeToken}`) });
    } catch (err) {
      showError(`Birleşik PDF sayfası açılamadı: ${err.message}`);
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.type !== MSG.GET_MERGE_JOB || !message.token || message.token !== state.mergeToken) return false;
    if (!sender || sender.id !== chrome.runtime.id || sender.tab == null) return false;
    const m = state.manifest;
    if (!m) return false;
    state.mergeToken = '';
    let version = '';
    try {
      version = chrome.runtime.getManifest().version || '';
    } catch {
      version = '';
    }
    sendResponse({
      ok: true,
      caseFolderName: m.caseFolderName,
      rootFolderName: m.rootFolderName,
      data: {
        caseTitle: m.caseTitle,
        rootFolderName: m.rootFolderName,
        appVersion: version,
        generatedAt: Date.now(),
        documents: Array.isArray(m.indexDocuments) ? m.indexDocuments : [],
        parties: m.parties || null,
        details: m.details || null
      }
    });
    return false;
  });

  // ---------- Single ZIP ----------
  /** Hands the case folder over to the ZIP page (folder store, FOLDER_KEYS.ZIP) and opens it. */
  async function openZipPage() {
    if (!state.dirHandle || !state.manifest || !state.analysis) return;
    showError('');
    try {
      const caseFolderName = state.manifest.caseFolderName;
      const handle = state.analysis.layout === 'parent_folder'
        ? await state.dirHandle.getDirectoryHandle(caseFolderName)
        : state.dirHandle;
      await saveFolderRecord(FOLDER_KEYS.ZIP, { handle, caseFolderName });
      await chrome.tabs.create({ url: chrome.runtime.getURL('src/zip/zip.html?kaynak=esitleme') });
    } catch (err) {
      showError(`ZIP sayfası açılamadı: ${err.message}`);
    }
  }

  /**
   * The folder of this page's case, kept under a key of its own: a download into the folder of another
   * case may be under way or waiting in the line, and goes on finding its own.
   */
  function keepSyncFolder() {
    return saveSyncFolder({
      handle: state.dirHandle,
      // When the case folder itself was picked, the case folder name is not created again inside it.
      stripCaseFolder: !state.analysis || state.analysis.layout !== 'parent_folder'
    });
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
        writeTarget = await keepSyncFolder();
        if (!els.rememberRootRow.hidden && els.rememberRootCheckbox.checked) {
          await saveFolderRecord(FOLDER_KEYS.ROOT, { handle: state.dirHandle });
        }
        await chrome.runtime.sendMessage({ type: MSG.ENSURE_WRITER }).catch(() => null);
      }
      await chrome.tabs.update(state.tabId, { active: true });
      const tab = await chrome.tabs.get(state.tabId);
      if (tab && typeof tab.windowId === 'number') {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      const st = await sendToTab(MSG.START_BATCH, { settings: { skipCompleted: true }, writeTarget, caseHash: state.manifest.caseHash, query: state.manifest.query });
      els.applyStatus.textContent = st && st.queuedText ? st.queuedText : 'İndirme UYAP sekmesinde başladı. İlerleme, eklenti penceresinde ve UYAP sayfasının sağ altında görünür.';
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
    givenUp = true;
    // While it waits, what the UYAP tab reads belongs to another work
    if (!globalThis.UyapDownloader.workTurn.isWaiting()) chrome.tabs.sendMessage(state.tabId, { type: MSG.CANCEL_SCAN }).catch(() => {});
  });
  els.pickBtn.addEventListener('click', pickFolder);
  els.applyBtn.addEventListener('click', applySync);
  els.zipBtn.addEventListener('click', openZipPage);
  els.mergeBtn.addEventListener('click', openMergePage);
  els.approveBtn.addEventListener('click', approveArchives);
  els.deleteDuplicatesBtn.addEventListener('click', askDeleteDuplicates);
  els.confirmDeleteDuplicatesBtn.addEventListener('click', () => {
    deleteDuplicates().catch((err) => {
      els.duplicateStatus.textContent = `Kopyalar silinemedi: ${err.message}`;
    });
  });
  els.cancelDeleteDuplicatesBtn.addEventListener('click', () => {
    els.duplicateConfirm.hidden = true;
  });
  els.startMissingBtn.addEventListener('click', startMissing);
  els.typedCopyBtn.addEventListener('click', createTypedCopies);
  els.leaveExtensionlessBtn.addEventListener('click', leaveExtensionless);
  els.forceContinueCheckbox.addEventListener('change', () => showError(''));

  init();
})();
