/**
 * Queue page (?tabId=<UYAP tab>): cases are chosen from the result list on the UYAP tab
 * (MSG.READ_CASE_LIST) — several queries may be read one after another — and downloaded one after
 * another by that tab (MSG.QUEUE_START). The queue's record is kept by the background in the
 * session memory and holds no case name; the names shown here live in this page only and come back
 * when the list is read again.
 */
(function initKatipQueuePage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG, RUN_STATUS, STORAGE_KEYS, AGREEMENT_REQUIRED_MESSAGE, isAgreementAccepted, readAgreementRecord } = ns;
  const cq = ns.caseQueue;
  const { QUEUE_STATE, CASE_STATUS, PAUSE } = cq;
  const { FOLDER_KEYS, loadFolderRecord, folderPermission } = ns.folderStore;
  const PORTAL = ns.portal.definitions.ADDRESS;

  const $ = (id) => document.getElementById(id);
  const els = {};
  for (const id of [
    'globalError', 'queueBlock', 'queueStatus', 'queueMeter', 'queueFill', 'queueSummary', 'queueNotice',
    'nowBlock', 'nowTitle', 'nowCount', 'nowMeter', 'nowFill', 'nowStats', 'queueNow', 'nowLog', 'nowLogList', 'logBtn',
    'resumeBtn', 'skipFailingBtn', 'retryBtn', 'pauseBtn', 'skipBtn', 'deferBtn', 'stopBtn', 'clearBtn', 'queueList',
    'pickBlock', 'allBtn', 'kindList', 'savedNote', 'listSummary', 'listWarn', 'picker', 'q', 'fCourt', 'fType', 'fRole', 'fStatus', 'fNever',
    'shownText', 'selectShown', 'unselectShown', 'caseList', 'orderBlock', 'orderList', 'otherBlock', 'otherList', 'clashNote',
    'bar', 'selectedText', 'startBtn', 'watchBtn', 'settingsBlock', 'settingsText', 'settingsNote'
  ]) els[id] = $(id);

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);
  const norm = (t) => String(t || '').normalize('NFC').toLocaleLowerCase('tr-TR');

  const state = {
    tabId: null,
    queue: null,
    tabState: null,
    tabSeenAt: Date.now(),
    names: new Map(), // hash → row of the list, or { title } learned from the open case
    reports: new Map(), // hash → { failed, notes } of a finished case
    list: null, // the list read last: { rows, queryIndex }
    queries: [],
    picked: new Map(), // hash → { row, q }
    rowViews: [],
    known: {}, // hash → time of the case's last finished download on this browser
    busy: false,
    queueSignature: '',
    logSignature: ''
  };

  const show = (el, on) => { el.hidden = !on; };

  function showError(text) {
    els.globalError.textContent = text || '';
    show(els.globalError, Boolean(text));
    if (text) els.globalError.scrollIntoView({ block: 'nearest' });
  }

  function formatDay(ms) {
    return ms ? new Date(ms).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
  }

  // ---------- The UYAP tab ----------

  async function portalTab() {
    // A queue under way is bound to its tab; otherwise the tab this page was opened from comes first.
    const queueTab = state.queue && state.queue.tabId;
    const ids = (cq.isActive(state.queue) ? [queueTab, state.tabId] : [state.tabId, queueTab]).filter((x) => Number.isInteger(x));
    for (const id of ids) {
      const tab = await chrome.tabs.get(id).catch(() => null);
      if (tab && String(tab.url || '').startsWith(`${PORTAL.ORIGIN}/`)) return tab;
    }
    const tabs = await chrome.tabs.query({ url: PORTAL.TAB_PATTERN }).catch(() => []);
    // The one looked at last
    return tabs.sort((x, y) => Number(y.active) - Number(x.active) || (y.lastAccessed || 0) - (x.lastAccessed || 0))[0] || null;
  }

  async function sendToTab(type, payload = {}) {
    const tab = await portalTab();
    if (!tab) throw new Error('UYAP Vatandaş Portal sekmesi bulunamadı. Portal açılıp giriş yapıldıktan sonra yeniden denenmelidir.');
    state.tabId = tab.id;
    const ready = await chrome.runtime.sendMessage({ type: MSG.ENSURE_CONTENT_READY, tabId: tab.id, tabUrl: tab.url }).catch(() => null);
    if (ready && ready.ok === false) throw new Error(ready.message || ready.error || 'UYAP sekmesiyle bağlantı kurulamadı.');
    const resp = await chrome.tabs.sendMessage(tab.id, { type, ...payload });
    if (!resp) throw new Error('UYAP sekmesinden yanıt alınamadı.');
    if (!resp.ok) throw new Error(resp.error || 'UYAP sekmesinde işlem başarısız oldu.');
    return resp.state;
  }

  const queueAction = (action) => chrome.runtime.sendMessage({ type: MSG.QUEUE_ACTION, action });

  /** The chosen download folder must be accessible (the click is the required user gesture). */
  async function ensureLocationAccess() {
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
    if (!rec || !rec.handle) return true;
    let permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    if (permission !== 'granted') permission = await folderPermission(rec.handle, true).catch(() => 'denied');
    if (permission !== 'granted') {
      throw new Error('Seçilen indirme klasörüne yazma izni verilmedi. İzin, bu sayfadaki İndirme ayarları › İndirme yeri › “İzni yenile” ile de verilebilir.');
    }
    await chrome.runtime.sendMessage({ type: MSG.ENSURE_WRITER }).catch(() => null);
    return true;
  }

  const settingsForm = ns.settingsForm.createSettingsForm($('settingsForm'), {
    layout: 'page',
    onChange: () => renderSettings(),
    onLocation: () => renderSettings(),
    openFolderPage: () => chrome.tabs.create({ url: chrome.runtime.getURL('src/folder/folder.html') }),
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

  /**
   * The line of the closed block and the note in it. A queue under way goes on with the settings it
   * was started with: they are shown, and cannot be changed.
   */
  function renderSettings() {
    const q = state.queue;
    const active = cq.isActive(q);
    settingsForm.setLock(active ? { shape: true, pace: true, page: true, settings: q.settings } : {});
    const stored = settingsForm.stored();
    const used = active ? q.settings : stored;
    if (!used) return;
    const loc = settingsForm.location();
    els.settingsText.textContent = ns.settingsForm.describeSettings(used, loc.folder ? `“${loc.folder}”` : loc.consent ? 'Chrome indirme klasörü' : 'seçilmedi');
    els.settingsText.dataset.tone = !loc.folder && !loc.consent ? 'warn' : '';
    // What is left of a stopped queue, or tried again, is downloaded with the queue's own settings.
    const left = q && !active && q.settings && q.cases.some((c) => c.status === CASE_STATUS.WAITING || c.status === CASE_STATUS.DECISION || c.status === CASE_STATUS.FAILED || c.status === CASE_STATUS.PARTIAL);
    const differs = left && Object.keys(ns.settingsForm.changedSettings(ns.sanitizeSettings(q.settings), stored)).length > 0;
    els.settingsNote.textContent = active
      ? 'Kuyruk, başlatıldığı bu ayarlarla sürer. Ayarlar, kuyruk bittikten ya da durdurulduktan sonra değiştirilebilir.'
      : `Bu ayarlar Ayarlar sayfasındakilerle aynıdır; birinde yapılan değişiklik diğerinde de geçerli olur.${differs ? ' Yukarıdaki kuyruğun kalan davaları ise kuyruğun başlatıldığı önceki ayarlarla indirilir; yeni ayarların geçerli olması için bu davalar listeden yeniden seçilmelidir.' : ''}`;
  }

  async function run(button, fn) {
    if (state.busy) return;
    state.busy = true;
    button.disabled = true;
    showError('');
    try {
      await fn();
    } catch (err) {
      showError((err && err.message) || String(err));
    } finally {
      state.busy = false;
      button.disabled = false;
      await refresh();
      showListRead();
    }
  }

  // ---------- Choosing cases ----------

  /** The list of cases read last in this browser session: every yargı türü with its query. */
  /** The list of cases of this browser session; kinds: only those (just read), else every kind read. */
  async function readSavedList(kinds = null, allRead = false) {
    const resp = await chrome.runtime.sendMessage({ type: MSG.GET_WATCH, rows: true }).catch(() => null);
    const byType = (resp && resp.caseRows && resp.caseRows.byType) || {};
    // Danıştay has no query of its own kind: each row has that of its dairesi.
    const kindsRead = Object.entries(byType).filter(([key, t]) => t && Array.isArray(t.rows) && (t.query || t.rows.some((r) => r.query)) && (!kinds || kinds.includes(key)));
    if (!kindsRead.length) {
      throw new Error('Dava listesi alınamadı ya da listede dava yok; ayrıntılar işlem kaydında.');
    }
    const rows = [];
    const more = [];
    let at = 0; // of the kind read longest ago: the list is as old as its oldest part
    const queryIndex = (query) => {
      const signature = JSON.stringify(query);
      const q = state.queries.findIndex((x) => JSON.stringify(x) === signature);
      return q < 0 ? state.queries.push(query) - 1 : q;
    };
    for (const [key, t] of kindsRead) {
      for (const r of t.rows) {
        const query = r.query || t.query;
        if (!query) continue;
        // The case as the portal titles it (Danıştay: “<daire> <no>”)
        const title = key === 'danistay' ? [r.court, r.no].filter(Boolean).join(' ') : [r.no, r.court, r.type].filter(Boolean).join(' - ');
        rows.push({ ...r, key, title, folder: ns.formatCaseFolderName({ title }), q: queryIndex(query) });
      }
      if (t.more) more.push(key);
      at = at ? Math.min(at, Number(t.at) || at) : Number(t.at) || 0;
    }
    state.list = { rows, queryIndex: -1 };
    for (const row of rows) {
      state.names.set(row.h, row);
      if (state.picked.has(row.h)) state.picked.set(row.h, { row, q: row.q });
    }
    const closed = rows.filter((r) => r.closed).length;
    const allKinds = [...Object.keys(typeNames).filter((k) => /^\d+$/.test(k)), 'danistay'];
    const which = !kinds && (allRead || allKinds.every((k) => byType[k])) ? 'bütün yargı türleri' : kindsRead.map(([k]) => typeNames[k] || k).join(', ');
    els.listSummary.textContent = `Dava listesi (${which}; ${new Date(at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}): ${fmt(rows.length - closed)} açık, ${fmt(closed)} kapalı dava.`;
    show(els.listSummary, true);
    const names = (ns.portal && ns.portal.definitions && ns.portal.definitions.QUERY.TYPE_NAMES) || {};
    const warn = more.length ? `${more.map((k) => names[k] || `Yargı türü ${k}`).join(', ')}: ${ns.LIST_LIMIT_WARNING}` : '';
    els.listWarn.textContent = warn;
    show(els.listWarn, Boolean(warn));
    fillFilters();
    buildList();
    show(els.picker, true);
  }

  /** The kinds ticked for “Tüm davaları listele”: every one is all kinds (also those the portal adds). */
  function renderKinds() {
    const keys = [...Object.keys(typeNames).filter((k) => /^\d+$/.test(k)), 'danistay'];
    els.kindList.replaceChildren(...keys.map((key) => {
      const label = document.createElement('label');
      label.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = key;
      box.checked = true;
      box.addEventListener('change', () => {
        // At least one stays ticked.
        if (![...els.kindList.querySelectorAll('input')].some((x) => x.checked)) box.checked = true;
      });
      const text = document.createElement('span');
      text.textContent = typeNames[key] || key;
      label.append(box, text);
      return label;
    }));
  }

  function chosenKinds() {
    const boxes = [...els.kindList.querySelectorAll('input')];
    const keys = boxes.filter((x) => x.checked).map((x) => x.value);
    return keys.length === boxes.length ? null : keys;
  }

  /** “Kapalı ( 17.11.2026 … )” → “Kapalı”: the detail in brackets is left to the row. */
  const statusGroup = (text) => String(text || '').replace(/\s*\(.*$/, '').trim() || 'Belirtilmemiş';

  function fillSelect(select, values) {
    const before = select.value;
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
    const opts = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'tr', { numeric: true }));
    select.replaceChildren(new Option('Tümü', ''), ...opts.map(([v, n]) => new Option(`${v} (${fmt(n)})`, v)));
    select.value = counts.has(before) ? before : '';
  }

  function fillFilters() {
    const rows = state.list.rows;
    fillSelect(els.fCourt, rows.map((r) => r.court));
    fillSelect(els.fType, rows.map((r) => r.type || 'Belirtilmemiş'));
    fillSelect(els.fRole, rows.map((r) => r.role || 'Belirtilmemiş'));
    fillSelect(els.fStatus, rows.map((r) => statusGroup(r.status)));
  }

  const typeNames = (ns.portal && ns.portal.definitions && ns.portal.definitions.QUERY.TYPE_NAMES) || {};
  /** The yargı türü of a row: its kind in the list of cases, else that of the query it was read from. */
  function kindOf(row, q) {
    const key = row.key || ns.caseWatch.typeKeyOf(state.queries[q]);
    return key ? typeNames[key] || `Yargı türü ${key}` : '';
  }

  function caseRow(row, q) {
    const tr = document.createElement('tr');
    const pick = document.createElement('td');
    pick.className = 'pick';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = state.picked.has(row.h);
    box.setAttribute('aria-label', `${row.title || row.no}: seç`);
    box.addEventListener('change', () => {
      if (box.checked) state.picked.set(row.h, { row, q });
      else state.picked.delete(row.h);
      syncPicked();
    });
    pick.append(box);
    // A click anywhere on the row chooses it, as the label did.
    tr.addEventListener('click', (e) => {
      if (e.target === box) return;
      box.checked = !box.checked;
      box.dispatchEvent(new Event('change'));
    });
    const cell = (text, cls) => {
      const td = document.createElement('td');
      td.textContent = text || '';
      if (cls) td.className = cls;
      return td;
    };
    const at = state.known[row.h];
    const last = cell(at ? formatDay(at) : '', 'num');
    if (at) last.title = 'Bu tarayıcıda tamamlanan son indirme ya da eşitleme';
    const status = cell(row.status);
    status.dataset.closed = String(Boolean(row.closed || /^kapal/i.test(String(row.status || ''))));
    tr.append(pick, cell(kindOf(row, q)), cell(row.court), cell(row.no, 'num'), cell(row.type), cell(row.opened ? row.opened.split(' ')[0] : '', 'num'), status, cell(row.role), last);
    return { el: tr, box, row, q, kind: kindOf(row, q) };
  }

  // Sorting by a column of the table
  const listSort = { key: '', dir: 1 };
  const dateKey = (t) => {
    const m = String(t || '').match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
    return m ? `${m[3]}${m[2].padStart(2, '0')}${m[1].padStart(2, '0')}` : '';
  };
  const noKey = (t) => {
    const m = String(t || '').match(/(\d{4})\s*\/\s*(\d+)/);
    return m ? `${m[1]}${m[2].padStart(9, '0')}` : String(t || '');
  };
  const collator = new Intl.Collator('tr-TR', { numeric: true, sensitivity: 'base' });
  function sortValue(v, key) {
    switch (key) {
      case 'kind': return v.kind;
      case 'no': return noKey(v.row.no);
      case 'opened': return dateKey(v.row.opened);
      case 'last': return String(state.known[v.row.h] || 0).padStart(15, '0');
      default: return String(v.row[key] || '');
    }
  }
  function sortRows() {
    if (listSort.key) {
      state.rowViews.sort((x, y) => listSort.dir * collator.compare(sortValue(x, listSort.key), sortValue(y, listSort.key)) || collator.compare(noKey(x.row.no), noKey(y.row.no)));
    }
    for (const th of document.querySelectorAll('#caseListTable thead th')) {
      const btn = th.querySelector('.sort');
      if (btn && btn.dataset.sort === listSort.key) th.setAttribute('aria-sort', listSort.dir > 0 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    }
    els.caseList.replaceChildren(...state.rowViews.map((v) => v.el));
  }

  function buildList() {
    state.rowViews = state.list.rows.map((row) => caseRow(row, Number.isInteger(row.q) ? row.q : state.list.queryIndex));
    sortRows();
    applyFilter();
    syncPicked();
  }

  function applyFilter() {
    const text = norm(els.q.value.trim());
    let shown = 0;
    for (const v of state.rowViews) {
      const r = v.row;
      const ok = (!text || norm(r.title).includes(text)) &&
        (!els.fCourt.value || r.court === els.fCourt.value) &&
        (!els.fType.value || (r.type || 'Belirtilmemiş') === els.fType.value) &&
        (!els.fRole.value || (r.role || 'Belirtilmemiş') === els.fRole.value) &&
        (!els.fStatus.value || statusGroup(r.status) === els.fStatus.value) &&
        (!els.fNever.checked || !state.known[r.h]);
      v.el.hidden = !ok;
      if (ok) shown += 1;
    }
    els.shownText.textContent = `${fmt(shown)} / ${fmt(state.rowViews.length)} dava gösteriliyor`;
  }

  /** The check boxes, the cases chosen in earlier lists, clashes and the bar follow the choice. */
  /**
   * A row that can be put elsewhere among the rows of keys: dragged, or moved with Alt+↑ / Alt+↓
   * while it has the focus. onOrder(keys) gets the new order; the list is drawn again from it, and
   * the moved row keeps the focus.
   */
  let dragKey = '';
  let focusKey = '';
  function sortable(el, key, keys, onOrder) {
    el.dataset.movable = 'true';
    el.dataset.key = key;
    el.draggable = true;
    el.tabIndex = 0;
    el.title = 'Sürükleyerek ya da Alt+↑ / Alt+↓ ile sıralanır';
    const moveTo = (to) => {
      const from = keys.indexOf(key);
      if (from < 0 || to < 0 || to >= keys.length || to === from) return;
      const next = keys.filter((k) => k !== key);
      next.splice(to, 0, key);
      focusKey = key;
      onOrder(next);
    };
    el.addEventListener('keydown', (e) => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      moveTo(keys.indexOf(key) + (e.key === 'ArrowUp' ? -1 : 1));
    });
    el.addEventListener('dragstart', (e) => {
      dragKey = key;
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    el.addEventListener('dragend', () => { dragKey = ''; });
    const half = (e) => {
      const r = el.getBoundingClientRect();
      return e.clientY > r.top + r.height / 2 ? 'after' : 'before';
    };
    el.addEventListener('dragover', (e) => {
      if (!dragKey || dragKey === key || !keys.includes(dragKey)) return;
      e.preventDefault();
      el.dataset.drop = half(e);
    });
    el.addEventListener('dragleave', () => { delete el.dataset.drop; });
    el.addEventListener('drop', (e) => {
      delete el.dataset.drop;
      if (!dragKey || dragKey === key || !keys.includes(dragKey)) return;
      e.preventDefault();
      const moved = dragKey;
      dragKey = '';
      const next = keys.filter((k) => k !== moved);
      next.splice(next.indexOf(key) + (half(e) === 'after' ? 1 : 0), 0, moved);
      focusKey = moved;
      onOrder(next);
    });
  }

  /** After a list is drawn again: the row that was moved gets the focus back. */
  function refocus(list) {
    if (!focusKey) return;
    const el = [...list.children].find((x) => x.dataset.key === focusKey);
    focusKey = '';
    if (el) el.focus();
  }

  /** The chosen cases in the order they will be downloaded (before the queue starts). */
  function renderOrder() {
    const keys = [...state.picked.keys()];
    show(els.orderBlock, keys.length > 1);
    els.orderList.replaceChildren(...keys.map((h, i) => {
      const { row } = state.picked.get(h);
      const li = document.createElement('li');
      li.className = 'order-row';
      const no = document.createElement('span');
      no.className = 'queue-no';
      no.textContent = `${i + 1}.`;
      const name = document.createElement('span');
      name.className = 'queue-name';
      name.textContent = row.title;
      li.append(no, name);
      sortable(li, h, keys, (next) => {
        state.picked = new Map(next.map((k) => [k, state.picked.get(k)]));
        renderOrder();
      });
      return li;
    }));
    refocus(els.orderList);
  }

  function syncPicked() {
    const inList = new Set(state.rowViews.map((v) => v.row.h));
    for (const v of state.rowViews) v.box.checked = state.picked.has(v.row.h);
    const others = [...state.picked.values()].filter((p) => !inList.has(p.row.h)).map((p) => caseRow(p.row, p.q));
    els.otherList.replaceChildren(...others.map((v) => v.el));
    show(els.otherBlock, others.length > 0);

    const clashes = cq.folderClashes([...state.picked.values()].map((p) => p.row));
    const bad = new Set(clashes.flatMap((c) => c.hs));
    for (const v of [...state.rowViews, ...others]) v.el.dataset.clash = bad.has(v.row.h) ? 'true' : 'false';
    els.clashNote.textContent = clashes.length
      ? `Şu klasör adları birden çok seçili davada aynı: ${clashes.map((c) => `“${c.folder}”`).join(', ')}. Dava klasörünün adı esas no ve mahkemeden oluştuğundan bu davaların evrakları aynı klasörde karışır. Her klasör adı için yalnızca bir dava seçilmeli; diğeri, başka bir indirme klasörü seçildikten sonra ayrıca indirilmelidir.`
      : '';
    show(els.clashNote, clashes.length > 0);

    const n = state.picked.size;
    els.selectedText.textContent = n
      ? `${fmt(n)} dava seçildi${clashes.length ? '; aynı klasöre düşen davalar var (yukarıdaki uyarı)' : ''}`
      : 'Seçili dava yok';
    els.startBtn.disabled = n === 0 || clashes.length > 0;
    els.watchBtn.disabled = n === 0;
    // The choice lives in this page only: leaving it (another page of the menu) asks first.
    if (ns.shell) ns.shell.setBusy(n ? 'Seçilen davalar bu sayfadan ayrılınca kaybolur.' : '');
    renderOrder();
  }

  let noticeOfPage = null;
  async function start() {
    noticeOfPage = noticeOfPage || ns.createWatchNotice();
    if (!(await ns.pageRefreshUi.beforeLongRun(noticeOfPage).catch(() => false))) return;
    await ensureLocationAccess();
    const used = [...new Set([...state.picked.values()].map((p) => p.q))];
    const queries = used.map((i) => state.queries[i]);
    const cases = [...state.picked.entries()].map(([h, p]) => ({ h, q: used.indexOf(p.q) }));
    await sendToTab(MSG.QUEUE_START, { cases, queries });
    state.picked.clear();
    state.reports.clear();
    if (state.rowViews.length) syncPicked();
    els.queueBlock.scrollIntoView({ block: 'start' });
  }

  /**
   * The chosen cases are taken into the watch of cases: the list is kept by the background
   * and they are checked when the user says so (first at the next UYAP session start). Their titles
   * go into the session log, where the watch page finds their names.
   */
  async function watch() {
    const used = [...new Set([...state.picked.values()].map((p) => p.q))];
    const queries = used.map((i) => state.queries[i]);
    const picked = [...state.picked.entries()];
    const cases = picked.map(([h, p]) => ({ h, q: used.indexOf(p.q), no: p.row.no || '', title: p.row.title || '' }));
    const got = await chrome.storage.local.get(STORAGE_KEYS.WATCH_PREFS).catch(() => ({}));
    const prefs = ns.caseWatch.cleanPrefs(got && got[STORAGE_KEYS.WATCH_PREFS]);
    const before = await chrome.runtime.sendMessage({ type: MSG.GET_WATCH }).catch(() => null);
    const had = new Set(before && before.watch ? before.watch.cases.map((c) => c.h) : []);
    // Past MANY_CASES the load and its responsibility are told first.
    const total = had.size + cases.filter((c) => !had.has(c.h)).length;
    if (total > ns.caseWatch.MANY_CASES) {
      noticeOfPage = noticeOfPage || ns.createWatchNotice();
      const choice = await noticeOfPage.show({ title: 'Kâtip: çok sayıda dava', text: ns.caseWatch.manyCasesText(total), buttons: [{ id: 'no', label: 'Vazgeç' }, { id: 'yes', label: 'Takibe al', primary: true }] }).catch(() => 'no');
      if (choice !== 'yes') return;
    }
    const resp = await chrome.runtime.sendMessage({ type: MSG.WATCH_ACTION, action: { type: 'add', cases, queries, every: prefs.every, time: prefs.time } }).catch(() => null);
    if (!resp || !resp.ok || !resp.watch) {
      throw new Error(before && cases.every((c) => had.has(c.h)) ? 'Seçilen davalar zaten takip ediliyor.' : (resp && resp.error) || 'Davalar takibe alınamadı.');
    }
    const inList = new Set(resp.watch.cases.map((c) => c.h));
    const entries = picked.filter(([h]) => inList.has(h) && !had.has(h)).map(([, p]) => ({
      ts: Date.now(),
      level: 'info',
      text: 'Dava takibe alındı; takip süresi dolduğu için UYAP Vatandaş Portal’a girişte denetlenmesi sorulur.',
      // The title the case's hash was made from: the watch page finds the name by it.
      c: p.row.title || ''
    }));
    if (entries.length) await chrome.runtime.sendMessage({ type: MSG.APPEND_LOG, entries }).catch(() => {});
    const left = cases.length - entries.length;
    if (left > 0) showError(`${left} dava takip listesine alınmadı (zaten takip ediliyordu).`);
    const url = chrome.runtime.getURL('src/watch/watch.html');
    const open = (await chrome.tabs.query({ url: `${url}*` }).catch(() => []))[0];
    if (open) await chrome.tabs.update(open.id, { active: true });
    else await chrome.tabs.create({ url });
  }

  // ---------- The queue ----------

  const STATUS_TEXT = {
    [CASE_STATUS.WAITING]: ['Sırada', 'neutral'],
    [CASE_STATUS.RUNNING]: ['İndiriliyor', 'busy'],
    [CASE_STATUS.DECISION]: ['Seçim için sona bırakıldı', 'warn'],
    [CASE_STATUS.DONE]: ['Tamamlandı', 'ok'],
    [CASE_STATUS.PARTIAL]: ['Eksikle tamamlandı', 'error'],
    [CASE_STATUS.EMPTY]: ['Evrak yok', 'neutral'],
    [CASE_STATUS.HIDDEN]: ['Evraklar gösterilmiyor', 'warn'],
    [CASE_STATUS.FAILED]: ['İndirilemedi', 'error'],
    [CASE_STATUS.SKIPPED]: ['Atlandı', 'neutral']
  };

  function nameOf(c, i) {
    const row = state.names.get(c.h);
    if (!row) return `${fmt(i + 1)}. dava (adı bu sayfada bilinmiyor)`;
    return row.title;
  }

  /** Takes a waiting case out of the queue (or puts it at the end) and writes it into the log. */
  async function moveWaiting(type, c) {
    const resp = await queueAction({ type, h: c.h });
    if (!resp || !resp.ok) return;
    const row = state.names.get(c.h);
    const title = row ? row.title : '';
    const text = type === 'skip' ? 'Kuyrukta bekleyen dava atlandı.' : 'Kuyrukta bekleyen dava kuyruğun sonuna bırakıldı.';
    await chrome.runtime.sendMessage({ type: MSG.APPEND_LOG, entries: [{ ts: Date.now(), level: 'info', text, c: title }] }).catch(() => {});
  }

  function detailLines(c, q) {
    const out = [];
    const n = c.counts || {};
    const counts = [
      n.downloaded ? `${fmt(n.downloaded)} evrak indirildi` : '',
      n.skipped ? `${fmt(n.skipped)} evrak zaten vardı` : '',
      n.failed ? `${fmt(n.failed)} evrak indirilemedi` : '',
      n.unreadAttachments ? `${fmt(n.unreadAttachments)} evrakın ekleri portalda açılamadı` : ''
    ].filter(Boolean).join(', ');
    if (counts) out.push([`${counts}.${c.partial ? ' Dava yarım kaldı.' : ''}`, n.failed || n.unreadAttachments ? 'error' : '']);
    else if (c.partial) out.push(['Dava yarım kaldı.', '']);
    if (c.error) out.push([c.error, 'error']);
    if (c.error && c.retried && c.status === CASE_STATUS.WAITING) out.push(['Dava kuyruğun sonunda bir kez daha denenecek.', '']);
    if (n.approvals) out.push([`Otomatik işleme sınırlarını aşan ${fmt(n.approvals)} arşiv özgün hâliyle kaydedildi; klasör eşitleme sayfasından işlenebilir.`, '']);
    if (n.indexFailed) out.push(['Dava dosyası dizini yazılamadı; klasör eşitleme sayfasında ya da davanın sonraki indirmesinde yeniden oluşturulur.', 'error']);
    if (c.status === CASE_STATUS.HIDDEN) out.push(['UYAP bu davada Evrak sekmesini göstermiyor; evrakları portal üzerinden görüntülenemediği için indirilemez.', '']);
    if (c.status === CASE_STATUS.DECISION) out.push(['Bazı dosya yolları çok uzun; diğer davalar bitince nasıl kısaltılacağı eklenti penceresinde sorulacak.', '']);
    if (c.merge) out.push(c.merge.ok ? ['Dava birleşik PDF’i oluşturuldu.', ''] : [`Dava birleşik PDF’i oluşturulamadı: ${c.merge.error} Klasör eşitleme sayfasından yeniden oluşturulabilir.`, 'error']);
    else if (q.phase === 'merge' && q.current === c.h) out.push(['Dava birleşik PDF’i ayrı sekmede oluşturuluyor.', '']);
    return out;
  }

  function linkButton(text, fn) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'link';
    b.textContent = text;
    b.addEventListener('click', () => run(b, fn));
    return b;
  }

  function queueItem(c, i, q) {
    const li = document.createElement('li');
    li.className = 'queue-item';
    li.dataset.status = c.status;
    li.dataset.h = c.h;
    const no = document.createElement('span');
    no.className = 'queue-no';
    no.textContent = `${i + 1}.`;
    const name = document.createElement('span');
    name.className = 'queue-name';
    name.textContent = nameOf(c, i);
    const badge = document.createElement('span');
    badge.className = 'badge';
    const [text, tone] = STATUS_TEXT[c.status] || [c.status, 'neutral'];
    badge.textContent = text;
    badge.dataset.tone = tone;
    li.append(no, name, badge);
    for (const [line, lineTone] of detailLines(c, q)) {
      const d = document.createElement('span');
      d.className = 'queue-detail';
      if (lineTone) d.dataset.tone = lineTone;
      d.textContent = line;
      li.append(d);
    }
    const report = state.reports.get(c.h);
    // What the line above already says is not repeated.
    const lines = report && c.status !== CASE_STATUS.EMPTY && c.status !== CASE_STATUS.HIDDEN
      ? [...report.failed.map((f) => `${f.label}: ${f.error}`), ...report.notes.map((x) => x.text)].filter((t) => !c.error || !t.includes(c.error))
      : [];
    if (lines.length && c.status !== CASE_STATUS.RUNNING) {
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = `Uyarılar ve indirilemeyen evraklar (${fmt(lines.length)})`;
      const ul = document.createElement('ul');
      ul.append(...lines.map((t) => {
        const item = document.createElement('li');
        item.textContent = t;
        return item;
      }));
      details.append(summary, ul);
      li.append(details);
    }
    const links = document.createElement('div');
    links.className = 'links';
    const waiting = c.status === CASE_STATUS.WAITING || c.status === CASE_STATUS.DECISION;
    if (waiting && q.current !== c.h) {
      links.append(linkButton('Atla', () => moveWaiting('skip', c)));
      // Waiting cases are put in another order by dragging (or Alt+↑ / Alt+↓).
      const keys = q.cases.filter((x) => (x.status === CASE_STATUS.WAITING || x.status === CASE_STATUS.DECISION) && x.h !== q.current).map((x) => x.h);
      if (keys.length > 1) {
        sortable(li, c.h, keys, (next) => {
          let k = 0;
          const set = new Set(keys);
          const hs = q.cases.map((x) => (set.has(x.h) ? next[k++] : x.h));
          queueAction({ type: 'reorder', hs }).then(() => refresh());
        });
      }
    } else if ([CASE_STATUS.FAILED, CASE_STATUS.PARTIAL, CASE_STATUS.HIDDEN, CASE_STATUS.SKIPPED].includes(c.status)) {
      links.append(linkButton('Yeniden dene', () => retry([c.h])));
    }
    // A downloaded case: its index (on the extension's page; in Chrome's download folder the page
    // tells how to reach the folder). Indexes do not open by themselves in a queue.
    if (c.status === CASE_STATUS.DONE || c.status === CASE_STATUS.PARTIAL) {
      links.append(linkButton('Dizini aç', () => chrome.runtime.sendMessage({ type: MSG.OPEN_INDEX_PAGE, caseHash: c.h, active: true })));
    }
    if (links.childElementCount) li.append(links);
    return li;
  }

  async function retry(hs) {
    await ensureLocationAccess();
    await sendToTab(MSG.QUEUE_RETRY, { hs });
  }

  const retryable = (q) => q.cases.filter((c) => c.status === CASE_STATUS.FAILED || c.status === CASE_STATUS.PARTIAL).map((c) => c.h);

  /** The case under way: how far it is, what is being done now and the last lines of its log. */
  function renderNow(q, t) {
    const i = q ? q.cases.findIndex((c) => c.h === q.current) : -1;
    const on = Boolean(q) && Boolean(t) && (i >= 0 || Boolean(t.currentActionText));
    show(els.nowBlock, on);
    if (!on) return;
    els.nowTitle.textContent = i >= 0 ? nameOf(q.cases[i], i) : 'Sıradaki davaya geçiliyor';
    const p = t.progress || {};
    const processed = (p.completed || 0) + (p.skipped || 0) + (p.failed || 0);
    const total = Math.max(processed, p.total || 0);
    const pct = total ? Math.floor((processed / total) * 100) : 0;
    els.nowCount.textContent = total ? `${fmt(processed)} / ${fmt(total)} evrak · %${pct}` : '';
    els.nowFill.style.width = `${pct}%`;
    els.nowMeter.setAttribute('aria-valuenow', String(pct));
    els.nowStats.textContent = total
      ? [
        `${fmt(p.completed)} indirildi`,
        `${fmt(p.skipped)} zaten vardı`,
        `${fmt(p.failed)} indirilemedi`,
        (p.totalPages || 1) > 1 ? `sayfa ${fmt(p.currentPage || 1)} / ${fmt(p.totalPages)}` : ''
      ].filter(Boolean).join(' · ')
      : '';
    show(els.nowStats, Boolean(total));
    if (els.queueNow.textContent !== (t.currentActionText || '')) els.queueNow.textContent = t.currentActionText || '';

    const logs = Array.isArray(t.recentLogs) ? t.recentLogs : [];
    show(els.nowLog, logs.length > 0);
    const signature = `${t.logCount}|${logs.length ? logs[0].ts : 0}`;
    if (signature === state.logSignature) return;
    state.logSignature = signature;
    els.nowLogList.replaceChildren(...logs.map((entry) => {
      const li = document.createElement('li');
      li.dataset.level = entry.level || '';
      const time = document.createElement('time');
      time.textContent = new Date(entry.ts).toLocaleTimeString('tr-TR');
      li.append(time, document.createTextNode(entry.text));
      return li;
    }));
  }

  function renderQueue() {
    const q = state.queue;
    const active = cq.isActive(q);
    show(els.queueBlock, Boolean(q));
    show(els.pickBlock, !active);
    show(els.settingsBlock, true);
    renderSettings();
    show(els.bar, !active && (state.picked.size > 0 || Boolean(state.list)));
    if (!q) return;

    const sum = cq.summaryOf(q);
    const t = state.tabState;
    const waitingChoice = active && t && t.runStatus === RUN_STATUS.AWAITING_DECISION;
    const silent = q.state === QUEUE_STATE.RUNNING && Date.now() - state.tabSeenAt > 25000;
    const [text, tone] = waitingChoice ? ['Seçim bekleniyor', 'warn']
      : q.state === QUEUE_STATE.RUNNING ? ['Sürüyor', 'busy']
        : q.state === QUEUE_STATE.PAUSED ? [q.pauseReason === PAUSE.SESSION ? 'Oturum sona erdi' : 'Duraklatıldı', q.pauseReason === PAUSE.SESSION ? 'error' : 'warn']
          : q.state === QUEUE_STATE.STOPPED ? ['Durduruldu', 'warn']
            : [sum.failed + sum.partial ? 'Bitti, eksik kalan dava var' : 'Bitti', sum.failed + sum.partial ? 'error' : 'ok'];
    els.queueStatus.textContent = text;
    els.queueStatus.dataset.tone = tone;
    const pct = sum.total ? Math.floor((sum.finished / sum.total) * 100) : 0;
    els.queueFill.style.width = `${pct}%`;
    els.queueMeter.setAttribute('aria-valuenow', String(pct));
    els.queueSummary.textContent = [
      `${fmt(sum.finished)} / ${fmt(sum.total)} dava bitti`,
      sum.done ? `${fmt(sum.done)} tamamlandı` : '',
      sum.empty ? `${fmt(sum.empty)} davada evrak yok` : '',
      sum.hidden ? `${fmt(sum.hidden)} davanın evrakları UYAP’ta gösterilmiyor` : '',
      sum.partial ? `${fmt(sum.partial)} davada indirilemeyen evrak var` : '',
      sum.failed ? `${fmt(sum.failed)} dava indirilemedi` : '',
      sum.skipped ? `${fmt(sum.skipped)} dava atlandı` : '',
      // Started by the watch of cases (“Yenileri indir”)
      q.onlyNew ? 'yalnızca son indirmeden bu yana eklenen evraklar indirilir' : ''
    ].filter(Boolean).join(' · ');

    renderNow(active ? q : null, t);

    const notice = waitingChoice
      ? (t.preCheck
        ? `Kuyruk bu davada bekliyor. ${t.preCheck.text}\n\nSeçim UYAP sekmesindeki soru kartından ya da UYAP sekmesi etkinken eklenti penceresinden yapılır.`
        : 'Bazı dosya yolları çok uzun; nasıl kısaltılacağı UYAP sekmesi etkinken eklenti penceresinden seçilmelidir.')
      : silent
        ? 'UYAP sekmesinden yanıt alınamıyor. Oturum sona ermiş ya da portal yanıt vermiyor olabilir; UYAP sekmesine bakılmalıdır. Yeniden giriş yapılınca kuyruk kendiliğinden ya da “Devam et” ile sürer.'
        : q.state === QUEUE_STATE.PAUSED ? (q.pauseText || (q.pauseReason === PAUSE.USER ? 'Kuyruk duraklatıldı.' : '')) : '';
    els.queueNotice.textContent = notice;
    show(els.queueNotice, Boolean(notice));

    const running = q.state === QUEUE_STATE.RUNNING;
    const paused = q.state === QUEUE_STATE.PAUSED;
    const onCase = Boolean(q.current) && q.phase !== 'merge' && cq.findCase(q, q.current)?.status === CASE_STATUS.RUNNING;
    show(els.resumeBtn, paused || silent || (q.state === QUEUE_STATE.STOPPED && sum.waiting > 0));
    els.resumeBtn.textContent = q.state === QUEUE_STATE.STOPPED
      ? `Kalan ${fmt(sum.waiting)} davayla sürdür`
      : (paused && q.pauseReason === PAUSE.SESSION ? 'Giriş yaptım, devam et' : 'Devam et');
    // The run of the case paused for error pages: it may go on without stopping for them.
    show(els.skipFailingBtn, active && Boolean(t) && t.runStatus === RUN_STATUS.PAUSED && ['ERROR_STREAK', 'SESSION_MAYBE'].includes(t.pauseReason));
    show(els.pauseBtn, running && !waitingChoice);
    show(els.skipBtn, active && onCase);
    show(els.deferBtn, active && onCase && sum.waiting > 1);
    show(els.stopBtn, active);
    const again = active ? [] : retryable(q);
    show(els.retryBtn, again.length > 0);
    // A stopped queue goes on as a whole: its waiting cases are downloaded too
    els.retryBtn.textContent = sum.waiting > 0 && !active
      ? `Eksik kalan ${fmt(again.length)} davayı yeniden dene (bekleyen ${fmt(sum.waiting)} dava da indirilir)`
      : `Eksik kalan ${fmt(again.length)} davayı yeniden dene`;
    show(els.clearBtn, !active);

    // The list is drawn again only when something in it changed (open details stay open).
    const signature = JSON.stringify([q.id, q.current, q.phase, q.state, q.cases, [...state.reports.keys()], q.cases.map((c) => state.names.has(c.h))]);
    if (signature === state.queueSignature) return;
    state.queueSignature = signature;
    const open = new Set([...els.queueList.querySelectorAll('details[open]')].map((d) => d.closest('li').dataset.h));
    els.queueList.replaceChildren(...q.cases.map((c, i) => queueItem(c, i, q)));
    refocus(els.queueList);
    for (const li of els.queueList.children) if (open.has(li.dataset.h)) li.querySelector('details')?.setAttribute('open', '');
  }

  // ---------- Refresh ----------

  async function refresh() {
    const resp = await chrome.runtime.sendMessage({ type: MSG.GET_QUEUE }).catch(() => null);
    const wasActive = cq.isActive(state.queue);
    if (resp && resp.ok) state.queue = resp.queue;
    const q = state.queue;
    if (wasActive && !cq.isActive(q) && state.list) {
      // What was downloaded meanwhile is not “never downloaded” any more
      await readKnown();
      buildList();
    }
    if (cq.isActive(q) && Number.isInteger(q.tabId)) {
      const answer = await chrome.tabs.sendMessage(q.tabId, { type: MSG.GET_STATE }).catch(() => null);
      if (answer && answer.ok && answer.state) {
        state.tabState = answer.state;
        state.tabSeenAt = Date.now();
        const title = answer.state.caseInfo && answer.state.caseInfo.title;
        if (title && q.current && answer.state.caseHash === q.current && !state.names.has(q.current)) state.names.set(q.current, { title });
      }
    } else {
      state.tabState = null;
      state.tabSeenAt = Date.now();
    }
    renderQueue();
  }

  /** When each case was last downloaded on this browser (for “hiç indirilmemiş davalar”). */
  async function readKnown() {
    const resp = await chrome.runtime.sendMessage({ type: MSG.GET_KNOWN_TIMES }).catch(() => null);
    state.known = (resp && resp.ok && resp.times) || {};
  }

  // ---------- Wiring ----------

  // “Tüm davaları listele”: the list of cases is read in the UYAP tab, of the kinds ticked (the watch
  // page's list is updated with it); when it is in, it is shown here.
  let savedWaiting = false;
  // Read, but the page was busy with another request at that moment: shown when it ends (run)
  let listRead = false;
  function showListRead() {
    if (!listRead || state.busy) return;
    listRead = false;
    run(els.allBtn, async () => {
      await readKnown();
      await readSavedList(state.listKinds || null, !state.listKinds);
    });
  }
  els.allBtn.addEventListener('click', () => run(els.allBtn, async () => {
    noticeOfPage = noticeOfPage || ns.createWatchNotice();
    if (!(await ns.pageRefreshUi.beforeLongRun(noticeOfPage).catch(() => false))) return;
    const kinds = chosenKinds();
    const resp = await chrome.runtime.sendMessage({ type: MSG.WATCH_CHECK_NOW, list: 'only', ...(kinds ? { types: kinds } : {}) }).catch(() => null);
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'Dava listesi alınamadı.');
    savedWaiting = true;
    state.listKinds = kinds;
    els.allBtn.disabled = true;
    els.savedNote.textContent = 'Dava listesi UYAP sekmesinde alınıyor; her yargı türü için bir sorgu yapılır. Bu sırada o sekmede işlem yapılmamalıdır. Bitince burada gösterilir.';
    show(els.savedNote, true);
  }).then(() => { if (savedWaiting) els.allBtn.disabled = true; }));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (!savedWaiting || area !== 'session' || !changes[ns.caseWatch.RUN_KEY] || changes[ns.caseWatch.RUN_KEY].newValue) return;
    // The check is over: the list read is shown.
    savedWaiting = false;
    show(els.savedNote, false);
    listRead = true;
    showListRead();
  });
  for (const btn of document.querySelectorAll('#caseListTable .sort')) {
    btn.addEventListener('click', () => {
      listSort.dir = listSort.key === btn.dataset.sort ? -listSort.dir : 1;
      listSort.key = btn.dataset.sort;
      sortRows();
    });
  }
  for (const el of [els.q, els.fCourt, els.fType, els.fRole, els.fStatus, els.fNever]) {
    el.addEventListener('input', applyFilter);
    el.addEventListener('change', applyFilter);
  }
  // Enter in the search box must not send the form: the page would load again and lose the choice.
  $('filters').addEventListener('submit', (event) => event.preventDefault());
  els.selectShown.addEventListener('click', () => {
    for (const v of state.rowViews) if (!v.el.hidden) state.picked.set(v.row.h, { row: v.row, q: v.q });
    syncPicked();
  });
  els.unselectShown.addEventListener('click', () => {
    for (const v of state.rowViews) if (!v.el.hidden) state.picked.delete(v.row.h);
    syncPicked();
  });
  els.startBtn.addEventListener('click', () => run(els.startBtn, start).then(() => { if (state.list) syncPicked(); }));
  els.watchBtn.addEventListener('click', () => run(els.watchBtn, watch).then(() => { if (state.list) syncPicked(); }));

  els.pauseBtn.addEventListener('click', () => run(els.pauseBtn, async () => {
    const st = await sendToTab(MSG.PAUSE_BATCH).catch(() => null);
    // The page is being reloaded for the next case: the queue itself is paused.
    if (!st || st.runStatus !== RUN_STATUS.PAUSED) await queueAction({ type: 'pause', reason: PAUSE.USER, text: '' });
  }));
  els.resumeBtn.addEventListener('click', () => run(els.resumeBtn, async () => {
    await ensureLocationAccess();
    state.tabSeenAt = Date.now();
    await sendToTab(MSG.QUEUE_RESUME);
  }));
  els.stopBtn.addEventListener('click', () => run(els.stopBtn, async () => {
    await sendToTab(MSG.STOP_BATCH).catch(() => null);
    const resp = await chrome.runtime.sendMessage({ type: MSG.GET_QUEUE }).catch(() => null);
    if (resp && cq.isActive(resp.queue)) await queueAction({ type: 'stop' });
  }));
  els.skipFailingBtn.addEventListener('click', () => run(els.skipFailingBtn, async () => {
    await ensureLocationAccess();
    state.tabSeenAt = Date.now();
    await sendToTab(MSG.RESUME_BATCH, { skipFailing: true });
  }));
  els.skipBtn.addEventListener('click', () => run(els.skipBtn, () => sendToTab(MSG.QUEUE_LEAVE_CASE, { how: 'skip' })));
  els.deferBtn.addEventListener('click', () => run(els.deferBtn, () => sendToTab(MSG.QUEUE_LEAVE_CASE, { how: 'defer' })));
  els.retryBtn.addEventListener('click', () => run(els.retryBtn, () => retry(retryable(state.queue))));
  els.clearBtn.addEventListener('click', () => run(els.clearBtn, async () => {
    await queueAction({ type: 'clear' });
    state.reports.clear();
  }));

  els.logBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/log/log.html') });
  });

  chrome.runtime.onMessage.addListener((msg, sender) => {
    // The UYAP tab tells every step as it happens; nothing waits for the next refresh.
    if (msg && msg.type === MSG.STATE_PUSH && msg.state) {
      if (cq.isActive(state.queue) && sender && sender.tab && sender.tab.id === state.queue.tabId) {
        state.tabState = msg.state;
        state.tabSeenAt = Date.now();
        renderQueue();
      }
      return false;
    }
    // “Birden çok dava indir…” pressed on a UYAP tab while this page was already open
    if (msg && msg.type === MSG.QUEUE_PAGE_TAB && Number.isInteger(msg.tabId)) {
      state.tabId = msg.tabId;
      return false;
    }
    if (!msg || msg.type !== MSG.QUEUE_CASE_REPORT || typeof msg.h !== 'string') return false;
    if (msg.title && !state.names.has(msg.h)) state.names.set(msg.h, { title: String(msg.title) });
    state.reports.set(msg.h, { failed: Array.isArray(msg.failed) ? msg.failed : [], notes: Array.isArray(msg.notes) ? msg.notes : [] });
    return false;
  });

  async function init() {
    if (!isAgreementAccepted(await readAgreementRecord())) {
      showError(AGREEMENT_REQUIRED_MESSAGE);
      return;
    }
    const tabId = Number.parseInt(new URLSearchParams(window.location.search).get('tabId') || '', 10);
    if (Number.isInteger(tabId) && tabId > 0) state.tabId = tabId;
    await settingsForm.ready;
    await settingsForm.refreshLocation();
    await readKnown();
    await refresh();
    renderKinds();
    // A list of cases read in this browser session is shown at once (with when it was read).
    if (!cq.isActive(state.queue)) await readSavedList().catch(() => {});
    setInterval(refresh, 1500);
    // Chrome slows the timers of a hidden page: a change of the record is shown at once, and the
    // page is up to date the moment it is looked at.
    chrome.storage.session.onChanged.addListener((changes) => { if (changes[cq.QUEUE_KEY]) refresh(); });
    // Back from the “İndirme yeri” page: the place may have changed.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      settingsForm.refreshLocation();
      refresh();
    });
    chrome.storage.local.onChanged.addListener((changes) => { if (changes[STORAGE_KEYS.SETTINGS]) renderSettings(); });
  }

  init().catch((err) => showError(`Sayfa hazırlanamadı: ${(err && err.message) || err}`));
})();
