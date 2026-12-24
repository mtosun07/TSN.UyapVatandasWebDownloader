(function initKatipNotesPage() {
  'use strict';

  /*
   * Notlar: every note of this profile, with search and filters (kind, case). A new note is
   * free or bound to a case; a note's text and links can all be changed (a document is bound on
   * the Açık dava page, where the case's documents are read). Deleting asks first. The notes are
   * read from and written by the service worker (ui/notes-ui.js); this page keeps nothing.
   *
   * Address: ?dava=<the case's name in this session> shows that case's notes; #yeni opens a new note (bound to that case).
   */

  const ns = globalThis.UyapDownloader;
  const ui = ns.notesUi;
  const lib = ns.notes;
  const $ = (id) => document.getElementById(id);

  const els = {
    newBtn: $('newBtn'),
    errorBox: $('errorBox'),
    infoBox: $('infoBox'),
    okBox: $('okBox'),
    searchInput: $('searchInput'),
    kindSeg: $('kindSeg'),
    caseSel: $('caseSel'),
    noteList: $('noteList'),
    emptyText: $('emptyText'),
    emptyTitle: $('emptyTitle'),
    emptyBody: $('emptyBody'),
    shownText: $('shownText'),
    clearBtn: $('clearBtn')
  };

  const state = {
    notes: [],
    unreadable: 0,
    // Cases a note can be bound to (asked when the editor opens)
    cases: null,
    caseFilter: '',
    loaded: false
  };

  function showError(text) {
    globalThis.UyapDownloader.notify.result(els.errorBox, text, 'error', { away: true });
  }

  const kind = () => (els.kindSeg.querySelector('input:checked') || {}).value || '';

  function kindMatches(n, k) {
    if (k === 'case') return Boolean(n.case) && !n.doc;
    if (k === 'doc') return Boolean(n.doc);
    if (k === 'free') return !n.case;
    return true;
  }

  function stats() {
    const all = state.notes;
    $('statTotal').textContent = ui.fmt(all.length);
    $('statCase').textContent = ui.fmt(all.filter((n) => n.case && !n.doc).length);
    $('statDoc').textContent = ui.fmt(all.filter((n) => n.doc).length);
    $('statFree').textContent = ui.fmt(all.filter((n) => !n.case).length);
  }

  /** The case filter: the cases notes are bound to (and the one asked for in the address). */
  function fillCaseFilter(extra) {
    const byH = new Map();
    for (const n of state.notes) if (n.case && !byH.has(n.case.h)) byH.set(n.case.h, n.case);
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
      const n = state.notes.filter((x) => x.case && x.case.h === c.h).length;
      o.textContent = `${ui.caseTitle(c)} (${ui.fmt(n)})`;
      els.caseSel.appendChild(o);
    }
    els.caseSel.value = list.some((c) => c.h === keep) ? keep : '';
    state.caseFilter = els.caseSel.value;
  }

  function draw() {
    const q = els.searchInput.value;
    const k = kind();
    const c = state.caseFilter;
    const shown = state.notes.filter((n) => kindMatches(n, k) && (!c || (n.case && n.case.h === c)) && lib.matches(n, q));
    els.noteList.replaceChildren(...shown.map((n) => ui.renderNote(n, {
      showCase: !c,
      onEdit: edit,
      onDelete: remove,
      onRemind: remind,
      onOpenCase: (kase) => {
        state.caseFilter = kase.h;
        els.caseSel.value = kase.h;
        draw();
      }
    })));
    const filtered = Boolean(q.trim() || k || c);
    els.clearBtn.hidden = !filtered;
    els.emptyText.hidden = shown.length > 0;
    if (!shown.length) {
      if (state.notes.length) {
        els.emptyTitle.textContent = 'Süzgeçlere uyan not yok';
        els.emptyBody.textContent = 'Arama ya da süzgeçler değiştirilebilir.';
      } else {
        els.emptyTitle.textContent = 'Henüz not yok';
        els.emptyBody.textContent = '“Yeni not” ile bağımsız bir not ya da bir davaya bağlı not yazılabilir. Evrak notları Açık dava sayfasında eklenir.';
      }
    }
    els.shownText.textContent = filtered
      ? `${ui.fmt(shown.length)} / ${ui.fmt(state.notes.length)} not gösteriliyor`
      : `${ui.fmt(state.notes.length)} not`;
  }

  async function load(extraCase) {
    try {
      const res = await ui.api.list();
      state.notes = res.notes || [];
      state.unreadable = res.unreadable || 0;
      showError('');
    } catch (err) {
      showError(`Notlar okunamadı: ${err.message}`);
      return;
    }
    els.infoBox.hidden = !state.unreadable;
    els.infoBox.textContent = state.unreadable
      ? `${ui.fmt(state.unreadable)} not bu Chrome profilinin anahtarıyla okunamadı (başka bir profilden ya da bilgisayardan gelmiş olabilir). Bu notlar gösterilmez; değiştirilmez ve silinmez.`
      : '';
    stats();
    fillCaseFilter(extraCase);
    draw();
    state.loaded = true;
  }

  async function knownCases() {
    if (!state.cases) state.cases = await ui.api.cases().catch(() => []);
    return state.cases;
  }

  async function create(presetCase) {
    showError('');
    const cases = await knownCases();
    const kase = presetCase || (state.caseFilter ? cases.find((c) => c.h === state.caseFilter) : null) || null;
    const note = await ui.openEditor({ preset: { case: kase }, cases });
    if (note) {
      state.cases = null;
      await load();
    }
  }

  async function edit(note) {
    showError('');
    const cases = await knownCases();
    const saved = await ui.openEditor({ note, cases });
    if (saved) {
      state.cases = null;
      await load();
    }
  }

  /** “Hatırlatıcı ekle” of a note: a reminder bound to the note (and its case and document). */
  async function remind(note) {
    showError('');
    els.okBox.hidden = true;
    const rui = ns.remindersUi;
    try {
      const [cases, prefs] = await Promise.all([knownCases(), rui.readPrefs()]);
      const notes = state.notes.map((n) => ({ id: n.id, line: lib.firstLine(n.text, 80) }));
      const saved = await rui.openEditor({ preset: rui.presetOfNote(note), cases, notes, prefs });
      if (!saved) return;
      await rui.firstUse(saved);
      ns.notify.result(els.okBox, `“${saved.title}” hatırlatıcısı kaydedildi; Hatırlatıcılar sayfasında görülür.`, 'ok', { kept: 'Hatırlatıcı kaydedildi.' });
    } catch (err) {
      showError(`Hatırlatıcı eklenemedi: ${err.message}`);
    }
  }

  async function remove(note) {
    showError('');
    try {
      if (await ui.confirmDelete(note)) await load();
    } catch (err) {
      showError(`Not silinemedi: ${err.message}`);
    }
  }

  els.newBtn.addEventListener('click', () => create(null));
  els.searchInput.addEventListener('input', draw);
  els.kindSeg.addEventListener('change', draw);
  els.caseSel.addEventListener('change', () => {
    state.caseFilter = els.caseSel.value;
    draw();
  });
  els.clearBtn.addEventListener('click', () => {
    els.searchInput.value = '';
    els.kindSeg.querySelector('input[value=""]').checked = true;
    state.caseFilter = '';
    els.caseSel.value = '';
    draw();
  });
  ui.onChange(() => load());
  // The page asked again for a new note (#yeni) while it is open (the address changes only its hash)
  window.addEventListener('hashchange', async () => {
    if (window.location.hash !== '#yeni') return;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    const { h } = await ns.shell.caseOfAddress();
    knownCases().then((cases) => create(lib.isHash(h) ? (cases.find((c) => c.h === h) || null) : null));
  });

  async function init() {
    const { h } = await ns.shell.caseOfAddress();
    let extra = null;
    if (lib.isHash(h)) {
      state.caseFilter = h;
      extra = (await knownCases()).find((c) => c.h === h) || { h, title: '' };
    }
    await load(extra);
    if (window.location.hash === '#yeni') {
      history.replaceState(null, '', window.location.pathname + window.location.search);
      await create(extra);
    }
  }

  init();

  // “Not ekle” / “Hatırlatıcı ekle” of a row of the portal's list: the editor opens bound to that
  // case, which is added to the cases offered when not known yet
  if (ns.shell && ns.shell.takePortalDraft) {
    ns.shell.takePortalDraft('notes', async (d) => {
      const cases = await knownCases();
      let kase = cases.find((c) => c.h === d.h);
      if (!kase) {
        kase = { h: d.h, title: d.title };
        state.cases = [...cases, kase];
      }
      await create(kase);
    });
  }
})();
