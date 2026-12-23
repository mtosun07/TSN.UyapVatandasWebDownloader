(function initUyapSelection(root) {
  'use strict';

  /*
   * Selective download and "new documents since the last download" (pure; tested in Node).
   *
   * - The documents known for a case are the identities (docHash; never evrak_id, never a title)
   *   listed when its last download or folder sync was completed, with the time of that listing.
   *   A document is new when it is in the case's list now but was not in that record. Without a
   *   record, the download history serves as the baseline; without either, nothing is new.
   * - A selection is a set of identities. Paths are always planned on the case's full list; only
   *   the selected entries are downloaded, the others are marked "not selected".
   * - The selection page groups the documents as in the UYAP tree (folder › main document ›
   *   attachments) and filters main documents; attachments follow their main document.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const BASELINE = Object.freeze({ KNOWN: 'known', HISTORY: 'history', NONE: 'none' });

  /**
   * @param {string[]} currentHashes identities of the case's list now
   * @param {{ at:number, hashes:string[] }|null} known record of the last completed listing
   * @param {string[]|null} historyHashes identities in the download history (fallback baseline)
   * @returns {{ baseline:string, at:number, newHashes:Set<string> }}
   */
  function computeNewHashes(currentHashes, known, historyHashes) {
    const current = Array.isArray(currentHashes) ? currentHashes.filter((h) => typeof h === 'string' && h) : [];
    let base = null;
    let baseline = BASELINE.NONE;
    let at = 0;
    if (known && Array.isArray(known.hashes)) {
      base = new Set(known.hashes);
      baseline = BASELINE.KNOWN;
      at = Number(known.at) || 0;
    } else if (Array.isArray(historyHashes) && historyHashes.length > 0) {
      base = new Set(historyHashes);
      baseline = BASELINE.HISTORY;
    }
    const newHashes = new Set();
    if (base) {
      for (const h of current) {
        if (!base.has(h)) newHashes.add(h);
      }
    }
    return { baseline, at, newHashes };
  }

  /** Record kept for a case after a completed download or sync (unique identities, capped). */
  function buildKnownRecord(hashes, now, maxHashes, attachments) {
    const unique = Array.from(new Set((Array.isArray(hashes) ? hashes : []).filter((h) => typeof h === 'string' && h)));
    const cap = Number(maxHashes) > 0 ? Number(maxHashes) : unique.length;
    const kept = unique.slice(0, cap);
    const rec = { at: Number(now) || 0, hashes: kept };
    // Attachments of each main document then: a larger number later means new ones.
    if (attachments && typeof attachments === 'object') {
      const inList = new Set(kept);
      const att = {};
      for (const [h, n] of Object.entries(attachments)) {
        if (inList.has(h) && Number.isInteger(n) && n > 0) att[h] = n;
      }
      rec.att = att;
    }
    return rec;
  }

  /**
   * The records past the limit go, the one not written for the longest time first. The cases being
   * watched are neither counted nor removed: a watched case whose record went would take the list of
   * its next check as its base, and the documents added meanwhile would never be told. A case taken
   * out of the watch counts again. keep: the case whose record was written now. Returns the cases removed.
   */
  function pruneKnown(all, watched, maxCases, keep = '') {
    const others = Object.keys(all).filter((h) => !(watched && watched.has(h)));
    const over = others.length - Number(maxCases);
    if (!(over > 0)) return [];
    others.sort((a, b) => (Number(all[a] && all[a].at) || 0) - (Number(all[b] && all[b].at) || 0));
    const out = others.filter((h) => h !== keep).slice(0, over);
    for (const h of out) delete all[h];
    return out;
  }

  /**
   * Attachments of each main document now, from the entries of a full scan of the list:
   * { mainHash: { total, pending, opened: [attachment hashes] } }. total counts the attachments
   * shown and those announced by unopened "Ekleri Göster" links (pending), at least as many as the
   * portal announces: it may show fewer than that once opened, and a later reading that does not open
   * them must not take the difference for new ones. A main document listed in several places keeps
   * its largest numbers.
   */
  function attachmentsOf(items) {
    const list = Array.isArray(items) ? items : [];
    const byRef = new Map(list.filter((it) => it && !it.isAttachment).map((it) => [it.ref, it]));
    const out = {};
    const entry = (h) => (out[h] = out[h] || { total: 0, pending: 0, opened: [] });
    const openedBy = new Map();
    for (const it of list) {
      if (!it || !it.isAttachment || !it.docHash) continue;
      const main = byRef.get(it.parentRef);
      if (!main || !main.docHash) continue;
      const key = `${main.ref}`;
      if (!openedBy.has(key)) openedBy.set(key, new Set());
      openedBy.get(key).add(it.docHash);
    }
    for (const m of byRef.values()) {
      if (!m.docHash || m.identityUnsure) continue;
      const opened = openedBy.get(`${m.ref}`) || new Set();
      const pending = Number(m.pendingAttachments) > 0 ? Number(m.pendingAttachments) : 0;
      const e = entry(m.docHash);
      e.total = Math.max(e.total, opened.size + pending, Number(m.announcedAttachments) || 0);
      e.pending = Math.max(e.pending, pending);
      for (const h of opened) if (!e.opened.includes(h)) e.opened.push(h);
    }
    return out;
  }

  /** { mainHash: number of attachments } to keep with the known documents. */
  function attachmentTotals(attachments) {
    const out = {};
    for (const [h, e] of Object.entries(attachments || {})) if (e && e.total > 0) out[h] = e.total;
    return out;
  }

  /**
   * Attachments new since the known record that the identities do not show: those behind
   * unopened "Ekleri Göster" links. A main document new itself brings all of its announced
   * attachments; a known one those above its number then (less the shown ones already new). Without
   * the numbers of then (a record kept before they were) only the new main documents count.
   */
  function newAttachmentCount(attachments, known, newHashes) {
    const att = known && known.att && typeof known.att === 'object' ? known.att : null;
    const fresh = newHashes instanceof Set ? newHashes : new Set(newHashes || []);
    let n = 0;
    for (const [h, e] of Object.entries(attachments || {})) {
      if (!e) continue;
      if (fresh.has(h)) {
        n += Number(e.pending) || 0;
      } else if (att) {
        const shownNew = (e.opened || []).filter((x) => fresh.has(x)).length;
        n += Math.max(0, (Number(e.total) || 0) - (Number(att[h]) || 0) - shownNew);
      }
    }
    return n;
  }

  /**
   * Splits the planned entries of a run by a selection (a Set or array of identities).
   * @returns {{ chosen: object[], notChosen: object[], unknownCount: number }}
   * unknownCount: selected identities that are not in the list (the list changed meanwhile).
   */
  function resolveSelection(items, selection) {
    const wanted = selection instanceof Set ? selection : new Set(Array.isArray(selection) ? selection : []);
    const chosen = [];
    const notChosen = [];
    const seen = new Set();
    for (const it of Array.isArray(items) ? items : []) {
      if (it && wanted.has(it.docHash)) {
        chosen.push(it);
        seen.add(it.docHash);
      } else {
        notChosen.push(it);
      }
    }
    let unknownCount = 0;
    for (const h of wanted) {
      if (!seen.has(h)) unknownCount += 1;
    }
    return { chosen, notChosen, unknownCount };
  }

  /**
   * Groups documents for the selection page. Each document: { key, parentKey, h, label, date,
   * type, evrakNo, folders, isAttachment, isNew, done, ... }. Returns groups in list order:
   * [{ folder, mains: [{ doc, attachments: [doc] }] }]. An attachment whose main document is not in
   * the list is shown as a row of its own.
   */
  function buildSelectionTree(docs) {
    const list = Array.isArray(docs) ? docs : [];
    const groups = [];
    const groupByFolder = new Map();
    const mainByKey = new Map();
    const groupFor = (folder) => {
      const f = String(folder || '');
      if (!groupByFolder.has(f)) {
        const g = { folder: f, mains: [] };
        groupByFolder.set(f, g);
        groups.push(g);
      }
      return groupByFolder.get(f);
    };
    for (const d of list) {
      if (!d || d.isAttachment) continue;
      const row = { doc: d, attachments: [] };
      mainByKey.set(d.key, row);
      groupFor(d.folders).mains.push(row);
    }
    for (const d of list) {
      if (!d || !d.isAttachment) continue;
      const parent = mainByKey.get(d.parentKey);
      if (parent) parent.attachments.push(d);
      else groupFor(d.folders).mains.push({ doc: d, attachments: [] });
    }
    return groups;
  }

  function foldText(s) {
    return String(s || '').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
  }

  /**
   * Whether a main row passes the filter { types: Set|null, from: 'YYYY-MM-DD'|'', to, text,
   * onlyNew }. Types and dates apply to the main document; the text is searched in the main
   * document and its attachments; "only new" keeps a row when it or one of its attachments is new.
   * A document without a known date is left out while a date range is set.
   */
  function rowMatchesFilter(row, filter) {
    const f = filter || {};
    const d = row.doc;
    if (f.types && f.types.size > 0 && !f.types.has(String(d.type || ''))) return false;
    if (f.from || f.to) {
      if (!d.date) return false;
      if (f.from && d.date < f.from) return false;
      if (f.to && d.date > f.to) return false;
    }
    if (f.onlyNew && !d.isNew && !row.attachments.some((a) => a.isNew)) return false;
    const q = foldText(f.text);
    if (q) {
      const hay = [d, ...row.attachments].map((x) => foldText(`${x.label} ${x.type} ${x.evrakNo} ${x.globalNo || ''}`)).join(' | ');
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  /** Types present among main documents, with their counts, sorted by name (Turkish order). */
  function listDocumentTypes(docs) {
    const counts = new Map();
    for (const d of Array.isArray(docs) ? docs : []) {
      if (!d || d.isAttachment) continue;
      const t = String(d.type || '');
      counts.set(t, (counts.get(t) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => a.type.localeCompare(b.type, 'tr'));
  }

  /** Counts of a selection: { total, main, attachments }. */
  function selectionCounts(docs, selected) {
    let main = 0;
    let attachments = 0;
    for (const d of Array.isArray(docs) ? docs : []) {
      if (!d || !selected.has(d.h)) continue;
      if (d.isAttachment) attachments += 1;
      else main += 1;
    }
    return { total: main + attachments, main, attachments };
  }

  /**
   * What a page of the tree lists, told without evrak_id (issued anew at every drawing) and without
   * the attachments (their rows come and go with the “Ekleri Göster” links). Taken before the rows
   * are compared with the other pages: that changes the identities of equal rows.
   */
  function pageSignature(items) {
    return (items || []).filter((it) => it && !it.isAttachment).map((it) => `${it.inRecentFolder ? 'r' : 'm'}:${it.docHash}`).sort().join('|');
  }

  /**
   * Whether the count of all pages still holds: the same case, as many pages, and the open page
   * lists what it listed when it was counted.
   * @param {{ caseHash:string, totalPages:number, pages:Map<number,string> }|null} full
   * @param {{ caseHash:string, totalPages:number, page:number, items:object[] }} now
   */
  function fullScanHolds(full, now) {
    return Boolean(full && full.caseHash && full.caseHash === now.caseHash
      && full.totalPages === now.totalPages
      && full.pages.has(now.page)
      && full.pages.get(now.page) === pageSignature(now.items));
  }

  const exported = {
    BASELINE,
    computeNewHashes,
    buildKnownRecord,
    pruneKnown,
    pageSignature,
    fullScanHolds,
    attachmentsOf,
    attachmentTotals,
    newAttachmentCount,
    resolveSelection,
    buildSelectionTree,
    rowMatchesFilter,
    listDocumentTypes,
    selectionCounts
  };

  ns.selection = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
