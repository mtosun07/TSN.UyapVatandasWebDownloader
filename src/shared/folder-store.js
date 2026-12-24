/**
 * Folders chosen by the user for direct writing (File System Access API).
 *
 * Chrome lets extensions save downloads only inside Chrome's own download folder. When the user
 * chooses another folder, documents are written there by the extension itself. The folder handle
 * is kept in IndexedDB of the extension origin (shared by the popup, the folder page, the sync page
 * and the writer document); no path or file content leaves the computer.
 *
 * Keys:
 *   root  the download location chosen in the settings (remembered)
 *   sync:…  a folder chosen on the folder-sync page (used for "download missing" runs), each under a key of
 *         its own (saveSyncFolder); 'sync': the one record of the earlier versions
 *   zip   the case folder handed from the folder-sync page to the ZIP page
 *         (record: { handle, caseFolderName }; removed once the ZIP page has taken it)
 *   merge the case folder handed from the folder-sync page to the merge page (same record; the
 *         rest of the job is asked from the folder-sync page, it is not stored)
 */
(function initFolderStore(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const DB_NAME = 'katip';
  // Version 2: the store of personal records (notes; later reminders and their log).
  // Version 3: the store of the activity log (records only added; shared/activity-log.js).
  const DB_VERSION = 3;
  const STORE = 'klasorler';
  const PERSONAL_STORE = 'kisisel';
  const ACTIVITY_STORE = 'etkinlik';
  // REMINDER_LOG: the folder of the separate log of the reminders, chosen by the user
  // BACKUP: the folder of the automatic backup, chosen by the user
  // ACTIVITY: the folder the activity log is also written to, chosen by the user
  const FOLDER_KEYS = Object.freeze({ ROOT: 'root', SYNC: 'sync', ZIP: 'zip', MERGE: 'merge', REMINDER_LOG: 'hatirlatici-kaydi', BACKUP: 'yedek', ACTIVITY: 'etkinlik-kaydi' });
  const WRITER_TARGET = 'katip-writer';

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        // Only new stores are made: the records already kept are not touched.
        for (const name of [STORE, PERSONAL_STORE, ACTIVITY_STORE]) {
          if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
        }
      };
      req.onsuccess = () => {
        // A page opening a newer version closes this connection instead of waiting for it.
        req.result.onversionchange = () => req.result.close();
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function run(mode, fn, storeName = STORE) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const req = fn(tx.objectStore(storeName));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error));
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  /** record: { handle: FileSystemDirectoryHandle, stripCaseFolder?: boolean } */
  function saveFolderRecord(key, record) {
    return run('readwrite', (s) => s.put({ ...record, savedAt: Date.now() }, key));
  }

  function loadFolderRecord(key) {
    return run('readonly', (s) => s.get(key)).then((r) => r || null);
  }

  // Folders chosen on the sync page: a key of its own for each choice, which tells nothing of the case
  const SYNC_PREFIX = `${FOLDER_KEYS.SYNC}:`;
  const MAX_SYNC_FOLDERS = 60;

  /** The key the very same folder has already: what waits there for its merged PDF is found again, too. */
  async function syncKeyOf({ handle, stripCaseFolder }) {
    for (const { key, value } of await syncFolders().catch(() => [])) {
      if (Boolean(value.stripCaseFolder) !== Boolean(stripCaseFolder) || !value.handle) continue;
      if (await value.handle.isSameEntry(handle).catch(() => false)) return key;
    }
    return '';
  }

  /** Keeps a folder chosen on the sync page under its key; returns the key. */
  async function saveSyncFolder(record) {
    const own = await syncKeyOf(record) || `${SYNC_PREFIX}${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
    await saveFolderRecord(own, record);
    for (const old of (await syncFolders().catch(() => [])).slice(MAX_SYNC_FOLDERS)) await clearFolderRecord(old.key).catch(() => {});
    return own;
  }

  /** The folders chosen on the sync page, the last one first: [{ key, value }]. */
  async function syncFolders() {
    return (await idbEntries(SYNC_PREFIX)).sort((a, b) => (b.value.savedAt || 0) - (a.value.savedAt || 0));
  }

  /**
   * Where originals that waited for a merged PDF are written: the folder they were downloaded for; when
   * the record of one chosen on the sync page is gone (all data was reset), the download location, in
   * their case's own folder.
   */
  async function heldFolderRecord(key) {
    const rec = await loadFolderRecord(key);
    if ((rec && rec.handle) || !root.UyapDownloader.isSyncFolderKey(key)) return rec;
    const top = await loadFolderRecord(FOLDER_KEYS.ROOT);
    return top && top.handle ? { handle: top.handle, stripCaseFolder: false } : null;
  }

  function clearFolderRecord(key) {
    return run('readwrite', (s) => s.delete(key));
  }

  /** Returns 'granted' | 'prompt' | 'denied'. requestPermission needs a user gesture. */
  async function folderPermission(handle, request = false) {
    if (!handle || typeof handle.queryPermission !== 'function') return 'denied';
    let state = await handle.queryPermission({ mode: 'readwrite' });
    if (state !== 'granted' && request) {
      state = await handle.requestPermission({ mode: 'readwrite' });
    }
    return state;
  }

  /*
   * Other records of the same store: the device key of the encrypted records ('cihaz-anahtari', a
   * CryptoKey that cannot be exported) and the download locations cases were written to
   * ('yer:<id>': { handle, name, savedAt }). One location is kept per chosen folder, not per case:
   * the folder's path, which Chrome keeps with the handle in its own form, is then the only
   * readable trace of a location (as with the remembered download location itself).
   */
  const LOCATION_PREFIX = 'yer:';

  function idbGet(key) {
    return run('readonly', (s) => s.get(key)).then((r) => (r === undefined ? null : r));
  }

  function idbPut(key, value) {
    return run('readwrite', (s) => s.put(value, key));
  }

  function idbDelete(key) {
    return run('readwrite', (s) => s.delete(key));
  }

  /** Stores value under key unless a record is there already; returns the record kept. */
  async function idbAddIfAbsent(key, value) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        let kept = value;
        const req = store.get(key);
        req.onsuccess = () => {
          if (req.result !== undefined) kept = req.result;
          else store.add(value, key);
        };
        tx.oncomplete = () => resolve(kept);
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error));
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  /** Records whose key starts with prefix: [{ key, value }]. */
  async function idbEntries(prefix) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const store = tx.objectStore(STORE);
        const keysReq = store.getAllKeys();
        const valsReq = store.getAll();
        tx.oncomplete = () => {
          const out = [];
          keysReq.result.forEach((k, i) => {
            if (typeof k === 'string' && k.startsWith(prefix)) out.push({ key: k, value: valsReq.result[i] });
          });
          resolve(out);
        };
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error));
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  /**
   * The location record of a chosen folder (the same folder chosen again gets the same record).
   * @returns {Promise<{ id: string, name: string }|null>}
   */
  async function rememberLocation(handle) {
    if (!handle || typeof handle.isSameEntry !== 'function') return null;
    for (const { key, value } of await idbEntries(LOCATION_PREFIX)) {
      try {
        if (value && value.handle && await value.handle.isSameEntry(handle)) return { id: key, name: value.name || handle.name || '' };
      } catch {
        // A handle that cannot be compared is passed over
      }
    }
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
    const id = `${LOCATION_PREFIX}${rand}`;
    await idbPut(id, { handle, name: handle.name || '', savedAt: Date.now() });
    return { id, name: handle.name || '' };
  }

  /** { handle, name } of a location record, or null. */
  async function loadLocation(id) {
    if (typeof id !== 'string' || !id.startsWith(LOCATION_PREFIX)) return null;
    const rec = await idbGet(id);
    return rec && rec.handle ? rec : null;
  }

  /** Removes the location records no case refers to any more. */
  async function pruneLocations(usedIds) {
    const used = new Set(usedIds || []);
    for (const { key } of await idbEntries(LOCATION_PREFIX)) {
      if (!used.has(key)) await idbDelete(key).catch(() => {});
    }
  }

  /*
   * Personal records, sealed by the service worker; nothing in this store is read or written by the
   * other pages: a record per note, reminder and line of the reminders' log (shared/notes.js,
   * shared/reminders.js), the log of the works (shared/session-log.js), the comparison lists
   * (shared/known-docs.js) and the last readings ('son:…': the hearings, the rows of the list of cases).
   */
  function personalGet(key) {
    return run('readonly', (s) => s.get(key), PERSONAL_STORE).then((r) => (r === undefined ? null : r));
  }

  function personalPut(key, value) {
    return run('readwrite', (s) => s.put(value, key), PERSONAL_STORE);
  }

  function personalDelete(key) {
    return run('readwrite', (s) => s.delete(key), PERSONAL_STORE);
  }

  /** Records whose key starts with prefix: [{ key, value }]. */
  const personalEntries = (prefix) => personalBetween(prefix, `${prefix}\uffff`);

  /** The keys starting with prefix, in order. */
  function personalKeys(prefix) {
    return run('readonly', (s) => s.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`)), PERSONAL_STORE).then((keys) => keys || []);
  }

  /** The records of the keys from–to, in order: [{ key, value }]. */
  async function personalBetween(from, to) {
    const range = IDBKeyRange.bound(from, to);
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(PERSONAL_STORE, 'readonly');
        const store = tx.objectStore(PERSONAL_STORE);
        const keysReq = store.getAllKeys(range);
        const valsReq = store.getAll(range);
        tx.oncomplete = () => resolve(keysReq.result.map((key, i) => ({ key, value: valsReq.result[i] })));
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error));
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  /**
   * Puts and deletes personal records in one transaction (a restore): either all of them are
   * written or none. puts: [{ key, value }], dels: [keys].
   */
  async function personalApply(puts, dels) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(PERSONAL_STORE, 'readwrite');
        const store = tx.objectStore(PERSONAL_STORE);
        for (const key of dels || []) store.delete(key);
        for (const { key, value } of puts || []) store.put(value, key);
        tx.oncomplete = () => resolve({ put: (puts || []).length, deleted: (dels || []).length });
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error));
        tx.onabort = () => reject(tx.error || new Error('Kayıtlar yazılamadı.'));
      });
    } finally {
      db.close();
    }
  }

  /*
   * The activity log: the records of a chain under 'k:<chain>:<n, 12 digits>' (in their order),
   * its keyring under 'a:<chain>'. Records are only added (add fails on a record already there); the
   * store is cleared only by "Tüm verileri sıfırla" with the log's box ticked. The service worker is
   * the only writer.
   */
  const activityKey = (z, n) => {
    // The parts of a key are told apart by “:”: an id holding one would fall among another chain's records
    if (typeof z !== 'string' || !z || /[:\uffff]/.test(z)) throw new Error('Etkinlik kaydı zincirinin kimliği geçersiz.');
    return `k:${z}:${String(n).padStart(12, '0')}`;
  };
  const activityRangeOf = (z) => IDBKeyRange.bound(`k:${z}:`, `k:${z}:\uffff`);

  async function activityTx(mode, fn) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(ACTIVITY_STORE, mode);
        let out;
        fn(tx.objectStore(ACTIVITY_STORE), (v) => { out = v; });
        tx.oncomplete = () => resolve(out);
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error));
        tx.onabort = () => reject(tx.error || new Error('Etkinlik kaydı yazılamadı.'));
      });
    } finally {
      db.close();
    }
  }

  /** Adds records of a chain in one transaction: all of them or none; with keyring, it too. */
  function activityAdd(records, keyring = null) {
    return activityTx('readwrite', (s, done) => {
      for (const r of records || []) s.add(r, activityKey(r.z, r.n));
      if (keyring && keyring.z) s.put(keyring, `a:${keyring.z}`);
      done((records || []).length);
    });
  }

  /**
   * Records of another chain kept under the id `as` (a restored chain whose history differs from the
   * one here: its records keep their own z, which their hashes hold), with its keyring.
   */
  function activityAddAs(as, records, keyring) {
    return activityTx('readwrite', (s, done) => {
      for (const r of records || []) s.add(r, activityKey(as, r.n));
      if (keyring) s.put({ ...keyring, z: as }, `a:${as}`);
      done((records || []).length);
    });
  }

  /** Records of chain z from n on (at most limit), in order. */
  function activityRange(z, from = 0, limit = 1000) {
    return activityTx('readonly', (s, done) => {
      const lower = activityKey(z, Math.max(0, from));
      const req = s.getAll(IDBKeyRange.bound(lower, `k:${z}:\uffff`), limit);
      req.onsuccess = () => done(req.result || []);
    });
  }

  /** The last record of chain z, or null. */
  function activityLast(z) {
    return activityTx('readonly', (s, done) => {
      done(null);
      const req = s.openCursor(activityRangeOf(z), 'prev');
      req.onsuccess = () => done(req.result ? req.result.value : null);
    });
  }

  function activityCount(z) {
    return activityTx('readonly', (s, done) => {
      const req = s.count(activityRangeOf(z));
      req.onsuccess = () => done(req.result || 0);
    });
  }

  function activityKeyringGet(z) {
    return activityTx('readonly', (s, done) => {
      const req = s.get(`a:${z}`);
      req.onsuccess = () => done(req.result === undefined ? null : req.result);
    });
  }

  function activityKeyringPut(z, keyring) {
    return activityTx('readwrite', (s) => { s.put(keyring, `a:${z}`); });
  }

  /** Every record and keyring of the log (only "Tüm verileri sıfırla"). */
  function activityClear() {
    return activityTx('readwrite', (s) => { s.clear(); });
  }

  /**
   * Empties the extension's other stores (only "Tüm verileri sıfırla"; the activity store apart), but for
   * the records of STORE named in `keep`: in one step, so that a reset cut off never loses them.
   */
  // Folders of a merge under way in the browser's private file area (writer/merged-pdf.js createOpfsStore)
  const MERGE_DIR = 'katip-birlesik-';

  /**
   * Removes the copies a merge that was cut off (the browser closed, the extension reloaded) left behind.
   * Every merge holds a lock of its folder's name while it runs: a folder in use is not touched.
   */
  async function clearMergeLeftovers(nav = root.navigator) {
    if (!nav || !nav.storage || typeof nav.storage.getDirectory !== 'function' || !nav.locks) return;
    const top = await nav.storage.getDirectory();
    const names = [];
    for await (const [name] of top.entries()) if (name.startsWith(MERGE_DIR)) names.push(name);
    for (const name of names) {
      await nav.locks.request(name, { ifAvailable: true }, async (lock) => {
        if (lock) await top.removeEntry(name, { recursive: true });
      }).catch(() => {});
    }
  }

  async function clearStores(names, keep = []) {
    const wanted = (names || []).filter((n) => n === STORE || n === PERSONAL_STORE);
    if (!wanted.length) return;
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(wanted, 'readwrite');
        for (const n of wanted) {
          const store = tx.objectStore(n);
          if (n !== STORE || !keep.length) {
            store.clear();
            continue;
          }
          const keys = store.getAllKeys();
          keys.onsuccess = () => {
            for (const k of keys.result) if (!keep.includes(k)) store.delete(k);
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = (e) => reject(tx.error || (e && e.target && e.target.error));
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  const exported = {
    DB_VERSION,
    STORE,
    ACTIVITY_STORE,
    activityKey,
    activityAdd,
    activityAddAs,
    activityRange,
    activityLast,
    activityCount,
    activityKeyringGet,
    activityKeyringPut,
    activityClear,
    clearStores,
    clearMergeLeftovers,
    MERGE_DIR,
    personalApply,
    PERSONAL_STORE,
    personalGet,
    personalPut,
    personalDelete,
    personalEntries,
    personalKeys,
    personalBetween,
    FOLDER_KEYS,
    LOCATION_PREFIX,
    idbGet,
    idbPut,
    idbDelete,
    idbAddIfAbsent,
    idbEntries,
    rememberLocation,
    loadLocation,
    pruneLocations,
    WRITER_TARGET,
    saveFolderRecord,
    saveSyncFolder,
    syncFolders,
    heldFolderRecord,
    loadFolderRecord,
    clearFolderRecord,
    folderPermission
  };
  ns.folderStore = exported;
})(typeof globalThis !== 'undefined' ? globalThis : self);
