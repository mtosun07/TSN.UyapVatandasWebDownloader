/**
 * Post-processing layer: steps that run after a download has finished (PDF copies, merged PDFs,
 * case index, integrity report). It runs in the offscreen writer document, entirely on this computer.
 *
 * Rules enforced here, whatever a step does:
 *  - original downloaded documents are never changed or removed: a step can only write files whose
 *    names are generated names (generated-files.js); a converted copy must name its original;
 *  - an original saved without an extension (its type could not be told from its content) is left
 *    out of conversion and merging: steps take only originals for which isProcessableOriginal holds;
 *  - every path stays inside the case folder and within the path length limit;
 *  - nothing leaves the computer.
 *
 * Targets:
 *  - folder:    the folder chosen by the user (File System Access); originals can be read back;
 *  - downloads: Chrome's download folder; files are saved through chrome.downloads by the service
 *               worker, originals cannot be read back (steps must be given the bytes they need).
 *
 * The core is independent of chrome.* so it can be exercised in Node with an in-memory folder.
 */
(function initKatipPostProcess(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const DEFAULT_MAX_RELATIVE_PATH = 230;
  const ILLEGAL = /[\x00-\x1F\x7F<>:"\\|?*]/;

  function rules() {
    if (typeof ns.isAllowedGeneratedTarget === 'function') return ns;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('../shared/generated-files.js');
    }
    throw new Error('generated-files.js yüklenmemiş.');
  }

  function safeWrite() {
    if (ns.safeWrite) return ns.safeWrite;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('./safe-write.js');
    throw new Error('safe-write.js yüklenmemiş.');
  }

  function detector() {
    if (ns.fileType && typeof ns.fileType.detectFileType === 'function') return ns.fileType.detectFileType;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('../shared/file-type.js').detectFileType;
    }
    return null;
  }

  /** Content types of the generated names; Chrome renames a download whose type does not fit its name. */
  const MIME_BY_EXT = Object.freeze({
    pdf: 'application/pdf',
    html: 'text/html;charset=utf-8',
    csv: 'text/csv;charset=utf-8',
    txt: 'text/plain;charset=utf-8'
  });

  function withContentType(blob, relPath) {
    const m = String(relPath).match(/\.([a-z0-9]+)$/i);
    const type = m ? MIME_BY_EXT[m[1].toLowerCase()] : '';
    if (!type || (blob.type && blob.type.split(';')[0] === type.split(';')[0])) return blob;
    return new Blob([blob], { type });
  }

  function fail(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function splitParts(relPath) {
    const parts = String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length === 0 || parts.some((p) => p === '.' || p === '..' || ILLEGAL.test(p) || /[. ]$/.test(p))) {
      throw fail('Geçersiz dosya yolu.', 'INVALID_PATH');
    }
    return parts;
  }

  /**
   * Whether a step may convert or merge this original. A file without an extension is one whose type
   * could not be told from its content (a file UYAP sent without an extension gets one when its
   * content states it): it stays on disk as it is and is left out of PDF copies and merged PDFs.
   */
  function isProcessableOriginal(relPath) {
    const name = String(relPath || '').replace(/\\/g, '/').split('/').pop() || '';
    return /\.[a-z0-9]{1,8}$/i.test(name);
  }

  // ---------------------------------------------------------------------------
  // Processor registry
  // ---------------------------------------------------------------------------
  const processors = new Map();

  /**
   * @param {string} name unique step name
   * @param {{ label?: string, run: (ctx) => Promise<void> }} processor
   */
  function registerProcessor(name, processor) {
    if (!name || !processor || typeof processor.run !== 'function') {
      throw new Error('Geçersiz işlem adımı.');
    }
    processors.set(String(name), { label: processor.label || String(name), run: processor.run });
  }

  function unregisterProcessor(name) {
    processors.delete(String(name));
  }

  function listProcessors() {
    return Array.from(processors.keys());
  }

  // ---------------------------------------------------------------------------
  // Targets
  // ---------------------------------------------------------------------------

  async function childDir(dir, name, create) {
    try {
      return await dir.getDirectoryHandle(name, { create });
    } catch (err) {
      if (!create && err && (err.name === 'NotFoundError' || err.name === 'TypeMismatchError')) return null;
      if (!create) return null;
      throw err;
    }
  }

  async function fileExists(dir, name) {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Folder chosen by the user.
   * @param {FileSystemDirectoryHandle} handle folder the user picked
   * @param {{ stripCaseFolder?: boolean, caseFolderName: string }} opts
   *        stripCaseFolder: the picked folder is the case folder itself (folder sync)
   */
  function createFolderTarget(handle, { stripCaseFolder = false, caseFolderName } = {}) {
    if (!handle) throw fail('Yazılacak klasör bilgisi bulunamadı.', 'FOLDER_MISSING');

    async function caseDir(create) {
      if (stripCaseFolder) return handle;
      return childDir(handle, caseFolderName, create);
    }

    async function locate(relPath, create) {
      const parts = splitParts(relPath);
      let dir = await caseDir(create);
      for (const part of parts.slice(0, -1)) {
        if (!dir) return null;
        dir = await childDir(dir, part, create);
      }
      return dir ? { dir, name: parts[parts.length - 1] } : null;
    }

    return {
      kind: 'folder',
      canRead: true,
      async read(relPath) {
        const at = await locate(relPath, false);
        if (!at) return null;
        try {
          const fh = await at.dir.getFileHandle(at.name);
          return await fh.getFile();
        } catch {
          return null;
        }
      },
      async exists(relPath) {
        const at = await locate(relPath, false);
        return Boolean(at) && fileExists(at.dir, at.name);
      },
      async list() {
        const out = [];
        const base = await caseDir(false);
        if (!base) return out;
        async function walk(dir, prefix) {
          for await (const [name, entry] of dir.entries()) {
            const rel = prefix ? `${prefix}/${name}` : name;
            // Kâtip's own records inside the download location (shared/folder-places.js)
            if (!prefix && name.toLowerCase() === '_katip') continue;
            if (entry.kind === 'directory') await walk(entry, rel);
            else {
              // Gone since the folder was listed (what Chrome writes beside a file until it is saved,
              // “….crswap”): not there, and no reason to call the whole folder unreadable
              const file = await entry.getFile().catch((err) => {
                if (err && err.name === 'NotFoundError') return null;
                throw err;
              });
              if (file) out.push({ path: rel, size: file.size, lastModified: file.lastModified });
            }
          }
        }
        await walk(base, '');
        return out;
      },
      /** Removes a generated file; the caller has already checked the name and that Kâtip made it. */
      async remove(relPath) {
        const at = await locate(relPath, false);
        if (!at) return false;
        try {
          await at.dir.removeEntry(at.name);
          return true;
        } catch (err) {
          if (err && err.name === 'NotFoundError') return false;
          throw err;
        }
      },
      /** Writes (or replaces) a generated file; the caller has already checked the name. */
      async write(relPath, blob) {
        const at = await locate(relPath, true);
        await safeWrite().replaceFile(at.dir, at.name, blob);
        return { path: relPath, size: blob.size };
      }
    };
  }

  /**
   * Chrome's download folder. save(fullRelPath, blob) hands the file to chrome.downloads (through the
   * service worker) and replaces an earlier generated file of the same name.
   * files: what Chrome's download list knows of the case folder ([{ path, size, lastModified }],
   * relative to the case folder); the files themselves cannot be read.
   */
  function createDownloadsTarget({ rootFolderName, caseFolderName, save, files = [] }) {
    if (typeof save !== 'function') throw fail('İndirme hedefi tanımlanmadı.', 'TARGET_MISSING');
    return {
      kind: 'downloads',
      canRead: false,
      async read() {
        return null;
      },
      async exists() {
        return false;
      },
      async list() {
        return Array.isArray(files) ? files.map((f) => ({ ...f })) : [];
      },
      async write(relPath, blob) {
        const full = [rootFolderName, caseFolderName, ...splitParts(relPath)].join('/');
        const res = await save(full, blob);
        return { path: relPath, size: blob.size, downloadId: res && res.downloadId };
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Run
  // ---------------------------------------------------------------------------

  /**
   * Runs the requested steps for one case folder.
   * @param {object} job {
   *   caseFolderName, rootFolderName, processors: [names], data: {...},
   *   maxRelativePath?: number
   * }
   * @param {object} target from createFolderTarget / createDownloadsTarget
   * @returns {Promise<{ ok, produced: [{path,size,processor}], removed: [{path,processor}],
   *                     errors: [{processor, path?, code, message}], skipped: [{processor, message}],
   *                     results: { pdfCopy?, documentMerged?, caseMerged?, caseIndex? } }>}
   *   results: what the PDF and merge steps report (plain data; for the summaries)
   */
  /** Results of the steps passed on with the report (ctx.shared). */
  const RESULT_KEYS = ['pdfCopy', 'documentMerged', 'caseMerged', 'caseCheck', 'caseIndex'];

  async function runPostProcess(job, target, hooks = null) {
    const gen = rules();
    const detectFileType = detector();
    const maxLen = Number(job && job.maxRelativePath) || ns.MAX_RELATIVE_PATH || DEFAULT_MAX_RELATIVE_PATH;
    const report = { ok: true, produced: [], removed: [], errors: [], skipped: [] };
    const names = Array.isArray(job && job.processors) ? job.processors : [];
    const written = new Set();
    // Shared by the steps of one run (e.g. the folder listing, read once).
    const shared = {};

    for (const name of names) {
      const proc = processors.get(String(name));
      if (!proc) {
        report.errors.push({ processor: String(name), code: 'UNKNOWN_STEP', message: 'Tanımsız işlem adımı.' });
        continue;
      }
      const ctx = {
        job,
        data: (job && job.data) || {},
        caseFolderName: job.caseFolderName,
        canReadOriginals: Boolean(target.canRead),
        detectFileType,
        isProcessableOriginal,
        shared,
        readOriginal: (relPath) => target.read(relPath),
        listFiles: () => target.list(),
        /** Whether a file is an original waiting in the extension's own storage (held-originals.js). */
        isHeld: (relPath) => typeof target.isHeld === 'function' && target.isHeld(relPath),
        /** The step does nothing in this run (e.g. it needs to read files the target cannot read). */
        skip(message) {
          report.skipped.push({ processor: String(name), message: String(message || '') });
        },
        /**
         * Removes a generated file that is no longer made (e.g. a part of a merged PDF that now has
         * fewer parts). Only generated names, never a file written in this run; the step checks that
         * the file carries Kâtip's mark. In Chrome's download folder nothing can be removed (false).
         */
        async removeGenerated(relPath) {
          const rel = splitParts(relPath).join('/');
          if (!gen.isAllowedGeneratedTarget(rel)) {
            throw fail(`“${rel}” eklentinin ürettiği dosyalar için ayrılmış bir ad değil.`, 'NOT_GENERATED_NAME');
          }
          if (written.has(rel.normalize('NFC').toLocaleLowerCase('tr-TR'))) throw fail(`“${rel}” bu çalışmada üretildi.`, 'WRITTEN_IN_RUN');
          if (typeof target.remove !== 'function') return false;
          const done = await target.remove(rel);
          if (done) report.removed.push({ path: rel, processor: String(name) });
          return done;
        },
        /**
         * Writes a part of a new case merged PDF under its waiting name (generated-files.js
         * CASE_MERGED_NEW) and removes it again: the file it replaces is read until the new one is
         * complete. Not reported as produced.
         */
        async stage(relPath, blob) {
          const rel = splitParts(relPath).join('/');
          if (gen.caseLevelKind(rel) !== gen.GENERATED_KINDS.CASE_MERGED_NEW) throw fail(`“${rel}” bekleyen bölüm adı değil.`, 'NOT_GENERATED_NAME');
          return target.write(rel, withContentType(blob, rel));
        },
        async unstage(relPath) {
          const rel = splitParts(relPath).join('/');
          if (gen.caseLevelKind(rel) !== gen.GENERATED_KINDS.CASE_MERGED_NEW) throw fail(`“${rel}” bekleyen bölüm adı değil.`, 'NOT_GENERATED_NAME');
          return typeof target.remove === 'function' ? target.remove(rel) : false;
        },
        /** Copies a waiting part to its own name; the name may have been written in this run before. */
        async place(fromRelPath, relPath) {
          const from = splitParts(fromRelPath).join('/');
          const rel = splitParts(relPath).join('/');
          if (gen.caseLevelKind(from) !== gen.GENERATED_KINDS.CASE_MERGED_NEW || gen.finalPartName(from) !== rel) throw fail(`“${rel}” bekleyen bölümün adı değil.`, 'NOT_GENERATED_NAME');
          const file = await target.read(from);
          if (!file || !file.size) throw fail(`“${from}” okunamadı.`, 'READ_FAILED');
          const res = await target.write(rel, withContentType(file, rel));
          written.add(rel.normalize('NFC').toLocaleLowerCase('tr-TR'));
          report.produced = report.produced.filter((p) => p.path !== rel);
          report.produced.push({ path: rel, size: file.size, processor: String(name), downloadId: res && res.downloadId });
          return res;
        },
        /**
         * Writes a generated file. opts.sourceRelPath names the original a converted copy is made from.
         */
        async emit(relPath, blob, opts = {}) {
          const parts = splitParts(relPath);
          const rel = parts.join('/');
          const sourceRelPath = opts.sourceRelPath ? splitParts(opts.sourceRelPath).join('/') : '';
          if (!gen.isAllowedGeneratedTarget(rel, sourceRelPath)) {
            throw fail(`“${rel}” eklentinin ürettiği dosyalar için ayrılmış bir ad değil.`, 'NOT_GENERATED_NAME');
          }
          if (sourceRelPath && target.canRead && !(await target.exists(sourceRelPath))) {
            throw fail(`Kopyanın özgün evrakı (“${sourceRelPath}”) klasörde yok.`, 'SOURCE_MISSING');
          }
          const fullLength = [job.rootFolderName || '', job.caseFolderName || '', rel].filter(Boolean).join('/').length;
          if (fullLength > maxLen) {
            throw fail(`“${rel}” için dosya yolu ${maxLen} karakteri aşıyor.`, 'PATH_TOO_LONG');
          }
          const key = rel.normalize('NFC').toLocaleLowerCase('tr-TR');
          if (written.has(key)) throw fail(`“${rel}” bu çalışmada zaten üretildi.`, 'DUPLICATE_OUTPUT');
          if (!blob || typeof blob.size !== 'number') throw fail('Üretilen dosyanın içeriği yok.', 'EMPTY_OUTPUT');
          const res = await target.write(rel, withContentType(blob, rel));
          written.add(key);
          report.produced.push({ path: rel, size: blob.size, processor: String(name), downloadId: res && res.downloadId });
          return res;
        }
      };
      try {
        await proc.run(ctx);
      } catch (err) {
        report.errors.push({
          processor: String(name),
          code: (err && err.code) || 'STEP_FAILED',
          message: (err && err.message) || 'İşlem adımı tamamlanamadı.'
        });
      }
      // The caller may change the target after a step (originals waiting for their merged PDF are
      // settled once it is written; the next steps see the folder as it is then).
      if (hooks && typeof hooks.afterStep === 'function') {
        const next = await hooks.afterStep(String(name), shared, report);
        if (next) target = next;
      }
    }
    report.ok = report.errors.length === 0;
    report.results = {};
    for (const key of RESULT_KEYS) {
      if (!shared[key]) continue;
      try {
        report.results[key] = JSON.parse(JSON.stringify(shared[key]));
      } catch {
        // not plain data: left out
      }
    }
    return report;
  }

  const exported = {
    DEFAULT_MAX_RELATIVE_PATH,
    registerProcessor,
    unregisterProcessor,
    listProcessors,
    isProcessableOriginal,
    createFolderTarget,
    createDownloadsTarget,
    runPostProcess
  };

  ns.postprocess = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
