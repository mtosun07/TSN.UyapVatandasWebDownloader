import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EXTENSION_ROOT = path.resolve(__dirname, '..');
// Headless Chrome on Linux does not apply chrome.downloads.onDeterminingFilename suggestions, so the
// exact on-disk naming is asserted strictly only on Windows (the target platform) or when forced.
const STRICT_NAMING = process.platform === 'win32' || process.env.E2E_STRICT_NAMING === '1';
const MOCK_HTML_PATH = path.join(__dirname, 'mock-uyap-portal.html');
const CHROME_BIN = process.env.CHROME_BIN || (
  process.platform === 'win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : '/usr/bin/google-chrome'
);

/**
 * Minimal pure-Node ASN.1 DER X.509v3 self-signed certificate generator for localhost HTTPS test server.
 */
function generateSelfSignedPem() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });

  const derLen = (len) => {
    if (len < 128) return Buffer.from([len]);
    const hex = len.toString(16).padStart(len > 255 ? 4 : 2, '0');
    const bytes = Buffer.from(hex, 'hex');
    return Buffer.concat([Buffer.from([0x80 | bytes.length]), bytes]);
  };
  const derWrap = (tag, body) => Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
  const derSeq = (...items) => derWrap(0x30, Buffer.concat(items));
  const derSet = (...items) => derWrap(0x31, Buffer.concat(items));
  const derOid = (bytes) => derWrap(0x06, Buffer.from(bytes));
  const derUtf8 = (str) => derWrap(0x0c, Buffer.from(str, 'utf8'));
  const derUtc = (dateStr) => derWrap(0x17, Buffer.from(dateStr, 'ascii'));
  const derInt = (buf) => {
    const b = buf[0] & 0x80 ? Buffer.concat([Buffer.from([0x00]), buf]) : buf;
    return derWrap(0x02, b);
  };

  // sha256WithRSAEncryption: 1.2.840.113549.1.1.11
  const algId = derSeq(derOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]), Buffer.from([0x05, 0x00]));
  // CN=vatandas.uyap.gov.tr (2.5.4.3)
  const cnAttr = derSeq(derOid([0x55, 0x04, 0x03]), derUtf8('vatandas.uyap.gov.tr'));
  const name = derSeq(derSet(cnAttr));
  const validity = derSeq(derUtc('250101000000Z'), derUtc('350101000000Z'));
  const version = derWrap(0xa0, derInt(Buffer.from([0x02])));
  const serial = derInt(crypto.randomBytes(8));

  const tbs = derSeq(version, serial, algId, name, validity, name, spkiDer);
  const sig = crypto.sign('sha256', tbs, privateKey);
  const sigBitString = derWrap(0x03, Buffer.concat([Buffer.from([0x00]), sig]));
  const certDer = derSeq(tbs, algId, sigBitString);

  const certPem = `-----BEGIN CERTIFICATE-----\n${certDer.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  return { certPem, keyPem };
}

class CdpPipeClient {
  constructor(proc) {
    this.toChrome = proc.stdio[3];
    this.fromChrome = proc.stdio[4];
    this.nextId = 1;
    this.pending = new Map();
    this.buf = '';
    this.exceptions = [];

    this.fromChrome.on('data', (chunk) => {
      this.buf += chunk.toString('utf8');
      let idx;
      while ((idx = this.buf.indexOf('\0')) !== -1) {
        const raw = this.buf.slice(0, idx);
        this.buf = this.buf.slice(idx + 1);
        if (!raw) continue;
        const msg = JSON.parse(raw);
        if (msg.method === 'Runtime.exceptionThrown') {
          this.exceptions.push(msg.params.exceptionDetails);
        }
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
          const text = (msg.params.args || []).map((a) => a.value || a.description || '').join(' ');
          this.exceptions.push({ text: `console.error: ${text}`, url: '', lineNumber: 0 });
        }
        if (msg.method === 'Log.entryAdded' && msg.params.entry && msg.params.entry.level === 'error') {
          this.exceptions.push({ text: `log: ${msg.params.entry.text}`, url: msg.params.entry.url || '', lineNumber: msg.params.entry.lineNumber || 0 });
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(`${msg.error.message} (${JSON.stringify(msg.error)})`));
          else resolve(msg.result);
        }
      }
    });
  }

  send(method, params = {}, sessionId = undefined) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      const payload = sessionId ? { id, method, params, sessionId } : { id, method, params };
      this.toChrome.write(JSON.stringify(payload) + '\0');
    });
  }

  async evalInSession(sessionId, expression) {
    const res = await this.send(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true
      },
      sessionId
    );
    if (res.exceptionDetails) {
      throw new Error(`Eval error: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Chrome throttles the timers of a tab that has stayed hidden for several minutes. The test drives
 * the UYAP tabs from extension pages opened next to them, so the portal tab is brought to the front
 * before every long tree walk or download run.
 */
async function bringToFront(cdp, urlPart) {
  const { targetInfos } = await cdp.send('Target.getTargets');
  const t = targetInfos.find((x) => x.type === 'page' && x.url.includes(urlPart));
  if (t) await cdp.send('Target.activateTarget', { targetId: t.targetId });
}

function listFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

async function waitForCondition(fn, timeoutMs = 30000, pollMs = 200, label = 'condition') {
  const start = Date.now();
  let lastVal;
  while (Date.now() - start < timeoutMs) {
    lastVal = await fn();
    if (lastVal) return lastVal;
    await sleep(pollMs);
  }
  throw new Error(`Timeout waiting for ${label}. Last value: ${JSON.stringify(lastVal)}`);
}

async function runE2E() {
  console.log('1. Starting local HTTPS mock UYAP server for vatandas.uyap.gov.tr...');
  const { certPem, keyPem } = generateSelfSignedPem();
  const mockHtml = fs.readFileSync(MOCK_HTML_PATH, 'utf8');

  const server = https.createServer({ key: keyPem, cert: certPem }, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(mockHtml);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `https://vatandas.uyap.gov.tr:${port}/main/vatandas/index.jsp`;

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uyap_ext_e2e_'));
  const userDataDir = path.join(tempRoot, 'profile');
  const downloadsDir = path.join(tempRoot, 'downloads');
  fs.mkdirSync(path.join(userDataDir, 'Default'), { recursive: true });
  fs.mkdirSync(downloadsDir, { recursive: true });

  // Configure Chrome's real Download preferences (no Save As prompt, allow automatic downloads)
  fs.writeFileSync(
    path.join(userDataDir, 'Default', 'Preferences'),
    JSON.stringify({
      download: {
        default_directory: downloadsDir,
        prompt_for_download: false,
        directory_upgrade: true
      },
      profile: {
        default_content_setting_values: {
          automatic_downloads: 1
        }
      }
    }),
    'utf8'
  );

  console.log('2. Launching isolated Chrome instance and loading unpacked extension...');
  const chromeProc = spawn(
    CHROME_BIN,
    [
      `--user-data-dir=${userDataDir}`,
      '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging',
      `--host-resolver-rules=MAP vatandas.uyap.gov.tr 127.0.0.1`,
      '--ignore-certificate-errors',
      '--no-first-run',
      '--no-proxy-server',
      '--no-default-browser-check',
      '--headless=new',
      // Chrome slows the timers of a tab hidden for 5 minutes to one per minute; here the grace
      // period is shortened so the hidden-tab scenario can verify the background wake service.
      '--enable-features=IntensiveWakeUpThrottling:grace_period_seconds/10',
      'about:blank'
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] }
  );

  const cdp = new CdpPipeClient(chromeProc);

  try {
    const extLoad = await cdp.send('Extensions.loadUnpacked', { path: EXTENSION_ROOT });
    const extId = extLoad.id;
    assert.ok(extId, 'Extension ID must be returned by Extensions.loadUnpacked');
    console.log(`   Loaded extension ID: ${extId}`);

    // Wait for service worker target
    const swTarget = await waitForCondition(async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(extId));
    }, 10000, 150, 'extension service worker');

    const { sessionId: swSession } = await cdp.send('Target.attachToTarget', {
      targetId: swTarget.targetId,
      flatten: true
    });
    await cdp.send('Runtime.enable', {}, swSession);
    await cdp.send('Log.enable', {}, swSession).catch(() => {});

    // =========================================================================
    // SCENARIO 0: End-user agreement is shown on install and blocks every action until accepted
    // =========================================================================
    console.log('3a. Testing Scenario 0: user agreement shown on first install, nothing works before consent...');
    const agreementTarget = await waitForCondition(async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.type === 'page' && t.url.includes(`${extId}/src/agreement/agreement.html`));
    }, 10000, 200, 'agreement page opened on install');
    const { sessionId: agreementSession } = await cdp.send('Target.attachToTarget', {
      targetId: agreementTarget.targetId,
      flatten: true
    });
    const agreementUi = await waitForCondition(async () => cdp.evalInSession(agreementSession, `(() => {
      const bar = document.getElementById('consentBar');
      if (!bar || bar.hidden) return null;
      return {
        headings: document.querySelectorAll('#agreementText h2').length,
        text: document.getElementById('agreementText').textContent,
        acceptDisabled: document.getElementById('acceptBtn').disabled
      };
    })()`), 10000, 200, 'agreement text rendered');
    assert.ok(agreementUi.headings >= 20, `All agreement articles must be rendered, found ${agreementUi.headings}`);
    assert.ok(agreementUi.text.includes('yalnızca UYAP Vatandaş Portal'), 'Scope must be stated in the agreement');
    assert.equal(agreementUi.acceptDisabled, true, 'Accept must stay disabled until the checkbox is ticked');

    const { targetId: gatePopupId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html`
    });
    const { sessionId: gatePopupSession } = await cdp.send('Target.attachToTarget', { targetId: gatePopupId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(
      gatePopupSession,
      `document.getElementById('agreementCard')?.hidden === false && document.getElementById('settingsSection')?.hidden === true`
    ), 10000, 150, 'popup agreement gate');
    const gateReady = await cdp.evalInSession(
      swSession,
      `chrome.runtime.sendMessage({ type: 'ENSURE_CONTENT_READY', tabId: 1, tabUrl: 'https://vatandas.uyap.gov.tr/' }).catch((e) => ({ err: String(e) }))`
    );
    assert.ok(!gateReady || gateReady.ok !== true, 'Service worker must refuse to prepare a tab before consent');

    await cdp.evalInSession(agreementSession, `
      const cb = document.getElementById('consentCheckbox');
      cb.checked = true; cb.dispatchEvent(new Event('change'));
      document.getElementById('acceptBtn').click();
      true`);
    const consentRecord = await waitForCondition(async () => cdp.evalInSession(
      swSession,
      `chrome.storage.local.get('katip_sozlesme_onayi').then((s) => s.katip_sozlesme_onayi || null)`
    ), 5000, 150, 'consent stored');
    assert.equal(consentRecord.version, '1.0');
    assert.ok(consentRecord.acceptedAt > 0);
    await cdp.send('Target.closeTarget', { targetId: gatePopupId });
    console.log('   ok: Agreement shown in full, popup gated, consent stored locally with its version.');

    // =========================================================================
    // SCENARIO 1: Inactive Evrak Tab Detection -> Activate Tab -> Pre-Start Scan
    // =========================================================================
    console.log('3. Testing Scenario 1: Case recognition, inactive Evrak tab activation, and pre-start counts...');
    const { targetId: portalTargetId } = await cdp.send('Target.createTarget', {
      url: `${baseUrl}?startOnInfoTab=1&failOnce=MOCK_TRANSIENT_ERR`
    });
    const { sessionId: portalSession } = await cdp.send('Target.attachToTarget', {
      targetId: portalTargetId,
      flatten: true
    });
    // Uncaught errors of the extension's scripts in the UYAP tab (shown on chrome://extensions as
    // "Hatalar") are collected and must stay empty.
    await cdp.send('Runtime.enable', {}, portalSession);
    await cdp.send('Log.enable', {}, portalSession).catch(() => {});
    await sleep(600);

    // Find Chrome tabId via service worker chrome.tabs.query
    const uyapTabId = await cdp.evalInSession(
      swSession,
      `chrome.tabs.query({ url: 'https://vatandas.uyap.gov.tr/*' }).then(tabs => tabs[0]?.id)`
    );
    assert.ok(typeof uyapTabId === 'number', 'Must resolve UYAP Chrome tabId');

    // Open extension popup targeting uyapTabId
    const { targetId: popupTargetId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${uyapTabId}`
    });
    const { sessionId: popupSession } = await cdp.send('Target.attachToTarget', {
      targetId: popupTargetId,
      flatten: true
    });

    // Wait until popup shows "Evrak Sekmesini Aç" button
    await waitForCondition(async () => {
      return cdp.evalInSession(
        popupSession,
        `document.getElementById('activateEvrakTabBtn')?.hidden === false`
      );
    }, 10000, 150, 'activateEvrakTabBtn visible');

    // Click "Evrak Sekmesini Aç"
    await cdp.evalInSession(popupSession, `document.getElementById('activateEvrakTabBtn').click()`);

    // Page 1 of 2: 2 main docs + 3 attachments under "Tüm Evraklar". "Son 20 Evrak" entries are not
    // counted until every page has been read.
    const preStartSummary = await waitForCondition(async () => {
      const data = await cdp.evalInSession(
        popupSession,
        `({
          caseVisible: document.getElementById('caseCard')?.hidden === false,
          title: (document.getElementById('caseNumber')?.textContent || '') + ' - ' + (document.getElementById('caseCourt')?.textContent || '') + ' - ' + (document.getElementById('caseKind')?.textContent || ''),
          main: document.getElementById('mainDocCount')?.textContent || '',
          att: document.getElementById('attachmentCount')?.textContent || '',
          total: document.getElementById('totalUniqueCount')?.textContent || '',
          dedupNote: document.getElementById('dedupNoteText')?.textContent || ''
        })`
      );
      return data && data.caseVisible && data.total === '5' ? data : null;
    }, 10000, 150, 'Page 1 pre-start summary');

    assert.equal(preStartSummary.title, '2024/999 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası');
    assert.equal(preStartSummary.main, '2');
    assert.equal(preStartSummary.att, '3');
    assert.equal(preStartSummary.total, '5');

    // "Tüm sayfaları say": the recent-folder copies (one of them listed under "Tüm Evraklar" only on
    // page 2, with another evrak_id) are dropped; the document found only there is counted once.
    await cdp.evalInSession(popupSession, `document.getElementById('scanAllPagesBtn').click()`);
    const allPagesSummary = await waitForCondition(async () => cdp.evalInSession(popupSession, `(() => {
      const text = document.getElementById('paginationText')?.textContent || '';
      if (!text.includes('tamamı')) return null;
      return {
        main: document.getElementById('mainDocCount').textContent,
        att: document.getElementById('attachmentCount').textContent,
        total: document.getElementById('totalUniqueCount').textContent,
        dedupNote: document.getElementById('dedupNoteText').textContent
      };
    })()`), 20000, 200, 'all pages counted');
    assert.deepEqual(
      { main: allPagesSummary.main, att: allPagesSummary.att, total: allPagesSummary.total },
      { main: '6', att: '3', total: '9' },
      JSON.stringify(allPagesSummary)
    );
    assert.ok(allPagesSummary.dedupNote.includes('6 kayıt'), `Expected recent-folder note, got: ${allPagesSummary.dedupNote}`);
    assert.equal(listFilesRecursive(downloadsDir).length, 0, 'Must NOT auto-start downloading before user clicks Başlat');
    console.log('   ok: Pre-start case recognition, deduplication, and zero auto-download verified.');

    // =========================================================================
    // SCENARIO 2: Multi-Page Batch Download + Failure Reporting + Retry + Re-run Skip
    // =========================================================================
    console.log('4. Testing Scenario 2: Multi-page batch download, collision handling, failure report & retry...');
    await cdp.evalInSession(popupSession, `
      document.getElementById('delayInput').value = '220';
      document.getElementById('delayInput').dispatchEvent(new Event('change'));
    `);
    await sleep(150);

    // Also set maxAutoRetries=0 temporarily via message so MOCK_TRANSIENT_ERR lands in failed list for explicit manual Retry test
    await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${uyapTabId}, { type: 'UPDATE_SETTINGS', settings: { delayMs: 220, maxAutoRetries: 0 } })`
    );
    await sleep(150);

    await bringToFront(cdp, 'startOnInfoTab=1');
    await cdp.evalInSession(popupSession, `document.getElementById('startBtn').click()`);

    // Wait for batch to finish with 1 simulated error (7 downloaded across Page 1 & Page 2, 1 failed)
    const firstRunResult = await waitForCondition(async () => {
      const st = await cdp.evalInSession(
        swSession,
        `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`
      );
      if (st && (st.runStatus === 'COMPLETED_WITH_ERRORS' || st.runStatus === 'COMPLETED')) {
        return st;
      }
      return null;
    }, 45000, 300, 'first batch run completion');

    assert.equal(firstRunResult.runStatus, 'COMPLETED_WITH_ERRORS');
    assert.equal(firstRunResult.progress.completed, 8);
    assert.equal(firstRunResult.failedCount, 1);
    assert.ok(firstRunResult.failedPreview[0].label.includes('Bilirkişi Raporu'));

    // Verify unrelated Save button on "Evrak Gönderme" tab was NEVER clicked
    const unrelatedClicked = await cdp.evalInSession(portalSession, `window.__unrelatedSaveClicked`);
    assert.equal(unrelatedClicked, false, 'Unrelated Save button must never be clicked');

    // Now click "Başarısız Evrakları Yeniden Dene (1)" in popup
    await waitForCondition(async () => {
      return cdp.evalInSession(
        popupSession,
        `!document.getElementById('retryFailedBtn').hidden`
      );
    }, 5000, 150, 'retryFailedBtn visible');

    await bringToFront(cdp, 'startOnInfoTab=1');
    await cdp.evalInSession(popupSession, `document.getElementById('retryFailedBtn').click()`);

    const retryResult = await waitForCondition(async () => {
      const st = await cdp.evalInSession(
        swSession,
        `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`
      );
      return st && st.runStatus === 'COMPLETED' ? st : null;
    }, 25000, 250, 'retry completion');

    assert.equal(retryResult.progress.completed, 9);
    assert.equal(retryResult.failedCount, 0);

    // Inspect downloaded files on disk
    await sleep(300);
    const downloadedFiles = listFilesRecursive(downloadsDir).filter((f) => !f.endsWith('.crdownload'));
    assert.equal(downloadedFiles.length, 9, `Expected 9 unique PDF files on disk, found: ${downloadedFiles.length}\n${downloadedFiles.join('\n')}`);

    const relPaths = downloadedFiles.map((f) => path.relative(downloadsDir, f).replace(/\\/g, '/')).sort();
    console.log('   Downloaded files hierarchy:\n    - ' + relPaths.join('\n    - '));

    // Verify subfolder organization, attachment padding, collision suffix, and valid PDF header
    // The planned relative paths (identical for the download run and folder sync) are checked on
    // every platform; the files on disk only where Chrome applies the suggested names.
    await bringToFront(cdp, 'startOnInfoTab=1');
    const mainManifest = await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${uyapTabId}, { type: 'BUILD_SYNC_MANIFEST' }).then(r => r?.state)`
    );
    // A document found only in "Son 20 Evrak" creates "Diğer Evraklar", so "Tüm Evraklar" is kept.
    const caseDir = 'UYAP_Evraklar/2024-999 - Örnek 1. Asliye Hukuk Mahkemesi';
    const esasDir = `${caseDir}/Tüm Evraklar/2024-999 (Hukuk Dava Dosyası)`;
    const e = '2024999-hukukdavadosyasi';
    // Every piece of information appears once: esas and type are carried by their UYAP folders.
    const plannedStems = mainManifest.entries.map((en) => en.stem);
    assert.deepEqual(plannedStems, [
      `${esasDir}/Dava Dilekçesi/20250310-101`,
      `${esasDir}/Genel Müzekkere/20250514-205-anaevrak`,
      `${esasDir}/Genel Müzekkere/20250514-205-ek-001`,
      `${esasDir}/Genel Müzekkere/20250514-205-ek-002`,
      `${esasDir}/Genel Müzekkere/20250514-205-ek-003`,
      `${esasDir}/Duruşma Tutanağı/20260107-nosuz`,
      `${esasDir}/Duruşma Tutanağı/20260107-nosuz-2`,
      `${esasDir}/Bilirkişi Raporu/20260219-310`,
      `${caseDir}/Diğer Evraklar/20261120-dosyanoyok-400-arakarar`
    ], JSON.stringify(plannedStems, null, 2));

    if (STRICT_NAMING) {
      for (const stem of plannedStems) {
        assert.ok(relPaths.includes(`${stem}.pdf`), `Missing on disk: ${stem}.pdf`);
      }
    } else {
      console.log('   (On-disk naming asserts skipped: onDeterminingFilename is inactive in this headless platform; planned paths verified.)');
    }

    // Every folder structure and attachment layout is planned from the same tree.
    const layoutStems = async (folderStructure, attachmentLayout) => {
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'UPDATE_SETTINGS', settings: { folderStructure: '${folderStructure}', attachmentLayout: '${attachmentLayout}' } })`);
      const m = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'BUILD_SYNC_MANIFEST' }).then(r => r?.state ?? r?.error)`);
      return typeof m === 'string' ? m : m.entries.map((en) => en.stem);
    };
    const flat = await layoutStems('flat', 'sideBySide');
    assert.equal(flat[1], `${caseDir}/20250514-${e}-205-genelmuzekkere-anaevrak`);
    assert.equal(flat[8], `${caseDir}/20261120-dosyanoyok-400-arakarar`);
    const byEsas = await layoutStems('byEsas', 'withAttachments');
    assert.equal(byEsas[0], `${caseDir}/2024-999 (Hukuk Dava Dosyası)/20250310-101-davadilekcesi`);
    assert.equal(byEsas[2], `${caseDir}/2024-999 (Hukuk Dava Dosyası)/20250514-205-genelmuzekkere/ek-001`);
    assert.equal(byEsas[8], `${caseDir}/Diğer Evraklar/20261120-dosyanoyok-400-arakarar`);
    const flatPerDoc = await layoutStems('flat', 'perDocument');
    // A document's own folder carries its name; the files in it carry only their role.
    assert.equal(flatPerDoc[0], `${caseDir}/20250310-${e}-101-davadilekcesi/evrak`);
    assert.equal(flatPerDoc[1], `${caseDir}/20250514-${e}-205-genelmuzekkere/anaevrak`);
    const treePerDoc = await layoutStems('uyapTree', 'perDocument');
    assert.equal(treePerDoc[0], `${esasDir}/Dava Dilekçesi/20250310-101/evrak`);
    assert.equal(treePerDoc[2], `${esasDir}/Genel Müzekkere/20250514-205/ek-001`);
    await layoutStems('uyapTree', 'sideBySide');

    for (const file of downloadedFiles) {
      const head = fs.readFileSync(file, 'utf8').slice(0, 8);
      assert.equal(head, '%PDF-1.4', `Downloaded file ${file} must contain valid PDF bytes`);
    }

    await bringToFront(cdp, 'startOnInfoTab=1');
    // Re-run batch and verify all 8 completed files are skipped without re-downloading
    await cdp.evalInSession(popupSession, `document.getElementById('startBtn').click()`);
    const rerunResult = await waitForCondition(async () => {
      const st = await cdp.evalInSession(
        swSession,
        `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`
      );
      return st && st.runStatus === 'COMPLETED' && st.progress.skipped === 9 ? st : null;
    }, 20000, 250, 'rerun skip completion');

    assert.equal(rerunResult.progress.completed, 0, 'Must download 0 files on re-run when all 9 already exist');
    assert.equal(rerunResult.progress.skipped, 9, 'Must skip all 9 completed files on re-run');
    assert.equal(listFilesRecursive(downloadsDir).length, 9);

    // Inspect chrome.storage.local to ensure no evrak_id or plain-text PII is stored
    const rawStorageJson = await cdp.evalInSession(
      swSession,
      `chrome.storage.local.get(null).then(s => JSON.stringify(s))`
    );
    assert.ok(!rawStorageJson.includes('MOCK_DOC_'), 'evrak_id must NEVER be persisted in chrome.storage');
    assert.ok(!rawStorageJson.includes('MOCK_ATT_'), 'attachment evrak_id must NEVER be persisted in chrome.storage');
    assert.ok(!rawStorageJson.includes('MOCK_REC_'), 'recent-folder evrak_id must NEVER be persisted in chrome.storage');
    assert.ok(!rawStorageJson.includes('Örnek 1. Asliye'), 'Case title must be hashed, not stored in plain text');
    console.log('   ok: Multi-page download, retry, skip-on-rerun, and privacy-safe storage verified.');

    // =========================================================================
    // SCENARIO 3: Pause & Resume Mid-Batch
    // =========================================================================
    console.log('5. Testing Scenario 3: Pause and Resume mid-batch...');
    await cdp.evalInSession(popupSession, `document.getElementById('clearHistoryBtn').click()`);
    await sleep(300);
    await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${uyapTabId}, { type: 'UPDATE_SETTINGS', settings: { delayMs: 800, maxAutoRetries: 1 } })`
    );
    await sleep(150);

    await bringToFront(cdp, 'startOnInfoTab=1');
    await cdp.evalInSession(popupSession, `document.getElementById('startBtn').click()`);

    // Wait until at least 1 item completes, then Pause
    await waitForCondition(async () => {
      const st = await cdp.evalInSession(
        swSession,
        `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`
      );
      return st && st.progress.completed >= 1 && st.runStatus === 'RUNNING';
    }, 15000, 150, 'at least 1 completed before pause');

    await cdp.evalInSession(popupSession, `document.getElementById('pauseBtn').click()`);
    const pausedState = await waitForCondition(async () => {
      const st = await cdp.evalInSession(
        swSession,
        `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`
      );
      return st && st.runStatus === 'PAUSED' ? st : null;
    }, 5000, 100, 'PAUSED status');

    assert.ok(pausedState.progress.completed < 9, 'Must pause before finishing all 9 items');

    // Speed delay back down and Resume
    await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${uyapTabId}, { type: 'UPDATE_SETTINGS', settings: { delayMs: 200 } })`
    );
    await bringToFront(cdp, 'startOnInfoTab=1');
    await cdp.evalInSession(popupSession, `document.getElementById('resumeBtn').click()`);

    const resumedFinal = await waitForCondition(async () => {
      const st = await cdp.evalInSession(
        swSession,
        `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`
      );
      return st && st.runStatus === 'COMPLETED' ? st : null;
    }, 35000, 250, 'resumed batch completion');

    assert.equal(resumedFinal.progress.completed, 9);
    console.log('   ok: Pause and Resume verified.');

    // =========================================================================
    // SCENARIO 4: Early Detection & Explicit Fallback Flow (viewerNoAutoClick=1)
    // =========================================================================
    if (process.env.E2E_SKIP_FALLBACK === '1') {
      console.log('6. Scenario 4 skipped (E2E_SKIP_FALLBACK=1).');
    } else {
    console.log('6. Testing Scenario 4: Early detection when chrome.downloads event does not fire -> Fallback Flow...');
    const { targetId: fbTargetId } = await cdp.send('Target.createTarget', {
      url: `${baseUrl}?viewerNoAutoClick=1&singlePage=1`
    });
    await sleep(600);

    const fbTabId = await cdp.evalInSession(
      swSession,
      `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*viewerNoAutoClick=1*' }).then(tabs => tabs[0]?.id)`
    );
    assert.ok(typeof fbTabId === 'number', 'Must resolve fallback test tabId');

    await cdp.evalInSession(
      swSession,
      `chrome.runtime.sendMessage({ type: 'ENSURE_CONTENT_READY', tabId: ${fbTabId}, tabUrl: '${baseUrl}?viewerNoAutoClick=1&singlePage=1' })`
    );
    // Inject scripts via SW helper directly by opening popup for fbTabId
    const { targetId: fbPopupId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${fbTabId}`
    });
    const { sessionId: fbPopupSession } = await cdp.send('Target.attachToTarget', {
      targetId: fbPopupId,
      flatten: true
    });

    await waitForCondition(async () => {
      return cdp.evalInSession(
        fbPopupSession,
        `document.getElementById('totalUniqueCount')?.textContent === '6'`
      );
    }, 10000, 150, 'fallback tab ready');

    // Clear case history so all 6 items on singlePage=1 are downloaded via Fallback Flow
    await cdp.evalInSession(fbPopupSession, `document.getElementById('clearHistoryBtn').click()`);
    await sleep(250);
    await bringToFront(cdp, 'viewerNoAutoClick=1');
    await cdp.evalInSession(fbPopupSession, `document.getElementById('startBtn').click()`);

    const fbDone = await waitForCondition(async () => {
      const st = await cdp.evalInSession(
        swSession,
        `chrome.tabs.sendMessage(${fbTabId}, { type: 'GET_STATE' }).then(r => r?.state)`
      );
      if (st && (st.runStatus === 'COMPLETED' || st.runStatus === 'COMPLETED_WITH_ERRORS' || st.runStatus === 'PAUSED' || st.runStatus === 'ERROR')) {
        return st;
      }
      return null;
    }, 300000, 400, 'fallback download completion');

    if (fbDone.runStatus !== 'COMPLETED') {
      throw new Error('Fallback state unexpected: ' + JSON.stringify(fbDone, null, 2));
    }

    assert.equal(fbDone.progress.completed, 6);
    if (STRICT_NAMING) {
      assert.equal(fbDone.downloadMode, 'FALLBACK_API_DOWNLOAD', 'Must switch explicitly to FALLBACK_API_DOWNLOAD mode');
    } else {
      assert.notEqual(fbDone.downloadMode, 'PRIMARY_EVENTS', 'Must switch explicitly to a fallback mode');
    }
    console.log('   ok: Early detection & Fallback Download Flow verified.');
    }

    // =========================================================================
    // SCENARIO 5: Unexpected DOM Structure Safe Halt (unexpectedDom=1)
    // =========================================================================
    console.log('7. Testing Scenario 5: Safe halt and clear Turkish message on unexpected DOM structure...');
    await cdp.send('Target.createTarget', {
      url: `${baseUrl}?unexpectedDom=1`
    });
    await sleep(600);

    const badDomTabId = await cdp.evalInSession(
      swSession,
      `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*unexpectedDom=1*' }).then(tabs => tabs[0]?.id)`
    );
    const { targetId: badPopupId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${badDomTabId}`
    });
    const { sessionId: badPopupSession } = await cdp.send('Target.attachToTarget', {
      targetId: badPopupId,
      flatten: true
    });

    const badDomUi = await waitForCondition(async () => {
      const res = await cdp.evalInSession(
        badPopupSession,
        `({
          noticeVisible: document.getElementById('portalNoticeCard')?.hidden === false,
          text: document.getElementById('portalNoticeText')?.textContent || '',
          startHidden: document.getElementById('startBtn')?.hidden === true
        })`
      );
      return res && res.noticeVisible && res.text.includes('Beklenmeyen sayfa yapısı') ? res : null;
    }, 10000, 150, 'unexpected DOM notice');

    assert.equal(badDomUi.startHidden, true, 'Start button must be hidden on unexpected DOM');
    console.log('   ok: Unexpected DOM safe halt verified.');

    // =========================================================================
    // SCENARIO 6: UYAP session timeout -> Hata.html is discarded, batch pauses, resumes after re-login
    // =========================================================================
    console.log('8. Testing Scenario 6: Session timeout (Hata.html) detection, auto-pause and confirmed resume...');
    await cdp.send('Target.createTarget', {
      url: `${baseUrl}?singlePage=1&sessionExpireAfter=2`
    });
    await sleep(700);
    const seTabId = await cdp.evalInSession(
      swSession,
      `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*sessionExpireAfter=2*' }).then(tabs => tabs[0]?.id)`
    );
    assert.ok(typeof seTabId === 'number', 'Must resolve session-expiry test tabId');
    const { targetId: sePopupId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${seTabId}`
    });
    const { sessionId: sePopupSession } = await cdp.send('Target.attachToTarget', { targetId: sePopupId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(
      sePopupSession,
      `document.getElementById('totalUniqueCount')?.textContent === '6'`
    ), 10000, 150, 'session-expiry tab ready');

    await cdp.evalInSession(sePopupSession, `document.getElementById('clearHistoryBtn').click()`);
    await sleep(250);
    const filesBeforeSe = listFilesRecursive(downloadsDir).length;
    await bringToFront(cdp, 'sessionExpireAfter=2');
    await cdp.evalInSession(sePopupSession, `document.getElementById('startBtn').click()`);

    const sePaused = await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${seTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && st.runStatus === 'PAUSED' && st.pauseReason === 'SESSION_EXPIRED' ? st : null;
    }, 30000, 200, 'PAUSED due to SESSION_EXPIRED');
    assert.equal(sePaused.progress.completed, 2, 'Exactly the 2 pre-timeout documents must be completed');
    assert.equal(sePaused.progress.failed, 0, 'Timeout must not be counted as failed documents');
    assert.ok(sePaused.sessionCheckpoint && sePaused.sessionCheckpoint.reason === 'SESSION_EXPIRED');

    const resumeLabel = await waitForCondition(async () => cdp.evalInSession(
      sePopupSession,
      `(() => { const b = document.getElementById('resumeBtn'); return b && !b.hidden ? b.textContent : null; })()`
    ), 5000, 150, 'resume button for session expiry');
    assert.equal(resumeLabel, 'Giriş yaptım, devam et');

    await sleep(1500);
    const htmlOnDisk = listFilesRecursive(downloadsDir).filter((f) => /\.html?$/i.test(f));
    assert.equal(htmlOnDisk.length, 0, `Hata.html must never be kept on disk, found: ${htmlOnDisk.join(', ')}`);

    // Simulate re-login in the same page, then confirm in popup
    const { sessionId: seTabSession } = await cdp.send('Target.attachToTarget', {
      targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('sessionExpireAfter=2')).targetId,
      flatten: true
    });
    await cdp.evalInSession(seTabSession, `window.__uyapRelogin(); true`);
    await bringToFront(cdp, 'sessionExpireAfter=2');
    await cdp.evalInSession(sePopupSession, `document.getElementById('resumeBtn').click()`);

    const seDone = await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${seTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && (st.runStatus === 'COMPLETED' || st.runStatus === 'COMPLETED_WITH_ERRORS') ? st : null;
    }, 40000, 250, 'completion after re-login');
    assert.equal(seDone.runStatus, 'COMPLETED');
    assert.equal(seDone.progress.completed, 6);
    assert.equal(seDone.sessionCheckpoint, null, 'Checkpoint must be cleared after a complete run');
    await sleep(800);
    const filesAfterSe = listFilesRecursive(downloadsDir).filter((f) => !f.endsWith('.crdownload'));
    assert.equal(filesAfterSe.length - filesBeforeSe, 6, 'Exactly 6 real documents must be added');
    assert.equal(filesAfterSe.filter((f) => /\.html?$/i.test(f)).length, 0, 'No Hata.html may remain');
    console.log('   ok: Session timeout detection, Hata.html discard, pause and confirmed resume verified.');

    // =========================================================================
    // SCENARIO 7: Folder sync page — verify folder, purge broken files, mark completed, resume missing only
    // =========================================================================
    console.log('9. Testing Scenario 7: Folder sync (verify existing folder, discard Hata.html, download only missing)...');
    const { targetId: syncPageId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/sync/sync.html?tabId=${seTabId}`
    });
    const { sessionId: syncSession } = await cdp.send('Target.attachToTarget', { targetId: syncPageId, flatten: true });
    await sleep(600);
    await bringToFront(cdp, 'sessionExpireAfter=2');
    await cdp.evalInSession(syncSession, `document.getElementById('scanBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(
      syncSession,
      `document.getElementById('pickBtn').disabled === false`
    ), 20000, 200, 'sync manifest ready');

    const manifest = await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${seTabId}, { type: 'BUILD_SYNC_MANIFEST' }).then(r => r?.state)`
    );
    assert.equal(manifest.entries.length, 6);
    assert.ok(!JSON.stringify(manifest).includes('MOCK_DOC_'), 'Manifest must not expose evrak_id');

    // Build a synthetic previous-download folder: 3 real files, 1 Hata.html saved under a doc name, 1 missing.
    const { createRequire } = await import('node:module');
    const req = createRequire(import.meta.url);
    const naming = req('../src/shared/naming.js');
    const fsync = req('../src/shared/folder-sync.js');
    const relFor = (i, ext) => fsync.stemRelativeToCase(manifest.entries[i].stem, naming.finalizeRelativeFilename) + ext;
    // The native folder picker cannot be automated: a real directory in the extension's private
    // file system (OPFS) is returned instead. It is a genuine FileSystemDirectoryHandle, so reading,
    // deleting and writing go through exactly the same code paths as a folder chosen by the user.
    const fakeFolder = (name, files) => `(async () => {
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry(${JSON.stringify(name)}, { recursive: true }).catch(() => {});
      const rootHandle = await opfs.getDirectoryHandle(${JSON.stringify(name)}, { create: true });
      for (const f of ${JSON.stringify(files)}) {
        const parts = f.path.split('/');
        let dir = rootHandle;
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
        const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
        const w = await fh.createWritable();
        await w.write(new Uint8Array(f.size));
        await w.close();
      }
      window.showDirectoryPicker = async () => rootHandle;
      return true;
    })()`;
    const opfsList = (name) => `(async () => {
      const out = [];
      const walk = async (dir, prefix) => {
        for await (const [n, h] of dir.entries()) {
          if (h.kind === 'directory') await walk(h, prefix + n + '/');
          else out.push({ path: prefix + n, size: (await h.getFile()).size });
        }
      };
      const opfs = await navigator.storage.getDirectory();
      await walk(await opfs.getDirectoryHandle(${JSON.stringify(name)}), '');
      return out.sort((x, y) => x.path.localeCompare(y.path));
    })()`;
    await cdp.evalInSession(syncSession, fakeFolder(manifest.caseFolderName, [
      { path: relFor(0, '.pdf'), size: 2048 },
      { path: relFor(1, '.pdf'), size: 2048 },
      { path: relFor(2, '.html'), size: 437 },
      { path: relFor(3, '.pdf'), size: 2048 }
    ]));
    await cdp.evalInSession(syncSession, `document.getElementById('pickBtn').click()`);

    const syncUi = await waitForCondition(async () => cdp.evalInSession(syncSession, `(() => {
      if (document.getElementById('resultBlock').hidden) return null;
      return {
        matched: document.getElementById('stMatched').textContent,
        missing: document.getElementById('stMissing').textContent,
        broken: document.getElementById('stBroken').textContent,
        matchVisible: !document.getElementById('matchBox').hidden,
        mismatchVisible: !document.getElementById('mismatchBox').hidden
      };
    })()`), 10000, 200, 'sync analysis');
    assert.deepEqual(
      { matched: syncUi.matched, missing: syncUi.missing, broken: syncUi.broken },
      { matched: '3', missing: '3', broken: '1' },
      JSON.stringify(syncUi)
    );
    assert.equal(syncUi.matchVisible, true);
    assert.equal(syncUi.mismatchVisible, false);

    await cdp.evalInSession(syncSession, `document.getElementById('applyBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(
      syncSession,
      `!document.getElementById('startRow').hidden`
    ), 10000, 200, 'sync applied');

    const afterPurge = await cdp.evalInSession(syncSession, opfsList(manifest.caseFolderName));
    assert.equal(afterPurge.length, 3, 'Exactly the one Hata.html file must be deleted');
    assert.ok(afterPurge.every((f) => f.path.endsWith('.pdf')), JSON.stringify(afterPurge));
    const afterSync = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${seTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
    assert.equal(afterSync.scanSummary.alreadyCompletedCount, 3, 'Exactly the 3 verified files must be marked completed');

    await bringToFront(cdp, 'sessionExpireAfter=2');
    await cdp.evalInSession(syncSession, `document.getElementById('startMissingBtn').click()`);
    const syncRun = await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${seTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && st.runStatus === 'COMPLETED' && st.progress.skipped === 3 ? st : null;
    }, 30000, 250, 'missing-only run');
    assert.equal(syncRun.progress.completed, 3, 'Only the 3 missing documents must be downloaded');

    // The missing documents must land in the folder chosen on the sync page, not in Chrome's
    // download folder.
    const syncFolderAfter = await cdp.evalInSession(syncSession, opfsList(manifest.caseFolderName));
    const expectedPaths = [0, 1, 2, 3, 4, 5].map((i) => relFor(i, '.pdf')).sort((x, y) => x.localeCompare(y));
    assert.deepEqual(syncFolderAfter.map((f) => f.path), expectedPaths, JSON.stringify(syncFolderAfter, null, 2));
    assert.ok(syncFolderAfter.every((f) => f.size > 0), 'Written documents must not be empty');
    assert.equal(listFilesRecursive(downloadsDir).filter((f) => !f.endsWith('.crdownload')).length, filesAfterSe.length, 'Nothing may be added to Chrome’s download folder');

    // Mismatch warning for a foreign folder
    await cdp.evalInSession(syncSession, fakeFolder('Baska Klasor', [{ path: '2019/baska-dava-evraki.pdf', size: 900 }]));
    await cdp.evalInSession(syncSession, `document.getElementById('pickBtn').click()`);
    const mismatchUi = await waitForCondition(async () => cdp.evalInSession(syncSession, `(() => {
      const box = document.getElementById('mismatchBox');
      return box.hidden ? null : box.textContent;
    })()`), 10000, 200, 'mismatch warning');
    assert.ok(mismatchUi.includes('bu dava dosyasına ait değil gibi görünüyor'));
    await cdp.evalInSession(syncSession, `document.getElementById('applyBtn').click()`);
    await sleep(300);
    const blockedText = await cdp.evalInSession(syncSession, `document.getElementById('globalError').textContent`);
    assert.ok(blockedText.includes('yine de devam edilsin'), 'Apply must be blocked until the user explicitly confirms');
    console.log('   ok: Folder verification, mismatch warning, broken-file detection and missing-only resume verified.');

    // =========================================================================
    // SCENARIO 8: Two different evrak with identical visible metadata must never be merged
    // =========================================================================
    console.log('10. Testing Scenario 8: identical-metadata twin documents are counted, synced and downloaded separately...');
    await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&twin=1` });
    await sleep(700);
    const twTabId = await cdp.evalInSession(
      swSession,
      `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*twin=1*' }).then(tabs => tabs[0]?.id)`
    );
    assert.ok(typeof twTabId === 'number', 'Must resolve twin test tabId');
    await waitForCondition(async () => {
      const r = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${twTabId}, { type: 'GET_STATE' }).then(r => r?.state?.portalStatus).catch(() => null)`);
      return r === 'READY';
    }, 10000, 200, 'twin tab ready');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${twTabId}, { type: 'CLEAR_CASE_HISTORY' })`);

    await bringToFront(cdp, 'twin=1');
    const twManifest = await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${twTabId}, { type: 'BUILD_SYNC_MANIFEST' }).then(r => r?.state)`
    );
    assert.equal(twManifest.entries.length, 8, 'Twin main document and its attachment must both be listed');
    const twins = twManifest.entries.filter((e) => e.c > 0);
    assert.equal(twins.length, 2, 'Exactly the twin main document and its attachment are flagged');
    assert.equal(new Set(twManifest.entries.map((e) => e.h)).size, 8, 'Every entry must have its own identity');
    assert.equal(new Set(twManifest.entries.map((e) => e.stem)).size, 8, 'Every entry must have its own file name');

    // Typical situation: the folder holds the 5 ordinary files, the twins were never saved.
    const { targetId: twSyncId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/sync/sync.html?tabId=${twTabId}`
    });
    const { sessionId: twSync } = await cdp.send('Target.attachToTarget', { targetId: twSyncId, flatten: true });
    await sleep(600);
    await bringToFront(cdp, 'twin=1');
    await cdp.evalInSession(twSync, `document.getElementById('scanBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(twSync, `document.getElementById('pickBtn').disabled === false`), 20000, 200, 'twin manifest ready');
    const twRel = (e, ext) => fsync.stemRelativeToCase(e.stem, naming.finalizeRelativeFilename) + ext;
    await cdp.evalInSession(twSync, fakeFolder(twManifest.caseFolderName,
      twManifest.entries.filter((e) => e.c === 0).map((e) => ({ path: twRel(e, '.pdf'), size: 2048 }))));
    await cdp.evalInSession(twSync, `document.getElementById('pickBtn').click()`);
    const twUi = await waitForCondition(async () => cdp.evalInSession(twSync, `(() => {
      if (document.getElementById('resultBlock').hidden) return null;
      return {
        matched: document.getElementById('stMatched').textContent,
        missing: document.getElementById('stMissing').textContent,
        same: document.getElementById('sameIdentityCount').textContent
      };
    })()`), 10000, 200, 'twin sync analysis');
    assert.deepEqual(twUi, { matched: '6', missing: '2', same: '2' }, JSON.stringify(twUi));

    await cdp.evalInSession(twSync, `document.getElementById('applyBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(twSync, `!document.getElementById('startRow').hidden`), 10000, 200, 'twin sync applied');
    await bringToFront(cdp, 'twin=1');
    await cdp.evalInSession(twSync, `document.getElementById('startMissingBtn').click()`);
    const twRun = await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${twTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && (st.runStatus === 'COMPLETED' || st.runStatus === 'COMPLETED_WITH_ERRORS') ? st : null;
    }, 40000, 250, 'twin missing-only run');
    assert.equal(twRun.runStatus, 'COMPLETED');
    assert.equal(twRun.progress.skipped, 6);
    assert.equal(twRun.progress.completed, 2, 'Both twin entries must be downloaded');
    console.log('   ok: Identical-metadata twins are kept apart in counting, sync and download.');

    // =========================================================================
    // SCENARIO 9: Remembered download location outside Chrome's download folder; root name persists
    // =========================================================================
    console.log('11. Testing Scenario 9: remembered download folder (direct write) and remembered root folder name...');
    const { targetId: rlPopupId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${twTabId}`
    });
    const { sessionId: rlPopup } = await cdp.send('Target.attachToTarget', { targetId: rlPopupId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(rlPopup, `document.getElementById('totalUniqueCount')?.textContent === '8'`), 10000, 150, 'popup ready');
    // Typing a new root name and closing the popup at once must still keep the name.
    await cdp.evalInSession(rlPopup, `(() => { const i = document.getElementById('rootFolderInput'); i.value = 'Dava_Evraklarim'; i.dispatchEvent(new Event('input')); return true; })()`);
    await sleep(600);
    await cdp.send('Target.closeTarget', { targetId: rlPopupId });
    const storedRootAny = await cdp.evalInSession(swSession, `chrome.storage.local.get('uyap_dl_settings_v1').then(s => s.uyap_dl_settings_v1?.rootFolderName || null)`);
    assert.equal(storedRootAny, 'Dava_Evraklarim', 'Root folder name must be stored without a separate confirmation');

    // Choose a folder outside Chrome's download folder (OPFS stands in for the native picker).
    await cdp.evalInSession(twSync, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry('IndirmeYeri', { recursive: true }).catch(() => {});
      const handle = await opfs.getDirectoryHandle('IndirmeYeri', { create: true });
      await UyapDownloader.folderStore.saveFolderRecord('root', { handle });
      return true;
    })()`);
    const { targetId: rlPopup2Id } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${twTabId}`
    });
    const { sessionId: rlPopup2 } = await cdp.send('Target.attachToTarget', { targetId: rlPopup2Id, flatten: true });
    const locationUi = await waitForCondition(async () => cdp.evalInSession(rlPopup2, `(() => {
      const t = document.getElementById('locationText')?.textContent;
      return t === 'IndirmeYeri' ? { t, rootHidden: document.getElementById('rootFolderField').hidden } : null;
    })()`), 10000, 150, 'download location shown in popup');
    assert.equal(locationUi.rootHidden, true, 'Root name field is not used when a folder is chosen');
    assert.equal(
      await cdp.evalInSession(rlPopup2, `document.getElementById('rootFolderInput').value`),
      'Dava_Evraklarim',
      'Popup must show the remembered root name'
    );

    const filesBeforeRoot = listFilesRecursive(downloadsDir).length;
    await cdp.evalInSession(rlPopup2, `document.getElementById('clearHistoryBtn').click()`);
    await sleep(400);
    await bringToFront(cdp, 'twin=1');
    await cdp.evalInSession(rlPopup2, `document.getElementById('startBtn').click()`);
    const rlRun = await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${twTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && st.runStatus === 'COMPLETED' && st.progress.completed === 8 ? st : null;
    }, 60000, 250, 'run into chosen folder');
    assert.equal(rlRun.runStatus, 'COMPLETED');
    assert.equal(rlRun.progress.completed, 8);
    const chosen = await cdp.evalInSession(twSync, opfsList('IndirmeYeri'));
    assert.equal(chosen.length, 8, JSON.stringify(chosen, null, 2));
    assert.ok(chosen.every((f) => f.path.startsWith(`${twManifest.caseFolderName}/Tüm Evraklar/`) || f.path.startsWith(`${twManifest.caseFolderName}/Diğer Evraklar/`)), JSON.stringify(chosen, null, 2));
    assert.ok(chosen.some((f) => f.path.endsWith('/20250514-205-2-anaevrak.pdf')), 'Twin naming must be kept');
    assert.equal(listFilesRecursive(downloadsDir).length, filesBeforeRoot, 'Nothing may be added to Chrome’s download folder');
    const { targetId: folderPageId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/folder/folder.html` });
    const { sessionId: folderPage } = await cdp.send('Target.attachToTarget', { targetId: folderPageId, flatten: true });
    const folderText = await waitForCondition(async () => cdp.evalInSession(folderPage,
      `(() => { const t = document.getElementById('currentText')?.textContent || ''; return t.includes('IndirmeYeri') ? t : null; })()`), 10000, 150, 'folder page');
    assert.equal(folderText, 'Seçilen klasör: IndirmeYeri');
    await cdp.evalInSession(folderPage, `document.getElementById('resetBtn').click(); true`);
    await waitForCondition(async () => cdp.evalInSession(folderPage,
      `(document.getElementById('currentText')?.textContent || '').startsWith('Chrome indirme klasörü')`), 5000, 150, 'folder reset');
    await cdp.send('Target.closeTarget', { targetId: folderPageId });
    console.log('   ok: Documents written into the remembered folder; root folder name kept.');
    // =========================================================================
    // Long paths: the run waits for the user's choice in the popup, then continues
    // =========================================================================
    console.log('11b. Testing long paths: a very long court name; the run waits for a shortening choice...');
    await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&longCourt=1` });
    await sleep(700);
    const lcTabId = await cdp.evalInSession(
      swSession,
      `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*longCourt=1*' }).then(tabs => tabs[0]?.id)`
    );
    assert.ok(typeof lcTabId === 'number', 'Must resolve long-court tabId');
    const { targetId: lcPopupId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${lcTabId}`
    });
    const { sessionId: lcPopup } = await cdp.send('Target.attachToTarget', { targetId: lcPopupId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(lcPopup, `document.getElementById('totalUniqueCount')?.textContent === '6'`), 15000, 200, 'long-court tab ready');
    const lcState = (expr = 'r?.state') => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${lcTabId}, { type: 'GET_STATE' }).then(r => ${expr})`);

    // Folder sync cannot decide by itself.
    await bringToFront(cdp, 'longCourt=1');
    const lcSyncErr = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${lcTabId}, { type: 'BUILD_SYNC_MANIFEST' }).then(r => r?.error || '')`);
    assert.ok(lcSyncErr.includes('kısaltma seçimi'), lcSyncErr);

    await cdp.evalInSession(lcPopup, `document.getElementById('startBtn').click()`);
    const awaiting = await waitForCondition(async () => {
      const st = await lcState();
      return st && st.runStatus === 'AWAITING_DECISION' ? st : null;
    }, 30000, 250, 'run waiting for a naming decision');
    const nd = awaiting.namingDecision;
    assert.ok(nd && nd.overflowCount > 0, JSON.stringify(nd));
    assert.equal(awaiting.progress.completed + awaiting.progress.skipped, 0, 'Nothing may be saved before the decision');
    // In the UYAP tree the type is carried by its UYAP folder only: shortening types cannot help.
    assert.deepEqual(['caseFolder', 'equalize', 'uniform', 'combined'].map((m) => nd.options[m].feasible), [true, false, false, true]);
    const card = await waitForCondition(async () => cdp.evalInSession(lcPopup, `(() => {
      const c = document.getElementById('namingCard');
      if (!c || c.hidden) return null;
      return {
        radios: c.querySelectorAll('input[name="namingMode"]').length,
        disabled: c.querySelectorAll('input[name="namingMode"]:disabled').length
      };
    })()`), 10000, 200, 'naming card in the popup');
    assert.deepEqual(card, { radios: 4, disabled: 2 });
    // A name that is too long is refused with a message; the run keeps waiting.
    await cdp.evalInSession(lcPopup, `(() => {
      document.querySelector('input[name="namingMode"][value="caseFolder"]').click();
      document.getElementById('namingCaseFolderInput').value = ${JSON.stringify('x'.repeat(140))};
      document.getElementById('namingSubmitBtn').click();
    })()`);
    await waitForCondition(async () => cdp.evalInSession(lcPopup,
      `(() => { const e = document.getElementById('namingError'); return e && !e.hidden && e.textContent; })()`), 10000, 200, 'refusal of a too long name');
    assert.equal((await lcState()).runStatus, 'AWAITING_DECISION');
    await cdp.evalInSession(lcPopup, `(() => {
      document.getElementById('namingCaseFolderInput').value = '2024-999 Deniz İhtisas';
      document.getElementById('namingSubmitBtn').click();
    })()`);
    let lastSeen = null;
    const afterDecision = await waitForCondition(async () => {
      const st = await lcState();
      lastSeen = st && { runStatus: st.runStatus, action: st.currentActionText, lastError: st.lastError, progress: st.progress };
      return st && st.runStatus === 'COMPLETED' ? st : null;
    }, 60000, 250, 'run after the naming decision').catch((err) => {
      throw new Error(`${err.message} ${JSON.stringify(lastSeen)}`);
    });
    assert.equal(afterDecision.progress.completed, 6);
    // The stored decision is used by folder sync as well; every path fits.
    const decided = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${lcTabId}, { type: 'BUILD_SYNC_MANIFEST' }).then(r => r?.state)`);
    assert.equal(decided.caseFolderName, '2024-999 Deniz İhtisas');
    const lcCase = `${decided.rootFolderName}/2024-999 Deniz İhtisas`;
    for (const en of decided.entries) {
      assert.ok(`${en.stem}.pdf`.length <= 230, en.stem);
      assert.ok(en.stem.startsWith(`${lcCase}/`), en.stem);
    }
    assert.ok(decided.entries.some((en) => en.stem === `${lcCase}/Tüm Evraklar/2024-999 (Hukuk Dava Dosyası)/Genel Müzekkere/20250514-205-anaevrak`),
      JSON.stringify(decided.entries.map((en) => en.stem), null, 2));
    await cdp.send('Target.closeTarget', { targetId: lcPopupId });
    console.log('   ok: Long paths are decided by the user before anything is saved.');

    // =========================================================================
    // SCENARIO 10: Download keeps its pace while the UYAP tab stays hidden (background wake service)
    // =========================================================================
    console.log('12. Testing Scenario 10: download in a hidden UYAP tab is not slowed down by Chrome...');
    await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&hiddenRun=1` });
    await sleep(700);
    const hdTabId = await cdp.evalInSession(
      swSession,
      `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*hiddenRun=1*' }).then(tabs => tabs[0]?.id)`
    );
    const { targetId: hdPopupId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${hdTabId}`
    });
    const { sessionId: hdPopup } = await cdp.send('Target.attachToTarget', { targetId: hdPopupId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(hdPopup, `document.getElementById('totalUniqueCount')?.textContent === '6'`), 15000, 200, 'hidden tab ready');
    await cdp.evalInSession(hdPopup, `document.getElementById('clearHistoryBtn').click()`);
    // The UYAP tab stays behind the popup well past the (shortened) throttling grace period.
    await sleep(14000);
    const hiddenState = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${hdTabId}, { type: 'GET_STATE' }).then(r => r?.state?.runStatus)`);
    assert.equal(hiddenState, 'IDLE');
    const hdStart = Date.now();
    await cdp.evalInSession(hdPopup, `document.getElementById('startBtn').click()`);
    const hdDone = await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${hdTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && st.runStatus === 'COMPLETED' && st.progress.completed === 6 ? st : null;
    }, 90000, 500, 'hidden-tab run');
    const hdSeconds = (Date.now() - hdStart) / 1000;
    assert.ok(hdDone && hdSeconds < 15, `Hidden-tab run took ${hdSeconds.toFixed(1)} s`);
    console.log(`   ok: 6 documents downloaded in a hidden tab in ${hdSeconds.toFixed(1)} s.`);

    // Stopping while a document is being requested must not leave an unhandled rejection behind.
    await bringToFront(cdp, 'startOnInfoTab=1');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'START_BATCH', settings: { skipCompleted: false } })`);
    await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && String(st.currentActionText || '').startsWith('İndiriliyor') ? st : null;
    }, 20000, 50, 'document request in progress');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'STOP_BATCH' })`);
    await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && st.runStatus !== 'RUNNING' && st.runStatus !== 'STOPPING' ? st : null;
    }, 20000, 200, 'stopped');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'UPDATE_SETTINGS', settings: { skipCompleted: true } })`);
    await sleep(1500);

    const extErrors = cdp.exceptions
      .map((e) => `${(e.exception && e.exception.description) || e.text} @ ${e.url || ''}:${e.lineNumber}`);
    assert.deepEqual(extErrors, [], `Uncaught errors in the extension scripts:\n${extErrors.join('\n')}`);
    console.log('\nAll end-to-end checks passed.');
  } finally {
    chromeProc.kill();
    server.close();
    await sleep(500);
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore Windows file lock cleanup delay
    }
  }
}

runE2E().catch((err) => {
  console.error('\nE2E TEST FAILED:', err);
  process.exit(1);
});
