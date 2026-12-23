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
    statusText: $('statusText'),
    whyCard: $('whyCard'),
    consentCard: $('chromeConsentCard'),
    consentCheckbox: $('chromeConsentCheckbox'),
    consentBtn: $('chromeConsentBtn'),
    cancelBtn: $('chromeCancelBtn')
  };

  const CONSENT_KEY = globalThis.UyapDownloader.STORAGE_KEYS.CHROME_FOLDER_CONSENT;

  /** Whether Chrome's download folder was chosen knowingly (after the list of its limits). */
  async function chromeConsent() {
    try {
      const stored = await chrome.storage.local.get(CONSENT_KEY);
      return Boolean(stored && stored[CONSENT_KEY] && stored[CONSENT_KEY].confirmedAt);
    } catch {
      return false;
    }
  }

  function hideConsent() {
    els.consentCard.hidden = true;
    els.consentCheckbox.checked = false;
    els.consentBtn.disabled = true;
  }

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
      const consent = await chromeConsent();
      els.currentText.textContent = '';
      if (consent) {
        els.currentText.append('Chrome indirme klasörü › ');
        const code = document.createElement('code');
        code.textContent = await rootFolderName();
        els.currentText.append(code);
      } else {
        els.currentText.textContent = 'Henüz seçilmedi';
      }
      els.whyCard.hidden = consent;
      els.permissionNote.hidden = true;
      els.renewBtn.hidden = true;
      els.resetBtn.hidden = consent;
      els.pickBtn.textContent = 'Klasör seç';
      return;
    }
    els.whyCard.hidden = true;
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    els.currentText.textContent = `Seçilen klasör: ${rec.handle.name}`;
    els.permissionNote.hidden = permission === 'granted';
    els.renewBtn.hidden = permission === 'granted';
    // After the button is shown: a hidden one cannot take the focus
    if (permission !== 'granted' && new URLSearchParams(location.search).get('renew') === '1') {
      els.statusText.textContent = '';
      els.renewBtn.focus();
    }
    // The permission is what is missing: its button comes first, not the choice of another folder
    els.renewBtn.className = 'btn btn-primary';
    els.pickBtn.className = permission === 'granted' ? 'btn btn-primary' : 'btn btn-secondary';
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
      els.statusText.textContent = 'İzin yenilendi. İndirme, başlatıldığı sayfadan yeniden başlatılabilir.';
    }
    await render();
  });

  async function useChromeFolder() {
    await clearFolderRecord(FOLDER_KEYS.ROOT);
    els.statusText.textContent = 'Evraklar bundan sonra Chrome indirme klasörüne kaydedilecek.';
    hideConsent();
    await render();
  }

  // Chrome's download folder is used only after its limits were read and accepted (asked once).
  els.resetBtn.addEventListener('click', async () => {
    showError('');
    els.statusText.textContent = '';
    if (await chromeConsent()) {
      await useChromeFolder();
      return;
    }
    els.consentCard.hidden = false;
    els.consentCard.scrollIntoView({ block: 'nearest' });
  });
  els.consentCheckbox.addEventListener('change', () => {
    els.consentBtn.disabled = !els.consentCheckbox.checked;
  });
  els.consentBtn.addEventListener('click', async () => {
    if (!els.consentCheckbox.checked) return;
    await chrome.storage.local.set({ [CONSENT_KEY]: { confirmedAt: Date.now() } });
    await useChromeFolder();
  });
  els.cancelBtn.addEventListener('click', () => hideConsent());

  (async () => {
    if (!isAgreementAccepted(await readAgreementRecord())) {
      showError(AGREEMENT_REQUIRED_MESSAGE);
      els.pickBtn.disabled = true;
      return;
    }
    if (typeof window.showDirectoryPicker !== 'function') {
      showError('Bu Chrome sürümü klasör seçmeyi desteklemiyor; evraklar yalnızca Chrome indirme klasörüne kaydedilebilir.');
      els.pickBtn.disabled = true;
    }
    await render();
  })();
})();
