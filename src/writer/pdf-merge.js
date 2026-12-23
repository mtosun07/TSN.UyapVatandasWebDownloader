/**
 * Merging PDFs into one file with a bookmark tree, and planning the parts of a merged PDF that is
 * too large for one file.
 *
 * Merging copies pages (pdf-lib); the copied pages are not changed. Bookmarks follow the UYAP
 * structure the caller gives (document → main document / attachments → archive contents). An
 * input that cannot be merged (encrypted, damaged) is the caller's to replace with a placeholder.
 *
 * Parts (pure planning, so the limits and the user's choices can be tested without PDFs):
 *  - a part ends before the page or size limit would be passed;
 *  - with "keep documents together" (default) a document (main document + attachments) is never
 *    split over two parts, unless the document alone is over the technical limit;
 *  - without it, a document may continue in the next part (split between pages);
 *  - the technical limits always apply; the user's limits only make parts smaller.
 *
 * Runs in the extension (PDFLib global) and in Node (tests).
 */
(function initKatipPdfMerge(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const MERGE_VERSION = 1;
  const MARKER_KEY = 'KatipBirlesik';
  const FILE_LIST_KEY = 'KatipDosyalar';
  const FILE_LIST_SIZE_KEY = 'KatipDosyalarBoyut';
  const PAGE_MAP_KEY = 'KatipSayfalar';
  const PAGE_MAP_SIZE_KEY = 'KatipSayfalarBoyut';

  function pdfLib(opts) {
    if (opts && opts.PDFLib) return opts.PDFLib;
    if (root.PDFLib) return root.PDFLib;
    throw new Error('PDF kütüphanesi yüklenmemiş.');
  }

  // -----------------------------------------------------------------------------------------------
  // Merging
  // -----------------------------------------------------------------------------------------------

  // Actions that only move in the document; any other could run something when the page is opened or clicked
  const PLAIN_ACTIONS = new Set(['GoTo', 'Named']);
  const ACTIVE_NOTES = new Set(['Movie', 'Sound', 'Screen', 'RichMedia', '3D']);

  /** Whether a link's address is one of the web (or of a letter): not a file, a script or a network share. */
  function isWebAddress(uri) {
    const t = String(uri || '').trim();
    // A viewer leaves control characters out of an address: “fi<tab>le:” would be “file:” again
    if (/[\u0000-\u001f\u007f]/.test(t) || /^[\\/]{2}/.test(t)) return false;
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(t);
    return !scheme || /^(https?|mailto|tel)$/i.test(scheme[1]);
  }

  /**
   * Active content of a page: scripts, starting a program, sending a form, playing media. In a merged PDF
   * it would stand in the file of the whole case, sent by whoever added one document of it. Links to a page
   * of the document and to the web stay. Returns how many there are; with remove they are taken out.
   */
  function pageActions(P, node, remove) {
    const N = (k) => P.PDFName.of(k);
    const dictOf = (d, key) => {
      const v = d.lookup(N(key));
      return v instanceof P.PDFDict ? v : null;
    };
    let found = 0;
    const drop = (d, key) => {
      if (!d.has(N(key))) return;
      found += 1;
      if (remove) d.delete(N(key));
    };
    drop(node, 'AA');
    const notes = node.lookup(N('Annots'));
    if (!(notes instanceof P.PDFArray)) return found;
    for (let i = notes.size() - 1; i >= 0; i--) {
      const note = notes.lookup(i);
      if (!(note instanceof P.PDFDict)) continue;
      const type = note.lookup(N('Subtype'));
      if (type instanceof P.PDFName && ACTIVE_NOTES.has(type.decodeText())) {
        found += 1;
        if (remove) notes.remove(i);
        continue;
      }
      // A form field's actions can stand in the fields above it
      const seen = new Set();
      for (let d = note; d && !seen.has(d) && seen.size < 50; d = dictOf(d, 'Parent')) {
        seen.add(d);
        drop(d, 'AA');
        if (!d.has(N('A'))) continue;
        const action = dictOf(d, 'A');
        const kind = action ? action.lookup(N('S')) : null;
        const name = kind instanceof P.PDFName ? kind.decodeText() : '';
        const uri = name === 'URI' ? action.lookup(N('URI')) : null;
        const web = uri && typeof uri.decodeText === 'function' && isWebAddress(uri.decodeText());
        if (!PLAIN_ACTIONS.has(name) && !web) drop(d, 'A');
        else drop(action, 'Next');
      }
    }
    return found;
  }

  /** Whether any page of a loaded PDF has active content (pageActions). */
  const hasActions = (P, doc) => doc.getPages().some((p) => pageActions(P, p.node, false) > 0);

  /**
   * @param {object} opts { PDFLib?, title?, subject?, now?, extraInfo? { key: text }, infoText? { key: text with any character },
   *   fileList? text (UTF-8) of the files the PDF holds, written as an uncompressed stream just before
   *   the information dictionary and pointed to by "/KatipDosyalar" (merged-pdf.js),
   *   pageMap? () → text (UTF-8) of what is on which page, asked for when the file is saved and
   *   written just before the list of files ("/KatipSayfalar", merged-map.js) }
   * @returns merger: { addPdf(bytes, { bookmark?, parent? }) → { pages, first },
   *   addPages(loaded PDFDocument, { bookmark?, parent?, pages? }) → { pages, first },
   *   bookmark(title, { parent?, page? }) → id, pageCount, inputBytes, save() → Uint8Array }
   */
  async function createMerger(opts = {}) {
    const P = pdfLib(opts);
    const out = await P.PDFDocument.create({ updateMetadata: false });
    const now = opts.now instanceof Date ? opts.now : new Date();
    // The information dictionary is made when the file is saved, so it is written at the end of the
    // file, where the Kâtip mark is looked for (readMergedMark reads only the last bytes).
    function writeInfo() {
      out.setTitle(opts.title || 'Birleşik PDF');
      out.setProducer('Kâtip');
      out.setCreator('Kâtip — birleşik PDF');
      out.setCreationDate(now);
      out.setModificationDate(now);
      out.setLanguage('tr-TR');
      if (opts.subject) out.setSubject(opts.subject);
      const info = out.getInfoDict();
      for (const [k, v] of Object.entries(opts.extraInfo || {})) info.set(P.PDFName.of(k), P.PDFString.of(String(v)));
      for (const [k, v] of Object.entries(opts.infoText || {})) info.set(P.PDFName.of(k), P.PDFHexString.fromText(String(v)));
      info.set(P.PDFName.of(MARKER_KEY), P.PDFNumber.of(MERGE_VERSION));
    }

    const marks = [{ id: 0, title: '', page: 0, children: [] }];
    let inputBytes = 0;

    function bookmark(title, { parent = 0, page = null } = {}) {
      const node = { id: marks.length, title: String(title || ''), page: page === null ? out.getPageCount() : page, children: [] };
      marks.push(node);
      (marks[parent] || marks[0]).children.push(node);
      return node.id;
    }

    /**
     * Copies pages of a PDF. `pages`: optional [from, to) range (0-based) for split documents.
     * Throws when the file cannot be read (the caller then adds a placeholder).
     */
    async function addPdf(bytes, opts2 = {}) {
      const src = await P.PDFDocument.load(bytes, { updateMetadata: false });
      if (src.isEncrypted) throw Object.assign(new Error('PDF dosyası şifreli.'), { code: 'PDF_ENCRYPTED' });
      const r = await addPages(src, opts2);
      inputBytes += bytes.length;
      return r;
    }

    /** As addPdf, from a PDF that is already loaded (many ranges are taken from one large file). */
    async function addPages(src, { bookmark: title = '', parent = 0, pages = null } = {}) {
      const all = src.getPageIndices();
      const indices = pages ? all.slice(pages[0], pages[1]) : all;
      const first = out.getPageCount();
      const copied = await out.copyPages(src, indices);
      for (const p of copied) {
        pageActions(P, p.node, true);
        out.addPage(p);
      }
      let id = null;
      if (title) id = bookmark(title, { parent, page: first });
      return { pages: copied.length, first, id };
    }

    function utf16(text) {
      return P.PDFHexString.fromText(text);
    }

    /** Writes the bookmark tree (/Outlines) into the document. */
    function writeOutlines() {
      const rootNode = marks[0];
      if (!rootNode.children.length) return;
      const ctx = out.context;
      const pageRefs = out.getPages().map((p) => p.ref);
      const outlinesRef = ctx.nextRef();
      const build = (nodes, parentRef) => {
        const refs = nodes.map(() => ctx.nextRef());
        let total = 0;
        nodes.forEach((n, i) => {
          const dict = {
            Title: utf16(n.title),
            Parent: parentRef
          };
          const page = pageRefs[Math.min(Math.max(0, n.page), pageRefs.length - 1)];
          if (page) dict.Dest = [page, P.PDFName.of('Fit')];
          if (i > 0) dict.Prev = refs[i - 1];
          if (i < nodes.length - 1) dict.Next = refs[i + 1];
          if (n.children.length) {
            const sub = build(n.children, refs[i]);
            dict.First = sub.refs[0];
            dict.Last = sub.refs[sub.refs.length - 1];
            // Top-level entries open, deeper ones closed (negative count).
            dict.Count = parentRef === outlinesRef ? sub.total : -sub.total;
            total += parentRef === outlinesRef ? sub.total : 0;
          }
          ctx.assign(refs[i], ctx.obj(dict));
        });
        return { refs, total: total + nodes.length };
      };
      const top = build(rootNode.children, outlinesRef);
      ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: top.refs[0], Last: top.refs[top.refs.length - 1], Count: top.total }));
      out.catalog.set(P.PDFName.of('Outlines'), outlinesRef);
      out.catalog.set(P.PDFName.of('PageMode'), P.PDFName.of('UseOutlines'));
    }

    // The page map and the list of files are registered before the information dictionary, so the
    // file ends with the map, the list, the dictionary and the cross-reference table
    // (readPageMap and readMergedFileList read them from there).
    function writeTextStream(text, key, sizeKey) {
      if (typeof text !== 'string' || !text) return;
      const bytes = new TextEncoder().encode(text);
      const ref = out.context.register(out.context.stream(bytes, { Type: key }));
      const info = out.getInfoDict();
      info.set(P.PDFName.of(key), ref);
      info.set(P.PDFName.of(sizeKey), P.PDFNumber.of(bytes.length));
    }

    async function save() {
      writeOutlines();
      if (typeof opts.pageMap === 'function') writeTextStream(opts.pageMap(), PAGE_MAP_KEY, PAGE_MAP_SIZE_KEY);
      writeTextStream(opts.fileList, FILE_LIST_KEY, FILE_LIST_SIZE_KEY);
      writeInfo();
      return out.save({ useObjectStreams: false });
    }

    /** Points a bookmark at another page (a place known only later). */
    function setBookmarkPage(id, page) {
      if (marks[id] && Number.isInteger(page)) marks[id].page = page;
    }

    return {
      addPdf,
      addPages,
      bookmark,
      setBookmarkPage,
      save,
      doc: out,
      get pageCount() {
        return out.getPageCount();
      },
      get inputBytes() {
        return inputBytes;
      }
    };
  }

  // -----------------------------------------------------------------------------------------------
  // Parts
  // -----------------------------------------------------------------------------------------------

  /**
   * @param {{ id, pages:number, bytes:number }[]} docs   documents in merge order (sizes estimated)
   * @param {object} limits  { technical: { pages, bytes }, user?: { pages?, bytes? }, keepTogether? (default true) }
   * @returns {{ items: { id, from:number, to:number }[], pages:number, bytes:number }[]}
   *   from/to: page range of the document in the part ([from, to), 0-based)
   */
  function planParts(docs, limits) {
    const tech = limits.technical;
    const user = limits.user || {};
    const keep = limits.keepTogether !== false;
    const maxPages = Math.max(1, Math.min(tech.pages, user.pages || Infinity));
    const maxBytes = Math.max(1, Math.min(tech.bytes, user.bytes || Infinity));
    const parts = [];
    let cur = { items: [], pages: 0, bytes: 0 };
    const close = () => {
      if (cur.items.length) parts.push(cur);
      cur = { items: [], pages: 0, bytes: 0 };
    };
    for (const d of docs) {
      const pages = Math.max(0, d.pages);
      const perPage = pages ? d.bytes / pages : d.bytes;
      const fits = (p, b) => cur.pages + p <= maxPages && cur.bytes + b <= maxBytes;
      if (fits(pages, d.bytes)) {
        cur.items.push({ id: d.id, from: 0, to: pages });
        cur.pages += pages;
        cur.bytes += d.bytes;
        continue;
      }
      const overTechnical = pages > tech.pages || d.bytes > tech.bytes;
      if (keep && !overTechnical) {
        // Kept together: a part of its own (even when over the user's limit alone).
        close();
        cur.items.push({ id: d.id, from: 0, to: pages });
        cur.pages = pages;
        cur.bytes = d.bytes;
        continue;
      }
      // Split between pages: the user allows it, or the document alone is over the technical limit
      // (then it starts a part of its own).
      if (keep) close();
      let from = 0;
      while (from < pages) {
        let take = Math.min(pages - from, maxPages - cur.pages, perPage > 0 ? Math.floor((maxBytes - cur.bytes) / perPage) : Infinity);
        if (take <= 0) {
          if (cur.items.length) {
            close();
            continue;
          }
          take = 1; // one page over the size limit still gets a part of its own
        }
        cur.items.push({ id: d.id, from, to: from + take });
        cur.pages += take;
        cur.bytes += take * perPage;
        from += take;
      }
    }
    close();
    return parts;
  }

  /**
   * "dava-dosyasi-birlesik.pdf" → "dava-dosyasi-birlesik-1.pdf" … ("-01" when there are more than
   * 9 parts); one part keeps the name unchanged.
   */
  function partFileName(name, index, total) {
    if (total <= 1) return name;
    const width = String(total).length;
    const n = String(index + 1).padStart(width, '0');
    return name.replace(/(\.pdf)?$/i, `-${n}.pdf`);
  }

  const exported = { hasActions, isWebAddress, createMerger, planParts, partFileName, MERGE_VERSION, MARKER_KEY, FILE_LIST_KEY, FILE_LIST_SIZE_KEY, PAGE_MAP_KEY, PAGE_MAP_SIZE_KEY };
  ns.pdfMerge = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
