/**
 * Merged PDFs: one PDF per document (main document + attachments + archive contents) and
 * one PDF for the whole case (cover + every document in chronological order), split into parts when
 * one file would be too large.
 *
 * How a document is collected (pass 1):
 *  - its files are taken in UYAP order: main document, attachments by their number;
 *  - every file is converted with convert-pdf.js (PDF as it is, UDF, TIFF, pictures, text, XML,
 *    HTML, spreadsheets); an archive is opened with archive-reader.js and its contents follow it,
 *    nested archives in place (the e-Yazışma package's metadata and signatures are left out);
 *  - a file whose content (SHA-256) is already in the merged PDF is not added again: its bookmark
 *    says which file it repeats and points there; an archive that only repeats the document's own
 *    files is left out the same way;
 *  - a file that cannot go into a PDF (Word, RAR, audio, video, encrypted, damaged, unknown, past
 *    the automatic archive limits) gets a placeholder page (name, place, type, size, SHA-256,
 *    reason); empty files are skipped;
 *  - the result is a bookmark tree whose leaves hold PDF segments (pages counted, bytes measured).
 * Writing (pass 2) copies the segments' pages into the output (pdf-merge.js); a document that is
 * split over parts continues with "(devam)" bookmarks.
 *
 * Names: generated-files.js (mergedDocumentName, CASE_MERGED_PDF) and pdf-merge.js (partFileName).
 * Every merged PDF carries "/KatipBirlesik <version>" and "/KatipKaynak (<fingerprint>)": the
 * fingerprint is the SHA-256 of the inputs and settings, so an up-to-date merged PDF is not made
 * again, and a PDF of that name without the mark (not made by Kâtip) is never replaced.
 *
 * Making a case merged PDF again (options.old, merged-map.js): a file that is only in the PDF being
 * replaced is taken from it page by page; new documents go to their place in time among them; a
 * document that is no longer in UYAP's list keeps its place and is told (cover, result `gone`).
 *
 * Runs in the extension (writer document, merge page) and in Node (tests).
 */
(function initKatipMergedPdf(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function dep(name, file) {
    if (ns[name]) return ns[name];
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require(file);
    throw new Error(`${file} yüklenmemiş.`);
  }
  const archiveReader = () => dep('archiveReader', '../shared/archive-reader.js');
  const convertPdf = () => dep('convertPdf', './convert-pdf.js');
  const pdfMerge = () => dep('pdfMerge', './pdf-merge.js');
  const mergedMap = () => dep('mergedMap', './merged-map.js');
  const docConvert = () => dep('docConvert', './doc-convert.js');
  const udfPdf = () => dep('udfPdf', './udf-pdf.js');
  const fileType = () => dep('fileType', '../shared/file-type.js');
  const generated = () => {
    if (typeof ns.mergedDocumentName === 'function') return ns;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('../shared/generated-files.js');
    throw new Error('generated-files.js yüklenmemiş.');
  };

  /** Changes whenever merged PDFs change in a way that warrants making them again. */
  const MERGED_VERSION = 1;
  // UDF fields with different values, in a PDF made from one file (udf-pdf.js VARIANTS_KEY)
  const VARIANTS_KEY = 'KatipFarkliDeger';
  /** Why a file is not wholly in the PDF (convert-pdf.js truncatedReason). */
  const cutReason = (r) => `${(r && r.truncatedReason) || 'İçeriğinin bir bölümü PDF’te eksik kaldı'}; özgün dosya saklanır`;
  const SOURCE_KEY = 'KatipKaynak';
  /** "/KatipBolum (2/3)": which part of how many a file is (an up-to-date merge has all its parts). */
  const PART_KEY = 'KatipBolum';

  const MiB = 1024 * 1024;

  /**
   * Technical limits of one merged PDF, measured in Chrome with the synthetic load test
   * (tests/merge-load.mjs, 2026-12-09, Chrome 158): pdf-lib keeps every copied page and the whole
   * output in memory until the file is written. Measured: the page count costs little (10 000 pages,
   * 670 MB: saved in 6 s); the size decides — while saving, the page's memory reaches about three
   * times the output (1 GB → 2.9 GB), and a file of 2 GB or more cannot be handed over at all
   * (Chrome refuses a single buffer of that size). 600 MB keeps the page under about 2 GB.
   * A part is closed before either limit would be passed.
   */
  const TECHNICAL_LIMITS = Object.freeze({ pages: 10000, bytes: 600 * MiB });

  /** A file larger than this is not read into memory for merging (archive-reader's memory limit). */
  const MAX_IN_MEMORY = 300 * MiB;

  /** Room kept in every part for its cover page(s) (at least; the first part's cover is measured). */
  const COVER_RESERVE = Object.freeze({ pages: 2, bytes: 1 * MiB });

  /** Defaults of the merge settings (the user's limits only make parts smaller). */
  const DEFAULT_OPTIONS = Object.freeze({
    keepTogether: true,
    maxPartMB: 0,
    maxPartPages: 0,
    coverDetails: true,
    tableMode: 'fit',
    // Keys of file-type.js PDF_KIND_KEYS not turned into PDFs: an information page takes their place
    skipPdfKinds: [],
    extractArchives: 'off',
    keepVariantOriginals: false,
    renumberUnmerged: false,
    // XML, JSON, e-signatures, .eyp … (file-type.js nonContentKind) go into PDFs only when set
    includeDataFiles: false,
    // Bookmarks for what was left out as a repeat ("… ile aynı", repeating archives)
    repeatNotes: false,
    // Case merge: a document or file met again (same global evrak no or SHA-256): 'first' (kept
    // where it comes first), 'last' (kept where it comes last), 'all' (kept everywhere)
    duplicates: 'all'
  });
  const DUPLICATE_POLICIES = Object.freeze(['first', 'last', 'all']);

  function normalizeOptions(raw = {}) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const intIn = (v, min, max) => {
      const n = Number.parseInt(v, 10);
      return Number.isFinite(n) && n >= min ? Math.min(max, n) : 0;
    };
    return {
      keepTogether: src.keepTogether !== false,
      maxPartMB: intIn(src.maxPartMB, 1, Math.floor(TECHNICAL_LIMITS.bytes / MiB)),
      maxPartPages: intIn(src.maxPartPages, 1, TECHNICAL_LIMITS.pages),
      coverDetails: src.coverDetails !== false,
      tableMode: src.tableMode === 'actual' ? 'actual' : 'fit',
      // "tableMode: 'none'" of earlier versions: the tables are left out.
      skipPdfKinds: fileType().PDF_KIND_KEYS.filter((k) => (Array.isArray(src.skipPdfKinds) && src.skipPdfKinds.includes(k)) || (k === 'table' && src.tableMode === 'none')),
      extractArchives: ['off', 'unmerged', 'all'].includes(src.extractArchives) ? src.extractArchives : 'off',
      keepVariantOriginals: src.keepVariantOriginals === true,
      renumberUnmerged: src.renumberUnmerged === true,
      includeDataFiles: src.includeDataFiles === true,
      repeatNotes: src.repeatNotes === true,
      duplicates: DUPLICATE_POLICIES.includes(src.duplicates) ? src.duplicates : 'all'
    };
  }

  /** options.technical replaces the measured limits (tests only). */
  function limitsOf(options, reserve = null) {
    const o = normalizeOptions(options);
    const r = reserve || { pages: 0, bytes: 0 };
    const tech = (options && options.technical) || TECHNICAL_LIMITS;
    return {
      technical: { pages: Math.max(1, tech.pages - r.pages), bytes: Math.max(MiB, tech.bytes - r.bytes) },
      user: {
        pages: o.maxPartPages ? Math.max(1, o.maxPartPages - r.pages) : 0,
        bytes: o.maxPartMB ? Math.max(MiB, o.maxPartMB * MiB - r.bytes) : 0
      },
      keepTogether: o.keepTogether
    };
  }

  // -----------------------------------------------------------------------------------------------
  // Small helpers
  // -----------------------------------------------------------------------------------------------

  async function toBytes(input) {
    if (!input) return null;
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof input.arrayBuffer === 'function') return new Uint8Array(await input.arrayBuffer());
    return null;
  }

  function nameOf(relPath) {
    return String(relPath || '').replace(/\\/g, '/').split('/').pop() || '';
  }

  function dirOf(relPath) {
    const parts = String(relPath || '').replace(/\\/g, '/').split('/');
    parts.pop();
    return parts.join('/');
  }

  function hasExtension(relPath) {
    return /\.[a-z0-9]{1,8}$/i.test(nameOf(relPath));
  }

  function hex(bytes) {
    let s = '';
    for (const v of bytes) s += v.toString(16).padStart(2, '0');
    return s;
  }

  async function sha256Hex(bytes) {
    return archiveReader().sha256Hex(bytes);
  }

  async function digestText(text) {
    return sha256Hex(new TextEncoder().encode(text));
  }

  const zipReader = () => dep('zipReader', '../shared/zip-reader.js');
  const UDF_CODE_ENTRY = /<entry\s+key="uyapdogrulamakodu"\s*>[^<]*<\/entry>/g;

  /**
   * What makes two files "the same document" when their bytes differ: UYAP puts a new verification
   * code ("uyapdogrulamakodu" in documentproperties.xml) into a UDF every time it is downloaded, so
   * two downloads of one document differ only there (and in the ZIP's own dates). For a UDF the key
   * is the digest of its entries with that code left out; for any other file, its SHA-256.
   */
  async function contentKey(bytes, sha, name) {
    if (bytes && bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && /\.udf$/i.test(String(name || ''))) {
      try {
        const zr = zipReader();
        const entries = zr.listZipEntries(bytes).filter((e) => !e.dir);
        if (entries.length <= 64 && entries.some((e) => e.name === 'content.xml')) {
          const parts = [];
          for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
            let data = await zr.readZipEntry(bytes, e);
            if (e.name === 'documentproperties.xml') data = new TextEncoder().encode(new TextDecoder().decode(data).replace(UDF_CODE_ENTRY, ''));
            parts.push(`${e.name}\u0000${await sha256Hex(data)}`);
          }
          return `u:${await digestText(parts.join('\n'))}`;
        }
      } catch {
        // not a readable UDF: its bytes decide
      }
    }
    return `s:${sha}`;
  }

  function trDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  }

  function abortIf(signal) {
    if (signal && signal.aborted) {
      const err = new Error('Birleşik PDF oluşturma durduruldu.');
      err.code = 'ABORTED';
      throw err;
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Names
  // -----------------------------------------------------------------------------------------------

  /**
   * Path of a document's merged PDF, from the path of its main document (or of one of its
   * attachments when the main document is not in the folder):
   *   ".../<name>-anaevrak.udf"      → ".../<name>-birlesik.pdf"
   *   ".../<doc folder>/anaevrak.pdf" → ".../<doc folder>/birlesik.pdf"
   *   ".../<name>-ek-002-<no>.pdf"   → ".../<name>-birlesik.pdf"
   *   ".../<doc folder>/ek-002-<no>.tif" → ".../<doc folder>/birlesik.pdf"
   * '' when the path does not follow the naming rules of a document with attachments.
   */
  function mergedDocumentPath(relPath) {
    const dir = dirOf(relPath);
    const stem = nameOf(relPath).replace(/\.[a-z0-9]{1,8}$/i, '');
    let base = null;
    let m;
    if (/^anaevrak$/i.test(stem) || /^ek-\d{3,}(-[^/]*)?$/i.test(stem)) base = '';
    else if ((m = stem.match(/^(.+)-anaevrak$/i))) base = m[1];
    else if ((m = stem.match(/^(.+?)-ek-\d{3,}(?:-[0-9]+|-nosuz)?$/i))) base = m[1];
    if (base === null) return '';
    const name = generated().mergedDocumentName(base, base === '' && Boolean(dir));
    if (base === '' && !dir) return '';
    return dir ? `${dir}/${name}` : name;
  }

  /**
   * Attachments that are saved because they could not go into the merged PDF keep their UYAP
   * number by default ("ek-003-<no>"); with renumbering they are numbered from "ek-001" in UYAP
   * order. Only the "ek-NNN" part of the name changes.
   * @param {string[]} relPaths  paths of the attachments that are saved, in UYAP order
   * @returns {Map<string, string>} path → new path (only changed ones)
   */
  function renumberUnmergedAttachments(relPaths) {
    const out = new Map();
    const list = (relPaths || []).filter(Boolean);
    const width = Math.max(3, String(list.length).length);
    list.forEach((p, i) => {
      const dir = dirOf(p);
      const name = nameOf(p);
      const renamed = name.replace(/(^|-)ek-\d{3,}(?=-|\.|$)/i, (all, lead) => `${lead}ek-${String(i + 1).padStart(width, '0')}`);
      if (renamed !== name) out.set(p, dir ? `${dir}/${renamed}` : renamed);
    });
    return out;
  }

  // -----------------------------------------------------------------------------------------------
  // Documents of the case (from the case index model, case-index.js)
  // -----------------------------------------------------------------------------------------------

  /**
   * Groups the rows of the case index model (chronological, attachments after their main
   * document) into documents.
   * @returns {{ seq, key, main, attachments, date, label, type, globalNo }[]}
   */
  function groupDocuments(model) {
    const rows = (model && model.rows) || [];
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const groups = [];
    const groupOfKey = new Map();
    for (const r of rows) {
      const parent = r.isAttachment && r.parentKey >= 0 ? byKey.get(r.parentKey) : null;
      if (parent && !parent.isAttachment && groupOfKey.has(parent.key)) {
        groupOfKey.get(parent.key).attachments.push(r);
        continue;
      }
      const g = {
        seq: groups.length + 1,
        key: r.key,
        main: r.isAttachment ? null : r,
        attachments: r.isAttachment ? [r] : [],
        date: r.date,
        label: r.isAttachment ? r.parentLabel || r.label : r.label,
        type: r.type,
        globalNo: r.isAttachment ? '' : r.globalNo
      };
      groups.push(g);
      groupOfKey.set(r.key, g);
    }
    for (const g of groups) g.attachments.sort((a, b) => (a.attachmentIndex || 0) - (b.attachmentIndex || 0));
    return groups;
  }

  function attachmentTitle(row) {
    const n = Number(row.attachmentIndex) || 0;
    const head = n ? `Ek ${n}` : 'Ek';
    // The attachment is a document of the case in its own right: named after it.
    if (row.sameAs && row.sameAs.label) {
      const d = trDate(row.sameAs.date);
      return `${head} — ${String(row.sameAs.label).trim()}${d ? ` (${d})` : ''}`;
    }
    const label = String(row.label || '').trim();
    const type = String(row.type || '').trim();
    // The type of an attachment is its main document's (UYAP gives an attachment none of its own).
    const ownType = type && type.toLocaleLowerCase('tr-TR') !== String(row.parentLabel || '').trim().toLocaleLowerCase('tr-TR');
    const extra = label && !/^ek\b/i.test(label) ? label : ownType && !/^ek\b/i.test(type) ? type : '';
    return extra ? `${head} — ${extra}` : head;
  }

  function documentTitle(g, withSeq = true) {
    const parts = [];
    if (withSeq) parts.push(`${g.seq}.`);
    const date = trDate(g.date);
    if (date) parts.push(date);
    parts.push(String(g.label || g.type || 'Evrak').trim());
    if (g.globalNo) parts.push(`(${g.globalNo})`);
    return parts.join(' ');
  }

  function statusText(status) {
    return {
      missing: 'klasörde yok',
      failed: 'indirilemedi',
      notSelected: 'indirilmek üzere seçilmedi',
      merged: 'özgünü klasörde yok, daha önce oluşturulan birleşik PDF’te'
    }[status] || 'klasörde yok';
  }

  // -----------------------------------------------------------------------------------------------
  // Pass 1: collecting one document
  // -----------------------------------------------------------------------------------------------

  /**
   * Environment of a merge.
   *   readFile(relPath) → Blob | Uint8Array | null
   *   loadFont(file) → bytes, PDFLib?, XLSX?, decodeImage?
   *   store   { put(bytes) → id, get(id) → bytes, clear() } keeps converted segments between the
   *           passes (memory by default; the merge page keeps them on disk)
   *   approved  Set of relative paths of archives the user approved past the automatic limits
   *   seen    Map sha256 → { label, key } of files already in the merged PDF (shared by a case merge)
   *   seenNo  Map global evrak no → { label, sha } of documents/attachments already in (case merge,
   *           duplicates 'first')
   *   skipFiles  Map relative path → { label, sha }: files kept at a later place (duplicates 'last')
   *   carryOf(row) → record of the old case merged PDF (merged-map.js) that stands for a file that is
   *           not in the folder, or null; places Map content → where it is, notes [] (case merge)
   *   includeDataFiles, repeatNotes (normalizeOptions)
   *   tableMode, now, signal, onProgress
   *   onArchive({ path, analysis, unmerged })  called for every archive that was opened, while it is
   *           open (its contents can be written out)
   */
  /**
   * Converted segments kept on disk between the two passes of a case merge: in the extension's own
   * private file area of the browser (Origin Private File System), never in the user's folders; the
   * folder is removed when the merge ends (and left-overs of an interrupted merge when the next one
   * starts).
   */
  async function createOpfsStore() {
    const nav = root.navigator;
    if (!nav || !nav.storage || typeof nav.storage.getDirectory !== 'function') return null;
    const folders = dep('folderStore', '../shared/folder-store.js');
    const top = await nav.storage.getDirectory();
    await folders.clearMergeLeftovers(nav).catch(() => {});
    const dirName = `${folders.MERGE_DIR}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    // Held until the merge ends (a page that goes away lets go of it): the folder is in use
    let letGo = () => {};
    await new Promise((ready) => {
      if (!nav.locks) ready();
      else nav.locks.request(dirName, () => new Promise((end) => {
        letGo = end;
        ready();
      })).catch(ready);
    });
    const dir = await top.getDirectoryHandle(dirName, { create: true });
    let next = 1;
    return {
      async put(bytes) {
        const id = next++;
        const fh = await dir.getFileHandle(`${id}.pdf`, { create: true });
        const w = await fh.createWritable();
        try {
          await w.write(bytes);
          await w.close();
        } catch (err) {
          await w.abort().catch(() => {});
          throw err;
        }
        return id;
      },
      async get(id) {
        const fh = await dir.getFileHandle(`${id}.pdf`);
        return new Uint8Array(await (await fh.getFile()).arrayBuffer());
      },
      async clear() {
        await top.removeEntry(dirName, { recursive: true }).catch(() => {});
        letGo();
      }
    };
  }

  function createMemoryStore() {
    const map = new Map();
    let next = 1;
    return {
      async put(bytes) {
        const id = next++;
        map.set(id, bytes);
        return id;
      },
      async get(id) {
        return map.get(id) || null;
      },
      async clear() {
        map.clear();
      },
      get size() {
        return map.size;
      }
    };
  }

  /**
   * One document → { tree, pages, bytes, files, approvals, unmerged, missing }.
   *  tree       { title, children: [node] }; node: { title, seg?, children?, note?, ref? }
   *             seg: { id (store) | path (original PDF) | src [{ path, from, to }] (pages of the old
   *             case merged PDF), pages, size }; placeholder: what an information page says;
   *             files: indexes of the files a top-level node belongs to
   *  files      per file of the document: { path, role, title, sha256, size, no, result }
   *             result: 'merged' | 'partial' | 'placeholder' | 'duplicate' | 'repeat' | 'empty' |
   *                     'missing' | 'approval' | 'excluded' (a data file, file-type.js nonContentKind)
   *  excluded   data files left out of the PDF (also inside archives): { path, inner, title }
   *  approvals  archives past the automatic limits: { path, title, reasons }
   *  unmerged   content that is in the PDF only as a placeholder: { path, inner, title, reason }
   *  missing    files of the document that are not in the folder: { title, status }
   *  variants   UDF fields with different values, of which the first is in the PDF:
   *             { path, title, inner, field, shown, others }
   */
  async function collectDocument(group, env) {
    const P = env.PDFLib || root.PDFLib;
    const store = env.store || createMemoryStore();
    const seen = env.seen || new Map();
    const approved = env.approved || new Set();
    const result = { tree: { title: documentTitle(group, false), children: [] }, pages: 0, bytes: 0, files: [], approvals: [], unmerged: [], missing: [], excluded: [], variants: [] };
    // The file being collected, for its variants (also when its content is already in the PDF)
    let current = null;
    const noteVariants = (variants, inner = '') => {
      for (const v of variants || []) result.variants.push({ path: current.path, title: current.title, inner, field: v.field, shown: v.shown, others: v.others });
    };
    const leftOut = (name, type, size = 0) => {
      const k = fileType().nonContentKind(name, type, size);
      return k === 'system' || (k === 'data' && !env.includeDataFiles) ? k : '';
    };
    const conv = (bytes, name, type, extra = {}) =>
      convertPdf().convertToPdf(bytes, { ...extra, name, type, loadFont: env.loadFont, PDFLib: P, XLSX: env.XLSX, decodeImage: env.decodeImage, tableMode: env.tableMode, skipKinds: env.skipKinds || [], keepVariants: Boolean(env.keepVariantOriginals), now: env.now });

    const files = [];
    if (group.main) files.push({ row: group.main, role: 'main', index: 0, title: 'Ana evrak', no: String(group.globalNo || group.main.globalNo || '') });
    for (const a of group.attachments) files.push({ row: a, role: 'attachment', index: Number(a.attachmentIndex) || 0, title: a.goneTitle || attachmentTitle(a), no: String(a.globalNo || '') });

    // Read every file once to know the document's own hashes (an archive repeating them is a repeat).
    for (const f of files) {
      abortIf(env.signal);
      f.path = f.row.path || '';
      if (!f.path && typeof env.carryOf === 'function') f.carry = env.carryOf(f.row);
      if (f.carry && mergedMap().isInPdf(f.carry)) f.sha256 = f.carry.sha256;
      if (!f.path) continue;
      const file = await env.readFile(f.path);
      if (file && typeof file.size === 'number' && file.size > MAX_IN_MEMORY) {
        f.tooLarge = file.size;
        f.sha256 = `size:${file.size}`;
        continue;
      }
      f.bytes = await toBytes(file);
      f.sha256 = f.bytes ? await sha256Hex(f.bytes) : null;
    }
    const docLabel = (f) => (env.labelPrefix ? `${env.labelPrefix} › ${f.title}` : f.title);

    async function addSegment(parent, title, bytes, pages, { original = null, key = null, placeholder = null } = {}) {
      const seg = original ? { path: original, pages, size: bytes.length } : { id: await store.put(bytes), pages, size: bytes.length };
      parent.children.push({ title, seg, key, ...(placeholder ? { placeholder } : {}) });
      result.pages += pages;
      result.bytes += bytes.length;
    }

    async function addPlaceholder(parent, title, info, key = null) {
      const ph = await convertPdf().placeholderPdf(info, { loadFont: env.loadFont, PDFLib: P, now: env.now });
      await addSegment(parent, `${title} (eklenemedi)`, ph.bytes, ph.pages, { key, placeholder: info });
    }

    // Bookmarks of what was left out as a repeat: only when so set (normalizeOptions repeatNotes).
    function noteNode(parent, title, ref, extra = {}) {
      if (env.repeatNotes) parent.children.push({ title, note: true, ref, ...extra });
    }

    function duplicateNode(parent, title, sha) {
      const ref = seen.get(sha);
      noteNode(parent, `${title} — ${ref.label} ile aynı`, sha, { base: title, end: ' ile aynı' });
    }

    /** Content now in the PDF: a later copy of it is a repeat. */
    function remember(sha, entry) {
      seen.set(sha, entry);
      if (env.places && !entry.placeholder) env.places.set(sha, entry.label);
    }

    // Top-level nodes belong to the file they were made for (merged-map.js).
    let tagged = 0;
    const tagNodes = (i) => {
      for (; tagged < result.tree.children.length; tagged++) if (!result.tree.children[tagged].files) result.tree.children[tagged].files = [i];
    };

    /**
     * A file that is only in the case merged PDF being replaced: its nodes are taken over, the pages
     * by their place in that PDF. An information page is made again (it says where the file stands).
     */
    const takenNodes = new Map();
    async function carryFile(f, rec, i) {
      const m = mergedMap();
      const real = (key) => Boolean(key && seen.has(key) && !seen.get(key).placeholder);
      const same = async (x) => x && (x.sha === rec.sha256 || (typeof x.key === 'function' ? await x.key() : x.key) === rec.key);
      const out = { path: f.row.listedPath || rec.path, role: f.role, index: f.index, title: f.title, sha256: rec.sha256 || null, key: rec.key, size: rec.size, no: f.no || rec.no, result: rec.result, covered: rec.covered, byNumber: false, carried: true };
      if (f.row.gone) out.goneSince = rec.goneSince || localDay(env.now);
      result.files.push(out);
      for (const v of f.row.variants || rec.variants || []) result.variants.push({ path: out.path, title: f.title, ...v });
      const location = docLabel(f);
      const later = env.skipFiles ? env.skipFiles.get(out.path) : null;
      if (await same(later)) {
        out.result = 'duplicate';
        noteNode(result.tree, `${f.title} — ${later.label} olarak`, later.sha, { forward: true, base: f.title, end: ' olarak' });
        return;
      }
      const earlier = env.seenNo && out.no ? env.seenNo.get(out.no) : null;
      if ((await same(earlier)) || (m.isInPdf(rec) && real(rec.sha256))) {
        out.result = 'duplicate';
        if (real(rec.sha256)) duplicateNode(result.tree, f.title, rec.sha256);
        return;
      }
      const copy = async (node, label) => {
        if (node.note) {
          if (!env.repeatNotes) return null;
          const note = { title: node.title, note: true, ref: node.ref, atStart: node.atStart, base: node.base, end: node.end, forward: true };
          if (node.ref && node.base && Array.isArray(env.notes)) env.notes.push(note);
          return note;
        }
        if (node.children) {
          const sub = { title: node.title, children: [] };
          for (const c of node.children) {
            const x = await copy(c, `${label} › ${c.title}`);
            if (x) sub.children.push(x);
          }
          return sub;
        }
        if (real(node.key)) {
          const at = { children: [] };
          duplicateNode(at, node.title, node.key);
          return at.children[0] || null;
        }
        if (node.placeholder) {
          const info = { ...node.placeholder };
          if (env.labelPrefix) info.location = String(info.location || '').replace(/^\d+\. evrak/, env.labelPrefix);
          const at = { children: [] };
          await addPlaceholder(at, node.title.replace(/ \(eklenemedi\)$/, ''), info, node.key || null);
          return at.children[0];
        }
        result.pages += node.seg.pages;
        result.bytes += node.seg.size;
        if (node.key) remember(node.key, { label, variants: [] });
        return { title: node.title, seg: node.seg, key: node.key || null };
      };
      // The file's name may say more now (an attachment that is also a document of the case).
      const retitle = (t) => (f.title !== rec.title && rec.title && String(t || '').startsWith(rec.title) ? `${f.title}${t.slice(rec.title.length)}` : t);
      for (const old of rec.nodes) {
        // One node for several files: a document that went in as its own merged PDF
        if (takenNodes.has(old)) {
          const made = takenNodes.get(old);
          if (made && !made.files.includes(i)) made.files.push(i);
          continue;
        }
        const made = await copy({ ...old, title: retitle(old.title), base: retitle(old.base) }, location);
        if (made) {
          made.files = [i];
          result.tree.children.push(made);
        }
        takenNodes.set(old, made);
      }
      if (!m.isInPdf(rec) || !m.hasPages(rec)) return;
      if (rec.sha256 && !seen.has(rec.sha256)) remember(rec.sha256, { label: location });
      if (env.seenNo && out.no && !env.seenNo.has(out.no)) env.seenNo.set(out.no, { label: location, sha: rec.sha256, key: async () => rec.key });
    }

    let lastCut = '';
    let lastVariantsOnly = false;
    async function addContent(parent, { bytes, title, name, location, keptAs, sha, type, originalPath, rec, inner = '' }) {
      if (seen.has(sha)) {
        noteVariants(seen.get(sha).variants, inner);
        duplicateNode(parent, title, sha);
        rec.result = rec.result || 'duplicate';
        return 'duplicate';
      }
      const r = await conv(bytes, name, type);
      if (r.ok) {
        remember(sha, { label: location, variants: r.variants || [] });
        noteVariants(r.variants, inner);
        lastVariantsOnly = Boolean(r.variantsOnly);
        await addSegment(parent, title, r.bytes, r.pages, { original: r.original && originalPath ? originalPath : null, key: sha });
        lastCut = r.truncated ? cutReason(r) : '';
        return r.truncated ? 'partial' : 'merged';
      }
      seen.set(sha, { label: location, placeholder: true });
      // A name's extension is shown when the content was not recognised (e.g. a Word 2.0 ".doc").
      const typeLabel = type && type.kind === 'unknown' && type.hintExt ? `${r.typeLabel} (adının uzantısı .${type.hintExt})` : r.typeLabel;
      await addPlaceholder(parent, title, { name, location, typeLabel, size: bytes.length, sha256: sha, reason: r.reason, keptAs }, sha);
      return 'placeholder';
    }

    // Files of the document outside an archive: its other files and the contents of the archives
    // before it (an archive repeating them adds nothing).
    const docKnown = new Map();
    for (const f of files) if (f.sha256) docKnown.set(f.sha256, f.title);
    const addKnownNodes = (nodes, prefix) => {
      for (const n of nodes) {
        if (n.children) addKnownNodes(n.children, `${prefix} › ${n.title}`);
        else if (n.seg && n.key && !n.placeholder && !docKnown.has(n.key)) docKnown.set(n.key, `${prefix} › ${n.title}`);
      }
    };
    for (const f of files) if (f.carry && mergedMap().isInPdf(f.carry)) addKnownNodes(f.carry.nodes, f.title);
    const addKnownLeaves = (level, prefix) => {
      for (const n of level.entries || []) {
        if (n.children && n.children.status === 'ok') addKnownLeaves(n.children, `${prefix} › ${n.displayName}`);
        else if (n.sha256 && n.status === 'ok' && !docKnown.has(n.sha256)) docKnown.set(n.sha256, `${prefix} › ${n.displayName}`);
      }
    };

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      abortIf(env.signal);
      tagNodes(i - 1);
      if (f.carry) {
        await carryFile(f, f.carry, i);
        continue;
      }
      const rec = { path: f.path, role: f.role, index: f.index, title: f.title, sha256: f.path ? f.sha256 || null : null, size: f.tooLarge || (f.bytes ? f.bytes.length : null), no: f.no, result: '' };
      result.files.push(rec);
      current = rec;
      if (!f.path) {
        rec.result = 'missing';
        result.missing.push({ title: f.title, status: f.row.status });
        continue;
      }
      const name = nameOf(f.path);
      const location = docLabel(f);
      if (env.places && f.bytes && f.bytes.length && /\.udf$/i.test(name)) rec.key = await contentKey(f.bytes, f.sha256, name);
      if (f.tooLarge) {
        rec.result = 'placeholder';
        rec.sha256 = null;
        await addPlaceholder(result.tree, f.title, { name, location, size: f.tooLarge, reason: 'Dosya, birleşik PDF’e eklenemeyecek kadar büyük.', keptAs: f.path });
        continue;
      }
      if (!f.bytes) {
        rec.result = 'placeholder';
        await addPlaceholder(result.tree, f.title, { name, location, reason: 'Dosya klasörden okunamadı.', keptAs: f.path });
        continue;
      }
      if (!f.bytes.length) {
        rec.result = 'empty';
        continue;
      }
      // The same document or file kept at a later place (case merge, duplicates 'last')
      const later = env.skipFiles ? env.skipFiles.get(f.path) : null;
      if (later) {
        rec.result = 'duplicate';
        // Kept only when its content differs (a UDF's new verification code is no difference).
        rec.byNumber = later.sha !== f.sha256 && later.key !== (await contentKey(f.bytes, f.sha256, name));
        noteNode(result.tree, `${f.title} — ${later.label} olarak`, later.sha, { forward: true, base: f.title, end: ' olarak' });
        continue;
      }
      // The same UYAP document already in (by its global evrak no; case merge, duplicates 'first')
      const earlier = env.seenNo && f.no ? env.seenNo.get(f.no) : null;
      if (earlier) {
        rec.result = 'duplicate';
        rec.byNumber = earlier.sha !== f.sha256 && (typeof earlier.key === 'function' ? await earlier.key() : `s:${earlier.sha}`) !== (await contentKey(f.bytes, f.sha256, name));
        noteNode(result.tree, `${f.title} — ${earlier.label} ile aynı evrak`, earlier.sha, { base: f.title, end: ' ile aynı evrak' });
        continue;
      }
      const rememberNo = () => {
        if (!env.seenNo || !f.no || env.seenNo.has(f.no)) return;
        // Only a UDF needs reading for its key (small files); no bytes are kept for later.
        const key = contentKey(/\.udf$/i.test(name) ? f.bytes : null, f.sha256, name);
        key.catch(() => {});
        env.seenNo.set(f.no, { label: location, sha: f.sha256, key: () => key });
      };
      if (!hasExtension(f.path)) {
        rec.result = 'placeholder';
        seen.set(f.sha256, { label: location, placeholder: true });
        await addPlaceholder(result.tree, f.title, {
          name, location, typeLabel: convertPdf().typeLabel('unknown'), size: f.bytes.length, sha256: f.sha256,
          reason: 'Türü içeriğinden anlaşılamadığı için uzantısız kaydedildi; PDF’e eklenmedi.', keptAs: f.path
        });
        continue;
      }
      const type = fileType().detectFileType(f.bytes, name);
      if (leftOut(name, type)) {
        rec.result = 'excluded';
        result.excluded.push({ path: f.path, inner: '', title: f.title });
        f.bytes = null;
        continue;
      }
      if (type.kind !== 'zip' && !archiveReader().isUdfWithFiles(type)) {
        rec.result = await addContent(result.tree, { bytes: f.bytes, title: f.title, name, location, keptAs: f.path, sha: f.sha256, type, originalPath: f.path, rec });
        if (rec.result === 'partial' && !lastVariantsOnly) result.unmerged.push({ path: f.path, inner: '', title: f.title, reason: lastCut });
        if (rec.result !== 'duplicate') rememberNo();
        f.bytes = null;
        continue;
      }

      // An archive: its contents follow it.
      if (seen.has(f.sha256)) {
        duplicateNode(result.tree, f.title, f.sha256);
        rec.result = 'duplicate';
        continue;
      }
      // Until it is opened below, an archive is in the PDF with an information page only.
      const archiveSeen = { label: location, placeholder: true };
      seen.set(f.sha256, archiveSeen);
      rememberNo();
      // Left out of "PDF’e çevrilecek dosya türleri": the archive is not opened.
      const archiveKey = type.kind === 'zip' ? 'archive' : 'udf';
      if ((env.skipKinds || []).includes(archiveKey)) {
        rec.result = 'placeholder';
        await addPlaceholder(result.tree, f.title, {
          name, location, typeLabel: convertPdf().typeLabel(type.kind === 'zip' ? 'zip' : 'udf'), size: f.bytes.length, sha256: f.sha256,
          reason: archiveKey === 'archive' ? 'Arşivler ayara göre açılmaz ve PDF’e çevrilmez.' : 'UYAP belgeleri ayara göre PDF’e çevrilmez.',
          keptAs: f.path
        });
        continue;
      }
      const known = new Map(docKnown);
      known.delete(f.sha256);
      const analysis = await archiveReader().analyzeArchive(f.bytes, { name, knownHashes: known, approved: approved.has(f.path) });
      if (analysis.needsApproval.length && !approved.has(f.path)) {
        rec.result = 'approval';
        result.approvals.push({ path: f.path, title: f.title, reasons: analysis.needsApproval.map((a) => a.message) });
        await addPlaceholder(result.tree, f.title, {
          name, location, typeLabel: convertPdf().typeLabel('zip'), size: f.bytes.length, sha256: f.sha256,
          reason: `Arşiv otomatik işleme sınırlarını aşıyor (${analysis.needsApproval.map((a) => a.message.toLocaleLowerCase('tr-TR')).join('; ')}); kullanıcı onayı bekleniyor.`,
          keptAs: f.path
        });
        continue;
      }
      if (analysis.status !== 'ok') {
        rec.result = 'placeholder';
        await addPlaceholder(result.tree, f.title, { name, location, typeLabel: convertPdf().typeLabel('zip'), size: f.bytes.length, sha256: f.sha256, reason: `Arşiv açılamadı: ${analysis.error || 'bozuk olabilir'}`, keptAs: f.path });
        continue;
      }
      addKnownLeaves(analysis, f.title);
      archiveSeen.placeholder = false;
      if (env.places) env.places.set(f.sha256, location);
      if (analysis.repeat) {
        rec.result = 'repeat';
        noteNode(result.tree, `${f.title} — yalnızca bu evrakın dosyalarını yineleyen arşiv`, null, { atStart: true });
        continue;
      }
      const kindLabel = { eyp: 'e-Yazışma paketi', 'uyap-package': 'UYAP evrak paketi', udf: 'UYAP belgesi ve ekleri' }[analysis.kind] || 'arşiv';
      const archNode = { title: `${f.title} (${kindLabel})`, children: [] };
      result.tree.children.push(archNode);
      let merged = 0;
      let other = 0;
      const walk = async (level, parent, prefix) => {
        if (level.kind === 'udf' && level === analysis) {
          // A UYAP document sent as an archive with extra files: the document first.
          const r = await conv(f.bytes, name, { kind: 'udf', group: 'document', ext: 'udf' }, { udfAlone: true });
          if (r.ok) {
            noteVariants(r.variants);
            await addSegment(parent, 'UYAP belgesi', r.bytes, r.pages);
            merged += 1;
          }
          if (!r.ok || r.truncated) {
            other += 1;
            result.unmerged.push({ path: f.path, inner: '', title: 'UYAP belgesi', reason: r.ok ? cutReason(r) : r.reason });
          }
        }
        if (level.cut) {
          other += 1;
          result.unmerged.push({ path: f.path, inner: prefix, title: prefix || name, reason: 'Arşivin sonu eksik; son dosyası okunamadı' });
        }
        for (const n of level.entries) {
          abortIf(env.signal);
          if (n.role === 'meta' || n.role === 'body') continue;
          const out = leftOut(n.fullPath || n.displayName, n.type, n.size);
          // Passed over only when it was looked into: a locked or broken file under such a name is told
          if (out === 'system' && (n.status === 'ok' || n.status === 'empty')) continue;
          if (out === 'data') {
            other += 1;
            result.excluded.push({ path: f.path, inner: n.fullPath, title: n.displayName });
            result.unmerged.push({ path: f.path, inner: n.fullPath, title: n.displayName, reason: `PDF’e alınmayan tür (${fileType().nonContentLabel(n.displayName)})`, excluded: true, node: n });
            continue;
          }
          const loc = `${location} › ${prefix ? `${prefix} › ` : ''}${n.displayName}`;
          // Where the file stands besides the PDF: told by the caller when it knows (udf-pdf-step.js).
          const keptAs = typeof env.archivePlace === 'function'
            ? env.archivePlace(f.path, n)
            : `${f.path} içinde ya da arşivin yanına çıkarılan dosyalar arasında`;
          if (n.children && n.children.status === 'ok') {
            if (n.sha256 && seen.has(n.sha256)) {
              duplicateNode(parent, n.displayName, n.sha256);
              continue;
            }
            if (n.sha256) remember(n.sha256, { label: loc });
            const sub = { title: n.displayName, children: [] };
            parent.children.push(sub);
            if (n.children.kind === 'udf') {
              const r = await conv(await n.readBytes(), n.displayName, { kind: 'udf', group: 'document', ext: 'udf' });
              if (r.ok) {
                noteVariants(r.variants, n.fullPath);
                await addSegment(sub, 'UYAP belgesi', r.bytes, r.pages);
                merged += 1;
              }
              if (!r.ok || r.truncated) {
                other += 1;
                result.unmerged.push({ path: f.path, inner: n.fullPath, title: n.displayName, reason: r.ok ? cutReason(r) : r.reason, node: n });
              }
            }
            await walk(n.children, sub, prefix ? `${prefix} › ${n.displayName}` : n.displayName);
            continue;
          }
          if (n.status === 'empty') continue;
          const brokenArchive = Boolean(n.children) && n.children.status !== 'ok';
          if (n.status !== 'ok' || brokenArchive) {
            other += 1;
            if (n.sha256 && seen.has(n.sha256)) {
              duplicateNode(parent, n.displayName, n.sha256);
              continue;
            }
            const typeKind = n.type ? n.type.kind : 'unknown';
            const reason = brokenArchive && n.status === 'ok' ? `Arşiv açılamadı: ${n.children.error || 'bozuk olabilir'}` : n.reason;
            result.unmerged.push({ path: f.path, inner: n.fullPath, title: n.displayName, reason, node: n });
            if (n.sha256) seen.set(n.sha256, { label: loc, placeholder: true });
            await addPlaceholder(parent, n.displayName, { name: n.displayName, location: loc, typeLabel: convertPdf().typeLabel(typeKind), size: n.size, sha256: n.sha256 || '', reason, keptAs }, n.sha256);
            continue;
          }
          const bytes = await n.readBytes();
          const outcome = await addContent(parent, { bytes, title: n.displayName, name: n.displayName, location: loc, keptAs, sha: n.sha256, type: n.type, originalPath: null, rec: {}, inner: n.fullPath });
          if (outcome !== 'placeholder') merged += 1;
          if (outcome === 'placeholder' || outcome === 'partial') {
            other += 1;
            result.unmerged.push({ path: f.path, inner: n.fullPath, title: n.displayName, reason: outcome === 'partial' ? lastCut : 'PDF’e eklenemedi', node: n });
          }
        }
      };
      await walk(analysis, archNode, '');
      rec.result = other ? (merged ? 'partial' : 'placeholder') : 'merged';
      // The caller may write the archive's contents out (extraction) while the archive is open.
      if (typeof env.onArchive === 'function') {
        const ex = await env.onArchive({ path: f.path, analysis, unmerged: result.unmerged.filter((u) => u.path === f.path) });
        // What did not go into the PDF was written next to the archive: its content is wholly kept.
        if (ex && ex.covered && (rec.result === 'partial' || rec.result === 'placeholder')) rec.covered = true;
      }
      f.bytes = null;
    }
    tagNodes(files.length - 1);
    return result;
  }

  function nodePages(node) {
    if (node.seg) return node.seg.pages;
    if (node.children) return node.children.reduce((s, c) => s + nodePages(c), 0);
    return 0;
  }

  // -----------------------------------------------------------------------------------------------
  // Fingerprint of the inputs (an up-to-date merged PDF is not made again)
  // -----------------------------------------------------------------------------------------------

  function filesOf(group) {
    const out = [];
    if (group.main && group.main.path) out.push({ role: 'main', index: 0, path: group.main.path });
    for (const a of group.attachments) if (a.path) out.push({ role: 'attachment', index: a.attachmentIndex || 0, path: a.path });
    return out;
  }

  /**
   * SHA-256 of what a merged PDF is made of: the versions of the merge and the converters, the
   * settings, every file of every document (role, number, SHA-256) and the archives the user
   * approved. Reads every file once. In a case merge a file that is only in a merged PDF counts
   * by the SHA-256 listed there, as it did when it was in the folder: the PDF stays up to date.
   */
  async function fingerprintGroups(groups, env, options = {}, scope = 'document') {
    const o = normalizeOptions(options);
    const lines = [`${scope}`, `v${MERGED_VERSION}`, `c${convertPdf().CONVERTER_VERSION}`, `t${o.tableMode}`, `k${o.keepTogether}`, `p${o.maxPartPages}`, `m${o.maxPartMB}`, `i${o.includeDataFiles}`, `n${o.repeatNotes}`, `r${o.renumberUnmerged}`, ...(o.keepVariantOriginals ? ['variants'] : []), ...(o.skipPdfKinds.length ? [`s${o.skipPdfKinds.join(',')}`] : [])];
    const caseScope = scope === 'case';
    if (caseScope) lines.push(`d${o.coverDetails}`, `u${o.duplicates}`, 'map1');
    for (const g of groups) {
      abortIf(env.signal);
      lines.push(`#${g.globalNo || g.key}`);
      // Files only in a document's merged PDF: by the SHA-256 the PDF lists for them
      const listed = [g.main, ...g.attachments].filter((r) => r && !r.path && r.mergedIn);
      if (!caseScope) for (const r of listed) lines.push(`in:${r.isAttachment ? r.attachmentIndex || 0 : 0}:${r.sha256 || '-'}`);
      const inCase = caseScope ? listed.map((r) => ({ role: r.isAttachment ? 'attachment' : 'main', index: r.isAttachment ? r.attachmentIndex || 0 : 0, sha256: r.sha256 || '-' })) : [];
      const order = (f) => (f.role === 'main' ? -1 : f.index);
      for (const f of inCase.length ? [...filesOf(g), ...inCase].sort((a, b) => order(a) - order(b)) : filesOf(g)) {
        if (!f.path) {
          lines.push(`${f.role}:${f.index}:${f.sha256}`);
          continue;
        }
        const file = await env.readFile(f.path);
        if (file && typeof file.size === 'number' && file.size > MAX_IN_MEMORY) {
          lines.push(`${f.role}:${f.index}:size:${file.size}:${file.lastModified || 0}`);
          continue;
        }
        const bytes = await toBytes(file);
        lines.push(`${f.role}:${f.index}:${bytes ? await sha256Hex(bytes) : '-'}`);
      }
    }
    lines.push(...[...(env.approved || [])].map(String).sort());
    return digestText(lines.join('\n'));
  }

  // -----------------------------------------------------------------------------------------------
  // The files a merged PDF holds ("/KatipDosyalar") and the duplicates of a case merge
  // -----------------------------------------------------------------------------------------------

  /** "dava-dosyasi-birlesik.pdf" or one of its parts. */
  function isCaseMergedName(relPath) {
    return nameOf(relPath).replace(/(-\d+)?\.pdf$/i, '').toLowerCase() === generated().GENERATED_NAMES.CASE_MERGED_PDF.replace(/\.pdf$/i, '').toLowerCase();
  }

  function localDay(date) {
    const d = date instanceof Date ? date : new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  /** Results of a file whose whole content is in the merged PDF (here or at another place). */
  const IN_PDF_RESULTS = new Set(['merged', 'duplicate', 'repeat']);

  /** Files of a collected document whose content is in the PDF: [{ path, size, sha256 }]. */
  function inPdfFiles(doc) {
    return (doc.files || [])
      // A file left out only for its evrak number (other bytes) is not in the PDF: it is kept.
      .filter((r) => r.path && r.sha256 && /^[0-9a-f]{64}$/.test(r.sha256) && !r.byNumber && (IN_PDF_RESULTS.has(r.result) || r.covered))
      .map((r) => ({ path: r.path, size: Number(r.size) || 0, sha256: r.sha256 }));
  }

  /**
   * Attachments of a document that are saved because they are not (wholly) in the PDF, numbered
   * from "ek-001" (renumberUnmerged). Only files that are not in the folder yet (env.isHeld: the
   * originals waiting to be written) are renamed, and only when every such attachment of the
   * document is one: a file already in the folder is never renamed.
   */
  function unmergedRenames(doc, env, opts) {
    if (!opts.renumberUnmerged || typeof env.isHeld !== 'function') return [];
    const out = (doc.files || []).filter((r) => r.role === 'attachment' && r.path && !IN_PDF_RESULTS.has(r.result) && r.result !== 'missing');
    if (!out.length || !out.every((r) => env.isHeld(r.path))) return [];
    return [...renumberUnmergedAttachments(out.map((r) => r.path)).entries()];
  }

  /**
   * Case merge, duplicates 'last': files met again later (same global evrak no or SHA-256) are left
   * out where they come first. Reads every file of the documents once.
   * @returns {Map<string, { label, sha }>} path → the place that keeps it
   */
  async function laterPlaces(groups, env) {
    const occ = [];
    const parent = new Map();
    const find = (k) => {
      while (parent.get(k) !== k) k = parent.get(k);
      return k;
    };
    const join = (a, b) => {
      if (!parent.has(a)) parent.set(a, a);
      if (!parent.has(b)) parent.set(b, b);
      const x = find(a);
      const y = find(b);
      if (x !== y) parent.set(y, x);
    };
    for (const g of groups) {
      abortIf(env.signal);
      const list = [];
      const carried = (r) => (!r.path && typeof env.carryOf === 'function' ? env.carryOf(r) : null);
      if (g.main && (g.main.path || carried(g.main))) list.push({ row: g.main, title: 'Ana evrak', no: String(g.globalNo || g.main.globalNo || '') });
      for (const a of g.attachments) if (a.path || carried(a)) list.push({ row: a, title: a.goneTitle || attachmentTitle(a), no: String(a.globalNo || '') });
      for (const f of list) {
        const rec = carried(f.row);
        if (rec) {
          if (!rec.sha256 || !mergedMap().isInPdf(rec) || !mergedMap().hasPages(rec)) continue;
          const keys = [`s:${rec.sha256}`];
          if (f.no) keys.push(`n:${f.no}`);
          for (const k of keys) if (!parent.has(k)) parent.set(k, k);
          if (keys.length > 1) join(keys[0], keys[1]);
          occ.push({ path: f.row.listedPath || rec.path, key: keys[0], sha: rec.sha256, content: rec.key, label: `${documentTitle(g, false)} › ${f.title}` });
          continue;
        }
        const file = await env.readFile(f.row.path);
        if (!file || (typeof file.size === 'number' && file.size > MAX_IN_MEMORY)) continue;
        const b = await toBytes(file);
        if (!b || !b.length) continue;
        const sha = await sha256Hex(b);
        const keys = [`s:${sha}`];
        if (f.no) keys.push(`n:${f.no}`);
        for (const k of keys) if (!parent.has(k)) parent.set(k, k);
        if (keys.length > 1) join(keys[0], keys[1]);
        occ.push({ path: f.row.path, key: keys[0], sha, content: await contentKey(b, sha, nameOf(f.row.path)), label: `${documentTitle(g, false)} › ${f.title}` });
      }
    }
    const lastOf = new Map();
    for (const o of occ) lastOf.set(find(o.key), o);
    const out = new Map();
    for (const o of occ) {
      const keep = lastOf.get(find(o.key));
      if (keep !== o) out.set(o.path, { label: keep.label, sha: keep.sha, key: keep.content });
    }
    return out;
  }

  const FILE_LIST_HEAD = 'KatipDosyalar 1';

  /**
   * Text of "/KatipDosyalar": the merged PDF's own path and, per line, a file whose content it holds
   * (SHA-256, size, path) or an attachment saved under a new number. Paths are relative to the case
   * folder; fields are separated by tabs.
   */
  function fileListText(files, renames, ownPath, variants = []) {
    const clean = (p) => String(p || '').replace(/[\t\r\n]/g, ' ');
    const lines = [FILE_LIST_HEAD, `K\t${clean(ownPath)}`];
    for (const f of files || []) lines.push(`F\t${f.sha256}\t${Number(f.size) || 0}\t${clean(f.path)}`);
    for (const [from, to] of renames || []) lines.push(`R\t${clean(from)}\t${clean(to)}`);
    for (const v of variants) lines.push(`V\t${clean(v.path)}\t${JSON.stringify({ inner: v.inner, field: v.field, shown: v.shown, others: v.others })}`);
    return `${lines.join('\n')}\n`;
  }

  function parseFileList(text) {
    const lines = String(text || '').split('\n');
    if (lines[0] !== FILE_LIST_HEAD) return null;
    const out = { own: '', files: [], renames: [], variants: [] };
    for (const line of lines.slice(1)) {
      const p = line.split('\t');
      if (p[0] === 'K' && p.length === 2) out.own = p[1];
      else if (p[0] === 'F' && p.length === 4 && /^[0-9a-f]{64}$/.test(p[1])) out.files.push({ sha256: p[1], size: Number(p[2]) || 0, path: p[3] });
      else if (p[0] === 'R' && p.length === 3) out.renames.push([p[1], p[2]]);
      else if (p[0] === 'V' && p.length === 3) {
        const v = variantsFrom(`[${p[2]}]`)[0];
        if (v) out.variants.push({ path: p[1], ...v });
      }
    }
    return out;
  }

  /** Variants stored in a PDF (JSON), checked: [{ inner, field, shown, others }]. */
  function variantsFrom(json) {
    let list = [];
    try {
      list = JSON.parse(json);
    } catch {
      list = [];
    }
    return (Array.isArray(list) ? list : [])
      .filter((v) => v && typeof v.field === 'string' && Array.isArray(v.others))
      .map((v) => ({ inner: String(v.inner || ''), field: v.field, shown: String(v.shown || ''), others: v.others.map(String) }));
  }

  /**
   * Variants of a PDF made from one file (udf-pdf.js; an archive's PDF: buildDocumentMerge). Its
   * information dictionary is at the start of the file, or before the cross-reference table.
   */
  async function readPdfVariants(file) {
    const size = file ? (typeof file.size === 'number' ? file.size : file.length) : 0;
    if (!size) return [];
    const key = `/${VARIANTS_KEY}`;
    let text = latin1(await sliceBytes(file, 0, Math.min(size, 65536)));
    if (!text.includes(key) && size > 65536) text = (await tailBeforeXref(file)).text;
    const at = text.lastIndexOf(key);
    const m = at < 0 ? null : text.slice(at + key.length).match(/^\s*<([0-9A-Fa-f]*)>/);
    if (!m) return [];
    const units = (m[1].match(/.{4}/g) || []).map((h) => Number.parseInt(h, 16));
    if (units[0] === 0xfeff) units.shift();
    let json = '';
    for (const u of units) json += String.fromCharCode(u);
    return variantsFrom(json);
  }

  function latin1(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return s;
  }

  async function sliceBytes(file, from, to) {
    if (file instanceof Uint8Array) return file.subarray(from, to);
    return toBytes(file.slice(from, to));
  }

  /**
   * The end of a merged PDF before its cross-reference table: the information dictionary and, just
   * before it, the list of files (pdf-merge.js writes them last). The table itself can be large
   * (20 bytes per object), so the reading starts at "startxref".
   */
  async function tailBeforeXref(file, extra = 0) {
    const size = typeof file.size === 'number' ? file.size : file.length;
    const end = latin1(await sliceBytes(file, Math.max(0, size - 1024), size));
    const m = end.match(/startxref\s+(\d+)\s+%%EOF\s*$/);
    const xref = m && Number(m[1]) <= size ? Number(m[1]) : size;
    const from = Math.max(0, xref - 262144 - extra);
    return { text: latin1(await sliceBytes(file, from, xref)), from, bytes: null };
  }

  /**
   * Files a merged PDF holds: { own, files: [{ sha256, size, path }], renames: [[from, to]] } or
   * null (no list: not a merged PDF of this version, or not Kâtip's).
   */
  async function readMergedFileList(file) {
    if (!file) return null;
    const size = typeof file.size === 'number' ? file.size : file.length;
    if (!size) return null;
    const first = await tailBeforeXref(file);
    const sm = first.text.match(new RegExp(`/${pdfMerge().FILE_LIST_SIZE_KEY}\\s+(\\d+)`));
    if (!sm || first.text.lastIndexOf(`/${pdfMerge().MARKER_KEY}`) < 0) return null;
    const length = Number(sm[1]);
    const t = length > 200000 ? await tailBeforeXref(file, length + 4096) : first;
    const at = t.text.lastIndexOf(`${FILE_LIST_HEAD}\n`);
    if (at < 0) return null;
    const raw = await sliceBytes(file, t.from + at, t.from + at + length);
    return parseFileList(new TextDecoder('utf-8').decode(raw));
  }

  /** The page map of a case merged PDF (merged-map.js parseMap), or null when it has none. */
  async function readPageMap(file) {
    if (!file) return null;
    const pm = pdfMerge();
    const first = await tailBeforeXref(file);
    const sizeOf = (key) => {
      const m = first.text.match(new RegExp(`/${key}\\s+(\\d+)`));
      return m ? Number(m[1]) : 0;
    };
    const length = sizeOf(pm.PAGE_MAP_SIZE_KEY);
    if (!length || first.text.lastIndexOf(`/${pm.MARKER_KEY}`) < 0) return null;
    const t = await tailBeforeXref(file, length + sizeOf(pm.FILE_LIST_SIZE_KEY) + 8192);
    const at = t.text.lastIndexOf(`${mergedMap().HEAD}\n`);
    if (at < 0) return null;
    return mergedMap().parseMap(new TextDecoder('utf-8').decode(await sliceBytes(file, t.from + at, t.from + at + length)));
  }

  /** Whether a path is a merged PDF by its name (document or case, any part). */
  function isMergedPdfName(relPath) {
    return /(^|-)birlesik(-\d+)?\.pdf$/i.test(nameOf(relPath));
  }

  /**
   * Adds to a folder listing the files that are in merged PDFs only (their originals were not
   * kept), read from the PDFs' lists: { path, size, inMerged: <PDF's path>, sha256 } — they count as
   * the document's file (presence, folder sync, index, report) but cannot be read. An attachment
   * saved under a new number (renumberUnmerged) is listed under its planned path, with diskPath.
   * A file the PDFs tell variants of (UDF fields with different values) carries them: variants.
   * @param {Array<{ path, size }>} files  listing (paths relative to the same folder as read takes)
   * @param {(path) => Promise<Blob|Uint8Array|null>} read
   */
  async function addMergedListings(files, read) {
    const list = Array.isArray(files) ? files : [];
    const norm = (p) => String(p || '').normalize('NFC').toLocaleLowerCase('tr-TR');
    const onDisk = new Map(list.map((f) => [norm(f.path), f]));
    const extra = [];
    const renamed = new Map();
    const variants = new Map();
    // A document's own merged PDF before the case's: the case merge takes the document from there.
    const isCase = isCaseMergedName;
    const merged = list.filter((f) => isMergedPdfName(f.path) && f.size);
    for (const f of [...merged.filter((x) => !isCase(x.path)), ...merged.filter((x) => isCase(x.path))]) {
      let parsed = null;
      try {
        parsed = await readMergedFileList(await read(f.path));
      } catch {
        parsed = null;
      }
      if (!parsed || !parsed.own) continue;
      // The listing's folder relative to the case folder: the PDF's path less its own path in the list.
      const ownNorm = norm(parsed.own);
      const pathNorm = norm(f.path);
      if (!pathNorm.endsWith(ownNorm)) continue;
      const prefix = f.path.slice(0, f.path.length - parsed.own.length);
      for (const [from, to] of parsed.renames) {
        const disk = onDisk.get(norm(prefix + to));
        if (disk) renamed.set(norm(prefix + to), { planned: prefix + from });
      }
      // The first PDF that tells them (every part of a merged PDF may repeat them)
      const told = new Map();
      for (const { path, ...v } of parsed.variants) {
        const p = norm(prefix + path);
        if (variants.has(p)) continue;
        if (!told.has(p)) told.set(p, []);
        told.get(p).push(v);
      }
      for (const [p, list2] of told) variants.set(p, list2);
      for (const x of parsed.files) {
        const p = prefix + x.path;
        if (onDisk.has(norm(p))) continue;
        onDisk.set(norm(p), true);
        extra.push({ path: p, size: x.size, lastModified: 0, inMerged: f.path, sha256: x.sha256 });
      }
    }
    const out = list.map((f) => {
      const r = renamed.get(norm(f.path));
      return r ? { ...f, path: r.planned, diskPath: f.path } : f;
    });
    return out.concat(extra).map((f) => (variants.has(norm(f.path)) ? { ...f, variants: variants.get(norm(f.path)) } : f));
  }

  // -----------------------------------------------------------------------------------------------
  // Pass 2: writing
  // -----------------------------------------------------------------------------------------------

  /**
   * Copies the pages [from, to) of a collected document into the merger, under `parent`.
   * pageOf: Map sha256 → page index in this output (filled; read by "… ile aynı" bookmarks).
   */
  async function renderDocument(merger, doc, range, parent, env, pageOf) {
    const total = doc.pages;
    const [from, to] = range || [0, total];
    let offset = 0;
    const docStart = merger.pageCount;
    const inRange = (start, end) => (end > start ? start < to && end > from : start >= from && (start < to || (to === total && start === total)));
    const visit = async (node, parentId) => {
      if (node.seg) {
        const s = offset;
        const e = offset + node.seg.pages;
        offset = e;
        const a = Math.max(s, from);
        const b = Math.min(e, to);
        if (a >= b) return;
        const title = a > s ? `${node.title} (devam)` : node.title;
        let r = null;
        if (node.seg.src) {
          // Pages of the case merged PDF that is being replaced (more than one piece: they were in
          // two of its parts)
          let at = s;
          for (const x of node.seg.src) {
            const start = Math.max(a, at);
            const end = Math.min(b, at + x.to - x.from);
            if (end > start) {
              const placed = await merger.addPages(await env.openOld(x.path), { bookmark: r ? '' : title, parent: parentId, pages: [x.from + start - at, x.from + end - at] });
              if (placed.pages !== end - start) throw new Error(`“${node.title}” önceki birleşik PDF’ten alınamadı.`);
              r = r || placed;
            }
            at += x.to - x.from;
          }
        } else {
          const bytes = node.seg.path ? await toBytes(await env.readFile(node.seg.path)) : await env.store.get(node.seg.id);
          if (!bytes) throw new Error(`“${node.title}” okunamadı.`);
          r = await merger.addPdf(bytes, { bookmark: title, parent: parentId, pages: a === s && b === e ? null : [a - s, b - s] });
        }
        if (node.key && a === s && !pageOf.has(node.key)) pageOf.set(node.key, r.first);
        return;
      }
      if (node.children) {
        const s = offset;
        const e = s + nodePages(node);
        if (!inRange(s, e)) {
          offset = e;
          return;
        }
        const id = merger.bookmark(s < from ? `${node.title} (devam)` : node.title, { parent: parentId });
        for (const c of node.children) await visit(c, id);
        return;
      }
      if (inRange(offset, offset)) {
        const page = node.ref && pageOf.has(node.ref) ? pageOf.get(node.ref) : node.atStart && docStart < merger.pageCount ? docStart : null;
        const id = merger.bookmark(node.title, { parent: parentId, page: page === null ? Math.max(0, merger.pageCount - (offset === to ? 1 : 0)) : page });
        if (node.forward && page === null && node.ref && Array.isArray(env.pending)) env.pending.push({ id, ref: node.ref });
      }
    };
    if (parent === undefined) {
      for (const c of doc.tree.children) await visit(c, 0);
    } else {
      const s = 0;
      const id = merger.bookmark(from > s ? `${doc.tree.title} (devam)` : doc.tree.title, { parent });
      for (const c of doc.tree.children) await visit(c, id);
    }
  }

  /** "/KatipKaynak (<hex>)" and "/KatipBirlesik <n>" of a merged PDF (read from its last bytes). */
  async function readMergedMark(file) {
    if (!file) return null;
    const size = typeof file.size === 'number' ? file.size : file.length;
    if (!size) return { version: 0, source: '', empty: true };
    const s = (await tailBeforeXref(file)).text;
    const at = s.lastIndexOf(`/${pdfMerge().MARKER_KEY}`);
    if (at < 0) return { version: 0, source: '' };
    const v = s.slice(at).match(/^\/\w+\s*(\d+)/);
    const src = s.match(new RegExp(`/${SOURCE_KEY}\\s*\\(([0-9a-f]{64})\\)`));
    const part = s.match(new RegExp(`/${PART_KEY}\\s*\\((\\d+)/(\\d+)\\)`));
    return { version: v ? Number(v[1]) : 0, source: src ? src[1] : '', part: part ? Number(part[1]) : 0, parts: part ? Number(part[2]) : 0 };
  }

  // -----------------------------------------------------------------------------------------------
  // Document merged PDF
  // -----------------------------------------------------------------------------------------------

  /**
   * Merged PDF of one document (main document + attachments).
   * options.outputPath: where the PDF is written (relative to the case folder); the PDF then lists
   * the files it holds (fileListText).
   * @returns {Promise<{ parts: [{ name, bytes, pages }], doc, fingerprint, files, renames }>}
   *   files    files whose content is in the PDF: [{ path, size, sha256 }]
   *   renames  [[from, to]] attachments to be saved under a new number (renumberUnmerged)
   */
  async function buildDocumentMerge(group, env, options = {}) {
    const opts = normalizeOptions(options);
    const store = env.store || createMemoryStore();
    const doc = await collectDocument(group, { ...env, store, seen: new Map(), tableMode: opts.tableMode, skipKinds: opts.skipPdfKinds, includeDataFiles: opts.includeDataFiles, keepVariantOriginals: opts.keepVariantOriginals, repeatNotes: opts.repeatNotes });
    const fingerprint = options.fingerprint || (await fingerprintGroups([group], env, opts, 'document'));
    const files = inPdfFiles(doc);
    const renames = unmergedRenames(doc, env, opts);
    const plan = pdfMerge().planParts([{ id: 'd', pages: doc.pages, bytes: doc.bytes }], limitsOf({ ...options, ...opts }));
    const parts = [];
    const title = documentTitle(group, false);
    for (let i = 0; i < Math.max(1, plan.length); i++) {
      abortIf(env.signal);
      const item = plan[i] ? plan[i].items[0] : { from: 0, to: 0 };
      const count = Math.max(1, plan.length);
      const fileList = options.outputPath ? fileListText(files, renames, pdfMerge().partFileName(options.outputPath, i, count), doc.variants) : '';
      const infoText = !options.outputPath && doc.variants.length ? { [VARIANTS_KEY]: JSON.stringify(doc.variants.map(({ inner, field, shown, others }) => ({ inner, field, shown, others }))) } : {};
      const merger = await pdfMerge().createMerger({ PDFLib: env.PDFLib, title: plan.length > 1 ? `${title} — Bölüm ${i + 1}/${plan.length}` : title, now: env.now, extraInfo: { [SOURCE_KEY]: fingerprint, [PART_KEY]: `${i + 1}/${count}` }, infoText, fileList });
      await renderDocument(merger, doc, [item.from, item.to], undefined, { ...env, store }, new Map());
      parts.push({ bytes: await merger.save(), pages: merger.pageCount });
    }
    if (typeof store.clear === 'function' && !env.store) await store.clear();
    return { parts, doc, fingerprint, files, renames };
  }

  // -----------------------------------------------------------------------------------------------
  // Case merged PDF
  // -----------------------------------------------------------------------------------------------

  const BASE = { family: 'Arial', size: 10, bold: false, italic: false, underline: false, color: [0, 0, 0] };

  /** Cover of one part: what the file holds and, in the first part, the parties and case details. */
  function coverDoc(info) {
    const dc = docConvert();
    const { para, textRun } = dc;
    const H1 = { ...BASE, size: 16, bold: true };
    const H2 = { ...BASE, size: 12, bold: true };
    const B = { ...BASE, bold: true };
    const I = { ...BASE, italic: true, color: [0.3, 0.3, 0.3] };
    const S = { ...BASE, size: 9 };
    const body = [];
    body.push(para([textRun('Dava dosyası — birleşik PDF', H1)], { spaceBelow: 6 }));
    body.push(para([textRun(info.caseTitle || info.caseFolderName || '', H2)], { spaceBelow: 10 }));
    const row = (k, v) => v && body.push(para([textRun(`${k}: `, B), textRun(String(v), BASE)], { spaceBelow: 3 }));
    row('Dava klasörü', info.caseFolderName);
    row('Bölüm', info.partCount > 1 ? `${info.partIndex + 1} / ${info.partCount}` : 'Tek dosya');
    row('Evrak aralığı', info.range);
    row('Bu bölümdeki evrak sayısı', String(info.documentCount));
    row('Oluşturulma', info.generatedAt);
    body.push(para([], { spaceBelow: 4 }));
    for (const line of info.notes) body.push(para([textRun(line, I)], { spaceBelow: 3 }));

    if (info.missing.length) {
      body.push(para([textRun('Klasörde bulunmayan evraklar', H2)], { spaceAbove: 10, spaceBelow: 4 }));
      body.push(para([textRun('Bu evraklar birleşik dosyada yer almaz; yerlerine sayfa eklenmemiştir.', I)], { spaceBelow: 4 }));
      for (const m of info.missing) body.push(para([textRun(`• ${m}`, S)], { leftIndent: 8, spaceBelow: 1 }));
    }
    if (info.gone && info.gone.length) {
      body.push(para([textRun('Portalın evrak listesinde artık bulunmayan evraklar', H2)], { spaceAbove: 10, spaceBelow: 4 }));
      body.push(para([textRun('Bu evraklar önceki birleşik PDF’ten alınarak korunmuştur; tarih sırasındaki yerlerindedir.', I)], { spaceBelow: 4 }));
      for (const m of info.gone) body.push(para([textRun(`• ${m}`, S)], { leftIndent: 8, spaceBelow: 1 }));
    }
    if (info.details && info.details.fields && info.details.fields.length) {
      body.push(para([textRun('Dosya ayrıntı bilgileri', H2)], { spaceAbove: 10, spaceBelow: 4 }));
      for (const f of info.details.fields) body.push(para([textRun(`${f.label}: `, B), textRun(f.value, BASE)], { spaceBelow: 2 }));
    }
    if (info.parties && info.parties.rows && info.parties.rows.length) {
      body.push(para([textRun(`Taraf bilgileri (${info.parties.rows.length})`, H2)], { spaceAbove: 10, spaceBelow: 4 }));
      const cell = (text, style = S) => ({ width: null, colspan: 1, blocks: [para([textRun(String(text || ''), style)], {}, style)] });
      const HS = { ...S, bold: true };
      const rows = [{ height: 0, cells: [cell('Rol', HS), cell('Tipi', HS), cell('Adı', HS), cell('Vekil', HS)] }];
      for (const p of info.parties.rows) rows.push({ height: 0, cells: [cell(p.rol), cell(p.tipi), cell(p.adi), cell(p.vekil)] });
      body.push({ type: 'table', border: 'all', columnWidths: [90, 70, 190, 160], rows, repeatHeader: 1 });
    } else if (info.detailsElsewhere) {
      body.push(para([textRun(info.detailsElsewhere, I)], { spaceAbove: 8 }));
    }
    return dc.makeDoc(body);
  }

  async function renderCover(info, env) {
    const r = await udfPdf().renderUdfDocument(coverDoc(info), {
      loadFont: env.loadFont,
      PDFLib: env.PDFLib || root.PDFLib,
      title: 'Kapak',
      now: env.now,
      noteText: '',
      creator: 'Kâtip — birleşik PDF',
      markerKey: convertPdf().MARKER_KEY,
      markerVersion: convertPdf().CONVERTER_VERSION
    });
    return { bytes: r.bytes, pages: r.pages };
  }

  function formatStamp(date) {
    const d = date instanceof Date ? date : new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  /**
   * Builds the case merged PDF in parts.
   * @param {object} model   case index model (case-index.js buildCaseIndexModel)
   * @param {object} env     see collectDocument; plus write(name, bytes) → Promise (each part is
   *                         handed over as soon as it is made, then released)
   * @param {object} options merge settings (normalizeOptions); old: the case merged PDF being
   *                         replaced (merged-map.js assemble), read from its parts through readFile
   * @returns {Promise<{ parts: [{ name, pages, size }], documents, merged, missing, approvals, unmerged, fingerprint,
   *                     gone: [{ title, isNew }], newDocuments, newAttachments }>}
   *   gone  documents and files kept from the old PDF that are no longer in UYAP's list (isNew: told
   *         for the first time)
   */
  async function buildCaseMerge(model, env, options = {}) {
    const store = env.store || createMemoryStore();
    try {
      return await caseMerge(model, { ...env, store, ...oldParts(env) }, options);
    } finally {
      // Converted copies are removed whether the merge ended, failed or was stopped.
      if (typeof store.clear === 'function') await store.clear().catch(() => {});
    }
  }

  /** Opens the parts of the old PDF, one at a time: a part can take as much memory as the new one. */
  function oldParts(env) {
    let open = null;
    return {
      async openOld(path) {
        if (open && open.path === path) return open.doc;
        open = null;
        const bytes = await toBytes(await env.readFile(path));
        if (!bytes) throw new Error(`“${path}” okunamadı.`);
        const doc = await (env.PDFLib || root.PDFLib).PDFDocument.load(bytes, { updateMetadata: false });
        open = { path, doc };
        return doc;
      },
      closeOld() {
        open = null;
      }
    };
  }

  /**
   * Puts what is only in the old PDF back among the documents: files no longer listed join their
   * document, documents no longer listed go to their place in time.
   */
  function addGone(groups, cmp) {
    const rowOf = (rec, gone) => ({
      key: `eski:${rec.path}`, parentKey: -1, isAttachment: rec.role !== 'main', attachmentIndex: rec.index, label: '', type: '', date: rec.doc.date,
      globalNo: rec.no, path: '', mergedIn: '', listedPath: rec.path, sha256: rec.sha256, size: rec.size, status: 'merged', variants: rec.variants,
      gone, goneTitle: rec.title
    });
    const add = (g, records) => {
      for (const rec of records) {
        const row = rowOf(rec, mergedMap().goneIsKnown(g));
        cmp.carry.set(row, rec);
        if (rec.role === 'main' && !g.main) g.main = row;
        else g.attachments.push(row);
      }
      g.attachments.sort((a, b) => (a.attachmentIndex || 0) - (b.attachmentIndex || 0));
    };
    for (const [g, records] of cmp.goneFiles) add(g, records);
    for (const { doc, records } of cmp.goneDocs) {
      const g = { seq: 0, key: `eski:${records[0].path}`, main: null, attachments: [], date: doc.date, label: doc.label, type: '', globalNo: doc.globalNo, gone: true };
      add(g, records);
      // After the documents of the same day; undated ones are last (as in the case index)
      const at = doc.date ? groups.findIndex((x) => !x.date || x.date > doc.date) : -1;
      if (at < 0) groups.push(g);
      else groups.splice(at, 0, g);
    }
  }

  /** Document merged PDFs holding files of the group whose originals were not kept. */
  function inDocumentMerged(g) {
    const out = [];
    for (const r of [g.main, ...g.attachments]) {
      if (!r || r.path || !r.mergedIn) continue;
      if (isCaseMergedName(r.mergedIn) || out.includes(r.mergedIn)) continue;
      out.push(r.mergedIn);
    }
    return out;
  }

  /**
   * A document whose originals were not kept: its merged PDF (every part of it that
   * holds its files) goes into the case merge as it is; it already holds the document's files in
   * UYAP order with their placeholders.
   */
  async function collectFromMerged(g, env) {
    const P = env.PDFLib || root.PDFLib;
    const result = { tree: { title: documentTitle(g, false), children: [] }, pages: 0, bytes: 0, files: [], approvals: [], unmerged: [], missing: [], excluded: [], variants: [] };
    const paths = inDocumentMerged(g);
    for (let i = 0; i < paths.length; i++) {
      abortIf(env.signal);
      const bytes = await toBytes(await env.readFile(paths[i]));
      let pages = 0;
      try {
        pages = bytes ? (await P.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).getPageCount() : 0;
      } catch {
        pages = 0;
      }
      if (!pages) {
        result.missing.push({ title: nameOf(paths[i]), status: 'missing' });
        continue;
      }
      const title = paths.length > 1 ? `Evrakın birleşik PDF’i (${i + 1}. bölüm)` : 'Evrakın birleşik PDF’i';
      result.tree.children.push({ title, from: paths[i], seg: { path: paths[i], pages, size: bytes.length } });
      result.pages += pages;
      result.bytes += bytes.length;
    }
    const ok = new Set(paths.filter((p) => !result.missing.some((m) => m.title === nameOf(p))));
    const rows = [g.main, ...g.attachments].filter(Boolean);
    for (const r of rows) {
      const role = r.isAttachment ? 'attachment' : 'main';
      for (const v of r.variants || []) result.variants.push({ path: r.listedPath || r.path, title: r.isAttachment ? attachmentTitle(r) : 'Ana evrak', ...v });
      const index = r.isAttachment ? Number(r.attachmentIndex) || 0 : 0;
      const title = r.goneTitle || (r.isAttachment ? attachmentTitle(r) : 'Ana evrak');
      if (!r.path && r.mergedIn && !isCaseMergedName(r.mergedIn)) {
        result.files.push({ path: r.listedPath || '', role, index, title, sha256: r.sha256 || null, size: r.size || 0, no: '', result: ok.has(r.mergedIn) ? 'merged' : 'missing', from: r.mergedIn });
      } else if (r.path) {
        // Saved because it is not (wholly) in the merged PDF: there as a placeholder
        result.files.push({ path: r.path, role, index, title, sha256: null, size: r.size || 0, no: '', result: 'placeholder' });
      }
    }
    for (const node of result.tree.children) node.files = result.files.flatMap((f, i) => (f.from === node.from ? [i] : []));
    // Files of the document that neither the folder nor its merged PDF holds: from the old case merge
    const rest = rows.filter((r) => !r.path && typeof env.carryOf === 'function' && env.carryOf(r) && (!r.mergedIn || isCaseMergedName(r.mergedIn)));
    if (rest.length) {
      const listed = new Set();
      for (const p of ok) {
        const l = await readMergedFileList(await env.readFile(p)).catch(() => null);
        for (const x of (l && l.files) || []) listed.add(x.sha256);
      }
      const held = rest.filter((r) => listed.has(env.carryOf(r).sha256));
      for (const r of held) {
        const rec = env.carryOf(r);
        result.files.push({ path: r.listedPath || rec.path, role: rec.role, index: rec.index, title: rec.title, sha256: rec.sha256, key: rec.key, size: rec.size, no: rec.no, result: 'duplicate', ...(r.gone ? { goneSince: rec.goneSince || localDay(env.now) } : {}) });
      }
      const others = rest.filter((r) => !held.includes(r));
      if (others.length) {
        const more = await collectDocument({ ...g, main: others.find((r) => !r.isAttachment) || null, attachments: others.filter((r) => r.isAttachment) }, env);
        const shift = result.files.length;
        result.files.push(...more.files);
        for (const node of more.tree.children) result.tree.children.push({ ...node, files: (node.files || []).map((i) => i + shift) });
        result.pages += more.pages;
        result.bytes += more.bytes;
        result.variants.push(...more.variants);
      }
    }
    return result;
  }

  async function caseMerge(model, env, options) {
    const opts = normalizeOptions(options);
    const progress = typeof env.onProgress === 'function' ? env.onProgress : () => {};
    const store = env.store;
    const seen = new Map();
    const policy = opts.duplicates;
    // 'first': a document or file met again (same global evrak no or SHA-256) is left out;
    // 'last': it is left out where it comes first (laterPlaces); 'all': only a document's own
    // repeats are left out.
    const seenNo = policy === 'first' ? new Map() : null;
    const groups = groupDocuments(model);
    const cmp = options.old ? mergedMap().compare(groups, options.old) : null;
    if (cmp && options.leaveOut) mergedMap().leaveOut(cmp, options.leaveOut);
    if (cmp) addGone(groups, cmp);
    const carryOf = (row) => (cmp && cmp.carry.get(row)) || null;
    // Where each content is, for the notes about repeats taken over from the old PDF (the documents'
    // numbers change)
    const places = new Map();
    const notes = [];
    const docs = [];
    const missing = [];
    const approvals = [];
    const unmerged = [];
    const byGlobalNo = new Map();
    const bySha = new Map();
    const total = groups.length;

    // The same document listed in more than one folder is merged once: from the first listing that
    // has files in the folder.
    const isPresent = (g) => [g.main, ...g.attachments].some((r) => r && (r.path || carryOf(r))) || inDocumentMerged(g).length > 0;
    for (const g of groups) {
      if (!g.globalNo) continue;
      const cur = byGlobalNo.get(g.globalNo);
      if (!cur || (!isPresent(cur) && isPresent(g))) byGlobalNo.set(g.globalNo, g);
    }
    let seq = 0;
    const skipFiles = policy === 'last' ? await laterPlaces(groups.filter((g) => isPresent(g) && (!g.globalNo || byGlobalNo.get(g.globalNo) === g)), { ...env, carryOf }) : null;
    // Listings left out as the same document: their files are in the PDF when their content is.
    const otherListings = [];
    // Documents whose every file is in the PDF at another place (no page, no number of their own)
    const repeatOnly = [];
    const excludedCount = { n: 0 };

    // Pass 1: every document is collected (converted, counted, measured).
    for (let i = 0; i < groups.length; i++) {
      abortIf(env.signal);
      const g = groups[i];
      progress({ phase: 'collect', done: i, total });
      if (g.globalNo && byGlobalNo.get(g.globalNo) !== g) {
        otherListings.push({ g, pos: docs.length });
        continue;
      }
      if (!isPresent(g)) {
        g.seq = ++seq;
        missing.push({ pos: docs.length, text: `${documentTitle(g)} — ${statusText(g.main ? g.main.status : 'missing')}` });
        continue;
      }
      if (!g.globalNo && g.main && (g.main.path || carryOf(g.main))) {
        const b = g.main.path ? await toBytes(await env.readFile(g.main.path)) : null;
        const sha = b ? await sha256Hex(b) : g.main.path ? '' : carryOf(g.main).sha256;
        if (sha && bySha.has(sha) && g.attachments.length === bySha.get(sha).attachments.length) {
          otherListings.push({ g, pos: docs.length });
          continue;
        }
        if (sha) bySha.set(sha, g);
      }
      // Originals not kept: the document's own merged PDF stands for it.
      if (inDocumentMerged(g).length) {
        g.seq = ++seq;
        const doc = await collectFromMerged(g, { ...env, store, carryOf, places, notes, seen: new Map(), repeatNotes: opts.repeatNotes, labelPrefix: `${g.seq}. evrak` });
        doc.group = g;
        doc.pos = docs.length;
        for (const m of doc.missing) missing.push({ pos: docs.length, text: `${documentTitle(g)} › ${m.title} — ${statusText(m.status)}` });
        docs.push(doc);
        continue;
      }
      g.seq = ++seq;
      const doc = await collectDocument(g, {
        ...env,
        store,
        seen: policy === 'all' ? new Map() : seen,
        seenNo,
        skipFiles,
        tableMode: opts.tableMode,
        skipKinds: opts.skipPdfKinds,
        includeDataFiles: opts.includeDataFiles,
        keepVariantOriginals: opts.keepVariantOriginals,
        repeatNotes: opts.repeatNotes,
        carryOf,
        places,
        notes,
        labelPrefix: `${g.seq}. evrak`
      });
      doc.group = g;
      doc.pos = docs.length;
      excludedCount.n += doc.excluded.length;
      // Every file of the document is in the PDF at another place: it takes no number and no page
      // (with repeat notes on, its bookmarks stay at its place in time).
      const own = doc.files.filter((r) => !['duplicate', 'empty', 'excluded', 'missing'].includes(r.result));
      if (!own.length && doc.files.some((r) => r.result === 'duplicate')) {
        seq -= 1;
        g.seq = 0;
        repeatOnly.push(doc);
        if (opts.repeatNotes && doc.tree.children.length) {
          doc.repeatOnly = true;
          docs.push(doc);
        }
        continue;
      }
      for (const m of doc.missing) missing.push({ pos: docs.length, text: `${documentTitle(g)} › ${m.title} — ${statusText(m.status)}` });
      approvals.push(...doc.approvals);
      unmerged.push(...doc.unmerged);
      docs.push(doc);
    }
    progress({ phase: 'collect', done: total, total });
    for (const n of notes) n.title = `${n.base} — ${places.get(n.ref) || 'başka yerde'}${n.end}`;

    const fingerprint = options.fingerprint || (await fingerprintGroups(groups, env, opts, 'case'));

    // Files whose content is in the PDF, listed in the part that holds their document (files of
    // left-out listings and repeat-only documents: in the part of the next document in time).
    const inPdf = new Map();
    const fileOwner = [];
    for (const d of docs) for (const f of inPdfFiles(d)) if (!inPdf.has(f.path)) {
      inPdf.set(f.path, f);
      fileOwner.push({ f, pos: d.pos, doc: d });
    }
    for (const d of repeatOnly) if (!d.repeatOnly) for (const f of inPdfFiles(d)) if (!inPdf.has(f.path)) {
      inPdf.set(f.path, f);
      fileOwner.push({ f, pos: d.pos });
    }
    const inPdfSha = new Set([...inPdf.values()].map((f) => f.sha256));
    for (const { g, pos } of otherListings) {
      for (const f of filesOf(g)) {
        if (inPdf.has(f.path)) continue;
        const file = await env.readFile(f.path);
        if (!file || (typeof file.size === 'number' && file.size > MAX_IN_MEMORY)) continue;
        const b = await toBytes(file);
        if (!b || !b.length) continue;
        const sha = await sha256Hex(b);
        if (!inPdfSha.has(sha)) continue;
        const entry = { path: f.path, size: b.length, sha256: sha };
        inPdf.set(f.path, entry);
        fileOwner.push({ f: entry, pos });
      }
    }
    // Files that are only in the PDF this one replaces: nothing is written without them.
    const oldRecord = (f) => (options.old && options.old.byPath.get(String(f.path).normalize('NFC').toLocaleLowerCase('tr-TR'))) || null;
    const allFiles = [...docs, ...repeatOnly].flatMap((d) => d.files);
    const heldSha = new Set([...inPdf.values()].map((x) => x.sha256));
    const heldKeys = new Set(allFiles.filter((x) => x.key && IN_PDF_RESULTS.has(x.result) && !x.byNumber).map((x) => x.key));
    const isHeldStill = (f) => {
      if (inPdf.has(f.path) || (f.sha256 && heldSha.has(f.sha256))) return true;
      const rec = oldRecord(f);
      // An archive that only repeated its document's files had no page: they are in for themselves.
      return Boolean(rec) && ((rec.key && heldKeys.has(rec.key)) || (rec.result === 'repeat' && !mergedMap().hasPages(rec)));
    };
    // A repeat taken over from the old PDF needs its content to be in this one.
    const contents = new Set();
    const addContents = (n) => (n.children ? n.children.forEach(addContents) : n.seg && n.key && !n.placeholder && contents.add(n.key));
    for (const d of docs) {
      d.tree.children.forEach(addContents);
      for (const f of d.files) if (f.sha256 && f.result !== 'duplicate' && (IN_PDF_RESULTS.has(f.result) || f.covered)) contents.add(f.sha256).add(f.key || `s:${f.sha256}`);
    }
    const lostRepeat = allFiles.some((f) => f.carried && f.result === 'duplicate' && !contents.has(f.sha256) && !contents.has(f.key));
    if (lostRepeat || (options.mustHold || []).some((f) => !isHeldStill(f))) {
      const err = new Error('Önceki birleşik PDF’te bulunan bazı dosyalar yeni birleşik PDF’e alınamıyor.');
      err.code = 'WOULD_LOSE';
      throw err;
    }
    // Names given by the PDF this one replaces stay: the files are in the folder under them.
    const renames = options.old ? options.old.renames.map((r) => [...r]) : [];
    for (const d of [...docs, ...repeatOnly.filter((x) => !x.repeatOnly)]) renames.push(...unmergedRenames(d, env, opts));

    // Room for the cover: the first part's cover may be long (parties).
    const details = opts.coverDetails ? { parties: model.parties || null, details: model.details || null } : { parties: null, details: null };
    // Originals that will not be in the folder: waiting ones whose content is in the PDF, and those
    // that are only in their document's merged PDF already.
    const notKept = allFiles.some((f) => f.carried) || groups.some((g) => inDocumentMerged(g).length > 0)
      || (typeof env.isHeld === 'function' && [...inPdf.keys()].some((p) => env.isHeld(p)));
    const coverNotes = { excluded: excludedCount.n > 0, notKept, duplicates: policy, repeatNotes: opts.repeatNotes };
    const firstCover = await renderCover(coverInfo(model, 0, 2, docs, docs.map((d, id) => ({ id })).filter((x) => goneTexts(docs[x.id]).length), missing.map((m) => m.text), details, env, coverNotes), env);
    const reserve = { pages: Math.max(COVER_RESERVE.pages, firstCover.pages), bytes: Math.max(COVER_RESERVE.bytes, firstCover.bytes.length * 2) };
    const plan = docs.length ? pdfMerge().planParts(docs.map((d, i) => ({ id: i, pages: d.pages, bytes: d.bytes })), limitsOf({ ...options, ...opts }, reserve)) : [{ items: [] }];

    // Missing documents are listed in the part that holds the next document in time.
    const partOfDoc = new Map();
    plan.forEach((p, pi) => p.items.forEach((it) => {
      if (!partOfDoc.has(it.id)) partOfDoc.set(it.id, pi);
    }));
    const missingByPart = plan.map(() => []);
    for (const m of missing) {
      const pi = m.pos < docs.length ? partOfDoc.get(m.pos) : plan.length - 1;
      missingByPart[pi === undefined ? plan.length - 1 : pi].push(m.text);
    }
    const filesByPart = plan.map(() => []);
    for (const o of fileOwner) {
      const pi = o.pos < docs.length ? partOfDoc.get(o.pos) : plan.length - 1;
      filesByPart[pi === undefined ? plan.length - 1 : pi].push(o.f);
    }
    const variants = [];
    const variantsByPart = plan.map(() => []);
    for (const d of [...docs, ...repeatOnly.filter((x) => !x.repeatOnly)]) {
      if (!d.variants.length) continue;
      const pi = d.pos < docs.length ? partOfDoc.get(d.pos) : plan.length - 1;
      variantsByPart[pi === undefined ? plan.length - 1 : pi].push(...d.variants);
      variants.push(...d.variants.map((v) => ({ ...v, document: documentTitle(d.group, false) })));
    }

    // Page map (merged-map.js): documents without pages of their own go with the next document in time.
    const extraByPart = plan.map(() => []);
    const without = [
      ...repeatOnly.filter((d) => !d.repeatOnly).map((d) => ({ doc: d, pos: d.pos })),
      ...otherListings.map(({ g, pos }) => ({
        pos,
        doc: {
          group: g, pages: 0, tree: { children: [] },
          files: filesOf(g).map((f) => ({ path: f.path, role: f.role, index: f.index, title: '', sha256: inPdf.has(f.path) ? inPdf.get(f.path).sha256 : '', size: inPdf.has(f.path) ? inPdf.get(f.path).size : 0, no: '', result: inPdf.has(f.path) ? 'duplicate' : 'listing' }))
        }
      }))
    ];
    without.forEach((x, i) => {
      const pi = x.pos < docs.length ? partOfDoc.get(x.pos) : plan.length - 1;
      extraByPart[pi === undefined ? plan.length - 1 : pi].push(mergedMap().entryOf(x.doc, { id: `y${i}`, from: 0, to: 0, first: 0 }));
    });

    const baseName = generated().GENERATED_NAMES.CASE_MERGED_PDF;
    const written = [];
    let pagesDone = 0;
    const pagesTotal = docs.reduce((s, d) => s + d.pages, 0);
    for (let pi = 0; pi < plan.length; pi++) {
      abortIf(env.signal);
      const part = plan[pi];
      const name = pdfMerge().partFileName(baseName, pi, plan.length);
      const title = plan.length > 1 ? `${model.caseTitle || model.caseFolderName} — Bölüm ${pi + 1}/${plan.length}` : model.caseTitle || model.caseFolderName;
      const fileList = fileListText(filesByPart[pi], pi === 0 ? renames : [], name, variantsByPart[pi]);
      const merger = await pdfMerge().createMerger({ PDFLib: env.PDFLib, title, subject: 'Dava dosyası — birleşik PDF', now: env.now, extraInfo: { [SOURCE_KEY]: fingerprint, [PART_KEY]: `${pi + 1}/${plan.length}` }, fileList, pageMap: () => mergedMap().mapText([...entries, ...extraByPart[pi]]) });
      const entries = [];
      const cover = await renderCover(coverInfo(model, pi, plan.length, docs, part.items, missingByPart[pi], pi === 0 ? details : null, env, coverNotes), env);
      await merger.addPdf(cover.bytes, { bookmark: 'Kapak' });
      const pageOf = new Map();
      const pending = [];
      for (const it of part.items) {
        abortIf(env.signal);
        const doc = docs[it.id];
        const docTitle = doc.repeatOnly ? `${documentTitle(doc.group, false)} (başka yerde)` : documentTitle(doc.group);
        progress({ phase: 'write', part: pi + 1, parts: plan.length, done: pagesDone, total: pagesTotal, title: docTitle });
        entries.push(mergedMap().entryOf(doc, { id: it.id, from: it.from, to: it.to, first: merger.pageCount }));
        await renderDocument(merger, { ...doc, tree: { ...doc.tree, title: docTitle } }, [it.from, it.to], 0, { ...env, store, pending }, pageOf);
        if (merger.pageCount !== entries[entries.length - 1].p + it.to - it.from) throw new Error(`“${docTitle}” eksik eklendi.`);
        pagesDone += it.to - it.from;
      }
      // Bookmarks pointing at a later place in this part (duplicates 'last')
      for (const p of pending) if (pageOf.has(p.ref)) merger.setBookmarkPage(p.id, pageOf.get(p.ref));
      progress({ phase: 'save', part: pi + 1, parts: plan.length, done: pagesDone, total: pagesTotal });
      // Its copy of the pages is in the output: the memory is needed for saving.
      if (typeof env.closeOld === 'function') env.closeOld();
      const bytes = await merger.save();
      await env.write(name, bytes);
      written.push({ name, pages: merger.pageCount, size: bytes.length });
    }
    progress({ phase: 'done', done: pagesTotal, total: pagesTotal });
    return {
      parts: written,
      documents: seq,
      merged: docs.filter((d) => !d.repeatOnly).length,
      missing: missing.map((m) => m.text),
      approvals,
      unmerged,
      variants,
      fingerprint,
      files: [...inPdf.values()],
      renames,
      gone: docs.flatMap((d) => {
        const isNew = d.files.some((f) => f.goneSince && !(oldRecord(f) || {}).goneSince);
        return goneTexts(d).map((title) => ({ title, isNew }));
      }),
      newDocuments: cmp ? cmp.newDocuments : 0,
      newAttachments: cmp ? cmp.newAttachments : 0
    };
  }

  /** What of a document is no longer in UYAP's list: the document, or the files of it that are not. */
  function goneTexts(doc) {
    const list = ((doc && doc.files) || []).filter((f) => f.goneSince);
    if (!list.length) return [];
    if (doc.group.gone) return [documentTitle(doc.group)];
    return list.map((f) => `${documentTitle(doc.group)} › ${f.title}`);
  }

  function coverInfo(model, partIndex, partCount, docs, items, missingTexts, details, env, extra = {}) {
    const ids = [...new Set(items.map((it) => it.id))].filter((id) => !docs[id].repeatOnly);
    const first = ids.length ? docs[ids[0]].group : null;
    const last = ids.length ? docs[ids[ids.length - 1]].group : null;
    const short = (g) => `${g.seq}. evrak${trDate(g.date) ? ` (${trDate(g.date)})` : ''}`;
    const range = first ? (first === last ? short(first) : `${short(first)} – ${short(last)}`) : 'Klasörde birleştirilecek evrak bulunamadı';
    // What the cover says follows the settings: nothing is promised that is not in the folder.
    const repeats = extra.duplicates === 'first' || extra.duplicates === 'last'
      ? `Aynı evrak numarasını taşıyan ya da içeriği aynı (SHA-256) olan evrak ve dosyalar bir kez, ${extra.duplicates === 'last' ? 'son' : 'ilk'} geçtikleri yerde eklenmiştir.`
      : 'Bir evrakın kendi dosyaları arasında içeriği aynı (SHA-256) olanlar bir kez eklenmiştir; davada başka evrakların eki olarak da geçen dosyalar her geçtiği yerde yer alır.';
    const notes = [
      'Bu dosya Kâtip tarafından dava klasöründeki evraklardan oluşturulmuş bir kopyadır; özgün evrakların yerine geçmez.',
      ...(extra.notKept
        ? ['Özgün dosyalar ayrıca kaydedilmedi: içeriği birleşik PDF’e tümüyle giren dosyaların özgünleri (e-imzaları ve özgün biçimleriyle) dava klasöründe bulunmayabilir; gerektiğinde UYAP’tan yeniden indirilmelidir.']
        : []),
      `Evraklar tarih sırasıyla, her evrak ekleriyle birlikte yer alır. ${repeats}${extra.repeatNotes ? ' Atlanan yinelemeler yer imlerinde belirtilmiştir.' : ''}`,
      'PDF’e eklenemeyen dosyaların yerine, dosyanın adını, türünü, boyutunu ve özetini (SHA-256) gösteren bir bilgi sayfası konmuştur.',
      'Elektronik imzalı PDF’lerin imzaları birleşik dosyada geçerli değildir; imza yalnızca özgün dosyada doğrulanabilir.'
    ];
    if (extra.excluded) notes.push('Veri, imza ve paket dosyaları (XML, JSON, e-imza, e-Yazışma paketi) PDF’e alınmadı; özgünleri klasörde.');
    return {
      caseTitle: model.caseTitle,
      caseFolderName: model.caseFolderName,
      partIndex,
      partCount,
      range,
      documentCount: ids.length,
      generatedAt: formatStamp(env.now),
      notes,
      missing: missingTexts,
      gone: [...new Set(items.map((it) => it.id))].flatMap((id) => goneTexts(docs[id])),
      parties: details ? details.parties : null,
      details: details ? details.details : null,
      detailsElsewhere: !details && partCount > 1 && partIndex > 0 ? 'Taraf ve dosya ayrıntı bilgileri 1. bölümün kapağındadır.' : ''
    };
  }

  const exported = {
    MERGED_VERSION,
    readPdfVariants,
    SOURCE_KEY,
    FILE_LIST_HEAD,
    inPdfFiles,
    fileListText,
    parseFileList,
    contentKey,
    readMergedFileList,
    readPageMap,
    isCaseMergedName,
    addMergedListings,
    isMergedPdfName,
    laterPlaces,
    PART_KEY,
    TECHNICAL_LIMITS,
    COVER_RESERVE,
    MAX_IN_MEMORY,
    DEFAULT_OPTIONS,
    normalizeOptions,
    limitsOf,
    mergedDocumentPath,
    renumberUnmergedAttachments,
    groupDocuments,
    filesOf,
    fingerprintGroups,
    attachmentTitle,
    documentTitle,
    createMemoryStore,
    createOpfsStore,
    collectDocument,
    renderDocument,
    readMergedMark,
    buildDocumentMerge,
    buildCaseMerge,
    coverDoc,
    coverInfo
  };
  ns.mergedPdf = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
