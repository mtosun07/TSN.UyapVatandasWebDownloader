/**
 * Reads a TrueType font and writes a subset of it, for embedding text in generated PDF files.
 *
 * Only what PDF embedding needs is read: the character map (cmap formats 4 and 12), advance widths
 * (hmtx), vertical metrics (hhea, OS/2), the bounding box (head), underline values (post) and glyph
 * outlines (loca/glyf). The subset keeps the glyph numbering of the font (so a PDF can use the font's
 * own glyph IDs with an identity mapping): outlines of glyphs that are not used are left empty, the
 * outlines of used glyphs (and of the parts composite glyphs are built from) are copied unchanged.
 * Hinting tables and the character map are kept (some PDF readers look for it); the naming table
 * and glyph names are not needed in a PDF and are left out.
 *
 * The font files themselves are shipped unmodified (SIL Open Font License); subsetting only happens
 * inside the generated document.
 *
 * Pure: runs in Node and in extension pages.
 */
(function initKatipTtf(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  function fail(message) {
    const err = new Error(message);
    err.code = 'FONT_INVALID';
    return err;
  }

  function reader(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      u8: (o) => dv.getUint8(o),
      u16: (o) => dv.getUint16(o),
      i16: (o) => dv.getInt16(o),
      u32: (o) => dv.getUint32(o),
      i32: (o) => dv.getInt32(o)
    };
  }

  function parseTrueType(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const r = reader(bytes);
    const version = r.u32(0);
    if (version !== 0x00010000 && version !== 0x74727565) throw fail('Yazı tipi TrueType değil.');
    const numTables = r.u16(4);
    const tables = {};
    for (let i = 0; i < numTables; i++) {
      const o = 12 + i * 16;
      const tag = String.fromCharCode(r.u8(o), r.u8(o + 1), r.u8(o + 2), r.u8(o + 3));
      tables[tag] = { offset: r.u32(o + 8), length: r.u32(o + 12) };
    }
    for (const t of ['head', 'hhea', 'hmtx', 'maxp', 'cmap', 'loca', 'glyf']) {
      if (!tables[t]) throw fail(`Yazı tipinde ${t} tablosu yok.`);
    }
    const head = tables.head.offset;
    const unitsPerEm = r.u16(head + 18);
    const bbox = [r.i16(head + 36), r.i16(head + 38), r.i16(head + 40), r.i16(head + 42)];
    const indexToLocFormat = r.i16(head + 50);
    const hhea = tables.hhea.offset;
    const ascent = r.i16(hhea + 4);
    const descent = r.i16(hhea + 6);
    const lineGap = r.i16(hhea + 8);
    const numHMetrics = r.u16(hhea + 34);
    const numGlyphs = r.u16(tables.maxp.offset + 4);

    let capHeight = ascent;
    let weightClass = 400;
    if (tables['OS/2']) {
      const os2 = tables['OS/2'].offset;
      weightClass = r.u16(os2 + 4);
      if (r.u16(os2) >= 2 && tables['OS/2'].length >= 90) capHeight = r.i16(os2 + 88);
    }
    let italicAngle = 0;
    let underlinePosition = -Math.round(unitsPerEm * 0.1);
    let underlineThickness = Math.round(unitsPerEm * 0.05);
    let isFixedPitch = false;
    if (tables.post) {
      const post = tables.post.offset;
      italicAngle = r.i32(post + 4) / 65536;
      underlinePosition = r.i16(post + 8);
      underlineThickness = r.i16(post + 10);
      isFixedPitch = r.u32(post + 12) !== 0;
    }

    // Advance widths
    const hmtx = tables.hmtx.offset;
    const advances = new Uint16Array(numGlyphs);
    let last = 0;
    for (let g = 0; g < numGlyphs; g++) {
      if (g < numHMetrics) last = r.u16(hmtx + g * 4);
      advances[g] = last;
    }

    // Character map: prefer a Unicode full-repertoire table (format 12), else BMP (format 4).
    const cmapOff = tables.cmap.offset;
    const nSub = r.u16(cmapOff + 2);
    let fmt4 = -1;
    let fmt12 = -1;
    for (let i = 0; i < nSub; i++) {
      const pid = r.u16(cmapOff + 4 + i * 8);
      const eid = r.u16(cmapOff + 6 + i * 8);
      const off = cmapOff + r.u32(cmapOff + 8 + i * 8);
      const fmt = r.u16(off);
      const unicode = pid === 0 || (pid === 3 && (eid === 1 || eid === 10));
      if (!unicode) continue;
      if (fmt === 12 && fmt12 < 0) fmt12 = off;
      if (fmt === 4 && fmt4 < 0) fmt4 = off;
    }
    const cmap = new Map();
    if (fmt12 >= 0) {
      const nGroups = r.u32(fmt12 + 12);
      for (let i = 0; i < nGroups; i++) {
        const o = fmt12 + 16 + i * 12;
        const start = r.u32(o);
        const end = r.u32(o + 4);
        const gid = r.u32(o + 8);
        for (let c = start; c <= end && c - start < 0x10000; c++) cmap.set(c, gid + (c - start));
      }
    } else if (fmt4 >= 0) {
      const segX2 = r.u16(fmt4 + 6);
      const ends = fmt4 + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = r.u16(ends + s * 2);
        const start = r.u16(starts + s * 2);
        const delta = r.i16(deltas + s * 2);
        const rangeOff = r.u16(ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g;
          if (rangeOff === 0) g = (c + delta) & 0xffff;
          else {
            const go = ranges + s * 2 + rangeOff + (c - start) * 2;
            g = r.u16(go);
            if (g !== 0) g = (g + delta) & 0xffff;
          }
          if (g) cmap.set(c, g);
        }
      }
    } else {
      throw fail('Yazı tipinde Unicode karakter tablosu yok.');
    }

    function locaOffset(g) {
      const loca = tables.loca.offset;
      return indexToLocFormat === 0 ? r.u16(loca + g * 2) * 2 : r.u32(loca + g * 4);
    }

    /** Glyph IDs a composite glyph is built from. */
    function components(g) {
      const start = locaOffset(g);
      const end = locaOffset(g + 1);
      if (end <= start) return [];
      const go = tables.glyf.offset + start;
      if (r.i16(go) >= 0) return [];
      const out = [];
      let p = go + 10;
      for (;;) {
        const flags = r.u16(p);
        out.push(r.u16(p + 2));
        p += 4;
        p += flags & 0x0001 ? 4 : 2; // ARG_1_AND_2_ARE_WORDS
        if (flags & 0x0008) p += 2; // WE_HAVE_A_SCALE
        else if (flags & 0x0040) p += 4; // X_AND_Y_SCALE
        else if (flags & 0x0080) p += 8; // TWO_BY_TWO
        if (!(flags & 0x0020)) break; // MORE_COMPONENTS
      }
      return out;
    }

    function tableBytes(tag) {
      const t = tables[tag];
      return t ? bytes.subarray(t.offset, t.offset + t.length) : null;
    }

    /**
     * A copy of the font in which only the given glyphs (plus .notdef and composite parts) keep
     * their outlines. Glyph numbering is unchanged.
     */
    function subset(glyphIds) {
      const keep = new Set([0]);
      const queue = [...glyphIds].filter((g) => g >= 0 && g < numGlyphs);
      while (queue.length) {
        const g = queue.pop();
        if (keep.has(g) && g !== 0) continue;
        keep.add(g);
        for (const c of components(g)) if (!keep.has(c)) queue.push(c);
      }
      // glyf + loca (long offsets)
      const pieces = [];
      const loca = new Uint8Array((numGlyphs + 1) * 4);
      const lv = new DataView(loca.buffer);
      let pos = 0;
      for (let g = 0; g < numGlyphs; g++) {
        lv.setUint32(g * 4, pos);
        if (keep.has(g)) {
          const s = locaOffset(g);
          const e = locaOffset(g + 1);
          if (e > s) {
            const piece = bytes.subarray(tables.glyf.offset + s, tables.glyf.offset + e);
            pieces.push(piece);
            pos += piece.length;
            if (pos % 4) {
              const pad = 4 - (pos % 4);
              pieces.push(new Uint8Array(pad));
              pos += pad;
            }
          }
        }
      }
      lv.setUint32(numGlyphs * 4, pos);
      const glyf = new Uint8Array(pos);
      let q = 0;
      for (const p of pieces) {
        glyf.set(p, q);
        q += p.length;
      }
      const headCopy = tableBytes('head').slice();
      new DataView(headCopy.buffer).setUint32(8, 0); // checkSumAdjustment, set below
      new DataView(headCopy.buffer).setInt16(50, 1); // long loca
      const out = {
        head: headCopy,
        hhea: tableBytes('hhea'),
        maxp: tableBytes('maxp'),
        hmtx: tableBytes('hmtx'),
        loca,
        glyf
      };
      for (const t of ['cmap', 'cvt ', 'fpgm', 'prep', 'OS/2', 'post']) {
        const b = tableBytes(t);
        if (b) out[t] = t === 'post' ? postFormat3(b) : b;
      }
      return writeFont(out);
    }

    return {
      unitsPerEm,
      ascent,
      descent,
      lineGap,
      capHeight,
      bbox,
      italicAngle,
      isFixedPitch,
      weightClass,
      underlinePosition,
      underlineThickness,
      numGlyphs,
      glyphOf: (cp) => cmap.get(cp) || 0,
      hasGlyph: (cp) => cmap.has(cp),
      advance: (g) => advances[g] || 0,
      subset
    };
  }

  /** post table without glyph names (format 3): names are not needed in a PDF. */
  function postFormat3(post) {
    const b = post.slice(0, 32);
    new DataView(b.buffer).setUint32(0, 0x00030000);
    return b;
  }

  function checksum(b) {
    const padded = b.length % 4 ? (() => { const x = new Uint8Array(b.length + (4 - (b.length % 4))); x.set(b); return x; })() : b;
    const dv = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
    let sum = 0;
    for (let i = 0; i < padded.length; i += 4) sum = (sum + dv.getUint32(i)) >>> 0;
    return sum;
  }

  function writeFont(tables) {
    const tags = Object.keys(tables).sort();
    const n = tags.length;
    let entrySelector = 0;
    while (1 << (entrySelector + 1) <= n) entrySelector++;
    const searchRange = (1 << entrySelector) * 16;
    let offset = 12 + n * 16;
    const layout = tags.map((tag) => {
      const data = tables[tag];
      const entry = { tag, data, offset };
      offset += data.length + ((4 - (data.length % 4)) % 4);
      return entry;
    });
    const out = new Uint8Array(offset);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x00010000);
    dv.setUint16(4, n);
    dv.setUint16(6, searchRange);
    dv.setUint16(8, entrySelector);
    dv.setUint16(10, n * 16 - searchRange);
    layout.forEach((e, i) => {
      const o = 12 + i * 16;
      for (let k = 0; k < 4; k++) out[o + k] = e.tag.charCodeAt(k);
      dv.setUint32(o + 4, checksum(e.data));
      dv.setUint32(o + 8, e.offset);
      dv.setUint32(o + 12, e.data.length);
      out.set(e.data, e.offset);
    });
    const headEntry = layout.find((e) => e.tag === 'head');
    if (headEntry) dv.setUint32(headEntry.offset + 8, (0xb1b0afba - checksum(out)) >>> 0);
    return out;
  }

  const exported = { parseTrueType };
  ns.ttf = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
