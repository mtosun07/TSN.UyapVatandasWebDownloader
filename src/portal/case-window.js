/**
 * The case window: finding it, the case it shows and its Evrak tab.
 */
(function initPortalCaseWindow(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { CASE_WINDOW, EVRAK_TAB, WINDOWS } = portal.definitions || require('./definitions.js');
  const { normTr, lineText, isElementVisible, queryFirst } = portal.dom || require('./dom.js');

  function isCaseModal(el) {
    return Boolean(el && (CASE_WINDOW.MODAL_IDS.includes(el.id) || el.querySelector(CASE_WINDOW.TITLE)));
  }

  /** The visible case window (the modal itself), else null. */
  function findOpenCaseModal(doc = document) {
    for (const id of CASE_WINDOW.MODAL_IDS) {
      const el = doc.getElementById(id);
      if (el && isElementVisible(el)) return el;
    }
    const title = doc.getElementById(CASE_WINDOW.TITLE_ID);
    if (title && isElementVisible(title)) return title.closest(WINDOWS.MODAL) || title.closest(CASE_WINDOW.DIALOG) || null;
    return null;
  }

  /**
   * The part of the page that holds the open case: the dialog of the case window, else the window
   * itself, else another dialog or a part of the page with the marks of a case; null when no case
   * is open.
   */
  function findCaseContainer(doc = document) {
    const dialog = doc.getElementById(CASE_WINDOW.DIALOG_ID);
    if (dialog && isElementVisible(dialog)) return dialog;

    const modal = findOpenCaseModal(doc);
    if (modal) return modal;

    for (const dlg of doc.querySelectorAll(CASE_WINDOW.OPEN_DIALOGS)) {
      if (isElementVisible(dlg) && dlg.querySelector(CASE_WINDOW.MARKS)) return dlg;
    }

    for (const id of CASE_WINDOW.INLINE_IDS) {
      const el = doc.getElementById(id);
      if (el && isElementVisible(el)) return el.closest(CASE_WINDOW.INLINE_FRAME) || el;
    }

    return null;
  }

  function isCaseOpen(doc = document) {
    return Boolean(findCaseContainer(doc));
  }

  function extractCaseInfo(caseContainer, doc = document) {
    const scope = caseContainer || doc;
    let rawTitle = '';
    for (const sel of CASE_WINDOW.TITLES) {
      const el = scope.querySelector(sel) || doc.querySelector(sel);
      rawTitle = lineText(el);
      if (rawTitle) break;
    }

    if (!rawTitle) {
      rawTitle = lineText(scope.querySelector(CASE_WINDOW.ROOT_FOLDER));
    }

    return parseCaseTitle(rawTitle);
  }

  /** The case shown in the open case window ({ title, caseNo, courtName, caseType }), else null. */
  function openCaseInfo(doc = document) {
    const container = findCaseContainer(doc);
    return container ? extractCaseInfo(container, doc) : null;
  }

  /**
   * Case number, court and case type from the case window title:
   * "<Esas No> - <Mahkeme> - <Dosya Türü>", or for Danıştay "<Daire> <Dosya No>" (no separator).
   */
  function parseCaseTitle(rawTitle) {
    const parts = rawTitle.split(CASE_WINDOW.TITLE_SEPARATOR).map((p) => p.trim()).filter(Boolean);
    const caseNoMatch = rawTitle.match(CASE_WINDOW.CASE_NO);
    const trailingNo = parts.length === 1 ? rawTitle.match(CASE_WINDOW.TRAILING_CASE_NO) : null;
    if (trailingNo) {
      return {
        title: rawTitle,
        caseNo: trailingNo[2].replace(/\s+/g, ''),
        courtName: trailingNo[1].trim(),
        caseType: ''
      };
    }

    return {
      title: rawTitle || 'Açık Dava Dosyası',
      caseNo: caseNoMatch ? caseNoMatch[1].replace(/\s+/g, '') : (parts[0] || ''),
      courtName: parts.length >= 2 ? parts[1] : '',
      caseType: parts.length >= 3 ? parts.slice(2).join(' - ') : ''
    };
  }

  function findEvrakTabState(caseContainer, doc = document) {
    const scope = caseContainer || doc;

    let tabLink = queryFirst(scope, EVRAK_TAB.LINKS);

    if (!tabLink) {
      tabLink = Array.from(scope.querySelectorAll(CASE_WINDOW.TAB_LINKS))
        .find((link) => EVRAK_TAB.LINK_TEXTS.includes(normTr(link.textContent))) || null;
    }

    let pane = scope.querySelector(EVRAK_TAB.PANE) || doc.getElementById(EVRAK_TAB.PANE_ID);

    if (!pane && tabLink) {
      const href = tabLink.getAttribute('href') || tabLink.getAttribute('data-target') || '';
      if (href.startsWith('#') && href.length > 1) {
        pane = scope.querySelector(href) || doc.getElementById(href.slice(1));
      }
    }

    if (!pane) {
      pane = scope.querySelector(EVRAK_TAB.RESULT);
    }

    const tabLi = tabLink ? tabLink.closest('li') : null;
    // The page holds every tab; the portal hides (display: none) those the user may not open for
    // this case. Only the tab itself is looked at: tabs that do not fit move into a closed menu.
    const view = doc.defaultView;
    const isHidden = Boolean(tabLink && view && [tabLink, tabLi].some((el) => el && view.getComputedStyle(el).display === 'none') &&
      !(pane && isElementVisible(pane)));
    // aria-expanded counts only where there is no pane to look at: when another case is opened in the
    // same page, the portal goes back to the first tab but leaves aria-expanded="true" on Evrak.
    const isActive = Boolean(
      (pane && isElementVisible(pane)) ||
      (tabLi && tabLi.classList.contains(CASE_WINDOW.ACTIVE_TAB_CLASS)) ||
      (tabLink && !pane && tabLink.getAttribute('aria-expanded') === 'true') ||
      (!tabLink && scope.querySelector(EVRAK_TAB.TREE_WITHOUT_TABS))
    );

    return {
      tabLink,
      pane: pane || scope,
      isActive: isActive && !isHidden,
      isHidden
    };
  }

  const exported = {
    isCaseModal,
    findOpenCaseModal,
    findCaseContainer,
    isCaseOpen,
    extractCaseInfo,
    openCaseInfo,
    parseCaseTitle,
    findEvrakTabState
  };

  portal.caseWindow = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
