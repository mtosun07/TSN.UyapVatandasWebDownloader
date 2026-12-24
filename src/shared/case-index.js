(function initKatipCaseIndex(root) {
  'use strict';

  /**
   * Case index (dizin.html, dizin.csv) and integrity report (butunluk-raporu.txt).
   *
   * Pure functions: no DOM, no chrome.*; the texts are built from
   *  - the documents of the case as UYAP lists them (naming.describeIndexDocuments), and
   *  - the files found in the case folder ([{ path, size, lastModified }], paths relative to the
   *    case folder), matched to the documents with the folder-sync rules.
   * The files themselves are written by the post-processing steps (case-index-steps.js).
   *
   * Every output works without the internet: the HTML file carries its own styles and script, and
   * links to the documents with paths relative to the case folder.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const { ADDRESS } = (ns.portal && ns.portal.definitions) || require('../portal/definitions.js');

  function syncRules() {
    if (typeof ns.analyzeFolderAgainstManifest === 'function') return ns;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      require('./naming.js');
      require('./generated-files.js');
      return require('./folder-sync.js');
    }
    throw new Error('folder-sync.js yüklenmemiş.');
  }

  function finalizer() {
    if (typeof ns.finalizeRelativeFilename === 'function') return ns.finalizeRelativeFilename;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('./naming.js').finalizeRelativeFilename;
    }
    return undefined;
  }

  /** Status of a document in the index. */
  const STATUS = Object.freeze({
    PRESENT: 'present',
    NO_EXTENSION: 'noExtension',
    MISSING: 'missing',
    FAILED: 'failed',
    // Not in the folder because a selective or "only new" download left it out.
    NOT_SELECTED: 'notSelected',
    // The original was not kept: its content is in a merged PDF that lists it (/KatipDosyalar).
    MERGED: 'merged'
  });

  /** Attachments UYAP announces for a document but that are not (all) listed (naming.attachmentGapOf). */
  const GAP_TEXT = Object.freeze({
    notRead: 'Ekleri portalda açılamadı; indirilmedi',
    notShown: 'UYAP bu evrakın eki olduğunu bildiriyor ancak eki göstermiyor (ek, davada ayrıca ana evrak olarak bulunuyor olabilir)',
    fewer: 'UYAP bu evrakta bildirdiğinden az ek gösteriyor'
  });

  const STATUS_LABELS = Object.freeze({
    present: 'Klasörde',
    noExtension: 'Klasörde; tür anlaşılamadı (uzantısız)',
    missing: 'Klasörde bulunamadı',
    failed: 'İndirilemedi',
    notSelected: 'Seçilmedi (indirilmedi)',
    merged: 'Birleşik PDF’te'
  });

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  const nf = new Intl.NumberFormat('tr-TR');

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Link to a file relative to the case folder; every segment is percent-encoded. */
  function relativeHref(relPath) {
    return String(relPath || '')
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function formatSize(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1024) return `${nf.format(n)} B`;
    const units = ['KB', 'MB', 'GB'];
    let v = n / 1024;
    let u = 0;
    while (v >= 1024 && u < units.length - 1) {
      v /= 1024;
      u += 1;
    }
    return `${new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(v)} ${units[u]}`;
  }

  /** "2025-05-14" → "14.05.2025" */
  function formatDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  }

  function pad(n) {
    return String(n).padStart(2, '0');
  }

  /** Local date and time with the UTC offset: "2026-12-04 17:20:05 (UTC+03:00)". */
  function formatTimestamp(ms) {
    const t = Number(ms);
    if (!Number.isFinite(t) || t <= 0) return '';
    const d = new Date(t);
    const off = -d.getTimezoneOffset();
    const sign = off >= 0 ? '+' : '-';
    const abs = Math.abs(off);
    return (
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
      `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ` +
      `(UTC${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)})`
    );
  }

  function trCompare(a, b) {
    return String(a || '').localeCompare(String(b || ''), 'tr', { sensitivity: 'base', numeric: true });
  }

  /** "x.pdf" before "x (1).pdf" before "x (2).pdf": the file saved first is the one an entry keeps. */
  function fileOrderKey(path) {
    const m = String(path).match(/^(.*?)( \((\d+)\))?(\.[a-z0-9]{1,8})?$/i);
    if (!m) return [String(path), 0];
    return [`${m[1]}${m[4] || ''}`, m[3] ? Number(m[3]) : 0];
  }

  function sortFiles(files) {
    return (Array.isArray(files) ? files : [])
      .filter((f) => f && typeof f.path === 'string' && f.path)
      .map((f) => ({ ...f, path: f.path.replace(/\\/g, '/').replace(/^\/+/, '') }))
      .sort((a, b) => {
        const ka = fileOrderKey(a.path);
        const kb = fileOrderKey(b.path);
        if (ka[0] !== kb[0]) return ka[0] < kb[0] ? -1 : 1;
        return ka[1] - kb[1];
      });
  }

  /**
   * Types Chrome shows itself. Any other file (UDF, TIFF, Office, archives …) would be downloaded
   * again into Chrome's download folder when its link is clicked; for those the page copies the
   * file's full path instead, to be opened in the File Explorer with the program that handles it.
   */
  const BROWSER_VIEWABLE_EXTS = Object.freeze([
    'pdf', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'txt', 'xml', 'html', 'htm',
    'mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'mp4', 'm4v', 'webm', 'ogv'
  ]);

  function isBrowserViewable(path) {
    const m = String(path || '').match(/\.([a-z0-9]{1,8})$/i);
    return Boolean(m) && BROWSER_VIEWABLE_EXTS.includes(m[1].toLowerCase());
  }

  function hasExtension(path) {
    const name = String(path || '').split('/').pop() || '';
    return /\.[a-z0-9]{1,8}$/i.test(name);
  }

  // ---------------------------------------------------------------------------
  // Model
  // ---------------------------------------------------------------------------

  /**
   * Matches the documents to the files in the case folder and puts them in chronological order:
   * main documents by date (tree order for the same date or no date, undated ones last), each
   * followed by its attachments.
   *
   * @param {object} input {
   *   caseTitle, caseFolderName, rootFolderName, generatedAt (ms), appVersion,
   *   documents: naming.describeIndexDocuments(...) records (+ runOutcome: 'failed' for a document
   *              that could not be downloaded in the run that produced the index, 'notSelected' for
   *              one that run left out; + isNew: new since the case's last download),
   *   files:     [{ path, size, lastModified }] relative to the case folder
   * }
   * @returns {{ caseTitle, caseFolderName, generatedAt, appVersion, rows, counts }}
   */
  function buildCaseIndexModel(input = {}) {
    const docs = Array.isArray(input.documents) ? input.documents : [];
    const files = sortFiles(input.files);
    const caseFolderName = String(input.caseFolderName || '');
    const rootFolderName = String(input.rootFolderName || 'UYAP_Evraklar');

    const manifest = {
      caseFolderName,
      rootFolderName,
      entries: docs.map((d, i) => ({ h: String(i), c: 0, stem: d.stem, g: String(d.globalNo || ''), label: d.label }))
    };
    const analysis = syncRules().analyzeFolderAgainstManifest(manifest, files, caseFolderName, finalizer());
    const fileByIndex = new Map((analysis.matchedFiles || []).map((m) => [m.index, m]));
    const generated = analysis.generatedFiles || [];
    const norm = (p) => String(p || '').normalize('NFC').toLocaleLowerCase('tr-TR');
    // PDF copies of documents ("<name>.pdf" next to "<name>.udf", ".zip", ".tif" …), linked from their row.
    const copies = new Set(generated.filter((g) => g.kind === 'converted').map((g) => norm(g.path)));
    const pdfCopyOf = (path) => {
      if (!path || /\.pdf$/i.test(path) || !/\.[a-z0-9]{1,8}$/i.test(path)) return '';
      const pdf = path.replace(/\.[a-z0-9]+$/i, '.pdf');
      return copies.has(norm(pdf)) ? pdf : '';
    };
    // Merged PDFs of the documents ("<name>-birlesik(-N).pdf" next to "<name>-anaevrak.*", or
    // "birlesik(-N).pdf" in the document's own folder), linked from the main document's row.
    const mergedFiles = generated.filter((g) => g.kind === 'document_merged').map((g) => g.path).sort(comparePartPaths);
    const mergedOf = (path) => {
      if (!path) return [];
      const slash = path.lastIndexOf('/');
      const dir = slash >= 0 ? path.slice(0, slash + 1) : '';
      const base = path.slice(slash + 1).replace(/\.[a-z0-9]{1,8}$/i, '').replace(/-anaevrak$/i, '');
      return mergedFiles.filter((m) => {
        if (!norm(m).startsWith(norm(dir)) || m.slice(dir.length).includes('/')) return false;
        const parts = norm(m.slice(dir.length)).match(/^(?:(.*)-)?birlesik(?:-\d+)?\.pdf$/);
        if (!parts) return false;
        return parts[1] === undefined ? Boolean(dir) : parts[1] === norm(base);
      });
    };
    // The case merged PDF and its parts, at the top of the case folder.
    const caseMerged = generated
      .filter((g) => g.kind === 'case_merged')
      .sort((a, b) => comparePartPaths(a.path, b.path))
      .map((g) => ({ path: g.path, size: g.size }));

    // UDF fields with different values (merged-pdf.js): told by the PDF that shows the first one
    const variantsAt = new Map((Array.isArray(files) ? files : []).filter((f) => Array.isArray(f.variants) && f.variants.length).map((f) => [norm(f.path), f.variants]));

    const rows = docs.map((d, i) => {
      const file = fileByIndex.get(i) || null;
      let status = STATUS.MISSING;
      const inMerged = file && file.inMerged ? file : null;
      if (inMerged) status = STATUS.MERGED;
      else if (file) status = hasExtension(file.path) ? STATUS.PRESENT : STATUS.NO_EXTENSION;
      else if (d.runOutcome === 'failed') status = STATUS.FAILED;
      else if (d.runOutcome === 'notSelected') status = STATUS.NOT_SELECTED;
      return {
        key: i,
        parentKey: Number.isInteger(d.parentKey) ? d.parentKey : -1,
        label: String(d.label || ''),
        date: String(d.date || ''),
        type: String(d.type || ''),
        evrakNo: String(d.evrakNo || ''),
        // Global evrak no: from the UYAP tree when it tells it, otherwise from the saved file's name.
        globalNo: String(d.globalNo || (file && file.globalNo) || ''),
        esas: String(d.esas || ''),
        folders: String(d.folders || ''),
        isAttachment: Boolean(d.isAttachment),
        attachmentIndex: Number(d.attachmentIndex) || 0,
        attachmentGap: GAP_TEXT[d.attachmentGap] ? d.attachmentGap : '',
        parentLabel: String(d.parentLabel || ''),
        // A file saved under a new number (renumberUnmerged) is matched by its planned name.
        path: file && !inMerged ? file.diskPath || file.path : '',
        mergedIn: inMerged ? inMerged.inMerged : '',
        // The file's path as the merged PDF lists it (its original is not in the folder)
        listedPath: inMerged ? inMerged.path : '',
        sha256: inMerged ? inMerged.sha256 || '' : '',
        pdfPath: file && !inMerged ? pdfCopyOf(file.path) : '',
        variants: file ? variantsAt.get(norm(file.path)) || variantsAt.get(norm(inMerged ? '' : pdfCopyOf(file.path))) || [] : [],
        mergedPaths: file && !d.isAttachment ? mergedOf(file.path) : [],
        size: file && typeof file.size === 'number' && file.size >= 0 ? file.size : null,
        savedAt: file && Number(file.lastModified) > 0 ? Number(file.lastModified) : 0,
        status,
        isNew: Boolean(d.isNew),
        order: 0
      };
    });

    // Chronological order; attachments directly after their main document.
    const childrenOf = new Map();
    const tops = [];
    for (const r of rows) {
      if (r.isAttachment && r.parentKey >= 0 && r.parentKey < rows.length && !rows[r.parentKey].isAttachment) {
        if (!childrenOf.has(r.parentKey)) childrenOf.set(r.parentKey, []);
        childrenOf.get(r.parentKey).push(r);
      } else {
        tops.push(r);
      }
    }
    tops.sort((a, b) => {
      if (a.date && b.date && a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (Boolean(a.date) !== Boolean(b.date)) return a.date ? -1 : 1;
      return a.key - b.key;
    });
    const ordered = [];
    for (const top of tops) {
      ordered.push(top);
      for (const child of childrenOf.get(top.key) || []) ordered.push(child);
    }
    ordered.forEach((r, i) => {
      r.order = i + 1;
    });
    // An attachment that is also a document of the case in its own right (UYAP attaches, e.g., the
    // request a decision answers): the main document with the same global evrak no.
    const mainByNo = new Map();
    for (const r of ordered) if (!r.isAttachment && r.globalNo && !mainByNo.has(r.globalNo)) mainByNo.set(r.globalNo, r);
    for (const r of rows) {
      const m = r.isAttachment && r.globalNo ? mainByNo.get(r.globalNo) : null;
      r.sameAs = m ? { order: m.order, label: m.label, date: m.date } : null;
    }

    const counts = {
      documents: rows.filter((r) => !r.isAttachment).length,
      attachments: rows.filter((r) => r.isAttachment).length,
      present: rows.filter((r) => r.status === STATUS.PRESENT || r.status === STATUS.NO_EXTENSION).length,
      inMerged: rows.filter((r) => r.status === STATUS.MERGED).length,
      noExtension: rows.filter((r) => r.status === STATUS.NO_EXTENSION).length,
      missing: rows.filter((r) => r.status === STATUS.MISSING).length,
      failed: rows.filter((r) => r.status === STATUS.FAILED).length,
      notSelected: rows.filter((r) => r.status === STATUS.NOT_SELECTED).length,
      newDocs: rows.filter((r) => r.isNew).length,
      variants: rows.filter((r) => r.variants.length > 0).length,
      totalSize: rows.reduce((sum, r) => sum + (r.size || 0), 0)
    };

    return {
      caseTitle: String(input.caseTitle || caseFolderName),
      caseFolderName,
      generatedAt: Number(input.generatedAt) || Date.now(),
      appVersion: String(input.appVersion || ''),
      rows: ordered,
      counts,
      parties: normalizeParties(input.parties),
      details: normalizeCaseDetails(input.details),
      caseMerged
    };
  }

  /** "x.pdf", "x-1.pdf", "x-2.pdf", "x-10.pdf": parts in their order. */
  function comparePartPaths(a, b) {
    const num = (p) => {
      const m = String(p).match(/-(\d+)\.pdf$/i);
      return m ? Number(m[1]) : 0;
    };
    const stem = (p) => String(p).replace(/(-\d+)?\.pdf$/i, '');
    if (stem(a) !== stem(b)) return stem(a) < stem(b) ? -1 : 1;
    return num(a) - num(b);
  }

  // ---------------------------------------------------------------------------
  // Case details (Dosya Ayrıntı Bilgileri)
  // ---------------------------------------------------------------------------

  /**
   * { fields: [{ label, value }] } as read from the Dosya Ayrıntı Bilgileri tab, in the order the
   * tab shows them → { fields }; null when the tab was not read or shows nothing.
   */
  /** Links to the case merged PDF (and its parts) under the counts. */
  function renderCaseMergedLine(parts) {
    if (!Array.isArray(parts) || parts.length === 0) return '';
    const links = parts.map((p, i) => `<span><a class="merged-link" href="${escapeHtml(relativeHref(p.path))}" target="_blank" title="${escapeHtml(p.path)}">${escapeHtml(parts.length > 1 ? `Bölüm ${i + 1}` : p.path)}</a>${typeof p.size === 'number' ? ` <span class="merged-size">(${escapeHtml(formatSize(p.size))})</span>` : ''}</span>`);
    const note = parts.length > 1 ? `<span class="merged-note">${parts.length} bölüm</span>` : '';
    return `<section class="merged" aria-label="Dava dosyasının birleşik PDF’i"><span class="merged-title">Dava dosyasının birleşik PDF’i</span>${note}<span class="merged-links">${links.join(' ')}</span></section>`;
  }

  function normalizeCaseDetails(input) {
    if (!input || !Array.isArray(input.fields)) return null;
    const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const fields = input.fields
      .map((f) => ({ label: clean(f && f.label).replace(/\s*:$/, ''), value: clean(f && f.value) }))
      .filter((f) => f.label);
    return fields.length > 0 ? { fields } : null;
  }

  /**
   * dosya_ayrinti_bilgileri.txt: plain text, UTF-8 without a byte order mark, CRLF line ends; one
   * "Alan : Değer" line per field, in the order of the Dosya Ayrıntı Bilgileri tab.
   */
  function renderCaseDetailsText(details, meta = {}) {
    const d = normalizeCaseDetails(details);
    if (!d) return '';
    const L = [];
    L.push('Kâtip · Dosya ayrıntı bilgileri');
    L.push('');
    L.push(`Dava dosyası : ${meta.caseTitle || ''}`);
    L.push(`Kaynak       : ${ADDRESS.NAME} (https://${ADDRESS.HOST}), Dosya Ayrıntı Bilgileri sekmesi`);
    L.push(`Oluşturulma  : ${formatTimestamp(meta.generatedAt || Date.now())}`);
    L.push(`Oluşturan    : Kâtip${meta.appVersion ? ` ${meta.appVersion}` : ''}`);
    L.push('');
    L.push('Bu dosya Kâtip tarafından her indirme ve eşitleme sonunda yeniden yazılır; dosyaya yapılan değişiklikler korunmaz.');
    L.push('');
    const width = Math.max(...d.fields.map((f) => f.label.length));
    for (const f of d.fields) {
      L.push(`${f.label.padEnd(width, ' ')} : ${f.value || '-'}`);
    }
    return `${L.join('\r\n')}\r\n`;
  }

  function renderCaseDetailsSection(d) {
    if (!d) return '';
    const items = d.fields
      .map((f) => `<div><dt>${escapeHtml(f.label)}</dt><dd>${escapeHtml(f.value || '-')}</dd></div>`)
      .join('\n');
    return `<section class="parties details">
<details id="details" open>
<summary>Dosya Ayrıntı Bilgileri</summary>
<dl class="dgrid">
${items}
</dl>
</details>
</section>`;
  }

  // ---------------------------------------------------------------------------
  // Parties (Taraf Bilgileri)
  // ---------------------------------------------------------------------------

  /**
   * { total, rows: [{ rol, tipi, adi, vekil: [..] }] } as read from the Taraf Bilgileri tab →
   * { total, rows, complete }; null when the parties were not read. total is the number UYAP shows;
   * complete is false when fewer parties could be read.
   */
  function normalizeParties(input) {
    if (!input || !Array.isArray(input.rows)) return null;
    const clean = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    const rows = input.rows
      .map((r) => ({
        rol: clean(r && r.rol),
        tipi: clean(r && r.tipi),
        adi: clean(r && r.adi),
        vekil: (Array.isArray(r && r.vekil) ? r.vekil : []).map(clean).filter(Boolean)
      }))
      .filter((r) => r.rol || r.adi);
    const shown = Number(input.total);
    const total = Number.isInteger(shown) && shown >= 0 ? shown : rows.length;
    return { total, rows, complete: rows.length >= total };
  }

  /** Parties grouped by role, roles in the order UYAP lists them. */
  function groupPartiesByRole(rows) {
    const groups = new Map();
    for (const r of rows || []) {
      const key = r.rol || 'Rolü belirtilmemiş';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    return Array.from(groups, ([rol, list]) => ({ rol, list }));
  }

  function partiesIncompleteText(p) {
    return `UYAP bu dava dosyasında ${nf.format(p.total)} taraf gösteriyor; ${nf.format(p.rows.length)} taraf okunabildi. Liste eksik olabilir.`;
  }

  /**
   * taraflar.txt: plain text, UTF-8 without a byte order mark, CRLF line ends; parties grouped by
   * role and numbered. Only what the Taraf Bilgileri tab shows (Rol, Tipi, Adı, Vekil).
   */
  function renderPartiesText(parties, meta = {}) {
    const p = normalizeParties(parties);
    if (!p) return '';
    const groups = groupPartiesByRole(p.rows);
    const L = [];
    L.push('Kâtip · Taraf bilgileri');
    L.push('');
    L.push(`Dava dosyası : ${meta.caseTitle || ''}`);
    L.push(`Kaynak       : ${ADDRESS.NAME} (https://${ADDRESS.HOST}), Taraf Bilgileri sekmesi`);
    L.push(`Oluşturulma  : ${formatTimestamp(meta.generatedAt || Date.now())}`);
    L.push(`Oluşturan    : Kâtip${meta.appVersion ? ` ${meta.appVersion}` : ''}`);
    const summary = groups.map((g) => `${g.rol} ${nf.format(g.list.length)}`).join(', ');
    L.push(`Taraf sayısı : ${nf.format(p.rows.length)}${summary ? ` (${summary})` : ''}`);
    if (!p.complete) {
      L.push('');
      L.push(`UYARI: ${partiesIncompleteText(p)}`);
    }
    L.push('');
    L.push('Bu dosya Kâtip tarafından her indirme ve eşitleme sonunda yeniden yazılır; dosyaya yapılan değişiklikler korunmaz.');
    for (const g of groups) {
      L.push('');
      L.push(`${g.rol} (${nf.format(g.list.length)})`);
      g.list.forEach((r, i) => {
        const parts = [r.adi || '(adı yok)'];
        if (r.tipi) parts.push(r.tipi);
        if (r.vekil.length) parts.push(`Vekil: ${r.vekil.join(', ')}`);
        L.push(`  ${i + 1}. ${parts.join(' · ')}`);
      });
    }
    if (p.rows.length === 0) {
      L.push('');
      L.push('Bu dava dosyasında taraf bilgisi bulunmuyor.');
    }
    return `${L.join('\r\n')}\r\n`;
  }

  // Parties above this many start folded in dizin.html.
  const PARTIES_OPEN_LIMIT = 50;

  function renderPartiesSection(p) {
    if (!p) return '';
    const roles = groupPartiesByRole(p.rows).map((g) => g.rol);
    const rows = p.rows
      .map((r) => `<tr data-rol="${escapeHtml(r.rol)}"><td>${escapeHtml(r.rol)}</td><td>${escapeHtml(r.tipi)}</td><td>${escapeHtml(r.adi)}</td><td>${escapeHtml(r.vekil.join(', '))}</td></tr>`)
      .join('\n');
    return `<section class="parties">
<details id="parties"${p.rows.length > PARTIES_OPEN_LIMIT ? '' : ' open'}>
<summary>Taraflar (${nf.format(p.rows.length)})</summary>
${p.complete ? '' : `<p class="pwarn" role="note">${escapeHtml(partiesIncompleteText(p))}</p>`}${p.rows.length === 0 ? '<p class="meta">Bu dava dosyasında taraf bilgisi bulunmuyor.</p>' : `
<div class="pfilters">
<label>Rol<select id="prol"><option value="">Tümü</option>${roles.map((r) => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('')}</select></label>
<label>Ara<input type="search" id="pq" placeholder="Ad, vekil…"></label>
<span class="shown" id="pshown" role="status"></span>
</div>
<div class="pwrap"><table>
<thead><tr><th scope="col">Rol</th><th scope="col">Tipi</th><th scope="col">Adı</th><th scope="col">Vekil</th></tr></thead>
<tbody id="prows">
${rows}
</tbody>
</table></div>`}
</details>
</section>`;
  }

  function kindText(r) {
    return r.isAttachment ? `Ek${r.attachmentIndex ? ` ${r.attachmentIndex}` : ''}` : 'Ana evrak';
  }

  // ---------------------------------------------------------------------------
  // dizin.csv
  // ---------------------------------------------------------------------------

  /** A cell that a spreadsheet would read as a formula is kept as text. */
  function csvCell(value) {
    let text = String(value == null ? '' : value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    if (/[";\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  const CSV_COLUMNS = [
    'Sıra', 'Tarih', 'Evrak', 'Ana evrak / ek', 'Ait olduğu evrak', 'Tür', 'Global evrak no', 'Birim evrak no', 'Esas',
    'UYAP klasörü', 'Dosya', 'Boyut (bayt)', 'Durum', 'Yeni evrak', 'Not'
  ];

  /**
   * UTF-8 with a byte order mark, ';' between cells and CRLF line ends: Excel set to Turkish opens it
   * with the columns separated and the Turkish characters intact.
   */
  /** "Borca İtiraz Talebi (02.03.2026, sıra 12)": the main document an attachment also is. */
  function sameAsText(s) {
    const extra = [formatDate(s.date), s.order ? `sıra ${s.order}` : ''].filter(Boolean).join(', ');
    return extra ? `${s.label} (${extra})` : s.label;
  }

  /**
   * A UDF field that holds different values: UYAP shows the first one, and so does the PDF; the
   * others are written here so nothing is left out unseen.
   */
  function variantText(v) {
    const q = (t) => `“${t}”`;
    return `UDF’de${v.inner ? ` (${v.inner})` : ''} ${q(v.field)} alanı için birbirinden farklı değerler var; PDF’e ilk değer yazıldı: ${q(v.shown)}. PDF’te yer almayan: ${v.others.map(q).join(', ')}.`;
  }

  function renderIndexCsv(model) {
    const lines = [CSV_COLUMNS.map(csvCell).join(';')];
    for (const r of model.rows) {
      lines.push(
        [
          r.order,
          formatDate(r.date),
          r.sameAs ? `${r.label} — ${sameAsText(r.sameAs)}` : r.label,
          kindText(r),
          r.parentLabel,
          r.type,
          r.globalNo,
          r.evrakNo,
          r.esas,
          r.folders,
          r.path || r.mergedIn,
          r.size == null ? '' : r.size,
          [r.mergedIn ? `${STATUS_LABELS[r.status]} (${r.mergedIn})` : STATUS_LABELS[r.status], GAP_TEXT[r.attachmentGap]].filter(Boolean).join('; '),
          r.isNew ? 'Evet' : '',
          r.variants.map(variantText).join(' ')
        ].map(csvCell).join(';')
      );
    }
    return `﻿${lines.join('\r\n')}\r\n`;
  }

  // ---------------------------------------------------------------------------
  // dizin.html
  // ---------------------------------------------------------------------------

  const INDEX_CSS = `
:root{color-scheme:light dark;--bg:#f7f6f3;--panel:#fff;--text:#1d1c1a;--muted:#6a6760;--line:#e2dfd8;--accent:#8a5a14;--accent-bg:#f6ecdc;--warn:#9a4a00;--err:#b3261e;--ok:#2e6b3a;--row:#fbfaf8}
:root[data-theme=dark]{--bg:#161513;--panel:#1f1e1b;--text:#ece9e2;--muted:#a19d93;--line:#34322d;--accent:#e3b062;--accent-bg:#3a2f1f;--warn:#f0a35c;--err:#f2867e;--ok:#8fcf9b;--row:#23221f}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#161513;--panel:#1f1e1b;--text:#ece9e2;--muted:#a19d93;--line:#34322d;--accent:#e3b062;--accent-bg:#3a2f1f;--warn:#f0a35c;--err:#f2867e;--ok:#8fcf9b;--row:#23221f}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.45 "Segoe UI",system-ui,-apple-system,Roboto,"Helvetica Neue",Arial,sans-serif}
header{padding:20px 24px 8px;display:flex;gap:16px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap}
h1{font-size:20px;margin:0 0 4px}
.meta{color:var(--muted);margin:0}
.stats{display:flex;flex-wrap:wrap;gap:8px;margin:12px 24px}
.stat{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:6px 10px}
.stat b{font-variant-numeric:tabular-nums}
.stat[data-tone=warn] b{color:var(--warn)}.stat[data-tone=err] b{color:var(--err)}.stat[data-tone=ok] b{color:var(--ok)}
.merged{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;margin:4px 24px 12px;padding:12px 16px;background:var(--accent-bg);border:1px solid var(--accent);border-left-width:5px;border-radius:8px}
.merged-title{font-weight:700;font-size:15px}
.merged-note{color:var(--muted)}
.merged-links{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center}
.merged-link{display:inline-block;padding:4px 12px;border-radius:6px;background:var(--accent);color:var(--panel);font-weight:600;text-decoration:none}
.merged-link:hover,.merged-link:focus{text-decoration:underline}
.merged-size{color:var(--muted)}
.parties{margin:4px 24px 12px}
.parties details{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 12px}
.parties summary{cursor:pointer;font-weight:600}
.pfilters{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:end;margin:10px 0}
.pfilters label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--muted)}
.pwrap{max-height:60vh;overflow:auto;border:1px solid var(--line);border-radius:6px}
.pwarn{color:var(--warn);margin:8px 0}
.dgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:6px 16px;margin:10px 0 2px}
.dgrid div{display:flex;flex-direction:column}
.dgrid dt{font-size:12px;color:var(--muted)}
.dgrid dd{margin:0;font-weight:500}
.filters{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:end;margin:4px 24px 12px;padding:12px;background:var(--panel);border:1px solid var(--line);border-radius:8px}
.filters label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--muted)}
.filters label.check{flex-direction:row;align-items:center;gap:6px;font-size:13px;color:var(--text)}
input,select,button{font:inherit;color:var(--text);background:var(--bg);border:1px solid var(--line);border-radius:6px;padding:5px 8px}
input[type=search]{min-width:220px}
button{cursor:pointer}
button:hover{border-color:var(--accent)}
#theme{white-space:nowrap}
.shown{margin-left:auto;color:var(--muted);font-size:13px}
.wrap{margin:0 24px 24px;overflow:auto;background:var(--panel);border:1px solid var(--line);border-radius:8px}
table{border-collapse:collapse;width:100%}
th,td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{position:sticky;top:0;background:var(--panel);font-size:12px;color:var(--muted);font-weight:600;white-space:nowrap;z-index:1}
th button{all:unset;cursor:pointer}
th button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
th[aria-sort=ascending] button::after{content:" \\25B2"}
th[aria-sort=descending] button::after{content:" \\25BC"}
tbody tr:nth-child(even){background:var(--row)}
tr.att td.label{padding-left:28px}
td.num,td.size,td.date{white-space:nowrap;font-variant-numeric:tabular-nums}
td.size{text-align:right}
.kind{display:inline-block;font-size:11px;padding:0 6px;border-radius:999px;background:var(--accent-bg);color:var(--accent);margin-right:6px}
.sub{display:block;font-size:12px;color:var(--muted)}
a{color:var(--accent);word-break:break-all}
.st{font-size:12px}
.st[data-status=missing],.st[data-status=failed]{color:var(--err)}
.st[data-status=noExtension]{color:var(--warn)}
.st[data-status=present],.st[data-status=merged]{color:var(--ok)}
.st[data-status=notSelected]{color:var(--muted)}
.new{display:inline-block;font-size:11px;font-weight:600;padding:0 6px;border-radius:999px;background:var(--ok);color:var(--bg);margin-right:6px}
.pdfcopy{display:inline-block;font-size:11px;font-weight:600;padding:0 6px;border-radius:999px;border:1px solid var(--accent);color:var(--accent);text-decoration:none;margin-left:4px}
a[data-copy]::after{content:" \\29C9";font-size:11px;color:var(--muted)}
#toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);max-width:min(680px,92vw);background:var(--text);color:var(--bg);padding:10px 14px;border-radius:8px;font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,.25);z-index:5}
footer{margin:0 24px 24px;color:var(--muted);font-size:12px}
@media print{.filters,#theme{display:none}.wrap{overflow:visible;border:0}th{position:static}body{background:#fff;color:#000}}
`;

  // Sorting, filtering and the theme switch; works from the file system without the internet.
  const INDEX_JS = `
(function(){
  'use strict';
  var tbody=document.getElementById('rows');
  var rows=Array.prototype.slice.call(tbody.rows);
  var q=document.getElementById('q'),type=document.getElementById('type'),esas=document.getElementById('esas');
  var from=document.getElementById('from'),to=document.getElementById('to'),mainOnly=document.getElementById('mainOnly');
  var missingOnly=document.getElementById('missingOnly'),newOnly=document.getElementById('newOnly'),shown=document.getElementById('shown');
  var heads=Array.prototype.slice.call(document.querySelectorAll('th[data-key]'));
  var sortKey='order',sortDir=1;
  function fold(s){return String(s||'').toLocaleLowerCase('tr');}
  // The kinds offered are those of the esas chosen; one it does not have goes back to “Tümü”.
  function kinds(){
    var es=esas.value,has=Object.create(null);
    rows.forEach(function(r){if(!es||r.dataset.esas===es)has[r.dataset.type]=1;});
    Array.prototype.forEach.call(type.options,function(o){o.disabled=o.hidden=Boolean(o.value)&&!has[o.value];});
    if(type.value&&!has[type.value])type.value='';
  }
  function apply(){
    kinds();
    var t=fold(q.value).trim(),ty=type.value,es=esas.value,f=from.value,tt=to.value,n=0;
    rows.forEach(function(r){
      var d=r.dataset,ok=true;
      if(t&&fold(r.textContent).indexOf(t)<0)ok=false;
      if(ok&&ty&&d.type!==ty)ok=false;
      if(ok&&es&&d.esas!==es)ok=false;
      if(ok&&f&&(!d.date||d.date<f))ok=false;
      if(ok&&tt&&(!d.date||d.date>tt))ok=false;
      if(ok&&mainOnly.checked&&d.att==='1')ok=false;
      if(ok&&missingOnly.checked&&(d.status==='present'||d.status==='noExtension'||d.status==='merged'))ok=false;
      if(ok&&newOnly&&newOnly.checked&&d.isnew!=='1')ok=false;
      r.hidden=!ok;if(ok)n++;
    });
    shown.textContent=n.toLocaleString('tr-TR')+' / '+rows.length.toLocaleString('tr-TR')+' kayıt gösteriliyor';
  }
  function val(r,k){var v=r.dataset[k]||'';return (k==='order'||k==='size')?(v===''?null:Number(v)):v;}
  function sort(k){
    if(sortKey===k)sortDir=-sortDir;else{sortKey=k;sortDir=1;}
    rows.sort(function(a,b){
      var x=val(a,k),y=val(b,k),c;
      if((x===null||x==='')&&y!==null&&y!=='')return 1;if(x!==null&&x!==''&&(y===null||y===''))return -1;
      if(typeof x==='number'&&typeof y==='number')c=x-y;else c=String(x||'').localeCompare(String(y||''),'tr',{sensitivity:'base',numeric:true});
      return c!==0?c*sortDir:Number(a.dataset.order)-Number(b.dataset.order);
    });
    rows.forEach(function(r){tbody.appendChild(r);});
    heads.forEach(function(h){h.setAttribute('aria-sort',h.dataset.key===sortKey?(sortDir>0?'ascending':'descending'):'none');});
  }
  heads.forEach(function(h){h.querySelector('button').addEventListener('click',function(){sort(h.dataset.key);});});
  [q,type,esas,from,to,mainOnly,missingOnly,newOnly].forEach(function(el){if(!el)return;el.addEventListener('input',apply);el.addEventListener('change',apply);});
  document.getElementById('reset').addEventListener('click',function(){q.value='';type.value='';esas.value='';from.value='';to.value='';mainOnly.checked=false;missingOnly.checked=false;if(newOnly)newOnly.checked=false;if(sortKey!=='order'||sortDir!==1){sortKey='';sort('order');}apply();});
  var themeBtn=document.getElementById('theme'),names={auto:'Tema: sistem',light:'Tema: açık',dark:'Tema: koyu'},order=['auto','light','dark'];
  function setTheme(m){if(m==='auto')document.documentElement.removeAttribute('data-theme');else document.documentElement.setAttribute('data-theme',m);themeBtn.textContent=names[m];themeBtn.dataset.mode=m;try{localStorage.setItem('katip-dizin-tema',m);}catch(e){}}
  var saved='auto';try{saved=localStorage.getItem('katip-dizin-tema')||'auto';}catch(e){}
  setTheme(order.indexOf(saved)>=0?saved:'auto');
  themeBtn.addEventListener('click',function(){setTheme(order[(order.indexOf(themeBtn.dataset.mode)+1)%order.length]);});
  // Files Chrome cannot show: their full path is copied instead of downloading them again.
  var toast=document.getElementById('toast'),toastTimer=null;
  function say(text){toast.textContent=text;toast.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(function(){toast.hidden=true;},9000);}
  function fullPath(a){
    var u=new URL(a.getAttribute('href'),location.href),p=decodeURIComponent(u.pathname);
    if(u.host)return '\\\\\\\\'+u.host+p.replace(/\\//g,'\\\\');
    if(/^\\/[A-Za-z]:/.test(p))return p.slice(1).replace(/\\//g,'\\\\');
    return p;
  }
  function copyText(text){
    try{if(navigator.clipboard&&navigator.clipboard.writeText)return navigator.clipboard.writeText(text).then(function(){return true;},function(){return fallback(text);});}catch(e){}
    return Promise.resolve(fallback(text));
  }
  function fallback(text){var t=document.createElement('textarea');t.value=text;t.setAttribute('readonly','');t.style.position='fixed';t.style.opacity='0';document.body.appendChild(t);t.select();var ok=false;try{ok=document.execCommand('copy');}catch(e){}t.remove();return ok;}
  tbody.addEventListener('click',function(e){
    var a=e.target.closest&&e.target.closest('a[data-copy]');if(!a)return;
    e.preventDefault();var p=fullPath(a);
    copyText(p).then(function(ok){
      say(ok?'Bu dosya türü tarayıcıda açılamaz; dosyanın yolu panoya kopyalandı. Dosya Gezgini’nin adres çubuğuna yapıştırılıp Enter’a basıldığında kendi programıyla açılır.'
            :'Bu dosya türü tarayıcıda açılamaz. Dosyanın yolu: '+p);
    });
  });
  // Opened from the disk, a web page of the case would run with its scripts and its connections (it may come
  // from the other party): asked first. On Kâtip's own index page such a file is shown without them.
  if(location.protocol==='file:')tbody.addEventListener('click',function(e){
    var a=e.target.closest&&e.target.closest('a[href]');if(!a||!/\\.(html?|xml)$/i.test(a.getAttribute('href')))return;
    if(!confirm('Bu evrak bir web sayfasıdır; tarayıcıda açılınca içindeki betikler çalışabilir ve internete bağlanabilir. Eklentinin Dava dizini sayfasında betiksiz ve bağlantısız gösterilir.\\n\\nYine de burada açılsın mı?'))e.preventDefault();
  });
  apply();
  // Parties: role and text filter.
  var prows=document.getElementById('prows');
  if(prows){
    var plist=Array.prototype.slice.call(prows.rows),prol=document.getElementById('prol'),pq=document.getElementById('pq'),pshown=document.getElementById('pshown');
    var papply=function(){var r=prol.value,t=fold(pq.value).trim(),n=0;plist.forEach(function(tr){var ok=(!r||tr.dataset.rol===r)&&(!t||fold(tr.textContent).indexOf(t)>=0);tr.hidden=!ok;if(ok)n++;});pshown.textContent=n.toLocaleString('tr-TR')+' / '+plist.length.toLocaleString('tr-TR')+' taraf';};
    [prol,pq].forEach(function(el){el.addEventListener('input',papply);el.addEventListener('change',papply);});
    papply();
  }
})();
`;

  function optionList(values) {
    return Array.from(new Set(values.filter(Boolean)))
      .sort(trCompare)
      .map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`)
      .join('');
  }

  function renderRow(r) {
    const attrs = [
      `data-order="${r.order}"`,
      `data-date="${escapeHtml(r.date)}"`,
      `data-label="${escapeHtml(r.label)}"`,
      `data-type="${escapeHtml(r.type)}"`,
      `data-globalno="${escapeHtml(r.globalNo)}"`,
      `data-evrakno="${escapeHtml(r.evrakNo)}"`,
      `data-esas="${escapeHtml(r.esas)}"`,
      `data-file="${escapeHtml(r.path)}"`,
      `data-size="${r.size == null ? '' : r.size}"`,
      `data-status="${r.status}"`,
      `data-att="${r.isAttachment ? 1 : 0}"`,
      `data-isnew="${r.isNew ? 1 : 0}"`
    ].join(' ');
    const kind = kindText(r);
    // An attachment UYAP names only "Ek 1" is not named twice.
    const sameAsKind = r.label.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim() === kind.toLocaleLowerCase('tr');
    const label =
      (r.isNew ? '<span class="new" title="Son indirmeden bu yana eklenen evrak">Yeni</span>' : '') +
      `<span class="kind">${escapeHtml(kind)}</span>${sameAsKind ? '' : escapeHtml(r.label)}` +
      (r.isAttachment && r.parentLabel ? `<span class="sub">Ait olduğu evrak: ${escapeHtml(r.parentLabel)}</span>` : '') +
      (r.sameAs ? `<span class="sub">Davada ayrıca ana evrak olarak bulunur: ${escapeHtml(sameAsText(r.sameAs))}</span>` : '') +
      (r.attachmentGap ? `<span class="sub">${escapeHtml(GAP_TEXT[r.attachmentGap])}</span>` : '') +
      r.variants.map((v) => `<span class="sub variant">${escapeHtml(variantText(v))}</span>`).join('');
    const name = r.path ? r.path.split('/').pop() : '';
    const viewable = isBrowserViewable(r.path);
    const file = r.path
      ? `<a href="${escapeHtml(relativeHref(r.path))}"${viewable ? ' target="_blank"' : ' data-copy="1"'} title="${escapeHtml(
          viewable ? r.path : `${r.path} (tarayıcıda açılamaz; tıklanınca dosyanın yolu kopyalanır)`
        )}">${escapeHtml(name)}</a>` +
        (r.pdfPath
          ? ` <a class="pdfcopy" href="${escapeHtml(relativeHref(r.pdfPath))}" target="_blank" title="${escapeHtml(`${r.pdfPath} (Kâtip’in oluşturduğu PDF kopyası)`)}">PDF</a>`
          : '') +
        (r.mergedPaths || [])
          .map((m, i, all) => ` <a class="pdfcopy" href="${escapeHtml(relativeHref(m))}" target="_blank" title="${escapeHtml(`${m} (Kâtip’in oluşturduğu birleşik PDF: ana evrak ve ekleri)`)}">${all.length > 1 ? `Birleşik ${i + 1}` : 'Birleşik'}</a>`)
          .join('')
      : r.mergedIn
        ? `<a class="pdfcopy" href="${escapeHtml(relativeHref(r.mergedIn))}" target="_blank" title="${escapeHtml(`Özgün dosya kaydedilmedi; içeriği bu birleşik PDF’te: ${r.mergedIn}`)}">${/^dava-dosyasi-birlesik(-\d+)?\.pdf$/i.test(r.mergedIn.split('/').pop()) ? 'Dava birleşiği' : 'Birleşik'}</a>`
        : '';
    return (
      `<tr class="${r.isAttachment ? 'att' : 'main'}" ${attrs}>` +
      `<td class="num">${r.order}</td>` +
      `<td class="date">${escapeHtml(formatDate(r.date))}</td>` +
      `<td class="label"${r.folders ? ` title="UYAP klasörü: ${escapeHtml(r.folders)}"` : ''}>${label}</td>` +
      `<td>${escapeHtml(r.type)}</td>` +
      `<td class="num">${escapeHtml(r.globalNo)}</td>` +
      `<td class="num">${escapeHtml(r.evrakNo)}</td>` +
      `<td>${escapeHtml(r.esas)}</td>` +
      `<td>${file}<span class="st sub" data-status="${r.status}">${escapeHtml(STATUS_LABELS[r.status])}</span></td>` +
      `<td class="size">${escapeHtml(formatSize(r.size))}</td>` +
      '</tr>'
    );
  }

  function header(key, text) {
    return `<th scope="col" data-key="${key}" aria-sort="${key === 'order' ? 'ascending' : 'none'}"><button type="button">${text}</button></th>`;
  }

  function renderIndexHtml(model) {
    const c = model.counts;
    const stat = (label, value, tone = '') =>
      `<span class="stat"${tone ? ` data-tone="${tone}"` : ''}>${label}: <b>${value}</b></span>`;
    const stats = [
      stat('Ana evrak', nf.format(c.documents)),
      stat('Ek', nf.format(c.attachments)),
      stat('Klasörde', nf.format(c.present)),
      stat('Toplam boyut', escapeHtml(formatSize(c.totalSize) || '0 B'))
    ];
    if (c.missing > 0) stats.push(stat('Klasörde bulunamayan', nf.format(c.missing), 'err'));
    if (c.failed > 0) stats.push(stat('İndirilemeyen', nf.format(c.failed), 'err'));
    if (c.notSelected > 0) stats.push(stat('Seçilmediği için indirilmeyen', nf.format(c.notSelected)));
    if (c.newDocs > 0) stats.push(stat('Son indirmeden bu yana yeni', nf.format(c.newDocs), 'ok'));
    if (c.variants > 0) stats.push(stat('Alanında farklı değerler bulunan', nf.format(c.variants), 'warn'));
    if (c.noExtension > 0) stats.push(stat('Türü anlaşılamayan (uzantısız)', nf.format(c.noExtension), 'warn'));

    const rows = model.rows;
    const dates = rows.map((r) => r.date).filter(Boolean).sort();
    const range = dates.length ? `${formatDate(dates[0])} – ${formatDate(dates[dates.length - 1])}` : '';

    return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Kâtip${model.appVersion ? ` ${escapeHtml(model.appVersion)}` : ''}">
<title>Dizin: ${escapeHtml(model.caseTitle)}</title>
<style>${INDEX_CSS}</style>
</head>
<body>
<header>
<div>
<h1>${escapeHtml(model.caseTitle)}</h1>
<p class="meta">Dava dosyası dizini · Kaynak: ${ADDRESS.NAME} (${ADDRESS.HOST}) · Oluşturulma: ${escapeHtml(formatTimestamp(model.generatedAt))}${range ? ` · Evrak tarihleri: ${escapeHtml(range)}` : ''}</p>
</div>
<button type="button" id="theme" data-mode="auto">Tema: sistem</button>
</header>
<div class="stats">${stats.join('')}</div>
${renderCaseMergedLine(model.caseMerged)}
${renderCaseDetailsSection(model.details)}
${renderPartiesSection(model.parties)}
<form class="filters" onsubmit="return false" role="search" aria-label="Süzgeç">
<label>Ara<input type="search" id="q" placeholder="Evrak adı, tür, no, dosya…"></label>
<label>Esas<select id="esas"><option value="">Tümü</option>${optionList(rows.map((r) => r.esas))}</select></label>
<label>Tür<select id="type"><option value="">Tümü</option>${optionList(rows.map((r) => r.type))}</select></label>
<label>Başlangıç tarihi<input type="date" id="from"></label>
<label>Bitiş tarihi<input type="date" id="to"></label>
<label class="check"><input type="checkbox" id="mainOnly">Yalnızca ana evraklar</label>
<label class="check"><input type="checkbox" id="missingOnly">Yalnızca klasörde olmayanlar</label>
${c.newDocs > 0 ? '<label class="check"><input type="checkbox" id="newOnly">Yalnızca yeni evraklar</label>' : ''}
<button type="button" id="reset">Temizle</button>
<span class="shown" id="shown" role="status"></span>
</form>
<div class="wrap">
<table>
<thead><tr>${header('order', 'Sıra')}${header('date', 'Tarih')}${header('label', 'Evrak')}${header('type', 'Tür')}${header('globalno', 'Global evrak no')}${header('evrakno', 'Birim evrak no')}${header('esas', 'Esas')}${header('file', 'Dosya')}${header('size', 'Boyut')}</tr></thead>
<tbody id="rows">
${rows.map(renderRow).join('\n')}
</tbody>
</table>
</div>
<footer>Bu dizin Kâtip tarafından her indirme ve eşitleme sonunda yeniden yazılır; dosyaya yapılan değişiklikler korunmaz. Bağlantılar dava klasörüne göredir: dizin, dava klasöründen başka bir yere taşınırsa bağlantılar çalışmaz. PDF ve görüntüler tarayıcıda yeni sekmede açılır; tarayıcının açamadığı türlerde (UDF, TIFF, Office belgeleri, arşivler; adının yanında ⧉ işareti bulunur) bağlantıya tıklandığında dosyanın yolu kopyalanır.</footer>
<div id="toast" role="status" hidden></div>
<script>${INDEX_JS}</script>
</body>
</html>
`;
  }

  // ---------------------------------------------------------------------------
  // butunluk-raporu.txt
  // ---------------------------------------------------------------------------

  /**
   * Plain text, UTF-8 without a byte order mark, CRLF line ends. Every document line has the
   * "sha256sum" form ("<özet>  <yol>"); every other line starts with "#", so
   * "sha256sum -c butunluk-raporu.txt" run in the case folder checks every file.
   * @param {object} model buildCaseIndexModel(...)
   * @param {Map<string,string>|object} hashes path → SHA-256 (hex) of the files that were read
   */
  function renderIntegrityReport(model, hashes) {
    const get = (p) => (hashes instanceof Map ? hashes.get(p) : hashes && hashes[p]) || '';
    const withFile = model.rows.filter((r) => r.path && get(r.path));
    const unreadable = model.rows.filter((r) => r.path && !get(r.path));
    const absent = model.rows.filter((r) => !r.path && !r.mergedIn);
    const inMerged = model.rows.filter((r) => !r.path && r.mergedIn);
    const total = withFile.reduce((s, r) => s + (r.size || 0), 0);

    const L = [];
    L.push('# Kâtip · Bütünlük raporu (SHA-256)');
    L.push('#');
    L.push(`# Dava dosyası   : ${model.caseTitle}`);
    L.push(`# Dava klasörü   : ${model.caseFolderName}`);
    L.push(`# Kaynak         : ${ADDRESS.NAME} (https://${ADDRESS.HOST})`);
    L.push(`# Oluşturulma    : ${formatTimestamp(model.generatedAt)}`);
    L.push(`# Oluşturan      : Kâtip${model.appVersion ? ` ${model.appVersion}` : ''}`);
    L.push('# Özet algoritması: SHA-256');
    L.push(`# Dosya sayısı   : ${nf.format(withFile.length)} (toplam ${nf.format(total)} bayt)`);
    if (unreadable.length > 0) L.push(`# Okunamayan     : ${nf.format(unreadable.length)} dosya (özeti hesaplanamadı; aşağıda listelenmiştir)`);
    if (inMerged.length > 0) L.push(`# Birleşik PDF’te: ${nf.format(inMerged.length)} evrak (özgünü kaydedilmedi; aşağıda listelenmiştir)`);
    if (absent.length > 0) L.push(`# Klasörde yok   : ${nf.format(absent.length)} evrak (aşağıda listelenmiştir)`);
    L.push('#');
    L.push('# Özetler, rapor oluşturulduğu anda dava klasöründeki dosyalardan hesaplanmıştır. Bir dosyanın');
    L.push('# özeti bugün yeniden hesaplandığında aynı çıkıyorsa dosya o andan beri değişmemiştir.');
    L.push('# Bu rapor her indirme ve eşitleme sonunda yeniden yazılır.');
    L.push('#');
    L.push('# Doğrulama (komutlar dava klasöründe çalıştırılır):');
    L.push('#   Linux               : sha256sum -c butunluk-raporu.txt');
    L.push('#   Windows, tek dosya  : Get-FileHash -Algorithm SHA256 -LiteralPath "<dosya yolu>"');
    L.push('#   Windows, tümü (PowerShell):');
    L.push("#     Get-Content -Encoding UTF8 .\\butunluk-raporu.txt | Where-Object { $_ -match '^[0-9a-f]{64}  ' } |");
    L.push("#       ForEach-Object { $h = $_.Substring(0, 64); $p = $_.Substring(66);");
    L.push("#         if ((Get-FileHash -Algorithm SHA256 -LiteralPath $p).Hash -ieq $h) { \"TAMAM   $p\" } else { \"FARKLI  $p\" } }");
    L.push('#');
    L.push('# Her dosya için önce kaynak bilgisi (# ile başlayan satırlar), ardından “<SHA-256>  <dosya yolu>” satırı gelir.');
    L.push('#');

    for (const r of withFile) {
      const source = [
        ADDRESS.NAME,
        r.label,
        r.date ? `tarih ${formatDate(r.date)}` : '',
        r.type ? `tür ${r.type}` : '',
        r.globalNo ? `global evrak no ${r.globalNo}` : '',
        r.evrakNo ? `birim evrak no ${r.evrakNo}` : '',
        r.esas ? `esas ${r.esas}` : '',
        r.isAttachment ? `${kindText(r).toLocaleLowerCase('tr')}${r.parentLabel ? ` (ait olduğu evrak: ${r.parentLabel})` : ''}` : 'ana evrak'
      ].filter(Boolean).join(' · ');
      L.push(`# [${r.order}] ${r.path}`);
      L.push(`#     Boyut: ${nf.format(r.size || 0)} bayt${r.savedAt ? ` · Kaydedilme: ${formatTimestamp(r.savedAt)}` : ''}`);
      if (r.folders) L.push(`#     UYAP klasörü: ${r.folders}`);
      L.push(`#     Kaynak: ${source}`);
      L.push(`${get(r.path)}  ${r.path}`);
      L.push('#');
    }

    if (unreadable.length > 0) {
      L.push('# Okunamayan dosyalar (özeti hesaplanamadı):');
      for (const r of unreadable) L.push(`#   [${r.order}] ${r.path}`);
      L.push('#');
    }
    if (inMerged.length > 0) {
      L.push('# Özgünü kaydedilmeyip içeriği birleşik PDF’te bulunan evraklar. Özet (SHA-256), birleşik PDF');
      L.push('# oluşturulurken özgün dosyadan hesaplanıp PDF’in dosya listesine yazılmıştır; özgün dosya');
      L.push('# klasörde olmadığı için bugün yeniden hesaplanamaz:');
      for (const r of inMerged) {
        L.push(`#   [${r.order}] ${[formatDate(r.date), r.label, r.isAttachment && r.parentLabel ? `(${kindText(r)}; ${r.parentLabel})` : ''].filter(Boolean).join(' ')}`);
        L.push(`#       ${r.sha256 || '—'}  ${r.mergedIn}`);
      }
      L.push('#');
    }
    if (absent.length > 0) {
      L.push('# Dava dosyasında olup klasörde bulunamayan evraklar:');
      for (const r of absent) {
        L.push(`#   [${r.order}] ${[formatDate(r.date), r.label, r.isAttachment && r.parentLabel ? `(${kindText(r)}; ${r.parentLabel})` : ''].filter(Boolean).join(' ')} · ${STATUS_LABELS[r.status]}`);
      }
      L.push('#');
    }
    const gaps = model.rows.filter((r) => r.attachmentGap);
    if (gaps.length > 0) {
      L.push('# UYAP’ın eki olduğunu bildirdiği, ancak ekleri (tamamı) listelenmeyen evraklar:');
      for (const r of gaps) L.push(`#   [${r.order}] ${[formatDate(r.date), r.label].filter(Boolean).join(' ')} · ${GAP_TEXT[r.attachmentGap]}`);
      L.push('#');
    }
    L.push('# Rapor sonu.');
    return `${L.join('\r\n')}\r\n`;
  }

  /** SHA-256 of a Blob/File/ArrayBuffer as lowercase hex (Web Crypto). */
  async function sha256HexOf(data) {
    const subtle = root.crypto && root.crypto.subtle;
    if (!subtle) throw new Error('Bu ortamda SHA-256 hesaplanamıyor.');
    const buf = data && typeof data.arrayBuffer === 'function' ? await data.arrayBuffer() : data;
    const digest = await subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  const exported = {
    INDEX_STATUS: STATUS,
    INDEX_STATUS_LABELS: STATUS_LABELS,
    buildCaseIndexModel,
    renderIndexHtml,
    renderIndexCsv,
    renderIntegrityReport,
    relativeHref,
    normalizeParties,
    renderPartiesText,
    normalizeCaseDetails,
    renderCaseDetailsText,
    formatIndexSize: formatSize,
    formatTimestamp,
    sha256HexOf
  };

  ns.caseIndex = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
