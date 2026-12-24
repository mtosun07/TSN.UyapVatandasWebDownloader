/**
 * Ayarlar › Gelişmiş: the Kâtip password, the activity log, the diagnostics file and "Tüm
 * verileri sıfırla". Everything is done by the background; this page holds no key and reads no line
 * of the log (the log's reading page does, src/activity/).
 */
(function initKatipAdvanced() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const { MSG } = ns;
  const places = ns.folderPlaces;
  const { FOLDER_KEYS, saveFolderRecord, loadFolderRecord, folderPermission } = ns.folderStore;
  const TEXTS = ns.katipPassword.TEXTS;

  const $ = (id) => document.getElementById(id);
  const send = (type, extra = {}) => chrome.runtime.sendMessage({ type, ...extra }).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));

  function when(ts) {
    if (!ts) return '';
    const d = typeof ts === 'string' ? new Date(ts) : new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function listInto(el, items) {
    el.textContent = '';
    for (const t of items) {
      const li = document.createElement('li');
      li.textContent = t;
      el.append(li);
    }
  }

  function notice(el, text, tone = 'info') {
    el.textContent = text || '';
    el.dataset.tone = tone;
    el.hidden = !text;
  }

  /** The result of a button: in its line and as a card at the top of the window. */
  function tell(el, text, tone = 'info', options = {}) {
    globalThis.UyapDownloader.notify.result(el, text, tone, options);
  }

  /* ---------------------------------------------------------------- the Kâtip password */

  let pw = { set: false, at: 0 };

  listInto($('pwProtects'), TEXTS.PROTECTS);

  async function refreshPassword() {
    const r = await send(MSG.PASSWORD_STATE);
    if (!r || r.ok === false) return;
    pw = { set: r.set === true, at: r.at || 0 };
    paintPasswordState();
    $('pwSetBtn').hidden = pw.set;
    $('pwChangeBtn').hidden = !pw.set;
    $('pwForgotBtn').hidden = !pw.set;
    $('logReadHint').hidden = pw.set;
    $('logReadBtn').disabled = !pw.set;
  }

  let pwMode = '';
  function openPasswordDialog(mode) {
    pwMode = mode;
    const intro = $('pwIntro');
    intro.textContent = '';
    const para = (t) => {
      const p = document.createElement('p');
      p.textContent = t;
      intro.append(p);
    };
    const list = (items) => {
      const ul = document.createElement('ul');
      ul.className = 'adv-list';
      listInto(ul, items);
      intro.append(ul);
    };
    if (mode === 'set') {
      $('pwDialogTitle').textContent = 'Kâtip parolası belirle';
      para('Parola, etkinlik kaydının okunmasını ve otomatik yedeği korur; elle yedek alınırken de önerilir. Parola belirlendiğinde o güne kadar yazılmış kayıt da bu parolayla açılır.');
      para('Parola unutulursa:');
      list(TEXTS.IF_FORGOTTEN);
      $('pwOk').textContent = 'Parolayı belirle';
    } else if (mode === 'change') {
      $('pwDialogTitle').textContent = 'Kâtip parolasını değiştir';
      para('Etkinlik kaydının tamamı (eski satırlar dahil) bundan sonra yeni parolayla açılır; satırlar yeniden şifrelenmez. Otomatik yedek açıksa sonraki yedekler yeni parolayla alınır.');
      para('Daha önce alınmış yedek dosyaları yeniden şifrelenmez: onlar eski parolayla açılır.');
      $('pwOk').textContent = 'Parolayı değiştir';
    } else {
      $('pwDialogTitle').textContent = 'Parolamı unuttum: yeni parola belirle';
      para('Etkinlik kaydı yeni bir kesimle, yeni parolayla sürer. Eski kesimler silinmez; kilitli kalır ve eski parola hatırlanırsa kaydın okuma sayfasından yeniden açılabilir.');
      para('Eski parolayla alınmış yedekler (otomatik yedekler dahil) yeni parolayla açılmaz; eski parolayla açılır. Yeni parolayla hemen yeni bir yedek alınması önerilir.');
      para('Yeni parola da unutulursa:');
      list(TEXTS.IF_FORGOTTEN);
      $('pwOk').textContent = 'Yeni parolayı belirle';
    }
    $('pwOldRow').hidden = mode !== 'change';
    $('pwNewLabel').textContent = mode === 'change' ? 'Yeni parola' : 'Parola';
    for (const id of ['pwOld', 'pwNew', 'pwAgain']) $(id).value = '';
    notice($('pwError'), '');
    $('pwDialog').showModal();
    (mode === 'change' ? $('pwOld') : $('pwNew')).focus();
  }

  $('pwSetBtn').addEventListener('click', () => openPasswordDialog('set'));
  $('pwChangeBtn').addEventListener('click', () => openPasswordDialog('change'));
  $('pwForgotBtn').addEventListener('click', () => openPasswordDialog('forgot'));

  $('pwForm').addEventListener('submit', async (e) => {
    if (!e.submitter || e.submitter.value !== 'ok') return;
    e.preventDefault();
    const password = $('pwNew').value;
    const again = $('pwAgain').value;
    const bad = ns.katipPassword.checkNew(password, again);
    if (bad) return notice($('pwError'), bad, 'error');
    $('pwOk').disabled = true;
    notice($('pwError'), 'Parola işleniyor…', 'info');
    const type = pwMode === 'set' ? MSG.PASSWORD_SET : pwMode === 'change' ? MSG.PASSWORD_CHANGE : MSG.PASSWORD_FORGOT;
    const r = await send(type, { password, again, old: $('pwOld').value });
    $('pwOk').disabled = false;
    if (!r || !r.ok) return notice($('pwError'), (r && r.error) || 'Parola kaydedilemedi.', 'error');
    for (const id of ['pwOld', 'pwNew', 'pwAgain']) $(id).value = '';
    $('pwDialog').close();
    await refreshPassword();
    refreshLog();
    showPasswordDone(pwMode, r);
  });

  function showPasswordDone(mode, r) {
    const body = $('pwDoneBody');
    body.textContent = '';
    const para = (t) => {
      const p = document.createElement('p');
      p.textContent = t;
      body.append(p);
    };
    $('pwDoneTitle').textContent = mode === 'set' ? 'Kâtip parolası belirlendi' : mode === 'change' ? 'Kâtip parolası değiştirildi' : 'Yeni Kâtip parolası belirlendi';
    if (mode === 'set') para('Etkinlik kaydı artık bu parolayla okunabilir. Otomatik yedek Yedekleme sayfasından bu parolayla açılabilir.');
    if (mode === 'forgot' && r.segment) para(`Etkinlik kaydı ${when(r.segment.at)} itibarıyla yeni bir kesimle sürüyor; önceki kesimler kilitli kaldı.`);
    if (r.rekeyed) para('Otomatik yedek bundan sonra yeni parolayla alınacak.');
    const backups = Array.isArray(r.backups) ? r.backups : [];
    if (mode !== 'set') {
      para(backups.length
        ? 'Kâtip’in bildiği şu otomatik yedekler eski parolayla açılır (yeniden şifrelenmez):'
        : 'Daha önce alınmış yedekler eski parolayla açılır (yeniden şifrelenmez).');
      if (backups.length) {
        const ul = document.createElement('ul');
        ul.className = 'adv-list';
        listInto(ul, backups.map((b) => `${b.name} (${when(b.at)})`));
        body.append(ul);
      }
    }
    $('pwDoneBackup').hidden = mode === 'set';
    $('pwDoneDialog').showModal();
  }

  $('pwDoneBackup').addEventListener('click', () => {
    $('pwDoneDialog').close();
    location.assign(`${chrome.runtime.getURL(ns.shell.PAGES.backup.path)}#al`);
  });

  /* ---------------------------------------------------------------- the activity log */

  let info = null;

  function fact(dl, name, value) {
    if (value === '' || value === null || value === undefined) return;
    const dt = document.createElement('dt');
    dt.textContent = name;
    const dd = document.createElement('dd');
    dd.textContent = value;
    dl.append(dt, dd);
  }

  async function folderPermissionState() {
    const rec = await loadFolderRecord(FOLDER_KEYS.ACTIVITY).catch(() => null);
    if (!rec || !rec.handle) return { chosen: false, state: '' };
    return { chosen: true, name: places.labelOf(rec), state: await folderPermission(rec.handle, false).catch(() => 'denied') };
  }

  /** The password's state; the log is named only while it is written (on, and ML-KEM in this Chrome). */
  function paintPasswordState() {
    const logWritten = Boolean(info && info.supported !== false && info.on === true);
    $('pwState').textContent = pw.set
      ? `Belirlendi (${when(pw.at)}).`
      : logWritten ? 'Belirlenmedi. Etkinlik kaydı yazılır ama okunamaz; otomatik yedek açılamaz.' : 'Belirlenmedi. Otomatik yedek açılamaz.';
  }

  async function refreshLog() {
    const r = await send(MSG.ACTIVITY_INFO);
    if (!r || r.ok === false) return;
    info = r;
    paintPasswordState();
    const unsupported = r.supported === false;
    notice($('logUnsupported'), unsupported ? r.text : '', 'warn');
    $('logBody').hidden = unsupported && !r.chains.length;
    for (const radio of document.querySelectorAll('input[name="logOn"]')) {
      radio.checked = (radio.value === 'on' && r.on === true) || (radio.value === 'off' && r.on === false);
      radio.disabled = unsupported;
    }
    const dl = $('logFacts');
    dl.textContent = '';
    const current = r.chains.find((c) => c.current);
    const others = r.chains.filter((c) => !c.current);
    if (current) {
      const segs = current.segments;
      fact(dl, 'Kayıt', `${current.count.toLocaleString('tr-TR')} kayıt, ${segs.length} kesim`);
      if (segs.length) fact(dl, 'Başlangıç', when(segs[0].at));
      const unwrapped = segs.filter((s) => !s.wrapped).length;
      if (unwrapped && !(r.password && r.password.set)) fact(dl, 'Okuma', 'Kâtip parolası belirlenince açılır');
      if (current.last) fact(dl, 'Zincirin son özeti', `${current.last.slice(0, 12)}…${current.last.slice(-8)}`);
    } else {
      fact(dl, 'Kayıt', r.on === false ? 'Kapalı; henüz kayıt yok' : 'Henüz kayıt yok');
    }
    if (others.length) fact(dl, 'Başka zincirler', `${others.length} (yedekten gelen ya da sıfırlamadan önceki; salt okunur)`);
    if (r.size) fact(dl, 'Kâtip’in bu profilde kullandığı alan', `${(r.size / (1024 * 1024)).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} MB`);
    $('logCopyHash').hidden = !(current && current.last);
    $('logVerifyBtn').disabled = !r.chains.length;
    // The folder copy
    const fp = await folderPermissionState();
    await places.fitKeepButton($('logFolderKeep'), $('logFolderKeepNote'));
    if (unsupported) $('logFolderKeep').disabled = true;
    $('logFolderBox').checked = r.folder.on;
    $('logFolderBox').disabled = unsupported;
    $('logFolderPerm').hidden = !(r.folder.on && fp.chosen && fp.state !== 'granted');
    $('logFolderNow').hidden = !(r.folder.on && fp.chosen && fp.state === 'granted');
    const parts = [];
    if (fp.chosen) parts.push(`Klasör: ${fp.name}.`);
    if (r.folder.on && fp.chosen && fp.state !== 'granted') parts.push('Klasöre yazma izni yok: satırlar burada bekliyor, “Klasör iznini yenile” ile izin verilince yazılır.');
    if (r.folder.on && r.folder.waiting) parts.push(`Klasöre yazılmayı bekleyen ${r.folder.waiting} kayıt var.`);
    if (r.folder.error) parts.push(`Son hata: ${r.folder.error}`);
    if (r.folder.on && !r.folder.waiting && !r.folder.error && fp.state === 'granted') parts.push('Kayıt klasöre yazılıyor.');
    $('logFolderState').textContent = parts.join(' ');
    notice($('logReaderChanged'), r.folder.on && r.folder.readerChangedAt ? `Klasördeki okuyucu sayfa Kâtip’in yazdığından farklı bulundu ve yeniden yazıldı (${when(r.folder.readerChangedAt)}). Klasöre başkası da yazabiliyorsa ve o sayfaya Kâtip parolası yazıldıysa parola değiştirilmelidir.` : '', 'warn');
  }

  for (const radio of document.querySelectorAll('input[name="logOn"]')) {
    radio.addEventListener('change', async () => {
      if (!radio.checked) return;
      const r = await send(MSG.ACTIVITY_SET, { on: radio.value === 'on' });
      if (!r || r.ok === false) tell($('logVerifyResult'), (r && r.error) || 'Seçim kaydedilemedi.', 'error');
      refreshLog();
    });
  }

  $('logReadBtn').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/activity/activity.html') }).catch(() => window.open('../activity/activity.html'));
  });

  $('logVerifyBtn').addEventListener('click', async () => {
    notice($('logVerifyResult'), 'Zincir denetleniyor…', 'info');
    const r = await send(MSG.ACTIVITY_VERIFY);
    if (!r || !r.ok) return tell($('logVerifyResult'), (r && r.error) || 'Zincir denetlenemedi.', 'error');
    const broken = r.chains.filter((c) => !c.ok);
    const total = r.chains.reduce((a, c) => a + c.count, 0);
    tell($('logVerifyResult'), broken.length
      ? `Zincir kırık: ${broken.map((c) => `${c.brokenAt}. kayıtta (${c.reason})`).join('; ')}. Kayıt değiştirilmiş ya da bozulmuş olabilir; kırık yerden sonraki satırlar okunabilir, ancak doğrulukları kanıtlanamaz.`
      : `Zincir sağlam: ${total.toLocaleString('tr-TR')} kaydın özetleri tutuyor.`, broken.length ? 'error' : 'ok');
  });

  $('logCopyHash').addEventListener('click', async () => {
    const current = info && info.chains.find((c) => c.current);
    if (!current) return;
    try {
      await navigator.clipboard.writeText(current.last);
      tell($('logVerifyResult'), 'Zincirin son özeti panoya kopyalandı. Bir yere not edilirse kaydın sonradan bu noktaya kadar değişmediği denetlenebilir.', 'ok');
    } catch {
      tell($('logVerifyResult'), `Zincirin son özeti: ${current.last}`, 'info', { stay: true, kept: false });
    }
  });

  async function pickFolder() {
    if (typeof window.showDirectoryPicker !== 'function') throw new Error('Bu Chrome klasör seçmeyi desteklemiyor.');
    const handle = await window.showDirectoryPicker({ id: 'katip-etkinlik', mode: 'readwrite' });
    const state = await folderPermission(handle, true);
    if (state !== 'granted') throw new Error('Seçilen klasöre yazma izni verilmedi.');
    await saveFolderRecord(FOLDER_KEYS.ACTIVITY, { handle });
    await chrome.runtime.sendMessage({ type: MSG.ENSURE_WRITER }).catch(() => null);
    return send(MSG.ACTIVITY_FOLDER, { on: true, chosen: true });
  }

  async function folderAction(fn) {
    try {
      const r = await fn();
      if (r && r.ok === false) tell($('logVerifyResult'), r.error, 'error');
      else if (r && r.written && r.written.ok === false) tell($('logVerifyResult'), r.written.error, 'error');
    } catch (err) {
      if (!err || err.name !== 'AbortError') tell($('logVerifyResult'), (err && err.message) || String(err), 'error');
    }
    refreshLog();
  }

  $('logFolderPick').addEventListener('click', () => folderAction(pickFolder));
  $('logFolderKeep').addEventListener('click', () => folderAction(async () => {
    const { same } = await places.keepInLocation(FOLDER_KEYS.ACTIVITY);
    // Kept there already: the records written there are not written once more
    const r = await send(MSG.ACTIVITY_FOLDER, { on: true, ...(same ? {} : { chosen: true }) });
    // Told after the folder was set: what waits is written once, from the start of the new folder
    await places.announce();
    return r;
  }));
  $('logFolderBox').addEventListener('change', () => folderAction(async () => {
    if (!$('logFolderBox').checked) return send(MSG.ACTIVITY_FOLDER, { on: false });
    const fp = await folderPermissionState();
    if (!fp.chosen) return pickFolder();
    if (fp.state !== 'granted') {
      const rec = await loadFolderRecord(FOLDER_KEYS.ACTIVITY);
      if ((await folderPermission(rec.handle, true)) !== 'granted') throw new Error('Seçilen klasöre yazma izni verilmedi.');
    }
    return send(MSG.ACTIVITY_FOLDER, { on: true });
  }));
  $('logFolderPerm').addEventListener('click', () => folderAction(async () => {
    const rec = await loadFolderRecord(FOLDER_KEYS.ACTIVITY);
    if (!rec || (await folderPermission(rec.handle, true)) !== 'granted') throw new Error('Seçilen klasöre yazma izni verilmedi.');
    await places.announce();
    return send(MSG.ACTIVITY_FOLDER, {});
  }));
  $('logFolderNow').addEventListener('click', () => folderAction(() => send(MSG.ACTIVITY_FOLDER, {})));

  /* ---------------------------------------------------------------- the diagnostics file */

  let diag = null;

  $('diagBtn').addEventListener('click', async () => {
    diag = null;
    $('diagText').textContent = 'Hazırlanıyor…';
    $('diagSeen').checked = false;
    $('diagSave').disabled = true;
    $('diagCopy').disabled = true;
    tell($('diagDone'), '');
    $('diagDialog').showModal();
    const r = await send(MSG.DIAGNOSTICS);
    if (!r || !r.ok) {
      $('diagText').textContent = (r && r.error) || 'Tanılama dosyası hazırlanamadı.';
      return;
    }
    diag = r;
    $('diagText').textContent = r.text;
  });

  $('diagSeen').addEventListener('change', () => {
    $('diagSave').disabled = !(diag && $('diagSeen').checked);
    $('diagCopy').disabled = !(diag && $('diagSeen').checked);
  });

  $('diagSave').addEventListener('click', async () => {
    if (!diag) return;
    const blob = new Blob([diag.text], { type: 'text/plain;charset=utf-8' });
    try {
      if (typeof window.showSaveFilePicker === 'function') {
        const handle = await window.showSaveFilePicker({ suggestedName: diag.name, types: [{ description: 'Metin dosyası', accept: { 'text/plain': ['.txt'] } }] });
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = diag.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      }
      tell($('diagDone'), 'Tanılama dosyası kaydedildi. Bildirim sayfasında dosyanın içeriği bildirime eklenebilir.', 'ok');
      send(MSG.ACTIVITY_EVENT, { entry: { k: 'guvenlik', o: 'tanilama-kaydedildi', m: 'Tanılama dosyası kaydedildi' } });
    } catch (err) {
      if (!err || err.name !== 'AbortError') tell($('diagDone'), `Dosya kaydedilemedi: ${(err && err.message) || err}`, 'error');
    }
  });

  $('diagCopy').addEventListener('click', async () => {
    if (!diag) return;
    try {
      await navigator.clipboard.writeText(diag.text);
      tell($('diagDone'), 'Tanılama metni panoya kopyalandı.', 'ok');
      send(MSG.ACTIVITY_EVENT, { entry: { k: 'guvenlik', o: 'tanilama-kopyalandi', m: 'Tanılama metni panoya kopyalandı' } });
    } catch (err) {
      tell($('diagDone'), `Kopyalanamadı: ${(err && err.message) || err}`, 'error');
    }
  });

  $('diagReport').addEventListener('click', () => {
    const url = (diag && diag.reportUrl) || `${ns.updateCheck ? ns.updateCheck.REPO_URL : ''}/security/advisories/new`;
    if (/^https:\/\/github\.com\//.test(url)) chrome.tabs.create({ url }).catch(() => {});
  });

  /* ---------------------------------------------------------------- resetting */

  function backupText(b) {
    if (!b || !b.at) return 'Bu bilgisayarda alınmış bir yedek bilinmiyor. Sıfırlamadan önce yedek alınması önerilir.';
    const kind = b.kind === 'otomatik' ? 'otomatik' : 'elle';
    const changed = b.changed === true ? ' O zamandan beri kayıtlarda değişiklik var.' : b.changed === false ? ' O zamandan beri kayıtlarda değişiklik yok (etkinlik kaydı her işlemle büyüdüğü için bu karşılaştırmaya girmez).' : '';
    return `Son yedek: ${when(b.at)} (${kind}).${changed}`;
  }

  async function refreshResetState() {
    const r = await send(MSG.RESET_INFO);
    if (r && r.ok) $('resetBackupState').textContent = backupText(r.backup);
    return r;
  }

  const openBackupPage = () => location.assign(chrome.runtime.getURL(ns.shell.PAGES.backup.path));
  $('resetBackupLink').addEventListener('click', openBackupPage);
  $('resetBackupLink2').addEventListener('click', openBackupPage);

  function syncLogHint() {
    $('resetLogHint').textContent = $('resetLogBox').checked
      ? ' Kayıt, anahtarlığı ve Kâtip parolası da silinir; klasöre yazılmış kopyaya dokunulmaz.'
      : ' Kayıt, anahtarlığı, Kâtip parolası ve cihaz anahtarı kalır (yoksa kayıt okunamazdı); sıfırlama kayda yazılır.';
  }
  $('resetLogBox').addEventListener('change', syncLogHint);

  $('resetBtn').addEventListener('click', async () => {
    $('resetStep1').hidden = false;
    $('resetStep2').hidden = true;
    $('resetLogBox').checked = true;
    syncLogHint();
    $('resetConfirm').value = '';
    $('resetGo').disabled = true;
    notice($('resetError'), '');
    notice($('resetBackupNote'), 'Yedek durumu okunuyor…', 'info');
    $('resetNext').disabled = true;
    $('resetDialog').showModal();
    const r = await refreshResetState();
    if (!r || !r.ok) {
      // Neither the last backup nor what runs is known: nothing is deleted on that
      notice($('resetBackupNote'), '');
      notice($('resetRunning'), '');
      notice($('resetBlocker'), `Yedek ve süren işler denetlenemedi; pencere kapatılıp yeniden denenmelidir.${r && r.error ? ` (${r.error})` : ''}`, 'error');
      return;
    }
    notice($('resetBackupNote'), backupText(r && r.backup), r && r.backup && r.backup.at && r.backup.changed === false ? 'info' : 'warn');
    const running = (r && r.running) || [];
    notice($('resetRunning'), running.length ? `Sıfırlamadan önce şu işler durdurulacak: ${running.join(', ')}. Özgün dosyalara dokunulmaz; yarım kalan üretilen kopya yazılmaz.` : '', 'warn');
    notice($('resetBlocker'), (r && r.blocker) || '', 'error');
    $('resetNext').disabled = Boolean(r && r.blocker);
  });

  $('resetNext').addEventListener('click', () => {
    $('resetStep1').hidden = true;
    $('resetStep2').hidden = false;
    $('resetSummary').textContent = $('resetLogBox').checked
      ? 'Etkinlik kaydı dahil Kâtip’in bu profildeki bütün verileri silinecek.'
      : 'Etkinlik kaydı ve Kâtip parolası dışında Kâtip’in bu profildeki bütün verileri silinecek.';
    $('resetConfirm').focus();
  });

  const confirmed = () => $('resetConfirm').value.trim().toLocaleLowerCase('tr') === 'sıfırla';
  $('resetConfirm').addEventListener('input', () => { $('resetGo').disabled = !confirmed(); });

  $('resetGo').addEventListener('click', async () => {
    if (!confirmed()) return;
    $('resetGo').disabled = true;
    notice($('resetError'), 'Sıfırlanıyor…', 'info');
    const r = await send(MSG.RESET_ALL, { confirm: $('resetConfirm').value, deleteLog: $('resetLogBox').checked });
    if (!r || !r.ok) {
      $('resetGo').disabled = false;
      return notice($('resetError'), (r && r.error) || 'Sıfırlanamadı.', 'error');
    }
    location.reload();
  });

  /* ---------------------------------------------------------------- start */

  refreshPassword();
  refreshLog();
  refreshResetState();
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return false;
    if (msg.type === MSG.ACTIVITY_CHANGED || msg.type === MSG.FOLDERS_CHANGED) refreshLog();
    if (msg.type === MSG.BACKUP_CHANGED) refreshResetState();
    return false;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshPassword();
      refreshLog();
    }
  });
})();
