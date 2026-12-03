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

/** Mirrors content-main: real folders first, then the kept recent-folder entries; one plan for all. */
function planTree(items, settings, decision = null) {
  const index = naming.createRealFolderIndex();
  const recent = [];
  const real = [];
  for (const it of items) {
    if (it.inRecentFolder) { recent.push(it); continue; }
    index.add(it);
    real.push(it);
  }
  const kept = settings.deduplicateRecentFolder === false ? recent : naming.selectRecentOnlyItems(recent, index).kept;
  const all = [...real, ...kept];
  const result = naming.planItems(all, CASE, settings, decision);
  if (result.needsDecision) return { result, out: [] };
  return { result, out: all.map((it, i) => ({ ref: it.ref, path: result.stems[i] })) };
}
const byRefOf = (settings, items = sampleTree()) => Object.fromEntries(planTree(items, settings).out.map((o) => [o.ref, o.path]));
const CF = 'UYAP_Evraklar/2024-999 - Örnek 1. Asliye Hukuk Mahkemesi';
const fits = (stems) => stems.every((s) => naming.finalizeRelativeFilename(s, 'evrak.pdf', '').length <= naming.MAX_RELATIVE_PATH);

test('slug, folder count and esas folder helpers follow the UYAP naming rules', () => {
  assert.equal(naming.slugifyTr('Reddiyat Fişi (Posta Reddiyat)'), 'reddiyatfisipostareddiyat');
  assert.equal(naming.slugifyTr('Gerekçeli Karar Evrakı'), 'gerekcelikararevraki');
  assert.equal(naming.slugifyTr('İHZAR Müzekkeresi Ğ Ş Ç Ö Ü â'), 'ihzarmuzekkeresigscoua');
  assert.equal(naming.stripFolderCount('Beyan Dilekçesi (10)'), 'Beyan Dilekçesi');
  assert.equal(naming.stripFolderCount('İhzar müzekkeresi (tanıklar için) (2)'), 'İhzar müzekkeresi (tanıklar için)');
  assert.equal(naming.stripFolderCount('2024/999 (Hukuk Dava Dosyası)'), '2024/999 (Hukuk Dava Dosyası)');
  assert.deepEqual(naming.parseEsasFolderName('2024/1002 (Talimat Dosyası) (4)'),
    { no: '20241002', type: 'Talimat Dosyası', folderName: '2024/1002 (Talimat Dosyası)' });
  assert.equal(naming.parseEsasFolderName('Genel Müzekkere (20)'), null);
  assert.equal(naming.truncateReadable('İhzar müzekkeresi (tanıklar için)', 28), 'İhzar müzekkeresi');
});

test('the case folder name is never shortened', () => {
  const long = { title: '2024/12345 - İstanbul Anadolu 12. Asliye Ticaret Mahkemesi (Kapatılan) - Hukuk Dava Dosyası' };
  assert.equal(naming.formatCaseFolderName(long), '2024-12345 - İstanbul Anadolu 12. Asliye Ticaret Mahkemesi (Kapatılan)');
  assert.equal(naming.formatCaseFolderName(CASE), '2024-999 - Örnek 1. Asliye Hukuk Mahkemesi');
  assert.equal(Array.from(naming.formatRootFolderName('x'.repeat(50))).length, 36);
});

test('UYAP tree: counts dropped; esas and type are carried by their folders, not repeated in names', () => {
  const { out } = planTree(sampleTree(), constants.sanitizeSettings({}));
  const byRef = Object.fromEntries(out.map((o) => [o.ref, o.path]));
  // A document found only in "Son 20 Evrak" creates "Diğer Evraklar", so "Tüm Evraklar" is kept.
  const base = `${CF}/Tüm Evraklar/2024-999 (Hukuk Dava Dosyası)`;
  assert.equal(byRef.m1, `${base}/Genel Müzekkere/20240416-1101-anaevrak`);
  assert.equal(byRef.m1a, `${base}/Genel Müzekkere/20240416-1101-ek-001`);
  assert.equal(byRef.m1b, `${base}/Genel Müzekkere/20240416-1101-ek-002`);
  assert.equal(byRef.m2, `${base}/Genel Müzekkere/20240420-1102`);
  assert.equal(byRef.m3, `${base}/Reddiyat Fişi (Posta Reddiyat)/20240419-1103`);
  assert.equal(byRef.m4, `${base}/İhzar müzekkeresi (tanıklar için)/20250909-23492-anaevrak`);
  assert.equal(byRef.t1, `${CF}/Tüm Evraklar/2024-1001 (Hukuk Tevzi Dosyası)/Tevzi Formu/20240415-4301`);
  assert.equal(byRef.n1, `${base}/Kapalı E-Tebligat Mazbatası/20240423-nosuz`);
  // Recent folder: the copy of E1 is dropped; "Diğer Evraklar" carries neither esas nor type.
  assert.equal(byRef.r1, undefined);
  assert.equal(byRef.r1a, undefined);
  assert.equal(byRef.r2, `${CF}/Diğer Evraklar/20261202-dosyanoyok-9001-arakarar`);
  for (const o of out) {
    assert.ok(!/\(\d+\)/.test(o.path), `UYAP count left in path: ${o.path}`);
  }
  const names = out.filter((o) => o.path.includes('/Genel Müzekkere/')).map((o) => o.path.split('/').pop()).sort();
  assert.deepEqual(names, ['20240416-1101-anaevrak', '20240416-1101-ek-001', '20240416-1101-ek-002', '20240420-1102']);
});

test('UYAP tree: "Tüm Evraklar" is left out when no other folder is created next to it', () => {
  const onlyReal = sampleTree().filter((it) => !it.inRecentFolder);
  const byRef = byRefOf(constants.sanitizeSettings({}), onlyReal);
  assert.equal(byRef.m2, `${CF}/2024-999 (Hukuk Dava Dosyası)/Genel Müzekkere/20240420-1102`);
  assert.equal(byRef.t1, `${CF}/2024-1001 (Hukuk Tevzi Dosyası)/Tevzi Formu/20240415-4301`);
  // Every recent entry exists under "Tüm Evraklar": nothing is created next to it either.
  const recentDuplicatesOnly = sampleTree().filter((it) => it.ref !== 'r2');
  assert.ok(byRefOf(constants.sanitizeSettings({}), recentDuplicatesOnly).m2.startsWith(`${CF}/2024-999 (Hukuk Dava Dosyası)/`));
});

test('duplicate check off: "Dosyaya Eklenen Son 20 Evrak" is created in every structure, with the esas of the matching document', () => {
  for (const folderStructure of ['uyapTree', 'flat', 'byEsas']) {
    const byRef = byRefOf({ folderStructure, deduplicateRecentFolder: false });
    const recent = `${CF}/Dosyaya Eklenen Son 20 Evrak`;
    assert.equal(byRef.r1, `${recent}/20240416-2024999-hukukdavadosyasi-1101-genelmuzekkere-anaevrak`, folderStructure);
    assert.equal(byRef.r1a, `${recent}/20240416-2024999-hukukdavadosyasi-1101-genelmuzekkere-ek-001`, folderStructure);
    assert.equal(byRef.r2, `${recent}/20261202-dosyanoyok-9001-arakarar`, folderStructure);
  }
  assert.ok(byRefOf({ folderStructure: 'uyapTree', deduplicateRecentFolder: false }).m2.startsWith(`${CF}/Tüm Evraklar/`));
});

test('structures without the UYAP tree: names keep what no folder carries', () => {
  const flat = byRefOf({ folderStructure: 'flat' });
  assert.equal(flat.m1, `${CF}/20240416-2024999-hukukdavadosyasi-1101-genelmuzekkere-anaevrak`);
  assert.equal(flat.m1a, `${CF}/20240416-2024999-hukukdavadosyasi-1101-genelmuzekkere-ek-001`);
  assert.equal(flat.t1, `${CF}/20240415-20241001-hukuktevzidosyasi-4301-tevziformu`);
  assert.equal(flat.r2, `${CF}/20261202-dosyanoyok-9001-arakarar`);

  const byEsas = byRefOf({ folderStructure: 'byEsas' });
  assert.equal(byEsas.m1, `${CF}/2024-999 (Hukuk Dava Dosyası)/20240416-1101-genelmuzekkere-anaevrak`);
  assert.equal(byEsas.t1, `${CF}/2024-1001 (Hukuk Tevzi Dosyası)/20240415-4301-tevziformu`);
  assert.equal(byEsas.r2, `${CF}/Diğer Evraklar/20261202-dosyanoyok-9001-arakarar`);
});

test('a document folder carries the document name; the files in it carry only their role', () => {
  const few = sampleTree().filter((it) => ['m1', 'm1a', 'm1b', 'm2'].includes(it.ref));

  const flatPer = byRefOf({ folderStructure: 'flat', attachmentLayout: 'perDocument' }, few);
  const d1 = '20240416-2024999-hukukdavadosyasi-1101-genelmuzekkere';
  assert.equal(flatPer.m1, `${CF}/${d1}/anaevrak`);
  assert.equal(flatPer.m1a, `${CF}/${d1}/ek-001`);
  assert.equal(flatPer.m2, `${CF}/20240420-2024999-hukukdavadosyasi-1102-genelmuzekkere/evrak`);

  const esasDir = `${CF}/2024-999 (Hukuk Dava Dosyası)`;
  const byEsasAtt = byRefOf({ folderStructure: 'byEsas', attachmentLayout: 'withAttachments' }, few);
  assert.equal(byEsasAtt.m1b, `${esasDir}/20240416-1101-genelmuzekkere/ek-002`);
  assert.equal(byEsasAtt.m2, `${esasDir}/20240420-1102-genelmuzekkere`);

  const treePer = byRefOf({ attachmentLayout: 'perDocument' }, few);
  assert.equal(treePer.m1, `${esasDir}/Genel Müzekkere/20240416-1101/anaevrak`);
  assert.equal(treePer.m2, `${esasDir}/Genel Müzekkere/20240420-1102/evrak`);
});

test('name collisions get "-2" before the suffix so each group stays together', () => {
  const seg = [ROOT_NODE, ...ESAS, 'Genel Müzekkere (2)'];
  const items = [
    { ref: 'a', label: 'Genel Müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 1 },
    { parentRef: 'a', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: seg },
    { ref: 'b', label: 'Genel Müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 1 },
    { parentRef: 'b', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: seg },
    { ref: 'c', label: 'Genel müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 0 }
  ];
  const leaves = naming.planItems(items, CASE, {}).stems.map((p) => p.split('/').pop());
  assert.deepEqual(leaves, ['20250514-205-anaevrak', '20250514-205-ek-001', '20250514-205-2-anaevrak', '20250514-205-2-ek-001', '20250514-205-3']);
  const own = naming.planItems(items, CASE, { attachmentLayout: 'perDocument' }).stems.map((p) => p.split('/').slice(-2).join('/'));
  assert.deepEqual(own, ['20250514-205/anaevrak', '20250514-205/ek-001', '20250514-205-2/anaevrak', '20250514-205-2/ek-001', '20250514-205-3/evrak']);
});

/** A case whose paths are too long: a very long court name, flat structure (full names). */
const LONG_COURT = 'İstanbul Anadolu Bölgesi 12. Asliye Ticaret Mahkemesi (Deniz İhtisas Mahkemesi Sıfatıyla) Ek Görevli';
const LONG_CASE = { title: `2024/12345 - ${LONG_COURT} - Hukuk Dava Dosyası`, caseNo: '2024/12345' };
const FLAT = { folderStructure: 'flat' };
function longItems() {
  const root = `${LONG_COURT} 2024/12345`;
  const esas = ['Tüm Evraklar', '2024/12345 (Hukuk Dava Dosyası)'];
  const t1 = 'Bilirkişi Raporuna Karşı Beyan Dilekçesi Ek';
  const t2 = 'Bilirkişi Raporuna Karşı Beyan Dilekçesi';
  return [
    { ref: 'a', label: `${t1} 01/02/2025`, meta: tip('2025/123456', '01/02/2025'), folderSegments: [root, ...esas, `${t1} (1)`], childCount: 1 },
    { ref: 'a1', parentRef: 'a', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: [root, ...esas, `${t1} (1)`] },
    { ref: 'b', label: `${t2} 01/02/2025`, meta: tip('2025/123457', '01/02/2025'), folderSegments: [root, ...esas, `${t2} (1)`], childCount: 0 },
    { ref: 'c', label: 'Genel Müzekkere 01/02/2025', meta: tip('5', '01/02/2025'), folderSegments: [root, ...esas, 'Genel Müzekkere (1)'], childCount: 0 }
  ];
}

test('long paths: nothing is shortened silently; the choices are computed before downloading', () => {
  const plain = naming.planItems(longItems(), LONG_CASE, FLAT);
  assert.equal(plain.needsDecision, true);
  const r = plain.report;
  assert.equal(r.needed, true);
  assert.ok(r.overflowCount >= 1);
  assert.equal(r.options.caseFolder.feasible, true);
  assert.equal(r.options.caseFolder.currentLength, `2024-12345 - ${LONG_COURT}`.length);
  // equalize: the longest types are cut to one common length; distinct types stay distinct
  const eqValues = r.options.equalize.changes.map((c) => c.to);
  assert.ok(eqValues.length > 0);
  assert.equal(new Set(eqValues).size, eqValues.length);
  assert.ok(eqValues.every((v) => v.length <= r.options.equalize.maxTypeLength));
  // uniform: every type cut by the same number of characters (at least 4 remain)
  const un = Object.fromEntries(r.options.uniform.changes.map((c) => [c.from, c.to]));
  assert.equal(un.genelmuzekkere, 'genelmuzekkere'.slice(0, Math.max(4, 'genelmuzekkere'.length - r.options.uniform.cutBy)));

  for (const choice of [
    { mode: 'equalize' },
    { mode: 'uniform' },
    { mode: 'caseFolder', caseFolderName: '2024-12345 İst. And. 12. ATM' },
    { mode: 'combined', caseFolderName: '2024-12345 İstanbul Anadolu 12. Asliye Ticaret Mahkemesi' }
  ]) {
    let decision = naming.buildShorteningDecision(r, choice);
    assert.ok(decision, choice.mode);
    if (choice.mode === 'combined') decision = naming.completeCombinedDecision(longItems(), LONG_CASE, FLAT, decision);
    const planned = naming.planItems(longItems(), LONG_CASE, FLAT, decision);
    assert.equal(planned.decisionUsed, true, choice.mode);
    assert.ok(fits(planned.stems), choice.mode);
    // the same type has the same short form in every file of that type
    const typeOf = (stem) => stem.split('/').pop().replace(/-(anaevrak|ek-\d{3})$/, '').split('-').pop();
    assert.equal(typeOf(planned.stems[0]), typeOf(planned.stems[1]));
  }
  // A case folder name longer than allowed is refused.
  assert.equal(naming.buildShorteningDecision(r, { mode: 'caseFolder', caseFolderName: 'x'.repeat(r.options.caseFolder.maxLength + 1) }), null);
  // Short paths: no question at all.
  assert.equal(naming.planItems(sampleTree(), CASE, {}).needsDecision, undefined);
});

test('long paths: when the type lives only in a UYAP folder, shortening types is not offered', () => {
  // UYAP tree: file names carry no type, so only the case folder can make the path shorter.
  const r = naming.planItems(longItems(), LONG_CASE, { rootFolderName: 'x'.repeat(36) }).report;
  assert.equal(r.needed, true);
  assert.deepEqual(['caseFolder', 'equalize', 'uniform'].map((m) => r.options[m].feasible), [true, false, false]);
  const decision = naming.buildShorteningDecision(r, { mode: 'caseFolder', caseFolderName: '2024-12345 Deniz İhtisas' });
  const planned = naming.planItems(longItems(), LONG_CASE, { rootFolderName: 'x'.repeat(36) }, decision);
  assert.ok(fits(planned.stems));
  assert.equal(planned.stems[3].split('/').slice(1).join('/'),
    '2024-12345 Deniz İhtisas/2024-12345 (Hukuk Dava Dosyası)/Genel Müzekkere/20250201-5');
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

test('settings: folder structures in two groups, attachment layouts apart; defaults keep the UYAP tree', () => {
  const d = constants.sanitizeSettings({});
  assert.equal(d.folderStructure, 'uyapTree');
  assert.equal(d.attachmentLayout, 'sideBySide');
  assert.equal(constants.sanitizeSettings({ folderStructure: 'byEsas' }).folderStructure, 'byEsas');
  assert.equal(constants.sanitizeSettings({ folderStructure: 'singleFolder' }).folderStructure, 'uyapTree');
  assert.equal(constants.sanitizeSettings({ attachmentLayout: 'perDocument' }).attachmentLayout, 'perDocument');
  assert.equal(constants.sanitizeSettings({ attachmentLayout: 'x' }).attachmentLayout, 'sideBySide');
  assert.deepEqual(constants.FOLDER_STRUCTURE_GROUPS.map((g) => g.options.map((o) => o.value)), [['uyapTree'], ['flat', 'byEsas']]);
  assert.deepEqual(constants.ATTACHMENT_LAYOUT_OPTIONS.map((o) => o.value), ['sideBySide', 'withAttachments', 'perDocument']);
  assert.equal(constants.sanitizeSettings({ rootFolderName: 'x'.repeat(50) }).rootFolderName.length, 36);
  const titles = JSON.stringify([constants.FOLDER_STRUCTURE_GROUPS, constants.ATTACHMENT_LAYOUT_OPTIONS]);
  assert.ok(!/önerilen/i.test(titles));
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
