/*
 * An HTML document of the case as the case index page shows it. It was uploaded by anyone (the other
 * party, too), so its isolation does not rest on what is written into it: the frame is a sandbox
 * without any permission (no script, no form, no window, an origin of its own), the page lets its
 * frames load only the extension's own pages (frame-src in index.html), and the document's own policy,
 * put before everything else in it, allows no request at all.
 */
(function initDocumentView(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";
  const HEAD = `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">` +
    '<meta http-equiv="x-dns-prefetch-control" content="off"><meta name="referrer" content="no-referrer">';
  // What could lead the frame elsewhere or ask for something outside (a refresh, a base address, a hint to connect)
  const REMOVED = 'script, noscript, template, meta[http-equiv], base, link, iframe, frame, object, embed, portal, form[action]';
  const LINK_NOTE = 'Bu bağlantı Kâtip’in dizin sayfasında açılmaz.';

  /** The document's HTML with its links shut (places within the document stay) and nothing that loads. */
  function documentHtml(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    for (const el of doc.querySelectorAll(REMOVED)) {
      if (el.localName === 'form') el.removeAttribute('action');
      else el.remove();
    }
    for (const el of doc.querySelectorAll('*')) {
      for (const at of Array.from(el.attributes)) {
        const name = at.name.toLowerCase();
        const value = at.value.trim();
        if (name === 'ping' || name === 'target') el.removeAttribute(at.name);
        // An embedded picture of a drawing keeps its data; every other address goes (HTML, SVG and MathML links)
        else if ((name === 'href' || name.endsWith(':href')) && !value.startsWith('#') && !(el.localName === 'image' && /^data:image\//i.test(value))) {
          el.removeAttribute(at.name);
          el.setAttribute('title', LINK_NOTE);
        }
      }
    }
    return HEAD + doc.documentElement.outerHTML;
  }

  /** The frame for such a document: no permission of the sandbox is given. */
  function documentFrame(doc, html, title) {
    const frame = doc.createElement('iframe');
    frame.setAttribute('sandbox', '');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.title = title || '';
    frame.srcdoc = documentHtml(html);
    return frame;
  }

  ns.documentView = { documentHtml, documentFrame, POLICY };
})(typeof globalThis !== 'undefined' ? globalThis : self);
