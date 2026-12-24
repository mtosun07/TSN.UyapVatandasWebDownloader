/**
 * Dosya gizliliği: the list of Dosya Gizliliği Kaldırma, read from the portal in a logged-in UYAP
 * tab (MSG.HIDE_JOB_START 'read'; the rows are kept in the session memory only), and showing chosen
 * cases again ('unhide'); hiding cases chosen from the list of cases of this browser session ('hide';
 * the same list as on the watch page, read again here with MSG.WATCH_CHECK_NOW). Each work is agreed
 * to here and the portal's questions are answered with the user's consent.
 */
(function initKatipHiddenPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG } = ns;
  const $ = (id) => document.getElementById(id);
  const els = {};
  for (const id of ['errorBox', 'statusBox', 'readBtn', 'readText', 'tableBox', 'tableToggle', 'allChk', 'rows', 'emptyText', 'unhideBtn',
    'hiddenTable', 'hiddenFilters', 'hiddenSearch', 'hiddenUnit', 'hiddenType', 'hiddenShown',
    'listBtn', 'listText', 'hideBox', 'hideTable', 'hideFilters', 'hideSearch', 'hideKind', 'hideCourt', 'hideType', 'hideStatus', 'hideAllChk', 'hideRows', 'hideShown', 'hideBtn']) els[id] = $(id);
  const show = (el, on) => { el.hidden = !on; };
  // fromPortal: the rows chosen on the portal's list (“Seçilenleri gizle…”), shown and ticked here
  const state = { info: null, watch: null, picked: new Set(), shown: [], toHide: new Set(), shownHide: [], busy: false, signature: '', fromPortal: [], listShown: false };
  const fmt = (n) => Number(n || 0).toLocaleString('tr-TR');
  const typeNames = (ns.portal && ns.portal.definitions && ns.portal.definitions.QUERY.TYPE_NAMES) || {};
  const typeName = (key) => typeNames[key] || `Yargı türü ${key}`;
  const { dateKey, noKey, statusGroup, sorted, sortByHeadings, linkFilters, wordsIn } = ns.tableTools;
  // The order the portal gave until a heading is pressed; kept only while the page is open
  const hiddenSort = { key: '', dir: 1 };
  const hideSort = { key: '', dir: 1 };
  function sortValue(r, key) {
    if (key === 'kind') return typeName(r.key);
    if (key === 'no') return noKey(r.no);
    if (key === 'opened') return dateKey(r.opened);
    return String(r[key] || '');
  }
  /** How many are shown, and how many of the chosen are not: those are worked on too. */
  function shownLine(all, shown, away) {
    return `${shown === all ? `${fmt(all)} dava gösteriliyor.` : `${fmt(all)} davadan ${fmt(shown)} dava gösteriliyor.`}${away ? ` Seçilenlerden ${fmt(away)} dava süzgeç nedeniyle görünmüyor.` : ''}`;
  }
  // Written only when it changes: a screen reader tells each writing
  const tell = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  let noticeOfPage = null;
  const pageNotice = () => (noticeOfPage = noticeOfPage || ns.createWatchNotice());
  // The portal may list one case in two rows that differ only in the opening date: each row is its own.
  const dateOf = (r) => String(r.opened || '').split(' ')[0];
  const keyOf = (r) => `${r.unit}|${r.no}|${r.type}|${r.opened || ''}`;
  const labelOf = (r) => [r.no, r.unit, r.type, dateOf(r) ? `açılış ${dateOf(r)}` : ''].filter(Boolean).join(' - ');

  function showError(text) {
    ns.notify.result(els.errorBox, text, 'error', { away: true });
  }

  async function send(message, failText) {
    const resp = await chrome.runtime.sendMessage(message).catch(() => null);
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || failText);
    return resp;
  }

  function tellQueued(resp) {
    if (resp.queued) ns.notify.show({ tone: 'info', key: 'sira', text: resp.queued.text });
  }

  async function run(button, fn) {
    if (state.busy) return;
    state.busy = true;
    if (button) button.disabled = true;
    showError('');
    try {
      await fn();
    } catch (err) {
      showError((err && err.message) || String(err));
    } finally {
      state.busy = false;
      // The buttons are set again from the state of the work (render), even when it cannot be asked.
      await refresh(true).catch(() => render());
    }
  }

  const running = () => Boolean(state.info && state.info.job && state.info.job.state === 'running');
  // A check of the watch or a reading of the list of cases goes on in the UYAP tab
  const checking = () => Boolean(state.watch && state.watch.run);

  // ---------- Hiding: the cases of the list as last read ----------

  /** The rows of the list of cases that can be hidden: not Danıştay (Dosya Gizleme has no Danıştay). */
  function hideableRows() {
    const rows = (state.watch && state.watch.caseRows) || { byType: {} };
    const all = [];
    for (const [key, t] of Object.entries(rows.byType || {})) {
      if (key === 'danistay') continue;
      for (const r of t.rows || []) if (r && r.h && r.no && r.court) all.push({ ...r, key });
    }
    for (const r of state.fromPortal) if (!all.some((x) => x.h === r.h)) all.push(r);
    return all;
  }
  const hideLabel = (r) => `${[r.no, r.court, r.type].filter(Boolean).join(' - ')} (${typeName(r.key)})`;

  function renderHideList() {
    const w = state.watch || {};
    const noTab = !w.portalTabId;
    const all = hideableRows();
    const had = Boolean(w.caseList);
    // Rows chosen on the portal's own list may be here before Kâtip has read a list
    const taken = had && Number(w.caseList.at) > 0 ? `Son alınış: ${new Date(w.caseList.at).toLocaleString('tr-TR')}` : '';
    els.listBtn.textContent = all.length ? 'Listeyi yenile' : 'Dava listesini al';
    // (Another work in the UYAP tab: what is asked for here waits in the line.)
    els.listBtn.disabled = noTab || checking();
    els.listText.textContent = checking()
      ? 'UYAP sekmesinde dava listesi alınıyor ya da takip denetimi sürüyor; bitince liste burada görünür.'
      : noTab ? 'Açık bir UYAP sekmesi yok: Kâtip portalı açmaz; portala kendiniz giriş yapın.'
        : all.length ? taken || 'Portalda seçilen davalar gösteriliyor.'
          : had ? 'Dava listesinin satırları bu bilgisayarda yok; liste yeniden alınmalıdır.' : '';
    show(els.hideBox, all.length > 0);
    for (const h of [...state.toHide]) if (!all.some((r) => r.h === h)) state.toHide.delete(h);
    const chosen = linkFilters([
      { select: els.hideKind, of: (r) => r.key, label: typeName },
      { select: els.hideCourt, of: (r) => r.court, under: [els.hideKind] },
      { select: els.hideType, of: (r) => r.type, under: [els.hideKind, els.hideCourt] },
      { select: els.hideStatus, of: (r) => statusGroup(r.status), under: [els.hideKind, els.hideCourt, els.hideType] }
    ], all, { keep: true });
    const found = wordsIn(els.hideSearch.value);
    const shown = sorted(all.filter((r) => chosen(r) && found([typeName(r.key), r.court, r.no, r.type, r.status])), hideSort, sortValue, (r) => r.no);
    state.shownHide = shown;
    const cell = (text) => {
      const td = document.createElement('td');
      td.textContent = text || '';
      return td;
    };
    els.hideRows.replaceChildren(...shown.map((r) => {
      const tr = document.createElement('tr');
      const pick = document.createElement('td');
      pick.className = 'pick';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = state.toHide.has(r.h);
      box.setAttribute('aria-label', `${hideLabel(r)}: seç`);
      box.addEventListener('change', () => {
        if (box.checked) state.toHide.add(r.h);
        else state.toHide.delete(r.h);
        updateHidePicked();
      });
      pick.append(box);
      tr.append(pick, cell(typeName(r.key)), cell(r.court), cell(r.no), cell(r.type), cell(r.status));
      return tr;
    }));
    updateHidePicked();
  }

  function updateHidePicked() {
    const all = hideableRows();
    const n = all.filter((r) => state.toHide.has(r.h)).length;
    const seen = state.shownHide.filter((r) => state.toHide.has(r.h)).length;
    tell(els.hideShown, shownLine(all.length, state.shownHide.length, n - seen));
    els.hideAllChk.checked = state.shownHide.length > 0 && seen === state.shownHide.length;
    els.hideAllChk.indeterminate = seen > 0 && seen < state.shownHide.length;
    els.hideBtn.disabled = n === 0 || !(state.watch && state.watch.portalTabId);
    els.hideBtn.textContent = n ? `Seçilenleri gizle (${fmt(n)})…` : 'Seçilenleri gizle…';
  }

  function render() {
    const info = state.info || {};
    const job = info.job;
    // The last work: reading the list or showing cases again
    if (job) {
      const what = job.kind === 'read' ? 'Gizli dava dosyaları listesi' : job.kind === 'hide' ? 'Dava dosyası gizleme' : 'Gizliliği kaldırma';
      let text;
      if (job.state === 'running') {
        text = job.kind === 'read'
          ? 'Gizli dava dosyaları listesi UYAP sekmesinde okunuyor; bu sırada portalda işlem yapılmamalıdır.'
          : job.consent === 'yes'
            ? `${what} sürüyor (${Math.min(job.done + 1, job.total)} / ${job.total}): portalın soruları onayınızla “Onayla” ile yanıtlanıyor.`
            : `${what}: portalın onay sorusu bekleniyor.`;
      } else if (job.kind === 'read') {
        const r = job.results[0];
        text = job.state === 'done' && r && r.outcome === 'done' ? `${what} okundu.` : `${what} okunamadı${(r && r.error) || job.error ? ` (${(r && r.error) || job.error})` : ''}.`;
      } else {
        text = [`${what} ${job.state === 'failed' ? `yarıda kaldı${job.error ? ` (${job.error})` : ''}` : 'bitti'}:`, ...job.results.map((r) => r.text)].join('\n');
      }
      tell(els.statusBox, text);
      els.statusBox.dataset.tone = job.state === 'running' || (job.state === 'done' && job.results.every((r) => r.outcome === 'done')) ? 'info' : 'warn';
      show(els.statusBox, true);
    } else {
      show(els.statusBox, false);
    }
    const noTab = !info.portalTabId;
    els.readBtn.disabled = (running() && state.info.job.kind === 'read') || noTab;
    els.readText.textContent = noTab ? 'Açık bir UYAP sekmesi yok: Kâtip portalı açmaz; portala kendiniz giriş yapın.' : info.hidden ? `Son okuma: ${new Date(info.hidden.at).toLocaleString('tr-TR')}` : '';

    renderHideList();
    const rows = info.hidden ? info.hidden.rows : null;
    // The list is closed until it is asked for: a glance at the page does not show what is hidden
    show(els.tableToggle, Boolean(rows));
    els.tableToggle.textContent = state.listShown ? 'Listeyi gizle' : `Listeyi göster (${fmt(rows ? rows.length : 0)})`;
    els.tableToggle.setAttribute('aria-expanded', String(state.listShown));
    show(els.tableBox, Boolean(rows) && state.listShown);
    if (!rows) return;
    for (const k of [...state.picked]) if (!rows.some((r) => keyOf(r) === k)) state.picked.delete(k);
    const chosen = linkFilters([
      { select: els.hiddenUnit, of: (r) => r.unit },
      { select: els.hiddenType, of: (r) => r.type, under: [els.hiddenUnit] }
    ], rows, { keep: true });
    const found = wordsIn(els.hiddenSearch.value);
    const shown = sorted(rows.filter((r) => chosen(r) && found([r.unit, r.no, r.type, dateOf(r)])), hiddenSort, sortValue, (r) => r.no);
    state.shown = shown;
    show(els.hiddenFilters, rows.length > 0);
    show(els.emptyText, rows.length === 0);
    const cell = (text) => {
      const td = document.createElement('td');
      td.textContent = text || '';
      return td;
    };
    els.rows.replaceChildren(...shown.map((r) => {
      const tr = document.createElement('tr');
      const pick = document.createElement('td');
      pick.className = 'pick';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = state.picked.has(keyOf(r));
      box.setAttribute('aria-label', `${labelOf(r)}: seç`);
      box.addEventListener('change', () => {
        if (box.checked) state.picked.add(keyOf(r));
        else state.picked.delete(keyOf(r));
        updatePicked();
      });
      pick.append(box);
      tr.append(pick, cell(r.unit), cell(r.no), cell(r.type), cell(dateOf(r)));
      return tr;
    }));
    updatePicked();
  }

  function updatePicked() {
    const rows = (state.info && state.info.hidden && state.info.hidden.rows) || [];
    const n = rows.filter((r) => state.picked.has(keyOf(r))).length;
    const seen = state.shown.filter((r) => state.picked.has(keyOf(r))).length;
    tell(els.hiddenShown, shownLine(rows.length, state.shown.length, n - seen));
    els.allChk.checked = state.shown.length > 0 && seen === state.shown.length;
    els.allChk.indeterminate = seen > 0 && seen < state.shown.length;
    els.unhideBtn.disabled = n === 0 || !(state.info && state.info.portalTabId);
    els.unhideBtn.textContent = n ? `Seçilenlerin gizliliğini kaldır (${n})…` : 'Seçilenlerin gizliliğini kaldır…';
  }

  async function refresh(force = false) {
    const resp = await chrome.runtime.sendMessage({ type: MSG.HIDE_JOB_GET }).catch(() => null);
    if (resp && resp.ok) state.info = resp;
    const watch = await chrome.runtime.sendMessage({ type: MSG.GET_WATCH, rows: true }).catch(() => null);
    if (watch && watch.ok) state.watch = { caseRows: watch.caseRows, caseList: watch.caseList, run: watch.run, portalTabId: watch.portalTabId };
    const signature = JSON.stringify([state.info, state.watch]);
    if (force || signature !== state.signature) {
      state.signature = signature;
      render();
    }
  }

  els.tableToggle.addEventListener('click', () => {
    state.listShown = !state.listShown;
    render();
  });
  els.readBtn.addEventListener('click', () => run(els.readBtn, async () => {
    tellQueued(await send({ type: MSG.HIDE_JOB_START, kind: 'read', items: [] }, 'Liste okunamadı.'));
    // Asked for on this page: shown when it is in
    state.listShown = true;
  }));
  els.allChk.addEventListener('change', () => {
    for (const r of state.shown) {
      if (els.allChk.checked) state.picked.add(keyOf(r));
      else state.picked.delete(keyOf(r));
    }
    render();
  });
  els.unhideBtn.addEventListener('click', () => run(els.unhideBtn, async () => {
    const rows = ((state.info && state.info.hidden && state.info.hidden.rows) || []).filter((r) => state.picked.has(keyOf(r)));
    if (!rows.length) return;
    const items = rows.map((r) => ({ no: r.no, unit: r.unit, type: r.type, opened: r.opened || '' }));
    const agreed = await ns.startHideWork('unhide', items, rows.map(labelOf));
    if (agreed) for (const r of items) state.picked.delete(keyOf(r));
  }));

  els.listBtn.addEventListener('click', () => run(els.listBtn, async () => {
    if (!(await ns.pageRefreshUi.beforeLongRun(pageNotice()).catch(() => false))) return;
    tellQueued(await send({ type: MSG.WATCH_CHECK_NOW, list: 'only' }, 'Dava listesi alınamadı.'));
  }));
  for (const [form, draw] of [[els.hiddenFilters, render], [els.hideFilters, renderHideList]]) {
    form.addEventListener('input', () => draw());
    // Enter in the search box must not send the form: the page would load again and lose the choice
    form.addEventListener('submit', (event) => event.preventDefault());
  }
  sortByHeadings(els.hiddenTable, hiddenSort, render);
  sortByHeadings(els.hideTable, hideSort, renderHideList);
  els.hideAllChk.addEventListener('change', () => {
    for (const r of state.shownHide) {
      if (els.hideAllChk.checked) state.toHide.add(r.h);
      else state.toHide.delete(r.h);
    }
    renderHideList();
  });
  els.hideBtn.addEventListener('click', () => run(els.hideBtn, async () => {
    const rows = hideableRows().filter((r) => state.toHide.has(r.h));
    if (!rows.length) return;
    const items = rows.map((r) => ({ h: r.h, key: r.key, no: r.no, court: r.court, type: r.type, opened: r.opened || '' }));
    const agreed = await ns.startHideWork('hide', items, rows.map(hideLabel));
    if (agreed) for (const it of items) state.toHide.delete(it.h);
  }));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && (changes.katip_gizleme_isi || changes.katip_gizli_dosyalar || changes.katip_dava_listesi_satirlari || changes.katip_takip_denetimi)) refresh();
  });
  refresh(true).catch((err) => showError((err && err.message) || String(err)));
  setInterval(refresh, 3000);

  // “Seçilenleri gizle…” of the portal's list: those rows are shown here, ticked; hiding still
  // asks as it always does (startHideWork)
  if (ns.shell && ns.shell.takePortalDraft) {
    ns.shell.takePortalDraft('hidden', (d) => {
      state.fromPortal = (d.rows || []).map((r) => ({ ...r }));
      for (const r of state.fromPortal) state.toHide.add(r.h);
      // They are seen whatever was filtered before
      for (const el of [els.hideSearch, els.hideKind, els.hideCourt, els.hideType, els.hideStatus]) el.value = '';
      renderHideList();
      els.hideBox.scrollIntoView({ block: 'start' });
    });
  }
})();
