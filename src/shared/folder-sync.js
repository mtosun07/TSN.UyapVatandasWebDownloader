(function initUyapFolderSync(root) {
  'use strict';

  /**
   * Pure comparison logic between a folder on disk and the file list the downloader would produce
   * for the open case. No DOM, no chrome.* calls: unit-testable in Node.
   *
   * Input file paths are relative to the folder the user picked, '/' separated.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const { ERROR_PAGE, TREE } = (ns.portal && ns.portal.definitions) || require('../portal/definitions.js');

  const IGNORED_SYSTEM_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
  const PARTIAL_EXTENSIONS = /\.(crdownload|part|partial|tmp|download)$/i;
  const SUFFIX_REMAINDER = /^( \(\d+\))?(\.[a-z0-9]{1,6})?$/i;
  // Where a planned name holds the global evrak no that is read only when the file is saved
  // (naming.js GLOBAL_NO_PLACEHOLDER); on disk that place holds digits or "nosuz".
  const GLOBAL_NO_PLACEHOLDER = '{globalno}';
  const NO_NUMBER = 'nosuz';
  const COPY_SUFFIX = / \(\d+\)(\.[a-z0-9]{1,6})?$/i;

  function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** A path relative to the case folder as shown to the user: the unknown number is "…". */
  function displayRel(rel) {
    return String(rel || '').split(GLOBAL_NO_PLACEHOLDER).join('…');
  }

  /** Generated-file rules (generated-files.js); loaded before this file in pages, required in Node. */
  function generatedRules() {
    if (typeof ns.classifyGeneratedFile === 'function') return ns;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('./generated-files.js');
    }
    return null;
  }

  function normKey(text) {
    return String(text || '').normalize('NFC').toLocaleLowerCase('tr-TR');
  }

  function looseKey(text) {
    return normKey(text).replace(/[^\p{L}\p{N}]+/gu, '');
  }

  function splitPath(relPath) {
    const parts = String(relPath || '').split('/').filter(Boolean);
    const name = parts.pop() || '';
    return { dir: parts.join('/'), name, parts };
  }

  function stripExtension(name) {
    const m = String(name).match(/^(.*?)(\.[a-z0-9]{1,6})$/i);
    return m ? m[1] : String(name);
  }

  /**
   * Whether a path is in the folder of Kâtip's own records at the top of the folder read (folder-places.js
   * KATIP_FOLDER): the automatic backup and the logs kept inside the download location. No case folder.
   */
  function inKatipFolder(relPath) {
    return /^\/*_katip(\/|$)/i.test(String(relPath || ''));
  }

  function isIgnoredSystemFile(name) {
    const lower = String(name || '').toLowerCase();
    // ".crswap": what Chrome is writing at this moment for a file of the folder (gone when it is done)
    return IGNORED_SYSTEM_FILES.has(lower) || lower.startsWith('~$') || lower.endsWith('.crswap');
  }

  /**
   * Classifies a file on disk that cannot be a real case document.
   * Returns 'error_page' | 'empty' | 'partial' | ''.
   *  - UYAP's session-timeout page is recognised by its name (Hata.html) only. A small HTML file
   *    under a document's name is a document: genuine UYAP HTML documents can be a few hundred
   *    bytes (a KEP İletisi notice of 571 bytes has been seen), so size tells nothing.
   */
  function classifyBrokenFile(name, size) {
    const lower = String(name || '').toLowerCase();
    if (PARTIAL_EXTENSIONS.test(lower)) return 'partial';
    if (typeof size === 'number' && size === 0) return 'empty';
    const isHtml = /\.html?$/.test(lower);
    if (!isHtml) return '';
    if (ERROR_PAGE.SAVED_NAME.test(lower)) return 'error_page';
    return '';
  }

  function stemRelativeToCase(stem, finalize) {
    // Apply exactly the same per-segment sanitation the downloader applies before saving; the place
    // of the global evrak no is kept (it is matched as digits or "nosuz").
    let finalStem = String(stem || '');
    if (typeof finalize === 'function') {
      finalStem = finalize(finalStem, 'x.pdf', '', '', { keepGlobalNo: true }).replace(/\.pdf$/, '');
    }
    const parts = finalStem.split('/').filter(Boolean);
    // parts[0] = root folder (UYAP_Evraklar), parts[1] = case folder
    return parts.slice(2).join('/');
  }

  function buildExpectedIndex(manifest, finalize) {
    const byDir = new Map();
    const looseByDir = new Map();
    // Entries whose name holds the global evrak no: matched with a pattern on the whole path.
    const patterns = [];
    // The "Tüm Evraklar" folder as the planned names have it; '' when they leave it out (naming.js
    // needsAllDocsFolder).
    let allDocsFolder = '';
    for (const entry of manifest.entries || []) {
      const rel = stemRelativeToCase(entry.stem, finalize);
      if (!allDocsFolder && isInAllDocsFolder(rel)) allDocsFolder = rel.split('/')[0];
      if (rel.includes(GLOBAL_NO_PLACEHOLDER)) {
        const parts = normKey(rel).split(GLOBAL_NO_PLACEHOLDER).map(escapeRegExp);
        const body = parts.map((p, i) => (i === 0 ? p : `${i === 1 ? '(\\d+|nosuz)' : '(?:\\d+|nosuz)'}${p}`)).join('');
        patterns.push({ entry, rel, group: body, pattern: new RegExp(`^${body}( \\(\\d+\\))?(\\.[a-z0-9]{1,6})?$`, 'u') });
        continue;
      }
      const { dir, name } = splitPath(rel);
      const dirKey = normKey(dir);
      const rec = { entry, rel, base: name, baseKey: normKey(name) };
      if (!byDir.has(dirKey)) byDir.set(dirKey, []);
      byDir.get(dirKey).push(rec);

      const lk = `${looseKey(dir)}|${looseKey(name)}`;
      if (!looseByDir.has(lk)) looseByDir.set(lk, []);
      looseByDir.get(lk).push(rec);
    }
    return { byDir, looseByDir, patterns, allDocsFolder };
  }

  function isInAllDocsFolder(rel) {
    const parts = String(rel || '').split('/');
    return parts.length > 1 && TREE.ALL_DOCUMENTS_FOLDER.test(parts[0]);
  }

  /**
   * The same path with the "Tüm Evraklar" folder put in or left out, as the planned names have it.
   * That folder is made only while another one stands next to it, so files saved earlier may be in
   * the other place. '' when the path has the folder just as the planned names do.
   */
  function pathAtOtherLevel(index, rel) {
    if (isInAllDocsFolder(rel)) return index.allDocsFolder ? '' : rel.split('/').slice(1).join('/');
    return index.allDocsFolder ? `${index.allDocsFolder}/${rel}` : '';
  }

  /**
   * Entries a file may belong to: the entry whose planned name it carries exactly (alone), or else
   * every entry whose name holds the global evrak no and fits the file's name (with the number
   * found in it). Several entries can fit when documents differ only in that number. A file that
   * fits none where it stands is looked for with and without the "Tüm Evraklar" folder.
   */
  function matchFileCandidates(index, relPathFromCase) {
    const here = candidatesAt(index, relPathFromCase);
    if (here.length) return here;
    const other = pathAtOtherLevel(index, relPathFromCase);
    return other ? candidatesAt(index, other) : [];
  }

  function candidatesAt(index, relPathFromCase) {
    const exact = matchExactEntry(index, relPathFromCase);
    if (exact) return [exact];
    const key = normKey(relPathFromCase);
    const out = [];
    for (const rec of index.patterns || []) {
      const m = key.match(rec.pattern);
      if (m) out.push({ ...rec, globalNo: m[1] === NO_NUMBER ? '' : m[1] });
    }
    return out;
  }

  function matchFileToEntry(index, relPathFromCase) {
    const list = matchFileCandidates(index, relPathFromCase);
    return list.length > 0 ? list[0] : null;
  }

  function matchExactEntry(index, relPathFromCase) {
    const { dir, name } = splitPath(relPathFromCase);
    const nameKey = normKey(name);
    const candidates = index.byDir.get(normKey(dir)) || [];
    let best = null;
    for (const rec of candidates) {
      if (!nameKey.startsWith(rec.baseKey)) continue;
      const remainder = name.slice(rec.base.length);
      if (!SUFFIX_REMAINDER.test(remainder)) continue;
      if (!best || rec.base.length > best.base.length) best = rec;
    }
    if (best) return best;

    // Loose fallback (Chrome/OS may normalise punctuation or spacing differently).
    const stripped = stripExtension(name).replace(/ \(\d+\)$/, '');
    const loose = index.looseByDir.get(`${looseKey(dir)}|${looseKey(stripped)}`)
      || index.looseByDir.get(`${looseKey(dir)}|${looseKey(stripExtension(name))}`);
    return loose && loose.length > 0 ? loose[0] : null;
  }

  /**
   * @param {object} manifest   { caseTitle, caseFolderName, rootFolderName, entries:[{h, stem, label}] }
   * @param {Array}  allFiles   [{ path, size }] relative to the picked folder
   * @param {string} pickedName name of the folder the user picked
   * @param {Function} finalize optional finalizeRelativeFilename from naming.js
   */
  function analyzeFolderAgainstManifest(manifest, allFiles, pickedName, finalize = ns.finalizeRelativeFilename) {
    const files = allFiles.filter((f) => !inKatipFolder(f.path));
    const index = buildExpectedIndex(manifest, finalize);
    const caseFolderKey = normKey(manifest.caseFolderName);
    const pickedKey = normKey(pickedName);

    // Layout detection: user may pick the case folder itself or its parent (UYAP_Evraklar).
    let layout = 'case_folder';
    let effectiveFiles = files;
    if (pickedKey !== caseFolderKey) {
      const insideCase = files.filter((f) => normKey(splitPath(f.path).parts[0]) === caseFolderKey);
      if (insideCase.length > 0 && splitPath(insideCase[0].path).parts.length >= 1) {
        layout = 'parent_folder';
        effectiveFiles = insideCase.map((f) => ({
          ...f,
          path: String(f.path).split('/').slice(1).join('/')
        }));
      }
    }

    const result = {
      layout,
      folderNameMatches: layout === 'parent_folder' || pickedKey === caseFolderKey,
      expectedCount: (manifest.entries || []).length,
      scannedFileCount: effectiveFiles.length,
      ignoredFileCount: files.length - effectiveFiles.length,
      matchedHashes: [],
      matchedFileCount: 0,
      brokenFiles: [],
      duplicateFiles: [],
      foreignFiles: [],
      generatedFiles: [],
      // Documents on disk saved without an extension (before content-based typing, or because their
      // type could not be told). The sync page examines them and asks what to do.
      extensionlessFiles: [],
      matchedFiles: [],
      missingEntries: [],
      sameIdentityEntries: [],
      reasons: [],
      verdict: 'match'
    };

    // Matching is done per tree entry (not per identity hash), so two entries that happen to share
    // the same visible metadata are each required to have their own file.
    const firstFileByEntry = new Map();
    // Global evrak no found in the name of the file kept for an entry ('' for "nosuz").
    const globalNoByEntry = new Map();
    const knownNo = (entry) => String((entry && entry.g) || '').replace(/\D+/g, '');

    // Files the extension produced after a download (PDF copies, merged PDFs, index, report) are
    // neither originals nor foreign files: they are listed apart and never count as a document.
    const rules = generatedRules();
    const onDisk = new Set(effectiveFiles.map((f) => normKey(f.path)));
    const generatedCtx = {
      matchEntry: (rel) => {
        const rec = matchFileToEntry(index, rel);
        return rec ? rec.entry : null;
      },
      hasFile: (rel) => onDisk.has(normKey(rel))
    };

    // Files saved first (without a " (1)" copy suffix) are matched first, so a copy never takes the
    // place of the document it copies.
    // A file standing where the planned names have it comes before one with or without the
    // "Tüm Evraklar" folder. Files known only from a merged PDF's list (f.inMerged; their originals
    // were not kept) come last: a file in the folder always takes the place first. They are never
    // foreign or copies.
    const ordered = effectiveFiles
      .map((f, i) => ({ f, i, copy: COPY_SUFFIX.test(splitPath(f.path).name) ? 1 : 0, moved: pathAtOtherLevel(index, f.path) ? 1 : 0, listed: f.inMerged ? 1 : 0 }))
      .sort((a, b) => a.listed - b.listed || a.copy - b.copy || a.moved - b.moved || a.i - b.i)
      .map((x) => x.f);
    const listedCount = effectiveFiles.filter((f) => f.inMerged).length;
    result.scannedFileCount -= listedCount;
    result.inMergedCount = 0;

    /**
     * The entry a file is kept for, or { duplicateOf } when it repeats a file already kept. A file
     * with the same global evrak no as one already kept is a copy of it. An entry whose global evrak
     * no is known (entry.g: told by the tree, or read from the file saved for it in this session)
     * takes the file with that number; otherwise the first entry without a file and without another
     * known number takes it.
     */
    const assign = (candidates) => {
      if (!candidates[0].pattern) {
        const rec = candidates[0];
        return firstFileByEntry.has(rec.entry) ? { duplicateOf: rec } : { rec };
      }
      const no = candidates[0].globalNo;
      const sameNo = no ? candidates.find((c) => firstFileByEntry.has(c.entry) && globalNoByEntry.get(c.entry) === no) : null;
      if (sameNo) return { duplicateOf: sameNo };
      const known = no ? candidates.find((c) => knownNo(c.entry) === no) : null;
      if (known) return firstFileByEntry.has(known.entry) ? { duplicateOf: known } : { rec: known };
      const free = candidates.find((c) => !firstFileByEntry.has(c.entry) && !knownNo(c.entry))
        || candidates.find((c) => !firstFileByEntry.has(c.entry));
      return free ? { rec: free } : { duplicateOf: candidates[0] };
    };

    for (const f of ordered) {
      const { name } = splitPath(f.path);
      if (f.inMerged) {
        const candidates = matchFileCandidates(index, f.path);
        if (!candidates.length) continue;
        const chosen = assign(candidates);
        if (chosen.duplicateOf) continue;
        firstFileByEntry.set(chosen.rec.entry, f.path);
        if (chosen.rec.pattern) globalNoByEntry.set(chosen.rec.entry, chosen.rec.globalNo || '');
        result.matchedFileCount += 1;
        result.inMergedCount += 1;
        continue;
      }
      if (isIgnoredSystemFile(name)) {
        result.ignoredFileCount += 1;
        continue;
      }
      const generatedKind = rules ? rules.classifyGeneratedFile(f.path, generatedCtx) : '';
      if (generatedKind) {
        if (typeof f.size === 'number' && f.size === 0) {
          result.brokenFiles.push({ path: f.path, size: f.size, kind: 'empty', label: '', generated: generatedKind });
        } else {
          result.generatedFiles.push({ path: f.path, size: f.size, kind: generatedKind });
        }
        continue;
      }
      const broken = classifyBrokenFile(name, f.size);
      // Half and empty files are Kâtip's to remove only where a document of this case belongs; any other may be
      // of another program or the user's own, and is only listed. (UYAP's error page fits no document by nature.)
      const rec = broken ? matchFileToEntry(index, broken === 'partial' ? f.path.replace(PARTIAL_EXTENSIONS, '') : f.path) : null;
      if (broken && (rec || broken === 'error_page')) {
        result.brokenFiles.push({
          path: f.path,
          size: f.size,
          kind: broken,
          label: rec ? rec.entry.label : ''
        });
        continue;
      }
      const candidates = matchFileCandidates(index, f.path);
      if (candidates.length === 0) {
        result.foreignFiles.push({ path: f.path, size: f.size });
        continue;
      }
      const chosen = assign(candidates);
      if (chosen.duplicateOf) {
        const rec = chosen.duplicateOf;
        result.duplicateFiles.push({ path: f.path, size: f.size, label: rec.entry.label, original: firstFileByEntry.get(rec.entry) });
        continue;
      }
      firstFileByEntry.set(chosen.rec.entry, f.path);
      if (chosen.rec.pattern) globalNoByEntry.set(chosen.rec.entry, chosen.rec.globalNo || '');
      result.matchedFileCount += 1;
    }

    // An archive that only repeated the document's own files may have been left out on purpose: the
    // note written in its place ("<archive>-yineleme.txt") stands for it (only when no file of the
    // document itself is there).
    if (rules && rules.repeatNoteSource) {
      for (const g of result.generatedFiles) {
        if (g.kind !== rules.GENERATED_KINDS.REPEAT_NOTE) continue;
        const { dir, name } = splitPath(g.path);
        const source = rules.repeatNoteSource(name);
        const candidates = matchFileCandidates(index, dir ? `${dir}/${source}` : source);
        const free = candidates.find((c) => !firstFileByEntry.has(c.entry));
        if (!free) continue;
        firstFileByEntry.set(free.entry, g.path);
        if (free.pattern) globalNoByEntry.set(free.entry, free.globalNo || '');
        result.matchedFileCount += 1;
      }
    }

    result.matchedHashes = Array.from(firstFileByEntry.keys()).map((e) => e.h);
    // Entries that differ only in the global evrak no (same name and date) cannot be told apart by
    // their files' names. When such a group has fewer files than entries, the files found may belong
    // to any of its entries whose number is not known: these entries are "uncertain" (a download
    // tells which of them are really in the folder).
    result.uncertainHashes = [];
    const groups = new Map();
    for (const rec of index.patterns || []) {
      if (!groups.has(rec.group)) groups.set(rec.group, []);
      groups.get(rec.group).push(rec.entry);
    }
    for (const entries of groups.values()) {
      if (entries.length < 2) continue;
      if (entries.every((e) => firstFileByEntry.has(e))) continue;
      for (const e of entries) {
        if (!firstFileByEntry.has(e)) continue;
        if (knownNo(e) && globalNoByEntry.get(e) === knownNo(e)) continue;
        result.uncertainHashes.push(e.h);
      }
    }
    // The file found for each entry (index in manifest.entries), for the case index and the report.
    const fileByPath = new Map(effectiveFiles.map((f) => [f.path, f]));
    result.matchedFiles = [];
    (manifest.entries || []).forEach((entry, index) => {
      const path = firstFileByEntry.get(entry);
      if (!path) return;
      const file = fileByPath.get(path) || {};
      const match = { index, path, size: file.size, lastModified: file.lastModified };
      if (globalNoByEntry.has(entry)) match.globalNo = globalNoByEntry.get(entry);
      if (file.inMerged) {
        match.inMerged = file.inMerged;
        match.sha256 = file.sha256 || '';
      }
      if (file.diskPath) match.diskPath = file.diskPath;
      result.matchedFiles.push(match);
    });
    const typedCopies = new Set(
      result.generatedFiles
        .filter((g) => rules && g.kind === rules.GENERATED_KINDS.TYPED_COPY)
        .map((g) => normKey(stripExtension(g.path)))
    );
    const listedPaths = new Set(effectiveFiles.filter((f) => f.inMerged || f.diskPath).map((f) => f.path));
    for (const [entry, path] of firstFileByEntry.entries()) {
      if (listedPaths.has(path)) continue;
      if (stripExtension(splitPath(path).name) !== splitPath(path).name) continue;
      const file = effectiveFiles.find((f) => f.path === path);
      result.extensionlessFiles.push({
        path,
        size: file ? file.size : -1,
        label: entry.label,
        hasTypedCopy: typedCopies.has(normKey(path))
      });
    }
    for (const entry of manifest.entries || []) {
      const rel = displayRel(stemRelativeToCase(entry.stem, finalize));
      if (!firstFileByEntry.has(entry)) {
        result.missingEntries.push({ label: entry.label, rel });
      }
      if (entry.c > 0) {
        result.sameIdentityEntries.push({ label: entry.label, rel, occurrence: entry.c, onDisk: firstFileByEntry.has(entry) });
      }
    }

    if (!result.folderNameMatches) {
      result.reasons.push(
        `Seçilen klasörün adı (“${pickedName}”) bu dava dosyası için beklenen adla (“${manifest.caseFolderName}”) aynı değil.`
      );
    }
    if (result.foreignFiles.length > 0) {
      result.reasons.push(
        `Klasörde bu dava dosyasının evrak listesiyle eşleşmeyen ${result.foreignFiles.length} dosya var.`
      );
    }
    if (result.matchedFileCount === 0 && effectiveFiles.length > 0) {
      result.reasons.push('Klasördeki dosyaların hiçbiri bu dava dosyasının evraklarıyla eşleşmedi.');
    }
    if (result.reasons.length > 0) {
      result.verdict = 'mismatch';
    }
    return result;
  }

  const exported = {
    classifyBrokenFile,
    inKatipFolder,
    GLOBAL_NO_PLACEHOLDER,
    stemRelativeToCase,
    displayRel,
    matchFileToEntry,
    matchFileCandidates,
    buildExpectedIndex,
    analyzeFolderAgainstManifest
  };

  Object.assign(ns, exported);

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
