/**
 * The files made of the list of cases (the watch page, “Dava listesi”): a spreadsheet (.xlsx,
 * xlsx-writer.js), CSV and text. The rows are those the page shows, in the order it shows them; what was
 * left out by its filters is told in the file, and so is a yargı türü whose list the portal cuts short.
 *
 * Pure; runs in Node as well as in an extension page.
 */
(function initKatipCaseListFiles(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const hl = ns.hearings || (typeof require === 'function' ? require('./hearings.js') : null);

  const FILE_NAME = /^dava-listesi-\d{8}\.(xlsx|csv|txt)$/;

  const pad = (n) => String(n).padStart(2, '0');
  /** The day of a time in this computer's time zone, "YYYY-MM-DD". */
  const dayOf = (ms) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  /** "01/02/2024 00:00" → "2024-02-01"; '' when it is no day. */
  const isoOf = (text) => {
    const m = /^\s*(\d{1,2})[./](\d{1,2})[./](\d{4})/.exec(String(text || ''));
    const day = m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : '';
    return hl.isDay(day) ? day : '';
  };
  const openedText = (r) => (isoOf(r.opened) ? hl.trDate(isoOf(r.opened)) : String(r.opened || ''));
  const statusText = (r) => r.status || 'bilinmiyor';

  /** Columns: [title, text of a row, width]. A row: { kind, court, no, type, opened, status, closed, role, last, watched }. */
  const COLUMNS = [
    ['Yargı Türü', (r) => r.kind, 16],
    ['Mahkeme / Daire', (r) => r.court],
    ['Esas No', (r) => r.no, 14],
    ['Dosya Türü', (r) => r.type],
    ['Açılış Tarihi', openedText, 14],
    ['Durum', statusText, 14],
    ['Rol', (r) => r.role],
    ['Son İndirme', (r) => (r.last ? hl.trDate(dayOf(r.last)) : ''), 14],
    ['Takip', (r) => (r.watched ? 'Takipte' : ''), 11]
  ];

  /**
   * The lines above the table. about: { total: rows in the list, times: when each yargı türü was read,
   * cut: the yargı türleri whose list the portal cuts short }
   */
  function headOf(rows, { total = rows.length, times = [], cut = [] } = {}) {
    const closed = rows.filter((r) => r.closed).length;
    const days = [...new Set(times.filter((t) => t > 0).map(dayOf))].sort();
    return [
      total > rows.length ? `Listedeki ${total} davadan ${rows.length} dava (süzülmüş; ${rows.length - closed} açık, ${closed} kapalı)` : `${rows.length} dava (${rows.length - closed} açık, ${closed} kapalı)`,
      days.length ? `Okuma tarihi: ${hl.trDate(days[0])}${days.length > 1 ? ` – ${hl.trDate(days[days.length - 1])}` : ''}` : '',
      'Kaynak: UYAP Vatandaş Portal, Dosya Sorgulama ve Danıştay Dosya Sorgulama',
      cut.length ? `Portal bir sorguda en çok 1.000 kayıt gönderdiği için eksik olabilir: ${cut.join(', ')}` : ''
    ].filter(Boolean);
  }

  function sheetOf(rows, about = {}) {
    const cell = (title, r, get) => {
      if (title === 'Açılış Tarihi' && isoOf(r.opened)) return { date: isoOf(r.opened) };
      if (title === 'Son İndirme' && r.last) return { date: dayOf(r.last) };
      return { text: String(get(r) || '') };
    };
    return {
      name: 'Dava listesi',
      title: 'Dava listesi',
      subtitle: headOf(rows, about).join('   ·   '),
      columns: COLUMNS.map(([title, , width]) => ({ title, width, align: title === 'Esas No' ? 'center' : undefined })),
      rows: rows.map((r, i) => ({ cells: COLUMNS.map(([title, get]) => cell(title, r, get)), band: i % 2 === 1, muted: Boolean(r.closed) }))
    };
  }

  /** CSV as Excel opens it in Turkish: ";" between cells, UTF-8 with its mark, CRLF. */
  function buildCsv(rows) {
    const lines = [COLUMNS.map(([title]) => title), ...rows.map((r) => COLUMNS.map(([, get]) => get(r)))];
    return `\uFEFF${lines.map((cells) => cells.map(hl.csvCell).join(';')).join('\r\n')}\r\n`;
  }

  /** A list to read: the cases under their yargı türü. */
  function buildTxt(rows, about = {}) {
    const out = ['Dava listesi', ...headOf(rows, about)];
    const kinds = [...new Set(rows.map((r) => r.kind))];
    for (const kind of kinds) {
      const of = rows.filter((r) => r.kind === kind);
      out.push('', `${kind} (${of.length})`);
      for (const r of of) {
        const more = [
          openedText(r) ? `açılış ${openedText(r)}` : '',
          `durum: ${statusText(r)}`,
          r.role ? `rol: ${r.role}` : '',
          r.last ? `son indirme ${hl.trDate(dayOf(r.last))}` : '',
          r.watched ? 'takipte' : ''
        ].filter(Boolean).join(', ');
        out.push(`  ${[r.no, r.court, r.type].filter(Boolean).join(' - ')} — ${more}`);
      }
    }
    return `${out.join('\r\n')}\r\n`;
  }

  /** "dava-listesi-20261224": the day the list was last read. */
  const fileBaseName = (at) => `dava-listesi-${dayOf(at).replace(/-/g, '')}`;

  const exported = { FILE_NAME, sheetOf, buildCsv, buildTxt, fileBaseName };
  ns.caseListFiles = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
