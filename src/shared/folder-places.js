/**
 * The places Kâtip writes to, taken together (the folders themselves: shared/folder-store.js): the
 * download location and, when they are used, the folders of the automatic backup, of the activity
 * log's copy and of the reminders' separate log.
 *
 * Chrome drops the permission of every folder when it is closed. From Chrome 122 on its question
 * covers all the folders kept here at once, and “Her ziyarette izin ver” ends the asking; before that
 * each folder is asked about at every start. The question is opened only with the user's click: closed
 * a few times, Chrome stops offering the lasting choice.
 *
 * The three other places can be kept inside the download location (“_katip”), so that one folder and
 * one permission are enough: a folder inside another one has the permission of that one.
 */
(function initFolderPlaces(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  /** The folder inside the download location; never taken for a case folder (folder-sync.js inKatipFolder). */
  const KATIP_FOLDER = '_katip';
  const PERSISTENT_FROM = 122;

  // The activity log itself may be off while its copy's box is still ticked
  const LOG_STATE = 'katip_etkinlik_v1';

  // inner: the folder's name inside _katip; used: whether Kâtip writes there now (what is stored under `pref`)
  const PLACES = Object.freeze([
    { key: 'root', name: 'İndirme yeri' },
    { key: 'yedek', name: 'Otomatik yedek', inner: 'yedek', pref: 'katip_otomatik_yedek_v1', used: (p) => p.on === true && p.place !== 'downloads', page: 'src/backup/backup.html#otomatik' },
    { key: 'etkinlik-kaydi', name: 'Etkinlik kaydı', inner: 'etkinlik-kaydi', pref: 'katip_etkinlik_klasor_v1', used: (p, got) => p.on === true && Boolean(got[LOG_STATE]) && got[LOG_STATE].on === true, page: 'src/settings/settings.html#gelismis' },
    { key: 'hatirlatici-kaydi', name: 'Hatırlatıcı kaydı', inner: 'hatirlatici-kaydi', pref: 'katip_hatirlatici_tercihleri_v1', used: (p) => p.logFile === true, page: 'src/reminders/reminders.html#ayarlar' }
  ]);

  /** Whether this Chrome offers “Her ziyarette izin ver”. */
  function persistentOffered(ua = (root.navigator && root.navigator.userAgent) || '') {
    const m = String(ua).match(/Chrome\/(\d+)/);
    return !m || Number(m[1]) >= PERSISTENT_FROM;
  }

  const store = () => ns.folderStore;
  const permissionOf = (handle, request = false) => store().folderPermission(handle, request).catch(() => 'denied');

  /** The folder as it is named on the pages (Chrome tells no full path). */
  function labelOf(rec) {
    if (!rec || !rec.handle) return '';
    return rec.within ? `${rec.within} › ${KATIP_FOLDER} › ${rec.handle.name}` : rec.handle.name;
  }

  /**
   * Every place: [{ key, name, page, label, handle, used, state, moved }].
   * state: 'none' (no folder chosen) | 'granted' | 'prompt' | 'denied'; moved: kept inside a folder that is
   * not the download location any more (nothing is moved when another location is chosen).
   */
  async function list() {
    const prefs = await chrome.storage.local.get([...PLACES.map((p) => p.pref).filter(Boolean), LOG_STATE]).catch(() => ({})) || {};
    const recs = await Promise.all(PLACES.map((p) => store().loadFolderRecord(p.key).catch(() => null)));
    const top = recs[0] && recs[0].handle ? recs[0].handle : null;
    return Promise.all(PLACES.map(async (p, i) => {
      const rec = recs[i];
      const handle = rec && rec.handle ? rec.handle : null;
      let moved = false;
      if (handle && rec.within) {
        const path = top ? await top.resolve(handle).catch(() => undefined) : null;
        moved = path === null;
      }
      return {
        key: p.key,
        name: p.name,
        page: p.page || '',
        label: labelOf(rec),
        handle,
        used: Boolean(handle) && (!p.used || p.used(prefs[p.pref] || {}, prefs)),
        state: handle ? await permissionOf(handle) : 'none',
        moved
      };
    }));
  }

  /** The places Kâtip writes to now whose permission is gone. */
  const missingOf = (places) => places.filter((p) => p.used && p.state !== 'granted');

  /** Tells the background that a permission was given: what waited for it is written, open pages look again. */
  const announce = () => chrome.runtime.sendMessage({ type: ns.MSG.FOLDERS_RENEWED }).catch(() => null);

  /**
   * Asks for every permission that is gone (only in answer to a click). The first answer may give all of
   * them, so each folder is looked at again before it is asked about. A question that was closed ends the
   * asking; a folder Chrome refuses without a question is passed over.
   * @returns {Promise<{ places: object[], missing: object[], given: boolean }>}
   */
  async function renewAll() {
    let given = false;
    for (const p of missingOf(await list())) {
      const before = await permissionOf(p.handle);
      // Throws once the click no longer counts (after a question on an older Chrome): the next click goes on
      const after = before === 'granted' ? before : await store().folderPermission(p.handle, true).catch(() => '');
      if (after === 'granted') given = true;
      else if (before !== 'denied') break;
    }
    if (given) await announce();
    const places = await list();
    return { places, missing: missingOf(places), given };
  }

  /** What renewAll came to, in a sentence. */
  function renewedText(res) {
    if (!res.missing.length) return 'Klasör izinleri yenilendi.';
    const names = res.missing.map((p) => p.name).join(', ');
    // Refused for good: pressing again opens no question
    const refused = res.missing.every((p) => p.state === 'denied');
    const next = refused ? 'İzin, Chrome’un site ayarlarından açılmalı ya da klasör yeniden seçilmelidir.' : 'Düğmeye yeniden basılmalıdır.';
    return res.given ? `İznin bir bölümü yenilendi. Kalan: ${names}. ${next}` : `İzin verilmedi: ${names}.${refused ? ` ${next}` : ''}`;
  }

  /** Whether a folder is chosen as the download location (else nothing can be kept inside it). */
  async function hasLocation() {
    const rec = await store().loadFolderRecord('root').catch(() => null);
    return Boolean(rec && rec.handle);
  }

  async function isEmpty(dir) {
    for await (const name of dir.keys()) if (name) return false;
    return true;
  }

  /**
   * Keeps a place inside the download location, in its own folder under _katip (asked with a click). No
   * file is moved from the folder used before.
   * @returns {Promise<{ handle: FileSystemDirectoryHandle, same: boolean }>} same: it was kept there already, with
   *   what was written
   */
  async function keepInLocation(key) {
    const place = PLACES.find((p) => p.key === key && p.inner);
    if (!place) throw new Error('Geçersiz klasör.');
    const rec = await store().loadFolderRecord('root').catch(() => null);
    if (!rec || !rec.handle) throw new Error('Önce İndirme yeri sayfasında bir klasör seçilmelidir.');
    if (await permissionOf(rec.handle, true) !== 'granted') throw new Error('İndirme yerine yazma izni verilmedi.');
    const top = await rec.handle.getDirectoryHandle(KATIP_FOLDER, { create: true });
    const handle = await top.getDirectoryHandle(place.inner, { create: true });
    if (await permissionOf(handle, true) !== 'granted') throw new Error('İndirme yerinin içindeki klasöre yazma izni verilmedi.');
    const old = await store().loadFolderRecord(key).catch(() => null);
    // An empty one was made anew (deleted meanwhile), or nothing was written there yet: not “kept already”
    const same = Boolean(old && old.handle && await old.handle.isSameEntry(handle).catch(() => false)) && !(await isEmpty(handle));
    await store().saveFolderRecord(key, { handle, within: rec.handle.name });
    return { handle, same };
  }

  /** The texts written for the Chrome in use: [data-izin="yeni"] from 122 on, [data-izin="eski"] before it. */
  function fitTexts(doc, offered = persistentOffered()) {
    for (const el of doc.querySelectorAll('[data-izin]')) el.hidden = (el.dataset.izin === 'yeni') !== offered;
  }

  /** The buttons “İndirme yerinin içinde tut” work only with a chosen folder; the note beside them tells why. */
  async function fitKeepButton(btn, note) {
    const has = await hasLocation();
    btn.disabled = !has;
    if (note) note.hidden = has;
  }

  const exported = { KATIP_FOLDER, PLACES, persistentOffered, labelOf, list, missingOf, announce, renewAll, renewedText, hasLocation, keepInLocation, fitTexts, fitKeepButton };
  ns.folderPlaces = exported;
  if (root.document) fitTexts(root.document);
  if (typeof module === 'object' && module.exports) module.exports = exported;
})(typeof globalThis !== 'undefined' ? globalThis : self);
