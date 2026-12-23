/**
 * The colours of Kâtip's cards on the UYAP tab and of its notices: the progress card
 * (content/overlay-pill.js) and the question card (content/watch-notice.js) follow the chosen design
 * and mode as the extension pages do.
 *
 * The cards live in a shadow root, so the portal's page is never touched: the host element of the
 * card gets data-design and data-mode, and CSS (put in the shadow root's style) gives the colours of
 * the four designs as custom properties of :host. The choice is read from chrome.storage.local
 * (ui/theme.js, key katip_gorunum); with "Sistem" the system's light or dark setting decides.
 */
(function initKatipCardColors(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  /* The same values as ui/tokens.css, for the custom properties the cards use. */
  const CSS = `
    :host {
      --paper: #ffffff; --paper-2: #efefeb; --line: #e1e1dc; --line-strong: #c9c9c3;
      --ink: #16171a; --ink-2: #464951; --ink-3: #686c75;
      --manila: #f2e6c2; --manila-edge: #d9c78f; --manila-ink: #3a2f0f; --manila-band: #d9b85f;
      --stamp: #2e44b0; --stamp-hover: #24379a; --primary: #2e44b0; --primary-hover: #24379a; --on-primary: #ffffff;
      --ok: #1d7444; --warn-ink: #8f5300; --warn-bg: #fdf1d8; --warn-line: #ecc779; --error: #b42318;
      --focus: #2e44b0; --card-radius: 10px; --control-radius: 7px;
      --shadow: 0 1px 2px rgba(20, 22, 28, 0.08), 0 8px 24px rgba(20, 22, 28, 0.14);
      --heading: "Segoe UI Variable Display", "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
      color-scheme: light;
    }
    :host([data-mode="dark"]) {
      --paper: #191a1e; --paper-2: #202227; --line: #2a2c32; --line-strong: #3a3d45;
      --ink: #ebecef; --ink-2: #b3b6bf; --ink-3: #8c909a;
      --manila: #2b2617; --manila-edge: #50452a; --manila-ink: #efe1b6; --manila-band: #8a733a;
      --stamp: #8d9fff; --stamp-hover: #a6b4ff; --primary: #8d9fff; --primary-hover: #a6b4ff; --on-primary: #0c1130;
      --ok: #6fd09a; --warn-ink: #f1c46d; --warn-bg: #2c2312; --warn-line: #6b5524; --error: #ff958b;
      --focus: #8d9fff;
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.4), 0 8px 24px rgba(0, 0, 0, 0.5);
      color-scheme: dark;
    }
    :host([data-design="defter"]) {
      --paper: #ffffff; --paper-2: #f3f1ec; --line: #e5e1d8; --line-strong: #cdc8bc;
      --ink: #1a1916; --ink-2: #4d4a43; --ink-3: #6e6a61;
      --manila: #f7f3e8; --manila-edge: #e5e1d8; --manila-ink: #1a1916; --manila-band: #1a1916;
      --stamp: #8b2f22; --stamp-hover: #74271c; --primary: #1a1916; --primary-hover: #34322c; --on-primary: #faf9f6;
      --ok: #2c6a3f; --warn-ink: #8a5200; --warn-bg: #f9eed6; --warn-line: #e3c27f; --error: #b3261e;
      --focus: #8b2f22; --card-radius: 6px; --control-radius: 5px;
      --heading: "Sitka Display", "Sitka Heading", Cambria, Georgia, serif;
    }
    :host([data-design="defter"][data-mode="dark"]) {
      --paper: #1b1a17; --paper-2: #23211d; --line: #2e2c27; --line-strong: #423f38;
      --ink: #ede9e0; --ink-2: #bdb8ad; --ink-3: #918c81;
      --manila: #211f1a; --manila-edge: #3a372f; --manila-ink: #ede9e0; --manila-band: #ede9e0;
      --stamp: #e59a86; --stamp-hover: #f0b09f; --primary: #ede9e0; --primary-hover: #ffffff; --on-primary: #151412;
      --ok: #8fcf9f; --warn-ink: #eac27a; --warn-bg: #2d2414; --warn-line: #5e4a22; --error: #ff8f80;
      --focus: #e59a86;
    }
  `;

  const KEY = 'katip_gorunum';
  const DESIGNS = ['sade', 'defter'];
  const MODES = ['system', 'light', 'dark'];

  /** The choice made safe (as ui/theme.js normalize). */
  function normalize(value) {
    const v = value && typeof value === 'object' ? value : {};
    return { design: DESIGNS.includes(v.design) ? v.design : 'sade', mode: MODES.includes(v.mode) ? v.mode : 'system' };
  }

  /** Puts the choice on the host of a card: its design and the mode in effect. */
  function applyTo(host, value, systemDark) {
    if (!host || !host.setAttribute) return;
    const v = normalize(value);
    host.setAttribute('data-design', v.design);
    host.setAttribute('data-mode', v.mode === 'dark' || (v.mode === 'system' && systemDark) ? 'dark' : 'light');
  }

  /**
   * The host follows the choice from now on (stored value, later changes, the system's mode).
   * Returns a function that stops following (when the card is removed).
   */
  function follow(host) {
    const media = root.matchMedia ? root.matchMedia('(prefers-color-scheme: dark)') : null;
    let current = normalize(null);
    const show = () => applyTo(host, current, Boolean(media && media.matches));
    show();
    const hasStorage = root.chrome && chrome.storage && chrome.storage.local;
    if (hasStorage) {
      chrome.storage.local.get(KEY).then((got) => { current = normalize(got && got[KEY]); show(); }).catch(() => {});
    }
    const onStore = (changes, area) => {
      if (area !== 'local' || !changes[KEY]) return;
      current = normalize(changes[KEY].newValue);
      show();
    };
    if (hasStorage && chrome.storage.onChanged) chrome.storage.onChanged.addListener(onStore);
    if (media && media.addEventListener) media.addEventListener('change', show);
    return () => {
      if (hasStorage && chrome.storage.onChanged) chrome.storage.onChanged.removeListener(onStore);
      if (media && media.removeEventListener) media.removeEventListener('change', show);
    };
  }

  const api = { CSS, KEY, normalize, applyTo, follow };
  ns.cardColors = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
