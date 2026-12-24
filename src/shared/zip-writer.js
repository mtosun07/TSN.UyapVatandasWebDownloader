/**
 * Writes the case folder as one ZIP file, with the browser's own compression (CompressionStream,
 * "deflate-raw"); no library is needed.
 *
 * The archive is streamed into a seekable sink (a FileSystemWritableFileStream on the user's disk):
 * files are read one at a time and written as they are compressed, so only one piece of a file is
 * in memory at a time. Once a file has been written, its local header is completed in place (CRC
 * and sizes); no data descriptor is used, which keeps the archive readable by every common tool.
 *
 *  - Names are UTF-8 (general purpose flag bit 11), so Turkish characters are kept.
 *  - ZIP64 is used where it is needed: a file of 4 GB or more, an archive larger than 4 GB, or more
 *    than 65 535 files. Smaller archives are plain ZIP files.
 *  - Types that are already compressed (PDF, UDF, archives, pictures, Office Open XML, sound and
 *    video) are stored; the rest (text, HTML, CSV, XML, TIFF, BMP, older Office files, files
 *    without an extension) is compressed.
 *  - Temporary and system files (unfinished downloads, desktop.ini, Thumbs.db …) are left out.
 *
 * Nothing is read from or sent to anywhere else. Pure apart from the Blob/stream APIs, so it runs
 * in Node as well as in an extension page.
 */
(function initKatipZipWriter(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const LIMIT32 = 0xffffffff;
  const LIMIT16 = 0xffff;

  const SIG_LOCAL = 0x04034b50;
  const SIG_CENTRAL = 0x02014b50;
  const SIG_EOCD = 0x06054b50;
  const SIG_ZIP64_EOCD = 0x06064b50;
  const SIG_ZIP64_LOCATOR = 0x07064b50;

  const FLAG_UTF8 = 0x0800;
  const METHOD_STORE = 0;
  const METHOD_DEFLATE = 8;
  const VERSION_PLAIN = 20;
  const VERSION_ZIP64 = 45;

  /** Already compressed: stored as they are (compressing them again costs time for ~1–3 %). */
  const STORED_EXTS = new Set([
    'pdf', 'udf', 'zip', 'rar', '7z', 'gz', 'tgz', 'bz2', 'xz',
    'jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'jp2',
    'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp',
    'mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'amr',
    'mp4', 'm4v', 'mov', '3gp', 'avi', 'webm', 'mkv', 'ogv', 'wmv', 'wma'
  ]);

  /** Names (lower case) and extensions never put into the archive. */
  const EXCLUDED_NAMES = new Set(['desktop.ini', 'thumbs.db', 'ehthumbs.db', '.ds_store']);
  const EXCLUDED_EXTS = new Set(['crdownload', 'crswap', 'tmp']);
  // “_katip”: Kâtip's own records inside the download location (folder-places.js), never a part of a case
  const EXCLUDED_DIRS = new Set(['.tmp.drivedownload', '.tmp.driveupload', '_katip']);

  function fail(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function abortError() {
    const err = new Error('ZIP oluşturma durduruldu.');
    err.name = 'AbortError';
    err.code = 'ABORTED';
    return err;
  }

  // ---------------------------------------------------------------------------
  // CRC-32 (IEEE 802.3)
  // ---------------------------------------------------------------------------
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  /** Continues a CRC-32 over more bytes; start with crc32Update(0, bytes). */
  function crc32Update(crc, bytes) {
    let c = (crc ^ LIMIT32) >>> 0;
    for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ LIMIT32) >>> 0;
  }

  // ---------------------------------------------------------------------------
  // Names, dates, rules
  // ---------------------------------------------------------------------------

  function pad(n, w = 2) {
    return String(n).padStart(w, '0');
  }

  /** "<case folder>-YYYYMMDDHHmmss.zip" (local time). */
  function zipFileName(caseFolderName, date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    return `${String(caseFolderName || 'dava-dosyasi')}-${stamp}.zip`;
  }

  /** "ad.zip" → "ad (1).zip", "ad (2).zip" … (as Chrome names a second download). */
  function numberedName(name, n) {
    if (!n) return name;
    const m = String(name).match(/^(.*?)(\.[^.]*)?$/);
    return `${m[1]} (${n})${m[2] || ''}`;
  }

  function extOf(name) {
    const m = String(name || '').match(/\.([a-z0-9]{1,8})$/i);
    return m ? m[1].toLowerCase() : '';
  }

  /** Whether a file of the case folder is left out of the archive (path relative to the case folder). */
  function isExcludedFromZip(relPath) {
    const parts = String(relPath || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length === 0) return true;
    if (parts.slice(0, -1).some((p) => EXCLUDED_DIRS.has(p.toLowerCase()))) return true;
    const name = parts[parts.length - 1];
    const lower = name.toLowerCase();
    if (EXCLUDED_NAMES.has(lower) || lower.startsWith('~$')) return true;
    const dot = lower.lastIndexOf('.');
    return dot > 0 && EXCLUDED_EXTS.has(lower.slice(dot + 1));
  }

  /**
   * 'store' for types that are already compressed, otherwise 'deflate'.
   * compressAll: the user chose to compress every file (smaller archive, slower).
   */
  function compressionFor(relPath, compressAll = false) {
    if (compressAll) return 'deflate';
    return STORED_EXTS.has(extOf(String(relPath || '').split('/').pop())) ? 'store' : 'deflate';
  }

  /** MS-DOS date and time of a file (local time; 1980 is the earliest the format can hold). */
  function dosDateTime(ms) {
    let d = new Date(Number.isFinite(ms) && ms > 0 ? ms : Date.now());
    if (d.getFullYear() < 1980) d = new Date(1980, 0, 1, 0, 0, 0);
    if (d.getFullYear() > 2107) d = new Date(2107, 11, 31, 23, 59, 58);
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time, date };
  }

  const ILLEGAL = /[\x00-\x1F\x7F<>:"\\|?*]/;

  function entryName(path) {
    const parts = String(path || '').replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length === 0 || parts.some((p) => p === '.' || p === '..' || ILLEGAL.test(p))) {
      throw fail(`Geçersiz dosya yolu: “${path}”.`, 'INVALID_PATH');
    }
    return parts.join('/');
  }

  // ---------------------------------------------------------------------------
  // Byte helpers
  // ---------------------------------------------------------------------------

  class Bytes {
    constructor(length) {
      this.u8 = new Uint8Array(length);
      this.dv = new DataView(this.u8.buffer);
      this.p = 0;
    }
    u16(v) {
      this.dv.setUint16(this.p, v, true);
      this.p += 2;
      return this;
    }
    u32(v) {
      this.dv.setUint32(this.p, v >>> 0, true);
      this.p += 4;
      return this;
    }
    u64(v) {
      this.dv.setBigUint64(this.p, BigInt(v), true);
      this.p += 8;
      return this;
    }
    bytes(b) {
      this.u8.set(b, this.p);
      this.p += b.length;
      return this;
    }
  }

  const utf8 = new TextEncoder();

  // ---------------------------------------------------------------------------
  // Writer
  // ---------------------------------------------------------------------------

  /**
   * @param {{ write(Uint8Array): Promise<void>, seek(position: number): Promise<void> }} sink
   *        seekable output (FileSystemWritableFileStream, or an in-memory sink in tests)
   * @param {{ compressAll?: boolean, zip64Threshold?: number, entryThreshold?: number }} [opts]
   *        compressAll: compress every file, also those already compressed;
   *        thresholds above which ZIP64 records are used (lowered only by tests)
   */
  function createZipWriter(sink, opts = {}) {
    if (!sink || typeof sink.write !== 'function' || typeof sink.seek !== 'function') {
      throw fail('ZIP için yazılabilir bir hedef gerekli.', 'SINK_MISSING');
    }
    const limit = Number(opts.zip64Threshold) > 0 ? Number(opts.zip64Threshold) : LIMIT32;
    const entryLimit = Number(opts.entryThreshold) > 0 ? Number(opts.entryThreshold) : LIMIT16;
    const compressAll = Boolean(opts.compressAll);
    const central = [];
    const names = new Set();
    let pos = 0;
    let finished = false;

    async function put(u8) {
      if (u8.length === 0) return;
      await sink.write(u8);
      pos += u8.length;
    }

    /**
     * Adds one file. file: Blob/File (size, lastModified, stream()).
     * @returns {Promise<{ path, size, compressedSize, method }>}
     */
    async function addFile(path, file, { signal, onBytes, lastModified } = {}) {
      if (finished) throw fail('ZIP zaten tamamlandı.', 'FINISHED');
      if (signal && signal.aborted) throw abortError();
      const name = entryName(path);
      const key = name.normalize('NFC').toLocaleLowerCase('tr-TR');
      if (names.has(key)) throw fail(`“${name}” ZIP’e iki kez eklenemez.`, 'DUPLICATE_ENTRY');
      const nameBytes = utf8.encode(name);
      if (nameBytes.length > LIMIT16) throw fail(`“${name}” adı çok uzun.`, 'INVALID_PATH');
      const method = compressionFor(name, compressAll) === 'store' ? METHOD_STORE : METHOD_DEFLATE;
      const declared = Number(file && file.size) || 0;
      // Deflate can grow incompressible data a little: leave room before deciding on ZIP64.
      const big = declared + Math.ceil(declared / 1000) + 1024 >= limit;
      const { time, date } = dosDateTime(Number(lastModified != null ? lastModified : file && file.lastModified));
      const offset = pos;

      const head = new Bytes(30 + nameBytes.length + (big ? 20 : 0));
      head.u32(SIG_LOCAL).u16(big ? VERSION_ZIP64 : VERSION_PLAIN).u16(FLAG_UTF8).u16(method)
        .u16(time).u16(date).u32(0)
        .u32(big ? LIMIT32 : 0).u32(big ? LIMIT32 : 0)
        .u16(nameBytes.length).u16(big ? 20 : 0).bytes(nameBytes);
      if (big) head.u16(0x0001).u16(16).u64(0).u64(0);
      await put(head.u8);

      const dataStart = pos;
      let crc = 0;
      let size = 0;
      const source = file.stream().getReader();
      const readChunk = async () => {
        if (signal && signal.aborted) throw abortError();
        const { done, value } = await source.read();
        if (done) return null;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        crc = crc32Update(crc, chunk);
        size += chunk.length;
        if (typeof onBytes === 'function') onBytes(chunk.length);
        return chunk;
      };

      try {
        if (method === METHOD_STORE) {
          for (;;) {
            const chunk = await readChunk();
            if (!chunk) break;
            await put(chunk);
          }
        } else {
          const cs = new CompressionStream('deflate-raw');
          const input = cs.writable.getWriter();
          const pump = (async () => {
            try {
              for (;;) {
                const chunk = await readChunk();
                if (!chunk) break;
                await input.write(chunk);
              }
              await input.close();
            } catch (err) {
              await input.abort(err).catch(() => {});
              throw err;
            }
          })();
          pump.catch(() => {});
          const output = cs.readable.getReader();
          try {
            for (;;) {
              const { done, value } = await output.read();
              if (done) break;
              await put(value);
            }
          } catch (err) {
            await pump.catch((e) => {
              throw e;
            });
            throw err;
          }
          await pump;
        }
      } finally {
        source.releaseLock();
      }

      const compressedSize = pos - dataStart;
      if (!big && (size >= limit || compressedSize >= limit)) {
        throw fail(`“${name}” okunurken büyüdü; ZIP yeniden oluşturulmalı.`, 'FILE_CHANGED');
      }

      // Complete the local header in place.
      const end = pos;
      const crcBytes = new Bytes(big ? 4 : 12);
      crcBytes.u32(crc);
      if (!big) crcBytes.u32(compressedSize).u32(size);
      await sink.seek(offset + 14);
      await sink.write(crcBytes.u8);
      if (big) {
        const sizes = new Bytes(16).u64(size).u64(compressedSize);
        await sink.seek(offset + 30 + nameBytes.length + 4);
        await sink.write(sizes.u8);
      }
      await sink.seek(end);

      names.add(key);
      central.push({ nameBytes, method, time, date, crc, size, compressedSize, offset });
      return { path: name, size, compressedSize, method: method === METHOD_STORE ? 'store' : 'deflate' };
    }

    /** Writes the central directory and the end records. @returns {Promise<{ entries, size, zip64 }>} */
    async function finish() {
      if (finished) throw fail('ZIP zaten tamamlandı.', 'FINISHED');
      finished = true;
      const cdStart = pos;
      let anyZip64 = false;
      for (const e of central) {
        const needSize = e.size >= limit;
        const needComp = e.compressedSize >= limit;
        const needOffset = e.offset >= limit;
        const extraLen = needSize || needComp || needOffset ? 4 + 8 * (needSize + needComp + needOffset) : 0;
        const zip64 = extraLen > 0;
        if (zip64) anyZip64 = true;
        const b = new Bytes(46 + e.nameBytes.length + extraLen);
        b.u32(SIG_CENTRAL).u16(zip64 ? VERSION_ZIP64 : VERSION_PLAIN).u16(zip64 ? VERSION_ZIP64 : VERSION_PLAIN)
          .u16(FLAG_UTF8).u16(e.method).u16(e.time).u16(e.date).u32(e.crc)
          .u32(needComp ? LIMIT32 : e.compressedSize).u32(needSize ? LIMIT32 : e.size)
          .u16(e.nameBytes.length).u16(extraLen).u16(0).u16(0).u16(0).u32(0)
          .u32(needOffset ? LIMIT32 : e.offset).bytes(e.nameBytes);
        if (zip64) {
          b.u16(0x0001).u16(extraLen - 4);
          if (needSize) b.u64(e.size);
          if (needComp) b.u64(e.compressedSize);
          if (needOffset) b.u64(e.offset);
        }
        await put(b.u8);
      }
      const cdSize = pos - cdStart;
      const count = central.length;
      const zip64End = count >= entryLimit || cdStart >= limit || cdSize >= limit;
      if (zip64End) {
        anyZip64 = true;
        const recordAt = pos;
        const r = new Bytes(56 + 20);
        r.u32(SIG_ZIP64_EOCD).u64(44).u16(VERSION_ZIP64).u16(VERSION_ZIP64).u32(0).u32(0)
          .u64(count).u64(count).u64(cdSize).u64(cdStart);
        r.u32(SIG_ZIP64_LOCATOR).u32(0).u64(recordAt).u32(1);
        await put(r.u8);
      }
      const eocd = new Bytes(22);
      eocd.u32(SIG_EOCD).u16(0).u16(0)
        .u16(zip64End ? LIMIT16 : count).u16(zip64End ? LIMIT16 : count)
        .u32(zip64End ? LIMIT32 : cdSize).u32(zip64End ? LIMIT32 : cdStart).u16(0);
      await put(eocd.u8);
      return { entries: count, size: pos, zip64: anyZip64 };
    }

    return {
      addFile,
      finish,
      get position() {
        return pos;
      },
      get count() {
        return central.length;
      }
    };
  }

  /**
   * Writes a whole case folder.
   * @param {object} args
   *   sink        seekable output (see createZipWriter)
   *   rootName    name of the single top folder inside the archive (the case folder name)
   *   files       [{ path (relative to the case folder), file: Blob/File }] – excluded ones are skipped
   *   signal      AbortSignal
   *   onProgress  ({ done, total, bytesDone, bytesTotal, path }) after every file and piece
   * @returns {Promise<{ entries, size, zip64, bytesIn, skipped: [path] }>}
   */
  async function writeCaseZip({ sink, rootName, files, signal, onProgress, writerOptions } = {}) {
    const top = entryName(rootName);
    const list = (Array.isArray(files) ? files : []).filter((f) => f && f.file && !isExcludedFromZip(f.path));
    const skipped = (Array.isArray(files) ? files : []).filter((f) => f && isExcludedFromZip(f.path)).map((f) => f.path);
    const total = list.length;
    const bytesTotal = list.reduce((s, f) => s + (Number(f.file.size) || 0), 0);
    let done = 0;
    let bytesDone = 0;
    const report = (path) => {
      if (typeof onProgress === 'function') onProgress({ done, total, bytesDone, bytesTotal, path });
    };
    const zip = createZipWriter(sink, writerOptions);
    for (const f of list) {
      const path = `${top}/${entryName(f.path)}`;
      report(f.path);
      await zip.addFile(path, f.file, {
        signal,
        onBytes: (n) => {
          bytesDone += n;
          report(f.path);
        }
      });
      done += 1;
    }
    report('');
    const res = await zip.finish();
    return { ...res, bytesIn: bytesDone, skipped };
  }

  /** Paths sorted as a person reads them (Turkish collation, numbers by value). */
  function sortZipPaths(items, key = (x) => x.path) {
    const coll = new Intl.Collator('tr', { numeric: true, sensitivity: 'base' });
    return [...items].sort((a, b) => coll.compare(key(a), key(b)));
  }

  const exported = {
    crc32Update,
    zipFileName,
    numberedName,
    isExcludedFromZip,
    compressionFor,
    dosDateTime,
    createZipWriter,
    writeCaseZip,
    sortZipPaths
  };

  ns.zipWriter = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
