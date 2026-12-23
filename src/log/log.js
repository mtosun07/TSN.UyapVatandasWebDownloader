/**
 * Log page: every line since the browser was opened, of every case, oldest first.
 *
 * Opened from the popup and from the queue page. The background keeps the lines in the browser's
 * session memory (shared/session-log.js): reloading or closing the UYAP tab, or the end of a
 * download, does not touch them. New lines are appended as they come; lines already shown are not
 * rebuilt (except when another case is chosen), so a selection stays.
 */
(function initKatipLogPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;

  const $ = (id) => document.getElementById(id);
  const els = {
    errorBox: $('errorBox'),
    droppedNote: $('droppedNote'),
    countText: $('countText'),
    caseField: $('caseField'),
    caseSelect: $('caseSelect'),
    copyBtn: $('copyBtn'),
    saveBtn: $('saveBtn'),
    logList: $('logList'),
    statusText: $('statusText')
  };

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);
  const { timeText, levelText } = ns.sessionLog;

  /** Every line read so far, and those shown now (oldest first). */
  const lines = [];
  const shown = [];
  let next = 0; // number of the next line to read
  let dropped = 0;

  /** One line of the text form, the columns apart by a tab (a spreadsheet takes them as columns). */
  function rowText(entry) {
    return [timeText(entry.ts), entry.c || '—', `${levelText(entry.level)}${entry.text}`].join('\t');
  }

  function allText() {
    const head = dropped > 0 ? [`(Kaydın en eski ${fmt(dropped)} satırı, ayrılan bellek dolduğu için atıldı.)`] : [];
    return head.concat('Tarih ve saat\tDava\tAçıklama', shown.map(rowText)).join('\r\n') + '\r\n';
  }

  function showError(text) {
    els.errorBox.textContent = text;
    els.errorBox.hidden = !text;
  }

  function append(entries) {
    if (!entries.length) return;
    const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 40;
    const frag = document.createDocumentFragment();
    for (const entry of entries) {
      shown.push(entry);
      const tr = document.createElement('tr');
      tr.dataset.level = entry.level || '';
      const cell = (text, cls) => {
        const td = document.createElement('td');
        td.className = cls;
        td.textContent = text;
        tr.append(td);
        return td;
      };
      cell(timeText(entry.ts), 'when');
      // The case by its whole title (an esas no and court without the type of file do not tell it);
      // the queue's own lines (started, ended) belong to no case.
      cell(entry.c || '—', 'case');
      cell(entry.text, 'what');
      frag.append(tr);
    }
    els.logList.append(frag);
    if (atBottom && shown.length > entries.length) window.scrollTo(0, document.body.scrollHeight);
  }

  /** Lines of the chosen case (or of all), appended to what is shown; nothing shown is rebuilt. */
  function draw(from) {
    append(lines.slice(from).filter((e) => !els.caseSelect.value || e.c === els.caseSelect.value));
    els.countText.textContent = els.caseSelect.value
      ? `${fmt(shown.length)} satır (toplam ${fmt(lines.length)})`
      : `${fmt(shown.length)} satır`;
  }

  function redraw() {
    shown.length = 0;
    els.logList.replaceChildren();
    draw(0);
  }

  function fillCases() {
    const cases = [...new Set(lines.map((e) => e.c).filter(Boolean))];
    if (cases.length === els.caseSelect.options.length - 1) return;
    const before = els.caseSelect.value;
    els.caseSelect.replaceChildren(new Option(`Bütün davalar (${fmt(cases.length)})`, ''), ...cases.map((c) => new Option(c, c)));
    els.caseSelect.value = before;
    els.caseField.hidden = cases.length < 2;
  }

  async function refresh() {
    const res = await ns.sessionLog.read(chrome.storage.session, next).catch(() => null);
    if (!res) {
      showError('İşlem kaydı okunamadı. Sayfa yenilenip yeniden denenmelidir.');
      return;
    }
    showError('');
    const from = lines.length;
    lines.push(...res.lines);
    next = res.total;
    dropped = res.dropped;
    if (res.lines.length) {
      fillCases();
      draw(from);
    } else if (!lines.length) {
      els.countText.textContent = 'Tarayıcı açıldığından beri kaydedilmiş işlem yok.';
    }
    els.droppedNote.hidden = dropped === 0;
    els.droppedNote.textContent = dropped > 0 ? `Kaydın en eski ${fmt(dropped)} satırı, ayrılan bellek dolduğu için atıldı.` : '';
  }

  els.caseSelect.addEventListener('change', redraw);

  els.copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(allText());
      els.statusText.textContent = `${fmt(shown.length)} satır panoya kopyalandı.`;
    } catch (err) {
      els.statusText.textContent = `Kopyalanamadı: ${err && err.message ? err.message : err}`;
    }
  });

  els.saveBtn.addEventListener('click', () => {
    const blob = new Blob(['﻿', allText()], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    a.href = url;
    a.download = `islem-kaydi-${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}.txt`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });

  // One reading after another: each goes on from the line the last one ended with.
  let chain = Promise.resolve();
  const update = () => { chain = chain.then(refresh); return chain; };
  update().then(() => {
    if (shown.length) window.scrollTo(0, document.body.scrollHeight);
  });
  chrome.storage.session.onChanged.addListener((changes) => { if (changes[ns.sessionLog.LOG_KEY]) update(); });
})();
