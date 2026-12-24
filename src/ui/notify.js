/**
 * What is told to the user on Kâtip's pages, in three ways:
 *  - in place: beside the field it is about (the page's own .notice); it stays until it is put right;
 *  - the result of a button: a card at the top of the window, seen however far the page is scrolled;
 *  - an event of a work in a UYAP tab: the same card, on every open page (shared/work-order.js notes).
 *
 * A success ('ok') or an information ('info') goes away by itself, later when it is long, never while the
 * pointer or the focus is on it; a warning or an error stays until it is closed. The new result of an
 * action takes the place of its last one (key); at most MAX_SHOWN are shown, the others are counted.
 * A card never takes the focus, and waits while a question is open over the page. What was told is
 * kept in the browser's session (İşler: “Son bildirimler”), except a line that names a case.
 */
(function initNotify(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const MAX_SHOWN = 3;
  const BASE_MS = 6000;
  const LONGEST_MS = 15000;
  // Read without hurry: this many characters fit in the base time, each one more adds a little
  const BASE_CHARS = 60;
  const CHAR_MS = 60;
  const ICONS = { ok: 'sec', info: 'bilgi', warn: 'uyari', error: 'uyari' };

  /** How long a card stays; 0: until it is closed. */
  function lifeOf(tone, text) {
    if (tone !== 'ok' && tone !== 'info') return 0;
    return Math.min(LONGEST_MS, BASE_MS + Math.max(0, String(text || '').length - BASE_CHARS) * CHAR_MS);
  }

  const api = { lifeOf, BASE_MS, LONGEST_MS, MAX_SHOWN };
  ns.notify = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (!root.document) return;

  const doc = root.document;
  const cards = new Map(); // key → { el, note, timer, left, since }
  let region = null;
  let all = false; // “+2 bildirim daha” pressed: every card is shown
  let nextKey = 0;

  const questionOpen = () => Boolean(doc.querySelector('dialog[open]'));

  function ensureRegion() {
    if (region && region.isConnected) return region;
    region = doc.createElement('div');
    region.className = 'toasts';
    region.setAttribute('role', 'region');
    region.setAttribute('aria-label', 'Bildirimler');
    doc.body.append(region);
    return region;
  }

  function layout() {
    if (!cards.size) all = false;
    if (!cards.size && !region) return;
    const box = ensureRegion();
    box.hidden = questionOpen() || !cards.size;
    const list = [...cards.values()].reverse();
    list.forEach((c, i) => { c.el.hidden = !all && i >= MAX_SHOWN; });
    let more = box.querySelector('.toast-more');
    const rest = all ? 0 : Math.max(0, list.length - MAX_SHOWN);
    if (!rest) {
      if (more) more.remove();
    } else {
      if (!more) {
        more = doc.createElement('button');
        more.type = 'button';
        more.className = 'btn btn-secondary btn-sm toast-more';
        more.addEventListener('click', () => { all = true; layout(); });
      }
      more.textContent = `+${rest} bildirim daha`;
      box.append(more);
    }
    for (const c of cards.values()) run(c);
  }

  /** The time of a card goes on only while it can be read. */
  function run(c) {
    const seen = !region.hidden && !c.el.hidden && !c.held;
    if (!seen) {
      if (c.timer) {
        clearTimeout(c.timer);
        c.timer = null;
        c.left = Math.max(1500, c.left - (Date.now() - c.since));
      }
      return;
    }
    if (c.timer || !c.left) return;
    c.since = Date.now();
    c.timer = setTimeout(() => close(c.key), c.left);
  }

  function close(key, replaced = false) {
    const c = cards.get(key);
    if (!c) return;
    clearTimeout(c.timer);
    clearInterval(c.ticker);
    cards.delete(key);
    c.el.remove();
    if (c.note.onClose && !replaced) c.note.onClose();
    layout();
  }

  /**
   * Shows a card: { text, tone: 'ok' | 'info' | 'warn' | 'error', key, action: { label, run }, detail(now)
   * (a line that changes, asked every second), kept: the line for “Son bildirimler” (default: text;
   * false: none), onClose }. Returns { close }.
   */
  function show(note) {
    const tone = ICONS[note.tone] ? note.tone : 'info';
    const key = note.key || `n${(nextKey += 1)}`;
    const before = cards.get(key);
    if (before) {
      clearTimeout(before.timer);
      clearInterval(before.ticker);
      cards.delete(key);
      before.el.remove();
    }
    const el = doc.createElement('div');
    el.className = 'toast';
    el.dataset.tone = tone;
    el.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    el.innerHTML = ns.shell.icon(ICONS[tone]);
    const body = doc.createElement('div');
    body.className = 'toast-body';
    const p = doc.createElement('p');
    p.textContent = note.text;
    body.append(p);
    const c = { key, el, note, timer: null, ticker: null, left: note.detail ? 0 : lifeOf(tone, note.text), since: 0, held: false };
    if (note.detail) {
      const line = doc.createElement('p');
      line.className = 'toast-detail';
      // The countdown is not read out every second
      line.setAttribute('aria-live', 'off');
      const tick = () => { line.textContent = note.detail(Date.now()) || ''; };
      tick();
      c.ticker = setInterval(tick, 1000);
      body.append(line);
    }
    if (note.action) {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'link';
      b.textContent = note.action.label;
      b.addEventListener('click', () => { close(key); note.action.run(); });
      body.append(b);
    }
    const x = doc.createElement('button');
    x.type = 'button';
    x.className = 'btn btn-quiet btn-icon toast-close';
    x.setAttribute('aria-label', 'Bildirimi kapat');
    x.innerHTML = ns.shell.icon('kapat');
    x.addEventListener('click', () => close(key));
    el.append(body, x);
    const hold = (on) => { c.held = on; run(c); };
    el.addEventListener('pointerenter', () => hold(true));
    el.addEventListener('pointerleave', () => hold(el.contains(doc.activeElement)));
    el.addEventListener('focusin', () => hold(true));
    el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget)) hold(el.matches(':hover')); });
    cards.set(key, c);
    ensureRegion().prepend(el);
    layout();
    const kept = note.kept === undefined ? note.text : note.kept;
    if (kept) chrome.runtime.sendMessage({ type: ns.MSG.WORK_NOTE, tone, text: String(kept) }).catch(() => {});
    return { close: () => close(key) };
  }

  /** Whether an element is wholly in the part of the page that is seen. */
  function inView(el) {
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top >= 0 && r.bottom <= root.innerHeight;
  }

  /**
   * The result of a button, told in the page's own line `el` and as a card. The line of a success goes
   * away with its card (read later, it would tell of a state long changed); a warning or an error stays
   * in both. An empty text clears both. options: { away: true: a card only when the line is out of
   * view, kept, action, stay: true: the line stays (it holds what is to be done next) }.
   */
  function result(el, text, tone = 'info', options = {}) {
    const key = `line:${el.id}`;
    el.textContent = text || '';
    el.dataset.tone = tone === 'ok' ? 'info' : tone;
    el.hidden = !text;
    card(el, key, text, tone, options);
  }

  /** The card of a line the page has already filled itself. */
  function card(el, key, text, tone, options) {
    close(key, true);
    if (!text) return;
    const show1 = () => {
      const shown = el.textContent;
      if (el.hidden || !shown) return;
      if (options.away && inView(el)) return;
      show({
        text, tone, key, kept: options.kept, action: options.action,
        onClose: () => {
          const gone = tone === 'ok' || (tone === 'info' && !options.away);
          if (gone && !options.stay && el.textContent === shown) el.hidden = true;
        }
      });
    };
    // Where the line stands is known once the page is drawn again
    if (options.away) setTimeout(show1, 60);
    else show1();
  }

  doc.addEventListener('close', () => layout(), true);
  if (root.MutationObserver) {
    const watchDialogs = () => new MutationObserver(() => { if (cards.size) layout(); }).observe(doc.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    if (doc.body) watchDialogs();
    else doc.addEventListener('DOMContentLoaded', watchDialogs, { once: true });
  }

  Object.assign(api, { show, close, result, card: (el, text, tone, options = {}) => card(el, `line:${el.id}`, text, tone, options), inView });
})(typeof globalThis !== 'undefined' ? globalThis : self);
