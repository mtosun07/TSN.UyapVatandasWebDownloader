/**
 * The order of the works done in the UYAP tabs: which work has the turn, which ones wait for it, how far
 * each one is, what the last ones ended with and what was told about them. Pure functions; the
 * background is the only writer.
 *
 * One turn for all the UYAP tabs: one work at a time leads a portal page (two at once were never tried
 * on the portal, and a document of the wrong case could be saved). A work asked for meanwhile waits
 * (ask); it is given the turn when the one before it ends. A long work gives way to the short works that
 * wait and goes on by itself after them: a queue between two of its cases ('load' with between), a
 * download between two of its documents (its run is put into the record of a page refresh: 'load' with
 * refresh), a check of the watch between two cases. A paused run gives its tab up the same way and is
 * paused again when it comes back.
 *
 * The record (WORK_KEY) lives in chrome.storage.session: never written to disk, gone when the browser
 * closes. It stands beside the works' own records (the queue, the check of the watch, the hiding work,
 * the case opened for a sync) and never in their place: a work's own record is what is true of it, and
 * the background brings this one in line with it (type 'sync').
 *
 * It holds no name of a case: a case is its digest; the page that shows the work looks its name up.
 *
 * What a waiting work is to do is kept apart from this record (REQUEST_KEY, by the work's id): a query
 * may hold an esas no.
 *
 * { v, seq, turn, jobs, done, notes }
 *   turn    the id of the work that has the turn, '' when none
 *   jobs    the works not over: { id, base, source, kind, by, state, startedAt, updatedAt, tabId, h, progress,
 *           reason, text, until, expiresAt, cancelling }; source '': the work has no record of its own yet.
 *           Of a work that was asked for: { short, what, key, asked (its place in the line), page (led by a
 *           page of Kâtip, which sends its message again when `ready`), needs (the UYAP tab is prepared
 *           first), starting, startBy, call ('due': the background is to start it, 'sent'), begun, tries,
 *           waited, before (the state a waiting or starting work had: it is to be gone on with) };
 *           holds: the queue's case is in the memory of its page, which must not be loaded again;
 *           gives (told by its page): the run can be put into the record of a page refresh and gone on
 *           with; asks: the queue's case waits for a decision of the user ('naming' | 'check'); kept: its
 *           run is in that record now, its page is another work's (a download is then told by no tab:
 *           source 'kept:<id>'); restoring: it comes back paused, as it was;
 *           held: the line stopped for it ('session' | 'left' | 'closed'): it waits, gave way or is paused, and
 *           does not go on before the user says so (release); told: the user was asked and left it for later;
 *           after: digests of the cases to be downloaded before it begins (since: a download that ended
 *           before then is not the one)
 *   out     the UYAP session was seen to be over and no logged-in page since: the user is not asked yet
 *   done    the works that ended last (MAX_DONE), the newest first, with endedAt
 *   notes   what was told last (MAX_NOTES), the newest first: { id, at, tone, text, origin, jobId, about, until, over,
 *           stands }; stands: it tells how things are (paused, the line stopped), not what happened: over when they
 *           are not so any more; off: it tells that the tab is off the portal: over when the work comes back
 */
(function initWorkOrder(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const WORK_VERSION = 1;
  const WORK_KEY = 'katip_is_sirasi';
  const MAX_DONE = 20;
  const MAX_NOTES = 20;
  // A download whose page was loaded again and that goes on within this time is the same work
  const REVIVE_MS = 15 * 60 * 1000;
  const REQUEST_KEY = 'katip_is_istekleri';
  /* The same work never waits twice, so a user has few of them; the limit keeps the session memory
     (10 MB, 1 MB in Chrome 110 and 111) and the list on the pages from growing without end. */
  const MAX_WAITING = 50;
  // How long a work given the turn may take to begin: a page to send its message again, a UYAP tab to
  // answer, a UYAP tab to open the case or the list (which may load the page again, at most START_TRIES times)
  const CLAIM_MS = 20 * 1000;
  const START_MS = 60 * 1000;
  const PREPARE_MS = 3 * 60 * 1000;
  const START_TRIES = 4;
  // A work under way that has no record of its own (a reading): over when nothing is heard of it for this long
  const BEGUN_MS = 15 * 60 * 1000;

  const KIND = Object.freeze({
    QUEUE: 'queue', DOWNLOAD: 'download', WATCH: 'watch', LIST: 'list', HIDE: 'hide', UNHIDE: 'unhide',
    HIDDEN_LIST: 'hiddenList', SYNC_OPEN: 'syncOpen', HEARINGS: 'hearings', SCAN: 'scan'
  });
  const STATE = Object.freeze({
    RUNNING: 'running',
    // Waits for the user: the portal's question, the choice for long names
    USER: 'user',
    PAUSED: 'paused',
    WAITING: 'waiting',
    // It let the short works before it; it goes on by itself
    YIELDED: 'yielded',
    STOPPED: 'stopped',
    DONE: 'done',
    FAILED: 'failed'
  });
  const NAMES = Object.freeze({
    queue: 'Birden çok dava', download: 'Dava indirme', watch: 'Takip denetimi', list: 'Dava listesinin okunması',
    hide: 'Dava dosyası gizleme', unhide: 'Gizliliği kaldırma', hiddenList: 'Gizli dava dosyaları listesinin okunması',
    syncOpen: 'Eşitleme için dava açma', hearings: 'Duruşma sorgusu', scan: 'Evrakların sayılması'
  });
  /* Works told by what they do, not by their kind. */
  const WHAT = Object.freeze({
    selection: 'Evrak listesinin okunması', manifest: 'Eşitleme için evrak listesinin okunması', evrakTab: 'Evrak sekmesinin açılması',
    screenList: 'Ekrandaki dava listesinin okunması', watchOpen: 'Davanın takibe alınması'
  });
  const nameOf = (job) => WHAT[job.what] || NAMES[job.kind];

  /* Why the line stopped: nothing in it begins or goes on by itself until the user says so. */
  const HOLD = Object.freeze({ SESSION: 'session', LEFT: 'left', CLOSED: 'closed' });
  const HOLD_WHY = Object.freeze({ session: 'UYAP oturumu sona erdiği', left: 'UYAP sekmesi portaldan ayrıldığı', closed: 'UYAP sekmesi kapandığı' });
  // Chrome asks whether the portal may download several files: a run paused until the user has answered it
  // (caseQueue.PAUSE.CHROME)
  const CHROME_ASKS = 'MULTI_DOWNLOAD';

  /* Works that take long; the others are short: these give way to them. */
  const LONG = Object.freeze(['queue', 'download', 'watch']);

  const HIDES = Object.freeze(['hide', 'unhide']);

  const isLong = (job) => Boolean(job) && LONG.includes(job.kind);
  const isLive = (job) => Boolean(job) && [STATE.RUNNING, STATE.USER].includes(job.state);
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
  const fmt = (n) => num(n).toLocaleString('tr-TR');

  const empty = () => ({ v: WORK_VERSION, seq: 0, turn: '', jobs: [], done: [], notes: [] });
  const isValid = (s) => Boolean(s && typeof s === 'object' && s.v === WORK_VERSION && Array.isArray(s.jobs) && Array.isArray(s.done) && Array.isArray(s.notes));

  // ---------- A work's own record → how it stands ----------

  function fromQueue(q) {
    const cq = ns.caseQueue;
    if (!cq || !cq.isValidQueue(q)) return null;
    const sum = cq.summaryOf(q);
    const stopped = q.state === cq.QUEUE_STATE.STOPPED;
    // A stopped queue with cases left can be gone on with: it stays among the works until it is closed
    const state = stopped ? (sum.waiting ? STATE.STOPPED : STATE.DONE) : { running: STATE.RUNNING, paused: STATE.PAUSED, done: STATE.DONE }[q.state];
    return {
      base: `queue:${q.id}`, kind: KIND.QUEUE, by: 'user', state, tabId: q.tabId, h: q.current || '', startedAt: q.createdAt,
      progress: { done: sum.finished, total: sum.total, place: sum.index, left: sum.waiting, trouble: sum.failed + sum.partial + sum.hidden, merging: q.phase === 'merge' },
      reason: q.state === cq.QUEUE_STATE.PAUSED ? q.pauseReason : '', text: q.state === cq.QUEUE_STATE.PAUSED ? q.pauseText : ''
    };
  }

  function fromWatch(run) {
    if (!run || !run.id || !Array.isArray(run.hs) || !Array.isArray(run.done)) return null;
    const list = run.list || null;
    return {
      base: `watch:${run.id}`, kind: run.hs.length ? KIND.WATCH : KIND.LIST, by: 'user', state: STATE.RUNNING, tabId: run.tabId, h: run.current || '', startedAt: run.startedAt,
      progress: { done: run.done.length, total: run.hs.length, ...(list ? { lists: list.done.length, listTotal: list.keys.length } : {}) },
      // (One that gave way does not move meanwhile.)
      expiresAt: run.away ? 0 : num(run.updatedAt) + 10 * 60 * 1000
    };
  }

  function fromHide(job) {
    if (!job || !['hide', 'unhide', 'read'].includes(job.kind) || !Array.isArray(job.items)) return null;
    const results = Array.isArray(job.results) ? job.results : [];
    const asks = job.state === 'running' && job.consent === 'pending' && Boolean(job.question) && !job.cancel;
    const item = job.items[job.i] || {};
    return {
      base: `hide:${job.at}`, kind: job.kind === 'read' ? KIND.HIDDEN_LIST : job.kind, by: 'user', tabId: job.tabId, h: item.h || '', startedAt: job.at,
      state: job.state === 'running' ? (asks ? STATE.USER : STATE.RUNNING) : results.some((r) => r.outcome === 'cancelled') ? STATE.STOPPED : job.state === 'failed' || results.some((r) => r.outcome === 'failed') ? STATE.FAILED : STATE.DONE,
      progress: { done: job.i, total: job.items.length, ok: results.filter((r) => r.outcome === 'done').length },
      reason: asks ? 'question' : '', text: job.state === 'failed' ? String(job.error || '') : '',
      until: asks ? num(job.consentUntil) : 0, cancelling: Boolean(job.cancel) && job.state === 'running',
      expiresAt: num(job.updatedAt || job.at) + 30 * 60 * 1000
    };
  }

  function fromSyncOpen(rec) {
    if (!rec || !rec.caseHash) return null;
    return {
      base: `syncOpen:${rec.caseHash}`, kind: KIND.SYNC_OPEN, by: 'user', tabId: rec.tabId, h: rec.caseHash, startedAt: rec.at,
      state: { opening: STATE.RUNNING, done: STATE.DONE, failed: STATE.FAILED }[rec.state] || STATE.FAILED,
      progress: {}, text: String(rec.error || ''), ...(rec.state === 'opening' ? { expiresAt: num(rec.at) + 5 * 60 * 1000 } : {})
    };
  }

  /**
   * What a UYAP tab tells of itself (its public state): { job } the work it does by itself (null: none),
   * { docs } how far the queue's case is. A tab busy with a work kept in the background tells nothing here.
   */
  function fromTab(tabId, st) {
    if (!st || typeof st !== 'object') return null;
    const p = st.progress || {};
    const docs = { done: num(p.completed) + num(p.skipped) + num(p.failed), total: num(p.total) };
    const work = st.work || {};
    const asks = st.runStatus === 'AWAITING_DECISION' ? (st.preCheck ? 'check' : 'naming') : '';
    if (work.kept) return work.kept === 'queue' ? { docs, h: st.caseHash || '', held: work.held === true, gives: work.gives === true, asks } : null;
    const at = { tabId, h: st.caseHash || '', by: 'user' };
    if (num(work.hearingsUntil) > 0) return { job: { ...at, base: `tab:${tabId}:hearings`, h: '', kind: KIND.HEARINGS, state: STATE.RUNNING, progress: {}, expiresAt: num(work.hearingsUntil) } };
    if (st.runStatus === 'SCANNING') return { job: { ...at, base: `tab:${tabId}:scan`, kind: KIND.SCAN, state: STATE.RUNNING, progress: {} } };
    let state = {
      RUNNING: STATE.RUNNING, STOPPING: STATE.RUNNING, PAUSED: STATE.PAUSED, AWAITING_DECISION: STATE.USER,
      COMPLETED: STATE.DONE, COMPLETED_WITH_ERRORS: STATE.DONE, STOPPED: STATE.STOPPED, ERROR: STATE.FAILED
    }[st.runStatus];
    if (!state) return { job: null, hearingsOver: work.hearingsEnded === true, stopped: work.hearingsStopped === true };
    // “Durdur” is shown at once, but the run may still be writing its last file: its page is not free yet. (One
    // that is done has written everything; it only counts its page again, which its own page waits for.)
    if (work.open === true && [STATE.STOPPED, STATE.FAILED].includes(state)) state = STATE.RUNNING;
    const over = [STATE.DONE, STATE.STOPPED, STATE.FAILED].includes(state);
    return {
      job: {
        ...at, base: `tab:${tabId}:download:${at.h}`, kind: KIND.DOWNLOAD, state, over,
        // (partial: attachments the portal did not open are missing as well, and are no failed documents)
        progress: { ...docs, trouble: num(p.failed), ...(st.runStatus === 'COMPLETED_WITH_ERRORS' ? { partial: true } : {}) }, gives: work.gives === true,
        reason: state === STATE.USER ? 'naming' : state === STATE.PAUSED ? String(st.pauseReason || 'USER') : ''
      }
    };
  }

  // ---------- The record ----------

  /** A line for the list of what was told: one that names a case (an esas no is in it, as in a title or as in the name of a folder) is left out. */
  function keptText(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return /(^|[^\d])\d{4}\s*[/-]\s*\d+/.test(t) ? '' : t.slice(0, 300);
  }

  /* Why a download is paused, when its page tells only a word for it (a queue tells the sentence itself). */
  const PAUSED_WHY = Object.freeze({
    SESSION_EXPIRED: 'UYAP oturumu sona erdi; portala yeniden giriş yapıldıktan sonra iş sürdürülebilir.',
    SESSION_MAYBE: 'UYAP oturumu sona ermiş olabilir; portalda oturumun açık olduğu görüldükten sonra iş sürdürülebilir.',
    ERROR_STREAK: 'Art arda birkaç evrak alınamadı; ayrıntısı UYAP sekmesindeki Kâtip kartındadır.'
  });
  const pausedWhy = (job) => keptText(job.text) || PAUSED_WHY[job.reason] || '';

  const CHROME_ASKS_TEXT = 'Chrome, UYAP sekmesinde birden çok dosya indirmek için izin soruyor olabilir. Soruda “İzin ver” seçildikten sonra iş sürdürülmelidir.';

  /** What is told when a work changes ({ tone, text, until }), or null. What the user did is not told. */
  function noteOf(prev, job, pausedBefore) {
    const name = nameOf(job);
    if (job.state === STATE.USER && (!prev || prev.state !== STATE.USER)) {
      return job.reason === 'question'
        ? { tone: 'warn', text: `${name}: portalın sorusu onayınızı bekliyor.`, until: job.until }
        : { tone: 'warn', stands: true, text: `${name}: uzun dosya adları için kararınız bekleniyor.` };
    }
    if (job.state === STATE.PAUSED && job.reason === CHROME_ASKS && !pausedBefore) return { tone: 'warn', stands: true, text: `${name} duraklatıldı: ${CHROME_ASKS_TEXT}` };
    if (job.state === STATE.PAUSED && job.reason !== 'USER' && !pausedBefore) {
      return { tone: 'warn', stands: true, text: `${name} duraklatıldı.${pausedWhy(job) ? ` ${pausedWhy(job)}` : ''}` };
    }
    if (!prev || [KIND.SCAN, KIND.HEARINGS, KIND.SYNC_OPEN].includes(job.kind)) return null;
    const p = job.progress || {};
    if (job.state === STATE.FAILED) return { tone: 'error', text: `${name} tamamlanamadı.${keptText(job.text) ? ` ${keptText(job.text)}` : ''}` };
    if (job.state !== STATE.DONE) return null;
    if (job.kind === KIND.QUEUE) return p.trouble
      ? { tone: 'warn', text: `${name} indirmesi bitti: ${fmt(p.total)} davadan ${fmt(p.trouble)} tanesinde eksik var.` }
      : { tone: 'ok', text: `${name} indirmesi bitti: ${fmt(p.total)} dava.` };
    if (job.kind === KIND.DOWNLOAD) return p.trouble
      ? { tone: 'warn', text: `${name} bitti: ${fmt(p.total)} evraktan ${fmt(p.trouble)} tanesi alınamadı.` }
      : { tone: 'ok', text: `${name} bitti: ${fmt(p.total)} evrak.` };
    if (HIDES.includes(job.kind) && !num(p.ok)) return { tone: 'warn', text: `${name}: hiçbir dava dosyasında işlem yapılmadı.` };
    if (HIDES.includes(job.kind)) return p.ok === p.total
      ? { tone: 'ok', text: `${name} bitti: ${fmt(p.total)} dava dosyası.` }
      : { tone: 'warn', text: `${name} bitti: ${fmt(p.total)} dava dosyasından ${fmt(p.ok)} tanesinde işlem yapıldı.` };
    if (job.kind === KIND.HIDDEN_LIST) return { tone: 'info', text: 'Gizli dava dosyaları listesi okundu.' };
    // The check of the watch and the reading of the list tell their own result ('result')
    return null;
  }

  function addNote(s, note, now) {
    if (!note) return;
    s.seq += 1;
    // A newer event of a work takes the place of its earlier one
    const rest = note.jobId ? s.notes.filter((n) => n.jobId !== note.jobId) : s.notes;
    s.notes = [{ id: s.seq, at: now, tone: note.tone, text: note.text, origin: note.origin || 'work', jobId: note.jobId || '', about: note.about || '', until: num(note.until), ...(note.stands ? { stands: true } : {}), ...(note.off ? { off: true } : {}) }, ...rest].slice(0, MAX_NOTES);
  }

  function finish(s, job, changes, now) {
    s.jobs = s.jobs.filter((j) => j.id !== job.id);
    const { expiresAt, until, cancelling, over, holds, gives, asks, kept: away, restoring, short, key, asked, page, needs, ready, starting, startBy, call, begun, tries, waited, before, held, told, after, since, ...rest } = { ...job, ...changes };
    const ended = { ...rest, endedAt: now, updatedAt: now };
    // Nothing is awaited from the user any more
    if (['question', 'naming'].includes(ended.reason)) ended.reason = '';
    s.done = [ended, ...s.done.filter((d) => d.id !== job.id)].slice(0, MAX_DONE);
    return ended;
  }

  // ---------- The turn ----------

  const waitingOf = (s) => s.jobs.filter((j) => j.state === STATE.WAITING).sort((x, y) => x.asked - y.asked);

  /** Nothing keeps it from its turn: the line did not stop for it, no case is to be downloaded before it. */
  const canGo = (j) => !j.held && !(Array.isArray(j.after) && j.after.length);

  /**
   * The work whose run is paused in the memory of this tab's page: loading the page again would end it,
   * so nothing else is begun in that tab (other works go on, in other tabs too) until the page has put
   * the run away for a short work that waits (pausedInTheWay).
   */
  const holderOfTab = (s, tabId) => s.jobs.find((j) => j.tabId === tabId && !j.kept && [STATE.PAUSED, STATE.WAITING].includes(j.state) && (j.source === `tab:${tabId}` || (j.source === 'queue' && j.holds))) || null;
  /**
   * What keeps this work from beginning in this tab: a paused run in its page's memory, or, for a long work,
   * a run that was put away there and is not gone on with yet (the tab has room for one such record).
   */
  function blockerOf(s, job, tabId = job.tabId) {
    const held = holderOfTab(s, tabId) || (isLong(job) && !job.short ? s.jobs.find((j) => j.tabId === tabId && j.kept && j.held) : null);
    return held && held.id !== job.id ? held : null;
  }
  const mayStart = (s, job) => !blockerOf(s, job);

  /** A short work waits that could begin if the work under way let it. */
  const shortWaits = (s) => waitingOf(s).some((j) => j.short && canGo(j) && mayStart(s, j));

  /** The work of this tab is to give way at its next safe point: asked by its page before each document or case. */
  function mustYield(state, tabId) {
    const holder = isValid(state) ? state.jobs.find((j) => j.id === state.turn) : null;
    return Boolean(holder && holder.tabId === tabId && holder.state === STATE.RUNNING && isLong(holder) && !holder.short && shortWaits(state));
  }

  /** The tabs whose page holds a paused run that stands in the way of a short work, and can put it away now. */
  function pausedInTheWay(state) {
    if (!isValid(state)) return [];
    const holder = state.jobs.find((j) => j.id === state.turn);
    // (Not for a long work that does not give way: the short one could not begin.)
    if (holder && isLong(holder) && !holder.short && !(holder.kind === KIND.WATCH || holder.gives)) return [];
    const held = waitingOf(state).filter((j) => j.short && canGo(j)).map((j) => holderOfTab(state, j.tabId)).filter((j) => j && j.gives);
    return [...new Set(held.map((j) => j.tabId))];
  }

  /** Nothing leads a portal page now, and nothing is about to. */
  const isFree = (s) => !s.jobs.some((j) => isLive(j) || (j.state === STATE.YIELDED && !j.held));

  /** The turn is given to a work that waited, or back to one that gave way: the background is to start it. */
  function giveTurn(s, job, now) {
    s.turn = job.id;
    job.starting = true;
    job.startBy = now + START_MS;
    job.updatedAt = now;
    if (job.state === STATE.WAITING) job.startedAt = job.before ? job.startedAt : now;
    else {
      // It comes back to its page: running, or paused as it was
      Object.assign(job, { begun: false, ready: false, tries: 0, waited: false });
      if (job.state === STATE.PAUSED) Object.assign(job, { before: STATE.PAUSED, restoring: true });
    }
    job.state = STATE.RUNNING;
    if (job.page && !job.needs) {
      job.ready = true;
      job.startBy = now + CLAIM_MS;
    } else job.call = 'due';
  }

  /** The turn stays with the work that has it while it runs; then the next one has it. */
  function settleTurn(s, now) {
    const holder = s.jobs.find((j) => j.id === s.turn);
    if (!isLive(holder)) {
      s.turn = '';
      // One that runs already (it began without asking), else the short works that wait in the order they
      // were asked for, then those that gave way to them (a paused one gets its page back), then the long
      // ones that wait
      const live = s.jobs.filter(isLive).sort((a, b) => a.startedAt - b.startedAt)[0];
      const next = waitingOf(s).filter((j) => canGo(j) && mayStart(s, j));
      const given = next.find((j) => j.short) || s.jobs.find((j) => j.state === STATE.PAUSED && j.kept && !j.held) || s.jobs.find((j) => j.state === STATE.YIELDED && !j.held) || next[0];
      if (live) s.turn = live.id;
      else if (given) giveTurn(s, given, now);
    }
    // An answer that is no longer awaited
    s.notes = s.notes.map((n) => (n.jobId && !n.over && !s.jobs.some((j) => j.id === n.jobId && (j.held || (j.restoring && !n.off) || [STATE.USER, STATE.PAUSED].includes(j.state))) ? { ...n, over: true } : n));
    // The line that stopped goes on, or nothing of it is left
    if (!s.jobs.some(isHeldBack)) s.notes = s.notes.map((n) => (n.stands && !n.jobId && !n.over ? { ...n, over: true } : n));
    return s;
  }

  /** Whether a work that begins to be told by its own record is the one asked for. */
  function isAskedFor(job, source, snap) {
    if (job.source || job.state !== STATE.RUNNING) return false;
    if (source === 'watch') return [KIND.WATCH, KIND.LIST].includes(job.kind);
    if (source.startsWith('tab:')) return job.tabId === snap.tabId && job.kind === snap.kind;
    return job.kind === snap.kind;
  }

  /**
   * A page was loaded for the work whose run was put away, or the run cannot come back (refresh: its
   * record is there). A download without its record is over; a queue opens its case again.
   */
  function takeBack(s, job, refresh, now, end = {}) {
    job.kept = false;
    if (job.kind === KIND.DOWNLOAD) {
      if (!refresh) return finish(s, job, { state: STATE.STOPPED, cut: true, ...end }, now);
      job.source = `tab:${job.tabId}`;
    }
    if (job.restoring) {
      Object.assign(job, { state: STATE.PAUSED, before: '', restoring: false, starting: false, startBy: 0, call: '' });
      if (job.source === 'queue') job.holds = refresh;
      if (s.turn === job.id) s.turn = '';
    }
    return job;
  }

  /** A work that could not be begun: what waited is told about (whoever asked for it may be gone), and kept among the ended ones. */
  function failStart(s, job, text, now) {
    if (job.before) {
      job.state = job.before;
      Object.assign(job, { before: '', starting: false, startBy: 0, call: '', asked: 0 });
    } else if (job.waited) finish(s, job, { state: STATE.FAILED, text: keptText(text) }, now);
    else s.jobs = s.jobs.filter((j) => j !== job);
    if (job.waited && !job.page) addNote(s, { tone: 'error', text: `${nameOf(job)} başlatılamadı.${keptText(text) ? ` ${keptText(text)}` : ''}` }, now);
  }

  // ---------- The line stopped ----------

  /** A work held that the user is asked about (a run they paused themselves comes back paused, unasked). */
  const isHeldBack = (j) => Boolean(j.held) && !(j.state === STATE.PAUSED && j.kept);

  /**
   * The line stops: what waits, gave way or was put away does not go on by itself. Asked about again at the
   * next login, also when it was left for later before. Whether anything changed.
   */
  function hold(s, why, now) {
    let changed = false;
    for (const j of s.jobs) {
      if (!([STATE.WAITING, STATE.YIELDED].includes(j.state) || (j.state === STATE.PAUSED && j.kept))) continue;
      if (j.held && !j.told) continue;
      Object.assign(j, { held: j.held || why, told: false });
      changed = true;
    }
    const added = changed;
    if (why === HOLD.SESSION && !s.out && s.jobs.some((j) => j.held)) {
      s.out = true;
      changed = true;
    }
    const n = s.jobs.filter(isHeldBack).length;
    if (added && n) addNote(s, { tone: 'warn', stands: true, text: `${HOLD_WHY[why]} için iş sırası durdu: ${fmt(n)} iş bekliyor. Portala giriş yapılınca sürdürülüp sürdürülmeyeceği sorulur.` }, now);
    return changed;
  }

  /** The user goes on with the line (or with a work of it: the portal is there again). Whether anything was held. */
  function letGo(s) {
    const held = s.jobs.filter((j) => j.held);
    s.out = false;
    for (const j of held) {
      Object.assign(j, { held: '', told: false });
      // A check of the watch whose tab was off the portal: its page is loaded again when it has the turn
      if (isWatch(j) && j.state === STATE.PAUSED) Object.assign(j, { state: STATE.YIELDED, reason: '' });
    }
    return held.length > 0;
  }

  /** A work given the turn that could not begin as the portal was not there: it stands as it stood before. */
  function putBack(s, j) {
    if (j.before && !j.restoring) Object.assign(j, { state: j.before, asked: 0, waited: false });
    else j.state = j.restoring ? STATE.PAUSED : j.source ? STATE.YIELDED : STATE.WAITING;
    Object.assign(j, { before: '', restoring: false, starting: false, startBy: 0, call: '', begun: false, ready: false, tries: 0 });
    if (s.turn === j.id) s.turn = '';
  }

  /**
   * What a logged-in portal page of this tab asks the user about: { count, text } (count 0: nothing). The
   * works held, and those of this tab that paused as the session ended or the tab left the portal; with them
   * the queue whose tab was closed.
   */
  // (tabId null: asked on a page of Kâtip, for whichever tab)
  const askedOf = (s, tabId) => {
    const held = s.jobs.filter((j) => isHeldBack(j) && !j.told);
    const own = s.jobs.filter((j) => !j.held && !j.told && !j.kept && j.state === STATE.PAUSED && (((tabId === null || j.tabId === tabId) && ['SESSION_EXPIRED', 'TAB_LEFT'].includes(j.reason)) || (held.length && j.source === 'queue' && j.reason === 'TAB_CLOSED')));
    return [...held, ...own];
  };
  // (off: tabs not on the portal: a run put away in one, or a check of the watch, cannot go on from another tab)
  const ownTabOnly = (j) => Boolean(j.kept) || j.source.startsWith('watch');
  const askedHere = (s, tabId, off) => askedOf(s, tabId).filter((j) => !(ownTabOnly(j) && (off || []).includes(j.tabId)));
  function heldQuestion(state, tabId, off = []) {
    const jobs = isValid(state) ? askedHere(state, tabId, off) : [];
    if (!jobs.length) return { count: 0, text: '' };
    const whys = jobs.map((j) => j.held || { SESSION_EXPIRED: HOLD.SESSION, TAB_LEFT: HOLD.LEFT }[j.reason] || HOLD.CLOSED);
    const why = [HOLD.SESSION, HOLD.LEFT, HOLD.CLOSED].find((w) => whys.includes(w));
    return { count: jobs.length, text: `${HOLD_WHY[why]} için iş sırası durdu: ${fmt(jobs.length)} iş bekliyor. Sürdürülsün mü?` };
  }

  /**
   * How the cases stand that are to be downloaded before a waiting work ({ pending, done }). queue: the queue's
   * record; waiting: digests of the cases of a queue that itself waits in the line. A case in neither list
   * will not be downloaded (or not all of it was).
   */
  function downloadsBefore(state, queue, waiting = []) {
    const cq = ns.caseQueue;
    const hs = [...new Set((isValid(state) ? state.jobs : []).flatMap((j) => j.after || []))];
    const out = { pending: [], done: [] };
    for (const h of hs) {
      const c = cq && cq.isValidQueue(queue) ? cq.findCase(queue, h) : null;
      const job = state.jobs.some((j) => j.kind === KIND.DOWNLOAD && j.h === h);
      // One that ended before the hiding was asked for is not the one it waits for
      const since = Math.min(...state.jobs.filter((j) => (j.after || []).includes(h)).map((j) => j.since || j.startedAt));
      const over = state.done.find((d) => d.kind === KIND.DOWNLOAD && d.h === h && d.endedAt >= since);
      if (job || waiting.includes(h) || (c && !cq.isFinal(c.status))) out.pending.push(h);
      else if ((c && [cq.CASE_STATUS.DONE, cq.CASE_STATUS.EMPTY].includes(c.status)) || (over && over.state === STATE.DONE && !(over.progress && (over.progress.trouble || over.progress.partial)))) out.done.push(h);
    }
    return out;
  }

  const copyOf = (state) => {
    const prev = isValid(state) ? state : empty();
    return { ...prev, jobs: prev.jobs.map((j) => ({ ...j })), done: prev.done.slice(), notes: prev.notes.slice() };
  };

  /**
   * A work is asked for: { state (null: nothing changed), answer }. answer:
   *   { go: id }              it has the turn: the asker begins it now
   *   { queued: { id, text } } it waits in the line
   *   { error }               the same work goes on or waits already, or the line is full
   * req: { id (a page's own mark for its work: asked with again and again), kind, short, what, key, tabId, h,
   * page, needs, later (not begun by the asker), source (the paused or stopped work to be gone on with),
   * after (digests of the cases to be downloaded first), since (when the user was asked about them) }.
   */
  function ask(state, req, now) {
    const s = copyOf(state);
    const queued = (job) => ({ state: s, answer: { queued: { id: job.id, text: queuedText(s, job) } } });
    const go = (job) => {
      Object.assign(job, { state: STATE.RUNNING, starting: true, begun: true, startBy: now + BEGUN_MS, call: '', updatedAt: now });
      s.turn = job.id;
      return { state: s, answer: { go: job.id } };
    };
    const known = req.id ? s.jobs.find((j) => j.id === req.id) : null;
    if (known) {
      if (s.turn !== known.id || (known.starting && !known.begun && !known.ready)) return queued(known);
      if (known.begun) return { state: null, answer: { go: known.id } };
      return go(known);
    }
    // (A short work done in that tab meanwhile is told by the same source: another kind of work.)
    // The user goes on with a work that stood still: the portal is there again, for the rest of the line too
    const freed = req.source ? letGo(s) : false;
    const as = (answer) => ({ state: freed ? settleTurn(s, now) : null, answer });
    const stands = req.source ? s.jobs.find((j) => j.source === req.source && (req.source === 'queue' || j.kind === req.kind)) : null;
    // “Sürdür” for a paused download whose page is another work's now: it comes back running
    const away = req.source && !stands ? s.jobs.find((j) => j.source === req.source.replace('tab:', 'kept:')) : null;
    if (away) {
      if (away.restoring) Object.assign(away, { before: '', restoring: false, reason: '' });
      else Object.assign(away, { state: STATE.YIELDED, reason: '', updatedAt: now });
      const text = `${nameOf(away)} sürdürülecek: ${whyText(away, now, s) || 'sayfası yenilenince sürecek.'}`;
      return { state: settleTurn(s, now), answer: { queued: { id: away.id, text } } };
    }
    if (stands) {
      if (stands.state === STATE.WAITING) return as({ error: `${nameOf(stands)} zaten sırada.` });
      // It runs already, or it only gave way for a moment: there is nothing to wait for
      if (![STATE.PAUSED, STATE.STOPPED].includes(stands.state)) return as({ go: '' });
      stands.before = stands.state;
      s.seq += 1;
      Object.assign(stands, { waited: false, ready: false, tries: 0 });
      if (isFree(s) && mayStart(s, stands)) return go(stands);
      Object.assign(stands, { state: STATE.WAITING, asked: s.seq, waited: true, begun: false, short: false, updatedAt: now });
      const answer = queued(stands);
      if (freed) settleTurn(s, now);
      return answer;
    }
    const name = nameOf(req);
    const waiting = waitingOf(s);
    const twin = waiting.find((j) => j.key && j.key === req.key);
    if (twin) return { state: null, answer: { error: `${name} zaten sırada; yeniden eklenmedi.${twin.held ? ' İş sırası durdu; İşler sayfasından sürdürülebilir.' : ''}` } };
    const same = s.jobs.find((j) => (j.key && j.key === req.key) || (req.kind === KIND.DOWNLOAD && j.kind === KIND.DOWNLOAD && req.h && j.h === req.h) || ([KIND.WATCH, KIND.LIST].includes(req.kind) && j.kind === req.kind && !req.what));
    if (same && isHeldBack(same)) return { state: null, answer: { error: `${name} ara verdi ve iş sırası durdu; yeniden başlatılmadı, İşler sayfasından sürdürülebilir.` } };
    if (same) return { state: null, answer: { error: same.state === STATE.PAUSED ? `${name} duraklatılmış durumda; yeniden başlatılmadı, sürdürülebilir.` : `${name} zaten sürüyor.` } };
    if (waiting.length >= MAX_WAITING) return { state: null, answer: { error: `Sırada en çok ${fmt(MAX_WAITING)} iş bekleyebilir. İşler sayfasında sıradan iş çıkarılıp yeniden denenebilir.` } };
    s.seq += 1;
    s.done = s.done.filter((d) => d.id !== req.id);
    const job = {
      id: req.id || `${req.kind}:${s.seq}`, base: '', source: '', kind: req.kind, by: 'user', state: STATE.WAITING, startedAt: now, updatedAt: now,
      tabId: req.tabId, h: req.h || '', progress: {}, docs: null, reason: '', text: '', until: 0, expiresAt: 0, cancelling: false,
      short: req.short === true, what: req.what || '', key: req.key || '', asked: s.seq, page: req.page === true, needs: req.needs === true,
      after: Array.isArray(req.after) ? req.after.slice() : [], since: req.since || 0
    };
    // It waits for the download of a case, not for the page
    const later = req.later || job.after.length > 0;
    s.jobs.push(job);
    // later: the UYAP tab is to be prepared first (its case is not the one open now)
    if (!later && isFree(s) && mayStart(s, job)) return go(job);
    job.waited = true;
    const answer = queued(job);
    if (later) settleTurn(s, now);
    return answer;
  }

  // What the line keeps of a work besides what its own record tells
  const LINE_FIELDS = Object.freeze(['short', 'what', 'key', 'asked', 'page', 'needs', 'ready', 'starting', 'startBy', 'call', 'begun', 'tries', 'waited', 'before', 'holds', 'kept', 'restoring', 'held', 'told', 'after', 'since']);
  // What a work's page tells and its own record (the queue's) does not
  const PAGE_FIELDS = Object.freeze(['gives', 'asks']);

  const isOver = (snap) => snap.over === true || [STATE.DONE, STATE.FAILED].includes(snap.state) || (snap.state === STATE.STOPPED && snap.kind !== KIND.QUEUE);

  /**
   * The record after an action, or null when nothing changes:
   *   begin   { id, tabId } / ready { id } / end { id, failed, hold, text }   a work given the turn: its UYAP tab
   *                                      begins it; the tab is prepared for the page that leads it; it is over
   *                                      (or goes on by its own record), or could not be begun; hold: as the
   *                                      portal was not there ('session', 'left', 'closed'): it is put back and
   *                                      the line stops
   *   session { tabId }                  a page of this tab shows that the UYAP session is over: the line stops
   *   login   { tabId }                  a page of this tab is logged in
   *   release                            the user goes on with the line
   *   later   { tabId, off }             asked by a page of this tab, the user left the line for later
   *   before  { pending, done }          how the cases stand that are to be downloaded before a waiting work
   *   cancel  { id }                     a waiting work is taken out of the line; a download whose page is
   *                                      another work's now is stopped
   *   called  { id, tabId }              the background asked the UYAP tab to begin it
   *   load    { tabId, refresh, between, checkBetween } a portal page was loaded: what was in the memory of the
   *                                      page before it is over (refresh: a download goes on by its kept
   *                                      record, or gives way with it); between, checkBetween: the queue, the
   *                                      check of the watch of this tab is between two cases
   *   sync    { source, job, outcome }   how the work of this source ('queue', 'watch', 'hide', 'syncOpen', 'tab:<id>')
   *                                      stands now; job null: its record is gone (outcome: how it ended;
   *                                      'drop': it is not kept among the ended ones); of the watch: under (the
   *                                      check that gave way to this one), ended (how the one before it ended)
   *   docs    { done, total, held, gives, asks }  how far the queue's case is; held: it is in its page's memory
   *   result  { kind, text, tone }       what a check of the watch found (counts only)
   *   note    { tone, text }             what a page told the user (a line that names a case is not kept)
   *   retab   { from, to } / left { tabId } / back { tabId }   the tab: a new id, off the portal, on it again
   *   dismiss { id }                     an ended work is taken off the list
   *   expire                             works that have not moved for their time are over
   */
  function applyAction(state, action, now) {
    const a = action && typeof action === 'object' ? action : {};
    const s = copyOf(state);

    switch (a.type) {
      case 'sync': {
        const moved = a.source === 'watch' && setAside(s, a, now);
        const cur = s.jobs.find((j) => j.source === a.source) || null;
        const snap = a.job ? { ...a.job, text: keptText(a.job.text) } : null;
        // The page of the queue's tab tells of itself again: no case of the queue is in its memory
        const held = s.jobs.find((j) => j.source === 'queue' && j.holds && a.source === `tab:${j.tabId}`);
        if (held) held.holds = false;
        const nothing = () => (held || moved ? settleTurn(s, now) : null);
        if (!snap) {
          if (!cur) return nothing();
          // A reading asked for is over when its answer was given ('end')
          if (cur.kind === KIND.SCAN && cur.begun) return nothing();
          // A tab tells only that it is free: a hearings query has ended (or was stopped), a download was cut off
          if (a.outcome === 'drop' || cur.kind === KIND.SCAN) s.jobs = s.jobs.filter((j) => j !== cur);
          else if (cur.kind === KIND.HEARINGS) {
            // The menu loads the portal's page again in the middle of a query: only its end, told, is its end
            if (!a.hearingsOver) return nothing();
            finish(s, cur, { state: a.stopped ? STATE.STOPPED : STATE.DONE }, now);
          }
          else finish(s, cur, { state: a.outcome || STATE.STOPPED, cut: cur.kind === KIND.DOWNLOAD }, now);
          break;
        }
        const same = cur && cur.base === snap.base ? cur : null;
        // A record left behind by a work that stopped moving long ago begins nothing
        if (!cur && snap.expiresAt && now > snap.expiresAt) return nothing();
        // Paused as its tab is off the portal: so until its own record moves again
        if (same && same.reason === 'left' && snap.state === STATE.RUNNING && snap.expiresAt === same.expiresAt) return nothing();
        const asked = same ? null : s.jobs.find((j) => isAskedFor(j, a.source, snap)) || null;
        if (cur && !same) finish(s, cur, a.ended === 'done' ? { state: STATE.DONE } : { state: STATE.STOPPED, cut: cur.state !== STATE.STOPPED }, now);
        if (isOver(snap)) {
          if (!same) {
            if (!cur) return nothing();
            break;
          }
          const ended = finish(s, same, { ...snap, startedAt: same.startedAt, progress: { ...same.progress, ...snap.progress } }, now);
          const note = noteOf(same, ended, false);
          addNote(s, note && { ...note, jobId: same.id }, now);
          break;
        }
        // What the line knows and the work's own record does not: it waits, it gave way, it is about to go on
        if (same && snap.state !== STATE.USER) {
          // Stopped by the user while it waited, or was about, to go on: it does not
          if (snap.state === STATE.STOPPED && same.before && same.before !== STATE.STOPPED) Object.assign(same, { state: STATE.STOPPED, before: '', starting: false, startBy: 0, call: '', asked: 0, waited: false, restoring: false });
          else if (same.state === STATE.WAITING || (same.state === STATE.YIELDED && snap.state === STATE.RUNNING)) snap.state = same.state;
          else if (same.starting && same.before && [STATE.PAUSED, STATE.STOPPED].includes(snap.state)) snap.state = STATE.RUNNING;
          // Gone on with by the user while it came back paused: it comes back running
          else if (snap.state === STATE.RUNNING && same.restoring) Object.assign(same, { before: '', restoring: false });
          else if (snap.state === STATE.RUNNING && same.starting && (same.before || !same.call)) Object.assign(same, { starting: false, startBy: 0, call: '', before: '' });
        }
        const revived = same || asked ? null : s.done.find((d) => d.base === snap.base && (d.kind === KIND.QUEUE || (d.cut && now - d.endedAt < REVIVE_MS))) || null;
        const from = same || asked || revived;
        const line = same || asked;
        const job = {
          docs: null, reason: '', text: '', until: 0, expiresAt: 0, cancelling: false, ...snap, source: a.source,
          id: from ? from.id : `${snap.base}:${s.seq += 1}`,
          startedAt: from ? from.startedAt : num(snap.startedAt) || now,
          updatedAt: now,
          ...(line ? LINE_FIELDS.reduce((o, f) => (line[f] === undefined ? o : { ...o, [f]: line[f] }), {}) : {}),
          ...(asked ? { starting: false, startBy: 0, call: '', what: snap.kind === KIND.SCAN ? asked.what : '' } : {})
        };
        if (line) for (const f of PAGE_FIELDS) if (snap[f] === undefined && line[f] !== undefined) job[f] = line[f];
        // Stopped: its run is not come back to
        if (job.state === STATE.STOPPED) Object.assign(job, { kept: false, restoring: false });
        // Its own record tells that it paused, stopped or goes on: the line does not hold it
        if (job.held && (isLive(job) || job.state === STATE.STOPPED || (job.state === STATE.PAUSED && a.source === 'queue' && !job.kept))) job.held = '';
        const paused = job.state === STATE.PAUSED && !(same && same.state === STATE.PAUSED && same.reason === job.reason);
        if (paused) job.told = false;
        if (job.kind === KIND.SCAN && job.begun) job.startBy = !line.startBy || line.startBy - now < BEGUN_MS / 2 ? now + BEGUN_MS : line.startBy;
        if (job.state !== STATE.RUNNING && job.starting) Object.assign(job, { starting: false, startBy: 0, call: '' });
        if (same && same.docs && same.h === job.h) job.docs = same.docs;
        if (same && JSON.stringify({ ...prevOf(state, same.id), updatedAt: 0 }) === JSON.stringify({ ...job, updatedAt: 0 })) return nothing();
        if (line) s.jobs = s.jobs.map((j) => (j === line ? job : j));
        else s.jobs.push(job);
        if (revived || asked) s.done = s.done.filter((d) => d !== revived && d.base !== job.base);
        // The next step of the work that had the turn (a list read, then its download)
        if (cur && !same && s.turn === cur.id) s.turn = job.id;
        const note = noteOf(from, job, Boolean(same && same.state === STATE.PAUSED && same.reason === job.reason));
        addNote(s, note && { ...note, jobId: job.id }, now);
        // The works that wait would only find that out one after another
        if (paused && job.reason === 'SESSION_EXPIRED') hold(s, HOLD.SESSION, now);
        break;
      }

      case 'session': {
        // (A work goes on in another tab: that tab knows better whether its session is over.)
        const holder = s.jobs.find((j) => j.id === s.turn);
        if (isLive(holder) && Number.isInteger(a.tabId) && holder.tabId !== a.tabId) return null;
        if (!hold(s, HOLD.SESSION, now)) return null;
        break;
      }

      // A run the user had paused and that was put away: it gets its page back, still paused, unasked
      case 'login': {
        const away = s.jobs.filter((j) => j.tabId === a.tabId && j.kept && j.held && j.state === STATE.PAUSED);
        if (!away.length && !s.out) return null;
        s.out = false;
        for (const j of away) j.held = '';
        break;
      }

      case 'release':
        if (!letGo(s)) return null;
        break;

      case 'later': {
        const asked = askedHere(s, a.tabId, a.off);
        if (!asked.length) return null;
        for (const j of asked) j.told = true;
        break;
      }

      case 'before': {
        const { pending = [], done = [] } = a;
        let changed = false;
        for (const j of waitingOf(s).filter((x) => x.after && x.after.length)) {
          if (j.after.some((h) => !pending.includes(h) && !done.includes(h))) {
            const text = 'Önce indirilmesi istenen davanın indirilmesi tamamlanmadığı için işlem başlatılmadı; hiçbir dava dosyasında işlem yapılmadı.';
            finish(s, j, { state: STATE.FAILED, text }, now);
            addNote(s, { tone: 'warn', text: `${nameOf(j)}: ${text}` }, now);
          } else {
            const left = j.after.filter((h) => pending.includes(h));
            if (left.length === j.after.length) continue;
            j.after = left;
          }
          changed = true;
        }
        if (!changed) return null;
        break;
      }

      case 'docs': {
        const q = s.jobs.find((j) => j.source === 'queue');
        // Another tab tells of its own page, not of the queue's
        if (!q || (Number.isInteger(a.tabId) && q.tabId !== a.tabId)) return null;
        const told = { holds: a.held === true, gives: a.gives === true, asks: a.asks || '' };
        const moved = Object.entries(told).some(([f, v]) => (q[f] || (f === 'asks' ? '' : false)) !== v);
        Object.assign(q, told);
        if (!isLive(q) || (a.h && q.h && a.h !== q.h) || (q.docs && q.docs.done === num(a.done) && q.docs.total === num(a.total))) {
          if (!moved) return null;
          break;
        }
        q.docs = { done: num(a.done), total: num(a.total) };
        q.updatedAt = now;
        break;
      }

      case 'begin': {
        const j = s.jobs.find((x) => x.id === a.id);
        if (!j || s.turn !== j.id || !j.starting || j.begun || j.ready || num(j.tries) >= START_TRIES) return null;
        if (blockerOf(s, j, Number.isInteger(a.tabId) ? a.tabId : j.tabId)) return null;
        Object.assign(j, { tries: num(j.tries) + 1, tabId: Number.isInteger(a.tabId) ? a.tabId : j.tabId, call: 'sent', startBy: now + PREPARE_MS, updatedAt: now });
        break;
      }

      case 'ready': {
        const j = s.jobs.find((x) => x.id === a.id);
        if (!j || s.turn !== j.id || !j.starting) return null;
        Object.assign(j, j.page ? { ready: true, startBy: now + CLAIM_MS } : { begun: true, startBy: now + BEGUN_MS }, { updatedAt: now });
        break;
      }

      case 'end': {
        const j = s.jobs.find((x) => x.id === a.id);
        if (!j || (j.state === STATE.WAITING)) return null;
        if (a.hold && j.starting && (j.waited || j.source)) {
          putBack(s, j);
          hold(s, a.hold, now);
          break;
        }
        if (a.failed && (!j.source || j.before)) failStart(s, j, a.text, now);
        else if (!j.source || (j.kind === KIND.SCAN && j.begun)) {
          if (j.waited && !j.page) finish(s, j, { state: STATE.DONE }, now);
          else s.jobs = s.jobs.filter((x) => x !== j);
        } else {
          // Its own record tells the rest; one that did not go on stands as it stood
          if (!j.starting) return null;
          if (j.before) j.state = j.before;
          Object.assign(j, { starting: false, startBy: 0, call: '', before: '' });
        }
        break;
      }

      case 'cancel': {
        const j = s.jobs.find((x) => x.id === a.id);
        if (j && j.kept && j.kind === KIND.DOWNLOAD) {
          finish(s, j, { state: STATE.STOPPED }, now);
          break;
        }
        if (!j || !(j.state === STATE.WAITING || (j.page && j.starting && !j.begun))) return null;
        if (j.before) Object.assign(j, { state: j.before, before: '', asked: 0, waited: false, held: '', told: false });
        else s.jobs = s.jobs.filter((x) => x !== j);
        break;
      }

      // The only UYAP tab left has a paused run in its page's memory: the work waits for that tab instead
      case 'place': {
        const j = s.jobs.find((x) => x.id === a.id);
        if (!j || j.call !== 'due' || !Number.isInteger(a.tabId)) return null;
        Object.assign(j, { state: STATE.WAITING, starting: false, startBy: 0, call: '', tabId: a.tabId });
        break;
      }

      case 'called': {
        const j = s.jobs.find((x) => x.id === a.id);
        if (!j || j.call !== 'due') return null;
        j.call = 'sent';
        if (Number.isInteger(a.tabId)) j.tabId = a.tabId;
        // Its page is on its way: given up only when it does not come at all (nothing of the run would be left)
        if (j.kept) j.startBy = now + PREPARE_MS;
        break;
      }

      case 'load': {
        const page = `tab:${a.tabId}`;
        const heldHere = s.jobs.find((j) => j.source === 'queue' && j.tabId === a.tabId && j.holds) || null;
        // Its run is in the record: this page is loaded for it, or for the work it gave way to
        const back = s.jobs.find((j) => j.tabId === a.tabId && j.kept && j.id === s.turn) || null;
        if (back) takeBack(s, back, a.refresh === true, now);
        for (const j of s.jobs.filter((x) => x.tabId === a.tabId && !x.kept && x !== back)) {
          if (j.source === 'queue') j.holds = false;
          if (j.source === 'queue' && !(j.begun && j.before && j.starting)) continue;
          // Off the portal when it was left; on it again, the user is asked whether it goes on
          if (isWatch(j) && j.state === STATE.PAUSED && j.reason === 'left') Object.assign(j, { held: j.held || HOLD.LEFT, told: Boolean(j.held && j.told) });
          else if (j.source === page && [KIND.DOWNLOAD, KIND.SCAN].includes(j.kind) && !(a.refresh && j.kind === KIND.DOWNLOAD)) {
            if (j.kind === KIND.SCAN) s.jobs = s.jobs.filter((x) => x !== j);
            else finish(s, j, { state: STATE.STOPPED, cut: true }, now);
          } else if (((!j.source && j.kind !== KIND.HEARINGS) || (j.before && j.starting)) && j.begun) failStart(s, j, 'UYAP sayfası yeniden yüklendi.', now);
        }
        const holder = s.jobs.find((j) => j.id === s.turn);
        const here = s.jobs.filter((j) => j.tabId === a.tabId && !j.kept);
        const own = here.find((j) => j.state === STATE.RUNNING && (j.source === 'queue' || (a.refresh && j.source === page && j.kind === KIND.DOWNLOAD) || (j.source === 'watch' && j.kind === KIND.WATCH && !j.short)))
          || (a.refresh ? here.find((j) => [STATE.PAUSED, STATE.WAITING].includes(j.state) && j !== back && ((j.source === page && j.kind === KIND.DOWNLOAD) || j === heldHere)) : null);
        const putAway = () => {
          if (a.refresh && own.source !== 'watch') Object.assign(own, { kept: true, holds: false, source: own.source === 'queue' ? 'queue' : `kept:${a.tabId}` });
        };
        if (own && own.state === STATE.RUNNING) {
          const place = own.source === 'watch' ? a.checkBetween : a.refresh || a.between;
          if ((own !== holder && isLive(holder)) || (place && shortWaits(s))) {
            putAway();
            Object.assign(own, { state: STATE.YIELDED, starting: false, startBy: 0, call: '' });
            if (s.turn === own.id) s.turn = '';
          }
        } else if (own) {
          // A paused run gave its page up: for the short work that waits, or nobody waits any more
          putAway();
          if (own.source !== 'queue' && own.state === STATE.WAITING) Object.assign(own, { state: STATE.YIELDED, before: '', asked: 0, waited: false });
          if (own.state === STATE.PAUSED && !shortWaits(s) && !(isLive(holder) && holder.tabId === a.tabId)) {
            Object.assign(own, { restoring: true });
            takeBack(s, own, true, now);
          }
        }
        // A work that is told by its own record goes on in the page just loaded
        const now1 = s.jobs.find((j) => j.id === s.turn);
        if (now1 && now1.source && now1.starting && !now1.before && now1.tabId === a.tabId) Object.assign(now1, { starting: false, startBy: 0, call: '' });
        break;
      }

      case 'result':
      case 'note': {
        const text = keptText(a.text);
        if (!text) return null;
        const tone = ['ok', 'info', 'warn', 'error'].includes(a.tone) ? a.tone : 'info';
        addNote(s, { tone, text, origin: a.type === 'note' ? 'page' : 'work', about: ['backup', 'watch'].includes(a.about) ? a.about : '' }, now);
        break;
      }

      case 'retab': {
        const at = s.jobs.filter((j) => j.tabId === a.from);
        if (!at.length || !Number.isInteger(a.to)) return null;
        for (const j of at) {
          j.tabId = a.to;
          if (j.source === `kept:${a.from}`) j.source = `kept:${a.to}`;
          if (j.base.startsWith(`tab:${a.from}:`)) {
            if (j.source === `tab:${a.from}`) j.source = `tab:${a.to}`;
            j.base = j.base.replace(`tab:${a.from}:`, `tab:${a.to}:`);
          }
        }
        break;
      }

      case 'left': {
        const at = s.jobs.filter((j) => j.tabId === a.tabId);
        if (!at.length) return null;
        let changed = false;
        for (const j of at) {
          if (!j.source && j.starting && !j.begun && j.waited) {
            // Its turn had come, its case was being opened: it stays in the line
            putBack(s, j);
            const why = a.closed ? HOLD.CLOSED : HOLD.LEFT;
            Object.assign(j, { held: why, told: false });
            addNote(s, { tone: 'warn', stands: true, off: true, jobId: j.id, text: `${nameOf(j)} başlatılamadı: ${HOLD_WHY[why]} için sırada bekliyor.` }, now);
            changed = true;
          } else if (!j.source && j.state === STATE.RUNNING && j.begun) {
            failStart(s, j, a.closed ? 'UYAP sekmesi kapandı.' : 'UYAP sekmesi portaldan ayrıldı.', now);
            changed = true;
          } else if (j.source === `kept:${a.tabId}` && !a.closed) {
            // What was put away of it stays (its evrak ids do not): asked about when the tab is on the portal again
            if (j.held) continue;
            if (j.starting) putBack(s, j);
            Object.assign(j, { held: j.held || HOLD.LEFT, told: false });
            addNote(s, { tone: 'warn', stands: true, off: true, jobId: j.id, text: `${NAMES[j.kind]} ara verdi: UYAP sekmesi portalda değil. İnen dosyalar yerinde.` }, now);
            changed = true;
          } else if (j.source === `tab:${a.tabId}` || j.source === `kept:${a.tabId}`) {
            finish(s, j, { state: STATE.STOPPED, cut: true, reason: a.closed ? 'closed' : 'left' }, now);
            addNote(s, j.kind === KIND.DOWNLOAD && { tone: 'warn', jobId: j.id, text: `${NAMES[j.kind]} yarıda kaldı: UYAP sekmesi ${a.closed ? 'kapandı' : 'portaldan ayrıldı'}. İnen dosyalar yerinde.` }, now);
            changed = true;
          } else if (j.source === 'queue' && j.kept) {
            // Its own record tells the rest; the case is opened again when it is gone on with
            takeBack(s, j, false, now);
            changed = true;
          } else if (isWatch(j) && a.closed) {
            finish(s, j, { state: STATE.STOPPED, cut: true, reason: 'closed' }, now);
            addNote(s, { tone: 'warn', jobId: j.id, text: `${NAMES[j.kind]} yarıda kaldı: UYAP sekmesi kapandı.` }, now);
            changed = true;
          } else if (isWatch(j) && [STATE.RUNNING, STATE.YIELDED].includes(j.state)) {
            if (j.starting) putBack(s, j);
            j.state = STATE.PAUSED;
            j.reason = 'left';
            addNote(s, { tone: 'warn', stands: true, off: true, jobId: j.id, text: `${NAMES[j.kind]} duraklatıldı: UYAP sekmesi portalda değil.` }, now);
            changed = true;
          }
        }
        if (!changed) return null;
        break;
      }

      case 'dismiss': {
        const rest = s.done.filter((d) => d.id !== a.id);
        if (rest.length === s.done.length) return null;
        s.done = rest;
        break;
      }

      case 'expire': {
        const old = s.jobs.filter((j) => j.expiresAt && now > j.expiresAt);
        // (A queue the turn was given back to is paused, a check of the watch stopped by the background, in
        // their own records: lateReturn.)
        const lost = s.jobs.filter((j) => !old.includes(j) && j.kept && j.starting && j.startBy && now > j.startBy && !(j.before && !j.restoring));
        const late = s.jobs.filter((j) => !old.includes(j) && !lost.includes(j) && j.startBy && now > j.startBy && ((j.starting && !(j.source && !j.before)) || (j.kind === KIND.SCAN && j.begun)));
        if (!old.length && !late.length && !lost.length) return null;
        for (const j of lost) {
          takeBack(s, j, false, now, { text: 'UYAP sekmesi yanıt vermedi.' });
          if (j.kind === KIND.DOWNLOAD) addNote(s, { tone: 'warn', jobId: j.id, text: `${nameOf(j)} yarıda kaldı: UYAP sekmesi yanıt vermedi. İnen dosyalar yerinde.` }, now);
        }
        for (const j of old) finish(s, j, { state: STATE.STOPPED, cut: true }, now);
        for (const j of late) failStart(s, j, j.page && j.ready ? 'Sayfası kapandığı için iş başlatılmadı.' : 'UYAP sekmesi yanıt vermedi.', now);
        break;
      }

      default:
        return null;
    }
    return settleTurn(s, now);
  }

  const prevOf = (state, id) => (isValid(state) ? state.jobs.find((j) => j.id === id) : null) || {};

  /** A check of the watch: the one under way ('watch') or the one that gave way to another reading ('watch:kept'). */
  const isWatch = (j) => j.source === 'watch' || j.source === 'watch:kept';

  /**
   * The check of the watch and the reading of the list of cases have one record: the check that gave way is
   * kept in the record of the reading (under) and is the record's own again after it. Whether anything changed.
   */
  function setAside(s, a, now) {
    const kept = s.jobs.find((j) => j.source === 'watch:kept') || null;
    const first = s.jobs.find((j) => j.source === 'watch') || null;
    if (a.under) {
      if (kept && kept.base === a.under.base && kept.expiresAt !== a.under.expiresAt) {
        kept.expiresAt = a.under.expiresAt;
        return true;
      }
      if (kept || !first || first.base !== a.under.base) return false;
      first.source = 'watch:kept';
      return true;
    }
    if (!kept) return false;
    if (a.job && a.job.base === kept.base) {
      if (first) finish(s, first, a.ended === 'done' ? { state: STATE.DONE } : { state: STATE.STOPPED }, now);
      kept.source = 'watch';
    } else finish(s, kept, { state: STATE.STOPPED }, now);
    return true;
  }

  /** A queue or a check of the watch that was given the turn back and whose page was not loaded in its time (null: none). */
  const lateReturn = (s, now) => (isValid(s) && s.jobs.find((j) => ['queue', 'watch', 'watch:kept'].includes(j.source) && j.starting && !j.before && j.startBy && now > j.startBy)) || null;

  /**
   * What a portal page just loaded is to go on with: { run: 'refresh' | 'queue' | 'syncOpen' | 'hide' | 'watch' |
   * 'request' | '', id }; paused: the run of the record is put back paused, nothing is done on the portal.
   */
  function turnOf(state, tabId, refresh) {
    const paused = refresh && isValid(state) ? state.jobs.find((j) => j.tabId === tabId && j.state === STATE.PAUSED && !j.kept && (j.source === `tab:${tabId}` || (j.source === 'queue' && j.holds))) : null;
    if (paused) return { run: 'refresh', id: paused.id, paused: true };
    const holder = isValid(state) ? state.jobs.find((j) => j.id === state.turn) : null;
    if (!isLive(holder) || holder.tabId !== tabId) return { run: '', id: '' };
    // (The record may be that of a run that gave way: a short work done in this tab does not go on with it.)
    if (refresh && !holder.kept && (holder.source === 'queue' || (holder.source === `tab:${tabId}` && holder.kind === KIND.DOWNLOAD))) return { run: 'refresh', id: holder.id };
    if (['queue', 'syncOpen', 'hide', 'watch'].includes(holder.source) && !holder.before) return { run: holder.source, id: holder.id };
    if (holder.source === 'watch:kept') return { run: 'watch', id: holder.id };
    // (A page that leads its own work, and a work the background begins by itself, are not begun here.)
    if (holder.starting && !holder.begun && !holder.ready && holder.call === 'sent') return { run: 'request', id: holder.id };
    return { run: '', id: '' };
  }

  /** Another work waits for the end of this one (source), or gave way to it. */
  const othersWait = (state, source) => isValid(state) && state.jobs.some((j) => j.source !== source && [STATE.WAITING, STATE.YIELDED].includes(j.state) && canGo(j));

  /** Works go on, wait or are about to go on: nothing is begun or asked about by itself now. */
  const isBusy = (state) => isValid(state) && state.jobs.some((j) => isLive(j) || ([STATE.WAITING, STATE.YIELDED].includes(j.state) && canGo(j)));

  // ---------- Shown to the user ----------

  /** m:ss until a moment. */
  function countdown(until, now) {
    const left = Math.max(0, Math.ceil((num(until) - now) / 1000));
    return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  }

  /** { label, tone } of a work's state. */
  function stateOf(job, now) {
    if (job.cancelling) return { label: 'İptal ediliyor', tone: 'warn' };
    if (job.restoring) return { label: 'Duraklatıldı', tone: 'warn' };
    if (isHeldBack(job)) return { label: 'Sıra durdu', tone: 'warn' };
    if (job.state === STATE.PAUSED && job.reason === CHROME_ASKS) return { label: 'Chrome’un sorusu bekleniyor', tone: 'warn' };
    switch (job.state) {
      case STATE.RUNNING: return { label: 'Sürüyor', tone: 'accent' };
      case STATE.USER: return { label: job.reason === 'question' ? `Onayınız bekleniyor${job.until ? ` · ${countdown(job.until, now)}` : ''}` : 'Kararınız bekleniyor', tone: 'warn' };
      case STATE.PAUSED: return { label: 'Duraklatıldı', tone: 'warn' };
      case STATE.WAITING: return { label: 'Bekliyor', tone: 'neutral' };
      case STATE.YIELDED: return { label: 'Ara verdi', tone: 'neutral' };
      case STATE.STOPPED: return { label: job.cut ? 'Yarıda kaldı' : 'Durduruldu', tone: job.cut ? 'warn' : 'neutral' };
      case STATE.FAILED: return { label: 'Tamamlanamadı', tone: 'error' };
      default: {
        const p = job.progress || {};
        // The work came to its end, but the user did not agree to the portal's question (or the portal did nothing)
        if (HIDES.includes(job.kind) && !num(p.ok)) return { label: 'İşlem yapılmadı', tone: 'neutral' };
        return { label: 'Bitti', tone: p.trouble || (HIDES.includes(job.kind) && num(p.ok) < num(p.total)) ? 'warn' : 'ok' };
      }
    }
  }

  /** “3 / 5 dava · 212 / 905 evrak”, “4 / 9 yargı türü”, “2 / 6 dava dosyası”. */
  function progressText(job) {
    const p = job.progress || {};
    const of = (d, t, what) => (num(t) ? `${fmt(d)} / ${fmt(t)} ${what}` : '');
    const docs = job.docs && !p.merging ? of(job.docs.done, job.docs.total, 'evrak') : '';
    switch (job.kind) {
      case KIND.QUEUE: return [of(p.done, p.total, 'dava'), p.merging ? 'birleşik PDF bekleniyor' : docs, p.trouble ? `${fmt(p.trouble)} davada eksik var` : ''].filter(Boolean).join(' · ');
      case KIND.DOWNLOAD: return [of(p.done, p.total, 'evrak'), p.trouble ? `${fmt(p.trouble)} hata` : ''].filter(Boolean).join(' · ');
      case KIND.WATCH:
      case KIND.LIST: return [p.listTotal && p.lists < p.listTotal ? of(p.lists, p.listTotal, 'yargı türü') : '', of(p.done, p.total, 'dava')].filter(Boolean).join(' · ') || (p.listTotal ? of(p.lists, p.listTotal, 'yargı türü') : '');
      case KIND.HIDE:
      case KIND.UNHIDE: return job.endedAt ? of(p.ok, p.total, 'dava dosyasında işlem yapıldı') : of(p.done, p.total, 'dava dosyası');
      default: return '';
    }
  }

  /** How far it is, 0–100; null when that is not known. */
  function percent(job) {
    const p = job.progress || {};
    if (job.kind === KIND.LIST || (p.listTotal && p.lists < p.listTotal)) return p.listTotal ? Math.round((num(p.lists) / p.listTotal) * 100) : null;
    if (!num(p.total)) return null;
    const part = job.docs && job.docs.total && p.done < p.total ? Math.min(1, job.docs.done / job.docs.total) : 0;
    return Math.min(100, Math.round(((num(p.done) + part) / p.total) * 100));
  }

  const heldText = (job) => `${HOLD_WHY[job.held]} için iş sırası durdu; portala giriş yapılıp sıra sürdürülünce ${job.state === STATE.WAITING && !job.before ? 'başlayacak' : 'sürecek'}.`;

  /** What a waiting work waits for, in one sentence. */
  function waitText(state, job) {
    if (job.held) return heldText(job);
    const q = job.after && job.after.length && !state.jobs.some((j) => j.kind === KIND.DOWNLOAD && job.after.includes(j.h)) ? state.jobs.find((j) => j.kind === KIND.QUEUE && [STATE.PAUSED, STATE.STOPPED].includes(j.state)) : null;
    if (q) return `Önce indirilmesi istenen dava, ${q.state === STATE.PAUSED ? 'duraklatılmış' : 'durdurulmuş'} kuyrukta bekliyor; kuyruk sürdürülüp dava indirilince başlayacak.`;
    if (job.after && job.after.length) return 'Önce indirilmesi istenen davanın indirilmesi bitince başlayacak.';
    const held = blockerOf(state, job);
    if (held && held.kept) return `${nameOf(held)} ara verdi; sürdürülüp bitince ya da durdurulunca başlayacak.`;
    if (held) return `${nameOf(held)} duraklatıldı; ${held.gives && job.short ? 'sekmesini bırakınca' : 'sürdürülüp bitince ya da durdurulunca'} başlayacak.`;
    const holder = state.jobs.find((j) => j.id === state.turn);
    const gaveWay = state.jobs.find((j) => j.state === STATE.YIELDED && !j.held);
    if (!job.short && gaveWay) return `${nameOf(gaveWay)} bitince başlayacak.`;
    if (!holder || holder.id === job.id) return 'Sırası gelince başlayacak.';
    const then = job.short && isLong(holder) && !holder.short && holder.gives ? 'karar verilince süren evraktan sonra ara verecek' : 'karar verilip iş bitince başlayacak';
    if (holder.reason === 'naming' || holder.asks === 'naming') return `${nameOf(holder)}, uzun dosya adları için sizden karar bekliyor; ${then}.`;
    if (holder.asks === 'check') return `${nameOf(holder)}, indirme öncesi denetim için sizden karar bekliyor; ${then}.`;
    if (job.short && isLong(holder) && !holder.short) {
      if (holder.kind === KIND.WATCH) return `${nameOf(holder)}, süren adım bitince ara verecek.`;
      if (holder.gives && !(holder.progress && holder.progress.merging)) return `${nameOf(holder)}, süren evrak bitince ara verecek.`;
      if (holder.kind === KIND.QUEUE) return `${nameOf(holder)}, süren dava bitince ara verecek.`;
    }
    return `${nameOf(holder)} bitince başlayacak.`;
  }

  const queuedText = (state, job) => `${nameOf(job)} sıraya alındı: ${waitText(state, job)}`;

  /** Why it waits or what is to be known, in one sentence. state: the record the work is in. */
  function whyText(job, now, state = null) {
    if (isHeldBack(job)) return heldText(job);
    if (job.state === STATE.WAITING) return state ? waitText(state, job) : '';
    if (job.state === STATE.YIELDED) {
      const holder = state && state.jobs.find((j) => j.id === state.turn);
      return holder ? `${nameOf(holder)} bittikten sonra kendiliğinden sürecek.` : 'Kendiliğinden sürecek.';
    }
    if (job.state === STATE.PAUSED && job.reason === CHROME_ASKS) return CHROME_ASKS_TEXT;
    if (job.kept && job.held) return 'Duraklatılmış olarak bekliyor; “Sürdür” ile kaldığı yerden sürer.';
    if (job.state === STATE.PAUSED && !job.kept && pausedWhy(job)) return pausedWhy(job);
    if (job.kept && job.state === STATE.PAUSED) return 'UYAP sekmesini bekleyen kısa işe bıraktı; iş bitince yine duraklatılmış olarak bekleyecek.';
    if (job.cancelling) return 'Süren adım bitince işlem sona erer; kalan dava dosyalarına dokunulmaz.';
    if (job.reason === 'question') return `Portalın sorusu yanıtlanmazsa ${countdown(job.until, now)} sonra “İptal” sayılır.`;
    if (job.reason === 'naming') return 'İndirme, uzun dosya adları için sizden karar bekliyor.';
    if (job.reason === 'left') return 'UYAP sekmesi portalda değil.';
    if (job.reason === 'closed') return 'UYAP sekmesi kapandı.';
    if (job.kind === KIND.HEARINGS && isLive(job)) return 'Bu iş, Duruşmalar sayfası açıkken sürer.';
    if (job.state === STATE.STOPPED && job.kind === KIND.QUEUE) return `${fmt(job.progress.left)} dava bekliyor; kuyruk sürdürülebilir.`;
    return keptText(job.text);
  }

  /** The question before a work is stopped: { title, text, note, yes }; null: it is stopped without one. */
  function stopQuestion(job) {
    const p = job.progress || {};
    const pause = 'Kısa bir ara için Duraklat yeterlidir.';
    switch (job.kind) {
      case KIND.QUEUE:
        return { title: 'Kuyruk durdurulsun mu?', text: `${fmt(p.total)} davadan ${fmt(p.done)} tanesi tamamlandı. Süren davanın inen evrakları yerinde kalır; kuyruk sonradan sürdürülebilir.`, note: job.state === STATE.RUNNING ? pause : '', yes: 'Durdur' };
      case KIND.DOWNLOAD:
        return { title: 'İndirme durdurulsun mu?', text: `${num(p.total) ? `${fmt(p.total)} evraktan ${fmt(p.done)} tanesi işlendi. ` : ''}İnen evraklar yerinde kalır; indirme yeniden başlatıldığında inmiş olanlar atlanır.`, note: job.state === STATE.RUNNING ? pause : '', yes: 'Durdur' };
      case KIND.WATCH:
        return { title: 'Takip denetimi durdurulsun mu?', text: `${fmt(p.total)} davadan ${fmt(p.done)} tanesi denetlendi. Bunların sonucu saklanır; kalan davalar bu denetimde denetlenmez.`, note: '', yes: 'Durdur' };
      case KIND.LIST:
        return { title: 'Dava listesinin okunması durdurulsun mu?', text: `${p.listTotal ? `${fmt(p.listTotal)} yargı türünden ${fmt(p.lists)} tanesi okundu. ` : ''}Okunmayan yargı türlerinin listesi güncellenmez.`, note: '', yes: 'Durdur' };
      case KIND.HEARINGS:
        return { title: 'Duruşma sorgusu durdurulsun mu?', text: 'O ana kadar bulunan duruşmalar Duruşmalar sayfasında kalır; sorgulanmayan günler listeye girmez.', note: '', yes: 'Durdur' };
      case KIND.HIDE:
      case KIND.UNHIDE:
      case KIND.HIDDEN_LIST:
        return { title: `${job.kind === KIND.HIDE ? 'Gizleme' : job.kind === KIND.UNHIDE ? 'Gizliliği kaldırma' : 'Listenin okunması'} iptal edilsin mi?`, text: job.kind === KIND.HIDDEN_LIST ? 'Gizli dava dosyaları listesi güncellenmez.' : `${fmt(p.total)} dava dosyasından ${fmt(p.done)} tanesi tamamlandı; bunlar geri alınmaz. Kalanlara dokunulmaz; portalın açık sorusu varsa “İptal” ile yanıtlanır.`, note: '', yes: 'İptal et' };
      default:
        return null;
    }
  }

  /** The question before the list of a stopped queue is let go. */
  const closeQuestion = (job) => ({ title: 'Kuyruk listesi kapatılsın mı?', text: `Bekleyen ${fmt(job.progress && job.progress.left)} davanın listesi silinir; indirmek için davalar yeniden seçilir. İnen dosyalar yerinde kalır.`, note: '', yes: 'Kapat' });

  /** The works the pages show, those that ended with their time looked at now. */
  function view(state, now) {
    const s = isValid(state) ? applyAction(state, { type: 'expire' }, now) || state : empty();
    const order = [STATE.USER, STATE.RUNNING, STATE.YIELDED, STATE.PAUSED, STATE.STOPPED];
    const jobs = s.jobs.slice().sort((x, y) => order.indexOf(x.state) - order.indexOf(y.state) || x.startedAt - y.startedAt);
    return { turn: s.turn, active: jobs.filter((j) => ![STATE.STOPPED, STATE.WAITING].includes(j.state)), waiting: waitingOf(s), stopped: jobs.filter((j) => j.state === STATE.STOPPED), done: s.done, notes: s.notes };
  }

  const exported = {
    WORK_KEY, REQUEST_KEY, WORK_VERSION, MAX_DONE, MAX_NOTES, MAX_WAITING, CLAIM_MS, START_MS, START_TRIES, KIND, STATE, NAMES, nameOf, isLong, isLive, isValid, empty, fromQueue, fromWatch, fromHide, fromSyncOpen, fromTab,
    ask, turnOf, isBusy, othersWait, isHeldBack, askedOf, blockerOf, heldQuestion, ownTabOnly, downloadsBefore, CHROME_ASKS, holderOfTab, mustYield, pausedInTheWay, lateReturn, waitText, queuedText, applyAction, keptText, countdown, stateOf, progressText, percent, whyText, stopQuestion, closeQuestion, view
  };
  ns.workOrder = exported;
  if (typeof module === 'object' && module.exports) module.exports = exported;
})(typeof globalThis !== 'undefined' ? globalThis : self);
