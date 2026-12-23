/**
 * The record of downloaded cases, kept encrypted (shared/secure-store.js) in
 * chrome.storage.local under KEY. Pure functions; the service worker is its only writer.
 *
 * Per case (by its hash, the same as the download history's):
 *   title   the case's title as UYAP shows it ("2024/123 - … Mahkemesi - … Dosyası")
 *   folder  the case folder's name; root: the main folder above it ("UYAP_Evraklar")
 *   at      when the case was last downloaded or synced
 *   loc     where: { kind: 'folder', id, name, inCase } (a location record of the folder store and
 *           the chosen folder's name — Chrome does not give its full path —; inCase: that folder is
 *           the case folder itself) or { kind: 'downloads' }
 *   indexId the Chrome download id of dizin.html (Chrome's download folder only)
 *   query   the query the case was opened with (to open it again for a folder sync)
 *   esas    { yil, sira } of its esas no
 */
(function initDownloadedCases(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const KEY = 'katip_indirilen_davalar_v1';
  const MAX_CASES = 1000;
  const VERSION = 1;

  function empty() {
    return { v: VERSION, cases: {} };
  }

  function isValid(rec) {
    return Boolean(rec && typeof rec === 'object' && rec.v === VERSION && rec.cases && typeof rec.cases === 'object');
  }

  const str = (v, max = 400) => (typeof v === 'string' ? v.slice(0, max) : '');

  function cleanLoc(loc) {
    if (!loc || typeof loc !== 'object') return null;
    if (loc.kind === 'downloads') return { kind: 'downloads' };
    if (loc.kind === 'folder' && typeof loc.id === 'string' && loc.id) return { kind: 'folder', id: loc.id, name: str(loc.name, 260), inCase: loc.inCase === true };
    return null;
  }

  function cleanEsas(e) {
    if (!e || typeof e !== 'object') return null;
    const yil = String(e.yil || '').replace(/\D+/g, '');
    const sira = String(e.sira || '').replace(/\D+/g, '');
    return yil && sira ? { yil, sira } : null;
  }

  /** Puts a case in (or updates it); the oldest cases go past MAX_CASES. */
  function upsert(rec, entry, now = Date.now()) {
    const base = isValid(rec) ? rec : empty();
    if (!entry || typeof entry.h !== 'string' || !/^[0-9a-f]{16,128}$/i.test(entry.h)) return base;
    const prev = base.cases[entry.h] || {};
    const next = {
      title: str(entry.title) || prev.title || '',
      folder: str(entry.folder, 260) || prev.folder || '',
      root: entry.root !== undefined ? str(entry.root, 260) : (prev.root || ''),
      at: Number.isFinite(entry.at) ? entry.at : now,
      loc: cleanLoc(entry.loc) || prev.loc || null,
      indexId: Number.isInteger(entry.indexId) && entry.indexId > 0
        ? entry.indexId
        : (entry.loc && entry.loc.kind === 'folder' ? 0 : (prev.indexId || 0)),
      query: entry.query && typeof entry.query === 'object' ? entry.query : (prev.query || null),
      esas: cleanEsas(entry.esas) || prev.esas || null
    };
    const cases = { ...base.cases, [entry.h]: next };
    const keys = Object.keys(cases);
    if (keys.length > MAX_CASES) {
      keys.sort((a, b) => (cases[a].at || 0) - (cases[b].at || 0));
      for (const k of keys.slice(0, keys.length - MAX_CASES)) delete cases[k];
    }
    return { v: VERSION, cases };
  }

  function remove(rec, hs) {
    const base = isValid(rec) ? rec : empty();
    const out = new Set(Array.isArray(hs) ? hs : [hs]);
    const cases = {};
    for (const [h, c] of Object.entries(base.cases)) if (!out.has(h)) cases[h] = c;
    return { v: VERSION, cases };
  }

  /** The cases, last downloaded first: [{ h, ...entry }]. */
  function listOf(rec) {
    if (!isValid(rec)) return [];
    return Object.entries(rec.cases)
      .map(([h, c]) => ({ h, ...c }))
      .sort((a, b) => (b.at || 0) - (a.at || 0));
  }

  /** Location record ids the cases refer to. */
  function usedLocations(rec) {
    return listOf(rec).filter((c) => c.loc && c.loc.kind === 'folder').map((c) => c.loc.id);
  }

  /**
   * A relative path inside a case folder that a case index may ask to open: plain segments only
   * (no "..", ".", empty segments, drive letters, absolute paths or back slashes). Returns the
   * segments, or null when the path is not acceptable.
   */
  function safeRelativeSegments(path) {
    if (typeof path !== 'string' || !path || path.length > 1000) return null;
    let p = path;
    try {
      p = decodeURIComponent(path);
    } catch {
      return null;
    }
    if (/[\\:\0]/.test(p) || p.startsWith('/')) return null;
    const parts = p.split('/');
    if (parts.some((s) => !s || s === '.' || s === '..' || /[<>"|?*\x00-\x1f]/.test(s))) return null;
    return parts;
  }

  const exported = {
    KEY,
    MAX_CASES,
    empty,
    isValid,
    upsert,
    remove,
    listOf,
    usedLocations,
    safeRelativeSegments
  };

  ns.downloadedCases = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
