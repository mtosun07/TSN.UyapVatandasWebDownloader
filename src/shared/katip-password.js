/**
 * The Kâtip password: what it opens, and how a typed password is known to be the right one.
 *
 * The password itself is never kept. Kept are, each derived with its own salt so that none opens
 * another: the verifier below (a fixed text encrypted with a key derived from the password), the
 * wrappings of the activity log's segments (shared/activity-log.js) and the automatic backup's key
 * (record 'yedek-anahtari'). The verifier also works in a Chrome without ML-KEM (no log there).
 *
 * Verifier: { v, kdf: 'PBKDF2-SHA-256', it, salt, iv, ct, at } (base64 values).
 */
(function initKatipPassword(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const RECORD = 'katip-parolasi';
  const ITERATIONS = 600000;
  const MIN_LENGTH = 12;
  const PROBE = 'TSNKATIP-PAROLA-1';

  const TEXTS = Object.freeze({
    SHORT: `Parola en az ${MIN_LENGTH} karakter olmalıdır.`,
    MISMATCH: 'İki parola aynı değil.',
    WRONG: 'Kâtip parolası yanlış.',
    NONE: 'Kâtip parolası belirlenmemiş.',
    SAME: 'Yeni parola eskisiyle aynı olamaz.',
    // What the password protects, and what cannot be opened when it is forgotten
    PROTECTS: Object.freeze([
      'Etkinlik kaydı yalnızca bu parolayla okunur.',
      'Otomatik yedek bu parolayla şifrelenir.',
      'Elle yedek alınırken bu parola önerilir (yedeğe ayrı parola da verilebilir).'
    ]),
    IF_FORGOTTEN: Object.freeze([
      'O güne kadarki etkinlik kaydı açılamaz; kayıt yeni bir kesimle sürer, eski kısım silinmez ve parola hatırlanırsa yeniden açılabilir.',
      'Bu parolayla alınmış yedekler (otomatik yedekler dahil) açılamaz.',
      'Parola hiçbir yerde saklanmaz; Kâtip de onu geri getiremez.'
    ])
  });

  function cryptoOf() {
    const c = root.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!c || !c.subtle) throw new Error('Bu tarayıcıda şifreleme kullanılamıyor.');
    return c;
  }

  function toBase64(bytes) {
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }

  function fromBase64(text) {
    const bin = atob(String(text || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** '' when the new password may be used, else why not. */
  function checkNew(password, again) {
    if (typeof password !== 'string' || password.length < MIN_LENGTH) return TEXTS.SHORT;
    if (again !== undefined && password !== again) return TEXTS.MISMATCH;
    return '';
  }

  async function keyOf(password, salt, iterations) {
    const c = cryptoOf().subtle;
    const base = await c.importKey('raw', new TextEncoder().encode(String(password)), 'PBKDF2', false, ['deriveKey']);
    return c.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  /** A new verifier for the password. */
  async function makeVerifier(password, { iterations = ITERATIONS } = {}) {
    const c = cryptoOf();
    const salt = c.getRandomValues(new Uint8Array(16));
    const iv = c.getRandomValues(new Uint8Array(12));
    const key = await keyOf(password, salt, iterations);
    const ct = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(PROBE));
    return { v: 1, kdf: 'PBKDF2-SHA-256', it: iterations, salt: toBase64(salt), iv: toBase64(iv), ct: toBase64(new Uint8Array(ct)), at: Date.now() };
  }

  function isVerifier(rec) {
    return Boolean(rec && rec.v === 1 && rec.kdf === 'PBKDF2-SHA-256' && Number.isInteger(rec.it) && rec.it >= 100000 && rec.it <= 10000000 &&
      typeof rec.salt === 'string' && typeof rec.iv === 'string' && typeof rec.ct === 'string');
  }

  /** Whether the password is the one of the verifier. */
  async function check(rec, password) {
    if (!isVerifier(rec) || typeof password !== 'string' || !password) return false;
    try {
      const key = await keyOf(password, fromBase64(rec.salt), rec.it);
      const plain = await cryptoOf().subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(rec.iv) }, key, fromBase64(rec.ct));
      return new TextDecoder().decode(plain) === PROBE;
    } catch {
      return false;
    }
  }

  const exported = { RECORD, ITERATIONS, MIN_LENGTH, TEXTS, checkNew, makeVerifier, isVerifier, check };

  ns.katipPassword = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
