/**
 * Turns text, XML, HTML and spreadsheet files into the document description that udf-pdf.js lays
 * out (paragraphs, tables, pictures), so every converted file gets the same embedded, searchable
 * fonts as the UDF copies. Also makes the placeholder page for files that cannot go into a PDF.
 *
 *  - Text: the encoding is found from a byte order mark, else UTF-8 when the bytes are valid
 *    UTF-8, else Windows-1254 (Turkish). Lines are kept, in a monospaced font.
 *  - XML: indented by its structure (well-formed or not); otherwise as text.
 *  - HTML: a simplified view (headings, paragraphs, lists, tables — nested too —, bold, italic,
 *    underline, alignment, pictures embedded as data: URLs). The page is never run: scripts,
 *    styles and anything loaded from elsewhere are ignored. UYAP's HTML (a page wrapped in another
 *    page, layout tables) is handled.
 *  - Spreadsheets (XLSX, XLS, CSV; read with SheetJS): every visible sheet in full, hidden rows and
 *    columns left out, the values as Excel shows them, merged cells across columns kept. "Fit"
 *    (default) uses landscape pages and a smaller font (down to 6 pt) so the columns fit; when
 *    they still do not, the columns are split over consecutive tables. "Actual" keeps 9 pt and
 *    splits the columns. The header row is repeated on every page.
 *
 * Pure (no DOM): runs in Node (tests) and in the extension.
 */
(function initKatipDocConvert(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const A4 = { width: 595.28, height: 841.89 };
  const BASE = { family: 'Arial', size: 10, bold: false, italic: false, underline: false, color: [0, 0, 0] };
  const MONO = { ...BASE, family: 'Courier New', size: 9 };
  const PARA = { align: 0, leftIndent: 0, rightIndent: 0, firstLineIndent: 0, hanging: 0, spaceAbove: 0, spaceBelow: 0, lineSpacing: 0, tabs: [] };

  // -----------------------------------------------------------------------------------------------
  // Document description helpers
  // -----------------------------------------------------------------------------------------------

  function para(runs, style = {}, lineStyle = BASE) {
    const list = Array.isArray(runs) ? runs : [{ type: 'text', text: String(runs), style: lineStyle }];
    return { type: 'paragraph', style: { ...PARA, ...style }, list: null, runs: list, lineStyle };
  }

  function textRun(text, style) {
    return { type: 'text', text, style };
  }

  /**
   * @param {object} opts { landscape?, margins? (pt), pageNumbers? (default true), incomplete? }
   */
  function makeDoc(body, opts = {}) {
    const landscape = Boolean(opts.landscape);
    const m = opts.margins === undefined ? 42.5 : opts.margins;
    const footer = opts.pageNumbers === false
      ? null
      : {
          blocks: [],
          pageNumber: { withTotal: true, separator: '/', prefix: '', start: 1, family: 'Arial', size: 8, bold: false, italic: false, color: [0.35, 0.35, 0.35] }
        };
    return {
      page: {
        size: 'A4',
        landscape,
        width: landscape ? A4.height : A4.width,
        height: landscape ? A4.width : A4.height,
        margins: { left: m, right: m, top: m, bottom: m },
        headerOffset: 20,
        footerOffset: 14
      },
      header: null,
      footer,
      body: body.length ? body : [para('')],
      webId: '',
      verificationCode: '',
      signed: false,
      warnings: [],
      // What of the file is not in this description ('' when nothing): its original must be kept.
      incomplete: opts.incomplete || ''
    };
  }

  // -----------------------------------------------------------------------------------------------
  // Text
  // -----------------------------------------------------------------------------------------------

  /** A text without the spaces and line ends at its end, in one pass however many there are. */
  function trimEnds(text) {
    let n = text.length;
    while (n && (text[n - 1] === ' ' || text[n - 1] === '\n')) n -= 1;
    return text.slice(0, n);
  }

  /**
   * UTF-8 or the Turkish Windows code page, when the file does not tell: a text with a letter cut off or a
   * stray byte in it is still UTF-8 when its other letters read as such.
   */
  function utf8OrTurkish(b) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch {
      const t = new TextDecoder('utf-8').decode(b);
      let bad = 0;
      let good = 0;
      for (let i = 0; i < t.length; i += 1) {
        const c = t.charCodeAt(i);
        if (c === 0xfffd) bad += 1;
        else if (c > 0x7f) good += 1;
      }
      return good > bad * 10 ? t : new TextDecoder('windows-1254').decode(b);
    }
  }

  function decodeText(input, hintCharset = '') {
    const b = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
    const hint = String(hintCharset || '').toLowerCase();
    // (Some files say so and are not: looked at like one that says nothing)
    if (hint && !/utf-?8/.test(hint)) {
      try {
        return new TextDecoder(hint).decode(b);
      } catch {
        /* unknown label: fall through */
      }
    }
    return utf8OrTurkish(b);
  }

  function linesToBlocks(text, style = MONO) {
    const lines = String(text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
    while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
    return lines.map((line) => para(line.length ? [textRun(line, style)] : [], {}, style));
  }

  function textToDoc(bytes) {
    return makeDoc(linesToBlocks(decodeText(bytes)));
  }

  // -----------------------------------------------------------------------------------------------
  // Lenient markup reader (HTML and XML); nothing is ever run
  // -----------------------------------------------------------------------------------------------

  const NAMED = {
    nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", copy: '©', reg: '®', deg: '°',
    ccedil: 'ç', Ccedil: 'Ç', ouml: 'ö', Ouml: 'Ö', uuml: 'ü', Uuml: 'Ü', iacute: 'í', eacute: 'é',
    aacute: 'á', acirc: 'â', Acirc: 'Â', icirc: 'î', ucirc: 'û', ndash: '–', mdash: '—', hellip: '…',
    laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·',
    euro: '€', times: '×', sect: '§', para: '¶', shy: '',
    scedil: 'ş', Scedil: 'Ş', gbreve: 'ğ', Gbreve: 'Ğ', Idot: 'İ', imath: 'ı', inodot: 'ı', Icirc: 'Î', Ucirc: 'Û',
    ecirc: 'ê', egrave: 'è', agrave: 'à', ocirc: 'ô', auml: 'ä', Auml: 'Ä', szlig: 'ß', ntilde: 'ñ', sbquo: '‚',
    bdquo: '„', lsaquo: '‹', rsaquo: '›', trade: '™', permil: '‰', plusmn: '±', frac12: '½', frac14: '¼', frac34: '¾',
    sup2: '²', sup3: '³', ordm: 'º', ordf: 'ª', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '', zwj: '', rarr: '→', larr: '←'
  };
  // Numbers 128–159 mean the letters of the Windows code page, as in a browser
  const WIN = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

  function decodeEntities(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);?/gi, (m, e) => {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        if (cp >= 128 && cp < 160) return WIN[cp - 128];
        return cp > 0 && cp < 0x110000 ? String.fromCodePoint(cp) : '';
      }
      return Object.prototype.hasOwnProperty.call(NAMED, e) ? NAMED[e] : m;
    });
  }

  const VOID = new Set(['br', 'img', 'hr', 'meta', 'link', 'input', 'col', 'area', 'base', 'wbr', 'source', 'param', 'embed', 'track', 'keygen']);
  const RAW = new Set(['script', 'style', 'textarea', 'title', 'noscript', 'iframe', 'object', 'template', 'svg']);

  const HEAD_PARTS = new Set(['head', 'meta', 'link', 'title', 'style', 'script', 'base', 'noscript', 'template']);
  const TABLE_PARTS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption']);

  // Elements deeper than this stand beside each other, as in a browser
  const MAX_DEPTH = 400;

  /**
   * Reads the marks of a page from left to right: next(from) → { index, end, cdata? | close? | open?, attrs?,
   * selfClosing? } or null. Written by hand, for every character is to be read once: with one regular
   * expression a tag of a few dozen attributes that is never closed kept the browser busy without end.
   */
  function markReader(src, html = true) {
    // What is not found from one place on is not found from a later one either
    const missing = new Set();
    const find = (what, from) => {
      if (missing.has(what)) return -1;
      const at = src.indexOf(what, from);
      if (at < 0) missing.add(what);
      return at;
    };
    const closeRe = /<\/\s*([A-Za-z][\w:.-]*)\s*>/y;
    const nameRe = /[A-Za-z][\w:.-]*/y;
    const wordRe = /[^\s=>/]+/y;
    const valueRe = /[^\s>]+/y;
    const spaceRe = /\s*/y;
    const take = (re, at) => {
      re.lastIndex = at;
      const m = re.exec(src);
      return m ? m[0] : '';
    };
    const openTag = (index) => {
      const name = take(nameRe, index + 1);
      if (!name) return null;
      let p = index + 1 + name.length;
      // “<ad@ornek.com>” is text
      if (p < src.length && !/[\s/>]/.test(src[p])) return null;
      const attrs = [];
      for (;;) {
        p += take(spaceRe, p).length;
        if (p >= src.length) return { unfinished: true };
        if (src[p] === '>') return { index, end: p + 1, open: name, attrs, selfClosing: false };
        if (src[p] === '/' || src[p] === '=') {
          const slash = src[p] === '/';
          p += 1;
          const gap = take(spaceRe, p).length;
          if (slash && src[p + gap] === '>') return { index, end: p + gap + 1, open: name, attrs, selfClosing: true };
          continue;
        }
        const attr = take(wordRe, p);
        p += attr.length;
        const eq = p + take(spaceRe, p).length;
        if (src[eq] !== '=') {
          attrs.push([attr, '']);
          continue;
        }
        p = eq + 1;
        p += take(spaceRe, p).length;
        const quote = src[p] === '"' || src[p] === "'" ? src[p] : '';
        const stop = quote ? find(quote, p + 1) : -1;
        if (stop >= 0) {
          attrs.push([attr, src.slice(p + 1, stop)]);
          p = stop + 1;
        } else {
          const v = take(valueRe, p);
          attrs.push([attr, v]);
          p += v.length;
        }
      }
    };
    return function next(from) {
      for (let at = src.indexOf('<', from); at >= 0; at = src.indexOf('<', at + 1)) {
        const c = src[at + 1];
        if (c === '!') {
          // “<!-->” and “<!--->” are whole comments in a page
          const short = html && /^<!--(-?)>/.exec(src.slice(at, at + 6));
          if (short) return { index: at, end: at + short[0].length };
          if (src.startsWith('<!--', at)) {
            const end = find('-->', at + 4);
            if (end >= 0) return { index: at, end: end + 3, comment: src.slice(at, end + 3) };
          } else if (src.startsWith('<![CDATA[', at)) {
            const end = find(']]>', at + 9);
            if (end >= 0) return { index: at, end: end + 3, cdata: src.slice(at + 9, end) };
          }
          const end = find('>', at + 2);
          if (end >= 0) return { index: at, end: end + 1 };
        } else if (c === '?') {
          // In a page it ends at the first “>”, whatever stands before it
          const mark = html ? '>' : '?>';
          const end = find(mark, at + 2);
          if (end >= 0) return { index: at, end: end + mark.length };
        } else if (c === '/') {
          closeRe.lastIndex = at;
          const m = closeRe.exec(src);
          if (m) return { index: at, end: closeRe.lastIndex, close: m[1] };
        } else {
          const tag = openTag(at);
          // A tag that is still open at the end of the page: the rest is text
          if (tag && tag.unfinished) return null;
          if (tag) return tag;
        }
      }
      return null;
    };
  }

  /** Parses markup into { tag, attrs, children } / { text } nodes, closing what is left open. */
  function parseMarkup(src, { html = true } = {}) {
    const rootNode = { tag: '#root', attrs: {}, children: [] };
    const stack = [rootNode];
    const top = () => stack[stack.length - 1];
    const next = markReader(src, html);
    let last = 0;
    let m;
    const leaveHead = () => {
      while (top().tag === 'head') stack.pop();
    };
    const addText = (t, raw = false) => {
      if (html && t && t.trim()) leaveHead();
      if (t) top().children.push({ text: raw ? t : decodeEntities(t) });
    };
    const closeTo = (names, within = []) => {
      for (let i = stack.length - 1; i > 0; i--) {
        if (names.includes(stack[i].tag)) {
          stack.length = i;
          return true;
        }
        if (within.includes(stack[i].tag)) return false;
        if (['table', 'body', 'html'].includes(stack[i].tag) && !names.includes('table')) return false;
      }
      return false;
    };
    while ((m = next(last))) {
      addText(src.slice(last, m.index));
      last = m.end;
      if (m.cdata !== undefined) {
        addText(m.cdata, true);
        continue;
      }
      if (m.close) {
        const name = html ? m.close.toLowerCase() : m.close;
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tag === name) {
            stack.length = i;
            break;
          }
          // An end with no start of its own in this cell does not end the table around it
          if (html && (TABLE_PARTS.has(name) ? stack[i].tag === 'table' : ['td', 'th', 'caption', 'table'].includes(stack[i].tag))) break;
        }
        continue;
      }
      if (!html && m.comment) {
        // The PDF of an XML file shows its text: what is noted in it is a part of it
        addText(m.comment, true);
        continue;
      }
      if (!m.open) continue; // comment, doctype, processing instruction
      const name = html ? m.open.toLowerCase() : m.open;
      const attrs = {};
      for (const [k, v] of m.attrs) attrs[html ? k.toLowerCase() : k] = decodeEntities(v);
      if (html) {
        // Implied ends of HTML elements (“</head>” need not be written).
        if (!HEAD_PARTS.has(name)) leaveHead();
        if (name === 'p') closeTo(['p'], ['td', 'th', 'li']);
        if (name === 'li') closeTo(['li'], ['ul', 'ol']);
        if (name === 'td' || name === 'th') closeTo(['td', 'th']);
        if (name === 'tr') closeTo(['tr']);
        if (['thead', 'tbody', 'tfoot'].includes(name)) closeTo(['thead', 'tbody', 'tfoot']);
        if (['div', 'table', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(name) && top().tag === 'p') stack.pop();
      }
      const node = { tag: name, attrs, children: [] };
      top().children.push(node);
      if (html && RAW.has(name)) {
        // Looked for in the page as it is: “İ” in lower case is two letters, which moves every place after it
        const closing = new RegExp(`</${name}`, 'gi');
        closing.lastIndex = last;
        const hit = closing.exec(src);
        const end = hit ? hit.index : -1;
        const stop = end < 0 ? src.length : end;
        // Shown by a browser that cannot show the object itself
        if (name === 'object' && inkLength(src.slice(last, stop).replace(/<[^<>]*>/g, ''))) node.shown = true;
        if (name === 'textarea' || name === 'title') node.children.push({ text: decodeEntities(src.slice(last, stop)) });
        last = end < 0 ? src.length : src.indexOf('>', end) + 1 || src.length;
        continue;
      }
      if (m.selfClosing || (html && VOID.has(name)) || stack.length > MAX_DEPTH) continue;
      stack.push(node);
    }
    addText(src.slice(last));
    return rootNode;
  }

  // -----------------------------------------------------------------------------------------------
  // XML
  // -----------------------------------------------------------------------------------------------

  function xmlToDoc(bytes) {
    const text = decodeText(bytes);
    let tree;
    try {
      tree = parseMarkup(text, { html: false });
    } catch {
      return makeDoc(linesToBlocks(text));
    }
    const lines = [];
    const esc = (v) => String(v).replace(/\s+/g, ' ');
    const open = (n) => `<${n.tag}${Object.entries(n.attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')}`;
    const walk = (node, depth) => {
      const pad = '  '.repeat(depth);
      for (const c of node.children) {
        if (c.text !== undefined) {
          const t = c.text.trim();
          if (t) lines.push(pad + esc(t));
          continue;
        }
        const kids = c.children.filter((k) => k.text === undefined || k.text.trim());
        if (!kids.length) lines.push(`${pad}${open(c)}/>`);
        else if (kids.length === 1 && kids[0].text !== undefined) lines.push(`${pad}${open(c)}>${esc(kids[0].text.trim())}</${c.tag}>`);
        else {
          lines.push(`${pad}${open(c)}>`);
          walk(c, depth + 1);
          lines.push(`${pad}</${c.tag}>`);
        }
      }
    };
    walk(tree, 0);
    if (!lines.length) return makeDoc(linesToBlocks(text));
    return makeDoc(lines.map((l) => para([textRun(l, MONO)], { leftIndent: 0 }, MONO)));
  }

  // -----------------------------------------------------------------------------------------------
  // HTML
  // -----------------------------------------------------------------------------------------------

  const SKIP = new Set(['head', 'script', 'style', 'noscript', 'iframe', 'object', 'embed', 'template', 'svg', 'canvas', 'video', 'audio', 'select', 'meta', 'link', 'title']);
  const BLOCK = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'blockquote', 'pre', 'form', 'fieldset', 'address', 'center', 'body', 'html', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'caption']);
  const HEADINGS = { h1: 16, h2: 14, h3: 12, h4: 11, h5: 10, h6: 10 };

  function styleProp(node, prop) {
    const st = (node.attrs && node.attrs.style) || '';
    const m = st.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i'));
    return m ? m[1].trim().toLowerCase() : '';
  }

  function alignOf(node, inherited) {
    const v = (node.attrs && node.attrs.align ? node.attrs.align.toLowerCase() : '') || styleProp(node, 'text-align');
    if (node.tag === 'center') return 1;
    if (v === 'center') return 1;
    if (v === 'right') return 2;
    if (v === 'justify') return 3;
    if (v === 'left') return 0;
    return inherited;
  }

  function lengthPt(v) {
    const m = String(v || '').trim().match(/^([\d.]+)\s*(px|pt|%)?$/i);
    if (!m) return null;
    const n = parseFloat(m[1]);
    if (m[2] === '%') return { pct: n };
    return { pt: m[2] === 'pt' ? n : n * 0.75 };
  }

  function dataImage(src) {
    const m = String(src || '').match(/^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i);
    return m ? m[2].replace(/\s+/g, '') : '';
  }

  /**
   * @param {object} tree  parseMarkup result
   * @param {object} tally added: characters written that are not in the file (list markers, alternative
   *                       texts); lost: something of the file that cannot be written was met
   */
  function htmlToBlocks(tree, tally = { added: 0, lost: false }) {
    let spentCells = 0;
    /** A number as the list writes it: 1, a, A, i, I. */
    function countAs(n, type) {
      if ((type === 'a' || type === 'A') && n > 0) {
        let t = '';
        for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) t = String.fromCharCode(97 + ((k - 1) % 26)) + t;
        return type === 'A' ? t.toUpperCase() : t;
      }
      if ((type === 'i' || type === 'I') && n > 0 && n < 4000) {
        let t = '';
        let k = n;
        for (const [v, r] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) while (k >= v) { t += r; k -= v; }
        return type === 'I' ? t.toUpperCase() : t;
      }
      return String(n);
    }

    function inlineStyle(node, st) {
      const out = { ...st };
      if (['b', 'strong', 'th'].includes(node.tag) || /bold|[6-9]00/.test(styleProp(node, 'font-weight'))) out.bold = true;
      if (['i', 'em', 'cite', 'var'].includes(node.tag) || styleProp(node, 'font-style') === 'italic') out.italic = true;
      if (['u', 'ins'].includes(node.tag) || /underline/.test(styleProp(node, 'text-decoration'))) out.underline = true;
      if (Object.prototype.hasOwnProperty.call(HEADINGS, node.tag)) {
        out.size = HEADINGS[node.tag];
        out.bold = true;
      }
      if (['code', 'tt', 'kbd', 'samp', 'pre'].includes(node.tag)) out.family = 'Courier New';
      if (node.attrs && node.attrs.class && /baslik/i.test(node.attrs.class)) out.bold = true;
      return out;
    }

    function walk(nodes, st, align, pre) {
      const blocks = [];
      let runs = []; // of the paragraph being written: text runs carry { pre } (kept as they are) or { br }
      const flush = () => {
        // Whitespace collapses as in a browser, across the ends of inline elements too: only at the start and
        // the end of a line it goes away. Non-breaking spaces stay.
        const cleaned = [];
        let open = false; // something other than white space stands before on this line
        for (const r of runs) {
          if (r.type !== 'text') {
            cleaned.push(r);
            open = true;
            continue;
          }
          let t = r.text;
          if (r.br) {
            for (let k = cleaned.length - 1; k >= 0 && cleaned[k].type === 'text' && !cleaned[k].pre; k -= 1) {
              cleaned[k].text = cleaned[k].text.replace(/ +$/, '');
              if (cleaned[k].text) break;
            }
            open = false;
          } else if (!r.pre) {
            t = t.replace(/[ \t\r\n\f]+/g, ' ');
            if (!open) t = t.replace(/^ /, '');
            if (t) open = !t.endsWith(' ');
          } else if (t) open = !/\n$/.test(t);
          if (t) cleaned.push({ ...r, text: t });
        }
        while (cleaned.length && cleaned[cleaned.length - 1].type === 'text' && !cleaned[cleaned.length - 1].text.trim()) cleaned.pop();
        if (cleaned.length && cleaned[cleaned.length - 1].type === 'text') {
          const lastRun = cleaned[cleaned.length - 1];
          lastRun.text = trimEnds(lastRun.text);
        }
        const out = cleaned.filter((r) => r.type !== 'text' || r.text).map((r) => (r.type === 'text' ? textRun(r.text.replace(/\u00a0/g, ' '), r.style) : r));
        if (out.some((r) => r.type !== 'text' || r.text.trim())) blocks.push(para(out, { align, spaceBelow: 2 }, st));
        runs = [];
      };
      // The nodes of one line of text; an inline element's stand in the same line, in its own style
      const write = (list, style, asIs) => {
        for (const n of list) {
          if (n.text !== undefined) {
            runs.push({ ...textRun(n.text, style), ...(asIs ? { pre: true } : {}) });
            continue;
          }
          if (SKIP.has(n.tag)) continue;
          if (n.tag === 'br') {
            runs.push({ ...textRun('\n', style), br: true });
            continue;
          }
          if (n.tag === 'img') {
            const data = dataImage(n.attrs.src);
            const w = lengthPt(n.attrs.width);
            const h = lengthPt(n.attrs.height);
            if (data && w && w.pt && h && h.pt) runs.push({ type: 'image', data, width: w.pt, height: h.pt });
            else {
              // A picture the file carries in itself but that cannot be drawn here
              if (/^\s*data:/i.test(n.attrs.src || '')) tally.lost = true;
              if (n.attrs.alt) {
                runs.push(textRun(`[${n.attrs.alt}]`, style));
                tally.added += inkLength(`[${n.attrs.alt}]`);
              }
            }
            continue;
          }
          if (n.tag === 'table') {
            flush();
            const t = tableOf(n, style, align);
            if (t) blocks.push(t);
            continue;
          }
          if (n.tag === 'hr') {
            flush();
            continue;
          }
          if (n.tag === 'ul' || n.tag === 'ol') {
            flush();
            blocks.push(...listOf(n, style, align, asIs));
            continue;
          }
          const childStyle = inlineStyle(n, style);
          if (BLOCK.has(n.tag) || HEADINGS[n.tag] || n.tag === 'li' || n.tag === 'tr') {
            flush();
            const inner = walk(n.children, childStyle, alignOf(n, align), asIs || n.tag === 'pre');
            if (HEADINGS[n.tag]) inner.forEach((b) => b.type === 'paragraph' && (b.style = { ...b.style, spaceAbove: 4, spaceBelow: 4 }));
            blocks.push(...inner);
            continue;
          }
          write(n.children, childStyle, asIs);
        }
      };
      write(nodes, st, pre);
      flush();
      return blocks;
    }

    /** The items of a list, numbered as a browser numbers them (start, value, type, reversed). */
    function listOf(list, st, align, pre) {
      const items = list.children.filter((c) => c.tag === 'li');
      const ordered = list.tag === 'ol';
      const back = ordered && list.attrs.reversed !== undefined;
      const whole = (v) => (/^\s*-?\d{1,9}\s*$/.test(String(v === undefined ? '' : v)) ? parseInt(v, 10) : null);
      let n = whole(list.attrs.start);
      if (n === null) n = back ? items.length : 1;
      const out = [];
      for (const li of items) {
        const own = whole(li.attrs.value);
        if (own !== null) n = own;
        const marker = ordered ? `${countAs(n, li.attrs.type || list.attrs.type)}. ` : '• ';
        n += back ? -1 : 1;
        tally.added += inkLength(marker);
        const inner = walk(li.children, inlineStyle(li, st), alignOf(li, align), pre);
        if (inner.length && inner[0].type === 'paragraph') {
          const indent = (b) => (b.style.leftIndent || 0) + 14;
          inner[0] = { ...inner[0], style: { ...inner[0].style, leftIndent: indent(inner[0]), hanging: 0, firstLineIndent: -10 }, runs: [textRun(marker, st), ...inner[0].runs] };
          for (let k = 1; k < inner.length; k++) if (inner[k].type === 'paragraph') inner[k] = { ...inner[k], style: { ...inner[k].style, leftIndent: indent(inner[k]) } };
        } else inner.unshift(para([textRun(marker, st)], { leftIndent: 4 }, st));
        out.push(...inner);
      }
      return out;
    }

    function rowsOf(table) {
      const rows = [];
      const visit = (n) => {
        for (const c of n.children || []) {
          if (c.tag === 'tr') rows.push(c);
          else if (['thead', 'tbody', 'tfoot'].includes(c.tag)) visit(c);
        }
      };
      visit(table);
      return rows;
    }

    function tableOf(node, st, align) {
      const rows = rowsOf(node);
      if (!rows.length) return null;
      const out = [];
      let widths = null;
      const empty = () => ({ width: null, colspan: 1, blocks: [para('', {}, st)], w: null });
      let carry = []; // column → rows a cell above still covers
      // A few cells over all rows and columns make millions of empty ones
      const room = (columns) => {
        spentCells += 1;
        if (spentCells > MAX_CELLS || columns > 2000) throw tooManyCells();
      };
      for (const tr of rows) {
        const cells = [];
        const below = carry.map((n) => Math.max(0, (n || 0) - 1));
        let col = 0;
        const cover = () => {
          for (; carry[col] > 0; col += 1) {
            room(col);
            cells.push(empty());
          }
        };
        let own = 0;
        for (const td of tr.children) {
          if (td.tag !== 'td' && td.tag !== 'th') continue;
          cover();
          room(col);
          own += 1;
          const colspan = Math.max(1, Math.min(50, parseInt(td.attrs.colspan, 10) || 1));
          const blocks = walk(td.children, inlineStyle(td, st), alignOf(td, alignOf(tr, align === 1 ? 0 : align)), false);
          cells.push({ width: null, colspan, blocks: blocks.length ? blocks : [para('', {}, st)], w: lengthPt(td.attrs.width || styleProp(td, 'width')) });
          const tall = td.attrs.rowspan === '0' ? rows.length : Math.max(1, Math.min(rows.length, parseInt(td.attrs.rowspan, 10) || 1));
          for (let k = 0; k < colspan; k += 1, col += 1) if (tall > 1) below[col] = Math.max(below[col] || 0, tall - 1);
        }
        cover();
        carry = below;
        if (own) out.push({ height: 0, cells });
      }
      if (!out.length) return null;
      // Every row gets the same number of columns.
      const nCols = Math.max(...out.map((r) => r.cells.reduce((s, c) => s + c.colspan, 0)));
      for (const r of out) {
        const have = r.cells.reduce((s, c) => s + c.colspan, 0);
        if (have < nCols) r.cells[r.cells.length - 1].colspan += nCols - have;
      }
      const first = out.find((r) => r.cells.length === nCols);
      if (first && first.cells.every((c) => c.w)) {
        const pts = first.cells.map((c) => (c.w.pct ? c.w.pct : c.w.pt));
        if (pts.every((v) => v > 0)) widths = pts;
      }
      const border = parseInt(node.attrs.border, 10) > 0 || /solid/.test(styleProp(node, 'border')) ? 'all' : 'none';
      return { type: 'table', border, columnWidths: widths, rows: out.map((r) => ({ height: 0, cells: r.cells.map(({ colspan, blocks }) => ({ width: null, colspan, blocks })) })) };
    }

    return walk(tree.children, BASE, 0, false);
  }

  /** Characters other than white space. */
  const inkLength = (text) => String(text || '').replace(/\s+/g, '').length;

  function blocksInk(blocks) {
    let n = 0;
    for (const b of blocks || []) {
      if (b.type === 'table') for (const r of b.rows) for (const c of r.cells) n += blocksInk(c.blocks);
      else for (const r of b.runs || []) if (r.type === 'text') n += inkLength(r.text);
    }
    return n;
  }

  /**
   * What of an HTML page did not get into the blocks, '' when nothing: text at a place a table or a
   * list has none, form values, drawings and pages carried in the file itself. Scripts, styles and
   * the page head are not content.
   */
  function htmlLoss(tree, blocks, tally) {
    let ink = 0;
    let lost = tally.lost;
    // Written like any other text here, a text struck out would read as valid
    let struck = false;
    const isStruck = (n) => ['s', 'strike', 'del'].includes(n.tag) || /line-through/.test(`${styleProp(n, 'text-decoration')} ${styleProp(n, 'text-decoration-line')}`);
    const visit = (nodes) => {
      for (const n of nodes) {
        if (n.text !== undefined) {
          ink += inkLength(n.text);
          continue;
        }
        const a = n.attrs || {};
        if (n.tag === 'svg' || n.tag === 'select' || (n.tag === 'iframe' && a.srcdoc)) lost = true;
        if (n.shown) lost = true;
        if (SKIP.has(n.tag) && [a.src, a.data].some((v) => /^\s*data:/i.test(v || ''))) lost = true;
        if (n.tag === 'input' && !/^(hidden|button|submit|reset|image)$/i.test(a.type || '') && (a.value || a.checked !== undefined)) lost = true;
        if (!SKIP.has(n.tag)) {
          const before = ink;
          visit(n.children);
          if (ink > before && n.attrs && isStruck(n)) struck = true;
        }
      }
    };
    visit(tree.children);
    if (ink > blocksInk(blocks) - tally.added) return 'HTML sayfasındaki bazı metinler PDF’e alınamadı';
    if (struck) return 'HTML sayfasındaki üstü çizili metin PDF’te çizgisiz görünüyor';
    return lost ? 'HTML sayfasındaki bazı görüntü, çizim ya da form değerleri PDF’e alınamadı' : '';
  }

  /** The text of a page, in the encoding it tells of itself. */
  function decodeHtml(bytes) {
    const head = new TextDecoder('latin1').decode((bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).subarray(0, 2048));
    // A page read byte by byte is no UTF-16, whatever it says: a browser takes it for UTF-8
    const cs = ((head.match(/charset\s*=\s*["']?([\w-]+)/i) || [])[1] || '').replace(/^(utf-?16.*|unicode.*|ucs-?2)$/i, 'utf-8');
    return decodeText(bytes, cs);
  }

  function htmlToDoc(bytes) {
    const tree = parseMarkup(decodeHtml(bytes), { html: true });
    const tally = { added: 0, lost: false };
    const body = htmlToBlocks(tree, tally);
    return makeDoc(body, { incomplete: htmlLoss(tree, body, tally) });
  }

  // -----------------------------------------------------------------------------------------------
  // Spreadsheets
  // -----------------------------------------------------------------------------------------------

  const TABLE_PAD = 4;
  const CHAR_EM = 0.55;

  // Cells of the pages' tables: two filled cells far apart make a sheet of billions of empty ones
  const MAX_CELLS = 300000;
  const tooManyCells = () => new Error('Tablo, PDF’e çevrilemeyecek kadar geniş bir alana yayılıyor.');

  /** The cells a sheet really has: [{ r, c, cell }] (not every place of its range). */
  function cellsOf(XLSX, ws) {
    const out = [];
    for (const [k, cell] of Object.entries(ws)) if (k[0] !== '!' && cell) out.push({ ...XLSX.utils.decode_cell(k), cell });
    return out;
  }

  /** Places under a merged cell, inside the sheet's filled part. */
  function coveredOf(ws, maxR, maxC) {
    const covered = new Set();
    let steps = 0;
    for (const m of ws['!merges'] || []) {
      const toR = Math.min(m.e.r, maxR);
      const toC = Math.min(m.e.c, maxC);
      steps += Math.max(0, toR - m.s.r + 1) * Math.max(0, toC - m.s.c + 1);
      if (steps > MAX_CELLS) throw tooManyCells();
      for (let r = m.s.r; r <= toR; r++) for (let c = m.s.c; c <= toC; c++) if (r !== m.s.r || c !== m.s.c) covered.add(`${r}:${c}`);
    }
    return covered;
  }

  const MONTHS = { January: 'Ocak', February: 'Şubat', March: 'Mart', April: 'Nisan', May: 'Mayıs', June: 'Haziran', July: 'Temmuz', August: 'Ağustos', September: 'Eylül', October: 'Ekim', November: 'Kasım', December: 'Aralık' };
  const DAYS = { Monday: ['Pazartesi', 'Pzt'], Tuesday: ['Salı', 'Sal'], Wednesday: ['Çarşamba', 'Çar'], Thursday: ['Perşembe', 'Per'], Friday: ['Cuma', 'Cum'], Saturday: ['Cumartesi', 'Cmt'], Sunday: ['Pazar', 'Paz'] };
  const TR_NAMES = new Map([
    ...Object.entries(MONTHS).flatMap(([en, tr]) => [[en.slice(0, 3), tr.slice(0, 3)], [en, tr]]),
    ...Object.entries(DAYS).flatMap(([en, [tr, short]]) => [[en, tr], [en.slice(0, 3), short]]),
    ['May', 'May']
  ]);

  /** A date's month and day in Turkish, unless its format names another language. */
  function trNames(z, text) {
    if (!/mmm|ddd/i.test(z) || /\[\$-(?!0*41f)[0-9a-f]+\]/i.test(z)) return text;
    return text.replace(/[A-Z][a-z]{2,8}/g, (w) => (w === 'May' && /mmmm/i.test(z) ? 'Mayıs' : TR_NAMES.get(w) || w));
  }

  /**
   * A cell's text as a Turkish Excel shows it. The table reader writes numbers and the short date (which
   * follow the computer's language) the American way: 05.03.2024 would read 3/5/24, 12.500 as 12,500.
   */
  function shownText(XLSX, cell, date1904 = false) {
    if (cell.t === 'z') return ''; // a formula with no result in the file is read as 0
    const as = (z) => XLSX.SSF.format(z, cell.v, { date1904 });
    const text = String(cell.w ?? (cell.v ?? ''));
    if (cell.t !== 'n' || typeof cell.v !== 'number') return text;
    const z = typeof cell.z === 'string' ? cell.z : '';
    if (z === 'm/d/yy' || z === 'm/d/yy h:mm') return as(z === 'm/d/yy' ? 'dd\\.mm\\.yyyy' : 'dd\\.mm\\.yyyy hh:mm');
    // The computer's own long date
    if (/^\[\$-f800\]/i.test(z)) return trNames('mmmm', as('d mmmm yyyy dddd'));
    if (z && XLSX.SSF.is_date(z)) {
      if (cell.w !== undefined) return trNames(z, text);
      // The reader does not know a date written with bare points (“dd.mm.yyyy”, as many programs write it) and
      // gives none: 05.03.2024 would stand as 45356
      try {
        return trNames(z, as(z.replace(/"[^"]*"|\\.|\.(?!0)/g, (m) => (m === '.' ? '\\.' : m))));
      } catch {
        return as('dd\\.mm\\.yyyy');
      }
    }
    return text.replace(/\d[\d.,]*/g, (n) => n.replace(/[.,]/g, (x) => (x === '.' ? ',' : '.')));
  }

  function sheetRowsOf(XLSX, ws, spent = { cells: 0 }, date1904 = false) {
    if (!ws || !ws['!ref']) return null;
    const range = XLSX.utils.decode_range(ws['!ref']);
    const hiddenCols = new Set((ws['!cols'] || []).map((c, i) => (c && c.hidden ? i : -1)).filter((i) => i >= 0));
    const hiddenRows = new Set((ws['!rows'] || []).map((r, i) => (r && r.hidden ? i : -1)).filter((i) => i >= 0));
    let maxR = -1;
    let maxC = -1;
    // The range a sheet tells of itself may be wrong: every filled cell counts
    let minR = range.s.r;
    let minC = range.s.c;
    for (const { r, c, cell } of cellsOf(XLSX, ws)) {
      if (cell.v !== undefined && cell.v !== null && String(cell.w ?? cell.v) !== '') {
        maxR = Math.max(maxR, r);
        maxC = Math.max(maxC, c);
        minR = Math.min(minR, r);
        minC = Math.min(minC, c);
      }
    }
    if (maxR < 0) return null;
    spent.cells += (maxR - minR + 1) * (maxC - minC + 1);
    if (!(spent.cells <= MAX_CELLS)) throw tooManyCells();
    const cols = [];
    for (let c = minC; c <= maxC; c++) if (!hiddenCols.has(c)) cols.push(c);
    const merges = new Map();
    const covered = coveredOf(ws, maxR, maxC);
    for (const m of ws['!merges'] || []) merges.set(`${m.s.r}:${m.s.c}`, m);
    const rows = [];
    for (let r = minR; r <= maxR; r++) {
      if (hiddenRows.has(r)) continue;
      const cells = [];
      for (const c of cols) {
        const cell = ws[XLSX.utils.encode_cell({ r, c })];
        const text = cell ? shownText(XLSX, cell, date1904) : '';
        const m = merges.get(`${r}:${c}`);
        const span = m ? cols.filter((x) => x >= m.s.c && x <= m.e.c).length : 1;
        cells.push({ c, text: covered.has(`${r}:${c}`) ? null : text, span, numeric: cell && cell.t === 'n' });
      }
      rows.push(cells);
    }
    // Column width: the sheet's own width, widened to the longest word in the column (so words are
    // not broken), at most 40 characters.
    const longest = cols.map(() => 0);
    for (const r of rows) {
      r.forEach((cell, i) => {
        if (cell.text && cell.span === 1) for (const w of cell.text.split(/\s+/)) longest[i] = Math.max(longest[i], Math.min(w.length, 40));
      });
    }
    const declared = cols.map((c) => {
      const info = (ws['!cols'] || [])[c];
      const wch = info && (info.wch || (info.wpx ? info.wpx / 7 : 0) || info.width);
      return Math.max(3, Math.min(40, wch || 9));
    });
    // Width candidates, widest first: whole words, words up to 14 characters, the sheet's widths.
    const candidates = [40, 14, 0].map((cap) => declared.map((w, i) => Math.max(w, Math.min(longest[i] + 1, cap))));
    return { cols, rows, widths: candidates[0], candidates };
  }

  /** Whether a sheet's header or footer has text besides its codes ("&P", "&\"Arial\"", "&9"). */
  const headerText = (t) => /[\p{L}\p{N}]/u.test(String(t || '').replace(/&amp;/g, '&').replace(/&"[^"]*"|&quot;[^&]*&quot;|&K[0-9A-F]{6}|&\d+|&./gi, ''));

  /** Drawings (pictures, charts, text boxes, notes) and header texts of an old workbook (BIFF). */
  function xlsExtras(XLSX, bytes) {
    const book = XLSX.CFB.find(XLSX.CFB.read(bytes, { type: 'array' }), '/Workbook') || XLSX.CFB.find(XLSX.CFB.read(bytes, { type: 'array' }), '/Book');
    const b = book && book.content ? new Uint8Array(book.content) : null;
    if (!b) return false;
    const u16 = (p) => b[p] | (b[p + 1] << 8);
    for (let p = 0; p + 4 <= b.length; p += 4 + u16(p + 2)) {
      const id = u16(p);
      const len = u16(p + 2);
      // OBJ: every object except the drop-down arrows of an automatic filter (type 0x14)
      if (id === 0x5d && len >= 6 && u16(p + 4) === 0x15 && u16(p + 8) !== 0x14) return true;
      // A chart on a sheet of its own
      if (id === 0x809 && len >= 4 && u16(p + 6) === 0x20) return true;
      if ((id === 0x14 || id === 0x15) && len > 3 && headerText(new TextDecoder(b[p + 6] & 1 ? 'utf-16le' : 'latin1').decode(b.subarray(p + 7, p + 4 + len)))) return true;
    }
    return false;
  }

  /**
   * What of a workbook is not in the PDF, '' when nothing. Hidden parts are left out on purpose (the
   * PDF shows what Excel shows), but they are content of the file, so its original must be kept.
   */
  function tableLoss(XLSX, wb, bytes) {
    const filled = (cell) => cell && cell.v !== undefined && cell.v !== null && String(cell.v) !== '';
    let hidden = false;
    let notes = false;
    let open = false;
    wb.SheetNames.forEach((name, i) => {
      const ws = wb.Sheets[name];
      if (!ws || !ws['!ref']) return;
      const sheetHidden = Boolean(wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[i] && wb.Workbook.Sheets[i].Hidden);
      const merged = ws['!merges'] || [];
      const cells = cellsOf(XLSX, ws);
      if (cells.length * merged.length > 50000000) throw tooManyCells();
      const isCovered = (r, c) => merged.some((m) => r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c && (r !== m.s.r || c !== m.s.c));
      for (const { r, c, cell } of cells) {
        if (cell.c && cell.c.length) notes = true;
        if (cell.f && (cell.t === 'z' || cell.v === undefined || cell.v === null)) open = true;
        if (!filled(cell)) continue;
        const col = (ws['!cols'] || [])[c];
        const row = (ws['!rows'] || [])[r];
        if (sheetHidden || (col && col.hidden) || (row && row.hidden) || cell.w === '' || isCovered(r, c)) hidden = true;
      }
    });
    if (hidden) return 'Tablodaki gizli sayfa, satır, sütun ya da hücreler PDF’e alınmadı';
    const parts = Array.isArray(wb.keys) ? wb.keys.map((k) => String(k).replace(/^\//, '')) : [];
    let drawn = parts.some((k) => /^xl\/(media|charts|chartsheets|diagrams|embeddings|comments|threadedComments)/i.test(k) || /^xl\/drawings\/drawing/i.test(k));
    for (const k of parts) {
      if (drawn || !/^xl\/worksheets\/[^/]+\.xml$/i.test(k)) continue;
      const f = wb.files[k] || wb.files[`/${k}`];
      const xml = f && f.content ? new TextDecoder().decode(new Uint8Array(f.content)) : '';
      for (const m of xml.matchAll(/<(?:odd|even|first)(?:Header|Footer)>([^<]*)</g)) if (headerText(m[1])) drawn = true;
    }
    if (!drawn && !parts.length && bytes[0] === 0xd0 && bytes[1] === 0xcf) drawn = xlsExtras(XLSX, bytes);
    if (drawn || notes) return 'Tablodaki resim, grafik, açıklama ya da üst/alt bilgi PDF’e alınmadı';
    return open ? 'Tabloda sonucu dosyaya kaydedilmemiş formüller var; bu hücreler PDF’te boş' : '';
  }

  function headerRowIndex(rows) {
    const width = rows.length ? rows[0].length : 0;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const cells = rows[i].filter((c) => c.text !== null);
      const filled = cells.filter((c) => c.text.trim());
      if (filled.length >= Math.max(2, Math.ceil(width / 2)) && filled.every((c) => !c.numeric)) return i;
    }
    return -1;
  }

  /** How many cells a workbook has (to decide before converting whether to ask the user). */
  function tableStats(XLSX, bytes) {
    const wb = XLSX.read(bytes, { type: 'array', dense: false, cellStyles: true, cellNF: true });
    let cells = 0;
    let sheets = 0;
    wb.SheetNames.forEach((name, i) => {
      const hidden = wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[i] && wb.Workbook.Sheets[i].Hidden;
      if (hidden) return;
      const ws = wb.Sheets[name];
      if (!ws || !ws['!ref']) return;
      const r = XLSX.utils.decode_range(ws['!ref']);
      cells += (r.e.r - r.s.r + 1) * (r.e.c - r.s.c + 1);
      sheets++;
    });
    return { sheets, cells };
  }

  /**
   * @param {object} XLSX   SheetJS
   * @param {object} opts   { mode: 'fit' | 'actual' }
   */
  function tableToDoc(XLSX, bytes, opts = {}) {
    const mode = opts.mode === 'actual' ? 'actual' : 'fit';
    // A CSV file is text: read with its Turkish letters, and its values left as they are (“2024/12” is no date)
    const wb = opts.csv
      ? XLSX.read(decodeText(bytes), { type: 'string', raw: true, dense: false })
      : XLSX.read(bytes, { type: 'array', dense: false, cellStyles: true, cellNF: true, bookFiles: true });
    const date1904 = Boolean(wb.Workbook && wb.Workbook.WBProps && wb.Workbook.WBProps.date1904);
    const pageW = A4.height - 2 * 28;
    const body = [];
    const spent = { cells: 0 };
    const visible = wb.SheetNames.filter((name, i) => !(wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[i] && wb.Workbook.Sheets[i].Hidden));
    for (const name of visible) {
      const data = sheetRowsOf(XLSX, wb.Sheets[name], spent, date1904);
      if (visible.length > 1 || !data) body.push(para([textRun(`Çalışma sayfası: ${name}`, { ...BASE, bold: true, size: 11 })], { spaceAbove: body.length ? 10 : 0, spaceBelow: 4 }));
      if (!data) {
        body.push(para([textRun('(boş)', { ...BASE, italic: true })]));
        continue;
      }
      let size = 9;
      if (mode === 'fit') {
        // The widest candidate that fits the page at 6 pt or more; otherwise the narrowest.
        const fits = (ws) => (pageW - ws.length * TABLE_PAD) / (ws.reduce((s, w) => s + w, 0) * CHAR_EM);
        data.widths = data.candidates.find((ws) => fits(ws) >= 6) || data.candidates[data.candidates.length - 1];
        size = Math.max(6, Math.min(9, fits(data.widths)));
      }
      size = Math.floor(size * 10) / 10;
      const colWidth = (w) => w * CHAR_EM * size + TABLE_PAD;
      // Column groups that fit the page width.
      const groups = [];
      let cur = [];
      let curW = 0;
      data.widths.forEach((w, i) => {
        const cw = colWidth(w);
        if (cur.length && curW + cw > pageW) {
          groups.push(cur);
          cur = [];
          curW = 0;
        }
        cur.push(i);
        curW += cw;
      });
      if (cur.length) groups.push(cur);
      const st = { ...BASE, size };
      const head = headerRowIndex(data.rows);
      const titleRows = head > 0 ? data.rows.slice(0, head) : [];
      for (const r of titleRows) {
        const t = r.filter((c) => c.text).map((c) => c.text).join('  ');
        if (t.trim()) body.push(para([textRun(t, { ...st, bold: true, size: Math.max(size, 9) })], { spaceBelow: 2 }));
      }
      const tableRows = head >= 0 ? data.rows.slice(head) : data.rows;
      groups.forEach((g, gi) => {
        if (groups.length > 1) {
          const from = XLSX.utils.encode_col(data.cols[g[0]]);
          const to = XLSX.utils.encode_col(data.cols[g[g.length - 1]]);
          body.push(para([textRun(`Sütunlar ${from}–${to} (${gi + 1}/${groups.length})`, { ...BASE, italic: true, size: 8 })], { spaceAbove: gi ? 8 : 0, spaceBelow: 2 }));
        }
        const rows = tableRows.map((r, ri) => {
          const cells = [];
          for (let k = 0; k < g.length; k++) {
            const cell = r[g[k]];
            if (cell.text === null) {
              // Covered by a merge: an empty cell keeps the grid (spans stop at the group's edge).
              cells.push({ width: null, colspan: 1, blocks: [para([], {}, st)] });
              continue;
            }
            const span = Math.max(1, Math.min(cell.span, g.length - k));
            const cs = ri === 0 && head >= 0 ? { ...st, bold: true } : st;
            cells.push({ width: null, colspan: span, blocks: [para(cell.text ? [textRun(cell.text, cs)] : [], { align: cell.numeric ? 2 : 0 }, cs)] });
            k += span - 1;
          }
          const used = cells.reduce((s, c) => s + c.colspan, 0);
          if (used < g.length) cells.push({ width: null, colspan: g.length - used, blocks: [para([], {}, st)] });
          return { height: 0, cells };
        });
        body.push({ type: 'table', border: 'all', columnWidths: g.map((i) => colWidth(data.widths[i])), rows, repeatHeader: head >= 0 ? 1 : 0 });
      });
    }
    return makeDoc(body, { landscape: true, margins: 28, incomplete: tableLoss(XLSX, wb, bytes) });
  }

  // -----------------------------------------------------------------------------------------------
  // Placeholder page
  // -----------------------------------------------------------------------------------------------

  function formatSize(n) {
    if (!(n >= 0)) return '';
    if (n < 1024) return `${n} bayt`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = n / 1024;
    let u = 0;
    while (v >= 1024 && u < units.length - 1) {
      v /= 1024;
      u++;
    }
    return `${v.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} ${units[u]} (${n.toLocaleString('tr-TR')} bayt)`;
  }

  /**
   * @param {object} info { name, location?, typeLabel?, size?, sha256?, reason, keptAs? }
   */
  function placeholderDoc(info) {
    const title = { ...BASE, size: 14, bold: true };
    const label = { ...BASE, bold: true };
    const body = [para([textRun('Bu dosya PDF’e eklenemedi', title)], { spaceBelow: 12 })];
    const row = (k, v) => v && body.push(para([textRun(`${k}: `, label), textRun(String(v), BASE)], { spaceBelow: 4 }));
    row('Dosya', info.name);
    row('Yeri', info.location);
    row('Türü', info.typeLabel);
    row('Boyutu', formatSize(info.size));
    if (info.sha256) row('SHA-256', info.sha256);
    row('Neden', info.reason);
    if (info.keptAs) body.push(para([textRun(`Dosya klasörde ayrıca durmaktadır: ${info.keptAs}`, { ...BASE, italic: true })], { spaceAbove: 10 }));
    return makeDoc(body, { pageNumbers: false });
  }

  const exported = {
    makeDoc,
    para,
    textRun,
    decodeText,
    decodeEntities,
    parseMarkup,
    textToDoc,
    xmlToDoc,
    htmlToDoc,
    htmlToBlocks,
    tableToDoc,
    tableStats,
    decodeHtml,
    placeholderDoc,
    formatSize
  };
  ns.docConvert = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
