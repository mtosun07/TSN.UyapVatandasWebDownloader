/**
 * The log of the works: all cases of a queue and every UYAP tab, one after another. A UYAP page keeps
 * its own log only until it is reloaded, and a queue reloads it before every case; the lines are
 * therefore handed to the background, which keeps them in the extension's own database, sealed with
 * the device key (shared/secure-store.js): for KEEP_DAYS days, MAX_BYTES at most, the oldest lines
 * going first. The log page asks the background for them and saves them as a text file.
 *
 * Every line has a number, counted from the first line ever. Lines are kept in chunks, one record each
 * (PREFIX + the number of its first line): adding a line writes only the last chunk again. A chunk
 * holds lines told within an hour of its first, so that none outlives the kept days by more than that. Beside the
 * sealed lines a chunk tells how many they are, their size and the time of the last; META holds the
 * numbers. Both are written in one step. The background is the only writer.
 */
(function initKatipSessionLog(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  // chrome.storage.session: the number of lines so far, for the open pages to notice new ones
  const LOG_KEY = 'katip_islem_kaydi';
  // The records in the store of personal records (shared/folder-store.js); not in a backup
  const PREFIX = 'isl:';
  const META = 'islem-kaydi';
  const CHUNK = 100;
  const MAX_TEXT = 4000;
  const KEEP_DAYS = 30;
  const MAX_BYTES = 20 * 1024 * 1024;
  const HOUR = 3600000;
  const DAY = 24 * HOUR;
  // Chunks opened at a time while the log is read
  const AT_ONCE = 40;

  const chunkKey = (first) => `${PREFIX}${String(first).padStart(12, '0')}`;
  const firstOf = (key) => Number(String(key).slice(PREFIX.length));
  const whole = (n) => (Number.isInteger(n) && n > 0 ? n : 0);
  /** What a sealed value takes in the database (its texts; the names beside them are a few bytes). */
  const sizeOf = (sealed) => String(sealed.iv || '').length + String(sealed.ct || '').length;

  /** { first, total, tail, bytes, oldest, roomAt } — tail: the last chunk's first line, -1 when none. */
  function cleanMeta(raw) {
    const m = raw && typeof raw === 'object' ? raw : {};
    const total = whole(m.total);
    const tail = Number.isInteger(m.tail) && m.tail >= 0 && m.tail < total ? m.tail : -1;
    return { first: tail < 0 ? total : Math.min(whole(m.first), tail), total, tail, bytes: tail < 0 ? 0 : whole(m.bytes), oldest: Number(m.oldest) || 0, roomAt: Number(m.roomAt) || 0 };
  }

  // The identity UYAP gives a document in this session is never kept: were it ever in a message, it goes.
  const DOCUMENT_ID = /(evrak_?id\s*["']?\s*[=:]\s*["']?)[^\s"'&;,)]+/gi;

  /** { ts, level, text, c, tab } — c: the title of the case the line belongs to, '' between cases */
  function cleanEntry(e, now) {
    return {
      ts: Number(e && e.ts) || now,
      level: String((e && e.level) || ''),
      text: String((e && e.text) || '').slice(0, MAX_TEXT).replace(DOCUMENT_ID, '$1…'),
      c: String((e && e.c) || '').slice(0, 300),
      tab: e && Number.isInteger(e.tab) ? e.tab : null
    };
  }

  /**
   * The log over a store and a seal.
   * @param {{ get(key), keys(prefix), between(from, to), apply(puts, dels) }} store values by key;
   *   between: [{ key, value }] of the keys from–to, in order; apply: all of it or nothing
   * @param {{ seal(value), open(sealed) }} secure
   */
  function createLog({ store, secure, now = Date.now, chunk = CHUNK, maxBytes = MAX_BYTES, keepMs = KEEP_DAYS * DAY }) {
    // How many lines each case has, by chunk: what is full does not change
    const counted = new Map();

    const readMeta = async () => cleanMeta(await store.get(META));

    /** The lines of a chunk; null when this profile's key cannot open it (passed over, never written over). */
    async function linesOf(value) {
      if (!value || !value.e) return null;
      try {
        const lines = await secure.open(value.e);
        return Array.isArray(lines) ? lines : null;
      } catch (err) {
        if (err && err.code === 'UNREADABLE') return null;
        throw err;
      }
    }

    /**
     * What is too old or too much goes, the oldest first; meta is changed, the keys to remove are given.
     * The last chunk goes only for its age.
     */
    async function trim(meta, fresh = new Map()) {
      const dels = [];
      const cutoff = now() - keepMs;
      while (meta.tail >= 0 && (meta.oldest < cutoff || meta.bytes > maxBytes)) {
        const last = meta.first === meta.tail;
        if (last && meta.oldest >= cutoff) break;
        const c = fresh.get(chunkKey(meta.first)) || await store.get(chunkKey(meta.first));
        if (meta.oldest >= cutoff) meta.roomAt = Math.max(meta.roomAt, meta.oldest);
        dels.push(chunkKey(meta.first));
        counted.delete(meta.first);
        if (last) {
          Object.assign(meta, { first: meta.total, tail: -1, bytes: 0, oldest: 0 });
          break;
        }
        const next = c && c.n > 0 ? meta.first + c.n : (await store.keys(PREFIX)).map(firstOf).find((x) => x > meta.first);
        meta.bytes = Math.max(0, meta.bytes - ((c && c.b) || 0));
        meta.first = Math.min(next === undefined ? meta.tail : next, meta.tail);
        const oldest = fresh.get(chunkKey(meta.first)) || await store.get(chunkKey(meta.first));
        meta.oldest = (oldest && Number(oldest.t)) || 0;
      }
      return dels;
    }

    /** Adds lines at the end; what is too old or too much goes in the same step. */
    async function append(entries) {
      const at = now();
      const list = (Array.isArray(entries) ? entries : []).map((e) => cleanEntry(e, at)).filter((e) => e.text);
      const meta = await readMeta();
      if (!list.length) return meta;
      let cur = null;
      if (meta.tail >= 0) {
        const kept = await store.get(chunkKey(meta.tail));
        const lines = await linesOf(kept);
        if (lines) cur = { first: meta.tail, lines: lines.slice(), b: kept.b || 0 };
      }
      const touched = new Map();
      for (const e of list) {
        if (!cur || cur.lines.length >= chunk || Math.abs(e.ts - cur.lines[0].ts) > HOUR) cur = { first: meta.total, lines: [], b: 0 };
        cur.lines.push(e);
        meta.total += 1;
        touched.set(cur.first, cur);
      }
      const fresh = new Map();
      for (const c of touched.values()) {
        const sealed = await secure.seal(c.lines);
        const value = { n: c.lines.length, t: Math.max(...c.lines.map((e) => e.ts)), b: sizeOf(sealed), e: sealed };
        meta.bytes += value.b - c.b;
        if (meta.tail < 0) meta.first = c.first;
        if (c.first === meta.first) meta.oldest = value.t;
        meta.tail = c.first;
        fresh.set(chunkKey(c.first), value);
        counted.delete(c.first);
      }
      const dels = await trim(meta, fresh);
      for (const key of dels) fresh.delete(key);
      await store.apply([...[...fresh].map(([key, value]) => ({ key, value })), { key: META, value: meta }], dels);
      return meta;
    }

    /** What has grown too old goes (also when no line is added). */
    async function expire() {
      const meta = await readMeta();
      const dels = await trim(meta);
      if (dels.length) await store.apply([{ key: META, value: meta }], dels);
      return meta;
    }

    /** The chunks of the given first lines, opened, in their order: [{ first, t, lines }]. */
    async function openChunks(firsts) {
      if (!firsts.length) return [];
      const want = new Set(firsts);
      const got = (await store.between(chunkKey(firsts[0]), chunkKey(firsts[firsts.length - 1]))).filter((x) => want.has(firstOf(x.key)));
      return Promise.all(got.map(async ({ key, value }) => ({ first: firstOf(key), t: Number(value && value.t) || 0, lines: (await linesOf(value)) || [] })));
    }

    const firstsOf = async () => (await store.keys(PREFIX)).map(firstOf).sort((a, b) => a - b);
    const numbered = (c) => c.lines.map((e, i) => ({ ...e, no: c.first + i }));
    const facts = (meta) => ({ total: meta.total, first: meta.first, roomAt: meta.roomAt > now() - keepMs ? meta.roomAt : 0 });

    /**
     * Lines from number `from` on (0: the oldest kept), `limit` at most, of the case `c` when given.
     * @returns {{ lines: object[], from: number, next: number, total: number, first: number, roomAt: number }}
     *   a line has its number (no); next: where the next reading goes on; first: the oldest line kept;
     *   roomAt: time of the last line that had to go for room within the kept days, else 0
     */
    async function read(from = 0, { limit = Infinity, c = '' } = {}) {
      const meta = await readMeta();
      const start = Math.max(meta.first, whole(from));
      if (start >= meta.total) return { lines: [], from: meta.total, next: meta.total, ...facts(meta) };
      const all = await firstsOf();
      let i = 0;
      while (i + 1 < all.length && all[i + 1] <= start) i += 1;
      const lines = [];
      for (; i < all.length && lines.length < limit; i += AT_ONCE) {
        for (const part of await openChunks(all.slice(i, i + AT_ONCE))) {
          for (const e of numbered(part)) if (e.no >= start && e.no < meta.total && (!c || e.c === c)) lines.push(e);
        }
      }
      const more = lines.length > limit;
      if (more) lines.length = limit;
      return { lines, from: start, next: more || (lines.length === limit && i < all.length) ? lines[lines.length - 1].no + 1 : meta.total, ...facts(meta) };
    }

    /**
     * The last `limit` lines before number `before` (of the case `c` when given), oldest first.
     * @returns {{ lines: object[], more: boolean, total: number, first: number, roomAt: number }} more:
     *   there are older ones
     */
    async function readBack({ before = Infinity, limit = 1000, c = '' } = {}) {
      const meta = await readMeta();
      const all = (await firstsOf()).filter((x) => x < before);
      let lines = [];
      let end = all.length;
      while (end > 0 && lines.length <= limit) {
        const part = [];
        for (const x of await openChunks(all.slice(Math.max(0, end - AT_ONCE), end))) {
          for (const e of numbered(x)) if (e.no < before && e.no < meta.total && (!c || e.c === c)) part.push(e);
        }
        lines = part.concat(lines);
        end = Math.max(0, end - AT_ONCE);
      }
      const more = lines.length > limit;
      return { lines: more ? lines.slice(lines.length - limit) : lines, more, ...facts(meta) };
    }

    /** The cases in the log with the number of their lines, in the order they first appear; total: every line. */
    async function cases() {
      const all = await firstsOf();
      const meta = await readMeta();
      for (const x of [...counted.keys()]) if (x < meta.first) counted.delete(x);
      const missing = all.filter((x) => !counted.has(x));
      for (let i = 0; i < missing.length; i += AT_ONCE) {
        for (const part of await openChunks(missing.slice(i, i + AT_ONCE))) {
          const by = new Map();
          for (const e of part.lines) by.set(e.c, (by.get(e.c) || 0) + 1);
          counted.set(part.first, by);
        }
      }
      const out = new Map();
      let total = 0;
      for (const x of all) {
        for (const [c, n] of counted.get(x) || []) {
          total += n;
          if (c) out.set(c, (out.get(c) || 0) + n);
        }
      }
      // The last chunk still grows
      counted.delete(meta.tail);
      return { cases: [...out].map(([c, n]) => ({ c, n })), total };
    }

    /** The number of the first line of a case told at `since` or later; -1 when there is none. */
    async function firstSince(c, since) {
      const all = await firstsOf();
      let found = -1;
      for (let end = all.length; end > 0; end -= AT_ONCE) {
        const parts = await openChunks(all.slice(Math.max(0, end - AT_ONCE), end));
        for (const part of parts.slice().reverse()) {
          const e = numbered(part).find((x) => x.c === c && x.ts >= since);
          if (e) found = e.no;
          // Lines of two tabs may come a little out of order
          if (part.t < since - HOUR) return found;
        }
      }
      return found;
    }

    return { readMeta, append, expire, read, readBack, cases, firstSince };
  }

  const LEVEL_TEXT = { error: 'HATA', warn: 'UYARI' };

  function timeText(ts) {
    const d = new Date(ts);
    const p2 = (n) => String(n).padStart(2, '0');
    return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  }

  const levelText = (level) => (LEVEL_TEXT[level] ? `[${LEVEL_TEXT[level]}] ` : '');

  /** One line of a case's log.txt: "dd.mm.yyyy hh:mm:ss [HATA] text". */
  function lineText(entry) {
    return `${timeText(entry.ts)} ${levelText(entry.level)}${entry.text}`;
  }

  /*
   * The log in a case folder. Into a chosen folder: one log.txt, added to by every run. Into Chrome's
   * download folder, whose files cannot be read (so nothing can be added to them): a file of its own
   * for every run, "log-YYYYMMDDHHmmss.txt", written whole each time. For every case: its folder and
   * the number of the first line not yet written. What could not be written now is written the next
   * time.
   */
  const FILES_KEY = 'katip_log_dosyalari';
  const MAX_FILES = 300;

  /** First line of every record (run) in a log file: whose log it is, wherever the file is taken. */
  const recordHead = (title) => `Kâtip · İşlem kaydı · Dava dosyası: ${title}`;
  // (Files begun before the first line held both: the case on the second line.)
  const HEAD = /^\uFEFF?Kâtip · İşlem kaydı(?: · |\r?\n)Dava dosyası: ([^\r\n]+)/;
  const sameText = (s) => String(s || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR');

  /** The title of the case a log file belongs to, by its first lines; '' when it is not Kâtip's. */
  function logOwner(text) {
    const m = String(text || '').match(HEAD);
    return m ? m[1].trim() : '';
  }

  /**
   * The log file of a case in its folder: "log.txt", unless that one is the log of another case (put
   * there by the user) or not Kâtip's. Such a file is left alone; "log-2.txt", "log-3.txt" … is used.
   * @param {(name: string) => Promise<Uint8Array|null>} open the file's bytes, null when there is none
   * @returns {Promise<{ name: string, bytes: Uint8Array|null, others: Array<{ name: string, owner: string }> }>}
   */
  async function pickLogFile(open, title) {
    const others = [];
    for (let n = 1; n < 100; n += 1) {
      const name = n === 1 ? 'log.txt' : `log-${n}.txt`;
      const bytes = await open(name);
      if (!bytes || !bytes.length) return { name, bytes: null, others };
      const owner = logOwner(new TextDecoder().decode(bytes.subarray(0, 4096)));
      if (owner && sameText(owner) === sameText(title)) return { name, bytes, others };
      others.push({ name, owner });
    }
    throw new Error('Dava klasöründe başka davalara ait çok sayıda log dosyası var.');
  }

  /** "log-20261214050701.txt": the time the run started. */
  function runLogName(ts) {
    const d = new Date(ts);
    const p2 = (n) => String(n).padStart(2, '0');
    return `log-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.txt`;
  }

  async function readFiles(area) {
    const got = await area.get(FILES_KEY);
    return Array.isArray(got && got[FILES_KEY]) ? got[FILES_KEY] : [];
  }

  /**
   * Writes the new lines of a case into the log file of its folder.
   * @param {object} log the log (createLog)
   * @param {object} area where the files under way are remembered (chrome.storage.session)
   * @param {{ title: string, caseFolderName?: string, key?: string, downloads?: boolean,
   *   rootFolderName?: string, since?: number, until?: number, resumed?: boolean, later?: boolean, tab?: number,
   *   stop?: boolean }} target
   *   with a folder (the start of a run): the case's log goes there from now on, beginning with the
   *   lines after `since` (not given: after `floor`), or after the last line written before. key: the chosen
   *   folder; downloads: Chrome's download folder; resumed: the same run after a reload (its file
   *   goes on); later: nothing is written yet; until: lines told after this time are left for the
   *   next writing (they may belong to the next run already). Without a folder: only a case already known.
   *   stop: the case's log is no longer written
   * @param {(job: object) => Promise<{ ok: boolean, written?: boolean, error?: string }>} write
   *   job: { title, text, caseFolderName } with { key, newRun } (add the text to log.txt; written:
   *   false while the folder does not exist) or { downloads, rootFolderName, name } (the whole file)
   */
  async function saveCase(log, area, target, write) {
    const t = target || {};
    let files = await readFiles(area);
    let f = files.find((x) => x.title === t.title);
    if (t.stop) {
      if (f) await area.set({ [FILES_KEY]: files.filter((x) => x !== f) });
      return { ok: true, written: false };
    }
    const newRun = Boolean(t.caseFolderName && (t.key || t.downloads));
    if (!f && !newRun) return { ok: true, written: false };
    if (!f) {
      f = { title: t.title, next: -1, lost: 0 };
      files = [...files.slice(-(MAX_FILES - 1)), f];
    }
    const keep = () => area.set({ [FILES_KEY]: files });
    if (f.next < 0) {
      const first = await log.firstSince(f.title, Number(t.since) || Number(t.floor) || 0);
      f.next = first < 0 ? (await log.readMeta()).total : first;
    }
    if (newRun) {
      const sameFile = Boolean(t.downloads && t.resumed && f.name);
      // The same run after a reload of the page is not a record of its own.
      const goesOn = Boolean(t.resumed && f.caseFolderName === t.caseFolderName && !f.newRun);
      Object.assign(f, { key: t.key || '', caseFolderName: t.caseFolderName, rootFolderName: t.rootFolderName || '', downloads: Boolean(t.downloads), tab: Number.isInteger(t.tab) ? t.tab : null, newRun: !goesOn });
      if (!sameFile) {
        f.name = t.downloads ? runLogName(Number(t.since) || Date.now()) : '';
        f.start = f.next;
      }
    }
    if (t.later) {
      await keep();
      return { ok: true, written: false };
    }
    let all = await log.read(f.downloads ? f.start : f.next);
    if (all.from > f.next) f.lost += all.from - f.next;
    if (f.downloads && all.from > f.start) {
      // The run's first lines had to go for room: its file stays as it is, a new one goes on.
      f.name = runLogName(Date.now());
      f.start = Math.max(f.next, all.from);
      all = await log.read(f.start);
    }
    f.next = Math.max(f.next, all.from);
    let mine = all.lines.map((e) => ({ e, no: e.no })).filter((x) => x.e.c === f.title);
    const after = t.until ? mine.find((x) => x.no >= f.next && x.e.ts > t.until) : null;
    const end = after ? after.no : all.total;
    mine = mine.filter((x) => x.no < end);
    if (!mine.some((x) => x.no >= f.next) && !f.lost) {
      f.next = end;
      await keep();
      return { ok: true, written: false };
    }
    // Lines that had to go before they were written are told, never left out silently.
    const lines = [
      ...(f.lost ? [`(İşlem kaydının ${f.lost} satırı, 30 günü ya da kayda ayrılan yer dolduğu için buraya yazılamadan silindi.)`] : []),
      ...mine.map((x) => lineText(x.e))
    ];
    const job = { title: f.title, caseFolderName: f.caseFolderName, text: `${lines.join('\r\n')}\r\n` };
    Object.assign(job, f.downloads ? { downloads: true, rootFolderName: f.rootFolderName, name: f.name } : { key: f.key, newRun: Boolean(f.newRun) });
    const res = (await write(job).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }))) || { ok: false, error: 'yazılamadı' };
    if (res.ok && res.written) {
      f.next = end;
      f.newRun = false;
      if (!f.downloads) f.lost = 0;
    }
    await keep();
    return res;
  }

  /** Titles of the cases whose log file a tab writes to. */
  async function casesOfTab(area, tab) {
    return (await readFiles(area)).filter((f) => f.tab === tab).map((f) => f.title);
  }

  const exported = { recordHead, logOwner, pickLogFile, timeText, levelText, lineText, saveCase, casesOfTab, createLog, LOG_KEY, PREFIX, META, CHUNK, KEEP_DAYS, MAX_BYTES };
  ns.sessionLog = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
