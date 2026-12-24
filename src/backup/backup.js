(function initKatipBackupPage() {
  'use strict';

  /*
   * Yedekleme: a backup taken now (password twice; saved where the user chooses), a backup
   * restored (file and password, a preview by category, merge or replace, the safety backup saved
   * first), and the automatic backup (off by default; how often, how many, where, its password).
   * The records are read and written by the service worker only (shared/backup.js); this page holds
   * the file's bytes and the passwords only as long as it needs them and never stores them.
   *
   * Address: #al, #geri-yukle, #otomatik open their part.
   */

  const ns = globalThis.UyapDownloader;
  const { MSG } = ns;
  const lib = ns.backup;
  const places = ns.folderPlaces;
  const { FOLDER_KEYS, saveFolderRecord, loadFolderRecord, folderPermission } = ns.folderStore;
  const $ = (id) => document.getElementById(id);
  const PANES = ['al', 'geri-yukle', 'otomatik'];

  const state = {
    summary: null,
    // The opened backup: its bytes (base64) and password, until it is restored or another is opened
    opened: null,
    preview: null,
    // Boxes of the preview the user changed, per mode (Map category → ticked)
    picks: { merge: null, replace: null },
    working: false
  };

  const fmt = (n) => Number(n || 0).toLocaleString('tr-TR');
  const stamp = (ms) => (ms ? new Date(ms).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');

  function show(el, text, tone) {
    el.textContent = text || '';
    if (tone) el.dataset.tone = tone;
    el.hidden = !text;
  }

  /** The result of a button: in its line and as a card at the top of the window (the line may move or be out of view). */
  function tell(id, text, tone = 'info', options = {}) {
    globalThis.UyapDownloader.notify.result($(id), text, tone, options);
  }

  function showHtml(el, parts) {
    el.replaceChildren(...parts);
    el.hidden = parts.length === 0;
  }

  const strong = (text) => Object.assign(document.createElement('strong'), { textContent: text });

  async function ask(type, extra = {}) {
    const resp = await chrome.runtime.sendMessage({ type, ...extra }).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
    return resp || { ok: false, error: 'Kâtip’in arka plan hizmeti yanıt vermedi.' };
  }

  /* ---------- panes ---------- */

  function selectPane(pane, focus = false) {
    const id = PANES.includes(pane) ? pane : 'al';
    for (const tab of document.querySelectorAll('#paneTabs [role="tab"]')) {
      const on = tab.dataset.pane === id;
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    }
    for (const p of document.querySelectorAll('.tab-pane')) p.hidden = p.id !== `pane-${id}`;
    if (location.hash !== `#${id}`) history.replaceState(null, '', `#${id}`);
  }

  const tabs = Array.from(document.querySelectorAll('#paneTabs [role="tab"]'));
  for (const tab of tabs) tab.addEventListener('click', () => selectPane(tab.dataset.pane));
  $('paneTabs').addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    selectPane(tabs[(next + tabs.length) % tabs.length].dataset.pane, true);
  });
  window.addEventListener('hashchange', () => selectPane(location.hash.slice(1)));
  selectPane(location.hash.slice(1));

  /* ---------- a question (one dialog for all) ---------- */

  /** password: 'new' (a password typed twice) or 'katip' (the Kâtip password, once; checked by `check`). */
  function confirmBox({ title, body, yes, password = '', check = null }) {
    const dlg = $('askDialog');
    $('askTitle').textContent = title;
    $('askBody').replaceChildren(...body);
    $('askYes').textContent = yes;
    $('askFields').hidden = !password;
    const katip = password === 'katip';
    $('askPwLabel').textContent = katip ? 'Kâtip parolası' : 'Yeni parola';
    $('askPw').autocomplete = katip ? 'current-password' : 'new-password';
    $('askPw2Row').hidden = katip;
    $('askPw').value = '';
    $('askPw2').value = '';
    show($('askError'), '');
    return new Promise((resolve) => {
      const done = (value) => {
        $('askYes').onclick = null;
        $('askNo').onclick = null;
        dlg.onclose = null;
        if (dlg.open) dlg.close();
        resolve(value);
      };
      $('askYes').onclick = async () => {
        if (password) {
          $('askYes').disabled = true;
          const bad = await (katip ? check($('askPw').value) : lib.checkPassword($('askPw').value, $('askPw2').value));
          $('askYes').disabled = false;
          if (bad) {
            show($('askError'), bad);
            return;
          }
          done({ password: $('askPw').value, again: katip ? undefined : $('askPw2').value });
          return;
        }
        done(true);
      };
      $('askNo').onclick = () => done(false);
      dlg.onclose = () => done(false);
      dlg.showModal();
    });
  }

  const para = (...parts) => {
    const p = document.createElement('p');
    p.append(...parts);
    return p;
  };

  const list = (items) => {
    const ul = document.createElement('ul');
    for (const it of items) ul.append(Object.assign(document.createElement('li'), { textContent: it }));
    return ul;
  };

  /* ---------- what there is ---------- */

  /** “12 not”, “3 dava, 1.200 evrak” … of a category's counts. */
  function countText(id, c) {
    if (!c) return '';
    switch (id) {
      case 'settings': return c.sets ? 'Var' : 'Yok';
      case 'watch': return `${fmt(c.cases)} dava${c.list ? ', dava listesinin kaydı' : ''}`;
      case 'cases': return `${fmt(c.cases)} dava`;
      case 'history': return `${fmt(c.cases)} dava, ${fmt(c.docs)} evrak; ${fmt(c.known)} davanın bilinen evrakları`;
      case 'naming': return `${fmt(c.cases)} dava`;
      case 'notes': return `${fmt(c.notes)} not`;
      case 'reminders': return `${fmt(c.reminders)} hatırlatıcı, ${fmt(c.log)} kayıt satırı`;
      case 'prefs': return c.sets ? 'Var' : 'Yok';
      default: return '';
    }
  }

  function unreadableText(u) {
    const parts = Object.entries(u || {}).filter(([, n]) => n > 0)
      .map(([id, n]) => `${(lib.CATEGORIES.find((c) => c.id === id) || {}).label || id}: ${fmt(n)}`);
    return parts.join('; ');
  }

  function renderSummary() {
    const s = state.summary;
    if (!s) return;
    const c = s.counts;
    $('statNotes').textContent = fmt(c.notes.notes);
    $('statReminders').textContent = fmt(c.reminders.reminders);
    $('statWatch').textContent = fmt(c.watch.cases);
    $('statCases').textContent = fmt(c.cases.cases);
    const items = lib.CATEGORIES.map((cat) => {
      const li = document.createElement('li');
      li.append(Object.assign(document.createElement('span'), { textContent: cat.label }), Object.assign(document.createElement('span'), { className: 'what', textContent: countText(cat.id, c[cat.id]) }));
      return li;
    });
    // The activity log, a category of its own
    const act = s.activity || { chains: 0, records: 0 };
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('span'), { textContent: lib.ACTIVITY_CATEGORY.label }), Object.assign(document.createElement('span'), { className: 'what', textContent: act.records ? `${fmt(act.records)} kayıt (şifreli)` : 'Yok' }));
    items.push(li);
    $('contentList').replaceChildren(...items);
    renderPasswordKind();
    const unread = unreadableText(s.unreadable);
    show($('makeUnreadable'), unread ? `Bu Chrome profilinin anahtarıyla okunamayan kayıtlar var; bunlar yedeğe giremez (${unread}).` : '');
    $('makeUnreadableOk').hidden = !unread;
    renderMakeButton();
    const n = s.restoreNotice;
    if (n) {
      showHtml($('restoreNotice'), n.undone
        ? [strong('Yarıda kalan bir geri yükleme geri alındı. '), document.createTextNode(`Kâtip ${stamp(n.at)} tarihinde yeniden başladığında, tamamlanmamış geri yüklemeden önceki kayıtlar yerine kondu; hiçbir şey kaybolmadı. Geri yükleme yeniden yapılabilir.`)]
        : [strong('Yarıda kalan bir geri yükleme geri alınamadı. '), document.createTextNode(`Kâtip yeniden başlatıldığında yeniden denenecek. (${n.error || ''})`)]);
    } else $('restoreNotice').hidden = true;
    renderAuto();
  }

  async function loadSummary() {
    const s = await ask(MSG.BACKUP_SUMMARY);
    if (!s.ok) {
      show($('errorBox'), s.error || 'Yedeklenecek kayıtlar okunamadı.');
      return;
    }
    show($('errorBox'), '');
    state.summary = s;
    renderSummary();
  }

  /* ---------- a backup now ---------- */

  /** The file picker opens first (it needs the click); the bytes are made after it. */
  async function pickAndSave(kind, password, again, allowUnreadable, extra = {}) {
    const name = lib.fileName(kind);
    const handle = await window.showSaveFilePicker({
      suggestedName: name,
      // Windows adds an extension of two parts to the name once more: only its last part is given
      types: [{ description: 'Kâtip yedeği', accept: { 'application/octet-stream': [lib.EXTENSION.slice(lib.EXTENSION.lastIndexOf('.'))] } }]
    });
    const made = await ask(MSG.BACKUP_CREATE, { kind, password, again, allowUnreadable, ...extra });
    if (!made.ok) {
      // Nothing was written. Chrome may have made an empty file when it was chosen: only an empty
      // one is removed (a file chosen to be replaced keeps its content until a write ends).
      const file = await handle.getFile().catch(() => null);
      if (file && file.size === 0 && typeof handle.remove === 'function') await handle.remove().catch(() => {});
      const err = new Error(made.error || 'Yedek alınamadı.');
      err.code = made.code;
      err.made = made;
      throw err;
    }
    const bin = atob(made.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const w = await handle.createWritable();
    try {
      await w.write(bytes);
      await w.close();
    } catch (err) {
      await w.abort().catch(() => {});
      throw err;
    }
    if (kind === lib.KINDS.MANUAL) await ask(MSG.BACKUP_SAVED, { print: made.print }).catch(() => null);
    return { name: handle.name, made };
  }

  /* Which password (Kâtip's or the backup's own), and the activity log */
  const katipChosen = () => Boolean(document.querySelector('input[name="makePwKind"][value="katip"]:checked'));
  function renderPasswordKind() {
    const s = state.summary;
    const set = Boolean(s && s.password && s.password.set);
    $('makeKatipChoice').hidden = !set;
    $('makePwKind').hidden = !set;
    $('makeNoKatip').hidden = set;
    if (!set) document.querySelector('input[name="makePwKind"][value="own"]').checked = true;
    else if (!document.querySelector('input[name="makePwKind"]:checked')) document.querySelector('input[name="makePwKind"][value="katip"]').checked = true;
    const k = set && katipChosen();
    $('makePwLabel').textContent = k ? 'Kâtip parolası' : 'Parola';
    $('makePw2Row').hidden = k;
    $('makePw').autocomplete = k ? 'current-password' : 'new-password';
    const unwrapped = Boolean(s && s.activityUnwrapped) && $('makeActivity').checked && s.activity && s.activity.records > 0;
    $('makeActivityWarn').hidden = !unwrapped;
    $('makeActivityOk').hidden = !unwrapped;
    renderMakeButton();
  }
  /** A box that must be ticked keeps its button off until it is. */
  const unticked = (row, box) => !$(row).hidden && !$(box).checked;
  function renderMakeButton() {
    $('makeBtn').disabled = Boolean(state.working) || unticked('makeActivityOk', 'makeActivityBox') || unticked('makeUnreadableOk', 'makeUnreadableBox');
  }
  for (const id of ['makeActivityBox', 'makeUnreadableBox']) $(id).addEventListener('change', renderMakeButton);
  for (const r of document.querySelectorAll('input[name="makePwKind"]')) r.addEventListener('change', renderPasswordKind);
  $('makeActivity').addEventListener('change', renderPasswordKind);
  const openAdvanced = () => location.assign(`${chrome.runtime.getURL('src/settings/settings.html')}#gelismis`);
  $('makeKatipLink').addEventListener('click', openAdvanced);
  $('autoKatipLink').addEventListener('click', openAdvanced);

  $('makeBtn').addEventListener('click', async () => {
    if (state.working) return;
    const pw = $('makePw').value;
    const useKatip = katipChosen() && Boolean(state.summary && state.summary.password && state.summary.password.set);
    const bad = useKatip ? (pw ? '' : 'Kâtip parolası yazılmalıdır.') : lib.checkPassword(pw, $('makePw2').value);
    tell('makeResult', '');
    if (bad) {
      tell('makeResult', bad, 'error', { away: true });
      return;
    }
    if (!$('makeActivityOk').hidden && !$('makeActivityBox').checked) {
      tell('makeResult', 'Etkinlik kaydının bu yedekte yedek parolasıyla okunabileceği onaylanmalı ya da “Etkinlik kaydını da yedekle” kutusu kaldırılmalıdır.', 'error', { away: true });
      return;
    }
    const unread = !$('makeUnreadableOk').hidden;
    if (unread && !$('makeUnreadableBox').checked) {
      tell('makeResult', 'Okunamayan kayıtlar yedeğe giremez. Devam etmek için “Okunamayan kayıtlar olmadan yedek al” kutusu işaretlenmelidir.', 'error', { away: true });
      return;
    }
    state.working = true;
    $('makeBtn').disabled = true;
    try {
      const { name, made } = await pickAndSave(lib.KINDS.MANUAL, pw, $('makePw2').value, unread, { useKatip, activity: $('makeActivity').checked });
      $('makePw').value = '';
      $('makePw2').value = '';
      const skipped = unreadableText(made.unreadable);
      showHtml($('makeResult'), [
        document.createTextNode(`Yedek kaydedildi: ${name} (${fmt(Math.ceil(made.size / 1024))} KB). `),
        strong('İndirilen evraklar ve klasörler bu yedeğe girmez; onları ayrıca yedekleyin.'),
        ...(skipped ? [document.createTextNode(` Yedeğe girmeyen okunamayan kayıtlar: ${skipped}.`)] : [])
      ]);
      $('makeResult').dataset.tone = 'info';
      globalThis.UyapDownloader.notify.card($('makeResult'), $('makeResult').textContent, skipped ? 'warn' : 'ok', { stay: true });
    } catch (err) {
      if (err && err.name === 'AbortError') tell('makeResult', 'Kayıt yeri seçilmediği için yedek alınmadı.', 'warn');
      else if (err && err.code === 'UNREADABLE') {
        await loadSummary();
        tell('makeResult', 'Okunamayan kayıtlar bulundu; yedek alınmadı. Uyarıyı okuyup kutuyu işaretledikten sonra yeniden deneyin.', 'error');
      } else tell('makeResult', `Yedek alınamadı: ${(err && err.message) || err}`, 'error');
    } finally {
      state.working = false;
      renderMakeButton();
    }
  });

  /* ---------- restore ---------- */

  const mode = () => (document.querySelector('input[name="mode"]:checked') || {}).value || 'merge';

  function readFileBase64(file) {
    return file.arrayBuffer().then((buf) => lib.toBase64(new Uint8Array(buf)));
  }

  $('fileInput').addEventListener('change', () => {
    state.opened = null;
    state.preview = null;
    $('previewPanel').hidden = true;
    $('unknownBox').checked = false;
    tell('restoreResult', '');
  });

  $('openBtn').addEventListener('click', async () => {
    const file = $('fileInput').files && $('fileInput').files[0];
    tell('restoreResult', '');
    show($('errorBox'), '');
    if (!file) {
      show($('errorBox'), 'Önce yedek dosyası seçilmelidir.');
      return;
    }
    const password = $('openPw').value;
    if (!password) {
      show($('errorBox'), 'Yedeğin parolası girilmelidir.');
      return;
    }
    $('openBtn').disabled = true;
    try {
      const data = await readFileBase64(file);
      // The header is read here first: a file that is not a backup, or one of a newer Kâtip, is told at once.
      try {
        lib.readHeader(lib.fromBase64(data), chrome.runtime.getManifest().version);
      } catch (err) {
        show($('errorBox'), err.message);
        return;
      }
      const res = await ask(MSG.BACKUP_PREVIEW, { data, password });
      // Another file was chosen meanwhile: this answer is not about the one shown
      if (!$('fileInput').files || $('fileInput').files[0] !== file) return;
      if (!res.ok) {
        show($('errorBox'), res.error || 'Yedek açılamadı.');
        return;
      }
      state.opened = { data, password, name: file.name };
      state.preview = res;
      state.picks = { merge: null, replace: null };
      $('unknownBox').checked = false;
      renderPreview();
    } catch (err) {
      show($('errorBox'), `Yedek dosyası okunamadı: ${(err && err.message) || err}`);
    } finally {
      $('openBtn').disabled = false;
    }
  });

  const KIND_NAMES = { elle: 'elle alınmış yedek', otomatik: 'otomatik yedek', guvenlik: 'güvenlik yedeği' };

  const blockedText = (n) => `yedekteki ${fmt(n)} kayıt alınamaz (bu bilgisayardaki karşılığı okunamıyor)`;

  function effectText(id, m, st) {
    if (!st) return '';
    if (m === 'replace') {
      const parts = [];
      if (st.updated || st.added) parts.push('Yedektekiyle değiştirilir');
      if (st.removed) parts.push(`${fmt(st.removed)} kayıt silinir`);
      if (st.kept) parts.push(`${fmt(st.kept)} okunamayan kayıt olduğu gibi kalır`);
      if (st.blocked) parts.push(blockedText(st.blocked));
      return parts.join('; ') || 'Değişiklik yok';
    }
    if (['settings', 'prefs'].includes(id)) return st.updated ? 'Yedektekiler yazılır' : st.blocked ? blockedText(st.blocked) : 'Değişiklik yok';
    const parts = [];
    if (st.added) parts.push(`${fmt(st.added)} eklenir`);
    if (st.updated) parts.push(`${fmt(st.updated)} güncellenir`);
    if (st.blocked) parts.push(blockedText(st.blocked));
    if (!parts.length) parts.push('Eksik yok');
    return parts.join(', ');
  }

  function renderPreview() {
    const res = state.preview;
    if (!res) return;
    const p = res.preview;
    const m = mode();
    $('previewMeta').textContent = `${state.opened.name} · ${KIND_NAMES[res.header.kind] || 'yedek'} · ${stamp(res.createdAt)} · Kâtip ${res.header.appVersion}`;
    $('modeHint').textContent = m === 'replace'
      ? 'Değiştir: seçilen bölümlerde bu bilgisayardaki kayıtların yerine yedektekiler konur; yedekte olmayanlar silinir. Yedekte hiç kaydı olmayan bölüm işaretsiz gelir; işaretlenirse o bölümdeki kayıtların tümü silinir. Silinecekler onaydan önce sayılarıyla gösterilir.'
      : 'Birleştir (önerilen): bu bilgisayardaki hiçbir şey silinmez, eksikler eklenir. Aynı not ya da hatırlatıcı iki yerde de varsa son düzenlenen geçerli olur. Ayarlar ve sayfa tercihleri ancak kutuları işaretlenirse yedekten alınır.';
    $('effectHead').textContent = m === 'replace' ? 'Değiştir' : 'Birleştir';
    // The boxes ticked by the user are kept per mode; the defaults: every category with replace,
    // without settings and page choices with merge.
    const picks = state.picks[m];
    const rows = lib.CATEGORIES.map((cat) => {
      const tr = document.createElement('tr');
      const { has, can, on } = lib.choiceOf(p, cat.id, m);
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: cat.id });
      box.setAttribute('aria-label', cat.label);
      box.disabled = !can;
      box.checked = can && (picks && picks.has(cat.id) ? picks.get(cat.id) : on);
      box.addEventListener('change', () => {
        tr.classList.toggle('off', !box.checked);
        if (!state.picks[m]) state.picks[m] = new Map();
        state.picks[m].set(cat.id, box.checked);
      });
      const td0 = document.createElement('td');
      td0.className = 'col-check';
      td0.append(box);
      const st = (m === 'replace' ? p.replace : p.merge)[cat.id];
      const eff = document.createElement('td');
      eff.className = 'effect';
      const text = has ? effectText(cat.id, m, st) : `Yedekte yok${can ? `; işaretlenirse ${effectText(cat.id, m, st)}` : ''}`;
      if (m === 'replace' && st && st.removed) {
        eff.append(document.createTextNode(text.replace(`${fmt(st.removed)} kayıt silinir`, '')));
        eff.append(Object.assign(document.createElement('span'), { className: 'remove', textContent: `${fmt(st.removed)} kayıt silinir` }));
      } else eff.textContent = text;
      tr.append(
        td0,
        Object.assign(document.createElement('td'), { textContent: cat.label }),
        Object.assign(document.createElement('td'), { className: 'num', textContent: countText(cat.id, p.backup[cat.id]) }),
        Object.assign(document.createElement('td'), { className: 'num', textContent: countText(cat.id, p.here[cat.id]) }),
        eff
      );
      tr.classList.toggle('off', !box.checked);
      return tr;
    });
    // The activity log is only ever added to — never deleted, replaced or merged
    const act = res.activity || { chains: 0, records: 0 };
    if (act.records) {
      const tr = document.createElement('tr');
      const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: lib.ACTIVITY_CATEGORY.id, checked: !(picks && picks.has('activity')) || picks.get('activity') });
      box.setAttribute('aria-label', lib.ACTIVITY_CATEGORY.label);
      box.addEventListener('change', () => {
        tr.classList.toggle('off', !box.checked);
        if (!state.picks[m]) state.picks[m] = new Map();
        state.picks[m].set('activity', box.checked);
      });
      const td0 = document.createElement('td');
      td0.className = 'col-check';
      td0.append(box);
      const here = state.summary && state.summary.activity ? state.summary.activity.records : 0;
      tr.append(td0,
        Object.assign(document.createElement('td'), { textContent: lib.ACTIVITY_CATEGORY.label }),
        Object.assign(document.createElement('td'), { className: 'num', textContent: `${fmt(act.records)} kayıt` }),
        Object.assign(document.createElement('td'), { className: 'num', textContent: `${fmt(here)} kayıt` }),
        Object.assign(document.createElement('td'), { className: 'effect', textContent: 'Yalnızca eklenir: bu bilgisayardaki kayıt silinmez ya da değiştirilmez; yedekteki kayıt ayrı, salt okunur olarak eklenir ve kendi parolasıyla açılır.' }));
      tr.classList.toggle('off', !box.checked);
      rows.push(tr);
    }
    $('previewTable').querySelector('tbody').replaceChildren(...rows);
    show($('unknownNote'), p.unknown.length ? `Yedekte bu Kâtip sürümünün tanımadığı ${fmt(p.unknown.length)} kayıt var; bunlar geri yüklenemez. Geri yüklemeden önce bu durum onaylanmalıdır.` : '');
    $('unknownOk').hidden = !p.unknown.length;
    const here = unreadableText(res.unreadableHere);
    show($('unreadableHere'), here ? `Bu bilgisayarda bu Chrome profilinin anahtarıyla okunamayan kayıtlar var (${here}). Bunların üzerine yazılmaz ve silinmez.` : '');
    show($('busyNote'), res.busy || '');
    state.restoreBusy = Boolean(res.busy);
    renderRestoreButton();
    $('previewPanel').hidden = false;
  }

  const shellNs = () => ns.shell || {};

  /** null when the Kâtip password is right, else the text to show. */
  async function checkKatip(password) {
    const r = await ask(MSG.PASSWORD_CHECK, { password });
    return r && r.ok ? null : (r && r.error) || 'Parola denetlenemedi.';
  }

  for (const r of document.querySelectorAll('input[name="mode"]')) r.addEventListener('change', () => renderPreview());

  const chosenCategories = () => Array.from(document.querySelectorAll('#previewTable tbody input:checked')).map((i) => i.value);

  function renderRestoreButton() {
    $('restoreBtn').disabled = Boolean(state.working || state.restoreBusy) || unticked('unknownOk', 'unknownBox');
  }
  $('unknownBox').addEventListener('change', renderRestoreButton);

  $('restoreBtn').addEventListener('click', async () => {
    if (!state.opened || !state.preview || state.working) return;
    const opened = state.opened;
    tell('restoreResult', '');
    const cats = chosenCategories();
    if (!cats.length) {
      tell('restoreResult', 'Geri yüklenecek en az bir bölüm seçilmelidir.', 'error', { away: true });
      return;
    }
    const unknown = state.preview.preview.unknown.length;
    if (unknown && !$('unknownBox').checked) {
      tell('restoreResult', 'Tanınmayan kayıtlar geri yüklenemez; devam etmek için kutu işaretlenmelidir.', 'error', { away: true });
      return;
    }
    const m = mode();
    const stats = m === 'replace' ? state.preview.preview.replace : state.preview.preview.merge;
    const labels = cats.map((id) => (id === lib.ACTIVITY_CATEGORY.id ? `${lib.ACTIVITY_CATEGORY.label} (yalnızca eklenir)` : (lib.CATEGORIES.find((c) => c.id === id) || {}).label));
    const removals = cats.filter((id) => stats[id] && stats[id].removed).map((id) => `${(lib.CATEGORIES.find((c) => c.id === id) || {}).label}: ${fmt(stats[id].removed)} kayıt silinecek`);
    const body = [
      para(m === 'replace' ? 'Seçilen bölümlerde bu bilgisayardaki kayıtların yerine yedektekiler konacak:' : 'Seçilen bölümlerde yedekteki eksik kayıtlar eklenecek; bu bilgisayardaki hiçbir şey silinmeyecek:'),
      list(labels)
    ];
    if (removals.length) body.push(para(strong('Silinecekler:')), list(removals));
    // Its password is the user's own, never the opened backup's: whoever gave that backup knows it
    const katipSet = Boolean(state.summary && state.summary.password && state.summary.password.set);
    body.push(para('Önce bu bilgisayardaki kayıtlar bir güvenlik yedeğine alınır; kayıt yeri için “Farklı kaydet” penceresi açılır. Pencere kapatılırsa geri yükleme yapılmaz.'));
    body.push(para(katipSet ? 'Güvenlik yedeği Kâtip parolasıyla şifrelenir; parolanın yazılması gerekir.' : 'Güvenlik yedeği aşağıda yazılan parolayla şifrelenir (en az 12 karakter). Açılan yedeğin parolasını başkası da biliyorsa farklı bir parola seçilmelidir. Bu parola saklanmaz; unutulursa güvenlik yedeği açılamaz.'));
    body.push(para(strong('İndirilen evraklar ve klasörler yedeğe girmediği için geri yüklenmez.')));
    const ok = await confirmBox({ title: m === 'replace' ? 'Yedektekilerle değiştir' : 'Yedekle birleştir', body, yes: 'Güvenlik yedeğini kaydet ve geri yükle', password: katipSet ? 'katip' : 'new', check: checkKatip });
    if (!ok) return;
    if (state.opened !== opened) return;
    state.working = true;
    $('restoreBtn').disabled = true;
    $('fileInput').disabled = true;
    $('openBtn').disabled = true;
    shellNs().setBusy?.('Geri yükleme sürüyor.');
    try {
      let safety;
      try {
        safety = await pickAndSave(lib.KINDS.SAFETY, ok.password, ok.again, true, { useKatip: katipSet });
      } catch (err) {
        if (err && err.name === 'AbortError') tell('restoreResult', 'Güvenlik yedeğinin kayıt yeri seçilmediği için geri yükleme yapılmadı; hiçbir şey değiştirilmedi.', 'warn');
        else tell('restoreResult', `Güvenlik yedeği alınamadığı için geri yükleme yapılmadı; hiçbir şey değiştirilmedi. (${(err && err.message) || err})`, 'error');
        return;
      }
      const res = await ask(MSG.BACKUP_RESTORE, {
        data: opened.data,
        password: opened.password,
        mode: m,
        categories: cats,
        acceptUnknown: Boolean(unknown),
        safetySaved: true
      });
      if (!res.ok) {
        tell('restoreResult', `${res.error || 'Geri yükleme yapılamadı.'} Güvenlik yedeği: ${safety.name}.`, 'error');
        return;
      }
      const lines = [
        strong('Geri yükleme tamamlandı. '),
        document.createTextNode(`Güvenlik yedeği: ${safety.name}. `),
        document.createTextNode('Bu bilgisayarda yeniden yapılması gerekenler: indirme yeri ve öteki klasörler (hatırlatıcıların ayrı kayıt dosyası, otomatik yedek klasörü) yeniden seçilir; sözleşme, sayfa yenileme ve Chrome indirme klasörü onayları yedekten gelmez. Sayfa yenileme kapalıdır. '),
        strong('İndirilen evraklar ve klasörler yedeğe girmediği için geri yüklenmedi.')
      ];
      const blocked = cats.reduce((n, id) => n + ((stats[id] && stats[id].blocked) || 0), 0);
      if (blocked) lines.push(document.createTextNode(` Alınamayan: ${blockedText(blocked)}.`));
      showHtml($('restoreResult'), lines);
      $('restoreResult').dataset.tone = blocked ? 'warn' : 'info';
      // What is to be done next stays on the page
      globalThis.UyapDownloader.notify.card($('restoreResult'), blocked ? `Geri yükleme tamamlandı; alınamayan kayıtlar var. Ayrıntılar “Geri yükle” bölümünde.` : 'Geri yükleme tamamlandı. Yeniden yapılması gerekenler “Geri yükle” bölümünde.', blocked ? 'warn' : 'ok', { stay: true });
      state.opened = null;
      $('openPw').value = '';
      $('fileInput').value = '';
      $('previewPanel').hidden = true;
      state.picks = { merge: null, replace: null };
      await loadSummary();
    } finally {
      state.working = false;
      $('fileInput').disabled = false;
      $('openBtn').disabled = false;
      renderRestoreButton();
      shellNs().setBusy?.('');
    }
  });

  /* ---------- automatic backup ---------- */

  const radioValue = (name) => (document.querySelector(`input[name="${name}"]:checked`) || {}).value;
  const setRadio = (name, value) => {
    for (const r of document.querySelectorAll(`input[name="${name}"]`)) r.checked = r.value === String(value);
  };

  async function folderInfo() {
    const rec = await loadFolderRecord(FOLDER_KEYS.BACKUP).catch(() => null);
    if (!rec || !rec.handle) return null;
    const permission = await folderPermission(rec.handle, false).catch(() => 'denied');
    return { name: places.labelOf(rec), permission, handle: rec.handle };
  }

  let formTouched = false;

  async function renderAuto() {
    const a = state.summary && state.summary.auto;
    if (!a) return;
    const on = a.prefs.on;
    const folder = await folderInfo();
    await places.fitKeepButton($('keepBtn'), $('keepNote'));
    $('folderName').textContent = folder ? folder.name : 'Klasör seçilmedi';
    $('autoTabState').textContent = on ? 'açık' : '';
    $('autoOnPanel').hidden = !on;
    $('autoOnBtn').hidden = on;
    $('autoSaveBtn').hidden = !on;
    const katipSet = Boolean(state.summary && state.summary.password && state.summary.password.set);
    $('autoPwFields').hidden = on || !katipSet;
    $('autoPwHint').hidden = on || !katipSet;
    $('autoNoKatip').hidden = on || katipSet;
    $('autoIntro').hidden = on;
    if (!formTouched) {
      setRadio('freq', a.prefs.freq);
      setRadio('keep', a.prefs.keep);
      setRadio('place', a.prefs.place);
    }
    placeChanged();
    if (on) {
      const last = a.state.files.length ? a.state.files[a.state.files.length - 1] : null;
      $('autoLast').textContent = a.state.lastAt ? `${stamp(a.state.lastAt)}${last ? ` · ${last.name}` : ''}` : 'Henüz alınmadı';
      $('autoNext').textContent = a.dueAt ? `${stamp(Math.max(a.dueAt, Date.now()))} (veri değişmediyse yedek alınmaz)` : 'Kâtip açıldığında';
      $('autoPlace').textContent = a.prefs.place === 'downloads'
        ? 'Chrome indirme klasörü › Kâtip Yedekleri'
        : (folder ? `${folder.name}${folder.permission === 'granted' ? '' : ' (izin gerekli)'}` : 'Klasör seçilmedi');
      $('autoKept').textContent = `${fmt(a.state.files.length)} yedek · ${a.prefs.keep ? `en çok son ${a.prefs.keep}` : 'hepsi saklanır'}`;
      const err = a.state.error;
      show($('autoError'), err ? `Otomatik yedek alınamadı (${stamp(a.state.errorAt)}): ${err}` : '');
      const needPerm = a.prefs.place === 'folder' && folder && folder.permission !== 'granted';
      $('autoPermBtn').hidden = !needPerm;
      show($('autoUnreadable'), a.state.unreadable ? `Son yedeğe, bu Chrome profilinin anahtarıyla okunamayan ${fmt(a.state.unreadable)} kayıt giremedi.` : '');
    }
  }

  /** The automatic backup already writes into Chrome's download folder (the warning was accepted then). */
  const inDownloadsNow = () => Boolean(state.summary && state.summary.auto.prefs.on && state.summary.auto.prefs.place === 'downloads');

  function placeChanged() {
    const downloads = radioValue('place') === 'downloads';
    $('downloadsWarn').hidden = !downloads;
    $('downloadsOk').hidden = !downloads || inDownloadsNow();
    renderAutoButtons();
  }
  function renderAutoButtons() {
    const s = state.summary;
    const on = Boolean(s && s.auto && s.auto.prefs.on);
    const katipSet = Boolean(s && s.password && s.password.set);
    const off = Boolean(state.working) || unticked('downloadsOk', 'downloadsBox');
    $('autoOnBtn').disabled = off || (!on && !katipSet);
    $('autoSaveBtn').disabled = off;
  }
  $('downloadsBox').addEventListener('change', renderAutoButtons);

  for (const r of document.querySelectorAll('input[name="place"]')) r.addEventListener('change', () => { formTouched = true; placeChanged(); });
  for (const r of document.querySelectorAll('input[name="freq"], input[name="keep"]')) r.addEventListener('change', () => { formTouched = true; });

  $('folderBtn').addEventListener('click', async (e) => {
    e.preventDefault();
    try {
      const handle = await window.showDirectoryPicker({ id: 'katip-yedek', mode: 'readwrite' });
      const permission = await folderPermission(handle, true).catch(() => 'denied');
      if (permission !== 'granted') {
        show($('autoSetError'), 'Seçilen klasöre yazma izni verilmedi.');
        return;
      }
      await saveFolderRecord(FOLDER_KEYS.BACKUP, { handle });
      setRadio('place', 'folder');
      formTouched = true;
      show($('autoSetError'), '');
      await renderAuto();
    } catch (err) {
      if (!(err && err.name === 'AbortError')) show($('autoSetError'), `Klasör seçilemedi: ${(err && err.message) || err}`);
    }
  });

  $('keepBtn').addEventListener('click', async (e) => {
    e.preventDefault();
    try {
      await places.keepInLocation(FOLDER_KEYS.BACKUP);
      await places.announce();
      setRadio('place', 'folder');
      formTouched = true;
      show($('autoSetError'), '');
      await renderAuto();
    } catch (err) {
      show($('autoSetError'), (err && err.message) || String(err));
    }
  });

  /** The choices of the form, checked (the folder's permission is asked here, with the click). */
  async function formChoices() {
    const place = radioValue('place') === 'downloads' ? 'downloads' : 'folder';
    if (place === 'downloads' && !inDownloadsNow() && !$('downloadsBox').checked) throw new Error('Chrome indirme klasörü seçildiğinde, yedekleri güvenli bir yere taşımanız gerektiğini anladığınızı belirten kutu işaretlenmelidir.');
    if (place === 'folder') {
      const folder = await folderInfo();
      if (!folder) throw new Error('Yedeklerin kaydedileceği klasör seçilmelidir.');
      if (folder.permission !== 'granted' && (await folderPermission(folder.handle, true).catch(() => 'denied')) !== 'granted') {
        throw new Error('Yedek klasörüne yazma izni verilmedi.');
      }
    }
    return { place, freq: radioValue('freq'), keep: Number(radioValue('keep')) };
  }

  async function setAuto(extra, okText) {
    show($('autoSetError'), '');
    tell('autoSetResult', '');
    let choices;
    try {
      choices = await formChoices();
    } catch (err) {
      show($('autoSetError'), err.message);
      return;
    }
    state.working = true;
    for (const b of [$('autoOnBtn'), $('autoSaveBtn')]) b.disabled = true;
    try {
      const res = await ask(MSG.BACKUP_AUTO_SET, { ...choices, ...extra });
      if (!res.ok) {
        show($('autoSetError'), res.error || 'Otomatik yedek ayarlanamadı.');
        return;
      }
      $('autoPw').value = '';
      formTouched = false;
      const run = res.run;
      const tail = run && run.ok === false ? ` İlk yedek alınamadı: ${run.error || ''}` : (run && run.name ? ` İlk yedek alındı: ${run.name}.` : '');
      tell('autoSetResult', `${okText}${tail}`, run && run.ok === false ? 'warn' : 'ok');
      await loadSummary();
    } finally {
      state.working = false;
      renderAutoButtons();
    }
  }

  $('autoOnBtn').addEventListener('click', () => {
    if (!$('autoPw').value) {
      show($('autoSetError'), 'Kâtip parolası yazılmalıdır.');
      return;
    }
    setAuto({ on: true, password: $('autoPw').value }, 'Otomatik yedek açıldı.');
  });

  $('autoSaveBtn').addEventListener('click', () => setAuto({}, 'Değişiklikler kaydedildi.'));

  $('autoNowBtn').addEventListener('click', async () => {
    $('autoNowBtn').disabled = true;
    tell('autoSetResult', '');
    try {
      const res = await ask(MSG.BACKUP_AUTO_NOW);
      if (res.ok && res.name) tell('autoSetResult', `Yedek alındı: ${res.name}.`, 'ok');
      else if (!res.ok) tell('autoSetResult', `Yedek alınamadı: ${res.error || ''}`, 'error');
      await loadSummary();
    } finally {
      $('autoNowBtn').disabled = false;
    }
  });

  $('autoPermBtn').addEventListener('click', async () => {
    const folder = await folderInfo();
    if (!folder) return;
    const permission = await folderPermission(folder.handle, true).catch(() => 'denied');
    if (permission === 'granted') {
      const res = await ask(MSG.BACKUP_AUTO_NOW);
      tell('autoSetResult', res.ok && res.name ? `İzin verildi; yedek alındı: ${res.name}.` : `İzin verildi. ${res.ok ? '' : `Yedek alınamadı: ${res.error || ''}`}`, res.ok ? 'ok' : 'error');
      await places.announce();
    } else tell('autoSetResult', 'Klasöre yazma izni verilmedi.', 'error');
    await loadSummary();
  });

  // The automatic backup's password is the Kâtip password, changed in Ayarlar › Gelişmiş
  $('autoPwBtn').addEventListener('click', openAdvanced);

  $('autoOffBtn').addEventListener('click', async () => {
    const ok = await confirmBox({
      title: 'Otomatik yedeği kapat',
      body: [para('Otomatik yedek alınmaz ve bu bilgisayarda tutulan anahtarı silinir. Daha önce alınmış yedek dosyaları yerlerinde kalır; parolalarıyla geri yüklenebilir.')],
      yes: 'Otomatik yedeği kapat'
    });
    if (!ok) return;
    const res = await ask(MSG.BACKUP_AUTO_SET, { on: false });
    tell('autoSetResult', res.ok ? 'Otomatik yedek kapatıldı. Alınmış yedekler yerlerinde kaldı.' : (res.error || ''), res.ok ? 'ok' : 'error');
    await loadSummary();
  });

  /* ---------- start ---------- */

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && (msg.type === MSG.BACKUP_CHANGED || msg.type === MSG.FOLDERS_CHANGED || msg.type === MSG.NOTES_CHANGED || msg.type === MSG.REMINDERS_CHANGED) && !state.working) loadSummary().catch(() => {});
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !state.working) loadSummary().catch(() => {}); });
  loadSummary().then(() => {
    // The notice of a restore undone is shown once.
    if (state.summary && state.summary.restoreNotice) ask(MSG.BACKUP_SUMMARY, { clearNotice: true }).catch(() => {});
  });
})();
