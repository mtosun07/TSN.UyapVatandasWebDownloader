/**
 * CCITT Group 3 (one- and two-dimensional, ITU-T T.4) and Group 4 (T.6) decoder for bi-level
 * images, as found in scanned and faxed TIFF documents.
 *
 * Used by tiff-pdf.js when a page is stored in many strips: each strip starts a new code sequence,
 * so the strips cannot be handed to the PDF as one CCITT image; the page is decoded and written as
 * one Flate-compressed image instead (in real documents this is about the size of the original).
 *
 * Output rows are packed most significant bit first, 1 = white, 0 = black: the layout of a PDF
 * DeviceGray image with 1 bit per component. Pure; runs in Node and in the extension.
 */
(function initKatipCcitt(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  // run length → code (bit string). Terminating codes 0–63, make-up codes 64–1728, and the
  // extended make-up codes 1792–2560 shared by both colours.
  const WHITE =
    '0:00110101 1:000111 2:0111 3:1000 4:1011 5:1100 6:1110 7:1111 8:10011 9:10100 10:00111 11:01000 ' +
    '12:001000 13:000011 14:110100 15:110101 16:101010 17:101011 18:0100111 19:0001100 20:0001000 ' +
    '21:0010111 22:0000011 23:0000100 24:0101000 25:0101011 26:0010011 27:0100100 28:0011000 ' +
    '29:00000010 30:00000011 31:00011010 32:00011011 33:00010010 34:00010011 35:00010100 36:00010101 ' +
    '37:00010110 38:00010111 39:00101000 40:00101001 41:00101010 42:00101011 43:00101100 44:00101101 ' +
    '45:00000100 46:00000101 47:00001010 48:00001011 49:01010010 50:01010011 51:01010100 52:01010101 ' +
    '53:00100100 54:00100101 55:01011000 56:01011001 57:01011010 58:01011011 59:01001010 60:01001011 ' +
    '61:00110010 62:00110011 63:00110100 64:11011 128:10010 192:010111 256:0110111 320:00110110 ' +
    '384:00110111 448:01100100 512:01100101 576:01101000 640:01100111 704:011001100 768:011001101 ' +
    '832:011010010 896:011010011 960:011010100 1024:011010101 1088:011010110 1152:011010111 ' +
    '1216:011011000 1280:011011001 1344:011011010 1408:011011011 1472:010011000 1536:010011001 ' +
    '1600:010011010 1664:011000 1728:010011011';
  const BLACK =
    '0:0000110111 1:010 2:11 3:10 4:011 5:0011 6:0010 7:00011 8:000101 9:000100 10:0000100 ' +
    '11:0000101 12:0000111 13:00000100 14:00000111 15:000011000 16:0000010111 17:0000011000 ' +
    '18:0000001000 19:00001100111 20:00001101000 21:00001101100 22:00000110111 23:00000101000 ' +
    '24:00000010111 25:00000011000 26:000011001010 27:000011001011 28:000011001100 29:000011001101 ' +
    '30:000001101000 31:000001101001 32:000001101010 33:000001101011 34:000011010010 ' +
    '35:000011010011 36:000011010100 37:000011010101 38:000011010110 39:000011010111 ' +
    '40:000001101100 41:000001101101 42:000011011010 43:000011011011 44:000001010100 ' +
    '45:000001010101 46:000001010110 47:000001010111 48:000001100100 49:000001100101 ' +
    '50:000001010010 51:000001010011 52:000000100100 53:000000110111 54:000000111000 ' +
    '55:000000100111 56:000000101000 57:000001011000 58:000001011001 59:000000101011 ' +
    '60:000000101100 61:000001011010 62:000001100110 63:000001100111 64:0000001111 ' +
    '128:000011001000 192:000011001001 256:000001011011 320:000000110011 384:000000110100 ' +
    '448:000000110101 512:0000001101100 576:0000001101101 640:0000001001010 704:0000001001011 ' +
    '768:0000001001100 832:0000001001101 896:0000001110010 960:0000001110011 1024:0000001110100 ' +
    '1088:0000001110101 1152:0000001110110 1216:0000001110111 1280:0000001010010 ' +
    '1344:0000001010011 1408:0000001010100 1472:0000001010101 1536:0000001011010 ' +
    '1600:0000001011011 1664:0000001100100 1728:0000001100101';
  const EXTENDED =
    '1792:00000001000 1856:00000001100 1920:00000001101 1984:000000010010 2048:000000010011 ' +
    '2112:000000010100 2176:000000010101 2240:000000010110 2304:000000010111 2368:000000011100 ' +
    '2432:000000011101 2496:000000011110 2560:000000011111';

  const PEEK = 13;

  /** Lookup table over the next 13 bits: entry = (length << 16) | (run + 1); 0 = no code. */
  function buildTable(spec) {
    const table = new Int32Array(1 << PEEK);
    for (const item of spec.trim().split(/\s+/)) {
      const [run, code] = item.split(':');
      const len = code.length;
      const base = parseInt(code, 2) << (PEEK - len);
      for (let i = 0; i < 1 << (PEEK - len); i++) table[base | i] = (len << 16) | (Number(run) + 1);
    }
    return table;
  }

  let tables = null;
  function getTables() {
    if (!tables) tables = { white: buildTable(`${WHITE} ${EXTENDED}`), black: buildTable(`${BLACK} ${EXTENDED}`) };
    return tables;
  }

  // Two-dimensional mode codes (7-bit lookup): P 0001, H 001, V0 1, VR1 011, VR2 000011, VR3 0000011,
  // VL1 010, VL2 000010, VL3 0000010, extension 0000001.
  const MODES = [
    ['0001', 'P'],
    ['001', 'H'],
    ['1', 0],
    ['011', 1],
    ['000011', 2],
    ['0000011', 3],
    ['010', -1],
    ['000010', -2],
    ['0000010', -3],
    ['0000001', 'X']
  ];
  const MODE_TABLE = (() => {
    const t = new Array(128).fill(null);
    for (const [code, mode] of MODES) {
      const base = parseInt(code, 2) << (7 - code.length);
      for (let i = 0; i < 1 << (7 - code.length); i++) t[base | i] = { len: code.length, mode };
    }
    return t;
  })();

  function fail(message) {
    const err = new Error(message);
    err.code = 'CCITT_INVALID';
    return err;
  }

  function bitReader(data) {
    let pos = 0; // bit position
    const total = data.length * 8;
    function peek(n) {
      let v = 0;
      for (let i = 0; i < n; i++) {
        const p = pos + i;
        const bit = p < total ? (data[p >> 3] >> (7 - (p & 7))) & 1 : 0;
        v = (v << 1) | bit;
      }
      return v;
    }
    return {
      peek,
      skip(n) {
        pos += n;
      },
      read(n) {
        const v = peek(n);
        pos += n;
        return v;
      },
      alignByte() {
        pos = (pos + 7) & ~7;
      },
      get pos() {
        return pos;
      },
      get done() {
        return pos >= total;
      }
    };
  }

  function readRun(br, table) {
    let run = 0;
    for (;;) {
      const e = table[br.peek(PEEK)];
      if (!e) throw fail('CCITT verisi bozuk (tanınmayan kod).');
      br.skip(e >>> 16);
      const r = (e & 0xffff) - 1;
      run += r;
      if (r < 64) return run;
    }
  }

  /** Skips fill bits and one EOL code (000000000001) if present; true when an EOL was consumed. */
  function skipEol(br) {
    let zeros = 0;
    while (zeros < 64 && br.peek(1) === 0 && !br.done) {
      zeros++;
      br.skip(1);
    }
    if (zeros >= 11 && br.peek(1) === 1) {
      br.skip(1);
      return true;
    }
    // Not an EOL: put the zeros back.
    if (zeros) br.skip(-zeros);
    return false;
  }

  /**
   * @param {Uint8Array} data   compressed bits (fill order 1: most significant bit first)
   * @param {object} p          { width, height, k (−1 = G4, 0 = G3 1-D, >0 = G3 2-D),
   *                              byteAlign (each row starts on a byte), eol (rows may start with EOL) }
   * @returns {Uint8Array} packed rows, 1 = white
   */
  // told.rows: how many rows the data held (the others are left white)
  function decodeCcitt(data, p, told = {}) {
    const { white, black } = getTables();
    const W = p.width;
    const H = p.height;
    const rowBytes = (W + 7) >> 3;
    const out = new Uint8Array(rowBytes * H).fill(0xff);
    const br = bitReader(data);
    let ref = [W, W];
    const cur = [];

    function paintRow(row, changes) {
      const o = row * rowBytes;
      for (let i = 0; i + 1 <= changes.length; i += 2) {
        const a = Math.max(0, Math.min(W, changes[i]));
        const b = Math.max(0, Math.min(W, i + 1 < changes.length ? changes[i + 1] : W));
        for (let x = a; x < b; x++) out[o + (x >> 3)] &= ~(0x80 >> (x & 7));
      }
    }

    function decode1D() {
      cur.length = 0;
      let a0 = 0;
      let color = 0;
      while (a0 < W) {
        const run = readRun(br, color ? black : white);
        a0 += run;
        cur.push(Math.min(a0, W));
        color ^= 1;
      }
    }

    function decode2D() {
      cur.length = 0;
      let a0 = -1;
      let color = 0;
      let base = 0; // first index of ref with ref[base] > a0 (a0 only moves right within a row)
      while (a0 < W) {
        while (base < ref.length && ref[base] <= a0) base++;
        // b1: first change on the reference row right of a0 to the colour opposite a0's colour
        // (even indices are changes to black, odd ones to white).
        const j = (base & 1) === color ? base : base + 1;
        const b1 = j < ref.length ? ref[j] : W;
        const b2 = j + 1 < ref.length ? ref[j + 1] : W;
        const m = MODE_TABLE[br.peek(7)];
        if (!m) throw fail('CCITT verisi bozuk (tanınmayan kip).');
        br.skip(m.len);
        if (m.mode === 'P') {
          a0 = b2;
        } else if (m.mode === 'H') {
          const start = Math.max(0, a0);
          const r1 = readRun(br, color ? black : white);
          const r2 = readRun(br, color ? white : black);
          const a1 = Math.min(W, start + r1);
          const a2 = Math.min(W, a1 + r2);
          cur.push(a1, a2);
          a0 = a2;
        } else if (m.mode === 'X') {
          throw fail('CCITT uzantı kipi desteklenmiyor.');
        } else {
          const a1 = Math.max(0, Math.min(W, b1 + m.mode));
          if (a1 < a0) throw fail('CCITT verisi bozuk (geri giden konum).');
          cur.push(a1);
          a0 = a1;
          color ^= 1;
        }
      }
    }

    told.rows = 0;
    for (let row = 0; row < H; row++) {
      if (br.done) break;
      if (p.byteAlign && p.k >= 0) br.alignByte();
      let twoD = p.k < 0;
      if (p.k >= 0) {
        if (p.eol) skipEol(br);
        if (p.k > 0) twoD = br.read(1) === 0;
      }
      if (p.k < 0 && br.peek(12) === 1) break; // EOFB
      if (twoD) decode2D();
      else decode1D();
      paintRow(row, cur);
      ref = [...cur, W, W];
      told.rows = row + 1;
    }
    return out;
  }

  const exported = { decodeCcitt };
  ns.ccitt = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
