(function initKatipFolderPage() {
  'use strict';

  const { MSG, isAgreementAccepted, readAgreementRecord, AGREEMENT_REQUIRED_MESSAGE } = globalThis.UyapDownloader;
  const { FOLDER_KEYS, LOCATION_PREFIX, idbEntries, saveFolderRecord, loadFolderRecord, clearFolderRecord, folderPermission } =
    globalThis.UyapDownloader.folderStore;

  const places = globalThis.UyapDownloader.folderPlaces;

  const $ = (id) => document.getElementById(id);
  const els = {
    errorBox: $('errorBox'),
    currentText: $('currentText'),
    permissionNote: $('permissionNote'),
    permissionText: $('permissionText'),
    placeList: $('placeList'),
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

  const STATES = { none: ['Seçilmedi', ''], granted: ['İzin var', 'ok'], missing: ['İzin yenilenmeli', 'warn'], unused: ['Kullanılmıyor', ''] };

  function textEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.textContent = text;
    return el;
  }

  /** The folders of the cases downloaded into other places: how many, and how many without a permission. */
  async function otherLocations(root) {
    const recs = (await idbEntries(LOCATION_PREFIX).catch(() => [])).map((e) => e.value).filter((v) => v && v.handle);
    const out = { count: 0, missing: 0 };
    for (const rec of recs) {
      if (root && await root.isSameEntry(rec.handle).catch(() => false)) continue;
      out.count += 1;
      if (await folderPermission(rec.handle, false).catch(() => 'denied') !== 'granted') out.missing += 1;
    }
    return out;
  }

  function placeRow(name, folder, [stateText, tone], page) {
    const li = document.createElement('li');
    const where = textEl('span', 'place-folder', folder);
    if (page) {
      const link = textEl('a', 'link', 'Sayfasını aç');
      link.href = chrome.runtime.getURL(page);
      link.target = '_blank';
      link.setAttribute('aria-label', `${name}: sayfasını aç`);
      where.append(' ', link);
    }
    const badge = textEl('span', 'badge', stateText);
    if (tone) badge.dataset.tone = tone;
    li.append(textEl('span', 'place-name', name), where, badge);
    return li;
  }

  async function renderPlaces(list) {
    const rows = list.map((p) => {
      const state = p.state === 'none' ? 'none' : !p.used ? 'unused' : p.state === 'granted' ? 'granted' : 'missing';
      return placeRow(p.name, p.label ? `${p.label}${p.moved ? ' (önceki indirme yerinin içinde)' : ''}` : '—', STATES[state], p.page);
    });
    const other = await otherLocations(list[0].handle);
    if (other.count) rows.push(placeRow('Önceki yerler', `İndirilen davaların bulunduğu ${other.count} klasör`, other.missing ? [`${other.missing} klasörde izin yok`, 'warn'] : STATES.granted, 'src/cases/cases.html'));
    els.placeList.replaceChildren(...rows);
  }

  let drawn = 0;
  async function render() {
    drawn += 1;
    const turn = drawn;
    const list = await places.list();
    const missing = places.missingOf(list);
    if (turn !== drawn) return;
    await renderPlaces(list);
    if (turn !== drawn) return;
    const rootMissing = missing.some((p) => p.key === FOLDER_KEYS.ROOT);
    els.permissionNote.hidden = !missing.length;
    els.permissionText.textContent = rootMissing
      ? `Klasörlere yazma izni yenilenmelidir (${missing.map((p) => p.name).join(', ')}). İzin yenilenmeden indirme başlatılmaz.`
      : `Klasörlere yazma izni yenilenmelidir (${missing.map((p) => p.name).join(', ')}).`;
    els.renewBtn.hidden = !missing.length;
    // The permission is what is missing: its button comes first, not the choice of another folder
    els.renewBtn.className = 'btn btn-primary';
    els.pickBtn.className = missing.length ? 'btn btn-secondary' : 'btn btn-primary';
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
      els.resetBtn.hidden = consent;
      els.pickBtn.textContent = 'Klasör seç';
      return;
    }
    els.whyCard.hidden = true;
    els.currentText.textContent = `Seçilen klasör: ${rec.handle.name}`;
    // After the button is shown: a hidden one cannot take the focus
    if (rootMissing && new URLSearchParams(location.search).get('renew') === '1') {
      els.statusText.textContent = '';
      els.renewBtn.focus();
    }
    els.resetBtn.hidden = false;
    els.pickBtn.textContent = 'Başka klasör seç';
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
    // The writer document it opens keeps the granted access in use while downloads run
    await places.announce();
    els.statusText.textContent = `Evraklar bundan sonra “${handle.name}” klasörüne kaydedilecek. ${places.persistentOffered()
      ? '“Her ziyarette izin ver” daha önce seçilmediyse Chrome yeniden açıldığında izin bir kez daha sorulur; o soruda seçilirse bir daha sorulmaz.'
      : 'Bu Chrome sürümünde izin, Chrome her açıldığında yeniden sorulur; Chrome 122 ya da sonrasına güncellenirse kalıcı izin verilebilir.'}`;
    await render();
  });

  els.renewBtn.addEventListener('click', async () => {
    showError('');
    els.statusText.textContent = '';
    els.renewBtn.disabled = true;
    let rootWas;
    let res;
    try {
      rootWas = (await places.list())[0];
      res = await places.renewAll();
    } finally {
      els.renewBtn.disabled = false;
    }
    if (res.missing.some((p) => p.key === FOLDER_KEYS.ROOT)) {
      showError('İzin verilmedi. Evraklar indirme yerine yazılamaz; başka bir klasör seçilebilir veya Chrome indirme klasörüne dönülebilir.');
    } else if (res.missing.length && !res.given) showError(places.renewedText(res));
    else els.statusText.textContent = `${places.renewedText(res)}${rootWas.handle && rootWas.state !== 'granted' ? ' İndirme, başlatıldığı sayfadan yeniden başlatılabilir.' : ''}`;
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
    chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === MSG.FOLDERS_CHANGED) render().catch(() => {}); });
    // Another page may have chosen a folder or turned one off meanwhile
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') render().catch(() => {}); });
  })();
})();
