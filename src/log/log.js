/**
 * Log page: the lines of the last days, of every case, oldest first.
 *
 * Opened from the popup and from the queue page. The background keeps the lines sealed on the disk
 * (shared/session-log.js) and gives them when asked (MSG.LOG_READ). The last SHOWN lines are shown, older
 * ones when asked for; saving the text file takes every line. New lines are appended as they come; lines
 * already shown are not rebuilt (except when another case is chosen), so a selection stays.
 */
(function initKatipLogPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG } = ns;
  // Lines shown at once, and asked for at once while a file is made
  const SHOWN = 2000;
  const PAGE = 20000;

  const $ = (id) => document.getElementById(id);
  const els = {
    errorBox: $('errorBox'),
    droppedNote: $('droppedNote'),
    countText: $('countText'),
    caseField: $('caseField'),
    caseSelect: $('caseSelect'),
    copyBtn: $('copyBtn'),
    copyLabel: $('copyLabel'),
    saveBtn: $('saveBtn'),
    logList: $('logList'),
    olderRow: $('olderRow'),
    olderBtn: $('olderBtn'),
    statusText: $('statusText')
  };

  const nf = new Intl.NumberFormat('tr-TR');
  const fmt = (n) => nf.format(Number(n) || 0);
  const { timeText, levelText } = ns.sessionLog;

  /** The lines shown now (oldest first) and what is known of the rest. */
  let shown = [];
  let next = 0; // number of the next line to read
  let more = false; // there are older lines than those shown
  let roomAt = 0; // when the last line that had to go for room was told
  let count = 0; // every line kept
  let cases = [];

  /** One line of the text form, the columns apart by a tab (a spreadsheet takes them as columns). */
  function rowText(entry) {
    return [timeText(entry.ts), entry.c || '—', `${levelText(entry.level)}${entry.text}`].join('\t');
  }

  const roomText = () => (roomAt ? `Kayda ayrılan yer (20 MB) dolduğu için ${timeText(roomAt)} ve öncesindeki satırlar silindi.` : '');

  /** The text form of lines, with its head. */
  const headText = () => [...(roomAt ? [`(${roomText()})`] : []), 'Tarih ve saat\tDava\tAçıklama'].join('\r\n') + '\r\n';
  const bodyText = (entries) => entries.map((e) => `${rowText(e)}\r\n`).join('');

  function showError(text) {
    els.errorBox.textContent = text;
    els.errorBox.hidden = !text;
  }

  function rowOf(entry) {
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
    return tr;
  }

  async function ask(m) {
    const resp = await chrome.runtime.sendMessage({ type: MSG.LOG_READ, c: els.caseSelect.value, ...m }).catch(() => null);
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'İşlem kaydı okunamadı. Sayfa yenilenip yeniden denenmelidir.');
    roomAt = resp.roomAt || 0;
    if (Array.isArray(resp.cases)) {
      cases = resp.cases;
      count = resp.count || 0;
    }
    return resp;
  }

  /** The counts above the table, the note of what had to go and the button for the older lines. */
  function drawFacts() {
    const mine = els.caseSelect.value ? (cases.find((x) => x.c === els.caseSelect.value) || { n: shown.length }).n : count;
    if (!count && !shown.length) els.countText.textContent = 'Kaydedilmiş işlem yok.';
    else {
      const of = els.caseSelect.value ? `${fmt(Math.max(mine, shown.length))} satır (toplam ${fmt(count)})` : `${fmt(Math.max(count, shown.length))} satır`;
      els.countText.textContent = more ? `Son ${fmt(shown.length)} satır gösteriliyor · ${of}` : of;
    }
    els.olderRow.hidden = !more;
    els.droppedNote.hidden = !roomAt;
    els.droppedNote.textContent = roomText();
    els.copyBtn.disabled = els.saveBtn.disabled = shown.length === 0;
    els.copyLabel.textContent = more ? 'Görünenleri kopyala' : 'Tümünü kopyala';
  }

  function fillCases() {
    if (cases.length === els.caseSelect.options.length - 1) return;
    const before = els.caseSelect.value;
    els.caseSelect.replaceChildren(new Option(`Bütün davalar (${fmt(cases.length)})`, ''), ...cases.map((x) => new Option(x.c, x.c)));
    els.caseSelect.value = before;
    if (els.caseSelect.selectedIndex < 0) els.caseSelect.value = '';
    els.caseField.hidden = cases.length < 2;
  }

  /** The last lines of the chosen case (or of all), drawn anew. */
  async function open() {
    const resp = await ask({ limit: SHOWN, cases: true });
    shown = resp.lines;
    next = resp.total;
    more = resp.more;
    els.logList.replaceChildren(...shown.map(rowOf));
    fillCases();
    drawFacts();
    if (shown.length) window.scrollTo(0, document.body.scrollHeight);
  }

  /** New lines, appended to what is shown. */
  async function refresh() {
    const atBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 40;
    for (;;) {
      const resp = await ask({ from: next, limit: PAGE, cases: true });
      shown.push(...resp.lines);
      els.logList.append(...resp.lines.map(rowOf));
      next = resp.next;
      if (next >= resp.total) break;
    }
    fillCases();
    drawFacts();
    if (atBottom) window.scrollTo(0, document.body.scrollHeight);
  }

  /** Older lines, put above; what is on view stays where it is. */
  async function older() {
    const resp = await ask({ before: shown[0].no, limit: SHOWN });
    const height = document.body.scrollHeight;
    shown = resp.lines.concat(shown);
    more = resp.more;
    els.logList.prepend(...resp.lines.map(rowOf));
    drawFacts();
    window.scrollBy(0, document.body.scrollHeight - height);
  }

  /** Every line of the case c (or of all), those not shown too; the choice may change meanwhile. */
  async function wholeText(c) {
    const parts = [];
    for (let from = 0; ;) {
      const resp = await ask({ from, limit: PAGE, c });
      parts.push(bodyText(resp.lines));
      if (resp.next >= resp.total) break;
      from = resp.next;
    }
    return ['\ufeff', headText(), ...parts];
  }

  // One reading after another: each goes on from the line the last one ended with.
  let chain = Promise.resolve();
  const inTurn = (fn) => {
    const job = chain.then(fn).then(() => showError(''));
    chain = job.catch((err) => showError((err && err.message) || String(err)));
    return chain;
  };

  els.caseSelect.addEventListener('change', () => inTurn(open));
  els.olderBtn.addEventListener('click', () => inTurn(older));

  els.copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(headText() + bodyText(shown));
      els.statusText.textContent = `${fmt(shown.length)} satır panoya kopyalandı.`;
    } catch (err) {
      els.statusText.textContent = `Kopyalanamadı: ${err && err.message ? err.message : err}`;
    }
  });

  els.saveBtn.addEventListener('click', () => savePicked(els.caseSelect.value));
  const savePicked = (c) => inTurn(async () => {
    const blob = new Blob(await wholeText(c), { type: 'text/plain;charset=utf-8' });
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

  inTurn(open);
  let waiting = false;
  chrome.storage.session.onChanged.addListener((changes) => {
    if (!changes[ns.sessionLog.LOG_KEY] || waiting) return;
    waiting = true;
    inTurn(() => { waiting = false; return refresh(); });
  });
})();
