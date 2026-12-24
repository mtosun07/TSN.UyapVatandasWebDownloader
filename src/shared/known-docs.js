/**
 * The comparison lists: for every case, the documents UYAP listed when its last download, folder sync or
 * check was completed ({ at, hashes, att } — shared/selection.js, buildKnownRecord). What “new documents
 * since the last download” is measured by.
 *
 * One record per case in the extension's database (the store of personal records, shared/folder-store.js),
 * so that keeping a case's list does not write the lists of all the others again. Every record is sealed
 * with the device key. A case's digest is made of its number, court and kind, and could be found by trying
 * them all: no key of a record tells it. The records are named by chance (PREFIX + id); which one is of
 * which case, and when it was listed, is in the sealed INDEX. A list and the index are written in one step.
 *
 * Earlier versions kept all lists as one sealed value in chrome.storage.local (“legacy”). It is taken over
 * by migrate(): written here, read back and compared, and only then removed. Until that is done — also when
 * it was cut off in between — both are read, for each case the later list.
 *
 * Whoever writes (save, remove, replaceAll, migrate) runs one after another: the service worker's lock.
 */
(function initKatipKnownDocs(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const PREFIX = 'kar:';
  // (Sorts right before the records: both are read in one range)
  const INDEX = 'kar-dizin';

  const isObj = (v) => Boolean(v && typeof v === 'object' && !Array.isArray(v));
  const atOf = (rec) => Number(rec && rec.at) || 0;
  const unreadable = (err) => Boolean(err && err.code === 'UNREADABLE');

  function newId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** Only what looks like a list of a case; anything else in the value is left out. */
  const listsOf = (v) => (isObj(v) ? Object.fromEntries(Object.entries(v).filter(([h, rec]) => h && isObj(rec))) : {});

  /**
   * @param {{ store: { get(key), keys(prefix), between(from, to), apply(puts, dels) },
   *   secure: { seal(value), open(sealed), isSealed(value) },
   *   legacy: { read(): Promise<any>, remove(): Promise<void> } }} deps store: values by key; apply writes
   *   and removes in one step
   */
  function createKnownDocs({ store, secure, legacy }) {
    const recordKey = (id) => `${PREFIX}${id}`;

    /** The value of the earlier versions, opened: { there, lists, lost } (lost: this key cannot open it). */
    async function readLegacy() {
      const v = await legacy.read();
      if (v === undefined || v === null) return { there: false, lists: {}, lost: false };
      if (!secure.isSealed(v)) return { there: true, lists: listsOf(v), lost: false };
      try {
        return { there: true, lists: listsOf(await secure.open(v)), lost: false };
      } catch (err) {
        if (!unreadable(err)) throw err;
        return { there: true, lists: {}, lost: true };
      }
    }

    /** { cases: { h: { id, at } }, lost } — a reading that failed for another reason is no empty index. */
    async function openIndex(value) {
      if (!value) return { cases: {}, lost: false };
      try {
        const v = await secure.open(value);
        return { cases: isObj(v) && isObj(v.cases) ? v.cases : {}, lost: false };
      } catch (err) {
        if (!unreadable(err)) throw err;
        return { cases: {}, lost: true };
      }
    }
    const readIndex = async () => openIndex(await store.get(INDEX));

    /** The list in a record when it is of the case h; null when it cannot be opened. */
    async function openRecord(value, h) {
      if (!value) return null;
      try {
        const v = await secure.open(value);
        return isObj(v) && v.h === h && isObj(v.rec) ? v.rec : null;
      } catch (err) {
        if (!unreadable(err)) throw err;
        return null;
      }
    }

    const later = (a, b) => (!a ? b || null : b && atOf(b) > atOf(a) ? b : a);

    /** The list of a case, or null. */
    async function get(h) {
      // (The earlier value first: taken over in between, its lists are found in the records)
      const old = await readLegacy();
      const e = (await readIndex()).cases[h];
      const own = e ? await openRecord(await store.get(recordKey(e.id)), h) : null;
      return later(own, old.lists[h]);
    }

    /** When each case was listed: { h: at }. */
    async function times() {
      const old = await readLegacy();
      const out = {};
      for (const [h, e] of Object.entries((await readIndex()).cases)) out[h] = Number(e && e.at) || 0;
      for (const [h, rec] of Object.entries(old.lists)) if (!(out[h] >= atOf(rec))) out[h] = atOf(rec);
      return out;
    }

    /** The records as they are stored, read in one step: [{ key, value }] (the index among them). */
    async function raw() {
      return store.between(INDEX, `${PREFIX}\uffff`).then((all) => all.filter((e) => e.key === INDEX || e.key.startsWith(PREFIX)));
    }

    /** What stored records hold: { lists, lost } — lost: how many cannot be opened with this key. */
    async function openAll(entries) {
      const by = new Map((entries || []).map((e) => [e.key, e.value]));
      const index = await openIndex(by.get(INDEX));
      if (index.lost) return { lists: {}, lost: 1 };
      const lists = {};
      let lost = 0;
      await Promise.all(Object.entries(index.cases).map(async ([h, e]) => {
        const rec = await openRecord(by.get(recordKey(e && e.id)), h);
        if (rec) lists[h] = rec;
        else lost += 1;
      }));
      // In the order of the index, so that the same lists always read the same
      return { lists: Object.fromEntries(Object.keys(index.cases).filter((h) => lists[h]).map((h) => [h, lists[h]])), lost };
    }

    const seal = (value) => secure.seal(value);

    /** Writes lists ({ h: rec }) and takes cases out, with the index, in one step. */
    async function write(index, put, out = []) {
      const cases = { ...index.cases };
      const puts = [];
      const dels = [];
      for (const h of out) {
        if (cases[h]) dels.push(recordKey(cases[h].id));
        delete cases[h];
      }
      for (const [h, rec] of Object.entries(put)) {
        const id = (cases[h] && cases[h].id) || newId();
        cases[h] = { id, at: atOf(rec) };
        puts.push({ key: recordKey(id), value: await seal({ h, rec }) });
      }
      // An index that could not be opened: its records cannot be told apart any more, nor opened
      if (index.lost) {
        const used = new Set(Object.values(cases).map((e) => recordKey(e.id)));
        for (const key of await store.keys(PREFIX)) if (!used.has(key)) dels.push(key);
      }
      puts.push({ key: INDEX, value: await seal({ v: 1, cases }) });
      await store.apply(puts, dels);
    }

    /**
     * Takes over the value of the earlier versions. Cut off anywhere, nothing is lost: the value goes
     * only after its lists were read back from the records. One this key cannot open stays until the
     * next list is written (overLost), as before.
     * @returns {Promise<boolean>} whether there was one and it is taken over
     */
    async function migrate({ overLost = false } = {}) {
      const old = await readLegacy();
      if (!old.there || (old.lost && !overLost)) return false;
      const index = await readIndex();
      const put = {};
      const own = (await openAll(await raw())).lists;
      for (const [h, rec] of Object.entries(old.lists)) if (!own[h] || atOf(rec) > atOf(own[h])) put[h] = rec;
      if (Object.keys(put).length) {
        await write(index, put);
        const back = (await openAll(await raw())).lists;
        for (const [h, rec] of Object.entries(put)) {
          if (JSON.stringify(back[h]) !== JSON.stringify(rec)) throw new Error('Karşılaştırma listeleri taşınırken doğrulanamadı.');
        }
      }
      await legacy.remove();
      return true;
    }

    /**
     * Keeps the list of a case. prune: given { h: { at } } of every case, removes from it the cases whose
     * lists go (selection.pruneKnown).
     */
    async function save(h, rec, prune = null) {
      await migrate({ overLost: true });
      const index = await readIndex();
      const all = Object.fromEntries(Object.entries({ ...index.cases, [h]: { at: atOf(rec) } }).map(([k, e]) => [k, { at: Number(e && e.at) || 0 }]));
      if (prune) prune(all);
      await write(index, all[h] ? { [h]: rec } : {}, Object.keys(index.cases).filter((k) => !all[k]));
    }

    async function remove(hs) {
      await migrate({ overLost: true });
      const index = await readIndex();
      const out = (hs || []).filter((h) => index.cases[h]);
      if (out.length) await write(index, {}, out);
    }

    /** Every list replaced by the given ones (a restore), in one step. */
    async function replaceAll(lists) {
      const put = listsOf(lists);
      const cases = {};
      const puts = [];
      for (const [h, rec] of Object.entries(put)) {
        const id = newId();
        cases[h] = { id, at: atOf(rec) };
        puts.push({ key: recordKey(id), value: await seal({ h, rec }) });
      }
      const dels = await store.keys(PREFIX);
      await store.apply([...puts, { key: INDEX, value: await seal({ v: 1, cases }) }], dels);
      await legacy.remove();
    }

    /** The stored records put back as they were read by raw() (a restore undone). */
    async function putBack(entries) {
      const list = entries || [];
      const keep = new Set(list.map((e) => e.key));
      const dels = [INDEX, ...(await store.keys(PREFIX))].filter((k) => !keep.has(k));
      await store.apply(list, dels);
    }

    return { get, times, raw, openAll, migrate, save, remove, replaceAll, putBack };
  }

  const exported = { PREFIX, INDEX, createKnownDocs };
  ns.knownDocs = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
