(function initKatipRemindersPage() {
  'use strict';

  /*
   * Hatırlatıcılar: every reminder of this profile in sections (Zamanı gelenler, Yaklaşanlar,
   * Tarihsiz, Tamamlananlar, Durdurulanlar), with search and a case filter; the log of their events
   * (sealed, without limit, read in pages); the settings (default time and snooze, desktop
   * notification, its title, the small window, “remind while Chrome is closed”, the separate log
   * file). The reminders are read from and written by the service worker (ui/reminders-ui.js).
   *
   * Address: ?dava=<the case's name in this session> shows that case's reminders; ?hatirlatici=<id> brings one forward
   * (a click on its desktop notification); #yeni opens a new one; #kayit and #ayarlar open a tab.
   */

  const ns = globalThis.UyapDownloader;
  const ui = ns.remindersUi;
  const lib = ns.reminders;
  const notesUi = ns.notesUi;
  const notesLib = ns.notes;
  const places = ns.folderPlaces;
  const { FOLDER_KEYS, loadFolderRecord, folderPermission } = ns.folderStore;
  const $ = (id) => document.getElementById(id);

  const els = {
    newBtn: $('newBtn'),
    errorBox: $('errorBox'),
    infoBox: $('infoBox'),
    notifyWarn: $('notifyWarn'),
    notifyWarnBtn: $('notifyWarnBtn'),
    searchInput: $('searchInput'),
    caseSel: $('caseSel'),
    clearBtn: $('clearBtn'),
    emptyBlock: $('emptyBlock'),
    emptyTitle: $('emptyTitle'),
    emptyBody: $('emptyBody'),
    logBody: $('logBody'),
    logEmpty: $('logEmpty'),
    logInfo: $('logInfo'),
    logMoreBtn: $('logMoreBtn'),
    logClearBtn: $('logClearBtn'),
    logShown: $('logShown'),
    logFileLine: $('logFileLine'),
    logTable: $('logTable'),
    prefTime: $('prefTime'),
    prefSnoozeN: $('prefSnoozeN'),
    prefSnoozeUnit: $('prefSnoozeUnit'),
    prefDesktop: $('prefDesktop'),
    prefHideTitle: $('prefHideTitle'),
    prefSmallWindow: $('prefSmallWindow'),
    prefBackground: $('prefBackground'),
    prefError: $('prefError'),
    fileState: $('fileState'),
    fileChooseBtn: $('fileChooseBtn'),
    fileKeepBtn: $('fileKeepBtn'),
    fileKeepNote: $('fileKeepNote'),
    filePermBtn: $('filePermBtn'),
    fileOffBtn: $('fileOffBtn')
  };

  const SECTIONS = [
    ['due', 'sec-due', 'listDue', 'secDueN'],
    ['upcoming', 'sec-upcoming', 'listUpcoming', 'secUpN'],
    ['undated', 'sec-undated', 'listUndated', 'secUndatedN'],
    ['done', 'sec-done', 'listDone', 'secDoneN'],
    ['stopped', 'sec-stopped', 'listStopped', 'secStoppedN']
  ];

  const state = {
    reminders: [],
    unreadable: 0,
    prefs: lib.cleanPrefs(null),
    caseFilter: '',
    focusId: '',
    cases: null,
    log: [],
    logLast: '',
    logLoaded: false
  };

  function showError(text) {
    globalThis.UyapDownloader.notify.result(els.errorBox, text, 'error', { away: true });
  }

  const errorOf = (err) => showError((err && err.message) || String(err));

  /* ---------------------------------------------------------------- tabs */

  const PANES = ['liste', 'kayit', 'ayarlar'];
  const tabButtons = Array.from(document.querySelectorAll('#remTabs [role="tab"]'));
  function selectPane(pane, focus = false) {
    const id = PANES.includes(pane) ? pane : 'liste';
    for (const b of tabButtons) {
      const on = b.dataset.pane === id;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    for (const p of PANES) $(`pane-${p}`).hidden = p !== id;
    const hash = id === 'liste' ? '' : `#${id}`;
    if (location.hash !== hash && location.hash !== '#yeni') history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
    if (id === 'kayit') loadLog(true).catch(errorOf);
    if (id === 'ayarlar') renderPrefs().catch(errorOf);
  }
  for (const b of tabButtons) b.addEventListener('click', () => selectPane(b.dataset.pane));
  $('remTabs').addEventListener('keydown', (e) => {
    const i = tabButtons.indexOf(document.activeElement);
    if (i < 0) return;
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabButtons.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    selectPane(tabButtons[(next + tabButtons.length) % tabButtons.length].dataset.pane, true);
  });

  /* ---------------------------------------------------------------- the list */

  function fillCaseFilter(extra) {
    const byH = new Map();
    for (const r of state.reminders) for (const c of r.links.cases) if (!byH.has(c.h)) byH.set(c.h, c);
    if (extra && !byH.has(extra.h)) byH.set(extra.h, extra);
    const list = [...byH.values()].sort((a, b) => ui.caseTitle(a).localeCompare(ui.caseTitle(b), 'tr', { numeric: true }));
    const keep = state.caseFilter;
    els.caseSel.textContent = '';
    const all = document.createElement('option');
    all.value = '';
    all.textContent = 'Bütün davalar';
    els.caseSel.appendChild(all);
    for (const c of list) {
      const o = document.createElement('option');
      o.value = c.h;
      const n = state.reminders.filter((r) => r.links.cases.some((x) => x.h === c.h)).length;
      o.textContent = `${ui.caseTitle(c)} (${ui.fmt(n)})`;
      els.caseSel.appendChild(o);
    }
    els.caseSel.value = list.some((c) => c.h === keep) ? keep : '';
    state.caseFilter = els.caseSel.value;
  }

  function stats(sec) {
    $('statDue').textContent = ui.fmt(sec.due.length);
    $('statDueBox').dataset.tone = sec.due.length ? 'warn' : '';
    $('statUpcoming').textContent = ui.fmt(sec.upcoming.length);
    const next = sec.upcoming[0];
    $('statNextTime').textContent = next ? `sonraki ${ui.shortTime(lib.alertAt(next))}` : '';
    $('statUndated').textContent = ui.fmt(sec.undated.length);
    $('statDone').textContent = ui.fmt(sec.done.length);
    $('statStopped').textContent = ui.fmt(sec.stopped.length);
    $('tabListN').textContent = sec.due.length ? ui.fmt(sec.due.length) : '';
  }

  function draw() {
    const now = Date.now();
    const q = els.searchInput.value;
    const c = state.caseFilter;
    const shown = state.reminders.filter((r) => lib.matches(r, q) && (!c || r.links.cases.some((x) => x.h === c)));
    const all = lib.sections(state.reminders, now);
    const sec = lib.sections(shown, now);
    stats(all);
    const opts = {
      now,
      prefs: state.prefs,
      onEdit: edit,
      onDelete: remove,
      onRecreate: recreate,
      onChanged: () => load().catch(errorOf),
      onError: errorOf
    };
    for (const [key, secId, listId, nId] of SECTIONS) {
      const list = sec[key];
      $(secId).hidden = list.length === 0;
      $(nId).textContent = ui.fmt(list.length);
      $(listId).replaceChildren(...list.map((r) => ui.renderReminder(r, opts)));
    }
    const filtered = Boolean(q.trim() || c);
    els.clearBtn.hidden = !filtered;
    els.emptyBlock.hidden = shown.length > 0;
    if (!shown.length) {
      if (state.reminders.length) {
        els.emptyTitle.textContent = 'Süzgeçlere uyan hatırlatıcı yok';
        els.emptyBody.textContent = 'Arama ya da dava süzgeci değiştirilebilir.';
      } else {
        els.emptyTitle.textContent = 'Henüz hatırlatıcı yok';
        els.emptyBody.textContent = '“Yeni hatırlatıcı” ile bir kez ya da yinelenen bir hatırlatıcı ya da tarihsiz bir yapılacak iş eklenebilir. Notlardan ve Açık dava sayfasından da hatırlatıcı eklenebilir.';
      }
    }
    if (state.focusId) {
      const card = document.querySelector(`.rem-card[data-id="${CSS.escape(state.focusId)}"]`);
      if (card) {
        card.dataset.focus = 'true';
        card.tabIndex = -1;
        card.scrollIntoView({ block: 'center' });
        card.focus({ preventScroll: true });
        state.focusId = '';
      }
    }
  }

  async function load(extraCase) {
    try {
      const res = await ui.api.list();
      state.reminders = res.reminders || [];
      state.unreadable = res.unreadable || 0;
      showError('');
    } catch (err) {
      showError(`Hatırlatıcılar okunamadı: ${err.message}`);
      return;
    }
    state.prefs = await ui.readPrefs();
    els.infoBox.hidden = !state.unreadable;
    els.infoBox.textContent = state.unreadable
      ? `${ui.fmt(state.unreadable)} hatırlatıcı bu Chrome profilinin anahtarıyla okunamadı (başka bir profilden ya da bilgisayardan gelmiş olabilir). Bu hatırlatıcılar gösterilmez; değiştirilmez ve silinmez.`
      : '';
    fillCaseFilter(extraCase);
    draw();
    await drawNotifyWarn();
  }

  /** After “Şimdi değil” (or without the permission) a warning stays on the page. */
  async function drawNotifyWarn() {
    const allowed = await ui.hasNotify();
    const on = state.prefs.desktop && allowed;
    const timed = state.reminders.some((r) => r.state === 'active' && r.when);
    els.notifyWarn.hidden = on || !(state.prefs.notifyAsked || timed);
  }

  /* ---------------------------------------------------------------- editing */

  async function knownCases() {
    if (!state.cases) state.cases = await notesUi.api.cases().catch(() => []);
    return state.cases;
  }

  async function knownNotes() {
    const res = await notesUi.api.list().catch(() => ({ notes: [] }));
    return (res.notes || []).map((n) => ({ id: n.id, line: notesLib.firstLine(n.text, 80) }));
  }

  async function editorOpts(extra) {
    const [cases, notes] = await Promise.all([knownCases(), knownNotes()]);
    return { cases, notes, prefs: await ui.readPrefs(), ...extra };
  }

  async function afterSave(saved) {
    if (!saved) return;
    state.cases = null;
    await load();
    await ui.firstUse(saved).catch(errorOf);
    if (!$('pane-ayarlar').hidden) await renderFile();
    await load();
  }

  async function create(presetCase, template = null) {
    showError('');
    const cases = await knownCases();
    const kase = presetCase || (state.caseFilter ? cases.find((c) => c.h === state.caseFilter) : null) || null;
    const saved = await ui.openEditor(await editorOpts({ preset: kase ? { cases: [kase] } : null, template }));
    await afterSave(saved);
  }

  async function edit(rem) {
    showError('');
    const saved = await ui.openEditor(await editorOpts({ reminder: rem }));
    if (saved) await load();
  }

  async function recreate(rem) {
    showError('');
    const saved = await ui.openEditor(await editorOpts({ template: rem }));
    await afterSave(saved);
  }

  async function remove(rem) {
    showError('');
    try {
      if (await ui.confirmDelete(rem)) await load();
    } catch (err) {
      showError(`Hatırlatıcı silinemedi: ${err.message}`);
    }
  }

  /* ---------------------------------------------------------------- the log */

  async function loadLog(fresh) {
    if (fresh) {
      state.log = [];
      state.logLast = '';
    }
    const res = await ui.api.log(fresh ? '' : state.logLast, 200);
    state.log = state.log.concat(res.entries || []);
    state.logLast = res.last || state.logLast;
    els.logMoreBtn.hidden = !res.more;
    els.logInfo.hidden = !res.unreadable;
    els.logInfo.textContent = res.unreadable ? `${ui.fmt(res.unreadable)} kayıt bu Chrome profilinin anahtarıyla okunamadı; gösterilmez, değiştirilmez.` : '';
    const rows = state.log.map((e) => {
      const tr = document.createElement('tr');
      const cell = (text, cls) => {
        const td = document.createElement('td');
        if (cls) td.className = cls;
        td.textContent = text;
        tr.appendChild(td);
      };
      cell(ui.formatTime(e.at), 'nowrap');
      cell(lib.EVENTS[e.ev] || e.ev);
      cell(e.title, 'title');
      cell(e.occAt ? ui.formatTime(e.occAt) : '', 'nowrap');
      cell(e.detail, 'sub');
      tr.dataset.ev = e.ev;
      return tr;
    });
    els.logBody.replaceChildren(...rows);
    els.logEmpty.hidden = rows.length > 0;
    els.logTable.hidden = rows.length === 0;
    els.logShown.textContent = rows.length ? `${ui.fmt(rows.length)} kayıt gösteriliyor` : '';
    els.logClearBtn.hidden = rows.length === 0;
    drawFileLine(res.file);
  }

  function drawFileLine(file) {
    if (!file || !file.on) {
      els.logFileLine.textContent = 'Ayrı kayıt dosyası: kapalı';
      return;
    }
    els.logFileLine.textContent = file.waiting
      ? `Ayrı kayıt dosyası: ${ui.fmt(file.waiting)} satır yazılmayı bekliyor${file.error ? ` (${file.error})` : ''}`
      : `Ayrı kayıt dosyası: ${file.name}, güncel`;
  }

  /* ---------------------------------------------------------------- settings */

  function prefError(text) {
    els.prefError.textContent = text || '';
    els.prefError.hidden = !text;
  }

  async function renderPrefs() {
    const prefs = await ui.readPrefs();
    state.prefs = prefs;
    els.prefTime.value = prefs.time;
    els.prefSnoozeN.value = String(prefs.snoozeAmount);
    els.prefSnoozeUnit.value = prefs.snoozeUnit;
    const allowed = await ui.hasNotify();
    els.prefDesktop.checked = prefs.desktop && allowed;
    els.prefHideTitle.checked = prefs.hideTitle;
    els.prefSmallWindow.checked = prefs.smallWindow;
    const bg = await chrome.permissions.contains({ permissions: ['background'] }).catch(() => false);
    els.prefBackground.checked = prefs.background && bg;
    await renderFile();
  }

  const savePref = (change) => ui.savePrefs(change).then((p) => { state.prefs = p; return p; });

  els.prefTime.addEventListener('change', () => {
    if (els.prefTime.value) savePref({ time: els.prefTime.value }).catch((e) => prefError(e.message));
  });
  const saveSnooze = () => {
    const n = Number(els.prefSnoozeN.value);
    if (!Number.isInteger(n) || n < 1 || n > 9999) {
      prefError('Erteleme süresi 1 ile 9999 arasında bir tam sayı olmalıdır.');
      return;
    }
    prefError('');
    savePref({ snoozeAmount: n, snoozeUnit: els.prefSnoozeUnit.value }).catch((e) => prefError(e.message));
  };
  els.prefSnoozeN.addEventListener('change', saveSnooze);
  els.prefSnoozeUnit.addEventListener('change', saveSnooze);

  els.prefDesktop.addEventListener('change', async () => {
    prefError('');
    try {
      if (els.prefDesktop.checked) await ui.turnNotifyOn();
      else {
        await savePref({ desktop: false, notifyAsked: true });
        await ui.releaseNotifyIfUnused();
      }
    } catch (e) {
      els.prefDesktop.checked = false;
      prefError(e.message);
    }
    state.prefs = await ui.readPrefs();
    // What is kept is what is shown, also when Chrome answered the permission question late
    els.prefDesktop.checked = state.prefs.desktop;
    await drawNotifyWarn();
  });
  els.prefHideTitle.addEventListener('change', () => savePref({ hideTitle: els.prefHideTitle.checked }).catch((e) => prefError(e.message)));
  els.prefSmallWindow.addEventListener('change', () => savePref({ smallWindow: els.prefSmallWindow.checked }).catch((e) => prefError(e.message)));
  els.prefBackground.addEventListener('change', async () => {
    prefError('');
    try {
      if (els.prefBackground.checked) {
        // Asked from Chrome with this click; kept only when it is allowed.
        const granted = await chrome.permissions.request({ permissions: ['background'] }).catch(() => false);
        if (!granted) throw new Error('Chrome arka planda çalışma izni verilmediği için bu seçenek açılamadı.');
        await savePref({ background: true });
      } else {
        await savePref({ background: false });
        await chrome.permissions.remove({ permissions: ['background'] }).catch(() => false);
      }
    } catch (e) {
      els.prefBackground.checked = false;
      prefError(e.message);
    }
  });
  els.notifyWarnBtn.addEventListener('click', async () => {
    showError('');
    try {
      await ui.turnNotifyOn();
      state.prefs = await ui.readPrefs();
      await drawNotifyWarn();
    } catch (e) {
      showError(e.message);
    }
  });

  /** The folder of the separate log file: chosen here, its permission asked with the click. */
  async function chooseLogFolder(choose = ui.chooseLogFolder) {
    prefError('');
    const chosen = await choose();
    state.prefs = await ui.readPrefs();
    await renderFile();
    return chosen;
  }

  async function renderFile() {
    await places.fitKeepButton(els.fileKeepBtn, els.fileKeepNote);
    const prefs = await ui.readPrefs();
    const rec = await loadFolderRecord(FOLDER_KEYS.REMINDER_LOG).catch(() => null);
    const permission = rec && rec.handle ? await folderPermission(rec.handle, false).catch(() => 'denied') : 'denied';
    const st = prefs.logFile ? (await ui.api.log('', 1).catch(() => ({ file: null }))).file : null;
    els.fileChooseBtn.textContent = prefs.logFile ? 'Başka klasör seç' : 'Klasör seç ve yazmaya başla';
    els.fileOffBtn.hidden = !prefs.logFile;
    els.filePermBtn.hidden = !(prefs.logFile && rec && permission !== 'granted');
    if (!prefs.logFile) els.fileState.textContent = 'Ayrı kayıt dosyası kapalı: işlemler yalnızca tarayıcıdaki şifreli kayıtta tutulur.';
    else if (permission !== 'granted') els.fileState.textContent = `Klasörün (${rec && rec.handle ? places.labelOf(rec) : '?'}) yazma izni yok: ${st ? ui.fmt(st.waiting) : '?'} satır tarayıcıda bekliyor, izin verilince yazılır.`;
    else els.fileState.textContent = `“${places.labelOf(rec)}” klasöründeki ${lib.LOG_FILE_NAME} dosyasına yazılıyor${st && st.waiting ? `; ${ui.fmt(st.waiting)} satır bekliyor${st.error ? ` (${st.error})` : ''}` : ''}.`;
  }

  els.fileChooseBtn.addEventListener('click', () => chooseLogFolder().catch((e) => prefError(e.message)));
  els.fileKeepBtn.addEventListener('click', () => chooseLogFolder(ui.keepLogInLocation).catch((e) => prefError(e.message)));
  els.filePermBtn.addEventListener('click', async () => {
    prefError('');
    const rec = await loadFolderRecord(FOLDER_KEYS.REMINDER_LOG).catch(() => null);
    const permission = rec && rec.handle ? await folderPermission(rec.handle, true).catch(() => 'denied') : 'denied';
    if (permission !== 'granted') prefError('Klasöre yazma izni verilmedi.');
    else {
      await places.announce();
      await ui.api.writeLogFile().catch((e) => prefError(e.message));
    }
    await renderFile();
  });
  els.fileOffBtn.addEventListener('click', async () => {
    const yes = await ui.ask({
      title: 'Ayrı kayıt dosyası kapatılsın mı?',
      text: 'Bundan sonraki işlemler yalnızca tarayıcıdaki şifreli kayıtta tutulur. Klasördeki dosyaya dokunulmaz; silinmez.',
      ok: 'Kapat'
    });
    if (!yes) return;
    await savePref({ logFile: false });
    await renderFile();
  });

  chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === ns.MSG.FOLDERS_CHANGED) renderFile().catch(() => {}); });

  /* ---------------------------------------------------------------- start */

  els.newBtn.addEventListener('click', () => create(null).catch(errorOf));
  els.searchInput.addEventListener('input', draw);
  els.caseSel.addEventListener('change', () => {
    state.caseFilter = els.caseSel.value;
    draw();
  });
  els.clearBtn.addEventListener('click', () => {
    els.searchInput.value = '';
    state.caseFilter = '';
    els.caseSel.value = '';
    draw();
  });
  ui.onChange(() => {
    load().catch(errorOf);
    if (!$('pane-kayit').hidden) loadLog(true).catch(errorOf);
  });
  els.logMoreBtn.addEventListener('click', () => loadLog(false).catch(errorOf));
  els.logClearBtn.addEventListener('click', async () => {
    const yes = await ui.ask({
      title: 'İşlem kaydı silinsin mi?',
      text: 'Hatırlatıcılarla ilgili bütün işlem kayıtları bu tarayıcıdan silinir; geri getirilemez. Hatırlatıcılara dokunulmaz. Ayrı kayıt dosyası açıksa klasördeki dosyaya dokunulmaz; o dosyaya henüz yazılmamış satırlar da silinir.',
      ok: 'İşlem kaydını sil',
      danger: true
    });
    if (!yes) return;
    try {
      await ui.api.clearLog();
      await loadLog(true);
    } catch (err) {
      errorOf(err);
    }
  });
  // A time comes while the page is open: the sections follow (the worker tells a change; this redraws the times).
  setInterval(() => { if (document.visibilityState === 'visible') draw(); }, 30000);
  window.addEventListener('hashchange', async () => {
    if (window.location.hash === '#yeni') {
      history.replaceState(null, '', window.location.pathname + window.location.search);
      const { h } = await ns.shell.caseOfAddress();
      knownCases().then((cases) => create(lib.isHash(h) ? (cases.find((c) => c.h === h) || null) : null)).catch(errorOf);
    } else if (['#kayit', '#ayarlar'].includes(window.location.hash)) selectPane(window.location.hash.slice(1));
  });

  async function init() {
    const params = new URLSearchParams(window.location.search);
    const { h } = await ns.shell.caseOfAddress();
    const focus = String(params.get('hatirlatici') || '');
    if (lib.isId(focus)) state.focusId = focus;
    let extra = null;
    if (lib.isHash(h)) {
      state.caseFilter = h;
      extra = (await knownCases()).find((c) => c.h === h) || { h, title: '' };
    }
    const hash = window.location.hash;
    if (hash === '#kayit' || hash === '#ayarlar') selectPane(hash.slice(1));
    await load(extra);
    if (hash === '#yeni') {
      history.replaceState(null, '', window.location.pathname + window.location.search);
      await create(extra);
    }
  }

  init().catch(errorOf);

  // “Not ekle” / “Hatırlatıcı ekle” of a row of the portal's list: the editor opens bound to that
  // case, which is added to the cases offered when not known yet
  if (ns.shell && ns.shell.takePortalDraft) {
    ns.shell.takePortalDraft('reminders', async (d) => {
      const cases = await knownCases();
      let kase = cases.find((c) => c.h === d.h);
      if (!kase) {
        kase = { h: d.h, title: d.title };
        state.cases = [...cases, kase];
      }
      await create(kase, d.hearing ? hearingTemplate(d.hearing, kase) : null);
    });
  }

  /**
   * “Hatırlatıcı oluştur” of a hearing on the portal: one day before it, at 09:00 (Turkey's day, as
   * the portal writes it), bound to its case; everything can be changed before it is saved.
   */
  function hearingTemplate(h, kase) {
    const [y, mo, d] = h.day.split('-').map(Number);
    const before = new Date(Date.UTC(y, mo - 1, d - 1)).toISOString().slice(0, 10);
    const trDay = `${String(d).padStart(2, '0')}.${String(mo).padStart(2, '0')}.${y}`;
    return {
      // The hearing's case as the portal titles it (no, unit, type): an esas no alone does not tell it
      title: `Duruşma: ${[h.no, h.unit, h.type].filter(Boolean).join(' - ')}`.slice(0, 300),
      desc: `Duruşma ${trDay} saat ${h.time}.`,
      when: { start: before, times: ['09:00'], rule: null, ex: [] },
      links: { cases: [kase] }
    };
  }

})();
