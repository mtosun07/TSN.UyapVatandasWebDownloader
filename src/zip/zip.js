/**
 * ZIP page: writes the case folder as one ZIP file (zip-writer.js), entirely on this computer.
 *
 * Opened from
 *  - the finish summary of the popup (?tabId=<UYAP tab>): the case folder name and the download
 *    location are taken from the finished run in the UYAP tab.
 *      chosen folder:            the case folder is read there; the ZIP is written next to it
 *                                (" (1)" when the name is taken); when the case folder itself was
 *                                picked (folder sync), the ZIP goes where the save dialog says;
 *      Chrome's download folder: Chrome does not let extensions read it back, so the user picks the
 *                                case folder; the ZIP goes where the save dialog says;
 *  - the folder-sync page (?kaynak=esitleme): the case folder picked there (handed over in the
 *    folder store under FOLDER_KEYS.ZIP); the ZIP goes where the save dialog says.
 *
 * The user chooses how the files are compressed right before the ZIP is made. A stopped or failed
 * ZIP leaves nothing behind (the output stream is discarded; a file the run created is removed).
 */
(function initKatipZipPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG, AGREEMENT_REQUIRED_MESSAGE, isAgreementAccepted, readAgreementRecord } = ns;
  const { FOLDER_KEYS, loadFolderRecord, clearFolderRecord, folderPermission } = ns.folderStore;
  const zw = ns.zipWriter;

  const $ = (id) => document.getElementById(id);
  const els = {
    caseName: $('caseName'),
    errorBox: $('errorBox'),
    sourceText: $('sourceText'),
    sourceWarn: $('sourceWarn'),
    pickBtn: $('pickBtn'),
    grantBtn: $('grantBtn'),
    contentCard: $('contentCard'),
    contentText: $('contentText'),
    excludedText: $('excludedText'),
    optionsCard: $('optionsCard'),
    targetText: $('targetText'),
    startBtn: $('startBtn'),
    stopBtn: $('stopBtn'),
    progressBox: $('progressBox'),
    meter: $('meter'),
    meterFill: $('meterFill'),
    progressText: $('progressText'),
    statusText: $('statusText')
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
    // The case's full title (from the UYAP tab), for the activity log only; '' when not known
    caseTitle: '',
    // Where the case folder is read from
    source: '', // 'folder' (stored handle) | 'pick' (the user picks it here)
    recordHandle: null, // stored handle (chosen folder, or the case folder itself)
    recordStrip: false, // the stored handle is the case folder itself
    caseDir: null, // FileSystemDirectoryHandle of the case folder
    // Where the ZIP goes
    besideDir: null, // folder that contains the case folder (ZIP written next to it), or null → save dialog
    files: [],
    excluded: [],
    running: false,
    controller: null
  };

  // ---------------------------------------------------------------------------
  // Reading the case folder
  // ---------------------------------------------------------------------------

  async function walk(dir, prefix, out) {
    for await (const [name, entry] of dir.entries()) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === 'directory') await walk(entry, rel, out);
      else out.push({ path: rel, handle: entry });
    }
  }

  /** Lists the case folder: [{ path, handle, file }] in reading order, and the excluded paths. */
  async function listCaseFolder() {
    const all = [];
    await walk(state.caseDir, '', all);
    const files = [];
    const excluded = [];
    for (const f of all) {
      if (zw.isExcludedFromZip(f.path)) {
        excluded.push(f.path);
        continue;
      }
      f.file = await f.handle.getFile();
      files.push(f);
    }
    return { files: zw.sortZipPaths(files), excluded };
  }

  async function refreshListing() {
    els.contentText.textContent = 'Klasör okunuyor…';
    els.contentCard.hidden = false;
    const { files, excluded } = await listCaseFolder();
    state.files = files;
    state.excluded = excluded;
    const total = files.reduce((s, f) => s + f.file.size, 0);
    els.contentText.textContent = files.length > 0
      ? `${fmt(files.length)} dosya, toplam ${formatBytes(total)}. Özgün evraklar ve Kâtip’in ürettiği dosyalar (dizin, CSV, bütünlük raporu, taraflar, dosya ayrıntı bilgileri) ile klasöre sonradan eklenen dosyalar ZIP’e girer; ZIP’in içinde dava klasörü adıyla tek bir üst klasör bulunur.`
      : 'Klasörde ZIP’e eklenecek dosya yok.';
    els.excludedText.hidden = excluded.length === 0;
    els.excludedText.textContent = excluded.length > 0
      ? `Geçici ya da sistem dosyası olduğu için dışarıda bırakılan ${fmt(excluded.length)} dosya: ${excluded.slice(0, 5).join(', ')}${excluded.length > 5 ? ' …' : ''}`
      : '';
    els.optionsCard.hidden = files.length === 0;
    renderTarget();
  }

  function renderTarget() {
    const name = zw.zipFileName(state.caseFolderName);
    els.targetText.textContent = state.besideDir
      ? `ZIP, “${state.besideDir.name}” klasöründe dava klasörünün yanına kaydedilir (ör. ${name}). Aynı adlı dosya varsa üzerine yazılmaz, adına “ (1)” eklenir.`
      : `“ZIP oluştur”a basılınca kaydetme penceresi açılır; önerilen ad ${name}. ZIP, dava klasörünün içine değil yanına ya da başka bir yere kaydedilmelidir.`;
    els.startBtn.textContent = state.besideDir ? 'ZIP oluştur' : 'ZIP oluştur…';
  }

  async function useCaseDir(dir) {
    state.caseDir = dir;
    els.pickBtn.hidden = state.source !== 'pick';
    els.grantBtn.hidden = true;
    els.sourceText.textContent = state.source === 'pick'
      ? `Seçilen klasör: “${dir.name}”.`
      : state.besideDir
        ? `“${state.besideDir.name}” klasöründeki “${dir.name}” dava klasörü.`
        : `“${dir.name}” dava klasörü.`;
    await refreshListing();
  }

  /** Stored handle: needs (read and write) permission, granted with a click when Chrome asks again. */
  async function openStoredFolder(request) {
    const permission = await folderPermission(state.recordHandle, request).catch(() => 'denied');
    if (permission !== 'granted') {
      els.sourceText.textContent = `“${state.recordHandle.name}” klasörüne erişim izni yenilenmelidir.`;
      els.grantBtn.hidden = false;
      return;
    }
    let dir = state.recordHandle;
    if (!state.recordStrip) {
      try {
        dir = await state.recordHandle.getDirectoryHandle(state.caseFolderName);
      } catch {
        els.sourceText.textContent = '';
        showError(`“${state.recordHandle.name}” klasöründe “${state.caseFolderName}” dava klasörü bulunamadı. Klasör taşınmış ya da adı değiştirilmiş olabilir.`);
        return;
      }
      state.besideDir = state.recordHandle;
    }
    await useCaseDir(dir);
  }

  async function pickCaseFolder() {
    showError('');
    let picked;
    try {
      picked = await window.showDirectoryPicker({ id: 'katip-zip-klasor', mode: 'read', startIn: 'downloads' });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showError(`Klasör açılamadı: ${err.message}`);
      return;
    }
    let dir = picked;
    els.sourceWarn.hidden = true;
    if (picked.name !== state.caseFolderName) {
      // The folder that contains the case folder may have been picked.
      const inner = await picked.getDirectoryHandle(state.caseFolderName).catch(() => null);
      if (inner) dir = inner;
      else {
        els.sourceWarn.textContent = `Seçilen klasörün adı (“${picked.name}”) beklenen dava klasörü adıyla aynı değil. Doğru klasör seçildiyse devam edilebilir.`;
        els.sourceWarn.hidden = false;
      }
    }
    try {
      await useCaseDir(dir);
    } catch (err) {
      showError(`Klasör okunamadı: ${err.message}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Writing the ZIP
  // ---------------------------------------------------------------------------

  async function exists(dir, name) {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch (err) {
      return Boolean(err && err.name === 'TypeMismatchError');
    }
  }

  /** Output next to the case folder, never over an existing file. */
  async function openBesideOutput() {
    const base = zw.zipFileName(state.caseFolderName);
    for (let n = 0; n < 1000; n += 1) {
      const name = zw.numberedName(base, n);
      if (await exists(state.besideDir, name)) continue;
      const handle = await state.besideDir.getFileHandle(name, { create: true });
      return {
        handle,
        name,
        created: true,
        remove: () => state.besideDir.removeEntry(name)
      };
    }
    throw new Error('Klasörde aynı adlı çok fazla ZIP dosyası bulunuyor.');
  }

  async function openDialogOutput() {
    const handle = await window.showSaveFilePicker({
      id: 'katip-zip-kaydet',
      startIn: 'downloads',
      suggestedName: zw.zipFileName(state.caseFolderName),
      types: [{ description: 'ZIP arşivi', accept: { 'application/zip': ['.zip'] } }]
    });
    // An empty file is one the dialog has just created: it may be removed if the ZIP fails.
    const empty = await handle.getFile().then((f) => f.size === 0).catch(() => false);
    return {
      handle,
      name: handle.name,
      created: empty,
      remove: () => (typeof handle.remove === 'function' ? handle.remove() : Promise.resolve())
    };
  }

  function compressAll() {
    const checked = document.querySelector('input[name="compression"]:checked');
    return Boolean(checked && checked.value === 'all');
  }

  let lastPaint = 0;
  function paintProgress(p, force = false) {
    const now = Date.now();
    if (!force && now - lastPaint < 150) return;
    lastPaint = now;
    const pct = p.bytesTotal > 0 ? Math.min(100, Math.floor((p.bytesDone / p.bytesTotal) * 100)) : (p.total > 0 ? Math.floor((p.done / p.total) * 100) : 0);
    els.meterFill.style.width = `${pct}%`;
    els.meter.setAttribute('aria-valuenow', String(pct));
    els.progressText.textContent = `${fmt(p.done)} / ${fmt(p.total)} dosya · ${formatBytes(p.bytesDone)} / ${formatBytes(p.bytesTotal)}${p.path ? ` · ${p.path}` : ''}`;
  }

  function setRunning(on) {
    state.running = on;
    els.startBtn.hidden = on;
    els.stopBtn.hidden = !on;
    els.stopBtn.disabled = false;
    els.pickBtn.disabled = on;
    for (const r of document.querySelectorAll('input[name="compression"]')) r.disabled = on;
  }

  /** The end of a ZIP in the activity log: the case by its full title when known, counts only. */
  function tellActivity(line) {
    if (ns.shell && ns.shell.activityLine) ns.shell.activityLine({ k: 'uretim', dava: state.caseTitle, ...line });
  }

  async function startZip() {
    if (state.running || !state.caseDir) return;
    showError('');
    setStatus('');
    let out;
    try {
      out = state.besideDir ? await openBesideOutput() : await openDialogOutput();
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showError(`ZIP dosyası açılamadı: ${err.message}`);
      return;
    }

    setRunning(true);
    els.progressBox.hidden = false;
    state.controller = new AbortController();
    let writable = null;
    try {
      setStatus('Klasör yeniden okunuyor…');
      // Read again right before writing: files may have changed since the page was opened.
      const listing = await listCaseFolder();
      // A ZIP saved into the case folder itself must not try to contain itself.
      const files = [];
      for (const f of listing.files) {
        if (f.handle.name === out.handle.name && (await f.handle.isSameEntry(out.handle).catch(() => false))) continue;
        files.push(f);
      }
      if (files.length === 0) throw new Error('Klasörde ZIP’e eklenecek dosya yok.');
      writable = await out.handle.createWritable({ keepExistingData: false });
      const sink = {
        write: (u8) => writable.write(u8),
        seek: (position) => writable.seek(position)
      };
      setStatus('ZIP oluşturuluyor…');
      const res = await zw.writeCaseZip({
        sink,
        rootName: state.caseFolderName,
        files: files.map((f) => ({ path: f.path, file: f.file })),
        signal: state.controller.signal,
        writerOptions: { compressAll: compressAll() },
        onProgress: (p) => paintProgress(p)
      });
      setStatus('ZIP dosyası kaydediliyor…');
      await writable.close();
      writable = null;
      paintProgress({ done: res.entries, total: res.entries, bytesDone: res.bytesIn, bytesTotal: res.bytesIn, path: '' }, true);
      const where = state.besideDir ? `“${state.besideDir.name}” klasörüne` : 'seçilen yere';
      setStatus(`ZIP kaydedildi: ${out.name} (${formatBytes(res.size)}; ${fmt(res.entries)} dosya) ${where} yazıldı.${res.zip64 ? ' Arşiv büyük olduğu için ZIP64 biçiminde; Windows 10 ve 11 Gezgini ile açılabilir.' : ''}`, 'ok');
      els.startBtn.textContent = 'Yeniden oluştur';
      tellActivity({ o: 'zip-olusturuldu', m: 'Dava dosyasının ZIP’i oluşturuldu', s: 'tamam', a: { dosya: res.entries, boyut: res.size, zip64: res.zip64 || undefined, yer: state.besideDir ? 'dava-klasorunun-yani' : 'secilen-yer' } });
    } catch (err) {
      if (writable) await writable.abort().catch(() => {});
      if (out.created) await out.remove().catch(() => {});
      if (err && err.name === 'AbortError') {
        setStatus('ZIP oluşturma durduruldu; yarım dosya bırakılmadı.');
        tellActivity({ o: 'zip-durduruldu', m: 'ZIP oluşturma durduruldu', s: 'iptal' });
      } else {
        tellActivity({ o: 'zip-hata', m: 'Dava dosyasının ZIP’i oluşturulamadı', s: 'hata', kod: String((err && (err.name === 'NotReadableError' ? err.name : err.message)) || err) });
        const msg = err && err.name === 'NotReadableError'
          ? 'Bir dosya okunamadı (ZIP oluşturulurken değiştirilmiş ya da silinmiş olabilir). Yeniden denenebilir.'
          : (err && err.message) || String(err);
        setStatus(`ZIP oluşturulamadı: ${msg}`, 'error');
      }
      els.progressBox.hidden = true;
    } finally {
      state.controller = null;
      setRunning(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------

  async function caseFromTab(tabId) {
    let resp;
    try {
      resp = await chrome.tabs.sendMessage(tabId, { type: MSG.GET_STATE });
    } catch {
      resp = null;
    }
    const st = resp && resp.ok ? resp.state : null;
    const zip = st && st.finishSummary && st.finishSummary.zip;
    if (!zip || !zip.caseFolderName) {
      throw new Error('İndirme bilgisi UYAP sekmesinden alınamadı. Sekme kapanmış ya da yenilenmiş olabilir; ZIP, klasör eşitleme sayfasından da oluşturulabilir.');
    }
    state.caseTitle = (st.caseInfo && typeof st.caseInfo.title === 'string' && st.caseInfo.title) || '';
    return zip;
  }

  async function init() {
    if (!isAgreementAccepted(await readAgreementRecord())) {
      showError(AGREEMENT_REQUIRED_MESSAGE);
      els.sourceText.textContent = '';
      return;
    }
    const params = new URLSearchParams(window.location.search);
    try {
      if (params.get('kaynak') === 'esitleme') {
        const rec = await loadFolderRecord(FOLDER_KEYS.ZIP).catch(() => null);
        if (!rec || !rec.handle) throw new Error('Klasör bilgisi bulunamadı. ZIP, klasör eşitleme sayfasındaki düğmeyle yeniden açılmalıdır.');
        await clearFolderRecord(FOLDER_KEYS.ZIP).catch(() => {});
        state.caseFolderName = rec.caseFolderName || rec.handle.name;
        state.source = 'folder';
        state.recordHandle = rec.handle;
        state.recordStrip = true;
      } else {
        const tabId = Number.parseInt(params.get('tabId') || '', 10);
        if (!Number.isFinite(tabId) || tabId <= 0) {
          throw new Error('UYAP sekmesi bilgisi bulunamadı. Bu sayfa eklenti penceresindeki düğmeyle açılmalıdır.');
        }
        const zip = await caseFromTab(tabId);
        state.caseFolderName = zip.caseFolderName;
        if (zip.folderKey) {
          const rec = await loadFolderRecord(zip.folderKey).catch(() => null);
          if (!rec || !rec.handle) throw new Error('İndirme yapılan klasörün bilgisi bulunamadı.');
          state.source = 'folder';
          state.recordHandle = rec.handle;
          state.recordStrip = Boolean(rec.stripCaseFolder);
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
  els.startBtn.addEventListener('click', startZip);
  els.stopBtn.addEventListener('click', () => {
    if (state.controller) state.controller.abort();
    els.stopBtn.disabled = true;
  });
  window.addEventListener('beforeunload', (e) => {
    if (state.running) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  init();
})();
