/**
 * The page map of a case merged PDF ("/KatipSayfalar"): which pages hold which document and file.
 *
 * Originals that went wholly into the case merged PDF may not be in the folder any more. With the
 * map, a later merge takes their pages from the PDF it replaces and puts new documents among them at
 * their place in time; without it (a PDF made before the map existed, or a missing part) the old
 * PDF is left as it is.
 *
 * Text, one JSON object per line after the head; every part lists the documents it holds, a document
 * split over parts is listed in each of them:
 *   k  id of the document in this merge        g, d, l  global evrak no, date, name
 *   n  pages of the document                   a  [from, to) of them in this part
 *   p  first page of that range (0-based, in the part)
 *   f  its files: p path, r 'main' | 'attachment', i attachment number, t title, h SHA-256,
 *      c content key (only when it is not the SHA-256), z size, o global evrak no, s result,
 *      v covered, b left out only for its number, x day it was first not in UYAP's list
 *   t  bookmark tree: t title, p pages, z size, k content (SHA-256), h what a placeholder page says,
 *      r a note about a repeat, c children; on the top level f: the files (indexes) it belongs to
 * It holds nothing that the PDF's bookmarks and its file list do not hold already; no evrak_id.
 *
 * Pure functions (reading the PDF: merged-pdf.js readPageMap).
 */
(function initKatipMergedMap(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const HEAD = 'KatipSayfalar 1';
  /** Results of a file whose whole content is in the merged PDF (here or at another place). */
  const IN_PDF_RESULTS = new Set(['merged', 'duplicate', 'repeat']);

  const norm = (p) => String(p || '').normalize('NFC').toLocaleLowerCase('tr-TR');

  function isInPdf(rec) {
    return Boolean(rec) && !rec.byNumber && (IN_PDF_RESULTS.has(rec.result) || Boolean(rec.covered));
  }

  // -----------------------------------------------------------------------------------------------
  // Writing
  // -----------------------------------------------------------------------------------------------

  function packNode(node) {
    const out = { t: node.title };
    if (node.seg) {
      out.p = node.seg.pages;
      out.z = node.seg.size || 0;
    }
    if (node.key) out.k = node.key;
    if (node.placeholder) out.h = node.placeholder;
    if (node.note) out.r = { k: node.ref || '', b: node.base || '', e: node.end || '', s: node.atStart ? 1 : 0 };
    if (node.children) out.c = node.children.map(packNode);
    if (Array.isArray(node.files)) out.f = node.files;
    return out;
  }

  function packFile(r) {
    const out = { p: r.path, r: r.role, i: Number(r.index) || 0, t: r.title, h: r.sha256 || '', z: Number(r.size) || 0, s: r.result };
    if (r.key && r.key !== `s:${r.sha256}`) out.c = r.key;
    if (r.no) out.o = r.no;
    if (r.covered) out.v = 1;
    if (r.byNumber) out.b = 1;
    if (r.goneSince) out.x = r.goneSince;
    return out;
  }

  /**
   * One line of the map.
   * @param {{ group, tree, files, pages }} doc a collected document (merged-pdf.js)
   * @param {{ id, from, to, first }} at its place in the part
   */
  function entryOf(doc, at) {
    const g = doc.group || {};
    return {
      k: at.id,
      g: String(g.globalNo || ''),
      d: String(g.date || ''),
      l: String(g.label || g.type || ''),
      n: doc.pages,
      a: [at.from, at.to],
      p: at.first,
      f: doc.files.map(packFile),
      t: doc.tree.children.map(packNode)
    };
  }

  function mapText(entries) {
    return `${[HEAD, ...entries.map((e) => JSON.stringify(e))].join('\n')}\n`;
  }

  /** The entries of a map, or null when it is not one (nothing is taken from a damaged map). */
  function parseMap(text) {
    const lines = String(text || '').split('\n');
    if (lines[0] !== HEAD) return null;
    const out = [];
    for (const line of lines.slice(1)) {
      if (!line) continue;
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        return null;
      }
      if (!e || !Array.isArray(e.f) || !Array.isArray(e.t) || !Array.isArray(e.a) || !Number.isInteger(e.p)) return null;
      out.push(e);
    }
    return out;
  }

  // -----------------------------------------------------------------------------------------------
  // Reading: the documents of all parts
  // -----------------------------------------------------------------------------------------------

  /**
   * @param {{ path, source, entries, list }[]} parts the parts of the merged PDF found in the folder
   *   (entries: parseMap; list: merged-pdf.js readMergedFileList)
   * @returns {{ docs, byPath: Map, bySha: Map, renames: [[from, to]] }}
   *   file record: { path, role, index, title, sha256, key, size, no, result, covered, byNumber,
   *   goneSince, variants, nodes, doc }; a leaf's seg.src: [{ path, from, to }] pages of the parts.
   */
  function assemble(parts) {
    const byKey = new Map();
    const renames = [];
    const variants = new Map();
    for (const part of parts) {
      for (const e of part.entries) {
        const key = `${part.source}:${e.k}`;
        if (!byKey.has(key)) byKey.set(key, { entry: e, pieces: [] });
        if (e.a[1] > e.a[0]) byKey.get(key).pieces.push({ path: part.path, from: e.a[0], to: e.a[1], first: e.p });
      }
      if (!part.list) continue;
      renames.push(...part.list.renames);
      for (const { path, ...v } of part.list.variants) {
        if (!variants.has(norm(path))) variants.set(norm(path), []);
        variants.get(norm(path)).push(v);
      }
    }
    const old = { docs: [], byPath: new Map(), bySha: new Map(), renames };
    for (const { entry, pieces } of byKey.values()) {
      const doc = { globalNo: entry.g || '', date: entry.d || '', label: entry.l || '', pages: Number(entry.n) || 0, files: [] };
      let offset = 0;
      let broken = false;
      const unpack = (n) => {
        const node = { title: String(n.t || '') };
        if (n.k) node.key = n.k;
        if (n.h) node.placeholder = n.h;
        if (n.r) Object.assign(node, { note: true, ref: n.r.k || null, base: n.r.b || '', end: n.r.e || '', atStart: Boolean(n.r.s) });
        if (Number.isInteger(n.p)) {
          const s = offset;
          const e = offset + n.p;
          offset = e;
          const src = pieces
            .map((x) => ({ path: x.path, from: x.first + Math.max(s, x.from) - x.from, to: x.first + Math.min(e, x.to) - x.from }))
            .filter((x) => x.to > x.from);
          if (src.reduce((sum, x) => sum + x.to - x.from, 0) !== n.p) broken = true;
          node.seg = { src, pages: n.p, size: Number(n.z) || 0 };
        }
        if (Array.isArray(n.c)) node.children = n.c.map(unpack);
        return node;
      };
      const nodes = entry.t.map((n) => ({ node: unpack(n), files: Array.isArray(n.f) ? n.f : [] }));
      // A part of the document is missing: what is left of it cannot stand for its files.
      if (broken || offset !== doc.pages) continue;
      doc.files = entry.f.map((f, i) => ({
        path: String(f.p || ''),
        role: f.r === 'main' ? 'main' : 'attachment',
        index: Number(f.i) || 0,
        title: String(f.t || ''),
        sha256: f.h || '',
        key: f.c || (f.h ? `s:${f.h}` : ''),
        size: Number(f.z) || 0,
        no: String(f.o || ''),
        result: String(f.s || ''),
        covered: Boolean(f.v),
        byNumber: Boolean(f.b),
        goneSince: String(f.x || ''),
        variants: variants.get(norm(f.p)) || [],
        nodes: nodes.filter((x) => x.files.includes(i)).map((x) => x.node),
        doc
      }));
      old.docs.push(doc);
      for (const r of doc.files) {
        if (r.path && !old.byPath.has(norm(r.path))) old.byPath.set(norm(r.path), r);
        if (r.sha256 && hasPages(r) && isInPdf(r) && !old.bySha.has(r.sha256)) old.bySha.set(r.sha256, r);
      }
    }
    return old;
  }

  function hasPages(rec) {
    const some = (n) => Boolean(n.seg) || (n.children || []).some(some);
    return Boolean(rec) && rec.nodes.some(some);
  }

  /** The record can stand for its file in a new merge. */
  function isUsable(rec) {
    return hasPages(rec) || isInPdf(rec);
  }

  /** What stands in the old PDF for a file that is only in it: its own pages, or its content's. */
  function recordFor(row, old) {
    const own = row.listedPath ? old.byPath.get(norm(row.listedPath)) : null;
    if (hasPages(own)) return own;
    const twin = row.sha256 ? old.bySha.get(row.sha256) : null;
    return twin || (isInPdf(own) ? own : null);
  }

  // -----------------------------------------------------------------------------------------------
  // The case's documents against the old PDF
  // -----------------------------------------------------------------------------------------------

  /**
   * @param {object[]} groups merged-pdf.js groupDocuments
   * @param {object} old assemble()
   * @returns {{ carry: Map<row, record>, goneDocs: [{ doc, records }], goneFiles: Map<group, records>,
   *             goneRepeats: records, newDocuments: number, newAttachments: number }}
   *   carry     rows whose file is not in the folder, with what stands for them in the old PDF
   *   goneDocs, goneFiles  documents (files of a listed document) that are in the old PDF and no
   *             longer in UYAP's list
   *             (a document whose attachments the portal did not show in full: preserved, but nothing is
   *             known about them, so they are not told as gone: goneIsKnown)
   *   goneRepeats  files of documents no longer listed that have no page of their own
   *   new…      in the folder and not in the old PDF (a document listed twice is counted once)
   */
  function compare(groups, old) {
    const carry = new Map();
    const used = new Set();
    const groupOf = new Map();
    const known = new Set();
    const from = new Map(old.renames.map(([a, b]) => [norm(b), norm(a)]));
    const rowsOf = (g) => [g.main, ...g.attachments].filter(Boolean);
    const at = (p) => (p ? old.byPath.get(norm(p)) || old.byPath.get(from.get(norm(p)) || '') || null : null);

    for (const g of groups) {
      for (const r of rowsOf(g)) {
        const own = at(r.path || r.listedPath);
        if (own) {
          used.add(own);
          groupOf.set(own.doc, g);
          known.add(r);
        }
        if (r.path || !r.mergedIn) continue;
        const rec = recordFor(r, old);
        if (!rec) continue;
        carry.set(r, rec);
        used.add(rec);
        known.add(r);
      }
    }

    const nameOf = (x) => `${x.date || ''}|${String(x.label || x.type || '').trim()}`;
    const hasFile = (g) => rowsOf(g).some((r) => r.path || r.mergedIn);
    const goneDocs = [];
    const goneFiles = new Map();
    const goneRepeats = [];
    for (const doc of old.docs) {
      const g = groupOf.get(doc)
        || (doc.globalNo && (groups.filter((x) => x.globalNo === doc.globalNo).sort((a, b) => Number(hasFile(b)) - Number(hasFile(a)))[0]))
        || groups.find((x) => !hasFile(x) && !(x.globalNo && doc.globalNo) && nameOf(x) === nameOf(doc));
      const gone = [];
      for (const rec of doc.files) {
        if (used.has(rec)) continue;
        const row = g ? rowsOf(g).find((r) => !known.has(r) && (r.isAttachment ? rec.role === 'attachment' && (Number(r.attachmentIndex) || 0) === rec.index : rec.role === 'main')) : null;
        if (row) {
          known.add(row);
          // Listed, but its file is not in the folder (only an information page was in the PDF)
          if (!row.path && !row.mergedIn && isUsable(rec)) carry.set(row, rec);
          continue;
        }
        if (isUsable(rec)) gone.push(rec);
      }
      // Another listing of the document that went, or only repeats: no page depends on it.
      if (!gone.some(hasPages)) {
        goneRepeats.push(...gone);
        continue;
      }
      if (g) goneFiles.set(g, [...(goneFiles.get(g) || []), ...gone]);
      else goneDocs.push({ doc, records: gone });
    }

    let newDocuments = 0;
    let newAttachments = 0;
    const counted = new Set(old.docs.map((d) => d.globalNo).filter(Boolean));
    for (const g of groups) {
      const rows = rowsOf(g);
      const fresh = rows.filter((r) => r.path && !known.has(r));
      if (!fresh.length) continue;
      if (rows.some((r) => known.has(r))) {
        newAttachments += fresh.filter((r) => r.isAttachment).length;
        continue;
      }
      if (g.globalNo) {
        if (counted.has(g.globalNo)) continue;
        counted.add(g.globalNo);
      }
      newDocuments += 1;
    }
    return { carry, goneDocs, goneFiles, goneRepeats, newDocuments, newAttachments };
  }

  /**
   * Leaves out of a new merge what the user chose among the documents no longer in UYAP's list. Only
   * what compare() found to be gone can be left out; with a document goes every other listing of it
   * (same global evrak no and content).
   * @param {object} cmp compare() (changed in place)
   * @param {string[]} paths paths of the chosen files as the old PDF lists them
   * @returns {Set<string>} the paths left out (normalized)
   */
  function leaveOut(cmp, paths) {
    const chosen = new Set((paths || []).map(norm));
    const out = [];
    const keep = (records) => records.filter((r) => {
      if (!chosen.has(norm(r.path))) return true;
      out.push(r);
      return false;
    });
    cmp.goneDocs = cmp.goneDocs.map((x) => ({ doc: x.doc, records: keep(x.records) })).filter((x) => x.records.length);
    for (const [g, records] of [...cmp.goneFiles]) {
      const left = goneIsKnown(g) ? keep(records) : records;
      if (left.length) cmp.goneFiles.set(g, left);
      else cmp.goneFiles.delete(g);
    }
    const numberOf = (r) => r.no || (r.role === 'main' ? r.doc.globalNo : '');
    const same = (a, b) => a.sha256 && a.sha256 === b.sha256
      && ((numberOf(a) && numberOf(a) === numberOf(b)) || (a.doc.globalNo && a.doc.globalNo === b.doc.globalNo));
    out.push(...cmp.goneRepeats.filter((r) => out.some((x) => same(x, r))));
    return new Set(out.map((r) => norm(r.path)));
  }

  /** Attachments UYAP announced and did not show may be the ones that are not found. */
  function goneIsKnown(group) {
    return !(group.main && group.main.attachmentGap);
  }

  const exported = { leaveOut, goneIsKnown, HEAD, entryOf, mapText, parseMap, assemble, compare, recordFor, hasPages, isInPdf, isUsable };
  ns.mergedMap = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
