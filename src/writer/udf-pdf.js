/**
 * Lays out a UYAP document (UDF) on pages and writes it as a PDF file.
 *
 * Input: the description made by shared/udf-parser.js. Output: PDF bytes. The pages follow what
 * UYAP prints for the same document (checked against UYAP's own printouts):
 *  - page size, orientation and margins from the document; the header sits from headerFOffset below
 *    the top edge (from its start page on), the footer ends footerFOffset above the bottom edge and
 *    the page number is written right-aligned on the footer's first line;
 *  - paragraphs: alignment (justified lines spread their spaces, the last line is not spread),
 *    left/right indents, first-line indent, hanging indent (lines after the first start at
 *    LeftIndent + Hanging), space above/below, line spacing, tab stops (left, right, centre;
 *    5 pt per tab past the last one; without stops every 72 pt);
 *  - list markers end 8 pt before the text (numbers) or sit 12.5 pt before it (bullets);
 *  - tables: columns of equal width unless widths are given; rows are kept on one page;
 *  - pictures (PNG, JPEG) inline, at their size in points;
 *  - UYAP's access line ("UYAP Bilişim Sistemindeki bu dokümana … ile erişebilirsiniz.") and the
 *    verification QR code (https://evrakdogrula.uyap.gov.tr/<code>) on every page, when the
 *    document carries them; a one-line note on the last page says the PDF is a copy made by Kâtip.
 *
 * Text stays text: fonts (Liberation, metric-compatible with Times New Roman, Arial and Courier)
 * are embedded as subsets with a ToUnicode map, so the PDF can be searched and copied.
 *
 * Runs in the extension (PDFLib global from vendor/pdf-lib) and in Node (tests).
 */
(function initKatipUdfPdf(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  /** Changes whenever the output changes in a way that warrants making existing copies again. */
  // 2: a table row taller than the page goes on on the next page (it was cut before)
  const CONVERTER_VERSION = 4;
  // Template fields with different values (udf-parser.js variants), JSON: the index reads it back
  const VARIANTS_KEY = 'KatipFarkliDeger';

  const MARKER_KEY = 'KatipUdfPdf';

  const VERIFY_URL = 'https://evrakdogrula.uyap.gov.tr/';
  const ACCESS_LINE = (id) => `UYAP Bilişim Sistemindeki bu dokümana http://vatandas.uyap.gov.tr adresinden ${id} ile erişebilirsiniz.`;

  const DEFAULT_TAB = 72;
  // Past the last tab stop of a paragraph UYAP's editor moves on by this much for every tab. The
  // form templates place their signature blocks with dozens of such tabs.
  const TAB_PAST_STOPS = 5;
  const MARKER_GAP = 8;
  const BULLET_OFFSET = 12.5;

  function dep(name, file) {
    if (ns[name]) return ns[name];
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require(file);
    throw new Error(`${file} yüklenmemiş.`);
  }

  function pdfLib(opts) {
    if (opts && opts.PDFLib) return opts.PDFLib;
    if (root.PDFLib) return root.PDFLib;
    throw new Error('PDF kütüphanesi yüklenmemiş.');
  }

  // ---------------------------------------------------------------------------------------------
  // Fonts
  // ---------------------------------------------------------------------------------------------

  const FONT_FILES = Object.freeze({
    serif: { regular: 'LiberationSerif-Regular.ttf', bold: 'LiberationSerif-Bold.ttf', italic: 'LiberationSerif-Italic.ttf', bolditalic: 'LiberationSerif-BoldItalic.ttf' },
    sans: { regular: 'LiberationSans-Regular.ttf', bold: 'LiberationSans-Bold.ttf', italic: 'LiberationSans-Italic.ttf', bolditalic: 'LiberationSans-BoldItalic.ttf' },
    mono: { regular: 'LiberationMono-Regular.ttf', bold: 'LiberationMono-Bold.ttf', italic: 'LiberationMono-Regular.ttf', bolditalic: 'LiberationMono-Bold.ttf' }
  });

  const FAMILY_NAMES = { serif: 'LiberationSerif', sans: 'LiberationSans', mono: 'LiberationMono' };

  function familyKind(name) {
    const n = String(name || '').toLowerCase();
    if (/mono|courier|consol|typewriter|fixed/.test(n)) return 'mono';
    if (/times|roman|serif(?!.*sans)|georgia|garamond|book|cambria|minion/.test(n) && !/sans/.test(n)) return 'serif';
    return 'sans';
  }

  function styleKey(bold, italic) {
    return bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'regular';
  }

  function createFontSet(loadFont) {
    const parsed = new Map(); // file → parsed font
    const used = new Map(); // file → { gids:Set, uni:Map gid→string }

    async function get(kind, style) {
      const file = FONT_FILES[kind][style];
      if (!parsed.has(file)) {
        const bytes = await loadFont(file);
        parsed.set(file, { file, kind, style, ttf: dep('ttf', '../shared/ttf.js').parseTrueType(bytes) });
      }
      return parsed.get(file);
    }

    function mark(font, gid, text) {
      if (!used.has(font.file)) used.set(font.file, { gids: new Set(), uni: new Map() });
      const u = used.get(font.file);
      u.gids.add(gid);
      if (!u.uni.has(gid)) u.uni.set(gid, text);
    }

    return { get, mark, parsed, used };
  }

  /** Font metrics in points for a given size. */
  function metrics(font, size) {
    const t = font.ttf;
    const k = size / t.unitsPerEm;
    const ascent = t.ascent * k;
    const descent = -t.descent * k;
    const gap = Math.max(0, t.lineGap) * k;
    return {
      ascent,
      descent,
      height: Math.round(ascent + descent + gap),
      // UYAP prints the underline clear of descenders and cedillas (about a quarter of the size
      // below the baseline), lower than the font's own underline position.
      underlinePos: Math.min(t.underlinePosition * k, -size * 0.26),
      underlineThickness: Math.max(0.6, t.underlineThickness * k)
    };
  }

  /** Splits a string into pieces drawable with one font each (falling back for missing glyphs). */
  async function shape(fontSet, family, bold, italic, size, text) {
    const style = styleKey(bold, italic);
    const kind = familyKind(family);
    const order = [kind, ...['serif', 'sans', 'mono'].filter((k) => k !== kind)];
    const fonts = [];
    for (const k of order) fonts.push(await fontSet.get(k, style));
    const pieces = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      let font = fonts[0];
      let gid = font.ttf.glyphOf(cp);
      for (let i = 1; !gid && i < fonts.length; i++) {
        if (fonts[i].ttf.hasGlyph(cp)) {
          font = fonts[i];
          gid = font.ttf.glyphOf(cp);
        }
      }
      if (!gid) {
        // Marks that are never seen (zero-width, control, a colour variant) need no letter
        if (/[\p{Cc}\p{Cf}\ufe00-\ufe0f]/u.test(ch)) continue;
        fontSet.missing = true;
        font = fonts[0];
        gid = font.ttf.glyphOf(0xfffd) || font.ttf.glyphOf(0x3f);
      }
      const adv = (font.ttf.advance(gid) * size) / font.ttf.unitsPerEm;
      const last = pieces[pieces.length - 1];
      if (last && last.font === font) {
        last.gids.push(gid);
        last.chars.push(ch);
        last.width += adv;
      } else {
        pieces.push({ font, gids: [gid], chars: [ch], width: adv });
      }
    }
    return pieces;
  }

  // ---------------------------------------------------------------------------------------------
  // Paragraph layout
  // ---------------------------------------------------------------------------------------------

  /**
   * Turns runs into tokens: word / space / tab / break / image. Each text token carries its pieces
   * (font segments) and width.
   */
  async function tokenize(fontSet, runs) {
    const tokens = [];
    for (const run of runs) {
      if (run.type === 'image') {
        tokens.push({ kind: 'image', width: run.width, height: run.height, data: run.data });
        continue;
      }
      const st = run.style;
      const parts = run.text.replace(/\r/g, '').split(/(\t|\n| +)/);
      for (const part of parts) {
        if (!part) continue;
        if (part === '\t') {
          tokens.push({ kind: 'tab', style: st });
          continue;
        }
        if (part === '\n') {
          tokens.push({ kind: 'break', style: st });
          continue;
        }
        const pieces = await shape(fontSet, st.family, st.bold, st.italic, st.size, part);
        const width = pieces.reduce((s, p) => s + p.width, 0);
        tokens.push({ kind: part[0] === ' ' ? 'space' : 'word', text: part, pieces, width, style: st });
      }
    }
    return tokens;
  }

  /** Splits a word that is wider than the line into pieces that fit. */
  async function splitWord(fontSet, token, maxWidth) {
    const out = [];
    let current = '';
    let width = 0;
    // Every character is measured once (a word of a million letters is not measured from its start each time)
    for (const ch of token.text) {
      const w = (await shape(fontSet, token.style.family, token.style.bold, token.style.italic, token.style.size, ch)).reduce((s, p) => s + p.width, 0);
      if (width + w > maxWidth && current) {
        out.push(current);
        current = ch;
        width = w;
      } else {
        current += ch;
        width += w;
      }
    }
    if (current) out.push(current);
    const tokens = [];
    for (const text of out) {
      const pieces = await shape(fontSet, token.style.family, token.style.bold, token.style.italic, token.style.size, text);
      tokens.push({ kind: 'word', text, pieces, width: pieces.reduce((s, p) => s + p.width, 0), style: token.style });
    }
    return tokens;
  }

  async function lineMetricsOf(fontSet, style) {
    const font = await fontSet.get(familyKind(style.family), styleKey(style.bold, style.italic));
    return metrics(font, style.size);
  }

  /**
   * Lays out one paragraph in a box. Returns lines: { height, ascent, items:[…], extra }, where
   * items are positioned relative to the box's left edge and the line's baseline.
   */
  async function layoutParagraph(fontSet, para, boxWidth) {
    const ps = para.style;
    const left = ps.leftIndent;
    const right = boxWidth - ps.rightIndent;
    const firstStart = left + ps.firstLineIndent;
    const restStart = left + (ps.hanging || 0);
    const tokens = await tokenize(fontSet, para.runs);
    const emptyMetrics = await lineMetricsOf(fontSet, para.lineStyle);

    const lines = [];
    let line = null;
    let x = 0;
    let pendingTab = null; // { stop, align, from }

    function newLine(first) {
      line = { items: [], start: first ? firstStart : restStart, endedByBreak: false };
      x = line.start;
      pendingTab = null;
      lines.push(line);
    }

    function settleTab() {
      if (!pendingTab) return;
      const group = line.items.slice(pendingTab.from);
      if (group.length) {
        const w = x - pendingTab.x0;
        let shift = 0;
        if (pendingTab.align === 1) shift = pendingTab.stop - w - pendingTab.x0;
        else if (pendingTab.align === 2) shift = pendingTab.stop - w / 2 - pendingTab.x0;
        if (shift > 0) {
          for (const it of group) it.x += shift;
          x += shift;
        }
      }
      pendingTab = null;
    }

    function nextTabStop(pos) {
      if (ps.tabs && ps.tabs.length) {
        for (const t of ps.tabs) if (t.pos > pos + 0.01) return t;
        return { pos: pos + TAB_PAST_STOPS, align: 0 };
      }
      return { pos: (Math.floor((pos + 0.01) / DEFAULT_TAB) + 1) * DEFAULT_TAB, align: 0 };
    }

    newLine(true);
    for (let i = 0; i < tokens.length; i++) {
      const tk = tokens[i];
      if (tk.kind === 'break') {
        settleTab();
        line.endedByBreak = true;
        line.breakStyle = tk.style;
        newLine(false);
        continue;
      }
      if (tk.kind === 'tab') {
        settleTab();
        const stop = nextTabStop(x);
        if (stop.pos > right && line.items.length) {
          newLine(false);
          continue;
        }
        line.items.push({ kind: 'tabgap', x, width: Math.max(0, stop.pos - x), style: tk.style });
        if (stop.align === 1 || stop.align === 2) {
          pendingTab = { stop: stop.pos, align: stop.align, from: line.items.length, x0: x };
        } else {
          x = Math.max(x, stop.pos);
        }
        continue;
      }
      if (tk.kind === 'image') {
        if (x + tk.width > right && line.items.some((it) => it.kind !== 'space')) newLine(false);
        line.items.push({ kind: 'image', x, width: tk.width, height: tk.height, data: tk.data });
        x += tk.width;
        continue;
      }
      if (tk.kind === 'space') {
        line.items.push({ kind: 'space', x, width: tk.width, pieces: tk.pieces, style: tk.style });
        x += tk.width;
        continue;
      }
      // word. A word written in several styles ("202" "5" "/" "220") comes in several tokens with
      // nothing between them: the line is not broken inside it unless it is wider than a line.
      const last = line.items[line.items.length - 1];
      const glued = Boolean(last) && last.kind === 'word' && i > 0 && tokens[i - 1].kind === 'word';
      let wholeWidth = tk.width;
      // Past the line's width the answer is known
      for (let j = i + 1; j < tokens.length && tokens[j].kind === 'word' && wholeWidth <= right - restStart + 0.01; j++) wholeWidth += tokens[j].width;
      const wholeFits = wholeWidth <= right - restStart + 0.01;
      if (!glued && x + (wholeFits ? wholeWidth : tk.width) > right + 0.01 && line.items.some((it) => it.kind === 'word' || it.kind === 'image')) {
        settleTab();
        // Trailing spaces stay on the previous line (they do not count for alignment).
        newLine(false);
      }
      if (x + tk.width > right + 0.01) {
        const room = right - x;
        const parts = await splitWord(fontSet, tk, Math.max(0, room));
        if (parts[0].width > room + 0.01) {
          if (x > line.start) {
            // Not even one character fits after the tabs and spaces (tabs can reach past the
            // right edge): the word starts a new line.
            settleTab();
            newLine(false);
            i -= 1;
            continue;
          }
          // A single character wider than the line: placed anyway.
          tokens.splice(i, 1, ...parts);
          line.items.push({ kind: 'word', x, width: parts[0].width, pieces: parts[0].pieces, style: parts[0].style });
          x += parts[0].width;
          continue;
        }
        tokens.splice(i, 1, ...parts);
        i -= 1;
        continue;
      }
      line.items.push({ kind: 'word', x, width: tk.width, pieces: tk.pieces, style: tk.style });
      x += tk.width;
    }
    settleTab();
    // Tabs and spaces after the paragraph's last word take no lines of their own (UYAP's output).
    while (lines.length > 1 && !lines[lines.length - 2].endedByBreak && lines[lines.length - 1].items.every((it) => (it.kind === 'tabgap' || it.kind === 'space') && !(it.style && it.style.underline))) lines.pop();

    // Line metrics, alignment
    for (let li = 0; li < lines.length; li++) {
      const ln = lines[li];
      let ascent = 0;
      let descent = 0;
      let height = 0;
      const textItems = ln.items.filter((it) => it.kind === 'word' || it.kind === 'space' || it.kind === 'tabgap');
      for (const it of textItems) {
        const m = await lineMetricsOf(fontSet, it.style);
        ascent = Math.max(ascent, m.ascent);
        descent = Math.max(descent, m.descent);
        height = Math.max(height, m.height);
      }
      if (!textItems.length) {
        const m = ln.breakStyle ? await lineMetricsOf(fontSet, ln.breakStyle) : emptyMetrics;
        ascent = m.ascent;
        descent = m.descent;
        height = m.height;
      }
      for (const it of ln.items) if (it.kind === 'image') ascent = Math.max(ascent, it.height);
      height = Math.max(height, Math.round(ascent + descent));
      if (ps.lineSpacing > 0) height += height * ps.lineSpacing;
      ln.ascent = ascent;
      ln.height = height;

      // Alignment uses the content width without trailing spaces.
      const content = ln.items.filter((it) => it.kind !== 'tabgap');
      let lastIdx = content.length - 1;
      while (lastIdx >= 0 && content[lastIdx].kind === 'space') lastIdx--;
      if (lastIdx < 0) continue;
      const endX = content[lastIdx].x + content[lastIdx].width;
      const free = right - endX;
      const isLast = li === lines.length - 1 || ln.endedByBreak;
      if (free <= 0) continue;
      if (ps.align === 1) {
        const startX = ln.start;
        const shift = (right - startX - (endX - startX)) / 2;
        for (const it of ln.items) it.x += shift;
      } else if (ps.align === 2) {
        for (const it of ln.items) it.x += free;
      } else if (ps.align === 3 && !isLast) {
        // Spread the free space over the spaces after the last tab.
        let firstIdx = 0;
        for (let k = ln.items.length - 1; k >= 0; k--) if (ln.items[k].kind === 'tabgap') { firstIdx = k + 1; break; }
        const spaces = [];
        for (let k = firstIdx; k < ln.items.length; k++) {
          const it = ln.items[k];
          if (it === content[lastIdx]) break;
          if (it.kind === 'space' && ln.items.slice(k + 1).some((n) => n.kind === 'word' || n.kind === 'image')) spaces.push(k);
        }
        if (spaces.length) {
          const add = free / spaces.length;
          let acc = 0;
          for (let k = firstIdx; k < ln.items.length; k++) {
            ln.items[k].x += acc;
            if (spaces.includes(k)) {
              ln.items[k].width += add;
              acc += add;
            }
          }
        }
      }
    }
    return lines;
  }

  // ---------------------------------------------------------------------------------------------
  // Block layout → positioned page content
  // ---------------------------------------------------------------------------------------------

  // Past these a document is not converted (its file is kept): the memory would run out
  const MAX_LINES = 500000;
  const MAX_COLUMNS = 2000;
  const MAX_TEXT = 5000000;
  const MAX_ITEMS = 5000000;
  const MAX_PAGES = 5000;
  const tooBig = () => Object.assign(new Error('Belge, PDF’e çevrilemeyecek kadar büyük.'), { code: 'PDF_LIMIT' });

  function textLengthOf(blocks) {
    let n = 0;
    for (const b of blocks || []) {
      if (b.type === 'table') for (const r of b.rows) for (const c of r.cells) n += textLengthOf(c.blocks);
      else for (const r of b.runs || []) if (r.type === 'text') n += r.text.length;
    }
    return n;
  }

  /** Where each column starts, and where the last one ends. */
  function columnEdges(widths) {
    const at = [0];
    for (const w of widths) at.push(at[at.length - 1] + w);
    return at;
  }

  /** Height of laid-out blocks (for header/footer and table cells). */
  async function layoutBlocks(fontSet, blocks, width, warnings) {
    // Returns a list of "bands" (lines or table rows), each { height, draw(ops, x, top) }.
    const bands = [];
    for (const b of blocks) {
      if (b.type === 'pageBreak') {
        bands.push({ pageBreak: true, height: 0 });
        continue;
      }
      if (b.type === 'table') {
        bands.push(...(await layoutTable(fontSet, b, width, warnings)));
        continue;
      }
      const lines = await layoutParagraph(fontSet, b, width);
      fontSet.lines = (fontSet.lines || 0) + lines.length;
      if (fontSet.lines > MAX_LINES) throw tooBig();
      const ps = b.style;
      lines.forEach((ln, idx) => {
        const before = idx === 0 ? ps.spaceAbove : 0;
        const after = idx === lines.length - 1 ? ps.spaceBelow : 0;
        const marker = idx === 0 && b.list ? b.list.marker : null;
        const markerStyle = marker ? (b.runs.find((r) => r.type === 'text') || { style: b.lineStyle }).style : null;
        bands.push({
          height: before + ln.height + after,
          async render(out, x, top) {
            const baseline = top + before + ln.ascent;
            for (const it of ln.items) out.push({ ...it, x: x + it.x, baseline });
            if (marker) {
              const textX = x + ln.start;
              if (marker.kind === 'text') {
                const pieces = await shape(fontSet, markerStyle.family, markerStyle.bold, markerStyle.italic, markerStyle.size, marker.text);
                const w = pieces.reduce((s, p) => s + p.width, 0);
                out.push({ kind: 'word', x: Math.max(0, textX - MARKER_GAP - w), baseline, width: w, pieces, style: { ...markerStyle, underline: false } });
              } else {
                out.push({ kind: 'bullet', shape: marker.shape, cx: textX - BULLET_OFFSET, cy: baseline - markerStyle.size * 0.3, size: markerStyle.size * 0.38, color: markerStyle.color });
              }
            }
          }
        });
      });
    }
    return bands;
  }

  /**
   * A table row as one band. split(room) cuts a row that is taller than a page between its lines:
   * [the part that fits into room, the rest or null]; null when not even one line fits.
   */
  function rowBand(cells, minHeight, pad, bordered) {
    const height = Math.max(minHeight, ...cells.map((c) => c.h), 1);
    return {
      height,
      async render(out, x, top) {
        for (const c of cells) {
          let y = top + pad.y;
          for (const band of c.inner) {
            if (band.render) await band.render(out, x + c.x0 + pad.x, y);
            y += band.height;
          }
          if (bordered) out.push({ kind: 'rect', x: x + c.x0, top, width: c.w, height });
        }
      },
      split(room) {
        const inside = room - 2 * pad.y;
        const head = [];
        const tail = [];
        for (const c of cells) {
          const fits = [];
          let rest = [];
          let used = 0;
          for (let i = 0; i < c.inner.length; i++) {
            const band = c.inner[i];
            if (used + band.height <= inside + 0.01) {
              fits.push(band);
              used += band.height;
              continue;
            }
            const parts = band.split ? band.split(inside - used) : null;
            if (parts) {
              fits.push(parts[0]);
              used += parts[0].height;
            }
            rest = [...(parts ? [parts[1]] : [band]), ...c.inner.slice(i + 1)].filter(Boolean);
            break;
          }
          head.push({ ...c, inner: fits, h: used + 2 * pad.y });
          tail.push({ ...c, inner: rest, h: rest.reduce((s, b) => s + b.height, 0) + 2 * pad.y });
        }
        // Only the row's own (empty) height does not fit.
        if (!tail.some((c) => c.inner.length)) return [rowBand(head, Math.min(height, room), pad, bordered), null];
        if (!head.some((c) => c.h > 2 * pad.y)) return null;
        return [rowBand(head, 0, pad, bordered), rowBand(tail, 0, pad, bordered)];
      }
    };
  }

  async function layoutTable(fontSet, table, width, warnings) {
    const nCols = table.rows.reduce((max, r) => Math.max(max, r.cells.reduce((s, c) => s + c.colspan, 0)), 1);
    if (!(nCols <= MAX_COLUMNS)) throw tooBig();
    let colW;
    if (table.columnWidths && table.columnWidths.length === nCols) {
      const sum = table.columnWidths.reduce((s, v) => s + v, 0);
      colW = table.columnWidths.map((v) => (v * width) / sum);
    } else colW = new Array(nCols).fill(width / nCols);
    const pad = table.border === 'none' ? { x: 0, y: 0 } : table.cellPadding || { x: 2, y: 2 };
    const bands = [];
    const headerRows = Math.max(0, Math.min(table.repeatHeader || 0, table.rows.length));
    const tableEdges = columnEdges(colW);
    for (const [rowIndex, row] of table.rows.entries()) {
      let col = 0;
      // A row may have its own column widths (fewer cells than the table's columns).
      const own = row.columnWidths && row.columnWidths.length === row.cells.length && row.cells.every((c) => c.colspan === 1) ? row.columnWidths : null;
      const sumOwn = own ? own.reduce((s, v) => s + v, 0) : 0;
      const edges = own ? columnEdges(own.map((v) => (v * width) / sumOwn)) : tableEdges;
      const edge = (i) => edges[Math.min(i, edges.length - 1)];
      const cells = [];
      for (const cell of row.cells) {
        const x0 = edge(col);
        const w = edge(col + cell.colspan) - x0;
        col += cell.colspan;
        const inner = await layoutBlocks(fontSet, cell.blocks, Math.max(1, w - 2 * pad.x), warnings);
        const h = inner.reduce((s, band) => s + band.height, 0) + 2 * pad.y;
        cells.push({ x0, w, inner, h });
      }
      bands.push({ ...rowBand(cells, row.height || 0, pad, table.border !== 'none'), tableHeader: rowIndex < headerRows });
    }
    // Rows after the header carry the header bands, repeated at the top of every new page.
    if (headerRows) {
      const head = bands.slice(0, headerRows);
      for (const band of bands.slice(headerRows)) band.repeatHeader = head;
    }
    return bands;
  }

  // ---------------------------------------------------------------------------------------------
  // PDF writing
  // ---------------------------------------------------------------------------------------------

  function hex4(n) {
    return n.toString(16).padStart(4, '0').toUpperCase();
  }

  function subsetTag(file, gids) {
    // Deterministic six capital letters from the font and its glyphs.
    let h = 2166136261;
    const s = file + ':' + [...gids].sort((a, b) => a - b).join(',');
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    let tag = '';
    for (let i = 0; i < 6; i++) {
      tag += String.fromCharCode(65 + (h % 26));
      h = Math.floor(h / 26) + (i + 1) * 7919;
    }
    return tag;
  }

  function utf16Hex(str) {
    let out = '';
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      if (cp > 0xffff) {
        const v = cp - 0x10000;
        out += hex4(0xd800 + (v >> 10)) + hex4(0xdc00 + (v & 0x3ff));
      } else out += hex4(cp);
    }
    return out;
  }

  function toUnicodeCMap(uniMap) {
    const entries = [...uniMap.entries()].sort((a, b) => a[0] - b[0]);
    let body = '';
    for (let i = 0; i < entries.length; i += 100) {
      const chunk = entries.slice(i, i + 100);
      body += `${chunk.length} beginbfchar\n`;
      for (const [gid, text] of chunk) body += `<${hex4(gid)}> <${utf16Hex(text)}>\n`;
      body += 'endbfchar\n';
    }
    return (
      '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
      '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n' +
      '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' +
      body +
      'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend'
    );
  }

  /** Embeds every used font as a Type0/CIDFontType2 subset; returns file → font reference. */
  function embedFonts(P, pdfDoc, fontSet) {
    const ctx = pdfDoc.context;
    const refs = new Map();
    for (const [file, use] of fontSet.used) {
      const f = fontSet.parsed.get(file);
      const t = f.ttf;
      const k = 1000 / t.unitsPerEm;
      const sub = t.subset(use.gids);
      const tag = subsetTag(file, use.gids);
      const baseName = `${tag}+${FAMILY_NAMES[f.kind]}${f.style === 'regular' ? '' : '-' + f.style.replace('bolditalic', 'BoldItalic').replace(/^bold$/, 'Bold').replace(/^italic$/, 'Italic')}`;
      const fontFile = ctx.flateStream(sub, { Length1: sub.length });
      const fontFileRef = ctx.register(fontFile);
      let flags = 4; // symbolic (glyph IDs are used directly)
      if (f.kind === 'serif') flags |= 2;
      if (t.isFixedPitch || f.kind === 'mono') flags |= 1;
      if (f.style.includes('italic')) flags |= 64;
      const descriptor = ctx.obj({
        Type: 'FontDescriptor',
        FontName: baseName,
        Flags: flags,
        FontBBox: t.bbox.map((v) => Math.round(v * k)),
        ItalicAngle: t.italicAngle,
        Ascent: Math.round(t.ascent * k),
        Descent: Math.round(t.descent * k),
        CapHeight: Math.round(t.capHeight * k),
        StemV: f.style.startsWith('bold') ? 120 : 80,
        FontFile2: fontFileRef
      });
      const descriptorRef = ctx.register(descriptor);
      const gids = [...use.gids].sort((a, b) => a - b);
      const W = [];
      for (const g of gids) W.push(g, [Math.round(t.advance(g) * k)]);
      const cidFont = ctx.obj({
        Type: 'Font',
        Subtype: 'CIDFontType2',
        BaseFont: baseName,
        CIDSystemInfo: { Registry: P.PDFString.of('Adobe'), Ordering: P.PDFString.of('Identity'), Supplement: 0 },
        FontDescriptor: descriptorRef,
        W,
        CIDToGIDMap: 'Identity'
      });
      const cidRef = ctx.register(cidFont);
      const toUni = ctx.flateStream(toUnicodeCMap(use.uni));
      const toUniRef = ctx.register(toUni);
      const type0 = ctx.obj({
        Type: 'Font',
        Subtype: 'Type0',
        BaseFont: baseName,
        Encoding: 'Identity-H',
        DescendantFonts: [cidRef],
        ToUnicode: toUniRef
      });
      refs.set(file, ctx.register(type0));
    }
    return refs;
  }

  function base64ToBytes(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }

  function imageKind(bytes) {
    if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
    if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
    return '';
  }

  // ---------------------------------------------------------------------------------------------
  // Main
  // ---------------------------------------------------------------------------------------------

  /**
   * @param {object} doc  udf-parser result
   * @param {object} opts { loadFont(file) → bytes, PDFLib?, sourceName?, note? (default true),
   *                        now? (Date), title?, noteText? (replaces the note; '' for none),
   *                        creator?, markerKey?/markerVersion? (information dictionary mark) }
   *   A table may set `repeatHeader: n` to repeat its first n rows at the top of every page.
   * @returns {Promise<{ bytes: Uint8Array, pages: number, warnings: string[], truncated: boolean }>}
   *   truncated: a part of the content is outside the page or a picture could not be drawn (the
   *   original file must be kept)
   */
  async function renderUdfDocument(doc, opts = {}) {
    const P = pdfLib(opts);
    if (typeof opts.loadFont !== 'function') throw new Error('Yazı tipi yükleyici verilmedi.');
    const warnings = [...(doc.warnings || [])];
    const fontSet = createFontSet(opts.loadFont);
    const pg = doc.page;
    if (textLengthOf(doc.body) > MAX_TEXT) throw tooBig();
    const bodyLeft = pg.margins.left;
    const bodyWidth = Math.max(50, pg.width - pg.margins.left - pg.margins.right);

    // Header / footer layout (same on every page). The body keeps clear of both.
    const headerBands = doc.header ? await layoutBlocks(fontSet, doc.header.blocks, bodyWidth, warnings) : [];
    const footerBands = doc.footer ? await layoutBlocks(fontSet, doc.footer.blocks, bodyWidth, warnings) : [];
    const headerHeight = headerBands.reduce((s, b) => s + b.height, 0);
    const footerHeight = footerBands.reduce((s, b) => s + b.height, 0);
    const footerTop = pg.height - pg.footerOffset - footerHeight;
    const bodyTop = Math.max(pg.margins.top, headerBands.length ? pg.headerOffset + headerHeight + 2 : 0);
    const bodyBottom = Math.max(bodyTop + 50, Math.min(pg.height - pg.margins.bottom, footerBands.length ? footerTop - 2 : Infinity));

    // 1. Body bands → pages (positions from the top edge)
    const bodyBands = await layoutBlocks(fontSet, doc.body, bodyWidth, warnings);
    const pages = [[]]; // per page: [{ band, top }]
    let y = bodyTop;
    for (const band of bodyBands) {
      if (pages.length > MAX_PAGES) throw tooBig();
      if (band.pageBreak) {
        pages.push([]);
        y = bodyTop;
        continue;
      }
      const nextPage = () => {
        pages.push([]);
        y = bodyTop;
        const head = band.repeatHeader || [];
        // A header taking most of the page is not repeated: the row itself needs the room.
        if (head.reduce((s, b) => s + b.height, 0) > (bodyBottom - bodyTop) / 2) return;
        for (const b of head) {
          pages[pages.length - 1].push({ band: b, top: y });
          y += b.height;
        }
      };
      if (y + band.height > bodyBottom + 0.01 && pages[pages.length - 1].length) nextPage();
      // A table row taller than the page goes on on the following pages.
      let rest = band;
      while (rest && y + rest.height > bodyBottom + 0.01) {
        const parts = rest.split ? rest.split(bodyBottom - y) : null;
        if (!parts) break;
        pages[pages.length - 1].push({ band: parts[0], top: y });
        y += parts[0].height;
        rest = parts[1];
        if (rest) nextPage();
      }
      if (!rest) continue;
      pages[pages.length - 1].push({ band: rest, top: y });
      y += rest.height;
    }
    // A page break at the very end does not add an empty page.
    while (pages.length > 1 && pages[pages.length - 1].length === 0) pages.pop();
    const total = pages.length;

    // 2. Collect drawing items per page
    const pageItems = [];
    let truncated = false;
    let itemCount = 0;
    const drawn = (it) => it.kind === 'word' || it.kind === 'image';
    // How far it reaches above its line: a word's letters, a picture's whole height
    const rise = (it) => (it.kind === 'image' ? it.height : it.style.size * 0.7);
    const measured = (it) => [it.x, it.width, it.baseline, rise(it)].every(Number.isFinite);
    const outside = (it) => drawn(it) &&
      (!measured(it) || it.baseline > pg.height + 0.5 || it.x < -0.5 || it.x + it.width > pg.width + 0.5 || it.baseline - rise(it) < -0.5);
    // Of the header and the footer only what is wholly off the page is missing (UYAP prints them near its edge)
    const offPage = (it) => drawn(it) &&
      (!measured(it) || it.baseline - rise(it) >= pg.height || it.baseline <= 0 || it.x >= pg.width || it.x + it.width <= 0);
    for (let i = 0; i < total; i++) {
      const items = [];
      for (const { band, top } of pages[i]) if (band.render) await band.render(items, bodyLeft, top);
      if (items.some(outside)) truncated = true;
      const ofBody = items.length;
      if (doc.header && i + 1 >= doc.header.startPage) {
        let hy = pg.headerOffset;
        for (const band of headerBands) {
          if (band.render) await band.render(items, bodyLeft, hy);
          hy += band.height;
        }
      }
      if (doc.footer) {
        let fy = footerTop;
        for (const band of footerBands) {
          if (band.render) await band.render(items, bodyLeft, fy);
          fy += band.height;
        }
        const pn = doc.footer.pageNumber;
        if (items.slice(ofBody).some(offPage)) truncated = true;
        if (pn) {
          const n = pn.start + i;
          const text = `${pn.prefix}${n}${pn.withTotal ? `${pn.separator}${pn.start + total - 1}` : ''}`;
          const st = { family: pn.family, size: pn.size, bold: pn.bold, italic: pn.italic, underline: false, color: pn.color };
          const pieces = await shape(fontSet, st.family, st.bold, st.italic, st.size, text);
          const w = pieces.reduce((s, p) => s + p.width, 0);
          const m = await lineMetricsOf(fontSet, st);
          const firstLine = footerBands.length ? footerTop + Math.max(m.ascent, 0) : pg.height - pg.footerOffset - m.descent;
          items.push({ kind: 'word', x: bodyLeft + bodyWidth - w, baseline: firstLine, width: w, pieces, style: st, pageNumber: true });
        }
      }
      if (!doc.footer && items.slice(ofBody).some(offPage)) truncated = true;
      itemCount += items.length;
      if (itemCount > MAX_ITEMS) throw tooBig();
      pageItems.push(items);
    }

    if (truncated) warnings.push('Sayfaya sığmayan içerik PDF’te eksik kaldı.');
    // What stands in the document only as “�” in its PDF: the file itself has to stay
    const unwritten = fontSet.missing ? 'Belgedeki bazı karakterler PDF’in yazı tiplerinde yok; PDF’te yerlerinde “�” görünüyor' : '';
    if (unwritten) {
      truncated = true;
      warnings.push(`${unwritten}.`);
    }
    if (doc.incomplete) truncated = true;

    // 3. UYAP access line (with a rule above it, as UYAP prints it), QR code, note
    const smallStyle = { family: 'Times New Roman', size: 7, bold: false, italic: false, underline: false, color: [0, 0, 0] };
    const noteStyle = { family: 'Times New Roman', size: 6.5, bold: false, italic: false, underline: false, color: [0.35, 0.35, 0.35] };
    const qrSize = doc.verificationCode ? Math.max(28, Math.min(50, pg.margins.right - 6)) : 0;
    const qrX = Math.min(pg.width - pg.margins.right + 3, pg.width - qrSize - 3);
    const textRight = doc.verificationCode ? Math.min(qrX - 4, pg.width - 6) : pg.width - pg.margins.right;
    const accessText = doc.webId ? ACCESS_LINE(doc.webId) : '';
    async function fitted(style, text, maxWidth) {
      let st = style;
      let pieces = await shape(fontSet, st.family, st.bold, st.italic, st.size, text);
      let w = pieces.reduce((s, p) => s + p.width, 0);
      if (w > maxWidth && maxWidth > 0) {
        st = { ...st, size: Math.max(4.5, (st.size * maxWidth) / w) };
        pieces = await shape(fontSet, st.family, st.bold, st.italic, st.size, text);
        w = pieces.reduce((s, p) => s + p.width, 0);
      }
      return { st, pieces, w };
    }
    const noteParts = [];
    if (typeof opts.noteText === 'string') {
      if (opts.noteText) noteParts.push(opts.noteText);
    } else if (opts.note !== false) {
      noteParts.push('Bu PDF, UYAP belgesinin (UDF) Kâtip ile üretilmiş bir kopyasıdır.');
      if (doc.signed) noteParts.push('E-imza özgün UDF dosyası üzerindedir.');
      if (doc.verificationCode) noteParts.push(`UYAP doğrulama kodu: ${doc.verificationCode}.`);
    }
    const noteText = noteParts.join(' ');
    for (let i = 0; i < total; i++) {
      const items = pageItems[i];
      let lineBase = pg.height - 6;
      if (accessText) {
        const { st, pieces, w } = await fitted(smallStyle, accessText, textRight - bodyLeft);
        items.push({ kind: 'word', x: bodyLeft, baseline: lineBase, width: w, pieces, style: st });
        items.push({ kind: 'hline', x: bodyLeft, top: lineBase - st.size - 1.5, width: textRight - bodyLeft });
        lineBase -= 10.5;
      }
      if (noteText && i === total - 1) {
        // Keep clear of the page number when it sits on the same band.
        let maxW = textRight - bodyLeft;
        const pnItem = items.find((it) => it.pageNumber);
        if (pnItem && Math.abs(pnItem.baseline - lineBase) < 12) maxW = Math.min(maxW, pnItem.x - 8 - bodyLeft);
        const { st, pieces, w } = await fitted(noteStyle, noteText, maxW);
        // Not over the document's own lines (a footer near the page's edge): then at the top edge;
        // left out when that is taken as well (the PDF's properties say the same).
        const free = (base) => !items.some((it) => (it.kind === 'word' || it.kind === 'image') && it.x < bodyLeft + w && it.x + it.width > bodyLeft &&
          it.baseline > base - st.size && it.baseline - (it.kind === 'image' ? it.height : it.style.size * 0.75) < base + st.size * 0.25);
        const base = [lineBase, st.size + 6].find(free);
        if (base) items.push({ kind: 'word', x: bodyLeft, baseline: base, width: w, pieces, style: st });
      }
      if (doc.verificationCode) items.push({ kind: 'qr', x: qrX, top: pg.height - 6 - qrSize, size: qrSize, text: VERIFY_URL + doc.verificationCode });
    }

    // 4. Write the PDF
    const pdfDoc = await P.PDFDocument.create({ updateMetadata: false });
    const now = opts.now instanceof Date ? opts.now : new Date();
    const title = opts.title || (opts.sourceName ? opts.sourceName.replace(/\.[^.]+$/, '') : 'UYAP belgesi');
    pdfDoc.setTitle(title);
    pdfDoc.setProducer('Kâtip');
    pdfDoc.setCreator(opts.creator || 'Kâtip — UYAP belgesinden (UDF) PDF kopyası');
    pdfDoc.setCreationDate(now);
    pdfDoc.setModificationDate(now);
    if (opts.sourceName) pdfDoc.setSubject(`Kaynak: ${opts.sourceName}${doc.verificationCode ? `; UYAP doğrulama kodu: ${doc.verificationCode}` : ''}`);
    pdfDoc.setLanguage('tr-TR');
    // Marks the file as Kâtip's PDF copy (and the converter version that made it), readable without
    // a PDF library: the information dictionary is written uncompressed (no object streams).
    if (doc.variants && doc.variants.length) pdfDoc.getInfoDict().set(P.PDFName.of(VARIANTS_KEY), P.PDFHexString.fromText(JSON.stringify(doc.variants)));
    pdfDoc.getInfoDict().set(P.PDFName.of(opts.markerKey || MARKER_KEY), P.PDFNumber.of(opts.markerVersion || CONVERTER_VERSION));

    // Mark glyphs first so fonts can be embedded before content streams reference them.
    for (const items of pageItems) {
      for (const it of items) {
        if ((it.kind === 'word' || it.kind === 'space') && it.pieces) {
          for (const p of it.pieces) p.gids.forEach((g, k) => fontSet.mark(p.font, g, p.chars[k]));
        }
      }
    }
    const fontRefs = embedFonts(P, pdfDoc, fontSet);
    const imageCache = new Map();
    let pixels = 0;
    const qrCache = new Map();

    for (let i = 0; i < total; i++) {
      const page = pdfDoc.addPage([pg.width, pg.height]);
      const H = pg.height;
      const fontNames = new Map();
      const fontName = (file) => {
        if (!fontNames.has(file)) fontNames.set(file, page.node.newFontDictionary(`F${fontNames.size + 1}`, fontRefs.get(file)));
        return fontNames.get(file);
      };
      const ops = [];
      const items = pageItems[i];
      for (const it of items) {
        if (it.kind === 'word' || it.kind === 'space') {
          let cx = it.x;
          const st = it.style;
          for (const p of it.pieces) {
            const hex = p.gids.map(hex4).join('');
            ops.push(
              P.beginText(),
              P.setFillingRgbColor(st.color[0], st.color[1], st.color[2]),
              P.setFontAndSize(fontName(p.font.file), st.size),
              P.setTextMatrix(1, 0, 0, 1, cx, H - it.baseline),
              P.showText(P.PDFHexString.of(hex)),
              P.endText()
            );
            cx += p.width;
          }
        }
        if ((it.kind === 'word' || it.kind === 'space' || it.kind === 'tabgap') && it.style && it.style.underline) {
          const m = metrics(await fontSet.get(familyKind(it.style.family), styleKey(it.style.bold, it.style.italic)), it.style.size);
          const yU = H - it.baseline + m.underlinePos;
          ops.push(
            P.pushGraphicsState(),
            P.setFillingRgbColor(it.style.color[0], it.style.color[1], it.style.color[2]),
            P.rectangle(it.x, yU - m.underlineThickness / 2, it.width, m.underlineThickness),
            P.fill(),
            P.popGraphicsState()
          );
        }
        if (it.kind === 'bullet') {
          const s = it.size;
          const c = it.color || [0, 0, 0];
          const cy = H - it.cy;
          ops.push(P.pushGraphicsState(), P.setFillingRgbColor(c[0], c[1], c[2]), P.setStrokingRgbColor(c[0], c[1], c[2]));
          if (it.shape === 'square') ops.push(P.rectangle(it.cx - s / 2, cy - s / 2, s, s), P.fill());
          else if (it.shape === 'square-hollow') ops.push(P.setLineWidth(0.8), P.rectangle(it.cx - s / 2, cy - s / 2, s, s), P.stroke());
          else if (it.shape === 'diamond') ops.push(P.moveTo(it.cx, cy + s / 1.6), P.lineTo(it.cx + s / 1.6, cy), P.lineTo(it.cx, cy - s / 1.6), P.lineTo(it.cx - s / 1.6, cy), P.closePath(), P.fill());
          else {
            const r = s / 2;
            const kk = 0.5523 * r;
            ops.push(
              P.moveTo(it.cx + r, cy),
              P.appendBezierCurve(it.cx + r, cy + kk, it.cx + kk, cy + r, it.cx, cy + r),
              P.appendBezierCurve(it.cx - kk, cy + r, it.cx - r, cy + kk, it.cx - r, cy),
              P.appendBezierCurve(it.cx - r, cy - kk, it.cx - kk, cy - r, it.cx, cy - r),
              P.appendBezierCurve(it.cx + kk, cy - r, it.cx + r, cy - kk, it.cx + r, cy),
              P.closePath(),
              P.fill()
            );
          }
          ops.push(P.popGraphicsState());
        }
        if (it.kind === 'hline') {
          ops.push(P.pushGraphicsState(), P.setFillingRgbColor(0, 0, 0), P.rectangle(it.x, H - it.top - 0.25, it.width, 0.5), P.fill(), P.popGraphicsState());
        }
        if (it.kind === 'rect') {
          ops.push(P.pushGraphicsState(), P.setStrokingRgbColor(0, 0, 0), P.setLineWidth(0.5), P.rectangle(it.x, H - it.top - it.height, it.width, it.height), P.stroke(), P.popGraphicsState());
        }
        if (it.kind === 'qr') {
          let q = qrCache.get(it.text);
          if (!q) {
            q = dep('qr', '../shared/qr.js').encodeQr(it.text);
            qrCache.set(it.text, q);
          }
          const quiet = 1;
          const cell = it.size / (q.size + 2 * quiet);
          const x0 = it.x + quiet * cell;
          const yTop = H - it.top - quiet * cell;
          ops.push(P.pushGraphicsState(), P.setFillingRgbColor(1, 1, 1), P.rectangle(it.x, H - it.top - it.size, it.size, it.size), P.fill(), P.setFillingRgbColor(0, 0, 0));
          for (let yy = 0; yy < q.size; yy++) {
            let run = -1;
            for (let xx = 0; xx <= q.size; xx++) {
              const dark = xx < q.size && q.modules[yy][xx];
              if (dark && run < 0) run = xx;
              if (!dark && run >= 0) {
                ops.push(P.rectangle(x0 + run * cell, yTop - (yy + 1) * cell, (xx - run) * cell + 0.01, cell + 0.01));
                run = -1;
              }
            }
          }
          ops.push(P.fill(), P.popGraphicsState());
          page.node.set(P.PDFName.of('Annots'), page.node.lookup(P.PDFName.of('Annots')) || pdfDoc.context.obj([]));
          const annots = page.node.lookup(P.PDFName.of('Annots'));
          annots.push(
            pdfDoc.context.register(
              pdfDoc.context.obj({
                Type: 'Annot',
                Subtype: 'Link',
                Rect: [it.x, H - it.top - it.size, it.x + it.size, H - it.top],
                Border: [0, 0, 0],
                A: { Type: 'Action', S: 'URI', URI: P.PDFString.of(encodeURI(it.text).replace(/[()\\]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)) }
              })
            )
          );
        }
      }
      page.pushOperators(...ops);
      // Pictures (after the text operators, drawn with pdf-lib's own image support)
      for (const it of items) {
        if (it.kind !== 'image') continue;
        let img = imageCache.get(it.data);
        if (img === undefined) {
          img = null;
          try {
            const bytes = base64ToBytes(it.data);
            const kind = imageKind(bytes);
            if (kind === 'png') {
              const png = await safePng(bytes);
              const u32 = (o) => ((png[o] << 24) | (png[o + 1] << 16) | (png[o + 2] << 8) | png[o + 3]) >>> 0;
              pixels += u32(16) * u32(20);
              if (pixels > MAX_PIXELS * 4) throw new Error('görseller çok büyük'); // all of them stay open until the PDF is saved
              img = await pdfDoc.embedPng(png);
            }
            else if (kind === 'jpg') img = await pdfDoc.embedJpg(bytes);
            else throw new Error('desteklenmeyen biçim');
          } catch {
            warnings.push('Bozuk ya da desteklenmeyen biçimde bir görsel atlandı.');
            truncated = true;
          }
          imageCache.set(it.data, img);
        }
        if (img) page.drawImage(img, { x: it.x, y: H - it.baseline, width: it.width, height: it.height });
      }
    }
    const bytes = await pdfDoc.save({ useObjectStreams: false });
    return { bytes, pages: total, warnings: [...new Set(warnings)], truncated, truncatedReason: truncated ? doc.incomplete || unwritten : '', variants: doc.variants || [] };
  }

  /**
   * Converter version of a PDF copy made by Kâtip, read from its information dictionary; 0 when the
   * file is not one (e.g. an original PDF document that happens to have the same name).
   */
  function katipPdfVersion(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const key = `/${MARKER_KEY}`;
    // The information dictionary is written near the end of the file by pdf-lib: searched from there on back
    // (byte by byte: a scan of 100 MB as text would fill the memory)
    const code = Array.from(key, (ch) => ch.charCodeAt(0));
    for (let i = b.lastIndexOf(code[0]); i >= 0; i = i ? b.lastIndexOf(code[0], i - 1) : -1) {
      if (!code.every((c, k) => b[i + k] === c)) continue;
      const m = String.fromCharCode(...b.subarray(i + code.length, i + code.length + 12)).match(/^\s*(\d+)/);
      return m ? Number(m[1]) : 0;
    }
    return 0;
  }

  const MAX_PIXELS = 100000000;

  /**
   * A PNG with only the parts a picture is drawn from, once its size is known to be one that can be opened:
   * the PDF library unpacks the whole file into memory, and a few megabytes can hold gigabytes (the pixels, more
   * frames, packed notes). Throws when it is too large.
   */
  async function safePng(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const u32 = (o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
    const large = () => Object.assign(new Error('Görüntü, PDF’e alınamayacak kadar büyük.'), { code: 'IMAGE_LIMIT' });
    if (b.length < 33 || u32(0) !== 0x89504e47) return b;
    // A PNG begins with its size; one that does not would be opened with a size not looked at here
    if (u32(12) !== 0x49484452) throw large();
    const width = u32(16);
    const height = u32(20);
    if (width * height > MAX_PIXELS) throw large();
    const samples = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[b[25]] || 4;
    // Every row and, interlaced, every pass starts with a byte of its own
    const room = (Math.ceil((width * samples * (b[24] || 8)) / 8) + 1) * height + (b[28] ? 16 * (width + height) + 64 : 0);
    const kept = [b.subarray(0, 8)];
    const packed = [];
    for (let p = 8; p + 12 <= b.length;) {
      const end = Math.min(b.length, p + 12 + u32(p));
      const name = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
      if (name === 'IHDR' && p > 8) throw large(); // a second size
      if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(name)) kept.push(b.subarray(p, end));
      if (name === 'IDAT') packed.push(b.subarray(p + 8, Math.max(p + 8, end - 4)));
      if (name === 'IEND') break;
      p = end;
    }
    if (typeof DecompressionStream === 'function') {
      const reader = new Blob(packed).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
      let got = 0;
      for (;;) {
        let step;
        try {
          step = await reader.read();
        } catch {
          break; // broken data: the library says so itself
        }
        if (step.done) break;
        got += step.value.length;
        if (got > room) {
          await reader.cancel().catch(() => {});
          throw large();
        }
      }
    }
    return new Uint8Array(await new Blob(kept).arrayBuffer());
  }

  /** UDF bytes → PDF bytes. */
  async function udfToPdf(udfBytes, opts = {}) {
    const doc = await dep('udfParser', '../shared/udf-parser.js').parseUdf(udfBytes);
    const r = await renderUdfDocument(doc, opts);
    // Other files in the archive of the UDF: the caller opens them as an archive or keeps the original.
    return { ...r, otherEntries: doc.otherEntries };
  }

  const exported = { safePng, MAX_PIXELS, udfToPdf, renderUdfDocument, familyKind, katipPdfVersion, CONVERTER_VERSION, VARIANTS_KEY, FONT_FILES };
  ns.udfPdf = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
