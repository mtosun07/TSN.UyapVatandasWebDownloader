/**
 * Ayarlar page: the download settings by category (ui/settings-form.js), the way to the watch
 * settings, and the appearance (ui/theme.js: design and mode). Everything is stored as it is
 * changed; the UYAP tabs follow the stored settings by themselves.
 *
 * A run or a queue under way goes on with its own settings: what shapes its files is shown locked,
 * as in the popup and on the queue page (the run state is asked of the UYAP tabs, the queue's is in
 * the session storage).
 */
(function initKatipSettingsPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG, RUN_STATUS } = ns;
  const cq = ns.caseQueue;
  const { FOLDER_KEYS, loadFolderRecord, folderPermission } = ns.folderStore;
  const PORTAL = ns.portal.definitions.ADDRESS;

  const $ = (id) => document.getElementById(id);
  const CATEGORIES = ['indirme', 'klasor', 'donusturme', 'takip', 'hatirlatici', 'gorunum', 'portal', 'yedekleme', 'gelismis'];

  function showError(text) {
    globalThis.UyapDownloader.notify.result($('globalError'), text, 'error', { away: true });
  }

  /* ---------- categories ---------- */

  function selectCategory(cat, focus = false) {
    const id = CATEGORIES.includes(cat) ? cat : 'indirme';
    for (const tab of document.querySelectorAll('#catTabs [role="tab"]')) {
      const on = tab.dataset.cat === id;
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    }
    for (const sec of document.querySelectorAll('.set-section')) sec.hidden = sec.dataset.cat !== id;
    if (location.hash !== `#${id}`) history.replaceState(null, '', `#${id}`);
  }

  const tabs = Array.from(document.querySelectorAll('#catTabs [role="tab"]'));
  for (const tab of tabs) tab.addEventListener('click', () => selectCategory(tab.dataset.cat));
  $('catTabs').addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    selectCategory(tabs[(next + tabs.length) % tabs.length].dataset.cat, true);
  });
  window.addEventListener('hashchange', () => selectCategory(location.hash.slice(1)));

  /* ---------- download settings ---------- */

  /** The chosen download folder must be accessible (the click is the required user gesture). */
  async function ensureLocationAccess() {
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
    if (!rec || !rec.handle) return true;
    let permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    if (permission !== 'granted') permission = await folderPermission(rec.handle, true).catch(() => 'denied');
    if (permission !== 'granted') throw new Error('Seçilen indirme klasörüne yazma izni verilmedi.');
    await ns.folderPlaces.announce();
    return true;
  }

  chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === MSG.FOLDERS_CHANGED) settingsForm.refreshLocation().catch(() => {}); });
  const settingsForm = ns.settingsForm.createSettingsForm($('settingsForm'), {
    layout: 'settings',
    openFolderPage: (renew) => chrome.tabs.create({ url: chrome.runtime.getURL(`src/folder/folder.html${renew ? '?renew=1' : ''}`) }),
    renewLocation: async () => {
      try {
        await ensureLocationAccess();
        showError('');
      } catch (err) {
        showError((err && err.message) || String(err));
      }
      await settingsForm.refreshLocation();
    }
  });
  // The tabs carry the category; the form's sections are shown one at a time.
  selectCategory(location.hash.slice(1));

  /* ---------- lock while a run or a queue goes on ---------- */

  async function runOfTabs() {
    const tabs = await chrome.tabs.query({ url: PORTAL.TAB_PATTERN }).catch(() => []);
    // Of several tabs the one at work counts, then a paused one
    let paused = null;
    for (const t of tabs) {
      const resp = await Promise.race([
        chrome.tabs.sendMessage(t.id, { type: MSG.PORTAL_SESSION }).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 2000))
      ]);
      // The content script answers { ok, state: { runStatus, runSettings, … } }.
      const st = resp && resp.ok ? resp.state : null;
      if (st && [RUN_STATUS.RUNNING, RUN_STATUS.SCANNING, RUN_STATUS.AWAITING_DECISION].includes(st.runStatus)) return st;
      if (st && st.runStatus === RUN_STATUS.PAUSED) paused = paused || st;
    }
    return paused;
  }

  let locking = null;
  async function renderLock() {
    const got = await chrome.storage.session.get(cq.QUEUE_KEY).catch(() => ({}));
    const queue = got && got[cq.QUEUE_KEY];
    const note = $('lockNotice');
    if (cq.isActive(queue)) {
      settingsForm.setLock({ shape: true, pace: true, page: true, settings: queue.settings });
      note.textContent = 'Dava kuyruğu, başlatıldığı ayarlarla sürüyor. Ayarlar kuyruk bittikten ya da durdurulduktan sonra değiştirilebilir.';
      note.hidden = false;
      return;
    }
    const run = await runOfTabs();
    const status = run ? run.runStatus : RUN_STATUS.IDLE;
    const working = [RUN_STATUS.RUNNING, RUN_STATUS.SCANNING, RUN_STATUS.AWAITING_DECISION].includes(status);
    const paused = status === RUN_STATUS.PAUSED;
    settingsForm.setLock({ shape: working || paused, pace: working, settings: working || paused ? run.runSettings : null });
    note.textContent = paused
      ? 'İndirme duraklatıldığı için indirme yeri, klasör yapısı, dönüştürme ve birleşik PDF ayarları değiştirilemez; indirme bu ayarlarla sürer. Yalnızca “Aynı anda” ve “Bekleme” değiştirilebilir. Bu ayarları değiştirmek için indirme durdurulmalı, ardından “Kalanları indir” kullanılmalıdır.'
      : working
        ? 'UYAP sekmesinde bir indirme sürüyor; ayarlar, indirme bittikten ya da durdurulduktan sonra değiştirilebilir.'
        : '';
    note.hidden = !note.textContent;
  }
  const refreshLock = () => {
    if (!locking) locking = renderLock().catch(() => {}).finally(() => { locking = null; });
    return locking;
  };
  settingsForm.ready.then(refreshLock);
  // Shown at once, not only when the page is come back to
  settingsForm.refreshLocation();
  chrome.storage.session.onChanged.addListener((changes) => { if (changes[cq.QUEUE_KEY]) refreshLock(); });
  setInterval(() => { if (document.visibilityState === 'visible') refreshLock(); }, 4000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { refreshLock(); settingsForm.refreshLocation(); } });

  /* ---------- watch ---------- */

  $('watchSettingsBtn').addEventListener('click', () => {
    location.assign(`${chrome.runtime.getURL(ns.shell.PAGES.watch.path)}#ayarlar`);
  });
  $('reminderSettingsBtn').addEventListener('click', () => {
    location.assign(`${chrome.runtime.getURL(ns.shell.PAGES.reminders.path)}#ayarlar`);
  });
  $('backupPageBtn').addEventListener('click', () => {
    location.assign(chrome.runtime.getURL(ns.shell.PAGES.backup.path));
  });

  const radios = (name) => Array.from(document.querySelectorAll(`input[name="${name}"]`));

  /* ---------- Kâtip in the portal ---------- */

  const pa = ns.portalAdditions;
  const PORTAL_KEY = ns.STORAGE_KEYS.PORTAL_ADDITIONS;
  $('portalAddText').textContent = pa.TEXTS.ADD_HINT;
  $('portalNoneText').textContent = pa.TEXTS.NONE_HINT;
  const screenBoxes = new Map();
  for (const sc of pa.SCREENS) {
    const label = document.createElement('label');
    label.className = 'check portal-screen';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = sc.id;
    const text = document.createElement('span');
    const name = document.createElement('span');
    name.className = 'portal-screen-name';
    name.textContent = sc.label;
    const desc = document.createElement('span');
    desc.className = 'portal-screen-desc';
    desc.textContent = sc.desc;
    text.append(name, desc);
    label.append(box, text);
    $('portalScreenList').append(label);
    screenBoxes.set(sc.id, box);
  }
  let portalValue = pa.normalize(null);
  function showPortal(v) {
    portalValue = pa.normalize(v);
    for (const r of radios('portalMode')) r.checked = portalValue.asked && r.value === portalValue.mode;
    const on = portalValue.mode === pa.MODES.ADD;
    $('portalScreens').disabled = !on;
    for (const [id, box] of screenBoxes) box.checked = portalValue.screens[id];
  }
  async function savePortal(next) {
    try {
      await chrome.storage.local.set({ [PORTAL_KEY]: next });
      showPortal(next);
    } catch (err) {
      showError(`Portal seçimi kaydedilemedi: ${(err && err.message) || err}`);
    }
  }
  chrome.storage.local.get(PORTAL_KEY).then((got) => showPortal(got && got[PORTAL_KEY])).catch(() => showPortal(null));
  for (const r of radios('portalMode')) r.addEventListener('change', () => { if (r.checked) savePortal(pa.choose(portalValue, r.value)); });
  for (const [id, box] of screenBoxes) box.addEventListener('change', () => savePortal(pa.setScreen(portalValue, id, box.checked)));

  /* ---------- appearance ---------- */

  const theme = ns.theme;
  function showLook(v) {
    const look = theme.normalize(v);
    for (const r of radios('design')) r.checked = r.value === look.design;
    for (const r of radios('mode')) r.checked = r.value === look.mode;
  }
  theme.load().then(showLook).catch(() => showLook(theme.DEFAULT));
  const saveLook = () => {
    const design = (radios('design').find((r) => r.checked) || {}).value;
    const mode = (radios('mode').find((r) => r.checked) || {}).value;
    theme.save({ design, mode }).catch((err) => showError(`Görünüm kaydedilemedi: ${(err && err.message) || err}`));
  };
  for (const r of [...radios('design'), ...radios('mode')]) r.addEventListener('change', saveLook);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[theme.STORAGE_KEY]) showLook(changes[theme.STORAGE_KEY].newValue);
    if (area === 'local' && changes[PORTAL_KEY]) showPortal(changes[PORTAL_KEY].newValue);
  });
})();
