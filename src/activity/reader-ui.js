/**
 * The reading of the activity log, shared by the extension's reading page (src/activity/) and the
 * offline reader written next to the log in a chosen folder (katip-etkinlik-okuyucu.html, which holds
 * this file and shared/activity-log.js inside it). Everything is opened here, in the page: the
 * password and the opened keys stay in this page's memory and go when it is closed.
 *
 * source: {
 *   chains()            → [{ z, kaynak, current, count, segments: [{ ks, at, neden }] }]
 *   records(z)          → every record of chain z, in order
 *   keyring(z)          → its keyring (password wraps only)
 *   unlock(password)    → { ok, error } (the extension checks the Kâtip password; the reader only tries)
 *   move?(old, current) → old segments wrapped with the current password (extension only)
 *   saveCsv(name, text) → saves the plain text the user asked for
 *   note?               → a line under the title
 *   keylessNote?        → why a segment's key may be missing where this source reads (after “no password opens it”)
 * }
 */
(function initKatipReaderUi(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const PAGE = 500;

  function el(tag, attrs = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'text') e.textContent = v;
      else if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
    return e;
  }

  function when(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function createReaderUi(host, source) {
    const lib = ns.activityLog;
    const state = { chains: [], z: '', passwords: [], opened: new Map(), page: 0, filtered: [] };

    const status = el('p', { class: 'ar-status', role: 'status' });
    const pwInput = el('input', { type: 'password', id: 'arPassword', autocomplete: 'current-password' });
    const openBtn = el('button', { class: 'btn btn-primary', type: 'submit', text: 'Aç' });
    const pwForm = el('form', { class: 'ar-unlock' },
      el('label', { for: 'arPassword', class: 'field-label', text: 'Kâtip parolası' }),
      el('div', { class: 'ar-row' }, pwInput, openBtn));
    const body = el('div', { class: 'ar-body', hidden: true });
    host.textContent = '';
    if (source.note) host.append(el('p', { class: 'field-hint', text: source.note }));
    host.append(pwForm, status, body);

    function say(text, tone = 'info') {
      status.textContent = text || '';
      status.dataset.tone = tone;
      status.hidden = !text;
    }

    /** Opens every chain with the passwords known (current first, then the old ones typed). */
    async function openAll() {
      state.chains = await source.chains();
      state.opened.clear();
      for (const c of state.chains) {
        const records = await source.records(c.z);
        const check = await lib.verify(records);
        const keyring = await source.keyring(c.z);
        const { seeds, by } = await lib.openSegments(records, keyring, state.passwords);
        const read = await lib.readLines(records, seeds);
        for (const s of Object.values(seeds)) s.fill(0);
        state.opened.set(c.z, { chain: c, records, check, by, keyring: lib.cleanKeyring(keyring, c.z), ...read });
      }
      if (!state.z || !state.opened.has(state.z)) state.z = (state.chains.find((c) => c.current) || state.chains[0] || {}).z || '';
    }

    pwForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const password = pwInput.value;
      if (!password) return;
      openBtn.disabled = true;
      say('Kayıt açılıyor…');
      try {
        const r = await source.unlock(password);
        if (!r || !r.ok) {
          say((r && r.error) || 'Parola yanlış.', 'error');
          return;
        }
        state.passwords = [password];
        pwInput.value = '';
        await openAll();
        pwForm.hidden = true;
        say('');
        render();
      } catch (err) {
        say(`Kayıt açılamadı: ${(err && err.message) || err}`, 'error');
      } finally {
        openBtn.disabled = false;
      }
    });

    /* ---------------------------------------------------------------- the opened log */

    const f = { from: '', to: '', kind: '', who: '', errors: false, text: '' };

    function render() {
      body.hidden = false;
      body.textContent = '';
      const cur = state.opened.get(state.z);
      if (!cur) {
        body.append(el('p', { text: 'Bu profilde henüz etkinlik kaydı yok.' }));
        return;
      }
      if (state.chains.length > 1) {
        const sel = el('select', { id: 'arChain', class: 'control', onchange: () => { state.z = sel.value; state.page = 0; render(); } },
          state.chains.map((c) => el('option', { value: c.z, selected: c.z === state.z, text: `${c.current ? 'Şimdiki kayıt' : c.kaynak === 'yedek' ? 'Yedekten gelen kayıt' : 'Önceki kayıt'} (${c.count} kayıt${c.segments[0] ? `, ${when(c.segments[0].at)}` : ''})` })));
        body.append(el('label', { class: 'ar-chain' }, el('span', { class: 'field-label', text: 'Zincir' }), sel));
      }
      const ch = cur.check;
      body.append(el('p', {
        class: 'notice ar-check',
        'data-tone': ch.ok ? 'ok' : 'error',
        text: ch.ok
          ? `Zincir sağlam: ${ch.count.toLocaleString('tr-TR')} kaydın özetleri tutuyor (${ch.segments.length} kesim).`
          : `Zincir ${ch.brokenAt}. kayıtta kırık (${ch.reason}). Kayıt değiştirilmiş ya da bozulmuş olabilir; o kayıttan sonraki satırların doğruluğu kanıtlanamaz.`
      }));
      if (cur.unreadable) body.append(el('p', { class: 'notice', 'data-tone': 'warn', text: `${cur.unreadable} satır çözülemedi (bozuk ya da değiştirilmiş).` }));
      renderLocked(cur);
      renderMove();
      renderFilters(cur);
      renderTable();
    }

    function renderLocked(cur) {
      const locked = cur.locked;
      if (!locked.length) return;
      const all = cur.check.segments.filter((s) => locked.includes(s.ks));
      // A segment no password was ever wrapped for here (its key is not in the keyring): no password opens it
      const wrapped = (s) => ((cur.keyring.kesimler[String(s.ks)] || {}).sarmalar || []).length > 0;
      const keyless = all.filter((s) => !wrapped(s));
      const segs = all.filter(wrapped);
      const lineOf = (s) => el('li', { text: `${s.ks}. kesim: ${when(s.at)} tarihinde açıldı${s.neden === lib.REASONS.FORGOT ? ' (parola unutulduğunda)' : ''}` });
      const box = el('section', { class: 'ar-locked panel' });
      box.append(el('div', { class: 'panel-head' }, el('h2', { text: 'Kilitli kesimler' })));
      const inner = el('div', { class: 'panel-body' });
      if (keyless.length) {
        inner.append(el('p', { class: 'ar-keyless', text: `Bu kesimlerin okuma anahtarı burada yok; hiçbir parola açmaz. ${source.keylessNote || 'Anahtar bu profilde saklanmamış ya da yedekle birlikte gelmemiş.'}` }));
        inner.append(el('ul', { class: 'adv-list ar-keyless-list' }, keyless.map(lineOf)));
      }
      // (A chain broken before its segments could be told has none to list: the words below stay.)
      if (!segs.length && keyless.length) {
        box.append(inner);
        body.append(box);
        return;
      }
      inner.append(el('p', { text: 'Bu kesimler şimdiki parolayla açılmıyor (parola unutulduğunda açılan kesimden öncekiler ya da yedekten gelenler). Hatırlanan eski parolalar aşağıya yazılırsa açılır; açılan kesimler yalnızca bu sayfa açıkken okunur.' }));
      inner.append(el('ul', { class: 'adv-list' }, segs.map(lineOf)));
      const fields = el('div', { class: 'ar-olds' });
      const addField = () => fields.append(el('input', { type: 'password', class: 'ar-old', autocomplete: 'off', 'aria-label': 'Eski parola' }));
      addField();
      inner.append(fields);
      const tryBtn = el('button', { class: 'btn btn-secondary', type: 'button', text: 'Eski parolalarla aç', onclick: async () => {
        const olds = Array.from(fields.querySelectorAll('input')).map((i) => i.value).filter(Boolean);
        if (!olds.length) return;
        tryBtn.disabled = true;
        state.passwords = [state.passwords[0], ...olds];
        await openAll();
        tryBtn.disabled = false;
        const still = state.opened.get(state.z).locked.length;
        render();
        say(still ? `${still} kesim hâlâ kilitli.` : 'Bütün kesimler açıldı.', still ? 'warn' : 'ok');
      } });
      inner.append(el('div', { class: 'btn-row' }, el('button', { class: 'btn btn-quiet', type: 'button', text: 'Bir parola alanı daha', onclick: addField }), tryBtn));
      box.append(inner);
      body.append(box);
    }

    /** Segments opened with old passwords may be moved to the current password (one confirmation). */
    function renderMove() {
      if (typeof source.move !== 'function' || state.passwords.length < 2) return;
      const moved = [];
      for (const o of state.opened.values()) {
        for (const [ks, how] of Object.entries(o.by)) if (typeof how === 'number' && how > 0) moved.push({ z: o.chain.z, ks: Number(ks), at: (o.check.segments.find((s) => s.ks === Number(ks)) || {}).at });
      }
      if (!moved.length) return;
      const btn = el('button', { class: 'btn btn-primary', type: 'button', text: 'Açılanları şimdiki parolaya geçir…', onclick: () => {
        const list = moved.map((m) => `${m.ks}. kesim (${when(m.at)})`).join(', ');
        const ok = root.confirm(`Şu kesimler şimdiki Kâtip parolasına geçirilecek: ${list}.\n\nBundan sonra yalnızca şimdiki parolayla açılır; eski parolalar artık açmaz.`);
        // The current password was typed to open the log (the background checks it again)
        if (ok) move();
      } });
      body.append(el('div', { class: 'btn-row ar-move' }, btn));
    }

    async function move() {
      const r = await source.move(state.passwords.slice(1), state.passwords[0]);
      if (!r || !r.ok) return say((r && r.error) || 'Kesimler geçirilemedi.', 'error');
      state.passwords = [state.passwords[0]];
      await openAll();
      render();
      say(`${(r.moved || []).length} kesim şimdiki parolaya geçirildi.`, 'ok');
    }

    function renderFilters(cur) {
      const kinds = Array.from(new Set(cur.lines.map((l) => l.k))).sort();
      const input = (attrs) => el('input', { class: 'control', ...attrs });
      const from = input({ type: 'date', value: f.from, 'aria-label': 'Başlangıç günü' });
      const to = input({ type: 'date', value: f.to, 'aria-label': 'Bitiş günü' });
      const kind = el('select', { class: 'control', 'aria-label': 'Tür' }, el('option', { value: '', text: 'Bütün türler' }), kinds.map((k) => el('option', { value: k, selected: f.kind === k, text: lib.KINDS[k] || k })));
      const who = el('select', { class: 'control', 'aria-label': 'Kim' }, el('option', { value: '', text: 'Herkes' }), Object.entries(lib.WHO_TEXT).map(([k, v]) => el('option', { value: k, selected: f.who === k, text: v })));
      const errors = el('input', { type: 'checkbox', checked: f.errors });
      const text = input({ type: 'search', value: f.text, placeholder: 'Ara', 'aria-label': 'Ara' });
      const apply = () => {
        // The days are the computer's: from the start of the first to the end of the last
        Object.assign(f, { from: from.value, to: to.value, kind: kind.value, who: who.value, errors: errors.checked, text: text.value });
        state.page = 0;
        renderTable();
      };
      for (const c of [from, to, kind, who, errors]) c.addEventListener('change', apply);
      text.addEventListener('input', apply);
      const csv = el('button', { class: 'btn btn-secondary', type: 'button', text: 'Açık metin olarak kaydet (CSV)…', onclick: () => {
        const ok = root.confirm(`Ekranda süzülen ${state.filtered.length} satır şifresiz bir CSV dosyasına yazılacak. Dosya dava başlıkları gibi kişisel bilgiler içerir ve parolayla korunmaz; güvenli bir yerde saklanmalıdır.\n\nKaydedilsin mi?`);
        if (!ok) return;
        const d = new Date();
        const p = (x) => String(x).padStart(2, '0');
        source.saveCsv(`katip-etkinlik-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}.csv`, lib.toCsv(state.filtered));
      } });
      body.append(el('div', { class: 'ar-filters' },
        el('label', {}, el('span', { class: 'field-label', text: 'Başlangıç' }), from),
        el('label', {}, el('span', { class: 'field-label', text: 'Bitiş' }), to),
        el('label', {}, el('span', { class: 'field-label', text: 'Tür' }), kind),
        el('label', {}, el('span', { class: 'field-label', text: 'Kim' }), who),
        el('label', { class: 'check' }, errors, el('span', { text: 'Yalnızca hatalar' })),
        el('label', { class: 'ar-search' }, el('span', { class: 'field-label', text: 'Ara' }), text),
        csv));
      body.append(el('div', { id: 'arTable' }));
    }

    function dayBound(v, end) {
      if (!v) return '';
      const [y, m, d] = v.split('-').map(Number);
      return new Date(y, m - 1, d + (end ? 1 : 0)).toISOString();
    }

    function renderTable() {
      const cur = state.opened.get(state.z);
      const wrap = body.querySelector('#arTable');
      if (!cur || !wrap) return;
      state.filtered = lib.filterLines(cur.lines, { ...f, from: dayBound(f.from, false), to: dayBound(f.to, true) }).slice().reverse();
      wrap.textContent = '';
      const total = state.filtered.length;
      const pages = Math.max(1, Math.ceil(total / PAGE));
      state.page = Math.min(state.page, pages - 1);
      const part = state.filtered.slice(state.page * PAGE, state.page * PAGE + PAGE);
      wrap.append(el('p', { class: 'field-hint', text: `${total.toLocaleString('tr-TR')} satır (en yenisi üstte). Zamanlar bu bilgisayarın saatiyle gösterilir; kayıtta UTC olarak durur.` }));
      const table = el('table', { class: 'data-table ar-table' },
        el('thead', {}, el('tr', {}, ['Zaman', 'Kim', 'Tür', 'Olay', 'Dava', 'Ayrıntı', 'Sonuç'].map((h) => el('th', { scope: 'col', text: h })))),
        el('tbody', {}, part.map((l) => el('tr', { 'data-result': l.s || '' },
          el('td', { class: 'ar-time', title: l.t, text: lib.timeText(l.t) }),
          el('td', { text: lib.WHO_TEXT[l.y] || l.y || '' }),
          el('td', { text: lib.KINDS[l.k] || l.k || '' }),
          el('td', { text: l.m || l.o || '' }),
          el('td', { class: 'ar-case', text: l.dava || '' }),
          el('td', { class: 'ar-detail', text: [l.yer, lib.detailText(l.a), l.kod].filter(Boolean).join(' · ') }),
          el('td', { text: lib.RESULT_TEXT[l.s] || '' })))));
      wrap.append(el('div', { class: 'ar-scroll' }, table));
      if (pages > 1) {
        wrap.append(el('div', { class: 'btn-row ar-pages' },
          el('button', { class: 'btn btn-quiet', type: 'button', text: 'Daha yeni', disabled: state.page === 0, onclick: () => { state.page -= 1; renderTable(); } }),
          el('span', { text: `${state.page + 1} / ${pages}` }),
          el('button', { class: 'btn btn-quiet', type: 'button', text: 'Daha eski', disabled: state.page >= pages - 1, onclick: () => { state.page += 1; renderTable(); } })));
      }
    }

    return { say };
  }

  ns.readerUi = { createReaderUi };
})(typeof globalThis !== 'undefined' ? globalThis : self);
