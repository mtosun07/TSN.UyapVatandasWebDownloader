(function initUyapFolderSync(root) {
  'use strict';

  /**
   * Pure comparison logic between a folder on disk and the file list the downloader would produce
   * for the open case. No DOM, no chrome.* calls: unit-testable in Node.
   *
   * Input file paths are relative to the folder the user picked, '/' separated.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const ERROR_HTML_MAX_BYTES = 1200;
  const IGNORED_SYSTEM_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
  const PARTIAL_EXTENSIONS = /\.(crdownload|part|partial|tmp|download)$/i;
  const SUFFIX_REMAINDER = /^( \(\d+\))?(\.[a-z0-9]{1,6})?$/i;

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

  function isIgnoredSystemFile(name) {
    const lower = String(name || '').toLowerCase();
    return IGNORED_SYSTEM_FILES.has(lower) || lower.startsWith('~$');
  }

  /**
   * Classifies a file on disk that cannot be a real case document.
   * Returns 'error_page' | 'empty' | 'partial' | ''.
   *  - UYAP's session-timeout page (Hata.html) is ~437 bytes; genuine UYAP HTML documents
   *    (KEP İletisi, Vekalet Pulu Makbuzu) observed in real cases are >= 3.5 KB.
   */
  function classifyBrokenFile(name, size) {
    const lower = String(name || '').toLowerCase();
    if (PARTIAL_EXTENSIONS.test(lower)) return 'partial';
    if (typeof size === 'number' && size === 0) return 'empty';
    const isHtml = /\.html?$/.test(lower);
    if (!isHtml) return '';
    if (/^hata( \(\d+\))?\.html?$/.test(lower)) return 'error_page';
    if (typeof size === 'number' && size >= 0 && size <= ERROR_HTML_MAX_BYTES) return 'error_page';
    return '';
  }

  function stemRelativeToCase(stem, finalize) {
    // Apply exactly the same per-segment sanitation the downloader applies before saving.
    let finalStem = String(stem || '');
    if (typeof finalize === 'function') {
      finalStem = finalize(finalStem, 'x.pdf', '').replace(/\.pdf$/, '');
    }
    const parts = finalStem.split('/').filter(Boolean);
    // parts[0] = root folder (UYAP_Evraklar), parts[1] = case folder
    return parts.slice(2).join('/');
  }

  function buildExpectedIndex(manifest, finalize) {
    const byDir = new Map();
    const looseByDir = new Map();
    for (const entry of manifest.entries || []) {
      const rel = stemRelativeToCase(entry.stem, finalize);
      const { dir, name } = splitPath(rel);
      const dirKey = normKey(dir);
      const rec = { entry, rel, base: name, baseKey: normKey(name) };
      if (!byDir.has(dirKey)) byDir.set(dirKey, []);
      byDir.get(dirKey).push(rec);

      const lk = `${looseKey(dir)}|${looseKey(name)}`;
      if (!looseByDir.has(lk)) looseByDir.set(lk, []);
      looseByDir.get(lk).push(rec);
    }
    return { byDir, looseByDir };
  }

  function matchFileToEntry(index, relPathFromCase) {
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
   * @param {Array}  files      [{ path, size }] relative to the picked folder
   * @param {string} pickedName name of the folder the user picked
   * @param {Function} finalize optional finalizeRelativeFilename from naming.js
   */
  function analyzeFolderAgainstManifest(manifest, files, pickedName, finalize = ns.finalizeRelativeFilename) {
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
      missingEntries: [],
      sameIdentityEntries: [],
      reasons: [],
      verdict: 'match'
    };

    // Matching is done per tree entry (not per identity hash), so two entries that happen to share
    // the same visible metadata are each required to have their own file.
    const firstFileByEntry = new Map();

    for (const f of effectiveFiles) {
      const { name } = splitPath(f.path);
      if (isIgnoredSystemFile(name)) {
        result.ignoredFileCount += 1;
        continue;
      }
      const broken = classifyBrokenFile(name, f.size);
      if (broken) {
        const rec = matchFileToEntry(index, f.path);
        result.brokenFiles.push({
          path: f.path,
          size: f.size,
          kind: broken,
          label: rec ? rec.entry.label : ''
        });
        continue;
      }
      const rec = matchFileToEntry(index, f.path);
      if (!rec) {
        result.foreignFiles.push({ path: f.path, size: f.size });
        continue;
      }
      if (firstFileByEntry.has(rec.entry)) {
        result.duplicateFiles.push({ path: f.path, size: f.size, label: rec.entry.label, original: firstFileByEntry.get(rec.entry) });
        continue;
      }
      firstFileByEntry.set(rec.entry, f.path);
      result.matchedFileCount += 1;
    }

    result.matchedHashes = Array.from(firstFileByEntry.keys()).map((e) => e.h);
    for (const entry of manifest.entries || []) {
      const rel = stemRelativeToCase(entry.stem, finalize);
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
    ERROR_HTML_MAX_BYTES,
    classifyBrokenFile,
    stemRelativeToCase,
    matchFileToEntry,
    buildExpectedIndex,
    analyzeFolderAgainstManifest
  };

  Object.assign(ns, exported);

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
