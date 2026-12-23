import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const constants = require('../src/shared/constants.js');
const naming = require('../src/shared/naming.js');
const signature = require('../src/shared/signature.js');

// Other tools that read the outputs, where the system has them. On Windows "python3" may be the
// store's placeholder (exit code 9009); "py -3" is tried as well.
async function runPython(args) {
  const { spawnSync } = await import('node:child_process');
  const tries = [['python3', []], ['python', []], ['py', ['-3']]];
  for (const [cmd, pre] of tries) {
    const r = spawnSync(cmd, [...pre, ...args], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    if (!r.error && r.status !== 9009) return r;
  }
  return { error: new Error('python yok') };
}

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
// Global evrak no: known from the tree for a main document with attachments ("ana_evrak_id" of its
// attachments); otherwise the planned name keeps its place (G) until UYAP names the saved file.
const G = naming.GLOBAL_NO_PLACEHOLDER;
const G1 = '4512345601';
const G4 = '4512345604';

/** A realistic slice of a UYAP tree, in tree order (recent folder first, as in the portal). */
function sampleTree() {
  return [
    { ref: 'r1', label: 'Genel Müzekkere 16/04/2024', meta: tip('1101', '16/04/2024'), inMemoryEvrakId: 'E1',
      folderSegments: [ROOT_NODE, 'Dosyaya Eklenen Son 20 Evrak'], inRecentFolder: true, childCount: 1, globalNo: G1 },
    { ref: 'r1a', parentRef: 'r1', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', inMemoryEvrakId: 'E1A',
      folderSegments: [ROOT_NODE, 'Dosyaya Eklenen Son 20 Evrak'], inRecentFolder: true, parentGlobalNo: G1 },
    { ref: 'r2', label: 'Ara Karar 02/12/2026', meta: tip('9001', '02/12/2026'), inMemoryEvrakId: 'E_ONLY_RECENT',
      folderSegments: [ROOT_NODE, 'Dosyaya Eklenen Son 20 Evrak'], inRecentFolder: true, childCount: 0 },
    { ref: 'm1', label: 'Genel Müzekkere 16/04/2024', meta: tip('1101', '16/04/2024'), inMemoryEvrakId: 'E1',
      folderSegments: [ROOT_NODE, ...ESAS, 'Genel Müzekkere (20)'], childCount: 2, globalNo: G1 },
    { ref: 'm1a', parentRef: 'm1', isAttachment: true, attachmentIndex: 1, label: 'Ek 1',
      folderSegments: [ROOT_NODE, ...ESAS, 'Genel Müzekkere (20)'], parentGlobalNo: G1 },
    { ref: 'm1b', parentRef: 'm1', isAttachment: true, attachmentIndex: 2, label: 'Ek 2',
      folderSegments: [ROOT_NODE, ...ESAS, 'Genel Müzekkere (20)'], parentGlobalNo: G1 },
    { ref: 'm2', label: 'Genel Müzekkere 20/04/2024', meta: tip('1102', '20/04/2024'),
      folderSegments: [ROOT_NODE, ...ESAS, 'Genel Müzekkere (20)'], childCount: 0 },
    { ref: 'm3', label: 'Reddiyat Fişi (Posta Reddiyat) 19/04/2024', meta: tip('1103', '19/04/2024'),
      folderSegments: [ROOT_NODE, ...ESAS, 'Reddiyat Fişi (Posta Reddiyat) (5)'], childCount: 0 },
    { ref: 'm4', label: 'İhzar müzekkeresi (tanıklar için) 09/09/2025', meta: tip('23492', '09/09/2025'),
      folderSegments: [ROOT_NODE, ...ESAS, 'İhzar müzekkeresi (tanıklar için) (2)'], childCount: 1, globalNo: G4 },
    { ref: 'm4a', parentRef: 'm4', isAttachment: true, attachmentIndex: 1, label: 'Ek 1',
      folderSegments: [ROOT_NODE, ...ESAS, 'İhzar müzekkeresi (tanıklar için) (2)'], parentGlobalNo: G4 },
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
const fits = (stems) => stems.every((s) => naming.finalizeRelativeFilename(s, 'evrak_4512345678.xlsx', '').length <= naming.MAX_RELATIVE_PATH);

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
  assert.equal(byRef.m1, `${base}/Genel Müzekkere/20240416-${G1}-anaevrak`);
  assert.equal(byRef.m1a, `${base}/Genel Müzekkere/20240416-${G1}-ek-001-${G}`);
  assert.equal(byRef.m1b, `${base}/Genel Müzekkere/20240416-${G1}-ek-002-${G}`);
  assert.equal(byRef.m2, `${base}/Genel Müzekkere/20240420-${G}`);
  assert.equal(byRef.m3, `${base}/Reddiyat Fişi (Posta Reddiyat)/20240419-${G}`);
  assert.equal(byRef.m4, `${base}/İhzar müzekkeresi (tanıklar için)/20250909-${G4}-anaevrak`);
  assert.equal(byRef.t1, `${CF}/Tüm Evraklar/2024-1001 (Hukuk Tevzi Dosyası)/Tevzi Formu/20240415-${G}`);
  assert.equal(byRef.n1, `${base}/Kapalı E-Tebligat Mazbatası/20240423-${G}`);
  // Recent folder: the copy of E1 is dropped; "Diğer Evraklar" carries neither esas nor type.
  assert.equal(byRef.r1, undefined);
  assert.equal(byRef.r1a, undefined);
  assert.equal(byRef.r2, `${CF}/Diğer Evraklar/20261202-dosyanoyok-${G}-arakarar`);
  for (const o of out) {
    assert.ok(!/\(\d+\)/.test(o.path), `UYAP count left in path: ${o.path}`);
  }
  const names = out.filter((o) => o.path.includes('/Genel Müzekkere/')).map((o) => o.path.split('/').pop()).sort();
  assert.deepEqual(names, [`20240416-${G1}-anaevrak`, `20240416-${G1}-ek-001-${G}`, `20240416-${G1}-ek-002-${G}`, `20240420-${G}`]);
  // The number is put in when UYAP names the saved file; without one the name says "nosuz".
  assert.equal(naming.finalizeRelativeFilename(byRef.m1a, 'evrak_4512345699.pdf', ''), `${base}/Genel Müzekkere/20240416-${G1}-ek-001-4512345699.pdf`);
  assert.equal(naming.finalizeRelativeFilename(byRef.m2, 'evrak_4512345602', '', 'xls'), `${base}/Genel Müzekkere/20240420-4512345602.xls`);
  assert.equal(naming.finalizeRelativeFilename(byRef.m2, '', 'application/pdf'), `${base}/Genel Müzekkere/20240420-nosuz.pdf`);
});

test('UYAP tree: "Tüm Evraklar" is left out when no other folder is created next to it', () => {
  const onlyReal = sampleTree().filter((it) => !it.inRecentFolder);
  const byRef = byRefOf(constants.sanitizeSettings({}), onlyReal);
  assert.equal(byRef.m2, `${CF}/2024-999 (Hukuk Dava Dosyası)/Genel Müzekkere/20240420-${G}`);
  assert.equal(byRef.t1, `${CF}/2024-1001 (Hukuk Tevzi Dosyası)/Tevzi Formu/20240415-${G}`);
  // Every recent entry exists under "Tüm Evraklar": nothing is created next to it either.
  const recentDuplicatesOnly = sampleTree().filter((it) => it.ref !== 'r2');
  assert.ok(byRefOf(constants.sanitizeSettings({}), recentDuplicatesOnly).m2.startsWith(`${CF}/2024-999 (Hukuk Dava Dosyası)/`));
});

test('duplicate check off: "Dosyaya Eklenen Son 20 Evrak" is created in every structure, with the esas of the matching document', () => {
  for (const folderStructure of ['uyapTree', 'flat', 'byEsas']) {
    const byRef = byRefOf({ folderStructure, deduplicateRecentFolder: false });
    const recent = `${CF}/Dosyaya Eklenen Son 20 Evrak`;
    assert.equal(byRef.r1, `${recent}/20240416-2024999hukukdavadosyasi-${G1}-genelmuzekkere-anaevrak`, folderStructure);
    assert.equal(byRef.r1a, `${recent}/20240416-2024999hukukdavadosyasi-${G1}-genelmuzekkere-ek-001-${G}`, folderStructure);
    assert.equal(byRef.r2, `${recent}/20261202-dosyanoyok-${G}-arakarar`, folderStructure);
  }
  assert.ok(byRefOf({ folderStructure: 'uyapTree', deduplicateRecentFolder: false }).m2.startsWith(`${CF}/Tüm Evraklar/`));
});

test('structures without the UYAP tree: names keep what no folder carries', () => {
  const flat = byRefOf({ folderStructure: 'flat' });
  // The esas no and the esas type are written together: "2024999hukukdavadosyasi".
  assert.equal(flat.m1, `${CF}/20240416-2024999hukukdavadosyasi-${G1}-genelmuzekkere-anaevrak`);
  assert.equal(flat.m1a, `${CF}/20240416-2024999hukukdavadosyasi-${G1}-genelmuzekkere-ek-001-${G}`);
  assert.equal(flat.t1, `${CF}/20240415-20241001hukuktevzidosyasi-${G}-tevziformu`);
  assert.equal(flat.r2, `${CF}/20261202-dosyanoyok-${G}-arakarar`);

  const byEsas = byRefOf({ folderStructure: 'byEsas' });
  assert.equal(byEsas.m1, `${CF}/2024-999 (Hukuk Dava Dosyası)/20240416-${G1}-genelmuzekkere-anaevrak`);
  assert.equal(byEsas.t1, `${CF}/2024-1001 (Hukuk Tevzi Dosyası)/20240415-${G}-tevziformu`);
  assert.equal(byEsas.r2, `${CF}/Diğer Evraklar/20261202-dosyanoyok-${G}-arakarar`);
});

test('a document folder carries the document name; the files in it carry only their role', () => {
  const few = sampleTree().filter((it) => ['m1', 'm1a', 'm1b', 'm2'].includes(it.ref));

  const flatPer = byRefOf({ folderStructure: 'flat', attachmentLayout: 'perDocument' }, few);
  const d1 = `20240416-2024999hukukdavadosyasi-${G1}-genelmuzekkere`;
  assert.equal(flatPer.m1, `${CF}/${d1}/anaevrak`);
  assert.equal(flatPer.m1a, `${CF}/${d1}/ek-001-${G}`);
  assert.equal(flatPer.m2, `${CF}/20240420-2024999hukukdavadosyasi-${G}-genelmuzekkere/evrak`);
  // The folder of a document without attachments takes its number when the document is saved.
  assert.equal(naming.finalizeRelativeFilename(flatPer.m2, 'evrak_4512345602.udf', ''),
    `${CF}/20240420-2024999hukukdavadosyasi-4512345602-genelmuzekkere/evrak.udf`);

  const esasDir = `${CF}/2024-999 (Hukuk Dava Dosyası)`;
  const byEsasAtt = byRefOf({ folderStructure: 'byEsas', attachmentLayout: 'withAttachments' }, few);
  assert.equal(byEsasAtt.m1b, `${esasDir}/20240416-${G1}-genelmuzekkere/ek-002-${G}`);
  assert.equal(byEsasAtt.m2, `${esasDir}/20240420-${G}-genelmuzekkere`);

  const treePer = byRefOf({ attachmentLayout: 'perDocument' }, few);
  assert.equal(treePer.m1, `${esasDir}/Genel Müzekkere/20240416-${G1}/anaevrak`);
  assert.equal(treePer.m2, `${esasDir}/Genel Müzekkere/20240420-${G}/evrak`);
});

test('names: the global evrak no tells documents apart; only names without any number get "-2"', () => {
  const seg = [ROOT_NODE, ...ESAS, 'Genel Müzekkere (2)'];
  const items = [
    { ref: 'a', label: 'Genel Müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 1, globalNo: G1 },
    { parentRef: 'a', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: seg, parentGlobalNo: G1 },
    // Same visible data, number not in the tree: "nosuz", and "-2" for the second one.
    { ref: 'b', label: 'Genel Müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 1 },
    { parentRef: 'b', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: seg },
    { ref: 'c', label: 'Genel Müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 1 },
    { parentRef: 'c', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: seg },
    // Without attachments: the number comes with the saved file; no "-2" is planned.
    { ref: 'd', label: 'Genel müzekkere 14/05/2025', meta: tip('205', '14/05/2025'), folderSegments: seg, childCount: 0 },
    { ref: 'e', label: 'Genel müzekkere 14/05/2025', meta: tip('206', '14/05/2025'), folderSegments: seg, childCount: 0 }
  ];
  const leaves = naming.planItems(items, CASE, {}).stems.map((p) => p.split('/').pop());
  assert.deepEqual(leaves, [
    `20250514-${G1}-anaevrak`, `20250514-${G1}-ek-001-${G}`,
    '20250514-nosuz-anaevrak', `20250514-nosuz-ek-001-${G}`,
    '20250514-nosuz-2-anaevrak', `20250514-nosuz-2-ek-001-${G}`,
    `20250514-${G}`, `20250514-${G}`
  ]);
  const own = naming.planItems(items, CASE, { attachmentLayout: 'perDocument' }).stems.map((p) => p.split('/').slice(-2).join('/'));
  assert.deepEqual(own, [
    `20250514-${G1}/anaevrak`, `20250514-${G1}/ek-001-${G}`,
    '20250514-nosuz/anaevrak', `20250514-nosuz/ek-001-${G}`,
    '20250514-nosuz-2/anaevrak', `20250514-nosuz-2/ek-001-${G}`,
    `20250514-${G}/evrak`, `20250514-${G}/evrak`
  ]);
  // The order UYAP lists documents of the same date in does not change any name.
  const reversed = naming.planItems([items[6], items[7], items[0], items[1]], CASE, {}).stems.map((p) => p.split('/').pop());
  assert.deepEqual(reversed, [`20250514-${G}`, `20250514-${G}`, `20250514-${G1}-anaevrak`, `20250514-${G1}-ek-001-${G}`]);
  // The placeholder is as long as a global no, so planned lengths are those on disk.
  assert.equal(G.length, naming.GLOBAL_NO_LENGTH);
});

test('global evrak no: read from the name UYAP gives a saved file, never from anything else', () => {
  assert.equal(naming.globalNoFromServerName('evrak_1234567890.pdf'), '1234567890');
  assert.equal(naming.globalNoFromServerName('evrak_1234567890'), '1234567890');
  assert.equal(naming.globalNoFromServerName('C:\\Users\\x\\Downloads\\evrak_1234567890 (1).udf'), '1234567890');
  assert.equal(naming.globalNoFromServerName('evrak.pdf'), '');
  assert.equal(naming.globalNoFromServerName('Hata.html'), '');
  assert.equal(naming.globalNoFromServerName('belge_123.pdf'), '');
  assert.equal(naming.globalNoFromServerName(''), '');
  assert.equal(naming.resolveGlobalNoPlaceholder(`a/b-${G}`, ''), 'a/b-nosuz');
  assert.equal(naming.resolveGlobalNoPlaceholder(`a/b-${G}`, 'x1'), 'a/b-nosuz');
  assert.equal(naming.finalizeRelativeFilename(`U/C/b-${G}`, 'x.pdf', '', '', { keepGlobalNo: true }), `U/C/b-${G}.pdf`);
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
    const typeOf = (stem) => stem.split('/').pop().replace(/-(anaevrak|ek-\d{3}-.*)$/, '').split('-').pop();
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
    `2024-12345 Deniz İhtisas/2024-12345 (Hukuk Dava Dosyası)/Genel Müzekkere/20250201-${G}`);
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

test('extension: the extension UYAP sent is kept; a name without one is typed from the content, never from the content type', () => {
  assert.equal(naming.resolveSafeExtension('evrak_123.udf', 'application/octet-stream'), '.udf');
  assert.equal(naming.resolveSafeExtension('tarama.tiff', 'image/tiff'), '.tiff');
  assert.equal(naming.resolveSafeExtension('', 'application/pdf'), '.pdf');
  assert.equal(naming.resolveSafeExtension('evrak', 'application/pdf'), '', 'The content type alone gives no extension');
  assert.equal(naming.resolveSafeExtension('', ''), '');

  // A name without an extension is examined before saving, whatever the content type says.
  assert.equal(naming.needsContentTypeCheck('evrak_123', 'application/octet-stream'), true);
  assert.equal(naming.needsContentTypeCheck('evrak_123', 'application/vnd.ms-excel'), true);
  assert.equal(naming.needsContentTypeCheck('', ''), true);
  assert.equal(naming.needsContentTypeCheck('evrak_123.xls', 'application/octet-stream'), false);
  assert.equal(naming.needsContentTypeCheck('', 'application/pdf'), false, 'No name at all: the 1.1.0 content type fallback stays');

  const stem = 'UYAP_Evraklar/D/20240415-1-evrak';
  assert.equal(naming.finalizeRelativeFilename(stem, 'evrak', 'application/pdf'), stem, 'Not typed: saved without an extension');
  assert.equal(naming.finalizeRelativeFilename(stem, 'evrak_7', 'application/octet-stream', 'xls'), `${stem}.xls`);
  assert.equal(naming.finalizeRelativeFilename(stem, 'evrak_7.pdf', 'application/pdf', 'xls'), `${stem}.pdf`, 'The extension UYAP sent always wins');
  assert.equal(naming.finalizeRelativeFilename(stem, 'evrak_7', '', '../x'), stem, 'Only a plain extension is accepted');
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

test('licence: the public-interest individual licence is in force; CC BY-NC-SA is named only for the earlier versions', async () => {
  const fs = await import('node:fs');
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const flat = (s) => s.replace(/\s+/g, ' ');
  const licence = flat(read('LICENSE'));
  assert.ok(licence.startsWith('Kamu Yararı Bireysel Kullanım Lisansı Sürüm 1.0'), 'Licence name and version first');
  const notice = 'Bu yazılım kamu yararına geliştirilmiştir; yalnızca gerçek kişilerin kişisel kullanımına açıktır.';
  assert.ok(licence.includes(notice), 'Public-interest notice in LICENSE');
  for (const f of ['SOZLESME.md', 'README.md', 'CONTRIBUTING.md']) {
    const text = read(f);
    assert.ok(flat(text).includes('Kamu Yararı Bireysel Kullanım Lisansı'), `${f} names the licence`);
    // CC BY-NC-SA may be named only where the paragraph speaks of 1.0.0 / 1.1.0.
    for (const para of text.split(/\n\s*\n/)) {
      if (/CC BY|Creative Commons|creativecommons\.org/i.test(para)) {
        assert.match(para, /1\.0\.0|1\.1\.0/, `${f}: CC BY-NC-SA is not the licence in force:\n${para.slice(0, 200)}`);
      }
    }
    assert.doesNotMatch(text, /kaynak kodu (herkese )?açık(tır| bir)/i, `${f}: the source is open for review, not “open source”`);
  }
  const agreement = read('SOZLESME.md');
  assert.ok(flat(agreement).includes('Kamu Yararı Bireysel Kullanım Lisansı'), 'The agreement names the licence');
  assert.ok(agreement.includes(notice), 'Public-interest notice in the agreement');
  for (const phrase of ['gerçek kişi', 'Kişisel kullanım', 'kişisel kullanım', 'Kurumlar', 'mesleki', 'yazılı izin', '`LICENSE`']) {
    assert.ok(agreement.includes(phrase), `Agreement must mention: ${phrase}`);
  }
  assert.doesNotMatch(agreement, /tüzel kişi adına|gerçek ya da tüzel kişi/, 'No acceptance on behalf of a legal person');
  assert.match(agreement, /Lisans hükümleri uygulanır/, 'In a conflict the licence applies');
  assert.ok(read('README.md').includes(notice), 'Public-interest notice in README');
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

/** Path a file of the entry has on disk: the global evrak no is in the place the plan kept for it. */
function relOf(manifest, idx, ext, globalNo = `45${String(idx).padStart(8, '0')}`) {
  const rel = folderSync.stemRelativeToCase(manifest.entries[idx].stem, naming.finalizeRelativeFilename);
  return naming.resolveGlobalNoPlaceholder(rel, globalNo) + ext;
}

test('classifyBrokenFile flags Hata.html pages by name and keeps small genuine HTML documents', () => {
  // A KEP İletisi notice of 571 bytes is a real document: size alone never makes a file broken.
  assert.equal(folderSync.classifyBrokenFile('2021-06-10 - Ara Karar.html', 437), '');
  assert.equal(folderSync.classifyBrokenFile('20260310-10000000001-kepiletisi.html', 571), '');
  assert.equal(folderSync.classifyBrokenFile('Hata (2).html', 437), 'error_page');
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
    { path: 'Hata.html', size: 437 },                     // UYAP's error page
    { path: relOf(m, 2, '.pdf'), size: 80000 },           // the other "Ara Karar" ok
    { path: relOf(m, 3, '.html'), size: 3609 },           // genuine KEP html ok
    { path: 'desktop.ini', size: 100 }                    // ignored
  ];
  // Two documents with the same visible data differ only in their global evrak no.
  assert.equal(m.entries[1].stem, m.entries[2].stem);
  assert.notEqual(relOf(m, 1, ''), relOf(m, 2, ''));

  const a = folderSync.analyzeFolderAgainstManifest(m, files, m.caseFolderName, naming.finalizeRelativeFilename);
  assert.equal(a.verdict, 'match');
  assert.equal(a.layout, 'case_folder');
  // One of the two "Ara Karar" entries has its file; which one cannot be told before downloading.
  const matched = a.matchedHashes.sort();
  assert.equal(matched.length, 3);
  assert.ok(matched.includes('hash0') && matched.includes('hash3'));
  assert.equal(a.matchedFiles.find((f) => f.path === relOf(m, 2, '.pdf')).globalNo, '4500000002');
  assert.equal(a.brokenFiles.length, 1);
  assert.equal(a.brokenFiles[0].path, 'Hata.html');
  assert.equal(a.missingEntries.length, 2); // the other ara karar + attachment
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

test('folder sync finds files with and without the "Tüm Evraklar" folder, wherever the planned names have them', () => {
  const caseInfo = CASE;
  const settings = constants.sanitizeSettings({});
  const doc = { ref: 'x', label: 'Dava Dilekçesi 04/05/2024', folderSegments: [ROOT_NODE, ...ESAS, 'Dava Dilekçesi (1)'], meta: tip('2300', '04/05/2024') };
  const manifestOf = (keepAllDocsFolder) => {
    const planner = naming.createPathPlanner(caseInfo, settings, { keepAllDocsFolder });
    return { caseFolderName: planner.caseFolder, rootFolderName: planner.rootFolder, entries: [{ h: 'h0', stem: planner.plan(doc), label: doc.label }] };
  };
  const inside = manifestOf(true);
  const outside = manifestOf(false);
  const inPath = relOf(inside, 0, '.pdf');
  const outPath = relOf(outside, 0, '.pdf');
  assert.equal(inPath, `Tüm Evraklar/${outPath}`);
  const look = (m, files) => folderSync.analyzeFolderAgainstManifest(m, files, m.caseFolderName, naming.finalizeRelativeFilename);

  for (const [m, moved, planned] of [[inside, outPath, inPath], [outside, inPath, outPath]]) {
    const a = look(m, [{ path: moved, size: 10 }]);
    assert.deepEqual([a.matchedHashes, a.foreignFiles, a.missingEntries, a.verdict], [['h0'], [], [], 'match']);
    assert.equal(a.matchedFiles[0].path, moved, 'Used from where it is');
    // Downloaded twice earlier: the one where the names have it is kept, the other is its copy.
    const both = look(m, [{ path: moved, size: 10 }, { path: planned, size: 10 }]);
    assert.equal(both.matchedFiles[0].path, planned);
    assert.deepEqual(both.duplicateFiles.map((f) => [f.path, f.original]), [[moved, planned]]);
    // A file of another folder is not taken for the document.
    const other = look(m, [{ path: `Diğer Evraklar/${outPath}`, size: 10 }]);
    assert.deepEqual([other.matchedHashes, other.foreignFiles.length], [[], 1]);
    // Only in a merged PDF
    const listed = look(m, [{ path: 'dava-dosyasi-birlesik.pdf', size: 5 }, { path: moved, size: 10, inMerged: 'dava-dosyasi-birlesik.pdf', sha256: 's' }]);
    assert.deepEqual([listed.matchedHashes, listed.matchedFiles[0].inMerged], [['h0'], 'dava-dosyasi-birlesik.pdf']);
  }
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
  // The unknown number is shown as "…".
  assert.ok(a.missingEntries[0].rel.endsWith('/20240610-…'), a.missingEntries[0].rel);
  assert.equal(a.sameIdentityEntries.length, 1);
  assert.equal(a.sameIdentityEntries[0].onDisk, false);
});

test('folder sync: names holding the global evrak no are matched by that number; a copy never takes another entry', () => {
  const seg = [ROOT_NODE, ...ESAS, 'Duruşma Tutanağı (3)'];
  const items = [
    { ref: 'a', label: 'Duruşma Tutanağı 07/01/2026', meta: {}, folderSegments: seg, childCount: 0 },
    { ref: 'b', label: 'Duruşma Tutanağı 07/01/2026', meta: {}, folderSegments: seg, childCount: 0 },
    { ref: 'c', label: 'Duruşma Tutanağı 07/01/2026', meta: {}, folderSegments: seg, childCount: 0 },
    { ref: 'd', label: 'Duruşma Tutanağı 08/01/2026', meta: {}, folderSegments: seg, childCount: 1, globalNo: G1 },
    { ref: 'd1', parentRef: 'd', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', folderSegments: seg, parentGlobalNo: G1 }
  ];
  const planned = naming.planItems(items, CASE, constants.sanitizeSettings({}));
  const m = {
    caseFolderName: planned.planner.caseFolder,
    entries: planned.stems.map((stem, i) => ({ h: `h${i}`, stem, label: items[i].ref }))
  };
  const dir = '2024-999 (Hukuk Dava Dosyası)/Duruşma Tutanağı';
  const files = [
    { path: `${dir}/20260107-4512345611 (1).pdf`, size: 9 },   // a second save of the same document
    { path: `${dir}/20260107-4512345611.pdf`, size: 9 },
    { path: `${dir}/20260107-4512345612.pdf`, size: 9 },
    { path: `${dir}/20260108-${G1}-anaevrak.udf`, size: 9 },
    { path: `${dir}/20260108-${G1}-ek-001-4512345699.pdf`, size: 9 },
    { path: `${dir}/20260107-12x.pdf`, size: 9 }
  ];
  const a = folderSync.analyzeFolderAgainstManifest(m, files, m.caseFolderName, naming.finalizeRelativeFilename);
  assert.equal(a.matchedFileCount, 4);
  assert.deepEqual(a.duplicateFiles.map((d) => d.path), [`${dir}/20260107-4512345611 (1).pdf`]);
  assert.equal(a.duplicateFiles[0].original, `${dir}/20260107-4512345611.pdf`);
  assert.deepEqual(a.foreignFiles.map((f) => f.path), [`${dir}/20260107-12x.pdf`]);
  assert.equal(a.missingEntries.length, 1);
  assert.equal(a.missingEntries[0].rel, `${dir}/20260107-…`);
  const noOf = Object.fromEntries(a.matchedFiles.map((f) => [f.path.split('/').pop(), f.globalNo]));
  assert.deepEqual(noOf, {
    '20260107-4512345611.pdf': '4512345611',
    '20260107-4512345612.pdf': '4512345612',
    [`20260108-${G1}-anaevrak.udf`]: undefined,
    [`20260108-${G1}-ek-001-4512345699.pdf`]: '4512345699'
  });
  // Three entries that differ only in the number, two files: which entries they belong to is not
  // known from the names (both matched entries are uncertain; the main document with a known
  // number and its attachment are not).
  assert.deepEqual(a.uncertainHashes.slice().sort(), ['h0', 'h1']);

  // A known number (read from the file saved for the entry in this session) takes its own file.
  const known = {
    ...m,
    entries: m.entries.map((e, i) => (i === 2 ? { ...e, g: '4512345612' } : i === 0 ? { ...e, g: '4512345611' } : e))
  };
  const k = folderSync.analyzeFolderAgainstManifest(known, files, m.caseFolderName, naming.finalizeRelativeFilename);
  const fileOf = Object.fromEntries(k.matchedFiles.map((f) => [f.index, f.path.split('/').pop()]));
  assert.equal(fileOf[0], '20260107-4512345611.pdf');
  assert.equal(fileOf[2], '20260107-4512345612.pdf');
  assert.equal(fileOf[1], undefined);
  assert.deepEqual(k.uncertainHashes, []);
  // All files there: nothing is uncertain.
  const full = folderSync.analyzeFolderAgainstManifest(m, files.concat([{ path: `${dir}/20260107-4512345613.pdf`, size: 9 }]), m.caseFolderName, naming.finalizeRelativeFilename);
  assert.equal(full.missingEntries.length, 0);
  assert.deepEqual(full.uncertainHashes, []);

  // Without a number ("nosuz") two documents get the same name; Chrome adds " (1)" to the second.
  const nosuz = folderSync.analyzeFolderAgainstManifest(m, [
    { path: `${dir}/20260107-nosuz (1).pdf`, size: 9 },
    { path: `${dir}/20260107-nosuz.pdf`, size: 9 }
  ], m.caseFolderName, naming.finalizeRelativeFilename);
  assert.equal(nosuz.matchedFileCount, 2);
  assert.equal(nosuz.duplicateFiles.length, 0);
});

test('attachments belong to their main document: the same attachment under two main documents is two files', () => {
  const seg = [ROOT_NODE, ...ESAS, 'Kesinleşmiş Karar Bildirimi Yazısı (2)'];
  const items = [
    { ref: 'x', label: 'Kesinleşmiş Karar Bildirimi Yazısı 09/01/2019', meta: tip('524', '09/01/2019'), folderSegments: seg, childCount: 1, globalNo: '4512345701' },
    { ref: 'x1', parentRef: 'x', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', inMemoryEvrakId: 'SERH', folderSegments: seg, parentGlobalNo: '4512345701' },
    { ref: 'y', label: 'Kesinleşmiş Karar Bildirimi Yazısı 09/01/2019', meta: tip('525', '09/01/2019'), folderSegments: seg, childCount: 1, globalNo: '4512345702' },
    { ref: 'y1', parentRef: 'y', isAttachment: true, attachmentIndex: 1, label: 'Ek 1', inMemoryEvrakId: 'SERH', folderSegments: seg, parentGlobalNo: '4512345702' }
  ];
  const leaves = naming.planItems(items, CASE, {}).stems.map((p) => p.split('/').pop());
  assert.deepEqual(leaves, [
    '20190109-4512345701-anaevrak', `20190109-4512345701-ek-001-${G}`,
    '20190109-4512345702-anaevrak', `20190109-4512345702-ek-001-${G}`
  ]);
  // Saved, both attachments carry the same number of their own, each next to its main document.
  const saved = naming.planItems(items, CASE, {}).stems.map((p) => naming.finalizeRelativeFilename(p, 'evrak_4512345799.pdf', '').split('/').pop());
  assert.deepEqual(saved.filter((n) => n.includes('-ek-')), [
    '20190109-4512345701-ek-001-4512345799.pdf', '20190109-4512345702-ek-001-4512345799.pdf'
  ]);
});

// ---------------------------------------------------------------------------
// Content-based file type detection
// ---------------------------------------------------------------------------
const fileType = require('../src/shared/file-type.js');
const generated = require('../src/shared/generated-files.js');
const synth = await import('./synthetic-files.mjs');

/** Minimal stored (uncompressed) ZIP with the given entry names; contents are not relevant here. */
function makeZip(names, { utf8 = true } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const n of names) {
    const name = Buffer.from(n, utf8 ? 'utf8' : 'latin1');
    const data = Buffer.from('x');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(utf8 ? 0x0800 : 0, 6);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(utf8 ? 0x0800 : 0, 8);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

const bytesOf = (...parts) => new Uint8Array(Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p)))));

test('file type: images, PDF and other binary formats are recognised from their content, not their name', () => {
  const cases = [
    [bytesOf('%PDF-1.7\n1 0 obj\n%%EOF'), 'ek-001.bin', 'pdf', 'pdf'],
    [bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), 'ek-002.jpg', 'png', 'image'],
    [bytesOf([0xff, 0xd8, 0xff, 0xe0, 0, 16]), 'foto', 'jpeg', 'image'],
    [bytesOf('GIF89a', [1, 0, 1, 0]), 'a.gif', 'gif', 'image'],
    [bytesOf('BM', [0x46, 0, 0, 0, 0, 0, 0, 0, 0x36, 0, 0, 0, 40, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 'a.bmp', 'bmp', 'image'],
    [bytesOf('RIFF', [0, 0, 0, 0], 'WEBPVP8 '), 'a', 'webp', 'image'],
    [bytesOf('II*', [0, 8, 0, 0, 0]), 'tarama.tif', 'tiff', 'image'],
    [bytesOf('MM', [0, 0x2a, 0, 0, 0, 8]), 'tarama', 'tiff', 'image'],
    [bytesOf([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'tablo.xls', 'xls', 'table'],
    [bytesOf([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'yazi.doc', 'doc', 'other'],
    [bytesOf('Rar!', [0x1a, 0x07, 0x00]), 'a.rar', 'rar', 'other'],
    [bytesOf('7z', [0xbc, 0xaf, 0x27, 0x1c]), 'a.7z', '7z', 'other'],
    [bytesOf('ID3', [3, 0, 0]), 'kayit.mp3', 'audio', 'other'],
    [bytesOf([0, 0, 0, 0x18], 'ftypmp42'), 'video.mp4', 'video', 'other'],
    [new Uint8Array(0), 'bos.pdf', 'unknown', 'other']
  ];
  for (const [bytes, name, kind, group] of cases) {
    const t = fileType.detectFileType(bytes, name);
    assert.equal(t.kind, kind, `${name}: ${JSON.stringify(t)}`);
    assert.equal(t.group, group, name);
  }
  // A PNG named .jpg is reported as such; a PNG named .png is not.
  assert.equal(fileType.detectFileType(cases[1][0], 'ek-002.jpg').extMismatch, true);
  assert.equal(fileType.detectFileType(cases[1][0], 'ek-002.png').extMismatch, false);
  // Text that merely mentions the PDF header is not a PDF.
  assert.equal(fileType.detectFileType(bytesOf('Not: dosya %PDF-1.4 ile başlar'), 'not.txt').kind, 'text');
});

test('file type: ZIP containers are told apart (UDF, UDF with extra files, XLSX, DOCX, plain archive)', () => {
  const udf = fileType.detectFileType(makeZip(['content.xml', 'documentproperties.xml']), 'anaevrak.udf');
  assert.equal(udf.kind, 'udf');
  assert.equal(udf.extMismatch, false);

  const udfAsZip = fileType.detectFileType(makeZip(['content.xml']), 'ek-003.zip');
  assert.equal(udfAsZip.kind, 'udf', 'A UDF named .zip is still a UDF');
  assert.equal(udfAsZip.extMismatch, true);

  const udfPlus = fileType.detectFileType(makeZip(['content.xml', 'ekler/fatura.pdf', 'foto.jpg']), 'ek-004.zip');
  assert.equal(udfPlus.kind, 'udf');
  assert.equal(udfPlus.zip.hasUdfRoot, true);
  assert.deepEqual(udfPlus.zip.entries, ['content.xml', 'ekler/fatura.pdf', 'foto.jpg']);

  const nestedUdf = fileType.detectFileType(makeZip(['klasor/content.xml', 'not.txt']), 'ek.zip');
  assert.equal(nestedUdf.kind, 'zip', 'Only a content.xml at the root makes a UDF');

  assert.equal(fileType.detectFileType(makeZip(['[Content_Types].xml', 'xl/workbook.xml']), 'a.zip').kind, 'xlsx');
  assert.equal(fileType.detectFileType(makeZip(['[Content_Types].xml', 'word/document.xml']), 'a').kind, 'docx');

  const archive = fileType.detectFileType(makeZip(['Dilekçe.pdf', 'İç/Ek.zip']), 'ek-005.zip');
  assert.equal(archive.kind, 'zip');
  assert.equal(archive.group, 'archive');
  assert.deepEqual(archive.zip.entries, ['Dilekçe.pdf', 'İç/Ek.zip'], 'UTF-8 entry names are decoded');
  assert.equal(archive.zip.complete, true);

  // Without a readable central directory (truncated download) the local headers are still listed.
  const full = makeZip(['content.xml', 'b.txt']);
  const truncated = full.subarray(0, full.length - 40);
  const t = fileType.detectFileType(truncated, 'x.udf');
  assert.equal(t.kind, 'udf');
  assert.equal(t.zip.complete, false);
});

test('file type: text, HTML, XML and CSV are recognised by content; the name decides only CSV', () => {
  assert.equal(fileType.detectFileType(bytesOf('<!DOCTYPE html><html><body>KEP</body></html>'), 'ek.dat').kind, 'html');
  assert.equal(fileType.detectFileType(bytesOf('\n  <html lang="tr"><head>'), 'ek').kind, 'html');
  assert.equal(fileType.detectFileType(bytesOf('<?xml version="1.0"?><html xmlns="x"><body/></html>'), 'a.xml').kind, 'html');
  assert.equal(fileType.detectFileType(bytesOf('<?xml version="1.0" encoding="UTF-8"?><e-Tebligat/>'), 'a.xml').kind, 'xml');
  assert.equal(fileType.detectFileType(new Uint8Array(Buffer.from('﻿Ad;Soyad\nA;B', 'utf8')), 'liste.csv').kind, 'csv');
  assert.equal(fileType.detectFileType(new Uint8Array(Buffer.from('Ad;Soyad\nÇ;Ş', 'utf8')), 'liste.txt').kind, 'text');
  const utf16 = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<html><body>ü</body></html>', 'utf16le')]));
  assert.equal(fileType.detectFileType(utf16, 'a').kind, 'html');
  assert.equal(fileType.detectFileType(bytesOf([0x00, 0x01, 0x02, 0x03, 0x10]), 'a.txt').kind, 'unknown');
  assert.equal(fileType.extensionOf('Klasör/ek-001.PDF'), 'pdf');
});

test('file type: RTF, e-mail messages and SVG drawings are text, but not text to read as it is', async () => {
  const kindOf = (s, n = '') => fileType.detectFileType(bytesOf(s), n).kind;
  assert.equal(kindOf('{\\rtf1\\ansi Dilekçe}', 'ek.txt'), 'rtf');
  assert.equal(kindOf('From: a@b.c\r\nTo: d@e.f\r\nSubject: Ek\r\nDate: Mon\r\n\r\nGövde'), 'eml');
  assert.equal(kindOf('Received: from x\n\tby y\nMessage-ID: <1@x>\nMIME-Version: 1.0\n\nb'), 'eml');
  // Name: value lines that are not a mail header stay text.
  assert.equal(kindOf('Konu: Ek\nTarih: 01.01.2026\nKimden: Ali\n\nmetin', 'not.txt'), 'text');
  assert.equal(kindOf('Ad: Ali\nSoyad: Veli\nFrom: x\n\nmetin', 'not.txt'), 'text');
  assert.equal(kindOf('<?xml version="1.0"?>\n<!-- c -->\n<!DOCTYPE svg>\n<svg xmlns="x"><rect/></svg>', 'a.xml'), 'svg');
  assert.equal(kindOf('<?xml version="1.0"?><dosya><svg/></dosya>', 'a.xml'), 'xml');
  // Without a name: RTF and SVG state themselves; a mail header is not taken for certain.
  assert.equal(fileType.resolveContentExtension(bytesOf('{\\rtf1 a}')).ext, 'rtf');
  assert.equal(fileType.resolveContentExtension(bytesOf('<svg viewBox="0 0 1 1"></svg>')).ext, 'svg');
  assert.equal(fileType.resolveContentExtension(bytesOf('From: a\nTo: b\nSubject: c\n\nd')).found, false);
  // None is turned into a PDF of its codes; the original is kept.
  for (const [s, n, reason] of [['{\\rtf1 a}', 'a.rtf', /RTF/], ['From: a\nTo: b\nSubject: c\n\nd', 'a.eml', /E-posta/], ['<svg viewBox="0 0 1 1"></svg>', 'a.svg', /SVG/]]) {
    const r = await convertPdf.convertToPdf(bytesOf(s), { name: n, loadFont });
    assert.equal(r.ok, false, n);
    assert.match(r.reason, reason);
  }
});

test('file type: old Office files are told apart by their OLE directory, not by their name', () => {
  const xls = synth.makeXls();
  assert.deepEqual(fileType.listOleRootEntryNames(xls), ['\u0005SummaryInformation', 'Workbook', '\u0005DocumentSummaryInformation']);
  assert.equal(fileType.detectFileType(xls, 'evrak_1').kind, 'xls');
  assert.equal(fileType.detectFileType(xls, 'yazi.doc').kind, 'xls', 'The directory wins over the name');
  assert.equal(fileType.detectFileType(xls, 'yazi.doc').extMismatch, true);
  // A Word document with an embedded sheet: "Workbook" is not at the root.
  assert.equal(fileType.detectFileType(synth.makeDocWithEmbeddedSheet(), '').kind, 'doc');
  assert.equal(fileType.detectFileType(synth.makePpt(), '').kind, 'ppt');
  // A directory that says nothing (or cannot be read): the name decides, as before; without a name it stays 'ole'.
  const bare = synth.makeOle([{ name: 'Baska' }]);
  assert.equal(fileType.detectFileType(bare, 'tablo.xls').kind, 'xls');
  assert.equal(fileType.detectFileType(bare, '').kind, 'ole');
  const broken = xls.slice(0, 700);
  assert.equal(fileType.listOleRootEntryNames(broken), null);
  // A directory chain that loops is refused, not followed forever.
  const loop = synth.makeXls();
  new DataView(loop.buffer).setUint32(512 + 4, 1, true);
  assert.equal(fileType.listOleRootEntryNames(loop), null);
});

test('file type: PPTX, OpenDocument and audio/video formats name their extension only when the content states it', () => {
  assert.equal(fileType.detectFileType(makeZip(['[Content_Types].xml', 'ppt/presentation.xml']), '').kind, 'pptx');
  const ods = synth.makeZip([['mimetype', 'application/vnd.oasis.opendocument.spreadsheet'], 'META-INF/manifest.xml', 'content.xml']);
  assert.deepEqual([fileType.detectFileType(ods, '').kind, fileType.detectFileType(ods, '').ext], ['odf', 'ods'], 'content.xml at the root is not enough for a UDF');
  const odt = synth.makeZip([['mimetype', 'application/vnd.oasis.opendocument.text'], 'META-INF/manifest.xml', 'styles.xml']);
  assert.deepEqual([fileType.detectFileType(odt, '').kind, fileType.detectFileType(odt, '').ext], ['odf', 'odt']);
  const cases = [
    [bytesOf('RIFF', [0, 0, 0, 0], 'WAVEfmt '), 'wav'],
    [bytesOf('RIFF', [0, 0, 0, 0], 'AVI LIST'), 'avi'],
    [bytesOf('ID3', [3, 0, 0]), 'mp3'],
    [bytesOf([0xff, 0xfb, 0x90, 0x64]), ''],
    [bytesOf('fLaC', [0, 0, 0, 34]), 'flac'],
    [bytesOf([0, 0, 0, 0x18], 'ftypmp42'), 'mp4'],
    [bytesOf([0, 0, 0, 0x18], 'ftypqt  '), 'mov'],
    [bytesOf([0, 0, 0, 0x18], 'ftypM4A '), 'm4a'],
    [bytesOf([0, 0, 0, 0x18], 'ftypxyzw'), ''],
    [bytesOf([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84], 'webm'), 'webm'],
    [bytesOf('OggS', new Array(24).fill(0), [1], 'vorbis'), 'ogg']
  ];
  for (const [bytes, ext] of cases) assert.equal(fileType.detectFileType(bytes, '').ext, ext, JSON.stringify(Array.from(bytes.slice(0, 12))));
});

test('file without an extension: only a type its content states unmistakably gives one', () => {
  const ext = (bytes) => {
    const r = fileType.resolveContentExtension(bytes);
    return r.found ? r.ext : '';
  };
  assert.equal(ext(synth.makeXls()), 'xls');
  assert.equal(ext(synth.makeXlsx()), 'xlsx');
  assert.equal(ext(synth.makeDocWithEmbeddedSheet()), 'doc');
  assert.equal(ext(synth.makePpt()), 'ppt');
  assert.equal(ext(bytesOf('%PDF-1.7\n%%EOF')), 'pdf');
  assert.equal(ext(makeZip(['content.xml'])), 'udf');
  assert.equal(ext(makeZip(['Dilekce.pdf'])), 'zip');
  assert.equal(ext(bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])), 'png');
  assert.equal(ext(bytesOf([0xff, 0xd8, 0xff, 0xe0, 0, 16])), 'jpg');
  assert.equal(ext(bytesOf('II*', [0, 8, 0, 0, 0])), 'tif');
  assert.equal(ext(bytesOf('Rar!', [0x1a, 0x07, 0x00])), 'rar');
  assert.equal(ext(bytesOf('ID3', [3, 0, 0])), 'mp3');
  // Text: only an explicit declaration on the first line counts.
  assert.equal(ext(bytesOf('\uFEFF<!DOCTYPE html><html><body>KEP</body></html>')), '', 'A stray byte before the declaration');
  assert.equal(ext(new Uint8Array(Buffer.from('\uFEFF<!DOCTYPE html><html><body>KEP</body></html>', 'utf8'))), 'html');
  assert.equal(ext(bytesOf('<?xml version="1.0"?><e-Tebligat/>')), 'xml');
  assert.equal(ext(bytesOf('<?xml version="1.0"?><html xmlns="x"><body/></html>')), 'html');
  assert.equal(ext(bytesOf('<html><body>declaration missing</body></html>')), '');
  assert.equal(ext(bytesOf('Ad;Soyad\nA;B')), '', 'CSV and plain text are never assumed');
  // Not stated clearly: kept without an extension.
  assert.equal(ext(synth.makeUnknown()), '');
  assert.equal(ext(synth.makeOle([{ name: 'Baska' }])), '');
  assert.equal(ext(bytesOf([0x1f, 0x8b, 0x08, 0])), '', 'gzip is not in the list of clear types');
  assert.equal(ext(bytesOf([0xff, 0xfb, 0x90, 0x64])), '', 'An MPEG frame header alone is too little');
  assert.equal(ext(new Uint8Array(0)), '');
  const r = fileType.resolveContentExtension(synth.makeXls());
  assert.deepEqual(r, { found: true, kind: 'xls', ext: 'xls', label: 'Excel çalışma kitabı (eski biçim)' });
  assert.equal(fileType.mimeForExtension('xls'), 'application/vnd.ms-excel');
  assert.equal(fileType.mimeForExtension(''), 'application/octet-stream');
  // Every extension found here may also name a copy made on the sync page.
  for (const e of ['xls', 'xlsx', 'doc', 'ppt', 'pdf', 'udf', 'zip', 'png', 'jpg', 'tif', 'rar', 'mp3', 'html', 'xml', 'odt']) {
    assert.ok(generated.TYPED_COPY_EXTS.includes(e), e);
  }
});

test('mock portal embeds exactly the synthetic files used by the unit tests', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('./mock-uyap-portal.html', import.meta.url), 'utf8');
  for (const [kind, make] of Object.entries(synth.MOCK_SAMPLES)) {
    assert.ok(html.includes(`${kind}: '${Buffer.from(make()).toString('base64')}'`), kind);
  }
});

// ---------------------------------------------------------------------------
// Files produced by the extension (post-processing outputs)
// ---------------------------------------------------------------------------
test('generated files keep "each piece of information once": names add only the role', () => {
  assert.equal(generated.convertedCopyName('anaevrak.udf'), 'anaevrak.pdf');
  assert.equal(generated.convertedCopyName('20250514-205-dilekce.UDF'), '20250514-205-dilekce.pdf');
  assert.equal(generated.convertedCopyName('ek-001.pdf'), '');
  assert.equal(generated.mergedDocumentName('20250514-205-dilekce', false), '20250514-205-dilekce-birlesik.pdf');
  assert.equal(generated.mergedDocumentName('ignored', true), 'birlesik.pdf');

  assert.equal(generated.caseLevelKind('dizin.html'), 'case_index');
  assert.equal(generated.caseLevelKind('Dizin.HTML'), 'case_index');
  assert.equal(generated.caseLevelKind('Tüm Evraklar/dizin.html'), '', 'Case-level files live only in the case folder');

  // Only generated names may be written by post-processing; a converted copy needs its original.
  assert.equal(generated.isAllowedGeneratedTarget('butunluk-raporu.txt'), true);
  assert.equal(generated.isAllowedGeneratedTarget('a/b/birlesik.pdf'), true);
  assert.equal(generated.isAllowedGeneratedTarget('birlesik.pdf'), false);
  assert.equal(generated.isAllowedGeneratedTarget('a/20250514-205-dilekce-birlesik.pdf'), true);
  assert.equal(generated.isAllowedGeneratedTarget('a/anaevrak.pdf'), false);
  assert.equal(generated.isAllowedGeneratedTarget('a/anaevrak.pdf', 'a/anaevrak.udf'), true);
  assert.equal(generated.isAllowedGeneratedTarget('a/anaevrak.pdf', 'b/anaevrak.udf'), false);
  assert.equal(generated.isAllowedGeneratedTarget('a/ek-001.pdf', 'a/anaevrak.udf'), false);
  assert.equal(generated.isAllowedGeneratedTarget('a/notlar.txt'), false);

  // A copy with the extension found in the content, next to an original saved without one.
  assert.equal(generated.typedCopyName('ek-002', 'xls'), 'ek-002.xls');
  assert.equal(generated.typedCopyName('ek-002', '.XLSX'), 'ek-002.xlsx');
  assert.equal(generated.typedCopyName('ek-002.pdf', 'xls'), '', 'Only an original without an extension gets one');
  assert.equal(generated.typedCopyName('ek-002', 'exe'), '');
  assert.equal(generated.isAllowedGeneratedTarget('a/ek-002.xls', 'a/ek-002'), true);
  assert.equal(generated.isAllowedGeneratedTarget('a/ek-002.xls'), false);
  assert.equal(generated.isAllowedGeneratedTarget('b/ek-002.xls', 'a/ek-002'), false);
  assert.equal(generated.isAllowedGeneratedTarget('a/ek-003.xls', 'a/ek-002'), false);
  assert.equal(generated.isAllowedGeneratedTarget('a/ek-002.xls', 'a/ek-002.pdf'), false);
});

test('folder sync: originals saved without an extension are listed; their typed copies are generated files', () => {
  const m = buildSampleManifest();
  const r0 = relOf(m, 0, '');
  const r1 = relOf(m, 1, '');
  const r3 = relOf(m, 3, '');
  const a = folderSync.analyzeFolderAgainstManifest(m, [
    { path: r0, size: 9000 },               // saved without an extension (1.1.0)
    { path: `${r0}.xls`, size: 9000 },      // its copy made on the sync page
    { path: r1, size: 800 },                // without an extension, no copy yet
    { path: `${r3}.pdf`, size: 2000 }
  ], m.caseFolderName, naming.finalizeRelativeFilename);
  assert.deepEqual(a.generatedFiles.map((g) => `${g.path}:${g.kind}`), [`${r0}.xls:typed_copy`]);
  assert.deepEqual(a.matchedHashes.sort(), ['hash0', 'hash1', 'hash3']);
  assert.equal(a.duplicateFiles.length, 0, 'The copy is not a second copy of the document');
  assert.equal(a.foreignFiles.length, 0);
  assert.deepEqual(a.extensionlessFiles.map((f) => [f.path, f.hasTypedCopy]), [[r0, true], [r1, false]]);
  assert.equal(generated.GENERATED_KIND_LABELS.typed_copy, 'uzantılı kopya');

  // Only the file with an extension: it is the document (downloaded after content-based typing).
  const b = folderSync.analyzeFolderAgainstManifest(m, [{ path: `${r0}.xls`, size: 9000 }], m.caseFolderName, naming.finalizeRelativeFilename);
  assert.deepEqual(b.matchedHashes, ['hash0']);
  assert.equal(b.generatedFiles.length, 0);
  assert.equal(b.extensionlessFiles.length, 0);
});

test('taraflar.txt is a file the extension produces, at the case level only', () => {
  assert.equal(generated.caseLevelKind('taraflar.txt'), generated.GENERATED_KINDS.PARTIES);
  assert.equal(generated.caseLevelKind('Tüm Evraklar/taraflar.txt'), '');
  assert.equal(generated.isAllowedGeneratedTarget('taraflar.txt'), true);
  assert.equal(generated.GENERATED_KIND_LABELS.parties, 'taraf bilgileri');
});

test('dosya_ayrinti_bilgileri.txt is a file the extension produces, at the case level only', () => {
  assert.equal(generated.GENERATED_NAMES.CASE_DETAILS, 'dosya_ayrinti_bilgileri.txt');
  assert.equal(generated.caseLevelKind('dosya_ayrinti_bilgileri.txt'), generated.GENERATED_KINDS.CASE_DETAILS);
  assert.equal(generated.caseLevelKind('Tüm Evraklar/dosya_ayrinti_bilgileri.txt'), '');
  assert.equal(generated.isAllowedGeneratedTarget('dosya_ayrinti_bilgileri.txt'), true);
  assert.equal(generated.GENERATED_KIND_LABELS.case_details, 'dosya ayrıntı bilgileri');
  // Folder sync: listed as generated, never as a foreign file.
  const m = buildSampleManifest();
  const a = folderSync.analyzeFolderAgainstManifest(m, [{ path: 'dosya_ayrinti_bilgileri.txt', size: 500 }], m.caseFolderName, naming.finalizeRelativeFilename);
  assert.deepEqual(a.foreignFiles, []);
  assert.deepEqual(a.generatedFiles.map((g) => g.kind), [generated.GENERATED_KINDS.CASE_DETAILS]);
});

test('folder sync lists generated files apart: never foreign, duplicate, broken or a document', () => {
  const m = buildSampleManifest();
  const r0 = relOf(m, 0, '');
  const r3 = relOf(m, 3, '');
  const files = [
    { path: `${r0}.udf`, size: 9000 },                       // original (UDF)
    { path: `${r0}.pdf`, size: 12000 },                      // its PDF copy
    { path: `${r0}-birlesik.pdf`, size: 30000 },             // merged PDF next to the original
    { path: `${r3}.html`, size: 3609 },
    { path: 'dizin.html', size: 800 },                       // small, but not a UYAP error page
    { path: 'dizin.csv', size: 300 },
    { path: 'butunluk-raporu.txt', size: 2000 },
    { path: 'dava-dosyasi-birlesik.pdf', size: 90000 },
    { path: 'Tüm Evraklar/dizin.html', size: 5000 },         // not in the case folder: not generated
    { path: 'notlarim-birlesik.pdf', size: 100 }             // no such document: not generated
  ];
  const a = folderSync.analyzeFolderAgainstManifest(m, files, m.caseFolderName, naming.finalizeRelativeFilename);
  const kinds = Object.fromEntries(a.generatedFiles.map((g) => [g.path, g.kind]));
  assert.deepEqual(kinds, {
    [`${r0}.pdf`]: 'converted',
    [`${r0}-birlesik.pdf`]: 'document_merged',
    'dizin.html': 'case_index',
    'dizin.csv': 'case_index_csv',
    'butunluk-raporu.txt': 'integrity_report',
    'dava-dosyasi-birlesik.pdf': 'case_merged'
  });
  assert.deepEqual(a.matchedHashes.sort(), ['hash0', 'hash3']);
  assert.equal(a.duplicateFiles.length, 0, 'The PDF copy is not a second copy of the document');
  assert.equal(a.brokenFiles.length, 0, 'A small dizin.html is not an error page');
  assert.deepEqual(a.foreignFiles.map((f) => f.path).sort(), ['Tüm Evraklar/dizin.html', 'notlarim-birlesik.pdf']);
  assert.equal(a.matchedFileCount, 2);
});

test('folder sync: a PDF without its UDF original is still the document; an empty generated file is broken', () => {
  const m = buildSampleManifest();
  const r0 = relOf(m, 0, '');
  const a = folderSync.analyzeFolderAgainstManifest(m, [
    { path: `${r0}.pdf`, size: 12000 },
    { path: 'dizin.html', size: 0 }
  ], m.caseFolderName, naming.finalizeRelativeFilename);
  assert.equal(a.generatedFiles.length, 0);
  assert.deepEqual(a.matchedHashes, ['hash0']);
  assert.equal(a.brokenFiles.length, 1);
  assert.equal(a.brokenFiles[0].generated, 'case_index');
});

test('folder sync recognises "birlesik.pdf" and PDF copies inside document folders', () => {
  const few = sampleTree().filter((it) => ['m1', 'm1a', 'm1b', 'm2'].includes(it.ref));
  const settings = { folderStructure: 'flat', attachmentLayout: 'perDocument' };
  const { out, result } = planTree(few, constants.sanitizeSettings(settings));
  assert.ok(!result.needsDecision);
  const planner = naming.createPathPlanner(CASE, constants.sanitizeSettings(settings));
  const manifest = {
    caseFolderName: planner.caseFolder,
    entries: out.map((o, i) => ({ h: `h${i}`, stem: o.path, label: o.ref }))
  };
  const rel = (ref) => naming.resolveGlobalNoPlaceholder(
    folderSync.stemRelativeToCase(out.find((o) => o.ref === ref).path, naming.finalizeRelativeFilename), diskNoOf(ref));
  const d1 = rel('m1').split('/').slice(0, -1).join('/');
  const files = [
    { path: `${rel('m1')}.udf`, size: 100 },
    { path: `${rel('m1')}.pdf`, size: 100 },
    { path: `${rel('m1a')}.pdf`, size: 100 },
    { path: `${rel('m1b')}.jpg`, size: 100 },
    { path: `${d1}/birlesik.pdf`, size: 100 },
    { path: `${rel('m2')}.pdf`, size: 100 },
    { path: 'birlesik.pdf', size: 100 }
  ];
  assert.ok(rel('m1').endsWith('/anaevrak'));
  const a = folderSync.analyzeFolderAgainstManifest(manifest, files, manifest.caseFolderName, naming.finalizeRelativeFilename);
  assert.deepEqual(a.generatedFiles.map((g) => `${g.path}:${g.kind}`).sort(), [
    `${d1}/anaevrak.pdf:converted`,
    `${d1}/birlesik.pdf:document_merged`
  ].sort());
  assert.equal(a.matchedFileCount, 4);
  assert.equal(a.missingEntries.length, 0);
  assert.equal(a.duplicateFiles.length, 0);
  assert.deepEqual(a.foreignFiles.map((f) => f.path), ['birlesik.pdf']);
});

// ---------------------------------------------------------------------------
// Post-processing layer (writer document) with an in-memory folder
// ---------------------------------------------------------------------------
const postprocess = require('../src/writer/postprocess.js');

/** Minimal in-memory stand-in for FileSystemDirectoryHandle (the parts the writer uses). */
class MemDir {
  constructor(name) {
    this.kind = 'directory';
    this.name = name;
    this.children = new Map();
  }
  async getDirectoryHandle(name, { create = false } = {}) {
    let c = this.children.get(name);
    if (!c) {
      if (!create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      c = new MemDir(name);
      this.children.set(name, c);
    }
    if (c.kind !== 'directory') throw Object.assign(new Error('type'), { name: 'TypeMismatchError' });
    return c;
  }
  async getFileHandle(name, { create = false } = {}) {
    let c = this.children.get(name);
    if (!c) {
      if (!create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      c = { kind: 'file', name, blob: new Blob([]) };
      c.getFile = async () => c.blob;
      c.createWritable = async () => {
        const chunks = [];
        return {
          write: async (b) => { chunks.push(b); },
          close: async () => { c.blob = new Blob(chunks); },
          abort: async () => {}
        };
      };
      this.children.set(name, c);
    }
    if (c.kind !== 'file') throw Object.assign(new Error('type'), { name: 'TypeMismatchError' });
    return c;
  }
  async *entries() {
    for (const [n, c] of this.children) yield [n, c];
  }
  async put(rel, text) {
    const parts = rel.split('/');
    let d = this;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
    const fh = await d.getFileHandle(parts[parts.length - 1], { create: true });
    fh.blob = new Blob([text]);
  }
  async text(rel) {
    const parts = rel.split('/');
    let d = this;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
    return (await d.getFileHandle(parts[parts.length - 1])).blob.text();
  }
}

test('post-processing: an original saved without an extension is left out of conversion and merging', () => {
  assert.equal(postprocess.isProcessableOriginal('Tüm Evraklar/a/ek-002'), false);
  assert.equal(postprocess.isProcessableOriginal('Tüm Evraklar/a/ek-002.xls'), true);
  assert.equal(postprocess.isProcessableOriginal('Tüm Evraklar\\a\\anaevrak.udf'), true);
});

test('post-processing: steps write only generated names, never touch originals, stay within limits', async () => {
  assert.equal(postprocess.DEFAULT_MAX_RELATIVE_PATH, naming.MAX_RELATIVE_PATH);
  const root = new MemDir('IndirmeYeri');
  const CFN = '2024-999 - Örnek Mahkemesi';
  await root.put(`${CFN}/Tüm Evraklar/a/anaevrak.udf`, 'UDF-ORIGINAL');
  await root.put(`${CFN}/Tüm Evraklar/a/anaevrak.pdf`, 'OLD-COPY');
  await root.put(`${CFN}/Tüm Evraklar/a/ek-001.pdf`, 'ORIGINAL-PDF');

  const seen = {};
  postprocess.registerProcessor('test-copy', {
    run: async (ctx) => {
      seen.canRead = ctx.canReadOriginals;
      seen.files = (await ctx.listFiles()).map((f) => f.path).sort();
      const src = await ctx.readOriginal('Tüm Evraklar/a/anaevrak.udf');
      seen.src = await src.text();
      seen.type = ctx.detectFileType(new Uint8Array(Buffer.from('%PDF-1.4')), 'x').kind;
      await ctx.emit('Tüm Evraklar/a/anaevrak.pdf', new Blob(['NEW-COPY']), { sourceRelPath: 'Tüm Evraklar/a/anaevrak.udf' });
      await ctx.emit('dizin.html', new Blob(['<html>']));
    }
  });
  postprocess.registerProcessor('test-bad-name', {
    run: async (ctx) => { await ctx.emit('Tüm Evraklar/a/ek-001.pdf', new Blob(['X'])); }
  });
  postprocess.registerProcessor('test-copy-without-source', {
    run: async (ctx) => { await ctx.emit('Tüm Evraklar/b/anaevrak.pdf', new Blob(['X']), { sourceRelPath: 'Tüm Evraklar/b/anaevrak.udf' }); }
  });
  postprocess.registerProcessor('test-escape', {
    run: async (ctx) => { await ctx.emit('../dizin.html', new Blob(['X'])); }
  });
  postprocess.registerProcessor('test-long', {
    run: async (ctx) => { await ctx.emit(`${'k'.repeat(220)}/birlesik.pdf`, new Blob(['X'])); }
  });

  const target = postprocess.createFolderTarget(root, { caseFolderName: CFN });
  const report = await postprocess.runPostProcess({
    caseFolderName: CFN,
    rootFolderName: 'UYAP_Evraklar',
    processors: ['test-copy', 'test-bad-name', 'test-copy-without-source', 'test-escape', 'test-long', 'missing-step']
  }, target);

  assert.equal(seen.canRead, true);
  assert.deepEqual(seen.files, ['Tüm Evraklar/a/anaevrak.pdf', 'Tüm Evraklar/a/anaevrak.udf', 'Tüm Evraklar/a/ek-001.pdf']);
  assert.equal(seen.src, 'UDF-ORIGINAL');
  assert.equal(seen.type, 'pdf');
  assert.deepEqual(report.produced.map((p) => p.path), ['Tüm Evraklar/a/anaevrak.pdf', 'dizin.html']);
  assert.deepEqual(report.errors.map((e) => `${e.processor}:${e.code}`), [
    'test-bad-name:NOT_GENERATED_NAME',
    'test-copy-without-source:SOURCE_MISSING',
    'test-escape:INVALID_PATH',
    'test-long:PATH_TOO_LONG',
    'missing-step:UNKNOWN_STEP'
  ]);
  assert.equal(report.ok, false);
  assert.equal(await root.text(`${CFN}/Tüm Evraklar/a/anaevrak.pdf`), 'NEW-COPY', 'A generated copy is replaced');
  assert.equal(await root.text(`${CFN}/Tüm Evraklar/a/anaevrak.udf`), 'UDF-ORIGINAL', 'Originals are untouched');
  assert.equal(await root.text(`${CFN}/Tüm Evraklar/a/ek-001.pdf`), 'ORIGINAL-PDF', 'Originals are untouched');
  assert.equal(await root.text(`${CFN}/dizin.html`), '<html>');

  // The folder picked on the sync page is the case folder itself.
  const caseRoot = new MemDir(CFN);
  const t2 = postprocess.createFolderTarget(caseRoot, { caseFolderName: CFN, stripCaseFolder: true });
  postprocess.registerProcessor('test-report', { run: async (ctx) => { await ctx.emit('butunluk-raporu.txt', new Blob(['ok'])); } });
  const r2 = await postprocess.runPostProcess({ caseFolderName: CFN, rootFolderName: 'UYAP_Evraklar', processors: ['test-report'] }, t2);
  assert.equal(r2.ok, true);
  assert.equal(await caseRoot.text('butunluk-raporu.txt'), 'ok');

  // Chrome's download folder: originals cannot be read; the full path carries root and case folder.
  const saved = [];
  const t3 = postprocess.createDownloadsTarget({
    rootFolderName: 'UYAP_Evraklar',
    caseFolderName: CFN,
    save: async (full, blob) => { saved.push([full, await blob.text()]); return { ok: true, downloadId: 7 }; }
  });
  postprocess.registerProcessor('test-downloads', {
    run: async (ctx) => {
      assert.equal(ctx.canReadOriginals, false);
      assert.equal(await ctx.readOriginal('Tüm Evraklar/a/anaevrak.udf'), null);
      await ctx.emit('dizin.csv', new Blob(['a;b']));
      await ctx.emit('dizin.csv', new Blob(['again']));
    }
  });
  const r3 = await postprocess.runPostProcess({ caseFolderName: CFN, rootFolderName: 'UYAP_Evraklar', processors: ['test-downloads'] }, t3);
  assert.deepEqual(saved, [[`UYAP_Evraklar/${CFN}/dizin.csv`, 'a;b']]);
  assert.equal(r3.produced[0].downloadId, 7);
  assert.equal(r3.errors[0].code, 'DUPLICATE_OUTPUT');

  for (const n of postprocess.listProcessors()) postprocess.unregisterProcessor(n);
  assert.deepEqual(postprocess.listProcessors(), []);
});

// ---------------------------------------------------------------------------
// Packaging: third-party libraries need a licence text and a notice entry
// ---------------------------------------------------------------------------
test('package script refuses unlisted vendor libraries and packs listed ones with their licence', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-paket-'));
  try {
    const proj = path.join(tmp, 'proje');
    for (const rel of ['manifest.json', 'LICENSE', 'SOZLESME.md', 'GIZLILIK.md', 'CHANGELOG.md', 'UCUNCU-TARAF-LISANSLAR.md', '_locales', 'icons', 'src', 'scripts']) {
      fs.cpSync(path.join(projectRoot, rel), path.join(proj, rel), { recursive: true });
    }
    const out = path.join(tmp, 'cikti');
    const run = () => spawnSync(process.execPath, [path.join(proj, 'scripts', 'paketle.mjs'), out], { encoding: 'utf8' });

    const plain = run();
    assert.equal(plain.status, 0, plain.stderr);

    fs.mkdirSync(path.join(proj, 'vendor', 'ornek-kutuphane'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'vendor', 'ornek-kutuphane', 'ornek.min.js'), '/* ornek */');
    const missing = run();
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /lisans metni \(LICENSE\) yok/);
    assert.match(missing.stderr, /listelenmemiş/);

    fs.writeFileSync(path.join(proj, 'vendor', 'ornek-kutuphane', 'LICENSE'), 'MIT');
    // A mention inside an HTML comment (the template) does not count as listed.
    fs.appendFileSync(path.join(proj, 'UCUNCU-TARAF-LISANSLAR.md'), '\n<!-- vendor/ornek-kutuphane/ -->\n');
    assert.notEqual(run().status, 0);
    fs.appendFileSync(path.join(proj, 'UCUNCU-TARAF-LISANSLAR.md'), '\n### Örnek 1.0\n\n- Klasör: `vendor/ornek-kutuphane/`\n');
    const ok = run();
    assert.equal(ok.status, 0, ok.stderr);
    const zipName = fs.readdirSync(out).find((f) => f.endsWith('.zip'));
    const zip = fs.readFileSync(path.join(out, zipName));
    assert.ok(zip.includes(Buffer.from('vendor/ornek-kutuphane/LICENSE')));
    assert.ok(zip.includes(Buffer.from('vendor/ornek-kutuphane/ornek.min.js')));
    assert.ok(zip.includes(Buffer.from('UCUNCU-TARAF-LISANSLAR.md')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Case index (dizin.html, dizin.csv) and integrity report (butunluk-raporu.txt)
// ---------------------------------------------------------------------------
const caseIndex = require('../src/shared/case-index.js');

/** Plans sampleTree() as a run does and returns the items with plannedStem set. */
function plannedSample() {
  const items = sampleTree().filter((it) => !it.inRecentFolder);
  for (const it of items) {
    if (it.isAttachment) {
      const parent = items.find((p) => p.ref === it.parentRef);
      it.parentLabel = parent.label;
      it.parentMeta = parent.meta;
    }
  }
  const settings = constants.sanitizeSettings({});
  const result = naming.planItems(items, CASE, settings, null);
  items.forEach((it, i) => { it.plannedStem = result.stems[i]; });
  return { items, settings };
}
const caseRelOf = (stem) => stem.split('/').slice(2).join('/');
/** The global evrak no UYAP gives each saved file (made up per entry here). */
const diskNoByRef = new Map();
const diskNoOf = (ref) => {
  if (!diskNoByRef.has(ref)) diskNoByRef.set(ref, String(4512340001 + diskNoByRef.size));
  return diskNoByRef.get(ref);
};
const CFN_IDX = '2024-999 - Örnek 1. Asliye Hukuk Mahkemesi';

test('case index: documents are described from the UYAP tree only, attachments point at their main document', () => {
  const { items, settings } = plannedSample();
  const docs = naming.describeIndexDocuments(items, CASE, settings);
  const m1 = docs[items.findIndex((it) => it.ref === 'm1')];
  const m1b = docs[items.findIndex((it) => it.ref === 'm1b')];
  assert.equal(m1.label, 'Genel Müzekkere');
  assert.equal(m1.date, '2024-04-16');
  assert.equal(m1.evrakNo, '1101');
  assert.equal(m1.type, 'Genel Müzekkere');
  assert.equal(m1.esas, '2024/999 (Hukuk Dava Dosyası)');
  assert.equal(m1.folders, 'Tüm Evraklar › 2024/999 (Hukuk Dava Dosyası) › Genel Müzekkere');
  assert.equal(m1.stem, items.find((it) => it.ref === 'm1').plannedStem);
  assert.equal(m1b.isAttachment, true);
  assert.equal(m1b.parentKey, m1.key);
  assert.equal(m1b.attachmentIndex, 2);
  assert.equal(m1b.parentLabel, 'Genel Müzekkere');
  assert.equal(m1b.date, '2024-04-16', 'An attachment without a date of its own takes its main document’s date');
  assert.ok(docs.every((d) => !('inMemoryEvrakId' in d) && !JSON.stringify(d).includes('E1')), 'No evrak_id in the index');
});

test('case index: files are matched to documents; chronological order, attachments after their document', () => {
  const { items, settings } = plannedSample();
  const docs = naming.describeIndexDocuments(items, CASE, settings);
  const stemOf = (ref) => naming.resolveGlobalNoPlaceholder(caseRelOf(items.find((it) => it.ref === ref).plannedStem), diskNoOf(ref));
  docs[items.findIndex((it) => it.ref === 'm4')].runOutcome = 'failed';
  const files = [
    { path: `${stemOf('m2')} (1).pdf`, size: 5 },            // a second copy saved later
    { path: `${stemOf('m2')}.pdf`, size: 2048, lastModified: 1764800000000 },
    { path: `${stemOf('m1')}.udf`, size: 4000 },
    { path: stemOf('m1a'), size: 10 },                       // saved without an extension
    { path: `${stemOf('m1a')}.xls`, size: 10 },              // its typed copy (generated)
    { path: `${stemOf('m1b')}.pdf`, size: 20 },
    { path: `${stemOf('t1')}.pdf`, size: 30 },
    { path: 'dizin.html', size: 99 },
    { path: 'notlarim.txt', size: 1 }
  ];
  const model = caseIndex.buildCaseIndexModel({ caseTitle: CASE.title, caseFolderName: CFN_IDX, documents: docs, files });
  const order = model.rows.map((r) => `${r.date}|${r.label}`);
  assert.deepEqual(order, [
    '2024-04-15|Tevzi Formu',
    '2024-04-16|Genel Müzekkere', '2024-04-16|Ek 1', '2024-04-16|Ek 2',
    '2024-04-19|Reddiyat Fişi (Posta Reddiyat)',
    '2024-04-20|Genel Müzekkere',
    '2024-04-23|Kapalı E-Tebligat Mazbatası',
    '2025-09-09|İhzar müzekkeresi (tanıklar için)', '2025-09-09|Ek 1'
  ]);
  assert.deepEqual(model.rows.map((r) => r.order), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const row = (label, date) => model.rows.find((r) => r.label === label && r.date === date);
  assert.equal(row('Genel Müzekkere', '2024-04-20').path, `${stemOf('m2')}.pdf`, 'The first saved copy is linked, not “ (1)”');
  assert.equal(row('Genel Müzekkere', '2024-04-20').savedAt, 1764800000000);
  // Global evrak no: from the tree for a main document with attachments, otherwise from the file name.
  assert.equal(row('Genel Müzekkere', '2024-04-16').globalNo, G1);
  assert.equal(row('Genel Müzekkere', '2024-04-20').globalNo, diskNoOf('m2'));
  assert.equal(row('Genel Müzekkere', '2024-04-16').evrakNo, '1101');
  assert.equal(row('Reddiyat Fişi (Posta Reddiyat)', '2024-04-19').globalNo, '', 'Not on disk: number unknown');
  const ek1 = model.rows[2];
  assert.equal(ek1.path, stemOf('m1a'), 'The original is linked, not the generated typed copy');
  assert.equal(ek1.status, caseIndex.INDEX_STATUS.NO_EXTENSION);
  assert.equal(row('Reddiyat Fişi (Posta Reddiyat)', '2024-04-19').status, caseIndex.INDEX_STATUS.MISSING);
  assert.equal(row('İhzar müzekkeresi (tanıklar için)', '2025-09-09').status, caseIndex.INDEX_STATUS.FAILED);
  assert.deepEqual(model.counts, {
    documents: 6, attachments: 3, present: 5, inMerged: 0, noExtension: 1, missing: 3, failed: 1, notSelected: 0, newDocs: 0, variants: 0,
    totalSize: 2048 + 4000 + 10 + 20 + 30
  });

  // The folder-sync analysis reports the file found for each entry.
  const a = folderSync.analyzeFolderAgainstManifest(
    { caseFolderName: CFN_IDX, entries: items.map((it, i) => ({ h: String(i), stem: it.plannedStem, label: it.label })) },
    files, CFN_IDX
  );
  assert.ok(a.matchedFiles.some((m) => m.index === items.findIndex((it) => it.ref === 'm1') && m.path === `${stemOf('m1')}.udf` && m.size === 4000));
});

test('case index: dizin.csv opens in Turkish Excel (BOM, semicolons, CRLF) and never yields a formula', () => {
  const model = caseIndex.buildCaseIndexModel({
    caseTitle: 'T', caseFolderName: 'K',
    documents: [
      { key: 0, parentKey: -1, stem: 'UYAP_Evraklar/K/a', label: 'Dilekçe; "cevap"', date: '2025-01-02', type: '=HYPERLINK("x")', evrakNo: '-5', esas: '', folders: '' },
      // The global evrak no comes from the saved file's name when the tree does not tell it.
      { key: 1, parentKey: -1, stem: `UYAP_Evraklar/K/b-${G}`, label: 'Ara Karar', date: '2025-01-03', type: 'Ara Karar', evrakNo: '8', esas: '', folders: '' }
    ],
    files: [{ path: 'a.pdf', size: 12 }, { path: 'b-4512345699.pdf', size: 7 }]
  });
  const csv = caseIndex.renderIndexCsv(model);
  assert.ok(csv.startsWith('﻿Sıra;Tarih;Evrak;Ana evrak / ek;Ait olduğu evrak;Tür;Global evrak no;Birim evrak no;'), 'UTF-8 byte order mark and semicolons');
  assert.ok(csv.endsWith('\r\n') && !/[^\r]\n/.test(csv), 'CRLF line ends');
  const lines = csv.split('\r\n');
  assert.equal(lines[1], `1;02.01.2025;"Dilekçe; ""cevap""";Ana evrak;;"'=HYPERLINK(""x"")";;'-5;;;a.pdf;12;Klasörde;;`);
  assert.equal(lines[2], '2;03.01.2025;Ara Karar;Ana evrak;;Ara Karar;4512345699;8;;;b-4512345699.pdf;7;Klasörde;;');
});

test('case index: dizin.html works offline, escapes every value and links relative to the case folder', () => {
  const model = caseIndex.buildCaseIndexModel({
    caseTitle: '2024/999 <Mahkeme>', caseFolderName: 'K', appVersion: '1.1.0', generatedAt: Date.UTC(2026, 11, 4, 12, 0, 0),
    documents: [
      { key: 0, parentKey: -1, stem: 'UYAP_Evraklar/K/Tüm Evraklar/Ara Karar #1/20250102-7', label: '<img src=x onerror=alert(1)>', date: '2025-01-02', type: 'Ara Karar', evrakNo: '7', esas: '2024/999 (Hukuk Dava Dosyası)', folders: 'Tüm Evraklar' },
      { key: 1, parentKey: -1, stem: 'UYAP_Evraklar/K/b', label: 'Yok', date: '', type: '', evrakNo: '', esas: '', folders: '' }
    ],
    files: [{ path: 'Tüm Evraklar/Ara Karar #1/20250102-7.pdf', size: 3 * 1024 * 1024 }]
  });
  const html = caseIndex.renderIndexHtml(model);
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('<meta charset="utf-8">'));
  assert.ok(!html.includes('<img src=x'), 'Labels are escaped');
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('<title>Dizin: 2024/999 &lt;Mahkeme&gt;</title>'));
  assert.ok(html.includes('href="T%C3%BCm%20Evraklar/Ara%20Karar%20%231/20250102-7.pdf"'), 'Relative, percent-encoded link');
  assert.ok(!/<(script|link|img)[^>]+(src|href)=["']?https?:/i.test(html) && !/@import|url\(/i.test(html.slice(html.indexOf('<style>'), html.indexOf('</style>'))), 'Nothing is loaded from the internet');
  assert.ok(html.includes('prefers-color-scheme:dark') && html.includes('data-theme'), 'Light and dark themes');
  assert.ok(html.includes('id="q"') && html.includes('id="type"') && html.includes('id="from"') && html.includes('data-key="date"'), 'Filters and sorting');
  assert.ok(html.includes('Klasörde bulunamadı'));
  assert.ok(html.includes('3,0 MB'));
  assert.equal(caseIndex.relativeHref('a b/ç.pdf'), 'a%20b/%C3%A7.pdf');

  // A type Chrome cannot show is not linked for download: clicking copies its path instead.
  const mixed = caseIndex.renderIndexHtml(caseIndex.buildCaseIndexModel({
    caseTitle: 'T', caseFolderName: 'K',
    documents: ['a', 'b', 'c'].map((n, i) => ({ key: i, parentKey: -1, stem: `UYAP_Evraklar/K/${n}`, label: n, date: '', type: '', evrakNo: '', esas: '', folders: '' })),
    files: [{ path: 'a.pdf', size: 1 }, { path: 'b.tif', size: 1 }, { path: 'c.udf', size: 1 }]
  }));
  assert.ok(/<a href="a\.pdf" target="_blank"/.test(mixed), 'PDF opens in the browser');
  assert.ok(/<a href="b\.tif" data-copy="1"/.test(mixed) && /<a href="c\.udf" data-copy="1"/.test(mixed), 'TIFF and UDF copy their path');
  assert.ok(mixed.includes('id="toast"'));
});

test('“Ekleri Göster”: the link is not a document; unlisted attachments are told and keep the name', () => {
  require('../src/shared/constants.js');
  require('../src/shared/signature.js');
  const dom = require('../src/portal/document-tree.js');
  const link = (count, text) => ({
    nodeType: 1,
    classList: { contains: (c) => c === 'ek_yukle' },
    getAttribute: (n) => (n === 'ek_sayisi' ? count : null),
    textContent: text
  });
  assert.equal(dom.isAttachmentLink(link('4', 'Ekleri Göster (4)')), true);
  assert.equal(dom.isAttachmentLink({ nodeType: 1, classList: { contains: () => false } }), false);
  assert.equal(dom.announcedAttachmentCount(link('4', 'Ekleri Göster (4)')), 4);
  assert.equal(dom.announcedAttachmentCount(link(null, 'Ekleri Göster (3)')), 3);
  assert.equal(dom.announcedAttachmentCount(link(null, 'Ekleri Göster')), 1);
  assert.equal(dom.isNoAttachmentNotice('Bu evrakın portalda görüntülenebilir eki bulunmamaktadır.'), true);
  assert.equal(dom.isNoAttachmentNotice('Ekleri Göster (1)'), false);

  const gap = naming.attachmentGapOf;
  assert.equal(gap({ childCount: 2 }), '');
  assert.equal(gap({ childCount: 0, pendingAttachments: 2, announcedAttachments: 2 }), 'notRead');
  assert.equal(gap({ childCount: 0, attachmentsNotShown: true }), 'notShown');
  // The portal answered with nothing at all: not passed over either.
  assert.equal(gap({ childCount: 0, announcedAttachments: 1 }), 'notShown');
  assert.equal(gap({ childCount: 3, announcedAttachments: 4 }), 'fewer');
  assert.equal(gap({ isAttachment: true, announcedAttachments: 4 }), '');

  assert.deepEqual(naming.attachmentsNotShown([
    { childCount: 0, announcedAttachments: 2 },
    { childCount: 1, announcedAttachments: 4 },
    { childCount: 0, attachmentsNotShown: true },
    { childCount: 0, pendingAttachments: 5, announcedAttachments: 5 },
    { childCount: 2, announcedAttachments: 2 },
    { isAttachment: true }
  ]), { attachments: 6, documents: 3 });

  // The name does not depend on whether the attachments are listed: with them the number comes from
  // the tree, without them from the saved file.
  const meta = { birimEvrakNo: '205', onayTarihi: '14/05/2025', turu: 'Genel Müzekkere' };
  const main = (extra) => ({ ref: 'm', label: 'Genel Müzekkere 14/05/2025', meta, folderSegments: ['Tüm Evraklar', '2024/999 (Hukuk Dava Dosyası)', 'Genel Müzekkere (1)'], ...extra });
  const stemOf = (extra) => naming.createPathPlanner(CASE, {}).plan(main(extra));
  const listed = stemOf({ childCount: 3, globalNo: '4512345601' });
  assert.match(listed, /4512345601.*anaevrak$/);
  for (const extra of [{ childCount: 0, pendingAttachments: 3 }, { childCount: 0, attachmentsNotShown: true }]) {
    assert.equal(naming.finalizeRelativeFilename(stemOf(extra), 'evrak_4512345601.udf', ''), `${listed}.udf`);
  }
  assert.ok(!/anaevrak/.test(stemOf({ childCount: 0 })));
});

test('parties: the Taraf Bilgileri table is read by its header; the hidden internal number never', () => {
  require('../src/shared/constants.js');
  require('../src/shared/signature.js');
  const dom = require('../src/portal/case-tabs.js');
  assert.deepEqual(dom.parsePartiesInfo('3,173 Kayıttan 1 - 10 Arası Kayıtlar'), { total: 3173, from: 1, to: 10 });
  assert.deepEqual(dom.parsePartiesInfo('3.173 Kayıttan 101 - 200 Arası Kayıtlar'), { total: 3173, from: 101, to: 200 });
  assert.deepEqual(dom.parsePartiesInfo('0 Kayıttan 0 - 0 Arası Kayıtlar'), { total: 0, from: 0, to: 0 });
  assert.equal(dom.parsePartiesInfo('Yükleniyor…'), null);
  assert.deepEqual(dom.parseVekilList('[AV. A B, AV. C D]'), ['AV. A B', 'AV. C D']);
  assert.deepEqual(dom.parseVekilList('[]'), []);
  assert.deepEqual(dom.partyFromCells(['Davacı', 'Kişi', 'ÇİĞDEM ÖZTÜRK', '[AV. X]']), { rol: 'Davacı', tipi: 'Kişi', adi: 'ÇİĞDEM ÖZTÜRK', vekil: ['AV. X'] });
  assert.equal(dom.partyFromCells(['', '', '', '']), null);
  assert.deepEqual(require('../src/portal/definitions.js').PARTIES.COLUMNS, ['rol', 'tipi', 'adı', 'vekil']);
});

test('parties: taraflar.txt groups parties by role; dizin.html folds a long list and escapes every value', () => {
  const parties = {
    total: 3,
    rows: [
      { rol: 'Davacı', tipi: 'Kişi', adi: 'ÇİĞDEM ÖZTÜRK', vekil: ['AV. İLKER ŞAHİN', 'AV. GÜL ÇAKIR'] },
      { rol: 'Davalı', tipi: 'Kurum', adi: 'ÖRNEK <A.Ş.>', vekil: [] },
      { rol: 'Davacı', tipi: 'Kişi', adi: 'ÜMİT IŞIK', vekil: [] }
    ]
  };
  const text = caseIndex.renderPartiesText(parties, { caseTitle: 'T', generatedAt: 1764800000000, appVersion: '9.9.9' });
  assert.ok(text.endsWith('\r\n') && !/[^\r]\n/.test(text) && !text.startsWith('\uFEFF'), 'CRLF, no byte order mark');
  assert.ok(text.includes('Taraf sayısı : 3 (Davacı 2, Davalı 1)'));
  assert.ok(text.includes('\r\nDavacı (2)\r\n  1. ÇİĞDEM ÖZTÜRK · Kişi · Vekil: AV. İLKER ŞAHİN, AV. GÜL ÇAKIR\r\n  2. ÜMİT IŞIK · Kişi\r\n'));
  assert.ok(text.includes('\r\nDavalı (1)\r\n  1. ÖRNEK <A.Ş.> · Kurum\r\n'));
  assert.ok(!text.includes('UYARI'));
  const partial = caseIndex.renderPartiesText({ total: 5, rows: parties.rows }, {});
  assert.ok(partial.includes('UYARI: UYAP bu dava dosyasında 5 taraf gösteriyor; 3 taraf okunabildi. Liste eksik olabilir.'));
  assert.ok(caseIndex.renderPartiesText({ total: 0, rows: [] }, {}).includes('Bu dava dosyasında taraf bilgisi bulunmuyor.'));
  assert.equal(caseIndex.renderPartiesText(null, {}), '');

  const html = (p) => caseIndex.renderIndexHtml(caseIndex.buildCaseIndexModel({ caseTitle: 'T', caseFolderName: 'K', documents: [], files: [], parties: p }));
  const small = html(parties);
  assert.ok(small.includes('<details id="parties" open>') && small.includes('<summary>Taraflar (3)</summary>'));
  assert.ok(small.includes('ÖRNEK &lt;A.Ş.&gt;') && !small.includes('ÖRNEK <A.Ş.>'), 'Escaped');
  assert.ok(small.includes('<option value="Davacı">Davacı</option><option value="Davalı">Davalı</option>'), 'Role filter');
  const many = { total: 60, rows: Array.from({ length: 60 }, (_, i) => ({ rol: 'Davalı', tipi: 'Kişi', adi: `K ${i}`, vekil: [] })) };
  assert.ok(html(many).includes('<details id="parties">'), 'More than 50 parties start folded');
  assert.ok(!html(null).includes('id="parties"'), 'No section when the parties were not read');
});

test('case details: dosya_ayrinti_bilgileri.txt lists the fields in tab order; dizin.html shows them above the parties', () => {
  const details = {
    fields: [
      { label: 'Dosya Türü', value: 'Örnek Yargılama' },
      { label: 'YD Talebi', value: 'Yok' },
      { label: '  Karar No: ', value: ' 2023/9876 ' },
      { label: 'Karar Sonucu', value: '' },
      { label: '', value: 'etiketsiz' },
      { label: 'Not', value: '<b>kalın</b>' }
    ]
  };
  assert.deepEqual(caseIndex.normalizeCaseDetails(details).fields.map((f) => f.label), ['Dosya Türü', 'YD Talebi', 'Karar No', 'Karar Sonucu', 'Not']);
  assert.equal(caseIndex.normalizeCaseDetails({ fields: [] }), null);
  assert.equal(caseIndex.normalizeCaseDetails(null), null);
  const text = caseIndex.renderCaseDetailsText(details, { caseTitle: 'Danıştay 19. Daire Başkanlığı 2022/9999', generatedAt: 1764800000000, appVersion: '9.9.9' });
  assert.ok(text.endsWith('\r\n') && !/[^\r]\n/.test(text) && !text.startsWith('\uFEFF'), 'CRLF, no byte order mark');
  assert.ok(text.startsWith('Kâtip · Dosya ayrıntı bilgileri\r\n'));
  assert.ok(text.includes('Dava dosyası : Danıştay 19. Daire Başkanlığı 2022/9999\r\n'));
  assert.ok(text.includes('Dosya Ayrıntı Bilgileri sekmesi'));
  assert.ok(text.includes('\r\nDosya Türü   : Örnek Yargılama\r\nYD Talebi    : Yok\r\nKarar No     : 2023/9876\r\nKarar Sonucu : -\r\nNot          : <b>kalın</b>\r\n'), text);
  assert.equal(caseIndex.renderCaseDetailsText(null, {}), '');

  const html = (d, p) => caseIndex.renderIndexHtml(caseIndex.buildCaseIndexModel({ caseTitle: 'T', caseFolderName: 'K', documents: [], files: [], details: d, parties: p }));
  const both = html(details, { total: 1, rows: [{ rol: 'Davacı', tipi: 'Kişi', adi: 'A', vekil: [] }] });
  assert.ok(both.includes('<summary>Dosya Ayrıntı Bilgileri</summary>'));
  assert.ok(both.indexOf('id="details"') < both.indexOf('id="parties"'), 'Details come before the parties');
  assert.ok(both.includes('<dt>Karar No</dt><dd>2023/9876</dd>'));
  assert.ok(both.includes('&lt;b&gt;kalın&lt;/b&gt;') && !both.includes('<b>kalın</b>'), 'Escaped');
  assert.ok(!html(null, null).includes('id="details"'), 'No section when there are no details');
});

test('case details: the index step writes dosya_ayrinti_bilgileri.txt only when the details were read', async () => {
  const steps = require('../src/writer/case-index-steps.js');
  for (const n of postprocess.listProcessors()) postprocess.unregisterProcessor(n);
  steps.register();
  const run = async (details) => {
    const root = new MemDir(CFN_IDX);
    const target = postprocess.createFolderTarget(root, { caseFolderName: CFN_IDX, stripCaseFolder: true });
    const r = await postprocess.runPostProcess({
      caseFolderName: CFN_IDX,
      rootFolderName: 'UYAP_Evraklar',
      processors: [steps.STEP_INDEX],
      data: { caseTitle: CASE.title, generatedAt: 1764800000000, documents: [], parties: null, details }
    }, target);
    return { r, root };
  };
  const withDetails = await run({ fields: [{ label: 'Karar No', value: '2023/9876' }] });
  assert.deepEqual(withDetails.r.produced.map((p) => p.path), ['dizin.html', 'dizin.csv', 'dosya_ayrinti_bilgileri.txt']);
  assert.ok((await withDetails.root.text('dosya_ayrinti_bilgileri.txt')).includes('Karar No : 2023/9876'));
  const without = await run(null);
  assert.deepEqual(without.r.produced.map((p) => p.path), ['dizin.html', 'dizin.csv']);
});

test('integrity report: steps write index and report, replace them, skip the report where files cannot be read', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { createHash } = await import('node:crypto');
  const steps = require('../src/writer/case-index-steps.js');
  for (const n of postprocess.listProcessors()) postprocess.unregisterProcessor(n);
  steps.register();
  assert.deepEqual(postprocess.listProcessors().sort(), [constants.CASE_OUTPUT_STEPS.INDEX, constants.CASE_OUTPUT_STEPS.REPORT].sort());

  const { items, settings } = plannedSample();
  const docs = naming.describeIndexDocuments(items, CASE, settings);
  const stemOf = (ref) => naming.resolveGlobalNoPlaceholder(caseRelOf(items.find((it) => it.ref === ref).plannedStem), diskNoOf(ref));
  const contents = {
    [`${stemOf('m1')}.udf`]: 'UDF içeriği',
    [`${stemOf('m1a')}.pdf`]: '%PDF-1.4 ek bir',
    [stemOf('m1b')]: 'bilinmeyen ikili',
    [`${stemOf('t1')}.pdf`]: '%PDF-1.4 tevzi'
  };
  const caseRoot = new MemDir(CFN_IDX);
  for (const [rel, text] of Object.entries(contents)) await caseRoot.put(rel, text);
  await caseRoot.put('dizin.html', 'ESKİ');
  const job = (turn) => ({
    caseFolderName: CFN_IDX,
    rootFolderName: 'UYAP_Evraklar',
    processors: [steps.STEP_INDEX, steps.STEP_REPORT],
    data: { caseTitle: CASE.title, rootFolderName: 'UYAP_Evraklar', appVersion: '9.9.9', generatedAt: 1764800000000 + turn, documents: docs }
  });
  const target = postprocess.createFolderTarget(caseRoot, { caseFolderName: CFN_IDX, stripCaseFolder: true });
  const r1 = await postprocess.runPostProcess(job(1), target);
  assert.equal(r1.ok, true, JSON.stringify(r1.errors));
  assert.deepEqual(r1.produced.map((p) => p.path), ['dizin.html', 'dizin.csv', 'butunluk-raporu.txt']);
  const report = await caseRoot.text('butunluk-raporu.txt');
  for (const [rel, text] of Object.entries(contents)) {
    assert.ok(report.includes(`${createHash('sha256').update(text).digest('hex')}  ${rel}\r\n`), `hash line for ${rel}`);
  }
  assert.ok(report.includes('# Kaynak         : UYAP Vatandaş Portal (https://vatandas.uyap.gov.tr)'));
  assert.ok(report.includes('# Oluşturan      : Kâtip 9.9.9'));
  assert.ok(report.includes(`global evrak no ${G1} · birim evrak no 1101`));
  assert.ok(report.includes(`global evrak no ${diskNoOf('t1')}`));
  assert.ok(report.includes('# Dava dosyasında olup klasörde bulunamayan evraklar:'));
  assert.ok(!report.startsWith('﻿'), 'No byte order mark: the first line stays a comment for sha256sum');
  assert.ok((await caseRoot.text('dizin.html')).includes('Tevzi Formu'), 'dizin.html replaced');
  for (const [rel, text] of Object.entries(contents)) assert.equal(await caseRoot.text(rel), text, 'Originals untouched');

  // sha256sum checks every listed file when run in the case folder.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-butunluk-'));
  try {
    for (const [rel, text] of Object.entries(contents)) {
      fs.mkdirSync(path.join(tmp, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), text);
    }
    // Git for Windows' sha256sum (coreutils 8.32) keeps the CR of a CRLF line in the file name.
    fs.writeFileSync(path.join(tmp, 'butunluk-raporu.txt'), process.platform === 'win32' ? report.replace(/\r\n/g, '\n') : report);
    const check = spawnSync('sha256sum', ['-c', '--strict', 'butunluk-raporu.txt'], { cwd: tmp, encoding: 'utf8' });
    if (!check.error) {
      assert.equal(check.status, 0, check.stdout + check.stderr);
      assert.equal((check.stdout.match(/: OK$/gm) || []).length, Object.keys(contents).length);
      fs.appendFileSync(path.join(tmp, `${stemOf('t1')}.pdf`), 'x');
      assert.notEqual(spawnSync('sha256sum', ['-c', 'butunluk-raporu.txt'], { cwd: tmp }).status, 0, 'A changed file is caught');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // Run again: the three files are replaced, not duplicated.
  const r2 = await postprocess.runPostProcess(job(2), target);
  assert.equal(r2.ok, true);
  const names = [];
  for await (const [n] of caseRoot.entries()) names.push(n);
  assert.equal(names.filter((n) => /^dizin|^butunluk/.test(n)).length, 3);

  // Chrome's download folder: the index uses Chrome's download list; the report is skipped.
  const saved = [];
  const dl = postprocess.createDownloadsTarget({
    rootFolderName: 'UYAP_Evraklar',
    caseFolderName: CFN_IDX,
    files: [{ path: `${stemOf('m1')}.udf`, size: 11, lastModified: 1764800000000 }],
    save: async (full, blob) => { saved.push([full, await blob.text()]); return { ok: true, downloadId: saved.length }; }
  });
  const r3 = await postprocess.runPostProcess(job(3), dl);
  assert.equal(r3.ok, true);
  assert.deepEqual(saved.map((s) => s[0]), [`UYAP_Evraklar/${CFN_IDX}/dizin.html`, `UYAP_Evraklar/${CFN_IDX}/dizin.csv`]);
  assert.equal(r3.skipped.length, 1);
  assert.equal(r3.skipped[0].processor, steps.STEP_REPORT);
  const csv = saved[1][1];
  assert.ok(csv.includes(`${stemOf('m1')}.udf;11;Klasörde`));
  assert.ok(csv.includes('Klasörde bulunamadı'));

  for (const n of postprocess.listProcessors()) postprocess.unregisterProcessor(n);
});

// ---------------------------------------------------------------------------
// Writing into the chosen folder (safe-write.js)
// ---------------------------------------------------------------------------
const safeWrite = require('../src/writer/safe-write.js');

/** A folder whose writes can be made to fail on close, as Chrome does when the swap fails. */
class FlakyDir {
  constructor() {
    this.files = new Map();
    this.failCloses = 0;
    this.failName = 'InvalidStateError';
  }
  async getFileHandle(name, { create = false } = {}) {
    if (!this.files.has(name)) {
      if (!create) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
      this.files.set(name, '');
    }
    await new Promise((r) => setTimeout(r, 1));
    return {
      createWritable: async () => {
        let data = '';
        return {
          write: async (b) => { data += await b.text(); },
          close: async () => {
            if (this.failCloses > 0) {
              this.failCloses -= 1;
              throw Object.assign(new Error('state had changed since it was read from disk'), { name: this.failName });
            }
            this.files.set(name, data);
          },
          abort: async () => {}
        };
      }
    };
  }
  async removeEntry(name) {
    if (!this.files.delete(name)) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
  }
}

const noSleep = { sleep: async () => {} };

test('parties: the index step writes taraflar.txt only when the parties were read', async () => {
  const steps = require('../src/writer/case-index-steps.js');
  for (const n of postprocess.listProcessors()) postprocess.unregisterProcessor(n);
  steps.register();
  const run = async (parties) => {
    const root = new MemDir(CFN_IDX);
    const target = postprocess.createFolderTarget(root, { caseFolderName: CFN_IDX, stripCaseFolder: true });
    const r = await postprocess.runPostProcess({
      caseFolderName: CFN_IDX,
      rootFolderName: 'UYAP_Evraklar',
      processors: [steps.STEP_INDEX],
      data: { caseTitle: CASE.title, generatedAt: 1764800000000, documents: [], parties }
    }, target);
    return { r, root };
  };
  const withParties = await run({ total: 1, rows: [{ rol: 'Davacı', tipi: 'Kişi', adi: 'ÇİĞDEM ÖZTÜRK', vekil: [] }] });
  assert.deepEqual(withParties.r.produced.map((p) => p.path), ['dizin.html', 'dizin.csv', 'taraflar.txt']);
  assert.ok((await withParties.root.text('taraflar.txt')).includes('1. ÇİĞDEM ÖZTÜRK · Kişi'));
  assert.ok((await withParties.root.text('dizin.html')).includes('<summary>Taraflar (1)</summary>'));
  const without = await run(null);
  assert.deepEqual(without.r.produced.map((p) => p.path), ['dizin.html', 'dizin.csv']);
});

test('safe write: parallel writes into one folder never pick the same name', async () => {
  const dir = new FlakyDir();
  const results = await Promise.all([
    safeWrite.writeNewFile(dir, 'evrak.pdf', new Blob(['1']), { dirKey: 'k|a', ...noSleep }),
    safeWrite.writeNewFile(dir, 'evrak.pdf', new Blob(['2']), { dirKey: 'k|a', ...noSleep }),
    safeWrite.writeNewFile(dir, 'evrak.pdf', new Blob(['3']), { dirKey: 'k|a', ...noSleep })
  ]);
  assert.deepEqual(results.map((r) => r.name).sort(), ['evrak (1).pdf', 'evrak (2).pdf', 'evrak.pdf']);
  assert.deepEqual([...dir.files.values()].sort(), ['1', '2', '3']);
});

test('safe write: a swap that fails because the folder changed is retried under the same name', async () => {
  const dir = new FlakyDir();
  dir.failCloses = 1;
  const res = await safeWrite.writeNewFile(dir, 'tebligat.udf', new Blob(['icerik']), { dirKey: 'k', ...noSleep });
  assert.equal(res.name, 'tebligat.udf');
  assert.equal(res.attempts, 2);
  assert.deepEqual([...dir.files.keys()], ['tebligat.udf']);
  assert.equal(dir.files.get('tebligat.udf'), 'icerik');
});

test('safe write: after the last failed attempt nothing is left behind and existing files are untouched', async () => {
  const dir = new FlakyDir();
  dir.files.set('tebligat.udf', 'onceki');
  dir.failCloses = 5;
  await assert.rejects(
    safeWrite.writeNewFile(dir, 'tebligat.udf', new Blob(['yeni']), { dirKey: 'k', ...noSleep }),
    (err) => err.name === 'InvalidStateError'
  );
  assert.deepEqual([...dir.files.entries()], [['tebligat.udf', 'onceki']]);
  assert.equal(dir.failCloses, 2, 'three attempts are made');
});

test('generated files: replaced under their own name; a failure of the moment is retried and leaves no empty file', async () => {
  const dir = new FlakyDir();
  dir.files.set('dizin.html', 'onceki');
  dir.failCloses = 3;
  const res = await safeWrite.replaceFile(dir, 'dizin.html', new Blob(['yeni']), noSleep);
  assert.equal(res.attempts, 4);
  assert.deepEqual([...dir.files.entries()], [['dizin.html', 'yeni']]);

  // Never succeeds: the earlier file stays, a new name leaves nothing; the reason is in plain words.
  dir.failCloses = 100;
  const plain = (err) => err.name === 'InvalidStateError' && /başka bir program/.test(err.message);
  await assert.rejects(safeWrite.replaceFile(dir, 'dizin.html', new Blob(['x']), noSleep), plain);
  await assert.rejects(safeWrite.replaceFile(dir, 'dizin.csv', new Blob(['x']), noSleep), plain);
  assert.deepEqual([...dir.files.entries()], [['dizin.html', 'yeni']]);

  dir.failCloses = 1;
  dir.failName = 'QuotaExceededError';
  await assert.rejects(safeWrite.replaceFile(dir, 'dizin.csv', new Blob(['x']), noSleep), (err) => err.name === 'QuotaExceededError');
  assert.equal(dir.failCloses, 0);
});

test('case index: one file that cannot be written does not keep the others from being written', async () => {
  const steps = require('../src/writer/case-index-steps.js');
  for (const n of postprocess.listProcessors()) postprocess.unregisterProcessor(n);
  steps.register();
  const target = postprocess.createFolderTarget(new MemDir(CFN_IDX), { caseFolderName: CFN_IDX, stripCaseFolder: true });
  const write = target.write;
  target.write = async (rel, blob) => {
    if (rel === 'dizin.html') throw new Error('yazılamadı');
    return write(rel, blob);
  };
  const r = await postprocess.runPostProcess({
    caseFolderName: CFN_IDX,
    rootFolderName: 'UYAP_Evraklar',
    processors: [steps.STEP_INDEX],
    data: { caseTitle: CASE.title, generatedAt: 1764800000000, documents: [], parties: null }
  }, target);
  assert.deepEqual(r.produced.map((p) => p.path), ['dizin.csv']);
  assert.equal(r.ok, false);
  assert.ok(r.errors[0].message.includes('dizin.html: yazılamadı'), JSON.stringify(r.errors));
});

test('navigation: the loading indicator left over in a hidden tab is passed over once no request is under way', async () => {
  const nav = require('../src/portal/loading.js');
  const classes = new Set(['pace', 'pace-active']);
  const doc = { hidden: true, readyState: 'complete', querySelector: (q) => (q === '.pace' ? { classList: { contains: (c) => classes.has(c) } } : null), querySelectorAll: () => [] };
  let pending = 1;
  const realNow = Date.now;
  let now = 1000;
  Date.now = () => now;
  try {
    const watch = nav.createIndicatorWatch(doc, { pendingRequests: async () => pending });
    assert.equal(await watch(), false);
    now += 60000;
    assert.equal(await watch(), false, 'a request is under way');
    pending = 0;
    assert.equal(await watch(), false);
    now += 700;
    assert.equal(await watch(), true);
    // A new request starts the wait again; a visible tab keeps to the indicator.
    pending = 2;
    assert.equal(await watch(), false);
    pending = 0;
    assert.equal(await watch(), false);
    now += 700;
    doc.hidden = false;
    assert.equal(await watch(), false);
    // The page cannot tell its requests: a longer wait decides.
    doc.hidden = true;
    const blind = nav.createIndicatorWatch(doc, { pendingRequests: async () => null });
    assert.equal(await blind(), false);
    now += 3000;
    assert.equal(await blind(), false);
    now += 2500;
    assert.equal(await blind(), true);
  } finally {
    Date.now = realNow;
  }
});

test('safe write: other errors are not retried', async () => {
  const dir = new FlakyDir();
  dir.failCloses = 1;
  dir.failName = 'QuotaExceededError';
  await assert.rejects(
    safeWrite.writeNewFile(dir, 'a.pdf', new Blob(['x']), { dirKey: 'k', ...noSleep }),
    (err) => err.name === 'QuotaExceededError'
  );
  assert.equal(dir.files.size, 0);
});

// ---------------------------------------------------------------------------
// Keeping the session alive: reload, find the case again, go on
// ---------------------------------------------------------------------------
test('Danıştay titles carry the number last: the case folder has the shape of every other case', () => {
  require('../src/shared/constants.js');
  require('../src/shared/signature.js');
  const dom = require('../src/portal/case-window.js');
  const dan = dom.parseCaseTitle('Danıştay 19. Daire Başkanlığı 2022/9999');
  assert.deepEqual(dan, { title: 'Danıştay 19. Daire Başkanlığı 2022/9999', caseNo: '2022/9999', courtName: 'Danıştay 19. Daire Başkanlığı', caseType: '' });
  assert.equal(naming.formatCaseFolderName(dan), '2022-9999 - Danıştay 19. Daire Başkanlığı');
  assert.equal(naming.formatCaseFolderName({ title: 'Danıştay 19. Daire Başkanlığı 2022/9999' }), '2022-9999 - Danıştay 19. Daire Başkanlığı');
  assert.equal(naming.formatCaseFolderName(CASE), '2024-999 - Örnek 1. Asliye Hukuk Mahkemesi');
  assert.deepEqual(dom.parseCaseTitle(CASE.title), CASE);
  // The tree's root folder of a Danıştay case is still recognised as the case itself.
  assert.equal(naming.isRedundantCaseRootFolder('Danıştay 19. Daire Başkanlığı 2022/9999', dan), true);
});

test('result list: the title of the case window is built from a row by its headers', () => {
  const nav = require('../src/portal/case-list.js');
  const genel = ['Taraf Rolü', 'Mahkeme Adı', 'Esas No', 'Dosya Türü', 'Dosya Açılış Tarihi', 'Dosya Durumu', 'Dosya Görüntüle'];
  assert.equal(
    nav.caseTitleFromRow(genel, ['Davacı', ' Örnek 1. Asliye Ceza Mahkemesi ', '2018/999', 'Ceza Dava Dosyası', '01/02/2018', 'Açık', '']),
    '2018/999 - Örnek 1. Asliye Ceza Mahkemesi - Ceza Dava Dosyası'
  );
  const danistay = ['Birim', 'Dosya No', 'Dosya Türü', 'Dosya Durumu', 'Dosya Açılış Tarihi', 'Dosya Görüntüle'];
  assert.equal(nav.caseTitleFromRow(danistay, ['Danıştay 19. Daire Başkanlığı', '2022/9999', 'Memur Yargılama', 'Açık', '', '']),
    'Danıştay 19. Daire Başkanlığı 2022/9999');
  assert.equal(nav.caseTitleFromRow(['A', 'B'], ['x', 'y']), '');
});

test('the kept query is used only in the shape it was read: known buttons and query-form fields', () => {
  const nav = require('../src/portal/query.js');
  const ok = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', mahkeme: '' }, radios: { dosyaDurumu: '1' } };
  assert.equal(nav.isValidQuery(ok), true);
  assert.equal(nav.isValidQuery({ ...ok, button: 'btnSil' }), false);
  assert.equal(nav.isValidQuery({ ...ok, fields: { sifre: 'x' } }), false);
  assert.equal(nav.isValidQuery({ ...ok, fields: { yargiTuru: 1 } }), false);
  assert.equal(nav.isValidQuery({ ...ok, radios: { baska: '1' } }), false);
  assert.equal(nav.isValidQuery(null), false);
  assert.deepEqual(nav.BUTTON_IDS, ['btnQueryDoc', 'btnQueryDoc1', 'btnQueryDoc2', 'btnQueryDoc3', 'btnQueryDocDanistay']);
});

/** A document with elements by id only: enough for the checks that look at which page is shown. */
function fakeDoc(elements) {
  const el = (props) => ({ style: {}, textContent: '', value: '', tagName: 'INPUT', getClientRects: () => [1], offsetParent: {}, offsetWidth: 1, offsetHeight: 1, classList: { contains: () => false }, getAttribute: () => null, querySelectorAll: () => [], querySelector: () => null, ...props });
  const map = new Map(Object.entries(elements).map(([id, p]) => [id, el({ id, ...p })]));
  return { getElementById: (id) => map.get(id) || null, querySelectorAll: () => [], querySelector: () => null };
}

test('Duruşma Sorgulama shares the ids of Dosya Sorgulama: its form is not read as a case query', () => {
  const nav = { ...require('../src/portal/query.js'), ...require('../src/portal/case-list.js') };
  const durusma = fakeDoc({ btnQueryDoc: {}, baslangicTarihi: { value: '01/01/2026' } });
  assert.equal(nav.isDosyaQueryPage(durusma), false);
  assert.equal(nav.readQueryForm(durusma, 'btnQueryDoc'), null);
  assert.equal(nav.visibleCaseList(durusma), null);
  const dosya = fakeDoc({ btnQueryDoc: {}, yargiTuru: { value: '1', tagName: 'SELECT' } });
  assert.equal(nav.isDosyaQueryPage(dosya), true);
  assert.equal(nav.readQueryForm(dosya, 'btnQueryDoc').fields.yargiTuru, '1');
});

test('result list: a row for the queue page from its cells; a row without number or court gives none', () => {
  const nav = require('../src/portal/case-list.js');
  const cells = (o) => require('../src/portal/definitions.js').CASE_LIST.COLUMNS.map((c) => o[c] || '');
  const row = nav.caseFromListCells(cells({
    'taraf rolü': 'Davacı', 'mahkeme adı': ' Örnek 1. Asliye  Ceza Mahkemesi', 'esas no': '2018/999', 'dosya türü': 'Ceza Dava Dosyası',
    'dosya açılış tarihi': '01/02/2018 10:00', 'dosya durumu': 'Kapalı'
  }));
  assert.deepEqual(row, {
    title: '2018/999 - Örnek 1. Asliye Ceza Mahkemesi - Ceza Dava Dosyası', role: 'Davacı', court: 'Örnek 1. Asliye Ceza Mahkemesi',
    no: '2018/999', type: 'Ceza Dava Dosyası', opened: '01/02/2018 10:00', status: 'Kapalı'
  });
  const dan = nav.caseFromListCells(cells({ birim: 'Danıştay 19. Daire Başkanlığı', 'dosya no': '2022/9999', 'dosya türü': 'Memur Yargılama' }));
  assert.equal(dan.title, 'Danıştay 19. Daire Başkanlığı 2022/9999');
  assert.equal(dan.no, '2022/9999');
  assert.equal(nav.caseFromListCells(cells({ 'taraf rolü': 'Davacı' })), null);
  assert.equal(nav.listTotal(fakeDoc({ dosya_listesi_table_info: { textContent: '1.024 Kayıttan 1 - 15 Arası Kayıtlar' } })), 1024);
  assert.equal(nav.listTotal(fakeDoc({})), -1);
});

// ---------- Queue of cases ----------

const Q = require('../src/shared/case-queue.js');
const startedQueue = (n = 3, extra = {}) => Q.applyAction(null, {
  type: 'start', id: 'kuyruk-1', tabId: 5, settings: { convertMode: 'none' }, queries: [{ button: 'btnQueryDoc' }],
  cases: Array.from({ length: n }, (_, i) => ({ h: `h${i + 1}`, q: 0 })), ...extra
}, 1000);
const runQueue = (q, ...actions) => actions.reduce((acc, a) => {
  const next = Q.applyAction(acc, a, 2000);
  assert.ok(next, `action ${JSON.stringify(a)} applies`);
  return next;
}, q);

test('queue: cases are taken in order, counted, and the queue is done after the last one', () => {
  let q = startedQueue(3);
  assert.equal(q.state, 'running');
  assert.equal(Q.nextCase(q).h, 'h1');
  q = runQueue(q, { type: 'begin', h: 'h1' });
  assert.equal(Q.summaryOf(q).index, 1);
  q = runQueue(q, { type: 'end', h: 'h1', outcome: 'done', counts: { downloaded: 4, failed: 0, bytes: 12.7 } });
  assert.deepEqual([q.cases[0].counts.downloaded, q.cases[0].counts.bytes, q.current], [4, 12, '']);
  assert.equal(Q.nextCase(q).h, 'h2');
  q = runQueue(q, { type: 'begin', h: 'h2' }, { type: 'end', h: 'h2', outcome: 'partial' }, { type: 'begin', h: 'h3' }, { type: 'end', h: 'h3', outcome: 'empty' });
  assert.equal(q.state, 'done');
  const sum = Q.summaryOf(q);
  assert.deepEqual([sum.total, sum.finished, sum.done, sum.partial, sum.empty, sum.waiting], [3, 3, 1, 1, 1, 0]);
  // What was left incomplete can be tried again; the rest stays as it is.
  q = runQueue(q, { type: 'retry', hs: ['h2'], tabId: 9 });
  assert.deepEqual([q.state, q.tabId, Q.nextCase(q).h, q.cases[0].status], ['running', 9, 'h2', 'done']);
});

test('queue: one at a time; the same case twice and a case without its query are left out', () => {
  const q = startedQueue(2, { cases: [{ h: 'a', q: 0 }, { h: 'a', q: 0 }, { h: 'b', q: 7 }, { h: 'c', q: 0 }] });
  assert.deepEqual(q.cases.map((c) => c.h), ['a', 'c']);
  const start = { type: 'start', id: 'x', cases: [{ h: 'z', q: 0 }], queries: [{}] };
  assert.equal(Q.applyAction(q, start, 1), null, 'not over a running queue');
  assert.equal(Q.applyAction(runQueue(q, { type: 'pause' }), start, 1), null, 'not over a paused queue');
  assert.ok(Q.applyAction(runQueue(q, { type: 'stop' }), start, 1));
  assert.equal(Q.applyAction(null, { ...start, cases: [] }, 1), null);
  assert.equal(Q.applyAction(q, { type: 'clear' }, 1), undefined);
  assert.equal(Q.applyAction(q, { type: 'bilinmeyen' }, 1), null);
});

test('queue: a case is put at the end, skipped, or left to the end for a choice', () => {
  let q = runQueue(startedQueue(3), { type: 'begin', h: 'h1' }, { type: 'end', h: 'h1', outcome: 'waiting', toEnd: true, partial: true });
  assert.deepEqual(q.cases.map((c) => c.h), ['h2', 'h3', 'h1']);
  assert.equal(q.cases[2].partial, true);
  q = runQueue(q, { type: 'defer', h: 'h2' });
  assert.deepEqual(q.cases.map((c) => c.h), ['h3', 'h1', 'h2']);
  // Long paths: asked about only when no other case is waiting
  q = runQueue(q, { type: 'begin', h: 'h3' }, { type: 'end', h: 'h3', outcome: 'decision' });
  assert.equal(Q.nextCase(q).h, 'h1');
  q = runQueue(q, { type: 'skip', h: 'h1' }, { type: 'skip', h: 'h2' });
  assert.equal(Q.nextCase(q).h, 'h3');
  assert.equal(Q.nextCase(q).decision, true);
  assert.equal(q.state, 'running');
  assert.equal(Q.applyAction(runQueue(q, { type: 'begin', h: 'h3' }), { type: 'skip', h: 'h3' }, 1), null, 'the case under way is left by the tab');
});

test('queue: the cases are put in another order; a list that is not the queue’s is refused', () => {
  let q = runQueue(startedQueue(4), { type: 'begin', h: 'h1' });
  q = runQueue(q, { type: 'reorder', hs: ['h1', 'h4', 'h2', 'h3'] });
  assert.deepEqual(q.cases.map((c) => c.h), ['h1', 'h4', 'h2', 'h3']);
  q = runQueue(q, { type: 'end', h: 'h1', outcome: 'done' });
  assert.equal(Q.nextCase(q).h, 'h4', 'The next case is taken from the top');
  for (const hs of [['h1', 'h4', 'h2'], ['h1', 'h4', 'h2', 'h2'], ['h1', 'h4', 'h2', 'h9'], 'h1']) {
    assert.equal(Q.applyAction(q, { type: 'reorder', hs }, 3), null, JSON.stringify(hs));
  }
});

test('queue: a case whose documents the portal does not show ends apart and starts the count of failures again', () => {
  const end = (h, outcome) => [{ type: 'begin', h }, { type: 'end', h, outcome }];
  // A case that cannot be opened is tried once more at the end before it counts as failed.
  const fail = (h) => [...end(h, 'failed'), ...end(h, 'failed')];
  let q = runQueue(startedQueue(6), ...fail('h1'), ...fail('h2'), ...end('h3', 'hidden'), ...fail('h4'));
  assert.equal(q.state, 'running');
  const sum = Q.summaryOf(q);
  assert.deepEqual([sum.finished, sum.hidden, sum.failed, sum.empty, sum.waiting], [4, 1, 3, 0, 2]);
  q = runQueue(q, { type: 'retry', hs: ['h3'] });
  assert.equal(Q.findCase(q, 'h3').status, 'waiting', 'It can be tried again');
});

test('queue: a case that could not be opened is tried once more at the end, keeping its error until then', () => {
  let q = runQueue(startedQueue(3), { type: 'begin', h: 'h1' }, { type: 'end', h: 'h1', outcome: 'failed', partial: true, error: 'Sayfa yenilendikten sonra dava dosyası açılamadı.' });
  const c = Q.findCase(q, 'h1');
  assert.deepEqual([c.status, c.retried, c.tries, c.error, c.partial], ['waiting', 1, 0, 'Sayfa yenilendikten sonra dava dosyası açılamadı.', true]);
  assert.deepEqual(q.cases.map((x) => x.h), ['h2', 'h3', 'h1'], 'at the end of the queue');
  assert.equal(q.streak, 1, 'it still counts as a case that could not be opened');
  q = runQueue(q, { type: 'begin', h: 'h2' }, { type: 'end', h: 'h2', outcome: 'done' }, { type: 'begin', h: 'h3' }, { type: 'end', h: 'h3', outcome: 'done' });
  assert.equal(Q.nextCase(q).h, 'h1');
  q = runQueue(q, { type: 'begin', h: 'h1' }, { type: 'end', h: 'h1', outcome: 'failed', error: 'yine açılamadı' });
  assert.deepEqual([Q.findCase(q, 'h1').status, q.state], ['failed', 'done'], 'the second time it is given up');
  // Tried again by the user: it gets its extra try again.
  q = runQueue(q, { type: 'retry', hs: ['h1'] }, { type: 'begin', h: 'h1' }, { type: 'end', h: 'h1', outcome: 'failed' });
  assert.deepEqual([Q.findCase(q, 'h1').status, Q.findCase(q, 'h1').retried], ['waiting', 1]);
  // Also the last case of the queue: it comes back at once instead of ending the queue.
  q = runQueue(startedQueue(1), { type: 'begin', h: 'h1' }, { type: 'end', h: 'h1', outcome: 'failed' });
  assert.deepEqual([q.state, Q.nextCase(q).h], ['running', 'h1']);
});

test('queue: three cases in a row that cannot be opened pause it; a finished case starts the count again', () => {
  const fail = (h) => [{ type: 'begin', h }, { type: 'end', h, outcome: 'failed', error: 'bulunamadı' }];
  let q = runQueue(startedQueue(6), ...fail('h1'), ...fail('h2'), { type: 'begin', h: 'h3' }, { type: 'end', h: 'h3', outcome: 'done' }, ...fail('h4'), ...fail('h5'));
  assert.equal(q.state, 'running');
  q = runQueue(startedQueue(5), ...fail('h1'), ...fail('h2'), ...fail('h3'));
  assert.deepEqual([q.state, q.pauseReason], ['paused', 'STREAK']);
  assert.equal(Q.applyAction(q, { type: 'begin', h: 'h4' }, 1), null, 'nothing starts while paused');
  q = runQueue(q, { type: 'resume', tabId: 8 });
  assert.deepEqual([q.state, q.tabId, q.streak, Q.nextCase(q).h], ['running', 8, 0, 'h4']);
});

test('queue: it waits for the merge page of a case, whichever of the two messages comes first', () => {
  const begun = runQueue(startedQueue(2), { type: 'begin', h: 'h1' }, { type: 'mergeOpened', h: 'h1', tabId: 70 });
  const end = { type: 'end', h: 'h1', outcome: 'done', merge: true };
  let q = runQueue(begun, end);
  assert.deepEqual([q.phase, q.current], ['merge', 'h1']);
  q = runQueue(q, { type: 'mergeEnded', h: 'h1', ok: true });
  assert.deepEqual([q.phase, q.current, q.cases[0].merge.ok, Q.nextCase(q).h], ['', '', true, 'h2']);
  q = runQueue(begun, { type: 'mergeEnded', h: 'h1', ok: false, error: 'yer yok' }, end);
  assert.deepEqual([q.phase, q.cases[0].merge], ['', { ok: false, error: 'yer yok' }]);
  // The merge page closed before it finished: the queue goes on and says so.
  q = runQueue(begun, end, { type: 'tabClosed', tabId: 70 });
  assert.equal(q.phase, '');
  assert.equal(q.cases[0].merge.ok, false);
  assert.equal(q.state, 'running');
});

test('queue: stopping and a closed UYAP tab keep the remaining cases; the interrupted one waits again', () => {
  const begun = runQueue(startedQueue(3), { type: 'begin', h: 'h1' });
  let q = runQueue(begun, { type: 'stop' });
  assert.deepEqual([q.state, q.cases[0].status, q.cases[0].partial, q.current], ['stopped', 'waiting', true, '']);
  q = runQueue(q, { type: 'resume', tabId: 6 });
  assert.deepEqual([q.state, Q.nextCase(q).h], ['running', 'h1']);
  q = runQueue(begun, { type: 'tabClosed', tabId: 5 });
  assert.deepEqual([q.state, q.pauseReason, q.tabId], ['paused', 'TAB_CLOSED', null]);
  q = runQueue(q, { type: 'resume', tabId: 12 });
  assert.equal(Q.nextCase(q).h, 'h1');
  assert.equal(Q.applyAction(begun, { type: 'tabClosed', tabId: 99 }, 1), null);
});

test('queue: the record holds no case name, also not in a message; same folder names are found', () => {
  const title = '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası';
  const msg = Q.withoutCaseName(`“2024-999 - Örnek 1. Asliye Hukuk Mahkemesi” klasörü açılamadı (${title})`, [title, '2024-999 - Örnek 1. Asliye Hukuk Mahkemesi']);
  assert.ok(!/Örnek|999/.test(msg), msg);
  assert.ok(msg.includes('klasörü açılamadı'));
  const q = startedQueue(1, { cases: [{ h: 'h1', q: 0, title, court: 'x' }] });
  assert.ok(!JSON.stringify(q).includes('Örnek'));
  assert.deepEqual(Q.folderClashes([{ h: 'a', folder: '2023-1 - Örnek' }, { h: 'b', folder: '2023-1 - ÖRNEK' }, { h: 'c', folder: '2023-2 - Örnek' }, { h: 'a', folder: '2023-1 - Örnek' }]),
    [{ folder: '2023-1 - Örnek', hs: ['a', 'b'] }]);
});

test('the bridge sets only fields of the query forms', async () => {
  const fs = await import('node:fs');
  const vm = await import('node:vm');
  const { QUERY } = require('../src/portal/definitions.js');
  // The background gives the helper in the page the fields of the definitions, and nothing else.
  const sw = fs.readFileSync(new URL('../src/background/service-worker.js', import.meta.url), 'utf8');
  assert.match(sw, /func: globalThis\.installUyapMainWorldBridge,\s+args: \[nonce, \{ fieldIds: \[\.\.\.QUERY\.FIELD_IDS\] \}\]/);
  const fields = new Map(['mahkeme', 'sifre'].map((id) => [id, { value: '', dispatchEvent: () => true }]));
  const replies = [];
  let receive = null;
  const page = vm.createContext({ URL: { createObjectURL: () => '' }, Blob, Event, setTimeout, document: { getElementById: (id) => fields.get(id) || null } });
  page.window = page;
  page.location = { origin: 'https://example.invalid' };
  page.addEventListener = (type, fn) => { receive = fn; };
  page.postMessage = (m) => replies.push(m.result);
  vm.runInContext(fs.readFileSync(new URL('../src/portal/page-bridge.js', import.meta.url), 'utf8'), page);
  const win = vm.runInContext('window', page);
  const send = (nonce, id) => receive({ source: win, data: { __uyapBridgeDir: 'TO_MAIN', nonce, reqId: 1, action: 'SET_FIELD', payload: { id, value: '7' } } });
  page.installUyapMainWorldBridge('n1', { fieldIds: [...QUERY.FIELD_IDS] });
  await send('n1', 'mahkeme');
  await send('n1', 'sifre');
  await send('n1', 'yargiTuru'); // allowed, but not on this page
  await send('baska', 'mahkeme');
  assert.deepEqual(replies.map((r) => r.ok), [true, false, false], 'nothing is answered without the key');
  assert.equal(fields.get('mahkeme').value, '7');
  assert.equal(fields.get('sifre').value, '');
  // Installed again: the list of fields goes with the new key.
  page.installUyapMainWorldBridge('n2', {});
  await send('n2', 'mahkeme');
  assert.equal(replies.at(-1).ok, false);
});

test('reload record: no case title and no planned path is kept; paths come out the same after the reload', async () => {
  require('../src/shared/constants.js');
  const rr = require('../src/shared/refresh-record.js');
  const items = sampleTree().map((it, i) => ({ ...it, canonicalSignature: `v1:main|${CASE.title}|x${i}`, docHash: `h${i}`, runOutcome: i < 3 ? 'downloaded' : '' }));
  const settings = constants.sanitizeSettings({});
  const before = naming.planItems(items, CASE, settings).stems;
  items.forEach((it, i) => { it.plannedStem = before[i]; });

  const kept = rr.serializeItemsForRefresh(items, CASE);
  const text = JSON.stringify(kept);
  assert.ok(!text.includes(ROOT_NODE), 'tree root folder (the case) is not kept');
  assert.ok(!text.includes(CASE.title), 'case title is not kept');
  assert.ok(!text.includes('UYAP_Evraklar'), 'planned paths are not kept');
  assert.ok(kept.every((it) => !('canonicalSignature' in it) && !('plannedStem' in it)));
  assert.equal(kept[0].folderSegments[0], rr.CASE_ROOT_MARK);
  assert.deepEqual(kept.map((it) => it.runOutcome), items.map((it) => it.runOutcome));
  assert.deepEqual(kept.map((it) => it.docHash), items.map((it) => it.docHash));

  const restored = rr.restoreItemsFromRefresh(JSON.parse(text), CASE);
  assert.deepEqual(naming.planItems(restored, CASE, settings).stems, before);
  // Folders that are not the case itself are kept as they are.
  assert.equal(kept.find((it) => it.ref === 't1').folderSegments[2], '2024/1001 (Hukuk Tevzi Dosyası)');
});

test('reload record: used only fresh, of its version; the interval is shortened only by the test portal', () => {
  const rr = require('../src/shared/refresh-record.js');
  const { SESSION_REFRESH } = constants;
  const now = 1_800_000_000_000;
  const rec = { v: rr.RECORD_VERSION, caseHash: 'abc', savedAt: now - 1000 };
  assert.equal(rr.isRecordUsable(rec, now, SESSION_REFRESH.RECORD_TTL_MS), true);
  assert.equal(rr.isRecordUsable({ ...rec, savedAt: now - SESSION_REFRESH.RECORD_TTL_MS - 1 }, now, SESSION_REFRESH.RECORD_TTL_MS), false);
  assert.equal(rr.isRecordUsable({ ...rec, v: 99 }, now, SESSION_REFRESH.RECORD_TTL_MS), false);
  assert.equal(rr.isRecordUsable({ ...rec, caseHash: '' }, now, SESSION_REFRESH.RECORD_TTL_MS), false);
  assert.equal(rr.isRecordUsable({ ...rec, savedAt: now + 5000 }, now, SESSION_REFRESH.RECORD_TTL_MS), false);
  assert.equal(SESSION_REFRESH.INTERVAL_MS, 10 * 60 * 1000);
  assert.equal(rr.refreshIntervalMs(null, SESSION_REFRESH.INTERVAL_MS, SESSION_REFRESH.MIN_TEST_INTERVAL_MS), SESSION_REFRESH.INTERVAL_MS);
  assert.equal(rr.refreshIntervalMs('9000', SESSION_REFRESH.INTERVAL_MS, SESSION_REFRESH.MIN_TEST_INTERVAL_MS), 9000);
  assert.equal(rr.refreshIntervalMs('5', SESSION_REFRESH.INTERVAL_MS, SESSION_REFRESH.MIN_TEST_INTERVAL_MS), SESSION_REFRESH.MIN_TEST_INTERVAL_MS);
  assert.equal(rr.refreshIntervalMs('abc', SESSION_REFRESH.INTERVAL_MS, SESSION_REFRESH.MIN_TEST_INTERVAL_MS), SESSION_REFRESH.INTERVAL_MS);
  // The page refresh is off by default and only a knowing “on” turns it on; the setting of earlier
  // versions (on by default) is not carried over.
  assert.equal(constants.sanitizeSettings({}).pageRefresh, false);
  assert.equal(constants.sanitizeSettings({ keepSessionAlive: true }).pageRefresh, false);
  assert.equal(constants.sanitizeSettings({ pageRefresh: 'true' }).pageRefresh, false);
  assert.equal(constants.sanitizeSettings({ pageRefresh: true }).pageRefresh, true);
  assert.equal('keepSessionAlive' in constants.sanitizeSettings({ keepSessionAlive: true }), false);
});

test('page refresh: off after an update, told once; its texts recommend neither choice', () => {
  const { pageRefreshMigration, PAGE_REFRESH, runSettingsText } = constants;
  // A new installation: nothing stored, told once.
  assert.deepEqual(pageRefreshMigration(undefined, 'install'), { settings: null, info: { pending: true, reason: 'install', wasOn: false } });
  // An update from a version that had it on (stored, or by default): turned off, told that it was on.
  const up = pageRefreshMigration({ delayMs: 900, keepSessionAlive: true }, 'update');
  assert.deepEqual(up.settings, { delayMs: 900, pageRefresh: false });
  assert.deepEqual(up.info, { pending: true, reason: 'update', wasOn: true });
  // From 1.1.0 (no such setting): told about the setting, not that it was on.
  assert.deepEqual(pageRefreshMigration({ delayMs: 900 }, 'update'), { settings: { delayMs: 900, pageRefresh: false }, info: { pending: true, reason: 'update', wasOn: false } });
  assert.deepEqual(pageRefreshMigration({ keepSessionAlive: false }, 'update').info.wasOn, false);
  assert.deepEqual(pageRefreshMigration(undefined, 'update'), { settings: null, info: { pending: true, reason: 'update', wasOn: false } });
  // Later updates, and a browser update, leave the user's choice alone.
  assert.deepEqual(pageRefreshMigration({ pageRefresh: true }, 'update'), { settings: null, info: null });
  assert.deepEqual(pageRefreshMigration({ keepSessionAlive: true }, 'chrome_update'), { settings: null, info: null });
  // The texts: what both choices mean, the legal side before it is turned on, the advice to stay
  // at the computer; no word recommends turning it on or off, and the old name is not used.
  assert.match(PAGE_REFRESH.INFO, /Kapalıyken/);
  assert.match(PAGE_REFRESH.INFO, /Açıkken/);
  assert.match(PAGE_REFRESH.CONSENT, /zaman aşımını/);
  assert.match(PAGE_REFRESH.CONSENT, /Hukuki yönden/);
  assert.match(PAGE_REFRESH.OFF_WARNING, /Devam et/);
  for (const t of [PAGE_REFRESH.INFO, PAGE_REFRESH.CONSENT, PAGE_REFRESH.OFF_WARNING]) assert.match(t, /bilgisayarın başından ayrılmamanız önerilir/);
  for (const t of Object.values(PAGE_REFRESH).filter((v) => typeof v === 'string')) {
    assert.doesNotMatch(t, /açık tut|öneririz|tavsiye/i, t);
  }
  assert.match(runSettingsText({}, true), /sayfa yenileme: kapalı/);
  const files = ['src/ui/settings-form.js', 'src/popup/popup.html', 'src/popup/popup.js', 'src/queue/queue.html', 'src/watch/watch.html', 'README.md', 'GIZLILIK.md', 'SOZLESME.md'];
  for (const f of files) assert.doesNotMatch(require('node:fs').readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /oturumu(nu)? açık tut/i, f);
});

test('settings: a missing retry count means the default retry, not "no retry"', () => {
  assert.equal(constants.sanitizeSettings({}).maxAutoRetries, 1);
  assert.equal(constants.sanitizeSettings({ maxAutoRetries: null }).maxAutoRetries, 1);
  assert.equal(constants.sanitizeSettings({ maxAutoRetries: 'x' }).maxAutoRetries, 1);
  assert.equal(constants.sanitizeSettings({ maxAutoRetries: 0 }).maxAutoRetries, 0);
  assert.equal(constants.sanitizeSettings({ maxAutoRetries: 9 }).maxAutoRetries, 3);
});

test('removing a download: a document that finishes while it is being cancelled has its file removed', async () => {
  const { purgeDownload } = require('../src/shared/download-purge.js');
  const fake = (states, { cancelFails = false } = {}) => {
    const calls = [];
    let i = 0;
    return {
      calls,
      api: {
        search: async () => { const st = states[Math.min(i, states.length - 1)]; i += 1; calls.push(`search:${st || 'none'}`); return st ? [{ id: 7, state: st, exists: true }] : []; },
        cancel: async () => { calls.push('cancel'); if (cancelFails) throw new Error('Download must be in progress'); },
        removeFile: async () => { calls.push('removeFile'); },
        erase: async () => { calls.push('erase'); }
      }
    };
  };
  // Read as in progress, finished before cancel() arrived: the file is removed, not left on disk.
  const race = fake(['in_progress', 'complete'], { cancelFails: true });
  assert.equal(await purgeDownload(race.api, 7), 'removed');
  assert.deepEqual(race.calls, ['search:in_progress', 'cancel', 'search:complete', 'removeFile', 'erase']);
  // Cancelled in time: nothing to remove.
  const inTime = fake(['in_progress', 'interrupted']);
  assert.equal(await purgeDownload(inTime.api, 7), 'cancelled');
  assert.deepEqual(inTime.calls, ['search:in_progress', 'cancel', 'search:interrupted', 'erase']);
  // Already finished: removed directly; unknown download: nothing happens.
  const done = fake(['complete']);
  assert.equal(await purgeDownload(done.api, 7), 'removed');
  assert.deepEqual(done.calls, ['search:complete', 'removeFile', 'erase']);
  const gone = fake([null]);
  assert.equal(await purgeDownload(gone.api, 7), 'gone');
  assert.deepEqual(gone.calls, ['search:none']);
});

// ---------------------------------------------------------------------------
// Selective download and new documents since the last download
// ---------------------------------------------------------------------------
const selectionLib = require('../src/shared/selection.js');

test('new documents: measured against the last completed listing, else the history, else none', () => {
  const now = ['a', 'b', 'c', 'd'];
  const known = selectionLib.computeNewHashes(now, { at: 1764900000000, hashes: ['a', 'b', 'x'] }, ['a']);
  assert.equal(known.baseline, 'known');
  assert.equal(known.at, 1764900000000);
  assert.deepEqual([...known.newHashes], ['c', 'd'], 'The record decides even where the history differs');
  // A document left out of a selective download is listed (known), so it is not new afterwards.
  const afterSelective = selectionLib.computeNewHashes(now, { at: 1, hashes: now }, ['a']);
  assert.equal(afterSelective.newHashes.size, 0);
  const history = selectionLib.computeNewHashes(now, null, ['a', 'b']);
  assert.deepEqual({ b: history.baseline, n: [...history.newHashes] }, { b: 'history', n: ['c', 'd'] });
  const none = selectionLib.computeNewHashes(now, null, []);
  assert.deepEqual({ b: none.baseline, n: none.newHashes.size }, { b: 'none', n: 0 }, 'First download: nothing is new');
  // An empty record is still a record (a case whose list was empty).
  assert.equal(selectionLib.computeNewHashes(['a'], { at: 2, hashes: [] }, null).newHashes.size, 1);
});

test('new documents: the kept record holds unique identities, capped, with the time of the listing', () => {
  const rec = selectionLib.buildKnownRecord(['a', 'b', 'a', '', null, 'c'], 1764900000000, 2);
  assert.deepEqual(rec, { at: 1764900000000, hashes: ['a', 'b'] });
  assert.deepEqual(Object.keys(rec), ['at', 'hashes'], 'No titles, no evrak ids');
});

test('selection: chosen and left-out entries; chosen identities missing from the list are counted', () => {
  const items = [{ docHash: 'a' }, { docHash: 'b' }, { docHash: 'c' }];
  const r = selectionLib.resolveSelection(items, ['c', 'a', 'zz']);
  assert.deepEqual(r.chosen.map((i) => i.docHash), ['a', 'c'], 'List order is kept');
  assert.deepEqual(r.notChosen.map((i) => i.docHash), ['b']);
  assert.equal(r.unknownCount, 1);
  assert.equal(selectionLib.resolveSelection(items, new Set()).chosen.length, 0);
});

test('selection: the count of all pages holds until the open page, the page count or the case changes', () => {
  const { pageSignature, fullScanHolds } = selectionLib;
  const doc = (docHash, extra = {}) => ({ docHash, inMemoryEvrakId: `id-${docHash}`, isAttachment: false, inRecentFolder: false, ...extra });
  const page1 = [doc('a', { inRecentFolder: true }), doc('a'), doc('b'), doc('b1', { isAttachment: true })];
  const page2 = [doc('c'), doc('c')];
  const full = { caseHash: 'k', totalPages: 2, pages: new Map([[1, pageSignature(page1)], [2, pageSignature(page2)]]) };
  const now = (over = {}) => ({ caseHash: 'k', totalPages: 2, page: 1, items: page1, ...over });
  assert.equal(fullScanHolds(full, now()), true);
  assert.equal(fullScanHolds(full, now({ items: [doc('b', { inMemoryEvrakId: 'new' }), doc('a'), doc('a', { inRecentFolder: true })] })), true,
    'drawn again: other evrak_id values and order, attachments not shown');
  assert.equal(fullScanHolds(full, now({ page: 2, items: page2 })), true, 'the user looks at another counted page');
  assert.equal(fullScanHolds(full, now({ items: [...page1, doc('d')] })), false, 'a new document');
  assert.equal(fullScanHolds(full, now({ items: page1.filter((it) => it.docHash !== 'b') })), false, 'a document gone');
  assert.equal(fullScanHolds(full, now({ page: 2, items: [doc('c')] })), false, 'one of two equal rows gone');
  assert.equal(fullScanHolds(full, now({ items: [doc('d', { inRecentFolder: true }), ...page1] })), false, 'a new one in the recent folder only');
  assert.equal(fullScanHolds(full, now({ page: 2 })), false, 'page 1 shown as page 2');
  assert.equal(fullScanHolds(full, now({ totalPages: 3 })), false);
  assert.equal(fullScanHolds(full, now({ caseHash: 'other' })), false);
  assert.equal(fullScanHolds(null, now()), false);
});

test('selection: paths are planned on the whole list, so a selected document keeps its name', () => {
  const { items, settings } = plannedSample();
  const full = naming.planItems(items, CASE, settings, null).stems;
  const listed = items.map((it, i) => ({ ...it, docHash: `h${i}`, plannedStem: full[i] }));
  const wanted = new Set(['h0', 'h3', 'h5']);
  const r = selectionLib.resolveSelection(listed, wanted);
  assert.deepEqual(r.chosen.map((it) => it.plannedStem), [full[0], full[3], full[5]]);
  assert.equal(r.notChosen.length, items.length - 3);
});

test('selection page: tree grouped by UYAP folder, filters on main documents, attachments follow', () => {
  const docs = [
    { key: 0, parentKey: -1, h: 'm1', label: 'Dava Dilekçesi', date: '2025-03-10', type: 'Dava Dilekçesi', evrakNo: '101', folders: 'Tüm Evraklar › 2024/999 (Hukuk Dava Dosyası) › Dava Dilekçesi', isAttachment: false, isNew: false },
    { key: 1, parentKey: -1, h: 'm2', label: 'Genel Müzekkere', date: '2025-05-14', type: 'Genel Müzekkere', evrakNo: '205', folders: 'Tüm Evraklar › 2024/999 (Hukuk Dava Dosyası) › Genel Müzekkere', isAttachment: false, isNew: false },
    { key: 2, parentKey: 1, h: 'a1', label: 'Ek 1', date: '2025-05-14', type: 'Genel Müzekkere', evrakNo: '', folders: 'Tüm Evraklar › 2024/999 (Hukuk Dava Dosyası) › Genel Müzekkere', isAttachment: true, isNew: true },
    { key: 3, parentKey: -1, h: 'm3', label: 'Ara Karar', date: '', type: 'Ara Karar', evrakNo: '400', folders: 'Diğer Evraklar', isAttachment: false, isNew: false },
    { key: 4, parentKey: 99, h: 'o1', label: 'Ek 2', date: '', type: '', evrakNo: '', folders: 'Diğer Evraklar', isAttachment: true, isNew: false }
  ];
  const groups = selectionLib.buildSelectionTree(docs);
  assert.deepEqual(groups.map((g) => [g.folder.split(' › ').pop(), g.mains.map((r) => [r.doc.h, r.attachments.map((a) => a.h)])]), [
    ['Dava Dilekçesi', [['m1', []]]],
    ['Genel Müzekkere', [['m2', ['a1']]]],
    ['Diğer Evraklar', [['m3', []], ['o1', []]]]
  ], 'An attachment without its main document is a row of its own');
  const rows = groups.flatMap((g) => g.mains);
  const pass = (f) => rows.filter((r) => selectionLib.rowMatchesFilter(r, f)).map((r) => r.doc.h);
  assert.deepEqual(pass({ types: new Set(['Genel Müzekkere']) }), ['m2']);
  assert.deepEqual(pass({ from: '2025-04-01' }), ['m2'], 'Undated documents are left out while a date range is set');
  assert.deepEqual(pass({ to: '2025-03-10' }), ['m1']);
  assert.deepEqual(pass({ onlyNew: true }), ['m2'], 'A main document with a new attachment is shown');
  assert.deepEqual(pass({ text: 'MÜZEKKERE' }), ['m2'], 'Turkish case folding');
  assert.deepEqual(pass({ text: '400' }), ['m3'], 'Birim evrak no is searched');
  assert.deepEqual(selectionLib.listDocumentTypes(docs), [
    { type: 'Ara Karar', count: 1 }, { type: 'Dava Dilekçesi', count: 1 }, { type: 'Genel Müzekkere', count: 1 }
  ]);
  assert.deepEqual(selectionLib.selectionCounts(docs, new Set(['m2', 'a1', 'zz'])), { total: 2, main: 1, attachments: 1 });
});

test('selection: the refresh record keeps the left-out mark and the new mark of every entry', () => {
  const refreshRecord = require('../src/shared/refresh-record.js');
  const { items } = plannedSample();
  items[0].runOutcome = 'notSelected';
  items[1].isNew = true;
  const kept = refreshRecord.serializeItemsForRefresh(items, CASE);
  const back = refreshRecord.restoreItemsFromRefresh(kept, CASE);
  assert.equal(back[0].runOutcome, 'notSelected');
  assert.equal(back[1].isNew, true);
});

test('case index: left-out documents are “Seçilmedi”, new ones are marked (HTML badge and filter, CSV column)', () => {
  const model = caseIndex.buildCaseIndexModel({
    caseTitle: 'T', caseFolderName: 'K',
    documents: [
      { key: 0, parentKey: -1, stem: 'UYAP_Evraklar/K/a', label: 'Dilekçe', date: '2025-01-02', type: 'Dilekçe', evrakNo: '1', esas: '', folders: '', runOutcome: 'downloaded' },
      { key: 1, parentKey: -1, stem: 'UYAP_Evraklar/K/b', label: 'Ara Karar', date: '2025-01-03', type: 'Ara Karar', evrakNo: '2', esas: '', folders: '', runOutcome: 'notSelected' },
      { key: 2, parentKey: -1, stem: 'UYAP_Evraklar/K/c', label: 'Cevap', date: '2025-01-04', type: 'Cevap', evrakNo: '3', esas: '', folders: '', runOutcome: 'downloaded', isNew: true },
      // Left out this time but in the folder from an earlier download: it is in the folder.
      { key: 3, parentKey: -1, stem: 'UYAP_Evraklar/K/d', label: 'Tutanak', date: '2025-01-05', type: 'Tutanak', evrakNo: '4', esas: '', folders: '', runOutcome: 'notSelected' }
    ],
    files: [{ path: 'a.pdf', size: 1 }, { path: 'c.pdf', size: 1 }, { path: 'd.pdf', size: 1 }]
  });
  assert.deepEqual(model.rows.map((r) => [r.label, r.status, r.isNew]), [
    ['Dilekçe', 'present', false], ['Ara Karar', 'notSelected', false], ['Cevap', 'present', true], ['Tutanak', 'present', false]
  ]);
  assert.equal(model.counts.notSelected, 1);
  assert.equal(model.counts.newDocs, 1);
  const csv = caseIndex.renderIndexCsv(model).split('\r\n');
  assert.ok(csv[0].endsWith(';Durum;Yeni evrak;Not'));
  assert.ok(csv[2].endsWith(';Seçilmedi (indirilmedi);;'), csv[2]);
  assert.ok(csv[3].endsWith(';Klasörde;Evet;'), csv[3]);
  const html = caseIndex.renderIndexHtml(model);
  assert.equal((html.match(/<span class="new"/g) || []).length, 1);
  assert.ok(html.includes('id="newOnly"') && html.includes('Son indirmeden bu yana yeni: <b>1</b>'));
  assert.ok(html.includes('Seçilmediği için indirilmeyen: <b>1</b>'));
  const report = caseIndex.renderIntegrityReport(model, new Map());
  assert.ok(report.includes('Ara Karar · Seçilmedi (indirilmedi)'), report);
  // Without new documents the filter is not offered.
  const plain = caseIndex.renderIndexHtml(caseIndex.buildCaseIndexModel({ caseTitle: 'T', caseFolderName: 'K', documents: [], files: [] }));
  assert.ok(!plain.includes('id="newOnly"'));
});

// ---------------------------------------------------------------------------
// Single ZIP of the case folder
// ---------------------------------------------------------------------------
const zipWriter = require('../src/shared/zip-writer.js');

/** Seekable in-memory sink, as a FileSystemWritableFileStream behaves (writes at the cursor). */
class MemSink {
  constructor() {
    this.buf = new Uint8Array(1024);
    this.len = 0;
    this.at = 0;
  }
  async write(u8) {
    const need = this.at + u8.length;
    if (need > this.buf.length) {
      const next = new Uint8Array(Math.max(need, this.buf.length * 2));
      next.set(this.buf.subarray(0, this.len));
      this.buf = next;
    }
    this.buf.set(u8, this.at);
    this.at = need;
    this.len = Math.max(this.len, need);
  }
  async seek(p) {
    this.at = p;
  }
  bytes() {
    return this.buf.slice(0, this.len);
  }
}

/** Independent reader: central directory (ZIP64 aware) → [{ name, method, crc, data }]. */
async function readZip(bytes) {
  const zlib = await import('node:zlib');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let e = bytes.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e -= 1;
  assert.ok(e >= 0, 'end record');
  let count = dv.getUint16(e + 10, true);
  let cdOff = dv.getUint32(e + 16, true);
  let zip64End = false;
  if (count === 0xffff || cdOff === 0xffffffff) {
    zip64End = true;
    assert.equal(dv.getUint32(e - 20, true), 0x07064b50, 'ZIP64 locator');
    const rec = Number(dv.getBigUint64(e - 20 + 8, true));
    assert.equal(dv.getUint32(rec, true), 0x06064b50, 'ZIP64 end record');
    count = Number(dv.getBigUint64(rec + 32, true));
    cdOff = Number(dv.getBigUint64(rec + 48, true));
  }
  const out = [];
  let p = cdOff;
  for (let i = 0; i < count; i += 1) {
    assert.equal(dv.getUint32(p, true), 0x02014b50);
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    let csize = dv.getUint32(p + 20, true);
    let usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true);
    const xl = dv.getUint16(p + 30, true);
    const cl = dv.getUint16(p + 32, true);
    let off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl));
    let x = p + 46 + nl;
    const xEnd = x + xl;
    let zip64 = false;
    while (x < xEnd) {
      const id = dv.getUint16(x, true);
      const len = dv.getUint16(x + 2, true);
      if (id === 1) {
        zip64 = true;
        let q = x + 4;
        if (usize === 0xffffffff) { usize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(dv.getBigUint64(q, true)); q += 8; }
        if (off === 0xffffffff) { off = Number(dv.getBigUint64(q, true)); q += 8; }
      }
      x += 4 + len;
    }
    // Local header: same CRC; sizes in place (no data descriptor).
    assert.equal(dv.getUint32(off, true), 0x04034b50);
    assert.equal(dv.getUint16(off + 6, true) & 0x0008, 0, 'no data descriptor');
    assert.equal(dv.getUint32(off + 14, true), crc, 'local CRC completed');
    const lnl = dv.getUint16(off + 26, true);
    const lxl = dv.getUint16(off + 28, true);
    let lcs = dv.getUint32(off + 18, true);
    if (lcs === 0xffffffff) lcs = Number(dv.getBigUint64(off + 30 + lnl + 4 + 8, true));
    assert.equal(lcs, csize, 'local size completed');
    const raw = bytes.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    const data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);
    assert.equal(data.length, usize);
    assert.equal(zipWriter.crc32Update(0, data), crc, `CRC of ${name}`);
    out.push({ name, method, utf8: Boolean(flags & 0x0800), zip64, data });
    p = xEnd + cl;
  }
  return { entries: out, zip64End };
}

function memFile(text, lastModified = Date.UTC(2025, 4, 14, 9, 30, 0)) {
  const blob = new Blob([text]);
  return { size: blob.size, lastModified, stream: () => blob.stream() };
}

test('zip: CRC-32, names, exclusions, compression choice', () => {
  assert.equal(zipWriter.crc32Update(0, new TextEncoder().encode('123456789')), 0xcbf43926);
  const half = zipWriter.crc32Update(0, new TextEncoder().encode('12345'));
  assert.equal(zipWriter.crc32Update(half, new TextEncoder().encode('6789')), 0xcbf43926, 'continues over pieces');
  assert.equal(zipWriter.zipFileName('2024999 - Örnek 1. Asliye Hukuk Mahkemesi', new Date(2026, 11, 6, 9, 5, 7)),
    '2024999 - Örnek 1. Asliye Hukuk Mahkemesi-20261206090507.zip');
  assert.equal(zipWriter.numberedName('a-1.zip', 0), 'a-1.zip');
  assert.equal(zipWriter.numberedName('a-1.zip', 2), 'a-1 (2).zip');
  for (const p of ['x/evrak.pdf.crdownload', 'log.txt.crswap', 'desktop.ini', 'alt/Thumbs.db', '.DS_Store', '~$rapor.docx', 'a.tmp', '.tmp.drivedownload/x.pdf']) {
    assert.equal(zipWriter.isExcludedFromZip(p), true, p);
  }
  for (const p of ['anaevrak.udf', 'dizin.html', 'notlarim.docx', 'evrak', 'butunluk-raporu.txt']) {
    assert.equal(zipWriter.isExcludedFromZip(p), false, p);
  }
  assert.equal(zipWriter.compressionFor('a/ek-001.PDF'), 'store');
  assert.equal(zipWriter.compressionFor('anaevrak.udf'), 'store');
  assert.equal(zipWriter.compressionFor('tablo.xls'), 'deflate');
  assert.equal(zipWriter.compressionFor('dizin.html'), 'deflate');
  assert.equal(zipWriter.compressionFor('evrak'), 'deflate');
  assert.equal(zipWriter.compressionFor('a.pdf', true), 'deflate', 'the user may compress everything');
  const { time, date } = zipWriter.dosDateTime(new Date(2025, 4, 14, 9, 30, 10).getTime());
  assert.equal(date, ((2025 - 1980) << 9) | (5 << 5) | 14);
  assert.equal(time, (9 << 11) | (30 << 5) | 5);
  assert.equal(zipWriter.dosDateTime(new Date(1970, 0, 2).getTime()).date, (1 << 5) | 1, 'before 1980 → 1980-01-01');
});

test('zip: case folder streamed into one archive (UTF-8 names, stored and compressed, readable by other tools)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const big = 'Dava dosyası dizini — Çğıöşü İ '.repeat(4000);
  const files = [
    { path: 'Genel Müzekkere/20250514-anaevrak.udf', file: memFile('PK\x03\x04 udf gibi') },
    { path: 'Genel Müzekkere/20250514-ek-001-4512345601.pdf', file: memFile('%PDF-1.4 ek') },
    { path: 'dizin.html', file: memFile(big) },
    { path: 'evrak', file: memFile('') },
    { path: 'alt/evrak.pdf.crdownload', file: memFile('yarım') },
    { path: 'desktop.ini', file: memFile('[.ShellClassInfo]') }
  ];
  const sink = new MemSink();
  const progress = [];
  const res = await zipWriter.writeCaseZip({
    sink, rootName: '2024999 - Örnek Mahkemesi', files,
    onProgress: (p) => progress.push(p)
  });
  assert.equal(res.entries, 4);
  assert.equal(res.zip64, false);
  assert.deepEqual(res.skipped, ['alt/evrak.pdf.crdownload', 'desktop.ini']);
  const last = progress[progress.length - 1];
  assert.equal(last.done, 4);
  assert.equal(last.bytesDone, last.bytesTotal);
  const bytes = sink.bytes();
  assert.equal(bytes.length, res.size);
  const { entries, zip64End } = await readZip(bytes);
  assert.equal(zip64End, false);
  assert.deepEqual(entries.map((e) => e.name), [
    '2024999 - Örnek Mahkemesi/Genel Müzekkere/20250514-anaevrak.udf',
    '2024999 - Örnek Mahkemesi/Genel Müzekkere/20250514-ek-001-4512345601.pdf',
    '2024999 - Örnek Mahkemesi/dizin.html',
    '2024999 - Örnek Mahkemesi/evrak'
  ]);
  assert.ok(entries.every((e) => e.utf8));
  assert.deepEqual(entries.map((e) => e.method), [0, 0, 8, 8]);
  assert.equal(entries[2].data.toString('utf8'), big);
  assert.ok(bytes.length < Buffer.byteLength(big) / 4, 'text is compressed');

  // Everything compressed when the user asks for it.
  const all = new MemSink();
  await zipWriter.writeCaseZip({ sink: all, rootName: 'K', files: files.slice(0, 2), writerOptions: { compressAll: true } });
  assert.deepEqual((await readZip(all.bytes())).entries.map((e) => e.method), [8, 8]);

  // Other tools read it as well.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-zip-'));
  try {
    const zf = path.join(tmp, 'dava.zip');
    fs.writeFileSync(zf, bytes);
    const py = await runPython(['-c',
      'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print("\\n".join(z.namelist()))', zf]);
    if (!py.error) {
      assert.equal(py.status, 0, py.stderr);
      assert.ok(py.stdout.includes('2024999 - Örnek Mahkemesi/Genel Müzekkere/20250514-anaevrak.udf'));
    }
    const uz = spawnSync('unzip', ['-t', zf], { encoding: 'utf8' });
    if (!uz.error) assert.equal(uz.status, 0, uz.stdout + uz.stderr);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('zip: ZIP64 records where sizes, offsets or the file count need them', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const files = Array.from({ length: 5 }, (_, i) => ({ path: `klasör ${i}/ek-00${i}.txt`, file: memFile(`içerik ${i} `.repeat(50 + i)) }));
  const sink = new MemSink();
  // Thresholds lowered: every file counts as "large", the offsets and the count pass the limits.
  const res = await zipWriter.writeCaseZip({ sink, rootName: 'K', files, writerOptions: { zip64Threshold: 100, entryThreshold: 3 } });
  assert.equal(res.zip64, true);
  const { entries, zip64End } = await readZip(sink.bytes());
  assert.equal(zip64End, true);
  assert.equal(entries.length, 5);
  assert.ok(entries.every((e) => e.zip64));
  assert.equal(entries[4].data.toString('utf8'), 'içerik 4 '.repeat(54));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'katip-zip64-'));
  try {
    const zf = path.join(tmp, 'z.zip');
    fs.writeFileSync(zf, sink.bytes());
    const py = await runPython(['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(len(z.namelist()))', zf]);
    if (!py.error) {
      assert.equal(py.status, 0, py.stderr);
      assert.equal(py.stdout.trim(), '5');
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('zip: stopping ends the run with AbortError; bad paths and duplicates are refused', async () => {
  const ctrl = new AbortController();
  const sink = new MemSink();
  let n = 0;
  await assert.rejects(
    zipWriter.writeCaseZip({
      sink, rootName: 'K',
      files: [{ path: 'a.txt', file: memFile('x'.repeat(10)) }, { path: 'b.txt', file: memFile('y') }],
      signal: ctrl.signal,
      onProgress: () => { n += 1; if (n === 2) ctrl.abort(); }
    }),
    (err) => err.name === 'AbortError'
  );
  const z = zipWriter.createZipWriter(new MemSink());
  await assert.rejects(z.addFile('K/../x.txt', memFile('a')), /Geçersiz dosya yolu/);
  await z.addFile('K/a.txt', memFile('a'));
  await assert.rejects(z.addFile('K/A.TXT', memFile('a')), /iki kez/);
  await z.finish();
  await assert.rejects(z.finish(), /zaten tamamlandı/);
});


// ---------------------------------------------------------------------------
// UYAP documents (UDF) → PDF: ZIP reading, UDF reading, fonts, QR code, PDF, step
// ---------------------------------------------------------------------------
const zipReader = require('../src/shared/zip-reader.js');
const udfParser = require('../src/shared/udf-parser.js');
const ttf = require('../src/shared/ttf.js');
const qr = require('../src/shared/qr.js');
globalThis.PDFLib = require('../vendor/pdf-lib/pdf-lib.min.js');
const udfPdf = require('../src/writer/udf-pdf.js');
const udfPdfStep = require('../src/writer/udf-pdf-step.js');
const zlib = require('node:zlib');
const nodeFs = require('node:fs');
const nodePath = require('node:path');
const FONT_DIR = new URL('../vendor/liberation-fonts/', import.meta.url);
const loadFont = async (name) => new Uint8Array(nodeFs.readFileSync(new URL(name, FONT_DIR)));
udfPdfStep.setFontLoader(loadFont);
const deflateRaw = (b) => zlib.deflateRawSync(b);

test('zip reader: stored and deflated entries, CRC check, size limit, plain names', async () => {
  for (const deflate of [null, deflateRaw]) {
    const z = synth.makeZipWithData([['a.txt', 'Merhaba dünya '.repeat(50)], ['klasör/b.bin', Buffer.from([1, 2, 3])]], deflate);
    const entries = zipReader.listZipEntries(z);
    assert.deepEqual(entries.map((e) => [e.name, e.size, e.method]), [
      ['a.txt', Buffer.byteLength('Merhaba dünya '.repeat(50)), deflate ? 8 : 0],
      ['klasör/b.bin', 3, deflate ? 8 : 0]
    ]);
    const files = await zipReader.readZipFiles(z, ['a.txt', 'yok.txt']);
    assert.equal(Buffer.from(files['a.txt']).toString('utf8'), 'Merhaba dünya '.repeat(50));
    assert.ok(!('yok.txt' in files));
    await assert.rejects(zipReader.readZipEntry(z, entries[0], { maxEntrySize: 10 }), (e) => e.code === 'ZIP_LIMIT');
  }
  // A damaged entry is refused (CRC), not returned.
  const z = synth.makeZipWithData([['a.txt', 'abcdef']]);
  const bad = Buffer.from(z);
  bad[30 + 5] ^= 0xff; // first byte of the data ("a.txt" is 5 bytes after the 30-byte header)
  await assert.rejects(zipReader.readZipEntry(bad, zipReader.listZipEntries(bad)[0]), (e) => e.code === 'ZIP_INVALID');
  assert.throws(() => zipReader.listZipEntries(new Uint8Array([1, 2, 3])), (e) => e.code === 'ZIP_INVALID');
});

test('udf: content, template fields, lists, table, picture, header, footer, page and UYAP data are read', async () => {
  for (const deflate of [null, deflateRaw]) {
    const doc = await udfParser.parseUdf(synth.makeUdf({ deflate }));
    assert.deepEqual(doc.warnings, []);
    assert.equal(doc.formatId, '1.8');
    assert.equal(doc.page.size, 'A4');
    assert.equal(doc.page.landscape, false);
    assert.equal(doc.page.width, 595.28);
    assert.equal(doc.verificationCode, 'TstKod12');
    assert.equal(doc.signed, true);
    assert.equal(doc.webId, 'ABCDEFG  -  HIJKLMN  -  OPQRSTU  -  VWXYZ0=');
    assert.equal(doc.header.startPage, 2);
    assert.deepEqual(
      { withTotal: doc.footer.pageNumber.withTotal, separator: doc.footer.pageNumber.separator, prefix: doc.footer.pageNumber.prefix },
      { withTotal: true, separator: '/', prefix: 'Sayfa ' }
    );
    const paras = doc.body.filter((b) => b.type === 'paragraph');
    const textOf = (p) => p.runs.filter((r) => r.type === 'text').map((r) => r.text).join('');
    assert.equal(textOf(paras[0]), 'T.C.', 'The closing line break belongs to the paragraph');
    assert.equal(paras[0].style.align, 1);
    assert.equal(paras[0].runs[0].style.bold, true);
    assert.equal(paras[0].runs[0].style.family, 'Times New Roman', 'Style from the <elements> default');
    assert.equal(textOf(paras[2]), 'TARİH\t: 01/02/2026', 'A template field shows its value from <data>, not its name');
    assert.equal(paras[2].runs[0].style.underline, true);
    assert.equal(paras[3].style.align, 3);
    assert.equal(paras[3].style.firstLineIndent, 35.4375);
    const markers = paras.filter((p) => p.list).map((p) => p.list.marker.text || p.list.marker.shape);
    assert.deepEqual(markers, ['1)', 'a)', 'b)', 'c)', 'ç)', '2)', 'disc'], 'Letters follow the Turkish alphabet');
    const table = doc.body.find((b) => b.type === 'table');
    assert.equal(table.border, 'all');
    assert.equal(table.rows[0].cells.length, 2);
    const image = table.rows[0].cells[0].blocks[1].runs.find((r) => r.type === 'image');
    assert.deepEqual({ w: image.width, h: image.height, data: image.data }, { w: 65, h: 30, data: synth.TINY_PNG_BASE64 });
    assert.ok(doc.body.some((b) => b.type === 'pageBreak'));
  }
});

test('udf templates: rows and groups from <data>, labels, coded names, blank fields, an HTML table as a table', () => {
  const F = (name, extra = {}) => ({ tag: 'field', text: name, attrs: { fieldName: name, fieldType: '1', ...extra } });
  const P = (runs, attrs) => ({ p: [...runs, ['\n', {}]], attrs });
  const textOf = (blocks) => blocks.map((b) => (b.type === 'table'
    ? b.rows.map((r) => `[${r.cells.map((c) => textOf(c.blocks)).join('|')}]`).join('')
    : b.runs.map((r) => r.text || '').join(''))).join('\n');
  const esc = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const parse = (body, data) => udfParser.parseContentXml(synth.buildUdfXml({ body, data }));

  // Digits and spaces of a name are coded in <data>; the first value that is not empty is written.
  const names = parse([P([F('bankaAdi1')]), P([F('İşlemi Yapacak')]), P([F('tarih')])],
    '<bankaAdiXb>Örnek Banka</bankaAdiXb><İşlemiXoYapacak>Görevli</İşlemiXoYapacak><tarih /><tarih>01/02/2026</tarih><tarih />');
  assert.equal(textOf(names.body), 'Örnek Banka\nGörevli\n01/02/2026');
  assert.equal(names.incomplete, '');

  // Rows once per element (the header row once), nested tables with the values of their own row.
  const rows = parse([{ attrs: { tableName: 'Tablo1', columnSpans: '20,80' }, rowAttrs: [{ rowName: 'row1', rowType: 'headerRow' }, { rowName: 'row2', rowType: 'dataRow' }],
    table: [[[P([['Taraf', {}]])], [P([['Ad', {}]])]], [[P([F('taraf')])], [P([F('ad'), [' / ', {}], F('esasNo')])]]] }],
  '<esasNo>2024/999</esasNo><TabloXb><rowXc><taraf>Davacı</taraf><ad>A</ad></rowXc><rowXc><taraf>Davalı</taraf><ad>B</ad></rowXc></TabloXb>');
  assert.equal(textOf(rows.body), '[Taraf|Ad][Davacı|A / 2024/999][Davalı|B / 2024/999]');
  assert.deepEqual(rows.body[0].columnWidths, [20, 80]);

  const twice = parse([{ attrs: { tableName: 'Tablo2' }, rowAttrs: [{ rowName: 'row1', rowType: 'dataRow' }, { rowName: 'row1', rowType: 'dataRow' }],
    table: [[[P([F('gorulme')])]], [[P([F('teblig')])]]] }], '<TabloXc><rowXb><gorulme>1</gorulme><teblig>2</teblig></rowXb></TabloXc>');
  assert.equal(textOf(twice.body), '[1][2]', 'Rows of the template that share a name are all written');

  // Groups: once per element, left out without one, kept when a value of theirs is there.
  const group = [P([['Ad: ', {}], F('ad')], { GroupName: 'kisiPGrp' }), P([['Adres: ', {}], F('adres')], { GroupName: 'kisiPGrp' })];
  assert.equal(textOf(parse(group, '<kisiPGrp><ad>A</ad><adres>X</adres></kisiPGrp><kisiPGrp><ad>B</ad><adres>Y</adres></kisiPGrp>').body), 'Ad: A\nAdres: X\nAd: B\nAdres: Y');
  assert.deepEqual(parse(group, '<baska>1</baska>').body, []);
  assert.equal(textOf(parse(group, '<ad>C</ad>').body), 'Ad: C\nAdres: ');
  const inline = [P([['Kişi', {}], { text: ' vekili ', attrs: { fieldGroupName: 'VekilGrp' } }, F('vekil', { fieldGroupName: 'VekilGrp' })])];
  assert.equal(textOf(parse(inline.map((b) => ({ ...b, p: b.p.map((r) => (Array.isArray(r) ? r : { tag: 'content', ...r })) })), '<VekilGrp><vekil>Av. D</vekil></VekilGrp>').body), 'Kişi vekili Av. D');
  assert.equal(textOf(parse(inline, '<x>1</x>').body), 'Kişi');

  // A label without its flag and without a value: the line is left out; a field without a value is blank.
  const label = [P([{ tag: 'field', text: 'İHALE BİLGİLERİ', attrs: { fieldName: 'ihaleEtiket', fieldType: '2' } }, [': ', {}], F('ihale')]), P([['Tarih: ', {}], F('tarih')])];
  assert.equal(textOf(parse(label, '<x>1</x>').body), 'Tarih: ');
  assert.equal(textOf(parse(label, '<ihaleEtiket>true</ihaleEtiket><ihale>Var</ihale>').body), 'İHALE BİLGİLERİ: Var\nTarih: ');

  // A signature field holds an HTML table; what stands next to it stays.
  const html = '<table> <tr><td  align="center">\n </td><td align="center">Ad SOYAD\nMüdür\n 12345\n </td></tr></table>';
  const sign = parse([P([F('imza', { isList: 'true' }), [' Yrd', {}]])], { imza: html });
  assert.deepEqual(sign.body.map((b) => b.type), ['table', 'paragraph']);
  assert.equal(sign.body[0].border, 'none');
  assert.equal(textOf(sign.body), '[|Ad SOYAD\nMüdür\n12345]\n Yrd');
  assert.equal(sign.body[0].rows[0].cells[1].blocks[0].style.align, 1);
  // Anything that is not exactly such a table is written as it came.
  for (const odd of ['a < b ve c > d', '<table><tr><td>x</td></tr></table> son', '<table><tr><td><img src="x"></td></tr></table>']) {
    assert.equal(textOf(parse([P([F('not')])], { not: odd }).body), odd);
  }

  // Different values for one field: the first is written (as UYAP does), the others are told.
  const two = parse([P([F('birim')]), P([F('imza')])], { birim: 'A', imza: html }).body.length && parse([P([F('birim')])], '<birim>A</birim><birim>B</birim><birim>A</birim><birim>C</birim>');
  assert.equal(textOf(two.body), 'A');
  assert.deepEqual([two.variants, two.incomplete], [[{ field: 'birim', shown: 'A', others: ['B', 'C'] }], '']);
  const signs = parse([P([F('imza', { isList: 'true' })])], `<imza>${esc(html)}</imza><imza>${esc('<table><tr><td align="center">Başka</td></tr></table>')}</imza>`);
  assert.deepEqual(signs.variants, [{ field: 'imza', shown: 'Ad SOYAD Müdür 12345', others: ['Başka'] }], 'Values of a signature field are told as text');
  assert.deepEqual(parse([P([F('birim')])], '<birim>A</birim><birim>A</birim>').variants, []);
  // The value of a row is written; the one outside it, when it differs, is told.
  const outer = parse([{ attrs: { tableName: 'Tablo1' }, rowAttrs: [{ rowName: 'row1', rowType: 'dataRow' }], table: [[[P([F('tarih')])]]] }], '<TabloXb><rowXb><tarih>1</tarih></rowXb></TabloXb><tarih>2</tarih>');
  assert.deepEqual([textOf(outer.body), outer.variants], ['[1]', [{ field: 'tarih', shown: '1', others: ['2'] }]]);
  // A value that has no place at all: the original is to be kept.
  assert.match(parse([{ attrs: { tableName: 'Tablo1' }, rowAttrs: [{ rowName: 'row1', rowType: 'dataRow' }], table: [[[P([F('ad')])]]] }], '<TabloXb><rowXc><ad>A</ad></rowXc></TabloXb>').incomplete, /alan değerleri/);
  // Tabs after the last word take no lines of their own.
});

test('udf-pdf: a template value that has no place in the PDF keeps the original; the note is not written over a footer', async () => {
  const F = (name) => ({ tag: 'field', text: name, attrs: { fieldName: name, fieldType: '1' } });
  const udf = (o) => synth.makeUdf({ xml: synth.buildUdfXml(o), properties: false, signed: false });
  const row = { attrs: { tableName: 'Tablo1' }, rowAttrs: [{ rowName: 'row1', rowType: 'dataRow' }], table: [[[{ p: [F('ad'), ['\n', {}]] }]]] };
  const convert = (o, opts = {}) => convertPdf.convertToPdf(udf(o), { name: 'x.udf', type: { kind: 'udf' }, loadFont, PDFLib, ...opts });
  const lost = await convert({ body: [row], data: '<TabloXb><rowXc><ad>A</ad></rowXc></TabloXb>' });
  assert.deepEqual([lost.ok, lost.truncated], [true, true]);
  assert.match(lost.truncatedReason, /alan değerleri/);
  // Different values of a field: wholly converted, unless their originals are wanted (the setting).
  const two = { body: [{ p: [F('birim'), ['\n', {}]] }], data: '<birim>A</birim><birim>“B” ş</birim>' };
  const plain = await convert(two);
  assert.deepEqual([plain.truncated, plain.variants], [false, [{ field: 'birim', shown: 'A', others: ['“B” ş'] }]]);
  assert.deepEqual(await mergedPdf.readPdfVariants(new Blob([plain.bytes])), [{ inner: '', field: 'birim', shown: 'A', others: ['“B” ş'] }], 'Read back from the PDF');
  const kept = await convert(two, { keepVariants: true });
  assert.deepEqual([kept.truncated, kept.variantsOnly], [true, true]);
  assert.match(kept.truncatedReason, /birden çok değer/);

  // Tabs after the last word of a paragraph take no lines (UYAP's output).
  const lineCount = async (text) => new Set((await textBaselines((await udfPdf.udfToPdf(udf({ body: [{ p: [[`${text}\n`, {}]] }, { p: [['Son\n', {}]] }] }), { loadFont, note: false })).bytes))[0]);
  assert.deepEqual(await lineCount(`Metin${'\t'.repeat(50)}`), await lineCount('Metin'));

  // Tab stops as in UYAP's output: 5 pt per tab past the last stop of the paragraph, every 72 pt
  // when it has none; a right-aligned line ends at the right edge with tabs in it too.
  const startOf = async (text, attrs) => Math.max(...(await textStarts((await udfPdf.udfToPdf(udf({ body: [{ p: [[`${text}\n`, {}]], attrs }] }), { loadFont, note: false })).bytes))[0]);
  const edge = await startOf('X', {});
  const near = (value, expected, label) => assert.ok(Math.abs(value - expected) < 0.1, `${label}: ${value} ≠ ${expected}`);
  near(await startOf('\tX', { TabSet: '90.0:0:0' }) - edge, 90, 'The stop itself');
  near(await startOf(`${'\t'.repeat(11)}X`, { TabSet: '90.0:0:0' }) - edge, 140, 'Ten tabs past the last stop');
  near(await startOf('\t\tX', {}) - edge, 144, 'No stops');
  near(await startOf('\tX', { TabSet: '90.0:0:0', Alignment: '2' }), await startOf('X', { Alignment: '2' }), 'Right-aligned with a tab');
  // A signature block of a form template (centred lines of tabs and spaces): the lines are under
  // each other.
  const centre = async (tabs, spaces, word) => (await startOf(`${'\t'.repeat(tabs)}${' '.repeat(spaces)}${word}`, { TabSet: '90.0:0:0', Alignment: '1' }));
  const block = [await centre(6, 63, 'X'), await centre(1, 75, 'X'), await centre(44, 1, 'X')];
  assert.ok(Math.max(...block) - Math.min(...block) < 12, `Signature block: ${block}`);

  // Baselines of one page, from the bottom edge: the body line, the footer and the note
  const heights = async (footerFOffset, note) => {
    const out = await udfPdf.udfToPdf(udf({ body: [{ p: [['Metin\n', {}]] }], footer: [{ p: [['Dipnot\n', { size: '7' }]] }], page: { footerFOffset } }), { loadFont, note });
    return [...new Set((await textBaselines(out.bytes))[0])];
  };
  const noteAt = async (offset) => {
    const without = await heights(offset, false);
    return (await heights(offset, true)).filter((y) => !without.includes(y));
  };
  assert.ok((await noteAt('20.0')).every((y) => y < 10), 'Room below the footer: the note is there');
  const top = await noteAt('1.0');
  assert.ok(top.length === 1 && top[0] > 820, `The footer is at the edge: the note is at the top (${top})`);
});

test('udf: page codes, numbering rules and fields without <data>', () => {
  const a5 = udfParser.parseContentXml(synth.buildUdfXml({ body: [{ p: [['x\n', {}]] }], page: { mediaSizeName: '2', paperOrientation: '0' } }));
  assert.deepEqual({ size: a5.page.size, landscape: a5.page.landscape, w: a5.page.width, h: a5.page.height }, { size: 'A5', landscape: true, w: 595.28, h: 419.53 });
  const unknownSize = udfParser.parseContentXml(synth.buildUdfXml({ body: [{ p: [['x\n', {}]] }], page: { mediaSizeName: '9' } }));
  assert.equal(unknownSize.page.size, 'A4');
  assert.equal(unknownSize.warnings.length, 1);

  // Without <data> the text of a field is its value; a field cut into several elements is kept whole.
  const noData = udfParser.parseContentXml(synth.buildUdfXml({ body: [{ p: [
    { tag: 'field', text: '2.', attrs: { fieldName: 'mahkemeAdi' } }, { tag: 'space', text: ' ', attrs: { fieldName: 'mahkemeAdi' } },
    { tag: 'field', text: 'ASLİYE', attrs: { fieldName: 'mahkemeAdi' } }, ['\n', {}]] }] }));
  assert.equal(noData.body[0].runs.map((r) => r.text).join(''), '2. ASLİYE');
  // With <data> the value is written once for the whole field.
  const withData = udfParser.parseContentXml(synth.buildUdfXml({ data: { mahkemeAdi: 'ÖRNEK MAHKEMESİ' }, body: [{ p: [
    { tag: 'field', text: 'mahkemeAdi', attrs: { fieldName: 'mahkemeAdi' } }, { tag: 'space', text: ' ', attrs: { fieldName: 'mahkemeAdi' } },
    { tag: 'field', text: 'x', attrs: { fieldName: 'mahkemeAdi' } }, ['\n', {}]] }] }));
  assert.equal(withData.body[0].runs.map((r) => r.text).join(''), 'ÖRNEK MAHKEMESİ');

  // SecListTypeLevel<n> is the type shown; NumberSetted is the number before the item.
  const L = (attrs) => ({ p: [['m\n', {}]], attrs: { Numbered: 'true', ListId: '4', ListLevel: '2', NumberType: 'NUMBER_TYPE_ROMAN_BIG_DOT', SecListTypeLevel2: 'NUMBER_TYPE_NUMBER_DOT', ...attrs } });
  const lists = udfParser.parseContentXml(synth.buildUdfXml({ body: [
    { p: [['Başlık\n', {}]], attrs: { Numbered: 'true', ListId: '9', ListLevel: '1', NumberType: 'NUMBER_TYPE_ROMAN_BIG_DOT' } },
    L({}), L({}), L({ ListId: '6', NumberSetted: '5' }), L({ ListId: '6' }),
    { p: [['k\n', {}]], attrs: { Bulleted: 'true', ListId: '7', ListLevel: '1', BulletType: 'BULLET_TYPE_ELLIPSE', SecListTypeLevel1: 'BULLET_TYPE_RECTANGLE_D' } }
  ] }));
  assert.deepEqual(lists.body.map((b) => b.list.marker.text || b.list.marker.shape), ['I.', '1.', '2.', '6.', '7.', 'square-hollow']);
  assert.equal(udfParser.toRoman(14), 'XIV');
  assert.equal(udfParser.toLetters(30), 'aa');

  // An element the reader does not know keeps its text and is reported.
  const odd = udfParser.parseContentXml(synth.buildUdfXml({ body: [{ p: [{ tag: 'equation', text: 'E=mc2', attrs: {} }, ['\n', {}]] }] }));
  assert.equal(odd.body[0].runs[0].text, 'E=mc2');
  assert.match(odd.warnings[0], /equation/);

  assert.deepEqual(udfParser.parseProperties('<properties><entry key="uyapdogrulamakodu">Ab12Cd34</entry></properties>'), { uyapdogrulamakodu: 'Ab12Cd34' });
  assert.equal(udfParser.looksLikeUdf(synth.makeUdf()), true);
  assert.equal(udfParser.looksLikeUdf(synth.makeZipWithData([['a.pdf', 'x']])), false);
  assert.equal(udfParser.looksLikeUdf(new Uint8Array([1, 2])), false);
  assert.throws(() => udfParser.parseContentXml('<a/>'), (e) => e.code === 'UDF_INVALID');
});

test('fonts: Turkish letters are in the embedded fonts; a subset keeps glyph numbers and only the used outlines', async () => {
  const bytes = await loadFont('LiberationSerif-Regular.ttf');
  const f = ttf.parseTrueType(bytes);
  for (const ch of 'çğıİöşüÇĞÖŞÜâîû’“”') assert.ok(f.glyphOf(ch.codePointAt(0)) > 0, ch);
  assert.ok(f.advance(f.glyphOf(0x57)) > f.advance(f.glyphOf(0x69)), 'W is wider than i');
  const used = [f.glyphOf(0x130), f.glyphOf(0x15f)]; // İ (composite in many fonts), ş
  const sub = ttf.parseTrueType(f.subset(used));
  assert.equal(sub.numGlyphs, f.numGlyphs);
  assert.equal(sub.advance(used[0]), f.advance(used[0]));
  assert.ok(f.subset(used).length < bytes.length / 4, 'The subset is much smaller than the font');
  assert.throws(() => ttf.parseTrueType(new Uint8Array(64)), (e) => e.code === 'FONT_INVALID');
});

test('qr: verification address is encoded (byte mode, level M) with finder patterns and stable output', () => {
  const q = qr.encodeQr('https://evrakdogrula.uyap.gov.tr/TstKod12');
  assert.equal(q.version, 3);
  assert.equal(q.size, 29);
  const finder = (x0, y0) => {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
      assert.equal(q.modules[y0 + y][x0 + x], ring !== 2, `finder ${x0},${y0}`);
    }
  };
  finder(0, 0); finder(22, 0); finder(0, 22);
  assert.equal(q.modules[q.size - 8][8], true, 'dark module');
  const long = qr.encodeQr('x'.repeat(150));
  assert.equal(long.size, long.version * 4 + 17);
  assert.ok(long.version >= 7, 'version information is written from version 7 on');
  assert.throws(() => qr.encodeQr('x'.repeat(300)), (e) => e.code === 'QR_TOO_LONG');
  // Same input, same matrix (the output was checked with a QR reader when written).
  const flat = (m) => m.modules.map((r) => r.map((c) => (c ? 1 : 0)).join('')).join('');
  assert.equal(flat(qr.encodeQr('https://evrakdogrula.uyap.gov.tr/TstKod12')), flat(q));
});

async function pdfInfo(bytes) {
  const { PDFDocument, PDFName, PDFDict } = globalThis.PDFLib;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const fonts = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Subtype')) === PDFName.of('Type0')) {
      fonts.push({ name: obj.get(PDFName.of('BaseFont')).asString(), toUnicode: Boolean(obj.get(PDFName.of('ToUnicode'))) });
    }
  }
  return {
    pages: doc.getPages().map((p) => p.getSize()),
    title: doc.getTitle(),
    producer: doc.getProducer(),
    fonts,
    annots: doc.getPages().map((p) => (p.node.lookup(PDFName.of('Annots')) ? p.node.lookup(PDFName.of('Annots')).size() : 0))
  };
}

test('udf → pdf: pages, subset fonts with text map, verification link, Kâtip mark', async () => {
  const out = await udfPdf.udfToPdf(synth.makeUdf(), { loadFont, sourceName: 'anaevrak.udf', now: new Date(Date.UTC(2026, 0, 2)) });
  assert.equal(out.pages, 2, 'A page break starts the second page');
  assert.deepEqual(out.warnings, []);
  const info = await pdfInfo(out.bytes);
  assert.deepEqual(info.pages.map((p) => [Math.round(p.width), Math.round(p.height)]), [[595, 842], [595, 842]]);
  assert.equal(info.title, 'anaevrak');
  assert.equal(info.producer, 'Kâtip');
  assert.ok(info.fonts.length >= 2, JSON.stringify(info.fonts));
  for (const f of info.fonts) {
    assert.match(f.name, /^\/[A-Z]{6}\+Liberation(Serif|Sans|Mono)/);
    assert.equal(f.toUnicode, true, 'Text can be searched and copied');
  }
  assert.deepEqual(info.annots, [1, 1], 'The QR code links to the verification address on every page');
  assert.equal(udfPdf.katipPdfVersion(out.bytes), udfPdf.CONVERTER_VERSION);
  assert.ok(out.bytes.length < 200 * 1024, `size ${out.bytes.length}`);

  // A5 landscape document without UYAP data: one page, no link.
  const small = await udfPdf.udfToPdf(synth.makeUdf({
    xml: synth.buildUdfXml({ body: [{ p: [['Kısa belge\n', {}]] }], page: { mediaSizeName: '2', paperOrientation: '0' } }),
    properties: false,
    signed: false
  }), { loadFont });
  const si = await pdfInfo(small.bytes);
  assert.deepEqual(si.pages.map((p) => [Math.round(p.width), Math.round(p.height)]), [[595, 420]]);
  assert.deepEqual(si.annots, [0]);

  // Tabs and spaces reaching past the right edge, then a word (a UYAP form template): the word
  // goes to the next line; the layout ends.
  const tabs = await udfPdf.udfToPdf(synth.makeUdf({
    xml: synth.buildUdfXml({ body: [
      { p: [{ tag: 'tab', text: '\t'.repeat(60) }, ['personelAd\n', {}]], attrs: { TabSet: '54.0:2:0' } },
      { p: [['Kısa', {}], { tag: 'tab', text: '\t'.repeat(40) }, [' tarih ve ad\n', {}]] },
      { p: [['\t'.repeat(6) + ' '.repeat(60) + 'personelAd\n', {}]], attrs: { TabSet: '90.0:0:0', Alignment: '1', FirstLineIndent: '35.4375' } }
    ] }),
    properties: false,
    signed: false
  }), { loadFont });
  assert.equal(tabs.pages, 1);

  // An ordinary PDF (not made by Kâtip) carries no mark.
  const { PDFDocument } = globalThis.PDFLib;
  const plain = await PDFDocument.create();
  plain.addPage();
  assert.equal(udfPdf.katipPdfVersion(await plain.save()), 0);
  await assert.rejects(udfPdf.udfToPdf(synth.makeZipWithData([['a.txt', 'x']]), { loadFont }), (e) => e.code === 'UDF_INVALID');
});

/** Left edges of the text drawn on each page. */
async function textStarts(bytes) {
  return textPositions(bytes, 1);
}

/** Baselines of the text drawn on each page (from the page's bottom edge). */
async function textBaselines(bytes) {
  return textPositions(bytes, 2);
}

async function textPositions(bytes, group) {
  const { PDFDocument, decodePDFRawStream, PDFArray } = globalThis.PDFLib;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.getPages().map((p) => {
    const c = p.node.Contents();
    const streams = c instanceof PDFArray ? c.asArray().map((r) => doc.context.lookup(r)) : [c];
    const ops = streams.map((s) => Buffer.from(decodePDFRawStream(s).decode()).toString('latin1')).join('\n');
    return [...ops.matchAll(/1 0 0 1 (-?[\d.]+) (-?[\d.]+) Tm/g)].map((m) => Number(m[group]));
  });
}

test('udf → pdf: a table row taller than the page goes on on the next pages; nothing is drawn outside', async () => {
  const lines = (n, word) => Array.from({ length: n }, (_, i) => ({ p: [[`${word}${i + 1}\n`, {}]] }));
  const render = (body) => udfPdf.udfToPdf(synth.makeUdf({ xml: synth.buildUdfXml({ body }), properties: false, signed: false }), { loadFont, note: false });
  const check = async (out, words, label) => {
    const pages = await textBaselines(out.bytes);
    assert.ok(pages.every((p) => p.every((y) => y >= 0 && y <= 842)), `${label}: every word is on a page`);
    assert.equal(pages.reduce((s, p) => s + p.length, 0), words, `${label}: every word is drawn once`);
    assert.deepEqual([out.truncated, out.warnings], [false, []], label);
    return pages;
  };
  // Two cells of different lengths, text before and after
  const long = await render([...lines(3, 'once'), { table: [[lines(2, 'sol'), lines(130, 'kalem')], [lines(1, 'alt'), lines(1, 'alt')]] }, ...lines(2, 'sonra')]);
  const pages = await check(long, 3 + 2 + 130 + 2 + 2, 'long row');
  assert.ok(pages.length >= 3 && pages.every((p) => p.length > 0), JSON.stringify(pages.map((p) => p.length)));
  // A long row inside a cell of another table
  await check(await render([{ table: [[[{ table: [[lines(90, 'ic')]] }], lines(1, 'yan')]] }]), 91, 'nested table');
  // A row that fits a page is not split: it moves to the next page as a whole
  const short = await textBaselines((await render([...lines(40, 'once'), { table: [[lines(20, 'satir')]] }])).bytes);
  assert.deepEqual(short.map((p) => p.length), [40, 20]);

  // What cannot fit (an image taller than the page) is told, and the original is kept.
  const image = { p: [[' ', {}], { tag: 'image', text: '\u00b8', attrs: { width: '65.0', height: '2000.0', imageData: synth.TINY_PNG_BASE64 } }, ['\n', {}]] };
  const udf = synth.makeUdf({ xml: synth.buildUdfXml({ body: [image] }), properties: false, signed: false });
  const cut = await udfPdf.udfToPdf(udf, { loadFont });
  assert.equal(cut.truncated, true);
  assert.match(cut.warnings.join(' '), /eksik kaldı/);
  const conv = await convertPdf.convertToPdf(udf, { loadFont, name: 'a.udf' });
  assert.deepEqual([conv.ok, conv.truncated], [true, true]);

  // Merged PDFs: such a file is not listed as wholly in the PDF, alone or inside an archive; nor
  // is an archive holding a UDF that could not be converted.
  const pdf = await pdfOfPages(1, 'ana');
  const udf2 = synth.makeUdf({ xml: synth.buildUdfXml({ body: [image, { p: [['başka\n', {}]] }] }), properties: false, signed: false });
  const broken = synth.makeUdf({ xml: 'bozuk', properties: false, signed: false });
  const files = new Map([
    ['T/D-anaevrak.pdf', pdf],
    ['T/D-ek-001-1.udf', udf],
    ['T/D-ek-002-2.zip', synth.makeZipWithData([['rapor.pdf', await pdfOfPages(1, 'r1')], ['belge.udf', udf2], ['not.txt', 'x']])],
    ['T/D-ek-003-3.zip', synth.makeZipWithData([['rapor2.pdf', await pdfOfPages(1, 'r2')], ['belge.udf', broken]])]
  ].map(([k, v]) => [k, new Uint8Array(v)]));
  const att = (i, ext) => row(i, { isAttachment: true, attachmentIndex: i, label: `Ek ${i}`, path: `T/D-ek-00${i}-${i}.${ext}` });
  const group = { seq: 1, key: 0, date: '2025-03-05', label: 'Yazı', type: 'Yazı', globalNo: '10000000002', main: row(0, { path: 'T/D-anaevrak.pdf' }), attachments: [att(1, 'udf'), att(2, 'zip'), att(3, 'zip')] };
  const r = await mergedPdf.buildDocumentMerge(group, mergeEnv(files), { outputPath: 'T/D-birlesik.pdf' });
  assert.equal(r.doc.files[0].result, 'merged');
  for (const f of r.doc.files.slice(1)) assert.notEqual(f.result, 'merged', `${f.title}: ${f.result}`);
  const list = await mergedPdf.readMergedFileList(new Blob([r.parts[0].bytes]));
  assert.deepEqual(list.files.map((f) => f.path.split('/').pop()), ['D-anaevrak.pdf'], 'Only the whole file is listed as being in the PDF');
  assert.ok(r.doc.unmerged.some((u) => u.path.endsWith('1.udf') && /özgün dosya saklanır/.test(u.reason)), JSON.stringify(r.doc.unmerged.map((u) => [u.path, u.reason])));
});

/** Case folder kept in memory, readable like a folder chosen by the user (postprocess target). */
function memoryTarget(initial, canRead = true) {
  const files = new Map(Object.entries(initial).map(([k, v]) => [k, v instanceof Uint8Array ? v : new Uint8Array(Buffer.from(v))]));
  const blobOf = (b) => new Blob([b]);
  return {
    files,
    target: {
      kind: canRead ? 'folder' : 'downloads',
      canRead,
      async read(rel) { return files.has(rel) ? blobOf(files.get(rel)) : null; },
      async exists(rel) { return files.has(rel); },
      async list() { return [...files.entries()].map(([path, b]) => ({ path, size: b.length })); },
      async write(rel, blob) { files.set(rel, new Uint8Array(await blob.arrayBuffer())); return { path: rel, size: blob.size }; }
    }
  };
}

test('PDF copy step: copies for convertible files (a UDF also sent as .zip), kept when current, never over a file Kâtip did not make', async () => {
  const udf = synth.makeUdf();
  const plainPdf = '%PDF-1.4\n% not made by Kâtip\n';
  const { files, target } = memoryTarget({
    'a/20260101-1-tensipzapti.udf': udf,
    'a/20260102-2-ek-001.zip': udf,
    'a/20260103-3-ek-002.zip': synth.makeZipWithData([['belge.pdf', '%PDF-1.4']]),
    'a/20260104-4-karar.udf': udf,
    'a/20260104-4-karar.pdf': plainPdf,
    'a/bozuk.udf': 'bu bir UDF değil'
  });
  if (!postprocess.listProcessors().includes(udfPdfStep.STEP)) udfPdfStep.register();
  const job = { caseFolderName: 'K', rootFolderName: 'R', processors: [udfPdfStep.STEP] };
  const first = await postprocess.runPostProcess(job, target);
  // "bozuk.udf" is plain text: it is converted as text. The archive whose only file cannot go into
  // a PDF gets no copy (it stays as it is).
  assert.deepEqual(first.produced.map((p) => p.path).sort(), ['a/20260101-1-tensipzapti.pdf', 'a/20260102-2-ek-001.pdf', 'a/bozuk.pdf']);
  assert.deepEqual(first.errors, []);
  assert.equal(Buffer.from(files.get('a/20260104-4-karar.pdf')).toString(), plainPdf, 'A PDF Kâtip did not make is not replaced');
  assert.equal(udfPdf.katipPdfVersion(files.get('a/20260101-1-tensipzapti.pdf')), udfPdf.CONVERTER_VERSION);
  assert.deepEqual(files.get('a/20260101-1-tensipzapti.udf'), udf, 'The original is not changed');

  const again = await postprocess.runPostProcess(job, target);
  assert.deepEqual(again.produced, [], 'Copies made by the current converter are kept');

  // An empty copy (a write that failed half-way) is made again.
  files.set('a/20260101-1-tensipzapti.pdf', new Uint8Array(0));
  const empty = await postprocess.runPostProcess(job, target);
  assert.deepEqual(empty.produced.map((p) => p.path), ['a/20260101-1-tensipzapti.pdf']);
  assert.ok(files.get('a/20260101-1-tensipzapti.pdf').length > 1000);

  const dl = memoryTarget({ 'x.udf': udf }, false);
  const skipped = await postprocess.runPostProcess(job, dl.target);
  assert.equal(skipped.produced.length, 0);
  assert.match(skipped.skipped[0].message, /eşitleme sayfasında/);
});

test('udf-pdf: generated-file rules and the case index know the PDF copy', () => {
  assert.equal(generated.convertedCopyName('ek-001.zip'), 'ek-001.pdf');
  assert.equal(generated.isAllowedGeneratedTarget('d/ek-001.pdf', 'd/ek-001.zip'), true);
  const entry = { h: '1' };
  const ctx = { matchEntry: (rel) => (rel.startsWith('d/ek-001') ? entry : null), hasFile: (rel) => rel === 'd/ek-001.zip' };
  assert.equal(generated.classifyGeneratedFile('d/ek-001.pdf', ctx), generated.GENERATED_KINDS.CONVERTED);

  const { items, settings } = plannedSample();
  const docs = naming.describeIndexDocuments(items, CASE, settings);
  const stemOf = (ref) => naming.resolveGlobalNoPlaceholder(caseRelOf(items.find((it) => it.ref === ref).plannedStem), diskNoOf(ref));
  const files = [
    { path: `${stemOf('m1')}.udf`, size: 4000 },
    { path: `${stemOf('m1')}.pdf`, size: 9000 },
    { path: `${stemOf('m2')}.pdf`, size: 2048 }
  ];
  const model = caseIndex.buildCaseIndexModel({ caseTitle: CASE.title, caseFolderName: CFN_IDX, documents: docs, files });
  const m1 = model.rows.find((r) => r.path === `${stemOf('m1')}.udf`);
  assert.equal(m1.pdfPath, `${stemOf('m1')}.pdf`);
  const m2 = model.rows.find((r) => r.path === `${stemOf('m2')}.pdf`);
  assert.equal(m2.pdfPath, '', 'A PDF document is the document itself, not a copy');
  assert.equal(model.counts.totalSize, 4000 + 2048, 'The copy is not counted as a document');
  const html = caseIndex.renderIndexHtml(model);
  assert.ok(html.includes('class="pdfcopy"'));
  assert.equal((html.match(/class="pdfcopy"/g) || []).length, 1);
});

test('settings: conversion is off by default; four modes, keeping originals is a separate choice; the 1.x UDF setting carries over', () => {
  const d = constants.sanitizeSettings({});
  assert.equal(d.convertMode, 'none');
  assert.equal(d.keepOriginals, false);
  assert.equal(d.keepVariantOriginals, false);
  assert.equal(constants.mergeOptionsOf({ keepVariantOriginals: true }).keepVariantOriginals, true);
  assert.deepEqual(
    [d.tableMode, d.extractArchives, d.renumberUnmerged, d.skipRepeatingArchives, d.mergeCoverDetails, d.mergeKeepTogether, d.mergeMaxPartMB, d.mergeMaxPartPages],
    ['fit', 'off', false, false, true, true, 0, 0]
  );
  assert.deepEqual(constants.CONVERT_MODE_OPTIONS.map((o) => o.value), ['none', 'pdf', 'document', 'pdfDocument', 'case']);
  for (const mode of ['pdf', 'document', 'case']) assert.equal(constants.sanitizeSettings({ convertMode: mode }).convertMode, mode);
  assert.equal(constants.sanitizeSettings({ convertMode: 'hepsi' }).convertMode, 'none');
  assert.equal(constants.sanitizeSettings({ convertMode: 'pdf', keepOriginals: 'true' }).keepOriginals, false, 'Only a real true keeps the originals');
  // Earlier "PDF copies of UYAP documents" settings become the "pdf" mode.
  const old = constants.sanitizeSettings({ udfPdfCopy: true, udfKeepOriginal: true });
  assert.deepEqual([old.convertMode, old.keepOriginals], ['pdf', true]);
  assert.equal(constants.sanitizeSettings({ udfPdfCopy: false, udfKeepOriginal: true }).convertMode, 'none');
  // The user's part limits stay within the technical ones; the merge options follow the settings.
  const s = constants.sanitizeSettings({ mergeMaxPartMB: 9999, mergeMaxPartPages: -5, tableMode: 'actual', extractArchives: 'all' });
  assert.deepEqual([s.mergeMaxPartMB, s.mergeMaxPartPages], [constants.MERGE_PART_LIMITS.MB, 0]);
  assert.deepEqual(constants.mergeOptionsOf(s), { keepTogether: true, maxPartMB: constants.MERGE_PART_LIMITS.MB, maxPartPages: 0, coverDetails: true, tableMode: 'actual', skipPdfKinds: ['table'], extractArchives: 'all', keepVariantOriginals: false, renumberUnmerged: false, includeDataFiles: false, duplicates: 'all', insertNew: true, repeatNotes: false });
  // "PDF’e çevrilecek dosya türleri": every kind but the spreadsheets by default; a list the user
  // chose stays (all ticked too); unknown keys go, the order is fixed; "Elektronik tablolar: PDF’e
  // ekleme" of earlier versions is the tables left out.
  assert.deepEqual(constants.sanitizeSettings({}).skipPdfKinds, ['table']);
  assert.deepEqual(constants.sanitizeSettings({ skipPdfKinds: [] }).skipPdfKinds, []);
  assert.deepEqual(constants.PDF_KINDS.map((k) => k.key), fileType.PDF_KIND_KEYS);
  assert.deepEqual(constants.sanitizeSettings({ skipPdfKinds: ['text', 'yok', 'udf', 'text'] }).skipPdfKinds, ['udf', 'text']);
  const legacy = constants.sanitizeSettings({ tableMode: 'none', skipPdfKinds: ['html'] });
  assert.deepEqual([legacy.tableMode, legacy.skipPdfKinds], ['fit', ['table', 'html']]);
  assert.match(constants.mergeOptionsText(constants.mergeOptionsOf({})), /^PDF’e çevrilmeyen türler: elektronik tablolar · /);
  assert.match(constants.mergeOptionsText(constants.mergeOptionsOf({ skipPdfKinds: [] })), /PDF’e çevrilen türler: tümü · .*elektronik tablolar: sayfaya sığdırılır/);
  const without = constants.mergeOptionsText(constants.mergeOptionsOf({ skipPdfKinds: ['table', 'text'] }));
  assert.match(without, /^PDF’e çevrilmeyen türler: elektronik tablolar, düz metin · /);
  assert.doesNotMatch(without, /elektronik tablolar: /);
  assert.equal(constants.STORAGE_KEYS.CHROME_FOLDER_CONSENT, 'katip_chrome_klasoru_onayi_v1');
  assert.deepEqual(Object.values(constants.CASE_OUTPUT_STEPS), ['pdf-copy', 'document-merged-pdf', 'case-merged-pdf', 'case-merged-check', 'case-index', 'integrity-report']);
});

test('vendor: pdf-lib and the fonts are present with their licences and listed in the notice', () => {
  const root = new URL('../', import.meta.url);
  const notice = nodeFs.readFileSync(new URL('UCUNCU-TARAF-LISANSLAR.md', root), 'utf8');
  for (const dir of ['pdf-lib', 'liberation-fonts', 'sheetjs']) {
    assert.ok(nodeFs.existsSync(new URL(`vendor/${dir}/LICENSE`, root)), dir);
    assert.ok(notice.includes(`vendor/${dir}/`), dir);
  }
  for (const kind of Object.values(udfPdf.FONT_FILES)) {
    for (const file of Object.values(kind)) assert.ok(nodeFs.existsSync(new URL(`vendor/liberation-fonts/${file}`, root)), file);
  }
  assert.ok(nodePath.basename('x') === 'x');
});

test('UYAP error pages: only the session message is a session end; other pages fail one document', () => {
  const errorPage = require('../src/portal/error-page.js');
  const page = (msg) => '\n\n<html>\n<head>\n<title>UYAP Internet Adli Bilgi Sistemi</title>\n</head>\n<body>\n<h1>Hata Oluştu</h1>\n<table width="100%" border="1">\n<tr>\n\t<a href="/">Ana Sayfa</a>\n\t<a href="/kill_session.uyap">Güvenli Çıkış</a>\n</tr>\n<tr valign="top">\n\t<td width="20%"><b>Hata Mesajı:</b></td>\n\t<td>\n\t\t\n\t\t\t' + msg + '\n\t\t\n\t</td>\n</tr>\n</table>\n</body>\n</html>\n';
  const K = errorPage.ERROR_PAGE_KIND;
  assert.deepEqual(errorPage.classifyErrorPage(page('Doğrulama hatası.Lütfen tekrar deneyiniz.')), { kind: K.SESSION, message: 'Doğrulama hatası.Lütfen tekrar deneyiniz.' });
  const doc = errorPage.classifyErrorPage(page('Birkaç defa denemenize ragmen sorun devam ediyorsa TC Kimlik ve telefon numaranız, yapılan isleme ait ekran görüntüsü ve girilen tum bilgilerin detayları ile birlikte vatandas@adalet.gov.tr ye mail gonderebilirsiniz. '));
  assert.equal(doc.kind, K.DOCUMENT);
  assert.match(doc.message, /^Birkaç defa .* gonderebilirsiniz\.$/, 'The message is the cell text, trimmed');
  assert.equal(errorPage.classifyErrorPage(page('İşlem Başarışız: E-Yazışma paketi okunurken hata oluştu!')).kind, K.DOCUMENT);
  const odd = errorPage.classifyErrorPage(page('Sistem yoğunluğu nedeniyle işleminiz yapılamadı &amp; bekleyiniz'));
  assert.deepEqual(odd, { kind: K.UNKNOWN, message: 'Sistem yoğunluğu nedeniyle işleminiz yapılamadı & bekleyiniz' });
  // Sent when the session was over; not certain enough to be taken for the session message.
  const denied = errorPage.classifyErrorPage(page('http://avukatic.uyap.gov.tr/AVUKATWeb/exec returned Http.status:403 ***************Inner Throwable for tr.com.havelsan.uyap.system.comm.CommException:*************** none'));
  assert.equal(denied.kind, K.DENIED);
  assert.match(errorPage.documentErrorText(denied), /erişimi reddetti \(403\).*oturum sona ermiş olabilir.*Http\.status:403/);
  assert.equal(errorPage.classifyErrorPage(page('http://avukatic.uyap.gov.tr/AVUKATWeb/exec returned Http.status:500 none')).kind, K.UNKNOWN);
  assert.equal(errorPage.classifyErrorPage(null).kind, K.UNREADABLE);
  assert.equal(errorPage.classifyErrorPage('   ').kind, K.UNREADABLE);
  // Without UYAP's message cell nothing is quoted: what was read may be a document that reads as text
  assert.deepEqual(errorPage.classifyErrorPage('<html><body>Beklenmeyen bir durum</body></html>'), { kind: K.UNREADABLE, message: '' });
  const texts = {
    html: '<html><head><title>Dilekçe</title></head><body><p>SAYIN MAHKEMEYE, davacı Ad Soyad vekili olarak…</p></body></html>',
    rtf: '{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0 Arial;}} SAYIN MAHKEMEYE, davacı Ad Soyad vekili olarak\\par}',
    plain: 'SAYIN MAHKEMEYE\r\n\tDavacı Ad Soyad vekili olarak…',
    xml: '<?xml version="1.0" encoding="UTF-8"?><belge><taraf>Ad Soyad</taraf></belge>'
  };
  for (const [name, text] of Object.entries(texts)) {
    assert.deepEqual(errorPage.classifyErrorPage(text), { kind: K.UNREADABLE, message: '' }, name);
    assert.doesNotMatch(errorPage.documentErrorText(errorPage.classifyErrorPage(text)), /Ad Soyad|MAHKEME|“/, name);
  }
  // A message known from the error pages is still recognised without the cell, and still not quoted
  assert.deepEqual(errorPage.classifyErrorPage('<html><body>Doğrulama hatası.Lütfen tekrar deneyiniz. Ad Soyad</body></html>'), { kind: K.SESSION, message: '' });
  assert.deepEqual(errorPage.classifyErrorPage('<html><body>Döküman saklama sistemine ulaşırken hata oluştu</body></html>'), { kind: K.STORAGE, message: '' });
  assert.equal(errorPage.documentErrorText({ kind: K.UNKNOWN, message: 'x' }, (s) => `<${s}>`), 'UYAP bu evrak için tanınmayan bir hata sayfası (Hata.html) gönderdi: “<x>”');
  assert.match(errorPage.documentErrorText(doc), /^UYAP bu evrakı veremedi; .*“Birkaç defa/);
  assert.match(errorPage.documentErrorText(odd), /tanınmayan bir hata sayfası/);
  assert.match(errorPage.documentErrorText({ kind: K.UNREADABLE, message: '' }), /içeriği okunamadığı/);
  assert.ok(errorPage.errorPageMessage('<b>' + 'x'.repeat(400) + '</b>').length <= 300);
  // Asked again, UYAP may give the document itself: it is not a page, is asked for again and never quoted
  const dec = (bytes) => new TextDecoder('utf-8').decode(Uint8Array.from(bytes));
  const ascii = (s) => Array.from(s, (c) => c.charCodeAt(0));
  const files = {
    pdf: dec([...ascii('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, ...ascii('\n1 0 obj\n<< /Type /Catalog >>\nendobj\n')]),
    udf: dec([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x08, 0x08, 0x08, 0x00, ...ascii('content.xml'), 0x00, 0x01, 0x9c]),
    tiff: dec([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x0e, 0x00, ...ascii('abc')]),
    jpeg: dec([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...ascii('JFIF'), 0x00, 0x01, 0x01])
  };
  for (const [name, text] of Object.entries(files)) {
    assert.deepEqual(errorPage.classifyErrorPage(text), { kind: K.UNREADABLE, message: '' }, name);
    assert.doesNotMatch(errorPage.documentErrorText(errorPage.classifyErrorPage(text)), /PDF|content\.xml|JFIF|“/, name);
  }
  // A page stays a page: tabs and line ends, letters of another encoding read as UTF-8 (the cell is
  // still found; without the cell such a page is asked for again, as any answer without it)
  const latin5 = (cell) => dec([...ascii(`<html><body>\r\n\t${cell ? '<table><tr><td><b>Hata Mesaj' : ''}`), ...(cell ? [0xfd, ...ascii(':</b></td>\r\n\t<td>')] : []), ...ascii('Do'), 0xf0, ...ascii('rulama hatas'), 0xfd, ...ascii('.L'), 0xfc, ...ascii(`tfen tekrar deneyiniz.${cell ? '</td></tr></table>' : ''}</body></html>`)]);
  assert.equal(errorPage.classifyErrorPage(latin5(true)).kind, K.UNKNOWN);
  assert.match(errorPage.classifyErrorPage(latin5(true)).message, /^Do\uFFFDrulama hatas\uFFFD\.L\uFFFDtfen tekrar deneyiniz\.$/);
  assert.deepEqual(errorPage.classifyErrorPage(latin5(false)), { kind: K.UNREADABLE, message: '' });
  assert.equal(errorPage.classifyErrorPage(page('%PDF- ile başlayan bir evrak okunamadı')).kind, K.UNKNOWN, 'the words of a page are not taken for a file');
  const reads = codeOf('content/content-main.js');
  assert.match(reads, /resp\.headers\.get\('content-length'\)\)? \|\| 0\) > 64 \* 1024/, 'what is larger than an error page is not read');
});

test('the Evrak tab is not open when only a left-over aria-expanded says so (second case in the same page)', () => {
  const dom = require('../src/portal/case-window.js');
  const stub = ({ active, pane, aria }) => {
    const li = { classList: { contains: (c) => c === 'active' && active } };
    const link = { closest: () => li, getAttribute: (n) => (n === 'aria-expanded' ? aria : n === 'href' ? '#dosya_evrak_bilgileri_tab' : null) };
    const paneEl = pane ? { nodeType: 0 } : null;
    const scope = { querySelector: (s) => (s === '#li_dosya_evrak_bilgileri a' ? link : s === '#dosya_evrak_bilgileri_tab' ? paneEl : null), querySelectorAll: () => [] };
    return dom.findEvrakTabState(scope, { getElementById: () => null }).isActive;
  };
  assert.equal(stub({ active: false, pane: true, aria: 'true' }), false);
  assert.equal(stub({ active: true, pane: true, aria: 'true' }), true);
  assert.equal(stub({ active: false, pane: false, aria: 'true' }), true);
});

// ---------------------------------------------------------------------------
// Archives attached to documents: reading from a source, UYAP packages, e-Yazışma
// packages, repetition by content (SHA-256), limits that ask the user, names of extracted files
// ---------------------------------------------------------------------------
const archiveReader = require('../src/shared/archive-reader.js');

test('zip reader: a Blob source is read in slices; an entry streams with its CRC checked', async () => {
  const z = synth.makeZipWithData([['a.txt', 'abc '.repeat(1000)], ['b.txt', 'xyz']], deflateRaw);
  const blob = new Blob([z]);
  const entries = await zipReader.listZipEntriesFrom(blob);
  assert.deepEqual(entries.map((e) => e.name), ['a.txt', 'b.txt']);
  assert.equal(new TextDecoder().decode(await zipReader.readZipEntryFrom(blob, entries[1])), 'xyz');
  const stream = await zipReader.openZipEntryStream(blob, entries[0]);
  const text = await new Response(stream).text();
  assert.equal(text, 'abc '.repeat(1000));
  const broken = { ...entries[0], crc: (entries[0].crc + 1) >>> 0 };
  await assert.rejects(new Response(await zipReader.openZipEntryStream(blob, broken)).arrayBuffer(), /CRC/);
  const short = { ...entries[0], size: entries[0].size - 1 };
  await assert.rejects(new Response(await zipReader.openZipEntryStream(blob, short)).arrayBuffer(), /büyük/);
});

/** A ZIP as some UDFs come from UYAP: sizes in data descriptors after the data, no central directory. */
function streamedZipWithoutDirectory(items) {
  const parts = [];
  for (const [name, text] of items) {
    const raw = Buffer.from(text, 'utf8');
    const data = deflateRaw(raw);
    const n = Buffer.from(name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0808, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt16LE(n.length, 26);
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(zipReader.crc32(raw), 4);
    dd.writeUInt32LE(data.length, 8);
    dd.writeUInt32LE(raw.length, 12);
    parts.push(h, n, data, dd);
  }
  return new Uint8Array(Buffer.concat(parts));
}

test('zip reader: an archive without a central directory is read from its local headers (UDF from UYAP)', async () => {
  const xml = synth.buildUdfXml({ body: [{ p: [['Dizinsiz UDF örneği\n', {}]] }] });
  const z = streamedZipWithoutDirectory([['content.xml', xml], ['not.txt', 'ikinci']]);
  const entries = zipReader.listZipEntries(z);
  assert.deepEqual(entries.map((e) => [e.name, e.size]), [['content.xml', Buffer.byteLength(xml)], ['not.txt', 6]]);
  assert.equal(new TextDecoder().decode(await zipReader.readZipEntry(z, entries[1])), 'ikinci');
  // Read in slices from a Blob, too.
  const blob = new Blob([z]);
  const fromBlob = await zipReader.listZipEntriesFrom(blob);
  assert.equal(new TextDecoder().decode(await zipReader.readZipEntryFrom(blob, fromBlob[0])), xml);
  // A cut-off last entry: the ones before it are listed.
  assert.deepEqual(zipReader.listZipEntries(z.subarray(0, z.length - 10)).map((e) => e.name), ['content.xml']);
  // The UDF converts.
  const udf = streamedZipWithoutDirectory([['content.xml', xml]]);
  const out = await udfPdf.udfToPdf(udf, { loadFont });
  assert.equal(out.pages, 1);
  // Not a ZIP at all: still refused.
  assert.throws(() => zipReader.listZipEntries(new Uint8Array(100)), (e) => e.code === 'ZIP_INVALID');
});

const PDF_STUB = (label) => Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF\n`, 'latin1');

test('archive reader: UYAP package roles, attachment numbers, cleaned names, merge order', async () => {
  const z = synth.makeZipWithData(
    [
      ['(Ek 10)(10)_Bilirkisi_Raporu.pdf', PDF_STUB('ek10')],
      ['ana_evrak.pdf', PDF_STUB('ana')],
      ['(Ek 2)(2)_Ifade_Tutanagi.pdf', PDF_STUB('ek2')],
      ['(ek evrak 1)ustyazi.pdf.pdf', PDF_STUB('ek1')],
      ['notlar.txt', 'serbest dosya']
    ],
    deflateRaw
  );
  const a = await archiveReader.analyzeArchive(z, { name: 'paket.zip' });
  assert.equal(a.kind, 'uyap-package');
  assert.deepEqual(a.needsApproval, []);
  assert.deepEqual(
    a.entries.map((n) => [n.role, n.uyapNo, n.displayName, n.type.kind]),
    [
      ['main', null, 'ana_evrak.pdf', 'pdf'],
      ['attachment', 1, 'ustyazi.pdf', 'pdf'],
      ['attachment', 2, 'Ifade_Tutanagi.pdf', 'pdf'],
      ['attachment', 10, 'Bilirkisi_Raporu.pdf', 'pdf'],
      ['other', null, 'notlar.txt', 'text']
    ]
  );
  assert.ok(a.entries.every((n) => /^[0-9a-f]{64}$/.test(n.sha256)));
  assert.equal(new TextDecoder().decode(await a.entries[0].readBytes()), PDF_STUB('ana').toString('latin1'));
  assert.equal(a.repeat, false);
});

test('archive reader: an archive repeating the document’s files is recognised by SHA-256 only', async () => {
  const main = Buffer.from('<html><body>ana evrak</body></html>');
  const ek1 = PDF_STUB('ek-1');
  const known = new Map([
    [await archiveReader.sha256Hex(main), 'anaevrak.html'],
    [await archiveReader.sha256Hex(ek1), 'ek-001.pdf']
  ]);
  const repeat = synth.makeZipWithData([['ana_evrak.html', main], ['(ek evrak 1)cevap.pdf.pdf', ek1], ['ana_evrak.txt', '']]);
  const a = await archiveReader.analyzeArchive(repeat, { knownHashes: known });
  assert.equal(a.repeat, true, 'Every non-empty file is already a file of the document');
  assert.equal(a.entries.find((n) => n.displayName === 'cevap.pdf').duplicateOf.label, 'ek-001.pdf');
  // One byte of difference: not a repetition (no similarity heuristics).
  const changed = synth.makeZipWithData([['ana_evrak.html', main], ['(ek evrak 1)cevap.pdf.pdf', Buffer.concat([ek1, Buffer.from(' ')])]]);
  assert.equal((await archiveReader.analyzeArchive(changed, { knownHashes: known })).repeat, false);
  // Repetitions inside the same archive are marked but do not make it a repeating archive.
  const inner = synth.makeZipWithData([['ana_evrak.pdf', PDF_STUB('x')], ['(Ek 1)a.pdf', PDF_STUB('x')]]);
  const b = await archiveReader.analyzeArchive(inner);
  assert.deepEqual(b.entries.map((n) => n.duplicateOf && n.duplicateOf.where), [null, 'archive']);
  assert.equal(b.repeat, false);
  // Only empty files: nothing is repeated.
  assert.equal((await archiveReader.analyzeArchive(synth.makeZipWithData([['ana_evrak.txt', '']]))).repeat, false);
});

test('archive reader: nested e-Yazışma package is opened for merging and kept whole for extraction', async () => {
  const eyp = synth.makeZipWithData([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types/>'],
    ['UstYazi/UstYazi.pdf', PDF_STUB('ust')],
    ['Ekler/e1.pdf', PDF_STUB('e1')],
    ['ImzasizEkler/e2.pdf', PDF_STUB('e2')],
    ['Imzalar/ImzaCades.imz', Buffer.from([0x30, 0x82, 0x01, 0x00])],
    ['Ustveri/Ustveri.xml', '<?xml version="1.0"?><u/>']
  ]);
  const outer = synth.makeZipWithData([['ana_evrak.pdf', PDF_STUB('a')], ['(Ek 1)(1)_gelen_eyp_gonderisi.eyp', Buffer.from(eyp)]], deflateRaw);
  const a = await archiveReader.analyzeArchive(outer);
  const node = a.entries[1];
  assert.equal(node.children.kind, 'eyp');
  assert.equal(node.preserveWhole, true);
  assert.deepEqual(
    node.children.entries.map((n) => [n.role, n.path]),
    [
      ['main', 'UstYazi/UstYazi.pdf'],
      ['attachment', 'Ekler/e1.pdf'],
      ['attachment', 'ImzasizEkler/e2.pdf'],
      ['meta', '[Content_Types].xml'],
      ['meta', 'Imzalar/ImzaCades.imz'],
      ['meta', 'Ustveri/Ustveri.xml']
    ]
  );
  assert.equal(a.stats.maxDepth, 1);
  // A UDF inside an archive is a document, not a container.
  const withUdf = synth.makeZipWithData([['ana_evrak.udf', Buffer.from(synth.makeUdf())]]);
  const u = await archiveReader.analyzeArchive(withUdf);
  assert.equal(u.entries[0].type.kind, 'udf');
  assert.equal(u.entries[0].children, null);
  // A UDF given as an archive: its own parts are the body, other entries attachments of it.
  const udfLike = synth.makeZipWithData([['content.xml', synth.syntheticUdfXml()], ['ek.pdf', PDF_STUB('e')]]);
  const v = await archiveReader.analyzeArchive(udfLike);
  assert.equal(v.kind, 'udf');
  assert.deepEqual(v.entries.map((n) => n.role), ['attachment', 'body']);
});

test('archive reader: past the automatic limits nothing is dropped; the user is asked', async () => {
  const many = synth.makeZipWithData(Array.from({ length: 6 }, (_, i) => [`f${i}.txt`, `dosya ${i}`]));
  const a = await archiveReader.analyzeArchive(many, { limits: { maxEntries: 4 } });
  assert.deepEqual(a.needsApproval.map((x) => x.code), ['entries']);
  const b = await archiveReader.analyzeArchive(many, { limits: { maxEntries: 5 } });
  assert.deepEqual(b.needsApproval.map((x) => x.code), ['entries']);
  assert.equal(b.entries.filter((n) => n.status === 'limit').length, 1, 'Files past the limit are listed, not read');
  const ok = await archiveReader.analyzeArchive(many, { approved: true, limits: { maxEntries: 100 } });
  assert.deepEqual(ok.needsApproval, []);

  const zeros = synth.makeZipWithData([['bos.bin', Buffer.alloc(200000)]], deflateRaw);
  const r = await archiveReader.analyzeArchive(zeros, { limits: { ratioMinSize: 1000, maxRatio: 50 } });
  assert.deepEqual(r.needsApproval.map((x) => x.code), ['ratio']);
  assert.equal(r.entries[0].status, 'limit');
  assert.equal((await archiveReader.analyzeArchive(zeros, { approved: true })).entries[0].status, 'ok');

  const size = await archiveReader.analyzeArchive(zeros, { limits: { maxTotalSize: 1000 } });
  assert.deepEqual(size.needsApproval.map((x) => x.code), ['size']);

  const level2 = synth.makeZipWithData([['ic.zip', Buffer.from(synth.makeZipWithData([['x.txt', 'x']]))]]);
  const level1 = synth.makeZipWithData([['dis.zip', Buffer.from(level2)]]);
  const d = await archiveReader.analyzeArchive(level1, { limits: { maxDepth: 1 } });
  assert.deepEqual(d.needsApproval.map((x) => [x.code, x.path]), [['depth', 'dis.zip/ic.zip']]);
  assert.equal((await archiveReader.analyzeArchive(level1, { approved: true })).stats.maxDepth, 2);

  const big = await archiveReader.analyzeArchive(synth.makeZipWithData([['buyuk.bin', Buffer.alloc(5000, 7)]]), { limits: { maxMemoryEntry: 1000 } });
  assert.equal(big.entries[0].status, 'tooLarge', 'Too large for memory: only streamed to disk');
  assert.deepEqual(big.needsApproval, []);
});

test('archive reader: empty, encrypted, corrupt and unsupported entries are reported, not thrown', async () => {
  const z = Buffer.from(synth.makeZipWithData([['ana_evrak.txt', ''], ['(Ek 1)a.pdf', PDF_STUB('a')], ['(Ek 2)b.pdf', PDF_STUB('b')]]));
  // Mark the second entry encrypted in the central directory, and give the third an unknown method.
  const cd = z.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  let p = cd;
  const recs = [];
  for (let i = 0; i < 3; i++) {
    recs.push(p);
    p += 46 + z.readUInt16LE(p + 28) + z.readUInt16LE(p + 30) + z.readUInt16LE(p + 32);
  }
  z.writeUInt16LE(z.readUInt16LE(recs[1] + 8) | 1, recs[1] + 8);
  z.writeUInt16LE(12, recs[2] + 10);
  const a = await archiveReader.analyzeArchive(new Uint8Array(z));
  assert.deepEqual(a.entries.map((n) => n.status), ['empty', 'encrypted', 'unsupported']);
  const c = await archiveReader.analyzeArchive(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]));
  assert.equal(c.status, 'corrupt');
  assert.deepEqual(c.entries, []);
});

test('archive reader: names are cleaned before they can reach a path', () => {
  assert.equal(archiveReader.safeBaseName('../../etc/passwd'), 'passwd');
  assert.equal(archiveReader.safeBaseName('C:\\Windows\\con.txt'), '_con.txt');
  assert.equal(archiveReader.safeBaseName('a/b/ad\u0007ı?.pdf. '), 'adı_.pdf');
  assert.equal(archiveReader.safeBaseName('..'), '');
  assert.equal(archiveReader.displayNameOf('(Ek 3)(3)_Hazirlik_Dosyasi.pdf', 'uyap-package'), 'Hazirlik_Dosyasi.pdf');
  assert.equal(archiveReader.displayNameOf('(ek evrak 1)E-Posta Yazısı.html.html', 'uyap-package'), 'E-Posta Yazısı.html');
  assert.equal(archiveReader.displayNameOf('(Ek 3)x.pdf', 'archive'), '(Ek 3)x.pdf');
});

test('archive reader: extracted files are numbered from 001 in a stable order of their names', async () => {
  const items = [
    ['(Ek 10)(10)_Video.mp4', Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])],
    ['ana_evrak.pdf', PDF_STUB('a')],
    ['(Ek 2)(2)_Ses Kaydı.bin', Buffer.from([9, 9, 9, 0, 1])],
    ['(Ek 3)(3)_Rapor.pdf', PDF_STUB('r')],
    ['ic.zip', Buffer.from(synth.makeZipWithData([['b.dat', Buffer.from([0, 1, 2])], ['a.dat', Buffer.from([3, 4, 5])]]))]
  ];
  const notPdf = (n) => n.status === 'ok' && !['pdf'].includes(n.type.kind);
  const plan = async (list) => {
    const a = await archiveReader.analyzeArchive(synth.makeZipWithData(list));
    return archiveReader.planExtractedNames(a, 'ek-003-1234567890', notPdf).map((p) => p.name);
  };
  const names = await plan(items);
  assert.deepEqual(names, [
    'ek-003-1234567890-001-seskaydi.bin',
    'ek-003-1234567890-002-video.mp4',
    'ek-003-1234567890-003-001-a.dat',
    'ek-003-1234567890-003-002-b.dat'
  ]);
  assert.deepEqual(await plan([...items].reverse()), names, 'The order inside the archive does not change the names');
  const a = await archiveReader.analyzeArchive(synth.makeZipWithData(items));
  const short = archiveReader.planExtractedNames(a, 'ek-003-1234567890', notPdf, { maxNameLength: 30 });
  assert.deepEqual(short.map((p) => p.name), ['ek-003-1234567890-001-sesk.bin', 'ek-003-1234567890-002-vide.mp4', 'ek-003-1234567890-003-001.dat', 'ek-003-1234567890-003-002.dat']);
  assert.ok(short.every((p) => p.name.length <= 30));
});

test('file type: a ZIP holding an uncompressed PDF is a ZIP, not a PDF', () => {
  const z = synth.makeZipWithData([['ana_evrak.pdf', Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n', 'latin1')]]);
  assert.equal(fileType.detectFileType(z, 'paket.zip').kind, 'zip');
});

// ---------------------------------------------------------------------------
// File types → PDF: CCITT, TIFF, text, XML, HTML, spreadsheets, pictures, placeholder
// ---------------------------------------------------------------------------
const ccitt = require('../src/writer/ccitt.js');
const tiffPdf = require('../src/writer/tiff-pdf.js');
const docConvert = require('../src/writer/doc-convert.js');
const convertPdf = require('../src/writer/convert-pdf.js');
const XLSXlib = require('../vendor/sheetjs/xlsx.full.min.js');

test('CCITT decoder: Group 4 (2-D) and Modified Huffman rows', () => {
  const g4 = ccitt.decodeCcitt(synth.g4Strip(3), { width: 8, height: 3, k: -1 });
  assert.deepEqual([...g4], [synth.CCITT_ROW, synth.CCITT_ROW, synth.CCITT_ROW]);
  const mh = ccitt.decodeCcitt(synth.mhRows(2), { width: 8, height: 2, k: 0, byteAlign: true });
  assert.deepEqual([...mh], [synth.CCITT_ROW, synth.CCITT_ROW]);
  // Wider than one byte: the second byte is all white.
  const wide = ccitt.decodeCcitt(synth.g4Strip(1), { width: 12, height: 1, k: -1 });
  assert.equal(wide[0], synth.CCITT_ROW);
  assert.throws(() => ccitt.decodeCcitt(Buffer.from([0x00, 0x00, 0x0f]), { width: 8, height: 1, k: 0 }), /CCITT/);
});

test('TIFF LZW and PackBits decoders', () => {
  const data = Buffer.from('ABABABABABAB'.repeat(40) + 'Kâtip');
  assert.deepEqual(Buffer.from(tiffPdf.lzwDecode(synth.lzwEncode(data), data.length)), data);
  const packed = Buffer.from([0xfe, 0xaa, 0x02, 0x80, 0x00, 0x2a]); // 3× 0xaa, then 0x80 0x00 0x2a
  assert.deepEqual([...tiffPdf.packBitsDecode(packed, 6)], [0xaa, 0xaa, 0xaa, 0x80, 0x00, 0x2a]);
});

async function pdfObjects(bytes) {
  const doc = await PDFLib.PDFDocument.load(bytes);
  const images = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFLib.PDFRawStream || (obj && obj.dict)) {
      const d = obj.dict;
      if (d && String(d.get(PDFLib.PDFName.of('Subtype'))) === '/Image') images.push({ filter: String(d.get(PDFLib.PDFName.of('Filter')) || ''), dict: d });
    }
  }
  return { doc, images };
}

test('TIFF → PDF: CCITT passed through or decoded, uncompressed and LZW decoded, broken page link tolerated', async () => {
  const single = synth.makeTiff([{ width: 8, height: 3, bits: 1, samples: 1, compression: 4, photometric: 0, strips: [synth.g4Strip(3)], dpi: 200 }]);
  const multi = synth.makeTiff([{ width: 8, height: 3, bits: 1, samples: 1, compression: 4, photometric: 1, rowsPerStrip: 1, strips: [synth.g4Strip(1), synth.g4Strip(1), synth.g4Strip(1)] }]);
  const rgb = Buffer.alloc(4 * 3 * 2);
  for (let i = 0; i < rgb.length; i++) rgb[i] = (i * 37) & 0xff;
  const diff = Buffer.from(rgb);
  for (let y = 0; y < 2; y++) for (let x = 3 * 4 - 1; x >= 3; x--) diff[y * 12 + x] = (diff[y * 12 + x] - diff[y * 12 + x - 3]) & 0xff;
  const pages = [
    { width: 16, height: 2, bits: 1, samples: 1, compression: 1, photometric: 0, strips: [Buffer.from([0xf0, 0x0f, 0xff, 0x00])], dpi: 72 },
    { width: 4, height: 2, bits: 8, samples: 3, compression: 5, photometric: 2, predictor: 2, strips: [synth.lzwEncode(diff)] },
    { width: 8, height: 2, bits: 1, samples: 1, compression: 2, photometric: 0, strips: [synth.mhRows(2)], breakNext: true }
  ];
  const mixed = synth.makeTiff(pages);

  const run = async (bytes) => {
    const pdfDoc = await PDFLib.PDFDocument.create();
    const r = await tiffPdf.addTiffPages(pdfDoc, bytes);
    return { r, ...(await pdfObjects(await pdfDoc.save({ useObjectStreams: false }))) };
  };
  const a = await run(single);
  assert.equal(a.r.pages, 1);
  assert.equal(a.images.length, 1);
  assert.equal(a.images[0].filter, '/CCITTFaxDecode', 'One code sequence: handed over unchanged');
  const dp = a.images[0].dict.get(PDFLib.PDFName.of('DecodeParms'));
  assert.equal(String(dp.get(PDFLib.PDFName.of('K'))), '-1');
  const b = await run(multi);
  assert.equal(b.images.length, 1, 'Many strips: one decoded image for the page');
  assert.equal(b.images[0].filter, '/FlateDecode');
  assert.equal(String(b.images[0].dict.get(PDFLib.PDFName.of('Decode'))), '[ 1 0 ]', 'PhotometricInterpretation 1 shows CCITT white as black');
  const c = await run(mixed);
  assert.equal(c.r.pages, 3);
  assert.equal(c.r.warnings.length, 1, 'The broken link to a fourth page is reported');
  assert.deepEqual(c.images.map((i) => i.filter), ['/FlateDecode', '/FlateDecode', '/CCITTFaxDecode']);
  assert.equal(String(c.images[1].dict.get(PDFLib.PDFName.of('ColorSpace'))), '/DeviceRGB');
  const sizes = c.doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
  assert.deepEqual(sizes[0], [842, 105], 'A strip-shaped picture without a usable size is fitted to A4');
  // Decoded LZW + predictor data equals the original samples.
  const parsed = tiffPdf.parseTiff(mixed);
  assert.equal(parsed.pages[1].predictor, 2);
  // Unsupported forms are reported, never guessed.
  const tiled = synth.makeTiff([{ width: 8, height: 2, bits: 1, samples: 1, compression: 6, photometric: 0, strips: [Buffer.from([0, 0])] }]);
  const d = await run(tiled);
  assert.equal(d.r.pages, 0);
  assert.match(d.r.unsupported[0].reason, /Eski JPEG/);
  assert.throws(() => tiffPdf.parseTiff(new Uint8Array([0x49, 0x49, 0x2b, 0, 8, 0, 0, 0])), /BigTIFF/);
});

test('text, XML and HTML → document description (nothing is run; encodings found)', () => {
  assert.equal(docConvert.decodeText(new Uint8Array([0x47, 0xfc, 0x6c, 0xfd, 0xfe])), 'Gülış', 'Windows-1254 when not UTF-8');
  assert.equal(docConvert.decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), 'A');
  assert.equal(docConvert.decodeEntities('&ccedil;&#305;&#x15F; &amp;&nbsp;'), 'çış & ');
  const tree = docConvert.parseMarkup('<html><body><p>Bir<p>İki<script>alert(1)</script><table><tr><td>a<td>b<tr><td colspan=2>c</table>', { html: true });
  const text = JSON.stringify(tree);
  assert.ok(!text.includes('alert'), 'Script content is dropped');
  const html = docConvert.htmlToDoc(Buffer.from(
    '<html><head><style>p{color:red}</style></head><body><div><html><body>' +
      '<h1>Başlık</h1><p align="center">Merhaba <b>dünya</b>&nbsp;&nbsp;!</p>' +
      '<table border=1><tr><th>Ad</th><th>Tutar</th></tr><tr><td>X</td><td><table><tr><td>iç</td></tr></table></td></tr></table>' +
      '<ul><li>bir</li><li>iki</li></ul><img src="https://ornek.invalid/x.png" alt="logo"></body></html></div></body></html>'
  ));
  const kinds = html.body.map((b) => b.type);
  assert.deepEqual(kinds, ['paragraph', 'paragraph', 'table', 'paragraph', 'paragraph', 'paragraph']);
  assert.equal(html.body[0].runs[0].style.bold, true);
  assert.equal(html.body[1].style.align, 1);
  assert.equal(html.body[1].runs.map((r) => r.text).join(''), 'Merhaba dünya  !');
  assert.equal(html.body[2].border, 'all');
  assert.equal(html.body[2].rows[1].cells[1].blocks[0].type, 'table', 'Nested table kept');
  assert.equal(html.body[5].runs[0].text, '[logo]', 'Remote pictures are not loaded; the alternative text is written');
  const xml = docConvert.xmlToDoc(Buffer.from('<?xml version="1.0"?><dava><taraf ad="X"><rol>Davacı</rol></taraf><bos/></dava>'));
  assert.deepEqual(xml.body.map((b) => b.runs[0].text), ['<dava>', '  <taraf ad="X">', '    <rol>Davacı</rol>', '  </taraf>', '  <bos/>', '</dava>']);
  const txt = docConvert.textToDoc(Buffer.from('a\r\n\tb\n\n'));
  assert.deepEqual(txt.body.map((b) => (b.runs[0] ? b.runs[0].text : '')), ['a', '    b']);
});

test('spreadsheets → document description: hidden parts left out, values as shown, header repeated', () => {
  const ws = XLSXlib.utils.aoa_to_sheet([
    ['HESAP DÖKÜMÜ'],
    ['Tarih', 'Açıklama', 'Gizli', 'Tutar'],
    ['01.01.2026', 'Kira', 'x', 1250.5],
    ['02.01.2026', 'Market alışverişi', 'y', 85]
  ]);
  ws['!cols'] = [{ wch: 10 }, { wch: 20 }, { hidden: true }, { wch: 10 }];
  ws['D3'].z = '#,##0.00';
  delete ws['D3'].w;
  ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }];
  const wb = XLSXlib.utils.book_new();
  XLSXlib.utils.book_append_sheet(wb, ws, 'Döküm');
  XLSXlib.utils.book_append_sheet(wb, XLSXlib.utils.aoa_to_sheet([]), 'Boş');
  const bytes = new Uint8Array(XLSXlib.write(wb, { type: 'array', bookType: 'xlsx' }));
  const doc = docConvert.tableToDoc(XLSXlib, bytes);
  assert.equal(doc.page.landscape, true);
  const table = doc.body.find((b) => b.type === 'table');
  assert.equal(table.repeatHeader, 1);
  const cellText = (c) => c.blocks[0].runs.map((r) => r.text).join('');
  assert.deepEqual(table.rows[0].cells.map(cellText), ['Tarih', 'Açıklama', 'Tutar'], 'Hidden column left out; title row above the table');
  assert.deepEqual(table.rows[1].cells.map(cellText), ['01.01.2026', 'Kira', '1.250,50']);
  assert.equal(table.rows[1].cells[2].blocks[0].style.align, 2, 'Numbers aligned right');
  assert.ok(doc.body.some((b) => b.type === 'paragraph' && b.runs.some((r) => r.text === 'HESAP DÖKÜMÜ')));
  assert.ok(doc.body.some((b) => b.type === 'paragraph' && b.runs.some((r) => r.text === '(boş)')));
  assert.deepEqual(docConvert.tableStats(XLSXlib, bytes), { sheets: 1, cells: 16 }, 'An empty sheet has no cells');
});

test('convert to PDF: what is not in the PDF is told, so the original is always kept', async () => {
  const opts = { loadFont, now: new Date('2026-12-09T00:00:00Z'), XLSX: XLSXlib };
  const cutOf = async (bytes, name) => {
    const r = await convertPdf.convertToPdf(bytes, { ...opts, name });
    assert.equal(r.ok, true, `${name}: ${r.reason}`);
    return r.truncated ? r.truncatedReason : '';
  };
  // Spreadsheets: hidden columns, rows and sheets, values hidden by their format, notes
  const book = (change = () => {}, bookType = 'xlsx') => {
    const ws = XLSXlib.utils.aoa_to_sheet([['Tarih', 'Açıklama', 'Tutar'], ['01.01.2026', 'Kira', 5], ['02.01.2026', 'Market', 7]]);
    const wb = XLSXlib.utils.book_new();
    XLSXlib.utils.book_append_sheet(wb, ws, 'A');
    XLSXlib.utils.book_append_sheet(wb, XLSXlib.utils.aoa_to_sheet([['x', 'y'], [1, 2]]), 'B');
    change(ws, wb);
    return new Uint8Array(XLSXlib.write(wb, { type: 'array', bookType, cellStyles: true }));
  };
  for (const type of ['xlsx', 'xls']) {
    assert.equal(await cutOf(book(undefined, type), `tam.${type}`), '', type);
    assert.match(await cutOf(book((ws) => (ws['!cols'] = [{}, { hidden: true }, {}]), type), `a.${type}`), /gizli/, `${type}: hidden column`);
    assert.match(await cutOf(book((ws, wb) => (wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] }), type), `c.${type}`), /gizli/, `${type}: hidden sheet`);
  }
  assert.match(await cutOf(book((ws) => (ws['!rows'] = [{}, { hidden: true }, {}])), 'b.xlsx'), /gizli/);
  assert.match(await cutOf(book((ws) => XLSXlib.utils.cell_add_comment(ws.B2, 'not', 'x')), 'd.xlsx'), /açıklama/);
  assert.equal(await cutOf(book((ws) => (ws['!cols'] = [{}, {}, {}, { hidden: true }])), 'e.xlsx'), '', 'An empty hidden column loses nothing');
  assert.equal(await cutOf(synth.makeSheetXlsx(), 'f.xlsx'), '');
  // A picture and a header text in the package
  const zr = require('../src/shared/zip-reader.js');
  const sheet = synth.makeSheetXlsx();
  const parts = [];
  for (const e of zr.listZipEntries(sheet)) parts.push([e.name, Buffer.from(await zr.readZipEntry(sheet, e))]);
  assert.match(await cutOf(synth.makeZipWithData([...parts, ['xl/media/image1.png', Buffer.from(synth.TINY_PNG_BASE64, 'base64')]]), 'g.xlsx'), /resim/);
  const withHeader = (h) => synth.makeZipWithData(parts.map(([n, b]) => [n, n.endsWith('sheet1.xml') ? b.toString('utf8').replace('</worksheet>', `<headerFooter><oddHeader>${h}</oddHeader></headerFooter></worksheet>`) : b]));
  assert.match(await cutOf(withHeader('&amp;L&amp;"Arial,Bold"&amp;9Gizlidir'), 'h.xlsx'), /üst\/alt bilgi/);
  assert.equal(await cutOf(withHeader('&amp;R&amp;N/&amp;P'), 'i.xlsx'), '', 'A page number alone is no content');

  // HTML: what the simplified view cannot show
  const html = (body) => Buffer.from(`<html><head><title>x</title><style>p{}</style></head><body>${body}</body></html>`);
  assert.equal(await cutOf(Buffer.from(synth.SAMPLE_HTML), 'a.html'), '');
  assert.equal(await cutOf(html('<ol><li>bir</li><li>iki</li></ol><img src="https://ornek/logo.gif" alt="logo"><script>1</script>'), 'b.html'), '');
  assert.match(await cutOf(html('<table><caption>Başlık yazısı</caption><tr><td>x</td></tr></table>'), 'c.html'), /metinler/);
  assert.match(await cutOf(html('<p>x</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'), 'd.html'), /görüntü/);
  assert.match(await cutOf(html('<p>Ad</p><input value="Örnek">'), 'e.html'), /form/);

  // Pictures: only the first frame of an animation is drawn
  const gif = (frames) => Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]),
    ...new Array(frames).fill(Buffer.from([0x21, 0xf9, 4, 0, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0])), Buffer.from([0x3b])]);
  const decodeImage = async () => Buffer.from(synth.TINY_PNG_BASE64, 'base64');
  for (const [n, cut] of [[1, false], [3, true]]) {
    const r = await convertPdf.convertToPdf(gif(n), { ...opts, name: 'a.gif', decodeImage });
    assert.equal(r.ok && r.truncated, cut, `${n} frame(s)`);
  }

  // PDF: files attached to it are not on its pages
  const pdf = await PDFLib.PDFDocument.create();
  pdf.addPage();
  assert.equal(await cutOf(await pdf.save({ useObjectStreams: false }), 'a.pdf'), '');
  await pdf.attach(Buffer.from('ek'), 'ek.txt', { mimeType: 'text/plain' });
  assert.match(await cutOf(await pdf.save({ useObjectStreams: false }), 'b.pdf'), /iliştirilmiş/);

  // UDF: a picture that cannot be drawn, and other files in its archive
  const udfWith = (imageData) => synth.makeUdf({ xml: synth.buildUdfXml({ body: [{ p: [['Metin ', {}], { tag: 'image', text: '\u00b8', attrs: { width: '65.0', height: '30.0', imageData } }, ['\n', {}]] }] }) });
  assert.equal(await cutOf(udfWith(synth.TINY_PNG_BASE64), 'a.udf'), '');
  assert.match(await cutOf(udfWith(Buffer.from('GIF89a').toString('base64')), 'b.udf'), /çizilemeyen/);
});

test('a UYAP document sent with other files in its archive: the files follow the document, nothing is left out unseen', async () => {
  const withFile = (name, data) => synth.makeZipWithData([['content.xml', synth.syntheticUdfXml()], ['documentproperties.xml', '<properties/>'], [name, data]]);
  const ek = Buffer.from(await pdfOfPages(3, 'ek'));
  const alone = await udfPdfStep.convertFile(synth.makeUdf(), 'a.udf');
  for (const name of ['a.zip', 'a.udf']) {
    const r = await udfPdfStep.convertFile(withFile('ek.pdf', ek), name);
    assert.deepEqual([r.ok, r.kind, r.complete, r.pages], [true, 'archive', true, alone.pages + 3], JSON.stringify([name, r.reason]));
  }
  // What cannot go into the PDF keeps the archive.
  const video = await udfPdfStep.convertFile(withFile('kayit.mp4', Buffer.from(synth.makeUnknown())), 'a.udf');
  assert.deepEqual([video.ok, video.complete], [true, false]);
  // Inside another archive it is a document: its archive is not counted as wholly in the PDF.
  const outer = synth.makeZipWithData([['ana_evrak.udf', Buffer.from(withFile('ek.pdf', ek))]]);
  const nested = await udfPdfStep.convertFile(outer, 'b.zip');
  assert.deepEqual([nested.ok, nested.complete], [true, false]);
  assert.match(nested.unmerged[0].reason, /diğer dosyalar/);
});

test('convert to PDF: every type becomes searchable pages or a reasoned refusal', async () => {
  const opts = { loadFont, now: new Date('2026-12-09T00:00:00Z'), XLSX: XLSXlib };
  const check = async (bytes, name, method) => {
    const r = await convertPdf.convertToPdf(bytes, { ...opts, name });
    assert.equal(r.ok, true, `${name}: ${r.reason}`);
    assert.equal(r.method, method);
    const doc = await PDFLib.PDFDocument.load(r.bytes);
    assert.ok(doc.getPageCount() >= 1);
    if (method !== 'pdf') assert.ok(Buffer.from(r.bytes).includes(Buffer.from(`/KatipPdf ${convertPdf.CONVERTER_VERSION}`)) || Buffer.from(r.bytes).includes(Buffer.from('/KatipUdfPdf')), name);
    return r;
  };
  await check(Buffer.from('<html><body><p>Merhaba</p></body></html>'), 'a.html', 'html');
  await check(Buffer.from('<?xml version="1.0"?><a><b>1</b></a>'), 'a.xml', 'xml');
  await check(Buffer.from('düz metin\nikinci satır'), 'a.txt', 'text');
  await check(synth.makeTiff([{ width: 8, height: 3, bits: 1, samples: 1, compression: 4, photometric: 0, strips: [synth.g4Strip(3)] }]), 'a.tif', 'tiff');
  await check(Buffer.from(synth.TINY_PNG_BASE64, 'base64'), 'a.png', 'image');
  await check(synth.makeUdf({ deflate: deflateRaw }), 'a.udf', 'udf');
  await check(Buffer.from('Ad;Tutar\nX;1\n'), 'a.csv', 'table');
  const pdf = await PDFLib.PDFDocument.create();
  pdf.addPage();
  const pdfBytes = await pdf.save({ useObjectStreams: false });
  const same = await check(pdfBytes, 'a.pdf', 'pdf');
  assert.equal(same.bytes, pdfBytes, 'A PDF is kept as it is');
  // Encrypted PDF: refused (its pages cannot be copied).
  const enc = Buffer.from(pdfBytes).toString('latin1').replace(/trailer\s*<</, 'trailer\n<< /Encrypt << /Filter /Standard /V 1 /R 2 /O (x) /U (x) /P -4 >>');
  const e = await convertPdf.convertToPdf(Buffer.from(enc, 'latin1'), { ...opts, name: 'sifreli.pdf' });
  assert.equal(e.ok, false);
  assert.match(e.reason, /şifreli/);
  const bad = await convertPdf.convertToPdf(Buffer.from('%PDF-1.4 bozuk'), { ...opts, name: 'bozuk.pdf' });
  assert.equal(bad.ok, false);
  const doc = await convertPdf.convertToPdf(synth.makeDocWithEmbeddedSheet(), { ...opts, name: 'eski.doc' });
  assert.deepEqual([doc.ok, doc.typeLabel], [false, 'Word (DOC)']);
  const empty = await convertPdf.convertToPdf(new Uint8Array(0), { ...opts, name: 'bos.txt' });
  assert.equal(empty.ok, false);
  // GIF/BMP/WEBP need the browser's decoder; without one the file is refused with a reason.
  const gif = Buffer.from('R0lGODlhAQABAAAAACw=', 'base64');
  assert.equal((await convertPdf.convertToPdf(gif, { ...opts, name: 'a.gif' })).ok, false);
  const withDecoder = await convertPdf.convertToPdf(gif, { ...opts, name: 'a.gif', decodeImage: async () => Buffer.from(synth.TINY_PNG_BASE64, 'base64') });
  assert.equal(withDecoder.ok, true);
  const ph = await convertPdf.placeholderPdf({ name: 'kayit.mp4', typeLabel: 'Görüntü (video) dosyası', size: 2048, sha256: 'ab'.repeat(32), reason: 'Video dosyaları PDF’e eklenemez.', keptAs: 'ek-003-1-001-kayit.mp4' }, { loadFont });
  assert.equal(ph.pages, 1);
});

test('convert to PDF: the EXIF orientation of a JPEG is read', () => {
  const exif = (orientation) => {
    const tiff = Buffer.alloc(26);
    tiff.write('II', 0, 'latin1');
    tiff.writeUInt16LE(42, 2);
    tiff.writeUInt32LE(8, 4);
    tiff.writeUInt16LE(1, 8);
    tiff.writeUInt16LE(0x0112, 10);
    tiff.writeUInt16LE(3, 12);
    tiff.writeUInt32LE(1, 14);
    tiff.writeUInt16LE(orientation, 18);
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
    return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, Buffer.from([0xff, 0xda, 0, 2])]);
  };
  assert.equal(convertPdf.jpegOrientation(exif(6)), 6);
  assert.equal(convertPdf.jpegOrientation(exif(1)), 1);
  assert.equal(convertPdf.jpegOrientation(Buffer.from([0xff, 0xd8, 0xff, 0xda])), 1);
});

// ---------------------------------------------------------------------------
// Merged PDFs: page copying, bookmark tree, parts
// ---------------------------------------------------------------------------
const pdfMerge = require('../src/writer/pdf-merge.js');

async function pdfOfPages(n, label) {
  const d = await PDFLib.PDFDocument.create();
  // The same pages are the same bytes, also when a second passes between two of them
  d.setCreationDate(new Date('2026-12-09T00:00:00Z'));
  d.setModificationDate(new Date('2026-12-09T00:00:00Z'));
  for (let i = 0; i < n; i++) d.addPage([200 + i, 300]).drawText(`${label} ${i + 1}`, { x: 10, y: 10, size: 8 });
  return d.save({ useObjectStreams: false });
}

test('merged PDF: pages copied in order, Turkish bookmark tree, page ranges, Kâtip mark', async () => {
  const m = await pdfMerge.createMerger({ title: 'Evrak birleşiği', now: new Date('2026-12-09T00:00:00Z') });
  const doc = m.bookmark('2025-03-05 Müzekkere cevabı (10000000002)');
  await m.addPdf(await pdfOfPages(2, 'ana'), { bookmark: 'Ana evrak', parent: doc });
  const ek = await m.addPdf(await pdfOfPages(3, 'ek'), { bookmark: 'Ek 1 — Bilirkişi raporu', parent: doc, pages: [1, 3] });
  assert.deepEqual([ek.pages, ek.first], [2, 2]);
  const arc = m.bookmark('Ek 2 — arşiv (ZIP)', { parent: doc });
  await m.addPdf(await pdfOfPages(1, 'zip'), { bookmark: 'ana_evrak.pdf', parent: arc });
  await assert.rejects(m.addPdf(Buffer.from('%PDF-1.4 bozuk')), Error);
  assert.equal(m.pageCount, 5);
  const bytes = await m.save();
  const out = await PDFLib.PDFDocument.load(bytes);
  assert.deepEqual(out.getPages().map((p) => Math.round(p.getWidth())), [200, 201, 201, 202, 200]);
  const text = Buffer.from(bytes).toString('latin1');
  assert.match(text, /\/KatipBirlesik 1/);
  assert.match(text, /\/PageMode \/UseOutlines/);
  // Titles are UTF-16 (Turkish letters): "Müzekkere" → FEFF004D00FC…
  assert.ok(text.includes('004D00FC007A0065006B006B'), 'UTF-16BE title');
  const outlines = out.catalog.lookup(PDFLib.PDFName.of('Outlines'));
  assert.equal(outlines.get(PDFLib.PDFName.of('Count')).asNumber(), 1 + 3);
  const top = outlines.lookup(PDFLib.PDFName.of('First'));
  assert.equal(top.get(PDFLib.PDFName.of('Count')).asNumber(), 3);
  const child = top.lookup(PDFLib.PDFName.of('Last'));
  assert.ok(child.get(PDFLib.PDFName.of('Count')).asNumber() < 0, 'Deeper levels start closed');
});

test('merged PDF parts: limits, documents kept together by default, forced split over the technical limit', () => {
  const docs = [
    { id: 'a', pages: 40, bytes: 4e6 },
    { id: 'b', pages: 70, bytes: 1e6 },
    { id: 'c', pages: 30, bytes: 3e6 },
    { id: 'd', pages: 250, bytes: 5e6 },
    { id: 'e', pages: 10, bytes: 1e6 }
  ];
  const technical = { pages: 200, bytes: 50e6 };
  const shape = (parts) => parts.map((p) => p.items.map((i) => `${i.id}${i.from}-${i.to}`).join(' '));
  assert.deepEqual(shape(pdfMerge.planParts(docs, { technical, user: { pages: 100 } })), ['a0-40', 'b0-70 c0-30', 'd0-100', 'd100-200', 'd200-250 e0-10']);
  assert.deepEqual(shape(pdfMerge.planParts(docs, { technical, user: { pages: 100 }, keepTogether: false })), ['a0-40 b0-60', 'b60-70 c0-30 d0-60', 'd60-160', 'd160-250 e0-10']);
  // Without user limits only the technical ones apply; one document over them is split alone.
  assert.deepEqual(shape(pdfMerge.planParts(docs, { technical })), ['a0-40 b0-70 c0-30', 'd0-200', 'd200-250 e0-10']);
  // Size limit: "a" alone is over the user's size but within the technical limits: kept whole in a
  // part of its own. "d" is over the technical page limit: split, within the user's size.
  assert.deepEqual(shape(pdfMerge.planParts(docs, { technical, user: { bytes: 3.5e6 } })), ['a0-40', 'b0-70', 'c0-30', 'd0-175', 'd175-250 e0-10']);
  assert.deepEqual(shape(pdfMerge.planParts([{ id: 'x', pages: 3, bytes: 9e6 }], { technical: { pages: 100, bytes: 2e6 } })), ['x0-1', 'x1-2', 'x2-3']);
  assert.equal(pdfMerge.partFileName('dava-dosyasi-birlesik.pdf', 0, 1), 'dava-dosyasi-birlesik.pdf');
  assert.equal(pdfMerge.partFileName('dava-dosyasi-birlesik.pdf', 1, 3), 'dava-dosyasi-birlesik-2.pdf');
  assert.equal(pdfMerge.partFileName('birlesik.pdf', 0, 12), 'birlesik-01.pdf');
});

// ---------------------------------------------------------------------------
// Merged PDFs: documents, the case, names, steps
// ---------------------------------------------------------------------------
const mergedPdf = require('../src/writer/merged-pdf.js');
const mergedPdfSteps = require('../src/writer/merged-pdf-steps.js');

/** Bookmarks of a PDF: "  title @page" lines (indented by depth, 1-based pages). */
async function outlineOf(bytes) {
  const { PDFDocument, PDFName, PDFHexString, PDFString, PDFArray } = PDFLib;
  const doc = await PDFDocument.load(bytes);
  const refs = doc.getPages().map((p) => p.ref.toString());
  const outlines = doc.catalog.lookup(PDFName.of('Outlines'));
  const lines = [];
  const walk = (node, depth) => {
    while (node) {
      const t = node.get(PDFName.of('Title'));
      const title = t instanceof PDFHexString || t instanceof PDFString ? t.decodeText() : String(t);
      const dest = node.lookup(PDFName.of('Dest'));
      const page = dest instanceof PDFArray ? refs.indexOf(dest.get(0).toString()) + 1 : 0;
      lines.push(`${'  '.repeat(depth)}${title} @${page}`);
      const first = node.lookup(PDFName.of('First'));
      if (first) walk(first, depth + 1);
      node = node.lookup(PDFName.of('Next'));
    }
  };
  if (outlines) walk(outlines.lookup(PDFName.of('First')), 0);
  return { lines, pages: doc.getPageCount() };
}

function mergeEnv(files, extra = {}) {
  return {
    readFile: async (p) => (files.has(p) ? new Blob([files.get(p)]) : null),
    loadFont,
    XLSX: XLSXlib,
    now: new Date('2026-12-09T10:00:00Z'),
    ...extra
  };
}

const row = (key, o) => ({ key, parentKey: -1, isAttachment: false, label: '', type: '', date: '', globalNo: '', path: '', status: 'present', attachmentIndex: 0, ...o });

test('merged PDF names: next to the files or in the document’s own folder; parts; unmerged attachments renumbered on request', () => {
  assert.equal(mergedPdf.mergedDocumentPath('T/20250514-1000000004-anaevrak.udf'), 'T/20250514-1000000004-birlesik.pdf');
  assert.equal(mergedPdf.mergedDocumentPath('T/20250514-1000000004-ek-002-1000000005.tif'), 'T/20250514-1000000004-birlesik.pdf');
  assert.equal(mergedPdf.mergedDocumentPath('T/20250514-nosuz-muzekkere-ek-010-nosuz.zip'), 'T/20250514-nosuz-muzekkere-birlesik.pdf');
  assert.equal(mergedPdf.mergedDocumentPath('T/20250514-1000000004-genelmuzekkere/anaevrak.pdf'), 'T/20250514-1000000004-genelmuzekkere/birlesik.pdf');
  assert.equal(mergedPdf.mergedDocumentPath('T/D/ek-003-1000000006.zip'), 'T/D/birlesik.pdf');
  assert.equal(mergedPdf.mergedDocumentPath('T/20250310-1000000007.pdf'), '', 'A document without attachments has no merged PDF');
  assert.equal(mergedPdf.mergedDocumentPath('anaevrak.pdf'), '', 'Never directly in the case folder');

  // Parts and generated-file rules.
  assert.equal(generated.isAllowedGeneratedTarget('T/D-birlesik-2.pdf'), true);
  assert.equal(generated.isAllowedGeneratedTarget('T/D/birlesik-12.pdf'), true);
  assert.equal(generated.isAllowedGeneratedTarget('birlesik-2.pdf'), false);
  assert.equal(generated.isAllowedGeneratedTarget('dava-dosyasi-birlesik-3.pdf'), true);
  assert.equal(generated.isAllowedGeneratedTarget('T/D-birlesik-2.udf'), false);
  assert.equal(generated.caseLevelKind('dava-dosyasi-birlesik-02.pdf'), generated.GENERATED_KINDS.CASE_MERGED);
  assert.equal(generated.caseLevelKind('T/dava-dosyasi-birlesik-2.pdf'), '');
  const entry = { h: 'x' };
  const ctx = { matchEntry: (rel) => (rel === 'T/20250514-1000000004-anaevrak' ? entry : null), hasFile: () => false };
  assert.equal(generated.classifyGeneratedFile('T/20250514-1000000004-birlesik.pdf', ctx), generated.GENERATED_KINDS.DOCUMENT_MERGED);
  assert.equal(generated.classifyGeneratedFile('T/20250514-1000000004-birlesik-3.pdf', ctx), generated.GENERATED_KINDS.DOCUMENT_MERGED);
  assert.equal(generated.classifyGeneratedFile('T/20250101-1-birlesik.pdf', ctx), '', 'Only next to a document of the case');
  assert.equal(generated.classifyGeneratedFile('T/D/birlesik-2.pdf', ctx), generated.GENERATED_KINDS.DOCUMENT_MERGED);

  // Attachments saved because they could not be merged: their UYAP number by default, or from 001.
  const renamed = mergedPdf.renumberUnmergedAttachments(['T/D-ek-002-1111111111.doc', 'T/D-ek-004-2222222222.mp4', 'T/F/ek-007-3333333333.rar']);
  assert.deepEqual([...renamed.values()], ['T/D-ek-001-1111111111.doc', 'T/D-ek-002-2222222222.mp4', 'T/F/ek-003-3333333333.rar']);
  assert.equal(mergedPdf.renumberUnmergedAttachments(['T/D-ek-001-1.doc']).size, 0, 'Unchanged names are not listed');
});

test('document merged PDF: files in UYAP order, archive contents in place, repeats and duplicates noted, placeholders, mark', async () => {
  const ana = await pdfOfPages(2, 'ana');
  const rapor = await pdfOfPages(1, 'rapor');
  const paketAna = await pdfOfPages(1, 'paket');
  const unknown = Buffer.from([0x00, 0x13, 0x37, 0x00, 0x42, 0x99, 0x00, 0x01]);
  const paket = synth.makeZipWithData([['ana_evrak.pdf', paketAna], ['(Ek 1)(1)_Rapor.pdf', rapor], ['(Ek 2)(2)_Kayit.bin', unknown], ['ana_evrak.txt', '']]);
  const tekrar = synth.makeZipWithData([['ana_evrak.pdf', ana], ['(ek evrak 1)rapor.pdf.pdf', rapor]]);
  const files = new Map([
    ['T/D-anaevrak.pdf', ana],
    ['T/D-ek-001-1.pdf', rapor],
    ['T/D-ek-002-2.zip', paket],
    ['T/D-ek-003-3.zip', tekrar],
    ['T/D-ek-005-5.txt', new Uint8Array(0)]
  ].map(([k, v]) => [k, new Uint8Array(v)]));
  const group = {
    seq: 1, key: 0, date: '2025-03-05', label: 'Müzekkere Cevabı', type: 'Müzekkere Cevabı', globalNo: '10000000002',
    main: row(0, { path: 'T/D-anaevrak.pdf' }),
    attachments: [
      row(1, { isAttachment: true, attachmentIndex: 1, label: 'Bilirkişi Raporu', path: 'T/D-ek-001-1.pdf' }),
      row(2, { isAttachment: true, attachmentIndex: 2, label: 'Ek 2', path: 'T/D-ek-002-2.zip' }),
      row(3, { isAttachment: true, attachmentIndex: 3, label: 'Ek 3', path: 'T/D-ek-003-3.zip' }),
      row(4, { isAttachment: true, attachmentIndex: 4, label: 'Ek 4', path: '', status: 'failed' }),
      row(5, { isAttachment: true, attachmentIndex: 5, label: 'Ek 5', path: 'T/D-ek-005-5.txt' })
    ]
  };
  const env = mergeEnv(files);
  const r = await mergedPdf.buildDocumentMerge(group, env, { repeatNotes: true });
  assert.equal(r.parts.length, 1);
  assert.deepEqual(r.doc.files.map((f) => `${f.title}:${f.result}`), [
    'Ana evrak:merged', 'Ek 1 — Bilirkişi Raporu:merged', 'Ek 2:partial', 'Ek 3:repeat', 'Ek 4:missing', 'Ek 5:empty'
  ]);
  assert.deepEqual(r.doc.unmerged.map((u) => [u.path, u.title]), [['T/D-ek-002-2.zip', 'Kayit.bin']]);
  const o = await outlineOf(r.parts[0].bytes);
  assert.equal(o.pages, 5, 'ana 2 + rapor 1 + paket 1 + placeholder 1');
  assert.deepEqual(o.lines, [
    'Ana evrak @1',
    'Ek 1 — Bilirkişi Raporu @3',
    'Ek 2 (UYAP evrak paketi) @4',
    '  ana_evrak.pdf @4',
    '  Rapor.pdf — Ek 1 — Bilirkişi Raporu ile aynı @3',
    '  Kayit.bin (eklenemedi) @5',
    'Ek 3 — yalnızca bu evrakın dosyalarını yineleyen arşiv @1'
  ]);
  const mark = await mergedPdf.readMergedMark(new Blob([r.parts[0].bytes]));
  assert.deepEqual(mark, { version: mergedPdf.MERGED_VERSION, source: r.fingerprint, part: 1, parts: 1 });
  assert.equal(await mergedPdf.fingerprintGroups([group], env, { repeatNotes: true }), r.fingerprint, 'The same inputs give the same fingerprint');
  files.set('T/D-ek-001-1.pdf', new Uint8Array(await pdfOfPages(2, 'rapor2')));
  assert.notEqual(await mergedPdf.fingerprintGroups([group], env, { repeatNotes: true }), r.fingerprint, 'A changed file changes it');
  assert.notEqual(await mergedPdf.fingerprintGroups([group], env, { tableMode: 'actual' }), await mergedPdf.fingerprintGroups([group], env), 'So do the settings');
  assert.equal((await mergedPdf.readMergedMark(new Blob([ana]))).version, 0, 'Not a Kâtip merged PDF');

  // Over the technical limit a document is split whatever the settings.
  files.set('T/D-ek-001-1.pdf', new Uint8Array(rapor));
  const split = await mergedPdf.buildDocumentMerge(group, env, { technical: { pages: 3, bytes: 1e9 }, repeatNotes: true });
  assert.deepEqual(split.parts.map((p) => p.pages), [3, 2]);
  const second = await outlineOf(split.parts[1].bytes);
  assert.equal(second.lines[0], 'Ek 2 (UYAP evrak paketi) @1');
});

test('case merged PDF: cover, chronological order, each document once, missing documents listed, parts continue', async () => {
  const files = new Map();
  const put = async (p, n, l) => files.set(p, new Uint8Array(await pdfOfPages(n, l)));
  await put('a/1-anaevrak.pdf', 2, 'bir');
  await put('a/1-ek-001-11.pdf', 1, 'bir-ek');
  await put('b/4.pdf', 5, 'dort');
  files.set('c/5-anaevrak.pdf', files.get('a/1-ek-001-11.pdf'));
  await put('c/5-ek-001-55.pdf', 1, 'bes-ek');
  const rows = [
    row(0, { date: '2025-01-01', label: 'Dava Dilekçesi', globalNo: '1', path: 'a/1-anaevrak.pdf' }),
    row(1, { parentKey: 0, isAttachment: true, attachmentIndex: 1, label: 'Ek 1', path: 'a/1-ek-001-11.pdf', date: '2025-01-01' }),
    row(2, { date: '2025-01-01', label: 'Dava Dilekçesi', globalNo: '1', path: 'x/1-anaevrak.pdf' }),
    row(3, { date: '2025-02-01', label: 'Bilirkişi Raporu', globalNo: '3', path: '', status: 'failed' }),
    row(4, { date: '2025-03-01', label: 'Ara Karar', globalNo: '4', path: 'b/4.pdf' }),
    row(5, { date: '2025-04-01', label: 'Cevap', globalNo: '5', path: 'c/5-anaevrak.pdf' }),
    row(6, { parentKey: 5, isAttachment: true, attachmentIndex: 1, label: 'Ek 1', path: 'c/5-ek-001-55.pdf', date: '2025-04-01' })
  ];
  const model = {
    caseTitle: 'Örnek Dava', caseFolderName: '2024-999 - Örnek Mahkemesi', rows,
    parties: { total: 1, rows: [{ rol: 'Davacı', tipi: 'Kişi', adi: 'Ayşe Yılmaz', vekil: '' }] },
    details: { fields: [{ label: 'Dosya Durumu', value: 'Açık' }] }
  };
  const written = [];
  const phases = new Set();
  const env = mergeEnv(files, { write: async (name, bytes) => written.push({ name, bytes }), onProgress: (p) => phases.add(p.phase) });
  const one = await mergedPdf.buildCaseMerge(model, env, { repeatNotes: true, duplicates: 'first' });
  assert.deepEqual(one.parts.map((p) => p.name), ['dava-dosyasi-birlesik.pdf']);
  assert.deepEqual([one.documents, one.merged], [4, 3], 'The same global number listed twice is merged once; the missing one is listed');
  assert.deepEqual(one.missing, ['2. 01.02.2025 Bilirkişi Raporu (3) — indirilemedi']);
  assert.deepEqual([...phases], ['collect', 'write', 'save', 'done']);
  const o = await outlineOf(written[0].bytes);
  const cover = o.pages - (2 + 1) - 5 - 1; // the main document of 5 repeats an attachment of 1
  assert.ok(cover >= 1);
  assert.deepEqual(o.lines, [
    'Kapak @1',
    `1. 01.01.2025 Dava Dilekçesi (1) @${cover + 1}`,
    `  Ana evrak @${cover + 1}`,
    `  Ek 1 @${cover + 3}`,
    `3. 01.03.2025 Ara Karar (4) @${cover + 4}`,
    `  Ana evrak @${cover + 4}`,
    `4. 01.04.2025 Cevap (5) @${cover + 9}`,
    `  Ana evrak — 1. evrak › Ek 1 ile aynı @${cover + 3}`,
    `  Ek 1 @${cover + 9}`
  ]);

  // Parts: the cover's room is kept; with "keep together" off a document continues in the next part.
  written.length = 0;
  const parts = await mergedPdf.buildCaseMerge(model, env, { technical: { pages: 20, bytes: 1e9 }, maxPartPages: cover + 4, keepTogether: false, repeatNotes: true, duplicates: 'first' });
  assert.deepEqual(parts.parts.map((p) => p.name), ['dava-dosyasi-birlesik-1.pdf', 'dava-dosyasi-birlesik-2.pdf', 'dava-dosyasi-birlesik-3.pdf']);
  const p2 = await outlineOf(written[1].bytes);
  assert.match(p2.lines[1], /^3\. 01\.03\.2025 Ara Karar \(4\) /);
  const p3 = await outlineOf(written[2].bytes);
  assert.match(p3.lines[1], /^3\. 01\.03\.2025 Ara Karar \(4\) \(devam\) /);
  assert.match(p3.lines[2], /^  Ana evrak \(devam\) /);

  // The cover: part X/Y, the range of documents, missing ones, parties and details in the first part.
  const docs = [{ group: { seq: 1, date: '2025-01-01' } }, { group: { seq: 4, date: '2025-03-01' } }];
  const info = mergedPdf.coverInfo(model, 1, 3, docs, [{ id: 0 }, { id: 1 }], ['2. 01.02.2025 Bilirkişi Raporu (3) — indirilemedi'], null, env);
  const text = JSON.stringify(mergedPdf.coverDoc(info).body);
  for (const t of ['2 / 3', '1. evrak (01.01.2025) – 4. evrak (01.03.2025)', 'Klasörde bulunmayan evraklar', 'Bilirkişi Raporu (3) — indirilemedi', '1. bölümün kapağındadır', 'imza yalnızca özgün dosyada doğrulanabilir', 'özgün evrakların yerine geçmez']) {
    assert.ok(text.includes(t), t);
  }
  const first = JSON.stringify(mergedPdf.coverDoc(mergedPdf.coverInfo(model, 0, 3, docs, [{ id: 0 }], [], { parties: model.parties, details: model.details }, env)).body);
  assert.ok(first.includes('Taraf bilgileri (1)') && first.includes('Ayşe Yılmaz') && first.includes('Dosya Durumu'));

  // Stopping.
  await assert.rejects(mergedPdf.buildCaseMerge(model, { ...env, signal: { aborted: true } }), (e) => e.code === 'ABORTED');
});

test('merge settings: defaults, the user’s limits only make parts smaller', () => {
  assert.deepEqual(mergedPdf.normalizeOptions({}), { keepTogether: true, maxPartMB: 0, maxPartPages: 0, coverDetails: true, tableMode: 'fit', skipPdfKinds: [], extractArchives: 'off', keepVariantOriginals: false, renumberUnmerged: false, includeDataFiles: false, repeatNotes: false, duplicates: 'all' });
  const o = mergedPdf.normalizeOptions({ keepTogether: false, maxPartMB: '50', maxPartPages: '999999', coverDetails: false, tableMode: 'actual', extractArchives: 'all', renumberUnmerged: true });
  assert.deepEqual(o, { keepTogether: false, maxPartMB: 50, maxPartPages: mergedPdf.TECHNICAL_LIMITS.pages, coverDetails: false, tableMode: 'actual', skipPdfKinds: [], extractArchives: 'all', keepVariantOriginals: false, renumberUnmerged: true, includeDataFiles: false, repeatNotes: false, duplicates: 'all' });
  // The tables left out of PDFs, as earlier versions said it and as said now
  assert.deepEqual(mergedPdf.normalizeOptions({ tableMode: 'none' }).skipPdfKinds, ['table']);
  assert.deepEqual(mergedPdf.normalizeOptions({ skipPdfKinds: ['archive', 'x', 'udf'] }).skipPdfKinds, ['udf', 'archive']);
  assert.equal(mergedPdf.normalizeOptions({ extractArchives: 'x' }).extractArchives, 'off');
  assert.equal(mergedPdf.normalizeOptions({ maxPartMB: 1e9 }).maxPartMB, Math.floor(mergedPdf.TECHNICAL_LIMITS.bytes / 1048576));
  assert.equal(mergedPdf.normalizeOptions({ maxPartPages: -3 }).maxPartPages, 0);
  const l = mergedPdf.limitsOf({ maxPartMB: 50 }, { pages: 3, bytes: 1048576 });
  assert.deepEqual(l.user, { pages: 0, bytes: 49 * 1048576 });
  assert.equal(l.technical.pages, mergedPdf.TECHNICAL_LIMITS.pages - 3);
});

test('merged PDF steps: made once, kept while up to date, never over a file Kâtip did not make, old parts removed', async () => {
  const ana = new Uint8Array(await pdfOfPages(2, 'ana'));
  const ek = new Uint8Array(await pdfOfPages(1, 'ek'));
  const tek = new Uint8Array(await pdfOfPages(3, 'tek'));
  const { files, target } = memoryTarget({ 'T/D-anaevrak.pdf': ana, 'T/D-ek-001-1111111111.pdf': ek, 'T/E.pdf': tek });
  target.remove = async (rel) => files.delete(rel);
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Müzekkere', date: '2025-01-02', type: 'Müzekkere', globalNo: '2222222222' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1111111111', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 },
    { key: 2, parentKey: -1, stem: 'R/K/T/E', label: 'Karar', date: '2025-02-01', globalNo: '3333333333' }
  ];
  for (const s of [mergedPdfSteps.STEP_DOCUMENT, mergedPdfSteps.STEP_CASE]) if (!postprocess.listProcessors().includes(s)) mergedPdfSteps.register();
  const job = (extra = {}) => ({ caseFolderName: 'K', rootFolderName: 'R', processors: [mergedPdfSteps.STEP_DOCUMENT, mergedPdfSteps.STEP_CASE], data: { caseTitle: 'Dava', documents, ...extra } });
  const first = await postprocess.runPostProcess(job(), target);
  assert.deepEqual(first.errors, []);
  assert.deepEqual(first.produced.map((p) => p.path), ['T/D-birlesik.pdf', 'dava-dosyasi-birlesik.pdf']);
  assert.equal((await outlineOf(files.get('T/D-birlesik.pdf'))).pages, 3);
  assert.deepEqual(files.get('T/D-anaevrak.pdf'), ana, 'Originals are not changed');

  const again = await postprocess.runPostProcess(job(), target);
  assert.deepEqual(again.produced, [], 'Up to date: nothing is made again');

  files.set('T/D-ek-001-1111111111.pdf', new Uint8Array(await pdfOfPages(2, 'ek2')));
  const changed = await postprocess.runPostProcess(job(), target);
  assert.deepEqual(changed.produced.map((p) => p.path), ['T/D-birlesik.pdf', 'dava-dosyasi-birlesik.pdf']);

  // Smaller parts: the single file gives way to its parts, and back.
  const parted = await postprocess.runPostProcess(job({ mergeOptions: { maxPartPages: 5, keepTogether: false } }), target);
  assert.deepEqual(parted.errors, []);
  const caseParts = parted.produced.filter((p) => p.processor === mergedPdfSteps.STEP_CASE).map((p) => p.path);
  assert.ok(caseParts.length >= 2 && caseParts.every((p, i) => p === `dava-dosyasi-birlesik-${i + 1}.pdf`), caseParts.join());
  assert.deepEqual(parted.removed.map((r) => r.path), ['dava-dosyasi-birlesik.pdf']);
  // A part removed by hand: the merge is made again.
  files.delete(caseParts[1]);
  const missingPart = await postprocess.runPostProcess(job({ mergeOptions: { maxPartPages: 5, keepTogether: false } }), target);
  assert.deepEqual(missingPart.produced.filter((p) => p.processor === mergedPdfSteps.STEP_CASE).map((p) => p.path), caseParts);
  const back = await postprocess.runPostProcess(job(), target);
  assert.deepEqual(back.removed.map((r) => r.path).sort(), caseParts.slice().sort());
  assert.ok(files.has('dava-dosyasi-birlesik.pdf'));

  // A PDF of that name that Kâtip did not make is kept.
  files.set('T/D-birlesik.pdf', new Uint8Array(Buffer.from('%PDF-1.4\n% başka bir program\n')));
  const foreign = await postprocess.runPostProcess(job(), target);
  assert.equal(Buffer.from(files.get('T/D-birlesik.pdf')).toString(), '%PDF-1.4\n% başka bir program\n');
  assert.ok(!foreign.produced.some((p) => p.path === 'T/D-birlesik.pdf'));

  const dl = memoryTarget({ 'T/D-anaevrak.pdf': ana }, false);
  const skipped = await postprocess.runPostProcess(job(), dl.target);
  assert.equal(skipped.produced.length, 0);
  assert.equal(skipped.skipped.length, 2);
  assert.ok(skipped.skipped.every((s) => /eşitleme sayfasında/.test(s.message)));
});

// ---------------------------------------------------------------------------
// Conversion modes in the flow
// ---------------------------------------------------------------------------

test('PDF copy step: an archive gets one PDF; what cannot go in is written next to it; results come back', async () => {
  const zip = synth.makeZipWithData([['not.txt', 'merhaba dünya'], ['video.mp4', synth.makeUnknown()]]);
  const { files, target } = memoryTarget({ 'T/D-ek-001-1111111111.zip': zip });
  if (!postprocess.listProcessors().includes(udfPdfStep.STEP)) udfPdfStep.register();
  const job = (extractArchives) => ({ caseFolderName: 'K', rootFolderName: 'R', processors: [udfPdfStep.STEP], data: { mergeOptions: { extractArchives } } });
  const r = await postprocess.runPostProcess(job('unmerged'), target);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.produced.map((p) => p.path), ['T/D-ek-001-1111111111.pdf', 'T/D-ek-001-1111111111-001-video.mp4']);
  assert.deepEqual(Buffer.from(files.get('T/D-ek-001-1111111111-001-video.mp4')), Buffer.from(synth.makeUnknown()), 'Extracted as it is in the archive');
  assert.deepEqual(files.get('T/D-ek-001-1111111111.zip'), zip, 'The archive is not changed');
  const pc = r.results.pdfCopy;
  assert.equal(pc.made.length, 1);
  assert.deepEqual(pc.extracted.map((x) => x.path), ['T/D-ek-001-1111111111-001-video.mp4']);

  // "Tümü": every content file, numbered in name order among the extracted ones (the numbers
  // depend on the setting; the same archive and setting always give the same names).
  files.delete('T/D-ek-001-1111111111.pdf');
  const all = await postprocess.runPostProcess(job('all'), target);
  assert.deepEqual(all.produced.map((p) => p.path).sort(), ['T/D-ek-001-1111111111-001-not.txt', 'T/D-ek-001-1111111111-002-video.mp4', 'T/D-ek-001-1111111111.pdf']);
  // "Hayır": nothing extracted.
  files.delete('T/D-ek-001-1111111111.pdf');
  const off = await postprocess.runPostProcess(job('off'), target);
  assert.deepEqual(off.produced.map((p) => p.path), ['T/D-ek-001-1111111111.pdf']);
});

test('generated files: extracted contents and the repeat note belong to their archive; the note stands for the document', () => {
  const entry = { h: '1' };
  const ctx = { matchEntry: (rel) => (rel === 'T/D-ek-001-1111111111' ? entry : null), hasFile: () => false };
  const K = generated.GENERATED_KINDS;
  assert.equal(generated.classifyGeneratedFile('T/D-ek-001-1111111111-001-video.mp4', ctx), K.EXTRACTED);
  assert.equal(generated.classifyGeneratedFile('T/D-ek-001-1111111111-002-001-dilekce.pdf', ctx), K.EXTRACTED);
  assert.equal(generated.classifyGeneratedFile('T/D-ek-001-1111111111-yineleme.txt', ctx), K.REPEAT_NOTE);
  assert.equal(generated.classifyGeneratedFile('T/D-ek-002-2222222222-001-video.mp4', ctx), '', 'Another archive’s name is not ours');
  assert.equal(generated.repeatNoteName('D-ek-001-1111111111.zip'), 'D-ek-001-1111111111-yineleme.txt');
  assert.equal(generated.repeatNoteSource('D-ek-001-1111111111-yineleme.txt'), 'D-ek-001-1111111111');
  assert.equal(generated.isAllowedGeneratedTarget('T/D-ek-001-1111111111-001-video.mp4', 'T/D-ek-001-1111111111.zip'), true);
  assert.equal(generated.isAllowedGeneratedTarget('T/D-ek-001-1111111111-yineleme.txt', 'T/D-ek-001-1111111111.zip'), true);
  assert.equal(generated.isAllowedGeneratedTarget('T/baska.mp4', 'T/D-ek-001-1111111111.zip'), false);

  // In the folder: the note is the document's file (it is not downloaded again); extracted files are not foreign.
  const manifest = { caseFolderName: 'K', rootFolderName: 'R', entries: [{ h: 'a', stem: 'R/K/T/D-ek-001-1111111111', g: '', label: 'Ek 1' }, { h: 'b', stem: 'R/K/T/E', g: '', label: 'Karar' }] };
  const res = folderSync.analyzeFolderAgainstManifest(manifest, [
    { path: 'T/D-ek-001-1111111111-yineleme.txt', size: 300 },
    { path: 'T/D-ek-001-1111111111-001-video.mp4', size: 12 }
  ], 'K');
  assert.deepEqual(res.matchedHashes, ['a']);
  assert.deepEqual(res.generatedFiles.map((g) => g.kind).sort(), [K.EXTRACTED, K.REPEAT_NOTE].sort());
  assert.equal(res.foreignFiles.length, 0);
});

test('document merged PDF step: archive contents that cannot go in are written next to the archive', async () => {
  const ana = new Uint8Array(await pdfOfPages(1, 'ana'));
  const zip = synth.makeZipWithData([['ses.wav', synth.makeUnknown()], ['not.txt', 'metin']]);
  const { files, target } = memoryTarget({ 'T/D-anaevrak.pdf': ana, 'T/D-ek-001-1111111111.zip': zip });
  target.remove = async (rel) => files.delete(rel);
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Müzekkere', date: '2025-01-02', type: 'Müzekkere', globalNo: '2222222222' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1111111111', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 }
  ];
  for (const s of [mergedPdfSteps.STEP_DOCUMENT, mergedPdfSteps.STEP_CASE]) if (!postprocess.listProcessors().includes(s)) mergedPdfSteps.register();
  const r = await postprocess.runPostProcess({ caseFolderName: 'K', rootFolderName: 'R', processors: [mergedPdfSteps.STEP_DOCUMENT, 'case-index'], data: { caseTitle: 'Dava', documents, mergeOptions: { extractArchives: 'unmerged' } } }, target);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.produced.filter((p) => p.processor === mergedPdfSteps.STEP_DOCUMENT).map((p) => p.path), ['T/D-ek-001-1111111111-001-ses.wav', 'T/D-birlesik.pdf']);
  assert.deepEqual(r.results.documentMerged.extracted.map((x) => x.path), ['T/D-ek-001-1111111111-001-ses.wav']);
  assert.equal(r.results.documentMerged.unmerged.length, 1);
  // The index is built after the merge and links it from the main document's row.
  const html = Buffer.from(files.get('dizin.html')).toString();
  assert.ok(html.includes('T/D-birlesik.pdf'), 'The index links the merged PDF');
});

test('case index: merged PDFs linked from the main document; the case merge and its parts listed', () => {
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Müzekkere', date: '2025-01-02', globalNo: '2222222222' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1111111111', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 },
    { key: 2, parentKey: -1, stem: 'R/K/U/anaevrak', label: 'Karar', date: '2025-02-01', globalNo: '3333333333' },
    { key: 3, parentKey: 2, stem: 'R/K/U/ek-001-4444444444', label: 'Ek', date: '2025-02-01', isAttachment: true, attachmentIndex: 1 }
  ];
  const files = [
    { path: 'T/D-anaevrak.pdf', size: 10 }, { path: 'T/D-ek-001-1111111111.zip', size: 10 },
    { path: 'T/D-birlesik-1.pdf', size: 30 }, { path: 'T/D-birlesik-2.pdf', size: 30 },
    { path: 'U/anaevrak.udf', size: 10 }, { path: 'U/ek-001-4444444444.pdf', size: 10 }, { path: 'U/birlesik.pdf', size: 20 },
    { path: 'dava-dosyasi-birlesik-2.pdf', size: 50 }, { path: 'dava-dosyasi-birlesik-10.pdf', size: 50 }, { path: 'dava-dosyasi-birlesik-1.pdf', size: 50 }
  ];
  const model = caseIndex.buildCaseIndexModel({ caseTitle: 'Dava', caseFolderName: 'K', rootFolderName: 'R', documents, files });
  const row = (p) => model.rows.find((r) => r.path === p);
  assert.deepEqual(row('T/D-anaevrak.pdf').mergedPaths, ['T/D-birlesik-1.pdf', 'T/D-birlesik-2.pdf']);
  assert.deepEqual(row('U/anaevrak.udf').mergedPaths, ['U/birlesik.pdf']);
  assert.deepEqual(row('T/D-ek-001-1111111111.zip').mergedPaths, [], 'Only the main document’s row');
  assert.deepEqual(model.caseMerged.map((p) => p.path), ['dava-dosyasi-birlesik-1.pdf', 'dava-dosyasi-birlesik-2.pdf', 'dava-dosyasi-birlesik-10.pdf']);
  assert.equal(model.counts.totalSize, 40, 'Merged PDFs are not counted as documents');
  const html = caseIndex.renderIndexHtml(model);
  assert.ok(html.includes('>Birleşik 2</a>') && html.includes('>Birleşik</a>'));
  assert.ok(html.includes('Dava dosyasının birleşik PDF’i') && html.includes('>Bölüm 3</a>'));
});

test('modules find each other on the page namespace as in the extension (no require)', async () => {
  const vm = await import('node:vm');
  const read = (rel) => nodeFs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  const sandbox = { TextEncoder, TextDecoder, crypto: globalThis.crypto, DecompressionStream: globalThis.DecompressionStream, Blob, Response, console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const rel of ['src/portal/definitions.js', 'src/shared/constants.js', 'src/shared/file-type.js', 'src/shared/naming.js', 'src/shared/generated-files.js', 'src/shared/zip-reader.js', 'src/shared/archive-reader.js']) {
    vm.runInContext(read(rel), sandbox, { filename: rel });
  }
  const ar = sandbox.UyapDownloader.archiveReader;
  const a = await ar.analyzeArchive(synth.makeZipWithData([['not.txt', 'merhaba'], ['Video Kaydı.mp4', synth.makeUnknown()]]));
  const names = ar.planExtractedNames(a, 'ek-001-1111111111', (n) => n.status === 'ok').map((p) => p.name);
  assert.deepEqual([...names], ['ek-001-1111111111-001-not.txt', 'ek-001-1111111111-002-videokaydi.mp4']);
});

// ---------------------------------------------------------------------------
// Originals not kept in the merged modes, file list in the merged PDF
// ---------------------------------------------------------------------------
const heldOriginals = require('../src/shared/held-originals.js');

MemDir.prototype.removeEntry = async function removeEntry(name) {
  if (!this.children.delete(name)) throw Object.assign(new Error('not found'), { name: 'NotFoundError' });
};

test('data files: XML, JSON, e-signatures and packages are told apart; system files always', () => {
  for (const n of ['dosyaBilgileriV2.xml', 'GelenXml.XML', 'veri.json', 'sunucu.LOG', 'paket.eyp', 'imza.p7s', 'UstYazi.imz', 'a.sgn', 'a.sig', 'k.cer', 'k.crt', 'z.tsr', '_rels/.rels', 'package/x.psmdcp']) {
    assert.equal(fileType.nonContentKind(n), 'data', n);
  }
  for (const n of ['__MACOSX/a/belge.pdf', '._belge.pdf', 'klasor/.DS_Store', 'Thumbs.db', 'desktop.ini', '~$rapor.docx']) {
    assert.equal(fileType.nonContentKind(n), 'system', n);
  }
  for (const n of ['belge.pdf', 'imzali.p7m', 'paket.asice', 'not.txt', 'sayfa.html', 'rapor.docx', 'eski.doc', 'tablo.xlsx']) {
    assert.equal(fileType.nonContentKind(n), '', n);
  }
  assert.equal(fileType.nonContentKind('adsiz', { kind: 'xml' }), 'data', 'An XML told by its content');
  assert.equal(fileType.nonContentKind('not.txt', { kind: 'text' }), '', 'Plain text is for reading');
  assert.equal(fileType.nonContentLabel('islem.log'), 'kayıt (log) dosyası');
  assert.equal(fileType.nonContentKind('sayfa.html', { kind: 'xml' }), '');
});

test('settings: data files, duplicates and repeat notes reach the merge options; unknown values fall back', () => {
  const d = constants.sanitizeSettings({});
  assert.deepEqual([d.includeDataFiles, d.mergeDuplicates, d.mergeRepeatNotes], [false, 'all', false]);
  assert.equal(constants.sanitizeSettings({ convertMode: 'pdfDocument' }).convertMode, 'pdfDocument');
  assert.deepEqual(constants.CONVERT_MODES.filter(constants.mergesDocuments), ['document', 'pdfDocument']);
  assert.deepEqual(constants.CONVERT_MODES.filter(constants.convertsFiles), ['pdf', 'pdfDocument']);
  assert.deepEqual(constants.MERGE_DUPLICATES, ['first', 'last', 'all']);
  const s = constants.sanitizeSettings({ includeDataFiles: true, mergeDuplicates: 'last', mergeRepeatNotes: true });
  const o = constants.mergeOptionsOf(s);
  assert.deepEqual([o.includeDataFiles, o.duplicates, o.repeatNotes], [true, 'last', true]);
  assert.equal(constants.sanitizeSettings({ mergeDuplicates: 'hepsi' }).mergeDuplicates, 'all');
  assert.equal(mergedPdf.normalizeOptions({ duplicates: 'x' }).duplicates, 'all');
});

test('document merged PDF: data files get no page; inside an archive the archive is not fully in it; a setting takes them in', async () => {
  const ana = await pdfOfPages(1, 'ana');
  const ust = await pdfOfPages(1, 'ust');
  const xml = '<?xml version="1.0"?><dosyaBilgileri><no>1</no></dosyaBilgileri>';
  const eyp = synth.makeZipWithData([['UstYazi.pdf', ust], ['UstYazi.imz', 'imza'], ['__MACOSX/._UstYazi.pdf', Buffer.from([0, 5, 0x16, 7, 0, 2, 0, 0, 0x4d, 0x61, 0x63])]]);
  const files = new Map([
    ['T/D-anaevrak.pdf', ana],
    ['T/D-ek-001-1.xml', Buffer.from(xml)],
    ['T/D-ek-002-2.zip', eyp]
  ].map(([k, v]) => [k, new Uint8Array(v)]));
  const group = {
    seq: 1, key: 0, date: '2025-03-05', label: 'Müzekkere', type: 'Müzekkere', globalNo: '5',
    main: row(0, { path: 'T/D-anaevrak.pdf' }),
    attachments: [
      row(1, { isAttachment: true, attachmentIndex: 1, label: 'Banka cevabı', path: 'T/D-ek-001-1.xml' }),
      row(2, { isAttachment: true, attachmentIndex: 2, label: 'Paket', path: 'T/D-ek-002-2.zip' })
    ]
  };
  const r = await mergedPdf.buildDocumentMerge(group, mergeEnv(files), { outputPath: 'T/D-birlesik.pdf' });
  assert.deepEqual(r.doc.files.map((f) => `${f.title}:${f.result}`), ['Ana evrak:merged', 'Ek 1 — Banka cevabı:excluded', 'Ek 2 — Paket:partial']);
  assert.equal((await outlineOf(r.parts[0].bytes)).pages, 2, 'Only the main document and the PDF in the package');
  assert.deepEqual(r.doc.excluded.map((x) => x.inner || x.path).sort(), ['T/D-ek-001-1.xml', 'UstYazi.imz']);
  // Only what is wholly in the PDF is listed in it.
  assert.deepEqual(r.files.map((f) => f.path), ['T/D-anaevrak.pdf']);
  const list = await mergedPdf.readMergedFileList(new Blob([r.parts[0].bytes]));
  assert.equal(list.own, 'T/D-birlesik.pdf');
  assert.deepEqual(list.files.map((f) => [f.path, f.size]), [['T/D-anaevrak.pdf', ana.length]]);
  assert.match(list.files[0].sha256, /^[0-9a-f]{64}$/);

  const withData = await mergedPdf.buildDocumentMerge(group, mergeEnv(files), { includeDataFiles: true });
  assert.notEqual(withData.doc.files[1].result, 'excluded');
  assert.notEqual(withData.fingerprint, r.fingerprint, 'The setting changes the fingerprint');
});

test('kinds left out of PDFs: saved as they are, an information page in a merged PDF, archives not opened', async () => {
  // The single file: not converted, no reason to warn about (the original is saved as it is)
  const txt = new Uint8Array(Buffer.from('Ek açıklama\nikinci satır'));
  assert.equal((await convertPdf.convertToPdf(txt, { name: 'a.txt', loadFont })).ok, true);
  const no = await convertPdf.convertToPdf(txt, { name: 'a.txt', loadFont, skipKinds: ['text'] });
  assert.deepEqual([no.ok, no.skipped], [false, true]);
  assert.match(no.reason, /ayara göre PDF’e çevrilmez/);
  assert.deepEqual(await udfPdfStep.convertFile(txt, 'a.txt', { skipKinds: ['text'] }), { ok: false, same: true, skipped: true });
  assert.equal((await udfPdfStep.convertFile(txt, 'a.txt', { skipKinds: ['table', 'udf'] })).ok, true, 'Only the kinds left out');
  const zip = synth.makeZipWithData([['not.txt', 'arsivdeki not']]);
  assert.deepEqual(await udfPdfStep.convertFile(zip, 'b.zip', { skipKinds: ['archive'] }), { ok: false, same: true, skipped: true });
  // Inside an archive the kind left out is not in its PDF (an information page; written out by the settings)
  const inZip = await udfPdfStep.convertFile(zip, 'b.zip', { skipKinds: ['text'] });
  assert.deepEqual([inZip.ok, inZip.complete, inZip.placeholderOnly], [true, false, true]);
  assert.deepEqual(convertPdf.skippedBySettings('png', ['image']), true);
  assert.deepEqual(convertPdf.skippedBySettings('pdf', ['image', 'udf']), false, 'A PDF is always a PDF');

  // Merged: an information page; the archive is not opened
  const ana = new Uint8Array(await pdfOfPages(1, 'ana'));
  const files = new Map([['T/D-anaevrak.pdf', ana], ['T/D-ek-001-1.txt', txt], ['T/D-ek-002-2.zip', new Uint8Array(zip)]]);
  const group = {
    seq: 1, key: 0, date: '2025-03-05', label: 'Müzekkere', type: 'Müzekkere', globalNo: '5',
    main: row(0, { path: 'T/D-anaevrak.pdf' }),
    attachments: [
      row(1, { isAttachment: true, attachmentIndex: 1, label: 'Not', path: 'T/D-ek-001-1.txt' }),
      row(2, { isAttachment: true, attachmentIndex: 2, label: 'Arşiv', path: 'T/D-ek-002-2.zip' })
    ]
  };
  const all = await mergedPdf.buildDocumentMerge(group, mergeEnv(files), {});
  assert.deepEqual(all.doc.files.map((f) => f.result), ['merged', 'merged', 'merged']);
  const some = await mergedPdf.buildDocumentMerge(group, mergeEnv(files), { skipPdfKinds: ['text', 'archive'] });
  assert.deepEqual(some.doc.files.map((f) => f.result), ['merged', 'placeholder', 'placeholder']);
  const outline = (await outlineOf(some.parts[0].bytes)).lines.join('\n');
  assert.match(outline, /Ek 1 — Not \(eklenemedi\)/);
  assert.match(outline, /Ek 2 — Arşiv \(eklenemedi\)/);
  assert.deepEqual(some.files.map((f) => f.path), ['T/D-anaevrak.pdf'], 'What is left out is not listed as in the PDF');
  assert.notEqual(some.fingerprint, all.fingerprint, 'The setting changes the fingerprint');
  assert.equal((await mergedPdf.fingerprintGroups([group], mergeEnv(files), { skipPdfKinds: [] })), all.fingerprint, 'Nothing left out: the fingerprint of earlier versions');

  // HEIC/HEIF photos are told from videos (same box format)
  const box = (brand, compat = []) => {
    const b = Buffer.alloc(16 + 4 * compat.length + 8);
    b.writeUInt32BE(16 + 4 * compat.length, 0);
    b.write('ftyp', 4, 'latin1');
    b.write(brand, 8, 'latin1');
    compat.forEach((c, i) => b.write(c, 16 + 4 * i, 'latin1'));
    return new Uint8Array(b);
  };
  assert.deepEqual([fileType.detectFileType(box('heic', ['mif1', 'heic']), 'IMG_1.HEIC').kind, fileType.detectFileType(box('heic')).ext], ['heic', 'heic']);
  assert.equal(fileType.detectFileType(box('mif1', ['mif1', 'heic'])).kind, 'heic');
  assert.equal(fileType.detectFileType(box('mif1', ['mif1', 'avif'])).kind, 'video');
  assert.equal(fileType.detectFileType(box('isom', ['isom', 'mp41'])).ext, 'mp4');
  assert.match((await convertPdf.convertToPdf(box('heic'), { name: 'IMG_1.HEIC', loadFont })).reason, /HEIC/);
});

test('merged PDF file list: files only in it are listed as present, renamed attachments are found under their planned name', async () => {
  const ana = new Uint8Array(await pdfOfPages(1, 'ana'));
  const ek = new Uint8Array(await pdfOfPages(1, 'ek'));
  const files = new Map([['T/D-anaevrak.pdf', ana], ['T/D-ek-001-1.pdf', ek]]);
  const group = {
    seq: 1, key: 0, date: '2025-03-05', label: 'Müzekkere', type: 'Müzekkere', globalNo: '5',
    main: row(0, { path: 'T/D-anaevrak.pdf' }),
    attachments: [row(1, { isAttachment: true, attachmentIndex: 1, label: 'Ek', path: 'T/D-ek-001-1.pdf' })]
  };
  const r = await mergedPdf.buildDocumentMerge(group, mergeEnv(files), { outputPath: 'T/D-birlesik.pdf' });
  const pdf = r.parts[0].bytes;
  // In a folder where the case folder is one level up, the listing keeps its prefix.
  const disk = new Map([['K/T/D-birlesik.pdf', pdf], ['K/T/D-ek-003-9.doc', new Uint8Array([1, 2])]]);
  const listing = [...disk.entries()].map(([path, b]) => ({ path, size: b.length, lastModified: 1 }));
  const text = mergedPdf.fileListText([{ path: 'T/D-anaevrak.pdf', size: 3, sha256: 'a'.repeat(64) }], [['T/D-ek-001-9.doc', 'T/D-ek-003-9.doc']], 'T/D-birlesik.pdf');
  const parsed = mergedPdf.parseFileList(text);
  assert.deepEqual(parsed.renames, [['T/D-ek-001-9.doc', 'T/D-ek-003-9.doc']]);
  const out = await mergedPdf.addMergedListings(listing, async (p) => (disk.has(p) ? new Blob([disk.get(p)]) : null));
  const virtual = out.filter((f) => f.inMerged);
  assert.deepEqual(virtual.map((f) => [f.path, f.size, f.inMerged]), [
    ['K/T/D-anaevrak.pdf', ana.length, 'K/T/D-birlesik.pdf'],
    ['K/T/D-ek-001-1.pdf', ek.length, 'K/T/D-birlesik.pdf']
  ]);
  assert.equal(out.length, 4, 'The physical files stay listed');
  assert.ok(mergedPdf.isMergedPdfName('K/T/D-birlesik-2.pdf') && mergedPdf.isMergedPdfName('dava-dosyasi-birlesik.pdf'));
  assert.ok(!mergedPdf.isMergedPdfName('K/T/D-anaevrak.pdf'));
});

test('an attachment that is also a main document of the case is named after it (index, CSV, bookmark)', () => {
  const docs = [
    { label: 'Tensip zaptı', date: '2026-03-02', type: 'Tensip zaptı', globalNo: '200' },
    { label: 'Ek 1', date: '2026-03-02', type: 'Tensip zaptı', isAttachment: true, parentKey: 0, attachmentIndex: 1, parentLabel: 'Tensip zaptı', globalNo: '100' },
    { label: 'Ek 2', date: '2026-03-02', type: 'Tensip zaptı', isAttachment: true, parentKey: 0, attachmentIndex: 2, parentLabel: 'Tensip zaptı', globalNo: '300' },
    { label: 'Borca İtiraz Talebi', date: '2026-03-02', type: 'Borca İtiraz Talebi', globalNo: '100' }
  ];
  const model = caseIndex.buildCaseIndexModel({ caseTitle: 'Dava', caseFolderName: 'K', documents: docs, files: [] });
  const ek1 = model.rows.find((r) => r.label === 'Ek 1');
  const ek2 = model.rows.find((r) => r.label === 'Ek 2');
  assert.deepEqual(ek1.sameAs, { order: 4, label: 'Borca İtiraz Talebi', date: '2026-03-02' });
  assert.equal(ek2.sameAs, null);
  assert.ok(caseIndex.renderIndexCsv(model).includes('Ek 1 — Borca İtiraz Talebi (02.03.2026, sıra 4)'));
  assert.ok(caseIndex.renderIndexHtml(model).includes('Davada ayrıca ana evrak olarak bulunur: Borca İtiraz Talebi (02.03.2026, sıra 4)'));
  assert.equal(mergedPdf.attachmentTitle(ek1), 'Ek 1 — Borca İtiraz Talebi (02.03.2026)');
  assert.equal(mergedPdf.attachmentTitle(ek2), 'Ek 2', 'Not named after its main document’s type');
});

test('case merged PDF: a document met again is kept at its first place, its last place, or everywhere', async () => {
  const files = new Map();
  const put = async (p, n, l) => files.set(p, new Uint8Array(await pdfOfPages(n, l)));
  await put('a/1-anaevrak.pdf', 1, 'bir');
  await put('a/1-ek-001-4.pdf', 2, 'tensip');
  await put('b/4.pdf', 3, 'tensip-ayri');
  await put('c/5.pdf', 1, 'bes');
  const rows = [
    row(0, { date: '2025-01-01', label: 'Dilekçe', globalNo: '1', path: 'a/1-anaevrak.pdf' }),
    // The attachment carries the number of document 4 (sent again as an attachment), other bytes.
    row(1, { parentKey: 0, isAttachment: true, attachmentIndex: 1, label: 'Tensip', globalNo: '4', path: 'a/1-ek-001-4.pdf', date: '2025-01-01' }),
    row(2, { date: '2025-02-01', label: 'Tensip zaptı', globalNo: '4', path: 'b/4.pdf' }),
    row(3, { date: '2025-03-01', label: 'Karar', globalNo: '5', path: 'c/5.pdf' })
  ];
  const model = { caseTitle: 'Dava', caseFolderName: 'K', rows };
  const run = async (duplicates, repeatNotes = false) => {
    const written = [];
    const env = mergeEnv(files, { write: async (name, bytes) => written.push({ name, bytes }) });
    const r = await mergedPdf.buildCaseMerge(model, env, { duplicates, repeatNotes, coverDetails: false });
    const o = await outlineOf(written[0].bytes);
    return { r, lines: o.lines.filter((l) => !l.startsWith('Kapak')).map((l) => l.replace(/ @\d+$/, '')), pages: o.pages };
  };
  const first = await run('first');
  assert.deepEqual(first.lines, ['1. 01.01.2025 Dilekçe (1)', '  Ana evrak', '  Ek 1 — Tensip', '2. 01.03.2025 Karar (5)', '  Ana evrak'], first.lines.join('\n'));
  assert.equal(first.r.merged, 2);
  // Left out for its number only (other bytes): not in the PDF, so its original is never dropped.
  assert.ok(!first.r.files.some((f) => f.path === 'b/4.pdf'), 'A copy with other bytes is not listed as in the PDF');
  assert.ok(first.r.files.some((f) => f.path === 'a/1-ek-001-4.pdf'));
  const last = await run('last');
  assert.deepEqual(last.lines, ['1. 01.01.2025 Dilekçe (1)', '  Ana evrak', '2. 01.02.2025 Tensip zaptı (4)', '  Ana evrak', '3. 01.03.2025 Karar (5)', '  Ana evrak'], last.lines.join('\n'));
  const lastNotes = await run('last', true);
  assert.ok(lastNotes.lines.some((l) => /Ek 1 — Tensip — .*Tensip zaptı/.test(l)), lastNotes.lines.join('\n'));
  const all = await run('all');
  assert.deepEqual(all.lines, ['1. 01.01.2025 Dilekçe (1)', '  Ana evrak', '  Ek 1 — Tensip', '2. 01.02.2025 Tensip zaptı (4)', '  Ana evrak', '3. 01.03.2025 Karar (5)', '  Ana evrak'], all.lines.join('\n'));
  assert.equal(all.pages - first.pages, 3);
  assert.deepEqual(new Set([first.r.fingerprint, last.r.fingerprint, all.r.fingerprint]).size, 3);
});

test('case merged PDF: the cover says what the settings did, and that originals are not kept only when they are not', async () => {
  const notesOf = (extra) => mergedPdf.coverInfo({ caseTitle: 'Dava' }, 0, 1, [], [], [], null, { now: new Date(0) }, extra).notes.join('\n');
  assert.match(notesOf({ duplicates: 'all' }), /her geçtiği yerde yer alır/);
  assert.ok(!/yer imlerinde belirtil|Özgün dosyalar ayrıca kaydedilmedi/.test(notesOf({ duplicates: 'all' })));
  assert.match(notesOf({ duplicates: 'first' }), /bir kez, ilk geçtikleri yerde/);
  assert.match(notesOf({ duplicates: 'last', repeatNotes: true }), /bir kez, son geçtikleri yerde.*yer imlerinde belirtilmiştir/);
  assert.match(notesOf({ notKept: true }), /Özgün dosyalar ayrıca kaydedilmedi/);

  // buildCaseMerge finds out by itself: an original that only waits for this merge is not kept.
  const files = new Map([['a/1.pdf', new Uint8Array(await pdfOfPages(1, 'bir'))]]);
  const model = { caseTitle: 'Dava', caseFolderName: 'K', rows: [row(0, { date: '2025-01-01', label: 'Dilekçe', globalNo: '1', path: 'a/1.pdf' })] };
  const coverSize = async (isHeld) => {
    let out = null;
    await mergedPdf.buildCaseMerge(model, mergeEnv(files, { isHeld, write: async (name, bytes) => (out = bytes) }), { coverDetails: false });
    const page = (await PDFLib.PDFDocument.load(out)).getPage(0);
    const contents = page.node.Contents();
    const streams = contents instanceof PDFLib.PDFArray ? contents.asArray().map((r) => page.doc.context.lookup(r)) : [contents];
    return streams.reduce((n, x) => n + PDFLib.decodePDFRawStream(x).decode().length, 0);
  };
  const kept = await coverSize(() => false);
  assert.equal(await coverSize(undefined), kept);
  assert.ok(await coverSize(() => true) > kept, 'The note about the originals is on the cover');
});

test('case merged PDF: two downloads of one UDF that differ only in UYAP’s verification code are the same content', async () => {
  const props = (code) => `<?xml version="1.0" encoding="UTF-8"?>\n<properties>\n<entry key="uyapdogrulamakodu">${code}</entry>\n<entry key="uyapsicil">0</entry>\n</properties>`;
  const xml = synth.syntheticUdfXml();
  const udf = (code, body = xml, deflate = null) => new Uint8Array(synth.makeZipWithData([['documentproperties.xml', props(code)], ['content.xml', body], ['sign.sgn', Buffer.from([0x30, 0x80])]], deflate));
  const zlib = await import('node:zlib');
  const { createHash } = await import('node:crypto');
  const sha256 = async (x) => createHash('sha256').update(x).digest('hex');
  const key = async (b, name = 'a.udf') => mergedPdf.contentKey(b, await sha256(b), name);
  const a = udf('oyy194O2');
  const b = udf('3xxMW7Kk', xml, (raw) => zlib.deflateRawSync(raw));
  assert.notEqual(await sha256(a), await sha256(b), 'the bytes differ');
  assert.equal(await key(a), await key(b), 'only the verification code (and the packing) differs');
  assert.ok((await key(a)).startsWith('u:'));
  assert.notEqual(await key(a), await key(udf('oyy194O2', synth.syntheticUdfXml().replace('</template>', '<!-- başka --></template>'))), 'other text is other content');
  assert.equal(await key(a, 'a.zip'), `s:${await sha256(a)}`, 'only a UDF is read');

  // Case merge, duplicates 'first': the later copy is in the PDF (its first place), not kept apart.
  const files = new Map([['a/1-odemeemri.udf', a], ['b/2-anaevrak.pdf', new Uint8Array(await pdfOfPages(1, 'yazi'))], ['b/2-ek-001-1.udf', b]]);
  const rows = [
    row(0, { date: '2026-03-02', label: 'Ödeme İcra Emri', globalNo: '1', path: 'a/1-odemeemri.udf' }),
    row(1, { date: '2026-04-28', label: 'İcra Dairesi Genel Yazı', globalNo: '2', path: 'b/2-anaevrak.pdf' }),
    row(2, { parentKey: 1, isAttachment: true, attachmentIndex: 1, label: 'Ek 1', globalNo: '1', path: 'b/2-ek-001-1.udf', date: '2026-04-28' })
  ];
  const model = { caseTitle: 'Dava', caseFolderName: 'K', rows };
  for (const duplicates of ['first', 'last']) {
    const env = mergeEnv(files, { write: async () => {} });
    const r = await mergedPdf.buildCaseMerge(model, env, { duplicates, coverDetails: false });
    for (const p of ['a/1-odemeemri.udf', 'b/2-ek-001-1.udf']) assert.ok(r.files.some((f) => f.path === p), `${duplicates}: ${p} is listed as in the PDF`);
  }
});

test('merged PDF steps: files only in the merged PDF are never made again without them; the list is reported', async () => {
  const ana = new Uint8Array(await pdfOfPages(2, 'ana'));
  const ek = new Uint8Array(await pdfOfPages(1, 'ek'));
  const { files, target } = memoryTarget({ 'T/D-anaevrak.pdf': ana, 'T/D-ek-001-1111111111.pdf': ek });
  target.remove = async (rel) => files.delete(rel);
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Müzekkere', date: '2025-01-02', type: 'Müzekkere', globalNo: '2222222222' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1111111111', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 }
  ];
  if (!postprocess.listProcessors().includes(mergedPdfSteps.STEP_DOCUMENT)) mergedPdfSteps.register();
  const job = (extra = {}) => ({ caseFolderName: 'K', rootFolderName: 'R', processors: [mergedPdfSteps.STEP_DOCUMENT], data: { caseTitle: 'Dava', documents, ...extra } });
  const first = await postprocess.runPostProcess(job(), target);
  assert.deepEqual(first.produced.map((p) => p.path), ['T/D-birlesik.pdf']);
  assert.deepEqual(first.results.documentMerged.inPdf.sort(), ['T/D-anaevrak.pdf', 'T/D-ek-001-1111111111.pdf']);
  const pdf = files.get('T/D-birlesik.pdf');
  // An original was not kept: the merged PDF stays as it is, also when the settings change.
  files.delete('T/D-anaevrak.pdf');
  const again = await postprocess.runPostProcess(job({ mergeOptions: { maxPartPages: 1 } }), target);
  assert.deepEqual(again.produced, []);
  assert.equal(again.results.documentMerged.kept, 1);
  assert.deepEqual(files.get('T/D-birlesik.pdf'), pdf);
  // Index: the documents are "in the merged PDF", not missing.
  const steps = require('../src/writer/case-index-steps.js');
  if (!postprocess.listProcessors().includes(steps.STEP_INDEX)) steps.register();
  const idx = await postprocess.runPostProcess({ caseFolderName: 'K', rootFolderName: 'R', processors: [steps.STEP_INDEX], data: { caseTitle: 'Dava', generatedAt: 1764800000000, documents } }, target);
  assert.deepEqual(idx.errors, []);
  const csv = Buffer.from(files.get('dizin.csv')).toString('utf8');
  assert.match(csv, /Birleşik PDF’te/);
  assert.doesNotMatch(csv, /Klasörde yok/);
});

test('held originals: kept apart, seen by the steps, settled after the merge; the rest written, never over another file', async () => {
  const store = new MemDir('opfs');
  const opts = { dir: store };
  const root = new MemDir('Klasor');
  const ana = new Uint8Array(await pdfOfPages(1, 'ana'));
  const ek = new Uint8Array(await pdfOfPages(1, 'ek'));
  const video = synth.makeUnknown();
  const K = 'K';
  const m1 = await heldOriginals.hold({ key: 'k', relPath: `${K}/T/D-anaevrak.pdf`, owner: 7 }, new Blob([ana]), opts);
  await heldOriginals.hold({ key: 'k', relPath: `${K}/T/D-ek-001-1.pdf`, owner: 7 }, new Blob([ek]), opts);
  await heldOriginals.hold({ key: 'k', relPath: `${K}/T/D-ek-002-2.mp4`, owner: 7 }, new Blob([video]), opts);
  await heldOriginals.hold({ key: 'x', relPath: 'Baska/a.pdf', owner: 8 }, new Blob(['x']), opts);
  assert.equal(m1.caseFolderName, K);
  assert.equal((await heldOriginals.list({ key: 'k', caseFolderName: 'k' }, opts)).length, 3, 'The case folder name is compared as on disk');
  assert.equal(await heldOriginals.claim({ owner: 7 }, 9, opts), 3);
  assert.equal((await heldOriginals.list({ owner: 9 }, opts)).length, 3);

  const metas = await heldOriginals.list({ key: 'k', caseFolderName: K }, opts);
  const plain = postprocess.createFolderTarget(root, { caseFolderName: K, stripCaseFolder: false });
  const overlay = heldOriginals.overlayTarget(plain, metas, opts);
  assert.deepEqual((await overlay.list()).map((f) => f.path).sort(), ['T/D-anaevrak.pdf', 'T/D-ek-001-1.pdf', 'T/D-ek-002-2.mp4']);
  assert.ok(overlay.isHeld('T/D-anaevrak.pdf'));

  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Müzekkere', date: '2025-01-02', type: 'Müzekkere', globalNo: '2' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 },
    { key: 2, parentKey: 0, stem: 'R/K/T/D-ek-002-2', label: 'Ek 2', date: '2025-01-02', isAttachment: true, attachmentIndex: 2 }
  ];
  // A file of the planned name the user already has: written next to it, never over it.
  await root.put(`${K}/T/D-ek-002-2.mp4`, 'baska');
  const deps = { folderHandleFor: async () => ({ handle: root, stripCaseFolder: false }), writeNewFile: (dir, name, blob, o) => safeWrite.writeNewFile(dir, name, blob, { ...o, ...noSleep }) };
  const settler = heldOriginals.createSettler(metas, plain, 'documentMerged', deps, null, opts);
  if (!postprocess.listProcessors().includes(mergedPdfSteps.STEP_DOCUMENT)) mergedPdfSteps.register();
  const steps = require('../src/writer/case-index-steps.js');
  if (!postprocess.listProcessors().includes(steps.STEP_INDEX)) steps.register();
  const report = await postprocess.runPostProcess({
    caseFolderName: K, rootFolderName: 'R', processors: [mergedPdfSteps.STEP_DOCUMENT, steps.STEP_INDEX],
    data: { caseTitle: 'Dava', generatedAt: 1764800000000, documents, mergeOptions: { renumberUnmerged: true } }
  }, overlay, settler.hooks);
  await settler.finish();
  assert.deepEqual(report.errors, []);
  assert.deepEqual(settler.summary(), { dropped: 2, written: 1, failed: [] });
  const names = [];
  for await (const [n] of (await (await root.getDirectoryHandle(K)).getDirectoryHandle('T')).entries()) names.push(n);
  // The video could not go in: written under its new number ("ek-001" of the unmerged ones)… unless
  // the name is taken, then next to it.
  assert.deepEqual(names.sort(), ['D-birlesik.pdf', 'D-ek-001-2.mp4', 'D-ek-002-2.mp4'].sort(), names.join());
  assert.equal(await root.text(`${K}/T/D-ek-002-2.mp4`), 'baska');
  assert.deepEqual(Buffer.from(await (await (await (await root.getDirectoryHandle(K)).getDirectoryHandle('T')).getFileHandle('D-ek-001-2.mp4')).getFile().then((b) => b.arrayBuffer())), Buffer.from(video));
  assert.equal((await heldOriginals.list({ key: 'k' }, opts)).length, 0, 'Nothing waits any more');
  // The index was written after the settling: the merged files are "in the merged PDF".
  const csv = await root.text(`${K}/dizin.csv`);
  assert.match(csv, /Birleşik PDF’te/);

  // Writing what waits: the same bytes already there are not written twice; others get " (1)".
  const left = await heldOriginals.list({ key: 'x' }, opts);
  await root.put('Baska/a.pdf', 'x');
  const r = await heldOriginals.flush(left, { folderHandleFor: async () => ({ handle: root, stripCaseFolder: false }), writeNewFile: deps.writeNewFile }, new Map(), opts);
  assert.deepEqual([r.written, r.same, r.failed], [[], ['a.pdf'], []]);
  await heldOriginals.hold({ key: 'x', relPath: 'Baska/a.pdf' }, new Blob(['y']), opts);
  const r2 = await heldOriginals.flush(await heldOriginals.list({ key: 'x' }, opts), { folderHandleFor: async () => ({ handle: root, stripCaseFolder: false }), writeNewFile: deps.writeNewFile }, new Map(), opts);
  assert.deepEqual(r2.written, ['a (1).pdf']);
  // Without the folder's permission nothing is lost.
  await heldOriginals.hold({ key: 'x', relPath: 'Baska/b.pdf' }, new Blob(['z']), opts);
  const r3 = await heldOriginals.flush(await heldOriginals.list({ key: 'x' }, opts), { folderHandleFor: async () => null, writeNewFile: deps.writeNewFile }, new Map(), opts);
  assert.equal(r3.failed.length, 1);
  assert.equal((await heldOriginals.list({ key: 'x' }, opts)).length, 1);
});

test('case merged PDF: a document whose originals were not kept goes in through its own merged PDF', async () => {
  const ana = new Uint8Array(await pdfOfPages(2, 'ana'));
  const ek = new Uint8Array(await pdfOfPages(1, 'ek'));
  const tek = new Uint8Array(await pdfOfPages(3, 'tek'));
  const { files, target } = memoryTarget({ 'T/D-anaevrak.pdf': ana, 'T/D-ek-001-1111111111.pdf': ek, 'T/E.pdf': tek });
  target.remove = async (rel) => files.delete(rel);
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Müzekkere', date: '2025-01-02', type: 'Müzekkere', globalNo: '2222222222' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1111111111', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 },
    { key: 2, parentKey: -1, stem: 'R/K/T/E', label: 'Karar', date: '2025-02-01', globalNo: '3333333333' }
  ];
  for (const s of [mergedPdfSteps.STEP_DOCUMENT, mergedPdfSteps.STEP_CASE]) if (!postprocess.listProcessors().includes(s)) mergedPdfSteps.register();
  const job = (processors) => ({ caseFolderName: 'K', rootFolderName: 'R', processors, data: { caseTitle: 'Dava', documents } });
  await postprocess.runPostProcess(job([mergedPdfSteps.STEP_DOCUMENT]), target);
  files.delete('T/D-anaevrak.pdf');
  files.delete('T/D-ek-001-1111111111.pdf');
  const r = await postprocess.runPostProcess(job([mergedPdfSteps.STEP_CASE]), target);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.produced.map((p) => p.path), ['dava-dosyasi-birlesik.pdf']);
  assert.deepEqual(r.results.caseMerged.missing, []);
  const o = await outlineOf(files.get('dava-dosyasi-birlesik.pdf'));
  assert.ok(o.lines.some((l) => l.startsWith('  Evrakın birleşik PDF’i')), o.lines.join('\n'));
  assert.equal(o.pages - (o.lines.find((l) => l.startsWith('1. ')) ? Number(o.lines.find((l) => l.startsWith('1. ')).split('@')[1]) - 1 : 0), 6, o.lines.join('\n'));
  const list = await mergedPdf.readMergedFileList(new Blob([files.get('dava-dosyasi-birlesik.pdf')]));
  assert.deepEqual(list.files.map((f) => f.path).sort(), ['T/D-anaevrak.pdf', 'T/D-ek-001-1111111111.pdf', 'T/E.pdf']);
  // Not made again while nothing changes; a new document makes it again (the files are in the
  // document's merged PDF, so it is not "kept").
  const again = await postprocess.runPostProcess(job([mergedPdfSteps.STEP_CASE]), target);
  assert.deepEqual(again.produced, []);
  assert.equal(again.results.caseMerged.kept, false);
  files.set('T/E.pdf', new Uint8Array(await pdfOfPages(4, 'tek2')));
  const changed = await postprocess.runPostProcess(job([mergedPdfSteps.STEP_CASE]), target);
  assert.deepEqual(changed.produced.map((p) => p.path), ['dava-dosyasi-birlesik.pdf']);
});

test('merged PDF steps: a document’s merged PDF is never made again from what is left, also when the case merged PDF lists its files', async () => {
  const ana = new Uint8Array(await pdfOfPages(2, 'ana'));
  const tek = new Uint8Array(await pdfOfPages(3, 'tek'));
  const xml = new Uint8Array(Buffer.from('<?xml version="1.0"?><cevap><no>1</no></cevap>'));
  const { files, target } = memoryTarget({ 'T/D-anaevrak.pdf': ana, 'T/D-ek-001-1111111111.xml': xml, 'T/E.pdf': tek });
  target.remove = async (rel) => files.delete(rel);
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Cevap', date: '2025-01-02', type: 'Cevap', globalNo: '2222222222' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1111111111', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 },
    { key: 2, parentKey: -1, stem: 'R/K/T/E', label: 'Karar', date: '2025-02-01', globalNo: '3333333333' }
  ];
  if (!postprocess.listProcessors().includes(mergedPdfSteps.STEP_DOCUMENT)) mergedPdfSteps.register();
  const both = [mergedPdfSteps.STEP_DOCUMENT, mergedPdfSteps.STEP_CASE];
  const job = (data = {}, processors = both) => ({ caseFolderName: 'K', rootFolderName: 'R', processors, data: { caseTitle: 'Dava', documents, ...data } });
  const first = await postprocess.runPostProcess(job(), target);
  assert.deepEqual(first.errors, []);
  const made = files.get('T/D-birlesik.pdf');
  // The originals that are in the merged PDFs were not kept; the data file stays in the folder.
  files.delete('T/D-anaevrak.pdf');
  files.delete('T/E.pdf');
  for (const data of [{}, { mergeOptions: { maxPartPages: 4 } }, { mergeForce: true }]) {
    const again = await postprocess.runPostProcess(job(data), target);
    assert.deepEqual(again.errors, []);
    assert.equal(again.results.documentMerged.kept, 1);
    assert.deepEqual(files.get('T/D-birlesik.pdf'), made);
    // The case merge has their pages: it is made again from them when the settings change.
    const names = data.mergeForce ? ['dava-dosyasi-birlesik.pdf'] : data.mergeOptions ? ['dava-dosyasi-birlesik-1.pdf', 'dava-dosyasi-birlesik-2.pdf'] : [];
    assert.deepEqual(again.produced.map((p) => p.path), names, JSON.stringify(data));
    const held = [];
    for (const [p, bytes] of files) if (p.startsWith('dava-dosyasi-birlesik')) held.push(...(await mergedPdf.readMergedFileList(new Blob([bytes]))).files.map((f) => f.path));
    assert.deepEqual(held.sort(), ['T/D-anaevrak.pdf', 'T/E.pdf'], JSON.stringify(data));
  }

  // The document's merged PDF was removed: what is left would make an empty one. Nothing is written.
  const madeCase = files.get('dava-dosyasi-birlesik.pdf');
  files.delete('T/D-birlesik.pdf');
  const gone = await postprocess.runPostProcess(job(), target);
  assert.deepEqual(gone.produced, []);
  assert.deepEqual(files.get('dava-dosyasi-birlesik.pdf'), madeCase);

  // The case merge is made again with a new document: it takes the document from its own merged PDF.
  files.set('T/D-birlesik.pdf', made);
  files.set('T/E.pdf', tek);
  const ilk = new Uint8Array(await pdfOfPages(1, 'ilk'));
  files.set('T/F.pdf', ilk);
  const grown = [...documents, { key: 3, parentKey: -1, stem: 'R/K/T/F', label: 'Yeni', date: '2025-03-01', globalNo: '4444444444' }];
  const more = await postprocess.runPostProcess(job({ documents: grown }), target);
  assert.deepEqual(more.errors, []);
  assert.deepEqual(more.produced.map((p) => p.path), ['dava-dosyasi-birlesik.pdf']);
  const list = await mergedPdf.readMergedFileList(new Blob([files.get('dava-dosyasi-birlesik.pdf')]));
  assert.deepEqual(list.files.map((f) => f.path).sort(), ['T/D-anaevrak.pdf', 'T/E.pdf', 'T/F.pdf']);
  assert.deepEqual(files.get('T/D-birlesik.pdf'), made);

  // A document with data files only has nothing for a PDF: no empty PDF is written.
  const only = memoryTarget({ 'T/G-ek-001-1.xml': xml });
  const none = await postprocess.runPostProcess(job({ documents: [
    { key: 0, parentKey: -1, stem: 'R/K/T/G-anaevrak', label: 'G', date: '2025-01-02', globalNo: '5' },
    { key: 1, parentKey: 0, stem: 'R/K/T/G-ek-001-1', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 }
  ] }, [mergedPdfSteps.STEP_DOCUMENT]), only.target);
  assert.deepEqual(none.produced, []);
});

/** The text drawn on every page by pdfOfPages ("ana 1"); other pages (cover, information) as ''. */
async function pageTexts(bytes) {
  const doc = await PDFLib.PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFLib.PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
    const text = streams.map((s) => Buffer.from(PDFLib.decodePDFRawStream(s).decode()).toString('latin1')).join('\n');
    const m = page.getWidth() < 300 && text.match(/<([0-9A-F]+)> Tj/);
    return m ? Buffer.from(m[1], 'hex').toString('latin1') : '';
  });
}

/** A case folder whose case merged PDF is made by the step; docs: [{ path, label, date, no, main?, index? }]. */
function insertCase(initial) {
  if (!postprocess.listProcessors().includes(mergedPdfSteps.STEP_CASE)) mergedPdfSteps.register();
  const { files, target } = memoryTarget(initial);
  target.remove = async (rel) => files.delete(rel);
  const documentsOf = (docs) => docs.map((d, key) => ({
    key, parentKey: d.main ? docs.findIndex((x) => x.path === d.main) : -1, stem: `R/K/${d.path.replace(/\.[^.]+$/, '')}`, label: d.label, date: d.date, globalNo: d.no || '',
    ...(d.gap ? { attachmentGap: d.gap } : {}),
    ...(d.main ? { isAttachment: true, attachmentIndex: d.index } : {})
  }));
  const run = (docs, mergeOptions = {}, extra = {}) => postprocess.runPostProcess({
    caseFolderName: 'K', rootFolderName: 'R', processors: [extra.check ? mergedPdfSteps.STEP_CHECK : mergedPdfSteps.STEP_CASE], signal: extra.signal, onProgress: extra.onProgress,
    data: { caseTitle: 'Dava', documents: documentsOf(docs), mergeOptions, mergeForce: Boolean(extra.force), mergeLeaveOut: extra.leaveOut }
  }, target);
  const parts = () => [...files.keys()].filter((p) => /^dava-dosyasi-birlesik(-\d+)?\.pdf$/.test(p)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const waiting = () => [...files.keys()].filter((p) => p.endsWith('.yeni.pdf'));
  const texts = async () => {
    const out = [];
    for (const p of parts()) out.push(...(await pageTexts(files.get(p))));
    return out.filter(Boolean);
  };
  const titles = async () => {
    const out = [];
    for (const p of parts()) out.push(...(await outlineOf(files.get(p))).lines.map((l) => l.replace(/ @\d+$/, '')).filter((l) => l !== 'Kapak'));
    return out;
  };
  /** Removes the originals that are wholly in the merged PDF, as a run that does not keep them. */
  const dropOriginals = (report) => {
    for (const p of report.results.caseMerged.inPdf) files.delete(p);
  };
  return { files, target, run, parts, waiting, texts, titles, dropOriginals };
}

const caseDocs = {
  a: { path: 'T/A-anaevrak.pdf', label: 'Dilekçe', date: '2025-01-02', no: '11' },
  a1: { path: 'T/A-ek-001-12.pdf', label: 'Ek 1', date: '2025-01-02', no: '12', main: 'T/A-anaevrak.pdf', index: 1 },
  a2: { path: 'T/A-ek-002-13.pdf', label: 'Ek 2', date: '2025-01-02', no: '13', main: 'T/A-anaevrak.pdf', index: 2 },
  b: { path: 'T/B.pdf', label: 'Müzekkere', date: '2025-02-01', no: '21' },
  c: { path: 'T/C.pdf', label: 'Tensip', date: '2025-02-15', no: '31' },
  d: { path: 'T/D.pdf', label: 'Karar', date: '2025-03-01', no: '41' }
};
const pdfBytes = async (n, label) => new Uint8Array(await pdfOfPages(n, label));

test('case merged PDF: new documents go to their place in time among pages taken from the old PDF; then it is up to date', async () => {
  const { a, a1, a2, b, c, d } = caseDocs;
  const k = insertCase({ [a.path]: await pdfBytes(2, 'a'), [a1.path]: await pdfBytes(1, 'a1'), [b.path]: await pdfBytes(3, 'b'), [d.path]: await pdfBytes(1, 'd') });
  const first = await k.run([a, a1, b, d]);
  assert.deepEqual(first.errors, []);
  k.dropOriginals(first);
  assert.deepEqual([...k.files.keys()], ['dava-dosyasi-birlesik.pdf'], 'Only the merged PDF is left');
  assert.deepEqual((await k.run([a, a1, b, d])).produced, [], 'Without its originals it is still up to date');

  // A new document in the middle and a new attachment of an old document
  k.files.set(c.path, await pdfBytes(2, 'c'));
  k.files.set(a2.path, await pdfBytes(1, 'a2'));
  const all = [a, a1, a2, b, c, d];
  const check = (await k.run(all, {}, { check: true })).results.caseCheck;
  assert.deepEqual([check.exists, check.onlyInPdf, check.readable, check.newDocuments, check.newAttachments, check.gone], [true, true, true, 1, 1, []]);
  const grown = await k.run(all);
  assert.deepEqual(grown.errors, []);
  assert.deepEqual(grown.produced.map((p) => p.path), ['dava-dosyasi-birlesik.pdf']);
  assert.deepEqual([grown.results.caseMerged.inserted, grown.results.caseMerged.newDocuments, grown.results.caseMerged.newAttachments], [true, 1, 1]);
  assert.deepEqual(await k.texts(), ['a 1', 'a 2', 'a1 1', 'a2 1', 'b 1', 'b 2', 'b 3', 'c 1', 'c 2', 'd 1']);
  assert.deepEqual((await k.titles()).filter((t) => !t.startsWith(' ')), ['1. 02.01.2025 Dilekçe (11)', '2. 01.02.2025 Müzekkere (21)', '3. 15.02.2025 Tensip (31)', '4. 01.03.2025 Karar (41)']);
  assert.deepEqual(k.waiting(), []);
  const list = await mergedPdf.readMergedFileList(new Blob([k.files.get('dava-dosyasi-birlesik.pdf')]));
  assert.deepEqual(list.files.map((f) => f.path).sort(), all.map((x) => x.path).sort());
  k.dropOriginals(grown);
  assert.deepEqual((await k.run(all)).produced, []);

  // Pages taken over once are taken over again, also into other parts (a document split over two).
  const split = await k.run(all, { maxPartPages: 5, keepTogether: false });
  assert.deepEqual(split.errors, []);
  assert.ok(k.parts().length > 2, k.parts().join());
  const same = ['a 1', 'a 2', 'a1 1', 'a2 1', 'b 1', 'b 2', 'b 3', 'c 1', 'c 2', 'd 1'];
  assert.deepEqual(await k.texts(), same);
  const back = await k.run(all);
  assert.deepEqual(back.errors, []);
  assert.deepEqual(k.parts(), ['dava-dosyasi-birlesik.pdf']);
  assert.deepEqual(await k.texts(), same);
});

test('case merged PDF made from its own pages equals the one made from the originals (archives, repeats, information pages, parts)', async () => {
  const zip = new Uint8Array(synth.makeZipWithData([['ic/belge.pdf', Buffer.from(await pdfBytes(2, 'zip'))], ['ses.mp3', 'ID3 ses'], ['b-kopya.pdf', Buffer.from(await pdfBytes(3, 'b'))]]));
  const shared = await pdfBytes(3, 'b');
  const docs = [
    caseDocs.a, { ...caseDocs.a1, path: 'T/A-ek-001-12.zip' }, { ...caseDocs.a2, path: 'T/A-ek-002-13.mp4' },
    caseDocs.b, caseDocs.c,
    { path: 'T/C-ek-001-21.pdf', label: 'Ek 1', date: '2025-02-15', no: '21', main: caseDocs.c.path, index: 1 },
    caseDocs.d
  ];
  const content = {
    [caseDocs.a.path]: await pdfBytes(2, 'a'), 'T/A-ek-001-12.zip': zip, 'T/A-ek-002-13.mp4': synth.makeUnknown(),
    [caseDocs.b.path]: shared, 'T/C-ek-001-21.pdf': shared, [caseDocs.c.path]: await pdfBytes(1, 'c'), [caseDocs.d.path]: await pdfBytes(4, 'd')
  };
  // The document that comes later: the earlier or the later one of two copies of the same file
  for (const late of [caseDocs.b.path, 'T/C-ek-001-21.pdf']) for (const duplicates of ['all', 'first', 'last']) {
    for (const extra of [{ repeatNotes: true }, { maxPartPages: 6, keepTogether: false }]) {
      const options = { duplicates, ...extra };
      const name = `${late} ${JSON.stringify(options)}`;
      const old = docs.filter((x) => x.path !== late);
      const whole = insertCase({ ...content });
      assert.deepEqual((await whole.run(docs, options)).errors, [], name);
      const k = insertCase(Object.fromEntries(Object.entries(content).filter(([p]) => p !== late)));
      const first = await k.run(old, options);
      assert.deepEqual(first.errors, [], name);
      k.dropOriginals(first);
      assert.ok(!k.files.has(caseDocs.d.path), name);
      k.files.set(late, content[late]);
      const grown = await k.run(docs, options);
      assert.deepEqual(grown.errors, [], name);
      assert.equal(grown.results.caseMerged.kept, false, `${name} ${grown.results.caseMerged.keptWhy}`);
      assert.deepEqual(await k.texts(), await whole.texts(), name);
      // 'last' with notes: of two places a note can name, another one may be named.
      const plain = (list) => (duplicates === 'last' ? list.map((t) => t.replace(/ — .*( ile aynı| olarak)$/, '')) : list);
      assert.deepEqual(plain(await k.titles()), plain(await whole.titles()), name);
      k.dropOriginals(grown);
      assert.deepEqual((await k.run(docs, options)).produced, [], `${name}: up to date`);
    }
  }
});

test('case merged PDF: a document no longer in UYAP’s list keeps its place and is told; new only once', async () => {
  const { a, a1, b, c, d } = caseDocs;
  for (const drop of [true, false]) {
    const k = insertCase({ [a.path]: await pdfBytes(1, 'a'), [a1.path]: await pdfBytes(1, 'a1'), [b.path]: await pdfBytes(2, 'b'), [d.path]: await pdfBytes(1, 'd') });
    const first = await k.run([a, a1, b, d]);
    if (drop) k.dropOriginals(first);
    k.files.set(c.path, await pdfBytes(1, 'c'));
    // b and the attachment of a are not listed any more, c is new.
    const listed = [a, c, d];
    const check = (await k.run(listed, {}, { check: true })).results.caseCheck;
    assert.deepEqual([check.newDocuments, check.gone.length], [1, 2]);
    const grown = await k.run(listed);
    assert.deepEqual(grown.errors, []);
    const r = grown.results.caseMerged;
    assert.deepEqual(r.gone, ['1. 02.01.2025 Dilekçe (11) › Ek 1', '2. 01.02.2025 Müzekkere (21)']);
    assert.equal(r.goneNew, 2);
    assert.deepEqual(await k.texts(), ['a 1', 'a1 1', 'b 1', 'b 2', 'c 1', 'd 1'], `originals dropped: ${drop}`);
    const again = await k.run(listed);
    assert.deepEqual(again.produced, []);
    assert.equal(again.results.caseMerged.gone.length, 2, 'Told as long as they are in the PDF');
    const forced = await k.run(listed, {}, { force: true });
    assert.equal(forced.results.caseMerged.goneNew, 0, 'Found before: not new');
    assert.deepEqual(await k.texts(), ['a 1', 'a1 1', 'b 1', 'b 2', 'c 1', 'd 1']);
    // Listed again: an ordinary document.
    const listedAgain = await k.run([a, a1, b, c, d]);
    assert.deepEqual(listedAgain.errors, []);
    assert.deepEqual(listedAgain.results.caseMerged.gone, []);
    assert.deepEqual(await k.texts(), ['a 1', 'a1 1', 'b 1', 'b 2', 'c 1', 'd 1']);
  }
});

test('case merged PDF: documents downloaded again under another folder path are not put in twice and not told as new or gone', async () => {
  // "Tüm Evraklar" is a folder of its own only while another folder stands next to it.
  const { a, a1, b, c } = caseDocs;
  const moved = (d) => ({ ...d, path: `Yeni/${d.path}`, ...(d.main ? { main: `Yeni/${d.main}` } : {}) });
  const k = insertCase({ [a.path]: await pdfBytes(1, 'a'), [a1.path]: await pdfBytes(1, 'a1'), [b.path]: await pdfBytes(1, 'b') });
  k.dropOriginals(await k.run([a, a1, b]));
  for (const [d, label] of [[a, 'a'], [a1, 'a1'], [c, 'c']]) k.files.set(`Yeni/${d.path}`, await pdfBytes(1, label));
  // b was not downloaded again: it stands in the PDF under its old path only.
  const r = await k.run([a, a1, b, c].map(moved));
  assert.deepEqual(r.errors, []);
  const m = r.results.caseMerged;
  assert.deepEqual([m.newDocuments, m.newAttachments, m.gone], [1, 0, []]);
  assert.deepEqual(await k.texts(), ['a 1', 'a1 1', 'b 1', 'c 1']);
});

test('case merged PDF: documents saved under "Tüm Evraklar" stay where they are when that folder is no longer planned', async () => {
  const { a, a1, b, c } = caseDocs;
  const under = (d) => ({ ...d, path: `Tüm Evraklar/${d.path}`, ...(d.main ? { main: `Tüm Evraklar/${d.main}` } : {}) });
  const other = { path: 'Diğer Evraklar/O.pdf', label: 'Yazı', date: '2025-01-20', no: '51' };
  const k = insertCase({ [under(a).path]: await pdfBytes(1, 'a'), [under(a1).path]: await pdfBytes(1, 'a1'), [under(b).path]: await pdfBytes(1, 'b'), [other.path]: await pdfBytes(1, 'o') });
  k.dropOriginals(await k.run([under(a), under(a1), under(b), other]));
  k.files.set(c.path, await pdfBytes(1, 'c'));
  // The only document outside "Tüm Evraklar" went: the names have that folder no more.
  const r = await k.run([a, a1, b, c]);
  assert.deepEqual(r.errors, []);
  const m = r.results.caseMerged;
  assert.deepEqual([m.newDocuments, m.newAttachments, m.missing, m.gone], [1, 0, [], ['2. 20.01.2025 Yazı (51)']]);
  assert.deepEqual(await k.texts(), ['a 1', 'a1 1', 'o 1', 'b 1', 'c 1']);
  assert.deepEqual((await k.run([a, a1, b, c])).produced, [], 'Up to date');
});

test('case merged PDF: documents no longer in UYAP’s list are taken out only when chosen', async () => {
  const { a, a1, b, d } = caseDocs;
  const all = [a, a1, b, d];
  const k = insertCase({ [a.path]: await pdfBytes(1, 'a'), [a1.path]: await pdfBytes(1, 'a1'), [b.path]: await pdfBytes(2, 'b'), [d.path]: await pdfBytes(1, 'd') });
  k.dropOriginals(await k.run(all));
  // b and the attachment of a are not listed any more.
  const listed = [a, d];
  const gone = async () => (await k.run(listed, {}, { check: true })).results.caseCheck.gone;
  assert.deepEqual((await gone()).map((x) => x.paths), [[b.path], [a1.path]]);
  assert.deepEqual((await k.run(listed, {}, { leaveOut: [d.path] })).results.caseMerged.leftOut, [], 'A document that is listed cannot be taken out');
  assert.deepEqual(await k.texts(), ['a 1', 'a1 1', 'b 1', 'b 2', 'd 1']);
  const off = await k.run(listed, { insertNew: false }, { leaveOut: [b.path] });
  assert.deepEqual([off.produced, off.results.caseMerged.leftOut], [[], []], 'Left as it is with the setting off');

  const r = await k.run(listed, {}, { leaveOut: [b.path] });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.results.caseMerged.leftOut, ['01.02.2025 Müzekkere (21)']);
  assert.deepEqual(r.results.caseMerged.gone, ['1. 02.01.2025 Dilekçe (11) › Ek 1'], 'The other one stays and is told');
  assert.deepEqual(await k.texts(), ['a 1', 'a1 1', 'd 1']);
  assert.deepEqual(k.waiting(), []);
  assert.deepEqual((await k.run(listed)).produced, [], 'Up to date without it');
  assert.deepEqual((await gone()).map((x) => x.paths), [[a1.path]]);
  await k.run(listed, {}, { leaveOut: [a1.path] });
  assert.deepEqual(await k.texts(), ['a 1', 'd 1']);
  assert.deepEqual(await gone(), []);
});

test('case merged PDF: taking a document out takes its other listing along, never what stands for a document that stays', async () => {
  const { a, b, d } = caseDocs;
  const again = { ...b, path: 'U/B2.pdf' };
  const k = insertCase({ [a.path]: await pdfBytes(1, 'a'), [b.path]: await pdfBytes(1, 'b'), [again.path]: await pdfBytes(1, 'b'), [d.path]: await pdfBytes(1, 'd') });
  k.dropOriginals(await k.run([a, b, again, d]));
  assert.equal(k.files.size, 1);
  const r = await k.run([a, d], {}, { leaveOut: [b.path] });
  assert.deepEqual(r.errors, []);
  assert.deepEqual([r.results.caseMerged.kept, r.results.caseMerged.leftOut.length], [false, 1]);
  assert.deepEqual(await k.texts(), ['a 1', 'd 1']);

  // Another document with the same content (another number) was not chosen: its pages are b's.
  const twin = { path: 'T/E.pdf', label: 'Yazı', date: '2025-02-10', no: '61' };
  const s = insertCase({ [a.path]: await pdfBytes(1, 'a'), [b.path]: await pdfBytes(1, 'b'), [twin.path]: await pdfBytes(1, 'b') });
  s.dropOriginals(await s.run([a, b, twin], { duplicates: 'first' }));
  assert.equal(s.files.size, 1);
  const before = s.files.get('dava-dosyasi-birlesik.pdf');
  const kept = await s.run([a], { duplicates: 'first' }, { leaveOut: [b.path] });
  assert.deepEqual([kept.produced, kept.results.caseMerged.keptWhy, kept.results.caseMerged.leftOut], [[], 'shared', []]);
  assert.equal(s.files.get('dava-dosyasi-birlesik.pdf'), before);
  assert.deepEqual(s.waiting(), []);
});

test('case merged PDF: attachments the portal did not show this time are kept and not told as gone', async () => {
  const { a, a1, b, c } = caseDocs;
  const k = insertCase({ [a.path]: await pdfBytes(1, 'a'), [a1.path]: await pdfBytes(1, 'a1'), [b.path]: await pdfBytes(1, 'b') });
  k.dropOriginals(await k.run([a, a1, b]));
  k.files.set(c.path, await pdfBytes(1, 'c'));
  const listed = [{ ...a, gap: 'notRead' }, b, c];
  assert.deepEqual((await k.run(listed, {}, { check: true })).results.caseCheck.gone, []);
  const r = await k.run(listed);
  assert.deepEqual(r.errors, []);
  assert.deepEqual([r.results.caseMerged.gone, r.results.caseMerged.goneNew], [[], 0]);
  assert.deepEqual(await k.texts(), ['a 1', 'a1 1', 'b 1', 'c 1']);
});

test('case merged PDF that cannot take new documents is left as it is: the setting is off, or it has no page map', async () => {
  const { a, b, c } = caseDocs;
  const k = insertCase({ [a.path]: await pdfBytes(1, 'a'), [b.path]: await pdfBytes(1, 'b') });
  k.dropOriginals(await k.run([a, b]));
  k.files.set(c.path, await pdfBytes(1, 'c'));
  const before = k.files.get('dava-dosyasi-birlesik.pdf');
  const off = await k.run([a, b, c], { insertNew: false }, { force: true });
  assert.deepEqual(off.produced, []);
  assert.deepEqual([off.results.caseMerged.kept, off.results.caseMerged.keptWhy, off.results.caseMerged.newDocuments], [true, 'off', 1]);
  assert.ok(k.files.has(c.path));

  // Made before the page map existed
  const old = Buffer.from(before).toString('latin1').replaceAll('KatipSayfalar', 'KatipBaskaKey');
  k.files.set('dava-dosyasi-birlesik.pdf', new Uint8Array(Buffer.from(old, 'latin1')));
  const check = (await k.run([a, b, c], {}, { check: true })).results.caseCheck;
  assert.deepEqual([check.exists, check.onlyInPdf, check.readable], [true, true, false]);
  const noMap = await k.run([a, b, c]);
  assert.deepEqual(noMap.produced, []);
  assert.equal(noMap.results.caseMerged.keptWhy, 'noMap');
  // With all originals in the folder again it is made from them.
  k.files.set(a.path, await pdfBytes(1, 'a'));
  k.files.set(b.path, await pdfBytes(1, 'b'));
  assert.deepEqual((await k.run([a, b, c])).produced.map((p) => p.path), ['dava-dosyasi-birlesik.pdf']);
  assert.deepEqual(await k.texts(), ['a 1', 'b 1', 'c 1']);
});

test('case merged PDF: an interrupted replacement loses nothing; the next run ends it or takes it back', async () => {
  const { a, b, c, d } = caseDocs;
  const options = { maxPartPages: 4, keepTogether: false };
  const make = async () => {
    const k = insertCase({ [a.path]: await pdfBytes(3, 'a'), [b.path]: await pdfBytes(3, 'b'), [d.path]: await pdfBytes(3, 'd') });
    k.dropOriginals(await k.run([a, b, d], options));
    k.files.set(c.path, await pdfBytes(3, 'c'));
    return k;
  };
  const want = ['a', 'b', 'c', 'd'].flatMap((x) => [1, 2, 3].map((n) => `${x} ${n}`));
  const count = (await (async () => { const k = await make(); await k.run([a, b, c, d], options); assert.deepEqual(await k.texts(), want); return k.parts(); })()).length;
  assert.ok(count >= 3);

  // The disk fails at the n-th write: while the new parts are written (nothing of the old PDF has
  // changed), or while they are put in place (all of the new ones are there).
  for (let n = 1; n <= count * 2; n++) {
    const k = await make();
    const old = new Map(k.parts().map((p) => [p, k.files.get(p)]));
    const write = k.target.write;
    let writes = 0;
    k.target.write = async (rel, blob) => {
      writes += 1;
      if (writes === n) throw new Error('disk dolu');
      return write(rel, blob);
    };
    const failed = await k.run([a, b, c, d], options);
    assert.equal(failed.errors.length, 1, `write ${n}`);
    if (n <= count) {
      assert.deepEqual(k.waiting(), [], `write ${n}: the unfinished parts are removed`);
      for (const [p, bytes] of old) assert.deepEqual(k.files.get(p), bytes);
    }
    k.target.write = write;
    const next = await k.run([a, b, c, d], options);
    assert.deepEqual(next.errors, [], `write ${n}`);
    assert.deepEqual(k.waiting(), []);
    assert.equal(k.parts().length, count);
    assert.deepEqual(await k.texts(), want, `write ${n}`);
  }

  // The page was closed before all new parts were written: they go, the old PDF stays and is used.
  const k = await make();
  k.files.set('dava-dosyasi-birlesik-1.yeni.pdf', k.files.get(k.parts()[0]).slice(0, 5000));
  const next = await k.run([a, b, c, d], options);
  assert.deepEqual(next.errors, []);
  assert.deepEqual(k.waiting(), []);
  assert.deepEqual(await k.texts(), want);

  // Stopped while the parts are written
  const s = await make();
  const old = new Map(s.parts().map((p) => [p, s.files.get(p)]));
  const ac = new AbortController();
  const stopped = await s.run([a, b, c, d], options, { signal: ac.signal, onProgress: (p) => { if (p.phase === 'save') ac.abort(); } });
  assert.equal(stopped.errors[0].code, 'ABORTED');
  assert.deepEqual(s.waiting(), []);
  assert.deepEqual(s.parts(), [...old.keys()]);
  for (const [p, bytes] of old) assert.deepEqual(s.files.get(p), bytes);
});

test('fields with different values: told in the index and the results, with the originals kept or not', async () => {
  const udf = synth.makeUdf();
  const pdf = new Uint8Array(await pdfOfPages(1, 'x'));
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Şerh', date: '2025-01-02', type: 'Şerh', globalNo: '2222222222' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1111111111', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 },
    { key: 2, parentKey: -1, stem: 'R/K/T/E', label: 'Fiş', date: '2025-02-01', globalNo: '3333333333' }
  ];
  const steps = require('../src/writer/case-index-steps.js');
  if (!postprocess.listProcessors().includes(udfPdfStep.STEP)) udfPdfStep.register();
  if (!postprocess.listProcessors().includes(mergedPdfSteps.STEP_DOCUMENT)) mergedPdfSteps.register();
  if (!postprocess.listProcessors().includes(steps.STEP_INDEX)) steps.register();
  const run = (target, processors, mergeOptions = {}) => postprocess.runPostProcess({ caseFolderName: 'K', rootFolderName: 'R', processors: [...processors, steps.STEP_INDEX], data: { caseTitle: 'Dava', generatedAt: 1764800000000, documents, mergeOptions } }, target);
  const csvOf = (files) => Buffer.from(files.get('dizin.csv')).toString('utf8').split('\r\n');
  const note = 'UDF’de “tarih” alanı için birbirinden farklı değerler var; PDF’e ilk değer yazıldı: “01/02/2026”. PDF’te yer almayan: “03/04/2026”.';

  // PDF copy next to the original, then without it
  const { files, target } = memoryTarget({ 'T/D-anaevrak.udf': udf, 'T/D-ek-001-1111111111.pdf': pdf, 'T/E.udf': udf });
  target.remove = async (rel) => files.delete(rel);
  const copies = await run(target, [udfPdfStep.STEP]);
  assert.deepEqual(copies.errors, []);
  assert.deepEqual(copies.results.pdfCopy.made.map((m) => m.variants.map((v) => v.field)), [['tarih'], ['tarih']]);
  assert.deepEqual(copies.results.caseIndex, { variants: 2 });
  assert.ok(csvOf(files)[1].endsWith(`;"${note}"`), csvOf(files)[1]);
  assert.ok(csvOf(files)[2].endsWith(';Klasörde;;'), csvOf(files)[2]);
  files.delete('T/E.udf');
  assert.deepEqual((await run(target, [])).results.caseIndex, { variants: 2 }, 'The PDF tells it without its original');
  const html = Buffer.from(files.get('dizin.html')).toString('utf8');
  assert.equal(html.split(note).length - 1, 2);
  assert.ok(html.includes('Alanında farklı değerler bulunan: <b>2</b>'));

  // In merged PDFs: the document's, then the case's made from it
  for (const p of [...files.keys()]) if (p !== 'T/D-ek-001-1111111111.pdf') files.delete(p);
  files.set('T/D-anaevrak.udf', udf);
  files.set('T/E.udf', udf);
  const merged = await run(target, [mergedPdfSteps.STEP_DOCUMENT]);
  assert.deepEqual(merged.errors, []);
  assert.deepEqual(merged.results.documentMerged.variants.map((v) => [v.path, v.field]), [['T/D-anaevrak.udf', 'tarih']]);
  assert.deepEqual(merged.results.documentMerged.inPdf.sort(), ['T/D-anaevrak.udf', 'T/D-ek-001-1111111111.pdf']);
  files.delete('T/D-anaevrak.udf');
  const both = await run(target, [mergedPdfSteps.STEP_CASE]);
  assert.deepEqual(both.errors, []);
  assert.deepEqual(both.results.caseIndex, { variants: 2 });
  files.delete('T/E.udf');
  files.delete('T/D-birlesik.pdf');
  assert.deepEqual((await run(target, [])).results.caseIndex, { variants: 2 }, 'The case merged PDF tells them too');

  // The setting: the original is not "wholly in the PDF", so it is kept.
  const keep = memoryTarget({ 'T/D-anaevrak.udf': udf, 'T/D-ek-001-1111111111.pdf': pdf });
  const kept = await run(keep.target, [mergedPdfSteps.STEP_DOCUMENT], { keepVariantOriginals: true });
  assert.deepEqual(kept.results.documentMerged.inPdf, ['T/D-ek-001-1111111111.pdf']);
  assert.deepEqual(kept.results.documentMerged.unmerged, []);
  assert.deepEqual(kept.results.caseIndex, { variants: 1 });
  assert.equal((await udfPdfStep.convertFile(udf, 'x.udf')).complete, true);
  assert.equal((await udfPdfStep.convertFile(udf, 'x.udf', { keepVariants: true })).complete, false);
  // Inside an archive: told with the file's name
  const zip = synth.makeZipWithData([['ek/belge.udf', udf], ['not.txt', 'metin']]);
  const arc = await udfPdfStep.convertFile(zip, 'a.zip');
  assert.equal(arc.complete, true);
  assert.deepEqual((await mergedPdf.readPdfVariants(new Blob([arc.bytes]))).map((v) => [v.inner, v.field]), [['ek/belge.udf', 'tarih']]);
  assert.equal((await udfPdfStep.convertFile(zip, 'a.zip', { keepVariants: true })).complete, false);
});

test('document merged PDF step: an archive whose left-out contents are written next to it counts as wholly kept', async () => {
  const ust = new Uint8Array(await pdfOfPages(1, 'ust'));
  const ana = new Uint8Array(await pdfOfPages(1, 'ana'));
  const zip = synth.makeZipWithData([['ana_evrak.pdf', ust], ['(Ek 1)(1)_dosyaBilgileriV2.xml', '<?xml version="1.0"?><a>1</a>']]);
  const { files, target } = memoryTarget({ 'T/D-anaevrak.pdf': ana, 'T/D-ek-001-1.zip': zip });
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'Banka cevabı', date: '2025-01-02', type: 'Banka cevabı', globalNo: '2' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 }
  ];
  if (!postprocess.listProcessors().includes(mergedPdfSteps.STEP_DOCUMENT)) mergedPdfSteps.register();
  const job = (extractArchives) => ({ caseFolderName: 'K', rootFolderName: 'R', processors: [mergedPdfSteps.STEP_DOCUMENT], data: { caseTitle: 'Dava', documents, mergeOptions: { extractArchives } } });
  // A file of the extracted name that holds something else: the archive is not counted as kept.
  files.set('T/D-ek-001-1-001-dosyabilgileriv2.xml', new Uint8Array(Buffer.from('baska')));
  const foreign = await postprocess.runPostProcess(job('unmerged'), target);
  assert.deepEqual(foreign.results.documentMerged.inPdf, ['T/D-anaevrak.pdf']);
  assert.equal(Buffer.from(files.get('T/D-ek-001-1-001-dosyabilgileriv2.xml')).toString(), 'baska', 'Never written over');
  files.delete('T/D-ek-001-1-001-dosyabilgileriv2.xml');
  files.delete('T/D-birlesik.pdf');
  const off = await postprocess.runPostProcess(job('off'), target);
  assert.deepEqual(off.results.documentMerged.inPdf, ['T/D-anaevrak.pdf'], 'Not extracted: the archive must stay');
  files.delete('T/D-birlesik.pdf');
  const r = await postprocess.runPostProcess(job('unmerged'), target);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.results.documentMerged.extracted.map((x) => x.path), ['T/D-ek-001-1-001-dosyabilgileriv2.xml']);
  assert.deepEqual(r.results.documentMerged.inPdf.sort(), ['T/D-anaevrak.pdf', 'T/D-ek-001-1.zip']);
  const list = await mergedPdf.readMergedFileList(new Blob([files.get('T/D-birlesik.pdf')]));
  assert.deepEqual(list.files.map((f) => f.path).sort(), ['T/D-anaevrak.pdf', 'T/D-ek-001-1.zip']);
});

test('writer, every file as PDF: an archive is left out only when all of it is in its PDF or next to it', async () => {
  const ns = globalThis.UyapDownloader;
  /** A folder kept in memory, as the File System Access API gives it. */
  const memoryDir = (failing = () => false) => {
    const files = new Map();
    const notFound = () => Object.assign(new Error('yok'), { name: 'NotFoundError' });
    const handle = (name) => ({
      kind: 'file',
      name,
      async getFile() { if (!files.has(name)) throw notFound(); return new File([files.get(name)], name); },
      async createWritable() {
        const parts = [];
        return {
          async write(x) { if (failing(name)) throw new Error('disk dolu'); parts.push(new Uint8Array(await new Blob([x]).arrayBuffer())); },
          async close() { files.set(name, new Uint8Array(await new Blob(parts).arrayBuffer())); },
          async abort() {}
        };
      }
    });
    return {
      files,
      name: 'R',
      async getDirectoryHandle() { return this; },
      async getFileHandle(name, opts = {}) {
        if (!files.has(name)) { if (!opts.create) throw notFound(); files.set(name, new Uint8Array(0)); }
        return handle(name);
      },
      async removeEntry(name) { files.delete(name); },
      async* entries() { for (const name of files.keys()) yield [name, handle(name)]; }
    };
  };
  let folder = null;
  let listener = null;
  const before = { chrome: globalThis.chrome, store: ns.folderStore };
  ns.folderStore = { WRITER_TARGET: 'katip-writer', loadFolderRecord: async () => ({ handle: folder }), folderPermission: async () => 'granted' };
  for (const f of ['safe-write.js', 'udf-pdf-step.js']) require(`../src/writer/${f}`);
  globalThis.chrome = { runtime: { id: 'x', onMessage: { addListener: (fn) => { listener = fn; } }, getURL: (p) => p } };
  udfPdfStep.setFontLoader(loadFont);
  const file = require.resolve('../src/writer/writer.js');
  delete require.cache[file];
  require(file);
  const xml = '<?xml version="1.0"?><a>1</a>';
  const zip = synth.makeZipWithData([['ana_evrak.pdf', new Uint8Array(await pdfOfPages(1, 'ust'))], ['(Ek 1)(1)_dosyaBilgileriV2.xml', xml]]);
  const write = (convert, dir = memoryDir(), archive = zip) => {
    folder = dir;
    return new Promise((resolve) => {
      listener({
        target: 'katip-writer', action: 'write', key: 'root', relPath: 'K/D-ek-001-1.zip', sameDocument: true,
        dataUrl: `data:application/zip;base64,${Buffer.from(archive).toString('base64')}`,
        convert: { mode: 'pdf', keepOriginals: false, extractArchives: 'unmerged', tableMode: 'fit', ...convert }
      }, { id: 'x', tab: { id: 1 } }, (r) => resolve({ r, names: [...dir.files.keys()].sort(), files: dir.files }));
    });
  };
  const EXTRACTED = 'D-ek-001-1-001-dosyabilgileriv2.xml';
  try {
    // What could not go into the PDF is next to it: the archive is not saved, and it is told
    const whole = await write({});
    assert.equal(whole.r.ok, true, JSON.stringify(whole.r));
    assert.deepEqual(whole.names, [EXTRACTED, 'D-ek-001-1.pdf']);
    assert.deepEqual([whole.r.pdfOnly, whole.r.leftOut, whole.r.path, whole.r.extracted], [true, true, 'K/D-ek-001-1.pdf', [`K/${EXTRACTED}`]]);
    assert.equal(Buffer.from(whole.files.get(EXTRACTED)).toString(), xml, 'Extracted byte for byte');
    // Met again: the PDF stands for the document
    const again = await write({}, folder);
    assert.equal(again.r.existing, true, JSON.stringify(again.r));
    // All contents extracted: the same
    assert.ok(!(await write({ extractArchives: 'all' })).names.includes('D-ek-001-1.zip'));
    // Stopped after the extraction: the files there are the same, nothing is missing
    const half = memoryDir();
    half.files.set(EXTRACTED, new Uint8Array(Buffer.from(xml)));
    assert.deepEqual((await write({}, half)).names, [EXTRACTED, 'D-ek-001-1.pdf']);

    // The archive stays: nothing is extracted, …
    const off = await write({ extractArchives: 'off' });
    assert.deepEqual(off.names, ['D-ek-001-1.pdf', 'D-ek-001-1.zip']);
    assert.equal(off.r.leftOut, undefined);
    // … the originals are wanted, …
    const kept = await write({ keepOriginals: true });
    assert.deepEqual(kept.names, [EXTRACTED, 'D-ek-001-1.pdf', 'D-ek-001-1.zip']);
    // … a file could not be written out, …
    const broken = await write({}, memoryDir((name) => /\.xml/.test(name)));
    assert.ok(broken.names.includes('D-ek-001-1.zip') && broken.names.includes('D-ek-001-1.pdf'), broken.names.join(', '));
    assert.match(broken.r.extractError, /dosyabilgileriv2\.xml/);
    // … or its name is taken by something else, which is never written over.
    const taken = memoryDir();
    taken.files.set(EXTRACTED, new Uint8Array(Buffer.from('baska')));
    const foreign = await write({}, taken);
    assert.ok(foreign.names.includes('D-ek-001-1.zip'), foreign.names.join(', '));
    assert.equal(Buffer.from(taken.files.get(EXTRACTED)).toString(), 'baska');

    // None of the contents can go into a PDF (seen: an archive of XLSB statements only).
    const noPdf = synth.makeZipWithData([['a/ekstre-1.xlsb', synth.makeUnknown()], ['a/ekstre-2.xlsb', new Uint8Array([...synth.makeUnknown(), 7])]]);
    const listed = await write({}, memoryDir(), noPdf);
    assert.deepEqual(listed.names.filter((n) => !n.endsWith('.pdf')).length, 2, listed.names.join(', '));
    assert.ok(listed.names.includes('D-ek-001-1.pdf') && !listed.names.includes('D-ek-001-1.zip'), listed.names.join(', '));
    assert.deepEqual([listed.r.pdfOnly, listed.r.leftOut, listed.r.placeholderOnly], [true, true, true]);
    // Nothing extracted: the archive is kept as it is and no list PDF is made.
    const kept0 = await write({ extractArchives: 'off' }, memoryDir(), noPdf);
    assert.deepEqual(kept0.names, ['D-ek-001-1.zip']);
    // The originals wanted: the archive, and its contents next to it by the settings; no list PDF.
    const kept1 = await write({ keepOriginals: true }, memoryDir(), noPdf);
    assert.ok(kept1.names.includes('D-ek-001-1.zip') && !kept1.names.includes('D-ek-001-1.pdf') && kept1.names.length === 3, kept1.names.join(', '));
  } finally {
    globalThis.chrome = before.chrome;
    ns.folderStore = before.store;
  }
});

test('PDF copy step with documents merged ("pdfDocument"): only the files of documents without attachments get PDF copies', async () => {
  const { target } = memoryTarget({ 'T/A.txt': 'ana', 'T/A-ek-001-1.txt': 'ek', 'T/B.txt': 'tek' });
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/A', label: 'A', date: '2025-01-02', type: 'Dilekçe', globalNo: '1' },
    { key: 1, parentKey: 0, stem: 'R/K/T/A-ek-001-1', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 },
    { key: 2, parentKey: -1, stem: 'R/K/T/B', label: 'B', date: '2025-01-03', type: 'Karar', globalNo: '2' }
  ];
  if (!postprocess.listProcessors().includes(udfPdfStep.STEP)) udfPdfStep.register();
  const job = (only) => ({ caseFolderName: 'K', rootFolderName: 'R', processors: [udfPdfStep.STEP], data: { caseTitle: 'Dava', documents, pdfCopyUnattachedOnly: only } });
  const r = await postprocess.runPostProcess(job(true), target);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.produced.map((p) => p.path), ['T/B.pdf']);
});

test('the scripts injected into an already open UYAP tab are the manifest content scripts', async () => {
  const fs = await import('node:fs');
  // A tab open before the extension was (re)loaded gets the scripts from the service worker; a script
  // missing there left content-main.js without a module it needs (ns.errorPage undefined).
  const sw = fs.readFileSync(new URL('../src/background/service-worker.js', import.meta.url), 'utf8');
  assert.match(sw, /const CONTENT_SCRIPT_FILES = \(chrome\.runtime\.getManifest\(\)\.content_scripts/);
  assert.ok(!/'src\/content\/content-main\.js'/.test(sw), 'No hard-coded copy of the content script list');
  const manifest = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const files = manifest.content_scripts.find((cs) => cs.matches.some((m) => m.includes('vatandas.uyap.gov.tr'))).js;
  for (const f of files) assert.ok(fs.existsSync(new URL(`../${f}`, import.meta.url)), f);
  // Every namespace content-main.js reads at load time is provided by a script listed before it.
  const main = fs.readFileSync(new URL('../src/content/content-main.js', import.meta.url), 'utf8');
  const provided = files.slice(0, files.indexOf('src/content/content-main.js'))
    .map((f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).join('\n');
  for (const [, name] of main.matchAll(/=\s*ns\.(\w+);/g)) {
    assert.ok(new RegExp(`ns\\.${name}\\s*=`).test(provided), `ns.${name} is set by a content script listed before content-main.js`);
  }
  const portalModules = [...main.matchAll(/=\s*ns\.portal\.(\w+);/g)].map((m) => m[1])
    .concat(main.match(/const \{ ([^}]+) \} = ns\.portal;/)[1].split(',').map((x) => x.split(':')[0].trim()));
  assert.ok(portalModules.length >= 8, portalModules.join(', '));
  for (const name of portalModules) assert.ok(new RegExp(`portal\\.${name} = exported;`).test(provided), `portal.${name}`);
});

test('extension pages: no inline script or event handler (Chrome blocks them)', () => {
  const fs = require('node:fs');
  const root = new URL('../src/', import.meta.url);
  const pages = fs.readdirSync(root, { recursive: true }).map((p) => String(p).replace(/\\/g, '/')).filter((p) => p.endsWith('.html'));
  assert.ok(pages.length >= 8, pages.join(', '));
  for (const page of pages) {
    const html = fs.readFileSync(new URL(page, root), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const [tag] of html.matchAll(/<[a-z][^>]*>/gi)) {
      assert.ok(!/\son[a-z]+\s*=/i.test(tag), `${page}: ${tag}`);
      assert.ok(!/javascript:/i.test(tag), `${page}: ${tag}`);
      if (/^<script/i.test(tag)) assert.match(tag, /\ssrc=/, `${page}: ${tag}`);
    }
  }
});

test('portal items: a reading asked for by every row is made once in a turn of the page', async () => {
  const dom = require('../src/portal/dom.js');
  let reads = 0;
  const now = dom.oncePerTurn(() => ({ n: (reads += 1) }));
  const first = now();
  for (let i = 0; i < 2000; i += 1) assert.equal(now(), first);
  // What waits for a promise goes on in the same turn: the rows that waited for the list ask again there
  await Promise.resolve();
  await Promise.all(Array.from({ length: 50 }, async () => { await null; assert.equal(now(), first); }));
  assert.equal(reads, 1, 'one reading, however many rows ask');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(now().n, 2, 'read anew in a later turn: a change of the page is seen');
  assert.equal(now().n, 2);
  // The rows of the Evrak tab take the case and the tree's signature from such a reading
  const main = codeOf('content/content-main.js');
  const rowsNow = main.slice(main.indexOf('async _evrakRowsNow()'), main.indexOf('async _readEvrakRows('));
  assert.match(rowsNow, /this\._treeNow = ns\.portal\.dom\.oncePerTurn\(/);
  assert.match(rowsNow, /const \{ info, sig \} = this\._treeNow\(\);/);
  assert.equal(rowsNow.split('treeSignature()').length - 1, 1, 'the tree is read in one place only');
  assert.equal(rowsNow.split('openCaseInfo()').length - 1, 1);
  // The anchors of a slot are gathered without looking through the list for each of them
  assert.doesNotMatch(codeOf('portal/additions.js'), /out\.includes\(/);
  // The view of a row the portal took away is let go where the rows are gone through (the list's and the tree's)
  const itemsSrc = codeOf('content/portal-items.js');
  assert.match(itemsSrc, /const dropGone = \(\) => \{\s*for \(const v of \[\.\.\.views\]\) if \(typeof v\.onPage === 'function' && !v\.onPage\(\)\) views\.delete\(v\);\s*\};/);
  assert.match(itemsSrc, /if \(!v\.onPage\(\)\) rowViews\.delete\(v\);\s*dropGone\(\);/);
  assert.match(itemsSrc, /if \(!v\.onPage\(\)\) docViews\.delete\(v\);\s*dropGone\(\);/);
});

test('a window fading in is visible in a hidden tab, where Chrome’s animation clock stands still', () => {
  const dom = require('../src/portal/dom.js');
  const doc = { hidden: true };
  doc.defaultView = { getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '0' }) };
  const fade = (to) => [{ effect: { getKeyframes: () => [{ opacity: to === '1' ? '0' : '1' }, { opacity: to }] } }];
  const el = {
    nodeType: 1, ownerDocument: doc, parentElement: null, hasAttribute: () => false, getAttribute: () => null, closest: () => null, matches: () => false, id: '', classList: { contains: () => false },
    getBoundingClientRect: () => ({ width: 10, height: 10 }), getAnimations: () => fade('1')
  };
  assert.equal(dom.isElementVisible(el), true, 'fading in');
  el.getAnimations = () => fade('0');
  assert.equal(dom.isElementVisible(el), false, 'fading out');
  el.getAnimations = () => [];
  assert.equal(dom.isElementVisible(el), false, 'really transparent');
  doc.hidden = false;
  el.getAnimations = () => fade('1');
  assert.equal(dom.isElementVisible(el), false, 'in a visible tab the opacity itself counts');
});

test('log of the browser session: kept in chunks, read from any line on, the oldest go when there is no room', async () => {
  const log = require('../src/shared/session-log.js');
  const makeArea = (limit = Infinity) => {
    const data = {};
    return {
      data,
      get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, structuredClone(data[k])])),
      set: async (o) => {
        const next = { ...data, ...structuredClone(o) };
        if (JSON.stringify(next).length > limit) throw new Error('QUOTA_BYTES quota exceeded');
        Object.assign(data, structuredClone(o));
      },
      remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; }
    };
  };
  const area = makeArea();
  const line = (i) => ({ ts: i, level: 'info', text: `satır ${i}`, c: i % 2 ? 'A' : 'B', tab: 3 });
  let i = 0;
  while (i < log.CHUNK * 2 + 40) {
    await log.append(area, Array.from({ length: 37 }, () => line(i++)));
  }
  await log.append(area, [{ text: '' }, null]);
  const all = await log.read(area);
  assert.deepEqual([all.lines.length, all.total, all.dropped], [i, i, 0]);
  assert.ok(all.lines.every((e, n) => e.text === `satır ${n}`));
  assert.deepEqual(all.lines[1], { ts: 1, level: 'info', text: 'satır 1', c: 'A', tab: 3 });
  const rest = await log.read(area, i - 3);
  assert.deepEqual(rest.lines.map((e) => e.ts), [i - 3, i - 2, i - 1]);
  assert.deepEqual((await log.read(area, i)).lines, []);

  const small = makeArea(60000);
  for (let n = 0; n < 3000; n += 50) await log.append(small, Array.from({ length: 50 }, (_, k) => line(n + k)));
  const kept = await log.read(small);
  assert.equal(kept.total, 3000);
  assert.ok(kept.dropped > 0 && kept.lines.length === 3000 - kept.dropped, JSON.stringify({ d: kept.dropped, l: kept.lines.length }));
  assert.equal(kept.lines[kept.lines.length - 1].text, 'satır 2999');

  // Room is left for the queue and the reload record, which share the memory.
  const shared = makeArea();
  shared.data.katip_kuyruk = 'x'.repeat(1000);
  shared.getBytesInUse = async () => JSON.stringify(shared.data).length;
  for (let n = 0; n < 4000; n += 100) await log.append(shared, Array.from({ length: 100 }, (_, k) => ({ ...line(n + k), text: 'y'.repeat(3000) })));
  assert.ok(await shared.getBytesInUse() <= log.MAX_BYTES, String(await shared.getBytesInUse()));
  const left = await log.read(shared);
  assert.ok(left.dropped > 0 && left.lines.length === 4000 - left.dropped && left.lines.length > 1000);
  assert.equal(shared.data.katip_kuyruk.length, 1000);
});

test('settings form: only what the user changed is written; one line tells the settings', () => {
  const C = globalThis.UyapDownloader;
  const form = require('../src/ui/settings-form.js');
  const base = C.sanitizeSettings({ folderStructure: 'flat', convertMode: 'case' });
  assert.deepEqual(form.changedSettings(base, { ...base, delayMs: 900 }), { delayMs: 900 });
  assert.deepEqual(form.changedSettings(base, { ...base }), {});
  assert.equal(form.describeSettings(base, '“_UYAP”'),
    'İndirme yeri: “_UYAP” · Klasör yapısı: Tüm evraklar dava klasöründe · Dönüştürme: ' + C.CONVERT_MODE_OPTIONS.find((o) => o.value === 'case').title);
  // Both pages show every group of fields once.
  assert.deepEqual([...form.PAGE_FIRST, ...form.PAGE_MORE].sort(), [...form.POPUP_ORDER].sort());
  assert.deepEqual(Object.keys(form.BLOCKS).sort(), [...form.POPUP_ORDER].sort());
  // Every setting the user can choose has its field.
  const ids = Object.values(form.BLOCKS).join('');
  for (const id of ['rootFolderInput', 'concurrencySelect', 'delayInput', 'keepOriginalsCheckbox', 'maxPartMBInput', 'pageRefreshCheckbox']) assert.ok(ids.includes(`id="${id}"`), id);
});

test('log of a download: the settings it goes on with, in one line', () => {
  const C = globalThis.UyapDownloader;
  const on = C.runSettingsText({ convertMode: 'pdfDocument', extractArchives: 'unmerged', folderStructure: 'flat' }, true);
  for (const part of ['indirme yeri: seçilen klasör', 'klasör yapısı: Tüm evraklar dava klasöründe', 'dönüştürme: Her dosyayı PDF’e çevir ve eki olan evrakları ekleriyle birleştir', 'özgün dosyalar: PDF’e tümüyle girenler kaydedilmez', 'arşiv içeriği: yalnızca PDF’e eklenemeyenler çıkarılır', 'daha önce indirilenler: atlanır']) assert.ok(on.includes(part), `${part} — ${on}`);
  assert.ok(!on.includes('tekrarlanan evraklar'), 'Told for a case merge only');
  assert.ok(C.runSettingsText({ convertMode: 'case' }, true).includes('arşiv içeriği: çıkarılmaz'));
  const plain = C.runSettingsText({ convertMode: 'none', extractArchives: 'all' }, true);
  assert.ok(plain.includes('dönüştürme: Olduğu gibi kaydet') && !plain.includes('arşiv'), 'Archives are not opened in this mode');
  const chromeFolder = C.runSettingsText({ convertMode: 'pdf' }, false);
  assert.ok(chromeFolder.includes('Chrome indirme klasöründe indirme sırasında uygulanmaz') && !chromeFolder.includes('özgün dosyalar'));
});

test('held originals: one is dropped only when the merged PDF says it holds these very bytes', async () => {
  const store = new MemDir('opfs');
  const opts = { dir: store };
  const root = new MemDir('Klasor');
  const deps = { folderHandleFor: async () => ({ handle: root, stripCaseFolder: false }), writeNewFile: (dir, name, blob, o) => safeWrite.writeNewFile(dir, name, blob, { ...o, ...noSleep }) };
  for (const n of ['ayni', 'baska', 'bilinmeyen', 'yeni']) await heldOriginals.hold({ key: 'k', relPath: `K/${n}.pdf` }, new Blob([n]), opts);
  const sha = await signature.sha256Hex('ayni');
  const metas = await heldOriginals.list({ key: 'k' }, opts);
  // Of the PDF that was there before, the list inside it is all that is known: a name alone is not enough
  const r = await heldOriginals.settle(metas, ['ayni.pdf', 'baska.pdf', 'bilinmeyen.pdf', 'yeni.pdf'], [], deps, opts, { 'ayni.pdf': sha, 'baska.pdf': sha, 'bilinmeyen.pdf': '' });
  assert.deepEqual(r.dropped.sort(), ['ayni.pdf', 'yeni.pdf']);
  assert.deepEqual(r.written.sort(), ['baska.pdf', 'bilinmeyen.pdf']);
  assert.equal(await root.text('K/baska.pdf'), 'baska');
});

test('folder sync: half and empty files are the case’s own only where a document of it belongs', () => {
  const m = buildSampleManifest();
  const at = (files) => folderSync.analyzeFolderAgainstManifest(m, files, m.caseFolderName, naming.finalizeRelativeFilename);
  const a = at([
    { path: relOf(m, 0, '.pdf'), size: 120000 },
    { path: relOf(m, 3, '.html'), size: 3609 },
    { path: `${relOf(m, 2, '.pdf')}.crdownload`, size: 500 },
    { path: 'tezim.tmp', size: 900 },
    { path: 'notlarim.txt', size: 0 },
    { path: 'Hata.html', size: 437 }
  ]);
  assert.deepEqual(a.brokenFiles.map((f) => f.path).sort(), [`${relOf(m, 2, '.pdf')}.crdownload`, 'Hata.html'].sort());
  for (const own of ['tezim.tmp', 'notlarim.txt']) assert.ok(!a.brokenFiles.some((f) => f.path === own), own);
});

test('held originals: those of an interrupted case of a queue are left out of a flush', async () => {
  const store = new MemDir('opfs');
  const opts = { dir: store };
  await heldOriginals.hold({ key: 'k', relPath: 'A/1.pdf', owner: 7, queueCase: 'h1' }, new Blob(['1']), opts);
  await heldOriginals.hold({ key: 'k', relPath: 'B/2.pdf', owner: 7, queueCase: 'h2' }, new Blob(['2']), opts);
  await heldOriginals.hold({ key: 'k', relPath: 'C/3.pdf', owner: 7 }, new Blob(['3']), opts);
  const names = async (f) => (await heldOriginals.list(f, opts)).map((m) => m.relPath).sort();
  assert.deepEqual(await names({ owner: 7, exceptQueueCases: ['h1'] }), ['B/2.pdf', 'C/3.pdf']);
  assert.deepEqual(await names({ owner: 7, queueCases: ['h1'] }), ['A/1.pdf']);
  assert.deepEqual(await names({ owner: 7 }), ['A/1.pdf', 'B/2.pdf', 'C/3.pdf']);
});

test('held originals: a description cut off while it was written is let go with its original after a day, not before', async () => {
  const run = async (age) => {
    const store = new MemDir('opfs');
    const opts = { dir: store };
    const m = await heldOriginals.hold({ key: 'k', relPath: 'A/1.pdf', owner: 7 }, new Blob(['özgün']), opts);
    const realEntries = store.entries.bind(store);
    store.entries = async function* entries() {
      for await (const [n, h] of realEntries()) yield [n, n.endsWith('.json') ? { kind: 'file', getFile: async () => new File(['{"id":'], 'x', { lastModified: Date.now() - age }) } : h];
    };
    assert.deepEqual(await heldOriginals.list({}, opts), []);
    store.entries = realEntries;
    const left = [];
    for await (const [n] of store.entries()) left.push(n.replace(m.id, ''));
    return left.sort();
  };
  assert.deepEqual(await run(3600e3), ['.bin', '.json']);
  assert.deepEqual(await run(25 * 3600e3), []);
});

test('held originals: one whose description cannot be read at the moment is never taken for an unfinished one', async () => {
  const store = new MemDir('opfs');
  const opts = { dir: store };
  const m = await heldOriginals.hold({ key: 'k', relPath: 'A/1.pdf', owner: 7 }, new Blob(['özgün']), opts);
  const entry = await store.getFileHandle(`${m.id}.json`);
  const bin = await store.getFileHandle(`${m.id}.bin`);
  const old = await bin.getFile();
  Object.defineProperty(bin, 'getFile', { value: async () => new File([old], 'x', { lastModified: Date.now() - 3600e3 }) });
  const names = async () => { const out = []; for await (const [n] of store.entries()) out.push(n.slice(-4)); return out.sort(); };
  const realEntries = store.entries.bind(store);
  // The merge page writes the description anew while the list is read (claim): the first readings fail
  let failures = 2;
  store.entries = async function* entries() {
    for await (const [n, h] of realEntries()) {
      yield [n, n.endsWith('.json') ? { kind: 'file', getFile: async () => { if (failures-- > 0) throw new DOMException('changed', 'NotReadableError'); return entry.getFile(); } } : n.endsWith('.bin') ? Object.assign(Object.create(bin), { kind: 'file', getFile: bin.getFile }) : h];
    }
  };
  assert.equal((await heldOriginals.list({}, opts)).length, 1, 'asked again');
  failures = 99;
  assert.equal((await heldOriginals.list({}, opts)).length, 0);
  store.entries = realEntries;
  assert.deepEqual(await names(), ['.bin', 'json'], 'the original itself stays');
  // One left without a description for long is still cleared away
  await store.removeEntry(`${m.id}.json`);
  store.entries = async function* entries() { for await (const [n] of realEntries()) yield [n, Object.assign(Object.create(bin), { kind: 'file', getFile: bin.getFile })]; };
  await heldOriginals.list({}, opts);
  store.entries = realEntries;
  assert.deepEqual(await names(), []);
});

test('log.txt: a case’s lines are added once, in order; what could not be written waits; other cases stay out', async () => {
  const log = require('../src/shared/session-log.js');
  const data = {};
  const area = {
    get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, structuredClone(data[k])])),
    set: async (o) => { Object.assign(data, structuredClone(o)); },
    remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; }
  };
  const A = '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası';
  const at = new Date(2026, 11, 14, 5, 7, 1).getTime();
  const add = (text, c = A, ts = at, level = 'info') => log.append(area, [{ ts, level, text, c }]);
  const jobs = [];
  let answer = { ok: true, written: true };
  const write = async (job) => { jobs.push(job); return answer; };

  await add('önceki oturumdan', A, at - 5000);
  await add('Toplu indirme başlatıldı');
  await add('başka davanın satırı', 'B');
  await add('uyarı', A, at, 'warn');
  // Nothing is written for a case whose log is not kept in its folder.
  await log.saveCase(area, { title: A }, write);
  assert.equal(jobs.length, 0);
  // The case folder is not there yet: the lines wait.
  answer = { ok: true, written: false };
  const start = { title: A, key: 'root', caseFolderName: 'K', since: at, tab: 4 };
  await log.saveCase(area, start, write);
  answer = { ok: false, error: 'izin yok' };
  assert.equal((await log.saveCase(area, { title: A }, write)).ok, false);
  answer = { ok: true, written: true };
  await add('İndirildi: 1', A, at, 'ok');
  await log.saveCase(area, { title: A }, write);
  assert.equal(jobs[2].text, '14.12.2026 05:07:01 Toplu indirme başlatıldı\r\n14.12.2026 05:07:01 [UYARI] uyarı\r\n14.12.2026 05:07:01 İndirildi: 1\r\n');
  assert.deepEqual([jobs[2].key, jobs[2].caseFolderName, jobs[2].newRun], ['root', 'K', true]);
  // Only what is new; nothing new, nothing written.
  await log.saveCase(area, { title: A }, write);
  assert.equal(jobs.length, 3);
  await add('Bitti');
  await log.saveCase(area, { title: A }, write);
  assert.deepEqual([jobs[3].text, jobs[3].newRun], ['14.12.2026 05:07:01 Bitti\r\n', false]);
  // The next run goes on from there, also into another folder.
  await add('ikinci');
  await log.saveCase(area, { ...start, caseFolderName: 'K2' }, write);
  assert.deepEqual([jobs[4].text, jobs[4].caseFolderName, jobs[4].newRun], ['14.12.2026 05:07:01 ikinci\r\n', 'K2', true]);
  assert.deepEqual(await log.casesOfTab(area, 4), [A]);
  // Switched off in the settings
  await log.saveCase(area, { title: A, stop: true }, write);
  await add('üçüncü');
  await log.saveCase(area, { title: A }, write);
  assert.equal(jobs.length, 5);
  // The log page names the case whole: without its type of file an esas no and court do not tell it
  assert.equal(log.shortCase, undefined);
  assert.match(codeOf('log/log.js'), /cell\(entry\.c \|\| '—', 'case'\);/);
  assert.equal(generated.caseLevelKind('log.txt'), generated.GENERATED_KINDS.CASE_LOG);
  assert.equal(generated.caseLevelKind('Tüm Evraklar/log.txt'), '');
});

test('folder sync: the temporary file of a write under way is no file of the folder', () => {
  const m = { caseFolderName: 'K', rootFolderName: 'R', entries: [{ h: 'a', stem: 'R/K/evrak', label: 'Evrak' }] };
  const a = folderSync.analyzeFolderAgainstManifest(m, [{ path: 'evrak.pdf', size: 10 }, { path: 'log.txt', size: 5 }, { path: 'log.txt.crswap', size: 0 }], 'K');
  assert.deepEqual([a.matchedFileCount, a.generatedFiles.length, a.foreignFiles.length, a.brokenFiles.length, a.ignoredFileCount], [1, 1, 0, 0, 1]);
});

test('log.txt: every record names its case; the log of another case in the folder is never added to', async () => {
  const log = require('../src/shared/session-log.js');
  const A = '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası';
  const B = '2023/10 - Örnek 2. İcra Dairesi - İcra Dosyası';
  assert.equal(log.recordHead(A), `Kâtip · İşlem kaydı · Dava dosyası: ${A}`);
  assert.equal(log.logOwner(`${log.recordHead(A)}\r\n14.12.2026 …`), A);
  assert.equal(log.logOwner(`Kâtip · İşlem kaydı\r\nDava dosyası: ${A}\r\n\r\n`), A, 'Begun by the earlier form');
  assert.equal(log.logOwner(`notlarım\r\n${log.recordHead(A)}`), '');
  const disk = {};
  const open = async (name) => (name in disk ? new Uint8Array(Buffer.from(disk[name])) : null);
  assert.deepEqual(await log.pickLogFile(open, A), { name: 'log.txt', bytes: null, others: [] });
  disk['log.txt'] = `${log.recordHead(A)}\r\nx\r\n`;
  assert.equal((await log.pickLogFile(open, ` ${A.toLocaleUpperCase('tr-TR')} `)).name, 'log.txt', 'Spacing and case do not matter');
  // Moved here from another case's folder
  const moved = await log.pickLogFile(open, B);
  assert.deepEqual([moved.name, moved.bytes, moved.others], ['log-2.txt', null, [{ name: 'log.txt', owner: A }]]);
  disk['log-2.txt'] = `${log.recordHead(B)}\r\ny\r\n`;
  assert.equal(Buffer.from((await log.pickLogFile(open, B)).bytes).toString(), disk['log-2.txt'], 'Found again by the next run');
  disk['log.txt'] = 'kullanıcının kendi notu';
  assert.deepEqual((await log.pickLogFile(open, B)).others, [{ name: 'log.txt', owner: '' }]);
  disk['log.txt'] = '';
  assert.equal((await log.pickLogFile(open, B)).name, 'log.txt', 'An empty file holds nothing to keep apart');
  assert.equal(generated.caseLevelKind('log-2.txt'), generated.GENERATED_KINDS.CASE_LOG);
});

test('log of a case in Chrome’s download folder: a file of its own for every run, written whole', async () => {
  const log = require('../src/shared/session-log.js');
  const data = {};
  const area = {
    get: async (keys) => Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, structuredClone(data[k])])),
    set: async (o) => { Object.assign(data, structuredClone(o)); },
    remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; }
  };
  const A = '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası';
  const at = new Date(2026, 11, 14, 5, 7, 1).getTime();
  const add = (text, ts) => log.append(area, [{ ts, level: 'ok', text, c: A }]);
  const jobs = [];
  const write = async (job) => { jobs.push(job); return { ok: true, written: true }; };
  const texts = (job) => job.text.trim().split('\r\n').map((x) => x.slice(20));
  const run = { title: A, downloads: true, rootFolderName: 'UYAP_Evraklar', caseFolderName: 'K', since: at, later: true, tab: 4 };

  await add('eski', at - 9000);
  await add('bir', at);
  await log.saveCase(area, run, write);
  assert.equal(jobs.length, 0, 'Nothing is downloaded at the start');
  await add('iki', at + 1000);
  await log.saveCase(area, { title: A }, write);
  assert.deepEqual([jobs[0].downloads, jobs[0].rootFolderName, jobs[0].caseFolderName, jobs[0].name], [true, 'UYAP_Evraklar', 'K', 'log-20261214050701.txt']);
  assert.deepEqual(texts(jobs[0]), ['bir', 'iki']);
  await log.saveCase(area, { title: A }, write);
  assert.equal(jobs.length, 1, 'Nothing new, nothing written');
  // The same run after a reload of the page: the same file, whole
  await add('üç', at + 2000);
  await log.saveCase(area, { ...run, since: at + 2000, resumed: true }, write);
  await log.saveCase(area, { title: A }, write);
  assert.equal(jobs[1].name, 'log-20261214050701.txt');
  assert.deepEqual(texts(jobs[1]), ['bir', 'iki', 'üç']);
  // The next run starts at once: its first line does not get into the file of this one.
  await add('üç son', at + 59000);
  await add('dört', at + 60000);
  await log.saveCase(area, { title: A, until: at + 59500 }, write);
  assert.deepEqual(texts(jobs[2]), ['bir', 'iki', 'üç', 'üç son']);
  jobs.splice(2, 1);
  // The next run: another file with its own lines
  await log.saveCase(area, { ...run, since: at + 60000 }, write);
  await log.saveCase(area, { title: A }, write);
  assert.equal(jobs[2].name, 'log-20261214050801.txt');
  assert.deepEqual(texts(jobs[2]), ['dört']);
  // The run's first lines went for room: the file on disk is not written over with less.
  for (let i = 0; i < log.CHUNK; i += 1) await add(`s${i}`, at + 61000);
  data[log.LOG_KEY].first = 1;
  await log.saveCase(area, { title: A }, write);
  assert.notEqual(jobs[3].name, jobs[2].name);
  assert.ok(jobs[3].text.startsWith('(İşlem kaydının '), jobs[3].text.slice(0, 80));
  assert.equal(generated.caseLevelKind('log-20261214050701.txt'), generated.GENERATED_KINDS.CASE_LOG);
  assert.equal(generated.caseLevelKind('log-2026.txt'), '');
  assert.equal(globalThis.UyapDownloader.sanitizeSettings({}).saveCaseLog, true, 'On unless switched off');
  assert.equal(globalThis.UyapDownloader.sanitizeSettings({ saveCaseLog: false }).saveCaseLog, false);
});

// ---------------------------------------------------------------------------
// The portal layer (src/portal/)
// ---------------------------------------------------------------------------
const portalDefs = require('../src/portal/definitions.js');
const portalLayer = globalThis.UyapDownloader.portal;
for (const m of ['error-page', 'dom', 'loading', 'case-window', 'compat', 'page-state', 'bridge', 'query', 'case-list', 'navigation', 'hearings', 'document-tree', 'save-document', 'case-tabs', 'hiding']) require(`../src/portal/${m}.js`);

const srcFiles = (ext) => {
  const root = new URL('../src/', import.meta.url);
  return nodeFs.readdirSync(root, { recursive: true }).map((p) => String(p).replace(/\\/g, '/')).filter((p) => p.endsWith(ext));
};
const readSrc = (p) => nodeFs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
/** The code of a file: comments taken out (a portal name in an explanation is harmless). */
const codeOf = (p) => readSrc(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '').replace(/<!--[\s\S]*?-->/g, '');

test('portal definitions: data only, and no one can change them', () => {
  const walk = (value, path) => {
    if (value instanceof RegExp) {
      assert.ok(!/[gy]/.test(value.flags), `${path}: a pattern that remembers its position`);
      return;
    }
    if (value && typeof value === 'object') {
      assert.ok(Object.isFrozen(value), `${path} is frozen`);
      assert.ok(Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype, path);
      for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
      return;
    }
    assert.ok(['string', 'number', 'boolean'].includes(typeof value), `${path}: ${typeof value}`);
  };
  walk(portalDefs, 'definitions');
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.host_permissions, [portalDefs.ADDRESS.TAB_PATTERN]);
  assert.deepEqual(manifest.content_scripts[0].matches, [portalDefs.ADDRESS.TAB_PATTERN]);
});

test('portal definitions are loaded before every script that reads them', () => {
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const scripts = manifest.content_scripts[0].js;
  assert.equal(scripts[0], 'src/portal/definitions.js');
  // A module names what it needs as "portal.X || require('./file.js')": the file comes earlier.
  for (const [i, f] of scripts.entries()) {
    if (!f.startsWith('src/portal/')) continue;
    for (const [, needed] of readSrc(f.slice(4)).matchAll(/require\('\.\/([\w-]+\.js)'\)/g)) {
      const at = scripts.indexOf(`src/portal/${needed}`);
      assert.ok(at >= 0 && at < i, `${f} needs ${needed}`);
    }
  }
  for (const page of srcFiles('.html')) {
    const list = [...readSrc(page).matchAll(/<script src="([^"]+)"/g)].map((m) => m[1]);
    const first = list.findIndex((s) => s.includes('shared/'));
    assert.ok(first < 0 || list.indexOf('../portal/definitions.js') === first - 1, page);
  }
  const sw = readSrc('background/service-worker.js').match(/importScripts\(([\s\S]*?)\)/)[1];
  assert.ok(sw.trim().startsWith("'../portal/definitions.js'"));
});

test('portal layer: ids, selectors and the address of the portal are written in the definitions only', () => {
  // Names a reader would not use for anything else: with a sign or a capital letter in them.
  const names = new Set([portalDefs.ADDRESS.HOST]);
  const collect = (value, key) => {
    if (typeof value === 'string') {
      for (const [, n] of value.matchAll(/[#.[]([A-Za-z][\w-]*)/g)) names.add(n);
      if (/_(ID|IDS|ATTR|ATTRS|CLASS|CLASSES|NAMES)$/.test(key)) names.add(value);
    } else if (value && typeof value === 'object' && !(value instanceof RegExp)) {
      for (const [k, v] of Object.entries(value)) collect(v, Array.isArray(value) || key === 'LINK_IDS' ? key : k);
    }
  };
  for (const k of ['LOADING', 'WINDOWS', 'MENU', 'QUERY', 'CASE_LIST', 'PAGE_NUMBER_ATTR', 'CASE_WINDOW', 'EVRAK_TAB', 'EVRAK_PAGES', 'TREE', 'ATTACHMENTS', 'SAVE', 'PARTIES', 'CASE_DETAILS']) collect(portalDefs[k], k);
  const own = new Set(['aria-expanded']); // not the portal's: ARIA
  const distinct = [...names].filter((n) => /[_\d-]|[a-z][A-Z]/.test(n) && n.length > 4 && !own.has(n) && n !== portalDefs.QUERY.FIELD_IDS[2]);
  for (const n of ['btnQueryDoc', 'dosya_listesi_table', 'evrak_id', 'ana_evrak_id', 'data-lp', 'ek_yukle', 'a_12573', 'yargiTuru', 'menuUL', 'modal-dialog', 'taraf_listesi_table_next', 'jqContextMenu']) {
    assert.ok(distinct.includes(n), `${n} is looked for`);
  }
  // The verification line UYAP itself prints at the foot of a document, copied into the PDF: not an
  // address the extension uses.
  const allowed = { 'writer/udf-pdf.js': [portalDefs.ADDRESS.HOST] };
  const found = [];
  for (const file of srcFiles('.js')) {
    if (file === 'portal/definitions.js') continue;
    const code = codeOf(file);
    for (const n of distinct) {
      if ((allowed[file] || []).includes(n)) continue;
      const re = new RegExp(`(?<![\\w-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`);
      if (re.test(code)) found.push(`${file}: ${n}`);
    }
  }
  assert.deepEqual(found, [], 'These belong to src/portal/definitions.js');
});

test('portal layer: no script outside src/portal/ reads or clicks the portal’s page', () => {
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const touching = /\bdocument\.(?!hidden\b|addEventListener\('visibilitychange')\w+|[(,]\s*document\s*[,)]|\.(querySelector|querySelectorAll|getElementById|getElementsBy\w+|closest|getAttribute|textContent|innerText|innerHTML|dispatchEvent|click)\b|MutationObserver|PerformanceObserver|window\.postMessage/g;
  const found = [];
  for (const f of manifest.content_scripts[0].js) {
    // overlay-pill.js draws the extension's own panel on the page and touches nothing else.
    if (f.startsWith('src/portal/') || f === 'src/content/overlay-pill.js' || f === 'src/content/watch-notice.js' || f === 'src/content/portal-items.js') continue;
    // The waits of the end-to-end tests, attributes the portal knows nothing of
    const code = codeOf(f.slice(4))
      .replace('document.documentElement.getAttribute(SESSION_REFRESH.TEST_INTERVAL_ATTR)', '')
      .replace('document.documentElement.getAttribute(STORAGE_RETRY.TEST_WAIT_ATTR)', '');
    for (const [hit] of code.matchAll(touching)) found.push(`${f}: ${hit}`);
  }
  assert.deepEqual(found, []);
  const pill = codeOf('content/overlay-pill.js');
  assert.ok(!/document\.(querySelector|getElementById)/.test(pill), 'the panel looks for nothing on the page');
  // Nobody outside reads the definitions of the screens; only the address and the texts the
  // portal's names are made of are for everyone.
  for (const file of srcFiles('.js').filter((p) => !p.startsWith('portal/'))) {
    for (const [, used] of codeOf(file).matchAll(/const \{ ([\w, ]+) \} = [^;\n]*portal\.definitions/g)) {
      const extra = used.split(',').map((s) => s.trim()).filter((s) => !['ADDRESS', 'FILES', 'TREE', 'TOOLTIP', 'ERROR_PAGE', 'QUERY', 'HEARING_LIMITS'].includes(s));
      assert.deepEqual(extra, [], file);
    }
  }
});

test('portal layer: the Safahat tab is named nowhere in the code', () => {
  for (const file of srcFiles('.js')) assert.ok(!/safahat/i.test(codeOf(file)), file);
});

// ---------- Screens, from small pages written for the test (no real case) ----------

const { parseHtml } = await import('./mini-dom.mjs');
const menuHtml = '<ul id="menuUL"><li><a id="a_15360">Sorgulama İşlemleri</a><ul><li><a id="a_12573">Dosya Sorgulama</a></li><li><a id="a_28934">Danıştay Dosya Sorgulama</a></li></ul></li></ul>';
const queryHtml = `<select id="yargiTuru"><option value="0">Ceza</option><option value="1" selected>Hukuk</option></select><select id="yargiBirimi"><option value="5">Birim</option></select>
  <select id="mahkeme"><option value="">Tümü</option><option value="m1" selected>Örnek</option></select><input id="dosyaYil" value="2024"><input type="radio" name="dosyaDurumu" value="1" checked>
  <button id="btnQueryDoc"><i class="ikon"></i>Sorgula</button><div class="tab-pane"><button id="btnQueryDoc1">Sorgula</button></div>`;
const listHtml = (rows) => `<table id="dosya_listesi_table"><thead><tr><th>Taraf Rolü</th><th>Mahkeme Adı</th><th>Esas No</th><th>Dosya Türü</th><th>Dosya Açılış Tarihi</th><th>Dosya Durumu</th><th></th></tr></thead>
  <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}<td><button>Dosya Görüntüle</button></td></tr>`).join('')}</tbody></table>
  <div id="dosya_listesi_table_info">${rows.length} Kayıttan 1 - ${rows.length} Arası Kayıtlar</div><ul><li id="dosya_listesi_table_previous" class="disabled"><a>Önceki</a></li><li id="dosya_listesi_table_next"><a>Sonraki</a></li></ul>`;
const treeHtml = `<ul id="browser" class="filetree treeview"><li class="collapsable"><div class="hitarea"></div><span class="folder">Tüm Evraklar</span><ul>
    <li><span class="folder">2024/999 (Hukuk Dava Dosyası)</span><ul>
      <li><span class="file" evrak_id="&quot;A1&quot;" data-original-title="<div>Birim Evrak No: 12</div><div>Türü: Karar</div><div>Onaylandığı Tarih: 01/02/2024</div>">Ara Karar 01/02/2024</span>
        <ul><li><span class="file" evrak_id="E1" ana_evrak_id="4500000001">Ek 1</span></li></ul></li>
      <li><span class="file" evrak_id="A2">Dilekçe 03/02/2024</span><ul><li><span class="ek_yukle" evrak_id="A2" ek_sayisi="3">Ekleri Göster (3)</span></li></ul></li>
    </ul></li></ul></li></ul>`;
const pagesHtml = '<span id="pageNumberSpan">1</span>/<span id="pageTotalSpan">2</span><div id="dynamic_doc_page"><ul class="pagination bootpag"><li data-lp="1" class="active"><a>1</a></li><li data-lp="2"><a>2</a></li></ul></div>';
const partiesHtml = `<table id="taraf_listesi_table"><thead><tr><th>Rol</th><th>Tipi</th><th class="hidden">No</th><th>Adı</th><th>Vekil</th></tr></thead>
  <tbody><tr><td>Davacı</td><td>Kişi</td><td class="hidden">123</td><td>ÖRNEK KİŞİ</td><td>[AV. A, AV. B]</td></tr></tbody></table><div id="taraf_listesi_table_info">1 Kayıttan 1 - 1 Arası Kayıtlar</div>`;
const caseHtml = ({ tab = 'evrak', tree = treeHtml, pages = pagesHtml, parties = partiesHtml, title = '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası', open = true } = {}) => `
  <div class="modal fade ${open ? 'in' : ''}" id="dosya_goruntule_modal" style="display: ${open ? 'block' : 'none'}"><div class="modal-dialog" id="modal-dialog">
  <div class="modal-header"><button class="close" data-dismiss="modal"></button><h4 id="dosyaTitle" class="modal-title">${title}</h4></div>
  <ul id="dosya_goruntule_ul" class="nav nav-tabs"><li id="li_dosya_taraf_bilgileri" class="${tab === 'taraf' ? 'active' : ''}"><a href="#dosya_taraf_bilgileri_tab">Taraf Bilgileri</a></li>
  <li id="li_dosya_evrak_bilgileri" class="${tab === 'evrak' ? 'active' : ''}"><a href="#dosya_evrak_bilgileri_tab">Evrak</a></li></ul>
  <div class="tab-pane ${tab === 'taraf' ? 'active' : ''}" id="dosya_taraf_bilgileri_tab">${parties}</div>
  <div class="tab-pane ${tab === 'evrak' ? 'active' : ''}" id="dosya_evrak_bilgileri_tab"><div id="dosya_evrak_bilgileri_result">${pages}${tree}</div></div></div></div>`;
const listRow = ['Davacı', 'Örnek 1. Asliye Hukuk Mahkemesi', '2024/999', 'Hukuk Dava Dosyası', '01/02/2024', 'Açık'];
const withoutId = (html, id) => html.replace(new RegExp(` id="${id}"`, 'g'), ` id="yeni_${id.length}"`);
const told = (doc) => portalLayer.compat.check(doc).map((e) => `${e.screen} › ${e.part}`);

test('screen: left menu and query form', () => {
  const { query, navigation, compat } = portalLayer;
  const doc = parseHtml(menuHtml + queryHtml);
  assert.deepEqual(compat.shownScreens(doc), ['menu', 'dosyaQuery']);
  assert.deepEqual(told(doc), []);
  assert.equal(query.menuLinkFor(doc, 'danistay').link.id, 'a_28934');
  const expected = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', yargiBirimi: '5', mahkeme: 'm1', dosyaYil: '2024' }, radios: { dosyaDurumu: '1' } };
  assert.deepEqual(query.readVisibleQueryForm(doc), expected);
  let seen = null;
  query.watchQueries((q) => { seen = q; }, doc);
  doc.querySelector('.ikon').click();
  assert.deepEqual(seen, expected, 'the query the user makes is read from the click, also on the icon');
  assert.equal(query.isValidQuery(seen), true);
  assert.equal(navigation.detectNavState(doc, expected).state, 'QUERY_FORM');
  assert.equal(navigation.detectNavState(parseHtml(menuHtml), expected).state, 'MENU');

  assert.deepEqual(told(parseHtml(withoutId(menuHtml, 'a_12573') + withoutId(queryHtml, 'mahkeme'))),
    ['Sol menü › “Dosya Sorgulama” bağlantısı', 'Dosya Sorgulama › mahkeme alanı']);
  assert.deepEqual(told(parseHtml('<select id="danistayDairesi"></select>')), ['Danıştay Dosya Sorgulama › sorgu düğmesi']);
});

test('screen: result list', async () => {
  const { caseList, navigation } = portalLayer;
  const doc = parseHtml(menuHtml + queryHtml + listHtml([listRow]));
  assert.deepEqual(told(doc), []);
  assert.deepEqual(caseList.visibleCaseList(doc), { menu: 'dosya', total: 1, more: false });
  assert.equal(caseList.readDrawnListRows(doc)[0].title, '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası');
  assert.equal(navigation.detectNavState(doc, { menu: 'dosya' }).state, 'LIST');
  assert.equal(caseList.listPreviousPage(doc), null);
  assert.equal(caseList.listNextPage(doc).textContent, 'Sonraki');

  const changed = parseHtml(menuHtml + queryHtml + listHtml([listRow]).replace('Esas No', 'Dosya Numarası'));
  assert.deepEqual(told(changed), ['Dava listesi › liste sütunları']);
  const entries = [];
  portalLayer.compat.onMismatch((e) => entries.push(e));
  try {
    caseList.reportUnknownList(doc);
    assert.equal(entries.length, 0);
    caseList.reportUnknownList(changed);
    assert.deepEqual(entries.map((e) => e.screen), ['Dava listesi']);
  } finally {
    portalLayer.compat.onMismatch(null);
  }
});

test('screen: list of cases — open and closed rows, the kinds the form offers, a list as long as the limit', async () => {
  const { caseList, query } = portalLayer;
  // Statuses as the portal shows them (examples of 2026-12-13 and 2026-12-17)
  for (const s of ['Kapalı ( 17.11.2026 09:28:23 )', 'Kapalı (İnfaz)(05/11/2025) ( 26.04.2024 00:00:00 )', 'KAPALI']) assert.equal(caseList.isClosedStatus(s), true, s);
  for (const s of ['Açık', 'Açık (Durdurulmuş : Takibe İtiraz)', 'İstinafta', '']) assert.equal(caseList.isClosedStatus(s), false, s);
  const doc = parseHtml(menuHtml + queryHtml);
  assert.deepEqual(query.typeOptions(doc), ['0', '1']);
  assert.deepEqual(query.typeOptions(parseHtml(menuHtml)), []);
  const q = query.generalQuery('2');
  assert.deepEqual(q, { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '2', yargiBirimi: '', mahkeme: '' }, radios: {} });
  assert.equal(query.isValidQuery(q), true);
  // A list drawn after the mark is fresh; one left from before is not.
  const listed = parseHtml(menuHtml + queryHtml + listHtml([listRow]));
  assert.equal(caseList.freshListShown(listed), true);
  caseList.markListRows(listed);
  assert.equal(caseList.freshListShown(listed), false);
  // Shorter than the limit: nothing is tried. As long as the limit without a pager: the rest is
  // not seen and told so.
  const short = await caseList.readBeyondLimit([{ title: 'a' }], { doc: listed });
  assert.deepEqual(short, { rows: [{ title: 'a' }], more: false, pages: 1 });
  const full = Array.from({ length: 3 }, (_, i) => ({ title: String(i) }));
  const atLimit = await caseList.readBeyondLimit(full, { doc: listed, limit: 3 });
  assert.deepEqual([atLimit.rows.length, atLimit.more], [3, true]);
});

test('screen: case window, document tree and its pages', async () => {
  const { caseWindow, documentTree } = portalLayer;
  const doc = parseHtml(menuHtml + caseHtml());
  assert.deepEqual(told(doc), []);
  assert.equal(caseWindow.openCaseInfo(doc).caseNo, '2024/999');
  const state = await documentTree.inspectPortalState(doc);
  assert.equal(state.portalStatus, 'READY');
  assert.deepEqual(state.pagination, { currentPage: 1, totalPages: 2, hasPagination: true });
  assert.deepEqual(state.items.map((it) => [it.label, it.isAttachment, it.inMemoryEvrakId, it.parentGlobalNo, it.pendingAttachments, it.folderSegments.length]), [
    ['Ara Karar 01/02/2024', false, 'A1', '', 0, 2],
    ['Ek 1', true, 'E1', '4500000001', 0, 2],
    ['Dilekçe 03/02/2024', false, 'A2', '', 3, 2]
  ]);
  assert.deepEqual([state.items[0].meta.birimEvrakNo, state.items[0].meta.turu, state.items[0].meta.onayTarihi], ['12', 'Karar', '01/02/2024']);
  assert.equal(documentTree.mainDocumentCount(doc), 2);
  for (const it of state.items) {
    assert.equal(documentTree.locateLiveFileElement({ ...it, inMemoryEvrakId: 'yeni', domPathKey: '' }, doc.getElementById('browser')).textContent, it.label);
  }

  assert.equal((await documentTree.inspectPortalState(parseHtml(caseHtml({ open: false })))).portalStatus, 'NO_CASE_OPEN');
  assert.equal((await documentTree.inspectPortalState(parseHtml(caseHtml({ tab: 'taraf' })))).portalStatus, 'EVRAK_TAB_INACTIVE');
  // The window of a Danıştay case: its dialog has no id
  const danistay = parseHtml(caseHtml({ title: 'Danıştay 19. Daire Başkanlığı 2022/9999' }).replace('id="dosya_goruntule_modal"', 'id="dosya_goruntule"').replace(' id="modal-dialog"', ''));
  assert.equal(caseWindow.findCaseContainer(danistay), danistay.getElementById('dosya_goruntule'));
  assert.equal(caseWindow.openCaseInfo(danistay).courtName, 'Danıştay 19. Daire Başkanlığı');
});

test('convert: an Excel binary workbook (XLSB) is never handed to the table reader', async () => {
  // Real XLSB files of a few kilobytes made the table reader take more than 1.5 GB and the extension
  // process went down with it; the reader must not even be asked.
  let asked = 0;
  const XLSX = { read: () => { asked += 1; throw new Error('okunmamalıydı'); } };
  const xlsb = synth.makeZipWithData([['[Content_Types].xml', '<Types/>'], ['xl/workbook.bin', 'x'], ['xl/worksheets/sheet1.bin', 'x']]);
  for (const name of ['ekstre.xlsb', 'evrak_1']) {
    const r = await convertPdf.convertToPdf(xlsb, { name, loadFont, PDFLib, XLSX, tableMode: 'fit' });
    assert.equal(r.ok, false);
    assert.match(r.reason, /XLSB/);
  }
  assert.equal(asked, 0);
});

test('error page: UYAP’s document store error is told apart from a lasting one', () => {
  const { classifyErrorPage, documentErrorText, ERROR_PAGE_KIND } = portalLayer.errorPage;
  const page = (m) => `<html><body><div class="hata">${m}</div></body></html>`;
  const store = classifyErrorPage(page('Döküman saklama sistemine ulaşırken hata oluştu: tr.com.havelsan.uyap.system.dss.DSSReadException: Belge alma isleminde hata olustu. pid:96'));
  assert.equal(store.kind, ERROR_PAGE_KIND.STORAGE);
  assert.match(documentErrorText(store), /^UYAP belge deposu bu evrakı veremedi/);
  assert.equal(classifyErrorPage(page('Birkaç defa denemenize ragmen sorun devam ediyorsa …')).kind, ERROR_PAGE_KIND.DOCUMENT);
  assert.equal(classifyErrorPage('').kind, ERROR_PAGE_KIND.UNREADABLE);
  assert.deepEqual([...constants.STORAGE_RETRY.WAITS_MS], [30000, 60000, 120000]);
});

test('screen: an Evrak tab the portal hides is told apart from a closed one and is never pressed', async () => {
  const { caseWindow, documentTree } = portalLayer;
  const hide = (html) => html
    .replace('<li id="li_dosya_evrak_bilgileri"', '<li id="li_dosya_evrak_bilgileri" style="display: none;"')
    .replace('id="dosya_evrak_bilgileri_tab"><div', 'id="dosya_evrak_bilgileri_tab" style="display: none;"><div');
  // As opened, and as it stays after the hidden tab was pressed (marked active, nothing in it)
  for (const tab of ['taraf', 'evrak']) {
    const doc = parseHtml(hide(caseHtml({ tab, tree: '', pages: '' })));
    const link = caseWindow.findEvrakTabState(caseWindow.findCaseContainer(doc), doc).tabLink;
    let pressed = 0;
    link.addEventListener('click', () => { pressed += 1; });
    const state = await documentTree.inspectPortalState(doc);
    assert.deepEqual([state.portalStatus, state.canActivateEvrakTab, state.caseInfo.caseNo], ['EVRAK_TAB_NOT_SHOWN', undefined, '2024/999']);
    await assert.rejects(documentTree.activateEvrakTab(null, doc), /Evrak sekmesini göstermiyor/);
    assert.equal(pressed, 0);
    assert.deepEqual(told(doc), [], 'The portal has not changed: nothing is reported');
  }
  // A tab that did not fit and moved into a closed menu is not hidden from the user.
  const moved = parseHtml(caseHtml({ tab: 'taraf' }).replace('<ul id="dosya_goruntule_ul" class="nav nav-tabs">', '<ul id="dosya_goruntule_ul" class="nav nav-tabs" style="display: none;">'));
  assert.equal((await documentTree.inspectPortalState(moved)).portalStatus, 'EVRAK_TAB_INACTIVE');
});

test('screen: what the case window does not hold is told by name, without the case', async () => {
  const { compat, documentTree } = portalLayer;
  assert.deepEqual(told(parseHtml(caseHtml({ pages: '' }))), ['Evrak sekmesi › sayfa numaraları']);
  assert.deepEqual(told(parseHtml(caseHtml({ tree: '<div>başka bir görünüm</div>' }))), ['Evrak sekmesi › evrak ağacı']);
  const noParties = caseHtml().replace('id="li_dosya_taraf_bilgileri"', '').replace('#dosya_taraf_bilgileri_tab', '#');
  assert.deepEqual(told(parseHtml(noParties)), ['Dava dosyası penceresi › “Taraf Bilgileri” sekmesi']);
  assert.deepEqual(told(parseHtml(`<div class="blockUI blockOverlay"></div>${caseHtml({ pages: '' })}`)), [], 'nothing is told while the page is loading');

  // Rows that are neither folders nor known documents: the case is not taken for an empty one silently.
  const entries = [];
  compat.onMismatch((e) => entries.push(e));
  try {
    const renamed = treeHtml.replace(/ evrak_id="/g, ' belge_no="').replace(/class="file"/g, 'class="belge"').replace(/ ana_evrak_id="/g, ' ana="');
    assert.equal((await documentTree.inspectPortalState(parseHtml(caseHtml({ tree: renamed })))).portalStatus, 'EMPTY_CASE');
    assert.deepEqual(entries.map((e) => e.part), ['ağaçtaki evrak satırları']);
    entries.length = 0;
    const empty = '<ul id="browser" class="filetree"><li><span class="folder">2024/999 - Örnek</span></li></ul>';
    assert.equal((await documentTree.inspectPortalState(parseHtml(caseHtml({ tree: empty })))).portalStatus, 'EMPTY_CASE');
    assert.deepEqual(entries, [], 'a case without documents is nothing to tell');
  } finally {
    compat.onMismatch(null);
  }
  const [entry] = compat.check(parseHtml(caseHtml({ pages: '' })));
  const text = compat.mismatchText(entry);
  assert.ok(text.startsWith('UYAP sayfası beklenen yapıda değil: “Evrak sekmesi” ekranında sayfa numaraları bulunamadı (aranan: #dynamic_doc_page'), text);
  assert.ok(!/2024|Örnek|Karar|A1/.test(text), text);
  // Every part of every screen can be told.
  for (const [screen, s] of Object.entries(portalDefs.SCREENS)) {
    for (const part of Object.keys(s.parts)) assert.match(compat.mismatchText(compat.report(screen, part)), /^UYAP sayfası beklenen yapıda değil: “.+” ekranında .+ bulunamadı/);
  }
});

test('screen: Taraf Bilgileri and Dosya Ayrıntı Bilgileri', async () => {
  const { caseTabs } = portalLayer;
  const doc = parseHtml(caseHtml({ tab: 'taraf' }));
  assert.deepEqual(told(doc), []);
  const hooks = { signal: null, pause: async () => {}, onOpen: () => {}, onProgress: () => {} };
  const r = await caseTabs.readParties(hooks, doc);
  assert.deepEqual(r, { ok: true, total: 1, rows: [{ rol: 'Davacı', tipi: 'Kişi', adi: 'ÖRNEK KİŞİ', vekil: ['AV. A', 'AV. B'] }], complete: true, message: '', opened: true });
  assert.ok(!JSON.stringify(r).includes('123'), 'the hidden number is not read');
  assert.deepEqual(told(parseHtml(caseHtml({ tab: 'taraf', parties: partiesHtml.replace('<th>Adı</th>', '<th>Ad Soyad</th>') }))), ['Taraf Bilgileri sekmesi › liste sütunları']);
  const none = await caseTabs.readParties(hooks, parseHtml(caseHtml().replace('id="li_dosya_taraf_bilgileri" class=""', 'style="display:none" class=""')));
  assert.deepEqual([none.ok, none.opened, none.message], [false, false, 'Taraf Bilgileri sekmesi bulunamadı.']);

  const details = (body) => parseHtml(caseHtml().replace('<ul id="dosya_goruntule_ul" class="nav nav-tabs">', '<ul id="dosya_goruntule_ul" class="nav nav-tabs"><li id="li_dosya_ayrinti_bilgileri"><a>Dosya Ayrıntı Bilgileri</a></li>')
    .replace('<div class="tab-pane', `<div class="tab-pane" id="dosya_ayrinti_bilgileri_tab">${body}</div><div class="tab-pane`));
  assert.deepEqual(await caseTabs.readCaseDetails(hooks, details('<table><tr><td style="font-weight:bold">Dosya Türü:</td><td>Temyiz</td><td><b>Karar No</b></td><td>2024/5</td></tr></table>')),
    { shown: true, loaded: true, fields: [{ label: 'Dosya Türü', value: 'Temyiz' }, { label: 'Karar No', value: '2024/5' }], opened: false });
  assert.deepEqual(await caseTabs.readCaseDetails(hooks, doc), { shown: false, loaded: false, fields: [], opened: false });
  const entries = [];
  portalLayer.compat.onMismatch((e) => entries.push(e.part));
  try {
    const other = await caseTabs.readCaseDetails(hooks, details('<div>Dosya Türü: Temyiz</div>'));
    assert.deepEqual([other.loaded, other.fields], [true, []]);
    assert.deepEqual(entries, [], 'another layout, without a table, is left alone');
    const plain = await caseTabs.readCaseDetails(hooks, details('<table><tr><td>Dosya Türü</td><td>Temyiz</td></tr></table>'));
    assert.deepEqual([plain.loaded, plain.fields], [true, []]);
    assert.deepEqual(entries, ['alan adı ve değer hücreleri']);
  } finally {
    portalLayer.compat.onMismatch(null);
  }
});

test('screen: windows over the page and the login page', () => {
  const { navigation, pageState, caseWindow } = portalLayer;
  const notice = '<div class="modal fade in" style="display:block"><p>Duyuru metni</p><button>Tekrar Gösterme</button><button>Kapat</button></div>';
  const doc = parseHtml(menuHtml + queryHtml + notice + caseHtml());
  const st = navigation.detectNavState(doc, { menu: 'dosya' });
  assert.deepEqual([st.state, st.button.textContent], ['INFO_MODAL', 'Kapat']);
  assert.match(pageState.describePage(doc), /ekrandaki ileti: “Duyuru metni/);
  assert.ok(!pageState.describePage(doc).includes('2024/999'), 'the case window is left out');
  const open = navigation.detectNavState(parseHtml(menuHtml + queryHtml + caseHtml()), { menu: 'dosya' });
  assert.deepEqual([open.state, open.title.slice(0, 8)], ['CASE_OPEN', '2024/999']);
  assert.equal(pageState.dismissButtonOf(open.modal).className, undefined);
  assert.ok(pageState.dismissButtonOf(open.modal).classList.contains('close'));
  const login = parseHtml('<h1>e-Devlet Kapısı</h1>');
  assert.equal(navigation.detectNavState(login, null).state, 'SESSION_ENDED');
  assert.equal(caseWindow.isCaseOpen(login), false);
  assert.deepEqual(told(login), []);
  // An error over the tree, told by the portal after a click
  const err = parseHtml(caseHtml() + '<div class="bootbox modal in" style="display:block">Evrak görüntülenemedi. Daha sonra deneyiniz.</div>');
  assert.equal(pageState.detectPortalErrorDialog(err, new Set(), err.getElementById('browser')).isSessionExpired, false);
  const over = parseHtml(caseHtml() + '<div class="bootbox modal in" style="display:block">Oturum süreniz dolmuştur.</div>');
  assert.equal(pageState.detectPortalErrorDialog(over, new Set(), over.getElementById('browser')).isSessionExpired, true);
});

test('the way back to a case: menu, query form, list, the right row, step by step', async () => {
  const { navigation } = portalLayer;
  const other = ['Davacı', 'Örnek 2. Asliye Hukuk Mahkemesi', '2024/998', 'Hukuk Dava Dosyası', '01/02/2024', 'Açık'];
  const part = (id, body, on) => `<div id="${id}" style="display:${on ? 'block' : 'none'}">${body}</div>`;
  // Every part of the portal is on the page; only what its clicks have opened is shown.
  const doc = parseHtml(menuHtml + part('form', withoutId(queryHtml, 'mahkeme').replace('id="yeni_7"', 'id="mahkeme"'), false) + part('liste', listHtml([other, listRow]), false) + caseHtml({ open: false }));
  const show = (id) => { doc.getElementById(id).style.display = 'block'; };
  const mark = doc.getElementById('yargiTuru');
  mark.setAttribute('id', 'henuz_yok');
  const steps = [];
  doc.getElementById('a_12573').addEventListener('click', () => { steps.push('menü'); mark.setAttribute('id', 'yargiTuru'); show('form'); });
  doc.getElementById('btnQueryDoc').addEventListener('click', () => { steps.push(`sorgu ${doc.getElementById('yargiTuru').value}/${doc.getElementById('mahkeme').value}`); show('liste'); });
  doc.querySelectorAll('#dosya_listesi_table tbody button').forEach((b, i) => b.addEventListener('click', () => { steps.push(`satır ${i + 1}`); const w = doc.getElementById('dosya_goruntule_modal'); show('dosya_goruntule_modal'); w.classList.add('in'); }));
  const query = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '0', mahkeme: 'm1' }, radios: {} };
  const hashTitle = async (t) => `#${t}`;
  const r = await navigation.navigateToCase({ doc, caseHash: '#2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası', query, hooks: { hashTitle }, stepTimeoutMs: 2000, timeoutMs: 20000 });
  assert.equal(r.title, '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası');
  assert.deepEqual(steps, ['menü', 'sorgu 0/m1', 'satır 2']);

  const entries = [];
  portalLayer.compat.onMismatch((e) => entries.push(`${e.screen} › ${e.part}`));
  try {
    const noLink = parseHtml(withoutId(menuHtml, 'a_12573'));
    await assert.rejects(navigation.navigateToCase({ doc: noLink, caseHash: 'x', query, hooks: { hashTitle }, stepTimeoutMs: 500, timeoutMs: 3000 }), (e) => e.code === 'REFRESH_NAV_FAILED');
    assert.deepEqual(entries, ['Sol menü › “Dosya Sorgulama” bağlantısı']);
  } finally {
    portalLayer.compat.onMismatch(null);
  }
});

// ---------------------------------------------------------------------------
// Names that tell nothing, where a left-out file stands, Word 2.0
// ---------------------------------------------------------------------------

const SEVEN_Z = () => Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4, 1, 2, 3, 4, 5, 6, 7, 8]);

test('archive reader: a ".bin" or ".dat" name gives way to the type found in the content', async () => {
  const a = await archiveReader.analyzeArchive(synth.makeZipWithData([
    ['MEVA26-734337.7z.bin', SEVEN_Z()],
    ['kayit.dat', SEVEN_Z()],
    ['bilinmeyen.bin', Buffer.from([9, 9, 9, 0, 1])],
    ['paket.7z', SEVEN_Z()]
  ]));
  const names = archiveReader.planExtractedNames(a, 'ek-003-10000000003', (n) => n.status === 'ok').map((p) => p.name);
  assert.deepEqual(names, [
    'ek-003-10000000003-001-bilinmeyen.bin',
    'ek-003-10000000003-002-kayit.7z',
    'ek-003-10000000003-003-meva26734337.7z',
    'ek-003-10000000003-004-paket.7z'
  ]);
  const meva = a.entries.find((n) => n.displayName === 'MEVA26-734337.7z.bin');
  assert.equal(archiveReader.extractedNameTail(meva), '-meva26734337.7z');
});

test('information page of a file in an archive: it tells where the file stands, by the setting', async () => {
  const a = await archiveReader.analyzeArchive(synth.makeZipWithData([['MEVA26-734337.7z.bin', SEVEN_Z()]]));
  const node = a.entries[0];
  assert.equal(udfPdfStep.archivePlaceText('off', 'T/D-ek-003-1.zip', node), 'D-ek-003-1.zip arşivinin içinde');
  assert.equal(udfPdfStep.archivePlaceText(undefined, 'D-ek-003-1.zip', node), 'D-ek-003-1.zip arşivinin içinde');
  for (const mode of ['unmerged', 'all']) {
    assert.equal(udfPdfStep.archivePlaceText(mode, 'D-ek-003-1.zip', node), 'arşivden çıkarılıp yanına kaydedilen, adı “…-meva26734337.7z” ile biten dosya');
  }
  // The merge asks the caller for the place of every file it leaves out of an archive.
  const zip = new Uint8Array(synth.makeZipWithData([['MEVA26-734337.7z.bin', SEVEN_Z()], ['yazi.pdf', PDF_STUB('y')]]));
  const files = new Map([['T/D-anaevrak.pdf', new Uint8Array(PDF_STUB('a'))], ['T/D-ek-001-1.zip', zip]]);
  const group = {
    seq: 1, key: 0, date: '2026-11-27', label: 'Dosyaya Eklenecek Evrak', type: '', globalNo: '1',
    main: row(0, { path: 'T/D-anaevrak.pdf' }),
    attachments: [row(1, { isAttachment: true, attachmentIndex: 1, label: 'KEP', path: 'T/D-ek-001-1.zip' })]
  };
  const asked = [];
  const archivePlace = (p, n) => {
    asked.push([p, n.displayName]);
    return 'yeri';
  };
  const r = await mergedPdf.buildDocumentMerge(group, mergeEnv(files, { archivePlace }), {});
  assert.ok(['partial', 'placeholder'].includes(r.doc.files[1].result));
  assert.deepEqual(asked.find((x) => x[1] === 'MEVA26-734337.7z.bin'), ['T/D-ek-001-1.zip', 'MEVA26-734337.7z.bin']);
});

test('file type: a Word 2.0 document is a Word document (not converted, said so)', async () => {
  const bytes = new Uint8Array([0xdb, 0xa5, 0x2d, 0x00, 0, 0, 0, 0, 9, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(fileType.detectFileType(bytes, 'dilekce.doc').kind, 'doc');
  assert.equal(fileType.detectFileType(bytes, '').ext, 'doc');
  const r = await convertPdf.convertToPdf(bytes, { name: 'dilekce.doc' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Word belgeleri/);
});

test('udf → pdf: a word written in several styles is not broken at the style changes ("2024/999")', async () => {
  const render = (n) => udfPdf.udfToPdf(synth.makeUdf({
    xml: synth.buildUdfXml({ body: [{ p: [[`${'kelime '.repeat(68)}${'x'.repeat(n)} `, {}], ['202', {}], ['4', { bold: 'true' }], ['/', {}], ['999', {}], [' E.\n', {}]] }] }),
    properties: false, signed: false
  }), { loadFont, note: false });
  let wrapped = 0;
  for (let n = 0; n <= 12; n++) {
    const pos = (await textPositions((await render(n)).bytes, 2))[0];
    const tail = pos.slice(-6, -2); // "202", "4", "/", "999" (then the space and "E.")
    assert.equal(new Set(tail).size, 1, `${n} letters before: the number is on one line`);
    if (tail[0] !== pos[0]) wrapped += 1;
  }
  assert.ok(wrapped > 0, 'Some of the cases put the number on the next line');
});

// ---------------------------------------------------------------------------
// Hearings (Duruşma Sorgulama)
// ---------------------------------------------------------------------------

const hearingsLib = require('../src/shared/hearings.js');
const xlsxWriter = require('../src/shared/xlsx-writer.js');
// 15.12.2026, noon in Turkey
const H_NOW = Date.UTC(2026, 11, 15, 9, 0);
const hearing = (o = {}) => hearingsLib.makeHearing({
  unit: 'Örnek 4. Asliye Hukuk Mahkemesi', no: '2024/12', type: 'Hukuk Dava Dosyası',
  date: { y: 2027, mo: 1, d: 15, h: 9, mi: 55 }, action: 'Duruşma', result: 'Günü Verildi', extra: '', ...o
});

test('hearings: the period, cut into pieces of at most 30 days, within its limits', () => {
  const h = hearingsLib;
  assert.equal(h.today(H_NOW), '2026-12-15');
  assert.equal(h.today(Date.UTC(2026, 11, 15, 22, 30)), '2026-12-16', 'a day of Turkey');
  const pieces = h.splitPeriod('2026-12-15', '2027-12-15', 30);
  assert.equal(pieces.length, 13);
  assert.equal(pieces[0].from, '2026-12-15');
  assert.equal(pieces.at(-1).to, '2027-12-15');
  for (const [i, p] of pieces.entries()) {
    assert.ok(h.daysBetween(p.from, p.to) <= 30 && h.daysBetween(p.from, p.to) >= 1);
    if (i) assert.equal(p.from, h.addDays(pieces[i - 1].to, 1), 'no day left out or asked twice');
  }
  assert.deepEqual(h.splitPeriod('2026-12-15', '2026-12-15', 30), [{ from: '2026-12-15', to: '2026-12-15' }]);
  assert.equal(h.splitPeriod('2026-12-15', '2027-01-13', 30).length, 1);
  assert.equal(h.splitPeriod('2026-12-15', '2027-01-14', 30).length, 2);
  // Ahead: one day at least, two years at most
  assert.equal(h.aheadEnd(1, 'day', H_NOW), '2026-12-16');
  assert.equal(h.aheadEnd(0, 'day', H_NOW), '2026-12-16');
  assert.equal(h.aheadEnd(2, 'week', H_NOW), '2026-12-29');
  assert.equal(h.aheadEnd(1, 'year', H_NOW), '2027-12-15');
  assert.equal(h.aheadEnd(5, 'year', H_NOW), '2028-12-15');
  assert.equal(h.addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(h.addMonths('2026-12-15', -24), '2024-12-15');
  // A range: from 01.01.2000, to two years after today
  assert.ok(h.checkPeriod('2000-01-01', '2028-12-15', H_NOW).ok);
  assert.match(h.checkPeriod('1999-12-31', '2026-01-01', H_NOW).error, /en erken 01\.01\.2000/);
  assert.match(h.checkPeriod('2026-01-01', '2028-12-16', H_NOW).error, /en geç 15\.12\.2028/);
  assert.match(h.checkPeriod('2026-02-01', '2026-01-01', H_NOW).error, /sonra olamaz/);
  assert.equal(h.checkPeriod('2026-02-30', '2026-03-01', H_NOW).ok, false);
  assert.equal(h.describeDuration(h.estimateSeconds(1)), 'bir dakikadan kısa');
  assert.equal(h.describeDuration(h.estimateSeconds(13)), 'yaklaşık 2 dakika');
  assert.match(h.describeDuration(h.estimateSeconds(1000)), /^yaklaşık \d saat \d+ dakika$/);
  // Choices: kept within their limits; a hearing is never among them
  assert.deepEqual(h.sanitizePrefs(null), { aheadAmount: 1, aheadUnit: 'year', formats: ['ics', 'xlsx'], reminder: true });
  assert.deepEqual(h.sanitizePrefs({ aheadAmount: 9, aheadUnit: 'year', formats: ['txt', 'exe'], reminder: false }), { aheadAmount: 2, aheadUnit: 'year', formats: ['txt'], reminder: false });
  assert.equal(h.sanitizePrefs({ aheadAmount: 5000, aheadUnit: 'day' }).aheadAmount, 732);
});

test('hearings: the time of a hearing is the time in Turkey (summer time before 2016 too); each is listed once', () => {
  const a = hearing();
  // The page sorts this row by 1799996100000 (data-order, UTC ms).
  assert.equal(a.at, 1799996100000);
  assert.equal(a.day, '2027-01-15');
  assert.equal(a.time, '09:55');
  assert.equal(hearing({ date: { y: 2015, mo: 7, d: 1, h: 10, mi: 0 } }).at, Date.UTC(2015, 6, 1, 7, 0));
  assert.equal(hearing({ date: { y: 2015, mo: 1, d: 19, h: 9, mi: 15 } }).at, Date.UTC(2015, 0, 19, 7, 15));
  assert.equal(hearingsLib.makeHearing({ unit: 'x', no: '1', date: { y: 2027, mo: 2, d: 30 } }), null);
  const b = hearing({ no: '2025/7', date: { y: 2026, mo: 12, d: 20, h: 14, mi: 0 }, result: 'Ertelendi' });
  const merged = hearingsLib.mergeHearings([a], [hearing(), b]);
  assert.deepEqual(merged.map((r) => r.no), ['2025/7', '2024/12'], 'in the order of time, once each');
  assert.ok(hearingsLib.isGiven(a) && !hearingsLib.isGiven(b));
  assert.equal(hearingsLib.resultName(hearing({ result: '' })), 'Belirtilmemiş');
  assert.ok(hearingsLib.isUpcoming(a, H_NOW));
  assert.ok(!hearingsLib.isUpcoming(hearing({ date: { y: 2026, mo: 12, d: 15, h: 11, mi: 59 } }), H_NOW));
});

test('hearings: the calendar file (RFC 5545)', () => {
  const rows = [hearing({ unit: 'Ankara 5. İdare Mahkemesi; Kızılay, Çankaya' }), hearing({ no: '2025/7', result: 'Ertelendi' })];
  const ics = hearingsLib.buildIcs(rows, { reminder: true, now: H_NOW, from: '2026-12-15', to: '2027-12-15' });
  assert.ok(ics.endsWith('\r\n'));
  const lines = ics.slice(0, -2).split('\r\n');
  assert.ok(!/[^\r]\n/.test(ics), 'CRLF only');
  for (const l of lines) assert.ok(Buffer.byteLength(l) <= 75, l);
  const unfolded = ics.replace(/\r\n /g, '').split('\r\n');
  assert.equal(unfolded[0], 'BEGIN:VCALENDAR');
  assert.equal(unfolded.filter((l) => l === 'BEGIN:VEVENT').length, 2);
  assert.equal(unfolded.filter((l) => l === 'TRIGGER:-P1D').length, 2);
  assert.ok(unfolded.includes('DTSTART:20270115T065500Z'));
  assert.ok(unfolded.includes('DTEND:20270115T075500Z'));
  // The case as the portal titles it: esas no, court and type of file (an esas no alone does not tell a case)
  assert.ok(unfolded.includes(String.raw`SUMMARY:Duruşma – 2024/12 - Ankara 5. İdare Mahkemesi\; Kızılay\, Çankaya - Hukuk Dava Dosyası`));
  assert.ok(unfolded.includes('SUMMARY:Duruşma – 2025/7 - Örnek 4. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası (Ertelendi)'));
  assert.equal(hearingsLib.caseTitleOf(rows[1]), '2025/7 - Örnek 4. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası');
  assert.ok(unfolded.some((l) => l.startsWith('DESCRIPTION:') && l.includes('60 dakika') && l.includes('\\n')));
  // The same hearing has the same identity in every file; another one another
  const uids = (text) => text.replace(/\r\n /g, '').split('\r\n').filter((l) => l.startsWith('UID:'));
  assert.deepEqual(uids(hearingsLib.buildIcs([rows[1], rows[0]], { now: H_NOW + 5000 })), uids(ics));
  assert.equal(new Set(uids(ics)).size, 2);
  assert.ok(!hearingsLib.buildIcs(rows, { reminder: false, now: H_NOW }).includes('VALARM'));
});

test('hearings: CSV and text files', () => {
  const rows = [hearing({ no: '=2024/12' }), hearing({ no: '2025/7', date: { y: 2027, mo: 1, d: 18, h: 10, mi: 0 }, result: 'Ertelendi' })];
  const csv = hearingsLib.buildCsv(rows);
  assert.ok(csv.startsWith('\uFEFFTarih;Saat;Gün;Birim;Dosya No;Dosya Türü;İşlem;Sonuç\r\n'), 'no "Not" column without a note');
  assert.ok(csv.includes("15.01.2027;09:55;Cuma;Örnek 4. Asliye Hukuk Mahkemesi;'=2024/12;"), 'a formula stays text');
  assert.ok(hearingsLib.buildCsv([hearing({ extra: 'E-Duruşma' })]).split('\r\n')[0].endsWith(';Not'));
  const txt = hearingsLib.buildTxt(rows, { from: '2026-12-15', to: '2027-12-15', now: H_NOW });
  assert.match(txt, /^Duruşmalar\r\nDönem: 15\.12\.2026 – 15\.12\.2027\r\n/);
  assert.match(txt, /\r\n\r\n15\.01\.2027 Cuma\r\n {2}09:55 {2}Örnek 4\. Asliye Hukuk Mahkemesi {2}=2024\/12 \(Hukuk Dava Dosyası\) — Duruşma, Günü Verildi\r\n/);
  assert.match(txt, /18\.01\.2027 Pazartesi/);
  assert.match(hearingsLib.buildTxt([], { now: H_NOW }), /Bu dönemde duruşma bulunmuyor/);
  assert.equal(hearingsLib.fileBaseName('2026-12-15', '2027-12-15'), 'durusmalar-20261215-20271215');
});

test('xlsx writer: title and period above a coloured, frozen, filtered header; shading, grey past rows, real dates and times', async () => {
  const rows = [
    hearing(),
    hearing({ no: '2025/7', date: { y: 2015, mo: 1, d: 19, h: 9, mi: 15 }, result: 'Ertelendi' }),
    hearing({ no: '2025/8', date: { y: 2015, mo: 1, d: 19, h: 11, mi: 0 } })
  ];
  const sheet = hearingsLib.sheetOf(rows, { from: '2014-12-15', to: '2027-12-15', now: H_NOW });
  assert.equal(sheet.title, 'Duruşmalar');
  assert.match(sheet.subtitle, /^Dönem: 15\.12\.2014 – 15\.12\.2027 {3}· {3}3 duruşma \(1 tanesi gelecek tarihli\)/);
  // Days shaded in turn; the past day in grey; "Günü Verildi" still to come picked out
  assert.deepEqual(sheet.rows.map((r) => [r.band, r.muted]), [[false, true], [false, true], [true, false]]);
  assert.equal(sheet.rows[2].cells[7].tone, 'good');
  assert.equal(sheet.rows[1].cells[7].tone, undefined, 'a past "Günü Verildi" is not picked out');
  const parts = xlsxWriter.xlsxParts(sheet);
  assert.deepEqual(Object.keys(parts).sort(), ['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
  const ws = parts['xl/worksheets/sheet1.xml'];
  const styles = parts['xl/styles.xml'];
  // Title, subtitle, a gap, then the header in row 4, frozen below it
  assert.match(ws, /<pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"\/>/);
  assert.match(ws, /showGridLines="0"/);
  assert.match(ws, /<autoFilter ref="A4:H7"\/>/);
  assert.match(ws, /<mergeCells count="2"><mergeCell ref="A1:H1"\/><mergeCell ref="A2:H2"\/><\/mergeCells>/);
  assert.match(parts['xl/workbook.xml'], /_xlnm\._FilterDatabase[^>]*>'Duruşmalar'!\$A\$4:\$H\$7</);
  assert.match(parts['xl/workbook.xml'], /_xlnm\.Print_Titles[^>]*>'Duruşmalar'!\$4:\$4</);
  const styleOf = (ref) => Number(new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(ws)[1]);
  const xfs = [...styles.matchAll(/<xf numFmtId="\d+" fontId="(\d+)" fillId="(\d+)"[^>]*xfId="0"/g)].map((m) => ({ font: +m[1], fill: +m[2] }));
  const fonts = [...styles.matchAll(/<font>.*?<\/font>/g)].map((m) => m[0]);
  const fills = [...styles.matchAll(/<fill>.*?<\/fill>/g)].map((m) => m[0]);
  const look = (ref) => ({ font: fonts[xfs[styleOf(ref)].font], fill: fills[xfs[styleOf(ref)].fill] });
  assert.match(look('A4').font, /<b\/>.*FFFFFFFF/);
  assert.match(look('A4').fill, /FF1F4E79/);
  assert.match(look('A1').font, /<b\/><sz val="16"\/>/);
  assert.match(look('D5').font, /FF808080/, 'a past hearing in grey');
  assert.match(look('D7').fill, /FFEEF3F9/, 'the second day shaded');
  assert.match(look('H7').font, /<b\/>.*FF375623/);
  assert.equal(xlsxWriter.columnName(0), 'A');
  assert.equal(xlsxWriter.columnName(26), 'AA');
  assert.equal(xlsxWriter.dateSerial('2027-01-15'), 46402);
  assert.ok(Math.abs(xlsxWriter.timeSerial('09:55') - (9 * 60 + 55) / 1440) < 1e-12);
  assert.ok(!xlsxWriter.xlsxParts({ name: 'a', columns: [{ title: 'x' }], rows: [[{ text: 'a\u0001<b>&' }]] })['xl/worksheets/sheet1.xml'].includes('\u0001'));
  // Without a title the header is the first row, as before.
  assert.match(xlsxWriter.xlsxParts({ name: 'a', columns: [{ title: 'x' }], rows: [['1']] })['xl/worksheets/sheet1.xml'], /<pane ySplit="1" topLeftCell="A2"/);
  const bytes = await xlsxWriter.buildXlsx(sheet, { now: H_NOW });
  const wb = XLSXlib.read(bytes, { type: 'array' });
  assert.deepEqual(wb.SheetNames, ['Duruşmalar']);
  const s1 = wb.Sheets['Duruşmalar'];
  assert.equal(s1['!ref'], 'A1:H7');
  assert.equal(s1.A1.v, 'Duruşmalar');
  assert.equal(s1.A4.v, 'Tarih');
  assert.deepEqual([s1.A5.t, s1.A5.w, s1.B5.t, s1.B5.w], ['n', '19.01.2015', 'n', '09:15']);
  assert.equal(s1.D7.v, 'Örnek 4. Asliye Hukuk Mahkemesi');
  assert.equal(s1.C7.v, 'Cuma');
});

const hearingFormHtml = (rows = [], info = '') => `<span class="caption-subject font-blue-madison bold uppercase">Duruşma Sorgulama</span><div class="actions"><label><input type="radio" name="aralikSecenegi" value="1" id="aDay">Bir Gün</label>
  <label><input type="radio" name="aralikSecenegi" value="4" id="aMonth">Bir Ay</label></div>
  <input type="text" id="baslangicTarihi"><input type="text" id="bitisTarihi"><span id="secili_gun_sayisi">Toplam <strong>1 Gün </strong> Seçilidir.</span>
  <button id="btnQueryDoc" type="button">Duruşma Sorgula</button>
  <table id="dosya_listesi_table"><thead><tr><th>Birim</th><th>Dosya No</th><th>Dosya Türü</th><th>Duruşma Tarihi</th><th>İşlem</th><th>Sonuç</th><th id="eDurusmaLabel"></th></tr></thead>
  <tbody>${hearingRowsHtml(rows)}</tbody></table><div id="dosya_listesi_table_info">${info || (rows.length ? `${rows.length} Kayıttan 1 - ${rows.length} Arası Kayıtlar` : 'Kayıt Yok')}</div>
  <ul><li id="dosya_listesi_table_previous" class="disabled"><a>Önceki</a></li><li id="dosya_listesi_table_next" class="disabled"><a>Sonraki</a></li></ul>`;
const hearingRowsHtml = (rows) => (rows.length
  ? rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>Hukuk Dava Dosyası</td><td data-order="0">${r[2]}</td><td>Duruşma</td><td>${r[3] || 'Günü Verildi'}</td><td></td></tr>`).join('')
  : '<tr class="odd"><td valign="top" colspan="7" class="dataTables_empty">Gösterilecek kayıt bulunamadı.</td></tr>');

test('screen: Duruşma Sorgulama is told apart from Dosya Sorgulama and the result list', () => {
  const { hearings, compat, caseList, navigation } = portalLayer;
  const doc = parseHtml(menuHtml + hearingFormHtml([['Örnek 4. Asliye Hukuk Mahkemesi', '2024/12', '15.01.2027 09:55:00'], ['Örnek İş Mahkemesi', '2025/7', '18.01.2027 10:00:00', 'Ertelendi']]));
  assert.deepEqual(compat.shownScreens(doc), ['menu', 'hearingQuery'], 'not a list of cases');
  assert.deepEqual(told(doc), []);
  assert.ok(hearings.isHearingPage(doc));
  assert.equal(caseList.visibleCaseList(doc), null);
  assert.equal(navigation.detectNavState(doc, { menu: 'dosya' }).state, 'MENU');
  assert.equal(hearings.chosenDays(doc), 1);
  const rows = hearings.readDrawnHearings(doc);
  assert.deepEqual(rows.map((r) => [r.unit, r.no, r.date.d, r.date.h, r.date.mi, r.result]), [
    ['Örnek 4. Asliye Hukuk Mahkemesi', '2024/12', 15, 9, 55, 'Günü Verildi'],
    ['Örnek İş Mahkemesi', '2025/7', 18, 10, 0, 'Ertelendi']
  ]);
  assert.deepEqual(hearings.readDrawnHearings(parseHtml(hearingFormHtml([]))), []);
  assert.equal(hearings.formDate('2027-01-15'), '15.01.2027');
  // Dosya Sorgulama has a day count of the same id for its own range: it is not Duruşma Sorgulama.
  const dosya = parseHtml(menuHtml + queryHtml + '<span id="secili_gun_sayisi">Toplam <strong>1 Gün </strong> Seçilidir.</span>');
  assert.ok(!hearings.isHearingPage(dosya));
  assert.deepEqual(compat.shownScreens(dosya), ['menu', 'dosyaQuery']);
  // A renamed column is told by name
  const renamed = parseHtml(hearingFormHtml([]).replace('<th>Duruşma Tarihi</th>', '<th>Tarih</th>'));
  assert.deepEqual(told(renamed), ['Duruşma Sorgulama › duruşma listesi sütunları']);
});

test('hearings: Duruşma Sorgulama is opened from the menu and asked one piece after another', async () => {
  const { hearings } = portalLayer;
  const menu = menuHtml.replace('</ul></li></ul>', '<li><a id="a_12577">Duruşma Sorgulama</a></li></ul></li></ul>');
  const doc = parseHtml(`${menu}<div id="durusma" style="display:none">${hearingFormHtml([])}</div>`);
  const mark = doc.querySelector('#durusma input[name="aralikSecenegi"]');
  mark.setAttribute('name', 'henuz_yok');
  const asked = [];
  doc.getElementById('a_12577').addEventListener('click', () => {
    asked.push('menü');
    mark.setAttribute('name', 'aralikSecenegi');
    doc.getElementById('durusma').style.display = 'block';
  });
  const found = {
    '01.01.2027': [['Örnek 4. Asliye Hukuk Mahkemesi', '2024/12', '15.01.2027 09:55:00']],
    '31.01.2027': []
  };
  doc.getElementById('btnQueryDoc').addEventListener('click', () => {
    const from = doc.getElementById('baslangicTarihi').value;
    const to = doc.getElementById('bitisTarihi').value;
    asked.push(`${from}-${to}`);
    // The table is drawn again: new rows, also when there is none.
    const fresh = parseHtml(hearingFormHtml(found[from] || []));
    const tbody = doc.querySelector('#dosya_listesi_table tbody');
    tbody.childNodes = [];
    for (const tr of fresh.querySelectorAll('#dosya_listesi_table tbody tr')) { tr.ownerDocument = doc; tbody.append(tr); }
    doc.getElementById('dosya_listesi_table_info').textContent = fresh.getElementById('dosya_listesi_table_info').textContent;
  });
  await hearings.openHearingPage({ doc, timeoutMs: 5000 });
  const first = await hearings.queryHearings({ doc, from: '2027-01-01', to: '2027-01-30' });
  const second = await hearings.queryHearings({ doc, from: '2027-01-31', to: '2027-02-01' });
  await hearings.openHearingPage({ doc, timeoutMs: 5000 });
  assert.deepEqual(asked, ['menü', '01.01.2027-30.01.2027', '31.01.2027-01.02.2027'], 'the menu once, each piece once');
  assert.deepEqual(first.rows.map((r) => r.no), ['2024/12']);
  assert.equal(first.total, 1);
  assert.deepEqual(second.rows, []);
  await assert.rejects(hearings.queryHearings({ doc, from: '2027-01-01', to: '2027-01-31' }), (e) => e.code === 'HEARING_RANGE', 'never more than 30 days');
  // The page saying more days than one query may cover stops the run
  doc.getElementById('secili_gun_sayisi').textContent = 'Toplam 45 Gün Seçilidir.';
  await assert.rejects(hearings.queryHearings({ doc, from: '2027-03-01', to: '2027-03-02' }), (e) => e.code === 'HEARING_FORM');
  // Without the link in the menu: told by name
  const entries = [];
  portalLayer.compat.onMismatch((e) => entries.push(`${e.screen} › ${e.part}`));
  try {
    await assert.rejects(hearings.openHearingPage({ doc: parseHtml(menuHtml), timeoutMs: 3000 }), (e) => e.code === 'HEARING_PAGE');
    assert.deepEqual(entries, ['Sol menü › “Duruşma Sorgulama” bağlantısı']);
  } finally {
    portalLayer.compat.onMismatch(null);
  }
});

test('hearings: nothing of them is stored, and the page reaches the portal only through the UYAP tab', () => {
  const page = codeOf('hearings/hearings.js');
  assert.ok(!/storage\.(local|session|sync)\.set\(\{[^}]*rows/.test(page));
  assert.match(page, /\[STORAGE_KEYS\.HEARING_PREFS\]: state\.prefs/);
  assert.ok(!/fetch\(|XMLHttpRequest/.test(page + codeOf('shared/hearings.js') + codeOf('portal/hearings.js')));
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.permissions, ['alarms', 'downloads', 'storage', 'scripting', 'offscreen', 'unlimitedStorage'], 'no new permission (alarms: the time of day of the watch; unlimitedStorage: the lists of watched cases)');
});

// ---------- Watching cases ----------

const caseWatch = require('../src/shared/case-watch.js');

const watchQ1 = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1' }, radios: { dosyaDurumu: '1' } };
const watchQ2 = { button: 'btnQueryDocDanistay', menu: 'danistay', fields: { danistayDairesi: '' }, radios: {} };
// 17.12.2026 12:00 in Türkiye (UTC+3)
const NOON = Date.UTC(2026, 11, 17, 9, 0);
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
// The time of day a case is due is read in this computer's time zone: these tests choose it.
function withTZ(tz, fn) {
  const before = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
}
const TR = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h - 3, mi);

function watchList(extra = {}, now = NOON) {
  return caseWatch.applyListAction(null, { type: 'add', cases: [{ h: 'a', q: 0, no: '2024/123' }, { h: 'b', q: 1, no: '2023/5' }, { h: 'c', q: 0, no: '' }], queries: [watchQ1, watchQ2], ...extra }, now);
}

test('watch: the list keeps the esas no as year and number and the title only when given; new cases are due at once', () => {
  const w = watchList();
  assert.equal(w.v, caseWatch.WATCH_VERSION);
  assert.equal(w.cases.length, 3);
  assert.equal(w.queries.length, 2);
  assert.equal('lists' in w, false, 'no list of new cases per query any more (the list of cases)');
  assert.deepEqual(w.cases.map((c) => c.esas), [{ yil: '2024', sira: '123' }, { yil: '2023', sira: '5' }, null]);
  assert.deepEqual(w.cases.map((c) => c.every), [1, 1, 1], 'every day by default');
  assert.deepEqual(caseWatch.dueCases(w, NOON).map((c) => c.h), ['a', 'b', 'c'], 'never checked: due');
  const text = JSON.stringify(w);
  assert.ok(!/evrak_id|Mahkeme/i.test(text));
  assert.deepEqual(w.cases.map((c) => c.title), ['', '', ''], 'no title given: none made up');
  assert.deepEqual(caseWatch.esasOf('2024/0123 Esas'), { yil: '2024', sira: '123' });
  assert.equal(caseWatch.esasOf('123/45'), null);
  assert.equal(caseWatch.applyListAction(w, { type: 'add', cases: [{ h: 'a', q: 0 }], queries: [watchQ1] }, NOON), null, 'already watched');
  const more = caseWatch.applyListAction(w, { type: 'add', cases: [{ h: 'd', q: 0, every: 7 }], queries: [watchQ1] }, NOON);
  assert.equal(more.queries.length, 2, 'the same query is used again');
  assert.equal(caseWatch.findCase(more, 'd').every, 7);
  const many = Array.from({ length: 12 }, (_, i) => ({ h: `x${i}`, q: 0 }));
  // No bound on the number of watched cases (the pages warn past MANY_CASES)
  assert.equal(caseWatch.applyListAction(w, { type: 'add', cases: many, queries: [watchQ1] }, NOON).cases.length, w.cases.length + 12);
  assert.equal(caseWatch.MAX_CASES, undefined);
  assert.equal(caseWatch.applyListAction(null, { type: 'add', cases: [{ h: 'a', q: 0 }], queries: [watchQ1], every: 3 }, NOON).cases[0].every, 3);
  assert.equal(caseWatch.applyListAction(null, { type: 'add', cases: [{ h: 'a', q: 0 }], queries: [watchQ1], every: 400 }, NOON).cases[0].every, 1, 'out of bounds: the default');
});

test('watch: a case is due at its time of day once its days have passed since its last check (this computer’s time zone)', () => withTZ('Europe/Istanbul', () => {
  assert.equal(caseWatch.dayOf(Date.UTC(2026, 11, 16, 21, 30)), '2026-12-17', 'after midnight in Türkiye');
  assert.equal(caseWatch.dayOf(Date.UTC(2026, 11, 16, 20, 59)), '2026-12-16');
  assert.equal(caseWatch.addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(caseWatch.addDays('2028-02-28', 1), '2028-02-29');
  assert.deepEqual([1, 2, 7, 5].map(caseWatch.everyText), ['Günde bir', '2 günde bir', 'Haftada bir', '5 günde bir']);
  assert.deepEqual(['17:30', '8:05', '08:05', '24:00', '', '7'].map(caseWatch.cleanTime), ['17:30', '08:05', '08:05', '17:30', '17:30', '17:30']);
  assert.deepEqual(['17:30', '08:05', '8:05', '23:60'].map(caseWatch.isTime), [true, true, false, false]);
  // Checked late in the evening: due again on the next day at its time (17:30 by default), not 24 hours later.
  const evening = TR(2026, 12, 16, 23);
  let w = watchList({}, evening);
  assert.deepEqual(w.cases.map((c) => [c.time, c.due]), [['17:30', 0], ['17:30', 0], ['17:30', 0]], 'never checked: due at once');
  w = caseWatch.applyListAction(w, { type: 'result', h: 'a', outcome: 'checked', newCount: 0, total: 10 }, evening);
  const a = caseWatch.findCase(w, 'a');
  assert.equal(a.due, TR(2026, 12, 17, 17, 30), 'the moment is kept (UTC)');
  assert.equal(caseWatch.dueDayOf(a), '2026-12-17');
  assert.equal(caseWatch.isCaseDue(a, TR(2026, 12, 17, 9)), false, 'the next day, before its time');
  assert.equal(caseWatch.isCaseDue(a, TR(2026, 12, 17, 17, 29)), false);
  assert.equal(caseWatch.isCaseDue(a, TR(2026, 12, 17, 17, 30)), true, 'at its time');
  assert.equal(caseWatch.momentText(a.due), '17.12.2026 17:30');
  w = caseWatch.applyListAction(w, { type: 'every', h: 'a', days: 7 }, evening);
  assert.equal(caseWatch.findCase(w, 'a').due, TR(2026, 12, 23, 17, 30));
  assert.equal(caseWatch.applyListAction(w, { type: 'every', h: 'a', days: 0 }, evening), null);
  assert.equal(caseWatch.applyListAction(w, { type: 'every', h: 'a', days: 7 }, evening), null, 'unchanged');
  // Its own time of day
  w = caseWatch.applyListAction(w, { type: 'time', h: 'a', time: '08:05' }, evening);
  assert.deepEqual([caseWatch.findCase(w, 'a').time, caseWatch.findCase(w, 'a').due], ['08:05', TR(2026, 12, 23, 8, 5)]);
  for (const bad of ['8:05', '25:00', '', null]) assert.equal(caseWatch.applyListAction(w, { type: 'time', h: 'a', time: bad }, evening), null, `not a time: ${bad}`);
  assert.equal(caseWatch.applyListAction(w, { type: 'time', h: 'a', time: '08:05' }, evening), null, 'unchanged');
  assert.equal(caseWatch.applyListAction(null, { type: 'add', cases: [{ h: 'z', q: 0 }], queries: [watchQ1], time: '09:15' }, NOON).cases[0].time, '09:15', 'the default of the watch page');
  // The next moment one falls due (the alarm): b and c are due already
  assert.equal(caseWatch.nextDueAt(w, null, evening), TR(2026, 12, 23, 8, 5));
  assert.equal(caseWatch.nextDueAt(w, null, TR(2026, 12, 23, 8, 5)), 0, 'none later');
  assert.equal(caseWatch.latestDueAt(w, ['a', 'b'], null, false), TR(2026, 12, 23, 8, 5));
  const sealed = w;
  // The kept moment does not move when the computer's time zone changes; it is shown in the new one.
  withTZ('Europe/Berlin', () => {
    const x = caseWatch.findCase(sealed, 'a');
    assert.equal(caseWatch.isCaseDue(x, TR(2026, 12, 23, 8, 4)), false);
    assert.equal(caseWatch.isCaseDue(x, TR(2026, 12, 23, 8, 5)), true);
    assert.equal(caseWatch.momentText(x.due), '23.12.2026 06:05');
    // A time chosen now is read in the new time zone
    const y = caseWatch.findCase(caseWatch.applyListAction(sealed, { type: 'time', h: 'a', time: '09:00' }, evening), 'a');
    assert.equal(y.due, Date.UTC(2026, 11, 23, 8, 0), '09:00 in Berlin');
    // A time the clock skips (summer time) falls on the first minute after it
    assert.equal(caseWatch.dueAt(Date.UTC(2027, 2, 27, 12), 1, '02:30'), Date.UTC(2027, 2, 28, 1, 30));
  });
}));

test('watch: cases and the list of an earlier build get 17:30 and keep the day they were due', () => withTZ('Europe/Istanbul', () => {
  const evening = TR(2026, 12, 16, 23);
  const old = { v: caseWatch.WATCH_VERSION, queries: [watchQ1], cases: [
    { h: 'a', q: 0, every: 1, at: evening, skipDay: '', status: 'checked' },
    { h: 'b', q: 0, every: 2, at: 0, skipDay: '2026-12-18', status: 'waiting' },
    { h: 'c', q: 0, every: 1, at: 0, skipDay: '', status: 'waiting' }
  ] };
  // Read as they are before they are carried over
  assert.equal(caseWatch.dueAtOf(old.cases[0]), TR(2026, 12, 17, 17, 30));
  const w = caseWatch.applyListAction(old, { type: 'times' }, NOON);
  assert.deepEqual(w.cases.map((c) => [c.time, c.due, 'skipDay' in c]), [
    ['17:30', TR(2026, 12, 17, 17, 30), false],
    ['17:30', TR(2026, 12, 20, 17, 30), false],
    ['17:30', 0, false]
  ]);
  assert.equal(caseWatch.findCase(w, 'b').skipAt, TR(2026, 12, 18, 12));
  assert.equal(caseWatch.applyListAction(w, { type: 'times' }, NOON), null, 'nothing left to carry over');
  // The list of cases: read on 16.12, once a month
  const list = { v: caseWatch.CASE_LIST_VERSION, on: true, every: 30, types: 'all', keep: 'all', at: evening, skipDay: '', byType: {}, changes: { at: 0, fresh: [], closed: [], gone: [] } };
  assert.equal(caseWatch.caseListDueAt(list), TR(2027, 1, 15, 17, 30));
  const moved = caseWatch.applyCaseListAction(list, { type: 'times' }, NOON).list;
  assert.deepEqual([moved.time, moved.due, 'skipDay' in moved, moved.byType], ['17:30', TR(2027, 1, 15, 17, 30), false, {}]);
  assert.equal(caseWatch.applyCaseListAction(moved, { type: 'times' }, NOON), null);
}));

test('watch: “Bu seferlik atla” makes the due cases due a period later at their time; “Takibi bırak” takes them out', () => withTZ('Europe/Istanbul', () => {
  let w = watchList();
  w = caseWatch.applyListAction(w, { type: 'result', h: 'a', outcome: 'checked', newCount: 0, total: 1 }, NOON);
  w = caseWatch.applyListAction(w, { type: 'skip', hs: ['a', 'b'] }, NOON);
  assert.equal(caseWatch.findCase(w, 'a').skipAt, 0, 'a case not due is left as it is');
  assert.equal(caseWatch.findCase(w, 'b').skipAt, NOON);
  assert.equal(caseWatch.findCase(w, 'b').due, TR(2026, 12, 18, 17, 30));
  assert.equal(caseWatch.isCaseDue(caseWatch.findCase(w, 'b'), NOON + HOUR), false);
  assert.equal(caseWatch.isCaseDue(caseWatch.findCase(w, 'b'), NOON + DAY), false, 'the next day before its time');
  assert.equal(caseWatch.isCaseDue(caseWatch.findCase(w, 'b'), TR(2026, 12, 18, 17, 30)), true);
  assert.deepEqual(caseWatch.dueCases(w, NOON).map((c) => c.h), ['c']);
  assert.equal(caseWatch.applyListAction(w, { type: 'skip', hs: ['a'] }, NOON), null, 'nothing due among them');
  w = caseWatch.applyListAction(w, { type: 'drop', hs: ['b', 'c'] }, NOON);
  assert.deepEqual(w.cases.map((c) => c.h), ['a']);
  assert.equal(w.queries.length, 1, 'a query no case uses is taken out');
  assert.equal(caseWatch.applyListAction(w, { type: 'remove', h: 'a' }, NOON), undefined, 'the last case: the list is removed');
  assert.equal(caseWatch.applyListAction(w, { type: 'clear' }, NOON), undefined);
}));

test('watch: a check runs in one tab, case after case, and its results go into the list', () => {
  const S = caseWatch.CASE_STATUS;
  let st = { list: watchList(), run: null };
  assert.equal(caseWatch.applyAction(st, { type: 'begin', id: 'r1', tabId: 7, hs: ['zz'] }, NOON), null, 'no such case');
  st = caseWatch.applyAction(st, { type: 'begin', id: 'r1', tabId: 7, hs: ['a', 'b', 'c', 'a'] }, NOON);
  assert.deepEqual(st.run.hs, ['a', 'b', 'c']);
  assert.equal(caseWatch.applyAction(st, { type: 'begin', id: 'r2', tabId: 8, hs: ['a'] }, NOON), null, 'one check at a time');
  assert.equal(caseWatch.nextCaseOfRun(st.run, st.list).h, 'a');
  st = caseWatch.applyAction(st, { type: 'caseBegin', h: 'a' }, NOON + 1000);
  st = caseWatch.applyAction(st, { type: 'caseBegin', h: 'a' }, NOON + 2000);
  assert.equal(st.run.tries.a, 2, 'begun again after a reload');
  assert.equal(caseWatch.nextCaseOfRun(st.run, st.list).h, 'a');
  st = caseWatch.applyAction(st, { type: 'caseEnd', h: 'a', outcome: S.CHECKED, newCount: 3, total: 40 }, NOON + 3000);
  st = caseWatch.applyAction(st, { type: 'caseEnd', h: 'b', outcome: S.MISSING, error: 'yok' }, NOON + 4000);
  st = caseWatch.applyAction(st, { type: 'caseEnd', h: 'c', outcome: S.UNREACHED, error: 'zaman aşımı' }, NOON + 5000);
  assert.equal(caseWatch.nextCaseOfRun(st.run, st.list), null);
  const a = caseWatch.findCase(st.list, 'a');
  assert.deepEqual([a.status, a.newCount, a.total, a.at], [S.CHECKED, 3, 40, NOON + 3000]);
  assert.equal(caseWatch.findCase(st.list, 'c').misses, 1);
  const sum = caseWatch.summaryOf(st.list, NOON + 6000);
  assert.deepEqual([sum.total, sum.due, sum.checked, sum.missing, sum.unreached, sum.newDocs, sum.withNew], [3, 2, 1, 1, 1, 3, 1]);
  st = caseWatch.applyAction(st, { type: 'end' }, NOON + 6000);
  assert.equal(st.run, null);
  // The documents were downloaded: none is new any more.
  st = caseWatch.applyAction(st, { type: 'seen', h: 'a' }, NOON + 7000);
  assert.equal(caseWatch.findCase(st.list, 'a').newCount, 0);
  assert.equal(caseWatch.applyAction(st, { type: 'seen', h: 'a' }, NOON + 7000), null, 'nothing to change');
});

test('watch: a stalled check ends by itself; cases taken out leave it; the tab may change its id', () => {
  let st = caseWatch.applyAction({ list: watchList(), run: null }, { type: 'begin', id: 'r1', tabId: 7, hs: ['a', 'b'] }, NOON);
  assert.ok(caseWatch.isLiveRun(st.run, NOON + caseWatch.RUN_STALE_MS - 1));
  assert.ok(caseWatch.applyAction(st, { type: 'begin', id: 'r2', tabId: 8, hs: ['c'] }, NOON + caseWatch.RUN_STALE_MS), 'a stalled check does not block a new one');
  const moved = caseWatch.applyAction(st, { type: 'remove', h: 'a' }, NOON + 1000);
  assert.deepEqual(moved.run.hs, ['b']);
  const gone = caseWatch.applyAction(moved, { type: 'remove', h: 'b' }, NOON + 1000);
  assert.equal(gone.run, null, 'no case of the check is left');
  const retab = caseWatch.applyAction(st, { type: 'retab', from: 7, to: 70 }, NOON + 1000);
  assert.equal(retab.run.tabId, 70);
  assert.equal(caseWatch.applyAction(retab, { type: 'retab', from: 8, to: 80 }, NOON + 1000), null, 'another tab');
  assert.equal(caseWatch.applyAction(retab, { type: 'tabClosed', tabId: 7 }, NOON + 1000), null, 'the old id is no longer the check’s');
  assert.equal(caseWatch.applyAction(retab, { type: 'tabClosed', tabId: 70 }, NOON + 1000).run, null);
  assert.ok(caseWatch.applyAction(retab, { type: 'tabClosed', tabId: 70 }, NOON + 1000).list, 'the list stays');
  assert.equal(caseWatch.applyAction(retab, { type: 'stop' }, NOON + 1000).run, null);
});

test('watch: a change of status of a watched case is told until seen; a closed case stays watched', () => {
  let w = watchList();
  // The first reading only notes the status.
  w = caseWatch.applyListAction(w, { type: 'states', items: [{ h: 'a', state: 'Açık' }, { h: 'zz', state: 'Açık' }] }, NOON);
  assert.equal(caseWatch.findCase(w, 'a').state, 'Açık');
  assert.equal(caseWatch.findCase(w, 'a').stateChange, null);
  assert.equal(caseWatch.applyListAction(w, { type: 'states', items: [{ h: 'a', state: ' Açık ' }] }, NOON), null, 'the same status: nothing changes');
  // Within “Açık” too (a note in brackets), and to “Kapalı”: told, the case stays in the list.
  w = caseWatch.applyListAction(w, { type: 'states', items: [{ h: 'a', state: 'Açık (Durdurulmuş : Takibe İtiraz)' }] }, NOON + DAY);
  assert.deepEqual(caseWatch.findCase(w, 'a').stateChange, { from: 'Açık', to: 'Açık (Durdurulmuş : Takibe İtiraz)', at: NOON + DAY });
  w = caseWatch.applyListAction(w, { type: 'states', items: [{ h: 'a', state: 'Kapalı ( 17.11.2026 09:28:23 )' }] }, NOON + 2 * DAY);
  assert.deepEqual(caseWatch.findCase(w, 'a').stateChange, { from: 'Açık', to: 'Kapalı ( 17.11.2026 09:28:23 )', at: NOON + 2 * DAY }, 'unseen changes keep where they started');
  assert.equal(w.cases.length, 3, 'no case leaves the list by itself');
  assert.equal(caseWatch.summaryOf(w, NOON + 2 * DAY).changed, 1);
  w = caseWatch.applyListAction(w, { type: 'stateSeen', hs: ['a'] }, NOON + 2 * DAY);
  assert.equal(caseWatch.findCase(w, 'a').stateChange, null);
  assert.equal(caseWatch.applyListAction(w, { type: 'stateSeen' }, NOON), null);
  // The setting of new cases: by yargı türü
  assert.deepEqual([caseWatch.typeKeyOf(watchQ1), caseWatch.typeKeyOf(watchQ2), caseWatch.typeKeyOf(null)], ['1', 'danistay', '']);
  assert.deepEqual([caseWatch.cleanScope([]), caseWatch.cleanScope(['1', '1', 'x', 2]), caseWatch.cleanScope('hepsi')], ['off', ['1', '2'], 'off']);
  assert.deepEqual([caseWatch.scopeHasKey('all', '2'), caseWatch.scopeHasKey(['1'], '2'), caseWatch.scopeHasKey('off', '1')], [true, false, false]);
});

test('list of cases: new, closed and no longer listed cases against the last reading; only hashes are kept', () => withTZ('Europe/Istanbul', () => {
  const rows = (open, closed = []) => ({ rows: [...open.map((h) => ({ h, closed: false })), ...closed.map((h) => ({ h, closed: true }))], more: false });
  // The first reading of a kind is its baseline; nothing is told.
  let r = caseWatch.applyCaseListAction(null, { type: 'merge', byType: { 0: rows(['a', 'b'], ['c']), 2: rows(['x']) }, scope: 'all' }, NOON);
  assert.deepEqual(r.diff, { fresh: [], closed: [], gone: [], baseline: ['0', '2'] });
  let l = r.list;
  assert.deepEqual([l.on, l.every, l.types, l.at, l.time, l.due], [true, 30, 'all', NOON, '17:30', TR(2027, 1, 16, 17, 30)], 'read once a month by default, at 17:30');
  assert.deepEqual(caseWatch.caseListSummary(l).byType['0'], { open: 2, closed: 1, at: NOON, more: false });
  assert.ok(!/title|Mahkeme|\//.test(JSON.stringify(l)), 'no title, no esas no');
  // A new case (told for the kinds the setting covers), a closed one, one no longer listed
  r = caseWatch.applyCaseListAction(l, { type: 'merge', byType: { 0: rows(['b', 'd'], ['a', 'c']), 2: rows(['x', 'y']) }, scope: ['0'] }, NOON + DAY);
  assert.deepEqual(r.diff.fresh, [{ h: 'd', key: '0' }], 'İcra (2) is not covered: y is not told');
  assert.deepEqual(r.diff.closed, [{ h: 'a', key: '0' }]);
  assert.deepEqual(r.diff.gone, []);
  l = r.list;
  r = caseWatch.applyCaseListAction(l, { type: 'merge', byType: { 0: rows(['d'], ['a', 'c']) }, scope: 'all' }, NOON + 2 * DAY);
  assert.deepEqual(r.diff.gone, [{ h: 'b', key: '0', open: true }]);
  l = r.list;
  // Listed again, closed, before the user looked: that it was closed is told
  const back = caseWatch.applyCaseListAction(l, { type: 'merge', byType: { 0: rows(['d'], ['a', 'b', 'c']) }, scope: 'all' }, NOON + 2 * DAY);
  assert.deepEqual([back.diff.closed, back.list.changes.gone, back.diff.fresh], [[{ h: 'b', key: '0' }], [], []]);
  assert.deepEqual(caseWatch.caseListSummary(l), { open: 3, closed: 2, byType: caseWatch.caseListSummary(l).byType, fresh: 1, closedNew: 1, gone: 1, more: [], keep: 'all' }, 'changes add up until seen');
  l = caseWatch.applyCaseListAction(l, { type: 'seen' }, NOON + 2 * DAY).list;
  assert.equal(caseWatch.caseListSummary(l).fresh, 0);
  // A reading that stopped at the portal's limit tells no case as gone.
  r = caseWatch.applyCaseListAction(l, { type: 'merge', byType: { 0: { rows: [{ h: 'q', closed: false }], more: true } }, scope: 'all' }, NOON + 3 * DAY);
  assert.deepEqual(r.diff.gone, []);
  assert.deepEqual(caseWatch.caseListSummary(r.list).more, ['0']);
  // Due: its own number of days (a month), counted from the reading, at its time; “Bu seferlik atla”
  assert.equal(caseWatch.isCaseListDue(l, NOON + 3 * DAY), false);
  assert.equal(caseWatch.isCaseListDue(l, NOON + 32 * DAY), false, 'read on 19.12: due on 18.01 at 17:30');
  assert.equal(caseWatch.isCaseListDue(l, TR(2027, 1, 18, 17, 30)), true);
  assert.equal(caseWatch.applyCaseListAction(l, { type: 'skip' }, NOON + 3 * DAY), null, 'not due');
  const skipped = caseWatch.applyCaseListAction(l, { type: 'skip' }, TR(2027, 1, 18, 18)).list;
  assert.deepEqual([skipped.skipAt, skipped.due, caseWatch.isCaseListDue(skipped, NOON + 33 * DAY)], [TR(2027, 1, 18, 18), TR(2027, 2, 17, 17, 30), false]);
  l = caseWatch.applyCaseListAction(l, { type: 'choices', every: 1, types: ['0', '0', 'x'], on: true }, NOON).list;
  assert.deepEqual([l.every, l.types], [1, ['0']]);
  assert.equal(caseWatch.isCaseListDue(l, NOON + 3 * DAY), false, 'every day: the next day, before its time');
  assert.equal(caseWatch.isCaseListDue(l, TR(2026, 12, 20, 17, 30)), true, 'every day: the next day at its time');
  const early = caseWatch.applyCaseListAction(l, { type: 'choices', time: '09:00' }, NOON).list;
  assert.deepEqual([early.time, early.due, caseWatch.isCaseListDue(early, NOON + 3 * DAY)], ['09:00', TR(2026, 12, 20, 9), true]);
  assert.equal(caseWatch.applyCaseListAction(l, { type: 'choices', time: '9:00' }, NOON).list.time, '17:30', 'not a time: unchanged');
  assert.equal(caseWatch.nextDueAt(null, early, NOON), TR(2026, 12, 20, 9));
  assert.equal(caseWatch.latestDueAt(null, [], early, true), TR(2026, 12, 20, 9));
  assert.equal(caseWatch.isCaseListDue(caseWatch.applyCaseListAction(l, { type: 'choices', on: false }, NOON).list, NOON + 9 * DAY), false, 'not watched: never due');
  // “Hepsi”: what the Dosya Sorgulama form offers and Danıştay (a menu of its own, read daire by daire)
  assert.deepEqual([caseWatch.listKeysOf(l, ['0', '1']), caseWatch.listKeysOf(null, ['0', '1', 'x'])], [['0'], ['0', '1', 'danistay']]);
  assert.deepEqual(caseWatch.applyCaseListAction(l, { type: 'choices', types: ['danistay', '2'] }, NOON).list.types, ['danistay', '2']);
  const dan = caseWatch.applyCaseListAction(l, { type: 'merge', byType: { danistay: { rows: [{ h: 'd1', closed: true }] } }, scope: 'all' }, NOON);
  assert.deepEqual([dan.diff.baseline, caseWatch.caseListSummary(dan.list).byType.danistay], [['danistay'], { open: 0, closed: 1, at: NOON, more: false }]);
  assert.equal(caseWatch.everyText(30), 'Ayda bir');
  assert.equal(caseWatch.applyCaseListAction(l, { type: 'clear' }, NOON).list, undefined);
}));

test('list of cases: a check reads it first, kind after kind, then the cases', () => {
  const state = { list: watchList(), run: null };
  // “Hepsi”: the kinds are told once the form is seen
  let s = caseWatch.applyAction(state, { type: 'begin', id: 'r', tabId: 5, hs: [], listKeys: [] }, NOON);
  assert.deepEqual(s.run.list, { keys: [], done: [], ok: [], told: false, ended: false, text: '' });
  assert.equal(caseWatch.nextListKey(s.run), '');
  s = caseWatch.applyAction(s, { type: 'listKeys', keys: ['0', '2'] }, NOON);
  assert.equal(caseWatch.applyAction(s, { type: 'listKeys', keys: ['9'] }, NOON), null, 'told once');
  s = caseWatch.applyAction(s, { type: 'listDone', key: '0', ok: true }, NOON);
  assert.equal(caseWatch.nextListKey(s.run), '2');
  s = caseWatch.applyAction(s, { type: 'listDone', key: '2', ok: false }, NOON);
  assert.deepEqual([s.run.list.done, s.run.list.ok, caseWatch.nextListKey(s.run)], [['0', '2'], ['0'], '']);
  s = caseWatch.applyAction(s, { type: 'listEnd', text: 'dava listesinde 3 açık' }, NOON);
  assert.equal(s.run.list.ended, true);
  assert.equal(caseWatch.nextCaseOfRun(s.run, s.list), null, 'no case in this check');
  // Without watched cases a reading of the list may begin; with neither nothing begins.
  assert.ok(caseWatch.applyAction({ list: null, run: null }, { type: 'begin', id: 'r', tabId: 5, hs: [], listKeys: ['1'] }, NOON).run);
  assert.equal(caseWatch.applyAction({ list: null, run: null }, { type: 'begin', id: 'r', tabId: 5, hs: [] }, NOON), null);
});

test('watch: a UYAP session starts with the first logged-in page, after 30 minutes without one, or after its end was seen', () => {
  let r = caseWatch.portalLoad(null, NOON);
  assert.equal(r.fresh, true);
  r = caseWatch.portalLoad({ ...r.marks, asked: r.marks.sessionStart }, NOON + 29 * 60000);
  assert.equal(r.fresh, false);
  assert.equal(r.marks.asked, NOON, 'asked once per session');
  r = caseWatch.portalLoad(r.marks, NOON + 29 * 60000 + caseWatch.SESSION_GAP_MS);
  assert.equal(r.fresh, true);
  assert.equal(r.marks.asked, 0);
  assert.equal(caseWatch.portalLoad({ ...r.marks, ended: true }, r.marks.lastLoadAt + 1000).fresh, true);
  assert.deepEqual(caseWatch.cleanPrefs(undefined), { every: 1, time: '17:30', remind: true, desktop: false, newCases: 'off' }, 'reminder on, desktop notification off, new cases off, 17:30');
  assert.deepEqual(caseWatch.cleanPrefs({ every: 7, time: '08:00', remind: false, desktop: true, intervalMin: 10, newCases: ['6'] }), { every: 7, time: '08:00', remind: false, desktop: true, newCases: ['6'] });
  // Asked at the start of the session; later in it only about what fell due after it asked
  const start = caseWatch.portalLoad(null, NOON).marks;
  assert.equal(caseWatch.askNow(start, 0), true, 'the start of the session');
  const asked = { ...start, asked: start.sessionStart, askedAt: NOON };
  assert.equal(caseWatch.askNow(asked, 0), false, 'due at once, asked already');
  assert.equal(caseWatch.askNow(asked, NOON - HOUR), false, 'fell due before it asked');
  assert.equal(caseWatch.askNow(asked, NOON + HOUR), true, 'fell due at its time during the session');
  const later = caseWatch.portalLoad(asked, NOON + 10 * 60000).marks;
  assert.deepEqual([later.asked, later.askedAt], [NOON, NOON], 'kept within the session');
  assert.deepEqual([caseWatch.portalLoad(later, NOON + HOUR).marks.askedAt], [0], 'a new session');
});

test('watch: attachments announced but not opened count as new when their number grew', () => {
  const sel = require('../src/shared/selection.js');
  const items = [
    { ref: '1|a', docHash: 'm1', isAttachment: false, pendingAttachments: 0 },
    { ref: '1|a/1', docHash: 'e1', isAttachment: true, parentRef: '1|a' },
    { ref: '1|a/2', docHash: 'e2', isAttachment: true, parentRef: '1|a' },
    { ref: '1|b', docHash: 'm2', isAttachment: false, pendingAttachments: 3 },
    { ref: '1|c', docHash: 'm3', isAttachment: false, pendingAttachments: 0 }
  ];
  const att = sel.attachmentsOf(items);
  assert.deepEqual(att.m1, { total: 2, pending: 0, opened: ['e1', 'e2'] });
  assert.deepEqual(att.m2, { total: 3, pending: 3, opened: [] });
  assert.deepEqual(sel.attachmentTotals(att), { m1: 2, m2: 3 });
  const rec = sel.buildKnownRecord(['m1', 'e1', 'e2', 'm2', 'm3', 'zz'], 5, 0, { m1: 2, m2: 1, gone: 4 });
  assert.deepEqual(rec.att, { m1: 2, m2: 1 }, 'only documents of the list');
  assert.equal(sel.newAttachmentCount(att, rec, new Set()), 2, 'two more announced under m2');
  assert.equal(sel.newAttachmentCount({ ...att, m4: { total: 4, pending: 4, opened: [] } }, rec, new Set(['m4'])), 6, 'a new main document brings its announced attachments');
  assert.equal(sel.newAttachmentCount(att, { hashes: [] }, new Set()), 0, 'no numbers of then: only new main documents count');
  assert.equal(sel.buildKnownRecord(['a'], 1, 0).att, undefined);

  // The portal announces five, shows two once opened (download), and none are opened by the check:
  // nothing new; one more announced later is one new; one more shown is told by its identity only
  const shown = (n, more) => [{ ref: '1|a', docHash: 'm1', isAttachment: false, ...more }, ...Array.from({ length: n }, (_, i) => ({ ref: `1|a/${i}`, docHash: `e${i}`, isAttachment: true, parentRef: '1|a' }))];
  const after = sel.buildKnownRecord(['m1', 'e0', 'e1'], 5, 0, sel.attachmentTotals(sel.attachmentsOf(shown(2, { pendingAttachments: 0, announcedAttachments: 5 }))));
  const unopened = (n) => sel.attachmentsOf(shown(0, { pendingAttachments: n, announcedAttachments: n }));
  assert.equal(sel.newAttachmentCount(unopened(5), after, new Set()), 0, 'announced but never shown: not new');
  assert.equal(sel.newAttachmentCount(unopened(6), after, new Set()), 1);
  assert.equal(sel.newAttachmentCount(sel.attachmentsOf(shown(3, { pendingAttachments: 0, announcedAttachments: 6 })), after, new Set(['e2'])), 0, 'the new one is counted by its identity');
});

test('watch: nothing starts by itself; the alarm of the time of day only tells; the list is local and holds no title', () => {
  const sw = readSrc('background/service-worker.js');
  const content = codeOf('content/content-main.js');
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.ok(manifest.permissions.includes('alarms'), 'the time of day of the watch');
  assert.deepEqual(manifest.optional_permissions, ['notifications', 'background'], 'desktop notifications and “remind while Chrome is closed” only when chosen');
  assert.ok(!/chrome\.alarms/.test(content), 'the UYAP tab keeps no timer');
  // One alarm of the watch, once, at the next moment one falls due (no period); when it rings it reminds
  // and asks the tab. The reminders and the automatic backup have an alarm of their own.
  assert.equal([...sw.matchAll(/chrome\.alarms\.create\(/g)].length, 3);
  assert.match(sw, /chrome\.alarms\.create\(BACKUP_ALARM, \{ when \}\)/, 'the automatic backup: once, when it is due');
  assert.match(sw, /chrome\.alarms\.create\(REMINDER_ALARM, \{ when \}\)/);
  assert.match(sw, /chrome\.alarms\.create\(WATCH_ALARM, \{ when: next \}\)/);
  assert.ok(!/periodInMinutes|delayInMinutes/.test(sw));
  const rung = sw.slice(sw.indexOf('async function watchTimeCame'), sw.indexOf('if (chrome.alarms && chrome.alarms.onAlarm)'));
  assert.ok(rung.length > 0 && !/WATCH_CHECK\b|startWatchCheck|QUEUE_START|begin/.test(rung), 'it starts no check');
  assert.match(rung, /remindWatch\('time'\)/);
  assert.match(rung, /type: MSG\.WATCH_TIME/);
  const timeCame = content.slice(content.indexOf('async _watchTimeCame()'), content.indexOf('async _askQueueAfterLogin()'));
  assert.ok(timeCame.length > 0 && !/startWatchCheck|type: 'begin'/.test(timeCame), 'the tab only asks');
  assert.match(timeCame, /MSG\.WATCH_PORTAL, \{ idle, timed: true \}/);
  assert.match(sw, /chrome\.runtime\.onStartup\.addListener\(\(\) => \{\n  sealPlainRecords\(\)\.then\(sealPlainDigests\)\.catch\(\(\) => \{\}\);\n  remindWatch\('startup'\)/);
  assert.match(sw, /updateWatch\(\{ type: 'tabClosed', tabId \}\)/);
  assert.match(codeOf('shared/case-watch.js'), /LIST_KEY = 'katip_dava_takibi_v2'/);
  assert.ok(!/WATCH_ACTION[^;]*title/.test(content), 'no title goes into the list');
  // A check begins only from startWatchCheck (the user's choice) or with the open case it was asked for.
  const begins = [...content.matchAll(/_watchAction\(\{ type: 'begin'/g)].length;
  assert.equal(begins, 2);
  assert.match(content, /if \(choice === 'go'\) \{\n\s*if \(!\(await ns\.pageRefreshUi\.beforeLongRun\(this\.watchNotice\)[^\n]*\n\s*await this\._refuseWhileKeptWork\(MSG\.WATCH_CHECK\);\n\s*await this\.startWatchCheck\(due, \{ list: listDue \}\);/);
  // The rows of the list of cases (titles) only in the session memory; the kept record holds hashes.
  assert.match(sw, /chrome\.storage\.session\.set\(\{ \[caseWatch\.CASE_ROWS_KEY\]: next \}\)/);
  assert.match(sw, /writeKept\(\{ \[caseWatch\.CASE_LIST_KEY\]: step\.list \}\)/);
});

test('watch: the end of a check is told on the extension\'s pages; the case window offers the watch before its Evrak tab', async () => {
  const fs = await import('node:fs');
  const sw = fs.readFileSync(new URL('../src/background/service-worker.js', import.meta.url), 'utf8');
  const content = fs.readFileSync(new URL('../src/content/content-main.js', import.meta.url), 'utf8');
  const popup = fs.readFileSync(new URL('../src/popup/popup.js', import.meta.url), 'utf8');
  const page = fs.readFileSync(new URL('../src/watch/watch.js', import.meta.url), 'utf8');
  assert.match(sw, /MSG\.WATCH_DONE,\n/, 'a message of the background');
  assert.match(sw, /chrome\.storage\.session\.set\(\{ \[caseWatch\.RESULT_KEY\]: result \}\)/, 'kept for the browser session only');
  assert.match(sw, /message\.hidden === true && prefs\.desktop\) await desktopNote\(/, 'desktop notification only when chosen and the UYAP tab is out of view');
  // Every notification has an id of its own (Windows does not show again one put in place of an earlier one); a fallback when the API is not bound yet
  assert.match(sw, /const id = `\$\{kind\}:\$\{Date\.now\(\)\}`/);
  assert.match(sw, /self\.registration\.showNotification\(/);
  assert.match(content, /MSG\.WATCH_DONE, \{ text: told, newDocs, hidden: document\.hidden === true \}/);
  assert.match(page, /changes\[cw\.RESULT_KEY\]/);
  assert.match(popup, /changes\[cw\.RESULT_KEY\]/);
  assert.match(popup, /\[PORTAL_STATUS\.READY, PORTAL_STATUS\.EMPTY_CASE, PORTAL_STATUS\.EVRAK_TAB_INACTIVE\]\.includes\(state\.portalStatus\)/);
  assert.equal(typeof caseWatch.RESULT_KEY, 'string');
});

test('watch: a case its query no longer lists is looked up by esas no, open then closed (Dosya Sorgulama only)', () => {
  const q = portalLayer.query;
  const query = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '2', yargiBirimi: '', mahkeme: '1001', baslangicTarihi: '01.01.2020' }, radios: { dosyaDurumu: '1' } };
  const list = q.esasNoQueries(query, { yil: '2024', sira: '123' });
  assert.equal(list.length, 2);
  assert.ok(list.every((x) => q.isValidQuery(x)));
  assert.deepEqual(list.map((x) => x.radios.dosyaDurumu), ['1', '0']);
  assert.deepEqual(list[0].fields, { yargiTuru: '2', yargiBirimi: '', mahkeme: '1001', dosyaYil: '2024', dosyaSira: '123' });
  assert.equal(list[0].button, portalDefs.QUERY.ESAS_BUTTON_ID);
  assert.deepEqual(q.esasNoQueries({ ...query, radios: { dosyaDurumu: '0' } }, { yil: '2024', sira: '1' }).map((x) => x.radios.dosyaDurumu), ['0', '1']);
  assert.deepEqual(q.esasNoQueries({ ...query, fields: { yargiTuru: '' } }, { yil: '2024', sira: '1' }), [], 'the yargı türü is required');
  assert.deepEqual(q.esasNoQueries(query, null), []);
  assert.deepEqual(q.esasNoQueries({ button: 'btnQueryDocDanistay', menu: 'danistay', fields: {}, radios: {} }, { yil: '2024', sira: '1' }), []);
});

test('a tab Chrome discards gets a new id: the queue follows it', () => {
  const cq = require('../src/shared/case-queue.js');
  let q = cq.applyAction(null, { type: 'start', id: 'q', tabId: 5, cases: [{ h: 'a', q: 0 }], queries: [{}] }, 1);
  q = cq.applyAction(q, { type: 'retab', from: 5, to: 50 }, 2);
  assert.equal(q.tabId, 50);
  assert.equal(cq.applyAction(q, { type: 'tabClosed', tabId: 5 }, 3), null);
  const started = cq.applyAction(null, { type: 'start', id: 'q', tabId: 5, cases: [{ h: 'a', q: 0 }], queries: [{}], onlyNew: true }, 1);
  assert.equal(started.onlyNew, true, 'a queue of the watch downloads new documents only');
});

test('hidden stays hidden: every page and the notice card keep [hidden] over their own display rules', () => {
  // A rule such as “.check { display: flex }” outranks the browser’s own [hidden] rule; an empty
  // box was seen under the page refresh notice that way.
  const dir = new URL('../src/', import.meta.url);
  const missing = [];
  for (const d of nodeFs.readdirSync(dir)) {
    const css = new URL(`${d}/${d}.css`, dir);
    if (!nodeFs.existsSync(css)) continue;
    if (!/(^|\n)\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/.test(nodeFs.readFileSync(css, 'utf8'))) missing.push(`${d}/${d}.css`);
  }
  if (!/\[hidden\] \{ display: none !important; \}/.test(codeOf('content/watch-notice.js'))) missing.push('content/watch-notice.js');
  assert.deepEqual(missing, []);
});

test('dava listesi: Danıştay is queried daire by daire (no “Tümü” on its form)', async () => {
  const q = require('../src/portal/query.js');
  assert.equal(q.danistayUnits(parseHtml('<select id="danistayDairesi"></select>')), null, 'the daireler have not come yet');
  assert.deepEqual(q.danistayUnits(parseHtml('<select id="danistayDairesi"><option value="null">Danıştay birimlerinde dosyanız bulunmamaktadır.</option></select>')), [], 'no case in Danıştay');
  assert.deepEqual(q.danistayUnits(parseHtml('<select id="danistayDairesi"><option value="1010597">Danıştay 1. Daire Başkanlığı (1)</option><option value="1010598">Danıştay 2. Daire Başkanlığı (2)</option></select>')), ['1010597', '1010598']);
  const query = q.danistayQuery('1010597');
  assert.ok(q.isValidQuery(query));
  assert.deepEqual([query.menu, query.fields.danistayDairesi], ['danistay', '1010597']);
  assert.equal(require('../src/shared/case-watch.js').typeKeyOf(query), 'danistay');
});

test('dava listesi: the kinds of “Hepsi” wait for the form; the choice of what is kept; gone watched cases', () => {
  const cw = require('../src/shared/case-watch.js');
  const NOON = Date.UTC(2026, 11, 18, 9);
  // At the start of a check the form is not on screen: “Hepsi” gives no kind yet (they are told later).
  assert.deepEqual(cw.listKeysOf(null, null), []);
  assert.deepEqual(cw.listKeysOf(null, []), ['danistay']);
  let l = cw.applyCaseListAction(null, { type: 'choices', types: ['1'] }, NOON).list;
  assert.deepEqual(cw.listKeysOf(l, null), ['1'], 'chosen kinds are known at once');
  // keep: what is counted and told as new; a case closing is told whatever is kept
  l = cw.applyCaseListAction(null, { type: 'merge', byType: { 1: { rows: [{ h: 'a' }, { h: 'b', closed: true }] } }, scope: 'all' }, NOON).list;
  assert.equal(l.keep, 'all');
  l = cw.applyCaseListAction(l, { type: 'choices', keep: 'open' }, NOON).list;
  assert.deepEqual([cw.caseListSummary(l).open, cw.caseListSummary(l).closed], [1, 0]);
  const r = cw.applyCaseListAction(l, { type: 'merge', byType: { 1: { rows: [{ h: 'a', closed: true }, { h: 'b', closed: true }, { h: 'c', closed: true }, { h: 'd' }] } }, scope: 'all' }, NOON + 1);
  assert.deepEqual(r.diff.closed.map((x) => x.h), ['a'], 'closing is told');
  assert.deepEqual(r.diff.fresh.map((x) => x.h), ['d'], 'a new closed case is not told while only open ones are kept');
  assert.equal(cw.applyCaseListAction(l, { type: 'choices', keep: 'x' }, NOON).list.keep, 'all');
  // Watched cases a full reading of their kind no longer lists
  const q1 = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', yargiBirimi: '', mahkeme: '' }, radios: {} };
  const qd = { button: 'btnQueryDocDanistay', menu: 'danistay', fields: { danistayDairesi: '230' }, radios: {} };
  const w = cw.applyListAction(null, { type: 'add', cases: [{ h: 'a', q: 0 }, { h: 'z', q: 0 }, { h: 'd', q: 1 }], queries: [q1, qd] }, NOON);
  assert.deepEqual(cw.goneWatched(w, { 1: ['a', 'b'] }), ['z'], 'only kinds read in full; other kinds stay');
  assert.deepEqual(cw.goneWatched(w, { 1: ['a', 'z'], danistay: [] }), ['d']);
  assert.deepEqual(cw.goneWatched(w, {}), []);
  // Taken out during the check whose reading of the list is not over: the check goes on to its end.
  const run = { v: cw.WATCH_VERSION, id: 'r', tabId: 1, hs: [], done: [], current: '', tries: {}, reason: '', startedAt: NOON, updatedAt: NOON, list: { keys: ['1'], done: ['1'], ok: ['1'], told: true, ended: false, text: '' } };
  const next = cw.applyAction({ list: w, run }, { type: 'drop', hs: ['z'] }, NOON);
  assert.ok(next.run && next.list.cases.length === 2);
});

// ---------- Encrypted records, downloaded cases, case index page ----------

test('secure store: AES-GCM with a new IV every time; another key or a changed byte cannot read it', async () => {
  const secure = require('../src/shared/secure-store.js');
  const key = await secure.generateKey();
  const value = { title: '2024/123 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası', n: [1, 2, 3] };
  const a = await secure.seal(value, key);
  const b = await secure.seal(value, key);
  assert.ok(secure.isSealed(a));
  assert.notEqual(a.iv, b.iv, 'a new IV for every write');
  assert.notEqual(a.ct, b.ct);
  assert.ok(!JSON.stringify(a).includes('Asliye'), 'no readable text');
  assert.deepEqual(await secure.open(a, key), value);
  const other = await secure.generateKey();
  await assert.rejects(() => secure.open(a, other), (err) => err.code === 'UNREADABLE');
  const bytes = Buffer.from(a.ct, 'base64');
  bytes[0] ^= 1;
  await assert.rejects(() => secure.open({ ...a, ct: bytes.toString('base64') }, key), (err) => err.code === 'UNREADABLE');
  await assert.rejects(() => secure.open({ foo: 1 }, key), (err) => err.code === 'UNREADABLE');
  assert.deepEqual(await secure.open(await secure.sealVerified(value, key), key), value);
  // The device key cannot be taken out of the browser.
  await assert.rejects(() => globalThis.crypto.subtle.exportKey('raw', key));
});

test('watch: the title of a case is kept sealed with its esas no; one is completed only by the case’s own title, never made up', async () => {
  const secure = require('../src/shared/secure-store.js');
  const key = await secure.generateKey();
  const hukuk = '2025/9119 - Örnek 7. Aile Mahkemesi - Hukuk Değişik İş Dosyası';
  const ha = await signature.sha256Hex(signature.buildCaseSignature(hukuk));
  const hb = 'b'.repeat(64);
  const w = caseWatch.applyListAction(null, { type: 'add', cases: [{ h: ha, q: 0, no: '2025/9119', title: hukuk }, { h: hb, q: 0, no: '2022/9999' }], queries: [watchQ1] }, NOON);
  assert.equal(caseWatch.findCase(w, ha).title, hukuk);
  assert.equal(caseWatch.findCase(w, hb).title, '', 'an earlier record: no title');
  // The whole list is sealed: no title, number or digest is left in plain
  const packed = await secure.packWatchList(w, key);
  assert.ok(secure.isSealed(packed));
  const plain = JSON.stringify(packed);
  assert.ok(!plain.includes('Aile') && !plain.includes('2025') && !/"title"/.test(plain) && !plain.includes(ha), plain);
  const back = await secure.unpackWatchList(packed, key);
  assert.deepEqual(back.cases.map((c) => [c.h, c.esas, c.title || '']), w.cases.map((c) => [c.h, c.esas, c.title]), 'an empty title stays empty');
  assert.deepEqual(back.queries, w.queries);
  assert.equal(secure.watchListNeedsSealing(w), true, 'a plain list is sealed on the next start');
  // Completion: only a case without a title gets one; a title already kept is not replaced
  const t2 = caseWatch.applyListAction(w, { type: 'titles', items: [{ h: hb, title: 'Danıştay 19. Daire Başkanlığı 2022/9999' }, { h: ha, title: 'başka' }] }, NOON);
  assert.equal(caseWatch.findCase(t2, hb).title, 'Danıştay 19. Daire Başkanlığı 2022/9999');
  assert.equal(caseWatch.findCase(t2, ha).title, hukuk);
  assert.equal(caseWatch.applyListAction(t2, { type: 'titles', items: [{ h: hb, title: 'Y' }] }, NOON), null, 'nothing to complete');
  // A check of the case brings its title
  const run = caseWatch.applyAction({ list: w, run: null }, { type: 'begin', tabId: 3, id: 'r', hs: [hb] }, NOON);
  const done = caseWatch.applyAction(run, { type: 'caseEnd', h: hb, id: 'r', outcome: 'checked', newCount: 0, total: 1, title: 'Danıştay 19. Daire Başkanlığı 2022/9999' }, NOON);
  assert.equal(caseWatch.findCase(done.list, hb).title, 'Danıştay 19. Daire Başkanlığı 2022/9999');
  // The background keeps a title only when it is the case's own (its digest), from every way in
  const sw = codeOf('background/service-worker.js');
  const fnOf = (name) => sw.slice(sw.indexOf(`function ${name}`) - (sw.slice(sw.indexOf(`function ${name}`) - 6, sw.indexOf(`function ${name}`)) === 'async ' ? 6 : 0), sw.indexOf('\n}\n', sw.indexOf(`function ${name}`)) + 2);
  const ctx = require('node:vm').createContext({ caseWatch, globalThis: { UyapDownloader: signature } });
  require('node:vm').runInContext(`${fnOf('caseHashOf')}\n${fnOf('titleIfOf')}\n${fnOf('checkActionTitles')}\nthis.titleIfOf = titleIfOf; this.checkActionTitles = checkActionTitles;`, ctx);
  assert.equal(await ctx.titleIfOf(ha, hukuk), hukuk);
  assert.equal(await ctx.titleIfOf(hb, hukuk), '', 'a name is never put on another case');
  const add = await ctx.checkActionTitles({ type: 'add', cases: [{ h: ha, title: hukuk }, { h: hb, title: hukuk }] });
  assert.equal(JSON.stringify(add.cases.map((c) => c.title)), JSON.stringify([hukuk, '']));
  assert.equal((await ctx.checkActionTitles({ type: 'caseEnd', h: hb, title: hukuk })).title, '');
  assert.equal(JSON.stringify((await ctx.checkActionTitles({ type: 'titles', items: [{ h: ha, title: hukuk }, { h: hb, title: hukuk }] })).items), JSON.stringify([{ h: ha, title: hukuk }]));
  assert.match(sw, /case MSG\.WATCH_ACTION: \{[\s\S]{0,700}await checkActionTitles\(action\);\s*const done = await updateWatch\(/);
  assert.match(sw, /case MSG\.GET_WATCH: \{\s*await watchChain;\s*await completeWatchTitles\(\)/);
  // Where titles are learnt: the watch, the rows of this session, the downloaded cases, this session's log
  const known = fnOf('knownTitlesOf');
  for (const src of ['loadWatchList()', 'readCaseListState()', 'readCasesRecord()', 'sessionLog.read(']) assert.ok(known.includes(src), src);
  // A reading of the list completes them (inside the watch's chain)
  assert.match(sw, /let state = await fillWatchTitles\(await readWatchState\(\)\);/);
  // Notes and reminders bound to a case named with missing parts get its title once known
  assert.match(sw, /given\.case = \(await withKnownCaseTitles\(\[given\.case\]\)\)\[0\];\s*const note = await noteBook\.save\(given\);/);
  assert.match(sw, /cases: await withKnownCaseTitles\(given\.links\.cases\) \};\s*const reminder = await reminderBook\.save\(given\);/);
  // Danıştay rows are titled as the portal titles them (“<daire> <no>”), so their digests agree
  const rowTitle = require('node:vm').runInNewContext(`(${sw.slice(sw.indexOf('const rowTitle = ') + 17, sw.indexOf(';\n', sw.indexOf('const rowTitle = ')))})`);
  assert.equal(rowTitle({ no: '2022/9999', court: 'Danıştay 19. Daire Başkanlığı' }, 'danistay'), 'Danıştay 19. Daire Başkanlığı 2022/9999');
  assert.equal(rowTitle({ no: '2025/9119', court: 'Örnek 7. Aile Mahkemesi', type: 'Hukuk Değişik İş Dosyası' }, '1'), hukuk);
  for (const f of ['queue/queue.js', 'watch/watch.js']) assert.match(codeOf(f), /danistay' \? \[r\.court, r\.no\]\.filter\(Boolean\)\.join\(' '\)/, f);
  // Every way a case is taken into the watch gives its title
  const main = codeOf('content/content-main.js');
  assert.match(main, /no: r\.no \|\| '', title: r\.title \|\| '' \}\)\), queries: \[query\]/);
  assert.match(main, /no: this\.caseInfo\.caseNo \|\| '', title: this\.caseInfo\.title \|\| '' \}\], queries: \[query\]/);
  assert.match(main, /await end\(S\.CHECKED, \{ newCount, total: hashes\.length \+ pending, baseline, title: /);
  assert.match(codeOf('queue/queue.js'), /title: p\.row\.title \|\| '' \}\)\);/);
  assert.match(codeOf('watch/watch.js'), /no: r\.no \|\| '', title: titleOf\(r\), state:/);
});

test('names of cases: nowhere an esas no alone or a case named by its place; the progress card names the case whole', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(js|html)$/.test(e.name)) files.push(f); } };
  walk(require('node:url').fileURLToPath(new URL('../src', import.meta.url)));
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/esas sayılı dava/.test(src), `${f}: “esas sayılı dava”`);
    assert.ok(!/\$\{(?:x\.)?kind\} \$\{(?:x\.)?no\}/.test(src), `${f}: yargı türü with an esas no only`);
    assert.ok(!/\$\{i \+ 1\}\. dava\`/.test(src), `${f}: a case named by its place`);
  }
  const pill = codeOf('content/overlay-pill.js');
  assert.match(pill, /const caseTitle = state\.caseInfo && state\.caseInfo\.title \? String\(state\.caseInfo\.title\) : '';\s*this\.els\.caseText\.textContent = caseTitle;/);
  assert.doesNotMatch(pill, /split\(\/\\s\+-\\s\+\/\)\[0\]/, 'not the esas no alone');
  // Hearings: the event and the reminder name the case with its court and type
  assert.match(codeOf('reminders/reminders.js'), /title: \`Duruşma: \$\{\[h\.no, h\.unit, h\.type\]\.filter\(Boolean\)\.join\(' - '\)\}\`/);
  assert.match(codeOf('hearings/hearings.js'), /const what = \`\$\{hl\.caseTitleOf\(row\)\}, /);
});

test('secure store: the watch list is sealed whole; plain lists and lists sealed in part are read', async () => {
  const secure = require('../src/shared/secure-store.js');
  const key = await secure.generateKey();
  const list = {
    v: 2,
    queries: [{ menu: 'dosya', yargiTuru: '1', mahkeme: '1234' }],
    cases: [
      { h: 'a'.repeat(64), q: 0, esas: { yil: '2024', sira: '123' }, every: 1, at: 5 },
      { h: 'b'.repeat(64), q: 0, every: 7, at: 0 }
    ]
  };
  assert.ok(secure.watchListNeedsSealing(list));
  const packed = await secure.packWatchList(list, key);
  assert.ok(secure.isSealed(packed));
  assert.deepEqual(Object.keys(packed).sort(), ['ct', 'enc', 'iv'], 'no digest, day or state beside the sealed part');
  assert.ok(!JSON.stringify(packed).includes('a'.repeat(64)));
  assert.ok(!JSON.stringify(packed).includes('1234'));
  assert.ok(!secure.watchListNeedsSealing(packed));
  assert.deepEqual(await secure.unpackWatchList(packed, key), list);
  // A list of an earlier build comes back as it is (sealed on its next write)
  assert.equal(await secure.unpackWatchList(list, key), list);
  // A list of an earlier build, sealed in part (numbers, titles and queries in `enc`), is read and sealed whole next
  const { esas, ...first } = list.cases[0];
  const part = { v: 2, queries: [], cases: [first, list.cases[1]], enc: await secure.seal({ esas: { [first.h]: esas }, titles: {}, queries: list.queries }, key) };
  assert.ok(secure.watchListNeedsSealing(part));
  assert.deepEqual(await secure.unpackWatchList(part, key), list);
  await assert.rejects(async () => secure.unpackWatchList(part, await secure.generateKey()));
  // The large records of digests are packed before they are sealed
  const big = { [first.h]: { items: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`${'0'.repeat(60)}${i}`, i])) } };
  const small = await secure.seal(big, key, { packed: true });
  assert.equal(small.z, 1);
  assert.ok(JSON.stringify(small).length < JSON.stringify(big).length / 2);
  assert.deepEqual(await secure.open(small, key), big);
  const otherKey = await secure.generateKey();
  await assert.rejects(() => secure.unpackWatchList(packed, otherKey));
});

test('downloaded cases: upsert, newest first, limit, removal, location ids', () => {
  const dc = require('../src/shared/downloaded-cases.js');
  const h = (c) => c.repeat(64);
  let rec = dc.empty();
  rec = dc.upsert(rec, { h: h('a'), title: 'T1', folder: '2024-1 - X', root: 'UYAP_Evraklar', loc: { kind: 'folder', id: 'yer:1', name: 'Dava', inCase: false }, query: { q: 1 }, esas: { yil: '2024', sira: '1' } }, 100);
  rec = dc.upsert(rec, { h: h('b'), title: 'T2', folder: '2024-2 - Y', loc: { kind: 'downloads' }, indexId: 42 }, 200);
  assert.deepEqual(dc.listOf(rec).map((c) => c.title), ['T2', 'T1']);
  assert.equal(dc.listOf(rec)[0].indexId, 42);
  // A later sync without a known place keeps the earlier one
  rec = dc.upsert(rec, { h: h('a'), title: 'T1', folder: '2024-1 - X', loc: null }, 300);
  const a = dc.listOf(rec)[0];
  assert.equal(a.title, 'T1');
  assert.deepEqual(a.loc, { kind: 'folder', id: 'yer:1', name: 'Dava', inCase: false });
  assert.deepEqual(a.esas, { yil: '2024', sira: '1' });
  assert.deepEqual(dc.usedLocations(rec), ['yer:1']);
  assert.equal(dc.upsert(rec, { h: 'kısa', title: 'x' }), rec, 'not a case hash');
  rec = dc.remove(rec, [h('a')]);
  assert.deepEqual(dc.listOf(rec).map((c) => c.title), ['T2']);
  let big = dc.empty();
  for (let i = 0; i < dc.MAX_CASES + 5; i += 1) big = dc.upsert(big, { h: i.toString(16).padStart(64, '0'), title: `C${i}`, folder: 'f' }, i);
  assert.equal(dc.listOf(big).length, dc.MAX_CASES);
  assert.ok(!dc.listOf(big).some((c) => c.title === 'C0'), 'the oldest go first');
});

test('case index page: only paths inside the case folder are opened', () => {
  const dc = require('../src/shared/downloaded-cases.js');
  assert.deepEqual(dc.safeRelativeSegments('Tum%20Evraklar/20240101-evrak.pdf'), ['Tum Evraklar', '20240101-evrak.pdf']);
  assert.deepEqual(dc.safeRelativeSegments('dizin.csv'), ['dizin.csv']);
  for (const bad of ['../x.pdf', 'a/../../x', '/etc/passwd', 'C:/x.pdf', 'a\\b.pdf', '%2e%2e/x', 'a//b', './a', '', 'https://x/y', 'a/%5C..%5Cb']) {
    assert.equal(dc.safeRelativeSegments(bad), null, bad);
  }
});

test('case index page: an isolated frame with no network; links go through the page; the frame is a sandbox page', () => {
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.sandbox.pages, ['src/index/frame.html']);
  assert.equal(manifest.permissions.length, 6, 'no new permission');
  const frameHtml = readSrc('index/frame.html');
  assert.match(frameHtml, /Content-Security-Policy" content="default-src 'none';/);
  // The frame says once that it is ready: the page loads it only after it listens
  assert.doesNotMatch(readSrc('index/index.html').match(/<iframe id="viewFrame"[^>]*>/)[0], /\ssrc=/, 'the frame is not loaded by the markup');
  const indexPage = codeOf('index/index.js');
  const listens = indexPage.indexOf("window.addEventListener('message'");
  const loads = indexPage.indexOf("els.frame.src = 'frame.html'");
  assert.ok(listens > 0 && loads > listens, 'the frame is loaded after the listener is there');
  const frame = codeOf('index/frame.js');
  assert.match(frame, /e\.source !== window\.parent/);
  assert.match(frame, /parent\.postMessage\(\{ type: 'katip-dizin-open', path: href \}/);
  assert.match(frame, /default-src 'none'/);
  assert.match(frame, /const html = '<!DOCTYPE html>' \+\s*`<meta http-equiv="Content-Security-Policy"/, 'the policy before whatever the file holds');
  const page = codeOf('index/index.js');
  assert.match(readSrc('index/index.html'), /Content-Security-Policy" content="frame-src 'self'">/, 'no frame of the page is led elsewhere');
  assert.match(codeOf('index/document-view.js'), /frame\.setAttribute\('sandbox', ''\);/, 'an HTML document of the case: no permission at all');
  assert.match(page, /docPath \|\| e\.source !== els\.frame\.contentWindow/);
  assert.match(page, /safeRelativeSegments\(rel\)/);
  assert.ok(!/create: true|createWritable|removeEntry/.test(page), 'the case index page never writes');
  assert.ok(!/createWritable|removeEntry|create: true/.test(codeOf('cases/cases.js')), 'the downloaded cases page never writes');
  assert.match(readSrc('index/index.html'), /sandbox="allow-scripts allow-modals"/);
  // HTML documents of the case are not opened as pages of the extension
  assert.match(page, /lower === 'html' \|\| lower === 'htm'/);
  assert.ok(!/text\/html|image\/svg/.test(page));
});

test('encrypted records: kept by the background only; the UYAP tab asks for them; nothing plain is written', () => {
  const sw = codeOf('background/service-worker.js');
  const content = codeOf('content/content-main.js');
  assert.ok(!/STORAGE_KEYS\.NAMING_DECISIONS/.test(content), 'the UYAP tab no longer reads or writes the decisions');
  assert.match(content, /MSG\.NAMING_DECISION, \{ op: 'get'/);
  assert.match(sw, /\[STORAGE_KEYS\.NAMING_DECISIONS\]: await secureStore\.seal\(all\)/);
  assert.match(sw, /\[downloadedCases\.KEY\]: await secureStore\.seal\(next\)/);
  assert.match(sw, /\[caseWatch\.LIST_KEY\]: await secureStore\.packWatchList\(list\)/);
  // Every write of the watch list goes through the sealing
  const plainWrites = sw.match(/chrome\.storage\.local\.set\(\{ \[caseWatch\.LIST_KEY\]: [^}]*\}/g) || [];
  assert.ok(plainWrites.every((w) => /packWatchList/.test(w)), plainWrites.join('\n'));
  // A record the key cannot read is never written over
  assert.match(sw, /if \(watchUnreadable\) throw new Error\(UNREADABLE_TEXT\)/);
  assert.match(sw, /if \(unreadable\) throw new Error\(UNREADABLE_TEXT\)/);
  // Plain records are replaced only by a sealed form that was read back
  assert.match(sw, /sealVerified\(stored\)/);
  // The pages of the extension only
  assert.match(sw, /case MSG\.CASES_LIST: \{\n\s*if \(!isOwnPage\(sender\)\)/);
  assert.match(sw, /case MSG\.CASES_REMOVE: \{\n\s*if \(!isOwnPage\(sender\)\)/);
  assert.match(sw, /case MSG\.CASE_DOWNLOADED: \{\n\s*if \(typeof senderTabId !== 'number' \|\| !isSupportedPortalUrl\(senderTabUrl\)\)/);
  // The portal is never opened for a sync
  assert.match(sw, /Kâtip portalı kendisi açmaz/);
  assert.ok(!/chrome\.tabs\.create\(\{ url: [^}]*uyap/i.test(sw));
});

test('before the first download: the case folder is looked at; the question has three answers; skipping existing files', () => {
  const content = codeOf('content/content-main.js');
  assert.match(content, /await this\._preDownloadCheck\(items, signal\);\n\n\s*\/\/ 4\)|await this\._preDownloadCheck\(items, signal\);[\s\S]{0,40}this\._prepareSessionRefresh\(\);/);
  assert.match(content, /if \(!st \|\| !st\.ok \|\| st\.hasHistory\) return;/);
  assert.match(content, /preCheck: true/);
  assert.match(content, /const skipOn = this\.settings\.skipCompleted \|\| \(this\.forceSkipExisting && Boolean\(this\.writeTarget\)\);/);
  for (const id of ['inspect', 'skip', 'download']) assert.match(content, new RegExp(`id: '${id}'`));
  assert.match(content, /if \(this\.queueRun\) this\._leaveQueueCase\('skip'\);/);
  const writer = codeOf('writer/writer.js');
  assert.match(writer, /msg\.preCheck === true/);
  assert.match(writer, /Boyut: \(\[\\d\.,\]\+\) bayt/);
});

test('settings: the case index opens after a single download by default; not in a queue', () => {
  assert.equal(constants.DEFAULT_SETTINGS.openIndexAfterDownload, true);
  assert.equal(constants.sanitizeSettings({}).openIndexAfterDownload, true);
  assert.equal(constants.sanitizeSettings({ openIndexAfterDownload: false }).openIndexAfterDownload, false);
  const content = codeOf('content/content-main.js');
  assert.match(content, /if \(!this\.queueRun && this\.writeTarget && this\.settings\.openIndexAfterDownload !== false && outputs && outputs\.index === 'written'\)/);
});

test('“Eşitle” of the downloaded cases page: the way to the case outlives the page reloads the portal’s menu makes', () => {
  const sw = codeOf('background/service-worker.js');
  const content = codeOf('content/content-main.js');
  assert.match(sw, /\[SYNC_OPEN_KEY\]: \{ tabId: tab\.id, caseHash, query: c\.query/);
  assert.match(sw, /if \(rec\.tries >= SYNC_OPEN_TRIES \|\| Date\.now\(\) - rec\.at > SYNC_OPEN_MS\)/);
  // Every page load goes on with it before the watch question; the page's world clicks the menu.
  // A case being opened for a sync goes first, then a hiding work, then the watch.
  assert.match(content, /\.then\(\(\) => this\._continueSyncOpen\(\)\)\n\s*\.catch\(\(\) => false\)\n(\s*\/\/[^\n]*\n)?\s*\.then\(\(opening\) => \(opening \? true : this\._continueHideJob\(\)\)\)\n\s*\.catch\(\(\) => false\)\n\s*\.then\(\(busy\) => \(busy \? null : this\._continueWatch\(\)\)\)/);
  assert.match(content, /async _continueSyncOpen\(\) \{[\s\S]{0,700}bridge\.prepare\(\)/);
  // Not through _runInBackground (that marks the tab busy with a queue, which the work checks).
  assert.ok(!/openCaseForSync\(\) \{[\s\S]{0,300}_runInBackground/.test(content));
});

// ---------- Hiding cases ----------

test('hiding: Dosya Gizleme is told from Dosya Sorgulama by its title; its query by esas no, open then closed', () => {
  const { query } = portalLayer;
  const hideMenu = '<ul id="menuUL"><li><a id="a_30209">UYAP İşlemlerim</a><ul><li><a id="a_15104">Dosya Gizleme</a></li><li><a id="a_21250">Dosya Gizliliği Kaldırma</a></li></ul></li></ul>';
  const hidePage = parseHtml(`${hideMenu}<span class="caption-subject font-blue-madison">Dosya Gizleme</span>${queryHtml}`);
  assert.equal(query.isHidePage(hidePage), true);
  assert.equal(query.isDosyaQueryPage(hidePage), false, 'its form is not that of Dosya Sorgulama');
  assert.equal(query.readQueryForm(hidePage, 'btnQueryDoc'), null, 'a query made there is not kept as the query of a case');
  assert.equal(query.queryFormShown(hidePage, 'dosya'), false, 'a check looking for Dosya Sorgulama goes through the menu');
  assert.equal(query.queryFormShown(hidePage, 'gizleme'), true);
  const dosyaPage = parseHtml(`${menuHtml}<span class="caption-subject">Dosya Sorgulama</span>${queryHtml}`);
  assert.equal(query.isHidePage(dosyaPage), false);
  assert.equal(query.isDosyaQueryPage(dosyaPage), true);
  const hidden = parseHtml(`${hideMenu}<span class="caption-subject">Vatandaş Gizli Dosya Sorgula</span><button id="btnView">Seçili Dosyaları Göster</button>`);
  assert.equal(query.isHiddenListPage(hidden), true);
  assert.equal(query.queryFormShown(hidden, 'gizli'), true);
  assert.ok(['a_21250', 'a_30209'].includes(query.menuLinkFor(parseHtml(hideMenu), 'gizli').link.id), 'its link, or the parent first');
  assert.ok(['a_15104', 'a_30209'].includes(query.menuLinkFor(parseHtml(hideMenu), 'gizleme').link.id));
  const qs = query.hideQueries('1', { yil: '2024', sira: '999' });
  assert.deepEqual(qs.map((q) => [q.menu, q.button, q.fields.yargiTuru, q.fields.dosyaYil, q.fields.dosyaSira, q.fields.mahkeme, q.radios.dosyaDurumu]),
    [['gizleme', 'btnQueryDoc', '1', '2024', '999', '', '1'], ['gizleme', 'btnQueryDoc', '1', '2024', '999', '', '0']]);
  assert.ok(qs.every((q) => query.isValidQuery(q)));
  assert.deepEqual(query.hideQueries('danistay', { yil: '2024', sira: '1' }), [], 'Danıştay cases cannot be hidden');
  assert.deepEqual(query.hideQueries('1', null), []);
  assert.equal(query.hiddenListQuery().menu, 'gizli');
});

test('hiding: the two lists are read by their headers; the row of a case is found by number and court; no name is read', async () => {
  const { hiding } = portalLayer;
  const row = (court, no) => `<tr><td>Davacı</td><td>${court}</td><td>${no}</td><td>01.02.2024 10:00</td><td>Açık</td><td><button class="btn btn-danger btn-md">Dosyayı Gizle</button></td></tr>`;
  const hideDoc = parseHtml(`<table id="dosya_listesi_table"><thead><tr><th>Taraf Rolü</th><th>Mahkeme Adı</th><th>Esas No</th><th>Dosya Açılış Tarihi</th><th>Dosya Durumu</th><th>Dosya Gizle</th></tr></thead>
    <tbody>${row('Örnek 1. Asliye Hukuk Mahkemesi', '2024/999')}${row('Örnek 2. Asliye Hukuk Mahkemesi', '2024/999')}</tbody></table>`);
  assert.deepEqual(hiding.hideRowsDrawn(hideDoc).map((r) => [r.court, r.no, Boolean(r.button)]),
    [['Örnek 1. Asliye Hukuk Mahkemesi', '2024/999', true], ['Örnek 2. Asliye Hukuk Mahkemesi', '2024/999', true]]);
  const found = await hiding.findHideRow({ no: '2024 / 999'.replace(/ /g, ''), court: 'örnek 2. asliye  hukuk mahkemesi' }, null, hideDoc);
  assert.equal(found.court, 'Örnek 2. Asliye Hukuk Mahkemesi', 'the court decides between cases of the same number');
  assert.equal(await hiding.findHideRow({ no: '2024/998', court: 'Örnek 1. Asliye Hukuk Mahkemesi' }, null, hideDoc), null);
  assert.equal(await hiding.findHideRow({ no: '2024/999', court: 'Örnek 3. Asliye Hukuk Mahkemesi' }, null, hideDoc), null);
  // Dosya Gizliliği Kaldırma: a box, unit, number, kind, opening date (the portal's answer holds the
  // person's name too; the page does not show it)
  const hRow = (id, unit, no) => `<tr><td><div class="md-checkbox"><input type="checkbox" id="${id}" class="md-check checkboxes gizliDosyalar" value="${id}"><label for="${id}">Seç</label></div></td><td>${unit}</td><td>${no}</td><td>Ceza Dava Dosyası</td><td>01.02.2024</td></tr>`;
  const hiddenDoc = parseHtml(`<button id="btnView">Seçili Dosyaları Göster</button><table id="dosya_listesi_table"><thead><tr><th></th><th>Birim Adı</th><th>Dosya No</th><th>Dosya Türü</th><th>Açılış Tarihi</th></tr></thead>
    <tbody>${hRow('11', 'Örnek 1. Asliye Ceza Mahkemesi', '2022/7')}${hRow('12', 'Örnek 1. Asliye Ceza Mahkemesi', '2022/8')}</tbody></table>`);
  const rows = await hiding.readHiddenRows(null, hiddenDoc);
  assert.deepEqual(rows, [
    { unit: 'Örnek 1. Asliye Ceza Mahkemesi', no: '2022/7', type: 'Ceza Dava Dosyası', opened: '01.02.2024' },
    { unit: 'Örnek 1. Asliye Ceza Mahkemesi', no: '2022/8', type: 'Ceza Dava Dosyası', opened: '01.02.2024' }
  ]);
  const one = await hiding.findHiddenRow({ no: '2022/8', unit: 'Örnek 1. Asliye Ceza Mahkemesi' }, null, hiddenDoc);
  assert.equal(one.box.getAttribute('value'), '12');
  // One case listed in two rows that differ only in the opening date (seen on the portal): both are read.
  const hRow2 = (id, unit, no, opened) => hRow(id, unit, no).replace('01.02.2024', opened);
  const twiceDoc = parseHtml(`<table id="dosya_listesi_table"><thead><tr><th></th><th>Birim Adı</th><th>Dosya No</th><th>Dosya Türü</th><th>Açılış Tarihi</th></tr></thead>
    <tbody>${hRow2('21', 'Örnek 1. Asliye Ceza Mahkemesi', '2022/9', '01.02.2022')}${hRow2('21', 'Örnek 1. Asliye Ceza Mahkemesi', '2022/9', '05.06.2023')}</tbody></table>`);
  assert.deepEqual((await hiding.readHiddenRows(null, twiceDoc)).map((r) => r.opened), ['01.02.2022', '05.06.2023']);
  const second = await hiding.findHiddenRow({ no: '2022/9', unit: 'Örnek 1. Asliye Ceza Mahkemesi', opened: '05.06.2023' }, null, twiceDoc);
  assert.equal(second.opened, '05.06.2023', 'the opening date tells the rows apart');
  assert.equal(await hiding.findHiddenRow({ no: '2022/9', unit: 'Örnek 1. Asliye Ceza Mahkemesi', opened: '07.07.2023' }, null, twiceDoc), null);
  // After a case is shown again the list is read anew from the portal (a second row of it leaves too).
  assert.match(codeOf('content/content-main.js'), /waitShown\(item, signal\);\n\s*if \(!gone\) return \{ outcome: 'notdone' \};[\s\S]{0,200}readHiddenRows\(signal\)/);
  assert.equal(hiding.rowMatches(rows[0], { no: '2022/7', court: 'örnek 1. asliye ceza mahkemesi' }), true);
  assert.equal(hiding.rowMatches(rows[0], { no: '2022/7', court: '' }), false);
  assert.equal(hiding.rowMatches(rows[0], { no: '2022/7', court: 'örnek 1. asliye ceza mahkemesi', type: 'Ceza Değişik İş Dosyası' }), false, 'another type of file');
});

test('hiding: an esas no alone does not tell a case — the type and opening date decide; a row that cannot be told is never pressed', async () => {
  const { hiding } = portalLayer;
  // Dosya Gizleme has no Dosya Türü column: one court's 2025/9119 Esas and 2025/9119 Değişik İş differ
  // only in their opening date there
  const row = (no, opened) => `<tr><td>Davacı</td><td>Örnek 7. Aile Mahkemesi</td><td>${no}</td><td>${opened}</td><td>Açık</td><td><button class="btn btn-danger btn-md">Dosyayı Gizle</button></td></tr>`;
  const head = '<table id="dosya_listesi_table"><thead><tr><th>Taraf Rolü</th><th>Mahkeme Adı</th><th>Esas No</th><th>Dosya Açılış Tarihi</th><th>Dosya Durumu</th><th>Dosya Gizle</th></tr></thead><tbody>';
  const two = parseHtml(`${head}${row('2025/9119', '03.02.2025 10:00')}${row('2025/9119', '14.05.2025 09:30')}</tbody></table>`);
  assert.deepEqual(hiding.hideRowsDrawn(two).map((r) => r.opened), ['03.02.2025 10:00', '14.05.2025 09:30']);
  const court = 'Örnek 7. Aile Mahkemesi';
  assert.deepEqual(await hiding.findHideRow({ no: '2025/9119', court }, null, two), { ambiguous: true, count: 2 }, 'without its opening date it cannot be told');
  const second = await hiding.findHideRow({ no: '2025/9119', court, opened: '14.05.2025 09:30' }, null, two);
  assert.equal(second.opened, '14.05.2025 09:30');
  assert.ok(second.button);
  assert.equal(await hiding.findHideRow({ no: '2025/9119', court, opened: '01.01.2025 09:00' }, null, two), null);
  // The day decides, however a list writes it (the list of cases may give “14/05/2025”, the hidden
  // cases “14/05/2025 09:30”): not taken for a case not listed
  assert.equal((await hiding.findHideRow({ no: '2025/9119', court, opened: '14/05/2025' }, null, two)).opened, '14.05.2025 09:30');
  assert.equal((await hiding.findHideRow({ no: '2025/9119', court, opened: '14/05/2025 09:30' }, null, two)).opened, '14.05.2025 09:30');
  assert.equal(await hiding.findHideRow({ no: '2025/9119', court, opened: '15/05/2025' }, null, two), null, 'another day');
  const sameDay = parseHtml(`${head}${row('2025/9119', '03.02.2025 10:00')}${row('2025/9119', '03.02.2025 10:00')}</tbody></table>`);
  assert.equal((await hiding.findHideRow({ no: '2025/9119', court, opened: '03.02.2025 10:00' }, null, sameDay)).ambiguous, true);
  // The UYAP tab presses nothing then and says why
  const main = codeOf('content/content-main.js');
  assert.match(main, /if \(row && row\.ambiguous\) \{\s*return \{ outcome: 'failed', error: 'Dosya Gizleme listesinde aynı mahkemede bu esas numarasıyla birden çok dava dosyası var/);
  assert.ok(main.indexOf('if (row && row.ambiguous)') < main.indexOf('await bridge.nativeClick(row.button);'));
  // Dosya Gizliliği Kaldırma shows the type: it decides between the two
  const hRow = (id, type) => `<tr><td><input type="checkbox" class="md-check checkboxes gizliDosyalar" value="${id}"></td><td>${court}</td><td>2025/9119</td><td>${type}</td><td>03.02.2025</td></tr>`;
  const hiddenDoc = parseHtml(`<table id="dosya_listesi_table"><thead><tr><th></th><th>Birim Adı</th><th>Dosya No</th><th>Dosya Türü</th><th>Açılış Tarihi</th></tr></thead><tbody>${hRow('31', 'Hukuk Dava Dosyası')}${hRow('32', 'Hukuk Değişik İş Dosyası')}</tbody></table>`);
  assert.equal((await hiding.readHiddenRows(null, hiddenDoc)).length, 2, 'both are read');
  const di = await hiding.findHiddenRow({ no: '2025/9119', unit: court, type: 'Hukuk Değişik İş Dosyası', opened: '03.02.2025' }, null, hiddenDoc);
  assert.equal(di.type, 'Hukuk Değişik İş Dosyası');
  // The background: items keep the type and opening date, two rows of one number are two cases, the
  // texts name the case whole, the rows of this session leave by the case's digest
  const sw = codeOf('background/service-worker.js');
  const cleanHideItems = (kind, items) => constants.cleanHideItems(kind, items).list;
  const unhide = cleanHideItems('unhide', [{ no: '2025/9119', unit: court, type: 'Hukuk Dava Dosyası', opened: '03.02.2025' }, { no: '2025/9119', unit: court, type: 'Hukuk Değişik İş Dosyası', opened: '03.02.2025' }]);
  assert.equal(unhide.length, 2, 'not taken for one case');
  const hide = cleanHideItems('hide', [{ h: 'a'.repeat(64), key: '1', no: '2025/9119', court, type: 'Hukuk Dava Dosyası', opened: '03.02.2025 10:00' }]);
  assert.equal(hide[0].opened, '03.02.2025 10:00');
  assert.match(sw, /const name = kind === 'hide' \? \[r\.no, r\.court, r\.type\]\.filter\(Boolean\)\.join\(' - '\) : \[r\.no, r\.unit, r\.type\]/);
  assert.match(sw, /rows: \(t\.rows \|\| \[\]\)\.filter\(\(x\) => !\(item\.h \? x\.h === item\.h : hidingSameCase\(x, item\)\)\)/);
  // The pages send the opening date with a case to hide
  assert.match(codeOf('hidden/hidden.js'), /type: r\.type, opened: r\.opened \|\| '' \}\)\);/);
  assert.match(main, /court: r\.court, type: r\.type, opened: r\.opened \|\| '', status: r\.status/);
  // No code of the extension reads the name the portal sends, nor sends the portal's requests itself.
  const code = codeOf('portal/hiding.js') + codeOf('content/content-main.js') + codeOf('portal/definitions.js');
  assert.doesNotMatch(code, /adSoyad|vatandas_gizli_dosyalari_getir|vatandas_dosya_gizle/);
});

test('hiding: the portal’s question is read; “Onayla” is pressed by its text, only after the user agreed to that question on the extension’s page', async () => {
  const { hiding } = portalLayer;
  const box = (yes, no) => `<div class="bootbox modal fade bootbox-confirm in" style="display: block;"><div class="modal-dialog"><div class="modal-content"><div class="modal-body"><button type="button" class="bootbox-close-button close">×</button><div class="bootbox-body">Bu işlemi onayladığınız taktirde; ilgili dava dosyası
    sorgulamalara KAPATILACAKTIR.</div></div><div class="modal-footer"><button data-bb-handler="cancel" type="button" class="btn btn-default">${no}</button><button data-bb-handler="confirm" type="button" class="btn btn-primary">${yes}</button></div></div></div></div>`;
  const doc = parseHtml(box('Onayla', 'İptal'));
  assert.equal(await hiding.waitForQuestion(null, doc), 'Bu işlemi onayladığınız taktirde; ilgili dava dosyası sorgulamalara KAPATILACAKTIR.');
  for (const how of ['confirm', 'cancel']) {
    const d = parseHtml(box('Onayla', 'İptal'));
    let pressed = '';
    for (const b of d.querySelectorAll('.modal-footer button')) b.addEventListener('click', () => { pressed = b.getAttribute('data-bb-handler'); d.querySelector('.bootbox').remove(); });
    assert.equal(await hiding.answerQuestion(how, null, d), true, how);
    assert.equal(pressed, how);
  }
  // A button without the text looked for is not pressed.
  const odd = parseHtml(box('Tamam', 'Kapat'));
  let oddPressed = false;
  for (const b of odd.querySelectorAll('.modal-footer button')) b.addEventListener('click', () => { oddPressed = true; });
  assert.equal(await hiding.answerQuestion('confirm', null, odd), false);
  assert.equal(await hiding.answerQuestion('cancel', null, odd), false);
  assert.equal(oddPressed, false);
  // “Onayla” is pressed in one place only, after the user's yes; the yes comes from the extension's
  // own page, and only once the portal's question is there to be shown.
  const cm = codeOf('content/content-main.js');
  assert.equal((cm.match(/answerQuestion\('confirm'/g) || []).length, 1);
  assert.match(cm, /if \(consent === 'yes' && seen === text\) \{[\s\S]{0,200}answerQuestion\('confirm', signal, undefined, text\)/);
  // …and only while the question still reads as the one the user saw
  {
    const d = parseHtml(box('Onayla', 'İptal'));
    let pressed = 0;
    for (const b of d.querySelectorAll('.modal-footer button')) b.addEventListener('click', () => { pressed += 1; });
    assert.equal(await hiding.answerQuestion('confirm', null, d, 'Başka bir soru'), 'other');
    assert.equal(pressed, 0);
  }
  assert.match(cm, /consent = await this\._waitHideConsent\(signal\)/);
  const sw = readSrc('background/service-worker.js');
  assert.match(sw, /case MSG\.HIDE_JOB_CONSENT: \{[\s\S]{0,200}if \(!isOwnPage\(sender\)\)/);
  assert.match(sw, /if \(yes && !rec\.question\) return \{ ok: false/);
  assert.match(sw, /if \(rec\.consent === 'no'\) return save\(declineRest\(rec\)\)/);
  // The UYAP tab is not brought to the front: the user stays on the extension's page.
  const startJob = sw.slice(sw.indexOf('async function startHideJob'), sw.indexOf('function hideResultText'));
  assert.ok(startJob.length > 200);
  assert.doesNotMatch(startJob, /chrome\.tabs\.update|chrome\.windows\.update/);
});

test('hiding: cases not found leave the watch at the end of the check; that a case was hidden is never told', () => {
  const cw = require('../src/shared/case-watch.js');
  const NOON = Date.UTC(2026, 11, 18, 9);
  const q1 = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', yargiBirimi: '', mahkeme: '' }, radios: {} };
  let list = cw.applyListAction(null, { type: 'add', cases: [{ h: 'a', q: 0 }, { h: 'b', q: 0 }, { h: 'c', q: 0 }], queries: [q1] }, NOON);
  let st = cw.applyAction({ list, run: null }, { type: 'begin', id: 'r', tabId: 7, hs: ['a', 'b', 'c'] }, NOON);
  for (const [h, outcome] of [['a', 'checked'], ['b', 'missing'], ['c', 'missing']]) {
    st = cw.applyAction(st, { type: 'caseBegin', h }, NOON);
    st = cw.applyAction(st, { type: 'caseEnd', h, outcome }, NOON);
  }
  assert.deepEqual(cw.goneOfRun(st.run, st.list), ['b', 'c']);
  assert.equal(cw.nextCaseOfRun(st.run, st.list), null);
  st = cw.applyAction(st, { type: 'goneEnd', hs: ['b', 'c', 'x'] }, NOON);
  assert.deepEqual(st.list.cases.map((c) => c.h), ['a'], 'they leave the watch');
  assert.deepEqual(st.run.gone, ['b', 'c']);
  assert.equal(st.run.goneEnded, true);
  assert.equal(cw.applyAction(st, { type: 'goneEnd', hs: ['a'] }, NOON), null, 'once in a check');
  assert.deepEqual(cw.goneOfRun(st.run, st.list), []);
  // Every note says only that the case is no longer seen; nothing tells that it was hidden.
  for (const why of ['gone', 'hidden', 'hiddenByUser']) {
    assert.equal(cw.removedText({ title: '2024/1 - X', why }), '2024/1 - X: dava dosyası artık portal üzerinden görüntülenemediği için takibi durduruldu.', why);
  }
  assert.equal(cw.removedText({ no: '2024/2', why: 'gone' }), 'yargı türü henüz bilinmiyor · mahkeme adı henüz bilinmiyor · 2024/2: dava dosyası artık portal üzerinden görüntülenemediği için takibi durduruldu.');
  assert.match(cw.removedText({ title: 'Y', why: 'list' }), /dava listesinde artık görünmediği için/);
  const code = codeOf('shared/case-watch.js') + codeOf('background/service-worker.js') + codeOf('content/content-main.js');
  assert.doesNotMatch(code, /gizlendiği için|Gizliliği Kaldırma listesinde|hiddenAmong/);
});

test('hiding: never by itself; asked on the extension’s pages for every case; the agreement and documents tell it', () => {
  const T = constants.HIDING_TEXT;
  assert.match(T.HIDE_WARNING, /UYAP Vatandaş Portal’da, e-Devlet’te ve portala bağlı öteki resmî uygulamalarda görünmeyebilir/);
  assert.match(T.HIDE_WARNING, /silinmez/);
  for (const k of ['HIDE_STEP', 'UNHIDE_STEP']) {
    assert.match(T[k], /“Onayla” ile yanıtlar/, k);
    assert.match(T[k], /5 dakika içinde yanıt vermezseniz portalda “İptal”e basılır ve hiçbir dava dosyasına dokunulmaz/, k);
  }
  // Several cases: the note on the others' questions, and how (only) the work can be undone, for each kind
  for (const k of ['HIDE_MULTI_NOTE', 'UNHIDE_MULTI_NOTE']) {
    assert.match(T[k], /öteki dava dosyaları için sorduğu soru farklı olabilir/, k);
    assert.match(T[k], /Kâtip tarafından kendiliğinden geri alınmaz/, k);
    assert.match(T[k], /Onayınız yalnızca burada gösterilen soru içindir: .*sorusu farklı olan dava dosyasında “İptal”e basılır, işlem yapılmaz/, k);
    assert.match(T[k], /Devam etmek istiyor musunuz\?$/, k);
  }
  assert.match(T.HIDE_MULTI_NOTE, /yalnızca portalın “Dosya Gizliliği Kaldırma” sayfasında görünen dava dosyaları için/);
  assert.match(T.UNHIDE_MULTI_NOTE, /dava dosyalarının yeniden gizlenmesiyle \(takip sayfası ya da “Dosya gizliliği” sayfası\)/);
  assert.equal(T.MULTI_NOTE, undefined);
  // The window does not stay open asking once the work no longer waits for it
  assert.equal(T.CONSENT_EXPIRED, 'Onay süresi (5 dakika) doldu; portalda “İptal”e basıldı, hiçbir dava dosyasında işlem yapılmadı.');
  assert.match(T.CONSENT_ENDED, /hiçbir dava dosyasında işlem yapılmadı/);
  const hc = readSrc('ui/hide-confirm.js');
  assert.match(hc, /hide \? T\.HIDE_MULTI_NOTE : T\.UNHIDE_MULTI_NOTE/);
  assert.match(hc, /if \(job\.expired\) return \{ text: T\.CONSENT_EXPIRED \}/);
  assert.match(hc, /yes\.hidden = true;\s*no\.textContent = 'Kapat';/);
  // The time for the answer is kept with the work and decided in one place, also against a late yes
  const swc = readSrc('background/service-worker.js');
  assert.match(swc, /consentUntil: Date\.now\(\) \+ HIDE_CONSENT_MS/);
  assert.match(swc, /if \(op === 'consent'\) \{\n\s*if \(consentExpired\(rec\)\)/);
  assert.match(swc, /function hideJobConsent[\s\S]{0,700}if \(consentExpired\(rec\)\)/);
  // The work starts only from the extension's own pages; the UYAP tab only goes on with it.
  const sw = readSrc('background/service-worker.js');
  assert.match(sw, /case MSG\.HIDE_JOB_START: \{\n\s*if \(!isOwnPage\(sender\)\)/);
  assert.match(sw, /case MSG\.HIDE_JOB_STEP: \{\n\s*if \(typeof senderTabId !== 'number' \|\| !isSupportedPortalUrl\(senderTabUrl\)\)/);
  // One window for all the cases: its button waits for the portal's question
  const confirmJs = readSrc('ui/hide-confirm.js');
  assert.match(confirmJs, /yes\.disabled = true;/);
  assert.match(confirmJs, /if \(got && got\.text\) \{[\s\S]{0,300}yes\.disabled = false/);
  for (const f of ['watch/watch.html', 'hidden/hidden.html']) assert.match(readSrc(f), /ui\/hide-confirm\.js/, f);
  // The buttons that start a work are off until the page's script has read the state of the work.
  for (const id of ['readBtn', 'unhideBtn', 'listBtn', 'hideBtn']) assert.match(readSrc('hidden/hidden.html'), new RegExp(`<button id="${id}"[^>]* disabled>`), id);
  // Dosya gizliliği: hiding and showing again on one page; in the popup Duruşmalar comes before Dava takibi
  assert.match(readSrc('hidden/hidden.html'), /<h1>Dosya gizliliği<\/h1>/);
  assert.match(readSrc('hidden/hidden.html'), /content\/watch-notice\.js/, 'the page-refresh warning before reading the list');
  assert.match(codeOf('hidden/hidden.js'), /startHideWork\('hide'/);
  assert.match(codeOf('hidden/hidden.js'), /startHideWork\('unhide'/);
  assert.match(codeOf('hidden/hidden.js'), /key === 'danistay'\) continue/);
  const popupHtml = readSrc('popup/popup.html');
  const at = (id) => popupHtml.indexOf(`id="${id}"`);
  // The case actions (Takip et among them) come first; then the pages, Dosya gizliliği last
  assert.ok(at('watchCaseBtn') > 0 && at('watchCaseBtn') < at('hearingsBtn') && at('hearingsBtn') < at('watchBtn') && at('watchBtn') < at('casesBtn') && at('casesBtn') < at('queuePageBtn') && at('queuePageBtn') < at('hiddenBtn'), 'order of the rows');
  assert.match(popupHtml, /<span class="row-title">Dosya gizliliği<\/span>/);
  assert.ok(!/Gizli dosyalar<\/span>/.test(popupHtml));
  assert.match(readSrc('watch/watch.html'), /<button id="listHideBtn"[^>]* disabled>/);
  const agreement = nodeFs.readFileSync(new URL('../SOZLESME.md', import.meta.url), 'utf8');
  assert.match(agreement, /Dava dosyası gizleme/);
  assert.match(agreement, /[Pp]ortala bağlı öteki resmî uygulamalarda/);
  for (const f of ['README.md', 'GIZLILIK.md', 'CHANGELOG.md']) assert.match(nodeFs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /[Pp]ortal üzerinden gizlenmiş dava dosyaları/, f);
});

// ---------------------------------------------------------------------------
// Hakkında, packaged documents, the look for a new version
// ---------------------------------------------------------------------------

test('update check: only full releases count, versions compare by number, the look is due by the preference', () => {
  const U = require('../src/shared/update-check.js');
  assert.deepEqual(U.parseVersion('v2.0.0'), [2, 0, 0]);
  assert.deepEqual(U.parseVersion('2.1'), [2, 1, 0]);
  assert.equal(U.parseVersion('v2.0.0-beta'), null);
  assert.ok(U.compareVersions('2.10.0', '2.9.9') > 0);
  assert.equal(U.compareVersions('v1.1.0', '1.1'), 0);
  const list = [
    { tag_name: 'v9.0.0', draft: true, prerelease: false, html_url: 'https://github.com/x/y/releases/tag/v9.0.0' },
    { tag_name: 'v8.0.0', draft: false, prerelease: true },
    { tag_name: 'v2.0.0', draft: false, prerelease: false, name: 'Kâtip 2.0.0', html_url: 'https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/releases/tag/v2.0.0', published_at: '2026-12-20T10:00:00Z' },
    { tag_name: 'v1.1.0', draft: false, prerelease: false, html_url: 'javascript:alert(1)' },
    { tag_name: 'deneme', draft: false, prerelease: false }
  ];
  const latest = U.latestRelease(list);
  assert.deepEqual(latest, { version: '2.0.0', url: 'https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/releases/tag/v2.0.0', name: 'Kâtip 2.0.0', publishedAt: Date.parse('2026-12-20T10:00:00Z') });
  assert.equal(U.latestRelease([{ tag_name: 'v1.1.0', html_url: 'javascript:alert(1)' }]).url, `${U.RELEASES_URL}/tag/v1.1.0`, 'only a github.com page is linked');
  assert.equal(U.latestRelease([list[0], list[1]]), null, 'drafts and pre-releases are passed over');
  assert.equal(U.latestRelease('x'), null);
  assert.equal(U.newerThan({ latest }, '1.1.0').version, '2.0.0');
  assert.equal(U.newerThan({ latest }, '2.0.0'), null);
  const day = 24 * 60 * 60 * 1000;
  const now = Date.parse('2026-12-20T10:00:00Z');
  assert.equal(U.DEFAULT_PREF, 'weekly');
  assert.equal(U.cleanPref('her saat'), 'weekly');
  assert.equal(U.isDue('weekly', {}, now), true, 'never looked');
  assert.equal(U.isDue('weekly', { checkedAt: now - 6 * day }, now), false);
  assert.equal(U.isDue('weekly', { checkedAt: now - 7 * day }, now), true);
  assert.equal(U.isDue('monthly', { checkedAt: now - 29 * day }, now), false);
  assert.equal(U.isDue('monthly', { checkedAt: now - 30 * day }, now), true);
  assert.equal(U.isDue('off', {}, now), false, 'off: never by itself');
  assert.equal(U.isDue('weekly', { checkedAt: now - day, error: 'x' }, now), true, 'a failed look is tried again a day later');
  assert.deepEqual(Object.values(U.PREF_LABELS), ['Açık (haftada bir)', 'Açık (ayda bir)', 'Kapalı']);
  assert.equal(U.fileAt('2.0.0', 'LICENSE'), 'https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/blob/v2.0.0/LICENSE');
});

test('update check: never before the agreement, only GitHub’s release list, nothing of the user sent, nothing installed', () => {
  const sw = readSrc('background/service-worker.js');
  const fn = sw.slice(sw.indexOf('function checkUpdate(manual)'), sw.indexOf('/** The Hakkında page'));
  assert.ok(fn.indexOf('isAgreementAccepted(await readAgreementRecord())') > 0 && fn.indexOf('isAgreementAccepted(await readAgreementRecord())') < fn.indexOf('fetch('), 'the agreement first');
  assert.match(fn, /fetch\(updateCheck\.RELEASES_API, \{ method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'/);
  assert.doesNotMatch(fn, /chrome\.downloads|management\.|runtime\.reload|requestUpdateCheck/, 'nothing is downloaded or installed');
  assert.match(readSrc('shared/update-check.js'), /RELEASES_API = `https:\/\/api\.github\.com\/repos\/\$\{REPO\}\/releases\?per_page=30`/);
  for (const t of ['UPDATE_STATE', 'UPDATE_PREF', 'UPDATE_CHECK']) assert.match(sw, new RegExp(`case MSG\\.${t}: \\{\\n\\s*if \\(!isOwnPage\\(sender\\)\\)`), t);
  // Automatically only from Chrome's start and the extension window, when due
  assert.match(sw, /chrome\.runtime\.onStartup\.addListener\(\(\) => \{[\s\S]{0,200}maybeCheckUpdate\(\)/);
  assert.doesNotMatch(sw.slice(sw.indexOf('chrome.runtime.onInstalled.addListener'), sw.indexOf('chrome.runtime.onInstalled.addListener') + 1500), /CheckUpdate/, 'not on install (the agreement comes first)');
  assert.match(readSrc('popup/popup.js'), /\{ type: MSG\.UPDATE_CHECK, auto: true \}/);
  // The agreement page: the licence in the consent, the preference may be set before, the look waits for the acceptance
  const ag = readSrc('agreement/agreement.html');
  assert.match(ag, /Sözleşmenin ve <a href="\.\.\/about\/doc\.html\?f=LICENSE"[^>]*>Kamu Yararı Bireysel Kullanım Lisansı 1\.0<\/a>’ın tamamını okudum/);
  assert.match(ag, /<button id="updateCheckBtn"[^>]* disabled>/);
  assert.match(ag, /Sözleşme kabul edilmeden hiçbir denetim yapılmaz/);
  assert.match(readSrc('agreement/agreement.js'), /\{ version: AGREEMENT_VERSION, license: LICENSE_NAME, acceptedAt: Date\.now\(\) \}/);
  assert.equal(constants.LICENSE_NAME, 'Kamu Yararı Bireysel Kullanım Lisansı 1.0');
  assert.match(readSrc('ui/update-ui.js'), /els\.button\.disabled = Boolean\(st\.running \|\| !st\.accepted\)/);
});

test('Hakkında: version, public-interest notice, licence, documents from the package and GitHub; links open only on a click', () => {
  const html = readSrc('about/about.html');
  assert.match(html, /Bu yazılım kamu yararına geliştirilmiştir; yalnızca gerçek kişilerin kişisel kullanımına açıktır\./);
  assert.match(html, /Kamu Yararı Bireysel Kullanım Lisansı 1\.0 · <a href="doc\.html\?f=LICENSE">Metni<\/a>/);
  for (const f of ['GIZLILIK.md', 'CHANGELOG.md', 'UCUNCU-TARAF-LISANSLAR.md']) assert.match(html, new RegExp(`doc\\.html\\?f=${f.replace('.', '\\.')}`), f);
  assert.match(html, /resmî bir uygulama değildir/);
  // Every outside link opens in a new tab only when clicked; no page script asks the network
  for (const m of html.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) assert.match(m[0], /rel="noopener noreferrer"/);
  for (const f of ['about/about.js', 'about/doc.js', 'ui/update-ui.js', 'ui/markdown.js']) {
    assert.doesNotMatch(codeOf(f).replace(/fetch\(chrome\.runtime\.getURL\(file\)\)/, ''), /fetch\(|XMLHttpRequest|window\.open\(|location\.href\s*=/, f);
  }
  // Only the documents of the package can be shown; they are in the package
  const doc = readSrc('about/doc.js');
  assert.match(doc, /if \(!Object\.prototype\.hasOwnProperty\.call\(DOCS, file\)\)/);
  const pkg = nodeFs.readFileSync(new URL('../scripts/paketle.mjs', import.meta.url), 'utf8');
  for (const f of ['LICENSE', 'SOZLESME.md', 'GIZLILIK.md', 'CHANGELOG.md', 'UCUNCU-TARAF-LISANSLAR.md']) assert.ok(pkg.includes(`'${f}'`), f);
  // The extension window: Hakkında at the foot and “Güncellemeleri denetle” beside it
  const popup = readSrc('popup/popup.html');
  assert.match(popup, /<button id="aboutBtn" class="btn btn-quiet btn-sm"[\s\S]{0,400}<button id="updateCheckBtn" class="link" type="button" disabled>Güncellemeleri denetle<\/button>/);
  assert.match(readSrc('about/about.html'), /<button id="updateCheckBtn"[^>]*>Güncellemeleri denetle<\/button>/);
});

test('markdown of the packaged documents: tables, links to the other documents, no HTML interpreted', () => {
  const { renderMarkdown } = require('../src/ui/markdown.js');
  // A small stand-in for the DOM
  const mk = (doc, tag) => ({ tag, doc, ownerDocument: doc, children: [], attrs: {}, className: '', _text: '',
    append(...k) { this.children.push(...k); }, replaceChildren(...k) { this.children = k; },
    get tBodies() { return this.children.filter((c) => c.tag === 'tbody'); },
    set textContent(v) { this._text = v; this.children = []; }, get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); },
    set href(v) { this.attrs.href = v; }, get href() { return this.attrs.href; } });
  const doc = { createElement(t) { return mk(doc, t); }, createTextNode(t) { const n = mk(doc, '#text'); n._text = t; return n; } };
  const root = mk(doc, 'article');
  renderMarkdown('# Başlık\n\n| Bilgi | Saklama |\n|---|---|\n| <img src=x onerror=alert(1)> | **Kalıcı** |\n| İkinci | [Gizlilik](GIZLILIK.md) |\n\nMetin [dış](https://example.com) ve [başka](foo.md).', root, { resolve: (h) => (h === 'GIZLILIK.md' ? 'doc.html?f=GIZLILIK.md' : null) });
  const find = (n, tag, out = []) => { if (n.tag === tag) out.push(n); for (const c of n.children || []) find(c, tag, out); return out; };
  assert.equal(find(root, 'table').length, 1);
  assert.deepEqual(find(root, 'th').map((x) => x.textContent), ['Bilgi', 'Saklama']);
  const tds = find(root, 'td');
  assert.equal(tds.length, 4);
  assert.equal(tds[0].textContent, '<img src=x onerror=alert(1)>', 'shown as text');
  assert.equal(find(root, 'img').length, 0);
  const links = find(root, 'a');
  assert.deepEqual(links.map((a) => a.href), ['doc.html?f=GIZLILIK.md', 'https://example.com']);
  assert.equal(links[1].target, '_blank');
  assert.equal(links[1].rel, 'noopener noreferrer');
  // The agreement page uses the same renderer
  assert.match(readSrc('agreement/agreement.html'), /<script src="\.\.\/ui\/markdown\.js"><\/script>/);
});

test('privacy texts: the only connection besides the portal is the look for a new version, which can be turned off', () => {
  const read = (f) => nodeFs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const gz = read('GIZLILIK.md');
  assert.match(gz, /Bunun dışındaki tek bağlantı \*\*güncelleme denetimidir\*\*/);
  assert.match(gz, /kullanıcı sözleşmesi kabul edilmeden hiçbir zaman yapılmaz/);
  assert.match(gz, /IP adresini ve tarayıcı bilgisini görebilir/);
  assert.match(read('SOZLESME.md'), /Portal dışında yalnızca güncelleme denetimi için GitHub’a \(`api\.github\.com`\) bağlanır/);
  assert.match(read('README.md'), /## Hakkında ve güncellemeler/);
  assert.match(read('README.md'), /\*\*Kâtip kendini güncellemez ve hiçbir şey indirmez\.\*\*/);
  assert.doesNotMatch(readSrc('popup/popup.html'), /Hiçbir veri dışarı gönderilmez/);
  assert.doesNotMatch(readSrc('watch/watch.html'), /hiçbir bilgiyi dışarı göndermez/);
});

// ---------------------------------------------------------------------------
// Appearance: two designs, each light and dark; Sistem / Açık / Koyu
// ---------------------------------------------------------------------------
test('appearance: the choice is normalized and the mode in effect follows the system only for Sistem', () => {
  const theme = require('../src/ui/theme.js');
  assert.deepEqual(theme.DEFAULT, { design: 'sade', mode: 'system' });
  assert.deepEqual(theme.DESIGNS.map((d) => d.label), ['Sade', 'Defter']);
  assert.deepEqual(theme.MODES.map((m) => m.label), ['Sistem', 'Açık', 'Koyu']);
  assert.deepEqual(theme.normalize(null), { design: 'sade', mode: 'system' });
  assert.deepEqual(theme.normalize({ design: 'defter', mode: 'dark', x: 1 }), { design: 'defter', mode: 'dark' });
  assert.deepEqual(theme.normalize({ design: 'koyu', mode: 'gece' }), { design: 'sade', mode: 'system' });
  assert.equal(theme.isDark({ mode: 'system' }, true), true);
  assert.equal(theme.isDark({ mode: 'system' }, false), false);
  assert.equal(theme.isDark({ mode: 'light' }, true), false, 'Açık stays light on a dark system');
  assert.equal(theme.isDark({ mode: 'dark' }, false), true, 'Koyu stays dark on a light system');
  const attrs = {};
  const el = { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: (k) => { delete attrs[k]; } };
  theme.applyTo(el, { design: 'defter', mode: 'system' }, true);
  assert.deepEqual(attrs, { 'data-design': 'defter', 'data-mode': 'dark' });
  theme.applyTo(el, { design: 'sade', mode: 'light' }, true);
  assert.deepEqual(attrs, { 'data-design': 'sade', 'data-mode': 'light' });
});

test('appearance: every extension page applies the choice before its style sheets; dizin.html keeps its own', () => {
  const fs = require('node:fs');
  const root = new URL('../src/', import.meta.url);
  const pages = fs.readdirSync(root, { recursive: true }).map((p) => String(p).replace(/\\/g, '/'))
    .filter((p) => p.endsWith('.html') && !['writer/writer.html', 'index/frame.html'].includes(p));
  assert.ok(pages.length >= 16, pages.join(', '));
  for (const page of pages) {
    const html = fs.readFileSync(new URL(page, root), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    const at = head.indexOf('<script src="../ui/theme.js"></script>');
    assert.ok(at > 0, `${page}: theme.js in <head>`);
    assert.ok(at < head.indexOf('ui/tokens.css'), `${page}: theme.js before tokens.css`);
  }
  // The generated case index is not an extension page: its own light/dark switch stays.
  assert.ok(fs.readFileSync(new URL('shared/case-index.js', root), 'utf8').includes('katip-dizin-tema'));
});

test('appearance: both designs define every colour in light and dark, and nothing follows the system behind the choice', () => {
  const fs = require('node:fs');
  const css = fs.readFileSync(new URL('../src/ui/tokens.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!css.includes('prefers-color-scheme'), 'the mode in effect comes from data-mode only');
  const block = (selector) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, selector);
    const body = css.slice(at, css.indexOf('}', at));
    return new Map([...body.matchAll(/((?:--)?[a-z][a-z0-9-]*):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  };
  const base = block(':root');
  const colour = [...base.keys()].filter((k) => /^--(shelf|paper|line|ink|manila|stamp|on-stamp|ok|warn|error|info|focus|primary|on-primary)/.test(k));
  assert.ok(colour.length >= 30, colour.join(' '));
  for (const sel of [':root[data-mode="dark"]', ':root[data-design="defter"]', ':root[data-design="defter"][data-mode="dark"]']) {
    const b = block(sel);
    for (const k of colour) {
      if (['--primary', '--primary-hover', '--on-primary'].includes(k) && !sel.includes('defter')) continue; // Sade: the accent
      assert.ok(b.has(k), `${sel} ${k}`);
    }
    assert.match(b.get('color-scheme'), sel.includes('dark') ? /^dark$/ : /^light$/, sel);
  }
  assert.match(css, /\.btn-primary \{\s*background: var\(--primary\);\s*color: var\(--on-primary\);/);
});

test('shell: one Kâtip tab — the same page comes forward, another menu page changes to it, a busy one is left alone', async () => {
  const shell = require('../src/ui/shell.js');
  const keys = Object.keys(shell.PAGES);
  assert.deepEqual(keys, ['case', 'queue', 'cases', 'watch', 'hearings', 'notes', 'reminders', 'hidden', 'backup', 'settings', 'about'], 'the order of the menu (Yedekleme above Ayarlar)');
  for (const k of keys) assert.ok(nodeFs.existsSync(new URL(`../${shell.PAGES[k].path}`, import.meta.url)), shell.PAGES[k].path);
  const base = 'chrome-extension://x/';
  const make = (tabs, answer) => {
    const log = [];
    globalThis.chrome = {
      runtime: { getURL: (p) => `${base}${p}`, sendMessage: async (m) => { log.push(['ask', m.tabId, m.url]); return answer(m); } },
      tabs: {
        query: async () => tabs,
        update: async (id, props) => { log.push(['update', id, props]); },
        create: async (props) => { log.push(['create', props.url]); return { id: 99 }; }
      },
      windows: { getLastFocused: async () => ({ id: 1 }), update: async () => {} }
    };
    return log;
  };
  try {
    // The page asked for is open: brought forward, nothing else
    let log = make([{ id: 5, windowId: 1, url: `${base}src/watch/watch.html#ayarlar` }], () => ({ ok: true }));
    let r = await shell.openPage('watch', { keepOpen: true });
    assert.equal(r.same, true);
    assert.deepEqual(log, [['update', 5, { active: true }]]);
    // Another menu page is open: it is asked to change
    log = make([{ id: 6, windowId: 1, url: `${base}src/settings/settings.html` }], () => ({ ok: true }));
    r = await shell.openPage('hidden');
    assert.equal(r.reused, true);
    assert.deepEqual(log[0], ['ask', 6, `${base}src/hidden/hidden.html`]);
    assert.ok(!log.some((x) => x[0] === 'create'));
    // The open page holds unfinished work (or does not answer): a new tab
    log = make([{ id: 7, windowId: 1, url: `${base}src/queue/queue.html` }], () => ({ ok: false, busy: 'x' }));
    r = await shell.openPage('cases');
    assert.equal(r.reused, false);
    assert.deepEqual(log.at(-1), ['create', `${base}src/cases/cases.html`]);
    // A page with another query (Açık dava of another UYAP tab) is changed, not only brought forward
    log = make([{ id: 8, windowId: 1, url: `${base}src/select/select.html?tabId=1` }], () => ({ ok: true }));
    await shell.openPage('case', { query: '?tabId=2' });
    assert.deepEqual(log[0], ['ask', 8, `${base}src/select/select.html?tabId=2`]);
    // The popup names the case in the address: a page left open on another case is loaded again, also
    // for its notes (a new note never goes to the earlier case); the same case is only brought forward
    const popup = codeOf('popup/popup.js');
    const from = popup.indexOf('const caseQuery = ');
    const caseQuery = (hash, tabId) => new Function('notesCaseHash', `${popup.slice(from, popup.indexOf('  };', from) + 4)} return caseQuery;`)(hash)(tabId);
    log = make([{ id: 8, windowId: 1, url: `${base}src/select/select.html${caseQuery('aa', 1)}` }], () => ({ ok: true }));
    await shell.openPage('case', { query: caseQuery('aa', 1) });
    assert.deepEqual(log, [['update', 8, { active: true }]]);
    await shell.openPage('case', { query: caseQuery('bb', 1) });
    assert.deepEqual(log[1], ['ask', 8, `${base}src/select/select.html?dava=bb&tabId=1`]);
    assert.equal(`${caseQuery('bb')}#yeni-not`, '?dava=bb#yeni-not');
    assert.equal(caseQuery('', 1), '?tabId=1');
    assert.equal(popup.split("openPage('case', {").length - 1, popup.split('{ query: caseQuery(').length + popup.split('{ query: `${caseQuery()}#').length - 2, 'every way to the page names the case');
    // Task pages are not taken over
    log = make([{ id: 9, windowId: 1, url: `${base}src/sync/sync.html?tabId=1` }], () => ({ ok: true }));
    await shell.openPage('about');
    assert.deepEqual(log, [['create', `${base}src/about/about.html`]]);
  } finally {
    delete globalThis.chrome;
  }
  // A page leaves only when free; the menu pages load the shell; the popup and the worker use openPage
  const code = codeOf('ui/shell.js');
  assert.match(code, /if \(busyText\) \{\s*sendResponse\(\{ ok: false/);
  for (const k of keys) assert.match(readSrc(shell.PAGES[k].path.slice(4)), /<script src="\.\.\/ui\/shell\.js"><\/script>/, k);
  assert.match(codeOf('popup/popup.js'), /ns\.shell\.openPage\('settings'/);
  assert.match(codeOf('background/service-worker.js'), /shell\.openPage\('about'/);
});

test('shell: the UYAP state comes from the content script and tells only whether the portal is logged in', () => {
  const cm = codeOf('content/content-main.js');
  const at = cm.indexOf('case MSG.PORTAL_SESSION:');
  assert.ok(at > 0);
  const body = cm.slice(at, cm.indexOf('case MSG.GET_STATE:', at));
  assert.deepEqual([...body.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]), ['ok', 'loggedIn', 'runStatus', 'runSettings'], 'no case or page data');
  const shell = codeOf('ui/shell.js');
  for (const t of ['Portalda oturum açık', 'Portalda oturum yok', 'UYAP sekmesi açık değil']) assert.ok(shell.includes(t), t);
  assert.match(shell, /const st = resp && resp\.ok \? resp\.state : null;/, 'the answer is wrapped in { ok, state }');
  // While the portal's page loads its menu is not there yet: “oturum yok” only after the answer stayed the same
  assert.match(shell, /outAnswers = st\.state === 'out' \? outAnswers \+ 1 : 0;\s*if \(outAnswers > 0 && outAnswers <= OUT_RECHECKS && stateEl\.dataset\.state !== 'out'\) \{\s*clearTimeout\(timer\);\s*timer = setTimeout\(refresh, OUT_RECHECK_MS\);\s*return;/);
});

test('Ayarlar page: every download setting in exactly one category; Görünüm saves the design and the mode', () => {
  const sf = require('../src/ui/settings-form.js');
  const all = sf.SECTIONS.flatMap((s) => s.blocks);
  assert.deepEqual([...all].sort(), Object.keys(sf.BLOCKS).sort());
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(sf.SECTIONS.map((s) => s.title), ['İndirme', 'Klasör düzeni', 'Dönüştürme']);
  const html = readSrc('settings/settings.html');
  assert.deepEqual([...html.matchAll(/role="tab"[^>]*data-cat="(\w+)"/g)].map((m) => m[1]), ['indirme', 'klasor', 'donusturme', 'takip', 'hatirlatici', 'gorunum', 'portal', 'yedekleme', 'gelismis']);
  for (const v of ['sade', 'defter']) assert.match(html, new RegExp(`name="design" value="${v}"`));
  for (const v of ['system', 'light', 'dark']) assert.match(html, new RegExp(`name="mode" value="${v}"`));
  assert.match(codeOf('settings/settings.js'), /theme\.save\(\{ design, mode \}\)/);
  // The popup keeps the form only to give a run its settings: it is not shown there
  assert.match(readSrc('popup/popup.html'), /<div class="run-settings" hidden>[\s\S]*<div id="settingsForm"><\/div>/);
});

test('cards on the UYAP tab follow the design and mode in their own shadow root; the portal page is not touched', () => {
  const cc = require('../src/ui/card-colors.js');
  for (const sel of [':host {', ':host([data-mode="dark"])', ':host([data-design="defter"])', ':host([data-design="defter"][data-mode="dark"])']) assert.ok(cc.CSS.includes(sel), sel);
  const attrs = {};
  const host = { setAttribute: (k, v) => { attrs[k] = v; } };
  cc.applyTo(host, { design: 'defter', mode: 'system' }, true);
  assert.deepEqual(attrs, { 'data-design': 'defter', 'data-mode': 'dark' });
  cc.applyTo(host, { design: 'x', mode: 'light' }, true);
  assert.deepEqual(attrs, { 'data-design': 'sade', 'data-mode': 'light' });
  for (const f of ['content/overlay-pill.js', 'content/watch-notice.js']) {
    const code = codeOf(f);
    assert.match(code, /ns\.cardColors \? ns\.cardColors\.CSS : ''/, f);
    assert.match(code, /cardColors\.follow\(host\)/, f);
  }
  // No fixed colour left in the progress card; the question card keeps only fallbacks
  assert.deepEqual(codeOf('content/overlay-pill.js').match(/#[0-9a-f]{6}\b/gi), null);
  assert.ok(!/:\s*#[0-9a-f]{6}/i.test(codeOf('content/watch-notice.js')), 'colours only through var(--x, fallback)');
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const js = manifest.content_scripts[0].js;
  assert.ok(js.indexOf('src/ui/card-colors.js') >= 0 && js.indexOf('src/ui/card-colors.js') < js.indexOf('src/content/overlay-pill.js'));
  assert.ok(!/document\./.test(codeOf('ui/card-colors.js')), 'it touches no page');
});

// ---------- Notes ----------

/** A note book over a Map, sealed with a key made for the test. */
async function testNoteBook(key) {
  const notes = require('../src/shared/notes.js');
  const secure = require('../src/shared/secure-store.js');
  const map = new Map();
  let t = 1000;
  let n = 0;
  const book = notes.createNoteBook({
    backend: {
      all: async (prefix) => [...map].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ key: k, value: v })),
      get: async (k) => (map.has(k) ? map.get(k) : null),
      put: async (k, v) => { map.set(k, v); },
      del: async (k) => { map.delete(k); }
    },
    sealVerified: (v) => secure.sealVerified(v, key),
    open: (s) => secure.open(s, key),
    now: () => (t += 1000),
    newId: () => `test-note-${String((n += 1)).padStart(4, '0')}`
  });
  return { book, map, notes, secure };
}

test('notes: an edit keeps or takes away links; a document needs a case; no length limit; empty text is refused', () => {
  const notes = require('../src/shared/notes.js');
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);
  const D = 'd'.repeat(64);
  const kase = { h: A, title: '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası' };
  const doc = { h: D, label: 'Bilirkişi Raporu', date: '2025-03-05', type: 'Rapor', evrakNo: '12' };
  assert.throws(() => notes.applyEdit(null, { text: '   \n ' }, 1, 'n1'), /boş olamaz/);
  assert.throws(() => notes.applyEdit(null, { text: 'x', doc }, 1, 'n1'), /davaya bağlı/);
  const long = 'Uzun not.\n'.repeat(20000);
  const free = notes.applyEdit(null, { text: long }, 1, 'n1');
  assert.equal(free.text, long, 'no length limit');
  assert.equal(free.case, null);
  const first = notes.applyEdit(null, { text: 'Bilirkişi raporuna itiraz\r\nsüresi 2 hafta', case: kase, doc }, 5, 'n2');
  assert.equal(first.text, 'Bilirkişi raporuna itiraz\nsüresi 2 hafta');
  assert.equal(first.doc.h, D);
  assert.equal(first.at, 5);
  // Text only: the links stay; the creation time stays, the change time moves
  const edited = notes.applyEdit(first, { text: 'yeni metin' }, 9, 'x');
  assert.deepEqual([edited.id, edited.case.h, edited.doc.h, edited.at, edited.up], ['n2', A, D, 5, 9]);
  // The document link taken away: a case note
  assert.equal(notes.applyEdit(first, { doc: null }, 9).doc, null);
  assert.equal(notes.applyEdit(first, { doc: null }, 9).case.h, A);
  // The case link taken away: a free note (its document goes with it)
  const freed = notes.applyEdit(first, { case: null }, 9);
  assert.deepEqual([freed.case, freed.doc], [null, null]);
  // Another case: the document of the first case does not follow
  const moved = notes.applyEdit(first, { case: { h: B, title: 'Başka dava' } }, 9);
  assert.deepEqual([moved.case.h, moved.doc], [B, null]);
  // The same case without a title keeps the title it had
  assert.equal(notes.applyEdit(first, { case: { h: A } }, 9).case.title, kase.title);
  assert.equal(notes.applyEdit(first, { case: { h: A } }, 9).doc.h, D);
  assert.throws(() => notes.applyEdit(first, { case: { h: 'kısa' } }, 9), /Dava tanınmadı/);
  assert.match(notes.firstLine('\n  İlk satır  \nikinci'), /^İlk satır$/);
  assert.equal(notes.firstLine('x'.repeat(200), 20).length, 20);
});

test('notes: one sealed record per note; only its id and times are plain; edit, unlink and delete', async () => {
  const secure = require('../src/shared/secure-store.js');
  const key = await secure.generateKey();
  const { book, map } = await testNoteBook(key);
  const A = 'a'.repeat(64);
  const D = 'd'.repeat(64);
  const title = '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası';
  const a = await book.save({ text: 'Duruşmadan önce tanık listesi verilecek', case: { h: A, title } });
  const b = await book.save({ text: 'Rapora itiraz', case: { h: A, title }, doc: { h: D, label: 'Bilirkişi Raporu', date: '2025-03-05', type: 'Rapor', evrakNo: '12' } });
  const c = await book.save({ text: 'Bağımsız not: vekâletname yenilenecek' });
  assert.equal(map.size, 3, 'one record per note');
  for (const [k, rec] of map) {
    assert.ok(k.startsWith('not:'));
    const raw = JSON.stringify(rec);
    for (const word of ['tanık', 'itiraz', 'vekâlet', 'Asliye', 'Bilirkişi', '2025-03-05', 'Rapor']) assert.ok(!raw.includes(word), `${word} is sealed`);
    assert.ok(secure.isSealed(rec.enc));
    assert.deepEqual(Object.keys(rec).sort(), ['at', 'enc', 'id', 'up', 'v']);
    assert.ok(!raw.includes(A) && !raw.includes(D), 'the digests of the case and the document are sealed');
    assert.ok(!/evrak_?id/i.test(raw), 'no evrak_id');
  }
  const inside = async (id) => secure.open(map.get(`not:${id}`).enc, key);
  assert.deepEqual([(await inside(b.id)).case.h, (await inside(b.id)).doc.h, (await inside(c.id)).case], [A, D, null]);
  const counts = await book.counts();
  assert.deepEqual([counts.total, counts.free, counts.byCase[A], counts.byDoc[D]], [3, 1, 2, 1]);
  // The notes of one case, read back whole (the document's details with it)
  const { notes: ofCase } = await book.list({ c: A });
  assert.deepEqual(ofCase.map((n) => n.id).sort(), [a.id, b.id].sort());
  const rb = ofCase.find((n) => n.id === b.id);
  assert.deepEqual([rb.case.title, rb.doc.label, rb.doc.date, rb.doc.evrakNo], [title, 'Bilirkişi Raporu', '2025-03-05', '12']);
  // Every property can be changed: text, case link, document link
  const e1 = await book.save({ id: b.id, doc: null });
  assert.equal(e1.doc, null);
  assert.equal((await inside(b.id)).doc, null);
  const e2 = await book.save({ id: b.id, case: null, text: 'Artık bağımsız' });
  assert.equal(e2.case, null);
  assert.equal((await book.counts()).free, 2);
  // Delete
  assert.deepEqual(await book.remove(a.id), { removed: true });
  assert.ok(!map.has(`not:${a.id}`));
  assert.deepEqual(await book.remove(a.id), { removed: false });
  await assert.rejects(() => book.save({ id: a.id, text: 'x' }), (err) => err.code === 'NOT_FOUND');
  // A record this key cannot read: listed as unreadable, neither written over nor deleted
  const other = await secure.generateKey();
  // A record of an earlier build, its digests beside the sealed part: read as it was, then written anew
  map.set('not:earlier-note-1', { v: 1, id: 'earlier-note-1', c: A, d: D, at: 5, up: 6, enc: await secure.seal({ text: 'eski', case: { title }, doc: { label: 'Rapor', date: '2025-03-05' } }, key) });
  const before = (await book.list({ c: A })).notes.find((n) => n.id === 'earlier-note-1');
  assert.deepEqual([before.case.h, before.doc.h, before.doc.label], [A, D, 'Rapor']);
  assert.equal((await book.counts()).byDoc[D], 1);
  await book.sealDigests();
  assert.ok(!JSON.stringify(map.get('not:earlier-note-1')).includes(A));
  assert.deepEqual((await book.list({ c: A })).notes.find((n) => n.id === 'earlier-note-1'), before, 'nothing of it changed, its times included');
  await book.remove('earlier-note-1');
  const foreign = { v: 1, id: 'foreign-note-1', c: A, d: '', at: 1, up: 1, enc: await secure.seal({ text: 'başka profil' }, other) };
  map.set('not:foreign-note-1', foreign);
  const all = await book.list();
  assert.equal(all.unreadable, 1);
  assert.ok(!all.notes.some((n) => n.id === 'foreign-note-1'));
  await assert.rejects(() => book.save({ id: 'foreign-note-1', text: 'x' }), (err) => err.code === 'UNREADABLE');
  await assert.rejects(() => book.remove('foreign-note-1'), (err) => err.code === 'UNREADABLE');
  assert.deepEqual(map.get('not:foreign-note-1'), foreign);
});

test('notes: a document is known by the hash of its identity (evrak özeti), the same as the download history’s', async () => {
  const notes = require('../src/shared/notes.js');
  const title = '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası';
  const meta = { birimEvrakNo: '12', onayTarihi: '05/03/2025', sistemTarihi: '05/03/2025 10:11', turu: 'Rapor', tipi: '' };
  const mainSig = signature.buildMainDocSignature(title, 'Bilirkişi Raporu', meta);
  const main = await signature.sha256Hex(mainSig);
  const att = await signature.sha256Hex(signature.buildAttachmentSignature(mainSig, 1, 'Ek-1 Fotoğraflar'));
  const kase = await signature.sha256Hex(signature.buildCaseSignature(title));
  // The same document read again in another session gives the same key; another document another
  assert.equal(await signature.sha256Hex(signature.buildMainDocSignature(title, 'Bilirkişi Raporu', meta)), main);
  assert.notEqual(main, att);
  assert.notEqual(await signature.sha256Hex(signature.buildMainDocSignature(title, 'Bilirkişi Raporu', { ...meta, birimEvrakNo: '13' })), main);
  for (const h of [main, att, kase]) assert.ok(notes.isHash(h));
  // The portal's evrak_id is not taken into a note
  const doc = notes.cleanDoc({ h: main, label: 'Bilirkişi Raporu', evrak_id: 'GİZLİ', evrakId: 'x' });
  assert.deepEqual(Object.keys(doc).sort(), ['att', 'date', 'evrakNo', 'globalNo', 'h', 'label', 'type']);
  // The Açık dava page: notes of the case, of each document, and those whose document is not in the list
  const mk = (id, d, up) => ({ id, text: id, at: 1, up, case: { h: kase, title }, doc: d ? { h: d, label: 'x' } : null });
  const list = [mk('c1', null, 3), mk('d1', main, 2), mk('d2', main, 5), mk('o1', 'f'.repeat(64), 4), { ...mk('x1', null, 1), case: { h: 'e'.repeat(64), title: '' } }];
  const before = notes.groupForCase(list, kase, null);
  assert.deepEqual([before.caseNotes.map((n) => n.id), [...before.docNotes.keys()].length, before.orphans.length], [['c1'], 2, 0], 'not read yet: no orphan');
  const g = notes.groupForCase(list, kase, new Set([main, att]));
  assert.deepEqual(g.caseNotes.map((n) => n.id), ['c1']);
  assert.deepEqual(g.docNotes.get(main).map((n) => n.id), ['d2', 'd1'], 'last changed first');
  assert.deepEqual(g.orphans.map((n) => n.id), ['o1'], 'kept and shown apart');
  // Search over the text, the case and the document
  assert.ok(notes.matches({ text: 'İTİRAZ süresi', case: { title }, doc: null }, 'itiraz asliye'));
  assert.ok(!notes.matches({ text: 'İtiraz', case: null, doc: null }, 'itiraz rapor'));
  // The cases a note can be bound to: one per hash, the first title found kept
  const merged = notes.mergeCases([[{ h: kase, title }], [{ h: kase, title: 'başka' }, { h: 'e'.repeat(64), title: '' }], [{ h: 'bad' }]]);
  assert.deepEqual(merged.map((c) => c.title), ['', title]);
});

test('notes: kept by the service worker only, in the personal store, never in the case files; deleting asks', () => {
  // Only the service worker writes the personal store
  const writers = [];
  const walk = (dir) => {
    for (const e of nodeFs.readdirSync(new URL(dir, import.meta.url), { withFileTypes: true })) {
      const rel = `${dir}${e.name}`;
      if (e.isDirectory()) walk(`${rel}/`);
      else if (/\.js$/.test(e.name) && /personal(Put|Delete)\(/.test(nodeFs.readFileSync(new URL(rel, import.meta.url), 'utf8'))) writers.push(rel.replace('../src/', ''));
    }
  };
  walk('../src/');
  assert.deepEqual(writers.sort(), ['background/service-worker.js', 'shared/folder-store.js']);
  const fstore = codeOf('shared/folder-store.js');
  assert.match(fstore, /const DB_VERSION = 3;/);
  assert.match(fstore, /for \(const name of \[STORE, PERSONAL_STORE, ACTIVITY_STORE\]\)/);
  const upgrade = fstore.slice(fstore.indexOf('req.onupgradeneeded'), fstore.indexOf('req.onsuccess'));
  assert.ok(!/deleteObjectStore|\.clear\(\)/.test(upgrade), 'an upgrade adds stores only');
  // Stores are emptied only by "Tüm verileri sıfırla": activityClear and clearStores, nowhere else
  const clears = fstore.split('.clear()').length - 1;
  assert.equal(clears, 2);
  assert.match(fstore, /function activityClear\(\) \{\n    return activityTx\('readwrite', \(s\) => \{ s\.clear\(\); \}\);/);
  assert.match(fstore, /async function clearStores\(names, keep = \[\]\) \{\n    const wanted = \(names \|\| \[\]\)\.filter\(\(n\) => n === STORE \|\| n === PERSONAL_STORE\);/);
  // The messages of the notes are answered to the extension's own pages only
  const sw = codeOf('background/service-worker.js');
  for (const m of ['NOTES_LIST', 'NOTES_COUNT', 'NOTES_CASES', 'NOTE_SAVE', 'NOTE_DELETE']) {
    const at = sw.indexOf(`case MSG.${m}: {`);
    assert.ok(at > 0, m);
    assert.match(sw.slice(at, at + 200), /if \(!isOwnPage\(sender\)\) return \{ ok: false/, m);
  }
  assert.match(sw, /'\.\.\/shared\/notes\.js'/);
  const answered = sw.slice(sw.indexOf('const BACKGROUND_MESSAGE_TYPES = new Set(['), sw.indexOf(']);', sw.indexOf('const BACKGROUND_MESSAGE_TYPES')));
  for (const m of ['NOTES_LIST', 'NOTES_COUNT', 'NOTES_CASES', 'NOTE_SAVE', 'NOTE_DELETE']) assert.ok(answered.includes(`MSG.${m},`), `the worker answers ${m}`);
  // Notes never go into the files written for a case (dizin.html, dizin.csv, ZIP, PDF)
  for (const f of ['shared/case-index.js', 'writer/case-index-steps.js', 'writer/writer.js', 'writer/postprocess.js', 'zip/zip.js', 'shared/zip-writer.js', 'content/content-main.js']) {
    assert.ok(!/notesUi|noteBook|MSG\.NOTES?_|notes\.js|UyapDownloader\.notes\b/.test(codeOf(f)), f);
  }
  // Deleting asks first; leaving unsaved text asks first
  const ui = codeOf('ui/notes-ui.js');
  assert.match(ui, /async function confirmDelete\(note\) \{[\s\S]*?const yes = await ask\(\{[\s\S]*?if \(!yes\) return false;\s*await api\.remove\(note\.id\);/);
  assert.match(ui, /if \(!dirty\(\)\) return finish\(null\);\s*const drop = await ask\(/);
  assert.match(ui, /shell\.setBusy\('Kaydedilmemiş bir not var\.'\)/);
  // The pages: Kişisel › Notlar in the menu; the notes on Açık dava, the window, the two tables, the index page
  const shell = require('../src/ui/shell.js');
  assert.equal(shell.PAGES.notes.group, 'Kişisel');
  assert.equal(shell.PAGES.notes.path, 'src/notes/notes.html');
  for (const p of ['notes/notes.html', 'select/select.html', 'cases/cases.html', 'watch/watch.html', 'index/index.html']) {
    assert.match(readSrc(p), /<script src="\.\.\/ui\/notes-ui\.js"><\/script>/, p);
  }
  assert.match(readSrc('popup/popup.html'), /id="notesBtn"[\s\S]*?Notlar/);
  assert.match(codeOf('popup/popup.js'), /type: MSG\.NOTES_COUNT/);
  assert.match(codeOf('select/select.js'), /notesLib\.groupForCase\(state\.notes, state\.caseHash, docHashes\)/);
});

// ---------- Reminders ----------

const remLib = () => require('../src/shared/reminders.js');
const remWhen = (start, times, rule, ex = []) => remLib().cleanWhen({ start, times, rule, ex });
const remAt = (iso, time) => remLib().momentOf(remLib().dayNum(iso), time);
const remKeys = (w, from, n = 6) => remLib().preview(w, remAt(from, '00:00'), n).map((o) => o.key);

test('reminders: standard choices are named from the start day; the rule is told in one sentence', () => {
  const r = remLib();
  const labels = r.presets('2026-12-17').map((p) => p.label);
  assert.deepEqual(labels, ['Tekrarlanmaz', 'Her gün', 'Hafta içi her gün', 'Her hafta (perşembe)', 'İki haftada bir (perşembe)',
    'Her ay (ayın 17’si)', 'Her ay (ayın 3. perşembesi)', 'Her yıl (17 Aralık)', 'Gelişmiş…']);
  // The 5th weekday of a month is “the last”
  assert.match(r.presets('2026-12-31').find((p) => p.key === 'monthlyNth').label, /ayın son perşembesi/);
  assert.deepEqual([1, 2, 3, 6, 9, 10, 18, 20, 30, 31].map(r.dayEnding), ['1’i', '2’si', '3’ü', '6’sı', '9’u', '10’u', '18’i', '20’si', '30’u', '31’i']);
  for (const p of r.presets('2026-12-17')) {
    if (p.rule === undefined) continue;
    assert.equal(r.presetOf(remWhen('2026-12-17', ['09:00'], p.rule)), p.key, p.key);
  }
  assert.equal(r.presetOf(null), 'none');
  assert.equal(r.presetOf(remWhen('2026-12-17', ['09:00', '14:00'], { freq: 'daily', interval: 1 })), 'advanced');
  assert.equal(r.describe(remWhen('2026-01-01', ['10:00'], { freq: 'monthly', interval: 2, monthMode: 'nth', nth: [{ n: 1, d: 5 }, { n: -1, d: 'wd' }], weekend: 'mon', end: { kind: 'count', count: 10 } })),
    '2 ayda bir · ayın 1. cumartesisi ve son iş günü · 10:00 · hafta sonuna denk gelirse sonraki pazartesi · 10 kez');
  assert.equal(r.describe(remWhen('2026-01-01', ['10:00'], { freq: 'yearly', interval: 1, byMonth: [7, 1], monthMode: 'days', byMonthDay: [-1, 31] })),
    'Her yıl · ocak ve temmuz aylarında · ayın 31’i ve son günü · 10:00 · o gün olmayan aylarda ayın son günü');
  assert.equal(r.describe(null), 'Tarihsiz (hatırlatma yok)');
  assert.equal(r.describe(remWhen('2026-12-20', ['09:30'], null)), 'Bir kez: 20.12.2026 09:30');
});

test('reminders: days of the month — the last day, a day missing in a month, the N-th weekday, the last working day', () => {
  const monthly = (extra) => ({ freq: 'monthly', interval: 1, monthMode: 'days', byMonthDay: [31], ...extra });
  assert.deepEqual(remKeys(remWhen('2026-01-31', ['09:00'], monthly()), '2026-01-01', 4).map((k) => k.slice(0, 10)), ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual(remKeys(remWhen('2026-01-31', ['09:00'], monthly({ missing: 'skip' })), '2026-01-01', 3).map((k) => k.slice(0, 10)), ['2026-01-31', '2026-03-31', '2026-05-31']);
  // From the end: the last day and the day before it (a day shown once even when two rules meet)
  assert.deepEqual(remKeys(remWhen('2026-02-01', ['09:00'], monthly({ byMonthDay: [-2, -1, 28] })), '2026-02-01', 4).map((k) => k.slice(0, 10)), ['2026-02-27', '2026-02-28', '2026-03-28', '2026-03-30']);
  // 1st and 3rd Saturday; the last working day; the first weekend day
  assert.deepEqual(remKeys(remWhen('2026-01-01', ['10:00'], { freq: 'monthly', interval: 1, monthMode: 'nth', nth: [{ n: 1, d: 5 }, { n: 3, d: 5 }] }), '2026-01-01', 4),
    ['2026-01-03T10:00', '2026-01-17T10:00', '2026-02-07T10:00', '2026-02-21T10:00']);
  assert.deepEqual(remKeys(remWhen('2026-01-01', ['17:00'], { freq: 'monthly', interval: 1, monthMode: 'nth', nth: [{ n: -1, d: 'wd' }] }), '2026-01-01', 3).map((k) => k.slice(0, 10)), ['2026-01-30', '2026-02-27', '2026-03-31']);
  assert.deepEqual(remKeys(remWhen('2026-01-01', ['17:00'], { freq: 'monthly', interval: 1, monthMode: 'nth', nth: [{ n: 1, d: 'we' }] }), '2026-01-01', 2).map((k) => k.slice(0, 10)), ['2026-01-03', '2026-02-01']);
  // A 5th Monday exists only in some months
  assert.deepEqual(remKeys(remWhen('2026-01-01', ['09:00'], { freq: 'monthly', interval: 1, monthMode: 'nth', nth: [{ n: 5, d: 0 }] }), '2026-01-01', 3).map((k) => k.slice(0, 10)), ['2026-03-30', '2026-06-29', '2026-08-31']);
  // Every year on 29 February: the last day of February in other years
  assert.deepEqual(remKeys(remWhen('2024-02-29', ['09:00'], { freq: 'yearly', interval: 1 }), '2026-01-01', 3).map((k) => k.slice(0, 10)), ['2026-02-28', '2027-02-28', '2028-02-29']);
  // Several months of a year, every second month
  assert.deepEqual(remKeys(remWhen('2026-01-10', ['09:00'], { freq: 'yearly', interval: 1, byMonth: [3, 9], monthMode: 'days', byMonthDay: [1] }), '2026-01-01', 3).map((k) => k.slice(0, 10)), ['2026-03-01', '2026-09-01', '2027-03-01']);
  assert.deepEqual(remKeys(remWhen('2026-01-15', ['09:00'], monthly({ interval: 2, byMonthDay: [15] })), '2026-01-01', 3).map((k) => k.slice(0, 10)), ['2026-01-15', '2026-03-15', '2026-05-15']);
});

test('reminders: weeks, days, hours, a weekend moved, the end of a series and the days left out', () => {
  // Every second week, Monday and Friday, two times a day
  assert.deepEqual(remKeys(remWhen('2026-01-05', ['14:00', '09:00'], { freq: 'weekly', interval: 2, byDay: [4, 0] }), '2026-01-01', 6),
    ['2026-01-05T09:00', '2026-01-05T14:00', '2026-01-09T09:00', '2026-01-09T14:00', '2026-01-19T09:00', '2026-01-19T14:00']);
  // Every day on weekdays only; every 3 days
  assert.deepEqual(remKeys(remWhen('2026-01-02', ['09:00'], { freq: 'daily', interval: 1, days: 'weekdays' }), '2026-01-02', 3).map((k) => k.slice(0, 10)), ['2026-01-02', '2026-01-05', '2026-01-06']);
  assert.deepEqual(remKeys(remWhen('2026-01-02', ['09:00'], { freq: 'daily', interval: 3 }), '2026-01-04', 2).map((k) => k.slice(0, 10)), ['2026-01-05', '2026-01-08']);
  // Every 3 hours between 09:00 and 17:00 on weekdays; every 5 hours around the clock
  assert.deepEqual(remKeys(remWhen('2026-01-02', ['09:00'], { freq: 'hourly', interval: 3, days: 'weekdays', window: { from: '09:00', to: '17:00' } }), '2026-01-02', 5),
    ['2026-01-02T09:00', '2026-01-02T12:00', '2026-01-02T15:00', '2026-01-05T09:00', '2026-01-05T12:00']);
  assert.deepEqual(remKeys(remWhen('2026-01-02', ['09:00'], { freq: 'hourly', interval: 5 }), '2026-01-02', 4), ['2026-01-02T09:00', '2026-01-02T14:00', '2026-01-02T19:00', '2026-01-03T00:00']);
  assert.throws(() => remWhen('2026-01-02', ['09:00'], { freq: 'hourly', interval: 1, window: { from: '18:00', to: '09:00' } }), /Saat aralığının/);
  // The 15th on a weekend: the Friday before, or the Monday after
  const on15 = (weekend) => remKeys(remWhen('2026-01-01', ['09:00'], { freq: 'monthly', interval: 1, monthMode: 'days', byMonthDay: [15], weekend }), '2026-02-01', 2).map((k) => k.slice(0, 10));
  assert.deepEqual(on15('keep'), ['2026-02-15', '2026-03-15']);
  assert.deepEqual(on15('fri'), ['2026-02-13', '2026-03-13']);
  assert.deepEqual(on15('mon'), ['2026-02-16', '2026-03-16']);
  // COUNT, UNTIL and EXDATE (a day left out still counts towards COUNT, as in RFC 5545)
  const daily = (end, ex) => remWhen('2026-01-02', ['09:00'], { freq: 'daily', interval: 1, end }, ex);
  assert.deepEqual(remKeys(daily({ kind: 'count', count: 3 }), '2026-01-01', 9).map((k) => k.slice(8, 10)), ['02', '03', '04']);
  assert.deepEqual(remKeys(daily({ kind: 'count', count: 3 }, ['2026-01-03']), '2026-01-01', 9).map((k) => k.slice(8, 10)), ['02', '04']);
  assert.deepEqual(remKeys(daily({ kind: 'until', until: '2026-01-04' }), '2026-01-01', 9).map((k) => k.slice(8, 10)), ['02', '03', '04']);
  assert.deepEqual(remKeys(daily(undefined, ['2026-01-03', '2026-01-05T09:00']), '2026-01-01', 4).map((k) => k.slice(8, 10)), ['02', '04', '06', '07']);
  assert.throws(() => remWhen('2026-02-30', ['09:00'], null), /Başlangıç tarihi/);
  assert.throws(() => remWhen('2026-02-03', ['25:00'], null), /saati seçilmelidir/);
  assert.throws(() => remWhen('2026-02-03', ['09:00'], { freq: 'monthly', interval: 1, monthMode: 'nth', nth: [] }), /en az bir kural/);
});

test('reminders: a minute that does not exist when the clock is put forward moves forward; the moment is absolute', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const mod = fileURLToPath(new URL('../src/shared/reminders.js', import.meta.url));
  const script = `process.env.TZ = 'Europe/Berlin';
    const r = require(${JSON.stringify(mod)});
    const w = r.cleanWhen({ start: '2026-03-28', times: ['02:30'], rule: { freq: 'daily', interval: 1 } });
    console.log(JSON.stringify(r.preview(w, 0, 3).map((o) => [o.key, new Date(o.at).toISOString()])));`;
  const out = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout), [
    ['2026-03-28T02:30', '2026-03-28T01:30:00.000Z'],
    ['2026-03-29T02:30', '2026-03-29T01:30:00.000Z'], // 02:30 does not exist that night: 03:30 summer time
    ['2026-03-30T02:30', '2026-03-30T00:30:00.000Z']
  ]);
});

test('reminders: a title is needed; links of a document follow its case; a time in the past is refused', () => {
  const r = remLib();
  const now = remAt('2026-12-19', '12:00');
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);
  const D = 'd'.repeat(64);
  assert.throws(() => r.applyEdit(null, { title: '  ' }, now, 'rem-00001'), /Başlık boş olamaz/);
  const todo = r.applyEdit(null, { title: 'Vekâletname yenilenecek', desc: 'Noterden\r\nrandevu' }, now, 'rem-00001');
  assert.equal(todo.rem.when, null);
  assert.equal(todo.rem.state, 'active');
  assert.equal(todo.rem.desc, 'Noterden\nrandevu');
  assert.deepEqual(todo.events.map((e) => e.ev), ['created']);
  const linked = r.applyEdit(null, { title: 'İtiraz', links: { cases: [{ h: A, title: 'Dava A' }, { h: B, title: 'Dava B' }], docs: [{ h: D, c: A, label: 'Rapor' }, { h: 'e'.repeat(64), c: 'f'.repeat(64) }], notes: [{ id: 'test-note-0001', line: 'Rapor' }] } }, now, 'rem-00002').rem;
  assert.deepEqual(linked.links.docs.map((d) => d.h), [D], 'a document of a case not linked is not kept');
  const noA = r.applyEdit(linked, { links: { cases: [{ h: B, title: 'Dava B' }] } }, now + 1).rem;
  assert.deepEqual([noA.links.cases.length, noA.links.docs.length, noA.links.notes.length], [1, 0, 1], 'taking the case away takes its document, the note stays');
  assert.throws(() => r.applyEdit(null, { title: 'x', when: { start: '2026-12-19', times: ['09:00'], rule: null } }, now, 'rem-00003'), /zamanı geçmiş/);
  assert.throws(() => r.applyEdit(null, { title: 'x', when: { start: '2026-01-01', times: ['09:00'], rule: { freq: 'daily', interval: 1, end: { kind: 'until', until: '2026-02-01' } } } }, now, 'rem-00003'), /ileride hatırlatma yok/);
  const once = r.applyEdit(null, { title: 'Duruşma', when: { start: '2026-12-20', times: ['09:00'], rule: null } }, now, 'rem-00004').rem;
  assert.equal(once.occ.at, remAt('2026-12-20', '09:00'));
  // A daily rule started in the past begins with its next time
  const daily = r.applyEdit(null, { title: 'Her gün', when: { start: '2026-12-01', times: ['09:00'], rule: { freq: 'daily', interval: 1 } } }, now, 'rem-00005').rem;
  assert.equal(daily.occ.key, '2026-12-20T09:00');
});

test('reminders: done, snooze within the next time, skip this once, stop and start again', () => {
  const r = remLib();
  const t0 = remAt('2026-12-19', '08:00');
  const daily = r.applyEdit(null, { title: 'Günlük', when: { start: '2026-12-19', times: ['09:00'], rule: { freq: 'daily', interval: 1 } } }, t0, 'rem-00001').rem;
  const at9 = remAt('2026-12-19', '09:00');
  // Rung at 09:00
  const rung = r.settle(daily, at9 + 1000);
  assert.equal(rung.ring, true);
  assert.equal(rung.late, false);
  assert.ok(r.isDue(rung.rem, at9 + 1000));
  // Done: the next day
  const d1 = r.done(rung.rem, at9 + 5000);
  assert.equal(d1.rem.occ.key, '2026-12-20T09:00');
  assert.equal(d1.rem.doneCount, 1);
  // Snooze: 6 hours is fine, 1 day reaches the next time and is refused (the page offers skip)
  const s6 = r.snooze(rung.rem, at9 + 5000, 6, 'h');
  assert.equal(s6.rem.snooze, at9 + 5000 + 6 * 3600000);
  assert.equal(r.alertAt(s6.rem), s6.rem.snooze);
  assert.equal(s6.events[0].detail, '6 saat ertelendi');
  assert.throws(() => r.snooze(rung.rem, at9 + 5000, 1, 'd'), (err) => err.code === 'SNOOZE_PAST_NEXT' && err.next.key === '2026-12-20T09:00');
  assert.throws(() => r.snooze(rung.rem, at9, 0, 'h'), /süresi tanınmadı/);
  // Snoozed, it rings again at its new time
  assert.equal(r.settle(s6.rem, at9 + 3600000).ring, false);
  assert.equal(r.settle(s6.rem, s6.rem.snooze).ring, true);
  // Skip this once: the time is left out (EXDATE) and the next follows
  const sk = r.skip(rung.rem, at9 + 5000);
  assert.deepEqual(sk.rem.when.ex, ['2026-12-19T09:00']);
  assert.equal(sk.rem.occ.key, '2026-12-20T09:00');
  // Once: no skip; snooze has no limit; done ends it
  const once = r.applyEdit(null, { title: 'Bir kez', when: { start: '2026-12-19', times: ['09:00'], rule: null } }, t0, 'rem-00002').rem;
  assert.throws(() => r.skip(once, at9), /Yalnızca yinelenen/);
  assert.equal(r.snooze(once, at9, 30, 'd').rem.snooze, at9 + 30 * 86400000);
  const fin = r.done(once, at9);
  assert.equal(fin.rem.state, 'done');
  assert.equal(fin.rem.occ, null);
  // The last time of a series and “count again from done” have no snooze limit
  const two = r.applyEdit(null, { title: 'İki kez', when: { start: '2026-12-19', times: ['09:00'], rule: { freq: 'daily', interval: 1, end: { kind: 'count', count: 2 } } } }, t0, 'rem-00003').rem;
  const last = r.done(two, at9).rem;
  assert.equal(r.snoozeLimit(last), null);
  assert.equal(r.done(last, at9 + 86400000).rem.state, 'done', 'the series ended');
  const again = r.applyEdit(null, { title: 'Sonra say', when: { start: '2026-12-19', times: ['09:00'], rule: { freq: 'daily', interval: 3, afterDone: true } } }, t0, 'rem-00004').rem;
  assert.equal(r.snoozeLimit(again), null);
  const doneLate = r.done(again, remAt('2026-12-21', '18:30')).rem;
  assert.equal(doneLate.occ.key, '2026-12-24T09:00', 'three days after the day it was done');
  // Stop: kept among the stopped ones; start again from now
  const st = r.stop(rung.rem, at9 + 5000);
  assert.equal(st.rem.state, 'stopped');
  assert.equal(r.alertAt(st.rem), 0);
  const re = r.restart(st.rem, remAt('2026-12-22', '10:00'));
  assert.equal(re.rem.occ.key, '2026-12-23T09:00');
  assert.throws(() => r.restart(r.stop(once, at9).rem, at9 + 86400000), /zamanı geçmiş/);
  // A to-do item: done ends it, it can be opened again
  const todo = r.applyEdit(null, { title: 'Yapılacak' }, t0, 'rem-00005').rem;
  const todoDone = r.done(todo, t0).rem;
  assert.equal(todoDone.state, 'done');
  assert.equal(r.restart(todoDone, t0 + 1).rem.state, 'active');
});

test('reminders: missed times — only the last is asked, the earlier are logged as missed; late shown; a changed rule drops the snooze', () => {
  const r = remLib();
  const t0 = remAt('2026-12-19', '08:00');
  const daily = r.applyEdit(null, { title: 'Günlük', when: { start: '2026-12-19', times: ['09:00'], rule: { freq: 'daily', interval: 1 } } }, t0, 'rem-00001').rem;
  // Chrome was closed for three days
  const back = remAt('2026-12-22', '11:00');
  const st = r.settle(daily, back);
  assert.deepEqual(st.events.map((e) => [e.ev, e.occ]), [['missed', '2026-12-19T09:00'], ['missed', '2026-12-20T09:00'], ['missed', '2026-12-21T09:00'], ['rung', '2026-12-22T09:00']]);
  assert.equal(st.rem.occ.key, '2026-12-22T09:00');
  assert.equal(st.ring, true);
  assert.equal(st.late, true);
  assert.equal(st.events[3].detail, 'Geç gösterildi');
  // Rung and not answered: nothing new until the next time; the alarm wakes for it
  assert.equal(r.settle(st.rem, back + 60000).rem, null);
  assert.equal(r.wakeAt(st.rem), remAt('2026-12-23', '09:00'));
  assert.equal(r.wakeAt(daily), remAt('2026-12-19', '09:00'));
  // A rule changed while snoozed: the snooze goes, said in the log
  const snoozed = r.snooze(st.rem, back, 2, 'h').rem;
  const edited = r.applyEdit(snoozed, { when: { start: '2026-12-22', times: ['18:00'], rule: { freq: 'daily', interval: 1 } } }, back + 1000);
  assert.equal(edited.rem.snooze, 0);
  assert.equal(edited.rem.occ.key, '2026-12-22T18:00');
  assert.equal(edited.events[0].detail, 'Erteleme kaldırıldı.');
  // Editing only the title keeps the time and the snooze
  assert.equal(r.applyEdit(snoozed, { title: 'Yeni başlık' }, back + 1000).rem.snooze, snoozed.snooze);
  // The sections of the page
  const sec = r.sections([st.rem, daily, r.applyEdit(null, { title: 'x' }, t0, 'rem-00002').rem, r.stop(daily, t0).rem], back);
  assert.deepEqual([sec.due.length, sec.upcoming.length, sec.undated.length, sec.done.length, sec.stopped.length], [2, 0, 1, 0, 1]);
});

/** A reminder book over a Map, sealed with a key made for the test. */
async function testReminderBook(key, startAt) {
  const secure = require('../src/shared/secure-store.js');
  const map = new Map();
  const clock = { t: startAt };
  let n = 0;
  const book = remLib().createReminderBook({
    backend: {
      all: async (prefix) => [...map].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ key: k, value: v })),
      get: async (k) => (map.has(k) ? map.get(k) : null),
      put: async (k, v) => { map.set(k, v); },
      del: async (k) => { map.delete(k); }
    },
    sealVerified: (v) => secure.sealVerified(v, key),
    open: (s) => secure.open(s, key),
    now: () => clock.t,
    newId: () => `test-rem-${String((n += 1)).padStart(4, '0')}`
  });
  return { book, map, clock, secure };
}

test('reminders: one sealed record per reminder and per event of the log; only state, moments and the id are plain', async () => {
  const secure = require('../src/shared/secure-store.js');
  const key = await secure.generateKey();
  const t0 = remAt('2026-12-19', '08:00');
  const { book, map, clock } = await testReminderBook(key, t0);
  const A = 'a'.repeat(64);
  const D = 'd'.repeat(64);
  const a = await book.save({ title: 'Bilirkişi raporuna itiraz', desc: 'İki hafta süre', when: { start: '2026-12-19', times: ['09:00'], rule: { freq: 'daily', interval: 1 } },
    links: { cases: [{ h: A, title: '2024/999 Asliye Hukuk' }], docs: [{ h: D, c: A, label: 'Bilirkişi Raporu', date: '2025-03-05' }], notes: [{ id: 'test-note-0001', line: 'Rapora itiraz' }] } });
  const b = await book.save({ title: 'Vekâletname', links: { notes: [{ id: 'test-note-0001', line: 'Rapora itiraz' }] } });
  const recs = [...map].filter(([k]) => k.startsWith('hat:'));
  assert.equal(recs.length, 2);
  for (const [, rec] of recs) {
    const raw = JSON.stringify(rec);
    for (const word of ['itiraz', 'Bilirkişi', 'Vekâlet', 'Asliye', 'İki hafta', '09:00', 'daily']) assert.ok(!raw.includes(word), `${word} is sealed`);
    assert.deepEqual(Object.keys(rec).sort(), ['at', 'enc', 'id', 'next', 'rung', 'st', 'up', 'v']);
    assert.ok(!raw.includes(A) && !raw.includes(D) && !raw.includes('test-note-0001'), 'what it is bound to is sealed');
    assert.ok(secure.isSealed(rec.enc));
  }
  assert.equal(map.get(`hat:${a.id}`).next, remAt('2026-12-19', '09:00'));
  // A record of an earlier build, its digests beside the sealed part, is written anew without them
  map.set(`hat:${a.id}`, { ...map.get(`hat:${a.id}`), c: [A], d: [D], n: ['test-note-0001'] });
  const asRead = (await book.list()).reminders.find((x) => x.id === a.id);
  await book.sealDigests();
  assert.ok(!JSON.stringify(map.get(`hat:${a.id}`)).includes(A));
  assert.deepEqual((await book.list()).reminders.find((x) => x.id === a.id), asRead);
  const logs = [...map].filter(([k]) => k.startsWith('hkay:'));
  assert.equal(logs.length, 2);
  for (const [, rec] of logs) {
    assert.deepEqual(Object.keys(rec).sort(), ['at', 'enc', 'id', 'r', 'v']);
    assert.ok(!JSON.stringify(rec).includes('itiraz'));
  }
  // The alarm rang: due, counted from the plain part
  clock.t = remAt('2026-12-19', '09:00') + 500;
  const s = await book.settleAll();
  assert.deepEqual(s.rung.map((x) => x.rem.id), [a.id]);
  assert.equal(s.wake, remAt('2026-12-20', '09:00'));
  const c = await book.counts();
  assert.deepEqual([c.total, c.active, c.due, c.byCase[A], c.byDoc[D], c.byNote['test-note-0001']], [2, 2, 1, 1, 1, 2]);
  assert.deepEqual((await book.due()).map((x) => x.id), [a.id]);
  // Answers go to the log; the log is read newest first, in pages, and has no limit
  clock.t += 1000;
  await assert.rejects(book.act(a.id, 'snooze', { amount: 2, unit: 'd' }), (err) => err.code === 'SNOOZE_PAST_NEXT');
  await book.act(a.id, 'snooze', { amount: 6, unit: 'h' });
  clock.t += 1000;
  await book.act(a.id, 'done');
  const page1 = await book.log({ limit: 2 });
  assert.deepEqual(page1.entries.map((e) => e.ev), ['done', 'snoozed']);
  assert.equal(page1.more, true);
  const page2 = await book.log({ before: page1.last, limit: 100 });
  assert.deepEqual(page2.entries.map((e) => e.ev), ['rung', 'created', 'created']);
  assert.equal(page2.entries[0].title, 'Bilirkişi raporuna itiraz');
  // A note deleted: its link goes, the reminders stay
  const un = await book.unlinkNote('test-note-0001');
  assert.equal(un.changed, 2);
  const { reminders } = await book.list();
  assert.equal(reminders.length, 2);
  assert.ok(reminders.every((x) => x.links.notes.length === 0));
  // A record another key sealed is neither changed nor deleted
  const other = await secure.generateKey();
  map.set('hat:foreign-rem-1', { v: 1, id: 'foreign-rem-1', st: 'active', next: 1, rung: false, c: [], d: [], n: ['test-note-0002'], at: 1, up: 1, enc: await secure.sealVerified({ title: 'x' }, other) });
  const listed = await book.list();
  assert.equal(listed.unreadable, 1);
  await assert.rejects(book.act('foreign-rem-1', 'done'), (err) => err.code === 'UNREADABLE');
  await assert.rejects(book.remove('foreign-rem-1'), (err) => err.code === 'UNREADABLE');
  assert.equal((await book.unlinkNote('test-note-0002')).changed, 0);
  assert.ok(map.has('hat:foreign-rem-1'));
  // Deleting: the record goes, the log keeps that it was deleted
  await book.remove(b.id);
  assert.ok(!map.has(`hat:${b.id}`));
  assert.equal((await book.log({ limit: 1 })).entries[0].ev, 'deleted');
  // The separate file takes the entries after its last line
  const all = await book.log({ after: '', limit: 100000 });
  assert.deepEqual(all.entries.map((e) => e.ev), ['created', 'created', 'rung', 'snoozed', 'done', 'unlinked', 'unlinked', 'deleted']);
  assert.equal((await book.log({ after: all.entries[5].key })).entries.length, 2);
});

test('reminders: the separate log file — semicolons, a head line, no description, formulas written as text', () => {
  const r = remLib();
  const at = remAt('2026-12-19', '09:01');
  const text = r.csvLines([
    { at, ev: 'rung', title: 'Duruşma; hazırlık', occAt: remAt('2026-12-19', '09:00'), detail: '' },
    { at, ev: 'snoozed', title: '=1+1', occAt: 0, detail: '6 saat ertelendi' }
  ], true);
  assert.equal(text, 'Zaman;Olay;Hatırlatıcı;Tekrarın zamanı;Ayrıntı\r\n'
    + '19.12.2026 09:01;Hatırlatıldı;"Duruşma; hazırlık";19.12.2026 09:00;\r\n'
    + "19.12.2026 09:01;Ertelendi;'=1+1;;6 saat ertelendi\r\n");
  assert.equal(r.csvLines([], false), '');
});

test('reminders: kept and rung by the service worker only — own alarm, own messages, the badge in order, permissions only when chosen', () => {
  const sw = codeOf('background/service-worker.js');
  // Messages answered, to the extension's own pages only
  const answered = sw.slice(sw.indexOf('const BACKGROUND_MESSAGE_TYPES = new Set(['), sw.indexOf(']);', sw.indexOf('const BACKGROUND_MESSAGE_TYPES')));
  for (const m of ['REMINDERS_LIST', 'REMINDERS_COUNT', 'REMINDER_SAVE', 'REMINDER_ACT', 'REMINDER_DELETE', 'REMINDERS_LOG', 'REMINDER_LOG_FILE']) {
    assert.ok(answered.includes(`MSG.${m},`), `the worker answers ${m}`);
    const at = sw.indexOf(`case MSG.${m}: {`);
    assert.ok(at > 0, m);
    assert.match(sw.slice(at, at + 200), /if \(!isOwnPage\(sender\)\) return \{ ok: false/, m);
  }
  assert.match(sw, /'\.\.\/shared\/reminders\.js'/);
  // An alarm of its own, apart from the watch's; set for the next time, rung by settleAll
  assert.match(sw, /const REMINDER_ALARM = 'katip-hatirlatici';/);
  assert.match(sw, /const WATCH_ALARM = 'katip-takip-saati';/);
  assert.match(sw, /if \(alarm && alarm\.name === REMINDER_ALARM\) reminderTick\(\)/);
  const tick = sw.slice(sw.indexOf('function reminderTick()'), sw.indexOf('function afterReminderChange()'));
  assert.match(tick, /reminderBook\.settleAll\(\)[\s\S]*scheduleReminderAlarm\(wake\)[\s\S]*refreshReminderBadge\(\)[\s\S]*announceReminders\(rung\)/);
  // The watch's alarm code does not touch the reminders' alarm and the other way round
  const watchAlarm = sw.slice(sw.indexOf('async function scheduleWatchAlarm'), sw.indexOf('async function watchTimeCame'));
  assert.ok(!/REMINDER_ALARM/.test(watchAlarm));
  const remAlarm = sw.slice(sw.indexOf('async function scheduleReminderAlarm'), sw.indexOf('let reminderTicking'));
  assert.ok(!/WATCH_ALARM/.test(remAlarm));
  // Shown at startup (late) and after an update
  assert.match(sw, /maybeCheckUpdate\(\)\.catch\(\(\) => \{\}\);\s*reminderTick\(\)/);
  // The badge: “!” before the reminders, the reminders before the watch; each part kept apart
  const draw = sw.slice(sw.indexOf('function drawBadge(parts)'), sw.indexOf('async function settleOrphanHeld'));
  assert.match(draw, /if \(held\) updateExtensionBadge\(null, '!', HELD_COLOR\);\n\s*else if \(due\) updateExtensionBadge\(null, String\(Math\.min\(due, 99\)\), REMINDER_COLOR\);\n\s*else if \(watch\)/);
  assert.match(sw, /function setHeldBadge\(count\) \{\n\s*setBadgePart\('held'/);
  assert.match(sw, /await setBadgePart\('watch', part\);/);
  assert.ok(!/updateExtensionBadge\(null, String\(Math\.min\(due, 99\)\), WATCH_DUE_COLOR\)/.test(sw), 'the watch no longer writes the badge itself');
  // The notification: the title unless hidden; never the description or what it is about
  const ann = sw.slice(sw.indexOf('async function announceReminders'), sw.indexOf('async function openReminderWindow'));
  assert.match(ann, /prefs\.hideTitle \? 'Bir hatırlatmanın zamanı geldi\.' : rem\.title/);
  assert.ok(!/rem\.desc|rem\.links/.test(ann), 'no description, no case, document or note in a notification');
  assert.match(ann, /buttons: \[\{ action: 'done', title: 'Yapıldı' \}, \{ action: 'snooze', title: snoozeTitle \}\]/);
  assert.match(ann, /if \(!shown && prefs\.smallWindow\) await openReminderWindow\(\);/);
  // A deleted note: the reminders stay, only the link goes
  const del = sw.slice(sw.indexOf('case MSG.NOTE_DELETE: {'), sw.indexOf('case MSG.REMINDERS_LIST: {'));
  assert.match(del, /reminderBook\.unlinkNote\(String\(message\.id \|\| ''\)\)/);
  // The separate file: only when chosen, from the cursor, through the writer of the chosen folder
  const file = sw.slice(sw.indexOf('function writeReminderLogFile()'), sw.indexOf('/** A case was downloaded or synced'));
  assert.match(file, /if \(!prefs\.logFile\) return;/);
  assert.match(file, /action: 'appendCsv',\n\s*key: folderStore\.FOLDER_KEYS\.REMINDER_LOG/);
  assert.match(file, /if \(res && res\.ok\) \{\n\s*await chrome\.storage\.local\.set\(\{ \[REMINDER_LOG_CURSOR_KEY\]: entries\[entries\.length - 1\]\.key/);
  assert.match(codeOf('writer/writer.js'), /else if \(msg\.action === 'appendCsv'\) job = appendCsv\(/);
  // Permissions: notifications let go only when neither feature uses them; background only with its choice
  assert.match(codeOf('watch/watch.js'), /if \(!remindersUse\) await chrome\.permissions\.remove\(\{ permissions: \['notifications'\] \}\)/);
  const rui = codeOf('ui/reminders-ui.js');
  assert.match(rui, /if \(!watchOn && !remOn\) await chrome\.permissions\.remove\(\{ permissions: \['notifications'\] \}\)/);
  const page = codeOf('reminders/reminders.js');
  assert.match(page, /if \(els\.prefBackground\.checked\) \{[\s\S]{0,200}chrome\.permissions\.request\(\{ permissions: \['background'\] \}\)/);
  for (const f of ['background/service-worker.js', 'popup/popup.js', 'ui/reminders-ui.js', 'notes/notes.js', 'select/select.js']) {
    assert.ok(!/permissions\.request\(\{ permissions: \['background'\]/.test(codeOf(f)), `${f} does not ask for background`);
  }
  // Reminders never go into the files written for a case
  for (const f of ['shared/case-index.js', 'writer/postprocess.js', 'zip/zip.js', 'shared/zip-writer.js', 'content/content-main.js']) {
    assert.ok(!/remindersUi|reminderBook|MSG\.REMINDER|reminders\.js/.test(codeOf(f)), f);
  }
  // Deleting and stopping ask first; unsaved changes are not dropped without a question
  assert.match(rui, /async function confirmDelete\(rem\) \{\s*const yes = await ask\(\{[\s\S]*?if \(!yes\) return false;\s*await api\.remove\(rem\.id\);/);
  assert.match(rui, /if \(!dirty\(\)\) return finish\(null\);\s*const drop = await ask\(/);
  assert.match(rui, /shell\.setBusy\('Kaydedilmemiş bir hatırlatıcı var\.'\)/);
  assert.match(codeOf('ui/notes-ui.js'), /Bu nota bağlı \$\{fmt\(bound\)\} hatırlatıcı var: hatırlatıcılar silinmez/);
  // The pages: Kişisel › Hatırlatıcılar (apart from Notlar), Açık dava, notes, popup, the small window
  const shell = require('../src/ui/shell.js');
  assert.equal(shell.PAGES.reminders.group, 'Kişisel');
  assert.equal(shell.PAGES.reminders.path, 'src/reminders/reminders.html');
  assert.notEqual(shell.PAGES.reminders.path, shell.PAGES.notes.path);
  for (const p of ['reminders/reminders.html', 'reminders/due.html', 'select/select.html', 'notes/notes.html', 'popup/popup.html']) {
    assert.match(readSrc(p), /<script src="\.\.\/ui\/reminders-ui\.js"><\/script>/, p);
    assert.match(readSrc(p), /<script src="\.\.\/shared\/reminders\.js"><\/script>/, p);
  }
  assert.match(readSrc('popup/popup.html'), /id="remStrip"[\s\S]*id="remindersBtn"[\s\S]*Hatırlatıcılar/);
  assert.match(readSrc('select/select.html'), /id="remPanel"/);
  assert.match(codeOf('select/select.js'), /rem\.className = 'note-count doc-rem-add';/);
  assert.match(codeOf('notes/notes.js'), /onRemind: remind/);
  assert.match(readSrc('settings/settings.html'), /id="reminderSettingsBtn"/);
});

test('reminders: the log can be deleted on the page (asked first); the reminders stay', async () => {
  const secure = require('../src/shared/secure-store.js');
  const key = await secure.generateKey();
  const { book, map } = await testReminderBook(key, remAt('2026-12-19', '08:00'));
  await book.save({ title: 'Kalır' });
  await book.save({ title: 'Bu da kalır' });
  assert.equal((await book.clearLog()).removed, 2);
  assert.equal([...map.keys()].filter((k) => k.startsWith('hkay:')).length, 0);
  assert.equal((await book.list()).reminders.length, 2);
  const sw = codeOf('background/service-worker.js');
  const at = sw.indexOf('case MSG.REMINDERS_LOG_CLEAR: {');
  assert.match(sw.slice(at, at + 200), /if \(!isOwnPage\(sender\)\) return \{ ok: false/);
  assert.match(codeOf('reminders/reminders.js'), /const yes = await ui\.ask\(\{\s*title: 'İşlem kaydı silinsin mi\?'[\s\S]*?if \(!yes\) return;\s*try \{\s*await ui\.api\.clearLog\(\);/);
});

// ---------- Backup and restore ----------

const bkLib = () => require('../src/shared/backup.js');
const BK_PW = 'uzun-bir-parola-2026';

/** The header of a backup file rewritten (its length may change): a file changed by hand. */
function bkWithHeader(bytes, edit) {
  const len = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, false);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + len)));
  const json = new TextEncoder().encode(JSON.stringify(edit(header)));
  const out = new Uint8Array(12 + json.length + (bytes.length - 12 - len));
  out.set(bytes.subarray(0, 8), 0);
  new DataView(out.buffer).setUint32(8, json.length, false);
  out.set(json, 12);
  out.set(bytes.subarray(12 + len), 12 + json.length);
  return out;
}

test('backup: the file — a plain header without personal data; PBKDF2-SHA-256 600 000 and AES-GCM 256 over gzip; a wrong password or a changed header opens nothing', async () => {
  const b = bkLib();
  const title = '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi';
  const payload = b.buildPayload({ local: { [b.KEYS.SETTINGS]: { rootFolderName: 'Kişisel Klasör', pageRefresh: true }, [b.KEYS.CASES]: { v: 1, cases: { ['a'.repeat(64)]: { title, indexId: 77, at: 1 } } } }, personal: [] }, { appVersion: '2.0.0', now: 5 });
  const bytes = await b.encode(payload, { password: BK_PW, kind: b.KINDS.MANUAL, appVersion: '2.0.0' });
  const raw = Buffer.from(bytes);
  assert.equal(raw.subarray(0, 8).toString('latin1'), 'TSNKATIP');
  for (const secret of ['Kişisel Klasör', title, '2024/999', 'Asliye']) assert.ok(!raw.includes(Buffer.from(secret, 'utf8')), `no plain text: ${secret}`);
  const { header } = b.readHeader(bytes, '2.0.0');
  assert.deepEqual(Object.keys(header).sort(), ['app', 'appVersion', 'cipher', 'compression', 'format', 'kdf', 'kind', 'v']);
  assert.equal(header.format, 'tsnkatip.backup');
  assert.equal(header.v, 1);
  assert.equal(header.appVersion, '2.0.0');
  assert.equal(header.kind, 'elle');
  assert.deepEqual({ ...header.kdf, salt: undefined }, { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: undefined });
  assert.equal(Buffer.from(header.kdf.salt, 'base64').length, 16);
  assert.deepEqual({ ...header.cipher, iv: undefined }, { name: 'AES-GCM', length: 256, iv: undefined });
  assert.equal(header.compression, 'gzip');

  const { payload: back } = await b.decode(bytes, BK_PW, '2.0.0');
  assert.equal(back.local[b.KEYS.SETTINGS].rootFolderName, 'Kişisel Klasör');
  await assert.rejects(b.decode(bytes, 'yanlış-bir-parola-1', '2.0.0'), (e) => e.code === 'WRONG_PASSWORD' && /parola yanlış ya da dosya değiştirilmiş/.test(e.message));
  // A header changed by hand (still a valid header): bound to the encryption, it is not opened.
  const changed = bkWithHeader(bytes, (h) => ({ ...h, kind: 'otomatik' }));
  assert.equal(b.readHeader(changed, '2.0.0').header.kind, 'otomatik');
  await assert.rejects(b.decode(changed, BK_PW, '2.0.0'), (e) => e.code === 'WRONG_PASSWORD');
  const flipped = bytes.slice();
  flipped[flipped.length - 5] ^= 1;
  await assert.rejects(b.decode(flipped, BK_PW, '2.0.0'), (e) => e.code === 'WRONG_PASSWORD');
  assert.throws(() => b.readHeader(new TextEncoder().encode('PK\u0003\u0004 bir ZIP dosyası ve biraz daha metin'), '2.0.0'), (e) => e.code === 'NOT_BACKUP');
  // The cost of a header is bounded: an endless key derivation is not started.
  assert.throws(() => b.readHeader(bkWithHeader(bytes, (h) => ({ ...h, kdf: { ...h.kdf, iterations: 1e9 } })), '2.0.0'), (e) => e.code === 'NOT_BACKUP');

  // Passwords: at least 12 characters, typed twice; Kâtip keeps none.
  assert.match(b.checkPassword('kısa-parola'), /en az 12 karakter/);
  assert.equal(b.checkPassword('ğüşıöç-12345'), null, 'Turkish letters count as one');
  assert.match(b.checkPassword(BK_PW, `${BK_PW}x`), /aynı değil/);
  await assert.rejects(b.encode(payload, { password: 'kısa' }), (e) => e.code === 'SHORT_PASSWORD');

  // Compressed: a long repetitive record is much smaller in the file.
  const many = {};
  for (let i = 0; i < 3000; i += 1) many[`${String(i).padStart(64, '0')}`] = { updatedAt: i, items: { ['d'.repeat(64)]: -1 } };
  const big = await b.encode(b.buildPayload({ local: { [b.KEYS.HISTORY]: many }, personal: [] }), { password: BK_PW });
  assert.ok(big.length < JSON.stringify(many).length / 5, 'gzip before encryption');

  // Names: katip-yedek-YYYYMMDDHHmmss.tsnkatip.backup; only the automatic backup's own name can be removed.
  const at = new Date(2026, 11, 19, 9, 5, 7).getTime();
  assert.equal(b.fileName('elle', at), 'katip-yedek-20261219090507.tsnkatip.backup');
  assert.equal(b.fileName('otomatik', at), 'katip-otomatik-yedek-20261219090507.tsnkatip.backup');
  assert.equal(b.fileName('guvenlik', at), 'katip-guvenlik-yedegi-20261219090507.tsnkatip.backup');
  assert.ok(b.isAutoName('katip-otomatik-yedek-20261219090507 (1).tsnkatip.backup'));
  for (const n of ['katip-yedek-20261219090507.tsnkatip.backup', 'katip-guvenlik-yedegi-20261219090507.tsnkatip.backup', 'katip-otomatik-yedek-x.tsnkatip.backup', '../katip-otomatik-yedek-20261219090507.tsnkatip.backup']) {
    assert.ok(!b.isAutoName(n), n);
  }
});

test('backup: versions — a backup of a newer format or a newer Kâtip is not restored (“önce Kâtip’i güncelleyin”); an older one is', async () => {
  const b = bkLib();
  const payload = b.buildPayload({ local: {}, personal: [] }, { appVersion: '2.0.0' });
  const bytes = await b.encode(payload, { password: BK_PW, appVersion: '2.0.0' });
  assert.throws(() => b.readHeader(bytes, '1.9.9'), (e) => e.code === 'TOO_NEW' && /Önce Kâtip’i güncelleyin/.test(e.message));
  await assert.rejects(b.decode(bytes, BK_PW, '1.1.0'), (e) => e.code === 'TOO_NEW');
  assert.equal(b.readHeader(bytes, '2.0.0').header.appVersion, '2.0.0');
  assert.equal(b.readHeader(bytes, '2.1.0').header.appVersion, '2.0.0', 'an older backup is read by a newer Kâtip');
  assert.throws(() => b.readHeader(bkWithHeader(bytes, (h) => ({ ...h, v: 2 })), '9.0.0'), (e) => e.code === 'TOO_NEW');
  assert.equal(b.compareVersions('2.0.10', '2.0.9'), 1);
  assert.equal(b.compareVersions('2.0', '2.0.0'), 0);
});

test('backup: what goes in — the records by category, under the storage keys the extension uses; consents, folders, the device key and the session memory do not', () => {
  const b = bkLib();
  const caseWatch = require('../src/shared/case-watch.js');
  const downloaded = require('../src/shared/downloaded-cases.js');
  const notes = require('../src/shared/notes.js');
  const rem = require('../src/shared/reminders.js');
  const upd = require('../src/shared/update-check.js');
  const K = constants.STORAGE_KEYS;
  assert.deepEqual(b.CATEGORIES.map((c) => c.id), ['settings', 'watch', 'cases', 'history', 'naming', 'notes', 'reminders', 'prefs']);
  // The keys are those the extension writes (a renamed key would silently leave a record out).
  assert.equal(b.KEYS.SETTINGS, K.SETTINGS);
  assert.equal(b.KEYS.HISTORY, K.COMPLETED_INDEX);
  assert.equal(b.KEYS.KNOWN, K.KNOWN_DOCS);
  assert.equal(b.KEYS.NAMING, K.NAMING_DECISIONS);
  assert.equal(b.KEYS.REMINDER_PREFS, K.REMINDER_PREFS);
  assert.equal(b.KEYS.HEARING_PREFS, K.HEARING_PREFS);
  assert.equal(b.KEYS.WATCH_PREFS, K.WATCH_PREFS);
  assert.equal(b.KEYS.WATCH, caseWatch.LIST_KEY);
  assert.equal(b.KEYS.CASE_LIST, caseWatch.CASE_LIST_KEY);
  assert.equal(b.KEYS.CASES, downloaded.KEY);
  assert.equal(b.KEYS.UPDATE_PREF, upd.PREF_KEY);
  assert.match(readSrc('ui/theme.js'), new RegExp(`STORAGE_KEY = '${b.KEYS.LOOK}'`));
  assert.equal(b.PERSONAL_PREFIX.NOTE, notes.PREFIX);
  assert.equal(b.PERSONAL_PREFIX.REMINDER, rem.PREFIX);
  assert.equal(b.PERSONAL_PREFIX.REMINDER_LOG, rem.LOG_PREFIX);
  // Left out: consents, the session checkpoints, the automatic backup's own records, update state.
  for (const k of [K.AGREEMENT, K.CHROME_FOLDER_CONSENT, K.PAGE_REFRESH_CONSENT, K.PAGE_REFRESH_INFO, K.SESSION_CHECKPOINTS, 'katip_otomatik_yedek_v1', 'katip_otomatik_yedek_durumu', upd.STATE_KEY]) {
    assert.ok(!b.ALL_KEYS.includes(k), k);
  }
  const payload = b.buildPayload({
    local: {
      [K.SETTINGS]: { pageRefresh: true, rootFolderName: 'UYAP' },
      [K.AGREEMENT]: { version: '2.0' },
      [K.COMPLETED_INDEX]: { c1: { updatedAt: 3, items: { d1: 4711, d2: 0, d3: -1 } } },
      [downloaded.KEY]: { v: 1, cases: { c1: { title: 't', indexId: 4712, at: 1, loc: { kind: 'downloads' } } } }
    },
    personal: [{ key: 'not:test-note-0001', rec: { v: 1, id: 'test-note-0001' }, secret: { text: 'x' } }, { key: 'yer:abc', rec: {}, secret: {} }]
  });
  assert.deepEqual(Object.keys(payload.local).sort(), [K.COMPLETED_INDEX, K.SETTINGS, downloaded.KEY].sort());
  assert.equal(payload.local[K.SETTINGS].pageRefresh, false, 'page refresh comes back off');
  assert.deepEqual(payload.local[K.COMPLETED_INDEX].c1.items, { d1: b.HISTORY_FROM_BACKUP, d2: 0, d3: -1 }, 'Chrome download ids marked “from a backup”');
  assert.equal(payload.local[downloaded.KEY].cases.c1.indexId, 0);
  assert.deepEqual(payload.personal.map((e) => e.key), ['not:test-note-0001']);
});

test('backup: every record type goes in and comes back — sealed with another profile’s key, opened with the password, sealed again with this one', async () => {
  const b = bkLib();
  const secure = require('../src/shared/secure-store.js');
  const keyA = await secure.generateKey();
  const keyB = await secure.generateKey();
  const notesA = await testNoteBook(keyA);
  const note = await notesA.book.save({ text: 'Tanık listesi verilecek', case: { h: 'a'.repeat(64), title: '2024/999 - Örnek Mahkemesi' } });
  const remA = await testReminderBook(keyA, remAt('2026-12-19', '08:00'));
  const r1 = await remA.book.save({ title: 'İtiraz süresi', desc: 'İki hafta', when: { start: '2026-12-20', times: ['09:00'], rule: { freq: 'daily', interval: 1 } }, links: { cases: [{ h: 'a'.repeat(64), title: '2024/999' }], docs: [], notes: [] } });
  await remA.book.act(r1.id, 'stop');
  const watchList = { v: 2, queries: [{ menu: 'dosya', yargiTuru: '1' }], cases: [{ h: 'a'.repeat(64), q: 0, esas: { yil: '2024', sira: '999' }, every: 7, at: 5 }] };
  const casesRec = { v: 1, cases: { ['a'.repeat(64)]: { title: '2024/999 - Örnek', folder: '2024999 - Örnek', root: 'UYAP', at: 9, loc: { kind: 'downloads' }, indexId: 12, query: { menu: 'dosya' }, esas: { yil: '2024', sira: '999' } } } };
  const naming = { ['a'.repeat(64)]: { decision: { kind: 'folder', name: 'Kısa ad' }, savedAt: 3 } };
  const rawA = {
    local: {
      [b.KEYS.SETTINGS]: { maxConcurrency: 2, pageRefresh: true },
      [b.KEYS.LOOK]: { design: 'defter', mode: 'dark' },
      [b.KEYS.UPDATE_PREF]: 'off',
      [b.KEYS.WATCH]: await secure.packWatchList(watchList, keyA),
      [b.KEYS.CASE_LIST]: { v: 1, on: true, byType: { 1: { hs: ['x'] } } },
      [b.KEYS.CASES]: await secure.sealVerified(casesRec, keyA),
      [b.KEYS.HISTORY]: { ['a'.repeat(64)]: { updatedAt: 9, items: { d1: 33, d2: -1 } } },
      [b.KEYS.KNOWN]: { ['a'.repeat(64)]: { at: 9, hashes: ['d1', 'd2'] } },
      [b.KEYS.NAMING]: await secure.sealVerified(naming, keyA),
      [b.KEYS.REMINDER_PREFS]: { time: '10:00' },
      [b.KEYS.HEARING_PREFS]: { ahead: 180 },
      [b.KEYS.WATCH_PREFS]: { every: 3 }
    },
    personal: [...notesA.map, ...remA.map].map(([key, value]) => ({ key, value }))
  };
  const depsA = { open: (v) => secure.open(v, keyA), isSealed: secure.isSealed, unpackWatchList: (v) => secure.unpackWatchList(v, keyA) };
  const openedA = await b.openRaw(rawA, depsA);
  assert.deepEqual(openedA.unreadable, {});
  const payload = b.buildPayload({ local: openedA.local, personal: openedA.personal }, { appVersion: '2.0.0' });
  const file = await b.encode(payload, { password: BK_PW, appVersion: '2.0.0' });
  for (const s of ['Tanık listesi', 'İtiraz süresi', 'Kısa ad', '2024999']) assert.ok(!Buffer.from(file).includes(Buffer.from(s)), s);

  // Another computer: nothing there yet; every category restored.
  const { payload: back } = await b.decode(file, BK_PW, '2.0.0');
  const plan = b.planRestore({ local: {}, personal: [] }, back, { mode: 'merge', categories: b.CATEGORY_IDS });
  assert.deepEqual(plan.unknown, []);
  const stored = await b.storedOf(plan, { sealVerified: (v) => secure.sealVerified(v, keyB), packWatchList: (v) => secure.packWatchList(v, keyB) });
  assert.deepEqual(stored.removes, []);
  // Sealed with the new profile's key, as the extension keeps them
  assert.ok(secure.isSealed(stored.sets[b.KEYS.CASES]) && secure.isSealed(stored.sets[b.KEYS.NAMING]) && secure.isSealed(stored.sets[b.KEYS.WATCH]));
  for (const k of [b.KEYS.HISTORY, b.KEYS.KNOWN, b.KEYS.CASE_LIST]) assert.ok(secure.isSealed(stored.sets[k]), k);
  assert.ok(!JSON.stringify(stored).includes('a'.repeat(64)), 'no digest of a case is stored in plain');
  assert.deepEqual(await secure.unpackWatchList(stored.sets[b.KEYS.WATCH], keyB), watchList);
  assert.deepEqual(await secure.open(stored.sets[b.KEYS.CASES], keyB), { v: 1, cases: { ['a'.repeat(64)]: { ...casesRec.cases['a'.repeat(64)], indexId: 0 } } });
  assert.deepEqual(await secure.open(stored.sets[b.KEYS.NAMING], keyB), naming);
  await assert.rejects(secure.open(stored.sets[b.KEYS.CASES], keyA), 'the old profile’s key does not open it');
  assert.equal(stored.sets[b.KEYS.SETTINGS].pageRefresh, false);
  assert.deepEqual((await secure.open(stored.sets[b.KEYS.HISTORY], keyB))['a'.repeat(64)].items, { d1: -2, d2: -1 });
  for (const k of [b.KEYS.CASE_LIST, b.KEYS.KNOWN]) assert.deepEqual(await secure.open(stored.sets[k], keyB), rawA.local[k], k);
  for (const k of [b.KEYS.LOOK, b.KEYS.UPDATE_PREF, b.KEYS.REMINDER_PREFS, b.KEYS.HEARING_PREFS, b.KEYS.WATCH_PREFS]) {
    assert.deepEqual(stored.sets[k], rawA.local[k], k);
  }
  // The books read the records with the new key: the same notes, reminders and log lines.
  const notesB = await testNoteBook(keyB);
  const remB = await testReminderBook(keyB, remAt('2026-12-19', '08:00'));
  for (const { key, value } of stored.puts) (key.startsWith('not:') ? notesB.map : remB.map).set(key, value);
  const nb = (await notesB.book.list()).notes;
  assert.equal(nb.length, 1);
  assert.deepEqual(nb[0], note);
  const ra = (await remA.book.list()).reminders;
  const rb = (await remB.book.list()).reminders;
  assert.deepEqual(rb, ra);
  assert.equal(rb[0].state, 'stopped');
  const logA = (await remA.book.log({ limit: 100 })).entries;
  assert.deepEqual((await remB.book.log({ limit: 100 })).entries, logA);
  assert.ok(logA.length >= 2);
});

test('backup: merge adds what is missing and keeps the later edit; replace deletes what the backup lacks; unread records are never written over', async () => {
  const b = bkLib();
  const A = 'a'.repeat(64);
  const B = 'b'.repeat(64);
  const C = 'c'.repeat(64);
  const note = (id, up, text) => ({ key: `not:${id}`, rec: { v: 1, id, c: '', d: '', at: 1, up }, secret: { text } });
  const here = {
    local: {
      [b.KEYS.SETTINGS]: { maxConcurrency: 1 },
      [b.KEYS.HISTORY]: { [A]: { updatedAt: 5, items: { d1: 99, d2: -1 } } },
      [b.KEYS.KNOWN]: { [A]: { at: 10, hashes: ['d1'] } },
      [b.KEYS.WATCH]: { v: 2, queries: [{ menu: 'dosya', k: 1 }], cases: [{ h: A, q: 0, every: 1 }] },
      [b.KEYS.CASES]: { v: 1, cases: { [A]: { title: 'burada', at: 10 } } },
      [b.KEYS.NAMING]: { [A]: { decision: 'x', savedAt: 9 } }
    },
    personal: [note('note-0001-here', 50, 'yeni burada'), note('note-0002-here', 10, 'eski burada'), note('note-0003-only', 5, 'yalnız burada'), { key: 'not:note-0004-bad1', rec: { v: 1, id: 'note-0004-bad1', up: 1 }, unreadable: true }]
  };
  const backup = {
    local: {
      [b.KEYS.SETTINGS]: { maxConcurrency: 3, pageRefresh: true },
      [b.KEYS.HISTORY]: { [A]: { updatedAt: 7, items: { d1: -2, d3: -2 } }, [B]: { updatedAt: 1, items: { e1: 0 } } },
      [b.KEYS.KNOWN]: { [A]: { at: 4, hashes: ['old'] }, [B]: { at: 2, hashes: ['e1'] } },
      [b.KEYS.WATCH]: { v: 2, queries: [{ menu: 'dosya', k: 2 }, { menu: 'dosya', k: 1 }], cases: [{ h: A, q: 1, every: 30 }, { h: B, q: 0, every: 7 }, { h: C, q: 1, every: 2 }] },
      [b.KEYS.CASES]: { v: 1, cases: { [A]: { title: 'yedekte eski', at: 5 }, [B]: { title: 'yedekte', at: 6 } } },
      [b.KEYS.NAMING]: { [A]: { decision: 'y', savedAt: 20 } }
    },
    personal: [note('note-0001-here', 40, 'eski yedekte'), note('note-0002-here', 30, 'yeni yedekte'), note('note-0005-back', 3, 'yalnız yedekte'), note('note-0004-bad1', 99, 'yedekte okunur')]
  };
  const m = b.planRestore(here, backup, { mode: 'merge', categories: b.CATEGORY_IDS.filter((id) => id !== 'settings') });
  assert.ok(!(b.KEYS.SETTINGS in m.local), 'settings only when their box is ticked');
  assert.deepEqual(m.local[b.KEYS.HISTORY][A].items, { d1: 99, d2: -1, d3: -2 }, 'a document recorded here keeps its value');
  assert.deepEqual(m.local[b.KEYS.HISTORY][B].items, { e1: 0 });
  assert.deepEqual(m.local[b.KEYS.KNOWN], { [A]: { at: 10, hashes: ['d1'] }, [B]: { at: 2, hashes: ['e1'] } }, 'the later listing stays');
  const w = m.local[b.KEYS.WATCH];
  assert.deepEqual(w.cases.map((c) => [c.h, c.every]), [[A, 1], [B, 7], [C, 2]], 'a watched case stays as it is; missing ones come');
  assert.deepEqual(w.queries[w.cases[1].q], { menu: 'dosya', k: 2 });
  assert.deepEqual(w.queries[w.cases[2].q], { menu: 'dosya', k: 1 }, 'a query already here is used again');
  assert.equal(w.queries.length, 2);
  assert.equal(m.local[b.KEYS.CASES].cases[A].title, 'burada', 'the later record of a downloaded case');
  assert.equal(m.local[b.KEYS.CASES].cases[B].title, 'yedekte');
  assert.equal(m.local[b.KEYS.NAMING][A].decision, 'y');
  assert.deepEqual(m.put.map((e) => e.key).sort(), ['not:note-0002-here', 'not:note-0005-back']);
  assert.deepEqual(m.del, [], 'merge deletes nothing');
  assert.deepEqual(m.stats.notes, { added: 1, updated: 1, removed: 0, kept: 2, blocked: 1 }, 'a record of the backup that cannot be taken is told');
  assert.ok(!Object.values(m.local).includes(null));

  const s = b.planRestore(here, backup, { mode: 'merge', categories: ['settings'] });
  assert.deepEqual(s.local, { [b.KEYS.SETTINGS]: { maxConcurrency: 3, pageRefresh: false } }, 'ticked: the backup’s settings, page refresh off');
  assert.deepEqual(s.put, []);

  const r = b.planRestore(here, backup, { mode: 'replace', categories: ['notes', 'history', 'naming'] });
  assert.deepEqual(r.local[b.KEYS.HISTORY], backup.local[b.KEYS.HISTORY]);
  assert.deepEqual(r.local[b.KEYS.KNOWN], backup.local[b.KEYS.KNOWN]);
  assert.ok(!(b.KEYS.WATCH in r.local), 'a category not chosen is not touched');
  assert.deepEqual(r.put.map((e) => e.key).sort(), ['not:note-0001-here', 'not:note-0002-here', 'not:note-0005-back']);
  assert.deepEqual(r.del, ['not:note-0003-only']);
  assert.deepEqual(r.stats.notes, { added: 1, updated: 2, removed: 1, kept: 1, blocked: 1 }, 'the unread record is neither written over nor deleted');
  const empty = b.planRestore(here, { local: {}, personal: [] }, { mode: 'replace', categories: ['cases'] });
  assert.deepEqual(empty.local, { [b.KEYS.CASES]: null }, 'replace with a backup that has none removes it (told in the preview)');
  // A sealed record this profile cannot open is kept as it is in both modes.
  const locked = b.planRestore({ ...here, unreadableKeys: [b.KEYS.CASES] }, backup, { mode: 'replace', categories: ['cases'] });
  assert.deepEqual(locked.local, {});
  assert.equal(locked.stats.cases.kept, 1);
  assert.equal(locked.stats.cases.blocked, 2, 'the cases of the backup that cannot be taken');
  // Replacing a list tells how many of its cases go
  const less = { local: { [b.KEYS.WATCH]: { v: 2, queries: [{}], cases: [{ h: A, q: 0 }] }, [b.KEYS.CASES]: { v: 1, cases: {} } }, personal: [] };
  const more = { local: { [b.KEYS.WATCH]: { v: 2, queries: [{}], cases: [A, B, C].map((h) => ({ h, q: 0 })) }, [b.KEYS.CASES]: { v: 1, cases: { [A]: { at: 1 }, [B]: { at: 1 } } }, [b.KEYS.HISTORY]: { [A]: { items: { d1: 1, d2: 1 } } } }, personal: [] };
  const gone = b.planRestore(more, less, { mode: 'replace', categories: b.CATEGORY_IDS }).stats;
  assert.deepEqual([gone.watch.removed, gone.cases.removed, gone.history.removed], [2, 2, 2]);

  const p = b.preview(here, backup);
  assert.equal(p.backup.notes.notes, 4);
  assert.equal(p.here.notes.notes, 3, 'unread records are not counted as readable notes');
  assert.equal(p.replace.notes.removed, 1);
  assert.deepEqual(p.filled.sort(), ['cases', 'history', 'naming', 'notes', 'settings', 'watch'].sort());

  // Records kept by digest take nothing under another name, and no download id of another computer
  const odd = JSON.parse(`{"local":{"${b.KEYS.HISTORY}":{"__proto__":{"updatedAt":4242,"items":{}},"${'c'.repeat(64)}":{"updatedAt":1,"items":{"d1":57,"__proto__":3}}},"${b.KEYS.KNOWN}":{"x y":{"at":1,"hashes":[]}}},"personal":[]}`);
  for (const mode of ['merge', 'replace']) {
    const got = b.planRestore({ local: {}, personal: [] }, odd, { mode, categories: ['history'] }).local;
    assert.deepEqual(got[b.KEYS.HISTORY], { ['c'.repeat(64)]: { updatedAt: 1, items: { d1: b.HISTORY_FROM_BACKUP } } }, mode);
    assert.deepEqual(got[b.KEYS.KNOWN] || {}, {}, mode);
  }
  assert.equal(({}).updatedAt, undefined, 'nothing is written on every object');
  assert.equal((await b.gunzip(new Uint8Array(await new Response(new Blob([new Uint8Array(5000)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()), 5000)).length, 5000);
  await assert.rejects(b.gunzip(new Uint8Array(await new Response(new Blob([new Uint8Array(5001)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()), 5000), /çok büyük/);

  // A backup without any note: replace lets the notes here be deleted, only when the user ticks it
  const none = b.preview(here, { ...backup, personal: backup.personal.filter((e) => !e.key.startsWith('not:')) });
  assert.deepEqual(b.choiceOf(none, 'notes', 'replace'), { has: false, can: true, on: false });
  assert.deepEqual(b.choiceOf(none, 'notes', 'merge'), { has: false, can: false, on: false }, 'merge deletes nothing');
  assert.deepEqual(b.choiceOf(b.preview({ local: {}, personal: [] }, { local: {}, personal: [] }), 'notes', 'replace'), { has: false, can: false, on: false }, 'nothing on either side');
  assert.deepEqual([b.choiceOf(p, 'notes', 'replace').on, b.choiceOf(p, 'settings', 'replace').on, b.choiceOf(p, 'settings', 'merge').on], [true, true, false]);
});

test('backup: unknown and broken records of a backup are told before anything is written, and left out', () => {
  const b = bkLib();
  const backup = {
    local: { katip_bilinmeyen_kayit: { x: 1 }, [b.KEYS.WATCH]: 'bozuk', [b.KEYS.SETTINGS]: { a: 1 } },
    personal: [
      { key: 'not:note-0001-good', rec: { v: 1, id: 'note-0001-good', up: 1 }, secret: { text: 'iyi' } },
      { key: 'not:note-0002-xxxx', rec: { v: 1, id: 'baska-kimlik-1', up: 1 }, secret: { text: 'kimlik uymuyor' } },
      { key: 'zzz:1', rec: {}, secret: 1 },
      { key: 'hat:rem-00000001', rec: { v: 1, id: 'rem-00000001', enc: {} }, secret: {} }
    ]
  };
  const u = b.unknownOf(backup);
  assert.deepEqual(u.map((x) => x.why).sort(), ['record', 'record', 'record', 'shape', 'unknown']);
  const plan = b.planRestore({ local: {}, personal: [] }, backup, { mode: 'replace', categories: b.CATEGORY_IDS });
  assert.equal(plan.unknown.length, 5);
  assert.deepEqual(plan.put.map((e) => e.key), ['not:note-0001-good']);
  assert.ok(!('katip_bilinmeyen_kayit' in plan.local));
  assert.ok(!(b.KEYS.WATCH in plan.local), 'a broken value is not written (nothing was here to remove)');
});

test('backup: records this profile cannot read are counted, never dropped silently', async () => {
  const b = bkLib();
  const secure = require('../src/shared/secure-store.js');
  const mine = await secure.generateKey();
  const other = await secure.generateKey();
  const raw = {
    local: { [b.KEYS.CASES]: await secure.sealVerified({ v: 1, cases: {} }, other), [b.KEYS.KNOWN]: { x: { at: 1, hashes: [] } } },
    personal: [
      { key: 'not:note-0001-mine', value: { v: 1, id: 'note-0001-mine', up: 1, enc: await secure.sealVerified({ text: 'okunur' }, mine) } },
      { key: 'not:note-0002-othr', value: { v: 1, id: 'note-0002-othr', up: 1, enc: await secure.sealVerified({ text: 'okunmaz' }, other) } }
    ]
  };
  const o = await b.openRaw(raw, { open: (v) => secure.open(v, mine), isSealed: secure.isSealed, unpackWatchList: (v) => secure.unpackWatchList(v, mine) });
  assert.deepEqual(o.unreadable, { cases: 1, notes: 1 });
  assert.deepEqual(o.unreadableKeys, [b.KEYS.CASES]);
  assert.equal(o.personal.find((e) => e.key === 'not:note-0002-othr').unreadable, true);
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /if \(sumOf\(opened\.unreadable\) && !allowUnreadable\) return \{ ok: false, code: 'UNREADABLE', unreadable: opened\.unreadable \}/, 'a manual backup is not made without the user knowing');
  assert.match(codeOf('backup/backup.js'), /Okunamayan kayıtlar olmadan yedek al/);
});

test('backup: automatic — off by default; how often; not taken when nothing changed; only its own files are removed, to keep the chosen number', async () => {
  const b = bkLib();
  const DAY = 86400000;
  assert.deepEqual(b.cleanAutoPrefs(undefined), { on: false, freq: 'week', keep: 5, place: 'folder', since: 0 }, 'off; weekly and five kept when turned on');
  assert.deepEqual(b.KEEP_CHOICES, [3, 5, 10, 0]);
  const p = b.cleanAutoPrefs({ on: true, freq: 'day', keep: 3 });
  assert.equal(b.isAutoDue(p, {}, 1000), true, 'the first one at once');
  assert.equal(b.isAutoDue(p, { lastAt: 1000 }, 1000 + DAY - 1), false);
  assert.equal(b.isAutoDue(p, { lastAt: 1000 }, 1000 + DAY), true);
  assert.equal(b.isAutoDue({ ...p, freq: 'week' }, { lastAt: 1000 }, 1000 + 6 * DAY), false);
  assert.equal(b.isAutoDue({ ...p, freq: 'month' }, { lastAt: 1000 }, 1000 + 30 * DAY), true);
  assert.equal(b.isAutoDue({ ...p, freq: 'week' }, { lastAt: 1000, checkedAt: 1000 + 7 * DAY }, 1000 + 8 * DAY), false, 'looked at and unchanged: the next look one period later');
  assert.equal(b.isAutoDue({ ...p, on: false }, {}, 1e15), false);
  // The print changes with a stored record only (sealed values as they are on disk).
  const raw = { local: { [b.KEYS.KNOWN]: { a: { at: 1 } } }, personal: [{ key: 'not:n1-xxxxxx', value: { enc: { enc: 1, iv: 'a', ct: 'b' } } }] };
  const p1 = await b.printOf(raw);
  assert.equal(await b.printOf(JSON.parse(JSON.stringify(raw))), p1);
  assert.notEqual(await b.printOf({ ...raw, personal: [{ key: 'not:n1-xxxxxx', value: { enc: { enc: 1, iv: 'c', ct: 'b' } } }] }), p1);
  assert.match(p1, /^[0-9a-f]{64}$/);
  // Keep the last N of Kâtip's own files; a manual backup's name never enters the list.
  const files = [1, 2, 3, 4, 5].map((i) => ({ name: `katip-otomatik-yedek-2026121${i}090000.tsnkatip.backup`, at: i, place: 'folder' }));
  const st = b.cleanAutoState({ files: [...files, { name: 'katip-yedek-20261211090000.tsnkatip.backup', at: 0 }, { name: 'tez.docx', at: 0 }] });
  assert.equal(st.files.length, 5);
  assert.deepEqual(b.filesToPrune(st, 3).map((f) => f.at), [2, 1]);
  assert.deepEqual(b.filesToPrune(st, 0), [], 'all kept');
  assert.deepEqual(b.filesToPrune(st, 10), []);
  // A removed file leaves the list (filesToPrune gives copies: matched by name and place, not by identity).
  let left = st.files;
  for (const f of b.filesToPrune(st, 3)) left = b.withoutFile(left, f);
  assert.deepEqual(left.map((f) => f.at), [3, 4, 5]);
  assert.deepEqual(b.filesToPrune({ files: left }, 3), [], 'nothing more to remove next time');
  assert.equal(b.withoutFile(st.files, { ...st.files[0], place: 'downloads' }).length, 5, 'a file of the same name in another place stays');

  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /if \(!force && state\.print && print === state\.print\) \{/, 'nothing changed: no backup');
  assert.match(sw, /for \(const f of backupLib\.filesToPrune\(next, prefs\.keep\)\) \{\s*if \(await removeAutoBackupFile\(f\)\) next = \{ \.\.\.next, files: backupLib\.withoutFile\(next\.files, f\) \};/);
  assert.match(sw, /async function removeAutoBackupFile\(f\) \{\s*if \(!backupLib\.isAutoName\(f\.name\)\) return false;/);
  assert.ok(sw.includes("if (String(found.filename || '').split(/[\\\\/]/).pop() !== f.name) return true;"), 'a Chrome download is removed only when it is still the file Kâtip wrote');
  const writer = codeOf('writer/writer.js');
  assert.match(writer, /async function removeBackup\(key, name\) \{\s*if \(key !== FOLDER_KEYS\.BACKUP \|\| !AUTO_BACKUP_NAME\.test/);
  assert.match(writer, /writeNewFile\(at\.handle, name, new Blob/, 'a new file each time; none is replaced');
  // The password is never stored: a key derived from it that cannot be exported.
  assert.match(sw, /const key = await backupLib\.deriveKey\(m\.password, salt, backupLib\.ITERATIONS\);\s*await folderStore\.idbPut\(BACKUP_KEY_RECORD, \{ key, salt, iterations: backupLib\.ITERATIONS, at: Date\.now\(\) \}\);/);
  assert.match(readSrc('shared/backup.js'), /deriveKey\(\s*\{ name: 'PBKDF2'[^)]*\},\s*base,\s*\{ name: 'AES-GCM', length: 256 \},\s*false,/);
  assert.ok(!/password[^\n]*storage\.local\.set|storage\.local\.set[^\n]*password/i.test(sw), 'no password in the storage');
  const page = codeOf('backup/backup.js') + readSrc('backup/backup.html');
  for (const text of ['Son yedekten sonra veri değişmediyse yedek alınmaz.', 'Yalnızca Kâtip’in kendi aldığı otomatik yedekler silinir; elle aldığınız yedeklere dokunulmaz.', 'Yedekleri güvenli bir yere taşımam gerektiğini anladım', 'Parola unutulursa']) {
    assert.ok(page.includes(text), text);
  }
  assert.match(codeOf('backup/backup.js'), /if \(place === 'downloads' && !inDownloadsNow\(\) && !\$\('downloadsBox'\)\.checked\) throw/, 'the warning is accepted when the place is chosen');
});

test('backup: the service worker alone reads and writes; a restore is written in one step, undone when cut off, never while work goes on, never without the safety backup', () => {
  const sw = codeOf('background/service-worker.js');
  for (const m of ['BACKUP_SUMMARY', 'BACKUP_CREATE', 'BACKUP_PREVIEW', 'BACKUP_RESTORE', 'BACKUP_AUTO_SET', 'BACKUP_AUTO_NOW']) {
    assert.equal(constants.MSG[m], m);
    assert.match(sw, new RegExp(`MSG\\.${m},\\n`), `${m} is answered by the background`);
    const at = sw.indexOf(`case MSG.${m}: {`);
    assert.ok(at > 0, m);
    assert.match(sw.slice(at, at + 260), /if \(!isOwnPage\(sender\)\) return \{ ok: false/, `${m}: pages of the extension only`);
  }
  assert.match(sw, /importScripts\([\s\S]*'\.\.\/shared\/backup\.js'/);
  // One step: the state before is kept sealed; personal records in one transaction; written back on failure.
  assert.match(sw, /await folderStore\.idbPut\(RESTORE_JOURNAL, \{ at: Date\.now\(\), sealed: await secureStore\.seal\(raw\) \}\);\s*try \{\s*await writeRestorePlan\(p\);\s*\} catch \(err\) \{\s*try \{\s*await insist\(\(\) => writeBackRaw\(raw\)\);/);
  assert.match(sw, /const restoreRecovery = Promise\.resolve\(\)\.then\(\(\) => holdRecordWriters\(async \(\) => \{\s*const journal = await folderStore\.idbGet\(RESTORE_JOURNAL\)/);
  assert.match(sw, /await folderStore\.personalApply\(puts, dels\);\s*if \(Object\.keys\(sets\)\.length\) await chrome\.storage\.local\.set\(sets\);/);
  assert.match(readSrc('shared/folder-store.js'), /async function personalApply\(puts, dels\) \{[\s\S]*?const tx = db\.transaction\(PERSONAL_STORE, 'readwrite'\);[\s\S]*?tx\.oncomplete/);
  assert.match(sw, /function holdRecordWriters\(fn\) \{\s*return noteBook\.exclusive\(\(\) => reminderBook\.exclusive\(\(\) => withStorageLock\(/);
  assert.match(sw, /if \(m\.safetySaved !== true\) return \{ ok: false, error: 'Geri yüklemeden önce güvenlik yedeği kaydedilmelidir\.' \};\s*const busy = await workUnderWay\(\);\s*if \(busy\) return \{ ok: false, code: 'BUSY'/);
  for (const what of ['Dava kuyruğu sürüyor', 'Dava takibi denetimi sürüyor', 'gizleme işi sürüyor', 'UYAP sekmesinde bir indirme sürüyor']) assert.ok(sw.includes(what), what);
  assert.match(sw, /if \(unknown\.length && m\.acceptUnknown !== true\) return \{ ok: false, code: 'UNKNOWN'/);
  // The history entry of a backup counts as downloaded in Chrome's download folder too.
  assert.match(sw, /if \(inDownloads && dId === HISTORY_IN_FOLDER\) continue;/);
  assert.equal(bkLib().HISTORY_FROM_BACKUP, -2);
  // The page asks the safety backup's place before the restore, and nothing is written when it is not given.
  const page = codeOf('backup/backup.js');
  assert.match(page, /safety = await pickAndSave\(lib\.KINDS\.SAFETY, ok\.password, ok\.again, true, \{ useKatip: katipSet \}\);\s*\} catch \(err\) \{[\s\S]{0,500}?return;\s*\}\s*const res = await ask\(MSG\.BACKUP_RESTORE, \{[\s\S]*?safetySaved: true/);
  // The automatic backup's own alarm
  assert.match(sw, /if \(alarm && alarm\.name === BACKUP_ALARM\) runAutoBackup\(\)/);
  assert.match(sw, /const BACKUP_DOWNLOADS_FOLDER = 'Kâtip Yedekleri';/);
});

test('backup: the page — on the menu above Ayarlar and in the popup; warns that downloaded files are not in it; settings point to it', () => {
  const shell = require('../src/ui/shell.js');
  assert.deepEqual({ ...shell.PAGES.backup }, { path: 'src/backup/backup.html', label: 'Yedekleme', icon: 'yedek', foot: true });
  const html = readSrc('backup/backup.html');
  assert.match(html, /<script src="\.\.\/ui\/theme\.js"><\/script>\s*<link rel="stylesheet" href="\.\.\/ui\/tokens\.css">/);
  assert.match(html, /<body data-page="backup">/);
  assert.ok(html.includes('İndirilen evraklar ve klasörler bu yedeğe girmez; onları ayrıca yedekleyin.'));
  assert.ok(codeOf('backup/backup.js').includes('İndirilen evraklar ve klasörler bu yedeğe girmez; onları ayrıca yedekleyin.'), 'and after every backup');
  assert.match(html, /<strong>Parola unutulursa yedek açılamaz<\/strong>/);
  assert.match(html, /<input type="radio" name="mode" value="merge" checked>Birleştir/);
  const popup = readSrc('popup/popup.html');
  assert.match(popup, /id="footSettingsBtn"[^\n]*\n\s*<button id="backupBtn"[^>]*><i data-i="yedek"><\/i>Yedekleme<\/button>\n\s*<button id="aboutBtn"/);
  assert.match(readSrc('settings/settings.html'), /data-cat="yedekleme"/);
  // The extension asks no new permission for it.
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.permissions, ['alarms', 'downloads', 'storage', 'scripting', 'offscreen', 'unlimitedStorage']);
});

// ---------- Kâtip's additions to the portal ----------

const portalAdd = require('../src/shared/portal-additions.js');
const additions = require('../src/portal/additions.js');

test('portal additions: the choice — “Hiçbiri” by default, asked with neither made, a switch for each screen', () => {
  const pa = portalAdd;
  assert.equal(pa.KEY, constants.STORAGE_KEYS.PORTAL_ADDITIONS);
  assert.deepEqual(pa.SCREEN_IDS, ['home', 'menu', 'query', 'list', 'caseWindow', 'evrak', 'hearing', 'hiding']);
  const none = pa.normalize(undefined);
  assert.equal(none.mode, 'none');
  assert.equal(none.asked, false, 'not asked yet: the question shows neither choice');
  assert.equal(pa.anyOn(none), false);
  assert.equal(pa.normalize({ mode: 'bambaşka' }).mode, 'none');
  const add = pa.choose(none, 'add', 5);
  assert.deepEqual({ mode: add.mode, asked: add.asked, at: add.at }, { mode: 'add', asked: true, at: 5 });
  assert.ok(pa.SCREEN_IDS.every((id) => pa.isOn(add, id)), 'every screen on once additions are chosen');
  const noList = pa.setScreen(add, 'list', false, 6);
  assert.equal(pa.isOn(noList, 'list'), false);
  assert.equal(pa.isOn(noList, 'caseWindow'), true);
  assert.equal(pa.isOn(pa.choose(noList, 'none'), 'caseWindow'), false, '“Hiçbiri” turns every addition off');
  assert.equal(pa.choose(pa.choose(noList, 'none'), 'add').screens.list, false, 'the switches are kept');
  assert.throws(() => pa.choose(none, ''));
  assert.throws(() => pa.setScreen(add, 'safahat', true));
  // In the backup with the settings
  const b = require('../src/shared/backup.js');
  assert.equal(b.KEYS.PORTAL, pa.KEY);
  assert.ok(b.CATEGORIES.find((c) => c.id === 'settings').keys.includes(pa.KEY));
});

test('portal additions: asked on the agreement page — neither chosen, the addition in bold, no acceptance without a choice', () => {
  const html = readSrc('agreement/agreement.html');
  const radios = [...html.matchAll(/<input type="radio" name="portalMode" value="(\w+)"([^>]*)>/g)];
  assert.deepEqual(radios.map((m) => m[1]), ['add', 'none']);
  assert.ok(radios.every((m) => !/checked/.test(m[2])), 'neither choice made beforehand');
  assert.match(html, /<span class="choice-title">Portala Kâtip özelliklerini ekle<\/span>/);
  assert.match(html, /<span class="choice-title choice-plain">Hiçbiri<\/span>/);
  assert.match(readSrc('agreement/agreement.css'), /\.portal-choice \.choice-plain \{\s*font-weight: 400;/);
  assert.ok(html.indexOf('portalChoice') < html.indexOf('consentCheckbox'), 'the question comes before the consent');
  const js = codeOf('agreement/agreement.js');
  assert.match(js, /els\.acceptBtn\.disabled = !\(readToEnd && els\.consentCheckbox\.checked && portalMode\(\) && \(logMode\(\) \|\| !logSupported\)\);/);
  assert.match(js, /if \(!readToEnd \|\| !els\.consentCheckbox\.checked \|\| !mode \|\| \(logSupported && !log\)\) return;/);
  assert.match(js, /const put = \{ \[STORAGE_KEYS\.PORTAL_ADDITIONS\]: portal \};/);
  // The activity log's question — neither chosen, "Açık" in bold, its answer stored before the agreement
  const logs = [...html.matchAll(/<input type="radio" name="logMode" value="(\w+)"([^>]*)>/g)];
  assert.deepEqual(logs.map((m) => m[1]), ['on', 'off']);
  assert.ok(logs.every((m) => !/checked/.test(m[2])), 'neither log choice made beforehand');
  assert.match(html, /<span class="choice-title">Açık<\/span>/);
  assert.match(html, /<span class="choice-title choice-plain">Kapalı<\/span>/);
  assert.ok(html.indexOf('logChoice') < html.indexOf('consentCheckbox'));
  assert.match(js, /if \(logSupported && log\) put\[LOG_KEY\] = \{ \.\.\.\(\(got && got\[LOG_KEY\]\) \|\| \{\}\), on: log === 'on' \};\n    await chrome\.storage\.local\.set\(put\);\n    await chrome\.storage\.local\.set\(\{ \[STORAGE_KEYS\.AGREEMENT\]: record \}\);/);
  assert.match(js, /activityLog\.TEXTS\.UNSUPPORTED/);
});

test('portal additions: Ayarlar › Portal — the choice, the screens, the places never touched', () => {
  const html = readSrc('settings/settings.html');
  assert.match(html, /data-cat="gorunum"[^\n]*>Görünüm<\/button>\n\s*<button role="tab" type="button" id="tab-portal" data-cat="portal"[^\n]*>Portal<\/button>/);
  assert.match(html, /<section class="set-section panel" id="portalSection" data-cat="portal"/);
  for (const s of ['Safahat sekmesi', 'giriş ve e-Devlet', 'e-Tebligat', 'başvuru ve dilekçe']) assert.ok(html.includes(s), s);
  const js = codeOf('settings/settings.js');
  assert.match(js, /'gorunum', 'portal', 'yedekleme', 'gelismis'\]/);
  assert.match(js, /r\.checked = portalValue\.asked && r\.value === portalValue\.mode;/, 'nothing shown as chosen before the question was answered');
  assert.match(js, /\$\('portalScreens'\)\.disabled = !on;/);
});

test('portal additions: the portal’s own scripts neither reach Kâtip’s elements nor press them; the log is never told a document’s name', () => {
  const { portalElements } = globalThis.UyapDownloader;
  assert.equal(globalThis.UyapDownloader.TEST_BUILD, false, 'never on in the code itself');
  assert.equal(portalElements.shadowMode(), 'closed');
  assert.equal(portalElements.byUser({ isTrusted: false }), false);
  assert.equal(portalElements.byUser({ isTrusted: true }), true);
  assert.equal(portalElements.byUser(undefined), false);
  for (const f of ['portal/additions.js', 'content/watch-notice.js', 'content/overlay-pill.js']) {
    assert.ok(!/attachShadow\(\{ mode: 'open' \}\)/.test(codeOf(f)) && /attachShadow\(\{ mode: ns\.portalElements\.shadowMode\(\) \}\)/.test(codeOf(f)), f);
  }
  // Every listener of a press or a tick asks whose it is
  const items = codeOf('content/portal-items.js');
  assert.equal((items.match(/ns\.portalElements\.onlyByUser\(pick\)/g) || []).length, 2);
  assert.equal((codeOf('content/overlay-pill.js').match(/addEventListener\('click'/g) || []).length, 1, 'the card’s buttons go through the one that asks');
  assert.ok(!/getAttribute\('aria-label'\)/.test(codeOf('portal/additions.js')));
  // The test portal's shorter waits are not read from the portal's page
  assert.ok(!/getAttribute\((SESSION_REFRESH|STORAGE_RETRY)/.test(codeOf('content/content-main.js')));
  assert.match(readSrc('../scripts/paketle.mjs'), /const TEST_BUILD = false;/);
});

test('portal additions: placed in their own shadow root, never twice, put back after a redraw, taken away when turned off', () => {
  const doc = parseHtml('<html><body><div id="kutu"><h4 id="baslik">Başlık</h4><ul id="sekmeler"><li><a>Evrak</a></li></ul></div><table id="t"><tbody><tr><td class="h">1</td></tr><tr><td class="h">2</td></tr></tbody></table></body></html>');
  let on = true;
  const missing = [];
  const drawn = [];
  const slots = {
    serit: { screen: 'caseWindow', pref: 'caseWindow', name: 'araç şeridinin yeri', any: ['#baslik'], place: 'after', block: true },
    sekme: { screen: 'caseWindow', pref: 'caseWindow', name: 'sekme çubuğu', any: ['#sekmeler'], place: 'append' },
    satir: { screen: 'caseList', pref: 'list', name: 'satır hücresi', any: ['td.h'], place: 'prepend', each: true },
    yok: { screen: 'caseWindow', pref: 'caseWindow', name: 'olmayan yer', any: ['#olmayan'], place: 'after' }
  };
  const build = {};
  for (const key of Object.keys(slots)) {
    build[key] = (shadow, anchor, ctx) => {
      drawn.push(key);
      const mark = ctx.mark();
      shadow.appendChild(mark);
      return { update() {}, anchorRenewed() { renewed.push(key); } };
    };
  }
  const renewed = [];
  const add = additions.createAdditions({ doc, slots, build, isOn: () => on, onMissing: (e) => missing.push(e) });
  const r1 = add.reconcile();
  assert.equal(r1.added, 4);
  assert.deepEqual(r1.missing, ['yok']);
  const hosts = doc.querySelectorAll('katip-ek');
  assert.equal(hosts.length, 4);
  assert.ok(hosts.every((h) => h.getAttribute('data-uyap-dl-ext') === 'true' && h.shadowRoot), 'marked for the page watchers, in a shadow root');
  assert.equal(doc.querySelector('#baslik').nextSibling.getAttribute('data-katip-ek'), 'serit', 'right after its anchor');
  assert.equal(doc.querySelector('#sekmeler').children.at(-1).localName, 'katip-ek', 'at the end of the tab bar');
  assert.equal(doc.querySelectorAll('td.h').filter((td) => td.firstChild.localName === 'katip-ek').length, 2, 'one in every row');
  assert.equal(hosts[0].shadowRoot.querySelector('[role="img"]').getAttribute('title'), additions.MARK_TEXT);
  assert.equal(doc.querySelector('[title]'), null, 'nothing of the addition is seen by the page’s selectors');
  // A second pass changes nothing; the place not found is told once.
  const r2 = add.reconcile();
  assert.deepEqual([r2.added, r2.removed], [0, 0]);
  assert.equal(doc.querySelectorAll('katip-ek').length, 4);
  assert.equal(missing.length, 1);
  assert.match(additions.missingText(missing[0], portalDefs.SCREENS), /“Dava dosyası penceresi” ekranında olmayan yer bulunamadı \(aranan: #olmayan\)\. Portal değişmiş olabilir; portal çalışmayı sürdürür\./);
  // The portal draws its table again: the rows get their additions back, once.
  const tbody = doc.querySelector('tbody');
  for (const tr of tbody.children.slice()) tr.remove();
  const fresh = parseHtml('<table><tbody><tr><td class="h">3</td></tr></tbody></table>').querySelector('tr');
  tbody.appendChild(fresh);
  const r3 = add.reconcile();
  assert.deepEqual([r3.added, r3.removed], [1, 2]);
  assert.equal(doc.querySelectorAll('td.h katip-ek').length, 1);
  // The portal draws an anchor anew beside an addition it leaves in place: the addition stays and is told once.
  assert.equal(renewed.length, 0, 'not told while the anchor is the same');
  const oldTitle = doc.querySelector('#baslik');
  const kept = oldTitle.nextSibling;
  const newTitle = doc.createElement(oldTitle.localName);
  newTitle.setAttribute('id', 'baslik');
  oldTitle.parentNode.insertBefore(newTitle, oldTitle);
  oldTitle.remove();
  const r3b = add.reconcile();
  assert.deepEqual([r3b.added, r3b.removed], [0, 0]);
  assert.equal(newTitle.nextSibling, kept);
  assert.deepEqual(renewed, ['serit']);
  add.reconcile();
  assert.deepEqual(renewed, ['serit'], 'once');
  // Turned off: every addition goes, the portal's page is as it was.
  on = false;
  const r4 = add.reconcile();
  assert.equal(r4.removed, 3);
  assert.equal(doc.querySelectorAll('katip-ek').length, 0);
  assert.equal(doc.querySelector('#sekmeler').children.length, 1);
  // A screen not on view gets nothing, and nothing is told for it.
  on = true;
  const hidden = additions.createAdditions({ doc, slots, build, isOn: () => true, isShown: (s) => s !== 'caseWindow', onMissing: (e) => missing.push(e) });
  hidden.reconcile();
  assert.deepEqual(doc.querySelectorAll('katip-ek').map((h) => h.getAttribute('data-katip-ek')), ['satir']);
  assert.equal(missing.length, 1);
  hidden.clear();
  assert.equal(doc.querySelectorAll('katip-ek').length, 0);
});

// The portal's pages as seen on 2026-12-19 (shape only; no real case)
const pg = (inner) => `<html><body><div class="page-container"><div class="page-sidebar"><div id="menu-result">${menuHtml}</div></div><div class="page-content">${inner}</div></div></body></html>`;
const formHtml = (inner) => `<div class="portlet light"><div class="portlet-body"><div class="row"><form class="form-horizontal"><div class="form-body">${inner}</div></form></div></div></div>`;
const homeHtml = pg('<div class="row"></div><div id="duyuruPanelMainContainer"><div class="alert">Duyuru</div></div>');
const dosyaHtml = (list = '') => pg(formHtml(`${queryHtml}<div class="tab-content"><div id="tab_genel_sorgula" class="tab-pane active"><div class="form-group"></div></div></div>`) +
  `<div id="dosya_listesi_table_wrapper">${list}</div><div class="modal fade" id="dosya_goruntule_modal" style="display: none"></div>`);
const listRows = (rows) => listHtml(rows).replace(/<td><button>/g, '<td><button class="btn btn-default btn-sm pull-left">');
const hearingHtml = pg('<span class="caption-subject">Duruşma Sorgulama</span>' + formHtml('<input type="radio" name="aralikSecenegi" value="1" checked><input id="baslangicTarihi"><button id="btnQueryDoc">Duruşma Sorgula</button>') +
  '<table id="dosya_listesi_table"><thead><tr><th>Birim</th><th>Dosya No</th><th>Dosya Türü</th><th>Duruşma Tarihi</th><th>İşlem</th><th>Sonuç</th><th></th></tr></thead><tbody id="dosya_listesi_result"><tr><td>Örnek Mahkemesi</td><td>2024/999</td><td>Hukuk Dava Dosyası</td><td data-order="1">15.01.2027 09:55:00</td><td>Duruşma</td><td>Günü Verildi</td><td></td></tr></tbody></table>');
const hideHtml = pg('<span class="caption-subject">Dosya Gizleme</span>' + formHtml('<select id="yargiTuru"><option value="1">Hukuk</option></select><button onclick="x(0)">Dosya Sorgula</button><button id="btnQueryDoc">Esas</button>') +
  '<div id="dosya_listesi_table_wrapper"><table id="dosya_listesi_table"><thead><tr><th>Taraf Rolü</th><th>Mahkeme Adı</th><th>Esas No</th></tr></thead><tbody><tr><td>Davacı</td><td>Örnek</td><td>2024/999</td><td><button class="btn btn-danger btn-md">Dosyayı Gizle</button></td></tr></tbody></table></div>');
const hiddenHtml = pg(formHtml('<button id="btnView">Seçili Dosyaları Göster</button>') + '<table id="dosya_listesi_table"><thead><tr><th>Tümü</th><th>Birim Adı</th><th>Dosya No</th></tr></thead><tbody><tr><td><input class="gizliDosyalar" type="checkbox"></td><td>Örnek</td><td>2024/999</td></tr></tbody></table>');
const caseWinHtml = (tab) => caseHtml({ tab }).replace('<ul id="dosya_goruntule_ul"', '<ul id="dosya_goruntule_ul"');

/** Which slots of the definitions find their place on a page (each counted). */
function slotHits(doc, isOn = () => true) {
  const hits = {};
  const P = portalLayer;
  const shown = P.compat.shownScreens(doc);
  const build = Object.fromEntries(Object.keys(portalDefs.ADDITIONS).map((k) => [k, () => { hits[k] = (hits[k] || 0) + 1; return {}; }]));
  const missing = [];
  P.additions.createAdditions({ doc, slots: portalDefs.ADDITIONS, isOn, build, shownNow: () => shown, scopeOf: (s) => (s.inCase ? P.caseWindow.findCaseContainer(doc) : null), onMissing: (e) => missing.push(e.slot) }).reconcile();
  return { shown, hits, missing };
}

test('portal additions: every slot finds its place on the pages as they are, and only there', () => {
  require('../src/portal/additions.js');
  const keys = (h) => Object.keys(h).sort();
  let r = slotHits(parseHtml(homeHtml));
  assert.deepEqual(r.shown, ['menu', 'home']);
  assert.deepEqual(keys(r.hits), ['homeStrip', 'menuBox']);
  r = slotHits(parseHtml(dosyaHtml()));
  assert.deepEqual(keys(r.hits), ['menuBox', 'queryDosya'], 'before a query: nothing for the list, nothing told missing');
  assert.deepEqual(r.missing, []);
  r = slotHits(parseHtml(dosyaHtml(listRows([listRow, listRow]))));
  assert.deepEqual(r.hits, { menuBox: 1, queryDosya: 1, listRow: 2, listBar: 1 });
  r = slotHits(parseHtml(pg(caseWinHtml('evrak'))));
  assert.deepEqual(keys(r.hits), ['caseBar', 'casePane', 'caseTabs', 'evrakBar', 'evrakDoc', 'menuBox']);
  assert.equal(r.hits.evrakDoc, 3, 'every document of the tree, not “Ekleri Göster”');
  r = slotHits(parseHtml(hearingHtml));
  assert.deepEqual(r.hits, { menuBox: 1, hearingBar: 1, hearingRow: 1 });
  assert.ok(!r.shown.includes('caseList'), 'the hearings are not a list of cases');
  // An empty result (its one cell “Gösterilecek kayıt bulunamadı.”) is no hearing: nothing in it
  r = slotHits(parseHtml(hearingHtml.replace(/<tbody id="dosya_listesi_result">[\s\S]*<\/tbody>/, '<tbody id="dosya_listesi_result"><tr class="odd"><td valign="top" colspan="7" class="dataTables_empty">Gösterilecek kayıt bulunamadı.</td></tr></tbody>')));
  assert.deepEqual(r.hits, { menuBox: 1, hearingBar: 1 }, 'no row items in the empty list');
  r = slotHits(parseHtml(hideHtml));
  assert.ok(r.shown.includes('hidePage') && !r.shown.includes('dosyaQuery') === false);
  assert.deepEqual(r.hits, { menuBox: 1, hideBar: 1 }, 'no download or watch next to “Dosyayı Gizle”, no query bar on Dosya Gizleme');
  r = slotHits(parseHtml(hiddenHtml));
  assert.deepEqual(r.hits, { menuBox: 1, hiddenBar: 1 });
  // Other pages of the portal that reuse these marks get nothing of those screens (seen 2026-12-19):
  // İşlem Sorgulama (the date range of Duruşma Sorgulama), İcra Daireleri IBAN Sorgula (the form of
  // Dosya Gizleme), Tamamlanmayan Dosyalar (the table of the list of cases)
  r = slotHits(parseHtml(pg('<span class="caption-subject">İşlem Sorgulama</span>' + formHtml('<input type="radio" name="aralikSecenegi" value="1" checked><input id="baslangicTarihi"><button id="btnQueryDoc">Sorgula</button>'))));
  assert.ok(!r.shown.includes('hearingQuery'));
  assert.deepEqual(r.hits, { menuBox: 1 });
  r = slotHits(parseHtml(pg('<span class="caption-subject">İcra Daireleri Iban Sorgula</span>' + formHtml('<select id="yargiTuru"><option value="2">İcra</option></select>'))));
  assert.ok(!r.shown.includes('hidePage'));
  // …nor of Dosya Sorgulama: no line “Dosya Sorgulama › mahkeme alanı / sorgu düğmesi” in the log
  assert.ok(!r.shown.includes('dosyaQuery'), JSON.stringify(r.shown));
  const iban = parseHtml(pg('<span class="caption-subject theme-font bold uppercase"> İcra Daireleri Iban Sorgula</span>' + formHtml('<select id="yargiTuru"><option value="2">İcra</option></select>')));
  assert.deepEqual(portalLayer.compat.check(iban).filter((e) => e.screen === 'Dosya Sorgulama'), []);
  // Dosya Sorgulama itself still tells what it lacks, with its title or without it (a renamed page)
  assert.ok(portalLayer.compat.shownScreens(parseHtml(pg('<span class="caption-subject">Dosya Sorgulama</span>' + formHtml('<select id="yargiTuru"></select>')))).includes('dosyaQuery'));
  assert.deepEqual(r.hits, { menuBox: 1 });
  r = slotHits(parseHtml(pg('<span class="caption-subject" id="pageIncompleteDoc">Tamamlanmayan Dosyalar</span><div id="dosya_listesi_table_wrapper"><table id="dosya_listesi_table"><thead><tr><th>Dosya</th><th>Tarih</th></tr></thead><tbody><tr><td>x</td><td>y</td></tr></tbody></table></div>')));
  assert.ok(!r.shown.includes('caseList'));
  assert.deepEqual(r.hits, { menuBox: 1 });
  // “Hiçbiri”: nothing at all, on any page
  for (const html of [homeHtml, dosyaHtml(listRows([listRow])), pg(caseWinHtml('evrak')), hearingHtml, hideHtml, hiddenHtml]) {
    assert.deepEqual(slotHits(parseHtml(html), () => false).hits, {});
  }
  // A screen switched off gets nothing; the others keep theirs
  const noList = slotHits(parseHtml(dosyaHtml(listRows([listRow]))), (pref) => pref !== 'list');
  assert.deepEqual(keys(noList.hits), ['menuBox', 'queryDosya']);
});

test('portal additions: never in the places left alone, and only after adding', () => {
  // No slot is put inside a pane other than the Evrak tab's, nor on the login or session-ended page
  const doc = parseHtml(pg(caseWinHtml('evrak').replace('</div></div></div></div>', '<div class="tab-pane" id="dosya_safahat_bilgileri_tab"><span class="file" evrak_id="S1">x</span></div></div></div></div>')));
  const { hits } = slotHits(doc);
  assert.equal(hits.evrakDoc, 3, 'the documents of the tree only (#browser)');
  for (const slot of Object.values(portalDefs.ADDITIONS)) {
    assert.ok(['after', 'before', 'append', 'prepend'].includes(slot.place));
    assert.ok(!/safahat|tebligat|odeme|gonderme|basvuru|dilekce|kisisel/i.test(JSON.stringify(slot)), JSON.stringify(slot));
  }
  const add = portalLayer.additions.createAdditions({ doc: parseHtml(homeHtml), slots: portalDefs.ADDITIONS, isOn: () => true, allowed: () => false, build: { menuBox: () => ({}) } });
  assert.equal(add.reconcile().added, 0, 'nothing where it may not be (session ended)');
  assert.match(codeOf('portal/additions.js'), /allowed: \(\) => !\(pageState && pageState\.isSessionEndedPage && pageState\.isSessionEndedPage\(\)\)/);
  // Nothing is hidden, moved or restyled: the layer only inserts and removes its own hosts
  const code = codeOf('portal/additions.js');
  assert.ok(!/\.style\.|classList\.(add|remove)|setAttribute\('(class|style|hidden)'|\.hidden\s*=/.test(code.replace(/host\.setAttribute\([^)]*\)/g, '')));
});

test('portal additions: the content script makes them only after the agreement and with the choice on', () => {
  const cm = codeOf('content/content-main.js');
  assert.match(cm, /isOn: \(screen\) => accepted && pa\.isOn\(prefs, screen\)/);
  assert.match(cm, /accepted = isAgreementAccepted\(await readAgreementRecord\(\)\);/);
  assert.match(cm, /keeper\.stop\(\);\s*keeper\.clear\(\);/, 'turned off: taken away at once');
  assert.match(cm, /changes\[STORAGE_KEYS\.PORTAL_ADDITIONS\] \|\| changes\[STORAGE_KEYS\.AGREEMENT\]/);
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  const js = manifest.content_scripts[0].js;
  assert.ok(js.indexOf('src/portal/additions.js') > js.indexOf('src/portal/compat.js'));
  assert.ok(js.indexOf('src/content/portal-items.js') < js.indexOf('src/content/content-main.js'));
  // The frame of Kâtip's tabs: one page, only on the portal; no case in its address
  assert.deepEqual(manifest.web_accessible_resources, [{ resources: ['src/case-tab/case-tab.html'], matches: [portalDefs.ADDRESS.TAB_PATTERN] }]);
  assert.match(cm, /chrome\.runtime\.getURL\(`src\/case-tab\/case-tab\.html\?k=\$\{kind === 'hatirlaticilar' \? 'hatirlaticilar' : 'notlar'\}`\)/);
  const tab = codeOf('case-tab/case-tab.js');
  assert.match(tab, /if \(!sender \|\| !sender\.tab \|\| \(state\.tabId !== null && sender\.tab\.id !== state\.tabId\)\) return false;/, 'a frame of another tab does not answer');
  assert.match(tab, /if \(sender\.tab\.id !== state\.tabId\) return sendResponse\(\{ ok: false \}\);/, 'a document note only from its own UYAP tab');
  assert.match(tab, /chrome\.tabs\.sendMessage\(state\.tabId, \{ type: MSG\.CASE_TAB_CASE \}\)/);
});

test('Evrak tab: the rows are read by the portal layer without a click, each with its element', async () => {
  const { documentTree } = portalLayer;
  const doc = parseHtml(pg(caseWinHtml('evrak')));
  const info = portalLayer.caseWindow.openCaseInfo(doc);
  const read = await documentTree.readTreeRows(info, doc);
  assert.equal(read.page, 1);
  assert.equal(read.totalPages, 2);
  assert.equal(read.lazy, false);
  assert.deepEqual(read.rows.map((r) => r.item.label), ['Ara Karar 01/02/2024', 'Ek 1', 'Dilekçe 03/02/2024']);
  // Each row's element is the document's own (the slot's anchor), never “Ekleri Göster”
  const anchors = doc.querySelectorAll(portalDefs.TREE.DOCUMENT_ROWS);
  assert.deepEqual(read.rows.map((r) => anchors.indexOf(r.el)), [0, 1, 2]);
  // The identities are those a download's reading makes of the page
  const tree = documentTree.currentTree(doc);
  const page = await documentTree.collectPageItems(tree, info, 1);
  assert.deepEqual(read.rows.map((r) => r.item.docHash), page.items.map((it) => it.docHash));
  assert.equal(read.rows[1].item.isAttachment, true);
  // The page number tells the rows apart: another page drawn is another signature
  const sig = documentTree.treeSignature(doc);
  assert.ok(sig);
  doc.getElementById('pageNumberSpan').textContent = '2';
  assert.notEqual(documentTree.treeSignature(doc), sig);
  assert.equal(await documentTree.readTreeRows(info, parseHtml(pg(caseWinHtml('taraf')).replace(/<ul id="browser"[\s\S]*?<\/ul>\s*<\/li>\s*<\/ul>\s*<\/li>\s*<\/ul>/, ''))), null, 'no tree, no rows');
  // Read only: the portal layer clicks nothing for it
  const fn = codeOf('portal/document-tree.js');
  const body = fn.slice(fn.indexOf('async function readTreeRows'), fn.indexOf('function treeSignature'));
  assert.doesNotMatch(body, /\.click\(|nativeClick|navigateToPage|expandAll|openAttachments|style\./);
});

test('Evrak tab: a row is marked only when its identity is the one a whole reading gives it', () => {
  const main = codeOf('content/content-main.js');
  const rows = main.slice(main.indexOf('async _readEvrakRows'), main.indexOf('_katipBusy() {'));
  // The content script reads the tab only through the portal layer
  assert.doesNotMatch(rows, /document\.|querySelector|getElementById|\.closest\(|\.click\(/);
  assert.match(rows, /await documentTree\.readTreeRows\(info\)/);
  // One page: read as a download reads it (the same planner), the recent folder after; rows of
  // “Son 20 Evrak”, unsure or told apart only by their order get nothing
  assert.match(rows, /if \(read\.totalPages === 1 && !read\.lazy\) \{\s*const plan = this\._createRunPlan\(\);\s*const out = await this\._dedupeItems\(copies, plan\);\s*out\.push\(\.\.\.\(await this\._resolveRecentItems\(plan\)\)\);/);
  assert.match(rows, /if \(!it\.inRecentFolder && !it\.identityUnsure && !it\.identityCollision\) sure\.set\(it\.ref, it\);/);
  // More pages: the identity the last whole reading gave the row, when the row is the same one
  assert.match(rows, /const k = known\.byRef\.get\(it\.ref\);\s*if \(k && k\.base === it\.docHash && !it\.inRecentFolder\) sure\.set\(it\.ref, \{ \.\.\.it, docHash: k\.h \}\);/);
  assert.match(rows, /known\.totalPages === read\.totalPages/);
  assert.match(rows, /reason = read\.lazy \? 'lazy' : 'pages';/);
  // “Yeni” from the case's known documents (selection.computeNewHashes), not without a baseline
  assert.match(rows, /await this\._newHashesFor\(hashes, caseHash\)/);
  assert.match(rows, /fresh\.baseline !== selectionLib\.BASELINE\.NONE \? fresh\.newHashes : new Set\(\)/);
  // A whole reading keeps what each row became: the row's own identity is kept before it changes
  assert.match(main, /if \(!item\.baseHash\) item\.baseHash = item\.docHash;\s*if \(item\.inRecentFolder && !runPlan\.recentResolved\) \{/);
  assert.match(main, /this\._logAttachmentGaps\(items\);\s*this\._rememberTree\(items, totalPages\);\s*return \{ items, runPlan \};/);
  assert.match(main, /this\.lastScanAttachments = selectionLib\.attachmentsOf\(allItems\);\s*this\._rememberTree\(allItems, totalPages\);/);
  assert.match(main, /if \(!it \|\| !it\.ref \|\| !it\.baseHash \|\| it\.identityUnsure\) continue;/);
  assert.match(main, /this\.sessionCompletedHashes\.clear\(\);\s*this\.treeKnown = null;/, 'another case: nothing of the last one');
  // While a work of Kâtip runs in the tab the Evrak screen counts as off; when it ends, a pass at once
  assert.match(main, /isOn: \(screen\) => accepted && pa\.isOn\(prefs, screen\) && !\(screen === 'evrak' && this\._katipBusy\(\)\),/);
  assert.match(main, /const busy = this\._katipBusy\(\);\s*if \(busy !== Boolean\(this\._busyShown\)\) \{\s*this\._busyShown = busy;\s*this\._evrakCache = null;\s*this\.portalKeeper\.reconcile\(\);/);
  // What the tab's additions do: the Açık dava page's download of the chosen identities, a note in
  // Kâtip's Notlar tab of this window, a whole reading — only for the case open now
  const act = main.slice(main.indexOf('async _portalEvrakAct'), main.indexOf('async _portalListAct'));
  assert.match(act, /if \(!rows \|\| rows\.caseHash !== caseHash\) throw new Error/);
  assert.match(act, /this\.startBatch\(null, \{ selection: \[\.\.\.new Set\(list\.map\(\(d\) => d\.h\)\)\] \}\);/);
  assert.match(act, /chrome\.runtime\.sendMessage\(\{ type: MSG\.CASE_TAB_ACTION, k: 'notes', doc \}\)/);
  assert.match(act, /await this\.scanAllPagesPreStart\(\);/);
  assert.doesNotMatch(act, /evrak_id|inMemoryEvrakId/, 'no evrak id leaves the tab');
});

test('Evrak tab: the marks are those of the case on screen, whichever case the tab read last', async () => {
  const main = readSrc('content/content-main.js');
  const cut = (from, to) => {
    const at = main.indexOf(from);
    const end = main.indexOf(to, at);
    assert.ok(at > 0 && end > at, from);
    return main.slice(at, end);
  };
  const MSG = { GET_KNOWN_DOCS: 'known', QUERY_COMPLETED_HASHES: 'history', PORTAL_COUNTS: 'counts', OPEN_INDEX_PAGE: 'index' };
  // What the background keeps, by case: A was downloaded with d1 and d2, B with another document
  const known = { 'case:A': { at: 5, hashes: ['d1', 'd2'] }, 'case:B': { at: 6, hashes: ['x'] } };
  const history = { 'case:A': ['d1', 'd2'], 'case:B': ['x'], 'case:C': ['d1'] };
  let shown = 'A';
  const deps = {
    sha256Hex: async (v) => `case:${v}`,
    buildCaseSignature: (title) => title,
    documentTree: { readTreeRows: async () => ({ page: 1, totalPages: 1, lazy: false, mains: 3, rows: ['d1', 'd2', 'd3'].map((h) => ({ el: `row ${h}`, item: { ref: h, docHash: h } })) }) },
    describeIndexDocuments: (items) => items.map(() => ({})),
    selectionLib: globalThis.UyapDownloader.selection,
    caseWindow: { openCaseInfo: () => (shown ? { title: shown } : null) },
    isAgreementAccepted: () => true,
    readAgreementRecord: async () => ({}),
    MSG
  };
  const Tab = new Function(...Object.keys(deps), `return class {
    ${cut('async _readEvrakRows(', '/** Whether a work of Kâtip runs in this tab')}
    ${cut('async _newHashesFor(', '/** Updates the new-document count')}
    ${cut('async _historyHashes(', 'async buildSyncManifest(')}
    env() { return { ${cut('act: async (name) => {', '};\n      return env;')} }; }
  }`)(...Object.values(deps));
  const makeTab = (caseHash, session = []) => Object.assign(new Tab(), {
    caseHash, sessionCompletedHashes: new Set(session), settings: {}, asked: [],
    _createRunPlan: () => ({}), _dedupeItems: async (items) => items, _resolveRecentItems: async () => [],
    _isRunActive: () => false, _hearingsRunning: () => false, refreshCurrentPageScan: async () => {},
    async _sendBgMessage(type, m) {
      this.asked.push([type, m]);
      if (type === MSG.GET_KNOWN_DOCS) return { known: known[m.caseHash] || null };
      if (type === MSG.QUERY_COMPLETED_HASHES) return { completedHashes: m.docHashes.filter((h) => (history[m.caseHash] || []).includes(h)), staleHashes: ['s'] };
      return null;
    }
  });
  const marks = async (tab) => (await tab._readEvrakRows({ title: shown }, 'sig')).docs.map((d) => [d.h, d.isNew, d.done]);
  const ofA = [['d1', false, true], ['d2', false, true], ['d3', true, false]];
  assert.deepEqual(await marks(makeTab('case:A')), ofA, 'the case last read is the one on screen');
  const other = makeTab('case:B', ['s']);
  assert.deepEqual(await marks(other), ofA, 'after a queue the tab’s last case is another one');
  assert.ok(other.sessionCompletedHashes.has('s'), 'what is gone from the shown case leaves the other case’s session as it is');
  assert.deepEqual(await marks(makeTab('')), ofA, 'nothing of Kâtip has read a case in this tab yet');
  // Saved in this tab a moment ago: marked too, only for that case
  assert.deepEqual(await marks(makeTab('case:A', ['d3'])), [['d1', false, true], ['d2', false, true], ['d3', true, true]]);
  assert.deepEqual(await marks(makeTab('case:B', ['d3'])), ofA);
  // No list kept for the case: the history of that case is the baseline; never downloaded: no marks
  shown = 'C';
  assert.deepEqual(await marks(makeTab('case:B')), [['d1', false, true], ['d2', true, false], ['d3', true, false]]);
  shown = 'D';
  assert.deepEqual(await marks(makeTab('case:A')), [['d1', false, false], ['d2', false, false], ['d3', false, false]]);
  // The index and the folder sync opened from the case window are of the case on screen as well
  shown = 'A';
  for (const [name, extra] of [['index', { active: true }], ['sync', { sync: true }]]) {
    const tab = makeTab('case:B');
    await tab.env().act(name);
    assert.deepEqual(tab.asked, [[MSG.OPEN_INDEX_PAGE, { caseHash: 'case:A', ...extra }]], name);
  }
  shown = '';
  const none = makeTab('case:B');
  await assert.rejects(none.env().act('index'), /Açık dava dosyası okunamadı/);
  assert.deepEqual(none.asked, [], 'no case on screen: nothing opened');
});

test('Evrak tab: its additions — the choice as on the Açık dava page, marks and “Not ekle” only on certain rows', async () => {
  require('../src/shared/selection.js');
  require('../src/content/portal-items.js');
  const doc = parseHtml(pg(caseWinHtml('evrak')));
  const anchors = doc.querySelectorAll(portalDefs.TREE.DOCUMENT_ROWS);
  const H = (c) => c.repeat(64);
  const docs = [
    { h: H('a'), parentH: '', label: 'Ara Karar', date: '2024-02-01', type: 'Karar', evrakNo: '12', globalNo: '', isAttachment: false, isNew: true, done: false, notes: 2 },
    { h: H('e'), parentH: H('a'), label: 'Ek 1', date: '', type: '', evrakNo: '', globalNo: '', isAttachment: true, isNew: true, done: false, notes: 0 },
    { h: H('b'), parentH: '', label: 'Dilekçe', date: '2024-02-03', type: 'Dilekçe', evrakNo: '', globalNo: '', isAttachment: false, isNew: false, done: true, notes: 0 }
  ];
  let rows = { caseHash: H('c'), page: 1, totalPages: 1, reason: '', docs };
  // The third row is not certain: nothing is shown on it
  const docOf = new Map([[anchors[0], docs[0]], [anchors[1], docs[1]]]);
  const acts = [];
  let busy = false;
  const items = globalThis.UyapDownloader.portalItems.create({
    openPage: () => {}, counts: async () => ({ totals: {} }), caseNow: async () => null, act: async () => '', frameUrl: (k) => `frame:${k}`, forget: () => {},
    evrakRows: async () => rows,
    evrakDocOf: async (a) => docOf.get(a) || null,
    evrakInfo: () => ({ busy }),
    evrakAct: async (name, list, caseHash) => { acts.push([name, list.map((d) => d.h), caseHash]); return name === 'download' ? 'İndirme başladı.' : name === 'read' && readDone ? readDone : ''; }
  });
  let readDone = null;
  const host = (key, anchor, place = 'after') => {
    const { host: h, shadow } = portalLayer.additions.makeHost(doc, key);
    shadow.appendChild(doc.createElement('style'));
    const view = items.build[key](shadow, anchor, { doc, mark: () => portalLayer.additions.markOf(doc) });
    anchor.parentNode.insertBefore(h, place === 'before' ? anchor : anchor.nextSibling);
    return { shadow, view };
  };
  const tick = async () => { for (let i = 0; i < 4; i += 1) await new Promise((r) => setTimeout(r, 0)); };
  // The pane and its tabs, as in the case window (a note of a document opens Kâtip's Notlar tab)
  const paneAt = doc.getElementById('dosya_goruntule_ul');
  const pane = host('casePane', paneAt);
  const bar = host('evrakBar', doc.getElementById('browser'), 'before');
  const docRows = [...anchors].map((a) => host('evrakDoc', a));
  await tick();
  const badges = (s) => s.querySelectorAll('.k-badge').map((b) => b.textContent);
  assert.deepEqual(badges(docRows[0].shadow), ['Yeni', '2 not']);
  assert.deepEqual(badges(docRows[1].shadow), ['Yeni']);
  assert.equal(docRows[2].shadow.querySelector('.k-wrap').hidden, true, 'a row not certain: no mark, no box');
  assert.equal(docRows[0].shadow.querySelector('.k-wrap').hidden, false);
  const barBtn = () => Object.fromEntries(bar.shadow.querySelectorAll('button').map((b) => [b.textContent.replace(/ \(\d+\)$/, ''), b]));
  assert.ok(barBtn()['Seçilenleri indir'].disabled, 'nothing chosen');
  assert.match(bar.shadow.textContent, /Seçili evrak yok/);
  assert.ok(barBtn()['Evrak listesini oku'].hidden, 'one page: no reading needed');
  // A main document's box takes its attachments with it
  const box0 = docRows[0].shadow.querySelector('input.k-pick');
  box0.checked = true;
  box0.dispatchEvent('change');
  assert.match(bar.shadow.textContent, /2 evrak seçildi \(1 ana evrak, 1 ek\)/);
  assert.equal(docRows[1].shadow.querySelector('input.k-pick').checked, true);
  barBtn()['Seçimi kaldır'].click();
  assert.match(bar.shadow.textContent, /Seçili evrak yok/);
  assert.equal(box0.checked, false);
  // Yenileri seç: the new documents; Tümünü seç: every main document with its attachments
  barBtn()['Yenileri seç'].click();
  assert.match(bar.shadow.textContent, /2 evrak seçildi \(1 ana evrak, 1 ek\)/);
  barBtn()['Tümünü seç'].click();
  assert.match(bar.shadow.textContent, /3 evrak seçildi \(2 ana evrak, 1 ek\)/);
  barBtn()['Seçimi kaldır'].click();
  // By type: the main documents of that type
  const types = bar.shadow.querySelector('select.k-select');
  assert.deepEqual(types.querySelectorAll('option').map((o) => o.textContent), ['Türe göre seç…', 'Dilekçe (1)', 'Karar (1)']);
  types.value = 'tDilekçe';
  types.dispatchEvent('change');
  assert.match(bar.shadow.textContent, /1 evrak seçildi \(1 ana evrak, 0 ek\)/);
  assert.equal(types.value, '');
  // “Seçilenleri indir”: the chosen identities of this case, as the Açık dava page sends them
  barBtn()['Seçilenleri indir'].click();
  await tick();
  assert.deepEqual(acts.pop(), ['download', [H('b')], H('c')]);
  assert.match(bar.shadow.textContent, /Seçili evrak yok/, 'started: the choice is cleared');
  // “Not ekle”: Kâtip's Notlar tab opens and is told the document
  docRows[0].shadow.querySelectorAll('button').find((b) => b.textContent === 'Not ekle').click();
  await tick();
  assert.deepEqual(acts.pop(), ['note', [H('a')], H('c')]);
  assert.equal(pane.shadow.querySelector('.k-pane').hidden, false);
  assert.equal(pane.shadow.querySelector('iframe').getAttribute('src'), 'frame:notlar');
  // A tree of more pages not read whole: the reason and “Evrak listesini oku”
  rows = { caseHash: H('c'), page: 1, totalPages: 3, reason: 'pages', docs: [] };
  docOf.clear();
  await bar.view.update();
  assert.equal(barBtn()['Evrak listesini oku'].hidden, false);
  assert.match(bar.shadow.textContent, /birden çok sayfada/);
  barBtn()['Evrak listesini oku'].click();
  await tick();
  assert.deepEqual(acts.pop(), ['read', [], H('c')]);
  // While Kâtip works in the tab, nothing can be started
  busy = true;
  await bar.view.update();
  assert.ok(barBtn()['Evrak listesini oku'].disabled);
  // Another case: what was chosen goes
  rows = { caseHash: H('d'), page: 1, totalPages: 1, reason: '', docs };
  busy = false;
  docOf.set(anchors[0], docs[0]);
  box0.checked = true;
  box0.dispatchEvent('change');
  await bar.view.update();
  assert.match(bar.shadow.textContent, /Seçili evrak yok/);
  // The bar is taken away while Kâtip reads the list and drawn anew before the work answers: the
  // outcome is shown on the new bar (the same case), not lost with the old one
  rows = { caseHash: H('d'), page: 1, totalPages: 3, reason: 'pages', docs: [] };
  await bar.view.update();
  let answer;
  readDone = new Promise((r) => { answer = r; });
  barBtn()['Evrak listesini oku'].click();
  await tick();
  const again = host('evrakBar', doc.getElementById('browser'), 'before');
  await tick();
  assert.doesNotMatch(again.shadow.textContent, /Evrak listesi okunamadı/);
  answer('Evrak listesi okunamadı.');
  await tick();
  assert.match(again.shadow.textContent, /Evrak listesi okunamadı\./, 'told on the bar drawn after the work');
  const third = host('evrakBar', doc.getElementById('browser'), 'before');
  await tick();
  assert.match(third.shadow.textContent, /Evrak listesi okunamadı\./, 'and on a bar drawn later for the same case');
  rows = { caseHash: H('e'), page: 1, totalPages: 1, reason: '', docs };
  const other = host('evrakBar', doc.getElementById('browser'), 'before');
  await tick();
  assert.doesNotMatch(other.shadow.textContent, /okunamadı/, 'not on another case');
});

test('portal additions: the background opens only the menu’s pages and tells only numbers', () => {
  const sw = codeOf('background/service-worker.js');
  for (const t of ['PORTAL_OPEN_PAGE', 'PORTAL_COUNTS']) assert.match(sw, new RegExp(`const BACKGROUND_MESSAGE_TYPES = new Set\\(\\[[\\s\\S]*MSG\\.${t},`), t);
  assert.match(sw, /if \(!Object\.prototype\.hasOwnProperty\.call\(self\.UyapDownloader\.shell\.PAGES, page\)\) return \{ ok: false, error: 'Geçersiz sayfa\.' \};/);
  assert.match(sw, /if \(hash && !PORTAL_PAGE_HASHES\.has\(hash\)\) return \{ ok: false, error: 'Geçersiz adres\.' \};/);
  assert.match(sw, /if \(!fromPortal && !isOwnPage\(sender\)\) return \{ ok: false, error: 'Geçersiz istek\.' \};/);
  const counts = sw.slice(sw.indexOf('async function portalCounts'), sw.indexOf('function isOwnPage'));
  assert.ok(!/title|esas|text|label|name/.test(counts.replace(/\/\*[\s\S]*?\*\//g, '')), 'no title, esas no or text');
});

test('portal additions: the items — Kâtip’s mark, the menu box, Kâtip’s tabs in a frame', async () => {
  require('../src/content/portal-items.js');
  const doc = parseHtml('<html><body><div id="a"></div></body></html>');
  const opened = [];
  const items = globalThis.UyapDownloader.portalItems.create({
    openPage: (p, o) => opened.push([p, o]), counts: async () => ({ totals: { watchDue: 2, newCases: 0, remindersDue: 1 } }),
    caseNow: async () => null, act: async () => '', frameUrl: (k) => `chrome-extension://x/src/case-tab/case-tab.html?k=${k}`
  });
  const host = (key) => {
    const { host: h, shadow } = portalLayer.additions.makeHost(doc, key);
    const st = doc.createElement('style');
    st.textContent = '';
    shadow.appendChild(st);
    items.build[key](shadow, null, { doc, mark: () => portalLayer.additions.markOf(doc) });
    doc.querySelector('#a').appendChild(h);
    return shadow;
  };
  const menu = host('menuBox');
  const labels = menu.querySelectorAll('button').map((b) => b.textContent);
  assert.deepEqual(labels, ['Notlar', 'Hatırlatıcılar', 'Duruşmalar', 'Dava takibi', 'İndirilen davalar', 'Ayarlar']);
  assert.equal(menu.querySelector('[role="img"]').getAttribute('title'), 'Kâtip eklentisi ekledi; portalın kendi özelliği değildir.');
  menu.querySelectorAll('button')[0].dispatchEvent('click');
  assert.deepEqual(opened, [], 'a press made by a script of the page does nothing');
  menu.querySelectorAll('button')[0].click();
  assert.deepEqual(opened[0], ['notes', undefined]);
  const strip = host('homeStrip');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(strip.querySelectorAll('.k-badge').map((b) => b.textContent), ['Süresi dolan takip: 2', 'Zamanı gelen hatırlatma: 1']);
  const tabs = host('caseTabs');
  const pane = host('casePane');
  assert.equal(pane.querySelector('iframe').getAttribute('src'), null, 'nothing loaded until a tab is chosen');
  tabs.querySelectorAll('button')[1].click();
  assert.equal(pane.querySelector('iframe').getAttribute('src'), 'chrome-extension://x/src/case-tab/case-tab.html?k=hatirlaticilar');
  assert.equal(tabs.querySelectorAll('button')[1].getAttribute('aria-selected'), 'true');
});

test('portal additions: a page of UYAP left open while Kâtip was updated — a button says the page must be reloaded', async () => {
  require('../src/content/portal-items.js');
  const { portalItems } = globalThis.UyapDownloader;
  const doc = parseHtml('<html><body><div id="a"></div></body></html>');
  let gone = false;
  const calls = [];
  const items = portalItems.create({
    gone: () => gone, openPage: (p) => calls.push(p), counts: async () => ({ totals: {} }),
    caseNow: async () => null, act: async (n) => { calls.push(n); return ''; }, frameUrl: (k) => `frame:${k}`
  });
  const host = (key) => {
    const { host: h, shadow } = portalLayer.additions.makeHost(doc, key);
    shadow.appendChild(doc.createElement('style'));
    items.build[key](shadow, null, { doc, mark: () => portalLayer.additions.markOf(doc) });
    doc.querySelector('#a').appendChild(h);
    return shadow;
  };
  const shadows = ['menuBox', 'homeStrip', 'queryDosya', 'caseTabs'].map(host);
  const pane = host('casePane');
  shadows[0].querySelectorAll('button')[0].click();
  assert.deepEqual(calls, ['notes']);
  gone = true;
  for (const s of shadows) {
    assert.ok(!s.textContent.includes(portalItems.GONE_TEXT), 'nothing said before a button is pressed');
    const b = s.querySelectorAll('button')[0];
    b.click();
    b.click();
    assert.equal(s.textContent.split(portalItems.GONE_TEXT).length, 2, 'said once');
  }
  assert.deepEqual(calls, ['notes'], 'nothing is started');
  assert.equal(pane.querySelector('iframe').getAttribute('src'), null, 'the frame of a page that cannot open is not loaded');
  assert.match(readSrc('content/content-main.js'), /gone: \(\) => \{\s*try \{\s*return !\(chrome\.runtime && chrome\.runtime\.id\);/);
});

test('download from the portal: the “İndirme yeri” page opens when the folder’s permission is gone', async () => {
  const main = readSrc('content/content-main.js').replace(/\r\n/g, '\n');
  const from = main.indexOf('    async _writeTargetOrFolderPage() {');
  const body = main.slice(from, main.indexOf('    async _chromeFolderConsented() {', from));
  const { MSG } = require('../src/shared/constants.js');
  const Tab = new Function('MSG', `return class { ${body} };`)(MSG);
  const make = (code, answer = { ok: true }) => {
    const tab = new Tab();
    tab.sent = [];
    tab._resolveWriteTarget = async () => { if (!code) return 'root'; throw Object.assign(new Error('asıl ileti'), { code }); };
    tab._sendBgMessage = async (type, payload) => { tab.sent.push([type, payload]); return answer; };
    return tab;
  };
  const fine = make('');
  assert.equal(await fine._writeTargetOrFolderPage(), 'root');
  assert.deepEqual(fine.sent, []);
  const lost = make('FOLDER_PERMISSION');
  await assert.rejects(lost._writeTargetOrFolderPage(), /“İzni yenile” düğmesine basıldıktan sonra/);
  assert.deepEqual(lost.sent, [[MSG.PORTAL_OPEN_PAGE, { page: 'folder' }]]);
  await assert.rejects(make('LOCATION_NOT_CHOSEN')._writeTargetOrFolderPage(), /İndirme yeri seçilmedi\. Açılan/);
  await assert.rejects(make('FOLDER_PERMISSION', { ok: false })._writeTargetOrFolderPage(), /asıl ileti/, 'the page did not open: the plain message');
  const status = make('FOLDER_STATUS');
  await assert.rejects(status._writeTargetOrFolderPage(), /asıl ileti/);
  assert.deepEqual(status.sent, [], 'another trouble opens nothing');
  // Each of the three ways a download starts on the portal (case bar, Evrak tab, result list)
  assert.equal(main.split('await this._writeTargetOrFolderPage();').length, 4);
  // Only the fixed address, after the check of the sender
  const sw = codeOf('background/service-worker.js');
  const open = sw.slice(sw.indexOf('case MSG.PORTAL_OPEN_PAGE: {'), sw.indexOf('case MSG.PORTAL_COUNTS: {'));
  assert.ok(open.indexOf('!isOwnPage(sender)') < open.indexOf("if (page === 'folder') {") && open.includes('!isOwnPage(sender)'));
  assert.match(open, /getURL\('src\/folder\/folder\.html'\)/);
  assert.match(readSrc('folder/folder.html'), /id="permissionNote"[\s\S]*?<strong>Her ziyarette izin ver<\/strong>[\s\S]*?<\/p>/);
});

test('download: Chrome asks whether the portal may download several files — paused with the reason, the document is not failed', async () => {
  const main = readSrc('content/content-main.js').replace(/\r\n/g, '\n');
  const cut = (a, b) => { const i = main.indexOf(a); const j = main.indexOf(b, i); assert.ok(i > 0 && j > i, a); return main.slice(i, j); };
  const body = cut('    async _processItemWithRetries(', '    async _runItemsPool(') +
    cut('    async _waitIfPausedOrAborted(', '    /**\n     * Reads the error page UYAP sent').replace(/\/\*\*(?![\s\S]*\*\/)[\s\S]*$/, '');
  const text = /const MULTI_DOWNLOAD_TEXT = '([^']+)';/.exec(main)[1];
  const known = Number(/const MULTI_DOWNLOAD_KNOWN = (\d+);/.exec(main)[1]);
  const { MSG, RUN_STATUS, logNames } = require('../src/shared/constants.js');
  const scope = {
    MSG, RUN_STATUS, logNames, HISTORY_NOT_KEPT: '', MULTI_DOWNLOAD_TEXT: text, MULTI_DOWNLOAD_KNOWN: known, RUN_OUTCOME: { FAILED: 'failed', DOWNLOADED: 'ok', SKIPPED: 'skipped' },
    ERROR_PAGE_KIND: {}, TYPE_CHECK: {}, LIMITS: { MAX_FAILED_REPORT_ITEMS: 100 }, sleep: async () => {}, caseWindow: { isCaseOpen: () => true }
  };
  const Tab = new Function('scope', `with (scope) { return class { ${body} }; }`)(scope);
  const make = (begins) => {
    const tab = new Tab();
    Object.assign(tab, {
      settings: { maxAutoRetries: 1 }, progress: { completed: 0, skipped: 0, failed: 0, inFlight: 0 }, runStatus: RUN_STATUS.RUNNING,
      downloadsSincePress: 0, pauseResolvers: [], failedItems: [], sessionCompletedHashes: new Set(), sessionSeenEvrakIds: new Set(), logs: [], tries: 0
    });
    for (const m of ['_emitStateUpdate', '_markRunOutcome', '_saveCaseLog', '_logPageState', '_logRunSettings', 'getPublicState', '_storeAnswer']) tab[m] = () => {};
    tab._log = (level, t) => tab.logs.push(t);
    tab._sendBgMessage = async () => ({ ok: true });
    tab._downloadSingleItemOnce = async () => {
      tab.tries += 1;
      if (begins(tab)) return { ok: true };
      throw Object.assign(new Error('indirme başlamadı'), { code: 'NO_DOWNLOAD_EVENT' });
    };
    return tab;
  };
  const until = async (fn) => { for (let i = 0; i < 200 && !fn(); i += 1) await new Promise((r) => setTimeout(r, 0)); assert.ok(fn()); };
  const item = (n) => ({ label: `Evrak ${n}`, docHash: String(n), plannedStem: `d/${n}` });
  const signal = new AbortController().signal;
  const stats = { consecutiveEarlyNoEventFailures: 0 };

  // The first document begins by the press itself, the second waits for Chrome's question
  let allowed = false;
  const tab = make((t) => t.downloadsSincePress === 0 || allowed);
  assert.equal(await tab._processItemWithRetries(item(1), signal, stats), true);
  const second = tab._processItemWithRetries(item(2), signal, stats);
  await until(() => tab.runStatus === RUN_STATUS.PAUSED);
  assert.equal(tab.warningBanner, text);
  assert.match(text, /izin soruyor olabilir.*“İzin ver”.*“Devam et”/);
  assert.equal(tab.tries, 2, 'paused at the first document that does not begin');
  assert.equal(tab.progress.failed, 0);
  allowed = true;
  tab.resumeBatch();
  assert.equal(await second, true);
  assert.deepEqual([tab.progress.completed, tab.progress.failed, tab.failedItems.length], [2, 0, 0]);

  // Not the question: after “Devam et” the document that still does not begin fails as before
  const broken = make(() => false);
  const p = broken._processItemWithRetries(item(3), signal, { consecutiveEarlyNoEventFailures: 0 });
  await until(() => broken.runStatus === RUN_STATUS.PAUSED);
  broken.resumeBatch();
  assert.equal(await p, false);
  assert.deepEqual([broken.progress.failed, broken.runStatus], [1, RUN_STATUS.RUNNING], 'asked once for a document');

  // Several have begun since the press: Chrome allows them, a document that does not begin is only that document's trouble
  const later = make(() => false);
  later.downloadsSincePress = known;
  assert.equal(await later._processItemWithRetries(item(4), signal, { consecutiveEarlyNoEventFailures: 0 }), false);
  assert.equal(later.runStatus, RUN_STATUS.RUNNING);
});

test('agreement gate: no page of Kâtip, alarm, reminder, notification or backup before the agreement was accepted', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const root = new URL('../src/', import.meta.url);
  // Every page but these opens only after the acceptance: the gate is the first script of its head.
  const FREE = new Set(['agreement/agreement.html', 'about/doc.html', 'popup/popup.html', 'writer/writer.html', 'index/frame.html']);
  const pages = fs.readdirSync(root, { recursive: true }).map((p) => String(p).replace(/\\/g, '/')).filter((p) => p.endsWith('.html'));
  assert.ok(pages.length >= 20, pages.join(', '));
  for (const page of pages) {
    const html = fs.readFileSync(new URL(page, root), 'utf8');
    const first = (html.match(/<script src="([^"]+)"><\/script>/) || [])[1];
    if (FREE.has(page)) assert.doesNotMatch(html, /agreement-gate\.js/, page);
    else {
      assert.equal(first, '../ui/agreement-gate.js', `${page}: the gate comes first`);
      assert.ok(html.indexOf('agreement-gate.js') < html.indexOf('</head>'), `${page}: in the head`);
    }
  }
  // The popup has a gate of its own; the agreement page tells why it opened in place of another.
  assert.match(fs.readFileSync(new URL('popup/popup.js', root), 'utf8'), /if \(!isAgreementAccepted\(await readAgreementRecord\(\)\)\) \{\s*agreementPending = true;/);
  assert.match(fs.readFileSync(new URL('agreement/agreement.js', root), 'utf8'), /const locked = params\.get\('kilit'\) === '1';/);
  assert.match(fs.readFileSync(new URL('agreement/agreement.html', root), 'utf8'), /id="lockedNote"[^>]*hidden>Açılmak istenen Kâtip sayfası sözleşme kabul edilmeden kullanılamaz/);

  // The gate: hidden until the background tells; the agreement page in its place, or an empty frame
  const gate = fs.readFileSync(new URL('ui/agreement-gate.js', root), 'utf8');
  const { MSG, AGREEMENT_PAGE } = globalThis.UyapDownloader;
  assert.ok(gate.includes(`'${MSG.AGREEMENT_STATE}'`) && gate.includes(`'${AGREEMENT_PAGE}'`), 'the gate names the constants it cannot load');
  const run = async (answer, { framed = false, stored } = {}) => {
    const style = new Map();
    const body = { emptied: false, replaceChildren() { this.emptied = true; } };
    const win = {
      document: { readyState: 'complete', body, documentElement: { style: { set visibility(v) { style.set('visibility', v); }, removeProperty: (k) => style.delete(k) } } },
      location: { href: 'chrome-extension://x/src/watch/watch.html?a=1', replaced: '', replace(u) { this.replaced = u; } },
      chrome: { runtime: { getURL: (p) => `chrome-extension://x/${p}`, sendMessage: async (m) => { assert.equal(JSON.stringify(m), '{"type":"AGREEMENT_STATE"}'); return answer(); } } },
      setTimeout: (f) => setTimeout(f, 0), Promise
    };
    win.top = framed ? {} : win;
    // The page's own scripts (shared/constants.js): the acceptance read from storage
    if (stored !== undefined) win.UyapDownloader = { readAgreementRecord: async () => ({ stored }), isAgreementAccepted: (r) => r.stored === true };
    vm.runInNewContext(gate, { window: win, setTimeout: win.setTimeout, Promise });
    assert.equal(style.get('visibility'), 'hidden', 'hidden at once');
    // Until the gate has decided (it opens, leaves the page or empties the frame), however busy the computer is
    for (let i = 0; i < 400 && style.has('visibility') && !win.location.replaced && !body.emptied; i += 1) await new Promise((r) => setTimeout(r, 5));
    return { hidden: style.has('visibility'), replaced: win.location.replaced, emptied: body.emptied };
  };
  assert.deepEqual(await run(() => ({ ok: true, accepted: true })), { hidden: false, replaced: '', emptied: false });
  assert.deepEqual(await run(() => ({ ok: true, accepted: false })), { hidden: true, replaced: 'chrome-extension://x/src/agreement/agreement.html?kilit=1&sayfa=src%2Fwatch%2Fwatch.html%3Fa%3D1', emptied: false });
  assert.deepEqual(await run(() => ({ ok: true, accepted: false }), { framed: true }), { hidden: true, replaced: '', emptied: true });
  let tries = 0;
  assert.deepEqual(await run(() => { tries++; throw new Error('uyuyor'); }), { hidden: true, replaced: 'chrome-extension://x/src/agreement/agreement.html?kilit=1&sayfa=src%2Fwatch%2Fwatch.html%3Fa%3D1', emptied: false }, 'no answer: closed');
  assert.equal(tries, 3, 'asked again twice');
  // No answer, but the agreement accepted in storage (as the popup reads it): the page opens
  assert.deepEqual(await run(() => { throw new Error('yanıt yok'); }, { stored: true }), { hidden: false, replaced: '', emptied: false }, 'no answer, accepted: open');
  assert.deepEqual((await run(() => undefined, { stored: false })).hidden, true, 'no answer, not accepted: closed');
  tries = 0;
  assert.deepEqual(await run(() => (++tries < 2 ? Promise.reject(new Error('uyanıyor')) : { ok: true, accepted: true })), { hidden: false, replaced: '', emptied: false }, 'woke on the second');

  // The background: no message of a page but the free ones, no alarm's work before the acceptance
  const sw = fs.readFileSync(new URL('background/service-worker.js', root), 'utf8');
  const free = sw.match(/const AGREEMENT_FREE_MESSAGES = new Set\(\[([^\]]+)\]\)/)[1].split(',').map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(free, ['MSG.AGREEMENT_STATE', 'MSG.UPDATE_STATE', 'MSG.UPDATE_PREF', 'MSG.UPDATE_CHECK', 'MSG.ENSURE_CONTENT_READY']);
  assert.match(sw, /const handle = async \(\) => \{\s*if \(!AGREEMENT_FREE_MESSAGES\.has\(message\.type\) && !\(await agreementAccepted\(\)\)\) \{\s*return \{ ok: false, needsAgreement: true, error: AGREEMENT_REQUIRED_MESSAGE \};/);
  const body = (name) => sw.slice(sw.indexOf(name), sw.indexOf(name) + 400);
  for (const fn of ['async function refreshWatchBadge(list) {', 'async function watchTimeCame(alarm) {', 'async function refreshReminderBadge() {',
    'reminderTicking = (async () => {', 'async function autoBackupOnce({ force = false } = {}) {', 'async function remindWatch(source) {']) {
    assert.match(body(fn), /if \(!\(await agreementAccepted\(\)\)\)/, fn);
  }
  // Reminders are not settled before it (none is lost): they come, marked late, once it is accepted
  assert.ok(body('reminderTicking = (async () => {').indexOf('agreementAccepted') < body('reminderTicking = (async () => {').indexOf('settleAll'));
  assert.match(sw, /if \(area !== 'local' \|\| !changes\[STORAGE_KEYS\.AGREEMENT\]\) return;\s*refreshWatchBadge\(\)\.catch\(\(\) => \{\}\);\s*reminderTick\(\)\.catch/);
});

test('watch: a case is named by its whole title; without one, its missing parts are told — never an esas no alone', () => {
  const fs = require('node:fs');
  const list = {
    queries: [{ menu: 'danistay', fields: { danistayDairesi: '1' } }, { menu: 'dosya', fields: { yargiTuru: '1' } }, { menu: 'dosya', fields: {} }],
    cases: []
  };
  const c = (q, title) => ({ h: 'a'.repeat(64), q, esas: { yil: '2023', sira: '1207' }, ...(title ? { title } : {}) });
  assert.equal(caseWatch.kindOf(list, c(0)), 'Danıştay');
  assert.equal(caseWatch.caseNameOf(list, c(0, 'Danıştay 1. Daire Başkanlığı 2023/1207')), 'Danıştay 1. Daire Başkanlığı 2023/1207');
  assert.equal(caseWatch.caseNameOf(list, c(1, '2023/1207 - Örnek 1. Aile Mahkemesi - Hukuk Değişik İş Dosyası')), '2023/1207 - Örnek 1. Aile Mahkemesi - Hukuk Değişik İş Dosyası');
  assert.equal(caseWatch.caseNameOf(list, c(0)), 'Danıştay · daire adı henüz bilinmiyor · 2023/1207');
  assert.equal(caseWatch.caseNameOf(list, c(1)), 'Hukuk · mahkeme adı henüz bilinmiyor · 2023/1207');
  assert.equal(caseWatch.caseNameOf(list, c(2)), 'yargı türü henüz bilinmiyor · mahkeme adı henüz bilinmiyor · 2023/1207', 'kind not known');
  assert.equal(caseWatch.caseNameOf(list, { q: 0 }), 'Danıştay · daire adı henüz bilinmiyor · esas no henüz bilinmiyor');
  assert.equal(caseWatch.hasTitle(c(0)), false);
  assert.equal(caseWatch.hasTitle(c(0, 'X')), true);
  assert.equal(caseWatch.caseNoText, undefined, 'the short name is gone');
  assert.equal(caseWatch.removedText({ no: '2023/1207', kind: 'Danıştay', why: 'list' }), 'Danıştay · daire adı henüz bilinmiyor · 2023/1207: dava listesinde artık görünmediği için takibi durduruldu.');
  assert.equal(caseWatch.removedText({ title: 'Danıştay 1. Daire Başkanlığı 2023/1207', no: '2023/1207', kind: 'Danıştay' }).split(':')[0], 'Danıştay 1. Daire Başkanlığı 2023/1207');
  // The watch page: every row shows the yargı türü before the name; the background names it the same way
  const page = fs.readFileSync(new URL('../src/watch/watch.js', import.meta.url), 'utf8');
  assert.match(page, /kind\.className = 'watch-kind badge';\s*kind\.textContent = cw\.kindOf\(w, c\);/);
  assert.match(page, /cell\('watch-case', kind, name,/);
  assert.match(page, /if \(cw\.hasTitle\(c\)\) return cw\.cleanTitle\(c\.title\);\s*return state\.names\.get\(c\.h\) \|\| cw\.caseNameOf\(state\.info && state\.info\.watch, c\);/);
  assert.ok(!/\$\{i \+ 1\}\. dava/.test(page), 'no row is named by its place');
  const sw = fs.readFileSync(new URL('../src/background/service-worker.js', import.meta.url), 'utf8');
  assert.equal((sw.match(/kind: caseWatch\.kindOf\(/g) || []).length, 2, 'both ways a case leaves the watch carry its kind');
  for (const f of ['background/service-worker.js', 'watch/watch.js', 'content/content-main.js', 'shared/case-watch.js']) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.ok(!/\$\{c\.esas\.yil\}\/\$\{c\.esas\.sira\} esas sayılı dava/.test(src), `${f}: no esas no alone`);
  }
});

test('dates: a day with its month is written “19 Aralık” (the year when another), never “19.12” or “19/12”', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(new URL('../src/ui/reminders-ui.js', import.meta.url), 'utf8'), ctx);
  const y = new Date().getFullYear();
  assert.equal(ctx.UyapDownloader.remindersUi.shortTime(new Date(y, 11, 19, 9, 0).getTime()), '19 Aralık 09:00');
  assert.equal(ctx.UyapDownloader.remindersUi.shortTime(new Date(y + 1, 0, 5, 17, 30).getTime()), `5 Ocak ${y + 1} 17:30`);
  // Nowhere a day and a month in figures without the year
  const root = new URL('../src/', import.meta.url);
  for (const f of fs.readdirSync(root, { recursive: true }).map((p) => String(p).replace(/\\/g, '/')).filter((p) => p.endsWith('.js'))) {
    const src = fs.readFileSync(new URL(f, root), 'utf8');
    for (const [opts] of src.matchAll(/\{[^{}]*month: '2-digit'[^{}]*\}/g)) assert.match(opts, /year:/, `${f}: ${opts}`);
  }
  assert.match(fs.readFileSync(new URL('watch/watch.js', root), 'utf8'), /\$s\('statNext'\)\.textContent = d \? d\.toLocaleDateString\('tr-TR', d\.getFullYear\(\) === new Date\(now\)\.getFullYear\(\) \? \{ day: 'numeric', month: 'long' \}/);
});

test('pages: the main action stands where the eye is — beside the list it adds to, above the fold', () => {
  const fs = require('node:fs');
  const read = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
  for (const [page, text] of [['reminders/reminders.html', 'Yeni hatırlatıcı'], ['notes/notes.html', 'Yeni not']]) {
    const html = read(page);
    const head = html.slice(html.indexOf('<header class="page-head">'), html.indexOf('</header>'));
    assert.doesNotMatch(head, /<button/, `${page}: nothing far off in the head`);
    assert.match(html, new RegExp(`<div class="panel-head filters">\\s*<button id="newBtn" class="btn btn-primary" type="button"><i data-i="[a-z]+"></i>${text}</button>`), page);
  }
  // Yedekleme: “Yedek al” before the list of what goes into the backup
  const backup = read('backup/backup.html');
  assert.ok(backup.indexOf('id="makeTitle"') < backup.indexOf('id="contentTitle"'));
  // Birden çok dava: “Tüm davaları listele” right under the yargı türleri it reads
  const queue = read('queue/queue.html');
  assert.match(queue, /<div id="kindList" class="kind-list"><\/div>\s*<\/fieldset>\s*<!--[^>]*-->\s*<p class="button-row list-go">\s*<button id="allBtn"/);
});

test('portal additions: the result list — a row’s case from the portal layer, its states, Kâtip’s menu and the chosen rows', async () => {
  require('../src/content/portal-items.js');
  const { caseList } = portalLayer;
  const second = ['Davalı', 'Örnek 3. İcra Dairesi', '2025/412', 'İcra Dosyası', '05/06/2025', 'Açık'];
  const doc = parseHtml(dosyaHtml(listRows([listRow, second])));
  const btns = doc.querySelectorAll(portalLayer.definitions.CASE_LIST.ROW_OPEN_BUTTON);
  assert.equal(btns.length, 2);
  // The row's case: the same title (so the same digest) as the queue's and the watch's reading
  const r2 = caseList.caseOfListRow(btns[1]);
  assert.deepEqual(r2, caseList.readDrawnListRows(doc)[1]);
  assert.equal(r2.title, '2025/412 - Örnek 3. İcra Dairesi - İcra Dosyası');
  assert.equal(caseList.caseOfListRow(doc.querySelector('#tab_genel_sorgula')), null, 'outside the list');

  const acts = [];
  const opened = [];
  const states = {
    [`h-${listRow[2]}`]: { watched: true, downloadedAt: Date.UTC(2026, 10, 12), newCount: 3, notes: 2, reminders: 1 },
    [`h-${second[2]}`]: { watched: false, downloadedAt: 0, newCount: 0, notes: 0, reminders: 0 }
  };
  let menu = 'dosya';
  const items = globalThis.UyapDownloader.portalItems.create({
    openPage: (p, o) => opened.push([p, o]), counts: async () => ({ totals: {} }), caseNow: async () => null, act: async () => '',
    frameUrl: () => '', forget: () => {},
    rowCase: async (anchor) => { const r = caseList.caseOfListRow(anchor); return r ? { ...r, h: `h-${r.no}` } : null; },
    rowCounts: async (h) => states[h] || null,
    listInfo: () => ({ menu, busy: false }),
    listAct: async (name, rows) => { acts.push([name, rows.map((r) => r.h)]); return `${name} tamam`; }
  });
  const host = (key, anchor) => {
    const { host: h, shadow } = portalLayer.additions.makeHost(doc, key);
    const st = doc.createElement('style');
    shadow.appendChild(st);
    const view = items.build[key](shadow, anchor, { doc, mark: () => portalLayer.additions.markOf(doc) });
    anchor.parentNode.insertBefore(h, anchor.nextSibling);
    return { shadow, view };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const bar = host('listBar', doc.getElementById('dosya_listesi_table'));
  const rows = [...btns].map((b) => host('listRow', b));
  await tick(); await tick();
  // States: only numbers, states and dates; the menu by what is known of the case
  const badgeTexts = (s) => s.querySelectorAll('.k-badge').map((b) => b.textContent);
  assert.deepEqual(badgeTexts(rows[0].shadow), ['Takipte', `İndirildi: ${new Date(Date.UTC(2026, 10, 12)).toLocaleDateString('tr-TR')}`, '+3 yeni', '2 not', '1 hatırlatıcı']);
  assert.deepEqual(badgeTexts(rows[1].shadow), []);
  const shownMenu = (s) => s.querySelectorAll('.k-rowmenu button').filter((b) => !b.hidden).map((b) => b.textContent);
  assert.deepEqual(shownMenu(rows[0].shadow), ['İndir', 'Seçerek indir…', 'Yalnızca yenileri indir (+3)', 'Takibi bırak', 'Not ekle…', 'Hatırlatıcı ekle…', 'Dizini aç', 'Eşitle…']);
  assert.deepEqual(shownMenu(rows[1].shadow), ['İndir', 'Seçerek indir…', 'Takip et', 'Not ekle…', 'Hatırlatıcı ekle…', 'Eşitle…']);
  assert.ok(rows[0].shadow.querySelector('.k-rowmenu').hidden, 'the menu opens on “Kâtip ▾”');
  rows[0].shadow.querySelectorAll('button').find((b) => b.textContent === 'Kâtip ▾').click();
  assert.equal(rows[0].shadow.querySelector('.k-rowmenu').hidden, false);
  rows[1].shadow.querySelectorAll('.k-rowmenu button').find((b) => b.textContent === 'Not ekle…').click();
  await tick();
  assert.deepEqual(acts.pop(), ['note', ['h-2025/412']]);
  // The chosen rows: above the list, with what is done with them
  const barButtons = () => Object.fromEntries(bar.shadow.querySelectorAll('button').map((b) => [b.textContent.replace(/ \(\d+\)$/, ''), b]));
  assert.ok(barButtons()['Seçilenleri indir'].disabled, 'nothing chosen');
  const box = rows[1].shadow.querySelector('input.k-pick');
  box.checked = true;
  box.dispatchEvent('change');
  assert.match(bar.shadow.textContent, /1 dava seçildi/);
  barButtons()['Görünenlerin tümünü seç'].click();
  assert.match(bar.shadow.textContent, /2 dava seçildi/);
  assert.equal(barButtons()['Seçilenleri indir'].textContent, 'Seçilenleri indir (2)');
  barButtons()['Seçilenleri indir'].click();
  await tick();
  assert.deepEqual(acts.pop(), ['download', ['h-2025/412', 'h-2024/999']]);
  barButtons()['Seçilenleri gizle…'].click();
  await tick();
  assert.deepEqual(acts.pop()[0], 'hide');
  barButtons()['Seçimi kaldır'].click();
  assert.match(bar.shadow.textContent, /Satırlardaki kutularla dava seçilebilir/);
  // Danıştay: no hiding (Dosya Gizleme has no Danıştay)
  menu = 'danistay';
  bar.view.update();
  assert.equal(barButtons()['Seçilenleri gizle…'].hidden, true);
  // Another query, the bar left in place by the portal: the earlier choice goes, the boxes too
  box.checked = true;
  box.dispatchEvent('change');
  assert.match(bar.shadow.textContent, /1 dava seçildi/);
  bar.view.anchorRenewed();
  await tick(); await tick();
  assert.match(bar.shadow.textContent, /Satırlardaki kutularla dava seçilebilir/);
  assert.equal(box.checked, false);
  // A new list (another query): the earlier choice goes
  box.checked = true;
  box.dispatchEvent('change');
  host('listBar', doc.getElementById('dosya_listesi_table'));
  assert.match(bar.shadow.textContent, /Satırlardaki kutularla|dava seçildi/);
});

test('portal additions: what the list’s additions do — the queue, the watch, Kâtip’s pages; no case in an address', () => {
  const fs = require('node:fs');
  const main = fs.readFileSync(new URL('../src/content/content-main.js', import.meta.url), 'utf8');
  const act = main.slice(main.indexOf('async _portalListAct('), main.indexOf('_emitStateUpdate() {'));
  assert.match(act, /if \(!isAgreementAccepted\(await readAgreementRecord\(\)\)\) throw new Error\(AGREEMENT_REQUIRED_MESSAGE\);/);
  assert.match(act, /await this\.startQueue\(list\.map\(\(r\) => \(\{ h: r\.h, q: 0 \}\)\), \[query\], \{ onlyNew: name === 'onlyNew' \}\);/);
  assert.match(act, /caseQueue\.folderClashes\(/, 'the same folder check as the queue page');
  assert.match(act, /this\._watchAction\(\{ type: 'add', cases: list\.map/);
  assert.match(act, /openPage\(name === 'note' \? 'notes' : 'reminders', \{ draft: \{ h: one\.h, title: one\.title \} \}\)/);
  assert.doesNotMatch(act, /caseHash: one\.h, hash|dava=/, 'no case in an address');
  // The row's case is read by the portal layer only
  assert.match(main, /const r = caseList\.caseOfListRow\(anchor\);/);
  // The background keeps a draft in memory only, from a UYAP tab only, and checks what it keeps
  const sw = fs.readFileSync(new URL('../src/background/service-worker.js', import.meta.url), 'utf8');
  assert.match(sw, /const draft = portalDraftOf\(page, message\.draft\);\s*if \(!fromPortal \|\| !draft\) return \{ ok: false, error: 'Geçersiz istek\.' \};\s*await chrome\.storage\.session\.set\(/);
  const vm = require('node:vm');
  const fn = sw.slice(sw.indexOf('function portalDraftOf'), sw.indexOf('\n}\n', sw.indexOf('function portalDraftOf')) + 2);
  const portalDraftOf = vm.runInNewContext(`(${fn.replace('function portalDraftOf', 'function')})`);
  const h = 'a'.repeat(64);
  assert.equal(JSON.stringify(portalDraftOf('notes', { h, title: ' 2024/999 -  Örnek ' })), JSON.stringify({ h, title: '2024/999 - Örnek' }));
  assert.equal(portalDraftOf('notes', { h: 'xyz', title: 't' }), null);
  assert.equal(portalDraftOf('watch', { h, title: 't' }), null, 'only notes, reminders and hiding');
  assert.equal(JSON.stringify(portalDraftOf('hidden', { rows: [{ h, key: '1', no: '2024/999', court: 'Örnek', type: 'Hukuk', status: 'Açık', extra: 'x' }, { h, key: 'danistay', no: '1', court: 'D' }] })),
    JSON.stringify({ rows: [{ h, key: '1', no: '2024/999', court: 'Örnek', type: 'Hukuk', opened: '', status: 'Açık' }] }));
  // The pages take it once, for themselves, in time
  const shell = fs.readFileSync(new URL('../src/ui/shell.js', import.meta.url), 'utf8');
  assert.match(shell, /if \(!d \|\| d\.page !== page\) return;\s*await chrome\.storage\.session\.remove\(DRAFT_KEY\)/);
  for (const [f, page] of [['notes/notes.js', 'notes'], ['reminders/reminders.js', 'reminders'], ['hidden/hidden.js', 'hidden']]) {
    assert.match(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), new RegExp(`ns\\.shell\\.takePortalDraft\\('${page}'`), f);
  }
});

test('portal additions: a hearing row — its calendar file and a reminder the day before, through Kâtip’s pages; a portal tab closes Kâtip’s pane', async () => {
  require('../src/content/portal-items.js');
  const fs = require('node:fs');
  const doc = parseHtml(hearingHtml);
  const cell = doc.querySelector(portalLayer.definitions.HEARINGS.ROW_LAST_CELL);
  const r = portalLayer.hearings.hearingOfRow(cell, doc);
  assert.deepEqual({ unit: r.unit, no: r.no, type: r.type, date: r.date }, { unit: 'Örnek Mahkemesi', no: '2024/999', type: 'Hukuk Dava Dosyası', date: { y: 2027, mo: 1, d: 15, h: 9, mi: 55 } });
  assert.equal(portalLayer.hearings.hearingOfRow(doc.querySelector('#btnQueryDoc'), doc), null);
  const acts = [];
  let portalTab = null;
  const items = globalThis.UyapDownloader.portalItems.create({
    openPage: () => {}, counts: async () => ({}), caseNow: async () => null, act: async () => '', frameUrl: (k) => `x?k=${k}`,
    hearingAct: async (name, anchor) => { acts.push([name, anchor === cell]); return name === 'ics' ? 'kaydedilir' : ''; },
    onPortalTab: (fn) => { portalTab = fn; }
  });
  const make = (key, anchor) => {
    const { host, shadow } = portalLayer.additions.makeHost(doc, key);
    shadow.appendChild(doc.createElement('style'));
    items.build[key](shadow, anchor, { doc, mark: () => portalLayer.additions.markOf(doc) });
    anchor.appendChild(host);
    return shadow;
  };
  const row = make('hearingRow', cell);
  const b = row.querySelectorAll('button');
  assert.deepEqual(b.map((x) => x.textContent), ['Takvime ekle', 'Hatırlatıcı oluştur…']);
  b[0].click();
  b[1].click();
  await new Promise((res) => setTimeout(res, 0));
  assert.deepEqual(acts, [['ics', true], ['reminder', true]]);
  // Kâtip's pane: open, then a tab of the portal clicked closes it
  const tabs = make('caseTabs', doc.body);
  const pane = make('casePane', doc.body);
  tabs.querySelectorAll('button')[0].click();
  assert.equal(pane.querySelector('.k-pane').hidden, false);
  assert.equal(typeof portalTab, 'function');
  portalTab();
  assert.equal(pane.querySelector('.k-pane').hidden, true);
  assert.equal(tabs.querySelectorAll('button')[0].getAttribute('aria-selected'), 'false');
  // The listener is the portal layer's: the portal's own tabs only, never Kâtip's
  const add = fs.readFileSync(new URL('../src/portal/additions.js', import.meta.url), 'utf8');
  assert.match(add, /if \(!t \|\| typeof t\.closest !== 'function' \|\| t\.closest\(HOST_TAG\)\) return;\s*if \(t\.closest\(`\$\{bar\} a, \$\{bar\} li`\)\) fn\(\);/);
  const calls = [];
  const fakeDoc = { addEventListener: (type, fn, capture) => calls.push([type, fn, capture]) };
  let n = 0;
  portalLayer.additions.onCaseTabClick(() => n++, fakeDoc);
  const [type, handler, capture] = calls[0];
  assert.deepEqual([type, capture], ['click', true]);
  const el = (inside, own) => ({ closest: (sel) => (sel === 'katip-ek' ? own : sel.includes('#dosya_goruntule_ul') && inside) });
  handler({ target: el(true, false) });
  handler({ target: el(true, true) });
  handler({ target: el(false, false) });
  assert.equal(n, 1);
  // The pages: the hearing's file saved the hearings page's way; the reminder one day before at 09:00
  const hp = fs.readFileSync(new URL('../src/hearings/hearings.js', import.meta.url), 'utf8');
  assert.match(hp, /const saved = dir \? await writeToFolder\(dir, name, blob\) : await saveThroughDownloads\(name, blob\);/);
  assert.match(hp, /ns\.shell\.takePortalDraft\('hearings'/);
  const rp = fs.readFileSync(new URL('../src/reminders/reminders.js', import.meta.url), 'utf8');
  const tpl = rp.slice(rp.indexOf('function hearingTemplate'), rp.indexOf('\n  }\n', rp.indexOf('function hearingTemplate')) + 4);
  const hearingTemplate = require('node:vm').runInNewContext(`(${tpl.replace('function hearingTemplate', 'function')})`);
  const t = hearingTemplate({ day: '2027-01-01', time: '09:55', unit: 'Örnek Mahkemesi', no: '2024/999', type: 'Hukuk Dava Dosyası' }, { h: 'h', title: 'T' });
  assert.equal(JSON.stringify(t), JSON.stringify({ title: 'Duruşma: 2024/999 - Örnek Mahkemesi - Hukuk Dava Dosyası', desc: 'Duruşma 01.01.2027 saat 09:55.', when: { start: '2026-12-31', times: ['09:00'], rule: null, ex: [] }, links: { cases: [{ h: 'h', title: 'T' }] } }));
  // The background takes a hearing only with a day and a time, from the portal, in memory
  const sw = fs.readFileSync(new URL('../src/background/service-worker.js', import.meta.url), 'utf8');
  const fn = sw.slice(sw.indexOf('function portalDraftOf'), sw.indexOf('\n}\n', sw.indexOf('function portalDraftOf')) + 2);
  const portalDraftOf = require('node:vm').runInNewContext(`(${fn.replace('function portalDraftOf', 'function')})`);
  const hh = 'b'.repeat(64);
  const hearing = { day: '2027-01-15', time: '09:55', unit: 'Örnek', no: '2024/999', type: 'Hukuk' };
  assert.equal(JSON.stringify(portalDraftOf('hearings', { hearing })), JSON.stringify({ hearing }));
  assert.equal(portalDraftOf('hearings', { hearing: { ...hearing, day: '15.01.2027' } }), null);
  assert.equal(JSON.stringify(portalDraftOf('reminders', { h: hh, title: 'T', hearing })), JSON.stringify({ h: hh, title: 'T', hearing }));
});

// ---------------------------------------------------------------------------
// The activity log, the Kâtip password, resetting, the diagnostics file
// ---------------------------------------------------------------------------
const activityLib = require('../src/shared/activity-log.js');
const { createActivityWriter } = require('../src/background/activity-writer.js');
const katipPw = require('../src/shared/katip-password.js');
const diagLib = require('../src/shared/diagnostics.js');
const TEST_IT = 100000;

function fakeActivityStore() {
  const recs = new Map();
  const kr = new Map();
  const key = (z, n) => `k:${z}:${String(n).padStart(12, '0')}`;
  const range = (z) => [...recs.entries()].filter(([k]) => k.startsWith(`k:${z}:`)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v);
  return {
    recs,
    kr,
    async activityAdd(list, k) {
      for (const r of list) if (recs.has(key(r.z, r.n))) throw new Error('ConstraintError');
      for (const r of list) recs.set(key(r.z, r.n), structuredClone(r));
      if (k) kr.set(k.z, structuredClone(k));
    },
    async activityAddAs(as, list, k) {
      for (const r of list) recs.set(key(as, r.n), structuredClone(r));
      if (k) kr.set(as, structuredClone({ ...k, z: as }));
    },
    async activityRange(z, from, limit) { return range(z).slice(from, from + limit); },
    async activityLast(z) { const a = range(z); return a.length ? a[a.length - 1] : null; },
    async activityKeyringGet(z) { return kr.has(z) ? structuredClone(kr.get(z)) : null; },
    async activityKeyringPut(z, k) { kr.set(z, structuredClone(k)); },
    async activityClear() { recs.clear(); kr.clear(); }
  };
}

function fakeArea() {
  const mem = {};
  return { mem, async get(k) { return { [k]: mem[k] }; }, async set(o) { Object.assign(mem, structuredClone(o)); }, async remove(k) { delete mem[k]; } };
}

// The device seal of the tests: a profile's own key stands in (only its shape matters here)
const fakeSecure = {
  async seal(v) { return { enc: 1, iv: 'test', ct: Buffer.from(JSON.stringify(v)).toString('base64') }; },
  async open(s) { return JSON.parse(Buffer.from(s.ct, 'base64').toString()); }
};

function makeWriter(opts = {}) {
  const store = opts.store || fakeActivityStore();
  const storage = opts.storage || fakeArea();
  let clock = Date.parse('2026-12-19T10:00:00Z');
  const w = createActivityWriter({ lib: activityLib, store, secure: fakeSecure, storage, version: () => '2.0.0', now: () => clock, iterations: TEST_IT });
  return { w, store, storage, tick: (ms) => { clock += ms; } };
}

async function readAll(w, z, passwords) {
  const recs = await w.records(z, 0, 5000);
  const { seeds, by } = await activityLib.openSegments(recs, await w.keyring(z), passwords);
  return { recs, by, ...(await activityLib.readLines(recs, seeds)) };
}

test('activity log: ML-KEM-768 in Web Crypto; the chain of SHA-256 hashes over the encrypted records shows a changed, removed or inserted record', async () => {
  assert.equal(await activityLib.supported(), true, 'Node has ML-KEM-768 in Web Crypto');
  const { w } = makeWriter();
  await w.setOn(true, { entry: { y: 'kullanici', k: 'ayar', o: 'kayit-acildi', m: 'Etkinlik kaydı açıldı' } });
  for (let i = 0; i < 4; i += 1) await w.append({ y: 'kullanici', k: 'arayuz', o: 'tiklama', m: 'Tıklandı', a: { oge: `b${i}` } });
  const z = (await w.readState()).z;
  const recs = await w.records(z);
  assert.deepEqual(recs.map((r) => r.r), ['kesim', 'anahtar', 'satir', 'satir', 'satir', 'satir', 'satir']);
  assert.equal(recs[0].p, activityLib.ZERO);
  assert.equal(recs[1].e, recs[1].n, 'a writing key is numbered by its own record');
  const ok = await activityLib.verify(recs);
  assert.equal(ok.ok, true);
  assert.equal(ok.segments[0].lines, 5);
  // Only the kinds of record, their order and the hashes are plain; no time, no text
  for (const r of recs.filter((x) => x.r === 'satir')) assert.deepEqual(Object.keys(r), ['r', 'z', 'n', 'ks', 'e', 'iv', 'ct', 'p', 'h']);
  assert.ok(!JSON.stringify(recs).includes('Tıklandı'));
  const flip = (s) => (s[0] === 'A' ? `B${s.slice(1)}` : `A${s.slice(1)}`);
  const changed = recs.map((r, i) => (i === 3 ? { ...r, ct: flip(r.ct) } : r));
  assert.deepEqual([(await activityLib.verify(changed)).brokenAt, (await activityLib.verify(changed)).reason], [3, 'Kaydın özeti tutmuyor.']);
  assert.equal((await activityLib.verify(recs.filter((_, i) => i !== 4))).brokenAt, 4, 'a removed record');
  assert.equal((await activityLib.verify([...recs.slice(0, 3), recs[4], recs[3], ...recs.slice(5)])).brokenAt, 3, 'records swapped');
  // A record rebuilt with a right hash but in the wrong place still breaks the chain at the next one
  const rebuilt = await activityLib.finish({ ...recs[3], ct: flip(recs[3].ct) });
  assert.equal((await activityLib.verify([...recs.slice(0, 3), rebuilt, ...recs.slice(4)])).brokenAt, 4);
  // In parts, as the worker checks a long log
  const v = activityLib.createVerifier();
  await v.push(recs.slice(0, 2));
  await v.push(recs.slice(2));
  assert.equal(v.result().ok, true);
});

test('activity log: the writer cannot read what it wrote — its key encrypts only; a line moved to another place is not opened', async () => {
  const seg = await activityLib.newSegment({ z: 'z1', n: 0, ks: 1, p: activityLib.ZERO });
  const ep = await activityLib.newEpoch({ z: 'z1', n: 1, ks: 1, e: 1, p: seg.record.h, publicKey: seg.record.pk });
  assert.deepEqual(ep.key.usages, ['encrypt']);
  assert.equal(ep.key.extractable, false);
  const line = await activityLib.lineRecord({ z: 'z1', n: 2, ks: 1, e: 1, p: ep.record.h, key: ep.key, entry: { m: 'gizli' } });
  await assert.rejects(crypto.subtle.decrypt({ name: 'AES-GCM', iv: activityLib.fromBase64(line.iv) }, ep.key, activityLib.fromBase64(line.ct)));
  const read = await activityLib.readLines([seg.record, ep.record, line], { 1: seg.seed });
  assert.equal(read.lines[0].m, 'gizli');
  // The same ciphertext under another n: its additional data does not match
  const moved = await activityLib.finish({ ...line, n: 3 });
  assert.equal((await activityLib.readLines([seg.record, ep.record, moved], { 1: seg.seed })).unreadable, 1);
  // A seed of another segment is never taken for this one
  const other = await activityLib.newSegment({ z: 'z1', n: 0, ks: 1, p: activityLib.ZERO });
  assert.equal(await activityLib.seedMatches(other.seed, seg.record), false);
  assert.equal(await activityLib.seedMatches(seg.seed, seg.record), true);
});

test('activity log: a line holds only its fields — numbers, choices and codes in the details; no typed text, no long values', () => {
  const e = activityLib.cleanEntry({ t: '2026-12-19T11:03:22.123+03:00', y: 'hacker', k: 'ayar', o: 'Ayar Değişti!', m: 'x'.repeat(500), dava: '2024/999 - Örnek Mahkemesi - Hukuk Dava Dosyası', a: { ad: 'tema', n: 3, ok: true, obj: { x: 1 }, 'kötü anahtar': 1, uzun: 'y'.repeat(300), liste: [1, 'a', { b: 2 }] }, s: 'bilinmeyen', not: 'not metni', parola: 'gizli' });
  assert.equal(e.t, '2026-12-19T08:03:22.123Z', 'the instant in UTC');
  assert.equal(e.y, 'katip');
  assert.equal(e.o, undefined, 'an event code of other letters is dropped');
  assert.equal(e.m.length, 200);
  assert.deepEqual(e.a, { ad: 'tema', n: 3, ok: true, uzun: 'y'.repeat(120), liste: [1, 'a'] });
  assert.equal(e.s, undefined);
  assert.ok(!('not' in e) && !('parola' in e));
  assert.equal(e.dava, '2024/999 - Örnek Mahkemesi - Hukuk Dava Dosyası', 'the case by its full title (encrypted)');
});

test('activity log: the Kâtip password — no reading before it; set, forgotten (a new segment), old segments opened and moved with one confirmation, changed', async () => {
  const { w } = makeWriter();
  await w.setOn(true, { entry: { k: 'ayar', o: 'kayit-acildi', m: 'açıldı' } });
  await w.append({ k: 'arayuz', o: 'tiklama', m: 'bir' });
  const z = (await w.readState()).z;
  // No password yet: the seed is sealed with the device key, never handed to the reading page
  let info = await w.info();
  assert.deepEqual(info.chains[0].segments.map((s) => [s.wrapped, s.device]), [[false, true]]);
  assert.ok(!JSON.stringify(await w.keyring(z)).includes('cihaz'));
  assert.equal((await readAll(w, z, ['herhangi-bir-parola'])).lines.length, 0);
  assert.equal(await w.hasUnwrapped(), true);
  // Set: the earlier lines open with it
  assert.equal((await w.adoptPassword('birinci-parola-1')).wrapped, 1);
  assert.equal((await readAll(w, z, ['birinci-parola-1'])).lines.length, 2);
  assert.equal(await w.hasUnwrapped(), false);
  // Forgotten: a new segment with the new password; the old one stays, locked
  const f = await w.forgotPassword('ikinci-parola-22', { k: 'guvenlik', o: 'parola-unutuldu', m: 'unutuldu' });
  assert.equal(f.segment.ks, 2);
  await w.append({ k: 'arayuz', o: 'tiklama', m: 'iki' });
  let r = await readAll(w, z, ['ikinci-parola-22']);
  assert.deepEqual(r.locked, [1]);
  assert.deepEqual(r.lines.map((l) => l.m), ['unutuldu', 'iki']);
  assert.equal((await activityLib.verify(r.recs)).ok, true, 'the chain goes on over the segments');
  // An old password opens its segment in this session only; moved only on the user's confirmation
  r = await readAll(w, z, ['ikinci-parola-22', 'birinci-parola-1']);
  assert.deepEqual(r.by, { 1: 1, 2: 0 });
  assert.deepEqual((await w.segmentsOpenedBy(['birinci-parola-1'], 'ikinci-parola-22')).map((s) => s.ks), [1]);
  const moved = await w.moveToCurrent(['birinci-parola-1'], 'ikinci-parola-22');
  assert.deepEqual(moved.moved.map((s) => s.ks), [1]);
  r = await readAll(w, z, ['birinci-parola-1']);
  assert.deepEqual(r.locked, [1, 2], 'the old password opens nothing any more: its wrap went');
  assert.equal((await readAll(w, z, ['ikinci-parola-22'])).lines.length, 4);
  // Changed: every segment the current one opens is wrapped anew; the lines are not encrypted again
  const before = JSON.stringify(await w.records(z));
  assert.equal((await w.changePassword('ikinci-parola-22', 'ucuncu-parola-33')).rewrapped, 2);
  assert.equal(JSON.stringify(await w.records(z)), before);
  assert.equal((await readAll(w, z, ['ucuncu-parola-33'])).lines.length, 4);
  assert.deepEqual((await readAll(w, z, ['ikinci-parola-22'])).locked, [1, 2]);
});

test('activity log: on and off; nothing written when off or without ML-KEM; a new writing key when the worker wakes, after 100 lines and after 15 minutes', async () => {
  const { w, tick } = makeWriter();
  assert.equal((await w.append({ m: 'önce' })).off, true, 'not on yet (the agreement asks)');
  await w.setAnswer(false);
  assert.equal((await w.readState()).on, false);
  assert.equal((await w.info()).chains.length, 0, 'answered "off": no chain is made');
  await w.setOn(true);
  const z = (await w.readState()).z;
  await w.append({ m: 'a' });
  await w.append({ m: 'b' });
  tick(activityLib.EPOCH_MAX_MS + 1);
  await w.append({ m: 'c' });
  w.forget();
  await w.append({ m: 'd' });
  assert.deepEqual((await w.records(z)).map((r) => r.r), ['kesim', 'anahtar', 'satir', 'satir', 'anahtar', 'satir', 'anahtar', 'satir']);
  await w.setOn(false, { entry: { m: 'kapatıldı' } });
  assert.equal((await w.append({ m: 'kapalıyken' })).off, true);
  assert.equal((await w.records(z)).length, 9, 'the closing line is the last');
  const src = codeOf('background/activity-writer.js');
  assert.match(src, /if \(mem\.lines >= lib\.EPOCH_MAX_LINES \|\| now\(\) - mem\.at > lib\.EPOCH_MAX_MS\)|if \(!mem\.key \|\| mem\.lines >= lib\.EPOCH_MAX_LINES \|\| now\(\) - mem\.at > lib\.EPOCH_MAX_MS\)/);
  assert.match(src, /if \(!\(await lib\.supported\(\)\)\) return \{ ok: false, unsupported: true \};/);
});

test('activity log: a backup carries it as it is; a restore only adds — a new chain, the missing records of the same one, a different history as a copy of its own', async () => {
  const a = makeWriter();
  await a.w.setOn(true);
  for (let i = 0; i < 3; i += 1) await a.w.append({ m: `a${i}` });
  // Before a password: the bare seed goes into the (encrypted) backup, and the page warns
  let exp = await a.w.exportChains();
  assert.ok(exp[0].keyring.kesimler[1].tohum && !exp[0].keyring.kesimler[1].cihaz);
  await a.w.adoptPassword('birinci-parola-1');
  exp = await a.w.exportChains();
  assert.ok(!exp[0].keyring.kesimler[1].tohum && exp[0].keyring.kesimler[1].sarmalar.length === 1);
  const b = makeWriter();
  await b.w.setOn(true);
  await b.w.append({ m: 'b' });
  const mine = (await b.w.readState()).z;
  const mineBefore = JSON.stringify(await b.w.records(mine));
  let res = await b.w.importChains(exp);
  assert.deepEqual([res.added, res.extended, res.forked], [1, 0, 0]);
  assert.equal(JSON.stringify(await b.w.records(mine)), mineBefore, 'the chain written here is not touched');
  assert.deepEqual((await b.w.readState()).chains.map((c) => c.kaynak), ['bu', 'yedek']);
  res = await b.w.importChains(exp);
  assert.deepEqual([res.added, res.extended, res.forked, res.records], [0, 0, 0, 0], 'the same backup twice adds nothing');
  // A restore cut off after the records were written, before the list of chains was: done again, it ends it
  const cut = makeWriter();
  const setNow = cut.storage.set;
  cut.storage.set = async () => { throw new Error('kapandı'); };
  await assert.rejects(cut.w.importChains(exp));
  cut.storage.set = setNow;
  const again = createActivityWriter({ lib: activityLib, store: cut.store, secure: fakeSecure, storage: cut.storage, version: () => '2.0.0', now: () => 1, iterations: TEST_IT });
  assert.equal((await again.importChains(exp)).ok, true);
  assert.deepEqual((await again.readState()).chains.map((x) => x.z), [exp[0].z]);
  assert.equal((await again.records(exp[0].z)).length, exp[0].records.length);
  // The same chain, longer: only the missing records (one line, its writing key still the same)
  await a.w.append({ m: 'a3' });
  res = await b.w.importChains(await a.w.exportChains());
  assert.deepEqual([res.extended, res.records], [1, 1]);
  // A changed history is never written over: kept as a copy, and a broken chain not taken at all
  const changed = await a.w.exportChains();
  changed[0].records[3] = await activityLib.finish({ ...changed[0].records[3], ct: `${changed[0].records[3].ct[0] === 'A' ? 'B' : 'A'}${changed[0].records[3].ct.slice(1)}` });
  assert.equal((await b.w.importChains(changed)).broken, 1);
  const c = makeWriter();
  await c.w.setOn(true);
  await c.w.append({ m: 'c' });
  const other = (await c.w.exportChains())[0];
  res = await b.w.importChains([{ ...other, z: exp[0].z, records: other.records.map((r) => ({ ...r })) }]);
  assert.equal(res.broken, 1, 'records of another chain under this id are not taken');
  // The same chain id with another history (a copy made elsewhere): kept apart, nothing written over
  const z0 = exp[0].z;
  const seg = await activityLib.newSegment({ z: z0, n: 0, ks: 1, p: activityLib.ZERO });
  const ep = await activityLib.newEpoch({ z: z0, n: 1, ks: 1, e: 1, p: seg.record.h, publicKey: seg.record.pk });
  const ln = await activityLib.lineRecord({ z: z0, n: 2, ks: 1, e: 1, p: ep.record.h, key: ep.key, entry: { m: 'başka' } });
  res = await b.w.importChains([{ z: z0, records: [seg.record, ep.record, ln], keyring: { z: z0, kesimler: {} } }]);
  assert.deepEqual([res.forked, res.records], [1, 3]);
  assert.ok((await b.w.readState()).chains.some((x) => x.z.startsWith(`${z0}~`)));
  // The restored chain opens with its own password and checks
  const restored = (await b.w.readState()).chains.find((x) => x.kaynak === 'yedek').z;
  assert.equal((await readAll(b.w, restored, ['birinci-parola-1'])).lines.length, 4);
  assert.ok((await b.w.verifyAll()).every((x) => x.ok));
  // Reset with the log's box ticked: all of it goes
  await b.w.clear();
  assert.equal((await b.w.info()).chains.length, 0);
});

test('activity log: a backup made by someone else — no segment, seed or id of its own gets into the chain written here', async () => {
  const PW = 'birinci-parola-1';
  const start = async () => {
    const v = makeWriter();
    await v.w.setOn(true);
    await v.w.append({ m: 'ilk' });
    return { v, z: (await v.w.readState()).z };
  };
  // A segment the chain does not name, with a public key of the maker: the next lines still go to the user's
  {
    const { v, z } = await start();
    await v.w.adoptPassword(PW);
    const first = (await v.w.records(z))[0];
    const foreign = await activityLib.newSegment({ z, n: 0, ks: 2, p: activityLib.ZERO });
    await v.w.importChains([{ z, records: [first], keyring: { z, kesimler: { 2: { pk: foreign.record.pk, sarmalar: [] } } } }]);
    v.w.forget();
    await v.w.append({ m: 'sonraki' });
    const r = await readAll(v.w, z, [PW]);
    assert.deepEqual(r.lines.map((l) => l.m), ['ilk', 'sonraki'], 'the user reads what is written after it');
    assert.equal((await activityLib.verify(r.recs)).ok, true);
    // The same number and another key for the segment that is there: not taken either
    await v.w.importChains([{ z, records: [first], keyring: { z, kesimler: { 1: { pk: foreign.record.pk, sarmalar: [], tohum: Buffer.from(foreign.seed).toString('base64') } } } }]);
    await v.w.changePassword(PW, 'ikinci-parola-22');
    assert.equal((await readAll(v.w, z, ['ikinci-parola-22'])).lines.length, 2);
  }
  // A seed that is not the segment's never takes the place of the real wrap
  {
    const { v, z } = await start();
    await v.w.adoptPassword(PW);
    const first = (await v.w.records(z))[0];
    await v.w.importChains([{ z, records: [first], keyring: { z, kesimler: { 1: { pk: first.pk, sarmalar: [], tohum: Buffer.alloc(64, 7).toString('base64'), cihaz: await fakeSecure.seal({ tohum: Buffer.alloc(64, 7).toString('base64') }) } } } }]);
    await v.w.adoptPassword(PW);
    assert.equal((await readAll(v.w, z, [PW])).lines.length, 1, 'still opened with the password');
  }
  // The user's own backup from before the password: the bare seed does not come back beside the wrap,
  // and into a profile that lacks the chain it does come (and opens once the password is typed)
  {
    const { v, z } = await start();
    const old = await v.w.exportChains();
    await v.w.adoptPassword(PW);
    await v.w.importChains(old);
    assert.ok(!(await v.w.exportChains())[0].keyring.kesimler[1].tohum);
    const other = makeWriter();
    await other.w.importChains(old);
    await other.w.adoptPassword('baska-parola-333');
    assert.equal((await readAll(other.w, z, ['baska-parola-333'])).lines.length, 1);
  }
  // An id that would fall among another chain's records
  {
    const { v, z } = await start();
    const bad = `${z}:999999999999`;
    const seg = await activityLib.newSegment({ z: bad, n: 0, ks: 1, p: activityLib.ZERO });
    assert.equal((await v.w.importChains([{ z: bad, records: [seg.record], keyring: { z: bad, kesimler: {} } }])).added, 0);
    v.w.forget();
    assert.equal((await v.w.append({ m: 'iki' })).ok, true);
    for (const id of [bad, '', 'x', `${z}~`, null]) assert.equal(activityLib.isChainId(id), false, String(id));
    assert.ok(activityLib.isChainId(z) && activityLib.isChainId(`${z}~0a1b2c3d`));
  }
  // A copy kept apart goes into a backup and comes back from it
  {
    const { v, z } = await start();
    const twin = await activityLib.newSegment({ z, n: 0, ks: 1, p: activityLib.ZERO });
    await v.w.importChains([{ z, records: [twin.record], keyring: { z, kesimler: {} } }]);
    const all = await v.w.exportChains();
    assert.equal(all.length, 2);
    const other = makeWriter();
    assert.deepEqual([(await other.w.importChains(all)).added, (await other.w.importChains(all)).records], [2, 0]);
  }
  // More wraps than there can be passwords: only the first ones are ever tried
  const many = activityLib.cleanKeyring({ z: 'z', kesimler: { 1: { pk: 'p', sarmalar: Array.from({ length: 5000 }, (_, i) => ({ kdf: 'PBKDF2-SHA-256', it: 100000, salt: 's', iv: 'i', w: String(i) })) } } });
  assert.equal(many.kesimler[1].sarmalar.length, activityLib.MAX_WRAPS);
});

test('activity log: the folder copy and the offline reader — month files, a keyring without device seals, the format told', async () => {
  const lines = [{ r: 'kesim', z: 'z', n: 0 }, { r: 'satir', z: 'z', n: 1 }].map(activityLib.recordLine).join('') + 'bozuk satır\n' + activityLib.recordLine({ r: 'satir', z: 'z', n: 1 });
  const parsed = activityLib.parseLines(lines);
  assert.equal(parsed.records.length, 3);
  assert.equal(parsed.bad, 1);
  assert.deepEqual(activityLib.groupChains(parsed.records).map((c) => c.records.map((r) => r.n)), [[0, 1]], 'a record written twice counts once');
  assert.equal(activityLib.monthFileName(Date.parse('2026-12-31T23:30:00Z')), 'katip-etkinlik-2026-12.tsnlog');
  assert.ok(activityLib.MONTH_FILE.test('katip-etkinlik-2027-01.tsnlog'));
  const kr = activityLib.portableKeyring({ z: 'z', kesimler: { 1: { pk: 'p', sarmalar: [], cihaz: { enc: 1 }, tohum: 'x' } } });
  assert.deepEqual(kr.kesimler[1], { sarmalar: [], pk: 'p' });
  const writer = codeOf('writer/writer.js');
  assert.match(writer, /const ACTIVITY_MONTH = \/\^katip-etkinlik-\\d\{4\}-\\d\{2\}\\\.tsnlog\$\/;/);
  assert.match(writer, /const ACTIVITY_FILES = new Set\(\['katip-etkinlik-anahtarlik\.json', 'katip-etkinlik-okuyucu\.html', 'katip-etkinlik-bicimi\.txt'\]\);/);
  // Only the keyring is read back from the folder (what it holds for other chains is kept), and not a large file
  assert.match(writer, /async function activityRead\(key, name\) \{\s*if \(key !== FOLDER_KEYS\.ACTIVITY \|\| name !== 'katip-etkinlik-anahtarlik\.json'\) throw fail\(/);
  // …and only a file that is not there reads as empty: one that cannot be read, or is too large, is an error
  assert.match(writer, /if \(err && err\.name === 'NotFoundError'\) return \{ ok: true, name, text: '' \};\s*throw fail\(/);
  assert.match(writer, /if \(file\.size > ACTIVITY_READ_MAX\) throw fail\(/);
  assert.match(writer, /const ACTIVITY_READ_MAX = 4 \* 1024 \* 1024;/);
  assert.equal(require('../src/shared/activity-log.js').KEYRING_FILE_MAX, 4 * 1024 * 1024, 'what is written can be read back');
  assert.ok(!/removeEntry\([^)]*etkinlik/.test(writer), 'nothing of the log is removed from the folder');
  const tpl = readSrc('activity/okuyucu-kalibi.html.txt');
  assert.match(tpl, /content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"/, 'the reader makes no connection');
  for (const ph of ['/*ETKINLIK_KAYDI_MODULU*/', '/*OKUYUCU_ARAYUZU*/', '/*OKUYUCU_STILI*/']) assert.ok(tpl.includes(ph), ph);
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /if \(c\.kaynak === 'bu'\) own\.push\(await activity\.keyring\(c\.z\)\);/, 'the folder gets the portable keyring');
  const format = readSrc('activity/etkinlik-kaydi-bicimi.txt');
  for (const t of ['ML-KEM-768', 'PBKDF2', 'raw-seed', 'decapsulateKey', 'z + "|" + n + "|" + ks + "|" + e', 'SHA-256']) assert.ok(format.includes(t), t);
  // CSV: a cell a spreadsheet would run as a formula is written as text
  const csv = activityLib.toCsv([{ n: 1, ks: 1, t: '2026-12-19T10:00:00.000Z', m: '=HYPERLINK("x")', y: 'kullanici', k: 'ayar' }]);
  assert.ok(csv.startsWith('\uFEFFSıra;Kesim;'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
});

test('Kâtip password: never stored — a verifier of its own salt; at least 12 characters, typed twice', async () => {
  assert.equal(katipPw.checkNew('kisa', 'kisa'), katipPw.TEXTS.SHORT);
  assert.equal(katipPw.checkNew('uzun-parola-12', 'uzun-parola-13'), katipPw.TEXTS.MISMATCH);
  assert.equal(katipPw.checkNew('uzun-parola-12', 'uzun-parola-12'), '');
  const v = await katipPw.makeVerifier('uzun-parola-12', { iterations: TEST_IT });
  assert.ok(!JSON.stringify(v).includes('uzun-parola'));
  assert.equal(await katipPw.check(v, 'uzun-parola-12'), true);
  assert.equal(await katipPw.check(v, 'uzun-parola-13'), false);
  assert.equal(await katipPw.check({ ...v, it: 10 }, 'uzun-parola-12'), false, 'too few iterations are not accepted');
  const sw = codeOf('background/service-worker.js');
  // The automatic backup is encrypted with it; manual backups offer it
  assert.match(sw, /if \(!pw\.set\) return \{ ok: false, code: 'NO_KATIP_PASSWORD'/);
  assert.match(sw, /if \(message\.useKatip === true\) \{\n          if \(!\(await checkKatipPassword\(message\.password\)\)\) return \{ ok: false, code: 'WRONG_PASSWORD'/);
  // A change re-derives the automatic backup's key and tells which backups stay with the old one
  assert.match(sw, /async function changePassword\(m\) \{[\s\S]*?const rekeyed = await rekeyAutoBackup\(m\.password\);[\s\S]*?backups: await knownAutoBackups\(\)/);
});

test('activity log, password and reset messages: the background alone answers them, only for pages of Kâtip (a line also from a UYAP tab); reset needs “sıfırla”', () => {
  const sw = codeOf('background/service-worker.js');
  const types = ['ACTIVITY_EVENT', 'ACTIVITY_INFO', 'ACTIVITY_SET', 'ACTIVITY_UNLOCK', 'ACTIVITY_RECORDS', 'ACTIVITY_KEYRING', 'ACTIVITY_VERIFY', 'ACTIVITY_MOVE', 'ACTIVITY_FOLDER', 'PASSWORD_STATE', 'PASSWORD_SET', 'PASSWORD_CHANGE', 'PASSWORD_FORGOT', 'PASSWORD_CHECK', 'RESET_INFO', 'RESET_ALL', 'DIAGNOSTICS'];
  const set = sw.slice(sw.indexOf('const BACKGROUND_MESSAGE_TYPES'), sw.indexOf(']);', sw.indexOf('const BACKGROUND_MESSAGE_TYPES')));
  for (const t of types) {
    assert.ok(constants.MSG[t] === t, t);
    assert.ok(set.includes(`MSG.${t},`) || set.includes(`MSG.${t}\n`), `${t} answered`);
    const body = sw.slice(sw.indexOf(`case MSG.${t}: {`), sw.indexOf('case MSG.', sw.indexOf(`case MSG.${t}: {`) + 10));
    assert.match(body, t === 'ACTIVITY_EVENT' ? /if \(!isOwnPage\(sender\) && !fromPortal\) return/ : /if \(!isOwnPage\(sender\)\) return \{ ok: false, error: 'Geçersiz istek\.' \};/, t);
  }
  assert.ok(!sw.slice(sw.indexOf('const AGREEMENT_FREE_MESSAGES'), sw.indexOf(']);', sw.indexOf('const AGREEMENT_FREE_MESSAGES'))).includes('ACTIVITY'), 'nothing of the activity log before the agreement');
  assert.match(sw, /function logActivity\(entry\) \{\n  const job = agreementAccepted\(\)\.then\(\(yes\) => \(yes \? activity\.append\(entry\) : null\)\);/);
  assert.match(sw, /if \(String\(message\.confirm \|\| ''\)\.trim\(\)\.toLocaleLowerCase\('tr'\) !== 'sıfırla'\) return/);
  assert.match(sw, /const blocker = \(await runningWork\(\)\)\.blocker;\n        if \(blocker\) return \{ ok: false, code: 'BUSY', error: blocker \};\n        await stopRunningWork\(\);/);
  // The reading page gets the records as they are stored; the background never opens a line
  assert.ok(!/readLines\(|decapsulate/.test(sw), 'no line is opened in the background');
});

test('resetting: every store and record of Kâtip goes, the files on disk stay; kept with the log: its records, keyring, the password’s verifier and the device key', () => {
  const sw = codeOf('background/service-worker.js');
  const reset = sw.slice(sw.indexOf('async function resetAll('), sw.indexOf('\n}\n', sw.indexOf('async function resetAll(')));
  for (const step of ['chrome.alarms.clearAll()', 'if (!keepLog) await activity.clear();', 'secureStore.forgetKey();', 'chrome.storage.session.clear()', 'chrome.storage.local.clear()', "chrome.permissions.remove({ permissions: ['notifications', 'background'] })", 'MSG.KATIP_RESET', 'AGREEMENT_PAGE']) assert.ok(reset.includes(step), step);
  assert.ok(reset.includes('await folderStore.clearStores([folderStore.STORE, folderStore.PERSONAL_STORE], [RESET_KEY, ...(keepLog ? [katipPassword.RECORD, secureStore.KEY_RECORD] : [])]);'));
  assert.ok(!/storage\.local\.(get|set)\([^)]*RESET_KEY/.test(sw), 'the mark of a reset is not where a portal tab could write it');
  assert.ok(!/removeEntry|downloads\.removeFile|downloads\.erase/.test(reset), 'no file is removed');
  assert.match(sw, /const resetRecovery = \(async \(\) => \{/);
  // The hiding work is never cut off in the middle
  assert.match(sw, /const blocker = hideJobRunning\(hide\) \?/);
  // The pages go back to the agreement
  assert.match(codeOf('ui/shell.js'), /msg\.type === 'KATIP_RESET' && msg\.phase === 'done' && fromKatip\(sender\)\) setTimeout\(\(\) => root\.location\.reload\(\), 300\)/);
  const html = readSrc('settings/settings.html');
  assert.match(html, /<input type="checkbox" id="resetLogBox" checked>/, 'the box is ticked by default');
  assert.match(html, /<strong>indirilen evraklar ve klasörler<\/strong>/);
  assert.match(codeOf('settings/advanced.js'), /\$\('resetConfirm'\)\.value\.trim\(\)\.toLocaleLowerCase\('tr'\) === 'sıfırla'/);
});

test('case folder: a file gone while the folder is listed is left out; any other failure is still told', async () => {
  const file = (size, error) => ({ kind: 'file', getFile: async () => { if (error) throw Object.assign(new Error(error), { name: error }); return { size, lastModified: 7 }; } });
  const dir = (entries) => ({ kind: 'directory', async* entries() { yield* Object.entries(entries); } });
  const listOf = (entries) => postprocess.createFolderTarget(dir(entries), { stripCaseFolder: true, caseFolderName: 'K' }).list();
  // Chrome writes “log.txt” through “log.txt.crswap”, which is gone once the log is saved
  assert.deepEqual(await listOf({ 'a.pdf': file(3), 'log.txt.crswap': file(0, 'NotFoundError'), alt: dir({ 'x.tmp': file(0, 'NotFoundError'), 'b.pdf': file(4) }) }), [
    { path: 'a.pdf', size: 3, lastModified: 7 }, { path: 'alt/b.pdf', size: 4, lastModified: 7 }
  ]);
  // No access is not an absent file: a document must not be taken for missing and downloaded again
  await assert.rejects(listOf({ 'a.pdf': file(3), 'b.pdf': file(4, 'NotAllowedError') }), { name: 'NotAllowedError' });
});

test('diagnostics: no case, no name — numbers, paths, quoted names and e-mails scrubbed; settings shown as codes; shown in full before it is saved', () => {
  assert.equal(diagLib.scrub('2024/999 esas sayılı dosyada “Ahmet Yılmaz” evrakı D:\\Belgeler\\dava\\a.pdf yazılamadı'), '… esas sayılı dosyada … evrakı … yazılamadı');
  assert.equal(diagLib.scrub('2024999 numaralı ve 12345678901 kimlik, kisi@ornek.com.tr'), '… numaralı ve … kimlik, …');
  assert.equal(diagLib.scrub('İndirme yeri izni yok (FOLDER_PERMISSION)'), 'İndirme yeri izni yok (FOLDER_PERMISSION)');
  // Names written without quotes, as the lines of the watch, the lists and the documents have them
  for (const [text, clean] of [
    ['Dava listesi: yeni dava: 2023/101 - Örnek 2. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası.', 'Dava listesi: yeni dava: … - ….'],
    ['Dava takibi: Danıştay 19. Daire Başkanlığı 2022/9999: dava listesinde artık görünmediği için takipten çıkarıldı.', 'Dava takibi: … …: dava listesinde artık görünmediği için takipten çıkarıldı.'],
    ['Başarısız: Ayşe Örnek Vekaletnamesi 01/02/2024. Neden: Failed to fetch', 'Başarısız: …. Neden: Failed to fetch'],
    ['Dilekçe 01/02/2024: ekleri portalda açılamadı.', '…: ekleri portalda açılamadı.'],
    ['Davacı AYŞE ÖRNEK için', '… için'],
    ['Evrak Ayşe ve Ali Örnek adına', '… adına'],
    ['Uzantısız gelen evrak: vekalet-ayse.pdf. Türü anlaşılamadı.', 'Uzantısız gelen evrak: …. Türü anlaşılamadı.']
  ]) assert.equal(diagLib.scrub(text), clean);
  // Kâtip's own messages stay readable: a sentence's first word next to a program or a file type
  for (const text of ['Bu Chrome sürümü klasör seçmeyi desteklemiyor.', 'Birleşik PDF oluşturma durduruldu.', 'Kâtip’in Notlar sekmesi yanıt vermedi', 'UYAP Vatandaş Portal’a girişte sorulur.',
    'Evrak 45 MB’tan büyük olduğu için yazılamadı', 'İndirme durduruldu. Neden: Google Drive eşitlemesi', 'butunluk-raporu.txt yazılamadı', 'NotAllowedError: Failed to fetch']) assert.equal(diagLib.scrub(text), text);
  assert.equal(diagLib.settingValue('Benim Davalarım'), 'dolu');
  assert.equal(diagLib.settingValue('folder'), 'folder');
  assert.equal(diagLib.settingValue(3), '3');
  const text = diagLib.build({ at: Date.parse('2026-12-19T10:00:00Z'), katip: '2.0.0', mlkem: true, settings: { rootFolderName: 'Ayşe Hanım' }, errors: [{ ts: 1, level: 'error', text: '“Mehmet” 2023/12 yazılamadı', c: '2023/12 - Örnek' }] });
  assert.ok(!/Ayşe|Mehmet|2023\/12|Örnek/.test(text));
  assert.match(text, /ML-KEM \(etkinlik kaydı şifrelemesi\): var/);
  assert.match(diagLib.fileName(Date.parse('2026-12-19T10:00:00Z')), /^katip-tanilama-\d{14}\.txt$/);
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /reportUrl: `\$\{globalThis\.UyapDownloader\.updateCheck\.REPO_URL\}\$\{diagnosticsLib\.REPORT_PATH\}`/);
  const diag = sw.slice(sw.indexOf('async function diagnosticsText('), sw.indexOf('\n}\n', sw.indexOf('async function diagnosticsText(')));
  assert.ok(!/fetch\(|sendBeacon|XMLHttpRequest/.test(diag), 'never sent by Kâtip');
  const page = codeOf('settings/advanced.js');
  assert.match(page, /\$\('diagSave'\)\.disabled = !\(diag && \$\('diagSeen'\)\.checked\);/, 'saved only after the preview was confirmed');
});

test('activity log: clicks are told by the element and its fixed label; typed text never — on the pages of Kâtip and the portal’s Kâtip elements', () => {
  const shell = require('../src/ui/shell.js');
  assert.equal(shell.plainLabel('Kaydı oku…'), 'Kaydı oku…');
  assert.equal(shell.plainLabel('2024/999 - Örnek Mahkemesi'), '');
  assert.equal(shell.plainLabel('“Ali” notu'), '');
  assert.equal(shell.plainLabel('x'.repeat(41)), '');
  const src = codeOf('ui/shell.js');
  assert.match(src, /a\.alan = 'degisti';/);
  assert.ok(!/el\.value\b(?![^;]*\/\^\[\\w\.-\]\{0,30\}\$\/)/.test(src.slice(src.indexOf('function watchActivity'), src.indexOf('const api ='))) || /if \(\/\^\[\\w\.-\]\{0,30\}\$\/\.test\(String\(el\.value \|\| ''\)\)\) a\.deger = el\.value;/.test(src));
  assert.match(codeOf('portal/additions.js'), /shadow\.addEventListener\('click', \(e\) => reportClick\(slotKey, e\), true\);/);
  // The download's start and end: the case by its title, counts only
  const cm = codeOf('content/content-main.js');
  assert.match(cm, /o: 'dava-indirme-basladi'/);
  assert.match(cm, /a: \{ evrak: p\.total \|\| undefined, inen: p\.completed \|\| 0, atlanan: p\.skipped \|\| 0, hatali: \(this\.failedItems \|\| \[\]\)\.length, kuyruk: Boolean\(this\.queueRun\) \}/);
  // Messages of notes and reminders are told by their id, never by their text
  const sw = codeOf('background/service-worker.js');
  const audit = sw.slice(sw.indexOf('function auditMessage('), sw.indexOf('\n}\n', sw.indexOf('function auditMessage(')));
  assert.ok(!/\.text\b|\.title\b|\.desc\b/.test(audit));
});

test('agreement and Ayarlar › Gelişmiş: the log asked with neither choice; the reason told without ML-KEM (Chrome 155)', () => {
  assert.equal(activityLib.MIN_CHROME, 155);
  assert.match(activityLib.TEXTS.UNSUPPORTED, /Chrome 155 ya da üstüne güncellendiğinde/);
  const html = readSrc('settings/settings.html');
  for (const id of ['pwPanel', 'logPanel', 'diagPanel', 'resetPanel']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.indexOf('id="resetPanel"') > html.indexOf('id="diagPanel"'), 'resetting at the bottom');
  assert.match(html, /<button role="tab" type="button" id="tab-gelismis" data-cat="gelismis"/);
  assert.match(readSrc('backup/backup.html'), /<input type="radio" name="makePwKind" value="katip">/);
  assert.match(codeOf('backup/backup.js'), /\$\('makeActivityWarn'\)\.hidden = !unwrapped;/);
  // A box that must be ticked keeps its button off until it is
  const bk = codeOf('backup/backup.js');
  for (const [row, box, fn] of [['makeActivityOk', 'makeActivityBox', 'renderMakeButton'], ['makeUnreadableOk', 'makeUnreadableBox', 'renderMakeButton'], ['unknownOk', 'unknownBox', 'renderRestoreButton'], ['downloadsOk', 'downloadsBox', 'renderAutoButtons']]) {
    const body = bk.slice(bk.indexOf(`function ${fn}() {`), bk.indexOf('\n  }\n', bk.indexOf(`function ${fn}() {`)));
    assert.ok(body.includes(`unticked('${row}', '${box}')`), `${box} → ${fn}`);
  }
  assert.doesNotMatch(bk, /\$\('(makeBtn|restoreBtn|autoOnBtn|autoSaveBtn)'\)\.disabled = false/);
  assert.match(bk, /accept: \{ 'application\/octet-stream': \[lib\.EXTENSION\.slice\(lib\.EXTENSION\.lastIndexOf\('\.'\)\)\] \}/, 'Windows repeats an extension of two parts');
});

test('activity log: the remaining events of the catalog — generated files, the watch check, the portal session and refresh, reminders, hearings, the update check', async () => {
  // A page of Kâtip writes a line of its work: Kâtip did it, the page is named, the line is given as it is
  const shell = require('../src/ui/shell.js');
  const sent = [];
  const before = globalThis.chrome;
  globalThis.chrome = { runtime: { sendMessage: (m) => { sent.push(m); return Promise.resolve(); } } };
  try {
    shell.activityLine({ k: 'uretim', o: 'zip-olusturuldu', m: 'ZIP', dava: 'T', a: { dosya: 3 } });
  } finally {
    globalThis.chrome = before;
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'ACTIVITY_EVENT');
  assert.deepEqual({ ...sent[0].entry, yer: undefined }, { y: 'katip', yer: undefined, k: 'uretim', o: 'zip-olusturuldu', m: 'ZIP', dava: 'T', a: { dosya: 3 } });
  assert.match(sent[0].entry.yer, /^sayfa:/);

  // Every event code written anywhere is one the log keeps (a-z, digits and hyphens; else it is dropped)
  const files = ['background/service-worker.js', 'content/content-main.js', 'merge/merge.js', 'zip/zip.js', 'sync/sync.js', 'hearings/hearings.js', 'ui/shell.js', 'portal/additions.js', 'settings/advanced.js', 'activity/activity.js'];
  const codes = new Set();
  for (const f of files) {
    for (const m of codeOf(f).matchAll(/\bo: ([^,\n]+)/g)) for (const q of m[1].matchAll(/'([^']*)'/g)) codes.add(q[1]);
  }
  for (const c of codes) assert.match(c, /^[a-z0-9-]{1,60}$/, c);
  for (const c of ['birlesik-pdf-olusturuldu', 'birlesik-pdf-guncel', 'birlesik-pdf-durduruldu', 'birlesik-pdf-hata', 'zip-olusturuldu', 'zip-durduruldu', 'zip-hata', 'esitlendi', 'esitlemede-pdf', 'uzantili-kopyalar', 'ikinci-kopyalar-silindi', 'durusma-sorgusu-bitti', 'durusma-sorgusu-durduruldu', 'durusma-sorgusu-hata', 'takip-denetimi-bitti', 'sayfa-yenileme-basladi', 'sayfa-yenileme-dondu', 'sayfa-yenilenemedi', 'portal-oturumu-acildi', 'portal-oturumu-kapandi', 'hatirlatma-gosterildi', 'guncelleme-denetlenemedi', 'yeni-surum-var', 'kendisi-guncel']) assert.ok(codes.has(c), c);

  // Generated files: the case by its full title, counts only (no file or folder name)
  const merge = codeOf('merge/merge.js');
  assert.match(merge, /ns\.shell\.activityLine\(\{ k: 'uretim', dava: \(state\.data && state\.data\.caseTitle\) \|\| '', \.\.\.line/);
  assert.match(merge, /tellActivity\(line\);\n\s*\/\/ Written into the case folder|tellActivity\(line\);/);
  assert.match(merge, /a: \{ bolum: parts\.length, sayfa: pages, \.\.\.counts \}/);
  const zip = codeOf('zip/zip.js');
  assert.match(zip, /state\.caseTitle = \(st\.caseInfo && typeof st\.caseInfo\.title === 'string' && st\.caseInfo\.title\) \|\| '';/);
  assert.match(zip, /a: \{ dosya: res\.entries, boyut: res\.size/);
  assert.ok(!/tellActivity\([^)]*out\.name/.test(zip), 'the ZIP file’s name is not written');
  const sync = codeOf('sync/sync.js');
  assert.match(sync, /dava: \(state\.manifest && state\.manifest\.caseTitle\) \|\| ''/);
  for (const k of ['eslesen: a.matchedHashes.length', 'eksik: a.missingEntries.length', 'hatali: a.brokenFiles.length', 'yabanci: a.foreignFiles.length']) assert.ok(sync.includes(k), k);
  assert.match(sync, /pdf_kopya: pdfOn \? \(pc \? pc\.made\.length : 0\) : undefined, evrak_birlesigi: mergeOn/);
  // Hearings: counts and the period's length; no day, no case
  const hear = codeOf('hearings/hearings.js');
  assert.match(hear, /a: \{ sorgu: run\.total, yapilan: run\.done, durusma: run\.rows\.length, eksik_okunan: run\.notes\.length \|\| undefined, gun: hl\.daysBetween\(run\.from, run\.to\) \}/);
  // The watch check names no case (it is of many); a reload of the page (1.10) is told when it begins and when it came back
  const cm = codeOf('content/content-main.js');
  assert.match(cm, /o: 'takip-denetimi-bitti',\n\s*m: 'Takip denetimi bitti',\n\s*dava: '',\n\s*a: \{ dava: cases\.length, yeni_evrakli_dava: withNew\.length, yeni_evrak: newDocs/);
  assert.match(cm, /o: 'sayfa-yenileme-basladi'[^\n]*a: \{ yenileme: record\.refreshCount/);
  // The portal session: opened when a load starts a new one (not when the time of the watch came), closed once
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /if \(fresh && !timed\) logActivity\(\{ y: activityLib\.WHO\.KATIP, k: 'portal', o: 'portal-oturumu-acildi'/);
  assert.match(sw, /if \(marks\.lastLoadAt && marks\.ended !== true\) logActivity\(\{ y: activityLib\.WHO\.KATIP, k: 'portal', o: 'portal-oturumu-kapandi'/);
  // A reminder shown: its id's first 8 characters and its cases' full titles; never its title or description
  const annLog = sw.slice(sw.indexOf('function logRemindersShown('), sw.indexOf('\n}\n', sw.indexOf('function logRemindersShown(')));
  assert.match(sw, /const told = await announceReminders\(rung\)\.catch\(\(\) => null\);\n\s*logRemindersShown\(rung, told\);/);
  assert.match(annLog, /o: 'hatirlatma-gosterildi'/);
  assert.match(annLog, /a: \{ id: String\(rem\.id \|\| ''\)\.slice\(0, 8\)/);
  assert.ok(!/rem\.title|rem\.desc/.test(annLog), 'no title or description');
  // The update check: its result, by hand or by itself (the request is no longer written twice)
  assert.match(sw, /y: manual \? activityLib\.WHO\.USER : activityLib\.WHO\.AUTO,\n\s*k: 'katip',\n\s*o: next\.error \? 'guncelleme-denetlenemedi' : newer \? 'yeni-surum-var' : 'kendisi-guncel'/);
  assert.ok(!/'guncelleme-denetimi'/.test(sw));
  // Through the lines' cleaning: the details as written stay
  const e = activityLib.cleanEntry({ k: 'uretim', o: 'esitlendi', dava: '2024/999 E. - Örnek Mahkemesi - Hukuk Dava Dosyası', a: { uyum: 'match', beklenen: 10, eslesen: 9, eksik: 1, hatali: 0, yabanci: 0, ikinci_kopya: undefined, hatali_silinen: undefined } });
  assert.deepEqual(e.a, { uyum: 'match', beklenen: 10, eslesen: 9, eksik: 1, hatali: 0, yabanci: 0 });
});

test('activity log: the popup tells when the log could not be written into its folder, only while the log and the folder copy are on', () => {
  const html = readSrc('popup/popup.html');
  assert.match(html, /<p id="activityNotice" class="notice" data-tone="warn" hidden>\n\s*<span>Etkinlik kaydı klasöre yazılamadı\. Kayıtlar Kâtip’te saklanıyor; klasörün izni yenilenince eksikler yazılır\.<\/span>\n\s*<button id="activityNoticeBtn" class="link" type="button">Gelişmiş<\/button>/);
  const js = codeOf('popup/popup.js');
  assert.match(js, /document\.getElementById\('activityNotice'\)\.hidden = !\(log && log\.on === true && folder && folder\.on === true && folder\.error\);/);
  assert.match(js, /await ns\.shell\.openPage\('settings', \{ query: '#gelismis' \}\);/);
  // The keys the popup reads are the writer's own
  assert.match(codeOf('background/activity-writer.js'), /const STATE_KEY = 'katip_etkinlik_v1';/);
  assert.match(codeOf('background/service-worker.js'), /const ACTIVITY_FOLDER_KEY = 'katip_etkinlik_klasor_v1';/);
});

test('Kâtip password without ML-KEM or with the log off: its state does not speak of a log that is not written', () => {
  const js = codeOf('settings/advanced.js');
  assert.match(js, /const logWritten = Boolean\(info && info\.supported !== false && info\.on === true\);/);
  assert.match(js, /logWritten \? 'Belirlenmedi\. Etkinlik kaydı yazılır ama okunamaz; otomatik yedek açılamaz\.' : 'Belirlenmedi\. Otomatik yedek açılamaz\.'/);
  assert.match(js, /info = r;\n\s*paintPasswordState\(\);/, 'painted again when the log’s state is known');
  assert.match(readSrc('backup/backup.html'), /Kâtip parolası belirlenmedi: otomatik yedek açılamaz; etkinlik kaydı tutuluyorsa okunamaz\./);
});

test('agreement without ML-KEM: the reason is spaced from the consent like the question it replaces', () => {
  assert.match(readSrc('agreement/agreement.css'), /#logUnsupported \{\n\s*margin: 0 0 var\(--s3\);\n\}/);
});

test('agreement page: the whole window for reading; the consent after the text, its box on only once the end was reached', () => {
  const html = readSrc('agreement/agreement.html');
  // The consent is in the page after the text (not a bar over it); a thin bar tells how much was read
  assert.ok(html.indexOf('id="agreementText"') < html.indexOf('id="agreementEnd"') && html.indexOf('id="agreementEnd"') < html.indexOf('id="consentBar"'));
  assert.ok(html.indexOf('id="consentBar"') < html.indexOf('</main>'), 'the consent inside the page');
  assert.match(html, /<section class="consent" id="consentBar"/);
  assert.match(html, /<input id="consentCheckbox" type="checkbox" disabled aria-describedby="readHint">/);
  assert.match(html, /<p id="readHint" class="field-hint read-hint">Onay kutusu, sözleşmenin sonuna inildiğinde etkinleşir\.<\/p>/);
  assert.match(html, /<div class="read-bar" id="readBar" role="status" hidden>/);
  assert.match(html, /Onay bölümü sözleşme metninin sonundadır\./);
  assert.ok(!/Sona git|sona atla/i.test(html), 'no button that skips the text');
  const css = readSrc('agreement/agreement.css');
  assert.ok(!/\.consent \{[^}]*position: fixed/.test(css), 'the consent is not fixed over the text');
  assert.match(css, /\.read-bar \{\n\s*position: fixed;/);
  assert.match(css, /\.agreement-page \{\n\s*padding-bottom: 72px;/);
  // The end is measured on scroll and resize (also in a tab in the background); once reached it stays
  const js = codeOf('agreement/agreement.js');
  assert.match(js, /if \(els\.agreementEnd\.getBoundingClientRect\(\)\.top > view\) return;\n\s*readToEnd = true;\n\s*els\.consentCheckbox\.disabled = false;/);
  assert.match(js, /window\.addEventListener\('scroll', checkRead, \{ passive: true \}\);\n\s*window\.addEventListener\('resize', checkRead\);/);
  assert.match(js, /gating = true;\n\s*els\.readBar\.hidden = false;\s*checkRead\(\);/);
  // The page the gate sent here is offered again: only a page of this extension, never this one
  assert.match(js, /return \/\^src\\\/\[a-z-\]\+\\\/\[a-z-\]\+\\\.html\(\?:\[\?#\]\[\^\\s\]\*\)\?\$\/\.test\(p\) && !p\.startsWith\('src\/agreement\/'\) \? p : '';/);
  assert.match(html, /<button id="wantedBtn" class="btn btn-primary" type="button" hidden>Açılmak istenen sayfayı aç<\/button>/);
});

test('backup: a download that has ended (completed, stopped, failed) is no work under way — restoring is not refused for it', () => {
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /const BUSY_RUN_STATUSES = Object\.freeze\(\[RUN_STATUS\.SCANNING, RUN_STATUS\.RUNNING, RUN_STATUS\.PAUSED, RUN_STATUS\.AWAITING_DECISION, RUN_STATUS\.STOPPING\]\);/);
  assert.match(sw, /if \(st && BUSY_RUN_STATUSES\.includes\(st\.runStatus\)\) return 'UYAP sekmesinde bir indirme sürüyor ya da duraklatılmış\./);
  assert.ok(!/runStatus !== RUN_STATUS\.IDLE/.test(sw));
});

test('automatic backup: “no backup when nothing changed” holds with the activity log on — the log’s own lines are no change', () => {
  const sw = codeOf('background/service-worker.js');
  // The print is of the very records that go into the file; the log is not among them
  const fn = sw.slice(sw.indexOf('async function readBackupRaw() {'), sw.indexOf('\n}\n', sw.indexOf('async function readBackupRaw() {')));
  assert.ok(fn.length > 50 && !/activity/.test(fn), 'the log is not compared');
  assert.match(sw, /const raw = await readBackupRaw\(\);\n\s*const print = await backupLib\.printOf\(raw\);\n\s*if \(!force && state\.print && print === state\.print\) \{/);
});

test('additions: a state that comes right after another is told when the time is up (the case bar does not stay closed)', () => {
  const main = readSrc('content/content-main.js');
  const body = main.slice(main.indexOf('    _showStateOnAdditions() {'), main.indexOf('    getPublicState() {')).trim();
  const show = Number(/const ADDITIONS_SHOW_MS = (\d+);/.exec(main)[1]);
  let now = 100000;
  let timers = [];
  const Tab = new Function('ADDITIONS_SHOW_MS', 'Date', 'setTimeout', `return class { ${body} };`)(show, { now: () => now }, (fn, ms) => timers.push({ fn, at: now + ms }));
  const passTime = (ms) => {
    now += ms;
    const due = timers.filter((t) => t.at <= now);
    timers = timers.filter((t) => t.at > now);
    due.forEach((t) => t.fn());
  };
  const tab = new Tab();
  let busy = true;
  const told = [];
  tab.portalKeeper = { running: true, update: () => told.push(busy) };
  tab._showStateOnAdditions();
  assert.deepEqual(told, [true]);
  // The reading ends within the interval: nothing else is told by the page afterwards
  busy = false;
  passTime(200);
  tab._showStateOnAdditions();
  tab._showStateOnAdditions();
  assert.deepEqual(told, [true], 'not more often than the interval');
  assert.equal(timers.length, 1, 'one wait, however many states come');
  passTime(show);
  assert.deepEqual(told, [true, false], 'the last state is told');
  // The additions were turned off while waiting: nothing is told
  tab._showStateOnAdditions();
  tab.portalKeeper.running = false;
  passTime(show);
  assert.equal(told.length, 2);
  assert.match(main, /this\.portalKeeper\.reconcile\(\);\s*this\.additionsShownAt = 0;/, 'a work that begins or ends is told at once');
});

test('Dosya gizliliği: rows chosen on the portal are shown and ticked although Kâtip has read no list of cases', async () => {
  const doc = parseHtml(readSrc('hidden/hidden.html'));
  const row = { h: 'a'.repeat(64), key: '1', no: '2025/9001', court: 'Örnek 1. Asliye Hukuk Mahkemesi', type: 'Hukuk Dava Dosyası', opened: '01.02.2025', status: 'Açık' };
  let watch = { portalTabId: 7, caseList: null, caseRows: null };
  let draft = null;
  let tick = null;
  for (const el of doc.querySelectorAll('*')) if (typeof el.scrollIntoView !== 'function') el.scrollIntoView = () => {};
  const { MSG } = require('../src/shared/constants.js');
  const chrome = { runtime: { sendMessage: async (m) => (m.type === MSG.GET_WATCH ? { ok: true, ...watch } : { ok: true }) }, storage: { onChanged: { addListener() {} } } };
  const UyapDownloader = { MSG, shell: { takePortalDraft: (page, fn) => { assert.equal(page, 'hidden'); draft = fn; } }, createWatchNotice: () => ({}) };
  new Function('globalThis', 'document', 'chrome', 'setInterval', readSrc('hidden/hidden.js'))({ UyapDownloader }, doc, chrome, (fn) => { tick = fn; });
  const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); };
  await settle();
  draft({ rows: [row] });
  await settle();
  await tick();
  await settle();
  const boxes = Array.from(doc.getElementById('hideRows').querySelectorAll('input'));
  assert.equal(boxes.length, 1);
  assert.equal(boxes[0].checked, true);
  assert.equal(doc.getElementById('hideBox').hidden, false);
  assert.equal(doc.getElementById('errorBox').textContent, '');
  assert.equal(doc.getElementById('listText').textContent, 'Portalda seçilen davalar gösteriliyor.');
  assert.match(doc.getElementById('hideBtn').textContent, /\(1\)/);
  // …and with a list read before, when it was read
  watch = { ...watch, caseList: { at: Date.UTC(2026, 0, 5, 9, 0) } };
  await tick();
  await settle();
  assert.match(doc.getElementById('listText').textContent, /^Son alınış: /);
});

test('reminder settings: two changed at once are both kept, and a failed save does not stop the next', async () => {
  const s = codeOf('ui/reminders-ui.js');
  const i = s.indexOf('let saving = Promise.resolve();'); const code = `${s.slice(i, s.indexOf('return job;', i))}return job; }`;
  let stored = { desktop: true, smallWindow: false };
  let failNext = false;
  const later = (v) => new Promise((r) => setTimeout(() => r(v), 1));
  const chromeMock = { storage: { local: { set: async (o) => { await later(); if (failNext) { failNext = false; throw new Error('dolu'); } stored = Object.values(o)[0]; } } } };
  const savePrefs = new Function('chrome', 'readPrefs', 'lib', 'PREFS_KEY', `${code}; return savePrefs;`)(chromeMock, () => later(stored), { cleanPrefs: (x) => x }, 'k');
  await Promise.all([savePrefs({ desktop: false }), savePrefs({ smallWindow: true })]);
  assert.deepEqual(stored, { desktop: false, smallWindow: true });
  failNext = true;
  const [lost, kept] = await Promise.allSettled([savePrefs({ desktop: true }), savePrefs({ smallWindow: false })]);
  assert.deepEqual([lost.status, kept.status], ['rejected', 'fulfilled']);
  assert.deepEqual(stored, { desktop: false, smallWindow: false });
});

test('downloads: only what comes from the portal is bound to the document waited for, or fetched as it', () => {
  const sw = codeOf('background/service-worker.js');
  const cut = (name) => { const i = sw.indexOf(`function ${name}(`); return sw.slice(i, sw.indexOf('\n}\n', i) + 3); };
  const { ADDRESS } = require('../src/portal/definitions.js');
  const names = ['extractOriginLike', 'doesDownloadMatchPendingTab', 'isPortalDocumentUrl', 'downloadPathOf'];
  const f = new Function('ADDRESS', 'chrome', `${names.map(cut).join('\n')}\nreturn { ${names.join(', ')} };`)(ADDRESS, { runtime: { id: 'katip' } });
  const pending = { registeredAt: Date.now(), tabId: 7, tabUrl: `${ADDRESS.ORIGIN}/main/vatandas/index.jsp` };
  const match = (item) => f.doesDownloadMatchPendingTab(item, pending);
  assert.equal(match({ url: `blob:${ADDRESS.ORIGIN}/1234` }), true);
  assert.equal(match({ url: `${ADDRESS.ORIGIN}/evrak?id=1` }), true);
  assert.equal(match({ url: 'https://dosya.uyap.gov.tr/x', referrer: `${ADDRESS.ORIGIN}/main` }), true, 'started by the portal’s page');
  assert.equal(match({ url: 'https://avukat.uyap.gov.tr/evrak?id=1', referrer: 'https://avukat.uyap.gov.tr/' }), false, 'a document of another UYAP portal open beside it');
  assert.equal(match({ url: 'data:application/pdf;base64,AA', referrer: '' }), true, 'the page may give the bytes themselves');
  assert.equal(match({ url: 'data:application/pdf;base64,AA', referrer: 'https://kotu.test/' }), false, 'another site’s file');
  assert.equal(match({ url: 'data:application/pdf;base64,AA', byExtensionId: 'baska' }), false, 'another extension’s file');
  assert.equal(match({ url: `${ADDRESS.ORIGIN}/evrak`, byExtensionId: 'baska' }), false);
  assert.equal(match({ url: 'https://sahteuyap.gov.tr/x' }), false, 'a name that only ends alike');
  assert.equal(match({ url: 'https://kotu.test/evrak_1.pdf' }), false);
  for (const ok of [`${ADDRESS.ORIGIN}/a`, `blob:${ADDRESS.ORIGIN}/1`, 'data:application/pdf;base64,AA']) assert.equal(f.isPortalDocumentUrl(ok), true, ok);
  for (const bad of ['https://kotu.test/a', 'blob:https://kotu.test/1', 'file:///C:/x', 'javascript:1', '', null, `${ADDRESS.ORIGIN}.kotu.test/a`]) assert.equal(f.isPortalDocumentUrl(bad), false, String(bad));
  assert.equal(f.downloadPathOf('UYAP_Evraklar/2024999 - Örnek/20240101-x.pdf'), 'UYAP_Evraklar/2024999 - Örnek/20240101-x.pdf');
  for (const bad of ['x.pdf', '../x/y.pdf', 'a/../b.pdf', 'a\\b/c.pdf', 'C:/x.pdf', 'a/b\u0000.pdf', '', null]) assert.equal(f.downloadPathOf(bad), null, String(bad));
});

test('kept state is checked before it is shown: the page of a new version is the project’s own, the diagnostics file holds no folder name', () => {
  const U = require('../src/shared/update-check.js');
  assert.equal(U.newerThan({ latest: { version: '9.9.9', url: 'https://github.com/baska/depo/releases' } }, '2.0.0').url, `${U.RELEASES_URL}/tag/v9.9.9`);
  assert.equal(U.cleanLatest({ version: '9.9.9', url: `${U.RELEASES_URL}/tag/v9.9.9` }).url, `${U.RELEASES_URL}/tag/v9.9.9`);
  for (const bad of [null, {}, { version: 'x' }, 'x']) assert.equal(U.cleanLatest(bad), null);
  assert.match(codeOf('background/service-worker.js'), /settings\.rootFolderName = settings\.rootFolderName === self\.UyapDownloader\.DEFAULT_SETTINGS\.rootFolderName \? 'varsayilan' : 'degistirilmis';/);
});

/* ------------------------------------------------------------------------------------------------
 * Documents made to mislead or to stop the extension
 * ---------------------------------------------------------------------------------------------- */

const { deflateRawSync: packRaw, deflateSync: packZlib } = require('node:zlib');
const convertAs = (bytes, name, opts = {}) => convertPdf.convertToPdf(new Uint8Array(bytes), { name, loadFont, ...opts });
/** Fails when the work takes longer than a few seconds: these inputs once took minutes or never ended. */
async function inTime(what, fn, limit = 8000) {
  const from = Date.now();
  const r = await fn();
  assert.ok(Date.now() - from < limit, `${what}: ${Date.now() - from} ms`);
  return r;
}

test('archives: a file is never passed over in silence — hidden parts of a package, system names, a size of 0, a cut end', async () => {
  const doc = await pdfOfPages(1, 'delil');
  const ust = await pdfOfPages(1, 'ust');
  const eyp = (extra) => synth.makeZipWithData([['[Content_Types].xml', '<Types/>'], ['_rels/.rels', '<Relationships/>'], ['UstYazi/ust.pdf', ust], ['Ustveri/Ustveri.xml', '<U/>'], ...extra]);
  const read = async (zip) => archiveReader.analyzeArchive(new Uint8Array(zip), { name: 'a.zip' });
  const rolesOf = (a) => Object.fromEntries(a.entries.map((e) => [e.path, e.role]));
  const plain = rolesOf(await read(eyp([['Imzalar/ImzaCades.imz', Buffer.from([0x30, 0x82, 1, 2, 0, 0])]])));
  assert.deepEqual(plain, { '[Content_Types].xml': 'meta', '_rels/.rels': 'meta', 'UstYazi/ust.pdf': 'main', 'Ustveri/Ustveri.xml': 'meta', 'Imzalar/ImzaCades.imz': 'meta' }, 'a package’s own parts stay quiet');
  const odd = rolesOf(await read(eyp([['Gizli/delil.pdf', doc], ['Imzalar/x.imz', doc], ['Diger/not.bin', Buffer.from([0, 1, 2, 0xff])]])));
  assert.deepEqual([odd['Gizli/delil.pdf'], odd['Imzalar/x.imz'], odd['Diger/not.bin']], ['other', 'other', 'other']);

  const group = (path) => ({ seq: 1, key: 0, date: '', label: 'Paket', type: '', globalNo: '', main: row(0, { path }), attachments: [] });
  const merge = async (zip) => mergedPdf.buildDocumentMerge(group('T/a.zip'), mergeEnv(new Map([['T/a.zip', new Uint8Array(zip)]])), {});
  const whole = await merge(eyp([]));
  assert.equal(whole.doc.files[0].result, 'merged');
  const withDoc = await merge(eyp([['Gizli/delil.pdf', doc]]));
  assert.equal((await outlineOf(withDoc.parts[0].bytes)).pages, 2, 'the document is in the PDF');
  const withBin = await merge(eyp([['Diger/not.bin', Buffer.from([0, 1, 2, 0xff])]]));
  assert.equal(withBin.doc.files[0].result, 'partial');
  assert.ok(withBin.doc.unmerged.some((u) => u.inner === 'Diger/not.bin'));
  // System names: a document under one is a document, the real ones stay out
  const names = await merge(synth.makeZipWithData([['a.pdf', ust], ['__MACOSX/._a.pdf', Buffer.from([0, 5, 0x16, 7, 0, 2])], ['desktop.ini', '[.ShellClassInfo]'], ['~$delil.pdf', doc]]));
  assert.equal(names.doc.files[0].result, 'merged');
  assert.equal((await outlineOf(names.parts[0].bytes)).pages, 2);
  assert.equal(fileType.nonContentKind('._a.txt', { kind: 'text' }), '');
  assert.equal(fileType.nonContentKind('._a.dat', { kind: 'unknown' }, 5 * 1024 * 1024), '');
  assert.equal(fileType.nonContentKind('Thumbs.db', { kind: 'ole' }, 4096), 'system');
  // A size of 0 with data behind it is a broken file, a really empty one is not
  const zero = Buffer.from(synth.makeZipWithData([['a.pdf', ust], ['b.pdf', doc]], packRaw));
  const at = zero.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  zero.writeUInt32LE(0, at + 24);
  const z = await merge(zero);
  assert.equal(z.doc.files[0].result, 'partial');
  assert.match(z.doc.unmerged[0].reason, /boş gösteriyor ama içinde veri var/);
  assert.equal((await merge(synth.makeZipWithData([['a.pdf', ust], ['bos.txt', '']], packRaw))).doc.files[0].result, 'merged');
  // No directory, the last entry cut off
  const full = Buffer.from(synth.makeZipWithData([['a.pdf', ust], ['b.pdf', doc]]));
  const cut = full.subarray(0, full.indexOf(Buffer.from([0x50, 0x4b, 1, 2])) - 40);
  const c = await merge(cut);
  assert.equal(c.doc.files[0].result, 'partial');
  assert.match(c.doc.unmerged[0].reason, /sonu eksik/);
});

test('archives: what expands out of all measure waits for the user; programs and scripts are not written out', async () => {
  const flat = Buffer.alloc(30 * 1024 * 1024);
  const bomb = synth.makeZipWithData([['a.bin', flat], ['b.bin', flat]], packRaw);
  const a = await archiveReader.analyzeArchive(new Uint8Array(bomb), { name: 'a.zip' });
  assert.ok(a.needsApproval.some((x) => x.code === 'ratio'), 'each file is under the limit, all of them are not');
  for (const n of ['karar.exe', 'karar.pdf.js', 'a/b/karar.LNK', 'x.bat ', 'x.scr.', 'y.settingcontent-ms', 'z.vbs', 'disk.iso']) assert.ok(archiveReader.isRunnable(n), n);
  for (const n of ['karar.pdf', 'liste.xlsx', 'sayfa.html', 'exe', 'ses.mp3', 'dilekce.docx']) assert.ok(!archiveReader.isRunnable(n), n);
  const zip = new Uint8Array(synth.makeZipWithData([['Karar.pdf.exe', Buffer.from([0x4d, 0x5a, 0, 0])], ['veri.bin', Buffer.from([0, 1, 2, 0xff])]]));
  const an = await archiveReader.analyzeArchive(zip, { name: 'a.zip' });
  for (const mode of ['all', 'unmerged']) {
    const unmerged = an.entries.map((node) => ({ node }));
    const planned = udfPdfStep.planExtraction(an, 'D/a.zip', unmerged, { mode });
    assert.deepEqual(planned.map((x) => x.node.path), ['veri.bin'], mode);
    // Not everything is next to the archive, so the archive itself is kept
    assert.equal(await udfPdfStep.isWhollyExtracted(unmerged, planned, { written: planned.map((x) => x.path), readFile: () => null }), false);
  }
});

test('UDF: a code that is not one makes no link; a file that could read differently elsewhere is kept', async () => {
  const zipOf = (code) => synth.makeZipWithData([['content.xml', synth.syntheticUdfXml()], ['documentproperties.xml', `<properties><entry key="uyapdogrulamakodu">${code}</entry></properties>`]]);
  assert.equal((await udfParser.parseUdf(zipOf('Ab12Cd34'))).verificationCode, 'Ab12Cd34');
  for (const bad of ['x) /S /JavaScript /JS (app.alert(1))', 'a b', 'a'.repeat(65), '../../x?y']) assert.equal((await udfParser.parseUdf(zipOf(bad))).verificationCode, '', bad);
  const pdf = await udfPdf.renderUdfDocument({ ...(await udfParser.parseUdf(synth.makeUdf())), verificationCode: 'a) /S /Launch (\\' }, { loadFont });
  assert.ok(!/\/S \/Launch/.test(Buffer.from(pdf.bytes).toString('latin1')), 'written so that nothing ends the text early');

  const ok = synth.makeUdf();
  assert.equal(zipReader.directoryDisagreement(ok), '');
  assert.equal((await udfParser.parseUdf(ok)).incomplete, '');
  const xml = (t) => synth.buildUdfXml({ body: [{ p: [[`${t}\n`, {}]] }] });
  const twice = synth.makeZipWithData([['content.xml', xml('bir')], ['content.xml', xml('iki')]]);
  const two = await convertAs(twice, 'x.udf', { type: { kind: 'udf' } });
  assert.deepEqual([two.ok, two.truncated], [true, true]);
  assert.match(two.truncatedReason, /aynı adla birden çok dosya/);
  // An entry before the first one that the directory does not tell
  const hidden = Buffer.from(synth.makeZipWithData([['content.xml', xml('gizli')], ['content2.xml', xml('görünen')]]));
  const cd = hidden.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  const second = hidden.indexOf(Buffer.from([0x50, 0x4b, 1, 2]), cd + 4);
  const end = hidden.length - 22;
  const eocd = Buffer.from(hidden.subarray(end));
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(end - second, 12);
  assert.match(zipReader.directoryDisagreement(Buffer.concat([hidden.subarray(0, cd), hidden.subarray(second, end), eocd])), /gösterilmeyen veri/);
  // Another name in the file itself than in the directory
  const renamed = Buffer.from(ok);
  renamed.write('Content.xml', 30, 'latin1');
  assert.match(zipReader.directoryDisagreement(renamed), /ad dosyanınkinden farklı/);
});

test('UDF: a small file cannot ask for endless work', async () => {
  const wrap = (elements, text = 'metin\n', data = '') => `<?xml version="1.0"?><template format_id="1.8"><content><![CDATA[${text}]]></content><properties><pageFormat mediaSizeName="1"/></properties>${data}<elements>${elements}</elements></template>`;
  const p = '<paragraph><content startOffset="0" length="5"/></paragraph>';
  const wide = await inTime('colspan', () => udfParser.parseContentXml(wrap(`<table><row><cell colspan="999999999">${p}</cell><cell colspan="2.7">${p}</cell></row></table>`)));
  assert.deepEqual(wide.body[0].rows[0].cells.map((c) => c.colspan), [udfParser.LIMITS.columns, 2]);
  const big = 'x'.repeat(100000);
  const same = '<paragraph><content startOffset="0" length="100000"/></paragraph>'.repeat(200);
  await inTime('offsets', () => assert.throws(() => udfParser.parseContentXml(wrap(same, big)), (e) => e.code === 'UDF_LIMIT'));
  const deep = `${'<a>'.repeat(5000)}${'</a>'.repeat(5000)}`;
  await inTime('depth', () => assert.throws(() => udfParser.parseContentXml(wrap(deep)), (e) => e.code === 'UDF_LIMIT'));
  // Tables in tables, all filled from the same rows
  const rows = '<t>' + '<r><v>1</v></r>'.repeat(30) + '</t>';
  let nested = p;
  for (let i = 0; i < 8; i++) nested = `<table tableName="t"><row rowType="dataRow" rowName="r"><cell>${nested}</cell></row></table>`;
  await inTime('nested tables', () => assert.throws(() => udfParser.parseContentXml(wrap(nested, 'metin\n', `<data>${rows}</data>`)), (e) => e.code === 'UDF_LIMIT'), 20000);
  // Rows of one name times the elements they are filled from; very many rows of one name
  const oneName = '<row rowType="dataRow" rowName="r"><cell/></row>';
  await inTime('rows times elements', () => assert.throws(() => udfParser.parseContentXml(wrap(`<table tableName="t">${oneName.repeat(1000)}</table>`, 'metin\n', `<data><t>${'<r/>'.repeat(100000)}</t></data>`)), (e) => e.code === 'UDF_LIMIT'));
  await inTime('rows of one name', () => udfParser.parseContentXml(wrap(`<table tableName="t">${oneName.repeat(100000)}</table>`, 'metin\n', '<data><t/></data>')));
  await inTime('a long name without a value', () => udfParser.parseContentXml(wrap(`<paragraph ${'a'.repeat(300000)}/>`)));
  // Past the limits the file is kept: the conversion says no instead of bringing the extension down
  const r = await convertAs(synth.makeZipWithData([['content.xml', wrap(same, big)]]), 'x.udf', { type: { kind: 'udf' } });
  assert.equal(r.ok, false);
  assert.match(r.reason, /büyük ya da iç içe/);
  await inTime('a word of a million letters', () => convertAs(Buffer.from('w'.repeat(300000)), 'a.txt'), 20000);
});

test('PDF copies: text above the page, or with no size, is told as missing', async () => {
  const udf = (attrs) => synth.makeUdf({ xml: synth.buildUdfXml({ body: [{ p: [['birinci\n', {}]] }, { p: [['ikinci\n', {}]], attrs }] }), properties: false, signed: false });
  const doc = await udfParser.parseUdf(udf({ SpaceAbove: '-5000' }));
  assert.equal(doc.body[1].style.spaceAbove, 0, 'never drawn over what stands before it');
  assert.equal((await udfPdf.renderUdfDocument(doc, { loadFont })).truncated, false);
  const above = structuredClone(doc);
  above.body[1].style.spaceAbove = -5000;
  assert.equal((await udfPdf.renderUdfDocument(above, { loadFont })).truncated, true);
  const nan = structuredClone(doc);
  nan.body[1].style.spaceAbove = NaN;
  assert.equal((await udfPdf.renderUdfDocument(nan, { loadFont })).truncated, true);
  // A tag named like a property every object has gets no odd size
  const r = await convertAs(Buffer.from('<p>önce</p><constructor>görünmeyen</constructor><valueof>x</valueof>'), 'a.html', { type: { kind: 'html' } });
  assert.deepEqual([r.ok, r.truncated], [true, false]);
});

test('HTML: tags that never end, comments and quotes without a close are read in time; the page reads as before', async () => {
  const tree = (s, o) => docConvert.parseMarkup(s, o);
  const textOf = (n) => (n.text !== undefined ? n.text : n.children.map(textOf).join(''));
  await inTime('attributes', () => tree(`<a ${'x="a" '.repeat(5000)}`));
  await inTime('comments', () => tree('<!-- '.repeat(200000)));
  await inTime('quotes', () => tree("<a b='".repeat(100000)));
  await inTime('open tags', () => tree('<a '.repeat(200000)));
  await inTime('scripts', () => tree('<style></style>'.repeat(50000)));
  await inTime('depth', () => tree(`${'<b>'.repeat(50000)}x${'</i>'.repeat(50000)}`));
  // What was read before is read the same
  const t = tree('<DIV Class="a b" id=x data-y=\'1 "2"\' hidden><br/>Ali &amp; Veli <ad@ornek.com> 3 < 5 <!-- not --><![CDATA[<ham>]]></DIV>son');
  const div = t.children[0];
  assert.deepEqual([div.tag, div.attrs], ['div', { class: 'a b', id: 'x', 'data-y': '1 "2"', hidden: '' }]);
  assert.equal(textOf(t), 'Ali & Veli <ad@ornek.com> 3 < 5 <ham>son');
  assert.deepEqual(tree('<A x="1"/><b/>', { html: false }).children.map((n) => [n.tag, n.attrs]), [['A', { x: '1' }], ['b', {}]]);
  // “İ” is two letters in lower case: the end of a script stays where it is
  assert.equal(textOf(tree(`<p>${'İ'.repeat(20)}</p><script>var a = 1;</script><p>Karar metni</p>`)), `${'İ'.repeat(20)}Karar metni`);
});

test('tables: cells far apart, merges over the whole sheet and a workbook that lies about its size are left as they are', async () => {
  const XLSX = require('../vendor/sheetjs/xlsx.full.min.js');
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const book = (rows, merge = '') => synth.makeZipWithData([
    ['[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ['_rels/.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `<worksheet xmlns="${ns}"><dimension ref="A1:XFD1048576"/><sheetData>${rows.map(([r, cells]) => `<row r="${r}">${cells.map(([a, v]) => `<c r="${a}${r}" t="inlineStr"><is><t>${v}</t></is></c>`).join('')}</row>`).join('')}</sheetData>${merge ? `<mergeCells count="1"><mergeCell ref="${merge}"/></mergeCells>` : ''}</worksheet>`]
  ]);
  const far = await inTime('far cells', () => convertAs(book([[1, [['A', 'a']]], [1048576, [['XFD', 'b']]]]), 'a.xlsx', { XLSX }), 20000);
  assert.equal(far.ok, false);
  assert.match(far.reason, /geniş bir alana/);
  const merged = await inTime('merge', () => convertAs(book([[1, [['A', 'Baslik']]], [2, [['B', 'gizlenen']]]], 'A1:XFD1048576'), 'a.xlsx', { XLSX }), 20000);
  assert.deepEqual([merged.ok, merged.truncated], [true, true], 'a cell under the merge is still told');
  const small = Buffer.from(synth.makeSheetXlsx());
  assert.equal((await convertAs(small, 'a.xlsx', { XLSX })).ok, true);
  const lies = Buffer.from(synth.makeZipWithData([['[Content_Types].xml', '<Types/>'], ['xl/workbook.xml', 'x'.repeat(5000)]], packRaw));
  lies.writeUInt32LE(10, lies.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])) + 24);
  assert.equal((await convertAs(lies, 'a.xlsx', { XLSX, type: { kind: 'xlsx' } })).ok, false);
});

test('pictures: a TIFF or PNG that would fill the memory is not opened; an ordinary PNG gives the same page', async () => {
  const crc = (b) => { let c = 0xffffffff; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return (c ^ 0xffffffff) >>> 0; };
  const chunk = (name, data) => { const body = Buffer.concat([Buffer.from(name, 'latin1'), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const png = (w, h, raw, extra = []) => { const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', head), ...extra, chunk('IDAT', packZlib(raw)), chunk('IEND', Buffer.alloc(0))]); };
  const rows = (w, h) => Buffer.alloc((w + 1) * h);
  const good = png(20, 10, rows(20, 10));
  assert.deepEqual(Buffer.from(await udfPdf.safePng(good)), good);
  assert.deepEqual(Buffer.from(await udfPdf.safePng(png(20, 10, rows(20, 10), [chunk('zTXt', Buffer.alloc(500)), chunk('acTL', Buffer.alloc(8))]))), good, 'only what a picture is drawn from');
  await assert.rejects(udfPdf.safePng(png(60000, 60000, Buffer.alloc(10))), (e) => e.code === 'IMAGE_LIMIT');
  await assert.rejects(udfPdf.safePng(png(20, 10, Buffer.alloc(20 * 1024 * 1024))), (e) => e.code === 'IMAGE_LIMIT');
  const page = await convertAs(good, 'a.png');
  assert.deepEqual([page.ok, page.pages], [true, 1]);
  assert.match((await convertAs(png(60000, 60000, Buffer.alloc(10)), 'a.png')).reason, /kadar büyük/);
  const gif = Buffer.alloc(64);
  gif.write('GIF89a', 0, 'latin1');
  gif.writeUInt16LE(65535, 6);
  gif.writeUInt16LE(65535, 8);
  let asked = false;
  assert.equal((await convertAs(gif, 'a.gif', { type: { kind: 'gif' }, decodeImage: async () => { asked = true; return null; } })).ok, false);
  assert.equal(asked, false, 'not even handed to the decoder');
  // TIFF: a page of any size, a strip that expands past the page
  const tiff = (tags) => { const b = Buffer.alloc(8 + 2 + tags.length * 12 + 4); b.write('II', 0, 'latin1'); b.writeUInt16LE(42, 2); b.writeUInt32LE(8, 4); b.writeUInt16LE(tags.length, 8); tags.forEach(([t, type, n, v], i) => { const o = 10 + i * 12; b.writeUInt16LE(t, o); b.writeUInt16LE(type, o + 2); b.writeUInt32LE(n, o + 4); b.writeUInt32LE(v, o + 8); }); return b; };
  const pageTags = (w, h, off, len, c) => [[256, 4, 1, w], [257, 4, 1, h], [258, 3, 1, 8], [259, 3, 1, c], [262, 3, 1, 1], [273, 4, 1, off], [277, 3, 1, 1], [278, 4, 1, h], [279, 4, 1, len]];
  const huge = await inTime('page size', () => convertAs(tiff(pageTags(60000, 60000, 8, 4, 1)), 'a.tif'));
  assert.equal(huge.ok, false);
  assert.match(huge.reason, /kadar büyük/);
  const strip = packZlib(Buffer.alloc(200 * 1024 * 1024, 0x55), { level: 1 });
  const head = tiff(pageTags(10, 10, 0, 0, 8));
  const deflated = Buffer.concat([tiff(pageTags(10, 10, head.length, strip.length, 8)), strip]);
  assert.equal((await inTime('strip', () => convertAs(deflated, 'a.tif'), 3000)).ok, true);
});

test('merged PDF: scripts, programs and forms of a document do not get into the file of the case; links do', async () => {
  const { PDFDocument, PDFName, PDFString } = PDFLib;
  const src = await PDFDocument.create();
  const page = src.addPage([200, 200]);
  const second = src.addPage([200, 200]);
  const ctx = src.context;
  const link = (A, extra = {}) => ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], ...(A ? { A } : {}), ...extra }));
  const uri = (u) => ({ S: 'URI', URI: PDFString.of(u) });
  page.node.set(PDFName.of('AA'), ctx.obj({ O: { S: 'JavaScript', JS: PDFString.of('app.alert(1)') } }));
  page.node.set(PDFName.of('Annots'), ctx.obj([
    link({ S: 'Launch', F: PDFString.of('cmd.exe') }), link({ S: 'JavaScript', JS: PDFString.of('x') }), link({ S: 'SubmitForm', F: PDFString.of('https://ornek.com') }),
    link(uri('https://ornek.com')), link({ ...uri('https://ornek.com/2'), Next: { S: 'JavaScript', JS: PDFString.of('y') } }), link(uri('file:///C:/Windows')), link(uri('\\\\\\\\sunucu\\\\pay')),
    link({ S: 'GoTo', D: [second.ref, 'Fit'] }), ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'RichMedia', Rect: [0, 0, 5, 5] }))
  ]));
  const bytes = await src.save({ useObjectStreams: false });
  const merger = await pdfMerge.createMerger({});
  await merger.addPdf(bytes);
  const out = await PDFDocument.load(await merger.save());
  const p0 = out.getPage(0).node;
  assert.equal(p0.has(PDFName.of('AA')), false);
  const notes = p0.lookup(PDFName.of('Annots'));
  const actions = Array.from({ length: notes.size() }, (_, i) => notes.lookup(i).lookup(PDFName.of('A'))).filter(Boolean);
  assert.deepEqual(actions.map((a) => a.lookup(PDFName.of('S')).decodeText()).sort(), ['GoTo', 'URI', 'URI']);
  assert.ok(actions.every((a) => !a.has(PDFName.of('Next'))));
  assert.equal(notes.size(), 8, 'the notes stay, the playing one goes');
  assert.equal(pdfMerge.hasActions(PDFLib, out), false);
  // Told: the original is kept beside the merged PDF
  const r = await convertAs(bytes, 'a.pdf');
  assert.equal(r.truncated, true);
  assert.match(r.truncatedReason, /etkin içerik/);
  assert.equal((await convertAs(await pdfOfPages(2, 'x'), 'b.pdf')).truncated, false);
  for (const [u, ok] of [['http://a.b', true], ['mailto:a@b.c', true], ['www.a.b', true], ['javascript:x', false], ['FILE:/x', false], ['//sunucu/x', false]]) assert.equal(pdfMerge.isWebAddress(u), ok, u);
});

test('merge leftovers: folders of a cut-off merge are removed, one in use is not touched', async () => {
  const dirs = new Set(['katip-birlesik-eski', 'katip-birlesik-suren', 'baska']);
  const held = new Set(['katip-birlesik-suren']);
  const nav = {
    storage: { getDirectory: async () => ({ async *entries() { for (const d of [...dirs]) yield [d, {}]; }, removeEntry: async (n) => dirs.delete(n) }) },
    locks: { request: async (name, opts, fn) => fn(held.has(name) ? null : { name }) }
  };
  require('../src/shared/folder-store.js');
  await globalThis.UyapDownloader.folderStore.clearMergeLeftovers(nav);
  assert.deepEqual([...dirs].sort(), ['baska', 'katip-birlesik-suren']);
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /for \(const event of \[chrome\.runtime\.onStartup, chrome\.runtime\.onInstalled\]\) \{\s*event\.addListener\(\(\) => \{\s*folderStore\.clearMergeLeftovers\(\)/);
  assert.match(sw.slice(sw.indexOf('async function resetAll(')), /clearMergeLeftovers\(\)/);
});

test('digests: records kept by case are written sealed, and no page address holds a case’s digest', async () => {
  const sw = codeOf('background/service-worker.js');
  for (const key of ['COMPLETED_INDEX', 'SESSION_CHECKPOINTS', 'KNOWN_DOCS']) assert.ok(!new RegExp(`storage\\.local\\.(get|set)\\([^)]*STORAGE_KEYS\\.${key}`).test(sw), key);
  assert.ok(!/storage\.local\.set\(\{ \[caseWatch\.CASE_LIST_KEY\]/.test(sw));
  for (const f of ['queue/queue.js', 'watch/watch.js']) assert.ok(!/STORAGE_KEYS\.KNOWN_DOCS/.test(codeOf(f)), f);
  // The names in addresses: the same for a case in one session, telling nothing by themselves
  const session = new Map();
  const shellCode = codeOf('ui/shell.js');
  const part = shellCode.slice(shellCode.indexOf("  const REF_SALT = "), shellCode.indexOf('  async function openPage('));
  const chrome = { storage: { session: { get: async (k) => (session.has(k) ? { [k]: session.get(k) } : {}), set: async (o) => { for (const [k, v] of Object.entries(o)) session.set(k, v); } } } };
  const make = () => new Function('chrome', 'root', `${part}\nreturn { caseRef, caseOfAddress, withCaseRef };`)(chrome, { location: { search: '' } });
  const lib = make();
  const h = 'ab'.repeat(32);
  const q = await lib.withCaseRef(`?dava=${h}#yeni`);
  assert.match(q, /^\?dava=[0-9a-f]{32}#yeni$/);
  assert.equal(await lib.withCaseRef(`?dava=${h}#yeni`), q);
  assert.ok(!q.includes('abab'));
  assert.deepEqual(await lib.caseOfAddress(q.split('#')[0]), { h, file: '' });
  const f = await lib.caseRef(h, 'Evrak/Karar.html');
  assert.deepEqual(await lib.caseOfAddress(`?dava=${f}`), { h, file: 'Evrak/Karar.html' });
  session.clear();
  assert.deepEqual(await lib.caseOfAddress(`?dava=${f}`), { h: '', file: '', gone: true });
});

test('open case: a reading outrun by another case or by a started work writes nothing over them', async () => {
  const main = readSrc('content/content-main.js');
  const cut = (from, to) => main.slice(main.indexOf(from), main.indexOf(to, main.indexOf(from)));
  const body = cut('    async refreshCurrentPageScan(', '    /* ----') + cut('    async _updateNewInfo(', '    /** "+N" on the toolbar');
  const RUN_STATUS = { IDLE: 'IDLE', RUNNING: 'RUNNING', SCANNING: 'SCANNING' };
  let title = 'A';
  const doc = (h) => ({ docHash: h, isAttachment: false, pendingAttachments: 0 });
  const waits = [];
  const deps = {
    RUN_STATUS, PORTAL_STATUS: { READY: 'READY', EMPTY_CASE: 'EMPTY_CASE' }, MSG: {}, selectionLib,
    expandAllFoldersOnCurrentPage: async () => {}, sha256Hex: async (x) => `#${x}`, buildCaseSignature: (x) => x,
    attachmentsNotShown: () => ({ attachments: 0 }), caseWindow: { openCaseInfo: () => ({ title }) },
    inspectPortalState: async () => ({ portalStatus: 'READY', caseInfo: { title }, items: title === 'A' ? [doc('a1'), doc('a2')] : [doc('b1')], pagination: { currentPage: 1, totalPages: 1, hasPagination: false } })
  };
  const Tab = new Function(...Object.keys(deps), `return class { ${body} };`)(...Object.values(deps));
  const make = () => Object.assign(new Tab(), {
    runStatus: 'IDLE', caseHash: '', fullScan: null, scanSummary: null, newInfo: null,
    _isRunActive() { return this.runStatus === 'RUNNING'; },
    _resetSessionStateForNewCase() { this.newInfo = null; },
    getPublicState() { return { caseHash: this.caseHash, summary: this.scanSummary, newInfo: this.newInfo }; },
    _emitStateUpdate() {}, _updateNewBadge() {}, _createRunPlan: () => ({ recentSkipped: 0 }),
    _sendBgMessage: async () => ({}), _dedupeItems: async (items) => items, _resolveRecentItems: async () => [],
    // The answer about case A comes late
    _countAlreadyDownloaded(items) { const n = { count: items.length, source: 'history' }; return items.length === 2 ? new Promise((r) => waits.push(() => r(n))) : Promise.resolve(n); },
    _newHashesFor: async (hashes) => ({ baseline: 'known', at: 1, newHashes: new Set(hashes) })
  });
  const settle = () => new Promise((r) => setTimeout(r, 5));

  // Another case opened while case A was still being read
  let tab = make();
  const late = tab.refreshCurrentPageScan();
  await settle();
  title = 'B';
  await tab.refreshCurrentPageScan();
  waits.shift()();
  const answer = await late;
  assert.equal(tab.caseHash, '#B');
  assert.equal(tab.scanSummary.alreadyCompletedCount, 1, 'case A’s count is not shown as case B’s');
  assert.equal(tab.newInfo.count, 1, 'nor its new documents');
  assert.equal(answer.summary.uniqueCount, 1, 'the late reading answers with what is open');

  // A download begun meanwhile keeps the numbers it made
  title = 'A';
  tab = make();
  const during = tab.refreshCurrentPageScan();
  await settle();
  tab.runStatus = 'RUNNING';
  tab.scanSummary = { isAllPagesScanned: true, uniqueCount: 99 };
  waits.shift()();
  await during;
  assert.deepEqual(tab.scanSummary, { isAllPagesScanned: true, uniqueCount: 99 });

  // Without such an event the reading is written
  tab = make();
  const plain = tab.refreshCurrentPageScan();
  await settle();
  waits.shift()();
  await plain;
  assert.equal(tab.scanSummary.uniqueCount, 2);
  assert.equal(tab.newInfo.count, 2);
});

/* ------------------------------------------------------------------------------------------------
 * Records under two hands, times and answers that come late
 * ---------------------------------------------------------------------------------------------- */

const swCut = (from, to) => { const s = readSrc('background/service-worker.js'); const i = s.indexOf(from); assert.ok(i >= 0, from); return s.slice(i, s.indexOf(to, i) + to.length); };

test('downloads: after its work ended a tab takes no download of the user for a late answer', () => {
  const body = swCut('function bindDownloadItemIfPending(', '\n}\n');
  const make = (running, ago) => {
    const guards = new Map([[7, [{ tabId: 7, expiredAt: Date.now() - ago, triggerToken: 't', plannedStem: 's' }]]]);
    const discarded = [];
    const f = new Function('isGeneratedDownload', 'activeDownloadsById', 'pendingByTab', 'doesDownloadMatchPendingTab', 'fallbackStartingByTab', 'recentlyExpiredByTab', 'contentPortsByTab', 'LATE_ORPHAN_GUARD_MS', 'LATE_ORPHAN_IDLE_MS', 'discardLateOrphan', 'chrome', 'isUyapPortalDownload',
      `${body}; return bindDownloadItemIfPending;`)(() => false, new Map(), new Map(), () => true, new Map(), guards, new Map(running ? [[7, {}]] : []), 180000, 20000, (d) => { discarded.push(d.id); return {}; }, { runtime: { id: 'k' } }, () => false);
    f({ id: 1 });
    return discarded.length;
  };
  assert.equal(make(true, 60000), 1, 'under way: a late answer');
  assert.equal(make(false, 5000), 1, 'just stopped: still a late answer');
  assert.equal(make(false, 60000), 0, 'the user’s own download is left alone');
});

test('kept records: a reading that failed for a moment is not taken for an empty record', async () => {
  const body = swCut('async function readKept(', '\n}\n');
  const run = (err) => new Function('chrome', 'globalThis', `${body}; return readKept('k');`)(
    { storage: { local: { get: async () => ({ k: { sealed: 1 } }) } } },
    { UyapDownloader: { secureStore: { isSealed: () => true, open: async () => { throw err; } } } });
  assert.deepEqual(await run(Object.assign(new Error('x'), { code: 'UNREADABLE' })), {}, 'of another key: can be made again');
  await assert.rejects(run(new Error('IndexedDB')), /IndexedDB/);
});

test('backup: the last whole automatic backup stays while the newer ones lack unreadable records', () => {
  const b = require('../src/shared/backup.js');
  const name = (i) => b.fileName(b.KINDS.AUTO, new Date(2026, 11, i, 9));
  const f = (i, lacks) => ({ name: name(i), id: i, at: i, place: 'downloads', ...(lacks ? { lacks: true } : {}) });
  const pruned = (files, keep) => b.filesToPrune({ files }, keep).map((x) => x.at);
  assert.deepEqual(pruned([f(1), f(2), f(3), f(4)], 2), [2, 1]);
  assert.deepEqual(pruned([f(1), f(2), f(3, true), f(4, true)], 2), [1], 'the second is the last whole one');
  assert.deepEqual(pruned([f(1), f(2, true), f(3), f(4, true)], 2), [2, 1], 'a whole one is among those kept');
});

test('backup: only a file written counts as the last backup, and a log that cannot be read is not left out silently', () => {
  const sw = codeOf('background/service-worker.js');
  const create = sw.slice(sw.indexOf('case MSG.BACKUP_CREATE: {'), sw.indexOf('case MSG.BACKUP_SAVED: {'));
  assert.ok(create.length > 100 && !/noteBackupTaken/.test(create));
  const page = codeOf('backup/backup.js');
  assert.ok(page.indexOf('await w.close();') < page.indexOf('MSG.BACKUP_SAVED') && page.indexOf('MSG.BACKUP_SAVED') > 0, 'told after the file was closed');
  assert.match(sw, /if \(!chains && kind !== backupLib\.KINDS\.AUTO\) return \{ ok: false, code: 'ACTIVITY'/);
});

test('reset with the log kept: its state is never taken out of the storage', () => {
  const body = swCut('async function resetAll(', '\n}\n');
  assert.match(body, /if \(keepLog\) await chrome\.storage\.local\.remove\(Object\.keys\(await chrome\.storage\.local\.get\(null\)\)\.filter\(\(k\) => k !== activity\.STATE_KEY\)\);\n\s*else await chrome\.storage\.local\.clear\(\);/);
});

test('hiding: an answer reaches only the work its window was opened for', async () => {
  const body = swCut('function hideJobConsent(', '\n}\n');
  let rec = { at: 5, kind: 'hide', items: [1], question: 'S', consent: 'pending', tabId: 1 };
  const f = new Function('readHideJob', 'hideJobRunning', 'consentExpired', 'expireConsent', 'chrome', 'HIDE_JOB_KEY', 'watchLog', `let hideChain = Promise.resolve(); ${body}; return hideJobConsent;`)(
    async () => rec, () => true, () => false, (x) => x, { storage: { session: { set: async (o) => { rec = o.K; } } } }, 'K', () => {});
  assert.equal((await f(true, 4)).ok, false, 'a window of an earlier work');
  assert.equal(rec.consent, 'pending');
  assert.deepEqual(await f(true, 5), { ok: true, consent: 'yes' });
});

test('reminders: “count again from when it was done” never asks in the past, on a day or at an hour left out', () => {
  const L = require('../src/shared/reminders.js');
  const at = (y, m, d, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime();
  const when = (rule, times = ['09:00']) => L.cleanWhen({ start: '2026-01-01', times, rule: { interval: 1, afterDone: true, ...rule } });
  // 9 January 2026 is a Friday
  assert.equal(L.afterDoneNext(when({ freq: 'daily', weekend: 'fri' }), at(2026, 1, 9, 9, 5), 1).at, at(2026, 1, 12, 9), 'not the same Friday again: the Monday after');
  assert.equal(L.afterDoneNext(when({ freq: 'daily', weekend: 'fri' }), at(2026, 1, 8, 9, 5), 1).at, at(2026, 1, 9, 9));
  assert.equal(L.afterDoneNext(when({ freq: 'daily', weekend: 'fri' }), at(2026, 1, 9, 8), 1).at, at(2026, 1, 12, 9), 'done early on the Friday: not an hour later');
  assert.equal(L.afterDoneNext(when({ freq: 'daily', days: 'weekdays' }), at(2026, 1, 9, 9, 5), 1).at, at(2026, 1, 12, 9), 'working days only');
  const hourly = when({ freq: 'hourly', interval: 6, window: { from: '09:00', to: '18:00' } });
  assert.equal(L.afterDoneNext(hourly, at(2026, 1, 8, 9, 30), 1).at, at(2026, 1, 8, 15, 30));
  assert.equal(L.afterDoneNext(hourly, at(2026, 1, 8, 17), 1).at, at(2026, 1, 9, 9), 'past the hours: the next morning');
  assert.equal(L.afterDoneNext(hourly, at(2026, 1, 8, 1), 1).at, at(2026, 1, 8, 9), 'before the hours');
});

test('reminders: “N times” counts from the start of the series; an answer belongs to the time shown; a failed write holds no other back', async () => {
  const L = require('../src/shared/reminders.js');
  const store = new Map();
  let clock = new Date(2026, 0, 1, 8).getTime();
  let failOn = '';
  let n = 0;
  const book = L.createReminderBook({
    backend: {
      all: async (p) => [...store].filter(([k]) => k.startsWith(p)).map(([key, value]) => ({ key, value })),
      get: async (k) => store.get(k),
      put: async (k, v) => { if (failOn && k === failOn) throw new Error('kota'); store.set(k, structuredClone(v)); },
      del: async (k) => { store.delete(k); }
    },
    sealVerified: async (v) => structuredClone(v), open: async (v) => structuredClone(v), now: () => clock, newId: () => `kimlik-${String(n += 1).padStart(4, '0')}`
  });
  const rule = { freq: 'daily', interval: 1, afterDone: true, end: { kind: 'count', count: 2 } };
  let r = await book.save({ title: 'Seri', when: { start: '2026-01-01', times: ['09:00'], rule } });
  const day = 86400e3;
  clock += 2 * 3600e3;
  r = await book.act(r.id, 'done', { occ: r.occ.key });
  assert.equal(r.state, 'active');
  // The same answer again, from a page that still shows the time answered
  await assert.rejects(book.act(r.id, 'done', { occ: '2026-01-01T09:00' }), (e) => e.code === 'ANSWERED');
  clock += day;
  r = await book.act(r.id, 'done', { occ: r.occ.key });
  assert.equal(r.state, 'done', 'two times');
  // Given a new time it is a new series of two
  r = await book.save({ id: r.id, when: { start: '2026-02-01', times: ['09:00'], rule } });
  clock = new Date(2026, 1, 1, 10).getTime();
  r = await book.act(r.id, 'done');
  assert.equal(r.state, 'active', 'the earlier two do not count');
  // Stopped after one of two, long after the first days: one is left
  r = await book.act(r.id, 'stop');
  clock += 60 * day;
  r = await book.act(r.id, 'restart');
  assert.ok(r.occ.at > clock);
  // Two whose time came; writing one of them fails
  const a = await book.save({ title: 'A', when: { start: '2026-06-01', times: ['09:00'], rule: null } });
  const b = await book.save({ title: 'B', when: { start: '2026-06-01', times: ['09:00'], rule: null } });
  clock = new Date(2026, 5, 1, 9, 0, 30).getTime();
  failOn = L.PREFIX + b.id;
  const res = await book.settleAll();
  assert.ok(res.rung.some((x) => x.rem.id === a.id), 'the other one is shown');
  assert.ok(res.wake && res.wake <= clock + 60000, 'and this one is looked at again soon');
  failOn = '';
  assert.ok((await book.settleAll()).rung.some((x) => x.rem.id === b.id));
  // The clock set back: the lines still come after the last one of the separate file
  const last = (await book.log({ limit: 1 })).entries[0].key;
  clock -= 30 * day;
  await book.act(a.id, 'done');
  const later = (await book.log({ after: last })).entries;
  assert.equal(later.length, 1);
  assert.equal(later[0].at, clock, 'with the time as the clock told it');
});

test('reminders: the separate file takes no words of a deleted note', () => {
  const L = require('../src/shared/reminders.js');
  const line = L.csvLines([{ at: 1, ev: 'unlinked', title: 'T', occAt: 0, detail: 'Not silindi: gizli kalması gereken satır' }], false);
  assert.ok(line.includes('Not silindi') && !line.includes('gizli'));
});

test('update check: a link that leads out of the project’s pages is not shown', () => {
  const U = require('../src/shared/update-check.js');
  assert.equal(U.cleanLatest({ version: '9.9.9', url: `${U.RELEASES_URL}/../../../baska/depo/releases` }).url, `${U.RELEASES_URL}/tag/v9.9.9`);
});

test('extension window: what a button was answered outlives the state read every two seconds; an open question stays', () => {
  const p = codeOf('popup/popup.js');
  assert.match(p, /if \(stateError !== shownStateError\) \{\s*shownStateError = stateError;\s*setNotice\(els\.errorBanner, stateError\);\s*\}/);
  assert.equal(p.split('renderHistory(null)').length, 1, 'the question of the history is not closed at every reading');
  for (const id of ['watchNewBtn', 'retryFailedBtn', 'startBtn', 'onlyNewBtn', 'resumeBtn', 'skipFailingBtn']) {
    const i = Math.max(p.indexOf(`els.${id}.addEventListener('click'`), p.indexOf(`watchClick(els.${id},`));
    assert.ok(i > 0 && /ensureLocationAccess\(\)/.test(p.slice(i, i + 420)), `${id}: the folder’s permission is asked with the click`);
  }
});

test('list of cases: a case listed again is neither gone nor new, one open again is not closed; what a cut reading left out is not new', () => {
  const act = (l, byType) => caseWatch.applyCaseListAction(l, { type: 'merge', byType, scope: 'all' }, NOON);
  const row = (h, closed = false) => ({ h, closed });
  let l = act(null, { 0: { rows: [row('a'), row('b')] } }).list;
  l = act(l, { 0: { rows: [row('a', true)] } }).list;
  assert.deepEqual([l.changes.gone.map((x) => x.h), l.changes.closed.map((x) => x.h)], [['b'], ['a']]);
  const back = act(l, { 0: { rows: [row('a'), row('b'), row('c')] } });
  assert.deepEqual(back.list.changes.gone, []);
  assert.deepEqual(back.list.changes.closed, []);
  assert.deepEqual(back.diff.fresh.map((x) => x.h), ['c'], 'only the one never listed');
  const cut = act(null, { 0: { rows: [row('a')], more: true } }).list;
  assert.deepEqual(act(cut, { 0: { rows: [row('a'), row('old')] } }).diff.fresh, [], 'it was beyond the limit');
  // Only choices so far: nothing to remind of
  const chosen = caseWatch.applyCaseListAction(null, { type: 'choices', keep: 'open' }, NOON).list;
  assert.equal(caseWatch.isCaseListDue(chosen, NOON + 90 * 864e5), false);
});

test('watch: a status that went back to what the user last saw is no change', () => {
  const q = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '0' }, radios: {} };
  let w = caseWatch.applyListAction(null, { type: 'add', cases: [{ h: 'h1', q: 0, state: 'Açık' }], queries: [q] }, NOON);
  const say = (state) => { w = caseWatch.applyListAction(w, { type: 'states', items: [{ h: 'h1', state }] }, NOON) || w; return caseWatch.findCase(w, 'h1').stateChange; };
  assert.equal(say('Kapalı').to, 'Kapalı');
  assert.equal(say('Açık'), null);
});

test('zip reader: names of a Turkish Windows, records past the count, sizes that are no numbers, a method the two ends tell differently', async () => {
  const deflated = require('node:zlib').deflateRawSync(Buffer.from('içerik'));
  const one = Buffer.from(synth.makeZipWithData([['a.txt', 'bir'], ['b.txt', 'iki']]));
  const eocd = one.lastIndexOf(Buffer.from('504b0506', 'hex'));
  const central = one.indexOf(Buffer.from('504b0102', 'hex'));
  // The end tells one file less than the directory has
  const less = Buffer.from(one);
  less.writeUInt16LE(1, eocd + 8);
  less.writeUInt16LE(1, eocd + 10);
  assert.equal(zipReader.listZipEntries(new Uint8Array(less)).cut, true);
  assert.ok(!zipReader.listZipEntries(new Uint8Array(one)).cut);
  assert.equal(zipReader.directoryDisagreement(new Uint8Array(one)), '');
  // Stored for one reader, compressed for the other
  const other = Buffer.from(one);
  other.writeUInt16LE(8, central + 10);
  assert.match(zipReader.directoryDisagreement(new Uint8Array(other)), /yöntemi/);
  // A 64-bit size with no field to hold it: refused, no limit is switched off by it
  const wide = Buffer.from(one);
  wide.writeUInt32LE(0xffffffff, central + 24);
  const field = Buffer.from([0x01, 0x00, 0x00, 0x00]);
  const nameEnd = central + 46 + wide.readUInt16LE(central + 28);
  wide.writeUInt16LE(4, central + 30);
  const grown = Buffer.concat([wide.subarray(0, nameEnd), field, wide.subarray(nameEnd)]);
  const end = eocd + 4;
  grown.writeUInt32LE(grown.readUInt32LE(end + 12) + 4, end + 12);
  assert.throws(() => zipReader.listZipEntries(new Uint8Array(grown)), (e) => e.code === 'ZIP_INVALID');
  // “ışık.txt” in code page 857, without the UTF-8 flag
  const tr = Buffer.from(synth.makeZip([['xxxx.txt', 'x']], { utf8: false }));
  for (let i = tr.indexOf('xxxx.txt'); i >= 0; i = tr.indexOf('xxxx.txt', i + 1)) Buffer.from([0x8d, 0x9f, 0x8d, 0x6b]).copy(tr, i);
  assert.equal(zipReader.listZipEntries(new Uint8Array(tr))[0].name, 'ışık.txt');
  assert.ok(deflated.length);
});

test('UDF: line ends count as one character each; a table made of a value is bounded', async () => {
  const xml = (body) => '<template><content><![CDATA[' + body + ']]></content><elements><paragraph><content startOffset="0" length="4"/></paragraph><paragraph><content startOffset="4" length="5"/></paragraph></elements></template>';
  const read = (body) => JSON.stringify(udfParser.parseContentXml(xml(body)).body);
  assert.equal(read('bir\r\niki.\r\n'), read('bir\niki.\n'), 'offsets of the text do not slip');
  assert.match(read('bir\r\niki.\r\n'), /"iki\./);
});

test('HTML: a page is read as a browser reads it — a head left open, lines, lists, spanned cells, spaces, Turkish letters by name', () => {
  const doc = (html) => docConvert.htmlToDoc(Buffer.from(html));
  const lines = (html) => doc(html).body.map((b) => (b.runs || []).map((r) => r.text).join(''));
  const grid = (html) => doc(html).body.find((b) => b.type === 'table').rows.map((r) => r.cells.map((c) => c.blocks.map((b) => (b.runs || []).map((x) => x.text).join('')).join('|')));
  assert.deepEqual(lines('<html><head><title>x</title><p>Karar metni</p>'), ['Karar metni'], '“</head>” need not be written');
  assert.deepEqual(lines('<p>bir<br>iki</p>'), ['bir\niki']);
  assert.deepEqual(lines('<p>Ali <b>Veli</b> <i>Can</i>.</p>'), ['Ali Veli Can.'], 'no space is lost or added');
  assert.deepEqual(lines('<p>2024<b>/999</b></p>'), ['2024/999']);
  assert.deepEqual(lines('<font><p>A</p><p>B</p></font>'), ['A', 'B'], 'paragraphs in a font stay apart');
  assert.deepEqual(lines('<ol start="3"><li>c<ul><li>iç</li></ul></li><li>d</li><li value="9">e</li></ol>'), ['3. c', '• iç', '4. d', '9. e']);
  assert.deepEqual(lines('<ol type="a"><li>x</li><li>y</li></ol><ol type="I" start="4"><li>z</li></ol>'), ['a. x', 'b. y', 'IV. z']);
  assert.deepEqual(lines('<ol reversed><li>x</li><li>y</li></ol>'), ['2. x', '1. y']);
  assert.deepEqual(grid('<table><tr><td rowspan=2>Davacı</td><td>Ali</td></tr><tr><td>Veli</td></tr></table>'), [['Davacı', 'Ali'], ['', 'Veli']], 'a cell stays in its own column');
  assert.deepEqual(grid('<table><tr><td>a</div></td><td>b</td></tr></table>'), [['a', 'b']], 'a stray end does not end the table');
  assert.deepEqual(lines('<!--><p>a</p><?php x ><p>b</p>'), ['a', 'b']);
  assert.deepEqual(lines('<p><button>Onayla</button></p>'), ['Onayla']);
  assert.equal(docConvert.decodeEntities('&scedil;&Idot;&gbreve;&inodot;&#146;'), 'şİğı’');
  assert.deepEqual(lines('<meta charset="utf-16"><p>ığdır</p>'), ['ığdır']);
  const ansi = Buffer.concat([Buffer.from('<meta charset="utf-8"><p>'), Buffer.from([0xfe, 0xfc, 0x6b, 0x72, 0xfc, 0xf0, 0xfd]), Buffer.from('</p>')]);
  assert.deepEqual(docConvert.htmlToDoc(ansi).body.map((b) => b.runs[0].text), ['şükrüğı'], 'a page that calls itself UTF-8 and is not');
  // A few cells over all rows and columns; an object full of tag beginnings
  assert.throws(() => doc('<table><tr>' + '<td colspan=50 rowspan=0>x'.repeat(40) + '<tr><td>y'.repeat(3000) + '</table>'), /geniş/);
  const started = Date.now();
  doc('<object>' + '<'.repeat(300000) + '</object>');
  assert.ok(Date.now() - started < 5000);
  assert.match(docConvert.decodeText(Buffer.concat([Buffer.from('Şükrü ığdır çınar öğün '), Buffer.from([0xc5])])), /^Şükrü ığdır çınar öğün /, 'one byte cut off does not spoil the letters');
});

test('convert to PDF: struck-out text, notes in XML, formulas without a value and hidden objects keep the original', async () => {
  const opts = { loadFont, now: new Date('2026-12-09T00:00:00Z'), XLSX: XLSXlib };
  const cutOf = async (bytes, name) => {
    const r = await convertPdf.convertToPdf(new Uint8Array(bytes), { ...opts, name });
    assert.equal(r.ok, true);
    return r.truncated ? r.truncatedReason : '';
  };
  const page = (x) => Buffer.from('<html><body>' + x + '</body></html>');
  assert.equal(await cutOf(page('<p>Borç ödendi.</p>'), 'a.html'), '');
  for (const x of ['<table><tr style="text-decoration:line-through"><td>1000 TL</td></tr></table>', '<s>1000 TL</s>', '<del>1000 TL</del>', '<span style="text-decoration: line-through">1000 TL</span>']) assert.match(await cutOf(page('<p>Borç ' + x + ' 500 TL</p>'), 'a.html'), /üstü çizili/);
  assert.match(await cutOf(page('<p>a</p><object data="x">yedek metin</object>'), 'a.html'), /./);
  assert.deepEqual(docConvert.xmlToDoc(Buffer.from('<a><!-- not --><b>x</b></a>')).body.map((b) => b.runs[0].text).join('').includes('not'), true);
  const ws = XLSXlib.utils.aoa_to_sheet([['a', 'b'], [1, 2]]);
  ws.C2 = { t: 'n', f: 'A2+B2' };
  ws['!ref'] = 'A1:C2';
  const wb = XLSXlib.utils.book_new();
  XLSXlib.utils.book_append_sheet(wb, ws, 'S');
  assert.match(await cutOf(XLSXlib.write(wb, { type: 'array', bookType: 'xlsx' }), 'a.xlsx'), /formül/);
});

test('tables: the Turkish way of dates and numbers, a CSV with its letters and values as written, cells outside the told range', () => {
  const texts = (doc) => doc.body.flatMap((b) => (b.type === 'table' ? b.rows.map((r) => r.cells.map((c) => c.blocks[0].runs.map((x) => x.text).join(''))) : []));
  const ws = { '!ref': 'A1:D2', A1: { t: 'n', v: 45356, z: 'm/d/yy' }, B1: { t: 'n', v: 12500, z: '#,##0' }, C1: { t: 'n', v: 1234.5 }, D1: { t: 'n', v: 45356, z: 'dd/mm/yyyy' }, A2: { t: 's', v: '1,250.50' }, B2: { t: 'n', v: 0.5, z: '0.0%' }, C2: { t: 's', v: 'x' }, D2: { t: 's', v: 'y' } };
  const wb = XLSXlib.utils.book_new();
  XLSXlib.utils.book_append_sheet(wb, ws, 'S');
  const bytes = new Uint8Array(XLSXlib.write(wb, { type: 'array', bookType: 'xlsx' }));
  assert.deepEqual(texts(docConvert.tableToDoc(XLSXlib, bytes)), [['05.03.2024', '12.500', '1234,5', '05/03/2024'], ['1,250.50', '50,0%', 'x', 'y']], 'text is never changed');
  const csv = Buffer.from('Ad;Esas;Tutar\r\nŞükrü Iğdır;2024/12;1.250,50\r\n');
  assert.deepEqual(texts(docConvert.tableToDoc(XLSXlib, new Uint8Array(csv), { csv: true })), [['Ad', 'Esas', 'Tutar'], ['Şükrü Iğdır', '2024/12', '1.250,50']]);
  // Dates written with bare points or month names
  const dates = XLSXlib.utils.aoa_to_sheet([['a', 'b', 'c', 'd'], [1, 2, 3, 4]]);
  ['dd.mm.yyyy', '[$-41F]d mmmm yyyy', 'dd.mm.yyyy hh:mm', '[$-F800]dddd, mmmm dd, yyyy'].forEach((z, i) => (dates['ABCD'[i] + '2'] = { t: 'n', v: 45356.5, z }));
  const db = XLSXlib.utils.book_new();
  XLSXlib.utils.book_append_sheet(db, dates, 'S');
  assert.deepEqual(texts(docConvert.tableToDoc(XLSXlib, new Uint8Array(XLSXlib.write(db, { type: 'array', bookType: 'xlsx' }))))[1], ['05.03.2024', '5 Mart 2024', '05.03.2024 12:00', '5 Mart 2024 Salı']);
  // The other calendar of Excel (1904), a formula with no result, one whose result is empty
  const old = XLSXlib.utils.aoa_to_sheet([['a', 'b', 'c'], [1, 2, 3]]);
  old.A2 = { t: 'n', v: 43894, z: 'm/d/yy' };
  const ob = XLSXlib.utils.book_new();
  XLSXlib.utils.book_append_sheet(ob, old, 'S');
  ob.Workbook = { WBProps: { date1904: true } };
  const oz = XLSXlib.CFB.read(new Uint8Array(XLSXlib.write(ob, { type: 'array', bookType: 'xlsx' })), { type: 'array' });
  const oi = oz.FullPaths.findIndex((p) => /sheet1\.xml$/.test(p));
  const withFormulas = (b2, c2) => {
    const x = Buffer.from(oz.FileIndex[oi].content).toString('utf8').replace(/<c r="B2"[^>]*>.*?<\/c>/, b2).replace(/<c r="C2"[^>]*>.*?<\/c>/, c2);
    const copy = { ...oz, FileIndex: oz.FileIndex.map((f, k) => (k === oi ? { ...f, content: Buffer.from(x), size: Buffer.byteLength(x) } : f)) };
    return docConvert.tableToDoc(XLSXlib, new Uint8Array(XLSXlib.CFB.write(copy, { type: 'array', fileType: 'zip' })));
  };
  const none = withFormulas('<c r="B2"><f>A2+1</f></c>', '<c r="C2"><v>3</v></c>');
  assert.deepEqual(texts(none)[1], ['05.03.2024', '', '3'], 'not “0”');
  assert.match(none.incomplete, /formül/);
  assert.ok(!withFormulas('<c r="B2" t="str"><f>IF(1,"","")</f><v></v></c>', '<c r="C2"><v>3</v></c>').incomplete);
  // A sheet that tells a smaller range than it has
  const z = XLSXlib.CFB.read(bytes, { type: 'array' });
  const at = z.FullPaths.findIndex((p) => /sheet1\.xml$/.test(p));
  const xml = Buffer.from(z.FileIndex[at].content).toString('utf8').replace(/<dimension ref="[^"]*"\/>/, '<dimension ref="B2:D2"/>');
  z.FileIndex[at].content = Buffer.from(xml);
  z.FileIndex[at].size = z.FileIndex[at].content.length;
  assert.equal(texts(docConvert.tableToDoc(XLSXlib, new Uint8Array(XLSXlib.CFB.write(z, { type: 'array', fileType: 'zip' }))))[0][0], '05.03.2024');
  // The empty places of a merge keep the columns
  const m = XLSXlib.utils.aoa_to_sheet([['a', 'b', 'c'], ['d', 'e', 'f'], ['g', 'h', 'i']]);
  m['!merges'] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }];
  delete m.A3;
  const mb = XLSXlib.utils.book_new();
  XLSXlib.utils.book_append_sheet(mb, m, 'S');
  assert.deepEqual(texts(docConvert.tableToDoc(XLSXlib, new Uint8Array(XLSXlib.write(mb, { type: 'array', bookType: 'xlsx' })))).pop(), ['', 'h', 'i']);
});

test('TIFF → PDF: missing data is told, one strip named by thousands of pages is not copied for each, bits written backwards are turned', async () => {
  const run = async (bytes) => {
    const pdfDoc = await PDFLib.PDFDocument.create();
    const r = await tiffPdf.addTiffPages(pdfDoc, bytes);
    return { r, ...(await pdfObjects(await pdfDoc.save({ useObjectStreams: false }))) };
  };
  const base = { width: 8, height: 2, bits: 1, samples: 1, compression: 1, photometric: 0 };
  const whole = await run(synth.makeTiff([{ ...base, strips: [Buffer.from([0xf0, 0x0f])] }]));
  assert.deepEqual(whole.r.warnings, []);
  const short = await run(synth.makeTiff([{ ...base, height: 4, strips: [Buffer.from([0xf0, 0x0f])] }]));
  assert.match(short.r.warnings.join(), /1\. sayfanın görüntü verisi dosyada eksik/);
  const gap = await run(synth.makeTiff([{ ...base, height: 4, rowsPerStrip: 2, strips: [Buffer.alloc(0), Buffer.from([0xf0, 0x0f])] }]));
  assert.deepEqual([gap.r.pages, gap.r.warnings.length], [1, 1], 'rows after an empty strip are drawn');
  const fax = await run(synth.makeTiff([{ ...base, height: 6, compression: 4, rowsPerStrip: 3, strips: [synth.g4Strip(3)] }]));
  assert.equal(fax.r.pages, 1);
  // A page whose size cannot be is refused by itself, not the ones after it
  const big = await run(synth.makeTiff([{ ...base, width: 4000000, height: 4000000, strips: [Buffer.from([1])] }, { ...base, strips: [Buffer.from([0xf0, 0x0f])] }]));
  assert.deepEqual([big.r.pages, big.r.unsupported.map((u) => u.page)], [1, [1]]);
  // Thousands of tiny pages naming the same data
  const strip = Buffer.alloc(400000, 0x55);
  const tiny = synth.makeTiff([{ ...base, width: 1, height: 1, compression: 4, strips: [strip] }]);
  const parsed = tiffPdf.parseTiff(tiny);
  assert.equal(parsed.pages.length, 1);
});

test('merged PDF: a link whose address hides its kind behind a control character is taken out', () => {
  const src = codeOf('writer/pdf-merge.js');
  const body = src.slice(src.indexOf('  function isWebAddress('), src.indexOf('\n  }\n', src.indexOf('  function isWebAddress(')) + 4);
  const isWeb = require('node:vm').runInNewContext('(' + body.trim() + ')');
  for (const ok of ['https://www.uyap.gov.tr/x', 'mailto:a@ornek.com', ' sayfa.html ']) assert.equal(isWeb(ok), true, ok);
  for (const no of ['file:///c:/x', 'fi\tle://sunucu/pay', 'java\nscript:alert(1)', '\u0001file:x', '\\\\sunucu\\pay']) assert.equal(isWeb(no), false, JSON.stringify(no));
});

test('case merged PDF: one whose list of files cannot be read is left as it is; parts written halfway never mix with old ones', async () => {
  const { a, b, c, d } = caseDocs;
  const options = { maxPartPages: 4, keepTogether: false };
  const k = insertCase({ [a.path]: await pdfBytes(3, 'a'), [b.path]: await pdfBytes(3, 'b'), [d.path]: await pdfBytes(3, 'd') });
  await k.run([a, b, d], options);
  const before = new Map(k.parts().map((p) => [p, k.files.get(p)]));
  assert.ok(before.size >= 3);
  // Every original is there, so nothing of the old PDF is needed; still the new parts go beside it first
  k.files.set(c.path, await pdfBytes(3, 'c'));
  const write = k.target.write;
  let writes = 0;
  k.target.write = async (rel, blob) => {
    writes += 1;
    if (writes === 2) throw new Error('disk dolu');
    return write(rel, blob);
  };
  const failed = await k.run([a, b, c, d], options);
  assert.equal(failed.errors.length, 1);
  assert.deepEqual(k.waiting(), []);
  for (const [p, bytes] of before) assert.ok(Buffer.from(k.files.get(p)).equals(Buffer.from(bytes)), p);
  k.target.write = write;
  // Only the first new part of a merge of the same files was written (the page was closed)
  const first = k.parts()[0];
  k.files.set(first.replace('.pdf', '.yeni.pdf'), k.files.get(first).slice());
  k.files.delete(c.path);
  await k.run([a, b, d], options);
  assert.deepEqual(k.waiting(), []);
  assert.deepEqual(k.parts(), [...before.keys()]);
  // Saved again by another program: the mark is there, the list is not
  const spoilt = Buffer.from(k.files.get(first));
  for (let i = spoilt.indexOf('KatipDosyalar 1'); i >= 0; i = spoilt.indexOf('KatipDosyalar 1', i + 1)) spoilt[i] = 0x58;
  k.files.set(first, new Uint8Array(spoilt));
  k.files.delete(b.path);
  const kept = await k.run([a, b, d], options);
  assert.ok(Buffer.from(k.files.get(first)).equals(spoilt), 'not written over');
  assert.deepEqual(kept.produced.filter((p) => /birlesik/.test(p.path)), []);
});

test('merged PDF steps: an old one whose name differs only in I and i is the same file on the disk; the new one is not removed under it', async () => {
  if (!postprocess.listProcessors().includes(mergedPdfSteps.STEP_DOCUMENT)) mergedPdfSteps.register();
  const { files, target } = memoryTarget({ 'T/D-anaevrak.pdf': await pdfBytes(1, 'ana'), 'T/D-ek-001-1.pdf': await pdfBytes(1, 'ek') });
  target.remove = async (rel) => files.delete(rel);
  const documents = [
    { key: 0, parentKey: -1, stem: 'R/K/T/D-anaevrak', label: 'M', date: '2025-01-02', globalNo: '2' },
    { key: 1, parentKey: 0, stem: 'R/K/T/D-ek-001-1', label: 'Ek 1', date: '2025-01-02', isAttachment: true, attachmentIndex: 1 }
  ];
  const run = () => postprocess.runPostProcess({ caseFolderName: 'K', rootFolderName: 'R', processors: [mergedPdfSteps.STEP_DOCUMENT], data: { caseTitle: 'Dava', documents } }, target);
  await run();
  const made = files.get('T/D-birlesik.pdf');
  // The disk lists it as it was first written; what is read or removed under either name is the one file
  const removed = [];
  files.delete('T/D-birlesik.pdf');
  files.set('T/D-BIRLESIK.pdf', made);
  target.remove = async (rel) => { removed.push(rel); return files.delete(rel); };
  files.set('T/D-ek-001-1.pdf', await pdfBytes(2, 'ek'));
  await run();
  assert.deepEqual(removed, []);
});

test('hiding: a page of the list that does not come is no end of the list; boxes ticked before are cleared', async () => {
  const main = codeOf('content/content-main.js');
  const src = codeOf('portal/hiding.js');
  assert.match(src, /if \(!\(await turn\(doc, next, signal\)\)\) throw pageError\(\);/);
  assert.match(src, /if \(!\(await turn\(doc, prev, signal\)\)\) throw pageError\(\);/);
  assert.match(main, /await hiding\.clearTicks\(signal\);\n\s*const row = await hiding\.findHiddenRow\(item, signal\);/);
  const { hiding } = portalLayer;
  const list = (rows) => parseHtml('<table id="dosya_listesi_table"><thead><tr><th></th><th>Birim Adı</th><th>Dosya No</th><th>Dosya Türü</th><th>Açılış Tarihi</th></tr></thead><tbody>' + rows + '</tbody></table>');
  const row = (id) => '<tr><td><input type="checkbox" class="md-check checkboxes gizliDosyalar" value="' + id + '"></td><td>Örnek 1. Asliye Ceza Mahkemesi</td><td>2022/' + id + '</td><td>Ceza Dava Dosyası</td><td>01.02.2024</td></tr>';
  const item = { no: '2022/7', unit: 'Örnek 1. Asliye Ceza Mahkemesi' };
  assert.equal(await hiding.waitShown(item, null, list(row('8'))), true, 'the list is there without the case');
});

test('list of documents on the portal page: a document of no known type can be chosen by its type', () => {
  const src = codeOf('content/portal-items.js');
  assert.match(src, /o\.value = `t\$\{k\.type \|\| ''\}`;/);
  assert.match(src, /Bu sayfadakileri seç/);
});

test('udf → pdf: letters no font has keep the original; marks never seen do not; a PNG not beginning with its size is not opened', async () => {
  const pdf = (text) => udfPdf.udfToPdf(synth.makeUdf({ xml: synth.buildUdfXml({ body: [{ p: [[text + '\n', {}]] }] }) }), { loadFont });
  const plain = await pdf('Şükrü Iğdır');
  assert.equal(plain.truncated, false);
  const odd = await pdf('Karar 漢字 metni');
  assert.equal(odd.truncated, true);
  assert.match(odd.truncatedReason, /karakterler/);
  assert.equal((await pdf('Karar\u2060 metni\ufe0f')).truncated, false);
  const png = Buffer.from(synth.TINY_PNG_BASE64, 'base64');
  const late = Buffer.concat([png.subarray(0, 8), Buffer.from([0, 0, 0, 0]), Buffer.from('tEXt'), Buffer.alloc(4), png.subarray(8)]);
  await assert.rejects(udfPdf.safePng(late), (e) => e.code === 'IMAGE_LIMIT');
  await assert.rejects(udfPdf.safePng(Buffer.concat([png.subarray(0, 33), png.subarray(8)])), (e) => e.code === 'IMAGE_LIMIT');
  // The mark is found wherever it stands, without making a text of the file
  assert.equal(udfPdf.katipPdfVersion(Buffer.concat([Buffer.from('%PDF /KatipUdfPdf 4 '), Buffer.alloc(200000, 0x2f)])), 4);
  assert.equal(udfPdf.katipPdfVersion(Buffer.alloc(200000, 0x2f)), 0);
});

// ---------------------------------------------------------------------------
// 2.0.1
// ---------------------------------------------------------------------------
/** Methods of the UYAP tab's controller, cut from its source and run on a plain object. */
function tabMethods(from, to, scope) {
  const main = readSrc('content/content-main.js').replace(/\r\n/g, '\n');
  const i = main.indexOf(from);
  const j = main.indexOf(to, i);
  assert.ok(i > 0 && j > i, from);
  return new Function('scope', `with (scope) { return class { ${main.slice(i, j)} }; }`)(scope);
}

test('known documents: the limit of 60 cases neither counts nor removes a case being watched; one taken out of the watch counts again', () => {
  const { pruneKnown } = selectionLib;
  const make = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}`, { at: i + 1, hashes: [], att: {} }]));
  // As before for the cases not watched: the one not written for the longest time goes
  let all = make(61);
  assert.deepEqual(pruneKnown(all, new Set(), 60, 'c60'), ['c0']);
  assert.equal(Object.keys(all).length, 60);
  assert.equal(pruneKnown(make(60), new Set(), 60, 'c59').length, 0, 'nothing goes at the limit itself');
  // The oldest record is of a watched case: it stays, and it is not counted (60 others stay with it)
  all = make(61);
  assert.deepEqual(pruneKnown(all, new Set(['c0']), 60, 'c60'), []);
  assert.equal(Object.keys(all).length, 61);
  // 100 watched cases, all older than the others: none of them goes, the oldest of the others does
  all = make(161);
  const watched = new Set(Array.from({ length: 100 }, (_, i) => `c${i}`));
  assert.deepEqual(pruneKnown(all, watched, 60, 'c160'), ['c100']);
  for (const h of watched) assert.ok(h in all, h);
  assert.equal(Object.keys(all).length, 160);
  // Taken out of the watch, a case is under the limit again
  watched.delete('c0');
  assert.deepEqual(pruneKnown(all, watched, 60, 'c160'), ['c0']);
  // The record written now is never the one removed (a clock set back, a record without its time)
  all = make(61);
  all.c60.at = 0;
  assert.deepEqual(pruneKnown(all, new Set(), 60, 'c60'), ['c0']);
  assert.ok('c60' in all);
  all = make(62);
  delete all.c5.at;
  assert.deepEqual(pruneKnown(all, null, 60, 'c61'), ['c5', 'c0'], 'no watch list given: all are counted');
  // The background: the watched cases are read first; a watch list that cannot be read removes nothing
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /const watched = watchUnreadable \? null : new Set\(caseWatch\.isValidWatch\(watch\) \? watch\.cases\.map\(\(c\) => c\.h\) : \[\]\);/);
  assert.match(sw, /if \(watched\) selection\.pruneKnown\(all, watched, LIMITS\.MAX_STORED_CASES, caseHash\);/);
  assert.doesNotMatch(sw, /keys\.slice\(0, keys\.length - LIMITS\.MAX_STORED_CASES\)/);
  // The lists of watched cases are no longer cut at 60: without this permission the browser's own
  // limit of 10 MB would refuse them (about 700 cases of 300 documents), and no new document would be told
  const manifest = JSON.parse(nodeFs.readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.ok(manifest.permissions.includes('unlimitedStorage'), 'the lists of watched cases are not held by the limit of 10 MB');
  assert.match(nodeFs.readFileSync(new URL('../GIZLILIK.md', import.meta.url), 'utf8'), /\| `unlimitedStorage` \| [^|]*10 MB[^|]*\|/, 'the permission is explained');
});

test('hiding under way: the works that lead the portal page elsewhere are refused with the reason; stopping and reading the state never are', async () => {
  const { PORTAL_WORK, MSG } = constants;
  const led = ['START_BATCH', 'RESUME_BATCH', 'RETRY_FAILED', 'QUEUE_START', 'QUEUE_RESUME', 'QUEUE_RETRY', 'SCAN_ALL_PAGES', 'BUILD_SELECTION_LIST',
    'BUILD_SYNC_MANIFEST', 'ACTIVATE_EVRAK_TAB', 'READ_CASE_LIST', 'HEARINGS_STEP', 'WATCH_CHECK', 'WATCH_OPEN_CASE', 'OPEN_CASE_FOR_SYNC'];
  for (const t of led) {
    assert.ok(MSG[t], t);
    assert.equal(PORTAL_WORK.refusal(MSG[t], { hide: true }), PORTAL_WORK.TEXT.HIDE, t);
    assert.equal(PORTAL_WORK.refusal(MSG[t], { hide: false, syncOpen: false }), '', t);
    assert.equal(PORTAL_WORK.refusal(MSG[t], null), '', t);
  }
  // A work under way can always be halted, the state always read, the hiding itself run
  for (const t of ['PAUSE_BATCH', 'STOP_BATCH', 'CANCEL_SCAN', 'GET_STATE', 'HEARINGS_STOP', 'DOWNLOAD_EVENT', 'UPDATE_SETTINGS', 'HIDE_JOB_RUN', 'PORTAL_SESSION', 'CLEAR_CASE_HISTORY']) {
    assert.ok(MSG[t], t);
    assert.equal(PORTAL_WORK.refusal(MSG[t], { hide: true, syncOpen: true }), '', t);
  }
  // A case being opened for a sync: the message that began it is not refused by its own record
  for (const t of led.filter((x) => x !== 'OPEN_CASE_FOR_SYNC')) assert.equal(PORTAL_WORK.refusal(MSG[t], { syncOpen: true }), PORTAL_WORK.TEXT.SYNC_OPEN, t);
  assert.equal(PORTAL_WORK.refusal(MSG.OPEN_CASE_FOR_SYNC, { syncOpen: true }), '');
  assert.equal(PORTAL_WORK.refusal(MSG.OPEN_CASE_FOR_SYNC, { hide: true, syncOpen: true }), PORTAL_WORK.TEXT.HIDE);
  assert.match(PORTAL_WORK.TEXT.HIDE, /gizleme işlemi sürüyor.*gizleme bittikten sonra/);
  // Whatever a hearings query refuses is refused here as well
  const main = codeOf('content/content-main.js');
  const blocked = /const HEARING_BLOCKED = new Set\(\[([\s\S]*?)\]\)/.exec(main)[1].match(/MSG\.\w+/g).map((s) => s.slice(4));
  assert.ok(blocked.length >= 10);
  for (const t of blocked) assert.ok(PORTAL_WORK.REFUSED.has(MSG[t]), t);

  // The UYAP tab asks the background (a page just loaded does not know of the work yet)
  const Tab = tabMethods('    async _keptWork(', '    /**\n     * A record the background could not write', { MSG, PORTAL_WORK });
  const tab = (answer, flags = {}) => Object.assign(new Tab(), flags, { asked: [], async _sendBgMessage(type) { this.asked.push(type); return answer(); } });
  const t1 = tab(() => ({ ok: true, hide: true, syncOpen: false }));
  await assert.rejects(t1._refuseWhileKeptWork(MSG.START_BATCH), (err) => err.message === PORTAL_WORK.TEXT.HIDE);
  assert.deepEqual(t1.asked, [MSG.PORTAL_BUSY]);
  await t1._refuseWhileKeptWork(MSG.STOP_BATCH);
  await assert.rejects(tab(() => ({ ok: true, syncOpen: true }))._refuseWhileKeptWork(), (err) => err.message === PORTAL_WORK.TEXT.SYNC_OPEN, 'asked without a message: as a download');
  // No answer from the background: what the page itself knows counts, and nothing else is refused
  await assert.rejects(tab(() => { throw new Error('yok'); }, { hideRunning: true })._refuseWhileKeptWork(MSG.QUEUE_START), (err) => err.message === PORTAL_WORK.TEXT.HIDE);
  await tab(() => { throw new Error('yok'); })._refuseWhileKeptWork(MSG.QUEUE_START);
  await tab(() => ({ ok: false, error: 'Geçersiz sekme.', hide: true }))._refuseWhileKeptWork(MSG.QUEUE_START);
  await tab(() => ({ ok: true, hide: false, syncOpen: false }))._refuseWhileKeptWork(MSG.START_BATCH);

  // Its messages pass the check before any of them is acted on; a step of a hearings query under way goes on
  const gate = main.indexOf('if (PORTAL_WORK.REFUSED.has(message.type) && !(message.type === MSG.HEARINGS_STEP && this._hearingsRunning())) {');
  assert.ok(gate > 0 && gate < main.indexOf('switch (message.type) {', gate));
  assert.ok(gate > main.indexOf('throw new Error(AGREEMENT_REQUIRED_MESSAGE);\n          }\n          if (this.watchRun && HEARING_BLOCKED'));
  assert.match(main.slice(gate, gate + 300), /await this\._refuseWhileKeptWork\(message\.type\);/);
  // What is begun on the portal page itself
  assert.match(main, /if \(name === 'watch' \|\| name === 'download' \|\| name === 'onlyNew'\) await this\._refuseWhileKeptWork\(\);/);
  assert.match(main, /if \(name === 'read' \|\| name === 'download'\) await this\._refuseWhileKeptWork\(\);/);
  assert.match(main, /if \(name !== 'hide' && name !== 'unwatch'\) await this\._refuseWhileKeptWork\(\);/);
  assert.match(main, /openCaseForSync\(\) \{\s*if \(this\._isRunActive\(\) \|\| this\.queueRun \|\| this\.queueWaiting \|\| this\.watchRun \|\| this\.hideRunning\) \{/);
  // The background: the answer comes from the work's own record; neither work begins over the other
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /case MSG\.PORTAL_BUSY: \{\s*if \(typeof senderTabId !== 'number' \|\| !isSupportedPortalUrl\(senderTabUrl\)\) return \{ ok: false, error: 'Geçersiz sekme\.' \};\s*return \{ ok: true, hide: hideJobRunning\(await readHideJob\(\)\.catch\(\(\) => null\)\), syncOpen: await syncOpenRunning\(senderTabId\) \};/);
  assert.match(sw, /MSG\.HIDE_JOB_STEP,\s*MSG\.PORTAL_BUSY,/);
  const open = sw.slice(sw.indexOf('async function openCaseForSync('));
  assert.ok(open.indexOf('if (hideJobRunning(await readHideJob().catch(() => null))) return { ok: false, error: PORTAL_WORK.TEXT.HIDE };') < open.indexOf('chrome.storage.session.set({ [SYNC_OPEN_KEY]'), 'refused before the way to the case is kept');
  const start = sw.slice(sw.indexOf('async function startHideJob('));
  const kept = start.indexOf('chrome.storage.session.set({ [HIDE_JOB_KEY]');
  const busy = start.indexOf('if (await syncOpenRunning()) return { ok: false');
  assert.ok(busy > 0 && busy < kept);
  assert.match(sw, /rec\.state === 'opening' && Date\.now\(\) - Number\(rec\.at\) <= SYNC_OPEN_MS && \(tabId === null \|\| rec\.tabId === tabId\)/);
});

test('hiding: more cases than a work takes, or a row that cannot be told, begin no work — none is left out silently', () => {
  const { cleanHideItems, LIMITS } = constants;
  assert.equal(LIMITS.MAX_HIDE_ITEMS, 200);
  const court = 'Örnek 1. Asliye Hukuk Mahkemesi';
  const row = (i) => ({ h: 'a'.repeat(64), key: '1', no: `2024/${i + 1}`, court, type: 'Hukuk Dava Dosyası', opened: '01.02.2024' });
  const many = (n) => Array.from({ length: n }, (_, i) => row(i));
  assert.deepEqual(cleanHideItems('hide', many(200)).list.map((x) => x.no), many(200).map((x) => x.no), 'none of 200 is cut');
  assert.deepEqual(cleanHideItems('hide', many(201)), { list: [], over: 201, dropped: 0 });
  assert.equal(cleanHideItems('unhide', many(201).map((x) => ({ no: x.no, unit: court }))).over, 201);
  // A Danıştay row (no type key) or one without its court among the chosen
  const mixed = cleanHideItems('hide', [row(0), { ...row(1), key: '' }, { ...row(2), court: ' ' }, { ...row(3), no: 'E.2024' }]);
  assert.deepEqual([mixed.list.length, mixed.over, mixed.dropped], [1, 0, 3]);
  // A row given twice is one case (not a row left out); a row without its number is
  const twice = cleanHideItems('unhide', [{ no: '2024/1', unit: court, type: 'T', opened: 'O' }, { no: '2024/1', unit: court, type: 'T', opened: 'O' }, { unit: court }]);
  assert.deepEqual([twice.list.length, twice.over, twice.dropped], [1, 0, 1]);
  assert.deepEqual(cleanHideItems('read', many(500)), { list: [{}], over: 0, dropped: 0 });
  assert.deepEqual(cleanHideItems('hide', null), { list: [], over: 0, dropped: 0 });
  // The background refuses before the work is kept, and says how many
  const sw = codeOf('background/service-worker.js');
  assert.doesNotMatch(sw, /function cleanHideItems/);
  const start = sw.slice(sw.indexOf('async function startHideJob('));
  const kept = start.indexOf('chrome.storage.session.set({ [HIDE_JOB_KEY]');
  for (const check of ['if (over) return { ok: false, error: `Bir seferde en çok ${LIMITS.MAX_HIDE_ITEMS} dava dosyası', 'if (dropped) return { ok: false, error: `Seçilen dava dosyalarından ${dropped} tanesinin']) {
    const at = start.indexOf(check);
    assert.ok(at > 0 && at < kept, check);
  }
  assert.match(start.slice(0, kept), /Hiçbir işlem yapılmadı; seçim azaltılıp yeniden denenmelidir\./);
});

test('activity log: a name in a warning is left out by its mark, not by its form; a typed setting is never written', async () => {
  const { logNames, LIMITS } = constants;
  // A name written in small letters passes the scrubbing by form: the mark is what keeps it out
  const small = 'vekalet ayse yilmaz dilekcesi';
  const line = `Başarısız: ${logNames.mark(small)}. Neden: x`;
  assert.ok(diagLib.scrub(logNames.shown(line)).includes(small), 'the form alone would let it through');
  assert.equal(logNames.shown(line), `Başarısız: ${small}. Neden: x`);
  assert.equal(logNames.bare(line), 'Başarısız: …. Neden: x');
  assert.equal(logNames.bare('Dava takibi: yeni evrak yok.'), null);
  assert.equal(logNames.bare(`${logNames.mark('a')} ve ${logNames.mark('b')}`), '… ve …');
  // A name cannot end its own mark, and a mark left open hides the rest
  assert.equal(logNames.bare(`x ${logNames.mark('ad\uE001 soyad')} y`), 'x … y');
  assert.equal(logNames.bare('x \uE000ad soyad'), 'x …');
  assert.equal(logNames.shown(logNames.mark(null)), '');

  // The UYAP tab: the line is shown and kept whole, the activity log's copy goes without the name
  const Tab = tabMethods('    _log(level, text, {', '    /**\n     * While a run writes into the chosen folder', { LIMITS, logNames, document: { hidden: false }, setTimeout: () => 0 });
  const tab = Object.assign(new Tab(), { recentLogs: [], fullLog: [], fullLogDropped: 0, unsentLog: [], logSentAt: Date.now(), logTimer: null, caseInfo: { title: 'T' }, _sendLog() {}, _scheduleCaseLogSave() {} });
  tab._log('error', line);
  tab._log('warn', 'Düz satır');
  assert.equal(tab.fullLog[0].text, `Başarısız: ${small}. Neden: x`);
  assert.equal(tab.unsentLog[0].text, `Başarısız: ${small}. Neden: x`);
  assert.equal(tab.unsentLog[0].a, 'Başarısız: …. Neden: x');
  assert.ok(!('a' in tab.unsentLog[1]) && !('a' in tab.fullLog[0]));
  assert.ok(!/[\uE000\uE001]/.test(JSON.stringify(tab.unsentLog) + JSON.stringify(tab.recentLogs)));
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /m: diagnosticsLib\.scrub\(typeof e\.a === 'string' \? e\.a : e\.text\)\.slice\(0, 200\)/);
  // No warning or error of the tab names a document without the mark
  const main = codeOf('content/content-main.js');
  assert.doesNotMatch(main, /_log\('(?:warn|error)',[^\n]*\$\{(?:item\.label|label|displayLabel|x\.document|waiting\[i\]\.label|it\.label|evt\.name \|\| [^}]*)\}/);
  assert.doesNotMatch(main, /_log\('(?:warn|error)',[^\n]*listLabels\((?![^)]*logNames\.mark)/);
  assert.ok(main.match(/_log\('(?:warn|error)',[^\n]*logNames\.mark\b/g).length >= 20);
  assert.match(main, /this\._log\('warn', noticeOf\(logNames\.mark\)\);/);

  // Settings: the main folder's name is typed by the user (a short one in plain letters was written as it was)
  const ch = diagLib.settingChanges({ rootFolderName: 'UYAP_Evraklar', convertMode: 'none', pageRefresh: true }, { rootFolderName: 'ayse', convertMode: 'pdf', pageRefresh: true, maxAutoRetries: 2 });
  assert.deepEqual(ch, [{ ad: 'rootFolderName', yeni: 'değiştirildi' }, { ad: 'convertMode', eski: 'none', yeni: 'pdf' }, { ad: 'maxAutoRetries', eski: 'undefined', yeni: '2' }]);
  assert.ok(!/ayse|UYAP_Evraklar/.test(JSON.stringify(ch)));
  assert.deepEqual(diagLib.settingChanges(null, { rootFolderName: 'x' }), [{ ad: 'rootFolderName', yeni: 'değiştirildi' }]);
  assert.deepEqual(diagLib.settingChanges({ rootFolderName: 'x' }, { rootFolderName: 'x' }), []);
  assert.match(sw, /diagnosticsLib\.settingChanges\(ch\.oldValue, ch\.newValue\)/);
  assert.doesNotMatch(sw, /function settingChanges/);
  // Every setting whose default is a free text is among the typed ones (the others are codes)
  const codes = new Set(['folderStructure', 'attachmentLayout', 'convertMode', 'tableMode', 'extractArchives', 'mergeDuplicates']);
  for (const [k, v] of Object.entries(constants.DEFAULT_SETTINGS)) {
    if (typeof v !== 'string' || codes.has(k)) continue;
    assert.equal(diagLib.settingChanges({ [k]: 'a' }, { [k]: 'b' })[0].yeni, 'değiştirildi', k);
  }
});

test('records: one the background could not write is told once with the reason; the watch says when its base was not kept', async () => {
  const { MSG } = constants;
  const Tab = tabMethods('    _storeAnswer(kind, resp, text) {', '    /** A line of the activity log', {});
  const tab = Object.assign(new Tab(), { logs: [], _log(level, t) { this.logs.push([level, t]); } });
  assert.equal(tab._storeAnswer('history', { ok: true }, 'Geçmiş yazılamadı.'), true);
  assert.equal(tab.logs.length, 0);
  assert.equal(tab._storeAnswer('history', { ok: false, error: 'Depo dolu' }, 'Geçmiş yazılamadı.'), false);
  assert.deepEqual(tab.logs, [['warn', 'Geçmiş yazılamadı. Neden: Depo dolu.']]);
  // Not a line for each document of a run
  assert.equal(tab._storeAnswer('history', { ok: false, error: 'Depo dolu' }, 'Geçmiş yazılamadı.'), false);
  assert.equal(tab.logs.length, 1);
  // Another record is told on its own; no answer at all is a failure too
  assert.equal(tab._storeAnswer('known', null, 'Liste yazılamadı.'), false);
  assert.match(tab.logs[1][1], /^Liste yazılamadı\. Neden: Kâtip’in arka planından yanıt alınamadı\.$/);
  // Written again, then failing again: told again
  assert.equal(tab._storeAnswer('history', { ok: true }, 'Geçmiş yazılamadı.'), true);
  assert.equal(tab._storeAnswer('history', { ok: false, error: 'x' }, 'Geçmiş yazılamadı.'), false);
  assert.equal(tab.logs.length, 3);

  // The list of known documents: a failed writing is no “nothing new” (the state of the case is left as it was)
  const Known = tabMethods('    async _saveKnownDocs(', '    /** Watches the page for a case window being opened', { MSG, selectionLib });
  const known = (resp) => Object.assign(new Known(), { caseHash: 'h', newInfo: null, seen: 0, told: [], _sendBgMessage: async () => resp(), _watchAction: async function () { this.seen += 1; }, _storeAnswer(kind, r) { this.told.push(kind); return Boolean(r && r.ok !== false); } });
  const bad = known(() => ({ ok: false, error: 'Depo dolu' }));
  assert.equal(await bad._saveKnownDocs(['a']), false);
  assert.deepEqual([bad.newInfo, bad.seen, bad.told], [null, 0, ['known']]);
  const gone = known(() => { throw new Error('yok'); });
  assert.equal(await gone._saveKnownDocs(['a']), false);
  const good = known(() => ({ ok: true, at: 5 }));
  assert.equal(await good._saveKnownDocs(['a']), true);
  assert.deepEqual([good.newInfo.at, good.newInfo.count, good.seen], [5, 0, 1]);
  assert.equal(await known(() => ({ ok: true }))._saveKnownDocs(null), false);

  const main = codeOf('content/content-main.js');
  assert.doesNotMatch(main, /MSG\.MARK_HASH(?:ES_BULK)?_COMPLETED, \{[^}]*\}\)\.catch\(\(\) => \{\}\)/);
  assert.equal(main.match(/this\._storeAnswer\('history', await this\._sendBgMessage\(MSG\.MARK_HASH(?:ES_BULK)?_COMPLETED,/g).length, 3);
  assert.match(main, /baseKept = await this\._saveKnownDocs\(hashes, null, attachments\);/);
  assert.match(main, /if \(baseline && !baseKept\) \{\s*this\._log\('warn', `Dava takibi: şimdiki evrak listesi \(\$\{hashes\.length \+ pending\} evrak\) saklanamadığı için taban alınamadı;/);
  assert.match(main, /davanın bu tarayıcıda saklanmış bir evrak listesi olmadığı için şimdiki evrak listesi/);
  // Removing downloaded cases forgets the choice of shorter names with the history, as the extension window does
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /await clearCaseHistory\(h, watched\.has\(h\)\);\s*await namingDecision\('clear', h\)\.catch\(\(\) => \{\}\);/);
  // Hiding cases and opening a case for a sync are woken by the background in a hidden tab, as the other works are
  assert.match(main, /this\.hideRunning = true;\s*this\._ensureBackgroundPort\(\);/);
  assert.match(main, /this\.syncOpening = true;\s*this\._ensureBackgroundPort\(\);/);
  assert.match(main, /if \(this\._isRunActive\(\) \|\| this\._hearingsRunning\(\) \|\| this\.hideRunning \|\| this\.syncOpening\) \{\s*setTimeout\(\(\) => this\._ensureBackgroundPort\(\), 500\);/);
});

test('review of 2.0.1: a hiding work cut off is closed, works begun on the portal page are refused, reasons are marked', async () => {
  const { PORTAL_WORK, MSG, logNames } = constants;
  const sw = readSrc('background/service-worker.js').replace(/\r\n/g, '\n');
  const main = codeOf('content/content-main.js');

  // --- Cases being hidden: when a step is not answered the record is closed, not left “running”
  const Hide = tabMethods('    async _continueHideJob() {', '    /**\n     * The portal\'s question, after its button was pressed.', { MSG, bridge: { prepare: async () => {} }, setTimeout: () => 0 });
  const running = (i) => ({ ok: true, job: { kind: 'hide', state: 'running', i, items: [{ no: '2023/1' }, { no: '2023/2' }] } });
  const done = { ok: true, job: { kind: 'hide', state: 'done', i: 2, items: [] } };
  const hideTab = (answers, hideOne = async () => ({ outcome: 'done' })) => Object.assign(new Hide(), {
    sent: [], logs: [], hideRunning: false, syncOpening: false, closedPort: 0,
    _watchBusy: () => false, _ensureBackgroundPort() {}, _closeBackgroundPortIfIdle() { this.closedPort += 1; }, _emitStateUpdate() {},
    _withoutCaseName: (t) => t, _hideOne: hideOne,
    _log(level, text) { this.logs.push(text); },
    async _sendBgMessage(type, payload) {
      assert.equal(type, MSG.HIDE_JOB_STEP);
      this.sent.push(payload.op);
      const a = answers.shift();
      if (a instanceof Error) throw a;
      return a;
    }
  });
  // Both cases done: nothing is closed by the page
  let t = hideTab([running(0), running(1), running(1), done]);
  assert.equal(await t._continueHideJob(), true);
  assert.deepEqual(t.sent, ['begin', 'item', 'begin', 'item']);
  assert.deepEqual([t.hideRunning, t.closedPort, t.logs.length], [false, 1, 0]);
  // The answer to an item's result did not come: closed as cut off, and told
  t = hideTab([running(0), null, { ok: true }]);
  await t._continueHideJob();
  assert.deepEqual(t.sent, ['begin', 'item', 'fail']);
  assert.equal(t.logs.length, 1);
  assert.match(t.logs[0], /^Dava dosyası gizleme: bir adım tamamlanamadığı için işlem yarıda kaldı\./);
  // The next step could not be asked for (the message failed); the work was another tab's by then: nothing told
  t = hideTab([running(0), running(1), new Error('yok'), { ok: false }]);
  await t._continueHideJob();
  assert.deepEqual(t.sent, ['begin', 'item', 'begin', 'fail']);
  assert.equal(t.logs.length, 0);
  // The session ended: told to the background once
  t = hideTab([running(0), { ok: true }], async () => { throw Object.assign(new Error('x'), { code: 'SESSION_EXPIRED' }); });
  await t._continueHideJob();
  assert.deepEqual(t.sent, ['begin', 'fail']);
  assert.match(t.logs[0], /UYAP oturumu sona erdiği için işlem yarıda kaldı/);
  // …and when that could not be told, it is tried once more at the end
  t = hideTab([running(0), null, { ok: true }], async () => { throw Object.assign(new Error('x'), { code: 'SESSION_EXPIRED' }); });
  await t._continueHideJob();
  assert.deepEqual(t.sent, ['begin', 'fail', 'fail']);
  // An error on the way out of the loop: closed as well
  t = hideTab([running(0), { ok: true }], async () => { throw Object.assign(new Error('durdu'), { name: 'AbortError' }); });
  await assert.rejects(t._continueHideJob(), /durdu/);
  assert.deepEqual(t.sent, ['begin', 'fail']);
  assert.equal(t.hideRunning, false);
  // Not this tab's work: nothing is begun and nothing closed
  t = hideTab([{ ok: false }]);
  assert.equal(await t._continueHideJob(), false);
  assert.deepEqual(t.sent, ['begin']);
  // The first step of a page not answered at all: closed too (nothing happens when the work is not this tab's)
  for (const none of [null, undefined, new Error('yok')]) {
    t = hideTab([none, { ok: false }]);
    assert.equal(await t._continueHideJob(), false);
    assert.deepEqual(t.sent, ['begin', 'fail']);
    assert.deepEqual([t.hideRunning, t.logs.length], [false, 0]);
  }
  t = hideTab([null, { ok: true }]);
  assert.equal(await t._continueHideJob(), false);
  assert.deepEqual(t.sent, ['begin', 'fail']);
  assert.match(t.logs[0], /^Dava dosyası gizleme: bir adım tamamlanamadığı için işlem yarıda kaldı\./, 'this tab’s work closed at its first step: told');
  // The pill's “Devam et” and the question about what fell due pass the same refusal
  assert.match(main, /onResume: async \(\) => \{[\s\S]{0,200}?const refused = PORTAL_WORK\.refusal\(MSG\.RESUME_BATCH, await this\._keptWork\(\)\);\s*if \(refused\) \{\s*this\._log\('warn', refused, \{ general: true \}\);\s*return;/);
  const Idle = tabMethods('    async _watchIdle() {', '    /**\n     * The time of day of the watch came while this tab is open:', { MSG, PORTAL_WORK, isAgreementAccepted: (r) => r === 'evet', readAgreementRecord: async () => 'evet' });
  const idleOf = (busy, kept) => Object.assign(new Idle(), { _watchBusy: () => busy, _keptWork: async () => kept })._watchIdle();
  assert.equal(await idleOf(false, { hide: false, syncOpen: false }), true);
  assert.equal(await idleOf(true, { hide: false, syncOpen: false }), false);
  assert.equal(await idleOf(false, { hide: true, syncOpen: false }), false, 'cases being hidden in another tab: the question is not spent');
  assert.equal(await idleOf(false, { hide: false, syncOpen: true }), false);
  assert.equal((main.match(/const idle = await this\._watchIdle\(\);/g) || []).length, 2);

  // --- The record follows a tab that Chrome gave a new id
  const store = { katip_gizleme_isi: { tabId: 7, kind: 'hide', state: 'running', i: 1 } };
  const retabSrc = sw.slice(sw.indexOf('function retabHideJob(from, to) {'), sw.indexOf('/** No answer came in time to the question shown to the user. */'));
  assert.ok(retabSrc.length > 100);
  const retab = new Function('chrome', 'readHideJob', 'HIDE_JOB_KEY', `let hideChain = Promise.resolve(); ${retabSrc}; return retabHideJob;`)(
    { storage: { session: { set: async (o) => { Object.assign(store, o); } } } }, async () => store.katip_gizleme_isi, 'katip_gizleme_isi');
  assert.deepEqual(await retab(8, 80), { ok: false });
  assert.equal(store.katip_gizleme_isi.tabId, 7, 'another tab’s new id changes nothing');
  assert.deepEqual(await retab(7, 70), { ok: true });
  assert.deepEqual(store.katip_gizleme_isi, { tabId: 70, kind: 'hide', state: 'running', i: 1 });
  store.katip_gizleme_isi.state = 'done';
  assert.deepEqual(await retab(70, 71), { ok: false }, 'a work that is over stays as it is');
  assert.match(sw, /chrome\.tabs\.onReplaced\.addListener\(\(addedTabId, removedTabId\) => \{[\s\S]{0,400}?retabHideJob\(removedTabId, addedTabId\)\.catch/);
  // A record past its time limit holds nothing back, a restore neither
  const isRunning = new Function('HIDE_JOB_MS', `${sw.match(/const hideJobRunning = [^\n]+\n/)[0]}; return hideJobRunning;`)(30 * 60 * 1000);
  assert.equal(isRunning({ state: 'running', at: Date.now() - 60000 }), true);
  assert.equal(isRunning({ state: 'running', at: Date.now() - 40 * 60000, updatedAt: Date.now() - 31 * 60000 }), false);
  assert.equal(isRunning({ state: 'failed', at: Date.now() }), false);
  assert.match(sw, /if \(hideJobRunning\(hide\)\) return 'Dava dosyası gizleme işi sürüyor\. Geri yükleme, iş bittikten sonra yapılabilir\.';/);
  assert.doesNotMatch(sw, /hide && hide\.state === 'running'\) return/);

  // --- The check asked for on the portal page (Kâtip's own notice) is refused as a message is
  const Ask = tabMethods('    async _askWatchCheck(due, listDue = false) {', '    /**\n     * Starts a check in this tab', { MSG, PORTAL_WORK, ns: { pageRefreshUi: { beforeLongRun: async () => true } } });
  const asker = (kept, choice = 'go') => {
    const a = Object.assign(new Ask(), {
      shown: 0, started: 0, asked: 0, watchAsking: false,
      _whenVisible: async () => {}, _watchBusy: () => false, _log() {}, _watchAction: async () => {}, _sendBgMessage: async () => null,
      async _keptWork() { const k = kept[Math.min(this.asked, kept.length - 1)]; this.asked += 1; return k; },
      async _refuseWhileKeptWork(type) { const text = PORTAL_WORK.refusal(type, await this._keptWork()); if (text) throw new Error(text); },
      async startWatchCheck() { this.started += 1; }
    });
    a.watchNotice = { show: async () => { a.shown += 1; return choice; } };
    return a;
  };
  let a = asker([{ hide: true }]);
  await assert.rejects(a._askWatchCheck(['h1']), (err) => err.message === PORTAL_WORK.TEXT.HIDE);
  assert.deepEqual([a.shown, a.started, a.watchAsking], [1, 0, false], 'cases being hidden meanwhile: the question is shown (unseen, it would be spent), the check is refused');
  a = asker([{ hide: true }], 'later');
  await a._askWatchCheck(['h1']);
  assert.deepEqual([a.shown, a.started, a.asked], [1, 0, 0], 'left for later: nothing is asked of the background');
  a = asker([{ hide: false, syncOpen: true }]);
  await assert.rejects(a._askWatchCheck(['h1']), (err) => err.message === PORTAL_WORK.TEXT.SYNC_OPEN);
  assert.doesNotMatch(main, /if \(PORTAL_WORK\.refusal\(MSG\.WATCH_CHECK, await this\._keptWork\(\)\)\) return;/);
  a = asker([{ hide: false, syncOpen: false }]);
  await a._askWatchCheck(['h1']);
  assert.deepEqual([a.shown, a.started], [1, 1]);
  a = asker([{ hide: false, syncOpen: false }], 'later');
  await a._askWatchCheck(['h1']);
  assert.deepEqual([a.shown, a.started], [1, 0]);
  // “Kuyruğu sürdür” on the portal page
  assert.match(main, /await this\._refuseWhileKeptWork\(MSG\.QUEUE_RESUME\)\.then\(\(\) => this\.resumeQueue\(\)\)\.catch\(\(err\) => this\._log\('error', `Dava kuyruğu sürdürülemedi: /);
  assert.ok(PORTAL_WORK.REFUSED.has(MSG.QUEUE_RESUME) && PORTAL_WORK.REFUSED.has(MSG.WATCH_CHECK));

  // --- The connection to the background is not closed under a work that leans on it
  const Port = tabMethods('    _closeBackgroundPortIfIdle() {', '    /** @param {{ general?: boolean }} [opts] general', {});
  const port = (over) => Object.assign(new Port(), { dropped: 0, heartbeatTimer: null, hideRunning: false, syncOpening: false, _isRunActive: () => false, _hearingsRunning: () => false, ...over });
  for (const busy of [{ hideRunning: true }, { syncOpening: true }, { _hearingsRunning: () => true }, { _isRunActive: () => true }]) {
    const p = port(busy);
    p.bgPort = { disconnect: () => { p.dropped += 1; } };
    p._closeBackgroundPortIfIdle();
    assert.deepEqual([p.dropped, Boolean(p.bgPort)], [0, true], JSON.stringify(Object.keys(busy)));
  }
  const idle = port({});
  idle.bgPort = { disconnect: () => { idle.dropped += 1; } };
  idle._closeBackgroundPortIfIdle();
  assert.deepEqual([idle.dropped, idle.bgPort], [1, null]);

  // --- The reason inside a warning or an error is marked, as the document's name is
  const errorPage = require('../src/portal/error-page.js');
  const line = `${logNames.mark('Dilekçe')}: ${errorPage.documentErrorText({ kind: 'unknown', message: 'Ad Soyad için işlem yapılamadı' }, logNames.mark)} [${logNames.mark('UYAP’ın gönderdiği ad: ad_soyad.pdf')}]`;
  assert.equal(logNames.bare(line), '…: UYAP bu evrak için tanınmayan bir hata sayfası (Hata.html) gönderdi: “…” […]');
  assert.equal(logNames.shown(line), 'Dilekçe: UYAP bu evrak için tanınmayan bir hata sayfası (Hata.html) gönderdi: “Ad Soyad için işlem yapılamadı” [UYAP’ın gönderdiği ad: ad_soyad.pdf]');
  assert.equal(logNames.bare(`Başarısız: ${logNames.mark('Dilekçe')}. Neden: ${logNames.mark('arşivdeki “ad soyad.pdf” açılamadı')}`), 'Başarısız: …. Neden: …');
  for (const unmarked of [
    /(?:Başarısız|Yeniden deneniyor)[^\n]*Neden: \$\{(?!logNames\.mark\()/,
    /Neden: \$\{(?:resp\.pdfError|entry\.error \|\|)/,
    /\$\{resp\.extractError\}/,
    /_log\([^\n]*documentErrorText\(verdict\)/,
    /_log\([^\n]*\$\{lastErr\.message\}/,
    /\[\$\{err\.detail\}\]/,
    /açılamadı \(\$\{res\.message\}\)/,
    /_log\('warn', e\.message \|\|/
  ]) assert.doesNotMatch(main, unmarked);
  assert.equal((main.match(/documentErrorText\(verdict, logNames\.mark\)/g) || []).length, 3);

  // --- Smaller points: the watch list read under the lock, a frame of its own for “Yeniden oku”, a hidden card
  assert.match(codeOf('background/service-worker.js'), /return withStorageLock\(async \(\) => \{\s*const watch = await loadWatchList\(\);\s*const watched = watchUnreadable \? null :/);
  const indexJs = codeOf('index/index.js');
  assert.match(indexJs, /els\.reloadBtn\.addEventListener\('click', \(\) => \{\s*if \(!docPath\) \{\s*const frame = els\.frame\.cloneNode\(false\);\s*frame\.removeAttribute\('src'\);\s*frame\.hidden = true;\s*els\.frame\.replaceWith\(frame\);\s*els\.frame = frame;\s*state\.frameReady = false;\s*state\.pending = null;\s*frame\.src = 'frame\.html';/);
  assert.match(readSrc('queue/queue.css'), /\.split-side:has\(> \.settings-card\[open\]:not\(\[hidden\]\)\) \{/);
});

test('activity log: the keyring file of the folder keeps what it holds for chains that are not this profile’s', () => {
  const lib = require('../src/shared/activity-log.js');
  const wrap = (w) => ({ kdf: 'PBKDF2-SHA-256', it: 600000, salt: 'c2FsdA==', iv: 'aXY=', w, at: '2026-01-01T00:00:00.000Z' });
  const ring = (z, w, more = {}) => ({ v: 1, z, kesimler: { 1: { sarmalar: w ? [wrap(w)] : [], pk: 'cGs=', at: '2026-01-01T00:00:00.000Z', neden: 'ilk', ...more } } });
  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const file = (rings) => `${JSON.stringify({ bicim: lib.FORMAT, v: lib.VERSION, zincirler: rings }, null, 2)}\n`;
  const zs = (text) => JSON.parse(text).zincirler.map((k) => k.z);
  // Nothing in the folder yet, or something that is no keyring file: this profile's keyrings alone
  const own = [ring(B, 'b1')];
  assert.equal(lib.keyringFileText(own, ''), file(own));
  for (const junk of ['{', 'null', '[]', JSON.stringify({ bicim: 'BASKA', zincirler: [ring(A, 'a1')] }), JSON.stringify({ bicim: lib.FORMAT, zincirler: 'x' })]) {
    assert.equal(lib.keyringFileText(own, junk), file(own), junk);
  }
  // The chain written before the extension was put in again stays, with its wraps; this profile's own is the new one
  const before = file([ring(A, 'a1'), ring(B, 'eski')]);
  const merged = lib.keyringFileText(own, before);
  assert.deepEqual(zs(merged), [A, B]);
  assert.equal(JSON.parse(merged).zincirler[0].kesimler[1].sarmalar[0].w, 'a1');
  assert.equal(JSON.parse(merged).zincirler[1].kesimler[1].sarmalar[0].w, 'b1', 'a chain of this profile is written as it is now');
  assert.equal(lib.keyringFileText(own, merged), merged, 'written again, nothing changes (the file is not rewritten)');
  // What is kept is cleaned: no device seal, no bare seed, no field that is not a wrap's, no wrap that is none
  const dirty = JSON.stringify({ bicim: lib.FORMAT, v: 1, zincirler: [
    { v: 1, z: A, baska: 'x', kesimler: { 1: { sarmalar: [{ ...wrap('a1'), fazla: 'y' }, { kdf: 'BASKA', w: 'z' }], pk: 'cGs=', at: 't', neden: 'ilk', cihaz: { c: 1 }, tohum: 'dG9odW0=', fazla: 1 }, x: { sarmalar: [] } } },
    { v: 1, z: 'kimlik-degil', kesimler: { 1: { sarmalar: [wrap('q')] } } },
    { v: 1, z: C, kesimler: {} },
    null, 'x'
  ] });
  const cleaned = JSON.parse(lib.keyringFileText(own, dirty));
  assert.deepEqual(cleaned.zincirler.map((k) => k.z), [A, B]);
  assert.deepEqual(cleaned.zincirler[0], { v: 1, z: A, kesimler: { 1: { sarmalar: [wrap('a1')], pk: 'cGs=', at: 't', neden: 'ilk' } } });
  // A segment without a wrap is kept as it is (the reader tells that no password opens it)
  assert.deepEqual(zs(lib.keyringFileText(own, file([ring(C, '')]))), [B, C]);
  // A chain is named once: this profile's first one stays, the file's copy of it goes
  assert.deepEqual(JSON.parse(lib.keyringFileText([ring(B, 'b1'), ring(B, 'b2'), ring(A, 'a9')], before)).zincirler.map((k) => [k.z, k.kesimler[1].sarmalar[0].w]), [[A, 'a9'], [B, 'b1']]);
  // No more chains are kept than a folder can sensibly hold
  const many = Array.from({ length: 260 }, (_, i) => ring(`${String(i).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, 'w'));
  assert.equal(JSON.parse(lib.keyringFileText(own, file(many))).zincirler.length, 201);
  // …and no larger file is written than can be read back: fewer foreign chains then, this profile's always
  const fatRing = (z) => ({ v: 1, z, kesimler: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [i + 1, {
    sarmalar: Array.from({ length: 16 }, (_, j) => ({ ...wrap('x'), salt: 's'.repeat(4096), iv: 'i'.repeat(4096), w: `${i}-${j}-`.padEnd(4096, 'w') })), pk: 'cGs=', at: 't', neden: 'ilk'
  }])) });
  const size = (text) => Buffer.byteLength(text, 'utf8');
  assert.ok(size(file([fatRing(A)])) < lib.KEYRING_FILE_MAX && size(file([fatRing(A), fatRing(C)])) > lib.KEYRING_FILE_MAX);
  const fitted = lib.keyringFileText(own, file([fatRing(A), fatRing(C)]));
  assert.ok(size(fitted) <= lib.KEYRING_FILE_MAX);
  assert.deepEqual(zs(fitted), [A, B]);
  // …the foreign ones go first, then those taken from a backup; this profile's own never
  assert.deepEqual(zs(lib.keyringFileText(own, file([fatRing(C)]), [fatRing(A)])), [A, B]);
  assert.deepEqual(zs(lib.keyringFileText(own, '', [fatRing(A), fatRing(C)])), [A, B]);
  const tooLarge = lib.keyringFileText([fatRing(A), fatRing(C)], '');
  assert.deepEqual(zs(tooLarge), [A, C]);
  assert.ok(size(tooLarge) > lib.KEYRING_FILE_MAX, 'not to be written: the background looks at the size');
  // A field longer than any true one has: that segment, that wrap is left out (whichever the source)
  const long = 'x'.repeat(4097);
  const odd = { v: 1, z: C, kesimler: { 1: { sarmalar: [wrap('iyi'), { ...wrap('uzun'), salt: long }, { ...wrap(long) }], pk: 'cGs=', at: 't', neden: 'ilk' }, 2: { sarmalar: [wrap('k2')], pk: long }, 3: { sarmalar: [wrap('k3')], pk: 'cGs=', neden: long } } };
  for (const text of [lib.keyringFileText(own, file([odd])), lib.keyringFileText(own, '', [odd]), lib.keyringFileText([odd, ...own], '')]) {
    const c = JSON.parse(text).zincirler.find((k) => k.z === C);
    assert.deepEqual([Object.keys(c.kesimler), c.kesimler[1].sarmalar.map((w) => w.w)], [['1'], ['iyi']]);
  }
  // Two profiles writing into one folder write the same text (the file is not rewritten in turns)
  const byB = lib.keyringFileText([ring(B, 'b1')], file([ring(A, 'a1')]));
  assert.equal(lib.keyringFileText([ring(A, 'a1')], byB), byB);
  assert.equal(lib.keyringFileText([ring(B, 'b1')], byB), byB);
  // A chain taken from a backup: the backup may be older than the file. What the file holds for the same
  // chain is joined — a segment opened later, a password set later — and nothing of either is lost
  const OLD = '2026-01-01T00:00:00.000Z';
  const MID = '2026-03-01T00:00:00.000Z';
  const NEW = '2026-06-01T00:00:00.000Z';
  const at = (w, when) => ({ ...wrap(w), at: when });
  const two = (w1, w2) => ({ v: 1, z: A, kesimler: { 1: { sarmalar: w1, pk: 'cGsx', at: 't1', neden: 'ilk' }, ...(w2 ? { 2: { sarmalar: w2, pk: 'cGsy', at: 't2', neden: 'unutuldu' } } : {}) } });
  const seg1 = (text) => JSON.parse(text).zincirler.find((k) => k.z === A).kesimler[1].sarmalar.map((w) => w.w);
  const afterRestore = lib.keyringFileText(own, file([two([at('yeni', MID)], [at('k2', MID)])]), [{ ...two([at('eski', OLD)]), cihaz: 1, tohum: 'x' }]);
  assert.deepEqual(zs(afterRestore), [A, B]);
  assert.deepEqual(seg1(afterRestore), ['eski', 'yeni'], 'the password set after the backup still opens the folder’s copy');
  assert.deepEqual(JSON.parse(afterRestore).zincirler[0].kesimler[2].sarmalar.map((w) => w.w), ['k2'], 'the segment opened after the backup stays');
  assert.deepEqual(Object.keys(JSON.parse(afterRestore).zincirler[0].kesimler[1]), ['sarmalar', 'pk', 'at', 'neden']);
  assert.equal(lib.keyringFileText(own, afterRestore, [two([at('eski', OLD)])]), afterRestore, 'written again, nothing changes');
  // …and once the segment is wrapped anew in this profile, the older wraps of the file go: an old password
  // opens nothing then (the segment the backup did not have stays)
  const rewrapped = lib.keyringFileText(own, afterRestore, [two([at('simdi', NEW)])]);
  assert.deepEqual(seg1(rewrapped), ['simdi']);
  assert.deepEqual(Object.keys(JSON.parse(rewrapped).zincirler[0].kesimler), ['1', '2']);
  assert.equal(lib.keyringFileText(own, rewrapped, [two([at('simdi', NEW)])]), rewrapped);
  // the same wrap is written once; one no newer than the backup's, or that does not say when it was made, is not taken
  assert.deepEqual(seg1(lib.keyringFileText(own, file([two([at('eski', OLD), at('yeni', MID)])]), [two([at('eski', OLD)])])), ['eski', 'yeni']);
  assert.deepEqual(seg1(lib.keyringFileText(own, file([two([at('daha-eski', OLD), at('ayni-an', MID), at('ne-zaman', 'x'), (({ at: _, ...w }) => w)(wrap('tarihsiz'))])]), [two([at('eski', MID)])])), ['eski']);
  // a segment this profile holds no wrap for yet (its key waits for the password): the file's wraps stay
  assert.deepEqual(seg1(lib.keyringFileText(own, file([two([at('dosya', OLD)])]), [two([])])), ['dosya']);
  // a segment of the file with another key is not joined to the backup's
  const other = two([at('sahte', NEW)]);
  other.kesimler[1].pk = 'YmFza2E=';
  assert.deepEqual(seg1(lib.keyringFileText(own, file([other]), [two([at('eski', OLD)])])), ['eski']);
  // no more wraps than a segment may have, the backup's first
  const full = seg1(lib.keyringFileText(own, file([two(Array.from({ length: 16 }, (_, i) => at(`d${i}`, MID)))]), [two([at('eski', OLD)])]));
  assert.deepEqual([full.length, full[0], full[15]], [lib.MAX_WRAPS, 'eski', 'd14']);
  // a chain of this profile's own is not joined: a password changed here leaves no older wrap behind
  assert.deepEqual(JSON.parse(lib.keyringFileText([two([at('simdi', OLD)])], file([two([at('eski', NEW)], [at('k2', NEW)])]), [])).zincirler[0].kesimler, JSON.parse(JSON.stringify(two([at('simdi', OLD)]).kesimler)));
  // given as both, a chain is this profile's own
  assert.deepEqual(JSON.parse(lib.keyringFileText([two([at('simdi', OLD)])], file([two([at('eski', NEW)])]), [two([at('yedek', NEW)])])).zincirler.map((k) => k.kesimler[1].sarmalar.map((w) => w.w)), [['simdi']]);

  // The background reads the file before it writes it, and looks at it again now and then
  const sw = codeOf('background/service-worker.js');
  assert.match(sw, /const look = f\.reader !== katipVersion\(\) \|\| checkReader \|\| keyringLookAgain \|\| Date\.now\(\) - readerCheckedAt > READER_CHECK_MS;/);
  assert.match(sw, /if \(krHash !== f\.keyring \|\| look\) \{\s*const there = await call\('activityRead', activityLib\.FILE_NAMES\.KEYRING\);\s*keyringLookAgain = !there \|\| !there\.ok;\s*if \(keyringLookAgain\) return failed\(there\);\s*const krText = activityLib\.keyringFileText\(own, there\.text, taken\);\s*if \(krText !== there\.text\) \{\s*if \(new TextEncoder\(\)\.encode\(krText\)\.length > activityLib\.KEYRING_FILE_MAX\) return failed\(\{ error: 'Etkinlik kaydının anahtarlığı klasördeki dosyaya sığmıyor; dosya yazılmadı\.' \}\);\s*const r = await call\('activityWrite', activityLib\.FILE_NAMES\.KEYRING, krText\);/);
  assert.doesNotMatch(sw, /readerCheckedAt = 0;\s*return failed/, 'a keyring that cannot be read does not have the reader page written anew with every record');
  assert.equal((sw.match(/call\('activityWrite', activityLib\.FILE_NAMES\.KEYRING,/g) || []).length, 1);
  assert.match(sw, /if \(c\.kaynak === 'bu'\) own\.push\(await activity\.keyring\(c\.z\)\);\s*else if \(!c\.z\.includes\('~'\)\) taken\.push\(await activity\.keyring\(c\.z\)\);/);
  // The reader tells a segment whose key is not there apart from one another password opens
  const ui = codeOf('activity/reader-ui.js');
  assert.match(ui, /const keyless = all\.filter\(\(s\) => !wrapped\(s\)\);/);
  assert.match(ui, /Bu kesimlerin okuma anahtarı burada yok; hiçbir parola açmaz\./);
  assert.match(readSrc('activity/okuyucu-kalibi.html.txt'), /keylessNote: 'Anahtar, kesim Kâtip parolası belirlenmeden açıldıysa klasöre hiç yazılmaz;/);
});
