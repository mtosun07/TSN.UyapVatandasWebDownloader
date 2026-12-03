(function initUyapDomAdapter(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const { PORTAL_STATUS } = ns;
  const {
    normalizeEvrakIdInMemory,
    parseTooltipMetadata,
    buildMainDocSignature,
    buildAttachmentSignature,
    sha256Hex
  } = ns;

  const EXT_IGNORE_ATTR = 'data-uyap-dl-ext';

  /**
   * Waits ms milliseconds. While a job runs, the wait is ended by the background service worker
   * (ns.scheduleWake, installed by content-main.js): Chrome slows the timers of a tab that stays
   * hidden for minutes down to about one per minute, which would stall a long download.
   */
  function scheduleTimer(ms, cb) {
    if (typeof ns.scheduleWake === 'function') return ns.scheduleWake(ms, cb);
    const t = setTimeout(cb, ms);
    return () => clearTimeout(t);
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('İşlem durduruldu.', 'AbortError'));
        return;
      }
      const cancel = scheduleTimer(ms, () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      });
      function onAbort() {
        cancel();
        reject(new DOMException('İşlem durduruldu.', 'AbortError'));
      }
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  function normTr(text) {
    return String(text || '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .toLocaleLowerCase('tr-TR');
  }

  function isExtensionOwnedElement(el) {
    return Boolean(el && typeof el.closest === 'function' && el.closest(`[${EXT_IGNORE_ATTR}]`));
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (isExtensionOwnedElement(el)) return false;

    const win = el.ownerDocument ? el.ownerDocument.defaultView : window;
    if (!win) return false;

    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute('hidden')) return false;
      const style = win.getComputedStyle(cur);
      if (!style) return false;
      if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity) === 0) {
        return false;
      }
      cur = cur.parentElement;
    }

    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  /**
   * Checks whether UYAP / Metronic UI is currently showing a blocking AJAX spinner.
   */
  function isPortalBusy(doc = document) {
    const busySelectors = [
      '.blockUI.blockOverlay',
      '.blockUI.blockMsg',
      '.loading-message',
      '.page-spinner-bar',
      '#dosya_evrak_bilgileri_result .blockUI',
      '#modal-dialog .blockUI'
    ];
    for (const sel of busySelectors) {
      const nodes = doc.querySelectorAll(sel);
      for (const node of nodes) {
        if (isElementVisible(node)) {
          return true;
        }
      }
    }
    return false;
  }

  async function waitUntilPortalIdle(doc = document, timeoutMs = 25000, signal = null) {
    const start = Date.now();
    while (isPortalBusy(doc)) {
      if (Date.now() - start > timeoutMs) {
        throw new Error('UYAP sayfası uzun süredir yanıt vermiyor (yükleme ekranı kapanmadı).');
      }
      await sleep(120, signal);
    }
  }

  /**
   * Finds the open UYAP case modal or container without assuming a single rigid selector.
   */
  function findCaseContainer(doc = document) {
    // 1. Standard UYAP Vatandaş modal (#modal-dialog)
    const primaryModal = doc.getElementById('modal-dialog');
    if (primaryModal && isElementVisible(primaryModal)) {
      return primaryModal;
    }

    // 2. Any visible Bootstrap/ARIA dialog containing UYAP case/evrak markers
    const dialogs = doc.querySelectorAll('.modal.in, .modal.show, .modal[style*="display: block"], [role="dialog"], .modal-dialog');
    for (const dlg of dialogs) {
      if (!isElementVisible(dlg)) continue;
      if (
        dlg.querySelector('#dosyaTitle, #dosya_goruntule_ul, #dosya_evrak_bilgileri_tab, #browser, ul.filetree, [evrak_id], [data-evrak-id]')
      ) {
        return dlg;
      }
    }

    // 3. Inline layout fallback (if UYAP renders tabs directly in page body without modal)
    const inlineCandidates = [
      doc.getElementById('dosya_goruntule_tab'),
      doc.getElementById('dosya_evrak_bilgileri_tab'),
      doc.getElementById('dosya_evrak_bilgileri_result')
    ];
    for (const candidate of inlineCandidates) {
      if (candidate && isElementVisible(candidate)) {
        return candidate.closest('.portlet, .panel, .tabbable, main, body') || candidate;
      }
    }

    return null;
  }

  function extractCaseInfo(caseContainer, doc = document) {
    const scope = caseContainer || doc;
    const titleSelectors = [
      '#dosyaTitle',
      '.modal-header .modal-title',
      '.modal-header h4',
      '.modal-header h3',
      '.portlet-title .caption'
    ];

    let rawTitle = '';
    for (const sel of titleSelectors) {
      const el = scope.querySelector(sel) || doc.querySelector(sel);
      if (el && el.textContent && el.textContent.trim()) {
        rawTitle = el.textContent.replace(/\s+/g, ' ').trim();
        break;
      }
    }

    if (!rawTitle) {
      const rootFolder = scope.querySelector('#browser > li > span.folder, ul.filetree > li > span.folder');
      if (rootFolder && rootFolder.textContent) {
        rawTitle = rootFolder.textContent.replace(/\s+/g, ' ').trim();
      }
    }

    const parts = rawTitle.split(/\s+-\s+/).map((p) => p.trim()).filter(Boolean);
    const caseNoMatch = rawTitle.match(/\b(\d{4}\s*\/\s*\d+)\b/);

    return {
      title: rawTitle || 'Açık Dava Dosyası',
      caseNo: caseNoMatch ? caseNoMatch[1].replace(/\s+/g, '') : (parts[0] || ''),
      courtName: parts.length >= 2 ? parts[1] : '',
      caseType: parts.length >= 3 ? parts.slice(2).join(' - ') : ''
    };
  }

  function findEvrakTabState(caseContainer, doc = document) {
    const scope = caseContainer || doc;

    let tabLink =
      scope.querySelector('#li_dosya_evrak_bilgileri a') ||
      scope.querySelector('a[href="#dosya_evrak_bilgileri_tab"]') ||
      scope.querySelector('a[href*="evrak_bilgileri"]');

    if (!tabLink) {
      const allTabLinks = scope.querySelectorAll('.nav-tabs a, [role="tab"]');
      for (const link of allTabLinks) {
        const txt = normTr(link.textContent);
        if (txt === 'evrak' || txt === 'evraklar' || txt === 'dosya evrakları') {
          tabLink = link;
          break;
        }
      }
    }

    let pane =
      scope.querySelector('#dosya_evrak_bilgileri_tab') ||
      doc.getElementById('dosya_evrak_bilgileri_tab');

    if (!pane && tabLink) {
      const href = tabLink.getAttribute('href') || tabLink.getAttribute('data-target') || '';
      if (href.startsWith('#') && href.length > 1) {
        pane = scope.querySelector(href) || doc.getElementById(href.slice(1));
      }
    }

    if (!pane) {
      const resultDiv = scope.querySelector('#dosya_evrak_bilgileri_result');
      if (resultDiv) {
        pane = resultDiv;
      }
    }

    const tabLi = tabLink ? tabLink.closest('li') : null;
    const isActive = Boolean(
      (pane && isElementVisible(pane)) ||
      (tabLi && tabLi.classList.contains('active')) ||
      (tabLink && tabLink.getAttribute('aria-expanded') === 'true') ||
      (!tabLink && scope.querySelector('#browser, ul.filetree'))
    );

    return {
      tabLink,
      pane: pane || scope,
      isActive
    };
  }

  function findDocumentTreeRoot(evrakScope) {
    if (!evrakScope) return null;

    const primarySelectors = [
      '#browser',
      '#dosya_evrak_bilgileri_result ul.filetree',
      'ul.filetree',
      'ul.treeview',
      '.treeview > ul',
      '[role="tree"]',
      '.jstree-container-ul'
    ];

    for (const sel of primarySelectors) {
      const found = evrakScope.querySelector(sel);
      if (found) return found;
    }

    // Resilient fallback: any list/table inside evrakScope (not pagination/tabs) that holds evrak items
    const containers = evrakScope.querySelectorAll('ul, ol, table, .list-group');
    for (const c of containers) {
      if (c.closest('.pagination, .nav-tabs, .bootpag')) continue;
      if (c.querySelector('[evrak_id], [data-evrak-id], span.file, a.file')) {
        return c;
      }
    }

    return null;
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
    return (
      text.includes('evrak bulunamadı') ||
      text.includes('evrak bulunmamaktadır') ||
      text.includes('kayıt bulunamadı') ||
      text.includes('gösterilecek evrak yok')
    );
  }

  function extractPaginationInfo(evrakScope, doc = document) {
    const scope = evrakScope || doc;
    let currentPage = 1;
    let totalPages = 1;

    const totalSpan = scope.querySelector('#pageTotalSpan') || doc.getElementById('pageTotalSpan');
    const numSpan = scope.querySelector('#pageNumberSpan') || doc.getElementById('pageNumberSpan');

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
    const pagContainer = scope.querySelector('#dynamic_doc_page, .pagination.bootpag, ul.pagination');
    if (pagContainer) {
      const activeLi = pagContainer.querySelector('li.active');
      if (activeLi && !numSpan) {
        const lp = Number.parseInt(activeLi.getAttribute('data-lp') || activeLi.textContent.trim(), 10);
        if (Number.isFinite(lp) && lp >= 1) currentPage = lp;
      }
      const allPageLis = pagContainer.querySelectorAll('li[data-lp], li a');
      for (const node of allPageLis) {
        const li = node.tagName === 'LI' ? node : node.closest('li');
        if (!li || li.classList.contains('prev') || li.classList.contains('next')) continue;
        const n = Number.parseInt(li.getAttribute('data-lp') || node.textContent.trim(), 10);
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

  function isFileElement(el) {
    if (!el || el.nodeType !== 1 || isExtensionOwnedElement(el)) return false;
    if (el.classList.contains('folder') || el.classList.contains('hitarea')) return false;
    return Boolean(
      el.classList.contains('file') ||
      el.hasAttribute('evrak_id') ||
      el.hasAttribute('data-evrak-id') ||
      el.hasAttribute('evrakid')
    );
  }

  function queryCandidateFileElements(treeRoot) {
    if (!treeRoot) return [];
    const raw = treeRoot.querySelectorAll('span.file, a.file, [evrak_id], [data-evrak-id], [evrakid], [role="treeitem"].file');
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

  function findDirectChildByPredicate(parent, predicate) {
    if (!parent || !parent.children) return null;
    for (let i = 0; i < parent.children.length; i += 1) {
      const child = parent.children[i];
      if (predicate(child)) return child;
    }
    return null;
  }

  function findDirectChildrenByTag(parent, tagNamesUpperSet) {
    const out = [];
    if (!parent || !parent.children) return out;
    for (let i = 0; i < parent.children.length; i += 1) {
      const child = parent.children[i];
      if (tagNamesUpperSet.has(child.tagName)) {
        out.push(child);
      }
    }
    return out;
  }

  function getElementEvrakIdRaw(el) {
    if (!el) return '';
    return (
      el.getAttribute('evrak_id') ||
      el.getAttribute('data-evrak-id') ||
      el.getAttribute('evrakid') ||
      ''
    );
  }

  function getElementTooltipHtml(el) {
    if (!el) return '';
    const li = el.closest('li');
    return (
      el.getAttribute('data-original-title') ||
      el.getAttribute('title') ||
      (li && (li.getAttribute('data-original-title') || li.getAttribute('title'))) ||
      ''
    );
  }

  function isRecentDocsFolderName(name) {
    return /son\s*\d+\s*evrak/i.test(String(name || ''));
  }

  /**
   * Walks the document tree and builds structured, hashed descriptors for all main documents
   * and sub-documents/attachments on the current page.
   */
  async function collectPageItems(treeRoot, caseInfo, pageNumber = 1, settings = {}) {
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
          const fileChild = findDirectChildByPredicate(li, isFileElement) || li.querySelector('span.file, a.file, [evrak_id], [data-evrak-id]');
          if (fileChild) siblingAttachmentTotal += 1;
        }
      }

      for (let idx = 0; idx < itemNodes.length; idx += 1) {
        const li = itemNodes[idx];
        const currentDomPath = `${context.domPath}/${idx}`;

        // Detect lazy/async placeholder folders if present
        if (
          li.classList.contains('hasChildren') ||
          li.querySelector(':scope > ul > li > span.placeholder')
        ) {
          unexpandedAsyncFolders += 1;
        }

        const directFolderEl = findDirectChildByPredicate(
          li,
          (ch) => ch.classList && (ch.classList.contains('folder') || ch.classList.contains('tree-folder'))
        );

        const directFileEl = findDirectChildByPredicate(li, isFileElement);
        const childLists = findDirectChildrenByTag(li, LIST_TAGS);

        if (directFolderEl && !directFileEl) {
          const folderText = directFolderEl.textContent.replace(/\s+/g, ' ').trim();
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
          const label = (directFileEl.textContent || li.getAttribute('data-sid') || 'Evrak')
            .replace(/\s+/g, ' ')
            .trim();
          const tooltipHtml = getElementTooltipHtml(directFileEl);
          const meta = parseTooltipMetadata(tooltipHtml);

          const hasParentAttr = Boolean(
            directFileEl.hasAttribute('ana_evrak_id') ||
            directFileEl.hasAttribute('data-parent-evrak-id')
          );
          const isAttachment = Boolean(context.parentDoc || hasParentAttr);

          let canonicalSignature = '';
          let attachmentIndex = 0;
          let attachmentSiblingCount = 0;

          if (isAttachment) {
            attachmentCounter += 1;
            attachmentIndex = context.parentDoc ? (context.parentDoc.childCount += 1) : attachmentCounter;
            attachmentSiblingCount = Math.max(siblingAttachmentTotal, attachmentIndex);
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
          }

          const entry = {
            domPathKey: currentDomPath,
            ref: `${pageNumber}|${currentDomPath}`,
            parentRef: context.parentDoc ? context.parentDoc.ref : '',
            childCount: 0,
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
          const nestedFile = li.querySelector('span.file, a.file, [evrak_id], [data-evrak-id]');
          if (nestedFile && isFileElement(nestedFile)) {
            const inMemoryEvrakId = normalizeEvrakIdInMemory(getElementEvrakIdRaw(nestedFile));
            const label = (nestedFile.textContent || 'Evrak').replace(/\s+/g, ' ').trim();
            const meta = parseTooltipMetadata(getElementTooltipHtml(nestedFile));
            const isAttachment = Boolean(
              context.parentDoc ||
              nestedFile.hasAttribute('ana_evrak_id') ||
              nestedFile.hasAttribute('data-parent-evrak-id')
            );
            let canonicalSignature = '';
            let nestedIndex = 0;
            if (isAttachment) {
              attachmentCounter += 1;
              nestedIndex = context.parentDoc ? (context.parentDoc.childCount += 1) : attachmentCounter;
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
        const isAttachment = Boolean(el.hasAttribute('ana_evrak_id') || el.hasAttribute('data-parent-evrak-id'));
        const canonicalSignature = isAttachment
          ? buildAttachmentSignature(buildMainDocSignature(caseInfo.title, 'Evrak', {}, 1), i + 1, label)
          : buildMainDocSignature(caseInfo.title, label, meta, i + 1);

        rawEntries.push({
          domPathKey: `flat/${i}`,
          ref: `${pageNumber}|flat/${i}`,
          parentRef: '',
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

  /**
   * Inspects the current UYAP tab passively without clicking or mutating any UYAP elements.
   */
  async function inspectPortalState(doc = document, settings = {}) {
    const caseContainer = findCaseContainer(doc);
    if (!caseContainer) {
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

    if (!evrakTab.isActive) {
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
        return {
          portalStatus: PORTAL_STATUS.EMPTY_CASE,
          caseInfo,
          pagination,
          stats: { mainDocCount: 0, attachmentCount: 0, totalRawCount: 0, uniqueCount: 0, duplicateRecentSkipped: 0, unexpandedAsyncFolders: 0 },
          message: 'Bu dava dosyasında görüntülenecek evrak bulunmuyor.'
        };
      }
      return {
        portalStatus: PORTAL_STATUS.UNEXPECTED_DOM,
        caseInfo,
        pagination,
        message: 'Beklenmeyen sayfa yapısı: Evrak ağacı tanınamadı. UYAP arayüzü değişmiş olabilir; güvenlik nedeniyle işlem durduruldu.'
      };
    }

    const collected = await collectPageItems(treeRoot, caseInfo, pagination.currentPage, settings);
    if (collected.items.length === 0 && isLikelyEmptyEvrakView(evrakTab.pane, treeRoot)) {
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

  async function activateEvrakTab(doc = document, signal = null) {
    const caseContainer = findCaseContainer(doc);
    if (!caseContainer) {
      throw new Error('Açık dava dosyası penceresi bulunamadı.');
    }
    const evrakTab = findEvrakTabState(caseContainer, doc);
    if (evrakTab.isActive) {
      await waitUntilPortalIdle(doc, 20000, signal);
      return;
    }
    if (!evrakTab.tabLink) {
      throw new Error('Dava dosyası penceresinde "Evrak" sekmesi bulunamadı.');
    }

    evrakTab.tabLink.click();
    await sleep(250, signal);
    await waitUntilPortalIdle(doc, 25000, signal);

    const start = Date.now();
    while (Date.now() - start < 12000) {
      const updated = findEvrakTabState(caseContainer, doc);
      const tree = findDocumentTreeRoot(updated.pane);
      if (updated.isActive && (tree || isLikelyEmptyEvrakView(updated.pane, null))) {
        return;
      }
      await sleep(150, signal);
    }
    throw new Error('"Evrak" sekmesi açıldı ancak evrak ağacı yüklenemedi.');
  }

  /**
   * Expands all collapsed folders and expandable parent document branches on the current page.
   * Never clicks `.file` nodes (only clicks `.hitarea`, `.jstree-ocl`, or `span.folder`).
   */
  async function expandAllFoldersOnCurrentPage(doc = document, signal = null, options = {}) {
    const skipRecentFolder = Boolean(options.skipRecentFolder);
    const maxPasses = 35;

    for (let pass = 0; pass < maxPasses; pass += 1) {
      await waitUntilPortalIdle(doc, 25000, signal);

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
      const expandableLis = treeRoot.querySelectorAll('li.expandable, li.closed, li.jstree-closed, [role="treeitem"][aria-expanded="false"]');

      for (const li of expandableLis) {
        if (skipRecentFolder) {
          const folderSpan = findDirectChildByPredicate(li, (ch) => ch.classList && ch.classList.contains('folder'));
          if (folderSpan && isRecentDocsFolderName(folderSpan.textContent)) {
            continue;
          }
        }

        // Check if child list is actually hidden or still collapsed
        const childUl = findDirectChildByPredicate(li, (ch) => ch.tagName === 'UL' || ch.tagName === 'OL');
        const isChildHidden = !childUl || childUl.style.display === 'none' || !isElementVisible(childUl);
        const isLazyClosed = li.classList.contains('hasChildren') || li.classList.contains('jstree-closed');

        if (!isChildHidden && !isLazyClosed) {
          continue;
        }

        const hitarea = findDirectChildByPredicate(
          li,
          (ch) => ch.classList && (ch.classList.contains('hitarea') || ch.classList.contains('jstree-ocl') || ch.classList.contains('tree-toggle'))
        );

        if (hitarea) {
          togglesToClick.push({ toggle: hitarea, childUl });
          continue;
        }

        // Only click span.folder if there is NO file child on this LI
        const hasDirectFile = Boolean(findDirectChildByPredicate(li, isFileElement));
        const folderSpan = findDirectChildByPredicate(li, (ch) => ch.classList && ch.classList.contains('folder'));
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
            parentLi.classList.remove('expandable', 'closed');
            parentLi.classList.add('collapsable');
          }
        }
      }

      if (!clickedAny) {
        break;
      }

      await sleep(120, signal);
      if (isPortalBusy(doc)) {
        await waitUntilPortalIdle(doc, 25000, signal);
      }
    }
  }

  /**
   * Navigates UYAP's bootpag / pagination control to targetPage and waits until the new tree renders.
   */
  async function navigateToPage(targetPage, doc = document, signal = null, triggerMainClick = null) {
    await waitUntilPortalIdle(doc, 25000, signal);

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
        await waitUntilPortalIdle(doc, 25000, signal);
        return;
      }
      if (targetPage > pag.totalPages || targetPage < 1) {
        throw new Error(`Geçersiz sayfa numarası: ${targetPage} (Toplam: ${pag.totalPages}).`);
      }

      const pagContainer = evrakTab.pane.querySelector('#dynamic_doc_page, .pagination.bootpag, ul.pagination');
      if (!pagContainer) {
        throw new Error('Sayfalama bileşeni bulunamadı.');
      }

      // Find exact page button or best intermediate step in sliding bootpag window
      let clickTarget = null;
      const exactLi = pagContainer.querySelector(`li[data-lp="${targetPage}"]:not(.disabled):not(.active)`);
      if (exactLi) {
        clickTarget = exactLi.querySelector('a, button, span') || exactLi;
      } else {
        // Check numbered links or next/prev
        const candidateLis = Array.from(pagContainer.querySelectorAll('li:not(.disabled):not(.active)'));
        let bestStepLi = null;
        let bestDist = Infinity;

        for (const li of candidateLis) {
          const lp = Number.parseInt(li.getAttribute('data-lp') || li.textContent.trim(), 10);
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
          clickTarget = bestStepLi.querySelector('a, button, span') || bestStepLi;
        } else {
          const dirSelector = targetPage > pag.currentPage ? 'li.next:not(.disabled)' : 'li.prev:not(.disabled)';
          const dirLi = pagContainer.querySelector(dirSelector);
          if (dirLi) {
            clickTarget = dirLi.querySelector('a, button, span') || dirLi;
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
      while (Date.now() - navStart < 25000) {
        if (isPortalBusy(doc)) {
          await waitUntilPortalIdle(doc, 25000, signal);
        }
        const refreshedTab = findEvrakTabState(findCaseContainer(doc), doc);
        const refreshedPag = extractPaginationInfo(refreshedTab.pane, doc);
        const refreshedTree = findDocumentTreeRoot(refreshedTab.pane);

        if (refreshedPag.currentPage !== previousPage && refreshedTree) {
          switched = true;
          break;
        }

        // If native click on javascript:void(0) inside bootpag needed jQuery trigger in MAIN world
        if (!switched && Date.now() - navStart > 1200 && typeof triggerMainClick === 'function') {
          await triggerMainClick(clickTarget);
          triggerMainClick = null; // call at most once per step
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
        return findDirectChildByPredicate(li, isFileElement) || li.querySelector('span.file, a.file, [evrak_id], [data-evrak-id]');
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
        const hit = parentLi && findDirectChildByPredicate(parentLi, (ch) => ch.classList && ch.classList.contains('hitarea'));
        if (hit && parentLi.classList.contains('expandable')) {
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

        const inRecentDom = Boolean(
          Array.from(el.closest('li')?.parentElement?.closest('li')?.querySelectorAll(':scope > span.folder') || [])
            .some((sp) => isRecentDocsFolderName(sp.textContent))
        );
        if (inRecentDom === Boolean(item.inRecentFolder)) {
          return el;
        }
      }
      if (fallbackMatch) return fallbackMatch;
    }

    // 3. Fallback by label + tooltip metadata match
    for (const el of allFiles) {
      const lbl = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (normTr(lbl) === normTr(item.label)) {
        const meta = parseTooltipMetadata(getElementTooltipHtml(el));
        if (!item.meta?.birimEvrakNo || meta.birimEvrakNo === item.meta.birimEvrakNo) {
          return el;
        }
      }
    }

    return null;
  }

  function isTreeInternalNode(el, treeRoot) {
    if (!el || el.nodeType !== 1) return false;
    if (isFileElement(el)) return true;
    if (el.classList && (el.classList.contains('folder') || el.classList.contains('hitarea') || el.classList.contains('treeview'))) {
      return true;
    }
    if (treeRoot && (el === treeRoot || treeRoot.contains(el))) {
      // Any LI/UL/SPAN/DIV that is part of the filetree itself (not a floating context menu)
      if (!el.closest('.context-menu-list, .dropdown-menu, .popover, .b-m-mpanel, #jqContextMenu, [role="menu"]')) {
        return true;
      }
    }
    return false;
  }

  function isFloatingOverlayElement(el, treeRoot, mainModal, evrakPane) {
    if (!el || el.nodeType !== 1 || !isElementVisible(el)) return false;
    if (el.classList && el.classList.contains('tooltip')) return false;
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
    const selectors =
      '.modal, .bootbox, [role="dialog"], [role="menu"], .popover, .context-menu-list, .dropdown-menu, .ui-dialog, .swal2-container, .sweet-alert, .vakata-context, .b-m-mpanel, #jqContextMenu, .menu-top, .menu';
    const set = new Set();
    for (const el of doc.querySelectorAll(selectors)) {
      if (isElementVisible(el)) {
        set.add(el);
      }
    }

    // Also detect custom tag/class-free floating popups attached under body or modal
    const mainModal = doc.getElementById('modal-dialog');
    const evrakPane = doc.getElementById('dosya_evrak_bilgileri_tab');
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

  function hasSaveKeywordFast(el) {
    const txt = normTr(el.textContent || el.getAttribute('value') || '');
    if (txt && txt.length <= 60 && (txt.includes('kaydet') || txt.includes('indir') || txt.includes('save') || txt.includes('download'))) {
      return true;
    }
    const attr = normTr(
      `${el.getAttribute('title') || ''} ${el.getAttribute('aria-label') || ''} ${el.id || ''}`
    );
    return attr.includes('kaydet') || attr.includes('indir') || attr.includes('download') || attr.includes('save');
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
        if (node.classList && node.classList.contains('tooltip')) return NodeFilter.FILTER_REJECT;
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

  function detectPortalErrorDialog(doc, preClickOverlays, treeRoot) {
    const overlays = collectVisibleOverlays(doc, treeRoot);
    for (const ov of overlays) {
      if (preClickOverlays.has(ov)) continue;
      if (treeRoot && ov.contains(treeRoot)) continue;

      const text = normTr(ov.textContent);
      if (
        text.includes('oturum süreniz') ||
        text.includes('oturumunuz sonlanmıştır') ||
        text.includes('yeniden giriş yap') ||
        text.includes('sisteme giriş')
      ) {
        return { isSessionExpired: true, message: 'UYAP oturum süreniz sona ermiş görünüyor. Lütfen yeniden giriş yapıp devam edin.', element: ov };
      }

      // Only treat as error dialog if it has no Kaydet/İndir option inside it and contains error keywords
      const hasSaveText = /\b(kaydet|indir)\b/i.test(text);
      if (
        !hasSaveText &&
        (text.includes('hata oluştu') ||
          text.includes('evrak bulunamadı') ||
          text.includes('evrak görüntülenemedi') ||
          text.includes('yetkiniz bulunmamaktadır') ||
          text.includes('erişim yetkiniz') ||
          text.includes('dosya okunamadı') ||
          ov.classList.contains('toast-error') ||
          ov.classList.contains('alert-danger'))
      ) {
        const cleanMsg = ov.textContent.replace(/\s+/g, ' ').trim().slice(0, 180);
        return { isSessionExpired: false, message: cleanMsg || 'Portal evrak hatası bildirdi.', element: ov };
      }
    }
    return null;
  }

  function evaluateSaveTextScore(el, allowIconOnly) {
    const primaryText = normTr(el.textContent || el.getAttribute('value') || '');
    const attrText = normTr(
      [
        el.getAttribute('title') || '',
        el.getAttribute('aria-label') || '',
        el.getAttribute('data-original-title') || ''
      ].join(' ')
    );

    if (primaryText.length > 55) return 0;

    // Reject dangerous/unrelated actions immediately
    const forbidden = ['evrak gönder', 'ön izlemeyi', 'önizlemeyi', 'kapat', 'iptal', 'vazgeç', 'sil', 'reddet', 'görüntüle'];
    for (const bad of forbidden) {
      if (primaryText === bad) return 0;
      if (primaryText.includes(bad) && !primaryText.includes('kaydet') && !primaryText.includes('indir')) {
        return 0;
      }
    }
    // If element wraps both "görüntüle" and "kaydet", it's the menu container, not the "Kaydet" item itself
    if (primaryText.includes('görüntüle') && primaryText.includes('kaydet')) {
      return 0;
    }

    const exactMatches = new Set([
      'kaydet',
      'bilgisayara kaydet',
      'evrakı kaydet',
      'evraki kaydet',
      'dosyayı kaydet',
      'dosyayi kaydet',
      'pdf olarak kaydet',
      'udf olarak kaydet',
      'indir',
      'evrakı indir',
      'evraki indir',
      'dosyayı indir'
    ]);

    if (exactMatches.has(primaryText)) return 100;
    if (/^(kaydet|indir)\b/.test(primaryText)) return 90;
    if (/\b(kaydet|indir)\b/.test(primaryText) && primaryText.length <= 36) return 80;
    if (!primaryText && /\b(kaydet|indir|download|save)\b/.test(attrText)) return 72;

    if (
      allowIconOnly &&
      (el.id === 'download' ||
        el.id === 'downloadButton' ||
        el.hasAttribute('download') ||
        (el.querySelector && el.querySelector('.fa-download, .fa-save, .fa-floppy-o, .glyphicon-floppy-save, .glyphicon-download-alt')))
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
      const isKnownOverlay = anc.matches(
        '.modal, .bootbox, [role="dialog"], [role="menu"], .popover, .context-menu-list, .dropdown-menu, .b-m-mpanel, #jqContextMenu, .vakata-context, .menu'
      );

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
    const mainModal = doc.getElementById('modal-dialog');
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
          if (node.classList && node.classList.contains('tooltip')) return NodeFilter.FILTER_REJECT;
          if (!fromIframe && isTreeInternalNode(node, treeRoot)) {
            if (node === treeRoot) {
              // Fast skip entire #browser tree unless a floating menu was injected inside it
              const injectedMenu = treeRoot.querySelector('.context-menu-list, .dropdown-menu, .popover, .b-m-mpanel, #jqContextMenu, [role="menu"]');
              if (!injectedMenu) return NodeFilter.FILTER_REJECT;
            }
            if (isFileElement(node) || (node.classList && (node.classList.contains('folder') || node.classList.contains('hitarea')))) {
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
              (containerText.includes('görüntüle') || containerText.includes('ön izleme') || containerText.includes('önizleme'))
            );

            const isInsideActiveEvrakPane = Boolean(evrakPane && evrakPane.contains(el));
            const isInsidePreviewToolbar = Boolean(
              isInsideActiveEvrakPane &&
              el.closest('[id*="onizleme"], [id*="preview"], [id*="goruntule"], [class*="preview"], [class*="viewer"], .btn-toolbar')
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

  function dispatchMouseClickSequence(targetEl, hoverAncestors = []) {
    if (!targetEl) return;
    const ownerDoc = targetEl.ownerDocument || document;
    const win = ownerDoc.defaultView || window;
    const rect = targetEl.getBoundingClientRect();
    const cx = Math.round(rect.left + Math.max(2, rect.width / 2));
    const cy = Math.round(rect.top + Math.max(2, rect.height / 2));

    const mouseInit = {
      bubbles: true,
      cancelable: true,
      view: win,
      clientX: cx,
      clientY: cy,
      screenX: cx,
      screenY: cy,
      button: 0
    };

    // 1. Hover / focus sequence (required by b-m-mpanel, jquery.ui.menu, jeegoocontext, EasyUI)
    for (const anc of hoverAncestors) {
      if (anc && anc.nodeType === 1) {
        anc.dispatchEvent(new MouseEvent('mouseenter', { ...mouseInit, bubbles: false }));
      }
    }
    if (typeof PointerEvent === 'function') {
      targetEl.dispatchEvent(new PointerEvent('pointerover', { ...mouseInit, composed: true }));
      targetEl.dispatchEvent(new PointerEvent('pointerenter', { ...mouseInit, bubbles: false }));
    }
    targetEl.dispatchEvent(new MouseEvent('mouseover', mouseInit));
    targetEl.dispatchEvent(new MouseEvent('mouseenter', { ...mouseInit, bubbles: false }));

    // 2. Press & release sequence
    if (typeof PointerEvent === 'function') {
      targetEl.dispatchEvent(new PointerEvent('pointerdown', { ...mouseInit, buttons: 1, composed: true }));
    }
    targetEl.dispatchEvent(new MouseEvent('mousedown', { ...mouseInit, buttons: 1, detail: 1 }));

    if (typeof PointerEvent === 'function') {
      targetEl.dispatchEvent(new PointerEvent('pointerup', { ...mouseInit, buttons: 0, composed: true }));
    }
    targetEl.dispatchEvent(new MouseEvent('mouseup', { ...mouseInit, buttons: 0, detail: 1 }));

    // 3. Click activation (native .click() for links/buttons/inputs; coordinate MouseEvent for div/span/li/td)
    if (targetEl.tagName === 'A' || targetEl.tagName === 'BUTTON' || targetEl.tagName === 'INPUT') {
      targetEl.click();
    } else {
      targetEl.dispatchEvent(new MouseEvent('click', { ...mouseInit, buttons: 0, detail: 1 }));
    }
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
   * Closes only secondary overlays/modals/menus opened by selecting an item,
   * strictly protecting the main case modal (#modal-dialog / treeRoot ancestor).
   */
  async function cleanupSecondaryOverlays(preClickOverlays, treeRoot, doc = document, signal = null) {
    const currentOverlays = collectVisibleOverlays(doc, treeRoot);
    for (const ov of currentOverlays) {
      if (preClickOverlays && preClickOverlays.has(ov)) continue;
      if (treeRoot && (ov.contains(treeRoot) || ov === treeRoot)) continue;
      const mainModal = doc.getElementById('modal-dialog');
      if (mainModal && (ov === mainModal || ov.contains(mainModal))) continue;

      const closeSelectors = [
        'button[data-dismiss="modal"]',
        '.bootbox-close-button',
        '.modal-header button.close',
        '.ui-dialog-titlebar-close',
        '.swal2-close'
      ];
      let closed = false;
      for (const sel of closeSelectors) {
        const btn = ov.querySelector(sel);
        if (btn && isElementVisible(btn)) {
          btn.click();
          closed = true;
          break;
        }
      }

      if (!closed) {
        const buttons = ov.querySelectorAll('button, a.btn, input[type="button"]');
        for (const b of buttons) {
          if (!isElementVisible(b)) continue;
          const t = normTr(b.textContent || b.getAttribute('value') || '');
          if (t === 'kapat' || t === 'iptal' || t === 'vazgeç' || t === 'tamam') {
            b.click();
            closed = true;
            break;
          }
        }
      }

      // If it is a floating context menu / dropdown (not a modal), click neutral whitespace inside Evrak tab
      if (!closed && !ov.classList.contains('modal') && !ov.classList.contains('bootbox')) {
        const neutral = doc.getElementById('dosya_evrak_bilgileri_result') || doc.body;
        neutral.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        neutral.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
        neutral.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
      }
    }

    await sleep(60, signal);
  }

  /**
   * Selects a document/attachment in the UYAP tree and automatically activates its "Kaydet" option.
   */
  async function selectItemAndClickSave(item, doc = document, hooks = {}) {
    const {
      signal = null,
      hasDownloadStarted = () => false,
      triggerMainClick = null,
      timeoutMs = 20000
    } = hooks;

    await waitUntilPortalIdle(doc, 25000, signal);

    const caseContainer = findCaseContainer(doc);
    if (!caseContainer) {
      const err = new Error('Dava dosyası penceresi açık değil.');
      err.code = 'CASE_CLOSED';
      throw err;
    }

    const evrakTab = findEvrakTabState(caseContainer, doc);
    if (!evrakTab.isActive) {
      await activateEvrakTab(doc, signal);
    }

    const refreshedTab = findEvrakTabState(caseContainer, doc);
    const treeRoot = findDocumentTreeRoot(refreshedTab.pane);
    if (!treeRoot) {
      const err = new Error('Evrak ağacı bulunamadı.');
      err.code = 'UNEXPECTED_DOM';
      throw err;
    }

    const fileEl = locateLiveFileElement(item, treeRoot);
    if (!fileEl) {
      const err = new Error(`Evrak ağaçta bulunamadı: "${item.label}"`);
      err.code = 'ITEM_NOT_FOUND';
      throw err;
    }

    ensureAncestorsVisible(fileEl, treeRoot);
    fileEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });

    // Dismiss any stale floating action popup left open on screen before taking our clean pre-click snapshot
    const mainModal = doc.getElementById('modal-dialog');
    for (const ov of collectVisibleOverlays(doc, treeRoot)) {
      if (mainModal && (ov === mainModal || ov.contains(mainModal))) continue;
      const t = normTr(ov.textContent);
      if (t.length <= 200 && t.includes('görüntüle') && t.includes('kaydet')) {
        const neutral = refreshedTab.pane || doc.body;
        neutral.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        neutral.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }));
        neutral.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
        await sleep(50, signal);
      }
    }

    const preClickOverlays = collectVisibleOverlays(doc, treeRoot);
    const preClickSaveMap = capturePreClickSaveSnapshot(doc, treeRoot);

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
          preClickOverlays,
          treeRoot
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
          preClickOverlays,
          treeRoot
        };
      }

      // Check for UYAP error / session expired dialog
      const portalErr = detectPortalErrorDialog(doc, preClickOverlays, treeRoot);
      if (portalErr) {
        if (!portalErr.isSessionExpired) {
          await cleanupSecondaryOverlays(preClickOverlays, treeRoot, doc, signal);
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
          if (typeof triggerMainClick === 'function') {
            if (isElementVisible(itemRowEl)) {
              await triggerMainClick(itemRowEl);
            }
            if (leafEl !== itemRowEl && isElementVisible(leafEl)) {
              await triggerMainClick(leafEl);
            }
          }
        }

        return {
          directDownload: false,
          clickedSave: true,
          saveElement: itemRowEl,
          fallbackDomUrl,
          preClickOverlays,
          treeRoot
        };
      }

      const elapsed = Date.now() - startWait;

      // If jQuery event delegation in MAIN world didn't react to isolated click after 900ms, try MAIN world click on fileEl
      if (!triedMainWorldClick && elapsed > 900 && typeof triggerMainClick === 'function') {
        triedMainWorldClick = true;
        await triggerMainClick(fileEl);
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

    await cleanupSecondaryOverlays(preClickOverlays, treeRoot, doc, signal);
    const timeoutErr = new Error(`"${item.label}" seçildi ancak "Kaydet" seçeneği görünmedi.`);
    timeoutErr.code = 'SAVE_OPTION_NOT_FOUND';
    throw timeoutErr;
  }

  const exported = {
    EXT_IGNORE_ATTR,
    sleep,
    normTr,
    isElementVisible,
    isPortalBusy,
    waitUntilPortalIdle,
    findCaseContainer,
    extractCaseInfo,
    findEvrakTabState,
    findDocumentTreeRoot,
    extractPaginationInfo,
    collectPageItems,
    inspectPortalState,
    activateEvrakTab,
    expandAllFoldersOnCurrentPage,
    navigateToPage,
    locateLiveFileElement,
    findBestSaveCandidate,
    cleanupSecondaryOverlays,
    selectItemAndClickSave
  };

  Object.assign(ns, exported);

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
