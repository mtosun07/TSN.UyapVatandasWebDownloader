(function initKatipAgreementPage() {
  'use strict';

  const { STORAGE_KEYS, AGREEMENT_VERSION, LICENSE_NAME, isAgreementAccepted, readAgreementRecord, portalAdditions } = globalThis.UyapDownloader;

  const $ = (id) => document.getElementById(id);
  const els = {
    introText: $('introText'),
    loadError: $('loadError'),
    agreementText: $('agreementText'),
    consentBar: $('consentBar'),
    acceptBlock: $('acceptBlock'),
    consentCheckbox: $('consentCheckbox'),
    acceptBtn: $('acceptBtn'),
    declineBtn: $('declineBtn'),
    declineNote: $('declineNote'),
    uninstallBtn: $('uninstallBtn'),
    acceptedBlock: $('acceptedBlock'),
    acceptedText: $('acceptedText'),
    closeBtn: $('closeBtn'),
    portalChoice: $('portalChoice'),
    agreementEnd: $('agreementEnd'),
    readHint: $('readHint'),
    readBar: $('readBar'),
    readText: $('readText'),
    readFill: $('readFill'),
    lockedNote: $('lockedNote'),
    wantedBtn: $('wantedBtn')
  };

  /*
   * The page of Kâtip the gate (ui/agreement-gate.js) sent here, offered again once the agreement is
   * accepted: only a page of this extension (src/<folder>/<name>.html with its query), never this one.
   */
  const params = new URLSearchParams(location.search);
  const locked = params.get('kilit') === '1';
  const wantedPath = (() => {
    const p = String(params.get('sayfa') || '');
    return /^src\/[a-z-]+\/[a-z-]+\.html(?:[?#][^\s]*)?$/.test(p) && !p.startsWith('src/agreement/') ? p : '';
  })();
  els.wantedBtn.addEventListener('click', () => location.assign(chrome.runtime.getURL(wantedPath)));

  /*
   * The agreement is read to its end before it can be accepted (as banks do): the consent box is off
   * until the end of the text has come into view, measured on every scroll and resize (also in a tab
   * in the background, where an IntersectionObserver may wait). Once reached it stays on. A thin bar
   * at the bottom tells how much has been read; the consent itself is after the text.
   */
  let gating = false;
  let readToEnd = false;

  function checkRead() {
    if (!gating || readToEnd) return;
    const view = window.innerHeight || document.documentElement.clientHeight;
    const text = els.agreementText.getBoundingClientRect();
    const share = text.height > 0 ? Math.max(0, Math.min(1, (view - text.top) / text.height)) : 0;
    const percent = Math.floor(share * 100);
    els.readFill.style.width = `${percent}%`;
    els.readText.textContent = `Okunan: %${percent}. Onay bölümü sözleşme metninin sonundadır.`;
    if (els.agreementEnd.getBoundingClientRect().top > view) return;
    readToEnd = true;
    els.consentCheckbox.disabled = false;
    els.readHint.hidden = true;
    els.readBar.hidden = true;
    syncAccept();
  }
  window.addEventListener('scroll', checkRead, { passive: true });
  window.addEventListener('resize', checkRead);

  /*
   * The question of Kâtip's additions to the portal, asked with the agreement: neither choice is
   * made beforehand; the agreement can be accepted once one is.
   */
  const portalRadios = () => Array.from(document.querySelectorAll('input[name="portalMode"]'));
  const portalMode = () => (portalRadios().find((r) => r.checked) || {}).value || '';
  $('portalAddText').textContent = portalAdditions.TEXTS.ADD_HINT;
  $('portalNoneText').textContent = portalAdditions.TEXTS.NONE_HINT;
  $('portalChoiceNote').textContent = portalAdditions.TEXTS.LATER;

  /*
   * The activity log's question, asked the same way: neither choice made, "Açık" in bold. In a
   * Chrome without ML-KEM no log can be kept: the reason is told and nothing is asked.
   */
  const logRadios = () => Array.from(document.querySelectorAll('input[name="logMode"]'));
  const logMode = () => (logRadios().find((r) => r.checked) || {}).value || '';
  let logSupported = true;
  const activityLog = globalThis.UyapDownloader.activityLog;
  activityLog.supported().then((yes) => {
    logSupported = yes;
    if (!yes) {
      $('logChoice').hidden = true;
      $('logUnsupported').textContent = activityLog.TEXTS.UNSUPPORTED;
      $('logUnsupported').hidden = false;
    }
    syncAccept();
  });

  function syncAccept() {
    els.acceptBtn.disabled = !(readToEnd && els.consentCheckbox.checked && portalMode() && (logMode() || !logSupported));
  }

  // Documents the agreement links to, opened from the package (never from the network)
  const resolveDoc = (href) => (/^(GIZLILIK\.md|LICENSE|UCUNCU-TARAF-LISANSLAR\.md|CHANGELOG\.md)$/.test(href) ? `../about/doc.html?f=${encodeURIComponent(href)}` : null);
  const renderMarkdown = (md, target) => globalThis.UyapDownloader.renderMarkdown(md, target, { resolve: resolveDoc });

  function formatDate(ts) {
    try {
      return new Date(ts).toLocaleString('tr-TR', { dateStyle: 'long', timeStyle: 'short' });
    } catch {
      return '';
    }
  }

  function showAccepted(record, justAccepted) {
    gating = false;
    els.readBar.hidden = true;
    els.acceptBlock.hidden = true;
    els.acceptedBlock.hidden = false;
    els.consentBar.hidden = false;
    els.acceptedText.textContent = justAccepted
      ? `Sözleşme kabul edildi. Kâtip kullanıma hazır: UYAP Vatandaş Portal’da dava dosyası açılıp araç çubuğundaki Kâtip simgesine basılabilir.${logMode() === 'on' ? ' Etkinlik kaydının okunabilmesi için Ayarlar › Gelişmiş’ten Kâtip parolası belirlenmelidir.' : ''}`
      : `Bu sözleşmenin ${AGREEMENT_VERSION} sürümü${record.license ? ` ve ${record.license}` : ''} ${formatDate(record.acceptedAt)} tarihinde kabul edildi.`;
    els.introText.textContent = 'Kâtip kullanıcı sözleşmesinin güncel metni aşağıdadır.';
    els.wantedBtn.hidden = !(locked && wantedPath);
    if (locked && !justAccepted) {
      // Sent here although the agreement was accepted: Kâtip's background did not answer the page
      els.lockedNote.textContent = 'Sözleşme kabul edilmiş durumda; açılmak istenen sayfa, Kâtip’in arka plan hizmeti yanıt vermediği için açılamadı. Sayfa yeniden açılabilir; sorun sürerse eklenti chrome://extensions sayfasında yeniden yüklenmelidir.';
      els.lockedNote.dataset.tone = 'warn';
      els.lockedNote.hidden = false;
    } else if (locked) {
      els.lockedNote.hidden = true;
    }
  }

  function showAcceptForm(previous) {
    // Opened in place of another page of Kâtip (src/ui/agreement-gate.js)
    els.lockedNote.hidden = !locked;
    els.acceptBlock.hidden = false;
    els.acceptedBlock.hidden = true;
    els.consentBar.hidden = false;
    gating = true;
    els.readBar.hidden = false;
    // A text short enough for the window is read at once
    checkRead();
    if (previous && previous.version && previous.version !== AGREEMENT_VERSION) {
      els.introText.textContent =
        `Kullanıcı sözleşmesi güncellendi (önceki onay: ${previous.version} sürümü). ` +
        'Kâtip’i kullanmaya devam etmek için güncel metnin okunup yeniden kabul edilmesi gerekir.';
    }
  }

  async function init() {
    let md = '';
    try {
      const resp = await fetch(chrome.runtime.getURL('SOZLESME.md'));
      if (!resp.ok) throw new Error(String(resp.status));
      md = await resp.text();
    } catch (err) {
      els.loadError.textContent = 'Sözleşme metni yüklenemedi. Eklenti yeniden yüklenip tekrar denenmelidir.';
      els.loadError.hidden = false;
      els.agreementText.hidden = true;
      return;
    }
    renderMarkdown(md, els.agreementText);

    const record = await readAgreementRecord();
    const { updateCheck } = globalThis.UyapDownloader;
    const emptied = await chrome.storage.session.get(updateCheck.RESET_MARK).catch(() => ({}));
    $('firstUse').hidden = Boolean(emptied[updateCheck.RESET_MARK]) || !updateCheck.isFirstUse(await chrome.storage.local.get(updateCheck.FIRST_KEYS).catch(() => null));
    if (isAgreementAccepted(record)) {
      showAccepted(record, false);
    } else {
      showAcceptForm(record);
    }
  }

  els.consentCheckbox.addEventListener('change', syncAccept);
  for (const r of portalRadios()) r.addEventListener('change', syncAccept);
  for (const r of logRadios()) r.addEventListener('change', syncAccept);

  els.acceptBtn.addEventListener('click', async () => {
    const mode = portalMode();
    const log = logMode();
    if (!readToEnd || !els.consentCheckbox.checked || !mode || (logSupported && !log)) return;
    // The licence of this version is accepted with it (named in the consent and kept with the record)
    const record = { version: AGREEMENT_VERSION, license: LICENSE_NAME, acceptedAt: Date.now() };
    const LOG_KEY = 'katip_etkinlik_v1';
    const got = await chrome.storage.local.get([STORAGE_KEYS.PORTAL_ADDITIONS, LOG_KEY]).catch(() => ({}));
    const portal = portalAdditions.choose(got && got[STORAGE_KEYS.PORTAL_ADDITIONS], mode);
    const put = { [STORAGE_KEYS.PORTAL_ADDITIONS]: portal };
    // The log's answer first (the background makes the log and writes its first line once the agreement is there)
    if (logSupported && log) put[LOG_KEY] = { ...((got && got[LOG_KEY]) || {}), on: log === 'on' };
    await chrome.storage.local.set(put);
    await chrome.storage.local.set({ [STORAGE_KEYS.AGREEMENT]: record });
    showAccepted(record, true);
    updateUi.refresh();
  });

  els.declineBtn.addEventListener('click', () => {
    els.consentCheckbox.checked = false;
    syncAccept();
    els.declineNote.hidden = false;
  });

  els.uninstallBtn.addEventListener('click', () => {
    try {
      chrome.management.uninstallSelf({ showConfirmDialog: true });
    } catch {
      window.open('chrome://extensions');
    }
  });

  els.closeBtn.addEventListener('click', () => window.close());

  // The look for a new version: its preference may be set before the agreement is accepted; no look is
  // made before that (the button stays off, and the background refuses it).
  const updateUi = globalThis.UyapDownloader.bindUpdateControls({ select: $('updatePref'), button: $('updateCheckBtn'), text: $('updateText') });

  init();
})();
