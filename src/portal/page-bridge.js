/**
 * Passive MAIN-world helper function injected only via chrome.scripting.executeScript({ world: 'MAIN' })
 * after the user starts a download, bound to an unguessable per-session nonce.
 *
 * Responsibilities:
 * 1. Trigger jQuery click events if a page component uses jQuery-only event handlers or javascript: links.
 * 2. Passively observe ephemeral URL.createObjectURL(blob) / window.open(url) only while armed for an
 *    active single-document Save click, enabling clean fallback download if chrome.downloads events do not fire.
 *
 * 3. Read-only: the rows the page's own DataTables table already holds (Taraf Bilgileri, result and
 *    hearing lists), without drawing them, limited to the visible columns asked for by their header
 *    (hidden columns, such as internal numbers, are never returned).
 * 4. After the page is reloaded to keep the session alive, the fields of UYAP's query form are set
 *    back to the values the user had chosen; the date range of Duruşma Sorgulama is put in when the
 *    user asks for the hearings (only the fields named in config.fieldIds, through the page's own
 *    events).
 * 5. While the page is led to a case in a hidden tab: how many requests the page has under way.
 *
 * Never reads cookies, tokens, storage, or evrak_id, and never makes network requests. It knows no
 * screen of the portal: the tables, columns and fields come from definitions.js, through the caller.
 *
 * @param {string} sessionNonce
 * @param {{ fieldIds: string[] }} config the fields SET_FIELD may change
 */
function installUyapMainWorldBridge(sessionNonce, config) {
  'use strict';

  if (!sessionNonce || typeof sessionNonce !== 'string') return;
  const symbolKey = Symbol.for('uyap.dl.bridge.installed');
  if (window[symbolKey] && typeof window[symbolKey].updateNonce === 'function') {
    window[symbolKey].updateNonce(sessionNonce, config);
    return;
  }

  let activeNonce = sessionNonce;
  const fieldIdsOf = (c) => (c && Array.isArray(c.fieldIds) ? c.fieldIds.map(String) : []);
  let allowedFieldIds = fieldIdsOf(config);
  let armedUntil = 0;
  let lastCaptured = null; // { url, blob, mime, size, capturedAt }

  function clearCaptured() {
    lastCaptured = null;
    armedUntil = 0;
  }

  // Wrap URL.createObjectURL passively
  const origCreateObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = function patchedCreateObjectURL(obj) {
    const objectUrl = origCreateObjectURL(obj);
    if (Date.now() <= armedUntil && obj) {
      lastCaptured = {
        url: objectUrl,
        blob: obj instanceof Blob ? obj : null,
        mime: (obj && obj.type) || 'application/pdf',
        size: (obj && typeof obj.size === 'number') ? obj.size : 0,
        capturedAt: Date.now()
      };
    }
    return objectUrl;
  };

  // Passively observe window.open URLs during armed window
  const origWindowOpen = window.open ? window.open.bind(window) : null;
  if (origWindowOpen) {
    window.open = function patchedWindowOpen(url, target, features) {
      if (Date.now() <= armedUntil && url && typeof url === 'string' && !url.toLowerCase().startsWith('javascript:')) {
        try {
          const resolved = new URL(url, window.location.href).href;
          lastCaptured = {
            url: resolved,
            blob: null,
            mime: '',
            size: 0,
            capturedAt: Date.now()
          };
        } catch {
          // ignore
        }
      }
      return origWindowOpen(url, target, features);
    };
  }

  function blobToDataUrlLimited(blob, maxBytes = 35 * 1024 * 1024) {
    return new Promise((resolve) => {
      if (!blob || blob.size > maxBytes) {
        resolve('');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  }

  window.addEventListener('message', async (event) => {
    if (event.source !== window || !event.data || event.data.__uyapBridgeDir !== 'TO_MAIN') {
      return;
    }
    if (event.data.nonce !== activeNonce) {
      return;
    }

    const { reqId, action, payload } = event.data;
    const reply = (result) => {
      window.postMessage(
        {
          __uyapBridgeDir: 'FROM_MAIN',
          nonce: activeNonce,
          reqId,
          result
        },
        window.location.origin === 'null' ? '*' : window.location.origin
      );
    };

    try {
      if (action === 'ARM_CAPTURE') {
        const durationMs = Math.min(20000, Math.max(2000, Number(payload?.durationMs) || 10000));
        lastCaptured = null;
        armedUntil = Date.now() + durationMs;
        reply({ ok: true });
        return;
      }

      if (action === 'CLEAR_CAPTURE') {
        clearCaptured();
        reply({ ok: true });
        return;
      }

      if (action === 'GET_CAPTURED') {
        if (!lastCaptured) {
          reply({ ok: true, captured: null });
          return;
        }
        let dataUrl = '';
        if (payload?.includeDataUrl && lastCaptured.blob) {
          dataUrl = await blobToDataUrlLimited(lastCaptured.blob);
        }
        reply({
          ok: true,
          captured: {
            url: lastCaptured.url || '',
            dataUrl,
            mime: lastCaptured.mime || '',
            size: lastCaptured.size || 0
          }
        });
        return;
      }

      if (action === 'ANCHOR_SAVE_FALLBACK') {
        // Explicit fallback Tier 2 when chrome.downloads API events are unavailable
        const href = payload?.url || (lastCaptured && lastCaptured.blob ? origCreateObjectURL(lastCaptured.blob) : lastCaptured?.url);
        const filename = String(payload?.filename || 'Evrak.pdf').split('/').pop();
        if (!href) {
          reply({ ok: false, error: 'Kaydedilecek dosya bağlantısı bulunamadı.' });
          return;
        }
        const a = document.createElement('a');
        a.href = href;
        a.download = filename;
        a.rel = 'noopener';
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          a.remove();
          if (lastCaptured && lastCaptured.blob && href !== lastCaptured.url && href.startsWith('blob:')) {
            URL.revokeObjectURL(href);
          }
        }, 3000);
        reply({ ok: true, savedFilename: filename });
        return;
      }

      if (action === 'READ_TABLE_DATA') {
        // Data the page's DataTables instance holds; nothing is drawn, nothing is requested.
        const table = document.getElementById(String(payload?.tableId || ''));
        const wanted = Array.isArray(payload?.columns) ? payload.columns.map((c) => String(c)) : [];
        const $ = window.jQuery;
        if (!table || !$ || !$.fn || wanted.length === 0) {
          reply({ ok: false, error: 'no-table' });
          return;
        }
        const norm = (t) => String(t || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('tr-TR');
        const heads = Array.from(table.querySelectorAll('thead tr:first-child th, thead tr:first-child td'));
        const index = wanted.map((w) => {
          const i = heads.findIndex((th) => norm(th.textContent) === w);
          return i >= 0 && !heads[i].classList.contains('hidden') ? i : -1;
        });
        let api = null;
        let raw = null;
        try {
          if (typeof $.fn.DataTable === 'function' && (!$.fn.dataTable || !$.fn.dataTable.isDataTable || $.fn.dataTable.isDataTable(table))) {
            api = $(table).DataTable();
            raw = api.rows().data().toArray();
          } else if ($.fn.dataTable && typeof $(table).dataTable === 'function') {
            raw = $(table).dataTable().fnGetData();
          }
        } catch {
          raw = null;
        }
        if (!Array.isArray(raw)) {
          reply({ ok: false, error: 'no-data' });
          return;
        }
        let serverSide = false;
        try {
          const st = api && api.settings ? api.settings()[0] : null;
          serverSide = Boolean(st && st.oFeatures && st.oFeatures.bServerSide);
        } catch {
          serverSide = false;
        }
        // A cell may hold markup: it is turned into text in an inert document (no script runs,
        // nothing is loaded).
        const parser = new DOMParser();
        const text = (v) => {
          if (v == null) return '';
          // A cell with its own sort value (data-order) is held as { display, "@data-order" }.
          const str = String(typeof v === 'object' ? (v.display ?? '') : v);
          if (!/[<&]/.test(str)) return str.replace(/\s+/g, ' ').trim();
          return String(parser.parseFromString(str, 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim();
        };
        const rows = [];
        for (let r = 0; r < raw.length; r += 1) {
          let cells = Array.isArray(raw[r]) ? raw[r] : null;
          if (!cells && api) {
            const node = api.row(r).node();
            cells = node ? Array.from(node.children).map((td) => td.textContent) : null;
          }
          if (!cells) {
            reply({ ok: false, error: 'unknown-row' });
            return;
          }
          rows.push(index.map((i) => (i >= 0 ? text(cells[i]) : '')));
        }
        reply({ ok: true, rows, serverSide, columnsFound: index.map((i) => i >= 0) });
        return;
      }

      if (action === 'SET_FIELD') {
        // After a reload (keeping the session alive), the case is queried again with the values the
        // user had chosen. Only the fields of UYAP's query forms can be set; select2 fields listen to
        // jQuery's change event, which also loads the court list for a yargı türü.
        const id = String(payload?.id || '');
        const el = allowedFieldIds.includes(id) ? document.getElementById(id) : null;
        if (!el) {
          reply({ ok: false, error: 'no-field' });
          return;
        }
        const value = String(payload?.value ?? '');
        const $ = window.jQuery;
        if ($ && typeof $ === 'function' && $.fn && typeof $.fn.val === 'function') {
          // A date field of the page's date picker (Duruşma Sorgulama) takes the day through it,
          // so that the picker and the day count it shows follow.
          try {
            if (typeof $.fn.datepicker === 'function' && $(el).data('datepicker')) $(el).datepicker('update', value);
          } catch {
            // the plain value below is enough for the form
          }
          $(el).val(value).trigger('change');
        } else {
          el.value = value;
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        reply({ ok: true, value: el.value });
        return;
      }

      if (action === 'PENDING_REQUESTS') {
        // Number of the page's own requests under way, as its jQuery counts them; nothing else is told.
        const $ = window.jQuery;
        reply({ ok: true, pending: $ && typeof $.active === 'number' ? $.active : null });
        return;
      }

      if (action === 'NATIVE_CLICK') {
        // A plain click in the page's world: links of UYAP's menu run "javascript:" addresses, which
        // a jQuery-triggered click does not follow.
        const markerAttr = payload?.markerAttr;
        const markerVal = payload?.markerVal;
        const target = markerAttr && markerVal ? document.querySelector(`[${markerAttr}="${markerVal}"]`) : null;
        if (!target) {
          reply({ ok: false });
          return;
        }
        target.click();
        reply({ ok: true });
        return;
      }

      if (action === 'DBLCLICK_DOWNLOAD') {
        // UYAP binds a double click on each document of the tree to its own download of exactly that
        // document. The "Kaydet" of
        // the click menu downloads the row the menu is attached to instead, which can be another row.
        // bound: false when the page has no such binding (the menu is used then).
        const markerAttr = payload?.markerAttr;
        const markerVal = payload?.markerVal;
        const target = markerAttr && markerVal ? document.querySelector(`[${markerAttr}="${markerVal}"]`) : null;
        const $ = window.jQuery;
        const events = target && $ && typeof $._data === 'function' ? ($._data(target, 'events') || {}) : {};
        if (!target || !Array.isArray(events.dblclick) || events.dblclick.length === 0) {
          reply({ ok: true, bound: false });
          return;
        }
        $(target).trigger('dblclick');
        reply({ ok: true, bound: true });
        return;
      }

      if (action === 'JQUERY_CLICK') {
        const markerAttr = payload?.markerAttr;
        const markerVal = payload?.markerVal;
        const target = markerAttr && markerVal ? document.querySelector(`[${markerAttr}="${markerVal}"]`) : null;
        if (target) {
          const rect = target.getBoundingClientRect();
          const cx = Math.round(rect.left + rect.width / 2);
          const cy = Math.round(rect.top + rect.height / 2);

          if (window.jQuery && typeof window.jQuery === 'function') {
            const $t = window.jQuery(target);
            $t.trigger('mouseenter');
            $t.trigger('mouseover');
            $t.trigger({ type: 'mousedown', which: 1, button: 0, clientX: cx, clientY: cy, pageX: cx + window.scrollX, pageY: cy + window.scrollY });
            $t.trigger({ type: 'mouseup', which: 1, button: 0, clientX: cx, clientY: cy, pageX: cx + window.scrollX, pageY: cy + window.scrollY });
            $t.trigger({ type: 'click', which: 1, button: 0, clientX: cx, clientY: cy, pageX: cx + window.scrollX, pageY: cy + window.scrollY });
          } else {
            target.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy }));
            target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: 0, buttons: 1 }));
            target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window, clientX: cx, clientY: cy, button: 0, buttons: 0 }));
            target.click();
          }
          reply({ ok: true });
          return;
        }
        reply({ ok: false });
        return;
      }

      reply({ ok: false, error: 'Unknown action' });
    } catch (err) {
      reply({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  });

  window[symbolKey] = {
    updateNonce(nextNonce, nextConfig) {
      activeNonce = nextNonce;
      allowedFieldIds = fieldIdsOf(nextConfig);
    }
  };
}

if (typeof globalThis !== 'undefined') {
  globalThis.installUyapMainWorldBridge = installUyapMainWorldBridge;
}
if (typeof module === 'object' && module.exports) {
  module.exports = { installUyapMainWorldBridge };
}
