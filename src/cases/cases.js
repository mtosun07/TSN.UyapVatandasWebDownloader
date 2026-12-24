/*
 * Downloaded cases page: the encrypted record of downloaded cases (kept by the background),
 * with the state of each case's folder read from the chosen folder (read only): the index can be
 * opened, the folder or its index is missing, the folder needs its permission renewed, or the case
 * is in Chrome's download folder (which the extension cannot read). A case's download history can be
 * removed from here; its folder and files are never touched.
 */
(function initCasesPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG } = ns;
  const { loadLocation, folderPermission } = ns.folderStore;

  const $ = (id) => document.getElementById(id);
  const els = {
    errorBox: $('errorBox'),
    infoBox: $('infoBox'),
    searchInput: $('searchInput'),
    stateSel: $('stateSel'),
    shownText: $('shownText'),
    allChk: $('allChk'),
    rows: $('rows'),
    emptyText: $('emptyText'),
    removeBtn: $('removeBtn'),
    reloadBtn: $('reloadBtn'),
    confirmBox: $('confirmBox'),
    confirmText: $('confirmText'),
    confirmList: $('confirmList'),
    confirmYesBtn: $('confirmYesBtn'),
    confirmNoBtn: $('confirmNoBtn'),
    statTotal: $('statTotal'),
    statOk: $('statOk'),
    statProblem: $('statProblem'),
    statDownloads: $('statDownloads')
  };

  const PROBLEMS = ['noIndex', 'noFolder', 'permission', 'noLocation'];

  const STATE_TEXT = {
    checking: 'Denetleniyor…',
    ok: 'Dizin var',
    noIndex: 'Dizin dosyası bulunamadı',
    noFolder: 'Klasör bulunamadı',
    permission: 'Klasör izni gerekiyor',
    noLocation: 'Yer bilinmiyor',
    downloads: 'Chrome indirme klasörü'
  };

  const page = { cases: [], states: new Map(), picked: new Set(), sortKey: 'at', sortDir: -1, noteCounts: {} };

  function notice(el, text) {
    globalThis.UyapDownloader.notify.result(el, text, el === els.errorBox ? 'error' : 'info', { away: true, kept: false });
  }

  const when = (at) => (at ? new Date(at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' }) : '');

  function placeOf(c) {
    if (!c.loc) return 'Bilinmiyor';
    if (c.loc.kind === 'downloads') return `Chrome indirme klasörü${c.root ? ` › ${c.root}` : ''}`;
    return c.loc.name || 'Seçilen klasör';
  }

  /** The state of a case's folder (read only; a permission is never asked for here). */
  async function stateOf(c) {
    if (!c.loc) return 'noLocation';
    if (c.loc.kind === 'downloads') return 'downloads';
    const loc = await loadLocation(c.loc.id).catch(() => null);
    if (!loc) return 'noLocation';
    const permission = await folderPermission(loc.handle, false).catch(() => 'denied');
    if (permission !== 'granted') return 'permission';
    let dir;
    try {
      dir = c.loc.inCase ? loc.handle : await loc.handle.getDirectoryHandle(c.folder);
    } catch {
      return 'noFolder';
    }
    try {
      await dir.getFileHandle('dizin.html');
      return 'ok';
    } catch {
      return 'noIndex';
    }
  }

  async function checkAll() {
    for (const c of page.cases) page.states.set(c.h, 'checking');
    render();
    await Promise.all(page.cases.map(async (c) => {
      page.states.set(c.h, await stateOf(c).catch(() => 'noFolder'));
    }));
    render();
  }

  async function load() {
    notice(els.errorBox, '');
    const resp = await chrome.runtime.sendMessage({ type: MSG.CASES_LIST }).catch(() => null);
    if (!resp || !resp.ok) {
      notice(els.errorBox, (resp && resp.error) || 'İndirilen davalar kaydı okunamadı.');
      page.cases = [];
      render();
      return;
    }
    page.cases = resp.cases || [];
    const known = new Set(page.cases.map((c) => c.h));
    for (const h of [...page.picked]) if (!known.has(h)) page.picked.delete(h);
    await checkAll();
  }

  function sortValue(c, key) {
    if (key === 'at') return c.at || 0;
    if (key === 'title') return c.title || '';
    if (key === 'folder') return c.folder || '';
    if (key === 'place') return placeOf(c);
    if (key === 'state') return STATE_TEXT[page.states.get(c.h)] || '';
    return '';
  }

  function visible() {
    const q = els.searchInput.value.trim().toLocaleLowerCase('tr-TR');
    const st = els.stateSel.value;
    return page.cases.filter((c) => {
      const s = page.states.get(c.h);
      if (st === 'ok' && s !== 'ok') return false;
      if (st === 'downloads' && s !== 'downloads') return false;
      if (st === 'problem' && !PROBLEMS.includes(s)) return false;
      if (!q) return true;
      return [c.title, c.folder, placeOf(c)].join(' ').toLocaleLowerCase('tr-TR').includes(q);
    }).sort((a, b) => {
      const x = sortValue(a, page.sortKey);
      const y = sortValue(b, page.sortKey);
      const r = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'tr-TR', { numeric: true });
      return r * page.sortDir;
    });
  }

  function button(text, onClick, extra = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `btn btn-secondary btn-sm ${extra}`.trim();
    b.textContent = text;
    b.addEventListener('click', onClick);
    return b;
  }

  function actionsOf(c, s) {
    const out = [];
    if (s === 'ok') out.push(button('Dizini aç', () => openIndex(c)));
    if (s === 'permission') out.push(button('İzin ver', () => grant(c)));
    if (s === 'downloads') out.push(button('Klasörü göster', () => showFolder(c)));
    if (['noIndex', 'noFolder', 'noLocation', 'ok'].includes(s)) out.push(button('Eşitle', (e) => syncCase(c, e.currentTarget), s === 'ok' ? 'btn-quiet' : ''));
    if (['noFolder', 'noLocation'].includes(s)) out.push(button('İndirme geçmişini sil', () => askRemove([c.h]), 'btn-danger-text'));
    return out;
  }

  function render() {
    const list = visible();
    els.rows.textContent = '';
    for (const c of list) {
      const s = page.states.get(c.h) || 'checking';
      const tr = document.createElement('tr');
      const pick = document.createElement('td');
      pick.className = 'pick';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = page.picked.has(c.h);
      chk.setAttribute('aria-label', 'Seç');
      chk.addEventListener('change', () => {
        if (chk.checked) page.picked.add(c.h);
        else page.picked.delete(c.h);
        syncButtons();
      });
      pick.append(chk);
      const cell = (text, cls = '') => {
        const td = document.createElement('td');
        if (cls) td.className = cls;
        td.textContent = text;
        return td;
      };
      const state = cell('', '');
      const span = document.createElement('span');
      span.className = 'badge state';
      span.dataset.tone = s === 'ok' ? 'ok' : (PROBLEMS.includes(s) ? 'warn' : '');
      span.textContent = STATE_TEXT[s] || '';
      state.append(span);
      const act = document.createElement('td');
      const box = document.createElement('div');
      box.className = 'row-actions';
      box.append(...actionsOf(c, s));
      act.className = 'row-actions';
      act.append(box);
      const title = cell(c.title || '—', 'title');
      if (c.watched) {
        const tag = document.createElement('span');
        tag.className = 'badge watched';
        tag.dataset.tone = 'accent';
        tag.textContent = 'Takipte';
        title.append(' ', tag);
      }
      // Notes of the case: how many, and a new one (on the Notlar page)
      if (ns.notesUi) title.append(' ', ns.notesUi.caseNoteTools(c.h, page.noteCounts[c.h] || 0, c.title));
      tr.append(pick, title, cell(c.folder || '', 'folder'), cell(when(c.at), 'when num'), cell(placeOf(c), 'place'), state, act);
      els.rows.append(tr);
    }
    els.emptyText.hidden = page.cases.length > 0;
    drawStats();
    els.shownText.textContent = page.cases.length ? `${list.length} / ${page.cases.length} dava gösteriliyor.` : '';
    for (const th of document.querySelectorAll('th')) {
      const b = th.querySelector('.sort');
      if (!b) continue;
      if (b.dataset.sort === page.sortKey) th.setAttribute('aria-sort', page.sortDir > 0 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    }
    els.allChk.checked = list.length > 0 && list.every((c) => page.picked.has(c.h));
    syncButtons();
  }

  /** The summary strip: how many cases, and how many of them in each state. */
  function drawStats() {
    const all = page.cases.map((c) => page.states.get(c.h));
    const checking = all.some((s) => !s || s === 'checking');
    const count = (test) => (checking ? '…' : String(all.filter(test).length));
    els.statTotal.textContent = String(page.cases.length);
    els.statOk.textContent = count((s) => s === 'ok');
    els.statProblem.textContent = count((s) => PROBLEMS.includes(s));
    els.statDownloads.textContent = count((s) => s === 'downloads');
  }

  function syncButtons() {
    els.removeBtn.disabled = page.picked.size === 0;
    els.removeBtn.textContent = page.picked.size ? `Seçilenlerin indirme geçmişini sil (${page.picked.size})` : 'Seçilenlerin indirme geçmişini sil';
  }

  function openIndex(c) {
    chrome.runtime.sendMessage({ type: MSG.OPEN_INDEX_PAGE, caseHash: c.h, active: true }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === MSG.FOLDERS_CHANGED && [...page.states.values()].includes('permission')) checkAll().catch(() => {});
  });

  async function grant(c) {
    const loc = await loadLocation(c.loc.id).catch(() => null);
    if (!loc) return;
    if (await folderPermission(loc.handle, true).catch(() => 'denied') === 'granted') await ns.folderPlaces.announce();
    await checkAll();
  }

  async function showFolder(c) {
    if (c.indexId) {
      const found = await chrome.downloads.search({ id: c.indexId }).catch(() => []);
      if (found && found[0] && found[0].exists !== false) {
        chrome.downloads.show(c.indexId);
        return;
      }
    }
    chrome.downloads.showDefaultFolder();
    notice(els.infoBox, 'Davanın dizin dosyası Chrome’un indirme listesinde bulunamadı; Chrome indirme klasörü açıldı.');
  }

  async function syncCase(c, btn) {
    notice(els.errorBox, '');
    notice(els.infoBox, `${c.title || c.folder}: dava UYAP sekmesinde açılıyor; açılınca klasör eşitleme sayfası gelir…`);
    if (btn) btn.disabled = true;
    // Followed before it is asked for: how it ended may be written before the answer comes
    const before = page.syncing;
    page.syncing = c;
    const resp = await chrome.runtime.sendMessage({ type: MSG.CASE_OPEN_FOR_SYNC, caseHash: c.h }).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
    if (btn) btn.disabled = false;
    if (!resp || !resp.ok) {
      if (page.syncing === c) page.syncing = before && before !== c ? before : null;
      notice(els.infoBox, '');
      notice(els.errorBox, (resp && resp.error) || 'Dava açılamadı.');
      return;
    }
    // It has ended already: what the listener below wrote stays
    if (page.syncing !== c) return;
    if (resp.queued) {
      notice(els.infoBox, `${c.title || c.folder}: ${resp.queued.text} Dava açılınca klasör eşitleme sayfası yeni sekmede gelir.`);
      return;
    }
    notice(els.infoBox, `${c.title || c.folder}: dava UYAP sekmesinde açılıyor (portal sayfayı yenileyebilir); açılınca klasör eşitleme sayfası yeni sekmede gelir.`);
  }

  // How the opening for a folder sync ended (kept by the background in the session memory)
  chrome.storage.onChanged.addListener((changes, area) => {
    const ch = area === 'session' ? changes.katip_esitleme_acilisi : null;
    const rec = ch && ch.newValue;
    if (!rec || !page.syncing || rec.caseHash !== page.syncing.h) return;
    const name = page.syncing.title || page.syncing.folder;
    if (rec.state === 'done') {
      notice(els.infoBox, `${name}: dava UYAP sekmesinde açıldı; klasör eşitleme sayfası yeni sekmede.`);
      page.syncing = null;
    } else if (rec.state === 'failed') {
      notice(els.infoBox, '');
      notice(els.errorBox, `${name}: ${rec.error || 'dava açılamadı.'}`);
      page.syncing = null;
    }
  });

  function askRemove(hs) {
    const chosen = page.cases.filter((c) => hs.includes(c.h));
    if (!chosen.length) return;
    page.removing = chosen.map((c) => c.h);
    const watched = chosen.filter((c) => c.watched).length;
    els.confirmText.textContent = `${chosen.length} davanın indirme geçmişi silinecek: bu listedeki kaydı, hangi evrakların indirildiği bilgisi ve son indirmeden bu yana yeni evrakları bulmaya yarayan liste. ` +
      'Dava klasörleri ve içindeki dosyalar silinmez. Geçmişi silinen dava yeniden indirilirken, seçilen klasörde dava klasörü varsa indirme başlamadan klasör taranır.' +
      (watched ? `\n${watched} dava takipte olduğu için yeni evrakları bulmaya yarayan listesi korunur.` : '');
    els.confirmList.textContent = '';
    for (const c of chosen.slice(0, 50)) {
      const li = document.createElement('li');
      li.textContent = c.title || c.folder;
      els.confirmList.append(li);
    }
    if (chosen.length > 50) {
      const li = document.createElement('li');
      li.textContent = `… ve ${chosen.length - 50} dava daha`;
      els.confirmList.append(li);
    }
    els.confirmBox.hidden = false;
    els.confirmBox.scrollIntoView({ block: 'nearest' });
  }

  els.confirmYesBtn.addEventListener('click', async () => {
    const hs = page.removing || [];
    els.confirmBox.hidden = true;
    const resp = await chrome.runtime.sendMessage({ type: MSG.CASES_REMOVE, hs }).catch(() => null);
    if (!resp || !resp.ok) {
      notice(els.errorBox, (resp && resp.error) || 'İndirme geçmişi silinemedi.');
      return;
    }
    for (const h of hs) page.picked.delete(h);
    notice(els.infoBox, `${resp.removed} davanın indirme geçmişi silindi. Dava klasörleri ve dosyalar yerinde duruyor.`);
    await load();
  });
  els.confirmNoBtn.addEventListener('click', () => { els.confirmBox.hidden = true; });
  els.removeBtn.addEventListener('click', () => askRemove([...page.picked]));
  els.reloadBtn.addEventListener('click', () => load().catch(() => {}));
  els.searchInput.addEventListener('input', render);
  els.stateSel.addEventListener('change', render);
  els.allChk.addEventListener('change', () => {
    for (const c of visible()) {
      if (els.allChk.checked) page.picked.add(c.h);
      else page.picked.delete(c.h);
    }
    render();
  });
  for (const b of document.querySelectorAll('.sort')) {
    b.addEventListener('click', () => {
      if (page.sortKey === b.dataset.sort) page.sortDir = -page.sortDir;
      else {
        page.sortKey = b.dataset.sort;
        page.sortDir = b.dataset.sort === 'at' ? -1 : 1;
      }
      render();
    });
  }
  // Another page or a UYAP tab changed the record: shown again.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[ns.downloadedCases.KEY]) load().catch(() => {});
  });

  load().catch((err) => notice(els.errorBox, (err && err.message) || String(err)));

  async function loadNoteCounts() {
    if (!ns.notesUi) return;
    const res = await ns.notesUi.api.counts().catch(() => null);
    page.noteCounts = (res && res.byCase) || {};
    render();
  }
  if (ns.notesUi) ns.notesUi.onChange(() => loadNoteCounts());
  loadNoteCounts();
})();
