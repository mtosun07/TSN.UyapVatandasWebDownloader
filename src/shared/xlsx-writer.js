/**
 * A small spreadsheet writer (Office Open XML, .xlsx) for tables the extension makes itself: one
 * sheet with an optional title and subtitle above the table, a coloured header row that stays in
 * place while scrolling and repeats on every printed page, the header's filter buttons, set column
 * widths, cell borders, rows shaded by group, muted rows, highlighted cells, and days and times as
 * real date and time cells. The bundled SheetJS community build writes no cell formats; the parts
 * are written here and packed with zip-writer.js.
 *
 * Pure apart from the Blob/stream APIs; runs in Node as well as in an extension page.
 */
(function initKatipXlsxWriter(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const zw = ns.zipWriter || (typeof require === 'function' ? require('./zip-writer.js') : null);

  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
  const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const NS_PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

  // Colours of the sheet (ARGB)
  const COLOR = Object.freeze({
    TITLE: 'FF1F3864',
    SUBTITLE: 'FF595959',
    HEADER_FILL: 'FF1F4E79',
    HEADER_TEXT: 'FFFFFFFF',
    TEXT: 'FF262626',
    MUTED: 'FF808080',
    GRID: 'FFD0D7E2',
    BAND: 'FFEEF3F9',
    GOOD_FILL: 'FFE2EFDA',
    GOOD_TEXT: 'FF375623'
  });
  const NUMFMT = Object.freeze({ DATE: 164, TIME: 165 });
  // Row heights in points
  const HEIGHT = Object.freeze({ TITLE: 30, SUBTITLE: 18, GAP: 8, HEADER: 26, ROW: 22 });

  function esc(text) {
    return String(text == null ? '' : text)
      // Characters XML 1.0 does not allow
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /** "A", "B", … "Z", "AA" … for a column number counted from 0. */
  function columnName(i) {
    let n = i + 1;
    let out = '';
    while (n > 0) {
      const r = (n - 1) % 26;
      out = String.fromCharCode(65 + r) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  /** Days since 30.12.1899, the way spreadsheets count them ("YYYY-MM-DD"). */
  function dateSerial(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
    if (!m) return null;
    return (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000;
  }

  /** A part of the day ("HH:MM"). */
  function timeSerial(time) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(time || ''));
    return m ? (Number(m[1]) * 60 + Number(m[2])) / 1440 : null;
  }

  /**
   * The styles of one file: each font, fill, border and cell format is written once and found
   * again by its description.
   */
  function createStyles() {
    const lists = { font: [], fill: [], border: [], xf: [] };
    const seen = { font: new Map(), fill: new Map(), border: new Map(), xf: new Map() };
    const add = (kind, xml) => {
      if (!seen[kind].has(xml)) {
        seen[kind].set(xml, lists[kind].length);
        lists[kind].push(xml);
      }
      return seen[kind].get(xml);
    };
    const font = ({ bold = false, size = 11, color = COLOR.TEXT } = {}) =>
      add('font', `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><color rgb="${color}"/><name val="Calibri"/><family val="2"/></font>`);
    const fill = (rgb) => add('fill', rgb
      ? `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`
      : '<fill><patternFill patternType="none"/></fill>');
    const border = (rgb) => add('border', rgb
      ? `<border>${['left', 'right', 'top', 'bottom'].map((side) => `<${side} style="thin"><color rgb="${rgb}"/></${side}>`).join('')}<diagonal/></border>`
      : '<border><left/><right/><top/><bottom/><diagonal/></border>');
    // The first font, the first two fills and the first border are the ones Excel expects there.
    font();
    fill(null);
    add('fill', '<fill><patternFill patternType="gray125"/></fill>');
    border(null);
    add('xf', '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');

    /** The index of a cell format: { bold, size, color, fill, border, numFmt, align, indent, wrap }. */
    function xf(o = {}) {
      const fontId = font({ bold: o.bold, size: o.size, color: o.color });
      const fillId = fill(o.fill || null);
      const borderId = border(o.border || null);
      const numFmtId = o.numFmt || 0;
      const alignment = `<alignment${o.align ? ` horizontal="${o.align}"` : ''} vertical="center"${o.indent ? ` indent="${o.indent}"` : ''}${o.wrap ? ' wrapText="1"' : ''}/>`;
      return add('xf', `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"`
        + `${numFmtId ? ' applyNumberFormat="1"' : ''} applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${alignment}</xf>`);
    }

    function xml() {
      return [
        XML_HEAD,
        `<styleSheet xmlns="${NS_MAIN}">`,
        `<numFmts count="2"><numFmt numFmtId="${NUMFMT.DATE}" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="${NUMFMT.TIME}" formatCode="hh:mm"/></numFmts>`,
        `<fonts count="${lists.font.length}">${lists.font.join('')}</fonts>`,
        `<fills count="${lists.fill.length}">${lists.fill.join('')}</fills>`,
        `<borders count="${lists.border.length}">${lists.border.join('')}</borders>`,
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
        `<cellXfs count="${lists.xf.length}">${lists.xf.join('')}</cellXfs>`,
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
        '</styleSheet>'
      ].join('');
    }

    return { xf, xml };
  }

  /** How wide a cell's content is, for the column widths. */
  function textWidth(cell) {
    if (cell == null) return 0;
    if (typeof cell !== 'object') return String(cell).length;
    if (cell.date != null) return 10;
    if (cell.time != null) return 5;
    return String(cell.text == null ? (cell.number == null ? '' : cell.number) : cell.text).length;
  }

  /** A row of the table: [cell, …] or { cells: [cell, …], band, muted }. */
  function rowOf(row) {
    if (Array.isArray(row)) return { cells: row, band: false, muted: false };
    return { cells: (row && row.cells) || [], band: Boolean(row && row.band), muted: Boolean(row && row.muted) };
  }

  function cellXml(ref, cell, style) {
    const tone = cell && typeof cell === 'object' ? cell.tone : undefined;
    if (cell && cell.date != null) {
      const v = dateSerial(cell.date);
      if (v != null) return `<c r="${ref}" s="${style({ numFmt: NUMFMT.DATE, tone })}"><v>${v}</v></c>`;
    }
    if (cell && cell.time != null) {
      const v = timeSerial(cell.time);
      if (v != null) return `<c r="${ref}" s="${style({ numFmt: NUMFMT.TIME, tone })}"><v>${v}</v></c>`;
    }
    if (cell && typeof cell.number === 'number' && Number.isFinite(cell.number)) return `<c r="${ref}" s="${style({ tone })}"><v>${cell.number}</v></c>`;
    const text = cell && typeof cell === 'object' ? cell.text : cell;
    // An empty cell keeps its border and shading.
    if (text == null || text === '') return `<c r="${ref}" s="${style({ tone })}"/>`;
    return `<c r="${ref}" s="${style({ tone })}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
  }

  /** The rows above the table (title, subtitle, a gap), the header row and the last row (from 1). */
  function layoutOf(sheet) {
    const top = [];
    if (sheet.title) top.push('title');
    if (sheet.subtitle) top.push('subtitle');
    if (top.length) top.push('gap');
    const headerRow = top.length + 1;
    return { top, headerRow, lastRow: headerRow + sheet.rows.length };
  }

  function sheetXml(sheet, styles) {
    const cols = sheet.columns;
    const rows = sheet.rows.map(rowOf);
    const last = columnName(Math.max(0, cols.length - 1));
    const { top, headerRow, lastRow } = layoutOf(sheet);
    // The header's filter button takes about four characters' room beside the title.
    const widths = cols.map((c, i) => {
      const forTitle = String(c.title || '').length + 6;
      if (c.width) return Math.max(c.width, forTitle);
      const longest = Math.max(...rows.map((r) => textWidth(r.cells[i])), 0);
      return Math.min(60, Math.max(9, forTitle, Math.ceil(longest * 1.1) + 4));
    });
    const headerStyle = styles.xf({ bold: true, color: COLOR.HEADER_TEXT, fill: COLOR.HEADER_FILL, border: COLOR.HEADER_FILL, align: 'center', wrap: true });
    const bodyStyle = (col, row) => ({ numFmt, tone }) => {
      const good = tone === 'good';
      const align = col.align || (numFmt ? 'center' : 'left');
      return styles.xf({
        numFmt,
        align,
        indent: align === 'left' ? 1 : 0,
        wrap: Boolean(col.wrap),
        border: COLOR.GRID,
        bold: good || tone === 'strong',
        color: good ? COLOR.GOOD_TEXT : (row.muted || tone === 'muted' ? COLOR.MUTED : COLOR.TEXT),
        fill: good ? COLOR.GOOD_FILL : (row.band ? COLOR.BAND : null)
      });
    };
    const out = [
      XML_HEAD,
      `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">`,
      '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>',
      `<dimension ref="A1:${last}${lastRow}"/>`,
      `<sheetViews><sheetView workbookViewId="0" tabSelected="1" showGridLines="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/>`,
      `<selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/></sheetView></sheetViews>`,
      `<sheetFormatPr defaultRowHeight="${HEIGHT.ROW}" customHeight="1"/>`,
      `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`,
      '<sheetData>'
    ];
    const merges = [];
    top.forEach((kind, i) => {
      const n = i + 1;
      if (kind === 'gap') {
        out.push(`<row r="${n}" ht="${HEIGHT.GAP}" customHeight="1"/>`);
        return;
      }
      const isTitle = kind === 'title';
      const s = styles.xf(isTitle ? { bold: true, size: 16, color: COLOR.TITLE } : { size: 10, color: COLOR.SUBTITLE });
      out.push(`<row r="${n}" ht="${isTitle ? HEIGHT.TITLE : HEIGHT.SUBTITLE}" customHeight="1">`
        + `<c r="A${n}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(isTitle ? sheet.title : sheet.subtitle)}</t></is></c></row>`);
      if (cols.length > 1) merges.push(`A${n}:${last}${n}`);
    });
    out.push(`<row r="${headerRow}" ht="${HEIGHT.HEADER}" customHeight="1">`
      + `${cols.map((c, i) => `<c r="${columnName(i)}${headerRow}" s="${headerStyle}" t="inlineStr"><is><t xml:space="preserve">${esc(c.title)}</t></is></c>`).join('')}</row>`);
    rows.forEach((r, ri) => {
      const n = headerRow + 1 + ri;
      out.push(`<row r="${n}" ht="${HEIGHT.ROW}" customHeight="1">${cols.map((c, ci) => cellXml(`${columnName(ci)}${n}`, r.cells[ci], bodyStyle(c, r))).join('')}</row>`);
    });
    out.push('</sheetData>');
    if (cols.length) out.push(`<autoFilter ref="A${headerRow}:${last}${lastRow}"/>`);
    if (merges.length) out.push(`<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`);
    out.push('<printOptions horizontalCentered="1"/>');
    out.push('<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>');
    out.push('<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>');
    // Page numbers at the foot of each printed page: "1 / 3"
    out.push(`<headerFooter><oddFooter>${esc('&C&P / &N')}</oddFooter></headerFooter>`);
    out.push('</worksheet>');
    return out.join('');
  }

  /** A sheet name Excel takes: at most 31 characters, none of : \ / ? * [ ]. */
  function sheetName(name) {
    return String(name || 'Sayfa1').replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Sayfa1';
  }

  /**
   * The parts of the file, by their paths in the package.
   * @param {{ name, title?, subtitle?, columns: [{ title, width?, align?, wrap? }], rows }} sheet
   *   rows: [cell, …] or { cells: [cell, …], band?: shaded, muted?: grey text }
   *   cell: { text } | { number } | { date: "YYYY-MM-DD" } | { time: "HH:MM" } | a plain value;
   *   any of them may carry tone: "good" (green), "strong" (bold) or "muted" (grey)
   */
  function xlsxParts(sheet) {
    const s = {
      name: sheetName(sheet && sheet.name),
      title: (sheet && sheet.title) || '',
      subtitle: (sheet && sheet.subtitle) || '',
      columns: (sheet && sheet.columns) || [],
      rows: (sheet && sheet.rows) || []
    };
    const last = columnName(Math.max(0, s.columns.length - 1));
    const quoted = esc(`'${s.name.replace(/'/g, "''")}'`);
    const { headerRow, lastRow } = layoutOf(s);
    const styles = createStyles();
    const worksheet = sheetXml(s, styles);
    const names = s.columns.length
      ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${quoted}!$A$${headerRow}:$${last}$${lastRow}</definedName>`
        + `<definedName name="_xlnm.Print_Titles" localSheetId="0">${quoted}!$${headerRow}:$${headerRow}</definedName></definedNames>`
      : '';
    return {
      '[Content_Types].xml': [
        XML_HEAD,
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
        '<Default Extension="xml" ContentType="application/xml"/>',
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
        '</Types>'
      ].join(''),
      '_rels/.rels': `${XML_HEAD}<Relationships xmlns="${NS_PKG_REL}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      'xl/workbook.xml': [
        XML_HEAD,
        `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">`,
        '<bookViews><workbookView/></bookViews>',
        `<sheets><sheet name="${esc(s.name)}" sheetId="1" r:id="rId1"/></sheets>`,
        names,
        '</workbook>'
      ].join(''),
      'xl/_rels/workbook.xml.rels': [
        XML_HEAD,
        `<Relationships xmlns="${NS_PKG_REL}">`,
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>',
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
        '</Relationships>'
      ].join(''),
      'xl/styles.xml': styles.xml(),
      'xl/worksheets/sheet1.xml': worksheet
    };
  }

  /** The .xlsx file's bytes. */
  async function buildXlsx(sheet, { now = Date.now() } = {}) {
    const chunks = [];
    let pos = 0;
    let size = 0;
    // An in-memory sink: the ZIP writer goes back to complete each header in place.
    const sink = {
      async write(u8) {
        const copy = new Uint8Array(u8);
        chunks.push({ at: pos, bytes: copy });
        pos += copy.length;
        size = Math.max(size, pos);
      },
      async seek(p) {
        pos = p;
      }
    };
    const zip = zw.createZipWriter(sink);
    for (const [path, xml] of Object.entries(xlsxParts(sheet))) {
      const blob = new Blob([xml], { type: 'application/xml' });
      await zip.addFile(path, blob, { lastModified: now });
    }
    await zip.finish();
    const out = new Uint8Array(size);
    for (const c of chunks) out.set(c.bytes, c.at);
    return out;
  }

  const exported = {
    columnName,
    dateSerial,
    timeSerial,
    xlsxParts,
    buildXlsx
  };

  ns.xlsxWriter = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
