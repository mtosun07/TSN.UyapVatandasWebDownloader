(function initKatipAgreementPage() {
  'use strict';

  const { STORAGE_KEYS, AGREEMENT_VERSION, isAgreementAccepted, readAgreementRecord } = globalThis.UyapDownloader;

  const $ = (id) => document.getElementById(id);
  const els = {
    introText: $('introText'),
    loadError: $('loadError'),
    agreementText: $('agreementText'),
    consentBar: $('consentBar'),
    acceptBlock: $('acceptBlock'),
    consentCheckbox: $('consentCheckbox'),
    acceptBtn: $('acceptBtn'),
    declineBtn: $('declineBtn'),
    declineNote: $('declineNote'),
    uninstallBtn: $('uninstallBtn'),
    acceptedBlock: $('acceptedBlock'),
    acceptedText: $('acceptedText'),
    closeBtn: $('closeBtn')
  };

  /**
   * Renders the subset of Markdown used in SOZLESME.md (headings, paragraphs, lists, quotes,
   * rules, bold, inline code, links). Every piece of text is inserted with textContent; no HTML
   * from the file is ever interpreted.
   */
  function appendInline(parent, text) {
    const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|<(https:\/\/[^>\s]+)>/g;
    let last = 0;
    let m;
    while ((m = pattern.exec(text)) !== null) {
      if (m.index > last) parent.append(document.createTextNode(text.slice(last, m.index)));
      if (m[1] !== undefined) {
        const strong = document.createElement('strong');
        appendInline(strong, m[1]);
        parent.append(strong);
      } else if (m[2] !== undefined) {
        const code = document.createElement('code');
        code.textContent = m[2];
        parent.append(code);
      } else if (m[3] !== undefined) {
        parent.append(makeLink(m[3], m[4]));
      } else if (m[5] !== undefined) {
        parent.append(makeLink(m[5], m[5]));
      }
      last = pattern.lastIndex;
    }
    if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
  }

  function makeLink(label, href) {
    if (!/^https:\/\//i.test(href)) {
      // Repository-relative links (GIZLILIK.md) are not part of the extension package.
      const span = document.createElement('span');
      span.textContent = label;
      return span;
    }
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = label;
    return a;
  }

  function renderMarkdown(md, target) {
    target.replaceChildren();
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    let paragraph = [];
    let list = null;
    let quote = null;

    const flushParagraph = (host) => {
      if (paragraph.length === 0) return;
      const p = document.createElement('p');
      paragraph.forEach((line, i) => {
        if (i > 0) p.append(document.createElement('br'));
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

    for (const raw of lines) {
      const line = raw.trimEnd();
      if (line.startsWith('>')) {
        flushParagraph();
        closeList();
        if (!quote) {
          quote = document.createElement('blockquote');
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
      const heading = line.match(/^(#{1,3})\s+(.*)$/);
      if (heading) {
        flushParagraph();
        closeList();
        const h = document.createElement(heading[1].length === 1 ? 'h1' : 'h2');
        appendInline(h, heading[2]);
        target.append(h);
        continue;
      }
      if (/^-{3,}$/.test(line.trim())) {
        flushParagraph();
        closeList();
        target.append(document.createElement('hr'));
        continue;
      }
      const item = line.match(/^\s*-\s+(.*)$/);
      if (item) {
        flushParagraph();
        if (!list) {
          list = document.createElement('ul');
          target.append(list);
        }
        const li = document.createElement('li');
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

  function formatDate(ts) {
    try {
      return new Date(ts).toLocaleString('tr-TR', { dateStyle: 'long', timeStyle: 'short' });
    } catch {
      return '';
    }
  }

  function showAccepted(record, justAccepted) {
    els.acceptBlock.hidden = true;
    els.acceptedBlock.hidden = false;
    els.consentBar.hidden = false;
    els.acceptedText.textContent = justAccepted
      ? 'Sözleşme kabul edildi. Kâtip kullanıma hazır: UYAP Vatandaş Portal’da dava dosyası açılıp araç çubuğundaki Kâtip simgesine basılabilir.'
      : `Bu sözleşmenin ${AGREEMENT_VERSION} sürümü ${formatDate(record.acceptedAt)} tarihinde kabul edildi.`;
    els.introText.textContent = 'Kâtip kullanıcı sözleşmesinin güncel metni aşağıdadır.';
  }

  function showAcceptForm(previous) {
    els.acceptBlock.hidden = false;
    els.acceptedBlock.hidden = true;
    els.consentBar.hidden = false;
    if (previous && previous.version && previous.version !== AGREEMENT_VERSION) {
      els.introText.textContent =
        `Kullanıcı sözleşmesi güncellendi (önceki onay: ${previous.version} sürümü). ` +
        'Kâtip’i kullanmaya devam etmek için güncel metnin okunup yeniden kabul edilmesi gerekir.';
    }
  }

  async function init() {
    let md = '';
    try {
      const resp = await fetch(chrome.runtime.getURL('SOZLESME.md'));
      if (!resp.ok) throw new Error(String(resp.status));
      md = await resp.text();
    } catch (err) {
      els.loadError.textContent = 'Sözleşme metni yüklenemedi. Eklenti yeniden yüklenip tekrar denenmelidir.';
      els.loadError.hidden = false;
      els.agreementText.hidden = true;
      return;
    }
    renderMarkdown(md, els.agreementText);

    const record = await readAgreementRecord();
    if (isAgreementAccepted(record)) {
      showAccepted(record, false);
    } else {
      showAcceptForm(record);
    }
  }

  els.consentCheckbox.addEventListener('change', () => {
    els.acceptBtn.disabled = !els.consentCheckbox.checked;
  });

  els.acceptBtn.addEventListener('click', async () => {
    if (!els.consentCheckbox.checked) return;
    const record = { version: AGREEMENT_VERSION, acceptedAt: Date.now() };
    await chrome.storage.local.set({ [STORAGE_KEYS.AGREEMENT]: record });
    showAccepted(record, true);
  });

  els.declineBtn.addEventListener('click', () => {
    els.consentCheckbox.checked = false;
    els.acceptBtn.disabled = true;
    els.declineNote.hidden = false;
  });

  els.uninstallBtn.addEventListener('click', () => {
    try {
      chrome.management.uninstallSelf({ showConfirmDialog: true });
    } catch {
      window.open('chrome://extensions');
    }
  });

  els.closeBtn.addEventListener('click', () => window.close());

  init();
})();
