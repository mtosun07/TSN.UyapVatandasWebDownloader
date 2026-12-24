/**
 * The Hakkında page: version, licence, documents (from the package and on GitHub), developer,
 * source code, how to report a fault, and the look for a new version. Links open only when clicked.
 */
(function initKatipAboutPage() {
  'use strict';

  const ns = globalThis.UyapDownloader;
  const U = ns.updateCheck;
  const $ = (id) => document.getElementById(id);
  const manifest = chrome.runtime.getManifest();

  $('nameVersion').textContent = `Kâtip ${manifest.version}`;
  $('agreementLine').textContent = `Sürüm ${ns.AGREEMENT_VERSION}`;
  $('authorName').textContent = String(manifest.author || '');
  const home = String(manifest.homepage_url || '');
  $('homeLink').href = home;
  $('homeLink').textContent = home.replace(/^https:\/\//, '');
  $('repoLink').href = U.REPO_URL;
  $('repoLink').textContent = U.REPO_URL.replace(/^https:\/\//, '');
  $('releasesLink').href = U.RELEASES_URL;
  $('issuesLink').href = `${U.REPO_URL}/issues`;
  for (const a of document.querySelectorAll('a.gh')) a.href = `${U.REPO_URL}/blob/main/${a.dataset.file}`;

  // How a new version is put in place depends on where Kâtip came from (Chrome Web Mağazası or a folder)
  let installType = '';
  if (chrome.management && typeof chrome.management.getSelf === 'function') {
    chrome.management.getSelf().then((info) => { installType = (info && info.installType) || ''; }).catch(() => {});
  }
  const installHow = () => (installType === 'normal'
    ? 'Kâtip Chrome Web Mağazası’ndan kurulduğu için yeni sürümü Chrome kendisi kurar (mağazada yayımlandıktan sonra, genellikle birkaç saat içinde). Yeni sürümde kullanıcı sözleşmesi ya da lisans değiştiyse, yeni metinler kabul edilene kadar Kâtip kullanılamaz.'
    : 'Kâtip kendini güncellemez; yeni sürüm yukarıdaki adımlarla kurulur. Yeni sürümde kullanıcı sözleşmesi ya da lisans değiştiyse, yeni metinler kabul edilene kadar Kâtip kullanılamaz.');

  $('newerSteps').replaceChildren(...ns.UPDATE_STEPS.map((t) => Object.assign(document.createElement('li'), { textContent: t })));
  $('newerBackup').addEventListener('click', () => location.assign('../backup/backup.html'));
  // Works under way end with an update, and the backup is to be taken after them
  function drawWork() {
    const text = ns.updateWorkText(ns.workUi.running());
    $('newerWork').textContent = text;
    $('newerWork').hidden = !text;
  }
  ns.workUi.onDraw(drawWork);

  ns.bindUpdateControls({ select: $('updatePref'), button: $('updateCheckBtn'), text: $('updateText') }, (st) => {
    const newer = st && st.ok ? st.newer : null;
    $('newerBox').hidden = !newer;
    if (!newer) return;
    $('newerTitle').textContent = `Kâtip ${newer.version} yayımlandı.`;
    $('newerPage').href = newer.url;
    $('newerLicence').href = U.fileAt(newer.version, 'LICENSE');
    $('newerAgreement').href = U.fileAt(newer.version, 'SOZLESME.md');
    $('installHow').textContent = installHow();
    $('newerId').textContent = ns.UPDATE_NEW_ID_TEXT;
    $('newerId').hidden = !newer.newId;
    $('newerSteps').hidden = installType === 'normal';
    drawWork();
  });
})();
