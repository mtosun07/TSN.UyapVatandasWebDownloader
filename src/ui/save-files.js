/**
 * Files a page makes itself (hearings, the list of cases), saved where the documents go: the chosen
 * folder, else the root folder in Chrome's download folder; never over an existing file.
 */
(function initKatipSaveFiles(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const MIME = Object.freeze({
    ics: 'text/calendar;charset=utf-8',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv;charset=utf-8',
    txt: 'text/plain;charset=utf-8'
  });

  const chosenFolder = () => ns.folderStore.loadFolderRecord(ns.folderStore.FOLDER_KEYS.ROOT).then((rec) => (rec && rec.handle ? rec.handle : null)).catch(() => null);

  /** Where the files go, in a sentence. */
  async function whereText() {
    const dir = await chosenFolder();
    if (dir) return `Dosyalar, seçilen indirme klasörüne (“${dir.name}”) kaydedilir; aynı adlı dosya varsa yenisi numaralanır.`;
    const key = ns.STORAGE_KEYS.SETTINGS;
    const got = await chrome.storage.local.get(key).catch(() => ({}));
    const name = ns.formatRootFolderName(ns.sanitizeSettings(got && got[key]).rootFolderName);
    return `İndirme klasörü seçilmediği için dosyalar Chrome indirme klasöründeki “${name}” klasörüne kaydedilir; aynı adlı dosya varsa yenisi numaralanır.`;
  }

  /**
   * The chosen folder with its permission to write (asked with the click that saves), or null: Chrome's
   * download folder. Throws when the permission is not given.
   */
  async function folderForSaving() {
    const dir = await chosenFolder();
    if (!dir) return null;
    let permission = await ns.folderStore.folderPermission(dir, false).catch(() => 'denied');
    if (permission !== 'granted') {
      permission = await ns.folderStore.folderPermission(dir, true).catch(() => 'denied');
      if (permission !== 'granted') throw new Error('Seçilen indirme klasörüne yazma izni verilmedi; dosyalar kaydedilmedi.');
      permissionGiven();
    }
    return dir;
  }

  /** The answer may have opened the other folders too: what waited for them is written. */
  const permissionGiven = () => void chrome.runtime.sendMessage({ type: ns.MSG.FOLDERS_RENEWED }).catch(() => null);

  async function exists(dir, name) {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch (err) {
      return Boolean(err && err.name === 'TypeMismatchError');
    }
  }

  /** Into the chosen folder, never over an existing file: "ad (1).ics" … */
  async function writeToFolder(dir, name, blob) {
    const dot = name.lastIndexOf('.');
    for (let n = 0; n < 1000; n += 1) {
      const candidate = n ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : name;
      if (await exists(dir, candidate)) continue;
      const handle = await dir.getFileHandle(candidate, { create: true });
      const w = await handle.createWritable();
      try {
        await w.write(blob);
        await w.close();
      } catch (err) {
        await w.abort().catch(() => {});
        await dir.removeEntry(candidate).catch(() => {});
        throw err;
      }
      return candidate;
    }
    throw new Error('Klasörde aynı adlı çok fazla dosya bulunuyor.');
  }

  /** Into Chrome's download folder: the background saves it (type: the message of the page). */
  async function saveThroughDownloads(type, name, blob) {
    const url = URL.createObjectURL(blob);
    try {
      const resp = await chrome.runtime.sendMessage({ type, url, name });
      if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'Dosya kaydedilemedi.');
      return String(resp.path || name).split(/[\\/]/).pop();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  }

  ns.saveFiles = { MIME, whereText, folderForSaving, writeToFolder, saveThroughDownloads, permissionGiven };
})(typeof globalThis !== 'undefined' ? globalThis : self);
