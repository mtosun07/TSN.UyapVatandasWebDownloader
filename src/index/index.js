/*
 * Case index page: dizin.html of a downloaded case, read from the chosen folder and shown
 * in an isolated frame (frame.html; a sandboxed page of the extension). The frame can only ask for a
 * file of the case folder by its relative path; this page checks that the path stays inside the case
 * folder, reads the file (never writes) and opens what the browser can show in a new tab.
 *
 * ?dava=<name of the case in this session> the index of a case of the record of downloaded cases, or an
 * HTML document of that case (shell.caseRef) (document-view.js: no script, every link shut)
 */
(function initIndexPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG } = ns;
  const { loadLocation, folderPermission } = ns.folderStore;
  const { safeRelativeSegments } = ns.downloadedCases;

  const $ = (id) => document.getElementById(id);
  const els = {
    caseTitle: $('caseTitle'),
    whereText: $('whereText'),
    permissionBtn: $('permissionBtn'),
    showFolderBtn: $('showFolderBtn'),
    reloadBtn: $('reloadBtn'),
    statusBox: $('statusBox'),
    toastBox: $('toastBox'),
    frame: $('viewFrame')
  };

  // The case and, for an HTML document of it, the document's path (shell.caseOfAddress)
  let caseHash = '';
  let docPath = '';

  const MIME = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp',
    txt: 'text/plain;charset=utf-8',
    xml: 'text/plain;charset=utf-8',
    csv: 'text/plain;charset=utf-8',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
    m4a: 'audio/mp4',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    webm: 'video/webm',
    ogv: 'video/ogg'
  };

  const state = { record: null, location: null, caseDir: null, frameReady: false, pending: null };

  function status(text, tone = 'info') {
    els.statusBox.textContent = text || '';
    els.statusBox.dataset.tone = tone;
    els.statusBox.hidden = !text;
  }

  let toastTimer = null;
  function toast(text, tone = 'info') {
    els.toastBox.textContent = text;
    els.toastBox.dataset.tone = tone;
    els.toastBox.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toastBox.hidden = true; }, 9000);
  }

  /** The case folder's path as far as it is known (Chrome gives the chosen folder's name only). */
  function shownPath(rec) {
    if (!rec || !rec.loc || rec.loc.kind !== 'folder') return '';
    return rec.loc.inCase ? `${rec.loc.name}\\` : `${rec.loc.name}\\${rec.folder}\\`;
  }

  /** An HTML document takes the place of the index's frame, in a frame of its own without any permission. */
  function showDocument(html) {
    const frame = ns.documentView.documentFrame(document, html, els.frame.title);
    frame.id = els.frame.id;
    frame.className = els.frame.className;
    els.frame.replaceWith(frame);
    els.frame = frame;
  }

  function show(html) {
    const message = { type: 'katip-dizin-show', html, base: shownPath(state.record) };
    if (state.frameReady) {
      els.frame.contentWindow.postMessage(message, '*');
      els.frame.hidden = false;
    } else {
      state.pending = message;
    }
  }

  window.addEventListener('message', (e) => {
    // Only the frame of the index asks for files; an HTML document of the case asks for nothing
    if (docPath || e.source !== els.frame.contentWindow) return;
    const d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'katip-dizin-ready') {
      state.frameReady = true;
      if (state.pending) {
        els.frame.contentWindow.postMessage(state.pending, '*');
        els.frame.hidden = false;
        state.pending = null;
      }
    } else if (d.type === 'katip-dizin-open') {
      openRelative(String(d.path || '')).catch((err) => toast((err && err.message) || String(err), 'error'));
    }
  });

  // The frame is loaded only now: its “ready” message cannot come before the listener above is there
  // (a message sent to a page that does not listen yet is lost, and the index would never be shown).
  els.frame.src = 'frame.html';

  /** A new tab (the click in the frame lets the page open it; else through the tabs API). */
  function openTab(url) {
    const w = window.open(url, '_blank');
    if (!w) chrome.tabs.create({ url }).catch(() => toast('Yeni sekme açılamadı.', 'error'));
  }

  async function fileAt(rel) {
    const parts = safeRelativeSegments(rel);
    if (!parts) throw new Error('Bu bağlantı dava klasörünün dışını gösteriyor; açılmadı.');
    let dir = state.caseDir;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    const fh = await dir.getFileHandle(parts[parts.length - 1]);
    return { file: await fh.getFile(), parts };
  }

  /** A file of the case folder asked for by the shown index. */
  async function openRelative(rel) {
    if (!state.caseDir) return;
    let found;
    try {
      found = await fileAt(rel);
    } catch (err) {
      if (err && err.name === 'NotFoundError') throw new Error('Dosya dava klasöründe bulunamadı.');
      throw err;
    }
    const name = found.parts[found.parts.length - 1];
    const ext = (name.match(/\.([a-z0-9]{1,8})$/i) || [])[1];
    const lower = ext ? ext.toLowerCase() : '';
    if (lower === 'html' || lower === 'htm') {
      // Shown by this page in its isolated frame, with every link shut.
      openTab(chrome.runtime.getURL(`src/index/index.html?dava=${await ns.shell.caseRef(caseHash, found.parts.join('/'))}`));
      return;
    }
    const type = MIME[lower];
    if (!type) {
      toast(`Bu dosya türü tarayıcıda açılamaz. Dosyanın klasördeki yolu: ${shownPath(state.record)}${found.parts.join('\\')}`);
      return;
    }
    const bytes = await found.file.arrayBuffer();
    const url = URL.createObjectURL(new Blob([/^text\//.test(type) ? ns.docConvert.decodeText(new Uint8Array(bytes)) : bytes], { type }));
    openTab(url);
    // A recording is read on as it is played: its address stays until this page is closed
    if (!/^(audio|video)\//.test(type)) setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
  }

  async function caseDirOf(rec, handle) {
    if (rec.loc.inCase) return handle;
    return handle.getDirectoryHandle(rec.folder);
  }

  async function load(requestPermission = false) {
    els.permissionBtn.hidden = true;
    els.reloadBtn.hidden = true;
    const rec = state.record;
    const loc = await loadLocation(rec.loc.id).catch(() => null);
    if (!loc) {
      status('Bu davanın indirildiği klasörün bilgisi bulunamadı. Dava, İndirilen davalar sayfasından eşitlenebilir.', 'warn');
      return;
    }
    state.location = loc;
    const permission = await folderPermission(loc.handle, requestPermission).catch(() => 'denied');
    if (permission !== 'granted') {
      status(`“${loc.name}” klasörünü okumak için izin gerekiyor. Chrome, eklentinin bu klasörü okumasına yeniden izin verilmesini istiyor.`, 'warn');
      els.permissionBtn.hidden = false;
      return;
    }
    try {
      state.caseDir = await caseDirOf(rec, loc.handle);
    } catch {
      status(`Klasör bulunamadı: “${shownPath(rec)}” yerinde yok (taşınmış ya da silinmiş olabilir). Dava, İndirilen davalar sayfasından eşitlenebilir ya da indirme geçmişi silinebilir.`, 'warn');
      els.reloadBtn.hidden = false;
      return;
    }
    const rel = docPath || 'dizin.html';
    let found;
    try {
      found = await fileAt(rel);
    } catch {
      status(docPath ? 'Dosya dava klasöründe bulunamadı.' : 'Dizin dosyası bulunamadı: dava klasöründe dizin.html yok. Dava eşitlendiğinde ya da yeniden indirildiğinde dizin yeniden oluşturulur.', 'warn');
      els.reloadBtn.hidden = false;
      return;
    }
    status('');
    els.reloadBtn.hidden = false;
    // A document of the case may be in the older Turkish encoding; the index is always written in UTF-8
    if (docPath) showDocument(ns.docConvert.decodeHtml(new Uint8Array(await found.file.arrayBuffer())));
    else show(await found.file.text());
  }

  async function init() {
    const at = await ns.shell.caseOfAddress();
    caseHash = at.h;
    docPath = at.file;
    if (!caseHash) {
      status(at.gone ? 'Bu adres, Chrome yeniden başlatıldığı için artık geçerli değil. Dava, İndirilen davalar sayfasından açılabilir.' : 'Dava belirtilmedi.', at.gone ? 'warn' : 'error');
      return;
    }
    const resp = await chrome.runtime.sendMessage({ type: MSG.CASE_RECORD_GET, caseHash }).catch(() => null);
    const rec = resp && resp.ok ? resp.record : null;
    if (!rec) {
      if (resp && resp.unreadable) status('İndirilen davalar kaydı bu Chrome profilinin anahtarıyla okunamadı.', 'warn');
      else if (resp && resp.ok) status('Bu dava, indirilen davalar kaydında yok.', 'warn');
      else status('İndirilen davalar kaydı şu anda okunamadı. Sayfa yenilendiğinde yeniden denenir.', 'warn');
      return;
    }
    state.record = rec;
    els.caseTitle.textContent = docPath ? `${rec.title || rec.folder} — ${docPath.split('/').pop()}` : (rec.title || rec.folder || 'Dava dizini');
    document.title = `Kâtip: ${docPath ? docPath.split('/').pop() : 'Dava dizini'}`;
    const when = rec.at ? new Date(rec.at).toLocaleString('tr-TR') : '';
    if (rec.loc && rec.loc.kind === 'folder') {
      els.whereText.textContent = `Klasör: ${shownPath(rec)}${when ? ` · Son indirme: ${when}` : ''}`;
      await load(false);
    } else if (rec.loc && rec.loc.kind === 'downloads') {
      els.whereText.textContent = `Chrome indirme klasörü: ${rec.root ? `${rec.root}\\` : ''}${rec.folder}${when ? ` · Son indirme: ${when}` : ''}`;
      status('Bu dava Chrome indirme klasörüne indirildi. Eklenti Chrome indirme klasöründeki dosyaları okuyamadığı için dizin bu sayfada açılamaz; “Klasörü göster” ile dava klasörü Dosya Gezgini’nde gösterilir ve dizin.html oradan açılabilir.', 'info');
      els.showFolderBtn.hidden = false;
    } else {
      els.whereText.textContent = when ? `Son indirme: ${when}` : '';
      status('Bu davanın indirildiği yer bilinmiyor.', 'warn');
    }
  }

  // İndirilen davalar is a page of the menu: shown in the Kâtip tab that is open (ui/shell.js)
  $('casesLink').addEventListener('click', (e) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    ns.shell.openPage('cases').catch(() => window.open(e.currentTarget.href, '_blank'));
  });
  els.permissionBtn.addEventListener('click', () => {
    load(true).catch((err) => status((err && err.message) || String(err), 'error'));
  });
  els.reloadBtn.addEventListener('click', () => {
    // A new frame, not the old one led anew: a “ready” still on its way from the old document (the button
    // pressed twice) would be taken for the new one's, and the index sent to a document about to go
    if (!docPath) {
      const frame = els.frame.cloneNode(false);
      // (led once: the copy bears the address of the old one)
      frame.removeAttribute('src');
      frame.hidden = true;
      els.frame.replaceWith(frame);
      els.frame = frame;
      state.frameReady = false;
      state.pending = null;
      frame.src = 'frame.html';
    } else {
      els.frame.hidden = true;
    }
    load(false).catch((err) => status((err && err.message) || String(err), 'error'));
  });
  els.showFolderBtn.addEventListener('click', async () => {
    const id = state.record && state.record.indexId;
    if (id) {
      const found = await chrome.downloads.search({ id }).catch(() => []);
      if (found && found[0] && found[0].exists !== false) {
        chrome.downloads.show(id);
        return;
      }
    }
    chrome.downloads.showDefaultFolder();
    toast('Dizin dosyası Chrome’un indirme listesinde bulunamadı; Chrome indirme klasörü açıldı.');
  });

  /*
   * The case's notes, beside the index only (not beside a document of the case): read-only
   * here; written on the Notlar page and on the Açık dava page. Shown when the case has notes; the
   * button hides and shows them.
   */
  const notesUi = ns.notesUi;
  const notesEls = { btn: $('notesBtn'), text: $('notesBtnText'), side: $('notesSide'), list: $('notesSideList') };
  let notesOpen = null;

  function showNotes(open) {
    notesOpen = open;
    notesEls.side.hidden = !open;
    notesEls.btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  async function loadNotes() {
    if (!notesUi || docPath || !/^[0-9a-f]{16,128}$/i.test(caseHash)) return;
    const res = await notesUi.api.list(caseHash.toLowerCase()).catch(() => null);
    const notes = (res && res.notes) || [];
    notesEls.btn.hidden = false;
    notesEls.text.textContent = notes.length ? `Notlar (${notesUi.fmt(notes.length)})` : 'Notlar';
    notesEls.list.replaceChildren(...notes.map((n) => notesUi.renderNote(n, { showCase: false })));
    if (!notes.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = res && Array.isArray(res.notes) ? 'Bu davaya henüz not yazılmamış.' : 'Bu davanın notları şu anda okunamadı. Sayfa yenilendiğinde yeniden denenir.';
      notesEls.list.replaceChildren(p);
    }
    // Opened by itself when the case has notes; the user's choice is kept afterwards
    if (notesOpen === null) showNotes(notes.length > 0);
  }

  if (notesUi) {
    notesEls.btn.addEventListener('click', () => showNotes(!notesOpen));
    $('notesCloseBtn').addEventListener('click', () => showNotes(false));
    $('notesAddBtn').addEventListener('click', () => ns.shell.openPage('notes', { query: `?dava=${caseHash.toLowerCase()}#yeni` }));
    $('notesPageBtn').addEventListener('click', () => ns.shell.openPage('notes', { query: `?dava=${caseHash.toLowerCase()}` }));
    notesUi.onChange(() => loadNotes());
  }

  init()
    .then(() => loadNotes())
    .catch((err) => status((err && err.message) || String(err), 'error'));
})();
