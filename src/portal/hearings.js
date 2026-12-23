/**
 * Duruşma Sorgulama: the page is opened from the left menu, a date range is put in its form, the
 * query is sent with its own button and the hearings it lists are read. One query covers at most
 * HEARING_LIMITS.MAX_DAYS days; longer periods are asked by the caller one piece after another.
 *
 * Only what the user could do on the page by hand is done: the menu link, the two date fields and
 * the query button. Information windows that come up are closed with their "Kapat" button, a case
 * window left open with its own close button.
 */
(function initPortalHearings(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { CASE_LIST, HEARINGS, HEARING_LIMITS, MENU, TABLE } = portal.definitions || require('./definitions.js');
  const { sleep, normTr, lineText, isElementVisible } = portal.dom || require('./dom.js');
  const { isPageLoading, createIndicatorWatch } = portal.loading || require('./loading.js');
  const { findOpenCaseModal } = portal.caseWindow || require('./case-window.js');
  const compat = portal.compat || require('./compat.js');
  const { dismissButtonOf, findInfoModal, isSessionEndedPage } = portal.pageState || require('./page-state.js');
  const bridge = portal.bridge || require('./bridge.js');
  const { isMenuShown } = portal.query || require('./query.js');
  const { listTotal, listNextPage, listPreviousPage, listInfoText } = portal.caseList || require('./case-list.js');
  const { COLUMN, COLUMNS } = HEARINGS;

  function hearingError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  /** The page shown is Duruşma Sorgulama. */
  function isHearingPage(doc = document) {
    return Boolean(doc.querySelector(HEARINGS.MARK));
  }

  function formReady(doc) {
    const button = doc.getElementById(HEARINGS.BUTTON_ID);
    return isHearingPage(doc) && Boolean(doc.getElementById(HEARINGS.FROM_ID) && doc.getElementById(HEARINGS.TO_ID)) &&
      Boolean(button && isElementVisible(button));
  }

  /** "2027-01-15" → "15.01.2027", the form's own way of writing a day. */
  function formDate(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  }

  /** Number of days the page says are chosen ("Toplam 30 Gün Seçilidir."), else null. */
  function chosenDays(doc = document) {
    const m = lineText(doc.getElementById(HEARINGS.DAYS_ID)).match(HEARINGS.DAYS_TEXT);
    return m ? Number.parseInt(m[1], 10) : null;
  }

  /**
   * A hearing from its cells (in the order of COLUMNS): { unit, no, type, date: { y, mo, d, h, mi },
   * when (as written), action, result, extra }, or null when the row is not one.
   */
  function hearingFromCells(cells) {
    const get = (name) => String((cells && cells[COLUMNS.indexOf(name)]) || '').replace(/\s+/g, ' ').trim();
    const when = get(COLUMN.DATE);
    const m = HEARINGS.DATE_TEXT.exec(when);
    const unit = get(COLUMN.UNIT);
    const no = get(COLUMN.NO);
    if (!m || !(unit || no)) return null;
    const n = (i) => Number.parseInt(m[i] || '0', 10);
    return {
      unit,
      no,
      type: get(COLUMN.TYPE),
      date: { y: n(3), mo: n(2), d: n(1), h: n(4), mi: n(5) },
      when,
      action: get(COLUMN.ACTION),
      result: get(COLUMN.RESULT),
      extra: get(COLUMN.EXTRA)
    };
  }

  /**
   * The hearing of one row of the list, by an element inside the row (the last cell, where Kâtip's
   * addition sits): as hearingFromCells gives it, or null.
   */
  function hearingOfRow(el, doc = document) {
    const tr = el && typeof el.closest === 'function' ? el.closest('tr') : null;
    const table = tr && typeof tr.closest === 'function' ? tr.closest('table') : null;
    if (!table || table.id !== CASE_LIST.TABLE_ID || !isHearingPage(doc) || tr.querySelector(CASE_LIST.EMPTY_CELL)) return null;
    const headers = Array.from(table.querySelectorAll(CASE_LIST.HEADER_CELLS)).map((th) => normTr(th.textContent));
    const tds = Array.from(tr.children).map((td) => td.textContent);
    return hearingFromCells(COLUMNS.map((c) => (headers.indexOf(c) >= 0 ? tds[headers.indexOf(c)] : '')));
  }

  /** Rows of the list now drawn, as hearingFromCells gives them; null when there is no list. */
  function readDrawnHearings(doc = document) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (!table || !isHearingPage(doc)) return null;
    const headers = Array.from(table.querySelectorAll(CASE_LIST.HEADER_CELLS)).map((th) => normTr(th.textContent));
    const out = [];
    for (const tr of table.querySelectorAll(CASE_LIST.ROWS)) {
      if (tr.querySelector(CASE_LIST.EMPTY_CELL)) continue;
      const tds = Array.from(tr.children).map((td) => td.textContent);
      const row = hearingFromCells(COLUMNS.map((c) => (headers.indexOf(c) >= 0 ? tds[headers.indexOf(c)] : '')));
      if (row) out.push(row);
    }
    return out;
  }

  /** Whether the list's columns are the known ones (told through compat.js when they are not). */
  function columnsKnown(doc) {
    if (compat.missingParts('hearingQuery', doc).includes('columns')) {
      compat.report('hearingQuery', 'columns');
      return false;
    }
    return true;
  }

  /** Page by page, when the table's own data cannot be read; the first page is shown again after. */
  async function walkHearings(doc, signal) {
    const turn = async (link) => {
      const before = listInfoText(doc);
      await bridge.nativeClick(link);
      const end = Date.now() + CASE_LIST.PAGE_WAIT_MS;
      while (Date.now() < end && listInfoText(doc) === before) await sleep(150, signal);
      return listInfoText(doc) !== before;
    };
    const toFirst = async () => {
      for (let i = 0; i < 400; i += 1) {
        const prev = listPreviousPage(doc);
        if (!prev || !(await turn(prev))) return;
      }
    };
    await toFirst();
    const rows = [];
    for (let i = 0; i < 400; i += 1) {
      rows.push(...(readDrawnHearings(doc) || []));
      const next = listNextPage(doc);
      if (!next || !(await turn(next))) break;
    }
    await toFirst();
    return rows;
  }

  /** Every hearing of the list on screen: { rows, total } (total: what the page says, -1 if unknown). */
  async function readHearings(doc = document, signal = null) {
    const total = listTotal(doc);
    let rows = [];
    const held = await bridge.readTable(CASE_LIST.TABLE_ID, COLUMNS, TABLE.DATA_WAIT_MS);
    if (held) rows = held.rows.map((cells) => hearingFromCells(cells)).filter(Boolean);
    // Without the table's own data, or with fewer rows than the page says it has: page by page.
    if (!held || (total > 0 && rows.length < total)) rows = await walkHearings(doc, signal);
    return { rows, total };
  }

  /**
   * Leads the page to Duruşma Sorgulama, through the left menu, closing what covers it.
   * hooks: { onStep(text) }.
   */
  async function openHearingPage({ doc = document, signal = null, hooks = {}, timeoutMs = HEARINGS.OPEN_WAIT_MS * 2 } = {}) {
    const wait = (ms) => sleep(ms, signal);
    const step = (text) => { if (typeof hooks.onStep === 'function') hooks.onStep(text); };
    const indicatorLeftOver = createIndicatorWatch(doc, { pendingRequests: bridge.pendingRequests });
    const deadline = Date.now() + timeoutMs;
    let clicks = 0;
    let closes = 0;
    const waitFor = async (predicate, ms) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (predicate()) return true;
        await wait(250);
      }
      return predicate();
    };
    while (true) {
      if (Date.now() > deadline) {
        if (isHearingPage(doc)) compat.missingParts('hearingQuery', doc).forEach((part) => compat.report('hearingQuery', part));
        throw hearingError('HEARING_PAGE', 'UYAP’ta “Duruşma Sorgulama” sayfası açılamadı.');
      }
      if (isSessionEndedPage(doc)) throw hearingError('SESSION_EXPIRED', 'UYAP giriş ya da hata sayfası açık; oturum sona ermiş olabilir.');
      const info = findInfoModal(doc);
      if (info) {
        if ((closes += 1) > 10) throw hearingError('HEARING_PAGE', 'UYAP’taki bilgilendirme penceresi kapatılamadı.');
        step('Bilgilendirme penceresi kapatılıyor');
        await bridge.nativeClick(info.button);
        await waitFor(() => !isElementVisible(info.modal), 5000);
        continue;
      }
      const caseModal = findOpenCaseModal(doc);
      if (caseModal) {
        const btn = dismissButtonOf(caseModal);
        if (!btn || (closes += 1) > 10) throw hearingError('HEARING_PAGE', 'Açık olan dava dosyası penceresi kapatılamadı.');
        step('Açık dava dosyası penceresi kapatılıyor');
        await bridge.nativeClick(btn);
        await waitFor(() => !isElementVisible(caseModal), 5000);
        continue;
      }
      if (isPageLoading(doc, await indicatorLeftOver())) {
        await wait(300);
        continue;
      }
      if (formReady(doc)) return;
      if (isMenuShown(doc)) {
        if (clicks >= 6) throw hearingError('HEARING_PAGE', 'UYAP’ta “Duruşma Sorgulama” sayfası açılamadı.');
        const target = doc.getElementById(MENU.LINK_IDS.DURUSMA);
        const parent = doc.getElementById(MENU.LINK_IDS.PARENT);
        if (!target) {
          compat.report('menu', 'durusma');
          throw hearingError('HEARING_PAGE', 'Sol menüde “Duruşma Sorgulama” bağlantısı bulunamadı. Portal değişmiş olabilir.');
        }
        clicks += 1;
        if (!isElementVisible(target) && parent && isElementVisible(parent)) {
          await bridge.nativeClick(parent);
          await waitFor(() => isElementVisible(target), 5000);
          continue;
        }
        step('“Duruşma Sorgulama” açılıyor');
        await bridge.nativeClick(target);
        await waitFor(() => formReady(doc) || Boolean(findInfoModal(doc)), HEARINGS.OPEN_WAIT_MS);
        continue;
      }
      await wait(300);
    }
  }

  /** Puts a day into a date field, through the page's own events; true when the field holds it. */
  async function putDate(doc, id, value) {
    const el = doc.getElementById(id);
    if (!el) return false;
    if (el.value !== value) await bridge.setField(id, value, doc);
    return el.value === value;
  }

  /**
   * One query of the page: the days from … to (inclusive, "YYYY-MM-DD", at most MAX_DAYS of them)
   * are put in the form, the query is sent and its list read. The page must show Duruşma Sorgulama
   * (openHearingPage). Returns { rows, total, days }.
   */
  async function queryHearings({ doc = document, from, to, signal = null } = {}) {
    const wait = (ms) => sleep(ms, signal);
    const fromText = formDate(from);
    const toText = formDate(to);
    const span = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
    if (!fromText || !toText || !(span >= 1) || span > HEARING_LIMITS.MAX_DAYS) {
      throw hearingError('HEARING_RANGE', 'Duruşma sorgusunun tarih aralığı geçersiz.');
    }
    if (!formReady(doc)) throw hearingError('HEARING_PAGE', 'UYAP’ta “Duruşma Sorgulama” sayfası açık değil.');
    // The range picker may move one end when the other is changed: both are put until they hold.
    let held = false;
    for (let round = 0; round < 3 && !held; round += 1) {
      await putDate(doc, HEARINGS.FROM_ID, fromText);
      await wait(150);
      await putDate(doc, HEARINGS.TO_ID, toText);
      await wait(250);
      held = doc.getElementById(HEARINGS.FROM_ID).value === fromText && doc.getElementById(HEARINGS.TO_ID).value === toText;
    }
    if (!held) throw hearingError('HEARING_FORM', 'Duruşma Sorgulama sayfasında tarih aralığı yazılamadı.');
    const days = chosenDays(doc);
    if (days != null && days > HEARING_LIMITS.MAX_DAYS) {
      throw hearingError('HEARING_FORM', `Duruşma Sorgulama sayfası ${days} gün seçildiğini gösteriyor; bir sorgu en çok ${HEARING_LIMITS.MAX_DAYS} gün olabilir.`);
    }
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (table) for (const tr of table.querySelectorAll(CASE_LIST.ROWS)) tr.setAttribute(HEARINGS.OLD_ROW_ATTR, '1');
    const button = doc.getElementById(HEARINGS.BUTTON_ID);
    if (!button) {
      compat.report('hearingQuery', 'button');
      throw hearingError('HEARING_FORM', 'Duruşma Sorgulama sayfasında sorgu düğmesi bulunamadı.');
    }
    const indicatorLeftOver = createIndicatorWatch(doc, { pendingRequests: bridge.pendingRequests });
    await bridge.nativeClick(button);
    const start = Date.now();
    let quietSince = 0;
    let messages = 0;
    let kept = false; // the rows are those shown before the query
    while (true) {
      if (isSessionEndedPage(doc)) throw hearingError('SESSION_EXPIRED', 'UYAP giriş ya da hata sayfası açıldı; oturum sona ermiş olabilir.');
      const info = findInfoModal(doc);
      if (info) {
        // A message of the page about the query (written to the log by the caller).
        const text = lineText(info.modal).slice(0, 300);
        await bridge.nativeClick(info.button);
        await wait(400);
        messages += 1;
        if (messages > 10 || (!isPageLoading(doc, true) && !newRows(doc))) throw hearingError('HEARING_MESSAGE', `UYAP sorguya bir iletiyle yanıt verdi: “${text}”`);
        continue;
      }
      const busy = isPageLoading(doc, await indicatorLeftOver());
      if (!busy && newRows(doc)) break;
      if (busy) quietSince = 0;
      else if (!quietSince) quietSince = Date.now();
      // The list may come back with the very rows it had (the page kept them): taken as done once
      // the page has been quiet for a while.
      if (quietSince && Date.now() - quietSince > HEARINGS.QUIET_MS && Date.now() - start > HEARINGS.QUIET_MS) {
        kept = true;
        break;
      }
      if (Date.now() - start > HEARINGS.QUERY_WAIT_MS) throw hearingError('HEARING_TIMEOUT', 'Duruşma sorgusu UYAP’tan yanıt almadı.');
      await wait(200);
    }
    await wait(300);
    if (!columnsKnown(doc)) throw hearingError('HEARING_COLUMNS', 'Duruşma listesinin sütunları tanınmadı. Portal değişmiş olabilir.');
    const { rows, total } = await readHearings(doc, signal);
    // Of another period, they are what an earlier query brought: this one was not answered
    const dayText = (d) => `${d.y}-${String(d.mo).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
    if (kept && rows.some((r) => r.date && (dayText(r.date) < from || dayText(r.date) > to))) {
      throw hearingError('HEARING_TIMEOUT', 'Duruşma sorgusu UYAP’tan yanıt almadı; ekranda önceki sorgunun duruşmaları duruyor.');
    }
    return { rows, total, days, limitReached: rows.length >= CASE_LIST.LIMIT };
  }

  /** The list was drawn again since the query was sent (a row without the mark is there). */
  function newRows(doc) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (!table) return false;
    return Array.from(table.querySelectorAll(CASE_LIST.ROWS)).some((tr) => !tr.hasAttribute(HEARINGS.OLD_ROW_ATTR));
  }

  const exported = {
    isHearingPage,
    formDate,
    chosenDays,
    hearingFromCells,
    readDrawnHearings,
    hearingOfRow,
    readHearings,
    openHearingPage,
    queryHearings,
    MAX_DAYS: HEARING_LIMITS.MAX_DAYS
  };

  portal.hearings = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
