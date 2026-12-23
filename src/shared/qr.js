/**
 * QR code encoder (ISO/IEC 18004), for the verification address UYAP prints on its documents.
 * Byte mode, error correction level M, versions 1–10 (up to 213 bytes, enough for an address).
 * The mask with the lowest penalty is chosen, as the standard describes.
 *
 * encodeQr(text) → { size, modules } where modules[y][x] is true for a dark module (no quiet zone).
 *
 * Pure: runs in Node and in extension pages.
 */
(function initKatipQr(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  // Level M: [ec codewords per block, [blocks, data codewords]...]
  const BLOCKS_M = [
    null,
    [10, [1, 16]],
    [16, [1, 28]],
    [26, [1, 44]],
    [18, [2, 32]],
    [24, [2, 43]],
    [16, [4, 27]],
    [18, [4, 31]],
    [22, [2, 38], [2, 39]],
    [22, [3, 36], [2, 37]],
    [26, [4, 43], [1, 44]]
  ];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  const REMAINDER = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
  const EC_BITS_M = 0;

  function dataCapacity(v) {
    const [, ...groups] = BLOCKS_M[v];
    return groups.reduce((s, [n, d]) => s + n * d, 0);
  }

  // GF(256) with polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGf() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    return a && b ? EXP[LOG[a] + LOG[b]] : 0;
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], EXP[i]);
      }
      poly = next;
    }
    return poly;
  }

  function rsRemainder(data, degree) {
    const gen = rsGenerator(degree);
    const res = new Array(degree).fill(0);
    for (const b of data) {
      const factor = b ^ res.shift();
      res.push(0);
      for (let i = 0; i < degree; i++) res[i] ^= gfMul(gen[i + 1], factor);
    }
    return res;
  }

  function encodeData(bytes, version) {
    const bits = [];
    const push = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    push(0b0100, 4);
    push(bytes.length, version < 10 ? 8 : 16);
    for (const b of bytes) push(b, 8);
    const capBits = dataCapacity(version) * 8;
    push(0, Math.min(4, capBits - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let k = 0; k < 8; k++) v = (v << 1) | bits[i + k];
      data.push(v);
    }
    for (let pad = 0xec; data.length < dataCapacity(version); pad = pad === 0xec ? 0x11 : 0xec) data.push(pad);
    // Blocks and interleaving
    const [ec, ...groups] = BLOCKS_M[version];
    const blocks = [];
    let p = 0;
    for (const [n, d] of groups) {
      for (let i = 0; i < n; i++) {
        const dataBlock = data.slice(p, p + d);
        p += d;
        blocks.push({ data: dataBlock, ec: rsRemainder(dataBlock, ec) });
      }
    }
    const out = [];
    const maxData = Math.max(...blocks.map((b) => b.data.length));
    for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
    for (let i = 0; i < ec; i++) for (const b of blocks) out.push(b.ec[i]);
    return out;
  }

  function bchFormat(mask) {
    const data = (EC_BITS_M << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }

  function bchVersion(version) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    return (version << 12) | rem;
  }

  const MASKS = [
    (x, y) => (x + y) % 2 === 0,
    (x, y) => y % 2 === 0,
    (x) => x % 3 === 0,
    (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
  ];

  function buildMatrix(version, codewords, mask) {
    const size = version * 4 + 17;
    const m = Array.from({ length: size }, () => new Array(size).fill(false));
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => {
      m[y][x] = dark;
      fn[y][x] = true;
    };
    // Finder patterns and separators
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          set(x, y, d !== 2 && d !== 4);
        }
      }
    }
    // Alignment patterns
    const al = ALIGN[version];
    for (const ay of al) {
      for (const ax of al) {
        if ((ax === 6 && ay === 6) || (ax === 6 && ay === size - 7) || (ax === size - 7 && ay === 6)) continue;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      set(i, 6, i % 2 === 0);
      set(6, i, i % 2 === 0);
    }
    // Format information (reserved now, written below), dark module
    const fmt = bchFormat(mask);
    for (let i = 0; i <= 5; i++) set(8, i, ((fmt >>> i) & 1) === 1);
    set(8, 7, ((fmt >>> 6) & 1) === 1);
    set(8, 8, ((fmt >>> 7) & 1) === 1);
    set(7, 8, ((fmt >>> 8) & 1) === 1);
    for (let i = 9; i < 15; i++) set(14 - i, 8, ((fmt >>> i) & 1) === 1);
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, ((fmt >>> i) & 1) === 1);
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, ((fmt >>> i) & 1) === 1);
    set(8, size - 8, true);
    // Version information
    if (version >= 7) {
      const vb = bchVersion(version);
      for (let i = 0; i < 18; i++) {
        const bit = ((vb >>> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        set(a, b, bit);
        set(b, a, bit);
      }
    }
    // Data, in the zigzag order
    const bits = [];
    for (const c of codewords) for (let i = 7; i >= 0; i--) bits.push((c >>> i) & 1);
    for (let i = 0; i < REMAINDER[version]; i++) bits.push(0);
    let k = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (fn[y][x]) continue;
          let dark = k < bits.length ? bits[k] === 1 : false;
          k++;
          if (MASKS[mask](x, y)) dark = !dark;
          m[y][x] = dark;
        }
      }
    }
    return m;
  }

  function penalty(m) {
    const size = m.length;
    let score = 0;
    // Runs of five or more in rows and columns
    for (let pass = 0; pass < 2; pass++) {
      for (let a = 0; a < size; a++) {
        let run = 1;
        for (let b = 1; b < size; b++) {
          const cur = pass ? m[b][a] : m[a][b];
          const prev = pass ? m[b - 1][a] : m[a][b - 1];
          if (cur === prev) run++;
          else {
            if (run >= 5) score += 3 + (run - 5);
            run = 1;
          }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
    }
    // 2×2 blocks
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
      }
    }
    // Finder-like patterns
    const pat1 = [true, false, true, true, true, false, true, false, false, false, false];
    const pat2 = [false, false, false, false, true, false, true, true, true, false, true];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x + 11 <= size; x++) {
        let r1 = true;
        let r2 = true;
        let c1 = true;
        let c2 = true;
        for (let i = 0; i < 11; i++) {
          if (m[y][x + i] !== pat1[i]) r1 = false;
          if (m[y][x + i] !== pat2[i]) r2 = false;
          if (m[x + i][y] !== pat1[i]) c1 = false;
          if (m[x + i][y] !== pat2[i]) c2 = false;
        }
        score += 40 * (r1 + r2 + c1 + c2);
      }
    }
    // Balance of dark modules
    let dark = 0;
    for (const row of m) for (const c of row) if (c) dark++;
    const pct = (dark * 100) / (size * size);
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encodeQr(text) {
    const bytes = new TextEncoder().encode(String(text));
    let version = 0;
    for (let v = 1; v <= 10; v++) {
      const headerBits = 4 + (v < 10 ? 8 : 16);
      if (headerBits + bytes.length * 8 <= dataCapacity(v) * 8) {
        version = v;
        break;
      }
    }
    if (!version) {
      const err = new Error('Karekod için metin çok uzun.');
      err.code = 'QR_TOO_LONG';
      throw err;
    }
    const codewords = encodeData(bytes, version);
    let best = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const m = buildMatrix(version, codewords, mask);
      const s = penalty(m);
      if (s < bestScore) {
        bestScore = s;
        best = m;
      }
    }
    return { version, size: best.length, modules: best };
  }

  const exported = { encodeQr };
  ns.qr = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
