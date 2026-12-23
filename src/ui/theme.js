/**
 * Appearance of the extension pages: a design (Sade, Defter) and a mode (Sistem, Açık, Koyu).
 *
 * The choice is kept in chrome.storage.local under `katip_gorunum` ({ design, mode }; no personal
 * data) and mirrored in the extension's localStorage so that a page can apply it before its first
 * paint. The page gets `data-design` and `data-mode` (the mode in effect: light or dark) on <html>;
 * ui/tokens.css holds the colours of each design and mode. With "Sistem" the operating system's light
 * or dark setting decides (prefers-color-scheme) and a change of it is followed. Every open page
 * follows a change of the choice at once (storage.onChanged).
 *
 * Load it in <head>, before the style sheets are used: <script src="../ui/theme.js"></script>
 * The generated dizin.html is not an extension page and keeps its own choice.
 */
(function initTheme(root) {
  'use strict';

  const STORAGE_KEY = 'katip_gorunum';
  const CACHE_KEY = 'katip-gorunum';
  const DESIGNS = Object.freeze([
    Object.freeze({ id: 'sade', label: 'Sade' }),
    Object.freeze({ id: 'defter', label: 'Defter' })
  ]);
  const MODES = Object.freeze([
    Object.freeze({ id: 'system', label: 'Sistem' }),
    Object.freeze({ id: 'light', label: 'Açık' }),
    Object.freeze({ id: 'dark', label: 'Koyu' })
  ]);
  const DEFAULT = Object.freeze({ design: 'sade', mode: 'system' });

  /** A stored or typed choice made safe: unknown values fall back to the default. */
  function normalize(value) {
    const v = value && typeof value === 'object' ? value : {};
    return {
      design: DESIGNS.some((d) => d.id === v.design) ? v.design : DEFAULT.design,
      mode: MODES.some((m) => m.id === v.mode) ? v.mode : DEFAULT.mode
    };
  }

  /** Whether the page shows the dark colours for this choice and the system's preference. */
  function isDark(value, systemDark) {
    const v = normalize(value);
    return v.mode === 'dark' || (v.mode === 'system' && Boolean(systemDark));
  }

  /** Puts the choice on an element (the page's <html>): the design and the mode in effect. */
  function applyTo(el, value, systemDark) {
    if (!el || !el.setAttribute) return;
    const v = normalize(value);
    el.setAttribute('data-design', v.design);
    el.setAttribute('data-mode', isDark(v, systemDark) ? 'dark' : 'light');
  }

  function readCache() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(CACHE_KEY);
      return raw ? normalize(JSON.parse(raw)) : null;
    } catch (_) {
      return null;
    }
  }

  function writeCache(value) {
    try {
      if (root.localStorage) root.localStorage.setItem(CACHE_KEY, JSON.stringify(normalize(value)));
    } catch (_) { /* a page without localStorage keeps the stored value only */ }
  }

  /** Saves a new choice; every open page follows it. */
  async function save(value) {
    const v = normalize(value);
    writeCache(v);
    if (root.chrome && chrome.storage && chrome.storage.local) await chrome.storage.local.set({ [STORAGE_KEY]: v });
    return v;
  }

  /** The stored choice. */
  async function load() {
    if (!(root.chrome && chrome.storage && chrome.storage.local)) return readCache() || { ...DEFAULT };
    const got = await chrome.storage.local.get(STORAGE_KEY).catch(() => ({}));
    return normalize(got && got[STORAGE_KEY]);
  }

  /** In a page: apply at once from the cache, then from storage, and follow later changes. */
  function start(doc) {
    const el = doc && doc.documentElement;
    if (!el) return;
    const media = root.matchMedia ? root.matchMedia('(prefers-color-scheme: dark)') : null;
    const systemDark = () => Boolean(media && media.matches);
    let current = readCache() || { ...DEFAULT };
    const show = (v) => { current = normalize(v); applyTo(el, current, systemDark()); };
    show(current);
    if (media && media.addEventListener) media.addEventListener('change', () => show(current));
    load().then((v) => { show(v); writeCache(v); }).catch(() => {});
    if (root.chrome && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes[STORAGE_KEY]) return;
        const v = normalize(changes[STORAGE_KEY].newValue);
        show(v);
        writeCache(v);
      });
    }
  }

  const api = { STORAGE_KEY, CACHE_KEY, DESIGNS, MODES, DEFAULT, normalize, isDark, applyTo, save, load, start };
  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  ns.theme = api;

  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root.document) start(root.document);
})(typeof globalThis !== 'undefined' ? globalThis : self);
