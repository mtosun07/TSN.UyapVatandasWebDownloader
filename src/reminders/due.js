(function initKatipDueWindow() {
  'use strict';

  /*
   * The small Kâtip window: opened at the time of a reminder when no desktop notification
   * could be shown and the user chose it. It shows the reminders whose time has come, each with its
   * answers (Yapıldı, Ertele, Bu seferlik atla, Tamamen durdur); it keeps nothing itself.
   */

  const ns = globalThis.UyapDownloader;
  const ui = ns.remindersUi;
  const $ = (id) => document.getElementById(id);

  async function load() {
    let res;
    try {
      res = await ui.api.due();
    } catch (err) {
      $('errorBox').textContent = `Hatırlatmalar okunamadı: ${err.message}`;
      $('errorBox').hidden = false;
      return;
    }
    const list = res.reminders || [];
    const prefs = res.prefs || (await ui.readPrefs());
    $('dueList').replaceChildren(...list.map((r) => ui.renderReminder(r, { now: res.now || Date.now(), prefs, compact: true, onChanged: load, onError: (e) => { $('errorBox').textContent = e.message; $('errorBox').hidden = false; } })));
    $('emptyText').hidden = list.length > 0;
    $('lead').textContent = list.length ? `Zamanı gelen ${ui.fmt(list.length)} hatırlatma var.` : 'Zamanı gelen hatırlatma yok.';
  }

  $('pageBtn').addEventListener('click', () => ns.shell.openPage('reminders').catch(() => {}));
  $('closeBtn').addEventListener('click', () => window.close());
  ui.onChange(load);
  load();
})();
