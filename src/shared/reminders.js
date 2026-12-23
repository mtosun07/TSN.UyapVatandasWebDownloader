/**
 * Personal reminders: a title (required), a description, the cases, documents and notes a
 * reminder is about (any of them, several or none) and when it reminds: never (a to-do item), once,
 * or by a rule that repeats.
 *
 * Kept like the notes (shared/notes.js): in the extension's IndexedDB (shared/folder-store.js, store
 * `kisisel`), one record per reminder (`hat:<id>`) and one per event of the log (`hkay:<time>-<id>`),
 * so that neither is limited. The personal part is sealed with the device key: the title, the
 * description, what the reminder is about, the rule and its state. Plain: the id, the state, the
 * moment it reminds next (for the counts and the badge), the hashes of the cases and documents and
 * the ids of the notes it is bound to (to count them and to take a deleted note's link away), and
 * the times.
 *
 * The rule is our own JSON, field by field the RRULE of RFC 5545 (FREQ, INTERVAL, BYDAY, BYMONTHDAY,
 * BYSETPOS, BYMONTH, BYHOUR/BYMINUTE, UNTIL, COUNT, EXDATE) and three additions of its own: a day that
 * does not exist in a month (the 31st, 29 February) moves to the last day of the month or is left out;
 * a day that falls on a weekend may move to the Friday before or the Monday after (official holidays
 * are not known); and “count again from when it was done” (as Todoist's `every!`).
 *
 * Times are what the user typed, in the system's time zone: a day ('YYYY-MM-DD') and a time of day
 * ('HH:MM'). The moment of the next reminder is kept as an absolute moment (epoch ms, UTC): a change of
 * the time zone does not move it; the moments after it follow the zone of that time. A minute that
 * does not exist (the clock is put forward) moves forward, as the time of the watch (case-watch.js).
 *
 * The service worker is the only writer; the pages ask it (MSG.REMINDER*).
 *
 * Stored record:   { v: 1, id, st, next, rung, c: [hash], d: [hash], n: [note id], at, up, enc }
 * Log record:      { v: 1, id, at, r: reminder id, enc }     (enc: { ev, title, occ, occAt, detail })
 * A reminder (pages): { id, title, desc, links: { cases: [{ h, title }], docs: [{ h, c, label, date,
 *   type, evrakNo, globalNo, att }], notes: [{ id, line }] }, when: null | { start, times, rule, ex },
 *   state: 'active'|'done'|'stopped', occ: null | { key, at }, snooze, rung, doneCount, lastDone, at, up, endedAt }
 */
(function initReminders(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const PREFIX = 'hat:';
  const LOG_PREFIX = 'hkay:';
  const VERSION = 1;
  const DAY_MS = 86400000;
  const HOUR_MS = 3600000;
  /** An alarm that rings more than this after its time is shown as late. */
  const LATE_MS = 2 * 60 * 1000;
  /** How far a rule is followed looking for its next day (a rule may match rarely: 5th Monday of February). */
  const MAX_DAYS = 366 * 60;

  const FREQS = ['hourly', 'daily', 'weekly', 'monthly', 'yearly'];
  const DAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
  const DAY_NAMES = ['pazartesi', 'salı', 'çarşamba', 'perşembe', 'cuma', 'cumartesi', 'pazar'];
  // “ayın 3. perşembesi”
  const DAY_OWNED = ['pazartesisi', 'salısı', 'çarşambası', 'perşembesi', 'cuması', 'cumartesisi', 'pazarı'];
  const MONTH_NAMES = ['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'];
  const KIND_OWNED = { day: 'günü', wd: 'iş günü', we: 'hafta sonu günü' };

  /** The events of the log and their names (the separate CSV file writes the name). */
  const EVENTS = Object.freeze({
    created: 'Oluşturuldu',
    edited: 'Düzenlendi',
    rung: 'Hatırlatıldı',
    done: 'Yapıldı',
    snoozed: 'Ertelendi',
    skipped: 'Atlandı',
    missed: 'Kaçırıldı',
    stopped: 'Durduruldu',
    restarted: 'Yeniden başlatıldı',
    deleted: 'Silindi',
    unlinked: 'Bağlantı kaldırıldı'
  });

  const isHash = (h) => typeof h === 'string' && /^[0-9a-f]{16,128}$/i.test(h);
  const isId = (id) => typeof id === 'string' && /^[0-9a-z-]{8,64}$/i.test(id);
  const str = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const int = (v, lo, hi, dflt) => {
    const n = Math.trunc(Number(v));
    return Number.isFinite(n) && n >= lo && n <= hi ? n : dflt;
  };

  function fail(text, code = 'INVALID', extra) {
    const err = new Error(text);
    err.code = code;
    if (extra) Object.assign(err, extra);
    return err;
  }

  /* ---------------------------------------------------------------- days and times */

  const pad = (n, w = 2) => String(n).padStart(w, '0');

  /** 'YYYY-MM-DD' → day number (days since 1970-01-01; the same in every time zone), or NaN. */
  function dayNum(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return NaN;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return NaN;
    return Date.UTC(y, mo - 1, d) / DAY_MS;
  }

  function ymd(n) {
    const t = new Date(n * DAY_MS);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
  }

  const isoOf = (n) => {
    const { y, m, d } = ymd(n);
    return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
  };

  /** 0 = Monday … 6 = Sunday. */
  const weekday = (n) => (new Date(n * DAY_MS).getUTCDay() + 6) % 7;

  function daysInMonth(y, m) {
    return new Date(Date.UTC(y, m, 0)).getUTCDate();
  }

  const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const minutesOf = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const timeOfMinutes = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;

  /** The moment of a day and time of day in the system's time zone (a missing minute moves forward). */
  function momentOf(n, time) {
    const { y, m, d } = ymd(n);
    return new Date(y, m - 1, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)), 0, 0).getTime();
  }

  /** The day number of a moment in the system's time zone. */
  function localDay(ms) {
    const t = new Date(ms);
    return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) / DAY_MS;
  }

  function localTime(ms) {
    const t = new Date(ms);
    return `${pad(t.getHours())}:${pad(t.getMinutes())}`;
  }

  const keyOf = (n, time) => `${isoOf(n)}T${time}`;

  /** The day and time of a moment ('YYYY-MM-DDTHH:MM') in the system's time zone. */
  const keyOfMoment = (ms) => keyOf(localDay(ms), localTime(ms));

  /* ---------------------------------------------------------------- the rule */

  function cleanNth(list) {
    const out = [];
    const seen = new Set();
    for (const x of Array.isArray(list) ? list : []) {
      if (!x || typeof x !== 'object') continue;
      const n = Number(x.n);
      if (!(n === -1 || (Number.isInteger(n) && n >= 1 && n <= 5))) continue;
      const d = typeof x.d === 'number' ? int(x.d, 0, 6, -1) : ['day', 'wd', 'we'].includes(x.d) ? x.d : -1;
      if (d === -1) continue;
      const k = `${n}:${d}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ n, d });
    }
    return out;
  }

  const uniqSorted = (arr, ok, cmp = (a, b) => a - b) => [...new Set((Array.isArray(arr) ? arr : []).filter(ok))].sort(cmp);

  /** A rule as kept; null when there is none (the reminder is once). Throws on what cannot be meant. */
  function cleanRule(r) {
    if (r === null || r === undefined) return null;
    if (typeof r !== 'object') throw fail('Yinelenme kuralı tanınmadı.');
    const freq = FREQS.includes(r.freq) ? r.freq : null;
    if (!freq) throw fail('Yinelenme sıklığı tanınmadı.');
    const out = { freq, interval: int(r.interval, 1, 999, 0) };
    if (!out.interval) throw fail('“Her N …” için 1 ile 999 arasında bir sayı yazılmalıdır.');
    if (freq === 'hourly' || freq === 'daily') out.days = ['weekdays', 'weekend'].includes(r.days) ? r.days : 'all';
    if (freq === 'hourly' && r.window && typeof r.window === 'object') {
      if (!isTime(r.window.from) || !isTime(r.window.to) || minutesOf(r.window.from) > minutesOf(r.window.to)) {
        throw fail('Saat aralığının başı sonundan önce olmalıdır.');
      }
      out.window = { from: r.window.from, to: r.window.to };
    }
    if (freq === 'weekly') out.byDay = uniqSorted(r.byDay, (d) => Number.isInteger(d) && d >= 0 && d <= 6);
    if (freq === 'monthly' || freq === 'yearly') {
      out.monthMode = r.monthMode === 'nth' ? 'nth' : 'days';
      if (out.monthMode === 'nth') {
        out.nth = cleanNth(r.nth);
        if (!out.nth.length) throw fail('“Ayın N. günü” için en az bir kural seçilmelidir.');
      } else {
        out.byMonthDay = uniqSorted(r.byMonthDay, (d) => Number.isInteger(d) && d !== 0 && d >= -31 && d <= 31,
          // 1, 15, 31 first; then the last day, the one before it …
          (a, b) => (a > 0 ? a : 100 - a) - (b > 0 ? b : 100 - b));
      }
      out.missing = r.missing === 'skip' ? 'skip' : 'last';
    }
    if (freq === 'yearly') out.byMonth = uniqSorted(r.byMonth, (m) => Number.isInteger(m) && m >= 1 && m <= 12);
    out.weekend = ['fri', 'mon'].includes(r.weekend) && freq !== 'hourly' ? r.weekend : 'keep';
    const end = r.end && typeof r.end === 'object' ? r.end : {};
    if (end.kind === 'until') {
      if (!Number.isFinite(dayNum(end.until))) throw fail('Bitiş tarihi tanınmadı.');
      out.end = { kind: 'until', until: end.until };
    } else if (end.kind === 'count') {
      const count = int(end.count, 1, 9999, 0);
      if (!count) throw fail('“N kez sonra” için 1 ile 9999 arasında bir sayı yazılmalıdır.');
      out.end = { kind: 'count', count };
    } else {
      out.end = { kind: 'never' };
    }
    out.afterDone = r.afterDone === true;
    return out;
  }

  /**
   * When a reminder reminds: null (never: a to-do item) or { start: 'YYYY-MM-DD', times: ['HH:MM'…],
   * rule, ex: ['YYYY-MM-DD' | 'YYYY-MM-DDTHH:MM'…] } (ex: days or single times left out).
   */
  function cleanWhen(w) {
    if (w === null || w === undefined) return null;
    if (typeof w !== 'object') throw fail('Hatırlatma zamanı tanınmadı.');
    if (!Number.isFinite(dayNum(w.start))) throw fail('Başlangıç tarihi tanınmadı.');
    const rule = cleanRule(w.rule);
    let times = uniqSorted(w.times, isTime, (a, b) => minutesOf(a) - minutesOf(b));
    if (!times.length) throw fail('Hatırlatma saati seçilmelidir.');
    if (!rule) times = [String(w.times.find(isTime))];
    const ex = uniqSorted(w.ex, (x) => typeof x === 'string' && (Number.isFinite(dayNum(x)) || (/^\d{4}-\d{2}-\d{2}T/.test(x) && Number.isFinite(dayNum(x.slice(0, 10))) && isTime(x.slice(11)))), (a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { start: w.start, times, rule, ex };
  }

  /* ---------------------------------------------------------------- the series */

  /** Whether day n is in the month-day part of a rule (y, m: its year and month). */
  function monthDayMatches(rule, n, startDay) {
    const { y, m, d } = ymd(n);
    const dim = daysInMonth(y, m);
    if (rule.monthMode === 'nth') {
      for (const x of rule.nth) {
        const fits = (day) => {
          const wd = weekday(n - d + day);
          if (typeof x.d === 'number') return wd === x.d;
          if (x.d === 'wd') return wd < 5;
          if (x.d === 'we') return wd >= 5;
          return true;
        };
        const days = [];
        for (let day = 1; day <= dim; day += 1) if (fits(day)) days.push(day);
        const pick = x.n > 0 ? days[x.n - 1] : days[days.length - 1];
        if (pick === d) return true;
      }
      return false;
    }
    const wanted = rule.byMonthDay && rule.byMonthDay.length ? rule.byMonthDay : [ymd(startDay).d];
    for (const v of wanted) {
      let target = v > 0 ? v : dim + v + 1;
      if (v > 0 && v > dim) {
        if (rule.missing === 'skip') continue;
        target = dim;
      }
      if (target >= 1 && target === d) return true;
    }
    return false;
  }

  function dayMatches(rule, n, s) {
    const wd = weekday(n);
    const daysOk = !rule.days || rule.days === 'all' || (rule.days === 'weekdays' ? wd < 5 : wd >= 5);
    switch (rule.freq) {
      case 'hourly':
        return daysOk;
      case 'daily':
        return daysOk && (n - s) % rule.interval === 0;
      case 'weekly': {
        const weeks = ((n - wd) - (s - weekday(s))) / 7;
        const days = rule.byDay && rule.byDay.length ? rule.byDay : [weekday(s)];
        return weeks % rule.interval === 0 && days.includes(wd);
      }
      case 'monthly': {
        const a = ymd(n);
        const b = ymd(s);
        return ((a.y - b.y) * 12 + (a.m - b.m)) % rule.interval === 0 && monthDayMatches(rule, n, s);
      }
      case 'yearly': {
        const a = ymd(n);
        const b = ymd(s);
        const months = rule.byMonth && rule.byMonth.length ? rule.byMonth : [b.m];
        return (a.y - b.y) % rule.interval === 0 && months.includes(a.m) && monthDayMatches(rule, n, s);
      }
      default:
        return false;
    }
  }

  /** Day n moved off the weekend as the rule says. */
  function shiftDay(rule, n) {
    const wd = weekday(n);
    if (wd < 5 || rule.weekend === 'keep' || !rule.weekend) return n;
    if (rule.weekend === 'fri') return n - (wd - 4);
    return n + (7 - wd);
  }

  /** The times of day of an hourly rule with a window of hours: from its start, every N hours. */
  function windowTimes(rule) {
    const out = [];
    const step = rule.interval * 60;
    for (let t = minutesOf(rule.window.from); t <= minutesOf(rule.window.to); t += step) out.push(timeOfMinutes(t));
    return out;
  }

  function isExcluded(when, key) {
    return when.ex.includes(key) || when.ex.includes(key.slice(0, 10));
  }

  /**
   * Every time of a series, in order, from its start: { key, at, ex } (ex: left out by an EXDATE; it
   * still counts towards COUNT, as in RFC 5545). `from`: a moment the caller wants nothing before (a
   * rule without COUNT may then start near it).
   */
  function* series(when, from = 0) {
    if (!when) return;
    const s = dayNum(when.start);
    const rule = when.rule;
    if (!rule) {
      const key = keyOf(s, when.times[0]);
      yield { key, at: momentOf(s, when.times[0]), ex: isExcluded(when, key) };
      return;
    }
    const untilDay = rule.end.kind === 'until' ? dayNum(rule.end.until) : Infinity;
    const count = rule.end.kind === 'count' ? rule.end.count : Infinity;
    let made = 0;

    if (rule.freq === 'hourly' && !rule.window) {
      // Every N hours from the start, as moments (not reset each day)
      const anchor = momentOf(s, when.times[0]);
      const step = rule.interval * HOUR_MS;
      let k = count === Infinity && from > anchor ? Math.floor((from - anchor) / step) - 1 : 0;
      if (k < 0) k = 0;
      for (let i = 0; i < MAX_DAYS * 24; i += 1, k += 1) {
        const at = anchor + k * step;
        const day = localDay(at);
        if (day > untilDay) return;
        if (!dayMatches(rule, day, s)) continue;
        const key = keyOfMoment(at);
        yield { key, at, ex: isExcluded(when, key) };
        made += 1;
        if (made >= count) return;
      }
      return;
    }

    const times = rule.freq === 'hourly' ? windowTimes(rule) : when.times;
    // Days moved off a weekend go up to 2 days back or forth: they wait in `held` until no earlier day can come.
    const held = new Map();
    // UNTIL bounds the days of the rule; a day moved off a weekend is kept wherever it goes.
    const lastDay = untilDay;
    let first = s;
    if (count === Infinity && rule.weekend === 'keep' && from > 0) first = Math.max(s, localDay(from) - 1);
    else if (count === Infinity && from > 0) first = Math.max(s, localDay(from) - 3);
    const flush = function* (upTo) {
      const ready = [...held.keys()].filter((k) => k <= upTo).sort((a, b) => a - b);
      for (const day of ready) {
        for (const time of held.get(day)) {
          if (made >= count) return;
          const key = keyOf(day, time);
          made += 1;
          yield { key, at: momentOf(day, time), ex: isExcluded(when, key) };
        }
        held.delete(day);
      }
    };
    for (let n = first; n <= lastDay && n - first < MAX_DAYS; n += 1) {
      if (made >= count) return;
      if (dayMatches(rule, n, s)) {
        const day = shiftDay(rule, n);
        if (day >= s) {
          const list = held.get(day) || [];
          for (const t of times) if (!list.includes(t)) list.push(t);
          list.sort((a, b) => minutesOf(a) - minutesOf(b));
          held.set(day, list);
        }
      }
      yield* flush(n - 3);
    }
    yield* flush(Infinity);
  }

  /** The first time of the series at or after `ms` (strictly after with `strict`) that is not left out. */
  function firstFrom(when, ms, strict = false) {
    for (const o of series(when, ms)) {
      if (o.ex) continue;
      if (strict ? o.at > ms : o.at >= ms) return { key: o.key, at: o.at };
    }
    return null;
  }

  // Times gone by without an answer that are logged one by one; of the earlier ones only their number is
  const MISSED_LOGGED = 100;

  /** Of the times after `after` up to `upTo` only the last `keep`, and how many came before them. */
  function lastBetween(when, after, upTo, keep) {
    const list = [];
    let skipped = 0;
    for (const o of series(when, after)) {
      if (o.at > upTo) break;
      if (o.ex || o.at <= after) continue;
      list.push({ key: o.key, at: o.at });
      if (list.length > keep) {
        list.shift();
        skipped += 1;
      }
    }
    return { list, skipped };
  }

  /** The next `n` times from `ms` (the preview of the form). */
  function preview(when, ms, n = 5) {
    const out = [];
    if (!when) return out;
    for (const o of series(when, ms)) {
      if (o.ex || o.at < ms) continue;
      out.push({ key: o.key, at: o.at });
      if (out.length >= n) break;
    }
    return out;
  }

  /**
   * “Count again from when it was done”: the next time after `doneAt` — N hours later, or N days,
   * weeks, months or years later at the first time of day (a day missing in the month: its last day).
   * It is always later than `doneAt`, on a day and within the hours the rule allows. doneCount: how often
   * it was done since the series was started.
   */
  function afterDoneNext(when, doneAt, doneCount) {
    const rule = when.rule;
    const dayOk = (d) => !rule.days || rule.days === 'all' || (rule.days === 'weekdays' ? weekday(d) < 5 : weekday(d) >= 5);
    const nextOkDay = (d) => {
      let n = d;
      while (!dayOk(n)) n += 1;
      return n;
    };
    if (rule.end.kind === 'count' && doneCount >= rule.end.count) return null;
    let at;
    if (rule.freq === 'hourly') {
      at = doneAt + rule.interval * HOUR_MS;
      const day = localDay(at);
      const from = rule.window ? rule.window.from : '00:00';
      if (!dayOk(day)) at = momentOf(nextOkDay(day), from);
      else if (rule.window && at < momentOf(day, from)) at = momentOf(day, from);
      else if (rule.window && at >= momentOf(day, rule.window.to) + 60000) at = momentOf(nextOkDay(day + 1), from);
    } else {
      let n = localDay(doneAt);
      if (rule.freq === 'daily') n += rule.interval;
      else if (rule.freq === 'weekly') n += 7 * rule.interval;
      else {
        const { y, m, d } = ymd(n);
        const months = rule.freq === 'monthly' ? rule.interval : 12 * rule.interval;
        const total = (y * 12 + (m - 1)) + months;
        const ny = Math.floor(total / 12);
        const nm = (total % 12) + 1;
        n = Date.UTC(ny, nm - 1, Math.min(d, daysInMonth(ny, nm))) / DAY_MS;
      }
      if (rule.freq === 'daily') n = nextOkDay(n);
      at = momentOf(shiftDay(rule, n), when.times[0]);
      // Moved back to the Friday it was done on: the Monday after instead, or it would ask at once again
      if (localDay(at) <= localDay(doneAt)) at = momentOf(n + ((7 - weekday(n)) % 7 || 7), when.times[0]);
    }
    if (rule.end.kind === 'until' && localDay(at) > dayNum(rule.end.until)) return null;
    return { key: keyOfMoment(at), at };
  }

  /* ---------------------------------------------------------------- the reminder */

  function cleanCaseLink(c) {
    if (!c || typeof c !== 'object' || !isHash(c.h)) return null;
    return { h: c.h.toLowerCase(), title: str(c.title, 400) };
  }

  function cleanDocLink(d) {
    if (!d || typeof d !== 'object' || !isHash(d.h) || !isHash(d.c)) return null;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(d.date || '')) ? String(d.date) : '';
    return {
      h: d.h.toLowerCase(),
      c: d.c.toLowerCase(),
      label: str(d.label, 400),
      date,
      type: str(d.type, 200),
      evrakNo: str(d.evrakNo, 60),
      globalNo: str(d.globalNo, 60),
      att: d.att === true
    };
  }

  function cleanNoteLink(n) {
    if (!n || typeof n !== 'object' || !isId(n.id)) return null;
    return { id: n.id, line: str(n.line, 200) };
  }

  function uniqBy(list, key) {
    const out = [];
    const seen = new Set();
    for (const x of list) {
      if (!x || seen.has(key(x))) continue;
      seen.add(key(x));
      out.push(x);
    }
    return out;
  }

  /** The links as kept: a document belongs to one of the cases (a case taken away takes its documents). */
  function cleanLinks(l) {
    const src = l && typeof l === 'object' ? l : {};
    const cases = uniqBy((Array.isArray(src.cases) ? src.cases : []).map(cleanCaseLink), (c) => c.h);
    const hs = new Set(cases.map((c) => c.h));
    const docs = uniqBy((Array.isArray(src.docs) ? src.docs : []).map(cleanDocLink), (d) => d.h).filter((d) => hs.has(d.c));
    const notes = uniqBy((Array.isArray(src.notes) ? src.notes : []).map(cleanNoteLink), (n) => n.id);
    return { cases, docs, notes };
  }

  const isRepeating = (r) => Boolean(r && r.when && r.when.rule);
  const isAfterDone = (r) => Boolean(isRepeating(r) && r.when.rule.afterDone);
  /** The moment it reminds: the time it was put off to, or its time. */
  const alertAt = (r) => (r && r.state === 'active' && r.occ ? r.snooze || r.occ.at : 0);
  const isDue = (r, now) => Boolean(alertAt(r)) && alertAt(r) <= now;
  const sameWhen = (a, b) => JSON.stringify(a || null) === JSON.stringify(b || null);

  /** The first time from `now` for a reminder whose time was set or changed (or that starts again). */
  function firstOcc(when, now, doneCount = 0) {
    if (!when) return null;
    if (!when.rule) {
      const o = firstFrom(when, 0);
      return o && o.at >= now - 60000 ? o : null;
    }
    const { rule } = when;
    if (rule.afterDone && rule.end.kind === 'count') {
      // “N times” counts what was done, not the days gone by
      return doneCount >= rule.end.count ? null : firstFrom({ ...when, rule: { ...rule, end: { kind: 'never' } } }, now);
    }
    return firstFrom(when, now) || null;
  }

  /** How often it was done since its series was started (applyEdit, restart). */
  const doneInSeries = (rem) => Math.max(0, (rem.doneCount || 0) - (rem.doneBase || 0));

  /**
   * The reminder after an edit (or a new one). In `input` a missing field keeps what the reminder has.
   * A change of the time starts it over from now: a time it was put off to is dropped (the page says so
   * before) and a done reminder with a new time becomes active again; a stopped one stays stopped
   * until it is started again. Returns { rem, events }.
   */
  function applyEdit(prev, input, now, newId) {
    const inp = input && typeof input === 'object' ? input : {};
    const title = inp.title !== undefined ? str(inp.title, 300) : prev ? prev.title : '';
    if (!title) throw fail('Başlık boş olamaz.');
    const desc = inp.desc !== undefined ? String(inp.desc === null ? '' : inp.desc).replace(/\r\n?/g, '\n').trim() : prev ? prev.desc : '';
    const links = inp.links !== undefined ? cleanLinks({ ...(prev ? prev.links : {}), ...inp.links }) : prev ? prev.links : cleanLinks(null);
    const when = inp.when !== undefined ? cleanWhen(inp.when) : prev ? prev.when : null;
    const base = prev
      ? { ...prev }
      : { id: newId, state: 'active', occ: null, snooze: 0, rung: 0, doneCount: 0, lastDone: 0, at: now, endedAt: 0 };
    const rem = { ...base, title, desc, links, when, up: now };
    const timeChanged = !prev || !sameWhen(prev.when, when);
    if (timeChanged) {
      if (when && when.rule && when.rule.freq === 'hourly' && when.rule.window && !when.rule.afterDone
        && when.rule.interval * 60 > minutesOf(when.rule.window.to) - minutesOf(when.rule.window.from) && when.rule.interval > 24) {
        throw fail('Saat aralığı seçiliyken “her N saatte bir” için en çok 24 yazılabilir; daha seyrek hatırlatma için günlük yinelenme seçilmelidir.');
      }
      rem.doneBase = rem.doneCount || 0;
      rem.snooze = 0;
      rem.rung = 0;
      rem.occ = null;
      if (prev && prev.state === 'stopped') {
        rem.state = 'stopped';
      } else {
        rem.state = 'active';
        rem.endedAt = 0;
        if (when) {
          const occ = firstOcc(when, now);
          if (!occ) {
            throw when.rule
              ? fail('Bu kurala göre ileride hatırlatma yok; başlangıç ya da bitiş değiştirilmelidir.', 'NO_TIME')
              : fail('Hatırlatma zamanı geçmiş; ileri bir zaman seçilmelidir.', 'NO_TIME');
          }
          rem.occ = occ;
        }
      }
    }
    return { rem, events: [{ ev: prev ? 'edited' : 'created', detail: prev && timeChanged && prev.snooze ? 'Erteleme kaldırıldı.' : '' }] };
  }

  /** After done or skipped: the next time, or the end of the reminder. */
  function advance(rem, now) {
    rem.snooze = 0;
    rem.rung = 0;
    let next = null;
    if (isAfterDone(rem)) next = afterDoneNext(rem.when, now, doneInSeries(rem));
    else if (isRepeating(rem) && rem.occ) next = firstFrom(rem.when, rem.occ.at, true);
    if (next) rem.occ = next;
    else {
      rem.occ = null;
      rem.state = 'done';
      rem.endedAt = now;
    }
  }

  const occOf = (rem) => (rem.occ ? { occ: rem.occ.key, occAt: rem.occ.at } : {});

  function needActive(rem) {
    if (!rem || rem.state !== 'active') throw fail('Hatırlatıcı etkin değil.', 'NOT_ACTIVE');
  }

  /** “Yapıldı”. */
  function done(prev, now) {
    needActive(prev);
    const rem = { ...prev, up: now, doneCount: (prev.doneCount || 0) + 1, lastDone: now };
    const events = [{ ev: 'done', ...occOf(prev) }];
    if (!rem.when) {
      rem.state = 'done';
      rem.occ = null;
      rem.endedAt = now;
    } else if (!rem.when.rule) {
      rem.state = 'done';
      rem.occ = null;
      rem.snooze = 0;
      rem.rung = 0;
      rem.endedAt = now;
    } else {
      advance(rem, now);
    }
    return { rem, events };
  }

  /** The longest a time can be put off: to just before the next time (null: no limit). */
  function snoozeLimit(rem) {
    if (!isRepeating(rem) || isAfterDone(rem) || !rem.occ) return null;
    return firstFrom(rem.when, rem.occ.at, true);
  }

  const SNOOZE_UNITS = { h: HOUR_MS, d: DAY_MS };

  function snoozeText(amount, unit) {
    return `${amount} ${unit === 'd' ? 'gün' : 'saat'}`;
  }

  /**
   * “X saat ya da gün sonra”. Put off past the next time of the series, it is refused (code
   * SNOOZE_PAST_NEXT, with `next`): the page offers “Bu seferlik atla” instead. A reminder once, the
   * last time of a series and “count again from when it was done” have no such limit.
   */
  function snooze(prev, now, amount, unit) {
    needActive(prev);
    if (!prev.occ) throw fail('Bu hatırlatıcının zamanı yok.', 'NO_TIME');
    const n = int(amount, 1, 9999, 0);
    if (!n || !SNOOZE_UNITS[unit]) throw fail('Erteleme süresi tanınmadı.');
    const target = now + n * SNOOZE_UNITS[unit];
    const limit = snoozeLimit(prev);
    if (limit && target >= limit.at) {
      throw fail(`${snoozeText(n, unit)} sonrası bir sonraki hatırlatmanın zamanına ya da sonrasına düşüyor; erteleme kaydedilmedi. Bu tekrar “Bu seferlik atla” ile atlanabilir.`, 'SNOOZE_PAST_NEXT', { next: limit });
    }
    const rem = { ...prev, snooze: target, rung: 0, up: now };
    return { rem, events: [{ ev: 'snoozed', ...occOf(prev), detail: `${snoozeText(n, unit)} ertelendi` }] };
  }

  /** “Bu seferlik atla” (repeating reminders only): the time is left out (EXDATE) and the next follows. */
  function skip(prev, now) {
    needActive(prev);
    if (!isRepeating(prev) || !prev.occ) throw fail('Yalnızca yinelenen hatırlatıcılarda bir tekrar atlanabilir.', 'NOT_REPEATING');
    const rem = { ...prev, up: now, when: { ...prev.when, ex: [...prev.when.ex, prev.occ.key].sort() } };
    advance(rem, now);
    return { rem, events: [{ ev: 'skipped', ...occOf(prev) }] };
  }

  /** “Tamamen durdur”: not deleted; it waits among the stopped ones. */
  function stop(prev, now) {
    if (!prev || prev.state === 'stopped') throw fail('Hatırlatıcı zaten durdurulmuş.', 'NOT_ACTIVE');
    const rem = { ...prev, state: 'stopped', occ: null, snooze: 0, rung: 0, up: now, endedAt: now };
    return { rem, events: [{ ev: 'stopped', ...occOf(prev) }] };
  }

  /** “Yeniden başlat” (a stopped or done reminder): from its next time after now. */
  function restart(prev, now) {
    if (!prev || prev.state === 'active') throw fail('Hatırlatıcı zaten etkin.', 'NOT_ACTIVE');
    const rem = { ...prev, state: 'active', snooze: 0, rung: 0, up: now, endedAt: 0, occ: null };
    if (prev.state === 'done') rem.doneBase = rem.doneCount || 0;
    if (rem.when) {
      const occ = firstOcc(rem.when, now, doneInSeries(rem));
      if (!occ) {
        throw rem.when.rule
          ? fail('Bu kurala göre ileride hatırlatma yok; yeniden başlatmak için zamanı düzenlenmelidir.', 'NO_TIME')
          : fail('Hatırlatma zamanı geçmiş; yeniden başlatmak için zamanı düzenlenmelidir.', 'NO_TIME');
      }
      rem.occ = occ;
    }
    return { rem, events: [{ ev: 'restarted' }] };
  }

  /**
   * The reminder at `now`: when later times of its series have passed without an answer, only the
   * last is asked; the earlier are logged as missed. A time that has come and was not shown yet is
   * shown now (ring), marked late when it is shown more than two minutes after its time (the
   * computer slept, Chrome was closed). Returns { rem, events, ring, late } (rem unchanged: null).
   */
  function settle(prev, now) {
    if (!prev || prev.state !== 'active' || !prev.occ) return { rem: null, events: [], ring: false, late: false };
    const rem = { ...prev };
    const events = [];
    if (isRepeating(rem) && !isAfterDone(rem)) {
      const { list: later, skipped } = lastBetween(rem.when, rem.occ.at, now, MISSED_LOGGED);
      if (later.length) {
        const passed = skipped ? later.slice(0, -1) : [rem.occ, ...later.slice(0, -1)];
        if (skipped) events.push({ ev: 'missed', occ: rem.occ.key, occAt: rem.occ.at, detail: `Bununla birlikte ${skipped + 1} tekrar yanıtsız geçti; son ${passed.length} tekrar ayrıca yazıldı` });
        for (const o of passed) events.push({ ev: 'missed', occ: o.key, occAt: o.at });
        rem.occ = later[later.length - 1];
        rem.snooze = 0;
        rem.rung = 0;
      }
    }
    let ring = false;
    let late = false;
    if (alertAt(rem) <= now && !rem.rung) {
      ring = true;
      late = now - alertAt(rem) > LATE_MS;
      rem.rung = now;
      events.push({ ev: 'rung', ...occOf(rem), detail: late ? 'Geç gösterildi' : '' });
    }
    if (!events.length) return { rem: null, events, ring: false, late: false };
    return { rem, events, ring, late };
  }

  /** When the alarm should ring next for a reminder (0: never): its time not shown yet, or the next time of its series. */
  function wakeAt(rem) {
    if (!rem || rem.state !== 'active' || !rem.occ) return 0;
    if (!rem.rung) return alertAt(rem);
    if (isRepeating(rem) && !isAfterDone(rem)) {
      const next = firstFrom(rem.when, rem.occ.at, true);
      return next ? next.at : 0;
    }
    return 0;
  }

  /** Takes a note's link away (the note was deleted). Returns { rem, events } or null when not bound. */
  function dropNote(prev, noteId, now) {
    if (!prev || !prev.links.notes.some((n) => n.id === noteId)) return null;
    const gone = prev.links.notes.find((n) => n.id === noteId);
    const rem = { ...prev, up: now, links: { ...prev.links, notes: prev.links.notes.filter((n) => n.id !== noteId) } };
    return { rem, events: [{ ev: 'unlinked', detail: `Not silindi${gone.line ? `: ${gone.line}` : ''}` }] };
  }

  /* ---------------------------------------------------------------- records */

  async function toRecord(rem, sealVerified) {
    const { id, at, up, ...rest } = rem;
    return {
      v: VERSION,
      id,
      st: rem.state,
      next: alertAt(rem),
      rung: Boolean(rem.rung),
      at,
      up,
      enc: await sealVerified(rest)
    };
  }

  async function fromRecord(rec, open) {
    if (!rec || typeof rec !== 'object' || !isId(rec.id)) return null;
    let s;
    try {
      s = await open(rec.enc);
    } catch {
      return { id: rec.id, unreadable: true, st: rec.st || '', next: Number(rec.next) || 0, at: rec.at || 0, up: rec.up || 0 };
    }
    const x = s && typeof s === 'object' ? s : {};
    let when = null;
    try {
      when = cleanWhen(x.when);
    } catch {
      when = null;
    }
    const occ = x.occ && typeof x.occ === 'object' && typeof x.occ.key === 'string' && Number(x.occ.at) > 0 ? { key: x.occ.key, at: Number(x.occ.at) } : null;
    return {
      id: rec.id,
      title: str(x.title, 300) || 'Başlıksız hatırlatıcı',
      desc: typeof x.desc === 'string' ? x.desc : '',
      links: cleanLinks(x.links),
      when,
      state: ['active', 'done', 'stopped'].includes(x.state) ? x.state : 'active',
      occ,
      snooze: Number(x.snooze) || 0,
      rung: Number(x.rung) || 0,
      doneCount: Number(x.doneCount) || 0,
      doneBase: Number(x.doneBase) || 0,
      lastDone: Number(x.lastDone) || 0,
      endedAt: Number(x.endedAt) || 0,
      at: Number(rec.at) || 0,
      up: Number(rec.up) || 0
    };
  }

  /** What the counts need of a reminder: its state and the digests of what it is bound to (sealed in its record). */
  const countable = (r, rem) => ({ id: r.id, st: r.st, next: rem && rem.unreadable ? 0 : r.next, ...(rem && !rem.unreadable ? { c: rem.links.cases.map((c) => c.h), d: rem.links.docs.map((d) => d.h), n: rem.links.notes.map((n) => n.id) } : {}) });

  /** Counts of reminders told as countable gives them. */
  function countsOf(records, now) {
    const out = { total: 0, active: 0, due: 0, byCase: {}, byDoc: {}, byNote: {} };
    for (const r of records) {
      if (!r || !isId(r.id)) continue;
      out.total += 1;
      if (r.st !== 'active') continue;
      out.active += 1;
      if (Number(r.next) > 0 && Number(r.next) <= now) out.due += 1;
      for (const h of Array.isArray(r.c) ? r.c : []) out.byCase[h] = (out.byCase[h] || 0) + 1;
      for (const h of Array.isArray(r.d) ? r.d : []) out.byDoc[h] = (out.byDoc[h] || 0) + 1;
      for (const id of Array.isArray(r.n) ? r.n : []) out.byNote[id] = (out.byNote[id] || 0) + 1;
    }
    return out;
  }

  /**
   * The sections of the page: Bekleyenler (the time has come), Yaklaşanlar (by time), Tarihsiz,
   * Tamamlananlar and Durdurulanlar (last ended first).
   */
  function sections(list, now) {
    const due = [];
    const upcoming = [];
    const undated = [];
    const done = [];
    const stopped = [];
    for (const r of list) {
      if (!r || r.unreadable) continue;
      if (r.state === 'stopped') stopped.push(r);
      else if (r.state === 'done') done.push(r);
      else if (!r.when) undated.push(r);
      else if (isDue(r, now)) due.push(r);
      else upcoming.push(r);
    }
    const byAlert = (a, b) => alertAt(a) - alertAt(b);
    const byEnd = (a, b) => (b.endedAt || b.up) - (a.endedAt || a.up);
    return {
      due: due.sort(byAlert),
      upcoming: upcoming.sort(byAlert),
      undated: undated.sort((a, b) => b.up - a.up),
      done: done.sort(byEnd),
      stopped: stopped.sort(byEnd)
    };
  }

  const fold = (s) => String(s || '').toLocaleLowerCase('tr-TR').normalize('NFC');

  /** Whether a reminder holds every word of the search (title, description, what it is about). */
  function matches(rem, query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    if (!rem || rem.unreadable) return false;
    const hay = fold([rem.title, rem.desc, ...rem.links.cases.map((c) => c.title), ...rem.links.docs.map((d) => d.label), ...rem.links.notes.map((n) => n.line)].filter(Boolean).join('\n'));
    return words.every((w) => hay.includes(w));
  }

  /* ---------------------------------------------------------------- words */

  /** “18’i”, “3’ü”, “6’sı”: the day of the month with its ending. */
  function dayEnding(d) {
    const ends = { 1: 'i', 2: 'si', 3: 'ü', 4: 'ü', 5: 'i', 6: 'sı', 7: 'si', 8: 'i', 9: 'u', 0: '' };
    const tens = { 1: 'u', 2: 'si', 3: 'u' };
    const last = d % 10;
    return `${d}’${last ? ends[last] : tens[Math.floor(d / 10)]}`;
  }

  function joinAnd(list) {
    if (list.length <= 1) return list.join('');
    return `${list.slice(0, -1).join(', ')} ve ${list[list.length - 1]}`;
  }

  function dateText(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  }

  /** “Her ay (ayın 3. perşembesi)” of a day: the n-th weekday in its month, or the last (-1). */
  function nthOfDay(n) {
    const { d } = ymd(n);
    const k = Math.ceil(d / 7);
    return k <= 4 ? k : -1;
  }

  /**
   * The standard choices, named from the start day: [{ key, label, rule }]. “advanced” opens the
   * detailed form.
   */
  function presets(startIso) {
    const s = dayNum(startIso);
    if (!Number.isFinite(s)) return [];
    const wd = weekday(s);
    const { m, d } = ymd(s);
    const k = nthOfDay(s);
    const base = { end: { kind: 'never' }, weekend: 'keep', afterDone: false };
    return [
      { key: 'none', label: 'Tekrarlanmaz', rule: null },
      { key: 'daily', label: 'Her gün', rule: { ...base, freq: 'daily', interval: 1, days: 'all' } },
      { key: 'weekdays', label: 'Hafta içi her gün', rule: { ...base, freq: 'daily', interval: 1, days: 'weekdays' } },
      { key: 'weekly', label: `Her hafta (${DAY_NAMES[wd]})`, rule: { ...base, freq: 'weekly', interval: 1, byDay: [wd] } },
      { key: 'biweekly', label: `İki haftada bir (${DAY_NAMES[wd]})`, rule: { ...base, freq: 'weekly', interval: 2, byDay: [wd] } },
      { key: 'monthlyDay', label: `Her ay (ayın ${dayEnding(d)})`, rule: { ...base, freq: 'monthly', interval: 1, monthMode: 'days', byMonthDay: [d], missing: 'last' } },
      { key: 'monthlyNth', label: `Her ay (ayın ${k > 0 ? `${k}.` : 'son'} ${DAY_OWNED[wd]})`, rule: { ...base, freq: 'monthly', interval: 1, monthMode: 'nth', nth: [{ n: k, d: wd }], missing: 'last' } },
      { key: 'yearly', label: `Her yıl (${d} ${MONTH_NAMES[m - 1].replace(/^./, (x) => x.toLocaleUpperCase('tr-TR'))})`, rule: { ...base, freq: 'yearly', interval: 1, byMonth: [m], monthMode: 'days', byMonthDay: [d], missing: 'last' } },
      { key: 'advanced', label: 'Gelişmiş…', rule: undefined }
    ];
  }

  /** Which standard choice a rule is (for the form); 'advanced' when it is none of them. */
  function presetOf(when) {
    if (!when || !when.rule) return 'none';
    if (when.times.length !== 1 || when.ex.length) return 'advanced';
    let wanted;
    try {
      wanted = cleanRule(when.rule);
    } catch {
      return 'advanced';
    }
    for (const p of presets(when.start)) {
      if (!p.rule) continue;
      if (JSON.stringify(cleanRule(p.rule)) === JSON.stringify(wanted)) return p.key;
    }
    return 'advanced';
  }

  function monthDaysText(rule, startIso) {
    if (rule.monthMode === 'nth') {
      return `ayın ${joinAnd(rule.nth.map((x) => `${x.n > 0 ? `${x.n}.` : 'son'} ${typeof x.d === 'number' ? DAY_OWNED[x.d] : KIND_OWNED[x.d]}`))}`;
    }
    const list = rule.byMonthDay && rule.byMonthDay.length ? rule.byMonthDay : [ymd(dayNum(startIso)).d];
    return `ayın ${joinAnd(list.map((v) => (v > 0 ? dayEnding(v) : v === -1 ? 'son günü' : `sondan ${-v}. günü`)))}`;
  }

  /** The rule in one sentence (l), e.g. “Her 2 haftada bir; pazartesi ve cuma; 09:00 · bitiş 31.12.2027”. */
  function describe(when) {
    if (!when) return 'Tarihsiz (hatırlatma yok)';
    const rule = when.rule;
    if (!rule) return `Bir kez: ${dateText(when.start)} ${when.times[0]}`;
    const unit = { hourly: 'saat', daily: 'gün', weekly: 'hafta', monthly: 'ay', yearly: 'yıl' }[rule.freq];
    const per = { hourly: 'saatte', daily: 'günde', weekly: 'haftada', monthly: 'ayda', yearly: 'yılda' }[rule.freq];
    const parts = [rule.interval === 1 ? `Her ${unit}` : `${rule.interval} ${per} bir`];
    if (rule.days === 'weekdays') parts.push('yalnızca hafta içi');
    if (rule.days === 'weekend') parts.push('yalnızca hafta sonu');
    if (rule.freq === 'weekly') {
      const days = rule.byDay && rule.byDay.length ? rule.byDay : [weekday(dayNum(when.start))];
      parts.push(joinAnd(days.map((d) => DAY_NAMES[d])));
    }
    if (rule.freq === 'yearly') {
      const months = rule.byMonth && rule.byMonth.length ? rule.byMonth : [ymd(dayNum(when.start)).m];
      parts.push(`${joinAnd(months.map((m) => MONTH_NAMES[m - 1]))} aylarında`.replace(/^(\S+) aylarında$/, '$1 ayında'));
    }
    if (rule.freq === 'monthly' || rule.freq === 'yearly') parts.push(monthDaysText(rule, when.start));
    if (rule.freq === 'hourly' && rule.window) parts.push(`${rule.window.from}–${rule.window.to} arasında`);
    else if (rule.freq === 'hourly') parts.push(`ilk ${dateText(when.start)} ${when.times[0]}`);
    else parts.push(joinAnd(when.times));
    if ((rule.freq === 'monthly' || rule.freq === 'yearly') && rule.monthMode === 'days' && (rule.byMonthDay || []).some((v) => v > 28)) {
      parts.push(rule.missing === 'skip' ? 'o gün olmayan aylarda atlanır' : 'o gün olmayan aylarda ayın son günü');
    }
    if (rule.weekend === 'fri') parts.push('hafta sonuna denk gelirse önceki cuma');
    if (rule.weekend === 'mon') parts.push('hafta sonuna denk gelirse sonraki pazartesi');
    if (rule.afterDone) parts.push('her “Yapıldı”dan sonra yeniden sayılır');
    if (rule.end.kind === 'until') parts.push(`bitiş ${dateText(rule.end.until)}`);
    if (rule.end.kind === 'count') parts.push(`${rule.end.count} kez`);
    if (when.ex.length) parts.push(`${when.ex.length} tarih hariç`);
    return parts.join(' · ');
  }

  /* ---------------------------------------------------------------- the book */

  /**
   * The reminders over a store of records (the service worker gives it the IndexedDB store; the
   * tests a Map). Writes are made one after another; every change adds its events to the log. A
   * record this profile's key cannot read is neither written over nor deleted.
   * @param {{ backend: { all(prefix), get(key), put(key, value), del(key) }, sealVerified, open,
   *           now?: Function, newId?: Function }} deps
   */
  function createReminderBook(deps) {
    const { backend, sealVerified, open } = deps;
    const now = deps.now || (() => Date.now());
    const newId = deps.newId || (() => root.crypto.randomUUID());
    let chain = Promise.resolve();
    let seq = 0;
    const serial = (fn) => {
      const job = chain.then(fn);
      chain = job.catch(() => {});
      return job;
    };

    async function records() {
      return (await backend.all(PREFIX)).map((e) => e.value).filter((r) => r && isId(r.id));
    }

    async function list() {
      const reminders = [];
      let unreadable = 0;
      for (const r of await records()) {
        const x = await fromRecord(r, open);
        if (!x) continue;
        if (x.unreadable) unreadable += 1;
        else reminders.push(x);
      }
      return { reminders, unreadable };
    }

    async function counts() {
      const all = [];
      for (const r of await records()) all.push(countable(r, await fromRecord(r, open)));
      return countsOf(all, now());
    }

    /** Records of earlier builds, whose digests stood beside the sealed part, are written anew. */
    function sealDigests() {
      return serial(async () => {
        for (const r of await records()) {
          if (!('c' in r) && !('d' in r)) continue;
          const rem = await fromRecord(r, open);
          if (rem && !rem.unreadable) await backend.put(PREFIX + rem.id, await toRecord(rem, sealVerified));
        }
      });
    }

    /** Log keys sort by time: hkay:<13-digit ms>-<4-digit sequence>-<id>. */
    let lastKeyMs = -1;
    async function addEvents(rem, events, at) {
      if (!events.length) return;
      // The clock set back: the keys go on from the last one, or the separate file would never take these
      // lines (the time told is in `at`)
      if (lastKeyMs < 0) lastKeyMs = (await backend.all(LOG_PREFIX)).reduce((m, e) => Math.max(m, Number(String(e.key).slice(LOG_PREFIX.length, LOG_PREFIX.length + 13)) || 0), 0);
      const keyMs = at > lastKeyMs ? at : lastKeyMs + 1;
      lastKeyMs = keyMs;
      for (const e of events) {
        seq = (seq + 1) % 10000;
        const id = newId();
        const key = `${LOG_PREFIX}${pad(keyMs, 13)}-${pad(seq, 4)}-${id}`;
        const secret = { ev: e.ev, title: rem.title, occ: e.occ || '', occAt: e.occAt || 0, detail: e.detail || '' };
        await backend.put(key, { v: VERSION, id, at, r: rem.id, enc: await sealVerified(secret) });
      }
    }

    async function readOne(id) {
      if (!isId(id)) throw fail('Hatırlatıcı bulunamadı.', 'NOT_FOUND');
      const rec = await backend.get(PREFIX + id);
      if (!rec) throw fail('Hatırlatıcı bulunamadı; silinmiş olabilir.', 'NOT_FOUND');
      const rem = await fromRecord(rec, open);
      if (!rem || rem.unreadable) throw fail('Hatırlatıcı bu Chrome profilinin anahtarıyla okunamadı; değiştirilmedi.', 'UNREADABLE');
      return rem;
    }

    async function write(step, at) {
      await backend.put(PREFIX + step.rem.id, await toRecord(step.rem, sealVerified));
      // The answer is kept by now: told as failed for a line of the log, it would be given twice
      await addEvents(step.rem, step.events, at).catch(() => {});
      return step.rem;
    }

    /** A new reminder (no id) or an edit of one. */
    function save(input) {
      return serial(async () => {
        const inp = input && typeof input === 'object' ? input : {};
        const t = now();
        const prev = inp.id ? await readOne(String(inp.id)) : null;
        const { id: _id, ...fields } = inp;
        return write(applyEdit(prev, fields, t, prev ? prev.id : newId()), t);
      });
    }

    const ACTIONS = { done, skip, stop, restart };
    const ANSWERS = new Set(['done', 'skip', 'snooze']);

    /** An answer to a reminder: done, snooze (amount, unit), skip, stop, restart. */
    function act(id, action, opts = {}) {
      return serial(async () => {
        const t = now();
        const rem = await readOne(id);
        // The page answers the time it shows: answered elsewhere meanwhile, the next one is not answered with it
        if (opts.occ && ANSWERS.has(action) && (!rem.occ || rem.occ.key !== opts.occ)) throw fail('Bu hatırlatma bu arada değişti ya da yanıtlandı; liste yenilendi.', 'ANSWERED');
        let step;
        if (action === 'snooze') step = snooze(rem, t, opts.amount, opts.unit);
        else if (ACTIONS[action]) step = ACTIONS[action](rem, t);
        else throw fail('Geçersiz istek.');
        return write(step, t);
      });
    }

    function remove(id) {
      return serial(async () => {
        const t = now();
        const rem = await readOne(id);
        await backend.del(PREFIX + rem.id);
        await addEvents(rem, [{ ev: 'deleted' }], t);
        return { removed: true };
      });
    }

    /** A note was deleted: its link is taken away from the reminders bound to it (they stay). */
    function unlinkNote(noteId) {
      return serial(async () => {
        const t = now();
        let changed = 0;
        for (const r of await records()) {
          const rem = await fromRecord(r, open);
          if (!rem || rem.unreadable || !rem.links.notes.some((n) => n.id === noteId)) continue;
          const step = dropNote(rem, noteId, t);
          if (!step) continue;
          await write(step, t);
          changed += 1;
        }
        return { changed };
      });
    }

    /**
     * Every active reminder at this moment (the alarm rang, the browser started): missed times are
     * logged and the times that came are rung. Returns { rung: [{ rem, late }], wake } — wake: when
     * to look again (0: nothing waits).
     */
    function settleAll() {
      return serial(async () => {
        const t = now();
        const rung = [];
        let wake = 0;
        for (const r of await records()) {
          if (r.st !== 'active') continue;
          const rem = await fromRecord(r, open);
          if (!rem || rem.unreadable) continue;
          const step = settle(rem, t);
          const cur = step.rem || rem;
          try {
            if (step.rem) await write(step, t);
          } catch {
            // This one is tried again in a minute; the others are shown now
            if (!wake || t + 60000 < wake) wake = t + 60000;
            continue;
          }
          if (step.ring) rung.push({ rem: cur, late: step.late });
          const w = wakeAt(cur);
          if (w && (!wake || w < wake)) wake = w;
        }
        return { rung, wake };
      });
    }

    /** The reminders whose time has come, at this moment. */
    async function due() {
      const t = now();
      const { reminders } = await list();
      return reminders.filter((r) => isDue(r, t)).sort((a, b) => alertAt(a) - alertAt(b));
    }

    /**
     * The log, newest first: { entries: [{ key, at, r, ev, title, occ, occAt, detail }], unreadable,
     * more } — `before`: the key to go on from; `after`: only entries after this key, oldest first
     * (the separate CSV file).
     */
    async function log(opts = {}) {
      const limit = int(opts.limit, 1, 100000, 200);
      let all = (await backend.all(LOG_PREFIX)).filter((e) => e && e.value && typeof e.key === 'string');
      all.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      if (opts.after !== undefined) all = all.filter((e) => e.key > String(opts.after || ''));
      else {
        all.reverse();
        if (opts.before) all = all.filter((e) => e.key < String(opts.before));
      }
      const page = all.slice(0, limit);
      const entries = [];
      let unreadable = 0;
      for (const e of page) {
        let s;
        try {
          s = await open(e.value.enc);
        } catch {
          unreadable += 1;
          continue;
        }
        const x = s && typeof s === 'object' ? s : {};
        entries.push({ key: e.key, at: Number(e.value.at) || 0, r: e.value.r, ev: EVENTS[x.ev] ? x.ev : 'edited', title: str(x.title, 300), occ: typeof x.occ === 'string' ? x.occ : '', occAt: Number(x.occAt) || 0, detail: str(x.detail, 300) });
      }
      return { entries, unreadable, more: all.length > limit, last: page.length ? page[page.length - 1].key : '' };
    }

    /** Deletes the whole log (the user asked on the page); the reminders stay. */
    function clearLog() {
      return serial(async () => {
        const all = await backend.all(LOG_PREFIX);
        for (const e of all) await backend.del(e.key);
        return { removed: all.length };
      });
    }

    /** Runs fn when no write of the book is under way, and holds the next ones until it ends (a restore). */
    const exclusive = (fn) => serial(fn);

    return { list, counts, save, act, remove, unlinkNote, settleAll, due, log, clearLog, exclusive, sealDigests };
  }

  /* ---------------------------------------------------------------- choices */

  /** The name of the separate log file, in the folder the user chose. */
  const LOG_FILE_NAME = 'katip-hatirlatici-kaydi.csv';

  /**
   * The choices of the reminders (chrome.storage.local; no personal data): the time a new reminder
   * gets (09:00), the snooze offered (6 hours), desktop notification and its title hidden, “remind
   * while Chrome is closed” (the optional `background` permission), a small Kâtip window when there
   * is no notification, whether the notification permission and the separate log were asked, and
   * whether the separate log file is written.
   */
  function cleanPrefs(p) {
    const x = p && typeof p === 'object' ? p : {};
    return {
      time: isTime(x.time) ? x.time : '09:00',
      snoozeAmount: int(x.snoozeAmount, 1, 9999, 6),
      snoozeUnit: x.snoozeUnit === 'd' ? 'd' : 'h',
      desktop: x.desktop === true,
      hideTitle: x.hideTitle === true,
      background: x.background === true,
      smallWindow: x.smallWindow === true,
      notifyAsked: x.notifyAsked === true,
      logAsked: x.logAsked === true,
      logFile: x.logFile === true
    };
  }

  /* ---------------------------------------------------------------- the separate log file */

  const CSV_HEAD = ['Zaman', 'Olay', 'Hatırlatıcı', 'Tekrarın zamanı', 'Ayrıntı'];

  function csvCell(v) {
    const s = String(v === undefined || v === null ? '' : v);
    // A cell Excel would read as a formula is written as text.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  }

  function stamp(ms) {
    if (!ms) return '';
    const t = new Date(ms);
    return `${pad(t.getDate())}.${pad(t.getMonth() + 1)}.${t.getFullYear()} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
  }

  /**
   * Lines of the separate log file (katip-hatirlatici-kaydi.csv): UTF-8, “;” between cells (Excel in
   * Turkish opens it), CRLF. Only the time, the event, the title, the time of the repeat and the
   * detail are written; the description and what the reminder is about are not, nor the words of a note
   * that was deleted (they are kept only encrypted).
   */
  function csvLines(entries, withHead) {
    const rows = withHead ? [CSV_HEAD] : [];
    for (const e of entries) rows.push([stamp(e.at), EVENTS[e.ev] || e.ev, e.title, stamp(e.occAt), e.ev === 'unlinked' ? 'Not silindi' : e.detail]);
    return rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + (rows.length ? '\r\n' : '');
  }

  const exported = {
    PREFIX,
    LOG_PREFIX,
    VERSION,
    LATE_MS,
    EVENTS,
    DAY_NAMES,
    MONTH_NAMES,
    CSV_HEAD,
    isHash,
    isId,
    dayNum,
    isoOf,
    weekday,
    momentOf,
    localDay,
    keyOfMoment,
    cleanRule,
    cleanWhen,
    cleanLinks,
    series,
    firstFrom,
    lastBetween,
    preview,
    afterDoneNext,
    applyEdit,
    done,
    snooze,
    snoozeLimit,
    skip,
    stop,
    restart,
    settle,
    wakeAt,
    dropNote,
    alertAt,
    isDue,
    isRepeating,
    toRecord,
    fromRecord,
    countsOf,
    sections,
    matches,
    dayEnding,
    presets,
    presetOf,
    describe,
    dateText,
    createReminderBook,
    LOG_FILE_NAME,
    cleanPrefs,
    snoozeText,
    csvLines,
    csvCell
  };

  ns.reminders = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
