/**
 * Encrypted records.
 *
 * Personal data the extension keeps on disk (the record of downloaded cases, the esas numbers,
 * titles and query choices of the watched cases, the case folder name the user typed for a long path) is
 * stored in chrome.storage.local only in encrypted form: AES-GCM with a 256-bit key, a new random
 * IV for every write. The key is the device key of this Chrome profile: created once with Web
 * Crypto as a key that cannot be exported, and kept in the extension's IndexedDB (folder store,
 * record 'cihaz-anahtari'). No password is asked.
 *
 * What this protects: the profile's files and their copies (backups, synced folders) hold no
 * readable personal text of these records, and other extensions and sites cannot read them. What
 * it does not protect: anyone using the same Chrome profile can use the extension and see what it
 * shows. Hashes, counts, settings and consent records hold no personal data and stay as they are.
 *
 * A sealed value: { enc: 1, iv: <base64>, ct: <base64> }.
 */
(function initSecureStore(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const KEY_RECORD = 'cihaz-anahtari';
  const ALGORITHM = Object.freeze({ name: 'AES-GCM', length: 256 });
  const IV_BYTES = 12;

  let keyPromise = null;

  function subtle() {
    const c = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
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

  /** A new device key (cannot be exported). */
  function generateKey() {
    return subtle().subtle.generateKey(ALGORITHM, false, ['encrypt', 'decrypt']);
  }

  async function loadOrCreateKey() {
    const store = ns.folderStore;
    if (!store) throw new Error('Cihaz anahtarının deposu yüklenmedi.');
    const found = await store.idbGet(KEY_RECORD);
    if (found && found.key) return found.key;
    // Two pages may create one at the same moment: the first one stored is kept by both.
    const kept = await store.idbAddIfAbsent(KEY_RECORD, { key: await generateKey(), createdAt: Date.now() });
    return kept.key;
  }

  /** The device key of this profile (created on first use). */
  function deviceKey() {
    if (!keyPromise) {
      keyPromise = loadOrCreateKey().catch((err) => {
        keyPromise = null;
        throw err;
      });
    }
    return keyPromise;
  }

  /** Forgets the key held in memory ("Tüm verileri sıfırla" removed it: the next use makes a new one). */
  function forgetKey() {
    keyPromise = null;
  }

  function isSealed(value) {
    return Boolean(value && typeof value === 'object' && value.enc === 1 && typeof value.iv === 'string' && typeof value.ct === 'string');
  }

  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

  /** Encrypts a JSON value; packed (z: 1): compressed first, for the large records of digests. */
  async function seal(value, key = null, { packed = false } = {}) {
    const k = key || await deviceKey();
    const iv = subtle().getRandomValues(new Uint8Array(IV_BYTES));
    let plain = new TextEncoder().encode(JSON.stringify(value === undefined ? null : value));
    if (packed) plain = await pipe(plain, new CompressionStream('gzip'));
    const ct = await subtle().subtle.encrypt({ name: 'AES-GCM', iv }, k, plain);
    return { enc: 1, ...(packed ? { z: 1 } : {}), iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)) };
  }

  /** Decrypts a sealed value; throws (code UNREADABLE) when it cannot be read with this key. */
  async function open(sealed, key = null) {
    if (!isSealed(sealed)) {
      const err = new Error('Şifreli kayıt biçimi tanınmadı.');
      err.code = 'UNREADABLE';
      throw err;
    }
    const k = key || await deviceKey();
    try {
      let plain = new Uint8Array(await subtle().subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv) }, k, fromBase64(sealed.ct)));
      if (sealed.z === 1) plain = await pipe(plain, new DecompressionStream('gzip'));
      return JSON.parse(new TextDecoder().decode(plain));
    } catch (cause) {
      const err = new Error('Şifreli kayıt bu cihazın anahtarıyla okunamadı.');
      err.code = 'UNREADABLE';
      err.cause = cause;
      throw err;
    }
  }

  /**
   * The sealed form of a plain value, checked before the plain one is replaced: opened again and
   * compared, so that a plain record is never lost to a write that cannot be read back.
   */
  async function sealVerified(value, key = null) {
    const sealed = await seal(value, key);
    const back = await open(sealed, key);
    if (JSON.stringify(back) !== JSON.stringify(value === undefined ? null : value)) {
      throw new Error('Şifreli kayıt doğrulanamadı.');
    }
    return sealed;
  }

  /*
   * The list of watched cases (shared/case-watch.js) is sealed whole: a digest beside a case's state or its
   * days would tell which case it is to whoever tries the possible numbers and courts. Lists of earlier
   * builds, sealed in part (their numbers, titles and queries in `enc`) or not at all, are still read.
   */
  async function packWatchList(list, key = null) {
    if (!list || typeof list !== 'object' || !Array.isArray(list.cases)) return list;
    const { enc: _old, ...plain } = list;
    return sealVerified(plain, key);
  }

  /** The list as the extension works with it. */
  async function unpackWatchList(stored, key = null) {
    if (isSealed(stored)) return open(stored, key);
    if (!stored || typeof stored !== 'object' || !isSealed(stored.enc)) return stored;
    const priv = await open(stored.enc, key);
    const { enc: _e, ...rest } = stored;
    const esas = (priv && priv.esas) || {};
    const titles = (priv && priv.titles) || {};
    const cases = Array.isArray(rest.cases)
      ? rest.cases.map((c) => {
        if (!c) return c;
        const out = esas[c.h] ? { ...c, esas: esas[c.h] } : { ...c };
        if (typeof titles[c.h] === 'string' && titles[c.h]) out.title = titles[c.h];
        return out;
      })
      : rest.cases;
    return { ...rest, cases, queries: Array.isArray(priv && priv.queries) ? priv.queries : [] };
  }

  /** Whether a stored watch list is not sealed whole yet. */
  const watchListNeedsSealing = (stored) => Boolean(stored && typeof stored === 'object' && Array.isArray(stored.cases));

  const exported = {
    KEY_RECORD,
    generateKey,
    deviceKey,
    forgetKey,
    isSealed,
    seal,
    open,
    sealVerified,
    packWatchList,
    unpackWatchList,
    watchListNeedsSealing
  };

  ns.secureStore = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
