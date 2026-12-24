/**
 * The common frame of Kâtip's full pages: the menu on the left, the state of the UYAP portal
 * under it, the line icons, and one Kâtip tab for the pages of the menu.
 *
 * - Menu: a page puts `<aside id="katipSide" class="side"></aside>` in `<div class="app">` and names
 *   itself with `data-page` on <body> (a key of PAGES); the menu is drawn there, the page's own item
 *   marked. The items are plain links: a click opens the page in the same tab.
 * - One Kâtip tab: openPage() (popup, service worker, pages) shows a menu page in the Kâtip tab that
 *   is already open (the same page is brought forward; another menu page is asked to change to it).
 *   A page that holds unfinished work says so with setBusy(): it is then neither changed by openPage()
 *   (a new tab opens) nor left by a click without the browser's question.
 * - UYAP state: “Portalda oturum açık”, “Portalda oturum yok” or “UYAP sekmesi açık değil”, asked
 *   of the content script of the open UYAP tabs (MSG.PORTAL_SESSION); nothing is stored.
 * - Icons: `<i data-i="name"></i>` becomes the line icon of that name; icon(name) gives its markup.
 *
 * Without a document (the service worker) only PAGES, icon() and openPage() are used.
 */
(function initKatipShell(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const NAVIGATE = 'KATIP_SHELL_NAVIGATE';
  const PORTAL_SESSION = 'PORTAL_SESSION';
  const PORTAL_TABS = 'https://vatandas.uyap.gov.tr/*';

  /* The pages of the menu, in the order shown; `group` opens a heading, `foot` goes to the bottom. */
  const PAGES = Object.freeze({
    case: Object.freeze({ path: 'src/select/select.html', label: 'Açık dava', icon: 'dosya' }),
    jobs: Object.freeze({ path: 'src/jobs/jobs.html', label: 'İşler', icon: 'isler' }),
    queue: Object.freeze({ path: 'src/queue/queue.html', label: 'Birden çok dava', icon: 'kuyruk', group: 'İndirme' }),
    cases: Object.freeze({ path: 'src/cases/cases.html', label: 'İndirilen davalar', icon: 'arsiv', group: 'İndirme' }),
    watch: Object.freeze({ path: 'src/watch/watch.html', label: 'Dava takibi', icon: 'takip', group: 'Takip' }),
    hearings: Object.freeze({ path: 'src/hearings/hearings.html', label: 'Duruşmalar', icon: 'takvim', group: 'Takip' }),
    notes: Object.freeze({ path: 'src/notes/notes.html', label: 'Notlar', icon: 'not', group: 'Kişisel' }),
    reminders: Object.freeze({ path: 'src/reminders/reminders.html', label: 'Hatırlatıcılar', icon: 'zil', group: 'Kişisel' }),
    hidden: Object.freeze({ path: 'src/hidden/hidden.html', label: 'Dosya gizliliği', icon: 'kilit', group: 'Portal' }),
    backup: Object.freeze({ path: 'src/backup/backup.html', label: 'Yedekleme', icon: 'yedek', foot: true }),
    settings: Object.freeze({ path: 'src/settings/settings.html', label: 'Ayarlar', icon: 'ayar', foot: true }),
    about: Object.freeze({ path: 'src/about/about.html', label: 'Hakkında', icon: 'bilgi', foot: true })
  });

  /* Line icons of Kâtip (24×24, drawn with the current colour). */
  const ICONS = Object.freeze({
    indir: '<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>',
    esitle: '<path d="M20 12a8 8 0 0 1-14 5.3"/><path d="M4 12a8 8 0 0 1 14-5.3"/><path d="M18 3v4h-4"/><path d="M6 21v-4h4"/>',
    takvim: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
    takip: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z"/><circle cx="12" cy="12" r="2.5"/>',
    not: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    zil: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
    arsiv: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/>',
    kilit: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    yedek: '<path d="M12 3 4 6v6c0 4.5 3.4 7.8 8 9 4.6-1.2 8-4.5 8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
    ayar: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    bilgi: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    kuyruk: '<path d="M4 6h16M4 12h16M4 18h10"/>',
    isler: '<path d="M4 6h16M4 12h8M4 18h8"/><path d="m16 11 5 3.5-5 3.5z"/>',
    sec: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',
    ok: '<path d="m9 6 6 6-6 6"/>',
    menu: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    ara: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
    yukari: '<path d="m6 15 6-6 6 6"/>',
    asagi: '<path d="m6 9 6 6 6-6"/>',
    portal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5"/>',
    dosya: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
    klasor: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M3 11h18"/>',
    pdf: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/><path d="M9 16h6"/>',
    zip: '<path d="M6 3h12v18H6z"/><path d="M11 3v2h2v2h-2v2h2v2h-2v2"/>',
    kayit: '<path d="M5 4h14v16H5z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    dur: '<rect x="7" y="6" width="3.5" height="12" rx="1"/><rect x="13.5" y="6" width="3.5" height="12" rx="1"/>',
    oynat: '<path d="M8 5.5v13l10-6.5z"/>',
    kapat: '<path d="M6 6l12 12M18 6 6 18"/>',
    disari: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
    uyari: '<path d="M12 4 2.8 19.5h18.4Z"/><path d="M12 10v4M12 17h.01"/>',
    yenile: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
    geri: '<path d="m15 6-6 6 6 6"/>'
  });

  /** The markup of a line icon. */
  function icon(name, extraClass = '') {
    return `<svg class="icon${extraClass ? ` ${extraClass}` : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
  }

  /** `<i data-i="name">` placeholders under `scope` become icons. */
  function drawIcons(scope) {
    const base = scope || (root.document && root.document);
    if (!base || !base.querySelectorAll) return;
    for (const el of base.querySelectorAll('i[data-i]')) {
      el.outerHTML = icon(el.dataset.i, el.className);
    }
  }

  const hasChrome = () => Boolean(root.chrome && chrome.runtime && chrome.runtime.getURL);
  const pageUrl = (def) => chrome.runtime.getURL(def.path);
  const pathOf = (tab) => String((tab && (tab.url || tab.pendingUrl)) || '').split(/[?#]/)[0];
  const searchOf = (tab) => {
    const u = String((tab && (tab.url || tab.pendingUrl)) || '');
    const i = u.indexOf('?');
    return i < 0 ? '' : u.slice(i).split('#')[0];
  };

  async function focusTab(tab) {
    await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
    if (typeof tab.windowId === 'number') await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  }

  /** Whether a message comes from Kâtip's own pages or its background, not from its script in the portal's tab. */
  const fromKatip = (sender) => Boolean(sender && sender.id === chrome.runtime.id && (!sender.tab || String(sender.url || '').startsWith(chrome.runtime.getURL(''))));

  /** Whether an address is of a page of the menu (with any query): the only ones a page changes to. */
  const isMenuUrl = (url) => typeof url === 'string' && Object.values(PAGES).some((d) => url.split(/[?#]/)[0] === pageUrl(d));

  /** Asks the menu page in tab `tabId` to change to `url`; false when it holds unfinished work or does not answer. */
  async function askToNavigate(tabId, url) {
    const answer = await Promise.race([
      chrome.runtime.sendMessage({ type: NAVIGATE, tabId, url }).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 1500))
    ]);
    return Boolean(answer && answer.ok);
  }

  /*
   * A case in a page's address: Chrome writes the addresses into its history on the disk, where a digest would
   * tell the case (see readKept in the service worker). The address holds a name made for this browser session
   * only; what it stands for is in the session's memory. The same case has the same name until Chrome closes.
   */
  const REF_SALT = 'katip_adres_tuzu';
  const REF_PREFIX = 'katip_adres:';
  const CASE_DIGEST = /^[0-9a-f]{64}$/i;

  async function caseRef(h, file = '') {
    const got = await chrome.storage.session.get(REF_SALT);
    let salt = got && got[REF_SALT];
    if (!salt) {
      salt = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
      await chrome.storage.session.set({ [REF_SALT]: salt });
    }
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${String(h).toLowerCase()}|${file}`)));
    const ref = Array.from(bytes.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
    await chrome.storage.session.set({ [REF_PREFIX + ref]: { h: String(h).toLowerCase(), file } });
    return ref;
  }

  /** The case (and the file of it) an address names: { h, file }; h '' when it names none, gone: true when its session is over. */
  async function caseOfAddress(search) {
    const params = new URLSearchParams(search === undefined ? root.location.search : search);
    const v = String(params.get('dava') || '');
    if (CASE_DIGEST.test(v)) return { h: v.toLowerCase(), file: String(params.get('dosya') || '') };
    if (!/^[0-9a-f]{32}$/.test(v)) return { h: '', file: '' };
    const got = await chrome.storage.session.get(REF_PREFIX + v).catch(() => ({}));
    const at = got && got[REF_PREFIX + v];
    return at && CASE_DIGEST.test(String(at.h)) ? { h: at.h, file: String(at.file || '') } : { h: '', file: '', gone: true };
  }

  /** A query with its case's digest put as such a name. */
  async function withCaseRef(query) {
    const m = /([?&]dava=)([0-9a-f]{64})(?=[&#]|$)/i.exec(query);
    return m ? query.replace(m[0], `${m[1]}${await caseRef(m[2])}`) : query;
  }

  /**
   * Shows a menu page in the one Kâtip tab: the same page already open is brought forward (with
   * `query`, changed to it unless `keepOpen`); otherwise an open menu page changes to it; otherwise
   * a new tab opens. Returns { tab, reused, same }.
   * @param {string|{path:string}} page a key of PAGES or { path }
   * @param {{ query?: string, keepOpen?: boolean, create?: object }} [options]
   */
  async function openPage(page, options = {}) {
    const def = typeof page === 'string' ? PAGES[page] || { path: page } : page;
    const query = await withCaseRef(options.query || '');
    const url = `${pageUrl(def)}${query}`;
    const menuUrls = new Set(Object.values(PAGES).map(pageUrl));
    const tabs = (await chrome.tabs.query({ url: `${chrome.runtime.getURL('')}src/*` }).catch(() => []))
      .filter((t) => menuUrls.has(pathOf(t)));
    if (tabs.length) {
      // The Kâtip tab of the window in front first, its active tab before the others.
      const win = await chrome.windows.getLastFocused().catch(() => null);
      const rank = (t) => (win && t.windowId === win.id ? 0 : 2) + (t.active ? 0 : 1);
      tabs.sort((a, b) => rank(a) - rank(b) || (b.lastAccessed || 0) - (a.lastAccessed || 0));
    }
    const same = tabs.find((t) => pathOf(t) === pageUrl(def));
    if (same && (options.keepOpen || !query || searchOf(same) === query)) {
      await focusTab(same);
      return { tab: same, reused: true, same: true };
    }
    for (const t of same ? [same, ...tabs.filter((x) => x !== same)] : tabs) {
      if (await askToNavigate(t.id, url)) {
        await focusTab(t);
        return { tab: t, reused: true, same: false };
      }
    }
    const tab = await chrome.tabs.create({ url, ...(options.create || {}) });
    return { tab, reused: false, same: false };
  }

  /* ---------------------------------------------------------------- in a page */

  let busyText = '';
  let myTabId = null;

  /** The page holds unfinished work (text says what); '' when it does not. */
  function setBusy(text) {
    busyText = String(text || '');
  }

  function onBeforeUnload(e) {
    if (!busyText) return;
    e.preventDefault();
    e.returnValue = busyText;
  }

  /** An answer “not logged in” is asked again this often, this many times, before it is shown. */
  const OUT_RECHECK_MS = 1500;
  const OUT_RECHECKS = 5;

  /** The state of the UYAP portal, asked of the open UYAP tabs. */
  async function readPortalState() {
    const tabs = await chrome.tabs.query({ url: PORTAL_TABS }).catch(() => []);
    if (!tabs.length) return { state: 'none', text: 'UYAP sekmesi açık değil' };
    let answered = false;
    for (const t of tabs) {
      const resp = await Promise.race([
        chrome.tabs.sendMessage(t.id, { type: (ns.MSG && ns.MSG.PORTAL_SESSION) || PORTAL_SESSION }).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), 2000))
      ]);
      // The content script answers { ok, state: { loggedIn, … } }.
      const st = resp && resp.ok ? resp.state : null;
      if (st) {
        answered = true;
        if (st.loggedIn) return { state: 'in', text: 'Portalda oturum açık', tabId: t.id };
      }
    }
    return answered
      ? { state: 'out', text: 'Portalda oturum yok' }
      : { state: 'unknown', text: 'UYAP sekmesi yanıt vermiyor; sekme yenilenmeli' };
  }

  function sideMarkup(current) {
    const link = (key, def) => {
      const here = key === current;
      return `<a class="nav" href="${pageUrl(def)}" data-key="${key}"${here ? ' aria-current="page"' : ''}>${icon(def.icon)}<span>${def.label}</span></a>`;
    };
    const parts = [];
    parts.push(`<p class="brand"><img src="${chrome.runtime.getURL('icons/icon32.png')}" alt="" width="22" height="22"><span>Kâtip</span></p>`);
    parts.push('<nav class="side-nav" aria-label="Kâtip sayfaları">');
    let group = null;
    for (const [key, def] of Object.entries(PAGES)) {
      if (def.foot) continue;
      if (def.group && def.group !== group) {
        group = def.group;
        parts.push(`<p class="side-group">${group}</p>`);
      }
      parts.push(link(key, def));
    }
    parts.push('</nav><span class="side-spacer"></span><nav class="side-nav" aria-label="Kâtip">');
    for (const [key, def] of Object.entries(PAGES)) if (def.foot) parts.push(link(key, def));
    parts.push('</nav>');
    // The works in the UYAP tabs (ui/work-ui.js) and the portal's state stay in view under a long menu
    parts.push('<div class="side-foot"><button id="katipWorkStrip" class="work-strip" type="button" aria-expanded="false" hidden></button>');
    parts.push('<p class="side-portal" id="katipPortalState" role="status" data-state="unknown"><span class="dot" aria-hidden="true"></span><span class="side-portal-text">UYAP durumu okunuyor</span></p></div>');
    return parts.join('');
  }

  function startPage(doc) {
    const side = doc.getElementById('katipSide');
    const current = (doc.body && doc.body.dataset.page) || '';
    if (side) {
      side.innerHTML = sideMarkup(current);
      side.setAttribute('aria-label', 'Kâtip');
    }
    drawIcons(doc);
    root.addEventListener('beforeunload', onBeforeUnload);
    if (chrome.tabs && chrome.tabs.getCurrent) {
      chrome.tabs.getCurrent((tab) => { myTabId = tab ? tab.id : null; });
    }
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== NAVIGATE || myTabId == null || msg.tabId !== myTabId) return false;
      if (!fromKatip(sender) || !isMenuUrl(msg.url)) return false;
      if (busyText) {
        sendResponse({ ok: false, busy: busyText });
        return false;
      }
      sendResponse({ ok: true });
      setTimeout(() => root.location.assign(msg.url), 0);
      return false;
    });

    const stateEl = doc.getElementById('katipPortalState');
    if (!stateEl) return;
    let reading = null;
    let timer = null;
    // A page of the portal is asked before its menu is drawn, too: “oturum yok” is shown only when
    // the answer stays the same for a few seconds.
    let outAnswers = 0;
    const refresh = () => {
      if (reading) return reading;
      reading = readPortalState().then((st) => {
        outAnswers = st.state === 'out' ? outAnswers + 1 : 0;
        if (outAnswers > 0 && outAnswers <= OUT_RECHECKS && stateEl.dataset.state !== 'out') {
          clearTimeout(timer);
          timer = setTimeout(refresh, OUT_RECHECK_MS);
          return;
        }
        stateEl.dataset.state = st.state;
        stateEl.querySelector('.side-portal-text').textContent = st.text;
      }).catch(() => {}).finally(() => { reading = null; });
      return reading;
    };
    refresh();
    const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 600); };
    if (chrome.tabs.onUpdated) chrome.tabs.onUpdated.addListener((_id, info) => { if (info.status === 'complete' || info.url) soon(); });
    if (chrome.tabs.onRemoved) chrome.tabs.onRemoved.addListener(soon);
    doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') soon(); });
    setInterval(() => { if (doc.visibilityState === 'visible') refresh(); }, 20000);
  }

  /*
   * What an addition on the portal hands to a page of Kâtip: the case of a list row for a new note
   * or reminder ({ h, title }), the rows chosen for hiding ({ rows }). Kept by the background in
   * chrome.storage.session (memory only; never in the address), taken once by the page it is for, at
   * most DRAFT_MS after it was left; fn is called now and whenever another one comes while the page is open.
   */
  const DRAFT_KEY = 'katip_portal_taslak';
  const DRAFT_MS = 2 * 60 * 1000;
  function takePortalDraft(page, fn) {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.session) return;
    const take = async () => {
      const got = await chrome.storage.session.get(DRAFT_KEY).catch(() => ({}));
      const d = got && got[DRAFT_KEY];
      if (!d || d.page !== page) return;
      await chrome.storage.session.remove(DRAFT_KEY).catch(() => {});
      if (Date.now() - Number(d.at) <= DRAFT_MS) fn(d);
    };
    take().catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'session' && changes[DRAFT_KEY] && changes[DRAFT_KEY].newValue) take().catch(() => {});
    });
  }

  /*
   * The activity log: a page of Kâtip that loads this file tells the background that it was opened
   * and what was clicked or chosen on it — the element's id and its fixed label, the value of a choice
   * when it is a code; never what was typed (a text field only "changed"), nor what was chosen in a part
   * marked data-personal (filters whose choices are of the cases). The background writes it only when the
   * log is on.
   */
  const ACTIVITY_EVENT = 'ACTIVITY_EVENT';
  const CLICKABLE = 'button, a[href], [role="tab"], [role="button"], summary';

  /** A short label that names no person or case: no digits in a row, no slash or quotes, at most 40 characters. */
  function plainLabel(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return t && t.length <= 40 && !/\d{3,}|[/“”"'‘’«»@\\]/.test(t) ? t : '';
  }

  function activityTarget(el) {
    const id = /^[A-Za-z][\w-]{0,40}$/.test(el.id || '') ? el.id : '';
    const label = plainLabel(el.getAttribute('aria-label')) || plainLabel(el.getAttribute('title')) || (el.closest('[data-personal], .note-card, .case-chip, td') ? '' : plainLabel(el.textContent));
    const section = el.closest('[data-cat], section[id], dialog[id]');
    return { oge: id || el.getAttribute('data-i') || el.getAttribute('name') || el.tagName.toLowerCase(), etiket: label || undefined, bolum: section ? (section.getAttribute('data-cat') || section.id).slice(0, 40) : undefined };
  }

  function pageName(doc) {
    const path = (root.location && root.location.pathname) || '';
    return (doc && doc.body && doc.body.dataset.page) || (path.split('/').slice(-2, -1)[0] || '').slice(0, 30);
  }

  /**
   * A line a page of Kâtip writes about the work it did (generated files, hearings, sync): the
   * case by its full title, counts and codes only; Kâtip did it as a step of what the user started.
   */
  function activityLine(entry) {
    try {
      const doc = typeof document !== 'undefined' ? document : null;
      chrome.runtime.sendMessage({ type: ACTIVITY_EVENT, entry: { y: 'katip', yer: `sayfa:${pageName(doc)}`, ...entry } }).catch(() => {});
    } catch {
      // The extension was reloaded (or no extension here): nothing to write to
    }
  }

  function watchActivity(doc) {
    const page = pageName(doc);
    const yer = `sayfa:${page}`;
    const send = (entry) => {
      try {
        chrome.runtime.sendMessage({ type: ACTIVITY_EVENT, entry: { k: 'arayuz', yer, ...entry } }).catch(() => {});
      } catch {
        // The extension was reloaded: nothing to write to
      }
    };
    send({ o: 'sayfa-acildi', m: 'Kâtip sayfası açıldı' });
    doc.addEventListener('click', (e) => {
      const el = e.target && e.target.closest ? e.target.closest(CLICKABLE) : null;
      if (!el) return;
      send({ o: 'tiklama', m: 'Tıklandı', a: activityTarget(el) });
    }, true);
    doc.addEventListener('change', (e) => {
      const el = e.target;
      if (!el || !el.tagName) return;
      const a = activityTarget(el);
      if (el.type === 'checkbox') a.secili = el.checked;
      else if ((el.type === 'radio' || el.tagName === 'SELECT') && !el.closest('[data-personal]')) {
        if (/^[\w.-]{0,30}$/.test(String(el.value || ''))) a.deger = el.value;
      } else {
        // Typed text (notes, passwords, search, names) and a mahkeme or role chosen are never written: only that the field changed
        a.alan = 'degisti';
      }
      send({ o: 'secim', m: 'Seçim ya da alan değiştirildi', a });
    }, true);
    // "Tüm verileri sıfırla": every page of Kâtip goes back to the agreement
    chrome.runtime.onMessage.addListener((msg, sender) => {
      if (msg && msg.type === 'KATIP_RESET' && msg.phase === 'done' && fromKatip(sender)) setTimeout(() => root.location.reload(), 300);
      return false;
    });
  }

  if (typeof document !== 'undefined' && root.location && root.location.protocol === 'chrome-extension:' && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
    const go = () => watchActivity(document);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true });
    else go();
  }

  const api = { PAGES, ICONS, NAVIGATE, DRAFT_KEY, DRAFT_MS, icon, drawIcons, openPage, setBusy, caseRef, caseOfAddress, readPortalState, takePortalDraft, plainLabel, activityLine };
  ns.shell = api;

  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.document && hasChrome()) {
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', () => startPage(root.document));
    else startPage(root.document);
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
