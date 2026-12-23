/**
 * Windows and messages the portal shows over the page, the pages it shows in its own place (login,
 * error) and its failed requests.
 *
 * Information windows (announcements, KVKK notice) are Bootstrap modals; a modal element may keep
 * the "in" class while it is hidden, so only what is actually visible counts. Only their "Kapat"
 * button is pressed.
 */
(function initPortalPageState(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { CASE_WINDOW, EVRAK_TAB, MENU, SAVE, SESSION_ENDED, WINDOWS } = portal.definitions || require('./definitions.js');
  const { normTr, lineText, sleep, isElementVisible, hasAnyClass, clickNeutral } = portal.dom || require('./dom.js');
  const { isPageLoading } = portal.loading || require('./loading.js');
  const { isCaseModal, findOpenCaseModal } = portal.caseWindow || require('./case-window.js');

  /** Close button of a window: its “Kapat” button, else its header’s ×. Never “Tekrar Gösterme”. */
  function dismissButtonOf(modal) {
    const buttons = Array.from(modal.querySelectorAll(WINDOWS.BUTTONS));
    const kapat = buttons.find((b) => normTr(b.textContent) === WINDOWS.CLOSE_TEXT && isElementVisible(b));
    if (kapat) return kapat;
    const x = modal.querySelector(WINDOWS.HEADER_CLOSE);
    return x && isElementVisible(x) ? x : null;
  }

  /** A visible information window (not the case window) and its close button, else null. */
  function findInfoModal(doc) {
    for (const modal of doc.querySelectorAll(WINDOWS.MODAL)) {
      if (isCaseModal(modal) || !isElementVisible(modal)) continue;
      const button = dismissButtonOf(modal);
      if (button) return { modal, button };
    }
    return null;
  }

  /** The login page or UYAP's error page shown instead of the portal. */
  function isSessionEndedPage(doc = document) {
    if (doc.getElementById(MENU.ROOT_ID)) return false;
    const text = normTr(doc.body ? doc.body.textContent : '').slice(0, 4000);
    return (text.includes(SESSION_ENDED.SESSION_WORD) && SESSION_ENDED.ENDED_WORDS.some((w) => text.includes(w))) ||
      SESSION_ENDED.LOGIN_TEXTS.some((t) => text.includes(t));
  }

  /**
   * What the page shows now, for the log when something went wrong: its address (without the query
   * part), the windows on it and, when it is not the portal's own page, its text. The case window is
   * left out.
   */
  function describePage(doc = document) {
    const clean = (t, max) => {
      const s = String(t || '').replace(/\s+/g, ' ').trim();
      return s.length > max ? `${s.slice(0, max - 1)}…` : s;
    };
    const out = [];
    const loc = doc.location;
    if (loc) out.push(`adres: ${loc.pathname}`);
    const portal = Boolean(doc.getElementById(MENU.ROOT_ID) || findOpenCaseModal(doc));
    if (!portal) {
      const text = doc.body ? (typeof doc.body.innerText === 'string' ? doc.body.innerText : doc.body.textContent) : '';
      out.push(`portal sayfası değil: “${clean(doc.title, 80)}” — “${clean(text, 400)}”`);
    }
    for (const el of doc.querySelectorAll(WINDOWS.MESSAGES)) {
      if (isCaseModal(el) || el.closest(CASE_WINDOW.INSIDE) || !isElementVisible(el)) continue;
      const text = clean(el.textContent, 300);
      if (text) out.push(`ekrandaki ileti: “${text}”`);
      if (out.length >= 5) break;
    }
    if (portal && isPageLoading(doc)) out.push(doc.hidden ? 'sayfa yükleniyor görünüyor (sekme arka planda)' : 'sayfa yükleniyor görünüyor');
    return out.join('; ');
  }

  function isFloatingOverlayElement(el, treeRoot, mainModal, evrakPane) {
    if (!el || el.nodeType !== 1 || !isElementVisible(el)) return false;
    if (el.classList && el.classList.contains(WINDOWS.TOOLTIP_CLASS)) return false;
    if (treeRoot && (el === treeRoot || el.contains(treeRoot))) return false;
    if (mainModal && (el === mainModal || el.contains(mainModal))) return false;
    if (evrakPane && (el === evrakPane || el.contains(evrakPane))) return false;

    const win = el.ownerDocument ? el.ownerDocument.defaultView : window;
    const style = win ? win.getComputedStyle(el) : null;
    if (!style) return false;

    if (style.position === 'fixed' || style.position === 'absolute') {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 30 && rect.height >= 16) {
        return true;
      }
    }
    return false;
  }

  function collectVisibleOverlays(doc = document, treeRoot = null) {
    const set = new Set();
    for (const el of doc.querySelectorAll(WINDOWS.OVERLAYS)) {
      if (isElementVisible(el)) {
        set.add(el);
      }
    }

    // Also detect custom tag/class-free floating popups attached under body or modal
    const mainModal = doc.getElementById(CASE_WINDOW.DIALOG_ID);
    const evrakPane = doc.getElementById(EVRAK_TAB.PANE_ID);
    const rootsToCheck = [doc.body, mainModal].filter(Boolean);
    for (const r of rootsToCheck) {
      if (!r.children) continue;
      for (let i = 0; i < r.children.length; i += 1) {
        const ch = r.children[i];
        if (isFloatingOverlayElement(ch, treeRoot, mainModal, evrakPane)) {
          set.add(ch);
        }
      }
    }

    return set;
  }

  function detectPortalErrorDialog(doc, preClickOverlays, treeRoot) {
    const overlays = collectVisibleOverlays(doc, treeRoot);
    for (const ov of overlays) {
      if (preClickOverlays.has(ov)) continue;
      if (treeRoot && ov.contains(treeRoot)) continue;

      const text = normTr(ov.textContent);
      if (WINDOWS.SESSION_TEXTS.some((t) => text.includes(t))) {
        return { isSessionExpired: true, message: 'UYAP oturum süreniz sona ermiş görünüyor. Lütfen yeniden giriş yapıp devam edin.', element: ov };
      }

      // Only treat as error dialog if it has no Kaydet/İndir option inside it and contains error keywords
      const hasSaveText = SAVE.TEXT.test(text);
      if (!hasSaveText && (WINDOWS.ERROR_TEXTS.some((t) => text.includes(t)) || hasAnyClass(ov, WINDOWS.ERROR_CLASSES))) {
        const cleanMsg = lineText(ov).slice(0, 180);
        return { isSessionExpired: false, message: cleanMsg || 'Portal evrak hatası bildirdi.', element: ov };
      }
    }
    return null;
  }

  /**
   * Closes only secondary overlays/modals/menus opened by selecting an item,
   * strictly protecting the main case modal (#modal-dialog / treeRoot ancestor).
   */
  async function cleanupSecondaryOverlays(preClickOverlays, treeRoot, doc = document, signal = null) {
    const currentOverlays = collectVisibleOverlays(doc, treeRoot);
    for (const ov of currentOverlays) {
      if (preClickOverlays && preClickOverlays.has(ov)) continue;
      if (treeRoot && (ov.contains(treeRoot) || ov === treeRoot)) continue;
      const mainModal = doc.getElementById(CASE_WINDOW.DIALOG_ID);
      if (mainModal && (ov === mainModal || ov.contains(mainModal))) continue;

      let closed = false;
      for (const sel of WINDOWS.CLOSE_BUTTONS) {
        const btn = ov.querySelector(sel);
        if (btn && isElementVisible(btn)) {
          btn.click();
          closed = true;
          break;
        }
      }

      if (!closed) {
        const buttons = ov.querySelectorAll(WINDOWS.ALL_BUTTONS);
        for (const b of buttons) {
          if (!isElementVisible(b)) continue;
          const t = normTr(b.textContent || b.getAttribute('value') || '');
          if (WINDOWS.CLOSE_TEXTS.includes(t)) {
            b.click();
            closed = true;
            break;
          }
        }
      }

      // If it is a floating context menu / dropdown (not a modal), click neutral whitespace inside Evrak tab
      if (!closed && !hasAnyClass(ov, [WINDOWS.MODAL_CLASS, WINDOWS.BOOTBOX_CLASS])) {
        clickNeutral(doc.getElementById(EVRAK_TAB.RESULT_ID) || doc.body);
      }
    }

    await sleep(60, signal);
  }

  /** Calls fn whenever something on the page changes; false when that cannot be watched. */
  function watchChanges(fn, doc = document) {
    if (typeof MutationObserver !== 'function' || !doc.body) return false;
    new MutationObserver(() => fn()).observe(doc.body, { childList: true, subtree: true });
    return true;
  }

  // Requests the portal answered with an error, the latest last: { at, path, status }
  const failedRequests = [];

  /** Remembers the portal's failed requests (address without its query part, and the status). */
  function watchFailedRequests() {
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!(e.responseStatus >= 400)) continue;
          let path = '';
          try {
            const u = new URL(e.name);
            if (u.origin !== location.origin) continue;
            path = u.pathname;
          } catch {
            continue;
          }
          failedRequests.push({ at: Date.now(), path, status: e.responseStatus });
          if (failedRequests.length > 20) failedRequests.shift();
        }
      }).observe({ type: 'resource' });
    } catch {
      // Not offered by this Chrome version
    }
  }

  /** The failed requests of the last ms milliseconds. */
  function recentFailedRequests(ms) {
    const now = Date.now();
    return failedRequests.filter((f) => now - f.at < ms);
  }

  const exported = {
    dismissButtonOf,
    findInfoModal,
    isSessionEndedPage,
    describePage,
    collectVisibleOverlays,
    detectPortalErrorDialog,
    cleanupSecondaryOverlays,
    watchChanges,
    watchFailedRequests,
    recentFailedRequests
  };

  portal.pageState = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
