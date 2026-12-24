/**
 * Offscreen document that writes downloaded documents into the folder chosen by the user, saves a
 * document UYAP sent without an extension into Chrome's download folder under its planned name, and
 * runs the post-processing steps of a finished download (postprocess.js).
 * It receives the document from the UYAP tab as a data URL, creates the sub-folders and writes the
 * file without overwriting an existing one (safe-write.js: " (1)", " (2)" as Chrome does; a write that
 * fails because something else touched the folder is retried). Before a run skips a document, it
 * tells which planned documents already have their file in the chosen folder (presence).
 */
(function initKatipWriter() {
  'use strict';

  const { WRITER_TARGET, FOLDER_KEYS, loadFolderRecord, heldFolderRecord, folderPermission } = globalThis.UyapDownloader.folderStore;
  const { MSG } = globalThis.UyapDownloader;
  const { writeNewFile, replaceFile } = globalThis.UyapDownloader.safeWrite;

  const ILLEGAL = /[\x00-\x1F\x7F<>:"\\|?*]/;

  function fail(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  async function status(key) {
    const rec = await loadFolderRecord(key);
    if (!rec || !rec.handle) return { ok: true, configured: false };
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    return { ok: true, configured: true, permission, name: rec.handle.name };
  }

  async function fileIn(dir, name) {
    try {
      return await (await dir.getFileHandle(name)).getFile();
    } catch {
      return null;
    }
  }

  /**
   * sameDocument: the name carries the global evrak no UYAP sent the document under. A file of
   * exactly that name is the same UYAP document (numbers are unique): nothing is written and the
   * existing file is reported (existing: true); the tab decides what it means.
   *
   * convert: { mode, keepOriginals, keepVariantOriginals, tableMode, skipPdfKinds, extractArchives, skipRepeatingArchives, known, prefixLength }
   * (settings; known: [sha256, label] of the document's files saved before this one and of the
   * contents of its earlier archives, as earlier answers gave them in "hashes").
   *  - mode "pdf": a file that can be converted (udf-pdf-step.js convertFile) is saved as a PDF copy
   *    next to the original ("<name>.pdf"), or in its place when the originals are not kept. The
   *    original is left out only after its PDF has been written, and only when everything of it is
   *    in the PDF. An archive is left out as well when all of it that could not go into its PDF has
   *    been written next to it (by the settings; leftOut: true); else it is kept. When no copy can be
   *    made, the original is written as usual and the reason is reported (pdfError).
   *  - skipRepeatingArchives: an archive that only repeats the document's own files is not saved;
   *    a note ("<archive>-yineleme.txt") takes its place.
   * An existing file of the copy's name that Kâtip did not make is never replaced.
   *  - hold (merged modes, originals not kept): the file waits in the extension's own storage
   *    (held-originals.js) until its merged PDF is made, and is answered as saved (held: true).
   *    Data files (XML, e-signatures …: file-type.js nonContentKind) never go into a PDF and are
   *    written at once, unless attachments are renumbered (renumberUnmerged: they wait to be
   *    numbered with the others).
   */
  async function write(key, relPath, dataUrl, sameDocument = false, convertIn = null, owner = null) {
    const rec = await loadFolderRecord(key);
    if (!rec || !rec.handle) throw fail('Yazılacak klasör bilgisi bulunamadı.', 'FOLDER_MISSING');
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    if (permission !== 'granted') {
      throw fail(`“${rec.handle.name}” klasörüne yazma izni sona erdi.`, 'FOLDER_PERMISSION');
    }

    const parts = String(relPath || '').split('/').filter(Boolean);
    const strippedCase = rec.stripCaseFolder && parts.length > 1 ? parts.shift() : '';
    if (parts.length === 0 || parts.some((p) => p === '.' || p === '..' || ILLEGAL.test(p))) {
      throw fail('Geçersiz dosya yolu.', 'WRITE_FAILED');
    }

    let dir = rec.handle;
    for (const part of parts.slice(0, -1)) {
      dir = await dir.getDirectoryHandle(part, { create: true });
    }
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      throw fail('Geçersiz evrak verisi.', 'WRITE_FAILED');
    }
    const fileName = parts[parts.length - 1];
    const dirParts = parts.slice(0, -1);
    const blob = await (await fetch(dataUrl)).blob();
    const convert = convertIn && typeof convertIn === 'object' ? convertIn : null;
    const step = globalThis.UyapDownloader.udfPdfStep;
    const dirKey = `${key}|${dirParts.join('/')}`;
    const tooMany = () => fail('Klasörde aynı adlı çok fazla dosya bulunuyor.', 'WRITE_FAILED');

    const pdfName = step ? step.pdfPathFor(fileName) : '';
    // The same UYAP document already in the folder: as it was sent, as its PDF (when the originals
    // of converted files are not kept), or as the note that stands for a repeating archive.
    const held = globalThis.UyapDownloader.heldOriginals;
    if (sameDocument) {
      const waiting = held ? await heldEntry(key, relPath) : null;
      if (waiting) return { ok: true, existing: true, held: true, path: [...dirParts, fileName].join('/'), size: waiting.size, folder: rec.handle.name };
      const names = [fileName];
      if (convert && convert.mode === 'pdf' && !convert.keepOriginals && pdfName && pdfName !== fileName) names.push(pdfName);
      if (convert && convert.skipRepeatingArchives) names.push(globalThis.UyapDownloader.repeatNoteName(fileName));
      for (const name of names) {
        const existing = await fileIn(dir, name);
        // (An empty one is a writing that was cut off: the document is written)
        if (existing && existing.size > 0) return { ok: true, existing: true, path: [...dirParts, name].join('/'), size: existing.size, folder: rec.handle.name };
      }
    }

    // An archive that only repeats the document's own files: a note instead (when so set).
    let hashes = null;
    if (convert && convert.skipRepeatingArchives) {
      const check = await repeatCheck(blob, fileName, convert.known).catch(() => null);
      if (check && check.note) {
        const { name } = await writeNewFile(dir, check.note.name, check.note.blob, { dirKey, tooMany });
        return { ok: true, path: [...dirParts, name].join('/'), size: check.note.blob.size, folder: rec.handle.name, repeatNote: { archive: fileName, files: check.note.files } };
      }
      if (check) hashes = check.hashes;
    }

    // Merged modes: the original waits for its merged PDF.
    const dataFile = globalThis.UyapDownloader.fileType.nonContentKind(fileName) !== '';
    // A file of the same name already there (another row's) or waiting: written as usual.
    const holdIt = convert && convert.hold && held && /\.[a-z0-9]{1,8}$/i.test(fileName) && (!dataFile || convert.renumberUnmerged)
      && !(await fileIn(dir, fileName)) && !(await heldEntry(key, relPath));
    if (holdIt) {
      const meta = await held.hold({ key, relPath: String(relPath), owner, queueCase: convert.holdCase }, blob);
      heldIndex().set(heldKey(key, relPath), meta);
      const result = { ok: true, held: true, path: [...dirParts, fileName].join('/'), size: blob.size, folder: rec.handle.name };
      if (hashes) result.hashes = hashes;
      return result;
    }

    // PDF copy ("Her dosyayı PDF’e çevir")
    let pdf = null;
    let pdfError = '';
    let approval = null;
    if (convert && convert.mode === 'pdf' && step) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      try {
        const out = await step.convertFile(bytes, fileName, { tableMode: convert.tableMode, skipKinds: convert.skipPdfKinds || [], includeDataFiles: Boolean(convert.includeDataFiles), keepVariants: Boolean(convert.keepVariantOriginals), extractArchives: convert.extractArchives });
        if (out.ok) pdf = out;
        else if (out.approval) approval = out.approval;
        else if (!out.same) pdfError = out.reason || 'PDF kopyası oluşturulamadı.';
      } catch (err) {
        pdfError = (err && err.message) || 'PDF kopyası oluşturulamadı.';
      }
    }
    let pdfOnly = Boolean(pdf) && pdf.complete && !convert.keepOriginals;
    // An archive: what could not go into its PDF is written next to it before the PDF, so a write
    // that stops half-way never leaves a PDF that looks like the whole document.
    let early = null;
    if (pdf && pdf.analysis && !pdf.complete && !convert.keepOriginals && !(await fileIn(dir, fileName))) {
      early = {};
      pdfOnly = await writeExtracted(early, dir, dirParts, strippedCase, fileName, pdf, convert);
    }
    // An archive none of whose contents could go into a PDF: the PDF of its files' information
    // pages stands for it only when everything is next to it; otherwise the archive is kept as it is
    // (its contents still written out by the settings) and no such PDF is made.
    let listedArchive = null;
    if (pdf && pdf.placeholderOnly && !pdfOnly) {
      listedArchive = pdf;
      pdf = null;
    }

    const pdfBlob = pdf ? new Blob([pdf.bytes], { type: 'application/pdf' }) : null;

    if (pdfOnly) {
      const { name } = await writeNewFile(dir, pdfName, pdfBlob, { dirKey, tooMany });
      const path = [...dirParts, name].join('/');
      const result = { ok: true, path, size: pdfBlob.size, folder: rec.handle.name, pdfOnly: true, converted: { path, pages: pdf.pages, warnings: pdf.warnings, variants: pdf.variants || [], kind: pdf.kind } };
      if (hashes) result.hashes = hashes;
      if (pdf.placeholderOnly) result.placeholderOnly = true;
      if (early) Object.assign(result, early, { leftOut: true });
      else await writeExtracted(result, dir, dirParts, strippedCase, fileName, pdf, convert);
      return result;
    }

    const { name } = await writeNewFile(dir, fileName, blob, { dirKey, tooMany });
    const result = { ok: true, path: [...dirParts, name].join('/'), size: blob.size, folder: rec.handle.name };
    if (hashes) result.hashes = hashes;
    if (pdfError) result.pdfError = pdfError;
    if (approval) result.approval = approval;
    if (early) Object.assign(result, early);
    else if (listedArchive) await writeExtracted(result, dir, dirParts, strippedCase, name, listedArchive, convert);
    if (pdf) {
      const copyName = step.pdfPathFor(name);
      const copyPath = [...dirParts, copyName].join('/');
      const existing = await fileIn(dir, copyName);
      if (existing && existing.size > 0 && !(await step.katipMark(existing)).version) {
        result.pdfError = `“${copyName}” adında Kâtip’in üretmediği bir dosya bulunduğu için PDF kopyası yazılmadı.`;
      } else {
        // A copy whose size is not the expected one is written again; one that could not be written
        // is removed, so no empty file is left behind.
        let lastErr = null;
        for (let attempt = 1; attempt <= 2 && !result.converted; attempt++) {
          try {
            await replaceFile(dir, copyName, pdfBlob);
            const written = await fileIn(dir, copyName);
            if (!written || written.size !== pdfBlob.size) throw new Error('yazılan dosyanın boyutu beklenenden farklı');
            result.converted = { path: copyPath, pages: pdf.pages, warnings: pdf.warnings, variants: pdf.variants || [], kind: pdf.kind };
          } catch (err) {
            lastErr = err;
            if (attempt < 2) await new Promise((r) => setTimeout(r, 600));
          }
        }
        if (!result.converted) {
          const left = await fileIn(dir, copyName);
          if (left && left.size !== pdfBlob.size && !existing) await dir.removeEntry(copyName).catch(() => {});
          result.pdfError = `PDF kopyası yazılamadı: ${(lastErr && (lastErr.name ? `${lastErr.name}: ` : '') + lastErr.message) || lastErr}`;
        } else if (!early || name !== fileName) {
          await writeExtracted(result, dir, dirParts, strippedCase, name, pdf, convert);
        }
      }
    }
    return result;
  }

  /**
   * Contents of an archive that could not go into its PDF (or all of them), written next to it by
   * the settings; a file of that name is never replaced.
   * @returns {Promise<boolean>} whether everything that is not in the PDF is now next to the archive
   */
  async function writeExtracted(result, dir, dirParts, strippedCase, archiveName, pdf, convert) {
    const step = globalThis.UyapDownloader.udfPdfStep;
    if (!pdf || !pdf.analysis || !convert || convert.extractArchives === 'off') return false;
    // Length of the full path: the root folder's name (prefixLength), the case folder (also when
    // the chosen folder is the case folder itself) and the folders down to the archive.
    const pathParts = [strippedCase, ...dirParts].filter(Boolean);
    // The archive and its PDF are already saved: a problem here is reported, the save stands.
    let planned = [];
    try {
      planned = step.planExtraction(pdf.analysis, archiveName, pdf.unmerged, { mode: convert.extractArchives, fullPrefixLength: (convert.prefixLength || 0) + pathParts.join('/').length + 1 });
    } catch (err) {
      result.extractError = `Arşivin içeriği çıkarılamadı: ${(err && err.message) || err}`;
      return false;
    }
    const written = [];
    const failed = [];
    for (const x of planned) {
      try {
        if (await fileIn(dir, x.path)) continue;
        const bytes = await x.node.readBytes();
        await replaceFile(dir, x.path, new Blob([bytes]));
        const there = await fileIn(dir, x.path);
        if (!there || there.size !== bytes.length) throw new Error('yazılan dosyanın boyutu beklenenden farklı');
        written.push(x.path);
      } catch (err) {
        failed.push(`${x.path} (${(err && err.message) || 'yazılamadı'})`);
      }
    }
    if (written.length) result.extracted = written.map((p) => [...dirParts, p].join('/'));
    if (failed.length) result.extractError = `Arşivden çıkarılamayan dosyalar: ${failed.join('; ')}`;
    return step.isWhollyExtracted(pdf.unmerged, planned, { written, failed: failed.length, readFile: (p) => fileIn(dir, p) });
  }

  // -----------------------------------------------------------------------------------------------
  // Originals waiting for their merged PDF (held-originals.js)
  // -----------------------------------------------------------------------------------------------

  let heldMap = null;
  function heldKey(key, relPath) {
    return `${key}|${String(relPath || '').normalize('NFC').toLocaleLowerCase('tr-TR')}`;
  }
  function heldIndex() {
    if (!heldMap) heldMap = new Map();
    return heldMap;
  }

  /** The waiting original of a path (the index is filled once from the storage, then kept here). */
  async function heldEntry(key, relPath) {
    const held = globalThis.UyapDownloader.heldOriginals;
    if (!heldMap) {
      heldMap = new Map();
      for (const m of await held.list().catch(() => [])) heldMap.set(heldKey(m.key, m.relPath), m);
    }
    const m = heldMap.get(heldKey(key, relPath));
    if (!m) return null;
    // Still there (the merge page may have settled it meanwhile)
    const ok = await held.read(m).then(() => true, () => false);
    if (!ok) heldMap.delete(heldKey(key, relPath));
    return ok ? m : null;
  }

  function forgetHeld(metas) {
    if (!heldMap) return;
    for (const m of metas) heldMap.delete(heldKey(m.key, m.relPath));
  }

  /** Folder of a folder record, only when writing is allowed (no prompt can be shown here). */
  async function folderHandleFor(key, load = loadFolderRecord) {
    const rec = await load(key);
    if (!rec || !rec.handle) return null;
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    if (permission !== 'granted') return null;
    return { handle: rec.handle, stripCaseFolder: Boolean(rec.stripCaseFolder) };
  }

  /** held-originals.js createSettler with this document's folder access. */
  function createSettler(metas, plainTarget, stepKey) {
    const held = globalThis.UyapDownloader.heldOriginals;
    return held.createSettler(metas, plainTarget, stepKey, { folderHandleFor, writeNewFile }, () => forgetHeld(metas));
  }

  let flushChain = Promise.resolve();
  /** One after another: two at once would both write the same original. */
  function heldFlush(filter) {
    const job = flushChain.then(() => heldFlushNow(filter));
    flushChain = job.catch(() => {});
    return job;
  }

  /** Writes waiting originals into their folder: { owner } | { ids } | { key, caseFolderName }. */
  async function heldFlushNow(filter) {
    const held = globalThis.UyapDownloader.heldOriginals;
    const f = filter && typeof filter === 'object' ? filter : {};
    const sel = {};
    if (Number.isInteger(f.owner)) sel.owner = f.owner;
    if (Array.isArray(f.ids)) sel.ids = f.ids.map(String);
    if (typeof f.key === 'string') sel.key = f.key;
    if (typeof f.caseFolderName === 'string') sel.caseFolderName = f.caseFolderName;
    if (Array.isArray(f.queueCases)) sel.queueCases = f.queueCases.map(String);
    if (!Object.keys(sel).length) throw fail('Hangi dosyaların yazılacağı belirtilmedi.', 'INVALID_JOB');
    if (Array.isArray(f.exceptQueueCases)) sel.exceptQueueCases = f.exceptQueueCases.map(String);
    const metas = await held.list(sel);
    const r = await held.flush(metas, { folderHandleFor: (key) => folderHandleFor(key, heldFolderRecord), writeNewFile });
    forgetHeld(metas.filter((m) => !r.failed.some((x) => x.path === m.relPath)));
    return { ok: true, count: metas.length, written: r.written.length, same: r.same.length, failed: r.failed };
  }

  /**
   * The file's SHA-256 (and, for an archive, its contents'), for the document's later archives; and
   * the note written instead of an archive whose contents all are files of the document already
   * saved (known: [sha256, label]).
   */
  async function repeatCheck(blob, fileName, knownList) {
    const ns = globalThis.UyapDownloader;
    const ar = ns.archiveReader;
    if (!ar) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const sha = await ar.sha256Hex(bytes);
    const hashes = [[sha, fileName]];
    const type = ns.fileType.detectFileType(bytes, fileName);
    if (type.kind !== 'zip' && !ar.isUdfWithFiles(type)) return { hashes };
    const known = new Map((Array.isArray(knownList) ? knownList : []).filter((x) => Array.isArray(x) && x[0]).map((x) => [String(x[0]), String(x[1] || '')]));
    const analysis = await ar.analyzeArchive(bytes, { name: fileName, knownHashes: known });
    if (analysis.status !== 'ok') return { hashes };
    const leaves = ar.leaves(analysis);
    if (known.size && analysis.repeat) {
      const files = [...new Set(leaves.filter((n) => n.duplicateOf).map((n) => n.duplicateOf.label || n.displayName))];
      const text = [
        'Kâtip · Yineleyen arşiv',
        '',
        `Arşiv       : ${fileName}`,
        `Boyut       : ${bytes.length} bayt`,
        `SHA-256     : ${sha}`,
        '',
        'Bu arşivdeki bütün dosyalar, aynı evrakın klasöre kaydedilen dosyalarıyla bayt bayt aynıdır',
        '(SHA-256). “Yineleyen arşivleri kaydetme” ayarı açık olduğu için arşiv kaydedilmedi; gerekirse',
        'UYAP’tan yeniden indirilebilir.',
        '',
        'Yinelenen dosyalar:',
        ...files.map((x) => `  - ${x}`),
        ''
      ].join('\r\n');
      return { hashes: [], note: { name: ns.repeatNoteName(fileName), blob: new Blob([text], { type: 'text/plain;charset=utf-8' }), files: files.length } };
    }
    for (const n of leaves) if (n.sha256 && n.status === 'ok') hashes.push([n.sha256, `${fileName} › ${n.displayName}`]);
    return { hashes };
  }

  /**
   * Hands a generated file to the service worker, which saves it into Chrome's download folder.
   * The object URL lives in this document and is released once the download has finished.
   */
  async function saveThroughDownloads(filename, blob, conflictAction = 'overwrite') {
    const url = URL.createObjectURL(blob);
    try {
      const resp = await chrome.runtime.sendMessage({ type: MSG.SAVE_GENERATED_DOWNLOAD, url, filename, conflictAction });
      if (!resp || !resp.ok) {
        throw fail((resp && resp.error) || 'Üretilen dosya indirme klasörüne kaydedilemedi.', 'WRITE_FAILED');
      }
      return resp;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * Chrome's download folder: a document UYAP sent without an extension, saved under its planned
   * path (root and case folder included) with the extension found in its content, or none. The bytes
   * are passed on unchanged; an existing file is never replaced.
   */
  async function saveDownload(relPath, dataUrl, mime) {
    const parts = String(relPath || '').split('/').filter(Boolean);
    if (parts.length < 2 || parts.some((p) => p === '.' || p === '..' || ILLEGAL.test(p))) {
      throw fail('Geçersiz dosya yolu.', 'WRITE_FAILED');
    }
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      throw fail('Geçersiz evrak verisi.', 'WRITE_FAILED');
    }
    const data = await (await fetch(dataUrl)).blob();
    const blob = new Blob([data], { type: typeof mime === 'string' && mime ? mime : 'application/octet-stream' });
    const resp = await saveThroughDownloads(parts.join('/'), blob, 'uniquify');
    return { ok: true, downloadId: resp.downloadId, path: resp.path || '', size: blob.size };
  }

  /**
   * Sizes the integrity report in the case folder gives its files (butunluk-raporu.txt: a
   * "# [n] <path>" line followed by "#     Boyut: <bytes> bayt"); an empty map without a report.
   */
  async function reportSizes(target) {
    const sizes = new Map();
    const file = await target.read('butunluk-raporu.txt').catch(() => null);
    if (!file) return sizes;
    const lines = (await file.text()).split(/\r?\n/);
    for (let i = 0; i < lines.length - 1; i += 1) {
      const head = lines[i].match(/^# \[\d+\] (.+)$/);
      if (!head) continue;
      const size = lines[i + 1].match(/^#\s+Boyut: ([\d.,]+) bayt/);
      if (size) sizes.set(head[1], Number.parseInt(size[1].replace(/[.,]/g, ''), 10));
    }
    return sizes;
  }

  /**
   * Which planned documents already have their file in the case folder of the chosen folder.
   * The folder is listed (names and sizes only, no file is read) and matched with the planned
   * names exactly as on the folder-sync page (folder-sync.js): the place of the global evrak no,
   * " (1)" copies and generated files are recognised. entries: [{ h, stem }] of the whole run.
   *
   * preCheck (a case without a download history, before anything is downloaded): whether the case
   * folder is there and, if it is, what does not fit the case's list (files of no document, empty
   * or broken files, second copies, sizes other than the integrity report's).
   */
  async function presence(key, caseFolderName, rootFolderName, entries, wantOriginals = false, preCheck = false) {
    const pp = globalThis.UyapDownloader.postprocess;
    const { analyzeFolderAgainstManifest } = globalThis.UyapDownloader;
    const rec = await loadFolderRecord(key);
    if (!rec || !rec.handle) throw fail('Yazılacak klasör bilgisi bulunamadı.', 'FOLDER_MISSING');
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    if (permission !== 'granted') {
      throw fail(`“${rec.handle.name}” klasörüne erişim izni sona erdi.`, 'FOLDER_PERMISSION');
    }
    if (!caseFolderName || !Array.isArray(entries)) throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    let target = pp.createFolderTarget(rec.handle, { stripCaseFolder: Boolean(rec.stripCaseFolder), caseFolderName });
    const held = globalThis.UyapDownloader.heldOriginals;
    if (held) target = held.overlayTarget(target, await held.list({ key, caseFolderName }).catch(() => []));
    // Files whose originals were not kept count through the merged PDFs that list them.
    const mp = globalThis.UyapDownloader.mergedPdf;
    let files = await target.list();
    if (mp) files = await mp.addMergedListings(files, (p) => target.read(p));
    const manifest = {
      caseFolderName,
      rootFolderName,
      entries: entries
        .filter((e) => e && typeof e.h === 'string' && typeof e.stem === 'string')
        .map((e) => ({ h: e.h, stem: e.stem, g: typeof e.g === 'string' ? e.g : '', label: '' }))
    };
    // The listing is already relative to the case folder.
    const result = analyzeFolderAgainstManifest(manifest, files, caseFolderName);
    let check = null;
    if (preCheck) {
      let exists = true;
      if (!rec.stripCaseFolder) {
        try {
          await rec.handle.getDirectoryHandle(caseFolderName);
        } catch {
          exists = false;
        }
      }
      if (exists) {
        const sizes = await reportSizes(target).catch(() => new Map());
        const sizeDiff = files.filter((f) => !f.inMerged && sizes.has(f.path) && sizes.get(f.path) !== f.size).map((f) => f.path);
        check = {
          exists: true,
          foreign: result.foreignFiles.map((f) => f.path),
          broken: result.brokenFiles.map((f) => f.path),
          duplicates: result.duplicateFiles.map((f) => f.path),
          sizes: sizeDiff,
          matched: result.matchedFileCount
        };
      } else {
        check = { exists: false };
      }
    }
    // When the originals are to be kept, a document found only as a PDF Kâtip made of it (its
    // original not kept by an earlier setting) or only in a merged PDF's list is not there yet.
    const copyOnly = new Set();
    const step = globalThis.UyapDownloader.udfPdfStep;
    if (wantOriginals) {
      const withOriginal = new Set();
      for (const m of result.matchedFiles || []) {
        const h = manifest.entries[m.index] && manifest.entries[m.index].h;
        if (!h) continue;
        if (m.inMerged) {
          copyOnly.add(h);
          continue;
        }
        if (!step || !/\.pdf$/i.test(m.path)) {
          withOriginal.add(h);
          continue;
        }
        const file = await target.read(m.diskPath || m.path).catch(() => null);
        const mark = file ? await step.katipMark(file).catch(() => null) : null;
        // Any mark: a PDF made from an archive carries the one of a merged PDF.
        if (mark && mark.version > 0) copyOnly.add(h);
        else withOriginal.add(h);
      }
      for (const h of withOriginal) copyOnly.delete(h);
    }
    return {
      ok: true,
      presentHashes: result.matchedHashes.filter((h) => !copyOnly.has(h)),
      uncertainHashes: (result.uncertainHashes || []).filter((h) => !copyOnly.has(h)),
      copyOnlyHashes: [...copyOnly],
      fileCount: files.length,
      check
    };
  }

  /** Runs the post-processing steps of a finished download (see postprocess.js). */
  async function postprocess(job) {
    const pp = globalThis.UyapDownloader.postprocess;
    if (!job || !job.caseFolderName) throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    const where = job.target || {};
    let target;
    if (where.kind === 'folder') {
      const rec = await loadFolderRecord(where.key);
      if (!rec || !rec.handle) throw fail('Yazılacak klasör bilgisi bulunamadı.', 'FOLDER_MISSING');
      const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
      if (permission !== 'granted') {
        throw fail(`“${rec.handle.name}” klasörüne yazma izni sona erdi.`, 'FOLDER_PERMISSION');
      }
      target = pp.createFolderTarget(rec.handle, { stripCaseFolder: Boolean(rec.stripCaseFolder), caseFolderName: job.caseFolderName });
      const held = globalThis.UyapDownloader.heldOriginals;
      const metas = held ? await held.list({ key: where.key, caseFolderName: job.caseFolderName }).catch(() => []) : [];
      // Merged PDFs of the documents: once they are written, the waiting originals in them are
      // dropped and the others written into the folder; the steps after it see the folder as it is.
      if (metas.length && job.data && job.data.settleHeld === 'document') {
        const plain = target;
        const settler = createSettler(metas, plain, 'documentMerged');
        let report;
        try {
          report = await pp.runPostProcess(job, held.overlayTarget(plain, metas), settler.hooks);
        } finally {
          await settler.finish();
        }
        report.held = settler.summary();
        return report;
      }
      if (metas.length) target = held.overlayTarget(target, metas);
    } else {
      target = pp.createDownloadsTarget({
        rootFolderName: job.rootFolderName,
        caseFolderName: job.caseFolderName,
        save: saveThroughDownloads,
        files: (job.data && job.data.savedFiles) || []
      });
    }
    return pp.runPostProcess(job, target);
  }

  /**
   * Adds lines at the end of log.txt in the case folder; every run begins with a line naming the
   * case. A log.txt of another case is left alone (pickLogFile). What the file holds is never changed or
   * left out: it is read first, and a write that fails leaves the file as it was. No folder is made
   * for the log alone ({ written: false } until something of the case has been saved). In Chrome's
   * download folder the run has a file of its own, written whole.
   */
  async function appendLog(file) {
    const f = file || {};
    if (!(f.key || f.downloads) || !f.caseFolderName || !f.text) throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    const { recordHead, pickLogFile } = globalThis.UyapDownloader.sessionLog;
    const title = `${recordHead(f.title)}\r\n`;
    if (f.downloads) {
      const parts = [f.rootFolderName, f.caseFolderName, f.name];
      if (parts.some((p) => !p || p === '.' || p === '..' || ILLEGAL.test(p)) || !globalThis.UyapDownloader.caseLevelKind(f.name)) throw fail('Geçersiz dosya yolu.', 'INVALID_JOB');
      await saveThroughDownloads(parts.join('/'), new Blob([title, f.text], { type: 'text/plain;charset=utf-8' }));
      return { ok: true, written: true };
    }
    const at = await folderHandleFor(f.key);
    if (!at) throw fail('Seçilen klasöre yazma izni yok.', 'FOLDER_PERMISSION');
    let dir = at.handle;
    if (!at.stripCaseFolder) {
      try {
        dir = await at.handle.getDirectoryHandle(f.caseFolderName);
      } catch (err) {
        if (err && err.name === 'NotFoundError') return { ok: true, written: false };
        throw err;
      }
    }
    const log = await pickLogFile(async (name) => {
      const file = await fileIn(dir, name);
      return file ? new Uint8Array(await file.arrayBuffer()) : null;
    }, f.title);
    const before = log.bytes || new Uint8Array(0);
    const head = before.length
      ? `${before[before.length - 1] === 10 ? '' : '\r\n'}${f.newRun ? `\r\n${title}` : ''}`
      : title;
    await replaceFile(dir, log.name, new Blob([before, head, f.text], { type: 'text/plain;charset=utf-8' }));
    return { ok: true, written: true, name: log.name, others: log.others };
  }

  /**
   * Adds lines at the end of a CSV file in a chosen folder (the separate log of the reminders):
   * the file is read first and written whole; a new file begins with the byte order mark (Excel reads
   * it as UTF-8) and the head line. A write that fails leaves the file as it was; the lines wait.
   */
  async function appendCsv(key, name, head, text) {
    if (!key || !name || ILLEGAL.test(name) || !/\.csv$/i.test(name) || typeof text !== 'string') throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    const at = await folderHandleFor(key);
    if (!at) throw fail('Seçilen klasöre yazma izni yok.', 'FOLDER_PERMISSION');
    const file = await fileIn(at.handle, name);
    const before = file ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array(0);
    const lead = before.length ? (before[before.length - 1] === 10 ? '' : '\r\n') : `\uFEFF${head || ''}`;
    await replaceFile(at.handle, name, new Blob([before, lead, text], { type: 'text/csv;charset=utf-8' }));
    return { ok: true, written: true, name, folder: at.handle.name };
  }

  /*
   * The automatic backup in the folder the user chose for it: a new file each time (an
   * existing one is never replaced), and only files of the automatic backup's own name are removed —
   * those the service worker recorded as written by Kâtip.
   */
  const AUTO_BACKUP_NAME = /^katip-otomatik-yedek-\d{14}( \(\d+\))?\.tsnkatip\.backup$/;

  /**
   * A folder kept inside the download location (folder-places.js) that was deleted there is made again,
   * at its own place; one chosen by the user is left as it is, and so is all when the location is gone.
   */
  async function remakeInLocation(handle) {
    try {
      await handle.keys().next();
    } catch (err) {
      if (!err || err.name !== 'NotFoundError') return;
      const root = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
      const path = root && root.handle ? await root.handle.resolve(handle).catch(() => null) : null;
      if (!path || path[0] !== '_katip') return;
      let dir = root.handle;
      for (const part of path) dir = await dir.getDirectoryHandle(part, { create: true });
    }
  }

  async function saveBackup(key, name, base64) {
    if (key !== FOLDER_KEYS.BACKUP || !AUTO_BACKUP_NAME.test(String(name || '')) || typeof base64 !== 'string') throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    const at = await folderHandleFor(key);
    if (!at) throw fail('Yedek klasörüne yazma izni yok.', 'FOLDER_PERMISSION');
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    await remakeInLocation(at.handle);
    const res = await writeNewFile(at.handle, name, new Blob([bytes], { type: 'application/octet-stream' }), { dirKey: 'katip-yedek' });
    return { ok: true, name: res.name, folder: at.handle.name, size: bytes.length };
  }

  async function removeBackup(key, name) {
    if (key !== FOLDER_KEYS.BACKUP || !AUTO_BACKUP_NAME.test(String(name || ''))) throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    const at = await folderHandleFor(key);
    if (!at) throw fail('Yedek klasörüne yazma izni yok.', 'FOLDER_PERMISSION');
    if (!(await fileIn(at.handle, name))) return { ok: true, removed: false, gone: true };
    await at.handle.removeEntry(name);
    return { ok: true, removed: true };
  }

  /*
   * The activity log's copy in the folder the user chose for it: records are added at the end of
   * the month's file (read and written whole, as the separate log of the reminders); the keyring, the
   * offline reader and the format text are written anew. Only these names; nothing is removed.
   */
  const ACTIVITY_MONTH = /^katip-etkinlik-\d{4}-\d{2}\.tsnlog$/;
  const ACTIVITY_FILES = new Set(['katip-etkinlik-anahtarlik.json', 'katip-etkinlik-okuyucu.html', 'katip-etkinlik-bicimi.txt']);

  async function activityAppend(key, name, text) {
    if (key !== FOLDER_KEYS.ACTIVITY || !ACTIVITY_MONTH.test(String(name || '')) || typeof text !== 'string') throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    const at = await folderHandleFor(key);
    if (!at) throw fail('Etkinlik kaydı klasörüne yazma izni yok.', 'FOLDER_PERMISSION');
    const file = await fileIn(at.handle, name);
    const before = file ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array(0);
    const lead = before.length && before[before.length - 1] !== 10 ? '\n' : '';
    await replaceFile(at.handle, name, new Blob([before, lead, text], { type: 'application/x-ndjson' }));
    return { ok: true, written: true, name };
  }

  /**
   * check: the file is written only when it is missing or not the text given; `changed` tells that a file
   * was there with another content (someone else may write into the folder).
   */
  async function activityWrite(key, name, text, check = false) {
    if (key !== FOLDER_KEYS.ACTIVITY || !ACTIVITY_FILES.has(String(name || '')) || typeof text !== 'string') throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    const at = await folderHandleFor(key);
    if (!at) throw fail('Etkinlik kaydı klasörüne yazma izni yok.', 'FOLDER_PERMISSION');
    let changed = false;
    if (check) {
      const there = await fileIn(at.handle, name);
      if (there && there.size > 0) {
        if (await there.text() === text) return { ok: true, written: false, name };
        changed = true;
      }
    }
    const type = name.endsWith('.html') ? 'text/html;charset=utf-8' : name.endsWith('.json') ? 'application/json' : 'text/plain;charset=utf-8';
    await replaceFile(at.handle, name, new Blob([text], { type }));
    return { ok: true, written: true, changed, name };
  }

  /**
   * The keyring file as it is in the folder ('' only when it is not there): the background keeps what it
   * holds for chains that are not this profile's. A file that cannot be read now (held by another
   * program, a folder that is being synchronised) or is larger than a keyring file may be is told as an
   * error, never as a file that is not there: it would be written over.
   */
  const ACTIVITY_READ_MAX = 4 * 1024 * 1024;
  async function activityRead(key, name) {
    if (key !== FOLDER_KEYS.ACTIVITY || name !== 'katip-etkinlik-anahtarlik.json') throw fail('İşlem bilgisi eksik.', 'INVALID_JOB');
    const at = await folderHandleFor(key);
    if (!at) throw fail('Etkinlik kaydı klasörüne yazma izni yok.', 'FOLDER_PERMISSION');
    let file;
    try {
      file = await (await at.handle.getFileHandle(name)).getFile();
    } catch (err) {
      if (err && err.name === 'NotFoundError') return { ok: true, name, text: '' };
      throw fail(`Etkinlik kaydı klasöründeki anahtarlık dosyası (${name}) okunamadı; üzerine yazılmadı. Sonraki kayıtla birlikte yeniden denenir.`, 'ACTIVITY_READ');
    }
    if (file.size > ACTIVITY_READ_MAX) throw fail(`Etkinlik kaydı klasöründeki anahtarlık dosyası (${name}) beklenenden büyük; Kâtip üzerine yazmadı. Dosya başka bir yere taşınırsa yenisi yazılır.`, 'ACTIVITY_READ');
    try {
      return { ok: true, name, text: await file.text() };
    } catch {
      throw fail(`Etkinlik kaydı klasöründeki anahtarlık dosyası (${name}) okunamadı; üzerine yazılmadı. Sonraki kayıtla birlikte yeniden denenir.`, 'ACTIVITY_READ');
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.target !== WRITER_TARGET) return false;
    if (!sender || sender.id !== chrome.runtime.id) return false;
    let job;
    if (msg.action === 'status') job = status(msg.key);
    else if (msg.action === 'postprocess') job = postprocess(msg.job);
    else if (msg.action === 'saveDownload') job = saveDownload(msg.relPath, msg.dataUrl, msg.mime);
    else if (msg.action === 'presence') job = presence(msg.key, msg.caseFolderName, msg.rootFolderName, msg.entries, msg.wantOriginals === true, msg.preCheck === true);
    else if (msg.action === 'heldFlush') job = heldFlush(msg.filter);
    else if (msg.action === 'appendLog') job = appendLog(msg.file);
    else if (msg.action === 'appendCsv') job = appendCsv(msg.key, msg.name, msg.head, msg.text);
    else if (msg.action === 'saveBackup') job = saveBackup(msg.key, msg.name, msg.data);
    else if (msg.action === 'removeBackup') job = removeBackup(msg.key, msg.name);
    else if (msg.action === 'activityAppend') job = activityAppend(msg.key, msg.name, msg.text);
    else if (msg.action === 'activityWrite') job = activityWrite(msg.key, msg.name, msg.text, msg.check === true);
    else if (msg.action === 'activityRead') job = activityRead(msg.key, msg.name);
    else job = write(msg.key, msg.relPath, msg.dataUrl, Boolean(msg.sameDocument), msg.convert || null, sender.tab && Number.isInteger(sender.tab.id) ? sender.tab.id : null);
    job.then(sendResponse, (err) => {
      sendResponse({
        ok: false,
        code: (err && err.code) || 'WRITE_FAILED',
        error: (err && err.message) || 'Dosya seçilen klasöre yazılamadı.'
      });
    });
    return true;
  });
})();
