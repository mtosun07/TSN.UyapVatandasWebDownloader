/**
 * Passive MAIN-world helper function injected only via chrome.scripting.executeScript({ world: 'MAIN' })
 * after the user starts a download, bound to an unguessable per-session nonce.
 *
 * Responsibilities:
 * 1. Trigger jQuery click events if a page component uses jQuery-only event handlers or javascript: links.
 * 2. Passively observe ephemeral URL.createObjectURL(blob) / window.open(url) only while armed for an
 *    active single-document Save click, enabling clean fallback download if chrome.downloads events do not fire.
 *
 * Never reads cookies, tokens, storage, or evrak_id, and never makes network requests.
 */
function installUyapMainWorldBridge(sessionNonce) {
  'use strict';

  if (!sessionNonce || typeof sessionNonce !== 'string') return;
  const symbolKey = Symbol.for('uyap.dl.bridge.installed');
  if (window[symbolKey] && typeof window[symbolKey].updateNonce === 'function') {
    window[symbolKey].updateNonce(sessionNonce);
    return;
  }

  let activeNonce = sessionNonce;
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
    updateNonce(nextNonce) {
      activeNonce = nextNonce;
    }
  };
}

if (typeof globalThis !== 'undefined') {
  globalThis.installUyapMainWorldBridge = installUyapMainWorldBridge;
}
if (typeof module === 'object' && module.exports) {
  module.exports = { installUyapMainWorldBridge };
}
