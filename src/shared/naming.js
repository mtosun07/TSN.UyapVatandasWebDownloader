(function initUyapNaming(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const { FILES, TREE } = (ns.portal && ns.portal.definitions) || require('../portal/definitions.js');

  const WINDOWS_RESERVED_NAMES = new Set([
    'con', 'prn', 'aux', 'nul',
    'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
    'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9'
  ]);

  const KNOWN_EXTENSIONS = new Set([
    'pdf', 'udf', 'tif', 'tiff', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp',
    'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'csv',
    'xml', 'html', 'htm', 'zip', 'rar', '7z', 'eyp', 'p7s', 'imz', 'mp3', 'mp4', 'wav'
  ]);

  const MIME_TO_EXTENSION = Object.freeze({
    'application/pdf': '.pdf',
    'image/tiff': '.tif',
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'application/zip': '.zip',
    'application/x-zip-compressed': '.zip',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.ms-excel': '.xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'text/plain': '.txt',
    'text/html': '.html',
    'application/xml': '.xml',
    'text/xml': '.xml'
  });

  function decodeBasicEntities(input) {
    if (!input) return '';
    return String(input)
      .replace(/&quot;/gi, '"')
      .replace(/&#34;/g, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&#39;/g, "'")
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&nbsp;/gi, ' ');
  }

  function safeTruncateCodePoints(str, maxLen) {
    if (!str || str.length <= maxLen) return str || '';
    const chars = Array.from(str);
    if (chars.length <= maxLen) return str;
    return chars.slice(0, maxLen).join('');
  }

  /**
   * Parses DD/MM/YYYY or DD.MM.YYYY into ISO YYYY-MM-DD for chronological sorting.
   */
  function normalizeTurkishDateToIso(text) {
    if (!text) return '';
    const match = String(text).match(/\b(0?[1-9]|[12]\d|3[01])[./-](0?[1-9]|1[0-2])[./-](\d{4})\b/);
    if (!match) return '';
    const day = match[1].padStart(2, '0');
    const month = match[2].padStart(2, '0');
    const year = match[3];
    return `${year}-${month}-${day}`;
  }

  /**
   * Cuts text to maxLen code points. A parenthesised part that would be left open by the cut is
   * removed entirely, so a name never ends with a dangling "(" fragment.
   */
  function truncateReadable(text, maxLen) {
    const chars = Array.from(String(text || ''));
    if (chars.length <= maxLen) return chars.join('');
    let cut = chars.slice(0, maxLen).join('');
    const open = cut.lastIndexOf('(');
    if (open > 0 && cut.indexOf(')', open) === -1 && open >= Math.floor(maxLen / 3)) {
      cut = cut.slice(0, open);
    }
    return cut.replace(/[\s.\-_(]+$/g, '');
  }

  /**
   * Sanitizes a single path segment (folder name or file basename without extension)
   * so it is safe on Windows, macOS, and Linux.
   */
  function sanitizeSegment(raw, maxLen = 60, fallback = 'Evrak') {
    let text = decodeBasicEntities(raw || '').normalize('NFC');

    // Case numbers like 2024/999 and dates like 27/11/2026 keep their parts separated by "-"
    text = text.replace(/(\d{1,4})\s*\/\s*(\d{1,6})/g, '$1-$2');

    // Remove illegal filesystem chars and ASCII control characters
    text = text
      .replace(/[\x00-\x1F\x7F<>:"/\\|?*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.]+|[\s.]+$/g, '');

    if (!text) {
      text = fallback;
    }

    text = truncateReadable(text, maxLen).replace(/[\s.]+$/g, '');
    if (!text) {
      text = fallback;
    }

    const baseCheck = text.split('.')[0].toLowerCase();
    if (WINDOWS_RESERVED_NAMES.has(baseCheck)) {
      text = `_${text}`;
      text = safeTruncateCodePoints(text, maxLen).replace(/[\s.]+$/g, '');
    }

    return text || fallback;
  }

  /* ------------------------------------------------------------------------------------------------
   * Folder structure and file naming
   *
   * The full document name (parts carried by a parent folder are left out, see below):
   *   YYYYMMDD-<esasno><esasturu>-<evrakno>-<evrakturu><sonek>.<uzantı>
   *   esasno    "2024/999" written without separator: "2024999"; "dosyanoyok" when it cannot be
   *             determined (then <esasturu> is left out)
   *   esasturu  slug of the esas type, e.g. "hukukdavadosyasi", written right after the esas no
   *             ("2024999hukukdavadosyasi")
   *   evrakno   the global evrak no: the number UYAP puts in the name of a saved document
   *             ("evrak_1234567890.pdf"), "nosuz" when it is not known. The Birim Evrak No is shown
   *             in the case index only (it differs between the esas files a document belongs to).
   *   evrakturu slug of the UYAP type folder (or tooltip "Türü", or the label without its date)
   *   sonek     "-anaevrak" for a main document that has attachments, "-ek-001-<evrakno of the
   *             attachment>" for attachments, nothing for a main document without attachments
   *
   * The global no of a main document with attachments is known from the tree (the "ana_evrak_id"
   * of its attachments). Every other global no is known only when UYAP sends the document: the
   * planned name then holds GLOBAL_NO_PLACEHOLDER, replaced when the file is saved
   * (finalizeRelativeFilename). Different documents therefore never share a name, and the
   * planned names do not depend on the order in which UYAP lists documents of the same date.
   * Only a name without any number ("nosuz", known at planning) that is already taken in the same
   * folder receives "-2", "-3" before the suffix, so attachments sort directly after their own
   * main document.
   *
   * Folder structures:
   *   uyapTree  the UYAP tree is kept; "Tüm Evraklar" is created only when another top-level folder
   *             ("Diğer Evraklar" or "Dosyaya Eklenen Son 20 Evrak") is created next to it
   *   flat      every document is saved directly in the case folder
   *   byEsas    one folder per esas inside the case folder, no type folders
   * In every structure, the entries of "Dosyaya Eklenen Son 20 Evrak" go to a folder of that name
   * when the duplicate check is turned off. With the check on, the entries found only there go to
   * "Diğer Evraklar" (uyapTree, byEsas) or to the case folder itself (flat).
   * The attachment layout (side by side / own folder for documents with attachments / own folder
   * for every main document) applies to every structure.
   *
   * Every piece of information appears once in the path. A name leaves out what its parent folders
   * already carry: the esas (UYAP esas folder in uyapTree and byEsas) and the type (UYAP type folder
   * in uyapTree). A document's own folder carries the document name; the files in it are named
   * "anaevrak", "ek-001", ... ("evrak" for a main document without attachments). Folders keep their
   * UYAP names; "Diğer Evraklar" and "Dosyaya Eklenen Son 20 Evrak" carry neither esas nor type.
   * ---------------------------------------------------------------------------------------------- */

  const FOLDER_STRUCTURES = Object.freeze({
    UYAP_TREE: 'uyapTree',
    FLAT: 'flat',
    BY_ESAS: 'byEsas'
  });
  const ATTACHMENT_LAYOUTS = Object.freeze({
    SIDE_BY_SIDE: 'sideBySide',
    WITH_ATTACHMENTS: 'withAttachments',
    PER_DOCUMENT: 'perDocument'
  });
  const DEFAULT_FOLDER_STRUCTURE = FOLDER_STRUCTURES.UYAP_TREE;
  const DEFAULT_ATTACHMENT_LAYOUT = ATTACHMENT_LAYOUTS.SIDE_BY_SIDE;
  const OTHER_DOCS_FOLDER = 'Diğer Evraklar';
  const NO_ESAS = 'dosyanoyok';
  const MAX_ROOT_FOLDER = 36;
  const MAX_FOLDER_SEGMENT = 200;
  const MAX_LEAF_SEGMENT = 200;
  const MAX_RELATIVE_PATH = 230;
  const MAX_TYPE_SLUG = 48;
  const MIN_TYPE_SLUG = 4;
  // Global evrak no (see the naming rules above). The placeholder is exactly as long as the numbers
  // UYAP uses (10 digits), so path lengths computed before downloading stay right.
  const NO_NUMBER = 'nosuz';
  const GLOBAL_NO_PLACEHOLDER = '{globalno}';
  const GLOBAL_NO_LENGTH = 10;
  // Room kept after a planned name: the extension (up to 10 characters: also covers an extension
  // found in the content of a file UYAP sent without one) and a "-2" collision suffix.
  const EXTENSION_RESERVE = 10;
  const COLLISION_RESERVE = 3;

  function normalizeFolderStructure(value) {
    return Object.values(FOLDER_STRUCTURES).includes(value) ? value : DEFAULT_FOLDER_STRUCTURE;
  }

  function normalizeAttachmentLayout(value) {
    return Object.values(ATTACHMENT_LAYOUTS).includes(value) ? value : DEFAULT_ATTACHMENT_LAYOUT;
  }

  /**
   * Case folder: "<esas no> - <court>", e.g. "2024-999 - Örnek 1. Asliye Hukuk Mahkemesi".
   * The name is never shortened; only characters that are invalid in file names are replaced.
   */
  function formatCaseFolderName(caseInfo) {
    if (!caseInfo || !caseInfo.title) {
      return 'Dava_Dosyasi';
    }
    const parts = String(caseInfo.title)
      .split(/\s+-\s+/)
      .map((p) => p.trim())
      .filter(Boolean);
    // Danıştay titles carry the number last, without a separator ("<Daire> 2022/9999"): the folder
    // gets the same shape as every other case ("2022-9999 - <Daire>").
    const trailingNo = parts.length === 1 ? String(caseInfo.title).match(/^(.*\S)\s+(\d{4}\s*\/\s*\d+)$/) : null;
    const concise = parts.length >= 2
      ? `${parts[0]} - ${parts[1]}`
      : (trailingNo ? `${trailingNo[2].replace(/\s+/g, '')} - ${trailingNo[1].trim()}` : caseInfo.title);
    return sanitizeSegment(concise, MAX_FOLDER_SEGMENT, 'Dava_Dosyasi');
  }

  function formatRootFolderName(value) {
    return sanitizeSegment(value || 'UYAP_Evraklar', MAX_ROOT_FOLDER, 'UYAP_Evraklar');
  }

  function isRedundantCaseRootFolder(folderName, caseInfo) {
    if (!folderName || !caseInfo || !caseInfo.title) return false;
    const normFolder = sanitizeSegment(folderName, 200, '').toLocaleLowerCase('tr-TR');
    const normTitle = sanitizeSegment(caseInfo.title, 200, '').toLocaleLowerCase('tr-TR');
    if (!normFolder) return true;
    if (normFolder === normTitle) return true;

    // Check if folder contains both case number (e.g. 2024-999) and court keywords
    if (caseInfo.caseNo) {
      const normNo = sanitizeSegment(caseInfo.caseNo, 30, '').toLocaleLowerCase('tr-TR');
      if (normNo && normFolder.includes(normNo) && normFolder.length > normNo.length + 5) {
        return true;
      }
    }
    return false;
  }

  const TR_FOLD = {
    'ı': 'i', 'İ': 'i', 'ş': 's', 'Ş': 's', 'ğ': 'g', 'Ğ': 'g', 'ü': 'u', 'Ü': 'u',
    'ö': 'o', 'Ö': 'o', 'ç': 'c', 'Ç': 'c', 'â': 'a', 'Â': 'a', 'î': 'i', 'Î': 'i', 'û': 'u', 'Û': 'u'
  };

  /** "Reddiyat Fişi (Posta Reddiyat)" -> "reddiyatfisipostareddiyat" (only a-z and 0-9 remain). */
  function slugifyTr(text, maxLen = 0) {
    const folded = decodeBasicEntities(text || '')
      .normalize('NFC')
      .replace(/[ıİşŞğĞüÜöÖçÇâÂîÎûÛ]/g, (ch) => TR_FOLD[ch])
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]/g, '');
    return maxLen > 0 ? folded.slice(0, maxLen) : folded;
  }

  function isRecentDocsFolderName(name) {
    return TREE.RECENT_FOLDER.test(String(name || ''));
  }

  /** UYAP shows the number of documents after a folder name: "Beyan Dilekçesi (10)". Not kept locally. */
  function stripFolderCount(name) {
    const text = String(name || '').replace(/\s+/g, ' ').trim();
    const stripped = text.replace(TREE.FOLDER_COUNT, '').trim();
    return stripped || text;
  }

  function isAllDocsFolderName(name) {
    return TREE.ALL_DOCUMENTS_FOLDER.test(stripFolderCount(name));
  }

  /** "2024/999" -> "2024999" (the separator is left out of file names for readability). */
  function compactEsasNo(year, number) {
    return `${year}${number}`;
  }

  /**
   * "2024/999 (Hukuk Dava Dosyası)" -> { no: "2024999", type: "Hukuk Dava Dosyası",
   * folderName: "2024/999 (Hukuk Dava Dosyası)" }
   */
  function parseEsasFolderName(name) {
    const folderName = stripFolderCount(name);
    const m = folderName.match(TREE.ESAS_FOLDER);
    return m ? { no: compactEsasNo(m[1], m[2]), type: m[3].trim(), folderName } : null;
  }

  /** The innermost esas folder on a tree path, or null. */
  function esasFromSegments(segments) {
    let esas = null;
    for (const seg of Array.isArray(segments) ? segments : []) {
      const parsed = parseEsasFolderName(seg);
      if (parsed) esas = parsed;
    }
    return esas;
  }

  function stripDateFromLabel(label) {
    const text = String(label || '').replace(/\s+/g, ' ').trim();
    const stripped = text
      .replace(/\s*\b(0?[1-9]|[12]\d|3[01])[./-](0?[1-9]|1[0-2])[./-](\d{4})(\s+\d{1,2}:\d{2}(:\d{2})?)?\s*$/, '')
      .trim();
    return stripped || text;
  }

  function compactDateOf(label, meta) {
    const m = meta || {};
    const iso =
      normalizeTurkishDateToIso(m.onayTarihi) ||
      normalizeTurkishDateToIso(m.sistemTarihi) ||
      normalizeTurkishDateToIso(label);
    return iso ? iso.replace(/-/g, '') : '';
  }

  /** A global evrak no as written in names: digits only, otherwise ''. */
  function normalizeGlobalNo(value) {
    const text = String(value == null ? '' : value).trim();
    return /^\d{1,20}$/.test(text) ? text : '';
  }

  /**
   * Global evrak no from the name UYAP gives a saved document: "evrak_1234567890.pdf",
   * "evrak_1234567890" (sent without an extension). '' for any other name.
   */
  function globalNoFromServerName(name) {
    const base = String(name || '').split(/[\\/]/).pop() || '';
    const m = base.match(FILES.GLOBAL_NO);
    return m ? m[1] : '';
  }

  function hasGlobalNoPlaceholder(text) {
    return String(text || '').includes(GLOBAL_NO_PLACEHOLDER);
  }

  /** Puts the global no ("nosuz" when unknown) in the place the planner kept for it. */
  function resolveGlobalNoPlaceholder(stem, globalNo) {
    const no = normalizeGlobalNo(globalNo) || NO_NUMBER;
    return String(stem || '').split(GLOBAL_NO_PLACEHOLDER).join(no);
  }

  /**
   * Identity of a main document that does not rely on the session-encrypted evrak_id. Used to
   * decide whether an entry of "Dosyaya Eklenen Son 20 Evrak" also exists under "Tüm Evraklar".
   */
  function buildEvrakIdentityKey(label, meta) {
    return [
      compactDateOf(label, meta),
      String((meta && meta.birimEvrakNo) || '').trim(),
      slugifyTr(stripDateFromLabel(label))
    ].join('|');
  }

  /**
   * Tree segments below the case root node. The root node ("<Mahkeme> <Esas>") is the case folder
   * itself and is therefore removed.
   */
  function caseRelativeSegments(item, caseInfo) {
    const segs = (Array.isArray(item.folderSegments) ? item.folderSegments : [])
      .map((s) => String(s || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (
      segs.length > 0 &&
      !parseEsasFolderName(segs[0]) &&
      !isAllDocsFolderName(segs[0]) &&
      !isRecentDocsFolderName(segs[0]) &&
      isRedundantCaseRootFolder(segs[0], caseInfo)
    ) {
      segs.shift();
    }
    return segs;
  }

  /**
   * Describes where an item stands in the UYAP tree:
   *  kind      "tree" (a real folder), "recentOnly" (kept from "Son 20 Evrak" by the duplicate
   *            check) or "recent" ("Son 20 Evrak" kept as in UYAP, duplicate check off)
   *  folders   UYAP folder names below the case folder, without the document count "(N)"
   *  esas      { no, type, folderName } or null when the esas cannot be determined
   *  typeFolder UYAP type folder name (the folder below the esas folder), or ""
   */
  function describeLocation(item, caseInfo, settings = {}) {
    const segs = caseRelativeSegments(item, caseInfo);
    const recentIdx = segs.findIndex(isRecentDocsFolderName);
    if (item.inRecentFolder || recentIdx >= 0) {
      const from = Math.max(0, recentIdx);
      const esas = item.matchedEsas || null;
      if (settings.deduplicateRecentFolder === false) {
        return { kind: 'recent', folders: segs.slice(from).map(stripFolderCount), esas, typeFolder: '' };
      }
      return { kind: 'recentOnly', folders: [OTHER_DOCS_FOLDER], esas, typeFolder: '' };
    }

    const folders = segs.map(stripFolderCount);
    let esas = null;
    let esasIdx = -1;
    for (let i = 0; i < segs.length; i += 1) {
      const parsed = parseEsasFolderName(segs[i]);
      if (parsed) {
        esas = parsed;
        esasIdx = i;
      }
    }
    const typeFolder = esasIdx >= 0 && folders.length - 1 > esasIdx ? folders[folders.length - 1] : '';
    return { kind: 'tree', folders, esas, typeFolder };
  }

  /**
   * Gives every entry of "Dosyaya Eklenen Son 20 Evrak" the esas of the same document under
   * "Tüm Evraklar" (matched by evrak_id, otherwise by date + Birim Evrak No + type, identical
   * identities counted). Entries without a match keep no esas ("dosyanoyok"). Attachments follow
   * their main document. The items are changed in place (item.matchedEsas).
   */
  function annotateRecentEsas(items) {
    const byId = new Map();
    const byIdentity = new Map();
    for (const item of items || []) {
      if (!item || item.inRecentFolder || item.isAttachment) continue;
      const esas = esasFromSegments(item.folderSegments);
      if (!esas) continue;
      if (item.inMemoryEvrakId) byId.set(item.inMemoryEvrakId, esas);
      const key = buildEvrakIdentityKey(item.label, item.meta);
      if (!byIdentity.has(key)) byIdentity.set(key, []);
      byIdentity.get(key).push(esas);
    }
    const byRef = new Map();
    for (const item of items || []) {
      if (!item || !item.inRecentFolder) continue;
      let esas = null;
      if (item.isAttachment) {
        esas = (item.parentRef && byRef.get(item.parentRef)) || null;
      } else {
        const queue = byIdentity.get(buildEvrakIdentityKey(item.label, item.meta));
        const viaIdentity = queue && queue.length ? queue.shift() : null;
        esas = (item.inMemoryEvrakId && byId.get(item.inMemoryEvrakId)) || viaIdentity || null;
        if (item.ref) byRef.set(item.ref, esas);
      }
      item.matchedEsas = esas;
    }
    return items;
  }

  /**
   * uyapTree: "Tüm Evraklar" is created only when another folder is created next to it in the
   * case folder ("Diğer Evraklar", "Dosyaya Eklenen Son 20 Evrak" or any other UYAP folder).
   */
  function needsAllDocsFolder(items, caseInfo, settings = {}) {
    for (const item of items || []) {
      if (!item) continue;
      const loc = describeLocation(item, caseInfo, settings);
      if (loc.folders.length === 0 || !isAllDocsFolderName(loc.folders[0])) return true;
    }
    return false;
  }

  /**
   * numberPart: the global no when known at planning, "nosuz" when it can never be known for this
   * name, GLOBAL_NO_PLACEHOLDER when it is read from the name UYAP gives the saved file.
   */
  function describeDocument(label, meta, loc, numberPart) {
    return {
      ymd: compactDateOf(label, meta) || 'tarihsiz',
      evrakNo: numberPart || GLOBAL_NO_PLACEHOLDER,
      typeSlug:
        slugifyTr(loc.typeFolder, MAX_TYPE_SLUG) ||
        slugifyTr(meta && meta.turu, MAX_TYPE_SLUG) ||
        slugifyTr(stripDateFromLabel(label), MAX_TYPE_SLUG) ||
        'evrak',
      esasNo: (loc.esas && loc.esas.no) || NO_ESAS,
      esasTypeSlug: loc.esas ? slugifyTr(loc.esas.type, 32) : ''
    };
  }

  /**
   * Document name without the parts a parent folder already carries:
   * YYYYMMDD[-<esasno><esasturu>]-<evrakno>[-<evrakturu>]
   */
  function buildDocumentBase(info, typeSlug, { withEsas = true, withType = true } = {}) {
    const parts = [info.ymd];
    if (withEsas) {
      parts.push(`${info.esasNo}${info.esasTypeSlug || ''}`);
    }
    parts.push(info.evrakNo);
    if (withType) parts.push(typeSlug);
    return parts.join('-');
  }

  const joinName = (base, suffix) => (base ? `${base}-${suffix}` : suffix);

  function toSlugMap(value) {
    if (!value) return new Map();
    if (value instanceof Map) return value;
    return new Map(Object.entries(value).filter(([k, v]) => typeof k === 'string' && typeof v === 'string' && v));
  }

  /**
   * Creates a planner that assigns each item a relative stem (path without extension) in tree order.
   * One planner is used per run, so names (including "-2" for collisions) are deterministic and the
   * download run and the folder-sync manifest produce identical paths.
   *
   * options.keepAllDocsFolder  uyapTree only: keep the "Tüm Evraklar" level (see needsAllDocsFolder)
   * options.caseFolderName     case folder name chosen by the user for long paths
   * options.typeSlugMap        shortened document types chosen by the user for long paths
   */
  function createPathPlanner(caseInfo, settings = {}, options = {}) {
    const structure = normalizeFolderStructure(settings.folderStructure);
    const attachmentLayout = normalizeAttachmentLayout(settings.attachmentLayout);
    const rootFolder = formatRootFolderName(settings.rootFolderName);
    const caseFolder = options.caseFolderName
      ? sanitizeSegment(options.caseFolderName, MAX_FOLDER_SEGMENT, formatCaseFolderName(caseInfo))
      : formatCaseFolderName(caseInfo);
    const keepAllDocsFolder = options.keepAllDocsFolder !== false;
    const slugMap = toSlugMap(options.typeSlugMap);
    const usedNames = new Set();
    const groups = new Map();
    const measures = [];

    const key = (dirParts, name) => `${dirParts.join('/')}//${name}`.toLocaleLowerCase('tr-TR');
    const seg = (name) => sanitizeSegment(name, MAX_FOLDER_SEGMENT, 'Klasor');

    function allocate(dirParts, base) {
      // A name holding the global no of a document is unique once the number is put in; only a
      // name without any number can clash with another one.
      if (hasGlobalNoPlaceholder(base)) {
        usedNames.add(key(dirParts, base));
        return base;
      }
      let candidate = base;
      let n = 1;
      while (usedNames.has(key(dirParts, candidate))) {
        n += 1;
        candidate = `${base}-${n}`;
      }
      usedNames.add(key(dirParts, candidate));
      return candidate;
    }

    /** Folders below the case folder. */
    function innerFolders(loc) {
      if (loc.kind === 'recent') return loc.folders;
      if (structure === FOLDER_STRUCTURES.UYAP_TREE) {
        if (!keepAllDocsFolder && loc.folders.length > 0 && isAllDocsFolderName(loc.folders[0])) {
          return loc.folders.slice(1);
        }
        return loc.folders;
      }
      if (loc.kind === 'recentOnly') {
        return structure === FOLDER_STRUCTURES.BY_ESAS ? [OTHER_DOCS_FOLDER] : [];
      }
      if (structure === FOLDER_STRUCTURES.BY_ESAS) {
        return [loc.esas ? loc.esas.folderName : NO_ESAS];
      }
      return [];
    }

    /** Which parts of the document name a parent folder already carries. */
    function carriedByFolders(loc) {
      const inTree = loc.kind === 'tree';
      return {
        esas: inTree && Boolean(loc.esas) && (structure === FOLDER_STRUCTURES.UYAP_TREE || structure === FOLDER_STRUCTURES.BY_ESAS),
        type: inTree && Boolean(loc.typeFolder) && structure === FOLDER_STRUCTURES.UYAP_TREE
      };
    }

    /**
     * Room the names of a group need after its own name: "-anaevrak", or for its attachments
     * "-ek-001-<global no>" (in a document folder "/anaevrak", "/ek-001-<global no>", "/evrak").
     */
    function suffixReserve(hasAttachments, childCount, ownFolder) {
      if (!hasAttachments) return ownFolder ? '/evrak'.length : 0;
      const indexLen = Math.max(3, String(Math.max(1, Number(childCount) || 1)).length);
      return Math.max('-anaevrak'.length, '-ek-'.length + indexLen + 1 + GLOBAL_NO_LENGTH);
    }

    function openGroup(ref, label, meta, loc, hasAttachments, globalNo, childCount, numberFromFile = false) {
      const dirParts = [rootFolder, caseFolder, ...innerFolders(loc).map(seg)];
      const ownFolder =
        attachmentLayout === ATTACHMENT_LAYOUTS.PER_DOCUMENT ||
        (attachmentLayout === ATTACHMENT_LAYOUTS.WITH_ATTACHMENTS && hasAttachments);
      // A main document with attachments: its number must be in the name before its attachments
      // are saved, so only the number known from the tree is used ("nosuz" without one). Without
      // attachments the number is read from the name UYAP gives the saved file. So it is for a
      // document whose attachments UYAP announces but does not show: nothing else is saved with it.
      const numberPart = hasAttachments && !numberFromFile ? (normalizeGlobalNo(globalNo) || NO_NUMBER) : GLOBAL_NO_PLACEHOLDER;
      const info = describeDocument(label, meta, loc, numberPart);
      const fullSlug = info.typeSlug;
      const typeSlug = slugMap.get(fullSlug) || fullSlug;

      // Every piece of information appears once in the path: the name leaves out what the parent
      // folders carry; inside a document's own folder the files carry only "anaevrak" / "ek-001".
      const carried = carriedByFolders(loc);
      const own = allocate(dirParts, buildDocumentBase(info, typeSlug, { withEsas: !carried.esas, withType: !carried.type }));
      const group = ownFolder
        ? { dir: [...dirParts, own], base: '', hasAttachments }
        : { dir: dirParts, base: own, hasAttachments };
      if (ref) groups.set(ref, group);

      // Length of the longest path of this group, split into the parts a user decision can change.
      const slugCount = carried.type ? 0 : 1;
      const total =
        dirParts.join('/').length + 1 + own.length + suffixReserve(hasAttachments, childCount, ownFolder) +
        (hasGlobalNoPlaceholder(own) ? 0 : COLLISION_RESERVE) + EXTENSION_RESERVE;
      measures.push({ fullSlug, slugLen: typeSlug.length, slugCount, total });
      return group;
    }

    function plan(item) {
      if (!item) return '';
      if (!item.isAttachment) {
        const listed = Number(item.childCount) > 0;
        // Named as a document with attachments also when they are not (yet) listed, so that the name
        // is the same before and after "Ekleri Göster" is opened.
        const hasAttachments = listed || Boolean(attachmentGapOf(item));
        const loc = describeLocation(item, caseInfo, settings);
        const group = openGroup(item.ref || '', item.label, item.meta || {}, loc, hasAttachments, item.globalNo, item.childCount, !listed);
        const name = hasAttachments ? joinName(group.base, 'anaevrak') : (group.base || 'evrak');
        usedNames.add(key(group.dir, name));
        return [...group.dir, name].join('/');
      }

      let group = item.parentRef ? groups.get(item.parentRef) : null;
      if (!group) {
        const parentItem = {
          label: item.parentLabel || 'Ana Evrak',
          meta: item.parentMeta || {},
          folderSegments: item.folderSegments,
          inRecentFolder: item.inRecentFolder,
          matchedEsas: item.matchedEsas
        };
        const loc = describeLocation(parentItem, caseInfo, settings);
        group = openGroup(item.parentRef || '', parentItem.label, parentItem.meta, loc, true, item.parentGlobalNo, item.attachmentSiblingCount);
      }
      const idx = Math.max(1, Number(item.attachmentIndex) || 1);
      const name = allocate(group.dir, `${joinName(group.base, `ek-${String(idx).padStart(3, '0')}`)}-${GLOBAL_NO_PLACEHOLDER}`);
      return [...group.dir, name].join('/');
    }

    return {
      structure,
      attachmentLayout,
      rootFolder,
      caseFolder,
      keepAllDocsFolder,
      plan,
      measures: () => measures.slice()
    };
  }

  /* ------------------------------------------------------------------------------------------------
   * Long paths
   *
   * Before anything is downloaded, every path is computed. When a path would exceed the limit the
   * user chooses how it is shortened:
   *   caseFolder  a shorter case folder name, entered by the user (maximum length is shown)
   *   equalize    the longest document types are cut to one common length, as far as needed
   *   uniform     every document type is cut by the same number of characters
   *   combined    a shorter case folder name entered by the user, and then the longest types cut
   *               to a common length as far as still needed (for paths no single way can fix)
   * A shortened type is identical in every file of that type, and two types never end up with the
   * same short form. Folders other than the case folder are never shortened.
   * ---------------------------------------------------------------------------------------------- */

  const SHORTENING_MODES = Object.freeze({
    CASE_FOLDER: 'caseFolder',
    EQUALIZE: 'equalize',
    UNIFORM: 'uniform',
    // a shorter case folder name AND, as far as still needed, the longest types to a common length
    COMBINED: 'combined'
  });
  // Shortest case folder name assumed when checking whether the combined way can work at all.
  const MIN_COMBINED_CASE_FOLDER = 10;

  /** Makes every shortened type unique; a clash gets a number at its end ("ihzarmuz2"). */
  function resolveSlugClashes(fullSlugs, map) {
    const result = new Map();
    const taken = new Set();
    for (const full of fullSlugs) {
      if (!map.has(full)) taken.add(full);
    }
    for (const full of fullSlugs) {
      const short = map.get(full);
      if (!short) continue;
      let candidate = short;
      let n = 1;
      while (taken.has(candidate)) {
        n += 1;
        const suffix = String(n);
        candidate = `${short.slice(0, Math.max(1, short.length - suffix.length))}${suffix}`;
      }
      taken.add(candidate);
      result.set(full, candidate);
    }
    return result;
  }

  /**
   * Computes, from the planner measures (full type slugs, no decision applied), whether shortening
   * is needed and what each way of shortening would produce.
   */
  function analyzePathLengths(measures, caseFolderName, limit = MAX_RELATIVE_PATH) {
    const list = Array.isArray(measures) ? measures : [];
    let worst = 0;
    let longest = 0;
    let overflowCount = 0;
    const maxSlugByType = new Map();
    const lenByType = new Map();
    let typesCannotHelp = false;
    for (const m of list) {
      longest = Math.max(longest, m.total);
      if (m.total > limit) {
        overflowCount += 1;
        worst = Math.max(worst, m.total - limit);
      }
      if (m.slugCount === 0) {
        // the type is carried by a UYAP folder only: shortening types cannot shorten this path
        if (m.total > limit) typesCannotHelp = true;
        continue;
      }
      const fixed = m.total - m.slugCount * m.slugLen;
      const maxSlug = Math.floor((limit - fixed) / m.slugCount);
      maxSlugByType.set(m.fullSlug, Math.min(maxSlugByType.has(m.fullSlug) ? maxSlugByType.get(m.fullSlug) : Infinity, maxSlug));
      lenByType.set(m.fullSlug, m.slugLen);
    }

    const report = { needed: overflowCount > 0, limit, longest, overflowCount, typesInFoldersOnly: typesCannotHelp, options: {} };
    if (!report.needed) return report;

    const caseLen = Array.from(String(caseFolderName || '')).length;
    const maxCaseFolderLength = caseLen - worst;
    report.options[SHORTENING_MODES.CASE_FOLDER] = {
      feasible: maxCaseFolderLength >= 3,
      maxLength: Math.max(0, maxCaseFolderLength),
      currentLength: caseLen
    };

    const types = Array.from(lenByType.keys()).sort();
    const needing = types.filter((t) => lenByType.get(t) > maxSlugByType.get(t));
    const feasibleTypes = !typesCannotHelp && needing.every((t) => maxSlugByType.get(t) >= MIN_TYPE_SLUG);

    // equalize: one common maximum length for the longest types
    const cap = needing.length ? Math.min(...needing.map((t) => maxSlugByType.get(t))) : Infinity;
    const eqRaw = new Map();
    for (const t of types) {
      if (cap >= MIN_TYPE_SLUG && lenByType.get(t) > cap) eqRaw.set(t, t.slice(0, cap));
    }
    const eqMap = resolveSlugClashes(types, eqRaw);

    // uniform: every type cut by the same number of characters
    const cut = needing.length ? Math.max(...needing.map((t) => lenByType.get(t) - maxSlugByType.get(t))) : 0;
    const unRaw = new Map();
    for (const t of types) {
      const len = lenByType.get(t);
      const next = Math.max(len - cut, Math.min(len, MIN_TYPE_SLUG));
      if (next < len) unRaw.set(t, t.slice(0, next));
    }
    const unMap = resolveSlugClashes(types, unRaw);

    const typesFeasible = feasibleTypes && needing.length > 0;
    const describe = (map) => (typesFeasible ? Array.from(map.entries()).map(([from, to]) => ({ from, to })) : []);
    report.options[SHORTENING_MODES.EQUALIZE] = {
      feasible: typesFeasible,
      maxTypeLength: typesFeasible ? cap : 0,
      changes: describe(eqMap)
    };
    report.options[SHORTENING_MODES.UNIFORM] = {
      feasible: typesFeasible,
      cutBy: typesFeasible ? cut : 0,
      changes: describe(unMap)
    };
    report.anyFeasible = report.options[SHORTENING_MODES.CASE_FOLDER].feasible || typesFeasible;
    return report;
  }

  /** Planner options that apply a stored or newly made user decision. */
  function decisionToPlannerOptions(decision) {
    if (!decision || typeof decision !== 'object') return {};
    if (decision.mode === SHORTENING_MODES.CASE_FOLDER && decision.caseFolderName) {
      return { caseFolderName: decision.caseFolderName };
    }
    if ((decision.mode === SHORTENING_MODES.EQUALIZE || decision.mode === SHORTENING_MODES.UNIFORM) && decision.typeSlugMap) {
      return { typeSlugMap: decision.typeSlugMap };
    }
    if (decision.mode === SHORTENING_MODES.COMBINED && decision.caseFolderName) {
      return { caseFolderName: decision.caseFolderName, typeSlugMap: decision.typeSlugMap || null };
    }
    return {};
  }

  /**
   * Turns the user's choice into a decision that can be stored with the case:
   * { mode, caseFolderName? , typeSlugMap? }. Returns null when the choice is not usable.
   */
  function buildShorteningDecision(report, choice) {
    if (!report || !report.needed || !choice) return null;
    const opt = report.options[choice.mode];
    if (!opt || !opt.feasible) return null;
    if (choice.mode === SHORTENING_MODES.CASE_FOLDER || choice.mode === SHORTENING_MODES.COMBINED) {
      const name = sanitizeSegment(choice.caseFolderName || '', MAX_FOLDER_SEGMENT, '');
      if (!name || Array.from(name).length > opt.maxLength) return null;
      // combined: the type part is computed for this name by completeCombinedDecision
      return { mode: choice.mode, caseFolderName: name };
    }
    const typeSlugMap = {};
    for (const { from, to } of opt.changes) typeSlugMap[from] = to;
    return { mode: choice.mode, typeSlugMap };
  }

  /**
   * combined: plans with the case folder name the user entered and, when paths are still too long,
   * adds the "longest types to a common length" shortening computed for that name. Returns the
   * complete decision, or null when even that is not enough.
   */
  function completeCombinedDecision(items, caseInfo, settings, decision) {
    if (!decision || decision.mode !== SHORTENING_MODES.COMBINED || !decision.caseFolderName) return null;
    const list = Array.isArray(items) ? items : [];
    annotateRecentEsas(list);
    const planner = createPathPlanner(caseInfo, settings, {
      keepAllDocsFolder: needsAllDocsFolder(list, caseInfo, settings),
      caseFolderName: decision.caseFolderName
    });
    for (const item of list) planner.plan(item);
    const measures = planner.measures();
    if (!exceedsLimit(measures)) return { mode: decision.mode, caseFolderName: decision.caseFolderName };
    const report = analyzePathLengths(measures, planner.caseFolder);
    const eq = report.options[SHORTENING_MODES.EQUALIZE];
    if (!eq.feasible) return null;
    const typeSlugMap = {};
    for (const { from, to } of eq.changes) typeSlugMap[from] = to;
    return { mode: decision.mode, caseFolderName: decision.caseFolderName, typeSlugMap };
  }

  /**
   * Attachments UYAP announces for a main document but that are not (all) in the list:
   *   'notRead'   the portal did not open them ("Ekleri Göster" stayed unanswered)
   *   'notShown'  the portal answered that the document has no attachment that can be shown
   *   'fewer'     the portal listed fewer attachments than it announces
   *   ''          none of these
   */
  function attachmentGapOf(item) {
    if (!item || item.isAttachment) return '';
    if (Number(item.pendingAttachments) > 0) return 'notRead';
    const listed = Number(item.childCount) || 0;
    if (listed === 0 && (item.attachmentsNotShown || Number(item.announcedAttachments) > 0)) return 'notShown';
    if (Number(item.announcedAttachments) > listed) return 'fewer';
    return '';
  }

  /**
   * How many attachments UYAP announces but does not show, and for how many documents:
   * { attachments, documents }. Attachments that were only not opened ('notRead') are left out.
   */
  function attachmentsNotShown(items) {
    const out = { attachments: 0, documents: 0 };
    for (const item of items || []) {
      const gap = attachmentGapOf(item);
      if (gap !== 'notShown' && gap !== 'fewer') continue;
      out.documents += 1;
      out.attachments += Math.max(1, (Number(item.announcedAttachments) || 0) - (Number(item.childCount) || 0));
    }
    return out;
  }

  function exceedsLimit(measures, limit = MAX_RELATIVE_PATH) {
    return (measures || []).some((m) => m.total > limit);
  }

  /**
   * Plans every item of a run at once. The esas of the "Son 20 Evrak" entries is resolved first and
   * the "Tüm Evraklar" level is decided from the whole list.
   *  - decision given and the paths fit     -> { stems, planner, decisionUsed: true }
   *  - no decision needed                   -> { stems, planner, decisionUsed: false }
   *  - paths too long, no usable decision   -> { needsDecision: true, report }
   */
  function planItems(items, caseInfo, settings = {}, decision = null) {
    const list = Array.isArray(items) ? items : [];
    annotateRecentEsas(list);
    const keepAllDocsFolder = needsAllDocsFolder(list, caseInfo, settings);
    const run = (extra) => {
      const planner = createPathPlanner(caseInfo, settings, { keepAllDocsFolder, ...extra });
      const stems = list.map((item) => planner.plan(item));
      return { planner, stems };
    };

    if (decision) {
      const withDecision = run(decisionToPlannerOptions(decision));
      if (!exceedsLimit(withDecision.planner.measures())) {
        return { ...withDecision, decisionUsed: true };
      }
    }
    const plain = run({});
    const measures = plain.planner.measures();
    if (!exceedsLimit(measures)) {
      return { ...plain, decisionUsed: false };
    }
    const report = analyzePathLengths(measures, plain.planner.caseFolder);
    report.caseFolderName = plain.planner.caseFolder;

    // combined: is there a case folder name (at least MIN_COMBINED_CASE_FOLDER long) with which
    // shortening the types is enough?
    const shortest = run({ caseFolderName: 'x'.repeat(MIN_COMBINED_CASE_FOLDER) }).planner.measures();
    const probe = analyzePathLengths(shortest, 'x'.repeat(MIN_COMBINED_CASE_FOLDER));
    const caseLen = report.options[SHORTENING_MODES.CASE_FOLDER].currentLength;
    report.options[SHORTENING_MODES.COMBINED] = {
      feasible: caseLen > MIN_COMBINED_CASE_FOLDER && (!probe.needed || probe.options[SHORTENING_MODES.EQUALIZE].feasible),
      minLength: MIN_COMBINED_CASE_FOLDER,
      maxLength: caseLen - 1
    };
    report.anyFeasible = report.anyFeasible || report.options[SHORTENING_MODES.COMBINED].feasible;
    return { needsDecision: true, report };
  }

  /**
   * Decides which entries of "Dosyaya Eklenen Son 20 Evrak" must be kept because they are not
   * listed under "Tüm Evraklar". A main document is considered present when either its evrak_id
   * or its identity (date, Birim Evrak No, type) matches a document found in the real folders;
   * identical identities are counted, so two distinct documents with the same identity are never
   * mistaken for one. Attachments follow their main document.
   *
   * @param {Array} recentItems items collected from the recent folder, in tree order
   * @param {{evrakIds:Set<string>, identityCounts:Map<string,number>}} realIndex
   */
  function selectRecentOnlyItems(recentItems, realIndex) {
    const evrakIds = (realIndex && realIndex.evrakIds) || new Set();
    const remaining = new Map((realIndex && realIndex.identityCounts) || []);
    const skippedRefs = new Set();
    const kept = [];
    let skipped = 0;

    const consume = (k) => {
      const n = remaining.get(k) || 0;
      if (n > 0) {
        remaining.set(k, n - 1);
        return true;
      }
      return false;
    };

    for (const item of recentItems || []) {
      if (!item.isAttachment) {
        const identity = buildEvrakIdentityKey(item.label, item.meta);
        const byId = Boolean(item.inMemoryEvrakId && evrakIds.has(item.inMemoryEvrakId));
        const byIdentity = consume(identity);
        if (byId || byIdentity) {
          if (item.ref) skippedRefs.add(item.ref);
          skipped += 1;
          continue;
        }
        kept.push(item);
        continue;
      }
      if ((item.parentRef && skippedRefs.has(item.parentRef)) ||
          (item.inMemoryEvrakId && evrakIds.has(item.inMemoryEvrakId))) {
        skipped += 1;
        continue;
      }
      kept.push(item);
    }
    return { kept, skipped };
  }

  /** Builds the lookup used by selectRecentOnlyItems from items found outside the recent folder. */
  function createRealFolderIndex() {
    const index = { evrakIds: new Set(), identityCounts: new Map() };
    index.add = (item) => {
      if (!item || item.inRecentFolder) return;
      if (item.inMemoryEvrakId) index.evrakIds.add(item.inMemoryEvrakId);
      if (!item.isAttachment) {
        const k = buildEvrakIdentityKey(item.label, item.meta);
        index.identityCounts.set(k, (index.identityCounts.get(k) || 0) + 1);
      }
    };
    return index;
  }

  /**
   * Determines the extension of a saved document from what UYAP sent. The extension of the server's
   * file name is kept. A name without an extension gives none here, whatever the content type says
   * (the content type alone is not trusted for it): such a file is examined before it is saved and
   * gets an extension only when its content states its type (see needsContentTypeCheck and
   * file-type.js → resolveContentExtension). The content type is used only when no server file name
   * is known at all (direct-download fallback).
   */
  function resolveSafeExtension(originalFilename, mimeType) {
    const base = typeof originalFilename === 'string' ? originalFilename.split(/[\\/]/).pop() || '' : '';
    if (base) {
      const dotIdx = base.lastIndexOf('.');
      if (dotIdx > 0 && dotIdx < base.length - 1) {
        const rawExt = base.slice(dotIdx + 1).trim().toLowerCase();
        if (KNOWN_EXTENSIONS.has(rawExt)) {
          return `.${rawExt}`;
        }
        if (/^[a-z0-9]{2,5}$/.test(rawExt) && rawExt !== 'tmp' && rawExt !== 'crdownload') {
          return `.${rawExt}`;
        }
      }
      return '';
    }

    if (mimeType && typeof mimeType === 'string') {
      const cleanMime = mimeType.split(';')[0].trim().toLowerCase();
      if (MIME_TO_EXTENSION[cleanMime]) {
        return MIME_TO_EXTENSION[cleanMime];
      }
    }
    return '';
  }

  /** True when the name UYAP sent gives no extension: the file's content is examined before saving. */
  function needsContentTypeCheck(originalFilename, mimeType) {
    return resolveSafeExtension(originalFilename, mimeType) === '';
  }

  /**
   * Path of a saved document: the planned stem with the global no and the extension UYAP sent (both
   * read from the name UYAP gives the file; a missing number becomes "nosuz"). contentExt (without
   * the dot) is the extension found in the content of a file UYAP sent without one; it is used only
   * in that case. Without either the file is saved without an extension.
   * options.keepGlobalNo leaves the place of the global no as it is (to compare a folder with the
   * planned names, see folder-sync.js).
   */
  function finalizeRelativeFilename(plannedStem, originalFilename, mimeType, contentExt = '', options = {}) {
    let ext = resolveSafeExtension(originalFilename, mimeType);
    if (!ext && contentExt && /^[a-z0-9]{1,5}$/i.test(String(contentExt))) ext = `.${String(contentExt).toLowerCase()}`;
    const stem = options && options.keepGlobalNo
      ? String(plannedStem || '')
      : resolveGlobalNoPlaceholder(plannedStem, globalNoFromServerName(originalFilename));
    const cleanStem = String(stem || 'UYAP_Evraklar/Evrak')
      .split('/')
      .map((part, idx, arr) => sanitizeSegment(
        part,
        idx === arr.length - 1 ? MAX_LEAF_SEGMENT : MAX_FOLDER_SEGMENT,
        idx === arr.length - 1 ? 'Evrak' : 'Klasor'
      ))
      .join('/');
    return `${cleanStem}${ext}`;
  }

  /**
   * What the case index (dizin.html, dizin.csv) and the integrity report show for each scanned item,
   * in tree order. Only what UYAP shows in the tree is used; the session-bound evrak_id is left out.
   * Each record:
   *   key, parentKey        positions in the list (an attachment points at its main document)
   *   stem                  planned path without extension (root folder and case folder included)
   *   label                 name shown in UYAP, without the trailing date
   *   date                  YYYY-MM-DD, or '' when UYAP shows none
   *   type, evrakNo, esas   document type, "Birim Evrak No", esas folder name ("2024/999 (Hukuk …)")
   *   globalNo              global evrak no when the tree tells it (a main document with
   *                         attachments) or when the document was downloaded in this session
   *                         (item.savedGlobalNo, read from UYAP's "evrak_<no>" name), otherwise ''
   *                         (it is then read from the saved file's name)
   *   folders               UYAP folders below the case folder ("Tüm Evraklar › …")
   *   isAttachment, attachmentIndex, parentLabel
   * @param {Array} items scanned and planned items (plannedStem set)
   */
  function describeIndexDocuments(items, caseInfo, settings = {}) {
    const list = Array.isArray(items) ? items : [];
    const keyByRef = new Map();
    list.forEach((item, i) => {
      if (item && item.ref && !item.isAttachment) keyByRef.set(item.ref, i);
    });
    return list.map((item, i) => {
      const meta = item.meta || {};
      const loc = describeLocation(item, caseInfo, settings);
      const parentKey = item.isAttachment && item.parentRef && keyByRef.has(item.parentRef) ? keyByRef.get(item.parentRef) : -1;
      const dateSource = item.isAttachment && !compactDateOf(item.label, meta) ? item.parentMeta || {} : meta;
      const dateLabel = item.isAttachment && dateSource !== meta ? item.parentLabel : item.label;
      return {
        key: i,
        parentKey,
        stem: String(item.plannedStem || ''),
        label: stripDateFromLabel(decodeBasicEntities(item.label || '')),
        date:
          normalizeTurkishDateToIso(dateSource.onayTarihi) ||
          normalizeTurkishDateToIso(dateSource.sistemTarihi) ||
          normalizeTurkishDateToIso(dateLabel) ||
          '',
        type: String(meta.turu || loc.typeFolder || '').trim(),
        evrakNo: String(meta.birimEvrakNo || '').trim(),
        globalNo: item.isAttachment ? '' : normalizeGlobalNo(item.globalNo || item.savedGlobalNo),
        esas: loc.esas ? loc.esas.folderName : '',
        folders: loc.folders.join(' › '),
        isAttachment: Boolean(item.isAttachment),
        attachmentIndex: Number(item.attachmentIndex) || 0,
        attachmentGap: attachmentGapOf(item),
        parentLabel: item.isAttachment ? stripDateFromLabel(decodeBasicEntities(item.parentLabel || '')) : ''
      };
    });
  }

  /**
   * The names and dates a row of the tree can be known by — with the date in its label and with those of its
   * tooltip: rows that share one of them cannot be told apart by it.
   */
  function rowNameKeys(item) {
    const meta = (item && item.meta) || {};
    const told = [meta.onayTarihi, meta.sistemTarihi].map((d) => normalizeTurkishDateToIso(d)).filter(Boolean);
    const dates = [...new Set([normalizeTurkishDateToIso(item && item.label) || '', ...told])];
    const name = stripDateFromLabel(decodeBasicEntities((item && item.label) || '')).normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR');
    // An attachment's own row shows no date: “Ek 1” of any main document looks the same
    return item && item.isAttachment ? [`ek|${name}`] : dates.map((d) => `${name}|${d}`);
  }

  /**
   * Whether the document UYAP sent under the global evrak no `no` is surely this row's own, when it was
   * asked through the click menu (which can stay on another row of the same name and date). It is when the
   * tree tells this row's number and it is that one; or when no other row of the case shows the same name
   * and date, and none is known to have that number. An attachment is told only when every attachment of the
   * case is in the list. items: every row of the case.
   */
  function isSurelyRowsOwn(item, items, no) {
    const sent = normalizeGlobalNo(no);
    if (!item || !sent || !Array.isArray(items) || !items.includes(item)) return false;
    const told = item.isAttachment ? '' : normalizeGlobalNo(item.globalNo);
    if (told) return told === sent;
    if (item.isAttachment && items.some((x) => attachmentGapOf(x))) return false;
    const keys = new Set(rowNameKeys(item));
    return !items.some((x) => x && x !== item && (rowNameKeys(x).some((k) => keys.has(k))
      || normalizeGlobalNo((!x.isAttachment && x.globalNo) || x.savedGlobalNo) === sent));
  }

  const exported = {
    rowNameKeys,
    isSurelyRowsOwn,
    attachmentGapOf,
    attachmentsNotShown,
    FOLDER_STRUCTURES,
    ATTACHMENT_LAYOUTS,
    DEFAULT_FOLDER_STRUCTURE,
    DEFAULT_ATTACHMENT_LAYOUT,
    OTHER_DOCS_FOLDER,
    NO_ESAS,
    NO_NUMBER,
    GLOBAL_NO_PLACEHOLDER,
    GLOBAL_NO_LENGTH,
    MAX_RELATIVE_PATH,
    SHORTENING_MODES,
    decodeBasicEntities,
    normalizeTurkishDateToIso,
    sanitizeSegment,
    truncateReadable,
    formatCaseFolderName,
    formatRootFolderName,
    isRedundantCaseRootFolder,
    normalizeFolderStructure,
    normalizeAttachmentLayout,
    slugifyTr,
    stripFolderCount,
    isRecentDocsFolderName,
    isAllDocsFolderName,
    parseEsasFolderName,
    stripDateFromLabel,
    buildEvrakIdentityKey,
    describeLocation,
    describeIndexDocuments,
    annotateRecentEsas,
    needsAllDocsFolder,
    createPathPlanner,
    analyzePathLengths,
    buildShorteningDecision,
    completeCombinedDecision,
    planItems,
    createRealFolderIndex,
    selectRecentOnlyItems,
    normalizeGlobalNo,
    globalNoFromServerName,
    hasGlobalNoPlaceholder,
    resolveGlobalNoPlaceholder,
    resolveSafeExtension,
    needsContentTypeCheck,
    finalizeRelativeFilename
  };

  Object.assign(ns, exported);

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
