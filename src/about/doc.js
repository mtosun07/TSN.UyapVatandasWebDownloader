/**
 * A document of the package, shown without the network: the licence, the privacy policy, the
 * change log and the third-party licences. Only these files can be asked for; the agreement has its
 * own page. Text is never interpreted as HTML (ui/markdown.js; the licence as plain text).
 */
(function initKatipDocPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const DOCS = Object.freeze({
    LICENSE: 'Lisans',
    'GIZLILIK.md': 'Gizlilik politikası',
    'CHANGELOG.md': 'Değişiklik günlüğü',
    'UCUNCU-TARAF-LISANSLAR.md': 'Üçüncü taraf lisansları'
  });
  const $ = (id) => document.getElementById(id);
  const file = new URLSearchParams(location.search).get('f') || '';
  const resolve = (href) => {
    if (href === 'SOZLESME.md') return '../agreement/agreement.html';
    if (Object.prototype.hasOwnProperty.call(DOCS, href)) return `doc.html?f=${encodeURIComponent(href)}`;
    return null;
  };

  async function init() {
    if (!Object.prototype.hasOwnProperty.call(DOCS, file)) {
      $('loadError').textContent = 'Bu belge Kâtip’in paketinde yok.';
      $('loadError').hidden = false;
      $('docText').hidden = true;
      return;
    }
    document.title = `Kâtip: ${DOCS[file]}`;
    const gh = $('githubLink');
    gh.href = `${ns.updateCheck.REPO_URL}/blob/main/${file}`;
    gh.hidden = false;
    let text = '';
    try {
      const resp = await fetch(chrome.runtime.getURL(file));
      if (!resp.ok) throw new Error(String(resp.status));
      text = await resp.text();
    } catch {
      $('loadError').textContent = 'Belge yüklenemedi. Eklenti yeniden yüklenip tekrar denenmelidir.';
      $('loadError').hidden = false;
      $('docText').hidden = true;
      return;
    }
    const article = $('docText');
    if (/\.md$/.test(file)) {
      ns.renderMarkdown(text, article, { resolve });
    } else {
      const pre = document.createElement('pre');
      pre.className = 'plain-doc';
      pre.textContent = text;
      article.replaceChildren(pre);
    }
  }

  init();
})();
