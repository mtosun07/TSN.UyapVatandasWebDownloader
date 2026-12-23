/**
 * TIFF → PDF pages, without a TIFF library.
 *
 * Scanned court documents and faxes are TIFF files; in real UYAP data they are CCITT Group 4
 * (most), CCITT Group 3, uncompressed 1-bit, and LZW-compressed colour with a predictor. The
 * image data is handed to the PDF as it is wherever PDF has the same compression (CCITT G3/G4,
 * JPEG): pages stay as small and sharp as the original, and nothing is decoded in memory. Other
 * compressions (none, LZW, PackBits, Deflate) are decoded and written with Flate.
 *
 * Every page of a multi-page TIFF becomes one PDF page of the image's own size (from its
 * resolution; without a usable resolution the page is fitted to A4). A broken link to a next page
 * (seen in real files) ends the page list with a warning instead of failing. A page in a form this
 * module does not handle is reported (`unsupported`), never guessed.
 *
 * Runs in the extension (PDFLib global) and in Node (tests).
 */
(function initKatipTiffPdf(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function ccitt() {
    if (ns.ccitt) return ns.ccitt;
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require('./ccitt.js');
    throw new Error('ccitt.js yüklenmemiş.');
  }

  function pdfLib(opts) {
    if (opts && opts.PDFLib) return opts.PDFLib;
    if (root.PDFLib) return root.PDFLib;
    throw new Error('PDF kütüphanesi yüklenmemiş.');
  }

  const A4 = { width: 595.28, height: 841.89 };
  const MAX_PAGES = 5000;
  // A small file can tell of pages of any size, all of them the same few bytes: past these it is not opened
  const MAX_PAGE_BYTES = 512 * 1024 * 1024;
  const MAX_FILE_BYTES = 4 * 1024 * 1024 * 1024;
  const MAX_VALUES = 5000000;

  const T = {
    WIDTH: 256,
    HEIGHT: 257,
    BITS: 258,
    COMPRESSION: 259,
    PHOTOMETRIC: 262,
    FILL_ORDER: 266,
    STRIP_OFFSETS: 273,
    SAMPLES: 277,
    ROWS_PER_STRIP: 278,
    STRIP_BYTES: 279,
    XRES: 282,
    YRES: 283,
    PLANAR: 284,
    T4: 292,
    T6: 293,
    RES_UNIT: 296,
    PREDICTOR: 317,
    COLORMAP: 320,
    TILE_WIDTH: 322,
    EXTRA_SAMPLES: 338,
    JPEG_TABLES: 347
  };

  const WANTED = new Set(Object.values(T));
  const LONG_TAGS = new Set([T.STRIP_OFFSETS, T.STRIP_BYTES, T.COLORMAP, T.JPEG_TABLES]);

  const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8 };

  function fail(message, code) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  // -----------------------------------------------------------------------------------------------
  // Reading the file structure
  // -----------------------------------------------------------------------------------------------

  /**
   * @returns {{ pages: object[], warnings: string[] }} pages: one object per image (IFD) with the
   *   tags this module uses
   */
  function parseTiff(input) {
    const b = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (b.length < 8) throw fail('TIFF dosyası okunamadı.', 'TIFF_INVALID');
    const le = b[0] === 0x49 && b[1] === 0x49;
    if (!le && !(b[0] === 0x4d && b[1] === 0x4d)) throw fail('Dosya bir TIFF değil.', 'TIFF_INVALID');
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const u16 = (o) => dv.getUint16(o, le);
    const u32 = (o) => dv.getUint32(o, le);
    const magic = u16(2);
    if (magic === 43) throw fail('BigTIFF biçimi desteklenmiyor.', 'TIFF_UNSUPPORTED');
    if (magic !== 42) throw fail('Dosya bir TIFF değil.', 'TIFF_INVALID');

    function values(type, count, at) {
      const size = TYPE_SIZE[type] || 1;
      const total = size * count;
      const off = total <= 4 ? at : u32(at);
      if (off + total > b.length) return null;
      const out = [];
      for (let i = 0; i < count; i++) {
        const p = off + i * size;
        switch (type) {
          case 3: out.push(u16(p)); break;
          case 4: out.push(u32(p)); break;
          case 5: out.push(u32(p) / (u32(p + 4) || 1)); break;
          case 8: out.push(dv.getInt16(p, le)); break;
          case 9: out.push(dv.getInt32(p, le)); break;
          case 10: out.push(dv.getInt32(p, le) / (dv.getInt32(p + 4, le) || 1)); break;
          case 7:
          case 1:
          case 2:
          case 6:
          default:
            out.push(b[p]);
        }
      }
      return { values: out, offset: off, length: total };
    }

    const pages = [];
    const warnings = [];
    const visited = new Set();
    let read = 0;
    let ifd = u32(4);
    while (ifd !== 0) {
      if (visited.has(ifd) || ifd + 2 > b.length || pages.length >= MAX_PAGES) {
        warnings.push('TIFF dosyasında sonraki sayfanın yeri geçersiz; okunabilen sayfalar alındı.');
        break;
      }
      visited.add(ifd);
      const n = u16(ifd);
      if (ifd + 2 + n * 12 + 4 > b.length) {
        warnings.push('TIFF dosyasında bir sayfa bilgisi eksik; okunabilen sayfalar alındı.');
        break;
      }
      const tags = new Map();
      for (let i = 0; i < n; i++) {
        const at = ifd + 2 + i * 12;
        const tag = u16(at);
        const type = u16(at + 2);
        const count = u32(at + 4);
        if (!WANTED.has(tag) || count > (LONG_TAGS.has(tag) ? 1e6 : 1024)) continue;
        read += count;
        if (read > MAX_VALUES) throw fail('TIFF dosyası, PDF’e çevrilemeyecek kadar çok parçadan oluşuyor.', 'TIFF_LIMIT');
        const v = values(type, count, at + 8);
        if (v) tags.set(tag, v);
      }
      const one = (tag, dflt) => (tags.has(tag) ? tags.get(tag).values[0] : dflt);
      const all = (tag) => (tags.has(tag) ? tags.get(tag).values : null);
      const width = one(T.WIDTH, 0);
      const height = one(T.HEIGHT, 0);
      const spp = one(T.SAMPLES, 1);
      const bitsArr = all(T.BITS) || [1];
      const resUnit = one(T.RES_UNIT, 2);
      const toDpi = (r) => (r && isFinite(r) ? (resUnit === 3 ? r * 2.54 : resUnit === 1 ? 0 : r) : 0);
      const jt = tags.get(T.JPEG_TABLES);
      pages.push({
        width,
        height,
        bits: bitsArr[0],
        samples: spp,
        compression: one(T.COMPRESSION, 1),
        // When not told: libtiff, too, takes fax data as black on white
        photometric: one(T.PHOTOMETRIC, spp >= 3 ? 2 : [2, 3, 4].includes(one(T.COMPRESSION, 1)) ? 0 : 1),
        fillOrder: one(T.FILL_ORDER, 1),
        rowsPerStrip: Math.min(one(T.ROWS_PER_STRIP, height) || height, height),
        stripOffsets: all(T.STRIP_OFFSETS) || [],
        stripBytes: all(T.STRIP_BYTES) || [],
        planar: one(T.PLANAR, 1),
        t4: one(T.T4, 0),
        t6: one(T.T6, 0),
        predictor: one(T.PREDICTOR, 1),
        colormap: all(T.COLORMAP),
        tiled: tags.has(T.TILE_WIDTH),
        extraSamples: all(T.EXTRA_SAMPLES) || [],
        jpegTables: jt ? b.subarray(jt.offset, jt.offset + jt.length) : null,
        xdpi: toDpi(one(T.XRES, 0)),
        ydpi: toDpi(one(T.YRES, 0))
      });
      ifd = u32(ifd + 2 + n * 12);
    }
    if (!pages.length) throw fail('TIFF dosyasında sayfa bulunamadı.', 'TIFF_INVALID');
    return { bytes: b, pages, warnings };
  }

  // -----------------------------------------------------------------------------------------------
  // Decoders (only where PDF has no equivalent filter)
  // -----------------------------------------------------------------------------------------------

  const REVERSE = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let r = 0;
    for (let k = 0; k < 8; k++) if (i & (1 << k)) r |= 1 << (7 - k);
    REVERSE[i] = r;
  }

  function reverseBits(bytes) {
    const out = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) out[i] = REVERSE[bytes[i]];
    return out;
  }

  /** TIFF LZW (MSB first, "early change"), the form TIFF 6.0 writers produce. */
  function lzwDecode(input, expected) {
    const out = new Uint8Array(expected);
    let op = 0;
    const prefix = new Int32Array(4096);
    const suffix = new Uint8Array(4096);
    const first = new Uint8Array(4096);
    const length = new Int32Array(4096);
    for (let i = 0; i < 256; i++) {
      prefix[i] = -1;
      suffix[i] = i;
      first[i] = i;
      length[i] = 1;
    }
    let next = 258;
    let width = 9;
    let bitBuf = 0;
    let bitCount = 0;
    let ip = 0;
    let prev = -1;
    const stack = new Uint8Array(4096);
    const emit = (code) => {
      let n = length[code];
      let c = code;
      for (let i = n - 1; i >= 0; i--) {
        stack[i] = suffix[c];
        c = prefix[c];
      }
      const take = Math.min(n, expected - op);
      out.set(stack.subarray(0, take), op);
      op += take;
    };
    while (op < expected) {
      while (bitCount < width && ip < input.length) {
        bitBuf = (bitBuf << 8) | input[ip++];
        bitCount += 8;
      }
      if (bitCount < width) break;
      const code = (bitBuf >>> (bitCount - width)) & ((1 << width) - 1);
      bitCount -= width;
      bitBuf &= (1 << bitCount) - 1;
      if (code === 257) break; // end of information
      if (code === 256) {
        next = 258;
        width = 9;
        prev = -1;
        continue;
      }
      if (prev === -1) {
        if (code > 255) throw fail('TIFF (LZW) verisi bozuk.', 'TIFF_INVALID');
        emit(code);
        prev = code;
        continue;
      }
      let cur;
      if (code < next) {
        emit(code);
        cur = code;
        if (next < 4096) {
          prefix[next] = prev;
          suffix[next] = first[code];
          first[next] = first[prev];
          length[next] = length[prev] + 1;
          next++;
        }
      } else if (code === next && next < 4096) {
        prefix[next] = prev;
        suffix[next] = first[prev];
        first[next] = first[prev];
        length[next] = length[prev] + 1;
        next++;
        emit(code);
        cur = code;
      } else throw fail('TIFF (LZW) verisi bozuk.', 'TIFF_INVALID');
      prev = cur;
      if (next + 1 >= 1 << width && width < 12) width++;
    }
    return op === expected ? out : out.subarray(0, op);
  }

  function packBitsDecode(input, expected) {
    const out = new Uint8Array(expected);
    let ip = 0;
    let op = 0;
    while (ip < input.length && op < expected) {
      const n = (input[ip++] << 24) >> 24;
      if (n >= 0) {
        const len = Math.min(n + 1, expected - op, input.length - ip);
        out.set(input.subarray(ip, ip + len), op);
        ip += n + 1;
        op += len;
      } else if (n !== -128) {
        const len = Math.min(1 - n, expected - op);
        out.fill(input[ip++], op, op + len);
        op += len;
      }
    }
    return op === expected ? out : out.subarray(0, op);
  }

  /** Unpacks a strip, no further than what the page has room for. */
  async function inflate(input, expected) {
    if (typeof DecompressionStream !== 'function') throw fail('Bu tarayıcı sıkıştırılmış TIFF açmayı desteklemiyor.', 'TIFF_UNSUPPORTED');
    const stream = new Blob([input]).stream().pipeThrough(new DecompressionStream('deflate'));
    const reader = stream.getReader();
    const out = new Uint8Array(expected);
    let filled = 0;
    while (filled < expected) {
      const { done, value } = await reader.read();
      if (done) break;
      const part = value.subarray(0, expected - filled);
      out.set(part, filled);
      filled += part.length;
    }
    if (filled >= expected) await reader.cancel().catch(() => {});
    return out.subarray(0, filled);
  }

  /** Horizontal differencing (predictor 2) for 8-bit samples. */
  function undoPredictor(data, width, rows, spp) {
    const rowLen = width * spp;
    for (let y = 0; y < rows; y++) {
      const o = y * rowLen;
      for (let i = spp; i < rowLen; i++) data[o + i] = (data[o + i] + data[o + i - spp]) & 0xff;
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Page writing
  // -----------------------------------------------------------------------------------------------

  /** Page size in points: the image's own size, or fitted to A4 when the resolution is unusable. */
  function pageSize(pg) {
    const dpiX = pg.xdpi >= 50 && pg.xdpi <= 2400 ? pg.xdpi : 0;
    const dpiY = pg.ydpi >= 50 && pg.ydpi <= 2400 ? pg.ydpi : dpiX;
    if (dpiX && dpiY) {
      const w = (pg.width / dpiX) * 72;
      const h = (pg.height / dpiY) * 72;
      // Sizes from half a page up to A3 are taken as they are.
      if (Math.max(w, h) >= A4.height * 0.5 && Math.max(w, h) <= A4.height * 1.45) return { w, h };
    }
    const landscape = pg.width > pg.height;
    const boxW = landscape ? A4.height : A4.width;
    const boxH = landscape ? A4.width : A4.height;
    const k = Math.min(boxW / pg.width, boxH / pg.height);
    return { w: pg.width * k, h: pg.height * k };
  }

  /** The strips of a page; out.short: some of the page's data is not in the file. */
  function stripRanges(pg, bytes) {
    const out = [];
    // A page in one strip is whole in it, whatever number of rows the file tells for a strip
    if (pg.stripOffsets.length === 1) pg.rowsPerStrip = pg.height;
    const needed = Math.ceil(pg.height / pg.rowsPerStrip);
    for (let i = 0; i < Math.min(needed, pg.stripOffsets.length); i++) {
      const off = pg.stripOffsets[i];
      const len = pg.stripBytes[i] || (pg.stripBytes[i] === undefined || pg.stripOffsets.length === 1 ? bytes.length - off : 0);
      if (off >= bytes.length) break;
      if (!len) {
        // Nothing written for these rows; those after them may be there
        out.short = true;
        out.push(bytes.subarray(0, 0));
        continue;
      }
      if (off + len > bytes.length) out.short = true;
      out.push(bytes.subarray(off, Math.min(bytes.length, off + len)));
    }
    if (out.length < needed) out.short = true;
    return out;
  }

  function supportReason(pg) {
    if (!pg.width || !pg.height) return 'Görüntü boyutu okunamadı.';
    if (pg.tiled) return 'Döşemeli (tiled) TIFF desteklenmiyor.';
    if (pg.planar !== 1 && pg.samples > 1) return 'Düzlemsel (planar) TIFF desteklenmiyor.';
    if (!pg.stripOffsets.length) return 'Görüntü verisi bulunamadı.';
    const c = pg.compression;
    if ([2, 3, 4].includes(c)) return pg.bits === 1 && pg.samples === 1 ? '' : 'Bu CCITT TIFF biçimi desteklenmiyor.';
    if (c === 7) return [1, 3].includes(pg.samples) ? '' : 'Bu JPEG TIFF biçimi desteklenmiyor.';
    if ([1, 5, 8, 32946, 32773].includes(c)) {
      if (pg.photometric === 3) return pg.samples === 1 && (pg.bits === 8 || pg.bits === 4 || pg.bits === 1) ? (pg.colormap ? '' : 'Renk tablosu eksik.') : 'Bu renk paleti biçimi desteklenmiyor.';
      if (pg.bits === 1 && pg.samples === 1) return '';
      if (pg.bits === 8 && [1, 2, 3, 4].includes(pg.samples) && [0, 1, 2].includes(pg.photometric)) return '';
      return 'Bu TIFF renk biçimi desteklenmiyor.';
    }
    if (c === 6) return 'Eski JPEG sıkıştırmalı TIFF desteklenmiyor.';
    return `TIFF sıkıştırma türü (${c}) desteklenmiyor.`;
  }

  /** Builds the image XObjects of one page: [{ ref, rows, y }] (y: first row of the band). */
  async function imagesOfPage(P, ctx, pg, strips) {
    const W = pg.width;
    const bands = [];
    const rowsOf = (i) => Math.max(0, Math.min(pg.rowsPerStrip, pg.height - i * pg.rowsPerStrip));
    const c = pg.compression;

    if ([2, 3, 4].includes(c)) {
      // Polarity (checked against libtiff on real files): CCITT "white" runs are shown white for
      // PhotometricInterpretation 0 and black for 1.
      const inverted = pg.photometric === 1;
      const kParm = c === 2 ? 0 : c === 3 ? (pg.t4 & 1 ? 1 : 0) : -1;
      if (pg.rowsPerStrip >= pg.height) {
        // One code sequence for the page: handed to the PDF as it is.
        const parms = { K: kParm, Columns: W, Rows: pg.height, BlackIs1: inverted };
        if (c === 2 || (c === 3 && pg.t4 & 4)) parms.EncodedByteAlign = true;
        const data = strips[0];
        const stream = ctx.stream(pg.fillOrder === 2 ? reverseBits(data) : data.slice(), {
          Type: 'XObject',
          Subtype: 'Image',
          Width: W,
          Height: pg.height,
          BitsPerComponent: 1,
          ColorSpace: 'DeviceGray',
          Filter: 'CCITTFaxDecode',
          DecodeParms: parms
        });
        bands.push({ ref: ctx.register(stream), rows: pg.height, y: 0 });
        return bands;
      }
      // Many strips: each restarts the code sequence, so the page is decoded and written as one
      // Flate image (about the size of the original for scanned pages).
      const decodeCcitt = ccitt().decodeCcitt;
      const rowBytes = (W + 7) >> 3;
      const bitmap = new Uint8Array(rowBytes * pg.height).fill(inverted ? 0 : 0xff);
      strips.forEach((data, i) => {
        const rows = rowsOf(i);
        if (!rows) return;
        const told = {};
        const dec = decodeCcitt(pg.fillOrder === 2 ? reverseBits(data) : data, { width: W, height: rows, k: kParm, byteAlign: c === 2, eol: c === 3 }, told);
        if (told.rows < rows) strips.short = true;
        bitmap.set(dec, i * pg.rowsPerStrip * rowBytes);
      });
      const dict = { Type: 'XObject', Subtype: 'Image', Width: W, Height: pg.height, BitsPerComponent: 1, ColorSpace: 'DeviceGray' };
      if (inverted) dict.Decode = [1, 0];
      bands.push({ ref: ctx.register(ctx.flateStream(bitmap, dict)), rows: pg.height, y: 0 });
      return bands;
    }

    if (c === 7) {
      const negative = pg.samples === 1 && pg.photometric === 0 ? { Decode: [1, 0] } : {};
      const tables = pg.jpegTables && pg.jpegTables.length > 4 ? pg.jpegTables.subarray(0, pg.jpegTables.length - 2) : null; // without EOI
      strips.forEach((data, i) => {
        const rows = rowsOf(i);
        if (!rows || !data.length) return;
        const jpeg = tables && data[0] === 0xff && data[1] === 0xd8 ? concat([tables, data.subarray(2)]) : data.slice();
        const stream = ctx.stream(jpeg, {
          Type: 'XObject',
          Subtype: 'Image',
          Width: W,
          Height: rows,
          BitsPerComponent: 8,
          ColorSpace: pg.samples === 1 ? 'DeviceGray' : 'DeviceRGB',
          Filter: 'DCTDecode',
          ...negative
        });
        bands.push({ ref: ctx.register(stream), rows, y: i * pg.rowsPerStrip });
      });
      return bands;
    }

    // Decoded forms: the whole page as one image.
    const rowBytes = Math.ceil((W * pg.bits * pg.samples) / 8);
    const total = rowBytes * pg.height;
    const raw = new Uint8Array(total);
    let o = 0;
    for (let i = 0; i < strips.length && o < total; i++) {
      const expected = Math.min(rowBytes * rowsOf(i), total - o);
      const data = pg.fillOrder === 2 ? reverseBits(strips[i]) : strips[i];
      let part;
      if (c === 1 || !data.length) part = data.subarray(0, expected);
      else if (c === 5) part = lzwDecode(data, expected);
      else if (c === 32773) part = packBitsDecode(data, expected);
      else part = await inflate(data, expected);
      if (part.length < expected) strips.short = true;
      raw.set(part.subarray(0, Math.min(part.length, total - o)), o);
      o += expected;
    }
    if (pg.predictor === 2 && pg.bits === 8) undoPredictor(raw, W, pg.height, pg.samples);
    let data = raw;
    let colorSpace;
    let bpc = pg.bits;
    let decode = null;
    if (pg.photometric === 3) {
      const n = 1 << pg.bits;
      const cm = pg.colormap;
      const pal = new Uint8Array(n * 3);
      for (let k = 0; k < n; k++) {
        pal[k * 3] = cm[k] >> 8;
        pal[k * 3 + 1] = cm[n + k] >> 8;
        pal[k * 3 + 2] = cm[2 * n + k] >> 8;
      }
      colorSpace = ['Indexed', 'DeviceRGB', n - 1, P.PDFHexString.of(Array.from(pal, (v) => v.toString(16).padStart(2, '0')).join(''))];
    } else if (pg.samples >= 3) {
      if (pg.samples === 4 || pg.extraSamples.length) {
        // Extra (alpha) samples are left out: documents are printed on white.
        const rgb = new Uint8Array(W * pg.height * 3);
        for (let p = 0, q = 0; q < rgb.length; p += pg.samples, q += 3) {
          rgb[q] = raw[p];
          rgb[q + 1] = raw[p + 1];
          rgb[q + 2] = raw[p + 2];
        }
        data = rgb;
      }
      colorSpace = 'DeviceRGB';
      bpc = 8;
    } else {
      if (pg.samples === 2) {
        const g = new Uint8Array(W * pg.height);
        for (let p = 0, q = 0; q < g.length; p += 2, q++) g[q] = raw[p];
        data = g;
      }
      colorSpace = 'DeviceGray';
      if (pg.photometric === 0) decode = [1, 0];
    }
    const dict = { Type: 'XObject', Subtype: 'Image', Width: W, Height: pg.height, BitsPerComponent: bpc, ColorSpace: colorSpace };
    if (decode) dict.Decode = decode;
    const stream = ctx.flateStream(data, dict);
    bands.push({ ref: ctx.register(stream), rows: pg.height, y: 0 });
    return bands;
  }

  function concat(parts) {
    const len = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }

  /**
   * Adds the pages of a TIFF file to a PDF document.
   * @param {object} pdfDoc    pdf-lib PDFDocument
   * @param {Uint8Array} bytes TIFF file
   * @param {object} opts      { PDFLib?, onUnsupported(pageIndex, reason, pdfDoc) → adds a page }
   * @returns {Promise<{ pages: number, unsupported: { page:number, reason:string }[], warnings: string[] }>}
   */
  async function addTiffPages(pdfDoc, bytes, opts = {}) {
    const P = pdfLib(opts);
    const ctx = pdfDoc.context;
    const parsed = parseTiff(bytes);
    const warnings = [...parsed.warnings];
    const unsupported = [];
    let pages = 0;
    let opened = 0;
    // A page of a few points may name the whole file as its data, in thousands of pages
    let read = 0;
    const mostRead = parsed.bytes.length * 4 + 1024 * 1024;
    for (let i = 0; i < parsed.pages.length; i++) {
      const pg = parsed.pages[i];
      // The page as it is in memory (colours are written out in three bytes)
      const size = Math.ceil((pg.width * Math.max(pg.bits * pg.samples, pg.photometric === 3 ? 8 : 1)) / 8) * pg.height;
      let strips = [];
      const stored = () => {
        strips = stripRanges(pg, parsed.bytes);
        const n = strips.reduce((s, x) => s + x.length, 0);
        if (!n) return 'Görüntü verisi dosyada yok.';
        if (read + n > mostRead) return 'Dosyada aynı veri çok sayıda sayfada yineleniyor.';
        read += n;
        return '';
      };
      const reason = supportReason(pg) || (!(size > 0 && size <= MAX_PAGE_BYTES && opened + size <= MAX_FILE_BYTES) ? 'Görüntü, PDF’e alınamayacak kadar büyük.' : '') || stored();
      if (reason) {
        unsupported.push({ page: i + 1, reason });
        if (typeof opts.onUnsupported === 'function') {
          await opts.onUnsupported(i + 1, reason, pdfDoc);
          pages++;
        }
        continue;
      }
      opened += size;
      let bands;
      try {
        bands = await imagesOfPage(P, ctx, pg, strips);
      } catch (err) {
        const why = (err && err.message) || 'Görüntü verisi okunamadı.';
        unsupported.push({ page: i + 1, reason: why });
        if (typeof opts.onUnsupported === 'function') {
          await opts.onUnsupported(i + 1, why, pdfDoc);
          pages++;
        }
        continue;
      }
      if (strips.short) warnings.push(`${i + 1}. sayfanın görüntü verisi dosyada eksik; sayfanın bir bölümü boş görünebilir.`);
      const { w, h } = pageSize(pg);
      const page = pdfDoc.addPage([w, h]);
      const k = h / pg.height;
      const ops = [];
      bands.forEach((band, j) => {
        const name = page.node.newXObject(`Im${j + 1}`, band.ref);
        const top = band.y * k;
        const bh = band.rows * k;
        ops.push(P.pushGraphicsState(), P.concatTransformationMatrix(w, 0, 0, bh, 0, h - top - bh), P.drawObject(name), P.popGraphicsState());
      });
      page.pushOperators(...ops);
      pages++;
    }
    return { pages, unsupported, warnings };
  }

  const exported = { parseTiff, addTiffPages, lzwDecode, packBitsDecode, pageSize, supportReason };
  ns.tiffPdf = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
