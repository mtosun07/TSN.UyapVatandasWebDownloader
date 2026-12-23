/**
 * Backup and restore. Pure functions; Node runs them in the unit tests. The service worker is
 * the only one that reads the records for a backup and the only one that writes a restore.
 *
 * The file (`.tsnkatip.backup`):
 *   MAGIC (8 bytes, "TSNKATIP") · header length (4 bytes, big-endian) · header (UTF-8 JSON) · data
 * The header holds no personal data: the format version, the Kâtip version, the kind of backup
 * (elle / otomatik / güvenlik) and how the data is encrypted. The data is the backup's JSON,
 * compressed with gzip and encrypted with AES-GCM 256; the key is derived from the user's password
 * with PBKDF2-SHA-256 (600 000 iterations, 16-byte salt). Every byte before the data is bound to the
 * encryption (additional data): a changed header makes the file unreadable, as a wrong password does.
 * Kâtip never keeps the password: a backup whose password is forgotten cannot be opened.
 *
 * What goes in (by category; CATEGORIES): settings and appearance; the watch list and the record of
 * the list of cases; downloaded cases; download history and known documents; long-path decisions;
 * notes; reminders, their log and their choices; page choices. What does not: the downloaded files,
 * folder permissions, the device key (the records are opened with it and sealed again with the
 * password), consent records (agreement, page refresh, Chrome's download folder; page refresh comes
 * back off), the session memory. Chrome's download ids do not mean anything on another computer:
 * they go in marked as "from a backup" (HISTORY_FROM_BACKUP).
 *
 * Inside the backup the records are plain (the whole file is encrypted): a value of
 * chrome.storage.local under its key (`local`), and the personal records of the extension's
 * IndexedDB as { key, rec, secret } — `rec` the record without its sealed part, `secret` what the
 * sealed part holds (`personal`).
 */
(function initBackup(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const MAGIC = 'TSNKATIP';
  const FORMAT = 'tsnkatip.backup';
  const FORMAT_VERSION = 1;
  const EXTENSION = '.tsnkatip.backup';
  const ITERATIONS = 600000;
  // Header values a file may carry (a file with others is not read: no endless key derivation)
  const MIN_ITERATIONS = 100000;
  const MAX_ITERATIONS = 10000000;
  const SALT_BYTES = 16;
  const IV_BYTES = 12;
  const MIN_PASSWORD = 12;
  const MAX_HEADER = 4096;
  const KINDS = Object.freeze({ MANUAL: 'elle', AUTO: 'otomatik', SAFETY: 'guvenlik' });
  const FILE_PREFIX = Object.freeze({ elle: 'katip-yedek', otomatik: 'katip-otomatik-yedek', guvenlik: 'katip-guvenlik-yedegi' });

  /*
   * A history entry's value (service worker: index[caseHash].items[docHash]): > 0 Chrome download
   * id, 0 found on the folder-sync page, -1 written to a chosen folder; -2 came from a backup (the
   * document was downloaded, where cannot be checked on this computer: it counts as downloaded in
   * both places, as 0 does).
   */
  const HISTORY_IN_FOLDER = -1;
  const HISTORY_FROM_BACKUP = -2;

  /* chrome.storage.local keys of the records that go in. */
  const KEYS = Object.freeze({
    SETTINGS: 'uyap_dl_settings_v1',
    LOOK: 'katip_gorunum',
    UPDATE_PREF: 'katip_guncelleme_tercihi',
    WATCH: 'katip_dava_takibi_v2',
    CASE_LIST: 'katip_dava_listesi_v1',
    CASES: 'katip_indirilen_davalar_v1',
    HISTORY: 'uyap_dl_completed_hashes_v1',
    KNOWN: 'katip_bilinen_evraklar_v1',
    NAMING: 'katip_ad_kisaltma_kararlari_v1',
    REMINDER_PREFS: 'katip_hatirlatici_tercihleri_v1',
    HEARING_PREFS: 'katip_durusma_tercihleri_v1',
    WATCH_PREFS: 'katip_takip_tercihleri_v2',
    PORTAL: 'katip_portal_eklemeleri_v1'
  });

  /* Values kept sealed with the device key: opened for the backup, sealed again when restored. */
  const SEALED_KEYS = Object.freeze([KEYS.CASES, KEYS.NAMING, KEYS.HISTORY, KEYS.KNOWN, KEYS.CASE_LIST]);
  // The watch list (secure-store packWatchList: lists of earlier builds are read, too)
  const PACKED_KEYS = Object.freeze([KEYS.WATCH]);

  const PERSONAL_PREFIX = Object.freeze({ NOTE: 'not:', REMINDER: 'hat:', REMINDER_LOG: 'hkay:' });

  /*
   * Categories, in the order they are shown. `pick`: chosen by default when merging (settings and
   * page choices are taken from a backup only when their box is ticked).
   */
  const CATEGORIES = Object.freeze([
    Object.freeze({ id: 'settings', label: 'Ayarlar ve görünüm', keys: [KEYS.SETTINGS, KEYS.LOOK, KEYS.UPDATE_PREF, KEYS.PORTAL], personal: [], pick: false }),
    Object.freeze({ id: 'watch', label: 'Takip listesi ve dava listesinin kaydı', keys: [KEYS.WATCH, KEYS.CASE_LIST], personal: [], pick: true }),
    Object.freeze({ id: 'cases', label: 'İndirilen davalar', keys: [KEYS.CASES], personal: [], pick: true }),
    Object.freeze({ id: 'history', label: 'İndirme geçmişi ve bilinen evraklar', keys: [KEYS.HISTORY, KEYS.KNOWN], personal: [], pick: true }),
    Object.freeze({ id: 'naming', label: 'Ad kısaltma kararları', keys: [KEYS.NAMING], personal: [], pick: true }),
    Object.freeze({ id: 'notes', label: 'Notlar', keys: [], personal: [PERSONAL_PREFIX.NOTE], pick: true }),
    Object.freeze({ id: 'reminders', label: 'Hatırlatıcılar, işlem kayıtları ve hatırlatıcı seçimleri', keys: [KEYS.REMINDER_PREFS], personal: [PERSONAL_PREFIX.REMINDER, PERSONAL_PREFIX.REMINDER_LOG], pick: true }),
    Object.freeze({ id: 'prefs', label: 'Sayfa tercihleri', keys: [KEYS.HEARING_PREFS, KEYS.WATCH_PREFS], personal: [], pick: false })
  ]);
  /*
   * The activity log: a category of its own, outside the records above. The payload's `activity`
   * holds its chains as they are stored (encrypted) with their keyrings; a restore only ever adds them.
   */
  const ACTIVITY_CATEGORY = Object.freeze({ id: 'activity', label: 'Etkinlik kaydı' });
  const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
  const ALL_KEYS = Object.freeze(CATEGORIES.flatMap((c) => c.keys));
  const ALL_PREFIXES = Object.freeze(CATEGORIES.flatMap((c) => c.personal));

  const categoryOfKey = (key) => CATEGORIES.find((c) => c.keys.includes(key)) || null;
  const categoryOfPersonal = (key) => CATEGORIES.find((c) => c.personal.some((p) => String(key).startsWith(p))) || null;

  /* ---------------------------------------------------------------- errors */

  const TEXTS = Object.freeze({
    NOT_BACKUP: 'Seçilen dosya bir Kâtip yedeği değil ya da bozuk.',
    TOO_NEW: 'Bu yedek, bu bilgisayardakinden daha yeni bir Kâtip sürümüyle alınmış. Önce Kâtip’i güncelleyin, sonra yedeği yeniden seçin.',
    WRONG_PASSWORD: 'Yedek açılamadı: parola yanlış ya da dosya değiştirilmiş.',
    BAD_DATA: 'Yedeğin içeriği okunamadı; dosya bozuk olabilir.',
    SHORT_PASSWORD: `Parola en az ${MIN_PASSWORD} karakter olmalıdır.`,
    MISMATCH: 'İki parola aynı değil.'
  });

  function fail(code, text) {
    const err = new Error(text || TEXTS[code] || code);
    err.code = code;
    return err;
  }

  /* ---------------------------------------------------------------- helpers */

  function crypto() {
    const c = root.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!c || !c.subtle) throw new Error('Bu tarayıcıda şifreleme kullanılamıyor.');
    return c;
  }

  function toBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    for (let i = 0; i < arr.length; i += 0x8000) bin += String.fromCharCode.apply(null, arr.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  function fromBase64(text) {
    const bin = atob(String(text || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  const isObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  const pad = (n, w = 2) => String(n).padStart(w, '0');

  /** Versions as "1.2.3" compared part by part; -1, 0, 1. */
  function compareVersions(a, b) {
    const pa = String(a || '0').split('.').map((x) => Number.parseInt(x, 10) || 0);
    const pb = String(b || '0').split('.').map((x) => Number.parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }

  async function pipeBytes(bytes, stream) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await out.arrayBuffer());
  }

  const gzip = (bytes) => pipeBytes(bytes, new CompressionStream('gzip'));

  // A backup's content once unpacked: far above any real one (a year's activity log is a few MB)
  const MAX_PAYLOAD_BYTES = 512 * 1024 * 1024;

  /** Unpacked in parts and given up past the limit: a small file could otherwise fill the memory. */
  async function gunzip(bytes, limit = MAX_PAYLOAD_BYTES) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        throw new Error('Yedeğin içeriği çok büyük.');
      }
      parts.push(value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }

  /* ---------------------------------------------------------------- password and key */

  /** null when the password can be used, else the text to show. */
  function checkPassword(password, again) {
    const p = typeof password === 'string' ? password : '';
    if (Array.from(p).length < MIN_PASSWORD) return TEXTS.SHORT_PASSWORD;
    if (again !== undefined && again !== p) return TEXTS.MISMATCH;
    return null;
  }

  function newSalt() {
    return crypto().getRandomValues(new Uint8Array(SALT_BYTES));
  }

  /** The AES-GCM key of a password (cannot be exported: the automatic backup keeps it, not the password). */
  async function deriveKey(password, salt, iterations = ITERATIONS) {
    const c = crypto();
    const base = await c.subtle.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveKey']);
    return c.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /* ---------------------------------------------------------------- the file */

  function headerOf({ kind, appVersion, salt, iv, iterations }) {
    return {
      format: FORMAT,
      v: FORMAT_VERSION,
      app: 'Kâtip',
      appVersion: String(appVersion || '0'),
      kind: Object.values(KINDS).includes(kind) ? kind : KINDS.MANUAL,
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
      cipher: { name: 'AES-GCM', length: 256, iv: toBase64(iv) },
      compression: 'gzip'
    };
  }

  function headBytes(header) {
    const json = new TextEncoder().encode(JSON.stringify(header));
    const out = new Uint8Array(MAGIC.length + 4 + json.length);
    out.set(new TextEncoder().encode(MAGIC), 0);
    new DataView(out.buffer).setUint32(MAGIC.length, json.length, false);
    out.set(json, MAGIC.length + 4);
    return out;
  }

  /**
   * The backup of a payload, encrypted with a password (a new salt) or with a key derived before
   * ({ key, salt, iterations }: the automatic backup). Returns the file's bytes.
   */
  async function encode(payload, opts = {}) {
    const c = crypto();
    let { key, salt } = opts;
    const iterations = Number.isInteger(opts.iterations) ? opts.iterations : ITERATIONS;
    if (!key) {
      const bad = checkPassword(opts.password);
      if (bad) throw fail('SHORT_PASSWORD', bad);
      salt = newSalt();
      key = await deriveKey(opts.password, salt, iterations);
    }
    if (!(salt instanceof Uint8Array) || salt.length !== SALT_BYTES) throw new Error('Yedek anahtarının tuzu geçersiz.');
    const iv = c.getRandomValues(new Uint8Array(IV_BYTES));
    const head = headBytes(headerOf({ kind: opts.kind, appVersion: opts.appVersion, salt, iv, iterations }));
    const plain = await gzip(new TextEncoder().encode(JSON.stringify(payload)));
    const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, key, plain));
    const out = new Uint8Array(head.length + ct.length);
    out.set(head, 0);
    out.set(ct, head.length);
    return out;
  }

  /**
   * The header of a file (read without the password): { header, headLength }. Throws NOT_BACKUP for
   * a file that is not one, TOO_NEW for a backup of a newer format or a newer Kâtip.
   */
  function readHeader(bytes, appVersion) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (b.length < MAGIC.length + 4 || new TextDecoder().decode(b.subarray(0, MAGIC.length)) !== MAGIC) throw fail('NOT_BACKUP');
    const len = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(MAGIC.length, false);
    if (len < 2 || len > MAX_HEADER || b.length < MAGIC.length + 4 + len + 16) throw fail('NOT_BACKUP');
    let header;
    try {
      header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(MAGIC.length + 4, MAGIC.length + 4 + len)));
    } catch {
      throw fail('NOT_BACKUP');
    }
    if (!isObj(header) || header.format !== FORMAT || !Number.isInteger(header.v) || header.v < 1) throw fail('NOT_BACKUP');
    if (header.v > FORMAT_VERSION) throw fail('TOO_NEW');
    if (appVersion && compareVersions(header.appVersion, appVersion) > 0) throw fail('TOO_NEW');
    const kdf = header.kdf || {};
    const cipher = header.cipher || {};
    if (kdf.name !== 'PBKDF2' || kdf.hash !== 'SHA-256' || !Number.isInteger(kdf.iterations) ||
      kdf.iterations < MIN_ITERATIONS || kdf.iterations > MAX_ITERATIONS ||
      cipher.name !== 'AES-GCM' || cipher.length !== 256 || header.compression !== 'gzip') throw fail('NOT_BACKUP');
    let salt;
    let iv;
    try {
      salt = fromBase64(kdf.salt);
      iv = fromBase64(cipher.iv);
    } catch {
      throw fail('NOT_BACKUP');
    }
    if (salt.length !== SALT_BYTES || iv.length !== IV_BYTES) throw fail('NOT_BACKUP');
    return { header, headLength: MAGIC.length + 4 + len, salt, iv };
  }

  /** The payload of a backup file; WRONG_PASSWORD when it cannot be opened (or was changed). */
  async function decode(bytes, password, appVersion) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    const { header, headLength, salt, iv } = readHeader(b, appVersion);
    const key = await deriveKey(String(password || ''), salt, header.kdf.iterations);
    let zipped;
    try {
      zipped = new Uint8Array(await crypto().subtle.decrypt({ name: 'AES-GCM', iv, additionalData: b.subarray(0, headLength) }, key, b.subarray(headLength)));
    } catch {
      throw fail('WRONG_PASSWORD');
    }
    let payload;
    try {
      payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await gunzip(zipped)));
    } catch {
      throw fail('BAD_DATA');
    }
    if (!isObj(payload) || !isObj(payload.local) || !Array.isArray(payload.personal)) throw fail('BAD_DATA');
    return { header, payload };
  }

  /** katip-yedek-YYYYMMDDHHmmss.tsnkatip.backup (local time of the computer). */
  function fileName(kind, now = Date.now()) {
    const t = new Date(now);
    const stamp = `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}`;
    return `${FILE_PREFIX[kind] || FILE_PREFIX.elle}-${stamp}${EXTENSION}`;
  }

  const AUTO_NAME = /^katip-otomatik-yedek-\d{14}( \(\d+\))?\.tsnkatip\.backup$/;
  const isAutoName = (name) => AUTO_NAME.test(String(name || ''));

  /* ---------------------------------------------------------------- the payload */

  /** Chrome's download ids of the history, marked as come from a backup (other values kept). */
  function markHistory(index) {
    if (!isObj(index)) return {};
    const out = {};
    for (const [h, rec] of Object.entries(index)) {
      if (!isObj(rec) || !isObj(rec.items)) continue;
      const items = {};
      for (const [d, v] of Object.entries(rec.items)) {
        const n = Number(v);
        items[d] = Number.isFinite(n) && n > 0 ? HISTORY_FROM_BACKUP : (n === HISTORY_IN_FOLDER || n === HISTORY_FROM_BACKUP ? n : 0);
      }
      out[h] = { updatedAt: Number(rec.updatedAt) || 0, items };
    }
    return out;
  }

  /** The record of downloaded cases without Chrome's download id of each case's index. */
  function markCases(rec) {
    if (!isObj(rec) || !isObj(rec.cases)) return rec;
    const cases = {};
    for (const [h, c] of Object.entries(rec.cases)) cases[h] = isObj(c) ? { ...c, indexId: 0 } : c;
    return { ...rec, cases };
  }

  /**
   * The payload of a backup from what was read: local (opened values by key), personal ([{ key, rec,
   * secret }]). Settings: page refresh is written off (its consent does not go with it).
   */
  function buildPayload(read, meta = {}) {
    const local = {};
    for (const key of ALL_KEYS) {
      if (!read || !read.local || read.local[key] === undefined || read.local[key] === null) continue;
      let v = read.local[key];
      if (key === KEYS.HISTORY) v = markHistory(v);
      else if (key === KEYS.CASES) v = markCases(v);
      else if (key === KEYS.SETTINGS && isObj(v)) v = { ...v, pageRefresh: false };
      local[key] = v;
    }
    const personal = (read && Array.isArray(read.personal) ? read.personal : [])
      .filter((e) => e && typeof e.key === 'string' && categoryOfPersonal(e.key) && isObj(e.rec))
      .map((e) => ({ key: e.key, rec: e.rec, secret: e.secret === undefined ? null : e.secret }));
    return {
      v: FORMAT_VERSION,
      createdAt: Number(meta.now) || Date.now(),
      appVersion: String(meta.appVersion || ''),
      local,
      personal
    };
  }

  /* ---------------------------------------------------------------- opened and sealed again */

  /**
   * The stored records (raw: { local: { key: stored value }, personal: [{ key, value }] }) opened
   * with the device key: { local, personal: [{ key, rec, secret } | { key, rec, unreadable }],
   * unreadable: { category: count }, unreadableKeys }. deps: { open, isSealed, unpackWatchList }
   * (shared/secure-store.js). A record that cannot be opened is counted, never left out silently.
   */
  async function openRaw(raw, deps) {
    const local = {};
    const unreadable = {};
    const unreadableKeys = [];
    const count = (cat) => { unreadable[cat] = (unreadable[cat] || 0) + 1; };
    for (const [key, v] of Object.entries((raw && raw.local) || {})) {
      if (v === undefined || v === null || !categoryOfKey(key)) continue;
      try {
        if (SEALED_KEYS.includes(key)) local[key] = deps.isSealed(v) ? await deps.open(v) : v;
        else if (PACKED_KEYS.includes(key)) local[key] = await deps.unpackWatchList(v);
        else local[key] = v;
      } catch {
        count(categoryOfKey(key).id);
        unreadableKeys.push(key);
      }
    }
    const personal = [];
    for (const e of (raw && raw.personal) || []) {
      if (!e || typeof e.key !== 'string' || !isObj(e.value) || !categoryOfPersonal(e.key)) continue;
      const { enc, ...rec } = e.value;
      try {
        personal.push({ key: e.key, rec, secret: await deps.open(enc) });
      } catch {
        count(categoryOfPersonal(e.key).id);
        personal.push({ key: e.key, rec, unreadable: true });
      }
    }
    return { local, personal, unreadable, unreadableKeys };
  }

  /** A note or reminder of an earlier build's backup had its case's and document's digests beside the sealed part: they go into it. */
  function digestsInside({ key, rec, secret }) {
    if (!('c' in rec) && !('d' in rec) && !('n' in rec)) return { rec, secret };
    const { c, d, n: _n, ...rest } = rec;
    if (!key.startsWith(PERSONAL_PREFIX.NOTE) || !isObj(secret)) return { rec: rest, secret };
    return { rec: rest, secret: { ...secret, case: secret.case && !secret.case.h ? { ...secret.case, h: c } : secret.case, doc: secret.doc && !secret.doc.h ? { ...secret.doc, h: d } : secret.doc } };
  }

  /**
   * What a restore plan stores: { sets: { key: value }, removes: [keys], puts: [{ key, value }],
   * dels: [keys] } — sealed with the device key where the extension keeps them sealed. deps: {
   * sealVerified, packWatchList } (shared/secure-store.js).
   */
  async function storedOf(plan, deps) {
    const sets = {};
    const removes = [];
    for (const [key, v] of Object.entries(plan.local || {})) {
      if (v === null) removes.push(key);
      else if (SEALED_KEYS.includes(key)) sets[key] = await deps.sealVerified(v);
      else if (PACKED_KEYS.includes(key)) sets[key] = await deps.packWatchList(v);
      else sets[key] = v;
    }
    const puts = [];
    for (const e of plan.put || []) {
      const { rec, secret } = digestsInside(e);
      puts.push({ key: e.key, value: { ...rec, enc: await deps.sealVerified(secret) } });
    }
    return { sets, removes, puts, dels: (plan.del || []).slice() };
  }

  /* ---------------------------------------------------------------- what is in it */

  // The ids of notes, reminders and log lines (shared/notes.js, shared/reminders.js: isId)
  const ID = '[0-9a-z-]{8,64}';
  const PERSONAL_KEY = new RegExp(`^(?:(not|hat):(${ID})|hkay:\\d{13}-\\d{4}-(${ID}))$`, 'i');

  /** Whether a personal entry of a backup can be restored (its key and its record's id agree). */
  function validPersonal(e) {
    if (!e || typeof e.key !== 'string' || !isObj(e.rec) || e.secret === undefined || 'enc' in e.rec) return false;
    const m = PERSONAL_KEY.exec(e.key);
    return Boolean(m && e.rec.id === (m[2] || m[3]));
  }

  const HASH = /^[0-9a-f]{16,128}$/i;
  const DOC_ID = /^[0-9a-z]{1,128}$/i;
  const byHash = (v, fn = (x) => x) => Object.fromEntries(Object.entries(v).filter(([h, x]) => HASH.test(h) && isObj(x)).map(([h, x]) => [h, fn(x)]));

  /**
   * A value of a backup as it is taken here: records kept by a digest only under digests (no other name
   * gets among them), and Chrome's download ids, which belong to another computer, not at all — marked
   * as when a backup is made, whatever the file says.
   */
  function takenLocal(key, v) {
    if (key === KEYS.HISTORY) {
      return markHistory(byHash(v, (rec) => ({ ...rec, items: isObj(rec.items) ? Object.fromEntries(Object.entries(rec.items).filter(([d]) => DOC_ID.test(d))) : {} })));
    }
    if (key === KEYS.KNOWN || key === KEYS.NAMING) return byHash(v);
    if (key === KEYS.CASES) return markCases({ ...v, cases: byHash(v.cases) });
    return v;
  }

  // The choices of the update check (shared/update-check.js PREFS): kept as a word, not an object
  const UPDATE_PREFS = Object.freeze(['weekly', 'monthly', 'off']);

  /** Whether a value of a backup can be written under its key (the shape the extension reads). */
  function validLocal(key, v) {
    switch (key) {
      case KEYS.UPDATE_PREF:
        return UPDATE_PREFS.includes(v);
      case KEYS.SETTINGS: case KEYS.LOOK: case KEYS.PORTAL: case KEYS.REMINDER_PREFS:
      case KEYS.HEARING_PREFS: case KEYS.WATCH_PREFS: case KEYS.NAMING: case KEYS.HISTORY: case KEYS.KNOWN:
        return isObj(v);
      case KEYS.WATCH:
        return isObj(v) && Array.isArray(v.cases) && Array.isArray(v.queries) && Number.isInteger(v.v);
      case KEYS.CASE_LIST:
        return isObj(v) && Number.isInteger(v.v) && isObj(v.byType);
      case KEYS.CASES:
        return isObj(v) && Number.isInteger(v.v) && isObj(v.cases);
      default:
        return false;
    }
  }

  /** What cannot be restored: keys and records not known, values of a wrong shape. */
  function unknownOf(payload) {
    const out = [];
    for (const [key, v] of Object.entries((payload && payload.local) || {})) {
      if (!ALL_KEYS.includes(key)) out.push({ key, why: 'unknown' });
      else if (!validLocal(key, v)) out.push({ key, why: 'shape' });
    }
    for (const e of (payload && payload.personal) || []) {
      if (!validPersonal(e)) out.push({ key: e && typeof e.key === 'string' ? e.key.slice(0, 60) : '?', why: 'record' });
    }
    return out;
  }

  const objCount = (v) => (isObj(v) ? Object.keys(v).length : 0);

  /** Counts of one side (a backup's payload, or this computer's records in the same shape) by category. */
  function countsOf(data) {
    const local = (data && data.local) || {};
    const personal = ((data && data.personal) || []).filter(validPersonal);
    const pc = (prefix) => personal.filter((e) => e.key.startsWith(prefix)).length;
    const history = local[KEYS.HISTORY];
    let docs = 0;
    if (isObj(history)) for (const rec of Object.values(history)) docs += objCount(rec && rec.items);
    const present = (keys) => keys.filter((k) => local[k] !== undefined && local[k] !== null).length;
    return {
      settings: { sets: present([KEYS.SETTINGS, KEYS.LOOK, KEYS.UPDATE_PREF, KEYS.PORTAL]) },
      watch: { cases: isObj(local[KEYS.WATCH]) && Array.isArray(local[KEYS.WATCH].cases) ? local[KEYS.WATCH].cases.length : 0, list: isObj(local[KEYS.CASE_LIST]) ? 1 : 0 },
      cases: { cases: isObj(local[KEYS.CASES]) ? objCount(local[KEYS.CASES].cases) : 0 },
      history: { cases: objCount(history), docs, known: objCount(local[KEYS.KNOWN]) },
      naming: { cases: objCount(local[KEYS.NAMING]) },
      notes: { notes: pc(PERSONAL_PREFIX.NOTE) },
      reminders: { reminders: pc(PERSONAL_PREFIX.REMINDER), log: pc(PERSONAL_PREFIX.REMINDER_LOG), prefs: present([KEYS.REMINDER_PREFS]) },
      prefs: { sets: present([KEYS.HEARING_PREFS, KEYS.WATCH_PREFS]) }
    };
  }

  /** The categories that hold anything in a payload. */
  function filledCategories(data) {
    const c = countsOf(data);
    return CATEGORY_IDS.filter((id) => Object.values(c[id]).some((n) => n > 0));
  }

  /* ---------------------------------------------------------------- merging */

  const later = (a, b, field) => ((Number(b && b[field]) || 0) > (Number(a && a[field]) || 0) ? b : a);

  /** Per-key records { k: { …, field } }: those missing here are added; of both, the later one stays. */
  function mergeByTime(here, there, field) {
    const out = isObj(here) ? { ...here } : {};
    let added = 0;
    let updated = 0;
    for (const [k, v] of Object.entries(isObj(there) ? there : {})) {
      if (!(k in out)) {
        out[k] = v;
        added += 1;
      } else if (later(out[k], v, field) === v && JSON.stringify(out[k]) !== JSON.stringify(v)) {
        out[k] = v;
        updated += 1;
      }
    }
    return { value: out, added, updated };
  }

  /** The download history: documents missing here are added; a document recorded here keeps its value. */
  function mergeHistory(here, there) {
    const out = {};
    for (const [h, rec] of Object.entries(isObj(here) ? here : {})) out[h] = { ...rec, items: { ...((rec && rec.items) || {}) } };
    let added = 0;
    for (const [h, rec] of Object.entries(isObj(there) ? there : {})) {
      if (!isObj(rec) || !isObj(rec.items)) continue;
      if (!out[h]) out[h] = { updatedAt: Number(rec.updatedAt) || 0, items: {} };
      out[h].updatedAt = Math.max(Number(out[h].updatedAt) || 0, Number(rec.updatedAt) || 0);
      for (const [d, v] of Object.entries(rec.items)) {
        if (!(d in out[h].items)) {
          out[h].items[d] = v;
          added += 1;
        }
      }
    }
    return { value: out, added, updated: 0 };
  }

  /** The watch list: cases missing here are added with their queries; a case watched here stays as it is. */
  function mergeWatch(here, there) {
    if (!isObj(there) || !Array.isArray(there.cases)) return { value: here, added: 0, updated: 0 };
    if (!isObj(here) || !Array.isArray(here.cases) || here.cases.length === 0) return { value: there, added: there.cases.length, updated: 0 };
    const out = { ...here, cases: here.cases.slice(), queries: (here.queries || []).slice() };
    const have = new Set(out.cases.map((c) => c && c.h));
    const qmap = new Map();
    let added = 0;
    for (const c of there.cases) {
      if (!c || typeof c.h !== 'string' || have.has(c.h)) continue;
      const q = (there.queries || [])[c.q];
      if (q === undefined) continue;
      if (!qmap.has(c.q)) {
        const sig = JSON.stringify(q);
        let i = out.queries.findIndex((x) => JSON.stringify(x) === sig);
        if (i < 0) i = out.queries.push(q) - 1;
        qmap.set(c.q, i);
      }
      out.cases.push({ ...c, q: qmap.get(c.q) });
      have.add(c.h);
      added += 1;
    }
    return { value: out, added, updated: 0 };
  }

  /** The downloaded cases: per case, the later one. */
  function mergeCasesRecord(here, there) {
    if (!isObj(there) || !isObj(there.cases)) return { value: here, added: 0, updated: 0 };
    if (!isObj(here) || !isObj(here.cases)) return { value: there, added: objCount(there.cases), updated: 0 };
    const m = mergeByTime(here.cases, there.cases, 'at');
    return { value: { ...here, cases: m.value }, added: m.added, updated: m.updated };
  }

  /* ---------------------------------------------------------------- the plan of a restore */

  /** What a value holds, one id each: the cases, or the documents of the history; other values are one whole. */
  function idsIn(key, v) {
    if (v === undefined || v === null) return [];
    if (key === KEYS.WATCH) return isObj(v) && Array.isArray(v.cases) ? v.cases.map((c) => c && c.h) : [''];
    if (key === KEYS.CASES) return isObj(v) && isObj(v.cases) ? Object.keys(v.cases) : [''];
    if (key === KEYS.KNOWN || key === KEYS.NAMING) return isObj(v) ? Object.keys(v) : [''];
    if (key === KEYS.HISTORY) return isObj(v) ? Object.entries(v).flatMap(([h, r]) => Object.keys((r && isObj(r.items) && r.items) || {}).map((d) => `${h}/${d}`)) : [''];
    return [''];
  }

  /**
   * What a restore writes. current: this computer's records ({ local, personal } as buildPayload
   * reads them, the history unmarked); backup: the payload; opts: { mode: 'merge' | 'replace',
   * categories: [ids] }. Returns { local: { key: value | null (removed) }, put: [{ key, rec, secret }],
   * del: [keys], stats: { [category]: { added, updated, removed, kept, blocked } }, unknown }
   * (blocked: records of the backup not taken because the one here cannot be read).
   * Nothing of a category not chosen is touched. Unknown records of the backup are left out. What
   * this profile's key cannot read (current.unreadableKeys; personal entries marked unreadable) is
   * kept as it is in both modes.
   */
  function planRestore(current, backup, opts = {}) {
    const mode = opts.mode === 'replace' ? 'replace' : 'merge';
    const chosen = new Set((Array.isArray(opts.categories) ? opts.categories : []).filter((id) => CATEGORY_IDS.includes(id)));
    const here = (current && current.local) || {};
    const there = (backup && backup.local) || {};
    const unreadableKeys = new Set((current && Array.isArray(current.unreadableKeys)) ? current.unreadableKeys : []);
    const local = {};
    const put = [];
    const del = [];
    const stats = {};
    const unknown = unknownOf(backup);
    const usable = (key) => there[key] !== undefined && there[key] !== null && validLocal(key, there[key]);

    for (const cat of CATEGORIES) {
      if (!chosen.has(cat.id)) continue;
      const st = { added: 0, updated: 0, removed: 0, kept: 0, blocked: 0 };
      stats[cat.id] = st;

      for (const key of cat.keys) {
        if (unreadableKeys.has(key)) {
          // Sealed with a key this profile does not have: never written over.
          if (there[key] !== undefined) st.kept += 1;
          if (usable(key)) st.blocked += idsIn(key, takenLocal(key, there[key])).length;
          continue;
        }
        const mine = here[key];
        const theirs = usable(key) ? takenLocal(key, there[key]) : undefined;
        if (key === KEYS.SETTINGS && theirs) {
          // Page refresh comes back off (its consent stays with the computer it was given on).
          local[key] = { ...theirs, pageRefresh: false };
          st.updated += 1;
          continue;
        }
        if (mode === 'replace' || ['settings', 'prefs'].includes(cat.id)) {
          if (theirs !== undefined) {
            local[key] = theirs;
            st.updated += 1;
            // The cases and documents here that the backup does not have go with the old value
            const stay = new Set(idsIn(key, theirs));
            if (!stay.has('')) st.removed += idsIn(key, mine).filter((id) => !stay.has(id)).length;
          } else if (mode === 'replace' && mine !== undefined && mine !== null) {
            local[key] = null;
            st.removed += Math.max(1, idsIn(key, mine).length);
          }
          continue;
        }
        // merge
        if (theirs === undefined) continue;
        let m;
        if (key === KEYS.WATCH) m = mergeWatch(mine, theirs);
        else if (key === KEYS.CASES) m = mergeCasesRecord(mine, theirs);
        else if (key === KEYS.HISTORY) m = mergeHistory(mine, theirs);
        else if (key === KEYS.KNOWN) m = mergeByTime(mine, theirs, 'at');
        else if (key === KEYS.NAMING) m = mergeByTime(mine, theirs, 'savedAt');
        else if (mine === undefined || mine === null) m = { value: theirs, added: 1, updated: 0 };
        else m = { value: mine, added: 0, updated: 0 };
        if (m.added || m.updated) {
          local[key] = m.value;
          st.added += m.added;
          st.updated += m.updated;
        }
      }

      if (cat.personal.length) {
        const mineRecs = new Map(((current && current.personal) || [])
          .filter((e) => e && cat.personal.some((p) => e.key.startsWith(p))).map((e) => [e.key, e]));
        const theirRecs = ((backup && backup.personal) || []).filter((e) => validPersonal(e) && cat.personal.some((p) => e.key.startsWith(p)));
        const theirKeys = new Set(theirRecs.map((e) => e.key));
        for (const e of theirRecs) {
          const mine = mineRecs.get(e.key);
          if (!mine) {
            put.push(e);
            st.added += 1;
          } else if (mine.unreadable) {
            // A record this profile's key cannot read is neither written over nor deleted.
            st.kept += 1;
            st.blocked += 1;
          } else if (mode === 'replace') {
            put.push(e);
            st.updated += 1;
          } else if ((Number(e.rec.up) || 0) > (Number(mine.rec && mine.rec.up) || 0)) {
            put.push(e);
            st.updated += 1;
          } else {
            st.kept += 1;
          }
        }
        if (mode === 'replace') {
          for (const [k, mine] of mineRecs) {
            if (theirKeys.has(k)) continue;
            if (mine.unreadable) st.kept += 1;
            else {
              del.push(k);
              st.removed += 1;
            }
          }
        }
      }
    }
    return { mode, local, put, del, stats, unknown };
  }

  /** Counts for the preview: backup, this computer, and what the chosen mode would do, by category. */
  function preview(current, backup) {
    const all = CATEGORY_IDS;
    const merge = planRestore(current, backup, { mode: 'merge', categories: all });
    const replace = planRestore(current, backup, { mode: 'replace', categories: all });
    return {
      backup: countsOf(backup),
      here: countsOf(current),
      merge: merge.stats,
      replace: replace.stats,
      filled: filledCategories(backup),
      unknown: merge.unknown
    };
  }

  /**
   * How a category is offered in the preview: { has, can, on } — the backup holds something of it,
   * its box can be ticked, it is ticked beforehand. With replace, a category the backup has nothing
   * of can be ticked when this computer has records of it (they are deleted then), but never is
   * beforehand: that would empty it without the user asking for it.
   */
  function choiceOf(p, id, mode) {
    const cat = CATEGORIES.find((c) => c.id === id);
    const has = p.filled.includes(id);
    const replace = mode === 'replace';
    const st = p.replace[id];
    return { has, can: has || (replace && Boolean(st && st.removed)), on: has && (replace || Boolean(cat && cat.pick)) };
  }

  /* ---------------------------------------------------------------- the automatic backup */

  const FREQUENCIES = Object.freeze({ day: 1, week: 7, month: 30 });
  const KEEP_CHOICES = Object.freeze([3, 5, 10, 0]); // 0: all
  const DAY = 24 * 60 * 60 * 1000;

  /** The choices of the automatic backup (chrome.storage.local; no personal data). */
  function cleanAutoPrefs(p) {
    const x = isObj(p) ? p : {};
    return {
      on: x.on === true,
      freq: Object.prototype.hasOwnProperty.call(FREQUENCIES, x.freq) ? x.freq : 'week',
      keep: KEEP_CHOICES.includes(Number(x.keep)) ? Number(x.keep) : 5,
      place: x.place === 'downloads' ? 'downloads' : 'folder',
      since: Number(x.since) || 0
    };
  }

  /**
   * The state of the automatic backup: when it last ran, the print of the data then, the files Kâtip
   * wrote ([{ name, id, at }] — id: Chrome's download id in its download folder), the last error.
   */
  function cleanAutoState(s) {
    const x = isObj(s) ? s : {};
    const files = (Array.isArray(x.files) ? x.files : [])
      .filter((f) => f && isAutoName(f.name))
      .map((f) => ({ name: f.name, id: Number.isInteger(f.id) && f.id > 0 ? f.id : 0, at: Number(f.at) || 0, place: f.place === 'downloads' ? 'downloads' : 'folder', ...(f.lacks === true ? { lacks: true } : {}) }));
    return {
      lastAt: Number(x.lastAt) || 0,
      checkedAt: Number(x.checkedAt) || 0,
      print: typeof x.print === 'string' ? x.print : '',
      files,
      error: typeof x.error === 'string' ? x.error.slice(0, 600) : '',
      errorCode: typeof x.errorCode === 'string' ? x.errorCode.slice(0, 40) : '',
      errorAt: Number(x.errorAt) || 0,
      // Records this profile's key could not read at the last backup (they are not in it)
      unreadable: Number(x.unreadable) || 0
    };
  }

  /** When the next automatic backup is due (0: off). */
  function autoDueAt(prefs, state) {
    const p = cleanAutoPrefs(prefs);
    if (!p.on) return 0;
    const s = cleanAutoState(state);
    const base = Math.max(s.lastAt, s.checkedAt);
    return base ? base + FREQUENCIES[p.freq] * DAY : 0;
  }

  function isAutoDue(prefs, state, now = Date.now()) {
    const p = cleanAutoPrefs(prefs);
    if (!p.on) return false;
    return now >= autoDueAt(p, state);
  }

  /** Files of the automatic backup to delete so that `keep` stay (only those Kâtip wrote; 0 keeps all). */
  function filesToPrune(state, keep) {
    const s = cleanAutoState(state);
    const k = Number(keep) || 0;
    if (!k || s.files.length <= k) return [];
    const sorted = s.files.slice().sort((a, b) => b.at - a.at);
    const old = sorted.slice(k);
    // When every one kept lacks records this key could not read, the last whole one stays as well
    const whole = sorted.slice(0, k).every((f) => f.lacks) ? old.find((f) => !f.lacks) : null;
    return old.filter((f) => f !== whole);
  }

  /** The list of the automatic backup's files without one (the same name in the same place). */
  function withoutFile(files, f) {
    return (Array.isArray(files) ? files : []).filter((x) => !(x && x.name === f.name && (x.place === 'downloads') === (f.place === 'downloads')));
  }

  /**
   * The print of the data as it is stored (sealed records as they are on disk): an automatic backup
   * is not taken when it is the same as at the last one. No plain personal data goes into it.
   */
  /** Counts of the activity log in a payload: { chains, records }. */
  function activityCounts(chains) {
    const list = Array.isArray(chains) ? chains : [];
    return { chains: list.length, records: list.reduce((a, c) => a + (c && c.records && Number.isInteger(c.records.length) ? c.records.length : 0), 0) };
  }

  async function printOf(raw) {
    const local = (raw && raw.local) || {};
    const personal = ((raw && raw.personal) || []).slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    const keys = Object.keys(local).sort();
    const text = JSON.stringify({ local: keys.map((k) => [k, local[k]]), personal: personal.map((e) => [e.key, e.value]) });
    const digest = await crypto().subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  const exported = {
    ACTIVITY_CATEGORY,
    activityCounts,
    MAGIC,
    FORMAT,
    FORMAT_VERSION,
    EXTENSION,
    ITERATIONS,
    SALT_BYTES,
    MIN_PASSWORD,
    KINDS,
    KEYS,
    SEALED_KEYS,
    PACKED_KEYS,
    PERSONAL_PREFIX,
    CATEGORIES,
    CATEGORY_IDS,
    ALL_KEYS,
    ALL_PREFIXES,
    HISTORY_IN_FOLDER,
    HISTORY_FROM_BACKUP,
    FREQUENCIES,
    KEEP_CHOICES,
    TEXTS,
    categoryOfKey,
    categoryOfPersonal,
    compareVersions,
    checkPassword,
    deriveKey,
    newSalt,
    encode,
    decode,
    readHeader,
    fileName,
    isAutoName,
    toBase64,
    fromBase64,
    markHistory,
    markCases,
    buildPayload,
    openRaw,
    storedOf,
    validPersonal,
    validLocal,
    takenLocal,
    gunzip,
    unknownOf,
    countsOf,
    filledCategories,
    choiceOf,
    mergeHistory,
    mergeWatch,
    mergeByTime,
    planRestore,
    preview,
    cleanAutoPrefs,
    cleanAutoState,
    autoDueAt,
    isAutoDue,
    filesToPrune,
    withoutFile,
    printOf
  };

  ns.backup = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
