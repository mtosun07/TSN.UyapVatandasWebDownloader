import { pathToFileURL } from 'node:url';

/**
 * Synthetic files for the tests: minimal, valid containers with no personal content.
 * Used by the unit tests; the end-to-end mock portal embeds the bytes produced here (see
 * `node tests/synthetic-files.mjs` below).
 */

const NO_STREAM = 0xffffffff;
const END_OF_CHAIN = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const FREE = 0xffffffff;

/**
 * Minimal OLE compound file (MS-CFB version 3, 512-byte sectors) whose directory holds the given
 * entries. Streams are empty: only the directory is read when the type is decided.
 * @param {Array<{ name: string, type?: 1|2, left?: number, right?: number, child?: number }>} entries
 *        entries after the root (ids start at 1); the root's child is entry 1
 */
export function makeOle(entries) {
  const all = [{ name: 'Root Entry', type: 5, left: NO_STREAM, right: NO_STREAM, child: entries.length ? 1 : NO_STREAM }]
    .concat(entries.map((e) => ({ type: 2, left: NO_STREAM, right: NO_STREAM, child: NO_STREAM, ...e })));
  const dirSectors = Math.ceil(all.length / 4);
  const totalSectors = 1 + dirSectors;
  const buf = Buffer.alloc(512 * (1 + totalSectors));

  // Header
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
  buf.writeUInt16LE(0x003e, 0x18);
  buf.writeUInt16LE(0x0003, 0x1a);
  buf.writeUInt16LE(0xfffe, 0x1c);
  buf.writeUInt16LE(9, 0x1e);
  buf.writeUInt16LE(6, 0x20);
  buf.writeUInt32LE(1, 0x2c); // one FAT sector
  buf.writeUInt32LE(1, 0x30); // directory starts in sector 1
  buf.writeUInt32LE(0x1000, 0x38);
  buf.writeUInt32LE(END_OF_CHAIN, 0x3c);
  buf.writeUInt32LE(0, 0x40);
  buf.writeUInt32LE(END_OF_CHAIN, 0x44);
  buf.writeUInt32LE(0, 0x48);
  for (let i = 0; i < 109; i += 1) buf.writeUInt32LE(i === 0 ? 0 : FREE, 0x4c + i * 4);

  // FAT (sector 0): itself, then the directory chain
  const fat = 512;
  for (let i = 0; i < 128; i += 1) buf.writeUInt32LE(FREE, fat + i * 4);
  buf.writeUInt32LE(FAT_SECTOR, fat);
  for (let s = 1; s <= dirSectors; s += 1) buf.writeUInt32LE(s === dirSectors ? END_OF_CHAIN : s + 1, fat + s * 4);

  // Directory (sectors 1..)
  for (let id = 0; id < dirSectors * 4; id += 1) {
    const p = 512 * 2 + id * 128;
    const e = all[id];
    if (!e) {
      buf.writeUInt32LE(NO_STREAM, p + 0x44);
      buf.writeUInt32LE(NO_STREAM, p + 0x48);
      buf.writeUInt32LE(NO_STREAM, p + 0x4c);
      continue;
    }
    const name = Buffer.from(`${e.name}\0`, 'utf16le');
    name.copy(buf, p, 0, Math.min(64, name.length));
    buf.writeUInt16LE(Math.min(64, name.length), p + 0x40);
    buf[p + 0x42] = e.type;
    buf.writeUInt32LE(e.left, p + 0x44);
    buf.writeUInt32LE(e.right, p + 0x48);
    buf.writeUInt32LE(e.child, p + 0x4c);
    buf.writeUInt32LE(END_OF_CHAIN, p + 0x74);
  }
  return new Uint8Array(buf);
}

/** An old-format Excel workbook: "Workbook" next to the summary streams at the root. */
export const makeXls = () => makeOle([
  { name: '\u0005SummaryInformation', right: 2 },
  { name: 'Workbook', right: 3 },
  { name: '\u0005DocumentSummaryInformation' }
]);

/** An old-format Word document with an embedded Excel object (its "Workbook" is not at the root). */
export const makeDocWithEmbeddedSheet = () => makeOle([
  { name: 'WordDocument', right: 2 },
  { name: 'ObjectPool', type: 1, child: 3 },
  { name: '_1234567890', type: 1, child: 4 },
  { name: 'Workbook' }
]);

/** An old-format PowerPoint presentation. */
export const makePpt = () => makeOle([{ name: 'PowerPoint Document', right: 2 }, { name: 'Current User' }]);

/** Minimal stored (uncompressed) ZIP; entries are [name, content] pairs or names (content "x"). */
export function makeZip(items, { utf8 = true } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const item of items) {
    const [n, content] = Array.isArray(item) ? item : [item, 'x'];
    const name = Buffer.from(n, utf8 ? 'utf8' : 'latin1');
    const data = Buffer.from(content, 'latin1');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(utf8 ? 0x0800 : 0, 6);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(utf8 ? 0x0800 : 0, 8);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

export const makeXlsx = () => makeZip(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);

/** Bytes that no rule recognises (kept without an extension). */
export const makeUnknown = () => new Uint8Array([0x00, 0x13, 0x37, 0x00, 0x42, 0x99, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05]);

// ---------------------------------------------------------------------------
// UYAP document (UDF): a ZIP archive with content.xml (+ documentproperties.xml, sign.sgn).
// The content is invented (no person, no real case); it uses the structures seen in UYAP's
// documents: header from page 2, footer with "Sayfa n/N", template fields filled from <data>,
// numbered and lettered lists, a bullet list, a table with a picture, a page break.
// ---------------------------------------------------------------------------

/** 1×1 PNG (one dark grey pixel). */
export const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCB3Q8yZgAAAABJRU5ErkJggg==';

function xmlAttr(v) {
  return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * Builds content.xml from blocks. A block: { p: [runs], attrs } paragraph, { table: [[cellBlocks]] },
 * or { table, attrs, rowAttrs: [attributes of each row] }, { pageBreak: true }. data: an object of
 * values, or the XML inside <data>. A run: [text, attrs] (tag "content") or { tag, text, attrs }.
 */
export function buildUdfXml({ header = null, body = [], footer = null, footerAttrs = {}, data = null, webId = '', page = {} } = {}) {
  let text = '';
  const run = (r) => {
    const { tag = 'content', text: t = '', attrs = {} } = Array.isArray(r) ? { text: r[0], attrs: r[1] || {} } : r;
    const so = text.length;
    text += t;
    const a = Object.entries({ ...attrs, startOffset: so, length: t.length }).map(([k, v]) => `${k}="${xmlAttr(v)}"`).join(' ');
    return `<${tag} ${a} />`;
  };
  const blocks = (list) => list.map((b) => {
    if (b.pageBreak) return '<page-break />';
    if (b.table) {
      const attrsOf = (o) => Object.entries(o || {}).map(([k, v]) => ` ${k}="${xmlAttr(v)}"`).join('');
      return `<table border="${b.border || 'borderCell'}"${attrsOf(b.attrs)}>` + b.table.map((row, i) => `<row height="0.0"${attrsOf((b.rowAttrs || [])[i])}>${row.map((cell) => `<cell>${blocks(cell)}</cell>`).join('')}</row>`).join('') + '</table>';
    }
    const a = Object.entries(b.attrs || {}).map(([k, v]) => ` ${k}="${xmlAttr(v)}"`).join('');
    return `<paragraph${a}>${b.p.map(run).join('')}</paragraph>`;
  }).join('\n');
  const headerXml = header ? `<header startPage="${header.startPage || 1}">${blocks(header.blocks)}</header>` : '';
  const bodyXml = blocks(body);
  const fa = Object.entries(footerAttrs).map(([k, v]) => ` ${k}="${xmlAttr(v)}"`).join('');
  const footerXml = footer ? `<footer${fa}>${blocks(footer)}</footer>` : '';
  const pf = {
    mediaSizeName: '1', leftMargin: '42.5', rightMargin: '42.5', topMargin: '42.5', bottomMargin: '42.5',
    paperOrientation: '1', headerFOffset: '20.0', footerFOffset: '20.0', ...page
  };
  const pfXml = Object.entries(pf).map(([k, v]) => `${k}="${xmlAttr(v)}"`).join(' ');
  const dataXml = typeof data === 'string' ? `<data>${data}</data>` : data ? `<data>${Object.entries(data).map(([k, v]) => (v ? `<${k}>${xmlAttr(v)}</${k}>` : `<${k} />`)).join('')}</data>` : '';
  return '<?xml version="1.0" encoding="UTF-8" ?> \n\n<template format_id="1.8" >\n' +
    `<content><![CDATA[${text}]]></content><properties><pageFormat ${pfXml} /></properties>\n` +
    `<elements resolver="hvl-default">\n${headerXml}\n${bodyXml}\n${footerXml}\n</elements>\n` +
    '<styles><style name="default" description="Geçerli" family="Dialog" size="12" bold="false" italic="false" foreground="-13421773" />' +
    '<style name="hvl-default" family="Times New Roman" size="12" description="Gövde" /></styles>' +
    dataXml + (webId ? `<webID id="${xmlAttr(webId)}" />` : '') + '\n</template>\n';
}

const LONG = 'Bu paragraf, satır kırma ve iki yana yaslama davranışının denetlenmesi için yazılmış örnek bir metindir; ' +
  'içinde hiçbir kişi, kurum ya da gerçek dava bilgisi bulunmaz. Türkçe karakterler (ç, ğ, ı, İ, ö, ş, ü) doğru görünmelidir. ';

/** content.xml of the synthetic UDF (two pages; a template field filled from <data>). */
export function syntheticUdfXml() {
  const L1 = { Numbered: 'true', ListId: '1', ListLevel: '1', NumberType: 'NUMBER_TYPE_NUMBER_PARANTHESE_2', LeftIndent: '25.0' };
  const L2 = { ...L1, ListLevel: '2', LeftIndent: '50.0' };
  const B = { Bulleted: 'true', ListId: '2', ListLevel: '1', BulletType: 'BULLET_TYPE_ELLIPSE', LeftIndent: '25.0' };
  return buildUdfXml({
    header: { startPage: 2, blocks: [{ p: [['T.C. ÖRNEK 1. ASLİYE HUKUK MAHKEMESİ', { bold: 'true', size: '11' }], ['\tEsas No: 2024/999 Esas\n', { size: '11' }]], attrs: { TabSet: '300.0:0:0' } }] },
    body: [
      { p: [['T.C.\n', { bold: 'true' }]], attrs: { Alignment: '1' } },
      { p: [['ÖRNEK 1. ASLİYE HUKUK MAHKEMESİ\n', { bold: 'true' }]], attrs: { Alignment: '1' } },
      { p: [['TARİH\t: ', { bold: 'true', underline: 'true' }], { tag: 'field', text: 'tarih', attrs: { fieldName: 'tarih', fieldType: '1', isList: 'false' } }, ['\n', {}]] },
      { p: [[`${LONG.repeat(3)}\n`, {}]], attrs: { Alignment: '3', FirstLineIndent: '35.4375' } },
      { p: [['Birinci madde\n', {}]], attrs: L1 },
      { p: [['Birinci alt madde\n', {}]], attrs: L2 },
      { p: [['İkinci alt madde\n', {}]], attrs: L2 },
      { p: [['Üçüncü alt madde\n', {}]], attrs: L2 },
      { p: [['Dördüncü alt madde\n', {}]], attrs: L2 },
      { p: [['İkinci madde\n', {}]], attrs: L1 },
      { p: [['İşaretli satır\n', {}]], attrs: B },
      { table: [[
        [{ p: [['Zabıt kâtibi\n', {}]], attrs: { Alignment: '1', LeftIndent: '3.0', RightIndent: '1.0' } },
         { p: [[' ', {}], { tag: 'image', text: '\u00b8', attrs: { width: '65.0', height: '30.0', imageData: TINY_PNG_BASE64 } }, ['\n', {}]], attrs: { Alignment: '1' } }],
        [{ p: [['Hâkim\n', {}]], attrs: { Alignment: '1', LeftIndent: '3.0', RightIndent: '1.0' } }]
      ]] },
      { pageBreak: true },
      { p: [['İkinci sayfanın metni.\n', {}]], attrs: { Alignment: '0' } }
    ],
    footer: [{ p: [['\n', {}]] }],
    footerAttrs: { 'pageNumber-spec': 'BSP32_2120', 'pageNumber-seperator': '/', 'pageNumber-foreStr': 'Sayfa ', 'pageNumber-fontFace': 'Arial', 'pageNumber-fontSize': '11' },
    // Two values for one field, as some of UYAP's documents have: the first one is shown
    data: '<tarih>01/02/2026</tarih><tarih>03/04/2026</tarih>',
    webId: 'ABCDEFG  -  HIJKLMN  -  OPQRSTU  -  VWXYZ0='
  });
}

const PROPERTIES_XML = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE properties SYSTEM "http://java.sun.com/dtd/properties.dtd">\n' +
  '<properties>\n<entry key="uyapdogrulamakodu">TstKod12</entry>\n<entry key="uyapsicil">0</entry>\n</properties>';

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n += 1) {
    c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * ZIP archive with CRCs; entries [name, Buffer|string]; deflate: a function (Buffer) → raw deflate
 * Buffer (e.g. zlib.deflateRawSync) or null for stored entries (deterministic bytes).
 */
export function makeZipWithData(items, deflate = null) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [n, content] of items) {
    const name = Buffer.from(n, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const data = deflate ? deflate(raw) : raw;
    const method = deflate ? 8 : 0;
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(items.length, 8);
  end.writeUInt16LE(items.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

/** The synthetic UDF: content.xml, documentproperties.xml and a placeholder sign.sgn (not a signature). */
export function makeUdf({ xml = syntheticUdfXml(), properties = true, signed = true, deflate = null } = {}) {
  const items = [['documentproperties.xml', PROPERTIES_XML], ['content.xml', xml]];
  if (!properties) items.shift();
  if (signed) items.push(['sign.sgn', Buffer.from([0x30, 0x80, 0x06, 0x09])]);
  return makeZipWithData(items, deflate);
}

// ---------------------------------------------------------------------------
// TIFF: little-endian files built from strips; contents are invented patterns.
// ---------------------------------------------------------------------------

/** TIFF LZW encoder (MSB first, early change), enough for tests. */
export function lzwEncode(data) {
  const out = [];
  let bitBuf = 0;
  let bitCount = 0;
  let width = 9;
  const put = (code) => {
    bitBuf = (bitBuf << width) | code;
    bitCount += width;
    while (bitCount >= 8) {
      out.push((bitBuf >>> (bitCount - 8)) & 0xff);
      bitCount -= 8;
      bitBuf &= (1 << bitCount) - 1;
    }
  };
  let dict = new Map();
  let next = 258;
  const reset = () => {
    dict = new Map();
    for (let i = 0; i < 256; i++) dict.set(String.fromCharCode(i), i);
    next = 258;
    width = 9;
  };
  reset();
  put(256);
  let w = '';
  for (const byte of data) {
    const c = String.fromCharCode(byte);
    if (dict.has(w + c)) {
      w += c;
      continue;
    }
    put(dict.get(w));
    dict.set(w + c, next++);
    if (next + 1 >= 1 << width && width < 12) width++;
    if (next >= 4094) {
      put(256);
      reset();
    }
    w = c;
  }
  if (w) put(dict.get(w));
  put(257);
  if (bitCount) out.push((bitBuf << (8 - bitCount)) & 0xff);
  return Buffer.from(out);
}

/**
 * Builds a TIFF; pages: [{ width, height, bits, samples, compression, photometric, rowsPerStrip,
 * strips: [Buffer], predictor?, t4?, dpi?, breakNext? (last page points past the end) }].
 */
export function makeTiff(pages) {
  const parts = [];
  let offset = 8;
  const header = Buffer.alloc(8);
  header.write('II', 0, 'latin1');
  header.writeUInt16LE(42, 2);
  parts.push(header);
  const ifdOffsets = [];
  const layouts = [];
  for (const pg of pages) {
    const stripOffsets = [];
    for (const s of pg.strips) {
      stripOffsets.push(offset);
      parts.push(s);
      offset += s.length;
    }
    if (offset % 2) {
      parts.push(Buffer.alloc(1));
      offset++;
    }
    // Arrays that do not fit in an entry (strip offsets/counts, bits per sample, resolution).
    const extra = {};
    const addArr = (key, vals, size) => {
      const b = Buffer.alloc(vals.length * size);
      vals.forEach((v, i) => (size === 4 ? b.writeUInt32LE(v, i * 4) : b.writeUInt16LE(v, i * 2)));
      extra[key] = offset;
      parts.push(b);
      offset += b.length;
    };
    if (pg.strips.length > 1) {
      addArr('offsets', stripOffsets, 4);
      addArr('counts', pg.strips.map((s) => s.length), 4);
    }
    if (pg.samples > 2) addArr('bits', new Array(pg.samples).fill(pg.bits), 2);
    if (pg.dpi) addArr('res', [pg.dpi, 1], 4);
    layouts.push({ pg, stripOffsets, extra });
    ifdOffsets.push(offset);
    const entries = [];
    const e = (tag, type, count, value) => entries.push({ tag, type, count, value });
    e(256, 4, 1, pg.width);
    e(257, 4, 1, pg.height);
    e(258, 3, pg.samples, pg.samples > 2 ? extra.bits : pg.bits);
    e(259, 3, 1, pg.compression);
    e(262, 3, 1, pg.photometric);
    e(273, 4, pg.strips.length, pg.strips.length > 1 ? extra.offsets : stripOffsets[0]);
    e(277, 3, 1, pg.samples);
    e(278, 4, 1, pg.rowsPerStrip || pg.height);
    e(279, 4, pg.strips.length, pg.strips.length > 1 ? extra.counts : pg.strips[0].length);
    if (pg.dpi) {
      e(282, 5, 1, extra.res);
      e(283, 5, 1, extra.res);
      e(296, 3, 1, 2);
    }
    if (pg.t4 !== undefined) e(292, 4, 1, pg.t4);
    if (pg.predictor) e(317, 3, 1, pg.predictor);
    if (pg.samples === 4) e(338, 3, 1, 2);
    entries.sort((a, b) => a.tag - b.tag);
    const ifd = Buffer.alloc(2 + entries.length * 12 + 4);
    ifd.writeUInt16LE(entries.length, 0);
    entries.forEach((en, i) => {
      const at = 2 + i * 12;
      ifd.writeUInt16LE(en.tag, at);
      ifd.writeUInt16LE(en.type, at + 2);
      ifd.writeUInt32LE(en.count, at + 4);
      if (en.type === 3 && en.count === 1) ifd.writeUInt16LE(en.value, at + 8);
      else ifd.writeUInt32LE(en.value, at + 8);
    });
    parts.push(ifd);
    layouts[layouts.length - 1].ifd = ifd;
    offset += ifd.length;
  }
  // Link the pages.
  layouts.forEach((l, i) => {
    const nextOff = i + 1 < ifdOffsets.length ? ifdOffsets[i + 1] : l.pg.breakNext ? offset + 1000 : 0;
    l.ifd.writeUInt32LE(nextOff, l.ifd.length - 4);
  });
  header.writeUInt32LE(ifdOffsets[0], 4);
  return new Uint8Array(Buffer.concat(parts));
}

/**
 * CCITT test pattern, 8 pixels wide: every row is 2 white, 3 black, 3 white (0b11000111 as packed
 * 1 = white). G4 rows (each strip restarts from a white reference row): the first row is coded
 * horizontally (001, white 2 = 0111, black 3 = 10) and closed with V0 (1); later rows are three V0.
 */
export const CCITT_ROW = 0xc7;
export const g4Strip = (rows) => {
  let bits = '0010111101' + '111'.repeat(rows - 1);
  while (bits.length % 8) bits += '0';
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
};
/** Modified Huffman (TIFF compression 2) row: white 2 (0111), black 3 (10), white 3 (1000), byte aligned. */
export const mhRows = (rows) => Buffer.from(new Array(rows).fill([0x7a, 0x00]).flat());


// ---------------------------------------------------------------------------
// Attachment types of real cases, sent by the mock portal (fileDoc=…, archiveDoc=…:uyap):
// the structures are those seen in UYAP's files, the contents are invented.
// ---------------------------------------------------------------------------

/** One-page PDF with a short ASCII text (valid cross-reference table, deterministic bytes). */
export function makeTinyPdf(text) {
  const stream = `BT /F1 12 Tf 50 780 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = body.length;
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

/** A scanned document: two pages, CCITT G4 in three strips and an uncompressed one. */
export const makeScanTiff = () => makeTiff([
  { width: 8, height: 12, bits: 1, samples: 1, compression: 4, photometric: 0, rowsPerStrip: 4, strips: [g4Strip(4), g4Strip(4), g4Strip(4)], dpi: 200 },
  { width: 8, height: 12, bits: 1, samples: 1, compression: 1, photometric: 1, strips: [Buffer.alloc(12, CCITT_ROW)], dpi: 200 }
]);

/** An Excel workbook that can be read (one sheet, a merged title, text and numbers). */
export function makeSheetXlsx() {
  const rows = [['Hesap hareketleri (örnek)'], ['Tarih', 'Açıklama', 'Tutar'], ['01.02.2026', 'Örnek işlem İ', 1250.5], ['02.02.2026', 'Örnek işlem Ş', -75]];
  const cell = (v, r, c) => {
    const ref = `${'ABC'[c]}${r + 1}`;
    return typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${xmlAttr(v)}</t></is></c>`;
  };
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  return makeZipWithData([
    ['[Content_Types].xml', `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Hareketler" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `${head}<worksheet xmlns="${main}"><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join('')}</row>`).join('')}</sheetData><mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells></worksheet>`]
  ]);
}

/** An HTML document as UYAP has them: layout tables inside each other, a script that must not run. */
export const SAMPLE_HTML = '<html><head><meta charset="utf-8"><title>Örnek makbuz</title><script>document.title = "çalıştı";</script></head>' +
  '<body><table width="100%"><tr><td><table><tr><td><b>ÖRNEK MAKBUZ</b></td></tr><tr><td>Makbuz no</td><td>0000</td></tr></table></td></tr>' +
  '<tr><td><p>Bu makbuz deneme içindir; gerçek bir işlemi göstermez.</p></td></tr></table></body></html>';

/** e-Yazışma package: covering letter, one attachment, metadata and a placeholder signature. */
export const makeEyp = () => makeZipWithData([
  ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types/>'],
  ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships/>'],
  ['UstYazi/UstYazi.pdf', makeTinyPdf('Ornek ust yazi')],
  ['Ekler/Ek_listesi.pdf', makeTinyPdf('Ornek ek listesi')],
  ['Imzalar/ImzaCades.imz', Buffer.from([0x30, 0x82, 0x01, 0x00])],
  ['Ustveri/Ustveri.xml', '<?xml version="1.0" encoding="UTF-8"?><Ustveri/>']
]);

/** UYAP evrak paketi: the main document, a nested e-Yazışma package and an HTML attachment. */
export const makeUyapPackage = () => makeZipWithData([
  ['ana_evrak.pdf', makeTinyPdf('Ornek paket ana evraki')],
  ['(Ek 1)(1)_gelen_eyp_gonderisi.eyp', Buffer.from(makeEyp())],
  ['(ek evrak 2)ornek_bildirim.html.html', SAMPLE_HTML]
]);

/** Samples the mock portal embeds (base64): noExt=…, udfDoc=…, fileDoc=…, archiveDoc=…:uyap. */
export const MOCK_SAMPLES = {
  xls: makeXls,
  xlsx: makeXlsx,
  bin: makeUnknown,
  udf: makeUdf,
  tif: makeScanTiff,
  sheet: makeSheetXlsx,
  html: () => Buffer.from(SAMPLE_HTML, 'utf8'),
  eyp: makeEyp,
  uyap: makeUyapPackage
};

// `node tests/synthetic-files.mjs` prints the base64 strings embedded in the mock portal.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [k, make] of Object.entries(MOCK_SAMPLES)) console.log(`${k}: '${Buffer.from(make()).toString('base64')}'`);
}
