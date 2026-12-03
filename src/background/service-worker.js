'use strict';

importScripts(
  '../shared/constants.js',
  '../shared/naming.js',
  '../shared/signature.js',
  '../content/page-bridge.js'
);

const {
  STORAGE_KEYS,
  LIMITS,
  PORT_NAMES,
  MSG,
  PORTAL_STATUS,
  isSupportedPortalUrl,
  isOtherUyapPortalUrl,
  AGREEMENT_PAGE,
  AGREEMENT_REQUIRED_MESSAGE,
  isAgreementAccepted,
  readAgreementRecord,
  finalizeRelativeFilename
} = globalThis.UyapDownloader;

// The end-user agreement is shown in full on first use (and again when its version changes).
// Nothing is done on the portal until it has been accepted.
chrome.runtime.onInstalled.addListener(async () => {
  if (!isAgreementAccepted(await readAgreementRecord())) {
    chrome.tabs.create({ url: chrome.runtime.getURL(AGREEMENT_PAGE) }).catch(() => {});
  }
});

const CONTENT_SCRIPT_FILES = [
  'src/shared/constants.js',
  'src/shared/naming.js',
  'src/shared/signature.js',
  'src/content/dom-adapter.js',
  'src/content/overlay-pill.js',
  'src/content/content-main.js'
];

// Active ports per tabId
const contentPortsByTab = new Map();
// Pending UI-triggered download per tabId: { tabId, tabUrl, triggerToken, plannedStem, label, registeredAt }
const pendingByTab = new Map();
// Recently timed-out/canceled pending slots per tabId (prevents late slow UYAP responses from dropping stray files onto Desktop/Downloads root)
const recentlyExpiredByTab = new Map();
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

  const tabOrigin = extractOriginLike(pending.tabUrl);
  const dlOrigin = extractOriginLike(downloadItem.finalUrl || downloadItem.url || '');
  const refOrigin = extractOriginLike(downloadItem.referrer || '');

  if (!tabOrigin || tabOrigin === 'null') {
    return true;
  }
  if (dlOrigin === 'data:' || dlOrigin === 'blob:null') {
    return true;
  }
  if (dlOrigin === tabOrigin || refOrigin === tabOrigin) {
    return true;
  }

  try {
    const tabHost = new URL(pending.tabUrl).hostname.toLowerCase();
    const dlHost = dlOrigin.startsWith('http') ? new URL(dlOrigin).hostname.toLowerCase() : '';
    if (tabHost.endsWith('uyap.gov.tr') && dlHost.endsWith('uyap.gov.tr')) {
      return true;
    }
  } catch {
    // ignore
  }

  return false;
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
    if (
      base === 'hata.html' ||
      base === 'hata.htm' ||
      /^hata\s*\(\d+\)\.html?$/i.test(base) ||
      base === 'error.html' ||
      base === 'error.htm' ||
      base === 'login.html' ||
      base === 'login.jsp' ||
      base === 'giris.html' ||
      base === 'giris.jsp' ||
      base === 'oturum.html' ||
      base.endsWith('.jsp')
    ) {
      return true;
    }
  }

  const urls = [downloadItem?.finalUrl || '', downloadItem?.url || ''].join(' ').toLowerCase();
  if (
    urls.includes('kill_session') ||
    urls.includes('/hata.html') ||
    urls.includes('/hata.jsp') ||
    urls.includes('/error.jsp') ||
    urls.includes('/login.jsp') ||
    urls.includes('/giris.jsp')
  ) {
    return true;
  }

  return false;
}

/**
 * Checks completed download metadata to catch small HTML error responses (such as 437-byte Hata.html)
 * even if the server did not name the attachment "Hata.html".
 * Genuine UYAP HTML documents (KEP İletisi >= 3.5 KB, Vekalet Pulu Makbuzu >= 18 KB) are safely above 1,200 bytes.
 */
function isSmallHtmlErrorOnDisk(item, record) {
  if (!item) return false;
  if (record && record.rejectedAsSessionError) return true;
  if (isServerErrorOrLoginDownload(item, record ? record.rawServerFilename : '')) return true;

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

/**
 * Removes a download that must not be kept (error page, late orphan, direct-write hand-over).
 * Each call is matched to the current state of the download, because Chrome reports calls such as
 * cancel() on a finished download as errors on the extension's "Hatalar" page.
 */
async function cancelAndPurgeDownload(downloadId) {
  let item = null;
  try {
    const found = await chrome.downloads.search({ id: downloadId });
    item = found && found[0] ? found[0] : null;
  } catch {
    item = null;
  }
  if (!item) return;

  if (item.state === 'in_progress') {
    await chrome.downloads.cancel(downloadId).catch(() => {});
  } else if (item.state === 'complete' && item.exists !== false) {
    await chrome.downloads.removeFile(downloadId).catch(() => {});
  }
  await chrome.downloads.erase({ id: downloadId }).catch(() => {});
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
      error: 'UYAP oturumu sonlandığı için sunucu gerçek evrak yerine Hata.html döndürdü (hatalı dosya silindi).'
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
    filename: (item && item.filename) || rec.finalRelPath || ''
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

function bindDownloadItemIfPending(downloadItem) {
  if (!downloadItem || typeof downloadItem.id !== 'number') return null;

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
    for (const [tabId, expired] of recentlyExpiredByTab.entries()) {
      if (Date.now() - expired.expiredAt > 60000) {
        recentlyExpiredByTab.delete(tabId);
        continue;
      }
      if (doesDownloadMatchPendingTab(downloadItem, expired, 90000)) {
        recentlyExpiredByTab.delete(tabId);
        const orphanRecord = {
          downloadId: downloadItem.id,
          tabId,
          triggerToken: expired.triggerToken,
          plannedStem: expired.plannedStem,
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
        return orphanRecord;
      }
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
      error: 'UYAP oturumu sonlandığı için sunucu Hata.html döndürdü (hatalı dosya engellendi).'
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
  const record = bindDownloadItemIfPending(downloadItem);
  if (!record) {
    return false;
  }

  if (downloadItem.filename && !record.rawServerFilename) {
    record.rawServerFilename = downloadItem.filename;
  }

  // Catch late orphan downloads so they never pollute Desktop / Downloads root
  if (record.isOrphanCleanup) {
    cancelAndPurgeDownload(downloadItem.id);
    return false;
  }

  // Catch UYAP "Hata.html" / session-expired download right here before saving into the case folder
  if (record.rejectedAsSessionError || isServerErrorOrLoginDownload(downloadItem, record.rawServerFilename)) {
    const wasAlreadyNotified = record.rejectedAsSessionError;
    record.rejectedAsSessionError = true;
    cancelAndPurgeDownload(downloadItem.id);
    if (!wasAlreadyNotified) {
      updateExtensionBadge(record.tabId, '!', '#dc2626');
      sendDownloadEventToTab(record.tabId, {
        triggerToken: record.triggerToken,
        stage: 'session_expired',
        downloadId: downloadItem.id,
        error: 'UYAP oturumu sonlandığı için sunucu Hata.html döndürdü (hatalı dosya kaydedilmeden silindi).'
      });
    }
    return false;
  }

  // Direct-write mode: the file must end up in the folder chosen by the user, which Chrome's
  // download API cannot reach. The Chrome download is cancelled before anything is written to disk
  // and the UYAP tab hands the document to the writer document instead.
  if (record.directWrite) {
    record.directHandled = true;
    activeDownloadsById.delete(downloadItem.id);
    cancelAndPurgeDownload(downloadItem.id);
    sendDownloadEventToTab(record.tabId, {
      triggerToken: record.triggerToken,
      stage: 'direct_ready',
      downloadId: downloadItem.id,
      url: downloadItem.finalUrl || downloadItem.url || '',
      mime: downloadItem.mime || '',
      rawFilename: downloadItem.filename || record.rawServerFilename || ''
    });
    return false;
  }

  if (!record.plannedStem) {
    return false;
  }

  const finalRelPath = finalizeRelativeFilename(
    record.plannedStem,
    downloadItem.filename || '',
    downloadItem.mime || ''
  );
  record.finalRelPath = finalRelPath;

  try {
    suggest({
      filename: finalRelPath,
      conflictAction: 'uniquify'
    });
  } catch {
    // Another extension may have claimed onDeterminingFilename; tracking still continues
  }
  return false;
});

// 3. Track state transitions to complete or interrupted
chrome.downloads.onChanged.addListener((delta) => {
  if (!delta || typeof delta.id !== 'number') return;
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
      contentPortsByTab.set(tabId, port);
      port.onDisconnect.addListener(() => {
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

async function queryCompletedHashes(caseHash, docHashes) {
  if (!caseHash || !Array.isArray(docHashes) || docHashes.length === 0) {
    return [];
  }
  const stored = await chrome.storage.local.get(STORAGE_KEYS.COMPLETED_INDEX);
  const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};
  const caseRecord = index[caseHash];
  if (!caseRecord || !caseRecord.items) {
    return [];
  }

  const completed = [];
  const staleHashesToRemove = [];

  for (const h of docHashes) {
    if (!Object.prototype.hasOwnProperty.call(caseRecord.items, h)) {
      continue;
    }
    const dId = caseRecord.items[h];
    // dId === 0 means verified via local folder sync; dId > 0 means tracked via chrome.downloads
    if (typeof dId === 'number' && dId > 0) {
      try {
        const found = await chrome.downloads.search({ id: dId });
        if (found && found.length > 0) {
          const dl = found[0];
          if (dl.exists === false || dl.state !== 'complete' || isSmallHtmlErrorOnDisk(dl, null)) {
            staleHashesToRemove.push(h);
            continue;
          }
        }
      } catch {
        // Keep hash marked completed if downloads search unavailable
      }
    }
    completed.push(h);
  }

  if (staleHashesToRemove.length > 0) {
    await withStorageLock(async () => {
      const fresh = await chrome.storage.local.get(STORAGE_KEYS.COMPLETED_INDEX);
      const freshIndex = (fresh && fresh[STORAGE_KEYS.COMPLETED_INDEX]) || {};
      if (freshIndex[caseHash] && freshIndex[caseHash].items) {
        for (const rm of staleHashesToRemove) {
          delete freshIndex[caseHash].items[rm];
        }
        await chrome.storage.local.set({ [STORAGE_KEYS.COMPLETED_INDEX]: freshIndex });
      }
    });
  }

  return completed;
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

async function markHashCompleted(caseHash, docHash, downloadId) {
  if (!caseHash || !docHash) return;
  await withStorageLock(async () => {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.COMPLETED_INDEX);
    const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};

    if (!index[caseHash]) {
      index[caseHash] = { updatedAt: Date.now(), items: {} };
    }
    index[caseHash].updatedAt = Date.now();
    index[caseHash].items[docHash] = typeof downloadId === 'number' && downloadId > 0 ? downloadId : 0;

    pruneIndexLimits(index, caseHash);
    await chrome.storage.local.set({ [STORAGE_KEYS.COMPLETED_INDEX]: index });
  });
}

async function markHashesBulkCompleted(caseHash, docHashes, replaceExisting = false) {
  if (!caseHash || !Array.isArray(docHashes)) return { count: 0 };
  return withStorageLock(async () => {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.COMPLETED_INDEX);
    const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};

    if (!index[caseHash] || replaceExisting) {
      index[caseHash] = { updatedAt: Date.now(), items: {} };
    } else {
      index[caseHash].updatedAt = Date.now();
    }

    for (const h of docHashes) {
      if (typeof h === 'string' && h.length > 0) {
        index[caseHash].items[h] = 0; // 0 = verified on disk via folder sync
      }
    }

    pruneIndexLimits(index, caseHash);
    await chrome.storage.local.set({ [STORAGE_KEYS.COMPLETED_INDEX]: index });
    return { count: Object.keys(index[caseHash].items).length };
  });
}

async function clearCaseHistory(caseHash) {
  if (!caseHash) return;
  await withStorageLock(async () => {
    const stored = await chrome.storage.local.get([
      STORAGE_KEYS.COMPLETED_INDEX,
      STORAGE_KEYS.SESSION_CHECKPOINTS
    ]);
    const index = (stored && stored[STORAGE_KEYS.COMPLETED_INDEX]) || {};
    const checkpoints = (stored && stored[STORAGE_KEYS.SESSION_CHECKPOINTS]) || {};

    if (index[caseHash]) delete index[caseHash];
    if (checkpoints[caseHash]) delete checkpoints[caseHash];

    await chrome.storage.local.set({
      [STORAGE_KEYS.COMPLETED_INDEX]: index,
      [STORAGE_KEYS.SESSION_CHECKPOINTS]: checkpoints
    });
  });
}

async function saveSessionCheckpoint(caseHash, checkpoint) {
  if (!caseHash) return;
  await withStorageLock(async () => {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.SESSION_CHECKPOINTS);
    const checkpoints = (stored && stored[STORAGE_KEYS.SESSION_CHECKPOINTS]) || {};
    checkpoints[caseHash] = {
      pausedAt: Date.now(),
      completedCount: Number(checkpoint?.completedCount) || 0,
      totalCount: Number(checkpoint?.totalCount) || 0,
      reason: String(checkpoint?.reason || 'SESSION_EXPIRED')
    };
    await chrome.storage.local.set({ [STORAGE_KEYS.SESSION_CHECKPOINTS]: checkpoints });
  });
}

async function getSessionCheckpoint(caseHash) {
  if (!caseHash) return null;
  const stored = await chrome.storage.local.get(STORAGE_KEYS.SESSION_CHECKPOINTS);
  const checkpoints = (stored && stored[STORAGE_KEYS.SESSION_CHECKPOINTS]) || {};
  return checkpoints[caseHash] || null;
}

async function clearSessionCheckpoint(caseHash) {
  if (!caseHash) return;
  await withStorageLock(async () => {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.SESSION_CHECKPOINTS);
    const checkpoints = (stored && stored[STORAGE_KEYS.SESSION_CHECKPOINTS]) || {};
    if (checkpoints[caseHash]) {
      delete checkpoints[caseHash];
      await chrome.storage.local.set({ [STORAGE_KEYS.SESSION_CHECKPOINTS]: checkpoints });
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
        ? 'Bu sayfa UYAP Vatandaş Portal değil. Kâtip yalnızca UYAP Vatandaş Portal (vatandas.uyap.gov.tr) için geliştirilmiştir; Avukat Portal ve diğer UYAP portallarında çalışması garanti edilmez.'
        : 'Kâtip yalnızca UYAP Vatandaş Portal (vatandas.uyap.gov.tr) sayfasında çalışır. Dava dosyası bu adreste açıldıktan sonra eklenti penceresi yeniden açılmalıdır.'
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
    args: [nonce]
  });

  return { ok: true, nonce };
}

async function triggerFallbackApiDownload(tabId, triggerToken, url, filename) {
  const currentPending = pendingByTab.get(tabId);
  if (currentPending && currentPending.triggerToken === triggerToken) {
    pendingByTab.delete(tabId);
  }

  const downloadId = await chrome.downloads.download({
    url,
    filename,
    conflictAction: 'uniquify',
    saveAs: false
  });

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

chrome.tabs.onRemoved.addListener((tabId) => {
  pendingByTab.delete(tabId);
  recentlyExpiredByTab.delete(tabId);
  tabBridgeNonces.delete(tabId);
  contentPortsByTab.delete(tabId);
});

const BACKGROUND_MESSAGE_TYPES = new Set([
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
  MSG.WRITER_STATUS
]);

const WRITER_URL = 'src/writer/writer.html';
let writerCreation = null;

/** Creates the offscreen writer document once; it writes files into the folder chosen by the user. */
async function ensureWriterDocument() {
  if (!chrome.offscreen) {
    throw new Error('Bu Chrome sürümü seçilen klasöre doğrudan yazmayı desteklemiyor.');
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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only claim the response channel for messages this worker actually answers
  // (STATE_PUSH etc. are meant for the popup / sync page).
  if (!message || !message.type || !BACKGROUND_MESSAGE_TYPES.has(message.type)) return false;

  const senderTabId = sender && sender.tab ? sender.tab.id : null;
  const senderTabUrl = sender && sender.tab ? sender.tab.url : '';

  const handle = async () => {
    switch (message.type) {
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
              recentlyExpiredByTab.set(senderTabId, {
                ...cur,
                expiredAt: Date.now()
              });
            }
          }
        }
        return { ok: true };
      }

      case MSG.TRIGGER_FALLBACK_DOWNLOAD: {
        if (typeof senderTabId !== 'number') {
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
        const completedHashes = await queryCompletedHashes(message.caseHash, message.docHashes);
        return { ok: true, completedHashes };
      }

      case MSG.MARK_HASH_COMPLETED: {
        await markHashCompleted(message.caseHash, message.docHash, message.downloadId);
        return { ok: true };
      }

      case MSG.MARK_HASHES_BULK_COMPLETED: {
        const res = await markHashesBulkCompleted(
          message.caseHash,
          message.docHashes,
          Boolean(message.replaceExisting)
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

      case MSG.WRITER_STATUS: {
        await ensureWriterDocument();
        const st = await chrome.runtime.sendMessage({ target: 'katip-writer', action: 'status', key: message.key });
        return st || { ok: false, error: 'Klasör bilgisi okunamadı.' };
      }

      case MSG.CLEAR_CASE_HISTORY: {
        await clearCaseHistory(message.caseHash);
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
    })
    .catch((err) => {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    });

  return true;
});
