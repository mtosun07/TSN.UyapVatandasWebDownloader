/**
 * The works in the UYAP tabs, shown the same on every page of Kâtip: the strip in the menu with its
 * panel, the İşler page and the strip of the extension window. What runs is read from the background
 * (MSG.WORK_GET; shared/work-order.js) with the names of the cases; the works are led with the
 * messages their own pages use. Pausing is not asked about; stopping is (confirm()).
 */
(function initWorkUi(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const doc = root.document;
  const wo = ns.workOrder;
  const { MSG } = ns;
  const { KIND, STATE } = wo;
  const icon = (name) => ns.shell.icon(name);
  const PORTAL_TABS = 'https://vatandas.uyap.gov.tr/*';

  const ICON_OF = {
    queue: 'kuyruk', download: 'indir', watch: 'takip', list: 'ara', hide: 'kilit', unhide: 'kilit', hiddenList: 'kilit',
    syncOpen: 'esitle', hearings: 'takvim', scan: 'dosya'
  };
  /* The page with the details of a work, and what its link says. */
  const PAGE_OF = {
    queue: ['queue', 'Ayrıntı'], download: ['case', 'Açık davayı aç'], watch: ['watch', 'Dava takibini aç'], list: ['watch', 'Dava takibini aç'],
    hide: ['hidden', 'Dosya gizliliğini aç'], unhide: ['hidden', 'Dosya gizliliğini aç'], hiddenList: ['hidden', 'Dosya gizliliğini aç'],
    syncOpen: ['cases', 'İndirilen davaları aç'], hearings: ['hearings', 'Duruşmaları aç']
  };
  const HIDING = [KIND.HIDE, KIND.UNHIDE, KIND.HIDDEN_LIST];

  let info = { work: wo.empty(), titles: {}, hideTitle: '', hideAt: 0 };
  const listeners = new Set();
  const send = (message) => chrome.runtime.sendMessage(message).catch(() => null);

  function el(tag, cls, text) {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // ---------- The questions ----------

  /** A question over the page ({ title, text, note, yes }): true when it was agreed to. “Vazgeç” has the focus. */
  function confirm(q) {
    return new Promise((resolve) => {
      const dlg = el('dialog', 'dialog work-dialog');
      const h = el('h2', 'dialog-title', q.title);
      h.id = 'katipWorkAsk';
      dlg.setAttribute('aria-labelledby', h.id);
      dlg.append(h, el('p', '', q.text));
      if (q.note) dlg.append(el('p', 'muted small', q.note));
      const row = el('div', 'btn-row');
      const no = el('button', 'btn btn-secondary', 'Vazgeç');
      const yes = el('button', 'btn btn-quiet btn-danger-text', q.yes);
      no.type = 'button';
      yes.type = 'button';
      no.dataset.answer = 'no';
      yes.dataset.answer = 'yes';
      row.append(no, yes);
      dlg.append(row);
      const done = (answer) => {
        dlg.close();
        dlg.remove();
        resolve(answer);
      };
      no.addEventListener('click', () => done(false));
      yes.addEventListener('click', () => done(true));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); done(false); });
      doc.body.append(dlg);
      dlg.showModal();
      no.focus();
    });
  }

  /** The question before a work of this kind is stopped; true at once for a work stopped without one. */
  function confirmStop(job) {
    const q = wo.stopQuestion(job);
    return q ? confirm(q) : Promise.resolve(true);
  }

  // ---------- What is done with a work ----------

  async function portalTab(job) {
    if (Number.isInteger(job.tabId)) {
      const tab = await chrome.tabs.get(job.tabId).catch(() => null);
      if (tab && String(tab.url || '').startsWith(PORTAL_TABS.slice(0, -1))) return tab.id;
    }
    const tabs = job.kind === KIND.QUEUE ? await chrome.tabs.query({ url: PORTAL_TABS }).catch(() => []) : [];
    const last = tabs.sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    if (!last) throw new Error('UYAP Vatandaş Portal sekmesi bulunamadı. Portal açılıp giriş yapıldıktan sonra yeniden denenmelidir.');
    return last.id;
  }

  async function sendToTab(job, type) {
    const resp = await chrome.tabs.sendMessage(await portalTab(job), { type }).catch(() => ({ ok: false, error: 'UYAP sekmesi yanıt vermiyor; sekme yenilenmelidir.' }));
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'UYAP sekmesi yanıt vermedi.');
    return resp;
  }

  async function queueAction(action) {
    const resp = await send({ type: MSG.QUEUE_ACTION, action });
    if (!resp || !resp.ok) throw new Error('Kuyruk değiştirilemedi; sayfa yenilenip yeniden denenmelidir.');
  }

  /** The chosen folder may need its permission again: asked with the user's click, before anything goes on. */
  async function folderReady() {
    const fsx = ns.folderStore;
    if (!fsx) return;
    const rec = await fsx.loadFolderRecord(fsx.FOLDER_KEYS.ROOT).catch(() => null);
    if (!rec || !rec.handle) return;
    let permission = await fsx.folderPermission(rec.handle, false).catch(() => 'denied');
    // Chrome's answer may open the other folders too: the background is told (shared/folder-places.js)
    const asked = permission !== 'granted';
    if (asked) permission = await fsx.folderPermission(rec.handle, true).catch(() => 'denied');
    if (permission !== 'granted') throw new Error('Seçilen indirme klasörüne yazma izni verilmedi.');
    await send({ type: asked ? MSG.FOLDERS_RENEWED : MSG.ENSURE_WRITER });
  }

  async function pause(job) {
    // It gave way: its tab works at something else now, which is not what is to be paused
    if (job.state === STATE.YIELDED) return queueAction({ type: 'pause', reason: 'USER', text: '' });
    const st = await sendToTab(job, MSG.PAUSE_BATCH).then((r) => r.state).catch((err) => { if (job.kind !== KIND.QUEUE) throw err; return null; });
    // The page is being reloaded for the next case: the queue itself is paused
    if (job.kind === KIND.QUEUE && (!st || st.runStatus !== 'PAUSED')) await queueAction({ type: 'pause', reason: 'USER', text: '' });
    return undefined;
  }

  async function resume(job) {
    await folderReady();
    const resp = await sendToTab(job, job.kind === KIND.QUEUE ? MSG.QUEUE_RESUME : MSG.RESUME_BATCH);
    if (resp.queued) ns.notify.show({ tone: 'info', key: 'sira', text: resp.queued.text });
  }

  /**
   * The queue has given way to another work in its tab: it is paused and stopped in its own record only. (Not
   * one that waits with its paused case in the memory of its page: that page is to let the case go.)
   */
  const queueGaveWay = () => info.work.jobs.some((j) => j.kind === KIND.QUEUE && (j.kept || j.state === STATE.YIELDED || (j.state === STATE.WAITING && !j.holds)));

  async function stopQueue(job) {
    await refresh();
    if (!queueGaveWay()) await sendToTab(job, MSG.STOP_BATCH).catch(() => null);
    const resp = await send({ type: MSG.GET_QUEUE });
    if (resp && resp.queue && ['running', 'paused'].includes(resp.queue.state)) await queueAction({ type: 'stop' });
  }

  async function stop(job) {
    if (!(await confirmStop(job))) return;
    // What the question told may be over by the time it is answered
    await refresh();
    const now = info.work.jobs.find((j) => j.id === job.id);
    if (!now) throw new Error('Bu iş, siz yanıt vermeden sona erdi.');
    if (now.kind === KIND.QUEUE) return stopQueue(now);
    if (now.kind === KIND.WATCH || now.kind === KIND.LIST) {
      // This one: another reading may have begun while the check gave way
      const resp = await send({ type: MSG.WATCH_ACTION, action: { type: 'stop', id: now.base.slice('watch:'.length) } });
      if (!resp || !resp.ok) throw new Error('Denetim durdurulamadı.');
      return undefined;
    }
    // Its page is another work's now: what was put away of it is let go
    if (now.kept && now.kind === KIND.DOWNLOAD) return leaveLine(now);
    if (HIDING.includes(now.kind)) {
      const resp = await send({ type: MSG.WORK_CANCEL, jobAt: info.hideAt });
      if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'İşlem iptal edilemedi.');
      return undefined;
    }
    if (now.kind === KIND.HEARINGS) {
      // The query is led by the Duruşmalar page, this one or another
      doc.dispatchEvent(new CustomEvent('katip-stop-hearings'));
      await send({ type: MSG.WORK_STOP_HEARINGS });
      return undefined;
    }
    return sendToTab(now, now.kind === KIND.SCAN ? MSG.CANCEL_SCAN : MSG.STOP_BATCH);
  }

  async function dismiss(job) {
    if (job.kind === KIND.QUEUE && job.state === STATE.STOPPED && info.work.jobs.some((j) => j.id === job.id)) {
      if (await confirm(wo.closeQuestion(job))) await queueAction({ type: 'clear' });
      return;
    }
    await send({ type: MSG.WORK_DISMISS, id: job.id });
  }

  async function openPage(job) {
    const [page] = PAGE_OF[job.kind] || ['jobs'];
    const query = (page === 'case' || page === 'queue') && Number.isInteger(job.tabId) ? `?tabId=${job.tabId}` : '';
    await ns.shell.openPage(page, { query, keepOpen: page !== 'case' });
  }

  /** The portal's question, shown and answered here: the page that began the work may be closed. */
  async function showQuestion() {
    if (doc.querySelector('dialog.katip-hide[open]')) return;
    const first = await send({ type: MSG.HIDE_JOB_GET });
    const job = first && first.ok ? first.job : null;
    if (!job || job.state !== 'running' || job.consent !== 'pending' || !job.question) throw new Error('Yanıt bekleyen bir soru kalmadı.');
    const T = { ...ns.HIDING_TEXT, CONSENT_EXPIRED: ns.hidingText('CONSENT_EXPIRED', job.consentMs) };
    const ended = async (isOver) => {
      while (!isOver()) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const r = await send({ type: MSG.HIDE_JOB_GET });
        const j = r && r.ok ? r.job : null;
        if (!r || !r.ok) continue;
        if (!j || j.at !== job.at) return { text: T.CONSENT_ENDED };
        if (j.cancel) return { text: T.CONSENT_CANCELLED };
        if (j.expired) return { text: T.CONSENT_EXPIRED };
        if (j.consent !== 'pending') return { text: T.CONSENT_ELSEWHERE };
        if (j.state !== 'running') return { text: T.CONSENT_ENDED };
      }
      return null;
    };
    let over = false;
    const agreed = await ns.askHideConsent(job.kind, job.labels, async () => ({ text: job.question, ms: job.consentMs }), async (isOver) => {
      const end = await ended(isOver);
      over = Boolean(end);
      return end;
    });
    // Closed after the work stopped waiting: there is nothing left to answer
    if (over) return;
    const answer = await send({ type: MSG.HIDE_JOB_CONSENT, yes: agreed, jobAt: job.at });
    if (agreed && (!answer || !answer.ok || answer.consent !== 'yes')) throw new Error((answer && answer.error) || (answer && answer.expired ? T.CONSENT_EXPIRED : 'Onay UYAP sekmesine iletilemedi; hiçbir dava dosyasında işlem yapılmadı.'));
  }

  function tellError(err) {
    ns.notify.show({ tone: 'error', key: 'is', text: (err && err.message) || String(err) });
  }

  /** The line stopped (the session ended, no UYAP tab): all of it goes on. */
  async function releaseLine() {
    await folderReady();
    const resp = await send({ type: MSG.WORK_RELEASE });
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'İş sırası sürdürülemedi.');
  }

  /** A waiting work is taken out of the line; nothing of it was done, so it is not asked about. */
  async function leaveLine(job) {
    const resp = await send({ type: MSG.WORK_CANCEL, id: job.id });
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'İş sıradan çıkarılamadı.');
  }

  // ---------- A work, drawn ----------

  function button(label, cls, key, run) {
    const b = el('button', cls, label);
    b.type = 'button';
    b.dataset.act = key;
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await run();
      } catch (err) {
        tellError(err);
      } finally {
        b.disabled = false;
        refresh();
      }
    });
    return b;
  }

  function titleOf(job) {
    if (HIDING.includes(job.kind)) return info.work.jobs.includes(job) && job.source === 'hide' && job.kind !== KIND.HIDDEN_LIST ? info.hideTitle : '';
    const known = job.h ? info.titles[job.h] : '';
    if (known) return known;
    // The name is not known in this browser session: its place in the queue
    return job.h && job.kind === KIND.QUEUE && job.progress.place ? `Kuyruktaki ${job.progress.place}. dava` : '';
  }

  const PAUSABLE = [KIND.QUEUE, KIND.DOWNLOAD];
  const nameOf = wo.nameOf;
  const closable = (job) => !info.work.jobs.some((j) => j.id === job.id) || (job.kind === KIND.QUEUE && job.state === STATE.STOPPED);

  /** What can be done with a work now; bare: without its links (the extension window has its own). */
  function actionsOf(job, { bare = false } = {}) {
    const row = el('div', 'job-acts');
    const live = info.work.jobs.some((j) => j.id === job.id);
    const held = live && wo.isHeldBack(job);
    if (held) row.append(button('Sırayı sürdür', 'btn btn-primary btn-sm', 'release', releaseLine));
    if (job.state === STATE.WAITING) {
      row.append(button('Sıradan çıkar', 'btn btn-secondary btn-sm', 'leave', () => leaveLine(job)));
      return row;
    }
    if (live && !job.cancelling && !held) {
      if (job.state === STATE.USER && job.reason === 'question') row.append(button('Soruyu göster', 'btn btn-primary btn-sm', 'ask', showQuestion));
      if (PAUSABLE.includes(job.kind) && job.state === STATE.RUNNING && !job.restoring) row.append(button('Duraklat', 'btn btn-primary btn-sm', 'pause', () => pause(job)));
      if (PAUSABLE.includes(job.kind) && [STATE.PAUSED, STATE.STOPPED].includes(job.state)) row.append(button('Sürdür', `btn ${job.state === STATE.PAUSED ? 'btn-primary' : 'btn-secondary'} btn-sm`, 'resume', () => resume(job)));
    }
    if (!bare && PAGE_OF[job.kind]) row.append(button(PAGE_OF[job.kind][1], 'link', 'open', () => openPage(job)));
    if (closable(job)) row.append(button(live ? 'Kapat…' : 'Kapat', 'btn btn-quiet btn-sm far', 'close', () => dismiss(job)));
    else if (!job.cancelling && wo.stopQuestion(job)) row.append(button(HIDING.includes(job.kind) ? 'İptal et…' : 'Durdur…', 'btn btn-quiet btn-danger-text btn-sm far', 'stop', () => stop(job)));
    else if (job.kind === KIND.SCAN) row.append(button('Durdur', 'btn btn-quiet btn-danger-text btn-sm far', 'stop', () => stop(job)));
    return row;
  }

  function meter(job) {
    const pct = wo.percent(job);
    if (pct === null) return null;
    const m = el('div', 'meter');
    m.setAttribute('role', 'progressbar');
    m.setAttribute('aria-valuemin', '0');
    m.setAttribute('aria-valuemax', '100');
    m.setAttribute('aria-valuenow', String(pct));
    m.setAttribute('aria-label', nameOf(job));
    const fill = el('div', 'meter-fill');
    fill.style.width = `${pct}%`;
    m.append(fill);
    return m;
  }

  const time = (at) => new Date(at).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

  function jobCard(job, now) {
    const card = el('article', 'job');
    card.dataset.id = job.id;
    card.dataset.kind = job.kind;
    card.dataset.state = job.state;
    const st = wo.stateOf(job, now);
    const head = el('div', 'job-head');
    head.innerHTML = icon(ICON_OF[job.kind]);
    const badge = el('span', 'badge');
    badge.dataset.tone = st.tone;
    badge.append(el('span', 'dot'), el('span', 'job-state', st.label));
    head.append(el('strong', '', nameOf(job)), badge);
    card.append(head);
    const title = titleOf(job);
    if (title) card.append(el('p', 'job-case', title));
    const live = info.work.jobs.some((j) => j.id === job.id);
    const waits = job.state === STATE.WAITING;
    const m = live && !waits ? meter(job) : null;
    if (m) card.append(m);
    const nums = [waits && !job.before ? '' : wo.progressText(job), job.endedAt ? time(job.endedAt) : ''].filter(Boolean).join(' · ');
    if (nums) card.append(el('p', 'job-nums', nums));
    const why = wo.whyText(job, now, info.work);
    if (why) card.append(el('p', 'job-why', why));
    card.append(actionsOf(job));
    return card;
  }

  /** The children of a box are changed only when they differ; the button in use keeps the focus. */
  function fill(box, nodes) {
    const next = nodes.map((n) => n.outerHTML).join('');
    if (box.dataset.drawn === next || box.querySelector('button:disabled')) return;
    box.dataset.drawn = next;
    const a = box.contains(doc.activeElement) ? doc.activeElement : null;
    const at = a && a.dataset.act ? [a.closest('[data-id]') ? a.closest('[data-id]').dataset.id : '', a.dataset.act] : null;
    box.replaceChildren(...nodes);
    if (!at) return;
    const again = [...box.querySelectorAll('[data-act]')].find((b) => b.dataset.act === at[1] && (b.closest('[data-id]') ? b.closest('[data-id]').dataset.id : '') === at[0]);
    if (again) again.focus();
  }

  function noteList(notes) {
    const ul = el('ul', 'work-notes');
    for (const n of notes) {
      const li = el('li');
      li.dataset.tone = n.tone;
      const t = el('time', '', time(n.at));
      t.dateTime = new Date(n.at).toISOString();
      li.append(t, el('span', '', n.text));
      ul.append(li);
    }
    return ul;
  }

  /** The works and what was told last, by sections: [{ key, title, note, nodes, empty }]. */
  function sections(now = Date.now()) {
    const v = wo.view(info.work, now);
    return [
      { key: 'active', title: 'Süren iş', nodes: v.active.map((j) => jobCard(j, now)), empty: 'Şu anda süren bir iş yok.' },
      { key: 'waiting', title: 'Bekleyenler', nodes: v.waiting.map((j) => jobCard(j, now)), empty: 'Sırada bekleyen iş yok.' },
      { key: 'ended', title: 'Biten ve durdurulan işler', nodes: [...v.stopped, ...v.done].map((j) => jobCard(j, now)), empty: 'Bu Chrome oturumunda biten ya da durdurulan bir iş yok.' },
      { key: 'notes', title: 'Son bildirimler', note: 'Bu Chrome oturumunun son 20 bildirimi; Chrome kapanınca silinir. Dava ya da klasör adı içerebilen bildirimler burada yer almaz.', nodes: v.notes.length ? [noteList(v.notes)] : [], empty: 'Henüz bildirim yok.' }
    ];
  }

  // ---------- The strip in the menu and its panel ----------

  function stripText(v) {
    const job = v.active[0] || v.stopped[0] || v.waiting[0];
    const more = v.active.length + v.stopped.length - 1;
    const waits = v.waiting.filter((j) => j !== job).length;
    return { job, more: [waits ? `${waits} iş bekliyor` : '', more > 0 ? `${more} iş daha` : ''].filter(Boolean).join(' · ') };
  }

  function drawStrip() {
    const strip = doc.getElementById('katipWorkStrip');
    if (!strip) return;
    const now = Date.now();
    const { job, more } = stripText(wo.view(info.work, now));
    strip.hidden = !job;
    if (!job) {
      strip.dataset.drawn = '';
      return;
    }
    const st = wo.stateOf(job, now);
    strip.dataset.tone = st.tone === 'warn' ? 'warn' : '';
    const top = el('span', 'work-strip-top');
    top.innerHTML = icon(ICON_OF[job.kind]);
    top.append(el('span', '', nameOf(job)));
    top.insertAdjacentHTML('beforeend', icon('ok'));
    const nodes = [top];
    const m = meter(job);
    if (m) nodes.push(m);
    nodes.push(el('span', 'work-strip-sub', [job.state === STATE.RUNNING && wo.progressText(job) ? '' : st.label, wo.progressText(job)].filter(Boolean).join(' · ')));
    if (more) nodes.push(el('span', 'work-strip-sub', more));
    fill(strip, nodes);
  }

  let panel = null;
  function drawPanel() {
    if (!panel || panel.hidden) return;
    for (const s of sections()) {
      const box = panel.querySelector(`[data-section="${s.key}"]`);
      fill(box, s.nodes.length ? s.nodes : [el('p', 'work-empty', s.empty)]);
    }
  }

  function togglePanel(open) {
    const strip = doc.getElementById('katipWorkStrip');
    if (!panel) {
      panel = el('aside', 'work-panel');
      panel.id = 'katipWorkPanel';
      panel.hidden = true;
      panel.setAttribute('aria-label', 'İşler');
      const head = el('div', 'work-panel-head');
      const h = el('h2', '', 'İşler');
      h.tabIndex = -1;
      const x = el('button', 'btn btn-quiet btn-icon');
      x.type = 'button';
      x.setAttribute('aria-label', 'Paneli kapat');
      x.innerHTML = icon('kapat');
      x.addEventListener('click', () => togglePanel(false));
      head.append(h, x);
      panel.append(head);
      for (const s of sections()) {
        panel.append(el('h3', '', s.title));
        const box = el('div', 'work-section');
        box.dataset.section = s.key;
        panel.append(box);
      }
      const foot = el('div', 'work-panel-foot');
      const all = el('a', 'link', 'İşler sayfasını aç');
      all.href = chrome.runtime.getURL(ns.shell.PAGES.jobs.path);
      foot.append(all);
      panel.append(foot);
      doc.body.append(panel);
      doc.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden && !doc.querySelector('dialog[open]')) togglePanel(false); });
    }
    const was = !panel.hidden;
    panel.hidden = !open;
    if (strip) strip.setAttribute('aria-expanded', String(open));
    if (open) {
      drawPanel();
      panel.querySelector('h2').focus();
    } else if (was && strip && !strip.hidden) strip.focus();
  }

  // ---------- The strip of the extension window ----------

  /**
   * The works in the extension window: `box` is filled with a strip for each. shown(job): false for a
   * work the window already shows by itself; led(job): true when its buttons are elsewhere in the window;
   * extra(job): nodes added to the row of links.
   */
  const jobsLink = () => button('İşler sayfasını aç', 'link', 'jobs', async () => { await ns.shell.openPage('jobs', { keepOpen: true }); root.close(); });

  function waitingStrip(waits) {
    const strip = el('section', 'strip work-row');
    strip.dataset.id = 'bekleyenler';
    strip.dataset.tone = 'neutral';
    strip.setAttribute('aria-label', 'Bekleyen işler');
    const ic = el('span', 'strip-icon');
    ic.dataset.tone = 'accent';
    ic.setAttribute('aria-hidden', 'true');
    ic.innerHTML = icon('isler');
    const body = el('div', 'strip-body');
    const line = el('p');
    line.append(el('strong', '', `${waits.length} iş`), ' bekliyor');
    const acts = el('div', 'job-acts');
    acts.append(jobsLink());
    body.append(line, el('p', 'strip-text', waits.map(nameOf).join(' · ')), acts);
    strip.append(ic, body);
    return strip;
  }

  function popupStrip(box, { shown, led, extra }) {
    const now = Date.now();
    const v = wo.view(info.work, now);
    const waits = v.waiting.filter(shown);
    // Several that wait are told in one strip: the window is small, the İşler page has each of them
    const nodes = [...v.active.filter(shown), ...(waits.length > 1 ? [null] : waits), ...v.stopped.filter(shown)].map((job) => {
      if (!job) return waitingStrip(waits);
      const st = wo.stateOf(job, now);
      const strip = el('section', 'strip work-row');
      strip.dataset.id = job.id;
      strip.dataset.kind = job.kind;
      strip.dataset.tone = st.tone;
      strip.setAttribute('aria-label', nameOf(job));
      const ic = el('span', 'strip-icon');
      ic.dataset.tone = st.tone === 'warn' ? 'warn' : 'accent';
      ic.setAttribute('aria-hidden', 'true');
      ic.innerHTML = icon(ICON_OF[job.kind]);
      const body = el('div', 'strip-body');
      const line = el('p');
      line.append(el('strong', '', nameOf(job)), ` ${st.label.toLocaleLowerCase('tr-TR')}`);
      body.append(line);
      const text = [wo.progressText(job), wo.whyText(job, now, info.work)].filter(Boolean).join(' · ');
      if (text) body.append(el('p', 'strip-text', text));
      const m = job.state === STATE.WAITING ? null : meter(job);
      if (m) body.append(m);
      const acts = led(job) ? el('div', 'job-acts') : actionsOf(job, { bare: true });
      const links = [jobsLink(), ...(extra ? extra(job) : [])];
      const far = acts.querySelector('.far');
      for (const l of links) acts.insertBefore(l, far);
      body.append(acts);
      strip.append(ic, body);
      return strip;
    });
    box.hidden = !nodes.length;
    fill(box, nodes);
  }

  // ---------- The state, followed ----------

  let ready = false; // the works were read at least once
  let reading = null;
  let again = false;
  function refresh() {
    if (reading) {
      again = true;
      return reading;
    }
    reading = send({ type: MSG.WORK_GET }).then((r) => {
      if (r && r.ok) ready = true;
      if (r && r.ok) info = { work: r.work, titles: r.titles || {}, hideTitle: r.hideTitle || '', hideAt: r.hideAt || 0 };
      draw();
      tellNotes();
    }).finally(() => {
      reading = null;
      if (again) {
        again = false;
        refresh();
      }
    });
    return reading;
  }

  function draw() {
    // A work whose time is over is shown (and closed) as an ended one
    info.work = wo.applyAction(info.work, { type: 'expire' }, Date.now()) || info.work;
    drawStrip();
    drawPanel();
    for (const fn of listeners) fn();
  }

  /* An event of a work is told on every open page; one told before this page opened only while it waits for an answer. */
  let told = -1;
  const waiting = new Set();
  function tellNotes() {
    // Before the first reading it is not known what is old
    if (!ready) return;
    const notes = info.work.notes.filter((n) => n.origin === 'work');
    const page = (doc.body && doc.body.dataset.page) || '';
    const now = Date.now();
    for (const n of notes.slice().reverse()) {
      const open = !n.over && n.until > now;
      // (Of how things were, and are not any more, nothing is told: this page looked too late.)
      if (n.id <= told || (told < 0 && !open) || (n.stands && n.over)) continue;
      // The page of the backup or of the watch tells it in its own lines
      if (n.about && n.about === page) continue;
      const key = `is:${n.jobId || n.id}`;
      const job = info.work.jobs.find((j) => j.id === n.jobId);
      const asks = open && job && job.reason === 'question';
      ns.notify.show({
        tone: n.tone, text: n.text, key, kept: false,
        ...(asks ? { detail: (at) => `${wo.countdown(n.until, at)} sonra “İptal” sayılır.`, action: { label: 'Soruyu göster', run: () => showQuestion().catch(tellError) } } : {}),
        onClose: () => waiting.delete(key)
      });
      // One that tells how things are is closed when they are not so any more; its place may be taken by a later event
      if (open || (n.stands && !n.over)) waiting.add(key);
      else waiting.delete(key);
    }
    told = Math.max(told, info.work.seq || 0, 0);
    // Answered, or its time is over
    for (const key of [...waiting]) {
      const n = notes.find((x) => `is:${x.jobId || x.id}` === key);
      if (!n || n.over || (n.until && n.until <= now)) ns.notify.close(key);
    }
  }

  function start() {
    const strip = doc.getElementById('katipWorkStrip');
    if (strip) strip.addEventListener('click', () => togglePanel(!panel || panel.hidden));
    let timer = null;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'session' || !changes[wo.WORK_KEY]) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, 80);
    });
    refresh();
    // A countdown, and works whose time is over
    setInterval(() => {
      if (doc.visibilityState !== 'visible') return;
      if (info.work.jobs.some((j) => j.until || j.expiresAt)) draw();
      tellNotes();
    }, 1000);
  }

  ns.workUi = {
    confirm, confirmStop, sections, fill, popupStrip, refresh, stopQueue, queueGaveWay,
    /** Follows the works: fn() is called whenever they are drawn. */
    onDraw: (fn) => { listeners.add(fn); },
    /** The live work of these kinds, or null. */
    jobOf: (...kinds) => info.work.jobs.find((j) => kinds.includes(j.kind)) || null,
    /** The names of the works that an update of Kâtip would cut off. */
    running: () => [...new Set(wo.view(info.work, Date.now()).active.map(nameOf))]
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})(typeof globalThis !== 'undefined' ? globalThis : self);
