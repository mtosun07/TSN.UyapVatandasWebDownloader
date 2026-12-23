/**
 * The result list of a query: a DataTables table, which may be paged. The list request carries no
 * page number: the page's table holds every record the portal sent ("Her sayfada en fazla 1000
 * kayıt"), and a pager of the portal's own is for longer lists. The list holds open and closed
 * cases together (seen on 2026-12-13).
 */
(function initPortalCaseList(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { CASE_LIST, PAGE_NUMBER_ATTR, TABLE } = portal.definitions || require('./definitions.js');
  const { sleep, normTr, lineText, isElementVisible } = portal.dom || require('./dom.js');
  const compat = portal.compat || require('./compat.js');
  const bridge = portal.bridge || require('./bridge.js');
  const { isDosyaQueryPage, isDanistayQueryPage } = portal.query || require('./query.js');
  const { COLUMN, COLUMNS } = CASE_LIST;
  const LIST_LIMIT = CASE_LIST.LIMIT;

  /**
   * Title of the case window a row of the result list opens, from the row's cells by their headers;
   * '' when the columns are not recognised.
   */
  function caseTitleFromRow(headers, cells) {
    const idx = {};
    headers.forEach((h, i) => {
      const k = normTr(h);
      if (!(k in idx)) idx[k] = i;
    });
    const cell = (name) => (idx[name] === undefined ? '' : String(cells[idx[name]] || '').replace(/\s+/g, ' ').trim());
    const esas = cell(COLUMN.NO);
    const mahkeme = cell(COLUMN.COURT);
    const tur = cell(COLUMN.TYPE);
    if (esas && mahkeme) return tur ? `${esas} - ${mahkeme} - ${tur}` : `${esas} - ${mahkeme}`;
    const birim = cell(COLUMN.UNIT);
    const dosyaNo = cell(COLUMN.UNIT_NO);
    if (birim && dosyaNo) return `${birim} ${dosyaNo}`;
    return '';
  }

  /** Rows of the result list now drawn: [{ title, button }] (button: “Dosya Görüntüle”). */
  function readListRows(doc) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (!table || !isElementVisible(table)) return null;
    const headers = Array.from(table.querySelectorAll(CASE_LIST.HEADER_CELLS)).map((th) => th.textContent);
    const rows = [];
    for (const tr of table.querySelectorAll(CASE_LIST.ROWS)) {
      if (tr.querySelector(CASE_LIST.EMPTY_CELL)) continue;
      const tds = Array.from(tr.children);
      if (tds.length < 2) continue;
      const title = caseTitleFromRow(headers, tds.map((td) => td.textContent));
      const button = tr.querySelector(CASE_LIST.OPEN_BUTTON);
      rows.push({ title, button });
    }
    return rows;
  }

  /** A row of the result list from its cells (in the order of COLUMNS), or null. */
  function caseFromListCells(cells) {
    const get = (name) => String((cells && cells[COLUMNS.indexOf(name)]) || '').replace(/\s+/g, ' ').trim();
    const title = caseTitleFromRow(COLUMNS, COLUMNS.map(get));
    if (!title) return null;
    return {
      title,
      role: get(COLUMN.ROLE),
      court: get(COLUMN.COURT) || get(COLUMN.UNIT),
      no: get(COLUMN.NO) || get(COLUMN.UNIT_NO),
      type: get(COLUMN.TYPE),
      opened: get(COLUMN.OPENED),
      status: get(COLUMN.STATUS)
    };
  }

  /** Rows of the list page now drawn, as caseFromListCells gives them. */
  function readDrawnListRows(doc) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (!table) return [];
    const headers = Array.from(table.querySelectorAll(CASE_LIST.HEADER_CELLS)).map((th) => normTr(th.textContent));
    const out = [];
    for (const tr of table.querySelectorAll(CASE_LIST.ROWS)) {
      if (tr.querySelector(CASE_LIST.EMPTY_CELL)) continue;
      const tds = Array.from(tr.children).map((td) => td.textContent);
      const row = caseFromListCells(COLUMNS.map((c) => (headers.indexOf(c) >= 0 ? tds[headers.indexOf(c)] : '')));
      if (row) out.push(row);
    }
    return out;
  }

  /**
   * The case of one row of the result list, by an element inside the row (its “Dosya Görüntüle”, where
   * Kâtip's addition sits): as caseFromListCells gives it — the same title the queue and the watch
   * make its digest from — or null outside the list (another table, a row without a case).
   */
  function caseOfListRow(el) {
    const tr = el && typeof el.closest === 'function' ? el.closest('tr') : null;
    const table = tr && typeof tr.closest === 'function' ? tr.closest('table') : null;
    if (!table || table.id !== CASE_LIST.TABLE_ID || tr.querySelector(CASE_LIST.EMPTY_CELL)) return null;
    const headers = Array.from(table.querySelectorAll(CASE_LIST.HEADER_CELLS)).map((th) => normTr(th.textContent));
    const tds = Array.from(tr.children).map((td) => td.textContent);
    return caseFromListCells(COLUMNS.map((c) => (headers.indexOf(c) >= 0 ? tds[headers.indexOf(c)] : '')));
  }

  /**
   * Opens a row's case window with the portal's own “Dosya Görüntüle” of that row (as the queue
   * opens a case): true when it was there to click.
   */
  function openListRow(el) {
    const btn = el && typeof el.closest === 'function' ? el.closest(CASE_LIST.ROW_OPEN_BUTTON) : null;
    if (!btn || !caseOfListRow(btn)) return false;
    btn.click();
    return true;
  }

  /** Records the list holds, from its own line ("24 Kayıttan 1 - 15 Arası Kayıtlar"); -1 if unknown. */
  function listTotal(doc) {
    const m = listInfoText(doc).match(CASE_LIST.TOTAL);
    return m ? Number.parseInt(m[1].replace(/\./g, ''), 10) : -1;
  }

  /**
   * The result list on screen: { menu, total, more } — more: the portal has further records it did
   * not send (its own pager shows pages, or the list is as long as the portal's limit) — or null.
   */
  function visibleCaseList(doc = document) {
    const danistay = isDanistayQueryPage(doc);
    if (!danistay && !isDosyaQueryPage(doc)) return null;
    const rows = readListRows(doc);
    if (!rows || rows.length === 0 || !rows.some((r) => r.title)) return null;
    const total = listTotal(doc);
    const pages = Array.from(doc.querySelectorAll(CASE_LIST.PORTAL_PAGES))
      .map((li) => Number.parseInt(li.getAttribute(PAGE_NUMBER_ATTR), 10))
      .filter((n) => Number.isFinite(n));
    return { menu: danistay ? 'danistay' : 'dosya', total, more: total >= LIST_LIMIT || pages.some((n) => n > 1) };
  }

  /** A link of the list's pager ("Önceki", "Sonraki") when it can be used, else null. */
  function pagerLink(doc, id) {
    const el = doc.getElementById(id);
    if (!el || el.classList.contains(TABLE.DISABLED_CLASS)) return null;
    const a = el.querySelector('a') || el;
    return isElementVisible(a) ? a : null;
  }

  const listPreviousPage = (doc) => pagerLink(doc, CASE_LIST.PREVIOUS_ID);
  const listNextPage = (doc) => pagerLink(doc, CASE_LIST.NEXT_ID);

  function listInfoText(doc) {
    return lineText(doc.getElementById(CASE_LIST.INFO_ID));
  }

  /** Page by page, when the table's own data cannot be read; the first page is shown again after. */
  async function walkCaseList(doc) {
    const turn = async (link) => {
      const before = listInfoText(doc);
      await bridge.nativeClick(link);
      const start = Date.now();
      while (Date.now() - start < CASE_LIST.PAGE_WAIT_MS && listInfoText(doc) === before) await sleep(150);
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
      rows.push(...readDrawnListRows(doc));
      const next = listNextPage(doc);
      if (!next || !(await turn(next))) break;
    }
    await toFirst();
    return rows;
  }

  /** Every record of the list on screen (visibleCaseList), as caseFromListCells gives them. */
  async function readAllRows(list, doc = document) {
    let rows = [];
    const held = await bridge.readTable(CASE_LIST.TABLE_ID, COLUMNS, TABLE.DATA_WAIT_MS);
    if (held) rows = held.rows.map((cells) => caseFromListCells(cells)).filter(Boolean);
    if (rows.length === 0 || (list.total > 0 && rows.length < list.total)) rows = await walkCaseList(doc);
    return rows;
  }

  /** The case of a row is closed (its "Dosya Durumu"); a case may get documents while closed too. */
  function isClosedStatus(text) {
    return normTr(text).startsWith(CASE_LIST.CLOSED_STATUS_PREFIX);
  }

  /** A list drawn after the last markListRows: a row with a record that was not there before. */
  function freshListShown(doc = document) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (!table || !isElementVisible(table)) return false;
    return Array.from(table.querySelectorAll(CASE_LIST.ROWS)).some((tr) => !tr.hasAttribute(CASE_LIST.OLD_ROW_ATTR) && !tr.querySelector(CASE_LIST.EMPTY_CELL));
  }

  /** A page of the portal's own pager (bootpag) that can be pressed, or null. */
  function portalPageLink(doc, n) {
    for (const li of doc.querySelectorAll(CASE_LIST.PORTAL_PAGES)) {
      if (li.getAttribute(PAGE_NUMBER_ATTR) !== String(n)) continue;
      if (CASE_LIST.PORTAL_PAGE_SKIP_CLASSES.some((c) => li.classList.contains(c))) continue;
      const a = li.querySelector('a') || li;
      if (isElementVisible(a)) return a;
    }
    return null;
  }

  /**
   * A list as long as the portal's limit may go on: the known pagers are tried (the portal's own,
   * bootpag; the table's own "Sonraki" is walked by readAllRows already). A page counts only when it
   * brings rows not seen before (keyOf). { rows, more }: more — the list may go on, the extension
   * could not see the rest. Used for every list that may stop at the limit.
   */
  async function readBeyondLimit(rows, { doc = document, readRows, keyOf = (r) => r.title, limit = LIST_LIMIT, signal = null } = {}) {
    if (!Array.isArray(rows) || rows.length < limit) return { rows: rows || [], more: false, pages: 1 };
    const all = rows.slice();
    const have = new Set(rows.map(keyOf));
    let page = 1;
    for (;;) {
      if (signal && signal.aborted) break;
      const link = portalPageLink(doc, page + 1);
      if (!link) break;
      markListRows(doc);
      await bridge.nativeClick(link);
      const start = Date.now();
      while (Date.now() - start < CASE_LIST.PAGE_WAIT_MS && !freshListShown(doc)) await sleep(250, signal);
      if (!freshListShown(doc)) break;
      const next = readRows ? await readRows() : await readAllRows(visibleCaseList(doc) || { total: -1 }, doc);
      const added = next.filter((r) => !have.has(keyOf(r)));
      if (!added.length) break;
      for (const r of added) {
        have.add(keyOf(r));
        all.push(r);
      }
      page += 1;
      if (next.length < limit) return { rows: all, more: false, pages: page };
    }
    return { rows: all, more: true, pages: page };
  }

  /** Tells (compat.js) when a list is on screen whose columns are not the known ones. */
  function reportUnknownList(doc = document) {
    if (!isDosyaQueryPage(doc) && !isDanistayQueryPage(doc)) return;
    const rows = readListRows(doc);
    if (rows && rows.length > 0 && !rows.some((r) => r.title)) compat.report('caseList', 'columns');
  }

  /** Marks the rows drawn now, so that the list the next query draws is told apart (freshEmptyList). */
  function markListRows(doc = document) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (table) for (const tr of table.querySelectorAll(CASE_LIST.ROWS)) tr.setAttribute(CASE_LIST.OLD_ROW_ATTR, '1');
  }

  /** The list was drawn anew after the query and holds no record (only its “no record” row). */
  function freshEmptyList(doc = document) {
    const table = doc.getElementById(CASE_LIST.TABLE_ID);
    if (!table || !isElementVisible(table)) return false;
    const rows = Array.from(table.querySelectorAll(CASE_LIST.ROWS));
    return rows.length > 0 && rows.every((tr) => tr.querySelector(CASE_LIST.EMPTY_CELL)) && rows.some((tr) => !tr.hasAttribute(CASE_LIST.OLD_ROW_ATTR));
  }

  const exported = {
    caseTitleFromRow,
    markListRows,
    freshEmptyList,
    readListRows,
    caseFromListCells,
    readDrawnListRows,
    caseOfListRow,
    openListRow,
    listTotal,
    visibleCaseList,
    listNextPage,
    listPreviousPage,
    listInfoText,
    readAllRows,
    readBeyondLimit,
    isClosedStatus,
    freshListShown,
    reportUnknownList,
    LIST_LIMIT
  };

  portal.caseList = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
