/**
 * Kâtip's additions to the portal's pages: elements added next to the portal's own, never in
 * their place. Nothing of the portal is hidden, moved, renamed or restyled; removing an addition
 * leaves the page as the portal drew it.
 *
 * Every addition lives in a shadow root of its own, on a <katip-ek> element (the portal's styles and
 * scripts do not reach into it, and it does not reach out). Where additions go is part of the screen
 * contracts (definitions.js ADDITIONS): a slot names its screen, the elements it is put next to and
 * how. The portal draws its tables and windows again and again: a MutationObserver looks after every
 * change and puts back what is missing, never twice. A slot whose place is not found on a screen that
 * is on view is not shown; it is told once (to the log) and the portal goes on working.
 *
 * What an addition shows and does is given by the caller (content-main.js); this module only places
 * and keeps them.
 */
(function initPortalAdditions(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const dom = portal.dom || (typeof require === 'function' ? require('./dom.js') : {});
  const EXT_IGNORE_ATTR = dom.EXT_IGNORE_ATTR || 'data-katip-ext';

  // With a hyphen: Chrome gives a shadow root to no other unknown element
  const HOST_TAG = 'katip-ek';
  const SLOT_ATTR = 'data-katip-ek';
  const MARK_TEXT = 'Kâtip eklentisi ekledi; portalın kendi özelliği değildir.';
  const PLACES = ['after', 'before', 'append', 'prepend'];
  // Changes are looked at together, at most this often
  const SETTLE_MS = 120;

  /* Kâtip's mark: a small folder with a stamp, in Kâtip's colour (12 px). */
  const MARK_SVG = '<svg class="katip-mark" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">' +
    '<path d="M1.5 4a1 1 0 0 1 1-1h3.6l1.4 1.4h6a1 1 0 0 1 1 1v7.1a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="m5.6 9.2 1.7 1.6 3.2-3.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /*
   * Inline additions follow the portal's light look: its font, small white buttons with a grey
   * border; what sets them apart is Kâtip's mark and a thin line in Kâtip's colour. Kâtip's own design
   * (dark mode included) is used only in floating cards and inside Kâtip's tabs.
   */
  const BASE_CSS = `
    :host { all: initial; display: inline-block; font: inherit; color: #333; line-height: 1.4; vertical-align: middle; }
    :host([data-block]) { display: block; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .katip-mark { flex: none; color: #2e44b0; }
    .k-wrap { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 2px 0 2px 7px; border-left: 2px solid #2e44b0; font-family: inherit; font-size: 12px; }
    :host([data-block]) .k-wrap { display: flex; }
    .k-btn { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; padding: 2px 8px; border: 1px solid #c2cad8; border-radius: 3px; background: #fff; color: #333; font: inherit; cursor: pointer; white-space: nowrap; }
    .k-btn:hover { border-color: #2e44b0; color: #2e44b0; }
    .k-btn:focus-visible { outline: 2px solid #2e44b0; outline-offset: 1px; }
    .k-btn:disabled { opacity: 0.55; cursor: default; }
    .k-badge { display: inline-flex; align-items: center; min-height: 18px; padding: 0 6px; border-radius: 9px; background: #eef0fa; color: #24379a; font-size: 11px; font-weight: 600; white-space: nowrap; }
    .k-badge[data-tone="new"] { background: #e3f1e8; color: #1d7444; }
    .k-badge[data-tone="warn"] { background: #fdf1d8; color: #8f5300; }
    .k-text { color: #555; }
  `;

  /** A host for one addition, with its shadow root, the base style and the mark's title. */
  function makeHost(doc, slotKey, { block = false } = {}) {
    const host = doc.createElement(HOST_TAG);
    host.setAttribute(EXT_IGNORE_ATTR, 'true');
    host.setAttribute(SLOT_ATTR, slotKey);
    if (block) host.setAttribute('data-block', '');
    const shadow = host.attachShadow({ mode: ns.portalElements.shadowMode() });
    shadow.addEventListener('click', (e) => reportClick(slotKey, e), true);
    return { host, shadow };
  }

  /*
   * The activity log: a click on a Kâtip element of the portal is told to the background (written
   * only when the log is on): the place and the button's fixed label, or the name given to a box
   * (data-k-act); its accessible name may hold a document's and is not told.
   */
  function reportClick(slotKey, e) {
    const el = e.target && e.target.closest ? e.target.closest('button, a, [role="button"], input, select') : null;
    if (!el || !ns.portalElements.byUser(e)) return;
    const text = String(el.getAttribute('data-k-act') || (el.hasAttribute('aria-label') ? '' : el.textContent) || '').replace(/\s+/g, ' ').trim();
    const label = text.length <= 40 && !/\d{3,}|[/“”"'‘’«»@\\]/.test(text) ? text : '';
    try {
      chrome.runtime.sendMessage({ type: 'ACTIVITY_EVENT', entry: { k: 'arayuz', o: 'portal-oge-tiklama', m: 'Portaldaki Kâtip öğesine tıklandı', yer: String(slotKey || '').slice(0, 40), a: { oge: label || el.tagName.toLowerCase() } } }).catch(() => {});
    } catch {
      // The extension was reloaded meanwhile
    }
  }

  /** The style element of an addition: the base style and the slot's own. */
  function styleOf(doc, css = '') {
    const style = doc.createElement('style');
    style.textContent = `${BASE_CSS}\n${css}`;
    return style;
  }

  /** The mark: Kâtip's sign with the explanation as its title (and for screen readers). */
  function markOf(doc) {
    const span = doc.createElement('span');
    span.setAttribute('title', MARK_TEXT);
    span.setAttribute('aria-label', MARK_TEXT);
    span.setAttribute('role', 'img');
    span.innerHTML = MARK_SVG;
    return span;
  }

  const isHost = (n) => Boolean(n && n.nodeType === 1 && n.localName === HOST_TAG);
  const hostSlot = (n) => (isHost(n) ? n.getAttribute(SLOT_ATTR) : null);

  function nextElement(n) {
    for (let s = n.nextSibling; s; s = s.nextSibling) if (s.nodeType === 1) return s;
    return null;
  }
  function previousElement(n) {
    for (let s = n.previousSibling; s; s = s.previousSibling) if (s.nodeType === 1) return s;
    return null;
  }

  /** The host of a slot already next to its anchor, or null. */
  function existingHost(anchor, slotKey, place) {
    const is = (n) => hostSlot(n) === slotKey;
    if (place === 'after') {
      // Other additions may sit between (several slots after the same anchor)
      for (let s = nextElement(anchor); isHost(s); s = nextElement(s)) if (is(s)) return s;
      return null;
    }
    if (place === 'before') {
      for (let s = previousElement(anchor); isHost(s); s = previousElement(s)) if (is(s)) return s;
      return null;
    }
    return Array.from(anchor.children || []).find(is) || null;
  }

  function put(anchor, host, place) {
    const parent = anchor.parentNode;
    if (place === 'after') parent.insertBefore(host, anchor.nextSibling);
    else if (place === 'before') parent.insertBefore(host, anchor);
    else if (place === 'prepend') anchor.insertBefore(host, anchor.firstChild);
    else anchor.appendChild(host);
  }

  /** The anchors of a slot on the page: the first match, or every match (each: true). */
  function anchorsOf(slot, doc, scope) {
    const where = scope || doc;
    const out = [];
    const seen = new Set();
    for (const sel of slot.any || []) {
      for (const el of Array.from(where.querySelectorAll(sel))) {
        if (seen.has(el) || isHost(el) || (el.closest && el.closest(HOST_TAG))) continue;
        if (slot.visible && dom.isElementVisible && !dom.isElementVisible(el)) continue;
        seen.add(el);
        out.push(el);
      }
      if (out.length && !slot.each) return out.slice(0, 1);
    }
    return slot.each ? out : out.slice(0, 1);
  }

  /**
   * Keeps the additions of the given slots on the page.
   *   slots: { key: { screen, pref, name, any: [selectors], place, each, visible, inCase, block, with, notWith, notOn, optional } }
   *   isOn(pref): whether additions are wanted on that screen now
   *   isShown(screen): whether that screen (definitions.SCREENS key) is on view
   *   scopeOf(slot): where to look (e.g. the case window); default the document
   *   build: { key: (shadow, anchor, ctx) => { update?() } } — draws an addition into its shadow root
   *   onMissing({ slot, screen, name, looked }): a place not found (once per slot while the page lives)
   */
  function createAdditions({ doc = root.document, slots = {}, isOn = () => false, isShown = () => true, shownNow = null, scopeOf = () => null, build = {}, onMissing = () => {}, allowed = () => true } = {}) {
    const live = new Map(); // host -> { key, anchor, view }
    const told = new Set();
    let observer = null;
    let timer = null;
    let running = false;

    function removeHost(host) {
      live.delete(host);
      if (host.parentNode) host.parentNode.removeChild ? host.parentNode.removeChild(host) : host.remove();
    }

    /** One pass: what is wanted is put in place, what is no longer wanted is taken away. */
    function reconcile() {
      const result = { added: 0, removed: 0, missing: [] };
      const wanted = new Set();
      // The screens on view are looked at once a pass; nothing is added on a page where it may not be
      const shown = typeof shownNow === 'function' ? new Set(shownNow()) : null;
      const onView = (screen) => (shown ? shown.has(screen) : isShown(screen));
      const may = allowed();
      for (const [key, slot] of Object.entries(may ? slots : {})) {
        if (!PLACES.includes(slot.place) || typeof build[key] !== 'function') continue;
        if (!isOn(slot.pref) || !onView(slot.screen)) continue;
        // A slot may also need something on the page (with) or be left out beside something (notWith)
        if ((slot.with || []).some((sel) => !doc.querySelector(sel)) || (slot.notWith || []).some((sel) => doc.querySelector(sel))) continue;
        // …or not be wanted while another screen is on view (the lists of the hiding pages)
        if ((slot.notOn || []).some(onView)) continue;
        const anchors = anchorsOf(slot, doc, scopeOf(slot));
        if (!anchors.length) {
          // optional: missing for a good reason at times (a list before its query)
          if (slot.optional) continue;
          result.missing.push(key);
          if (!told.has(key)) {
            told.add(key);
            onMissing({ slot: key, screen: slot.screen, name: slot.name, looked: (slot.any || []).slice(0, 4) });
          }
          continue;
        }
        for (const anchor of anchors) {
          let host = existingHost(anchor, key, slot.place);
          if (host && live.has(host)) {
            wanted.add(host);
            // The portal drew the anchor anew beside an addition it left in place (a new query's list)
            const item = live.get(host);
            if (item.anchor !== anchor) {
              item.anchor = anchor;
              if (item.view && typeof item.view.anchorRenewed === 'function') item.view.anchorRenewed();
            }
            continue;
          }
          if (host) removeHost(host); // left by an earlier page script run: drawn again
          const made = makeHost(doc, key, { block: Boolean(slot.block) });
          host = made.host;
          made.shadow.appendChild(styleOf(doc, slot.css || ''));
          let view = null;
          try {
            view = build[key](made.shadow, anchor, { mark: () => markOf(doc), doc }) || null;
          } catch (err) {
            continue;
          }
          put(anchor, host, slot.place);
          live.set(host, { key, anchor, view });
          wanted.add(host);
          result.added++;
        }
      }
      for (const host of Array.from(live.keys())) {
        if (!wanted.has(host) || !host.isConnected) {
          removeHost(host);
          result.removed++;
        }
      }
      return result;
    }

    /** Every addition shown is told that what it shows may have changed (counts, states). */
    function update(key = null) {
      for (const [host, item] of live) {
        if (key && item.key !== key) continue;
        if (item.view && typeof item.view.update === 'function') {
          try { item.view.update(); } catch { /* the next pass draws it again */ }
        }
        if (!host.isConnected) live.delete(host);
      }
    }

    /** Every addition is taken away (the choice was turned off, or the page is left). */
    function clear() {
      for (const host of Array.from(live.keys())) removeHost(host);
      // Hosts not known here (an earlier instance of the content script) go as well
      for (const el of Array.from(doc.querySelectorAll(HOST_TAG))) if (el.parentNode) el.remove();
    }

    const ownOnly = (records) => records.every((r) => {
      const nodes = [...Array.from(r.addedNodes || []), ...Array.from(r.removedNodes || [])];
      return nodes.length > 0 && nodes.every(isHost);
    });

    function schedule() {
      if (timer || !running) return;
      timer = setTimeout(() => {
        timer = null;
        if (running) reconcile();
      }, SETTLE_MS);
    }

    function start() {
      if (running) return;
      running = true;
      reconcile();
      if (typeof root.MutationObserver === 'function' && doc.documentElement) {
        observer = new root.MutationObserver((records) => {
          if (!ownOnly(records)) schedule();
        });
        // Windows open and close by their class and style: those changes count as well
        observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
      }
    }

    function stop() {
      running = false;
      if (observer) observer.disconnect();
      observer = null;
      if (timer) clearTimeout(timer);
      timer = null;
    }

    return {
      reconcile,
      update,
      clear,
      start,
      stop,
      get running() { return running; },
      get count() { return live.size; }
    };
  }

  /**
   * The additions of the screen contracts (definitions ADDITIONS) kept on this page: on the screens on
   * view (compat), never on the login or session-ended page. isOn, build and onMissing as above.
   */
  function keepOnPage({ isOn, build, onMissing, doc = root.document } = {}) {
    const defs = portal.definitions || require('./definitions.js');
    const compat = portal.compat || require('./compat.js');
    const caseWindow = portal.caseWindow || require('./case-window.js');
    const pageState = portal.pageState;
    return createAdditions({
      doc,
      slots: defs.ADDITIONS || {},
      isOn,
      build,
      onMissing,
      shownNow: () => compat.shownScreens(doc),
      scopeOf: (slot) => (slot.inCase ? caseWindow.findCaseContainer(doc) : null),
      allowed: () => !(pageState && pageState.isSessionEndedPage && pageState.isSessionEndedPage())
    });
  }

  /**
   * Calls fn when one of the portal's own tabs of the case window is clicked (Kâtip's tabs, in their
   * own <katip-ek>, are not the portal's). Listens on the document; nothing of the portal is touched.
   */
  function onCaseTabClick(fn, doc = root.document) {
    const defs = portal.definitions || require('./definitions.js');
    const bar = defs.CASE_WINDOW.TAB_BAR;
    doc.addEventListener('click', (e) => {
      const t = e && e.target;
      if (!t || typeof t.closest !== 'function' || t.closest(HOST_TAG)) return;
      if (t.closest(`${bar} a, ${bar} li`)) fn();
    }, true);
  }

  /** The line written to the log when a place is not found (no personal data: names only). */
  function missingText({ screen, name, looked }, screens) {
    const s = screens && screens[screen] ? screens[screen].name : screen;
    return `Kâtip öğesi gösterilmedi: “${s}” ekranında ${name} bulunamadı${looked && looked.length ? ` (aranan: ${looked.join(', ')})` : ''}. ` +
      'Portal değişmiş olabilir; portal çalışmayı sürdürür. Bu satır kişisel bilgi içermez, hata bildirimine eklenebilir.';
  }

  const exported = { HOST_TAG, SLOT_ATTR, MARK_TEXT, MARK_SVG, BASE_CSS, PLACES, makeHost, markOf, anchorsOf, existingHost, createAdditions, keepOnPage, onCaseTabClick, missingText };
  portal.additions = exported;
  if (typeof module === 'object' && module.exports) module.exports = exported;
})(typeof globalThis !== 'undefined' ? globalThis : self);
