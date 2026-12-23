/**
 * Reads a UYAP document (UDF) into a plain description of its content, ready to be laid out on
 * pages (writer/udf-pdf.js). Nothing is drawn here and nothing in the file is ever run.
 *
 * The UDF format, as found in documents produced by UYAP (format_id 1.7 and 1.8):
 *  - the file is a ZIP archive; "content.xml" holds the document, "documentproperties.xml" (when
 *    present) its UYAP verification code, "sign.sgn" (when present) the e-signature (PKCS#7, not
 *    read here);
 *  - <content> holds the whole text in one CDATA block; the elements under <elements> point into it
 *    with startOffset/length: <paragraph> holds <content>, <field>, <space>, <tab> and <image>
 *    runs; <table>/<row>/<cell>, <header>, <footer> and <page-break> hold paragraphs;
 *  - formatting comes from the element's own attributes, else from its "resolver" style (styles may
 *    chain through their own resolver), else from the paragraph and then from the <elements> default;
 *    the names follow Java Swing's StyleConstants (Alignment 0 left, 1 centre, 2 right, 3 justified;
 *    foreground is a signed ARGB integer; sizes and indents in points);
 *  - in template documents a <data> element holds the values of the fields: the text a field points
 *    at is then only the field's name; without <data> the text is the value itself. Element names
 *    carry digits and spaces as "Xa"…"Xj" (0…9) and "Xo". A field without a value is left blank,
 *    and so is a whole line whose label (fieldType 2) and fields have none. Groups (GroupName of
 *    paragraphs, fieldGroupName inside a paragraph) and table rows (rowType dataRow) are written
 *    once per element of that name in <data>, and not at all without one. Signature fields hold an
 *    HTML table ("<table><tr><td align=…>"): it is laid out as a table;
 *  - columnSpans of a table (or of a row with other cells) are the relative widths of its columns;
 *  - pageFormat: mediaSizeName 1 = A4, 2 = A5; paperOrientation 1 = portrait, 0 = landscape (as in
 *    java.awt.print.PageFormat); margins and header/footer offsets in points;
 *  - lists: Numbered/Bulleted, ListId, ListLevel, NumberType/BulletType; when present,
 *    SecListTypeLevel<n> is the type actually shown at that level; NumberSetted is the number of the
 *    item before (the item shows NumberSetted + 1);
 *  - footer page number: pageNumber-spec BSP32_2120 shows "n/N" (pageNumber-seperator), BSP32_72
 *    only "n"; pageNumber-foreStr is written before it.
 * These meanings were checked against the pages UYAP prints for the same documents.
 *
 * Pure: no DOM, no chrome.*; runs in Node and in extension pages. ZIP reading: zip-reader.js.
 */
(function initKatipUdfParser(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function zipReader() {
    if (ns.zipReader) return ns.zipReader;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('./zip-reader.js');
    throw new Error('zip-reader.js yüklenmemiş.');
  }

  function fail(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  /*
   * Limits of one document. A few kilobytes can ask for endless work (elements that all point at the same
   * text, tables in tables filled from the same values, a cell over millions of columns), and the memory
   * running out brings the whole extension down: past them the document is not converted, its file is kept.
   */
  const LIMITS = Object.freeze({ content: 64 * 1024 * 1024, nodes: 1000000, depth: 200, text: 5000000, blocks: 300000, columns: 200, work: 20000000 });
  const tooBig = () => fail('Belge, PDF’e çevrilemeyecek kadar büyük ya da iç içe.', 'UDF_LIMIT');

  // ---------------------------------------------------------------------------------------------
  // A small XML reader (elements, attributes, text, CDATA). Declarations, DOCTYPE, comments and
  // processing instructions are skipped; no entity other than the predefined and numeric ones.
  // ---------------------------------------------------------------------------------------------

  function decodeEntities(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|amp|quot|apos);/g, (m, e) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
      }
      return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e];
    });
  }

  function parseXml(text) {
    // Line ends as XML reads them (one character each): the offsets of the text count them so
    const src = String(text).replace(/\r\n?/g, '\n');
    const rootNode = { tag: '#root', attrs: {}, children: [], text: '' };
    const stack = [rootNode];
    let i = 0;
    let nodes = 0;
    const n = src.length;
    // The name starts after a space or a value: a long word without “=” is not tried from each letter
    const attrRe = /(?<![^\s"'\/])([^\s=/>"']+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    while (i < n) {
      const lt = src.indexOf('<', i);
      if (lt < 0) {
        stack[stack.length - 1].text += decodeEntities(src.slice(i));
        break;
      }
      if (lt > i) stack[stack.length - 1].text += decodeEntities(src.slice(i, lt));
      if (src.startsWith('<![CDATA[', lt)) {
        const end = src.indexOf(']]>', lt + 9);
        if (end < 0) throw fail('Belge içeriği bozuk (CDATA).', 'UDF_INVALID');
        stack[stack.length - 1].text += src.slice(lt + 9, end);
        i = end + 3;
      } else if (src.startsWith('<!--', lt)) {
        const end = src.indexOf('-->', lt + 4);
        i = end < 0 ? n : end + 3;
      } else if (src.startsWith('<?', lt)) {
        const end = src.indexOf('?>', lt + 2);
        i = end < 0 ? n : end + 2;
      } else if (src.startsWith('<!', lt)) {
        // DOCTYPE (no internal subset is expected in UDF files)
        let depth = 0;
        let j = lt + 2;
        for (; j < n; j++) {
          if (src[j] === '[') depth++;
          else if (src[j] === ']') depth--;
          else if (src[j] === '>' && depth <= 0) break;
        }
        i = j + 1;
      } else if (src[lt + 1] === '/') {
        const end = src.indexOf('>', lt);
        if (end < 0) throw fail('Belge içeriği bozuk.', 'UDF_INVALID');
        const tag = src.slice(lt + 2, end).trim();
        // Close up to the matching element; tolerate a stray closing tag.
        for (let k = stack.length - 1; k > 0; k--) {
          if (stack[k].tag === tag) {
            stack.length = k;
            break;
          }
        }
        i = end + 1;
      } else {
        // Start tag: find its end outside quoted values.
        let j = lt + 1;
        let quote = '';
        for (; j < n; j++) {
          const c = src[j];
          if (quote) {
            if (c === quote) quote = '';
          } else if (c === '"' || c === "'") quote = c;
          else if (c === '>') break;
        }
        if (j >= n) throw fail('Belge içeriği bozuk.', 'UDF_INVALID');
        let inner = src.slice(lt + 1, j);
        const selfClosing = /\/\s*$/.test(inner);
        if (selfClosing) inner = inner.replace(/\/\s*$/, '');
        const m = inner.match(/^([^\s/>]+)/);
        if (!m) throw fail('Belge içeriği bozuk.', 'UDF_INVALID');
        nodes += 1;
        if (nodes > LIMITS.nodes || stack.length > LIMITS.depth) throw tooBig();
        const node = { tag: m[1], attrs: {}, children: [], text: '' };
        attrRe.lastIndex = m[1].length;
        let a;
        while ((a = attrRe.exec(inner))) node.attrs[a[1]] = decodeEntities(a[3] !== undefined ? a[3] : a[4]);
        stack[stack.length - 1].children.push(node);
        if (!selfClosing) stack.push(node);
        i = j + 1;
      }
    }
    return rootNode;
  }

  function child(node, tag) {
    return node ? node.children.find((c) => c.tag === tag) || null : null;
  }

  // ---------------------------------------------------------------------------------------------
  // Values
  // ---------------------------------------------------------------------------------------------

  function num(v, def = null) {
    if (v === undefined || v === null || v === '') return def;
    const x = Number(v);
    return Number.isFinite(x) ? x : def;
  }

  function bool(v) {
    if (v === undefined || v === null || v === '') return null;
    return String(v).toLowerCase() === 'true';
  }

  /** Signed ARGB integer → [r, g, b] in 0..1 (alpha ignored). */
  function color(v) {
    const x = num(v);
    if (x === null) return null;
    const u = x >>> 0;
    return [((u >> 16) & 0xff) / 255, ((u >> 8) & 0xff) / 255, (u & 0xff) / 255];
  }

  /** Columns a cell takes: a whole number, never more than a page could show. */
  const spanOf = (v) => Math.min(LIMITS.columns, Math.max(1, Math.floor(num(v, 1)) || 1));

  const within = (v, min, max) => Math.min(max, Math.max(min, v));

  const PAGE_SIZES = Object.freeze({
    1: { name: 'A4', width: 595.28, height: 841.89 },
    2: { name: 'A5', width: 419.53, height: 595.28 }
  });

  /** "111.0:0:0,200:2:0" → [{ pos, align }] (align: 0 left, 1 right, 2 centre, 4 decimal). */
  function tabSet(v) {
    if (!v) return null;
    const stops = [];
    for (const part of String(v).split(/[,;\s]+/)) {
      const [p, al] = part.split(':');
      const pos = num(p);
      if (pos !== null) stops.push({ pos, align: num(al, 0) });
    }
    stops.sort((x, y) => x.pos - y.pos);
    return stops;
  }

  const CHAR_KEYS = ['family', 'size', 'bold', 'italic', 'underline', 'foreground'];
  const PARA_KEYS = [
    'Alignment', 'LeftIndent', 'RightIndent', 'FirstLineIndent', 'Hanging', 'SpaceAbove', 'SpaceBelow',
    'LineSpacing', 'TabSet'
  ];

  function makeStyleResolver(styleNodes) {
    const styles = new Map();
    for (const s of styleNodes) if (s.attrs.name) styles.set(s.attrs.name, s.attrs);
    /** Value of `key` following the resolver chain of the named style. */
    function fromStyle(name, key, seen = new Set()) {
      while (name && styles.has(name) && !seen.has(name) && seen.size < 100) {
        seen.add(name);
        const st = styles.get(name);
        if (st[key] !== undefined && st[key] !== '') return st[key];
        name = st.resolver;
      }
      return undefined;
    }
    return { fromStyle, has: (n) => styles.has(n) };
  }

  // ---------------------------------------------------------------------------------------------
  // Lists
  // ---------------------------------------------------------------------------------------------

  function toRoman(n) {
    if (n <= 0 || n >= 4000) return String(n);
    const map = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let s = '';
    for (const [v, r] of map) while (n >= v) { s += r; n -= v; }
    return s;
  }

  /** Turkish alphabet, as UYAP letters its list items: a) b) c) ç) d) … */
  const TR_LETTERS = 'abcçdefgğhıijklmnoöprsştuüvyz';

  function toLetters(n) {
    const len = TR_LETTERS.length;
    let s = '';
    while (n > 0) {
      n -= 1;
      s = TR_LETTERS[n % len] + s;
      n = Math.floor(n / len);
    }
    return s;
  }

  /**
   * Marker of a list item. `type` is a NUMBER_TYPE_* or BULLET_TYPE_* name. Returns
   * { kind: 'text', text } or { kind: 'bullet', shape }.
   */
  function listMarker(type, n, level) {
    const t = String(type || '');
    if (t.startsWith('BULLET_TYPE_')) {
      const shape = /RECTANGLE|SQUARE/.test(t) ? (/_D$/.test(t) ? 'square-hollow' : 'square') : /DIAMOND/.test(t) ? 'diamond' : /ARROW/.test(t) ? 'arrow' : /CHECK/.test(t) ? 'check' : 'disc';
      return { kind: 'bullet', shape };
    }
    const lower = /SMALL/.test(t);
    let core;
    if (/ROMAN/.test(t)) core = lower ? toRoman(n).toLowerCase() : toRoman(n);
    else if (/ALPHA|LETTER|CHAR/.test(t)) core = lower ? toLetters(n) : toLetters(n).toLocaleUpperCase('tr-TR');
    else if (/PARANTHESE_2$/.test(t) && level >= 2) core = toLetters(n);
    else core = String(n);
    if (/PARANTHESE_BOTH|_BOTH/.test(t)) return { kind: 'text', text: `(${core})` };
    if (/PARANTHESE/.test(t)) return { kind: 'text', text: `${core})` };
    if (/DASH|HYPHEN/.test(t)) return { kind: 'text', text: `${core}-` };
    return { kind: 'text', text: `${core}.` };
  }

  // ---------------------------------------------------------------------------------------------
  // Template values
  // ---------------------------------------------------------------------------------------------

  /** Name of a field, group, table or row as <data> writes it: "bankaAdiXb" → "bankaAdi1". */
  function dataName(tag) {
    return String(tag).replace(/X([a-jo])/g, (m, c) => (c === 'o' ? ' ' : String(c.charCodeAt(0) - 97)));
  }

  /** Fields that are instructions of the template (line ends, numbering), not content. */
  const LAYOUT_FIELDS = new Set(['eol', 'ceol', 'auto']);

  const HTML_TAGS = new Set(['table', 'tbody', 'thead', 'tr', 'td', 'th', 'br', 'p', 'div', 'span', 'center', 'font', 'b', 'strong', 'i', 'em', 'u']);

  /**
   * An HTML table written into a field: [[{ align, colspan, lines }]] (rows of cells), or null when
   * the value is not exactly one simple table (it is then written as it is).
   */
  function htmlTable(value) {
    const src = String(value || '');
    if (!/^\s*<table[\s>]/i.test(src) || !/<\/table>\s*$/i.test(src)) return null;
    const rows = [];
    let cell = null;
    let tables = 0;
    const text = (t) => {
      if (cell) cell.text += t;
      else if (t.trim()) return false;
      return true;
    };
    const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?![a-zA-Z0-9])([^<>]*)>/g;
    let at = 0;
    let m;
    while ((m = re.exec(src))) {
      if (!text(src.slice(at, m.index))) return null;
      at = m.index + m[0].length;
      const tag = m[2].toLowerCase();
      const closing = m[1] === '/';
      if (!HTML_TAGS.has(tag)) return null;
      if (tag === 'table' && !closing && ++tables > 1) return null;
      if (tag === 'tr') {
        cell = null;
        if (!closing) rows.push([]);
      } else if (tag === 'td' || tag === 'th') {
        if (closing) cell = null;
        else {
          if (!rows.length) rows.push([]);
          const align = (m[3].match(/\balign\s*=\s*["']?(\w+)/i) || [])[1] || (tag === 'th' ? 'center' : 'left');
          const span = Number((m[3].match(/\bcolspan\s*=\s*["']?(\d+)/i) || [])[1]) || 1;
          cell = { align: new Map([['center', 1], ['right', 2], ['justify', 3]]).get(align.toLowerCase()) || 0, colspan: spanOf(span), text: '' };
          rows[rows.length - 1].push(cell);
        }
      } else if (cell && (tag === 'br' || ((tag === 'p' || tag === 'div') && closing))) cell.text += '\n';
    }
    if (!text(src.slice(at))) return null;
    return rows.filter((r) => r.length).map((r) => r.map((c) => {
      const lines = decodeEntities(c.text.replace(/&nbsp;/gi, ' ')).split(/\r?\n/).map((l) => l.trim());
      while (lines.length && !lines[0]) lines.shift();
      while (lines.length && !lines[lines.length - 1]) lines.pop();
      return { align: c.align, colspan: c.colspan, lines };
    }));
  }

  const MAX_OTHER_VALUES = 5;
  const MAX_VALUE_TEXT = 200;

  /** A value as plain text on one line (the cells of an HTML table after each other). */
  function plainValue(text) {
    const rows = htmlTable(text);
    const t = rows ? rows.flat().map((c) => c.lines.join(' ')).filter(Boolean).join(', ') : String(text || '');
    return t.replace(/\s+/g, ' ').trim();
  }

  function shorten(t) {
    return t.length > MAX_VALUE_TEXT ? `${t.slice(0, MAX_VALUE_TEXT - 1)}…` : t;
  }

  /**
   * The values of <data>. A scope is { node, parent }: values are looked up in the innermost
   * element (a row, a group) first, then in those around it.
   */
  function templateData(dataNode) {
    const indexes = new Map();
    const indexOf = (node) => {
      let ix = indexes.get(node);
      if (!ix) {
        ix = new Map();
        for (const c of node.children) {
          const name = dataName(c.tag);
          for (const key of name === c.tag ? [name] : [name, c.tag]) {
            if (!ix.has(key)) ix.set(key, []);
            ix.get(key).push(c);
          }
        }
        indexes.set(node, ix);
      }
      return ix;
    };
    const find = (scope, name) => {
      for (let s = scope; s; s = s.parent) {
        const hit = indexOf(s.node).get(name);
        if (hit) return hit;
      }
      return [];
    };
    const used = new Set();
    const firstOf = new WeakMap(); // elements of one name in one place → the one written
    return {
      root: { node: dataNode, parent: null },
      /** Elements of that name in the innermost scope that has one. */
      find,
      /** { text } of a field, null when <data> has none: the first value, an empty one only when no other is there. */
      value(scope, name) {
        const found = find(scope, name);
        if (!firstOf.has(found)) {
          const all = found.filter((n) => !n.children.length);
          firstOf.set(found, all.find((n) => n.text.trim()) || all[0] || null);
        }
        const node = firstOf.get(found);
        return node ? { text: node.text, node } : null;
      },
      use(v) {
        used.add(v.node);
      },
      /**
       * What of the values is not written. variants: fields that carry different values, of which
       * the first is written (UYAP prints that one): [{ field, shown, others }]. unplaced: a value
       * of one of the document's fields, or one under a name that is not known, has no place at all.
       */
      report(fieldNames) {
        const variants = new Map();
        let unplaced = false;
        const nowhere = []; // [name, text] not written in its own element
        /** Written values under a node: name → texts in document order. */
        const walk = (node) => {
          const written = new Map();
          const add = (name, text) => (written.has(name) ? written.get(name).push(text) : written.set(name, [text]));
          for (const c of node.children) {
            if (c.children.length) for (const [name, texts] of walk(c)) for (const t of texts) add(name, t);
            else if (used.has(c)) add(dataName(c.tag), plainValue(c.text));
          }
          for (const c of node.children) {
            const t = c.children.length || used.has(c) ? '' : plainValue(c.text);
            const name = dataName(c.tag);
            if (!t || LAYOUT_FIELDS.has(name) || /^(true|false)$/i.test(t)) continue;
            if (/X[a-z]/.test(name)) unplaced = true; // a code that is not known
            else if (fieldNames.has(name) || fieldNames.has(c.tag)) {
              const texts = written.get(name);
              if (!texts) nowhere.push([name, t]);
              else if (!texts.includes(t)) {
                if (!variants.has(name)) variants.set(name, { field: name, shown: shorten(texts[0]), others: [] });
                const v = variants.get(name);
                if (v.others.length < MAX_OTHER_VALUES && !v.others.includes(shorten(t))) v.others.push(shorten(t));
              }
            }
          }
          return written;
        };
        // Written with the same value in another element: nothing is missing.
        const all = walk(dataNode);
        if (nowhere.some(([name, t]) => !(all.get(name) || []).includes(t))) unplaced = true;
        return { variants: [...variants.values()], unplaced };
      }
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Document
  // ---------------------------------------------------------------------------------------------

  /**
   * Parses content.xml text. `extras` may carry { verificationCode, signed }.
   * @returns {object} document description (see the end of this function)
   */
  function parseContentXml(xmlText, extras = {}) {
    const doc = parseXml(xmlText);
    const tpl = child(doc, 'template');
    if (!tpl) throw fail('UDF içeriği tanınmadı (template yok).', 'UDF_INVALID');
    const contentNode = child(tpl, 'content');
    const text = contentNode ? contentNode.text : '';
    const elementsNode = child(tpl, 'elements');
    if (!elementsNode) throw fail('UDF içeriği tanınmadı (elements yok).', 'UDF_INVALID');
    const styleRes = makeStyleResolver((child(tpl, 'styles') || { children: [] }).children.filter((c) => c.tag === 'style'));
    const elementsResolver = elementsNode.attrs.resolver || (styleRes.has('hvl-default') ? 'hvl-default' : '');
    const warnings = [];
    const unknown = new Set();
    const spent = { text: 0, blocks: 0, work: 0 };
    // Elements gone through and values read, also those that write nothing
    const step = (n = 1) => {
      spent.work += n;
      if (spent.work > LIMITS.work) throw tooBig();
    };
    const spend = (chars, blocks = 0) => {
      spent.text += chars;
      spent.blocks += blocks;
      if (spent.text > LIMITS.text || spent.blocks > LIMITS.blocks) throw tooBig();
    };

    const dataNode = child(tpl, 'data');
    const data = dataNode ? templateData(dataNode) : null;
    const rootScope = data ? data.root : null;
    const fieldNames = new Set();
    const collectFields = (node) => {
      for (const c of node.children) {
        if (c.attrs.fieldName) fieldNames.add(c.attrs.fieldName);
        collectFields(c);
      }
    };
    if (data) collectFields(elementsNode);

    // Page
    const pf = child(child(tpl, 'properties'), 'pageFormat');
    const pa = pf ? pf.attrs : {};
    const sizeCode = num(pa.mediaSizeName, 1);
    let size = PAGE_SIZES[sizeCode];
    if (!size) {
      warnings.push(`Bilinmeyen kâğıt boyutu kodu (${pa.mediaSizeName}); A4 kullanıldı.`);
      size = PAGE_SIZES[1];
    }
    const landscape = pa.paperOrientation !== undefined && num(pa.paperOrientation) === 0;
    const page = {
      size: size.name,
      landscape,
      width: landscape ? size.height : size.width,
      height: landscape ? size.width : size.height,
      margins: {
        left: num(pa.leftMargin, 42.5),
        right: num(pa.rightMargin, 42.5),
        top: num(pa.topMargin, 42.5),
        bottom: num(pa.bottomMargin, 42.5)
      },
      headerOffset: num(pa.headerFOffset, 20),
      footerOffset: num(pa.footerFOffset, 20)
    };

    function slice(attrs) {
      const so = num(attrs.startOffset, 0);
      const len = num(attrs.length, 0);
      const t = text.slice(so, so + len);
      spend(t.length);
      return t;
    }

    function charStyle(runAttrs, paraAttrs) {
      const out = {};
      for (const key of CHAR_KEYS) {
        let v = runAttrs[key];
        if (v === undefined || v === '') v = styleRes.fromStyle(runAttrs.resolver, key);
        if (v === undefined || v === '') v = paraAttrs[key];
        if (v === undefined || v === '') v = styleRes.fromStyle(paraAttrs.resolver, key);
        if (v === undefined || v === '') v = styleRes.fromStyle(elementsResolver, key);
        out[key] = v;
      }
      return {
        family: out.family || 'Times New Roman',
        size: within(num(out.size, 12), 1, 400),
        bold: bool(out.bold) === true,
        italic: bool(out.italic) === true,
        underline: bool(out.underline) === true,
        color: color(out.foreground) || [0, 0, 0]
      };
    }

    function paraStyle(attrs) {
      const out = {};
      for (const key of PARA_KEYS) {
        let v = attrs[key];
        if (v === undefined || v === '') v = styleRes.fromStyle(attrs.resolver, key);
        if (v === undefined || v === '') v = styleRes.fromStyle(elementsResolver, key);
        out[key] = v;
      }
      return {
        align: num(out.Alignment, 0),
        leftIndent: num(out.LeftIndent, 0),
        rightIndent: num(out.RightIndent, 0),
        firstLineIndent: num(out.FirstLineIndent, 0),
        hanging: num(out.Hanging, 0),
        // Never negative: a paragraph would be drawn over the ones before it, or above the page
        spaceAbove: Math.max(0, num(out.SpaceAbove, 0)),
        spaceBelow: Math.max(0, num(out.SpaceBelow, 0)),
        lineSpacing: Math.max(0, num(out.LineSpacing, 0)),
        tabs: tabSet(out.TabSet)
      };
    }

    // List counters: ListId → level → last number
    const counters = new Map();

    function listInfo(attrs) {
      const numbered = bool(attrs.Numbered) === true;
      const bulleted = bool(attrs.Bulleted) === true;
      if (!numbered && !bulleted) return null;
      const level = Math.max(1, num(attrs.ListLevel, 1));
      const id = attrs.ListId || '_';
      const type = attrs[`SecListTypeLevel${level}`] || (numbered ? attrs.NumberType : attrs.BulletType) || (numbered ? 'NUMBER_TYPE_NUMBER_DOT' : 'BULLET_TYPE_ELLIPSE');
      if (!counters.has(id)) counters.set(id, new Map());
      const lv = counters.get(id);
      let n;
      const setTo = num(attrs.NumberSetted);
      if (setTo !== null) n = setTo + 1;
      else n = (lv.get(level) || 0) + 1;
      lv.set(level, n);
      for (const k of [...lv.keys()]) if (k > level) lv.delete(k);
      return { level, marker: listMarker(type, n, level) };
    }

    /** Whether a field under these nodes has a value in the scope. */
    function hasValue(nodes, scope) {
      return nodes.some((n) => {
        step();
        const name = n.attrs.fieldName;
        if (name && n.attrs.fieldType !== '2' && !LAYOUT_FIELDS.has(name)) {
          const v = data.value(scope, name);
          if (v && v.text.trim()) return true;
        }
        return hasValue(n.children, scope);
      });
    }

    /**
     * The elements of <data> a group of the template stands for, as scopes: one per repetition;
     * the scope itself when there is none but a field of the group has a value; [] when the group
     * is left out.
     */
    function groupScopes(name, nodes, scope) {
      const found = data.find(scope, name);
      if (found.length) return found.map((node) => ({ node, parent: scope }));
      return hasValue(nodes, scope) ? [scope] : [];
    }

    /** Runs of one paragraph; template fields cut into several elements are shown once. */
    function paragraphRuns(pNode, scope) {
      const runs = [];
      // Of the template's fields in this paragraph
      const state = { label: false, hiddenLabel: false, value: false, lineEnd: null };
      const push = (t, a) => {
        if (!t) return;
        if (state.lineEnd) {
          if (runs.length) runs.push({ type: 'text', text: '\n', style: state.lineEnd });
          state.lineEnd = null;
        }
        runs.push({ type: 'text', text: t, style: charStyle(a, pNode.attrs) });
      };
      const pushField = (name, a, at) => {
        let t = slice(a);
        step();
        const v = data.value(at, name);
        if (a.fieldType === '2') {
          // A label of the template, shown when <data> says so
          if (v && !/^false$/i.test(v.text.trim())) {
            state.label = true;
            push(t, a);
          } else state.hiddenLabel = true;
          return false;
        }
        if (LAYOUT_FIELDS.has(name)) {
          if (name === 'eol' ? !(v && /^false$/i.test(v.text.trim())) : name === 'ceol' && v && /^true$/i.test(v.text.trim())) state.lineEnd = charStyle(a, pNode.attrs);
          return true;
        }
        if (!v) {
          // No value: the text is the field's name, left out. Any other text is content.
          const word = t.trim().toLowerCase();
          const own = name.toLowerCase();
          // (A number is never a piece of the name, though the name may hold it)
          if (word && (!/[a-zçğıöşü]/.test(word) || (!own.includes(word) && !word.includes(own) && !/^[a-z]+(?:[A-Z][a-z]*)+$/.test(t.trim())))) {
            state.value = true;
            push(t, a);
          }
          else if (!word) push(t, a);
          return false;
        }
        data.use(v);
        t = v.text;
        step(t.length);
        if (t.trim()) state.value = true;
        const rows = htmlTable(t);
        if (rows) {
          if (rows.some((r) => r.some((c) => c.lines.length))) runs.push({ type: 'table', rows, style: charStyle(a, pNode.attrs) });
          return true;
        }
        if (a.isList === 'true' && t.includes('||')) t = t.split('||').filter((x) => x.trim()).join('\n');
        push(t, a);
        return true;
      };
      const write = (nodes, at, inGroup) => {
        let lastField = null;
        for (let i = 0; i < nodes.length; i++) {
          const r = nodes[i];
          step();
          const a = r.attrs;
          const fieldName = a.fieldName || '';
          if (data && !inGroup && a.fieldGroupName) {
            let end = i + 1;
            while (end < nodes.length && nodes[end].attrs.fieldGroupName === a.fieldGroupName) end++;
            const group = nodes.slice(i, end);
            groupScopes(a.fieldGroupName, group, at).forEach((g, k) => {
              if (k) state.lineEnd = charStyle(a, pNode.attrs);
              write(group, g, true);
            });
            i = end - 1;
            lastField = null;
            continue;
          }
          if (r.tag === 'image') {
            lastField = null;
            const dataB64 = a.imageData || '';
            runs.push({
              type: 'image',
              data: dataB64,
              width: num(a.width, 0),
              height: num(a.height, 0)
            });
            continue;
          }
          if (r.tag !== 'content' && r.tag !== 'field' && r.tag !== 'space' && r.tag !== 'tab') {
            unknown.add(r.tag);
            push(slice(a), a);
            continue;
          }
          if (data && fieldName && (r.tag === 'field' || r.tag === 'space')) {
            if (lastField === fieldName) continue; // rest of a field that was already written
            lastField = pushField(fieldName, a, at) ? fieldName : null;
            continue;
          }
          if (!fieldName) lastField = null;
          push(slice(a) || (r.tag === 'tab' ? '\t' : ''), a);
        }
      };
      write(pNode.children, scope, false);
      // The paragraph's closing line break belongs to the paragraph, not to its text.
      for (let k = runs.length - 1; k >= 0; k--) {
        const run = runs[k];
        if (run.type !== 'text') break;
        if (run.text.endsWith('\n')) {
          run.text = run.text.slice(0, -1);
          break;
        }
        if (run.text !== '') break;
      }
      // Style of an empty paragraph (its height) comes from its first run.
      const lineStyle = runs.find((x) => x.type === 'text') ? runs.find((x) => x.type === 'text').style : charStyle({}, pNode.attrs);
      return {
        runs: runs.filter((x) => x.type !== 'text' || x.text !== ''),
        lineStyle,
        // "İCRA DOSYA BİLGİLERİ : …" of a case without one: the whole line is left out.
        leftOut: state.hiddenLabel && !state.label && !state.value
      };
    }

    /** A table from an HTML value: no borders, columns of equal width. */
    function valueTable(run, style) {
      spend(0, run.rows.reduce((n, r) => n + 1 + r.length, 0));
      const plain = { ...style, leftIndent: 0, rightIndent: 0, firstLineIndent: 0, hanging: 0, spaceAbove: 0, spaceBelow: 0, tabs: null };
      return {
        type: 'table',
        border: 'none',
        columnWidths: null,
        rows: run.rows.map((r) => ({
          height: 0,
          cells: r.map((c) => ({
            width: null,
            colspan: c.colspan,
            blocks: c.lines.map((text) => ({ type: 'paragraph', style: { ...plain, align: c.align }, list: null, runs: text ? [{ type: 'text', text, style: run.style }] : [], lineStyle: run.style }))
          }))
        }))
      };
    }

    /** A paragraph as blocks: one; none when the template leaves it out; more around a table in it. */
    function paragraph(pNode, scope) {
      const { runs, lineStyle, leftOut } = paragraphRuns(pNode, scope);
      if (leftOut) return [];
      spend(runs.reduce((s, r) => s + (r.type === 'text' ? r.text.length : 1), 0), 1);
      const style = paraStyle(pNode.attrs);
      const list = listInfo(pNode.attrs);
      if (!runs.some((r) => r.type === 'table')) return [{ type: 'paragraph', style, list, runs, lineStyle }];
      const blocks = [];
      let part = [];
      const flush = () => {
        if (part.some((r) => r.type === 'image' || r.text.trim())) blocks.push({ type: 'paragraph', style, list: blocks.length ? null : list, runs: part, lineStyle });
        part = [];
      };
      for (const r of runs) {
        if (r.type !== 'table') {
          part.push(r);
          continue;
        }
        flush();
        blocks.push(valueTable(r, style));
      }
      flush();
      return blocks;
    }

    function blocksOf(node, scope) {
      const blocks = [];
      const kids = node.children;
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i];
        if (c.tag === 'paragraph') {
          if (!data || !c.attrs.GroupName) {
            blocks.push(...paragraph(c, scope));
            continue;
          }
          // Paragraphs of one group are written together, once per element of it.
          let end = i + 1;
          while (end < kids.length && kids[end].tag === 'paragraph' && kids[end].attrs.GroupName === c.attrs.GroupName) end++;
          const group = kids.slice(i, end);
          for (const g of groupScopes(c.attrs.GroupName, group, scope)) for (const p of group) blocks.push(...paragraph(p, g));
          i = end - 1;
        } else if (c.tag === 'table') blocks.push(table(c, scope));
        else if (c.tag === 'page-break') blocks.push({ type: 'pageBreak' });
        else if (c.tag === 'header' || c.tag === 'footer') continue;
        else {
          unknown.add(c.tag);
          const inner = blocksOf(c, scope);
          if (inner.length) blocks.push(...inner);
          else if (c.attrs.startOffset !== undefined) {
            const t = slice(c.attrs).replace(/\n$/, '');
            if (t) blocks.push({ type: 'paragraph', style: paraStyle({}), list: null, runs: [{ type: 'text', text: t, style: charStyle(c.attrs, {}) }], lineStyle: charStyle(c.attrs, {}) });
          }
        }
      }
      return blocks;
    }

    /** The rows of a template's table with their scopes: data rows once per element of their name. */
    function tableRows(tNode, scope) {
      const rows = tNode.children.filter((r) => r.tag === 'row');
      const found = data && tNode.attrs.tableName ? data.find(scope, tNode.attrs.tableName) : [];
      if (!found.length) return rows.map((row) => ({ row, scope }));
      const out = [];
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].attrs.rowType !== 'dataRow') {
          out.push({ row: rows[i], scope });
          continue;
        }
        let end = i + 1;
        while (end < rows.length && rows[end].attrs.rowType === 'dataRow') end++;
        // Rows of the template that share a name are filled from the same element.
        const byRowName = new Map();
        for (const r of rows.slice(i, end)) {
          const same = byRowName.get(r.attrs.rowName);
          if (same) same.push(r);
          else byRowName.set(r.attrs.rowName, [r]);
        }
        const named = (name) => byRowName.get(name) || [];
        for (const t of found) {
          for (const c of t.children) {
            const own = named(dataName(c.tag));
            step();
            for (const row of own.length ? own : named(c.tag)) {
              spend(0, 1);
              out.push({ row, scope: { node: c, parent: { node: t, parent: scope } } });
            }
          }
        }
        i = end - 1;
      }
      return out;
    }

    function widthsOf(v) {
      const w = String(v || '').split(/[,;\s]+/).map((x) => num(x)).filter((x) => x !== null && x > 0);
      return w.length ? w : null;
    }

    function table(tNode, scope) {
      spend(0, 1);
      const rows = tableRows(tNode, scope).map(({ row, scope: at }) => ({
        height: num(row.attrs.height, 0),
        columnWidths: widthsOf(row.attrs.columnSpans),
        cells: row.children
          .filter((c) => c.tag === 'cell' && (spend(0, 1), true))
          .map((c) => ({
            width: num(c.attrs.width, null),
            colspan: spanOf(num(c.attrs.colspan, num(c.attrs.columnSpan, 1))),
            blocks: blocksOf(c, at)
          }))
      }));
      const border = tNode.attrs.border || '';
      // UYAP prints the text right at the cell's edges; the paragraphs carry their own indents.
      return { type: 'table', cellPadding: { x: 0, y: 0.5 }, border: border === 'borderNone' ? 'none' : 'all', columnWidths: widthsOf(tNode.attrs.columnSpans || tNode.attrs.columnWidths || tNode.attrs.widths), rows };
    }

    const header = child(elementsNode, 'header');
    const footer = child(elementsNode, 'footer');
    const body = blocksOf(elementsNode, rootScope);
    const headerBlocks = header ? blocksOf(header, rootScope) : [];
    const footerBlocks = footer ? blocksOf(footer, rootScope) : [];

    let pageNumber = null;
    if (footer && footer.attrs['pageNumber-spec']) {
      const fa = footer.attrs;
      const spec = fa['pageNumber-spec'];
      const withTotal = /2120$/.test(spec);
      if (!/^BSP32_(2120|72)$/.test(spec)) warnings.push(`Sayfa numarası biçimi tanınmadı (${spec}); yalnızca numara yazıldı.`);
      pageNumber = {
        withTotal,
        separator: fa['pageNumber-seperator'] || fa['pageNumber-separator'] || '/',
        prefix: fa['pageNumber-foreStr'] || '',
        start: num(fa['pageNumber-pageStartNumStr'], 1),
        family: fa['pageNumber-fontFace'] || 'Arial',
        size: num(fa['pageNumber-fontSize'], 11),
        bold: bool(fa['pageNumber-fontBold']) === true,
        italic: bool(fa['pageNumber-fontItalic']) === true,
        color: color(fa['pageNumber-color']) || [0, 0, 0]
      };
    }

    const webIdNode = child(tpl, 'webID');
    const webId = webIdNode && webIdNode.attrs.id ? webIdNode.attrs.id : '';

    // Not everything in <data> could be placed: the caller keeps the original.
    const left = data ? data.report(fieldNames) : { variants: [], unplaced: false };
    const incomplete = left.unplaced ? 'Şablondaki bazı alan değerleri PDF’te yer almıyor' : '';
    if (incomplete) warnings.push(`${incomplete}.`);
    for (const tag of unknown) warnings.push(`Tanınmayan öğe düz metin olarak yazıldı: <${tag}>`);

    return {
      formatId: tpl.attrs.format_id || '',
      page,
      header: header ? { startPage: Math.max(1, num(header.attrs.startPage, 1)), blocks: headerBlocks } : null,
      footer: footer ? { blocks: footerBlocks, pageNumber } : null,
      body,
      webId,
      verificationCode: extras.verificationCode || '',
      signed: Boolean(extras.signed),
      // Why not everything of the document is described here ('' when it is)
      incomplete,
      // Fields of the template with different values: the first is written (see templateData.report)
      variants: left.variants,
      warnings
    };
  }

  /** documentproperties.xml → { key: value } */
  function parseProperties(xmlText) {
    const out = {};
    const doc = parseXml(xmlText);
    const props = child(doc, 'properties');
    if (props) for (const e of props.children) if (e.tag === 'entry' && e.attrs.key) out[e.attrs.key] = e.text.trim();
    return out;
  }

  // UYAP's codes are letters and digits; anything else in the file is not put into a link
  const CODE = /^[A-Za-z0-9+/=_-]{1,64}$/;

  /** Whether the bytes are a UDF (a ZIP archive with content.xml at its root). */
  function looksLikeUdf(bytes) {
    try {
      return zipReader().listZipEntries(bytes).some((e) => e.name === 'content.xml');
    } catch {
      return false;
    }
  }

  /** Reads a UDF file (bytes) into a document description. */
  async function parseUdf(bytes) {
    const zr = zipReader();
    let entries;
    try {
      entries = zr.listZipEntries(bytes);
    } catch (err) {
      throw fail('UDF dosyası açılamadı (ZIP değil ya da bozuk).', 'UDF_INVALID');
    }
    const byName = new Map(entries.map((e) => [e.name, e]));
    const contentEntry = byName.get('content.xml');
    if (!contentEntry) throw fail('UDF dosyasında content.xml yok.', 'UDF_INVALID');
    const contentBytes = await zr.readZipEntry(bytes, contentEntry, { maxEntrySize: LIMITS.content });
    const xml = new TextDecoder('utf-8').decode(contentBytes);
    let verificationCode = '';
    const propsEntry = byName.get('documentproperties.xml');
    if (propsEntry) {
      try {
        const props = parseProperties(new TextDecoder('utf-8').decode(await zr.readZipEntry(bytes, propsEntry, { maxEntrySize: 1024 * 1024 })));
        verificationCode = CODE.test(props.uyapdogrulamakodu || '') ? props.uyapdogrulamakodu : '';
      } catch {
        verificationCode = '';
      }
    }
    const signed = byName.has('sign.sgn');
    const others = entries.filter((e) => !e.dir && !['content.xml', 'documentproperties.xml', 'sign.sgn'].includes(e.name)).map((e) => e.name);
    const parsed = parseContentXml(xml, { verificationCode, signed });
    parsed.otherEntries = others;
    // UYAP's editor could show another text than the one read here: the PDF does not stand for the file
    let differs = zr.directoryDisagreement(bytes);
    // Every file of it is read to its end: one that cannot be may hide another behind its false size
    let inAll = 0;
    for (const e of differs ? [] : entries) {
      if (e === contentEntry || e.dir) continue;
      inAll += e.size;
      if (inAll > LIMITS.content) differs = 'içindeki dosyalar çok büyük';
      else await zr.readZipEntry(bytes, e, { maxEntrySize: LIMITS.content }).catch(() => { differs = 'içindeki bir dosya açılamıyor'; });
      if (differs) break;
    }
    if (differs) {
      const why = `UDF dosyasının yapısı olağan değil (${differs}); UYAP editöründe görünen içerik PDF’tekinden farklı olabilir`;
      parsed.warnings.push(`${why}.`);
      parsed.incomplete = parsed.incomplete || why;
    }
    return parsed;
  }

  const exported = { LIMITS, parseUdf, parseContentXml, parseProperties, parseXml, looksLikeUdf, listMarker, toRoman, toLetters, PAGE_SIZES };
  ns.udfParser = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
