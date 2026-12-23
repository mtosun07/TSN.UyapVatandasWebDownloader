/**
 * Looks inside an archive attached to a UYAP document and describes what it holds, so the
 * post-processing steps can merge its contents into a PDF, extract what cannot be merged, and
 * recognise an archive that only repeats files of the same document.
 *
 * Archive kinds (seen in real UYAP documents):
 *  - "uyap-package": UYAP's own document package: "ana_evrak.<ext>" (the main document; sometimes
 *    an empty "ana_evrak.txt") and its attachments "(Ek N)(N)_<type>.<ext>", "(Ek N)<name>" or
 *    "(ek evrak N)<name>.<ext>.<ext>" (the extension may be doubled).
 *  - "eyp": an e-Yazışma package (OPC): "UstYazi/…" is the main document, "Ekler/…" and
 *    "ImzasizEkler/…" its attachments; the rest is metadata and signatures. The package itself is
 *    kept whole when it is extracted (its signatures stay valid only in the package).
 *  - "udf": a UYAP document (content.xml at the root); entries that are not part of the UDF format
 *    are attachments of the attachment.
 *  - "archive": any other ZIP.
 *
 * Safety (an archive is data from outside; nothing in it is ever run):
 *  - entries are read one at a time from a source (bytes or a file read in slices); an entry is
 *    held in memory only up to `maxMemoryEntry` (larger entries are only streamed to disk);
 *  - automatic processing stops at "safe" limits (nesting depth, number of entries, total
 *    uncompressed size, suspicious compression ratio). Exceeding one never throws and never
 *    drops anything: the analysis lists it in `needsApproval`, the caller keeps the original and
 *    asks the user; with `approved: true` the analysis goes on (the memory limit stays);
 *  - names are only ever used after cleaning (no directories, "..", drive letters, control
 *    characters or reserved Windows names reach a path).
 *
 * Identity is decided by content only: two files are the same when their SHA-256 digests are
 * equal (in real UYAP data every repetition is byte-for-byte; no similarity heuristics are used).
 *
 * Pure apart from DecompressionStream and crypto.subtle; runs in Node as well as in the extension.
 */
(function initKatipArchiveReader(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function dep(name, file) {
    if (ns[name]) return ns[name];
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require(file);
    throw new Error(`${file} yüklenmemiş.`);
  }
  const zipReader = () => dep('zipReader', './zip-reader.js');
  const fileType = () => {
    if (ns.fileType) return ns.fileType;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('./file-type.js');
    throw new Error('file-type.js yüklenmemiş.');
  };
  const naming = () => {
    // naming.js puts its functions on the namespace itself.
    if (typeof ns.slugifyTr === 'function') return ns;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('./naming.js');
    throw new Error('naming.js yüklenmemiş.');
  };

  const MiB = 1024 * 1024;
  const GiB = 1024 * MiB;

  /** Limits of automatic processing; beyond them the user is asked (nothing is dropped). */
  const AUTO_LIMITS = Object.freeze({
    maxDepth: 8,
    maxEntries: 10000,
    maxTotalSize: 4 * GiB,
    maxRatio: 200,
    ratioMinSize: 50 * MiB,
    maxMemoryEntry: 300 * MiB,
    // Archives inside the archive are held open together while it is worked on
    maxNested: GiB
  });

  /** Limits after the user's approval: only what the memory and the format impose. */
  const APPROVED_LIMITS = Object.freeze({
    maxDepth: 32,
    maxEntries: 1000000,
    maxTotalSize: Number.MAX_SAFE_INTEGER,
    maxRatio: Number.POSITIVE_INFINITY,
    ratioMinSize: 0,
    maxMemoryEntry: AUTO_LIMITS.maxMemoryEntry,
    maxNested: Number.MAX_SAFE_INTEGER
  });

  const APPROVAL_REASONS = Object.freeze({
    depth: 'Arşivin içinde çok sayıda iç içe arşiv var',
    entries: 'Arşivde çok sayıda dosya var',
    size: 'Arşivin açılmış boyutu çok büyük',
    ratio: 'Arşivdeki bir dosya olağan dışı oranda sıkıştırılmış'
  });

  const SNIFF_BYTES = 64 * 1024;

  // -----------------------------------------------------------------------------------------------
  // Names
  // -----------------------------------------------------------------------------------------------

  const RESERVED_WIN = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

  /** Last path segment of an entry name, cleaned so it can never leave a folder or break a path. */
  function safeBaseName(path) {
    const parts = String(path || '')
      .replace(/\\/g, '/')
      .split('/')
      .filter((p) => p && p !== '.' && p !== '..');
    let base = (parts.pop() || '')
      .normalize('NFC')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[<>:"|?*]/g, '_')
      .replace(/^[A-Za-z]:/, '')
      .trim()
      .replace(/[. ]+$/, '');
    const stem = base.replace(/\.[^.]*$/, '');
    if (RESERVED_WIN.test(stem)) base = `_${base}`;
    return base;
  }

  const UYAP_ATTACHMENT = /^\((?:ek|ek\s+evrak)\s*(\d+)\)\s*(?:\(\d+\)_?)?/i;

  /** "(Ek 3)(3)_Hazirlik_Dosyasi.pdf" → "Hazirlik_Dosyasi.pdf"; "(ek evrak 1)cevap.pdf.pdf" → "cevap.pdf". */
  function displayNameOf(path, kind) {
    let base = safeBaseName(path);
    if (kind === 'uyap-package') base = base.replace(UYAP_ATTACHMENT, '').trim() || base;
    // A doubled extension ("x.pdf.pdf") is written once.
    base = base.replace(/(\.[A-Za-z0-9]{1,5})\1$/i, '$1');
    return base;
  }

  function splitExt(name) {
    const m = String(name).match(/^(.*?)\.([A-Za-z0-9]{1,8})$/);
    return m ? { stem: m[1], ext: m[2].toLowerCase() } : { stem: String(name), ext: '' };
  }

  /** Extensions that tell nothing of the content ("veri.bin"): the content decides instead. */
  const GENERIC_EXTS = new Set(['bin', 'dat']);

  /** Stem and extension of a file written out of an archive. */
  function extractedExt(node) {
    const own = splitExt(node.displayName);
    const fromContent = (node.type && node.type.kind !== 'unknown' && node.type.ext) || '';
    if (!own.ext) return { stem: own.stem, ext: fromContent };
    if (!GENERIC_EXTS.has(own.ext) || !fromContent || fromContent === own.ext) return own;
    const inner = splitExt(own.stem);
    return { stem: inner.ext === fromContent ? inner.stem : own.stem, ext: fromContent };
  }

  /** Stable order of entry names: Turkish collation, numbers by value, then directory order. */
  function compareNames(a, b) {
    const x = String(a.path).normalize('NFC');
    const y = String(b.path).normalize('NFC');
    const c = x.localeCompare(y, 'tr', { numeric: true, sensitivity: 'base' });
    if (c) return c;
    if (x !== y) return x < y ? -1 : 1;
    return a.index - b.index;
  }

  // -----------------------------------------------------------------------------------------------
  // Classification
  // -----------------------------------------------------------------------------------------------

  function archiveKind(fileNames) {
    if (fileNames.includes('content.xml')) return 'udf';
    if (fileNames.some((n) => /^ana_evrak\.[^/]+$/i.test(n))) return 'uyap-package';
    if (fileNames.includes('[Content_Types].xml') && fileNames.some((n) => /^UstYazi\//i.test(n))) return 'eyp';
    return 'archive';
  }

  const UDF_PARTS = ['content.xml', 'documentproperties.xml', 'sign.sgn'];

  /**
   * Whether a file told to be a UDF (file-type.js) is an archive holding a UYAP document and other
   * files next to it: those are its attachments, so it is opened as an archive.
   */
  function isUdfWithFiles(type) {
    const names = type && type.kind === 'udf' && type.zip ? type.zip.entries : null;
    return Array.isArray(names) && names.some((n) => !String(n).endsWith('/') && !UDF_PARTS.includes(String(n)));
  }

  // The parts an e-Yazışma package itself is made of (its lists, metadata, signatures and seals)
  const EYP_PART = /^(\[Content_Types\]\.xml|mimetype|(.+\/)?_rels\/[^/]*\.rels|docProps\/[^/]+\.xml|package\/services\/metadata\/.+\.psmdcp|(Ustveri|NihaiUstveri|BelgeHedef|BelgeImza|PaketOzeti|NihaiOzet|ParafOzeti|Paraf[a-zı]*|Imza(lar)?|Muhur(ler)?|EImza)\/[^/]+\.(xml|imz|p7s|sgn|sig|cer|crt|tsr))$/i;
  const PART_MAX = 4 * MiB;

  function roleOf(path, kind) {
    if (kind === 'udf') return UDF_PARTS.includes(path) ? 'body' : 'attachment';
    if (kind === 'uyap-package') {
      if (/^ana_evrak\.[^/]+$/i.test(path)) return 'main';
      const base = path.split('/').pop();
      if (UYAP_ATTACHMENT.test(base)) return 'attachment';
      return 'other';
    }
    if (kind === 'eyp') {
      if (/^UstYazi\//i.test(path)) return 'main';
      if (/^(Ekler|ImzasizEkler)\//i.test(path)) return 'attachment';
      // Anything else in the package is a file of its own: it is put into the PDF or told
      return EYP_PART.test(path) ? 'meta' : 'other';
    }
    // Other archives: an unpacked e-Yazışma ("UstYazi.pdf", "ek1_…", "ek2_…") is recognised at the root.
    if (!path.includes('/')) {
      if (GENERIC_MAIN.test(path)) return 'main';
      if (GENERIC_ATTACHMENT.test(path)) return 'attachment';
    }
    return 'other';
  }

  const GENERIC_MAIN = /^[uü]st\s*_?yaz[ıi]\.[^.]+$/i;
  const GENERIC_ATTACHMENT = /^ek[\s_-]*(\d+)[\s_.-]/i;

  function uyapNoOf(path, kind) {
    if (kind === 'uyap-package') {
      const m = path.split('/').pop().match(UYAP_ATTACHMENT);
      return m ? Number(m[1]) : null;
    }
    if (kind === 'archive' && !path.includes('/')) {
      const m = path.match(GENERIC_ATTACHMENT);
      return m ? Number(m[1]) : null;
    }
    return null;
  }

  const ROLE_RANK = { main: 0, attachment: 1, other: 2, body: 3, meta: 4 };

  /** Merge order inside one archive: main document, attachments by their number, the rest by name. */
  function mergeOrder(nodes) {
    return [...nodes].sort((a, b) => {
      const r = ROLE_RANK[a.role] - ROLE_RANK[b.role];
      if (r) return r;
      if (a.role === 'attachment' && a.uyapNo !== null && b.uyapNo !== null && a.uyapNo !== b.uyapNo) return a.uyapNo - b.uyapNo;
      return compareNames(a, b);
    });
  }

  async function sha256Hex(bytes) {
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) return null;
    const d = new Uint8Array(await subtle.digest('SHA-256', bytes));
    let s = '';
    for (const v of d) s += v.toString(16).padStart(2, '0');
    return s;
  }

  async function sniff(source, entry) {
    const stream = await zipReader().openZipEntryStream(source, entry);
    const reader = stream.getReader();
    const chunks = [];
    let got = 0;
    try {
      while (got < SNIFF_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    const out = new Uint8Array(Math.min(got, SNIFF_BYTES));
    let o = 0;
    for (const c of chunks) {
      const take = Math.min(c.length, out.length - o);
      out.set(c.subarray(0, take), o);
      o += take;
      if (o >= out.length) break;
    }
    return out;
  }

  function isNestedArchive(type) {
    // Office documents and UDF files are ZIPs too, but they are documents, not containers.
    return type && type.kind === 'zip';
  }

  // -----------------------------------------------------------------------------------------------
  // Analysis
  // -----------------------------------------------------------------------------------------------

  /**
   * @param {Uint8Array|Blob|object} input  archive bytes, a Blob/File, or a zip-reader source
   * @param {object} opts
   *   name          archive file name (for messages)
   *   knownHashes   Map sha256 → label of files that belong to the same document outside this
   *                 archive (main document, other attachments, earlier archives' entries)
   *   approved      true after the user approved going past the automatic limits
   *   limits        overrides (tests)
   * @returns {Promise<object>} analysis (see the file comment); entries carry readBytes()/openStream()
   */
  async function analyzeArchive(input, opts = {}) {
    const lim = { ...(opts.approved ? APPROVED_LIMITS : AUTO_LIMITS), ...(opts.limits || {}) };
    const known = opts.knownHashes instanceof Map ? opts.knownHashes : new Map();
    const state = { sourceSize: zipReader().sourceOf(input).size, nested: 0, files: 0, totalSize: 0, maxDepth: 0, needsApproval: [], warnings: [], stopped: false };
    const seen = new Map(); // sha → label inside this archive tree
    const result = await analyzeLevel(zipReader().sourceOf(input), opts.name || 'arşiv', '', 0, lim, known, seen, state);
    result.needsApproval = state.needsApproval;
    result.warnings = state.warnings;
    result.stats = { files: state.files, totalSize: state.totalSize, maxDepth: state.maxDepth };
    result.repeat = isRepeat(result);
    return result;
  }

  function addApproval(state, code, path) {
    if (!state.needsApproval.some((a) => a.code === code && a.path === path)) {
      state.needsApproval.push({ code, path, message: APPROVAL_REASONS[code] });
    }
  }

  async function analyzeLevel(source, name, prefix, depth, lim, known, seen, state) {
    const zr = zipReader();
    let entries;
    try {
      entries = await zr.listZipEntriesFrom(source, { maxEntries: APPROVED_LIMITS.maxEntries, maxEntrySize: Number.MAX_SAFE_INTEGER });
    } catch (err) {
      if (err && err.code === 'ZIP_LIMIT') {
        addApproval(state, 'entries', prefix || name);
        return { kind: 'archive', name, entries: [], status: 'limit', error: err.message };
      }
      return { kind: 'archive', name, entries: [], status: 'corrupt', error: (err && err.message) || 'Arşiv okunamadı.' };
    }
    state.maxDepth = Math.max(state.maxDepth, depth);
    const fileEntries = entries.map((e, index) => ({ e, index })).filter(({ e }) => !e.dir);
    const kind = archiveKind(fileEntries.map(({ e }) => e.name));
    const nodes = [];
    for (const { e, index } of fileEntries) {
      const path = e.name;
      const node = {
        path,
        fullPath: prefix ? `${prefix}/${path}` : path,
        index,
        displayName: displayNameOf(path, kind),
        role: roleOf(path, kind),
        uyapNo: uyapNoOf(path, kind),
        size: e.size,
        compressedSize: e.compressedSize,
        status: 'ok',
        reason: '',
        type: null,
        sha256: null,
        duplicateOf: null,
        children: null,
        preserveWhole: false
      };
      node.readBytes = () => zr.readZipEntryFrom(source, e, { maxEntrySize: lim.maxMemoryEntry });
      node.openStream = () => zr.openZipEntryStream(source, e);
      nodes.push(node);

      state.files += 1;
      state.totalSize += e.size;
      if (state.totalSize >= lim.ratioMinSize && state.totalSize / Math.max(1, state.sourceSize) > lim.maxRatio) {
        addApproval(state, 'ratio', prefix || name);
        state.stopped = true;
      }
      if (state.files > lim.maxEntries) {
        addApproval(state, 'entries', prefix || name);
        state.stopped = true;
      }
      if (state.totalSize > lim.maxTotalSize) {
        addApproval(state, 'size', prefix || name);
        state.stopped = true;
      }
      if (state.stopped) {
        node.status = 'limit';
        node.reason = 'Otomatik işleme sınırı aşıldı; kullanıcı onayı bekleniyor.';
        continue;
      }
      if (e.encrypted) {
        node.status = 'encrypted';
        node.reason = 'Şifreli dosya açılamaz.';
        continue;
      }
      if (e.method !== 0 && e.method !== 8) {
        node.status = 'unsupported';
        node.reason = 'Desteklenmeyen sıkıştırma yöntemi.';
        continue;
      }
      if (e.size === 0 && (e.crc !== 0 || e.compressedSize > EMPTY_PACKED_MAX)) {
        node.status = 'corrupt';
        node.reason = 'Arşiv, dosyayı boş gösteriyor ama içinde veri var.';
        continue;
      }
      if (e.size === 0) {
        node.status = 'empty';
        node.reason = 'Boş dosya.';
        node.type = { kind: 'unknown', group: 'other', ext: '' };
        continue;
      }
      if (e.size >= lim.ratioMinSize && e.size / Math.max(1, e.compressedSize) > lim.maxRatio) {
        addApproval(state, 'ratio', node.fullPath);
        node.status = 'limit';
        node.reason = 'Olağan dışı sıkıştırma oranı; kullanıcı onayı bekleniyor.';
        continue;
      }
      try {
        if (e.size <= lim.maxMemoryEntry) {
          const bytes = await node.readBytes();
          node.type = fileType().detectFileType(bytes, node.displayName);
          node.sha256 = await sha256Hex(bytes);
          if (isNestedArchive(node.type)) {
            if (depth + 1 > lim.maxDepth) {
              addApproval(state, 'depth', node.fullPath);
              node.status = 'limit';
              node.reason = 'İç içe arşiv derinliği sınırı aşıldı; kullanıcı onayı bekleniyor.';
            } else {
              state.nested += bytes.length;
              if (state.nested > lim.maxNested) {
                addApproval(state, 'size', node.fullPath);
                node.status = 'limit';
                node.reason = 'Otomatik işleme sınırı aşıldı; kullanıcı onayı bekleniyor.';
                continue;
              }
              node.children = await analyzeLevel(zr.sourceOf(bytes), node.displayName, node.fullPath, depth + 1, lim, known, seen, state);
              if (node.children.kind === 'eyp') node.preserveWhole = true;
            }
          }
        } else {
          node.type = fileType().detectFileType(await sniff(source, e), node.displayName);
          node.status = 'tooLarge';
          node.reason = 'Dosya, belleğe alınarak işlenemeyecek kadar büyük; yalnızca ayrı dosya olarak çıkarılabilir.';
        }
      } catch (err) {
        node.status = 'corrupt';
        node.reason = (err && err.message) || 'Dosya okunamadı.';
        continue;
      }
      if (node.sha256) {
        if (known.has(node.sha256)) node.duplicateOf = { where: 'document', label: known.get(node.sha256) };
        else if (seen.has(node.sha256)) node.duplicateOf = { where: 'archive', label: seen.get(node.sha256) };
        else seen.set(node.sha256, node.fullPath);
      }
    }
    // A part of a package whose content is a document, or that could not be looked into, is told as a file
    for (const n of nodes) {
      if (n.role !== 'meta') continue;
      if ((n.status !== 'ok' && n.status !== 'empty') || fileType().isDocumentContent(n.type) || n.size > PART_MAX) n.role = 'other';
    }
    return { kind, name, status: 'ok', cut: Boolean(entries.cut), entries: mergeOrder(nodes) };
  }

  /** Content files of an analysis (depth first, merge order); containers are not listed. */
  function leaves(analysis, out = []) {
    for (const n of analysis.entries || []) {
      if (n.children && n.children.status === 'ok' && !n.preserveWhole) leaves(n.children, out);
      else out.push(n);
    }
    return out;
  }

  /**
   * True when every content file of the archive (ignoring empty files and package metadata)
   * already belongs to the same document outside the archive: the archive repeats the main
   * document and its attachments and adds nothing.
   */
  function isRepeat(analysis) {
    // A UDF with files in it is a document of its own, whatever files it holds
    if (analysis.status !== 'ok' || analysis.cut || analysis.kind === 'udf') return false;
    const content = leavesForRepeat(analysis);
    if (!content.length) return false;
    return content.every((n) => n.status === 'ok' && n.duplicateOf && n.duplicateOf.where === 'document');
  }

  // An empty file takes a few bytes when packed (DEFLATE's end mark)
  const EMPTY_PACKED_MAX = 16;

  /**
   * Files Windows or another system runs when they are opened (programs, scripts, shortcuts, disk images):
   * they are not written next to the case's documents under a document's name; they stay in the archive.
   */
  const RUNNABLE = /\.(exe|com|scr|pif|cpl|dll|ocx|sys|drv|msi|msp|mst|msix|msixbundle|appx|appxbundle|appinstaller|application|appref-ms|gadget|bat|cmd|ps1|ps1xml|psm1|psd1|vbs?|vbe|jse?|mjs|wsf?|wsc|wsh|sct|hta|jar|jnlp|lnk|url|website|scf|pcd|reg|inf|ins|isp|chm|hlp|msc|xll|wll|library-ms|search-ms|settingcontent-ms|theme|themepack|iso|img|vhdx?|py[cwoz]?|sh|bash|command|app|dmg|pkg|apk|deb|rpm|run|desktop)[.\s]*$/i;
  const isRunnable = (name) => RUNNABLE.test(String(name || ''));

  function leavesForRepeat(analysis, out = []) {
    if (analysis.cut) out.push({ status: 'corrupt' });
    for (const n of analysis.entries || []) {
      if (n.status === 'empty' || n.role === 'meta' || n.role === 'body') continue;
      if (n.children && n.children.kind === 'udf') out.push({ status: 'other' });
      else if (n.children && n.children.status === 'ok') leavesForRepeat(n.children, out);
      else out.push(n);
    }
    return out;
  }

  // -----------------------------------------------------------------------------------------------
  // Names of extracted files
  // -----------------------------------------------------------------------------------------------

  /**
   * Plans the names of files extracted from an archive.
   *
   * "<archive stem>-001-<cleaned inner name>.<ext>": numbers are given at each level only to the
   * extracted files (and to the nested archives that hold extracted files), from 001, in the stable
   * order of their names inside the archive (Turkish collation, numbers by value), so the same
   * archive with the same settings always gives the same names. Nested archives: "-001-002-…".
   *
   * @param {object} analysis      analyzeArchive result
   * @param {string} archiveStem   file name of the archive without extension
   * @param {(node) => boolean} isExtracted  which content files are written out
   * @param {object} [opts]        { maxNameLength } longest file name (the cleaned inner name is
   *                                shortened first; when even the numbers do not fit, '' is planned)
   * @returns {{ node, name }[]}
   */
  /**
   * How the name of a file written out of an archive ends ("-<cleaned inner name>.<ext>"; the
   * numbers before it depend on which files are written out).
   */
  function extractedNameTail(node) {
    const { stem, ext } = extractedExt(node);
    const inner = naming().slugifyTr(stem);
    return `${inner ? `-${inner}` : ''}${ext ? `.${ext}` : ''}`;
  }

  function planExtractedNames(analysis, archiveStem, isExtracted, opts = {}) {
    const out = [];
    const maxLen = opts.maxNameLength || 0;
    const slug = (text, n) => naming().slugifyTr(text, n);

    function walk(level, numbers) {
      const items = [];
      for (const n of level.entries || []) {
        if (n.children && n.children.status === 'ok' && !n.preserveWhole) {
          if (containsExtracted(n.children)) items.push({ node: n, container: true });
        } else if (isExtracted(n)) items.push({ node: n, container: false });
      }
      items.sort((a, b) => compareNames(a.node, b.node));
      items.forEach((it, i) => {
        const nums = [...numbers, String(i + 1).padStart(3, '0')];
        if (it.container) {
          walk(it.node.children, nums);
          return;
        }
        // The archive's own extension is kept (".eyp" stays ".eyp"); the content decides when the
        // name has none, or only one that tells nothing ("x.7z.bin" holding a 7z → "x.7z").
        const { stem, ext } = extractedExt(it.node);
        const head = `${archiveStem}-${nums.join('-')}`;
        const tail = ext ? `.${ext}` : '';
        let inner = slug(stem);
        if (maxLen) {
          const room = maxLen - head.length - tail.length - 1;
          inner = room > 0 ? inner.slice(0, room) : '';
          if (head.length + tail.length > maxLen) {
            out.push({ node: it.node, name: '' });
            return;
          }
        }
        out.push({ node: it.node, name: `${head}${inner ? `-${inner}` : ''}${tail}` });
      });
    }

    function containsExtracted(level) {
      for (const n of level.entries || []) {
        if (n.children && n.children.status === 'ok' && !n.preserveWhole) {
          if (containsExtracted(n.children)) return true;
        } else if (isExtracted(n)) return true;
      }
      return false;
    }

    walk(analysis, []);
    return out;
  }

  const exported = {
    analyzeArchive,
    leaves,
    isRepeat,
    planExtractedNames,
    extractedNameTail,
    safeBaseName,
    displayNameOf,
    archiveKind,
    isUdfWithFiles,
    isRunnable,
    compareNames,
    sha256Hex,
    AUTO_LIMITS,
    APPROVED_LIMITS,
    APPROVAL_REASONS
  };
  ns.archiveReader = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
