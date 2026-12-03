(function initUyapSignature(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  /**
   * Normalizes an encrypted evrak_id strictly for in-memory deduplication during an active session.
   * Never persist or export the returned value.
   */
  function normalizeEvrakIdInMemory(rawAttr) {
    if (!rawAttr || typeof rawAttr !== 'string') {
      return '';
    }
    return rawAttr
      .replace(/&quot;/gi, '"')
      .replace(/^[\s"']+|[\s"']+$/g, '')
      .trim();
  }

  /**
   * Safely extracts structured metadata fields from UYAP's HTML tooltip (`data-original-title` / `title`)
   * without executing scripts or inserting HTML into the live DOM.
   */
  function parseTooltipMetadata(rawTooltipHtml) {
    const empty = {
      birimEvrakNo: '',
      onayTarihi: '',
      gonderenYer: '',
      gonderenDosyaNo: '',
      sistemTarihi: '',
      turu: '',
      tipi: ''
    };
    if (!rawTooltipHtml || typeof rawTooltipHtml !== 'string') {
      return empty;
    }

    const decoded = rawTooltipHtml
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/gi, '&')
      .replace(/&nbsp;/gi, ' ');

    // Split <div>...</div> or <br> lines into plain text key: value pairs
    const lines = decoded
      .replace(/<\s*\/?\s*(div|p|br|li|tr)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const meta = { ...empty };
    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;
      const key = line.slice(0, colonIdx).trim().toLocaleLowerCase('tr-TR');
      const val = line.slice(colonIdx + 1).trim();
      if (!val) continue;

      if (key.includes('birim evrak no') || key === 'evrak no') {
        meta.birimEvrakNo = val;
      } else if (key.includes('onaylandığı tarih') || key.includes('onay tarihi')) {
        meta.onayTarihi = val;
      } else if (key.includes('sisteme gönderildiği tarih') || key.includes('gönderildiği tarih')) {
        meta.sistemTarihi = val;
      } else if (key.includes('gönderen dosya no')) {
        meta.gonderenDosyaNo = val;
      } else if (key.includes('gönderen yer')) {
        meta.gonderenYer = val;
      } else if (key === 'türü' || key === 'evrak türü') {
        meta.turu = val;
      } else if (key === 'tipi') {
        meta.tipi = val;
      }
    }

    return meta;
  }

  function normToken(val) {
    return String(val || '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .toLocaleLowerCase('tr-TR');
  }

  /**
   * Builds a stable, non-secret canonical identity string for a main document
   * (independent of folder location so "Dosyaya Eklenen Son 20 Evrak" matches its real folder copy,
   * and independent of session-encrypted evrak_id so re-runs across sessions match).
   */
  function buildMainDocSignature(caseTitle, label, meta, sameSignatureOrdinal = 1) {
    const m = meta || {};
    const hasRichMeta = Boolean(m.birimEvrakNo || m.onayTarihi || m.sistemTarihi || m.turu);
    const parts = [
      'v1:main',
      normToken(caseTitle),
      normToken(m.birimEvrakNo),
      normToken(m.onayTarihi),
      normToken(m.sistemTarihi),
      normToken(m.turu),
      normToken(m.tipi),
      normToken(label),
      hasRichMeta && m.birimEvrakNo ? '1' : String(sameSignatureOrdinal || 1)
    ];
    return parts.join('|');
  }

  /**
   * Builds a stable, non-secret canonical identity string for an attachment (alt evrak / ek).
   * Never includes evrak_id or numeric ana_evrak_id.
   */
  function buildAttachmentSignature(parentCanonicalSignature, attachmentIndex, attachmentLabel) {
    return [
      'v1:att',
      String(parentCanonicalSignature || ''),
      String(attachmentIndex || 1),
      normToken(attachmentLabel)
    ].join('|');
  }

  function buildCaseSignature(caseTitle) {
    return `v1:case|${normToken(caseTitle || 'default_case')}`;
  }

  /**
   * Computes SHA-256 hex digest using Web Crypto API (available in Chrome SW, Content Script, Popup, and Node 20+).
   */
  async function sha256Hex(input) {
    const data = new TextEncoder().encode(String(input || ''));
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (subtle && typeof subtle.digest === 'function') {
      const hashBuffer = await subtle.digest('SHA-256', data);
      const bytes = new Uint8Array(hashBuffer);
      let hex = '';
      for (let i = 0; i < bytes.length; i += 1) {
        hex += bytes[i].toString(16).padStart(2, '0');
      }
      return hex;
    }

    // Fallback FNV-1a double-width only if subtle crypto is unavailable in an exotic test context
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < data.length; i += 1) {
      h1 ^= data[i];
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= data[i] ^ (i & 0xff);
      h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  }

  const exported = {
    normalizeEvrakIdInMemory,
    parseTooltipMetadata,
    buildMainDocSignature,
    buildAttachmentSignature,
    buildCaseSignature,
    sha256Hex
  };

  Object.assign(ns, exported);

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
