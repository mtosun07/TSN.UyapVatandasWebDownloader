/**
 * The activity log's reading page: the records and keyrings come from the background as they
 * are stored (encrypted); they are opened here with the Kâtip password (src/activity/reader-ui.js).
 */
(function initKatipActivityPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG } = ns;
  const send = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra }).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));

  async function check(r) {
    if (!r || r.ok === false) throw new Error((r && r.error) || 'Kayıt okunamadı.');
    return r;
  }

  const source = {
    async chains() {
      const r = await check(await send(MSG.ACTIVITY_INFO));
      if (r.supported === false) throw new Error(r.text);
      return r.chains;
    },
    async records(z) {
      const out = [];
      for (let from = 0; ; from += 2000) {
        const r = await check(await send(MSG.ACTIVITY_RECORDS, { z, from, limit: 2000 }));
        out.push(...r.records);
        if (r.records.length < 2000) break;
      }
      return out;
    },
    async keyring(z) {
      return (await check(await send(MSG.ACTIVITY_KEYRING, { z }))).keyring;
    },
    unlock: (password) => send(MSG.ACTIVITY_UNLOCK, { password }),
    move: (old, current) => send(MSG.ACTIVITY_MOVE, { old, current }),
    async saveCsv(name, text) {
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'CSV dosyası', accept: { 'text/csv': ['.csv'] } }] });
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        send(MSG.ACTIVITY_EVENT, { entry: { k: 'guvenlik', o: 'kayit-csv-kaydedildi', m: 'Etkinlik kaydı açık metin (CSV) olarak kaydedildi', yer: 'sayfa:activity' } });
      } catch (err) {
        if (!err || err.name !== 'AbortError') {
          const box = document.getElementById('pageError');
          box.textContent = `Dosya kaydedilemedi: ${(err && err.message) || err}`;
          box.hidden = false;
        }
      }
    }
  };

  ns.readerUi.createReaderUi(document.getElementById('reader'), source);
})();
