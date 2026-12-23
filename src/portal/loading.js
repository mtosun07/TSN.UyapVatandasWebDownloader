/**
 * Whether the portal's page is loading: the blocking screens of its requests and the indicator of
 * the page itself (pace.js), which stands still in a hidden tab.
 */
(function initPortalLoading(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { LOADING } = portal.definitions || require('./definitions.js');
  const { sleep, isElementVisible } = portal.dom || require('./dom.js');

  /**
   * Checks whether UYAP / Metronic UI is currently showing a blocking AJAX spinner.
   */
  function isPortalBusy(doc = document) {
    for (const sel of LOADING.SCREENS) {
      const nodes = doc.querySelectorAll(sel);
      for (const node of nodes) {
        if (isElementVisible(node)) {
          return true;
        }
      }
    }
    return false;
  }

  async function waitUntilPortalIdle(doc = document, timeoutMs = LOADING.IDLE_TIMEOUT_MS, signal = null) {
    const start = Date.now();
    while (isPortalBusy(doc)) {
      if (Date.now() - start > timeoutMs) {
        throw new Error('UYAP sayfası uzun süredir yanıt vermiyor (yükleme ekranı kapanmadı).');
      }
      await sleep(120, signal);
    }
  }

  function isPageLoading(doc, ignoreIndicator = false) {
    if (!ignoreIndicator && indicatorShown(doc)) return true;
    return isPortalBusy(doc);
  }

  /** UYAP's loading indicator (pace.js) says the page is loading. */
  function indicatorShown(doc) {
    const pace = doc.querySelector(LOADING.INDICATOR);
    return Boolean(pace && !pace.classList.contains(LOADING.INDICATOR_INACTIVE_CLASS) && pace.classList.contains(LOADING.INDICATOR_ACTIVE_CLASS));
  }

  /**
   * Tells when the indicator is merely left over. pace.js moves on with the frames the page draws;
   * Chrome draws none in a hidden tab, so there the indicator says "loading" until the tab is looked
   * at. In a hidden tab the page's own requests (hooks.pendingRequests) decide instead.
   * @returns {() => Promise<boolean>} true: the indicator is to be passed over now
   */
  function createIndicatorWatch(doc, hooks) {
    let idleSince = 0;
    return async () => {
      if (!doc.hidden || doc.readyState !== 'complete' || !indicatorShown(doc)) {
        idleSince = 0;
        return false;
      }
      const pending = typeof hooks.pendingRequests === 'function' ? await hooks.pendingRequests() : null;
      if (pending > 0) {
        idleSince = 0;
        return false;
      }
      if (!idleSince) idleSince = Date.now();
      return Date.now() - idleSince >= (pending === 0 ? LOADING.HIDDEN_IDLE_MS : LOADING.HIDDEN_IDLE_UNKNOWN_MS);
    };
  }

  const exported = {
    isPortalBusy,
    waitUntilPortalIdle,
    isPageLoading,
    createIndicatorWatch
  };

  portal.loading = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
