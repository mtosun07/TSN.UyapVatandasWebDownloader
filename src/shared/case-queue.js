(function initUyapCaseQueue(root) {
  'use strict';

  /*
   * The queue of cases downloaded one after another: its record and every change of it.
   *
   * The record lives in the browser's session memory (chrome.storage.session: never written to
   * disk, cleared when the browser closes) and holds no case title and no evrak_id: a case is its
   * hash, its place in the queue, its state, counts and the query it is found with. The service
   * worker is the only writer; the UYAP tab, the queue page and the merge page send it actions
   * (MSG.QUEUE_ACTION) and applyAction gives the next record. One queue at a time.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const QUEUE_VERSION = 1;
  const QUEUE_KEY = 'katip_dava_kuyrugu';
  // Cases in a row that could not be opened, after which the queue pauses (the portal is likely
  // not answering, so going on would only mark every case as failed).
  const FAILURE_STREAK_LIMIT = 3;
  // A case interrupted again and again (the page reloaded in the middle of it) is given up.
  const MAX_TRIES = 3;
  // A case that could not be opened or downloaded is tried once more at the end of the queue, after
  // the page is reloaded (the portal may have shown an unfinished page); then it is given up.
  const AUTO_RETRIES = 1;

  const QUEUE_STATE = Object.freeze({ RUNNING: 'running', PAUSED: 'paused', STOPPED: 'stopped', DONE: 'done' });

  const CASE_STATUS = Object.freeze({
    WAITING: 'waiting',
    RUNNING: 'running',
    // Long paths: left to the end, where the user is asked how names are shortened
    DECISION: 'decision',
    DONE: 'done',
    // Finished, some documents could not be saved
    PARTIAL: 'partial',
    // The case has no document
    EMPTY: 'empty',
    // The portal does not show the documents of the case (its Evrak tab is hidden)
    HIDDEN: 'hidden',
    FAILED: 'failed',
    SKIPPED: 'skipped'
  });

  const PAUSE = Object.freeze({
    USER: 'USER',
    SESSION: 'SESSION_EXPIRED',
    FOLDER: 'FOLDER',
    STREAK: 'STREAK',
    TAB: 'TAB_CLOSED',
    // The UYAP tab went to another site (the login of e-Devlet among them)
    LEFT: 'TAB_LEFT',
    RELOAD: 'RELOAD_FAILED',
    // Chrome asks whether the portal may download several files
    CHROME: 'MULTI_DOWNLOAD',
    RUN: 'RUN'
  });

  const FINAL = Object.freeze([CASE_STATUS.DONE, CASE_STATUS.PARTIAL, CASE_STATUS.EMPTY, CASE_STATUS.HIDDEN, CASE_STATUS.FAILED, CASE_STATUS.SKIPPED]);

  const isFinal = (status) => FINAL.includes(status);

  function isValidQueue(q) {
    return Boolean(q && typeof q === 'object' && q.v === QUEUE_VERSION && typeof q.id === 'string' && q.id &&
      Array.isArray(q.cases) && q.cases.length > 0 && Array.isArray(q.queries) &&
      Object.values(QUEUE_STATE).includes(q.state));
  }

  /** A queue that still has to be dealt with (a new one is not started over it). */
  const isActive = (q) => isValidQueue(q) && (q.state === QUEUE_STATE.RUNNING || q.state === QUEUE_STATE.PAUSED);

  const findCase = (q, h) => (q ? q.cases.find((c) => c.h === h) || null : null);

  /** The case to work on now: the one under way, the next waiting one, then the ones to be asked about. */
  function nextCase(q) {
    if (!isValidQueue(q)) return null;
    const current = q.current ? findCase(q, q.current) : null;
    if (current && current.status === CASE_STATUS.RUNNING) return current;
    return q.cases.find((c) => c.status === CASE_STATUS.WAITING) ||
      q.cases.find((c) => c.status === CASE_STATUS.DECISION) || null;
  }

  /** { total, finished, index (of the case under way, from 1), done, partial, empty, hidden, failed, skipped, waiting } */
  function summaryOf(q) {
    const out = { total: 0, finished: 0, index: 0, done: 0, partial: 0, empty: 0, hidden: 0, failed: 0, skipped: 0, waiting: 0 };
    if (!isValidQueue(q)) return out;
    out.total = q.cases.length;
    for (const c of q.cases) {
      if (isFinal(c.status)) out.finished += 1;
      if (c.status === CASE_STATUS.RUNNING || c.status === CASE_STATUS.DECISION || c.status === CASE_STATUS.WAITING) out.waiting += 1;
      else out[c.status] += 1;
    }
    out.index = Math.min(out.total, out.finished + (q.phase === 'merge' ? 0 : 1));
    return out;
  }

  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);

  function cleanCounts(c) {
    const s = c && typeof c === 'object' ? c : {};
    return {
      total: num(s.total),
      downloaded: num(s.downloaded),
      skipped: num(s.skipped),
      failed: num(s.failed),
      unreadAttachments: num(s.unreadAttachments),
      approvals: num(s.approvals),
      indexFailed: num(s.indexFailed),
      bytes: num(s.bytes)
    };
  }

  /**
   * A message kept in the record: the case's title and folder name (and its court and number) are
   * taken out, as the record never holds them.
   */
  function withoutCaseName(text, names) {
    let out = String(text || '').replace(/\s+/g, ' ').trim();
    const list = (Array.isArray(names) ? names : [names])
      .map((n) => String(n || '').replace(/\s+/g, ' ').trim())
      .filter((n) => n.length >= 4)
      .sort((a, b) => b.length - a.length);
    for (const name of list) out = out.split(name).join('…');
    return out.slice(0, 600);
  }

  /** A new queue: [{ h, q }] in the order chosen, with the queries they are found with. */
  function createQueue({ id, tabId, cases, queries, settings, writeTarget, onlyNew, now }) {
    const seen = new Set();
    const list = [];
    const qs = Array.isArray(queries) ? queries : [];
    for (const c of Array.isArray(cases) ? cases : []) {
      if (!c || typeof c.h !== 'string' || !c.h || seen.has(c.h) || !qs[c.q]) continue;
      seen.add(c.h);
      list.push({ h: c.h, q: c.q, status: CASE_STATUS.WAITING, counts: cleanCounts(null), error: '', tries: 0, retried: 0, partial: false, decision: false, merge: null });
    }
    return {
      v: QUEUE_VERSION,
      id: String(id),
      tabId: Number.isInteger(tabId) ? tabId : null,
      state: list.length ? QUEUE_STATE.RUNNING : QUEUE_STATE.DONE,
      pauseReason: '',
      pauseText: '',
      settings: settings || null,
      writeTarget: writeTarget || null,
      // Started by the watch of cases (“Yenileri indir”): only documents new since the last download
      onlyNew: onlyNew === true,
      queries: qs,
      cases: list,
      current: '',
      phase: '',
      mergeTabId: null,
      streak: 0,
      createdAt: now,
      updatedAt: now
    };
  }

  function moveToEnd(q, c) {
    q.cases = [...q.cases.filter((x) => x !== c), c];
  }

  function pauseWith(q, reason, text) {
    q.state = QUEUE_STATE.PAUSED;
    q.pauseReason = reason || PAUSE.USER;
    q.pauseText = String(text || '').slice(0, 600);
  }

  /** Nothing left to do: the queue is done. */
  function settle(q) {
    if (q.state === QUEUE_STATE.RUNNING && !q.phase && !nextCase(q)) q.state = QUEUE_STATE.DONE;
    return q;
  }

  /** Cases were taken out of a paused queue and none is left: there is nothing to be gone on with either. */
  function closeEmpty(q) {
    if (q.state === QUEUE_STATE.PAUSED && !q.phase && !nextCase(q)) Object.assign(q, { state: QUEUE_STATE.DONE, pauseReason: '', pauseText: '' });
    return q;
  }

  function releaseCurrent(q) {
    q.current = '';
    q.phase = '';
    q.mergeTabId = null;
  }

  /**
   * The record after an action, or null when the action does not apply (the caller reports it).
   *   start      { id, tabId, cases, queries, settings, writeTarget } — only when no queue is active
   *   add        { cases, queries, onlyNew } more cases for a queue under way or paused: put at its end; one
   *                                        already waiting stays where it is, a finished one goes in again
   *   begin      { h }                     the case is being opened and downloaded
   *   end        { h, outcome, counts, error, partial, merge }  outcome: a CASE_STATUS; merge: the
   *                                        case merge page was opened and the queue waits for it
   *   mergeOpened{ h, tabId } / mergeEnded { h, ok, error }
   *   skip       { h } / defer { h }       a case that is not under way
   *   drop       { hs }                    cases taken out before they are hidden on the portal, the one under
   *                                        way too (when it is not in the memory of its page)
   *   hidden     { h }                     the case was hidden on the portal: it is not looked for any more
   *   pause      { reason, text } / resume { tabId } / stop
   *   retry      { hs }                    finished or given up cases go into the queue again
   *   retab      { from, to }              Chrome replaced a tab (discarded it): its new id
   *   tabClosed  { tabId }
   *   tabLeft    { tabId }                 the queue's tab is no longer on the portal
   *   clear                                (gives undefined: the record is removed)
   */
  function applyAction(queue, action, now) {
    const a = action && typeof action === 'object' ? action : {};
    if (a.type === 'start') {
      if (isActive(queue)) return null;
      const made = createQueue({ ...a, now });
      return made.cases.length ? made : null;
    }
    if (!isValidQueue(queue)) return null;
    if (a.type === 'clear') return undefined;
    if (a.id && a.id !== queue.id) return null;

    const q = { ...queue, cases: queue.cases.map((c) => ({ ...c })), updatedAt: now };
    const c = a.h ? findCase(q, a.h) : null;

    switch (a.type) {
      case 'add': {
        if (!isActive(q)) return null;
        const made = createQueue({ ...a, now });
        const base = q.queries.length;
        let n = 0;
        for (const x of made.cases) {
          const old = findCase(q, x.h);
          if (old && !isFinal(old.status)) continue;
          // What the queue was started for (every document, or the new ones) stays with its own cases
          moveToEnd(q, { ...x, q: base + x.q, ...(a.onlyNew === true !== q.onlyNew ? { onlyNew: a.onlyNew === true } : {}) });
          if (old) q.cases = q.cases.filter((c1) => c1 !== old);
          n += 1;
        }
        if (!n) return null;
        q.queries = [...q.queries, ...made.queries];
        return q;
      }

      case 'begin':
        if (!c || isFinal(c.status) || q.state !== QUEUE_STATE.RUNNING) return null;
        c.status = CASE_STATUS.RUNNING;
        c.tries += 1;
        c.error = '';
        c.merge = null;
        q.current = c.h;
        q.phase = '';
        q.mergeTabId = null;
        return q;

      case 'end': {
        if (!c || !Object.values(CASE_STATUS).includes(a.outcome) || a.outcome === CASE_STATUS.RUNNING) return null;
        c.status = a.outcome;
        if (a.counts) c.counts = cleanCounts(a.counts);
        c.error = String(a.error || '').slice(0, 600);
        c.partial = Boolean(a.partial);
        const firstFailure = a.outcome === CASE_STATUS.FAILED && !(Number(c.retried) || 0);
        if (a.outcome === CASE_STATUS.FAILED && (Number(c.retried) || 0) < AUTO_RETRIES) {
          // Tried once more at the end; the error stays on the case until then.
          c.status = CASE_STATUS.WAITING;
          c.retried = (Number(c.retried) || 0) + 1;
          c.tries = 0;
          moveToEnd(q, c);
        }
        if (a.outcome === CASE_STATUS.DECISION) {
          c.decision = true;
          c.tries = 0;
          moveToEnd(q, c);
        } else if (a.outcome === CASE_STATUS.WAITING) {
          c.tries = 0;
          if (a.toEnd) moveToEnd(q, c);
        }
        const waitsForMerge = Boolean(a.merge) && !c.merge;
        if (waitsForMerge) {
          q.current = c.h;
          q.phase = 'merge';
        } else {
          releaseCurrent(q);
        }
        // Cases in a row that could not be opened: a case's own second try does not count again.
        if (firstFailure) {
          q.streak += 1;
          if (q.streak >= FAILURE_STREAK_LIMIT && q.state === QUEUE_STATE.RUNNING && nextCase(q)) {
            pauseWith(q, PAUSE.STREAK, `Art arda ${q.streak} dava açılamadığı için kuyruk duraklatıldı. Portal yanıt vermiyor olabilir.`);
          }
        } else if ([CASE_STATUS.DONE, CASE_STATUS.PARTIAL, CASE_STATUS.EMPTY, CASE_STATUS.HIDDEN].includes(a.outcome)) {
          q.streak = 0;
        }
        return settle(a.outcome === CASE_STATUS.SKIPPED ? closeEmpty(q) : q);
      }

      case 'mergeOpened':
        if (!c) return null;
        c.merge = null;
        q.mergeTabId = Number.isInteger(a.tabId) ? a.tabId : null;
        return q;

      case 'mergeEnded':
        if (!c) return null;
        c.merge = { ok: Boolean(a.ok), error: a.ok ? '' : String(a.error || 'Birleşik PDF oluşturulamadı.').slice(0, 600) };
        if (q.phase === 'merge' && q.current === c.h) releaseCurrent(q);
        // (A paused queue stays so: its page waits, paused, for this merge.)
        return settle(q);

      // A new order of the cases (the whole list, each case once); where the case under way and
      // the finished ones stand changes nothing, the next waiting case is taken from the top.
      case 'reorder': {
        const hs = Array.isArray(a.hs) ? a.hs.map(String) : [];
        const pos = new Map(hs.map((h, i) => [h, i]));
        if (hs.length !== q.cases.length || pos.size !== hs.length || !q.cases.every((x) => pos.has(x.h))) return null;
        q.cases.sort((x, y) => pos.get(x.h) - pos.get(y.h));
        return q;
      }

      case 'skip':
      case 'defer':
        if (!c || q.current === c.h || (c.status !== CASE_STATUS.WAITING && c.status !== CASE_STATUS.DECISION)) return null;
        if (a.type === 'skip') c.status = CASE_STATUS.SKIPPED;
        else moveToEnd(q, c);
        return settle(q);

      case 'drop':
      case 'hidden': {
        const hs = a.type === 'drop' && Array.isArray(a.hs) ? a.hs : [a.h];
        let n = 0;
        for (const x of q.cases.filter((x1) => hs.includes(x1.h))) {
          // A case that was downloaded stays so; one left out before is told as hidden
          if (isFinal(x.status) && !(a.type === 'hidden' && x.status === CASE_STATUS.SKIPPED && !x.hiddenByUser)) continue;
          if (!isFinal(x.status)) {
            if (x.status === CASE_STATUS.RUNNING) x.partial = true;
            if (q.current === x.h) releaseCurrent(q);
          }
          x.status = CASE_STATUS.SKIPPED;
          x.error = '';
          if (a.type === 'hidden') x.hiddenByUser = true;
          n += 1;
        }
        if (!n) return null;
        return settle(closeEmpty(q));
      }

      case 'pause':
        if (q.state !== QUEUE_STATE.RUNNING && q.state !== QUEUE_STATE.PAUSED) return null;
        pauseWith(q, a.reason, a.text);
        return q;

      case 'resume':
        if (q.state !== QUEUE_STATE.PAUSED && q.state !== QUEUE_STATE.STOPPED) return null;
        q.state = QUEUE_STATE.RUNNING;
        q.pauseReason = '';
        q.pauseText = '';
        q.streak = 0;
        if (Number.isInteger(a.tabId)) q.tabId = a.tabId;
        for (const x of q.cases) if (!isFinal(x.status)) x.tries = 0;
        return settle(q);

      case 'stop': {
        if (q.state === QUEUE_STATE.DONE) return null;
        q.state = QUEUE_STATE.STOPPED;
        q.pauseReason = '';
        q.pauseText = '';
        const cur = q.current ? findCase(q, q.current) : null;
        if (cur && cur.status === CASE_STATUS.RUNNING) {
          cur.status = cur.decision ? CASE_STATUS.DECISION : CASE_STATUS.WAITING;
          cur.partial = true;
        }
        // The merge page goes on by itself; its result is still noted when it ends.
        releaseCurrent(q);
        return q;
      }

      case 'retry': {
        const wanted = new Set(Array.isArray(a.hs) ? a.hs : []);
        let n = 0;
        for (const x of q.cases) {
          if (!wanted.has(x.h) || !isFinal(x.status)) continue;
          x.status = CASE_STATUS.WAITING;
          x.error = '';
          x.tries = 0;
          x.retried = 0;
          x.merge = null;
          x.hiddenByUser = false;
          n += 1;
        }
        if (!n) return null;
        if (q.state === QUEUE_STATE.DONE || q.state === QUEUE_STATE.STOPPED) q.state = QUEUE_STATE.RUNNING;
        if (Number.isInteger(a.tabId)) q.tabId = a.tabId;
        q.streak = 0;
        return q;
      }

      case 'retab': {
        if (!Number.isInteger(a.to)) return null;
        let changed = false;
        if (q.tabId === a.from) { q.tabId = a.to; changed = true; }
        if (q.mergeTabId === a.from) { q.mergeTabId = a.to; changed = true; }
        return changed ? q : null;
      }

      case 'tabLeft':
        if (!Number.isInteger(a.tabId) || q.tabId !== a.tabId || q.state !== QUEUE_STATE.RUNNING) return null;
        pauseWith(q, PAUSE.LEFT, 'UYAP sekmesi portaldan ayrıldığı için kuyruk duraklatıldı.');
        return q;

      case 'tabClosed': {
        let changed = false;
        if (Number.isInteger(a.tabId) && q.mergeTabId === a.tabId) {
          const m = q.cases.find((x) => x.h === q.current);
          if (m && !m.merge) m.merge = { ok: false, error: 'Birleşik PDF sayfası, oluşturma bitmeden kapatıldı.' };
          q.mergeTabId = null;
          if (q.phase === 'merge') releaseCurrent(q);
          settle(q);
          changed = true;
        }
        if (Number.isInteger(a.tabId) && q.tabId === a.tabId) {
          q.tabId = null;
          if (q.state === QUEUE_STATE.RUNNING) {
            pauseWith(q, PAUSE.TAB, 'UYAP sekmesi kapandığı için kuyruk duraklatıldı.');
          }
          changed = true;
        }
        return changed ? q : null;
      }

      default:
        return null;
    }
  }

  /**
   * Cases that would be saved into the same folder (the folder name holds the esas no and the court,
   * not the kind of the file): [{ folder, hs }], for rows [{ h, folder }].
   */
  function folderClashes(rows) {
    const by = new Map();
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || !r.h || !r.folder) continue;
      const key = String(r.folder).normalize('NFC').toLocaleLowerCase('tr-TR');
      if (!by.has(key)) by.set(key, { folder: r.folder, hs: new Set() });
      by.get(key).hs.add(r.h);
    }
    return Array.from(by.values()).filter((x) => x.hs.size > 1).map((x) => ({ folder: x.folder, hs: Array.from(x.hs) }));
  }

  const exported = {
    QUEUE_VERSION,
    QUEUE_KEY,
    QUEUE_STATE,
    CASE_STATUS,
    PAUSE,
    FAILURE_STREAK_LIMIT,
    MAX_TRIES,
    AUTO_RETRIES,
    isFinal,
    isValidQueue,
    isActive,
    findCase,
    nextCase,
    summaryOf,
    withoutCaseName,
    createQueue,
    applyAction,
    folderClashes
  };

  ns.caseQueue = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
