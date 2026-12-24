/**
 * A work a page of Kâtip leads itself (a list it reads, a hearings query) while another work has the turn
 * in the UYAP tabs: the page waits in the line (shared/work-order.js) and sends its message again when
 * its turn comes. The page's own mark (ticket) goes with every message of the work, so the work is
 * known again after the UYAP page was loaded. A page that is left takes its waiting works out of the line.
 */
(function initWorkTurn(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});
  const { MSG } = ns;
  const WORK_KEY = 'katip_is_sirasi';
  const LOOK_MS = 2000;
  const waiting = new Set();

  const newTicket = () => crypto.randomUUID();
  const cancel = (id) => chrome.runtime.sendMessage({ type: MSG.WORK_CANCEL, id }).catch(() => null);

  function gone(text, code) {
    const err = new Error(text);
    err.code = code;
    return err;
  }

  /** The line has changed, or a moment has passed. */
  function change() {
    return new Promise((resolve) => {
      let timer = null;
      const done = () => {
        clearTimeout(timer);
        chrome.storage.onChanged.removeListener(seen);
        resolve();
      };
      const seen = (changes, area) => { if (area === 'session' && changes[WORK_KEY]) done(); };
      chrome.storage.onChanged.addListener(seen);
      timer = setTimeout(done, LOOK_MS);
    });
  }

  /**
   * Resolves when the work may begin; onWait(text): what it waits for, told whenever that changes.
   * stopped(): the user gave it up on this page. Throws when it is not in the line any more.
   */
  async function ready(id, { onWait = () => {}, stopped = () => false } = {}) {
    let told = '';
    waiting.add(id);
    try {
      for (;;) {
        if (stopped()) {
          await cancel(id);
          throw gone('İş sıradan çıkarıldı.', 'STOPPED');
        }
        const r = await chrome.runtime.sendMessage({ type: MSG.WORK_TICKET, id }).catch(() => null);
        if (r && r.ok && r.state === 'ready') return;
        if (r && r.ok && r.state === 'gone') throw gone(r.text || 'İş sıradan çıkarıldı.', 'GONE');
        if (r && r.text && r.text !== told) {
          told = r.text;
          onWait(told);
        }
        await change();
      }
    } finally {
      waiting.delete(id);
    }
  }

  /** send(ticket) gives the UYAP tab's answer; asked again when the turn of the work comes. */
  async function run(send, options = {}) {
    const id = newTicket();
    for (;;) {
      const resp = await send(id);
      if (!resp || !resp.ok || !resp.queued) return resp;
      if (options.onWait) options.onWait(resp.queued.text);
      await ready(id, options);
      if (options.onTurn) options.onTurn();
    }
  }

  root.addEventListener('pagehide', () => { for (const id of waiting) cancel(id); });

  ns.workTurn = {
    newTicket, ready, run,
    /** A work of this page waits in the line: nothing of it goes on in the UYAP tab that could be stopped there. */
    isWaiting: () => waiting.size > 0
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
