/**
 * Saving a document of the tree: the portal's own download by double click, else the click menu
 * ("Görüntüle" / "Kaydet"), whatever elements the portal draws it with.
 */
(function initPortalSaveDocument(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { CASE_WINDOW, LOADING, SAVE, TREE, WINDOWS } = portal.definitions || require('./definitions.js');
  const { sleep, normTr, isExtensionOwnedElement, isElementVisible, hasAnyClass, clickNeutral, dispatchMouseClickSequence } = portal.dom || require('./dom.js');
  const { isPortalBusy, waitUntilPortalIdle } = portal.loading || require('./loading.js');
  const { findCaseContainer, findEvrakTabState } = portal.caseWindow || require('./case-window.js');
  const compat = portal.compat || require('./compat.js');
  const { collectVisibleOverlays, detectPortalErrorDialog, cleanupSecondaryOverlays } = portal.pageState || require('./page-state.js');
  const bridge = portal.bridge || require('./bridge.js');
  const { isFileElement, parentGlobalNoOf, findDocumentTreeRoot, currentTree, activateEvrakTab, locateLiveFileElement, parentEntryOf, ensureAncestorsVisible, openAttachmentsOf } = portal.documentTree || require('./document-tree.js');

  function isTreeInternalNode(el, treeRoot) {
    if (!el || el.nodeType !== 1) return false;
    if (isFileElement(el)) return true;
    if (hasAnyClass(el, [TREE.FOLDER_CLASS, TREE.TOGGLE_CLASS, TREE.ROOT_CLASS])) {
      return true;
    }
    if (treeRoot && (el === treeRoot || treeRoot.contains(el))) {
      // Any LI/UL/SPAN/DIV that is part of the filetree itself (not a floating context menu)
      if (!el.closest(WINDOWS.MENUS_IN_TREE)) {
        return true;
      }
    }
    return false;
  }

  function hasSaveKeywordFast(el) {
    const txt = normTr(el.textContent || el.getAttribute('value') || '');
    if (txt && txt.length <= 60 && SAVE.WORDS.some((w) => txt.includes(w))) {
      return true;
    }
    const attr = normTr(
      `${el.getAttribute('title') || ''} ${el.getAttribute('aria-label') || ''} ${el.id || ''}`
    );
    return SAVE.WORDS.some((w) => attr.includes(w));
  }

  /**
   * Records all Save-like visible elements and their screen coordinates before clicking `.file`,
   * so any newly shown OR repositioned context menu ("Görüntüle / Kaydet") is immediately identified.
   */
  function capturePreClickSaveSnapshot(doc = document, treeRoot = null) {
    const map = new Map();
    if (!doc.body) return map;

    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (isExtensionOwnedElement(node)) return NodeFilter.FILTER_REJECT;
        if (hasAnyClass(node, [WINDOWS.TOOLTIP_CLASS])) return NodeFilter.FILTER_REJECT;
        if (treeRoot && node === treeRoot) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let current = walker.nextNode();
    while (current) {
      if (current.children.length <= 6 && hasSaveKeywordFast(current) && isElementVisible(current)) {
        const r = current.getBoundingClientRect();
        map.set(current, { left: Math.round(r.left), top: Math.round(r.top) });
      }
      current = walker.nextNode();
    }
    return map;
  }

  function evaluateSaveTextScore(el, allowIconOnly) {
    const primaryText = normTr(el.textContent || el.getAttribute('value') || '');
    const attrText = normTr(
      [
        el.getAttribute('aria-label') || '',
        ...TREE.TOOLTIP_ATTRS.map((name) => el.getAttribute(name) || '')
      ].join(' ')
    );

    if (primaryText.length > 55) return 0;

    // Reject dangerous/unrelated actions immediately
    for (const bad of SAVE.OTHER_ACTIONS) {
      if (primaryText === bad) return 0;
      if (primaryText.includes(bad) && !primaryText.includes(SAVE.SAVE_WORD) && !primaryText.includes(SAVE.DOWNLOAD_WORD)) {
        return 0;
      }
    }
    // If element wraps both "görüntüle" and "kaydet", it's the menu container, not the "Kaydet" item itself
    if (primaryText.includes(SAVE.VIEW_WORD) && primaryText.includes(SAVE.SAVE_WORD)) {
      return 0;
    }

    if (SAVE.EXACT_TEXTS.includes(primaryText)) return 100;
    if (SAVE.TEXT_START.test(primaryText)) return 90;
    if (SAVE.TEXT.test(primaryText) && primaryText.length <= 36) return 80;
    if (!primaryText && SAVE.ATTR_TEXT.test(attrText)) return 72;

    if (
      allowIconOnly &&
      (SAVE.ICON_IDS.includes(el.id) ||
        el.hasAttribute('download') ||
        (el.querySelector && el.querySelector(SAVE.ICONS)))
    ) {
      return 65;
    }

    return 0;
  }

  function resolvePopupAndItemRow(leafEl, treeRoot, mainModal, evrakPane) {
    const leafText = normTr(leafEl.textContent || leafEl.getAttribute('value') || '');
    let itemRowEl = leafEl;
    let cur = leafEl.parentElement;

    // Walk up while ancestor still represents only this single menu item (e.g. span -> nobr -> .b-m-ibody -> .b-m-item)
    while (cur && cur.nodeType === 1 && cur !== cur.ownerDocument.body && cur !== mainModal && cur !== evrakPane) {
      if (treeRoot && cur.contains(treeRoot)) break;
      const curText = normTr(cur.textContent || '');
      if (leafText && curText === leafText) {
        itemRowEl = cur;
        cur = cur.parentElement;
      } else {
        break;
      }
    }

    // Continue walking up to find the enclosing floating menu / modal container
    let popupContainer = null;
    let anc = itemRowEl.parentElement;
    while (anc && anc.nodeType === 1 && anc !== anc.ownerDocument.body) {
      if (treeRoot && (anc === treeRoot || anc.contains(treeRoot))) break;
      if (mainModal && anc === mainModal) break;
      if (evrakPane && anc === evrakPane) break;

      const win = anc.ownerDocument ? anc.ownerDocument.defaultView : window;
      const style = win ? win.getComputedStyle(anc) : null;
      const isPosPopup = Boolean(style && (style.position === 'absolute' || style.position === 'fixed'));
      const isKnownOverlay = anc.matches(WINDOWS.MENU_OR_DIALOG);

      if (isPosPopup || isKnownOverlay) {
        popupContainer = anc;
      }
      anc = anc.parentElement;
    }

    return { itemRowEl, popupContainer };
  }

  /**
   * Tag-agnostic & class-agnostic finder for UYAP's "Kaydet" option.
   * Detects custom JSP/jQuery floating context menus (e.g. "Görüntüle / Kaydet" div/span/nobr/li/td popups),
   * Bootbox/Bootstrap modals, inline preview toolbars, and same-origin viewer iframes.
   */
  function findBestSaveCandidate(doc, evrakPane, treeRoot, preClickSaveMap, preClickOverlays) {
    const mainModal = doc.getElementById(CASE_WINDOW.DIALOG_ID);
    const currentOverlays = collectVisibleOverlays(doc, treeRoot);
    const newOverlays = [];
    for (const ov of currentOverlays) {
      if (!preClickOverlays.has(ov) && (!treeRoot || !ov.contains(treeRoot))) {
        newOverlays.push(ov);
      }
    }

    const rootsToWalk = [];
    if (doc.body) {
      rootsToWalk.push({ root: doc.body, fromIframe: false });
    }

    // Include same-origin viewer iframes if any appeared
    const iframes = [
      ...newOverlays.flatMap((ov) => Array.from(ov.querySelectorAll('iframe'))),
      ...(evrakPane ? Array.from(evrakPane.querySelectorAll('iframe')) : [])
    ];
    for (const ifr of iframes) {
      try {
        if (isElementVisible(ifr) && ifr.contentDocument && ifr.contentDocument.body) {
          rootsToWalk.push({ root: ifr.contentDocument.body, fromIframe: true });
        }
      } catch {
        // Ignore cross-origin iframe
      }
    }

    let bestCandidate = null;
    let bestScore = 0;

    for (const { root: walkRoot, fromIframe } of rootsToWalk) {
      const ownerDoc = walkRoot.ownerDocument || doc;
      const walker = ownerDoc.createTreeWalker(walkRoot, NodeFilter.SHOW_ELEMENT, {
        acceptNode(node) {
          if (isExtensionOwnedElement(node)) return NodeFilter.FILTER_REJECT;
          if (hasAnyClass(node, [WINDOWS.TOOLTIP_CLASS])) return NodeFilter.FILTER_REJECT;
          if (!fromIframe && isTreeInternalNode(node, treeRoot)) {
            if (node === treeRoot) {
              // Fast skip entire document tree unless a floating menu was injected inside it
              const injectedMenu = treeRoot.querySelector(WINDOWS.MENUS_IN_TREE);
              if (!injectedMenu) return NodeFilter.FILTER_REJECT;
            }
            if (isFileElement(node) || hasAnyClass(node, [TREE.FOLDER_CLASS, TREE.TOGGLE_CLASS])) {
              return NodeFilter.FILTER_REJECT;
            }
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      let el = walker.nextNode();
      while (el) {
        if (el.children.length <= 6 && !el.disabled && !el.classList.contains('disabled') && el.getAttribute('aria-disabled') !== 'true') {
          const baseTextScore = evaluateSaveTextScore(el, fromIframe);
          if (baseTextScore > 0 && isElementVisible(el)) {
            const rect = el.getBoundingClientRect();
            const prevPos = preClickSaveMap ? preClickSaveMap.get(el) : null;
            const isNewlyVisibleOrMoved =
              fromIframe ||
              !prevPos ||
              Math.hypot(Math.round(rect.left) - prevPos.left, Math.round(rect.top) - prevPos.top) > 4;

            const { itemRowEl, popupContainer } = resolvePopupAndItemRow(el, treeRoot, mainModal, evrakPane);
            const isInsideNewOverlay = Boolean(
              fromIframe ||
              (popupContainer && (!preClickOverlays.has(popupContainer) || isNewlyVisibleOrMoved)) ||
              newOverlays.some((ov) => ov.contains(el))
            );

            const containerText = popupContainer ? normTr(popupContainer.textContent) : '';
            // Signature of UYAP's "Görüntüle / Kaydet" popup
            const isEvrakActionPopup = Boolean(
              popupContainer &&
              containerText.length <= 200 &&
              SAVE.PREVIEW_WORDS.some((w) => containerText.includes(w))
            );

            const isInsideActiveEvrakPane = Boolean(evrakPane && evrakPane.contains(el));
            const isInsidePreviewToolbar = Boolean(
              isInsideActiveEvrakPane &&
              el.closest(SAVE.PREVIEW_TOOLBARS)
            );

            // Safety scope guard: never click unrelated Save buttons on other UYAP tabs/forms
            const allowedByScope =
              isEvrakActionPopup ||
              isInsideNewOverlay ||
              (isInsideActiveEvrakPane && isNewlyVisibleOrMoved) ||
              isInsidePreviewToolbar;

            if (allowedByScope) {
              let score = baseTextScore;
              if (isEvrakActionPopup) score += 70;
              if (isInsideNewOverlay) score += 35;
              if (isNewlyVisibleOrMoved) score += 30;

              // Prefer the innermost text element as leafEl so events bubble naturally through all wrappers
              const hasMatchingChild = Array.from(el.children).some((ch) => evaluateSaveTextScore(ch, fromIframe) >= baseTextScore);
              if (!hasMatchingChild) {
                score += 6;
              }
              if (itemRowEl.tagName === 'BUTTON' || itemRowEl.tagName === 'A' || itemRowEl.getAttribute('role') === 'menuitem') {
                score += 4;
              }

              if (score > bestScore) {
                bestScore = score;
                if (popupContainer && !newOverlays.includes(popupContainer)) {
                  newOverlays.push(popupContainer);
                }
                bestCandidate = {
                  leafEl: el,
                  itemRowEl: itemRowEl || el,
                  popupContainer,
                  score
                };
              }
            }
          }
        }
        el = walker.nextNode();
      }
    }

    return {
      candidate: bestCandidate,
      element: bestCandidate ? bestCandidate.itemRowEl : null,
      score: bestScore,
      newOverlays
    };
  }

  /**
   * Extracts any direct/blob/viewer URL visible in the opened Save control or viewer container
   * for use only if the primary chrome.downloads UI flow does not emit an event.
   */
  function extractDomFallbackUrl(saveEl, newOverlays, evrakPane, doc = document) {
    const candidates = [];

    if (saveEl) {
      const href = saveEl.getAttribute('href') || saveEl.getAttribute('data-url') || saveEl.getAttribute('data-href') || '';
      if (href && !href.toLowerCase().startsWith('javascript:') && href !== '#') {
        candidates.push(href);
      }
      const childLink = saveEl.querySelector && saveEl.querySelector('a[href]');
      if (childLink) {
        const chHref = childLink.getAttribute('href') || '';
        if (chHref && !chHref.toLowerCase().startsWith('javascript:') && chHref !== '#') {
          candidates.push(chHref);
        }
      }
    }

    const containers = [...(newOverlays || []), evrakPane].filter(Boolean);
    for (const c of containers) {
      const embeds = c.querySelectorAll('a[download][href], iframe[src], embed[src], object[data]');
      for (const emb of embeds) {
        const raw = emb.getAttribute('href') || emb.getAttribute('src') || emb.getAttribute('data') || '';
        if (!raw || raw === '#' || raw.startsWith('about:') || raw.toLowerCase().startsWith('javascript:')) continue;
        candidates.push(raw);
      }
    }

    for (const raw of candidates) {
      try {
        const resolved = new URL(raw, doc.location ? doc.location.href : window.location.href).href;
        if (resolved.startsWith('blob:') || resolved.startsWith('data:') || resolved.startsWith('http:') || resolved.startsWith('https:')) {
          return resolved;
        }
      } catch {
        // Ignore malformed URL
      }
    }
    return '';
  }

  /**
   * Selects a document or attachment in the tree and has the portal save it.
   *
   * hooks: { signal, hasDownloadStarted(): boolean, timeoutMs }
   * @returns {Promise<{ directDownload, clickedSave, fallbackDomUrl, via, cleanup(signal) }>} via:
   *   "dblclick" when the portal's own download of this very row was used; cleanup closes what the
   *   portal opened over the case window meanwhile
   */
  async function selectItemAndClickSave(item, hooks = {}, doc = document) {
    const {
      signal = null,
      hasDownloadStarted = () => false,
      timeoutMs = 20000
    } = hooks;

    await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);

    const caseContainer = findCaseContainer(doc);
    if (!caseContainer) {
      const err = new Error('Dava dosyası penceresi açık değil.');
      err.code = 'CASE_CLOSED';
      throw err;
    }

    const evrakTab = findEvrakTabState(caseContainer, doc);
    if (!evrakTab.isActive) {
      await activateEvrakTab(signal, doc);
    }

    // The tree may be redrawn by the portal for a moment; wait for it before giving up.
    const refreshedTab = findEvrakTabState(caseContainer, doc);
    let treeRoot = findDocumentTreeRoot(refreshedTab.pane);
    const treeWaitStart = Date.now();
    while (!treeRoot && Date.now() - treeWaitStart < TREE.WAIT_MS) {
      await sleep(300, signal);
      treeRoot = findDocumentTreeRoot(findEvrakTabState(caseContainer, doc).pane);
    }
    if (!treeRoot) {
      compat.report('evrakTab', 'tree');
      const err = new Error('Evrak ağacı bulunamadı.');
      err.code = 'UNEXPECTED_DOM';
      throw err;
    }

    let fileEl = locateLiveFileElement(item, treeRoot);
    if (!fileEl && item.isAttachment) {
      // The tree was drawn again since it was read (another page, a reload): the attachments are
      // behind their main document's "Ekleri Göster" link again.
      const res = await openAttachmentsOf(parentEntryOf(item), signal, doc);
      treeRoot = currentTree(doc) || treeRoot;
      fileEl = locateLiveFileElement(item, treeRoot);
      if (!fileEl && !res.ok) {
        const err = new Error(`"${item.label}" açılamadı: "${item.parentLabel}" evrakının ekleri portalda açılamadı (${res.message}).`);
        err.code = 'ITEM_NOT_FOUND';
        throw err;
      }
    }
    if (!fileEl) {
      const err = new Error(`Evrak ağaçta bulunamadı: "${item.label}"`);
      err.code = 'ITEM_NOT_FOUND';
      throw err;
    }
    if (item.isAttachment && item.parentGlobalNo && parentGlobalNoOf(fileEl) && parentGlobalNoOf(fileEl) !== item.parentGlobalNo) {
      const err = new Error(`"${item.label}" ağaçta ait olduğu evrakın altında bulunamadı.`);
      err.code = 'ITEM_NOT_FOUND';
      throw err;
    }

    ensureAncestorsVisible(fileEl, treeRoot);
    fileEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    // Dismiss any stale floating action popup left open on screen before taking our clean pre-click snapshot
    const mainModal = doc.getElementById(CASE_WINDOW.DIALOG_ID);
    for (const ov of collectVisibleOverlays(doc, treeRoot)) {
      if (mainModal && (ov === mainModal || ov.contains(mainModal))) continue;
      const t = normTr(ov.textContent);
      if (t.length <= 200 && t.includes(SAVE.VIEW_WORD) && t.includes(SAVE.SAVE_WORD)) {
        clickNeutral(refreshedTab.pane || doc.body);
        await sleep(50, signal);
      }
    }

    const preClickOverlays = collectVisibleOverlays(doc, treeRoot);
    const preClickSaveMap = capturePreClickSaveSnapshot(doc, treeRoot);
    const cleanup = (s = null) => cleanupSecondaryOverlays(preClickOverlays, treeRoot, doc, s);

    // The portal's own download of exactly this entry (double click on the document). The click
    // menu's "Kaydet" downloads the row the menu is attached to, which has been seen to be another
    // row with the same name and date; the menu is used only where the page binds no double click.
    if (await bridge.doubleClickDownload(fileEl)) {
      const dblStart = Date.now();
      while (Date.now() - dblStart < timeoutMs) {
        if (hasDownloadStarted()) {
          return { directDownload: true, clickedSave: false, fallbackDomUrl: '', via: 'dblclick', cleanup };
        }
        const portalErr = detectPortalErrorDialog(doc, preClickOverlays, treeRoot);
        if (portalErr) {
          if (!portalErr.isSessionExpired) await cleanup(signal);
          const err = new Error(portalErr.message);
          err.code = portalErr.isSessionExpired ? 'SESSION_EXPIRED' : 'PORTAL_ITEM_ERROR';
          throw err;
        }
        if (isPortalBusy(doc)) await waitUntilPortalIdle(doc, timeoutMs, signal);
        await sleep(110, signal);
      }
      const err = new Error(`"${item.label}" için indirme başlamadı (çift tıklama).`);
      err.code = 'NO_DOWNLOAD_EVENT';
      throw err;
    }

    // Select the document item with realistic viewport coordinates so popup menus position cleanly
    dispatchMouseClickSequence(fileEl);

    // Brief settle window for popup menu or AJAX spinner to appear
    await sleep(140, signal);

    const startWait = Date.now();
    let triedContextFallback = false;
    let triedMainWorldClick = false;

    while (Date.now() - startWait < timeoutMs) {
      if (hasDownloadStarted()) {
        return {
          directDownload: true,
          clickedSave: false,
          fallbackDomUrl: '',
          cleanup
        };
      }

      if (isPortalBusy(doc)) {
        await waitUntilPortalIdle(doc, timeoutMs, signal);
        await sleep(100, signal);
      }

      if (hasDownloadStarted()) {
        return {
          directDownload: true,
          clickedSave: false,
          fallbackDomUrl: '',
          cleanup
        };
      }

      // Check for UYAP error / session expired dialog
      const portalErr = detectPortalErrorDialog(doc, preClickOverlays, treeRoot);
      if (portalErr) {
        if (!portalErr.isSessionExpired) {
          await cleanup(signal);
        }
        const err = new Error(portalErr.message);
        err.code = portalErr.isSessionExpired ? 'SESSION_EXPIRED' : 'PORTAL_ITEM_ERROR';
        throw err;
      }

      const { candidate, newOverlays } = findBestSaveCandidate(
        doc,
        refreshedTab.pane,
        treeRoot,
        preClickSaveMap,
        preClickOverlays
      );

      if (candidate) {
        const { leafEl, itemRowEl, popupContainer } = candidate;
        const fallbackDomUrl = extractDomFallbackUrl(itemRowEl, newOverlays, refreshedTab.pane, doc);

        itemRowEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });

        // Stage 1: Full realistic mouse hover + press + click on leaf (bubbles up through itemRowEl & popupContainer)
        const hoverChain = [popupContainer, itemRowEl].filter((x) => x && x !== leafEl);
        dispatchMouseClickSequence(leafEl, hoverChain);

        await sleep(280, signal);

        // Stage 2: If popup menu is STILL visible and no download/AJAX started, escalate to itemRowEl + MAIN-world jQuery click
        if (
          !hasDownloadStarted() &&
          !isPortalBusy(doc) &&
          (isElementVisible(itemRowEl) || (popupContainer && isElementVisible(popupContainer)))
        ) {
          if (itemRowEl !== leafEl && isElementVisible(itemRowEl)) {
            dispatchMouseClickSequence(itemRowEl, popupContainer ? [popupContainer] : []);
          }
          if (isElementVisible(itemRowEl)) {
            await bridge.clickInPage(itemRowEl);
          }
          if (leafEl !== itemRowEl && isElementVisible(leafEl)) {
            await bridge.clickInPage(leafEl);
          }
        }

        return {
          directDownload: false,
          clickedSave: true,
          fallbackDomUrl,
          cleanup
        };
      }

      const elapsed = Date.now() - startWait;

      // If jQuery event delegation in MAIN world didn't react to isolated click after 900ms, try MAIN world click on fileEl
      if (!triedMainWorldClick && elapsed > 900) {
        triedMainWorldClick = true;
        await bridge.clickInPage(fileEl);
        await sleep(180, signal);
        continue;
      }

      // If a portal version binds options menu to right-click (`contextmenu`) instead of left-click
      if (!triedContextFallback && elapsed > 1800) {
        triedContextFallback = true;
        const rect = fileEl.getBoundingClientRect();
        fileEl.dispatchEvent(
          new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: Math.round(rect.left + rect.width / 2),
            clientY: Math.round(rect.top + rect.height / 2),
            button: 2
          })
        );
        await sleep(180, signal);
        continue;
      }

      await sleep(110, signal);
    }

    await cleanup(signal);
    compat.report('saveMenu', 'save');
    const timeoutErr = new Error(`"${item.label}" seçildi ancak "Kaydet" seçeneği görünmedi.`);
    timeoutErr.code = 'SAVE_OPTION_NOT_FOUND';
    throw timeoutErr;
  }

  const exported = {
    findBestSaveCandidate,
    selectItemAndClickSave
  };

  portal.saveDocument = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
