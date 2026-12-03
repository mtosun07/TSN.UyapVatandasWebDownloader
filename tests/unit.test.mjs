import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const constants = require('../src/shared/constants.js');
const naming = require('../src/shared/naming.js');
const signature = require('../src/shared/signature.js');

test('sanitizeSegment strips illegal Windows characters, reserved names, and trailing dots', () => {
  assert.equal(naming.sanitizeSegment('CON', 40), '_CON');
  assert.equal(naming.sanitizeSegment('lpt1.txt', 40), '_lpt1.txt');
  assert.equal(naming.sanitizeSegment('Genel: Müzekkere*?<>| "Test"... ', 60), 'Genel Müzekkere Test');
  assert.equal(naming.sanitizeSegment('2024/999 - Örnek Mahkemesi', 60), '2024-999 - Örnek Mahkemesi');
});

test('normalizeTurkishDateToIso converts DD/MM/YYYY to YYYY-MM-DD', () => {
  assert.equal(naming.normalizeTurkishDateToIso('27/11/2026'), '2026-11-27');
  assert.equal(naming.normalizeTurkishDateToIso('Genel Müzekkere 04/05/2025'), '2025-05-04');
  assert.equal(naming.normalizeTurkishDateToIso('Tarihsiz Evrak'), '');
});

// ---------------------------------------------------------------------------
// Folder layout and file naming
// ---------------------------------------------------------------------------
const CASE = {
  title: '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası',
  caseNo: '2024/999',
  courtName: 'Örnek 1. Asliye Hukuk Mahkemesi',
  caseType: 'Hukuk Dava Dosyası'
};
const ROOT_NODE = 'Örnek 1. Asliye Hukuk Mahkemesi 2024/999';
const ESAS = ['Tüm Evraklar', '2024/999 (Hukuk Dava Dosyası)'];

function tip(no, date) {
  return { birimEvrakNo: no, onayTarihi: date, sistemTarihi: date };
}

/** A realistic slice of a UYAP tree, in tree order (recent folder first, as in the portal). */
function sampleTree() {
  return [
    { ref: 'r1', label: 'Genel Müzekkere 16/04/2024', meta: tip('1101', '16/04/2024'), inMemoryEvrakId: 'E1',
      folderSegments: [ROOT_NODE, 'Dosyaya Eklenen Son 20 Evrak'], inRecentFolder: true, childCount: 1 },
    { ref: 'r1a', parentRef: 'r1', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', inMemoryEvrakId: 'E1A',
      folderSegments: [ROOT_NODE, 'Dosyaya Eklenen Son 20 Evrak'], inRecentFolder: true },
    { ref: 'r2', label: 'Ara Karar 02/12/2026', meta: tip('9001', '02/12/2026'), inMemoryEvrakId: 'E_ONLY_RECENT',
      folderSegments: [ROOT_NODE, 'Dosyaya Eklenen Son 20 Evrak'], inRecentFolder: true, childCount: 0 },
    { ref: 'm1', label: 'Genel Müzekkere 16/04/2024', meta: tip('1101', '16/04/2024'), inMemoryEvrakId: 'E1',
      folderSegments: [ROOT_NODE, ...ESAS, 'Genel Müzekkere (20)'], childCount: 2 },
    { ref: 'm1a', parentRef: 'm1', isAttachment: true, attachmentIndex: 1, label: 'Ek 1',
      folderSegments: [ROOT_NODE, ...ESAS, 'Genel Müzekkere (20)'] },
    { ref: 'm1b', parentRef: 'm1', isAttachment: true, attachmentIndex: 2, label: 'Ek 2',
      folderSegments: [ROOT_NODE, ...ESAS, 'Genel Müzekkere (20)'] },
    { ref: 'm2', label: 'Genel Müzekkere 20/04/2024', meta: tip('1102', '20/04/2024'),
      folderSegments: [ROOT_NODE, ...ESAS, 'Genel Müzekkere (20)'], childCount: 0 },
    { ref: 'm3', label: 'Reddiyat Fişi (Posta Reddiyat) 19/04/2024', meta: tip('1103', '19/04/2024'),
      folderSegments: [ROOT_NODE, ...ESAS, 'Reddiyat Fişi (Posta Reddiyat) (5)'], childCount: 0 },
    { ref: 'm4', label: 'İhzar müzekkeresi (tanıklar için) 09/09/2025', meta: tip('23492', '09/09/2025'),
      folderSegments: [ROOT_NODE, ...ESAS, 'İhzar müzekkeresi (tanıklar için) (2)'], childCount: 1 },
    { ref: 'm4a', parentRef: 'm4', isAttachment: true, attachmentIndex: 1, label: 'Ek 1',
      folderSegments: [ROOT_NODE, ...ESAS, 'İhzar müzekkeresi (tanıklar için) (2)'] },
    { ref: 't1', label: 'Tevzi Formu 15/04/2024', meta: tip('4301', '15/04/2024'),
      folderSegments: [ROOT_NODE, 'Tüm Evraklar', '2024/1001 (Hukuk Tevzi Dosyası)', 'Tevzi Formu (1)'], childCount: 0 },
    { ref: 'n1', label: 'Kapalı E-Tebligat Mazbatası 23/04/2024', meta: { onayTarihi: '23/04/2024' },
      folderSegments: [ROOT_NODE, ...ESAS, 'Kapalı E-Tebligat Mazbatası (40)'], childCount: 0 }
  ];
}

/** Mirrors content-main: real folders first, then recent-folder entries that are not found there. */
function planTree(items, settings) {
  const planner = naming.createPathPlanner(CASE, settings);
  const index = naming.createRealFolderIndex();
  const recent = [];
  const out = [];
  for (const it of items) {
    if (it.inRecentFolder) { recent.push(it); continue; }
    index.add(it);
    out.push({ ref: it.ref, path: planner.plan(it) });
  }
  const kept = settings.deduplicateRecentFolder === false ? recent : naming.selectRecentOnlyItems(recent, index).kept;
  for (const it of kept) out.push({ ref: it.ref, path: planner.plan(it) });
  return out;
}

test('slug, folder count and esas folder helpers follow the UYAP naming rules', () => {
  assert.equal(naming.slugifyTr('Reddiyat Fişi (Posta Reddiyat)'), 'reddiyatfisipostareddiyat');
  assert.equal(naming.slugifyTr('Gerekçeli Karar Evrakı'), 'gerekcelikararevraki');
  assert.equal(naming.slugifyTr('İHZAR Müzekkeresi Ğ Ş Ç Ö Ü â'), 'ihzarmuzekkeresigscoua');
  assert.equal(naming.stripFolderCount('Beyan Dilekçesi (10)'), 'Beyan Dilekçesi');
  assert.equal(naming.stripFolderCount('İhzar müzekkeresi (tanıklar için) (2)'), 'İhzar müzekkeresi (tanıklar için)');
  assert.equal(naming.stripFolderCount('2024/999 (Hukuk Dava Dosyası)'), '2024/999 (Hukuk Dava Dosyası)');
  assert.deepEqual(naming.parseEsasFolderName('2024/1002 (Talimat Dosyası)'), { no: '2024-1002', type: 'Talimat Dosyası' });
  assert.equal(naming.parseEsasFolderName('Genel Müzekkere (20)'), null);
  assert.equal(naming.truncateReadable('İhzar müzekkeresi (tanıklar için)', 28), 'İhzar müzekkeresi');
});

test('default layout mirrors the UYAP tree, drops counts and keeps attachments next to their document', () => {
  const out = planTree(sampleTree(), constants.sanitizeSettings({}));
  const byRef = Object.fromEntries(out.map((o) => [o.ref, o.path]));
  const base = 'UYAP_Evraklar/2024-999 - Örnek 1. Asliye Hukuk Mahkemesi/Tüm Evraklar/2024-999 (Hukuk Dava Dosyası)';
  assert.equal(byRef.m1, `${base}/Genel Müzekkere/20240416-1101-genelmuzekkere-anaevrak`);
  assert.equal(byRef.m1a, `${base}/Genel Müzekkere/20240416-1101-genelmuzekkere-ek-001`);
  assert.equal(byRef.m1b, `${base}/Genel Müzekkere/20240416-1101-genelmuzekkere-ek-002`);
  assert.equal(byRef.m2, `${base}/Genel Müzekkere/20240420-1102-genelmuzekkere`);
  assert.equal(byRef.m3, `${base}/Reddiyat Fişi (Posta Reddiyat)/20240419-1103-reddiyatfisipostareddiyat`);
  assert.equal(byRef.m4, `${base}/İhzar müzekkeresi (tanıklar için)/20250909-23492-ihzarmuzekkeresitaniklaricin-anaevrak`);
  assert.equal(byRef.t1,
    'UYAP_Evraklar/2024-999 - Örnek 1. Asliye Hukuk Mahkemesi/Tüm Evraklar/2024-1001 (Hukuk Tevzi Dosyası)/Tevzi Formu/20240415-4301-tevziformu');
  assert.equal(byRef.n1, `${base}/Kapalı E-Tebligat Mazbatası/20240423-nosuz-kapalietebligatmazbatasi`);
  // Recent folder: the copy of E1 is dropped, the document found only there goes to "Diğer Evraklar".
  assert.equal(byRef.r1, undefined);
  assert.equal(byRef.r1a, undefined);
  assert.equal(byRef.r2, 'UYAP_Evraklar/2024-999 - Örnek 1. Asliye Hukuk Mahkemesi/Diğer Evraklar/20261202-9001-arakarar');
  for (const o of out) {
    assert.ok(!/\(\d+\)/.test(o.path), `UYAP count left in path: ${o.path}`);
    assert.ok(!/\([^)]*\//.test(o.path), `Unbalanced parenthesis in folder: ${o.path}`);
  }
  // Attachments sort right after their own main document.
  const names = out.filter((o) => o.path.includes('/Genel Müzekkere/')).map((o) => o.path.split('/').pop()).sort();
  assert.deepEqual(names, [
    '20240416-1101-genelmuzekkere-anaevrak',
    '20240416-1101-genelmuzekkere-ek-001',
    '20240416-1101-genelmuzekkere-ek-002',
    '20240420-1102-genelmuzekkere'
  ]);
});

test('per-document and with-attachments layouts open a folder named after the document', () => {
  const per = Object.fromEntries(planTree(sampleTree(), { folderLayout: 'perDocument' }).map((o) => [o.ref, o.path]));
  assert.ok(per.m1.endsWith('/Genel Müzekkere/20240416-1101-genelmuzekkere/20240416-1101-genelmuzekkere-anaevrak'));
  assert.ok(per.m1a.endsWith('/Genel Müzekkere/20240416-1101-genelmuzekkere/20240416-1101-genelmuzekkere-ek-001'));
  assert.ok(per.m2.endsWith('/Genel Müzekkere/20240420-1102-genelmuzekkere/20240420-1102-genelmuzekkere'));

  const att = Object.fromEntries(planTree(sampleTree(), { folderLayout: 'withAttachments' }).map((o) => [o.ref, o.path]));
  assert.ok(att.m1.endsWith('/Genel Müzekkere/20240416-1101-genelmuzekkere/20240416-1101-genelmuzekkere-anaevrak'));
  assert.ok(att.m1b.endsWith('/Genel Müzekkere/20240416-1101-genelmuzekkere/20240416-1101-genelmuzekkere-ek-002'));
  assert.ok(att.m2.endsWith('/Genel Müzekkere/20240420-1102-genelmuzekkere'), att.m2);
});

test('single-folder layout puts everything in the case folder with esas information in the name', () => {
  const out = Object.fromEntries(planTree(sampleTree(), { folderLayout: 'singleFolder' }).map((o) => [o.ref, o.path]));
  const cf = 'UYAP_Evraklar/2024-999 - Örnek 1. Asliye Hukuk Mahkemesi';
  assert.equal(out.m1, `${cf}/20240416-2024-999-hukukdavadosyasi-1101-genelmuzekkere-anaevrak`);
  assert.equal(out.m1a, `${cf}/20240416-2024-999-hukukdavadosyasi-1101-genelmuzekkere-ek-001`);
  assert.equal(out.t1, `${cf}/20240415-2024-1001-hukuktevzidosyasi-4301-tevziformu`);
  assert.equal(out.r2, `${cf}/20261202-2024-999-hukukdavadosyasi-9001-arakarar`);
});

test('name collisions get "-2" before the suffix so each group stays together', () => {
  const planner = naming.createPathPlanner(CASE, {});
  const seg = [ROOT_NODE, ...ESAS, 'Genel Müzekkere (2)'];
  const a = planner.plan({ ref: 'a', label: 'Genel Müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 1 });
  const a1 = planner.plan({ parentRef: 'a', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: seg });
  const b = planner.plan({ ref: 'b', label: 'Genel Müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 1 });
  const b1 = planner.plan({ parentRef: 'b', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: seg });
  const c = planner.plan({ ref: 'c', label: 'Genel müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 0 });
  const leaf = (p) => p.split('/').pop();
  assert.equal(leaf(a), '20250514-205-genelmuzekkere-anaevrak');
  assert.equal(leaf(a1), '20250514-205-genelmuzekkere-ek-001');
  assert.equal(leaf(b), '20250514-205-genelmuzekkere-2-anaevrak');
  assert.equal(leaf(b1), '20250514-205-genelmuzekkere-2-ek-001');
  assert.equal(leaf(c), '20250514-205-genelmuzekkere-3');
});

test('long paths are shortened in the type part of the name; folders are never dropped', () => {
  const planner = naming.createPathPlanner(CASE, { folderLayout: 'perDocument' });
  const longType = 'Temyiz Harç Masraf Tamamlatılması Hakkında Ara Karar Ve Muhtıra Evrakı Örneği';
  const seg = [ROOT_NODE, ...ESAS, `${longType} (3)`];
  const main = planner.plan({ ref: 'x', label: `${longType} 23/12/2024`, meta: tip('34781', '23/12/2024'), folderSegments: seg, childCount: 1 });
  const att = planner.plan({ parentRef: 'x', isAttachment: true, attachmentIndex: 12, label: 'Ek 12', folderSegments: seg });
  for (const stem of [main, att]) {
    const full = naming.finalizeRelativeFilename(stem, 'evrak.udf', '');
    assert.ok(full.length <= constants.LIMITS.MAX_RELATIVE_PATH_LENGTH, `Path too long (${full.length}): ${full}`);
    assert.ok(full.includes('/Tüm Evraklar/2024-999 (Hukuk Dava Dosyası)/'), full);
  }
  assert.ok(/\/20241223-34781-[a-z0-9]+-ek-012$/.test(att), att);
});

test('recent-folder entries are matched by evrak_id or identity, never by evrak_id alone', () => {
  const index = naming.createRealFolderIndex();
  index.add({ label: 'Dava Dilekçesi 15/04/2024', meta: tip('2300', '15/04/2024'), inMemoryEvrakId: 'A' });
  index.add({ label: 'Tensip Zaptı 16/04/2024', meta: tip('11822', '16/04/2024'), inMemoryEvrakId: 'B' });
  index.add({ label: 'Kapalı Tebligat 16/04/2024', meta: { onayTarihi: '16/04/2024' }, inMemoryEvrakId: 'C' });

  const recent = [
    // Same document, different (re-encrypted) evrak_id: matched by identity
    { ref: 'x1', label: 'Dava Dilekçesi 15/04/2024', meta: tip('2300', '15/04/2024'), inMemoryEvrakId: 'ZZ' },
    { ref: 'x1a', parentRef: 'x1', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', inMemoryEvrakId: 'ZZ1' },
    // Same evrak_id: matched
    { ref: 'x2', label: 'Tensip Zaptı 16/04/2024', meta: tip('11822', '16/04/2024'), inMemoryEvrakId: 'B' },
    // Two numberless documents with the same identity; only one exists in the real folders
    { ref: 'x3', label: 'Kapalı Tebligat 16/04/2024', meta: { onayTarihi: '16/04/2024' }, inMemoryEvrakId: 'Q1' },
    { ref: 'x4', label: 'Kapalı Tebligat 16/04/2024', meta: { onayTarihi: '16/04/2024' }, inMemoryEvrakId: 'Q2' },
    // Not present anywhere else, with an attachment
    { ref: 'x5', label: 'Ara Karar 01/12/2026', meta: tip('99', '01/12/2026'), inMemoryEvrakId: 'N' },
    { ref: 'x5a', parentRef: 'x5', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', inMemoryEvrakId: 'N1' }
  ];
  const { kept, skipped } = naming.selectRecentOnlyItems(recent, index);
  assert.deepEqual(kept.map((k) => k.ref), ['x4', 'x5', 'x5a']);
  assert.equal(skipped, 4);
});

test('resolveSafeExtension keeps UYAP extensions and leaves extensionless files without one', () => {
  assert.equal(naming.resolveSafeExtension('evrak_123.udf', 'application/octet-stream'), '.udf');
  assert.equal(naming.resolveSafeExtension('tarama.tiff', 'image/tiff'), '.tiff');
  assert.equal(naming.resolveSafeExtension('', 'application/pdf'), '.pdf');
  assert.equal(naming.resolveSafeExtension('evrak', 'application/pdf'), '');
  assert.equal(naming.resolveSafeExtension('', ''), '');
  assert.equal(naming.finalizeRelativeFilename('UYAP_Evraklar/D/20240415-1-evrak', 'evrak', 'application/pdf'), 'UYAP_Evraklar/D/20240415-1-evrak');
});

test('settings keep only known folder layouts; the default places attachments next to their document', () => {
  assert.equal(constants.sanitizeSettings({}).folderLayout, 'sideBySide');
  assert.equal(constants.sanitizeSettings({ folderLayout: 'perDocument' }).folderLayout, 'perDocument');
  assert.equal(constants.sanitizeSettings({ folderLayout: 'bilinmeyen' }).folderLayout, 'sideBySide');
  assert.deepEqual(constants.FOLDER_LAYOUT_OPTIONS.map((o) => o.value), ['sideBySide', 'withAttachments', 'perDocument', 'singleFolder']);
});

test('agreement version in SOZLESME.md matches the version the extension asks consent for', async () => {
  const fs = await import('node:fs');
  const md = fs.readFileSync(new URL('../SOZLESME.md', import.meta.url), 'utf8');
  const m = md.match(/\*\*Sözleşme sürümü:\*\*\s*([0-9.]+)/);
  assert.ok(m, 'Version line missing in SOZLESME.md');
  assert.equal(m[1], constants.AGREEMENT_VERSION);
  assert.equal(constants.isAgreementAccepted({ version: constants.AGREEMENT_VERSION, acceptedAt: Date.now() }), true);
  assert.equal(constants.isAgreementAccepted({ version: '0.9', acceptedAt: Date.now() }), false);
  assert.equal(constants.isAgreementAccepted(null), false);
  for (const phrase of ['ücretsiz', 'garanti', 'yalnızca UYAP Vatandaş Portal', 'dışarıya veri aktarma', 'kaynak kod']) {
    assert.ok(md.includes(phrase), `Agreement must mention: ${phrase}`);
  }
  const pkg = fs.readFileSync(new URL('../scripts/paketle.mjs', import.meta.url), 'utf8');
  assert.ok(pkg.includes("'SOZLESME.md'"), 'The agreement text must be part of the store package');
});

test('only the Vatandaş Portal is supported; other UYAP portals are recognised for the scope notice', () => {
  assert.equal(constants.isSupportedPortalUrl('https://vatandas.uyap.gov.tr/main/index.jsp'), true);
  assert.equal(constants.isSupportedPortalUrl('https://avukat.uyap.gov.tr/'), false);
  assert.equal(constants.isOtherUyapPortalUrl('https://avukat.uyap.gov.tr/'), true);
  assert.equal(constants.isOtherUyapPortalUrl('https://vatandas.uyap.gov.tr/'), false);
  assert.equal(constants.isOtherUyapPortalUrl('https://example.com/'), false);
});

test('parseTooltipMetadata and canonical signatures never leak evrak_id', async () => {
  const sampleTooltip =
    '&lt;div&gt;Birim Evrak No: 1001&lt;/div&gt;&lt;div&gt;Evrakın Onaylandığı Tarih : 14/05/2025&lt;/div&gt;&lt;div&gt;Türü: Genel Müzekkere&lt;/div&gt;&lt;div&gt;Tipi: GDN&lt;/div&gt;';
  const meta = signature.parseTooltipMetadata(sampleTooltip);

  assert.equal(meta.birimEvrakNo, '1001');
  assert.equal(meta.onayTarihi, '14/05/2025');
  assert.equal(meta.turu, 'Genel Müzekkere');
  assert.equal(meta.tipi, 'GDN');

  const sigMain = signature.buildMainDocSignature('2024/999 - Örnek Mahkemesi', 'Genel Müzekkere 14/05/2025', meta, 1);
  assert.ok(!sigMain.includes('MOCK_SECRET_EVRAK_ID'));

  const hash1 = await signature.sha256Hex(sigMain);
  const hash2 = await signature.sha256Hex(sigMain);
  assert.equal(hash1, hash2);
  assert.equal(hash1.length, 64);

  const attSig1 = signature.buildAttachmentSignature(sigMain, 1, 'Ek 1');
  const attSig2 = signature.buildAttachmentSignature(sigMain, 2, 'Ek 2');
  assert.notEqual(await signature.sha256Hex(attSig1), await signature.sha256Hex(attSig2));
});

// ---------------------------------------------------------------------------
// Folder sync (resume from an existing download folder)
// ---------------------------------------------------------------------------
const folderSync = require('../src/shared/folder-sync.js');

function buildSampleManifest() {
  const caseInfo = CASE;
  const planner = naming.createPathPlanner(caseInfo, constants.sanitizeSettings({}));
  const seg = (t) => [ROOT_NODE, ...ESAS, t];
  const docs = [
    { ref: 'd0', label: 'Dava Dilekçesi 04/05/2024', folderSegments: seg('Dava Dilekçesi (1)'), meta: tip('2300', '04/05/2024') },
    { ref: 'd1', label: 'Ara Karar 10/06/2024', folderSegments: seg('Ara Karar (2)'), meta: tip('1442', '10/06/2024') },
    { ref: 'd2', label: 'Ara Karar 10/06/2024', folderSegments: seg('Ara Karar (2)'), meta: tip('1442', '10/06/2024') },
    { ref: 'd3', label: 'KEP İletisi 01/02/2025', folderSegments: seg('KEP İletisi (1)'), meta: tip('77', '01/02/2025') },
    {
      ref: 'd4a', label: 'Ek 1', isAttachment: true, attachmentIndex: 1, parentRef: 'd4',
      parentLabel: 'Bilirkişi Raporu 03/03/2025', parentMeta: tip('5468', '03/03/2025'), folderSegments: seg('Bilirkişi Raporu (1)'), meta: {}
    }
  ];
  const entries = docs.map((d, i) => ({
    h: `hash${i}`,
    stem: planner.plan(d),
    label: d.label
  }));
  return {
    caseTitle: caseInfo.title,
    caseHash: 'casehash',
    caseFolderName: planner.caseFolder,
    rootFolderName: planner.rootFolder,
    entries
  };
}

function relOf(manifest, idx, ext) {
  return folderSync.stemRelativeToCase(manifest.entries[idx].stem, naming.finalizeRelativeFilename) + ext;
}

test('classifyBrokenFile flags tiny Hata.html pages but keeps genuine HTML documents', () => {
  assert.equal(folderSync.classifyBrokenFile('2021-06-10 - Ara Karar.html', 437), 'error_page');
  assert.equal(folderSync.classifyBrokenFile('Hata.html', 9000), 'error_page');
  assert.equal(folderSync.classifyBrokenFile('2022-02-01 - KEP İletisi.html', 3609), '');
  assert.equal(folderSync.classifyBrokenFile('Rapor.pdf', 0), 'empty');
  assert.equal(folderSync.classifyBrokenFile('Rapor.pdf.crdownload', 5000), 'partial');
  assert.equal(folderSync.classifyBrokenFile('Rapor.pdf', 437), '');
});

test('folder sync separates verified files, Hata.html pages and missing documents', () => {
  const m = buildSampleManifest();
  assert.equal(m.caseFolderName, '2024-999 - Örnek 1. Asliye Hukuk Mahkemesi');

  const files = [
    { path: relOf(m, 0, '.pdf'), size: 120000 },          // ok
    { path: relOf(m, 1, '.html'), size: 437 },            // Hata.html saved under doc name
    { path: relOf(m, 2, '.pdf'), size: 80000 },           // "Ara Karar (2)" ok
    { path: relOf(m, 3, '.html'), size: 3609 },           // genuine KEP html ok
    { path: 'desktop.ini', size: 100 }                    // ignored
  ];
  assert.ok(relOf(m, 2, '').endsWith('-2'));

  const a = folderSync.analyzeFolderAgainstManifest(m, files, m.caseFolderName, naming.finalizeRelativeFilename);
  assert.equal(a.verdict, 'match');
  assert.equal(a.layout, 'case_folder');
  assert.deepEqual(a.matchedHashes.sort(), ['hash0', 'hash2', 'hash3']);
  assert.equal(a.brokenFiles.length, 1);
  assert.equal(a.brokenFiles[0].label, 'Ara Karar 10/06/2024');
  assert.equal(a.missingEntries.length, 2); // Hata'lı ara karar + attachment
  assert.equal(a.foreignFiles.length, 0);
});

test('folder sync accepts the parent UYAP_Evraklar folder and Chrome " (1)" duplicates', () => {
  const m = buildSampleManifest();
  const cf = m.caseFolderName;
  const files = [
    { path: `${cf}/${relOf(m, 0, '.pdf')}`, size: 1000 },
    { path: `${cf}/${relOf(m, 0, ' (1).pdf')}`, size: 1000 },
    { path: `${cf}/${relOf(m, 4, '.tif')}`, size: 5000 },
    { path: 'Baska Dava 2020-1 - X Mahkemesi/dilekce.pdf', size: 1000 }
  ];
  const a = folderSync.analyzeFolderAgainstManifest(m, files, 'UYAP_Evraklar', naming.finalizeRelativeFilename);
  assert.equal(a.layout, 'parent_folder');
  assert.equal(a.verdict, 'match');
  assert.deepEqual(a.matchedHashes.sort(), ['hash0', 'hash4']);
  assert.equal(a.duplicateFiles.length, 1);
});

test('folder sync warns when the folder does not belong to the case', () => {
  const m = buildSampleManifest();
  const files = [
    { path: 'Tüm Evraklar/2023-1 (Hukuk Dava Dosyası)/Bilinmeyen/20230101-1-bilinmeyen.pdf', size: 1000 },
    { path: relOf(m, 0, '.pdf'), size: 1000 }
  ];
  const a = folderSync.analyzeFolderAgainstManifest(m, files, 'Başka Klasör', naming.finalizeRelativeFilename);
  assert.equal(a.verdict, 'mismatch');
  assert.equal(a.foreignFiles.length, 1);
  assert.ok(a.reasons.length >= 2);
});

test('folder sync requires a separate file for every entry, even when identities coincide', () => {
  const m = buildSampleManifest();
  // Simulate an old-style manifest where two different entries share one identity hash
  m.entries[2].h = m.entries[1].h;
  m.entries[2].c = 2;
  const files = [
    { path: relOf(m, 0, '.pdf'), size: 1000 },
    { path: relOf(m, 1, '.pdf'), size: 1000 },
    { path: relOf(m, 3, '.html'), size: 3609 },
    { path: relOf(m, 4, '.pdf'), size: 1000 }
  ];
  const a = folderSync.analyzeFolderAgainstManifest(m, files, m.caseFolderName, naming.finalizeRelativeFilename);
  assert.equal(a.missingEntries.length, 1, 'The twin without its own file must be reported as missing');
  assert.ok(a.missingEntries[0].rel.endsWith('-2'));
  assert.equal(a.sameIdentityEntries.length, 1);
  assert.equal(a.sameIdentityEntries[0].onDisk, false);
});
