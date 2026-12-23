(function initUyapGeneratedFiles(root) {
  'use strict';

  /**
   * Files produced by the extension after a download (copies, merged PDFs, the case index, the
   * integrity report, the parties and the details of the case). Original downloaded documents are never changed or removed; everything the
   * post-processing layer writes has one of the names below, so it can be told apart from the
   * originals when a folder is synchronised.
   *
   * Every rule keeps the 1.1.0 principle "each piece of information once in the path": a generated
   * file next to an original reuses the original's name and adds only its role.
   *
   * Paths are relative to the case folder and '/' separated. Pure functions: no DOM, no chrome.*.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const GENERATED_NAMES = Object.freeze({
    CASE_INDEX_HTML: 'dizin.html',
    CASE_INDEX_CSV: 'dizin.csv',
    INTEGRITY_REPORT: 'butunluk-raporu.txt',
    PARTIES: 'taraflar.txt',
    CASE_DETAILS: 'dosya_ayrinti_bilgileri.txt',
    CASE_LOG: 'log.txt',
    CASE_MERGED_PDF: 'dava-dosyasi-birlesik.pdf',
    DOCUMENT_MERGED_PDF: 'birlesik.pdf',
    MERGED_SUFFIX: '-birlesik',
    CONVERTED_EXT: 'pdf',
    REPEAT_NOTE_SUFFIX: '-yineleme.txt'
  });

  /**
   * Original extensions for which a converted copy (same name, .pdf) is produced ("Her dosyayı PDF’e
   * çevir", udf-pdf-step.js): UDF; archives (ZIP, e-Yazışma package; a UYAP document sent under
   * ".zip" is told apart by its content), whose contents go into one PDF; TIFF and pictures; text,
   * XML and HTML; spreadsheets. Planned names are unique per document, so "<name>.pdf" next to
   * "<name>.zip" can only be Kâtip's copy.
   */
  const CONVERTIBLE_SOURCE_EXTS = Object.freeze([
    'udf', 'zip', 'eyp', 'tif', 'tiff', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp',
    'html', 'htm', 'txt', 'xml', 'xlsx', 'xls', 'csv'
  ]);

  /** "-001", "-001-002" after an archive's name: a file extracted from it (archive-reader.js). */
  const EXTRACTED_TAIL = /^-\d{3}(?:-\d{3})*(?:-.+)?$/;

  /**
   * Extensions a copy of an original saved without an extension may get (folder sync, when the user
   * asks for it): "<name>" → "<name>.<ext>", the same bytes under the type found in their content.
   * Kept in step with file-type.js → resolveContentExtension.
   */
  const TYPED_COPY_EXTS = Object.freeze([
    'pdf', 'udf', 'zip', 'xlsx', 'xls', 'docx', 'doc', 'pptx', 'ppt', 'odt', 'ods', 'odp', 'rar', '7z',
    'png', 'jpg', 'gif', 'bmp', 'webp', 'tif', 'html', 'xml',
    'mp3', 'wav', 'ogg', 'opus', 'flac', 'amr', 'm4a', 'mp4', 'm4v', 'mov', '3gp', 'avi', 'webm', 'mkv', 'ogv'
  ]);

  const GENERATED_KINDS = Object.freeze({
    CASE_INDEX: 'case_index',
    CASE_INDEX_CSV: 'case_index_csv',
    INTEGRITY_REPORT: 'integrity_report',
    PARTIES: 'parties',
    CASE_DETAILS: 'case_details',
    CASE_LOG: 'case_log',
    CASE_MERGED: 'case_merged',
    CASE_MERGED_NEW: 'case_merged_new',
    DOCUMENT_MERGED: 'document_merged',
    CONVERTED: 'converted',
    TYPED_COPY: 'typed_copy',
    EXTRACTED: 'extracted',
    REPEAT_NOTE: 'repeat_note'
  });

  const KIND_LABELS = Object.freeze({
    case_index: 'dava dosyası dizini',
    case_index_csv: 'dava dosyası dizini (CSV)',
    integrity_report: 'bütünlük raporu',
    parties: 'taraf bilgileri',
    case_details: 'dosya ayrıntı bilgileri',
    case_log: 'işlem kaydı',
    case_merged: 'dava dosyası birleşik PDF',
    case_merged_new: 'dava dosyası birleşik PDF (yerine konması yarım kalmış yeni bölüm)',
    document_merged: 'evrak birleşik PDF',
    converted: 'PDF kopyası',
    typed_copy: 'uzantılı kopya',
    extracted: 'arşivden çıkarılan dosya',
    repeat_note: 'yineleyen arşiv notu'
  });

  const CASE_LEVEL = Object.freeze({
    [GENERATED_NAMES.CASE_INDEX_HTML]: GENERATED_KINDS.CASE_INDEX,
    [GENERATED_NAMES.CASE_INDEX_CSV]: GENERATED_KINDS.CASE_INDEX_CSV,
    [GENERATED_NAMES.INTEGRITY_REPORT]: GENERATED_KINDS.INTEGRITY_REPORT,
    [GENERATED_NAMES.PARTIES]: GENERATED_KINDS.PARTIES,
    [GENERATED_NAMES.CASE_DETAILS]: GENERATED_KINDS.CASE_DETAILS,
    [GENERATED_NAMES.CASE_LOG]: GENERATED_KINDS.CASE_LOG,
    [GENERATED_NAMES.CASE_MERGED_PDF]: GENERATED_KINDS.CASE_MERGED
  });

  /** "dava-dosyasi-birlesik-2.pdf" (a part of the case merged PDF, merged-pdf.js). */
  const CASE_MERGED_PART = /^dava-dosyasi-birlesik-\d+\.pdf$/;
  /**
   * "dava-dosyasi-birlesik-2.yeni.pdf": a part of a new case merged PDF until it takes the place of
   * the old one (merged-pdf-steps.js); in the folder only when that was interrupted.
   */
  const CASE_MERGED_NEW = /^dava-dosyasi-birlesik(-\d+)?\.yeni\.pdf$/;
  /** "birlesik.pdf", "birlesik-2.pdf": a document's merged PDF (or its part) in its own folder. */
  const OWN_FOLDER_MERGED = /^birlesik(-\d+)?\.pdf$/;
  /** "<document name>-birlesik.pdf", "<document name>-birlesik-2.pdf" next to its files. */
  const SIDE_MERGED = /^(.+)-birlesik(-\d+)?$/;

  /**
   * "log-20261214050701.txt": the log of one run in Chrome's download folder; "log-2.txt": the case's
   * log when log.txt is another case's (session-log.js).
   */
  const RUN_LOG = /^log-(?:\d{14}|\d{1,2})\.txt$/;

  function normKey(text) {
    return String(text || '').normalize('NFC').toLocaleLowerCase('tr-TR');
  }

  function splitRel(relPath) {
    const parts = String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    const name = parts.pop() || '';
    return { dir: parts.join('/'), name };
  }

  function splitExt(name) {
    const m = String(name).match(/^(.*?)\.([a-z0-9]{1,8})$/i);
    return m ? { base: m[1], ext: m[2].toLowerCase() } : { base: String(name), ext: '' };
  }

  function joinRel(dir, name) {
    return dir ? `${dir}/${name}` : name;
  }

  /** "anaevrak.udf" → "anaevrak.pdf"; '' when no converted copy is made for this original. */
  function convertedCopyName(originalName) {
    const { base, ext } = splitExt(originalName);
    if (!base || !CONVERTIBLE_SOURCE_EXTS.includes(ext)) return '';
    return `${base}.${GENERATED_NAMES.CONVERTED_EXT}`;
  }

  /**
   * "evrak" + "xls" → "evrak.xls": copy of an original saved without an extension; '' when the
   * original has an extension or the extension is not one a copy may get.
   */
  function typedCopyName(originalName, ext) {
    const name = String(originalName || '');
    const e = String(ext || '').replace(/^\./, '').toLowerCase();
    if (!name || splitExt(name).ext || !TYPED_COPY_EXTS.includes(e)) return '';
    return `${name}.${e}`;
  }

  /**
   * Name of a document's merged PDF (main document + attachments).
   * @param {string} documentStem the main document's file name without extension ("20250514-205-dilekce")
   * @param {boolean} ownFolder   true when the document has its own folder (then the folder carries the name)
   */
  function mergedDocumentName(documentStem, ownFolder) {
    if (ownFolder) return GENERATED_NAMES.DOCUMENT_MERGED_PDF;
    return `${documentStem}${GENERATED_NAMES.MERGED_SUFFIX}.pdf`;
  }

  /**
   * "<archive name>-yineleme.txt": the note written instead of an archive that only repeats the
   * document's own files (when such archives are not saved). Returns the archive's name without
   * extension, or ''.
   */
  function repeatNoteSource(name) {
    const key = String(name || '');
    const suffix = GENERATED_NAMES.REPEAT_NOTE_SUFFIX;
    return key.toLocaleLowerCase('tr-TR').endsWith(suffix) && key.length > suffix.length ? key.slice(0, -suffix.length) : '';
  }

  /** "<archive stem>" → "<archive stem>-yineleme.txt" */
  function repeatNoteName(archiveName) {
    return `${splitExt(archiveName).base}${GENERATED_NAMES.REPEAT_NOTE_SUFFIX}`;
  }

  /**
   * The names of the archive a file may have been extracted from: every "<stem>" for which the
   * file's name is "<stem>-001(-002…)(-<name>).<ext>", longest first.
   */
  function extractedSourceStems(name) {
    const { base } = splitExt(name);
    const out = [];
    for (let i = base.length - 4; i > 0; i--) {
      if (base[i] !== '-') continue;
      if (EXTRACTED_TAIL.test(base.slice(i))) out.push(base.slice(0, i));
    }
    return out;
  }

  /** Case-level generated files live directly in the case folder. */
  function caseLevelKind(relPath) {
    const { dir, name } = splitRel(relPath);
    if (dir) return '';
    const key = normKey(name);
    if (CASE_MERGED_PART.test(key)) return GENERATED_KINDS.CASE_MERGED;
    if (CASE_MERGED_NEW.test(key)) return GENERATED_KINDS.CASE_MERGED_NEW;
    if (RUN_LOG.test(key)) return GENERATED_KINDS.CASE_LOG;
    return CASE_LEVEL[key] || '';
  }

  /**
   * Classifies a file found in a case folder as a generated file, or returns ''.
   * @param {string} relPath path relative to the case folder
   * @param {object} ctx
   *   matchEntry(relPath) → manifest record | null   (same matcher the sync analysis uses for originals)
   *   hasFile(relPath)    → boolean                   (whether a file with this relative path is on disk)
   */
  function classifyGeneratedFile(relPath, ctx = {}) {
    const matchEntry = typeof ctx.matchEntry === 'function' ? ctx.matchEntry : () => null;
    const hasFile = typeof ctx.hasFile === 'function' ? ctx.hasFile : () => false;
    const { dir, name } = splitRel(relPath);
    const { base, ext } = splitExt(name);

    const caseKind = caseLevelKind(relPath);
    if (caseKind) return caseKind;

    // The note that takes the place of a repeating archive (the document's own entry).
    const noteOf = repeatNoteSource(name);
    if (noteOf && !matchEntry(relPath) && matchEntry(joinRel(dir, noteOf))) return GENERATED_KINDS.REPEAT_NOTE;

    // A file extracted from an archive of a document: "<archive>-001-<name>.<ext>".
    if (!matchEntry(relPath)) {
      for (const stem of extractedSourceStems(name)) {
        if (matchEntry(joinRel(dir, stem))) return GENERATED_KINDS.EXTRACTED;
      }
    }

    // A copy with an extension next to the same document's original that has none.
    if (ext && TYPED_COPY_EXTS.includes(ext) && hasFile(joinRel(dir, base))) {
      const source = matchEntry(joinRel(dir, base));
      const ownEntry = matchEntry(relPath);
      if (source && (!ownEntry || ownEntry === source)) return GENERATED_KINDS.TYPED_COPY;
    }
    if (ext !== 'pdf') return '';

    const own = matchEntry(relPath);

    // A converted copy: "<name>.pdf" next to the original "<name>.udf" of the same document.
    for (const srcExt of CONVERTIBLE_SOURCE_EXTS) {
      const sourceRel = joinRel(dir, `${base}.${srcExt}`);
      if (!hasFile(sourceRel)) continue;
      const source = matchEntry(sourceRel);
      if (source && (!own || own === source)) return GENERATED_KINDS.CONVERTED;
    }

    if (own) return '';

    // Merged PDF (or a part of it) of a document that has its own folder.
    if (dir && OWN_FOLDER_MERGED.test(normKey(name))) return GENERATED_KINDS.DOCUMENT_MERGED;

    // Merged PDF next to the document's files: "<document name>-birlesik(-N).pdf", where the
    // document's main file is "<document name>-anaevrak.<ext>" (or "<document name>.<ext>").
    const m = base.match(SIDE_MERGED);
    if (m && (matchEntry(joinRel(dir, `${m[1]}-anaevrak`)) || matchEntry(joinRel(dir, m[1])))) return GENERATED_KINDS.DOCUMENT_MERGED;
    return '';
  }

  /**
   * Whether a post-processing step may write to this path (relative to the case folder).
   * Only the generated names above are allowed; anything else could clash with an original.
   * For a converted copy the original it was made from must be named.
   */
  function isAllowedGeneratedTarget(relPath, sourceRelPath = '') {
    const { dir, name } = splitRel(relPath);
    if (!name) return false;
    if (caseLevelKind(relPath)) return true;
    const { base, ext } = splitExt(name);
    if (sourceRelPath) {
      const src = splitRel(sourceRelPath);
      const typed = typedCopyName(src.name, ext);
      if (typed && normKey(src.dir) === normKey(dir) && normKey(typed) === normKey(name)) return true;
      // Next to an archive: its extracted contents and the note that takes its place.
      if (normKey(src.dir) === normKey(dir)) {
        const srcStem = normKey(splitExt(src.name).base);
        if (extractedSourceStems(name).some((s) => normKey(s) === srcStem)) return true;
        if (normKey(repeatNoteName(src.name)) === normKey(name)) return true;
      }
    }
    if (ext !== 'pdf') return false;
    if (dir && OWN_FOLDER_MERGED.test(normKey(name))) return true;
    if (SIDE_MERGED.test(normKey(base))) return true;
    if (sourceRelPath) {
      const src = splitRel(sourceRelPath);
      return normKey(src.dir) === normKey(dir) && normKey(convertedCopyName(src.name)) === normKey(name);
    }
    return false;
  }

  /** "dava-dosyasi-birlesik-2.pdf" ↔ "dava-dosyasi-birlesik-2.yeni.pdf" */
  const newPartName = (name) => String(name).replace(/\.pdf$/i, '.yeni.pdf');
  const finalPartName = (name) => String(name).replace(/\.yeni\.pdf$/i, '.pdf');

  const exported = {
    GENERATED_NAMES,
    GENERATED_KINDS,
    GENERATED_KIND_LABELS: KIND_LABELS,
    CONVERTIBLE_SOURCE_EXTS,
    TYPED_COPY_EXTS,
    convertedCopyName,
    typedCopyName,
    repeatNoteName,
    repeatNoteSource,
    extractedSourceStems,
    mergedDocumentName,
    newPartName,
    finalPartName,
    caseLevelKind,
    classifyGeneratedFile,
    isAllowedGeneratedTarget
  };

  Object.assign(ns, exported);

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
