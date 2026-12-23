/**
 * The notes of the extension's pages: asking the service worker (the only one that reads and
 * writes them, shared/notes.js), a note as shown in a list, the editor and the question before a
 * note is deleted. Used by the Notlar page, the Açık dava page, the case index page and the tables
 * of the downloaded and the watched cases.
 *
 * Nothing typed is lost without a question: the editor asks before unsaved text is left, and the
 * page says it holds unfinished work (ui/shell.js setBusy) while the editor is open.
 */
(function initNotesUi(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const MSG = ns.MSG || {};
  const lib = ns.notes || null;

  async function send(type, payload = {}) {
    const resp = await chrome.runtime.sendMessage({ type, ...payload }).catch((err) => ({ ok: false, error: err && err.message }));
    if (!resp || !resp.ok) {
      const err = new Error((resp && resp.error) || 'Notlar okunamadı; eklenti yeniden yüklenmiş olabilir.');
      if (resp && resp.unreadable) err.code = 'UNREADABLE';
      throw err;
    }
    return resp;
  }

  const api = {
    list: (c) => send(MSG.NOTES_LIST, c ? { c } : {}),
    counts: () => send(MSG.NOTES_COUNT),
    cases: () => send(MSG.NOTES_CASES).then((r) => r.cases || []),
    save: (note) => send(MSG.NOTE_SAVE, { note }).then((r) => r.note),
    remove: (id) => send(MSG.NOTE_DELETE, { id })
  };

  /** Calls fn when a note was saved or deleted anywhere (another page or tab included). */
  function onChange(fn) {
    let timer = null;
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || msg.type !== MSG.NOTES_CHANGED) return false;
      clearTimeout(timer);
      timer = setTimeout(fn, 150);
      return false;
    });
  }

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  function formatTime(ms) {
    if (!ms) return '';
    try {
      return new Date(ms).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function formatDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  }

  const firstLine = (text, max) => (lib ? lib.firstLine(text, max) : String(text || '').split('\n')[0]);

  /** What a note is about: "Dava notu", "Evrak notu" or "Bağımsız not". */
  function kindOf(note) {
    if (note && note.doc) return { text: 'Evrak notu', tone: 'accent' };
    if (note && note.case) return { text: 'Dava notu', tone: 'ok' };
    return { text: 'Bağımsız not', tone: '' };
  }

  /** The document of a note in one line: "05.03.2025 · Bilirkişi Raporu · evrak no 12". */
  function docText(doc) {
    if (!doc) return '';
    return [formatDate(doc.date), doc.label || (doc.att ? 'Ek' : 'Evrak'), doc.type && doc.type !== doc.label ? doc.type : '', doc.evrakNo ? `birim evrak no ${doc.evrakNo}` : '']
      .filter(Boolean).join(' · ');
  }

  const caseTitle = (c) => (c && c.title) || 'Adı bilinmeyen dava';

  function el(tag, cls, text) {
    const e = root.document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function button(text, cls, onClick) {
    const b = el('button', cls, text);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  /**
   * A note as shown in a list.
   * @param {object} note
   * @param {{ showCase?: boolean, showDoc?: boolean, onEdit?: Function, onDelete?: Function, onOpenCase?: Function, lines?: number }} [opts]
   */
  function renderNote(note, opts = {}) {
    const art = el('article', 'note-card');
    art.dataset.id = note.id;
    const head = el('header', 'note-head');
    const k = kindOf(note);
    const badge = el('span', 'badge', k.text);
    if (k.tone) badge.dataset.tone = k.tone;
    head.appendChild(badge);
    const about = el('span', 'note-about');
    if (note.case && opts.showCase !== false) {
      if (opts.onOpenCase) about.appendChild(button(caseTitle(note.case), 'link note-case', () => opts.onOpenCase(note.case)));
      else about.appendChild(el('span', 'note-case', caseTitle(note.case)));
    }
    if (note.doc && opts.showDoc !== false) about.appendChild(el('span', 'note-doc', docText(note.doc)));
    if (about.childNodes.length) head.appendChild(about);
    art.appendChild(head);

    const text = el('p', 'note-text', note.text);
    art.appendChild(text);
    const lines = String(note.text || '').split('\n').length;
    if (lines > (opts.lines || 6) || String(note.text || '').length > 600) {
      text.dataset.clamp = 'true';
      const more = button('Tamamını göster', 'link note-more', () => {
        const open = text.dataset.clamp === 'true';
        text.dataset.clamp = open ? 'false' : 'true';
        more.textContent = open ? 'Kısalt' : 'Tamamını göster';
      });
      art.appendChild(more);
    }

    const foot = el('footer', 'note-foot');
    const when = note.up && note.up !== note.at
      ? `Yazıldı ${formatTime(note.at)} · değiştirildi ${formatTime(note.up)}`
      : `Yazıldı ${formatTime(note.at)}`;
    foot.appendChild(el('span', 'muted small', when));
    const tools = el('span', 'toolbar');
    if (opts.onRemind) tools.appendChild(button('Hatırlatıcı ekle', 'btn btn-quiet btn-sm note-remind', () => opts.onRemind(note)));
    if (opts.onEdit) tools.appendChild(button('Düzenle', 'btn btn-quiet btn-sm note-edit', () => opts.onEdit(note)));
    if (opts.onDelete) tools.appendChild(button('Sil', 'btn btn-quiet btn-sm btn-danger-text note-delete', () => opts.onDelete(note)));
    foot.appendChild(tools);
    art.appendChild(foot);
    return art;
  }

  /**
   * The notes of a case in a table row (downloaded and watched cases): how many (opens them on the
   * Notlar page) and “add a note” (a new note of that case there).
   */
  function caseNoteTools(h, n, name) {
    const box = el('span', 'case-notes');
    const open = (query) => {
      const shell = ns.shell;
      if (shell && shell.openPage) shell.openPage('notes', { query });
    };
    if (n > 0) {
      const count = button('', 'note-count case-note-count', () => open(`?dava=${h}`));
      count.dataset.n = String(n);
      count.innerHTML = ns.shell ? ns.shell.icon('not') : '';
      count.appendChild(root.document.createTextNode(`${fmt(n)} not`));
      count.setAttribute('aria-label', `${name || 'Dava'}: ${fmt(n)} not, Notlar sayfasında göster`);
      count.title = 'Notları göster';
      box.appendChild(count);
    }
    const add = button('', 'note-count case-note-add', () => open(`?dava=${h}#yeni`));
    add.innerHTML = ns.shell ? ns.shell.icon('not') : '';
    if (n > 0) add.appendChild(root.document.createTextNode('+'));
    else add.appendChild(root.document.createTextNode('Not ekle'));
    add.setAttribute('aria-label', `${name || 'Dava'}: not ekle`);
    add.title = 'Bu davaya not ekle';
    box.appendChild(add);
    return box;
  }

  /* ---------------------------------------------------------------- dialogs */

  function host() {
    return root.document.querySelector('.app, .task') || root.document.body;
  }

  /**
   * A question with two answers; resolves true for the first.
   * @param {{ title: string, text: string, ok: string, cancel?: string, danger?: boolean }} q
   */
  function ask(q) {
    return new Promise((resolve) => {
      const dlg = el('dialog', 'dialog dialog-ask');
      dlg.setAttribute('aria-labelledby', 'katipAskTitle');
      const h = el('h2', 'dialog-title', q.title);
      h.id = 'katipAskTitle';
      const p = el('p', '', q.text);
      const row = el('div', 'btn-row');
      const yes = button(q.ok, `btn ${q.danger ? 'btn-secondary btn-danger-text' : 'btn-primary'}`);
      const no = button(q.cancel || 'Vazgeç', 'btn btn-quiet');
      row.append(yes, no);
      dlg.append(h, p, row);
      host().appendChild(dlg);
      let answered = false;
      const done = (v) => {
        if (answered) return;
        answered = true;
        dlg.close();
        dlg.remove();
        resolve(v);
      };
      yes.addEventListener('click', () => done(true));
      no.addEventListener('click', () => done(false));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      dlg.showModal();
      no.focus();
    });
  }

  /** Asks before a note is deleted; deletes it on yes. Resolves true when it was deleted. */
  async function confirmDelete(note) {
    const line = firstLine(note.text, 80);
    // Reminders bound to the note are named; they stay, only their link to the note goes.
    let bound = 0;
    if (MSG.REMINDERS_COUNT) {
      const c = await chrome.runtime.sendMessage({ type: MSG.REMINDERS_COUNT }).catch(() => null);
      bound = c && c.ok && c.byNote ? c.byNote[note.id] || 0 : 0;
    }
    const remText = bound ? ` Bu nota bağlı ${fmt(bound)} hatırlatıcı var: hatırlatıcılar silinmez, yalnızca bu nota bağlantıları kaldırılır.` : '';
    const yes = await ask({
      title: 'Not silinsin mi?',
      text: `“${line}” ile başlayan not silinecek. Silinen not geri getirilemez.${note.case ? ' Dava ve evrak kayıtlarına dokunulmaz.' : ''}${remText}`,
      ok: 'Notu sil',
      danger: true
    });
    if (!yes) return false;
    await api.remove(note.id);
    return true;
  }

  function optionOf(value, text, selected) {
    const o = el('option', '', text);
    o.value = value;
    if (selected) o.selected = true;
    return o;
  }

  /**
   * The editor of a note (new or an edit). Resolves the note as saved, or null when left.
   * @param {{
   *   note?: object,                 the note to edit (none: a new note)
   *   preset?: { case?: object, doc?: object },  the links of a new note
   *   cases?: Array<{h,title}>|null, the cases the note can be bound to (null: the case cannot be changed, only removed)
   *   docs?: Array<object>|null,     the documents of the case (null: the document cannot be changed, only removed)
   * }} opts
   */
  function openEditor(opts = {}) {
    const editing = Boolean(opts.note);
    const start = editing
      ? { text: opts.note.text, case: opts.note.case || null, doc: opts.note.doc || null }
      : { text: '', case: (opts.preset && opts.preset.case) || null, doc: (opts.preset && opts.preset.doc) || null };
    let kase = start.case;
    let doc = start.doc;

    return new Promise((resolve) => {
      const dlg = el('dialog', 'dialog note-dialog');
      dlg.setAttribute('aria-labelledby', 'katipNoteTitle');
      const h = el('h2', 'dialog-title', editing ? 'Notu düzenle' : 'Yeni not');
      h.id = 'katipNoteTitle';
      const form = el('form', 'note-form');
      form.method = 'dialog';

      const textLabel = el('label', 'note-field');
      textLabel.appendChild(el('span', 'field-label', 'Not'));
      const area = el('textarea', 'note-area');
      area.rows = 10;
      area.value = start.text;
      area.setAttribute('aria-describedby', 'katipNoteHint');
      textLabel.appendChild(area);
      const hint = el('p', 'muted small', 'Not yalnızca bu bilgisayarda, şifreli olarak saklanır; dava klasörüne, dizin dosyalarına ve ZIP’e yazılmaz. Uzunluk sınırı yoktur.');
      hint.id = 'katipNoteHint';

      const links = el('fieldset', 'note-links');
      links.appendChild(el('legend', 'field-label', 'Bağlantı'));
      const caseRow = el('div', 'note-link-row');
      const docRow = el('div', 'note-link-row');
      links.append(caseRow, docRow);

      const error = el('p', 'notice');
      error.dataset.tone = 'error';
      error.setAttribute('role', 'alert');
      error.hidden = true;

      const row = el('div', 'btn-row');
      const saveBtn = button('Kaydet', 'btn btn-primary');
      saveBtn.type = 'submit';
      const cancelBtn = button('Vazgeç', 'btn btn-quiet');
      row.append(saveBtn, cancelBtn);
      form.append(textLabel, hint, links, error, row);
      dlg.append(h, form);

      function drawCase() {
        caseRow.textContent = '';
        caseRow.appendChild(el('span', 'note-link-name', 'Dava'));
        if (Array.isArray(opts.cases)) {
          const select = el('select', 'note-case-select');
          select.setAttribute('aria-label', 'Notun bağlı olduğu dava');
          select.appendChild(optionOf('', 'Hiçbir davaya bağlı değil (bağımsız not)', !kase));
          const known = opts.cases.some((c) => kase && c.h === kase.h);
          if (kase && !known) select.appendChild(optionOf(kase.h, caseTitle(kase), true));
          for (const c of opts.cases) select.appendChild(optionOf(c.h, caseTitle(c), Boolean(kase && c.h === kase.h)));
          select.addEventListener('change', () => {
            const next = select.value ? (opts.cases.find((c) => c.h === select.value) || kase) : null;
            if (!next || !kase || next.h !== kase.h) doc = null;
            kase = next;
            drawDoc();
          });
          caseRow.appendChild(select);
        } else if (kase) {
          caseRow.appendChild(el('span', 'note-link-value', caseTitle(kase)));
          caseRow.appendChild(button('Bağlantıyı kaldır', 'link note-unlink-case', () => {
            kase = null;
            doc = null;
            drawCase();
            drawDoc();
          }));
        } else {
          caseRow.appendChild(el('span', 'note-link-value muted', 'Hiçbir davaya bağlı değil (bağımsız not)'));
        }
      }

      function drawDoc() {
        docRow.textContent = '';
        docRow.appendChild(el('span', 'note-link-name', 'Evrak'));
        const sameCaseDocs = Array.isArray(opts.docs) && kase && opts.caseHash === kase.h;
        if (sameCaseDocs) {
          const select = el('select', 'note-doc-select');
          select.setAttribute('aria-label', 'Notun bağlı olduğu evrak');
          select.appendChild(optionOf('', 'Hiçbir evraka bağlı değil (dava notu)', !doc));
          const known = opts.docs.some((d) => doc && d.h === doc.h);
          if (doc && !known) select.appendChild(optionOf(doc.h, `${docText(doc)} (listede bulunamadı)`, true));
          let group = null;
          let groupName = null;
          for (const d of opts.docs) {
            const g = (d.folders && d.folders.length ? d.folders[d.folders.length - 1] : '') || 'Dava klasörü';
            if (g !== groupName) {
              groupName = g;
              group = el('optgroup');
              group.label = g;
              select.appendChild(group);
            }
            group.appendChild(optionOf(d.h, `${d.isAttachment ? '— ' : ''}${docText({ ...d, att: d.isAttachment })}`, Boolean(doc && d.h === doc.h)));
          }
          select.addEventListener('change', () => {
            const d = opts.docs.find((x) => x.h === select.value);
            doc = d ? { h: d.h, label: d.label, date: d.date, type: d.type, evrakNo: d.evrakNo, globalNo: d.globalNo, att: Boolean(d.isAttachment) } : (select.value && doc && doc.h === select.value ? doc : null);
          });
          docRow.appendChild(select);
        } else if (doc) {
          docRow.appendChild(el('span', 'note-link-value', docText(doc)));
          docRow.appendChild(button('Bağlantıyı kaldır', 'link note-unlink-doc', () => {
            doc = null;
            drawDoc();
          }));
        } else {
          docRow.appendChild(el('span', 'note-link-value muted', kase
            ? 'Hiçbir evraka bağlı değil. Evrak, dava UYAP’ta açıkken Açık dava sayfasında bağlanır.'
            : 'Evrak notu için önce bir dava seçilmelidir.'));
        }
      }

      drawCase();
      drawDoc();

      const dirty = () => area.value !== start.text
        || (kase ? kase.h : '') !== (start.case ? start.case.h : '')
        || (doc ? doc.h : '') !== (start.doc ? start.doc.h : '');

      const shell = ns.shell;
      if (shell && shell.setBusy) shell.setBusy('Kaydedilmemiş bir not var.');
      let finished = false;
      const finish = (value) => {
        if (finished) return;
        finished = true;
        if (shell && shell.setBusy) shell.setBusy('');
        dlg.close();
        dlg.remove();
        resolve(value);
      };

      async function leave() {
        if (!dirty()) return finish(null);
        const drop = await ask({
          title: 'Değişiklikler kaydedilmedi',
          text: 'Notta kaydedilmemiş değişiklikler var. Kapatılırsa bu değişiklikler kaybolur.',
          ok: 'Değişiklikleri at',
          cancel: 'Düzenlemeye dön',
          danger: true
        });
        if (drop) finish(null);
        else area.focus();
      }

      cancelBtn.addEventListener('click', leave);
      dlg.addEventListener('cancel', (e) => {
        e.preventDefault();
        leave();
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        error.hidden = true;
        if (!area.value.trim()) {
          error.textContent = 'Not boş olamaz.';
          error.hidden = false;
          area.focus();
          return;
        }
        saveBtn.disabled = true;
        try {
          const input = { text: area.value, case: kase, doc };
          if (editing) input.id = opts.note.id;
          finish(await api.save(input));
        } catch (err) {
          error.textContent = `Not kaydedilemedi: ${err.message}`;
          error.hidden = false;
          saveBtn.disabled = false;
        }
      });

      host().appendChild(dlg);
      dlg.showModal();
      area.focus();
    });
  }

  const exported = { api, onChange, renderNote, caseNoteTools, openEditor, confirmDelete, ask, kindOf, docText, caseTitle, formatTime, formatDate, fmt };
  ns.notesUi = exported;
})(typeof globalThis !== 'undefined' ? globalThis : self);
