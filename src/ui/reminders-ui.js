/**
 * The reminders of the extension's pages: asking the service worker (the only one that reads
 * and writes them, shared/reminders.js), a reminder as shown in a list, the answers when its time has
 * come (Yapıldı, Ertele, Bu seferlik atla, Tamamen durdur), the editor (Standard and Advanced repeat,
 * the rule in a sentence and the next five times), the question before one is deleted, and the two
 * questions of the first use (desktop notifications; the separate log file).
 *
 * Used by the Hatırlatıcılar page, the Açık dava page, the Notlar page (a note's “Hatırlatıcı ekle”),
 * the popup's card and the small window. Nothing typed is lost without a question.
 */
(function initRemindersUi(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const MSG = ns.MSG || {};
  const lib = ns.reminders;
  const PREFS_KEY = (ns.STORAGE_KEYS && ns.STORAGE_KEYS.REMINDER_PREFS) || 'katip_hatirlatici_tercihleri_v1';

  async function send(type, payload = {}) {
    const resp = await chrome.runtime.sendMessage({ type, ...payload }).catch((err) => ({ ok: false, error: err && err.message }));
    if (!resp || !resp.ok) {
      const err = new Error((resp && resp.error) || 'Hatırlatıcılar okunamadı; eklenti yeniden yüklenmiş olabilir.');
      if (resp && resp.code) err.code = resp.code;
      if (resp && resp.next) err.next = resp.next;
      throw err;
    }
    return resp;
  }

  const api = {
    list: () => send(MSG.REMINDERS_LIST),
    due: () => send(MSG.REMINDERS_LIST, { due: true }),
    counts: () => send(MSG.REMINDERS_COUNT),
    save: (reminder) => send(MSG.REMINDER_SAVE, { reminder }).then((r) => r.reminder),
    act: (id, act, opts = {}) => send(MSG.REMINDER_ACT, { id, act, ...opts }).then((r) => r.reminder),
    remove: (id) => send(MSG.REMINDER_DELETE, { id }),
    log: (before, limit = 200) => send(MSG.REMINDERS_LOG, { before, limit }),
    writeLogFile: () => send(MSG.REMINDER_LOG_FILE),
    clearLog: () => send(MSG.REMINDERS_LOG_CLEAR)
  };

  async function readPrefs() {
    const got = await chrome.storage.local.get(PREFS_KEY).catch(() => ({}));
    return lib.cleanPrefs(got && got[PREFS_KEY]);
  }

  // One after another: of two settings changed in quick succession, the second must not put back
  // what it read before the first was saved
  let saving = Promise.resolve();
  function savePrefs(change) {
    const job = saving.then(async () => {
      const prefs = lib.cleanPrefs({ ...(await readPrefs()), ...change });
      await chrome.storage.local.set({ [PREFS_KEY]: prefs });
      return prefs;
    });
    saving = job.catch(() => {});
    return job;
  }

  /** Calls fn when a reminder changed anywhere (another page, the alarm, a notification's button). */
  function onChange(fn) {
    let timer = null;
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || msg.type !== MSG.REMINDERS_CHANGED) return false;
      clearTimeout(timer);
      timer = setTimeout(fn, 150);
      return false;
    });
  }

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  /**
   * “19 Aralık 09:00” (“5 Ocak 2027 09:00” in another year): a short time for the summary strip. A day
   * and a month in figures alone (“19.12”, “19/12”) is not how a date is written in Turkish.
   */
  function shortTime(ms) {
    if (!ms) return '';
    try {
      const d = new Date(ms);
      return `${dayMonthText(d)} ${d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}`;
    } catch {
      return '';
    }
  }

  /** “19 Aralık”; the year is added when it is not this one (“5 Ocak 2027”). */
  function dayMonthText(d, now = new Date()) {
    const opts = { day: 'numeric', month: 'long' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString('tr-TR', opts);
  }

  function formatTime(ms) {
    if (!ms) return '';
    try {
      return new Date(ms).toLocaleString('tr-TR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  const pad = (n) => String(n).padStart(2, '0');
  const todayIso = () => {
    const t = new Date();
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  };
  const isoOfMs = (ms) => {
    const t = new Date(ms);
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
  };

  function el(tag, cls, text) {
    const e = root.document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function button(text, cls, onClick) {
    const b = el('button', cls, text);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function optionOf(value, text, selected) {
    const o = el('option', '', text);
    o.value = value;
    if (selected) o.selected = true;
    return o;
  }

  const caseTitle = (c) => (c && c.title) || 'Adı bilinmeyen dava';
  const docText = (d) => (ns.notesUi && ns.notesUi.docText ? ns.notesUi.docText(d) : (d && d.label) || 'Evrak');

  /** The state of a reminder in a word, with the tone of its badge. */
  function stateOf(rem, now) {
    if (rem.state === 'stopped') return { key: 'stopped', text: 'Durduruldu', tone: '' };
    if (rem.state === 'done') return { key: 'done', text: 'Tamamlandı', tone: 'ok' };
    if (!rem.when) return { key: 'undated', text: 'Tarihsiz', tone: '' };
    if (lib.isDue(rem, now)) return { key: 'due', text: 'Zamanı geldi', tone: 'warn' };
    return { key: 'upcoming', text: 'Yaklaşan', tone: 'accent' };
  }

  /** When a reminder reminds, in words: its time (put off to), the rule, late. */
  function timeLines(rem, now) {
    const out = [];
    if (!rem.when) return out;
    if (rem.state === 'active' && rem.occ) {
      if (rem.snooze) out.push({ cls: 'rem-when', text: `${formatTime(rem.snooze)} (ertelendi; asıl zamanı ${formatTime(rem.occ.at)})` });
      else out.push({ cls: 'rem-when', text: formatTime(rem.occ.at) });
      if (lib.isDue(rem, now) && rem.rung && rem.rung - lib.alertAt(rem) > lib.LATE_MS) out.push({ cls: 'rem-late', text: `Geç gösterildi: zamanı ${formatTime(lib.alertAt(rem))}, gösterildiği an ${formatTime(rem.rung)}.` });
    }
    // A reminder once whose time is shown above needs no second line
    if (rem.when.rule || !(rem.state === 'active' && rem.occ)) out.push({ cls: 'rem-rule', text: lib.describe(rem.when) });
    return out;
  }

  /** The cases, documents and notes of a reminder as small chips (×: take the link away, in the editor). */
  function linkChips(links, onRemove) {
    const box = el('span', 'rem-links');
    const chip = (kind, text, remove) => {
      const c = el('span', `rem-chip rem-chip-${kind}`);
      if (ns.shell) c.innerHTML = ns.shell.icon(kind === 'case' ? 'dosya' : kind === 'doc' ? 'pdf' : 'not');
      c.appendChild(el('span', '', text));
      if (remove) {
        const x = button('', 'rem-chip-x', remove);
        x.setAttribute('aria-label', `${text}: bağlantıyı kaldır`);
        x.innerHTML = ns.shell ? ns.shell.icon('kapat') : '×';
        c.appendChild(x);
      }
      box.appendChild(c);
    };
    for (const c of links.cases) chip('case', caseTitle(c), onRemove ? () => onRemove('cases', c.h) : null);
    for (const d of links.docs) chip('doc', docText(d), onRemove ? () => onRemove('docs', d.h) : null);
    for (const n of links.notes) chip('note', n.line ? `Not: ${n.line}` : 'Not', onRemove ? () => onRemove('notes', n.id) : null);
    return box;
  }

  /**
   * The answers when the time has come: Yapıldı; put off by X hours or days (6 hours by default;
   * refused past the next time, with “Bu seferlik atla” offered); Bu seferlik atla (repeating only);
   * Tamamen durdur. `done` is called after an answer was saved.
   */
  function dueActions(rem, prefs, done) {
    const box = el('div', 'rem-answer');
    const err = el('p', 'notice rem-answer-error');
    err.dataset.tone = 'warn';
    err.setAttribute('role', 'alert');
    err.hidden = true;
    const row = el('div', 'rem-answer-row');
    const run = (btn, fn) => async () => {
      err.hidden = true;
      btn.disabled = true;
      try {
        // false: the user changed their mind (nothing was done)
        if ((await fn()) !== false && done) done();
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
        if (e.code === 'SNOOZE_PAST_NEXT' && lib.isRepeating(rem)) {
          const sk = button('Bu seferlik atla', 'btn btn-secondary btn-sm', run(skipBtn, () => api.act(rem.id, 'skip', { occ: rem.occ ? rem.occ.key : '' })));
          err.appendChild(el('span', '', ' '));
          err.appendChild(sk);
        }
      } finally {
        btn.disabled = false;
      }
    };
    const doneBtn = button('Yapıldı', 'btn btn-primary btn-sm rem-done');
    doneBtn.addEventListener('click', run(doneBtn, () => api.act(rem.id, 'done', { occ: rem.occ ? rem.occ.key : '' })));
    row.appendChild(doneBtn);

    const later = el('span', 'rem-snooze');
    const amount = el('input', 'rem-snooze-n');
    amount.type = 'number';
    amount.min = '1';
    amount.max = '9999';
    amount.value = String(prefs.snoozeAmount);
    amount.setAttribute('aria-label', 'Erteleme süresi');
    const unit = el('select', 'rem-snooze-unit');
    unit.setAttribute('aria-label', 'Erteleme birimi');
    unit.append(optionOf('h', 'saat', prefs.snoozeUnit === 'h'), optionOf('d', 'gün', prefs.snoozeUnit === 'd'));
    const laterBtn = button('sonra hatırlat', 'btn btn-secondary btn-sm rem-snooze-btn');
    laterBtn.addEventListener('click', run(laterBtn, () => api.act(rem.id, 'snooze', { amount: Number(amount.value), unit: unit.value, occ: rem.occ ? rem.occ.key : '' })));
    later.append(amount, unit, laterBtn);
    row.appendChild(later);

    const skipBtn = button('Bu seferlik atla', 'btn btn-quiet btn-sm rem-skip');
    skipBtn.addEventListener('click', run(skipBtn, () => api.act(rem.id, 'skip', { occ: rem.occ ? rem.occ.key : '' })));
    if (lib.isRepeating(rem) && rem.occ) row.appendChild(skipBtn);

    const stopBtn = button('Tamamen durdur', 'btn btn-quiet btn-sm btn-danger-text rem-stop');
    stopBtn.addEventListener('click', run(stopBtn, async () => {
      const yes = await ask({
        title: 'Hatırlatıcı durdurulsun mu?',
        text: `“${rem.title}” bir daha hatırlatılmaz. Silinmez: Durdurulanlar bölümünde kalır; oradan yeniden başlatılabilir ya da aynı seçimlerle yeniden oluşturulabilir.`,
        ok: 'Tamamen durdur',
        danger: true
      });
      if (!yes) return false;
      return api.act(rem.id, 'stop');
    }));
    row.appendChild(stopBtn);
    box.append(row, err);
    return box;
  }

  /**
   * A reminder as shown in a list.
   * @param {object} rem
   * @param {{ now: number, prefs: object, onEdit?: Function, onDelete?: Function, onRecreate?: Function,
   *           onChanged?: Function, onOpenCase?: Function, showLinks?: boolean, compact?: boolean }} opts
   */
  function renderReminder(rem, opts) {
    const now = opts.now || Date.now();
    const st = stateOf(rem, now);
    const art = el('article', 'rem-card');
    art.dataset.id = rem.id;
    art.dataset.state = st.key;
    const head = el('header', 'rem-head');
    const badge = el('span', 'badge', st.text);
    if (st.tone) badge.dataset.tone = st.tone;
    head.appendChild(badge);
    head.appendChild(el('h3', 'rem-title', rem.title));
    art.appendChild(head);
    const times = timeLines(rem, now);
    if (times.length) {
      const t = el('p', 'rem-time');
      if (ns.shell) t.innerHTML = ns.shell.icon('zil');
      for (const line of times) t.appendChild(el('span', line.cls, line.text));
      art.appendChild(t);
    }
    if (opts.showLinks !== false && (rem.links.cases.length || rem.links.docs.length || rem.links.notes.length)) art.appendChild(linkChips(rem.links));
    if (rem.desc && !opts.compact) {
      const d = el('p', 'rem-desc', rem.desc);
      if (rem.desc.split('\n').length > 4 || rem.desc.length > 400) {
        d.dataset.clamp = 'true';
        const more = button('Tamamını göster', 'link rem-more', () => {
          const open = d.dataset.clamp === 'true';
          d.dataset.clamp = open ? 'false' : 'true';
          more.textContent = open ? 'Kısalt' : 'Tamamını göster';
        });
        art.append(d, more);
      } else art.appendChild(d);
    }
    if (st.key === 'due') art.appendChild(dueActions(rem, opts.prefs, opts.onChanged));
    const foot = el('footer', 'rem-foot');
    const tools = el('span', 'toolbar');
    const act = (text, cls, fn) => {
      const b = button(text, `btn btn-quiet btn-sm ${cls}`, async () => {
        b.disabled = true;
        try {
          await fn();
          if (opts.onChanged) opts.onChanged();
        } catch (e) {
          if (opts.onError) opts.onError(e);
        } finally {
          b.disabled = false;
        }
      });
      tools.appendChild(b);
    };
    if (st.key === 'undated') act('Yapıldı', 'rem-done', () => api.act(rem.id, 'done', { occ: rem.occ ? rem.occ.key : '' }));
    if (st.key === 'upcoming' && lib.isRepeating(rem)) act('Bu seferlik atla', 'rem-skip', () => api.act(rem.id, 'skip', { occ: rem.occ ? rem.occ.key : '' }));
    if (st.key === 'stopped' || st.key === 'done') act(st.key === 'done' ? 'Yeniden aç' : 'Yeniden başlat', 'rem-restart', () => api.act(rem.id, 'restart'));
    if (st.key === 'stopped' && opts.onRecreate) tools.appendChild(button('Yeniden oluştur', 'btn btn-quiet btn-sm rem-recreate', () => opts.onRecreate(rem)));
    if (opts.onEdit) tools.appendChild(button('Düzenle', 'btn btn-quiet btn-sm rem-edit', () => opts.onEdit(rem)));
    if ((st.key === 'upcoming' || st.key === 'undated') && !opts.compact) {
      tools.appendChild(button('Durdur', 'btn btn-quiet btn-sm rem-stop', async () => {
        const yes = await ask({
          title: 'Hatırlatıcı durdurulsun mu?',
          text: `“${rem.title}” bir daha hatırlatılmaz. Silinmez: Durdurulanlar bölümünde kalır.`,
          ok: 'Tamamen durdur',
          danger: true
        });
        if (!yes) return;
        try {
          await api.act(rem.id, 'stop');
          if (opts.onChanged) opts.onChanged();
        } catch (e) {
          if (opts.onError) opts.onError(e);
        }
      }));
    }
    if (opts.onDelete) tools.appendChild(button('Sil', 'btn btn-quiet btn-sm btn-danger-text rem-delete', () => opts.onDelete(rem)));
    const when = rem.state === 'done' && rem.endedAt ? `Tamamlandı ${formatTime(rem.endedAt)}`
      : rem.state === 'stopped' && rem.endedAt ? `Durduruldu ${formatTime(rem.endedAt)}`
        : `Oluşturuldu ${formatTime(rem.at)}`;
    foot.appendChild(el('span', 'muted small', when));
    foot.appendChild(tools);
    art.appendChild(foot);
    return art;
  }

  /* ---------------------------------------------------------------- dialogs */

  function host() {
    return root.document.querySelector('.app, .task, .due-window') || root.document.body;
  }

  /** A question with two answers; resolves true for the first. */
  function ask(q) {
    if (ns.notesUi && ns.notesUi.ask) return ns.notesUi.ask(q);
    return new Promise((resolve) => {
      const dlg = el('dialog', 'dialog dialog-ask');
      dlg.setAttribute('aria-labelledby', 'katipRemAskTitle');
      const h = el('h2', 'dialog-title', q.title);
      h.id = 'katipRemAskTitle';
      const p = el('p', '', q.text);
      const row = el('div', 'btn-row');
      const yes = button(q.ok, `btn ${q.danger ? 'btn-secondary btn-danger-text' : 'btn-primary'}`);
      const no = button(q.cancel || 'Vazgeç', 'btn btn-quiet');
      row.append(yes, no);
      dlg.append(h, p, row);
      host().appendChild(dlg);
      let answered = false;
      const done = (v) => {
        if (answered) return;
        answered = true;
        dlg.close();
        dlg.remove();
        resolve(v);
      };
      yes.addEventListener('click', () => done(true));
      no.addEventListener('click', () => done(false));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      dlg.showModal();
      no.focus();
    });
  }

  /** Asks before a reminder is deleted; deletes it on yes. */
  async function confirmDelete(rem) {
    const yes = await ask({
      title: 'Hatırlatıcı silinsin mi?',
      text: `“${rem.title}” silinecek. Silinen hatırlatıcı geri getirilemez; işlem kaydında silindiği yazılı kalır. Bağlı dava, evrak ve notlara dokunulmaz. Yalnızca hatırlatmanın durması isteniyorsa “Durdur” kullanılabilir.`,
      ok: 'Hatırlatıcıyı sil',
      danger: true
    });
    if (!yes) return false;
    await api.remove(rem.id);
    return true;
  }

  /* ---------------------------------------------------------------- the editor */

  const DAY_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
  const MONTH_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
  const cap = (s) => s.replace(/^./, (x) => x.toLocaleUpperCase('tr-TR'));

  /** The advanced part of the form, from a rule (or the defaults of a start day). */
  function advFrom(rule, start) {
    const s = lib.dayNum(start);
    const wd = Number.isFinite(s) ? lib.weekday(s) : 0;
    const d = Number.isFinite(s) ? Number(start.slice(8, 10)) : 1;
    const m = Number.isFinite(s) ? Number(start.slice(5, 7)) : 1;
    const r = rule || { freq: 'daily', interval: 1 };
    const mdays = (r.byMonthDay && r.byMonthDay.length ? r.byMonthDay : [d]);
    return {
      freq: r.freq,
      interval: r.interval || 1,
      days: r.days || 'all',
      windowOn: Boolean(r.window),
      from: (r.window && r.window.from) || '09:00',
      to: (r.window && r.window.to) || '17:00',
      byDay: new Set(r.byDay && r.byDay.length ? r.byDay : [wd]),
      monthMode: r.monthMode === 'nth' ? 'nth' : 'days',
      monthDays: new Set(mdays.filter((v) => v > 0)),
      last: mdays.includes(-1),
      fromEnd: mdays.filter((v) => v < -1).map((v) => -v),
      nth: r.nth && r.nth.length ? r.nth.map((x) => ({ ...x })) : [{ n: Math.min(Math.ceil(d / 7), 5) > 4 ? -1 : Math.ceil(d / 7), d: wd }],
      byMonth: new Set(r.byMonth && r.byMonth.length ? r.byMonth : [m]),
      endKind: (r.end && r.end.kind) || 'never',
      until: (r.end && r.end.until) || '',
      count: (r.end && r.end.count) || 10,
      missing: r.missing || 'last',
      weekend: r.weekend || 'keep',
      afterDone: Boolean(r.afterDone)
    };
  }

  function ruleOfAdv(a) {
    const rule = { freq: a.freq, interval: Number(a.interval), weekend: a.weekend, afterDone: a.afterDone };
    if (a.freq === 'hourly' || a.freq === 'daily') rule.days = a.days;
    if (a.freq === 'hourly' && a.windowOn) rule.window = { from: a.from, to: a.to };
    if (a.freq === 'weekly') rule.byDay = [...a.byDay];
    if (a.freq === 'monthly' || a.freq === 'yearly') {
      rule.monthMode = a.monthMode;
      rule.missing = a.missing;
      if (a.monthMode === 'nth') rule.nth = a.nth;
      else rule.byMonthDay = [...a.monthDays, ...(a.last ? [-1] : []), ...a.fromEnd.filter((v) => v > 1).map((v) => -v)];
    }
    if (a.freq === 'yearly') rule.byMonth = [...a.byMonth];
    rule.end = a.endKind === 'until' ? { kind: 'until', until: a.until } : a.endKind === 'count' ? { kind: 'count', count: Number(a.count) } : { kind: 'never' };
    return rule;
  }

  /**
   * The editor of a reminder (new, an edit, or a new one with the choices of a stopped one).
   * Resolves the reminder as saved, or null when left.
   * @param {{
   *   reminder?: object,     the reminder to edit
   *   template?: object,     a stopped reminder whose choices a new one starts with (“Yeniden oluştur”)
   *   preset?: { cases?, docs?, notes? },  the links of a new reminder
   *   cases?: Array<{h,title}>|null,       the cases that can be added (null: only taken away)
   *   notes?: Array<{id,line}>|null,       the notes that can be added
   *   docs?: Array<object>|null, caseHash?: string,  the documents of the case open (Açık dava)
   *   prefs: object
   * }} opts
   */
  function openEditor(opts) {
    const editing = Boolean(opts.reminder);
    const src = opts.reminder || opts.template || null;
    const prefs = opts.prefs || lib.cleanPrefs(null);
    const now = Date.now();
    let start = src && src.when ? src.when.start : null;
    let time = src && src.when ? src.when.times[0] : prefs.time;
    if (!start || (!editing && lib.momentOf(lib.dayNum(start), time) < now && !(src && src.when && src.when.rule))) {
      start = todayIso();
      if (lib.momentOf(lib.dayNum(start), time) < now) start = isoOfMs(now + 86400000);
    }
    const f = {
      title: src ? src.title : '',
      desc: src ? src.desc : '',
      dated: src ? Boolean(src.when) : true,
      start,
      time,
      preset: src && src.when ? lib.presetOf(src.when) : 'none',
      adv: advFrom(src && src.when ? src.when.rule : null, start),
      extraTimes: src && src.when && src.when.rule ? src.when.times.slice(1) : [],
      ex: src && src.when && editing ? [...src.when.ex] : [],
      links: lib.cleanLinks(src ? src.links : opts.preset || null)
    };
    if (!src && opts.preset) f.links = lib.cleanLinks(opts.preset);
    const startJson = JSON.stringify({ t: f.title, d: f.desc, l: f.links, w: editing ? JSON.stringify(src.when) : '' });

    return new Promise((resolve) => {
      const dlg = el('dialog', 'dialog rem-dialog');
      dlg.setAttribute('aria-labelledby', 'katipRemTitle');
      const h = el('h2', 'dialog-title', editing ? 'Hatırlatıcıyı düzenle' : 'Yeni hatırlatıcı');
      h.id = 'katipRemTitle';
      const form = el('form', 'rem-form');
      form.method = 'dialog';
      form.noValidate = true;

      // Title and description
      const titleLabel = el('label', 'rem-field');
      titleLabel.appendChild(el('span', 'field-label', 'Başlık'));
      const titleIn = el('input', 'rem-title-input');
      titleIn.type = 'text';
      titleIn.maxLength = 300;
      titleIn.value = f.title;
      titleIn.required = true;
      titleLabel.appendChild(titleIn);
      const descLabel = el('label', 'rem-field');
      descLabel.appendChild(el('span', 'field-label', 'Açıklama (isteğe bağlı)'));
      const descIn = el('textarea', 'rem-desc-input');
      descIn.rows = 3;
      descIn.value = f.desc;
      descLabel.appendChild(descIn);

      // When
      const whenSet = el('fieldset', 'rem-set');
      whenSet.appendChild(el('legend', 'field-label', 'Zaman'));
      const datedSeg = el('div', 'seg rem-dated');
      datedSeg.setAttribute('role', 'radiogroup');
      datedSeg.setAttribute('aria-label', 'Hatırlatma zamanı');
      const segOpt = (value, text) => {
        const l = el('label');
        const i = el('input');
        i.type = 'radio';
        i.name = 'remDated';
        i.value = value;
        i.checked = (value === 'yes') === f.dated;
        l.append(i, root.document.createTextNode(text));
        return l;
      };
      datedSeg.append(segOpt('yes', 'Tarihli'), segOpt('no', 'Tarihsiz (yapılacak iş)'));
      const datedBox = el('div', 'rem-dated-box');
      const row1 = el('div', 'rem-row');
      const dateIn = el('input', 'rem-start');
      dateIn.type = 'date';
      dateIn.value = f.start;
      dateIn.setAttribute('aria-label', 'Tarih');
      const timeIn = el('input', 'rem-time-input');
      timeIn.type = 'time';
      timeIn.value = f.time;
      timeIn.setAttribute('aria-label', 'Saat');
      const presetSel = el('select', 'rem-preset');
      presetSel.setAttribute('aria-label', 'Yinelenme');
      const lab = (text, ctl) => {
        const l = el('label', 'rem-inline');
        l.appendChild(el('span', 'field-label', text));
        l.appendChild(ctl);
        return l;
      };
      row1.append(lab('Tarih', dateIn), lab('Saat', timeIn), lab('Yinelenme', presetSel));
      const adv = el('div', 'rem-adv');
      const summary = el('div', 'rem-summary');
      summary.setAttribute('aria-live', 'polite');
      datedBox.append(row1, adv, summary);
      const undatedHint = el('p', 'muted small', 'Tarihsiz hatırlatıcı bildirim göndermez; Hatırlatıcılar sayfasında “Tarihsiz” bölümünde yapılacak iş olarak durur.');
      whenSet.append(datedSeg, datedBox, undatedHint);

      // Links
      const linkSet = el('fieldset', 'rem-set rem-link-set');
      linkSet.appendChild(el('legend', 'field-label', 'Bağlantılar (isteğe bağlı)'));
      const chipsBox = el('div', 'rem-link-chips');
      const addRow = el('div', 'rem-row rem-link-add');
      linkSet.append(chipsBox, addRow);

      const error = el('p', 'notice');
      error.dataset.tone = 'error';
      error.setAttribute('role', 'alert');
      error.hidden = true;
      const row = el('div', 'btn-row');
      const saveBtn = button('Kaydet', 'btn btn-primary');
      saveBtn.type = 'submit';
      const cancelBtn = button('Vazgeç', 'btn btn-quiet');
      row.append(saveBtn, cancelBtn);
      form.append(titleLabel, descLabel, whenSet, linkSet, error, row);
      dlg.append(h, form);

      /* ----- the repeat */
      function fillPresets() {
        presetSel.textContent = '';
        for (const p of lib.presets(f.start)) presetSel.appendChild(optionOf(p.key, p.label, p.key === f.preset));
        presetSel.value = f.preset;
      }

      function check(label, checked, onChange, cls = 'rem-check') {
        const l = el('label', cls);
        const i = el('input');
        i.type = 'checkbox';
        i.checked = checked;
        i.addEventListener('change', () => onChange(i.checked));
        l.append(i, el('span', '', label));
        return l;
      }

      function selectOf(choices, value, onChange, aria) {
        const s = el('select');
        if (aria) s.setAttribute('aria-label', aria);
        for (const [v, t] of choices) s.appendChild(optionOf(String(v), t, String(v) === String(value)));
        s.addEventListener('change', () => onChange(s.value));
        return s;
      }

      function numberIn(value, min, max, onChange, aria) {
        const i = el('input', 'rem-num');
        i.type = 'number';
        i.min = String(min);
        i.max = String(max);
        i.value = String(value);
        if (aria) i.setAttribute('aria-label', aria);
        i.addEventListener('input', () => onChange(i.value));
        return i;
      }

      function drawAdv() {
        adv.textContent = '';
        adv.hidden = f.preset !== 'advanced';
        if (adv.hidden) return;
        const a = f.adv;
        const redraw = () => { drawAdv(); drawSummary(); };
        const changed = () => drawSummary();

        // a) Every N hours, days, weeks, months or years
        const freqRow = el('div', 'rem-row');
        freqRow.appendChild(el('span', 'field-label', 'Her'));
        freqRow.appendChild(numberIn(a.interval, 1, 999, (v) => { a.interval = v; changed(); }, 'Kaç'));
        freqRow.appendChild(selectOf([['hourly', 'saatte'], ['daily', 'günde'], ['weekly', 'haftada'], ['monthly', 'ayda'], ['yearly', 'yılda']], a.freq, (v) => { a.freq = v; redraw(); }, 'Birim'));
        freqRow.appendChild(el('span', 'field-label', 'bir'));
        adv.appendChild(freqRow);

        // Hours: a window of hours in the day
        if (a.freq === 'hourly') {
          const w = el('div', 'rem-row');
          w.appendChild(check('Gün içinde yalnızca', a.windowOn, (v) => { a.windowOn = v; redraw(); }));
          const from = el('input');
          from.type = 'time';
          from.value = a.from;
          from.disabled = !a.windowOn;
          from.setAttribute('aria-label', 'Aralığın başı');
          from.addEventListener('change', () => { a.from = from.value; changed(); });
          const to = el('input');
          to.type = 'time';
          to.value = a.to;
          to.disabled = !a.windowOn;
          to.setAttribute('aria-label', 'Aralığın sonu');
          to.addEventListener('change', () => { a.to = to.value; changed(); });
          w.append(from, el('span', 'muted', '–'), to, el('span', 'muted small', 'arasında'));
          adv.appendChild(w);
        }
        // b) Day filter
        if (a.freq === 'hourly' || a.freq === 'daily') {
          const d = el('div', 'rem-row');
          d.appendChild(el('span', 'field-label', 'Günler'));
          d.appendChild(selectOf([['all', 'Her gün'], ['weekdays', 'Yalnızca hafta içi'], ['weekend', 'Yalnızca hafta sonu']], a.days, (v) => { a.days = v; changed(); }, 'Günler'));
          adv.appendChild(d);
        }
        // c) Days of the week (the week begins on Monday)
        if (a.freq === 'weekly') {
          const d = el('div', 'rem-row rem-toggles');
          d.setAttribute('role', 'group');
          d.setAttribute('aria-label', 'Haftanın günleri');
          d.appendChild(el('span', 'field-label', 'Günler'));
          DAY_SHORT.forEach((name, i) => d.appendChild(check(name, a.byDay.has(i), (v) => { if (v) a.byDay.add(i); else a.byDay.delete(i); changed(); }, 'rem-toggle')));
          adv.appendChild(d);
        }
        // e) Months of the year
        if (a.freq === 'yearly') {
          const d = el('div', 'rem-row rem-toggles');
          d.setAttribute('role', 'group');
          d.setAttribute('aria-label', 'Aylar');
          d.appendChild(el('span', 'field-label', 'Aylar'));
          MONTH_SHORT.forEach((name, i) => d.appendChild(check(name, a.byMonth.has(i + 1), (v) => { if (v) a.byMonth.add(i + 1); else a.byMonth.delete(i + 1); changed(); }, 'rem-toggle')));
          adv.appendChild(d);
        }
        // d) Days of the month, or “the N-th … of the month”
        if (a.freq === 'monthly' || a.freq === 'yearly') {
          const mode = el('div', 'rem-row');
          mode.appendChild(el('span', 'field-label', 'Ayın'));
          mode.appendChild(selectOf([['days', 'belirli günleri'], ['nth', 'N. günü (ör. 1. cumartesi, son iş günü)']], a.monthMode, (v) => { a.monthMode = v; redraw(); }, 'Ayın hangi günleri'));
          adv.appendChild(mode);
          if (a.monthMode === 'days') {
            const grid = el('div', 'rem-day-grid');
            grid.setAttribute('role', 'group');
            grid.setAttribute('aria-label', 'Ayın günleri');
            for (let i = 1; i <= 31; i += 1) grid.appendChild(check(String(i), a.monthDays.has(i), (v) => { if (v) a.monthDays.add(i); else a.monthDays.delete(i); changed(); }, 'rem-toggle'));
            adv.appendChild(grid);
            const ends = el('div', 'rem-row');
            ends.appendChild(check('Ayın son günü', a.last, (v) => { a.last = v; changed(); }));
            ends.appendChild(el('span', 'field-label', 'Sondan'));
            ends.appendChild(numberIn(a.fromEnd[0] || '', 2, 31, (v) => { a.fromEnd = Number(v) > 1 ? [Number(v)] : []; changed(); }, 'Sondan kaçıncı gün'));
            ends.appendChild(el('span', 'muted small', '. gün (boş: yok)'));
            adv.appendChild(ends);
            const miss = el('div', 'rem-row');
            miss.appendChild(el('span', 'field-label', 'O gün olmayan aylarda'));
            miss.appendChild(selectOf([['last', 'ayın son gününe kaydır'], ['skip', 'atla']], a.missing, (v) => { a.missing = v; changed(); }, 'Olmayan gün'));
            adv.appendChild(miss);
          } else {
            const list = el('div', 'rem-nth-list');
            a.nth.forEach((x, i) => {
              const r = el('div', 'rem-row');
              r.appendChild(selectOf([[1, '1.'], [2, '2.'], [3, '3.'], [4, '4.'], [5, '5.'], [-1, 'son']], x.n, (v) => { x.n = Number(v); changed(); }, 'Kaçıncı'));
              r.appendChild(selectOf([...lib.DAY_NAMES.map((n, k) => [k, n]), ['day', 'gün'], ['wd', 'iş günü'], ['we', 'hafta sonu günü']], x.d, (v) => { x.d = /^\d$/.test(v) ? Number(v) : v; changed(); }, 'Gün'));
              if (a.nth.length > 1) r.appendChild(button('Kaldır', 'link', () => { a.nth.splice(i, 1); redraw(); }));
              list.appendChild(r);
            });
            adv.appendChild(list);
            adv.appendChild(button('Kural ekle', 'link rem-nth-add', () => { a.nth.push({ n: 1, d: 0 }); redraw(); }));
          }
        }
        // f) More times of the day
        if (a.freq !== 'hourly') {
          const t = el('div', 'rem-row');
          t.appendChild(el('span', 'field-label', 'Başka saatler'));
          f.extraTimes.forEach((v, i) => {
            const ti = el('input');
            ti.type = 'time';
            ti.value = v;
            ti.setAttribute('aria-label', `Ek saat ${i + 1}`);
            ti.addEventListener('change', () => { f.extraTimes[i] = ti.value; changed(); });
            t.appendChild(ti);
            t.appendChild(button('Kaldır', 'link', () => { f.extraTimes.splice(i, 1); redraw(); }));
          });
          t.appendChild(button('Saat ekle', 'link', () => { f.extraTimes.push('14:00'); redraw(); }));
          adv.appendChild(t);
        }
        // j) On a weekend
        if (a.freq !== 'hourly') {
          const w = el('div', 'rem-row');
          w.appendChild(el('span', 'field-label', 'Hafta sonuna denk gelirse'));
          w.appendChild(selectOf([['keep', 'değiştirme'], ['fri', 'önceki cuma'], ['mon', 'sonraki pazartesi']], a.weekend, (v) => { a.weekend = v; changed(); }, 'Hafta sonu'));
          adv.appendChild(w);
          adv.appendChild(el('p', 'muted small rem-hint', 'Resmî tatiller ve adli tatil hesaba katılmaz.'));
        }
        // g) The end
        const end = el('div', 'rem-row');
        end.appendChild(el('span', 'field-label', 'Bitiş'));
        end.appendChild(selectOf([['never', 'hiçbir zaman'], ['until', 'tarihte'], ['count', 'kez sonra']], a.endKind, (v) => { a.endKind = v; redraw(); }, 'Bitiş'));
        if (a.endKind === 'until') {
          const u = el('input');
          u.type = 'date';
          u.value = a.until || f.start;
          a.until = u.value;
          u.setAttribute('aria-label', 'Bitiş tarihi');
          u.addEventListener('change', () => { a.until = u.value; changed(); });
          end.appendChild(u);
        }
        if (a.endKind === 'count') end.appendChild(numberIn(a.count, 1, 9999, (v) => { a.count = v; changed(); }, 'Kaç kez'));
        adv.appendChild(end);
        // k) Count again from done
        adv.appendChild(check('Yapıldıktan sonra yeniden say (sonraki hatırlatma “Yapıldı” denen andan itibaren sayılır)', a.afterDone, (v) => { a.afterDone = v; changed(); }));
        // h) Dates left out
        const exRow = el('div', 'rem-row rem-ex');
        exRow.appendChild(el('span', 'field-label', 'Hariç tarihler'));
        f.ex.forEach((x, i) => {
          const c = el('span', 'rem-chip');
          c.appendChild(el('span', '', `${lib.dateText(x)}${x.length > 10 ? ` ${x.slice(11)}` : ''}`));
          const rm = button('', 'rem-chip-x', () => { f.ex.splice(i, 1); redraw(); });
          rm.setAttribute('aria-label', `${lib.dateText(x)}: hariç tutmayı kaldır`);
          rm.innerHTML = ns.shell ? ns.shell.icon('kapat') : '×';
          c.appendChild(rm);
          exRow.appendChild(c);
        });
        const exIn = el('input');
        exIn.type = 'date';
        exIn.setAttribute('aria-label', 'Hariç tutulacak tarih');
        exRow.appendChild(exIn);
        exRow.appendChild(button('Ekle', 'link', () => { if (exIn.value && !f.ex.includes(exIn.value)) { f.ex.push(exIn.value); f.ex.sort(); redraw(); } }));
        adv.appendChild(exRow);
      }

      function buildWhen() {
        if (!f.dated) return null;
        let rule = null;
        let times = [f.time];
        if (f.preset === 'advanced') {
          rule = ruleOfAdv(f.adv);
          if (rule.freq !== 'hourly') times = [f.time, ...f.extraTimes.filter(Boolean)];
        } else if (f.preset !== 'none') {
          const p = lib.presets(f.start).find((x) => x.key === f.preset);
          rule = p ? p.rule : null;
        }
        return lib.cleanWhen({ start: f.start, times, rule, ex: rule ? f.ex : [] });
      }

      // l) The rule in a sentence and the next five times
      function drawSummary() {
        summary.textContent = '';
        if (!f.dated) return;
        let when;
        try {
          when = buildWhen();
        } catch (e) {
          const p = el('p', 'notice', e.message);
          p.dataset.tone = 'warn';
          summary.appendChild(p);
          return;
        }
        summary.appendChild(el('p', 'rem-sentence', lib.describe(when)));
        const next = lib.preview(when, Date.now(), 5);
        if (!next.length) {
          const p = el('p', 'notice', when.rule ? 'Bu kurala göre ileride hatırlatma yok.' : 'Bu zaman geçmiş; ileri bir zaman seçilmelidir.');
          p.dataset.tone = 'warn';
          summary.appendChild(p);
          return;
        }
        const ol = el('ol', 'rem-next');
        ol.setAttribute('aria-label', 'Sonraki hatırlatmalar');
        for (const o of next) ol.appendChild(el('li', '', formatTime(o.at)));
        summary.appendChild(el('p', 'field-label', when.rule ? 'Sonraki 5 hatırlatma' : 'Hatırlatma'));
        summary.appendChild(ol);
      }

      function drawDated() {
        datedBox.hidden = !f.dated;
        undatedHint.hidden = f.dated;
        fillPresets();
        drawAdv();
        drawSummary();
      }

      /* ----- the links */
      function removeLink(kind, key) {
        const l = f.links;
        if (kind === 'cases') {
          l.cases = l.cases.filter((c) => c.h !== key);
          l.docs = l.docs.filter((d) => d.c !== key);
        } else if (kind === 'docs') l.docs = l.docs.filter((d) => d.h !== key);
        else l.notes = l.notes.filter((n) => n.id !== key);
        drawLinks();
      }

      function drawLinks() {
        chipsBox.textContent = '';
        const any = f.links.cases.length || f.links.docs.length || f.links.notes.length;
        if (any) chipsBox.appendChild(linkChips(f.links, removeLink));
        else chipsBox.appendChild(el('p', 'muted small', 'Hiçbir davaya, evraka ya da nota bağlı değil (bağımsız hatırlatıcı).'));
        addRow.textContent = '';
        const adder = (label, items, toOption, add) => {
          if (!Array.isArray(items) || !items.length) return;
          const s = el('select', 'rem-link-select');
          s.setAttribute('aria-label', label);
          s.appendChild(optionOf('', label, true));
          for (const it of items) {
            const o = toOption(it);
            if (o) s.appendChild(o);
          }
          if (s.options.length < 2) return;
          s.addEventListener('change', () => {
            if (!s.value) return;
            add(s.value);
            drawLinks();
          });
          addRow.appendChild(s);
        };
        const hasCase = new Set(f.links.cases.map((c) => c.h));
        adder('Dava ekle…', opts.cases, (c) => (hasCase.has(c.h) ? null : optionOf(c.h, caseTitle(c))), (h) => {
          const c = opts.cases.find((x) => x.h === h);
          if (c) f.links.cases.push({ h: c.h, title: c.title });
        });
        const docsOk = Array.isArray(opts.docs) && opts.caseHash;
        if (docsOk) {
          const hasDoc = new Set(f.links.docs.map((d) => d.h));
          adder('Evrak ekle…', opts.docs, (d) => (hasDoc.has(d.h) ? null : optionOf(d.h, `${d.isAttachment ? '— ' : ''}${docText({ ...d, att: d.isAttachment })}`)), (h) => {
            const d = opts.docs.find((x) => x.h === h);
            if (!d) return;
            if (!f.links.cases.some((c) => c.h === opts.caseHash)) f.links.cases.push({ h: opts.caseHash, title: opts.caseTitle || '' });
            f.links.docs.push({ h: d.h, c: opts.caseHash, label: d.label, date: d.date, type: d.type, evrakNo: d.evrakNo, globalNo: d.globalNo, att: Boolean(d.isAttachment) });
          });
        }
        const hasNote = new Set(f.links.notes.map((n) => n.id));
        adder('Not ekle…', opts.notes, (n) => (hasNote.has(n.id) ? null : optionOf(n.id, n.line || 'Not')), (id) => {
          const n = opts.notes.find((x) => x.id === id);
          if (n) f.links.notes.push({ id: n.id, line: n.line });
        });
        if (!docsOk) addRow.appendChild(el('p', 'muted small rem-hint', 'Evrak, dava UYAP’ta açıkken Açık dava sayfasında bağlanır.'));
      }

      /* ----- events */
      titleIn.addEventListener('input', () => { f.title = titleIn.value; });
      descIn.addEventListener('input', () => { f.desc = descIn.value; });
      datedSeg.addEventListener('change', () => {
        f.dated = (datedSeg.querySelector('input:checked') || {}).value === 'yes';
        drawDated();
      });
      dateIn.addEventListener('change', () => {
        if (!dateIn.value) return;
        f.start = dateIn.value;
        if (f.preset !== 'advanced') fillPresets();
        drawSummary();
      });
      timeIn.addEventListener('change', () => {
        if (!timeIn.value) return;
        f.time = timeIn.value;
        drawSummary();
      });
      presetSel.addEventListener('change', () => {
        const before = f.preset;
        f.preset = presetSel.value;
        if (f.preset === 'advanced' && before !== 'advanced') {
          const p = lib.presets(f.start).find((x) => x.key === before);
          f.adv = advFrom(p && p.rule ? p.rule : null, f.start);
        }
        drawAdv();
        drawSummary();
      });

      drawDated();
      drawLinks();

      const dirty = () => {
        let w = '';
        try {
          w = editing ? JSON.stringify(buildWhen()) : '';
        } catch {
          w = 'x';
        }
        return JSON.stringify({ t: f.title, d: f.desc, l: f.links, w }) !== startJson || (!editing && (f.title || f.desc));
      };

      const shell = ns.shell;
      if (shell && shell.setBusy) shell.setBusy('Kaydedilmemiş bir hatırlatıcı var.');
      let finished = false;
      const finish = (value) => {
        if (finished) return;
        finished = true;
        if (shell && shell.setBusy) shell.setBusy('');
        dlg.close();
        dlg.remove();
        resolve(value);
      };

      async function leave() {
        if (!dirty()) return finish(null);
        const drop = await ask({
          title: 'Değişiklikler kaydedilmedi',
          text: 'Hatırlatıcıda kaydedilmemiş değişiklikler var. Kapatılırsa bu değişiklikler kaybolur.',
          ok: 'Değişiklikleri at',
          cancel: 'Düzenlemeye dön',
          danger: true
        });
        if (drop) finish(null);
        else titleIn.focus();
      }

      cancelBtn.addEventListener('click', leave);
      dlg.addEventListener('cancel', (e) => {
        e.preventDefault();
        leave();
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        error.hidden = true;
        if (!f.title.trim()) {
          error.textContent = 'Başlık boş olamaz.';
          error.hidden = false;
          titleIn.focus();
          return;
        }
        let when;
        try {
          when = buildWhen();
        } catch (err) {
          error.textContent = err.message;
          error.hidden = false;
          return;
        }
        // An edit of the time drops a snooze: said before it is saved
        if (editing && src.snooze && JSON.stringify(when) !== JSON.stringify(src.when)) {
          const go = await ask({
            title: 'Erteleme kaldırılacak',
            text: `Bu hatırlatıcı ${formatTime(src.snooze)} zamanına ertelenmişti. Zamanı değiştiği için erteleme kaldırılır; hatırlatıcı yeni zamanına göre hatırlatır.`,
            ok: 'Kaydet',
            cancel: 'Düzenlemeye dön'
          });
          if (!go) return;
        }
        saveBtn.disabled = true;
        try {
          const input = { title: f.title, desc: f.desc, when, links: f.links };
          if (editing) input.id = src.id;
          const saved = await api.save(input);
          finish(saved);
        } catch (err) {
          error.textContent = `Hatırlatıcı kaydedilemedi: ${err.message}`;
          error.hidden = false;
          saveBtn.disabled = false;
        }
      });

      host().appendChild(dlg);
      dlg.showModal();
      titleIn.focus();
    });
  }

  /* ---------------------------------------------------------------- first use */

  /** The desktop notification permission of Chrome (optional permission of the extension). */
  const hasNotify = () => chrome.permissions.contains({ permissions: ['notifications'] }).catch(() => false);

  /** Asks Chrome for the notification permission (with a click) and keeps the choice. */
  async function turnNotifyOn() {
    const granted = await chrome.permissions.request({ permissions: ['notifications'] }).catch(() => false);
    if (!granted) throw new Error('Chrome bildirim izni verilmediği için masaüstü bildirimi açılamadı.');
    return savePrefs({ desktop: true, notifyAsked: true });
  }

  /**
   * The notification permission is let go only when neither the watch nor the reminders use it.
   */
  async function releaseNotifyIfUnused() {
    const key = (ns.STORAGE_KEYS && ns.STORAGE_KEYS.WATCH_PREFS) || 'katip_takip_tercihleri_v2';
    const got = await chrome.storage.local.get([key, PREFS_KEY]).catch(() => ({}));
    const watchOn = Boolean(got && got[key] && got[key].desktop);
    const remOn = Boolean(got && got[PREFS_KEY] && got[PREFS_KEY].desktop);
    if (!watchOn && !remOn) await chrome.permissions.remove({ permissions: ['notifications'] }).catch(() => false);
  }

  /**
   * After a reminder was saved: the first reminder with a time asks for desktop notifications;
   * the first reminder asks whether a separate log file is wanted (the answer offered is “Hayır”).
   * `chooseFolder` (the page) lets the user pick the folder of the file.
   */
  async function firstUse(rem, chooseFolder) {
    let prefs = await readPrefs();
    if (rem && rem.when && !prefs.notifyAsked) {
      const allowed = await hasNotify();
      if (allowed && prefs.desktop) prefs = await savePrefs({ notifyAsked: true });
      else {
        const yes = await ask({
          title: 'Masaüstü bildirimleri açılsın mı?',
          text: 'Hatırlatma zamanı geldiğinde Windows’un masaüstü bildirimiyle haber verilir (“Yapıldı” ve erteleme düğmeleriyle). Bildirimde yalnızca hatırlatıcının başlığı yazar; istenirse Ayarlar sekmesinden o da gizlenebilir. Bunun için Chrome bildirim izni istenir.',
          ok: 'Bildirimlere izin ver',
          cancel: 'Şimdi değil'
        });
        if (yes) {
          try {
            prefs = await turnNotifyOn();
          } catch (e) {
            prefs = await savePrefs({ notifyAsked: true });
            await ask({ title: 'Bildirim izni verilmedi', text: `${e.message} Bildirim olmadan hatırlatmalar yalnızca eklenti simgesindeki rozette, eklenti penceresinde ve Hatırlatıcılar sayfasında görünür; kaçırılabilir. Ayarlar sekmesinden “hatırlatma anında küçük bir Kâtip penceresi aç” seçeneği açılabilir.`, ok: 'Tamam', cancel: 'Kapat' });
          }
        } else {
          prefs = await savePrefs({ notifyAsked: true });
          await ask({ title: 'Hatırlatmalar kaçırılabilir', text: 'Masaüstü bildirimi olmadan hatırlatmalar yalnızca eklenti simgesindeki rozette, eklenti penceresinde ve Hatırlatıcılar sayfasında görünür. Bildirimler ya da küçük Kâtip penceresi Hatırlatıcılar › Ayarlar’dan sonra da açılabilir.', ok: 'Tamam', cancel: 'Kapat' });
        }
      }
    }
    if (!prefs.logAsked) {
      const yes = await ask({
        title: 'Ayrı bir kayıt dosyası da tutulsun mu?',
        text: 'Hatırlatıcılarla ilgili her işlem (oluşturma, hatırlatma, yapıldı, erteleme, atlama, durdurma …) tarayıcıda şifreli bir işlem kaydında zaten tutulur. İstenirse ayrıca seçilecek bir klasördeki “katip-hatirlatici-kaydi.csv” dosyasına da yazılır (Excel’de açılır). Bu dosya şifresizdir: içinde hatırlatıcıların başlıkları açık metin olarak durur; açıklamalar ve bağlantılar yazılmaz. Önerilen: Hayır.',
        ok: 'Hayır, yalnızca tarayıcıda',
        cancel: 'Evet, klasör seçeceğim'
      });
      prefs = await savePrefs({ logAsked: true });
      if (!yes) {
        try {
          const keep = ns.folderPlaces && await ns.folderPlaces.hasLocation() && await ask({
            title: 'Kayıt dosyası nerede dursun?',
            text: 'Dosya indirme yerinin içindeki _katip klasöründe tutulabilir; bunun için ayrıca klasör izni gerekmez, dosya evraklarla aynı diskte durur. İstenirse başka bir klasör seçilir.',
            ok: 'İndirme yerinin içinde tut',
            cancel: 'Başka klasör seç'
          });
          await (keep ? keepLogInLocation : chooseFolder || chooseLogFolder)();
        } catch (e) {
          await ask({ title: 'Ayrı kayıt dosyası açılmadı', text: `${e.message} Hatırlatıcılar › Ayarlar’dan sonra da açılabilir.`, ok: 'Tamam', cancel: 'Kapat' });
        }
      }
    }
    return prefs;
  }

  /**
   * The folder of the separate log file: chosen with the click, its permission asked; then the
   * file is written. Resolves true when chosen; throws what went wrong (nothing is turned on then).
   */
  async function chooseLogFolder() {
    const fsStore = ns.folderStore;
    if (!fsStore || typeof root.showDirectoryPicker !== 'function') throw new Error('Bu Chrome sürümü klasör seçmeyi desteklemiyor.');
    let handle;
    try {
      handle = await root.showDirectoryPicker({ id: 'katip-hatirlatici-kaydi', mode: 'readwrite' });
    } catch (err) {
      if (err && err.name === 'AbortError') return false;
      throw new Error(`Klasör seçilemedi: ${err.message}`);
    }
    const permission = await fsStore.folderPermission(handle, true).catch(() => 'denied');
    if (permission !== 'granted') throw new Error('Klasöre yazma izni verilmedi; ayrı kayıt dosyası açılmadı.');
    await fsStore.saveFolderRecord(fsStore.FOLDER_KEYS.REMINDER_LOG, { handle });
    await savePrefs({ logFile: true, logAsked: true });
    await api.writeLogFile().catch(() => null);
    return true;
  }

  /** The separate log file kept inside the download location (shared/folder-places.js), with the click. */
  async function keepLogInLocation() {
    await ns.folderPlaces.keepInLocation(ns.folderStore.FOLDER_KEYS.REMINDER_LOG);
    await savePrefs({ logFile: true, logAsked: true });
    await ns.folderPlaces.announce();
    await api.writeLogFile().catch(() => null);
    return true;
  }

  /** The links a reminder made from a note gets: the note, its case and its document. */
  function presetOfNote(note) {
    const line = ns.notes ? ns.notes.firstLine(note.text, 80) : '';
    const out = { cases: [], docs: [], notes: [{ id: note.id, line }] };
    if (note.case) out.cases.push({ h: note.case.h, title: note.case.title });
    if (note.case && note.doc) out.docs.push({ ...note.doc, c: note.case.h });
    return out;
  }

  const exported = {
    api,
    chooseLogFolder,
    keepLogInLocation,
    presetOfNote,
    readPrefs,
    savePrefs,
    onChange,
    renderReminder,
    dueActions,
    linkChips,
    stateOf,
    openEditor,
    confirmDelete,
    ask,
    firstUse,
    hasNotify,
    turnNotifyOn,
    releaseNotifyIfUnused,
    formatTime,
    shortTime,
    fmt,
    caseTitle
  };
  ns.remindersUi = exported;
})(typeof globalThis !== 'undefined' ? globalThis : self);
