/**
 * One file → PDF, whatever its type (decided by content, file-type.js), for the PDF copies and the
 * merged PDFs.
 *
 *   PDF                        kept as it is (checked: loadable, not encrypted)
 *   UDF                        udf-pdf.js
 *   TIFF                       tiff-pdf.js
 *   JPEG, PNG                  one page each (JPEG data unchanged; the EXIF orientation is applied)
 *   GIF, BMP, WEBP             decoded by the browser (createImageBitmap), then as PNG
 *   TXT, XML, HTML             doc-convert.js → udf-pdf.js
 *   XLSX, XLS, CSV             doc-convert.js (SheetJS) → udf-pdf.js
 *   anything else              not converted: { ok: false, reason } (the caller writes a placeholder)
 *
 * Every PDF made here carries "/KatipPdf <CONVERTER_VERSION>" in its information dictionary.
 * Runs in the extension and in Node (tests).
 */
(function initKatipConvertPdf(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  /** Changes whenever the converted output changes in a way that warrants making copies again. */
  // 2: long table rows go on on the next page (udf-pdf.js)
  const CONVERTER_VERSION = 5;
  const MARKER_KEY = 'KatipPdf';

  const A4 = { width: 595.28, height: 841.89 };

  function dep(name, file) {
    if (ns[name]) return ns[name];
    if (typeof module === 'object' && module.exports && typeof require === 'function') return require(file);
    throw new Error(`${file} yüklenmemiş.`);
  }

  function pdfLib(opts) {
    if (opts && opts.PDFLib) return opts.PDFLib;
    if (root.PDFLib) return root.PDFLib;
    throw new Error('PDF kütüphanesi yüklenmemiş.');
  }

  /** An Excel binary workbook (XLSB): a spreadsheet package whose workbook is "xl/workbook.bin". */
  function isBinaryWorkbook(type, name) {
    const entries = (type && type.zip && type.zip.entries) || [];
    return entries.some((e) => /^xl\/workbook\.bin$/i.test(String(e))) || /\.xlsb$/i.test(String(name || ''));
  }

  function sheetLib(opts) {
    if (opts && opts.XLSX) return opts.XLSX;
    if (root.XLSX) return root.XLSX;
    return null;
  }

  const TYPE_LABELS = Object.freeze({
    pdf: 'PDF', udf: 'UYAP belgesi (UDF)', zip: 'ZIP arşivi', xlsx: 'Excel (XLSX)', xls: 'Excel (XLS)', csv: 'CSV tablosu',
    docx: 'Word (DOCX)', doc: 'Word (DOC)', pptx: 'PowerPoint (PPTX)', ppt: 'PowerPoint (PPT)', odf: 'OpenDocument',
    ole: 'Office belgesi', rar: 'RAR arşivi', '7z': '7-Zip arşivi', gzip: 'GZIP arşivi', png: 'PNG görüntüsü',
    jpeg: 'JPEG görüntüsü', gif: 'GIF görüntüsü', bmp: 'BMP görüntüsü', webp: 'WEBP görüntüsü', tiff: 'TIFF görüntüsü',
    html: 'HTML sayfası', xml: 'XML dosyası', text: 'Metin dosyası', rtf: 'RTF belgesi', eml: 'E-posta iletisi', svg: 'SVG çizimi', heic: 'HEIC/HEIF görüntüsü', audio: 'Ses dosyası', video: 'Görüntü (video) dosyası',
    unknown: 'Tanınmayan dosya'
  });

  const NOT_CONVERTIBLE = Object.freeze({
    docx: 'Word belgeleri PDF’e dönüştürülmez.',
    doc: 'Word belgeleri PDF’e dönüştürülmez.',
    pptx: 'PowerPoint sunumları PDF’e dönüştürülmez.',
    ppt: 'PowerPoint sunumları PDF’e dönüştürülmez.',
    odf: 'OpenDocument belgeleri PDF’e dönüştürülmez.',
    rtf: 'RTF belgeleri PDF’e dönüştürülmez.',
    eml: 'E-posta iletileri PDF’e dönüştürülmez.',
    svg: 'SVG çizimleri PDF’e dönüştürülmez.',
    heic: 'HEIC/HEIF görüntüleri PDF’e dönüştürülmez.',
    ole: 'Bu Office belgesi PDF’e dönüştürülmez.',
    zip: 'Arşivler içerikleri açılarak işlenir.',
    rar: 'RAR arşivleri açılmaz.',
    '7z': '7-Zip arşivleri açılmaz.',
    gzip: 'GZIP arşivleri açılmaz.',
    audio: 'Ses dosyaları PDF’e eklenemez.',
    video: 'Video dosyaları PDF’e eklenemez.',
    unknown: 'Dosyanın türü anlaşılamadı.'
  });

  function typeLabel(kind) {
    return TYPE_LABELS[kind] || TYPE_LABELS.unknown;
  }

  function markDoc(P, pdfDoc, title, now) {
    pdfDoc.setTitle(title);
    pdfDoc.setProducer('Kâtip');
    pdfDoc.setCreator('Kâtip — PDF kopyası');
    pdfDoc.setCreationDate(now);
    pdfDoc.setModificationDate(now);
    pdfDoc.setLanguage('tr-TR');
    pdfDoc.getInfoDict().set(P.PDFName.of(MARKER_KEY), P.PDFNumber.of(CONVERTER_VERSION));
  }

  function titleOf(name) {
    return String(name || 'belge').replace(/\.[^.]+$/, '');
  }

  // -----------------------------------------------------------------------------------------------
  // Pictures
  // -----------------------------------------------------------------------------------------------

  /** EXIF orientation of a JPEG (1 when absent). */
  function jpegOrientation(b) {
    if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
    let p = 2;
    while (p + 4 < b.length && b[p] === 0xff) {
      const marker = b[p + 1];
      const len = (b[p + 2] << 8) | b[p + 3];
      if (marker === 0xe1 && b[p + 4] === 0x45 && b[p + 5] === 0x78 && b[p + 6] === 0x69 && b[p + 7] === 0x66) {
        const t = p + 10;
        const le = b[t] === 0x49;
        const u16 = (o) => (le ? b[t + o] | (b[t + o + 1] << 8) : (b[t + o] << 8) | b[t + o + 1]);
        const u32 = (o) => (le ? (b[t + o] | (b[t + o + 1] << 8) | (b[t + o + 2] << 16)) + b[t + o + 3] * 0x1000000 : b[t + o] * 0x1000000 + ((b[t + o + 1] << 16) | (b[t + o + 2] << 8) | b[t + o + 3]));
        const ifd = u32(4);
        const n = u16(ifd);
        for (let i = 0; i < n; i++) {
          const e = ifd + 2 + i * 12;
          if (u16(e) === 0x0112) {
            const v = u16(e + 8);
            return v >= 1 && v <= 8 ? v : 1;
          }
        }
        return 1;
      }
      if (marker === 0xda) break;
      p += 2 + len;
    }
    return 1;
  }

  /** Width × height a GIF, BMP or WEBP tells in its head (0 when it cannot be read). */
  function pixelsOf(b, kind) {
    const u16 = (o) => b[o] | (b[o + 1] << 8);
    const u24 = (o) => u16(o) | (b[o + 2] << 16);
    const i32 = (o) => Math.abs(u16(o) | (u16(o + 2) << 16));
    if (b.length < 30) return 0;
    if (kind === 'gif') return u16(6) * u16(8);
    if (kind === 'bmp') return b[14] === 12 ? u16(18) * u16(20) : i32(18) * i32(22);
    if (kind !== 'webp') return 0;
    const form = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (form === 'VP8X') return (u24(24) + 1) * (u24(27) + 1);
    if (form === 'VP8 ') return (u16(26) & 0x3fff) * (u16(28) & 0x3fff);
    const bits = u16(21) + u16(23) * 65536;
    return ((bits & 0x3fff) + 1) * (((bits >>> 14) & 0x3fff) + 1);
  }

  async function defaultDecodeImage(bytes) {
    if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return null;
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, bitmap.width, bitmap.height);
    g.drawImage(bitmap, 0, 0);
    bitmap.close && bitmap.close();
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  }

  /** Adds one page holding a picture; quarter turns from the EXIF orientation are applied. */
  async function addImagePage(P, pdfDoc, img, orientation = 1) {
    // 2, 4, 5 and 7 are 1, 3, 6 and 8 seen in a mirror (some phones' own camera)
    const mirrored = [2, 4, 5, 7].includes(orientation);
    if (mirrored) orientation = { 2: 1, 4: 3, 5: 6, 7: 8 }[orientation];
    const turned = orientation >= 5;
    const iw = turned ? img.height : img.width;
    const ih = turned ? img.width : img.height;
    const landscape = iw > ih;
    const pw = landscape ? A4.height : A4.width;
    const ph = landscape ? A4.width : A4.height;
    // Page-shaped pictures (scans) fill the page; others keep a margin. Never enlarged past 72 dpi.
    const ratio = iw / ih / (pw / ph);
    const margin = ratio > 0.88 && ratio < 1.14 ? 0 : 24;
    const scale = Math.min((pw - 2 * margin) / iw, (ph - 2 * margin) / ih, 1);
    const w = iw * scale;
    const h = ih * scale;
    const page = pdfDoc.addPage([pw, ph]);
    const x = (pw - w) / 2;
    const y = (ph - h) / 2;
    if (mirrored) page.pushOperators(P.pushGraphicsState(), P.concatTransformationMatrix(-1, 0, 0, 1, 2 * x + w, 0));
    if (orientation === 3) page.drawImage(img, { x: x + w, y: y + h, width: w, height: h, rotate: P.degrees(180) });
    else if (orientation === 6) page.drawImage(img, { x, y: y + h, width: h, height: w, rotate: P.degrees(-90) });
    else if (orientation === 8) page.drawImage(img, { x: x + w, y, width: h, height: w, rotate: P.degrees(90) });
    else page.drawImage(img, { x, y, width: w, height: h });
    if (mirrored) page.pushOperators(P.popGraphicsState());
    return page;
  }

  // -----------------------------------------------------------------------------------------------
  // Main
  // -----------------------------------------------------------------------------------------------

  const PAGE_CUT = 'Sayfaya sığmayan içeriği PDF’te eksik kaldı';
  const VARIANT_CUT = 'UDF’de bir alan için birden çok değer var; PDF’e ilk değer yazıldı';
  const UDF_CUT = 'Sayfaya sığmayan ya da çizilemeyen içeriği PDF’te eksik kaldı';

  /**
   * What of a PDF its pages do not show, '' when nothing: files attached to it, and forms whose values
   * are drawn only by the form itself (XFA, NeedAppearances). Merged PDFs take the pages only.
   */
  function pdfLoss(P, doc) {
    try {
      const N = (k) => P.PDFName.of(k);
      const dict = (d, key) => {
        const v = d && typeof d.lookup === 'function' ? d.lookup(N(key)) : null;
        return v instanceof P.PDFDict ? v : null;
      };
      const attached = dict(dict(doc.catalog, 'Names'), 'EmbeddedFiles');
      const list = (key) => (attached && attached.lookup(N(key)) instanceof P.PDFArray ? attached.lookup(N(key)).size() : 0);
      if (list('Names') || list('Kids')) return 'PDF’in içine iliştirilmiş dosyalar birleşik PDF’e alınamadı';
      if (dep('pdfMerge', './pdf-merge.js').hasActions(P, doc)) return 'PDF’teki etkin içerik (betik, program açma, form gönderme, ortam oynatma) birleşik PDF’e alınmadı';
      const form = dict(doc.catalog, 'AcroForm');
      const fields = form ? form.lookup(N('Fields')) : null;
      const needs = form ? form.lookup(N('NeedAppearances')) : null;
      if (form && (form.has(N('XFA')) || (needs === P.PDFBool.True && fields instanceof P.PDFArray && fields.size() > 0))) return 'PDF’teki form alanları birleşik PDF’te eksik görünebilir';
      return '';
    } catch {
      return 'PDF’in yapısı tümüyle okunamadı; birleşik PDF’te eksik kalan bölüm olabilir';
    }
  }

  /** Whether a picture has more than one frame (GIF; animated PNG and WEBP): only the first is drawn. */
  function isAnimated(bytes, kind) {
    const has = (tag) => {
      const t = [...tag].map((c) => c.charCodeAt(0));
      for (let i = 12; i + 4 <= bytes.length; i++) if (bytes[i] === t[0] && bytes[i + 1] === t[1] && bytes[i + 2] === t[2] && bytes[i + 3] === t[3]) return true;
      return false;
    };
    if (kind === 'webp') return has('ANMF');
    if (kind === 'png') return has('acTL');
    if (kind !== 'gif') return false;
    // GIF: count the picture blocks
    let p = 13 + (bytes[10] & 0x80 ? 3 << ((bytes[10] & 7) + 1) : 0);
    const skipBlocks = () => {
      while (p < bytes.length && bytes[p]) p += bytes[p] + 1;
      p += 1;
    };
    let frames = 0;
    while (p < bytes.length) {
      if (bytes[p] === 0x2c) {
        frames += 1;
        if (frames > 1) return true;
        const flags = bytes[p + 9];
        p += 11 + (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
        skipBlocks();
      } else if (bytes[p] === 0x21) {
        p += 2;
        skipBlocks();
      } else break;
    }
    return false;
  }

  /**
   * @param {Uint8Array} bytes
   * @param {object} opts
   *   name           file name (title, type hint)
   *   type           file-type.js result (detected when absent)
   *   loadFont(file) → bytes   (fonts for text, HTML, tables, UDF)
   *   PDFLib?, XLSX?           libraries (globals when absent)
   *   decodeImage?(bytes, kind) → PNG bytes  (GIF/BMP/WEBP; the browser's decoder when absent)
   *   tableMode?     'fit' | 'actual' | 'none' (spreadsheets are not put into PDFs)
   *   skipKinds?     keys of file-type.js PDF_KIND_KEYS not turned into PDFs (settings.skipPdfKinds)
   *   udfAlone?      the other files in a UDF's archive are handled by the caller
   *   now?           Date
   * @returns {Promise<{ ok: true, bytes, pages, method, warnings, truncated?, truncatedReason? } | { ok: false, reason, typeLabel }>}
   *   truncated: not everything of the file is in the PDF; its original must be kept (for a PDF: not
   *   everything of it is in its pages, which is what a merged PDF takes)
   */
  /** True when the kind is one the user left out of "PDF’e çevrilecek dosya türleri". */
  function skippedBySettings(kind, skipKinds) {
    if (!Array.isArray(skipKinds) || !skipKinds.length) return false;
    const key = dep('fileType', '../shared/file-type.js').pdfKindOf(kind);
    return Boolean(key) && skipKinds.includes(key);
  }

  const MAX_WORKBOOK = 256 * 1024 * 1024;

  /**
   * An XLSX is a ZIP archive the table reader unpacks whole, whatever comes out: its parts are unpacked
   * here first, none of them past the size it tells.
   */
  async function checkWorkbook(bytes) {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return;
    const zr = dep('zipReader', '../shared/zip-reader.js');
    const entries = zr.listZipEntries(bytes).filter((e) => !e.dir);
    if (entries.reduce((s, e) => s + e.size, 0) > MAX_WORKBOOK) throw new Error('tablo, açılamayacak kadar büyük');
    for (const e of entries) await zr.readZipEntry(bytes, e, { maxEntrySize: MAX_WORKBOOK });
  }

  async function convertToPdf(bytes, opts = {}) {
    const P = pdfLib(opts);
    const type = opts.type || dep('fileType', '../shared/file-type.js').detectFileType(bytes, opts.name || '');
    const kind = type.kind;
    const now = opts.now instanceof Date ? opts.now : new Date();
    const title = titleOf(opts.name);
    const label = typeLabel(kind);
    const no = (reason) => ({ ok: false, reason, typeLabel: label });
    const cut = (reason) => (reason ? { truncated: true, truncatedReason: reason.replace(/\.$/, '') } : { truncated: false });

    if (!bytes || !bytes.length) return no('Dosya boş.');
    if (skippedBySettings(kind, opts.skipKinds)) return { ...no(`${label} ayara göre PDF’e çevrilmez.`), skipped: true };

    try {
      if (kind === 'pdf') {
        let doc;
        try {
          doc = await P.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
        } catch {
          return no('PDF dosyası açılamadı (bozuk olabilir).');
        }
        if (doc.isEncrypted) return no('PDF dosyası şifreli; sayfaları kopyalanamaz.');
        return { ok: true, bytes, pages: doc.getPageCount(), method: 'pdf', warnings: [], original: true, ...cut(pdfLoss(P, doc)) };
      }

      if (kind === 'udf') {
        const r = await dep('udfPdf', './udf-pdf.js').udfToPdf(bytes, { loadFont: opts.loadFont, PDFLib: P, sourceName: opts.name, now });
        // Only the setting keepVariantOriginals makes different values of a field a reason to keep it.
        const variants = r.variants || [];
        const other = !r.truncated && !opts.udfAlone && r.otherEntries && r.otherEntries.length;
        if (variants.length && opts.keepVariants && !r.truncated && !other) return { ok: true, bytes: r.bytes, pages: r.pages, method: 'udf', warnings: r.warnings, variants, variantsOnly: true, ...cut(VARIANT_CUT) };
        return { ok: true, bytes: r.bytes, pages: r.pages, method: 'udf', warnings: r.warnings, variants, ...(r.truncated ? cut(r.truncatedReason || UDF_CUT) : cut(!opts.udfAlone && r.otherEntries && r.otherEntries.length ? 'UDF dosyasının içindeki diğer dosyalar PDF’e alınmadı' : '')) };
      }

      if (kind === 'tiff') {
        const pdfDoc = await P.PDFDocument.create({ updateMetadata: false });
        markDoc(P, pdfDoc, title, now);
        const r = await dep('tiffPdf', './tiff-pdf.js').addTiffPages(pdfDoc, bytes, { PDFLib: P });
        if (!r.pages) return no(r.unsupported.length ? r.unsupported[0].reason : 'TIFF dosyasında sayfa bulunamadı.');
        if (r.unsupported.length) return no(`TIFF dosyasının ${r.unsupported.length} sayfası okunamadı: ${r.unsupported[0].reason}`);
        return { ok: true, bytes: await pdfDoc.save({ useObjectStreams: false }), pages: r.pages, method: 'tiff', warnings: r.warnings, ...cut(r.warnings.join(' ')) };
      }

      if (kind === 'jpeg' || kind === 'png' || kind === 'gif' || kind === 'bmp' || kind === 'webp') {
        const pdfDoc = await P.PDFDocument.create({ updateMetadata: false });
        markDoc(P, pdfDoc, title, now);
        let img;
        let orientation = 1;
        if (kind === 'jpeg') {
          img = await pdfDoc.embedJpg(bytes);
          orientation = jpegOrientation(bytes);
        } else if (kind === 'png') img = await pdfDoc.embedPng(await dep('udfPdf', './udf-pdf.js').safePng(bytes));
        else {
          if (pixelsOf(bytes, kind) > dep('udfPdf', './udf-pdf.js').MAX_PIXELS) return no('Görüntü, PDF’e alınamayacak kadar büyük.');
          const png = await (opts.decodeImage || defaultDecodeImage)(bytes, kind);
          if (!png) return no('Bu görüntü türü bu ortamda çözülemedi.');
          img = await pdfDoc.embedPng(png);
        }
        await addImagePage(P, pdfDoc, img, orientation);
        return { ok: true, bytes: await pdfDoc.save({ useObjectStreams: false }), pages: 1, method: 'image', warnings: [], ...cut(isAnimated(bytes, kind) ? 'Hareketli görüntünün yalnızca ilk karesi PDF’e alındı' : '') };
      }

      const dc = dep('docConvert', './doc-convert.js');
      let doc = null;
      let method = '';
      if (kind === 'html') {
        doc = dc.htmlToDoc(bytes);
        method = 'html';
      } else if (kind === 'xml') {
        doc = dc.xmlToDoc(bytes);
        method = 'xml';
      } else if (kind === 'text') {
        doc = dc.textToDoc(bytes);
        method = 'text';
      } else if (kind === 'xlsx' || kind === 'xls' || kind === 'csv') {
        if (opts.tableMode === 'none') return no('Elektronik tablolar ayara göre PDF’e eklenmez.');
        // The binary workbook (XLSB) is read by the table reader into ever more memory on some real
        // files (a few kilobytes took more than 1.5 GB), which brings the whole extension down: it is
        // kept as it is.
        if (isBinaryWorkbook(type, opts.name)) return no('Excel ikili çalışma kitapları (XLSB) PDF’e dönüştürülmez.');
        const XLSX = sheetLib(opts);
        if (!XLSX) return no('Tablo okuyucu yüklenmemiş.');
        await checkWorkbook(bytes);
        doc = dc.tableToDoc(XLSX, bytes, { mode: opts.tableMode, csv: kind === 'csv' });
        method = 'table';
      }
      if (doc) {
        const r = await dep('udfPdf', './udf-pdf.js').renderUdfDocument(doc, {
          loadFont: opts.loadFont,
          PDFLib: P,
          sourceName: opts.name,
          title,
          now,
          noteText: '',
          creator: 'Kâtip — PDF kopyası',
          markerKey: MARKER_KEY,
          markerVersion: CONVERTER_VERSION
        });
        return { ok: true, bytes: r.bytes, pages: r.pages, method, warnings: [...r.warnings, ...(doc.incomplete ? [`${doc.incomplete}.`] : [])], ...cut(doc.incomplete || (r.truncated ? PAGE_CUT : '')) };
      }
      return no(NOT_CONVERTIBLE[kind] || NOT_CONVERTIBLE.unknown);
    } catch (err) {
      return no(`Dönüştürülemedi: ${(err && err.message) || 'bilinmeyen hata'}`);
    }
  }

  /** Placeholder page for a file that could not go into the PDF. */
  async function placeholderPdf(info, opts = {}) {
    const P = pdfLib(opts);
    const doc = dep('docConvert', './doc-convert.js').placeholderDoc(info);
    const r = await dep('udfPdf', './udf-pdf.js').renderUdfDocument(doc, {
      loadFont: opts.loadFont,
      PDFLib: P,
      title: `Eklenemeyen dosya: ${info.name || ''}`,
      now: opts.now instanceof Date ? opts.now : new Date(),
      noteText: '',
      creator: 'Kâtip',
      markerKey: MARKER_KEY,
      markerVersion: CONVERTER_VERSION
    });
    return { bytes: r.bytes, pages: r.pages };
  }

  const exported = { convertToPdf, placeholderPdf, jpegOrientation, typeLabel, skippedBySettings, CONVERTER_VERSION, MARKER_KEY };
  ns.convertPdf = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
