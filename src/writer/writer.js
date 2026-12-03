/**
 * Offscreen document that writes downloaded documents into the folder chosen by the user.
 * It receives the document from the UYAP tab as a data URL, creates the sub-folders and writes the
 * file without overwriting an existing one (" (1)", " (2)" are added, as Chrome does).
 */
(function initKatipWriter() {
  'use strict';

  const { WRITER_TARGET, loadFolderRecord, folderPermission } = globalThis.UyapDownloader.folderStore;

  const ILLEGAL = /[\x00-\x1F\x7F<>:"\\|?*]/;

  function fail(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  async function exists(dir, name) {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch {
      return false;
    }
  }

  async function uniqueName(dir, name) {
    if (!(await exists(dir, name))) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 1; i < 1000; i += 1) {
      const candidate = `${base} (${i})${ext}`;
      if (!(await exists(dir, candidate))) return candidate;
    }
    throw fail('Klasörde aynı adlı çok fazla dosya bulunuyor.', 'WRITE_FAILED');
  }

  async function status(key) {
    const rec = await loadFolderRecord(key);
    if (!rec || !rec.handle) return { ok: true, configured: false };
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    return { ok: true, configured: true, permission, name: rec.handle.name };
  }

  async function write(key, relPath, dataUrl) {
    const rec = await loadFolderRecord(key);
    if (!rec || !rec.handle) throw fail('Yazılacak klasör bilgisi bulunamadı.', 'FOLDER_MISSING');
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    if (permission !== 'granted') {
      throw fail(`“${rec.handle.name}” klasörüne yazma izni sona erdi.`, 'FOLDER_PERMISSION');
    }

    const parts = String(relPath || '').split('/').filter(Boolean);
    if (rec.stripCaseFolder && parts.length > 1) parts.shift();
    if (parts.length === 0 || parts.some((p) => p === '.' || p === '..' || ILLEGAL.test(p))) {
      throw fail('Geçersiz dosya yolu.', 'WRITE_FAILED');
    }

    let dir = rec.handle;
    for (const part of parts.slice(0, -1)) {
      dir = await dir.getDirectoryHandle(part, { create: true });
    }
    const name = await uniqueName(dir, parts[parts.length - 1]);
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      throw fail('Geçersiz evrak verisi.', 'WRITE_FAILED');
    }
    const blob = await (await fetch(dataUrl)).blob();
    const fileHandle = await dir.getFileHandle(name, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (err) {
      await writable.abort().catch(() => {});
      throw err;
    }
    return { ok: true, path: [...parts.slice(0, -1), name].join('/'), size: blob.size, folder: rec.handle.name };
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.target !== WRITER_TARGET) return false;
    if (!sender || sender.id !== chrome.runtime.id) return false;
    const job = msg.action === 'status' ? status(msg.key) : write(msg.key, msg.relPath, msg.dataUrl);
    job.then(sendResponse, (err) => {
      sendResponse({
        ok: false,
        code: (err && err.code) || 'WRITE_FAILED',
        error: (err && err.message) || 'Dosya seçilen klasöre yazılamadı.'
      });
    });
    return true;
  });
})();
