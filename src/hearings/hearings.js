/**
 * Hearings page (?tabId=<UYAP tab>): the period is chosen here and, after the user's approval, this
 * page has the UYAP tab query Duruşma Sorgulama for it, one step at a time (MSG.HEARINGS_STEP: open
 * the page, then one query per piece), finding the tab again whenever the portal loads its page
 * anew. The hearings found are shown, filtered and chosen here and saved as the files the user
 * picks. A finished reading is handed to the background, which keeps it sealed (MSG.HEARINGS_KEPT) in the
 * place of the one before: the page opens with it, and the next one tells what is new. A reading cut short
 * is shown, not kept. The page itself stores its choices only (period ahead, file kinds, reminder).
 */
(function initKatipHearingsPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG, STORAGE_KEYS, sanitizeSettings, formatRootFolderName } = ns;
  const hl = ns.hearings;
  const { FOLDER_KEYS, loadFolderRecord, folderPermission } = ns.folderStore;
  const { MIME, writeToFolder, folderForSaving } = ns.saveFiles;
  // The portal's address and the days one query of Duruşma Sorgulama may cover
  const { ADDRESS, HEARING_LIMITS } = ns.portal.definitions;
  const PORTAL = ADDRESS;
  const MAX_DAYS = HEARING_LIMITS.MAX_DAYS;

  const $ = (id) => document.getElementById(id);
  const els = {};
  for (const id of [
    'globalError', 'aheadAmount', 'aheadUnit', 'aheadText', 'aheadBtn', 'fromDay', 'toDay', 'rangeText', 'rangeBtn', 'limitsText',
    'runBlock', 'runStatus', 'runMeter', 'runFill', 'runNow', 'runNotes', 'stopBtn', 'runHint',
    'resultBlock', 'resultSummary', 'againBtn', 'againText', 'forgetBtn', 'keptText', 'q', 'fUpcoming', 'fResults', 'shownText', 'selectShown', 'unselectShown', 'hearingRows', 'emptyText',
    'saveBlock', 'reminder', 'whereText', 'savedText', 'bar', 'selectedText', 'saveBtn',
    'confirmDialog', 'confirmText', 'cancelBtn', 'confirmBtn', 'portalHearing', 'portalHearingText', 'portalHearingBtn'
  ]) els[id] = $(id);

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);
  const norm = (t) => String(t || '').normalize('NFC').toLocaleLowerCase('tr-TR');
  const show = (el, on) => { el.hidden = !on; };
  const params = new URLSearchParams(location.search);

  const state = {
    tabId: Number.parseInt(params.get('tabId') || '', 10) || null,
    prefs: hl.sanitizePrefs(null),
    run: null, // the run under way or the last one
    kept: null, // the last finished reading, as the background keeps it
    view: null, // what the rows shown are of: { from, to, at, kept, notes }
    fresh: new Set(), // keys of hearings the reading before did not have
    rows: [],
    off: new Set(), // keys of hearings taken out of the files by hand
    results: new Map(), // result → shown
    upcomingOnly: false,
    stopRequested: false,
    pending: null, // the period waiting for the approval
    busy: false
  };

  function showError(text) {
    els.globalError.textContent = text || '';
    show(els.globalError, Boolean(text));
    if (text) els.globalError.scrollIntoView({ block: 'nearest' });
  }

  // ---------- The UYAP tab ----------

  async function portalTab() {
    if (Number.isInteger(state.tabId)) {
      const tab = await chrome.tabs.get(state.tabId).catch(() => null);
      if (tab && String(tab.url || '').startsWith(`${PORTAL.ORIGIN}/`)) return tab;
    }
    const tabs = await chrome.tabs.query({ url: PORTAL.TAB_PATTERN }).catch(() => []);
    return tabs.sort((x, y) => Number(y.active) - Number(x.active) || (y.lastAccessed || 0) - (x.lastAccessed || 0))[0] || null;
  }

  async function sendToTab(type, payload = {}, replyMs = 20000) {
    const tab = await portalTab();
    if (!tab) throw new Error('UYAP Vatandaş Portal sekmesi bulunamadı. Portal açılıp giriş yapıldıktan sonra yeniden denenmelidir.');
    state.tabId = tab.id;
    const ready = await chrome.runtime.sendMessage({ type: MSG.ENSURE_CONTENT_READY, tabId: tab.id, tabUrl: tab.url }).catch(() => null);
    if (ready && ready.ok === false) throw new Error(ready.message || ready.error || 'UYAP sekmesiyle bağlantı kurulamadı.');
    let timer = null;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('UYAP sekmesi yanıt vermiyor. Sekme yenilenip yeniden denenmelidir.')), replyMs);
    });
    const resp = await Promise.race([chrome.tabs.sendMessage(tab.id, { type, ...payload }), late]).finally(() => clearTimeout(timer));
    if (!resp) throw new Error('UYAP sekmesinden yanıt alınamadı.');
    if (!resp.ok) throw new Error(resp.error || 'UYAP sekmesinde işlem başarısız oldu.');
    if (resp.queued) {
      const err = new Error(resp.queued.text);
      err.queued = resp.queued;
      throw err;
    }
    return resp.state;
  }

  // ---------- Preferences ----------

  async function loadPrefs() {
    const got = await chrome.storage.local.get(STORAGE_KEYS.HEARING_PREFS).catch(() => ({}));
    state.prefs = hl.sanitizePrefs(got && got[STORAGE_KEYS.HEARING_PREFS]);
  }

  function savePrefs() {
    chrome.storage.local.set({ [STORAGE_KEYS.HEARING_PREFS]: state.prefs }).catch(() => {});
  }

  // ---------- The period ----------

  const toInput = (day) => day;
  const fromInput = (value) => (hl.isDay(value) ? value : '');

  function aheadPeriod() {
    const from = hl.today();
    return { from, to: hl.aheadEnd(els.aheadAmount.value, els.aheadUnit.value) };
  }

  function rangePeriod() {
    return { from: fromInput(els.fromDay.value), to: fromInput(els.toDay.value) };
  }

  function planText(period) {
    const check = hl.checkPeriod(period.from, period.to);
    if (!check.ok) return { ok: false, text: check.error };
    const n = hl.splitPeriod(period.from, period.to, MAX_DAYS).length;
    const days = hl.daysBetween(period.from, period.to);
    return {
      ok: true,
      count: n,
      text: `${hl.trDate(period.from)} – ${hl.trDate(period.to)} (${fmt(days)} gün): ${fmt(n)} sorgu, ${hl.describeDuration(hl.estimateSeconds(n))}.`
    };
  }

  function renderPlans() {
    const running = isRunning();
    for (const [period, text, btn] of [[aheadPeriod(), els.aheadText, els.aheadBtn], [rangePeriod(), els.rangeText, els.rangeBtn]]) {
      const plan = planText(period);
      text.textContent = plan.text;
      text.dataset.tone = plan.ok ? '' : 'error';
      btn.disabled = !plan.ok || running || state.busy;
    }
    const plan = planText(aheadPeriod());
    els.againText.textContent = plan.ok ? `Gelecek duruşmalar, ${plan.text}` : plan.text;
    els.againBtn.disabled = !plan.ok || running || state.busy;
  }

  function setupPeriodFields() {
    const today = hl.today();
    els.aheadAmount.value = String(state.prefs.aheadAmount);
    els.aheadUnit.value = state.prefs.aheadUnit;
    els.fromDay.min = toInput(hl.EARLIEST_DAY);
    els.toDay.min = toInput(hl.EARLIEST_DAY);
    els.fromDay.max = toInput(hl.latestDay());
    els.toDay.max = toInput(hl.latestDay());
    els.fromDay.value = toInput(hl.addMonths(today, -12 * hl.MAX_AHEAD_YEARS));
    els.toDay.value = toInput(today);
    els.limitsText.textContent = `Gelecek duruşmalar en az ${hl.MIN_AHEAD_DAYS} gün, en çok ${hl.MAX_AHEAD_YEARS} yıl ileriye kadar sorgulanabilir. ` +
      `Tarih aralığında başlangıç en erken ${hl.trDate(hl.EARLIEST_DAY)}, bitiş en geç ${hl.trDate(hl.latestDay())} olabilir. ` +
      'Uzun dönemler çok sayıda sorgu gerektirir; sorgu sayısı ve tahmini süre, sorgudan önce onay penceresinde de yazılır.';
    const onAhead = () => {
      const p = hl.sanitizePrefs({ ...state.prefs, aheadAmount: els.aheadAmount.value, aheadUnit: els.aheadUnit.value });
      if (String(p.aheadAmount) !== els.aheadAmount.value && els.aheadAmount.value !== '') els.aheadAmount.value = String(p.aheadAmount);
      state.prefs = p;
      savePrefs();
      renderPlans();
    };
    els.aheadAmount.addEventListener('input', renderPlans);
    els.aheadAmount.addEventListener('change', onAhead);
    els.aheadUnit.addEventListener('change', onAhead);
    els.fromDay.addEventListener('input', renderPlans);
    els.toDay.addEventListener('input', renderPlans);
  }

  // ---------- Asking ----------

  function askApproval(period) {
    const plan = planText(period);
    if (!plan.ok) {
      showError(plan.text);
      return;
    }
    state.pending = period;
    els.confirmText.textContent = `Kâtip, UYAP Vatandaş Portal’ın Duruşma Sorgulama ekranında, sizin oturumunuzla ${fmt(plan.count)} sorgu yapacak ` +
      `(${hl.trDate(period.from)} – ${hl.trDate(period.to)} arası, en çok ${MAX_DAYS} günlük parçalar hâlinde; ${hl.describeDuration(hl.estimateSeconds(plan.count))}).`;
    els.confirmDialog.showModal();
    els.cancelBtn.focus();
  }

  async function startRun() {
    const period = state.pending;
    state.pending = null;
    els.confirmDialog.close();
    if (!period || isRunning()) return;
    showError('');
    await runPeriod(period);
  }

  const isRunning = () => Boolean(state.run && state.run.status === 'running');

  // ---------- The run ----------
  //
  // The run is led from here, one step at a time: the portal's menu link loads the UYAP page again,
  // which ends what Kâtip was doing in that tab, so the tab is only asked for one step (open the
  // page; one query) and found again after a reload.

  // Errors of the tab that a second try would not mend
  const NO_RETRY = ['SESSION_EXPIRED', 'HEARING_RANGE', 'HEARING_COLUMNS', 'ABORTED'];
  // How long the page may take to come to Duruşma Sorgulama (reloads included), and one query
  const OPEN_REPLY_MS = 150000;
  const QUERY_REPLY_MS = 150000;

  function stepError(message, code = '', fromTab = false) {
    const err = new Error(message);
    err.code = code;
    err.fromTab = fromTab;
    return err;
  }

  /** One step in the UYAP tab; its failure is thrown with the tab's code. */
  async function tabStep(payload, ms) {
    const res = await sendToTab(MSG.HEARINGS_STEP, { ...payload, ticket: state.ticket }, ms);
    if (!res) throw stepError('UYAP sekmesinden yanıt alınamadı.');
    if (res.failed) throw stepError(res.message || 'UYAP sekmesinde işlem başarısız oldu.', res.code || '', true);
    return res;
  }

  /** A pause that ends at once when the user stops. */
  async function pause(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end && !state.stopRequested) await new Promise((resolve) => setTimeout(resolve, Math.min(100, end - Date.now())));
  }

  /** Lines for the log of the UYAP tab (İşlem kaydı); lost only if the tab cannot be reached. */
  function tabLog(level, text) {
    sendToTab(MSG.HEARINGS_LOG, { entries: [{ level, text }] }, 5000).catch(() => {});
  }

  /** Leads the UYAP tab to Duruşma Sorgulama; while it loads again, it is waited for. */
  async function openHearingPage(first) {
    let deadline = Date.now() + OPEN_REPLY_MS;
    for (;;) {
      if (state.stopRequested) throw stepError('İşlem durduruldu.', 'ABORTED');
      const tab = await portalTab();
      if (tab && tab.status === 'loading') {
        await pause(500);
      } else {
        try {
          await tabStep({ action: 'open', first }, OPEN_REPLY_MS);
          return;
        } catch (err) {
          // Another work goes on in a UYAP tab: the query waits for its turn, as long as it takes
          if (err.queued) {
            const step = state.run.step;
            const wait = (text) => { state.run.step = text; renderRun(); };
            wait(err.queued.text);
            await ns.workTurn.ready(state.ticket, { onWait: wait, stopped: () => state.stopRequested })
              .catch((e) => { throw stepError(e.message, 'ABORTED'); });
            wait(step);
            deadline = Date.now() + OPEN_REPLY_MS;
            continue;
          }
          // An answer of the tab is final; a lost one means the page was loaded again (or is loading).
          if (err.fromTab || Date.now() > deadline) throw err;
          await pause(1000);
        }
      }
      if (Date.now() > deadline) throw stepError('UYAP’ta “Duruşma Sorgulama” sayfası açılamadı.', 'HEARING_PAGE');
    }
  }

  /** Rows put on view with the choices made by hand cleared. */
  function showRows(rows, view, fresh = new Set()) {
    state.view = view;
    state.rows = rows;
    state.fresh = fresh;
    state.off.clear();
    state.results.clear();
    state.upcomingOnly = false;
    els.fUpcoming.checked = false;
  }

  const showKept = () => showRows(state.kept.rows, { from: state.kept.from, to: state.kept.to, at: state.kept.at, notes: state.kept.notes, kept: true }, new Set(state.kept.rows.filter((r) => r.fresh).map((r) => r.key)));

  /** A finished reading takes the place of the one kept; what the one before did not have is marked. */
  async function keep(run) {
    const { fresh, outside, shared } = hl.newSince(state.kept, run.rows, run);
    const kept = { at: Date.now(), from: run.from, to: run.to, queries: run.total, notes: run.notes, rows: run.rows.map((r) => (fresh.has(r.key) ? { ...r, fresh: true } : r)) };
    run.news = state.kept ? { fresh: fresh.size, outside, shared, since: state.kept.at } : null;
    const resp = await chrome.runtime.sendMessage({ type: MSG.HEARINGS_KEPT, op: 'save', kept }).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
    const ok = Boolean(resp && resp.ok);
    if (!ok) run.notes.push(`Sonuç bu bilgisayarda saklanamadı (${(resp && resp.error) || 'yanıt alınamadı'}); sayfa kapatılınca kaybolur.`);
    state.view = { from: run.from, to: run.to, at: kept.at, notes: run.notes, kept: ok };
    state.fresh = fresh;
    if (ok) state.kept = hl.cleanKept(kept);
  }

  async function runPeriod(period) {
    const pieces = hl.splitPeriod(period.from, period.to, MAX_DAYS);
    const span = (p) => `${hl.trDate(p.from)} – ${hl.trDate(p.to)}`;
    const run = {
      id: Date.now(),
      status: 'running',
      from: period.from,
      to: period.to,
      total: pieces.length,
      done: 0,
      step: 'Hazırlanıyor',
      stopping: false,
      rows: [],
      notes: [],
      error: ''
    };
    state.run = run;
    // The mark of this run in the line of the works: every step carries it
    state.ticket = ns.workTurn.newTicket();
    state.stopRequested = false;
    // A new run starts with the choices made by hand cleared.
    show(els.savedText, false);
    showRows([], { from: run.from, to: run.to });
    const update = () => { renderRun(); renderPlans(); };
    update();
    renderResults();
    tabLog('info', `Duruşmalar sorgulanıyor: ${span(period)} (${pieces.length} sorgu).`);
    try {
      for (const [i, piece] of pieces.entries()) {
        if (state.stopRequested) break;
        let res = null;
        // A query that failed is tried once more, after the page is led to the form again.
        for (let attempt = 0; attempt < 2 && !res; attempt += 1) {
          try {
            run.step = '“Duruşma Sorgulama” sayfası açılıyor';
            update();
            await openHearingPage(i === 0 && attempt === 0);
            run.step = `${span(piece)} sorgulanıyor`;
            update();
            tabLog('info', `Duruşma sorgusu ${i + 1}/${pieces.length}: ${span(piece)}.`);
            res = await tabStep({ action: 'query', from: piece.from, to: piece.to }, QUERY_REPLY_MS);
          } catch (err) {
            if (state.stopRequested || attempt > 0 || NO_RETRY.includes(err.code)) throw err;
            tabLog('warn', `Duruşma sorgusu (${span(piece)}) yinelenecek: ${err.message}`);
            await pause(hl.QUERY_PAUSE_MS);
          }
        }
        const rows = (res.rows || []).map((r) => hl.makeHearing(r)).filter(Boolean);
        if (res.total > 0 && rows.length < res.total) {
          run.notes.push(`${span(piece)}: UYAP ${res.total} kayıt bildirdi, ancak ${rows.length} kayıt okunabildi.`);
        }
        if (res.limitReached) {
          run.notes.push(`${span(piece)}: Portal bir sorguda en çok ${res.limit} kayıt gönderiyor; bu aralıkta listelenmeyen duruşmalar olabilir.`);
        }
        run.rows = hl.mergeHearings(run.rows, rows);
        run.done = i + 1;
        state.rows = run.rows;
        update();
        renderResults();
        if (i < pieces.length - 1) {
          run.step = 'Sonraki sorgu öncesi bekleniyor';
          update();
          await pause(hl.QUERY_PAUSE_MS);
        }
      }
      run.status = state.stopRequested ? 'stopped' : 'done';
    } catch (err) {
      if (state.stopRequested || err.code === 'ABORTED') {
        run.status = 'stopped';
      } else {
        run.status = 'error';
        run.error = err.message || String(err);
        tabLog('error', `Duruşma sorgusu: ${run.error}`);
      }
    } finally {
      run.step = '';
      run.stopping = false;
      sendToTab(MSG.HEARINGS_STOP, { end: true }, 5000).catch(() => {});
      for (const note of run.notes) tabLog('warn', `Duruşma sorgusu: ${note}`);
      const how = run.status === 'done' ? 'tamamlandı' : run.status === 'stopped' ? 'durduruldu' : 'yarıda kaldı';
      tabLog(run.status === 'done' ? 'info' : 'warn', `Duruşma sorgusu ${how}: ${run.done}/${run.total} sorgu, ${run.rows.length} duruşma.`);
      // The activity log: counts and the length of the period only (no case, no day)
      if (ns.shell && ns.shell.activityLine) {
        ns.shell.activityLine({
          k: 'durusma',
          o: run.status === 'done' ? 'durusma-sorgusu-bitti' : run.status === 'stopped' ? 'durusma-sorgusu-durduruldu' : 'durusma-sorgusu-hata',
          m: `Duruşma Sorgulama ${how}`,
          s: run.status === 'done' ? 'tamam' : run.status === 'stopped' ? 'iptal' : 'hata',
          a: { sorgu: run.total, yapilan: run.done, durusma: run.rows.length, eksik_okunan: run.notes.length || undefined, gun: hl.daysBetween(run.from, run.to) },
          kod: run.status === 'error' ? run.error : ''
        });
      }
      state.rows = run.rows;
      if (run.status === 'done') await keep(run);
      // Nothing was found out: the reading before stays on view
      else if (run.done === 0 && state.kept) showKept();
      else state.view = { from: run.from, to: run.to, at: Date.now(), notes: run.notes, kept: false };
      update();
      renderResults();
    }
  }

  async function stopRun() {
    if (!isRunning() || state.stopRequested) return;
    state.stopRequested = true;
    state.run.stopping = true;
    state.run.step = 'Durduruluyor';
    renderRun();
    // The step under way in the UYAP tab is stopped too.
    await sendToTab(MSG.HEARINGS_STOP, {}, 5000).catch(() => {});
  }

  const momentOf = (ms) => new Date(ms).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  function renderRun() {
    const run = state.run;
    show(els.runBlock, true);
    const pct = run.total ? Math.round((run.done / run.total) * 100) : 0;
    els.runFill.style.width = `${pct}%`;
    els.runMeter.setAttribute('aria-valuenow', String(pct));
    const span = `${hl.trDate(run.from)} – ${hl.trDate(run.to)}`;
    const [label, tone] = {
      running: ['Sorgulanıyor', 'busy'],
      done: ['Tamamlandı', 'ok'],
      stopped: ['Durduruldu', 'warn'],
      error: ['Yarıda kaldı', 'error']
    }[run.status] || ['', 'neutral'];
    els.runStatus.textContent = run.status === 'running' && run.stopping ? 'Durduruluyor' : label;
    els.runStatus.dataset.tone = tone;
    const counts = `${fmt(run.done)} / ${fmt(run.total)} sorgu, ${fmt(run.rows.length)} duruşma bulundu`;
    if (run.status === 'running') {
      els.runNow.textContent = `${span} · ${counts}${run.step ? ` · ${run.step}` : ''}`;
    } else if (run.status === 'done') {
      const n = run.news;
      els.runNow.textContent = `${span} · ${counts}.` + (n
        ? !n.shared ? ` ${momentOf(n.since)} tarihli okuma bu dönemi kapsamadığı için yeni duruşmalar ayırt edilemedi.`
          : ` ${momentOf(n.since)} tarihli okumaya göre ${n.fresh ? `${fmt(n.fresh)} yeni duruşma var` : 'iki okumanın ortak döneminde yeni duruşma yok'}${n.outside ? `; ${fmt(n.outside)} duruşma önceki okumanın dönemi dışında olduğu için karşılaştırılamadı` : ''}.`
        : '');
    } else {
      const left = run.total - run.done;
      els.runNow.textContent = `${span} · ${counts}. ${run.status === 'error' ? `Hata: ${run.error} ` : ''}` +
        `${left > 0 ? `${fmt(left)} sorgu yapılmadı; ${run.done ? 'bulunanlar aşağıdadır, eksik dönem yeniden sorgulanabilir. ' : ''}Yarıda kalan sorgunun sonucu saklanmaz${state.kept ? `; ${momentOf(state.kept.at)} tarihli okuma duruyor` : ''}.` : ''}`;
    }
    const notes = (run.notes || []).join(' ');
    els.runNotes.textContent = notes;
    show(els.runNotes, Boolean(notes));
    show(els.stopBtn, run.status === 'running' && !run.stopping);
    show(els.runHint, run.status === 'running');
  }

  // ---------- The hearings found ----------

  function rowPasses(row, q) {
    if (state.upcomingOnly && !hl.isUpcoming(row)) return false;
    if (!state.results.get(hl.resultName(row))) return false;
    if (q && !norm([row.unit, row.no, row.type, row.action, row.result, hl.trDate(row.day)].join(' ')).includes(q)) return false;
    return true;
  }

  function shownRows() {
    const q = norm(els.q.value).trim();
    return state.rows.filter((r) => rowPasses(r, q));
  }

  const chosenRows = () => shownRows().filter((r) => !state.off.has(r.key));

  function renderResultFilters() {
    const counts = new Map();
    for (const r of state.rows) counts.set(hl.resultName(r), (counts.get(hl.resultName(r)) || 0) + 1);
    // A result seen for the first time is shown: the list is narrowed by hand.
    for (const name of counts.keys()) {
      if (!state.results.has(name)) state.results.set(name, true);
    }
    const names = [...counts.keys()].sort((a, b) => a.localeCompare(b, 'tr'));
    els.fResults.replaceChildren(...names.map((name) => {
      const label = document.createElement('label');
      label.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = Boolean(state.results.get(name));
      box.addEventListener('change', () => {
        state.results.set(name, box.checked);
        renderTable();
      });
      const text = document.createElement('span');
      text.textContent = `${name} (${fmt(counts.get(name))})`;
      label.append(box, text);
      return label;
    }));
    if (!names.length) {
      const none = document.createElement('span');
      none.className = 'muted small';
      none.textContent = 'Henüz duruşma yok.';
      els.fResults.append(none);
    }
  }

  function cell(text, className) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = text;
    return td;
  }

  function renderTable() {
    const rows = shownRows();
    const now = Date.now();
    const frag = document.createDocumentFragment();
    for (const row of rows) {
      const tr = document.createElement('tr');
      tr.dataset.past = String(row.at < now);
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !state.off.has(row.key);
      box.setAttribute('aria-label', `${hl.trDate(row.day)} ${row.time} ${hl.caseTitleOf(row)} kaydedilecek`);
      box.addEventListener('change', () => {
        if (box.checked) state.off.delete(row.key);
        else state.off.add(row.key);
        renderCounts();
      });
      const first = document.createElement('td');
      first.append(box);
      const date = cell(hl.trDate(row.day), 'nowrap');
      const weekday = document.createElement('span');
      weekday.className = 'weekday';
      weekday.textContent = hl.weekdayOf(row.day);
      date.append(weekday);
      if (state.fresh.has(row.key)) {
        const tag = document.createElement('span');
        tag.className = 'badge fresh';
        tag.dataset.tone = 'accent';
        tag.textContent = 'Yeni';
        date.append(tag);
      }
      tr.append(first, date, cell(row.time, 'nowrap'), cell(row.unit), cell(row.no, 'nowrap'), cell(row.type), cell(row.action), cell(row.result || '—'));
      tr.addEventListener('click', (e) => {
        if (e.target === box) return;
        box.checked = !box.checked;
        box.dispatchEvent(new Event('change'));
      });
      frag.append(tr);
    }
    els.hearingRows.replaceChildren(frag);
    const empty = state.rows.length === 0
      ? (isRunning() ? 'Henüz duruşma bulunmadı.' : 'Bu dönemde duruşma bulunmuyor.')
      : rows.length === 0 ? 'Süzgeçlere uyan duruşma yok. Süzgeçler değiştirilerek diğer duruşmalar da gösterilebilir.' : '';
    els.emptyText.textContent = empty;
    show(els.emptyText, Boolean(empty));
    renderCounts();
  }

  function renderCounts() {
    const shown = shownRows();
    const chosen = shown.filter((r) => !state.off.has(r.key));
    els.shownText.textContent = `${fmt(shown.length)} duruşma gösteriliyor (toplam ${fmt(state.rows.length)}).`;
    els.selectedText.textContent = chosen.length ? `${fmt(chosen.length)} duruşma kaydedilecek` : 'Kaydedilecek duruşma seçilmedi';
    const formats = chosenFormats();
    els.saveBtn.disabled = chosen.length === 0 || formats.length === 0 || isRunning() || state.busy;
    els.saveBtn.textContent = isRunning() ? 'Sorgu bitince kaydedilebilir' : 'Seçilenleri kaydet';
  }

  function renderResults() {
    const has = Boolean(state.view);
    show(els.resultBlock, has);
    show(els.saveBlock, has);
    show(els.bar, has);
    if (!has) return;
    const run = state.view;
    show(els.againBtn.parentElement, Boolean(run.at) && !isRunning());
    show(els.forgetBtn, run.kept === true);
    els.keptText.textContent = !run.at || isRunning() ? ''
      : `Okuma tarihi: ${momentOf(run.at)}. ${run.kept ? 'Bu bilgisayarda şifreli saklanır; yeni okuma yerini alır.' : 'Bu sonuç saklanmaz; sayfa kapatılınca kaybolur.'}` +
        `${run.kept && !state.run && (run.notes || []).length ? ` ${run.notes.join(' ')}` : ''}`;
    const upcoming = state.rows.filter((r) => hl.isUpcoming(r)).length;
    els.resultSummary.textContent = `${hl.trDate(run.from)} – ${hl.trDate(run.to)}: ${fmt(state.rows.length)} duruşma` +
      `${state.rows.length ? ` (${fmt(upcoming)} tanesi gelecek tarihli)` : ''}${isRunning() ? '; sorgu sürüyor' : ''}.`;
    renderResultFilters();
    renderTable();
  }

  function setupFilters() {
    els.fUpcoming.checked = state.upcomingOnly;
    els.fUpcoming.addEventListener('change', () => {
      state.upcomingOnly = els.fUpcoming.checked;
      renderTable();
    });
    els.q.addEventListener('input', renderTable);
    document.getElementById('filters').addEventListener('submit', (e) => e.preventDefault());
    els.selectShown.addEventListener('click', () => {
      for (const r of shownRows()) state.off.delete(r.key);
      renderTable();
    });
    els.unselectShown.addEventListener('click', () => {
      for (const r of shownRows()) state.off.add(r.key);
      renderTable();
    });
  }

  // ---------- Saving ----------

  const formatBoxes = () => Array.from(document.querySelectorAll('input[name="format"]'));
  const chosenFormats = () => formatBoxes().filter((b) => b.checked).map((b) => b.value);

  function setupSaveFields() {
    for (const box of formatBoxes()) {
      box.checked = state.prefs.formats.includes(box.value);
      box.addEventListener('change', () => {
        const formats = chosenFormats();
        if (formats.length) {
          state.prefs = hl.sanitizePrefs({ ...state.prefs, formats });
          savePrefs();
        }
        renderCounts();
      });
    }
    els.reminder.checked = state.prefs.reminder;
    els.reminder.addEventListener('change', () => {
      state.prefs = hl.sanitizePrefs({ ...state.prefs, reminder: els.reminder.checked });
      savePrefs();
    });
  }

  const renderWhere = () => ns.saveFiles.whereText().then((text) => { els.whereText.textContent = text; }).catch(() => {});

  async function buildFile(format, rows, run) {
    const opts = { from: run.from, to: run.to, reminder: els.reminder.checked, readAt: run.at };
    if (format === 'ics') return new Blob([hl.buildIcs(rows, opts)], { type: MIME.ics });
    if (format === 'xlsx') return new Blob([await ns.xlsxWriter.buildXlsx(hl.sheetOf(rows, opts))], { type: MIME.xlsx });
    if (format === 'csv') return new Blob([hl.buildCsv(rows)], { type: MIME.csv });
    return new Blob([hl.buildTxt(rows, opts)], { type: MIME.txt });
  }

  const saveThroughDownloads = (name, blob) => ns.saveFiles.saveThroughDownloads(MSG.SAVE_HEARINGS_FILE, name, blob);

  async function save() {
    if (state.busy || isRunning()) return;
    const run = state.view;
    const rows = chosenRows();
    const formats = chosenFormats();
    if (!run || !rows.length || !formats.length) return;
    state.busy = true;
    els.saveBtn.disabled = true;
    showError('');
    show(els.savedText, false);
    const saved = [];
    try {
      // The chosen folder needs its permission (the click is the gesture it asks for).
      const dir = await folderForSaving();
      const base = hl.fileBaseName(run.from, run.to);
      for (const format of hl.FORMATS.filter((f) => formats.includes(f))) {
        const blob = await buildFile(format, rows, run);
        const name = `${base}.${format}`;
        saved.push(dir ? await writeToFolder(dir, name, blob) : await saveThroughDownloads(name, blob));
      }
      const where = dir ? `“${dir.name}” klasörüne` : 'Chrome indirme klasörüne';
      ns.notify.result(els.savedText, `${fmt(rows.length)} duruşma ${where} kaydedildi: ${saved.join(', ')}.`, 'ok', { kept: `${fmt(rows.length)} duruşma kaydedildi.` });
    } catch (err) {
      const done = saved.length ? ` Kaydedilen dosyalar: ${saved.join(', ')}.` : '';
      showError(`Dosyalar kaydedilemedi: ${(err && err.message) || err}.${done}`);
    } finally {
      state.busy = false;
      renderCounts();
    }
  }

  // ---------- “Takvime ekle” of a row on the portal ----------

  /*
   * One hearing as a calendar file (.ics), saved the way this page saves (the chosen folder, else
   * Chrome's download folder; never over a file). A chosen folder whose permission has to be asked
   * again needs a click: the button does it.
   */
  async function savePortalHearing(h, gesture) {
    const [y, mo, d] = h.day.split('-').map(Number);
    const [hh, mi] = h.time.split(':').map(Number);
    const row = hl.makeHearing({ unit: h.unit, no: h.no, type: h.type, date: { y, mo, d, h: hh, mi } });
    if (!row) throw new Error('Duruşma okunamadı.');
    const what = `${hl.caseTitleOf(row)}, ${hl.trDate(row.day)} ${row.time}`;
    const rec = await loadFolderRecord(FOLDER_KEYS.ROOT).catch(() => null);
    let dir = null;
    if (rec && rec.handle) {
      let permission = await folderPermission(rec.handle, false).catch(() => 'denied');
      if (permission !== 'granted' && gesture) {
        permission = await folderPermission(rec.handle, true).catch(() => 'denied');
        if (permission === 'granted') ns.saveFiles.permissionGiven();
      }
      if (permission !== 'granted') {
        els.portalHearingText.textContent = `Portaldaki duruşma: ${what}. Takvim dosyası seçilen indirme klasörüne (“${rec.handle.name}”) yazılacak; Chrome’un izin sorusu için düğmeye basılmalıdır.`;
        els.portalHearingBtn.hidden = false;
        els.portalHearingBtn.onclick = () => savePortalHearing(h, true).catch((err) => showError(`Takvim dosyası kaydedilemedi: ${err.message}`));
        show(els.portalHearing, true);
        return;
      }
      dir = rec.handle;
    }
    const blob = new Blob([hl.buildIcs([row], { reminder: els.reminder.checked, from: row.day, to: row.day })], { type: MIME.ics });
    const name = `${hl.fileBaseName(row.day, row.day)}.ics`;
    const saved = dir ? await writeToFolder(dir, name, blob) : await saveThroughDownloads(name, blob);
    els.portalHearingText.textContent = `Portaldaki duruşma (${what}) takvim dosyası olarak ${dir ? `“${dir.name}” klasörüne` : 'Chrome indirme klasörüne'} kaydedildi: ${saved}.`;
    els.portalHearingBtn.hidden = true;
    show(els.portalHearing, true);
  }

  // ---------- Start ----------

  /** The reading kept from before is on view until the next one. */
  async function openKept() {
    const resp = await chrome.runtime.sendMessage({ type: MSG.HEARINGS_KEPT, op: 'get' }).catch(() => null);
    if (!resp || !resp.ok) return showError('Saklanan duruşma sonucu okunamadı. Sayfa yenilenebilir ya da duruşmalar yeniden sorgulanabilir.');
    state.kept = hl.cleanKept(resp.kept);
    if (state.kept && !state.run) {
      showKept();
      renderResults();
    }
    return undefined;
  }

  async function forgetKept() {
    if (state.busy || isRunning()) return;
    const resp = await chrome.runtime.sendMessage({ type: MSG.HEARINGS_KEPT, op: 'forget' }).catch(() => null);
    if (!resp || !resp.ok) {
      showError((resp && resp.error) || 'Saklanan duruşma sonucu silinemedi.');
      return;
    }
    state.kept = null;
    state.view = null;
    state.rows = [];
    if (state.run) show(els.runBlock, false);
    state.run = null;
    renderResults();
    ns.notify.show({ tone: 'ok', text: 'Saklanan duruşma sonucu silindi.' });
  }

  async function init() {
    await loadPrefs();
    setupPeriodFields();
    setupFilters();
    setupSaveFields();
    renderPlans();
    renderWhere();
    els.aheadBtn.addEventListener('click', () => askApproval(aheadPeriod()));
    els.rangeBtn.addEventListener('click', () => askApproval(rangePeriod()));
    // The period and the number of queries are written beside the button: the press is the approval
    els.againBtn.addEventListener('click', () => {
      const period = aheadPeriod();
      if (isRunning() || !planText(period).ok) return;
      showError('');
      runPeriod(period);
    });
    els.forgetBtn.addEventListener('click', forgetKept);
    els.cancelBtn.addEventListener('click', () => {
      state.pending = null;
      els.confirmDialog.close();
    });
    els.confirmDialog.addEventListener('cancel', () => { state.pending = null; });
    els.confirmBtn.addEventListener('click', startRun);
    els.stopBtn.addEventListener('click', async () => {
      if (await ns.workUi.confirmStop({ kind: ns.workOrder.KIND.HEARINGS })) await stopRun();
    });
    // Stopped from the list of works: agreed to there (on this page, or on another)
    document.addEventListener('katip-stop-hearings', stopRun);
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (msg && msg.type === MSG.WORK_STOP_HEARINGS && sender && sender.id === chrome.runtime.id && String(sender.url || '').startsWith(chrome.runtime.getURL(''))) stopRun();
      return false;
    });
    // Closing the page ends the run: the step under way in the UYAP tab is stopped.
    window.addEventListener('pagehide', () => {
      if (isRunning()) sendToTab(MSG.HEARINGS_STOP, { end: true }, 2000).catch(() => {});
    });
    els.saveBtn.addEventListener('click', save);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[STORAGE_KEYS.SETTINGS]) renderWhere();
    });
    renderPlans();
    await openKept();
    if (ns.shell && ns.shell.takePortalDraft) {
      ns.shell.takePortalDraft('hearings', (d) => savePortalHearing(d.hearing, false).catch((err) => showError(`Takvim dosyası kaydedilemedi: ${err.message}`)));
    }
  }

  init();
})();
