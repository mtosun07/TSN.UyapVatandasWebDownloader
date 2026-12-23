/**
 * The gate of Kâtip's pages: none of them is used before the end-user agreement was accepted, also
 * when its address is typed in. The page stays hidden until the background tells that the agreement
 * was accepted; otherwise the agreement page opens in its place (a page inside a frame stays empty).
 * The background answers no message of a page before the acceptance either (service-worker.js,
 * AGREEMENT_FREE_MESSAGES): this gate is for the eye, that one for the work.
 *
 * When the background does not answer, the acceptance is read here from the browser's storage, as
 * the popup reads it: an accepted agreement never sends a page to the agreement page. The page the
 * user wanted is handed to the agreement page (sayfa=), which offers it again once accepted.
 *
 * Loaded first, in the head of every page but the agreement page, the document viewer (the texts
 * the agreement names), the popup (which has a gate of its own) and the pages no one opens.
 */
(function initAgreementGate(root) {
  'use strict';

  // MSG.AGREEMENT_STATE and AGREEMENT_PAGE (shared/constants.js, loaded after this file)
  const STATE = 'AGREEMENT_STATE';
  const PAGE = 'src/agreement/agreement.html';
  const RETRIES = 2;
  const RETRY_MS = 300;

  const html = root.document.documentElement;
  html.style.visibility = 'hidden';

  const open = () => html.style.removeProperty('visibility');

  /** The page asked for, as a path inside the extension (its query and hash kept). */
  function wanted() {
    const base = root.chrome.runtime.getURL('');
    const href = String(root.location.href || '');
    return href.startsWith(base) ? href.slice(base.length) : '';
  }

  function shut() {
    if (root.top !== root) {
      const empty = () => root.document.body && root.document.body.replaceChildren();
      if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', empty, { once: true });
      else empty();
      return;
    }
    const back = wanted();
    root.location.replace(root.chrome.runtime.getURL(`${PAGE}?kilit=1${back ? `&sayfa=${encodeURIComponent(back)}` : ''}`));
  }

  /** The acceptance read from storage (shared/constants.js, once the page's scripts are loaded). */
  function acceptedInStorage() {
    const loaded = root.document.readyState === 'loading'
      ? new Promise((resolve) => root.document.addEventListener('DOMContentLoaded', resolve, { once: true }))
      : Promise.resolve();
    return loaded.then(() => {
      const ns = root.UyapDownloader;
      if (!ns || typeof ns.readAgreementRecord !== 'function' || typeof ns.isAgreementAccepted !== 'function') return false;
      return ns.readAgreementRecord().then((record) => ns.isAgreementAccepted(record));
    }).catch(() => false);
  }

  function ask(left) {
    return root.chrome.runtime.sendMessage({ type: STATE })
      .then((res) => {
        if (res && res.ok && res.accepted === true) open();
        else if (res && res.ok) shut();
        else throw new Error('yanıt yok');
      })
      .catch(() => (left > 0
        ? new Promise((r) => setTimeout(r, RETRY_MS)).then(() => ask(left - 1))
        : acceptedInStorage().then((yes) => (yes ? open() : shut()))));
  }

  ask(RETRIES);
})(typeof window !== 'undefined' ? window : globalThis);
