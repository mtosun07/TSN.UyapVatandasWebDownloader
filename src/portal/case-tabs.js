/**
 * The other tabs of the case window Kâtip reads: Taraf Bilgileri (parties of the case) and Dosya
 * Ayrıntı Bilgileri (details of the case). The Safahat tab is never touched.
 */
(function initPortalCaseTabs(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { CASE_DETAILS, CASE_WINDOW, PARTIES, TABLE } = portal.definitions || require('./definitions.js');
  const { sleep, normTr, lineText, isElementVisible, queryFirst } = portal.dom || require('./dom.js');
  const { isPortalBusy } = portal.loading || require('./loading.js');
  const { findCaseContainer } = portal.caseWindow || require('./case-window.js');
  const compat = portal.compat || require('./compat.js');
  const bridge = portal.bridge || require('./bridge.js');

  /** Link of the Taraf Bilgileri tab; null when the portal does not show that tab. */
  function findPartiesTabLink(caseContainer, doc = document) {
    const scope = caseContainer || doc;
    const link =
      queryFirst(scope, PARTIES.LINKS) ||
      Array.from(scope.querySelectorAll(CASE_WINDOW.TAB_LINKS)).find((a) => normTr(a.textContent) === PARTIES.LINK_TEXT) ||
      null;
    return link && isElementVisible(link) ? link : null;
  }

  function partiesTable(doc = document) {
    return doc.getElementById(PARTIES.TABLE_ID);
  }

  /** "3,173 Kayıttan 1 - 10 Arası Kayıtlar" → { total: 3173, from: 1, to: 10 }; null when unreadable. */
  function parsePartiesInfo(text) {
    const t = String(text || '').replace(/\s+/g, ' ');
    const num = (v) => Number(String(v).replace(/[.,\s]/g, ''));
    const m = t.match(PARTIES.RANGE);
    if (m) return { total: num(m[1]), from: num(m[2]), to: num(m[3]) };
    const total = t.match(PARTIES.TOTAL);
    return total ? { total: num(total[1]), from: 0, to: 0 } : null;
  }

  function readPartiesInfo(doc = document) {
    const el = doc.getElementById(PARTIES.INFO_ID);
    return el ? parsePartiesInfo(el.textContent) : null;
  }

  /** Index of each wanted column (Rol, Tipi, Adı, Vekil) among all header cells, hidden ones included. */
  function partyColumnIndexes(table) {
    const heads = table ? Array.from(table.querySelectorAll(PARTIES.HEADER_CELLS)) : [];
    const labels = heads.map((th) => normTr(th.textContent));
    const out = {};
    for (const key of PARTIES.COLUMNS) {
      const idx = labels.indexOf(key);
      if (idx >= 0 && !heads[idx].classList.contains(TABLE.HIDDEN_CLASS)) out[key] = idx;
    }
    return out;
  }

  /** "[A, B]" → ["A", "B"]; "" or "[]" → []. */
  function parseVekilList(text) {
    const inner = String(text || '').replace(/\s+/g, ' ').trim().replace(/^\[|\]$/g, '').trim();
    return inner ? inner.split(',').map((x) => x.trim()).filter(Boolean) : [];
  }

  /** One party from cell texts already reduced to the wanted columns. */
  function partyFromCells(cells) {
    const [rol, tipi, adi, vekil] = cells.map((c) => String(c == null ? '' : c).replace(/\s+/g, ' ').trim());
    if (!rol && !adi) return null;
    return { rol, tipi, adi, vekil: parseVekilList(vekil) };
  }

  /** Parties on the page of the table that is drawn now. */
  function readPartiesPageRows(doc = document) {
    const table = partiesTable(doc);
    if (!table) return [];
    const idx = partyColumnIndexes(table);
    if (idx[PARTIES.COLUMN.ROLE] === undefined || idx[PARTIES.COLUMN.NAME] === undefined) return [];
    const out = [];
    for (const tr of table.querySelectorAll(PARTIES.ROWS)) {
      const cells = Array.from(tr.children);
      if (cells.length === 1 || tr.querySelector(PARTIES.EMPTY_CELL)) continue;
      const pick = (k) => (idx[k] === undefined || !cells[idx[k]] ? '' : cells[idx[k]].textContent);
      const party = partyFromCells(PARTIES.COLUMNS.map(pick));
      if (party) out.push(party);
    }
    return out;
  }

  /** Waits until the parties table shows its "N Kayıttan a - b" line and accept(info) holds. */
  async function waitForPartiesInfo(accept, timeoutMs, { signal, pause }, doc) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      await pause(signal);
      const info = readPartiesInfo(doc);
      if (info && !isPortalBusy(doc) && accept(info)) return info;
      await sleep(200, signal);
    }
    return null;
  }

  async function readPartiesRows(info, hooks, doc) {
    const total = info.total;
    const done = (rows) => ({ ok: true, total, rows, complete: rows.length >= total, message: '' });
    if (total === 0) return done([]);

    // 1) The rows the page's table already holds (no drawing, no request).
    const held = await bridge.readTable(PARTIES.TABLE_ID, PARTIES.COLUMNS, TABLE.DATA_WAIT_MS);
    const found = (name) => Boolean(held.columnsFound && held.columnsFound[PARTIES.COLUMNS.indexOf(name)]);
    if (held && !held.serverSide && found(PARTIES.COLUMN.ROLE) && found(PARTIES.COLUMN.NAME)) {
      const rows = held.rows.map((cells) => partyFromCells(cells)).filter(Boolean);
      if (rows.length === total) return done(rows);
    }

    // 2) Page by page, 100 rows at a time.
    const select = doc.querySelector(PARTIES.LENGTH);
    if (select && Array.from(select.options).some((o) => o.value === PARTIES.PAGE_LENGTH) && select.value !== PARTIES.PAGE_LENGTH) {
      select.value = PARTIES.PAGE_LENGTH;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const want = Math.min(total, Number(PARTIES.PAGE_LENGTH));
      await waitForPartiesInfo((i) => i.from === 1 && i.to === want, PARTIES.PAGE_WAIT_MS, hooks, doc);
    }
    let current = readPartiesInfo(doc) || info;
    const rows = [];
    const seenRanges = new Set();
    for (let guard = 0; guard < Math.ceil(total / 10) + 5; guard += 1) {
      const range = `${current.from}-${current.to}`;
      if (seenRanges.has(range)) break;
      seenRanges.add(range);
      rows.push(...readPartiesPageRows(doc));
      hooks.onProgress(Math.min(rows.length, total), total);
      if (current.to >= total) break;
      const next = doc.getElementById(PARTIES.NEXT_ID);
      if (!next || next.classList.contains(TABLE.DISABLED_CLASS)) break;
      (next.querySelector('a') || next).click();
      const prevFrom = current.from;
      const moved = await waitForPartiesInfo((i) => i.from > prevFrom, PARTIES.PAGE_WAIT_MS, hooks, doc);
      if (!moved) break;
      current = moved;
    }
    if (rows.length === 0 && compat.missingParts('partiesTab', doc).includes('columns')) compat.report('partiesTab', 'columns');
    return done(rows);
  }

  /**
   * Opens the Taraf Bilgileri tab and reads Rol, Tipi, Adı and Vekil of every party (the hidden
   * internal number is never read). "Tümü" is never chosen: with thousands of parties drawing them
   * all freezes the browser. The rows the page's table already holds are read without drawing them;
   * when that is not possible the table is read 100 rows at a time.
   *
   * hooks: { signal, pause(signal): waits while the run is paused, onOpen(), onProgress(read, total) }
   * @returns {Promise<{ ok, total, rows, complete, message, opened }>} opened: another tab than Evrak
   *   is shown now
   */
  async function readParties(hooks, doc = document) {
    const fail = (message, opened = true) => ({ ok: false, total: 0, rows: [], complete: false, message, opened });
    const container = findCaseContainer(doc);
    const link = findPartiesTabLink(container, doc);
    if (!link) {
      if (container && compat.missingParts('caseWindow', doc).includes('partiesTab')) compat.report('caseWindow', 'partiesTab');
      return fail('Taraf Bilgileri sekmesi bulunamadı.', false);
    }
    hooks.onOpen();
    try {
      link.click();
      await sleep(250, hooks.signal);
      const info = await waitForPartiesInfo(() => true, PARTIES.TAB_WAIT_MS, hooks, doc);
      if (!info) {
        if (!isPortalBusy(doc)) compat.report('partiesTab', partiesTable(doc) ? 'info' : 'table');
        return fail('Taraf Bilgileri sekmesi zamanında yüklenmedi.');
      }
      return { ...(await readPartiesRows(info, hooks, doc)), opened: true };
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      return fail(err && err.message ? err.message : String(err));
    }
  }

  /** Link of the Dosya Ayrıntı Bilgileri tab; null when the portal does not show that tab. */
  function findCaseDetailsTabLink(caseContainer, doc = document) {
    const link = queryFirst(caseContainer || doc, CASE_DETAILS.LINKS);
    return link && isElementVisible(link) ? link : null;
  }

  function caseDetailsPane(caseContainer, doc = document) {
    const scope = caseContainer || doc;
    return scope.querySelector(CASE_DETAILS.PANE) || doc.getElementById(CASE_DETAILS.PANE_ID);
  }

  function isDetailsLabelCell(cell) {
    if (!cell) return false;
    if (cell.tagName === 'TH') return true;
    const style = String(cell.getAttribute('style') || '').toLowerCase().replace(/\s+/g, '');
    if (CASE_DETAILS.LABEL_STYLE.test(style)) return true;
    const only = cell.children.length === 1 ? cell.children[0] : null;
    return Boolean(only && CASE_DETAILS.LABEL_TAG.test(only.tagName) && normTr(only.textContent) === normTr(cell.textContent));
  }

  /** Whether the Dosya Ayrıntı Bilgileri tab holds anything yet (it is filled when first opened). */
  function caseDetailsLoaded(caseContainer, doc = document) {
    const pane = caseDetailsPane(caseContainer, doc);
    return Boolean(pane && String(pane.textContent || '').replace(/\s+/g, '').length > 0);
  }

  /**
   * Label/value pairs of the Dosya Ayrıntı Bilgileri tab, in reading order (row by row, left to
   * right); [] when the tab is empty or has another layout.
   */
  function readCaseDetailsFields(caseContainer, doc = document) {
    const pane = caseDetailsPane(caseContainer, doc);
    if (!pane) return [];
    const out = [];
    for (const tr of pane.querySelectorAll('tr')) {
      const cells = Array.from(tr.children).filter((c) => c.tagName === 'TD' || c.tagName === 'TH');
      for (let i = 0; i < cells.length - 1; i += 1) {
        if (!isDetailsLabelCell(cells[i]) || isDetailsLabelCell(cells[i + 1])) continue;
        const label = lineText(cells[i]).replace(/\s*:$/, '');
        if (label) out.push({ label, value: lineText(cells[i + 1]) });
        i += 1;
      }
    }
    return out;
  }


  /**
   * Reads the Dosya Ayrıntı Bilgileri tab: its label/value pairs, in the order the tab shows them.
   * The tab is filled when the case window opens; it is opened only when it is still empty.
   *
   * hooks: { signal, pause(signal), onOpen() }
   * @returns {Promise<{ shown, loaded, fields, opened, name }>} shown: the portal shows the tab; opened:
   *   another tab than Evrak is shown now; name: what the portal calls the tab in this case
   */
  async function readCaseDetails({ signal, pause, onOpen }, doc = document) {
    const link = findCaseDetailsTabLink(findCaseContainer(doc), doc);
    if (!link) return { shown: false, loaded: false, fields: [], opened: false, name: '' };
    const name = lineText(link) || 'Dosya Ayrıntı Bilgileri';
    let loaded = caseDetailsLoaded(findCaseContainer(doc), doc);
    const opened = !loaded;
    if (!loaded) {
      onOpen();
      try {
        link.click();
        await sleep(250, signal);
        const start = Date.now();
        while (Date.now() - start < CASE_DETAILS.WAIT_MS) {
          await pause(signal);
          loaded = caseDetailsLoaded(findCaseContainer(doc), doc) && !isPortalBusy(doc);
          if (loaded) break;
          await sleep(200, signal);
        }
      } catch (err) {
        if (err && err.name === 'AbortError') throw err;
        loaded = false;
      }
    }
    const fields = loaded ? readCaseDetailsFields(findCaseContainer(doc), doc) : [];
    // A tab without a table is another layout, left alone; a table whose cells are not known is told.
    const pane = caseDetailsPane(findCaseContainer(doc), doc);
    if (loaded && fields.length === 0 && pane.querySelector('td')) compat.report('detailsTab', 'fields');
    return { shown: true, loaded, fields, opened, name };
  }

  const exported = {
    parsePartiesInfo,
    readPartiesInfo,
    parseVekilList,
    partyFromCells,
    readPartiesPageRows,
    readParties,
    findCaseDetailsTabLink,
    caseDetailsLoaded,
    readCaseDetailsFields,
    readCaseDetails
  };

  portal.caseTabs = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
