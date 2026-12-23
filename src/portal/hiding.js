/**
 * Hiding cases on the portal (UYAP İşlemlerim › Dosya Gizleme, Dosya Gizliliği Kaldırma; seen on
 * 2026-12-17): the rows of the two lists, the row of one case, and the portal's own question.
 *
 * The extension presses "Dosyayı Gizle" (or ticks the box of a hidden case and presses "Seçili
 * Dosyaları Göster"), shows the portal's question on its own page and answers it with "Onayla" only
 * when the user agreed to that very question there; a question that reads otherwise is answered with
 * "İptal". The list of hidden cases is read from the
 * page, which shows the court, the number, the kind and the opening date; the name of the person the
 * portal sends with it is not shown there and is not read.
 */
(function initPortalHiding(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { HIDING, CASE_LIST } = portal.definitions || require('./definitions.js');
  const { sleep, normTr, isElementVisible } = portal.dom || require('./dom.js');
  const { isPortalBusy } = portal.loading || require('./loading.js');
  const bridge = portal.bridge || require('./bridge.js');
  const { listNextPage, listPreviousPage, listInfoText } = portal.caseList || require('./case-list.js');

  const cleanNo = (v) => String(v || '').replace(/\s+/g, '');
  const sameNo = (a, b) => cleanNo(a) !== '' && cleanNo(a) === cleanNo(b);
  const sameName = (a, b) => normTr(a) !== '' && normTr(a) === normTr(b);
  const cleanDate = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  /*
   * The day of an opening date, whatever way a list writes it (seen on the portal, 2026-12-19: the lists
   * of Dosya Sorgulama and Dosya Gizleme “19.12.2026 10:00:00”, the hidden cases “19/12/2026 10:00”):
   * a case is matched by its day, so that one written another way is not taken for one not listed.
   */
  const dayOf = (v) => {
    const m = cleanDate(v).match(/(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : cleanDate(v);
  };
  const cellText = (td) => String((td && td.textContent) || '').replace(/\s+/g, ' ').trim();

  /** The rows of the list on screen (not the line of an empty list), with a reader of their cells by header. */
  function drawn(doc) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (!table) return null;
    const heads = Array.from(table.querySelectorAll(CASE_LIST.HEADER_CELLS)).map((th) => normTr(th.textContent));
    const rows = Array.from(table.querySelectorAll(CASE_LIST.ROWS)).filter((tr) => !tr.querySelector(CASE_LIST.EMPTY_CELL));
    return rows.map((tr) => {
      const tds = Array.from(tr.children);
      return { tr, cell: (name) => (heads.indexOf(name) < 0 ? '' : cellText(tds[heads.indexOf(name)])) };
    });
  }

  /** The list of Dosya Gizliliği Kaldırma is drawn: a row, or the line of an empty list. */
  function hiddenListShown(doc = document) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    return Boolean(table && isElementVisible(table) && table.querySelector(CASE_LIST.ROWS));
  }

  /** Rows of the list of hidden cases on this page of the table: { unit, no, type, opened, box }. */
  function hiddenRowsDrawn(doc = document) {
    const C = HIDING.HIDDEN_COLUMN;
    return (drawn(doc) || [])
      .map(({ tr, cell }) => ({ unit: cell(C.UNIT), no: cell(C.NO), type: cell(C.TYPE), opened: cell(C.OPENED), box: tr.querySelector(HIDING.HIDDEN_BOX) }))
      .filter((r) => r.no || r.unit);
  }

  /**
   * Rows of the list of Dosya Gizleme on this page of the table: { court, no, opened, button }. The list
   * has no Dosya Türü column (seen on the portal, 2026-12-19): one court's 2025/9119 Esas and 2025/9119
   * Değişik İş look alike but for their opening date.
   */
  function hideRowsDrawn(doc = document) {
    const C = CASE_LIST.COLUMN;
    return (drawn(doc) || []).map(({ tr, cell }) => ({
      court: cell(C.COURT),
      no: cell(C.NO),
      opened: cell(C.OPENED),
      button: Array.from(tr.querySelectorAll(HIDING.HIDE_BUTTON)).find((b) => normTr(b.textContent) === HIDING.HIDE_BUTTON_TEXT) || null
    })).filter((r) => r.no);
  }

  // ---------- The pages of the table ----------

  async function turn(doc, link, signal) {
    const before = listInfoText(doc);
    await bridge.nativeClick(link);
    const end = Date.now() + CASE_LIST.PAGE_WAIT_MS;
    while (Date.now() < end && listInfoText(doc) === before) await sleep(150, signal);
    return listInfoText(doc) !== before;
  }

  // A page that did not come is no end of the list: what was read so far is not all of it
  const pageError = () => new Error('Listenin bütün sayfaları okunamadı; portal sayfayı zamanında göstermedi.');

  async function toFirstPage(doc, signal) {
    for (let i = 0; i < 400; i += 1) {
      const prev = listPreviousPage(doc);
      if (!prev) return;
      if (!(await turn(doc, prev, signal))) throw pageError();
    }
  }

  /** Calls visit on every page of the table from the first until it gives something; that, or null. */
  async function eachPage(doc, visit, signal) {
    await toFirstPage(doc, signal);
    for (let i = 0; i < 400; i += 1) {
      const got = await visit();
      if (got) return got;
      const next = listNextPage(doc);
      if (!next) return null;
      if (!(await turn(doc, next, signal))) throw pageError();
    }
    return null;
  }

  /**
   * Every hidden case the portal lists: { unit, no, type, opened } (the first page is shown again after).
   * The portal may list one case in two rows that differ only in the opening date (seen on the portal,
   * 2026-12-18: the same box id): both are kept; only a row read twice (the same page) is left out.
   */
  async function readHiddenRows(signal = null, doc = document) {
    const rows = [];
    const seen = new Set();
    await eachPage(doc, () => {
      for (const r of hiddenRowsDrawn(doc)) {
        const key = `${normTr(r.unit)}|${cleanNo(r.no)}|${normTr(r.type)}|${cleanDate(r.opened)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({ unit: r.unit, no: r.no, type: r.type, opened: r.opened });
      }
      return null;
    }, signal);
    await toFirstPage(doc, signal);
    return rows;
  }

  /**
   * The row of a hidden case ({ no, unit, type, opened }; the unit, the type and the opening date may be
   * unknown), on whichever page it is; or null. An esas no alone does not tell a case.
   */
  function findHiddenRow(target, signal = null, doc = document) {
    return eachPage(doc, () => hiddenRowsDrawn(doc).find((r) => sameNo(r.no, target.no) && (!target.unit || sameName(r.unit, target.unit))
      && (!target.type || sameName(r.type, target.type))
      && (!target.opened || dayOf(r.opened) === dayOf(target.opened))) || null, signal);
  }

  const fitsHide = (target) => (r) => sameNo(r.no, target.no) && sameName(r.court, target.court)
    && (!target.opened || dayOf(r.opened) === dayOf(target.opened));

  /** How many rows of the list fit the case, with a button or without. */
  async function countHideRows(target, signal, doc) {
    let count = 0;
    await eachPage(doc, () => {
      count += hideRowsDrawn(doc).filter(fitsHide(target)).length;
      return null;
    }, signal);
    return count;
  }

  /**
   * The row of a case in the list of Dosya Gizleme ({ no, court, opened }; the opening date may be
   * unknown), on whichever page it is; or null. The list does not show the case's type: when more than
   * one row fits, which of them is the case cannot be told and { ambiguous: true, count } is given —
   * nothing is pressed then.
   */
  async function findHideRow(target, signal = null, doc = document) {
    const count = await countHideRows(target, signal, doc);
    if (count > 1) return { ambiguous: true, count };
    if (!count) return null;
    return eachPage(doc, () => hideRowsDrawn(doc).find((r) => r.button && fitsHide(target)(r)) || null, signal);
  }


  // ---------- The portal's question ----------

  function portalQuestion(doc = document) {
    const el = doc.querySelector(HIDING.CONFIRM);
    return el && isElementVisible(el) ? el : null;
  }

  const questionText = (q) => {
    const body = q && (q.querySelector(HIDING.CONFIRM_TEXT) || q);
    return String((body && body.textContent) || '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  };

  /** After the portal's button was pressed: the text of its question once it is shown, or '' when none came. */
  async function waitForQuestion(signal = null, doc = document) {
    const end = Date.now() + HIDING.CONFIRM_SHOW_MS;
    while (!portalQuestion(doc)) {
      if (Date.now() > end) return '';
      await sleep(200, signal);
    }
    await sleep(300, signal);
    return questionText(portalQuestion(doc));
  }

  /**
   * Answers the portal's question: how 'confirm' (“Onayla”) or 'cancel' (“İptal”). The button is
   * pressed only when it has that text; true when it was pressed and the question went away. With
   * `expected` the question must still read so: 'other' when it does not, and nothing is pressed.
   */
  async function answerQuestion(how, signal = null, doc = document, expected = null) {
    const q = portalQuestion(doc);
    if (expected !== null && q && questionText(q) !== expected) return 'other';
    const btn = q && q.querySelector(HIDING.CONFIRM_BUTTON[how]);
    if (!btn || normTr(btn.textContent) !== HIDING.CONFIRM_BUTTON_TEXT[how]) return false;
    await bridge.nativeClick(btn);
    const gone = await waitUntil(() => !portalQuestion(doc), HIDING.CONFIRM_SHOW_MS, signal);
    await sleep(300, signal);
    return gone;
  }

  /** Waits until test() holds or the time is over; its last answer. */
  async function waitUntil(test, ms, signal = null) {
    const end = Date.now() + ms;
    for (;;) {
      if (await test()) return true;
      if (Date.now() > end) return false;
      await sleep(500, signal);
    }
  }

  /** The list of Dosya Gizliliği Kaldırma has come (rows or an empty list) and the page is not busy. */
  function waitHiddenList(signal = null, doc = document) {
    return waitUntil(() => hiddenListShown(doc) && !isPortalBusy(doc), HIDING.LIST_WAIT_MS, signal);
  }

  /**
   * Whether a case is not in the list on screen, told by the list itself: while the portal draws it anew
   * there is no row either. The list has to be there without the case at two looks; a page with no list
   * at all (nothing left to show) has to stay so for a while, and to be no page of an ended session.
   */
  function waitGone(listed, signal, doc) {
    let looks = 0;
    return waitUntil(async () => {
      const shown = hiddenListShown(doc);
      // (or one whose query failed)
      const state = portal.pageState;
      if (isPortalBusy(doc) || (!shown && state && (state.isSessionEndedPage(doc) || state.recentFailedRequests(HIDING.AFTER_ANSWER_MS).length))) {
        looks = 0;
        return false;
      }
      let there = true;
      try {
        there = shown ? await listed() : false;
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
      }
      looks = there ? 0 : looks + (shown ? 5 : 1);
      return looks >= 10;
    }, HIDING.AFTER_ANSWER_MS, signal);
  }

  /** After the user's answer: the case left the list of Dosya Gizleme (it was hidden). */
  function waitHidden(target, signal = null, doc = document) {
    return waitGone(async () => (await countHideRows(target, signal, doc)) > 0, signal, doc);
  }

  /** After the user's answer: the case left the list of hidden cases (it is shown again). */
  function waitShown(target, signal = null, doc = document) {
    return waitGone(async () => Boolean(await findHiddenRow(target, signal, doc)), signal, doc);
  }

  /** Every box of the list is off, on whichever page it was ticked (by the user, or for a case not confirmed). */
  async function clearTicks(signal = null, doc = document) {
    await eachPage(doc, async () => {
      for (const r of hiddenRowsDrawn(doc)) if (r.box && r.box.checked) await bridge.nativeClick(r.box);
      return null;
    }, signal);
  }

  /** Only this row of the hidden cases is ticked (boxes ticked on this page before are left out); true when it is. */
  async function tickOnly(row, doc = document) {
    for (const r of hiddenRowsDrawn(doc)) if (r.box && r.box !== row.box && r.box.checked) await bridge.nativeClick(r.box);
    if (row.box && !row.box.checked) await bridge.nativeClick(row.box);
    return Boolean(row.box && row.box.checked);
  }

  /** “Seçili Dosyaları Göster”: the portal asks its question for the ticked cases. */
  async function pressShowHidden(doc = document) {
    const btn = doc.getElementById(HIDING.HIDDEN_BUTTON_ID);
    if (!btn) return false;
    await bridge.nativeClick(btn);
    return true;
  }

  /**
   * A hidden case of the list is matched to a case by its number, court and type: { unit, no, type }
   * against { no, court, type }. The court of the list is the name the portal shows (birimAdi). An esas
   * no alone does not tell a case; the type is compared when both sides have it.
   */
  function rowMatches(row, c) {
    return Boolean(row && c && sameNo(row.no, c.no) && sameName(row.unit, c.court) && (!row.type || !c.type || sameName(row.type, c.type)));
  }

  const exported = {
    hiddenListShown,
    hiddenRowsDrawn,
    hideRowsDrawn,
    readHiddenRows,
    findHiddenRow,
    findHideRow,
    waitHiddenList,
    waitHidden,
    waitShown,
    clearTicks,
    tickOnly,
    pressShowHidden,
    portalQuestion,
    waitForQuestion,
    answerQuestion,
    waitUntil,
    rowMatches,
    sameNo,
    sameName
  };

  portal.hiding = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
