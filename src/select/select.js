(function initKatipSelectPage() {
  'use strict';

  /*
   * Selective download: the open case's whole list (MSG.BUILD_SELECTION_LIST) grouped as in the
   * UYAP tree (folder › main document › attachments), filters and check boxes. The identities of
   * the chosen documents are handed to the UYAP tab (MSG.START_BATCH with "selection"); the tab
   * plans the paths on the whole list and downloads only those. Nothing is stored by this page.
   *
   * Notes: the notes of the case and of its documents, asked of the service worker as soon
   * as the case is known (ui/notes-ui.js). A document's notes are found by its hash; a note whose
   * document is not in the list read is shown apart and kept.
   */

  const {
    MSG,
    RUN_STATUS,
    AGREEMENT_REQUIRED_MESSAGE,
    isAgreementAccepted,
    readAgreementRecord
  } = globalThis.UyapDownloader;
  const sel = globalThis.UyapDownloader.selection;
  const { FOLDER_KEYS, loadFolderRecord, folderPermission } = globalThis.UyapDownloader.folderStore;

  const $ = (id) => document.getElementById(id);
  const els = {
    caseTitle: $('caseTitle'),
    globalError: $('globalError'),
    loadingBlock: $('loadingBlock'),
    scanStatus: $('scanStatus'),
    cancelScanBtn: $('cancelScanBtn'),
    rescanBtn: $('rescanBtn'),
    pickerBlock: $('pickerBlock'),
    listSummary: $('listSummary'),
    newSummary: $('newSummary'),
    doneNote: $('doneNote'),
    q: $('q'),
    from: $('from'),
    to: $('to'),
    onlyNew: $('onlyNew'),
    onlyNewRow: $('onlyNewRow'),
    onlyNotDone: $('onlyNotDone'),
    typesBox: $('typesBox'),
    typesSummary: $('typesSummary'),
    typesList: $('typesList'),
    typesAll: $('typesAll'),
    typesNone: $('typesNone'),
    resetFilters: $('resetFilters'),
    shownText: $('shownText'),
    selectShown: $('selectShown'),
    unselectShown: $('unselectShown'),
    expandAll: $('expandAll'),
    collapseAll: $('collapseAll'),
    tree: $('tree'),
    bar: $('bar'),
    selectedText: $('selectedText'),
    startStatus: $('startStatus'),
    startBtn: $('startBtn'),
    caseKind: $('caseKind'),
    caseNo: $('caseNo'),
    caseCourt: $('caseCourt'),
    caseStats: $('caseStats'),
    askBlock: $('askBlock'),
    readListBtn: $('readListBtn'),
    noCaseBlock: $('noCaseBlock'),
    noCaseText: $('noCaseText'),
    recheckBtn: $('recheckBtn')
  };

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  const state = {
    tabId: null,
    list: null,
    groups: [],
    selected: new Set(),
    // Per main row: { row, mainEl, mainBox, attEls: [{ el, box, doc }], groupIndex }
    rowViews: [],
    groupViews: [],
    allTypes: [],
    checkedTypes: new Set(),
    // Notes
    caseHash: '',
    caseTitle: '',
    notes: [],
    // Per document hash: the notes tools of its line
    noteTools: new Map()
  };

  function showError(text) {
    globalThis.UyapDownloader.notify.result(els.globalError, text, 'error', { away: true, kept: false });
  }

  function formatDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  }

  function formatTimestamp(ms) {
    if (!ms) return '';
    try {
      return new Date(ms).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  /* A reading waiting in the line was given up here (“İptal”). */
  let givenUp = false;

  async function sendToTab(type, payload = {}) {
    const ask = (ticket) => chrome.tabs.sendMessage(state.tabId, { type, ...payload, ...(ticket ? { ticket } : {}) });
    // The list is read when its turn comes; meanwhile it is told what it waits for
    const resp = type === MSG.BUILD_SELECTION_LIST
      ? await globalThis.UyapDownloader.workTurn.run(ask, { onWait: (text) => { els.scanStatus.textContent = text; }, stopped: () => givenUp, onTurn: () => { els.scanStatus.textContent = 'UYAP sekmesindeki liste okunuyor…'; } })
      : await ask();
    if (!resp) throw new Error('UYAP sekmesinden yanıt alınamadı. Sekme kapanmış veya yenilenmiş olabilir.');
    if (!resp.ok) throw new Error(resp.error || 'UYAP sekmesinde işlem başarısız oldu.');
    return resp.queued ? { ...resp.state, queuedText: resp.queued.text } : resp.state;
  }

  // ---------- The case (the Açık dava page) ----------

  /** "2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası" on the case head. */
  function showCase(title) {
    const parts = String(title || '').split(/\s+-\s+/).map((x) => x.trim()).filter(Boolean);
    const numbered = parts.length >= 2 && /\d/.test(parts[0]);
    els.caseNo.textContent = numbered ? parts[0] : (title || '—');
    els.caseCourt.textContent = numbered ? parts[1] : '';
    els.caseKind.textContent = numbered ? (parts.slice(2).join(' - ') || 'Dava dosyası') : 'Dava dosyası';
    els.caseTitle.textContent = title || '';
  }

  /** The counts of the list read: main documents, attachments, new, downloaded. */
  function showStats(list) {
    const docs = list.docs;
    const main = docs.filter((d) => !d.isAttachment).length;
    const fresh = docs.filter((d) => d.isNew).length;
    const done = docs.filter((d) => d.done).length;
    $('statMain').textContent = fmt(main);
    $('statAtt').textContent = fmt(docs.length - main);
    $('statNew').textContent = fmt(fresh);
    $('statNewBox').dataset.tone = fresh ? 'accent' : '';
    $('statDone').textContent = fmt(done);
    $('statDoneSub').textContent = list.doneSource === 'folder' ? 'klasörde' : 'geçmişte';
    els.caseStats.hidden = false;
  }

  /** Opened from the menu: the UYAP tab with an open case (the one looked at last first). */
  async function findCaseTab() {
    const tabs = await chrome.tabs.query({ url: ns.portal.definitions.ADDRESS.TAB_PATTERN }).catch(() => []);
    tabs.sort((x, y) => Number(y.active) - Number(x.active) || (y.lastAccessed || 0) - (x.lastAccessed || 0));
    const open = [ns.PORTAL_STATUS.READY, ns.PORTAL_STATUS.EMPTY_CASE, ns.PORTAL_STATUS.EVRAK_TAB_INACTIVE];
    for (const t of tabs) {
      await chrome.runtime.sendMessage({ type: MSG.ENSURE_CONTENT_READY, tabId: t.id, tabUrl: t.url }).catch(() => null);
      const resp = await chrome.tabs.sendMessage(t.id, { type: MSG.GET_STATE }).catch(() => null);
      const st = resp && resp.ok ? resp.state : null;
      if (st && st.caseInfo && st.caseInfo.title && open.includes(st.portalStatus)) return { tab: t, title: st.caseInfo.title, caseHash: st.caseHash || '' };
    }
    return { tab: null, uyap: tabs.length > 0 };
  }

  async function lookForCase() {
    showError('');
    els.loadingBlock.hidden = true;
    els.noCaseBlock.hidden = true;
    const found = await findCaseTab();
    if (!found.tab) {
      showCase('');
      els.caseTitle.textContent = '';
      els.noCaseText.textContent = found.uyap
        ? 'UYAP sekmesinde açık dava dosyası yok. Dava dosyası açıldığında (Dosya Görüntüle) özeti ve evrakları burada görünür.'
        : 'UYAP Vatandaş Portal sekmesi açık değil. Portala giriş yapılıp bir dava dosyası açıldığında (Dosya Görüntüle) özeti ve evrakları burada görünür.';
      els.noCaseBlock.hidden = false;
      return;
    }
    state.tabId = found.tab.id;
    showCase(found.title);
    els.askBlock.hidden = false;
    await setCase(found.title, found.caseHash);
  }

  // ---------- Reading the list ----------
  let scanPoll = null;

  async function readList() {
    showError('');
    els.askBlock.hidden = true;
    els.loadingBlock.hidden = false;
    els.pickerBlock.hidden = true;
    els.bar.hidden = true;
    els.cancelScanBtn.hidden = false;
    els.rescanBtn.hidden = true;
    els.scanStatus.textContent = 'UYAP sekmesindeki liste okunuyor…';
    givenUp = false;
    scanPoll = setInterval(async () => {
      try {
        const resp = await chrome.tabs.sendMessage(state.tabId, { type: MSG.GET_STATE });
        if (resp && resp.ok && resp.state && resp.state.runStatus === RUN_STATUS.SCANNING && resp.state.currentActionText) {
          els.scanStatus.textContent = resp.state.currentActionText;
        }
      } catch {
        // ignore
      }
    }, 1500);
    try {
      const list = await sendToTab(MSG.BUILD_SELECTION_LIST);
      if (!list || !Array.isArray(list.docs)) throw new Error('Evrak listesi alınamadı.');
      state.list = list;
      showCase(list.caseTitle);
      els.loadingBlock.hidden = true;
      els.pickerBlock.hidden = false;
      els.bar.hidden = false;
      buildPicker();
      showStats(list);
      await setCase(list.caseTitle, list.caseHash);
    } catch (err) {
      els.scanStatus.textContent = 'Liste okunamadı.';
      showError(err.message);
      els.rescanBtn.hidden = false;
    } finally {
      clearInterval(scanPoll);
      els.cancelScanBtn.hidden = true;
    }
  }

  // ---------- The picker ----------
  function badge(text, tone, title = '') {
    const b = document.createElement('span');
    b.className = 'badge';
    b.dataset.tone = tone;
    b.textContent = text;
    if (title) b.title = title;
    return b;
  }

  function docLine(doc, isAttachment) {
    const label = document.createElement('label');
    label.className = isAttachment ? 'doc att' : 'doc main';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.dataset.h = doc.h;
    label.appendChild(box);
    const date = document.createElement('span');
    date.className = 'doc-date';
    date.textContent = formatDate(doc.date);
    label.appendChild(date);
    const text = document.createElement('span');
    text.className = 'doc-text';
    const name = document.createElement('span');
    name.className = 'doc-name';
    name.textContent = isAttachment ? (doc.label || `Ek ${doc.attachmentIndex || ''}`.trim()) : doc.label;
    text.appendChild(name);
    const meta = [isAttachment ? '' : doc.type, doc.evrakNo ? `birim evrak no ${doc.evrakNo}` : '', doc.globalNo ? `global no ${doc.globalNo}` : '']
      .filter(Boolean).join(' · ');
    if (meta) {
      const m = document.createElement('span');
      m.className = 'doc-meta';
      m.textContent = meta;
      text.appendChild(m);
    }
    label.appendChild(text);
    const badges = document.createElement('span');
    badges.className = 'doc-badges';
    if (doc.isNew) badges.appendChild(badge('Yeni', 'new', 'Son indirmeden bu yana eklenen evrak'));
    if (doc.done) {
      badges.appendChild(state.list.doneSource === 'folder'
        ? badge('Klasörde', 'done', 'Dosyası seçilen indirme klasöründe bulunuyor')
        : badge('İndirilmiş', 'done', 'İndirme geçmişinde kayıtlı'));
    }
    label.appendChild(badges);
    const line = document.createElement('div');
    line.className = 'doc-line';
    line.appendChild(label);
    line.appendChild(noteTools(doc, isAttachment));
    return { el: line, box };
  }

  // ---------- Notes ----------
  const notesUi = globalThis.UyapDownloader.notesUi;
  const notesLib = globalThis.UyapDownloader.notes;

  /** The notes button of a document line: how many notes it has (opens them) and “add a note”. */
  function noteTools(doc, isAttachment) {
    const tools = document.createElement('span');
    tools.className = 'doc-note-tools';
    const count = document.createElement('button');
    count.type = 'button';
    count.className = 'note-count doc-note-count';
    count.hidden = true;
    count.addEventListener('click', () => showDocNotes(doc.h));
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'note-count doc-note-add';
    const name = isAttachment ? (doc.label || 'Ek') : doc.label;
    add.title = 'Bu evraka not ekle';
    add.setAttribute('aria-label', `${name || 'Evrak'}: not ekle`);
    add.innerHTML = globalThis.UyapDownloader.shell.icon('not');
    add.addEventListener('click', () => addNote(doc));
    // A reminder of the document
    const rem = document.createElement('button');
    rem.type = 'button';
    rem.className = 'note-count doc-rem-add';
    rem.title = 'Bu evrak için hatırlatıcı ekle';
    rem.setAttribute('aria-label', `${name || 'Evrak'}: hatırlatıcı ekle`);
    rem.innerHTML = globalThis.UyapDownloader.shell.icon('zil');
    rem.addEventListener('click', () => addReminder({ doc }));
    tools.append(count, add, rem);
    state.noteTools.set(doc.h, { count, name, rem });
    return tools;
  }

  const docOfList = (h) => (state.list ? state.list.docs.find((d) => d.h === h) : null);

  /** What a note keeps of a document. */
  function noteDoc(d) {
    return { h: d.h, label: d.label, date: d.date, type: d.type, evrakNo: d.evrakNo, globalNo: d.globalNo, att: Boolean(d.isAttachment) };
  }

  function editorOptions(extra) {
    return {
      cases: null,
      docs: state.list ? state.list.docs : null,
      caseHash: state.caseHash,
      ...extra
    };
  }

  async function addNote(d) {
    if (!state.caseHash) return;
    const kase = { h: state.caseHash, title: state.caseTitle };
    const saved = await notesUi.openEditor(editorOptions({ preset: { case: kase, doc: d ? noteDoc(d) : null } }));
    if (saved) await loadNotes();
  }

  async function editNote(note) {
    const saved = await notesUi.openEditor(editorOptions({ note }));
    if (saved) await loadNotes();
  }

  async function deleteNote(note) {
    try {
      if (await notesUi.confirmDelete(note)) await loadNotes();
    } catch (err) {
      notesError(`Not silinemedi: ${err.message}`);
    }
  }

  function notesError(text) {
    $('notesError').textContent = text || '';
    $('notesError').hidden = !text;
  }

  /** The notes of a document in the notes panel are brought into view. */
  function showDocNotes(h) {
    const box = document.getElementById(`docnotes-${h}`);
    if (!box) return;
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    box.dataset.flash = 'true';
    setTimeout(() => { box.dataset.flash = 'false'; }, 1600);
  }

  /** The case is known (from the UYAP tab): its notes are shown. */
  async function setCase(title, hash) {
    const h = hash || (title ? await ns.sha256Hex(ns.buildCaseSignature(title)) : '');
    if (!h) return;
    const changed = h !== state.caseHash;
    state.caseHash = h;
    state.caseTitle = title || state.caseTitle;
    $('notesPanel').hidden = false;
    if (changed) state.notes = [];
    await loadNotes();
    await loadReminders().catch(() => {});
  }

  async function loadNotes() {
    if (!state.caseHash) return;
    try {
      const res = await notesUi.api.list(state.caseHash);
      state.notes = res.notes || [];
      notesError(res.unreadable ? `${fmt(res.unreadable)} not bu Chrome profilinin anahtarıyla okunamadı; gösterilmiyor, değiştirilmedi.` : '');
    } catch (err) {
      notesError(`Notlar okunamadı: ${err.message}`);
    }
    drawNotes();
  }

  function noteCard(n, opts = {}) {
    return notesUi.renderNote(n, { showCase: false, showDoc: opts.showDoc !== false, onEdit: editNote, onDelete: deleteNote, onRemind: (note) => addReminder({ note }) });
  }

  // ---------- Reminders ----------
  const remUi = globalThis.UyapDownloader.remindersUi;
  const remLib = globalThis.UyapDownloader.reminders;

  function remError(text) {
    $('remError').textContent = text || '';
    $('remError').hidden = !text;
  }

  /** A reminder of the case, of one of its documents or of one of its notes. */
  async function addReminder({ doc, note } = {}) {
    if (!state.caseHash) return;
    remError('');
    const kase = { h: state.caseHash, title: state.caseTitle };
    const preset = note ? remUi.presetOfNote(note) : { cases: [kase], docs: doc ? [{ ...noteDoc(doc), c: kase.h }] : [] };
    try {
      const prefs = await remUi.readPrefs();
      const notes = state.notes.map((n) => ({ id: n.id, line: notesLib.firstLine(n.text, 80) }));
      const saved = await remUi.openEditor({ preset, cases: null, notes, docs: state.list ? state.list.docs : null, caseHash: state.caseHash, caseTitle: state.caseTitle, prefs });
      if (!saved) return;
      await remUi.firstUse(saved);
      await loadReminders();
    } catch (err) {
      remError(`Hatırlatıcı eklenemedi: ${err.message}`);
    }
  }

  async function editReminder(rem) {
    remError('');
    const prefs = await remUi.readPrefs();
    const notes = state.notes.map((n) => ({ id: n.id, line: notesLib.firstLine(n.text, 80) }));
    const saved = await remUi.openEditor({ reminder: rem, cases: null, notes, docs: state.list ? state.list.docs : null, caseHash: state.caseHash, caseTitle: state.caseTitle, prefs });
    if (saved) await loadReminders();
  }

  async function deleteReminder(rem) {
    try {
      if (await remUi.confirmDelete(rem)) await loadReminders();
    } catch (err) {
      remError(`Hatırlatıcı silinemedi: ${err.message}`);
    }
  }

  /** The active reminders bound to the case (or to its documents); the ended ones are counted. */
  async function loadReminders() {
    if (!state.caseHash) return;
    let list = [];
    let prefs;
    try {
      const res = await remUi.api.list();
      list = (res.reminders || []).filter((r) => r.links.cases.some((c) => c.h === state.caseHash));
      prefs = await remUi.readPrefs();
      remError(res.unreadable ? `${fmt(res.unreadable)} hatırlatıcı bu Chrome profilinin anahtarıyla okunamadı; gösterilmiyor, değiştirilmedi.` : '');
    } catch (err) {
      remError(`Hatırlatıcılar okunamadı: ${err.message}`);
      return;
    }
    const now = Date.now();
    const sec = remLib.sections(list, now);
    const active = [...sec.due, ...sec.upcoming, ...sec.undated];
    const ended = sec.done.length + sec.stopped.length;
    $('remPanel').hidden = false;
    $('remCount').textContent = fmt(active.length);
    $('remEmpty').hidden = active.length > 0;
    $('remList').replaceChildren(...active.map((r) => remUi.renderReminder(r, {
      now,
      prefs,
      onEdit: editReminder,
      onDelete: deleteReminder,
      onChanged: () => loadReminders().catch(() => {}),
      onError: (e) => remError(e.message)
    })));
    $('remEnded').hidden = !ended;
    $('remEnded').textContent = ended ? `Bu davanın ${fmt(ended)} tamamlanan ya da durdurulan hatırlatıcısı Hatırlatıcılar sayfasındadır.` : '';
    const byDoc = new Map();
    for (const r of active) for (const d of r.links.docs) byDoc.set(d.h, (byDoc.get(d.h) || 0) + 1);
    for (const [h, t] of state.noteTools) {
      const n = byDoc.get(h) || 0;
      if (!t.rem) continue;
      t.rem.dataset.n = String(n);
      t.rem.innerHTML = globalThis.UyapDownloader.shell.icon('zil');
      if (n) t.rem.appendChild(document.createTextNode(fmt(n)));
      t.rem.setAttribute('aria-label', `${t.name || 'Evrak'}: ${n ? `${fmt(n)} etkin hatırlatıcı; ` : ''}hatırlatıcı ekle`);
    }
  }

  function drawNotes() {
    const docHashes = state.list ? new Set(state.list.docs.map((d) => d.h)) : null;
    const g = notesLib.groupForCase(state.notes, state.caseHash, docHashes);
    const total = g.caseNotes.length + g.orphans.length + [...g.docNotes.values()].reduce((a, l) => a + l.length, 0);
    $('notesCount').textContent = fmt(total);
    $('notesEmpty').hidden = total > 0;

    $('caseNotesBox').hidden = !g.caseNotes.length;
    $('caseNotes').replaceChildren(...g.caseNotes.map((n) => noteCard(n)));

    $('docNotesBox').hidden = !g.docNotes.size;
    const groups = [];
    for (const [h, list] of g.docNotes) {
      const d = docOfList(h);
      const box = document.createElement('div');
      box.className = 'doc-notes-group';
      box.id = `docnotes-${h}`;
      const head = document.createElement('div');
      head.className = 'doc-notes-head';
      const ref = document.createElement('span');
      ref.className = 'doc-ref';
      ref.textContent = notesUi.docText(d ? noteDoc(d) : list[0].doc);
      head.appendChild(ref);
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'link';
      add.textContent = 'Bu evraka not ekle';
      add.addEventListener('click', () => addNote(d || list[0].doc));
      head.appendChild(add);
      const items = document.createElement('div');
      items.className = 'note-list';
      items.append(...list.map((n) => noteCard(n, { showDoc: false })));
      box.append(head, items);
      groups.push(box);
    }
    $('docNotes').replaceChildren(...groups);

    $('orphanNotesBox').hidden = !g.orphans.length;
    $('orphanNotes').replaceChildren(...g.orphans.map((n) => noteCard(n)));

    for (const [h, t] of state.noteTools) {
      const n = (g.docNotes.get(h) || []).length;
      t.count.hidden = n === 0;
      t.count.dataset.n = String(n);
      t.count.textContent = `${fmt(n)} not`;
      t.count.setAttribute('aria-label', `${t.name || 'Evrak'}: ${fmt(n)} not, notlarda göster`);
    }
  }

  function buildPicker() {
    const list = state.list;
    const docs = list.docs;
    state.selected = new Set();
    state.groups = sel.buildSelectionTree(docs);
    state.rowViews = [];
    state.groupViews = [];
    state.noteTools = new Map();
    els.tree.textContent = '';

    const mainCount = docs.filter((d) => !d.isAttachment).length;
    els.listSummary.textContent = `${fmt(mainCount)} ana evrak, ${fmt(docs.length - mainCount)} ek (${fmt(list.totalPages)} sayfa).`;
    const ni = list.newInfo;
    const newCount = docs.filter((d) => d.isNew).length;
    if (ni && ni.baseline !== sel.BASELINE.NONE) {
      els.newSummary.hidden = false;
      const since = ni.baseline === sel.BASELINE.KNOWN && ni.at ? `son indirmeden (${formatTimestamp(ni.at)})` : 'son indirmeden';
      els.newSummary.textContent = newCount > 0
        ? `${since.charAt(0).toLocaleUpperCase('tr')}${since.slice(1)} bu yana ${fmt(newCount)} yeni evrak var; “Yeni” işaretiyle gösterilir.`
        : `${since.charAt(0).toLocaleUpperCase('tr')}${since.slice(1)} bu yana yeni evrak yok.`;
    } else {
      els.newSummary.hidden = true;
    }
    els.onlyNewRow.hidden = newCount === 0;
    els.onlyNew.checked = false;
    els.doneNote.hidden = false;
    els.doneNote.textContent = list.doneSource === 'folder'
      ? '“Klasörde” işareti, dosyası seçilen indirme klasöründe bulunan evrakları gösterir. “Daha önce indirilen evrakları atla” ayarı açıksa bu evraklar seçilse de yeniden indirilmez.'
      : `“İndirilmiş” işareti, indirme geçmişinde kayıtlı evrakları gösterir. “Daha önce indirilen evrakları atla” ayarı açıksa bu evraklar seçilse de yeniden indirilmez.${list.doneMessage ? ` (${list.doneMessage})` : ''}`;

    // Types
    state.allTypes = sel.listDocumentTypes(docs);
    state.checkedTypes = new Set(state.allTypes.map((t) => t.type));
    els.typesList.textContent = '';
    for (const t of state.allTypes) {
      const lab = document.createElement('label');
      lab.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = true;
      box.dataset.type = t.type;
      box.addEventListener('change', () => {
        if (box.checked) state.checkedTypes.add(t.type);
        else state.checkedTypes.delete(t.type);
        applyFilter();
      });
      const span = document.createElement('span');
      span.textContent = `${t.type || 'Türü belirtilmemiş'} (${fmt(t.count)})`;
      lab.append(box, span);
      els.typesList.appendChild(lab);
    }

    state.groups.forEach((g, gi) => {
      const det = document.createElement('details');
      det.className = 'group';
      det.open = true;
      const sum = document.createElement('summary');
      const gbox = document.createElement('input');
      gbox.type = 'checkbox';
      gbox.setAttribute('aria-label', `${g.folder || 'Dava klasörü'} klasöründeki görünen evrakları seç`);
      gbox.addEventListener('click', (e) => e.stopPropagation());
      const gname = document.createElement('span');
      gname.className = 'group-name';
      gname.textContent = g.folder || 'Dava klasörü';
      const gcount = document.createElement('span');
      gcount.className = 'group-count muted';
      sum.append(gbox, gname, gcount);
      det.appendChild(sum);
      const body = document.createElement('div');
      body.className = 'group-body';
      det.appendChild(body);
      els.tree.appendChild(det);
      const gview = { det, gbox, gcount, rows: [] };
      state.groupViews.push(gview);

      for (const row of g.mains) {
        const wrap = document.createElement('div');
        wrap.className = 'row';
        const main = docLine(row.doc, Boolean(row.doc.isAttachment));
        wrap.appendChild(main.el);
        const attEls = [];
        for (const a of row.attachments) {
          const av = docLine(a, true);
          wrap.appendChild(av.el);
          attEls.push({ ...av, doc: a });
        }
        body.appendChild(wrap);
        const view = { row, wrap, mainBox: main.box, attEls, groupIndex: gi, visible: true };
        state.rowViews.push(view);
        gview.rows.push(view);

        main.box.addEventListener('change', () => {
          setChecked(row.doc.h, main.box.checked);
          for (const a of attEls) setChecked(a.doc.h, main.box.checked);
          syncChecks();
        });
        for (const a of attEls) {
          a.box.addEventListener('change', () => {
            setChecked(a.doc.h, a.box.checked);
            syncChecks();
          });
        }
      }

      gbox.addEventListener('change', () => {
        const on = gbox.checked;
        for (const v of gview.rows) if (v.visible) setRow(v, on);
        syncChecks();
      });
    });

    applyFilter();
  }

  function setChecked(h, on) {
    if (on) state.selected.add(h);
    else state.selected.delete(h);
  }

  function setRow(view, on) {
    setChecked(view.row.doc.h, on);
    for (const a of view.attEls) setChecked(a.doc.h, on);
  }

  function currentFilter() {
    const allTypesChecked = state.checkedTypes.size === state.allTypes.length;
    return {
      types: allTypesChecked ? null : state.checkedTypes,
      from: els.from.value || '',
      to: els.to.value || '',
      text: els.q.value || '',
      onlyNew: els.onlyNew.checked
    };
  }

  function applyFilter() {
    const filter = currentFilter();
    // An empty type set shows nothing (every type unticked).
    const noType = state.checkedTypes.size === 0 && state.allTypes.length > 0;
    const notDone = els.onlyNotDone.checked;
    let shown = 0;
    for (const v of state.rowViews) {
      let ok = !noType && sel.rowMatchesFilter(v.row, filter);
      if (ok && notDone) ok = !v.row.doc.done || v.row.attachments.some((a) => !a.done);
      v.visible = ok;
      v.wrap.hidden = !ok;
      if (ok) shown += 1;
    }
    for (const g of state.groupViews) {
      const vis = g.rows.filter((v) => v.visible).length;
      g.det.hidden = vis === 0;
      g.gcount.textContent = `${fmt(vis)} evrak`;
    }
    els.shownText.textContent = `${fmt(shown)} / ${fmt(state.rowViews.length)} ana evrak gösteriliyor`;
    els.typesSummary.textContent = state.checkedTypes.size === state.allTypes.length
      ? 'tümü'
      : `${fmt(state.checkedTypes.size)} / ${fmt(state.allTypes.length)} tür`;
    syncChecks();
  }

  function syncChecks() {
    for (const v of state.rowViews) {
      const hs = [v.row.doc.h, ...v.attEls.map((a) => a.doc.h)];
      const n = hs.filter((h) => state.selected.has(h)).length;
      v.mainBox.checked = state.selected.has(v.row.doc.h);
      // Partly chosen (the main document without some attachments, or attachments only).
      v.mainBox.indeterminate = n > 0 && n < hs.length;
      for (const a of v.attEls) a.box.checked = state.selected.has(a.doc.h);
    }
    for (const g of state.groupViews) {
      const vis = g.rows.filter((v) => v.visible);
      const hs = vis.flatMap((v) => [v.row.doc.h, ...v.attEls.map((a) => a.doc.h)]);
      const n = hs.filter((h) => state.selected.has(h)).length;
      g.gbox.checked = hs.length > 0 && n === hs.length;
      g.gbox.indeterminate = n > 0 && n < hs.length;
    }
    const c = sel.selectionCounts(state.list ? state.list.docs : [], state.selected);
    els.selectedText.textContent = c.total === 0
      ? 'Seçili evrak yok'
      : `${fmt(c.total)} evrak seçildi (${fmt(c.main)} ana evrak, ${fmt(c.attachments)} ek)`;
    els.startBtn.disabled = c.total === 0;
  }

  function resetFilters() {
    els.q.value = '';
    els.from.value = '';
    els.to.value = '';
    els.onlyNew.checked = false;
    els.onlyNotDone.checked = false;
    state.checkedTypes = new Set(state.allTypes.map((t) => t.type));
    for (const box of els.typesList.querySelectorAll('input[type=checkbox]')) box.checked = true;
    applyFilter();
  }

  // ---------- Start ----------
  /** The chosen download folder must be accessible (the click is the required user gesture). */
  async function ensureLocationAccess() {
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
    if (!rec || !rec.handle) return true;
    let permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    // Chrome's answer may open the other folders too: the background is told (shared/folder-places.js)
    const asked = permission !== 'granted';
    if (asked) permission = await folderPermission(rec.handle, true).catch(() => 'denied');
    if (permission === 'granted') {
      await chrome.runtime.sendMessage({ type: asked ? MSG.FOLDERS_RENEWED : MSG.ENSURE_WRITER }).catch(() => null);
      return true;
    }
    return false;
  }

  const ns = globalThis.UyapDownloader;
  let noticeOfPage = null;

  async function start() {
    showError('');
    els.startBtn.disabled = true;
    try {
      noticeOfPage = noticeOfPage || ns.createWatchNotice();
      if (!(await ns.pageRefreshUi.beforeLongRun(noticeOfPage).catch(() => false))) return;
      if (!(await ensureLocationAccess())) {
        throw new Error('Seçilen indirme klasörüne yazma izni verilmedi. İzin, Ayarlar sayfasında İndirme › İndirme yeri › “İzni yenile” ile de verilebilir.');
      }
      const selection = Array.from(state.selected);
      await chrome.tabs.update(state.tabId, { active: true });
      const tab = await chrome.tabs.get(state.tabId);
      if (tab && typeof tab.windowId === 'number') {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      const st = await sendToTab(MSG.START_BATCH, { selection, caseHash: state.list.caseHash, query: state.list.query });
      els.startStatus.textContent = st && st.queuedText ? st.queuedText : 'İndirme UYAP sekmesinde başladı; ilerleme eklenti penceresinde ve UYAP sayfasının sağ altında görünür.';
    } catch (err) {
      showError(`İndirme başlatılamadı: ${err.message}`);
    } finally {
      els.startBtn.disabled = state.selected.size === 0;
    }
  }

  // ---------- Wiring ----------
  for (const el of [els.q, els.from, els.to, els.onlyNew, els.onlyNotDone]) {
    el.addEventListener('input', applyFilter);
    el.addEventListener('change', applyFilter);
  }
  els.typesAll.addEventListener('click', () => {
    state.checkedTypes = new Set(state.allTypes.map((t) => t.type));
    for (const box of els.typesList.querySelectorAll('input[type=checkbox]')) box.checked = true;
    applyFilter();
  });
  els.typesNone.addEventListener('click', () => {
    state.checkedTypes = new Set();
    for (const box of els.typesList.querySelectorAll('input[type=checkbox]')) box.checked = false;
    applyFilter();
  });
  els.resetFilters.addEventListener('click', resetFilters);
  // Enter in a filter must not send the form: the page would load again and lose the choice.
  document.getElementById('filters').addEventListener('submit', (event) => event.preventDefault());
  els.selectShown.addEventListener('click', () => {
    for (const v of state.rowViews) if (v.visible) setRow(v, true);
    syncChecks();
  });
  els.unselectShown.addEventListener('click', () => {
    for (const v of state.rowViews) if (v.visible) setRow(v, false);
    syncChecks();
  });
  els.expandAll.addEventListener('click', () => state.groupViews.forEach((g) => { g.det.open = true; }));
  els.collapseAll.addEventListener('click', () => state.groupViews.forEach((g) => { g.det.open = false; }));
  els.cancelScanBtn.addEventListener('click', () => {
    givenUp = true;
    // While it waits, what the UYAP tab reads belongs to another work
    if (!globalThis.UyapDownloader.workTurn.isWaiting()) chrome.tabs.sendMessage(state.tabId, { type: MSG.CANCEL_SCAN }).catch(() => {});
  });
  els.rescanBtn.addEventListener('click', readList);
  els.readListBtn.addEventListener('click', readList);
  els.recheckBtn.addEventListener('click', lookForCase);
  els.startBtn.addEventListener('click', start);
  $('addCaseNoteBtn').addEventListener('click', () => addNote(null));
  $('notesPageBtn').addEventListener('click', () => {
    ns.shell.openPage('notes', { query: `?dava=${state.caseHash}` });
  });
  notesUi.onChange(loadNotes);
  $('addCaseRemBtn').addEventListener('click', () => addReminder({}));
  $('remPageBtn').addEventListener('click', () => {
    ns.shell.openPage('reminders', { query: `?dava=${state.caseHash}` });
  });
  remUi.onChange(() => loadReminders().catch(() => {}));
  // #notlar / #yeni-not (from the extension window): the notes, or a new note of the case
  async function fromAddress() {
    const want = window.location.hash;
    if (!want || !state.caseHash) return;
    history.replaceState(null, '', window.location.pathname + window.location.search);
    $('notesPanel').scrollIntoView({ block: 'start' });
    if (want === '#yeni-not') await addNote(null);
  }
  window.addEventListener('hashchange', fromAddress);

  async function init() {
    if (!isAgreementAccepted(await readAgreementRecord())) {
      showError(AGREEMENT_REQUIRED_MESSAGE);
      els.loadingBlock.hidden = true;
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const tabId = Number.parseInt(params.get('tabId') || '', 10);
    if (!Number.isFinite(tabId) || tabId <= 0) {
      // From the menu: the open case is looked for; its list is read only when asked.
      await lookForCase();
      await fromAddress();
      return;
    }
    state.tabId = tabId;
    // The case's notes are shown while its list is read.
    chrome.tabs.sendMessage(tabId, { type: MSG.GET_STATE }).then((resp) => {
      const st = resp && resp.ok ? resp.state : null;
      if (st && st.caseInfo && st.caseInfo.title && !state.caseHash) setCase(st.caseInfo.title, st.caseHash || '');
    }).catch(() => {});
    await readList();
  }

  init();
})();
