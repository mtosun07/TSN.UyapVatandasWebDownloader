/**
 * The log of every download since the browser was opened: all cases of a queue and every
 * UYAP tab, one after another. A UYAP page keeps its own log only until it is reloaded, and a queue
 * reloads it before every case; the lines are therefore handed to the background, which keeps them
 * in the browser's session memory (chrome.storage.session: never written to disk, gone when the
 * browser is closed). The log page shows them and saves them as a text file.
 *
 * Lines are kept in chunks of a fixed size, so that adding one does not write the whole log again:
 * chunk n holds the lines n * CHUNK … (n + 1) * CHUNK - 1, counted from the first line ever. The
 * background is the only writer.
 */
(function initKatipSessionLog(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const LOG_KEY = 'katip_islem_kaydi';
  const CHUNK = 250;
  const MAX_CHUNKS = 120;
  const MAX_TEXT = 4000;
  // The session memory (10 MB in Chrome) also holds the queue and what a reloaded page goes on with:
  // the log gives up its oldest lines long before they could run out of room.
  const MAX_BYTES = 5 * 1024 * 1024;

  const chunkKey = (n) => `${LOG_KEY}_${n}`;

  function cleanMeta(raw) {
    const m = raw && typeof raw === 'object' ? raw : {};
    const total = Number.isInteger(m.total) && m.total > 0 ? m.total : 0;
    const first = Number.isInteger(m.first) && m.first > 0 ? Math.min(m.first, Math.floor(total / CHUNK)) : 0;
    return { first, total };
  }

  /** { ts, level, text, c, tab } — c: the title of the case the line belongs to, '' between cases */
  function cleanEntry(e) {
    return {
      ts: Number(e && e.ts) || 0,
      level: String((e && e.level) || ''),
      text: String((e && e.text) || '').slice(0, MAX_TEXT),
      c: String((e && e.c) || '').slice(0, 300),
      tab: e && Number.isInteger(e.tab) ? e.tab : null
    };
  }

  async function readMeta(area) {
    const got = await area.get(LOG_KEY);
    return cleanMeta(got && got[LOG_KEY]);
  }

  /** Adds lines at the end; the oldest chunks go when there are too many or the memory is full. */
  async function append(area, entries) {
    const list = (Array.isArray(entries) ? entries : []).map(cleanEntry).filter((e) => e.text);
    if (!list.length) return readMeta(area);
    const meta = await readMeta(area);
    let n = Math.floor(meta.total / CHUNK);
    const got = await area.get(chunkKey(n));
    let chunk = Array.isArray(got && got[chunkKey(n)]) ? got[chunkKey(n)].slice(0, meta.total % CHUNK) : [];
    const change = {};
    for (const e of list) {
      if (chunk.length >= CHUNK) {
        n += 1;
        chunk = [];
      }
      chunk.push(e);
      change[chunkKey(n)] = chunk;
    }
    const next = { first: meta.first, total: meta.total + list.length };
    const drop = async (to) => {
      const keys = [];
      for (let i = next.first; i < to; i += 1) keys.push(chunkKey(i));
      next.first = to;
      if (keys.length) await area.remove(keys);
    };
    if (n - next.first + 1 > MAX_CHUNKS) await drop(n - MAX_CHUNKS + 1);
    for (;;) {
      try {
        await area.set({ ...change, [LOG_KEY]: next });
        while (next.first < Math.floor(meta.total / CHUNK) && typeof area.getBytesInUse === 'function'
          && await area.getBytesInUse(null) > MAX_BYTES) {
          await drop(next.first + 1);
          await area.set({ [LOG_KEY]: next });
        }
        return next;
      } catch (err) {
        // The session memory is full: the oldest lines make room.
        if (next.first >= Math.floor(meta.total / CHUNK)) throw err;
        await drop(Math.min(Math.floor(meta.total / CHUNK), next.first + 5));
      }
    }
  }

  /**
   * Lines from number `from` on (0: the first line ever).
   * @returns {{ lines: object[], from: number, total: number, dropped: number }} from: the number of
   *   the first line given; dropped: lines that had to go for room
   */
  async function read(area, from = 0) {
    const meta = await readMeta(area);
    const start = Math.max(meta.first * CHUNK, Number.isInteger(from) && from > 0 ? from : 0);
    const dropped = meta.first * CHUNK;
    if (start >= meta.total) return { lines: [], from: meta.total, total: meta.total, dropped };
    const keys = [];
    for (let i = Math.floor(start / CHUNK); i * CHUNK < meta.total; i += 1) keys.push(chunkKey(i));
    const got = await area.get(keys);
    const lines = [];
    keys.forEach((k) => {
      const i = Number(k.slice(LOG_KEY.length + 1));
      const chunk = Array.isArray(got[k]) ? got[k] : [];
      chunk.forEach((e, j) => {
        const no = i * CHUNK + j;
        if (no >= start && no < meta.total) lines.push(e);
      });
    });
    return { lines, from: start, total: meta.total, dropped };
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
   * @param {{ title: string, caseFolderName?: string, key?: string, downloads?: boolean,
   *   rootFolderName?: string, since?: number, until?: number, resumed?: boolean, later?: boolean, tab?: number,
   *   stop?: boolean }} target
   *   with a folder (the start of a run): the case's log goes there from now on, beginning with the
   *   lines after `since`, or after the last line written in this browser session. key: the chosen
   *   folder; downloads: Chrome's download folder; resumed: the same run after a reload (its file
   *   goes on); later: nothing is written yet; until: lines told after this time are left for the
   *   next writing (they may belong to the next run already). Without a folder: only a case already known.
   *   stop: the case's log is no longer written
   * @param {(job: object) => Promise<{ ok: boolean, written?: boolean, error?: string }>} write
   *   job: { title, text, caseFolderName } with { key, newRun } (add the text to log.txt; written:
   *   false while the folder does not exist) or { downloads, rootFolderName, name } (the whole file)
   */
  async function saveCase(area, target, write) {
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
      const all = await read(area, 0);
      const first = all.lines.findIndex((e) => e.c === f.title && e.ts >= (Number(t.since) || 0));
      f.next = first < 0 ? all.total : all.from + first;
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
    let all = await read(area, f.downloads ? f.start : f.next);
    if (all.from > f.next) f.lost += all.from - f.next;
    if (f.downloads && all.from > f.start) {
      // The run's first lines had to go for room: its file stays as it is, a new one goes on.
      f.name = runLogName(Date.now());
      f.start = Math.max(f.next, all.from);
      all = await read(area, f.start);
    }
    f.next = Math.max(f.next, all.from);
    let mine = all.lines.map((e, i) => ({ e, no: all.from + i })).filter((x) => x.e.c === f.title);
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
      ...(f.lost ? [`(İşlem kaydının ${f.lost} satırı, tarayıcıda ayrılan bellek dolduğu için buraya yazılamadan atıldı.)`] : []),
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

  const exported = { recordHead, logOwner, pickLogFile, timeText, levelText, lineText, saveCase, casesOfTab, LOG_KEY, CHUNK, MAX_CHUNKS, MAX_BYTES, append, read, readMeta };
  ns.sessionLog = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
