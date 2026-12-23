/**
 * The diagnostics file: what may help to find a fault, without personal data.
 *
 * Built by the service worker from what it knows (versions, permissions, settings, counts, states,
 * the portal places not found, the last error lines of this session's log), shown whole to the user
 * before it is saved or copied, and never sent by Kâtip. Error lines are scrubbed: the case title of
 * a line is left out, and in its text esas/karar numbers, 11-digit numbers, quoted or bracketed names,
 * names written without quotes (courts, documents, persons), file names and paths become "…".
 */
(function initKatipDiagnostics(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const MAX_LINES = 200;
  // GitHub's form for a private report (Security › Report a vulnerability)
  const REPORT_PATH = '/security/advisories/new';

  // A name written without quotes: two or more capitalised words in a row (“Örnek 2. Asliye Hukuk
  // Mahkemesi - Hukuk Dava Dosyası”, a document's or a person's name), or one with a date after it
  // (“Dilekçe 01/02/2024”). Kâtip's own messages capitalise only the first word of a sentence, so a
  // name is known by its form, whichever message it is in; what is left out too much is only a word.
  const WORD = "\\p{Lu}(?:[\\p{L}\\d]|['’](?=\\p{L}))*";
  const DATE = '\\d{1,2}[./]\\d{1,2}[./]\\d{4}';
  const JOIN = '(?:\\s+(?:-|–|&|ve|ile|\\d{1,4}\\.?|\\p{Lu}\\.))*\\s+';
  const NAME = new RegExp(`(?<![\\p{L}\\d_])(?:${WORD}(?:${JOIN}${WORD})+(?:\\s+${DATE})?|${WORD}\\s+${DATE})(?![\\p{L}\\d_])`, 'gu');
  const FILE = /[^\s"'“”’():;,…]+\.(?:pdf|udf|docx?|xlsx?|pptx?|tiff?|jpe?g|png|zip|rar|7z|eyp|html?|txt|csv|xml|rtf|p7[ms])(?![\p{L}\d])/giu;
  // Not personal: programs, units and file types (“Birleşik PDF”, “Bu Chrome”), and what Kâtip writes itself
  const PUBLIC_WORDS = new Set(['UYAP', 'Vatandaş', 'Portal', 'Kâtip', 'Chrome', 'Windows', 'Google', 'Drive', 'GitHub', 'PDF', 'UDF', 'ZIP', 'TIFF', 'HTML', 'CSV', 'Excel', 'KB', 'MB', 'GB']);
  const PUBLIC_FILES = new Set(['dizin.html', 'dizin.csv', 'butunluk-raporu.txt', 'taraflar.txt', 'dosya_ayrinti_bilgileri.txt', 'log.txt', 'Hata.html']);

  /** Whether a run of capitalised words may be a name: more than one word of it is not a public one. */
  function mayBeName(run) {
    if (new RegExp(`${DATE}$`).test(run)) return true;
    const words = run.match(new RegExp(WORD, 'gu')) || [];
    return words.filter((w) => !PUBLIC_WORDS.has(w.split(/['’]/)[0])).length > 1;
  }

  /** The text with what may name a person or a case replaced by "…". */
  function scrub(text) {
    return String(text === undefined || text === null ? '' : text)
      // Windows and other paths (a folder or file name may be a person's)
      .replace(/[A-Za-z]:\\[^\s"'”’)]*/g, '…')
      .replace(/(^|[\s(])\/[^\s"'”’)]+\/[^\s"'”’)]*/g, '$1…')
      // Quoted or bracketed names: “…”, "…", ‘…’, '…', «…», (…) and […] with letters
      .replace(/“[^”]*”|"[^"]*"|‘[^’]*’|«[^»]*»/g, '…')
      .replace(/'[^'\s][^']*'/g, '…')
      .replace(/\[[^\]]*\p{L}[^\]]*\]/gu, '…')
      // Esas/karar numbers: 2024/123, 2024-123, 2024123 (year + number), and 11-digit numbers
      .replace(/\b(19|20)\d{2}\s*[/-]\s*\d+\b/g, '…')
      .replace(/\b\d{11}\b/g, '…')
      .replace(/\b(19|20)\d{2}\d{1,7}\b/g, '…')
      // Any e-mail address
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '…')
      .replace(FILE, (m) => (PUBLIC_FILES.has(m) ? m : '…'))
      .replace(NAME, (m) => (mayBeName(m) ? '…' : m));
  }

  /** Whether a short label can be kept as it is (scrubbing leaves it unchanged). */
  function isPlainLabel(text, max = 40) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return Boolean(t) && t.length <= max && scrub(t) === t && !/\d{3,}/.test(t);
  }

  const line = (k, v) => `${k}: ${v === undefined || v === null || v === '' ? '—' : v}`;

  function section(title, rows) {
    return [`## ${title}`, ...rows, ''];
  }

  /** A value of a setting as it may be shown: numbers, booleans and codes; other text only as "dolu/boş". */
  function settingValue(v) {
    if (typeof v === 'boolean' || typeof v === 'number') return String(v);
    if (typeof v === 'string') return /^[A-Za-z0-9_.-]{0,30}$/.test(v) ? (v || 'boş') : 'dolu';
    if (Array.isArray(v)) return `liste (${v.length})`;
    if (v && typeof v === 'object') return `nesne (${Object.keys(v).length})`;
    return v === null ? 'yok' : typeof v;
  }

  // Settings whose value is a text the user typed (a folder's name may be a person's)
  const TYPED_SETTINGS = new Set(['rootFolderName']);

  /** What changed between two records of settings, for the activity log: names, codes and numbers only. */
  function settingChanges(before, after) {
    const out = [];
    const a = before && typeof before === 'object' ? before : {};
    const b = after && typeof after === 'object' ? after : {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
      if (TYPED_SETTINGS.has(k)) out.push({ ad: k.slice(0, 30), yeni: 'değiştirildi' });
      else out.push({ ad: k.slice(0, 30), eski: settingValue(a[k]), yeni: settingValue(b[k]) });
    }
    return out;
  }

  /**
   * The text of the file. info: { at, katip, agreement, chrome, platform, language, mlkem,
   * permissions: { required, optional }, settings: {}, counts: {}, storage: {}, backup: {}, folders: {},
   * activity: {}, portal: [text], errors: [{ ts, level, text }] }
   */
  function build(info) {
    const i = info || {};
    const out = [
      '# Kâtip tanılama dosyası',
      '',
      'Bu dosyada kişisel bilgi bulunmaması gerekir: dava başlıkları, evrak ve taraf adları, notlar, klasör adları yazılmaz; hata satırlarındaki numaralar ve adlar “…” ile değiştirilmiştir. Gönderilmeden önce içerik denetlenmelidir.',
      '',
      ...section('Sürümler', [
        line('Oluşturulma (UTC)', i.at ? new Date(i.at).toISOString() : ''),
        line('Kâtip', i.katip),
        line('Kabul edilen sözleşme sürümü', i.agreement),
        line('Chrome', i.chrome),
        line('İşletim sistemi', i.platform),
        line('Dil', i.language),
        line('ML-KEM (etkinlik kaydı şifrelemesi)', i.mlkem === true ? 'var' : i.mlkem === false ? 'yok' : '')
      ]),
      ...section('İzinler', [
        line('Verilen izinler', ((i.permissions && i.permissions.granted) || []).join(', ')),
        line('İsteğe bağlı izinlerden verilenler', ((i.permissions && i.permissions.optional) || []).join(', ') || 'yok')
      ]),
      ...section('Ayarlar', Object.entries(i.settings || {}).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => line(k, settingValue(v)))),
      ...section('Sayılar', Object.entries(i.counts || {}).map(([k, v]) => line(k, v))),
      ...section('Depolama', Object.entries(i.storage || {}).map(([k, v]) => line(k, v))),
      ...section('Otomatik yedek', Object.entries(i.backup || {}).map(([k, v]) => line(k, v))),
      ...section('Klasör izinleri', Object.entries(i.folders || {}).map(([k, v]) => line(k, v))),
      ...section('Etkinlik kaydı', Object.entries(i.activity || {}).map(([k, v]) => line(k, v))),
      ...section('Portal uyumsuzlukları', (i.portal || []).length ? (i.portal || []).map((t) => `- ${scrub(t)}`) : ['yok']),
      ...section(`Son hata ve uyarı satırları (en çok ${MAX_LINES}, bu oturumun işlem kaydından)`,
        (i.errors || []).length
          ? (i.errors || []).slice(-MAX_LINES).map((e) => `${e.ts ? new Date(e.ts).toISOString() : ''} [${e.level || ''}] ${scrub(e.text)}`)
          : ['yok'])
    ];
    return `${out.join('\n').trim()}\n`;
  }

  /** The file's name: katip-tanilama-YYYYMMDDHHmmss.txt (computer's time). */
  function fileName(now = Date.now()) {
    const d = new Date(now);
    const p = (x) => String(x).padStart(2, '0');
    return `katip-tanilama-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.txt`;
  }

  const exported = { MAX_LINES, REPORT_PATH, scrub, isPlainLabel, settingValue, settingChanges, build, fileName };

  ns.diagnostics = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
