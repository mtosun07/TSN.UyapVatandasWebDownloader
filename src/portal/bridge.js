/**
 * Talks to the helper in the page's own world (page-bridge.js): clicks and field changes that must
 * go through the page's own handlers, the data its tables hold, and the document of a save click.
 *
 * The helper is installed by the background (MSG.PREPARE_MAIN_BRIDGE), which gives the key both
 * sides use; init tells how to ask for it.
 */
(function initPortalBridge(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});

  const MARKER_ATTR = 'data-uyap-dl-click-target';

  let requestNonce = async () => null;
  let warn = () => {};
  let nonce = '';
  let markerCounter = 0;
  let warned = false;
  const pendingReplies = new Map();

  /**
   * @param {{ requestNonce: () => Promise<{nonce: string}>, warn: (text: string) => void }} hooks
   */
  function init(hooks) {
    requestNonce = hooks.requestNonce;
    warn = hooks.warn;
    window.addEventListener('message', (event) => {
      if (event.source !== window || !event.data || event.data.__uyapBridgeDir !== 'FROM_MAIN') {
        return;
      }
      if (!nonce || event.data.nonce !== nonce) {
        return;
      }
      const resolver = pendingReplies.get(event.data.reqId);
      if (resolver) {
        pendingReplies.delete(event.data.reqId);
        resolver(event.data.result);
      }
    });
  }

  /** Has the helper installed in the page (again); needed before anything else here. */
  async function prepare() {
    const resp = await requestNonce();
    if (resp && resp.nonce) nonce = resp.nonce;
  }

  function call(action, payload = {}, timeoutMs = 4000) {
    if (!nonce) {
      return Promise.resolve({ ok: false, error: 'Bridge not initialized' });
    }
    const reqId = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingReplies.delete(reqId);
        resolve({ ok: false, error: 'Bridge timeout' });
      }, timeoutMs);

      pendingReplies.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res || { ok: false });
      });

      window.postMessage(
        {
          __uyapBridgeDir: 'TO_MAIN',
          nonce,
          reqId,
          action,
          payload
        },
        window.location.origin === 'null' ? '*' : window.location.origin
      );
    });
  }

  /** Runs fn with a mark on the element, by which the helper finds it in the page. */
  async function withMarker(el, fn) {
    const markerVal = `t_${(markerCounter += 1)}`;
    el.setAttribute(MARKER_ATTR, markerVal);
    try {
      return await fn({ markerAttr: MARKER_ATTR, markerVal });
    } finally {
      el.removeAttribute(MARKER_ATTR);
    }
  }

  /** The mouse events of a click, triggered through the page's jQuery. */
  async function clickInPage(el) {
    if (!el || !nonce) return;
    await withMarker(el, (marker) => call('JQUERY_CLICK', marker, 2000));
  }

  /** A plain click in the page's world (menu links run "javascript:" addresses). */
  async function nativeClick(el) {
    if (!el) return;
    if (!nonce) {
      el.click();
      return;
    }
    await withMarker(el, async (marker) => {
      const res = await call('NATIVE_CLICK', marker, 2000);
      if (!res || !res.ok) el.click();
    });
  }

  /** Asks the page to download exactly this tree entry by its own double-click binding; false if it has none. */
  async function doubleClickDownload(el) {
    if (!el || !nonce) return false;
    return withMarker(el, async (marker) => {
      let resp = await call('DBLCLICK_DOWNLOAD', marker, 2000);
      if ((!resp || !resp.ok) && !warned) {
        // The helper did not answer (the page's scripts were replaced): it is set up again.
        await prepare().catch(() => {});
        resp = await call('DBLCLICK_DOWNLOAD', marker, 2000);
        if (!resp || !resp.ok) {
          if (!warned) {
            warned = true;
            warn('Sayfayla bağlantı kurulamadığı için çift tıklama indirmesi kullanılamadı; evraklar “Kaydet” menüsüyle indiriliyor. Ekler bu yolla başka bir satırdan gelirse yazılmaz ve başarısız sayılır.');
          }
          return false;
        }
      }
      return Boolean(resp && resp.ok && resp.bound);
    });
  }

  /** Puts a value into a field of the query forms through the page's own events. */
  async function setField(id, value, doc = document) {
    const res = await call('SET_FIELD', { id, value }, 4000).catch(() => null);
    if (!res || !res.ok) {
      const el = doc.getElementById(id);
      if (el) {
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  }

  /** Number of the page's own requests under way; null when the page cannot tell. */
  async function pendingRequests() {
    const res = await call('PENDING_REQUESTS', {}, 2000).catch(() => null);
    return res && res.ok && typeof res.pending === 'number' ? res.pending : null;
  }

  /** The rows a DataTables table holds, without drawing them: { rows, serverSide, columnsFound } or null. */
  async function readTable(tableId, columns, timeoutMs) {
    const resp = await call('READ_TABLE_DATA', { tableId, columns }, timeoutMs).catch(() => null);
    return resp && resp.ok && Array.isArray(resp.rows) ? resp : null;
  }

  const exported = {
    init,
    prepare,
    call,
    clickInPage,
    nativeClick,
    doubleClickDownload,
    setField,
    pendingRequests,
    readTable
  };

  portal.bridge = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
