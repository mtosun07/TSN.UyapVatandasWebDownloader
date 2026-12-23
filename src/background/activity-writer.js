/**
 * The writer of the activity log, in the service worker: the only one that adds to the log.
 *
 * It holds no reading key: a segment's private key exists here only for the moment it is made (then
 * it is wrapped with the Kâtip password, or sealed with the device key until a password is set) and
 * while the password is changed. Lines are encrypted with a writing key made for encrypting only
 * (shared/activity-log.js), renewed each time the worker wakes, after 100 lines and after 15 minutes.
 *
 * Kept in chrome.storage.local (no personal data): { on, z, chains: [{ z, kaynak, at }] }
 *   on      true / false / null (not asked yet: the agreement asks)
 *   z       the chain written now
 *   chains  every chain of this profile: 'bu' (written here) or 'yedek' (taken from a backup)
 *
 * Factory (testable in Node with an in-memory store): createActivityWriter({ lib, store, secure,
 * storage, version, now, onChange }).
 */
(function initKatipActivityWriter(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const STATE_KEY = 'katip_etkinlik_v1';
  const PAGE = 2000;
  const MAX_SEGMENTS = 1000; // of a chain taken from a backup (one begins with each forgotten password)

  // iterations: the PBKDF2 iterations of new wraps (the default; the tests use fewer)
  function createActivityWriter({ lib, store, secure, storage, version = () => '', now = () => Date.now(), onChange = () => {}, iterations = 0 }) {
    const wrap = (seed, password) => lib.wrapSeed(seed, password, iterations ? { iterations } : {});
    const { toBase64, fromBase64 } = lib;
    // The end of the chain written now, in memory (read again when the worker wakes)
    let mem = null;
    let queue = Promise.resolve();

    function serial(fn) {
      const job = queue.then(fn);
      queue = job.catch(() => {});
      return job;
    }

    function cleanState(raw) {
      const s = raw && typeof raw === 'object' ? raw : {};
      const chains = Array.isArray(s.chains)
        ? s.chains.filter((c) => c && typeof c.z === 'string' && c.z).map((c) => ({ z: c.z, kaynak: c.kaynak === 'yedek' ? 'yedek' : 'bu', at: Number(c.at) || 0 }))
        : [];
      return { on: s.on === true ? true : s.on === false ? false : null, z: typeof s.z === 'string' ? s.z : '', chains };
    }

    async function readState() {
      const got = await storage.get(STATE_KEY);
      return cleanState(got && got[STATE_KEY]);
    }

    function saveState(st) {
      return storage.set({ [STATE_KEY]: cleanState(st) });
    }

    async function keyringOf(z) {
      return lib.cleanKeyring(await store.activityKeyringGet(z), z);
    }

    const currentKs = (keyring) => Math.max(0, ...Object.keys(keyring.kesimler).map(Number));

    /** The seed sealed with the device key, only when it is the one of the segment's public key (or cannot be tried here). */
    async function ownSeed(seg) {
      const seed = await deviceSeed(seg);
      if (!seed || !(await lib.supported()) || await lib.seedMatches(seed, seg)) return seed;
      seed.fill(0);
      return null;
    }

    /** The seed a password opens, only when it is the one of the segment's public key. */
    async function seedByPassword(seg, password) {
      for (const w of seg.sarmalar) {
        const seed = await lib.unwrapSeed(w, password);
        if (seed && await lib.seedMatches(seed, seg)) return seed;
      }
      return null;
    }

    /** The end of chain z: next n, last hash, current segment and its public key. */
    async function loadTail(z) {
      const keyring = await keyringOf(z);
      const last = await store.activityLast(z);
      // The segment written to is the one the chain itself says, not the highest number of the keyring
      const ks = last ? last.ks : currentKs(keyring);
      return {
        z,
        n: last ? last.n + 1 : 0,
        p: last ? last.h : lib.ZERO,
        ks,
        pk: ks && keyring.kesimler[String(ks)] ? keyring.kesimler[String(ks)].pk || '' : '',
        key: null,
        e: -1,
        lines: 0,
        at: 0
      };
    }

    /** Where the seed of a new segment is kept: wrapped with the password, or sealed with the device key. */
    async function keepSeed(seed, password) {
      if (password) return { sarmalar: [await wrap(seed, password)] };
      return { sarmalar: [], cihaz: await secure.seal({ tohum: toBase64(seed) }) };
    }

    /** A new segment at the end of chain z (the first one makes the chain). */
    async function addSegment(z, neden, password) {
      const tail = z ? await loadTail(z) : { n: 0, p: lib.ZERO, ks: 0 };
      const chainId = z || lib.newId();
      const keyring = z ? await keyringOf(z) : lib.cleanKeyring({ z: chainId }, chainId);
      const ks = tail.ks + 1;
      const seg = await lib.newSegment({ z: chainId, n: tail.n, ks, p: tail.p, neden, at: new Date(now()).toISOString() });
      keyring.kesimler[String(ks)] = { pk: seg.record.pk, at: seg.record.at, neden: seg.record.neden, ...(await keepSeed(seg.seed, password)) };
      seg.seed.fill(0);
      await store.activityAdd([seg.record], keyring);
      mem = null;
      return { z: chainId, ks, at: seg.record.at };
    }

    /** The chain written now; made when there is none. */
    async function ensureChain(password) {
      let st = await readState();
      if (st.z) {
        if (await store.activityLast(st.z)) return st;
        // Its records are gone (a deletion cut off halfway): nothing can be added to it, a new one is begun
        st = { ...st, z: '', chains: st.chains.filter((c) => c.z !== st.z) };
        mem = null;
      }
      const made = await addSegment('', lib.REASONS.START, password);
      const next = { ...st, z: made.z, chains: [...st.chains, { z: made.z, kaynak: 'bu', at: now() }] };
      await saveState(next);
      return next;
    }

    async function appendNow(entry, { force = false } = {}) {
      const st = await readState();
      if (!st.z || (st.on !== true && !force)) return { ok: false, off: true };
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          if (!mem || mem.z !== st.z) mem = await loadTail(st.z);
          const recs = [];
          let { n, p } = mem;
          let fresh = null;
          if (!mem.key || mem.lines >= lib.EPOCH_MAX_LINES || now() - mem.at > lib.EPOCH_MAX_MS) {
            fresh = await lib.newEpoch({ z: st.z, n, ks: mem.ks, e: n, p, publicKey: mem.pk });
            recs.push(fresh.record);
            p = fresh.record.h;
            n += 1;
          }
          const e = fresh ? fresh.record.e : mem.e;
          const line = await lib.lineRecord({ z: st.z, n, ks: mem.ks, e, p, key: fresh ? fresh.key : mem.key, entry: { ...entry, v: version() } });
          recs.push(line);
          await store.activityAdd(recs);
          if (fresh) Object.assign(mem, { key: fresh.key, e, lines: 0, at: now() });
          mem.n = line.n + 1;
          mem.p = line.h;
          mem.lines += 1;
          onChange();
          return { ok: true, n: line.n };
        } catch (err) {
          // The end read in memory was not the real one (another writer, a cleared store): read it again once
          mem = null;
          if (attempt) return { ok: false, error: (err && err.message) || 'Etkinlik kaydına yazılamadı.' };
        }
      }
      return { ok: false };
    }

    /** Adds a line (when the log is on); lines are written one after another, in the order given. */
    function append(entry, opts) {
      return serial(async () => {
        if (!(await lib.supported())) return { ok: false, unsupported: true };
        return appendNow(entry, opts);
      });
    }

    /** Turns the log on or off; on makes the chain if there is none. */
    function setOn(on, { password = '', entry = null } = {}) {
      return serial(async () => {
        if (on && !(await lib.supported())) return { ok: false, unsupported: true, error: lib.TEXTS.UNSUPPORTED };
        let st = await readState();
        if (on) {
          st = await ensureChain(password);
          await saveState({ ...st, on: true });
          const wrote = entry ? await appendNow(entry) : { ok: true };
          if (!wrote.ok) {
            await saveState({ ...st, on: false });
            return { ok: false, error: wrote.error || 'Etkinlik kaydına yazılamadı.' };
          }
        } else {
          if (st.on === true && entry) await appendNow(entry);
          await saveState({ ...st, on: false });
        }
        onChange();
        return { ok: true };
      });
    }

    /** Remembers that the question was answered "off" before any chain was made. */
    function setAnswer(on) {
      return on ? setOn(true) : serial(async () => saveState({ ...(await readState()), on: false }));
    }

    /* ---------------------------------------------------------------- the password */

    /** Every keyring of this profile, with the chain's id. */
    async function allKeyrings() {
      const st = await readState();
      const out = [];
      for (const c of st.chains) out.push({ z: c.z, keyring: await keyringOf(c.z) });
      return out;
    }

    async function deviceSeed(seg) {
      if (!seg.cihaz) return null;
      try {
        const opened = await secure.open(seg.cihaz);
        return opened && typeof opened.tohum === 'string' ? fromBase64(opened.tohum) : null;
      } catch {
        return null;
      }
    }

    /**
     * The password was just set or typed and checked: the seeds sealed with the device key (no password
     * yet, or taken from a backup) are wrapped with it, and their device seal goes.
     */
    function adoptPassword(password) {
      return serial(async () => {
        let count = 0;
        for (const { z, keyring } of await allKeyrings()) {
          let changed = false;
          for (const seg of Object.values(keyring.kesimler)) {
            const seed = await ownSeed(seg);
            if (!seed) continue;
            seg.sarmalar = [await wrap(seed, password)];
            delete seg.cihaz;
            seed.fill(0);
            changed = true;
            count += 1;
          }
          if (changed) await store.activityKeyringPut(z, keyring);
        }
        if (count) onChange();
        return { ok: true, wrapped: count };
      });
    }

    /** A new password: every segment the old one opens is wrapped with the new one (old wraps go). */
    function changePassword(oldPassword, newPassword) {
      return serial(async () => {
        let count = 0;
        for (const { z, keyring } of await allKeyrings()) {
          let changed = false;
          for (const seg of Object.values(keyring.kesimler)) {
            const seed = (await ownSeed(seg)) || (await seedByPassword(seg, oldPassword));
            if (!seed) continue;
            seg.sarmalar = [await wrap(seed, newPassword)];
            delete seg.cihaz;
            seed.fill(0);
            changed = true;
            count += 1;
          }
          if (changed) await store.activityKeyringPut(z, keyring);
        }
        onChange();
        return { ok: true, rewrapped: count };
      });
    }

    /** The password was forgotten: the chain goes on with a new segment wrapped with the new one. */
    function forgotPassword(newPassword, entry = null) {
      return serial(async () => {
        const st = await readState();
        if (!st.z || !(await lib.supported())) return { ok: true, segment: null };
        const made = await addSegment(st.z, lib.REASONS.FORGOT, newPassword);
        if (entry) await appendNow(entry, { force: true });
        onChange();
        return { ok: true, segment: made };
      });
    }

    /** Which segments the old passwords open (and the current one does not): [{ z, ks, at, neden }]. */
    async function segmentsOpenedBy(oldPasswords, currentPassword) {
      const out = [];
      for (const { z, keyring } of await allKeyrings()) {
        for (const [ks, seg] of Object.entries(keyring.kesimler)) {
          let now = false;
          for (const w of seg.sarmalar) if (await lib.unwrapSeed(w, currentPassword)) { now = true; break; }
          if (now) continue;
          let seed = null;
          for (const pw of oldPasswords) {
            seed = await seedByPassword(seg, pw);
            if (seed) break;
          }
          if (seed) out.push({ z, ks: Number(ks), at: seg.at || '', neden: seg.neden || '', seed });
        }
      }
      return out;
    }

    /**
     * The segments the old passwords open are wrapped with the current password; their old wraps go
     * (after the user's one confirmation). Returns the segments moved.
     */
    function moveToCurrent(oldPasswords, currentPassword) {
      return serial(async () => {
        const found = await segmentsOpenedBy(oldPasswords, currentPassword);
        const byChain = new Map();
        for (const f of found) {
          if (!byChain.has(f.z)) byChain.set(f.z, []);
          byChain.get(f.z).push(f);
        }
        for (const [z, list] of byChain) {
          const keyring = await keyringOf(z);
          for (const f of list) {
            keyring.kesimler[String(f.ks)].sarmalar = [await wrap(f.seed, currentPassword)];
            f.seed.fill(0);
          }
          await store.activityKeyringPut(z, keyring);
        }
        onChange();
        return { ok: true, moved: found.map(({ z, ks, at, neden }) => ({ z, ks, at, neden })) };
      });
    }

    /* ---------------------------------------------------------------- reading and checking */

    /** What the pages show: the chains, their segments and counts (no key, no line). */
    async function info() {
      const st = await readState();
      const supported = await lib.supported();
      const chains = [];
      for (const c of st.chains) {
        const keyring = await keyringOf(c.z);
        const last = await store.activityLast(c.z);
        chains.push({
          z: c.z,
          kaynak: c.kaynak,
          at: c.at,
          current: c.z === st.z,
          count: last ? last.n + 1 : 0,
          last: last ? last.h : '',
          segments: Object.entries(keyring.kesimler).map(([ks, seg]) => ({
            ks: Number(ks),
            at: seg.at || '',
            neden: seg.neden || '',
            wrapped: seg.sarmalar.length > 0,
            device: Boolean(seg.cihaz)
          })).sort((a, b) => a.ks - b.ks)
        });
      }
      return { supported, on: st.on, z: st.z, chains };
    }

    /** Records of chain z for the reading page (encrypted, as stored). */
    function records(z, from = 0, limit = PAGE) {
      return store.activityRange(z, from, Math.min(Math.max(1, limit), 5000));
    }

    /** The keyring of chain z as the reading page may have it: no device seal, no bare seed. */
    async function keyring(z) {
      return lib.portableKeyring(await keyringOf(z));
    }

    /** Every chain checked, in parts: [{ z, ok, count, brokenAt, reason, last }]. */
    async function verifyAll() {
      const st = await readState();
      const out = [];
      for (const c of st.chains) {
        const v = lib.createVerifier();
        for (let from = 0; ; from += PAGE) {
          const part = await store.activityRange(c.z, from, PAGE);
          await v.push(part);
          if (part.length < PAGE || v.result().brokenAt >= 0) break;
        }
        const r = v.result();
        out.push({ z: c.z, current: c.z === st.z, ok: r.ok, count: r.count, brokenAt: r.brokenAt, reason: r.reason, last: r.last });
      }
      return out;
    }

    /* ---------------------------------------------------------------- backup and reset */

    /**
     * The log as it goes into a backup: [{ z, kaynak, records, keyring }]. A segment with no password
     * wrap yet carries its bare seed (the backup itself is encrypted; the user is told).
     */
    // (among the writes, so that no segment is added between the reading of the keys and of the records)
    const exportChains = () => serial(async () => {
      const st = await readState();
      const out = [];
      for (const c of st.chains) {
        const k = await keyringOf(c.z);
        for (const seg of Object.values(k.kesimler)) {
          if (seg.cihaz) {
            const seed = await deviceSeed(seg);
            if (seed) seg.tohum = toBase64(seed);
            delete seg.cihaz;
          }
        }
        const recs = [];
        for (let from = 0; ; from += PAGE) {
          const part = await store.activityRange(c.z, from, PAGE);
          recs.push(...part);
          if (part.length < PAGE) break;
        }
        out.push({ z: c.z, kaynak: c.kaynak, records: recs, keyring: k });
      }
      return out;
    });

    /**
     * Whether a segment of this profile goes into a backup with its bare seed (the backup warns): also one that has
     * a password wrap from another computer beside the seed kept here.
     */
    async function hasUnwrapped() {
      for (const { keyring: k } of await allKeyrings()) {
        if (Object.values(k.kesimler).some((s) => s.cihaz)) return true;
      }
      return false;
    }

    /**
     * Chains of a backup: never deleted, replaced or merged into the chain written now. A chain
     * this profile does not have is added whole, as taken from a backup; one it has gets the records
     * it lacks when the shared part's hashes agree, else it is added as a copy of its own.
     *
     * A backup may have been made by someone else, so its keyring is believed only as far as the chain
     * bears it out: a segment is taken when the chain's own record names it with the same public key, a
     * bare seed when it is the one of that key and the segment has no password wrap here (it is sealed
     * with the device key until the password is typed, like a new segment's), a device seal never.
     */
    async function takenKeyring(raw, z, sorted) {
      const named = new Map(sorted.filter((r) => r.r === 'kesim').map((r) => [String(r.ks), r]));
      const incoming = lib.cleanKeyring(raw, z);
      const canTry = await lib.supported();
      for (const [ks, seg] of Object.entries(incoming.kesimler)) {
        const rec = named.get(ks);
        if (!rec || seg.pk !== rec.pk) {
          delete incoming.kesimler[ks];
          continue;
        }
        Object.assign(seg, { at: rec.at, neden: rec.neden });
        delete seg.cihaz;
        // A wrap made to be slow would hold up every change of the password
        seg.sarmalar = seg.sarmalar.filter((w) => w.it <= lib.ITERATIONS);
        if (seg.tohum) {
          let seed = null;
          try {
            seed = fromBase64(seg.tohum);
          } catch {
            seed = null;
          }
          if (seed && (!canTry || await lib.seedMatches(seed, rec))) seg.cihaz = await secure.seal({ tohum: seg.tohum });
          delete seg.tohum;
        }
      }
      return incoming;
    }

    function importChains(chains) {
      return serial(async () => {
        const st = await readState();
        const result = { added: 0, extended: 0, forked: 0, records: 0, broken: 0 };
        for (const c of Array.isArray(chains) ? chains : []) {
          if (!c || !lib.isChainId(c.z) || !Array.isArray(c.records) || !c.records.length) continue;
          if (!c.records.every((r) => r && typeof r === 'object') || c.records.filter((r) => r.r === 'kesim').length > MAX_SEGMENTS) {
            result.broken += 1;
            continue;
          }
          const sorted = c.records.slice().sort((a, b) => a.n - b.n);
          const check = await lib.verify(sorted);
          // A chain whose records name another chain is not this one: not taken (a copy kept apart, “<z>~…”,
          // keeps the name of the chain it was copied from in its records)
          const recordsZ = c.z.split('~')[0];
          if (!check.ok || sorted[0].z !== recordsZ) {
            result.broken += 1;
            continue;
          }
          const incoming = await takenKeyring(c.keyring, c.z, sorted);
          // Records of a chain that is not in the list: a restore cut off before the list was written. They
          // are gone on with, as those of a chain here are.
          const listed = st.chains.some((x) => x.z === c.z);
          const known = listed || Boolean(await store.activityLast(c.z));
          let target = c.z;
          let from = 0;
          let same = false;
          if (known) {
            const last = await store.activityLast(c.z);
            const have = last ? last.n + 1 : 0;
            const at = Math.min(have, sorted.length) - 1;
            const mine = at >= 0 ? (await store.activityRange(c.z, at, 1))[0] : null;
            const agrees = at < 0 || Boolean(mine && mine.h === sorted[at].h);
            if (agrees && have >= sorted.length) {
              same = true;
            } else if (agrees && c.z !== st.z) {
              from = have;
              result.extended += 1;
            } else {
              // Not the same history (or the chain written now, which goes on here): a copy of its own
              target = `${recordsZ}~${lib.newId().slice(0, 8)}`;
              result.forked += 1;
            }
          } else {
            result.added += 1;
          }
          const recs = same ? [] : target === c.z ? sorted.slice(from) : sorted;
          const ownKeyring = target === c.z && known ? await keyringOf(c.z) : lib.cleanKeyring({ z: target }, target);
          for (const [ks, seg] of Object.entries(incoming.kesimler)) {
            const mine = ownKeyring.kesimler[ks];
            if (!mine) ownKeyring.kesimler[ks] = seg;
            else {
              const seen = new Set(mine.sarmalar.map((w) => w.w));
              mine.sarmalar.push(...seg.sarmalar.filter((w) => !seen.has(w.w)));
              mine.sarmalar = mine.sarmalar.slice(0, lib.MAX_WRAPS);
              if (!mine.sarmalar.length && !mine.cihaz && seg.cihaz) mine.cihaz = seg.cihaz;
            }
          }
          // A copy keeps the records as they are (their z inside the hash): stored under its own key
          if (target !== recordsZ) await store.activityAddAs(target, recs, { ...ownKeyring, z: target });
          else if (recs.length) await store.activityAdd(recs, ownKeyring);
          else await store.activityKeyringPut(c.z, ownKeyring);
          result.records += recs.length;
          if (!listed || target !== c.z) st.chains.push({ z: target, kaynak: 'yedek', at: now() });
          await saveState(st); // after each: what was added is listed also when the next one fails
        }
        onChange();
        return { ok: true, ...result };
      });
    }

    /** "Tüm verileri sıfırla" with the log's box ticked: every record, keyring and the state go. */
    function clear() {
      return serial(async () => {
        await store.activityClear();
        await storage.remove(STATE_KEY);
        mem = null;
        return { ok: true };
      });
    }

    /** The worker woke or the store changed under it: the end is read again before the next line. */
    function forget() {
      mem = null;
    }

    return {
      STATE_KEY,
      readState,
      append,
      setOn,
      setAnswer,
      adoptPassword,
      changePassword,
      forgotPassword,
      segmentsOpenedBy: (o, c) => serial(async () => (await segmentsOpenedBy(o, c)).map(({ z, ks, at, neden, seed }) => { seed.fill(0); return { z, ks, at, neden }; })),
      moveToCurrent,
      info,
      records,
      keyring,
      verifyAll,
      exportChains,
      hasUnwrapped,
      importChains,
      clear,
      forget
    };
  }

  const exported = { STATE_KEY, createActivityWriter };
  ns.activityWriter = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
