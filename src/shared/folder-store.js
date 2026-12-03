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
 *   sync  the folder chosen on the folder-sync page (used for "download missing" runs)
 */
(function initFolderStore(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const DB_NAME = 'katip';
  const STORE = 'klasorler';
  const FOLDER_KEYS = Object.freeze({ ROOT: 'root', SYNC: 'sync' });
  const WRITER_TARGET = 'katip-writer';

  function openDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function run(mode, fn) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req ? req.result : undefined);
        tx.onerror = () => reject(tx.error);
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

  const exported = {
    FOLDER_KEYS,
    WRITER_TARGET,
    saveFolderRecord,
    loadFolderRecord,
    clearFolderRecord,
    folderPermission
  };
  ns.folderStore = exported;
})(typeof globalThis !== 'undefined' ? globalThis : self);
