(function initKatipWatchNotice(root) {
  'use strict';

  /*
   * Notices with buttons, in a UYAP tab and on the pages of the extension: the question at the start
   * of a UYAP session (“Şimdi denetle / Bu seferlik atla / Sonra”), what a check found (“Yenileri
   * indir”) and the explanation and consent of the page refresh setting. Nothing happens until a
   * button is pressed. The notice lives in its own shadow root and, in a UYAP tab, is marked so that
   * the extension's page watchers leave it out.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const EXT_IGNORE_ATTR = (ns.portal && ns.portal.dom && ns.portal.dom.EXT_IGNORE_ATTR) || 'data-katip-ext';

  /**
   * show({ title, text, buttons: [{ id, label, primary, needsCheck }], check }) resolves the id of
   * the button pressed, or 'cancel' when cancel() was called or another notice took its place. With
   * check (a sentence), a box is shown that must be ticked before a button with needsCheck works.
   * One notice at a time.
   */
  function createWatchNotice() {
    let host = null;
    let finish = null;
    let stopColors = null;

    function remove() {
      if (stopColors) stopColors();
      stopColors = null;
      if (host && host.parentNode) host.parentNode.removeChild(host);
      host = null;
    }

    function end(result) {
      const f = finish;
      finish = null;
      remove();
      if (f) f(result);
    }

    function show({ title, text, buttons, check }) {
      if (finish) end('cancel');
      return new Promise((resolve) => {
        finish = resolve;
        if (!document.body) {
          end('cancel');
          return;
        }
        host = document.createElement('div');
        host.setAttribute(EXT_IGNORE_ATTR, 'true');
        host.setAttribute('data-katip-takip', 'true');
        host.style.cssText = 'all: initial; position: fixed; left: 50%; top: 18px; transform: translateX(-50%); z-index: 2147483647;';
        // The card follows the chosen design and mode (ui/card-colors.js); the page itself is not touched.
        if (ns.cardColors) stopColors = ns.cardColors.follow(host);
        const shadow = host.attachShadow({ mode: ns.portalElements.shadowMode() });
        shadow.innerHTML = `
          <style>
            ${ns.cardColors ? ns.cardColors.CSS : ''}
            * { box-sizing: border-box; }
            .card {
              font: 13px/1.45 "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
              width: 440px; max-width: calc(100vw - 24px); padding: 12px 14px;
              background: var(--paper, #ffffff); color: var(--ink, #16171a); border: 1px solid var(--line, #e1e1dc); border-top: 3px solid var(--stamp, #2e44b0);
              border-radius: var(--card-radius, 10px); box-shadow: var(--shadow, 0 8px 24px rgba(20, 22, 28, 0.18));
            }
            .title { font-weight: 600; margin: 0 0 4px; font-family: var(--heading, inherit); }
            .text { margin: 0 0 10px; color: var(--ink-2, #464951); white-space: pre-line; max-height: calc(100vh - 190px); overflow: auto; }
            .check { display: flex; gap: 8px; align-items: flex-start; margin: 0 0 10px; color: var(--ink, #16171a); cursor: pointer; }
            .check input { accent-color: var(--stamp, #2e44b0); }
            [hidden] { display: none !important; }
            .check input { margin-top: 3px; }
            .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
            button {
              font: inherit; font-weight: 600; padding: 6px 12px; border-radius: 7px; cursor: pointer;
              border: 1px solid var(--line-strong, #c9c9c3); background: var(--paper, #ffffff); color: var(--ink, #16171a);
              border-radius: var(--control-radius, 7px);
            }
            button.primary { background: var(--primary, #2e44b0); border-color: var(--primary, #2e44b0); color: var(--on-primary, #ffffff); }
            button:disabled { opacity: 0.5; cursor: not-allowed; }
            button:focus-visible { outline: 2px solid var(--focus, #2e44b0); outline-offset: 2px; }
          </style>
          <div class="card" role="alertdialog" aria-labelledby="t" aria-describedby="d">
            <p class="title" id="t"></p>
            <p class="text" id="d"></p>
            <label class="check" id="c" hidden><input type="checkbox" id="cb"><span id="ct"></span></label>
            <div class="row" id="r"></div>
          </div>`;
        shadow.getElementById('t').textContent = title || 'Kâtip';
        shadow.getElementById('d').textContent = text || '';
        const box = shadow.getElementById('cb');
        const gated = [];
        if (check) {
          shadow.getElementById('c').hidden = false;
          shadow.getElementById('ct').textContent = check;
          ns.portalElements.onlyByUser(box);
          box.addEventListener('change', () => {
            for (const b of gated) b.disabled = !box.checked;
          });
        }
        const row = shadow.getElementById('r');
        for (const b of Array.isArray(buttons) ? buttons : []) {
          const el = document.createElement('button');
          el.type = 'button';
          el.dataset.id = b.id;
          el.textContent = b.label;
          if (b.primary) el.className = 'primary';
          if (check && b.needsCheck) {
            el.disabled = true;
            gated.push(el);
          }
          el.addEventListener('click', (e) => {
            if (!el.disabled && ns.portalElements.byUser(e)) end(b.id);
          });
          row.appendChild(el);
        }
        document.body.appendChild(host);
      });
    }

    return {
      show,
      cancel: () => end('cancel'),
      get open() {
        return Boolean(finish);
      }
    };
  }

  /*
   * The page refresh setting (constants PAGE_REFRESH): its explanation once after installing or
   * updating, the consent before it is turned on, and the warning before a long work while it is
   * off. The setting is written into the stored settings; every page and the UYAP tab follow it.
   */
  function pageRefreshTools() {
    const { PAGE_REFRESH, STORAGE_KEYS, sanitizeSettings } = ns;
    const title = `Kâtip: ${PAGE_REFRESH.TITLE.toLocaleLowerCase('tr-TR')}`;

    async function storedSettings() {
      const got = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS).catch(() => ({}));
      return sanitizeSettings((got && got[STORAGE_KEYS.SETTINGS]) || {});
    }

    /** Turns the setting on and keeps when and which text was accepted. */
    async function turnOn() {
      // A reading that failed is not taken for no settings: they would all be written over
      const got = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
      const next = sanitizeSettings({ ...((got && got[STORAGE_KEYS.SETTINGS]) || {}), pageRefresh: true });
      await chrome.storage.local.set({
        [STORAGE_KEYS.SETTINGS]: next,
        [STORAGE_KEYS.PAGE_REFRESH_CONSENT]: { at: Date.now(), text: PAGE_REFRESH.TEXT_VERSION }
      });
      return next;
    }

    /** The explanation and the box to tick; true when the user turned the setting on. */
    async function askConsent(notice) {
      const choice = await notice.show({
        title,
        text: PAGE_REFRESH.CONSENT,
        check: PAGE_REFRESH.CONSENT_CHECK,
        buttons: [
          { id: 'cancel', label: 'Vazgeç' },
          { id: 'on', label: PAGE_REFRESH.CONSENT_BUTTON, primary: true, needsCheck: true }
        ]
      });
      if (choice !== 'on') return false;
      await turnOn();
      return true;
    }

    /**
     * Before a long work (a download, a queue, a check, the list of cases): with the setting off the
     * user is told what happens when the session ends and is shown the setting, without a
     * recommendation. True when the work is to start.
     */
    async function beforeLongRun(notice, settings) {
      const s = settings || (await storedSettings());
      if (s.pageRefresh) return true;
      for (;;) {
        const choice = await notice.show({
          title,
          text: PAGE_REFRESH.OFF_WARNING,
          buttons: [
            { id: 'cancel', label: 'Vazgeç' },
            { id: 'on', label: 'Sayfa yenileme ayarı…' },
            { id: 'go', label: 'Devam et', primary: true }
          ]
        });
        if (choice === 'go') return true;
        if (choice !== 'on') return false;
        if (await askConsent(notice)) return true;
      }
    }

    /** The explanation shown once after installing or updating (both choices, no recommendation). */
    async function showInfoOnce(notice) {
      const got = await chrome.storage.local.get(STORAGE_KEYS.PAGE_REFRESH_INFO).catch(() => ({}));
      const info = got && got[STORAGE_KEYS.PAGE_REFRESH_INFO];
      if (!info || info.pending !== true) return false;
      await chrome.storage.local.set({ [STORAGE_KEYS.PAGE_REFRESH_INFO]: { ...info, pending: false, shownAt: Date.now() } });
      const s = await storedSettings();
      if (s.pageRefresh) return true;
      const choice = await notice.show({
        title,
        text: info.wasOn ? `${PAGE_REFRESH.INFO}\n\n${PAGE_REFRESH.WAS_ON}` : PAGE_REFRESH.INFO,
        buttons: [
          { id: 'on', label: 'Sayfa yenileme ayarı…' },
          { id: 'off', label: 'Kapalı kalsın', primary: true }
        ]
      });
      if (choice === 'on') await askConsent(notice);
      return true;
    }

    return { turnOn, askConsent, beforeLongRun, showInfoOnce };
  }

  ns.createWatchNotice = createWatchNotice;
  Object.defineProperty(ns, 'pageRefreshUi', { configurable: true, get: pageRefreshTools });
})(typeof globalThis !== 'undefined' ? globalThis : self);
