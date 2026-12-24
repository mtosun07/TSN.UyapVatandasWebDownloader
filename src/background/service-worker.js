'use strict';

importScripts(
  '../portal/definitions.js',
  '../portal/error-page.js',
  '../shared/constants.js',
  '../shared/download-purge.js',
  '../shared/naming.js',
  '../shared/signature.js',
  '../shared/selection.js',
  '../shared/held-originals.js',
  '../shared/case-queue.js',
  '../shared/case-watch.js',
  '../shared/folder-store.js',
  '../shared/secure-store.js',
  '../shared/downloaded-cases.js',
  '../shared/notes.js',
  '../shared/reminders.js',
  '../shared/backup.js',
  '../shared/session-log.js',
  '../shared/known-docs.js',
  '../shared/hearings.js',
  '../shared/case-list-files.js',
  '../shared/update-check.js',
  '../shared/activity-log.js',
  '../shared/katip-password.js',
  '../shared/diagnostics.js',
  '../shared/work-order.js',
  '../shared/refresh-record.js',
  'activity-writer.js',
  '../ui/shell.js',
  '../portal/page-bridge.js'
);

const {
  STORAGE_KEYS,
  SESSION_REFRESH,
  LIMITS,
  PORT_NAMES,
  MSG,
  cleanHideItems,
  HIDE_CONSENT,
  minutesText,
  PORTAL_STATUS,
  isSupportedPortalUrl,
  isOtherUyapPortalUrl,
  AGREEMENT_PAGE,
  AGREEMENT_REQUIRED_MESSAGE,
  isAgreementAccepted,
  readAgreementRecord,
  finalizeRelativeFilename,
  globalNoFromServerName,
  needsContentTypeCheck,
  GLOBAL_NO_PLACEHOLDER,
  sanitizeSettings,
  pageRefreshMigration,
  formatRootFolderName
} = globalThis.UyapDownloader;
const { ADDRESS, QUERY } = globalThis.UyapDownloader.portal.definitions;
const { isServerErrorOrLoginDownload, errorPageInfo, errorPageDetail, isDocumentServerName } = globalThis.UyapDownloader.portal.errorPage;

/**
 * Chrome's download folder: documents named during the current download of a tab (cleared when the
 * tab's download session starts), by their final path when the name holds the global evrak no
 * UYAP sent. Global evrak numbers are unique: a number already saved in this download is not saved
 * again (no " (1)" copy). The tab decides what it means: with the double-click download the entry's
 * own document was already saved; with the click menu the portal may have given another row's
 * document, and the entry is tried again.
 */
const namedDocumentPaths = new Map();

/**
 * Attachments of a download session, by the global evrak no UYAP sent them under (key
 * "<tab>|<no>"): the label ("ek 1") and the main document (its global no) of the row that brought
 * it first. The portal's click menu can stay on another row with the same name; every attachment of
 * a case is named "Ek 1", "Ek 2" …, so an attachment answered with the document another row of the
 * same name already brought is that row's document and is not written (unless the row was asked by
 * double click, which names the row itself, or the same main document lists it twice).
 */
const attachmentGlobalNos = new Map();

/** A download that was removed or broke off no longer stands for its document. */
function forgetNamedDocument(downloadId) {
  for (const [k, v] of namedDocumentPaths) if (v.downloadId === downloadId) namedDocumentPaths.delete(k);
}

// The end-user agreement is shown in full on first use (and again when its version changes).
// Until it has been accepted nothing is done: nothing on the portal, no page of Kâtip opens
// (src/ui/agreement-gate.js), no message of a page is answered but those of the agreement page
// (AGREEMENT_FREE_MESSAGES), and no alarm shows anything (no reminder, no notification, no badge,
// no automatic backup). What fell due meanwhile is shown once the agreement is accepted.
async function agreementAccepted() {
  return isAgreementAccepted(await readAgreementRecord());
}
chrome.runtime.onInstalled.addListener(async (details) => {
  // The page refresh setting starts off; an earlier “on” is not kept, and the user is told once.
  try {
    const got = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    const step = pageRefreshMigration(got && got[STORAGE_KEYS.SETTINGS], details && details.reason);
    const put = {};
    if (step.settings) put[STORAGE_KEYS.SETTINGS] = step.settings;
    if (step.info) put[STORAGE_KEYS.PAGE_REFRESH_INFO] = step.info;
    if (Object.keys(put).length) await chrome.storage.local.set(put);
  } catch {
    // Settings that cannot be read now are sanitised on use (pageRefresh stays off).
  }
  if (!(await agreementAccepted())) {
    // Nothing of an earlier acceptance is shown until the new one (the badge's counts included)
    await setBadgePart('watch', null).catch(() => {});
    await setBadgePart('reminders', 0).catch(() => {});
    chrome.tabs.create({ url: chrome.runtime.getURL(AGREEMENT_PAGE) }).catch(() => {});
  }
});

// The scripts the manifest injects into UYAP pages, in its order: injected again into a tab that was open
// before the extension was (re)loaded. Read from the manifest so the two lists can never differ.
const CONTENT_SCRIPT_FILES = (chrome.runtime.getManifest().content_scripts || [])
  .find((cs) => (cs.matches || []).some((m) => m.includes(ADDRESS.HOST)))?.js || [];

// Active ports per tabId
const contentPortsByTab = new Map();
// Pending UI-triggered download per tabId: { tabId, tabUrl, triggerToken, plannedStem, label, registeredAt }
const pendingByTab = new Map();
// Recently timed-out/canceled pending slots per tabId, a list each (prevents late slow UYAP responses
// from dropping stray files onto Desktop/Downloads root). A document asked twice (the first click
// timed out, the retry too) may be answered twice, late: every click keeps its own guard.
const recentlyExpiredByTab = new Map();
const MAX_GUARDS_PER_TAB = 20;
// Active bound Chrome downloads by downloadItem.id
const activeDownloadsById = new Map();
// Per-tab cryptographic nonces for MAIN world bridge
const tabBridgeNonces = new Map();

let progressMonitorTimer = null;

function extractOriginLike(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return '';
  try {
    if (urlStr.startsWith('blob:')) {
      const inner = urlStr.slice(5);
      if (inner.startsWith('http:') || inner.startsWith('https:')) {
        return new URL(inner).origin;
      }
      return 'blob:null';
    }
    if (urlStr.startsWith('data:')) {
      return 'data:';
    }
    return new URL(urlStr).origin;
  } catch {
    return '';
  }
}

function doesDownloadMatchPendingTab(downloadItem, pending, maxAgeMs = 60000) {
  if (!pending) return false;
  if (Date.now() - pending.registeredAt > maxAgeMs) {
    return false;
  }

  if (typeof downloadItem.tabId === 'number' && downloadItem.tabId >= 0) {
    return downloadItem.tabId === pending.tabId;
  }

  // A download another extension started is never the document waited for
  if (downloadItem.byExtensionId && downloadItem.byExtensionId !== chrome.runtime.id) return false;

  const tabOrigin = extractOriginLike(pending.tabUrl);
  const dlOrigin = extractOriginLike(downloadItem.finalUrl || downloadItem.url || '');
  const refOrigin = extractOriginLike(downloadItem.referrer || '');

  if (!tabOrigin || tabOrigin === 'null') return false;
  if (dlOrigin === tabOrigin || refOrigin === tabOrigin) return true;
  // An address that names no site (data:, a blob of an opaque page) says nothing of where it comes from:
  // it is taken only when the page that started it is not known to be another one
  if (dlOrigin === 'data:' || dlOrigin === 'blob:null') return !refOrigin;

  // Another site, another UYAP portal open beside this one included: not the document waited for
  return false;
}

/**
 * Checks completed download metadata for UYAP's error page. Besides its name and address
 * (isServerErrorOrLoginDownload), a small HTML answer is taken for an error page only when UYAP did
 * not send it under a document's name: real HTML documents can be a few hundred bytes (a KEP
 * İletisi notice of 571 bytes has been seen), so an "evrak_<no>.html" of any size is a document.
 * Without the name UYAP sent (record null: a later look at Chrome's download list), size is not used.
 */
function isSmallHtmlErrorOnDisk(item, record) {
  if (!item) return false;
  if (record && record.rejectedAsSessionError) return true;
  if (isServerErrorOrLoginDownload(item, record ? record.rawServerFilename : '')) return true;
  if (!record || !record.rawServerFilename || isDocumentServerName(record.rawServerFilename)) return false;

  const finalName = String(item.filename || record?.finalRelPath || '').toLowerCase();
  const mime = String(item.mime || '').toLowerCase();
  const isHtml = finalName.endsWith('.html') || finalName.endsWith('.htm') || mime.includes('text/html');
  if (!isHtml) return false;

  const size = typeof item.fileSize === 'number' && item.fileSize >= 0
    ? item.fileSize
    : (typeof item.totalBytes === 'number' ? item.totalBytes : -1);

  if (size >= 0 && size <= LIMITS.MAX_ERROR_HTML_BYTES) {
    return true;
  }

  return false;
}

// Downloads being removed whose state could not be settled at once; removed when they finish.
const purgeWatch = new Map();

/**
 * Removes a download that must not be kept (error page, late orphan, direct-write hand-over). A
 * small document may finish while it is being cancelled; its file is then removed as well
 * (src/shared/download-purge.js), so nothing stays in Chrome's download folder under UYAP's name.
 */
async function cancelAndPurgeDownload(downloadId) {
  forgetNamedDocument(downloadId);
  purgeWatch.set(downloadId, Date.now() + 120000);
  const outcome = await globalThis.UyapDownloader.downloadPurge.purgeDownload(chrome.downloads, downloadId);
  if (outcome !== 'left') purgeWatch.delete(downloadId);
  for (const [id, until] of purgeWatch) {
    if (until < Date.now()) purgeWatch.delete(id);
  }
  return outcome;
}

/**
 * Discards a download from inside onDeterminingFilename. The listener keeps the name decision open
 * (returns true) instead of letting Chrome name the file: a download that is already being
 * cancelled can no longer be named, and Chrome reports that as an unchecked error ("Download must
 * be in progress") on the extensions page. Only if the download could not be stopped is it named
 * after all, so it never waits for a name.
 */
function discardWhileNaming(downloadId, suggest) {
  cancelAndPurgeDownload(downloadId)
    .then((outcome) => {
      if (outcome === 'left') {
        try {
          suggest();
        } catch {
          // already decided
        }
      }
    })
    .catch(() => {});
  return true;
}

function updateExtensionBadge(tabId, text, bgColor = '#d97706') {
  try {
    const details = typeof tabId === 'number' ? { tabId, text: text || '' } : { text: text || '' };
    chrome.action.setBadgeText(details).catch(() => {});
    if (text) {
      const colorDetails = typeof tabId === 'number' ? { tabId, color: bgColor } : { color: bgColor };
      chrome.action.setBadgeBackgroundColor(colorDetails).catch(() => {});
    }
  } catch {
    // ignore
  }
}

function sendDownloadEventToTab(tabId, payload) {
  const port = contentPortsByTab.get(tabId);
  if (port) {
    try {
      port.postMessage({ type: MSG.DOWNLOAD_EVENT, payload });
      return;
    } catch {
      contentPortsByTab.delete(tabId);
    }
  }
  chrome.tabs.sendMessage(tabId, { type: MSG.DOWNLOAD_EVENT, payload }).catch(() => {});
}

async function handleCompletedDownloadVerification(downloadId, rec, itemSnapshot = null) {
  activeDownloadsById.delete(downloadId);

  let item = itemSnapshot;
  if (!item) {
    try {
      const found = await chrome.downloads.search({ id: downloadId });
      if (found && found.length > 0) item = found[0];
    } catch {
      // ignore
    }
  }

  if (rec.isOrphanCleanup) {
    await cancelAndPurgeDownload(downloadId);
    return;
  }

  if (rec.rejectedAsSessionError || isSmallHtmlErrorOnDisk(item, rec)) {
    await cancelAndPurgeDownload(downloadId);
    updateExtensionBadge(rec.tabId, '!', '#dc2626');
    sendDownloadEventToTab(rec.tabId, {
      triggerToken: rec.triggerToken,
      stage: 'session_expired',
      downloadId,
      ...errorPageInfo(item, rec.rawServerFilename),
      error: 'UYAP gerçek evrak yerine hata sayfası (Hata.html) gönderdi (dosya silindi).',
      detail: errorPageDetail(item, rec.rawServerFilename,
        rec.rejectedAsSessionError || isServerErrorOrLoginDownload(item, rec.rawServerFilename)
          ? 'dosya adı ya da adres (indirme bitince)'
          : `küçük HTML yanıt (en çok ${LIMITS.MAX_ERROR_HTML_BYTES} bayt)`)
    });
    return;
  }

  if (item && typeof item.fileSize === 'number' && item.fileSize === 0) {
    await cancelAndPurgeDownload(downloadId);
    sendDownloadEventToTab(rec.tabId, {
      triggerToken: rec.triggerToken,
      stage: 'interrupted',
      downloadId,
      error: 'EMPTY_FILE'
    });
    return;
  }

  sendDownloadEventToTab(rec.tabId, {
    triggerToken: rec.triggerToken,
    stage: 'complete',
    downloadId,
    filename: (item && item.filename) || rec.finalRelPath || '',
    fileSize: item && typeof item.fileSize === 'number' && item.fileSize >= 0 ? item.fileSize : null
  });
}

function ensureProgressMonitorRunning() {
  if (progressMonitorTimer) return;
  progressMonitorTimer = setInterval(async () => {
    if (activeDownloadsById.size === 0) {
      clearInterval(progressMonitorTimer);
      progressMonitorTimer = null;
      return;
    }

    for (const [downloadId, rec] of Array.from(activeDownloadsById.entries())) {
      try {
        const items = await chrome.downloads.search({ id: downloadId });
        if (!items || items.length === 0) {
          continue;
        }
        const item = items[0];

        if (rec.isOrphanCleanup || rec.rejectedAsSessionError) {
          activeDownloadsById.delete(downloadId);
          await cancelAndPurgeDownload(downloadId);
          continue;
        }

        if (item.state === 'complete') {
          await handleCompletedDownloadVerification(downloadId, rec, item);
          continue;
        }

        if (item.state === 'interrupted') {
          activeDownloadsById.delete(downloadId);
          sendDownloadEventToTab(rec.tabId, {
            triggerToken: rec.triggerToken,
            stage: 'interrupted',
            downloadId,
            error: item.error || 'NETWORK_FAILED'
          });
          continue;
        }

        const bytesNow = Number(item.bytesReceived) || 0;
        const waitingSaveDialog = !item.filename && Date.now() - rec.boundAt > 8000;
        if (bytesNow > rec.bytesReceived || (waitingSaveDialog && !rec.saveDialogWarned)) {
          rec.bytesReceived = bytesNow;
          if (waitingSaveDialog) rec.saveDialogWarned = true;
          sendDownloadEventToTab(rec.tabId, {
            triggerToken: rec.triggerToken,
            stage: 'progress',
            downloadId,
            bytesReceived: bytesNow,
            waitingSaveDialog
          });
        }
      } catch {
        // Ignore transient search error
      }
    }
  }, 1200);
}

// Downloads started for files generated by the extension (post-processing outputs). They are never
// UYAP documents, so they must not be bound to a pending UYAP download of any tab.
const generatedDownloadUrls = new Map(); // url → { filename, conflictAction }
const generatedDownloadIds = new Set();

function isGeneratedDownload(downloadItem) {
  if (generatedDownloadIds.has(downloadItem.id)) return true;
  const url = downloadItem.url || '';
  if (url && generatedDownloadUrls.has(url)) {
    generatedDownloadIds.add(downloadItem.id);
    return true;
  }
  return false;
}

// Tabs for which Kâtip itself is starting a fallback download (bound once chrome.downloads
// answers); Chrome may report a long data: address differently, so the tab and time are used.
const fallbackStartingByTab = new Map();

// How long the answer to a failed, retried or stopped attempt is still recognised and discarded.
// Large documents (tens of MB) can take well over a minute before UYAP starts sending them.
const LATE_ORPHAN_GUARD_MS = 180000;
const LATE_ORPHAN_IDLE_MS = 20000;

function isUyapPortalDownload(downloadItem) {
  for (const u of [downloadItem.finalUrl, downloadItem.url, downloadItem.referrer]) {
    const origin = extractOriginLike(u || '');
    if (!origin.startsWith('http')) continue;
    try {
      if (new URL(origin).hostname.toLowerCase() === ADDRESS.HOST) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

/** The download is discarded; the tab's log tells the user. */
function discardLateOrphan(downloadItem, tabId, triggerToken = '', plannedStem = '') {
  const name = String(downloadItem.filename || '').split(/[\\/]/).pop();
  const orphanRecord = {
    downloadId: downloadItem.id,
    tabId,
    triggerToken,
    plannedStem,
    rawServerFilename: downloadItem.filename || '',
    finalRelPath: '',
    bytesReceived: 0,
    boundAt: Date.now(),
    saveDialogWarned: false,
    isOrphanCleanup: true,
    rejectedAsSessionError: false
  };
  activeDownloadsById.set(downloadItem.id, orphanRecord);
  cancelAndPurgeDownload(downloadItem.id);
  // Chrome usually tells the file name a moment later (onDeterminingFilename); the tab is told then,
  // or after a short wait without it.
  orphanRecord.notifyTab = (fileName) => {
    if (orphanRecord.notified) return;
    orphanRecord.notified = true;
    sendDownloadEventToTab(tabId, { stage: 'late_discarded', downloadId: downloadItem.id, name: fileName || '' });
  };
  if (name) orphanRecord.notifyTab(name);
  else setTimeout(() => orphanRecord.notifyTab(''), 3000);
  return orphanRecord;
}

function bindDownloadItemIfPending(downloadItem) {
  if (!downloadItem || typeof downloadItem.id !== 'number') return null;
  if (isGeneratedDownload(downloadItem)) return null;

  const existing = activeDownloadsById.get(downloadItem.id);
  if (existing) {
    return existing;
  }

  let matchedTabId = null;
  let matchedPending = null;

  for (const [tabId, pending] of pendingByTab.entries()) {
    if (doesDownloadMatchPendingTab(downloadItem, pending, 65000)) {
      if (!matchedPending || pending.registeredAt > matchedPending.registeredAt) {
        matchedTabId = tabId;
        matchedPending = pending;
      }
    }
  }

  // Check if this is a late response from a recently timed-out/retried trigger on an active batch tab
  if (!matchedPending) {
    // Kâtip is starting a fallback download itself: it is bound when chrome.downloads answers, and
    // no guard may take it for a late answer (guards cannot tell tabs of the same origin apart).
    const now = Date.now();
    if (Array.from(fallbackStartingByTab.values()).some((t) => now - t < 15000)) return null;
    for (const [tabId, guards] of recentlyExpiredByTab.entries()) {
      // Once the tab's work has ended a late answer still comes at once or not at all; after that a download
      // of the portal is the user's own
      const keepFor = contentPortsByTab.has(tabId) ? LATE_ORPHAN_GUARD_MS : LATE_ORPHAN_IDLE_MS;
      const live = guards.filter((g) => Date.now() - g.expiredAt <= keepFor);
      const at = live.findIndex((g) => doesDownloadMatchPendingTab(downloadItem, g, LATE_ORPHAN_GUARD_MS + 30000));
      const hit = at >= 0 ? live.splice(at, 1)[0] : null;
      if (live.length) recentlyExpiredByTab.set(tabId, live);
      else recentlyExpiredByTab.delete(tabId);
      if (hit) return discardLateOrphan(downloadItem, tabId, hit.triggerToken, hit.plannedStem);
    }
    // A portal download while a run is in progress in a UYAP tab, with no document waiting for
    // it: Kâtip drives that tab, so it is a late answer to an earlier attempt. Left alone it would
    // be saved under UYAP's own name ("evrak_<no>") in Chrome's download folder, outside the case
    // folder. Outside a run nothing is touched (the user's own downloads).
    // Downloads started by Kâtip itself (fallback download) are bound when they are started.
    if (downloadItem.byExtensionId !== chrome.runtime.id && isUyapPortalDownload(downloadItem)) {
      const runningTabs = Array.from(contentPortsByTab.keys());
      const ownTab = typeof downloadItem.tabId === 'number' && runningTabs.includes(downloadItem.tabId) ? downloadItem.tabId : null;
      const tabId = ownTab !== null ? ownTab : (runningTabs.length === 1 ? runningTabs[0] : null);
      if (tabId !== null) return discardLateOrphan(downloadItem, tabId);
    }
    return null;
  }

  pendingByTab.delete(matchedTabId);

  const immediateError = isServerErrorOrLoginDownload(downloadItem, downloadItem.filename || '');

  const record = {
    downloadId: downloadItem.id,
    tabId: matchedTabId,
    triggerToken: matchedPending.triggerToken,
    plannedStem: matchedPending.plannedStem,
    rawServerFilename: downloadItem.filename || '',
    finalRelPath: '',
    bytesReceived: Number(downloadItem.bytesReceived) || 0,
    boundAt: Date.now(),
    saveDialogWarned: false,
    isOrphanCleanup: false,
    directWrite: Boolean(matchedPending.directWrite),
    attachmentLabel: matchedPending.attachmentLabel || '',
    attachmentParent: matchedPending.attachmentParent || '',
    attachmentRef: matchedPending.attachmentRef || '',
    ownRow: Boolean(matchedPending.ownRow),
    rejectedAsSessionError: immediateError
  };

  activeDownloadsById.set(downloadItem.id, record);
  ensureProgressMonitorRunning();

  if (immediateError) {
    cancelAndPurgeDownload(downloadItem.id);
    updateExtensionBadge(record.tabId, '!', '#dc2626');
    sendDownloadEventToTab(record.tabId, {
      triggerToken: record.triggerToken,
      stage: 'session_expired',
      downloadId: downloadItem.id,
      ...errorPageInfo(downloadItem, downloadItem.filename),
      error: 'UYAP gerçek evrak yerine hata sayfası (Hata.html) gönderdi (dosya engellendi).',
      detail: errorPageDetail(downloadItem, downloadItem.filename, 'dosya adı ya da adres (indirme başlarken)')
    });
    return record;
  }

  sendDownloadEventToTab(record.tabId, {
    triggerToken: record.triggerToken,
    stage: 'created',
    downloadId: downloadItem.id
  });

  if (downloadItem.state === 'complete') {
    setTimeout(() => {
      if (activeDownloadsById.has(downloadItem.id)) {
        handleCompletedDownloadVerification(downloadItem.id, record, downloadItem);
      }
    }, 120);
  }

  return record;
}

// 1. Track newly created downloads
chrome.downloads.onCreated.addListener((downloadItem) => {
  bindDownloadItemIfPending(downloadItem);
});

// 2. Inspect server filename & assign safe folder/filename before Chrome writes to disk
chrome.downloads.onDeterminingFilename.addListener((downloadItem, suggest) => {
  // Generated files keep the name they were saved with and replace an earlier generated copy.
  const generatedInfo = generatedDownloadUrls.get(downloadItem.url || '');
  if (generatedInfo) {
    generatedDownloadIds.add(downloadItem.id);
    try {
      suggest({ filename: generatedInfo.filename, conflictAction: generatedInfo.conflictAction || 'overwrite' });
    } catch {
      // Another extension may have claimed onDeterminingFilename
    }
    return false;
  }
  const record = bindDownloadItemIfPending(downloadItem);
  if (!record) {
    return false;
  }

  if (downloadItem.filename && !record.rawServerFilename) {
    record.rawServerFilename = downloadItem.filename;
  }

  // Catch late orphan downloads so they never pollute Desktop / Downloads root
  if (record.isOrphanCleanup) {
    if (typeof record.notifyTab === 'function') record.notifyTab(String(downloadItem.filename || '').split(/[\\/]/).pop());
    discardWhileNaming(downloadItem.id, suggest);
    return true;
  }

  // Catch UYAP "Hata.html" / session-expired download right here before saving into the case folder
  if (record.rejectedAsSessionError || isServerErrorOrLoginDownload(downloadItem, record.rawServerFilename)) {
    const wasAlreadyNotified = record.rejectedAsSessionError;
    record.rejectedAsSessionError = true;
    discardWhileNaming(downloadItem.id, suggest);
    if (!wasAlreadyNotified) {
      updateExtensionBadge(record.tabId, '!', '#dc2626');
      sendDownloadEventToTab(record.tabId, {
        triggerToken: record.triggerToken,
        stage: 'session_expired',
        downloadId: downloadItem.id,
        ...errorPageInfo(downloadItem, record.rawServerFilename),
        error: 'UYAP gerçek evrak yerine hata sayfası (Hata.html) gönderdi (dosya kaydedilmeden silindi).',
        detail: errorPageDetail(downloadItem, record.rawServerFilename, 'dosya adı ya da adres (ad belirlenirken)')
      });
    }
    return true;
  }

  // An attachment asked through the click menu and answered with the document another attachment
  // of the same name (of another main document) already brought: the menu stayed on that row.
  // Nothing is written; the entry fails and is tried again.
  if (record.attachmentLabel && record.attachmentParent) {
    const attNo = String(globalNoFromServerName(String(downloadItem.filename || record.rawServerFilename || '').split(/[\\/]/).pop()) || '');
    if (attNo) {
      const key = `${record.tabId}|${attNo}`;
      const first = attachmentGlobalNos.get(key);
      // The same evrak_id under two main documents is one document attached twice, not a wrong row.
      const sameRow = record.attachmentRef && first && first.ref === record.attachmentRef;
      // (Asked by a double click on its own row, it is the right one; its number is noted all the same.)
      if (first && !record.ownRow && !sameRow && first.label === record.attachmentLabel && first.parent !== record.attachmentParent) {
        record.directHandled = true;
        activeDownloadsById.delete(downloadItem.id);
        discardWhileNaming(downloadItem.id, suggest);
        sendDownloadEventToTab(record.tabId, { triggerToken: record.triggerToken, stage: 'named', downloadId: downloadItem.id });
        sendDownloadEventToTab(record.tabId, {
          triggerToken: record.triggerToken,
          stage: 'wrong_document',
          attachment: true,
          downloadId: downloadItem.id,
          globalNo: attNo,
          sameAs: ''
        });
        return true;
      }
      if (!first) attachmentGlobalNos.set(key, { label: record.attachmentLabel, parent: record.attachmentParent, ref: record.attachmentRef });
    }
  }

  // Direct-write mode: the file must end up in the folder chosen by the user, which Chrome's
  // download API cannot reach. The Chrome download is cancelled before anything is written to disk
  // and the UYAP tab hands the document to the writer document instead.
  if (record.directWrite) {
    record.directHandled = true;
    activeDownloadsById.delete(downloadItem.id);
    discardWhileNaming(downloadItem.id, suggest);
    sendDownloadEventToTab(record.tabId, {
      triggerToken: record.triggerToken,
      stage: 'direct_ready',
      downloadId: downloadItem.id,
      url: downloadItem.finalUrl || downloadItem.url || '',
      mime: downloadItem.mime || '',
      rawFilename: downloadItem.filename || record.rawServerFilename || ''
    });
    return true;
  }

  if (!record.plannedStem) {
    return false;
  }

  // Chrome's download folder, document sent without an extension: Chrome would save it without
  // one. The download is cancelled before anything is written to disk and handed to the UYAP tab,
  // which reads the document, finds its type in its content and saves it under the planned name
  // with that extension (or, when the type cannot be told, without one).
  if (needsContentTypeCheck(downloadItem.filename || record.rawServerFilename || '', downloadItem.mime || '')) {
    record.directHandled = true;
    activeDownloadsById.delete(downloadItem.id);
    discardWhileNaming(downloadItem.id, suggest);
    sendDownloadEventToTab(record.tabId, {
      triggerToken: record.triggerToken,
      stage: 'direct_ready',
      typeCheck: true,
      downloadId: downloadItem.id,
      url: downloadItem.finalUrl || downloadItem.url || '',
      mime: downloadItem.mime || '',
      rawFilename: downloadItem.filename || record.rawServerFilename || ''
    });
    return true;
  }

  const finalRelPath = finalizeRelativeFilename(
    record.plannedStem,
    downloadItem.filename || '',
    downloadItem.mime || ''
  );
  record.finalRelPath = finalRelPath;

  const sentName = String(downloadItem.filename || record.rawServerFilename || '').split(/[\\/]/).pop();
  const sameKey = String(record.plannedStem).includes(GLOBAL_NO_PLACEHOLDER) && /^evrak_\d+/i.test(sentName)
    ? finalRelPath.normalize('NFC').toLocaleLowerCase('tr-TR')
    : '';
  const sentGlobalNo = sameKey ? String(globalNoFromServerName(sentName) || '') : '';
  const earlier = sameKey ? namedDocumentPaths.get(sameKey) : null;
  if (earlier && earlier.tabId === record.tabId && earlier.downloadId !== downloadItem.id) {
    record.directHandled = true;
    activeDownloadsById.delete(downloadItem.id);
    discardWhileNaming(downloadItem.id, suggest);
    sendDownloadEventToTab(record.tabId, { triggerToken: record.triggerToken, stage: 'named', downloadId: downloadItem.id });
    sendDownloadEventToTab(record.tabId, {
      triggerToken: record.triggerToken,
      stage: 'wrong_document',
      downloadId: downloadItem.id,
      existingDownloadId: earlier.downloadId,
      globalNo: sentGlobalNo,
      sameAs: finalRelPath.split('/').slice(2).join('/')
    });
    return true;
  }
  if (sameKey) namedDocumentPaths.set(sameKey, { downloadId: downloadItem.id, tabId: record.tabId });

  try {
    suggest({
      filename: finalRelPath,
      conflictAction: 'uniquify'
    });
  } catch {
    // Another extension may have claimed onDeterminingFilename; tracking still continues
  }
  // The tab waits for this before it moves on: no hand-over follows for this download.
  sendDownloadEventToTab(record.tabId, {
    triggerToken: record.triggerToken,
    stage: 'named',
    downloadId: downloadItem.id,
    globalNo: sentGlobalNo
  });
  return false;
});

// 3. Track state transitions to complete or interrupted
/**
 * Chrome reports that a downloaded file is gone (it checks when its download list is searched, a
 * little later): the document no longer counts as downloaded, and open UYAP tabs read their
 * counts again ("Kalanları indir" / "Tümünü indir").
 */
async function forgetDeletedDownload(downloadId) {
  const changed = await withStorageLock(async () => {
    const stored = await readKept(STORAGE_KEYS.COMPLETED_INDEX);
    const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};
    const removed = [];
    for (const rec of Object.values(index)) {
      if (!rec || !rec.items) continue;
      for (const [h, id] of Object.entries(rec.items)) {
        if (id === downloadId) {
          delete rec.items[h];
          removed.push(h);
        }
      }
    }
    if (removed.length > 0) await writeKept({ [STORAGE_KEYS.COMPLETED_INDEX]: index });
    return removed;
  });
  if (changed.length === 0) return;
  const tabs = await chrome.tabs.query({ url: ADDRESS.TAB_PATTERN }).catch(() => []);
  for (const t of tabs || []) {
    chrome.tabs.sendMessage(t.id, { type: MSG.DOWNLOAD_HISTORY_CHANGED, staleHashes: changed }).catch(() => {});
  }
}

chrome.downloads.onChanged.addListener((delta) => {
  if (!delta || typeof delta.id !== 'number') return;
  if (delta.exists && delta.exists.current === false) {
    forgetNamedDocument(delta.id);
    forgetDeletedDownload(delta.id).catch(() => {});
  }
  if (delta.state && delta.state.current === 'interrupted') forgetNamedDocument(delta.id);
  if (purgeWatch.has(delta.id) && delta.state && delta.state.current === 'complete') {
    // Finished although it was being removed: its file is removed now.
    activeDownloadsById.delete(delta.id);
    cancelAndPurgeDownload(delta.id);
    return;
  }
  const record = activeDownloadsById.get(delta.id);
  if (!record) return;

  if (record.isOrphanCleanup) {
    if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
      activeDownloadsById.delete(delta.id);
      cancelAndPurgeDownload(delta.id);
    }
    return;
  }

  if (record.rejectedAsSessionError) {
    if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
      activeDownloadsById.delete(delta.id);
      cancelAndPurgeDownload(delta.id);
    }
    return;
  }

  if (delta.filename && delta.filename.current) {
    record.finalRelPath = delta.filename.current;
    sendDownloadEventToTab(record.tabId, {
      triggerToken: record.triggerToken,
      stage: 'progress',
      downloadId: delta.id,
      bytesReceived: record.bytesReceived,
      waitingSaveDialog: false
    });
  }

  if (delta.state && delta.state.current === 'complete') {
    handleCompletedDownloadVerification(delta.id, record, null);
  } else if (delta.state && delta.state.current === 'interrupted') {
    activeDownloadsById.delete(delta.id);
    const errCode = (delta.error && delta.error.current) || 'DOWNLOAD_INTERRUPTED';
    sendDownloadEventToTab(record.tabId, {
      triggerToken: record.triggerToken,
      stage: 'interrupted',
      downloadId: delta.id,
      error: errCode
    });
  }
});

// Persistent keepalive & event port from content script
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === PORT_NAMES.CONTENT_SESSION) {
    const tabId = port.sender && port.sender.tab ? port.sender.tab.id : null;
    if (typeof tabId === 'number') {
      // A new download session of the tab: documents named in an earlier one no longer count.
      for (const [k, v] of namedDocumentPaths) if (v.tabId === tabId) namedDocumentPaths.delete(k);
      for (const k of [...attachmentGlobalNos.keys()]) if (k.startsWith(`${tabId}|`)) attachmentGlobalNos.delete(k);
      contentPortsByTab.set(tabId, port);
      port.onDisconnect.addListener(() => {
        // A page kept for “back” closes its port with an error: read, so that it is not reported.
        void chrome.runtime.lastError;
        if (contentPortsByTab.get(tabId) === port) {
          contentPortsByTab.delete(tabId);
        }
      });
    }
    port.onMessage.addListener((msg) => {
      // Every message (heartbeat, wake request) also resets the MV3 service worker idle timer.
      if (msg && msg.type === MSG.WAKE_REQUEST) {
        // Timers of a hidden tab are throttled by Chrome; the worker's are not. The tab's wait is
        // ended from here so a running job keeps its pace in the background.
        const delay = Math.min(20000, Math.max(0, Number(msg.ms) || 0));
        setTimeout(() => {
          try {
            port.postMessage({ type: MSG.WAKE, id: msg.id });
          } catch {
            // Tab closed or reloaded
          }
        }, delay);
      }
    });
  }
});

// Completed hash & session checkpoint storage helpers (no evrak_id, no personal data)
let storageWriteLock = Promise.resolve();

function withStorageLock(fn) {
  const next = storageWriteLock.then(fn, fn);
  storageWriteLock = next.catch(() => {});
  return next;
}

/*
 * What a history entry (index[caseHash].items[docHash]) records about where the document went:
 *   > 0  Chrome download id (Chrome's download folder)
 *     0  found in a folder on the folder-sync page (the place cannot be told)
 *    -1  written to the folder chosen in the settings or on the folder-sync page
 *    -2  came from a backup (shared/backup.js): downloaded, where cannot be checked on this
 *        computer; it counts in both places, as 0 does
 */
const HISTORY_IN_FOLDER = -1;

/** Chrome checks whether a downloaded file still exists only when asked; the answer comes a little later. */
const EXISTS_RECHECK_MS = 400;

async function searchDownloadsById(ids) {
  const out = new Map();
  await Promise.all(ids.map(async (id) => {
    try {
      const found = await chrome.downloads.search({ id });
      out.set(id, found && found.length > 0 ? found[0] : null);
    } catch {
      out.set(id, undefined); // search unavailable: keep the entry
    }
  }));
  return out;
}

/**
 * Documents of a case recorded as downloaded.
 * location 'downloads' (Chrome's download folder): an entry counts when its download is complete and
 *   its file still exists (asked twice: the first search makes Chrome check, the second reads the
 *   result); an entry whose download is no longer in Chrome's list counts as well (the file cannot be
 *   checked; removing it would make a " (1)" copy); documents written to a chosen folder do not count.
 * location 'folder' / none: every entry counts (the chosen folder's files decide elsewhere).
 */
async function queryCompletedHashes(caseHash, docHashes, location = '') {
  const none = { completed: [], stale: [] };
  if (!caseHash || !Array.isArray(docHashes) || docHashes.length === 0) {
    return none;
  }
  const stored = await readKept(STORAGE_KEYS.COMPLETED_INDEX);
  const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};
  const caseRecord = index[caseHash];
  if (!caseRecord || !caseRecord.items) {
    return none;
  }

  const inDownloads = location === 'downloads';
  const recorded = [];
  const ids = [];
  for (const h of docHashes) {
    if (!Object.prototype.hasOwnProperty.call(caseRecord.items, h)) continue;
    const dId = caseRecord.items[h];
    if (inDownloads && dId === HISTORY_IN_FOLDER) continue;
    recorded.push(h);
    if (typeof dId === 'number' && dId > 0) ids.push(dId);
  }

  let state = new Map();
  if (ids.length > 0) {
    state = await searchDownloadsById(ids);
    const toRecheck = ids.filter((id) => {
      const dl = state.get(id);
      return dl && dl.exists !== false && dl.state === 'complete';
    });
    if (toRecheck.length > 0) {
      await new Promise((resolve) => setTimeout(resolve, EXISTS_RECHECK_MS));
      const again = await searchDownloadsById(toRecheck);
      for (const [id, dl] of again) if (dl !== undefined) state.set(id, dl);
    }
  }

  const completed = [];
  const staleHashesToRemove = [];
  for (const h of recorded) {
    const dId = caseRecord.items[h];
    if (typeof dId === 'number' && dId > 0) {
      const dl = state.get(dId);
      if (dl && (dl.exists === false || dl.state !== 'complete' || isSmallHtmlErrorOnDisk(dl, null))) {
        staleHashesToRemove.push(h);
        continue;
      }
    }
    completed.push(h);
  }

  if (staleHashesToRemove.length > 0) {
    await withStorageLock(async () => {
      const fresh = await readKept(STORAGE_KEYS.COMPLETED_INDEX);
      const freshIndex = (fresh && fresh[STORAGE_KEYS.COMPLETED_INDEX]) || {};
      if (freshIndex[caseHash] && freshIndex[caseHash].items) {
        for (const rm of staleHashesToRemove) {
          // Downloaded again meanwhile, it has another download by now
          if (freshIndex[caseHash].items[rm] === caseRecord.items[rm]) delete freshIndex[caseHash].items[rm];
        }
        await writeKept({ [STORAGE_KEYS.COMPLETED_INDEX]: freshIndex });
      }
    });
  }

  return { completed, stale: staleHashesToRemove };
}

function pruneIndexLimits(index, caseHash) {
  const caseEntry = index[caseHash];
  if (caseEntry && caseEntry.items) {
    const itemKeys = Object.keys(caseEntry.items);
    if (itemKeys.length > LIMITS.MAX_HASHES_PER_CASE) {
      const excess = itemKeys.length - LIMITS.MAX_HASHES_PER_CASE;
      for (let i = 0; i < excess; i += 1) {
        delete caseEntry.items[itemKeys[i]];
      }
    }
  }

  const caseKeys = Object.keys(index);
  if (caseKeys.length > LIMITS.MAX_STORED_CASES) {
    caseKeys.sort((a, b) => (index[a].updatedAt || 0) - (index[b].updatedAt || 0));
    const dropCount = caseKeys.length - LIMITS.MAX_STORED_CASES;
    for (let i = 0; i < dropCount; i += 1) {
      delete index[caseKeys[i]];
    }
  }
}

/*
 * Records kept by case (the download history, the checkpoints, the list of cases; the comparison lists are
 * apart, in shared/known-docs.js) hold nothing but digests, numbers and times; but a case's digest is made of its number, court and kind,
 * so whoever gets the profile's files could try them all and learn which cases they are. They are sealed
 * whole with the device key. All of them can be made again: one this key cannot read counts as empty. A
 * reading that failed for another reason does not: the record would be written over with a nearly empty one.
 */
async function readKept(keys) {
  const got = (await chrome.storage.local.get(keys)) || {};
  const store = globalThis.UyapDownloader.secureStore;
  for (const [k, v] of Object.entries(got)) {
    if (!store.isSealed(v)) continue;
    try {
      got[k] = await store.open(v);
    } catch (err) {
      if (!err || err.code !== 'UNREADABLE') throw err;
      delete got[k];
    }
  }
  return got;
}

async function writeKept(values) {
  const out = {};
  for (const [k, v] of Object.entries(values)) out[k] = await globalThis.UyapDownloader.secureStore.seal(v, null, { packed: true });
  await chrome.storage.local.set(out);
}

/*
 * The store of personal records (shared/folder-store.js) and the device key, as the modules that keep
 * their records there take them. Only this worker reads and writes them.
 */
// While everything is being reset nothing is written there: it would be left behind on the disk
let wiping = false;
const notWhileWiping = () => { if (wiping) throw new Error('Veriler sıfırlanıyor.'); };
const personalStore = {
  get: (key) => folderStore.personalGet(key),
  keys: (prefix) => folderStore.personalKeys(prefix),
  between: (from, to) => folderStore.personalBetween(from, to),
  apply: async (puts, dels) => {
    notWhileWiping();
    return folderStore.personalApply(puts, dels);
  }
};
const packedSeal = {
  isSealed: (v) => globalThis.UyapDownloader.secureStore.isSealed(v),
  seal: (v) => globalThis.UyapDownloader.secureStore.seal(v, null, { packed: true }),
  open: (v) => globalThis.UyapDownloader.secureStore.open(v)
};

/* The comparison lists, one record per case; whoever writes them holds withStorageLock. */
const knownDocs = globalThis.UyapDownloader.knownDocs.createKnownDocs({
  store: personalStore,
  secure: packedSeal,
  legacy: {
    read: async () => (await chrome.storage.local.get(STORAGE_KEYS.KNOWN_DOCS))[STORAGE_KEYS.KNOWN_DOCS],
    remove: () => chrome.storage.local.remove(STORAGE_KEYS.KNOWN_DOCS)
  }
});

/*
 * The last readings: the hearings, and the rows of the list of cases (their titles among them). Of each only
 * the last one is kept, sealed whole, until the user deletes it; the next reading takes its place. Not in a
 * backup. One this key cannot open counts as none.
 */
const LAST_READING = Object.freeze({ CASE_ROWS: 'son:dava-listesi', HEARINGS: 'son:durusmalar' });

async function readLastReading(key) {
  const stored = await folderStore.personalGet(key);
  if (!stored) return null;
  try {
    return await packedSeal.open(stored);
  } catch (err) {
    if (!err || err.code !== 'UNREADABLE') throw err;
    return null;
  }
}

async function writeLastReading(key, value) {
  const sealed = await packedSeal.seal(value);
  notWhileWiping();
  await folderStore.personalPut(key, sealed);
}

const CASE_HASH = /^[0-9a-f]{16,128}$/i;
const DOC_HASH = /^[0-9a-z]{1,128}$/i;

async function markHashCompleted(caseHash, docHash, downloadId, location = '') {
  if (!caseHash || !DOC_HASH.test(String(docHash || ''))) return;
  await withStorageLock(async () => {
    const stored = await readKept(STORAGE_KEYS.COMPLETED_INDEX);
    const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};

    if (!index[caseHash]) {
      index[caseHash] = { updatedAt: Date.now(), items: {} };
    }
    index[caseHash].updatedAt = Date.now();
    index[caseHash].items[docHash] = typeof downloadId === 'number' && downloadId > 0
      ? downloadId
      : (location === 'folder' ? HISTORY_IN_FOLDER : 0);

    pruneIndexLimits(index, caseHash);
    await writeKept({ [STORAGE_KEYS.COMPLETED_INDEX]: index });
  });
}

async function markHashesBulkCompleted(caseHash, docHashes, replaceExisting = false, location = '') {
  if (!caseHash || !Array.isArray(docHashes)) return { count: 0 };
  return withStorageLock(async () => {
    const stored = await readKept(STORAGE_KEYS.COMPLETED_INDEX);
    const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};

    if (!index[caseHash] || replaceExisting) {
      index[caseHash] = { updatedAt: Date.now(), items: {} };
    } else {
      index[caseHash].updatedAt = Date.now();
    }

    for (const h of docHashes) {
      if (typeof h === 'string' && DOC_HASH.test(h)) {
        // 0: found on the folder-sync page; -1: found in the chosen folder before a download
        index[caseHash].items[h] = location === 'folder' ? HISTORY_IN_FOLDER : 0;
      }
    }

    pruneIndexLimits(index, caseHash);
    await writeKept({ [STORAGE_KEYS.COMPLETED_INDEX]: index });
    return { count: Object.keys(index[caseHash].items).length };
  });
}

/**
 * Removes a case's download history: the documents recorded as downloaded, the checkpoints, its
 * entry in the record of downloaded cases and (unless keepKnown: a watched case keeps it, else the
 * new documents of the meantime would not be told) the documents known since its last download.
 * Downloaded files are not touched.
 */
async function clearCaseHistory(caseHash, keepKnown = false) {
  if (!caseHash) return;
  await updateCasesRecord((rec) => (rec.cases[caseHash] ? downloadedCases.remove(rec, [caseHash]) : rec)).catch(() => {});
  await withStorageLock(async () => {
    const stored = await readKept([
      STORAGE_KEYS.COMPLETED_INDEX,
      STORAGE_KEYS.SESSION_CHECKPOINTS
    ]);
    const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};
    const checkpoints = (stored && stored[STORAGE_KEYS.SESSION_CHECKPOINTS]) || {};

    if (index[caseHash]) delete index[caseHash];
    if (checkpoints[caseHash]) delete checkpoints[caseHash];
    if (!keepKnown) await knownDocs.remove([caseHash]);

    await writeKept({
      [STORAGE_KEYS.COMPLETED_INDEX]: index,
      [STORAGE_KEYS.SESSION_CHECKPOINTS]: checkpoints
    });
  });
}

/*
 * Documents listed when a case's last download or folder sync was completed (identities only,
 * with the time of that listing): what "new documents since the last download" is measured by.
 */
async function getKnownDocs(caseHash) {
  if (!caseHash) return null;
  const rec = await knownDocs.get(caseHash);
  return rec && Array.isArray(rec.hashes) ? { at: Number(rec.at) || 0, hashes: rec.hashes, att: rec.att && typeof rec.att === 'object' ? rec.att : null } : null;
}

async function saveKnownDocs(caseHash, hashes, att) {
  if (!caseHash || !Array.isArray(hashes)) return { ok: false };
  return withStorageLock(async () => {
    // Read here, right before the writing: a case put on the watch list while this waited for its turn
    // is not taken for one that is not watched. A watch list that could not be read is no empty one:
    // nothing is removed for the limit this time
    const watch = await loadWatchList();
    const watched = watchUnreadable ? null : new Set(caseWatch.isValidWatch(watch) ? watch.cases.map((c) => c.h) : []);
    const selection = globalThis.UyapDownloader.selection;
    const rec = selection.buildKnownRecord(hashes, Date.now(), LIMITS.MAX_HASHES_PER_CASE, att);
    await knownDocs.save(caseHash, rec, watched ? (all) => selection.pruneKnown(all, watched, LIMITS.MAX_STORED_CASES, caseHash) : null);
    return { ok: true, at: rec.at };
  });
}

async function saveSessionCheckpoint(caseHash, checkpoint) {
  if (!caseHash) return;
  await withStorageLock(async () => {
    const stored = await readKept(STORAGE_KEYS.SESSION_CHECKPOINTS);
    const checkpoints = (stored && stored[STORAGE_KEYS.SESSION_CHECKPOINTS]) || {};
    checkpoints[caseHash] = {
      pausedAt: Date.now(),
      completedCount: Number(checkpoint?.completedCount) || 0,
      totalCount: Number(checkpoint?.totalCount) || 0,
      reason: String(checkpoint?.reason || 'SESSION_EXPIRED')
    };
    await writeKept({ [STORAGE_KEYS.SESSION_CHECKPOINTS]: checkpoints });
  });
}

async function getSessionCheckpoint(caseHash) {
  if (!caseHash) return null;
  const stored = await readKept(STORAGE_KEYS.SESSION_CHECKPOINTS);
  const checkpoints = (stored && stored[STORAGE_KEYS.SESSION_CHECKPOINTS]) || {};
  return checkpoints[caseHash] || null;
}

async function clearSessionCheckpoint(caseHash) {
  if (!caseHash) return;
  await withStorageLock(async () => {
    const stored = await readKept(STORAGE_KEYS.SESSION_CHECKPOINTS);
    const checkpoints = (stored && stored[STORAGE_KEYS.SESSION_CHECKPOINTS]) || {};
    if (checkpoints[caseHash]) {
      delete checkpoints[caseHash];
      await writeKept({ [STORAGE_KEYS.SESSION_CHECKPOINTS]: checkpoints });
    }
  });
}

async function ensureContentScriptsInjected(tabId, tabUrl) {
  if (!isAgreementAccepted(await readAgreementRecord())) {
    return {
      ok: false,
      needsAgreement: true,
      portalStatus: PORTAL_STATUS.UNSUPPORTED_TAB,
      message: AGREEMENT_REQUIRED_MESSAGE
    };
  }

  if (!isSupportedPortalUrl(tabUrl)) {
    return {
      ok: false,
      portalStatus: PORTAL_STATUS.UNSUPPORTED_TAB,
      otherUyapPortal: isOtherUyapPortalUrl(tabUrl),
      message: isOtherUyapPortalUrl(tabUrl)
        ? `Bu sayfa UYAP Vatandaş Portal değil. Kâtip yalnızca UYAP Vatandaş Portal (${ADDRESS.HOST}) için geliştirilmiştir; Avukat Portal ve diğer UYAP portallarında çalışması garanti edilmez.`
        : `Kâtip yalnızca UYAP Vatandaş Portal (${ADDRESS.HOST}) sayfasında çalışır. Dava dosyası bu adreste açıldıktan sonra eklenti penceresi yeniden açılmalıdır.`
    };
  }

  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: MSG.GET_STATE });
    if (ping && ping.ok) {
      return { ok: true, state: ping.state };
    }
  } catch {
    // Content script not injected yet on this tab -> inject via scripting API
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: CONTENT_SCRIPT_FILES
    });
    const afterInject = await chrome.tabs.sendMessage(tabId, { type: MSG.GET_STATE });
    return afterInject || { ok: false, message: 'İçerik betiği başlatılamadı.' };
  } catch (err) {
    return {
      ok: false,
      portalStatus: PORTAL_STATUS.UNSUPPORTED_TAB,
      message:
        'Bu sekmeye erişilemedi. Lütfen UYAP Vatandaş Portal sekmesinde olduğunuzdan emin olun ve sayfayı yenileyip tekrar deneyin.',
      detail: err && err.message ? err.message : String(err)
    };
  }
}

async function prepareMainWorldBridge(tabId) {
  let nonce = tabBridgeNonces.get(tabId);
  if (!nonce) {
    nonce = crypto.randomUUID();
    tabBridgeNonces.set(tabId, nonce);
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: globalThis.installUyapMainWorldBridge,
    args: [nonce, { fieldIds: [...QUERY.FIELD_IDS] }]
  });

  return { ok: true, nonce };
}

/** Where a document may be fetched from: the portal itself, what its page made (blob:), or its bytes (data:). */
function isPortalDocumentUrl(url) {
  if (typeof url !== 'string') return false;
  if (url.startsWith('data:')) return true;
  return extractOriginLike(url) === ADDRESS.ORIGIN;
}

/** A relative path in Chrome's download folder: at least a folder and a name, none of them stepping out; null otherwise. */
function downloadPathOf(filename) {
  const parts = String(filename || '').split('/').filter(Boolean);
  if (parts.length < 2 || parts.some((p) => p === '.' || p === '..' || /[\\:*?"<>|\x00-\x1f]/.test(p))) return null;
  return parts.join('/');
}

async function triggerFallbackApiDownload(tabId, triggerToken, url, askedName) {
  const filename = downloadPathOf(askedName);
  if (!isPortalDocumentUrl(url)) return { ok: false, error: 'Evrak adresi portala ait olmadığı için indirilmedi.' };
  if (!filename) return { ok: false, error: 'Geçersiz dosya yolu.' };
  const currentPending = pendingByTab.get(tabId);
  if (currentPending && currentPending.triggerToken === triggerToken) {
    pendingByTab.delete(tabId);
  }

  fallbackStartingByTab.set(tabId, Date.now());
  let downloadId;
  try {
    downloadId = await chrome.downloads.download({
      url,
      filename,
      conflictAction: 'uniquify',
      saveAs: false
    });
  } finally {
    // Chrome may report the new download after the call has returned: the window stays open briefly.
    const startedAt = fallbackStartingByTab.get(tabId);
    setTimeout(() => {
      if (fallbackStartingByTab.get(tabId) === startedAt) fallbackStartingByTab.delete(tabId);
    }, 15000);
  }

  if (typeof downloadId !== 'number') {
    return { ok: false, error: 'chrome.downloads.download başarısız oldu.' };
  }

  const record = {
    downloadId,
    tabId,
    triggerToken,
    plannedStem: '',
    rawServerFilename: '',
    finalRelPath: filename,
    bytesReceived: 0,
    boundAt: Date.now(),
    saveDialogWarned: false,
    isOrphanCleanup: false,
    rejectedAsSessionError: false
  };
  activeDownloadsById.set(downloadId, record);
  ensureProgressMonitorRunning();

  sendDownloadEventToTab(tabId, {
    triggerToken,
    stage: 'created',
    downloadId
  });

  return { ok: true, downloadId };
}

/**
 * Originals waiting for their merged PDF (held-originals.js) whose tab (the UYAP tab or the merge
 * page) was closed are written into their folder by the writer document. When that cannot be done
 * now (no permission), they stay; the popup offers to write them.
 */
async function flushHeldOriginals(filter) {
  await ensureWriterDocument();
  return chrome.runtime.sendMessage({ target: 'katip-writer', action: 'heldFlush', filter });
}

/** Start of this browser session: originals kept before it belong to no open tab any more. */
async function browserSessionStart() {
  const got = await chrome.storage.session.get('katip_tarayici_acilis').catch(() => ({}));
  if (got && Number(got.katip_tarayici_acilis) > 0) return Number(got.katip_tarayici_acilis);
  const now = Date.now();
  await chrome.storage.session.set({ katip_tarayici_acilis: now }).catch(() => {});
  return now;
}
browserSessionStart().catch(() => {});

// Tabs (UYAP tabs, merge pages) that have originals waiting: kept in the session memory, as this
// worker may be stopped in between.
const HELD_TABS_KEY = 'katip_ozgun_sekmeler';
async function heldOwnerTabs() {
  const got = await chrome.storage.session.get(HELD_TABS_KEY).catch(() => ({}));
  return new Set(Array.isArray(got && got[HELD_TABS_KEY]) ? got[HELD_TABS_KEY] : []);
}
let heldTabsChain = Promise.resolve();
function setHeldOwnerTab(tabId, on) {
  const job = heldTabsChain.then(async () => {
    const set = await heldOwnerTabs();
    if (on === set.has(tabId)) return;
    if (on) set.add(tabId);
    else set.delete(tabId);
    await chrome.storage.session.set({ [HELD_TABS_KEY]: [...set] }).catch(() => {});
  });
  heldTabsChain = job.catch(() => {});
  return job;
}

/*
 * Originals that belong to no open tab (the browser was closed before their merged PDF was made,
 * or writing them failed): written into their folder where its permission still holds; the others
 * are shown on the toolbar icon ("!") until they are written from the popup.
 */
function setHeldBadge(count) {
  setBadgePart('held', Math.max(0, Number(count) || 0)).catch(() => {});
}

/*
 * The toolbar badge of every tab that shows no badge of its own, from three parts kept for this
 * browser session (each written by its own part of the worker): originals not written to their
 * folder (“!”, data that may be lost), reminders whose time has come (their number), and the watch
 * (due cases, else new documents). The first that has something is shown; the title of the button
 * names them all.
 */
const BADGE_KEY = 'katip_rozet_parcalari';
const HELD_COLOR = '#b91c1c';
const REMINDER_COLOR = '#7c3aed';
let badgeChain = Promise.resolve();

function setBadgePart(name, value) {
  const job = badgeChain.then(async () => {
    const got = await chrome.storage.session.get(BADGE_KEY).catch(() => ({}));
    const parts = { ...((got && got[BADGE_KEY]) || {}), [name]: value };
    await chrome.storage.session.set({ [BADGE_KEY]: parts }).catch(() => {});
    drawBadge(parts);
  });
  badgeChain = job.catch(() => {});
  return job;
}

function drawBadge(parts) {
  const held = Number(parts.held) || 0;
  const due = Number(parts.reminders) || 0;
  const watch = parts.watch && parts.watch.text ? parts.watch : null;
  const lines = [];
  if (held) lines.push(`Klasöre yazılmamış ${held} özgün dosya bekliyor; yazmak için eklenti penceresini açın.`);
  if (due) lines.push(`${due} hatırlatmanın zamanı geldi.`);
  if (watch && watch.title) lines.push(watch.title);
  if (held) updateExtensionBadge(null, '!', HELD_COLOR);
  else if (due) updateExtensionBadge(null, String(Math.min(due, 99)), REMINDER_COLOR);
  else if (watch) updateExtensionBadge(null, watch.text, watch.color);
  else updateExtensionBadge(null, '');
  chrome.action.setTitle({ title: lines.length ? lines.join('\n') : chrome.i18n.getMessage('actionTitle') || '' }).catch(() => {});
}

async function settleOrphanHeld({ write }) {
  const held = globalThis.UyapDownloader.heldOriginals;
  if (!held) return;
  const metas = await held.list().catch(() => []);
  const since = await browserSessionStart();
  const orphan = [];
  for (const m of metas) {
    const alive = Number.isInteger(m.owner) && m.at >= since && (await chrome.tabs.get(m.owner).then(() => true, () => false));
    if (!alive) orphan.push(m);
  }
  let left = orphan.length;
  if (left && write) {
    const r = await flushHeldOriginals({ ids: orphan.map((m) => m.id) }).catch(() => null);
    if (r && r.ok !== false) left = Array.isArray(r.failed) ? r.failed.length : 0;
  }
  setHeldBadge(left);
}

chrome.runtime.onStartup.addListener(() => {
  settleOrphanHeld({ write: true }).catch(() => {});
});
// Copies of documents a merge that was cut off left in the profile
for (const event of [chrome.runtime.onStartup, chrome.runtime.onInstalled]) {
  event.addListener(() => {
    folderStore.clearMergeLeftovers().catch(() => {});
  });
}

chrome.tabs.onRemoved.addListener((tabId) => {
  heldOwnerTabs()
    .then(async (set) => {
      if (!set.has(tabId)) return;
      await setHeldOwnerTab(tabId, false);
      await flushHeldOriginals({ owner: tabId }).catch(() => null);
      await settleOrphanHeld({ write: false });
    })
    .catch(() => {});
  clearRefreshRecord(tabId);
  tabClosed(tabId);
  // The closing page still hands over its last lines.
  setTimeout(() => {
    sessionLog.casesOfTab(chrome.storage.session, tabId)
      .then((titles) => Promise.all(titles.map((title) => saveCaseLog({ title }))))
      .catch(() => {});
  }, 1000);
  pendingByTab.delete(tabId);
  recentlyExpiredByTab.delete(tabId);
  tabBridgeNonces.delete(tabId);
  contentPortsByTab.delete(tabId);
});

/** The works of a UYAP tab that is closed: a case being opened there for a sync, a hiding work end; the rest is told in its own record. */
function tabClosed(tabId) {
  syncOpenStep('fail', tabId, 'UYAP sekmesi kapandı.').catch(() => {});
  readHideJob().then((job) => (job && job.state === 'running' && job.tabId === tabId ? hideJobStep('fail', tabId, { error: 'UYAP sekmesi kapandı.' }, job.at) : null)).catch(() => {});
  updateQueue({ type: 'tabClosed', tabId }).catch(() => {});
  updateWatch({ type: 'tabClosed', tabId }).catch(() => {});
  updateWork({ type: 'left', tabId, closed: true }).catch(() => {});
}

// Chrome gives a tab it has discarded to save memory a new id (the tab keeps its place in the window):
// the queue and the watch follow it, or they would take the tab for closed.
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  updateQueue({ type: 'retab', from: removedTabId, to: addedTabId }).catch(() => {});
  updateWatch({ type: 'retab', from: removedTabId, to: addedTabId }).catch(() => {});
  retabHideJob(removedTabId, addedTabId).then((r) => (r.ok ? goOnHiding(addedTabId) : null)).catch(() => {});
  retabSyncOpen(removedTabId, addedTabId).catch(() => {});
  retabRefreshRecord(removedTabId, addedTabId).catch(() => {});
  updateWork({ type: 'retab', from: removedTabId, to: addedTabId }).catch(() => {});
});

// Answered before the agreement was accepted: whether it was (the pages' gate), the agreement page's
// look for a new version (which itself waits for the acceptance), and the popup's question about the
// tab (which tells that the agreement is needed).
const AGREEMENT_FREE_MESSAGES = new Set([
  MSG.AGREEMENT_STATE,
  MSG.UPDATE_STATE,
  MSG.UPDATE_PREF,
  MSG.UPDATE_CHECK,
  MSG.ENSURE_CONTENT_READY
]);

const BACKGROUND_MESSAGE_TYPES = new Set([
  MSG.AGREEMENT_STATE,
  MSG.PORTAL_OPEN_PAGE,
  MSG.PORTAL_COUNTS,
  MSG.UPDATE_STATE,
  MSG.UPDATE_PREF,
  MSG.UPDATE_CHECK,
  MSG.ENSURE_CONTENT_READY,
  MSG.PREPARE_MAIN_BRIDGE,
  MSG.REGISTER_PENDING_DOWNLOAD,
  MSG.CANCEL_PENDING_DOWNLOAD,
  MSG.TRIGGER_FALLBACK_DOWNLOAD,
  MSG.QUERY_COMPLETED_HASHES,
  MSG.MARK_HASH_COMPLETED,
  MSG.MARK_HASHES_BULK_COMPLETED,
  MSG.SAVE_SESSION_CHECKPOINT,
  MSG.GET_SESSION_CHECKPOINT,
  MSG.CLEAR_SESSION_CHECKPOINT,
  MSG.SET_BADGE_STATE,
  MSG.CLEAR_CASE_HISTORY,
  MSG.ENSURE_WRITER,
  MSG.WRITER_STATUS,
  MSG.FOLDERS_RENEWED,
  MSG.RUN_POSTPROCESS,
  MSG.SAVE_GENERATED_DOWNLOAD,
  MSG.SAVE_HEARINGS_FILE,
  MSG.HEARINGS_KEPT,
  MSG.SAVE_CASE_LIST_FILE,
  MSG.SAVE_REFRESH_RECORD,
  MSG.TAKE_REFRESH_RECORD,
  MSG.CLEAR_REFRESH_RECORD,
  MSG.GET_KNOWN_DOCS,
  MSG.GET_KNOWN_TIMES,
  MSG.SAVE_KNOWN_DOCS,
  MSG.OPEN_MERGE_PAGE,
  MSG.FLUSH_HELD,
  MSG.GET_QUEUE,
  MSG.QUEUE_ACTION,
  MSG.QUEUE_RELOAD,
  MSG.GET_WATCH,
  MSG.WATCH_ACTION,
  MSG.WATCH_REMIND,
  MSG.WATCH_PORTAL,
  MSG.WATCH_CHECK_NOW,
  MSG.WATCH_DOWNLOAD_NEW,
  MSG.WATCH_DONE,
  MSG.SESSION_ENDED_NOTICE,
  MSG.CASE_LIST_ACTION,
  MSG.APPEND_LOG,
  MSG.LOG_READ,
  MSG.SAVE_CASE_LOG,
  MSG.NAMING_DECISION,
  MSG.CASE_DOWNLOADED,
  MSG.CASE_RECORD_GET,
  MSG.CASES_LIST,
  MSG.CASES_REMOVE,
  MSG.NOTES_LIST,
  MSG.NOTES_COUNT,
  MSG.NOTES_CASES,
  MSG.NOTE_SAVE,
  MSG.NOTE_DELETE,
  MSG.REMINDERS_LIST,
  MSG.REMINDERS_COUNT,
  MSG.REMINDER_SAVE,
  MSG.REMINDER_ACT,
  MSG.REMINDER_DELETE,
  MSG.REMINDERS_LOG,
  MSG.REMINDER_LOG_FILE,
  MSG.REMINDERS_LOG_CLEAR,
  MSG.BACKUP_SUMMARY,
  MSG.BACKUP_CREATE,
  MSG.BACKUP_SAVED,
  MSG.BACKUP_PREVIEW,
  MSG.BACKUP_RESTORE,
  MSG.BACKUP_AUTO_SET,
  MSG.BACKUP_AUTO_NOW,
  MSG.OPEN_INDEX_PAGE,
  MSG.CASE_OPEN_FOR_SYNC,
  MSG.SYNC_OPEN_STEP,
  MSG.WATCH_GONE,
  MSG.WATCH_REMOVED_SEEN,
  MSG.HIDE_JOB_START,
  MSG.HIDE_JOB_GET,
  MSG.HIDE_JOB_CONSENT,
  MSG.HIDE_JOB_STEP,
  MSG.PORTAL_BUSY,
  MSG.WORK_ASK,
  MSG.WORK_TURN,
  MSG.WORK_STEP,
  MSG.WORK_TICKET,
  MSG.WORK_RELEASE,
  MSG.WORK_YIELD,
  MSG.WORK_GET,
  MSG.WORK_NOTE,
  MSG.WORK_DISMISS,
  MSG.WORK_CANCEL,
  MSG.ACTIVITY_EVENT,
  MSG.ACTIVITY_INFO,
  MSG.ACTIVITY_SET,
  MSG.ACTIVITY_UNLOCK,
  MSG.ACTIVITY_RECORDS,
  MSG.ACTIVITY_KEYRING,
  MSG.ACTIVITY_VERIFY,
  MSG.ACTIVITY_MOVE,
  MSG.ACTIVITY_FOLDER,
  MSG.PASSWORD_STATE,
  MSG.PASSWORD_SET,
  MSG.PASSWORD_CHANGE,
  MSG.PASSWORD_FORGOT,
  MSG.PASSWORD_CHECK,
  MSG.RESET_INFO,
  MSG.RESET_ALL,
  MSG.DIAGNOSTICS
]);

/*
 * The queue of cases (shared/case-queue.js): its record is kept in the session memory and changed
 * only here, one action after another, so the UYAP tab, the queue page and the merge page never
 * overwrite each other's changes.
 */
const { QUEUE_KEY, isValidQueue, isActive: isQueueActive, isFinal: isCaseFinal, applyAction: applyQueueAction } = globalThis.UyapDownloader.caseQueue;
let queueChain = Promise.resolve();

async function readQueue() {
  const stored = await chrome.storage.session.get(QUEUE_KEY).catch(() => ({}));
  const queue = stored ? stored[QUEUE_KEY] : null;
  return isValidQueue(queue) ? queue : null;
}

/**
 * Originals of an interrupted case wait while its queue will come back to it. When the queue ends
 * or is stopped, or the case is taken out of it, they are written into the folder.
 */
function releaseQueueHeld(before, after, action) {
  if (!isQueueActive(before) || !Number.isInteger(before.tabId)) return;
  let filter = null;
  if (!isQueueActive(after)) filter = { owner: before.tabId };
  else if (['skip', 'drop', 'hidden'].includes(action.type)) filter = { owner: before.tabId, queueCases: action.type === 'drop' ? action.hs : [action.h] };
  if (!filter) return;
  heldOwnerTabs()
    .then((set) => (set.has(before.tabId) ? flushHeldOriginals(filter) : null))
    .catch(() => {});
}

/*
 * The log of the works (shared/session-log.js), kept sealed in the extension's database: lines are added
 * one batch after another. The open pages notice new lines by their number, in the session memory.
 */
const sessionLog = globalThis.UyapDownloader.sessionLog;
const workLog = sessionLog.createLog({ store: personalStore, secure: packedSeal });
let logChain = Promise.resolve();
function changeLog(change) {
  const job = logChain.then(change);
  logChain = job.catch(() => {});
  return job;
}
function appendLog(entries) {
  return changeLog(async () => {
    // (After a reset nothing is kept until the agreement is accepted again)
    if (!(await agreementAccepted())) return null;
    const meta = await workLog.append(entries);
    await chrome.storage.session.set({ [sessionLog.LOG_KEY]: { total: meta.total } }).catch(() => {});
    return meta;
  });
}
/** Lines of the log, after those on their way (from: the number of the first one). */
async function readLog(from = 0, opts = {}) {
  await logChain;
  return workLog.read(from, opts);
}
// What has grown too old while nothing was written goes when this worker starts
changeLog(() => workLog.expire()).catch(() => {});

/**
 * The log as the pages ask for it: the last lines before one (before), those after one (from), of one case
 * (c) or all; with cases, the cases in it and the number of their lines.
 */
const LOG_PAGE = 20000;
async function answerLog(m) {
  await changeLog(() => workLog.expire()).catch(() => {});
  const limit = Math.min(LOG_PAGE, Math.max(0, Number.isInteger(m.limit) ? m.limit : 1000));
  const c = typeof m.c === 'string' ? m.c : '';
  const res = Number.isInteger(m.from)
    ? await workLog.read(m.from, { limit: limit || 1, c })
    : limit ? await workLog.readBack({ limit, c, ...(Number.isInteger(m.before) ? { before: m.before } : {}) }) : { lines: [], ...(await workLog.readMeta()) };
  return { ok: true, ...res, ...(m.cases === true ? await workLog.cases().then((x) => ({ cases: x.cases, count: x.total })) : {}) };
}

/** New lines of a case's log are written into its folder (after those already on their way). */
let caseLogChain = Promise.resolve();
function saveCaseLog(target) {
  const job = caseLogChain.then(async () => {
    await logChain;
    // (Lines of earlier browser sessions, kept as well now, are never told as this run's)
    const floor = await browserSessionStart();
    return sessionLog.saveCase(workLog, chrome.storage.session, { ...target, floor }, async (file) => {
      await ensureWriterDocument();
      return chrome.runtime.sendMessage({ target: 'katip-writer', action: 'appendLog', file });
    });
  });
  caseLogChain = job.catch(() => {});
  return job;
}

function updateQueue(action) {
  const job = queueChain.then(async () => {
    const queue = await readQueue();
    const next = applyQueueAction(queue, action, Date.now());
    if (next === null) return { ok: false, queue };
    if (next === undefined) {
      await chrome.storage.session.remove(QUEUE_KEY);
      releaseQueueHeld(queue, null, action);
      return { ok: true, queue: null };
    }
    await chrome.storage.session.set({ [QUEUE_KEY]: next });
    releaseQueueHeld(queue, next, action);
    // Stopped from the tab or from the queue page: written into the log here, once.
    if (action.type === 'stop' && isQueueActive(queue)) {
      const { waiting } = globalThis.UyapDownloader.caseQueue.summaryOf(next);
      appendLog([{ ts: Date.now(), level: 'warn', text: `Dava kuyruğu durduruldu${waiting ? `; ${waiting} dava bekliyor` : ''}.`, tab: next.tabId }]).catch(() => {});
    }
    return { ok: true, queue: next };
  });
  queueChain = job.catch(() => {});
  return job;
}

/*
 * Watching cases for new documents (shared/case-watch.js). The list of watched cases is kept
 * on this computer (chrome.storage.local), the check under way in the session memory; both are
 * changed only here, one action after another, so that the UYAP tab and the extension's pages never
 * overwrite each other's changes. There is no timer: a check is never started by itself. Due cases
 * are recalled when the browser starts and when the user asks for it (badge, question in the popup,
 * desktop notification when chosen); a UYAP tab asks the user at the start of a UYAP session.
 */
const caseWatch = globalThis.UyapDownloader.caseWatch;
let watchChain = Promise.resolve();
const WATCH_DUE_COLOR = '#d97706';
const WATCH_NEW_COLOR = '#0284c7';
const WATCH_NOTE_ID = 'katip-takip';
const WATCH_PAGE = 'src/watch/watch.html';

/*
 * The list of watched cases is stored with its esas numbers and queries encrypted
 * (shared/secure-store.js). A list this profile's key cannot read is never written over.
 */
const secureStore = globalThis.UyapDownloader.secureStore;
const folderStore = globalThis.UyapDownloader.folderStore;
const downloadedCases = globalThis.UyapDownloader.downloadedCases;
const UNREADABLE_TEXT = 'Şifreli kayıt bu Chrome profilinin anahtarıyla okunamadı; kayıt değiştirilmedi.';
let watchUnreadable = false;

async function loadWatchList() {
  // A reading that failed is no empty list: nothing is written over it (saveWatchList)
  const loc = await chrome.storage.local.get(caseWatch.LIST_KEY).catch(() => null);
  if (!loc) {
    watchUnreadable = true;
    return null;
  }
  const stored = loc[caseWatch.LIST_KEY];
  if (!stored) {
    watchUnreadable = false;
    return null;
  }
  try {
    const list = await secureStore.unpackWatchList(stored);
    watchUnreadable = false;
    return list;
  } catch {
    watchUnreadable = true;
    return null;
  }
}

async function saveWatchList(list) {
  if (watchUnreadable) throw new Error(UNREADABLE_TEXT);
  if (!list) return chrome.storage.local.remove(caseWatch.LIST_KEY);
  return chrome.storage.local.set({ [caseWatch.LIST_KEY]: await secureStore.packWatchList(list) });
}

async function readWatchState() {
  const [list, ses] = await Promise.all([
    loadWatchList(),
    chrome.storage.session.get(caseWatch.RUN_KEY).catch(() => ({}))
  ]);
  const run = ses ? ses[caseWatch.RUN_KEY] : null;
  return {
    list: caseWatch.isValidWatch(list) ? list : null,
    run: caseWatch.currentRun(run, Date.now())
  };
}

/*
 * The rows of the list of cases: worked with in the session memory (the pages follow them there), kept on
 * the disk sealed. When this worker starts and the session has none — the browser was opened — the kept ones
 * are put there, in the watch's chain, before anything else reads or changes them.
 */
let caseRowsTaken = null;
/** Once: a reading that failed is tried again by the next one that asks. Nobody else puts the kept rows there. */
function takeKeptCaseRows() {
  if (!caseRowsTaken) {
    caseRowsTaken = (async () => {
      const key = caseWatch.CASE_ROWS_KEY;
      if ((await chrome.storage.session.get(key))[key]) return;
      const kept = await readLastReading(LAST_READING.CASE_ROWS);
      if (kept && kept.byType && typeof kept.byType === 'object') await chrome.storage.session.set({ [key]: { byType: kept.byType, titles: kept.titles || {} } });
    })();
    caseRowsTaken.catch(() => { caseRowsTaken = null; });
  }
  return caseRowsTaken;
}
watchChain = watchChain.then(takeKeptCaseRows).catch(() => {});

/**
 * The rows kept from now on. The disk first: a case taken out must not come back when the browser is opened.
 * Not while what the disk has could not be read: it would be written over with less (throws).
 */
async function saveCaseRows(rows, list) {
  await takeKeptCaseRows();
  await insist(() => writeLastReading(LAST_READING.CASE_ROWS, caseWatch.keptRowsOf(rows, list)))
    .catch((err) => watchLog('warn', `Dava listesinin satırları diske yazılamadı (${(err && err.message) || err}); bir sonraki değişiklikte yeniden yazılır.`));
  await chrome.storage.session.set({ [caseWatch.CASE_ROWS_KEY]: rows });
}

async function forgetCaseRows() {
  await folderStore.personalDelete(LAST_READING.CASE_ROWS);
  await chrome.storage.session.remove(caseWatch.CASE_ROWS_KEY);
}

/** The list of cases: its record (hashes, counts, choices) and the rows as last read. */
async function readCaseListState() {
  await takeKeptCaseRows().catch(() => {});
  const [loc, ses] = await Promise.all([
    readKept(caseWatch.CASE_LIST_KEY).catch(() => ({})),
    chrome.storage.session.get(caseWatch.CASE_ROWS_KEY).catch(() => ({}))
  ]);
  const index = loc ? loc[caseWatch.CASE_LIST_KEY] : null;
  const rows = ses ? ses[caseWatch.CASE_ROWS_KEY] : null;
  return {
    index: caseWatch.isValidCaseList(index) ? index : null,
    rows: rows && typeof rows === 'object' && rows.byType ? rows : { byType: {}, titles: {} }
  };
}

/** A row's case as the portal titles it (case-list.js caseTitleFromRow): “<no> - <court> - <type>”; Danıştay “<daire> <no>”. */
const rowTitle = (r, key) => (key === 'danistay' ? [r.court, r.no].filter(Boolean).join(' ') : [r.no, r.court, r.type].filter(Boolean).join(' - '));

/** The digest of a case by its title, as every part of the extension makes it. */
async function caseHashOf(title) {
  const sig = globalThis.UyapDownloader;
  return sig.sha256Hex(sig.buildCaseSignature(title));
}

/** title when it is the title of the case h (a name is never put on another case), else ''. */
async function titleIfOf(h, title) {
  const t = caseWatch.cleanTitle(title);
  return t && typeof h === 'string' && (await caseHashOf(t)) === h ? t : '';
}

/**
 * The titles this browser knows of the given cases, each checked against its digest: the rows of the
 * list of cases as last read, the downloaded cases, the titles in the log.
 */
async function knownTitlesOf(hs) {
  const want = new Set(hs);
  const out = new Map();
  const offer = async (h, title) => {
    if (!want.has(h) || out.has(h)) return;
    const t = await titleIfOf(h, title);
    if (t) out.set(h, t);
  };
  const watched = await loadWatchList().catch(() => null);
  if (watched && Array.isArray(watched.cases)) for (const c of watched.cases) if (c && caseWatch.hasTitle(c)) await offer(c.h, c.title);
  const { rows } = await readCaseListState();
  for (const [h, t] of Object.entries(rows.titles || {})) await offer(h, t);
  const { rec } = await readCasesRecord().catch(() => ({ rec: null }));
  if (rec && rec.cases) for (const [h, c] of Object.entries(rec.cases)) await offer(h, c && c.title);
  if (out.size < want.size) {
    const log = await workLog.cases().catch(() => null);
    for (const { c: title } of (log && log.cases) || []) {
      if (out.size >= want.size) break;
      const t = caseWatch.cleanTitle(title);
      if (t) {
        const h = await caseHashOf(t);
        if (want.has(h) && !out.has(h)) out.set(h, t);
      }
    }
  }
  return out;
}

/**
 * Watched cases of an earlier build have no title (only the yargı türü and the esas no): the titles
 * this browser knows of them are put in. Runs inside the watch's chain (state: readWatchState()).
 */
async function fillWatchTitles(state) {
  if (watchUnreadable || !state || !state.list) return state;
  const missing = state.list.cases.filter((c) => !caseWatch.hasTitle(c)).map((c) => c.h);
  if (!missing.length) return state;
  const known = await knownTitlesOf(missing);
  if (!known.size) return state;
  const next = caseWatch.applyAction(state, { type: 'titles', items: [...known].map(([h, title]) => ({ h, title })) }, Date.now());
  if (!next || !next.list || next.list === state.list) return state;
  await saveWatchList(next.list);
  return { ...state, list: next.list };
}

/** fillWatchTitles in the watch's chain; the same missing titles are looked for at most every 20 s (pages ask often). */
let lastTitleLook = { sig: '', at: 0 };
function completeWatchTitles({ force = false } = {}) {
  const job = watchChain.then(async () => {
    const state = await readWatchState();
    const sig = state.list ? state.list.cases.filter((c) => !caseWatch.hasTitle(c)).map((c) => c.h).join(',') : '';
    if (!sig) return state;
    if (!force && sig === lastTitleLook.sig && Date.now() - lastTitleLook.at < 20000) return state;
    lastTitleLook = { sig, at: Date.now() };
    return fillWatchTitles(state);
  });
  watchChain = job.catch(() => {});
  return job;
}

/**
 * Cases bound to notes and reminders ({ h, title }): a name that is not the case's own title (one
 * with missing parts, given while the title was not known) is replaced by the title this browser
 * knows of the case; otherwise it stays as it is (never a name made up).
 */
async function withKnownCaseTitles(cases) {
  const list = Array.isArray(cases) ? cases : [];
  const loose = [];
  for (const c of list) if (c && typeof c.h === 'string' && !(await titleIfOf(c.h, c.title))) loose.push(c.h);
  if (!loose.length) return list;
  const known = await knownTitlesOf(loose);
  return list.map((c) => (c && known.has(c.h) ? { ...c, title: known.get(c.h) } : c));
}

/** The titles an action brings (cases taken in, a case checked) are kept only when they are the cases' own. */
async function checkActionTitles(action) {
  if (action.type === 'add' && Array.isArray(action.cases)) {
    action.cases = await Promise.all(action.cases.map(async (c) => (c && typeof c === 'object' ? { ...c, title: await titleIfOf(c.h, c.title) } : c)));
  } else if (action.type === 'caseEnd' || action.type === 'result') {
    action.title = await titleIfOf(action.h, action.title);
  } else if (action.type === 'titles') {
    action.items = (await Promise.all((Array.isArray(action.items) ? action.items : []).slice(0, 5000)
      .map(async (it) => ({ h: it && it.h, title: await titleIfOf(it && it.h, it && it.title) })))).filter((it) => it.title);
  }
  return action;
}

/** The rows of this session the pages are given: those the list's choice keeps (all / open / closed). */
function keptRows(cl) {
  const keep = cl.index ? caseWatch.cleanKeep(cl.index.keep) : 'all';
  if (keep === 'all') return cl.rows;
  const byType = Object.fromEntries(Object.entries(cl.rows.byType || {}).map(([k, t]) => [k, { ...t, rows: (t.rows || []).filter((r) => (keep === 'closed') === Boolean(r.closed)) }]));
  return { ...cl.rows, byType };
}

/**
 * An action on the list of cases. From the UYAP tab running a check: rows { key, rows, more, listed }
 * (kept sealed, the last reading only), finish { keys } (the reading is compared with the last one; the
 * statuses of watched cases go into the watch). From the extension's pages: choices, skip, seen,
 * clear, forgetRows. Gives { ok, diff (with titles), summary }.
 */
function updateCaseList(action, from = null) {
  const job = watchChain.then(async () => {
    const a = action || {};
    const now = Date.now();
    // What is kept is read first, or nothing is changed: an empty list would take its place
    if (['rows', 'finish', 'seen'].includes(a.type)) await insist(takeKeptCaseRows);
    const { index, rows } = await readCaseListState();
    if (a.type === 'rows') {
      const key = String(a.key || '');
      if (!/^(\d{1,4}|danistay)$/.test(key) || !Array.isArray(a.rows)) return { ok: false, error: 'Geçersiz istek.' };
      // Danıştay: every row has the query of its dairesi
      const ownQuery = (q) => (key === 'danistay' && q && typeof q === 'object' && q.menu === 'danistay' && q.fields && caseWatch.typeKeyOf(q) === key ? q : null);
      const clean = a.rows.filter((r) => r && typeof r.h === 'string').slice(0, caseWatch.MAX_LIST_HASHES).map((r) => ({
        h: r.h, court: String(r.court || ''), no: String(r.no || ''), type: String(r.type || ''), opened: String(r.opened || ''),
        status: caseWatch.cleanState(r.status), role: String(r.role || '').slice(0, 200), closed: Boolean(r.closed),
        ...(ownQuery(r.query) ? { query: r.query } : {})
      }));
      const titles = { ...(rows.titles || {}) };
      for (const r of clean) titles[r.h] = rowTitle(r, key);
      // The query that lists the kind (Dosya Sorgulama, every court): a case taken into the watch from the list is found by it.
      const query = a.query && typeof a.query === 'object' && a.query.menu === 'dosya' && a.query.fields && caseWatch.typeKeyOf(a.query) === key ? a.query : null;
      const next = { ...rows, titles, byType: { ...rows.byType, [key]: { rows: clean, more: Boolean(a.more), listed: Number(a.listed) || clean.length, at: now, query } } };
      if (next.out) next.out = next.out.filter((h) => !clean.some((r) => r.h === h));
      await saveCaseRows(next, index);
      return { ok: true };
    }
    if (a.type === 'finish') {
      const keys = (Array.isArray(a.keys) ? a.keys : []).map(String).filter((k) => rows.byType[k]);
      const byType = Object.fromEntries(keys.map((k) => [k, { rows: rows.byType[k].rows, more: rows.byType[k].more }]));
      const prefs = await readWatchPrefs();
      const step = keys.length ? caseWatch.applyCaseListAction(index, { type: 'merge', byType, scope: prefs.newCases }, now) : null;
      if (step && step.list) await writeKept({ [caseWatch.CASE_LIST_KEY]: step.list });
      // The statuses of the watched cases, as the list shows them now (and the titles of watched
      // cases of an earlier build, which the list names)
      let state = await fillWatchTitles(await readWatchState());
      const items = [];
      for (const k of keys) for (const r of rows.byType[k].rows) if (caseWatch.findCase(state.list, r.h)) items.push({ h: r.h, state: r.status });
      let watch = state.list;
      const changed = [];
      // A watched case its kind's full reading no longer lists is taken out of the watch, told by name.
      const full = Object.fromEntries(keys.filter((k) => !rows.byType[k].more).map((k) => [k, rows.byType[k].rows.map((r) => r.h)]));
      const removed = [];
      const goneHs = state.list ? caseWatch.goneWatched(state.list, full) : [];
      if (goneHs.length) {
        for (const h of goneHs) {
          const c = caseWatch.findCase(state.list, h);
          removed.push({ h, title: (c && caseWatch.cleanTitle(c.title)) || rows.titles[h] || '', no: c && c.esas ? `${c.esas.yil}/${c.esas.sira}` : '', kind: caseWatch.kindOf(state.list, c) });
        }
        // The check under way (this reading is part of it) loses them as well.
        const next = caseWatch.applyAction(state, { type: 'drop', hs: goneHs }, now);
        if (next) {
          await saveWatchList(next.list || null);
          if (next.run) await chrome.storage.session.set({ [caseWatch.RUN_KEY]: next.run });
          else await chrome.storage.session.remove(caseWatch.RUN_KEY);
          watch = next.list || null;
          state = { list: watch, run: next.run || null };
        }
        // Kept among the notes of cases taken out of the watch (the UYAP tab writes the log lines).
        await addRemovedNotes(removed.map((x) => ({ ...x, why: 'list' })), null, { log: false });
        // Marked among the changes of the list, where the watch page shows them by name.
        if (step && step.list) {
          const out = new Set(goneHs);
          step.list.changes.gone = step.list.changes.gone.map((x) => (out.has(x.h) ? { ...x, unwatched: true } : x));
          await writeKept({ [caseWatch.CASE_LIST_KEY]: step.list });
        }
      }
      if (items.length && watch) {
        const next = caseWatch.applyAction(state, { type: 'states', items: items.filter((it) => caseWatch.findCase(watch, it.h)) }, now);
        if (next && next.list && next.list !== state.list) {
          await saveWatchList(next.list);
          watch = next.list;
        }
        for (const it of items) {
          const before = caseWatch.findCase(state.list, it.h);
          const after = caseWatch.findCase(watch, it.h);
          if (before && after && before.state && before.state !== after.state) changed.push({ h: it.h, title: caseWatch.caseNameOf(watch, after), from: before.state, to: after.state });
        }
      }
      // Names: the rows of this session, else the titles this browser knows (watch, downloaded cases)
      const unnamed = step && step.diff ? [...step.diff.fresh, ...step.diff.closed, ...step.diff.gone].map((x) => x.h).filter((h) => !rows.titles[h]) : [];
      const known = unnamed.length ? await knownTitlesOf(unnamed).catch(() => new Map()) : new Map();
      // The names of the cases gone from the list stay as long as the user has not seen that they went
      if (step) await saveCaseRows(rows, step.list);
      const name = (x) => ({ ...x, title: rows.titles[x.h] || known.get(x.h) || '' });
      const diff = step && step.diff ? { fresh: step.diff.fresh.map(name), closed: step.diff.closed.map(name), gone: step.diff.gone.map(name), baseline: step.diff.baseline } : null;
      refreshWatchBadge(watch).catch(() => {});
      return { ok: true, diff, changed, removed, summary: caseWatch.caseListSummary(step ? step.list : index), watch };
    }
    if (from !== null && from !== undefined && a.type !== 'skip') return { ok: false, error: 'Geçersiz istek.' };
    if (!['choices', 'skip', 'seen', 'clear', 'forgetRows'].includes(a.type)) return { ok: false, error: 'Geçersiz istek.' };
    // The kept rows deleted by the user; the counts and digests that tell new cases, and the choices, stay
    if (a.type === 'forgetRows') {
      await forgetCaseRows();
      return { ok: true, summary: caseWatch.caseListSummary(index) };
    }
    const step = caseWatch.applyCaseListAction(index, a, now);
    if (!step) return { ok: false, error: 'Değişiklik yapılmadı.' };
    if (step.list) await writeKept({ [caseWatch.CASE_LIST_KEY]: step.list });
    else {
      await chrome.storage.local.remove(caseWatch.CASE_LIST_KEY);
      await forgetCaseRows();
    }
    if (a.type === 'seen') await saveCaseRows(rows, step.list);
    refreshWatchBadge().catch(() => {});
    return { ok: true, summary: caseWatch.caseListSummary(step.list) };
  });
  watchChain = job.catch(() => {});
  return job;
}

async function readWatchPrefs() {
  const got = await chrome.storage.local.get(STORAGE_KEYS.WATCH_PREFS).catch(() => ({}));
  return caseWatch.cleanPrefs(got && got[STORAGE_KEYS.WATCH_PREFS]);
}

function watchLog(level, text, tabId) {
  appendLog([{ ts: Date.now(), level, text, tab: Number.isInteger(tabId) ? tabId : null }]).catch(() => {});
}

/**
 * The toolbar badge of the watch, for every tab that shows no badge of its own: the number of due
 * cases (when the reminder is on), else the new documents found.
 */
async function refreshWatchBadge(list) {
  if (!(await agreementAccepted())) return setBadgePart('watch', null);
  const prefs = await readWatchPrefs();
  const w = list === undefined ? (await readWatchState()).list : list;
  const sum = caseWatch.summaryOf(w, Date.now());
  const { index } = await readCaseListState();
  const due = sum.due + (caseWatch.isCaseListDue(index, Date.now()) ? 1 : 0);
  let part = null;
  if (prefs.remind && due > 0) part = { text: String(Math.min(due, 99)), color: WATCH_DUE_COLOR, title: `Takip süresi dolan ${due} dava var.` };
  else if (sum.newDocs > 0) part = { text: `+${Math.min(sum.newDocs, 99)}`, color: WATCH_NEW_COLOR, title: `Takip edilen davalarda ${sum.newDocs} yeni evrak bulundu.` };
  await setBadgePart('watch', part);
  await scheduleWatchAlarm(w, index);
}

/*
 * The time of day of the watch: one alarm, set for the next moment a watched case or the list
 * of cases falls due. When it rings the badge, the popup's question and (when chosen) a desktop
 * notification tell it, and a logged-in UYAP tab asks once. A check is never started by it.
 */
const WATCH_ALARM = 'katip-takip-saati';

async function scheduleWatchAlarm(list, index) {
  if (!chrome.alarms) return;
  const next = caseWatch.nextDueAt(list, index, Date.now());
  const have = await chrome.alarms.get(WATCH_ALARM).catch(() => null);
  if (!next) {
    if (have) await chrome.alarms.clear(WATCH_ALARM).catch(() => {});
    return;
  }
  if (have && have.scheduledTime === next) return;
  await chrome.alarms.create(WATCH_ALARM, { when: next }).catch(() => {});
}

async function watchTimeCame(alarm) {
  if (!(await agreementAccepted())) return;
  // Rung late because the browser was closed: its start reminded already. Late because the computer slept
  // with the browser open, nothing has reminded yet.
  const time = Number(alarm.scheduledTime || 0);
  if (Date.now() - time > 2 * 60 * 1000 && (await browserSessionStart()) > time) {
    await refreshWatchBadge().catch(() => {});
    return;
  }
  await remindWatch('time').catch(() => {});
  const tab = await findPortalTab();
  if (tab) chrome.tabs.sendMessage(tab.id, { type: MSG.WATCH_TIME }).catch(() => {});
}

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === WATCH_ALARM) watchTimeCame(alarm).catch(() => {});
    if (alarm && alarm.name === REMINDER_ALARM) reminderTick().catch(() => {});
  });
}

/** Records of an earlier build get the time of day (17:30) and keep the day they were due. */
function carryOverWatchTimes() {
  const job = watchChain.then(async () => {
    if (!watchUnreadable) {
      const before = await readWatchState();
      if (!watchUnreadable) {
        const next = caseWatch.applyAction(before, { type: 'times' }, Date.now());
        if (next && next.list && next.list !== before.list) await saveWatchList(next.list);
      }
    }
    const { index } = await readCaseListState();
    const step = index ? caseWatch.applyCaseListAction(index, { type: 'times' }, Date.now()) : null;
    if (step && step.list) await writeKept({ [caseWatch.CASE_LIST_KEY]: step.list });
  });
  watchChain = job.catch(() => {});
  return job;
}

/**
 * Applies an action to the watch. from: the tab that sent it. The work of a check (caseBegin,
 * caseEnd, end, touch) is accepted only from the tab running it; a check changed from elsewhere
 * (stopped on the watch page, its cases taken out) is told to its tab.
 */
function updateWatch(action, from = null) {
  const job = watchChain.then(async () => {
    const before = await readWatchState();
    const failed = { ok: false, watch: before.list, run: before.run };
    if (['caseBegin', 'caseEnd', 'end', 'touch', 'listKeys', 'listDone', 'listEnd'].includes(action.type) && (!before.run || before.run.tabId !== from)) return failed;
    if (watchUnreadable) return { ...failed, error: UNREADABLE_TEXT };
    const next = caseWatch.applyAction(before, action, Date.now());
    if (!next) return failed;
    if (next.list !== before.list) await saveWatchList(next.list || null);
    if (next.run !== before.run) {
      if (next.run) await chrome.storage.session.set({ [caseWatch.RUN_KEY]: next.run });
      else await chrome.storage.session.remove(caseWatch.RUN_KEY);
    }
    const runTab = before.run ? before.run.tabId : null;
    if (before.run && next.run !== before.run && runTab !== from && !['tabClosed', 'retab'].includes(action.type)) {
      chrome.tabs.sendMessage(runTab, { type: MSG.WATCH_CHANGED, run: next.run }).catch(() => {});
    }
    if (action.type === 'stop' && before.run && runTab !== from) watchLog('warn', 'Takip denetimi durduruldu.', runTab);
    if (action.type === 'tabClosed' && before.run && !next.run) watchLog('warn', 'UYAP sekmesi kapandığı için takip denetimi yarıda kaldı.', runTab);
    if (next.list !== before.list) refreshWatchBadge(next.list).catch(() => {});
    return { ok: true, watch: next.list, run: next.run };
  });
  watchChain = job.catch(() => {});
  return job;
}

/*
 * The order of the works in the UYAP tabs (shared/work-order.js), kept beside the works' own records
 * and brought in line with them: whenever one of those records changes, whenever a UYAP tab tells its
 * state, and when this worker starts. One turn for all the UYAP tabs: a work asks for it (WORK_ASK) and
 * begins, or waits; the one whose turn came is begun from here (callWork). What a waiting work is to do
 * is kept beside the record, in the session memory as well, until it has begun. A download that gave way
 * is kept in the record of a page refresh (saveRefreshRecord) until its page is loaded for it again.
 */
const workOrder = globalThis.UyapDownloader.workOrder;
let workChain = Promise.resolve();
const WORK_SOURCES = {
  [QUEUE_KEY]: ['queue', (v) => workOrder.fromQueue(v), 'drop'],
  [caseWatch.RUN_KEY]: ['watch', (v) => workOrder.fromWatch(v)],
  katip_gizleme_isi: ['hide', (v) => workOrder.fromHide(v), 'drop'],
  katip_esitleme_acilisi: ['syncOpen', (v) => workOrder.fromSyncOpen(v), 'drop']
};

/**
 * One change of the record, after those before it. change(record): { next (falsy: nothing changes),
 * answer, request: { id: what that waiting work is to do }, loaded (a page load: it sees to the record of a
 * page refresh itself) }. Gives { changed, answer }.
 */
function changeWork(change) {
  const job = workChain.then(async () => {
    const got = await chrome.storage.session.get([workOrder.WORK_KEY, workOrder.REQUEST_KEY]);
    const before = got[workOrder.WORK_KEY];
    const kept = got[workOrder.REQUEST_KEY] || {};
    const { next: made, answer, request, loaded } = await change(before, kept);
    const next = (await downloadsFirst(made || before, { ...kept, ...(request || {}) })) || made;
    if (!next) return { changed: false, answer };
    const wanted = new Set(next.jobs.filter((j) => j.state === workOrder.STATE.WAITING || j.starting).map((j) => j.id));
    const requests = Object.fromEntries(Object.entries({ ...kept, ...(request || {}) }).filter(([id]) => wanted.has(id)));
    const same = !request && Object.keys(requests).length === Object.keys(kept).length;
    // Given up while its UYAP tab opened its case: the tab stops, the next work leads the page
    for (const j of workOrder.isValid(before) ? before.jobs : []) {
      const left = next.jobs.find((x) => x.id === j.id);
      if (j.tries && j.starting && !j.begun && !j.ready && !(left && left.starting)) chrome.tabs.sendMessage(j.tabId, { type: MSG.WORK_RUN, id: j.id, stop: true }).catch(() => {});
    }
    await chrome.storage.session.set({ [workOrder.WORK_KEY]: next, ...(same ? {} : { [workOrder.REQUEST_KEY]: requests }) });
    if (!loaded) await letGoOfRuns(before, next);
    // Nobody may come back to a run whose line stopped: nothing of its list stays
    for (const j of next.jobs) if (j.kept && j.held && !(workOrder.isValid(before) && before.jobs.some((x) => x.id === j.id && x.held && x.kept))) await leanRecordOf(j.tabId);
    askOnDesktop(before, next).catch(() => {});
    watchLine(next);
    callDue(next);
    askPaused(next);
    // The page asked as it was loaded only if nothing went on then
    if (workOrder.isBusy(before) && !workOrder.isBusy(next) && !next.out) offerLine(next).catch(() => {});
    return { changed: true, answer };
  });
  workChain = job.catch(() => {});
  return job;
}

/** The cases of a queue that waits in the line itself: they are in what it is to do. */
const casesAskedFor = (request) => (request && request.type === MSG.QUEUE_START && request.payload && Array.isArray(request.payload.cases) ? request.payload.cases.map((c) => c && c.h).filter(Boolean) : []);

/** A waiting work that is to begin after the download of a case: how that stands now (null: nothing changed). */
async function downloadsFirst(state, requests) {
  if (!workOrder.isValid(state) || !state.jobs.some((j) => j.after && j.after.length)) return null;
  const waiting = state.jobs.flatMap((j) => casesAskedFor(requests[j.id]));
  return workOrder.applyAction(state, { type: 'before', ...workOrder.downloadsBefore(state, await readQueue(), waiting) }, Date.now());
}

/** Runs that were put away and will not come back (stopped, their tab closed or silent): what was kept of them goes. */
async function letGoOfRuns(before, next) {
  for (const j of workOrder.isValid(before) ? before.jobs.filter((x) => x.kept) : []) {
    const now = next.jobs.find((x) => x.id === j.id);
    if (now && now.kept) continue;
    await clearRefreshRecord(j.tabId);
    // Originals of a download that waited for its merged PDF are written, as when it is stopped in its page
    if (!now && j.kind === workOrder.KIND.DOWNLOAD) heldOwnerTabs().then((set) => (set.has(j.tabId) ? flushHeldOriginals({ owner: j.tabId }) : null)).catch(() => {});
  }
}

/** A paused run in the memory of its page stands in the way of a short work: its page is asked to put it away. */
function askPaused(state) {
  for (const tabId of workOrder.pausedInTheWay(state)) chrome.tabs.sendMessage(tabId, { type: MSG.WORK_YIELD }).catch(() => {});
}

/** What a page of this tab asks the user about the line that stopped ({ count, text }). */
const heldNow = async (state, tabId) => workOrder.heldQuestion(state, tabId, await offPortal(state));

/** The tabs of works that do not go on which are closed or not on the portal. */
async function offPortal(state) {
  const off = [];
  for (const id of new Set(workOrder.isValid(state) ? state.jobs.filter((j) => j.held).map((j) => j.tabId) : [])) {
    const tab = Number.isInteger(id) ? await chrome.tabs.get(id).catch(() => null) : null;
    if (!tab || !isPortalAddress(tab.url)) off.push(id);
  }
  return off;
}

/** The question about the line that stopped, in one portal tab: that of a work it is about, else the one last used. */
async function offerLine(state) {
  // (A run put away, a check of the watch: asked about when their own tab is on the portal again.)
  let elsewhere = false;
  for (const j of workOrder.askedOf(state, null)) {
    const tab = Number.isInteger(j.tabId) ? await chrome.tabs.get(j.tabId).catch(() => null) : null;
    if (tab && isPortalAddress(tab.url)) return void (await chrome.tabs.sendMessage(tab.id, { type: MSG.WORK_OFFER }).catch(() => null));
    if (!workOrder.ownTabOnly(j)) elsewhere = true;
  }
  const tab = elsewhere ? await findPortalTab() : null;
  if (tab) await chrome.tabs.sendMessage(tab.id, { type: MSG.WORK_OFFER }).catch(() => null);
}

/** One action on the record (or what gives it, asked when its turn comes); whether it changed anything. */
function updateWork(given) {
  return changeWork(async (before) => ({ next: workOrder.applyAction(before, typeof given === 'function' ? await given() : given, Date.now()) })).then((r) => r.changed);
}

/** The record in line with the works' own records as they are now (one that is gone is told by its change). */
async function withOwnRecords(state) {
  let next = null;
  for (const key of Object.keys(WORK_SOURCES)) {
    const value = (await chrome.storage.session.get(key))[key];
    if (value) next = workOrder.applyAction(next || state, workSync(key, value, null), Date.now()) || next;
  }
  return next;
}

/** A work is asked for (workOrder.ask); request: what it is to do, kept while it waits. */
let resetUnderWay = false;
function askTurn(req, request = null, tabState = null) {
  return changeWork(async (before) => {
    if (resetUnderWay) return { answer: { error: 'Tüm veriler sıfırlanıyor; iş başlatılmadı.' } };
    let own = await withOwnRecords(before);
    const told = tabState ? tabTold(req.tabId, tabState) : null;
    if (told) own = workOrder.applyAction(own || before, told, Date.now()) || own;
    const { state, answer } = workOrder.ask(own || before, req, Date.now());
    return { next: state || own, answer, request: request && answer.queued ? { [answer.queued.id]: request } : null };
  }).then((r) => r.answer).catch(() => ({ error: 'İş sıraya alınamadı: Chrome’un oturum belleğine yazılamadı.' }));
}

/**
 * A work given the turn is over, goes on by its own record, or could not be begun (error). hold: as the portal
 * was not there ('session': logged out, 'left': no tab on it, 'closed': no tab): it stays in the line, which stops.
 */
function endTurn(id, error = '', hold = '') {
  if (!id) return Promise.resolve(false);
  return changeWork(async (before) => {
    const own = await withOwnRecords(before);
    return { next: workOrder.applyAction(own || before, { type: 'end', id, failed: Boolean(error), hold, text: String(error || '') }, Date.now()) || own };
  }).then((r) => r.changed).catch(() => false);
}

/** A portal page was loaded: what it is to go on with ({ run, id }) and whether a work goes on or waits anywhere. */
async function turnOnLoad(tabId) {
  await leanKeptRuns(tabId);
  const refresh = Boolean(await takeRefreshRecord(tabId));
  await Promise.all([queueChain, watchChain, hideChain, syncChain]);
  const r = await changeWork(async (before) => {
    const own = await withOwnRecords(before);
    const q = await readQueue();
    const between = Boolean(q && q.tabId === tabId && q.state === 'running' && !q.current && globalThis.UyapDownloader.caseQueue.nextCase(q));
    const { run } = await readWatchState();
    const checkBetween = Boolean(run && run.tabId === tabId && !run.current);
    const next = workOrder.applyAction(own || before, { type: 'load', tabId, refresh, between, checkBetween }, Date.now()) || own || before || workOrder.empty();
    const turn = workOrder.turnOf(next, tabId, refresh);
    // The check's own record tells that it gave way (it does not move meanwhile, another reading may begin) and goes on
    const check = next.jobs.find((j) => j.source.startsWith('watch') && j.kind === workOrder.KIND.WATCH && j.tabId === tabId);
    if (check && check.state === workOrder.STATE.YIELDED) await updateWatch({ type: 'away', id: check.base.slice('watch:'.length) });
    else if (turn.run === 'watch') await updateWatch({ type: 'back' });
    // Nobody comes back to this record (its queue was stopped meanwhile)
    if (refresh && turn.run !== 'refresh' && !next.jobs.some((j) => j.kept && j.tabId === tabId)) await clearRefreshRecord(tabId);
    return { next, loaded: true, answer: { ...turn, busy: workOrder.isBusy(next) } };
  });
  return { ok: true, ...r.answer };
}

/* The works whose turn came and that are being begun now, in this worker's memory. */
const calling = new Set();
function callDue(state) {
  if (resetUnderWay) return;
  for (const j of state.jobs) {
    if (j.call !== 'due' || calling.has(j.id)) continue;
    calling.add(j.id);
    callWork(j).catch((err) => endTurn(j.id, (err && err.message) || String(err))).finally(() => calling.delete(j.id));
  }
}

/**
 * The work whose turn came is begun: the page of a work that gave way is loaded again (it asks what to
 * go on with), the others do what they were asked for, in the UYAP tab they were asked for in, else in
 * another one. A tab that is being loaded meanwhile asks by itself (WORK_TURN).
 */
const ANSWER_FIRST_MS = 200;
async function callWork(job) {
  // The work before may have been read in that page: its answer is on its way, and the page may be loaded again
  await new Promise((resolve) => setTimeout(resolve, ANSWER_FIRST_MS));
  const got = await chrome.storage.session.get(workOrder.REQUEST_KEY);
  const req = (got[workOrder.REQUEST_KEY] || {})[job.id] || null;
  const there = Number.isInteger(job.tabId) ? await chrome.tabs.get(job.tabId).catch(() => null) : null;
  let tab = there;
  if (!tab || !isPortalAddress(tab.url || tab.pendingUrl)) tab = req ? await freePortalTab() : null;
  // Nothing of the line can go on now: it is asked about when a UYAP tab is logged in
  const noTab = () => endTurn(job.id, 'Açık bir UYAP sekmesi yok.', Number.isInteger(job.tabId) && there ? 'left' : 'closed');
  // A frozen tab does not answer: the work's own time limits see to that
  const loggedOut = async () => {
    const page = await askTab(tab.id, { type: MSG.PORTAL_SESSION });
    return Boolean(page && page.state && page.state.ended);
  };
  if (!req) {
    if (!tab) return void (await noTab());
    if (await loggedOut()) return void (await endTurn(job.id, 'UYAP oturumu sona ermiş.', 'session'));
    // Not loaded again (its tab was closed at that moment): the work stands as it stood, the line stops
    if (await updateWork({ type: 'called', id: job.id, tabId: tab.id })) await chrome.tabs.reload(tab.id).catch(noTab);
    return;
  }
  if (!tab) return void (await noTab());
  // (A paused run in the memory of that tab's page: loading it again would end the run.)
  const now = (await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY];
  if (workOrder.isValid(now) && workOrder.blockerOf(now, job, tab.id)) {
    await updateWork({ type: 'place', id: job.id, tabId: tab.id });
    return;
  }
  // Taken out of the line meanwhile: nothing is begun
  if (!(await updateWork({ type: 'called', id: job.id, tabId: tab.id }))) return;
  if (req.op === 'hide' || req.op === 'syncOpen') {
    await ensureContentScriptsInjected(tab.id, tab.url || '').catch(() => null);
    if (await loggedOut()) return void (await endTurn(job.id, 'UYAP oturumu sona ermiş.', 'session'));
    // The turn may have been taken back while the tab was asked
    const line = (await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY];
    if (!line.jobs.some((j) => j.id === job.id && j.starting && line.turn === j.id)) return;
    const r = req.op === 'hide' ? await beginHideJob(req.kind, req.items, tab) : await beginSyncOpen(req.caseHash, tab);
    await endTurn(job.id, r.ok ? '' : r.error || 'UYAP sekmesinde başlatılamadı.');
    return;
  }
  await ensureContentScriptsInjected(tab.id, tab.url || '').catch(() => null);
  await chrome.tabs.sendMessage(tab.id, { type: MSG.WORK_RUN, id: job.id }).catch(() => null);
}

/**
 * The user goes on with the line: what was held has its turn again; a queue or a download that paused as the
 * session ended or its tab left asks for its own. tabId: the portal tab that asked (null: a page of Kâtip).
 */
async function releaseLine(tabId) {
  const work = (await workChain.then(() => chrome.storage.session.get(workOrder.WORK_KEY)))[workOrder.WORK_KEY];
  const paused = workOrder.isValid(work) ? workOrder.askedOf(work, tabId).filter((j) => !j.held) : [];
  const freed = await updateWork({ type: 'release' });
  let error = '';
  for (const j of paused) {
    const own = Number.isInteger(j.tabId) ? await chrome.tabs.get(j.tabId).catch(() => null) : null;
    const tab = own && isPortalAddress(own.url) ? own : await freePortalTab();
    const resp = tab ? await chrome.tabs.sendMessage(tab.id, { type: j.source === 'queue' ? MSG.QUEUE_RESUME : MSG.RESUME_BATCH }).catch(() => null) : { ok: false, error: 'Açık bir UYAP sekmesi yok; portala giriş yapıldıktan sonra yeniden denenmelidir.' };
    if (!resp || !resp.ok) error = (resp && resp.error) || 'UYAP sekmesi yanıt vermedi; sekme yenilenip yeniden denenmelidir.';
  }
  if (error) return { ok: false, error: freed ? `Bekleyen işler sürdürüldü; duraklatılmış iş sürdürülemedi: ${error}` : `İş sırası sürdürülemedi: ${error}` };
  // (Nothing left: answered on another page meanwhile)
  return { ok: true, ...(freed || paused.length ? {} : { none: true }) };
}

/** A message to a UYAP tab, answered in its time or not at all (null). */
const TAB_ANSWER_MS = 4000;
const askTab = (tabId, message) => Promise.race([
  chrome.tabs.sendMessage(tabId, message).catch(() => null),
  new Promise((resolve) => setTimeout(() => resolve(null), TAB_ANSWER_MS))
]);

/** The portal tab to work in, one without a paused run in its page's memory when there is one. */
async function freePortalTab() {
  const work = (await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY];
  const held = workOrder.isValid(work) ? work.jobs.map((j) => j.tabId).filter((id) => workOrder.holderOfTab(work, id)) : [];
  return (held.length ? await findPortalTab(held) : null) || findPortalTab();
}

/**
 * What is not begun in its time gives the turn up. A queue whose page did not load again is paused, a check of
 * the watch is stopped, each in its own record. Looked at every minute while works wait: the runs put away
 * for long are made lean, and a page that was not told to give way is told again.
 */
async function expireWork() {
  await leanKeptRuns();
  await dropStaleReading();
  const got = await chrome.storage.session.get(workOrder.WORK_KEY);
  const late = workOrder.lateReturn(got[workOrder.WORK_KEY], Date.now());
  // (First here: a run of the queue that was put away is not waited for any more.)
  await updateWork({ type: 'expire' });
  if (late && late.source === 'queue') await updateQueue({ type: 'pause', reason: globalThis.UyapDownloader.caseQueue.PAUSE.RELOAD, text: 'Sayfa yenilenemediği için kuyruk duraklatıldı.' });
  if (late && late.source.startsWith('watch')) {
    await updateWatch({ type: 'stop', id: late.base.slice('watch:'.length) });
    // Its record may be gone already: the line does not wait for it
    if (!(await readWatchState()).run) await updateWork({ type: 'sync', source: 'watch', job: null });
  }
  askPaused((await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY]);
}

/** A reading that stopped moving is let go: the check of the watch that gave way to it is the record again. */
function dropStaleReading() {
  const job = watchChain.then(async () => {
    const kept = (await chrome.storage.session.get(caseWatch.RUN_KEY))[caseWatch.RUN_KEY];
    const now = kept && caseWatch.currentRun(kept, Date.now());
    if (now && now !== kept) await chrome.storage.session.set({ [caseWatch.RUN_KEY]: now });
  });
  watchChain = job.catch(() => {});
  return watchChain;
}

/* While works wait, the line is looked at a minute later, again and again, also after this worker stopped and started. */
const WORK_ALARM = 'katip-is-sirasi';
let lineWatched = null;
function watchLine(state) {
  const { WAITING, YIELDED } = workOrder.STATE;
  const on = state.jobs.some((j) => j.starting || (!j.held && (j.kept || [WAITING, YIELDED].includes(j.state))));
  for (const j of state.jobs) if (j.starting && j.startBy) setTimeout(() => expireWork().catch(() => {}), Math.max(0, j.startBy - Date.now()) + 300);
  if (on === lineWatched || !chrome.alarms) return;
  lineWatched = on;
  if (on) chrome.alarms.create(WORK_ALARM, { when: Date.now() + 60 * 1000 });
  else chrome.alarms.clear(WORK_ALARM).catch(() => {});
}
if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (!alarm || alarm.name !== WORK_ALARM) return;
    lineWatched = null;
    expireWork().then(() => chrome.storage.session.get(workOrder.WORK_KEY))
      .then((got) => (workOrder.isValid(got[workOrder.WORK_KEY]) ? watchLine(got[workOrder.WORK_KEY]) : null)).catch(() => {});
  });
}

/** How a page's own waiting work stands: { state: 'waiting' | 'ready' | 'gone', text }. */
async function ticketState(id) {
  await workChain;
  const got = await chrome.storage.session.get(workOrder.WORK_KEY).catch(() => ({}));
  const work = got[workOrder.WORK_KEY];
  const job = workOrder.isValid(work) ? work.jobs.find((j) => j.id === id) : null;
  const over = !job && workOrder.isValid(work) ? work.done.find((d) => d.id === id) : null;
  if (!job) return { ok: true, state: 'gone', text: over ? over.text : '' };
  if (job.ready) return { ok: true, state: 'ready', text: '' };
  return { ok: true, state: 'waiting', text: job.state === workOrder.STATE.WAITING ? workOrder.queuedText(work, job) : '' };
}

/** How a check of the watch ended: every case and list of it done, or stopped before. */
function watchOutcome(run) {
  const listLeft = run && run.list && !run.list.ended;
  return run && Array.isArray(run.hs) && run.hs.every((h) => run.done.includes(h)) && !listLeft ? 'done' : 'stopped';
}

function workSync(key, value, old) {
  const [source, read, gone] = WORK_SOURCES[key];
  const sync = { type: 'sync', source, job: value ? read(value) : null, outcome: gone || (old ? watchOutcome(old) : 'stopped') };
  // A reading that began while the check of the watch had given way holds the check in its own record
  // (one of the two that stopped moving is not told as going on)
  if (source === 'watch' && value) {
    const now = caseWatch.currentRun(value, Date.now());
    if (now && now !== value) return { ...sync, job: read(now), under: null, ended: 'stopped' };
  }
  if (source === 'watch' && value) Object.assign(sync, { under: value.before ? read(value.before) : null, ended: old && old.id !== value.id ? watchOutcome(old) : '' });
  return sync;
}

chrome.storage.session.onChanged.addListener((changes) => {
  for (const key of Object.keys(WORK_SOURCES)) if (changes[key]) updateWork(workSync(key, changes[key].newValue, changes[key].oldValue)).catch(() => {});
});

/** Tabs of works that were closed, or left the portal, while this worker was not there to be told. */
async function lookAtTabs() {
  const work = (await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY];
  for (const tabId of new Set(workOrder.isValid(work) ? work.jobs.map((j) => j.tabId).filter(Number.isInteger) : [])) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) tabClosed(tabId);
    else if (!isPortalAddress(tab.url || tab.pendingUrl)) await tabLeftPortal(tabId);
  }
}

/** The worker started: a work whose own record is gone or has changed meanwhile is put right. */
async function reconcileWork() {
  await lookAtTabs();
  // Each read when its turn comes: one that ended meanwhile is not written as going on
  for (const key of Object.keys(WORK_SOURCES)) await updateWork(async () => workSync(key, (await chrome.storage.session.get(key))[key], null));
  await expireWork();
  // A work whose turn came and that this worker stopped before beginning
  const got = await chrome.storage.session.get(workOrder.WORK_KEY);
  if (workOrder.isValid(got[workOrder.WORK_KEY])) callDue(got[workOrder.WORK_KEY]);
}
reconcileWork().catch(() => {});

/* What the UYAP tabs told last, by tab, in this worker's memory: the name of the case open there. */
const openTitles = new Map();
function workFromTab(tabId, state) {
  if (state && state.caseHash && state.caseInfo && state.caseInfo.title) openTitles.set(state.caseHash, state.caseInfo.title);
  const action = tabTold(tabId, state);
  if (action) updateWork(action).catch(() => {});
}

/** What a UYAP tab tells of itself, as an action on the record; null: nothing (its work is told by its own record). */
function tabTold(tabId, state) {
  const told = workOrder.fromTab(tabId, state);
  if (!told) return null;
  return told.docs ? { type: 'docs', ...told.docs, h: told.h, held: told.held, gives: told.gives, asks: told.asks, tabId } : { type: 'sync', source: `tab:${tabId}`, job: told.job, hearingsOver: told.hearingsOver, stopped: told.stopped };
}

/** The record for the pages, with the names of its cases (names are looked up, never kept in it). */
async function workState() {
  await workChain;
  const got = await chrome.storage.session.get(workOrder.WORK_KEY).catch(() => ({}));
  const work = workOrder.isValid(got[workOrder.WORK_KEY]) ? got[workOrder.WORK_KEY] : workOrder.empty();
  const titles = {};
  const { list } = await readWatchState();
  for (const j of [...work.jobs, ...work.done]) {
    if (j.h && titles[j.h] === undefined) titles[j.h] = openTitles.get(j.h) || (await titleOfCase(j.h, list).catch(() => '')) || '';
  }
  const hide = await readHideJob().catch(() => null);
  const item = hide && hide.items[hide.i];
  return { ok: true, work, titles, hideTitle: item ? [item.no, item.court || item.unit, item.type].filter(Boolean).join(' - ') : '', hideAt: hide ? hide.at : 0 };
}

/** The portal's question, or Chrome's, waits for the user and no page of Kâtip is in view: told on the desktop, when allowed. */
async function askOnDesktop(before, next) {
  const chromeAsks = (j) => j.state === workOrder.STATE.PAUSED && j.reason === workOrder.CHROME_ASKS;
  const asks = (s) => (workOrder.isValid(s) ? s.jobs.filter((j) => (j.state === 'user' && j.reason === 'question') || chromeAsks(j)) : []);
  const fresh = asks(next).filter((j) => !asks(before).some((x) => x.id === j.id));
  if (!fresh.length) return;
  const tabs = await chrome.tabs.query({ active: true, url: `${chrome.runtime.getURL('src/')}*` }).catch(() => []);
  for (const t of tabs) {
    const win = await chrome.windows.get(t.windowId).catch(() => null);
    if (win && win.state !== 'minimized') return;
  }
  await desktopNote(WORK_NOTE_ID, `Kâtip: ${workOrder.NAMES[fresh[0].kind]}`, chromeAsks(fresh[0])
    ? workOrder.whyText(fresh[0], Date.now())
    : `Portalın sorusu onayınızı bekliyor. ${minutesText(fresh[0].until - Date.now())} içinde yanıtlanmazsa “İptal” sayılır.`, 1);
}
const WORK_NOTE_ID = 'katip-is';

/*
 * A UYAP tab that goes to another site. The address of a site Kâtip has no permission for is not given,
 * so a tab without a portal address is off the portal. A page on its way is looked at again a moment
 * later. A hiding work and the opening of a case for a sync end (left open, their records would hold back
 * every other work until their time limits). The queue pauses; it, a check of the watch and a download that had
 * given way are asked about when the tab is on the portal again.
 */
const LEFT_CHECK_MS = 1500;
const isPortalAddress = (url) => isSupportedPortalUrl(url || '');
async function tabLeftPortal(tabId) {
  await new Promise((resolve) => setTimeout(resolve, LEFT_CHECK_MS));
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || isPortalAddress(tab.url) || (tab.status !== 'complete' && isPortalAddress(tab.pendingUrl))) return;
  const job = await readHideJob();
  if (job && job.state === 'running' && job.tabId === tabId) await hideJobStep('fail', tabId, { error: 'UYAP sekmesi portaldan ayrıldı.' }, job.at);
  await syncOpenStep('fail', tabId, 'UYAP sekmesi portaldan ayrıldı.');
  const q = await updateQueue({ type: 'tabLeft', tabId });
  if (q.ok) appendLog([{ ts: Date.now(), level: 'warn', text: q.queue.pauseText, tab: tabId }]).catch(() => {});
  // Nobody may come back to a run kept there: nothing of its list stays
  await leanRecordOf(tabId);
  // The check does not move meanwhile, which is not taken for one that stopped
  if ((await updateWatch({ type: 'left', tabId })).ok) await updateWork(async () => workSync(caseWatch.RUN_KEY, (await chrome.storage.session.get(caseWatch.RUN_KEY))[caseWatch.RUN_KEY], null));
  await updateWork({ type: 'left', tabId });
}
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status !== 'loading' || isPortalAddress(tab && tab.url)) return;
  chrome.storage.session.get(workOrder.WORK_KEY).then((got) => {
    const work = got[workOrder.WORK_KEY];
    if (workOrder.isValid(work) && work.jobs.some((j) => j.tabId === tabId)) return tabLeftPortal(tabId);
    return null;
  }).catch(() => {});
});

/** The portal tab to work in: the active one of the last focused window, else the last used. */
/*
 * Long-path decisions (shorter case folder name or shortened document types), per case; kept
 * encrypted as a whole (the case folder name may have been typed by the user). Records of earlier
 * builds are plain and are sealed on the first write.
 */
let namingChain = Promise.resolve();

async function readNamingDecisions() {
  const got = await chrome.storage.local.get(STORAGE_KEYS.NAMING_DECISIONS);
  const stored = got ? got[STORAGE_KEYS.NAMING_DECISIONS] : null;
  if (!stored) return {};
  if (secureStore.isSealed(stored)) {
    const all = await secureStore.open(stored);
    return all && typeof all === 'object' ? all : {};
  }
  return typeof stored === 'object' ? stored : {};
}

function namingDecision(op, caseHash, decision) {
  const job = namingChain.then(async () => {
    if (!caseHash) return { ok: false, error: 'Geçersiz dava.' };
    const all = await readNamingDecisions();
    if (op === 'get') return { ok: true, decision: all[caseHash] && all[caseHash].decision ? all[caseHash].decision : null };
    if (op === 'set') {
      all[caseHash] = { decision, savedAt: Date.now() };
      const keys = Object.keys(all).sort((a, b) => (all[b].savedAt || 0) - (all[a].savedAt || 0));
      for (const k of keys.slice(LIMITS.MAX_STORED_NAMING_DECISIONS)) delete all[k];
    } else if (op === 'clear') {
      if (!all[caseHash]) return { ok: true };
      delete all[caseHash];
    } else {
      return { ok: false, error: 'Geçersiz istek.' };
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.NAMING_DECISIONS]: await secureStore.seal(all) });
    return { ok: true };
  });
  namingChain = job.catch(() => {});
  return job;
}

/*
 * The record of downloaded cases (shared/downloaded-cases.js), encrypted as a whole. A record this
 * profile's key cannot read is never written over.
 */
let casesChain = Promise.resolve();

async function readCasesRecord() {
  const got = await chrome.storage.local.get(downloadedCases.KEY).catch(() => null);
  if (!got) return { rec: null, unreadable: true };
  const stored = got[downloadedCases.KEY];
  if (!stored) return { rec: downloadedCases.empty() };
  try {
    const rec = await secureStore.open(stored);
    return { rec: downloadedCases.isValid(rec) ? rec : downloadedCases.empty() };
  } catch {
    return { rec: null, unreadable: true };
  }
}

function updateCasesRecord(fn) {
  const job = casesChain.then(async () => {
    const { rec, unreadable } = await readCasesRecord();
    if (unreadable) throw new Error(UNREADABLE_TEXT);
    const next = await fn(rec);
    if (next && next !== rec) {
      await chrome.storage.local.set({ [downloadedCases.KEY]: await secureStore.seal(next) });
      folderStore.pruneLocations(downloadedCases.usedLocations(next)).catch(() => {});
    }
    return next || rec;
  });
  casesChain = job.catch(() => {});
  return job;
}

/*
 * Notes (shared/notes.js): one sealed record per note in the extension's IndexedDB. This
 * worker is their only writer; the pages ask it. A record this profile's key cannot read is
 * neither written over nor deleted.
 */
const notesLib = globalThis.UyapDownloader.notes;
const noteBook = notesLib.createNoteBook({
  backend: {
    all: (prefix) => folderStore.personalEntries(prefix),
    get: (key) => folderStore.personalGet(key),
    put: async (key, value) => { notWhileWiping(); return folderStore.personalPut(key, value); },
    del: (key) => folderStore.personalDelete(key)
  },
  sealVerified: (value) => secureStore.sealVerified(value),
  open: (sealed) => secureStore.open(sealed)
});

/** The open pages are told that the notes changed (counts and lists follow). */
function notesChanged() {
  chrome.runtime.sendMessage({ type: MSG.NOTES_CHANGED }).catch(() => {});
}

/**
 * The cases a note can be bound to: the downloaded cases, the watched cases (named from the
 * log, otherwise by esas no), the cases notes are bound to and the case open in a UYAP tab.
 */
async function noteCases() {
  const sources = [];
  const { rec } = await readCasesRecord();
  if (rec) sources.push(downloadedCases.listOf(rec).map((c) => ({ h: c.h, title: c.title })));
  const { notes } = await noteBook.list().catch(() => ({ notes: [] }));
  sources.push(notes.filter((n) => n.case).map((n) => n.case));
  const { list } = await readWatchState().catch(() => ({ list: null }));
  if (list && Array.isArray(list.cases)) {
    const named = new Map();
    const log = await workLog.cases().catch(() => null);
    for (const { c: title } of (log && log.cases) || []) {
      const sig = globalThis.UyapDownloader;
      named.set(await sig.sha256Hex(sig.buildCaseSignature(title)), title);
    }
    sources.push(list.cases.map((c) => ({
      h: c.h,
      title: caseWatch.cleanTitle(c.title) || named.get(c.h) || caseWatch.caseNameOf(list, c)
    })));
  }
  const tabs = await chrome.tabs.query({ url: ADDRESS.TAB_PATTERN }).catch(() => []);
  for (const t of tabs || []) {
    const resp = await Promise.race([
      chrome.tabs.sendMessage(t.id, { type: MSG.GET_STATE }).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 1500))
    ]);
    const st = resp && resp.ok ? resp.state : null;
    if (st && st.caseHash && st.caseInfo && st.caseInfo.title) sources.unshift([{ h: st.caseHash, title: st.caseInfo.title }]);
  }
  return notesLib.mergeCases(sources);
}

/*
 * Reminders (shared/reminders.js): one sealed record per reminder and per event of their log
 * in the extension's IndexedDB; this worker is their only writer. One alarm (`katip-hatirlatici`,
 * apart from the watch's `katip-takip-saati`) is set for the next moment a reminder rings; when it
 * rings, the times that came are shown (desktop notification when chosen and allowed, else the small
 * window when chosen; always the badge and the popup's card), missed ones are logged.
 */
const remindersLib = globalThis.UyapDownloader.reminders;
const reminderBook = remindersLib.createReminderBook({
  backend: {
    all: (prefix) => folderStore.personalEntries(prefix),
    get: (key) => folderStore.personalGet(key),
    put: async (key, value) => { notWhileWiping(); return folderStore.personalPut(key, value); },
    del: (key) => folderStore.personalDelete(key)
  },
  sealVerified: (value) => secureStore.sealVerified(value),
  open: (sealed) => secureStore.open(sealed)
});
const REMINDER_ALARM = 'katip-hatirlatici';
const REMINDER_NOTE_ID = 'katip-hatirlatici';
const REMINDER_WINDOW = 'src/reminders/due.html';
// How far the separate log file has been written (the key of its last line) and its last error
const REMINDER_LOG_CURSOR_KEY = 'katip_hatirlatici_kayit_imleci';
const REMINDER_LOG_STATE_KEY = 'katip_hatirlatici_kayit_durumu';

async function readReminderPrefs() {
  const got = await chrome.storage.local.get(STORAGE_KEYS.REMINDER_PREFS).catch(() => ({}));
  return remindersLib.cleanPrefs(got && got[STORAGE_KEYS.REMINDER_PREFS]);
}

function remindersChanged() {
  chrome.runtime.sendMessage({ type: MSG.REMINDERS_CHANGED }).catch(() => {});
}

async function openRemindersPage(id) {
  const query = id && remindersLib.isId(id) ? `?hatirlatici=${id}` : '';
  await self.UyapDownloader.shell.openPage('reminders', { query, keepOpen: !query });
}

/** The badge's part of the reminders: how many have come and wait for an answer. */
async function refreshReminderBadge() {
  if (!(await agreementAccepted())) return setBadgePart('reminders', 0);
  const c = await reminderBook.counts().catch(() => null);
  await setBadgePart('reminders', c ? c.due : 0);
}

async function scheduleReminderAlarm(wake) {
  if (!chrome.alarms) return;
  const have = await chrome.alarms.get(REMINDER_ALARM).catch(() => null);
  if (!wake) {
    if (have) await chrome.alarms.clear(REMINDER_ALARM).catch(() => {});
    return;
  }
  const when = Math.max(wake, Date.now() + 1000);
  if (have && have.scheduledTime === when) return;
  await chrome.alarms.create(REMINDER_ALARM, { when }).catch(() => {});
}

/**
 * The reminders at this moment (the alarm rang, the browser started, a reminder changed): missed
 * times are logged, the times that came are shown, the alarm is set for the next.
 */
let reminderTicking = null;
function reminderTick() {
  if (reminderTicking) return reminderTicking.then(() => reminderTick());
  reminderTicking = (async () => {
    // Before the agreement: nothing is settled or shown; the reminders stay as they are and come
    // (marked late) when it is accepted.
    if (!(await agreementAccepted())) {
      await refreshReminderBadge();
      return [];
    }
    const { rung, wake } = await reminderBook.settleAll();
    await scheduleReminderAlarm(wake);
    await refreshReminderBadge();
    if (rung.length) {
      const told = await announceReminders(rung).catch(() => null);
      logRemindersShown(rung, told);
      remindersChanged();
    }
    writeReminderLogFile().catch(() => {});
    return rung;
  })().finally(() => { reminderTicking = null; });
  return reminderTicking;
}

function afterReminderChange() {
  remindersChanged();
  return reminderTick();
}

function stampOf(ms) {
  try {
    return new Date(ms).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Tells the times that came: a desktop notification each (“Yapıldı” and the snooze as buttons; a
 * click opens the reminder on its page with every answer), or one when there are many. The title is
 * shown unless the user chose not to (Windows keeps the text of notifications); the description and
 * what the reminder is about never. Without a notification, the small Kâtip window when chosen.
 */
async function announceReminders(rung) {
  const prefs = await readReminderPrefs();
  let shown = false;
  if (prefs.desktop) {
    const snoozeTitle = `${remindersLib.snoozeText(prefs.snoozeAmount, prefs.snoozeUnit)} sonra`;
    if (rung.length > 3) {
      const res = await desktopNote(REMINDER_NOTE_ID, 'Kâtip: hatırlatma', `${rung.length} hatırlatmanın zamanı geldi.`, 2);
      shown = res.shown;
    } else {
      for (const { rem, late } of rung) {
        const what = prefs.hideTitle ? 'Bir hatırlatmanın zamanı geldi.' : rem.title;
        const when = late && rem.occ ? ` Geç gösteriliyor; zamanı ${stampOf(rem.snooze || rem.occ.at)}.` : '';
        const res = await desktopNote(`${REMINDER_NOTE_ID}:${rem.id}`, 'Kâtip: hatırlatma', `${what}${when}`, 2, {
          buttons: [{ action: 'done', title: 'Yapıldı' }, { action: 'snooze', title: snoozeTitle }],
          requireInteraction: true
        });
        shown = shown || res.shown;
      }
    }
  }
  if (!shown && prefs.smallWindow) await openReminderWindow();
  return { shown, window: !shown && prefs.smallWindow };
}

/** The small Kâtip window of the reminders that came (brought forward when it is open). */
async function openReminderWindow() {
  const url = chrome.runtime.getURL(REMINDER_WINDOW);
  const open = (await chrome.tabs.query({ url }).catch(() => []))[0];
  if (open) {
    await chrome.windows.update(open.windowId, { focused: true, drawAttention: true }).catch(() => {});
    return;
  }
  await chrome.windows.create({ url, type: 'popup', width: 460, height: 600, focused: true }).catch(() => {});
}

/**
 * The reminders that came, in the activity log: which one (the first 8 characters of its id) and
 * its cases by their full titles (the line is encrypted); never its title or description.
 */
function logRemindersShown(rung, told) {
  const shown = Boolean(told && told.shown);
  const windowShown = Boolean(told && told.window);
  for (const { rem, late } of rung) {
    const cases = (rem.links && Array.isArray(rem.links.cases) ? rem.links.cases : []).map((c) => c.title).filter(Boolean);
    logActivity({
      y: activityLib.WHO.AUTO,
      k: 'kisisel',
      o: 'hatirlatma-gosterildi',
      m: late ? 'Hatırlatmanın zamanı geldi (geç gösterildi)' : 'Hatırlatmanın zamanı geldi',
      yer: 'arka-plan',
      dava: cases.join(' | '),
      a: { id: String(rem.id || '').slice(0, 8), gec: late || undefined, bildirim: shown || undefined, pencere: windowShown || undefined, rozet: true }
    });
  }
}

/** An answer given by a reminder's page, card or window. Errors keep their code (a snooze past the next time). */
async function actOnReminder(id, act, message = {}) {
  try {
    const reminder = await reminderBook.act(id, act, { amount: message.amount, unit: message.unit, occ: typeof message.occ === 'string' ? message.occ.slice(0, 40) : '' });
    afterReminderChange().catch(() => {});
    return { ok: true, reminder };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err), code: err && err.code, next: err && err.next };
  }
}

/** A button of the desktop notification: done, or the snooze of the settings; a refused snooze opens the reminder. */
async function answerFromNotification(id, act) {
  const prefs = await readReminderPrefs();
  const res = await actOnReminder(id, act, { amount: prefs.snoozeAmount, unit: prefs.snoozeUnit });
  if (!res.ok) await openRemindersPage(id);
}

/** The state of the separate log file: chosen, lines waiting, the last error. */
async function reminderLogFileState() {
  const prefs = await readReminderPrefs();
  const got = await chrome.storage.local.get([REMINDER_LOG_CURSOR_KEY, REMINDER_LOG_STATE_KEY]).catch(() => ({}));
  const cursor = (got && got[REMINDER_LOG_CURSOR_KEY]) || '';
  const st = (got && got[REMINDER_LOG_STATE_KEY]) || {};
  const waiting = prefs.logFile ? (await reminderBook.log({ after: cursor, limit: 100000 }).catch(() => ({ entries: [] }))).entries.length : 0;
  return { on: prefs.logFile, waiting, error: st.error || '', at: st.at || 0, name: remindersLib.LOG_FILE_NAME };
}

/**
 * Writes the lines of the log not written yet into the separate file (only when the user chose it).
 * Without the folder's permission they wait in the browser's log and are written once it is given:
 * nothing is lost and nothing is written twice.
 */
let reminderLogChain = Promise.resolve();
function writeReminderLogFile() {
  const job = reminderLogChain.then(async () => {
    const prefs = await readReminderPrefs();
    if (!prefs.logFile) return;
    const got = await chrome.storage.local.get(REMINDER_LOG_CURSOR_KEY).catch(() => ({}));
    const cursor = (got && got[REMINDER_LOG_CURSOR_KEY]) || '';
    const { entries } = await reminderBook.log({ after: cursor, limit: 5000 });
    if (!entries.length) return;
    await ensureWriterDocument();
    const res = await chrome.runtime.sendMessage({
      target: 'katip-writer',
      action: 'appendCsv',
      key: folderStore.FOLDER_KEYS.REMINDER_LOG,
      name: remindersLib.LOG_FILE_NAME,
      head: remindersLib.csvLines([], true) || `${remindersLib.CSV_HEAD.join(';')}\r\n`,
      text: remindersLib.csvLines(entries, false)
    }).catch((err) => ({ ok: false, error: err && err.message }));
    if (res && res.ok) {
      await chrome.storage.local.set({ [REMINDER_LOG_CURSOR_KEY]: entries[entries.length - 1].key, [REMINDER_LOG_STATE_KEY]: { at: Date.now(), error: '' } });
    } else {
      await chrome.storage.local.set({ [REMINDER_LOG_STATE_KEY]: { at: Date.now(), error: (res && res.error) || 'Kayıt dosyası yazılamadı.' } });
    }
  });
  reminderLogChain = job.catch(() => {});
  return job;
}

/** A case was downloaded or synced: its entry in the record (the location of a chosen folder). */
async function noteDownloadedCase(m) {
  let loc = { kind: 'downloads' };
  if (m.target && m.target.kind === 'folder') {
    loc = null;
    const fr = await folderStore.loadFolderRecord(String(m.target.key || folderStore.FOLDER_KEYS.ROOT)).catch(() => null);
    const place = fr && fr.handle ? await folderStore.rememberLocation(fr.handle).catch(() => null) : null;
    // inCase: the folder chosen is the case folder itself (picked so on the folder sync page)
    if (place) loc = { kind: 'folder', id: place.id, name: place.name, inCase: Boolean(fr.stripCaseFolder) };
  }
  await updateCasesRecord((rec) => downloadedCases.upsert(rec, {
    h: String(m.caseHash || ''),
    title: m.title,
    folder: m.folder,
    root: m.root,
    loc,
    indexId: m.indexId,
    query: m.query,
    esas: m.esas
  }));
  return { ok: true };
}

/** Whether a case has a download history (documents recorded, or an entry in the record). */
async function caseHistoryState(caseHash) {
  const got = await readKept(STORAGE_KEYS.COMPLETED_INDEX).catch(() => ({}));
  const index = (got && got[STORAGE_KEYS.COMPLETED_INDEX]) || {};
  const items = index[caseHash] && index[caseHash].items;
  const { rec, unreadable } = await readCasesRecord();
  const entry = rec && rec.cases[caseHash] ? { h: caseHash, ...rec.cases[caseHash] } : null;
  return {
    ok: true,
    hasHistory: Boolean(entry) || Boolean(items && Object.keys(items).length > 0) || Boolean(unreadable),
    record: entry,
    unreadable: Boolean(unreadable)
  };
}

/*
 * Backup and restore (shared/backup.js). Only this worker reads the records for a backup and
 * writes a restore: the records sealed with the device key are opened here and the backup is sealed
 * with the user's password. A restore is written in one step: the records as they were are kept
 * first (sealed with the device key, in the folder store as RESTORE_JOURNAL); when a part of the
 * writing fails they are written back, and a restore cut off (the worker stopped, the browser closed)
 * is undone the next time this worker starts. The automatic backup keeps the key derived from its
 * password (it cannot be exported), never the password.
 */
const backupLib = globalThis.UyapDownloader.backup;
const { RUN_STATUS } = globalThis.UyapDownloader;
// The automatic backup's choices and state (no personal data: names of its files, Chrome's ids of
// them, times, a print of the stored records)
const BACKUP_PREFS_KEY = 'katip_otomatik_yedek_v1';
const BACKUP_STATE_KEY = 'katip_otomatik_yedek_durumu';
// What the page is told once: a restore was undone when this worker started
const RESTORE_NOTICE_KEY = 'katip_geri_yukleme_bildirimi';
const BACKUP_KEY_RECORD = 'yedek-anahtari';
const RESTORE_JOURNAL = 'geri-yukleme-oncesi';
const BACKUP_ALARM = 'katip-yedek';
const BACKUP_DOWNLOADS_FOLDER = 'Kâtip Yedekleri';

const katipVersion = () => chrome.runtime.getManifest().version;

/** The records that go into a backup, as they are stored. */
async function readBackupRaw() {
  const local = await chrome.storage.local.get(backupLib.ALL_KEYS);
  const personal = [];
  for (const prefix of backupLib.ALL_PREFIXES) {
    for (const e of await folderStore.personalEntries(prefix)) personal.push({ key: e.key, value: e.value });
  }
  return { local: local || {}, personal, known: await knownDocs.raw() };
}

/** The print of the records (backupLib.printOf), the comparison lists' own among them. */
const printOfRaw = (raw) => backupLib.printOf({ ...raw, local: { ...raw.local, ...((raw.known || []).length ? { [`${STORAGE_KEYS.KNOWN_DOCS}:kayitlar`]: raw.known } : {}) } });

/**
 * The records opened with the device key: { local, personal: [{ key, rec, secret } | { key, rec,
 * unreadable }], unreadable: { category: count }, unreadableKeys }.
 */
async function openBackupRaw(raw) {
  const opened = await backupLib.openRaw(raw, {
    open: (v) => secureStore.open(v),
    isSealed: (v) => secureStore.isSealed(v),
    unpackWatchList: (v) => secureStore.unpackWatchList(v)
  });
  // The comparison lists are kept in records of their own; a backup holds them as one value, as ever
  const { lists, lost } = await knownDocs.openAll(raw.known);
  const key = STORAGE_KEYS.KNOWN_DOCS;
  const at = (rec) => Number(rec && rec.at) || 0;
  const all = { ...(opened.local[key] || {}) };
  for (const [h, rec] of Object.entries(lists)) if (!all[h] || at(rec) >= at(all[h])) all[h] = rec;
  if (Object.keys(all).length) opened.local[key] = all;
  if (lost) {
    opened.unreadable.history = (opened.unreadable.history || 0) + lost;
    if (!opened.unreadableKeys.includes(key)) opened.unreadableKeys.push(key);
  }
  return opened;
}

const sumOf = (o) => Object.values(o || {}).reduce((a, b) => a + (Number(b) || 0), 0);

/**
 * A backup's bytes. With `password` a new salt (manual and safety backups), with `keyRec` the key of
 * the automatic backup. Records this profile's key cannot read are not in it: without
 * allowUnreadable the answer is { ok: false, code: 'UNREADABLE', unreadable } and nothing is made.
 */
async function makeBackup({ kind, password, keyRec, allowUnreadable, raw, withActivity = true }) {
  const read = raw || await readBackupRaw();
  // Told of what goes in, not of what the records are by the time the file is written
  const print = await printOfRaw(read);
  const opened = await openBackupRaw(read);
  if (sumOf(opened.unreadable) && !allowUnreadable) return { ok: false, code: 'UNREADABLE', unreadable: opened.unreadable };
  const payload = backupLib.buildPayload({ local: opened.local, personal: opened.personal.filter((e) => !e.unreadable) }, { appVersion: katipVersion() });
  // The activity log: its records as they are (encrypted) and its keyring; a segment with no
  // password wrap yet carries its seed inside the (encrypted) backup (the page warned)
  if (withActivity) {
    const chains = await activity.exportChains().catch(() => null);
    // Never left out silently: a backup the user asked for is not made, the automatic one tells it
    if (!chains && kind !== backupLib.KINDS.AUTO) return { ok: false, code: 'ACTIVITY', error: 'Etkinlik kaydı okunamadığı için yedek alınmadı. Yeniden denenmeli ya da etkinlik kaydı yedeğe alınmamalıdır.' };
    if (!chains) opened.unreadable.activity = 1;
    else if (chains.length) payload.activity = chains;
  }
  const opts = keyRec
    ? { key: keyRec.key, salt: keyRec.salt, iterations: keyRec.iterations, kind, appVersion: katipVersion() }
    : { password, kind, appVersion: katipVersion() };
  const bytes = await backupLib.encode(payload, opts);
  return { ok: true, bytes, print, name: backupLib.fileName(kind), counts: backupLib.countsOf(payload), unreadable: opened.unreadable };
}

/** Why a restore cannot start now ('' when it can): a download, a queue, a watch check or a hiding work goes on. */
const BUSY_RUN_STATUSES = Object.freeze([RUN_STATUS.SCANNING, RUN_STATUS.RUNNING, RUN_STATUS.PAUSED, RUN_STATUS.AWAITING_DECISION, RUN_STATUS.STOPPING]);

async function workUnderWay() {
  const q = await chrome.storage.session.get(QUEUE_KEY).catch(() => ({}));
  if (isQueueActive(q && q[QUEUE_KEY])) return 'Dava kuyruğu sürüyor ya da duraklatılmış. Geri yükleme, kuyruk bittikten ya da durdurulduktan sonra yapılabilir.';
  const { run } = await readWatchState().catch(() => ({ run: null }));
  if (run) return 'Dava takibi denetimi sürüyor. Geri yükleme, denetim bittikten sonra yapılabilir.';
  const hide = await readHideJob().catch(() => null);
  if ((await runsPutAway()).length) return 'UYAP sekmesinde ara vermiş bir indirme var. Geri yükleme, indirme bittikten ya da durdurulduktan sonra yapılabilir.';
  if (hideJobRunning(hide)) return 'Dava dosyası gizleme işi sürüyor. Geri yükleme, iş bittikten sonra yapılabilir.';
  const tabs = await chrome.tabs.query({ url: ADDRESS.TAB_PATTERN }).catch(() => []);
  for (const t of tabs || []) {
    const resp = await Promise.race([
      chrome.tabs.sendMessage(t.id, { type: MSG.PORTAL_SESSION }).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 2000))
    ]);
    const st = resp && resp.ok ? resp.state : null;
    // A download under way, paused or waiting for a choice; one that has ended (completed, stopped,
    // failed) and stays shown in the tab is no work under way
    if (st && BUSY_RUN_STATUSES.includes(st.runStatus)) return 'UYAP sekmesinde bir indirme sürüyor ya da duraklatılmış. Geri yükleme, indirme bittikten ya da durdurulduktan sonra yapılabilir.';
  }
  return '';
}

/**
 * fn while no record of a backup is being written by anything else: the books of notes and
 * reminders, the history, the record of downloaded cases, the long-path decisions, the watch and the
 * separate log of the reminders wait for it.
 */
function holdRecordWriters(fn) {
  return noteBook.exclusive(() => reminderBook.exclusive(() => withStorageLock(() => {
    const job = Promise.all([casesChain, namingChain, watchChain, reminderLogChain]).then(fn);
    const done = job.catch(() => {});
    casesChain = done;
    namingChain = done;
    watchChain = done;
    reminderLogChain = done;
    return job;
  })));
}

/** Writes the plan of a restore: personal records in one transaction, then the stored values in one call. */
async function writeRestorePlan(plan) {
  const { [STORAGE_KEYS.KNOWN_DOCS]: known, ...local } = plan.local || {};
  notWhileWiping();
  if (known !== undefined) await knownDocs.replaceAll(known);
  const { sets, removes, puts, dels } = await backupLib.storedOf({ ...plan, local }, {
    sealVerified: (v) => secureStore.sealVerified(v),
    packWatchList: (v) => secureStore.packWatchList(v)
  });
  await folderStore.personalApply(puts, dels);
  if (Object.keys(sets).length) await chrome.storage.local.set(sets);
  if (removes.length) await chrome.storage.local.remove(removes);
}

/** The records written back as they were before a restore (raw as readBackupRaw read them). */
async function writeBackRaw(raw) {
  notWhileWiping();
  const keep = new Set(raw.personal.map((e) => e.key));
  const dels = [];
  for (const prefix of backupLib.ALL_PREFIXES) {
    for (const e of await folderStore.personalEntries(prefix)) if (!keep.has(e.key)) dels.push(e.key);
  }
  await folderStore.personalApply(raw.personal.map((e) => ({ key: e.key, value: e.value })), dels);
  // (None in what an earlier version read before its restore: its one value is among the local ones)
  await knownDocs.putBack(raw.known);
  const sets = {};
  const removes = [];
  for (const key of backupLib.ALL_KEYS) {
    if (raw.local[key] === undefined) removes.push(key);
    else sets[key] = raw.local[key];
  }
  if (Object.keys(sets).length) await chrome.storage.local.set(sets);
  if (removes.length) await chrome.storage.local.remove(removes);
}

/** A few tries of a write that must not be left undone. */
async function insist(fn, times = 4) {
  for (let i = 1; ; i += 1) {
    try {
      return await fn();
    } catch (err) {
      if (i >= times) throw err;
      await new Promise((resolve) => setTimeout(resolve, 150 * i));
    }
  }
}

/**
 * A restore cut off before it ended is undone (once, when this worker starts). Whoever writes a record
 * waits for it: what is written meanwhile would be taken for a part of that restore and lost.
 */
const restoreRecovery = Promise.resolve().then(() => holdRecordWriters(async () => {
  const journal = await folderStore.idbGet(RESTORE_JOURNAL).catch(() => null);
  if (!journal || !journal.sealed) return false;
  try {
    const before = await secureStore.open(journal.sealed);
    await insist(() => writeBackRaw(before));
    await chrome.storage.local.set({ [RESTORE_NOTICE_KEY]: { at: Date.now(), undone: true, startedAt: Number(journal.at) || 0 } });
  } catch (err) {
    await chrome.storage.local.set({ [RESTORE_NOTICE_KEY]: { at: Date.now(), undone: false, error: String((err && err.message) || err).slice(0, 300) } });
    return false;
  }
  await insist(() => folderStore.idbDelete(RESTORE_JOURNAL)).catch(() => {});
  return true;
})).then((undone) => {
  if (!undone) return;
  // The alarms and the badge were made from the records of the restore cut off
  watchUnreadable = false;
  reminderTick().catch(() => {});
  refreshWatchBadge().catch(() => {});
}).catch(() => {});

/** The page's request: the backup's categories it chose, the mode, the password; the safety backup was saved. */
let restoring = 0;
async function restoreBackup(m) {
  if (resetUnderWay || wiping) return { ok: false, code: 'BUSY', error: 'Tüm veriler sıfırlanıyor. Geri yükleme başlatılmadı.' };
  restoring += 1;
  try {
    return await restoreFrom(m);
  } finally {
    restoring -= 1;
  }
}

async function restoreFrom(m) {
  await restoreRecovery;
  if (m.safetySaved !== true) return { ok: false, error: 'Geri yüklemeden önce güvenlik yedeği kaydedilmelidir.' };
  const busy = await workUnderWay();
  if (busy) return { ok: false, code: 'BUSY', error: busy };
  let payload;
  try {
    ({ payload } = await backupLib.decode(backupLib.fromBase64(m.data), String(m.password || ''), katipVersion()));
  } catch (err) {
    return { ok: false, code: err.code || 'BAD_DATA', error: err.message };
  }
  const unknown = backupLib.unknownOf(payload);
  if (unknown.length && m.acceptUnknown !== true) return { ok: false, code: 'UNKNOWN', unknown: unknown.length, error: `Yedekte tanınmayan ${unknown.length} kayıt var.` };
  const categories = (Array.isArray(m.categories) ? m.categories : []).filter((id) => backupLib.CATEGORY_IDS.includes(id));
  // The activity log is only ever added to: never deleted, replaced or merged
  const wantActivity = Array.isArray(m.categories) && m.categories.includes(backupLib.ACTIVITY_CATEGORY.id) && Array.isArray(payload.activity) && payload.activity.length > 0;
  if (!categories.length && !wantActivity) return { ok: false, error: 'Geri yüklenecek bir bölüm seçilmedi.' };
  const mode = m.mode === 'replace' ? 'replace' : 'merge';
  // Lines of the reminders' log waiting for the separate file are written first (see below).
  await writeReminderLogFile().catch(() => {});
  const plan = await holdRecordWriters(async () => {
    const raw = await readBackupRaw();
    const current = await openBackupRaw(raw);
    const p = backupLib.planRestore(current, payload, { mode, categories });
    await folderStore.idbPut(RESTORE_JOURNAL, { at: Date.now(), sealed: await secureStore.seal(raw) });
    try {
      await writeRestorePlan(p);
    } catch (err) {
      try {
        await insist(() => writeBackRaw(raw));
      } catch {
        // Left in the journal: undone when the worker starts again.
        throw new Error(`Geri yükleme yazılamadı ve önceki durum henüz geri alınamadı; Kâtip yeniden başladığında geri alınacak. (${(err && err.message) || err})`);
      }
      await insist(() => folderStore.idbDelete(RESTORE_JOURNAL)).catch(() => {});
      throw new Error(`Geri yükleme yazılamadı; hiçbir şey değiştirilmedi. (${(err && err.message) || err})`);
    }
    // Left there, it would undo this restore at the next start
    await insist(() => folderStore.idbDelete(RESTORE_JOURNAL)).catch(() => insist(() => folderStore.idbPut(RESTORE_JOURNAL, { at: Date.now(), done: true })));
    return p;
  });
  await afterRestore(plan);
  const activityResult = wantActivity ? await activity.importChains(payload.activity).catch((err) => ({ ok: false, error: err && err.message })) : null;
  return { ok: true, mode: plan.mode, stats: plan.stats, skipped: unknown.length, activity: activityResult };
}

/** Everything that follows the records: the counts and lists of the open pages, the alarms, the badge. */
async function afterRestore(plan) {
  watchUnreadable = false;
  // The lines of the reminders' log that came from the backup are not written into the separate file
  // again (it may hold them already); when lines of this computer still wait for it, nothing is skipped.
  const restoredLog = plan.put.filter((e) => e.key.startsWith(backupLib.PERSONAL_PREFIX.REMINDER_LOG)).map((e) => e.key).sort();
  if (restoredLog.length) {
    const st = await reminderLogFileState().catch(() => null);
    const got = await chrome.storage.local.get(REMINDER_LOG_CURSOR_KEY).catch(() => ({}));
    const cursor = (got && got[REMINDER_LOG_CURSOR_KEY]) || '';
    const restored = new Set(restoredLog);
    const waitingOwn = st && st.on
      ? (await reminderBook.log({ after: cursor, limit: 100000 }).catch(() => ({ entries: [] }))).entries.some((e) => !restored.has(e.key))
      : false;
    const last = restoredLog[restoredLog.length - 1];
    if (!waitingOwn && last > cursor) await chrome.storage.local.set({ [REMINDER_LOG_CURSOR_KEY]: last }).catch(() => {});
  }
  notesChanged();
  remindersChanged();
  reminderTick().catch(() => {});
  refreshWatchBadge().catch(() => {});
  chrome.runtime.sendMessage({ type: MSG.BACKUP_CHANGED }).catch(() => {});
}

/** What a backup file holds and what a restore would do with it here (nothing is written). */
async function previewBackup(m) {
  let header;
  let payload;
  try {
    ({ header, payload } = await backupLib.decode(backupLib.fromBase64(m.data), String(m.password || ''), katipVersion()));
  } catch (err) {
    return { ok: false, code: err.code || 'BAD_DATA', error: err.message };
  }
  const current = await openBackupRaw(await readBackupRaw());
  return {
    ok: true,
    header: { kind: header.kind, appVersion: header.appVersion },
    createdAt: Number(payload.createdAt) || 0,
    preview: backupLib.preview(current, payload),
    activity: backupLib.activityCounts(payload.activity),
    unreadableHere: current.unreadable,
    busy: await workUnderWay()
  };
}

/* ---------- the automatic backup ---------- */

async function readAutoBackup() {
  const got = await chrome.storage.local.get([BACKUP_PREFS_KEY, BACKUP_STATE_KEY]).catch(() => ({}));
  return { prefs: backupLib.cleanAutoPrefs(got && got[BACKUP_PREFS_KEY]), state: backupLib.cleanAutoState(got && got[BACKUP_STATE_KEY]) };
}

async function saveAutoState(state) {
  await chrome.storage.local.set({ [BACKUP_STATE_KEY]: backupLib.cleanAutoState(state) });
}

const BACKUP_RETRY_MS = 60 * 60 * 1000;

/**
 * One alarm, once, at the moment the automatic backup is due (as the watch's and the reminders'):
 * an hour after a failed one (the folder's permission, mostly), a minute from now when it is overdue.
 */
async function scheduleBackupAlarm() {
  if (!chrome.alarms) return;
  const { prefs, state } = await readAutoBackup();
  if (!prefs.on) {
    await chrome.alarms.clear(BACKUP_ALARM).catch(() => {});
    return;
  }
  const due = backupLib.autoDueAt(prefs, state);
  const retry = state.errorAt ? state.errorAt + BACKUP_RETRY_MS : 0;
  const when = Math.max(Date.now() + 60 * 1000, retry || due || 0);
  await chrome.alarms.create(BACKUP_ALARM, { when }).catch(() => {});
}

/** Writes a file of the automatic backup where it was chosen; { ok, name, id } or { ok: false, code, error }. */
async function writeAutoBackupFile(place, name, bytes) {
  await ensureWriterDocument();
  const data = backupLib.toBase64(bytes);
  if (place === 'downloads') {
    const res = await chrome.runtime.sendMessage({
      target: folderStore.WRITER_TARGET,
      action: 'saveDownload',
      relPath: `${BACKUP_DOWNLOADS_FOLDER}/${name}`,
      dataUrl: `data:application/octet-stream;base64,${data}`,
      mime: 'application/octet-stream'
    }).catch((err) => ({ ok: false, error: err && err.message }));
    if (!res || !res.ok) return { ok: false, code: (res && res.code) || 'WRITE_FAILED', error: (res && res.error) || 'Yedek Chrome indirme klasörüne kaydedilemedi.' };
    const final = String(res.path || '').split(/[\\/]/).pop();
    return { ok: true, name: backupLib.isAutoName(final) ? final : name, id: res.downloadId };
  }
  const res = await chrome.runtime.sendMessage({ target: folderStore.WRITER_TARGET, action: 'saveBackup', key: folderStore.FOLDER_KEYS.BACKUP, name, data })
    .catch((err) => ({ ok: false, error: err && err.message }));
  if (!res || !res.ok) return { ok: false, code: (res && res.code) || 'WRITE_FAILED', error: (res && res.error) || 'Yedek seçilen klasöre yazılamadı.' };
  return { ok: true, name: res.name, id: 0 };
}

/** Removes an old file of the automatic backup (only one Kâtip recorded writing); true when it is gone. */
async function removeAutoBackupFile(f) {
  if (!backupLib.isAutoName(f.name)) return false;
  if (f.place === 'downloads') {
    if (!f.id) return true;
    const found = (await chrome.downloads.search({ id: f.id }).catch(() => []))[0];
    if (!found || found.exists === false) {
      if (found) await chrome.downloads.erase({ id: f.id }).catch(() => {});
      return true;
    }
    if (String(found.filename || '').split(/[\\/]/).pop() !== f.name) return true;
    try {
      await chrome.downloads.removeFile(f.id);
      await chrome.downloads.erase({ id: f.id }).catch(() => {});
      return true;
    } catch {
      return false;
    }
  }
  await ensureWriterDocument();
  const res = await chrome.runtime.sendMessage({ target: folderStore.WRITER_TARGET, action: 'removeBackup', key: folderStore.FOLDER_KEYS.BACKUP, name: f.name }).catch(() => null);
  return Boolean(res && res.ok);
}

/**
 * The automatic backup, when due (force: the user asked for it now, or it was just turned on). Not
 * taken when the data is as at the last one. One run at a time.
 */
let autoBackupChain = Promise.resolve();
function runAutoBackup(opts = {}) {
  const job = autoBackupChain.then(async () => {
    try {
      return await autoBackupOnce(opts);
    } finally {
      await scheduleBackupAlarm().catch(() => {});
    }
  });
  autoBackupChain = job.catch(() => {});
  return job;
}

/**
 * A folder's permission was given on a page; Chrome's answer may have opened the others too. What waited
 * for them is written (an automatic backup that failed for it, the activity log's copy, the reminders'
 * separate log), and the open pages look at the folders again, before and after.
 */
async function foldersRenewed() {
  const tell = () => chrome.runtime.sendMessage({ type: MSG.FOLDERS_CHANGED }).catch(() => {});
  tell();
  await Promise.allSettled([
    runAutoBackup({ force: true, after: 'FOLDER_PERMISSION' }),
    flushActivityFolder(),
    writeReminderLogFile()
  ]);
  tell();
}

async function autoBackupOnce({ force = false, after = '' } = {}) {
  await restoreRecovery;
  if (!(await agreementAccepted())) return { ok: false, needsAgreement: true, error: AGREEMENT_REQUIRED_MESSAGE };
  const { prefs, state } = await readAutoBackup();
  if (!prefs.on) return { ok: false, error: 'Otomatik yedek kapalı.' };
  // after: only when the last one failed for that (looked at here, in turn: told twice, it is taken once)
  if (after && (prefs.place !== 'folder' || state.errorCode !== after)) return { ok: true, skipped: 'notDue' };
  const now = Date.now();
  if (!force && !backupLib.isAutoDue(prefs, state, now)) return { ok: true, skipped: 'notDue' };
  const keyRec = await folderStore.idbGet(BACKUP_KEY_RECORD).catch(() => null);
  if (!keyRec || !keyRec.key) {
    await saveAutoState({ ...state, error: 'Otomatik yedeğin anahtarı bu bilgisayarda bulunamadı. Otomatik yedek, parola girilerek yeniden açılmalıdır.', errorCode: 'NO_KEY', errorAt: now });
    if (!force) updateWork({ type: 'result', tone: 'error', about: 'backup', text: 'Otomatik yedek alınamadı: yedeğin anahtarı bulunamadı; otomatik yedek yeniden açılmalıdır.' }).catch(() => {});
    chrome.runtime.sendMessage({ type: MSG.BACKUP_CHANGED }).catch(() => {});
    return { ok: false, code: 'NO_KEY' };
  }
  const raw = await readBackupRaw();
  const print = await printOfRaw(raw);
  if (!force && state.print && print === state.print) {
    await saveAutoState({ ...state, checkedAt: now, error: '', errorCode: '', errorAt: 0 });
    return { ok: true, skipped: 'unchanged' };
  }
  const made = await makeBackup({ kind: backupLib.KINDS.AUTO, keyRec, allowUnreadable: true, raw });
  const wrote = await writeAutoBackupFile(prefs.place, made.name, made.bytes);
  if (!wrote.ok) {
    await saveAutoState({ ...state, error: wrote.error, errorCode: wrote.code, errorAt: now });
    if (!force) updateWork({ type: 'result', tone: 'error', about: 'backup', text: wrote.code === 'FOLDER_PERMISSION' ? 'Otomatik yedek alınamadı: yedek klasörünün izni yenilenmeli.' : 'Otomatik yedek alınamadı.' }).catch(() => {});
    chrome.runtime.sendMessage({ type: MSG.BACKUP_CHANGED }).catch(() => {});
    logActivity({ y: activityLib.WHO.AUTO, k: 'yedek', o: 'otomatik-yedek-alinamadi', m: 'Otomatik yedek alınamadı', s: 'hata', kod: String(wrote.code || '') });
    return { ok: false, code: wrote.code, error: wrote.error };
  }
  let next = { ...state, lastAt: now, checkedAt: now, print, error: '', errorCode: '', errorAt: 0, unreadable: sumOf(made.unreadable), files: [...state.files, { name: wrote.name, id: wrote.id || 0, at: now, place: prefs.place, lacks: sumOf(made.unreadable) > 0 }] };
  for (const f of backupLib.filesToPrune(next, prefs.keep)) {
    if (await removeAutoBackupFile(f)) next = { ...next, files: backupLib.withoutFile(next.files, f) };
  }
  await saveAutoState(next);
  await noteBackupTaken('otomatik', print);
  logActivity({ y: activityLib.WHO.AUTO, k: 'yedek', o: 'otomatik-yedek-alindi', m: 'Otomatik yedek alındı', a: { ad: wrote.name, yer: prefs.place, okunamayan: sumOf(made.unreadable) || undefined }, s: 'tamam' });
  chrome.runtime.sendMessage({ type: MSG.BACKUP_CHANGED }).catch(() => {});
  return { ok: true, name: wrote.name, place: prefs.place };
}

/** The page's choices of the automatic backup: on/off, password (when turned on or changed), how often, how many, where. */
async function setAutoBackup(m) {
  const { prefs } = await readAutoBackup();
  const next = backupLib.cleanAutoPrefs({
    ...prefs,
    ...(m.freq !== undefined ? { freq: m.freq } : {}),
    ...(m.keep !== undefined ? { keep: m.keep } : {}),
    ...(m.place !== undefined ? { place: m.place } : {}),
    on: m.on === undefined ? prefs.on : m.on === true
  });
  if (next.on) {
    if (typeof m.password === 'string' && m.password) {
      // The automatic backup is encrypted with the Kâtip password
      const pw = await passwordState();
      if (!pw.set) return { ok: false, code: 'NO_KATIP_PASSWORD', error: 'Önce Ayarlar › Gelişmiş’ten Kâtip parolası belirlenmelidir.' };
      if (!(await checkKatipPassword(m.password))) return { ok: false, code: 'WRONG_PASSWORD', error: katipPassword.TEXTS.WRONG };
      await activity.adoptPassword(m.password);
      const salt = backupLib.newSalt();
      const key = await backupLib.deriveKey(m.password, salt, backupLib.ITERATIONS);
      await folderStore.idbPut(BACKUP_KEY_RECORD, { key, salt, iterations: backupLib.ITERATIONS, at: Date.now() });
    } else if (!(await folderStore.idbGet(BACKUP_KEY_RECORD).catch(() => null))) {
      return { ok: false, error: 'Otomatik yedeğin parolası girilmelidir.' };
    }
    if (next.place === 'folder') {
      const rec = await folderStore.loadFolderRecord(folderStore.FOLDER_KEYS.BACKUP).catch(() => null);
      if (!rec || !rec.handle) return { ok: false, error: 'Yedeklerin kaydedileceği klasör seçilmelidir.' };
    }
    if (!prefs.on) next.since = Date.now();
  } else {
    // The key goes with it; the files already written stay where they are.
    await folderStore.idbDelete(BACKUP_KEY_RECORD).catch(() => {});
  }
  await chrome.storage.local.set({ [BACKUP_PREFS_KEY]: next });
  await scheduleBackupAlarm();
  let run = null;
  if (next.on && (!prefs.on || m.runNow === true)) run = await runAutoBackup({ force: true });
  chrome.runtime.sendMessage({ type: MSG.BACKUP_CHANGED }).catch(() => {});
  return { ok: true, run, auto: await autoBackupInfo() };
}

async function autoBackupInfo() {
  const { prefs, state } = await readAutoBackup();
  return { prefs, state: { ...state, print: '' }, dueAt: backupLib.autoDueAt(prefs, state), hasKey: Boolean(await folderStore.idbGet(BACKUP_KEY_RECORD).catch(() => null)) };
}

/** What the Yedekleme page shows: what would go into a backup, the automatic backup, a restore undone. */
async function backupSummary() {
  await restoreRecovery;
  const opened = await openBackupRaw(await readBackupRaw());
  const got = await chrome.storage.local.get(RESTORE_NOTICE_KEY).catch(() => ({}));
  return {
    ok: true,
    counts: backupLib.countsOf({ local: opened.local, personal: opened.personal.filter((e) => !e.unreadable) }),
    unreadable: opened.unreadable,
    auto: await autoBackupInfo(),
    restoreNotice: (got && got[RESTORE_NOTICE_KEY]) || null,
    version: katipVersion(),
    activity: backupLib.activityCounts((await activity.info().catch(() => ({ chains: [] }))).chains.map((c) => ({ records: { length: c.count } }))),
    activityUnwrapped: await activity.hasUnwrapped().catch(() => false),
    password: await passwordState()
  };
}

/* ---------- The activity log, the Kâtip password, resetting, the diagnostics file ---------- */

const activityLib = globalThis.UyapDownloader.activityLog;
const katipPassword = globalThis.UyapDownloader.katipPassword;
const diagnosticsLib = globalThis.UyapDownloader.diagnostics;
// The folder copy of the log: { on, z, n (next record to write), keyring (hash of the keyring file
// written), reader (Kâtip version of the reader written), error, at }
const ACTIVITY_FOLDER_KEY = 'katip_etkinlik_klasor_v1';
// The last backup known here, for "Tüm verileri sıfırla": { at, kind, print }
const LAST_BACKUP_KEY = 'katip_son_yedek';
// A reset under way (finished when the worker starts again if it was cut off)
const RESET_KEY = 'katip_sifirlama';

let activityNotifyTimer = 0;
function activityChanged() {
  flushActivityFolderSoon();
  if (activityNotifyTimer) return;
  activityNotifyTimer = setTimeout(() => {
    activityNotifyTimer = 0;
    chrome.runtime.sendMessage({ type: MSG.ACTIVITY_CHANGED }).catch(() => {});
  }, 1000);
}

const activity = globalThis.UyapDownloader.activityWriter.createActivityWriter({
  lib: activityLib,
  store: folderStore,
  secure: secureStore,
  storage: chrome.storage.local,
  version: katipVersion,
  onChange: activityChanged
});

/**
 * A line of the activity log, when the log is on and the agreement accepted. The caller never waits
 * for it and is never stopped by it.
 */
function logActivity(entry) {
  const job = agreementAccepted().then((yes) => (yes ? activity.append(entry) : null));
  job.catch(() => {});
  return job;
}

/** A line given by a page of Kâtip or a UYAP tab: only the fields of a line, cleaned. */
function activityFromSender(m, sender) {
  const e = m && typeof m.entry === 'object' && m.entry ? m.entry : {};
  const fromPortal = sender && sender.tab && isSupportedPortalUrl(sender.tab.url || '');
  const kinds = ['arayuz', 'indirme', 'uretim', 'portal', 'durusma', 'takip', 'hata', 'ayar', 'izin', 'kisisel', 'yedek', 'gizleme', 'guvenlik', 'katip'];
  const y = Object.values(activityLib.WHO).includes(e.y) ? e.y : activityLib.WHO.USER;
  return {
    y,
    k: kinds.includes(e.k) ? e.k : 'arayuz',
    o: e.o,
    m: e.m,
    yer: fromPortal ? `portal:${String(e.yer || '').replace(/^portal:/, '').slice(0, 40)}` : String(e.yer || ''),
    dava: e.dava,
    a: e.a,
    s: e.s,
    kod: e.kod ? diagnosticsLib.scrub(e.kod) : ''
  };
}

/* The folder copy */

let activityFolderChain = Promise.resolve();
let activityFolderTimer = 0;
// The reader in the folder is compared with Kâtip's own now and then, and when the user asks to write now:
// it asks for the Kâtip password, and whoever can write into the folder could have changed it
const READER_CHECK_MS = 10 * 60 * 1000;
let readerCheckedAt = 0;
// The keyring file could not be read the last time: it is read again with the next record
let keyringLookAgain = false;

async function readActivityFolder() {
  const got = await chrome.storage.local.get(ACTIVITY_FOLDER_KEY).catch(() => ({}));
  const f = (got && got[ACTIVITY_FOLDER_KEY]) || {};
  return { on: f.on === true, z: String(f.z || ''), n: Number.isInteger(f.n) && f.n >= 0 ? f.n : 0, keyring: String(f.keyring || ''), reader: String(f.reader || ''), error: String(f.error || ''), at: Number(f.at) || 0, readerChangedAt: Number(f.readerChangedAt) || 0 };
}

function flushActivityFolderSoon() {
  if (activityFolderTimer) return;
  activityFolderTimer = setTimeout(() => {
    activityFolderTimer = 0;
    flushActivityFolder().catch(() => {});
  }, 3000);
}

async function packagedText(path) {
  const resp = await fetch(chrome.runtime.getURL(path));
  if (!resp.ok) throw new Error(`${path} okunamadı.`);
  return resp.text();
}

/** The offline reader: the page with the log's module and the reader's script inside it (one file). */
async function activityReaderHtml() {
  const [page, lib, ui, css] = await Promise.all([
    packagedText('src/activity/okuyucu-kalibi.html.txt'),
    packagedText('src/shared/activity-log.js'),
    packagedText('src/activity/reader-ui.js'),
    packagedText('src/activity/activity.css')
  ]);
  const safe = (js) => js.replace(/<\/script/gi, '<\\/script');
  return page.replace('/*ETKINLIK_KAYDI_MODULU*/', () => safe(lib)).replace('/*OKUYUCU_ARAYUZU*/', () => safe(ui)).replace('/*OKUYUCU_STILI*/', () => css.replace(/<\/style/gi, '')).replace('{{SURUM}}', katipVersion());
}

/**
 * Writes what the chosen folder lacks: the reader and the format (with each new version of Kâtip),
 * the keyring (when it changed, and now and then; only password wraps, and what the file holds for
 * other chains is kept), then the records of the chain written now
 * that are not there yet, at the end of the month's file. Without the folder's permission the
 * records wait here and are written once it is given: nothing is lost, nothing written twice.
 */
function flushActivityFolder({ checkReader = false } = {}) {
  const job = activityFolderChain.then(async () => {
    const f = await readActivityFolder();
    if (!f.on) return { ok: true, off: true };
    const st = await activity.readState();
    if (!st.z) return { ok: true };
    const save = (patch) => chrome.storage.local.set({ [ACTIVITY_FOLDER_KEY]: { ...f, ...patch } });
    await ensureWriterDocument();
    const call = (action, name, text, extra = {}) => chrome.runtime.sendMessage({ target: 'katip-writer', action, key: folderStore.FOLDER_KEYS.ACTIVITY, name, text, ...extra })
      .catch((err) => ({ ok: false, error: err && err.message }));
    const failed = async (res) => {
      Object.assign(f, { error: (res && res.error) || 'Etkinlik kaydı klasöre yazılamadı.', at: Date.now() });
      await save({});
      return { ok: false, error: f.error };
    };
    // The folder is looked at again now and then: what someone else wrote there is not known otherwise
    const look = f.reader !== katipVersion() || checkReader || keyringLookAgain || Date.now() - readerCheckedAt > READER_CHECK_MS;
    if (f.reader !== katipVersion()) {
      let r = await call('activityWrite', activityLib.FILE_NAMES.READER, await activityReaderHtml());
      if (r && r.ok) r = await call('activityWrite', activityLib.FILE_NAMES.FORMAT, await packagedText('src/activity/etkinlik-kaydi-bicimi.txt'));
      if (!r || !r.ok) return failed(r);
      f.reader = katipVersion();
      readerCheckedAt = Date.now();
      await save({});
    } else if (checkReader || Date.now() - readerCheckedAt > READER_CHECK_MS) {
      const r = await call('activityWrite', activityLib.FILE_NAMES.READER, await activityReaderHtml(), { check: true });
      if (!r || !r.ok) return failed(r);
      readerCheckedAt = Date.now();
      if (r.changed) {
        f.readerChangedAt = Date.now();
        await save({});
        logActivity({ y: activityLib.WHO.KATIP, k: 'guvenlik', o: 'okuyucu-degismis', m: 'Klasördeki okuyucu sayfa Kâtip’in yazdığından farklıydı; yeniden yazıldı', yer: 'arka-plan' });
      }
    }
    // The keyrings of every chain of this profile (one taken from a backup may have its records in the
    // folder from before), and with them what the file holds for chains that are not this profile's: a
    // chain written before the extension was taken out and put in again, or by another profile. Written
    // over, their records in the folder could not be opened with the right password any more.
    // (A copy kept apart, “<z>~…”, is not written: its records bear the name of the chain it was copied
    // from, whose keyring would be taken for it.)
    const own = [];
    const taken = [];
    for (const c of st.chains) {
      if (c.kaynak === 'bu') own.push(await activity.keyring(c.z));
      else if (!c.z.includes('~')) taken.push(await activity.keyring(c.z));
    }
    const krOwn = JSON.stringify([own, taken]);
    const krHash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(krOwn))), (b) => b.toString(16).padStart(2, '0')).join('');
    if (krHash !== f.keyring || look) {
      const there = await call('activityRead', activityLib.FILE_NAMES.KEYRING);
      // A file that could not be read is not taken for one that is not there: nothing is written over it,
      // and it is read again with the next record
      keyringLookAgain = !there || !there.ok;
      if (keyringLookAgain) return failed(there);
      const krText = activityLib.keyringFileText(own, there.text, taken);
      if (krText !== there.text) {
        // No file is written that could not be read back
        if (new TextEncoder().encode(krText).length > activityLib.KEYRING_FILE_MAX) return failed({ error: 'Etkinlik kaydının anahtarlığı klasördeki dosyaya sığmıyor; dosya yazılmadı.' });
        const r = await call('activityWrite', activityLib.FILE_NAMES.KEYRING, krText);
        if (!r || !r.ok) return failed(r);
      }
      if (krHash !== f.keyring) {
        f.keyring = krHash;
        await save({});
      }
    }
    if (f.z !== st.z) Object.assign(f, { z: st.z, n: 0 });
    let written = 0;
    for (;;) {
      const recs = await activity.records(st.z, f.n, 2000);
      if (!recs.length) break;
      const r = await call('activityAppend', activityLib.monthFileName(Date.now()), recs.map(activityLib.recordLine).join(''));
      if (!r || !r.ok) return failed(r);
      f.n = recs[recs.length - 1].n + 1;
      written += recs.length;
      await save({ error: '', at: Date.now() });
      if (recs.length < 2000) break;
    }
    if (f.error) await save({ error: '' });
    return { ok: true, written };
  });
  activityFolderChain = job.catch(() => {});
  return job;
}

/** The log's state for the pages: chains, segments, counts, the password, the folder copy. */
async function activityInfo() {
  const [info, pw, folder, rec] = await Promise.all([
    activity.info(),
    passwordState(),
    readActivityFolder(),
    folderStore.loadFolderRecord(folderStore.FOLDER_KEYS.ACTIVITY).catch(() => null)
  ]);
  const waiting = folder.on && info.z ? Math.max(0, ((info.chains.find((c) => c.current) || {}).count || 0) - (folder.z === info.z ? folder.n : 0)) : 0;
  let size = 0;
  try {
    const est = await navigator.storage.estimate();
    size = Number(est && est.usage) || 0;
  } catch {
    size = 0;
  }
  return {
    ok: true,
    ...info,
    text: info.supported ? '' : activityLib.TEXTS.UNSUPPORTED,
    password: pw,
    folder: { on: folder.on, chosen: Boolean(rec && rec.handle), name: rec && rec.handle ? rec.handle.name : '', waiting, error: folder.error, at: folder.at, readerChangedAt: folder.readerChangedAt },
    size
  };
}

/* The Kâtip password */

async function readVerifier() {
  return folderStore.idbGet(katipPassword.RECORD).catch(() => null);
}

async function passwordState() {
  const v = await readVerifier();
  return { set: katipPassword.isVerifier(v), at: v && v.at ? v.at : 0 };
}

async function checkKatipPassword(password) {
  const v = await readVerifier();
  return katipPassword.isVerifier(v) && katipPassword.check(v, String(password || ''));
}

/** The automatic backup's key from the (new) password, when the automatic backup is on. */
async function rekeyAutoBackup(password) {
  const { prefs } = await readAutoBackup();
  if (!prefs.on) return false;
  const salt = backupLib.newSalt();
  const key = await backupLib.deriveKey(password, salt, backupLib.ITERATIONS);
  await folderStore.idbPut(BACKUP_KEY_RECORD, { key, salt, iterations: backupLib.ITERATIONS, at: Date.now() });
  chrome.runtime.sendMessage({ type: MSG.BACKUP_CHANGED }).catch(() => {});
  return true;
}

/** The automatic backups Kâtip knows of (they stay with the old password). */
async function knownAutoBackups() {
  const { state } = await readAutoBackup();
  return (state.files || []).map((f) => ({ name: f.name, at: f.at, place: f.place }));
}

const pwLine = (o, m, s = 'tamam') => ({ y: activityLib.WHO.USER, k: 'guvenlik', o, m, s });

async function setPassword(m) {
  if ((await passwordState()).set) return { ok: false, error: 'Kâtip parolası zaten belirlenmiş; “Parolayı değiştir” kullanılmalıdır.' };
  const bad = katipPassword.checkNew(m.password, m.again);
  if (bad) return { ok: false, error: bad };
  await folderStore.idbPut(katipPassword.RECORD, await katipPassword.makeVerifier(m.password));
  await activity.adoptPassword(m.password);
  const rekeyed = await rekeyAutoBackup(m.password);
  logActivity(pwLine('parola-belirlendi', 'Kâtip parolası belirlendi'));
  activityChanged();
  return { ok: true, password: await passwordState(), rekeyed };
}

async function changePassword(m) {
  if (!(await checkKatipPassword(m.old))) {
    logActivity(pwLine('parola-degistirilemedi', 'Kâtip parolası değiştirilemedi: eski parola yanlış', 'hata'));
    return { ok: false, error: 'Şimdiki Kâtip parolası yanlış.' };
  }
  const bad = katipPassword.checkNew(m.password, m.again) || (m.password === m.old ? katipPassword.TEXTS.SAME : '');
  if (bad) return { ok: false, error: bad };
  const res = await activity.changePassword(m.old, m.password);
  await folderStore.idbPut(katipPassword.RECORD, await katipPassword.makeVerifier(m.password));
  const rekeyed = await rekeyAutoBackup(m.password);
  logActivity({ ...pwLine('parola-degistirildi', 'Kâtip parolası değiştirildi'), a: { kesim: res.rewrapped } });
  activityChanged();
  return { ok: true, password: await passwordState(), rekeyed, backups: await knownAutoBackups() };
}

async function forgotPassword(m) {
  const bad = katipPassword.checkNew(m.password, m.again);
  if (bad) return { ok: false, error: bad };
  await folderStore.idbPut(katipPassword.RECORD, await katipPassword.makeVerifier(m.password));
  const res = await activity.forgotPassword(m.password, { ...pwLine('parola-unutuldu', 'Kâtip parolası unutuldu; yeni parola belirlendi, kayıt yeni bir kesimle sürüyor') });
  // Seeds kept with the device key (no password yet, or from a backup) take the new password too
  await activity.adoptPassword(m.password);
  const rekeyed = await rekeyAutoBackup(m.password);
  activityChanged();
  return { ok: true, password: await passwordState(), segment: res.segment, rekeyed, backups: await knownAutoBackups() };
}

/** The downloads whose page is another work's now: no UYAP tab tells of them. */
async function runsPutAway() {
  const work = (await chrome.storage.session.get(workOrder.WORK_KEY).catch(() => ({})))[workOrder.WORK_KEY];
  return workOrder.isValid(work) ? work.jobs.filter((j) => j.kept && j.kind === workOrder.KIND.DOWNLOAD) : [];
}

/* Resetting */

/** What runs now and would be stopped; blocker: what cannot be stopped (the hiding work). */
async function runningWork() {
  const list = [];
  const q = await chrome.storage.session.get(QUEUE_KEY).catch(() => ({}));
  if (isQueueActive(q && q[QUEUE_KEY])) list.push('Dava kuyruğu');
  const { run } = await readWatchState().catch(() => ({ run: null }));
  if (run) list.push('Dava takibi denetimi');
  const tabs = await chrome.tabs.query({ url: ADDRESS.TAB_PATTERN }).catch(() => []);
  for (const t of tabs || []) {
    const resp = await Promise.race([
      chrome.tabs.sendMessage(t.id, { type: MSG.PORTAL_SESSION }).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 2000))
    ]);
    const st = resp && resp.ok ? resp.state : null;
    if (st && st.runStatus && ![RUN_STATUS.IDLE, RUN_STATUS.COMPLETED, RUN_STATUS.COMPLETED_WITH_ERRORS, RUN_STATUS.STOPPED, RUN_STATUS.ERROR].includes(st.runStatus)) {
      list.push('UYAP sekmesinde indirme');
      break;
    }
  }
  if (!list.includes('UYAP sekmesinde indirme') && (await runsPutAway()).length) list.push('UYAP sekmesinde indirme');
  const hide = await readHideJob().catch(() => null);
  const blocker = hideJobRunning(hide) ? 'Dosya gizleme işi sürüyor. Portalda yarıda bırakılırsa davalar karışık durumda kalabileceğinden bu iş durdurulmaz; sıfırlama, iş bittikten sonra yapılabilir.' : '';
  return { list, blocker };
}

/**
 * The last backup known here (manual or automatic) and whether the records changed since. The activity
 * log is left out of this comparison: it grows with every click, the reset's own included.
 */
async function lastBackupState() {
  const got = await chrome.storage.local.get(LAST_BACKUP_KEY).catch(() => ({}));
  const last = (got && got[LAST_BACKUP_KEY]) || null;
  if (!last || !last.at) return { at: 0, kind: '', changed: null };
  const print = await readBackupRaw().then(printOfRaw).catch(() => '');
  return { at: last.at, kind: last.kind, changed: last.print ? print !== last.print : null };
}

/**
 * Remembers a backup that is on the disk, with the print of the records in it. The activity log is left
 * out of the print: it grows with every action (the backup writes a line of its own, so does Chrome's
 * start), and an automatic backup made only for it would be made at every turn. The log goes into the
 * next backup made for the data.
 */
async function noteBackupTaken(kind, print) {
  await chrome.storage.local.set({ [LAST_BACKUP_KEY]: { at: Date.now(), kind, print } }).catch(() => {});
}

async function resetInfo() {
  const [work, backup, info] = await Promise.all([runningWork(), lastBackupState(), activity.info().catch(() => ({ chains: [] }))]);
  return { ok: true, running: work.list, blocker: work.blocker, backup, logLines: info.chains.reduce((a, c) => a + (c.count || 0), 0) };
}

/** Stops what runs (the queue, a watch check, downloads in UYAP tabs) and waits a moment for it. */
async function stopRunningWork() {
  await updateQueue({ type: 'stop' }).catch(() => {});
  await updateWatch({ type: 'stop', all: true }).catch(() => {});
  for (const j of await runsPutAway()) await updateWork({ type: 'cancel', id: j.id }).catch(() => {});
  const tabs = await chrome.tabs.query({ url: ADDRESS.TAB_PATTERN }).catch(() => []);
  // A tab that does not answer (frozen, a question of the page open) is not waited for longer
  await Promise.race([
    Promise.all((tabs || []).map((t) => chrome.tabs.sendMessage(t.id, { type: MSG.STOP_BATCH }).catch(() => {}))),
    new Promise((resolve) => setTimeout(resolve, 3000))
  ]);
  // The pages that write (folder sync, ZIP, merged PDF) stop their own work when they hear of it
  chrome.runtime.sendMessage({ type: MSG.KATIP_RESET, phase: 'stop' }).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 1500));
}

/**
 * Everything Kâtip keeps in this Chrome profile goes; the downloaded files, the backup files and the
 * files written into chosen folders stay. With keepLog the activity log, its keyring, the Kâtip
 * password's verifier and the device key (which may hold a segment's seed) stay, and the log says so.
 */
async function resetAll({ keepLog }) {
  // The mark is kept in the extension's own database, which no page of the portal's tab can write
  await folderStore.idbPut(RESET_KEY, { at: Date.now(), keepLog });
  if (keepLog) await activity.append({ y: activityLib.WHO.USER, k: 'guvenlik', o: 'tum-veriler-sifirlandi', m: 'Tüm veriler sıfırlandı; etkinlik kaydı korundu', s: 'tamam' }).catch(() => {});
  await chrome.alarms.clearAll().catch(() => {});
  // A writing into the log's folder under way would put its setting back after it was removed
  // (and a line of the log, a list or a reading on its way would be written after everything was cleared)
  const writing = Promise.all([activityFolderChain, logChain, caseLogChain, storageWriteLock, watchChain, hearingsChain]);
  await Promise.race([writing, new Promise((resolve) => setTimeout(resolve, 5000))]);
  await folderStore.clearStores([folderStore.STORE, folderStore.PERSONAL_STORE], [RESET_KEY, ...(keepLog ? [katipPassword.RECORD, secureStore.KEY_RECORD] : [])]);
  await folderStore.clearMergeLeftovers().catch(() => {});
  if (!keepLog) await activity.clear();
  activity.forget();
  secureStore.forgetKey();
  await chrome.storage.session.clear().catch(() => {});
  // What stays is never taken out, not for a moment: cut off here, the log would lose its state
  if (keepLog) await chrome.storage.local.remove(Object.keys(await chrome.storage.local.get(null)).filter((k) => k !== activity.STATE_KEY));
  else await chrome.storage.local.clear();
  // What was being written when the waiting above ended
  await folderStore.clearStores([folderStore.PERSONAL_STORE]);
  await folderStore.idbPut(RESET_KEY, { at: Date.now(), keepLog, cleared: true });
  await chrome.permissions.remove({ permissions: ['notifications', 'background'] }).catch(() => false);
  await chrome.action.setBadgeText({ text: '' }).catch(() => {});
  await chrome.action.setTitle({ title: '' }).catch(() => {});
  await folderStore.idbDelete(RESET_KEY);
  // The agreement pages that open now would take the empty profile for one loaded from another folder
  await chrome.storage.session.set({ [self.UyapDownloader.updateCheck.RESET_MARK]: true }).catch(() => {});
  chrome.runtime.sendMessage({ type: MSG.KATIP_RESET, phase: 'done' }).catch(() => {});
  chrome.tabs.create({ url: chrome.runtime.getURL(AGREEMENT_PAGE) }).catch(() => {});
  return { ok: true };
}

/** resetAll, with nothing written into the personal store meanwhile. */
async function resetWhole(options) {
  wiping = true;
  try {
    return await resetAll(options);
  } finally {
    wiping = false;
  }
}

// A reset cut off (the worker stopped in the middle) is finished when the worker starts again.
const resetRecovery = (async () => {
  const r = await folderStore.idbGet(RESET_KEY).catch(() => null);
  if (!r) return;
  try {
    if (!r.cleared) await resetWhole({ keepLog: r.keepLog === true });
    else {
      await chrome.permissions.remove({ permissions: ['notifications', 'background'] }).catch(() => false);
      await folderStore.idbDelete(RESET_KEY);
    }
  } catch {
    // Tried again at the next start
  }
})().catch(() => {});

/* The diagnostics file */

async function folderPermissionText(key) {
  const rec = await folderStore.loadFolderRecord(key).catch(() => null);
  if (!rec || !rec.handle) return 'seçilmedi';
  try {
    const st = await folderStore.folderPermission(rec.handle, false);
    return st === 'granted' ? 'izin var' : 'izin yok';
  } catch {
    return 'denetlenemedi';
  }
}

async function diagnosticsText() {
  const manifest = chrome.runtime.getManifest();
  const perms = await chrome.permissions.getAll().catch(() => ({ permissions: [] }));
  const optional = manifest.optional_permissions || [];
  const settingsGot = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS, STORAGE_KEYS.PORTAL_ADDITIONS, 'katip_gorunum']).catch(() => ({}));
  const settings = {};
  for (const [k, v] of Object.entries(sanitizeSettings((settingsGot || {})[STORAGE_KEYS.SETTINGS] || {}))) settings[k] = v;
  // The user's own text: only whether it is the default
  settings.rootFolderName = settings.rootFolderName === self.UyapDownloader.DEFAULT_SETTINGS.rootFolderName ? 'varsayilan' : 'degistirilmis';
  const portal = (settingsGot || {})[STORAGE_KEYS.PORTAL_ADDITIONS];
  if (portal && typeof portal === 'object') settings['portal.mode'] = portal.mode;
  const look = (settingsGot || {}).katip_gorunum;
  if (look && typeof look === 'object') {
    settings['gorunum.tasarim'] = look.design;
    settings['gorunum.kip'] = look.mode;
  }
  const summary = await backupSummary().catch(() => null);
  const counts = {};
  if (summary && summary.counts) {
    for (const [cat, c] of Object.entries(summary.counts)) for (const [k, v] of Object.entries(c || {})) counts[`${cat}.${k}`] = v;
    for (const [cat, v] of Object.entries(summary.unreadable || {})) if (v) counts[`okunamayan.${cat}`] = v;
  }
  const storage = {};
  try {
    storage['chrome.storage.local (bayt)'] = await chrome.storage.local.getBytesInUse(null);
  } catch {
    storage['chrome.storage.local (bayt)'] = '';
  }
  try {
    const est = await navigator.storage.estimate();
    storage['IndexedDB ve öteki (bayt)'] = est.usage;
  } catch {
    storage['IndexedDB ve öteki (bayt)'] = '';
  }
  const { prefs, state } = await readAutoBackup();
  const backup = {
    'açık': prefs.on ? 'evet' : 'hayır',
    'sıklık': prefs.freq,
    'yer': prefs.place,
    'son yedek (UTC)': state.lastAt ? new Date(state.lastAt).toISOString() : '',
    'hata kodu': state.errorCode || ''
  };
  const folders = {};
  const lastSync = (await folderStore.syncFolders().catch(() => []))[0];
  for (const [name, key] of Object.entries({ 'İndirme yeri': folderStore.FOLDER_KEYS.ROOT, 'Eşitleme': lastSync ? lastSync.key : folderStore.FOLDER_KEYS.SYNC, 'Otomatik yedek': folderStore.FOLDER_KEYS.BACKUP, 'Hatırlatıcı kaydı': folderStore.FOLDER_KEYS.REMINDER_LOG, 'Etkinlik kaydı': folderStore.FOLDER_KEYS.ACTIVITY })) {
    folders[name] = await folderPermissionText(key);
  }
  const info = await activity.info().catch(() => null);
  const checks = info && info.chains.length ? await activity.verifyAll().catch(() => []) : [];
  const actState = info
    ? {
      'açık': info.on === true ? 'evet' : info.on === false ? 'hayır' : 'sorulmadı',
      'zincir sayısı': info.chains.length,
      'satır ve anahtar kayıtları': info.chains.reduce((a, c) => a + c.count, 0),
      'kesim sayısı': info.chains.reduce((a, c) => a + c.segments.length, 0),
      'zincir denetimi': checks.length ? (checks.every((c) => c.ok) ? 'sağlam' : `kırık (${checks.filter((c) => !c.ok).map((c) => `${c.brokenAt}. kayıt`).join(', ')})`) : '—',
      'Kâtip parolası': (await passwordState()).set ? 'belirlendi' : 'belirlenmedi'
    }
    : {};
  const lines = [];
  try {
    // Of this browser session only, as the file says: the log itself goes back further
    const since = await browserSessionStart();
    lines.push(...(await workLog.readBack({ limit: 5000 })).lines.filter((e) => e.ts >= since));
  } catch {
    // The log may be empty
  }
  const errors = lines.filter((e) => e.level === 'error' || e.level === 'warn').map((e) => ({ ts: e.ts, level: e.level, text: e.text }));
  const portalTexts = errors.filter((e) => /bulunamadı|tanınmadı/.test(e.text) && /Kâtip|öğe|ekran/i.test(e.text)).map((e) => e.text);
  const uaData = navigator.userAgentData;
  let chromeVersion = '';
  let platform = '';
  try {
    const hi = uaData ? await uaData.getHighEntropyValues(['fullVersionList', 'platformVersion', 'architecture']) : null;
    const brand = hi && Array.isArray(hi.fullVersionList) ? hi.fullVersionList.find((b) => /Chrome|Chromium/.test(b.brand)) : null;
    chromeVersion = brand ? brand.version : (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || '';
    platform = uaData ? `${uaData.platform} ${hi ? hi.platformVersion : ''} ${hi ? hi.architecture : ''}`.trim() : navigator.platform;
  } catch {
    chromeVersion = (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || '';
    platform = navigator.platform || '';
  }
  const agreement = await readAgreementRecord();
  const text = diagnosticsLib.build({
    at: Date.now(),
    katip: katipVersion(),
    agreement: agreement && agreement.version,
    chrome: chromeVersion,
    platform,
    language: navigator.language,
    mlkem: await activityLib.supported(),
    permissions: { granted: (perms.permissions || []).filter((p) => !optional.includes(p)), optional: (perms.permissions || []).filter((p) => optional.includes(p)) },
    settings,
    counts,
    storage,
    backup,
    folders,
    activity: actState,
    portal: Array.from(new Set(portalTexts)).slice(0, 50),
    errors
  });
  return { ok: true, text, name: diagnosticsLib.fileName(), reportUrl: `${globalThis.UyapDownloader.updateCheck.REPO_URL}${diagnosticsLib.REPORT_PATH}` };
}

/* The agreement: the log's answer given with it, and its first line */

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[STORAGE_KEYS.AGREEMENT] || !changes[STORAGE_KEYS.AGREEMENT].newValue) return;
  agreementAccepted().then(async (yes) => {
    if (!yes) return;
    const st = await activity.readState();
    const rec = changes[STORAGE_KEYS.AGREEMENT].newValue;
    const line = { y: activityLib.WHO.USER, k: 'katip', o: 'sozlesme-kabul', m: 'Kullanıcı sözleşmesi kabul edildi', a: { surum: String(rec.version || '') } };
    if (st.on === true && !st.z) await activity.setOn(true, { entry: { ...line, m: 'Kullanıcı sözleşmesi kabul edildi; etkinlik kaydı açıldı' } });
    else await activity.append(line);
  }).catch(() => {});
});

/* Settings and permissions changed: written to the log (codes and numbers only) */

const WATCHED_SETTING_KEYS = [STORAGE_KEYS.SETTINGS, STORAGE_KEYS.PORTAL_ADDITIONS, 'katip_gorunum', STORAGE_KEYS.REMINDER_PREFS, STORAGE_KEYS.WATCH_PREFS, STORAGE_KEYS.HEARING_PREFS, globalThis.UyapDownloader.updateCheck.PREF_KEY];

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const key of WATCHED_SETTING_KEYS) {
    const ch = changes[key];
    if (!ch) continue;
    const list = typeof ch.newValue === 'object' || typeof ch.oldValue === 'object' ? diagnosticsLib.settingChanges(ch.oldValue, ch.newValue) : [{ ad: key, eski: diagnosticsLib.settingValue(ch.oldValue), yeni: diagnosticsLib.settingValue(ch.newValue) }];
    for (const c of list.slice(0, 20)) logActivity({ y: activityLib.WHO.USER, k: 'ayar', o: 'ayar-degisti', m: 'Ayar değiştirildi', a: { bolum: key.replace(/^(katip|uyap_dl)_/, '').slice(0, 30), ...c } });
  }
});

if (chrome.permissions && chrome.permissions.onAdded) {
  chrome.permissions.onAdded.addListener((p) => logActivity({ y: activityLib.WHO.USER, k: 'izin', o: 'izin-verildi', m: 'İsteğe bağlı izin verildi', a: { izin: (p.permissions || []).join(',') } }));
  chrome.permissions.onRemoved.addListener((p) => logActivity({ y: activityLib.WHO.USER, k: 'izin', o: 'izin-birakildi', m: 'İsteğe bağlı izin bırakıldı', a: { izin: (p.permissions || []).join(',') } }));
}

chrome.runtime.onStartup.addListener(() => {
  logActivity({ y: activityLib.WHO.AUTO, k: 'katip', o: 'chrome-acildi', m: 'Chrome açıldı' });
});
chrome.runtime.onInstalled.addListener((details) => {
  const reason = details && details.reason;
  if (reason === 'install' || reason === 'update') {
    logActivity({ y: activityLib.WHO.KATIP, k: 'katip', o: reason === 'install' ? 'kuruldu' : 'guncellendi', m: reason === 'install' ? 'Kâtip kuruldu' : 'Kâtip güncellendi', a: { onceki: String(details.previousVersion || ''), surum: katipVersion() } });
  }
});

/**
 * A line for a message the user's action sent (called after it was answered): which work, how many,
 * the result; never the text of a note or reminder, never a document's name.
 */
function auditMessage(message, sender, res) {
  const ok = !res || res.ok !== false;
  const s = ok ? 'tamam' : 'hata';
  const kod = ok ? '' : diagnosticsLib.scrub(res && (res.code || res.error));
  const U = activityLib.WHO.USER;
  const yer = sender && sender.tab && isSupportedPortalUrl(sender.tab.url || '') ? 'portal' : 'sayfa';
  const line = (k, o, m, a) => logActivity({ y: U, k, o, m, yer, a, s, kod });
  // (M: the message names; the handlers above are found by their own "case MSG." lines)
  const M = MSG;
  const arr = (v) => (Array.isArray(v) ? v.length : 0);
  switch (message.type) {
    case M.QUEUE_ACTION: {
      const t = String((message.action && message.action.type) || '');
      if (['start', 'pause', 'resume', 'stop', 'retry', 'skip', 'later', 'remove', 'clear'].includes(t)) line('indirme', `kuyruk-${t}`, `Dava kuyruğu: ${t}`, { dava: arr(message.action.cases) || undefined });
      break;
    }
    case M.WATCH_ACTION: {
      const t = String((message.action && message.action.type) || '');
      if (['add', 'remove', 'set', 'days', 'begin', 'stop', 'skip'].includes(t)) line('takip', `takip-${t}`, `Dava takibi: ${t}`, { dava: arr(message.action.hs) || arr(message.action.cases) || undefined });
      break;
    }
    case M.WATCH_CHECK_NOW: line('takip', 'takip-simdi-denetle', 'Takip denetimi istendi', { dava: arr(message.hs) }); break;
    case M.WATCH_DOWNLOAD_NEW: line('takip', 'takip-yenileri-indir', 'Takipteki davaların yeni evrakları istendi', null); break;
    case M.CASES_REMOVE: line('indirme', 'indirilen-davalardan-cikarildi', 'İndirilen davalar listesinden çıkarıldı', { dava: arr(message.hs) }); break;
    case M.CLEAR_CASE_HISTORY: line('indirme', 'gecmis-sifirlandi', 'Davanın indirme geçmişi sıfırlandı', null); break;
    // (Answered with the question about cases that wait in the queue: nothing was begun yet)
    case M.HIDE_JOB_START: if (!(res && res.clash)) line('gizleme', `gizleme-${String(message.kind || '').slice(0, 10)}`, res && res.queued ? 'Dosya gizleme işi sıraya alındı' : 'Dosya gizleme işi başlatıldı', { dava: arr(message.items) }); break;
    case M.WORK_RELEASE: if (!message.login) line('indirme', message.later === true ? 'is-sirasi-sonra' : 'is-sirasi-surduruldu', message.later === true ? 'Duran iş sırası sonraya bırakıldı' : 'Duran iş sırası sürdürüldü', null); break;
    case M.WORK_CANCEL: if (!message.id) line('gizleme', 'gizleme-iptal', 'Dosya gizleme işi iptal edildi', null); break;
    case M.HIDE_JOB_CONSENT: line('gizleme', 'gizleme-onayi', message.yes === true ? 'Portalın sorusu onaylandı' : 'Portalın sorusu reddedildi', null); break;
    case M.SAVE_HEARINGS_FILE: line('durusma', 'ics-kaydedildi', 'Duruşmalar .ics dosyasına kaydedildi', { durusma: arr(message.hearings) || undefined }); break;
    case M.HEARINGS_KEPT: if (message.op === 'forget') line('durusma', 'durusma-sonucu-silindi', 'Saklanan duruşma sonucu silindi', null); break;
    case M.SAVE_CASE_LIST_FILE: line('takip', 'dava-listesi-kaydedildi', 'Dava listesi dosyaya kaydedildi', null); break;
    case M.CASE_LIST_ACTION: if (message.action && message.action.type === 'forgetRows') line('takip', 'dava-listesi-silindi', 'Saklanan dava listesi silindi', null); break;
    case M.NOTE_SAVE: {
      const note = res && res.note;
      const given = message.note || {};
      line('kisisel', given.id ? 'not-duzenlendi' : 'not-eklendi', given.id ? 'Not düzenlendi' : 'Not eklendi', { id: String((note && note.id) || given.id || '').slice(0, 8) });
      break;
    }
    case M.NOTE_DELETE: line('kisisel', 'not-silindi', 'Not silindi', { id: String(message.id || '').slice(0, 8) }); break;
    case M.REMINDER_SAVE: {
      const given = message.reminder || {};
      line('kisisel', given.id ? 'hatirlatici-duzenlendi' : 'hatirlatici-eklendi', given.id ? 'Hatırlatıcı düzenlendi' : 'Hatırlatıcı eklendi', { id: String((res && res.reminder && res.reminder.id) || given.id || '').slice(0, 8) });
      break;
    }
    case M.REMINDER_ACT: line('kisisel', `hatirlatici-${String(message.act || '').slice(0, 12)}`, 'Hatırlatıcı yanıtlandı', { id: String(message.id || '').slice(0, 8), yanit: String(message.act || '').slice(0, 12), miktar: Number(message.amount) || undefined }); break;
    case M.REMINDER_DELETE: line('kisisel', 'hatirlatici-silindi', 'Hatırlatıcı silindi', { id: String(message.id || '').slice(0, 8) }); break;
    case M.REMINDERS_LOG_CLEAR: line('kisisel', 'hatirlatici-kaydi-temizlendi', 'Hatırlatıcı işlem kaydı temizlendi', null); break;
    case M.BACKUP_CREATE: line('yedek', message.kind === backupLib.KINDS.SAFETY ? 'guvenlik-yedegi' : 'elle-yedek', message.kind === backupLib.KINDS.SAFETY ? 'Güvenlik yedeği alındı' : 'Elle yedek alındı', ok && res ? { ad: res.name, boyut: res.size, kesim_parolasiz: res.activityUnwrapped === true || undefined } : null); break;
    case M.BACKUP_RESTORE: line('yedek', 'geri-yukleme', 'Yedek geri yüklendi', ok && res ? { kip: res.mode, bolum: (message.categories || []).slice(0, 12) } : null); break;
    case M.BACKUP_AUTO_SET: line('yedek', 'otomatik-yedek-ayari', 'Otomatik yedeğin seçimleri değiştirildi', { acik: message.on === undefined ? undefined : message.on === true, siklik: message.freq, sayi: message.keep, yer: message.place }); break;
    case M.BACKUP_AUTO_NOW: line('yedek', 'otomatik-yedek-simdi', 'Otomatik yedek şimdi istendi', ok && res ? { ad: res.name } : null); break;
    // M.UPDATE_CHECK: its result is written by checkUpdate (by hand or by itself)
    default: break;
  }
}

if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm && alarm.name === BACKUP_ALARM) runAutoBackup().catch(() => {});
  });
}
// When the browser starts, a backup that fell due while it was closed is taken (when the data changed).
chrome.runtime.onStartup.addListener(() => {
  runAutoBackup().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => {
  scheduleBackupAlarm().catch(() => {});
});

/**
 * What an addition may hand to a page (PORTAL_OPEN_PAGE): the case of a row for a new note or
 * reminder, or the rows of the list chosen for hiding (not Danıştay); else null.
 */
function portalDraftOf(page, draft) {
  const isHash = (h) => /^[0-9a-f]{64}$/.test(String(h || ''));
  const text = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  if (!draft || typeof draft !== 'object') return null;
  // A hearing of Duruşma Sorgulama: its day and time (Turkey) and what the row tells of its case
  const hearingOf = (x) => (x && /^\d{4}-\d{2}-\d{2}$/.test(String(x.day || '')) && /^\d{2}:\d{2}$/.test(String(x.time || ''))
    ? { day: String(x.day), time: String(x.time), unit: text(x.unit, 200), no: text(x.no, 40), type: text(x.type, 120) } : null);
  if (page === 'notes' || page === 'reminders') {
    if (!isHash(draft.h) || !text(draft.title, 300)) return null;
    const out = { h: draft.h, title: text(draft.title, 300) };
    if (page === 'reminders' && draft.hearing) {
      const hearing = hearingOf(draft.hearing);
      if (!hearing) return null;
      out.hearing = hearing;
    }
    return out;
  }
  if (page === 'hearings') {
    const hearing = hearingOf(draft.hearing);
    return hearing && (hearing.unit || hearing.no) ? { hearing } : null;
  }
  if (page === 'hidden') {
    const rows = (Array.isArray(draft.rows) ? draft.rows : []).slice(0, 1000)
      .filter((r) => r && isHash(r.h) && /^\d{1,4}$/.test(String(r.key || '')) && text(r.no, 40) && text(r.court, 200))
      .map((r) => ({ h: r.h, key: String(r.key), no: text(r.no, 40), court: text(r.court, 200), type: text(r.type, 120), opened: text(r.opened, 40), status: text(r.status, 120) }));
    return rows.length ? { rows } : null;
  }
  return null;
}

/* The parts of an address PORTAL_OPEN_PAGE may add: a new note or reminder, the watch list's tab. */
const PORTAL_PAGE_HASHES = new Set(['#yeni', '#yeni-not', '#notlar', '#liste', '#ayarlar']);

/**
 * What Kâtip's additions on the portal show: for the cases asked (digests of the rows on screen
 * or of the open case), whether each is watched, downloaded (when), has new documents, and how many
 * notes and active reminders it has; and the totals of the home page strip. Numbers, states and
 * dates only: no title, esas no or text leaves the background.
 */
async function portalCounts(message) {
  const isHash = (h) => /^[0-9a-f]{16,128}$/i.test(h);
  const hs = (Array.isArray(message.hs) ? message.hs : []).map((h) => String(h).toLowerCase()).filter(isHash).slice(0, 2000);
  const docs = (Array.isArray(message.docs) ? message.docs : []).map((h) => String(h).toLowerCase()).filter(isHash).slice(0, 20000);
  const now = Date.now();
  await watchChain;
  const { list } = await readWatchState();
  const watched = new Map((list ? list.cases : []).map((c) => [c.h, c]));
  const due = new Set(caseWatch.dueCases(list, now).map((c) => c.h));
  const { rec } = await readCasesRecord().catch(() => ({ rec: null }));
  const notes = await noteBook.counts().catch(() => ({ byCase: {}, byDoc: {} }));
  const rems = await reminderBook.counts().catch(() => ({ due: 0, byCase: {}, byDoc: {} }));
  const cases = {};
  for (const h of hs) {
    const w = watched.get(h);
    const d = rec && rec.cases ? rec.cases[h] : null;
    cases[h] = {
      watched: Boolean(w),
      due: due.has(h),
      newCount: w && Number(w.newCount) > 0 ? Number(w.newCount) : 0,
      downloadedAt: d && Number(d.at) > 0 ? Number(d.at) : 0,
      notes: notes.byCase[h] || 0,
      reminders: rems.byCase[h] || 0
    };
  }
  const byDoc = {};
  for (const h of docs) {
    const n = notes.byDoc[h] || 0;
    const r = rems.byDoc[h] || 0;
    if (n || r) byDoc[h] = { notes: n, reminders: r };
  }
  const all = list ? list.cases : [];
  return {
    ok: true,
    cases,
    docs: byDoc,
    totals: {
      watchDue: due.size,
      newCases: all.filter((c) => Number(c.newCount) > 0).length,
      remindersDue: rems.due || 0
    }
  };
}

/** A page of this extension (popup, the pages under src/). */
function isOwnPage(sender) {
  return Boolean(sender && sender.id === chrome.runtime.id && String(sender.url || '').startsWith(chrome.runtime.getURL('src/')));
}

/**
 * "Eşitle" of the downloaded cases page: the case is opened in a logged-in UYAP tab (with the
 * query it was downloaded with, as the queue opens its cases) and the folder sync page follows.
 * The portal is never opened by the extension. While another work has the turn it waits for its own.
 */
async function openCaseForSync(caseHash) {
  const st = await caseHistoryState(caseHash);
  const c = st.record;
  if (!c || !c.query) {
    return { ok: false, error: 'Bu davanın hangi sorguyla açıldığı kayıtlı değil. Davayı UYAP’ta kendiniz açıp eklenti penceresindeki “Eşitle” ile eşitleyebilirsiniz.' };
  }
  const tab = await freePortalTab();
  if (!tab) {
    return { ok: false, error: 'Açık bir UYAP sekmesi yok. Kâtip portalı kendisi açmaz: UYAP Vatandaş Portal’a kendiniz giriş yapıp yeniden deneyin.' };
  }
  const turn = await askTurn({ kind: workOrder.KIND.SYNC_OPEN, short: true, key: `syncOpen:${caseHash}`, tabId: tab.id, h: caseHash }, { op: 'syncOpen', caseHash });
  if (turn.error) return { ok: false, error: turn.error };
  if (turn.queued) return { ok: true, queued: turn.queued };
  const res = await beginSyncOpen(caseHash, tab);
  await endTurn(turn.go, res.ok ? '' : res.error || 'Dava UYAP sekmesinde açılamadı.');
  return res;
}

/** The case is opened in the UYAP tab; the work has the turn. */
async function beginSyncOpen(caseHash, tab) {
  const c = (await caseHistoryState(caseHash)).record;
  if (!c || !c.query) return { ok: false, error: 'Davanın hangi sorguyla açıldığı artık kayıtlı değil.' };
  // The portal reloads the page when its menu is used: the way to the case is kept in the session
  // memory and the reloaded page goes on with it (as a queue does). Looked at and written in one turn:
  // a second request cannot write over an opening under way.
  const at = Date.now();
  const taken = await inSyncChain(async () => {
    if (await syncOpenRunning()) return false;
    await chrome.storage.session.set({ [SYNC_OPEN_KEY]: { tabId: tab.id, caseHash, query: c.query, esas: c.esas || null, at, tries: 0, state: 'opening' } });
    return true;
  });
  if (!taken) return { ok: false, error: 'Eşitleme için bir dava zaten açılıyor.' };
  await ensureContentScriptsInjected(tab.id, tab.url || '').catch(() => null);
  await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
  const resp = await chrome.tabs.sendMessage(tab.id, { type: MSG.OPEN_CASE_FOR_SYNC })
    .catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
  if (!resp || !resp.ok) {
    // Only the record written here: another opening may have been written since
    await inSyncChain(async () => {
      const got = await chrome.storage.session.get(SYNC_OPEN_KEY);
      if (got[SYNC_OPEN_KEY] && got[SYNC_OPEN_KEY].at === at) await chrome.storage.session.remove(SYNC_OPEN_KEY);
    }).catch(() => {});
    return { ok: false, error: (resp && resp.error) || 'Dava UYAP sekmesinde açılamadı.' };
  }
  return { ok: true, opening: true };
}

/*
 * The case being opened for a folder sync ({ tabId, caseHash, query, esas, at, tries, state }; the
 * query and esas no are in the session memory only). Tried at most SYNC_OPEN_TRIES page loads,
 * for SYNC_OPEN_MS; the end ({ state: 'done' | 'failed', error }) is read by the downloaded cases page.
 */
const SYNC_OPEN_KEY = 'katip_esitleme_acilisi';
const SYNC_OPEN_TRIES = 4;
const SYNC_OPEN_MS = 5 * 60 * 1000;

/* The record is read and written in one turn, one change after another. */
let syncChain = Promise.resolve();
function inSyncChain(fn) {
  const job = syncChain.then(fn);
  syncChain = job.catch(() => {});
  return job;
}

/** A case is being opened for a folder sync (in the given tab; in any tab when none is given). */
async function syncOpenRunning(tabId = null) {
  const got = await chrome.storage.session.get(SYNC_OPEN_KEY).catch(() => ({}));
  const rec = got && got[SYNC_OPEN_KEY];
  return Boolean(rec && rec.state === 'opening' && Date.now() - Number(rec.at) <= SYNC_OPEN_MS && (tabId === null || rec.tabId === tabId));
}

/** Chrome gave the tab a new id: the case being opened there follows it (as the hiding work does). */
const retabSyncOpen = (from, to) => inSyncChain(async () => {
  const got = await chrome.storage.session.get(SYNC_OPEN_KEY);
  const rec = got[SYNC_OPEN_KEY];
  if (rec && rec.state === 'opening' && rec.tabId === from) await chrome.storage.session.set({ [SYNC_OPEN_KEY]: { ...rec, tabId: to } });
});

const syncOpenStep = (op, tabId, error) => inSyncChain(() => stepSyncOpen(op, tabId, error));
async function stepSyncOpen(op, tabId, error) {
  const got = await chrome.storage.session.get(SYNC_OPEN_KEY).catch(() => ({}));
  const rec = got && got[SYNC_OPEN_KEY];
  if (!rec || rec.state !== 'opening' || rec.tabId !== tabId) return { ok: false };
  if (op === 'begin') {
    if (rec.tries >= SYNC_OPEN_TRIES || Date.now() - rec.at > SYNC_OPEN_MS) {
      await chrome.storage.session.set({ [SYNC_OPEN_KEY]: { state: 'failed', caseHash: rec.caseHash, error: 'Dava UYAP sekmesinde açılamadı (süre ya da deneme sınırı aşıldı).', at: Date.now() } });
      return { ok: false };
    }
    const next = { ...rec, tries: rec.tries + 1 };
    await chrome.storage.session.set({ [SYNC_OPEN_KEY]: next });
    return { ok: true, rec: next };
  }
  if (op === 'done') {
    await chrome.storage.session.set({ [SYNC_OPEN_KEY]: { state: 'done', caseHash: rec.caseHash, at: Date.now() } });
    // With the case in its address: a queue that gave way opens other cases in this tab meanwhile
    await chrome.tabs.create({ url: chrome.runtime.getURL(`src/sync/sync.html?tabId=${tabId}&dava=${await self.UyapDownloader.shell.caseRef(rec.caseHash)}`) });
    return { ok: true };
  }
  await chrome.storage.session.set({ [SYNC_OPEN_KEY]: { state: 'failed', caseHash: rec.caseHash, error: String(error || 'Dava UYAP sekmesinde açılamadı.').slice(0, 600), at: Date.now() } });
  return { ok: true };
}

/*
 * Cases taken out of the watch: their notes ({ h, title, no, why, sameNo, at }) are kept in the
 * session memory only (the title is the case's name) until the user marks them seen; the log holds
 * them too. why: 'gone' (neither its query nor its esas no finds it), 'list' (a full reading of the
 * list of cases no longer has it), 'hiddenByUser' (hidden through Kâtip). The notes never tell that a
 * case was hidden (caseWatch.removedText).
 */
const REMOVED_KEY = 'katip_takipten_cikanlar';
const MAX_REMOVED_NOTES = 100;

async function readRemovedNotes() {
  const got = await chrome.storage.session.get(REMOVED_KEY).catch(() => ({}));
  const list = got && got[REMOVED_KEY];
  return Array.isArray(list) ? list : [];
}

async function addRemovedNotes(items, tabId = null, { log = true } = {}) {
  if (!items.length) return;
  const now = Date.now();
  const notes = items.map((x) => ({ h: x.h, title: x.title || '', no: x.no || '', kind: String(x.kind || ''), why: x.why, at: now }));
  await chrome.storage.session.set({ [REMOVED_KEY]: [...notes, ...(await readRemovedNotes())].slice(0, MAX_REMOVED_NOTES) });
  if (log) for (const x of notes) watchLog('warn', `Dava takibi: ${caseWatch.removedText(x)}`, tabId);
}

/** The name of a case as known in this browser: the watch's, the list of cases of this session, else the downloaded cases. */
async function titleOfCase(h, list = null) {
  const c = list ? caseWatch.findCase(list, h) : null;
  if (c && caseWatch.hasTitle(c)) return caseWatch.cleanTitle(c.title);
  const { rows } = await readCaseListState();
  if (rows.titles && rows.titles[h]) return rows.titles[h];
  const { rec } = await readCasesRecord().catch(() => ({ rec: null }));
  return (rec && rec.cases && rec.cases[h] && rec.cases[h].title) || '';
}

/**
 * End of a check: the watched cases neither their query nor a search by esas no found leave the
 * watch, each told by name. Only from the tab running the check.
 */
async function endGoneCases(tabId) {
  const before = await readWatchState();
  if (!before.run || before.run.tabId !== tabId || before.run.goneEnded) return { ok: false, error: 'Geçersiz istek.' };
  const hs = caseWatch.goneOfRun(before.run, before.list);
  const infos = [];
  for (const h of hs) {
    const c = caseWatch.findCase(before.list, h);
    infos.push({ h, title: await titleOfCase(h, before.list), no: c && c.esas ? `${c.esas.yil}/${c.esas.sira}` : '', kind: caseWatch.kindOf(before.list, c) });
  }
  const resp = await updateWatch({ type: 'goneEnd', hs }, tabId);
  if (!resp.ok) return { ok: false, error: 'Kaydedilemedi.' };
  const removed = infos.map((x) => ({ ...x, why: 'gone' }));
  await addRemovedNotes(removed, tabId);
  return { ok: true, removed: removed.map((x) => ({ ...x, text: caseWatch.removedText(x) })) };
}

/*
 * Hiding cases, showing hidden ones again, reading the list of hidden cases: one work at a time,
 * in a logged-in UYAP tab. { tabId, kind: 'hide' | 'unhide' | 'read', items, i, tries, results,
 * state: 'running' | 'done' | 'failed', error, consent: 'pending' | 'yes' | 'no', question, at,
 * updatedAt } in the session memory only (the items hold the cases' numbers and courts). question: the
 * portal's first question, shown on the page that started the work; consent: the user's answer to it
 * there (the UYAP tab answers every question of the work so; with no answer nothing is done). The portal's menu reloads the page: the reloaded page goes on
 * with the item it was at (HIDE_JOB_TRIES page loads for one item). The rows of the list of hidden
 * cases last read are kept in the session memory as well, for the page that shows them.
 */
const HIDE_JOB_KEY = 'katip_gizleme_isi';
const HIDDEN_ROWS_KEY = 'katip_gizli_dosyalar';
const HIDE_JOB_TRIES = 4;
const HIDE_JOB_MS = 30 * 60 * 1000;
/**
 * How long the user's answer to the portal's first question is awaited (consentUntil, set when it came): after
 * that the answer is no (the UYAP tab answers “İptal”), whichever page asks first. Shorter when another work
 * waits as the question comes; not made shorter afterwards, as the user was told the time.
 */
async function consentTime() {
  const work = await workChain.then(() => chrome.storage.session.get(workOrder.WORK_KEY)).then((got) => got[workOrder.WORK_KEY]).catch(() => null);
  return workOrder.othersWait(work, 'hide') ? HIDE_CONSENT.BUSY_MS : HIDE_CONSENT.MS;
}
const HIDE_KINDS = ['hide', 'unhide', 'read'];

async function readHideJob() {
  const got = await chrome.storage.session.get(HIDE_JOB_KEY).catch(() => ({}));
  const job = got && got[HIDE_JOB_KEY];
  return job && typeof job === 'object' && HIDE_KINDS.includes(job.kind) ? job : null;
}

const hideJobRunning = (job) => Boolean(job && job.state === 'running' && Date.now() - Number(job.updatedAt || job.at) < HIDE_JOB_MS);

/**
 * The cases to hide that wait in the queue or are being downloaded: [{ h, now (being downloaded), queue, part (paused,
 * or gave way, in the middle of it) }]. A
 * hidden case may not be found by the portal's queries any more, so the user is asked first.
 */
async function casesInDownload(items) {
  const hs = [...new Set(items.map((x) => x.h).filter(Boolean))];
  if (!hs.length) return [];
  const q = await queueChain.then(readQueue);
  const got = await workChain.then(() => chrome.storage.session.get([workOrder.WORK_KEY, workOrder.REQUEST_KEY]));
  const jobs = workOrder.isValid(got[workOrder.WORK_KEY]) ? got[workOrder.WORK_KEY].jobs : [];
  const inLine = new Set(Object.values(got[workOrder.REQUEST_KEY] || {}).flatMap(casesAskedFor));
  return hs.map((h) => {
    const c = q ? globalThis.UyapDownloader.caseQueue.findCase(q, h) : null;
    if (c && !isCaseFinal(c.status)) return { h, now: c.status === 'running' && q.state === 'running', queue: true };
    const job = jobs.find((j) => j.kind === workOrder.KIND.DOWNLOAD && j.h === h);
    if (job) return { h, now: workOrder.isLive(job), queue: false, ...(!workOrder.isLive(job) && !(job.state === workOrder.STATE.WAITING && !job.before) ? { part: true } : {}) };
    return inLine.has(h) ? { h, now: false, queue: true } : null;
  }).filter(Boolean);
}

/** “Kuyruktan çıkar ve gizle”: these cases are not downloaded any more; what was downloaded of them stays. */
async function takeOutOfDownload(cases) {
  const hs = cases.map((c) => c.h);
  const q = await readQueue();
  // In the memory of its page: the page ends it (a paused queue stays paused). Not there: the record is enough.
  const under = q && hs.includes(q.current) ? q.current : '';
  const left = under && Number.isInteger(q.tabId) ? await askTab(q.tabId, { type: MSG.QUEUE_LEAVE_CASE, how: 'skip', stay: true }) : null;
  await updateQueue({ type: 'drop', hs: left && left.ok ? hs.filter((h) => h !== under) : hs });
  if (left && left.ok) await dropWhenLeft(under);
  const work = (await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY];
  for (const j of workOrder.isValid(work) ? work.jobs.filter((x) => x.kind === workOrder.KIND.DOWNLOAD && hs.includes(x.h)) : []) {
    if (j.kept || (j.state === workOrder.STATE.WAITING && !j.before)) await updateWork({ type: 'cancel', id: j.id });
    else await askTab(j.tabId, { type: MSG.STOP_BATCH });
  }
  await dropFromAsked(hs);
}

/** A hiding that waits for a download: the download may be over already, and the hiding refused or begun with it. */
async function tellAfter(queued) {
  const work = (await workChain.then(() => chrome.storage.session.get(workOrder.WORK_KEY)))[workOrder.WORK_KEY];
  const job = work.jobs.find((j) => j.id === queued.id);
  if (!job) return { ok: false, error: (work.done.find((d) => d.id === queued.id) || {}).text || 'İşlem başlatılmadı.' };
  return { ok: true, queued: job.state === workOrder.STATE.WAITING ? queued : { ...queued, text: `${workOrder.nameOf(job)} başlıyor.` } };
}

/** The case under way is left by its page in a moment; if it is not, it is taken out in the record. */
const LEAVE_CASE_MS = 5000;
async function dropWhenLeft(h) {
  const pending = async () => {
    const q = await queueChain.then(readQueue);
    const c = q ? globalThis.UyapDownloader.caseQueue.findCase(q, h) : null;
    return Boolean(c && !isCaseFinal(c.status));
  };
  for (const until = Date.now() + LEAVE_CASE_MS; Date.now() < until;) {
    if (!(await pending())) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  await updateQueue({ type: 'drop', hs: [h] });
}

/** Cases taken out of a queue that itself waits in the line; one left without a case leaves the line. */
function dropFromAsked(hs) {
  return changeWork(async (before, kept) => {
    let next = null;
    const request = {};
    for (const [id, req] of Object.entries(kept)) {
      const own = casesAskedFor(req);
      if (!own.some((h) => hs.includes(h))) continue;
      const cases = req.payload.cases.filter((c) => !hs.includes(c.h));
      if (cases.length) request[id] = { ...req, payload: { ...req.payload, cases } };
      else next = workOrder.applyAction(next || before, { type: 'cancel', id }, Date.now()) || next;
    }
    return { next: next || (Object.keys(request).length ? before : null), request };
  }).catch(() => null);
}

/**
 * clash: what the user chose for cases that wait in the queue or are being downloaded: 'after' | 'drop'. asked:
 * { hs, at } the cases the user was asked about, and when: their downloads may have ended meanwhile, complete or not.
 */
async function startHideJob(kind, items, clash = '', asked = {}) {
  if (!HIDE_KINDS.includes(kind)) return { ok: false, error: 'Geçersiz istek.' };
  // The cases named in the user's consent are the cases done: none is left out without being told
  const { list: clean, over, dropped } = cleanHideItems(kind, items);
  if (over) return { ok: false, error: `Bir seferde en çok ${LIMITS.MAX_HIDE_ITEMS} dava dosyası ${kind === 'hide' ? 'gizlenebilir' : 'için gizlilik kaldırılabilir'}; ${over} dava dosyası seçildi. Hiçbir işlem yapılmadı; seçim azaltılıp yeniden denenmelidir.` };
  if (!clean.length) return { ok: false, error: kind === 'hide' ? 'Gizlenebilecek dava dosyası seçilmedi (Danıştay dava dosyaları gizlenemez).' : 'Dava dosyası seçilmedi.' };
  if (dropped) return { ok: false, error: `Seçilen dava dosyalarından ${dropped} tanesinin esas numarası, yargı türü ya da mahkemesi okunamadığı için işlem yapılamaz. Hiçbir işlem yapılmadı; bu dava dosyaları seçimden çıkarılıp yeniden denenmelidir.` };
  const tab = await freePortalTab();
  if (!tab) return { ok: false, error: 'Açık bir UYAP sekmesi yok. Kâtip portalı kendisi açmaz: UYAP Vatandaş Portal’a kendiniz giriş yapıp yeniden deneyin.' };
  const inDownload = kind === 'hide' ? await casesInDownload(clean) : [];
  if (inDownload.length && !['after', 'drop'].includes(clash)) return { ok: true, clash: inDownload, askedAt: Date.now() };
  const given = new Set(Array.isArray(asked.hs) ? asked.hs : []);
  const first = clash === 'after' ? [...new Set([...inDownload.map((c) => c.h), ...clean.map((x) => x.h).filter((h) => given.has(h))])] : [];
  const workKind = { hide: workOrder.KIND.HIDE, unhide: workOrder.KIND.UNHIDE, read: workOrder.KIND.HIDDEN_LIST }[kind];
  // The same cases asked for twice are one work (their numbers are not put in the record of the works)
  const key = `${kind}:${await digestOf(JSON.stringify(clean))}`;
  const turn = await askTurn({ kind: workKind, short: true, key, tabId: tab.id, after: first, since: Number(asked.at) || 0 }, { op: 'hide', kind, items: clean });
  if (turn.error) return { ok: false, error: turn.error };
  if (inDownload.length && clash === 'drop') await takeOutOfDownload(inDownload);
  if (turn.queued) return first.length ? tellAfter(turn.queued) : { ok: true, queued: turn.queued };
  const res = await beginHideJob(kind, clean, tab);
  await endTurn(turn.go, res.ok ? '' : res.error);
  return res;
}

async function digestOf(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The hiding work begins in the UYAP tab; it has the turn. */
async function beginHideJob(kind, clean, tab) {
  const BUSY = { ok: false, error: 'Gizleme işlemi zaten sürüyor; bitmesi beklenmelidir.' };
  const now = Date.now();
  // Looked at and written in one turn: two requests at once would write over each other's work
  const taken = hideChain.then(async () => {
    if (hideJobRunning(await readHideJob())) return false;
    await chrome.storage.session.set({ [HIDE_JOB_KEY]: { tabId: tab.id, kind, items: clean, i: 0, tries: 0, results: [], state: 'running', error: '', consent: kind === 'read' ? 'yes' : 'pending', question: '', at: now, updatedAt: now } });
    return true;
  });
  hideChain = taken.catch(() => {});
  if (!(await taken)) return BUSY;
  await ensureContentScriptsInjected(tab.id, tab.url || '').catch(() => null);
  // The user stays on the extension's page: the portal's question is shown and answered there.
  const resp = await chrome.tabs.sendMessage(tab.id, { type: MSG.HIDE_JOB_RUN, at: now }).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
  if (!resp || !resp.ok) {
    const undo = hideChain.then(async () => {
      const rec = await readHideJob();
      if (rec && rec.at === now) await chrome.storage.session.remove(HIDE_JOB_KEY);
    });
    hideChain = undo.catch(() => {});
    await undo.catch(() => {});
    return { ok: false, error: (resp && resp.error) || 'UYAP sekmesinde başlatılamadı.' };
  }
  return { ok: true, jobAt: now };
}

function hideResultText(kind, r) {
  // The case as the portal names it: esas no, court, type (an esas no alone does not tell a case)
  const name = kind === 'hide' ? [r.no, r.court, r.type].filter(Boolean).join(' - ') : [r.no, r.unit, r.type].filter(Boolean).join(' - ');
  const what = kind === 'hide' ? 'gizlendi' : 'gizliliği kaldırıldı';
  switch (r.outcome) {
    case 'done': return `${name}: ${what}.`;
    case 'notfound': return kind === 'hide' ? `${name}: Dosya Gizleme listesinde bulunamadı; gizlenmedi.` : `${name}: gizli dava dosyaları listesinde bulunamadı.`;
    case 'cancelled': return kind === 'read' ? 'Okuma iptal edildi.' : `${name}: işlem iptal edildiği için ${kind === 'hide' ? 'gizlenmedi' : 'gizliliği kaldırılmadı'}.`;
    case 'declined': return `${name}: onay verilmediği için ${kind === 'hide' ? 'gizlenmedi' : 'gizliliği kaldırılmadı'}.`;
    case 'notdone': return `${name}: portal işlemi yapmadı; ${kind === 'hide' ? 'gizlenmedi' : 'gizliliği kaldırılmadı'}.`;
    default: return `${name}: ${kind === 'hide' ? 'gizlenemedi' : 'gizliliği kaldırılamadı'}${r.error ? ` (${r.error})` : ''}.`;
  }
}

/** What follows a case hidden or shown again: the watch, the rows of this session, the log. */
async function afterHideItem(job, item, result) {
  if (job.kind === 'read') {
    const rows = hiddenRowsOf(result.rows);
    if (result.outcome === 'done') await chrome.storage.session.set({ [HIDDEN_ROWS_KEY]: { at: Date.now(), rows } });
    watchLog(result.outcome === 'done' ? 'info' : 'warn', result.outcome === 'done' ? `Gizli dava dosyaları listesi okundu (${rows.length} dava dosyası).` : `Gizli dava dosyaları listesi okunamadı${result.error ? `: ${result.error}` : ''}.`, job.tabId);
    return;
  }
  const r = { ...item, outcome: result.outcome, error: String(result.error || '').slice(0, 300) };
  watchLog(result.outcome === 'done' ? 'info' : 'warn', `${job.kind === 'hide' ? 'Dava dosyası gizleme' : 'Gizliliği kaldırma'}: ${hideResultText(job.kind, r)}`, job.tabId);
  if (result.outcome !== 'done') return;
  if (job.kind === 'hide') {
    const { list } = await readWatchState();
    const watched = item.h && list ? caseWatch.findCase(list, item.h) : null;
    if (watched) {
      await updateWatch({ type: 'drop', hs: [item.h] });
      await addRemovedNotes([{ h: item.h, title: [item.no, item.court, item.type].filter(Boolean).join(' - '), no: item.no, why: 'hiddenByUser' }], job.tabId);
    }
    // The row leaves the list (the portal does not list it any more), its name the disk as well.
    await (watchChain = watchChain.then(async () => {
      await insist(takeKeptCaseRows);
      const cl = await readCaseListState();
      const byType = { ...cl.rows.byType };
      const out = new Set(cl.rows.out || []);
      for (const [k, t] of Object.entries(byType)) {
        const isIt = (x) => (item.h ? x.h === item.h : hidingSameCase(x, item));
        for (const x of t.rows || []) if (isIt(x)) out.add(x.h);
        byType[k] = { ...t, rows: (t.rows || []).filter((x) => !isIt(x)) };
      }
      if (item.h) out.add(item.h);
      await saveCaseRows({ ...cl.rows, byType, out: [...out] }, cl.index);
    }).catch((err) => watchLog('warn', `Gizlenen dava, saklanan dava listesinden çıkarılamadı (${(err && err.message) || err}); liste yenilenince çıkar.`, job.tabId)));
    // It is not looked for by the queue any more, nor by a download that waits
    if (item.h) {
      await updateQueue({ type: 'hidden', h: item.h });
      const work = (await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY];
      for (const j of workOrder.isValid(work) ? work.jobs.filter((x) => x.kind === workOrder.KIND.DOWNLOAD && x.h === item.h && (x.kept || (x.state === workOrder.STATE.WAITING && !x.before))) : []) await updateWork({ type: 'cancel', id: j.id });
    }
    // The list of hidden cases read before does not show it yet: read again on that page.
    await chrome.storage.session.remove(HIDDEN_ROWS_KEY).catch(() => {});
  } else if (Array.isArray(result.rows)) {
    // The list as the portal shows it after the case was shown again
    await chrome.storage.session.set({ [HIDDEN_ROWS_KEY]: { at: Date.now(), rows: hiddenRowsOf(result.rows) } });
  } else {
    const got = await chrome.storage.session.get(HIDDEN_ROWS_KEY).catch(() => ({}));
    const hr = got && got[HIDDEN_ROWS_KEY];
    if (hr && Array.isArray(hr.rows)) {
      await chrome.storage.session.set({ [HIDDEN_ROWS_KEY]: { ...hr, rows: hr.rows.filter((x) => !(hidingSame(x.no, item.no) && (!item.unit || hidingSameName(x.unit, item.unit))
        && (!item.type || hidingSameName(x.type, item.type)) && (!item.opened || hidingSame(x.opened, item.opened)))) } });
    }
  }
}
/** Rows of the list of hidden cases as kept in the session memory: unit, number, kind, opening date only. */
const hiddenRowsOf = (rows) => (Array.isArray(rows) ? rows : []).slice(0, 5000).map((r) => ({ unit: String(r.unit || ''), no: String(r.no || ''), type: String(r.type || ''), opened: String(r.opened || '') }));
const hidingSame = (a, b) => String(a || '').replace(/\s+/g, '') === String(b || '').replace(/\s+/g, '');
const hidingSameName = (a, b) => String(a || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR') === String(b || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR');
/** A row of the list of cases and a case to hide without its digest: esas no, court, and the type and opening date when known. */
const hidingSameCase = (x, item) => hidingSame(x.no, item.no) && hidingSameName(x.court, item.court)
  && (!item.type || !x.type || hidingSameName(x.type, item.type)) && (!item.opened || !x.opened || hidingSame(x.opened, item.opened));

let hideChain = Promise.resolve();

/** The user did not agree (or did not answer in time): the cases not done yet are not done; the work ends. */
function declineRest(rec) {
  const rest = rec.items.slice(rec.i).map((item) => ({ ...item, outcome: 'declined', error: '' }));
  if (rest.length) watchLog('warn', `${rec.kind === 'hide' ? 'Dava dosyası gizleme' : 'Gizliliği kaldırma'}: onay verilmediği için ${rest.length} dava dosyasında işlem yapılmadı.`, rec.tabId);
  return { ...rec, results: [...rec.results, ...rest], i: rec.items.length, tries: 0, state: 'done' };
}

/** The user cancelled the work: the cases not done yet are left as they are; the work ends. */
function cancelRest(rec) {
  const rest = rec.items.slice(rec.i).map((item) => ({ ...item, outcome: 'cancelled', error: '' }));
  watchLog('warn', `${hideWorkName(rec.kind)}: iptal edildi${rec.kind === 'read' ? '' : `; ${rest.length} dava dosyasında işlem yapılmadı`}.`, rec.tabId);
  return { ...rec, results: [...rec.results, ...rest], i: rec.items.length, tries: 0, state: 'done' };
}
const hideWorkName = (kind) => ({ hide: 'Dava dosyası gizleme', unhide: 'Gizliliği kaldırma', read: 'Gizli dava dosyaları listesi' })[kind];

/**
 * The hiding work is cancelled on a page of Kâtip: the step under way in the UYAP tab ends first (a
 * question open there is answered “İptal”: the consent is 'no' from now on), the cases left are not
 * touched, those done stay done. jobAt: the work the page showed.
 */
function cancelHideJob(jobAt = 0) {
  const job = hideChain.then(async () => {
    const rec = await readHideJob();
    if (!rec || !hideJobRunning(rec) || (jobAt && rec.at !== jobAt)) return { ok: false, error: 'Süren bir gizleme işlemi yok.' };
    if (!rec.cancel) await chrome.storage.session.set({ [HIDE_JOB_KEY]: { ...rec, consent: 'no', cancel: true } });
    return { ok: true, tabId: rec.tabId, at: rec.at };
  });
  hideChain = job.catch(() => {});
  job.then((r) => (r.ok ? endUnansweredCancel(r) : null)).catch(() => {});
  return job.then(({ ok, error }) => (ok ? { ok } : { ok, error }));
}

/**
 * A UYAP tab that does not answer at all ends no step: a cancelled work would hold back every other work
 * until its time limit. It is closed; how the case under way ended is not known, and said so.
 */
const CANCEL_ASKS = 4;
const CANCEL_ASK_MS = 4000;
async function endUnansweredCancel({ tabId, at }) {
  for (let n = 0; n < CANCEL_ASKS; n += 1) {
    const answer = await Promise.race([
      chrome.tabs.sendMessage(tabId, { type: MSG.PORTAL_SESSION }).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), CANCEL_ASK_MS))
    ]);
    // It answers: its step ends the work, unless its page does not work at it at all (a page loaded before the
    // record followed the tab to its new id)
    if (answer && !(answer.state && answer.state.hiding === false)) return;
    await new Promise((resolve) => setTimeout(resolve, CANCEL_ASK_MS));
  }
  const rec = await readHideJob();
  if (rec && rec.at === at && rec.cancel) await hideJobStep('fail', tabId, { error: 'İptal edildi; UYAP sekmesi yanıt vermediği için o anda işlenen dava dosyasının sonucu bilinmiyor. Kalanlara dokunulmadı.' }, at);
}

/**
 * A step of the work from its UYAP tab: begin (the item to do now), item (its result), fail. at: the work the
 * step belongs to; one that comes after its work ended does nothing to the work begun in that tab since.
 */
function hideJobStep(op, tabId, data, at = 0) {
  const job = hideChain.then(async () => {
    const rec = await readHideJob();
    if (!rec || rec.state !== 'running' || rec.tabId !== tabId || (at && rec.at !== at)) return { ok: false };
    const save = (next) => chrome.storage.session.set({ [HIDE_JOB_KEY]: { ...next, updatedAt: Date.now() } }).then(() => ({ ok: true, job: next }));
    if (op === 'consent') {
      if (consentExpired(rec)) return save(expireConsent(rec)).then(() => ({ ok: true, consent: 'no', expired: true }));
      return { ok: true, consent: rec.consent || 'pending' };
    }
    if (op === 'asked') {
      // The first question of the work is the one shown to the user; later ones do not replace it.
      if (rec.question) return { ok: true, job: rec };
      const time = await consentTime();
      return save({ ...rec, question: String((data && data.text) || '').slice(0, 2000), consentMs: time, consentUntil: Date.now() + time });
    }
    if (op === 'begin') {
      if (!hideJobRunning(rec)) return save({ ...rec, state: 'failed', error: 'Süre sınırı aşıldı.' });
      if (rec.cancel) return save(cancelRest(rec));
      if (rec.consent === 'no') return save(declineRest(rec));
      let next = { ...rec, results: rec.results.slice() };
      // An item the reloaded page could not finish in HIDE_JOB_TRIES loads is given up.
      while (next.i < next.items.length && next.tries >= HIDE_JOB_TRIES) {
        const result = { outcome: 'failed', error: 'Sayfa birkaç kez yeniden yüklendi.' };
        next.results.push({ ...next.items[next.i], ...result });
        await afterHideItem(next, next.items[next.i], result);
        next = { ...next, i: next.i + 1, tries: 0 };
      }
      if (next.i >= next.items.length) return save({ ...next, state: 'done' });
      return save({ ...next, tries: next.tries + 1 });
    }
    if (op === 'item') {
      const result = data && typeof data === 'object' ? data : {};
      const outcome = ['done', 'notfound', 'notdone', 'declined', 'failed'].includes(result.outcome) ? result.outcome : 'failed';
      const item = rec.items[rec.i];
      if (!item) return save({ ...rec, state: 'done' });
      // Turned down because of it; any other end of this case is told as it is, the rest is left
      if (rec.cancel && outcome === 'declined') return save(cancelRest(rec));
      // The portal's question was turned down on the page (or not answered): this case and the rest are not done.
      if (outcome === 'declined') return save(declineRest({ ...rec, consent: 'no' }));
      await afterHideItem(rec, item, { ...result, outcome });
      const results = [...rec.results, { ...item, outcome, error: String(result.error || '').slice(0, 300), ...(rec.kind === 'read' ? { count: Array.isArray(result.rows) ? result.rows.length : 0 } : {}) }];
      const i = rec.i + 1;
      const next = { ...rec, results, i, tries: 0, state: i >= rec.items.length ? 'done' : 'running' };
      return save(rec.cancel && next.state === 'running' ? cancelRest(next) : next);
    }
    return save({ ...rec, state: 'failed', error: String((data && data.error) || 'İşlem yarıda kaldı.').slice(0, 600) });
  });
  hideChain = job.catch(() => {});
  return job;
}

/**
 * Chrome gave the tab a new id: the cases being hidden there follow it. Left with the old id, the
 * reloaded page could not go on with them, and every other work in every UYAP tab would be refused
 * until the work's time limit.
 */
function retabHideJob(from, to) {
  const job = hideChain.then(async () => {
    const rec = await readHideJob();
    if (!rec || rec.state !== 'running' || rec.tabId !== from) return { ok: false };
    await chrome.storage.session.set({ [HIDE_JOB_KEY]: { ...rec, tabId: to } });
    return { ok: true };
  });
  hideChain = job.catch(() => {});
  return job;
}

/** The page of the tab's new id may have been loaded before the record followed it: it is told to go on, once. */
const RETAB_LOOK_MS = 4000;
async function goOnHiding(tabId) {
  await new Promise((resolve) => setTimeout(resolve, RETAB_LOOK_MS));
  const page = await chrome.tabs.sendMessage(tabId, { type: MSG.PORTAL_SESSION }).catch(() => null);
  const rec = await readHideJob();
  if (!page || !page.state || page.state.hiding !== false || !rec || rec.state !== 'running' || rec.tabId !== tabId) return;
  await chrome.tabs.sendMessage(tabId, { type: MSG.HIDE_JOB_RUN, again: true, at: rec.at }).catch(() => null);
}

/** No answer came in time to the question shown to the user. */
const consentExpired = (rec) => rec.consent === 'pending' && Number(rec.consentUntil) > 0 && Date.now() > Number(rec.consentUntil);
function expireConsent(rec) {
  watchLog('warn', `${rec.kind === 'hide' ? 'Dava dosyası gizleme' : 'Gizliliği kaldırma'}: Kâtip penceresinde onay süresi doldu; portalın sorusu “İptal” ile yanıtlanacak.`, rec.tabId);
  return { ...rec, consent: 'no', expired: true };
}

/** The user's answer on the extension's page: given once, while the work runs and before it was given. */
function hideJobConsent(yes, jobAt = 0) {
  const job = hideChain.then(async () => {
    const rec = await readHideJob();
    if (!rec || rec.kind === 'read' || !hideJobRunning(rec)) return { ok: false, error: 'Süren bir gizleme işlemi yok.' };
    // The answer belongs to the work its window was opened for, never to one begun since
    if (jobAt && rec.at !== jobAt) return { ok: false, error: 'Bu pencerenin işi sona erdi; şu anda başka bir gizleme işlemi sürüyor. Yanıt ona uygulanmadı.' };
    if (consentExpired(rec)) {
      await chrome.storage.session.set({ [HIDE_JOB_KEY]: { ...expireConsent(rec), updatedAt: Date.now() } });
      return { ok: true, consent: 'no', expired: true, consentMs: rec.consentMs || 0 };
    }
    if (rec.consent !== 'pending') return { ok: true, consent: rec.consent, expired: Boolean(rec.expired), consentMs: rec.consentMs || 0 };
    if (yes && !rec.question) return { ok: false, error: 'Portalın sorusu henüz gelmedi.' };
    await chrome.storage.session.set({ [HIDE_JOB_KEY]: { ...rec, consent: yes ? 'yes' : 'no', updatedAt: Date.now() } });
    watchLog('info', `${rec.kind === 'hide' ? 'Dava dosyası gizleme' : 'Gizliliği kaldırma'}: portalın sorusu Kâtip penceresinde ${yes ? 'onaylandı' : 'onaylanmadı'} (${rec.items.length} dava dosyası).`, rec.tabId);
    return { ok: true, consent: yes ? 'yes' : 'no' };
  });
  hideChain = job.catch(() => {});
  return job;
}

/** The state of the work for the pages: { job (results told by number and court), rows of the hidden cases }. */
async function hideJobState() {
  const job = await readHideJob();
  const got = await chrome.storage.session.get(HIDDEN_ROWS_KEY).catch(() => ({}));
  const hidden = got && got[HIDDEN_ROWS_KEY];
  return {
    ok: true,
    job: job ? { labels: job.items.map((x) => [x.no, x.court || x.unit, x.type].filter(Boolean).join(' - ')).filter(Boolean), kind: job.kind, state: hideJobRunning(job) ? 'running' : job.state === 'running' ? 'failed' : job.state, error: job.error || '', consent: job.consent || 'pending', expired: Boolean(job.expired), consentMs: Number(job.consentMs) || 0, cancel: Boolean(job.cancel), question: job.question || '', total: job.items.length, done: job.i, results: job.results.map((r) => ({ ...r, text: hideResultText(job.kind, r) })), at: job.at } : null,
    hidden: hidden && Array.isArray(hidden.rows) ? hidden : null,
    portalTabId: ((await findPortalTab()) || {}).id || null
  };
}

/*
 * Looking for a new version (shared/update-check.js). Never before the agreement of the installed
 * version was accepted; automatically only as often as the user chose (Chrome's start, the extension
 * window), or when the user asks. Only GitHub's public list of releases is asked, with nothing of the
 * user in the request. A new version is told once by a desktop notification (when allowed) and, until
 * it is installed, in the extension window and on the Hakkında page. Nothing is downloaded or installed.
 */
const updateCheck = globalThis.UyapDownloader.updateCheck;
const UPDATE_NOTE_ID = 'katip-guncelleme';
const UPDATE_FETCH_MS = 15000;
let updateRunning = null;

async function readUpdate() {
  const got = await chrome.storage.local.get([updateCheck.PREF_KEY, updateCheck.STATE_KEY]).catch(() => ({}));
  const state = got && got[updateCheck.STATE_KEY];
  return { pref: updateCheck.cleanPref(got && got[updateCheck.PREF_KEY]), state: state && typeof state === 'object' ? state : {} };
}

async function updateState() {
  const { pref, state } = await readUpdate();
  const installed = chrome.runtime.getManifest().version;
  return {
    ok: true,
    pref,
    installed,
    accepted: isAgreementAccepted(await readAgreementRecord()),
    checkedAt: Number(state.checkedAt) || 0,
    error: String(state.error || ''),
    latest: updateCheck.cleanLatest(state.latest),
    newer: updateCheck.newerThan(state, installed),
    running: Boolean(updateRunning)
  };
}

async function maybeCheckUpdate() {
  const { pref, state } = await readUpdate();
  if (!updateCheck.isDue(pref, state)) return { ok: true, skipped: true };
  return checkUpdate(false);
}

/** One look at GitHub's releases (one at a time); { ok, ...updateState } or { ok: false, error }. */
function checkUpdate(manual) {
  if (!updateRunning) {
    updateRunning = (async () => {
      if (!isAgreementAccepted(await readAgreementRecord())) {
        return { ok: false, error: 'Kullanıcı sözleşmesi kabul edilmeden güncelleme denetimi yapılmaz.' };
      }
      const { state } = await readUpdate();
      const next = { ...state, checkedAt: Date.now(), error: '' };
      try {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), UPDATE_FETCH_MS);
        try {
          const resp = await fetch(updateCheck.RELEASES_API, { method: 'GET', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', headers: { Accept: 'application/vnd.github+json' }, signal: ctl.signal });
          if (!resp.ok) throw new Error(`GitHub yanıtı: ${resp.status}`);
          const releases = await resp.json();
          next.latest = updateCheck.latestRelease(releases);
          next.newIds = updateCheck.newIdVersions(releases);
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        next.error = err && err.name === 'AbortError' ? 'GitHub yanıt vermedi.' : `Sürüm bilgisi alınamadı (${(err && err.message) || String(err)}).`;
      }
      const newer = updateCheck.newerThan(next, chrome.runtime.getManifest().version);
      if (newer && next.notified !== newer.version) {
        next.notified = newer.version;
        if (!manual) {
          await desktopNote(UPDATE_NOTE_ID, 'Kâtip: yeni sürüm', `Kâtip ${newer.version} yayımlandı. Kâtip kendini güncellemez; ayrıntılar ve yeni sürümün lisansı Hakkında sayfasındadır.`).catch(() => null);
        }
      }
      await chrome.storage.local.set({ [updateCheck.STATE_KEY]: next });
      // The result in the activity log; a check the user asked for is written by auditMessage too
      logActivity({
        y: manual ? activityLib.WHO.USER : activityLib.WHO.AUTO,
        k: 'katip',
        o: next.error ? 'guncelleme-denetlenemedi' : newer ? 'yeni-surum-var' : 'kendisi-guncel',
        m: next.error ? 'Güncelleme denetlenemedi' : newer ? `Yeni sürüm yayımlanmış: ${newer.version}` : 'Kâtip güncel',
        yer: 'arka-plan',
        a: { kip: manual ? 'elle' : 'kendiliginden', surum: chrome.runtime.getManifest().version, yeni: newer ? newer.version : undefined },
        s: next.error ? 'hata' : 'tamam',
        kod: next.error ? diagnosticsLib.scrub(next.error) : ''
      });
      return next.error ? { ok: false, error: next.error } : { ok: true };
    })().finally(() => { updateRunning = null; });
  }
  return updateRunning.then(async (r) => ({ ...(await updateState()), ...r }));
}

/** The Hakkında page in the one Kâtip tab: the open one is brought forward. */
async function openAboutPage() {
  await self.UyapDownloader.shell.openPage('about', { keepOpen: true });
}

/** The İşler page in the one Kâtip tab. */
async function openJobsPage() {
  await self.UyapDownloader.shell.openPage('jobs', { keepOpen: true });
}

/** Plain records of earlier builds are sealed, each checked before it replaces the plain one. */
async function sealPlainRecords() {
  await (watchChain = watchChain.then(async () => {
    const got = await chrome.storage.local.get(caseWatch.LIST_KEY).catch(() => ({}));
    const stored = got && got[caseWatch.LIST_KEY];
    if (stored && secureStore.watchListNeedsSealing(stored)) {
      const plain = await secureStore.unpackWatchList(stored);
      await chrome.storage.local.set({ [caseWatch.LIST_KEY]: await secureStore.packWatchList(plain) });
    }
  }).catch(() => {}));
  await (namingChain = namingChain.then(async () => {
    const got = await chrome.storage.local.get(STORAGE_KEYS.NAMING_DECISIONS).catch(() => ({}));
    const stored = got && got[STORAGE_KEYS.NAMING_DECISIONS];
    if (stored && typeof stored === 'object' && !secureStore.isSealed(stored)) {
      await chrome.storage.local.set({ [STORAGE_KEYS.NAMING_DECISIONS]: await secureStore.sealVerified(stored) });
    }
  }).catch(() => {}));
}

/** The records kept by case and the notes and reminders of earlier builds, whose digests stood in plain. */
async function sealPlainDigests() {
  const seal = async (key) => {
    const got = await chrome.storage.local.get(key).catch(() => ({}));
    const v = got && got[key];
    if (v && typeof v === 'object' && !secureStore.isSealed(v)) await writeKept({ [key]: v });
  };
  await withStorageLock(async () => {
    for (const key of [STORAGE_KEYS.COMPLETED_INDEX, STORAGE_KEYS.SESSION_CHECKPOINTS]) await seal(key);
  }).catch(() => {});
  // The comparison lists of earlier builds go into records of their own (tried again before the next one is kept)
  await withStorageLock(() => knownDocs.migrate()).catch(() => {});
  await (watchChain = watchChain.then(() => seal(caseWatch.CASE_LIST_KEY)).catch(() => {}));
  await noteBook.sealDigests().catch(() => {});
  await reminderBook.sealDigests().catch(() => {});
}

async function findPortalTab(skip = []) {
  const tabs = (await chrome.tabs.query({}).catch(() => [])).filter((t) => isSupportedPortalUrl(t.url || t.pendingUrl || '') && !skip.includes(t.id));
  if (!tabs.length) return null;
  const win = await chrome.windows.getLastFocused().catch(() => null);
  return tabs.find((t) => t.active && win && t.windowId === win.id) ||
    tabs.slice().sort((a, b) => (Number(b.lastAccessed) || 0) - (Number(a.lastAccessed) || 0))[0];
}

/** The reminder answered with “Tamam” in this browser session: { hs } (the due cases then). */
async function readWatchAck() {
  const got = await chrome.storage.session.get(caseWatch.REMIND_KEY).catch(() => ({}));
  const ack = got && got[caseWatch.REMIND_KEY];
  return ack && Array.isArray(ack.hs) ? ack : null;
}

/**
 * Recalls the due cases (the browser started; “Takip sürelerini denetle”): the badge, the popup's
 * question (asked again after the button) and, when chosen and allowed, a desktop notification.
 */
async function remindWatch(source) {
  if (!(await agreementAccepted())) {
    await refreshWatchBadge().catch(() => {});
    return { ok: false, needsAgreement: true, error: AGREEMENT_REQUIRED_MESSAGE };
  }
  await watchChain;
  const { list } = await readWatchState();
  const due = caseWatch.dueCases(list, Date.now());
  const listDue = caseWatch.isCaseListDue((await readCaseListState()).index, Date.now());
  await refreshWatchBadge(list);
  if (source === 'button') await chrome.storage.session.remove(caseWatch.REMIND_KEY).catch(() => {});
  if (!due.length && !listDue) return { ok: true, due: 0, listDue: false };
  const prefs = await readWatchPrefs();
  let desktop = null;
  if (prefs.remind && prefs.desktop) {
    desktop = await desktopNote(WATCH_NOTE_ID, 'Kâtip: dava takibi',
      `${[due.length ? `Takip süresi dolan ${due.length} dava` : '', listDue ? 'yenileme süresi dolan dava listesi' : ''].filter(Boolean).join(' ve ')} var. Denetim, UYAP Vatandaş Portal’a kendiniz giriş yaptığınızda sorulur; Kâtip portalı açmaz.`.replace(/^./, (x) => x.toLocaleUpperCase('tr-TR')));
  }
  return { ok: true, due: due.length, listDue, desktop };
}

/**
 * A check ended in a UYAP tab: what it found (counts only, no case name) is kept for this browser
 * session and shown on the extension's pages (watch page, popup). When the UYAP tab was not in view,
 * it is also told by a desktop notification, if one is chosen and allowed.
 */
async function watchDone(message) {
  const text = String(message.text || '').slice(0, 400);
  if (!text) return { ok: false, error: 'Geçersiz istek.' };
  const result = { at: Date.now(), text, newDocs: Math.max(0, Number(message.newDocs) || 0) };
  await chrome.storage.session.set({ [caseWatch.RESULT_KEY]: result }).catch(() => {});
  updateWork({ type: 'result', text: `Denetim bitti: ${text}`, tone: 'info', about: 'watch' }).catch(() => {});
  const prefs = await readWatchPrefs();
  if (message.hidden === true && prefs.desktop) await desktopNote(WATCH_NOTE_ID, 'Kâtip: dava takibi', text);
  return { ok: true };
}

/**
 * The UYAP session ended and the work in a tab paused: besides the page and the popup, a desktop
 * notification tells it when the user has allowed notifications (the permission of the watch page).
 */
async function sessionEndedNotice(message) {
  const what = String(message.what || 'İşlem').slice(0, 60);
  const res = await desktopNote(SESSION_NOTE_ID, 'Kâtip: UYAP oturumu sona erdi',
    String(message.text || '').slice(0, 300) || `${what} duraklatıldı. Portala yeniden giriş yapıldıktan sonra eklentide “Devam et” ile kaldığı yerden sürer.`, 1);
  return { ok: true, shown: res.shown };
}

/**
 * A desktop notification, when the user has allowed them (the optional permission of the watch
 * page). Every one has an id of its own: Windows shows again only a new one, not one put in place of
 * an earlier one. When the permission was granted after this service worker started, the extension
 * API may not be bound yet: the worker's own notifications show it then. What failed is logged.
 */
async function desktopNote(kind, title, message, priority = 0, extra = {}) {
  const allowed = await chrome.permissions.contains({ permissions: ['notifications'] }).catch(() => false);
  if (!allowed) return { shown: false, reason: 'Chrome bildirim izni yok.' };
  const id = `${kind}:${Date.now()}`;
  let reason = '';
  if (chrome.notifications && typeof chrome.notifications.create === 'function') {
    bindWatchNotifications();
    reason = await new Promise((resolve) => {
      const opts = { type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, priority };
      if (extra.buttons) opts.buttons = extra.buttons.map((b) => ({ title: b.title }));
      if (extra.requireInteraction) opts.requireInteraction = true;
      chrome.notifications.create(id, opts, () => resolve(chrome.runtime.lastError ? chrome.runtime.lastError.message || 'bilinmeyen hata' : ''));
    });
    if (!reason) return { shown: true };
  }
  if (self.registration && typeof self.registration.showNotification === 'function') {
    try {
      const opts = { body: message, icon: chrome.runtime.getURL('icons/icon128.png'), tag: id, data: { kind } };
      if (extra.buttons) opts.actions = extra.buttons.map((b) => ({ action: b.action, title: b.title }));
      if (extra.requireInteraction) opts.requireInteraction = true;
      await self.registration.showNotification(title, opts);
      return { shown: true };
    } catch (err) {
      reason = [reason, (err && err.message) || String(err)].filter(Boolean).join('; ');
    }
  }
  watchLog('warn', `Masaüstü bildirimi gösterilemedi: ${reason || 'bildirim arayüzü yok'}.`);
  return { shown: false, reason: reason || 'bildirim arayüzü yok' };
}
const SESSION_NOTE_ID = 'katip-oturum-sona-erdi';

/** Clicks on the desktop notification open the watch page (bound when the permission is there). */
let watchNotesBound = false;
function bindWatchNotifications() {
  if (watchNotesBound || !chrome.notifications || !chrome.notifications.onClicked) return;
  watchNotesBound = true;
  chrome.notifications.onClicked.addListener((id) => {
    chrome.notifications.clear(id, () => void chrome.runtime.lastError);
    if (String(id).split(':')[0] === WATCH_NOTE_ID) openWatchPage().catch(() => {});
    if (String(id).split(':')[0] === UPDATE_NOTE_ID) openAboutPage().catch(() => {});
    if (String(id).split(':')[0] === WORK_NOTE_ID) openJobsPage().catch(() => {});
    if (String(id).split(':')[0] === REMINDER_NOTE_ID) openRemindersPage(String(id).split(':')[1]).catch(() => {});
  });
  if (chrome.notifications.onButtonClicked) {
    chrome.notifications.onButtonClicked.addListener((id, index) => {
      chrome.notifications.clear(id, () => void chrome.runtime.lastError);
      const [kind, remId] = String(id).split(':');
      if (kind === REMINDER_NOTE_ID) answerFromNotification(remId, index === 0 ? 'done' : 'snooze').catch(() => {});
    });
  }
}
// The same for a notification the worker showed itself
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  if (e.notification.data && e.notification.data.kind === WATCH_NOTE_ID) e.waitUntil(openWatchPage().catch(() => {}));
  if (e.notification.data && e.notification.data.kind === UPDATE_NOTE_ID) e.waitUntil(openAboutPage().catch(() => {}));
  if (e.notification.data && e.notification.data.kind === WORK_NOTE_ID) e.waitUntil(openJobsPage().catch(() => {}));
  const kind = String((e.notification.data && e.notification.data.kind) || '');
  if (kind.split(':')[0] === REMINDER_NOTE_ID) {
    const remId = kind.split(':')[1];
    if (e.action === 'done' || e.action === 'snooze') e.waitUntil(answerFromNotification(remId, e.action).catch(() => {}));
    else e.waitUntil(openRemindersPage(remId).catch(() => {}));
  }
});
bindWatchNotifications();
if (chrome.permissions && chrome.permissions.onAdded) chrome.permissions.onAdded.addListener(() => bindWatchNotifications());

/** The watch page in the one Kâtip tab: the open one is brought forward. */
async function openWatchPage() {
  await self.UyapDownloader.shell.openPage({ path: WATCH_PAGE }, { keepOpen: true });
}

/**
 * A logged-in portal page was loaded (or the login/error page was seen: ended), or the time of the
 * watch came while one is open (timed: not a load of the page). Gives whether it starts a new UYAP
 * session and whether the user is to be asked about the due cases now: at the start of a UYAP
 * session, and later in it only about what fell due after the last question; not while a
 * check goes on, and only when the page is free for it (idle).
 */
function watchPortalLoad(message, tabId = null) {
  const job = watchChain.then(async () => {
    const now = Date.now();
    const got = await chrome.storage.session.get(caseWatch.PORTAL_KEY).catch(() => ({}));
    const marks = (got && got[caseWatch.PORTAL_KEY]) || {};
    // The question was never shown (a work began before the tab was looked at): it is asked again
    if (message.unasked === true) {
      await chrome.storage.session.set({ [caseWatch.PORTAL_KEY]: { ...marks, asked: 0, askedAt: 0 } });
      return { ok: true };
    }
    if (message.ended === true) {
      updateWork({ type: 'session', tabId }).catch(() => {});
      // Once for a session that was seen open (the login page may be loaded many times)
      if (marks.lastLoadAt && marks.ended !== true) logActivity({ y: activityLib.WHO.KATIP, k: 'portal', o: 'portal-oturumu-kapandi', m: 'UYAP oturumunun kapandığı görüldü', yer: 'portal' });
      await chrome.storage.session.set({ [caseWatch.PORTAL_KEY]: { ...marks, ended: true } });
      return { ok: true };
    }
    const timed = message.timed === true;
    // The time came in a tab whose session has ended or lapsed: asked at the next login instead.
    if (timed && (!marks.lastLoadAt || marks.ended === true || now - Number(marks.lastLoadAt) >= caseWatch.SESSION_GAP_MS)) return { ok: true, ask: false, due: [], listDue: false };
    const { fresh, marks: loaded } = caseWatch.portalLoad(marks, now);
    const next = timed ? { ...loaded, lastLoadAt: Number(marks.lastLoadAt) } : loaded;
    const { list, run } = await readWatchState();
    const due = caseWatch.dueCases(list, now);
    const index = (await readCaseListState()).index;
    const listDue = caseWatch.isCaseListDue(index, now);
    let ask = false;
    const latest = caseWatch.latestDueAt(list, due.map((c) => c.h), index, listDue);
    if (message.idle === true && (due.length || listDue) && !run && caseWatch.askNow(next, latest)) {
      ask = true;
      next.asked = next.sessionStart;
      next.askedAt = now;
    }
    await chrome.storage.session.set({ [caseWatch.PORTAL_KEY]: next });
    if (fresh && !timed) logActivity({ y: activityLib.WHO.KATIP, k: 'portal', o: 'portal-oturumu-acildi', m: 'UYAP oturumunun açıldığı görüldü', yer: 'portal', a: { takip_suresi_dolan: due.length || undefined, liste_suresi_doldu: listDue || undefined, soru: ask || undefined } });
    if (fresh) refreshWatchBadge(list).catch(() => {});
    return { ok: true, fresh, ask, due: due.map((c) => c.h), listDue };
  });
  watchChain = job.catch(() => {});
  return job;
}

/** “Şimdi denetle” of the watch page or the popup: the check runs in a portal tab. */
async function startWatchCheck(hs, list, types) {
  const tab = await findPortalTab();
  if (!tab) return { ok: false, error: 'Açık bir UYAP Vatandaş Portal sekmesi bulunamadı. Portala giriş yapıldıktan sonra yeniden denenmelidir.' };
  // list: 'only' (“Listeyi yenile”), true (with the cases), else the list is read when it is due
  // types: the yargı türleri of this reading only (the queue page's choice); else the list's own choice
  const resp = await chrome.tabs.sendMessage(tab.id, { type: MSG.WATCH_CHECK, hs: Array.isArray(hs) ? hs : null, list: list === 'only' || list === true ? list : null, ...(Array.isArray(types) ? { types: types.map(String) } : {}) }).catch(() => null);
  if (!resp) return { ok: false, error: 'UYAP sekmesi yanıt vermedi. Sekme yenilenip yeniden denenmelidir.' };
  if (!resp.ok) return { ok: false, error: resp.error || 'Denetim başlatılamadı.' };
  return { ok: true, tabId: tab.id, ...(resp.queued ? { queued: resp.queued } : {}) };
}

/** “Yenileri indir”: the watched cases with new documents are downloaded by a queue, new ones only. */
async function downloadWatchedNew(hs) {
  await watchChain;
  const { list } = await readWatchState();
  const want = Array.isArray(hs) ? new Set(hs) : null;
  const cases = list ? list.cases.filter((c) => c.newCount > 0 && (!want || want.has(c.h))) : [];
  if (!cases.length) return { ok: false, error: 'Yeni evrakı bulunan takip edilen dava yok.' };
  const tab = await findPortalTab();
  if (!tab) return { ok: false, error: 'Açık bir UYAP Vatandaş Portal sekmesi bulunamadı. Portala giriş yapıldıktan sonra yeniden denenmelidir.' };
  const resp = await chrome.tabs.sendMessage(tab.id, {
    type: MSG.QUEUE_START,
    cases: cases.map((c) => ({ h: c.h, q: c.q })),
    queries: list.queries,
    onlyNew: true
  }).catch(() => null);
  if (!resp) return { ok: false, error: 'UYAP sekmesi yanıt vermedi. Sekme yenilenip yeniden denenmelidir.' };
  if (!resp.ok) return { ok: false, error: resp.error || 'Dava kuyruğu başlatılamadı.' };
  await chrome.tabs.create({ url: chrome.runtime.getURL(`src/queue/queue.html?tabId=${tab.id}`), windowId: tab.windowId, index: tab.index + 1 }).catch(() => {});
  return { ok: true, tabId: tab.id, cases: cases.length, told: (resp.state && resp.state.told) || '', ...(resp.queued ? { queued: resp.queued } : {}) };
}

// Every start of the browser: due cases are recalled (no tab is opened). Records of earlier builds
// are cleared.
chrome.runtime.onStartup.addListener(() => {
  sealPlainRecords().then(sealPlainDigests).catch(() => {});
  remindWatch('startup').catch(() => {});
  // The look for a new version, when due (never before the agreement was accepted)
  maybeCheckUpdate().catch(() => {});
  // Reminders whose time came while the browser was closed are shown now (marked late)
  reminderTick().catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => {
  sealPlainRecords().then(sealPlainDigests).catch(() => {});
  chrome.storage.session.remove(caseWatch.OLD_SESSION_KEY).catch(() => {});
  chrome.storage.local.remove(STORAGE_KEYS.OLD_WATCH_PREFS).catch(() => {});
  // The badge follows; the alarm of the watch's time of day is set again with it.
  carryOverWatchTimes().catch(() => {}).then(() => refreshWatchBadge()).catch(() => {});
  reminderTick().catch(() => {});
});
// The reminder switched on or off on the watch page: the badge follows.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[STORAGE_KEYS.WATCH_PREFS]) refreshWatchBadge().catch(() => {});
});
// The agreement accepted: what waited for it is shown now (reminders whose time came, marked late;
// the badge; the alarms set again). Taken back (another version): the badge is cleared.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[STORAGE_KEYS.AGREEMENT]) return;
  refreshWatchBadge().catch(() => {});
  reminderTick().catch(() => {});
  agreementAccepted().then((yes) => (yes ? scheduleBackupAlarm() : null)).catch(() => {});
});

/*
 * Keeping the UYAP session alive during a long download: before the tab is reloaded, what the
 * reloaded page needs to find the case and go on is kept in chrome.storage.session (memory only,
 * never written to disk, cleared when the browser closes; only the extension's own pages and this
 * worker can read it). It belongs to one tab, is cleared when the download goes on, ends or is
 * stopped, or the tab is closed, and is not used after SESSION_REFRESH.RECORD_TTL_MS (one kept while a short
 * work is done is made lean before that: leanKeptRuns).
 */
const refreshRecord = globalThis.UyapDownloader.refreshRecord;
function refreshRecordKey(tabId) {
  return `${SESSION_REFRESH.STORAGE_PREFIX}${tabId}`;
}

async function saveRefreshRecord(tabId, record) {
  const key = refreshRecordKey(tabId);
  const value = { ...record, tabId, savedAt: Date.now() };
  try {
    await chrome.storage.session.set({ [key]: value });
    return { ok: true, rescan: false };
  } catch {
    // Too large for the session memory (1 MB before Chrome 112): only what is needed to find the
    // case again is kept; the reloaded page reads the case's pages once more.
    await chrome.storage.session.set({ [key]: { ...refreshRecord.leanRecord(value), lean: false } });
    return { ok: true, rescan: true };
  }
}

/**
 * The runs put away for a short work: none of UYAP's evrak ids is kept for longer than RECORD_TTL_MS. What is
 * left is enough to find the case, to read its list again and to leave what was downloaded alone. Looked at
 * every minute (expireWork), so a little before the time is up. loaded: the tab whose page was just loaded:
 * its run needs the record until its case is open again, which may take a while and load the page once more.
 */
const LEAN_BEFORE_MS = 90 * 1000;
async function leanKeptRuns(loaded = null) {
  const work = (await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY];
  const { QUEUE, DOWNLOAD } = workOrder.KIND;
  for (const j of workOrder.isValid(work) ? work.jobs.filter((x) => x.kept || (x.tabId === loaded && [QUEUE, DOWNLOAD].includes(x.kind))) : []) {
    const key = refreshRecordKey(j.tabId);
    const record = (await chrome.storage.session.get(key))[key];
    const before = LEAN_BEFORE_MS + (j.tabId === loaded ? SESSION_REFRESH.NAV_TIMEOUT_MS : 0);
    if (!record || record.lean || Date.now() - Number(record.savedAt) < SESSION_REFRESH.RECORD_TTL_MS - before) continue;
    await chrome.storage.session.set({ [key]: refreshRecord.leanRecord(record) });
  }
}

async function leanRecordOf(tabId) {
  const key = refreshRecordKey(tabId);
  const record = (await chrome.storage.session.get(key))[key];
  if (record && !record.lean) await chrome.storage.session.set({ [key]: refreshRecord.leanRecord(record) });
}

/** Chrome gave the tab a new id: the run put away in it goes with it. */
async function retabRefreshRecord(from, to) {
  const key = refreshRecordKey(from);
  const record = (await chrome.storage.session.get(key))[key];
  if (!record) return;
  await chrome.storage.session.set({ [refreshRecordKey(to)]: { ...record, tabId: to } });
  await chrome.storage.session.remove(key);
}

async function takeRefreshRecord(tabId) {
  const key = refreshRecordKey(tabId);
  const stored = await chrome.storage.session.get(key).catch(() => ({}));
  const record = stored ? stored[key] : null;
  if (!record) return null;
  if (record.tabId !== tabId || !(record.lean === true || Date.now() - Number(record.savedAt) <= SESSION_REFRESH.RECORD_TTL_MS)) {
    await chrome.storage.session.remove(key).catch(() => {});
    return null;
  }
  return record;
}

async function clearRefreshRecord(tabId) {
  await chrome.storage.session.remove(refreshRecordKey(tabId)).catch(() => {});
}

const WRITER_URL = 'src/writer/writer.html';
const HEARINGS_URL = 'src/hearings/hearings.html';
const HEARINGS_FILE_NAME = /^durusmalar-\d{8}-\d{8}\.(ics|xlsx|csv|txt)$/;

/** Whether a message came from this page of the extension, open in a tab. */
function isPage(sender, page) {
  return Boolean(sender && sender.id === chrome.runtime.id && sender.tab != null && String(sender.url || '').split(/[?#]/)[0] === chrome.runtime.getURL(page));
}

/**
 * A file a page made, into the root folder of Chrome's download folder; an earlier file of the same name
 * is kept (the new one is numbered).
 */
async function savePageFile(message, allowed) {
  if (!allowed.test(String(message.name || ''))) return { ok: false, error: 'Geçersiz dosya adı.' };
  const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS).catch(() => ({}));
  const rootFolder = formatRootFolderName(sanitizeSettings(stored && stored[STORAGE_KEYS.SETTINGS]).rootFolderName);
  return saveGeneratedDownload(message.url, `${rootFolder}/${message.name}`, 'uniquify');
}

/** The last finished reading of the hearings: given, kept (in the place of the one before) or deleted. */
let hearingsChain = Promise.resolve();
function keptHearings(message) {
  const job = hearingsChain.then(async () => {
    const hl = globalThis.UyapDownloader.hearings;
    if (message.op === 'get') return { ok: true, kept: hl.cleanKept(await readLastReading(LAST_READING.HEARINGS)) };
    if (message.op === 'forget') {
      await folderStore.personalDelete(LAST_READING.HEARINGS);
      return { ok: true };
    }
    const kept = message.op === 'save' ? hl.cleanKept(message.kept) : null;
    if (!kept) return { ok: false, error: 'Geçersiz istek.' };
    await writeLastReading(LAST_READING.HEARINGS, kept);
    return { ok: true };
  });
  hearingsChain = job.catch(() => {});
  return job;
}
let writerCreation = null;

/** Creates the offscreen writer document once; it writes files into the folder chosen by the user. */
async function ensureWriterDocument() {
  if (!chrome.offscreen) {
    throw new Error('Bu Chrome sürümü seçilen klasöre doğrudan yazmayı desteklemiyor.');
  }
  // Being made: it is listed before it can take a message
  if (writerCreation) {
    await writerCreation;
    return;
  }
  const url = chrome.runtime.getURL(WRITER_URL);
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
    if (contexts && contexts.length > 0) return;
  }
  if (!writerCreation) {
    writerCreation = chrome.offscreen
      .createDocument({
        url: WRITER_URL,
        reasons: ['BLOBS'],
        justification: 'İndirilen evrakları kullanıcının seçtiği klasöre yazmak'
      })
      .catch((err) => {
        if (!/single offscreen|already exists/i.test(String(err && err.message))) throw err;
      })
      .finally(() => {
        writerCreation = null;
      });
  }
  await writerCreation;
}

const GENERATED_DOWNLOAD_TIMEOUT_MS = 120000;

/**
 * Saves a file from the writer document into Chrome's download folder. Resolves when Chrome has
 * finished writing.
 *  - conflictAction 'overwrite' (generated files): an earlier generated file of the same name is
 *    replaced (generated names never belong to an original document; the writer document checks the
 *    name before asking);
 *  - conflictAction 'uniquify' (a document UYAP sent without an extension, saved under its planned
 *    name): an existing file is never replaced; Chrome adds " (1)" as for any download.
 */
async function saveGeneratedDownload(url, filename, conflictAction = 'overwrite') {
  const conflict = conflictAction === 'uniquify' ? 'uniquify' : 'overwrite';
  const relPath = downloadPathOf(filename);
  if (!relPath) return { ok: false, error: 'Geçersiz dosya yolu.' };
  const prefix = `blob:${chrome.runtime.getURL('')}`.replace(/\/$/, '');
  if (typeof url !== 'string' || !url.startsWith(prefix)) {
    return { ok: false, error: 'Geçersiz dosya kaynağı.' };
  }
  generatedDownloadUrls.set(url, { filename: relPath, conflictAction: conflict });
  let downloadId = null;
  try {
    downloadId = await chrome.downloads.download({
      url,
      filename: relPath,
      conflictAction: conflict,
      saveAs: false
    });
    if (typeof downloadId !== 'number') return { ok: false, error: 'Dosya indirme klasörüne kaydedilemedi.' };
    generatedDownloadIds.add(downloadId);
    const state = await new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        chrome.downloads.onChanged.removeListener(onChanged);
        clearTimeout(timer);
        resolve(value);
      };
      const onChanged = (delta) => {
        if (delta.id !== downloadId || !delta.state) return;
        if (delta.state.current === 'complete' || delta.state.current === 'interrupted') {
          finish({ state: delta.state.current, error: delta.error && delta.error.current });
        }
      };
      const timer = setTimeout(() => finish({ state: 'timeout' }), GENERATED_DOWNLOAD_TIMEOUT_MS);
      chrome.downloads.onChanged.addListener(onChanged);
      chrome.downloads.search({ id: downloadId }).then((items) => {
        const it = items && items[0];
        if (it && (it.state === 'complete' || it.state === 'interrupted')) finish({ state: it.state, error: it.error });
      }).catch(() => {});
    });
    if (state.state !== 'complete') {
      return { ok: false, downloadId, error: `Dosya indirme klasörüne kaydedilemedi (${state.error || state.state}).` };
    }
    const found = await chrome.downloads.search({ id: downloadId }).catch(() => []);
    return { ok: true, downloadId, path: found && found[0] ? found[0].filename : '' };
  } finally {
    generatedDownloadUrls.delete(url);
    if (typeof downloadId === 'number') {
      setTimeout(() => generatedDownloadIds.delete(downloadId), 60000);
    }
  }
}

/**
 * Files Chrome has saved into "<root folder>/<case folder>/" and that are still on disk, from
 * Chrome's download list: [{ path (relative to the case folder, '/' separated), size,
 * lastModified }]. Only names, sizes and times are read; for a path saved more than once the latest
 * download is kept.
 */
async function findSavedCaseFiles(rootFolderName, caseFolderName) {
  const norm = (t) => String(t || '').normalize('NFC').toLocaleLowerCase('tr-TR');
  const root = String(rootFolderName || '');
  const caseName = String(caseFolderName || '');
  if (!root || !caseName) return [];
  const marker = norm(`/${root}/${caseName}/`);
  const items = await chrome.downloads.search({ query: [caseName], state: 'complete', limit: 0 });
  const byPath = new Map();
  for (const it of items || []) {
    if (!it || it.exists === false || !it.filename) continue;
    const full = String(it.filename).replace(/\\/g, '/').normalize('NFC');
    const at = norm(full).lastIndexOf(marker);
    if (at < 0) continue;
    const rel = full.slice(at + marker.length);
    if (!rel) continue;
    const when = Date.parse(it.endTime || it.startTime || '') || 0;
    const prev = byPath.get(norm(rel));
    if (prev && prev.lastModified >= when) continue;
    const size = typeof it.fileSize === 'number' && it.fileSize >= 0 ? it.fileSize : Number(it.totalBytes);
    byPath.set(norm(rel), { path: rel, size: Number.isFinite(size) && size >= 0 ? size : undefined, lastModified: when });
  }
  return Array.from(byPath.values());
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only claim the response channel for messages this worker actually answers
  // (STATE_PUSH etc. are meant for the popup / sync page).
  if (message && message.type === MSG.STATE_PUSH && sender && sender.id === chrome.runtime.id && sender.tab && isSupportedPortalUrl(sender.tab.url || '')) workFromTab(sender.tab.id, message.state);
  if (!message || !message.type || !BACKGROUND_MESSAGE_TYPES.has(message.type)) return false;

  const senderTabId = sender && sender.tab ? sender.tab.id : null;
  const senderTabUrl = sender && sender.tab ? sender.tab.url : '';

  const handle = async () => {
    if (!AGREEMENT_FREE_MESSAGES.has(message.type) && !(await agreementAccepted())) {
      return { ok: false, needsAgreement: true, error: AGREEMENT_REQUIRED_MESSAGE };
    }
    // A case is named by its digest everywhere; records are kept under it, so no other name gets in
    if (message.caseHash && !CASE_HASH.test(String(message.caseHash))) return { ok: false, error: 'Geçersiz dava.' };
    switch (message.type) {
      case MSG.AGREEMENT_STATE:
        return { ok: true, accepted: await agreementAccepted(), page: AGREEMENT_PAGE };

      case MSG.ENSURE_CONTENT_READY: {
        const tabId = message.tabId;
        const tabUrl = message.tabUrl || '';
        return ensureContentScriptsInjected(tabId, tabUrl);
      }

      case MSG.PREPARE_MAIN_BRIDGE: {
        if (typeof senderTabId !== 'number') {
          return { ok: false, error: 'Geçersiz sekme.' };
        }
        return prepareMainWorldBridge(senderTabId);
      }

      case MSG.REGISTER_PENDING_DOWNLOAD: {
        if (typeof senderTabId !== 'number') {
          return { ok: false, error: 'Geçersiz sekme.' };
        }
        // an active late-orphan guard is intentionally kept here. When the previous attempt's
        // response finally arrives it is bound to this new pending slot (same item on retry), and the
        // second, now unmatched response is discarded by the guard instead of landing on the Desktop.
        pendingByTab.set(senderTabId, {
          tabId: senderTabId,
          tabUrl: senderTabUrl,
          triggerToken: message.triggerToken,
          plannedStem: message.plannedStem,
          label: message.label || '',
          directWrite: Boolean(message.directWrite),
          attachmentLabel: String(message.attachmentLabel || ''),
          attachmentParent: String(message.attachmentParent || ''),
          attachmentRef: String(message.attachmentRef || ''),
          ownRow: Boolean(message.ownRow),
          registeredAt: Date.now()
        });
        return { ok: true };
      }

      case MSG.CANCEL_PENDING_DOWNLOAD: {
        if (typeof senderTabId === 'number') {
          const cur = pendingByTab.get(senderTabId);
          if (cur && (!message.triggerToken || cur.triggerToken === message.triggerToken)) {
            pendingByTab.delete(senderTabId);
            if (message.preserveAsLateOrphanGuard) {
              const guards = recentlyExpiredByTab.get(senderTabId) || [];
              guards.push({ ...cur, expiredAt: Date.now() });
              recentlyExpiredByTab.set(senderTabId, guards.slice(-MAX_GUARDS_PER_TAB));
            }
          }
        }
        return { ok: true };
      }

      case MSG.TRIGGER_FALLBACK_DOWNLOAD: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) {
          return { ok: false, error: 'Geçersiz sekme.' };
        }
        return triggerFallbackApiDownload(
          senderTabId,
          message.triggerToken,
          message.url,
          message.filename
        );
      }

      case MSG.QUERY_COMPLETED_HASHES: {
        const res = await queryCompletedHashes(message.caseHash, message.docHashes, message.location || '');
        // staleHashes: recorded, but the file is gone from Chrome's download folder
        return { ok: true, completedHashes: res.completed, staleHashes: res.stale };
      }

      case MSG.MARK_HASH_COMPLETED: {
        await markHashCompleted(message.caseHash, message.docHash, message.downloadId, message.location || '');
        return { ok: true };
      }

      case MSG.MARK_HASHES_BULK_COMPLETED: {
        const res = await markHashesBulkCompleted(
          message.caseHash,
          message.docHashes,
          Boolean(message.replaceExisting),
          message.location || ''
        );
        return { ok: true, ...res };
      }

      case MSG.SAVE_SESSION_CHECKPOINT: {
        await saveSessionCheckpoint(message.caseHash, message.checkpoint);
        return { ok: true };
      }

      case MSG.GET_SESSION_CHECKPOINT: {
        const checkpoint = await getSessionCheckpoint(message.caseHash);
        return { ok: true, checkpoint };
      }

      case MSG.CLEAR_SESSION_CHECKPOINT: {
        await clearSessionCheckpoint(message.caseHash);
        if (typeof senderTabId === 'number') {
          updateExtensionBadge(senderTabId, '');
        }
        return { ok: true };
      }

      case MSG.SAVE_REFRESH_RECORD: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) {
          return { ok: false, error: 'Geçersiz sekme.' };
        }
        const saved = await saveRefreshRecord(senderTabId, message.record || {});
        // Kept beside a run that goes on in its page (the portal's menu may load the page on the way to the case)
        if (message.stay === true) return saved;
        // The answer reaches the tab first; then the tab is reloaded.
        setTimeout(() => {
          chrome.tabs.reload(senderTabId).catch(() => clearRefreshRecord(senderTabId));
        }, 150);
        return saved;
      }

      case MSG.TAKE_REFRESH_RECORD: {
        if (typeof senderTabId !== 'number') return { ok: true, record: null };
        return { ok: true, record: await takeRefreshRecord(senderTabId) };
      }

      case MSG.CLEAR_REFRESH_RECORD: {
        if (typeof senderTabId === 'number') await clearRefreshRecord(senderTabId);
        return { ok: true };
      }

      case MSG.GET_KNOWN_TIMES: {
        // When each case was last downloaded or synced here, for the queue and the watch pages
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return { ok: true, times: Object.fromEntries(Object.entries(await knownDocs.times()).filter(([, at]) => at > 0)) };
      }

      case MSG.GET_KNOWN_DOCS: {
        return { ok: true, known: await getKnownDocs(message.caseHash) };
      }

      case MSG.SAVE_KNOWN_DOCS: {
        return saveKnownDocs(message.caseHash, message.hashes, message.att);
      }

      case MSG.SET_BADGE_STATE: {
        if (typeof senderTabId === 'number') {
          updateExtensionBadge(senderTabId, message.text || '', message.color || '#0284c7');
        }
        return { ok: true };
      }

      case MSG.ENSURE_WRITER: {
        await ensureWriterDocument();
        return { ok: true };
      }

      case MSG.FOLDERS_RENEWED: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        await ensureWriterDocument();
        // Not waited for: the page has its answer at once
        foldersRenewed().catch(() => {});
        return { ok: true };
      }

      case MSG.WRITER_STATUS: {
        // The writer document may still be loading (just created, e.g. after the extension was
        // reloaded): no answer is asked again before the state is reported as unreadable.
        for (let attempt = 0; attempt < 6; attempt += 1) {
          if (attempt > 0) await new Promise((r) => setTimeout(r, 250));
          await ensureWriterDocument().catch(() => {});
          const st = await chrome.runtime
            .sendMessage({ target: 'katip-writer', action: 'status', key: message.key })
            .catch(() => null);
          if (st) return st;
        }
        return { ok: false, error: 'Klasör bilgisi okunamadı.' };
      }

      case MSG.RUN_POSTPROCESS: {
        const job = message.job && typeof message.job === 'object' ? message.job : null;
        // Chrome's download folder cannot be listed: the files of the case folder are taken from
        // Chrome's download list (names, sizes, times; the files themselves are not read).
        if (job && (!job.target || job.target.kind !== 'folder') && job.data && job.data.lookupSavedFiles) {
          job.data.savedFiles = await findSavedCaseFiles(job.rootFolderName, job.caseFolderName).catch(() => []);
        }
        await ensureWriterDocument();
        const res = await chrome.runtime.sendMessage({ target: 'katip-writer', action: 'postprocess', job });
        return res || { ok: false, error: 'İşlem sonrası adımlar çalıştırılamadı.' };
      }

      case MSG.APPEND_LOG: {
        const entries = Array.isArray(message.entries) ? message.entries : [];
        await appendLog(entries.map((e) => ({ ...e, tab: senderTabId })));
        // Errors and warnings go into the activity log too, scrubbed (the case by its title, encrypted)
        for (const e of entries.filter((x) => x && (x.level === 'error' || x.level === 'warn')).slice(0, 20)) {
          logActivity({ y: activityLib.WHO.KATIP, k: 'hata', o: e.level === 'error' ? 'hata' : 'uyari', m: diagnosticsLib.scrub(typeof e.a === 'string' ? e.a : e.text).slice(0, 200), dava: typeof e.c === 'string' ? e.c : '', yer: typeof senderTabId === 'number' ? 'portal' : 'sayfa', s: e.level === 'error' ? 'hata' : '' });
        }
        return { ok: true };
      }

      case MSG.LOG_READ: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return answerLog(message);
      }

      case MSG.SAVE_CASE_LOG: {
        const t = message.file && typeof message.file === 'object' ? message.file : {};
        if (!t.title) return { ok: false, error: 'Dava bilgisi eksik.' };
        return saveCaseLog({
          title: String(t.title).slice(0, 300),
          key: self.UyapDownloader.isSyncFolderKey(t.key) ? t.key : t.key ? 'root' : '',
          downloads: t.downloads === true && !t.key,
          rootFolderName: String(t.rootFolderName || ''),
          caseFolderName: String(t.caseFolderName || ''),
          resumed: t.resumed === true,
          later: t.later === true,
          since: Number(t.since) || 0,
          until: Number(t.until) || 0,
          stop: t.stop === true,
          tab: senderTabId
        });
      }

      case MSG.FLUSH_HELD: {
        // From the popup (the folder's permission granted there) or the merge page
        if (message.watch === true) {
          // A UYAP tab or the merge page has originals waiting: they are written if it is closed.
          if (typeof senderTabId === 'number') await setHeldOwnerTab(senderTabId, true);
          return { ok: true };
        }
        // own: every original the asking tab has waiting (the UYAP tab, between the cases of a queue),
        // except those of the cases its queue will come back to; release: the case that just ended
        const own = message.own === true && typeof senderTabId === 'number' ? { owner: senderTabId } : null;
        if (own && message.all !== true) {
          const q = await readQueue();
          if (isQueueActive(q) && q.tabId === senderTabId) {
            own.exceptQueueCases = q.cases.filter((c) => !isCaseFinal(c.status) && c.h !== message.release).map((c) => c.h);
          }
        }
        const filter = own
          ? own
          : (message.filter && typeof message.filter === 'object' ? message.filter : null);
        if (!filter) return { ok: false, error: 'Hangi dosyaların yazılacağı belirtilmedi.' };
        const res = await flushHeldOriginals(filter).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
        await settleOrphanHeld({ write: false }).catch(() => {});
        return res || { ok: false, error: 'Yazma belgesi yanıt vermedi.' };
      }

      case MSG.OPEN_MERGE_PAGE: {
        // "Birleşik PDF (dava)" mode: the case merge page opens next to the UYAP tab at the end of
        // a run.
        if (typeof senderTabId !== 'number') return { ok: false, error: 'Sekme bulunamadı.' };
        const tab = await chrome.tabs.get(senderTabId).catch(() => null);
        // In a queue the page starts by itself and tells when it has finished (mergeEnded).
        const queueCase = typeof message.queueCase === 'string' && /^[0-9a-f]{16,}$/i.test(message.queueCase) ? message.queueCase : '';
        const mergeTab = await chrome.tabs.create({
          // The case under a name of this session, never its digest (ui/shell.js caseRef)
          url: chrome.runtime.getURL(`src/merge/merge.html?tabId=${senderTabId}${queueCase ? `&kuyruk=${await self.UyapDownloader.shell.caseRef(queueCase)}` : ''}`),
          ...(tab ? { windowId: tab.windowId, index: tab.index + 1 } : {})
        });
        if (queueCase) await updateQueue({ type: 'mergeOpened', h: queueCase, tabId: mergeTab && mergeTab.id });
        return { ok: true };
      }

      case MSG.GET_QUEUE: {
        // Read after the changes already on their way
        await queueChain;
        return { ok: true, queue: await readQueue(), tabId: typeof senderTabId === 'number' ? senderTabId : null };
      }

      case MSG.QUEUE_ACTION: {
        const action = message.action && typeof message.action === 'object' ? { ...message.action } : {};
        if (action.type === 'tabClosed' || action.type === 'mergeOpened' || action.type === 'retab') return { ok: false, error: 'Geçersiz istek.' };
        // The portal tab that starts or goes on with the queue is the one that runs it.
        if (['start', 'resume', 'retry'].includes(action.type) && typeof senderTabId === 'number' && isSupportedPortalUrl(senderTabUrl)) {
          action.tabId = senderTabId;
        }
        if (action.type === 'start') action.id = crypto.randomUUID();
        return updateQueue(action);
      }

      case MSG.QUEUE_RELOAD: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        setTimeout(() => chrome.tabs.reload(senderTabId).catch(() => {}), 150);
        return { ok: true };
      }

      case MSG.GET_WATCH: {
        await watchChain;
        // Watched cases of an earlier build get the titles this browser has learnt since
        await completeWatchTitles().catch(() => null);
        const { list, run } = await readWatchState();
        const due = caseWatch.dueCases(list, Date.now()).map((c) => c.h);
        const ack = await readWatchAck();
        const portalTab = await findPortalTab();
        const cl = await readCaseListState();
        return {
          ok: true,
          watch: list,
          // The list is there but this profile's key cannot read it (it is not written over)
          unreadable: watchUnreadable,
          run,
          due,
          // The list of cases: its record and, for the extension's pages, the rows of this session
          caseList: cl.index,
          caseRows: message.rows === true ? keptRows(cl) : null,
          listDue: caseWatch.isCaseListDue(cl.index, Date.now()),
          prefs: await readWatchPrefs(),
          result: await chrome.storage.session.get(caseWatch.RESULT_KEY).then((s) => (s && s[caseWatch.RESULT_KEY]) || null).catch(() => null),
          // The reminder was answered with “Tamam” for every case due now.
          acked: Boolean(ack) && due.every((h) => ack.hs.includes(h)) && (!caseWatch.isCaseListDue(cl.index, Date.now()) || ack.list === true),
          portalTabId: portalTab ? portalTab.id : null,
          tabId: typeof senderTabId === 'number' ? senderTabId : null,
          // Cases taken out of the watch, by name (session memory only)
          removed: (await readRemovedNotes()).map((x) => ({ ...x, text: caseWatch.removedText(x) })),
          hideRunning: hideJobRunning(await readHideJob())
        };
      }

      case MSG.WATCH_GONE: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        await watchChain;
        return endGoneCases(senderTabId);
      }

      case MSG.WATCH_REMOVED_SEEN: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        await chrome.storage.session.remove(REMOVED_KEY).catch(() => {});
        return { ok: true };
      }

      case MSG.HIDE_JOB_START: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return startHideJob(String(message.kind || ''), message.items, String(message.clash || ''), { hs: message.askedAbout, at: message.askedAt });
      }

      case MSG.HIDE_JOB_CONSENT: {
        // The user's answer to the portal's question, on the page that started the work
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return hideJobConsent(message.yes === true, Number(message.jobAt) || 0);
      }

      case MSG.UPDATE_STATE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return updateState();
      }

      case MSG.UPDATE_PREF: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        await chrome.storage.local.set({ [updateCheck.PREF_KEY]: updateCheck.cleanPref(message.pref) });
        return updateState();
      }

      case MSG.UPDATE_CHECK: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        // auto: only when due (the extension window opened); otherwise the user asked now
        return message.auto ? maybeCheckUpdate().then(updateState) : checkUpdate(true);
      }

      case MSG.HIDE_JOB_GET: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return hideJobState();
      }

      case MSG.HIDE_JOB_STEP: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        return hideJobStep(String(message.op || ''), senderTabId, message.result || message, Number(message.at) || 0);
      }

      case MSG.WORK_GET: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return workState();
      }

      case MSG.WORK_NOTE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        await updateWork({ type: 'note', tone: message.tone, text: message.text });
        return { ok: true };
      }

      case MSG.WORK_DISMISS: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        // The page shows a work whose time is over as ended: here it may not have been ended yet
        await updateWork({ type: 'expire' });
        return { ok: await updateWork({ type: 'dismiss', id: String(message.id || '') }) };
      }

      case MSG.WORK_CANCEL: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        // A waiting work (nothing of it was done), or a download whose page is another work's now
        if (message.id) return (await updateWork({ type: 'cancel', id: String(message.id) })) ? { ok: true } : { ok: false, error: 'Bu iş artık sırada değil.' };
        return cancelHideJob(Number(message.jobAt) || 0);
      }

      case MSG.PORTAL_BUSY: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        const got = await workChain.then(() => chrome.storage.session.get(workOrder.WORK_KEY));
        return { ok: true, busy: workOrder.isBusy(got[workOrder.WORK_KEY]), held: await heldNow(got[workOrder.WORK_KEY], senderTabId) };
      }

      case MSG.WORK_RELEASE: {
        const fromPortal = typeof senderTabId === 'number' && isSupportedPortalUrl(senderTabUrl);
        if (!fromPortal && !isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        if (message.login === true) return { ok: fromPortal && (await updateWork({ type: 'login', tabId: senderTabId })) };
        if (message.later === true) {
          const off = await offPortal((await chrome.storage.session.get(workOrder.WORK_KEY))[workOrder.WORK_KEY]);
          return { ok: await updateWork({ type: 'later', tabId: fromPortal ? senderTabId : null, off }) };
        }
        return releaseLine(fromPortal ? senderTabId : null);
      }

      case MSG.WORK_TURN: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        return turnOnLoad(senderTabId);
      }

      case MSG.WORK_ASK: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        const r = message.req && typeof message.req === 'object' ? message.req : {};
        if (!Object.values(workOrder.KIND).includes(r.kind)) return { ok: false, error: 'Geçersiz istek.' };
        const source = r.source === 'queue' ? 'queue' : r.source ? `tab:${senderTabId}` : '';
        const answer = await askTurn({
          id: String(r.id || '').slice(0, 64), kind: r.kind, short: r.short === true, what: String(r.what || ''), key: String(r.key || '').slice(0, 200),
          h: String(r.h || ''), page: r.page === true, needs: r.needs === true, later: r.later === true, source, tabId: senderTabId
        }, message.request || null, message.state || null);
        return { ok: true, ...answer };
      }

      case MSG.WORK_STEP: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        const id = String(message.id || '');
        if (message.op === 'begin') {
          const { changed, answer } = await changeWork(async (before, kept) => {
            const next = workOrder.applyAction(before, { type: 'begin', id, tabId: senderTabId }, Date.now());
            const job = next && next.jobs.find((j) => j.id === id);
            return { next, answer: { request: kept[id] || null, page: Boolean(job && job.page) } };
          });
          return changed && answer.request ? { ok: true, ...answer } : { ok: false };
        }
        if (message.op === 'ready') return { ok: await updateWork({ type: 'ready', id }) };
        if (message.op === 'done' || message.op === 'fail') return { ok: await endTurn(id, message.op === 'fail' ? message.error || 'İş başlatılamadı.' : '', message.op === 'fail' && message.session === true ? 'session' : '') };
        return { ok: false, error: 'Geçersiz istek.' };
      }

      case MSG.WORK_YIELD: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        const got = await workChain.then(() => chrome.storage.session.get(workOrder.WORK_KEY));
        return { ok: true, yield: workOrder.mustYield(got[workOrder.WORK_KEY], senderTabId) };
      }

      case MSG.WORK_TICKET: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return ticketState(String(message.id || ''));
      }

      case MSG.WATCH_ACTION: {
        const action = message.action && typeof message.action === 'object' ? { ...message.action } : {};
        if (['tabClosed', 'retab', 'away', 'back', 'left'].includes(action.type)) return { ok: false, error: 'Geçersiz istek.' };
        const fromPortal = typeof senderTabId === 'number' && isSupportedPortalUrl(senderTabUrl);
        // The portal tab that begins a check is the one that runs it.
        if (action.type === 'begin') {
          if (!fromPortal) return { ok: false, error: 'Denetim yalnızca bir UYAP sekmesinde başlatılabilir.' };
          action.tabId = senderTabId;
          action.id = crypto.randomUUID();
        }
        await checkActionTitles(action);
        const done = await updateWatch(action, fromPortal ? senderTabId : null);
        // Cases taken in without a title known here get the titles this browser knows of them
        if (done && done.ok && action.type === 'add') return completeWatchTitles({ force: true }).then((s) => ({ ...done, watch: s && s.list ? s.list : done.watch })).catch(() => done);
        return done;
      }

      case MSG.WATCH_REMIND: {
        // “Tamam”: the popup does not ask again in this browser session about the cases due now.
        if (message.ack === true) {
          await watchChain;
          const { list } = await readWatchState();
          const listDue = caseWatch.isCaseListDue((await readCaseListState()).index, Date.now());
          await chrome.storage.session.set({ [caseWatch.REMIND_KEY]: { hs: caseWatch.dueCases(list, Date.now()).map((c) => c.h), list: listDue, at: Date.now() } });
          return { ok: true };
        }
        // The page of the watch, asked for by a notice in a UYAP tab
        if (message.open === true) {
          await openWatchPage();
          return { ok: true };
        }
        return remindWatch('button');
      }

      case MSG.WATCH_PORTAL: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        return watchPortalLoad(message, senderTabId);
      }

      case MSG.WATCH_CHECK_NOW:
        return startWatchCheck(message.hs, message.list, message.types);

      case MSG.CASE_LIST_ACTION: {
        const fromPortal = typeof senderTabId === 'number' && isSupportedPortalUrl(senderTabUrl);
        const action = message.action && typeof message.action === 'object' ? message.action : {};
        if (action.type === 'skip' && fromPortal) {
          // “Bu seferlik atla” of the question in a UYAP tab
        } else if (['rows', 'finish'].includes(action.type)) {
          await watchChain;
          const { run } = await readWatchState();
          if (!fromPortal || !run || run.tabId !== senderTabId) return { ok: false, error: 'Geçersiz istek.' };
        } else if (sender && sender.tab && fromPortal) {
          return { ok: false, error: 'Geçersiz istek.' };
        }
        return updateCaseList(action, fromPortal ? senderTabId : null);
      }

      case MSG.WATCH_DOWNLOAD_NEW:
        return downloadWatchedNew(message.hs);

      case MSG.WATCH_DONE:
        if (!sender || !sender.tab) return { ok: false, error: 'Geçersiz istek.' };
        return watchDone(message);

      case MSG.SESSION_ENDED_NOTICE:
        if (!sender || !sender.tab) return { ok: false, error: 'Geçersiz istek.' };
        return sessionEndedNotice(message);

      case MSG.SAVE_GENERATED_DOWNLOAD: {
        const writerUrl = chrome.runtime.getURL(WRITER_URL);
        if (!sender || sender.id !== chrome.runtime.id || sender.tab || String(sender.url || '').split('?')[0] !== writerUrl) {
          return { ok: false, error: 'Bu istek yalnızca eklentinin yazma belgesinden gelebilir.' };
        }
        return saveGeneratedDownload(message.url, message.filename, message.conflictAction);
      }

      case MSG.SAVE_HEARINGS_FILE: {
        if (!isPage(sender, HEARINGS_URL)) return { ok: false, error: 'Bu istek yalnızca eklentinin duruşmalar sayfasından gelebilir.' };
        return savePageFile(message, HEARINGS_FILE_NAME);
      }

      case MSG.SAVE_CASE_LIST_FILE: {
        if (!isPage(sender, WATCH_PAGE)) return { ok: false, error: 'Bu istek yalnızca eklentinin dava takibi sayfasından gelebilir.' };
        return savePageFile(message, globalThis.UyapDownloader.caseListFiles.FILE_NAME);
      }

      case MSG.HEARINGS_KEPT: {
        if (!isPage(sender, HEARINGS_URL)) return { ok: false, error: 'Bu istek yalnızca eklentinin duruşmalar sayfasından gelebilir.' };
        return keptHearings(message);
      }

      case MSG.NAMING_DECISION: {
        if (typeof senderTabId !== 'number') return { ok: false, error: 'Geçersiz sekme.' };
        return namingDecision(String(message.op || ''), String(message.caseHash || ''), message.decision || null);
      }

      case MSG.CASE_DOWNLOADED: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        return noteDownloadedCase(message);
      }

      case MSG.CASE_RECORD_GET:
        return caseHistoryState(String(message.caseHash || ''));

      case MSG.CASES_LIST: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const { rec, unreadable } = await readCasesRecord();
        if (unreadable) return { ok: false, unreadable: true, error: UNREADABLE_TEXT };
        const { list } = await readWatchState();
        const watched = new Set(list ? list.cases.map((c) => c.h) : []);
        return { ok: true, cases: downloadedCases.listOf(rec).map((c) => ({ ...c, watched: watched.has(c.h) })) };
      }

      case MSG.CASES_REMOVE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const hs = (Array.isArray(message.hs) ? message.hs : []).map(String).filter((h) => /^[0-9a-f]{16,128}$/i.test(h));
        const { list } = await readWatchState();
        const watched = new Set(list ? list.cases.map((c) => c.h) : []);
        for (const h of hs) {
          await clearCaseHistory(h, watched.has(h));
          await namingDecision('clear', h).catch(() => {});
        }
        const tabs = await chrome.tabs.query({ url: ADDRESS.TAB_PATTERN }).catch(() => []);
        for (const t of tabs || []) chrome.tabs.sendMessage(t.id, { type: MSG.DOWNLOAD_HISTORY_CHANGED, staleHashes: [] }).catch(() => {});
        return { ok: true, removed: hs.length };
      }

      case MSG.NOTES_LIST: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const c = notesLib.isHash(message.c) ? String(message.c).toLowerCase() : '';
        const { notes, unreadable } = await noteBook.list(c ? { c } : {});
        // A case named with missing parts gets its title once known (the record takes it when saved again)
        const named = await withKnownCaseTitles(notes.filter((n) => n.case).map((n) => n.case)).catch(() => null);
        const byH = new Map((named || []).map((x) => [x.h, x]));
        return { ok: true, notes: notes.map((n) => (n.case && byH.has(n.case.h) ? { ...n, case: { ...n.case, title: byH.get(n.case.h).title } } : n)), unreadable };
      }

      case MSG.NOTES_COUNT: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return { ok: true, ...(await noteBook.counts()) };
      }

      case MSG.NOTES_CASES: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return { ok: true, cases: await noteCases() };
      }

      case MSG.NOTE_SAVE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const given = message.note && typeof message.note === 'object' ? { ...message.note } : message.note;
        if (given && given.case && typeof given.case === 'object') given.case = (await withKnownCaseTitles([given.case]))[0];
        const note = await noteBook.save(given);
        notesChanged();
        return { ok: true, note };
      }

      case MSG.NOTE_DELETE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const res = await noteBook.remove(String(message.id || ''));
        notesChanged();
        // The reminders bound to the note stay; only their link to it goes.
        if (res.removed) {
          const un = await reminderBook.unlinkNote(String(message.id || '')).catch(() => ({ changed: 0 }));
          if (un.changed) afterReminderChange().catch(() => {});
        }
        return { ok: true, ...res };
      }

      case MSG.REMINDERS_LIST: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        if (message.due === true) return { ok: true, reminders: await reminderBook.due(), now: Date.now(), prefs: await readReminderPrefs() };
        const { reminders, unreadable } = await reminderBook.list();
        // Cases named with missing parts get their titles once known (the record takes them when saved again)
        const all = await withKnownCaseTitles(reminders.flatMap((r) => (r.links && r.links.cases) || [])).catch(() => null);
        const byH = new Map((all || []).map((x) => [x.h, x]));
        const fixed = reminders.map((r) => (r.links && Array.isArray(r.links.cases) && r.links.cases.some((c) => byH.has(c.h))
          ? { ...r, links: { ...r.links, cases: r.links.cases.map((c) => (byH.has(c.h) ? { ...c, title: byH.get(c.h).title } : c)) } } : r));
        return { ok: true, reminders: fixed, unreadable, now: Date.now() };
      }

      case MSG.REMINDERS_COUNT: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return { ok: true, ...(await reminderBook.counts()) };
      }

      case MSG.REMINDER_SAVE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        try {
          const given = message.reminder && typeof message.reminder === 'object' ? { ...message.reminder } : message.reminder;
          if (given && given.links && Array.isArray(given.links.cases)) given.links = { ...given.links, cases: await withKnownCaseTitles(given.links.cases) };
          const reminder = await reminderBook.save(given);
          afterReminderChange().catch(() => {});
          return { ok: true, reminder };
        } catch (err) {
          return { ok: false, error: (err && err.message) || String(err), code: err && err.code };
        }
      }

      case MSG.REMINDER_ACT: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return actOnReminder(String(message.id || ''), String(message.act || ''), message);
      }

      case MSG.REMINDER_DELETE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const res = await reminderBook.remove(String(message.id || ''));
        afterReminderChange().catch(() => {});
        return { ok: true, ...res };
      }

      case MSG.REMINDERS_LOG: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const res = await reminderBook.log({ before: message.before ? String(message.before) : '', limit: message.limit });
        return { ok: true, ...res, file: await reminderLogFileState() };
      }

      case MSG.REMINDERS_LOG_CLEAR: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        // What the separate file has not taken yet goes as well: the file is left as it is.
        const res = await reminderBook.clearLog();
        remindersChanged();
        return { ok: true, ...res };
      }

      case MSG.REMINDER_LOG_FILE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        await writeReminderLogFile();
        return { ok: true, file: await reminderLogFileState() };
      }

      case MSG.BACKUP_SUMMARY: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        if (message.clearNotice === true) await chrome.storage.local.remove(RESTORE_NOTICE_KEY).catch(() => {});
        const summary = await backupSummary();
        if (message.busy === true) summary.busy = await workUnderWay();
        return summary;
      }

      case MSG.BACKUP_CREATE: {
        // A manual backup, or the safety backup before a restore: the page saves the bytes where the user chose.
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const kind = message.kind === backupLib.KINDS.SAFETY ? backupLib.KINDS.SAFETY : backupLib.KINDS.MANUAL;
        // With the Kâtip password: checked here, not typed twice
        if (message.useKatip === true) {
          if (!(await checkKatipPassword(message.password))) return { ok: false, code: 'WRONG_PASSWORD', error: katipPassword.TEXTS.WRONG };
          await activity.adoptPassword(String(message.password));
        } else {
          const bad = backupLib.checkPassword(message.password, message.again);
          if (bad) return { ok: false, error: bad };
        }
        const activityUnwrapped = message.activity !== false && await activity.hasUnwrapped().catch(() => false);
        if (kind === backupLib.KINDS.SAFETY) {
          const busy = await workUnderWay();
          if (busy) return { ok: false, code: 'BUSY', error: busy };
        }
        await restoreRecovery;
        const made = await makeBackup({ kind, password: message.password, allowUnreadable: message.allowUnreadable === true || kind === backupLib.KINDS.SAFETY, withActivity: message.activity !== false });
        if (!made.ok) return made;
        return { ok: true, name: made.name, print: made.print, data: backupLib.toBase64(made.bytes), size: made.bytes.length, counts: made.counts, unreadable: made.unreadable, activityUnwrapped };
      }

      case MSG.BACKUP_SAVED: {
        // The page wrote the manual backup and closed its file: only now is it the last backup
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        if (!/^[0-9a-f]{64}$/.test(String(message.print || ''))) return { ok: false, error: 'Geçersiz istek.' };
        await noteBackupTaken('elle', message.print);
        return { ok: true };
      }

      case MSG.BACKUP_PREVIEW: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return previewBackup(message);
      }

      case MSG.BACKUP_RESTORE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return restoreBackup(message);
      }

      case MSG.BACKUP_AUTO_SET: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return setAutoBackup(message);
      }

      case MSG.BACKUP_AUTO_NOW: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const run = await runAutoBackup({ force: true });
        return { ...run, auto: await autoBackupInfo() };
      }

      case MSG.ACTIVITY_EVENT: {
        // A line from a page of Kâtip or a UYAP tab (nothing else may add to the log)
        const fromPortal = typeof senderTabId === 'number' && isSupportedPortalUrl(senderTabUrl);
        if (!isOwnPage(sender) && !fromPortal) return { ok: false, error: 'Geçersiz istek.' };
        logActivity(activityFromSender(message, sender));
        return { ok: true };
      }

      case MSG.ACTIVITY_INFO: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return activityInfo();
      }

      case MSG.ACTIVITY_SET: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const on = message.on === true;
        const res = await activity.setOn(on, { entry: { y: activityLib.WHO.USER, k: 'ayar', o: on ? 'kayit-acildi' : 'kayit-kapatildi', m: on ? 'Etkinlik kaydı açıldı' : 'Etkinlik kaydı kapatıldı' } });
        return res.ok ? activityInfo() : res;
      }

      case MSG.ACTIVITY_UNLOCK: {
        // The reading page's password: checked here; the page opens the log itself (this worker never reads it)
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        if (!(await passwordState()).set) return { ok: false, error: katipPassword.TEXTS.NONE };
        const right = await checkKatipPassword(message.password);
        if (!right) {
          logActivity(pwLine('okuma-yanlis-parola', 'Etkinlik kaydı açılamadı: parola yanlış', 'hata'));
          return { ok: false, code: 'WRONG_PASSWORD', error: katipPassword.TEXTS.WRONG };
        }
        await activity.adoptPassword(String(message.password));
        logActivity(pwLine('okuma-acildi', 'Etkinlik kaydı okundu'));
        return activityInfo();
      }

      case MSG.ACTIVITY_RECORDS: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return { ok: true, records: await activity.records(String(message.z || ''), Number(message.from) || 0, Number(message.limit) || 2000) };
      }

      case MSG.ACTIVITY_KEYRING: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return { ok: true, keyring: await activity.keyring(String(message.z || '')) };
      }

      case MSG.ACTIVITY_VERIFY: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const chains = await activity.verifyAll();
        logActivity({ y: activityLib.WHO.USER, k: 'guvenlik', o: 'zincir-denetimi', m: 'Etkinlik kaydının zinciri denetlendi', a: { zincir: chains.length, kirik: chains.filter((c) => !c.ok).length }, s: chains.every((c) => c.ok) ? 'tamam' : 'hata' });
        return { ok: true, chains };
      }

      case MSG.ACTIVITY_MOVE: {
        // Segments the old passwords open, wrapped with the current one (the user confirmed once on the page)
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        if (!(await checkKatipPassword(message.current))) return { ok: false, code: 'WRONG_PASSWORD', error: 'Şimdiki Kâtip parolası yanlış.' };
        const olds = (Array.isArray(message.old) ? message.old : []).map(String).filter(Boolean).slice(0, 20);
        const res = await activity.moveToCurrent(olds, String(message.current));
        logActivity({ ...pwLine('kesimler-gecirildi', 'Eski kesimler şimdiki parolaya geçirildi'), a: { kesim: res.moved.map((x) => x.ks) } });
        return { ...res, info: await activityInfo() };
      }

      case MSG.ACTIVITY_FOLDER: {
        // on/off of the folder copy (the folder itself is chosen on the page); now: write what waits
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        if (message.on !== undefined) {
          const on = message.on === true;
          if (on) {
            const rec = await folderStore.loadFolderRecord(folderStore.FOLDER_KEYS.ACTIVITY).catch(() => null);
            if (!rec || !rec.handle) return { ok: false, error: 'Önce klasör seçilmelidir.' };
          }
          // In turn with the writing into the folder, which keeps what it read at its start
          const change = activityFolderChain.then(async () => {
            const f = await readActivityFolder();
            await chrome.storage.local.set({ [ACTIVITY_FOLDER_KEY]: on ? { ...f, on: true, readerChangedAt: message.chosen === true ? 0 : f.readerChangedAt, reader: message.chosen === true ? '' : f.reader, keyring: message.chosen === true ? '' : f.keyring, n: message.chosen === true ? 0 : f.n } : { ...f, on: false } });
          });
          activityFolderChain = change.catch(() => {});
          await change;
          logActivity({ y: activityLib.WHO.USER, k: 'ayar', o: on ? 'klasore-yazma-acildi' : 'klasore-yazma-kapatildi', m: on ? 'Etkinlik kaydı klasöre de yazılıyor' : 'Etkinlik kaydının klasöre yazılması kapatıldı' });
        }
        const written = await flushActivityFolder({ checkReader: true }).catch((err) => ({ ok: false, error: err && err.message }));
        return { ...(await activityInfo()), written };
      }

      case MSG.PASSWORD_STATE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return { ok: true, ...(await passwordState()), texts: katipPassword.TEXTS };
      }

      case MSG.PASSWORD_SET: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return setPassword(message);
      }

      case MSG.PASSWORD_CHANGE: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return changePassword(message);
      }

      case MSG.PASSWORD_FORGOT: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return forgotPassword(message);
      }

      case MSG.PASSWORD_CHECK: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const right = await checkKatipPassword(message.password);
        if (right) await activity.adoptPassword(String(message.password));
        return right ? { ok: true } : { ok: false, code: 'WRONG_PASSWORD', error: katipPassword.TEXTS.WRONG };
      }

      case MSG.RESET_INFO: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return resetInfo();
      }

      case MSG.RESET_ALL: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        if (String(message.confirm || '').trim().toLocaleLowerCase('tr') !== 'sıfırla') return { ok: false, error: 'Onay için kutuya “sıfırla” yazılmalıdır.' };
        const blocker = (await runningWork()).blocker;
        if (blocker) return { ok: false, code: 'BUSY', error: blocker };
        // (What a restore still has to write would be left behind)
        if (restoring) return { ok: false, code: 'BUSY', error: 'Yedek geri yükleniyor. Sıfırlama, geri yükleme bittikten sonra yapılabilir.' };
        // No work is taken in or begun from now on (one that waited for the stopped one either)
        resetUnderWay = true;
        try {
          await stopRunningWork();
          await restoreRecovery;
          return await resetWhole({ keepLog: message.deleteLog === false });
        } finally {
          resetUnderWay = false;
        }
      }

      case MSG.DIAGNOSTICS: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const res = await diagnosticsText();
        if (message.saved === true) logActivity({ y: activityLib.WHO.USER, k: 'guvenlik', o: 'tanilama-kaydedildi', m: 'Tanılama dosyası kaydedildi ya da kopyalandı' });
        else logActivity({ y: activityLib.WHO.USER, k: 'guvenlik', o: 'tanilama-olusturuldu', m: 'Tanılama dosyası oluşturuldu (önizleme)' });
        return res;
      }

      case MSG.PORTAL_OPEN_PAGE: {
        // From an addition in a UYAP tab (or a page of Kâtip): only the menu's pages, with a case's
        // digest and a fixed part of the address at most
        const fromPortal = typeof senderTabId === 'number' && isSupportedPortalUrl(senderTabUrl);
        if (!fromPortal && !isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        const page = String(message.page || '');
        if (page === 'folder') {
          // A download started on the portal needs the folder's permission: only a click there gives it
          const url = chrome.runtime.getURL('src/folder/folder.html');
          const [open] = await chrome.tabs.query({ url: `${url}*` }).catch(() => []);
          if (open) await chrome.tabs.update(open.id, { url: `${url}?renew=1`, active: true });
          else await chrome.tabs.create({ url: `${url}?renew=1` });
          return { ok: true };
        }
        if (!Object.prototype.hasOwnProperty.call(self.UyapDownloader.shell.PAGES, page)) return { ok: false, error: 'Geçersiz sayfa.' };
        const h = String(message.caseHash || '');
        if (h && !/^[0-9a-f]{16,128}$/i.test(h)) return { ok: false, error: 'Geçersiz dava.' };
        const hash = String(message.hash || '');
        if (hash && !PORTAL_PAGE_HASHES.has(hash)) return { ok: false, error: 'Geçersiz adres.' };
        // A list row's case for a new note or reminder, or the rows chosen for hiding: kept in memory for
        // the page (never in its address; shell.takePortalDraft)
        if (message.draft) {
          const draft = portalDraftOf(page, message.draft);
          if (!fromPortal || !draft) return { ok: false, error: 'Geçersiz istek.' };
          await chrome.storage.session.set({ [self.UyapDownloader.shell.DRAFT_KEY]: { ...draft, page, at: Date.now() } });
        }
        const params = new URLSearchParams();
        if (h) params.set('dava', h.toLowerCase());
        if ((page === 'case' || page === 'queue') && fromPortal) params.set('tabId', String(senderTabId));
        const query = `${params.toString() ? `?${params}` : ''}${hash}`;
        await self.UyapDownloader.shell.openPage(page, { query });
        return { ok: true };
      }

      case MSG.PORTAL_COUNTS: {
        const fromPortal = typeof senderTabId === 'number' && isSupportedPortalUrl(senderTabUrl);
        if (!fromPortal && !isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return portalCounts(message);
      }

      case MSG.OPEN_INDEX_PAGE: {
        const h = String(message.caseHash || '');
        if (!/^[0-9a-f]{16,128}$/i.test(h)) return { ok: false, error: 'Geçersiz dava.' };
        if (message.sync === true) {
          // The check before a download: the folder sync page of the UYAP tab that asked
          if (typeof senderTabId !== 'number') return { ok: false, error: 'Geçersiz sekme.' };
          await chrome.tabs.create({ url: chrome.runtime.getURL(`src/sync/sync.html?tabId=${senderTabId}`) });
          return { ok: true };
        }
        if (message.showDownload !== undefined) {
          // Chrome's download folder: the case folder is shown (the extension cannot read it).
          const id = Number(message.showDownload);
          const found = id > 0 ? await chrome.downloads.search({ id }).catch(() => []) : [];
          if (found && found[0] && found[0].exists !== false) chrome.downloads.show(id);
          else chrome.downloads.showDefaultFolder();
          return { ok: true };
        }
        const ref = await self.UyapDownloader.shell.caseRef(h);
        await chrome.tabs.create({ url: chrome.runtime.getURL(`src/index/index.html?dava=${ref}`), active: message.active !== false });
        return { ok: true };
      }

      case MSG.CASE_OPEN_FOR_SYNC: {
        if (!isOwnPage(sender)) return { ok: false, error: 'Geçersiz istek.' };
        return openCaseForSync(String(message.caseHash || ''));
      }

      case MSG.SYNC_OPEN_STEP: {
        if (typeof senderTabId !== 'number' || !isSupportedPortalUrl(senderTabUrl)) return { ok: false, error: 'Geçersiz sekme.' };
        return syncOpenStep(String(message.op || ''), senderTabId, message.error);
      }

      case MSG.CLEAR_CASE_HISTORY: {
        const { list } = await readWatchState().catch(() => ({ list: null }));
        await clearCaseHistory(message.caseHash, Boolean(list && caseWatch.findCase(list, message.caseHash)));
        if (typeof senderTabId === 'number') {
          updateExtensionBadge(senderTabId, '');
        }
        return { ok: true };
      }

      default:
        return null;
    }
  };

  handle()
    .then((res) => {
      if (res !== null) sendResponse(res);
      try {
        auditMessage(message, sender, res);
      } catch {
        // The log never stops an answer
      }
    })
    .catch((err) => {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    });

  return true;
});
