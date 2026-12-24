/**
 * The controls of the look for a new version, on the extension window, the Hakkında page and
 * the agreement page: the preference, “Güncellemeleri denetle” and a line telling the state. The work
 * is the background's (MSG.UPDATE_*); the look is never made before the agreement was accepted.
 */
(function initUpdateUi(root) {
  'use strict';

  const ns = (root.UyapDownloader = root.UyapDownloader || {});

  const when = (ts) => {
    try {
      return new Date(ts).toLocaleString('tr-TR', { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return '';
    }
  };

  /** The line telling where the look stands. */
  function updateText(st) {
    if (!st || !st.ok) return (st && st.error) || 'Güncelleme bilgisi okunamadı.';
    if (st.running) return 'GitHub’daki sürümler denetleniyor…';
    if (!st.accepted) return 'Kullanıcı sözleşmesi kabul edilmeden güncelleme denetimi yapılmaz.';
    if (st.newer) return `Kâtip ${st.newer.version} yayımlandı (yüklü sürüm: ${st.installed}).`;
    if (st.error) return `${st.error}${st.checkedAt ? ` Son deneme: ${when(st.checkedAt)}.` : ''}`;
    if (st.checkedAt) return `Kâtip güncel (${st.installed}). Son denetim: ${when(st.checkedAt)}.`;
    return `Henüz denetlenmedi (yüklü sürüm: ${st.installed}).`;
  }

  /**
   * Binds { select, button, text } (any may be missing). onState(st) is told every state read.
   * Returns { refresh }.
   */
  function bindUpdateControls(els, onState) {
    const MSG = ns.MSG;
    const U = ns.updateCheck;
    const send = (m) => chrome.runtime.sendMessage(m).catch((err) => ({ ok: false, error: (err && err.message) || String(err) }));
    if (els.select && !els.select.options.length) {
      for (const [value, label] of Object.entries(U.PREF_LABELS)) {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = label;
        els.select.append(o);
      }
    }
    const show = (st) => {
      if (els.text) els.text.textContent = updateText(st);
      if (st && st.ok) {
        if (els.select) els.select.value = st.pref;
        if (els.button) els.button.disabled = Boolean(st.running || !st.accepted);
      }
      if (typeof onState === 'function') onState(st);
      return st;
    };
    const refresh = () => send({ type: MSG.UPDATE_STATE }).then(show);
    if (els.select) {
      els.select.addEventListener('change', () => send({ type: MSG.UPDATE_PREF, pref: els.select.value }).then(show));
    }
    if (els.button) {
      els.button.addEventListener('click', async () => {
        els.button.disabled = true;
        if (els.text) els.text.textContent = 'GitHub’daki sürümler denetleniyor…';
        const st = await send({ type: MSG.UPDATE_CHECK });
        show(st && st.installed ? st : { ok: false, error: (st && st.error) || 'Denetim yapılamadı.' });
        if (!(st && st.installed)) refresh();
      });
    }
    refresh();
    return { refresh };
  }

  /*
   * How a new version is put in place, step by step: the work under way ends first (it goes on writing
   * records until then), the backup is taken after it.
   */
  const UPDATE_STEPS = Object.freeze([
    'Süren iş varsa bitmesi beklenir.',
    'Yedek alınır (yedek, biten işin kayıtlarını da içersin diye işten sonra).',
    'Yeni sürümün paketi indirilir; eklenti klasörünün içindekiler silinir ve paketin içindekiler aynı klasöre çıkarılır.',
    'chrome://extensions sayfasında Kâtip kartındaki yenile düğmesine basılır. “Kaldır”a basılmaz: bütün kayıtları siler.',
    'Kartta yeni sürüm numarası görülür. Sözleşme ya da lisans değiştiyse Kâtip yeniden onay ister.'
  ]);
  const NEW_ID_TEXT = 'Chrome bu sürümü ayrı bir eklenti sayar: ayarlar, notlar, takip listesi ve indirme geçmişi yeni sürüme kendiliğinden geçmez. Güncellemeden önce yedek alınmalı, yeni sürüm açılınca Yedekleme › Geri yükle ile yedek geri yüklenmelidir. Klasör izinleri ve onaylar yeniden verilir; eski Kâtip kartı ancak bundan sonra kaldırılır.';

  /** The warning about the works under way ('' when there is none). names: what runs. */
  function updateWorkText(names) {
    return names.length ? `Süren iş var: ${names.join(', ')}. Güncelleme süren işi yarıda keser. Önce işin bitmesi beklenmeli, yedek ondan sonra alınmalıdır.` : '';
  }

  ns.UPDATE_STEPS = UPDATE_STEPS;
  ns.UPDATE_NEW_ID_TEXT = NEW_ID_TEXT;
  ns.updateWorkText = updateWorkText;
  ns.updateText = updateText;
  ns.bindUpdateControls = bindUpdateControls;
})(typeof globalThis !== 'undefined' ? globalThis : self);
