/**
 * Post-processing steps (postprocess.js) of the merged PDFs (merged-pdf.js):
 *  - "document-merged-pdf": for every document that has attachments, one PDF of the main document,
 *    its attachments and the contents of its archives, next to its files ("<name>-birlesik.pdf")
 *    or in its own folder ("birlesik.pdf");
 *  - "case-merged-pdf": the whole case in one PDF ("dava-dosyasi-birlesik.pdf"), in parts when it
 *    is too large ("-1", "-2", …). Progress and stopping: job.onProgress, job.signal (the merge page
 *    runs the step in its own context).
 *
 * Both read the files back, so they run only where the files can be read (a folder chosen by the
 * user, the folder-sync page). A merged PDF whose inputs and settings have not changed is not made
 * again (fingerprint in the file); a PDF of that name without Kâtip's mark is never replaced; parts
 * left from an earlier, larger merge are removed (only files carrying Kâtip's mark).
 *
 * A case merged PDF that holds files no longer in the folder is made again from its own pages
 * (merged-map.js): new documents go to their place in time, documents no longer in UYAP's list stay.
 * The new parts are written under waiting names, checked, and only then put in place of the old ones
 * (replaceParts); when that is interrupted, the next run ends it first (finishReplacement).
 *
 * job.data: as for the case index (case-index-steps.js), plus
 *   mergeOptions   merged-pdf.js normalizeOptions, plus insertNew (false: a case merged PDF that holds
 *                  files no longer in the folder is left as it is)
 *   mergeLeaveOut  documents no longer in UYAP's list that the user chose to take out of the case
 *                  merged PDF: their files' paths as the PDF lists them (merged-map.js leaveOut)
 *   approvedArchives  relative paths of archives the user approved past the automatic limits
 * Results: ctx.shared.documentMerged, ctx.shared.caseMerged; each lists the files whose content is in
 * the merged PDFs it wrote or found up to date (inPdf: paths relative to the case folder) and the
 * attachments to be saved under a new number (renames). A document's merged PDF that lists files no
 * longer in the folder (their originals were not kept) is never made again: it could not be made
 * whole. That
 * the case merged PDF lists them too changes nothing for a document's merged PDF: only the other way
 * round, a document's merged PDF can stand for its files in the case merge.
 */
(function initKatipMergedPdfSteps(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function dep(name, file) {
    if (ns[name]) return ns[name];
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require(file);
    throw new Error(`${file} yüklenmemiş.`);
  }

  function stepNames() {
    if (ns.CASE_OUTPUT_STEPS) return ns.CASE_OUTPUT_STEPS;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('../shared/constants.js').CASE_OUTPUT_STEPS;
    return { DOCUMENT_MERGED: 'document-merged-pdf', CASE_MERGED: 'case-merged-pdf', CASE_MERGED_CHECK: 'case-merged-check' };
  }

  function generatedRules() {
    if (ns.GENERATED_NAMES) return ns;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('../shared/generated-files.js');
    throw new Error('generated-files.js yüklenmemiş.');
  }
  const generatedNames = () => generatedRules().GENERATED_NAMES;

  const STEP_DOCUMENT = stepNames().DOCUMENT_MERGED;
  const STEP_CASE = stepNames().CASE_MERGED;
  const STEP_CHECK = stepNames().CASE_MERGED_CHECK || 'case-merged-check';

  function norm(p) {
    return String(p || '').normalize('NFC').toLocaleLowerCase('tr-TR');
  }

  /** Names a disk holds as one file: Windows and macOS take I and i for the same letter, Turkish or not. */
  const plain = (p) => String(p || '').normalize('NFC').toLowerCase();

  /** Whether two names are one file: written over under the one, it must not be removed under the other. */
  const sameName = (a, b) => norm(a) === norm(b) || plain(a) === plain(b);

  function escapeRe(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** Files on disk that are this merged PDF or one of its parts: "<stem>.pdf", "<stem>-<n>.pdf". */
  function partFilesOf(files, relPath) {
    const stem = relPath.replace(/\.pdf$/i, '');
    const re = new RegExp(`^${escapeRe(norm(stem))}(-\\d+)?\\.pdf$`);
    const same = new RegExp(`^${escapeRe(plain(stem))}(-\\d+)?\\.pdf$`);
    return files.filter((f) => re.test(norm(f.path)) || same.test(plain(f.path)));
  }

  function envOf(ctx) {
    const data = ctx.data || {};
    return {
      readFile: (rel) => ctx.readOriginal(rel),
      isHeld: (rel) => typeof ctx.isHeld === 'function' && ctx.isHeld(rel),
      loadFont: dep('udfPdfStep', './udf-pdf-step.js').loadFont,
      XLSX: root.XLSX || null,
      approved: new Set(Array.isArray(data.approvedArchives) ? data.approvedArchives : []),
      signal: ctx.job && ctx.job.signal,
      onProgress: ctx.job && typeof ctx.job.onProgress === 'function' ? ctx.job.onProgress : null,
      now: new Date()
    };
  }

  /**
   * Whether a merged PDF must be made: 'make', 'upToDate' or 'notOurs' (a file of that name that
   * Kâtip did not make; it is never replaced).
   */
  async function existingState(ctx, files, relPath, fingerprint, { fromDocuments = false } = {}) {
    const mp = dep('mergedPdf', './merged-pdf.js');
    const own = partFilesOf(files, relPath);
    if (!own.length) return { state: 'make', own, inPdf: [], mustHold: [] };
    const pm = dep('pdfMerge', './pdf-merge.js');
    let upToDate = true;
    let parts = 0;
    const onDisk = new Set(files.map((f) => norm(f.path)));
    const inPdf = [];
    // The same files with the content the PDF says they have (held-originals.js settle)
    const listed = {};
    let kept = false;
    // Listed files that are not in the folder: a PDF written in place of this one must hold them.
    const mustHold = [];
    // Files listed by the documents' merged PDFs (fromDocuments: the case merge takes them from
    // there): read once, when a listed file is not in the folder.
    let elsewhere = null;
    const listedElsewhere = async (p) => {
      if (!fromDocuments) return false;
      if (!elsewhere) {
        elsewhere = new Set();
        const ownSet = new Set(own.map((f) => norm(f.path)));
        for (const f of files) {
          if (!mp.isMergedPdfName(f.path) || ownSet.has(norm(f.path))) continue;
          const l = await mp.readMergedFileList(await ctx.readOriginal(f.path)).catch(() => null);
          if (!l) continue;
          const pre = l.own && norm(f.path).endsWith(norm(l.own)) ? f.path.slice(0, f.path.length - l.own.length) : '';
          for (const x of l.files) elsewhere.add(norm(pre + x.path));
        }
      }
      return elsewhere.has(norm(p));
    };
    for (const f of own) {
      const file = await ctx.readOriginal(f.path);
      const mark = await mp.readMergedMark(file);
      if (!mark || mark.empty) {
        upToDate = false;
        continue;
      }
      if (!mark.version) return { state: 'notOurs', own, path: f.path };
      const list = await mp.readMergedFileList(file).catch(() => null);
      if (list) {
        const prefix = list.own && norm(f.path).endsWith(norm(list.own)) ? f.path.slice(0, f.path.length - list.own.length) : '';
        for (const x of list.files) {
          inPdf.push(prefix + x.path);
          listed[prefix + x.path] = x.sha256 || '';
          if (onDisk.has(norm(prefix + x.path))) continue;
          mustHold.push({ path: prefix + x.path, sha256: x.sha256 });
          if (!kept && !(await listedElsewhere(prefix + x.path))) kept = true;
        }
      } else {
        // Made by Kâtip, but damaged or saved again by another program: what it holds cannot be told, and
        // some of it may be in no other file
        kept = true;
        upToDate = false;
      }
      if (mark.source !== fingerprint || mark.version < mp.MERGED_VERSION || !mark.parts) upToDate = false;
      else if (!sameName(pm.partFileName(relPath, mark.part - 1, mark.parts), f.path)) upToDate = false;
      parts = parts || mark.parts;
    }
    // Up to date only when every part of the same merge is there, and nothing else.
    if (upToDate && own.length !== parts) upToDate = false;
    // Files of it are only in it now (their originals were not kept): it cannot be made from the
    // folder alone.
    if (kept) return { state: 'kept', own, inPdf, listed, mustHold, same: upToDate };
    return { state: upToDate ? 'upToDate' : 'make', own, inPdf, listed, mustHold };
  }

  /** Writes the parts, then removes parts of an earlier merge that are no longer made. */
  async function writeParts(ctx, relPath, parts, own) {
    const pm = dep('pdfMerge', './pdf-merge.js');
    const written = [];
    for (let i = 0; i < parts.length; i++) {
      const name = pm.partFileName(relPath, i, parts.length);
      await ctx.emit(name, new Blob([parts[i].bytes], { type: 'application/pdf' }));
      written.push(name);
    }
    await removeStale(ctx, own, written);
    return written;
  }

  async function removeStale(ctx, own, written) {
    const mp = dep('mergedPdf', './merged-pdf.js');
    for (const f of own) {
      if (written.some((w) => sameName(w, f.path))) continue;
      const mark = await mp.readMergedMark(await ctx.readOriginal(f.path));
      if (mark && mark.version > 0) await ctx.removeGenerated(f.path);
    }
  }

  /**
   * The case merged PDF in the folder, with the pages of its documents (merged-map.js): null when
   * there is none, readable: false when a part of it has no page map
   * or list of files.
   */
  async function readOldCase(ctx, files, target) {
    const mp = dep('mergedPdf', './merged-pdf.js');
    const parts = [];
    for (const f of partFilesOf(files, target)) {
      const file = await ctx.readOriginal(f.path);
      const mark = await mp.readMergedMark(file);
      if (!mark || !mark.version) continue;
      const entries = await mp.readPageMap(file).catch(() => null);
      const list = await mp.readMergedFileList(file).catch(() => null);
      if (!entries || !list) return { readable: false, old: null };
      parts.push({ path: f.path, source: mark.source, entries, list });
    }
    return parts.length ? { readable: true, old: dep('mergedMap', './merged-map.js').assemble(parts) } : null;
  }

  /** The waiting parts of a new case merged PDF: [{ path, final, mark }]. */
  async function waitingParts(ctx, files) {
    const rules = generatedRules();
    const mp = dep('mergedPdf', './merged-pdf.js');
    const out = [];
    for (const f of files) {
      if (rules.caseLevelKind(f.path) !== rules.GENERATED_KINDS.CASE_MERGED_NEW) continue;
      out.push({ path: f.path, final: rules.finalPartName(f.path), mark: await mp.readMergedMark(await ctx.readOriginal(f.path)) });
    }
    return out;
  }

  /** The files listed by merged PDFs (paths and SHA-256). */
  async function listedIn(ctx, paths) {
    const mp = dep('mergedPdf', './merged-pdf.js');
    const out = { paths: new Set(), shas: new Set() };
    for (const p of paths) {
      const list = await mp.readMergedFileList(await ctx.readOriginal(p)).catch(() => null);
      for (const x of (list && list.files) || []) {
        out.paths.add(norm(x.path));
        out.shas.add(x.sha256);
      }
    }
    return out;
  }

  /**
   * Puts waiting parts in place of the old ones: each is copied to its name and then removed, so at
   * every moment the new parts are all there under one name or the other. Old parts that have no
   * successor go last.
   */
  async function putInPlace(ctx, waiting, old) {
    for (const w of waiting) {
      await ctx.place(w.path, w.final);
      await ctx.unstage(w.path);
    }
    await removeStale(ctx, old, waiting.map((w) => w.final));
  }

  /**
   * Ends a replacement that was interrupted (the page was closed, the computer went off). Parts that
   * had not all been written are removed: the old PDF is whole then.
   * @returns {Promise<boolean>} whether the folder changed
   */
  async function finishReplacement(ctx, files, target) {
    const waiting = await waitingParts(ctx, files);
    if (!waiting.length) return false;
    const mp = dep('mergedPdf', './merged-pdf.js');
    const own = partFilesOf(files, target);
    const source = waiting[0].mark ? waiting[0].mark.source : '';
    const total = waiting[0].mark ? waiting[0].mark.parts : 0;
    const placed = [];
    for (const f of own) {
      const mark = await mp.readMergedMark(await ctx.readOriginal(f.path));
      if (mark && mark.source === source && mark.parts === total) placed.push({ path: f.path, mark });
    }
    // The parts are written in order and only then put in place: without the last one the writing did not end,
    // and the old PDF is whole, also when it was made from the same files (a document was to be taken out).
    const lastWritten = waiting.some((w) => w.mark && w.mark.parts > 0 && w.mark.part === w.mark.parts);
    if (!lastWritten && total > 0 && new Set(placed.map((p) => p.mark.part)).size === total) {
      for (const w of waiting) await ctx.unstage(w.path);
      return true;
    }
    const waitingOk = Boolean(source) && total > 0 && waiting.every((w) => w.mark && w.mark.source === source && w.mark.parts === total);
    const numbers = new Set([...waiting.filter((w) => w.mark).map((w) => w.mark.part), ...placed.filter((p) => !waiting.some((w) => sameName(w.final, p.path))).map((p) => p.mark.part)]);
    if (waitingOk && numbers.size === total) {
      const rest = own.filter((f) => !placed.some((p) => p.path === f.path) && !waiting.some((w) => sameName(w.final, f.path)));
      await putInPlace(ctx, waiting, rest);
      return true;
    }
    // Not all of them were written. When none has taken an old one's place, the old PDF is whole.
    if (!placed.length) {
      for (const w of waiting) await ctx.unstage(w.path);
      return true;
    }
    const err = new Error(`Önceki birleştirmede yeni bölümlerin yerine konması yarım kalmış ve bir bölüm bulunamıyor. Klasördeki “….yeni.pdf” dosyalarına dokunulmadı: ${waiting.map((w) => w.path).join(', ')}.`);
    err.code = 'REPLACE_INCOMPLETE';
    throw err;
  }

  /**
   * Checks the waiting parts against what they replace, then puts them in place. Nothing of the old
   * PDF has been touched when the check fails.
   */
  async function replaceParts(ctx, waiting, ex, r) {
    const mp = dep('mergedPdf', './merged-pdf.js');
    for (const [i, w] of waiting.entries()) {
      const file = await ctx.readOriginal(w.path);
      const mark = await mp.readMergedMark(file);
      if (!file || file.size !== r.parts[i].size || !mark || mark.source !== r.fingerprint || mark.part !== i + 1 || mark.parts !== waiting.length || !(await mp.readPageMap(file))) {
        const err = new Error(`Yeni birleşik PDF denetlenemedi (“${w.final}”); önceki birleşik PDF değiştirilmedi.`);
        err.code = 'CHECK_FAILED';
        throw err;
      }
    }
    const listed = await listedIn(ctx, waiting.map((w) => w.path));
    if (r.files.some((f) => !listed.paths.has(norm(f.path)))) {
      const err = new Error('Yeni birleşik PDF’in dosya listesi eksik; önceki birleşik PDF değiştirilmedi.');
      err.code = 'CHECK_FAILED';
      throw err;
    }
    await putInPlace(ctx, waiting, ex.own);
  }

  /**
   * Archive contents written next to the archive (settings: off / only what could not go into the
   * merged PDF / all), while the merge has the archive open. A file of that name is never replaced.
   */
  function extractor(ctx, files, state) {
    const options = (ctx.data && ctx.data.mergeOptions) || {};
    const mode = options.extractArchives || 'off';
    if (mode === 'off') return null;
    const step = dep('udfPdfStep', './udf-pdf-step.js');
    const onDisk = new Set(files.flatMap((f) => [norm(f.path), plain(f.path)]));
    const done = new Set();
    const prefixLength = [ctx.job && ctx.job.rootFolderName, ctx.caseFolderName].filter(Boolean).join('/').length + 1;
    return async ({ path, analysis, unmerged }) => {
      if (done.has(norm(path))) return;
      done.add(norm(path));
      const all = step.planExtraction(analysis, path, unmerged, { mode, fullPrefixLength: prefixLength });
      const planned = all.filter((x) => !onDisk.has(norm(x.path)) && !onDisk.has(plain(x.path)));
      const ex = await step.writeExtracted(ctx, planned, path);
      for (const w of ex.written) onDisk.add(norm(w.path)).add(plain(w.path));
      state.extracted.push(...ex.written);
      state.extractFailed.push(...ex.failed);
      // Every content that is not in the PDF is now next to the archive (written or already there)
      return {
        covered: await step.isWhollyExtracted(unmerged, all, {
          written: ex.written.map((w) => w.path),
          failed: ex.failed.length,
          readFile: (p) => ctx.readOriginal(p)
        })
      };
    };
  }

  function register() {
    const pp = dep('postprocess', './postprocess.js');
    const steps = dep('caseIndexSteps', './case-index-steps.js');
    const mp = dep('mergedPdf', './merged-pdf.js');

    pp.registerProcessor(STEP_DOCUMENT, {
      label: 'Evrakların birleşik PDF’leri',
      async run(ctx) {
        const state = { made: [], upToDate: 0, kept: 0, notOurs: [], failed: [], approvals: [], unmerged: [], extracted: [], extractFailed: [], inPdf: [], inPdfListed: {}, renames: [], excluded: 0, variants: [] };
        ctx.shared.documentMerged = state;
        if (!ctx.canReadOriginals) {
          ctx.skip('Chrome indirme klasöründeki dosyalar eklenti tarafından okunamadığı için evrakların birleşik PDF’leri bu indirmede oluşturulmadı; klasör eşitleme sayfasında dava klasörü seçildiğinde oluşturulur.');
          return;
        }
        const model = await steps.caseModel(ctx);
        const files = await ctx.listFiles();
        const env = { ...envOf(ctx), onArchive: extractor(ctx, files, state) };
        const options = (ctx.data && ctx.data.mergeOptions) || {};
        for (const g of mp.groupDocuments(model)) {
          await new Promise((r) => setTimeout(r, 0)); // other extension pages (the popup) share this thread
          if (!g.attachments.some((a) => a.path)) continue; // only documents with attachments
          const source = (g.main && g.main.path) || g.attachments.find((a) => a.path).path;
          const target = mp.mergedDocumentPath(source);
          if (!target) continue;
          try {
            const fingerprint = await mp.fingerprintGroups([g], env, options, 'document');
            const ex = await existingState(ctx, files, target, fingerprint);
            // Some of the document's files are only in a merged PDF (this one or the case's): one made
            // of the rest would be missing them.
            if (ex.state === 'make' && [g.main, ...g.attachments].some((r) => r && !r.path && r.mergedIn)) ex.state = 'kept';
            if (ex.state === 'notOurs') {
              state.notOurs.push(ex.path);
              continue;
            }
            if (ex.state === 'upToDate' || ex.state === 'kept') {
              if (ex.state === 'kept') state.kept += 1;
              else state.upToDate += 1;
              state.inPdf.push(...ex.inPdf);
              Object.assign(state.inPdfListed, ex.listed);
              continue;
            }
            const r = await mp.buildDocumentMerge(g, env, { ...options, fingerprint, outputPath: target });
            // Nothing of the document goes into a PDF (data files only): no empty PDF is written.
            if (!(r.doc.pages > 0)) {
              state.excluded += r.doc.excluded.length;
              continue;
            }
            const written = await writeParts(ctx, target, r.parts, ex.own);
            state.made.push({ path: written[0], parts: written, pages: r.parts.reduce((s, p) => s + p.pages, 0) });
            state.inPdf.push(...r.files.map((f) => f.path));
            state.renames.push(...r.renames);
            state.variants.push(...r.doc.variants.map((v) => ({ ...v, document: mp.documentTitle(g, false) })));
            state.excluded += r.doc.excluded.length;
            state.approvals.push(...r.doc.approvals);
            state.unmerged.push(...r.doc.unmerged.map((u) => ({ path: u.path, inner: u.inner, title: u.title, reason: u.reason })));
          } catch (err) {
            if (err && err.code === 'ABORTED') throw err;
            state.failed.push({ path: target, message: (err && err.message) || 'Birleşik PDF oluşturulamadı.' });
          }
        }
        if (state.made.length || state.extracted.length) ctx.shared.caseIndexModel = null;
        for (const e of state.extractFailed) state.failed.push({ path: e.path, message: e.message });
        if (state.failed.length) {
          const err = new Error(`${state.failed.length} evrakın birleşik PDF’i oluşturulamadı: ${state.failed.map((x) => `${x.path} (${x.message})`).join('; ')}`);
          err.code = 'DOCUMENT_MERGE_FAILED';
          throw err;
        }
      }
    });

    pp.registerProcessor(STEP_CASE, {
      label: 'Dava dosyasının birleşik PDF’i',
      async run(ctx) {
        // keptWhy (when kept): 'off' (insertNew), 'noMap' (made without a page map), 'wouldLose',
        // 'shared' (what the user chose to take out also stands for a document that stays)
        // leftOut: titles of the documents taken out
        const state = { parts: [], upToDate: false, kept: false, keptWhy: '', gone: [], leftOut: [], goneNew: 0, newDocuments: 0, newAttachments: 0, inserted: false, notOurs: '', approvals: [], unmerged: [], missing: [], extracted: [], extractFailed: [], inPdf: [], renames: [] };
        ctx.shared.caseMerged = state;
        if (!ctx.canReadOriginals) {
          ctx.skip('Chrome indirme klasöründeki dosyalar eklenti tarafından okunamadığı için dava dosyasının birleşik PDF’i bu indirmede oluşturulmadı; klasör eşitleme sayfasında dava klasörü seçildiğinde oluşturulur.');
          return;
        }
        const options = (ctx.data && ctx.data.mergeOptions) || {};
        const target = generatedNames().CASE_MERGED_PDF;
        let files = await ctx.listFiles();
        if (await finishReplacement(ctx, files, target)) {
          files = await ctx.listFiles();
          ctx.shared.caseIndexModel = null;
        }
        const model = await steps.caseModel(ctx);
        const env = { ...envOf(ctx), onArchive: extractor(ctx, files, state) };
        if (env.onProgress) env.onProgress({ phase: 'check', done: 0, total: 0 });
        const fingerprint = await mp.fingerprintGroups(mp.groupDocuments(model), env, options, 'case');
        const ex = await existingState(ctx, files, target, fingerprint, { fromDocuments: true });
        if (ex.state === 'notOurs') {
          state.notOurs = ex.path;
          const err = new Error(`“${ex.path}” adlı dosya Kâtip tarafından oluşturulmadığı için üzerine yazılmadı.`);
          err.code = 'NOT_OURS';
          throw err;
        }
        const before = await readOldCase(ctx, files, target);
        const old = before && before.readable ? before.old : null;
        const cmp = old ? dep('mergedMap', './merged-map.js').compare(mp.groupDocuments(model), old) : null;
        state.newDocuments = cmp ? cmp.newDocuments : 0;
        state.newAttachments = cmp ? cmp.newAttachments : 0;
        const gone = cmp ? goneOf(cmp) : [];
        const wanted = (ctx.data && Array.isArray(ctx.data.mergeLeaveOut) && ctx.data.mergeLeaveOut) || [];
        const leftOut = cmp && wanted.length ? dep('mergedMap', './merged-map.js').leaveOut(cmp, wanted) : new Set();
        const keepAsIs = (why) => {
          state.upToDate = true;
          state.inserted = false;
          state.kept = Boolean(why);
          state.keptWhy = why;
          state.parts = ex.own.map((f) => ({ name: f.path, size: f.size }));
          state.inPdf = ex.inPdf;
          state.inPdfListed = ex.listed;
          state.gone = gone.map((x) => x.title);
        };
        const force = Boolean(ctx.data && ctx.data.mergeForce);
        if ((ex.state === 'upToDate' || (ex.state === 'kept' && ex.same)) && !force && !leftOut.size) return keepAsIs('');
        if (ex.state === 'kept' && options.insertNew === false) return keepAsIs('off');
        if (ex.state === 'kept' && !old) return keepAsIs('noMap');
        // Pages of the old PDF are needed until the new one is complete: it is written beside it.
        const fromOld = Boolean(cmp && (ex.state === 'kept' || cmp.carry.size || cmp.goneDocs.length || cmp.goneFiles.size || leftOut.size));
        state.inserted = fromOld;
        // So are the parts of any PDF that replaces another: stopped halfway, they would stand mixed
        const beside = fromOld || ex.own.length > 0;
        const written = [];
        const waiting = [];
        // Converted documents wait on disk between the passes (in memory where that is not possible).
        const store = (await mp.createOpfsStore().catch(() => null)) || mp.createMemoryStore();
        let r;
        try {
          r = await mp.buildCaseMerge(model, {
            ...env,
            store,
            write: async (name, bytes) => {
              const blob = new Blob([bytes], { type: 'application/pdf' });
              if (beside) {
                const path = generatedRules().newPartName(name);
                waiting.push({ path, final: name });
                await ctx.stage(path, blob);
                return;
              }
              await ctx.emit(name, blob);
              written.push(name);
            }
          }, { ...options, fingerprint, mustHold: ex.mustHold.filter((f) => !leftOut.has(norm(f.path))), old: fromOld ? old : null, leaveOut: leftOut.size ? wanted : null });
        } catch (err) {
          // Stopped, no room on the disk …: the old PDF has not been touched.
          for (const w of waiting) await ctx.unstage(w.path).catch(() => {});
          if (!err || err.code !== 'WOULD_LOSE') throw err;
          return keepAsIs(leftOut.size ? 'shared' : 'wouldLose');
        }
        if (beside) {
          try {
            await replaceParts(ctx, waiting, ex, r);
          } catch (err) {
            if (err && err.code === 'CHECK_FAILED') for (const w of waiting) await ctx.unstage(w.path).catch(() => {});
            throw err;
          }
        } else {
          await removeStale(ctx, ex.own, written);
        }
        state.gone = r.gone.map((x) => x.title);
        state.leftOut = gone.filter((x) => x.paths.some((p) => leftOut.has(norm(p)))).map((x) => x.title);
        state.goneNew = r.gone.filter((x) => x.isNew).length;
        state.parts = r.parts;
        state.approvals = r.approvals;
        state.unmerged = r.unmerged.map((u) => ({ path: u.path, inner: u.inner, title: u.title, reason: u.reason }));
        state.variants = r.variants;
        state.missing = r.missing;
        state.inPdf = r.files.map((f) => f.path);
        state.renames = r.renames;
        ctx.shared.caseIndexModel = null;
        if (state.extractFailed.length) {
          const err = new Error(`Arşivden çıkarılamayan dosyalar: ${state.extractFailed.map((x) => `${x.path} (${x.message})`).join('; ')}`);
          err.code = 'EXTRACT_FAILED';
          throw err;
        }
      }
    });

    // What a case merge would find, for the merge page before it is started: nothing is written.
    // ctx.shared.caseCheck: { exists, onlyInPdf (it holds files no longer in the folder), readable
    // (it has a page map), newDocuments, newAttachments, gone: [{ title, paths }] }
    pp.registerProcessor(STEP_CHECK, {
      label: 'Var olan birleşik PDF’in denetimi',
      async run(ctx) {
        const out = { exists: false, onlyInPdf: false, readable: true, newDocuments: 0, newAttachments: 0, gone: [] };
        ctx.shared.caseCheck = out;
        if (!ctx.canReadOriginals) return;
        const files = await ctx.listFiles();
        const before = await readOldCase(ctx, files, generatedNames().CASE_MERGED_PDF);
        if (!before) return;
        out.exists = true;
        out.readable = before.readable;
        out.onlyInPdf = (await existingState(ctx, files, generatedNames().CASE_MERGED_PDF, '', { fromDocuments: true })).state === 'kept';
        if (!before.old) return;
        const model = await steps.caseModel(ctx);
        const cmp = dep('mergedMap', './merged-map.js').compare(mp.groupDocuments(model), before.old);
        out.newDocuments = cmp.newDocuments;
        out.newAttachments = cmp.newAttachments;
        out.gone = goneOf(cmp);
      }
    });
  }

  /**
   * Documents (files of listed documents) that are in the old PDF and no longer in UYAP's list:
   * [{ title, paths }], paths: their files as the PDF lists them.
   */
  function goneOf(cmp) {
    const mp = dep('mergedPdf', './merged-pdf.js');
    return [
      ...cmp.goneDocs.map(({ doc, records }) => ({ title: mp.documentTitle({ date: doc.date, label: doc.label, globalNo: doc.globalNo }, false), paths: records.map((r) => r.path) })),
      ...[...cmp.goneFiles].filter(([g]) => dep('mergedMap', './merged-map.js').goneIsKnown(g)).flatMap(([g, records]) => records.map((r) => ({ title: `${mp.documentTitle(g, false)} › ${r.title}`, paths: [r.path] })))
    ];
  }

  register();

  const exported = { STEP_DOCUMENT, STEP_CASE, STEP_CHECK, register, partFilesOf };
  ns.mergedPdfSteps = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
