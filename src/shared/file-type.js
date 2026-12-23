(function initUyapFileType(root) {
  'use strict';

  /**
   * Content-based file type detection (magic bytes). The file name is used only as a hint where the
   * content alone cannot decide (CSV vs. plain text; an OLE container whose directory cannot be read).
   *
   * Pure functions: no DOM, no chrome.* calls; usable in the writer document, the sync page and Node.
   *
   * Result: {
   *   kind:   'pdf' | 'udf' | 'zip' | 'xlsx' | 'docx' | 'pptx' | 'odf' | 'ole' | 'xls' | 'doc' | 'ppt'
   *           | 'rar' | '7z' | 'gzip'
   *           | 'png' | 'jpeg' | 'gif' | 'bmp' | 'webp' | 'tiff' | 'html' | 'xml' | 'csv' | 'text'
   *           | 'rtf' | 'eml' | 'svg' (text that is not for reading as it is: not converted)
   *           | 'heic' (HEIC/HEIF photos: not converted)
   *           | 'audio' | 'video' | 'unknown',
   *   group:  'pdf' | 'udf' | 'archive' | 'image' | 'text' | 'table' | 'other',
   *   ext:    usual extension for the detected content (without the dot; '' when the content does not
   *           tell it, e.g. an MPEG audio frame without a tag, an OLE container that is neither XLS,
   *           DOC nor PPT),
   *   hintExt: extension taken from the given name ('' when none),
   *   extMismatch: true when the name's extension does not describe the content (e.g. a UDF named .zip),
   *   zip?:   { entries: [names], hasUdfRoot, complete } for ZIP containers
   * }
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const GROUP_OF = Object.freeze({
    pdf: 'pdf',
    udf: 'udf',
    zip: 'archive',
    xlsx: 'table',
    xls: 'table',
    csv: 'table',
    docx: 'other',
    doc: 'other',
    pptx: 'other',
    ppt: 'other',
    odf: 'other',
    ole: 'other',
    rar: 'other',
    '7z': 'other',
    gzip: 'other',
    png: 'image',
    jpeg: 'image',
    gif: 'image',
    bmp: 'image',
    webp: 'image',
    tiff: 'image',
    html: 'text',
    xml: 'text',
    text: 'text',
    rtf: 'other',
    eml: 'other',
    svg: 'other',
    heic: 'other',
    audio: 'other',
    video: 'other',
    unknown: 'other'
  });

  const DEFAULT_EXT = Object.freeze({
    pdf: 'pdf',
    udf: 'udf',
    zip: 'zip',
    xlsx: 'xlsx',
    xls: 'xls',
    csv: 'csv',
    docx: 'docx',
    doc: 'doc',
    pptx: 'pptx',
    ppt: 'ppt',
    odf: '',
    ole: '',
    rar: 'rar',
    '7z': '7z',
    gzip: 'gz',
    png: 'png',
    jpeg: 'jpg',
    gif: 'gif',
    bmp: 'bmp',
    webp: 'webp',
    tiff: 'tif',
    html: 'html',
    xml: 'xml',
    text: 'txt',
    rtf: 'rtf',
    eml: 'eml',
    svg: 'svg',
    heic: 'heic',
    audio: '',
    video: '',
    unknown: ''
  });

  /** Extensions that already describe the detected kind correctly. */
  const ACCEPTED_EXT = Object.freeze({
    pdf: ['pdf'],
    udf: ['udf'],
    zip: ['zip'],
    xlsx: ['xlsx', 'xlsm'],
    xls: ['xls'],
    csv: ['csv'],
    docx: ['docx', 'docm'],
    doc: ['doc'],
    pptx: ['pptx', 'pptm', 'ppsx'],
    ppt: ['ppt', 'pps'],
    odf: ['odt', 'ods', 'odp'],
    ole: ['doc', 'xls', 'ppt', 'msg'],
    rar: ['rar'],
    '7z': ['7z'],
    gzip: ['gz', 'tgz'],
    png: ['png'],
    jpeg: ['jpg', 'jpeg', 'jpe', 'jfif'],
    gif: ['gif'],
    bmp: ['bmp', 'dib'],
    webp: ['webp'],
    tiff: ['tif', 'tiff'],
    html: ['html', 'htm', 'xhtml'],
    xml: ['xml', 'xsl'],
    text: ['txt', 'text', 'log', 'csv'],
    rtf: ['rtf'],
    eml: ['eml', 'mht', 'mhtml'],
    svg: ['svg'],
    heic: ['heic', 'heif', 'hif'],
    audio: ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'amr'],
    video: ['mp4', 'm4v', 'mov', 'avi', 'webm', 'mkv', '3gp', 'ogv'],
    unknown: []
  });

  const TEXT_SAMPLE_BYTES = 8192;
  const ZIP_EOCD_SIG = 0x06054b50;
  const ZIP_CEN_SIG = 0x02014b50;
  const ZIP_LOC_SIG = 0x04034b50;
  const ZIP_DESCRIPTOR_SIG = 0x08074b50;
  const ZIP_MAX_LISTED_ENTRIES = 10000;
  const OLE_SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  const OLE_MAX_DIR_SECTORS = 4096;
  const OLE_MAX_ENTRIES = 20000;
  const OLE_END_OF_CHAIN = 0xfffffffe;
  const OLE_NO_STREAM = 0xffffffff;

  function toBytes(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return new Uint8Array(0);
  }

  function extensionOf(name) {
    const base = String(name || '').split(/[\\/]/).pop();
    const m = base.match(/\.([a-z0-9]{1,8})$/i);
    return m ? m[1].toLowerCase() : '';
  }

  function startsWith(bytes, sig, offset = 0) {
    if (bytes.length < offset + sig.length) return false;
    for (let i = 0; i < sig.length; i += 1) {
      if (sig[i] !== null && bytes[offset + i] !== sig[i]) return false;
    }
    return true;
  }

  function ascii(bytes, offset, length) {
    let s = '';
    const end = Math.min(bytes.length, offset + length);
    for (let i = offset; i < end; i += 1) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function u16(bytes, o) {
    return bytes[o] | (bytes[o + 1] << 8);
  }

  function u32(bytes, o) {
    return (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16)) + bytes[o + 3] * 0x1000000;
  }

  function decodeName(bytes, start, length, utf8) {
    const slice = bytes.subarray(start, start + length);
    if (utf8 && typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8', { fatal: false }).decode(slice);
    }
    // Names without the UTF-8 flag are usually CP437 / CP857; only ASCII is relied upon here.
    let s = '';
    for (const b of slice) s += b < 0x80 ? String.fromCharCode(b) : '�';
    return s;
  }

  /**
   * Lists the entry names of a ZIP container from its central directory, without decompressing.
   * Falls back to walking the local headers when the central directory is missing or truncated.
   * Returns { entries: string[], complete: boolean }.
   */
  function listZipEntryNames(input) {
    const bytes = toBytes(input);
    const entries = [];
    const minEocd = 22;
    if (bytes.length >= minEocd) {
      const stop = Math.max(0, bytes.length - (minEocd + 0xffff));
      for (let i = bytes.length - minEocd; i >= stop; i -= 1) {
        if (u32(bytes, i) !== ZIP_EOCD_SIG) continue;
        const total = u16(bytes, i + 10);
        const cdSize = u32(bytes, i + 12);
        const cdOffset = u32(bytes, i + 16);
        if (cdOffset + cdSize > bytes.length || total === 0xffff || cdOffset === 0xffffffff) break;
        let p = cdOffset;
        let ok = true;
        for (let n = 0; n < total && n < ZIP_MAX_LISTED_ENTRIES; n += 1) {
          if (p + 46 > bytes.length || u32(bytes, p) !== ZIP_CEN_SIG) {
            ok = false;
            break;
          }
          const flags = u16(bytes, p + 8);
          const nameLen = u16(bytes, p + 28);
          const extraLen = u16(bytes, p + 30);
          const commentLen = u16(bytes, p + 32);
          if (p + 46 + nameLen > bytes.length) {
            ok = false;
            break;
          }
          entries.push(decodeName(bytes, p + 46, nameLen, Boolean(flags & 0x0800)));
          p += 46 + nameLen + extraLen + commentLen;
        }
        if (ok) return { entries, complete: total <= ZIP_MAX_LISTED_ENTRIES };
        entries.length = 0;
        break;
      }
    }
    // Local header walk, front to back (some UDFs from UYAP have no directory at their end)
    let p = 0;
    let whole = false;
    while (p + 30 <= bytes.length && u32(bytes, p) === ZIP_LOC_SIG && entries.length < ZIP_MAX_LISTED_ENTRIES) {
      const flags = u16(bytes, p + 6);
      const compSize = u32(bytes, p + 18);
      const nameLen = u16(bytes, p + 26);
      const extraLen = u16(bytes, p + 28);
      if (p + 30 + nameLen > bytes.length) break;
      entries.push(decodeName(bytes, p + 30, nameLen, Boolean(flags & 0x0800)));
      const start = p + 30 + nameLen + extraLen;
      if (flags & 0x0008) {
        // The sizes follow the data: it ends where a data descriptor with the matching size stands
        let q = start;
        while (q + 16 <= bytes.length && !(u32(bytes, q) === ZIP_DESCRIPTOR_SIG && u32(bytes, q + 8) === q - start)) q += 1;
        if (q + 16 > bytes.length) break;
        p = q + 16;
      } else p = start + compSize;
      whole = p === bytes.length;
    }
    return { entries, complete: whole };
  }

  function rootNames(entries) {
    return entries.filter((e) => !String(e).replace(/\/$/, '').includes('/'));
  }

  function classifyZip(bytes) {
    const listing = listZipEntryNames(bytes);
    const normalized = listing.entries.map((e) => String(e).replace(/\\/g, '/').replace(/^\.\//, ''));
    const lower = normalized.map((e) => e.toLowerCase());
    const roots = rootNames(lower);
    const zip = {
      entries: normalized,
      complete: listing.complete,
      hasUdfRoot: roots.includes('content.xml')
    };
    // An OpenDocument file has a content.xml of its own; its first entry names it
    const odf = odfExtension(bytes);
    if (odf) return { kind: 'odf', ext: odf, zip };
    if (zip.hasUdfRoot) return { kind: 'udf', zip };
    if (lower.includes('[content_types].xml')) {
      if (lower.some((e) => e.startsWith('xl/'))) return { kind: 'xlsx', zip };
      if (lower.some((e) => e.startsWith('word/'))) return { kind: 'docx', zip };
      if (lower.some((e) => e.startsWith('ppt/'))) return { kind: 'pptx', zip };
    }
    if (roots.includes('mimetype') && lower.some((e) => e === 'meta-inf/manifest.xml')) {
      return { kind: 'odf', ext: odfExtension(bytes), zip };
    }
    return { kind: 'zip', zip };
  }

  /**
   * An OpenDocument file starts with its uncompressed "mimetype" entry; its text names the kind.
   * Returns 'odt' | 'ods' | 'odp' | ''.
   */
  function odfExtension(bytes) {
    if (u32(bytes, 0) !== ZIP_LOC_SIG || u16(bytes, 8) !== 0) return '';
    const nameLen = u16(bytes, 26);
    const extraLen = u16(bytes, 28);
    if (ascii(bytes, 30, nameLen) !== 'mimetype') return '';
    const size = Math.min(u32(bytes, 18), 120);
    const type = ascii(bytes, 30 + nameLen + extraLen, size);
    if (type === 'application/vnd.oasis.opendocument.text') return 'odt';
    if (type === 'application/vnd.oasis.opendocument.spreadsheet') return 'ods';
    if (type === 'application/vnd.oasis.opendocument.presentation') return 'odp';
    return '';
  }

  /**
   * Reads the names of the entries at the root of an OLE compound file (MS-CFB), without reading any
   * stream. Old Excel, Word and PowerPoint files share this container and differ only in these names.
   * Returns an array of names, or null when the directory cannot be read safely.
   */
  function listOleRootEntryNames(input) {
    const bytes = toBytes(input);
    if (!startsWith(bytes, OLE_SIG) || bytes.length < 512) return null;
    if (u16(bytes, 0x1c) !== 0xfffe) return null;
    const shift = u16(bytes, 0x1e);
    if (shift !== 9 && shift !== 12) return null;
    const sectorSize = 1 << shift;
    const perSector = sectorSize / 4;
    const sectorOffset = (n) => (n + 1) * sectorSize;
    const sectorReadable = (n) => n < 0xfffffffa && sectorOffset(n) + sectorSize <= bytes.length;

    // FAT sector numbers: 109 in the header, the rest in the DIFAT chain.
    const fatSectors = [];
    for (let i = 0; i < 109; i += 1) {
      const n = u32(bytes, 0x4c + i * 4);
      if (n >= 0xfffffffa) break;
      fatSectors.push(n);
    }
    let difat = u32(bytes, 0x44);
    let difatGuard = 0;
    while (difat < 0xfffffffa && difatGuard < OLE_MAX_DIR_SECTORS) {
      if (!sectorReadable(difat)) return null;
      const base = sectorOffset(difat);
      for (let i = 0; i < perSector - 1; i += 1) {
        const n = u32(bytes, base + i * 4);
        if (n < 0xfffffffa) fatSectors.push(n);
      }
      difat = u32(bytes, base + (perSector - 1) * 4);
      difatGuard += 1;
    }
    const nextSector = (n) => {
      const fatIndex = Math.floor(n / perSector);
      if (fatIndex >= fatSectors.length || !sectorReadable(fatSectors[fatIndex])) return null;
      return u32(bytes, sectorOffset(fatSectors[fatIndex]) + (n % perSector) * 4);
    };

    // Directory entries (128 bytes each), following the directory sector chain.
    const entries = [];
    const seen = new Set();
    let sector = u32(bytes, 0x30);
    while (sector !== OLE_END_OF_CHAIN) {
      if (seen.has(sector) || seen.size >= OLE_MAX_DIR_SECTORS || !sectorReadable(sector)) return null;
      seen.add(sector);
      const base = sectorOffset(sector);
      for (let off = 0; off < sectorSize && entries.length < OLE_MAX_ENTRIES; off += 128) {
        const p = base + off;
        const nameLen = Math.min(64, u16(bytes, p + 0x40));
        let name = '';
        for (let i = 0; i < nameLen - 2 && i < 62; i += 2) {
          const c = u16(bytes, p + i);
          if (c === 0) break;
          name += String.fromCharCode(c);
        }
        entries.push({
          name,
          type: bytes[p + 0x42],
          left: u32(bytes, p + 0x44),
          right: u32(bytes, p + 0x48),
          child: u32(bytes, p + 0x4c)
        });
      }
      const next = nextSector(sector);
      if (next === null) return null;
      sector = next;
    }
    if (entries.length === 0 || entries[0].type !== 5) return null; // the first entry is the root

    // The root's children form a tree of siblings; walk it without recursion.
    const names = [];
    const stack = [entries[0].child];
    const visited = new Set();
    while (stack.length > 0) {
      const id = stack.pop();
      if (id === OLE_NO_STREAM) continue;
      if (id >= entries.length || visited.has(id)) return null;
      visited.add(id);
      const e = entries[id];
      if (e.type === 1 || e.type === 2) names.push(e.name);
      stack.push(e.left, e.right);
    }
    return names;
  }

  /** 'xls' | 'doc' | 'ppt' from the root entries of an OLE file; null when they do not say it. */
  function classifyOle(bytes) {
    const names = listOleRootEntryNames(bytes);
    if (!names) return null;
    const lower = new Set(names.map((n) => n.toLowerCase()));
    const found = [];
    if (lower.has('workbook') || lower.has('book')) found.push('xls');
    if (lower.has('worddocument')) found.push('doc');
    if (lower.has('powerpoint document')) found.push('ppt');
    return found.length === 1 ? found[0] : null;
  }

  function decodeTextSample(bytes) {
    const sample = bytes.subarray(0, Math.min(bytes.length, TEXT_SAMPLE_BYTES));
    if (startsWith(sample, [0xff, 0xfe]) || startsWith(sample, [0xfe, 0xff])) {
      const le = sample[0] === 0xff;
      let s = '';
      for (let i = 2; i + 1 < sample.length; i += 2) {
        s += String.fromCharCode(le ? sample[i] | (sample[i + 1] << 8) : (sample[i] << 8) | sample[i + 1]);
      }
      return { text: s, binary: false };
    }
    const body = startsWith(sample, [0xef, 0xbb, 0xbf]) ? sample.subarray(3) : sample;
    let control = 0;
    for (const b of body) {
      if (b === 0) return { text: '', binary: true };
      if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x0c && b !== 0x1b) control += 1;
    }
    if (body.length > 0 && control / body.length > 0.02) return { text: '', binary: true };
    let text;
    if (typeof TextDecoder !== 'undefined') {
      text = new TextDecoder('utf-8', { fatal: false }).decode(body);
    } else {
      text = ascii(body, 0, body.length);
    }
    return { text, binary: false };
  }

  /** Field names that open an e-mail message (RFC 5322), of which a header block needs two. */
  const MAIL_FIELDS = new Set(['from', 'to', 'subject', 'date', 'message-id', 'received', 'return-path', 'mime-version', 'content-type', 'reply-to', 'cc', 'delivered-to']);

  /**
   * True when the text opens with an e-mail header block: at least three "Name: value" lines (with
   * their continuation lines) before the first empty line, two of them fields of a mail message,
   * one of these "From", "Received", "Return-Path" or "Message-ID".
   */
  function isMailHeader(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const names = [];
    for (const line of lines.slice(0, 80)) {
      if (!line.trim()) break;
      if (/^[ \t]/.test(line) && names.length) continue;
      const m = /^([A-Za-z][A-Za-z0-9-]*):[ \t]?/.exec(line);
      if (!m) return false;
      names.push(m[1].toLowerCase());
    }
    const known = names.filter((n) => MAIL_FIELDS.has(n));
    return names.length >= 3 && known.length >= 2 && known.some((n) => ['from', 'received', 'return-path', 'message-id'].includes(n));
  }

  function classifyText(text, hintExt) {
    const head = text.replace(/^\s+/, '').slice(0, 2048).toLowerCase();
    // Formatted text and mail messages are text files, but read as they are they show their codes.
    if (head.replace(/^\ufeff/, '').startsWith('{\\rtf')) return 'rtf';
    if (isMailHeader(text)) return 'eml';
    if (/^<!doctype\s+html/.test(head) || /<html[\s>]/.test(head.slice(0, 1024)) || /^<(head|body|meta|title)[\s>]/.test(head)) {
      return 'html';
    }
    if (head.startsWith('<?xml') || /^<[a-z_][\w.:-]*[\s>/]/.test(head)) {
      // A drawing (SVG) is XML, but its text shows the drawing's code, not the drawing.
      const rootTag = head.replace(/^<\?xml[\s\S]*?\?>/, '').replace(/^(\s|<!--[\s\S]*?-->|<!doctype[^>]*>)+/, '');
      return /^<svg[\s>/]/.test(rootTag) ? 'svg' : 'xml';
    }
    if (hintExt === 'csv') return 'csv';
    return 'text';
  }

  function detectByMagic(bytes) {
    // A UTF-16 byte order mark would otherwise look like an MPEG audio frame header.
    if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return null;
    if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { kind: 'pdf' }; // %PDF-
    // A ZIP signature at the start wins over a PDF header found further on: an archive holding an
    // uncompressed PDF has "%PDF-" in its first bytes and may end near "%%EOF".
    if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) || startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) {
      return classifyZip(bytes);
    }
    // Some PDF producers put a few bytes before the header (readers accept it within the first
    // 1024 bytes); such a file is taken as PDF only when it also ends with the PDF trailer.
    if (bytes.length > 16) {
      const at = ascii(bytes, 0, 1024).indexOf('%PDF-');
      if (at > 0 && ascii(bytes, Math.max(0, bytes.length - 1024), 1024).includes('%%EOF')) return { kind: 'pdf' };
    }
    if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'png' };
    if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { kind: 'jpeg' };
    if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38, null, 0x61])) return { kind: 'gif' };
    if (startsWith(bytes, [0x42, 0x4d]) && bytes.length >= 26 && u32(bytes, 14) >= 12 && u32(bytes, 14) <= 124) {
      return { kind: 'bmp' };
    }
    if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46])) {
      const form = ascii(bytes, 8, 4);
      if (form === 'WEBP') return { kind: 'webp' };
      if (form === 'WAVE') return { kind: 'audio', ext: 'wav' };
      if (form === 'AVI ') return { kind: 'video', ext: 'avi' };
    }
    if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a])) return { kind: 'tiff' };
    if (startsWith(bytes, [0x49, 0x49, 0x2b, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2b])) return { kind: 'tiff' }; // BigTIFF
    if (startsWith(bytes, OLE_SIG)) return { kind: classifyOle(bytes) || 'ole' };
    if (startsWith(bytes, [0xdb, 0xa5, 0x2d, 0x00])) return { kind: 'doc' }; // Word 2.0 (before the OLE format)
    if (startsWith(bytes, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07])) return { kind: 'rar' };
    if (startsWith(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return { kind: '7z' };
    if (startsWith(bytes, [0x1f, 0x8b])) return { kind: 'gzip' };
    if (startsWith(bytes, [0x4f, 0x67, 0x67, 0x53])) {
      // OggS: the first page names the codec (audio or video; not merged either way)
      const head = ascii(bytes, 0, 96);
      if (head.includes('\x01vorbis')) return { kind: 'audio', ext: 'ogg' };
      if (head.includes('OpusHead')) return { kind: 'audio', ext: 'opus' };
      if (head.includes('\x80theora')) return { kind: 'video', ext: 'ogv' };
      return { kind: 'audio' };
    }
    if (startsWith(bytes, [0x49, 0x44, 0x33])) return { kind: 'audio', ext: 'mp3' }; // ID3 tag
    if (bytes.length > 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 0x06) !== 0) {
      return { kind: 'audio' }; // MPEG frame sync: two bytes are too little to name the format
    }
    if (startsWith(bytes, [0x66, 0x4c, 0x61, 0x43])) return { kind: 'audio', ext: 'flac' }; // fLaC
    if (startsWith(bytes, [0x23, 0x21, 0x41, 0x4d, 0x52])) return { kind: 'audio', ext: 'amr' }; // #!AMR
    if (bytes.length >= 12 && ascii(bytes, 4, 4) === 'ftyp') {
      const brand = ascii(bytes, 8, 4).toLowerCase();
      if (brand === 'm4a ' || brand === 'm4b ') return { kind: 'audio', ext: 'm4a' };
      // HEIC/HEIF photos (iPhone) are in the same box format; "mif1" says HEIF, its other brands which
      if (['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx'].includes(brand)) return { kind: 'heic', ext: 'heic' };
      if (brand === 'mif1' || brand === 'msf1') {
        const size = Math.min(bytes.length, ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0, 64);
        const others = ascii(bytes, 16, Math.max(0, size - 16)).toLowerCase();
        if (/hei[cxms]|hev[cx]/.test(others) || !/avi[fs]/.test(others)) return { kind: 'heic', ext: 'heic' };
      }
      if (brand === 'qt  ') return { kind: 'video', ext: 'mov' };
      if (brand === 'm4v ') return { kind: 'video', ext: 'm4v' };
      if (brand.startsWith('3gp') || brand.startsWith('3g2')) return { kind: 'video', ext: '3gp' };
      if (['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'mmp4', 'dash'].includes(brand)) {
        return { kind: 'video', ext: 'mp4' };
      }
      return { kind: 'video' };
    }
    if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
      // Matroska / WebM: the EBML header names the document type
      const head = ascii(bytes, 0, 64);
      if (head.includes('webm')) return { kind: 'video', ext: 'webm' };
      if (head.includes('matroska')) return { kind: 'video', ext: 'mkv' };
      return { kind: 'video' };
    }
    return null;
  }

  /**
   * Detects the type of a file from its bytes.
   * @param {Uint8Array|ArrayBuffer} input  the whole file, or at least its beginning (ZIP listing needs the end too)
   * @param {string} [name]                  file name, used as a hint only
   */
  function detectFileType(input, name = '') {
    const bytes = toBytes(input);
    const hintExt = extensionOf(name);
    let found = bytes.length > 0 ? detectByMagic(bytes) : null;

    if (found && found.kind === 'ole') {
      // The directory could not tell: the name decides, as before.
      if (hintExt === 'xls' || hintExt === 'xlt') found = { kind: 'xls' };
      else if (hintExt === 'doc' || hintExt === 'dot') found = { kind: 'doc' };
      else if (hintExt === 'ppt' || hintExt === 'pps') found = { kind: 'ppt' };
    }

    if (!found) {
      if (bytes.length === 0) {
        found = { kind: 'unknown' };
      } else {
        const sample = decodeTextSample(bytes);
        found = sample.binary ? { kind: 'unknown' } : { kind: classifyText(sample.text, hintExt) };
      }
    }

    const kind = found.kind;
    const accepted = ACCEPTED_EXT[kind] || [];
    const result = {
      kind,
      group: GROUP_OF[kind] || 'other',
      ext: found.ext || DEFAULT_EXT[kind] || '',
      hintExt,
      extMismatch: Boolean(hintExt) && kind !== 'unknown' && !accepted.includes(hintExt)
    };
    if (found.zip) result.zip = found.zip;
    return result;
  }

  /* ------------------------------------------------------------------------------------------------
   * Files the portal sends without an extension
   *
   * Only a type the first bytes state unmistakably gets an extension: the formats with a signature
   * of their own, ZIP based formats told apart by their entries (UDF, XLSX, DOCX, PPTX, OpenDocument),
   * old Office files told apart by their OLE directory, and text only when it declares itself as
   * HTML or XML on its first line. Anything else stays without an extension; nothing is guessed from
   * the name or the content type the server reported.
   * ---------------------------------------------------------------------------------------------- */

  const CLEAR_KINDS = new Set([
    'pdf', 'udf', 'zip', 'xlsx', 'docx', 'pptx', 'odf', 'xls', 'doc', 'ppt', 'rar', '7z',
    'png', 'jpeg', 'gif', 'bmp', 'webp', 'tiff', 'audio', 'video', 'rtf', 'svg', 'heic'
  ]);

  const KIND_LABELS = Object.freeze({
    pdf: 'PDF',
    udf: 'UYAP belgesi (UDF)',
    zip: 'ZIP arşivi',
    xlsx: 'Excel çalışma kitabı',
    xls: 'Excel çalışma kitabı (eski biçim)',
    docx: 'Word belgesi',
    doc: 'Word belgesi (eski biçim)',
    pptx: 'PowerPoint sunusu',
    ppt: 'PowerPoint sunusu (eski biçim)',
    odf: 'OpenDocument belgesi',
    rar: 'RAR arşivi',
    '7z': '7z arşivi',
    png: 'PNG görüntüsü',
    jpeg: 'JPEG görüntüsü',
    gif: 'GIF görüntüsü',
    bmp: 'BMP görüntüsü',
    webp: 'WebP görüntüsü',
    tiff: 'TIFF görüntüsü',
    html: 'HTML sayfası',
    xml: 'XML belgesi',
    rtf: 'RTF belgesi',
    svg: 'SVG çizimi',
    heic: 'HEIC/HEIF görüntüsü',
    audio: 'ses kaydı',
    video: 'video'
  });

  /** Content types for saving a file under the extension found here (Chrome keeps a name that fits). */
  const MIME_BY_EXTENSION = Object.freeze({
    pdf: 'application/pdf',
    udf: 'application/octet-stream',
    zip: 'application/zip',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    xls: 'application/vnd.ms-excel',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    doc: 'application/msword',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ppt: 'application/vnd.ms-powerpoint',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    odp: 'application/vnd.oasis.opendocument.presentation',
    rar: 'application/vnd.rar',
    '7z': 'application/x-7z-compressed',
    png: 'image/png',
    jpg: 'image/jpeg',
    gif: 'image/gif',
    bmp: 'image/bmp',
    webp: 'image/webp',
    tif: 'image/tiff',
    html: 'text/html',
    xml: 'application/xml',
    rtf: 'application/rtf',
    eml: 'message/rfc822',
    svg: 'image/svg+xml',
    heic: 'image/heic',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
    amr: 'audio/amr',
    m4a: 'audio/mp4',
    mp4: 'video/mp4',
    m4v: 'video/x-m4v',
    mov: 'video/quicktime',
    '3gp': 'video/3gpp',
    avi: 'video/x-msvideo',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    ogv: 'video/ogg'
  });

  /**
   * The setting "PDF’e çevrilecek dosya türleri" (settings.skipPdfKinds): its keys, and the key of a
   * detected kind ('' for a kind the setting does not cover: PDF, data files, what is not converted).
   */
  const PDF_KIND_KEYS = Object.freeze(['udf', 'image', 'tiff', 'table', 'html', 'text', 'archive']);
  const PDF_KIND_OF = Object.freeze({
    udf: 'udf', png: 'image', jpeg: 'image', gif: 'image', bmp: 'image', webp: 'image', tiff: 'tiff',
    xlsx: 'table', xls: 'table', csv: 'table', html: 'html', text: 'text', zip: 'archive'
  });
  function pdfKindOf(kind) {
    return PDF_KIND_OF[kind] || '';
  }

  function mimeForExtension(ext) {
    return MIME_BY_EXTENSION[String(ext || '').replace(/^\./, '').toLowerCase()] || 'application/octet-stream';
  }

  /** HTML or XML only when the text opens with its declaration (after an optional byte order mark). */
  function declaredMarkup(bytes) {
    const sample = decodeTextSample(bytes);
    if (sample.binary) return '';
    const head = sample.text.replace(/^\uFEFF/, '').replace(/^[ \t\r\n]+/, '').slice(0, 1024).toLowerCase();
    if (/^<!doctype\s+html[\s>]/.test(head)) return 'html';
    if (head.startsWith('<?xml')) return classifyText(sample.text, '') === 'html' ? 'html' : 'xml';
    return '';
  }

  /**
   * Extension for a file that arrived without one, decided from its content alone.
   * @param {Uint8Array|ArrayBuffer} input the whole file (ZIP based formats need its end as well)
   * @returns {{ found: boolean, kind: string, ext: string, label: string }}
   *          found: false → the file is kept without an extension (ext '')
   */
  function resolveContentExtension(input) {
    const bytes = toBytes(input);
    if (bytes.length === 0) return { found: false, kind: 'unknown', ext: '', label: '' };
    const t = detectFileType(bytes, '');
    if (CLEAR_KINDS.has(t.kind) && t.ext) {
      return { found: true, kind: t.kind, ext: t.ext, label: KIND_LABELS[t.kind] || t.kind };
    }
    if (t.kind === 'html' || t.kind === 'xml') {
      const declared = declaredMarkup(bytes);
      if (declared) return { found: true, kind: declared, ext: declared, label: KIND_LABELS[declared] };
    }
    return { found: false, kind: t.kind, ext: '', label: '' };
  }

  /**
   * Files that carry no document a reader looks at: machine
   * data (XML, JSON), separate e-signatures, certificates and time stamps, e-Yazışma packages
   * (".eyp": in every package seen, its cover letter and attachments repeat files next to it) and
   * package structure files. By default they are not put into PDFs; the original is saved.
   * System and temporary files inside archives ("__MACOSX/", ".DS_Store", "Thumbs.db",
   * "desktop.ini", "~$…") are never put in.
   * Signed envelopes that hold the document itself (".p7m", ".asice") are not in this list.
   */
  const DATA_FILE_EXTS = new Set(['xml', 'json', 'log', 'eyp', 'p7s', 'sgn', 'imz', 'sig', 'cer', 'crt', 'tsr', 'rels', 'psmdcp']);
  const DATA_FILE_LABELS = Object.freeze({
    xml: 'XML verisi',
    json: 'JSON verisi',
    log: 'kayıt (log) dosyası',
    eyp: 'e-Yazışma paketi',
    p7s: 'e-imza',
    sgn: 'e-imza',
    imz: 'e-imza',
    sig: 'e-imza',
    cer: 'sertifika',
    crt: 'sertifika',
    tsr: 'zaman damgası',
    rels: 'paket yapı dosyası',
    psmdcp: 'paket yapı dosyası'
  });

  /** Whether the content itself is a document, whatever the file is called. */
  function isDocumentContent(type) {
    return Boolean(type) && (CLEAR_KINDS.has(type.kind) || ['html', 'eml', 'text', 'csv'].includes(type.kind));
  }

  // System files are small; a larger file under such a name is told, not passed over
  const SYSTEM_FILE_MAX = 1024 * 1024;

  /**
   * A system file's name is not enough once the content is known: a document called "._x.pdf" is a document.
   * @param {string} name file name or path (inside an archive: its path there)
   * @param {object} [type] detectFileType result, when known (an XML without ".xml" in its name)
   * @param {number} [size] in bytes, when known
   * @returns {'' | 'system' | 'data'}
   */
  function nonContentKind(name, type = null, size = 0) {
    const path = String(name || '').replace(/\\/g, '/');
    const base = path.split('/').pop() || '';
    if (/(^|\/)__MACOSX\//i.test(path) || /^\._/.test(base) || /^(\.ds_store|thumbs\.db|desktop\.ini)$/i.test(base) || base.startsWith('~$')) {
      const settings = /^desktop\.ini$/i.test(base) && type && type.kind === 'text';
      if (settings || !type || (!isDocumentContent(type) && size <= SYSTEM_FILE_MAX)) return 'system';
    }
    const ext = extensionOf(base);
    if (DATA_FILE_EXTS.has(ext)) return 'data';
    if (type && type.kind === 'xml' && !['html', 'htm', 'txt'].includes(ext)) return 'data';
    return '';
  }

  /** Label of a data file ("XML verisi", "e-imza", …) for logs and lists. */
  function nonContentLabel(name) {
    return DATA_FILE_LABELS[extensionOf(String(name || '').split(/[\\/]/).pop())] || 'veri dosyası';
  }

  const exported = {
    FILE_TYPE_GROUPS: GROUP_OF,
    FILE_KIND_LABELS: KIND_LABELS,
    DATA_FILE_EXTS,
    nonContentKind,
    isDocumentContent,
    nonContentLabel,
    detectFileType,
    resolveContentExtension,
    mimeForExtension,
    listZipEntryNames,
    listOleRootEntryNames,
    extensionOf,
    PDF_KIND_KEYS,
    pdfKindOf
  };

  ns.fileType = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
