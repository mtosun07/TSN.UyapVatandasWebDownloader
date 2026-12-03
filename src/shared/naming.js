(function initUyapNaming(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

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

  function formatCaseFolderName(caseInfo) {
    if (!caseInfo || !caseInfo.title) {
      return 'Dava_Dosyasi';
    }
    // Example: "2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası"
    // Keep case number + court name concise
    const parts = String(caseInfo.title)
      .split(/\s+-\s+/)
      .map((p) => p.trim())
      .filter(Boolean);

    let concise = caseInfo.title;
    if (parts.length >= 2) {
      concise = `${parts[0]} - ${parts[1]}`;
    }
    return sanitizeSegment(concise, 48, 'Dava_Dosyasi');
  }

  function isRedundantCaseRootFolder(folderName, caseInfo) {
    if (!folderName || !caseInfo || !caseInfo.title) return false;
    const normFolder = sanitizeSegment(folderName, 100, '').toLocaleLowerCase('tr-TR');
    const normTitle = sanitizeSegment(caseInfo.title, 120, '').toLocaleLowerCase('tr-TR');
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

  /* ------------------------------------------------------------------------------------------------
   * Folder layout and file naming
   *
   * File names follow:  YYYYMMDD-<evrakno>-<evrakturu><sonek>.<uzantı>
   *   evrakno   Birim Evrak No from the tooltip, "nosuz" when absent
   *   evrakturu slug of the UYAP type folder (or tooltip "Türü", or the label without its date)
   *   sonek     "-anaevrak" for a main document that has attachments, "-ek-001" for attachments,
   *             nothing for a main document without attachments
   * In the single-folder layout the case information is inserted after the date:
   *   YYYYMMDD-<esasno>-<esasturu>-<evrakno>-<evrakturu><sonek>.<uzantı>
   * A name that is already taken in the same folder receives "-2", "-3" before the suffix, so
   * attachments always sort directly after their own main document.
   * ---------------------------------------------------------------------------------------------- */

  const FOLDER_LAYOUTS = Object.freeze({
    PER_DOCUMENT: 'perDocument',
    WITH_ATTACHMENTS: 'withAttachments',
    SIDE_BY_SIDE: 'sideBySide',
    SINGLE_FOLDER: 'singleFolder'
  });
  const DEFAULT_FOLDER_LAYOUT = FOLDER_LAYOUTS.SIDE_BY_SIDE;
  const OTHER_DOCS_FOLDER = 'Diğer Evraklar';
  const MAX_FOLDER_SEGMENT = 60;
  const MAX_RELATIVE_PATH = 230;
  const MAX_TYPE_SLUG = 48;
  const MIN_TYPE_SLUG = 8;

  function normalizeFolderLayout(value) {
    return Object.values(FOLDER_LAYOUTS).includes(value) ? value : DEFAULT_FOLDER_LAYOUT;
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
    return /son\s*\d+\s*evrak/i.test(String(name || ''));
  }

  /** UYAP shows the number of documents after a folder name: "Beyan Dilekçesi (10)". Not kept locally. */
  function stripFolderCount(name) {
    const text = String(name || '').replace(/\s+/g, ' ').trim();
    const stripped = text.replace(/\s*\(\s*\d+\s*\)$/, '').trim();
    return stripped || text;
  }

  function isAllDocsFolderName(name) {
    return /^t[üu]m\s+evraklar$/i.test(stripFolderCount(name));
  }

  /** "2024/999 (Hukuk Dava Dosyası)" -> { no: "2024-999", type: "Hukuk Dava Dosyası" } */
  function parseEsasFolderName(name) {
    const m = stripFolderCount(name).match(/^(\d{4})\s*[/-]\s*(\d+)\s*\((.+)\)$/);
    return m ? { no: `${m[1]}-${m[2]}`, type: m[3].trim() } : null;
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

  function evrakNoPart(meta) {
    const raw = String((meta && meta.birimEvrakNo) || '').trim();
    const cleaned = raw.replace(/[^0-9A-Za-z]+/g, '-').replace(/^-+|-+$/g, '');
    return cleaned || 'nosuz';
  }

  function caseNoDashed(caseInfo) {
    const raw = String((caseInfo && caseInfo.caseNo) || '');
    const m = raw.match(/(\d{4})\s*[/-]\s*(\d+)/);
    return m ? `${m[1]}-${m[2]}` : sanitizeSegment(raw, 20, '');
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
   * Maps the UYAP tree position of an item to local folders.
   *  - the case root node ("<Mahkeme> <Esas>") becomes the case folder itself
   *  - folder names lose the UYAP document count "(N)"
   *  - entries of "Dosyaya Eklenen Son 20 Evrak" that are kept go to "Diğer Evraklar"
   */
  function describeLocation(item, caseInfo, settings = {}) {
    const raw = (Array.isArray(item.folderSegments) ? item.folderSegments : [])
      .map((s) => String(s || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const segs = raw.slice();
    if (
      segs.length > 0 &&
      !parseEsasFolderName(segs[0]) &&
      !isAllDocsFolderName(segs[0]) &&
      !isRecentDocsFolderName(segs[0]) &&
      isRedundantCaseRootFolder(segs[0], caseInfo)
    ) {
      segs.shift();
    }

    const defaultEsas = {
      no: caseNoDashed(caseInfo),
      type: (caseInfo && caseInfo.caseType) || ''
    };

    const recentIdx = segs.findIndex(isRecentDocsFolderName);
    if (item.inRecentFolder || recentIdx >= 0) {
      const from = Math.max(0, recentIdx);
      const folders = settings.deduplicateRecentFolder === false
        ? segs.slice(from).map(stripFolderCount)
        : [OTHER_DOCS_FOLDER];
      return { folders, esas: defaultEsas, typeFolder: '' };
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
    return { folders, esas: esas || defaultEsas, typeFolder };
  }

  function describeDocument(label, meta, loc) {
    return {
      ymd: compactDateOf(label, meta) || 'tarihsiz',
      evrakNo: evrakNoPart(meta),
      typeSlug:
        slugifyTr(loc.typeFolder, MAX_TYPE_SLUG) ||
        slugifyTr(meta && meta.turu, MAX_TYPE_SLUG) ||
        slugifyTr(stripDateFromLabel(label), MAX_TYPE_SLUG) ||
        'evrak',
      esasNo: (loc.esas && loc.esas.no) || '',
      esasTypeSlug: slugifyTr(loc.esas && loc.esas.type, 32)
    };
  }

  function buildDocumentBase(info, singleFolder, typeSlugOverride) {
    const parts = [info.ymd];
    if (singleFolder) {
      parts.push(info.esasNo || 'esassiz');
      if (info.esasTypeSlug) parts.push(info.esasTypeSlug);
    }
    parts.push(info.evrakNo, typeSlugOverride || info.typeSlug);
    return parts.join('-');
  }

  /**
   * Creates a planner that assigns each item a relative stem (path without extension) in tree order.
   * One planner is used per run, so names (including "-2" for collisions) are deterministic and the
   * download run and the folder-sync manifest produce identical paths.
   */
  function createPathPlanner(caseInfo, settings = {}) {
    const layout = normalizeFolderLayout(settings.folderLayout);
    const singleFolder = layout === FOLDER_LAYOUTS.SINGLE_FOLDER;
    const rootFolder = sanitizeSegment(settings.rootFolderName || 'UYAP_Evraklar', 28, 'UYAP_Evraklar');
    const caseFolder = formatCaseFolderName(caseInfo);
    const usedNames = new Set();
    const groups = new Map();

    const key = (dirParts, name) => `${dirParts.join('/')}//${name}`.toLocaleLowerCase('tr-TR');

    function allocate(dirParts, base) {
      let candidate = base;
      let n = 1;
      while (usedNames.has(key(dirParts, candidate))) {
        n += 1;
        candidate = `${base}-${n}`;
      }
      usedNames.add(key(dirParts, candidate));
      return candidate;
    }

    function folderPartsFor(loc) {
      if (singleFolder) return [rootFolder, caseFolder];
      return [rootFolder, caseFolder, ...loc.folders.map((f) => sanitizeSegment(f, MAX_FOLDER_SEGMENT, 'Klasor'))];
    }

    function openGroup(ref, label, meta, loc, hasAttachments) {
      const dirParts = folderPartsFor(loc);
      const ownFolder =
        !singleFolder &&
        (layout === FOLDER_LAYOUTS.PER_DOCUMENT || (layout === FOLDER_LAYOUTS.WITH_ATTACHMENTS && hasAttachments));
      const info = describeDocument(label, meta, loc);

      // Long paths: the document type part of the name is shortened, folders are never dropped.
      const dirLen = dirParts.join('/').length;
      const reserve = 1 + '-anaevrak'.length + 3 + 10;
      let typeSlug = info.typeSlug;
      const lengthOf = (slug) => {
        const b = buildDocumentBase(info, singleFolder, slug).length;
        return dirLen + 1 + (ownFolder ? b + 1 : 0) + b + reserve;
      };
      while (lengthOf(typeSlug) > MAX_RELATIVE_PATH && typeSlug.length > MIN_TYPE_SLUG) {
        typeSlug = typeSlug.slice(0, -1);
      }

      const base = allocate(dirParts, buildDocumentBase(info, singleFolder, typeSlug));
      const group = { dir: ownFolder ? [...dirParts, base] : dirParts, base, hasAttachments };
      if (ref) groups.set(ref, group);
      return group;
    }

    function plan(item) {
      if (!item) return '';
      if (!item.isAttachment) {
        const hasAttachments = Number(item.childCount) > 0;
        const loc = describeLocation(item, caseInfo, settings);
        const group = openGroup(item.ref || '', item.label, item.meta || {}, loc, hasAttachments);
        const name = hasAttachments ? `${group.base}-anaevrak` : group.base;
        usedNames.add(key(group.dir, name));
        return [...group.dir, name].join('/');
      }

      let group = item.parentRef ? groups.get(item.parentRef) : null;
      if (!group) {
        const parentItem = {
          label: item.parentLabel || 'Ana Evrak',
          meta: item.parentMeta || {},
          folderSegments: item.folderSegments,
          inRecentFolder: item.inRecentFolder
        };
        const loc = describeLocation(parentItem, caseInfo, settings);
        group = openGroup(item.parentRef || '', parentItem.label, parentItem.meta, loc, true);
      }
      const idx = Math.max(1, Number(item.attachmentIndex) || 1);
      const name = allocate(group.dir, `${group.base}-ek-${String(idx).padStart(3, '0')}`);
      return [...group.dir, name].join('/');
    }

    return { layout, rootFolder, caseFolder, plan };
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

  /** Convenience wrapper: plans one item with the given planner (or a fresh one). */
  function buildPlannedRelativeStem(item, caseInfo, settings = {}, planner = null) {
    const p = planner && typeof planner.plan === 'function' ? planner : createPathPlanner(caseInfo, settings);
    return p.plan(item);
  }

  /**
   * Determines the extension of a saved document. The extension sent by UYAP is kept; a file that
   * UYAP sends without an extension is saved without one (no guessing from content). The MIME type
   * is used only when no server file name is known at all (direct-download fallback).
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

  function finalizeRelativeFilename(plannedStem, originalFilename, mimeType) {
    const ext = resolveSafeExtension(originalFilename, mimeType);
    const cleanStem = String(plannedStem || 'UYAP_Evraklar/Evrak')
      .split('/')
      .map((part, idx, arr) => sanitizeSegment(part, idx === arr.length - 1 ? 140 : 100, idx === arr.length - 1 ? 'Evrak' : 'Klasor'))
      .join('/');
    return `${cleanStem}${ext}`;
  }

  const exported = {
    FOLDER_LAYOUTS,
    DEFAULT_FOLDER_LAYOUT,
    OTHER_DOCS_FOLDER,
    decodeBasicEntities,
    normalizeTurkishDateToIso,
    sanitizeSegment,
    truncateReadable,
    formatCaseFolderName,
    isRedundantCaseRootFolder,
    normalizeFolderLayout,
    slugifyTr,
    stripFolderCount,
    isRecentDocsFolderName,
    isAllDocsFolderName,
    parseEsasFolderName,
    stripDateFromLabel,
    buildEvrakIdentityKey,
    describeLocation,
    createPathPlanner,
    createRealFolderIndex,
    selectRecentOnlyItems,
    buildPlannedRelativeStem,
    resolveSafeExtension,
    finalizeRelativeFilename
  };

  Object.assign(ns, exported);

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
