/**
 * Originals waiting for their merged PDF. When a merged mode ("Eki olan evrakları
 * ekleriyle birleştir", "Dava dosyasının tamamını birleştir") is chosen and "Özgün dosyaları da
 * kaydet" is off, the files a merged PDF will hold are not written into the user's folder while the
 * download runs: they wait in the extension's own private file area of the browser (Origin Private
 * File System, "katip-ozgun/"), never in the user's folders and never sent anywhere.
 *
 *  - Once the merged PDF has been written, the originals whose whole content is in it are dropped
 *    (settle); every other one is written into the folder under its planned name (an attachment
 *    possibly under a new number, renumberUnmerged).
 *  - When the run is stopped or fails, its tab or the merge page is closed, every waiting original is
 *    written into the folder (flush).
 *  - When the browser was closed meanwhile, the folder's permission has to be granted again by the
 *    user: the popup lists the waiting originals and writes them on a click.
 * A file of the same name already in the folder is never replaced: when it has the same bytes the
 * original is not written again, otherwise it is written as " (1)" (safe-write.js).
 *
 * Each original is two files: "<id>.bin" (the bytes) and "<id>.json" (written last; an entry without
 * it is incomplete and removed): { id, key (folder record), relPath ("<case folder>/…" as the writer
 * got it), caseFolderName, size, owner (tab id), at (ms), queueCase (hash of the case in a queue) }.
 * An interrupted case of a queue that will be gone on with keeps its originals waiting: written now,
 * they would stay next to the merged PDF made later.
 * Loaded in the writer document, the merge page and the popup; in Node through require (tests pass
 * their own directory handle).
 */
(function initKatipHeldOriginals(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const DIR_NAME = 'katip-ozgun';

  async function topDir(opts = {}) {
    if (opts.dir) return opts.dir;
    const nav = root.navigator;
    if (!nav || !nav.storage || typeof nav.storage.getDirectory !== 'function') throw new Error('Tarayıcının dosya alanına erişilemiyor.');
    const top = await nav.storage.getDirectory();
    return top.getDirectoryHandle(DIR_NAME, { create: true });
  }

  function norm(p) {
    return String(p || '').normalize('NFC').toLocaleLowerCase('tr-TR');
  }

  /** "<case folder>/a/b.pdf" → "a/b.pdf" (relative to the case folder, as the steps name files). */
  function caseRelOf(meta) {
    const parts = String(meta.relPath || '').split('/').filter(Boolean);
    return parts.slice(1).join('/');
  }

  let counter = 0;
  function newId() {
    counter += 1;
    return `${Date.now().toString(36)}-${counter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  async function writeFile(dir, name, data) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    try {
      await w.write(data);
      await w.close();
    } catch (err) {
      await w.abort().catch(() => {});
      throw err;
    }
  }

  /** Keeps an original until its merged PDF is made. @returns meta */
  async function hold(info, blob, opts = {}) {
    const dir = await topDir(opts);
    const meta = {
      id: newId(),
      key: String(info.key || ''),
      relPath: String(info.relPath || ''),
      caseFolderName: String(info.caseFolderName || String(info.relPath || '').split('/')[0] || ''),
      size: blob.size,
      owner: Number.isInteger(info.owner) ? info.owner : null,
      at: Date.now()
    };
    if (info.queueCase) meta.queueCase = String(info.queueCase);
    await writeFile(dir, `${meta.id}.bin`, blob);
    await writeFile(dir, `${meta.id}.json`, new Blob([JSON.stringify(meta)], { type: 'application/json' }));
    return meta;
  }

  /**
   * Waiting originals, optionally only those matching filter { key, caseFolderName, owner, ids,
   * queueCases (only of these cases), exceptQueueCases (not of these) }.
   * Incomplete entries (no ".json") older than a minute are removed; one whose ".json" is there but
   * cannot be read (being written by another page at that moment) is asked again; cut off while it was written
   * (its text is no whole one for a day), it goes with its original, which nothing could name any more.
   */
  async function list(filter = {}, opts = {}) {
    const dir = await topDir(opts);
    const metas = [];
    const bins = new Map();
    const described = new Set();
    const cutOff = [];
    const readMeta = async (entry, id) => {
      for (let i = 0; ; i += 1) {
        let file = null;
        try {
          file = await entry.getFile();
          const text = await file.text();
          return JSON.parse(text);
        } catch (err) {
          if (err instanceof SyntaxError && file && Date.now() - file.lastModified > 24 * 60 * 60 * 1000) {
            cutOff.push(id);
            return null;
          }
          if (i === 3) return null;
          await new Promise((r) => setTimeout(r, 60));
        }
      }
    };
    for await (const [name, entry] of dir.entries()) {
      if (entry.kind !== 'file') continue;
      if (name.endsWith('.json')) {
        described.add(name.slice(0, -5));
        const meta = await readMeta(entry, name.slice(0, -5));
        if (meta && meta.id) metas.push(meta);
      } else if (name.endsWith('.bin')) {
        bins.set(name.slice(0, -4), entry);
      }
    }
    for (const id of cutOff) {
      if (bins.has(id)) await dir.removeEntry(`${id}.bin`).catch(() => {});
      await dir.removeEntry(`${id}.json`).catch(() => {});
    }
    for (const [id, entry] of bins) {
      if (described.has(id)) continue;
      const file = await entry.getFile().catch(() => null);
      if (file && Date.now() - file.lastModified > 60000) await dir.removeEntry(`${id}.bin`).catch(() => {});
    }
    const ids = Array.isArray(filter.ids) ? new Set(filter.ids) : null;
    const only = Array.isArray(filter.queueCases) ? new Set(filter.queueCases) : null;
    const except = Array.isArray(filter.exceptQueueCases) ? new Set(filter.exceptQueueCases) : null;
    return metas
      .filter((m) => bins.has(m.id))
      .filter((m) => (filter.key === undefined || m.key === filter.key)
        && (filter.caseFolderName === undefined || norm(m.caseFolderName) === norm(filter.caseFolderName))
        && (filter.owner === undefined || m.owner === filter.owner)
        && (!only || only.has(m.queueCase))
        && (!except || !except.has(m.queueCase))
        && (!ids || ids.has(m.id)))
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  }

  async function read(meta, opts = {}) {
    const dir = await topDir(opts);
    return (await dir.getFileHandle(`${meta.id}.bin`)).getFile();
  }

  async function remove(meta, opts = {}) {
    const dir = await topDir(opts);
    await dir.removeEntry(`${meta.id}.json`).catch(() => {});
    await dir.removeEntry(`${meta.id}.bin`).catch(() => {});
  }

  /** Gives the waiting originals to another owner (the merge page takes over from the UYAP tab). */
  async function claim(filter, owner, opts = {}) {
    const dir = await topDir(opts);
    const metas = await list(filter, opts);
    for (const m of metas) {
      m.owner = owner;
      await writeFile(dir, `${m.id}.json`, new Blob([JSON.stringify(m)], { type: 'application/json' }));
    }
    return metas.length;
  }

  /** The waiting original of a planned path, if any (the same document asked again). */
  async function findByRelPath(key, relPath, opts = {}) {
    const metas = await list({ key }, opts);
    return metas.find((m) => norm(m.relPath) === norm(relPath)) || null;
  }

  async function sameBytes(a, b) {
    if (a.size !== b.size) return false;
    const x = new Uint8Array(await a.arrayBuffer());
    const y = new Uint8Array(await b.arrayBuffer());
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }

  /**
   * Writes waiting originals into their folder and drops them here.
   * deps: { folderHandleFor(key) → { handle, stripCaseFolder } | null (permission already granted),
   *         writeNewFile (safe-write.js) }
   * renames: Map case-relative path → new case-relative path (renumberUnmerged)
   * @returns {{ written: string[], same: string[], failed: [{ path, message }] }}
   */
  async function flush(metas, deps, renames = new Map(), opts = {}) {
    const out = { written: [], same: [], failed: [] };
    const handles = new Map();
    for (const m of metas) {
      try {
        if (!handles.has(m.key)) handles.set(m.key, await deps.folderHandleFor(m.key));
        const rec = handles.get(m.key);
        if (!rec || !rec.handle) throw new Error('Klasöre yazma izni yok.');
        const caseRel = caseRelOf(m);
        const finalRel = renames.get(norm(caseRel)) || caseRel;
        const parts = [m.relPath.split('/')[0], ...finalRel.split('/')].filter(Boolean);
        if (rec.stripCaseFolder && parts.length > 1) parts.shift();
        let dir = rec.handle;
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
        const name = parts[parts.length - 1];
        const file = await read(m, opts);
        const existing = await dir.getFileHandle(name).then((h) => h.getFile()).catch(() => null);
        if (existing && (await sameBytes(existing, file))) {
          out.same.push(finalRel);
        } else {
          const r = await deps.writeNewFile(dir, name, file, { dirKey: `${m.key}|${parts.slice(0, -1).join('/')}` });
          out.written.push([...finalRel.split('/').slice(0, -1), r.name].join('/'));
        }
        await remove(m, opts);
      } catch (err) {
        out.failed.push({ path: m.relPath, message: (err && err.message) || String(err) });
      }
    }
    return out;
  }

  async function sha256Of(meta, opts) {
    const file = await read(meta, opts).catch(() => null);
    if (!file) return '';
    const buf = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /**
   * After a merged PDF was written: originals whose content is in it (inPdf: case-relative paths)
   * are dropped, the others are written into the folder (renames: [[from, to]] case-relative).
   *
   * listed: { path: SHA-256 } of what a merged PDF already in the folder says it holds. Such a list is
   * only text in a file of the folder, so an original is dropped on its word only when it has that very
   * content; otherwise it is written.
   */
  async function settle(metas, inPdf, renames, deps, opts = {}, listed = {}) {
    const inSet = new Set((inPdf || []).map(norm));
    const said = new Map(Object.entries(listed || {}).map(([p, sha]) => [norm(p), String(sha || '')]));
    const drop = [];
    const keep = [];
    for (const m of metas) {
      const rel = norm(caseRelOf(m));
      const inIt = inSet.has(rel) && (!said.has(rel) || (said.get(rel) !== '' && await sha256Of(m, opts) === said.get(rel)));
      (inIt ? drop : keep).push(m);
    }
    for (const m of drop) await remove(m, opts);
    const map = new Map((renames || []).map(([a, b]) => [norm(a), b]));
    const r = await flush(keep, deps, map, opts);
    return { ...r, dropped: drop.map(caseRelOf) };
  }

  /** Post-processing step names (constants.js CASE_OUTPUT_STEPS) of the merge steps. */
  const MERGE_STEPS = { documentMerged: 'document-merged-pdf', caseMerged: 'case-merged-pdf' };

  /**
   * Settles waiting originals after the merge step (stepKey: documentMerged | caseMerged) of a
   * post-processing run: hooks for runPostProcess (after the step the run goes on with plainTarget,
   * the folder as it is then); finish() writes whatever is still waiting (the step did not run or
   * failed). A case merge that could not be written (a file of its name not made by Kâtip) settles
   * nothing: every original is written.
   */
  function createSettler(metas, plainTarget, stepKey, deps, onDone = null, opts = {}) {
    let done = null;
    const stepName = MERGE_STEPS[stepKey];
    const end = (r) => {
      done = r;
      if (onDone) onDone(r);
    };
    return {
      hooks: {
        async afterStep(name, shared) {
          if (done || name !== stepName) return null;
          const res = shared[stepKey];
          const ok = Boolean(res) && !(stepKey === 'caseMerged' && res.notOurs);
          end(ok
            ? await settle(metas, res.inPdf || [], res.renames || [], deps, opts, res.inPdfListed || {})
            : { ...(await flush(metas, deps, new Map(), opts)), dropped: [] });
          shared.caseIndexModel = null;
          return plainTarget;
        }
      },
      async finish() {
        if (done) return;
        end({ ...(await flush(metas, deps, new Map(), opts)), dropped: [] });
      },
      summary() {
        return done ? { dropped: done.dropped.length, written: done.written.length + done.same.length, failed: done.failed } : null;
      }
    };
  }

  /**
   * A post-processing target (postprocess.js) that also sees the waiting originals of the case:
   * listed and read as if they were in the folder; isHeld tells them apart.
   */
  function overlayTarget(target, metas, opts = {}) {
    const byRel = new Map(metas.map((m) => [norm(caseRelOf(m)), m]));
    return {
      ...target,
      async read(relPath) {
        const m = byRel.get(norm(relPath));
        if (m) return read(m, opts).catch(() => null);
        return target.read(relPath);
      },
      async exists(relPath) {
        return byRel.has(norm(relPath)) || target.exists(relPath);
      },
      async list() {
        const files = await target.list();
        const onDisk = new Set(files.map((f) => norm(f.path)));
        for (const m of metas) {
          const rel = caseRelOf(m);
          if (!onDisk.has(norm(rel))) files.push({ path: rel, size: m.size, lastModified: m.at, held: true });
        }
        return files;
      },
      isHeld(relPath) {
        return byRel.has(norm(relPath));
      }
    };
  }

  const exported = { DIR_NAME, MERGE_STEPS, createSettler, hold, list, read, remove, claim, findByRelPath, flush, settle, overlayTarget, caseRelOf };
  ns.heldOriginals = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
