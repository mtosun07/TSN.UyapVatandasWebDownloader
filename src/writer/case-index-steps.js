/**
 * Post-processing steps of the case folder (postprocess.js):
 *  - "case-index":       dizin.html and dizin.csv, in both targets; taraflar.txt as well when the
 *                        parties of the case were read (Taraf Bilgileri), and
 *                        dosya_ayrinti_bilgileri.txt when the Dosya Ayrıntı Bilgileri tab was read;
 *  - "integrity-report": butunluk-raporu.txt with the SHA-256 of every document, only where the
 *                        files can be read back (a folder chosen by the user). In Chrome's download
 *                        folder the step is skipped; the report is then made on the folder-sync page
 *                        when the case folder is picked there.
 * Both files are replaced on every run.
 *
 * job.data: {
 *   caseTitle, rootFolderName, appVersion, generatedAt,
 *   documents: naming.describeIndexDocuments(...) records (+ runOutcome),
 *   parties:   { total, rows: [{ rol, tipi, adi, vekil }] } or null when they were not read
 *   details:   { fields: [{ label, value }] } or null when the Dosya Ayrıntı Bilgileri tab was not read
 * }
 * Loaded in the writer document and on the folder-sync page; in Node through require.
 */
(function initKatipCaseIndexSteps(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function load() {
    if (ns.postprocess && ns.caseIndex && typeof ns.GENERATED_NAMES === 'object') {
      return { pp: ns.postprocess, ci: ns.caseIndex, names: ns.GENERATED_NAMES };
    }
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return {
        pp: require('./postprocess.js'),
        ci: require('../shared/case-index.js'),
        names: require('../shared/generated-files.js').GENERATED_NAMES
      };
    }
    throw new Error('Dizin adımları için gereken dosyalar yüklenmemiş.');
  }

  function stepNames() {
    if (ns.CASE_OUTPUT_STEPS) return ns.CASE_OUTPUT_STEPS;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('../shared/constants.js').CASE_OUTPUT_STEPS;
    }
    return { INDEX: 'case-index', REPORT: 'integrity-report' };
  }

  const STEP_INDEX = stepNames().INDEX;
  const STEP_REPORT = stepNames().REPORT;
  const CASE_STEPS = Object.freeze([STEP_INDEX, STEP_REPORT]);

  async function model(ctx, ci) {
    if (!ctx.shared.caseIndexModel) {
      const data = ctx.data || {};
      let files = await ctx.listFiles();
      // Files whose originals were not kept count as the document's file through the merged PDF's list.
      const mp = ns.mergedPdf || (typeof module === 'object' && module.exports && typeof require === 'function' ? require('./merged-pdf.js') : null);
      if (ctx.canReadOriginals && mp) {
        files = await mp.addMergedListings(files, (p) => ctx.readOriginal(p));
        // PDFs Kâtip made from one file tell the fields with different values themselves.
        for (const f of files) {
          if (f.inMerged || !f.size || !/\.pdf$/i.test(f.path)) continue;
          const found = await mp.readPdfVariants(await ctx.readOriginal(f.diskPath || f.path).catch(() => null)).catch(() => []);
          if (found.length) f.variants = found;
        }
      }
      ctx.shared.caseIndexModel = ci.buildCaseIndexModel({
        caseTitle: data.caseTitle,
        caseFolderName: ctx.caseFolderName,
        rootFolderName: data.rootFolderName || (ctx.job && ctx.job.rootFolderName),
        appVersion: data.appVersion,
        generatedAt: data.generatedAt,
        documents: data.documents,
        parties: data.parties || null,
        details: data.details || null,
        files
      });
    }
    return ctx.shared.caseIndexModel;
  }

  function register() {
    const { pp, ci, names } = load();

    pp.registerProcessor(STEP_INDEX, {
      label: 'Dava dosyası dizini',
      async run(ctx) {
        const m = await model(ctx, ci);
        ctx.shared.caseIndex = { variants: m.counts.variants };
        // One file that cannot be written does not keep the others from being written.
        const failed = [];
        const emit = (name, text, type) => ctx.emit(name, new Blob([text], { type })).catch((err) => {
          failed.push(`${name}: ${(err && err.message) || err}`);
        });
        await emit(names.CASE_INDEX_HTML, ci.renderIndexHtml(m), 'text/html;charset=utf-8');
        await emit(names.CASE_INDEX_CSV, ci.renderIndexCsv(m), 'text/csv;charset=utf-8');
        if (m.parties) {
          const data = ctx.data || {};
          const text = ci.renderPartiesText(m.parties, { caseTitle: data.caseTitle, generatedAt: data.generatedAt, appVersion: data.appVersion });
          await emit(names.PARTIES, text, 'text/plain;charset=utf-8');
        }
        if (m.details) {
          const data = ctx.data || {};
          const text = ci.renderCaseDetailsText(m.details, { caseTitle: data.caseTitle, generatedAt: data.generatedAt, appVersion: data.appVersion });
          await emit(names.CASE_DETAILS, text, 'text/plain;charset=utf-8');
        }
        if (failed.length) throw new Error(failed.join(' '));
      }
    });

    pp.registerProcessor(STEP_REPORT, {
      label: 'Bütünlük raporu',
      async run(ctx) {
        if (!ctx.canReadOriginals) {
          ctx.skip('Chrome indirme klasöründeki dosyalar eklenti tarafından okunamadığı için bütünlük raporu bu indirmede üretilmedi; klasör eşitleme sayfasında dava klasörü seçildiğinde üretilir.');
          return;
        }
        const m = await model(ctx, ci);
        const hashes = new Map();
        for (const row of m.rows) {
          if (!row.path || hashes.has(row.path)) continue;
          try {
            const file = await ctx.readOriginal(row.path);
            if (file) hashes.set(row.path, await ci.sha256HexOf(file));
          } catch {
            // listed in the report as unreadable
          }
        }
        await ctx.emit(names.INTEGRITY_REPORT, new Blob([ci.renderIntegrityReport(m, hashes)], { type: 'text/plain;charset=utf-8' }));
      }
    });
  }

  register();

  // register is exported so tests can register the steps again after clearing the registry.
  /** The case index model of a run (built once, shared by the steps; merged-pdf-steps.js uses it too). */
  function caseModel(ctx) {
    return model(ctx, load().ci);
  }

  const exported = { STEP_INDEX, STEP_REPORT, CASE_STEPS, register, caseModel };
  ns.caseIndexSteps = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
