/**
 * Tables of cases that are filtered and sorted on a page (dava kuyruğu, dava listesi, dosya gizliliği):
 * the order of a column, and filters that narrow one another — the choices of a filter are those found
 * in the rows its upper filters leave (mahkeme → dosya türü → durum, rol). Nothing chosen here is stored.
 */
(function initKatipTableTools(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const UNKNOWN = 'Belirtilmemiş';
  const fmt = (n) => Number(n || 0).toLocaleString('tr-TR');
  const collator = new Intl.Collator('tr-TR', { numeric: true, sensitivity: 'base' });

  /** “05.02.2024 10:00” → “20240205”: dates in the order of time. */
  function dateKey(text) {
    const m = String(text || '').match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/);
    return m ? `${m[3]}${m[2].padStart(2, '0')}${m[1].padStart(2, '0')}` : '';
  }

  /** “2024/15” → “2024000000015”: by year, then by number. */
  function noKey(text) {
    const m = String(text || '').match(/(\d{4})\s*\/\s*(\d+)/);
    return m ? `${m[1]}${m[2].padStart(9, '0')}` : String(text || '');
  }

  /** “Kapalı ( 17.11.2026 … )” → “Kapalı”: the detail in brackets is left to the row. */
  const statusGroup = (text) => String(text || '').replace(/\s*\(.*$/, '').trim() || UNKNOWN;

  /** The rows in the order of sort: { key, dir }; as they came when no column was chosen. noOf: the esas no, for equals. */
  function sorted(rows, sort, valueOf, noOf) {
    if (!sort.key) return rows.slice();
    return rows.slice().sort((x, y) => sort.dir * collator.compare(valueOf(x, sort.key), valueOf(y, sort.key)) || collator.compare(noKey(noOf(x)), noKey(noOf(y))));
  }

  /** The column headings (button.sort[data-sort]) of a table change sort and tell the order. */
  function sortByHeadings(table, sort, onChange) {
    const buttons = [...table.querySelectorAll('.sort')];
    const mark = () => {
      for (const b of buttons) {
        const th = b.closest('th');
        if (b.dataset.sort === sort.key) th.setAttribute('aria-sort', sort.dir > 0 ? 'ascending' : 'descending');
        else th.removeAttribute('aria-sort');
      }
    };
    for (const b of buttons) {
      b.addEventListener('click', () => {
        sort.dir = sort.key === b.dataset.sort ? -sort.dir : 1;
        sort.key = b.dataset.sort;
        mark();
        onChange();
      });
    }
    mark();
  }

  function fill(select, values, labelOf, keepMissing) {
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
    if (keepMissing && select.value && !counts.has(select.value)) counts.set(select.value, 0);
    const opts = [...counts].map(([v, n]) => [v, labelOf(v), n]).sort((a, b) => collator.compare(a[1], b[1])).map(([v, name, n]) => [v, `${name} (${fmt(n)})`]);
    const before = select.value;
    // Drawn again only when it differs: a list of choices that is open would close
    const now = JSON.stringify(opts);
    if (select.dataset.choices !== now) {
      select.dataset.choices = now;
      const option = (value, text) => {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = text;
        return o;
      };
      select.replaceChildren(option('', 'Tümü'), ...opts.map(([v, text]) => option(v, text)));
    }
    // A choice the upper filters no longer leave goes back to “Tümü”
    select.value = counts.has(before) ? before : '';
  }

  /**
   * Fills the filters from the rows and returns the test of a row. filters, upper ones first:
   * { select, of(row) → value ('' : not given), under: [selects that narrow this one], label(value) }
   * keep: a choice stays, with no row, when the rows changed under it (a list read again in the
   * background): the table must not grow by itself while its rows are being chosen. It still goes back to
   * “Tümü” when an upper filter was changed.
   */
  function linkFilters(filters, rows, { keep = false } = {}) {
    const valueOf = (f, r) => f.of(r) || UNKNOWN;
    const passes = (f, r) => !f.select.value || valueOf(f, r) === f.select.value;
    for (const f of filters) {
      const above = filters.filter((x) => (f.under || []).includes(x.select));
      const uppers = JSON.stringify(above.map((x) => x.select.value));
      const same = f.select.dataset.uppers === uppers;
      f.select.dataset.uppers = uppers;
      fill(f.select, rows.filter((r) => above.every((x) => passes(x, r))).map((r) => valueOf(f, r)), f.label || ((v) => v), keep && same);
    }
    return (r) => filters.every((f) => passes(f, r));
  }

  /** Whether every word written in the search box is in the text of the row. */
  function wordsIn(query) {
    const lower = (t) => String(t || '').toLocaleLowerCase('tr-TR');
    const words = lower(query).split(/\s+/).filter(Boolean);
    return (texts) => {
      const hay = lower(texts.join(' '));
      return words.every((w) => hay.includes(w));
    };
  }

  const api = { UNKNOWN, dateKey, noKey, statusGroup, sorted, sortByHeadings, linkFilters, wordsIn };
  ns.tableTools = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
