/**
 * Tells UYAP's error pages ("Hata.html") apart by their content.
 *
 * UYAP answers a document request with the same "Hata Oluştu" page in different situations; only the
 * text in its "Hata Mesajı" cell differs. Seen so far (Vatandaş Portal):
 *  - session over: "Doğrulama hatası.Lütfen tekrar deneyiniz.";
 *  - the document itself cannot be given (e.g. a broken e-Yazışma package; the portal's viewer shows
 *    "Döküman saklama sistemine ulaşırken hata oluştu …"): "Birkaç defa denemenize ragmen sorun devam
 *    ediyorsa … vatandas@adalet.gov.tr ye mail gonderebilirsiniz."
 *  - access refused: "http://…/AVUKATWeb/exec returned Http.status:403 …". Seen once, with the
 *    session over (after a new login the same documents came). Whether it can also be about one
 *    document is not known: the download pauses at the first one, and the user may go on without it.
 *  - the portal's login page itself, without that cell (ERROR_PAGE.LOGIN_PAGE_TEXTS);
 *  - its page titled “… | Zaman Aşımı”, without that cell either (ERROR_PAGE.TIMEOUT_TITLE).
 * Only these session answers stop the download (the user has to log in again). Any other page is a
 * problem with that one document ("document" for the messages above, "unknown" for messages not seen
 * yet); the document is reported as failed and the download goes on. A page whose content could not
 * be read is "unreadable".
 *
 * Before the page is read, the background recognises such an answer by its name and address
 * (isServerErrorOrLoginDownload). Pure: runs in the UYAP tab, in the service worker and in Node.
 */
(function initPortalErrorPage(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { ERROR_PAGE, FILES } = portal.definitions || require('./definitions.js');

  const KIND = Object.freeze({
    SESSION: 'session',
    DENIED: 'denied',
    DOCUMENT: 'document',
    STORAGE: 'storage',
    UNKNOWN: 'unknown',
    UNREADABLE: 'unreadable'
  });

  function decodeEntities(s) {
    return String(s)
      .replace(/&nbsp;/gi, ' ')
      .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
      .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&amp;/gi, '&');
  }

  function plainText(html) {
    return decodeEntities(
      String(html)
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** The text of the "Hata Mesajı" cell; else the page's text (at most 300 characters). */
  function errorPageMessage(html) {
    const src = String(html || '');
    const m = src.match(ERROR_PAGE.MESSAGE_CELL);
    const text = m ? plainText(m[1]) : plainText(src.replace(/<title>[\s\S]*?<\/title>/i, ''));
    return text.length > 300 ? `${text.slice(0, 297)}…` : text;
  }

  /**
   * Whether what was read is a file and not a page. Asked again for the address of an answer named
   * “Hata.html”, UYAP was seen to give the document itself (a PDF, a UDF): read as a page it matched no
   * known message, the document failed without being asked for again and the beginning of its
   * content was quoted as the “message”. A page in any encoding holds no control characters. (A
   * document that reads as text is not told here: classifyErrorPage quotes nothing without the cell.)
   */
  function looksLikeFile(text) {
    const head = String(text).slice(0, 1024);
    if (/^\s*(?:%PDF-|PK\u0003\u0004)/.test(head)) return true;
    return (head.match(/[\u0000-\u0008\u000E-\u001F]/g) || []).length >= 2;
  }

  /** @returns {{ kind: string, message: string }} */
  function classifyErrorPage(html) {
    if (html === null || html === undefined || String(html).trim() === '') return { kind: KIND.UNREADABLE, message: '' };
    // Not a page: nothing of it is quoted, and the document is asked for again (as an unreadable page is)
    if (looksLikeFile(html)) return { kind: KIND.UNREADABLE, message: '' };
    const text = errorPageMessage(html);
    // Only the text of UYAP's own “Hata Mesajı” cell is quoted. Without the cell, what was read may be the
    // document itself in a form that reads as text (an HTML, RTF or plain text document): a message known
    // from the error pages is still recognised in it, but nothing of it is shown or kept.
    const message = ERROR_PAGE.MESSAGE_CELL.test(String(html)) ? text : '';
    const low = text.toLocaleLowerCase('tr-TR');
    if (ERROR_PAGE.SESSION_MESSAGES.some((re) => re.test(low))) return { kind: KIND.SESSION, message };
    // Asked for again as an unreadable page, the end of the session would be found minutes later
    if (!message && ERROR_PAGE.LOGIN_PAGE.test(String(html)) && ERROR_PAGE.LOGIN_PAGE_TEXTS.some((re) => re.test(plainText(html).toLocaleLowerCase('tr-TR')))) return { kind: KIND.SESSION, message: '' };
    if (!message && ERROR_PAGE.LOGIN_PAGE.test(String(html)) && ERROR_PAGE.TIMEOUT_TITLE.test(String(html).toLocaleLowerCase('tr-TR'))) return { kind: KIND.SESSION, message: '' };
    if (ERROR_PAGE.DENIED_MESSAGES.some((re) => re.test(text.toLowerCase()))) return { kind: KIND.DENIED, message };
    if (ERROR_PAGE.STORAGE_MESSAGES.some((re) => re.test(low))) return { kind: KIND.STORAGE, message };
    if (ERROR_PAGE.DOCUMENT_MESSAGES.some((re) => re.test(low))) return { kind: KIND.DOCUMENT, message };
    // No cell and no known message: not an error page that can be told; asked for again, as an unreadable one
    if (!message) return { kind: KIND.UNREADABLE, message: '' };
    return { kind: KIND.UNKNOWN, message };
  }

  /**
   * The text shown for a document UYAP answered with an error page (not a session end). quote: what is
   * done with UYAP's message inside it (a line of the log marks it, logNames.mark).
   */
  function documentErrorText(verdict, quote = (s) => s) {
    const msg = verdict && verdict.message ? `: “${quote(verdict.message)}”` : '';
    if (verdict && verdict.kind === KIND.STORAGE) return `UYAP belge deposu bu evrakı veremedi; portal evrak yerine hata sayfası (Hata.html) gönderdi${msg}`;
    if (verdict && verdict.kind === KIND.DOCUMENT) return `UYAP bu evrakı veremedi; portal evrak yerine hata sayfası (Hata.html) gönderdi${msg}`;
    if (verdict && verdict.kind === KIND.DENIED) return `UYAP bu evraka erişimi reddetti (403); portal evrak yerine hata sayfası (Hata.html) gönderdi, oturum sona ermiş olabilir${msg}`;
    if (verdict && verdict.kind === KIND.UNKNOWN) return `UYAP bu evrak için tanınmayan bir hata sayfası (Hata.html) gönderdi${msg}`;
    return 'UYAP bu evrak için hata sayfası (Hata.html) gönderdi; sayfanın içeriği okunamadığı için hatanın türü belirlenemedi';
  }

  /**
   * Detects whether a DownloadItem is UYAP's Hata.html / session-expired / login redirect response
   * instead of a real case document.
   */
  function isServerErrorOrLoginDownload(downloadItem, rawServerFilename = '') {
    const candidates = [
      rawServerFilename,
      downloadItem && downloadItem.filename ? downloadItem.filename : ''
    ];

    for (const fn of candidates) {
      if (!fn) continue;
      const base = String(fn).split(/[\\/]/).pop().trim().toLowerCase();
      if (ERROR_PAGE.FILE_NAMES.includes(base) || ERROR_PAGE.REPEATED_NAME.test(base) || base.endsWith(ERROR_PAGE.SERVER_PAGE_EXTENSION)) {
        return true;
      }
    }

    const urls = [downloadItem?.finalUrl || '', downloadItem?.url || ''].join(' ').toLowerCase();
    return ERROR_PAGE.ADDRESS_PARTS.some((part) => urls.includes(part));
  }

  /**
   * What the UYAP tab needs to read an error page it was sent instead of a document: its address
   * (the tab reads it within the page's own session and tells a session end from a problem with
   * that document by the text, classifyErrorPage) and whether the name or address alone
   * already says the session is over (a login page or "kill_session").
   */
  function errorPageInfo(item, rawServerFilename) {
    const url = String((item && (item.finalUrl || item.url)) || '');
    const names = [rawServerFilename, item && item.filename].map((fn) => String(fn || '').split(/[\\/]/).pop().trim().toLowerCase());
    const loginName = names.some((b) => ERROR_PAGE.LOGIN_NAME.test(b) || (b.endsWith(ERROR_PAGE.SERVER_PAGE_EXTENSION) && !ERROR_PAGE.ERROR_NAME_START.test(b)));
    const low = url.toLowerCase();
    const loginUrl = ERROR_PAGE.LOGIN_ADDRESS_PARTS.some((k) => low.includes(k));
    return { url, sessionByAddress: loginName || loginUrl };
  }

  /**
   * What made a download count as UYAP's error page, for the run log: which check, the name UYAP
   * sent, its type and size, and the address path (never its query, which may carry identifiers).
   */
  function errorPageDetail(item, rawServerFilename, check) {
    const base = String(rawServerFilename || (item && item.filename) || '').split(/[\\/]/).pop();
    let where = '';
    try {
      const u = new URL((item && (item.finalUrl || item.url)) || '');
      where = `${u.host}${u.pathname}`;
    } catch {
      where = '';
    }
    const size = item && typeof item.fileSize === 'number' && item.fileSize >= 0
      ? item.fileSize
      : (item && typeof item.totalBytes === 'number' && item.totalBytes >= 0 ? item.totalBytes : -1);
    return [
      `denetim: ${check}`,
      base ? `UYAP’ın gönderdiği ad: ${base}` : '',
      item && item.mime ? `tür: ${item.mime}` : '',
      size >= 0 ? `boyut: ${size} bayt` : '',
      where ? `adres: ${where}` : ''
    ].filter(Boolean).join('; ');
  }

  /** UYAP names the documents it sends "evrak_<global evrak no>[.ext]". */
  function isDocumentServerName(name) {
    return FILES.DOCUMENT.test(String(name || '').split(/[\\/]/).pop().trim());
  }

  const exported = {
    classifyErrorPage,
    errorPageMessage,
    documentErrorText,
    ERROR_PAGE_KIND: KIND,
    isServerErrorOrLoginDownload,
    errorPageInfo,
    errorPageDetail,
    isDocumentServerName
  };
  portal.errorPage = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
