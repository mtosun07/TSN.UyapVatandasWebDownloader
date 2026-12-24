(function initUyapCaseWatch(root) {
  'use strict';

  /*
   * Watching cases for new documents: the list of watched cases, when each of them is due,
   * and the check under way.
   *
   * The list is kept on this computer (chrome.storage.local) until the user takes the cases out of
   * it. A case is due again at its own time of day (time, “17:30” by default) once its own number of
   * days (every) has passed since its last check, counted in calendar days of this computer's time
   * zone: “every day” makes a case checked yesterday at any hour due today at its time. The moment is
   * kept as such (due, milliseconds since 1970 UTC), so that a later change of the computer's clock
   * or time zone does not move it. A check is never started by itself: at the start of a UYAP session the page asks, and the user
   * starts it (or from the watch page / the popup). The check runs in a UYAP tab and opens the due
   * cases one after another through their queries; what it is doing is kept in the session memory
   * (chrome.storage.session) so that the tab goes on with it after the portal reloads the page.
   *
   * Only the service worker writes both records: the UYAP tab, the watch page, the popup and the
   * queue page send it actions (MSG.WATCH_ACTION) and applyAction gives the next state. Neither
   * record holds an evrak_id: a case is its hash, the query it is found with, the year and number of
   * its esas no (to look it up by them when the query no longer lists it) and its title as the portal
   * names it (“2024/999 - … Mahkemesi - … Dosyası”; kept sealed with the device key together with the
   * esas no and the query, shared/secure-store.js). An esas no alone does not tell a case: the same
   * number is used by other courts, other yargı türleri, and in one court by other kinds of file.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const WATCH_VERSION = 2;
  // chrome.storage.local: the list of watched cases
  const LIST_KEY = 'katip_dava_takibi_v2';
  // chrome.storage.session: the check under way
  const RUN_KEY = 'katip_takip_denetimi';
  // chrome.storage.session: when a logged-in portal page was last loaded, whether the user was asked
  const PORTAL_KEY = 'katip_uyap_oturumu';
  // chrome.storage.session: the reminder answered with “Tamam” in this browser session
  const REMIND_KEY = 'katip_takip_hatirlatma';
  // chrome.storage.session: what the last check found (counts only), shown on every page of the extension
  const RESULT_KEY = 'katip_takip_sonucu';
  // chrome.storage.local: the list of cases — one-way hashes only, counts by yargı türü, choices
  const CASE_LIST_KEY = 'katip_dava_listesi_v1';
  // chrome.storage.session: the rows of the list as last read (court, esas no, kind, dates, status,
  // role): they make up the case's title. On the disk the background keeps them sealed only (keptRowsOf).
  const CASE_ROWS_KEY = 'katip_dava_listesi_satirlari';
  // The minute-based watch of earlier builds (session memory); cleared when seen
  const OLD_SESSION_KEY = 'katip_dava_takibi';

  /**
   * Days between two checks of a case: offered choices, the default, the bounds of one typed in.
   * Portal load principle (CONTRIBUTING.md): a check is never started by itself and a case is checked
   * at most once a day, which keeps the requests at the level of a person using the portal. These
   * bounds are chosen on purpose and are not to be lowered.
   */
  const EVERY_PRESETS = Object.freeze([1, 2, 7]);
  const DEFAULT_EVERY_DAYS = 1;
  const MIN_EVERY_DAYS = 1;
  const MAX_EVERY_DAYS = 365;
  // No bound on the number of watched cases: past this many, the pages
  // tell that each check opens every due case and that the load and its responsibility are the user's.
  const MANY_CASES = 20;
  /** The warning shown past MANY_CASES (and before taking cases in past it). */
  function manyCasesText(n) {
    return `${n} dava takip ediliyor. Her denetimde takip süresi dolan her dava portalda tek tek açılır; çok sayıda dava denetimi uzatır ve portala insan kullanımının üzerinde yük bindirebilir. Takip edilen dava sayısının ve takip sıklığının seçimi ile bunun sonuçları kullanıcıya aittir (Kullanıcı sözleşmesi Madde 6.8).`;
  }
  // UYAP ends a session about 30 minutes after the page was last loaded: a logged-in page loaded
  // after a longer gap belongs to a new session.
  const SESSION_GAP_MS = 30 * 60 * 1000;
  // A check whose record has not moved for this long has stopped (its tab went away or hung).
  const RUN_STALE_MS = 10 * 60 * 1000;
  // Times one case may be begun in one check (the page may reload in the middle of it).
  const MAX_CASE_TRIES = 3;
  // The list of cases: at most this many identities are kept for one yargı türü.
  const MAX_LIST_HASHES = 5000;
  // Days between two readings of the list of cases: offered choices (“Ayda bir” is the default).
  const LIST_EVERY_PRESETS = Object.freeze([1, 7, 30]);
  const LIST_DEFAULT_EVERY_DAYS = 30;
  // Records of earlier builds counted days in Türkiye (skipDay 'YYYY-MM-DD'); read only to carry them over.
  const TIME_ZONE = 'Europe/Istanbul';
  // The time of day a case (and the list of cases) is due, as the user chose it in this computer's
  // time zone (17:30 unless chosen otherwise).
  const DEFAULT_TIME = '17:30';

  const CASE_STATUS = Object.freeze({
    // Not looked at yet
    WAITING: 'waiting',
    CHECKED: 'checked',
    // The case could not be opened in its last check
    UNREACHED: 'unreached',
    // The case is not in the list of its query, nor found by its esas no
    MISSING: 'missing'
  });

  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);

  // ---------- Days ----------

  const dayParts = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

  /** The calendar day of a time in Türkiye: 'YYYY-MM-DD' ('' for no time). */
  function dayOf(ms) {
    const t = Number(ms);
    if (!Number.isFinite(t) || t <= 0) return '';
    const p = Object.fromEntries(dayParts.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  }

  /** The day n days after day ('YYYY-MM-DD'). */
  function addDays(day, n) {
    const m = String(day || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(n || 0))).toISOString().slice(0, 10);
  }

  /** Days between two checks: a whole number from 1 to 365, else the default. */
  function cleanEvery(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= MIN_EVERY_DAYS && n <= MAX_EVERY_DAYS ? n : DEFAULT_EVERY_DAYS;
  }

  function everyText(n) {
    const d = cleanEvery(n);
    if (d === 1) return 'Günde bir';
    if (d === 7) return 'Haftada bir';
    if (d === 30) return 'Ayda bir';
    return `${d} günde bir`;
  }

  // ---------- Time of day and the moment a case is due ----------

  /** Whether v is a time of day as a time field gives it ('HH:MM'). */
  const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '').trim());

  /** A time of day 'HH:MM' (00:00–23:59), else the default. */
  function cleanTime(v) {
    const m = String(v || '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : DEFAULT_TIME;
  }

  /**
   * The moment (ms) `days` calendar days after the day of `base`, at the time of day `time`, both in
   * this computer's time zone (0 when there is no base: due at once). A time the clock skips (a
   * change to summer time) falls on the first minute after it.
   */
  function dueAt(base, days, time) {
    const b = Number(base);
    if (!Number.isFinite(b) || b <= 0) return 0;
    const d = new Date(b);
    const [h, m] = cleanTime(time).split(':').map(Number);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + Number(days || 0), h, m, 0, 0).getTime();
  }

  /** A day of earlier records ('YYYY-MM-DD', Türkiye) as a moment: noon of that day in Türkiye. */
  function legacyDayMs(day) {
    const m = String(day || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 9) : 0;
  }

  /** When a check was left out (“Bu seferlik atla”): skipAt, or skipDay of earlier records. */
  const skipOf = (x) => (x && Number(x.skipAt) > 0 ? Number(x.skipAt) : legacyDayMs(x && x.skipDay));

  /** The moment the time is counted from: the last check (reading), or when it was left out. */
  function baseOf(x) {
    return Math.max(num(x && x.at), skipOf(x));
  }

  /** The day the case's time is counted from ('YYYY-MM-DD' in Türkiye). */
  function baseDayOf(c) {
    return dayOf(baseOf(c));
  }

  const hasDue = (x) => Boolean(x) && typeof x.due === 'number' && Number.isFinite(x.due) && x.due >= 0;

  /** The moment the case is due (0 when it has never been checked: due at once). */
  function dueAtOf(c) {
    if (!c) return 0;
    return hasDue(c) ? c.due : dueAt(baseOf(c), cleanEvery(c.every), c.time);
  }

  /** The day the case is due ('YYYY-MM-DD' in Türkiye; '' when due at once). */
  function dueDayOf(c) {
    return dayOf(dueAtOf(c));
  }

  function isCaseDue(c, now) {
    return Number(now) >= dueAtOf(c);
  }

  /**
   * Puts the due moment in the record (a case, or the list of cases with its own days) after its
   * check, skip, days or time changed; a skipDay of an earlier build becomes skipAt.
   */
  function setDue(x, days = cleanEvery(x.every)) {
    if ('skipDay' in x) {
      if (!(Number(x.skipAt) > 0)) x.skipAt = legacyDayMs(x.skipDay);
      delete x.skipDay;
    }
    x.time = cleanTime(x.time);
    x.due = dueAt(baseOf(x), days, x.time);
  }

  /** A record of an earlier build: no time of day or no due moment kept yet. */
  const needsTime = (x) => Boolean(x) && (typeof x.time !== 'string' || !hasDue(x) || 'skipDay' in x);

  /** '19.12.2026 17:30' of a moment in this computer's time zone ('' for none). */
  function momentText(ms) {
    const t = Number(ms);
    if (!Number.isFinite(t) || t <= 0) return '';
    const d = new Date(t);
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  // ---------- The list ----------

  /** { yil, sira } of an esas no such as “2024/123” (“2024/123 Esas” and the like), else null. */
  function esasOf(text) {
    const m = String(text || '').match(/(?:^|\D)((?:19|20)\d{2})\s*\/\s*(\d{1,9})(?!\d)/);
    return m ? { yil: m[1], sira: String(Number(m[2])) } : null;
  }

  function cleanEsas(fb) {
    if (!fb || typeof fb !== 'object') return null;
    const yil = String(fb.yil || '');
    const sira = String(fb.sira || '');
    return /^(19|20)\d{2}$/.test(yil) && /^\d{1,9}$/.test(sira) ? { yil, sira } : null;
  }

  function isValidWatch(w) {
    return Boolean(w && typeof w === 'object' && w.v === WATCH_VERSION && Array.isArray(w.cases) && w.cases.length > 0 &&
      Array.isArray(w.queries));
  }

  const findCase = (w, h) => (w && Array.isArray(w.cases) ? w.cases.find((c) => c.h === h) || null : null);

  function dueCases(w, now) {
    return isValidWatch(w) ? w.cases.filter((c) => isCaseDue(c, now)) : [];
  }

  /** What the list holds now: counts by status, due cases, new documents, changes of status. */
  function summaryOf(w, now) {
    const out = { total: 0, due: 0, checked: 0, unreached: 0, missing: 0, waiting: 0, newDocs: 0, withNew: 0, changed: 0 };
    if (!isValidWatch(w)) return out;
    out.total = w.cases.length;
    for (const c of w.cases) {
      out[c.status] = (out[c.status] || 0) + 1;
      out.newDocs += num(c.newCount);
      if (num(c.newCount) > 0) out.withNew += 1;
      if (isCaseDue(c, now)) out.due += 1;
      if (c.stateChange) out.changed += 1;
    }
    return out;
  }

  /*
   * New cases of the queries are reported by one setting for every query: 'off', 'all' or the
   * yargı türleri chosen. A query's kind is its yargı türü (Dosya Sorgulama) or 'danistay'.
   */
  const TYPE_KEY_RE = /^(\d{1,4}|danistay)$/;
  const portalDefs = (ns.portal && ns.portal.definitions) || (typeof require === 'function' ? require('../portal/definitions.js') : null);
  const TYPE_FIELD = portalDefs ? portalDefs.QUERY.ESAS_FIELDS.TYPE : '';

  /** The name of a yargı türü (“Hukuk”, “Danıştay”); one the portal adds later by its value. */
  function typeNameOf(key) {
    const names = (portalDefs && portalDefs.QUERY.TYPE_NAMES) || {};
    return key ? names[key] || `Yargı türü ${key}` : '';
  }

  /** The yargı türü of a watched case (its query's), '' when not known. */
  function kindOf(list, c) {
    const q = c && list && Array.isArray(list.queries) ? list.queries[c.q] : null;
    return typeNameOf(typeKeyOf(q));
  }

  /**
   * The name of a case whose title is not known (a record of an earlier build, before its case was
   * opened again): what is known of it, the missing parts told as such — never a name made up, never
   * an esas no alone (“Danıştay · daire adı henüz bilinmiyor · 2022/9999”).
   */
  function partialName(kind, no) {
    const k = String(kind || '').trim();
    const n = String(no || '').trim();
    return [
      k || 'yargı türü henüz bilinmiyor',
      k === 'Danıştay' ? 'daire adı henüz bilinmiyor' : 'mahkeme adı henüz bilinmiyor',
      n || 'esas no henüz bilinmiyor'
    ].join(' · ');
  }

  /** A title as the portal names a case (kept up to 400 characters), '' for none. */
  const cleanTitle = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 400) : '');

  /**
   * The name of a watched case: its title as the portal names it (court, esas no and type of file),
   * else what the watch keeps of it with the missing parts told (partialName).
   */
  function caseNameOf(list, c) {
    if (!c) return partialName('', '');
    if (cleanTitle(c.title)) return cleanTitle(c.title);
    return partialName(kindOf(list, c), c.esas ? `${c.esas.yil}/${c.esas.sira}` : '');
  }

  /** Whether the watch knows the case's title (else its name has missing parts). */
  const hasTitle = (c) => Boolean(c && cleanTitle(c.title));

  function typeKeyOf(query) {
    if (!query || typeof query !== 'object') return '';
    if (query.menu === 'danistay') return 'danistay';
    const t = String((TYPE_FIELD && query.fields && query.fields[TYPE_FIELD]) || '');
    return TYPE_KEY_RE.test(t) ? t : '';
  }

  function cleanScope(scope) {
    if (scope === 'all') return 'all';
    if (Array.isArray(scope)) {
      const keys = [...new Set(scope.map(String).filter((k) => TYPE_KEY_RE.test(k)))];
      return keys.length ? keys : 'off';
    }
    return 'off';
  }

  function scopeCovers(scope, query) {
    const s = cleanScope(scope);
    if (s === 'off') return false;
    const key = typeKeyOf(query);
    return Boolean(key) && (s === 'all' || s.includes(key));
  }

  // The per-query lists of new cases are not kept any more: the list of cases took their place.
  // A case of an earlier build gets the default time of day; the day it was due stays.
  function copyWatch(w, now) {
    const { lists, ...rest } = w;
    return {
      ...rest,
      cases: w.cases.map((c) => {
        const x = { ...c };
        if (needsTime(x)) setDue(x);
        return x;
      }),
      queries: w.queries.slice(),
      updatedAt: now
    };
  }

  /**
   * Cases [{ h, q, no, esas }] (q: index in queries) become entries of the list; queries already in
   * it are used again. Gives the cases added.
   */
  function addCases(w, cases, queries, every, time) {
    const qs = Array.isArray(queries) ? queries : [];
    const map = new Map();
    const added = [];
    for (const c of Array.isArray(cases) ? cases : []) {
      if (!c || typeof c.h !== 'string' || !c.h || findCase(w, c.h) || !qs[c.q]) continue;
      if (!map.has(c.q)) {
        const sig = JSON.stringify(qs[c.q]);
        let i = w.queries.findIndex((x) => JSON.stringify(x) === sig);
        if (i < 0) i = w.queries.push(qs[c.q]) - 1;
        map.set(c.q, i);
      }
      const entry = {
        h: c.h,
        q: map.get(c.q),
        esas: cleanEsas(c.esas) || esasOf(c.no),
        // The case's title as the portal names it (checked against h by the service worker)
        title: cleanTitle(c.title),
        every: cleanEvery(c.every || every),
        // The time of day it is due ('HH:MM', this computer's time zone) and the moment (0: at once)
        time: cleanTime(c.time || time),
        due: 0,
        status: CASE_STATUS.WAITING,
        newCount: 0,
        total: 0,
        at: 0,
        skipAt: 0,
        misses: 0,
        error: '',
        baseline: false,
        // The case's status as the portal's list shows it (“Açık”, “Kapalı ( … )”, “İstinafta” …), and
        // its last change not yet seen by the user ({ from, to, at })
        state: cleanState(c.state),
        stateChange: null
      };
      w.cases.push(entry);
      added.push(entry);
    }
    return added;
  }

  /** Queries no case uses any more are taken out. */
  function dropUnusedQueries(w) {
    const used = [...new Set(w.cases.map((c) => c.q))].sort((a, b) => a - b);
    const remap = new Map(used.map((q, i) => [q, i]));
    w.queries = used.map((q) => w.queries[q]);
    for (const c of w.cases) c.q = remap.get(c.q);
  }

  function removeCases(w, hs) {
    const set = new Set(hs);
    const before = w.cases.length;
    w.cases = w.cases.filter((c) => !set.has(c.h));
    if (w.cases.length === before) return null;
    if (!w.cases.length) return undefined;
    dropUnusedQueries(w);
    return w;
  }

  /**
   * The list after an action, undefined when the list is removed, or null when the action does not
   * apply.
   *   add       { cases, queries, every, time }  cases taken into the list;
   *                                        a case may carry its status (state)
   *   remove    { h } / drop { hs }        cases taken out (“Takipten çıkar”, “Takibi bırak”)
   *   every     { h, days }                days between two checks of a case
   *   time      { h, time }                the time of day the case is due ('HH:MM')
   *   skip      { hs }                     the check of these due cases is left out this time
   *                                        (“Bu seferlik atla”): due again a period later, at its time
   *   times                                cases of an earlier build get their time of day
   *   result    { h, outcome, newCount, total, baseline, error, title }  what a check of the case
   *                                        found (title: the case's, when the watch has none yet)
   *   titles    { items: [{ h, title }] }  titles of cases the watch has none of (records of earlier
   *                                        builds); each checked against h by the service worker
   *   seen      { h }                      the case's new documents were downloaded (its list of
   *                                        known documents was saved): none is new any more
   *   states    { items: [{ h, state }] }  statuses read from a list of the portal: a changed one
   *                                        is noted (stateChange) until the user has seen it
   *   stateSeen { hs }                     the changes of these cases were seen (all when no hs)
   *   clear                                the list is removed
   */
  function applyListAction(watch, action, now) {
    const a = action && typeof action === 'object' ? action : {};
    if (a.type === 'add') {
      const w = isValidWatch(watch)
        ? copyWatch(watch, now)
        : { v: WATCH_VERSION, cases: [], queries: [], createdAt: now, updatedAt: now };
      const added = addCases(w, a.cases, a.queries, a.every, a.time);
      return added.length ? w : null;
    }
    if (!isValidWatch(watch)) return null;
    if (a.type === 'clear') return undefined;
    if (a.type === 'times') return watch.cases.some(needsTime) ? copyWatch(watch, now) : null;

    const w = copyWatch(watch, now);
    const c = a.h ? findCase(w, a.h) : null;

    switch (a.type) {
      case 'remove':
        return c ? removeCases(w, [c.h]) : null;

      case 'drop':
        return removeCases(w, Array.isArray(a.hs) ? a.hs : []);

      case 'every': {
        const n = Number(a.days);
        if (!c || !Number.isInteger(n) || n < MIN_EVERY_DAYS || n > MAX_EVERY_DAYS || c.every === n) return null;
        c.every = n;
        setDue(c);
        return w;
      }

      case 'time': {
        if (!c || !isTime(a.time) || c.time === cleanTime(a.time)) return null;
        c.time = cleanTime(a.time);
        setDue(c);
        return w;
      }

      case 'skip': {
        const set = new Set(Array.isArray(a.hs) ? a.hs : []);
        let changed = false;
        for (const x of w.cases) {
          if (!set.has(x.h) || !isCaseDue(x, now)) continue;
          x.skipAt = now;
          setDue(x);
          changed = true;
        }
        return changed ? w : null;
      }

      case 'titles': {
        let changed = false;
        for (const it of Array.isArray(a.items) ? a.items : []) {
          const x = it && typeof it.h === 'string' ? findCase(w, it.h) : null;
          if (!x || hasTitle(x) || !cleanTitle(it.title)) continue;
          x.title = cleanTitle(it.title);
          changed = true;
        }
        return changed ? w : null;
      }

      case 'result': {
        if (!c || !Object.values(CASE_STATUS).includes(a.outcome) || a.outcome === CASE_STATUS.WAITING) return null;
        if (!hasTitle(c) && cleanTitle(a.title)) c.title = cleanTitle(a.title);
        c.status = a.outcome;
        c.error = String(a.error || '').slice(0, 600);
        if (a.outcome === CASE_STATUS.CHECKED) {
          c.newCount = num(a.newCount);
          c.total = num(a.total);
          c.at = now;
          setDue(c);
          c.misses = 0;
          c.baseline = Boolean(a.baseline) || Boolean(c.baseline && c.total);
        } else if (a.outcome === CASE_STATUS.UNREACHED) {
          c.misses = num(c.misses) + 1;
        } else {
          c.misses = 0;
        }
        return w;
      }

      case 'seen':
        if (!c || !c.newCount) return null;
        c.newCount = 0;
        return w;

      case 'states': {
        let changed = false;
        for (const it of Array.isArray(a.items) ? a.items : []) {
          const x = it && findCase(w, it.h);
          const s = cleanState(it && it.state);
          if (!x || !s || x.state === s) continue;
          // The first reading only notes the status; a later different one is a change.
          // Back to what the user last saw, nothing has changed.
          const from = x.stateChange ? x.stateChange.from : x.state;
          if (x.state) x.stateChange = from === s ? null : { from, to: s, at: now };
          x.state = s;
          changed = true;
        }
        return changed ? w : null;
      }

      case 'stateSeen': {
        const set = Array.isArray(a.hs) ? new Set(a.hs) : null;
        let changed = false;
        for (const x of w.cases) {
          if (!x.stateChange || (set && !set.has(x.h))) continue;
          x.stateChange = null;
          changed = true;
        }
        return changed ? w : null;
      }

      default:
        return null;
    }
  }

  /** A status as the portal's list shows it, in one line (a few words; '' when there is none). */
  function cleanState(s) {
    return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
  }

  // ---------- The list of cases ----------

  /*
   * “Tüm davaların listesini al”: Dosya Sorgulama is queried for every chosen yargı türü (court:
   * Tümü). The portal lists open and closed cases together; the UYAP tab tells them apart and gives
   * each row's hash and whether it is closed. Kept for good: the hashes by yargı türü (open/closed),
   * the counts, when the list was read, the choices; what changed since the user last looked. The
   * rows themselves (they make up the case titles) are kept only in the session memory, by the
   * service worker.
   */
  const CASE_LIST_VERSION = 1;

  function cleanListEvery(v) {
    const n = Number(v);
    return Number.isInteger(n) && n >= MIN_EVERY_DAYS && n <= MAX_EVERY_DAYS ? n : LIST_DEFAULT_EVERY_DAYS;
  }

  function cleanTypes(types) {
    if (Array.isArray(types)) {
      const keys = [...new Set(types.map(String).filter((k) => TYPE_KEY_RE.test(k)))];
      return keys.length ? keys : 'all';
    }
    return 'all';
  }

  /** Which cases of the list are kept and shown: every one, the open ones, or those not open. */
  const KEEPS = Object.freeze(['all', 'open', 'closed']);
  const cleanKeep = (k) => (KEEPS.includes(k) ? k : 'all');
  const keeps = (keep, closed) => keep === 'all' || (keep === 'closed') === Boolean(closed);

  function isValidCaseList(l) {
    return Boolean(l && typeof l === 'object' && l.v === CASE_LIST_VERSION && l.byType && typeof l.byType === 'object');
  }

  function newCaseList(now) {
    return { v: CASE_LIST_VERSION, on: true, every: LIST_DEFAULT_EVERY_DAYS, time: DEFAULT_TIME, due: 0, types: 'all', keep: 'all', at: 0, skipAt: 0, byType: {}, changes: emptyChanges(), createdAt: now, updatedAt: now };
  }

  const emptyChanges = () => ({ at: 0, fresh: [], closed: [], gone: [] });

  /**
   * The yargı türleri to read: the chosen ones, or every kind the Dosya Sorgulama form offers
   * (offered) and Danıştay (a menu of its own).
   */
  function listKeysOf(l, offered) {
    const types = isValidCaseList(l) ? cleanTypes(l.types) : 'all';
    if (types !== 'all') return types;
    // Not known yet (the form is not on screen): told when it is (listKeys)
    if (!Array.isArray(offered)) return [];
    return [...new Set([...offered.map(String).filter((k) => /^\d{1,4}$/.test(k)), 'danistay'])];
  }

  /** The moment the list is due to be read again (0 when it has never been read: due at once). */
  function caseListDueAt(l) {
    if (!isValidCaseList(l)) return 0;
    return hasDue(l) ? l.due : dueAt(baseOf(l), cleanListEvery(l.every), l.time);
  }

  function isCaseListDue(l, now) {
    if (!isValidCaseList(l) || !l.on) return false;
    // Only its choices were set so far: read for the first time when the user asks for it
    if (!Number(l.at) && !Number(l.skipAt)) return false;
    return Number(now) >= caseListDueAt(l);
  }

  /** The day the list is due ('YYYY-MM-DD' in Türkiye; '' when due at once). */
  function caseListDueDay(l) {
    return dayOf(caseListDueAt(l));
  }

  const setListDue = (l) => setDue(l, cleanListEvery(l.every));

  /**
   * The next moment a watched case or the list of cases falls due after now (0 when none will): the
   * alarm is set for it.
   */
  function nextDueAt(w, l, now) {
    const t = Number(now);
    const at = [];
    if (isValidWatch(w)) for (const c of w.cases) at.push(dueAtOf(c));
    if (isValidCaseList(l) && l.on) at.push(caseListDueAt(l));
    const later = at.filter((x) => x > t);
    return later.length ? Math.min(...later) : 0;
  }

  /**
   * Of the due cases (hashes) and the list, the latest moment one of them fell due: within one UYAP
   * session the page asks again only about what fell due after it last asked.
   */
  function latestDueAt(w, hs, l, listDue) {
    const set = new Set(Array.isArray(hs) ? hs : []);
    let latest = 0;
    if (isValidWatch(w)) for (const c of w.cases) if (set.has(c.h)) latest = Math.max(latest, dueAtOf(c));
    if (listDue) latest = Math.max(latest, caseListDueAt(l));
    return latest;
  }

  /** Counts of the list now: open and closed cases (by kind and in all), what changed. */
  /**
   * The rows of the list as they are kept on the disk (sealed): the last reading of every yargı türü, and the
   * names of the cases the list or its untold changes hold; no name of a case gone from both. rows.out: cases
   * hidden through Kâtip, whose names go at once.
   */
  function keptRowsOf(rows, list) {
    const r = rows && typeof rows === 'object' ? rows : {};
    const byType = r.byType && typeof r.byType === 'object' ? r.byType : {};
    const out = new Set(Array.isArray(r.out) ? r.out : []);
    const listed = new Set(Object.values(byType).flatMap((t) => ((t && t.rows) || []).map((x) => x.h)));
    const ch = (list && list.changes) || {};
    const told = [...(ch.fresh || []), ...(ch.closed || []), ...(ch.gone || [])].map((x) => x.h).filter((h) => !out.has(h));
    const titles = {};
    for (const h of new Set([...listed, ...told])) if (r.titles && r.titles[h]) titles[h] = r.titles[h];
    return { byType, titles };
  }

  function caseListSummary(l) {
    const out = { open: 0, closed: 0, byType: {}, fresh: 0, closedNew: 0, gone: 0, more: [], keep: 'all' };
    if (!isValidCaseList(l)) return out;
    // The hashes of both kinds are kept (a case closing is told whatever is kept); the counts follow the choice.
    const keep = (out.keep = cleanKeep(l.keep));
    for (const [key, t] of Object.entries(l.byType)) {
      const o = keeps(keep, false) ? (t.open || []).length : 0;
      const c = keeps(keep, true) ? (t.closed || []).length : 0;
      out.byType[key] = { open: o, closed: c, at: t.at || 0, more: Boolean(t.more) };
      out.open += o;
      out.closed += c;
      if (t.more) out.more.push(key);
    }
    const ch = l.changes || emptyChanges();
    out.fresh = ch.fresh.length;
    out.closedNew = ch.closed.length;
    out.gone = ch.gone.length;
    return out;
  }

  /**
   * The list after an action, undefined when it is removed, or null when the action does not apply.
   * Also { diff } of a reading (merge).
   *   choices { on, every, time, types, keep }  the user's choices (the list is made when there is
   *                                    none); time: the time of day it is due ('HH:MM');
   *                                    keep: all / open / closed — which cases are counted, shown and
   *                                    told as new
   *   skip                             the reading is left out this time: due again a period later,
   *                                    at its time
   *   times                            a list of an earlier build gets its time of day
   *   merge   { byType: { key: { rows: [{ h, closed }], more } }, scope }  a reading of these kinds:
   *           new cases (not in the kind's previous reading; told only for the kinds scope covers —
   *           the setting “Yeni açılan davaları bildir”), cases closed since then, cases no longer
   *           listed (not told for a kind whose reading stopped at the portal's limit). The first
   *           reading of a kind is its baseline.
   *   seen                             the user has seen the changes
   *   clear                            the list is removed
   */
  function applyCaseListAction(list, action, now) {
    const a = action && typeof action === 'object' ? action : {};
    const valid = isValidCaseList(list);
    if (a.type === 'clear') return valid ? { list: undefined } : null;
    if (a.type === 'times' && !(valid && needsTime(list))) return null;
    const l = valid
      ? { ...list, byType: Object.fromEntries(Object.entries(list.byType).map(([k, t]) => [k, { ...t }])), changes: { ...emptyChanges(), ...(list.changes || {}) }, updatedAt: now }
      : newCaseList(now);
    // A list of an earlier build gets the default time of day; the day it was due stays.
    if (needsTime(l)) setListDue(l);
    switch (a.type) {
      case 'times':
        return { list: l };
      case 'choices': {
        if ('on' in a) l.on = a.on !== false;
        if ('every' in a) l.every = cleanListEvery(a.every);
        if ('time' in a && isTime(a.time)) l.time = cleanTime(a.time);
        if ('types' in a) l.types = cleanTypes(a.types);
        if ('keep' in a) l.keep = cleanKeep(a.keep);
        if ('every' in a || 'time' in a) setListDue(l);
        return { list: l };
      }
      case 'skip':
        if (!valid || !isCaseListDue(list, now)) return null;
        l.skipAt = now;
        setListDue(l);
        return { list: l };
      case 'seen':
        if (!valid) return null;
        l.changes = emptyChanges();
        return { list: l };
      case 'merge': {
        const byType = a.byType && typeof a.byType === 'object' ? a.byType : {};
        const diff = { fresh: [], closed: [], gone: [], baseline: [] };
        for (const [key, got] of Object.entries(byType)) {
          if (!TYPE_KEY_RE.test(key) || !got || !Array.isArray(got.rows)) continue;
          const open = [];
          const closed = [];
          const seen = new Set();
          for (const r of got.rows) {
            if (!r || typeof r.h !== 'string' || !r.h || seen.has(r.h)) continue;
            seen.add(r.h);
            (r.closed ? closed : open).push(r.h);
          }
          const prev = l.byType[key];
          if (!prev) {
            diff.baseline.push(key);
          } else {
            const wasOpen = new Set(prev.open || []);
            const wasClosed = new Set(prev.closed || []);
            // Read in full now, but cut at the portal's limit before: what was beyond it is not new
            const told = scopeHasKey(a.scope, key) && !(prev.more && !got.more);
            const keep = cleanKeep(l.keep);
            for (const h of open) if (!wasOpen.has(h) && !wasClosed.has(h) && told && keeps(keep, false)) diff.fresh.push({ h, key });
            for (const h of closed) {
              if (wasOpen.has(h)) diff.closed.push({ h, key });
              else if (!wasClosed.has(h) && told && keeps(keep, true)) diff.fresh.push({ h, key, closed: true });
            }
            if (!got.more && !prev.more) {
              for (const h of [...wasOpen, ...wasClosed]) if (!seen.has(h)) diff.gone.push({ h, key, ...(wasOpen.has(h) ? { open: true } : {}) });
            }
          }
          l.byType[key] = { open: open.slice(0, MAX_LIST_HASHES), closed: closed.slice(0, MAX_LIST_HASHES), at: now, more: Boolean(got.more) };
        }
        if (!Object.keys(byType).length) return null;
        l.at = now;
        setListDue(l);
        // Changes add up until the user has seen them.
        const add = (into, items) => {
          const have = new Set(into.map((x) => x.h));
          for (const x of items) if (!have.has(x.h)) into.push(x);
        };
        const ch = l.changes;
        ch.fresh = ch.fresh.slice();
        ch.closed = ch.closed.slice();
        ch.gone = ch.gone.slice();
        // Listed again before the user looked: neither gone nor new. Open again: not closed.
        const listed = new Set();
        const nowOpen = new Set();
        for (const key of Object.keys(byType)) {
          const t = l.byType[key];
          if (!t) continue;
          for (const h of t.open) { listed.add(h); nowOpen.add(h); }
          for (const h of t.closed) listed.add(h);
        }
        const back = new Set(ch.gone.filter((x) => listed.has(x.h)).map((x) => x.h));
        // Open when it went, closed when it came back: that it was closed is told
        for (const x of ch.gone) if (x.open && back.has(x.h) && !nowOpen.has(x.h)) diff.closed.push({ h: x.h, key: x.key });
        ch.gone = ch.gone.filter((x) => !back.has(x.h));
        ch.closed = ch.closed.filter((x) => !nowOpen.has(x.h));
        diff.fresh = diff.fresh.filter((x) => !back.has(x.h));
        add(ch.fresh, diff.fresh);
        add(ch.closed, diff.closed);
        add(ch.gone, diff.gone);
        if (diff.fresh.length || diff.closed.length || diff.gone.length) ch.at = now;
        return { list: l, diff };
      }
      default:
        return null;
    }
  }

  /**
   * Watched cases a full reading of their yargı türü no longer lists: they are
   * taken out of the watch. Only kinds read in full count (not stopped at the portal's limit, the
   * query answered); a case of another kind, or whose query has no kind, stays.
   * @param {object} w      the watch list
   * @param {object} read   { key: [hash, …] } every row of each kind read in full
   * @returns {string[]}    hashes of the cases to take out
   */
  function goneWatched(w, read) {
    if (!isValidWatch(w) || !read || typeof read !== 'object') return [];
    const sets = Object.fromEntries(Object.entries(read).filter(([, hs]) => Array.isArray(hs)).map(([k, hs]) => [k, new Set(hs)]));
    return w.cases.filter((c) => {
      const key = typeKeyOf(w.queries[c.q]);
      return Boolean(key && sets[key] && !sets[key].has(c.h));
    }).map((c) => c.h);
  }

  function scopeHasKey(scope, key) {
    const s = cleanScope(scope);
    return s === 'all' || (Array.isArray(s) && s.includes(String(key)));
  }

  /** The next yargı türü of the check's reading of the list, or ''. */
  function nextListKey(run) {
    if (!isValidRun(run) || !run.list || run.list.ended) return '';
    const done = new Set(run.list.done || []);
    return (run.list.keys || []).find((k) => !done.has(k)) || '';
  }

  // ---------- Cases no longer seen on the portal ----------

  /** Watched cases of the check under way that neither their query nor a search by esas no found. */
  function goneOfRun(run, w) {
    if (!isValidRun(run) || !isValidWatch(w)) return [];
    return run.done.filter((h) => {
      const c = findCase(w, h);
      return Boolean(c && c.status === CASE_STATUS.MISSING);
    });
  }

  /**
   * The text that tells why a case left the watch: name first. Whether a case was hidden is
   * never told: a hidden case, one hidden through Kâtip as well, is
   * told as no longer seen on the portal.
   */
  function removedText(x) {
    const name = (x && cleanTitle(x.title)) || partialName(x && x.kind, x && x.no);
    if (x && x.why === 'list') return `${name}: dava listesinde artık görünmediği için takibi durduruldu.`;
    return `${name}: dava dosyası artık portal üzerinden görüntülenemediği için takibi durduruldu.`;
  }

  // ---------- The check under way ----------

  function isValidRun(r) {
    return Boolean(r && typeof r === 'object' && r.v === WATCH_VERSION && typeof r.id === 'string' && r.id &&
      Number.isInteger(r.tabId) && Array.isArray(r.hs) && Array.isArray(r.done));
  }

  /** A check that goes on (one that has not moved for RUN_STALE_MS has stopped, unless it gave way: away). */
  const isLiveRun = (r, now) => isValidRun(r) && (r.away === true || now - Number(r.updatedAt) < RUN_STALE_MS);

  /**
   * The check that goes on by the record: one that stopped moving is let go, and the check that gave way to
   * it is the one there is (null: none).
   */
  function currentRun(r, now) {
    if (isLiveRun(r, now)) return r;
    const before = r && typeof r === 'object' ? r.before : null;
    return isLiveRun(before, now) ? before : null;
  }

  /** What is left when the reading under way is over: the check that gave way to it, else nothing. */
  const runBefore = (run) => (run && isValidRun(run.before) ? run.before : null);

  /** The case to look at now in the check under way: the one begun, then the next not looked at. */
  function nextCaseOfRun(run, w) {
    if (!isValidRun(run) || !isValidWatch(w)) return null;
    const done = new Set(run.done);
    if (run.current && !done.has(run.current)) {
      const cur = findCase(w, run.current);
      if (cur) return cur;
    }
    for (const h of run.hs) {
      if (done.has(h)) continue;
      const c = findCase(w, h);
      if (c) return c;
    }
    return null;
  }

  /**
   * The state { list, run } after an action, or null when it does not apply. Actions of the list
   * (applyListAction) and of the check:
   *   begin     { id, tabId, hs, reason, listKeys }  a check of these cases starts in the tab (not
   *                                        while another one goes on); listKeys: the list of cases
   *                                        is read first, for these yargı türleri ([] = those the
   *                                        form offers, told by listKeys later)
   *   listKeys  { keys }                   the yargı türleri the form offers (for “Hepsi”)
   *   listDone  { key, ok }                one yargı türü of the list was read (ok: its rows were
   *                                        kept; a failed one is not compared)
   *   listEnd   { text }                   the reading was compared with the last one (text: what
   *                                        it found, for the end of the check)
   *   caseBegin { h }                      the case is being opened
   *   caseEnd   { h, outcome, ... }        the case is done (its result goes into the list)
   *   goneEnd   { hs }                     the cases not found leave the watch; the check ends next
   *   away { id } / back                   the check gave way to a short work / goes on. A reading that
   *                                        begins meanwhile keeps the check in its record (before); the
   *                                        check is the record again when the reading is over
   *   left { tabId }                       its tab is off the portal: it does not move until the user goes on
   *                                        with it, stops it or closes the tab
   *   end / stop { id, all }               the check is over / was stopped (id: that one only, also when it
   *                                        gave way; all: with the one that gave way)
   *   touch                                the check is still alive
   *   retab     { from, to }               Chrome replaced the tab (it discarded it to save memory:
   *                                        the tab keeps its place but gets a new id)
   *   tabClosed { tabId }
   */
  function applyAction(state, action, now) {
    const a = action && typeof action === 'object' ? action : {};
    const list = state && isValidWatch(state.list) ? state.list : null;
    const run = state ? currentRun(state.run, now) : null;
    const copyRun = () => ({ ...run, away: false, hs: run.hs.slice(), done: run.done.slice(), tries: { ...(run.tries || {}) }, ...(run.list ? { list: { ...run.list, keys: run.list.keys.slice(), done: run.list.done.slice(), ok: (run.list.ok || []).slice() } } : {}), updatedAt: now });

    switch (a.type) {
      case 'begin': {
        if ((run && !run.away) || !Number.isInteger(a.tabId) || !a.id) return null;
        const hs = list ? [...new Set((Array.isArray(a.hs) ? a.hs : []).filter((h) => findCase(list, h)))] : [];
        const readList = Array.isArray(a.listKeys);
        if (!hs.length && !readList) return null;
        const r = { v: WATCH_VERSION, id: String(a.id), tabId: a.tabId, hs, done: [], current: '', tries: {}, reason: String(a.reason || ''), startedAt: now, updatedAt: now };
        if (run) r.before = run;
        if (readList) r.list = { keys: [...new Set(a.listKeys.map(String))], done: [], ok: [], told: a.listKeys.length > 0, ended: false, text: '' };
        return { list, run: r };
      }

      case 'listKeys': {
        if (!run || !run.list || run.list.told || !Array.isArray(a.keys)) return null;
        const r = copyRun();
        r.list = { ...run.list, keys: [...new Set(a.keys.map(String))], told: true };
        return { list, run: r };
      }

      case 'listDone': {
        if (!run || !run.list || !run.list.keys.includes(String(a.key)) || run.list.done.includes(String(a.key))) return null;
        const r = copyRun();
        r.list = { ...run.list, done: [...run.list.done, String(a.key)], ok: a.ok ? [...(run.list.ok || []), String(a.key)] : (run.list.ok || []).slice() };
        return { list, run: r };
      }

      case 'listEnd': {
        if (!run || !run.list || run.list.ended) return null;
        const r = copyRun();
        r.list = { ...run.list, ended: true, text: String(a.text || '').slice(0, 400) };
        return { list, run: r };
      }

      case 'caseBegin': {
        if (!run || (a.id && a.id !== run.id) || !findCase(list, a.h) || run.done.includes(a.h)) return null;
        const r = copyRun();
        r.current = a.h;
        r.tries[a.h] = num(r.tries[a.h]) + 1;
        return { list, run: r };
      }

      case 'caseEnd': {
        if (!run || (a.id && a.id !== run.id) || !run.hs.includes(a.h)) return null;
        const next = applyListAction(list, { ...a, type: 'result' }, now);
        const r = copyRun();
        if (!r.done.includes(a.h)) r.done.push(a.h);
        if (r.current === a.h) r.current = '';
        return { list: next === null ? list : next || null, run: r };
      }

      case 'goneEnd': {
        if (!run || run.goneEnded) return null;
        const hs = [...new Set((Array.isArray(a.hs) ? a.hs : []).filter((h) => findCase(list, h)))];
        const next = hs.length ? applyListAction(list, { type: 'drop', hs }, now) : list;
        const r = copyRun();
        r.goneEnded = true;
        r.gone = hs;
        return { list: next === null ? list : next || null, run: r };
      }

      case 'touch':
        return run ? { list, run: copyRun() } : null;

      case 'away':
      case 'left': {
        const on = (r) => r && !r.away && (a.type === 'left' ? r.tabId === a.tabId : !a.id || r.id === a.id);
        const step = (r) => (on(r) ? { ...r, away: true } : r);
        const before = runBefore(run);
        if (!on(run) && !on(before)) return null;
        return { list, run: { ...step(run), ...(before ? { before: step(before) } : {}) } };
      }

      case 'back':
        return run && run.away ? { list, run: copyRun() } : null;

      case 'end':
      case 'stop':
        if (run && a.type === 'stop' && a.id && runBefore(run) && a.id === run.before.id) return { list, run: { ...run, before: null } };
        if (!run || (a.id && a.id !== run.id)) return null;
        // (One that was not waited for any longer meanwhile does not come back.)
        return { list, run: a.all !== true && isLiveRun(run.before, now) ? run.before : null };

      case 'retab': {
        const before = runBefore(run);
        if (!run || !Number.isInteger(a.to) || ![run.tabId, before && before.tabId].includes(a.from)) return null;
        const r = { ...copyRun(), away: run.away === true };
        if (r.tabId === a.from) r.tabId = a.to;
        if (before && before.tabId === a.from) r.before = { ...before, tabId: a.to };
        return { list, run: r };
      }

      case 'tabClosed': {
        const before = runBefore(run);
        if (!run || !Number.isInteger(a.tabId) || ![run.tabId, before && before.tabId].includes(a.tabId)) return null;
        const left = before && before.tabId !== a.tabId ? before : null;
        return { list, run: run.tabId === a.tabId ? left : { ...run, before: left } };
      }

      default: {
        const next = applyListAction(list, a, now);
        if (next === null) return null;
        const nextList = next || null;
        // Cases taken out of the list leave the check under way as well.
        if (run && (!nextList || nextList.cases.length < (list ? list.cases.length : 0))) {
          const without = (r) => {
            r.hs = r.hs.filter((h) => findCase(nextList, h));
            if (r.current && !findCase(nextList, r.current)) r.current = '';
            // A reading of the list not ended yet keeps the check (its end is told).
            return r.hs.length || nextListKey(r) || (r.list && !r.list.ended) ? r : null;
          };
          const before = runBefore(run) ? without({ ...run.before }) : null;
          const r = without({ ...copyRun(), away: run.away === true, before });
          return { list: nextList, run: r || before };
        }
        return { list: nextList, run };
      }
    }
  }

  // ---------- Choices of the watch page ----------

  /**
   * { every: default days for a case taken in, time: its default time of day, remind: badge and popup
   * question, desktop: desktop notification }
   */
  const LIST_FORMATS = Object.freeze(['xlsx', 'csv', 'txt']);
  /** The kinds of file the list of cases is saved as; none chosen (or an earlier build): the spreadsheet. */
  const cleanFormats = (v) => {
    const kept = LIST_FORMATS.filter((f) => Array.isArray(v) && v.includes(f));
    return kept.length ? kept : ['xlsx'];
  };

  function cleanPrefs(p) {
    const x = p && typeof p === 'object' ? p : {};
    return { every: cleanEvery(x.every), time: cleanTime(x.time), remind: x.remind !== false, desktop: x.desktop === true, newCases: cleanScope(x.newCases), listFiles: cleanFormats(x.listFiles) };
  }

  /**
   * Whether a logged-in portal page loaded now starts a new UYAP session, and the marks after it.
   * marks: { lastLoadAt, ended, asked } (asked: the session start the user was asked in).
   */
  function portalLoad(marks, now) {
    const m = marks && typeof marks === 'object' ? marks : {};
    const last = Number(m.lastLoadAt) || 0;
    const fresh = !last || m.ended === true || now - last >= SESSION_GAP_MS;
    const sessionStart = fresh ? now : Number(m.sessionStart) || now;
    return { fresh, marks: { lastLoadAt: now, ended: false, sessionStart, asked: fresh ? 0 : Number(m.asked) || 0, askedAt: fresh ? 0 : Number(m.askedAt) || 0 } };
  }

  /**
   * Whether the page asks about the due cases now: once at the start of a UYAP session,
   * and later in the same session only when something fell due after it last asked (latest: the
   * latest moment one of the due cases or the list fell due, latestDueAt).
   */
  function askNow(marks, latest) {
    const m = marks && typeof marks === 'object' ? marks : {};
    return m.asked !== m.sessionStart || Number(latest) > (Number(m.askedAt) || 0);
  }

  const exported = {
    WATCH_VERSION,
    LIST_KEY,
    RUN_KEY,
    PORTAL_KEY,
    REMIND_KEY,
    RESULT_KEY,
    CASE_LIST_KEY,
    CASE_ROWS_KEY,
    CASE_LIST_VERSION,
    LIST_EVERY_PRESETS,
    LIST_DEFAULT_EVERY_DAYS,
    OLD_SESSION_KEY,
    EVERY_PRESETS,
    DEFAULT_EVERY_DAYS,
    MIN_EVERY_DAYS,
    MAX_EVERY_DAYS,
    MANY_CASES,
    manyCasesText,
    KEEPS,
    cleanKeep,
    cleanTypes,
    goneWatched,
    goneOfRun,
    removedText,
    SESSION_GAP_MS,
    RUN_STALE_MS,
    MAX_CASE_TRIES,
    MAX_LIST_HASHES,
    TIME_ZONE,
    DEFAULT_TIME,
    CASE_STATUS,
    dayOf,
    addDays,
    cleanEvery,
    everyText,
    isTime,
    cleanTime,
    dueAt,
    momentText,
    baseOf,
    baseDayOf,
    dueAtOf,
    dueDayOf,
    isCaseDue,
    nextDueAt,
    latestDueAt,
    dueCases,
    esasOf,
    isValidWatch,
    isValidRun,
    isLiveRun,
    currentRun,
    findCase,
    nextCaseOfRun,
    summaryOf,
    cleanState,
    cleanListEvery,
    isValidCaseList,
    listKeysOf,
    isCaseListDue,
    caseListDueAt,
    caseListDueDay,
    caseListSummary,
    keptRowsOf,
    applyCaseListAction,
    scopeHasKey,
    nextListKey,
    applyListAction,
    applyAction,
    cleanPrefs,
    LIST_FORMATS,
    typeKeyOf,
    typeNameOf,
    kindOf,
    caseNameOf,
    partialName,
    hasTitle,
    cleanTitle,
    cleanScope,
    scopeCovers,
    portalLoad,
    askNow
  };

  ns.caseWatch = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
