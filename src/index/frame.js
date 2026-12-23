/*
 * The isolated frame of the case index page (a sandboxed page of the extension: no extension API,
 * no access to the folder, an origin of its own). It shows the HTML the case index page hands it
 * (dizin.html) and only asks that page to open files of the case folder by their relative path. Nothing
 * in it reaches the network: its policy allows no request, and that page's frame-src keeps the frame from
 * being led elsewhere. An HTML document of the case is not shown here (document-view.js).
 */
(function initIndexFrame() {
  'use strict';

  /*
   * Runs inside the shown document (written in with it): links are not followed by the frame.
   * base: the folder's path as far as it is known (to copy the path of a file the browser cannot show).
   */
  function guard(base) {
    var toastTimer = null;
    function toast(text) {
      var t = document.getElementById('katip-toast');
      if (!t) {
        t = document.createElement('div');
        t.id = 'katip-toast';
        t.setAttribute('role', 'status');
        t.style.cssText = 'position:fixed;right:16px;bottom:16px;max-width:520px;padding:10px 14px;border-radius:8px;background:#1f2937;color:#fff;font:14px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);z-index:2147483647';
        (document.body || document.documentElement).appendChild(t);
      }
      t.textContent = text;
      t.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { t.hidden = true; }, 9000);
    }
    function copy(text) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    }
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var href = a.getAttribute('href') || '';
      if (href.charAt(0) === '#') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.indexOf('//') === 0 || href.charAt(0) === '/') {
        toast('Bu bağlantı Kâtip’in dizin sayfasında açılmaz.');
        return;
      }
      if (a.hasAttribute('data-copy')) {
        var rel = href;
        try { rel = decodeURIComponent(href); } catch (err) { rel = href; }
        var path = base + rel.replace(/\//g, '\\');
        toast(copy(path)
          ? 'Bu dosya türü tarayıcıda açılamaz; dosyanın klasördeki yolu panoya kopyalandı: ' + path + '. Dosya, Dosya Gezgini’nde bu klasörden açılabilir.'
          : 'Bu dosya türü tarayıcıda açılamaz. Dosyanın klasördeki yolu: ' + path);
        return;
      }
      parent.postMessage({ type: 'katip-dizin-open', path: href }, '*');
    }, true);
    document.addEventListener('submit', function (e) { e.preventDefault(); }, true);
  }

  const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:";

  const safeJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

  window.addEventListener('message', (e) => {
    if (e.source !== window.parent) return;
    const d = e.data;
    if (!d || d.type !== 'katip-dizin-show' || typeof d.html !== 'string') return;
    // The policy and the guard come before everything else, whatever the file holds
    const html = '<!DOCTYPE html>' +
      `<meta http-equiv="Content-Security-Policy" content="${POLICY}">` +
      `<script>(${guard.toString()})(${safeJson(String(d.base || ''))});</script>` + d.html;
    document.open();
    document.write(html);
    document.close();
  });

  window.parent.postMessage({ type: 'katip-dizin-ready' }, '*');
})();
