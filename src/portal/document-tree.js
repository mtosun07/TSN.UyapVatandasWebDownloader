/**
 * The Evrak tab: the document tree and its pages, the documents and attachments in it ("Ekleri
 * Göster"), and finding an entry read before in the tree now drawn. Entries are given as plain
 * data; elements of the page stay inside the portal layer.
 */
(function initPortalDocumentTree(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { ATTACHMENTS, EVRAK_PAGES, EVRAK_TAB, LOADING, PAGE_NUMBER_ATTR, TREE } = portal.definitions || require('./definitions.js');
  const { sleep, normTr, lineText, isExtensionOwnedElement, isElementVisible, findDirectChildByPredicate, findDirectChildrenByTag, hasAnyClass, firstAttribute, hasAnyAttribute, queryFirst } = portal.dom || require('./dom.js');
  const { isPortalBusy, waitUntilPortalIdle } = portal.loading || require('./loading.js');
  const { findCaseContainer, extractCaseInfo, findEvrakTabState } = portal.caseWindow || require('./case-window.js');
  const compat = portal.compat || require('./compat.js');
  const { collectVisibleOverlays, detectPortalErrorDialog, cleanupSecondaryOverlays } = portal.pageState || require('./page-state.js');
  const bridge = portal.bridge || require('./bridge.js');
  const { PORTAL_STATUS } = ns;
  const {
    normalizeEvrakIdInMemory,
    parseTooltipMetadata,
    buildMainDocSignature,
    buildAttachmentSignature,
    sha256Hex
  } = ns;

  /**
   * Global evrak no of the main document an attachment belongs to: UYAP writes it, unencrypted, in
   * the attachment's PARENT_NO_ATTR attribute (the same number appears in the name of the main
   * document's saved file). '' when the attribute holds anything else.
   */
  function parentGlobalNoOf(el) {
    const raw = String((el && el.getAttribute && el.getAttribute(TREE.PARENT_NO_ATTR)) || '').replace(/&quot;|["'\s]/g, '');
    return /^\d{1,20}$/.test(raw) ? raw : '';
  }

  function findDocumentTreeRoot(evrakScope) {
    if (!evrakScope) return null;

    const found = queryFirst(evrakScope, TREE.ROOTS);
    if (found) return found;

    // Resilient fallback: any list/table inside evrakScope (not pagination/tabs) that holds evrak items
    const containers = evrakScope.querySelectorAll(TREE.OTHER_LISTS);
    for (const c of containers) {
      if (c.closest(TREE.NOT_TREE)) continue;
      if (c.querySelector(TREE.FILE_IN_ROW)) {
        return c;
      }
    }

    return null;
  }

  /** The tree of the open case's Evrak tab, else null. */
  function currentTree(doc = document) {
    const container = findCaseContainer(doc);
    return container ? findDocumentTreeRoot(findEvrakTabState(container, doc).pane) : null;
  }

  function isLikelyEmptyEvrakView(evrakScope, treeRoot) {
    if (treeRoot) {
      const items = queryCandidateFileElements(treeRoot);
      if (items.length === 0) {
        return true;
      }
    }
    if (!evrakScope) return false;
    const text = normTr(evrakScope.textContent);
    return EVRAK_TAB.EMPTY_TEXTS.some((t) => text.includes(t));
  }

  /** Whether the tree has a row that is neither a folder nor a document nor known text. */
  function hasUnknownRows(treeRoot) {
    return Array.from(treeRoot.querySelectorAll('li')).some((li) =>
      !li.querySelector('li') &&
      lineText(li) !== '' &&
      !findDirectChildByPredicate(li, (ch) => hasAnyClass(ch, [TREE.FOLDER_CLASS, TREE.OTHER_FOLDER_CLASS])) &&
      !li.querySelector(ATTACHMENTS.LINK) &&
      !isNoAttachmentNotice(li.textContent) &&
      !EVRAK_TAB.EMPTY_TEXTS.some((t) => normTr(li.textContent).includes(t)));
  }

  function extractPaginationInfo(evrakScope, doc = document) {
    const scope = evrakScope || doc;
    let currentPage = 1;
    let totalPages = 1;

    const totalSpan = scope.querySelector(`#${EVRAK_PAGES.TOTAL_ID}`) || doc.getElementById(EVRAK_PAGES.TOTAL_ID);
    const numSpan = scope.querySelector(`#${EVRAK_PAGES.NUMBER_ID}`) || doc.getElementById(EVRAK_PAGES.NUMBER_ID);

    if (totalSpan) {
      const parsedTotal = Number.parseInt(totalSpan.textContent.trim(), 10);
      if (Number.isFinite(parsedTotal) && parsedTotal >= 1) {
        totalPages = parsedTotal;
      }
    }
    if (numSpan) {
      const parsedNum = Number.parseInt(numSpan.textContent.trim(), 10);
      if (Number.isFinite(parsedNum) && parsedNum >= 1) {
        currentPage = parsedNum;
      }
    }

    // Inspect pagination list items as fallback or cross-check
    const pagContainer = scope.querySelector(EVRAK_PAGES.PAGER);
    if (pagContainer) {
      const activeLi = pagContainer.querySelector(EVRAK_PAGES.CURRENT);
      if (activeLi && !numSpan) {
        const lp = Number.parseInt(activeLi.getAttribute(PAGE_NUMBER_ATTR) || activeLi.textContent.trim(), 10);
        if (Number.isFinite(lp) && lp >= 1) currentPage = lp;
      }
      const allPageLis = pagContainer.querySelectorAll(`li[${PAGE_NUMBER_ATTR}], li a`);
      for (const node of allPageLis) {
        const li = node.tagName === 'LI' ? node : node.closest('li');
        if (!li || hasAnyClass(li, EVRAK_PAGES.STEP_CLASSES)) continue;
        const n = Number.parseInt(li.getAttribute(PAGE_NUMBER_ATTR) || node.textContent.trim(), 10);
        if (Number.isFinite(n) && n > totalPages) {
          totalPages = n;
        }
      }
    }

    return {
      currentPage,
      totalPages,
      hasPagination: totalPages > 1
    };
  }

  function isAttachmentLink(el) {
    return Boolean(el && el.nodeType === 1 && el.classList && el.classList.contains(ATTACHMENTS.LINK_CLASS));
  }

  /** Number of attachments the link announces; 1 when it names none. */
  function announcedAttachmentCount(link) {
    const n = Number.parseInt(link.getAttribute(ATTACHMENTS.COUNT_ATTR) || '', 10);
    if (n > 0) return n;
    const m = String(link.textContent || '').match(ATTACHMENTS.COUNT_TEXT);
    return (m && Number.parseInt(m[1], 10)) || 1;
  }

  function isNoAttachmentNotice(text) {
    return ATTACHMENTS.NONE_TEXT.test(normTr(text));
  }

  function isFileElement(el) {
    if (!el || el.nodeType !== 1 || isExtensionOwnedElement(el)) return false;
    if (isAttachmentLink(el)) return false;
    if (hasAnyClass(el, [TREE.FOLDER_CLASS, TREE.TOGGLE_CLASS])) return false;
    return el.classList.contains(TREE.FILE_CLASS) || hasAnyAttribute(el, TREE.ID_ATTRS);
  }

  function queryCandidateFileElements(treeRoot) {
    if (!treeRoot) return [];
    const raw = treeRoot.querySelectorAll(TREE.FILES);
    const seen = new Set();
    const out = [];
    for (const el of raw) {
      if (!isFileElement(el)) continue;
      if (seen.has(el)) continue;
      seen.add(el);
      out.push(el);
    }
    return out;
  }

  function getElementEvrakIdRaw(el) {
    return firstAttribute(el, TREE.ID_ATTRS);
  }

  function getElementTooltipHtml(el) {
    return el ? firstAttribute(el, TREE.TOOLTIP_ATTRS) || firstAttribute(el.closest('li'), TREE.TOOLTIP_ATTRS) : '';
  }

  /** The id of an attachment's main document as the tree tells it, '' for a main document. */
  function parentEvrakIdOf(el) {
    return normalizeEvrakIdInMemory(firstAttribute(el, TREE.PARENT_ATTRS));
  }

  function isRecentDocsFolderName(name) {
    return TREE.RECENT_FOLDER.test(String(name || ''));
  }

  /**
   * Number of main documents in the tree now drawn (0 without a tree). Attachments are left out: the
   * portal lists them only after "Ekleri Göster" is opened, so their number changes while the case
   * stays the same.
   */
  function mainDocumentCount(doc = document) {
    const tree = currentTree(doc);
    return tree ? tree.querySelectorAll(TREE.MAIN_DOCUMENTS).length : 0;
  }

  /**
   * A text that changes when another case is opened or its list changes, read without any click;
   * '' while there is nothing to read (the tab is not open or is loading).
   */
  function listFingerprint(doc = document) {
    const container = findCaseContainer(doc);
    const tree = currentTree(doc);
    if (!tree || isPortalBusy(doc)) return '';
    const info = extractCaseInfo(container, doc);
    return `${(info && info.title) || ''}|${mainDocumentCount(doc)}|${tree.textContent.length}`;
  }

  /**
   * Walks the document tree and builds structured, hashed descriptors for all main documents
   * and sub-documents/attachments on the current page.
   */
  async function collectPageItems(treeRoot, caseInfo, pageNumber = 1) {
    if (!treeRoot) {
      return {
        items: [],
        stats: {
          mainDocCount: 0,
          attachmentCount: 0,
          totalRawCount: 0,
          uniqueCount: 0,
          duplicateRecentSkipped: 0,
          unexpandedAsyncFolders: 0
        }
      };
    }

    const rawEntries = [];
    const mainSignatureOrdinals = new Map();
    const LIST_TAGS = new Set(['UL', 'OL', 'TBODY']);
    const ITEM_TAGS = new Set(['LI', 'TR']);

    let unexpandedAsyncFolders = 0;

    function walkList(listEl, context) {
      const itemNodes = findDirectChildrenByTag(listEl, ITEM_TAGS);
      let attachmentCounter = 0;

      // Pre-count sibling file items if inside a parent document's attachment list
      let siblingAttachmentTotal = 0;
      if (context.parentDoc) {
        for (const li of itemNodes) {
          const fileChild = findDirectChildByPredicate(li, isFileElement) || li.querySelector(TREE.FILE_IN_ROW);
          if (fileChild && isFileElement(fileChild)) siblingAttachmentTotal += 1;
        }
      }

      for (let idx = 0; idx < itemNodes.length; idx += 1) {
        const li = itemNodes[idx];
        const currentDomPath = `${context.domPath}/${idx}`;

        // Detect lazy/async placeholder folders if present
        if (
          li.classList.contains(TREE.LAZY_CLASS) ||
          li.querySelector(TREE.LAZY_PLACEHOLDER)
        ) {
          unexpandedAsyncFolders += 1;
        }

        const directFolderEl = findDirectChildByPredicate(
          li,
          (ch) => hasAnyClass(ch, [TREE.FOLDER_CLASS, TREE.OTHER_FOLDER_CLASS])
        );

        const directFileEl = findDirectChildByPredicate(li, isFileElement);
        const childLists = findDirectChildrenByTag(li, LIST_TAGS);

        if (!directFileEl && !directFolderEl && context.parentDoc) {
          const link = findDirectChildByPredicate(li, isAttachmentLink);
          if (link) {
            context.parentDoc.unopenedLinks += 1;
            context.parentDoc.announcedAttachments = Math.max(context.parentDoc.announcedAttachments, announcedAttachmentCount(link));
            continue;
          }
          if (childLists.length === 0 && isNoAttachmentNotice(li.textContent)) {
            context.parentDoc.attachmentsNotShown = true;
            continue;
          }
        }

        if (directFolderEl && !directFileEl) {
          const folderText = lineText(directFolderEl);
          const nextFolders = folderText ? [...context.folderSegments, folderText] : [...context.folderSegments];
          const inRecent = context.inRecentFolder || isRecentDocsFolderName(folderText);

          for (let cIdx = 0; cIdx < childLists.length; cIdx += 1) {
            walkList(childLists[cIdx], {
              folderSegments: nextFolders,
              inRecentFolder: inRecent,
              parentDoc: null,
              domPath: `${currentDomPath}:u${cIdx}`
            });
          }
          continue;
        }

        if (directFileEl) {
          const rawEvrakId = getElementEvrakIdRaw(directFileEl);
          const inMemoryEvrakId = normalizeEvrakIdInMemory(rawEvrakId);
          const label = (directFileEl.textContent || li.getAttribute(TREE.LABEL_ATTR) || 'Evrak')
            .replace(/\s+/g, ' ')
            .trim();
          const tooltipHtml = getElementTooltipHtml(directFileEl);
          const meta = parseTooltipMetadata(tooltipHtml);

          const isAttachment = Boolean(context.parentDoc || hasAnyAttribute(directFileEl, TREE.PARENT_ATTRS));

          let canonicalSignature = '';
          let attachmentIndex = 0;
          let attachmentSiblingCount = 0;
          let scopeOrdinal = 0;

          const parentGlobalNo = isAttachment ? parentGlobalNoOf(directFileEl) : '';
          if (isAttachment) {
            attachmentCounter += 1;
            attachmentIndex = context.parentDoc ? (context.parentDoc.childCount += 1) : attachmentCounter;
            attachmentSiblingCount = Math.max(siblingAttachmentTotal, attachmentIndex);
            // The main document's global no is known from its attachments.
            if (context.parentDoc && parentGlobalNo && !context.parentDoc.globalNo) context.parentDoc.globalNo = parentGlobalNo;
            const parentSig = context.parentDoc
              ? context.parentDoc.canonicalSignature
              : buildMainDocSignature(caseInfo.title, ' Ust_Evrak ', {}, 1);
            canonicalSignature = buildAttachmentSignature(parentSig, attachmentIndex, label);
          } else {
            const baseProbe = buildMainDocSignature(caseInfo.title, label, meta, 1);
            // Increment ordinal only within non-recent or within recent separately so identical docs in "Son 20 Evrak" match ordinal 1 in real folder
            const ordinalScopeKey = `${context.inRecentFolder ? 'R' : 'M'}::${baseProbe}`;
            const nextOrd = (mainSignatureOrdinals.get(ordinalScopeKey) || 0) + 1;
            mainSignatureOrdinals.set(ordinalScopeKey, nextOrd);
            canonicalSignature = buildMainDocSignature(caseInfo.title, label, meta, nextOrd);
            scopeOrdinal = nextOrd;
          }

          const entry = {
            domPathKey: currentDomPath,
            ref: `${pageNumber}|${currentDomPath}`,
            parentRef: context.parentDoc ? context.parentDoc.ref : '',
            // Main document this attachment belongs to (its evrak id): with the folder, it tells two places of the same evrak apart.
            parentEvrakId: context.parentDoc ? context.parentDoc.inMemoryEvrakId : parentEvrakIdOf(directFileEl),
            // Global evrak no: of a main document (set from its attachments), of an attachment's main document.
            globalNo: '',
            parentGlobalNo: context.parentDoc ? context.parentDoc.globalNo || parentGlobalNo : parentGlobalNo,
            childCount: 0,
            // "Ekleri Göster" links not opened yet, the number of attachments announced by them, and
            // the portal's answer that the document has no attachment that can be shown.
            unopenedLinks: 0,
            announcedAttachments: 0,
            pendingAttachments: 0,
            attachmentsNotShown: false,
            parentScopeOrdinal: context.parentDoc ? context.parentDoc.scopeOrdinal : 0,
            pageNumber,
            inMemoryEvrakId,
            label,
            isAttachment,
            attachmentIndex,
            attachmentSiblingCount,
            parentLabel: context.parentDoc ? context.parentDoc.label : '',
            parentMeta: context.parentDoc ? context.parentDoc.meta : null,
            folderSegments: [...context.folderSegments],
            inRecentFolder: context.inRecentFolder,
            meta,
            canonicalSignature,
            // Place of a main document among the entries of its scope (recent folder or not) with the
            // same label and tooltip, in tree order: tells identical rows apart once evrak_id changed.
            scopeOrdinal,
            docHash: ''
          };
          rawEntries.push(entry);

          if (childLists.length > 0) {
            for (let cIdx = 0; cIdx < childLists.length; cIdx += 1) {
              walkList(childLists[cIdx], {
                folderSegments: context.folderSegments,
                inRecentFolder: context.inRecentFolder,
                // Nested lists under an attachment still belong to the same main document.
                parentDoc: context.parentDoc || entry,
                domPath: `${currentDomPath}:u${cIdx}`
              });
            }
          }
          continue;
        }

        // Wrapper LI without direct folder/file child: recurse into nested lists or fallback file child
        if (childLists.length > 0) {
          for (let cIdx = 0; cIdx < childLists.length; cIdx += 1) {
            walkList(childLists[cIdx], {
              ...context,
              domPath: `${currentDomPath}:u${cIdx}`
            });
          }
        } else {
          const nestedFile = li.querySelector(TREE.FILE_IN_ROW);
          if (nestedFile && isFileElement(nestedFile)) {
            const inMemoryEvrakId = normalizeEvrakIdInMemory(getElementEvrakIdRaw(nestedFile));
            const label = (nestedFile.textContent || 'Evrak').replace(/\s+/g, ' ').trim();
            const meta = parseTooltipMetadata(getElementTooltipHtml(nestedFile));
            const isAttachment = Boolean(context.parentDoc || hasAnyAttribute(nestedFile, TREE.PARENT_ATTRS));
            let canonicalSignature = '';
            let nestedIndex = 0;
            const parentGlobalNo = isAttachment ? parentGlobalNoOf(nestedFile) : '';
            if (isAttachment) {
              attachmentCounter += 1;
              nestedIndex = context.parentDoc ? (context.parentDoc.childCount += 1) : attachmentCounter;
              if (context.parentDoc && parentGlobalNo && !context.parentDoc.globalNo) context.parentDoc.globalNo = parentGlobalNo;
              const parentSig = context.parentDoc
                ? context.parentDoc.canonicalSignature
                : buildMainDocSignature(caseInfo.title, 'Ust_Evrak', {}, 1);
              canonicalSignature = buildAttachmentSignature(parentSig, nestedIndex, label);
            } else {
              canonicalSignature = buildMainDocSignature(caseInfo.title, label, meta, 1);
            }
            rawEntries.push({
              domPathKey: currentDomPath,
              ref: `${pageNumber}|${currentDomPath}`,
              parentRef: context.parentDoc ? context.parentDoc.ref : '',
              parentEvrakId: context.parentDoc ? context.parentDoc.inMemoryEvrakId : parentEvrakIdOf(nestedFile),
              globalNo: '',
              parentGlobalNo: context.parentDoc ? context.parentDoc.globalNo || parentGlobalNo : parentGlobalNo,
              childCount: 0,
              pageNumber,
              inMemoryEvrakId,
              label,
              isAttachment,
              attachmentIndex: isAttachment ? nestedIndex : 0,
              attachmentSiblingCount: isAttachment ? Math.max(siblingAttachmentTotal, nestedIndex) : 0,
              parentLabel: context.parentDoc ? context.parentDoc.label : '',
              parentMeta: context.parentDoc ? context.parentDoc.meta : null,
              folderSegments: [...context.folderSegments],
              inRecentFolder: context.inRecentFolder,
              meta,
              canonicalSignature,
              docHash: ''
            });
          }
        }
      }
    }

    if (LIST_TAGS.has(treeRoot.tagName)) {
      walkList(treeRoot, {
        folderSegments: [],
        inRecentFolder: false,
        parentDoc: null,
        domPath: 'root'
      });
    } else {
      const innerLists = treeRoot.querySelectorAll(':scope > ul, :scope > ol, :scope > tbody');
      if (innerLists.length > 0) {
        innerLists.forEach((lst, i) => {
          walkList(lst, {
            folderSegments: [],
            inRecentFolder: false,
            parentDoc: null,
            domPath: `root${i}`
          });
        });
      }
    }

    // Fallback flat discovery if UYAP renders files without <ul>/<li>
    if (rawEntries.length === 0) {
      const flatEls = queryCandidateFileElements(treeRoot);
      for (let i = 0; i < flatEls.length; i += 1) {
        const el = flatEls[i];
        const inMemoryEvrakId = normalizeEvrakIdInMemory(getElementEvrakIdRaw(el));
        const label = (el.textContent || `Evrak ${i + 1}`).replace(/\s+/g, ' ').trim();
        const meta = parseTooltipMetadata(getElementTooltipHtml(el));
        const isAttachment = hasAnyAttribute(el, TREE.PARENT_ATTRS);
        const canonicalSignature = isAttachment
          ? buildAttachmentSignature(buildMainDocSignature(caseInfo.title, 'Evrak', {}, 1), i + 1, label)
          : buildMainDocSignature(caseInfo.title, label, meta, i + 1);

        rawEntries.push({
          domPathKey: `flat/${i}`,
          ref: `${pageNumber}|flat/${i}`,
          parentRef: '',
          parentEvrakId: parentEvrakIdOf(el),
          globalNo: '',
          parentGlobalNo: isAttachment ? parentGlobalNoOf(el) : '',
          childCount: 0,
          pageNumber,
          inMemoryEvrakId,
          label,
          isAttachment,
          attachmentIndex: isAttachment ? i + 1 : 0,
          attachmentSiblingCount: flatEls.length,
          parentLabel: '',
          parentMeta: null,
          folderSegments: [],
          inRecentFolder: false,
          meta,
          canonicalSignature,
          docHash: ''
        });
      }
    }

    // Compute SHA-256 hashes for all entries
    for (const entry of rawEntries) {
      if (entry.unopenedLinks > 0) entry.pendingAttachments = Math.max(1, entry.announcedAttachments - entry.childCount);
      entry.docHash = await sha256Hex(entry.canonicalSignature);
    }

    // Entries of "Dosyaya Eklenen Son 20 Evrak" are returned as they are (flagged inRecentFolder).
    // Whether such an entry also exists under "Tüm Evraklar" can only be decided after every page
    // has been read; that decision is made by the run planner in content-main.js.
    const finalItems = rawEntries;
    const duplicateRecentSkipped = 0;

    let mainDocCount = 0;
    let attachmentCount = 0;
    for (const item of finalItems) {
      if (item.isAttachment) attachmentCount += 1;
      else mainDocCount += 1;
    }

    return {
      items: finalItems,
      stats: {
        mainDocCount,
        attachmentCount,
        totalRawCount: rawEntries.length,
        uniqueCount: finalItems.length,
        duplicateRecentSkipped,
        unexpandedAsyncFolders
      }
    };
  }

  /** The documents and attachments of the page now drawn; fails when there is no window or tree. */
  async function readPage(caseInfo, pageNumber, doc = document) {
    if (!findCaseContainer(doc)) throw new Error('Tarama sırasında dava dosyası penceresi kapandı.');
    const treeRoot = currentTree(doc);
    if (!treeRoot) {
      compat.report('evrakTab', 'tree');
      throw new Error(`Sayfa ${pageNumber} üzerinde evrak ağacı tanınamadı.`);
    }
    return collectPageItems(treeRoot, caseInfo, pageNumber);
  }

  const EVRAK_TAB_NOT_SHOWN_TEXT = 'UYAP bu davada Evrak sekmesini göstermiyor; evraklar portal üzerinden görüntülenemediği için indirilemez.';

  /**
   * The portal redraws the document tree after the Evrak tab is opened (and after some actions)
   * without always showing a loading indicator: for a short while the tab is active but holds no
   * tree. That moment is reported as "loading"; only a tree that stays missing for TREE.WAIT_MS is
   * reported as an unexpected page structure.
   */
  let treeMissingSince = 0;

  /**
   * inspectPortalState, waiting while the portal is loading (indicator shown or tree not yet drawn),
   * up to maxWaitMs. Used when a run or a folder-sync scan starts.
   */
  async function inspectPortalStateSettled(signal = null, doc = document, maxWaitMs = TREE.WAIT_MS + 10000) {
    const start = Date.now();
    let state = await inspectPortalState(doc);
    while (state.portalStatus === PORTAL_STATUS.PORTAL_BUSY && Date.now() - start < maxWaitMs) {
      await sleep(400, signal);
      state = await inspectPortalState(doc);
    }
    return state;
  }

  /**
   * Inspects the current UYAP tab passively without clicking or mutating any UYAP elements.
   */
  async function inspectPortalState(doc = document) {
    const caseContainer = findCaseContainer(doc);
    if (!caseContainer) {
      treeMissingSince = 0;
      if (isPortalBusy(doc)) {
        return {
          portalStatus: PORTAL_STATUS.PORTAL_BUSY,
          message: 'UYAP sayfası yükleniyor, lütfen bekleyin...'
        };
      }
      return {
        portalStatus: PORTAL_STATUS.NO_CASE_OPEN,
        message: 'Açık bir dava dosyası penceresi bulunamadı. Lütfen UYAP Vatandaş Portal\'da dava dosyasını açın.'
      };
    }

    const caseInfo = extractCaseInfo(caseContainer, doc);
    const evrakTab = findEvrakTabState(caseContainer, doc);

    if (evrakTab.isHidden) {
      treeMissingSince = 0;
      return {
        portalStatus: PORTAL_STATUS.EVRAK_TAB_NOT_SHOWN,
        caseInfo,
        message: EVRAK_TAB_NOT_SHOWN_TEXT
      };
    }

    if (!evrakTab.isActive) {
      treeMissingSince = 0;
      return {
        portalStatus: PORTAL_STATUS.EVRAK_TAB_INACTIVE,
        caseInfo,
        canActivateEvrakTab: Boolean(evrakTab.tabLink),
        message: 'Dava dosyası algılandı ancak "Evrak" sekmesi açık değil. Devam etmek için Evrak sekmesini açın.'
      };
    }

    if (isPortalBusy(doc)) {
      return {
        portalStatus: PORTAL_STATUS.PORTAL_BUSY,
        caseInfo,
        message: 'Evrak listesi UYAP sunucusundan yükleniyor...'
      };
    }

    const treeRoot = findDocumentTreeRoot(evrakTab.pane);
    const pagination = extractPaginationInfo(evrakTab.pane, doc);

    if (!treeRoot) {
      if (isLikelyEmptyEvrakView(evrakTab.pane, null)) {
        treeMissingSince = 0;
        return {
          portalStatus: PORTAL_STATUS.EMPTY_CASE,
          caseInfo,
          pagination,
          stats: { mainDocCount: 0, attachmentCount: 0, totalRawCount: 0, uniqueCount: 0, duplicateRecentSkipped: 0, unexpandedAsyncFolders: 0 },
          message: 'Bu dava dosyasında görüntülenecek evrak bulunmuyor.'
        };
      }
      const now = Date.now();
      if (!treeMissingSince) treeMissingSince = now;
      if (now - treeMissingSince < TREE.WAIT_MS) {
        return {
          portalStatus: PORTAL_STATUS.PORTAL_BUSY,
          caseInfo,
          pagination,
          message: 'Evrak listesi yükleniyor...'
        };
      }
      compat.report('evrakTab', 'tree');
      return {
        portalStatus: PORTAL_STATUS.UNEXPECTED_DOM,
        caseInfo,
        pagination,
        message: 'Beklenmeyen sayfa yapısı: Evrak ağacı tanınamadı. UYAP arayüzü değişmiş olabilir; güvenlik nedeniyle işlem durduruldu.'
      };
    }
    treeMissingSince = 0;

    const collected = await collectPageItems(treeRoot, caseInfo, pagination.currentPage);
    if (collected.items.length === 0 && isLikelyEmptyEvrakView(evrakTab.pane, treeRoot)) {
      if (hasUnknownRows(treeRoot)) compat.report('evrakTab', 'documents');
      return {
        portalStatus: PORTAL_STATUS.EMPTY_CASE,
        caseInfo,
        pagination,
        stats: collected.stats,
        message: 'Bu dava dosyasında görüntülenecek evrak bulunmuyor.'
      };
    }

    return {
      portalStatus: PORTAL_STATUS.READY,
      caseInfo,
      pagination,
      stats: collected.stats,
      items: collected.items,
      message: 'Dava dosyası ve evrak ağacı hazır.'
    };
  }

  async function activateEvrakTab(signal = null, doc = document) {
    const caseContainer = findCaseContainer(doc);
    if (!caseContainer) {
      throw new Error('Açık dava dosyası penceresi bulunamadı.');
    }
    const evrakTab = findEvrakTabState(caseContainer, doc);
    // Never pressed while hidden: the portal answers that with "no permission" for the case.
    if (evrakTab.isHidden) throw new Error(EVRAK_TAB_NOT_SHOWN_TEXT);
    if (evrakTab.isActive) {
      await waitUntilPortalIdle(doc, 20000, signal);
      return;
    }
    if (!evrakTab.tabLink) {
      compat.report('caseWindow', 'evrakTab');
      throw new Error('Dava dosyası penceresinde "Evrak" sekmesi bulunamadı.');
    }

    evrakTab.tabLink.click();
    await sleep(250, signal);
    await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);

    const start = Date.now();
    while (Date.now() - start < EVRAK_TAB.OPEN_WAIT_MS) {
      const updated = findEvrakTabState(caseContainer, doc);
      const tree = findDocumentTreeRoot(updated.pane);
      if (updated.isActive && (tree || isLikelyEmptyEvrakView(updated.pane, null))) {
        return;
      }
      await sleep(150, signal);
    }
    compat.report('evrakTab', 'tree');
    throw new Error('"Evrak" sekmesi açıldı ancak evrak ağacı yüklenemedi.');
  }

  /**
   * Expands all collapsed folders and expandable parent document branches on the current page.
   * Never clicks `.file` nodes (only clicks `.hitarea`, `.jstree-ocl`, or `span.folder`).
   */
  async function expandAllFoldersOnCurrentPage(signal = null, options = {}, doc = document) {
    const skipRecentFolder = Boolean(options.skipRecentFolder);
    const maxPasses = 35;

    for (let pass = 0; pass < maxPasses; pass += 1) {
      await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);

      const caseContainer = findCaseContainer(doc);
      if (!caseContainer) {
        throw new Error('Dava dosyası penceresi kapandı.');
      }
      const evrakTab = findEvrakTabState(caseContainer, doc);
      const treeRoot = findDocumentTreeRoot(evrakTab.pane);
      if (!treeRoot) {
        break;
      }

      const togglesToClick = [];
      const expandableLis = treeRoot.querySelectorAll(TREE.COLLAPSED_ROWS);

      for (const li of expandableLis) {
        if (skipRecentFolder) {
          const folderSpan = findDirectChildByPredicate(li, (ch) => hasAnyClass(ch, [TREE.FOLDER_CLASS]));
          if (folderSpan && isRecentDocsFolderName(folderSpan.textContent)) {
            continue;
          }
        }

        // Check if child list is actually hidden or still collapsed
        const childUl = findDirectChildByPredicate(li, (ch) => ch.tagName === 'UL' || ch.tagName === 'OL');
        const isChildHidden = !childUl || childUl.style.display === 'none' || !isElementVisible(childUl);
        const isLazyClosed = hasAnyClass(li, TREE.LAZY_CLASSES);

        if (!isChildHidden && !isLazyClosed) {
          continue;
        }

        const hitarea = findDirectChildByPredicate(li, (ch) => hasAnyClass(ch, TREE.TOGGLE_CLASSES));

        if (hitarea) {
          togglesToClick.push({ toggle: hitarea, childUl });
          continue;
        }

        // Only click span.folder if there is NO file child on this LI
        const hasDirectFile = Boolean(findDirectChildByPredicate(li, isFileElement));
        const folderSpan = findDirectChildByPredicate(li, (ch) => hasAnyClass(ch, [TREE.FOLDER_CLASS]));
        if (folderSpan && !hasDirectFile) {
          togglesToClick.push({ toggle: folderSpan, childUl });
        } else if (childUl && childUl.style.display === 'none') {
          // Pure CSS hidden UL without a hitarea widget: reveal safely for visibility
          childUl.style.display = 'block';
        }
      }

      if (togglesToClick.length === 0) {
        break;
      }

      let clickedAny = false;
      for (const { toggle, childUl } of togglesToClick) {
        if (signal && signal.aborted) {
          throw new DOMException('İşlem durduruldu.', 'AbortError');
        }
        toggle.click();
        clickedAny = true;
        // If static hidden UL did not open after synchronous treeview click handler, ensure visible
        if (childUl && childUl.children.length > 0 && childUl.style.display === 'none' && !isPortalBusy(doc)) {
          childUl.style.display = 'block';
          const parentLi = childUl.parentElement;
          if (parentLi) {
            parentLi.classList.remove(TREE.EXPANDABLE_CLASS, TREE.CLOSED_CLASS);
            parentLi.classList.add(TREE.EXPANDED_CLASS);
          }
        }
      }

      if (!clickedAny) {
        break;
      }

      await sleep(120, signal);
      if (isPortalBusy(doc)) {
        await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);
      }
    }
  }

  /**
   * Navigates UYAP's bootpag / pagination control to targetPage and waits until the new tree renders.
   */
  async function navigateToPage(targetPage, signal = null, doc = document) {
    let pageClickLeft = true;
    await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);

    let guardSteps = 0;
    while (guardSteps < 500) {
      guardSteps += 1;
      const caseContainer = findCaseContainer(doc);
      if (!caseContainer) {
        throw new Error('Sayfa değiştirilirken dava dosyası penceresi kapandı.');
      }
      const evrakTab = findEvrakTabState(caseContainer, doc);
      const pag = extractPaginationInfo(evrakTab.pane, doc);

      if (pag.currentPage === targetPage) {
        await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);
        return;
      }
      if (targetPage > pag.totalPages || targetPage < 1) {
        throw new Error(`Geçersiz sayfa numarası: ${targetPage} (Toplam: ${pag.totalPages}).`);
      }

      const pagContainer = evrakTab.pane.querySelector(EVRAK_PAGES.PAGER);
      if (!pagContainer) {
        compat.report('evrakTab', 'pages');
        throw new Error('Sayfalama bileşeni bulunamadı.');
      }

      // Find exact page button or best intermediate step in sliding bootpag window
      let clickTarget = null;
      const exactLi = pagContainer.querySelector(`${EVRAK_PAGES.USABLE}[${PAGE_NUMBER_ATTR}="${targetPage}"]`);
      if (exactLi) {
        clickTarget = exactLi.querySelector(EVRAK_PAGES.CLICKED) || exactLi;
      } else {
        // Check numbered links or next/prev
        const candidateLis = Array.from(pagContainer.querySelectorAll(EVRAK_PAGES.USABLE));
        let bestStepLi = null;
        let bestDist = Infinity;

        for (const li of candidateLis) {
          const lp = Number.parseInt(li.getAttribute(PAGE_NUMBER_ATTR) || li.textContent.trim(), 10);
          if (!Number.isFinite(lp)) continue;
          const dist = Math.abs(targetPage - lp);
          const movesTowardTarget =
            (targetPage > pag.currentPage && lp > pag.currentPage) ||
            (targetPage < pag.currentPage && lp < pag.currentPage);
          if (movesTowardTarget && dist < bestDist) {
            bestDist = dist;
            bestStepLi = li;
          }
        }

        if (bestStepLi) {
          clickTarget = bestStepLi.querySelector(EVRAK_PAGES.CLICKED) || bestStepLi;
        } else {
          const dirSelector = targetPage > pag.currentPage ? EVRAK_PAGES.NEXT : EVRAK_PAGES.PREVIOUS;
          const dirLi = pagContainer.querySelector(dirSelector);
          if (dirLi) {
            clickTarget = dirLi.querySelector(EVRAK_PAGES.CLICKED) || dirLi;
          }
        }
      }

      if (!clickTarget) {
        throw new Error(`${targetPage}. sayfaya geçiş bağlantısı bulunamadı veya devre dışı.`);
      }

      const previousPage = pag.currentPage;
      const previousTreeHtmlSig = (findDocumentTreeRoot(evrakTab.pane)?.innerHTML || '').slice(0, 240);

      clickTarget.click();
      await sleep(150, signal);

      // Wait for AJAX / page number update
      const navStart = Date.now();
      let switched = false;
      while (Date.now() - navStart < EVRAK_PAGES.WAIT_MS) {
        if (isPortalBusy(doc)) {
          await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);
        }
        const refreshedTab = findEvrakTabState(findCaseContainer(doc), doc);
        const refreshedPag = extractPaginationInfo(refreshedTab.pane, doc);
        const refreshedTree = findDocumentTreeRoot(refreshedTab.pane);

        if (refreshedPag.currentPage !== previousPage && refreshedTree) {
          switched = true;
          break;
        }

        // If native click on javascript:void(0) inside bootpag needed jQuery trigger in MAIN world
        if (!switched && Date.now() - navStart > 1200 && pageClickLeft) {
          await bridge.clickInPage(clickTarget);
          pageClickLeft = false;
        }

        const currentSig = (refreshedTree?.innerHTML || '').slice(0, 240);
        if (currentSig && currentSig !== previousTreeHtmlSig && refreshedPag.currentPage === targetPage) {
          switched = true;
          break;
        }
        await sleep(140, signal);
      }

      if (!switched) {
        throw new Error(`${targetPage}. sayfa yüklenemedi (zaman aşımı).`);
      }
    }

    throw new Error('Sayfa geçişi sınırına ulaşıldı.');
  }

  function resolveByDomPath(treeRoot, domPathKey) {
    if (!treeRoot || !domPathKey || !domPathKey.startsWith('root')) return null;
    const LIST_TAGS = new Set(['UL', 'OL', 'TBODY']);
    const ITEM_TAGS = new Set(['LI', 'TR']);

    const segments = domPathKey.split('/').slice(1);
    let currentList = treeRoot;

    for (let s = 0; s < segments.length; s += 1) {
      const seg = segments[s];
      const parts = seg.split(':u');
      const liIdx = Number.parseInt(parts[0], 10);
      const items = findDirectChildrenByTag(currentList, ITEM_TAGS);
      if (!Number.isFinite(liIdx) || liIdx < 0 || liIdx >= items.length) {
        return null;
      }
      const li = items[liIdx];
      if (s === segments.length - 1 && parts.length === 1) {
        return findDirectChildByPredicate(li, isFileElement) || li.querySelector(TREE.FILE_IN_ROW);
      }
      const ulIdx = parts.length > 1 ? Number.parseInt(parts[1], 10) : 0;
      const childLists = findDirectChildrenByTag(li, LIST_TAGS);
      if (!Number.isFinite(ulIdx) || ulIdx < 0 || ulIdx >= childLists.length) {
        return null;
      }
      currentList = childLists[ulIdx];
    }
    return null;
  }

  function ensureAncestorsVisible(fileEl, treeRoot) {
    let cur = fileEl ? fileEl.parentElement : null;
    while (cur && cur !== treeRoot && cur.nodeType === 1) {
      if ((cur.tagName === 'UL' || cur.tagName === 'OL') && cur.style.display === 'none') {
        const parentLi = cur.parentElement;
        const hit = parentLi && findDirectChildByPredicate(parentLi, (ch) => hasAnyClass(ch, [TREE.TOGGLE_CLASS]));
        if (hit && parentLi.classList.contains(TREE.EXPANDABLE_CLASS)) {
          hit.click();
        }
        if (cur.style.display === 'none') {
          cur.style.display = 'block';
        }
      }
      cur = cur.parentElement;
    }
  }

  function locateLiveFileElement(item, treeRoot) {
    if (!treeRoot || !item) return null;

    // 1. Exact DOM path match verified against evrak_id / label
    const byPath = resolveByDomPath(treeRoot, item.domPathKey);
    if (byPath && isFileElement(byPath)) {
      const idNow = normalizeEvrakIdInMemory(getElementEvrakIdRaw(byPath));
      if (!item.inMemoryEvrakId || idNow === item.inMemoryEvrakId) {
        return byPath;
      }
    }

    // 2. Match by in-memory evrak_id (preferring non-"Son 20 Evrak" branch when item is not inRecentFolder)
    const allFiles = queryCandidateFileElements(treeRoot);
    if (item.inMemoryEvrakId) {
      let fallbackMatch = null;
      for (const el of allFiles) {
        const idNow = normalizeEvrakIdInMemory(getElementEvrakIdRaw(el));
        if (idNow !== item.inMemoryEvrakId) continue;
        if (!fallbackMatch) fallbackMatch = el;

        if (isInRecentFolderDom(el) === Boolean(item.inRecentFolder)) {
          return el;
        }
      }
      if (fallbackMatch) return fallbackMatch;
    }

    // 3. The portal issues new evrak_id values whenever it draws the tree again (the session is kept
    //    open, the case is opened again), so the entry is found by what does not change. Never the
    //    first row of the same name: every main document's attachments are named "Ek 1", "Ek 2"…
    return locateByStableIdentity(item, allFiles);
  }

  /** The main document of a scanned attachment, as locateLiveFileElement looks entries up. */
  function parentEntryOf(item) {
    return {
      isAttachment: false,
      label: item.parentLabel || '',
      meta: item.parentMeta || {},
      scopeOrdinal: item.parentScopeOrdinal || 0,
      inRecentFolder: Boolean(item.inRecentFolder),
      inMemoryEvrakId: item.parentEvrakId || '',
      domPathKey: String(item.parentRef || '').split('|').slice(1).join('|')
    };
  }

  /** Clicks one "Ekleri Göster" link and waits until the portal has put its answer in its place. */
  async function openAttachmentLink(link, treeRoot, doc, signal) {
    await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);
    if (!link.isConnected) return '';
    const before = collectVisibleOverlays(doc, treeRoot);
    link.click();
    const start = Date.now();
    let sawBusy = false;
    let idleSince = 0;
    while (Date.now() - start < ATTACHMENTS.WAIT_MS) {
      await sleep(60, signal);
      if (!link.isConnected) {
        await waitUntilPortalIdle(doc, LOADING.IDLE_TIMEOUT_MS, signal);
        return '';
      }
      const portalErr = detectPortalErrorDialog(doc, before, treeRoot);
      if (portalErr) {
        if (portalErr.isSessionExpired) {
          const err = new Error(portalErr.message);
          err.code = 'SESSION_EXPIRED';
          throw err;
        }
        await cleanupSecondaryOverlays(before, treeRoot, doc, signal);
        return `UYAP’ın iletisi: “${portalErr.message}”`;
      }
      if (isPortalBusy(doc)) {
        sawBusy = true;
        idleSince = 0;
      } else if (sawBusy) {
        if (!idleSince) idleSince = Date.now();
        if (Date.now() - idleSince > ATTACHMENTS.SETTLE_MS) break;
      }
    }
    return 'UYAP ekleri göndermedi';
  }

  /**
   * Opens the attachments of a main document in the tree ("Ekleri Göster"), for every link under it.
   * Returns { ok, opened, message }; ok is also true when there was nothing to open.
   */
  async function openAttachmentsOf(entry, signal = null, doc = document) {
    let opened = 0;
    let failures = 0;
    for (let n = 0; n < ATTACHMENTS.MAX_LINKS; n += 1) {
      const caseContainer = findCaseContainer(doc);
      if (!caseContainer) {
        const err = new Error('Dava dosyası penceresi kapandı.');
        err.code = 'CASE_CLOSED';
        throw err;
      }
      const treeRoot = findDocumentTreeRoot(findEvrakTabState(caseContainer, doc).pane);
      const fileEl = treeRoot ? locateLiveFileElement(entry, treeRoot) : null;
      const li = fileEl ? fileEl.closest('li') : null;
      if (!li) return { ok: false, opened, message: 'evrak ağaçta bulunamadı' };
      const link = li.querySelector(ATTACHMENTS.LINK);
      if (!link) return { ok: true, opened, message: '' };
      const message = await openAttachmentLink(link, treeRoot, doc, signal);
      if (!message) {
        opened += 1;
        failures = 0;
        continue;
      }
      failures += 1;
      if (failures >= 2) return { ok: false, opened, message };
      await sleep(1200, signal);
    }
    return { ok: false, opened, message: 'UYAP ek listesini tamamlamadı' };
  }

  const META_FIELDS = ['birimEvrakNo', 'onayTarihi', 'gonderenYer', 'gonderenDosyaNo', 'sistemTarihi', 'turu', 'tipi'];
  const metaKey = (meta) => META_FIELDS.map((f) => String((meta && meta[f]) || '').trim()).join('|');

  function isInRecentFolderDom(el) {
    return Array.from(el.closest('li')?.parentElement?.closest('li')?.querySelectorAll(TREE.ROW_FOLDER) || [])
      .some((sp) => isRecentDocsFolderName(sp.textContent));
  }

  /**
   * The entry by label and what the tree shows of it, without evrak_id:
   *  - an attachment: its label under the same main document (ana_evrak_id, the main document's
   *    global no); the same main document listed twice ("Son 20 Evrak") gives the same document;
   *  - a main document: label, tooltip (birim evrak no, date, type) and its place among identical
   *    rows of its scope (scopeOrdinal).
   * Null when the entry cannot be told apart for sure: a wrong row is never returned.
   */
  function locateByStableIdentity(item, allFiles) {
    const wantLabel = normTr(item.label);
    const sameLabel = allFiles.filter((el) => normTr(el.textContent) === wantLabel);
    if (item.isAttachment) {
      if (!item.parentGlobalNo) return null;
      const hits = sameLabel.filter((el) => parentGlobalNoOf(el) === item.parentGlobalNo);
      if (hits.length === 0) return null;
      return hits.find((el) => isInRecentFolderDom(el) === Boolean(item.inRecentFolder)) || hits[0];
    }
    const m = item.meta || {};
    const hits = sameLabel.filter((el) => {
      if (hasAnyAttribute(el, TREE.PARENT_ATTRS)) return false;
      if (isInRecentFolderDom(el) !== Boolean(item.inRecentFolder)) return false;
      const meta = parseTooltipMetadata(getElementTooltipHtml(el));
      return metaKey(meta) === metaKey(m);
    });
    if (hits.length === 1) return hits[0];
    const ord = Number(item.scopeOrdinal) || 0;
    return ord >= 1 && ord <= hits.length ? hits[ord - 1] : null;
  }

  /**
   * The rows of the tree as the Evrak tab shows them now, read without any click (Kâtip's additions to
   * the tab): the page drawn, the number of pages, whether folders wait for the portal to fill
   * them, and every document with its element (null when the element found at its place is not the
   * same document). The items are those of collectPageItems — the identities are made as a download's
   * reading makes them; whether one is final is decided by the content script (other pages may hold a
   * document of the same visible details). Nothing of the page is changed.
   */
  async function readTreeRows(caseInfo, doc = document) {
    const tree = currentTree(doc);
    if (!tree || !caseInfo || !caseInfo.title || isPortalBusy(doc)) return null;
    const container = findCaseContainer(doc);
    const pane = container ? findEvrakTabState(container, doc).pane : null;
    const pages = extractPaginationInfo(pane, doc);
    const { items, stats } = await collectPageItems(tree, caseInfo, pages.currentPage);
    const rows = items.map((item) => {
      const el = resolveByDomPath(tree, item.domPathKey);
      const same = Boolean(el) && normalizeEvrakIdInMemory(getElementEvrakIdRaw(el)) === item.inMemoryEvrakId;
      return { el: same ? el : null, item };
    });
    return { page: pages.currentPage, totalPages: pages.totalPages, lazy: stats.unexpandedAsyncFolders > 0, mains: mainDocumentCount(doc), rows };
  }

  /** A text that changes when the rows of the tree change (another page, attachments shown); '' without a tree. */
  function treeSignature(doc = document) {
    const tree = currentTree(doc);
    if (!tree) return '';
    const container = findCaseContainer(doc);
    const pane = container ? findEvrakTabState(container, doc).pane : null;
    return `${listFingerprint(doc)}|${extractPaginationInfo(pane, doc).currentPage}|${queryCandidateFileElements(tree).length}`;
  }

  const exported = {
    readTreeRows,
    treeSignature,
    isFileElement,
    parentGlobalNoOf,
    findDocumentTreeRoot,
    currentTree,
    extractPaginationInfo,
    isAttachmentLink,
    announcedAttachmentCount,
    isNoAttachmentNotice,
    mainDocumentCount,
    listFingerprint,
    collectPageItems,
    readPage,
    inspectPortalState,
    inspectPortalStateSettled,
    activateEvrakTab,
    expandAllFoldersOnCurrentPage,
    navigateToPage,
    locateLiveFileElement,
    parentEntryOf,
    ensureAncestorsVisible,
    openAttachmentsOf
  };

  portal.documentTree = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
