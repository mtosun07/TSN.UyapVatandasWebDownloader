/**
 * Watch page: the watched cases (shared/case-watch.js), how often each is checked, what their
 * last check found and when they are due; the queries whose new cases are reported; the reminder
 * and desktop notification. The list is read from the background (MSG.GET_WATCH) and changed
 * through it (MSG.WATCH_ACTION); it holds no case name. Names are taken from the log (the lines a check
 * writes carry the case's title), matched by the case's hash; a case not in the log is shown by its
 * esas no. The rows of the list of cases can be saved as files (shared/case-list-files.js).
 */
(function initKatipWatchPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG, STORAGE_KEYS, buildCaseSignature, sha256Hex } = ns;
  const cw = ns.caseWatch;
  const { CASE_STATUS } = cw;

  const $ = (id) => document.getElementById(id);
  const els = {};
  for (const id of [
    'globalError', 'resultNotice', 'emptyBlock', 'watchBlock', 'watchStatus', 'watchSummary', 'manyNote', 'nowBtn', 'newBtn',
    'remindBtn', 'stopBtn', 'logBtn', 'nowNote', 'caseList', 'clearBtn', 'clearAsk', 'clearYesBtn', 'clearNoBtn',
    'everyDefault', 'timeDefault', 'remindChk', 'desktopChk',
    'newCasesSel', 'newCasesTypes', 'newCasesTypeList',
    'listStatus', 'listSummary', 'listNote', 'listFetchBtn', 'listSeenBtn', 'listChanges', 'listOnChk', 'listEvery',
    'listTypes', 'listTypeList', 'listTypesNote', 'listRowsBox', 'listRowsTitle', 'listStatusSel', 'listKindSel', 'listSearch',
    'listShown', 'listTable', 'listAllChk', 'listRows', 'listWatchBtn', 'listUnwatchBtn', 'listKeepSel',
    'listFormats', 'listSaveBtn', 'listWhere', 'listSaved', 'listForgetBtn', 'hideStatus', 'removedBlock', 'removedList', 'removedSeenBtn', 'listHideBtn', 'hiddenPageBtn'
  ]) els[id] = $(id);

  const state = {
    info: null,
    known: {}, // hash → when the case was last downloaded or synced
    names: new Map(), // hash → title found in the log
    learnt: new Set(), // titles looked at already
    busy: false,
    signature: '',
    editing: false // a typed number of days is being entered: the list is not drawn again meanwhile
  };

  const show = (el, on) => { el.hidden = !on; };
  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  function showError(text) {
    ns.notify.result(els.globalError, text, 'error', { away: true });
  }

  // At the top of the page, seen whether cases are watched or not; and as a card when the page is
  // scrolled past it.
  let noticeOfPage = null;
  const pageNotice = () => (noticeOfPage = noticeOfPage || ns.createWatchNotice());
  function showNotice(text, card = true) {
    if (!card) {
      els.resultNotice.textContent = text || '';
      show(els.resultNotice, Boolean(text));
      return;
    }
    ns.notify.result(els.resultNotice, text, 'info', { away: true });
  }

  /** Before taking cases in past MANY_CASES: the load and its responsibility are told, and asked. */
  async function confirmMany(total) {
    if (total <= cw.MANY_CASES) return true;
    const choice = await pageNotice().show({
      title: 'Kâtip: çok sayıda dava',
      text: cw.manyCasesText(total),
      buttons: [{ id: 'no', label: 'Vazgeç' }, { id: 'yes', label: 'Takibe al', primary: true }]
    }).catch(() => 'no');
    return choice === 'yes';
  }

  const dateOf = (ms) => (ms ? new Date(ms).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
  const timeOf = (ms) => (ms ? `${dateOf(ms)} ${new Date(ms).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}` : '');

  async function send(message, failText) {
    const resp = await chrome.runtime.sendMessage(message).catch(() => null);
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || failText);
    return resp;
  }
  const act = (action, failText) => send({ type: MSG.WATCH_ACTION, action }, failText);

  async function run(button, fn) {
    if (state.busy) {
      // A choice changed while another request waits (for an answer, mostly): told, and shown as it is kept
      if (!button) {
        showError('Önceki işlem sürüyor; bu değişiklik kaydedilmedi. İşlem bitince yeniden denenmelidir.');
        await renderPrefs().catch(() => {});
        await refresh(true);
      }
      return;
    }
    state.busy = true;
    if (button) button.disabled = true;
    showError('');
    try {
      await fn();
    } catch (err) {
      showError((err && err.message) || String(err));
    } finally {
      state.busy = false;
      if (button) button.disabled = false;
      await refresh(true);
    }
  }

  // ---------- Names from the log ----------

  async function learnNames() {
    const res = await chrome.runtime.sendMessage({ type: MSG.LOG_READ, limit: 0, cases: true }).catch(() => null);
    if (!res || !res.ok) return;
    for (const { c: title } of res.cases || []) {
      if (state.learnt.has(title)) continue;
      state.learnt.add(title);
      const h = await sha256Hex(buildCaseSignature(title));
      state.names.set(h, title);
    }
  }

  /**
   * The name of a watched case (rows, labels, notes): its title as the portal names it (kept with the
   * watch, else learnt from the log), else what the watch keeps of it with the missing parts
   * told (“Danıştay · daire adı henüz bilinmiyor · 2022/9999”); an esas no alone does not tell a case.
   */
  function nameOf(c) {
    if (cw.hasTitle(c)) return cw.cleanTitle(c.title);
    return state.names.get(c.h) || cw.caseNameOf(state.info && state.info.watch, c);
  }

  /** The name in the list's row (the yargı türü is shown before it as well). */
  const rowNameOf = (c) => nameOf(c);

  // ---------- How often ----------

  /** A choice of days between checks: the offered ones, or a number typed in (1–365). */
  function everyControl(value, label, onChange, presets = cw.EVERY_PRESETS) {
    const wrap = document.createElement('span');
    wrap.className = 'every';
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', label);
    for (const d of presets) {
      const o = document.createElement('option');
      o.value = String(d);
      o.textContent = cw.everyText(d);
      sel.append(o);
    }
    const own = document.createElement('option');
    own.value = 'own';
    own.textContent = 'Gün sayısını gir…';
    sel.append(own);
    const input = document.createElement('input');
    input.type = 'number';
    input.min = String(cw.MIN_EVERY_DAYS);
    input.max = String(cw.MAX_EVERY_DAYS);
    input.step = '1';
    input.className = 'every-days';
    input.setAttribute('aria-label', `${label}: gün sayısı (${cw.MIN_EVERY_DAYS}–${cw.MAX_EVERY_DAYS})`);
    const unit = document.createElement('span');
    unit.className = 'muted small';
    unit.textContent = 'günde bir';
    const preset = presets.includes(value);
    sel.value = preset ? String(value) : 'own';
    input.value = String(value);
    const showOwn = (on) => { input.hidden = !on; unit.hidden = !on; };
    showOwn(!preset);
    sel.addEventListener('change', () => {
      if (sel.value === 'own') {
        showOwn(true);
        state.editing = true;
        input.focus();
        input.select();
        return;
      }
      showOwn(false);
      onChange(Number(sel.value));
    });
    const commit = () => {
      state.editing = false;
      const n = Number(input.value);
      if (!Number.isInteger(n) || n < cw.MIN_EVERY_DAYS || n > cw.MAX_EVERY_DAYS) {
        showError(`Gün sayısı ${cw.MIN_EVERY_DAYS} ile ${cw.MAX_EVERY_DAYS} arasında bir tam sayı olmalıdır.`);
        input.value = String(value);
        return;
      }
      if (n !== value) onChange(n);
    };
    input.addEventListener('focus', () => { state.editing = true; });
    input.addEventListener('change', commit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    input.addEventListener('blur', () => { state.editing = false; });
    wrap.append(sel, input, unit);
    return wrap;
  }

  /**
   * The time of day a case (the list) is due: hours and minutes, read in this computer's time
   * zone. Saved when the field is left (or Enter), so that typing the hours does not save a half time.
   */
  function timeControl(value, label, onChange) {
    const wrap = document.createElement('span');
    wrap.className = 'every';
    const unit = document.createElement('span');
    unit.className = 'muted small';
    unit.textContent = 'saat';
    const input = document.createElement('input');
    input.type = 'time';
    input.step = '60';
    input.required = true;
    input.className = 'every-time';
    input.value = cw.cleanTime(value);
    input.setAttribute('aria-label', label);
    const commit = () => {
      const t = input.value;
      if (!cw.isTime(t)) {
        showError('Saat, saat ve dakikasıyla (ör. 17:30) girilmelidir.');
        input.value = cw.cleanTime(value);
        return;
      }
      if (t !== cw.cleanTime(value)) onChange(t);
    };
    input.addEventListener('focus', () => { state.editing = true; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    input.addEventListener('blur', () => {
      state.editing = false;
      commit();
    });
    wrap.append(unit, input);
    return wrap;
  }

  // ---------- Showing the list ----------

  function caseDetail(c, run, now) {
    const S = CASE_STATUS;
    if (run && run.current === c.h) return ['Şimdi denetleniyor.', ''];
    const due = cw.isCaseDue(c, now);
    const next = due ? 'Takip süresi doldu.' : `Sonraki denetim: ${cw.momentText(cw.dueAtOf(c))}.`;
    if (c.status === S.WAITING) return [`Henüz denetlenmedi. ${next}`, due ? 'warn' : ''];
    if (c.status === S.MISSING) {
      return [`Son denetimde sorgu sonucunda ve esas numarasıyla yapılan aramada bulunamadı; kapanmış, başka bir birime gönderilmiş ya da 1.000 kayıt sınırının dışında kalmış olabilir. ${next}`, 'warn'];
    }
    if (c.status === S.UNREACHED) {
      return [`Son denetimde açılamadı${c.misses > 1 ? ` (art arda ${fmt(c.misses)} denetim)` : ''}: ${c.error || 'bilinmeyen hata'}${c.at ? ` Son başarılı denetim ${timeOf(c.at)}.` : ''} ${next}`, 'error'];
    }
    const parts = [`Son denetim ${timeOf(c.at)}`, `${fmt(c.total)} evrak (açılmamış ekler dahil)`];
    if (c.baseline) parts.push('ilk denetimdeki liste taban alındı');
    return [`${parts.join(' · ')}. ${next}`, due ? 'warn' : ''];
  }

  /** The case's status in the portal's list, and its change not seen yet. */
  function stateLine(c) {
    if (c.stateChange) return [`Durumu değişti (${timeOf(c.stateChange.at)}): “${c.stateChange.from}” → “${c.stateChange.to}”.`, 'warn'];
    return c.state ? [`Dava dosyası durumu: ${c.state}.`, ''] : ['', ''];
  }

  function typeName(key) {
    const names = (ns.portal && ns.portal.definitions && ns.portal.definitions.QUERY.TYPE_NAMES) || {};
    return names[key] || `Yargı türü ${key}`;
  }

  function render() {
    renderRemoved();
    renderHide();
    const info = state.info;
    const w = info ? info.watch : null;
    const check = info ? info.run : null;
    const now = Date.now();
    renderList();
    show(els.emptyBlock, !w);
    show(els.watchBlock, Boolean(w));
    renderStats(w, now);
    if (!w) return;
    const sum = cw.summaryOf(w, now);
    els.manyNote.textContent = w.cases.length > cw.MANY_CASES ? cw.manyCasesText(w.cases.length) : '';
    show(els.manyNote, Boolean(els.manyNote.textContent));
    if (check) {
      els.watchStatus.textContent = check.away ? `Ara verdi (${fmt(check.done.length)} / ${fmt(check.hs.length)})` : `Denetleniyor (${fmt(Math.min(check.done.length + 1, check.hs.length))} / ${fmt(check.hs.length)})`;
      els.watchStatus.dataset.tone = 'busy';
    } else if (sum.due) {
      els.watchStatus.textContent = `${fmt(sum.due)} davanın takip süresi doldu`;
      els.watchStatus.dataset.tone = 'warn';
    } else {
      els.watchStatus.textContent = 'Takip süresi dolan dava yok';
      els.watchStatus.dataset.tone = 'ok';
    }
    els.watchSummary.textContent = [
      `${fmt(sum.total)} dava takip ediliyor`,
      sum.newDocs ? `${fmt(sum.withNew)} davada toplam ${fmt(sum.newDocs)} yeni evrak` : 'yeni evrak yok',
      sum.changed ? `${fmt(sum.changed)} davanın durumu değişti` : ''
    ].filter(Boolean).join(' · ');

    const portal = Boolean(info.portalTabId);
    // (Another work in the UYAP tab: the check waits in the line.)
    els.nowBtn.disabled = Boolean(check && check.hs.length) || !portal;
    els.nowBtn.textContent = sum.due ? `Şimdi denetle (${fmt(sum.due)})` : 'Şimdi denetle (tümü)';
    show(els.newBtn, sum.newDocs > 0);
    els.newBtn.disabled = !portal;
    show(els.stopBtn, Boolean(check));
    els.nowNote.textContent = check && check.away ? 'Denetim, bekleyen kısa bir iş için ara verdi; iş bitince kendiliğinden sürecek.' : check
      ? 'Denetim UYAP sekmesinde sürüyor; bu sırada o sekmede işlem yapılmamalıdır.'
      : portal ? '' : 'Denetim ve indirme için UYAP Vatandaş Portal’a giriş yapılmış bir sekme açık olmalıdır.';
    show(els.nowNote, Boolean(els.nowNote.textContent));

    els.caseList.replaceChildren(...w.cases.map((c, i) => {
      const li = document.createElement('tr');
      li.className = 'watch-item';
      li.dataset.current = String(Boolean(check && check.current === c.h));
      const no = document.createElement('td');
      no.className = 'watch-no num';
      no.textContent = `${i + 1}.`;
      // Every row tells its yargı türü (a title of Danıştay names a daire, not the kind of case)
      const kind = document.createElement('span');
      kind.className = 'watch-kind badge';
      kind.textContent = cw.kindOf(w, c);
      kind.hidden = !kind.textContent;
      const name = document.createElement('span');
      name.className = 'watch-name';
      name.textContent = rowNameOf(c);
      // A case of an earlier build whose title is not known yet: how its name is completed
      if (!cw.hasTitle(c) && !state.names.has(c.h)) {
        name.dataset.partial = 'true';
        name.title = 'Davanın tam adı henüz bilinmiyor; dava portalda bir kez açıldığında ya da dava listesi okunduğunda kendiliğinden tamamlanır.';
      }
      const fresh = document.createElement('span');
      fresh.className = 'watch-new badge';
      fresh.dataset.tone = 'accent';
      fresh.textContent = c.newCount > 0 ? `+${fmt(c.newCount)} yeni` : '';
      fresh.hidden = !(c.newCount > 0);
      const [detail, dTone] = caseDetail(c, check, now);
      const d = document.createElement('span');
      d.className = 'watch-detail';
      d.textContent = detail;
      if (dTone) d.dataset.tone = dTone;
      const [sText, sTone] = stateLine(c);
      const s = document.createElement('span');
      s.className = 'watch-detail';
      s.textContent = sText;
      if (sTone) s.dataset.tone = sTone;
      const links = document.createElement('span');
      links.className = 'links';
      const every = everyControl(cw.cleanEvery(c.every), `${nameOf(c)} takip sıklığı`, (days) => run(null, () => act({ type: 'every', h: c.h, days }, 'Takip sıklığı değiştirilemedi.')));
      const time = timeControl(c.time, `${nameOf(c)} takip saati`, (t) => run(null, () => act({ type: 'time', h: c.h, time: t }, 'Takip saati değiştirilemedi.')));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link';
      remove.textContent = 'Takipten çıkar';
      remove.addEventListener('click', () => run(remove, () => act({ type: 'remove', h: c.h }, 'Dava takipten çıkarılamadı.')));
      const when = document.createElement('span');
      when.className = 'every-pair';
      when.append(every, time);
      if (c.stateChange) {
        const seen = document.createElement('button');
        seen.type = 'button';
        seen.className = 'link';
        seen.textContent = 'Durum değişikliğini gördüm';
        seen.addEventListener('click', () => run(seen, () => act({ type: 'stateSeen', hs: [c.h] }, 'Kaydedilemedi.')));
        links.append(seen);
      }
      links.append(remove);
      const cell = (cls, ...kids) => {
        const td = document.createElement('td');
        if (cls) td.className = cls;
        td.append(...kids);
        return td;
      };
      li.dataset.h = c.h;
      li.dataset.name = nameOf(c);
      li.append(no, cell('watch-case', kind, name, noteToolsOf(c.h, nameOf(c))), cell('watch-when', when), cell('watch-state', d, ...(sText ? [s] : [])), cell('watch-fresh', fresh), cell('row-actions', links));
      return li;
    }));
  }

  // ---------- Notes of the watched cases ----------
  let noteCounts = {};

  function noteToolsOf(h, name) {
    if (!ns.notesUi) return document.createTextNode('');
    const t = ns.notesUi.caseNoteTools(h, noteCounts[h] || 0, name);
    t.prepend(' ');
    return t;
  }

  async function loadNoteCounts() {
    if (!ns.notesUi) return;
    const res = await ns.notesUi.api.counts().catch(() => null);
    noteCounts = (res && res.byCase) || {};
    for (const tr of els.caseList.querySelectorAll('tr.watch-item[data-h]')) {
      const old = tr.querySelector('.case-notes');
      if (old) old.replaceWith(noteToolsOf(tr.dataset.h, tr.dataset.name));
    }
  }
  if (ns.notesUi) ns.notesUi.onChange(() => loadNoteCounts());
  loadNoteCounts();

  /** The summary strip over the tabs: watched, due, new documents and the next check. */
  function renderStats(w, now) {
    const $s = (id) => document.getElementById(id);
    $s('watchStats').hidden = !w;
    $s('tabTakipN').textContent = w ? fmt(w.cases.length) : '';
    if (!w) return;
    const sum = cw.summaryOf(w, now);
    $s('statTotal').textContent = fmt(sum.total);
    $s('statDue').textContent = fmt(sum.due);
    $s('statDueBox').dataset.tone = sum.due ? 'warn' : '';
    $s('statNew').textContent = fmt(sum.newDocs);
    $s('statNewSub').textContent = sum.newDocs ? `${fmt(sum.withNew)} davada` : '';
    $s('statNewBox').dataset.tone = sum.newDocs ? 'accent' : '';
    const next = w.cases.filter((c) => !cw.isCaseDue(c, now)).map((c) => cw.dueAtOf(c)).filter((t) => Number.isFinite(t) && t > 0).sort((a, b) => a - b)[0];
    const d = next ? new Date(next) : null;
    // “19 Aralık” (the year only when it is not this one); the time below it
    $s('statNext').textContent = d ? d.toLocaleDateString('tr-TR', d.getFullYear() === new Date(now).getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' }) : (sum.due ? 'Şimdi' : '—');
    $s('statNextTime').textContent = d ? d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' }) : '';
  }

  // ---------- Tabs: Takip edilen davalar, Dava listesi, Ayarlar ----------

  const PANES = ['takip', 'liste', 'ayarlar'];
  const tabButtons = Array.from(document.querySelectorAll('#watchTabs [role="tab"]'));
  function selectPane(pane, focus = false) {
    const id = PANES.includes(pane) ? pane : 'takip';
    for (const b of tabButtons) {
      const on = b.dataset.pane === id;
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    }
    for (const p of PANES) document.getElementById(`pane-${p}`).hidden = p !== id;
    const hash = id === 'takip' ? '' : `#${id}`;
    if (location.hash !== hash) history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
  }
  for (const b of tabButtons) b.addEventListener('click', () => selectPane(b.dataset.pane));
  document.getElementById('watchTabs').addEventListener('keydown', (e) => {
    const i = tabButtons.indexOf(document.activeElement);
    if (i < 0) return;
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabButtons.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    selectPane(tabButtons[(next + tabButtons.length) % tabButtons.length].dataset.pane, true);
  });
  window.addEventListener('hashchange', () => selectPane(location.hash.slice(1)));
  selectPane(location.hash.slice(1));

  // ---------- The list of cases ----------

  const listAct = (action, failText) => send({ type: MSG.CASE_LIST_ACTION, action }, failText);
  /** A row's case as the portal titles it: “<no> - <court> - <type>”; Danıştay “<daire> <no>”. */
  const titleOf = (r) => (r.key === 'danistay' ? [r.court, r.no].filter(Boolean).join(' ') : [r.no, r.court, r.type].filter(Boolean).join(' - '));

  /** The list of cases: what it holds, what changed, the choices, the rows as last read. */
  function renderList() {
    const info = state.info || {};
    const l = info.caseList || null;
    const rows = info.caseRows || { byType: {}, titles: {} };
    const check = info.run || null;
    const sum = cw.caseListSummary(l);
    const reading = Boolean(check && check.list && !check.list.ended);
    if (reading) {
      els.listStatus.textContent = 'Liste alınıyor';
      els.listStatus.dataset.tone = 'busy';
    } else if (!l || !l.at) {
      els.listStatus.textContent = 'Liste henüz alınmadı';
      els.listStatus.dataset.tone = 'neutral';
    } else if (info.listDue) {
      els.listStatus.textContent = 'Yenileme süresi doldu';
      els.listStatus.dataset.tone = 'warn';
    } else {
      els.listStatus.textContent = l.on ? `Sonraki yenileme: ${cw.momentText(cw.caseListDueAt(l))}` : 'Düzenli yenileme kapalı';
      els.listStatus.dataset.tone = 'ok';
    }
    const counts = (o, c) => (sum.keep === 'open' ? `${fmt(o)} açık` : sum.keep === 'closed' ? `${fmt(c)} açık olmayan` : `${fmt(o)} açık, ${fmt(c)} kapalı`);
    if (document.activeElement !== els.listKeepSel) els.listKeepSel.value = l ? cw.cleanKeep(l.keep) : 'all';
    els.listSummary.textContent = l && l.at
      ? [`Son alınış ${timeOf(l.at)}`, `${counts(sum.open, sum.closed)} dava`,
        Object.entries(sum.byType).map(([k, t]) => `${typeName(k)}: ${counts(t.open, t.closed)} (${timeOf(t.at)})${t.more ? ' (1.000 kayıt sınırı)' : ''}`).join('; ')].filter(Boolean).join(' · ')
      : 'Dava listesi alındığında burada yargı türüne göre açık ve kapalı dava sayıları görünür.';
    els.listFetchBtn.textContent = l && l.at ? 'Listeyi yenile' : 'Tüm davaların listesini al';
    els.listFetchBtn.disabled = Boolean(check && !check.hs.length) || !info.portalTabId;
    const note = sum.more.length ? `${sum.more.map(typeName).join(', ')}: ${ns.LIST_LIMIT_WARNING}` : '';
    els.listNote.textContent = note;
    els.listNote.dataset.tone = note ? 'warn' : 'info';
    show(els.listNote, Boolean(note));

    // What changed since the user last looked (names from the rows as last read, or kept with the
    // watch for a watched case)
    const ch = (l && l.changes) || { fresh: [], closed: [], gone: [] };
    const name = (x) => {
      if (rows.titles && rows.titles[x.h]) return rows.titles[x.h];
      const c = cw.findCase(info.watch, x.h);
      return cw.hasTitle(c) ? cw.cleanTitle(c.title) : 'adı bilinmiyor (liste yenilenince görünür)';
    };
    const items = [
      ...ch.fresh.map((x) => [`Yeni dava${x.closed ? ' (kapalı)' : ''} (${typeName(x.key)})`, name(x)]),
      ...ch.closed.map((x) => [`Kapandı (${typeName(x.key)})`, name(x)]),
      ...ch.gone.map((x) => [`Listede artık görünmüyor${x.unwatched ? ', takipten çıkarıldı' : ''} (${typeName(x.key)})`, name(x)])
    ];
    els.listChanges.replaceChildren(...items.map(([what, who]) => {
      const li = document.createElement('li');
      li.className = 'watch-item';
      const a = document.createElement('span');
      a.className = 'watch-new';
      a.textContent = what;
      const b = document.createElement('span');
      b.className = 'watch-name';
      b.textContent = who;
      li.append(a, b);
      return li;
    }));
    show(els.listSeenBtn, items.length > 0);
    show(els.listChanges, items.length > 0);
    els.listOnChk.checked = Boolean(l && l.on);
    els.listOnChk.disabled = !l;
    if (!state.editing) {
      els.listEvery.replaceChildren(
        everyControl(cw.cleanListEvery(l && l.every), 'Dava listesinin yenilenme sıklığı', (every) => run(null, () => listAct({ type: 'choices', every }, 'Sıklık değiştirilemedi.')), cw.LIST_EVERY_PRESETS, cw.LIST_DEFAULT_EVERY_DAYS),
        timeControl(l && l.time, 'Dava listesinin yenilenme saati', (time) => run(null, () => listAct({ type: 'choices', time }, 'Saat değiştirilemedi.')))
      );
    }
    renderListTypes(l ? l.types : 'all');
    renderListRows(rows);
  }

  /**
   * The yargı türleri whose list is read: every box ticked means every kind (also those the portal
   * may add later); at least one stays ticked.
   */
  function renderListTypes(types) {
    const names = (ns.portal && ns.portal.definitions && ns.portal.definitions.QUERY.TYPE_NAMES) || {};
    const keys = [...new Set([...Object.keys(names).filter((k) => /^\d+$/.test(k)), 'danistay', ...(Array.isArray(types) ? types : [])])];
    const chosen = Array.isArray(types) ? new Set(types) : null;
    els.listTypeList.replaceChildren(...keys.map((key) => {
      const label = document.createElement('label');
      label.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = key;
      box.checked = !chosen || chosen.has(key);
      box.addEventListener('change', () => saveListTypes(box));
      const text = document.createElement('span');
      text.textContent = typeName(key);
      label.append(box, text);
      return label;
    }));
    els.listTypesNote.textContent = chosen
      ? `${fmt(chosen.size)} yargı türünün listesi alınır.`
      : 'Hepsi işaretli: Dosya Sorgulama’nın sunduğu bütün yargı türleri ve Danıştay sorgulanır.';
  }

  function saveListTypes(box) {
    const boxes = [...els.listTypeList.querySelectorAll('input')];
    const keys = boxes.filter((x) => x.checked).map((x) => x.value);
    if (!keys.length) {
      box.checked = true;
      showError('En az bir yargı türü seçili olmalıdır.');
      return null;
    }
    return run(null, () => listAct({ type: 'choices', types: keys.length === boxes.length ? 'all' : keys }, 'Yargı türleri kaydedilemedi.'));
  }

  const listPicked = new Set();
  const listView = { key: 'kind', dir: 1 };

  const { dateKey, noKey, sorted, sortByHeadings, linkFilters, wordsIn } = ns.tableTools;

  function sortValue(r, key) {
    switch (key) {
      case 'kind': return typeName(r.key);
      case 'no': return noKey(r.no);
      case 'opened': return dateKey(r.opened);
      case 'watched': return r.watched ? '0' : '1';
      case 'last': return String(state.known[r.h] || 0).padStart(15, '0');
      default: return String(r[key] || '');
    }
  }

  /** The rows as last read, in a table to filter and sort; some taken into the watch, those shown saved as files. */
  function renderListRows(rows) {
    const watched = new Set(state.info && state.info.watch ? state.info.watch.cases.map((c) => c.h) : []);
    const all = [];
    for (const [key, t] of Object.entries(rows.byType || {})) {
      for (const r of t.rows || []) all.push({ ...r, key, query: r.query || t.query, watched: watched.has(r.h) });
    }
    show(els.listRowsBox, all.length > 0);
    state.listRows = all;
    for (const h of [...listPicked]) if (!all.some((r) => r.h === h)) listPicked.delete(h);
    const open = all.filter((r) => !r.closed).length;
    els.listRowsTitle.textContent = `Listedeki davalar (${fmt(open)} açık, ${fmt(all.length - open)} kapalı)`;

    // Durum follows the yargı türü chosen
    const chosen = linkFilters([
      { select: els.listKindSel, of: (r) => r.key, label: typeName },
      { select: els.listStatusSel, of: (r) => (r.closed ? 'closed' : 'open'), label: (v) => (v === 'closed' ? 'Kapalı' : 'Açık'), under: [els.listKindSel] }
    ], all, { keep: true });
    const found = wordsIn(els.listSearch.value);
    const shown = sorted(all.filter((r) => chosen(r) && found([typeName(r.key), r.court, r.no, r.type, r.opened, r.status, r.role])), listView, sortValue, (r) => r.no);
    els.listShown.textContent = shown.length === all.length ? `${fmt(all.length)} dava gösteriliyor.` : `${fmt(all.length)} davadan ${fmt(shown.length)} dava gösteriliyor.`;

    const cell = (text, cls) => {
      const td = document.createElement('td');
      td.textContent = text || '';
      if (cls) td.className = cls;
      return td;
    };
    els.listRows.replaceChildren(...shown.map((r) => {
      const tr = document.createElement('tr');
      const pick = document.createElement('td');
      pick.className = 'pick';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.disabled = !r.watched && !r.query;
      box.checked = listPicked.has(r.h);
      box.setAttribute('aria-label', `${titleOf(r)}: seç`);
      box.addEventListener('change', () => {
        if (box.checked) listPicked.add(r.h);
        else listPicked.delete(r.h);
        updatePicked();
      });
      pick.append(box);
      const st = cell(r.status || 'bilinmiyor');
      st.dataset.closed = String(Boolean(r.closed));
      const last = state.known[r.h] ? new Date(state.known[r.h]).toLocaleDateString('tr-TR') : '';
      tr.append(pick, cell(typeName(r.key)), cell(r.court), cell(r.no, 'num'), cell(r.type), cell(String(r.opened || '').split(' ')[0], 'num'), st, cell(r.role), cell(last, 'num'), cell(r.watched ? 'Takipte' : ''));
      return tr;
    }));
    state.shownRows = shown;
    updatePicked();
    renderListSave();
  }

  // ---------- The rows shown, saved as files ----------

  const { LIST_FORMATS } = cw;
  const listFormats = () => [...els.listFormats.querySelectorAll('input')].filter((b) => b.checked).map((b) => b.value).filter((f) => LIST_FORMATS.includes(f));

  function renderListSave() {
    const n = (state.shownRows || []).length;
    els.listSaveBtn.disabled = n === 0 || listFormats().length === 0 || Boolean(state.savingList);
    els.listSaveBtn.textContent = n ? `Gösterilenleri kaydet (${fmt(n)})` : 'Gösterilenleri kaydet';
  }

  async function saveList() {
    const files = ns.caseListFiles;
    const { byType } = (state.info && state.info.caseRows) || { byType: {} };
    const rows = (state.shownRows || []).map((r) => ({ ...r, kind: typeName(r.key), last: state.known[r.h] || 0 }));
    const formats = listFormats();
    if (!rows.length || !formats.length) return;
    const read = Object.entries(byType).filter(([, t]) => t && (t.rows || []).length);
    const times = read.map(([, t]) => Number(t.at) || 0);
    const about = { total: (state.listRows || []).length, times, cut: read.filter(([, t]) => t.more).map(([key]) => typeName(key)) };
    state.savingList = true;
    renderListSave();
    ns.notify.result(els.listSaved, '', 'ok');
    const saved = [];
    try {
      const dir = await ns.saveFiles.folderForSaving();
      const base = files.fileBaseName(Math.max(...times));
      for (const format of LIST_FORMATS.filter((f) => formats.includes(f))) {
        const body = format === 'xlsx' ? await ns.xlsxWriter.buildXlsx(files.sheetOf(rows, about)) : format === 'csv' ? files.buildCsv(rows) : files.buildTxt(rows, about);
        const blob = new Blob([body], { type: ns.saveFiles.MIME[format] });
        const name = `${base}.${format}`;
        saved.push(dir ? await ns.saveFiles.writeToFolder(dir, name, blob) : await ns.saveFiles.saveThroughDownloads(MSG.SAVE_CASE_LIST_FILE, name, blob));
      }
      ns.notify.result(els.listSaved, `${fmt(rows.length)} dava ${dir ? `“${dir.name}” klasörüne` : 'Chrome indirme klasörüne'} kaydedildi: ${saved.join(', ')}.`, 'ok', { kept: `Dava listesi (${fmt(rows.length)} dava) kaydedildi.` });
    } catch (err) {
      throw new Error(`Dava listesi kaydedilemedi: ${(err && err.message) || err}${saved.length ? ` Kaydedilen dosyalar: ${saved.join(', ')}.` : ''}`);
    } finally {
      state.savingList = false;
      renderListSave();
    }
  }

  function updatePicked() {
    const choosable = (state.shownRows || []).filter((r) => r.watched || r.query);
    const picked = choosable.filter((r) => listPicked.has(r.h)).length;
    els.listAllChk.checked = choosable.length > 0 && picked === choosable.length;
    els.listAllChk.indeterminate = picked > 0 && picked < choosable.length;
    els.listAllChk.disabled = choosable.length === 0;
    const all = state.listRows || [];
    const toWatch = all.filter((r) => listPicked.has(r.h) && !r.watched && r.query).length;
    const toDrop = all.filter((r) => listPicked.has(r.h) && r.watched).length;
    els.listWatchBtn.disabled = toWatch === 0;
    els.listWatchBtn.textContent = toWatch ? `Seçilenleri takip et (${fmt(toWatch)})` : 'Seçilenleri takip et';
    els.listUnwatchBtn.disabled = toDrop === 0;
    els.listUnwatchBtn.textContent = toDrop ? `Seçilenleri takipten çıkar (${fmt(toDrop)})` : 'Seçilenleri takipten çıkar';
    const toHide = hideableRows().length;
    const blocked = !state.info || !state.info.portalTabId;
    els.listHideBtn.disabled = toHide === 0 || blocked;
    els.listHideBtn.textContent = toHide ? `Seçilenleri gizle (${fmt(toHide)})…` : 'Seçilenleri gizle…';
  }

  // ---------- Hiding cases ----------

  /** The chosen rows that can be hidden: not Danıştay (Dosya Gizleme has no Danıştay). */
  const hideableRows = () => (state.listRows || []).filter((r) => listPicked.has(r.h) && r.key !== 'danistay' && r.no && r.court);

  /**
   * The chosen cases are hidden in the UYAP tab one by one: the portal's question (that of the first
   * case) is shown here and agreed to once for all of them.
   */
  async function hidePicked() {
    const rows = hideableRows();
    if (!rows.length) return;
    const items = rows.map((r) => ({ h: r.h, key: r.key, no: r.no, court: r.court, type: r.type }));
    const agreed = await ns.startHideWork('hide', items, rows.map((r) => `${titleOf(r)} (${typeName(r.key)})`));
    if (!agreed) return;
    for (const it of items) listPicked.delete(it.h);
    if (agreed !== 'queued') showNotice(`${fmt(items.length)} dava dosyasının gizlenmesi UYAP sekmesinde sürüyor; sonuç bu sayfada gösterilir.`, false);
  }

  /** The state of the last hiding work of this browser session. */
  function renderHide() {
    const job = state.hide && state.hide.job;
    if (!job || job.kind === 'read') {
      show(els.hideStatus, false);
      return;
    }
    const what = job.kind === 'hide' ? 'Dava dosyası gizleme' : 'Gizliliği kaldırma';
    let text;
    if (job.state === 'running') {
      text = job.consent === 'yes'
        ? `${what} sürüyor (${fmt(Math.min(job.done + 1, job.total))} / ${fmt(job.total)}): portalın soruları onayınızla “Onayla” ile yanıtlanıyor.`
        : `${what}: portalın onay sorusu bekleniyor.`;
    } else {
      text = [`${what} ${job.state === 'failed' ? `yarıda kaldı${job.error ? ` (${job.error})` : ''}` : 'bitti'}:`, ...job.results.map((r) => r.text)].join('\n');
    }
    els.hideStatus.textContent = text;
    els.hideStatus.dataset.tone = job.state === 'running' ? 'info' : job.results.every((r) => r.outcome === 'done') && job.state === 'done' ? 'info' : 'warn';
    show(els.hideStatus, true);
  }

  /** Cases taken out of the watch, by name (until marked seen). */
  function renderRemoved() {
    const notes = (state.info && state.info.removed) || [];
    show(els.removedBlock, notes.length > 0);
    els.removedList.replaceChildren(...notes.map((x) => {
      const li = document.createElement('li');
      li.className = 'watch-item';
      const when = document.createElement('span');
      when.className = 'watch-new';
      when.textContent = timeOf(x.at);
      const what = document.createElement('span');
      what.className = 'watch-name';
      what.textContent = x.text;
      li.append(when, what);
      return li;
    }));
  }

  /** The chosen rows are taken into the watch, each with the general query of its yargı türü. */
  async function watchPicked() {
    const rows = (state.listRows || []).filter((r) => listPicked.has(r.h) && r.query && !r.watched);
    if (!rows.length) return;
    const watchedNow = state.info && state.info.watch ? state.info.watch.cases.length : 0;
    if (!(await confirmMany(watchedNow + rows.length))) return;
    const queries = [];
    const cases = rows.map((r) => {
      const sig = JSON.stringify(r.query);
      let q = queries.findIndex((x) => JSON.stringify(x) === sig);
      if (q < 0) q = queries.push(r.query) - 1;
      return { h: r.h, q, no: r.no || '', title: titleOf(r), state: r.status || '' };
    });
    const prefs = await readPrefs();
    const resp = await chrome.runtime.sendMessage({ type: MSG.WATCH_ACTION, action: { type: 'add', cases, queries, every: prefs.every, time: prefs.time } }).catch(() => null);
    if (!resp || !resp.ok) throw new Error('Seçilen davalar takibe alınamadı.');
    // The titles go into the session log, where the names of watched cases are found.
    await chrome.runtime.sendMessage({ type: MSG.APPEND_LOG, entries: rows.map((r) => ({ ts: Date.now(), level: 'info', text: 'Dava, dava listesinden takibe alındı.', c: titleOf(r) })) }).catch(() => {});
    for (const r of rows) state.names.set(r.h, titleOf(r));
    for (const r of rows) listPicked.delete(r.h);
    showNotice(`${fmt(rows.length)} dava takibe alındı.`);
  }

  /** The chosen watched rows are taken out of the watch (the list of cases keeps them). */
  async function unwatchPicked() {
    const rows = (state.listRows || []).filter((r) => listPicked.has(r.h) && r.watched);
    if (!rows.length) return;
    const choice = await pageNotice().show({
      title: 'Kâtip: takipten çıkar',
      text: `${fmt(rows.length)} dava takipten çıkarılsın mı? Dava listesinde kalırlar; indirilmiş dosyalara ve indirme geçmişine dokunulmaz.`,
      buttons: [{ id: 'no', label: 'Vazgeç' }, { id: 'yes', label: 'Takipten çıkar', primary: true }]
    }).catch(() => 'no');
    if (choice !== 'yes') return;
    await act({ type: 'drop', hs: rows.map((r) => r.h) }, 'Davalar takipten çıkarılamadı.');
    for (const r of rows) listPicked.delete(r.h);
    showNotice(`${fmt(rows.length)} dava takipten çıkarıldı.`);
  }

  async function refresh(force = false) {
    const resp = await chrome.runtime.sendMessage({ type: MSG.GET_WATCH, rows: true }).catch(() => null);
    if (resp && resp.ok) state.info = resp;
    const hide = await chrome.runtime.sendMessage({ type: MSG.HIDE_JOB_GET }).catch(() => null);
    if (hide && hide.ok) state.hide = hide;
    if (resp && resp.unreadable && !state.toldUnreadable) {
      state.toldUnreadable = true;
      showNotice('Takip listesi bu Chrome profilinin cihaz anahtarıyla okunamadı (anahtar silinmiş ya da kayıt başka bir profilden gelmiş olabilir). Liste değiştirilmedi ve silinmedi; okunamadığı sürece takibe dava eklenemez.');
    }
    // When each case was last downloaded or synced on this browser (the “Son indirme” column)
    const known = await chrome.runtime.sendMessage({ type: MSG.GET_KNOWN_TIMES }).catch(() => null);
    state.known = (known && known.ok && known.times) || {};
    const w = state.info ? state.info.watch : null;
    if (w && w.cases.some((c) => !state.names.has(c.h))) await learnNames();
    if (state.editing && !force) return;
    const signature = JSON.stringify([state.hide && state.hide.job, state.info && [state.info.watch, state.info.run, state.info.portalTabId, state.info.caseList, state.info.removed, state.info.caseRows && Object.values(state.info.caseRows.byType || {}).map((t) => t.at)], state.names.size, Math.floor(Date.now() / 60000)]);
    if (force || signature !== state.signature) {
      state.signature = signature;
      render();
    }
  }

  // ---------- Settings ----------

  async function readPrefs() {
    const got = await chrome.storage.local.get(STORAGE_KEYS.WATCH_PREFS).catch(() => ({}));
    return cw.cleanPrefs(got && got[STORAGE_KEYS.WATCH_PREFS]);
  }

  async function savePrefs(change) {
    // Not over a reading that failed: the other choices would go back to their first values
    const got = await chrome.storage.local.get(STORAGE_KEYS.WATCH_PREFS);
    const prefs = { ...cw.cleanPrefs(got && got[STORAGE_KEYS.WATCH_PREFS]), ...change };
    await chrome.storage.local.set({ [STORAGE_KEYS.WATCH_PREFS]: prefs });
    return prefs;
  }

  async function renderPrefs({ kinds = true } = {}) {
    const prefs = await readPrefs();
    els.everyDefault.replaceChildren(everyControl(prefs.every, 'Yeni eklenen davaların takip sıklığı', (every) => saveChoice({ every })));
    els.timeDefault.replaceChildren(timeControl(prefs.time, 'Yeni eklenen davaların takip saati', (time) => saveChoice({ time })));
    els.remindChk.checked = prefs.remind;
    const allowed = await chrome.permissions.contains({ permissions: ['notifications'] }).catch(() => false);
    els.desktopChk.checked = prefs.desktop && allowed;
    // (Kinds being chosen are left as they are when another choice is saved)
    if (kinds) renderNewCases(prefs.newCases);
    for (const box of els.listFormats.querySelectorAll('input')) box.checked = prefs.listFiles.includes(box.value);
    renderListSave();
  }

  /*
   * “Yeni açılan davaları bildir”: one setting for every query, by yargı türü. The kinds offered
   * are those the portal is known to have, and those of the watched queries.
   */
  function renderNewCases(scope) {
    const names = (ns.portal && ns.portal.definitions && ns.portal.definitions.QUERY.TYPE_NAMES) || {};
    const w = state.info ? state.info.watch : null;
    const keys = [...new Set([
      ...Object.keys(names),
      ...(w ? w.queries.map((q) => cw.typeKeyOf(q)).filter(Boolean) : []),
      ...(Array.isArray(scope) ? scope : [])
    ])];
    const chosen = new Set(Array.isArray(scope) ? scope : []);
    if (els.newCasesSel.value !== 'some' || Array.isArray(scope)) els.newCasesSel.value = Array.isArray(scope) ? 'some' : scope;
    els.newCasesTypeList.replaceChildren(...keys.map((key) => {
      const label = document.createElement('label');
      label.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = key;
      box.checked = chosen.has(key);
      box.addEventListener('change', () => saveNewCases());
      const text = document.createElement('span');
      text.textContent = typeName(key);
      label.append(box, text);
      return label;
    }));
    show(els.newCasesTypes, els.newCasesSel.value === 'some');
  }

  // “Yalnızca seçilen” with no kind ticked is saved as off until one is ticked. Changes are saved one
  // after another (not dropped while another button works), each as the controls showed it when it was made.
  let newCasesChain = Promise.resolve();
  /** A choice of this page, saved in turn; its control is made anew, as it compares with what it was made with. */
  function saveChoice(change) {
    newCasesChain = newCasesChain.then(async () => {
      await savePrefs(change);
      await renderPrefs({ kinds: false });
      await refresh(true);
    }).catch((err) => showError((err && err.message) || String(err)));
    return newCasesChain;
  }
  function saveNewCases() {
    const mode = els.newCasesSel.value;
    const keys = [...els.newCasesTypeList.querySelectorAll('input:checked')].map((b) => b.value);
    newCasesChain = newCasesChain.then(async () => {
      const scope = cw.cleanScope(mode === 'all' ? 'all' : mode === 'some' ? keys : 'off');
      show(els.newCasesTypes, mode === 'some');
      await savePrefs({ newCases: scope });
      await refresh(true);
    }).catch((err) => showError((err && err.message) || String(err)));
    return newCasesChain;
  }

  els.newCasesSel.addEventListener('change', () => saveNewCases());

  els.remindChk.addEventListener('change', () => saveChoice({ remind: els.remindChk.checked }));
  els.desktopChk.addEventListener('change', () => run(null, async () => {
    if (els.desktopChk.checked) {
      // Asked from Chrome with this click; the choice is kept only when it is allowed.
      const granted = await chrome.permissions.request({ permissions: ['notifications'] }).catch(() => false);
      if (!granted) {
        els.desktopChk.checked = false;
        throw new Error('Chrome bildirim izni verilmediği için masaüstü bildirimi açılamadı.');
      }
      await savePrefs({ desktop: true });
    } else {
      await savePrefs({ desktop: false });
      // The permission is let go only when the reminders do not use it either.
      const remKey = STORAGE_KEYS.REMINDER_PREFS;
      const got = await chrome.storage.local.get(remKey).catch(() => ({}));
      const remindersUse = Boolean(got && got[remKey] && got[remKey].desktop);
      if (!remindersUse) await chrome.permissions.remove({ permissions: ['notifications'] }).catch(() => false);
    }
    await renderPrefs();
  }));

  // ---------- Buttons ----------

  const beforeLongRun = () => ns.pageRefreshUi.beforeLongRun(pageNotice()).catch(() => false);

  els.nowBtn.addEventListener('click', () => run(els.nowBtn, async () => {
    if (!(await beforeLongRun())) return;
    const resp = await send({ type: MSG.WATCH_CHECK_NOW }, 'Denetim başlatılamadı.');
    showNotice(resp.queued ? resp.queued.text : 'Denetim UYAP sekmesinde başladı. Sonuç bu sayfada ve işlem kaydında görülür.');
  }));
  els.newBtn.addEventListener('click', () => run(els.newBtn, async () => {
    if (!(await beforeLongRun())) return;
    const resp = await send({ type: MSG.WATCH_DOWNLOAD_NEW }, 'Yeni evraklar indirilemedi.');
    showNotice(resp.queued ? resp.queued.text : resp.told || `${fmt(resp.cases)} davanın yeni evrakları dava kuyruğuyla iniyor; ilerleme “Birden çok dava indir” sayfasında görülür.`);
  }));
  els.remindBtn.addEventListener('click', () => run(els.remindBtn, async () => {
    const resp = await send({ type: MSG.WATCH_REMIND }, 'Takip süreleri denetlenemedi.');
    const desk = resp.desktop ? (resp.desktop.shown ? ' Masaüstü bildirimi gösterildi.' : ` Masaüstü bildirimi gösterilemedi: ${resp.desktop.reason || 'bilinmeyen neden'}`) : '';
    showNotice(resp.due || resp.listDue
      ? `${[resp.due ? `Takip süresi dolan ${fmt(resp.due)} dava` : '', resp.listDue ? 'yenileme süresi dolan dava listesi' : ''].filter(Boolean).join(' ve ')} var. Eklenti simgesinde ve eklenti penceresinde hatırlatıldı; denetim UYAP Vatandaş Portal’a kendiniz giriş yaptığınızda sorulur.${desk}`.replace(/^./, (x) => x.toLocaleUpperCase('tr-TR'))
      : 'Takip süresi dolan dava ve yenileme süresi dolan dava listesi yok.');
  }));
  els.stopBtn.addEventListener('click', () => run(els.stopBtn, async () => {
    const run0 = state.info && state.info.run;
    if (!(await ns.workUi.confirmStop(ns.workOrder.fromWatch(run0) || { kind: 'list', progress: {} }))) return;
    // The check may have ended while the question was open: there is nothing to stop then
    const now = await chrome.runtime.sendMessage({ type: MSG.GET_WATCH }).catch(() => null);
    if (now && now.ok && !now.run) return;
    // The one that was shown: a reading of the list may have begun meanwhile
    const goOn = now && now.ok ? [now.run.id, now.run.before && now.run.before.id] : [];
    if (run0 && goOn.length && !goOn.includes(run0.id)) return;
    await act({ type: 'stop', ...(run0 ? { id: run0.id } : {}) }, 'Denetim durdurulamadı.');
  }));
  els.listFetchBtn.addEventListener('click', () => run(els.listFetchBtn, async () => {
    if (!(await beforeLongRun())) return;
    const resp = await send({ type: MSG.WATCH_CHECK_NOW, list: 'only' }, 'Dava listesi alınamadı.');
    showNotice(resp.queued ? resp.queued.text : 'Dava listesi UYAP sekmesinde alınıyor; her yargı türü için bir sorgu yapılır. Bu sırada o sekmede işlem yapılmamalıdır.');
  }));
  els.listSeenBtn.addEventListener('click', () => run(els.listSeenBtn, () => listAct({ type: 'seen' }, 'Kaydedilemedi.')));
  els.listOnChk.addEventListener('change', () => run(null, () => listAct({ type: 'choices', on: els.listOnChk.checked }, 'Kaydedilemedi.')));
  const redrawRows = () => renderListRows((state.info && state.info.caseRows) || { byType: {} });
  els.listStatusSel.addEventListener('change', redrawRows);
  els.listKindSel.addEventListener('change', redrawRows);
  els.listSearch.addEventListener('input', redrawRows);
  els.listAllChk.addEventListener('change', () => {
    for (const r of state.shownRows || []) {
      if (!r.watched && !r.query) continue;
      if (els.listAllChk.checked) listPicked.add(r.h);
      else listPicked.delete(r.h);
    }
    redrawRows();
  });
  sortByHeadings(els.listTable, listView, redrawRows);
  els.listWatchBtn.addEventListener('click', () => run(els.listWatchBtn, watchPicked));
  els.listUnwatchBtn.addEventListener('click', () => run(els.listUnwatchBtn, unwatchPicked));
  els.listHideBtn.addEventListener('click', () => run(els.listHideBtn, hidePicked));
  els.listSaveBtn.addEventListener('click', () => run(els.listSaveBtn, saveList).then(renderListSave));
  els.listFormats.addEventListener('change', () => {
    renderListSave();
    const chosen = listFormats();
    if (chosen.length) newCasesChain = newCasesChain.then(() => savePrefs({ listFiles: chosen })).catch((err) => showError((err && err.message) || String(err)));
  });
  els.listForgetBtn.addEventListener('click', () => run(els.listForgetBtn, async () => {
    await listAct({ type: 'forgetRows' }, 'Saklanan liste silinemedi.');
    showNotice('Saklanan dava listesi silindi. Yeni ve kapanan davaların bildirilmesi için gereken özetler ve sayılar durur; liste yeniden alındığında satırlar yeniden görünür.');
  }));
  const tellWhere = () => ns.saveFiles.whereText().then((text) => { els.listWhere.textContent = text; }).catch(() => {});
  tellWhere();
  // Dosya gizliliği is a page of the menu: it opens in this Kâtip tab.
  els.hiddenPageBtn.addEventListener('click', () => location.assign(chrome.runtime.getURL('src/hidden/hidden.html')));
  els.removedSeenBtn.addEventListener('click', () => run(els.removedSeenBtn, () => send({ type: MSG.WATCH_REMOVED_SEEN }, 'Kaydedilemedi.')));
  els.listKeepSel.addEventListener('change', () => run(null, async () => {
    await listAct({ type: 'choices', keep: els.listKeepSel.value }, 'Kaydedilemedi.');
    showNotice('Seçim kaydedildi; sayılar ve tablo bu seçime göre gösterilir, yeni davalar bu seçime göre bildirilir.', false);
  }));
  els.clearBtn.addEventListener('click', () => show(els.clearAsk, true));
  els.clearNoBtn.addEventListener('click', () => show(els.clearAsk, false));
  els.clearYesBtn.addEventListener('click', () => run(els.clearYesBtn, async () => {
    show(els.clearAsk, false);
    await act({ type: 'clear' }, 'Takip listesi kaldırılamadı.');
  }));
  els.logBtn.addEventListener('click', () => chrome.tabs.create({ url: chrome.runtime.getURL('src/log/log.html') }));

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[STORAGE_KEYS.SETTINGS]) tellWhere();
    if ((area === 'local' && (changes[cw.LIST_KEY] || changes[cw.CASE_LIST_KEY])) || (area === 'session' && (changes[cw.RUN_KEY] || changes[cw.CASE_ROWS_KEY] || changes.katip_takipten_cikanlar || changes.katip_gizleme_isi))) refresh();
    // A check ended in the UYAP tab: what it found is told here too.
    const done = area === 'session' && changes[cw.RESULT_KEY] && changes[cw.RESULT_KEY].newValue;
    if (done && done.text) showNotice(`Denetim bitti (${timeOf(done.at)}): ${done.text}`);
  });

  renderPrefs().then(() => refresh(true)).catch((err) => showError((err && err.message) || String(err)));
  setInterval(refresh, 5000);
})();
