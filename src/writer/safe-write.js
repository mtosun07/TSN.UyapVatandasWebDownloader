/**
 * Writes a new file into a folder chosen by the user (File System Access API) without ever replacing
 * an existing file.
 *
 * - A name in use gets " (1)", " (2)" … as Chrome does. Names being written at the same moment are
 *   reserved, so parallel downloads into one folder never pick the same name.
 * - Chrome writes into a temporary file and swaps it in on close. When something else touches the
 *   folder at that moment (a sync client such as Google Drive, an antivirus scan), the swap fails with
 *   an InvalidStateError / NoModificationAllowedError. Such failures are retried a few times; the empty
 *   file this call created is removed before the next attempt, so no " (1)" copy and no empty file is
 *   left behind. A file that existed before this call is never touched.
 * - replaceFile is for the files Kâtip generates under a fixed name (index, report, PDF copies): the
 *   same retries, but an earlier file of that name is replaced.
 */
(function initKatipSafeWrite(global) {
  'use strict';

  const ns = (global.UyapDownloader = global.UyapDownloader || {});

  const TRANSIENT_ERRORS = new Set(['InvalidStateError', 'NoModificationAllowedError', 'InvalidModificationError']);
  // Keyed by folder path: every write gets a fresh directory handle for the same folder.
  const reservedByDir = new Map();

  function reserved(dirKey) {
    let set = reservedByDir.get(dirKey);
    if (!set) {
      set = new Set();
      reservedByDir.set(dirKey, set);
    }
    return set;
  }

  function release(dirKey, name) {
    const set = reservedByDir.get(dirKey);
    if (!set) return;
    set.delete(name);
    if (set.size === 0) reservedByDir.delete(dirKey);
  }

  async function exists(dir, name) {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch {
      return false;
    }
  }

  /** Picks a free name and reserves it; the caller must release it. */
  async function reserveName(dir, dirKey, name, tooMany) {
    const taken = reserved(dirKey);
    const free = async (candidate) => !taken.has(candidate) && !(await exists(dir, candidate));
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let i = 0; i < 1000; i += 1) {
      const candidate = i === 0 ? name : `${base} (${i})${ext}`;
      // The check and the reservation happen without an await in between once the name is free.
      if (await free(candidate)) {
        if (taken.has(candidate)) continue;
        taken.add(candidate);
        return candidate;
      }
    }
    throw tooMany();
  }

  function isTransient(err) {
    return Boolean(err && TRANSIENT_ERRORS.has(err.name));
  }

  const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /**
   * @param {FileSystemDirectoryHandle} dir
   * @param {string} name desired file name
   * @param {Blob} blob
   * @param {{dirKey?: string, attempts?: number, delayMs?: number, sleep?: Function, tooMany?: Function}} [opts]
   *   dirKey identifies the folder (e.g. its path) so parallel writes into it share reservations
   * @returns {Promise<{name: string, attempts: number}>}
   */
  async function writeNewFile(dir, name, blob, opts = {}) {
    const attempts = Math.max(1, opts.attempts || 3);
    const delayMs = opts.delayMs == null ? 500 : opts.delayMs;
    const sleep = opts.sleep || defaultSleep;
    const tooMany = opts.tooMany || (() => new Error('Klasörde aynı adlı çok fazla dosya bulunuyor.'));

    const dirKey = opts.dirKey == null ? '' : String(opts.dirKey);
    const finalName = await reserveName(dir, dirKey, name, tooMany);
    try {
      for (let attempt = 1; ; attempt += 1) {
        let writable = null;
        try {
          const handle = await dir.getFileHandle(finalName, { create: true });
          writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          return { name: finalName, attempts: attempt };
        } catch (err) {
          if (writable) await writable.abort().catch(() => {});
          // The name was free when reserved, so whatever sits there now was created by this call.
          await dir.removeEntry(finalName).catch(() => {});
          if (!isTransient(err) || attempt >= attempts) throw err;
          await sleep(delayMs * attempt);
        }
      }
    } finally {
      release(dirKey, finalName);
    }
  }

  /** The reason shown to the user; Chrome's own text for these failures says nothing to them. */
  function describe(err) {
    if (!isTransient(err)) return err;
    const out = new Error('Klasörü kullanan başka bir program (örneğin Google Drive eşitlemesi ya da virüs taraması) araya girdiği için dosya yazılamadı.');
    out.name = err.name;
    out.cause = err;
    return out;
  }

  /**
   * Writes a generated file under exactly this name, replacing an earlier one. Failures of the moment
   * are retried as above. When it cannot be written, an earlier file stays as it was and the empty
   * file Chrome creates for a new name is removed.
   * @returns {Promise<{name: string, attempts: number}>}
   */
  async function replaceFile(dir, name, blob, opts = {}) {
    const attempts = Math.max(1, opts.attempts || 5);
    const delayMs = opts.delayMs == null ? 500 : opts.delayMs;
    const sleep = opts.sleep || defaultSleep;
    const existed = await exists(dir, name);
    for (let attempt = 1; ; attempt += 1) {
      let writable = null;
      try {
        // A fresh handle every time: the failed one keeps the state it read before.
        const handle = await dir.getFileHandle(name, { create: true });
        writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return { name, attempts: attempt };
      } catch (err) {
        if (writable) await writable.abort().catch(() => {});
        if (isTransient(err) && attempt < attempts) {
          await sleep(delayMs * attempt);
          continue;
        }
        if (!existed) await dir.removeEntry(name).catch(() => {});
        throw describe(err);
      }
    }
  }

  const exported = { writeNewFile, replaceFile, isTransient, TRANSIENT_ERRORS };
  ns.safeWrite = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
