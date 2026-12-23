/**
 * Helpers for working with the elements of the portal's page: visibility, text, waiting, clicks.
 * Nothing here knows a particular screen (see definitions.js for those).
 */
(function initPortalDom(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const portal = (ns.portal = ns.portal || {});

  const EXT_IGNORE_ATTR = 'data-uyap-dl-ext';

  /**
   * Waits ms milliseconds. While a job runs, the wait is ended by the background service worker
   * (ns.scheduleWake, installed by content-main.js): Chrome slows the timers of a tab that stays
   * hidden for minutes down to about one per minute, which would stall a long download.
   */
  function scheduleTimer(ms, cb) {
    if (typeof ns.scheduleWake === 'function') return ns.scheduleWake(ms, cb);
    const t = setTimeout(cb, ms);
    return () => clearTimeout(t);
  }

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('İşlem durduruldu.', 'AbortError'));
        return;
      }
      const cancel = scheduleTimer(ms, () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      });
      function onAbort() {
        cancel();
        reject(new DOMException('İşlem durduruldu.', 'AbortError'));
      }
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  function normTr(text) {
    return String(text || '')
      .normalize('NFC')
      .replace(/\s+/g, ' ')
      .trim()
      .toLocaleLowerCase('tr-TR');
  }

  /** Text of an element in one line. */
  function lineText(el) {
    return String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
  }

  function isExtensionOwnedElement(el) {
    return Boolean(el && typeof el.closest === 'function' && el.closest(`[${EXT_IGNORE_ATTR}]`));
  }

  /**
   * The opacity an element is fading to, or null when it is not fading. Chrome's animation clock
   * stands still in a tab reloaded while hidden (measured: the timeline stays at 0 until the tab is
   * looked at), so a window the portal has opened there keeps opacity 0 although it is open.
   */
  function fadingTo(el, doc) {
    if (!doc.hidden || typeof el.getAnimations !== 'function') return null;
    for (const anim of el.getAnimations()) {
      const frames = anim.effect && typeof anim.effect.getKeyframes === 'function' ? anim.effect.getKeyframes() : [];
      const last = frames[frames.length - 1];
      if (last && last.opacity !== undefined) return Number.parseFloat(last.opacity);
    }
    return null;
  }

  function isElementVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    if (isExtensionOwnedElement(el)) return false;

    const win = el.ownerDocument ? el.ownerDocument.defaultView : window;
    if (!win) return false;

    let cur = el;
    while (cur && cur.nodeType === 1) {
      if (cur.hasAttribute('hidden')) return false;
      const style = win.getComputedStyle(cur);
      if (!style) return false;
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (Number.parseFloat(style.opacity) === 0 && !(fadingTo(cur, el.ownerDocument) > 0)) return false;
      cur = cur.parentElement;
    }

    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findDirectChildByPredicate(parent, predicate) {
    if (!parent || !parent.children) return null;
    for (let i = 0; i < parent.children.length; i += 1) {
      const child = parent.children[i];
      if (predicate(child)) return child;
    }
    return null;
  }

  function findDirectChildrenByTag(parent, tagNamesUpperSet) {
    const out = [];
    if (!parent || !parent.children) return out;
    for (let i = 0; i < parent.children.length; i += 1) {
      const child = parent.children[i];
      if (tagNamesUpperSet.has(child.tagName)) {
        out.push(child);
      }
    }
    return out;
  }

  /** Whether an element has one of the classes. */
  function hasAnyClass(el, classes) {
    return Boolean(el && el.classList && classes.some((c) => el.classList.contains(c)));
  }

  /** The first value an element has among the attributes, or ''. */
  function firstAttribute(el, names) {
    if (!el) return '';
    for (const name of names) {
      const value = el.getAttribute(name);
      if (value) return value;
    }
    return '';
  }

  function hasAnyAttribute(el, names) {
    return names.some((name) => el.hasAttribute(name));
  }

  /** The first element found by one of the selectors, or null. */
  function queryFirst(scope, selectors) {
    for (const sel of selectors) {
      const el = scope.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  /** A click on an empty place of the page: closes a floating menu. */
  function clickNeutral(el) {
    for (const type of ['mousedown', 'mouseup', 'click']) {
      el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
    }
  }

  function dispatchMouseClickSequence(targetEl, hoverAncestors = []) {
    if (!targetEl) return;
    const ownerDoc = targetEl.ownerDocument || document;
    const win = ownerDoc.defaultView || window;
    const rect = targetEl.getBoundingClientRect();
    const cx = Math.round(rect.left + Math.max(2, rect.width / 2));
    const cy = Math.round(rect.top + Math.max(2, rect.height / 2));

    const mouseInit = {
      bubbles: true,
      cancelable: true,
      view: win,
      clientX: cx,
      clientY: cy,
      screenX: cx,
      screenY: cy,
      button: 0
    };

    // 1. Hover / focus sequence (required by b-m-mpanel, jquery.ui.menu, jeegoocontext, EasyUI)
    for (const anc of hoverAncestors) {
      if (anc && anc.nodeType === 1) {
        anc.dispatchEvent(new MouseEvent('mouseenter', { ...mouseInit, bubbles: false }));
      }
    }
    if (typeof PointerEvent === 'function') {
      targetEl.dispatchEvent(new PointerEvent('pointerover', { ...mouseInit, composed: true }));
      targetEl.dispatchEvent(new PointerEvent('pointerenter', { ...mouseInit, bubbles: false }));
    }
    targetEl.dispatchEvent(new MouseEvent('mouseover', mouseInit));
    targetEl.dispatchEvent(new MouseEvent('mouseenter', { ...mouseInit, bubbles: false }));

    // 2. Press & release sequence
    if (typeof PointerEvent === 'function') {
      targetEl.dispatchEvent(new PointerEvent('pointerdown', { ...mouseInit, buttons: 1, composed: true }));
    }
    targetEl.dispatchEvent(new MouseEvent('mousedown', { ...mouseInit, buttons: 1, detail: 1 }));

    if (typeof PointerEvent === 'function') {
      targetEl.dispatchEvent(new PointerEvent('pointerup', { ...mouseInit, buttons: 0, composed: true }));
    }
    targetEl.dispatchEvent(new MouseEvent('mouseup', { ...mouseInit, buttons: 0, detail: 1 }));

    // 3. Click activation (native .click() for links/buttons/inputs; coordinate MouseEvent for div/span/li/td)
    if (targetEl.tagName === 'A' || targetEl.tagName === 'BUTTON' || targetEl.tagName === 'INPUT') {
      targetEl.click();
    } else {
      targetEl.dispatchEvent(new MouseEvent('click', { ...mouseInit, buttons: 0, detail: 1 }));
    }
  }

  /**
   * A reading of the page that is made once for everyone who asks in the same turn of the page: the
   * value is kept until the page gets its next turn (a message port is not slowed down in a hidden tab,
   * as a timer is). For readings that go through a whole list and are asked for by each of its rows.
   */
  function oncePerTurn(read) {
    let held = null;
    return () => {
      if (held) return held.value;
      const mine = { value: read() };
      held = mine;
      const release = () => { if (held === mine) held = null; };
      if (typeof MessageChannel === 'function') {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => { ch.port1.close(); release(); };
        ch.port2.postMessage(0);
      } else {
        setTimeout(release, 0);
      }
      return mine.value;
    };
  }

  /** A shorter wait the test portal asks for; the portal's own page has no say in it (constants TEST_BUILD). */
  const testValue = (attr) => (ns.TEST_BUILD === true ? document.documentElement.getAttribute(attr) || '' : '');

  const exported = {
    testValue,
    oncePerTurn,
    EXT_IGNORE_ATTR,
    sleep,
    normTr,
    lineText,
    isExtensionOwnedElement,
    isElementVisible,
    findDirectChildByPredicate,
    findDirectChildrenByTag,
    hasAnyClass,
    firstAttribute,
    hasAnyAttribute,
    queryFirst,
    clickNeutral,
    dispatchMouseClickSequence
  };

  portal.dom = exported;

  if (typeof module === 'object' && module.exports) {
    module.exports = exported;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
