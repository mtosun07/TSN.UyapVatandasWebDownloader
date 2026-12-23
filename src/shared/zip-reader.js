/**
 * Reads files out of a ZIP archive held in memory, with the browser's own decompression
 * (DecompressionStream, "deflate-raw"); no library is needed.
 *
 * Used for UYAP documents (a UDF file is a ZIP archive) and, later, for archives among the
 * attachments. Nothing in an archive is ever run; only the bytes of the requested entries are read.
 *
 * Safety limits (an archive is data from outside):
 *  - the central directory is the only source of entry names and positions;
 *  - an entry's uncompressed size may not exceed `maxEntrySize`, and inflating stops as soon as the
 *    output grows past the size the directory states (a "ZIP bomb" cannot fill the memory);
 *  - encrypted entries and methods other than "stored" and "deflate" are refused.
 *
 * Pure apart from DecompressionStream, so it runs in Node as well as in an extension page.
 */
(function initKatipZipReader(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const SIG_LOCAL = 0x04034b50;
  const SIG_CENTRAL = 0x02014b50;
  const SIG_EOCD = 0x06054b50;
  const SIG_ZIP64_EOCD = 0x06064b50;
  const SIG_ZIP64_LOCATOR = 0x07064b50;
  const SIG_DATA_DESCRIPTOR = 0x08074b50;
  // An archive without a central directory is read whole to list it, up to this size.
  const SCAN_WHOLE_MAX = 64 * 1024 * 1024;

  const METHOD_STORE = 0;
  const METHOD_DEFLATE = 8;

  const DEFAULT_LIMITS = Object.freeze({
    maxEntries: 10000,
    maxEntrySize: 200 * 1024 * 1024
  });

  function fail(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw fail('ZIP verisi okunamadı.', 'ZIP_INVALID');
  }

  function u16(b, o) {
    return b[o] | (b[o + 1] << 8);
  }

  function u32(b, o) {
    return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000;
  }

  function u64(b, o) {
    return u32(b, o) + u32(b, o + 4) * 0x100000000;
  }

  /**
   * Code page 857, what a Turkish Windows writes names in when the UTF-8 flag is not set (its box and most
   * accented letters stand where the ZIP default 437 has them; ı, İ, ş, ğ only in this one).
   */
  const CP857_HIGH =
    'ÇüéâäàåçêëèïîıÄÅÉæÆôöòûùİÖÜø£ØŞşáíóúñÑĞğ¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ºªÊËÈ\ufffdÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµ\ufffd×ÚÛÙìÿ¯´\u00ad±\ufffd¾¶§÷¸°¨·¹³²■\u00a0';

  function decodeName(bytes, utf8) {
    if (utf8) return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    let ascii = true;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] > 0x7f) { ascii = false; break; }
    if (ascii) return String.fromCharCode(...bytes);
    // Many Turkish tools write UTF-8 without setting the flag: prefer it when it decodes cleanly.
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      let s = '';
      for (const c of bytes) s += c < 0x80 ? String.fromCharCode(c) : CP857_HIGH[c - 0x80];
      return s;
    }
  }

  function findEocd(b) {
    const min = Math.max(0, b.length - 22 - 0xffff);
    for (let i = b.length - 22; i >= min; i--) {
      if (u32(b, i) === SIG_EOCD) return i;
    }
    return -1;
  }

  /**
   * Lists the entries of an archive from its central directory.
   * @returns {{name:string, dir:boolean, method:number, encrypted:boolean, compressedSize:number,
   *   size:number, crc:number, localOffset:number}[]}
   */
  /**
   * Reads the end-of-central-directory record from the last bytes of an archive.
   * @param {Uint8Array} b         the archive's tail (or the whole archive)
   * @param {number} base          absolute offset of b[0] in the archive
   * @param {number} total         archive size
   * @returns {{count:number, cdSize:number, cdOffset:number, zip64At:number}} zip64At ≥ 0 when the
   *   ZIP64 record lies before `base` and must be read separately (then the other fields are 32-bit)
   */
  function locateDirectory(b, base, total) {
    if (total < 22) throw fail('Dosya bir ZIP arşivi değil.', 'ZIP_INVALID');
    const eocd = findEocd(b);
    if (eocd < 0) throw fail('ZIP arşivinin dizini bulunamadı.', 'ZIP_INVALID');
    let count = u16(b, eocd + 10);
    let cdSize = u32(b, eocd + 12);
    let cdOffset = u32(b, eocd + 16);
    let zip64At = -1;
    const loc = eocd - 20;
    if ((count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) && loc >= 0 && u32(b, loc) === SIG_ZIP64_LOCATOR) {
      const z64 = u64(b, loc + 8);
      if (z64 >= base && z64 - base + 56 <= b.length && u32(b, z64 - base) === SIG_ZIP64_EOCD) {
        ({ count, cdSize, cdOffset } = readZip64Record(b, z64 - base));
      } else if (z64 < base) zip64At = z64;
    }
    return { count, cdSize, cdOffset, zip64At };
  }

  function readZip64Record(b, at) {
    if (at + 56 > b.length || u32(b, at) !== SIG_ZIP64_EOCD) throw fail('ZIP arşivinin dizini bozuk.', 'ZIP_INVALID');
    return { count: u64(b, at + 32), cdSize: u64(b, at + 40), cdOffset: u64(b, at + 48) };
  }

  /** Parses `count` central directory records from `b` (the directory's bytes). */
  function parseDirectory(b, count, limits = DEFAULT_LIMITS) {
    const lim = { ...DEFAULT_LIMITS, ...limits };
    if (count > lim.maxEntries) throw fail('ZIP arşivinde çok fazla dosya var.', 'ZIP_LIMIT');
    let p = 0;
    const entries = [];
    for (let i = 0; i < count; i++) {
      if (p + 46 > b.length || u32(b, p) !== SIG_CENTRAL) throw fail('ZIP arşivinin dizini bozuk.', 'ZIP_INVALID');
      const flags = u16(b, p + 8);
      const method = u16(b, p + 10);
      const crc = u32(b, p + 16);
      let compressedSize = u32(b, p + 20);
      let size = u32(b, p + 24);
      const nameLen = u16(b, p + 28);
      const extraLen = u16(b, p + 30);
      const commentLen = u16(b, p + 32);
      let localOffset = u32(b, p + 42);
      const name = decodeName(b.subarray(p + 46, p + 46 + nameLen), (flags & 0x0800) !== 0);
      // ZIP64 extra field: the 64-bit values come in this order, only for fields that are 0xffffffff.
      let e = p + 46 + nameLen;
      const eEnd = e + extraLen;
      if (eEnd + commentLen > b.length) throw fail('ZIP arşivinin dizini bozuk.', 'ZIP_INVALID');
      // A value past the end of its field is no number, and would switch the limits on the sizes off
      const wide = (q, end) => {
        const v = q + 8 <= end ? u64(b, q) : NaN;
        if (!Number.isSafeInteger(v)) throw fail('ZIP arşivinin dizini bozuk.', 'ZIP_INVALID');
        return v;
      };
      while (e + 4 <= eEnd) {
        const id = u16(b, e);
        const len = u16(b, e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          const end = Math.min(eEnd, q + len);
          if (size === 0xffffffff) { size = wide(q, end); q += 8; }
          if (compressedSize === 0xffffffff) { compressedSize = wide(q, end); q += 8; }
          if (localOffset === 0xffffffff) { localOffset = wide(q, end); }
        }
        e += 4 + len;
      }
      entries.push({
        name,
        dir: name.endsWith('/'),
        method,
        encrypted: (flags & 0x0001) !== 0,
        compressedSize,
        size,
        crc,
        localOffset
      });
      p = eEnd + commentLen;
    }
    // More records than the archive's end tells: files that would not be listed at all
    if (p + 4 <= b.length && u32(b, p) === SIG_CENTRAL) entries.cut = true;
    return entries;
  }

  /**
   * Lists the entries of an archive without a central directory from its local headers, front to
   * back, as a streaming reader (UYAP's own editor) does. Some UDFs from UYAP end right after
   * their last entry. An entry whose sizes follow its data (flag bit 3) ends where a data
   * descriptor with the matching compressed size stands.
   */
  function scanLocalEntries(b, limits = DEFAULT_LIMITS) {
    const lim = { ...DEFAULT_LIMITS, ...limits };
    const entries = [];
    let p = 0;
    while (p + 30 <= b.length && u32(b, p) === SIG_LOCAL) {
      if (entries.length >= lim.maxEntries) throw fail('ZIP arşivinde çok fazla dosya var.', 'ZIP_LIMIT');
      const flags = u16(b, p + 6);
      const method = u16(b, p + 8);
      let crc = u32(b, p + 14);
      let compressedSize = u32(b, p + 18);
      let size = u32(b, p + 22);
      const nameLen = u16(b, p + 26);
      const extraLen = u16(b, p + 28);
      const start = p + 30 + nameLen + extraLen;
      if (start > b.length) break;
      const name = decodeName(b.subarray(p + 30, p + 30 + nameLen), (flags & 0x0800) !== 0);
      let next;
      if (flags & 0x0008) {
        let q = start;
        let found = -1;
        for (; q + 16 <= b.length; q++) {
          if (u32(b, q) === SIG_DATA_DESCRIPTOR && u32(b, q + 8) === q - start) {
            found = q;
            break;
          }
        }
        if (found < 0) break; // the last entry is cut off: the entries before it are listed
        crc = u32(b, found + 4);
        compressedSize = u32(b, found + 8);
        size = u32(b, found + 12);
        next = found + 16;
      } else {
        next = start + compressedSize;
        if (next > b.length) break;
      }
      entries.push({ name, dir: name.endsWith('/'), method, encrypted: (flags & 0x0001) !== 0, compressedSize, size, crc, localOffset: p });
      p = next;
    }
    if (!entries.length) throw fail('ZIP arşivinin dizini bulunamadı.', 'ZIP_INVALID');
    // Something of the archive is after the last entry that could be read: an entry that is cut off
    if (p < b.length && !(p + 4 <= b.length && u32(b, p) === SIG_CENTRAL)) entries.cut = true;
    return entries;
  }

  /**
   * Lists the entries of an archive from its central directory (from the local headers when the
   * archive has none).
   * @returns {{name:string, dir:boolean, method:number, encrypted:boolean, compressedSize:number,
   *   size:number, crc:number, localOffset:number}[]}
   */
  function listZipEntries(input, limits = DEFAULT_LIMITS) {
    const b = toBytes(input);
    if (b.length >= 30 && u32(b, 0) === SIG_LOCAL && findEocd(b) < 0) return scanLocalEntries(b, limits);
    let { count, cdSize, cdOffset, zip64At } = locateDirectory(b, 0, b.length);
    if (zip64At >= 0) ({ count, cdSize, cdOffset } = readZip64Record(b, zip64At));
    if (cdOffset + cdSize > b.length) throw fail('ZIP arşivi eksik ya da bozuk.', 'ZIP_INVALID');
    return parseDirectory(b.subarray(cdOffset, cdOffset + cdSize), count, limits);
  }

  /**
   * Why a reader that goes through the archive front to back (UYAP's own editor) could see other files
   * than the directory at its end tells, '' when it could not: names given twice, a local header of
   * another name or size, an entry that no directory record tells.
   */
  function directoryDisagreement(input) {
    const b = toBytes(input);
    const entries = listZipEntries(b);
    if (entries.cut) return 'arşivin sonu eksik';
    if (new Set(entries.map((e) => e.name)).size !== entries.length) return 'aynı adla birden çok dosya var';
    let at = 0;
    for (const e of [...entries].sort((x, y) => x.localOffset - y.localOffset)) {
      const o = e.localOffset;
      if (o + 30 > b.length || u32(b, o) !== SIG_LOCAL) return 'arşiv dizini dosyalarla uyuşmuyor';
      // Between two entries only a data descriptor (at most 24 bytes) may stand
      if (o < at || o - at > 24) return 'arşiv dizininde gösterilmeyen veri var';
      const flags = u16(b, o + 6);
      const nameLen = u16(b, o + 26);
      if (decodeName(b.subarray(o + 30, o + 30 + nameLen), (flags & 0x0800) !== 0) !== e.name) return 'arşiv dizinindeki ad dosyanınkinden farklı';
      // Read as stored by one and unpacked by the other, the same bytes are two different files
      if (u16(b, o + 8) !== e.method || Boolean(flags & 0x0001) !== e.encrypted) return 'arşiv dizinindeki sıkıştırma yöntemi dosyanınkinden farklı';
      const packed = u32(b, o + 18);
      if (!(flags & 0x0008) && packed !== 0xffffffff && packed !== e.compressedSize) return 'arşiv dizinindeki boyut dosyanınkinden farklı';
      const told = u32(b, o + 22);
      if (!(flags & 0x0008) && ((told !== 0xffffffff && told !== e.size) || u32(b, o + 14) !== e.crc)) return 'arşiv dizinindeki boyut dosyanınkinden farklı';
      at = o + 30 + nameLen + u16(b, o + 28) + e.compressedSize;
    }
    if (findEocd(b) >= 0) {
      const { cdOffset, zip64At } = locateDirectory(b, 0, b.length);
      if (zip64At < 0 && (cdOffset < at || cdOffset - at > 24)) return 'arşiv dizininde gösterilmeyen veri var';
    }
    return '';
  }

  let crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function inflateRaw(data, expectedSize) {
    if (typeof DecompressionStream !== 'function') throw fail('Bu tarayıcı ZIP açmayı desteklemiyor.', 'ZIP_UNSUPPORTED');
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const reader = stream.getReader();
    const out = new Uint8Array(expectedSize);
    let filled = 0;
    for (;;) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch {
        throw fail('ZIP arşivindeki dosya açılamadı (bozuk veri).', 'ZIP_INVALID');
      }
      if (chunk.done) break;
      const v = chunk.value;
      if (filled + v.length > expectedSize) {
        await reader.cancel().catch(() => {});
        throw fail('ZIP arşivindeki dosya beklenenden büyük.', 'ZIP_LIMIT');
      }
      out.set(v, filled);
      filled += v.length;
    }
    if (filled !== expectedSize) throw fail('ZIP arşivindeki dosya eksik.', 'ZIP_INVALID');
    return out;
  }

  /** Reads one entry's bytes (CRC checked). */
  async function readZipEntry(input, entry, limits = DEFAULT_LIMITS) {
    const b = toBytes(input);
    const lim = { ...DEFAULT_LIMITS, ...limits };
    if (entry.encrypted) throw fail('Şifreli ZIP dosyası açılamaz.', 'ZIP_ENCRYPTED');
    if (entry.size > lim.maxEntrySize) throw fail('ZIP arşivindeki dosya çok büyük.', 'ZIP_LIMIT');
    const o = entry.localOffset;
    if (o + 30 > b.length || u32(b, o) !== SIG_LOCAL) throw fail('ZIP arşivi bozuk.', 'ZIP_INVALID');
    const start = o + 30 + u16(b, o + 26) + u16(b, o + 28);
    const end = start + entry.compressedSize;
    if (end > b.length) throw fail('ZIP arşivi eksik.', 'ZIP_INVALID');
    const data = b.subarray(start, end);
    let out;
    if (entry.method === METHOD_STORE) {
      if (entry.compressedSize !== entry.size) throw fail('ZIP arşivi bozuk.', 'ZIP_INVALID');
      out = data.slice();
    } else if (entry.method === METHOD_DEFLATE) {
      out = await inflateRaw(data, entry.size);
    } else {
      throw fail('ZIP arşivinde desteklenmeyen sıkıştırma yöntemi.', 'ZIP_UNSUPPORTED');
    }
    if (crc32(out) !== entry.crc) throw fail('ZIP arşivindeki dosya bozuk (CRC).', 'ZIP_INVALID');
    return out;
  }

  /** Reads the named entries (exact names); missing ones are left out of the result. */
  async function readZipFiles(input, names, limits) {
    const entries = listZipEntries(input, limits);
    const want = new Set(names);
    const out = {};
    for (const entry of entries) {
      if (!entry.dir && want.has(entry.name)) out[entry.name] = await readZipEntry(input, entry, limits);
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------
  // Reading from a source (a file on disk, read piece by piece): the archive is never held whole.
  // ---------------------------------------------------------------------------------------------

  /**
   * Wraps bytes or a Blob/File as a source: { size, read(start, end) → Promise<Uint8Array> }.
   * A Blob is read in slices, so archives far larger than the memory can be listed and opened.
   */
  function sourceOf(input) {
    if (input && typeof input.read === 'function' && typeof input.size === 'number') return input;
    if (typeof Blob !== 'undefined' && input instanceof Blob) {
      return {
        size: input.size,
        blob: input,
        async read(start, end) {
          return new Uint8Array(await input.slice(start, end).arrayBuffer());
        }
      };
    }
    const b = toBytes(input);
    return {
      size: b.length,
      bytes: b,
      async read(start, end) {
        return b.subarray(start, Math.min(end, b.length));
      }
    };
  }

  /** Same as listZipEntries, for a source. */
  async function listZipEntriesFrom(input, limits = DEFAULT_LIMITS) {
    const src = sourceOf(input);
    if (src.bytes) return listZipEntries(src.bytes, limits);
    const tailLen = Math.min(src.size, 22 + 0xffff + 20 + 56);
    const base = src.size - tailLen;
    const tail = await src.read(base, src.size);
    if (findEocd(tail) < 0 && src.size <= SCAN_WHOLE_MAX) {
      // No central directory: the local headers are read front to back (small archives only).
      const whole = await src.read(0, src.size);
      if (whole.length >= 30 && u32(whole, 0) === SIG_LOCAL) return scanLocalEntries(whole, limits);
    }
    let { count, cdSize, cdOffset, zip64At } = locateDirectory(tail, base, src.size);
    if (zip64At >= 0) ({ count, cdSize, cdOffset } = readZip64Record(await src.read(zip64At, zip64At + 56), 0));
    const lim = { ...DEFAULT_LIMITS, ...limits };
    if (count > lim.maxEntries) throw fail('ZIP arşivinde çok fazla dosya var.', 'ZIP_LIMIT');
    if (cdOffset + cdSize > src.size) throw fail('ZIP arşivi eksik ya da bozuk.', 'ZIP_INVALID');
    return parseDirectory(await src.read(cdOffset, cdOffset + cdSize), count, limits);
  }

  /** Absolute range of an entry's stored data (after its local header). */
  async function dataRange(src, entry) {
    const o = entry.localOffset;
    const head = await src.read(o, o + 30);
    if (head.length < 30 || u32(head, 0) !== SIG_LOCAL) throw fail('ZIP arşivi bozuk.', 'ZIP_INVALID');
    const start = o + 30 + u16(head, 26) + u16(head, 28);
    const end = start + entry.compressedSize;
    if (end > src.size) throw fail('ZIP arşivi eksik.', 'ZIP_INVALID');
    return { start, end };
  }

  /** Same as readZipEntry, for a source (only this entry's bytes are read). */
  async function readZipEntryFrom(input, entry, limits = DEFAULT_LIMITS) {
    const src = sourceOf(input);
    if (src.bytes) return readZipEntry(src.bytes, entry, limits);
    const lim = { ...DEFAULT_LIMITS, ...limits };
    if (entry.encrypted) throw fail('Şifreli ZIP dosyası açılamaz.', 'ZIP_ENCRYPTED');
    if (entry.size > lim.maxEntrySize) throw fail('ZIP arşivindeki dosya çok büyük.', 'ZIP_LIMIT');
    const { start, end } = await dataRange(src, entry);
    const data = await src.read(start, end);
    let out;
    if (entry.method === METHOD_STORE) {
      if (entry.compressedSize !== entry.size) throw fail('ZIP arşivi bozuk.', 'ZIP_INVALID');
      out = data.slice();
    } else if (entry.method === METHOD_DEFLATE) out = await inflateRaw(data, entry.size);
    else throw fail('ZIP arşivinde desteklenmeyen sıkıştırma yöntemi.', 'ZIP_UNSUPPORTED');
    if (crc32(out) !== entry.crc) throw fail('ZIP arşivindeki dosya bozuk (CRC).', 'ZIP_INVALID');
    return out;
  }

  function crcUpdate(c, bytes) {
    if (!crcTable) crc32(new Uint8Array(0));
    for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return c;
  }

  /**
   * Opens an entry as a stream of its uncompressed bytes, for entries too large to hold in memory
   * (written straight to disk). The stream errors when the data is longer or shorter than the
   * directory states or the CRC does not match, so a damaged entry never ends as a "complete" file.
   */
  async function openZipEntryStream(input, entry) {
    const src = sourceOf(input);
    if (entry.encrypted) throw fail('Şifreli ZIP dosyası açılamaz.', 'ZIP_ENCRYPTED');
    if (entry.method !== METHOD_STORE && entry.method !== METHOD_DEFLATE) throw fail('ZIP arşivinde desteklenmeyen sıkıştırma yöntemi.', 'ZIP_UNSUPPORTED');
    const { start, end } = await dataRange(src, entry);
    const CHUNK = 4 * 1024 * 1024;
    let pos = start;
    let raw = new ReadableStream({
      async pull(controller) {
        if (pos >= end) {
          controller.close();
          return;
        }
        const next = Math.min(end, pos + CHUNK);
        controller.enqueue((await src.read(pos, next)).slice());
        pos = next;
      }
    });
    if (entry.method === METHOD_DEFLATE) {
      if (typeof DecompressionStream !== 'function') throw fail('Bu tarayıcı ZIP açmayı desteklemiyor.', 'ZIP_UNSUPPORTED');
      raw = raw.pipeThrough(new DecompressionStream('deflate-raw'));
    }
    let crc = 0xffffffff;
    let seen = 0;
    return raw.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          seen += chunk.length;
          if (seen > entry.size) {
            controller.error(fail('ZIP arşivindeki dosya beklenenden büyük.', 'ZIP_LIMIT'));
            return;
          }
          crc = crcUpdate(crc, chunk);
          controller.enqueue(chunk);
        },
        flush(controller) {
          if (seen !== entry.size) controller.error(fail('ZIP arşivindeki dosya eksik.', 'ZIP_INVALID'));
          else if (((crc ^ 0xffffffff) >>> 0) !== entry.crc) controller.error(fail('ZIP arşivindeki dosya bozuk (CRC).', 'ZIP_INVALID'));
        }
      })
    );
  }

  const exported = {
    listZipEntries,
    directoryDisagreement,
    readZipEntry,
    readZipFiles,
    sourceOf,
    listZipEntriesFrom,
    readZipEntryFrom,
    openZipEntryStream,
    crc32,
    ZIP_READ_LIMITS: DEFAULT_LIMITS
  };
  ns.zipReader = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
