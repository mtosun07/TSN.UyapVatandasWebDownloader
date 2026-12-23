/**
 * Renders the subset of Markdown used in the packaged documents (SOZLESME.md, GIZLILIK.md,
 * CHANGELOG.md, UCUNCU-TARAF-LISANSLAR.md): headings, paragraphs, lists, quotes, rules, tables, bold,
 * inline code, links. Every piece of text is inserted with textContent; no HTML from a file is ever
 * interpreted. Links: https:// ones open in a new tab; a link to another document goes where
 * options.resolve(href) says (null: the label only).
 */
(function initMarkdown(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function renderMarkdown(md, target, options = {}) {
    const doc = target.ownerDocument;
    const resolve = typeof options.resolve === 'function' ? options.resolve : () => null;

    function makeLink(label, href) {
      const to = /^https:\/\//i.test(href) ? href : resolve(href);
      if (!to) {
        const span = doc.createElement('span');
        span.textContent = label;
        return span;
      }
      const a = doc.createElement('a');
      a.href = to;
      if (/^https:\/\//i.test(to)) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }
      a.textContent = label;
      return a;
    }

    function appendInline(parent, text) {
      const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|<(https:\/\/[^>\s]+)>/g;
      let last = 0;
      let m;
      while ((m = pattern.exec(text)) !== null) {
        if (m.index > last) parent.append(doc.createTextNode(text.slice(last, m.index)));
        if (m[1] !== undefined) {
          const strong = doc.createElement('strong');
          appendInline(strong, m[1]);
          parent.append(strong);
        } else if (m[2] !== undefined) {
          const code = doc.createElement('code');
          code.textContent = m[2];
          parent.append(code);
        } else if (m[3] !== undefined) {
          parent.append(makeLink(m[3], m[4]));
        } else if (m[5] !== undefined) {
          parent.append(makeLink(m[5], m[5]));
        }
        last = pattern.lastIndex;
      }
      if (last < text.length) parent.append(doc.createTextNode(text.slice(last)));
    }

    const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

    target.replaceChildren();
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    let paragraph = [];
    let list = null;
    let quote = null;
    let table = null;

    const flushParagraph = (host) => {
      if (paragraph.length === 0) return;
      const p = doc.createElement('p');
      paragraph.forEach((line, i) => {
        if (i > 0) p.append(doc.createElement('br'));
        appendInline(p, line);
      });
      (host || target).append(p);
      paragraph = [];
    };
    const closeList = () => {
      list = null;
    };
    const closeQuote = () => {
      if (quote) {
        flushParagraph(quote);
        quote = null;
      }
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trimEnd();
      // Tables: a row of cells and the |---| line under it begin one; rows go on until a line without "|"
      if (table && /^\s*\|/.test(line)) {
        const tr = doc.createElement('tr');
        for (const c of cellsOf(line)) {
          const td = doc.createElement('td');
          appendInline(td, c);
          tr.append(td);
        }
        table.tBodies[0].append(tr);
        continue;
      }
      table = null;
      if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || '')) {
        flushParagraph();
        closeList();
        closeQuote();
        const wrap = doc.createElement('div');
        wrap.className = 'md-table';
        table = doc.createElement('table');
        const head = doc.createElement('thead');
        const tr = doc.createElement('tr');
        for (const c of cellsOf(line)) {
          const th = doc.createElement('th');
          appendInline(th, c);
          tr.append(th);
        }
        head.append(tr);
        table.append(head, doc.createElement('tbody'));
        wrap.append(table);
        target.append(wrap);
        i += 1;
        continue;
      }
      if (line.startsWith('>')) {
        flushParagraph();
        closeList();
        if (!quote) {
          quote = doc.createElement('blockquote');
          target.append(quote);
        }
        const inner = line.replace(/^>\s?/, '');
        if (inner) paragraph.push(inner);
        else flushParagraph(quote);
        continue;
      }
      closeQuote();

      if (!line.trim()) {
        flushParagraph();
        closeList();
        continue;
      }
      const heading = line.match(/^(#{1,4})\s+(.*)$/);
      if (heading) {
        flushParagraph();
        closeList();
        const h = doc.createElement(heading[1].length === 1 ? 'h1' : heading[1].length === 2 ? 'h2' : 'h3');
        appendInline(h, heading[2]);
        target.append(h);
        continue;
      }
      if (/^-{3,}$/.test(line.trim())) {
        flushParagraph();
        closeList();
        target.append(doc.createElement('hr'));
        continue;
      }
      const item = line.match(/^\s*[-*]\s+(.*)$/);
      if (item) {
        flushParagraph();
        if (!list) {
          list = doc.createElement('ul');
          target.append(list);
        }
        const li = doc.createElement('li');
        appendInline(li, item[1]);
        list.append(li);
        continue;
      }
      if (list) closeList();
      paragraph.push(line.trim());
    }
    closeQuote();
    flushParagraph();
  }

  ns.renderMarkdown = renderMarkdown;

  if (typeof module === 'object' && module.exports) {
    module.exports = { renderMarkdown };
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
