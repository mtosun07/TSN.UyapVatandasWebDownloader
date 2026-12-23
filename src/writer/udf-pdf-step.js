/**
 * PDF copies of the documents ("Her dosyayı PDF’e çevir"), made with udf-pdf.js (UDF),
 * convert-pdf.js (TIFF, pictures, text, XML, HTML, spreadsheets) and merged-pdf.js (archives: their
 * contents in one PDF with bookmarks):
 *  - convertFile(bytes, name): one file, used by the writer document while a document is saved into
 *    the chosen folder (the copy is written next to it, or in its place when the original is not
 *    kept) and by the step below;
 *  - post-processing step "pdf-copy" (postprocess.js): every original in the case folder that can
 *    be converted and has no current PDF copy gets one. It runs at the end of a download into the
 *    chosen folder and on the folder-sync page; in Chrome's download folder the files cannot be
 *    read, so the step is skipped there (the copies are made on the folder-sync page).
 *
 * A file of the copy's name that was not made by Kâtip (no Kâtip mark in it) is never replaced; an
 * empty file of that name (a write that failed half-way) is.
 * Original files are never changed. Types are told by content, so a UDF UYAP sent under another
 * extension (e.g. ".zip") gets a copy too, and an ordinary ZIP archive gets the PDF of its contents.
 * Contents of an archive that cannot go into the PDF are written next to it as separate files
 * ("<archive>-001-<name>.<ext>", archive-reader.js planExtractedNames) when the settings say so.
 *
 * Fonts are read from the extension package (vendor/liberation-fonts/) and kept in memory while the
 * page lives. Loaded in the writer document, on the folder-sync page and on the merge page; in Node
 * through require.
 */
(function initKatipUdfPdfStep(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function dep(name, file) {
    if (ns[name]) return ns[name];
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require(file);
    throw new Error(`${file} yüklenmemiş.`);
  }

  function generated() {
    if (typeof ns.convertedCopyName === 'function') return ns;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('../shared/generated-files.js');
    throw new Error('generated-files.js yüklenmemiş.');
  }

  const STEP = (ns.CASE_OUTPUT_STEPS && ns.CASE_OUTPUT_STEPS.PDF_COPY) || 'pdf-copy';
  const MAX_RELATIVE_PATH = 230;

  const fontCache = new Map();

  /** Fonts from the extension package; tests replace it with setFontLoader. */
  let fontLoader = async (file) => {
    if (fontCache.has(file)) return fontCache.get(file);
    const url = chrome.runtime.getURL(`vendor/liberation-fonts/${file}`);
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Yazı tipi okunamadı: ${file}`);
    const bytes = new Uint8Array(await resp.arrayBuffer());
    fontCache.set(file, bytes);
    return bytes;
  };

  function setFontLoader(fn) {
    fontLoader = fn;
  }

  function toBytes(input) {
    if (input instanceof Uint8Array) return Promise.resolve(input);
    if (input instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(input));
    if (input && typeof input.arrayBuffer === 'function') return input.arrayBuffer().then((b) => new Uint8Array(b));
    return Promise.reject(new Error('Evrak verisi okunamadı.'));
  }

  function isUdfBytes(bytes) {
    return dep('udfParser', '../shared/udf-parser.js').looksLikeUdf(bytes);
  }

  function nameOf(relPath) {
    return String(relPath || '').split('/').pop() || '';
  }

  function dirOf(relPath) {
    const parts = String(relPath || '').split('/');
    parts.pop();
    return parts.join('/');
  }

  function extOf(name) {
    const m = String(name).match(/\.([a-z0-9]{1,8})$/i);
    return m ? m[1].toLowerCase() : '';
  }

  function stemOf(name) {
    return String(name).replace(/\.[a-z0-9]{1,8}$/i, '');
  }

  /** "dir/x.udf" → "dir/x.pdf" */
  function pdfPathFor(relPath) {
    return String(relPath).replace(/\.[a-z0-9]{1,8}$/i, '') + '.pdf';
  }

  /**
   * One UDF → PDF bytes.
   * @returns {Promise<{ bytes: Uint8Array, pages: number, warnings: string[] }>}
   */
  async function convertUdf(input, sourceName = '') {
    const bytes = await toBytes(input);
    return dep('udfPdf', './udf-pdf.js').udfToPdf(bytes, { loadFont: (f) => fontLoader(f), sourceName });
  }

  /**
   * Kâtip's mark in a PDF file: { kind: 'udf' | 'pdf' | 'merged' | '', version } (version 0: not a
   * file Kâtip made). The mark is in the information dictionary, written at the end of the file.
   */
  async function katipMark(file) {
    if (!file) return { kind: '', version: -1 };
    const size = typeof file.size === 'number' ? file.size : file.length;
    if (!size) return { kind: '', version: 0, empty: true };
    const tail = file.slice ? file.slice(Math.max(0, size - 262144), size) : file;
    const bytes = await toBytes(tail);
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    const keys = [['udf', `/${dep('udfPdf', './udf-pdf.js').MARKER_KEY || 'KatipUdfPdf'}`], ['merged', '/KatipBirlesik'], ['pdf', '/KatipPdf']];
    // A PDF with one document inside has its information dictionary at the start of the file.
    const tailLength = s.length;
    if (size > tailLength && !keys.some(([, key]) => s.includes(key))) {
      const head = await toBytes(file.slice ? file.slice(0, 65536) : file);
      for (let i = 0; i < head.length; i++) s += String.fromCharCode(head[i]);
    }
    for (const [kind, key] of keys) {
      const at = s.lastIndexOf(key);
      if (at < 0) continue;
      const m = s.slice(at + key.length, at + key.length + 12).match(/^\s*(\d+)/);
      if (m) return { kind, version: Number(m[1]) };
    }
    return { kind: '', version: 0 };
  }

  /** Version of Kâtip's mark in a PDF copy of a UDF (0: not a Kâtip copy). */
  async function copyVersion(file) {
    if (!file) return -1;
    const bytes = await toBytes(file);
    return dep('udfPdf', './udf-pdf.js').katipPdfVersion(bytes);
  }

  /** Whether a copy carrying this mark was made by the current converters. */
  function isCurrentMark(mark) {
    if (!mark || !mark.version) return false;
    if (mark.kind === 'udf') return mark.version >= dep('udfPdf', './udf-pdf.js').CONVERTER_VERSION;
    if (mark.kind === 'merged') return mark.version >= dep('mergedPdf', './merged-pdf.js').MERGED_VERSION;
    if (mark.kind === 'pdf') return mark.version >= dep('convertPdf', './convert-pdf.js').CONVERTER_VERSION;
    return false;
  }

  /**
   * One file → its PDF copy.
   * @param {Uint8Array} bytes
   * @param {string} name     file name (the archive PDF's title and bookmarks)
   * @param {object} opts     { tableMode, approved (the user approved an archive past the limits) }
   * @returns {Promise<object>}
   *   { ok: true, bytes, pages, warnings, kind, complete, unmerged, analysis }  complete: everything
   *       of the file is in the PDF (an archive whose contents could not all go in is not complete);
   *   { ok: false, same: true }                 the file is a PDF already;
   *   { ok: false, reason, approval?: [messages] }  no copy (the original is saved).
   */
  async function convertFile(input, name, opts = {}) {
    const bytes = await toBytes(input);
    if (!bytes.length) return { ok: false, reason: 'Dosya boş.' };
    const type = dep('fileType', '../shared/file-type.js').detectFileType(bytes, name);
    if (type.kind === 'pdf') return { ok: false, same: true };
    // Data files (XML, e-signatures, .eyp …) stay as they are unless they are wanted in PDFs.
    if (!opts.includeDataFiles && dep('fileType', '../shared/file-type.js').nonContentKind(name, type)) return { ok: false, same: true, dataFile: true };
    const archive = type.kind === 'zip' || dep('archiveReader', '../shared/archive-reader.js').isUdfWithFiles(type);
    // A kind left out of "PDF’e çevrilecek dosya türleri": saved as it is, as a PDF would be (an
    // archive is not opened; a UYAP document with extra files goes by the UYAP documents).
    const skipKinds = Array.isArray(opts.skipKinds) ? opts.skipKinds : [];
    if (skipKinds.includes(archive ? (type.kind === 'zip' ? 'archive' : 'udf') : dep('fileType', '../shared/file-type.js').pdfKindOf(type.kind))) {
      return { ok: false, same: true, skipped: true };
    }
    if (type.kind === 'udf' && !archive) {
      const r = await convertUdf(bytes, name);
      return { ok: true, bytes: r.bytes, pages: r.pages, warnings: r.warnings || [], kind: 'udf', complete: !r.truncated && !(opts.keepVariants && (r.variants || []).length), variants: r.variants || [], unmerged: [] };
    }
    if (archive) return convertArchive(bytes, name, opts);
    const r = await dep('convertPdf', './convert-pdf.js').convertToPdf(bytes, {
      name,
      type,
      loadFont: (f) => fontLoader(f),
      XLSX: root.XLSX || null,
      tableMode: opts.tableMode || 'fit',
      skipKinds
    });
    if (!r.ok) return { ok: false, reason: r.reason, typeLabel: r.typeLabel };
    return { ok: true, bytes: r.bytes, pages: r.pages, warnings: r.warnings || [], kind: r.method, complete: !r.truncated, unmerged: [] };
  }

  /** The contents of an archive in one PDF (merged-pdf.js), bookmarks after the archive's names. */
  /**
   * What the information page of a file left out of an archive's PDF says of where the file is:
   * inside the archive, or (when contents are written out) next to it under its own name. Only the
   * end of that name is known while the PDF is made (the numbers depend on what is written out).
   */
  function archivePlaceText(mode, archivePath, node) {
    if (!mode || mode === 'off' || dep('archiveReader', '../shared/archive-reader.js').isRunnable(node.displayName)) return `${nameOf(archivePath)} arşivinin içinde`;
    const tail = dep('archiveReader', '../shared/archive-reader.js').extractedNameTail(node);
    return `arşivden çıkarılıp yanına kaydedilen, adı “…${tail}” ile biten dosya`;
  }

  async function convertArchive(bytes, name, opts) {
    const mp = dep('mergedPdf', './merged-pdf.js');
    let analysis = null;
    const group = { seq: 1, key: 0, main: { path: name, label: stemOf(name), isAttachment: false }, attachments: [], date: '', label: stemOf(name), type: '', globalNo: '' };
    const env = {
      readFile: async () => bytes,
      loadFont: (f) => fontLoader(f),
      XLSX: root.XLSX || null,
      approved: new Set(opts.approved ? [name] : []),
      onArchive: (info) => {
        analysis = info.analysis;
      },
      archivePlace: (archivePath, node) => archivePlaceText(opts.extractArchives, archivePath, node),
      now: new Date()
    };
    const r = await mp.buildDocumentMerge(group, env, { tableMode: opts.tableMode || 'fit', skipPdfKinds: opts.skipKinds || [], includeDataFiles: Boolean(opts.includeDataFiles), keepVariantOriginals: Boolean(opts.keepVariants) });
    const rec = r.doc.files[0] || {};
    if (rec.result === 'approval') {
      return { ok: false, reason: 'Arşiv otomatik işleme sınırlarını aşıyor; kullanıcı onayı bekleniyor.', approval: (r.doc.approvals[0] && r.doc.approvals[0].reasons) || [] };
    }
    // An archive that was opened but none of whose contents could go into a PDF: a PDF of the
    // information pages of its files (placeholderOnly), which stands for the archive only when its
    // contents are written next to it (the writer and the step below decide).
    const listOnly = rec.result === 'placeholder' && Boolean(analysis);
    if (rec.result !== 'merged' && rec.result !== 'partial' && !listOnly) {
      return { ok: false, reason: rec.result === 'placeholder' ? 'Arşiv açılamadı ya da içeriği PDF’e eklenemedi.' : 'Arşivin içeriği PDF’e eklenemedi.' };
    }
    if (r.parts.length !== 1) return { ok: false, reason: 'Arşivin içeriği tek PDF’e sığmayacak kadar büyük.' };
    return {
      ok: true,
      bytes: r.parts[0].bytes,
      pages: r.parts[0].pages,
      warnings: [],
      kind: 'archive',
      complete: rec.result === 'merged',
      placeholderOnly: listOnly,
      variants: r.doc.variants,
      unmerged: r.doc.unmerged,
      analysis
    };
  }

  // -----------------------------------------------------------------------------------------------
  // Contents of archives written as separate files
  // -----------------------------------------------------------------------------------------------

  /**
   * Which contents of an archive are written out, and under which names (next to the archive).
   * mode: 'all' every content file; 'unmerged' only those that could not go into the PDF; 'off'.
   * A package kept whole (e-Yazışma, so its signatures stay valid) is written whole.
   * @param {object} analysis       archive-reader.js analyzeArchive result
   * @param {string} archiveRelPath path of the archive, relative to the case folder
   * @param {Array} unmerged        [{ node }] contents that could not go into the PDF
   * @param {object} opts           { mode, fullPrefixLength: length of "<root>/<case>/" }
   * @returns {{ node, path }[]}
   */
  function planExtraction(analysis, archiveRelPath, unmerged, opts = {}) {
    const mode = opts.mode || 'off';
    if (!analysis || mode === 'off') return [];
    const ar = dep('archiveReader', '../shared/archive-reader.js');
    const wanted = new Set((unmerged || []).map((u) => u.node).filter(Boolean));
    // A package kept whole is written when anything inside it is wanted.
    const holds = (node) => {
      if (wanted.has(node)) return true;
      const kids = node.children && node.children.entries;
      return Array.isArray(kids) && kids.some(holds);
    };
    const isExtracted = (n) => {
      if (n.status === 'empty' || n.role === 'meta' || n.role === 'body') return false;
      // A program or script is never written under a document's name: the archive is kept for it
      if (ar.isRunnable(n.displayName)) return false;
      if (mode === 'all') return true;
      return n.preserveWhole ? holds(n) : wanted.has(n);
    };
    const dir = dirOf(archiveRelPath);
    const room = MAX_RELATIVE_PATH - (opts.fullPrefixLength || 0) - (dir ? dir.length + 1 : 0);
    return ar
      .planExtractedNames(analysis, stemOf(nameOf(archiveRelPath)), isExtracted, { maxNameLength: Math.max(0, room) })
      .filter((x) => x.name)
      .map((x) => ({ node: x.node, path: dir ? `${dir}/${x.name}` : x.name }));
  }

  /** Writes the planned contents (ctx.emit); returns [{ path, size }] and the names that failed. */
  async function writeExtracted(ctx, planned, sourceRelPath) {
    const written = [];
    const failed = [];
    for (const x of planned) {
      try {
        const bytes = await x.node.readBytes();
        await ctx.emit(x.path, new Blob([bytes]), { sourceRelPath, extracted: true });
        written.push({ path: x.path, size: bytes.length });
      } catch (err) {
        failed.push({ path: x.path, message: (err && err.message) || 'yazılamadı' });
      }
    }
    return { written, failed };
  }

  /**
   * Whether everything of an archive that is not in its PDF is now next to it: written just now, or
   * there before with the same bytes. Only then may the archive itself be left out.
   * @param {Array} unmerged   [{ node }] contents that could not go into the PDF
   * @param {Array} planned    planExtraction result (all of it, also the files that were there)
   * @param {object} done      { written: [path], failed: number, readFile(path) → Blob | null }
   */
  async function isWhollyExtracted(unmerged, planned, { written = [], failed = 0, readFile }) {
    if (failed || !(unmerged || []).length) return false;
    const key = (p) => String(p).normalize('NFC').toLocaleLowerCase('tr-TR');
    const now = new Set(written.map(key));
    for (const u of unmerged) {
      const x = u.node && planned.find((p) => p.node === u.node);
      if (!x) return false;
      if (now.has(key(x.path))) continue;
      const there = await Promise.resolve(readFile(x.path)).catch(() => null);
      if (!there) return false;
      const a = await toBytes(there).catch(() => null);
      const b = await u.node.readBytes().catch(() => null);
      if (!a || !b || a.length !== b.length || a.some((v, i) => v !== b[i])) return false;
    }
    return true;
  }

  // -----------------------------------------------------------------------------------------------
  // The step
  // -----------------------------------------------------------------------------------------------

  /** Originals of the case folder that may get a PDF copy: matched documents when known. */
  async function candidates(ctx) {
    const gen = generated();
    const exts = gen.CONVERTIBLE_SOURCE_EXTS;
    const files = await ctx.listFiles();
    const data = ctx.data || {};
    // Files Kâtip wrote from an archive (their content is in the archive's PDF) and repeat notes
    // are not originals.
    const stems = new Set(files.map((f) => f.path.replace(/\.[a-z0-9]{1,8}$/i, '').normalize('NFC').toLocaleLowerCase('tr-TR')));
    const fromArchive = (p) => {
      const dir = dirOf(p);
      const name = nameOf(p);
      if (gen.repeatNoteSource(name)) return true;
      return gen.extractedSourceStems(name).some((stem) => stems.has((dir ? `${dir}/${stem}` : stem).normalize('NFC').toLocaleLowerCase('tr-TR')));
    };
    if (Array.isArray(data.documents) && data.documents.length) {
      const model = await dep('caseIndexSteps', './case-index-steps.js').caseModel(ctx);
      const paths = new Set(model.rows.map((r) => r.path).filter(Boolean));
      return { files, list: files.filter((f) => paths.has(f.path) && exts.includes(extOf(nameOf(f.path))) && !fromArchive(f.path)) };
    }
    return { files, list: files.filter((f) => !gen.caseLevelKind(f.path) && exts.includes(extOf(nameOf(f.path))) && !fromArchive(f.path)) };
  }

  function register() {
    const pp = dep('postprocess', './postprocess.js');
    pp.registerProcessor(STEP, {
      label: 'Dosyaların PDF kopyaları',
      async run(ctx) {
        const state = { made: [], upToDate: 0, failed: [], notOurs: [], notConverted: [], extracted: [], approvals: [] };
        ctx.shared.pdfCopy = state;
        if (!ctx.canReadOriginals) {
          ctx.skip('Chrome indirme klasöründeki dosyalar eklenti tarafından okunamadığı için PDF kopyaları bu indirmede oluşturulmadı; klasör eşitleme sayfasında dava klasörü seçildiğinde oluşturulur.');
          return;
        }
        const data = ctx.data || {};
        const options = data.mergeOptions || {};
        const approved = new Set(Array.isArray(data.approvedArchives) ? data.approvedArchives : []);
        const found = await candidates(ctx);
        const { files } = found;
        let list = found.list;
        if (data.pdfCopyUnattachedOnly) {
          const steps = dep('caseIndexSteps', './case-index-steps.js');
          const mp = dep('mergedPdf', './merged-pdf.js');
          const merged = new Set();
          for (const g of mp.groupDocuments(await steps.caseModel(ctx))) {
            if (!g.attachments.some((a) => a.path || a.mergedIn)) continue;
            for (const r of [g.main, ...g.attachments]) if (r && r.path) merged.add(r.path.normalize('NFC').toLocaleLowerCase('tr-TR'));
          }
          list = list.filter((f) => !merged.has(f.path.normalize('NFC').toLocaleLowerCase('tr-TR')));
        }
        const onDisk = new Map(files.map((f) => [f.path.normalize('NFC').toLocaleLowerCase('tr-TR'), f]));
        const has = (rel) => onDisk.get(rel.normalize('NFC').toLocaleLowerCase('tr-TR'));
        const prefixLength = [ctx.job && ctx.job.rootFolderName, ctx.caseFolderName].filter(Boolean).join('/').length + 1;
        for (const f of list) {
          await new Promise((r) => setTimeout(r, 0)); // other extension pages (the popup) share this thread
          if (!ctx.isProcessableOriginal(f.path)) continue;
          if (!f.size) continue;
          const target = pdfPathFor(f.path);
          let file;
          try {
            file = await ctx.readOriginal(f.path);
          } catch {
            file = null;
          }
          if (!file) continue;
          const existing = has(target);
          // An empty file of the copy's name (a write that failed half-way) is made again.
          if (existing && existing.size > 0) {
            const mark = await katipMark(await ctx.readOriginal(target));
            if (!mark.version) {
              state.notOurs.push(target);
              continue;
            }
            if (isCurrentMark(mark)) {
              state.upToDate += 1;
              continue;
            }
          }
          try {
            const out = await convertFile(file, nameOf(f.path), { tableMode: options.tableMode, skipKinds: options.skipPdfKinds || [], includeDataFiles: Boolean(options.includeDataFiles), keepVariants: Boolean(options.keepVariantOriginals), extractArchives: options.extractArchives, approved: approved.has(f.path) });
            if (!out.ok) {
              if (out.approval) state.approvals.push({ path: f.path, title: nameOf(f.path), reasons: out.approval });
              else if (!out.same) state.notConverted.push({ path: f.path, reason: out.reason });
              continue;
            }
            // Nothing of the archive goes into a PDF: no copy next to the archive that is there; its
            // contents are written out by the settings.
            if (out.placeholderOnly) {
              state.notConverted.push({ path: f.path, reason: 'Arşivdeki dosyaların hiçbiri PDF’e eklenemedi.' });
              const planned = planExtraction(out.analysis, f.path, out.unmerged, { mode: options.extractArchives, fullPrefixLength: prefixLength });
              const ex = await writeExtracted(ctx, planned.filter((x) => !has(x.path)), f.path);
              state.extracted.push(...ex.written);
              for (const e of ex.failed) state.failed.push({ path: e.path, message: e.message });
              continue;
            }
            await ctx.emit(target, new Blob([out.bytes], { type: 'application/pdf' }), { sourceRelPath: f.path });
            state.made.push({ path: target, source: f.path, pages: out.pages, warnings: out.warnings, variants: out.variants || [] });
            if (out.analysis) {
              const planned = planExtraction(out.analysis, f.path, out.unmerged, { mode: options.extractArchives, fullPrefixLength: prefixLength });
              const ex = await writeExtracted(ctx, planned.filter((x) => !has(x.path)), f.path);
              state.extracted.push(...ex.written);
              for (const e of ex.failed) state.failed.push({ path: e.path, message: e.message });
            }
          } catch (err) {
            state.failed.push({ path: f.path, message: (err && err.message) || 'PDF kopyası oluşturulamadı.' });
          }
        }
        // The case index is built again with the copies.
        if (state.made.length || state.extracted.length) ctx.shared.caseIndexModel = null;
        if (state.failed.length) {
          const err = new Error(`${state.failed.length} dosyanın PDF kopyası oluşturulamadı: ${state.failed.map((x) => `${x.path} (${x.message})`).join('; ')}`);
          err.code = 'PDF_COPY_FAILED';
          err.failed = state.failed;
          throw err;
        }
      }
    });
  }

  register();

  /** Fonts of the extension package (shared with the other converters). */
  function loadFont(file) {
    return fontLoader(file);
  }

  const exported = {
    STEP,
    register,
    convertUdf,
    convertFile,
    copyVersion,
    katipMark,
    isCurrentMark,
    isUdfBytes,
    pdfPathFor,
    planExtraction,
    archivePlaceText,
    writeExtracted,
    isWhollyExtracted,
    setFontLoader,
    loadFont
  };
  ns.udfPdfStep = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
