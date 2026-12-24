(function initKatipPortalItems(root) {
  'use strict';

  /*
   * What Kâtip's additions to the portal show and do: each builder draws into the shadow root the
   * portal layer made for it (src/portal/additions.js) and is given the data it shows by the content
   * script (env). Nothing here reads or changes the portal's page: the anchor an addition sits next
   * to is the portal layer's business.
   *
   * The additions start only what Kâtip already does (download, watch, notes, reminders, the pages of
   * Kâtip); what they show (counts, states) is asked of the background and holds no title or text.
   */

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);

  /** A small button of an addition (the portal's light look). */
  function plainButton(doc, text, onClick, { title = '', primary = false } = {}) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.setAttribute('class', primary ? 'k-btn k-primary' : 'k-btn');
    b.textContent = text;
    if (title) b.title = title;
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (ns.portalElements.byUser(e)) onClick(e);
    });
    return b;
  }

  /** A badge (a state or a count). */
  function badge(doc, text, tone = '') {
    const s = doc.createElement('span');
    s.setAttribute('class', 'k-badge');
    if (tone) s.setAttribute('data-tone', tone);
    s.textContent = text;
    return s;
  }

  function textOf(doc, text, cls = 'k-text') {
    const s = doc.createElement('span');
    s.setAttribute('class', cls);
    s.textContent = text;
    return s;
  }

  /** The frame every addition starts with: Kâtip's mark and a thin line in Kâtip's colour. */
  function wrap(shadow, ctx, cls = '') {
    const box = ctx.doc.createElement('span');
    box.setAttribute('class', `k-wrap ${cls}`.trim());
    box.appendChild(ctx.mark());
    shadow.appendChild(box);
    return box;
  }

  const GONE_TEXT = 'Kâtip güncellendi ya da yeniden yüklendi. Kâtip’in bu sekmede çalışması için UYAP sayfası yenilenmelidir.';

  /* The links of the menu box and of the home page strip: the menu's pages of Kâtip. */
  const PAGE_LINKS = [
    ['notes', 'Notlar'],
    ['reminders', 'Hatırlatıcılar'],
    ['hearings', 'Duruşmalar'],
    ['watch', 'Dava takibi'],
    ['cases', 'İndirilen davalar'],
    ['settings', 'Ayarlar']
  ];

  const EXTRA_CSS = `
    .k-primary { border-color: #2e44b0; background: #2e44b0; color: #fff; }
    .k-primary:hover { background: #24379a; color: #fff; }
    .k-title { font-weight: 600; color: #24379a; }
    .k-note { color: #8f5300; }
    .k-menu { display: flex; flex-direction: column; align-items: stretch; gap: 4px; margin: 10px 12px 14px; padding: 8px 10px; border: 1px dashed #9aa6d8; border-left: 2px solid #2e44b0; background: #f7f8fd; font-size: 12px; }
    .k-menu .k-head { display: flex; align-items: center; gap: 6px; }
    .k-menu .k-btn { justify-content: flex-start; }
    .k-strip { margin: 0 0 12px; padding: 8px 10px; background: #f7f8fd; }
    .k-tab { display: inline-flex; align-items: center; gap: 5px; margin: 0 0 -1px 2px; padding: 8px 12px; border: 1px dashed #9aa6d8; border-bottom: 0; border-radius: 4px 4px 0 0; background: #f7f8fd; color: #24379a; font: inherit; font-size: 13px; cursor: pointer; }
    .k-tab[aria-selected="true"] { border-style: solid; border-color: #2e44b0; background: #fff; font-weight: 600; }
    .k-pane { display: block; margin: 0 0 10px; border: 1px solid #c2cad8; border-top: 2px solid #2e44b0; background: #fff; }
    .k-pane-head { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-bottom: 1px solid #e3e6ee; font-size: 12px; }
    .k-pane-head .k-btn { margin-left: auto; }
    .k-pane iframe { display: block; width: 100%; height: 420px; border: 0; }
    .k-row { margin-left: 6px; gap: 4px; }
    .k-pick { margin: 0; width: 14px; height: 14px; accent-color: #2e44b0; cursor: pointer; }
    .k-rowmenu { display: flex; flex-wrap: wrap; gap: 4px; flex-basis: 100%; padding: 4px 0 2px; }
    .k-wrap-in { display: inline-flex; flex-wrap: wrap; gap: 4px; }
    .k-doc { margin-left: 6px; gap: 4px; }
    .k-select { max-width: 220px; height: 22px; padding: 0 4px; border: 1px solid #c2cad8; border-radius: 3px; background: #fff; color: #24379a; font: inherit; font-size: 12px; }
  `;

  /**
   * The builders, by slot (definitions ADDITIONS). env (from the content script):
   *   openPage(page, { caseHash, hash }), counts() → { totals, cases }, caseNow() → the open case
   *   ({ caseHash, title, newCount, downloaded, watched, canIndex, busy }), act(name) → a work of the open
   *   case (download, onlyNew, select, watch, sync, index), frameUrl(kind), onChange(fn) → a redraw is due.
   *   The result list: rowCase(anchor) → the row's case ({ h, title, no, court, type, status }) or null,
   *   rowCounts(h) → its states (as counts() gives them per case), listInfo() → { menu, busy },
   *   listAct(name, rows, anchor) → download, onlyNew, select, watch, unwatch, note, reminder, index,
   *   sync, hide (a text to show), forget(hs) → its states are asked again.
   *   hearingAct(name, anchor) → ics or reminder of a hearing row; onPortalTab(fn) → a portal tab clicked.
   *   The Evrak tab: evrakRows() → { caseHash, page, totalPages, reason, docs } (only rows whose
   *   identity is certain), evrakDocOf(anchor) → the row's document ({ h, parentH, label, date, type,
   *   evrakNo, globalNo, isAttachment, isNew, done, notes }) or null, evrakInfo() → { busy },
   *   evrakAct(name, docs, caseHash) → download, note, read (a text to show).
   */
  function create(env) {
    // Kâtip was updated or reloaded while this page of UYAP stayed open: the additions drawn before
    // cannot reach it any more; a button pressed says so instead of doing nothing.
    const gone = () => typeof env.gone === 'function' && env.gone();
    const tellGone = (doc, el) => {
      const box = el.parentNode;
      if (box && !box.querySelector('.k-gone')) box.appendChild(textOf(doc, GONE_TEXT, 'k-note k-gone'));
    };
    const button = (doc, text, onClick, options) => {
      const b = plainButton(doc, text, (e) => (gone() ? tellGone(doc, b) : onClick(e)), options);
      return b;
    };
    const css = (slot) => slot;
    /** about: how many come down may differ (a page read only in part, attachments counted as announced). */
    const onlyNewLabel = (b, n, about) => {
      b.textContent = `Yalnızca yenileri indir${n ? about ? ` (yaklaşık ${fmt(n)})` : ` (+${fmt(n)})` : ''}`;
      b.title = n && about ? 'Sayı, okunan sayfaya ve portalın bildirdiği ek sayılarına göredir; inen evrak sayısı farklı olabilir.' : '';
    };
    const build = {};
    const views = new Set();
    // The views of rows the portal took away (a page of the list or of the tree left behind) are let go
    // where the rows are gone through: a tree of many pages would keep every row it ever drew
    const dropGone = () => {
      for (const v of [...views]) if (typeof v.onPage === 'function' && !v.onPage()) views.delete(v);
    };
    const message = (doc, line) => (text, tone = '') => {
      line.textContent = text || '';
      line.setAttribute('class', tone === 'error' ? 'k-note' : 'k-text');
    };

    build.menuBox = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = doc.createElement('div');
      box.setAttribute('class', 'k-menu');
      const head = doc.createElement('span');
      head.setAttribute('class', 'k-head');
      head.append(ctx.mark(), textOf(doc, 'Kâtip', 'k-title'));
      box.appendChild(head);
      for (const [page, label] of PAGE_LINKS) box.appendChild(button(doc, label, () => env.openPage(page)));
      shadow.appendChild(box);
      return {};
    };

    build.homeStrip = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = wrap(shadow, ctx, 'k-strip');
      box.appendChild(textOf(doc, 'Kâtip', 'k-title'));
      const counts = doc.createElement('span');
      counts.setAttribute('class', 'k-wrap-in');
      box.appendChild(counts);
      box.appendChild(button(doc, 'Tüm davaları listele ve indir…', () => env.openPage('queue')));
      for (const [page, label] of PAGE_LINKS.slice(0, 5)) box.appendChild(button(doc, label, () => env.openPage(page)));
      const update = async () => {
        const c = await env.counts().catch(() => null);
        const t = c && c.totals ? c.totals : null;
        counts.replaceChildren();
        if (!t) return;
        if (t.watchDue) counts.appendChild(badge(doc, `Süresi dolan takip: ${fmt(t.watchDue)}`, 'warn'));
        if (t.newCases) counts.appendChild(badge(doc, `Yeni evrakı olan dava: ${fmt(t.newCases)}`, 'new'));
        if (t.remindersDue) counts.appendChild(badge(doc, `Zamanı gelen hatırlatma: ${fmt(t.remindersDue)}`, 'warn'));
      };
      update();
      const view = { update };
      views.add(view);
      return view;
    };

    const queryBar = (kind) => (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = wrap(shadow, ctx, 'k-strip');
      box.appendChild(button(doc, kind === 'danistay' ? 'Danıştay’daki bütün davaları indir…' : 'Bütün davaları listele ve indir…', () => env.openPage('queue')));
      box.appendChild(button(doc, 'Dava listesini takip et…', () => env.openPage('watch', { hash: '#liste' })));
      return {};
    };
    build.queryDosya = queryBar('dosya');
    build.queryDanistay = queryBar('danistay');

    build.caseBar = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = wrap(shadow, ctx);
      const buttons = {
        download: button(doc, 'Tümünü indir', () => run('download'), { primary: true }),
        onlyNew: button(doc, 'Yalnızca yenileri indir', () => run('onlyNew')),
        select: button(doc, 'Seçerek indir…', () => run('select')),
        watch: button(doc, 'Davayı takip et', () => run('watch')),
        sync: button(doc, 'Eşitle…', () => run('sync')),
        index: button(doc, 'Dizini aç', () => run('index'))
      };
      for (const b of Object.values(buttons)) box.appendChild(b);
      const state = doc.createElement('span');
      const line = doc.createElement('span');
      box.append(state, line);
      const say = message(doc, line);
      async function run(name) {
        say('');
        try {
          const text = await env.act(name);
          if (text) say(text);
        } catch (err) {
          say((err && err.message) || String(err), 'error');
        }
        update();
      }
      async function update() {
        const c = await env.caseNow().catch(() => null);
        const on = Boolean(c && c.caseHash);
        const busy = Boolean(c && c.busy);
        for (const b of Object.values(buttons)) b.disabled = !on || busy;
        buttons.onlyNew.hidden = !(c && c.newCount > 0);
        if (c && c.newCount > 0) onlyNewLabel(buttons.onlyNew, c.newCount, c.newAbout);
        buttons.watch.hidden = Boolean(c && c.watched);
        buttons.index.hidden = !(c && c.canIndex);
        state.replaceChildren();
        if (c && c.watched) state.appendChild(badge(doc, 'Takipte'));
        if (c && c.downloadedAt) state.appendChild(badge(doc, `İndirildi: ${new Date(c.downloadedAt).toLocaleDateString('tr-TR')}`));
        if (busy) state.appendChild(badge(doc, 'Kâtip çalışıyor', 'warn'));
      }
      update();
      const view = { update };
      views.add(view);
      return view;
    };

    // Kâtip's tabs and their pane: the pane shows a page of the extension in a frame (notes and
    // reminders are opened only there). A tab of the portal clicked closes the pane.
    let pane = null;
    let paneKind = '';
    const tabButtons = new Set();
    // One of the portal's own tabs clicked: Kâtip's pane closes (the portal shows its tab)
    if (typeof env.onPortalTab === 'function') env.onPortalTab(() => { if (paneKind) showPane(paneKind); });
    function showPane(kind) {
      paneKind = paneKind === kind ? '' : kind;
      for (const t of tabButtons) t.setAttribute('aria-selected', t.getAttribute('data-k') === paneKind ? 'true' : 'false');
      if (pane) pane.show(paneKind);
    }

    build.caseTabs = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      for (const [kind, label] of [['notlar', 'Notlar'], ['hatirlaticilar', 'Hatırlatıcılar']]) {
        const t = doc.createElement('button');
        t.type = 'button';
        t.setAttribute('class', 'k-tab');
        t.setAttribute('data-k', kind);
        t.setAttribute('role', 'tab');
        t.setAttribute('aria-selected', paneKind === kind ? 'true' : 'false');
        t.title = ns.portal && ns.portal.additions ? ns.portal.additions.MARK_TEXT : '';
        t.append(ctx.mark(), doc.createTextNode(label));
        t.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (!ns.portalElements.byUser(e)) return; if (gone()) tellGone(doc, t); else showPane(kind); });
        tabButtons.add(t);
        shadow.appendChild(t);
      }
      return {};
    };

    build.casePane = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = doc.createElement('div');
      box.setAttribute('class', 'k-pane');
      box.hidden = true;
      const head = doc.createElement('div');
      head.setAttribute('class', 'k-pane-head');
      const title = textOf(doc, '', 'k-title');
      head.append(ctx.mark(), title, button(doc, 'Kapat', () => showPane('')));
      const frame = doc.createElement('iframe');
      frame.title = 'Kâtip';
      box.append(head, frame);
      shadow.appendChild(box);
      pane = {
        show(kind) {
          box.hidden = !kind;
          if (!kind) return;
          title.textContent = kind === 'notlar' ? 'Kâtip: notlar' : 'Kâtip: hatırlatıcılar';
          const url = env.frameUrl(kind);
          if (frame.getAttribute('src') !== url) frame.setAttribute('src', url);
        }
      };
      if (paneKind) pane.show(paneKind);
      return {};
    };

    /*
     * The result list (Dosya Sorgulama, Danıştay): in every row a box to choose the case, its states
     * (Takipte, İndirildi — when, +N new, notes, reminders) and Kâtip's menu; above the list what is
     * done with the chosen ones. The choice is kept while the list stays (its pages included) and is
     * cleared with a new query. A row's case is read by the portal layer (caseList.caseOfListRow).
     */
    const picked = new Map(); // h -> case of the row
    const rowViews = new Set();
    let barView = null;
    const pickedChanged = () => { if (barView) barView.update(); };
    // The rows drawn now (a page of the list left behind is forgotten; its choice stays)
    const liveRows = () => {
      for (const v of [...rowViews]) if (!v.onPage()) rowViews.delete(v);
      dropGone();
      return [...rowViews];
    };

    build.listRow = (shadow, anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = wrap(shadow, ctx, 'k-row');
      const pick = doc.createElement('input');
      pick.type = 'checkbox';
      pick.setAttribute('class', 'k-pick');
      pick.setAttribute('aria-label', 'Kâtip: bu davayı seç');
      pick.setAttribute('data-k-act', 'Dava kutusu');
      pick.disabled = true;
      ns.portalElements.onlyByUser(pick);
      pick.addEventListener('click', (e) => e.stopPropagation());
      const states = doc.createElement('span');
      states.setAttribute('class', 'k-wrap-in');
      const menu = doc.createElement('span');
      menu.setAttribute('class', 'k-rowmenu');
      menu.hidden = true;
      const toggle = button(doc, 'Kâtip ▾', () => {
        menu.hidden = !menu.hidden;
        toggle.setAttribute('aria-expanded', String(!menu.hidden));
      });
      toggle.setAttribute('aria-expanded', 'false');
      toggle.disabled = true;
      const line = doc.createElement('span');
      box.append(pick, states, toggle, menu, line);
      const say = message(doc, line);
      let row = null;
      let c = null;

      const items = {
        download: button(doc, 'İndir', () => run('download')),
        select: button(doc, 'Seçerek indir…', () => run('select')),
        onlyNew: button(doc, 'Yalnızca yenileri indir', () => run('onlyNew')),
        watch: button(doc, 'Takip et', () => run('watch')),
        unwatch: button(doc, 'Takibi bırak', () => run('unwatch')),
        note: button(doc, 'Not ekle…', () => run('note')),
        reminder: button(doc, 'Hatırlatıcı ekle…', () => run('reminder')),
        index: button(doc, 'Dizini aç', () => run('index')),
        sync: button(doc, 'Eşitle…', () => run('sync'))
      };
      for (const b of Object.values(items)) menu.appendChild(b);

      async function run(name) {
        say('');
        try {
          const text = await env.listAct(name, [row], anchor);
          if (text) say(text);
          menu.hidden = true;
        } catch (err) {
          say((err && err.message) || String(err), 'error');
        }
        env.forget([row.h]);
        update();
      }

      pick.addEventListener('change', () => {
        if (!row) return;
        if (pick.checked) picked.set(row.h, row);
        else picked.delete(row.h);
        pickedChanged();
      });

      async function update() {
        if (!row) return;
        pick.checked = picked.has(row.h);
        c = await env.rowCounts(row.h).catch(() => null);
        const info = env.listInfo();
        states.replaceChildren();
        if (c && c.watched) states.appendChild(badge(doc, 'Takipte'));
        if (c && c.downloadedAt) states.appendChild(badge(doc, `İndirildi: ${new Date(c.downloadedAt).toLocaleDateString('tr-TR')}`));
        if (c && c.newCount > 0) states.appendChild(badge(doc, `+${fmt(c.newCount)} yeni`, 'new'));
        if (c && c.notes > 0) states.appendChild(badge(doc, `${fmt(c.notes)} not`));
        if (c && c.reminders > 0) states.appendChild(badge(doc, `${fmt(c.reminders)} hatırlatıcı`));
        const downloaded = Boolean(c && c.downloadedAt);
        items.onlyNew.hidden = !downloaded;
        // (A check of the watch counts the attachments as the portal announces them.)
        onlyNewLabel(items.onlyNew, c && c.newCount > 0 ? c.newCount : 0, true);
        items.watch.hidden = Boolean(c && c.watched);
        items.unwatch.hidden = !(c && c.watched);
        items.index.hidden = !downloaded;
        for (const b of Object.values(items)) b.disabled = info.busy;
      }

      env.rowCase(anchor).then((r) => {
        row = r;
        if (!row) return;
        pick.disabled = false;
        toggle.disabled = false;
        update();
      }).catch(() => {});
      const view = { update, onPage: () => !shadow.host || shadow.host.isConnected, get row() { return row; }, set(on) { if (!row) return; if (on) picked.set(row.h, row); else picked.delete(row.h); pick.checked = on; } };
      rowViews.add(view);
      return view;
    };

    build.listBar = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      // A list drawn anew (another query): what was chosen in the earlier one goes
      picked.clear();
      const box = wrap(shadow, ctx, 'k-strip');
      const count = textOf(doc, '', 'k-text');
      const buttons = {
        all: button(doc, 'Görünenlerin tümünü seç', () => { for (const v of liveRows()) v.set(true); pickedChanged(); }),
        none: button(doc, 'Seçimi kaldır', () => { for (const v of liveRows()) v.set(false); picked.clear(); pickedChanged(); }),
        download: button(doc, 'Seçilenleri indir', () => run('download'), { primary: true }),
        watch: button(doc, 'Seçilenleri takip et', () => run('watch')),
        hide: button(doc, 'Seçilenleri gizle…', () => run('hide'))
      };
      box.append(textOf(doc, 'Kâtip', 'k-title'), count, ...Object.values(buttons));
      const line = doc.createElement('span');
      box.appendChild(line);
      const say = message(doc, line);
      async function run(name) {
        say('');
        const rows = [...picked.values()];
        try {
          const text = await env.listAct(name, rows, null);
          if (text) say(text);
        } catch (err) {
          say((err && err.message) || String(err), 'error');
        }
        env.forget(rows.map((r) => r.h));
        for (const v of liveRows()) v.update();
        update();
      }
      function update() {
        const info = env.listInfo();
        const n = picked.size;
        count.textContent = n ? `${fmt(n)} dava seçildi` : 'Satırlardaki kutularla dava seçilebilir.';
        buttons.download.textContent = n ? `Seçilenleri indir (${fmt(n)})` : 'Seçilenleri indir';
        for (const k of ['download', 'watch', 'hide']) buttons[k].disabled = !n || info.busy;
        // Dosya Gizleme has no Danıştay: its cases cannot be hidden on the portal
        buttons.hide.hidden = info.menu === 'danistay';
      }
      update();
      // The portal leaves the bar where it is when it draws the list of another query
      const anchorRenewed = () => {
        picked.clear();
        for (const v of liveRows()) v.update();
        say('');
        update();
      };
      barView = { update, anchorRenewed };
      views.add(barView);
      return barView;
    };

    /*
     * The Evrak tab: above the tree the choice (all, new, none, by type — as on the Açık dava page) and
     * “Seçilenleri indir”; after every document a box, its marks (Yeni, İndirildi, notes) and “Not
     * ekle”. Only rows whose identity is certain get them (env.evrakRows); the choice is kept while the
     * same case stays open, across the tree's pages.
     */
    const evrakPicked = new Map(); // h -> document
    let evrakCase = '';
    const docViews = new Set();
    let evrakBarView = null;
    // What the bar's last work told ({ caseHash, text, tone, at }). The bar is taken away while Kâtip
    // works in the tab and drawn anew after it: the outcome is shown on the bar drawn then (same case,
    // for a while), not lost with the one that started the work.
    let evrakTold = null;
    const TOLD_MS = 2 * 60 * 1000;
    const evrakChanged = () => {
      for (const v of [...docViews]) if (!v.onPage()) docViews.delete(v);
      dropGone();
      for (const v of docViews) v.sync();
      if (evrakBarView) evrakBarView.sync();
    };
    const sameCase = (caseHash) => {
      if (caseHash && caseHash !== evrakCase) {
        evrakCase = caseHash;
        evrakPicked.clear();
      }
    };
    /** A main document chosen with the attachments shown with it (as on the Açık dava page). */
    const pickDoc = (doc, on, docs) => {
      const hs = [doc, ...(doc.isAttachment ? [] : docs.filter((d) => d.parentH === doc.h))];
      for (const d of hs) {
        if (on) evrakPicked.set(d.h, d);
        else evrakPicked.delete(d.h);
      }
    };
    function openPane(kind) {
      if (paneKind !== kind) showPane(kind);
    }

    build.evrakDoc = (shadow, anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = wrap(shadow, ctx, 'k-doc');
      box.hidden = true;
      const pick = doc.createElement('input');
      pick.type = 'checkbox';
      pick.setAttribute('class', 'k-pick');
      pick.setAttribute('data-k-act', 'Evrak kutusu');
      ns.portalElements.onlyByUser(pick);
      pick.addEventListener('click', (e) => e.stopPropagation());
      const states = doc.createElement('span');
      states.setAttribute('class', 'k-wrap-in');
      const noteBtn = button(doc, 'Not ekle', () => note(), { title: 'Bu evraka not, dava penceresindeki Kâtip “Notlar” sekmesinde yazılır.' });
      const line = doc.createElement('span');
      box.append(pick, states, noteBtn, line);
      const say = message(doc, line);
      let d = null;
      let all = [];
      let caseHash = '';
      async function note() {
        say('');
        openPane('notlar');
        try {
          const text = await env.evrakAct('note', [d], caseHash);
          if (text) say(text);
        } catch (err) {
          say((err && err.message) || String(err), 'error');
        }
      }
      pick.addEventListener('change', () => {
        if (!d) return;
        pickDoc(d, pick.checked, all);
        evrakChanged();
      });
      function sync() {
        if (!d) return;
        pick.checked = evrakPicked.has(d.h);
        const kids = all.filter((x) => x.parentH === d.h);
        const n = kids.filter((x) => evrakPicked.has(x.h)).length;
        pick.indeterminate = !d.isAttachment && kids.length > 0 && (pick.checked ? n < kids.length : n > 0);
        const busy = env.evrakInfo().busy;
        pick.disabled = busy;
        noteBtn.disabled = busy;
      }
      async function update() {
        const rows = await env.evrakRows().catch(() => null);
        d = await env.evrakDocOf(anchor).catch(() => null);
        // A row whose identity is not certain shows nothing: no mark, no box
        box.hidden = !d;
        if (!d || !rows) return;
        sameCase(rows.caseHash);
        caseHash = rows.caseHash;
        all = rows.docs;
        pick.setAttribute('aria-label', `Kâtip: ${d.label || 'evrak'} seç`);
        states.replaceChildren();
        if (d.isNew) states.appendChild(badge(doc, 'Yeni', 'new'));
        if (d.done) states.appendChild(badge(doc, 'İndirildi'));
        if (d.notes > 0) states.appendChild(badge(doc, `${fmt(d.notes)} not`));
        sync();
      }
      update();
      const view = { update, sync, onPage: () => !shadow.host || shadow.host.isConnected };
      docViews.add(view);
      views.add(view);
      return view;
    };

    build.evrakBar = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = wrap(shadow, ctx, 'k-strip');
      const count = textOf(doc, '', 'k-text');
      const types = doc.createElement('select');
      types.setAttribute('class', 'k-select');
      types.setAttribute('aria-label', 'Kâtip: türe göre seç');
      types.setAttribute('data-k-act', 'Türe göre seç');
      const buttons = {
        all: button(doc, 'Tümünü seç', () => choose((ds) => ds.filter((x) => !x.isAttachment))),
        fresh: button(doc, 'Yenileri seç', () => chooseNew()),
        none: button(doc, 'Seçimi kaldır', () => { evrakPicked.clear(); evrakChanged(); }),
        download: button(doc, 'Seçilenleri indir', () => run('download', [...evrakPicked.values()]), { primary: true }),
        read: button(doc, 'Evrak listesini oku', () => run('read', []), { title: 'Bütün sayfalar okunur (portalda sayfalar sırayla açılır); ardından evraklar işaretlenir.' })
      };
      const note = textOf(doc, '', 'k-text');
      const line = doc.createElement('span');
      box.append(textOf(doc, 'Kâtip', 'k-title'), count, buttons.all, buttons.fresh, types, buttons.none, buttons.download, note, buttons.read, line);
      const say = message(doc, line);
      let rows = null;
      let view = null;
      // The last outcome, when it is of the case shown here
      function showTold() {
        const t = evrakTold;
        if (t && rows && t.caseHash === rows.caseHash && Date.now() - t.at < TOLD_MS) say(t.text, t.tone);
      }
      function tell(caseHash, text, tone = '') {
        evrakTold = text ? { caseHash, text, tone, at: Date.now() } : null;
        say(text, tone);
        if (evrakBarView && evrakBarView !== view) evrakBarView.showTold();
      }
      // Every document of the page that is new is chosen, with its attachments when they are new too
      function chooseNew() {
        if (!rows) return;
        for (const d of rows.docs) if (d.isNew) evrakPicked.set(d.h, d);
        evrakChanged();
      }
      function choose(pickMains) {
        if (!rows) return;
        for (const d of pickMains(rows.docs)) pickDoc(d, true, rows.docs);
        evrakChanged();
      }
      types.addEventListener('change', () => {
        const t = types.value;
        types.value = '';
        // (Its value starts with a letter: documents of no known type can be chosen too)
        if (t) choose((ds) => ds.filter((x) => !x.isAttachment && `t${String(x.type || '')}` === t));
      });
      async function run(name, docs) {
        const forCase = rows ? rows.caseHash : '';
        tell(forCase, '');
        try {
          const text = await env.evrakAct(name, docs, forCase);
          if (text) tell(forCase, text);
          if (name === 'download' && text) { evrakPicked.clear(); evrakChanged(); }
        } catch (err) {
          tell(forCase, (err && err.message) || String(err), 'error');
        }
        update();
      }
      function sync() {
        const busy = env.evrakInfo().busy;
        let main = 0;
        let att = 0;
        for (const d of evrakPicked.values()) {
          if (d.isAttachment) att += 1;
          else main += 1;
        }
        const n = main + att;
        count.textContent = n ? `${fmt(n)} evrak seçildi (${fmt(main)} ana evrak, ${fmt(att)} ek)` : 'Seçili evrak yok';
        buttons.download.textContent = n ? `Seçilenleri indir (${fmt(n)})` : 'Seçilenleri indir';
        buttons.download.disabled = !n || busy;
        const has = Boolean(rows && rows.docs.length);
        for (const k of ['all', 'none']) buttons[k].disabled = !has || busy;
        buttons.fresh.disabled = !(rows && rows.docs.some((d) => d.isNew)) || busy;
        types.disabled = !has || busy;
        buttons.read.disabled = busy;
      }
      async function update() {
        rows = await env.evrakRows().catch(() => null);
        if (rows) sameCase(rows.caseHash);
        const list = rows ? rows.docs : [];
        const kinds = ns.selection && ns.selection.listDocumentTypes ? ns.selection.listDocumentTypes(list) : [];
        types.replaceChildren();
        const first = doc.createElement('option');
        first.value = '';
        first.textContent = 'Türe göre seç…';
        types.appendChild(first);
        for (const k of kinds) {
          const o = doc.createElement('option');
          o.value = `t${k.type || ''}`;
          o.textContent = `${k.type || 'Türü bilinmeyen'} (${fmt(k.count)})`;
          types.appendChild(o);
        }
        // Why rows have no marks: the tree has more pages than were read, or folders not filled yet
        const why = !rows ? '' : rows.reason === 'pages'
          ? 'Evrak listesi birden çok sayfada; aynı bilgili evraklar başka sayfalarda da olabileceği için evraklar, liste bir kez okunduktan sonra işaretlenir.'
          : rows.reason === 'lazy' ? 'Ağaçta henüz açılmamış klasörler var; evraklar, liste okunduktan sonra işaretlenir.' : '';
        // The boxes are those of the page on screen; what is chosen stays when another page is opened
        const pages = rows && !why && rows.totalPages > 1 ? `Sayfa ${fmt(rows.page)} / ${fmt(rows.totalPages)}: seçme düğmeleri bu sayfadaki evrakları seçer; seçim öteki sayfalara geçince korunur.` : '';
        buttons.all.textContent = pages ? 'Bu sayfadakileri seç' : 'Tümünü seç';
        buttons.fresh.textContent = pages ? 'Bu sayfadaki yenileri seç' : 'Yenileri seç';
        note.textContent = why || pages;
        note.hidden = !(why || pages);
        buttons.read.hidden = !why;
        sync();
        showTold();
      }
      view = { update, sync, showTold };
      evrakBarView = view;
      update();
      views.add(view);
      return view;
    };

    // A row of Duruşma Sorgulama: its calendar file and a reminder the day before (on Kâtip's pages)
    build.hearingRow = (shadow, anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const doc = ctx.doc;
      const box = wrap(shadow, ctx);
      const line = doc.createElement('span');
      const say = message(doc, line);
      const run = async (name) => {
        say('');
        try {
          const text = await env.hearingAct(name, anchor);
          if (text) say(text);
        } catch (err) {
          say((err && err.message) || String(err), 'error');
        }
      };
      box.append(
        button(doc, 'Takvime ekle', () => run('ics'), { title: 'Bu duruşma takvim dosyası (.ics) olarak kaydedilir.' }),
        button(doc, 'Hatırlatıcı oluştur…', () => run('reminder'), { title: 'Duruşmadan bir gün önce 09:00 için; kaydetmeden önce değiştirilebilir.' }),
        line
      );
      return {};
    };

    build.hearingBar = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const box = wrap(shadow, ctx, 'k-strip');
      box.appendChild(button(ctx.doc, 'Kâtip ile bütün duruşmaları sorgula…', () => env.openPage('hearings')));
      box.appendChild(textOf(ctx.doc, 'Seçilen dönem 30 günlük parçalarla sorgulanır; sonuç takvim (.ics), Excel, CSV ya da metin olarak kaydedilebilir.'));
      return {};
    };

    const hideBar = (shadow, _anchor, ctx) => {
      shadow.querySelector('style').textContent += EXTRA_CSS;
      const box = wrap(shadow, ctx, 'k-strip');
      box.appendChild(button(ctx.doc, 'Kâtip ile birden çok dava dosyasını gizle ya da gizliliğini kaldır…', () => env.openPage('hidden')));
      box.appendChild(textOf(ctx.doc, 'Seçilen dosyalar için tek onay istenir; portalın soruları onaydan sonra Kâtip tarafından yanıtlanır.'));
      return {};
    };
    build.hideBar = hideBar;
    build.hiddenBar = hideBar;

    /** What the additions show may have changed (a note saved, a run ended): they draw it again. */
    function refresh() {
      dropGone();
      for (const v of [...views]) {
        try { v.update(); } catch { views.delete(v); }
      }
    }

    return { build, refresh, css };
  }

  ns.portalItems = { create, button: plainButton, badge, wrap, GONE_TEXT };
})(typeof globalThis !== 'undefined' ? globalThis : self);
