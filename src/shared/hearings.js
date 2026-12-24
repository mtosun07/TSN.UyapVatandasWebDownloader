/**
 * Hearings (Duruşma Sorgulama): the period asked for, cut into the pieces one query of the portal
 * may cover; the hearings read, made one list; and the files made of them: a calendar (.ics), a
 * spreadsheet (.xlsx, xlsx-writer.js), CSV and text.
 *
 * Days are written "YYYY-MM-DD" and are days of Turkey. Of the hearings only the last finished reading is
 * stored: by the background, sealed (cleanKept), until the user deletes it or reads them again.
 *
 * Pure; runs in Node as well as in an extension page.
 */
(function initKatipHearings(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const DAY_MS = 86400000;
  // No case of UYAP older than 2005 has been seen; earlier days are not asked for.
  const EARLIEST_DAY = '2000-01-01';
  // The end of a period is at most this many years after today; the shortest period ahead is one day.
  const MAX_AHEAD_YEARS = 2;
  const MIN_AHEAD_DAYS = 1;
  // Wait between two queries, so that the portal is not asked one thing right after another (portal
  // load principle, CONTRIBUTING.md: not to be shortened)
  const QUERY_PAUSE_MS = 1500;
  // A query and the reading of its list, as seen on the portal (for the estimate only)
  const QUERY_SECONDS = 4;
  // A hearing's end is not given by the portal
  const EVENT_MINUTES = 60;
  const RESULT_GIVEN = 'günü verildi';
  const FORMATS = Object.freeze(['ics', 'xlsx', 'csv', 'txt']);
  const UNITS = Object.freeze(['day', 'week', 'month', 'year']);
  const DEFAULT_PREFS = Object.freeze({
    aheadAmount: 1,
    aheadUnit: 'year',
    formats: Object.freeze(['ics', 'xlsx']),
    reminder: true
  });
  const WEEKDAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

  // ---------------------------------------------------------------------------
  // Days
  // ---------------------------------------------------------------------------

  const pad = (n, w = 2) => String(n).padStart(w, '0');

  function isDay(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
    if (!m) return false;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
  }

  const dayMs = (day) => Date.parse(`${day}T00:00:00Z`);
  function dayOf(ms) {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  function addDays(day, n) {
    return dayOf(dayMs(day) + n * DAY_MS);
  }

  /** The same day n months later; the last day of the month when it has no such day. */
  function addMonths(day, n) {
    const [y, m, d] = day.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1 + n, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    return dayOf(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last)));
  }

  /** Days from … to, both counted. */
  function daysBetween(from, to) {
    return Math.round((dayMs(to) - dayMs(from)) / DAY_MS) + 1;
  }

  /**
   * UTC milliseconds of a time of day in Turkey (Europe/Istanbul; summer time until 2016 included).
   * Without the time zone data of the browser, UTC+3 is used.
   */
  function turkeyTimeToUtc(y, mo, d, h = 0, mi = 0) {
    const wall = Date.UTC(y, mo - 1, d, h, mi);
    let offset = 3 * 3600000;
    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Europe/Istanbul', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'
      });
      const at = (ms) => {
        const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
        return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - ms;
      };
      offset = at(wall - offset);
      offset = at(wall - offset);
    } catch {
      // UTC+3
    }
    return wall - offset;
  }

  /** Today in Turkey. */
  function today(now = Date.now()) {
    let p = null;
    try {
      p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Istanbul', year: 'numeric', month: 'numeric', day: 'numeric' })
        .formatToParts(new Date(now)).map((x) => [x.type, x.value]));
    } catch {
      p = null;
    }
    return p ? `${p.year}-${pad(p.month)}-${pad(p.day)}` : dayOf(now + 3 * 3600000);
  }

  /** "2027-01-15" → "15.01.2027". */
  function trDate(day) {
    const [y, m, d] = String(day || '').split('-');
    return d ? `${d}.${m}.${y}` : '';
  }

  /** "2027-01-15" → "20270115", the way days are written in file names. */
  const compactDay = (day) => String(day || '').replace(/-/g, '');

  function weekdayOf(day) {
    return WEEKDAYS[new Date(dayMs(day)).getUTCDay()];
  }

  // ---------------------------------------------------------------------------
  // The period asked for
  // ---------------------------------------------------------------------------

  /** The latest day a period may end on. */
  function latestDay(now = Date.now()) {
    return addMonths(today(now), MAX_AHEAD_YEARS * 12);
  }

  /** The end of "the next n days / weeks / months / years", within the limits. */
  function aheadEnd(amount, unit, now = Date.now()) {
    const start = today(now);
    const n = Math.max(1, Math.floor(Number(amount) || 1));
    let end;
    if (unit === 'year') end = addMonths(start, 12 * n);
    else if (unit === 'month') end = addMonths(start, n);
    else if (unit === 'week') end = addDays(start, 7 * n);
    else end = addDays(start, n);
    const max = latestDay(now);
    const min = addDays(start, MIN_AHEAD_DAYS);
    return end > max ? max : end < min ? min : end;
  }

  /**
   * Whether a period may be asked for: { ok, error }. from … to, both counted, "YYYY-MM-DD".
   */
  function checkPeriod(from, to, now = Date.now()) {
    if (!isDay(from) || !isDay(to)) return { ok: false, error: 'Başlangıç ve bitiş tarihi geçerli bir gün olmalıdır.' };
    if (from > to) return { ok: false, error: 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' };
    if (from < EARLIEST_DAY) return { ok: false, error: `Başlangıç tarihi en erken ${trDate(EARLIEST_DAY)} olabilir.` };
    const max = latestDay(now);
    if (to > max) return { ok: false, error: `Bitiş tarihi en geç ${trDate(max)} (bugünden ${MAX_AHEAD_YEARS} yıl sonrası) olabilir.` };
    return { ok: true, error: '' };
  }

  /** The period in pieces of at most maxDays days, one after another: [{ from, to }]. */
  function splitPeriod(from, to, maxDays) {
    const size = Math.max(1, Math.floor(Number(maxDays) || 1));
    const out = [];
    for (let start = from; start <= to; start = addDays(start, size)) {
      const end = addDays(start, size - 1);
      out.push({ from: start, to: end < to ? end : to });
      if (out.length > 100000) break;
    }
    return out;
  }

  /** How long the queries take, roughly, in seconds. */
  function estimateSeconds(queries) {
    const n = Math.max(0, Number(queries) || 0);
    return Math.round(n * QUERY_SECONDS + Math.max(0, n - 1) * (QUERY_PAUSE_MS / 1000));
  }

  /** "yaklaşık 2 dakika", for an estimate. */
  function describeDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s < 60) return 'bir dakikadan kısa';
    const min = Math.ceil(s / 60);
    if (min < 60) return `yaklaşık ${min} dakika`;
    const h = Math.floor(min / 60);
    const rest = min % 60;
    return `yaklaşık ${h} saat${rest ? ` ${rest} dakika` : ''}`;
  }

  // ---------------------------------------------------------------------------
  // Hearings
  // ---------------------------------------------------------------------------

  const clean = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  const normTr = (t) => clean(t).normalize('NFC').toLocaleLowerCase('tr-TR');

  /**
   * A hearing as the pages keep it, from what the portal layer read: { key, day, time, at (UTC ms),
   * unit, no, type, action, result, extra }; null when its day is not one.
   */
  function makeHearing(raw) {
    const dt = raw && raw.date;
    if (!dt) return null;
    const day = `${pad(dt.y, 4)}-${pad(dt.mo)}-${pad(dt.d)}`;
    if (!isDay(day)) return null;
    const h = Math.min(23, Math.max(0, Number(dt.h) || 0));
    const mi = Math.min(59, Math.max(0, Number(dt.mi) || 0));
    const time = `${pad(h)}:${pad(mi)}`;
    const row = {
      day,
      time,
      at: turkeyTimeToUtc(dt.y, dt.mo, dt.d, h, mi),
      unit: clean(raw.unit),
      no: clean(raw.no),
      type: clean(raw.type),
      action: clean(raw.action),
      result: clean(raw.result),
      extra: clean(raw.extra)
    };
    row.key = hearingKey(row);
    return row;
  }

  function hearingKey(row) {
    return [row.unit, row.no, `${row.day} ${row.time}`, row.action].map(normTr).join('|');
  }

  /** The hearings of both lists, each once, in the order of their time. */
  function mergeHearings(list, more) {
    const byKey = new Map();
    for (const row of [...(list || []), ...(more || [])]) {
      if (row && row.key && !byKey.has(row.key)) byKey.set(row.key, row);
    }
    return sortHearings([...byKey.values()]);
  }

  function sortHearings(rows) {
    const coll = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
    return [...rows].sort((a, b) => a.at - b.at || coll.compare(a.unit, b.unit) || coll.compare(a.no, b.no));
  }

  /**
   * A finished reading as it is kept: { v, at, from, to, queries, notes, rows } — at: when it was read; a
   * row's fresh: it was not in the reading before. null when it is none. Rows are made anew from their parts.
   */
  function cleanKept(raw) {
    const x = raw && typeof raw === 'object' ? raw : {};
    if (!isDay(x.from) || !isDay(x.to) || x.from > x.to || !(Number(x.at) > 0) || !Array.isArray(x.rows)) return null;
    const rows = x.rows.map((r) => {
      const time = /^(\d{2}):(\d{2})$/.exec(String((r && r.time) || ''));
      if (!time || !isDay(r.day)) return null;
      const [y, mo, d] = r.day.split('-').map(Number);
      const row = makeHearing({ ...r, date: { y, mo, d, h: Number(time[1]), mi: Number(time[2]) } });
      return row && r.fresh === true ? { ...row, fresh: true } : row;
    }).filter(Boolean);
    return {
      v: 1,
      at: Number(x.at),
      from: x.from,
      to: x.to,
      queries: Math.max(0, Math.floor(Number(x.queries) || 0)),
      notes: (Array.isArray(x.notes) ? x.notes : []).map(clean).filter(Boolean),
      rows: sortHearings(rows)
    };
  }

  /**
   * What a reading holds that the one before did not: { fresh: keys, outside: number, shared: boolean } —
   * shared: the two periods have days in common, so that “none new” can be said. Only a hearing whose
   * day the reading before covered is new; the others (outside) were not asked for then.
   */
  function newSince(before, rows, { from = '', to = '' } = {}) {
    if (!before) return { fresh: new Set(), outside: 0, shared: false };
    const had = new Set(before.rows.map((r) => r.key));
    const missing = (rows || []).filter((r) => !had.has(r.key));
    const fresh = new Set(missing.filter((r) => r.day >= before.from && r.day <= before.to).map((r) => r.key));
    return { fresh, outside: missing.length - fresh.size, shared: from <= before.to && to >= before.from };
  }

  /** "Günü Verildi" (the hearing will be held), as the portal writes it. */
  function isGiven(row) {
    return normTr(row && row.result) === RESULT_GIVEN;
  }

  /** The result a row is grouped under ("Belirtilmemiş" when the portal wrote none). */
  function resultName(row) {
    return clean(row && row.result) || 'Belirtilmemiş';
  }

  /** The hearing has not begun yet. */
  function isUpcoming(row, now = Date.now()) {
    return Boolean(row) && row.at >= now;
  }

  // ---------------------------------------------------------------------------
  // Preferences (stored; no hearing is in them)
  // ---------------------------------------------------------------------------

  function sanitizePrefs(src) {
    const p = src && typeof src === 'object' ? src : {};
    const unit = UNITS.includes(p.aheadUnit) ? p.aheadUnit : DEFAULT_PREFS.aheadUnit;
    const caps = { day: 366 * MAX_AHEAD_YEARS, week: 53 * MAX_AHEAD_YEARS, month: 12 * MAX_AHEAD_YEARS, year: MAX_AHEAD_YEARS };
    const amount = Math.min(caps[unit], Math.max(1, Math.floor(Number(p.aheadAmount) || DEFAULT_PREFS.aheadAmount)));
    const formats = Array.isArray(p.formats) ? FORMATS.filter((f) => p.formats.includes(f)) : [...DEFAULT_PREFS.formats];
    return {
      aheadAmount: amount,
      aheadUnit: unit,
      formats: formats.length ? formats : [...DEFAULT_PREFS.formats],
      reminder: p.reminder !== false
    };
  }

  // ---------------------------------------------------------------------------
  // Files
  // ---------------------------------------------------------------------------

  /** "durusmalar-20261215-20271215" (without its extension). */
  function fileBaseName(from, to) {
    return `durusmalar-${compactDay(from)}-${compactDay(to)}`;
  }

  /** The title of a hearing in a calendar: "Duruşma – 2024/123 – Ankara 5. İdare Mahkemesi". */
  /** The hearing's case as the portal titles it: “<no> - <unit> - <type>” (an esas no alone does not tell a case). */
  function caseTitleOf(row) {
    return [row.no, row.unit, row.type].filter(Boolean).join(' - ');
  }

  function eventTitle(row) {
    const parts = [row.action || 'Duruşma', caseTitleOf(row)].filter(Boolean);
    const result = isGiven(row) || !row.result ? '' : ` (${row.result})`;
    return `${parts.join(' – ')}${result}`;
  }

  const LINES = (row) => [
    ['Birim', row.unit],
    ['Dosya No', row.no],
    ['Dosya Türü', row.type],
    ['İşlem', row.action],
    ['Sonuç', row.result],
    ['Not', row.extra]
  ].filter(([, v]) => v);

  // FNV-1a, 64 bits: the same hearing has the same identity in every file
  function hash64(text) {
    let h = 0xcbf29ce484222325n;
    for (const b of new TextEncoder().encode(text)) {
      h ^= BigInt(b);
      h = (h * 0x100000001b3n) & 0xffffffffffffffffn;
    }
    return h.toString(16).padStart(16, '0');
  }

  function icsTime(ms) {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  }

  function icsText(text) {
    return String(text == null ? '' : text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  /** A content line folded at 75 bytes, never inside a character (RFC 5545, 3.1). */
  function foldLine(line) {
    const enc = new TextEncoder();
    const out = [];
    let cur = '';
    let size = 0;
    for (const ch of line) {
      const n = enc.encode(ch).length;
      if (size + n > (out.length ? 74 : 75)) {
        out.push(cur);
        cur = '';
        size = 0;
      }
      cur += ch;
      size += n;
    }
    out.push(cur);
    return out.join('\r\n ');
  }

  /**
   * The calendar file (RFC 5545). Each hearing is an event of EVENT_MINUTES minutes at its time
   * (UTC), with a reminder the day before when asked; its identity follows from the court, the
   * case number, the time and the action, so that importing the file again does not make copies.
   */
  function buildIcs(rows, { reminder = true, now = Date.now(), readAt = now, from = '', to = '' } = {}) {
    const stamp = icsTime(now);
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Katip//Durusma Takvimi//TR',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      `X-WR-CALNAME:${icsText('Duruşmalar')}`
    ];
    const note = `Bitiş saati UYAP’ta yer almadığı için duruşma ${EVENT_MINUTES} dakika olarak eklenmiştir.`;
    const period = from && to ? `${trDate(from)} – ${trDate(to)}, ` : '';
    const source = `Kaynak: UYAP Vatandaş Portal, Duruşma Sorgulama (${period}sorgu tarihi ${trDate(today(readAt))}).`;
    for (const row of sortHearings(rows || [])) {
      const title = eventTitle(row);
      const description = [...LINES(row).map(([k, v]) => `${k}: ${v}`), '', note, source].join('\n');
      lines.push(
        'BEGIN:VEVENT',
        `UID:durusma-${hash64(row.key)}@katip`,
        `DTSTAMP:${stamp}`,
        `DTSTART:${icsTime(row.at)}`,
        `DTEND:${icsTime(row.at + EVENT_MINUTES * 60000)}`,
        `SUMMARY:${icsText(title)}`,
        `LOCATION:${icsText(row.unit)}`,
        `DESCRIPTION:${icsText(description)}`,
        'TRANSP:OPAQUE'
      );
      if (reminder) {
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(title)}`, 'TRIGGER:-P1D', 'END:VALARM');
      }
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');
    return `${lines.map(foldLine).join('\r\n')}\r\n`;
  }

  /** Columns of the table files: [title, value of a row]. */
  const COLUMNS = [
    ['Tarih', (r) => trDate(r.day)],
    ['Saat', (r) => r.time],
    ['Gün', (r) => weekdayOf(r.day)],
    ['Birim', (r) => r.unit],
    ['Dosya No', (r) => r.no],
    ['Dosya Türü', (r) => r.type],
    ['İşlem', (r) => r.action],
    ['Sonuç', (r) => r.result],
    ['Not', (r) => r.extra]
  ];

  /** Columns with something in them ("Not" only when a hearing has one). */
  function usedColumns(rows) {
    return COLUMNS.filter(([title, get]) => title !== 'Not' || (rows || []).some((r) => get(r)));
  }

  /** A cell that a spreadsheet would read as a formula is kept as text. */
  function csvCell(value) {
    let text = String(value == null ? '' : value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    if (/[";\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  /** CSV as Excel opens it in Turkish: ";" between cells, UTF-8 with its mark, CRLF. */
  function buildCsv(rows) {
    const list = sortHearings(rows || []);
    const cols = usedColumns(list);
    const lines = [cols.map(([t]) => csvCell(t)).join(';')];
    for (const r of list) lines.push(cols.map(([, get]) => csvCell(get(r))).join(';'));
    return `\uFEFF${lines.join('\r\n')}\r\n`;
  }

  /** A list to read: the hearings under their days. */
  function buildTxt(rows, { from = '', to = '', now = Date.now(), readAt = now } = {}) {
    const list = sortHearings(rows || []);
    const out = [
      'Duruşmalar',
      from && to ? `Dönem: ${trDate(from)} – ${trDate(to)}` : '',
      `Sorgu tarihi: ${trDate(today(readAt))} (UYAP Vatandaş Portal, Duruşma Sorgulama)`,
      `Duruşma sayısı: ${list.length}`
    ].filter(Boolean);
    let day = '';
    for (const r of list) {
      if (r.day !== day) {
        day = r.day;
        out.push('', `${trDate(r.day)} ${weekdayOf(r.day)}`);
      }
      const what = [r.action, r.result].filter(Boolean).join(', ');
      out.push(`  ${r.time}  ${r.unit}  ${r.no}${r.type ? ` (${r.type})` : ''}${what ? ` — ${what}` : ''}${r.extra ? ` — ${r.extra}` : ''}`);
    }
    if (!list.length) out.push('', 'Bu dönemde duruşma bulunmuyor.');
    return `${out.join('\r\n')}\r\n`;
  }

  /**
   * The spreadsheet for xlsx-writer.js: a title and the period above the table, the day and the
   * time as real date and time cells, the days shaded in turn, past hearings in grey and the
   * hearings still to come with "Günü Verildi" picked out.
   */
  function sheetOf(rows, { from = '', to = '', now = Date.now(), readAt = now } = {}) {
    const list = sortHearings(rows || []);
    const cols = usedColumns(list);
    const upcoming = list.filter((r) => isUpcoming(r, now)).length;
    const cell = (title, r, get) => {
      const ahead = isUpcoming(r, now);
      if (title === 'Tarih') return { date: r.day, tone: ahead ? 'strong' : undefined };
      if (title === 'Saat') return { time: r.time, tone: ahead ? 'strong' : undefined };
      if (title === 'Sonuç' && isGiven(r) && ahead) return { text: get(r), tone: 'good' };
      return { text: get(r) };
    };
    let band = true;
    let day = '';
    const subtitle = [
      from && to ? `Dönem: ${trDate(from)} – ${trDate(to)}` : '',
      `${list.length} duruşma (${upcoming} tanesi gelecek tarihli)`,
      `Sorgu tarihi: ${trDate(today(readAt))}`,
      'Kaynak: UYAP Vatandaş Portal, Duruşma Sorgulama'
    ].filter(Boolean).join('   ·   ');
    return {
      name: 'Duruşmalar',
      title: 'Duruşmalar',
      subtitle,
      columns: cols.map(([title]) => ({
        title,
        width: { Tarih: 13, Saat: 10, Gün: 12 }[title],
        align: { 'Dosya No': 'center' }[title]
      })),
      rows: list.map((r) => {
        if (r.day !== day) {
          day = r.day;
          band = !band;
        }
        return { cells: cols.map(([title, get]) => cell(title, r, get)), band, muted: !isUpcoming(r, now) };
      })
    };
  }

  const exported = {
    EARLIEST_DAY,
    MAX_AHEAD_YEARS,
    MIN_AHEAD_DAYS,
    QUERY_PAUSE_MS,
    EVENT_MINUTES,
    FORMATS,
    UNITS,
    DEFAULT_PREFS,
    isDay,
    addDays,
    addMonths,
    daysBetween,
    today,
    trDate,
    weekdayOf,
    turkeyTimeToUtc,
    latestDay,
    aheadEnd,
    checkPeriod,
    splitPeriod,
    estimateSeconds,
    describeDuration,
    makeHearing,
    cleanKept,
    newSince,
    mergeHearings,
    sortHearings,
    isGiven,
    resultName,
    isUpcoming,
    sanitizePrefs,
    fileBaseName,
    eventTitle,
    caseTitleOf,
    buildIcs,
    csvCell,
    buildCsv,
    buildTxt,
    sheetOf
  };

  ns.hearings = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
