/**
 * The choice of Kâtip's additions to the portal's pages: “Portala Kâtip özelliklerini ekle” or
 * “Hiçbiri”, and a switch for each screen. Pure: used by the UYAP tab, the agreement page, the Ayarlar
 * page and the backup (tested in Node).
 *
 * “Hiçbiri” (the default) turns off only these additions; the cards Kâtip showed before 2.0 (progress,
 * the watch question, the page refresh notice, the hiding questions) stay. The question is asked with
 * the agreement (first install, and the new consent of 2.0 after an update), with neither choice made.
 */
(function initKatipPortalAdditions(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const KEY = 'katip_portal_eklemeleri_v1';
  const MODES = Object.freeze({ NONE: 'none', ADD: 'add' });

  /* The screens additions may be made on, in the order they are shown on the Ayarlar page. */
  const SCREENS = Object.freeze([
    Object.freeze({ id: 'home', label: 'Ana sayfa', desc: 'Girişten sonraki ana sayfada Kâtip şeridi: süresi dolan takipler, yeni evrakı olan davalar, zamanı gelen hatırlatmalar ve kısayollar.' }),
    Object.freeze({ id: 'menu', label: 'Sol menü', desc: 'Portalın menüsünün altında ayrı bir Kâtip kutusu (menüye satır eklenmez).' }),
    Object.freeze({ id: 'query', label: 'Dosya Sorgulama ve Danıştay Dosya Sorgulama', desc: 'Sorgu düğmesinin yanında bütün davaları indirme ve dava listesini takip etme.' }),
    Object.freeze({ id: 'list', label: 'Dava listesi', desc: 'Satırlarda durum işaretleri ve Kâtip menüsü; seçim kutuları ve seçilenler için düğmeler.' }),
    Object.freeze({ id: 'caseWindow', label: 'Dava dosyası penceresi', desc: 'Kâtip araç şeridi; Notlar ve Hatırlatıcılar sekmeleri.' }),
    Object.freeze({ id: 'evrak', label: 'Evrak sekmesi', desc: 'Evrakların yanında seçim kutuları ve durum işaretleri; seçilenleri indirme.' }),
    Object.freeze({ id: 'hearing', label: 'Duruşma Sorgulama', desc: 'Bütün duruşmaları Kâtip ile sorgulama; satırlarda takvime ekleme ve hatırlatıcı.' }),
    Object.freeze({ id: 'hiding', label: 'Dosya Gizleme ve Dosya Gizliliği Kaldırma', desc: 'Birden çok dava dosyasını tek onayla gizleme ya da gizliliğini kaldırma.' })
  ]);
  const SCREEN_IDS = Object.freeze(SCREENS.map((s) => s.id));

  // The pages no addition is ever made on, whatever the choice, are named on the Ayarlar page and in
  // the agreement (3.2); additions are made only on the screens above.

  const TEXTS = Object.freeze({
    QUESTION: 'UYAP Vatandaş Portal’da Kâtip',
    ADD: 'Portala Kâtip özelliklerini ekle',
    ADD_HINT: 'Portalın sayfalarına Kâtip düğmeleri, işaretleri ve sekmeleri eklenir. Portalın hiçbir öğesi gizlenmez, taşınmaz ya da değiştirilmez; eklenen her öğe Kâtip işaretiyle ayrılır.',
    NONE: 'Hiçbiri',
    NONE_HINT: 'Portalın sayfalarına Kâtip öğesi eklenmez. Kâtip’in ilerleme kartı ve soru kartları yine gösterilir.',
    LATER: 'Bu seçim daha sonra Ayarlar › Portal bölümünden değiştirilebilir.',
    MARK: 'Kâtip eklentisi ekledi; portalın kendi özelliği değildir.'
  });

  const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

  /**
   * { mode, screens: { id: boolean }, asked, at } made safe. Without a choice the mode is “none” and
   * every screen switch is on (they matter once the mode is “add”).
   */
  function normalize(value) {
    const v = isObj(value) ? value : {};
    const screens = {};
    const given = isObj(v.screens) ? v.screens : {};
    for (const id of SCREEN_IDS) screens[id] = given[id] !== false;
    return {
      mode: v.mode === MODES.ADD ? MODES.ADD : MODES.NONE,
      screens,
      asked: v.asked === true,
      at: Number.isFinite(v.at) && v.at > 0 ? v.at : 0
    };
  }

  /** The choice made on the agreement page or on the Ayarlar page. */
  function choose(value, mode, now = Date.now()) {
    const cur = normalize(value);
    if (mode !== MODES.ADD && mode !== MODES.NONE) throw new Error('Geçersiz seçim.');
    return { ...cur, mode, asked: true, at: now };
  }

  /** One screen turned on or off. */
  function setScreen(value, id, on, now = Date.now()) {
    if (!SCREEN_IDS.includes(id)) throw new Error('Bilinmeyen ekran.');
    const cur = normalize(value);
    return { ...cur, screens: { ...cur.screens, [id]: Boolean(on) }, at: now };
  }

  /** Whether additions are made on a screen. */
  function isOn(value, id) {
    const v = normalize(value);
    return v.mode === MODES.ADD && v.screens[id] === true;
  }

  /** Whether any addition is made at all. */
  function anyOn(value) {
    return SCREEN_IDS.some((id) => isOn(value, id));
  }

  const api = { KEY, MODES, SCREENS, SCREEN_IDS, TEXTS, normalize, choose, setScreen, isOn, anyOn };
  ns.portalAdditions = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
