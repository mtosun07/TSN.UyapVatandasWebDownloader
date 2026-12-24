(function initUyapRefreshRecord(root) {
  'use strict';

  /*
   * What a page keeps for itself before it is reloaded, to keep the UYAP session alive or to give its
   * page to a short work that waits (shared/work-order.js), and how the reloaded page reads it back (see
   * SESSION_REFRESH in constants.js and the service worker).
   *
   * The record lives only in the browser's session memory (chrome.storage.session) for a few
   * minutes. It never holds the case title: entries keep their place in the tree, labels and evrak
   * ids, but not the planned paths (which start with the case folder) and not the tree's root folder
   * ("<Mahkeme> <Esas>"), which is put back from the case window's title after the reload. Paths
   * are planned again from the entries with the same rules, so they come out the same.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const naming = ns.parseEsasFolderName ? ns : (typeof require === 'function' ? require('./naming.js') : ns);

  const RECORD_VERSION = 1;
  // Stands for the tree's root folder (the case itself) in a kept entry.
  const CASE_ROOT_MARK = '\u0000dava';
  // Fields of an entry that are not kept: derived from the case title, or planned again.
  const DROPPED_FIELDS = Object.freeze(['canonicalSignature', 'plannedStem']);

  function isCaseRootSegment(seg, caseInfo) {
    const s = String(seg || '').replace(/\s+/g, ' ').trim();
    return Boolean(s) &&
      !naming.parseEsasFolderName(s) &&
      !naming.isAllDocsFolderName(s) &&
      !naming.isRecentDocsFolderName(s) &&
      naming.isRedundantCaseRootFolder(s, caseInfo);
  }

  /** Entries of a run as they are kept for the reloaded page (plain data, no case title). */
  function serializeItemsForRefresh(items, caseInfo) {
    return (items || []).map((item) => {
      const out = {};
      for (const [k, v] of Object.entries(item || {})) {
        if (DROPPED_FIELDS.includes(k) || typeof v === 'function') continue;
        out[k] = v;
      }
      if (Array.isArray(out.folderSegments) && out.folderSegments.length > 0 && isCaseRootSegment(out.folderSegments[0], caseInfo)) {
        out.folderSegments = [CASE_ROOT_MARK, ...out.folderSegments.slice(1)];
      }
      return JSON.parse(JSON.stringify(out));
    });
  }

  /** Entries back from a kept record, for the case now open (caseInfo from its window title). */
  function restoreItemsFromRefresh(kept, caseInfo) {
    return (Array.isArray(kept) ? kept : []).map((item) => {
      const out = { ...item };
      if (Array.isArray(out.folderSegments) && out.folderSegments[0] === CASE_ROOT_MARK) {
        out.folderSegments = [String(caseInfo && caseInfo.title ? caseInfo.title : ''), ...out.folderSegments.slice(1)];
      }
      return out;
    });
  }

  /** Whether a kept record can be used by this page now (a lean one holds nothing that is let go after a time). */
  function isRecordUsable(record, now, ttlMs) {
    return Boolean(
      record && record.v === RECORD_VERSION && typeof record.caseHash === 'string' && record.caseHash &&
      Number(record.savedAt) > 0 && (record.lean === true || (now - Number(record.savedAt) <= ttlMs && now >= Number(record.savedAt)))
    );
  }

  /**
   * The record without its entries (UYAP's evrak ids, names, dates): of an entry settled before, only its
   * digest, its outcome and the number its file is saved under are left. The page reads the case's list again.
   */
  function leanRecord(record) {
    return { ...record, items: null, rescan: true, lean: true, outcomes: outcomesOf(record) };
  }

  /** What the kept entries came to: [[docHash, outcome, the global evrak no in the saved file's name]]. */
  function outcomesOf(record) {
    if (!record || !Array.isArray(record.items)) return (record && record.outcomes) || [];
    return record.items.filter((it) => it && it.runOutcome && it.docHash).map((it) => [it.docHash, it.runOutcome, it.savedGlobalNo || '']);
  }

  /**
   * Interval between reloads: the fixed interval, unless the test portal shortens it (an attribute
   * only tests/mock-uyap-portal.html sets), never below minTestMs.
   */
  function refreshIntervalMs(testAttrValue, intervalMs, minTestMs) {
    const t = Number.parseInt(String(testAttrValue || ''), 10);
    return Number.isFinite(t) && t > 0 ? Math.max(minTestMs, t) : intervalMs;
  }

  const exported = {
    RECORD_VERSION,
    CASE_ROOT_MARK,
    serializeItemsForRefresh,
    restoreItemsFromRefresh,
    isRecordUsable,
    leanRecord,
    outcomesOf,
    refreshIntervalMs
  };

  ns.refreshRecord = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
