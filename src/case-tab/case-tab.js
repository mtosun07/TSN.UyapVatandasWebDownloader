/**
 * The Notlar and Hatırlatıcılar tabs of the case window: ?k=notlar or ?k=hatirlaticilar.
 *
 * The frame learns the tab it is in from Chrome and asks that UYAP tab which case is open (its title
 * and digest, as the Açık dava page does); the notes and reminders of the case are asked of the
 * background like on every page of Kâtip. A note of a document is started from the Evrak tab's row:
 * the UYAP tab says so with CASE_TAB_ACTION, which is taken only from the tab the frame is in.
 */
(function initKatipCaseTab() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG, isAgreementAccepted, readAgreementRecord, AGREEMENT_REQUIRED_MESSAGE } = ns;
  const notesUi = ns.notesUi;
  const remUi = ns.remindersUi;
  const remLib = ns.reminders;
  const notesLib = ns.notes;

  const $ = (id) => document.getElementById(id);
  const kind = new URLSearchParams(location.search).get('k') === 'hatirlaticilar' ? 'reminders' : 'notes';
  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);
  const state = { tabId: null, caseHash: '', caseTitle: '', notes: [] };

  function showError(text) {
    $('errorBox').textContent = text || '';
    $('errorBox').hidden = !text;
  }

  $('tabName').textContent = kind === 'notes' ? 'Notlar' : 'Hatırlatıcılar';
  $('addBtn').textContent = kind === 'notes' ? 'Not ekle' : 'Hatırlatıcı ekle';

  const kase = () => ({ h: state.caseHash, title: state.caseTitle });

  /* ---------- notes ---------- */

  async function loadNotes() {
    const res = await notesUi.api.list(state.caseHash);
    state.notes = res.notes || [];
    showError(res.unreadable ? `${fmt(res.unreadable)} not bu Chrome profilinin anahtarıyla okunamadı; gösterilmiyor, değiştirilmedi.` : '');
    if (kind !== 'notes') return;
    $('tabCount').textContent = fmt(state.notes.length);
    $('emptyBox').textContent = 'Bu davanın notu yok.';
    $('emptyBox').hidden = state.notes.length > 0;
    $('list').replaceChildren(...state.notes.map((n) => notesUi.renderNote(n, {
      showCase: false,
      showDoc: true,
      onEdit: async (note) => { if (await notesUi.openEditor({ note, cases: null, docs: null, caseHash: state.caseHash })) await loadNotes(); },
      onDelete: async (note) => {
        try {
          if (await notesUi.confirmDelete(note)) await loadNotes();
        } catch (err) {
          showError(`Not silinemedi: ${err.message}`);
        }
      },
      onRemind: (note) => addReminder({ note })
    })));
  }

  async function addNote(doc = null) {
    const saved = await notesUi.openEditor({ cases: null, docs: null, caseHash: state.caseHash, preset: { case: kase(), doc } });
    if (saved) await loadNotes();
  }

  /* ---------- reminders ---------- */

  async function loadReminders() {
    const res = await remUi.api.list();
    const list = (res.reminders || []).filter((r) => r.links.cases.some((c) => c.h === state.caseHash));
    const prefs = await remUi.readPrefs();
    showError(res.unreadable ? `${fmt(res.unreadable)} hatırlatıcı bu Chrome profilinin anahtarıyla okunamadı; gösterilmiyor, değiştirilmedi.` : '');
    const now = Date.now();
    const sec = remLib.sections(list, now);
    const active = [...sec.due, ...sec.upcoming, ...sec.undated];
    const ended = sec.done.length + sec.stopped.length;
    $('tabCount').textContent = fmt(active.length);
    $('emptyBox').textContent = 'Bu davanın etkin hatırlatıcısı yok.';
    $('emptyBox').hidden = active.length > 0;
    $('list').replaceChildren(...active.map((r) => remUi.renderReminder(r, {
      now,
      prefs,
      onEdit: async (rem) => {
        const saved = await remUi.openEditor({ reminder: rem, cases: null, notes: noteLines(), docs: null, caseHash: state.caseHash, caseTitle: state.caseTitle, prefs: await remUi.readPrefs() });
        if (saved) await loadReminders();
      },
      onDelete: async (rem) => {
        try {
          if (await remUi.confirmDelete(rem)) await loadReminders();
        } catch (err) {
          showError(`Hatırlatıcı silinemedi: ${err.message}`);
        }
      },
      onChanged: () => loadReminders().catch(() => {}),
      onError: (e) => showError(e.message)
    })));
    $('endedBox').hidden = !ended;
    $('endedBox').textContent = ended ? `Bu davanın ${fmt(ended)} tamamlanan ya da durdurulan hatırlatıcısı Hatırlatıcılar sayfasındadır.` : '';
  }

  const noteLines = () => state.notes.map((n) => ({ id: n.id, line: notesLib.firstLine(n.text, 80) }));

  async function addReminder({ doc = null, note = null } = {}) {
    try {
      const preset = note ? remUi.presetOfNote(note) : { cases: [kase()], docs: doc ? [{ ...doc, c: state.caseHash }] : [] };
      const saved = await remUi.openEditor({ preset, cases: null, notes: noteLines(), docs: null, caseHash: state.caseHash, caseTitle: state.caseTitle, prefs: await remUi.readPrefs() });
      if (!saved) return;
      await remUi.firstUse(saved);
      if (kind === 'reminders') await loadReminders();
    } catch (err) {
      showError(`Hatırlatıcı eklenemedi: ${err.message}`);
    }
  }

  /* ---------- the case of the UYAP tab ---------- */

  async function load() {
    if (!state.caseHash) return;
    try {
      await loadNotes();
      if (kind === 'reminders') await loadReminders();
    } catch (err) {
      showError(err.message);
    }
  }

  async function findCase() {
    const resp = await chrome.tabs.sendMessage(state.tabId, { type: MSG.CASE_TAB_CASE }).catch(() => null);
    const st = resp && resp.ok ? resp.state : null;
    const title = st ? String(st.title || '') : '';
    const h = st && /^[0-9a-f]{16,128}$/i.test(String(st.caseHash || '')) ? st.caseHash : '';
    $('waitBox').hidden = Boolean(h);
    $('addBtn').disabled = !h;
    if (!h || h === state.caseHash) return;
    state.caseHash = h;
    state.caseTitle = title;
    await load();
  }

  $('addBtn').addEventListener('click', () => (kind === 'notes' ? addNote() : addReminder()));
  $('pageBtn').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: MSG.PORTAL_OPEN_PAGE, page: kind === 'notes' ? 'notes' : 'reminders', caseHash: state.caseHash }).catch(() => {});
  });
  notesUi.onChange(() => load());
  remUi.onChange(() => { if (kind === 'reminders') loadReminders().catch(() => {}); });

  // From the Evrak tab of the same UYAP tab: a note or a reminder of one document. The frame answers
  // once it has its tab and case ({ ok }), so the tab asks again while the frame is loading; a frame
  // of another tab does not answer.
  let ready = null;
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.type !== MSG.CASE_TAB_ACTION || msg.k !== kind) return false;
    if (!sender || !sender.tab || (state.tabId !== null && sender.tab.id !== state.tabId)) return false;
    const d = msg.doc && typeof msg.doc === 'object' ? msg.doc : null;
    const doc = d && /^[0-9a-f]{16,128}$/i.test(String(d.h || '')) ? {
      h: String(d.h), label: String(d.label || ''), date: String(d.date || ''), type: String(d.type || ''),
      evrakNo: String(d.evrakNo || ''), globalNo: String(d.globalNo || ''), att: d.att === true
    } : null;
    (ready || Promise.resolve()).then(async () => {
      if (sender.tab.id !== state.tabId) return sendResponse({ ok: false });
      await findCase();
      if (!state.caseHash) return sendResponse({ ok: false });
      if (kind === 'notes') addNote(doc);
      else addReminder({ doc });
      sendResponse({ ok: true });
    }).catch(() => sendResponse({ ok: false }));
    return true;
  });

  async function init() {
    if (!isAgreementAccepted(await readAgreementRecord())) {
      showError(AGREEMENT_REQUIRED_MESSAGE);
      $('waitBox').hidden = true;
      return;
    }
    const tab = await chrome.tabs.getCurrent().catch(() => null);
    if (!tab) {
      showError('Bu sayfa yalnızca UYAP sekmesindeki dava dosyası penceresinde açılır.');
      $('waitBox').hidden = true;
      return;
    }
    state.tabId = tab.id;
    await findCase();
    // Another case may be opened in the same window
    setInterval(() => { if (document.visibilityState === 'visible') findCase().catch(() => {}); }, 3000);
  }

  ready = init().catch((err) => showError(err.message));
})();
