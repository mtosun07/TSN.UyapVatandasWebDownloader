/**
 * The activity log: what the user and the extension did, encrypted, only ever added to.
 *
 * Pure: used by the service worker (the only writer), the log's reading page, the offline reader that
 * is written next to the log in a chosen folder (this file is copied into it whole), and Node's tests.
 * Only Web Crypto is used (ML-KEM-768 of FIPS 203, AES-GCM-256, PBKDF2-SHA-256, SHA-256).
 *
 * A log is a chain of records; a chain is cut into segments (kesim): the first one when the log is
 * turned on, a new one each time the Kâtip password is forgotten. Every segment has its own ML-KEM-768
 * key pair. Three kinds of records, in one sequence (n = 0, 1, 2 …):
 *
 *   kesim    { r, z, n, ks, alg, pk, neden, at, p, h }   a segment begins; pk: its public key
 *   anahtar  { r, z, n, ks, e, kc, p, h }                a writing key: kc, the ML-KEM ciphertext
 *   satir    { r, z, n, ks, e, iv, ct, p, h }            a line, encrypted with writing key e
 *
 * z: the chain, ks: the segment, e: the writing key (the n of its own record), p: the hash of the
 * record before (64 zeros for the first), h = SHA-256 of the record's fields but h, as JSON in the
 * order above (canonical). The chain is thus checked without any password, locked segments included.
 *
 * Writing: the writer encapsulates a new AES-GCM-256 key with the segment's public key now and then
 * (encapsulateKey); that key is made for encrypting only, cannot be exported and is kept in memory only
 * until the next one (100 lines, 15 minutes, or the worker's rest): of what was written with the earlier
 * keys the extension can read nothing. (With AES-GCM, code running in the extension could still undo
 * lines of the key in memory by encrypting with it; that is why it is changed often.) A line: AES-GCM with a random 12-byte IV, additional data "z|n|ks|e".
 *
 * Reading: the segment's private key (its 64-byte seed) is wrapped with a key derived from the Kâtip
 * password (PBKDF2-SHA-256, 600 000 iterations, 16-byte salt; AES-GCM, wrapKey 'raw-seed'). The
 * wrappings are kept apart from the chain, in the keyring, which may change (a new password wraps the
 * same seeds again). Opened: decapsulateKey(kc) gives the AES key of the lines of e.
 *
 * Keyring: { v, z, kesimler: { "<ks>": { pk, at, neden, sarmalar: [wrap], cihaz?, tohum? } } }
 *   pk, at, neden  copied from the segment's record (the writer finds its segment without a scan; the
 *                  keyring is written in the same transaction as the segment's record)
 *   wrap   { kdf: 'PBKDF2-SHA-256', it, salt, iv, w, at }  (base64 values)
 *   cihaz  the seed sealed with this profile's device key while no password is set (never leaves it)
 *   tohum  the bare seed, only inside an encrypted backup taken before a password was set
 */
(function initKatipActivityLog(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const FORMAT = 'TSNKATIP-ETKINLIK';
  const VERSION = 1;
  const ALG = 'ML-KEM-768';
  const ZERO = '0'.repeat(64);
  const ITERATIONS = 600000;
  const MIN_ITERATIONS = 100000;
  const MAX_ITERATIONS = 10000000;
  // A writing key is renewed when the worker wakes, and at the latest after this many lines or this long
  const EPOCH_MAX_LINES = 100;
  const EPOCH_MAX_MS = 15 * 60 * 1000;
  // Wraps kept of one segment (one per password it can be opened with)
  const MAX_WRAPS = 16;
  // The Chrome version from which ML-KEM is in Web Crypto without a flag (Chrome 155 release notes)
  const MIN_CHROME = 155;

  const FIELDS = Object.freeze({
    kesim: Object.freeze(['r', 'z', 'n', 'ks', 'alg', 'pk', 'neden', 'at', 'p']),
    anahtar: Object.freeze(['r', 'z', 'n', 'ks', 'e', 'kc', 'p']),
    satir: Object.freeze(['r', 'z', 'n', 'ks', 'e', 'iv', 'ct', 'p'])
  });

  // Why a segment begins
  const REASONS = Object.freeze({ START: 'ilk', FORGOT: 'parola-unutuldu' });

  const WHO = Object.freeze({ USER: 'kullanici', KATIP: 'katip', AUTO: 'otomatik' });
  const RESULTS = Object.freeze(['tamam', 'hata', 'iptal']);

  const TEXTS = Object.freeze({
    UNSUPPORTED: `Bu Chrome sürümü etkinlik kaydının şifrelemesini (ML-KEM) desteklemiyor; kayıt tutulmuyor. Chrome ${MIN_CHROME} ya da üstüne güncellendiğinde Ayarlar › Gelişmiş’ten açılabilir.`,
    READER_UNSUPPORTED: `Bu tarayıcı ML-KEM şifrelemesini desteklemiyor; kayıt açılamaz. Chrome ${MIN_CHROME} ya da üstü gerekir.`
  });

  /* ---------------------------------------------------------------- helpers */

  function cryptoOf() {
    const c = root.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!c || !c.subtle) throw new Error('Bu tarayıcıda şifreleme kullanılamıyor.');
    return c;
  }
  const subtle = () => cryptoOf().subtle;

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

  const utf8 = (s) => new TextEncoder().encode(s);
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  const isObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  const isInt = (v) => Number.isInteger(v) && v >= 0;

  /** A chain's id as newId gives it, with the ending of a copy kept apart: the only ones taken from a file. */
  const CHAIN_ID = /^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{32})(?:~[0-9a-f]{8})?$/i;
  const isChainId = (z) => typeof z === 'string' && CHAIN_ID.test(z);

  function newId() {
    const c = cryptoOf();
    if (typeof c.randomUUID === 'function') return c.randomUUID();
    return hex(c.getRandomValues(new Uint8Array(16)));
  }

  let supportPromise = null;
  /** Whether this browser has ML-KEM-768 in Web Crypto (asked once). */
  function supported() {
    if (!supportPromise) {
      supportPromise = (async () => {
        try {
          await subtle().generateKey({ name: ALG }, false, ['encapsulateKey', 'decapsulateKey']);
          return true;
        } catch {
          return false;
        }
      })();
    }
    return supportPromise;
  }

  /* ---------------------------------------------------------------- records and the chain */

  /** The record's fields but h, in the fixed order, as JSON. */
  function canonical(rec) {
    const fields = rec && FIELDS[rec.r];
    if (!fields) throw new Error('Tanınmayan kayıt türü.');
    const out = {};
    for (const f of fields) out[f] = rec[f] === undefined ? null : rec[f];
    return JSON.stringify(out);
  }

  async function hashOf(rec) {
    return hex(await subtle().digest('SHA-256', utf8(canonical(rec))));
  }

  /** The record as stored: its fields in order and its hash. */
  async function finish(rec) {
    const out = {};
    for (const f of FIELDS[rec.r]) out[f] = rec[f] === undefined ? null : rec[f];
    out.h = await hashOf(out);
    return out;
  }

  const aad = (z, n, ks, e) => utf8(`${z}|${n}|${ks}|${e}`);

  /** A new segment: its record and its key pair (the private key exportable, to be wrapped at once). */
  async function newSegment({ z, n, ks, p, neden, at }) {
    const pair = await subtle().generateKey({ name: ALG }, true, ['encapsulateKey', 'decapsulateKey']);
    const pk = toBase64(await subtle().exportKey('raw-public', pair.publicKey));
    const seed = new Uint8Array(await subtle().exportKey('raw-seed', pair.privateKey));
    const record = await finish({ r: 'kesim', z, n, ks, alg: ALG, pk, neden: neden || REASONS.START, at: at || new Date().toISOString(), p: p || ZERO });
    return { record, seed, publicKey: pair.publicKey };
  }

  function importPublic(pkBase64, usages = ['encapsulateKey']) {
    return subtle().importKey('raw-public', fromBase64(pkBase64), { name: ALG }, false, usages);
  }

  /** A writing key for segment ks: the record of its ciphertext and the key itself (encrypt only). */
  async function newEpoch({ z, n, ks, e, p, publicKey }) {
    const pub = typeof publicKey === 'string' ? await importPublic(publicKey) : publicKey;
    const got = await subtle().encapsulateKey({ name: ALG }, pub, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const record = await finish({ r: 'anahtar', z, n, ks, e, kc: toBase64(got.ciphertext), p });
    return { record, key: got.sharedKey };
  }

  /* ---------------------------------------------------------------- the line */

  const SAFE_KEY = /^[A-Za-z][A-Za-z0-9_-]{0,29}$/;

  function cleanString(v, max) {
    return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '';
  }

  /** Details: only numbers, booleans, short texts and lists of them; no more than 30. */
  function cleanDetails(a) {
    if (!isObj(a)) return null;
    const out = {};
    let count = 0;
    for (const [k, v] of Object.entries(a)) {
      if (count >= 30 || !SAFE_KEY.test(k)) continue;
      let val;
      if (typeof v === 'number' && Number.isFinite(v)) val = v;
      else if (typeof v === 'boolean') val = v;
      else if (typeof v === 'string') val = cleanString(v, 120);
      else if (Array.isArray(v)) val = v.slice(0, 20).filter((x) => typeof x === 'number' || (typeof x === 'string' && x.length <= 60)).map((x) => (typeof x === 'string' ? cleanString(x, 60) : x));
      else continue;
      out[k] = val;
      count += 1;
    }
    return count ? out : null;
  }

  /**
   * A line as it is encrypted: t (UTC instant), v (Kâtip's version), y (who), k (kind), o (event),
   * m (short text), yer (where), dava (the case's full title), a (details), s (result), kod (error).
   */
  function cleanEntry(raw) {
    const e = isObj(raw) ? raw : {};
    const t = typeof e.t === 'string' && !Number.isNaN(Date.parse(e.t)) ? new Date(Date.parse(e.t)).toISOString() : new Date(Number(e.t) || Date.now()).toISOString();
    const out = { t };
    const put = (k, v) => { if (v !== '' && v !== null && v !== undefined) out[k] = v; };
    put('v', cleanString(e.v, 20));
    put('y', Object.values(WHO).includes(e.y) ? e.y : WHO.KATIP);
    put('k', /^[a-z-]{1,20}$/.test(String(e.k || '')) ? e.k : 'katip');
    put('o', /^[a-z0-9-]{1,60}$/.test(String(e.o || '')) ? e.o : '');
    put('m', cleanString(e.m, 200));
    put('yer', cleanString(e.yer, 60));
    put('dava', cleanString(e.dava, 400));
    put('a', cleanDetails(e.a));
    put('s', RESULTS.includes(e.s) ? e.s : '');
    put('kod', cleanString(e.kod, 300));
    return out;
  }

  /** The record of a line, encrypted with the writing key of e. */
  async function lineRecord({ z, n, ks, e, p, key, entry }) {
    const iv = cryptoOf().getRandomValues(new Uint8Array(12));
    const plain = utf8(JSON.stringify(cleanEntry(entry)));
    const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: aad(z, n, ks, e) }, key, plain);
    return finish({ r: 'satir', z, n, ks, e, iv: toBase64(iv), ct: toBase64(ct), p });
  }

  /* ---------------------------------------------------------------- wrapping the seeds */

  async function passwordKey(password, salt, iterations, usages) {
    const base = await subtle().importKey('raw', utf8(String(password)), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, usages);
  }

  function seedKey(seed, extractable, usages) {
    return subtle().importKey('raw-seed', seed instanceof Uint8Array ? seed : fromBase64(seed), { name: ALG }, extractable, usages);
  }

  /** The seed wrapped with the password. */
  async function wrapSeed(seed, password, { iterations = ITERATIONS, at } = {}) {
    const salt = cryptoOf().getRandomValues(new Uint8Array(16));
    const iv = cryptoOf().getRandomValues(new Uint8Array(12));
    const kek = await passwordKey(password, salt, iterations, ['wrapKey']);
    const priv = await seedKey(seed, true, ['decapsulateKey']);
    const w = await subtle().wrapKey('raw-seed', priv, kek, { name: 'AES-GCM', iv });
    return { kdf: 'PBKDF2-SHA-256', it: iterations, salt: toBase64(salt), iv: toBase64(iv), w: toBase64(w), at: at || new Date().toISOString() };
  }

  function validWrap(w) {
    return isObj(w) && w.kdf === 'PBKDF2-SHA-256' && Number.isInteger(w.it) && w.it >= MIN_ITERATIONS && w.it <= MAX_ITERATIONS &&
      typeof w.salt === 'string' && typeof w.iv === 'string' && typeof w.w === 'string';
  }

  /** The seed of a wrapping, or null when the password does not open it. */
  async function unwrapSeed(wrap, password) {
    if (!validWrap(wrap)) return null;
    try {
      const kek = await passwordKey(password, fromBase64(wrap.salt), wrap.it, ['unwrapKey']);
      const priv = await subtle().unwrapKey('raw-seed', fromBase64(wrap.w), kek, { name: 'AES-GCM', iv: fromBase64(wrap.iv) }, { name: ALG }, true, ['decapsulateKey']);
      return new Uint8Array(await subtle().exportKey('raw-seed', priv));
    } catch {
      return null;
    }
  }

  /** Whether the seed belongs to the public key of the segment record (a wrong seed is never used). */
  async function seedMatches(seed, segmentRecord) {
    try {
      const priv = await seedKey(seed, false, ['decapsulateBits']);
      const pub = await importPublic(segmentRecord.pk, ['encapsulateBits']);
      const probe = await subtle().encapsulateBits({ name: ALG }, pub);
      const back = await subtle().decapsulateBits({ name: ALG }, priv, probe.ciphertext);
      return hex(back) === hex(probe.sharedKey);
    } catch {
      return false;
    }
  }

  function cleanKeyring(raw, z) {
    const k = isObj(raw) ? raw : {};
    const out = { v: VERSION, z: typeof k.z === 'string' ? k.z : (z || ''), kesimler: {} };
    for (const [ks, seg] of Object.entries(isObj(k.kesimler) ? k.kesimler : {})) {
      if (!/^\d+$/.test(ks) || !isObj(seg)) continue;
      const s = { sarmalar: Array.isArray(seg.sarmalar) ? seg.sarmalar.filter(validWrap).slice(0, MAX_WRAPS) : [] };
      if (typeof seg.pk === 'string') s.pk = seg.pk;
      if (typeof seg.at === 'string') s.at = seg.at;
      if (typeof seg.neden === 'string') s.neden = seg.neden;
      if (isObj(seg.cihaz)) s.cihaz = seg.cihaz;
      if (typeof seg.tohum === 'string') s.tohum = seg.tohum;
      out.kesimler[ks] = s;
    }
    return out;
  }

  /** The keyring as it may leave this profile (folder copy): no device-sealed seed, no bare seed. */
  function portableKeyring(keyring) {
    const k = cleanKeyring(keyring);
    for (const seg of Object.values(k.kesimler)) {
      delete seg.cihaz;
      delete seg.tohum;
    }
    return k;
  }

  const MAX_KEPT_CHAINS = 200;
  const MAX_KEPT_SEGMENTS = 1000;
  /** The largest keyring file written, and so the largest read back (bytes). */
  const KEYRING_FILE_MAX = 4 * 1024 * 1024;

  /** No field of a keyring is longer than this (a public key takes 1,580 characters, a wrap far fewer). */
  const KEYRING_FIELD_MAX = 4096;

  /**
   * A keyring as the folder's file holds it: password wraps only, known fields only, always in one order.
   * A segment or a wrap with a field longer than any true one has is left out.
   */
  function fileKeyring(raw, maxSegments = Infinity) {
    const short = (...values) => values.every((v) => v === undefined || typeof v === 'number' || (typeof v === 'string' && v.length <= KEYRING_FIELD_MAX));
    const k = portableKeyring(raw);
    k.kesimler = Object.fromEntries(Object.entries(k.kesimler).filter(([, s]) => short(s.pk, s.at, s.neden)).slice(0, maxSegments).map(([ks, s]) => [ks, {
      ...s,
      sarmalar: s.sarmalar.filter((w) => short(w.salt, w.iv, w.w, w.at))
        .map((w) => ({ kdf: w.kdf, it: w.it, salt: w.salt, iv: w.iv, w: w.w, ...(typeof w.at === 'string' || typeof w.at === 'number' ? { at: w.at } : {}) }))
    }]));
    return k;
  }

  /** When a wrap was made (0 when it does not say). */
  function wrapTime(w) {
    const t = typeof w.at === 'number' ? w.at : Date.parse(w.at);
    return Number.isFinite(t) ? t : 0;
  }

  /**
   * The text of the keyring file in the folder, from three sources:
   *   own    the keyrings of the chains this profile wrote itself: written as they are now (a password
   *          changed here leaves no older wrap in the file);
   *   taken  those of the chains this profile took from a backup. The backup may be older than the
   *          file, so what the file holds for the same chain is joined to them: a segment the backup
   *          does not have, and in a segment both have the wraps made after every wrap here (a password
   *          set after the backup was made). Once this profile wraps the segment anew, the older wraps
   *          of the file go: an old password opens nothing then, as in this profile;
   *   the file as it is: what it holds for chains that are not this profile's is kept — a chain written
   *          before the extension was taken out and put in again, before every record was reset, or by
   *          another profile writing into the same folder. Their records are in the folder; with their
   *          keyrings written over, the right password would not open them any more.
   * What comes from the file is cleaned as a keyring is; a file that is no keyring file gives nothing.
   * The chains are written in the order of their names, so two profiles that hold different chains
   * write the same text into one folder. A text that would be larger than a keyring file may be keeps
   * fewer foreign chains, then fewer of the taken ones (their keys stay in this profile); what is still
   * larger is not to be written (the caller looks at KEYRING_FILE_MAX).
   */
  function keyringFileText(own, existingText, taken) {
    const have = new Set();
    // A chain is named once: the first one given stays
    const first = (list) => (Array.isArray(list) ? list : []).map((k) => fileKeyring(k)).filter((k) => k.z && !have.has(k.z) && have.add(k.z));
    const mine = first(own);
    const joined = first(taken);
    const there = new Map();
    try {
      const old = JSON.parse(String(existingText || 'null'));
      for (const raw of isObj(old) && old.bicim === FORMAT && Array.isArray(old.zincirler) ? old.zincirler : []) {
        if (!isObj(raw) || !isChainId(raw.z) || there.has(raw.z)) continue;
        const k = fileKeyring(raw, MAX_KEPT_SEGMENTS);
        if (Object.keys(k.kesimler).length) there.set(raw.z, k);
      }
    } catch {
      // Not a keyring file: nothing of it is kept
    }
    for (const k of joined) {
      const old = there.get(k.z);
      for (const [ks, seg] of Object.entries(old ? old.kesimler : {})) {
        const has = k.kesimler[ks];
        if (!has) k.kesimler[ks] = seg;
        else if (has.pk === seg.pk) {
          const newest = Math.max(0, ...has.sarmalar.map(wrapTime));
          const seen = new Set(has.sarmalar.map((w) => w.w));
          has.sarmalar = [...has.sarmalar, ...seg.sarmalar.filter((w) => !seen.has(w.w) && wrapTime(w) > newest)].slice(0, MAX_WRAPS);
        }
      }
    }
    const kept = [];
    for (const [z, k] of there) {
      if (kept.length >= MAX_KEPT_CHAINS) break;
      if (!have.has(z)) kept.push(k);
    }
    const text = () => `${JSON.stringify({ bicim: FORMAT, v: VERSION, zincirler: [...mine, ...joined, ...kept].sort((a, b) => (a.z < b.z ? -1 : a.z > b.z ? 1 : 0)) }, null, 2)}\n`;
    let out = text();
    while ((kept.length || joined.length) && new TextEncoder().encode(out).length > KEYRING_FILE_MAX) {
      (kept.length ? kept : joined).pop();
      out = text();
    }
    return out;
  }

  /* ---------------------------------------------------------------- checking the chain */

  /**
   * A check of a chain fed in parts (a long log is not held in memory whole): push(records) in order,
   * then result() = { ok, count, last, brokenAt, reason, segments }. brokenAt: the n of the first
   * record that does not fit (-1 when none); after it nothing more is looked at.
   */
  function createVerifier() {
    const segments = [];
    const epochs = new Set();
    let prev = ZERO;
    let z = '';
    let ks = 0;
    let count = 0;
    let broken = null;
    const fail = (i, reason) => { broken = { i, reason }; };
    async function push(records) {
      for (const r of records || []) {
        if (broken) return;
        const i = count;
        count += 1;
        if (!r || !FIELDS[r.r]) return fail(i, 'Tanınmayan kayıt.');
        if (r.n !== i) return fail(i, 'Kayıt sırası kesintili.');
        if (i === 0) {
          if (r.r !== 'kesim') return fail(i, 'Zincir bir kesimle başlamıyor.');
          z = r.z;
        }
        if (r.z !== z) return fail(i, 'Kayıt başka bir zincire ait.');
        if (r.p !== prev) return fail(i, 'Önceki kaydın özeti tutmuyor.');
        let h;
        try {
          h = await hashOf(r);
        } catch {
          return fail(i, 'Kayıt okunamadı.');
        }
        if (h !== r.h) return fail(i, 'Kaydın özeti tutmuyor.');
        if (r.r === 'kesim') {
          if (!isInt(r.ks) || r.ks !== ks + 1) return fail(i, 'Kesim sırası kesintili.');
          ks = r.ks;
          segments.push({ ks: r.ks, at: r.at, neden: r.neden, n: r.n, lines: 0 });
        } else {
          if (r.ks !== ks) return fail(i, 'Kayıt kendi kesiminde değil.');
          if (r.r === 'anahtar') {
            if (r.e !== r.n || epochs.has(r.e)) return fail(i, 'Yazma anahtarının numarası tutmuyor.');
            epochs.add(r.e);
          } else if (!epochs.has(r.e)) {
            return fail(i, 'Satırın yazma anahtarı yok.');
          } else {
            segments[segments.length - 1].lines += 1;
          }
        }
        prev = r.h;
      }
    }
    function result() {
      return broken
        ? { ok: false, count, last: prev, brokenAt: broken.i, reason: broken.reason, segments }
        : { ok: true, count, last: prev, brokenAt: -1, reason: '', segments };
    }
    return { push, result };
  }

  /** The chain checked from its first record (all records at once). */
  async function verify(records) {
    const v = createVerifier();
    await v.push(Array.isArray(records) ? records : []);
    return v.result();
  }

  /* ---------------------------------------------------------------- reading */

  /**
   * The seeds that open the segments of a chain: from the keyring's wrappings with any of the
   * passwords, from bare seeds (a backup taken without a password) and from `seeds` given by the
   * caller (device-sealed ones, opened by the caller). Only seeds that fit the segment's public key.
   * Returns { seeds: { ks: Uint8Array }, by: { ks: password index | 'tohum' | 'cihaz' } }.
   */
  async function openSegments(records, keyring, passwords = [], given = {}) {
    const k = cleanKeyring(keyring);
    const seeds = {};
    const by = {};
    for (const seg of (records || []).filter((r) => r && r.r === 'kesim')) {
      const key = String(seg.ks);
      const entry = k.kesimler[key] || { sarmalar: [] };
      const tries = [];
      if (given[key]) tries.push([given[key], 'cihaz']);
      if (entry.tohum) tries.push([fromBase64(entry.tohum), 'tohum']);
      for (const [seed, how] of tries) {
        if (await seedMatches(seed, seg)) {
          seeds[key] = seed;
          by[key] = how;
          break;
        }
      }
      if (seeds[key]) continue;
      outer:
      for (let pi = 0; pi < passwords.length; pi += 1) {
        if (!passwords[pi]) continue;
        for (const wrap of entry.sarmalar) {
          const seed = await unwrapSeed(wrap, passwords[pi]);
          if (seed && await seedMatches(seed, seg)) {
            seeds[key] = seed;
            by[key] = pi;
            break outer;
          }
        }
      }
    }
    return { seeds, by };
  }

  /**
   * The lines of a chain opened with the seeds: { lines: [{ n, ks, ...entry }], locked: [ks],
   * unreadable: count }. Lines of a segment without a seed are not shown (locked).
   */
  async function readLines(records, seeds) {
    const privates = {};
    const epochKeys = new Map();
    const lines = [];
    const locked = new Set();
    let unreadable = 0;
    for (const r of records || []) {
      if (!r) continue;
      const key = String(r.ks);
      if (r.r === 'kesim') {
        if (seeds[key]) privates[key] = await seedKey(seeds[key], false, ['decapsulateKey']);
        else locked.add(r.ks);
        continue;
      }
      if (!privates[key]) continue;
      if (r.r === 'anahtar') {
        try {
          const aesKey = await subtle().decapsulateKey({ name: ALG }, privates[key], fromBase64(r.kc), { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
          epochKeys.set(r.e, aesKey);
        } catch {
          epochKeys.delete(r.e);
        }
        continue;
      }
      const aesKey = epochKeys.get(r.e);
      if (!aesKey) {
        unreadable += 1;
        continue;
      }
      try {
        const plain = await subtle().decrypt({ name: 'AES-GCM', iv: fromBase64(r.iv), additionalData: aad(r.z, r.n, r.ks, r.e) }, aesKey, fromBase64(r.ct));
        lines.push({ n: r.n, ks: r.ks, ...cleanEntry(JSON.parse(new TextDecoder().decode(plain))) });
      } catch {
        unreadable += 1;
      }
    }
    return { lines, locked: Array.from(locked), unreadable };
  }

  /* ---------------------------------------------------------------- the files of the folder copy */

  /** The month file of a record time: katip-etkinlik-YYYY-MM.tsnlog (UTC month of the writing). */
  function monthFileName(atMs) {
    const d = new Date(atMs);
    return `katip-etkinlik-${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}.tsnlog`;
  }
  const FILE_NAMES = Object.freeze({ KEYRING: 'katip-etkinlik-anahtarlik.json', READER: 'katip-etkinlik-okuyucu.html', FORMAT: 'katip-etkinlik-bicimi.txt' });
  const MONTH_FILE = /^katip-etkinlik-\d{4}-\d{2}\.tsnlog$/;

  const recordLine = (rec) => `${JSON.stringify(rec)}\n`;

  /** Records out of the text of .tsnlog files (JSON Lines); lines that are not records are counted. */
  function parseLines(text) {
    const records = [];
    let bad = 0;
    for (const line of String(text || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        if (r && FIELDS[r.r] && typeof r.z === 'string' && isInt(r.n)) records.push(r);
        else bad += 1;
      } catch {
        bad += 1;
      }
    }
    return { records, bad };
  }

  /** Records of several files and chains: by chain, ordered, a record written twice kept once. */
  function groupChains(records) {
    const chains = new Map();
    for (const r of records || []) {
      if (!chains.has(r.z)) chains.set(r.z, new Map());
      const m = chains.get(r.z);
      if (!m.has(r.n)) m.set(r.n, r);
    }
    return Array.from(chains, ([z, m]) => ({ z, records: Array.from(m.values()).sort((a, b) => a.n - b.n) }));
  }

  /* ---------------------------------------------------------------- showing */

  const KINDS = Object.freeze({
    katip: 'Kâtip', ayar: 'Ayar', izin: 'İzin', arayuz: 'Arayüz', portal: 'Portal', indirme: 'İndirme', uretim: 'Üretilen dosyalar',
    takip: 'Takip', durusma: 'Duruşmalar', gizleme: 'Dosya gizleme', kisisel: 'Notlar ve hatırlatıcılar', yedek: 'Yedekleme',
    guvenlik: 'Güvenlik', hata: 'Hata'
  });
  const WHO_TEXT = Object.freeze({ kullanici: 'Kullanıcı', katip: 'Kâtip', otomatik: 'Otomatik' });
  const RESULT_TEXT = Object.freeze({ tamam: 'Tamam', hata: 'Hata', iptal: 'İptal' });

  /** The instant in the computer's time zone (the log keeps UTC). */
  function timeText(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const p = (x) => String(x).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function detailText(a) {
    if (!isObj(a)) return '';
    return Object.entries(a).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join('; ');
  }

  const CSV_HEAD = Object.freeze(['Sıra', 'Kesim', 'Zaman (bu bilgisayarın saati)', 'Zaman (UTC)', 'Kim', 'Tür', 'Olay', 'Açıklama', 'Yer', 'Dava', 'Ayrıntı', 'Sonuç', 'Hata', 'Kâtip sürümü']);

  function csvCell(v) {
    const s = String(v === undefined || v === null ? '' : v);
    // A cell that a spreadsheet would take as a formula begins with an apostrophe
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  }

  /** The lines as CSV (semicolon, byte order mark: opens in Excel as UTF-8). */
  function toCsv(lines) {
    const rows = [CSV_HEAD.join(';')];
    for (const l of lines || []) {
      rows.push([l.n, l.ks, timeText(l.t), l.t, WHO_TEXT[l.y] || l.y || '', KINDS[l.k] || l.k || '', l.o || '', l.m || '', l.yer || '', l.dava || '', detailText(l.a), RESULT_TEXT[l.s] || '', l.kod || '', l.v || ''].map(csvCell).join(';'));
    }
    return `\uFEFF${rows.join('\r\n')}\r\n`;
  }

  /** Lines picked by the reading page's filters. */
  function filterLines(lines, f = {}) {
    const from = f.from ? Date.parse(f.from) : NaN;
    const to = f.to ? Date.parse(f.to) : NaN;
    const q = String(f.text || '').trim().toLocaleLowerCase('tr');
    return (lines || []).filter((l) => {
      const at = Date.parse(l.t);
      if (!Number.isNaN(from) && at < from) return false;
      if (!Number.isNaN(to) && at >= to) return false;
      if (f.kind && l.k !== f.kind) return false;
      if (f.who && l.y !== f.who) return false;
      if (f.errors && l.s !== 'hata' && l.k !== 'hata') return false;
      if (q) {
        const hay = [l.m, l.o, l.dava, l.yer, l.kod, detailText(l.a)].join(' ').toLocaleLowerCase('tr');
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  const exported = {
    FORMAT,
    VERSION,
    ALG,
    ZERO,
    ITERATIONS,
    EPOCH_MAX_LINES,
    MAX_WRAPS,
    KEYRING_FILE_MAX,
    isChainId,
    EPOCH_MAX_MS,
    MIN_CHROME,
    FIELDS,
    REASONS,
    WHO,
    TEXTS,
    KINDS,
    WHO_TEXT,
    RESULT_TEXT,
    FILE_NAMES,
    MONTH_FILE,
    CSV_HEAD,
    toBase64,
    fromBase64,
    newId,
    supported,
    canonical,
    hashOf,
    finish,
    newSegment,
    importPublic,
    newEpoch,
    cleanEntry,
    lineRecord,
    wrapSeed,
    unwrapSeed,
    seedMatches,
    cleanKeyring,
    portableKeyring,
    keyringFileText,
    createVerifier,
    verify,
    openSegments,
    readLines,
    monthFileName,
    recordLine,
    parseLines,
    groupChains,
    timeText,
    detailText,
    toCsv,
    filterLines
  };

  ns.activityLog = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
