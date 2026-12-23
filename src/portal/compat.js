/**
 * Tells which part of which screen of the portal is not as expected (definitions.js, SCREENS).
 *
 * The modules of the screens report a part they could not find (report); the parts of the screens on
 * view can be looked at together when something went wrong or before a run starts (check). What is
 * told holds only the names of the screen and the part and what was looked for: never the case, a
 * document or anything else read from the page.
 */
(function initPortalCompat(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { SCREENS } = portal.definitions || require('./definitions.js');
  const { normTr, isElementVisible } = portal.dom || require('./dom.js');
  const { isPortalBusy } = portal.loading || require('./loading.js');
  const { findCaseContainer } = portal.caseWindow || require('./case-window.js');

  let listener = null;

  /** fn({ screen, part, looked }) is called for every part reported as not found. */
  function onMismatch(fn) {
    listener = fn;
  }

  function entryOf(screen, part) {
    const s = SCREENS[screen];
    const p = s.parts[part];
    const looked = p.any || (p.columns ? [`${p.table}: ${p.columns.map((set) => set.join(' + ')).join(' ya da ')}`] : []);
    return { screen: s.name, part: p.name, looked: looked.slice(0, 4) };
  }

  function report(screen, part) {
    const entry = entryOf(screen, part);
    if (listener) listener(entry);
    return entry;
  }

  function partFound(part, scope) {
    if (part.any) return part.any.some((sel) => Boolean(scope.querySelector(sel)));
    if (part.columns) {
      const table = scope.querySelector(part.table);
      const heads = table ? Array.from(table.querySelectorAll(part.headers)).map((th) => normTr(th.textContent)) : [];
      return part.columns.some((set) => set.every((name) => heads.includes(name)));
    }
    return true;
  }

  /**
   * Keys of the screens on view. A screen may also need one of some elements (withAny) or one of its
   * page titles (titles: { sel, any }) — other pages of the portal reuse its marks. A screen is not on
   * view under the title of another page known to reuse its marks (notTitles: { sel, any }); its own
   * title is not required there, so that a renamed page still tells what it lacks.
   */
  function shownScreens(doc = document) {
    return Object.keys(SCREENS).filter((key) => {
      const s = SCREENS[key];
      if ((s.notWith || []).some((sel) => doc.querySelector(sel))) return false;
      if (s.withAny && !s.withAny.some((sel) => doc.querySelector(sel))) return false;
      if (s.titles && !Array.from(doc.querySelectorAll(s.titles.sel)).some((el) => s.titles.any.includes(normTr(el.textContent).trim()))) return false;
      if (s.notTitles && Array.from(doc.querySelectorAll(s.notTitles.sel)).some((el) => s.notTitles.any.some((t) => normTr(t) === normTr(el.textContent)))) return false;
      return s.shownBy.some((sel) => Array.from(doc.querySelectorAll(sel)).some((el) => !s.visible || isElementVisible(el)));
    });
  }

  /** Keys of the parts a screen does not hold (those looked at on demand are left out). */
  function missingParts(screen, doc = document) {
    const s = SCREENS[screen];
    const scope = (s.inCase && findCaseContainer(doc)) || doc;
    return Object.keys(s.parts).filter((key) => !s.parts[key].onDemand && !partFound(s.parts[key], scope));
  }

  /** What the screens on view do not hold; nothing is told while the page is loading. */
  function check(doc = document) {
    if (isPortalBusy(doc)) return [];
    return shownScreens(doc).flatMap((screen) => missingParts(screen, doc).map((part) => entryOf(screen, part)));
  }

  /** The line written to the log. */
  function mismatchText({ screen, part, looked }) {
    return `UYAP sayfası beklenen yapıda değil: “${screen}” ekranında ${part} bulunamadı${looked && looked.length ? ` (aranan: ${looked.join(', ')})` : ''}. ` +
      'Portal değişmiş olabilir; bu satır kişisel bilgi içermez, hata bildirimine eklenebilir.';
  }

  const exported = {
    onMismatch,
    report,
    shownScreens,
    missingParts,
    check,
    mismatchText
  };

  portal.compat = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
