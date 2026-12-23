/**
 * Notes: the user's notes on a case, on a document of a case, or on nothing (a free note).
 *
 * Kept in the extension's IndexedDB (shared/folder-store.js, store `kisisel`, keys `not:<id>`), one
 * record per note, so that neither the number nor the length of the notes is limited. The personal
 * part of a record is sealed with the device key (shared/secure-store.js): the text and what the
 * note is about (the case's title; the document's name, date, type and numbers), so that a note
 * can be read while the case is not open in UYAP. Plain: the id, the hashes the note is bound to
 * (the case hash and the document hash, the same as the download history's) and the times.
 *
 * The document is known by its hash (shared/signature.js: the case title, birim evrak no, dates,
 * type and name of a main document; for an attachment the main document's identity, its order and
 * name); the portal's evrak_id is never kept. A note whose document is not in the case's list any
 * more (the portal renamed it) is not dropped: it is shown as a note whose document was not found.
 *
 * The service worker is the only writer; the pages ask it (MSG.NOTES_*). Notes are never written to
 * the files of a case folder (dizin.html, dizin.csv), to a ZIP or anywhere else.
 *
 * Stored record:  { v: 1, id, c, d, at, up, enc }   (c, d: hashes or '')
 * A note (pages): { id, text, at, up, case: { h, title } | null,
 *                   doc: { h, label, date, type, evrakNo, globalNo, att } | null }
 */
(function initNotes(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const PREFIX = 'not:';
  const VERSION = 1;

  const isHash = (h) => typeof h === 'string' && /^[0-9a-f]{16,128}$/i.test(h);
  const isId = (id) => typeof id === 'string' && /^[0-9a-z-]{8,64}$/i.test(id);
  const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

  function cleanCase(c) {
    if (!c || typeof c !== 'object' || !isHash(c.h)) return null;
    return { h: c.h.toLowerCase(), title: str(c.title, 400) };
  }

  function cleanDoc(d) {
    if (!d || typeof d !== 'object' || !isHash(d.h)) return null;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || '')) ? String(d.date) : '';
    return {
      h: d.h.toLowerCase(),
      label: str(d.label, 400),
      date,
      type: str(d.type, 200),
      evrakNo: str(d.evrakNo, 60),
      globalNo: str(d.globalNo, 60),
      att: d.att === true
    };
  }

  /** The text as written; only line ends are made alike. No length limit. */
  function cleanText(text) {
    return String(text === undefined || text === null ? '' : text).replace(/\r\n?/g, '\n');
  }

  function fail(text, code = 'INVALID') {
    const err = new Error(text);
    err.code = code;
    return err;
  }

  /**
   * The note after an edit. In `input` a missing field keeps what the note has; `case: null` or
   * `doc: null` takes the link away. A document belongs to a case: without a case there is no
   * document, and a note moved to another case leaves its document unless a new one is given.
   * @param {object|null} prev the note as it is (null: a new note)
   * @param {{ text?: string, case?: object|null, doc?: object|null }} input
   */
  function applyEdit(prev, input, now, newId) {
    const inp = input && typeof input === 'object' ? input : {};
    const text = inp.text !== undefined ? cleanText(inp.text) : (prev ? prev.text : '');
    if (!text.trim()) throw fail('Not boş olamaz.');
    let kase = prev ? prev.case : null;
    let doc = prev ? prev.doc : null;
    if (inp.case !== undefined) {
      const next = inp.case === null ? null : cleanCase(inp.case);
      if (inp.case !== null && !next) throw fail('Dava tanınmadı.');
      if (!next || !kase || next.h !== kase.h) doc = null;
      // The same case keeps the title it had when a new one is not given
      kase = next && kase && next.h === kase.h && !next.title ? { ...next, title: kase.title } : next;
    }
    if (inp.doc !== undefined) {
      const next = inp.doc === null ? null : cleanDoc(inp.doc);
      if (inp.doc !== null && !next) throw fail('Evrak tanınmadı.');
      if (next && !kase) throw fail('Evrak notu bir davaya bağlı olmalıdır.');
      doc = next;
    }
    const at = prev ? prev.at : now;
    return { id: prev ? prev.id : newId, text, at, up: now, case: kase, doc };
  }

  /** The record kept for a note: the personal part sealed (the seal is checked by opening it). */
  async function toRecord(note, sealVerified) {
    // The digests of the case and the document are sealed with the rest: in plain they would tell the case
    const secret = { text: note.text, case: note.case ? { h: note.case.h, title: note.case.title } : null, doc: note.doc ? { ...note.doc } : null };
    return {
      v: VERSION,
      id: note.id,
      at: note.at,
      up: note.up,
      enc: await sealVerified(secret)
    };
  }

  /** The note of a record; a record this key cannot read comes back as { id, unreadable: true, … }. */
  async function fromRecord(rec, open) {
    if (!rec || typeof rec !== 'object' || !isId(rec.id)) return null;
    let secret;
    try {
      secret = await open(rec.enc);
    } catch {
      return { id: rec.id, unreadable: true, at: rec.at || 0, up: rec.up || 0 };
    }
    const s = secret && typeof secret === 'object' ? secret : {};
    // Records of earlier builds have the digests beside the sealed part
    const c = (s.case && s.case.h) || rec.c;
    const d = (s.doc && s.doc.h) || rec.d;
    return {
      id: rec.id,
      text: cleanText(s.text),
      at: Number(rec.at) || 0,
      up: Number(rec.up) || 0,
      case: isHash(c) ? { h: c, title: str(s.case && s.case.title, 400) } : null,
      doc: isHash(d) && isHash(c) ? cleanDoc({ ...(s.doc || {}), h: d }) : null
    };
  }

  /** Counts of notes, each told as { id, c: its case, d: its document } (digests, '' without). */
  function countsOf(records) {
    const byCase = {};
    const byDoc = {};
    let total = 0;
    let free = 0;
    for (const r of records) {
      if (!r || !isId(r.id)) continue;
      total += 1;
      if (r.unreadable) continue;
      if (isHash(r.c)) byCase[r.c] = (byCase[r.c] || 0) + 1;
      else free += 1;
      if (isHash(r.d)) byDoc[r.d] = (byDoc[r.d] || 0) + 1;
    }
    return { total, free, byCase, byDoc };
  }

  /** Last changed first. */
  function sortNotes(notes) {
    return [...notes].sort((a, b) => (b.up || 0) - (a.up || 0) || (b.at || 0) - (a.at || 0));
  }

  const fold = (s) => String(s || '').toLocaleLowerCase('tr-TR').normalize('NFC');

  /** Whether a note holds every word of the search (text, case title, document). */
  function matches(note, query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    if (!note || note.unreadable) return false;
    const hay = fold([
      note.text,
      note.case && note.case.title,
      note.doc && note.doc.label,
      note.doc && note.doc.type,
      note.doc && note.doc.evrakNo,
      note.doc && note.doc.globalNo
    ].filter(Boolean).join('\n'));
    return words.every((w) => hay.includes(w));
  }

  /** The first line of a note, for lists and questions. */
  function firstLine(text, max = 120) {
    const line = String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
    return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
  }

  /**
   * The notes of one case for the Açık dava page: the case's own notes, the notes of its documents
   * by document hash, and (once the list of documents is read) those whose document is not there.
   * @param {Set<string>|null} docHashes the documents of the list read, or null (not read yet)
   */
  function groupForCase(notes, caseHash, docHashes) {
    const caseNotes = [];
    const docNotes = new Map();
    const orphans = [];
    for (const n of sortNotes(notes)) {
      if (!n || n.unreadable || !n.case || n.case.h !== caseHash) continue;
      if (!n.doc) caseNotes.push(n);
      else if (docHashes && !docHashes.has(n.doc.h)) orphans.push(n);
      else {
        if (!docNotes.has(n.doc.h)) docNotes.set(n.doc.h, []);
        docNotes.get(n.doc.h).push(n);
      }
    }
    return { caseNotes, docNotes, orphans };
  }

  /**
   * The cases a note can be bound to on the notes page, one per hash: the downloaded cases, the
   * watched cases, the cases notes are bound to and the case open in UYAP. A title found in an
   * earlier source is kept.
   * @param {Array<Array<{h:string,title:string}>>} sources
   */
  function mergeCases(sources) {
    const out = new Map();
    for (const list of sources) {
      for (const c of list || []) {
        const cc = cleanCase(c);
        if (!cc) continue;
        const had = out.get(cc.h);
        if (!had) out.set(cc.h, cc);
        else if (!had.title && cc.title) had.title = cc.title;
      }
    }
    return [...out.values()].sort((a, b) => a.title.localeCompare(b.title, 'tr', { numeric: true }));
  }

  /**
   * The note book over a store of records (the service worker gives it the IndexedDB store; the
   * tests a Map). Writes are made one after another. A record this profile's key cannot read is
   * neither written over nor deleted.
   * @param {{ backend: { all(prefix): Promise<Array<{key, value}>>, get(key), put(key, value), del(key) },
   *           sealVerified: Function, open: Function, now?: Function, newId?: Function }} deps
   */
  function createNoteBook(deps) {
    const { backend, sealVerified, open } = deps;
    const now = deps.now || (() => Date.now());
    const newId = deps.newId || (() => root.crypto.randomUUID());
    let chain = Promise.resolve();
    const serial = (fn) => {
      const job = chain.then(fn);
      chain = job.catch(() => {});
      return job;
    };

    async function records() {
      return (await backend.all(PREFIX)).map((e) => e.value).filter((r) => r && isId(r.id));
    }

    /** Every note (or those of one case): { notes, unreadable } — last changed first. */
    async function list(filter = {}) {
      const notes = [];
      let unreadable = 0;
      for (const r of await records()) {
        const n = await fromRecord(r, open);
        if (!n) continue;
        if (n.unreadable) unreadable += 1;
        else if (!filter.c || (n.case && n.case.h === filter.c)) notes.push(n);
      }
      return { notes: sortNotes(notes), unreadable };
    }

    async function counts() {
      const all = [];
      for (const r of await records()) {
        const n = await fromRecord(r, open);
        // One this key cannot read is counted, but not as a note bound to nothing
        if (n && n.unreadable) all.push({ id: n.id, unreadable: true });
        else if (n) all.push({ id: n.id, c: n.case ? n.case.h : '', d: n.doc ? n.doc.h : '' });
      }
      return countsOf(all);
    }

    /** Records of earlier builds, whose digests stood beside the sealed part, are written anew. */
    function sealDigests() {
      return serial(async () => {
        for (const r of await records()) {
          if (!('c' in r) && !('d' in r)) continue;
          const n = await fromRecord(r, open);
          if (n && !n.unreadable) await backend.put(PREFIX + n.id, await toRecord(n, sealVerified));
        }
      });
    }

    /** A new note (no id) or an edit of one; returns the note as kept. */
    function save(input) {
      return serial(async () => {
        const inp = input && typeof input === 'object' ? input : {};
        let prev = null;
        if (inp.id !== undefined && inp.id !== null && inp.id !== '') {
          if (!isId(inp.id)) throw fail('Not bulunamadı.', 'NOT_FOUND');
          const rec = await backend.get(PREFIX + inp.id);
          if (!rec) throw fail('Not bulunamadı; silinmiş olabilir.', 'NOT_FOUND');
          prev = await fromRecord(rec, open);
          if (!prev || prev.unreadable) throw fail('Not bu Chrome profilinin anahtarıyla okunamadı; değiştirilmedi.', 'UNREADABLE');
        }
        const id = prev ? prev.id : newId();
        const note = applyEdit(prev, inp, now(), id);
        await backend.put(PREFIX + id, await toRecord(note, sealVerified));
        return note;
      });
    }

    /** Deletes a note (the page has asked the user). */
    function remove(id) {
      return serial(async () => {
        if (!isId(id)) throw fail('Not bulunamadı.', 'NOT_FOUND');
        const rec = await backend.get(PREFIX + id);
        if (!rec) return { removed: false };
        const n = await fromRecord(rec, open);
        if (!n || n.unreadable) throw fail('Not bu Chrome profilinin anahtarıyla okunamadı; silinmedi.', 'UNREADABLE');
        await backend.del(PREFIX + id);
        return { removed: true };
      });
    }

    /** Runs fn when no write of the book is under way, and holds the next ones until it ends (a restore). */
    const exclusive = (fn) => serial(fn);

    return { list, counts, save, remove, exclusive, sealDigests };
  }

  const exported = {
    PREFIX,
    VERSION,
    isHash,
    cleanCase,
    cleanDoc,
    cleanText,
    applyEdit,
    toRecord,
    fromRecord,
    countsOf,
    sortNotes,
    matches,
    firstLine,
    groupForCase,
    mergeCases,
    createNoteBook
  };

  ns.notes = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
