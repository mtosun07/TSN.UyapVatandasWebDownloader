(function initKatipFolderPage() {
  'use strict';

  const { MSG, isAgreementAccepted, readAgreementRecord, AGREEMENT_REQUIRED_MESSAGE } = globalThis.UyapDownloader;
  const { FOLDER_KEYS, saveFolderRecord, loadFolderRecord, clearFolderRecord, folderPermission } =
    globalThis.UyapDownloader.folderStore;

  const $ = (id) => document.getElementById(id);
  const els = {
    errorBox: $('errorBox'),
    currentText: $('currentText'),
    permissionNote: $('permissionNote'),
    pickBtn: $('pickBtn'),
    renewBtn: $('renewBtn'),
    resetBtn: $('resetBtn'),
    statusText: $('statusText')
  };

  function showError(text) {
    els.errorBox.textContent = text || '';
    els.errorBox.hidden = !text;
  }

  async function rootFolderName() {
    try {
      const stored = await chrome.storage.local.get(globalThis.UyapDownloader.STORAGE_KEYS.SETTINGS);
      const s = stored && stored[globalThis.UyapDownloader.STORAGE_KEYS.SETTINGS];
      return (s && s.rootFolderName) || 'UYAP_Evraklar';
    } catch {
      return 'UYAP_Evraklar';
    }
  }

  async function render() {
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
    if (!rec || !rec.handle) {
      els.currentText.textContent = '';
      els.currentText.append('Chrome indirme klasörü › ');
      const code = document.createElement('code');
      code.textContent = await rootFolderName();
      els.currentText.append(code);
      els.permissionNote.hidden = true;
      els.renewBtn.hidden = true;
      els.resetBtn.hidden = true;
      els.pickBtn.textContent = 'Klasör seç';
      return;
    }
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    els.currentText.textContent = `Seçilen klasör: ${rec.handle.name}`;
    if (permission !== 'granted' && new URLSearchParams(location.search).get('renew') === '1') {
      els.statusText.textContent = '';
      els.renewBtn.focus();
    }
    els.permissionNote.hidden = permission === 'granted';
    els.renewBtn.hidden = permission === 'granted';
    els.resetBtn.hidden = false;
    els.pickBtn.textContent = 'Başka klasör seç';
  }

  async function prepareWriter() {
    // The writer document keeps the granted access in use while downloads run.
    await chrome.runtime.sendMessage({ type: MSG.ENSURE_WRITER }).catch(() => null);
  }

  els.pickBtn.addEventListener('click', async () => {
    showError('');
    els.statusText.textContent = '';
    let handle;
    try {
      handle = await window.showDirectoryPicker({ id: 'katip-indirme-yeri', mode: 'readwrite' });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showError(`Klasör seçilemedi: ${err.message}`);
      return;
    }
    const permission = await folderPermission(handle, true).catch(() => 'denied');
    if (permission !== 'granted') {
      showError('Klasöre yazma izni verilmediği için seçim kaydedilmedi.');
      return;
    }
    await saveFolderRecord(FOLDER_KEYS.ROOT, { handle });
    await prepareWriter();
    els.statusText.textContent = `Evraklar bundan sonra “${handle.name}” klasörüne kaydedilecek.`;
    await render();
  });

  els.renewBtn.addEventListener('click', async () => {
    showError('');
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT);
    if (!rec || !rec.handle) return render();
    const permission = await folderPermission(rec.handle, true).catch(() => 'denied');
    if (permission !== 'granted') {
      showError('İzin verilmedi. Evraklar bu klasöre yazılamaz; başka bir klasör seçilebilir veya Chrome indirme klasörüne dönülebilir.');
    } else {
      await prepareWriter();
      els.statusText.textContent = 'İzin yenilendi. İndirme başlatılabilir.';
    }
    await render();
  });

  els.resetBtn.addEventListener('click', async () => {
    showError('');
    await clearFolderRecord(FOLDER_KEYS.ROOT);
    els.statusText.textContent = 'Evraklar bundan sonra Chrome indirme klasörüne kaydedilecek.';
    await render();
  });

  (async () => {
    if (!isAgreementAccepted(await readAgreementRecord())) {
      showError(AGREEMENT_REQUIRED_MESSAGE);
      els.pickBtn.disabled = true;
      return;
    }
    if (typeof window.showDirectoryPicker !== 'function') {
      showError('Bu Chrome sürümü klasör seçmeyi desteklemiyor. Evraklar Chrome indirme klasörüne kaydedilir.');
      els.pickBtn.disabled = true;
    }
    await render();
  })();
})();
