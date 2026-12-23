/**
 * The left menu and the query forms (Dosya Sorgulama, Danıştay Dosya Sorgulama): which form is
 * shown and the query the user made with it.
 */
(function initPortalQuery(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});
  const { MENU, QUERY, HIDING } = portal.definitions || require('./definitions.js');
  const { isElementVisible, normTr } = portal.dom || require('./dom.js');

  const BUTTON_IDS = Object.freeze([...QUERY.DOSYA_BUTTON_IDS, QUERY.DANISTAY_BUTTON_ID]);

  function menuOf(buttonId) {
    return buttonId === QUERY.DANISTAY_BUTTON_ID ? 'danistay' : 'dosya';
  }

  /** The page shown is Dosya Gizleme: the form of Dosya Sorgulama under its own title. */
  function isHidePage(doc) {
    if (!doc.getElementById(QUERY.DOSYA_MARK_ID)) return false;
    return Array.from(doc.querySelectorAll(HIDING.PAGE_TITLE)).some((el) => normTr(el.textContent).trim() === HIDING.HIDE_PAGE_TITLE);
  }

  /** The page shown is Dosya Gizliliği Kaldırma (the list of hidden cases). */
  function isHiddenListPage(doc) {
    return Boolean(doc.getElementById(HIDING.HIDDEN_BUTTON_ID));
  }

  /**
   * The page shown is Dosya Sorgulama (not Duruşma Sorgulama, which shares its element ids, nor
   * Dosya Gizleme, which has the same form under other button ids).
   */
  function isDosyaQueryPage(doc) {
    return Boolean(doc.getElementById(QUERY.DOSYA_MARK_ID)) && !isHidePage(doc);
  }

  function isDanistayQueryPage(doc = document) {
    return Boolean(doc.getElementById(QUERY.DANISTAY_MARK_ID));
  }

  /**
   * The query as the user made it: the button pressed and the values of the form fields. Only
   * field values of the query forms are read (court and year/number of a query by esas no).
   */
  function readQueryForm(doc, buttonId) {
    if (!BUTTON_IDS.includes(buttonId)) return null;
    if (menuOf(buttonId) === 'dosya' && !isDosyaQueryPage(doc)) return null;
    const fields = {};
    for (const id of QUERY.FIELD_IDS) {
      const el = doc.getElementById(id);
      if (el && typeof el.value === 'string') fields[id] = el.value;
    }
    const radios = {};
    for (const name of QUERY.RADIO_NAMES) {
      const checked = doc.querySelector(`input[type="radio"][name="${name}"]:checked`);
      if (checked) radios[name] = String(checked.value);
    }
    return { button: buttonId, menu: menuOf(buttonId), fields, radios };
  }

  /** The query form shown now (used when the user's own query was not seen), else null. */
  function readVisibleQueryForm(doc = document) {
    const dan = doc.getElementById(QUERY.DANISTAY_BUTTON_ID);
    if (dan && isElementVisible(dan)) return readQueryForm(doc, QUERY.DANISTAY_BUTTON_ID);
    const genel = doc.getElementById(QUERY.GENERAL_BUTTON_ID);
    if (genel && isDosyaQueryPage(doc)) return readQueryForm(doc, QUERY.GENERAL_BUTTON_ID);
    return null;
  }

  /** The yargı türleri the Dosya Sorgulama form offers now (option values), or [] when it is not shown. */
  function typeOptions(doc = document) {
    const sel = isDosyaQueryPage(doc) ? doc.getElementById(QUERY.DOSYA_MARK_ID) : null;
    if (!sel || !sel.options) return [];
    return [...new Set(Array.from(sel.options).map((o) => String(o.value)).filter((v) => /^\d{1,4}$/.test(v)))];
  }

  /** The general query of one yargı türü, every court (the list of cases). */
  function generalQuery(typeKey) {
    const F = QUERY.ESAS_FIELDS;
    return { button: QUERY.GENERAL_BUTTON_ID, menu: 'dosya', fields: { [F.TYPE]: String(typeKey), [F.UNIT]: '', [F.COURT]: '' }, radios: {} };
  }

  /**
   * The Danıştay daireleri the form offers now (option values; the portal lists only those holding a
   * case of the user, with no “Tümü”), or [] when the form is not shown. null while the list of
   * daireler has not come yet (the page asks for it when the form opens).
   */
  function danistayUnits(doc = document) {
    const sel = doc.getElementById(QUERY.DANISTAY_MARK_ID);
    if (!sel || !sel.options) return [];
    const opts = Array.from(sel.options);
    if (!opts.length) return null;
    return [...new Set(opts.map((o) => String(o.value)).filter((v) => /^\d{1,12}$/.test(v)))];
  }

  /** The query of one Danıştay dairesi (the list of cases). */
  function danistayQuery(unit) {
    return { button: QUERY.DANISTAY_BUTTON_ID, menu: 'danistay', fields: { [QUERY.DANISTAY_MARK_ID]: String(unit || '') }, radios: {} };
  }

  const MENUS = ['dosya', 'danistay', 'gizleme', 'gizli'];

  /** Whether a saved query has the shape readQueryForm gives (it comes back from storage). */
  function isValidQuery(q) {
    return Boolean(q) && BUTTON_IDS.includes(q.button) && isRunnableQuery(q);
  }

  /** Whether a query may be put into the portal's form and sent: known fields and one of the known buttons (the hiding pages' too). */
  function isRunnableQuery(q) {
    if (!q || typeof q !== 'object' || ![...BUTTON_IDS, HIDING.ESAS_BUTTON_ID, HIDING.HIDDEN_BUTTON_ID].includes(q.button)) return false;
    if (q.menu !== undefined && !MENUS.includes(q.menu)) return false;
    if (!q.fields || typeof q.fields !== 'object') return false;
    return Object.keys(q.fields).every((k) => QUERY.FIELD_IDS.includes(k) && typeof q.fields[k] === 'string') &&
      Object.keys(q.radios || {}).every((k) => QUERY.RADIO_NAMES.includes(k) && typeof q.radios[k] === 'string');
  }

  /** The query of a click on a query button, else null. */
  function queryOfClick(event, doc = document) {
    const target = event && event.target && typeof event.target.closest === 'function' ? event.target : null;
    const btn = target ? target.closest(BUTTON_IDS.map((id) => `#${id}`).join(',')) : null;
    return btn ? readQueryForm(doc, btn.id) : null;
  }

  /** Calls fn with every query the user makes from now on. */
  function watchQueries(fn, doc = document) {
    doc.addEventListener('click', (e) => {
      const query = queryOfClick(e, doc);
      if (query) fn(query);
    }, true);
  }

  function visibleId(doc, id) {
    const el = doc.getElementById(id);
    return Boolean(el && isElementVisible(el));
  }

  function queryFormShown(doc, menu) {
    if (menu === 'danistay') return visibleId(doc, QUERY.DANISTAY_BUTTON_ID);
    // Dosya Gizleme: its query by esas no is on a tab that may be closed (the button is pressed in the page)
    if (menu === 'gizleme') return isHidePage(doc) && Boolean(doc.getElementById(HIDING.ESAS_BUTTON_ID));
    if (menu === 'gizli') return isHiddenListPage(doc);
    // The button of the open query tab (genel, esas no, açılış or kapanış tarihi).
    return isDosyaQueryPage(doc) && QUERY.DOSYA_BUTTON_IDS.some((id) => visibleId(doc, id));
  }

  function menuLinkId(menu) {
    if (menu === 'gizleme') return MENU.HIDING_LINK_IDS.HIDE;
    if (menu === 'gizli') return MENU.HIDING_LINK_IDS.HIDDEN;
    return menu === 'danistay' ? MENU.LINK_IDS.DANISTAY : MENU.LINK_IDS.DOSYA;
  }

  const parentLinkId = (menu) => (menu === 'gizleme' || menu === 'gizli' ? MENU.HIDING_LINK_IDS.PARENT : MENU.LINK_IDS.PARENT);

  function isMenuShown(doc = document) {
    return Boolean(doc.getElementById(MENU.ROOT_ID));
  }

  function isMenuLinkVisible(doc, menu) {
    return isElementVisible(doc.getElementById(menuLinkId(menu)));
  }

  /** Menu link to open for the target query page; the parent first when the link is hidden. */
  function menuLinkFor(doc, menu) {
    const target = doc.getElementById(menuLinkId(menu));
    if (!target) return { link: null, isParent: false };
    if (isElementVisible(target)) return { link: target, isParent: false };
    const parent = doc.getElementById(parentLinkId(menu));
    if (parent && isElementVisible(parent)) return { link: parent, isParent: true };
    return { link: target, isParent: false };
  }

  /**
   * Queries by esas no for a case its own query no longer lists (it was closed, or the list stopped
   * at its 1.000 records): the yargı türü and court of that query, the case's year and number; first
   * with the same open/closed choice, then with the other. Only Dosya Sorgulama has them.
   * @param {object} query  the case's query (readQueryForm)
   * @param {{ yil, sira }} esas
   */
  function esasNoQueries(query, esas) {
    if (!isValidQuery(query) || query.menu !== 'dosya' || !esas) return [];
    const F = QUERY.ESAS_FIELDS;
    const S = QUERY.STATUS_RADIO;
    const type = String(query.fields[F.TYPE] || '');
    if (!type || !/^\d{4}$/.test(String(esas.yil || '')) || !/^\d+$/.test(String(esas.sira || ''))) return [];
    const fields = {
      [F.TYPE]: type,
      [F.UNIT]: String(query.fields[F.UNIT] || ''),
      [F.COURT]: String(query.fields[F.COURT] || ''),
      [F.YEAR]: String(esas.yil),
      [F.NUMBER]: String(esas.sira)
    };
    const first = (query.radios || {})[S.NAME] === S.CLOSED ? S.CLOSED : S.OPEN;
    return [first, first === S.OPEN ? S.CLOSED : S.OPEN].map((v) => ({ button: QUERY.ESAS_BUTTON_ID, menu: 'dosya', fields: { ...fields }, radios: { [S.NAME]: v } }));
  }

  /**
   * The queries of Dosya Gizleme that list one case: its yargı türü, year and number, every court;
   * open, then closed (the form's choice, when it shows one).
   */
  function hideQueries(typeKey, esas) {
    const F = QUERY.ESAS_FIELDS;
    const S = QUERY.STATUS_RADIO;
    if (!/^\d{1,4}$/.test(String(typeKey || '')) || !esas || !/^\d{4}$/.test(String(esas.yil || '')) || !/^\d+$/.test(String(esas.sira || ''))) return [];
    const fields = { [F.TYPE]: String(typeKey), [F.UNIT]: '', [F.COURT]: '', [F.YEAR]: String(esas.yil), [F.NUMBER]: String(esas.sira) };
    return [S.OPEN, S.CLOSED].map((v) => ({ button: HIDING.ESAS_BUTTON_ID, menu: 'gizleme', fields: { ...fields }, radios: { [S.NAME]: v } }));
  }

  /** The way to Dosya Gizliliği Kaldırma (no query is sent there; the page lists the hidden cases). */
  function hiddenListQuery() {
    return { button: HIDING.HIDDEN_BUTTON_ID, menu: 'gizli', fields: {}, radios: {} };
  }

  const exported = {
    BUTTON_IDS,
    hideQueries,
    hiddenListQuery,
    isHidePage,
    isHiddenListPage,
    esasNoQueries,
    typeOptions,
    generalQuery,
    danistayUnits,
    danistayQuery,
    isDosyaQueryPage,
    isDanistayQueryPage,
    readQueryForm,
    readVisibleQueryForm,
    isValidQuery,
    isRunnableQuery,
    queryOfClick,
    watchQueries,
    queryFormShown,
    isMenuShown,
    isMenuLinkVisible,
    menuLinkFor
  };

  portal.query = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
