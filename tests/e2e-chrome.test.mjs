import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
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

/** Global evrak no the mock portal gives an evrak (same as globalNoOf in mock-uyap-portal.html). */
function mockGlobalNo(evrakId) {
  const base = String(evrakId || '').replace(/_RE\d+$/, '');
  const id = { MOCK_REC_310: 'MOCK_TRANSIENT_ERR' }[base] || base;
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `4${String(h % 1000000000).padStart(9, '0')}`;
}
// Where a planned name keeps the global evrak no until the file is saved (naming.js).
const GNO = '{globalno}';
const withNo = (stem, evrakId) => stem.split(GNO).join(mockGlobalNo(evrakId));
const N = mockGlobalNo;
/** Evrak id of a manifest entry of the default mock case, by the label shown in the manifest. */
const MOCK_ID_BY_LABEL = {
  'Dava Dilekçesi 10/03/2025': 'MOCK_DOC_P1_1',
  'Genel Müzekkere 14/05/2025': 'MOCK_DOC_P1_2',
  'Genel Müzekkere 14/05/2025 › Ek 1': 'MOCK_ATT_P1_2_1',
  'Genel Müzekkere 14/05/2025 › Ek 2': 'MOCK_ATT_P1_2_2',
  'Genel Müzekkere 14/05/2025 › Ek 3': 'MOCK_ATT_P1_2_3',
  'Bilirkişi Raporu 19/02/2026': 'MOCK_TRANSIENT_ERR',
  'Ara Karar 20/11/2026': 'MOCK_REC_ONLY'
};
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
  // A positive serial without a leading zero byte (DER would call that padding illegal).
  const serialBytes = crypto.randomBytes(8);
  serialBytes[0] = (serialBytes[0] & 0x7f) | 0x01;
  const serial = derInt(serialBytes);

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

/** Resets the open case's download history in the popup: the button asks first. */
const RESET_HISTORY = `(() => {
  document.getElementById('clearHistoryBtn').click();
  if (document.getElementById('historyConfirm').hidden) throw new Error('no confirmation');
  document.getElementById('historyYesBtn').click();
  return true;
})()`;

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

/** Case index and integrity report, written into the case folder at the end of every run. */
const CASE_OUTPUT_FILES = ['dizin.html', 'dizin.csv', 'butunluk-raporu.txt'];
const isCaseOutput = (p) => [...CASE_OUTPUT_FILES, 'taraflar.txt', 'dosya_ayrinti_bilgileri.txt', 'log.txt'].includes(String(p).replace(/\\/g, '/').split('/').pop())
  || /(^|[\\/])log-(\d{14}|\d{1,2})\.txt$/.test(String(p));

/** What Chrome is still writing: "<id>.tmp" until the file has a name, then "….crdownload". */
const isBeingWritten = (p) => /\.crdownload$|(^|[\\/])[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/i.test(String(p));

/**
 * Files under dir; the case index, the report, the log and what Chrome is still writing (the log of
 * a run is saved after the run has ended) are left out unless { generated: true }.
 */
function listFilesRecursive(dir, { generated = false } = {}) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full, { generated }));
    } else if (generated || !(isCaseOutput(full) || isBeingWritten(full))) {
      out.push(full);
    }
  }
  return out;
}

// A page still loading (an element not there yet, its context not made or replaced) is waited for;
// any other error stops the wait at once. The last such error is told when the time runs out.
const NOT_READY = /Cannot read properties of (null|undefined)|Execution context was destroyed|Cannot find context|Inspected target navigated|is not defined/;

async function waitForCondition(fn, timeoutMs = 30000, pollMs = 200, label = 'condition') {
  const start = Date.now();
  let lastVal;
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      lastVal = await fn();
      lastErr = null;
    } catch (err) {
      if (!NOT_READY.test(String((err && err.message) || err))) throw err;
      lastErr = err;
      lastVal = undefined;
    }
    if (lastVal) return lastVal;
    await sleep(pollMs);
  }
  throw new Error(`Timeout waiting for ${label}. Last value: ${JSON.stringify(lastVal)}${lastErr ? ` (last error: ${String(lastErr.message || lastErr).slice(0, 300)})` : ''}`);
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
  // Answers the check before a first download in the scenarios written before it (see below)
  const preCheckAuto = { on: true, running: false };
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
    {
      stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
      // Without a UTF-8 locale Chrome on Linux refuses Turkish characters in download file names.
      env: process.platform === 'win32' || /utf-?8/i.test(`${process.env.LC_ALL || ''}${process.env.LANG || ''}`)
        ? process.env
        : { ...process.env, LC_ALL: 'C.UTF-8' }
    }
  );

  const cdp = new CdpPipeClient(chromeProc);

  try {
    // The tests press Kâtip's elements in the portal's page by script and shorten its waits there, which the
    // extension allows nobody (src/shared/constants.js): they run on a copy with that one setting on
    const extCopy = path.join(tempRoot, 'eklenti');
    for (const part of ['manifest.json', 'SOZLESME.md', 'GIZLILIK.md', 'CHANGELOG.md', 'LICENSE', 'UCUNCU-TARAF-LISANSLAR.md', '_locales', 'icons', 'src', 'vendor']) {
      fs.cpSync(path.join(EXTENSION_ROOT, part), path.join(extCopy, part), { recursive: true });
    }
    const constantsFile = path.join(extCopy, 'src', 'shared', 'constants.js');
    const constantsText = fs.readFileSync(constantsFile, 'utf8');
    assert.ok(constantsText.includes('const TEST_BUILD = false;'), 'off in the extension itself');
    fs.writeFileSync(constantsFile, constantsText.replace('const TEST_BUILD = false;', 'const TEST_BUILD = true;'));
    const extLoad = await cdp.send('Extensions.loadUnpacked', { path: extCopy });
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
    // A worker attached to at its very start has no chrome.* yet: its script is waited for
    await waitForCondition(() => cdp.evalInSession(swSession, `typeof chrome === 'object' && Boolean(chrome.downloads) && typeof activeDownloadsById === 'object'`), 30000, 100, 'the service worker to be ready');
    // The look for a new version never reaches GitHub in the test: its answer is given here, and
    // every request is recorded (scenario 0: none before the agreement; scenario 30).
    await cdp.evalInSession(swSession, `(() => {
      globalThis.__ghCalls = [];
      globalThis.__ghReply = [];
      const real = globalThis.fetch;
      globalThis.fetch = async (url, opts) => {
        if (/^https:\\/\\/(api\\.)?github\\.com\\//.test(String(url))) {
          __ghCalls.push({ url: String(url), credentials: opts && opts.credentials, at: Date.now() });
          return new Response(JSON.stringify(__ghReply), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return real(url, opts);
      };
      return true;
    })()`);
    // A case without a download history is checked before its download and, in Chrome's download
    // folder or when its folder holds unexpected files, the user is asked. The scenarios
    // written before that answer “Yine de indir” through this loop; scenario 28 answers itself.
    preCheckAuto.running = true;
    (async () => {
      while (preCheckAuto.running) {
        if (preCheckAuto.on) {
          // RESOLVE_PRECHECK does nothing in a tab with no question (GET_STATE would count the page again).
          await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*' }).then((tabs) => Promise.all(tabs.map((t) => chrome.tabs.sendMessage(t.id, { type: 'RESOLVE_PRECHECK', choice: 'download' }).catch(() => null)))).then(() => true)`).catch(() => {});
        }
        await sleep(600);
      }
    })();
    // Diagnostics: what the background knew when each download was created (printed when a
    // check about unexpected files fails). Added after the extension's own listener, so the
    // binding decision for the download is already made.
    await cdp.evalInSession(swSession, `(() => {
      globalThis.__dlTrace = [];
      chrome.downloads.onCreated.addListener((d) => {
        const rec = activeDownloadsById.get(d.id);
        globalThis.__dlTrace.push({
          id: d.id, at: Date.now(), url: String(d.finalUrl || d.url || '').slice(0, 60), referrer: String(d.referrer || '').slice(0, 60),
          byExt: Boolean(d.byExtensionId), ports: Array.from(contentPortsByTab.keys()),
          pending: Array.from(pendingByTab.values()).map((p) => ({ tab: p.tabId, label: p.label, age: Date.now() - p.registeredAt })),
          expired: Array.from(recentlyExpiredByTab.values()).map((p) => ({ tab: p.tabId, label: p.label, age: Date.now() - p.expiredAt })),
          fallback: Array.from(fallbackStartingByTab.values()).map((t) => Date.now() - t),
          bound: rec ? (rec.isOrphanCleanup ? 'orphan' : 'bound:' + rec.triggerToken.slice(0, 8)) : 'none'
        });
      });
      chrome.downloads.onChanged.addListener((delta) => {
        if (delta.filename && delta.filename.current) {
          const t = globalThis.__dlTrace.find((x) => x.id === delta.id);
          if (t) t.file = delta.filename.current.split(/[\\\\/]/).slice(-2).join('/');
        }
      });
      return true;
    })()`);
    const dumpDownloadTrace = async (label) => {
      const trace = await cdp.evalInSession(swSession, `globalThis.__dlTrace`).catch(() => null);
      console.log(`   Download trace (${label}):\n` + JSON.stringify(trace, null, 1));
    };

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
      `document.getElementById('agreementCard')?.hidden === false && document.getElementById('settingsBtn')?.hidden === true`
    ), 10000, 150, 'popup agreement gate');
    const gateReady = await cdp.evalInSession(
      swSession,
      `chrome.runtime.sendMessage({ type: 'ENSURE_CONTENT_READY', tabId: 1, tabUrl: 'https://vatandas.uyap.gov.tr/' }).catch((e) => ({ err: String(e) }))`
    );
    assert.ok(!gateReady || gateReady.ok !== true, 'Service worker must refuse to prepare a tab before consent');
    // No look for a new version before the agreement is accepted, also when asked
    const earlyLook = await cdp.evalInSession(agreementSession, `chrome.runtime.sendMessage({ type: 'UPDATE_CHECK' })`);
    assert.equal(earlyLook.ok, false);
    assert.match(earlyLook.error, /sözleşmesi kabul edilmeden güncelleme denetimi yapılmaz/);
    assert.equal(await cdp.evalInSession(agreementSession, `document.getElementById('updateCheckBtn').disabled`), true);
    assert.equal(await cdp.evalInSession(swSession, `__ghCalls.length`), 0, 'GitHub is not asked before the agreement');

    // The agreement lock: a page of Kâtip opened before the acceptance, also by its address, is
    // replaced by the agreement page, and the background answers none of its messages.
    const { targetId: lockedId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/notes/notes.html` });
    const { sessionId: lockedSession } = await cdp.send('Target.attachToTarget', { targetId: lockedId, flatten: true });
    await waitForCondition(async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const t = targetInfos.find((x) => x.targetId === lockedId);
      return t && t.url.includes('/src/agreement/agreement.html?kilit=1') && t.url.includes('sayfa=src%2Fnotes%2Fnotes.html');
    }, 10000, 150, 'the notes page replaced by the agreement page (which offers it again)');
    await waitForCondition(() => cdp.evalInSession(lockedSession, `document.getElementById('lockedNote') && document.getElementById('lockedNote').hidden === false`).catch(() => false), 10000, 150, 'the lock told on the agreement page');
    const refused = await cdp.evalInSession(agreementSession, `chrome.runtime.sendMessage({ type: 'NOTES_LIST' })`);
    assert.equal(refused.ok, false, JSON.stringify(refused));
    assert.equal(refused.needsAgreement, true, JSON.stringify(refused));
    await cdp.send('Target.closeTarget', { targetId: lockedId }).catch(() => {});

    // The agreement is read to its end before it can be accepted (its box is off until then)
    const READ_TO_END = `(() => { document.getElementById('agreementEnd').scrollIntoView(); window.dispatchEvent(new Event('scroll')); return document.getElementById('consentCheckbox').disabled === false; })()`;
    // The question of Kâtip's additions to the portal is asked with the agreement, neither choice made:
    // the agreement is not accepted before one is chosen. “Hiçbiri” here (the scenarios before 31 see
    // the portal without additions).
    const consentOnly = await cdp.evalInSession(agreementSession, `(() => {
      const cb = document.getElementById('consentCheckbox');
      cb.checked = true; cb.dispatchEvent(new Event('change'));
      const radios = [...document.querySelectorAll('input[name="portalMode"]')];
      const logs = [...document.querySelectorAll('input[name="logMode"]')];
      return { checked: radios.filter((r) => r.checked).length + logs.filter((r) => r.checked).length, values: radios.map((r) => r.value), logs: logs.map((r) => r.value), disabled: document.getElementById('acceptBtn').disabled };
    })()`);
    assert.deepEqual(consentOnly, { checked: 0, values: ['add', 'none'], logs: ['on', 'off'], disabled: true }, 'no choice made beforehand, no acceptance without one');
    // The activity log's question too: the portal's answer alone does not accept the agreement.
    // "Açık" here: the scenarios after this one run with the log on.
    const portalOnly = await cdp.evalInSession(agreementSession, `(() => {
      const none = document.querySelector('input[name="portalMode"][value="none"]');
      none.checked = true; none.dispatchEvent(new Event('change'));
      return document.getElementById('acceptBtn').disabled;
    })()`);
    assert.equal(portalOnly, true, 'the activity log must be answered as well');
    // Everything answered, but the text not read to its end: no acceptance; the box is off
    const unread = await cdp.evalInSession(agreementSession, `(() => {
      const on = document.querySelector('input[name="logMode"][value="on"]');
      on.checked = true; on.dispatchEvent(new Event('change'));
      return { box: document.getElementById('consentCheckbox').disabled, accept: document.getElementById('acceptBtn').disabled, hint: document.getElementById('readHint').hidden === false, bar: document.getElementById('readBar').hidden === false };
    })()`);
    assert.deepEqual(unread, { box: true, accept: true, hint: true, bar: true }, 'not accepted before the end of the text was reached');
    assert.equal(await cdp.evalInSession(agreementSession, READ_TO_END), true, 'the box is on once the end was reached');
    await cdp.evalInSession(agreementSession, `
      document.getElementById('readBar').hidden === true && document.getElementById('acceptBtn').disabled === false && (document.getElementById('acceptBtn').click(), true)`);
    const consentRecord = await waitForCondition(async () => cdp.evalInSession(
      swSession,
      `chrome.storage.local.get('katip_sozlesme_onayi').then((s) => s.katip_sozlesme_onayi || null)`
    ), 5000, 150, 'consent stored');
    const agreementVersion = await cdp.evalInSession(swSession, `UyapDownloader.AGREEMENT_VERSION`);
    assert.equal(agreementVersion, '2.2');
    assert.equal(consentRecord.version, agreementVersion);
    assert.ok(consentRecord.acceptedAt > 0);
    const portalChoice = await cdp.evalInSession(swSession, `chrome.storage.local.get('katip_portal_eklemeleri_v1').then((s) => s.katip_portal_eklemeleri_v1 || null)`);
    assert.equal(portalChoice && portalChoice.mode, 'none', JSON.stringify(portalChoice));
    assert.equal(portalChoice.asked, true);
    const logStarted = await waitForCondition(async () => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_etkinlik_v1').then((s) => s.katip_etkinlik_v1 && s.katip_etkinlik_v1.on === true && s.katip_etkinlik_v1.z ? s.katip_etkinlik_v1 : null)`), 10000, 150, 'activity log on');
    // The state tells it is on a moment before the first line is written
    await waitForCondition(async () => await cdp.evalInSession(swSession, `UyapDownloader.folderStore.activityCount('${logStarted.z}')`) >= 3, 10000, 150, 'its segment, writing key and first line');
    await cdp.send('Target.closeTarget', { targetId: gatePopupId });
    console.log('   ok: Agreement shown in full, popup gated, consent stored locally with its version.');

    // =========================================================================
    // SCENARIO 0c: consent to an earlier version of the agreement — the new text is shown, nothing works
    // until it is accepted again
    // =========================================================================
    console.log('2c. Testing Scenario 0c: an earlier consent asks for the new agreement again...');
    await cdp.evalInSession(swSession, `chrome.storage.local.set({ katip_sozlesme_onayi: { version: '1.0', acceptedAt: Date.now() - 86400000 } }).then(() => true)`);
    const { targetId: oldPopupId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html` });
    const { sessionId: oldPopup } = await cdp.send('Target.attachToTarget', { targetId: oldPopupId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(
      oldPopup,
      `document.getElementById('agreementCard')?.hidden === false && document.getElementById('settingsBtn')?.hidden === true`
    ), 10000, 150, 'popup gated after an earlier consent');
    const oldGate = await cdp.evalInSession(
      swSession,
      `chrome.runtime.sendMessage({ type: 'ENSURE_CONTENT_READY', tabId: 1, tabUrl: 'https://vatandas.uyap.gov.tr/' }).catch((e) => ({ err: String(e) }))`
    );
    assert.ok(!oldGate || oldGate.ok !== true, 'Service worker must refuse to work with consent to an earlier version');
    await cdp.evalInSession(agreementSession, `setTimeout(() => location.reload(), 0), true`);
    await sleep(500);
    const reconsentUi = await waitForCondition(async () => cdp.evalInSession(agreementSession, `(() => {
      const intro = document.getElementById('introText');
      const text = document.getElementById('agreementText');
      if (!intro || !text || !text.textContent.includes('Kamu Yararı Bireysel Kullanım Lisansı')) return null;
      return { intro: intro.textContent, acceptShown: document.getElementById('acceptBlock').hidden === false, acceptDisabled: document.getElementById('acceptBtn').disabled, version: text.textContent.includes('Sözleşme sürümü: 2.0') };
    })()`).catch(() => null), 10000, 200, 'new agreement shown');
    assert.ok(reconsentUi.intro.includes('önceki onay: 1.0 sürümü'), reconsentUi.intro);
    assert.equal(reconsentUi.acceptShown, true, 'Acceptance asked again');
    assert.equal(reconsentUi.acceptDisabled, true, 'Not accepted before the box is ticked');
    // Both questions asked again, neither chosen (the answers before are kept until these are given)
    assert.equal(await cdp.evalInSession(agreementSession, READ_TO_END), true);
    await cdp.evalInSession(agreementSession, `
      const cb2 = document.getElementById('consentCheckbox');
      cb2.checked = true; cb2.dispatchEvent(new Event('change'));
      for (const sel of ['input[name="portalMode"][value="none"]', 'input[name="logMode"][value="on"]']) { const r = document.querySelector(sel); r.checked = true; r.dispatchEvent(new Event('change')); }
      document.getElementById('acceptBtn').click();
      true`);
    const reconsent = await waitForCondition(async () => cdp.evalInSession(
      swSession,
      `chrome.storage.local.get('katip_sozlesme_onayi').then((s) => s.katip_sozlesme_onayi && s.katip_sozlesme_onayi.version === UyapDownloader.AGREEMENT_VERSION ? s.katip_sozlesme_onayi : null)`
    ), 5000, 150, 'new consent stored');
    assert.ok(reconsent.acceptedAt > consentRecord.acceptedAt - 1);
    await cdp.send('Target.closeTarget', { targetId: oldPopupId });
    console.log('   ok: Consent to the earlier version gates the extension; the new text is accepted again.');

    // =========================================================================
    // SCENARIO 0b: page refresh setting — off after installing, told once (no recommendation), turned
    // on only with the box of its explanation ticked; the warning before a long work while it is off
    // =========================================================================
    console.log('2b. Testing Scenario 0b: the page refresh setting is off, explained once and turned on only with consent...');
    const prInfo = await cdp.evalInSession(swSession, `chrome.storage.local.get('katip_sayfa_yenileme_bilgisi').then((s) => s.katip_sayfa_yenileme_bilgisi || null)`);
    assert.deepEqual(prInfo, { pending: true, reason: 'install', wasOn: false }, 'Told once after installing');
    assert.equal(await cdp.evalInSession(swSession, `UyapDownloader.sanitizeSettings({}).pageRefresh`), false, 'Off by default');
    const { targetId: prPopId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html` });
    const { sessionId: prPop } = await cdp.send('Target.attachToTarget', { targetId: prPopId, flatten: true });
    const prNotice = (expr) => cdp.evalInSession(prPop, `(() => { const h = document.querySelector('[data-katip-takip]'); const r = h && h.shadowRoot; return r ? (${expr}) : null; })()`);
    const prInfoUi = await waitForCondition(() => prNotice(`({ text: r.getElementById('d').textContent, buttons: Array.from(r.querySelectorAll('button')).map((b) => b.textContent) })`), 10000, 150, 'page refresh explanation');
    assert.ok(prInfoUi.text.includes('Kapalıyken') && prInfoUi.text.includes('Açıkken'), prInfoUi.text);
    assert.ok(!/öneri|tavsiye/i.test(prInfoUi.text.replace('ayrılmamanız önerilir', '')), 'No recommendation of either choice');
    assert.deepEqual(prInfoUi.buttons, ['Sayfa yenileme ayarı…', 'Kalapı kalsın'.replace('Kalapı', 'Kapalı')]);
    await prNotice(`(r.querySelector('button[data-id="on"]').click(), true)`);
    const prConsent = await waitForCondition(() => prNotice(`r.getElementById('d').textContent.includes('Hukuki yönden') ? { disabled: r.querySelector('button[data-id="on"]').disabled } : null`), 5000, 100, 'consent text');
    assert.equal(prConsent.disabled, true, 'Not turned on before the box is ticked');
    await prNotice(`(r.querySelector('button[data-id="on"]').click(), true)`);
    await sleep(300);
    assert.equal(await cdp.evalInSession(swSession, `chrome.storage.local.get('uyap_dl_settings_v1').then((s) => Boolean(s.uyap_dl_settings_v1 && s.uyap_dl_settings_v1.pageRefresh))`), false, 'A click on the disabled button does nothing');
    await prNotice(`(() => { const cb = r.getElementById('cb'); cb.checked = true; cb.dispatchEvent(new Event('change')); r.querySelector('button[data-id="on"]').click(); return true; })()`);
    const prOn = await waitForCondition(() => cdp.evalInSession(swSession, `chrome.storage.local.get(['uyap_dl_settings_v1', 'katip_sayfa_yenileme_onayi', 'katip_sayfa_yenileme_bilgisi']).then((s) => s.uyap_dl_settings_v1 && s.uyap_dl_settings_v1.pageRefresh ? s : null)`), 5000, 100, 'turned on with consent');
    assert.ok(prOn.katip_sayfa_yenileme_onayi.at > 0 && prOn.katip_sayfa_yenileme_onayi.text === 1, JSON.stringify(prOn.katip_sayfa_yenileme_onayi));
    assert.equal(prOn.katip_sayfa_yenileme_bilgisi.pending, false, 'Told only once');
    await waitForCondition(() => cdp.evalInSession(prPop, `document.getElementById('pageRefreshCheckbox').checked === true`), 5000, 100, 'the form follows');
    // Turned off from the form at once; ticking it again asks again, and “Vazgeç” leaves it off.
    await cdp.evalInSession(prPop, `(() => { const cb = document.getElementById('pageRefreshCheckbox'); cb.checked = false; cb.dispatchEvent(new Event('change')); return true; })()`);
    await waitForCondition(() => cdp.evalInSession(swSession, `chrome.storage.local.get('uyap_dl_settings_v1').then((s) => s.uyap_dl_settings_v1.pageRefresh === false)`), 5000, 100, 'turned off');
    await cdp.evalInSession(prPop, `(() => { const cb = document.getElementById('pageRefreshCheckbox'); cb.checked = true; cb.dispatchEvent(new Event('change')); return true; })()`);
    await waitForCondition(() => prNotice(`r.getElementById('d').textContent.includes('Hukuki yönden')`), 5000, 100, 'consent asked again');
    assert.equal(await cdp.evalInSession(prPop, `document.getElementById('pageRefreshCheckbox').checked`), false, 'Not ticked before consent');
    await prNotice(`(r.querySelector('button[data-id="cancel"]').click(), true)`);
    await sleep(400);
    assert.equal(await cdp.evalInSession(swSession, `chrome.storage.local.get('uyap_dl_settings_v1').then((s) => s.uyap_dl_settings_v1.pageRefresh)`), false);
    await cdp.send('Target.closeTarget', { targetId: prPopId });
    console.log('   ok: Off after installing, explained once, on only with the box ticked, off at once.');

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

    // The log of the popup: a long word (a file name) goes on in the next line and does not widen the list.
    assert.deepEqual(await cdp.evalInSession(popupSession, `(() => {
      const sec = document.getElementById('logsSection');
      const was = [sec.hidden, sec.open];
      sec.hidden = false; sec.open = true;
      const ol = document.getElementById('logsList');
      const olWas = ol.hidden;
      ol.hidden = false;
      const li = document.createElement('li');
      const time = document.createElement('time');
      time.textContent = '12:00:00';
      li.append(time, document.createTextNode('Yazıldı: ' + 'Uzun_Dosya_Adi_'.repeat(12) + '-yineleme.txt'));
      ol.appendChild(li);
      const out = { has: ol.clientWidth > 0, fits: ol.scrollWidth <= ol.clientWidth };
      li.remove();
      ol.hidden = olWas; sec.hidden = was[0]; sec.open = was[1];
      return out;
    })()`), { has: true, fits: true }, 'a long word in the log of the popup');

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
    // The open window reads the state every 2 s: the count of all pages stays, on another page too;
    // “Listeyi yenile” goes back to the open page.
    const countNow = () => cdp.evalInSession(popupSession, `document.getElementById('totalUniqueCount').textContent + ' ' + document.getElementById('paginationText').textContent`);
    await sleep(5000);
    assert.equal(await countNow(), '9 2 sayfanın tamamı sayıldı', 'the count of all pages must outlive the state reads');
    const inTree = (expr) => cdp.evalInSession(swSession, `chrome.scripting.executeScript({ target: { tabId: ${uyapTabId} }, world: 'MAIN', func: (p) => { document.querySelector('#dynamic_doc_page li[data-lp="' + p + '"]:not(.prev):not(.next) a').click(); return true; }, args: [${expr}] }).then(() => true)`);
    await inTree(2);
    await sleep(3000);
    assert.equal(await countNow(), '9 2 sayfanın tamamı sayıldı', 'and stay while the user looks at page 2');
    await inTree(1);
    await sleep(1000);
    await cdp.evalInSession(popupSession, `document.getElementById('rescanBtn').click()`);
    await waitForCondition(async () => (await countNow()) === '5 Sayılan: 1. sayfa / 2', 8000, 150, 'the open page counted after “Listeyi yenile”');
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

    // No download location yet: nothing starts until a folder is chosen or Chrome's download folder
    // is chosen knowingly on the "İndirme yeri" page (its limits are listed and accepted once).
    const noLocation = await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${uyapTabId}, { type: 'START_BATCH', settings: { delayMs: 220, maxAutoRetries: 0 } })`
    );
    assert.equal(noLocation.ok, false, JSON.stringify(noLocation));
    assert.match(noLocation.error, /İndirme yeri seçilmedi/);
    assert.equal(listFilesRecursive(downloadsDir).length, 0, 'Nothing is downloaded without a download location');
    await waitForCondition(async () => cdp.evalInSession(popupSession,
      `document.getElementById('locationMissing')?.hidden === false && document.getElementById('locationText').textContent === 'Seçilmedi'`), 10000, 150, 'popup tells that no location is chosen');
    const { targetId: consentPageId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/folder/folder.html` });
    const { sessionId: consentPage } = await cdp.send('Target.attachToTarget', { targetId: consentPageId, flatten: true });
    const folderStart = await waitForCondition(async () => cdp.evalInSession(consentPage, `(() => {
      const t = document.getElementById('currentText')?.textContent || '';
      if (t !== 'Henüz seçilmedi') return null;
      return {
        why: document.getElementById('whyCard').hidden === false,
        reset: document.getElementById('resetBtn').hidden === false,
        consent: document.getElementById('chromeConsentCard').hidden
      };
    })()`), 10000, 150, 'folder page without a location');
    assert.deepEqual(folderStart, { why: true, reset: true, consent: true });
    await cdp.evalInSession(consentPage, `document.getElementById('resetBtn').click(); true`);
    const consentUi = await waitForCondition(async () => cdp.evalInSession(consentPage, `(() => {
      const card = document.getElementById('chromeConsentCard');
      if (card.hidden) return null;
      return { items: card.querySelectorAll('li').length, disabled: document.getElementById('chromeConsentBtn').disabled };
    })()`), 5000, 150, 'limits of Chrome’s download folder listed');
    assert.ok(consentUi.items >= 5, JSON.stringify(consentUi));
    assert.equal(consentUi.disabled, true, 'Confirming needs the box ticked');
    await cdp.evalInSession(consentPage, `(() => {
      const cb = document.getElementById('chromeConsentCheckbox');
      cb.checked = true; cb.dispatchEvent(new Event('change'));
      document.getElementById('chromeConsentBtn').click();
      return true;
    })()`);
    await waitForCondition(async () => cdp.evalInSession(consentPage,
      `(document.getElementById('currentText')?.textContent || '').startsWith('Chrome indirme klasörü') && document.getElementById('chromeConsentCard').hidden`), 5000, 150, 'Chrome folder chosen');
    const chromeConsent = await cdp.evalInSession(swSession, `chrome.storage.local.get('katip_chrome_klasoru_onayi_v1').then((s) => s.katip_chrome_klasoru_onayi_v1 || null)`);
    assert.ok(chromeConsent && chromeConsent.confirmedAt > 0, 'The choice is remembered');
    await cdp.send('Target.closeTarget', { targetId: consentPageId });
    console.log('   ok: No download without a location; Chrome’s download folder only after its limits were accepted.');

    await bringToFront(cdp, 'startOnInfoTab=1');
    await cdp.evalInSession(popupSession, `document.getElementById('startBtn').click()`);
    {
      // The page refresh setting is off: before the download the user is told what happens when the
      // session ends, and the download starts only with “Devam et”.
      const warn = await waitForCondition(() => cdp.evalInSession(popupSession, `(() => { const r = document.querySelector('[data-katip-takip]')?.shadowRoot; return r ? { text: r.getElementById('d').textContent, buttons: Array.from(r.querySelectorAll('button')).map((b) => b.dataset.id) } : null; })()`), 5000, 100, 'warning before the download');
      assert.ok(warn.text.includes('Sayfa yenileme ayarı kapalı') && warn.text.includes('“Devam et”') && warn.text.includes('bilgisayarın başından ayrılmamanız önerilir'), warn.text);
      assert.deepEqual(warn.buttons, ['cancel', 'on', 'go']);
      await sleep(800);
      const notStarted = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state?.runStatus)`);
      assert.ok(notStarted !== 'RUNNING' && notStarted !== 'COMPLETED', `Nothing starts before the answer: ${notStarted}`);
      // From here on the tests run with the setting on, as earlier versions did by default (only the
      // test portal's own refresh interval makes a page reload). Stored before “Devam et”, so that the
      // settings the popup sends with the download hold it.
      // The case index opens after a single download; only scenario 28 lets it.
      await cdp.evalInSession(swSession, `(async () => { const k = 'uyap_dl_settings_v1'; const s = (await chrome.storage.local.get(k))[k] || {}; await chrome.storage.local.set({ [k]: { ...s, pageRefresh: true, openIndexAfterDownload: false } }); return true; })()`);
      await waitForCondition(() => cdp.evalInSession(popupSession, `document.getElementById('pageRefreshCheckbox').checked === true`), 5000, 100, 'the popup form follows the setting');
      await cdp.evalInSession(popupSession, `document.querySelector('[data-katip-takip]').shadowRoot.querySelector('button[data-id="go"]').click()`);
    }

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

    assert.equal(firstRunResult.runStatus, 'COMPLETED_WITH_ERRORS', JSON.stringify({ p: firstRunResult.progress, s: firstRunResult.settings, logs: firstRunResult.recentLogs.slice(0, 20) }, null, 1));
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
    }, 25000, 250, 'retry completion').catch(async (err) => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then((r) => r?.state)`).catch(() => null);
      const line = await cdp.evalInSession(swSession, `chrome.storage.session.get('katip_is_sirasi').then((s) => s.katip_is_sirasi)`).catch(() => null);
      const banner = await cdp.evalInSession(popupSession, `document.getElementById('errorBanner')?.textContent || ''`).catch(() => '');
      throw new Error(`${err.message}\n${JSON.stringify({ status: st && st.runStatus, now: st && st.currentActionText, progress: st && st.progress, failed: st && st.failedCount, banner, line, logs: st && st.recentLogs.slice(0, 10).map((l) => l.text) }, null, 1)}`);
    });

    assert.equal(retryResult.progress.completed, 9);
    assert.equal(retryResult.failedCount, 0);

    // Finish summary and case index in Chrome's download folder (the report needs a chosen folder).
    const fs2 = retryResult.finishSummary;
    assert.ok(fs2, 'Finish summary after the run');
    assert.deepEqual(
      { main: fs2.main, att: fs2.attachments, target: fs2.target, index: fs2.outputs.index, report: fs2.outputs.report },
      { main: { total: 6, downloaded: 6, skipped: 0, failed: 0 }, att: { total: 3, downloaded: 3, skipped: 0, failed: 0 }, target: 'downloads', index: 'written', report: 'skipped' },
      JSON.stringify(fs2)
    );
    assert.ok(fs2.bytes > 0, 'Size of the downloaded documents');
    assert.equal(typeof fs2.outputs.indexDownloadId, 'number', 'The index download opens the folder');
    const caseOutDir = path.join(downloadsDir, 'UYAP_Evraklar', '2024-999 - Örnek 1. Asliye Hukuk Mahkemesi');
    assert.ok(!fs.existsSync(path.join(caseOutDir, 'butunluk-raporu.txt')), 'No integrity report in Chrome’s download folder');
    const dlCsv = fs.readFileSync(path.join(caseOutDir, 'dizin.csv'), 'utf8');
    assert.ok(dlCsv.startsWith('\uFEFFSıra;Tarih;Evrak;'), dlCsv.slice(0, 80));
    const dlCsvRows = dlCsv.trim().split('\r\n').slice(1);
    assert.equal(dlCsvRows.length, 9, dlCsv);
    const dlHtml = fs.readFileSync(path.join(caseOutDir, 'dizin.html'), 'utf8');
    assert.ok(dlHtml.includes('<title>Dizin: 2024/999 - Örnek 1. Asliye Hukuk Mahkemesi'), dlHtml.slice(0, 400));
    assert.ok(!dlHtml.includes('MOCK_') && !dlCsv.includes('MOCK_'), 'No evrak_id in the index');
    const isRunLog = (f) => /^log-\d{14}\.txt$/.test(path.basename(f));
    assert.equal(listFilesRecursive(caseOutDir, { generated: true }).filter((f) => isCaseOutput(f) && !isRunLog(f)).length, 2, 'Index files are replaced, not duplicated');
    // Every run has a log file of its own in Chrome's download folder: the download and the retry.
    const runLogs = () => listFilesRecursive(caseOutDir, { generated: true }).filter(isRunLog).sort().map((f) => fs.readFileSync(f, 'utf8'));
    const logsNow = await waitForCondition(async () => { const l = runLogs(); return l.length === 2 && l[1].includes('Yeniden denenen tüm evraklar') ? l : null; }, 15000, 200, 'a log file for each run').catch((err) => { throw new Error(`${err.message}\n${runLogs().join('\n====\n')}`); });
    assert.ok(logsNow.every((t) => t.startsWith('Kâtip · İşlem kaydı · Dava dosyası: 2024/999 - ') && t.includes('her indirme için ayrı dosyaya yazılır')), logsNow.join('\n====\n'));
    assert.ok(logsNow[0].includes('Toplu indirme başlatıldı') && logsNow[0].includes('1 başarısız') && !logsNow[1].includes('Toplu indirme başlatıldı'), logsNow.join('\n====\n'));
    assert.ok(!logsNow.join('').includes('MOCK_'), 'No evrak_id in the log files');
    // Chrome's download list tells where each document was saved.
    const savedOnDisk = listFilesRecursive(caseOutDir).map((f) => path.relative(caseOutDir, f).replace(/\\/g, '/'));
    for (const rel of savedOnDisk) assert.ok(dlCsv.includes(`;${rel};`), `Index links ${rel}`);
    // Global evrak no (from the tree or the saved file's name) and Birim Evrak No side by side.
    assert.ok(dlCsv.includes(';Tür;Global evrak no;Birim evrak no;'), dlCsv.slice(0, 200));
    assert.ok(dlCsvRows.some((r) => r.includes(`;Genel Müzekkere;${N('MOCK_DOC_P1_2')};205;`)), dlCsv);
    assert.ok(dlCsvRows.some((r) => r.includes(`;Dava Dilekçesi;${N('MOCK_DOC_P1_1')};101;`)), dlCsv);
    assert.ok(dlCsvRows.some((r) => r.includes(`;${N('MOCK_ATT_P1_2_1')};;`)), 'An attachment shows its own number');
    assert.equal(dlCsvRows.filter((r) => r.endsWith(';Klasörde;;')).length, savedOnDisk.length, dlCsv);
    const finishUi = await waitForCondition(async () => cdp.evalInSession(popupSession, `(() => {
      const box = document.getElementById('finishSummary');
      if (!box || box.hidden) return null;
      return { text: document.getElementById('finishList').textContent, open: !document.getElementById('openFolderBtn').hidden };
    })()`), 10000, 200, 'finish summary in the popup');
    assert.ok(finishUi.text.includes('Ana evrak6 indirildi') && finishUi.text.includes('Ek3 indirildi'), finishUi.text);
    assert.ok(finishUi.text.includes('dizin.html ve dizin.csv yazıldı'), finishUi.text);
    assert.ok(finishUi.text.includes('klasör eşitleme sayfasında'), finishUi.text);
    assert.equal(finishUi.open, true, '“Klasörü aç” in Chrome mode');

    // Inspect downloaded files on disk
    await sleep(300);
    const downloadedFiles = listFilesRecursive(downloadsDir);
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
    const e = '2024999hukukdavadosyasi';
    const g = N('MOCK_DOC_P1_2');
    // Every piece of information appears once: esas and type are carried by their UYAP folders.
    // The global evrak no of a main document with attachments is known from the tree; every other
    // number is put in when UYAP names the saved file.
    const plannedStems = mainManifest.entries.map((en) => en.stem);
    assert.deepEqual(plannedStems, [
      `${esasDir}/Dava Dilekçesi/20250310-${GNO}`,
      `${esasDir}/Genel Müzekkere/20250514-${g}-anaevrak`,
      `${esasDir}/Genel Müzekkere/20250514-${g}-ek-001-${GNO}`,
      `${esasDir}/Genel Müzekkere/20250514-${g}-ek-002-${GNO}`,
      `${esasDir}/Genel Müzekkere/20250514-${g}-ek-003-${GNO}`,
      `${esasDir}/Duruşma Tutanağı/20260107-${GNO}`,
      `${esasDir}/Duruşma Tutanağı/20260107-${GNO}`,
      `${esasDir}/Bilirkişi Raporu/20260219-${GNO}`,
      `${caseDir}/Diğer Evraklar/20261120-dosyanoyok-${GNO}-arakarar`
    ], JSON.stringify(plannedStems, null, 2));

    if (STRICT_NAMING) {
      const onDisk = [
        withNo(plannedStems[0], 'MOCK_DOC_P1_1'), plannedStems[1],
        withNo(plannedStems[2], 'MOCK_ATT_P1_2_1'), withNo(plannedStems[3], 'MOCK_ATT_P1_2_2'), withNo(plannedStems[4], 'MOCK_ATT_P1_2_3'),
        withNo(plannedStems[5], 'MOCK_DOC_P2_SAME_A'), withNo(plannedStems[6], 'MOCK_DOC_P2_SAME_B'),
        withNo(plannedStems[7], 'MOCK_TRANSIENT_ERR'), withNo(plannedStems[8], 'MOCK_REC_ONLY')
      ].map((st) => `${st}.pdf`).sort();
      assert.deepEqual(relPaths, onDisk, 'Each file carries the global evrak no UYAP gave it');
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
    assert.equal(flat[1], `${caseDir}/20250514-${e}-${g}-genelmuzekkere-anaevrak`);
    assert.equal(flat[8], `${caseDir}/20261120-dosyanoyok-${GNO}-arakarar`);
    const byEsas = await layoutStems('byEsas', 'withAttachments');
    assert.equal(byEsas[0], `${caseDir}/2024-999 (Hukuk Dava Dosyası)/20250310-${GNO}-davadilekcesi`);
    assert.equal(byEsas[2], `${caseDir}/2024-999 (Hukuk Dava Dosyası)/20250514-${g}-genelmuzekkere/ek-001-${GNO}`);
    assert.equal(byEsas[8], `${caseDir}/Diğer Evraklar/20261120-dosyanoyok-${GNO}-arakarar`);
    const flatPerDoc = await layoutStems('flat', 'perDocument');
    // A document's own folder carries its name; the files in it carry only their role.
    assert.equal(flatPerDoc[0], `${caseDir}/20250310-${e}-${GNO}-davadilekcesi/evrak`);
    assert.equal(flatPerDoc[1], `${caseDir}/20250514-${e}-${g}-genelmuzekkere/anaevrak`);
    const treePerDoc = await layoutStems('uyapTree', 'perDocument');
    assert.equal(treePerDoc[0], `${esasDir}/Dava Dilekçesi/20250310-${GNO}/evrak`);
    assert.equal(treePerDoc[2], `${esasDir}/Genel Müzekkere/20250514-${g}/ek-001-${GNO}`);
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
    assert.equal(listFilesRecursive(downloadsDir).length, 9, listFilesRecursive(downloadsDir).join('\n'));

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
    await cdp.evalInSession(popupSession, RESET_HISTORY);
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

    // While paused, what shapes the run's files is locked in the popup; its pace is not.
    const pausedLocks = await waitForCondition(async () => {
      const r = await cdp.evalInSession(popupSession, `({
        convert: [...document.querySelectorAll('input[name="convertMode"]')].every((i) => i.disabled),
        layout: document.getElementById('changeLocationBtn').disabled,
        delay: document.getElementById('delayInput').disabled,
        note: !document.getElementById('runSettingsLock').hidden
      })`);
      return r && r.convert && r.layout && r.note ? r : null;
    }, 6000, 200, 'popup locks the run settings while paused');
    assert.equal(pausedLocks.delay, false, 'The delay may still be changed while paused');

    // Speed delay back down and Resume; a conversion change sent meanwhile waits for the next run.
    await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${uyapTabId}, { type: 'UPDATE_SETTINGS', settings: { delayMs: 200, convertMode: 'pdf' } })`
    );
    const pausedSettings = await cdp.evalInSession(
      swSession,
      `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state?.settings)`
    );
    assert.equal(pausedSettings.delayMs, 200, 'The pace follows at once');
    assert.equal(pausedSettings.convertMode, 'none', 'The paused run keeps the conversion it started with');
    await bringToFront(cdp, 'startOnInfoTab=1');
    await cdp.evalInSession(popupSession, `document.getElementById('resumeBtn').click()`);

    let resumedLast = null;
    const resumedFinal = await waitForCondition(async () => {
      const st = await cdp.evalInSession(
        swSession,
        `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`
      );
      resumedLast = st;
      return st && st.runStatus === 'COMPLETED' ? st : null;
    }, 35000, 250, 'resumed batch completion').catch((err) => {
      // Where the run stood is told: without it a run that did not go on cannot be explained afterwards
      const l = resumedLast || {};
      throw new Error(`${err.message} :: ${JSON.stringify({ status: l.runStatus, pause: l.pauseReason, banner: l.warningBanner, progress: l.progress, action: l.currentActionText, logs: (l.recentLogs || []).slice(0, 12).map((x) => x.text) })}`);
    });

    assert.equal(resumedFinal.progress.completed, 9);
    console.log('   ok: Pause and Resume verified.');

    // Into Chrome's download folder the originals are kept in every mode: the box is ticked and
    // locked, with the reason under it; "Olduğu gibi kaydet" shows it ticked as well.
    const boxIn = async (mode) => cdp.evalInSession(popupSession, `(async () => {
      const radio = [...document.querySelectorAll('input[name="convertMode"]')].find((r) => r.value === ${JSON.stringify(mode)});
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
      const box = document.getElementById('keepOriginalsCheckbox');
      return { checked: box.checked, disabled: box.disabled, hint: document.getElementById('convertHint').textContent, radioDisabled: radio.disabled, radioChecked: radio.checked, sel: (document.querySelector('input[name="convertMode"]:checked') || {}).value };
    })()`);
    for (const mode of ['pdf', 'document', 'pdfDocument', 'case', 'none']) {
      const b = await boxIn(mode);
      assert.ok(b.checked && b.disabled, `${mode}: ${JSON.stringify(b)}`);
      if (mode !== 'none') assert.ok(b.hint.includes('Chrome indirme klasörü olduğu için'), JSON.stringify(b));
    }
    console.log('   ok: Into Chrome’s download folder the originals box is ticked and locked in every mode.');

    // "PDF’e çevrilecek dosya türleri": every kind but the spreadsheets ticked by default; a box
    // ticked is stored, and the table size goes with the tables.
    const kinds = await cdp.evalInSession(popupSession, `(async () => {
      const boxes = [...document.querySelectorAll('#pdfKindsList input[type="checkbox"]')];
      const before = boxes.map((b) => b.dataset.kind + ':' + b.checked);
      const tables = boxes.find((b) => b.dataset.kind === 'table');
      const rowHidden = document.getElementById('tableModeRow').hidden;
      tables.checked = true;
      tables.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const stored = (await chrome.storage.local.get(UyapDownloader.STORAGE_KEYS.SETTINGS))[UyapDownloader.STORAGE_KEYS.SETTINGS];
      const rowShown = !document.getElementById('tableModeRow').hidden;
      tables.checked = false;
      tables.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
      const after = (await chrome.storage.local.get(UyapDownloader.STORAGE_KEYS.SETTINGS))[UyapDownloader.STORAGE_KEYS.SETTINGS];
      return { before, skipped: stored.skipPdfKinds, rowHidden, rowShown, after: after.skipPdfKinds, note: document.getElementById('unsupportedKindsHint').textContent };
    })()`);
    assert.deepEqual(kinds.before, ['udf:true', 'image:true', 'tiff:true', 'table:false', 'html:true', 'text:true', 'archive:true'], JSON.stringify(kinds));
    assert.deepEqual([kinds.rowHidden, kinds.skipped, kinds.rowShown, kinds.after], [true, [], true, ['table']], JSON.stringify(kinds));
    assert.match(kinds.note, /Word belgeleri \(DOC, DOCX\) ve RTF.*HEIC, HEIF.*RAR ve 7-Zip/);
    console.log('   ok: The kinds turned into PDFs are ticked by default (the spreadsheets not); a change is stored.');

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
    await cdp.evalInSession(fbPopupSession, RESET_HISTORY);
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
    }, 30000, 250, 'unexpected DOM notice');

    assert.equal(badDomUi.startHidden, true, 'Start button must be hidden on unexpected DOM');
    // The log names the screen and the part that was not found, without the case.
    const mismatchLines = () => cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => l.text.startsWith('UYAP sayfası beklenen yapıda değil')))`);
    const mismatch = await waitForCondition(async () => {
      const l = await mismatchLines();
      return l.length > 0 ? l : null;
    }, 5000, 150, 'log line about the missing part');
    assert.equal(mismatch.length, 1, JSON.stringify(mismatch));
    assert.ok(mismatch[0].text.includes('“Evrak sekmesi” ekranında evrak ağacı bulunamadı (aranan: #browser'), mismatch[0].text);
    assert.ok(!mismatch[0].c && !/\d{4}\/\d+|Mahkeme/.test(mismatch[0].text), JSON.stringify(mismatch[0]));
    console.log('   ok: Unexpected DOM safe halt verified.');

    // A tree drawn late (no loading indicator) is "loading", not an unexpected page structure.
    console.log('7b. Testing a document tree drawn late after the Evrak tab opens...');
    await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&treeLate=6000` });
    await sleep(500);
    const lateTabId = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*treeLate=*' }).then(tabs => tabs[0]?.id)`);
    // The tab was opened half a second ago: until its content script is there, there is no one to answer
    const lateState = () => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${lateTabId}, { type: 'GET_STATE' }).then(r => r?.state, () => null)`);
    const early = await waitForCondition(async () => {
      const st = await lateState();
      return st && st.portalStatus ? st : null;
    }, 5000, 150, 'early state of the late tree');
    assert.notEqual(early.portalStatus, 'UNEXPECTED_DOM', `A late tree must not be reported as unexpected: ${early.portalMessage}`);
    const lateReady = await waitForCondition(async () => {
      const st = await lateState();
      return st && st.portalStatus === 'READY' ? st : null;
    }, 20000, 250, 'late tree ready');
    assert.equal(lateReady.scanSummary.uniqueCount, 6);
    console.log('   ok: A tree drawn late is waited for.');

    // =========================================================================
    // SCENARIO 6: UYAP session timeout -> Hata.html is discarded, batch pauses, resumes after re-login
    // =========================================================================
    console.log('8. Testing Scenario 6: Session timeout (Hata.html) detection, auto-pause and confirmed resume...');
    await cdp.send('Target.createTarget', {
      // (The page UYAP gives once the session is over that only its title tells; Scenario 24 has the one with a cell)
      url: `${baseUrl}?singlePage=1&sessionExpireAfter=2&sessionError=timeout`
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

    await cdp.evalInSession(sePopupSession, RESET_HISTORY);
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
    const seSession = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${seTabId}, { type: 'PORTAL_SESSION' }).then((r) => r.state)`);
    assert.equal(seSession.loggedIn, false, 'the page still has its menu, but its session is over');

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
    const filesAfterSe = listFilesRecursive(downloadsDir);
    const filesAfterSeAt = Date.now();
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
    const relFor = (i, ext) => withNo(fsync.stemRelativeToCase(manifest.entries[i].stem, naming.finalizeRelativeFilename),
      MOCK_ID_BY_LABEL[manifest.entries[i].label]) + ext;
    assert.ok(manifest.entries.every((en) => MOCK_ID_BY_LABEL[en.label]), JSON.stringify(manifest.entries.map((en) => en.label)));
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
          else if (!n.endsWith('.crswap')) out.push({ path: prefix + n, size: (await h.getFile()).size });
        }
      };
      const opfs = await navigator.storage.getDirectory();
      await walk(await opfs.getDirectoryHandle(${JSON.stringify(name)}), '');
      return out.sort((x, y) => x.path.localeCompare(y.path));
    })()`;
    await cdp.evalInSession(syncSession, fakeFolder(manifest.caseFolderName, [
      { path: relFor(0, '.pdf'), size: 2048 },
      { path: relFor(1, '.pdf'), size: 2048 },
      { path: 'Hata.html', size: 437 },
      { path: relFor(3, '.pdf'), size: 2048 },
      // Files produced by the extension: never documents, never foreign, never "broken"
      { path: 'dizin.html', size: 500 },
      { path: relFor(0, '-birlesik.pdf'), size: 4096 }
    ]));
    await cdp.evalInSession(syncSession, `document.getElementById('pickBtn').click()`);

    const syncUi = await waitForCondition(async () => cdp.evalInSession(syncSession, `(() => {
      if (document.getElementById('resultBlock').hidden) return null;
      return {
        matched: document.getElementById('stMatched').textContent,
        missing: document.getElementById('stMissing').textContent,
        broken: document.getElementById('stBroken').textContent,
        matchVisible: !document.getElementById('matchBox').hidden,
        mismatchVisible: !document.getElementById('mismatchBox').hidden,
        generatedVisible: !document.getElementById('generatedDetails').hidden,
        generated: document.getElementById('generatedCount').textContent,
        foreign: document.getElementById('foreignCount').textContent
      };
    })()`), 10000, 200, 'sync analysis');
    assert.deepEqual(
      { generatedVisible: syncUi.generatedVisible, generated: syncUi.generated, foreign: syncUi.foreign },
      { generatedVisible: true, generated: '2', foreign: '0' },
      JSON.stringify(syncUi)
    );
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

    const afterPurgeAll = await cdp.evalInSession(syncSession, opfsList(manifest.caseFolderName));
    const afterPurge = afterPurgeAll.filter((f) => !isCaseOutput(f.path) || f.path === 'dizin.html');
    assert.equal(afterPurge.length, 5, 'Exactly the one Hata.html file must be deleted');
    assert.ok(afterPurge.every((f) => f.path.endsWith('.pdf') || f.path === 'dizin.html'), JSON.stringify(afterPurge));
    // Applying the sync writes the case index and the integrity report into the picked folder.
    assert.deepEqual(afterPurgeAll.filter((f) => isCaseOutput(f.path)).map((f) => f.path).sort(), [...CASE_OUTPUT_FILES].sort());
    const syncApplyText = await cdp.evalInSession(syncSession, `document.getElementById('applyStatus').textContent`);
    assert.ok(syncApplyText.includes('dizin.html, dizin.csv, butunluk-raporu.txt güncellendi.'), syncApplyText);
    const readOpfs = (name, rel) => `(async () => {
      let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(name)});
      const parts = ${JSON.stringify(rel)}.split('/');
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
      return (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).text();
    })()`;
    const { createHash } = await import('node:crypto');
    const zeros2048 = createHash('sha256').update(Buffer.alloc(2048)).digest('hex');
    const syncReport = await cdp.evalInSession(syncSession, readOpfs(manifest.caseFolderName, 'butunluk-raporu.txt'));
    for (const i of [0, 1, 3]) assert.ok(syncReport.includes(`${zeros2048}  ${relFor(i, '.pdf')}\r\n`), `hash of ${relFor(i, '.pdf')}`);
    assert.equal((syncReport.match(/^[0-9a-f]{64}  /gm) || []).length, 3, syncReport);
    assert.ok(syncReport.includes('# Dava dosyasında olup klasörde bulunamayan evraklar:'));
    const syncIndex = await cdp.evalInSession(syncSession, readOpfs(manifest.caseFolderName, 'dizin.html'));
    assert.ok(syncIndex.startsWith('<!DOCTYPE html>') && syncIndex.includes('Klasörde bulunamadı'), 'dizin.html replaced');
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
    const syncFolderAfter = await waitForCondition(async () => {
      const l = await cdp.evalInSession(syncSession, opfsList(manifest.caseFolderName));
      return l.some((f) => f.path === 'log.txt') ? l : null;
    }, 10000, 200, 'log.txt in the folder chosen on the sync page');
    const expectedPaths = [...[0, 1, 2, 3, 4, 5].map((i) => relFor(i, '.pdf')), ...CASE_OUTPUT_FILES, 'log.txt', relFor(0, '-birlesik.pdf')]
      .sort((x, y) => x.localeCompare(y));
    assert.deepEqual(syncFolderAfter.map((f) => f.path), expectedPaths, JSON.stringify(syncFolderAfter, null, 2));
    assert.ok(syncFolderAfter.every((f) => f.size > 0), 'Written documents must not be empty');
    // The run into the picked folder refreshes the report: every document is listed now.
    const runReport = await cdp.evalInSession(syncSession, readOpfs(manifest.caseFolderName, 'butunluk-raporu.txt'));
    assert.equal((runReport.match(/^[0-9a-f]{64}  /gm) || []).length, 6, runReport);
    assert.ok(!runReport.includes('klasörde bulunamayan'), runReport);
    assert.equal(syncRun.finishSummary.outputs.report, 'written', JSON.stringify(syncRun.finishSummary));
    const addedDuringSync = listFilesRecursive(downloadsDir).filter((f) => !filesAfterSe.includes(f));
    if (addedDuringSync.length > 0) {
      console.log(`   Scenario 6 snapshot at ${filesAfterSeAt}`);
      await dumpDownloadTrace('Scenario 7');
      const logs = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${seTabId}, { type: 'GET_STATE' }).then(r => r?.state?.recentLogs)`).catch(() => null);
      console.log('   Tab log:\n' + JSON.stringify(logs, null, 1));
    }
    assert.deepEqual(addedDuringSync.map((f) => path.relative(downloadsDir, f)), [], 'Nothing may be added to Chrome’s download folder');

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
    // The tree tells both numbers (through their attachments): nothing is left to the order of the entries.
    assert.equal(twManifest.entries.filter((e) => e.c > 0).length, 0, 'Told apart by the global evrak no, not by order');
    assert.equal(new Set(twManifest.entries.map((e) => e.h)).size, 8, 'Every entry must have its own identity');
    assert.equal(new Set(twManifest.entries.map((e) => e.stem)).size, 8, 'Every entry must have its own file name');
    const twinNo = N('MOCK_DOC_P1_2_TWIN');
    const isTwin = (en) => en.stem.includes(`-${twinNo}-`);
    assert.equal(twManifest.entries.filter(isTwin).length, 2, JSON.stringify(twManifest.entries.map((en) => en.stem), null, 2));

    // Typical situation: the folder holds the 5 ordinary files, the twins were never saved.
    const { targetId: twSyncId } = await cdp.send('Target.createTarget', {
      url: `chrome-extension://${extId}/src/sync/sync.html?tabId=${twTabId}`
    });
    const { sessionId: twSync } = await cdp.send('Target.attachToTarget', { targetId: twSyncId, flatten: true });
    await sleep(600);
    await bringToFront(cdp, 'twin=1');
    await cdp.evalInSession(twSync, `document.getElementById('scanBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(twSync, `document.getElementById('pickBtn').disabled === false`), 20000, 200, 'twin manifest ready');
    const twRel = (e, ext) => withNo(fsync.stemRelativeToCase(e.stem, naming.finalizeRelativeFilename), MOCK_ID_BY_LABEL[e.label]) + ext;
    await cdp.evalInSession(twSync, fakeFolder(twManifest.caseFolderName,
      twManifest.entries.filter((e) => !isTwin(e)).map((e) => ({ path: twRel(e, '.pdf'), size: 2048 }))));
    await cdp.evalInSession(twSync, `document.getElementById('pickBtn').click()`);
    const twUi = await waitForCondition(async () => cdp.evalInSession(twSync, `(() => {
      if (document.getElementById('resultBlock').hidden) return null;
      return {
        matched: document.getElementById('stMatched').textContent,
        missing: document.getElementById('stMissing').textContent,
        same: document.getElementById('sameIdentityCount').textContent
      };
    })()`), 10000, 200, 'twin sync analysis');
    assert.deepEqual(twUi, { matched: '6', missing: '2', same: '0' }, JSON.stringify(twUi));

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

    const filesBeforeRootList = listFilesRecursive(downloadsDir);
    const filesBeforeRoot = filesBeforeRootList.length;
    await cdp.evalInSession(rlPopup2, RESET_HISTORY);
    await sleep(400);
    await bringToFront(cdp, 'twin=1');
    await cdp.evalInSession(rlPopup2, `document.getElementById('startBtn').click()`);
    const rlRun = await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${twTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && st.runStatus === 'COMPLETED' && st.progress.completed === 8 ? st : null;
    }, 60000, 250, 'run into chosen folder');
    assert.equal(rlRun.runStatus, 'COMPLETED');
    assert.equal(rlRun.progress.completed, 8);
    // (log.txt is written by the background after the run has ended.)
    const chosenAll = await waitForCondition(async () => {
      const l = await cdp.evalInSession(twSync, opfsList('IndirmeYeri'));
      return l.some((f) => f.path.endsWith('/log.txt')) ? l : null;
    }, 10000, 200, 'log.txt in the chosen case folder');
    const chosen = chosenAll.filter((f) => !isCaseOutput(f.path));
    assert.equal(chosen.length, 8, JSON.stringify(chosen, null, 2));
    assert.deepEqual(chosenAll.filter((f) => isCaseOutput(f.path)).map((f) => f.path).sort(),
      [...CASE_OUTPUT_FILES, 'log.txt'].map((n) => `${twManifest.caseFolderName}/${n}`).sort(), 'Index, report and log in the chosen case folder');
    assert.deepEqual({ index: rlRun.finishSummary.outputs.index, report: rlRun.finishSummary.outputs.report, target: rlRun.finishSummary.target },
      { index: 'written', report: 'written', target: 'folder' });
    assert.ok(chosen.every((f) => f.path.startsWith(`${twManifest.caseFolderName}/Tüm Evraklar/`) || f.path.startsWith(`${twManifest.caseFolderName}/Diğer Evraklar/`)), JSON.stringify(chosen, null, 2));
    assert.ok(chosen.some((f) => f.path.endsWith(`/20250514-${N('MOCK_DOC_P1_2')}-anaevrak.pdf`)), JSON.stringify(chosen, null, 2));
    assert.ok(chosen.some((f) => f.path.endsWith(`/20250514-${twinNo}-anaevrak.pdf`)), 'The twin carries its own number');
    assert.ok(chosen.some((f) => f.path.endsWith(`/20250514-${twinNo}-ek-001-${N('MOCK_ATT_P1_2_TWIN_1')}.pdf`)), JSON.stringify(chosen, null, 2));
    const addedToDownloads = listFilesRecursive(downloadsDir).filter((f) => !filesBeforeRootList.includes(f));
    if (addedToDownloads.length > 0) await dumpDownloadTrace('Scenario 9');
    assert.deepEqual(addedToDownloads.map((f) => path.relative(downloadsDir, f)), [], 'Nothing may be added to Chrome’s download folder');

    // Skipping follows the chosen folder, not the download history: documents deleted from the
    // folder are downloaded again; documents in the folder are skipped even without history.
    const deletedDocs = chosen.slice(0, 2).map((f) => f.path);
    await cdp.evalInSession(twSync, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      for (const p of ${JSON.stringify(deletedDocs)}) {
        let d = await opfs.getDirectoryHandle('IndirmeYeri');
        const parts = p.split('/');
        for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part);
        await d.removeEntry(parts[parts.length - 1]);
      }
      return true;
    })()`);
    const twState = () => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${twTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
    await cdp.evalInSession(rlPopup2, `document.getElementById('startBtn').click()`);
    const reRun = await waitForCondition(async () => {
      const st = await twState();
      return st && st.runStatus === 'COMPLETED' && st.progress.completed === 2 ? st : null;
    }, 60000, 250, 'run after documents were deleted from the chosen folder').catch(async (err) => {
      throw new Error(`${err.message} ${JSON.stringify(await twState().then((s) => s && { st: s.runStatus, p: s.progress, a: s.currentActionText }))}`);
    });
    assert.equal(reRun.progress.skipped, 6, JSON.stringify(reRun.progress));
    assert.ok(reRun.recentLogs.some((l) => /Daha önce indirildiği kayıtlı 2 evrak seçilen klasörde bulunamadı/.test(l.text || l.message || '')),
      JSON.stringify(reRun.recentLogs.slice(0, 12)));
    const afterReRun = (await cdp.evalInSession(twSync, opfsList('IndirmeYeri'))).filter((f) => !isCaseOutput(f.path));
    assert.deepEqual(afterReRun.map((f) => f.path).sort(), chosen.map((f) => f.path).sort(), 'The deleted documents are back under their own names');

    await cdp.evalInSession(rlPopup2, RESET_HISTORY);
    await sleep(400);
    await cdp.evalInSession(rlPopup2, `document.getElementById('startBtn').click()`);
    const noHistoryRun = await waitForCondition(async () => {
      const st = await twState();
      return st && st.runStatus === 'COMPLETED' && st.progress.skipped === 8 ? st : null;
    }, 60000, 250, 'run without history over a complete folder');
    assert.equal(noHistoryRun.progress.completed, 0);
    const afterNoHistory = (await cdp.evalInSession(twSync, opfsList('IndirmeYeri'))).filter((f) => !isCaseOutput(f.path));
    assert.equal(afterNoHistory.length, 8, 'No “ (1)” copy: ' + JSON.stringify(afterNoHistory.map((f) => f.path), null, 2));
    console.log('   ok: In the chosen folder, skipping follows the files on disk (deleted ones are downloaded again, no copies).');

    // Post-processing layer in the writer document: generated files only, originals untouched,
    // both into the chosen folder and into Chrome's download folder.
    const writerTarget = await waitForCondition(async () => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      return targetInfos.find((t) => t.url === `chrome-extension://${extId}/src/writer/writer.html`) || null;
    }, 10000, 200, 'writer document');
    const { sessionId: writerSession } = await cdp.send('Target.attachToTarget', { targetId: writerTarget.targetId, flatten: true });
    const anOriginal = chosen.find((f) => f.path.endsWith(`/20250514-${twinNo}-anaevrak.pdf`)).path.split('/').slice(1).join('/');
    await cdp.evalInSession(writerSession, `(() => {
      UyapDownloader.postprocess.registerProcessor('e2e-adim', {
        run: async (ctx) => {
          await ctx.emit('dizin.html', new Blob(['<!DOCTYPE html><title>dizin ' + ctx.data.turn + '</title>'], { type: 'text/html' }));
          await ctx.emit(${JSON.stringify(anOriginal.replace(/\.pdf$/, '-birlesik.pdf'))}, new Blob(['%PDF-1.4 birlesik']));
        }
      });
      UyapDownloader.postprocess.registerProcessor('e2e-ozgun', {
        run: async (ctx) => { await ctx.emit(${JSON.stringify(anOriginal)}, new Blob(['X'])); }
      });
      return true;
    })()`);
    const ppJob = (target, turn) => JSON.stringify({
      caseFolderName: twManifest.caseFolderName,
      rootFolderName: 'Dava_Evraklarim',
      processors: ['e2e-adim', 'e2e-ozgun'],
      data: { turn },
      target
    });
    const originalBefore = await cdp.evalInSession(twSync, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      let d = await opfs.getDirectoryHandle('IndirmeYeri');
      const parts = ${JSON.stringify(`${twManifest.caseFolderName}/${anOriginal}`)}.split('/');
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
      return (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).size;
    })()`);
    for (const turn of [1, 2]) {
      const ppFolder = await cdp.evalInSession(twSync, `chrome.runtime.sendMessage({ type: 'RUN_POSTPROCESS', job: ${ppJob({ kind: 'folder', key: 'root' }, turn)} })`);
      assert.deepEqual(ppFolder.produced.map((p) => p.path), ['dizin.html', anOriginal.replace(/\.pdf$/, '-birlesik.pdf')], JSON.stringify(ppFolder));
      assert.deepEqual(ppFolder.errors.map((e) => e.code), ['NOT_GENERATED_NAME'], JSON.stringify(ppFolder));
    }
    const afterPp = await cdp.evalInSession(twSync, opfsList('IndirmeYeri'));
    assert.equal(afterPp.length, 13, 'One more generated file is added (dizin.html is replaced): ' + JSON.stringify(afterPp, null, 2));
    assert.equal(afterPp.find((f) => f.path.endsWith(anOriginal)).size, originalBefore, 'The original document is untouched');
    const indexText = await cdp.evalInSession(twSync, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      const d = await (await opfs.getDirectoryHandle('IndirmeYeri')).getDirectoryHandle(${JSON.stringify(twManifest.caseFolderName)});
      return (await (await d.getFileHandle('dizin.html')).getFile()).text();
    })()`);
    assert.ok(indexText.includes('dizin 2'), 'The generated file is replaced, not duplicated');

    const downloadsBeforePp = new Set(listFilesRecursive(downloadsDir, { generated: true }));
    for (const turn of [1, 2]) {
      const ppDl = await cdp.evalInSession(twSync, `chrome.runtime.sendMessage({ type: 'RUN_POSTPROCESS', job: ${ppJob({ kind: 'downloads' }, turn)} })`);
      assert.equal(ppDl.produced.length, 2, JSON.stringify(ppDl));
      assert.deepEqual(ppDl.errors.map((e) => e.code), ['NOT_GENERATED_NAME'], JSON.stringify(ppDl));
    }
    const dlNew = listFilesRecursive(downloadsDir, { generated: true })
      .filter((f) => !downloadsBeforePp.has(f) && !isBeingWritten(f) && !isRunLog(f))
      .map((f) => path.relative(downloadsDir, f).replace(/\\/g, '/'))
      .sort();
    assert.deepEqual(dlNew, [
      `Dava_Evraklarim/${twManifest.caseFolderName}/${anOriginal.replace(/\.pdf$/, '-birlesik.pdf')}`,
      `Dava_Evraklarim/${twManifest.caseFolderName}/dizin.html`
    ].sort(), 'Generated files are saved under the root and case folders and replaced on the next run');
    assert.ok(fs.readFileSync(path.join(downloadsDir, dlNew.find((f) => f.endsWith('dizin.html'))), 'utf8').includes('dizin 2'));
    // No UYAP download of a tab may have been bound to these files.
    const stTw = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${twTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
    assert.equal(stTw.runStatus, 'COMPLETED');
    await cdp.evalInSession(writerSession, `(() => { UyapDownloader.postprocess.unregisterProcessor('e2e-adim'); UyapDownloader.postprocess.unregisterProcessor('e2e-ozgun'); return true; })()`);
    console.log('   ok: Post-processing writes generated files only, replaces them, and leaves originals untouched.');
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
    assert.ok(decided.entries.some((en) => en.stem === `${lcCase}/Tüm Evraklar/2024-999 (Hukuk Dava Dosyası)/Genel Müzekkere/20250514-${N('MOCK_DOC_P1_2')}-anaevrak`),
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
    await cdp.evalInSession(hdPopup, RESET_HISTORY);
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
    // Throttled timers would fire about once a minute, so such a run would take minutes. The final
    // step (writing the index) now and then waits some ten seconds on its own: where is printed.
    if (hdSeconds >= 15) {
      console.log(`   Slow hidden-tab run (${hdSeconds.toFixed(1)} s):\n` + hdDone.recentLogs.slice().reverse().map((l) => `     ${new Date(l.ts).toISOString().slice(14, 23)} ${l.text}`).join('\n'));
    }
    assert.ok(hdDone && hdSeconds < 30, `Hidden-tab run took ${hdSeconds.toFixed(1)} s`);
    console.log(`   ok: 6 documents downloaded in a hidden tab in ${hdSeconds.toFixed(1)} s.`);

    // =========================================================================
    // SCENARIO 11: Documents sent without an extension are typed from their content before saving
    // =========================================================================
    console.log('13. Testing Scenario 11: documents sent without an extension (Chrome folder, chosen folder, folder sync)...');
    const synth = await import('./synthetic-files.mjs');
    const sampleB64 = { xls: Buffer.from(synth.makeXls()).toString('base64'), xlsx: Buffer.from(synth.makeXlsx()).toString('base64'), bin: Buffer.from(synth.makeUnknown()).toString('base64') };
    await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&noExt=MOCK_ATT_P1_2_1:xls,MOCK_ATT_P1_2_2:xlsx,MOCK_REC_ONLY:bin` });
    await sleep(700);
    const neTabId = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*noExt=*' }).then(tabs => tabs[0]?.id)`);
    assert.ok(typeof neTabId === 'number', 'Must resolve no-extension tabId');
    let nePopupId;
    let nePopup;
    const openNePopup = async () => {
      if (nePopupId) await cdp.send('Target.closeTarget', { targetId: nePopupId });
      ({ targetId: nePopupId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${neTabId}` }));
      ({ sessionId: nePopup } = await cdp.send('Target.attachToTarget', { targetId: nePopupId, flatten: true }));
      await waitForCondition(async () => cdp.evalInSession(nePopup, `document.getElementById('totalUniqueCount')?.textContent === '6'`), 15000, 200, 'no-extension tab ready');
    };
    await openNePopup();
    const neState = () => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${neTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
    const runNoExt = async (label) => {
      await cdp.evalInSession(nePopup, RESET_HISTORY);
      await sleep(400);
      await bringToFront(cdp, 'noExt=');
      const startedBefore = ((await neState()) || { progress: {} }).progress.startedAt || 0;
      await cdp.evalInSession(nePopup, `document.getElementById('startBtn').click()`);
      let seen = null;
      return waitForCondition(async () => {
        const st = await neState();
        seen = st && { runStatus: st.runStatus, progress: st.progress, lastError: st.lastError, logs: st.recentLogs.slice(0, 6) };
        return st && st.progress.startedAt > startedBefore && st.runStatus !== 'RUNNING' && st.runStatus !== 'SCANNING' &&
          st.progress.completed + st.progress.failed === 6 ? st : null;
      }, 60000, 250, label).catch((err) => { throw new Error(`${err.message} ${JSON.stringify(seen)}`); });
    };
    const checkReport = (st) => {
      assert.equal(st.runStatus, 'COMPLETED', JSON.stringify({ status: st.runStatus, failed: st.failedPreview }));
      assert.equal(st.progress.completed, 6);
      const t = st.typeCheckSummary;
      assert.deepEqual({ total: t.total, found: t.found, notFound: t.notFound, failed: t.failed }, { total: 3, found: 2, notFound: 1, failed: 0 }, JSON.stringify(t));
      assert.deepEqual(t.preview.map((x) => [x.outcome, x.ext]).sort(), [['found', 'xls'], ['found', 'xlsx'], ['notFound', '']]);
      assert.ok(st.warningBanner.includes('1 evrakın türü içeriğinden anlaşılamadı'), st.warningBanner);
      assert.ok(st.recentLogs.some((l) => /Uzantısız gelen evrak: .*“\.xls” uzantısıyla kaydedildi/.test(l.text || l.message || JSON.stringify(l))), JSON.stringify(st.recentLogs.slice(0, 10)));
    };

    // (a) Chrome's download folder: the download is handed over before anything reaches the disk.
    const dlBeforeNe = new Set(listFilesRecursive(downloadsDir));
    const neChrome = await runNoExt('no-extension run into Chrome download folder');
    checkReport(neChrome);
    const neNew = listFilesRecursive(downloadsDir).filter((f) => !dlBeforeNe.has(f) && !isBeingWritten(f));
    const rel = (f) => path.relative(downloadsDir, f).replace(/\\/g, '/');
    const neXls = neNew.find((f) => f.endsWith(`-ek-001-${N('MOCK_ATT_P1_2_1')}.xls`));
    const neXlsx = neNew.find((f) => f.endsWith(`-ek-002-${N('MOCK_ATT_P1_2_2')}.xlsx`));
    assert.ok(neXls && neXlsx, JSON.stringify(neNew.map(rel), null, 2));
    assert.ok(rel(neXls).startsWith('Dava_Evraklarim/'), rel(neXls));
    assert.ok(Buffer.from(fs.readFileSync(neXls)).equals(Buffer.from(synth.makeXls())), 'Bytes are saved unchanged');
    assert.ok(Buffer.from(fs.readFileSync(neXlsx)).equals(Buffer.from(synth.makeXlsx())));
    const neBin = neNew.find((f) => rel(f).includes('/Diğer Evraklar/'));
    assert.ok(neBin && !path.basename(neBin).includes('.'), `Untyped file kept without an extension: ${JSON.stringify(neNew.map(rel))}`);
    assert.equal(path.basename(neBin), `20261120-dosyanoyok-${N('MOCK_REC_ONLY')}-arakarar`, 'The number is read from the name UYAP sent, without an extension');
    assert.ok(Buffer.from(fs.readFileSync(neBin)).equals(Buffer.from(synth.makeUnknown())));
    assert.ok(!neNew.some((f) => /^evrak_\d*$/.test(path.basename(f))), 'The server name is never used');
    const popupTypeUi = await waitForCondition(async () => cdp.evalInSession(nePopup, `(() => {
      const line = document.getElementById('typeCheckLine');
      const sec = document.getElementById('typeCheckSection');
      // The warning is drawn with the last state update of the run; wait for it as well.
      const warn = document.getElementById('warningBanner').textContent;
      if (!line || line.hidden || sec.hidden || !warn.includes('Uzantısız gelen')) return null;
      return { line: line.textContent, count: document.getElementById('typeCheckCount').textContent, items: document.querySelectorAll('#typeCheckList li').length, warn };
    })()`), 10000, 200, 'extensionless report in the popup');
    assert.deepEqual(
      { line: popupTypeUi.line, count: popupTypeUi.count, items: popupTypeUi.items },
      { line: 'Uzantısız gelen: 3 (2 evrakın türü içeriğinden anlaşıldı, 1 evrakın türü anlaşılamadı)', count: '3', items: 3 },
      JSON.stringify(popupTypeUi)
    );
    assert.ok(popupTypeUi.warn.includes('Uzantısız gelen 3 evraktan'), popupTypeUi.warn);

    // (b) Chosen folder: typed before writing; nothing reaches Chrome's download folder.
    await cdp.evalInSession(twSync, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry('UzantisizYer', { recursive: true }).catch(() => {});
      const handle = await opfs.getDirectoryHandle('UzantisizYer', { create: true });
      await UyapDownloader.folderStore.saveFolderRecord('root', { handle });
      return true;
    })()`);
    // The popup reads the download location when it opens.
    await openNePopup();
    await waitForCondition(async () => cdp.evalInSession(nePopup, `document.getElementById('locationText')?.textContent === 'UzantisizYer'`), 10000, 150, 'chosen folder shown');
    const dlBeforeFolder = listFilesRecursive(downloadsDir).length;
    const neFolder = await runNoExt('no-extension run into the chosen folder');
    checkReport(neFolder);
    const neList = (await cdp.evalInSession(twSync, opfsList('UzantisizYer'))).filter((f) => !isCaseOutput(f.path));
    assert.equal(neList.length, 6, JSON.stringify(neList, null, 2));
    assert.ok(neList.some((f) => f.path.endsWith(`-ek-001-${N('MOCK_ATT_P1_2_1')}.xls`) && f.size === synth.makeXls().length), JSON.stringify(neList, null, 2));
    assert.ok(neList.some((f) => f.path.endsWith(`-ek-002-${N('MOCK_ATT_P1_2_2')}.xlsx`)), JSON.stringify(neList, null, 2));
    const neFolderBin = neList.find((f) => f.path.includes('/Diğer Evraklar/'));
    assert.ok(neFolderBin && !neFolderBin.path.split('/').pop().includes('.'), JSON.stringify(neList, null, 2));
    assert.equal(listFilesRecursive(downloadsDir).length, dlBeforeFolder, 'Nothing may be added to Chrome’s download folder');
    // The case index marks the document whose type could not be told.
    const neCsv = await cdp.evalInSession(twSync, `(async () => {
      const place = await (await navigator.storage.getDirectory()).getDirectoryHandle('UzantisizYer');
      for await (const [, h] of place.entries()) {
        if (h.kind === 'directory') return (await (await h.getFileHandle('dizin.csv')).getFile()).text();
      }
      return '';
    })()`);
    assert.equal((neCsv.match(/;"Klasörde; tür anlaşılamadı \(uzantısız\)";;\r\n/g) || []).length, 1, neCsv);
    assert.equal(neFolder.finishSummary.typeCheck.notFound, 1, JSON.stringify(neFolder.finishSummary));
    await cdp.evalInSession(twSync, `UyapDownloader.folderStore.clearFolderRecord ? UyapDownloader.folderStore.clearFolderRecord('root').then(() => true) : true`);

    // (c) Folder sync: a folder saved before (1.1.0) holds the files without extensions.
    const { targetId: neSyncId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=${neTabId}` });
    const { sessionId: neSync } = await cdp.send('Target.attachToTarget', { targetId: neSyncId, flatten: true });
    await sleep(600);
    await bringToFront(cdp, 'noExt=');
    await cdp.evalInSession(neSync, `document.getElementById('scanBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(neSync, `document.getElementById('pickBtn').disabled === false`), 20000, 200, 'no-extension manifest ready');
    const neManifest = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${neTabId}, { type: 'BUILD_SYNC_MANIFEST' }).then(r => r?.state)`);
    await cdp.evalInSession(neSync, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      const src = await (await opfs.getDirectoryHandle('UzantisizYer')).getDirectoryHandle(${JSON.stringify(neManifest.caseFolderName)});
      await opfs.removeEntry('EskiIndirme', { recursive: true }).catch(() => {});
      const dst = await (await opfs.getDirectoryHandle('EskiIndirme', { create: true })).getDirectoryHandle(${JSON.stringify(neManifest.caseFolderName)}, { create: true });
      const copy = async (from, to) => {
        for await (const [n, h] of from.entries()) {
          if (h.kind === 'directory') { await copy(h, await to.getDirectoryHandle(n, { create: true })); continue; }
          // as saved by 1.1.0: no index or report, and the attachments sent without an extension have none
          if (['dizin.html', 'dizin.csv', 'butunluk-raporu.txt'].includes(n)) continue;
          const name = n.replace(/(-ek-00[12]-[0-9]+)[.]xlsx?$/, '$1');
          const w = await (await to.getFileHandle(name, { create: true })).createWritable();
          await w.write(await h.getFile());
          await w.close();
        }
      };
      await copy(src, dst);
      window.showDirectoryPicker = async () => dst;
      return true;
    })()`);
    await cdp.evalInSession(neSync, `document.getElementById('pickBtn').click()`);
    const neSyncUi = await waitForCondition(async () => cdp.evalInSession(neSync, `(() => {
      const box = document.getElementById('extensionlessBox');
      const items = Array.from(document.querySelectorAll('#extensionlessList li')).map((li) => li.textContent);
      if (box.hidden || items.length === 0 || document.getElementById('extensionlessActions').hidden) return null;
      return { title: document.getElementById('extensionlessTitle').textContent, text: document.getElementById('extensionlessText').textContent, items,
        matched: document.getElementById('stMatched').textContent, missing: document.getElementById('stMissing').textContent };
    })()`), 15000, 200, 'extensionless files listed on the sync page');
    assert.equal(neSyncUi.title, 'Klasörde uzantısız kaydedilmiş 3 evrak var.', JSON.stringify(neSyncUi));
    assert.deepEqual({ matched: neSyncUi.matched, missing: neSyncUi.missing }, { matched: '6', missing: '0' }, 'Files without an extension are still the documents');
    assert.ok(neSyncUi.text.includes('2 evrakın türü içeriğinden anlaşıldı, 1 evrakın türü anlaşılamadı'), neSyncUi.text);
    assert.ok(neSyncUi.items.some((t) => t.includes('Excel çalışma kitabı (eski biçim)') && t.includes(`-ek-001-${N('MOCK_ATT_P1_2_1')}.xls”`)), JSON.stringify(neSyncUi.items));
    assert.ok(neSyncUi.items.some((t) => t.includes('tür anlaşılamadı')), JSON.stringify(neSyncUi.items));
    await cdp.evalInSession(neSync, `document.getElementById('typedCopyBtn').click()`);
    const neCopyUi = await waitForCondition(async () => cdp.evalInSession(neSync, `(() => {
      const st = document.getElementById('extensionlessStatus').textContent;
      if (!st.includes('uzantılı kopya oluşturuldu')) return null;
      return { st, actionsHidden: document.getElementById('extensionlessActions').hidden, generated: document.getElementById('generatedCount').textContent,
        items: Array.from(document.querySelectorAll('#extensionlessList li')).map((li) => li.textContent) };
    })()`), 15000, 200, 'typed copies made');
    assert.equal(neCopyUi.st, '2 uzantılı kopya oluşturuldu; özgün dosyalara dokunulmadı.', JSON.stringify(neCopyUi));
    assert.equal(neCopyUi.actionsHidden, true);
    assert.equal(neCopyUi.generated, '3', 'The copies and log.txt are listed as files produced by the extension');
    assert.ok(neCopyUi.items.filter((t) => t.includes('klasörde var')).length === 2, JSON.stringify(neCopyUi.items));
    const neOld = await cdp.evalInSession(neSync, opfsList('EskiIndirme'));
    assert.equal(neOld.length, 9, JSON.stringify(neOld, null, 2));
    const ek1 = `-ek-001-${N('MOCK_ATT_P1_2_1')}`;
    const ek2 = `-ek-002-${N('MOCK_ATT_P1_2_2')}`;
    const origXls = neOld.find((f) => f.path.endsWith(ek1));
    const copyXls = neOld.find((f) => f.path.endsWith(`${ek1}.xls`));
    assert.ok(origXls && copyXls && origXls.size === copyXls.size, JSON.stringify(neOld, null, 2));
    assert.ok(neOld.some((f) => f.path.endsWith(ek2)) && neOld.some((f) => f.path.endsWith(`${ek2}.xlsx`)));
    await cdp.send('Target.closeTarget', { targetId: neSyncId });
    await cdp.send('Target.closeTarget', { targetId: nePopupId });
    console.log('   ok: Documents without an extension are typed from their content in both modes; folder sync offers typed copies.');

    // =========================================================================
    // SCENARIO 12: the same evrak in several places of the tree; the order changes on each opening
    // =========================================================================
    console.log('14. Testing Scenario 12: the same evrak listed in several places, in a different order on each opening...');
    const openShared = async (order) => {
      await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&shared=${order}` });
      await sleep(700);
      const tabId = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*shared=${order}*' }).then(t => t[0]?.id)`);
      assert.ok(typeof tabId === 'number', `Must resolve shared=${order} tabId`);
      const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${tabId}` });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const counts = await waitForCondition(async () => cdp.evalInSession(sessionId, `(() => {
        const t = document.getElementById('totalUniqueCount')?.textContent;
        return t && t !== '0' ? { main: document.getElementById('mainDocCount').textContent, att: document.getElementById('attachmentCount').textContent, total: t } : null;
      })()`), 15000, 200, `shared=${order} tab ready`);
      return { order, tabId, popupId: targetId, popup: sessionId, counts };
    };
    const sharedState = (tab) => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
    const sharedManifest = async (tab) => {
      await bringToFront(cdp, `shared=${tab.order}`);
      return cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'BUILD_SYNC_MANIFEST' }).then(r => r?.state)`);
    };
    const sh1 = await openShared(1);
    const sh2 = await openShared(2);
    // Real tree: 2 Kesinleşme Şerhleri + Gerekçeli Karar + 2 Bildirim (2 + 3 attachments); every
    // "Son 20 Evrak" entry also exists under "Tüm Evraklar".
    assert.deepEqual(sh1.counts, { main: '5', att: '5', total: '10' }, JSON.stringify(sh1.counts));
    assert.deepEqual(sh2.counts, sh1.counts, 'The same counts whatever the order of the entries');
    const m1 = await sharedManifest(sh1);
    const m2 = await sharedManifest(sh2);
    const planOf = (m) => m.entries.map((en) => `${en.stem}#${en.h}`).sort();
    assert.deepEqual(planOf(m2), planOf(m1), 'The same paths and identities on every opening');
    const sharedStems = m1.entries.map((en) => en.stem.split('/').slice(2).join('/'));
    assert.ok(!sharedStems.some((st) => st.startsWith('Diğer Evraklar/')), JSON.stringify(sharedStems, null, 2));
    for (const st of [
      `Kesinleşme Şerhleri/20190109-${GNO}`,
      `Kesinleşmiş Karar Bildirimi Yazısı/20190109-${N('MOCK_SHARED_BILDIRIM_1')}-ek-001-${GNO}`,
      `Kesinleşmiş Karar Bildirimi Yazısı/20190109-${N('MOCK_SHARED_BILDIRIM_1')}-ek-002-${GNO}`,
      `Kesinleşmiş Karar Bildirimi Yazısı/20190109-${N('MOCK_SHARED_BILDIRIM_2')}-ek-003-${GNO}`
    ]) {
      assert.ok(sharedStems.some((x) => x.endsWith(st)), `Every place is a document of its own: ${st}\n${JSON.stringify(sharedStems, null, 2)}`);
    }

    await cdp.evalInSession(sh1.popup, RESET_HISTORY);
    await sleep(400);
    await bringToFront(cdp, 'shared=1');
    await cdp.evalInSession(sh1.popup, `document.getElementById('startBtn').click()`);
    const shRun = await waitForCondition(async () => {
      const st = await sharedState(sh1);
      return st && st.runStatus === 'COMPLETED' && st.progress.completed === 10 ? st : null;
    }, 60000, 250, 'shared run');
    assert.deepEqual(
      { main: shRun.finishSummary.main.total, att: shRun.finishSummary.attachments.total },
      { main: 5, att: 5 }
    );
    if (STRICT_NAMING) {
      // The same evrak carries the same global evrak no in every place it is saved.
      const sharedNames = listFilesRecursive(downloadsDir).map((f) => path.basename(f));
      const serhA = N('MOCK_SHARED_SERH_A');
      for (const name of [
        `20190109-${serhA}.pdf`,
        `20190109-${N('MOCK_SHARED_BILDIRIM_1')}-ek-001-${serhA}.pdf`,
        `20190109-${N('MOCK_SHARED_BILDIRIM_2')}-ek-001-${serhA}.pdf`,
        `20190109-${N('MOCK_SHARED_BILDIRIM_2')}-ek-003-${N('MOCK_SHARED_GEREKCELI')}.pdf`
      ]) {
        assert.ok(sharedNames.includes(name), `${name}\n${JSON.stringify(sharedNames, null, 2)}`);
      }
    }
    // Opening the case again (another order): everything is recognised as already downloaded.
    await bringToFront(cdp, 'shared=2');
    await cdp.evalInSession(sh2.popup, `document.getElementById('startBtn').click()`);
    const shRerun = await waitForCondition(async () => {
      const st = await sharedState(sh2);
      return st && st.runStatus === 'COMPLETED' && st.progress.startedAt > shRun.progress.startedAt ? st : null;
    }, 60000, 250, 'shared rerun');
    assert.deepEqual({ completed: shRerun.progress.completed, skipped: shRerun.progress.skipped }, { completed: 0, skipped: 10 });
    await cdp.send('Target.closeTarget', { targetId: sh1.popupId });
    await cdp.send('Target.closeTarget', { targetId: sh2.popupId });
    console.log('   ok: Every place of a shared evrak is a document of its own; counts and paths do not depend on the order.');

    // =========================================================================
    // SCENARIO 13: a portal download no document waits for, during a run, never lands outside the case folder
    // =========================================================================
    console.log('15. Testing Scenario 13: an unmatched portal download during a run is discarded...');
    await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&stray=1` });
    await sleep(700);
    const stTabId = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*stray=1*' }).then(t => t[0]?.id)`);
    assert.ok(typeof stTabId === 'number', 'Must resolve stray tabId');
    const stPage = (await cdp.send('Target.attachToTarget', {
      targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('stray=1')).targetId,
      flatten: true
    })).sessionId;
    const stState = () => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${stTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
    await bringToFront(cdp, 'stray=1');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${stTabId}, { type: 'CLEAR_CASE_HISTORY' })`);
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${stTabId}, { type: 'START_BATCH', settings: { delayMs: 1500 } })`);
    await waitForCondition(async () => {
      const st = await stState();
      return st && st.runStatus === 'RUNNING' && st.progress.completed >= 1 ? st : null;
    }, 30000, 150, 'stray run started');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${stTabId}, { type: 'PAUSE_BATCH' })`);
    await waitForCondition(async () => {
      const st = await stState();
      return st && st.runStatus === 'PAUSED' && st.progress.inFlight === 0 ? st : null;
    }, 30000, 150, 'stray run paused');
    await sleep(500);
    await cdp.evalInSession(stPage, `(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['%PDF-1.4 gec yanit'], { type: 'application/pdf' }));
      a.download = 'evrak_999999.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    })()`);
    const strayLog = await waitForCondition(async () => {
      const st = await stState();
      const line = st && st.recentLogs.find((l) => (l.text || '').includes('eşleşmeyen geç bir indirme'));
      return line ? line.text : null;
    }, 15000, 200, 'unmatched download discarded');
    // Chrome on Windows may cancel the download before it has a name; the download is discarded all the same.
    assert.ok(strayLog.includes('evrak_999999') || (process.platform === 'win32' && strayLog.includes('adı bilinmiyor')), strayLog);
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${stTabId}, { type: 'RESUME_BATCH' })`);
    const stDone = await waitForCondition(async () => {
      const st = await stState();
      return st && st.runStatus === 'COMPLETED' ? st : null;
    }, 60000, 250, 'stray run completed');
    assert.equal(stDone.progress.completed, 6);
    await sleep(1500);
    const strayOnDisk = listFilesRecursive(downloadsDir, { generated: true }).filter((f) => path.basename(f).startsWith('evrak_999999'));
    assert.deepEqual(strayOnDisk, [], 'The unmatched download is not left in Chrome’s download folder');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${stTabId}, { type: 'UPDATE_SETTINGS', settings: { delayMs: 220 } })`);
    console.log('   ok: An unmatched portal download during a run is discarded and logged.');

    // =========================================================================
    // SCENARIO 14: parties of the case (Taraf Bilgileri) → taraflar.txt and "Taraflar" in dizin.html
    // =========================================================================
    console.log('16. Testing Scenario 14: parties are read without drawing them all, written next to the index...');
    // The Dosya Ayrıntı Bilgileri tab is empty until it is opened (details=lazy).
    await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&parties=3200&details=lazy` });
    await sleep(700);
    const ptTabId = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*parties=3200*' }).then(t => t[0]?.id)`);
    assert.ok(typeof ptTabId === 'number', 'Must resolve parties tabId');
    const ptPage = (await cdp.send('Target.attachToTarget', {
      targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('parties=3200')).targetId,
      flatten: true
    })).sessionId;
    const { targetId: ptPopupId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${ptTabId}` });
    const { sessionId: ptPopup } = await cdp.send('Target.attachToTarget', { targetId: ptPopupId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(ptPopup, `document.getElementById('totalUniqueCount')?.textContent === '6'`), 15000, 200, 'parties tab ready');
    await cdp.evalInSession(ptPopup, RESET_HISTORY);
    await sleep(400);
    const dlBeforeParties = new Set(listFilesRecursive(downloadsDir, { generated: true }));
    await bringToFront(cdp, 'parties=3200');
    await cdp.evalInSession(ptPopup, `document.getElementById('startBtn').click()`);
    const ptRun = await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${ptTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      return st && (st.runStatus === 'COMPLETED' || st.runStatus === 'ERROR' || st.runStatus === 'COMPLETED_WITH_ERRORS') ? st : null;
    }, 90000, 250, 'run with parties');
    assert.equal(ptRun.runStatus, 'COMPLETED', JSON.stringify({ err: ptRun.lastError, logs: ptRun.recentLogs.slice(0, 6) }));
    assert.equal(ptRun.progress.completed, 6);
    assert.deepEqual(ptRun.finishSummary.outputs.parties, { status: 'read', total: 3200, read: 3200, message: '' });
    assert.deepEqual(ptRun.finishSummary.outputs.details, { status: 'read', fields: 9, message: '' });
    assert.equal(await cdp.evalInSession(ptPage, `window.__detailsOpened`), 1, 'The empty details tab was opened once');
    // Only the first page of the table was ever drawn ("Tümü" is never chosen); the Evrak tab is open again.
    const ptUi = await cdp.evalInSession(ptPage, `({ rendered: window.__partiesRendered, length: document.querySelector('select[name="taraf_listesi_table_length"]')?.value,
      evrak: document.getElementById('li_dosya_evrak_bilgileri').classList.contains('active') })`);
    assert.deepEqual(ptUi, { rendered: 10, length: '10', evrak: true }, JSON.stringify(ptUi));
    const ptNew = listFilesRecursive(downloadsDir, { generated: true }).filter((f) => !dlBeforeParties.has(f) || path.basename(f) === 'taraflar.txt');
    const partiesFile = ptNew.find((f) => path.basename(f) === 'taraflar.txt');
    assert.ok(partiesFile, JSON.stringify(ptNew.map((f) => path.relative(downloadsDir, f)), null, 2));
    const partiesText = fs.readFileSync(partiesFile, 'utf8');
    assert.ok(partiesText.includes('Taraf sayısı : 3.200 (Davacı 800, Dahili Davalı 800, Davalı 800, Asli Müdahil 800)'), partiesText.slice(0, 600));
    assert.ok(partiesText.includes('\r\nDavacı (800)\r\n  1. ÇİĞDEM ÖZTÜRK 1 · Kişi · Vekil: AV. İLKER ŞAHİN, AV. GÜL ÇAKIR 0\r\n'), partiesText.slice(0, 900));
    assert.ok(partiesText.includes('ÖRNEK ŞİRKETİ 9 A.Ş. · Kurum'), 'Party type kept');
    assert.ok(!/90000\d{4}/.test(partiesText), 'The hidden internal number is never read');
    const ptIndex = fs.readFileSync(path.join(path.dirname(partiesFile), 'dizin.html'), 'utf8');
    assert.ok(ptIndex.includes('<summary>Taraflar (3.200)</summary>') && ptIndex.includes('<details id="parties">'), 'Folded “Taraflar” section in the index');
    assert.ok(!/90000\d{4}/.test(ptIndex));
    const detailsFile = path.join(path.dirname(partiesFile), 'dosya_ayrinti_bilgileri.txt');
    assert.ok(fs.existsSync(detailsFile), 'dosya_ayrinti_bilgileri.txt next to taraflar.txt');
    const detailsText = fs.readFileSync(detailsFile, 'utf8');
    assert.ok(/\r\nDosya Türü\s+: Örnek Yargılama\r\nYD Talebi\s+: Yok\r\nDava Konusu\s+: 1234\r\n/.test(detailsText), detailsText);
    assert.ok(/\r\nKarar No\s+: 2023\/9876\r\n/.test(detailsText) && /\r\nDosya Durumu\s+: İNCELEMEDE\r\n$/.test(detailsText), detailsText);
    assert.ok(ptIndex.includes('<summary>Dosya Ayrıntı Bilgileri</summary>') && ptIndex.includes('<dt>Adli Yardım Talebi</dt><dd>Var</dd>'), 'Details section in the index');
    assert.ok(ptIndex.indexOf('id="details"') < ptIndex.indexOf('id="parties"'));
    const ptFinish = await waitForCondition(async () => cdp.evalInSession(ptPopup, `(() => {
      const box = document.getElementById('finishSummary');
      return box && !box.hidden ? document.getElementById('finishList').textContent : null;
    })()`), 10000, 200, 'finish summary with parties');
    assert.ok(ptFinish.includes('taraflar.txt yazıldı (3.200 taraf)'), ptFinish);
    assert.ok(ptFinish.includes('dosya_ayrinti_bilgileri.txt yazıldı (9 alan)'), ptFinish);
    await cdp.send('Target.closeTarget', { targetId: ptPopupId });

    // Without access to the table's data the table is read page by page, 100 rows at a time.
    await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&parties=230&noApi=1` });
    await sleep(700);
    const pnTabId = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*noApi=1*' }).then(t => t[0]?.id)`);
    const pnPage = (await cdp.send('Target.attachToTarget', {
      targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('noApi=1')).targetId,
      flatten: true
    })).sessionId;
    const { targetId: pnSyncId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=${pnTabId}` });
    const { sessionId: pnSync } = await cdp.send('Target.attachToTarget', { targetId: pnSyncId, flatten: true });
    await sleep(600);
    await bringToFront(cdp, 'noApi=1');
    await cdp.evalInSession(pnSync, `document.getElementById('scanBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(pnSync, `document.getElementById('pickBtn').disabled === false`), 40000, 200, 'parties manifest ready');
    const pnRendered = await cdp.evalInSession(pnPage, `window.__partiesRendered`);
    assert.ok(pnRendered >= 230 && pnRendered <= 250, `Read page by page: ${pnRendered} rows drawn`);
    await cdp.evalInSession(pnSync, fakeFolder('2024-999 - Örnek 1. Asliye Hukuk Mahkemesi', []));
    await cdp.evalInSession(pnSync, `document.getElementById('pickBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(pnSync, `!document.getElementById('resultBlock').hidden`), 10000, 200, 'parties sync analysis');
    await cdp.evalInSession(pnSync, `document.getElementById('applyBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(pnSync, `!document.getElementById('startRow').hidden`), 15000, 200, 'parties sync applied');
    const pnApply = await cdp.evalInSession(pnSync, `document.getElementById('applyStatus').textContent`);
    assert.ok(pnApply.includes('taraflar.txt'), pnApply);
    const pnText = await cdp.evalInSession(pnSync, readOpfs('2024-999 - Örnek 1. Asliye Hukuk Mahkemesi', 'taraflar.txt'));
    assert.ok(pnText.includes('Taraf sayısı : 230 (Davacı 58, Dahili Davalı 58, Davalı 57, Asli Müdahil 57)'), pnText.slice(0, 600));
    assert.ok(!pnText.includes('UYARI'), 'Every party was read');
    await cdp.send('Target.closeTarget', { targetId: pnSyncId });
    console.log('   ok: Parties and case details are read and written to taraflar.txt, dosya_ayrinti_bilgileri.txt and dizin.html.');

    // =========================================================================
    // SCENARIO 15: keeping the session alive — the page is reloaded during the download, the case
    // is found again through the query it was opened from, and the download goes on
    // =========================================================================
    console.log('17. Testing Scenario 15: the page is reloaded during a download and the case is opened again...');
    const getTabState = (tabId) => cdp.evalInSession(swSession,
      `chrome.tabs.sendMessage(${tabId}, { type: 'GET_STATE' }).then(r => r?.state).catch(() => null)`);
    const openKeepAliveCase = async (tag, extra, danistay) => {
      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&ka=${tag}&${extra}` });
      await sleep(900);
      const tabId = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*ka=${tag}*' }).then(t => t[0]?.id)`);
      assert.ok(typeof tabId === 'number', `tab ${tag}`);
      const page = (await cdp.send('Target.attachToTarget', {
        targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes(`ka=${tag}`)).targetId,
        flatten: true
      })).sessionId;
      const inPage = (expr) => cdp.evalInSession(page, expr);
      // The user opens the case: menu › query › (second page of the list) › Dosya Görüntüle.
      await waitForCondition(() => inPage(`Boolean(document.getElementById('a_15360'))`), 10000, 100, 'portal menu');
      await inPage(`document.getElementById('a_15360').click(); true`);
      await inPage(`document.getElementById('${danistay ? 'a_28934' : 'a_12573'}').click(); true`);
      if (danistay) {
        await waitForCondition(() => inPage(`Boolean(document.getElementById('danistayDairesi'))`), 10000, 100, 'Danıştay query page');
        await inPage(`(() => { const s = document.getElementById('danistayDairesi'); s.value = '230'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
        await inPage(`document.getElementById('btnQueryDocDanistay').click(); true`);
      } else {
        await waitForCondition(() => inPage(`Boolean(document.getElementById('yargiTuru'))`), 10000, 100, 'query page');
        await inPage(`(() => { const s = document.getElementById('yargiTuru'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
        await waitForCondition(() => inPage(`document.getElementById('mahkeme').options.length > 1`), 10000, 100, 'court list');
        await inPage(`document.getElementById('btnQueryDoc').click(); true`);
        await waitForCondition(() => inPage(`document.querySelectorAll('#dosya_listesi_result button').length > 0`), 10000, 100, 'result list');
        await inPage(`document.querySelector('#dosya_listesi_table_next a').click(); true`);
      }
      const esas = danistay ? '2022/9999' : '2024/999';
      await waitForCondition(() => inPage(`Array.from(document.querySelectorAll('#dosya_listesi_result tr')).some((tr) => tr.textContent.includes('${esas}'))`), 10000, 100, 'case row');
      await inPage(`Array.from(document.querySelectorAll('#dosya_listesi_result tr')).find((tr) => tr.textContent.includes('${esas}')).querySelector('button').click(); true`);
      await waitForCondition(async () => {
        const st = await getTabState(tabId);
        return st && st.caseInfo && st.caseInfo.caseNo === esas ? st : null;
      }, 15000, 200, 'case recognised');
      return { tabId, inPage };
    };
    const runKeepAlive = async (tabId, settings) => {
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tabId}, { type: 'START_BATCH', settings: ${JSON.stringify(settings)} })`);
    };
    const sessionRecords = () => cdp.evalInSession(swSession, `chrome.storage.session.get(null).then((all) => Object.keys(all).filter((k) => k.startsWith('katip_yenile_surdur_')))`);

    // a) Chrome's download folder; after the reload the home page opens with an announcement window.
    const filesBeforeKa = new Set(listFilesRecursive(downloadsDir));
    const kaA = await openKeepAliveCase('a', 'reloadTo=home&popupOn=home&refreshMs=9000', false);
    await runKeepAlive(kaA.tabId, { pageRefresh: true, skipCompleted: true });
    // While the page is reloaded, the record holds no case title and no planned path.
    const kaRecord = await waitForCondition(async () => {
      const all = await cdp.evalInSession(swSession, `chrome.storage.session.get(null)`);
      const key = Object.keys(all || {}).find((k) => k.startsWith('katip_yenile_surdur_'));
      return key ? all[key] : null;
    }, 30000, 50, 'record kept for the reload');
    const kaRecordText = JSON.stringify(kaRecord);
    assert.ok(!kaRecordText.includes('Örnek 1. Asliye Hukuk Mahkemesi 2024/999'), 'The tree root folder (case) is not kept');
    assert.ok(!kaRecordText.includes('2024/999 - Örnek'), 'The case title is not kept');
    assert.ok(!kaRecordText.includes('UYAP_Evraklar/'), 'Planned paths are not kept');
    assert.equal(kaRecord.query.button, 'btnQueryDoc');
    assert.deepEqual({ yargi: kaRecord.query.fields.yargiTuru, mahkeme: kaRecord.query.fields.mahkeme }, { yargi: '1', mahkeme: '' });
    const kaDone = await waitForCondition(async () => {
      const st = await getTabState(kaA.tabId);
      return st && (st.runStatus === 'COMPLETED' || st.runStatus === 'ERROR' || st.runStatus === 'COMPLETED_WITH_ERRORS' || st.runStatus === 'PAUSED') ? st : null;
    }, 120000, 300, 'keep-alive run a');
    assert.equal(kaDone.runStatus, 'COMPLETED', JSON.stringify({ err: kaDone.lastError, banner: kaDone.warningBanner, logs: kaDone.recentLogs.slice(0, 12) }, null, 1));
    assert.ok(kaDone.sessionRefresh.count >= 1, 'The page was reloaded at least once');
    assert.ok((await kaA.inPage(`window.__mockLoads`)) >= 2, 'The mock page was loaded again');
    assert.equal(await kaA.inPage(`Boolean(window.__mockDontShowAgain)`), false, '“Tekrar Gösterme” is never pressed');
    assert.equal(kaDone.progress.completed, 9, JSON.stringify(kaDone.progress));
    assert.equal(kaDone.progress.failed, 0);
    assert.deepEqual(
      { main: kaDone.finishSummary.main.downloaded, att: kaDone.finishSummary.attachments.downloaded },
      { main: 6, att: 3 }, JSON.stringify(kaDone.finishSummary)
    );
    assert.ok(kaDone.recentLogs.some((l) => l.text.includes('Dava dosyası yeniden açıldı')), JSON.stringify(kaDone.recentLogs.slice(0, 10)));
    // The details tab of this case holds no label/value table: nothing is written, nothing is reported.
    assert.equal(kaDone.finishSummary.outputs.details.status, 'absent');
    const kaFiles = listFilesRecursive(downloadsDir).filter((f) => !filesBeforeKa.has(f) && !isBeingWritten(f));
    const kaDocs = kaFiles.filter((f) => !isCaseOutput(path.basename(f)));
    assert.equal(kaDocs.length, 9, `Each document exactly once:\n${kaFiles.map((f) => path.relative(downloadsDir, f)).join('\n')}`);
    assert.ok(kaFiles.every((f) => !/^evrak_/.test(path.basename(f))), 'No document outside the case folder');
    assert.deepEqual(await sessionRecords(), [], 'The kept record is cleared once the download goes on');

    // b) Danıştay case, two documents at a time; after the reload the query page opens and the
    //    announcement window appears there.
    const kaB = await openKeepAliveCase('b', 'danistay=1&reloadTo=query&popupOn=query&refreshMs=9000', true);
    const stB = await getTabState(kaB.tabId);
    assert.deepEqual({ no: stB.caseInfo.caseNo, court: stB.caseInfo.courtName }, { no: '2022/9999', court: 'Danıştay 19. Daire Başkanlığı' });
    await runKeepAlive(kaB.tabId, { pageRefresh: true, skipCompleted: true, maxConcurrency: 2 });
    const kbDone = await waitForCondition(async () => {
      const st = await getTabState(kaB.tabId);
      return st && (st.runStatus === 'COMPLETED' || st.runStatus === 'ERROR' || st.runStatus === 'COMPLETED_WITH_ERRORS' || st.runStatus === 'PAUSED') ? st : null;
    }, 120000, 300, 'keep-alive run b');
    assert.equal(kbDone.runStatus, 'COMPLETED', JSON.stringify({ err: kbDone.lastError, banner: kbDone.warningBanner, logs: kbDone.recentLogs.slice(0, 12) }, null, 1));
    assert.ok(kbDone.sessionRefresh.count >= 1);
    assert.equal(kbDone.progress.completed + kbDone.progress.skipped, 9, JSON.stringify(kbDone.progress));
    assert.equal(kbDone.progress.failed, 0);
    assert.ok(kbDone.recentLogs.some((l) => l.text.includes('Dava dosyası yeniden açıldı')));
    const kbIndex = listFilesRecursive(downloadsDir, { generated: true }).filter((f) => f.includes('2022-9999 - Danıştay 19. Daire Başkanlığı') && path.basename(f) === 'dizin.html');
    assert.equal(kbIndex.length, 1, 'Danıştay case folder “2022-9999 - Danıştay 19. Daire Başkanlığı”');
    // The details are read again on the reloaded page (they are not kept over the reload).
    assert.deepEqual(kbDone.finishSummary.outputs.details, { status: 'read', fields: 9, message: '' });
    assert.ok(fs.existsSync(path.join(path.dirname(kbIndex[0]), 'dosya_ayrinti_bilgileri.txt')), 'dosya_ayrinti_bilgileri.txt in the Danıştay case folder');

    // c) After the reload the case is not in the list: the download pauses and asks the user to
    //    open the case; “Devam et” goes on from there.
    const kaC = await openKeepAliveCase('c', 'reloadTo=home&listMissing=1&refreshMs=9000', false);
    await runKeepAlive(kaC.tabId, { pageRefresh: true, skipCompleted: false, maxConcurrency: 1 });
    const kcPaused = await waitForCondition(async () => {
      const st = await getTabState(kaC.tabId);
      return st && (st.runStatus === 'PAUSED' || st.runStatus === 'COMPLETED' || st.runStatus === 'ERROR') ? st : null;
    }, 90000, 300, 'paused after the case was not found');
    assert.equal(kcPaused.runStatus, 'PAUSED', JSON.stringify({ st: kcPaused.runStatus, logs: kcPaused.recentLogs.slice(0, 8) }));
    assert.equal(kcPaused.pauseReason, 'REFRESH_FAILED');
    assert.ok(kcPaused.warningBanner.includes('sorgu sonucunda bulunamadı') && kcPaused.warningBanner.includes('“Devam et”'), kcPaused.warningBanner);
    // (No second reload: the mock would hide the case again after it. On a slow computer its time could come here.)
    await kaC.inPage(`document.documentElement.setAttribute('data-katip-test-yenileme-ms', '600000'); window.__mockShowCase(); true`);
    await sleep(600);
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kaC.tabId}, { type: 'RESUME_BATCH' })`);
    const kcDone = await waitForCondition(async () => {
      const st = await getTabState(kaC.tabId);
      return st && (st.runStatus === 'COMPLETED' || st.runStatus === 'ERROR' || st.runStatus === 'COMPLETED_WITH_ERRORS') ? st : null;
    }, 90000, 300, 'resumed after opening the case by hand')
      .catch(async (err) => { const st = await getTabState(kaC.tabId); throw new Error(`${err.message} ${JSON.stringify(st && { status: st.runStatus, why: st.pauseReason, progress: st.progress, action: st.currentActionText, logs: st.recentLogs.slice(0, 25).map((l) => `${new Date(l.ts).toISOString().slice(14, 19)} ${l.text}`) }, null, 1)}`); });
    assert.equal(kcDone.runStatus, 'COMPLETED', JSON.stringify({ err: kcDone.lastError, logs: kcDone.recentLogs.slice(0, 10) }));
    assert.equal(kcDone.progress.completed + kcDone.progress.skipped, 9, JSON.stringify(kcDone.progress));
    assert.deepEqual(await sessionRecords(), []);
    console.log(`   ok: Reloaded ${kaDone.sessionRefresh.count}/${kbDone.sessionRefresh.count}/${kcDone.sessionRefresh.count} time(s); case found again (home page, query page, announcement windows, paged list, Danıştay); pause and resume when it cannot be found.`);

    // e) With the page refresh setting off the page is never reloaded, however long the download.
    const kaE = await openKeepAliveCase('e', 'refreshMs=2500', false);
    await runKeepAlive(kaE.tabId, { pageRefresh: false, skipCompleted: false, maxConcurrency: 1, delayMs: 1200 });
    const keDone = await waitForCondition(async () => {
      const st = await getTabState(kaE.tabId);
      return st && (st.runStatus === 'COMPLETED' || st.runStatus === 'ERROR' || st.runStatus === 'COMPLETED_WITH_ERRORS' || st.runStatus === 'PAUSED') ? st : null;
    }, 120000, 300, 'run e without page refresh');
    assert.equal(keDone.runStatus, 'COMPLETED', JSON.stringify({ err: keDone.lastError, logs: keDone.recentLogs.slice(0, 8) }));
    assert.equal(keDone.sessionRefresh.count, 0, 'Not reloaded with the setting off');
    assert.equal(await kaE.inPage(`window.__mockLoads`), 1, 'The page was loaded once');
    assert.ok(!keDone.recentLogs.some((l) => /Sayfa yenileme ayarı gereği/.test(l.text)), 'No reload in the log');
    assert.deepEqual(await sessionRecords(), []);
    // The run stored its settings (off); the later scenarios run with it on again.
    await cdp.evalInSession(swSession, `(async () => { const k = 'uyap_dl_settings_v1'; const s = (await chrome.storage.local.get(k))[k] || {}; await chrome.storage.local.set({ [k]: { ...s, pageRefresh: true } }); return true; })()`);
    console.log('   ok: With the page refresh setting off the page was not reloaded during a longer download.');


    // =========================================================================
    // SCENARIO 16: selective download (selection page) and new documents since the last download
    // (toolbar badge, "Yalnızca yenileri indir", marks in the index); the selection survives a reload
    // =========================================================================
    console.log('18. Testing Scenario 16: selective download and new documents since the last download...');
    const badgeOf = (tabId) => cdp.evalInSession(swSession, `chrome.action.getBadgeText({ tabId: ${tabId} })`);
    const openSelCase = async (tag, extra = '') => {
      await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&sel=${tag}${extra}` });
      await sleep(900);
      const tabId = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*sel=${tag}*' }).then(t => t[0]?.id)`);
      assert.ok(typeof tabId === 'number', `selection tab ${tag}`);
      const page = (await cdp.send('Target.attachToTarget', {
        targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes(`sel=${tag}`)).targetId,
        flatten: true
      })).sessionId;
      return { tabId, inPage: (expr) => cdp.evalInSession(page, expr) };
    };
    const waitRun = (tabId, label) => waitForCondition(async () => {
      const st = await getTabState(tabId);
      return st && (st.runStatus === 'COMPLETED' || st.runStatus === 'ERROR' || st.runStatus === 'COMPLETED_WITH_ERRORS' || st.runStatus === 'PAUSED') ? st : null;
    }, 90000, 250, label);

    // Earlier scenarios saved this case into the download folder: it starts from an empty case folder.
    const clearCaseFolders = (dir) => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const full = path.join(dir, ent.name);
        if (ent.name.startsWith('2024-999 - Örnek 1. Asliye Hukuk Mahkemesi')) fs.rmSync(full, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        else clearCaseFolders(full);
      }
    };
    clearCaseFolders(downloadsDir);
    // Chrome's download list still names the deleted files (the index finds files through it).
    await cdp.evalInSession(swSession, `chrome.downloads.erase({}).then(() => true)`);

    // a) The selection page: filters, check boxes, only the chosen documents are downloaded.
    const selA = await openSelCase('a');
    await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession,
        `chrome.tabs.sendMessage(${selA.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
      return st && st.scanSummary && st.scanSummary.uniqueCount === 6 ? st : null;
    }, 30000, 300, 'selection case ready');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${selA.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
    await sleep(300);
    const filesBeforeSel = new Set(listFilesRecursive(downloadsDir, { generated: true }));
    const { targetId: selPageId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/select/select.html?tabId=${selA.tabId}` });
    const { sessionId: selPage } = await cdp.send('Target.attachToTarget', { targetId: selPageId, flatten: true });
    await bringToFront(cdp, 'sel=a');
    await waitForCondition(async () => cdp.evalInSession(selPage, `document.getElementById('pickerBlock')?.hidden === false`), 30000, 200, 'selection list');
    const selUi = await cdp.evalInSession(selPage, `({
      summary: document.getElementById('listSummary').textContent,
      newHidden: document.getElementById('newSummary').hidden,
      onlyNewHidden: document.getElementById('onlyNewRow').hidden,
      types: Array.from(document.querySelectorAll('#typesList input')).map((b) => b.dataset.type),
      groups: Array.from(document.querySelectorAll('.group-name')).map((g) => g.textContent),
      rows: document.querySelectorAll('.doc').length
    })`);
    assert.equal(selUi.summary, '3 ana evrak, 3 ek (1 sayfa).', JSON.stringify(selUi));
    assert.equal(selUi.rows, 6);
    assert.ok(selUi.newHidden && selUi.onlyNewHidden, 'Nothing is new without a record or a history');
    assert.deepEqual(selUi.types, ['Ara Karar', 'Dava Dilekçesi', 'Genel Müzekkere'], JSON.stringify(selUi));
    assert.ok(selUi.groups.includes('Diğer Evraklar'), JSON.stringify(selUi.groups));
    // Only "Genel Müzekkere": one main document shown; select it (with its attachments), then leave Ek 3 out.
    await cdp.evalInSession(selPage, `(() => {
      document.getElementById('typesNone').click();
      const box = Array.from(document.querySelectorAll('#typesList input')).find((b) => b.dataset.type === 'Genel Müzekkere');
      box.checked = true; box.dispatchEvent(new Event('change'));
      document.getElementById('selectShown').click();
      return true;
    })()`);
    const selShown = await cdp.evalInSession(selPage, `({ shown: document.getElementById('shownText').textContent, sel: document.getElementById('selectedText').textContent })`);
    assert.equal(selShown.shown, '1 / 3 ana evrak gösteriliyor', JSON.stringify(selShown));
    assert.equal(selShown.sel, '4 evrak seçildi (1 ana evrak, 3 ek)', JSON.stringify(selShown));
    const partial = await cdp.evalInSession(selPage, `(() => {
      const ek3 = Array.from(document.querySelectorAll('.doc.att')).find((l) => l.textContent.includes('Ek 3')).querySelector('input');
      ek3.click();
      const main = Array.from(document.querySelectorAll('.doc.main')).find((l) => l.textContent.includes('Genel Müzekkere')).querySelector('input');
      return { sel: document.getElementById('selectedText').textContent, mainChecked: main.checked, mainPartial: main.indeterminate };
    })()`);
    assert.deepEqual(partial, { sel: '3 evrak seçildi (1 ana evrak, 2 ek)', mainChecked: true, mainPartial: true }, JSON.stringify(partial));
    await cdp.evalInSession(selPage, `document.getElementById('startBtn').click()`);
    const selDone = await waitRun(selA.tabId, 'selective run');
    assert.equal(selDone.runStatus, 'COMPLETED', JSON.stringify({ err: selDone.lastError, logs: selDone.recentLogs.slice(0, 8) }));
    assert.deepEqual({ c: selDone.progress.completed, s: selDone.progress.skipped, t: selDone.progress.total }, { c: 3, s: 0, t: 3 }, JSON.stringify(selDone.progress));
    assert.deepEqual(selDone.finishSummary.selection, { mode: 'selection', chosen: 3, total: 6, newCount: 0 });
    assert.ok(selDone.recentLogs.some((l) => l.text.includes('Seçilen 3 evrak indirilecek; seçilmeyen 3 evrak indirilmeyecek.')));
    const selFiles = listFilesRecursive(downloadsDir, { generated: true }).filter((f) => !filesBeforeSel.has(f) && !isBeingWritten(f));
    const selDocs = selFiles.filter((f) => !isCaseOutput(path.basename(f)));
    assert.equal(selDocs.length, 3, selFiles.map((f) => path.relative(downloadsDir, f)).join('\n'));
    assert.ok(selDocs.every((f) => f.includes('genelmuzekkere') || f.includes('Genel Müzekkere')), selDocs.join('\n'));
    assert.ok(!selDocs.some((f) => path.basename(f).includes('ek-003')), 'Ek 3 was left out');
    // Where Chrome saved the index of this run (its download id is in the finish summary).
    const indexPathOf = (st) => cdp.evalInSession(swSession, `chrome.downloads.search({ id: ${st.finishSummary.outputs.indexDownloadId} }).then((d) => d[0] && d[0].filename)`);
    const selIndexFile = await indexPathOf(selDone);
    assert.ok(selIndexFile, 'dizin.html written');
    const selIndex = fs.readFileSync(selIndexFile, 'utf8');
    assert.equal((selIndex.match(/data-status="notSelected"/g) || []).length, 6, 'Three rows “Seçilmedi” (row and status span)');
    assert.ok(selIndex.includes('Seçilmediği için indirilmeyen: <b>3</b>'));
    assert.ok(!selIndex.includes('id="newOnly"'), 'No new documents: no filter for them');
    await cdp.send('Target.closeTarget', { targetId: selPageId });

    // b) The case gets a new document: the badge shows it when the case opens (no extension window),
    //    the extension window offers "Yalnızca yenileri indir", the index marks the new ones.
    const selB = await openSelCase('b', '&newDoc=1');
    const badgeB = await waitForCondition(async () => {
      const t = await badgeOf(selB.tabId);
      return t ? t : null;
    }, 15000, 250, 'new documents badge');
    assert.equal(badgeB, '+2', 'New main document and its attachment');
    const { targetId: nbPopupId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${selB.tabId}` });
    const { sessionId: nbPopup } = await cdp.send('Target.attachToTarget', { targetId: nbPopupId, flatten: true });
    const nbUi = await waitForCondition(async () => cdp.evalInSession(nbPopup, `(() => {
      const b = document.getElementById('onlyNewBtn');
      return b && !b.hidden ? { row: document.getElementById('newDocsText').textContent, btn: b.textContent, select: !document.getElementById('selectBtn').hidden } : null;
    })()`), 15000, 200, 'only-new button');
    assert.ok(/Son indirmeden \(\d\d\.\d\d\.\d{4} \d\d:\d\d\) bu yana 2 yeni evrak var\./.test(nbUi.row), JSON.stringify(nbUi));
    assert.equal(nbUi.btn, 'Yalnızca yenileri indir (2)');
    assert.ok(nbUi.select, '“Seçerek indir…” is offered');
    const filesBeforeNew = new Set(listFilesRecursive(downloadsDir, { generated: true }));
    await bringToFront(cdp, 'sel=b');
    await cdp.evalInSession(nbPopup, `document.getElementById('onlyNewBtn').click()`);
    const newDone = await waitRun(selB.tabId, 'only-new run');
    assert.equal(newDone.runStatus, 'COMPLETED', JSON.stringify({ err: newDone.lastError, logs: newDone.recentLogs.slice(0, 8) }));
    assert.equal(newDone.progress.completed, 2, JSON.stringify(newDone.progress));
    assert.deepEqual(newDone.finishSummary.selection, { mode: 'new', chosen: 2, total: 8, newCount: 2 });
    assert.deepEqual(newDone.newInfo && { b: newDone.newInfo.baseline, n: newDone.newInfo.count }, { b: 'known', n: 0 }, 'The list is known now');
    assert.equal(await badgeOf(selB.tabId), '', 'Badge cleared after the download');
    const newFiles = listFilesRecursive(downloadsDir, { generated: true }).filter((f) => !filesBeforeNew.has(f) && !isBeingWritten(f));
    const newDocsOnDisk = newFiles.filter((f) => !isCaseOutput(path.basename(f)));
    assert.equal(newDocsOnDisk.length, 2, newFiles.map((f) => path.relative(downloadsDir, f)).join('\n'));
    assert.ok(newDocsOnDisk.every((f) => f.includes(mockGlobalNo('MOCK_DOC_NEW_1')) || f.includes(mockGlobalNo('MOCK_ATT_NEW_1_1'))), newDocsOnDisk.join('\n'));
    const nbIndexFile = await indexPathOf(newDone);
    assert.equal(nbIndexFile, selIndexFile, 'The same case folder');
    const nbIndex = fs.readFileSync(nbIndexFile, 'utf8');
    assert.equal((nbIndex.match(/<span class="new"/g) || []).length, 2, 'Two rows marked “Yeni”');
    assert.ok(nbIndex.includes('id="newOnly"') && nbIndex.includes('Son indirmeden bu yana yeni: <b>2</b>'));
    const nbCsv = fs.readFileSync(path.join(path.dirname(nbIndexFile), 'dizin.csv'), 'utf8');
    assert.ok(nbCsv.split('\r\n')[0].endsWith(';Durum;Yeni evrak;Not'));
    assert.equal(nbCsv.split('\r\n').filter((l) => l.endsWith(';Evet;')).length, 2, nbCsv);
    const nbFinish = await waitForCondition(async () => cdp.evalInSession(nbPopup, `(() => {
      const box = document.getElementById('finishSummary');
      return box && !box.hidden ? document.getElementById('finishList').textContent : null;
    })()`), 10000, 200, 'finish summary of the only-new run');
    assert.ok(nbFinish.includes('Yalnızca yeni evraklar (2)'), nbFinish);
    await cdp.send('Target.closeTarget', { targetId: nbPopupId });

    // c) A document appears while the case is open: the badge follows without the extension window.
    //    The known record is set to the list as it is now (6 documents), then the case gets two more.
    const listA = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${selA.tabId}, { type: 'BUILD_SELECTION_LIST' }).then(r => r?.state)`);
    assert.equal(listA.docs.length, 6);
    await cdp.evalInSession(swSession, `saveKnownDocs(${JSON.stringify(listA.caseHash)}, ${JSON.stringify(listA.docs.map((d) => d.h))})`);
    await selA.inPage(`window.__mockAddNewDoc()`);
    const badgeC = await waitForCondition(async () => (await badgeOf(selA.tabId)) || null, 15000, 250, 'badge after the list changed');
    assert.equal(badgeC, '+2');
    // The known record holds identities only (no titles, no evrak ids).
    const knownText = JSON.stringify(await cdp.evalInSession(swSession, `knownDocs.raw().then((e) => knownDocs.openAll(e))`));
    assert.ok(knownText.length > 100, 'the record is read');
    assert.equal(await cdp.evalInSession(swSession, `Promise.all([chrome.storage.local.get(null), knownDocs.raw()]).then(([s, e]) => !s.katip_bilinen_evraklar_v1 && e.length > 1 && [s.uyap_dl_completed_hashes_v1, ...e.map((x) => x.value)].every((v) => v.enc === 1) && !/[0-9a-f]{64}/.test(JSON.stringify([s.uyap_dl_completed_hashes_v1, e])))`), true, 'sealed on disk, a record per case');
    assert.ok(!knownText.includes('MOCK_') && !knownText.includes('2024/999') && !knownText.includes('Müzekkere'), 'Only identities are kept');

    // d) A selective run over a page reload keeps its selection.
    const kaD = await openKeepAliveCase('d', 'reloadTo=home&refreshMs=9000', false);
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kaD.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
    await sleep(300);
    const listD = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kaD.tabId}, { type: 'BUILD_SELECTION_LIST' }).then(r => r?.state)`);
    assert.equal(listD.docs.length, 9, JSON.stringify(listD.docs.map((d) => d.label)));
    const pickD = listD.docs.filter((d) => !d.isAttachment).slice(0, 5).map((d) => d.h);
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kaD.tabId}, { type: 'START_BATCH', settings: { pageRefresh: true, skipCompleted: false, maxConcurrency: 1, delayMs: 2500 }, selection: ${JSON.stringify(pickD)} })`);
    const kdRecord = await waitForCondition(async () => {
      const all = await cdp.evalInSession(swSession, `chrome.storage.session.get(null)`);
      const key = Object.keys(all || {}).find((k) => k.startsWith('katip_yenile_surdur_'));
      return key ? all[key] : null;
    }, 60000, 50, 'record of the selective run');
    assert.equal(kdRecord.runMode, 'selection');
    assert.deepEqual([...kdRecord.selection].sort(), [...pickD].sort());
    const kdDone = await waitRun(kaD.tabId, 'selective run over a reload');
    assert.equal(kdDone.runStatus, 'COMPLETED', JSON.stringify({ err: kdDone.lastError, logs: kdDone.recentLogs.slice(0, 10) }));
    assert.ok(kdDone.sessionRefresh.count >= 1, 'Reloaded at least once');
    assert.equal(kdDone.progress.completed, 5, JSON.stringify(kdDone.progress));
    assert.deepEqual(kdDone.finishSummary.selection, { mode: 'selection', chosen: 5, total: 9, newCount: 0 });

    // e) Chosen folder: a stop during the pause after a document was written keeps it recorded
    //    (history, counters), so a later "only new" run neither counts it as new nor as "already there".
    const { targetId: stPgId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
    const { sessionId: stPg } = await cdp.send('Target.attachToTarget', { targetId: stPgId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(stPg, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
    await cdp.evalInSession(stPg, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry('DurdurYeri', { recursive: true }).catch(() => {});
      const handle = await opfs.getDirectoryHandle('DurdurYeri', { create: true });
      await UyapDownloader.folderStore.saveFolderRecord('root', { handle });
      return true;
    })()`);
    // Listed while files are being written: a file swapped in at that moment may vanish from the listing.
    const countDocsIn = async () => {
      for (let i = 0; i < 5; i += 1) {
        try {
          return (await cdp.evalInSession(stPg, opfsList('DurdurYeri'))).filter((f) => !isCaseOutput(path.basename(f.path))).length;
        } catch {
          await sleep(50);
        }
      }
      return (await cdp.evalInSession(stPg, opfsList('DurdurYeri'))).filter((f) => !isCaseOutput(path.basename(f.path))).length;
    };
    const selE = await openSelCase('e');
    await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession,
        `chrome.tabs.sendMessage(${selE.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
      return st && st.scanSummary && st.scanSummary.uniqueCount === 6 ? st : null;
    }, 30000, 300, 'case e ready');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${selE.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
    await sleep(300);
    await bringToFront(cdp, 'sel=e');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${selE.tabId}, { type: 'START_BATCH', settings: { maxConcurrency: 1, delayMs: 4000, skipCompleted: true } })`);
    // The second document is on disk while its pause runs: stop then.
    await waitForCondition(async () => ((await countDocsIn()) >= 2 ? true : null), 60000, 50, 'second document written');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${selE.tabId}, { type: 'STOP_BATCH' })`);
    const stoppedE = await waitForCondition(async () => {
      const st = await getTabState(selE.tabId);
      return st && st.runStatus === 'STOPPED' ? st : null;
    }, 30000, 200, 'stopped run');
    const onDiskE = await countDocsIn();
    assert.equal(stoppedE.runStatus, 'STOPPED');
    assert.equal(stoppedE.progress.completed, onDiskE, `Every written document is counted (${onDiskE} on disk)`);
    const selE2 = await openSelCase('e2');
    const badgeE = await waitForCondition(async () => (await badgeOf(selE2.tabId)) || null, 15000, 250, 'badge after the stop');
    assert.equal(badgeE, `+${6 - onDiskE}`);
    await bringToFront(cdp, 'sel=e2');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${selE2.tabId}, { type: 'START_BATCH', onlyNew: true })`);
    const doneE = await waitRun(selE2.tabId, 'only new after the stop');
    assert.equal(doneE.runStatus, 'COMPLETED', JSON.stringify(doneE.recentLogs.slice(0, 8)));
    assert.deepEqual({ c: doneE.progress.completed, s: doneE.progress.skipped }, { c: 6 - onDiskE, s: 0 }, JSON.stringify(doneE.progress));
    assert.ok(doneE.recentLogs.some((l) => l.text.includes(`(${6 - onDiskE} indirildi, 0 klasörde zaten vardı)`)), JSON.stringify(doneE.recentLogs.slice(0, 4)));
    const idxE = await cdp.evalInSession(stPg, `(async () => {
      let found = '';
      const walk = async (dir) => { for await (const [n, h] of dir.entries()) { if (h.kind === 'directory') await walk(h); else if (n === 'dizin.html') found = await (await h.getFile()).text(); } };
      await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('DurdurYeri'));
      return found;
    })()`);
    assert.equal((idxE.match(/<span class="new"/g) || []).length, 6 - onDiskE, 'Only the documents of the second run are new');
    await cdp.evalInSession(stPg, `UyapDownloader.folderStore.clearFolderRecord ? UyapDownloader.folderStore.clearFolderRecord('root').then(() => true) : true`);
    await cdp.send('Target.closeTarget', { targetId: stPgId });
    console.log('   ok: Selected documents only; new documents are shown on the badge, downloaded with one click and marked in the index; the selection survives a reload; a stop keeps a written document recorded.');

    console.log('19. Testing Scenario 17: the case folder is saved as one ZIP (chosen folder, stop, folder sync, Chrome folder)...');
    // Reads a ZIP handed over as base64: names, methods, CRC of every entry (central directory).
    const { crc32Update: zipCrc } = createRequire(import.meta.url)('../src/shared/zip-writer.js');
    const readZipB64 = async (b64) => {
      const zlib = await import('node:zlib');
      const buf = Buffer.from(b64, 'base64');
      let e = buf.length - 22;
      while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e -= 1;
      assert.ok(e >= 0, 'ZIP end record');
      const count = buf.readUInt16LE(e + 10);
      let p = buf.readUInt32LE(e + 16);
      const out = [];
      for (let i = 0; i < count; i += 1) {
        assert.equal(buf.readUInt32LE(p), 0x02014b50);
        const flags = buf.readUInt16LE(p + 8);
        const method = buf.readUInt16LE(p + 10);
        const crc = buf.readUInt32LE(p + 16);
        const csize = buf.readUInt32LE(p + 20);
        const nl = buf.readUInt16LE(p + 28);
        const xl = buf.readUInt16LE(p + 30);
        const cl = buf.readUInt16LE(p + 32);
        const off = buf.readUInt32LE(p + 42);
        const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
        const lnl = buf.readUInt16LE(off + 26);
        const lxl = buf.readUInt16LE(off + 28);
        assert.equal(buf.readUInt32LE(off + 14), crc, `local CRC of ${name}`);
        const raw = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
        const data = method === 0 ? raw : zlib.inflateRawSync(raw);
        assert.equal(zipCrc(0, data), crc, `CRC of ${name}`);
        out.push({ name, method, utf8: Boolean(flags & 0x0800), data });
        p += 46 + nl + xl + cl;
      }
      return out;
    };
    const opfsZipFiles = (dirName) => `(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(dirName)});
      const out = [];
      for await (const [n, h] of dir.entries()) if (h.kind === 'file' && n.endsWith('.zip')) out.push(n);
      return out.sort();
    })()`;
    const opfsB64 = (dirName, fileName) => `(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(dirName)});
      const bytes = new Uint8Array(await (await (await dir.getFileHandle(${JSON.stringify(fileName)})).getFile()).arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    })()`;
    const openZipPage = async (query) => {
      const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/zip/zip.html?${query}` });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(sessionId, `Boolean(globalThis.UyapDownloader && UyapDownloader.zipWriter)`), 10000, 150, 'ZIP page');
      return { targetId, inZip: (expr) => cdp.evalInSession(sessionId, expr) };
    };
    const zipStatus = (z) => z.inZip(`({ text: document.getElementById('statusText').textContent, tone: document.getElementById('statusText').dataset.tone || '' })`);
    const waitZipDone = (z, label) => waitForCondition(async () => {
      const st = await zipStatus(z);
      return st.tone || st.text.includes('durduruldu') ? st : null;
    }, 60000, 200, label);
    const ZIP_NAME = /-\d{14}\.zip$/;

    // a) Chosen folder: the ZIP is written next to the case folder; user files are in, system files out.
    const { targetId: zpId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
    const { sessionId: zp } = await cdp.send('Target.attachToTarget', { targetId: zpId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(zp, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
    assert.equal(await cdp.evalInSession(zp, `document.getElementById('zipBtn').hidden`), true, 'The sync page offers the ZIP once a folder is picked');
    await cdp.evalInSession(zp, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry('ZipYeri', { recursive: true }).catch(() => {});
      const handle = await opfs.getDirectoryHandle('ZipYeri', { create: true });
      await UyapDownloader.folderStore.saveFolderRecord('root', { handle });
      return true;
    })()`);
    // One document is a small genuine HTML (KEP İletisi notice): written as a document, never taken for the error page.
    const zipCase = await openSelCase('zip', '&smallHtml=MOCK_ATT_P1_2_1');
    await waitForCondition(async () => {
      const st = await cdp.evalInSession(swSession,
        `chrome.tabs.sendMessage(${zipCase.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
      return st && st.scanSummary && st.scanSummary.uniqueCount === 6 ? st : null;
    }, 30000, 300, 'ZIP case ready');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${zipCase.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
    await sleep(300);
    await bringToFront(cdp, 'sel=zip');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${zipCase.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
    const zipRun = await waitRun(zipCase.tabId, 'run before the ZIP');
    assert.equal(zipRun.runStatus, 'COMPLETED', JSON.stringify(zipRun.recentLogs.slice(0, 8)));
    const zinfo = zipRun.finishSummary.zip;
    assert.equal(zinfo.folderKey, 'root');
    assert.ok(zinfo.caseFolderName && zinfo.caseFolderName.startsWith('2024-999 - '), JSON.stringify(zinfo));
    // Before a download, the chosen folder's files are counted (not the history).
    const zipIdle = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${zipCase.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state)`);
    assert.deepEqual({ n: zipIdle.scanSummary.alreadyCompletedCount, src: zipIdle.scanSummary.completedSource }, { n: 6, src: 'folder' });
    const caseFiles = await waitForCondition(async () => {
      const l = await cdp.evalInSession(zp, opfsList('ZipYeri'));
      return l.some((f) => f.path.endsWith('/log.txt')) ? l : null;
    }, 10000, 200, 'log.txt before the ZIP');
    // A file of the user's own and a system file in the case folder.
    await cdp.evalInSession(zp, `(async () => {
      const c = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('ZipYeri')).getDirectoryHandle(${JSON.stringify(zinfo.caseFolderName)});
      for (const [n, t] of [['notlarım.txt', 'Duruşmaya hazırlık notları. '.repeat(200)], ['desktop.ini', '[.ShellClassInfo]']]) {
        const w = await (await c.getFileHandle(n, { create: true })).createWritable(); await w.write(t); await w.close();
      }
      return true;
    })()`);
    const zA = await openZipPage(`tabId=${zipCase.tabId}`);
    await waitForCondition(async () => zA.inZip(`document.getElementById('optionsCard').hidden === false`), 15000, 200, 'ZIP page ready');
    const zAui = await zA.inZip(`({
      caseName: document.getElementById('caseName').textContent,
      content: document.getElementById('contentText').textContent,
      excluded: document.getElementById('excludedText').textContent,
      target: document.getElementById('targetText').textContent,
      fast: document.querySelector('input[name="compression"][value="fast"]').checked
    })`);
    assert.equal(zAui.caseName, zinfo.caseFolderName);
    assert.ok(zAui.content.startsWith(`${caseFiles.length + 1} dosya`), JSON.stringify(zAui));
    assert.ok(zAui.excluded.includes('desktop.ini'), JSON.stringify(zAui));
    assert.ok(zAui.target.includes('“ZipYeri” klasöründe dava klasörünün yanına'), JSON.stringify(zAui));
    assert.equal(zAui.fast, true, 'The quick choice is preselected');
    await zA.inZip(`document.getElementById('startBtn').click()`);
    const zAdone = await waitZipDone(zA, 'ZIP in the chosen folder');
    assert.equal(zAdone.tone, 'ok', JSON.stringify(zAdone));
    const zipsA = await cdp.evalInSession(zp, opfsZipFiles('ZipYeri'));
    assert.equal(zipsA.length, 1, JSON.stringify(zipsA));
    assert.ok(zipsA[0].startsWith(`${zinfo.caseFolderName}-`) && ZIP_NAME.test(zipsA[0]), zipsA[0]);
    const entriesA = await readZipB64(await cdp.evalInSession(zp, opfsB64('ZipYeri', zipsA[0])));
    const namesA = entriesA.map((x) => x.name);
    assert.equal(namesA.length, caseFiles.length + 1, namesA.join('\n'));
    assert.ok(entriesA.every((x) => x.utf8 && x.name.startsWith(`${zinfo.caseFolderName}/`)), 'One top folder named after the case folder');
    for (const f of caseFiles) assert.ok(namesA.includes(`${f.path}`), `${f.path} in the ZIP`);
    assert.ok(namesA.includes(`${zinfo.caseFolderName}/notlarım.txt`) && !namesA.some((n) => n.endsWith('desktop.ini')));
    const byName = (n) => entriesA.find((x) => x.name.endsWith(n));
    assert.equal(byName('/dizin.html').method, 8, 'Text is compressed');
    assert.ok(entriesA.filter((x) => x.name.endsWith('.pdf')).every((x) => x.method === 0), 'PDFs are stored');
    const pdfA = entriesA.find((x) => x.name.endsWith('.pdf'));
    const pdfOnDisk = await cdp.evalInSession(zp, `(async () => {
      let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('ZipYeri');
      const parts = ${JSON.stringify(pdfA.name)}.split('/');
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
      const bytes = new Uint8Array(await (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    })()`);
    assert.ok(pdfA.data.equals(Buffer.from(pdfOnDisk, 'base64')), 'Same bytes as on disk');
    assert.equal(await cdp.evalInSession(zp, opfsList('ZipYeri')).then((l) => l.length), caseFiles.length + 3, 'The case folder is untouched; the ZIP is next to it');

    // b) Stopping: nothing is left behind.
    await cdp.evalInSession(zp, `(async () => {
      const c = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('ZipYeri')).getDirectoryHandle(${JSON.stringify(zinfo.caseFolderName)});
      const w = await (await c.getFileHandle('buyuk-kayit.bin', { create: true })).createWritable();
      const chunk = new Uint8Array(1 << 20);
      for (let i = 0; i < 128; i += 1) { for (let j = 0; j < chunk.length; j += 65536) crypto.getRandomValues(chunk.subarray(j, j + 65536)); await w.write(chunk); }
      await w.close();
      return true;
    })()`);
    const zB = await openZipPage(`tabId=${zipCase.tabId}`);
    await waitForCondition(async () => zB.inZip(`document.getElementById('optionsCard').hidden === false`), 15000, 200, 'ZIP page ready (stop)');
    await zB.inZip(`(() => { document.querySelector('input[name="compression"][value="all"]').click(); document.getElementById('startBtn').click(); return true; })()`);
    await waitForCondition(async () => zB.inZip(`document.getElementById('stopBtn').hidden === false && document.getElementById('progressText').textContent.includes('buyuk-kayit.bin')`), 30000, 20, 'ZIP running');
    await zB.inZip(`document.getElementById('stopBtn').click()`);
    const zBdone = await waitZipDone(zB, 'ZIP stopped');
    assert.ok(zBdone.text.includes('durduruldu; yarım dosya bırakılmadı'), JSON.stringify(zBdone));
    assert.deepEqual(await cdp.evalInSession(zp, opfsZipFiles('ZipYeri')), zipsA, 'The stopped ZIP left no file');
    await cdp.send('Target.closeTarget', { targetId: zB.targetId });
    await cdp.send('Target.closeTarget', { targetId: zA.targetId });

    // c) From the folder-sync page: the case folder handed over; the save dialog names the place.
    await cdp.evalInSession(zp, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      const c = await (await opfs.getDirectoryHandle('ZipYeri')).getDirectoryHandle(${JSON.stringify(zinfo.caseFolderName)});
      await c.removeEntry('buyuk-kayit.bin');
      await opfs.removeEntry('ZipKayit', { recursive: true }).catch(() => {});
      await opfs.getDirectoryHandle('ZipKayit', { create: true });
      await UyapDownloader.folderStore.saveFolderRecord('zip', { handle: c, caseFolderName: ${JSON.stringify(zinfo.caseFolderName)} });
      return true;
    })()`);
    const zC = await openZipPage('kaynak=esitleme');
    await waitForCondition(async () => zC.inZip(`document.getElementById('optionsCard').hidden === false`), 15000, 200, 'ZIP page ready (sync)');
    assert.ok((await zC.inZip(`document.getElementById('targetText').textContent`)).includes('kaydetme penceresi'));
    assert.equal(await cdp.evalInSession(zp, `UyapDownloader.folderStore.loadFolderRecord('zip')`), null, 'The handed-over folder is not kept');
    await zC.inZip(`(() => {
      window.showSaveFilePicker = async (o) => {
        window.__suggested = o.suggestedName;
        const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('ZipKayit');
        return d.getFileHandle(o.suggestedName, { create: true });
      };
      document.getElementById('startBtn').click();
      return true;
    })()`);
    const zCdone = await waitZipDone(zC, 'ZIP from the sync page');
    assert.equal(zCdone.tone, 'ok', JSON.stringify(zCdone));
    const zipsC = await cdp.evalInSession(zp, opfsZipFiles('ZipKayit'));
    assert.equal(zipsC.length, 1);
    assert.equal(zipsC[0], await zC.inZip('window.__suggested'));
    assert.equal((await readZipB64(await cdp.evalInSession(zp, opfsB64('ZipKayit', zipsC[0])))).length, caseFiles.length + 1);
    await cdp.send('Target.closeTarget', { targetId: zC.targetId });

    // d) Chrome's download folder: the case folder is picked on the page, the save dialog names the place.
    const chromeRun = await getTabState(selA.tabId);
    assert.equal(chromeRun.finishSummary.zip.folderKey, '', 'Chrome download folder run');
    const pickName = chromeRun.finishSummary.zip.caseFolderName;
    const zD = await openZipPage(`tabId=${selA.tabId}`);
    await waitForCondition(async () => zD.inZip(`document.getElementById('pickBtn').hidden === false`), 15000, 200, 'ZIP page asks for the folder');
    await zD.inZip(`(async () => {
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry('ZipSecim', { recursive: true }).catch(() => {});
      const parent = await opfs.getDirectoryHandle('ZipSecim', { create: true });
      const c = await parent.getDirectoryHandle(${JSON.stringify(pickName)}, { create: true });
      const sub = await c.getDirectoryHandle('Genel Müzekkere', { create: true });
      for (const [d, n, t] of [[c, 'dizin.html', '<html>dizin</html>'], [sub, 'anaevrak.pdf', '%PDF-1.4 x'], [c, 'evrak.pdf.crdownload', 'yarım']]) {
        const w = await (await d.getFileHandle(n, { create: true })).createWritable(); await w.write(t); await w.close();
      }
      // The folder that contains the case folder is picked: the case folder inside it is used.
      window.showDirectoryPicker = async () => parent;
      window.showSaveFilePicker = async (o) => (await opfs.getDirectoryHandle('ZipSecim')).getFileHandle(o.suggestedName, { create: true });
      document.getElementById('pickBtn').click();
      return true;
    })()`);
    await waitForCondition(async () => zD.inZip(`document.getElementById('optionsCard').hidden === false`), 15000, 200, 'picked folder listed');
    assert.ok((await zD.inZip(`document.getElementById('contentText').textContent`)).startsWith('2 dosya'));
    assert.equal(await zD.inZip(`document.getElementById('sourceWarn').hidden`), true);
    await zD.inZip(`document.getElementById('startBtn').click()`);
    const zDdone = await waitZipDone(zD, 'ZIP of a picked folder');
    assert.equal(zDdone.tone, 'ok', JSON.stringify(zDdone));
    const zipsD = await cdp.evalInSession(zp, opfsZipFiles('ZipSecim'));
    assert.equal(zipsD.length, 1);
    const entriesD = await readZipB64(await cdp.evalInSession(zp, opfsB64('ZipSecim', zipsD[0])));
    assert.deepEqual(entriesD.map((x) => x.name), [`${pickName}/dizin.html`, `${pickName}/Genel Müzekkere/anaevrak.pdf`]);
    await cdp.send('Target.closeTarget', { targetId: zD.targetId });
    await cdp.evalInSession(zp, `UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
    await cdp.send('Target.closeTarget', { targetId: zpId });
    console.log('   ok: The case folder is saved as one ZIP next to it (chosen folder) or where the save dialog says; a stopped ZIP leaves nothing.');

    console.log('20. Testing Scenario 18: the history against the files, another case, history reset...');
    const hc = await openSelCase('hist', '&smallHtml=MOCK_ATT_P1_2_1');
    const scanHist = async () => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${hc.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
    await waitForCondition(async () => {
      const st = await scanHist();
      return st && st.scanSummary && st.scanSummary.uniqueCount === 6 ? st : null;
    }, 30000, 300, 'history case ready');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${hc.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
    await sleep(300);
    await bringToFront(cdp, 'sel=hist');
    const runStartedAt = Date.now();
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${hc.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
    const hDone = await waitRun(hc.tabId, 'Chrome folder run');
    assert.equal(hDone.runStatus, 'COMPLETED', JSON.stringify(hDone.recentLogs.slice(0, 6)));
    assert.equal(hDone.progress.completed, 6, 'The small HTML document is downloaded, not taken for the error page');
    assert.ok(!hDone.recentLogs.some((l) => l.text.includes('Oturum sona erdi')), JSON.stringify(hDone.recentLogs.slice(0, 8)));
    let hs = await scanHist();
    assert.deepEqual({ n: hs.scanSummary.alreadyCompletedCount, src: hs.scanSummary.completedSource }, { n: 6, src: 'history' });

    // a) A document deleted from the computer is no longer counted as downloaded.
    const docFiles = await cdp.evalInSession(swSession, `chrome.downloads.search({ state: 'complete', limit: 0 }).then(items => items
      .filter(i => Date.parse(i.startTime) >= ${runStartedAt} && i.exists !== false && /\.(pdf|udf|html|tif)$/i.test(i.filename) && !/dizin\.html$/i.test(i.filename))
      .map(i => i.filename))`);
    assert.ok(docFiles.length >= 1, JSON.stringify(docFiles));
    fs.unlinkSync(docFiles[0]);
    // Chrome checks for deleted files when its list is searched and reports it some seconds later.
    hs = await waitForCondition(async () => {
      const st = await scanHist();
      return st && st.scanSummary.alreadyCompletedCount === 5 ? st : null;
    }, 20000, 1000, 'deleted document noticed').catch(() => null);
    hs = hs || await scanHist();
    const dbg = await cdp.evalInSession(swSession, `(async () => {
      const st = await chrome.storage.local.get(null);
      const idx = Object.entries(st).find(([k]) => /complet/i.test(k));
      const all = idx ? idx[1] : {};
      const ids = Object.values(all).flatMap(c => Object.values(c.items || {}));
      const found = await chrome.downloads.search({ filename: ${JSON.stringify(docFiles[0])} });
      return { key: idx && idx[0], ids, found: found.map(f => ({ id: f.id, exists: f.exists, state: f.state })) };
    })()`);
    assert.equal(hs.scanSummary.alreadyCompletedCount, 5, `The deleted document is to be downloaded again ${JSON.stringify(dbg)}`);

    // b) Another case opened in the same tab: nothing of the previous run stays on screen.
    await hc.inPage(`(() => { window.__savedTitle = document.getElementById('dosyaTitle').textContent; document.getElementById('dosyaTitle').textContent = '2024/1234 - Örnek 2. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası'; return true; })()`);
    hs = await scanHist();
    assert.deepEqual(
      { status: hs.runStatus, done: hs.progress.completed, total: hs.progress.total, summary: hs.finishSummary, cp: hs.sessionCheckpoint, n: hs.scanSummary.alreadyCompletedCount },
      { status: 'IDLE', done: 0, total: 0, summary: null, cp: null, n: 0 },
      'Another case starts clean'
    );
    await hc.inPage(`(() => { document.getElementById('dosyaTitle').textContent = window.__savedTitle; return true; })()`);
    hs = await scanHist();
    assert.equal(hs.scanSummary.alreadyCompletedCount, 5);

    // c) The history reset: the case is as if never downloaded.
    const hReset = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${hc.tabId}, { type: 'CLEAR_CASE_HISTORY' }).then(r => r?.state)`);
    assert.deepEqual(
      { status: hReset.runStatus, done: hReset.progress.completed, summary: hReset.finishSummary, cp: hReset.sessionCheckpoint, n: hReset.scanSummary.alreadyCompletedCount },
      { status: 'IDLE', done: 0, summary: null, cp: null, n: 0 }
    );
    console.log('   ok: Deleted documents are not counted as downloaded; another case and a history reset start clean.');

    console.log("21. Testing Scenario 19: same-name entries are downloaded by double click; a wrong row's document is never saved...");
    const { targetId: sdPgId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
    const { sessionId: sdPg } = await cdp.send('Target.attachToTarget', { targetId: sdPgId, flatten: true });
    await waitForCondition(async () => cdp.evalInSession(sdPg, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
    const useFolder = (name) => cdp.evalInSession(sdPg, `(async () => {
      const opfs = await navigator.storage.getDirectory();
      await opfs.removeEntry(${JSON.stringify(name)}, { recursive: true }).catch(() => {});
      await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle(${JSON.stringify(name)}, { create: true }) });
      return true;
    })()`);
    const kepIn = async (name) => (await cdp.evalInSession(sdPg, opfsList(name))).map((f) => f.path).filter((p) => /mazbata/i.test(p));
    const runCase = async (tab, tag, label) => {
      await bringToFront(cdp, `sel=${tag}`);
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
      return waitRun(tab.tabId, label);
    };
    const readyCase = async (tab, { clear = true } = {}) => {
      await waitForCondition(async () => {
        const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
        return st && st.scanSummary && st.scanSummary.uniqueCount === 9 ? st : null;
      }, 30000, 300, 'same-name case ready');
      if (!clear) return;
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
    };

    // a) The menu's "Kaydet" stays attached to the first row (staleMenu); the double click does not.
    await useFolder('AyniEvrak');
    const sd = await openSelCase('same', '&sameDoc=1&dblclick=1&staleMenu=1');
    await readyCase(sd);
    const sd1 = await runCase(sd, 'same', 'same-name run');
    assert.equal(sd1.runStatus, 'COMPLETED', JSON.stringify(sd1.recentLogs.slice(0, 8)));
    assert.equal(sd1.progress.completed, 9, JSON.stringify(sd1.progress));
    let keps = await kepIn('AyniEvrak');
    assert.equal(keps.length, 3, `Three documents of their own: ${keps.join(', ')}`);
    assert.equal(new Set(keps.map((p) => (p.match(/-(\d{8,})(?:-|\.)/) || [])[1])).size, 3, keps.join(', '));
    const sdIdle = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${sd.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state)`);
    assert.deepEqual({ n: sdIdle.scanSummary.alreadyCompletedCount, src: sdIdle.scanSummary.completedSource }, { n: 9, src: 'folder' });
    const sd2 = await runCase(sd, 'same', 'same-name second run');
    assert.equal(sd2.progress.completed, 0, JSON.stringify(sd2.progress));
    assert.equal((await kepIn('AyniEvrak')).length, 3);

    // b) Folder sync: second copies are deleted only when their content equals the first copy's.
    keps = await kepIn('AyniEvrak');
    const kepName = keps[0].split('/').pop();
    await cdp.evalInSession(sdPg, `(async () => {
      let c = await (await navigator.storage.getDirectory()).getDirectoryHandle('AyniEvrak');
      for (const seg of ${JSON.stringify(keps[0].split('/').slice(0, -1))}) c = await c.getDirectoryHandle(seg);
      const orig = await (await c.getFileHandle(${JSON.stringify(kepName)})).getFile();
      const put = async (n, data) => { const w = await (await c.getFileHandle(n, { create: true })).createWritable(); await w.write(data); await w.close(); };
      await put(${JSON.stringify(kepName.replace(/\.pdf$/, ' (1).pdf'))}, await orig.arrayBuffer());
      await put(${JSON.stringify(kepName.replace(/\.pdf$/, ' (2).pdf'))}, 'farklı içerik');
      return true;
    })()`);
    const { targetId: sdSyncId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=${sd.tabId}` });
    const { sessionId: sdSync } = await cdp.send('Target.attachToTarget', { targetId: sdSyncId, flatten: true });
    // (A press before the page has read the tab begins nothing.)
    await waitForCondition(async () => /Asliye/.test(await cdp.evalInSession(sdSync, `(document.getElementById('caseTitle') || {}).textContent || ''`)), 30000, 200, 'the sync page has read the tab');
    await bringToFront(cdp, 'sel=same');
    await cdp.evalInSession(sdSync, `document.getElementById('scanBtn').click()`);
    await waitForCondition(async () => cdp.evalInSession(sdSync, `document.getElementById('pickBtn').disabled === false`), 30000, 200, 'same-name manifest ready')
      .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify({ page: await cdp.evalInSession(sdSync, `document.querySelector('main').innerText.slice(0, 900)`), order: await cdp.evalInSession(swSession, `chrome.storage.session.get('katip_is_sirasi').then((s) => s.katip_is_sirasi)`), logs: ((await getTabState(sd.tabId).catch(() => null)) || { recentLogs: [] }).recentLogs.slice(0, 15).map((l) => l.text) }, null, 1)}`); });
    await cdp.evalInSession(sdSync, `(async () => {
      let c = await (await navigator.storage.getDirectory()).getDirectoryHandle('AyniEvrak');
      for (const seg of ${JSON.stringify(keps[0].split('/').slice(0, 1))}) c = await c.getDirectoryHandle(seg);
      window.showDirectoryPicker = async () => c;
      document.getElementById('pickBtn').click();
      return true;
    })()`);
    const sdUi = await waitForCondition(async () => cdp.evalInSession(sdSync, `(() => {
      if (document.getElementById('resultBlock').hidden) return null;
      return {
        missing: document.getElementById('stMissing').textContent,
        dup: document.getElementById('duplicateCount').textContent,
        canDelete: !document.getElementById('duplicateActions').hidden
      };
    })()`), 15000, 200, 'same-name sync analysis');
    assert.deepEqual(sdUi, { missing: '0', dup: '2', canDelete: true }, JSON.stringify(sdUi));
    await cdp.evalInSession(sdSync, `document.getElementById('deleteDuplicatesBtn').click()`);
    assert.ok((await cdp.evalInSession(sdSync, `document.getElementById('duplicateConfirmText').textContent`)).includes('bayt bayt aynı'));
    await cdp.evalInSession(sdSync, `document.getElementById('confirmDeleteDuplicatesBtn').click()`);
    const dupStatus = await waitForCondition(async () => {
      const t = await cdp.evalInSession(sdSync, `document.getElementById('duplicateStatus').textContent`);
      return t ? t : null;
    }, 15000, 200, 'copies deleted');
    assert.ok(dupStatus.startsWith('1 ikinci kopya silindi.') && dupStatus.includes('farklı olduğu için silinmeyen 1 dosya'), dupStatus);
    const afterDup = (await cdp.evalInSession(sdPg, opfsList('AyniEvrak'))).map((f) => f.path.split('/').pop());
    assert.ok(!afterDup.includes(kepName.replace(/\.pdf$/, ' (1).pdf')) && afterDup.includes(kepName.replace(/\.pdf$/, ' (2).pdf')) && afterDup.includes(kepName), afterDup.join(', '));
    assert.equal(await cdp.evalInSession(sdSync, `document.getElementById('duplicateCount').textContent`), '1');
    await cdp.send('Target.closeTarget', { targetId: sdSyncId });

    // c) The click menu (no double click on the page) answers an entry with another row's document:
    //    no copy, the entry fails (not "downloaded").
    await useFolder('YanlisEvrak');
    const wd = await openSelCase('wrong', '&sameDoc=1&wrongDoc=1');
    await readyCase(wd);
    const wd1 = await runCase(wd, 'wrong', 'wrong-document run');
    assert.equal(wd1.progress.completed, 8, JSON.stringify(wd1.progress));
    assert.equal(wd1.progress.failed, 1, JSON.stringify(wd1.progress));
    assert.ok(wd1.recentLogs.some((l) => l.text.includes('başka bir satırın evrakını gönderdi')), JSON.stringify(wd1.recentLogs.slice(0, 12)));
    assert.ok(wd1.recentLogs.some((l) => l.text.includes('“Kaydet” menüsüyle indiriliyor')), 'download method logged');
    const wkeps = await kepIn('YanlisEvrak');
    assert.equal(wkeps.length, 2, `No copy of another row's document: ${wkeps.join(', ')}`);
    const wIdle = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${wd.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state)`);
    assert.equal(wIdle.scanSummary.alreadyCompletedCount, 8, 'The failed entry is still to be downloaded');

    // c2) Everything asked for again (“Daha önce indirilen evrakları atla” off) by the click menu: a document
    //     whose row no other one resembles is saved already; of the rows that share a name and date nothing is sure.
    await useFolder('MenuTekrar');
    const mt = await openSelCase('menut', '&sameDoc=1');
    await readyCase(mt);
    const mt1 = await runCase(mt, 'menut', 'click menu, first run');
    assert.deepEqual([mt1.progress.completed, mt1.progress.failed], [9, 0], JSON.stringify(mt1.progress));
    const mtFiles = (await cdp.evalInSession(sdPg, opfsList('MenuTekrar'))).map((f) => f.path).filter((p) => !isRunLog(p) && !/dizin\.|butunluk|log\.txt/.test(p)).sort();
    const mtSettings = await cdp.evalInSession(swSession, `chrome.storage.local.get('uyap_dl_settings_v1').then((s) => s.uyap_dl_settings_v1)`);
    // (The history stays: without one the files found in the folder are skipped whatever the setting)
    const mt2tab = await openSelCase('menuu', '&sameDoc=1');
    await readyCase(mt2tab, { clear: false });
    await bringToFront(cdp, 'sel=menuu');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${mt2tab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: false } })`);
    const mt2 = await waitRun(mt2tab.tabId, 'click menu, everything again');
    assert.ok(await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.some((l) => l.tab === ${mt2tab.tabId} && l.text.includes('“Kaydet” menüsüyle indiriliyor')))`), `the click menu: ${JSON.stringify([mt2.runStatus, mt2.progress, await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => l.tab === ${mt2tab.tabId}).map((l) => l.text))`)])}`);
    assert.deepEqual([mt2.progress.completed, mt2.progress.skipped, mt2.progress.failed], [0, 6, 3], JSON.stringify([mt2.progress, mt2.recentLogs.slice(0, 20)]));
    const mtAfter = (await cdp.evalInSession(sdPg, opfsList('MenuTekrar'))).map((f) => f.path).filter((p) => !isRunLog(p) && !/dizin\.|butunluk|log\.txt/.test(p)).sort();
    assert.deepEqual(mtAfter, mtFiles, 'no copy is written');
    await cdp.evalInSession(swSession, `chrome.storage.local.set({ uyap_dl_settings_v1: ${JSON.stringify(mtSettings)} }).then(() => true)`);

    // d) Same-name entries whose files cannot be told apart by name, one of them missing: every entry
    //    of the group is asked again by double click; the files already there are not written twice
    //    and each entry is linked to its own file in the index.
    await useFolder('KarisikEvrak');
    const mx = await openSelCase('mixa', '&sameDoc=1&dblclick=1');
    await readyCase(mx);
    const mx1 = await runCase(mx, 'mixa', 'mixed first run');
    assert.equal(mx1.progress.completed, 9, JSON.stringify(mx1.progress));
    assert.ok(mx1.recentLogs.some((l) => l.text.includes('çift tıklama indirmesiyle indiriliyor')), 'download method logged');
    const no = {};
    for (const [k, birim] of [['MOCK_KEP_A', '1786642'], ['MOCK_KEP_B', '1786127'], ['MOCK_KEP_C', '1777351']]) {
      no[birim] = await mx.inPage(`window.__globalNoOf(${JSON.stringify(k)})`);
    }
    const kepA = (await kepIn('KarisikEvrak')).find((p) => p.includes(no['1786642']));
    assert.ok(kepA, 'file of the first entry');
    await cdp.evalInSession(sdPg, `(async () => {
      let c = await (await navigator.storage.getDirectory()).getDirectoryHandle('KarisikEvrak');
      const parts = ${JSON.stringify(kepA.split('/'))};
      for (const seg of parts.slice(0, -1)) c = await c.getDirectoryHandle(seg);
      await c.removeEntry(parts[parts.length - 1]);
      return true;
    })()`);
    // A new tab: nothing of the first run is known; the folder alone tells what is there.
    const mx2tab = await openSelCase('mixb', '&sameDoc=1&dblclick=1');
    await readyCase(mx2tab);
    // The writer document is gone (as after the extension is reloaded): the chosen folder is still
    // used, never Chrome's download folder.
    await cdp.evalInSession(swSession, `chrome.offscreen.closeDocument().then(() => true, () => true)`);
    const mx2 = await runCase(mx2tab, 'mixb', 'mixed second run');
    assert.deepEqual({ c: mx2.progress.completed, f: mx2.progress.failed }, { c: 1, f: 0 }, JSON.stringify(mx2.recentLogs.slice(0, 14)));
    assert.ok(mx2.recentLogs.some((l) => l.text.includes('yeniden istenecek')), JSON.stringify(mx2.recentLogs.slice(0, 14)));
    assert.equal(mx2.recentLogs.filter((l) => l.text.startsWith('Dosyası zaten kayıtlı')).length, 2, JSON.stringify(mx2.recentLogs.slice(0, 14)));
    const mxKeps = await kepIn('KarisikEvrak');
    assert.equal(mxKeps.length, 3, mxKeps.join(', '));
    assert.ok(!mxKeps.some((p) => / \(\d+\)\./.test(p)), mxKeps.join(', '));
    const dizinPath = (await cdp.evalInSession(sdPg, opfsList('KarisikEvrak'))).map((f) => f.path).find((p) => p.endsWith('dizin.csv'));
    const dizinCsv = await cdp.evalInSession(sdPg, `(async () => {
      let c = await (await navigator.storage.getDirectory()).getDirectoryHandle('KarisikEvrak');
      const parts = ${JSON.stringify(String(dizinPath).split('/'))};
      for (const seg of parts.slice(0, -1)) c = await c.getDirectoryHandle(seg);
      return (await (await c.getFileHandle(parts[parts.length - 1])).getFile()).text();
    })()`);
    for (const birim of Object.keys(no)) {
      const row = dizinCsv.split(/\r?\n/).find((l) => l.split(';')[7] === birim);
      assert.ok(row && row.split(';')[6] === no[birim] && row.split(';')[10].includes(no[birim]), `index row of ${birim}: ${row}`);
    }
    const mx3 = await runCase(mx2tab, 'mixb', 'mixed third run');
    assert.equal(mx3.progress.completed + mx3.progress.failed, 0, JSON.stringify(mx3.progress));

    // d2) Chrome asks whether the portal may download several files (askMulti): the second document does
    //     not begin. The run pauses and says why; nothing is failed. Once allowed, the late answer of the
    //     blocked document is thrown away and “Devam et” saves every document once.
    await useFolder('CokluIzin');
    const am = await openSelCase('sorulu', '&sameDoc=1&dblclick=1&askMulti=1');
    await readyCase(am);
    await bringToFront(cdp, 'sel=sorulu');
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${am.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
    const amState = () => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${am.tabId}, { type: 'GET_STATE' }).then(r => r?.state).catch(() => null)`);
    const amPaused = await waitForCondition(async () => { const s = await amState(); return s && s.runStatus === 'PAUSED' ? s : null; }, 90000, 300, 'paused at Chrome’s question');
    assert.deepEqual({ c: amPaused.progress.completed, f: amPaused.progress.failed }, { c: 1, f: 0 }, JSON.stringify(amPaused.recentLogs.slice(0, 8)));
    assert.match(amPaused.warningBanner, /izin soruyor olabilir.*“İzin ver”.*“Devam et”/);
    // The line of the works and what is told on the pages of Kâtip say so too
    const amWork = await waitForCondition(() => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_is_sirasi').then(({ katip_is_sirasi: s }) => { const j = s && s.jobs.find((x) => x.tabId === ${am.tabId} && x.state === 'paused'); return j ? { label: UyapDownloader.workOrder.stateOf(j, Date.now()).label, note: s.notes.find((n) => n.jobId === j.id)?.text || '' } : null; })`), 10000, 100, 'the paused work in the line');
    assert.equal(amWork.label, 'Chrome’un sorusu bekleniyor');
    assert.match(amWork.note, /^Dava indirme duraklatıldı: Chrome, UYAP sekmesinde birden çok dosya indirmek için izin soruyor olabilir\./);
    await am.inPage('window.__allowMulti()');
    await sleep(1500);
    await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${am.tabId}, { type: 'RESUME_BATCH' })`);
    const amEnd = await waitRun(am.tabId, 'run after Chrome’s question');
    assert.deepEqual({ st: amEnd.runStatus, c: amEnd.progress.completed, f: amEnd.progress.failed }, { st: 'COMPLETED', c: 9, f: 0 }, JSON.stringify(amEnd.recentLogs.slice(0, 14)));
    const amKeps = await kepIn('CokluIzin');
    assert.equal(amKeps.length, 3, amKeps.join(', '));
    console.log('   ok: Chrome’s question about several downloads pauses the run; no document is failed.');

    // e) Attachments all carry the names "Ek 1", "Ek 2" …: the click menu answers the twin's "Ek 1"
    //    with the other main document's "Ek 1". It is never saved as the twin's attachment; with the
    //    double click (the row itself) the same document under two main documents is saved for both.
    const twinAtt = async (tag, extra, folder) => {
      await useFolder(folder);
      const tab = await openSelCase(tag, `&twin=1&wrongAtt=1${extra}`);
      await waitForCondition(async () => {
        const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
        return st && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, `${tag} case ready`);
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      const run = await runCase(tab, tag, `${tag} run`);
      const twinNo = await tab.inPage(`window.__globalNoOf('MOCK_DOC_P1_2_TWIN')`);
      const files = (await cdp.evalInSession(sdPg, opfsList(folder))).map((f) => f.path);
      return { run, twinAtts: files.filter((p) => p.includes(twinNo) && /-ek-\d{3}/.test(p)) };
    };
    const ta = await twinAtt('attmenu', '', 'EkMenu');
    assert.equal(ta.run.progress.failed, 1, JSON.stringify(ta.run.progress));
    assert.ok(ta.run.recentLogs.some((l) => l.text.includes('başka bir evrakın aynı adlı ekini')), JSON.stringify(ta.run.recentLogs.slice(0, 12)));
    assert.deepEqual(ta.twinAtts, [], 'The other main document\'s attachment is not saved as the twin\'s');
    const tb = await twinAtt('attdbl', '&dblclick=1', 'EkCift');
    assert.equal(tb.run.progress.failed, 0, JSON.stringify(tb.run.recentLogs.slice(0, 12)));
    assert.equal(tb.twinAtts.length, 1, tb.twinAtts.join(', '));
    // The portal draws the tree again with new evrak_id values after the scan (session kept open,
    // case opened again): every attachment is still downloaded from its own row, never from the
    // first row named "Ek 1".
    {
      await useFolder('EkYeni');
      const tab = await openSelCase('attrekey', '&twin=1&dblclick=1&rekey=1');
      await waitForCondition(async () => {
        const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
        return st && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'attrekey case ready');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      await tab.inPage('window.__mockRedraw()');
      await sleep(300);
      const run = await runCase(tab, 'attrekey', 'attrekey run');
      assert.equal(run.progress.failed, 0, JSON.stringify(run.recentLogs.slice(0, 12)));
      const files = (await cdp.evalInSession(sdPg, opfsList('EkYeni'))).map((f) => f.path);
      const twinNo = await tab.inPage(`window.__globalNoOf('MOCK_DOC_P1_2_TWIN')`);
      const ownAtt = await tab.inPage(`window.__globalNoOf('MOCK_ATT_P1_2_TWIN_1')`);
      const twinAtts = files.filter((p) => p.includes(twinNo) && /-ek-\d{3}/.test(p));
      assert.equal(twinAtts.length, 1, files.join('\n'));
      assert.ok(twinAtts[0].includes(`-ek-001-${ownAtt}`), `The twin's own attachment: ${twinAtts[0]}`);
      for (const n of [1, 2, 3]) {
        const no = await tab.inPage(`window.__globalNoOf('MOCK_ATT_P1_2_${n}')`);
        assert.ok(files.some((p) => p.includes(`-ek-00${n}-${no}`)), `Ek ${n} of the first document: ${no}\n${files.join('\n')}`);
      }
    }

    // Since its update the portal lists attachments only after "Ekleri Göster (N)" is clicked.
    {
      const stateOf = (tab) => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
      const openEk = async (tag, extra, folder) => {
        await useFolder(folder);
        const tab = await openSelCase(tag, `&ekLink=1&dblclick=1${extra}`);
        const st = await waitForCondition(async () => {
          const s = await stateOf(tab);
          return s && s.scanSummary && s.scanSummary.uniqueCount > 0 ? s : null;
        }, 30000, 300, `${tag} case ready`);
        await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
        await sleep(300);
        return { tab, summary: st.scanSummary };
      };
      const filesOf = async (name) => (await cdp.evalInSession(sdPg, opfsList(name))).map((f) => f.path);

      // a) The links are counted as UYAP announces them and never clicked before a run; the run opens
      //    them, also after the tree is drawn again (rekey), and saves the same files as a tree that
      //    lists its attachments at once.
      const a = await openEk('eklink', '&twin=1&rekey=1&ekPart=1', 'EkLink');
      assert.deepEqual(
        [a.summary.mainDocCount, a.summary.attachmentCount, a.summary.uniqueCount, a.summary.pendingAttachments, a.summary.pendingAttachmentDocs],
        [4, 4, 8, 4, 2], JSON.stringify(a.summary));
      assert.equal(await a.tab.inPage('window.__ekClicks'), 0, 'Counting opens nothing on the portal');
      const ra = await runCase(a.tab, 'eklink', 'eklink run');
      assert.equal(ra.runStatus, 'COMPLETED', JSON.stringify(ra.recentLogs.slice(0, 12)));
      assert.deepEqual([ra.progress.completed, ra.progress.failed], [8, 0], JSON.stringify(ra.recentLogs.slice(0, 12)));
      const docFiles = (list) => list.filter((p) => /\.pdf$/.test(p)).sort();
      assert.deepEqual(docFiles(await filesOf('EkLink')), docFiles(await filesOf('EkYeni')), 'Same files as without the links');
      const ra2 = await runCase(a.tab, 'eklink', 'eklink second run');
      assert.deepEqual([ra2.progress.completed, ra2.progress.skipped], [0, 8], JSON.stringify(ra2.progress));

      // b) A document whose attachments the portal no longer shows: saved, and the gap is told.
      const b = await openEk('ekyok', '&ekYok=MOCK_DOC_P1_2', 'EkYok');
      const rb = await runCase(b.tab, 'ekyok', 'ekyok run');
      assert.equal(rb.runStatus, 'COMPLETED', JSON.stringify(rb.recentLogs.slice(0, 12)));
      assert.deepEqual(rb.finishSummary.attachmentGaps, { notRead: 0, notShown: 1, fewer: 0, missing: 3, announced: 6, listed: 3 });
      assert.ok(rb.recentLogs.some((l) => l.text.includes('ek göstermiyor') && l.text.includes('Genel Müzekkere')), JSON.stringify(rb.recentLogs));
      // The copy in "Son 20 Evrak" is dropped anyway: its link is left alone.
      assert.deepEqual([await b.tab.inPage('window.__ekClicks'), await b.tab.inPage(`document.querySelectorAll('.ek_yukle').length`)], [1, 1]);
      const bNo = await b.tab.inPage(`window.__globalNoOf('MOCK_DOC_P1_2')`);
      const bFiles = await filesOf('EkYok');
      assert.ok(bFiles.some((p) => p.includes(bNo) && /-anaevrak\.pdf$/.test(p)), bFiles.join('\n'));
      const bIndex = await cdp.evalInSession(sdPg, `(async () => {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('EkYok');
        const parts = ${JSON.stringify(bFiles.find((p) => p.endsWith('dizin.html')).split('/'))};
        for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
        return (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).text();
      })()`);
      assert.ok(bIndex.includes('UYAP bu evrakın eki olduğunu bildiriyor ancak eki göstermiyor'), 'The index tells it');
      // The window says why fewer documents were downloaded than were counted before the run.
      {
        const { targetId: ekPopId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${b.tab.tabId}` });
        const { sessionId: ekPop } = await cdp.send('Target.attachToTarget', { targetId: ekPopId, flatten: true });
        const card = () => cdp.evalInSession(ekPop, `document.readyState !== 'complete' || !document.getElementById('finishList') ? {} : ({
          total: document.getElementById('totalUniqueCount').textContent,
          atMost: document.getElementById('totalUniqueCount').dataset.atmost,
          pending: document.getElementById('pendingAttachmentsRow').hidden ? '' : document.getElementById('pendingAttachmentsText').textContent,
          notShown: document.getElementById('notShownRow').hidden ? '' : document.getElementById('notShownText').textContent,
          finish: document.getElementById('finishList').textContent
        })`);
        const after = await waitForCondition(async () => { const c = await card(); return c.total === '3' ? c : null; }, 15000, 200, 'counts after the run');
        assert.equal(after.atMost, 'false');
        assert.match(after.notShown, /toplam 6 dosya bildiriyor, ancak 3 eki portalda göstermiyor; indirilebilen dosya sayısı 3/);
        assert.match(after.finish, /bildirdiği toplam 6, portalda listelenen 3, gösterilmeyen ek 3/);
        await b.tab.inPage('window.__mockRedraw()');
        const before = await waitForCondition(async () => { const c = await card(); return c.total === '6' ? c : null; }, 15000, 200, 'counts with unopened links');
        assert.equal(before.atMost, 'true', JSON.stringify(before));
        assert.match(before.pending, /1 evrakın 3 eki olduğunu bildiriyor/);
        assert.equal(before.notShown, '', JSON.stringify(before));
        // While the counts are being made (a slow answer), the popup says so in the card's place.
        const loading = () => cdp.evalInSession(ekPop, `({
          shown: !document.getElementById('caseLoading').hidden,
          text: document.getElementById('caseLoading').textContent,
          status: document.getElementById('statusBadge').textContent,
          card: !document.getElementById('caseCard').hidden
        })`);
        assert.equal((await loading()).shown, false);
        await cdp.evalInSession(ekPop, `(() => {
          const send = chrome.runtime.sendMessage.bind(chrome.runtime);
          const toTab = chrome.tabs.sendMessage.bind(chrome.tabs);
          const gate = new Promise((r) => { window.__answer = r; });
          const slow = (fn) => (...a) => gate.then(() => fn(...a));
          chrome.runtime.sendMessage = slow(send);
          chrome.tabs.sendMessage = slow(toTab);
          return true;
        })()`);
        await sleep(600); // an answer already on its way
        await cdp.evalInSession(ekPop, `(() => {
          document.getElementById('caseCard').hidden = true;
          document.getElementById('refreshBtn').click();
          return true;
        })()`);
        const busy = await waitForCondition(async () => { const l = await loading(); return l.shown ? l : null; }, 5000, 50, 'loading note');
        assert.match(busy.text, /Evraklar sayılıyor/);
        assert.deepEqual([busy.status, busy.card], ['Evraklar sayılıyor', false]);
        await cdp.evalInSession(ekPop, 'window.__answer(), true');
        await waitForCondition(async () => { const l = await loading(); return !l.shown && l.card; }, 15000, 100, 'case card after the count');
        await cdp.send('Target.closeTarget', { targetId: ekPopId });
      }

      // c) The portal does not answer: the rest is saved, the run ends with an error that names the
      //    document, a folder sync refuses the incomplete list, and the next run fetches only them.
      const c = await openEk('ekfail', '&ekFail=MOCK_DOC_P1_2', 'EkFail');
      const rc = await runCase(c.tab, 'ekfail', 'ekfail run');
      assert.equal(rc.runStatus, 'COMPLETED_WITH_ERRORS', JSON.stringify(rc.recentLogs.slice(0, 12)));
      assert.deepEqual([rc.progress.completed, rc.finishSummary.attachmentGaps.notRead], [3, 1], JSON.stringify(rc.finishSummary));
      assert.ok(rc.warningBanner.includes('ekleri portalda açılamadığı için indirilmedi') && rc.warningBanner.includes('Genel Müzekkere'), rc.warningBanner);
      const refused = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${c.tab.tabId}, { type: 'BUILD_SYNC_MANIFEST' })`);
      assert.ok(refused && refused.ok === false && /evrak listesi eksik okundu/.test(refused.error), JSON.stringify(refused).slice(0, 300));
      await c.tab.inPage('window.__mockEkFailOff()');
      const rc2 = await runCase(c.tab, 'ekfail', 'ekfail second run');
      assert.equal(rc2.runStatus, 'COMPLETED', JSON.stringify(rc2.recentLogs.slice(0, 12)));
      assert.deepEqual([rc2.progress.completed, rc2.progress.skipped], [3, 3], JSON.stringify(rc2.progress));
      console.log('   ok: “Ekleri Göster” links are opened by the run; attachments UYAP does not show or open are reported.');
    }

    await cdp.evalInSession(sdPg, `UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
    await cdp.send('Target.closeTarget', { targetId: sdPgId });
    console.log("   ok: Same-name entries are each downloaded by double click; another row's document (or attachment) is never saved as an entry.");

    // =========================================================================
    // SCENARIO 20: PDF copies of UYAP documents (UDF) in the chosen folder
    // =========================================================================
    console.log('22. Testing Scenario 20: UDF documents saved as PDF, or with a PDF copy next to them...');
    {
      const { targetId: upId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: up } = await cdp.send('Target.attachToTarget', { targetId: upId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(up, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      const useUdfFolder = (name) => cdp.evalInSession(up, `(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry(${JSON.stringify(name)}, { recursive: true }).catch(() => {});
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle(${JSON.stringify(name)}, { create: true }) });
        return true;
      })()`);
      const readOpfs = (name, rel) => cdp.evalInSession(up, `(async () => {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(name)});
        const parts = ${JSON.stringify(String(rel).split('/'))};
        for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
        const f = await (await d.getFileHandle(parts[parts.length - 1])).getFile();
        const b = new Uint8Array(await f.arrayBuffer());
        let head = ''; for (let i = 0; i < Math.min(b.length, 8); i++) head += String.fromCharCode(b[i]);
        return { head, size: b.length, katip: UyapDownloader.udfPdf ? UyapDownloader.udfPdf.katipPdfVersion(b) : -1 };
      })()`);
      const udfTab = await openSelCase('udfpdf', `&udfDoc=MOCK_DOC_P1_1:udf,MOCK_ATT_P1_2_1:zip&dblclick=1`);
      await waitForCondition(async () => {
        const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${udfTab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'UDF case ready');
      const runUdf = async (settings, label) => {
        await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${udfTab.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
        await sleep(300);
        await bringToFront(cdp, 'sel=udfpdf');
        await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${udfTab.tabId}, { type: 'START_BATCH', settings: ${JSON.stringify({ skipCompleted: true, delayMs: 220, ...settings })} })`);
        return waitRun(udfTab.tabId, label);
      };

      // a) Only the PDF is kept (default once the copy is switched on).
      await useUdfFolder('UdfPdf');
      const r1 = await runUdf({ convertMode: 'pdf', keepOriginals: false }, 'UDF run, PDF only');
      assert.equal(r1.runStatus, 'COMPLETED', JSON.stringify(r1.recentLogs.slice(0, 10)));
      let files = (await cdp.evalInSession(up, opfsList('UdfPdf'))).map((f) => f.path);
      assert.ok(!files.some((p) => /\.(udf|zip)$/i.test(p)), `No UDF is kept: ${files.join(', ')}`);
      const mainPdf = files.find((p) => p.includes(`-${N('MOCK_DOC_P1_1')}`) && p.endsWith('.pdf'));
      const attPdf = files.find((p) => p.includes(`-${N('MOCK_ATT_P1_2_1')}`) && p.endsWith('.pdf'));
      assert.ok(mainPdf && attPdf, files.join(', '));
      for (const rel of [mainPdf, attPdf]) {
        const info = await readOpfs('UdfPdf', rel);
        assert.equal(info.head.slice(0, 5), '%PDF-');
        assert.ok(info.katip >= 1, `${rel} is Kâtip’s PDF of the UDF`);
      }
      assert.deepEqual({ en: r1.finishSummary.pdfCopy.enabled, only: r1.finishSummary.pdfCopy.pdfOnly, failed: r1.finishSummary.pdfCopy.failed },
        { en: true, only: 2, failed: 0 }, JSON.stringify(r1.finishSummary.pdfCopy));
      // The UDF holds two values for one field: the first is in the PDF; the log names the field, the
      // summary counts the documents, the index holds the other value.
      assert.equal(r1.finishSummary.outputs.variants, 2, JSON.stringify(r1.finishSummary.outputs));
      const r1Log = await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => l.tab === ${udfTab.tabId}).map((l) => l.text))`);
      assert.equal(r1Log.filter((t) => t.includes('“tarih” alanı için birbirinden farklı değerler var; PDF’e ilk değer yazıldı')).length, 2, r1Log.slice(-30).join('\n'));
      assert.ok(!r1Log.some((t) => t.includes('03/04/2026')), 'The values themselves are not logged');
      const csv1 = await cdp.evalInSession(up, `(async () => {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('UdfPdf');
        const parts = ${JSON.stringify(files.find((p) => p.endsWith('dizin.csv')).split('/'))};
        for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
        return (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).text();
      })()`);
      assert.equal(csv1.split('PDF’te yer almayan: “03/04/2026”').length - 1, 2, csv1);
      // The originals of such documents alone are kept when so set.
      await useUdfFolder('UdfDegerli');
      const r1v = await runUdf({ convertMode: 'pdf', keepOriginals: false, keepVariantOriginals: true }, 'UDF run, originals with different values kept');
      const keptFiles = (await cdp.evalInSession(up, opfsList('UdfDegerli'))).map((f) => f.path);
      assert.deepEqual({ only: r1v.finishSummary.pdfCopy.pdfOnly, made: r1v.finishSummary.pdfCopy.made }, { only: 0, made: 2 }, JSON.stringify(r1v.finishSummary.pdfCopy));
      assert.ok(keptFiles.some((p) => p.endsWith('.udf')) && keptFiles.some((p) => p.endsWith('.zip')), keptFiles.join(', '));
      await useUdfFolder('UdfPdf');
      await runUdf({ convertMode: 'pdf', keepOriginals: false, keepVariantOriginals: false }, 'UDF run, PDF only once more');
      // A second run finds the documents (their PDFs) and downloads nothing.
      await bringToFront(cdp, 'sel=udfpdf');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${udfTab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
      const r1b = await waitRun(udfTab.tabId, 'UDF run again');
      assert.equal(r1b.progress.completed, 0, JSON.stringify(r1b.progress));
      // Saved as they are this time: the originals the first run did not keep are downloaded.
      await bringToFront(cdp, 'sel=udfpdf');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${udfTab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true, convertMode: 'none' } })`);
      const r1c = await waitRun(udfTab.tabId, 'UDF run, originals wanted now');
      assert.equal(r1c.progress.completed, 2, JSON.stringify(r1c.progress));
      assert.ok(r1c.recentLogs.some((l) => /2 evrakın özgün dosyası yok/.test(l.text || l.message || '')), JSON.stringify(r1c.recentLogs.slice(0, 12)));
      files = (await cdp.evalInSession(up, opfsList('UdfPdf'))).map((f) => f.path);
      assert.ok(files.some((p) => p.includes(`-${N('MOCK_DOC_P1_1')}`) && p.endsWith('.udf')), files.join(', '));
      assert.ok(files.some((p) => p.includes(`-${N('MOCK_ATT_P1_2_1')}`) && p.endsWith('.zip')), files.join(', '));
      assert.ok(files.includes(mainPdf) && files.includes(attPdf), 'The PDFs made earlier are kept');
      // With the originals there, nothing is downloaded again.
      await bringToFront(cdp, 'sel=udfpdf');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${udfTab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
      const r1d = await waitRun(udfTab.tabId, 'UDF run, originals there');
      assert.equal(r1d.progress.completed, 0, JSON.stringify(r1d.progress));

      // An archive saved only as PDF (its PDF is marked as a merged one) is fetched as well.
      await useUdfFolder('ZipPdf');
      const zipTab = await openSelCase('zippdf', '&archiveDoc=MOCK_ATT_P1_2_1:text&dblclick=1');
      await waitForCondition(async () => {
        const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${zipTab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
        return st && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'zippdf case ready');
      const runZip = async (settings, label) => {
        await bringToFront(cdp, 'sel=zippdf');
        await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${zipTab.tabId}, { type: 'START_BATCH', settings: ${JSON.stringify({ skipCompleted: true, ...settings })} })`);
        return waitRun(zipTab.tabId, label);
      };
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${zipTab.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await runZip({ convertMode: 'pdf', keepOriginals: false }, 'archive as PDF');
      const zipFiles = async () => (await cdp.evalInSession(up, opfsList('ZipPdf'))).map((f) => f.path).filter((p) => p.includes(`-${N('MOCK_ATT_P1_2_1')}`)).map((p) => p.split('.').pop()).sort();
      assert.deepEqual(await zipFiles(), ['pdf'], 'Only the PDF of the archive is kept');
      const z2 = await runZip({ convertMode: 'none' }, 'archive wanted as sent');
      assert.equal(z2.progress.completed, 1, JSON.stringify(z2.progress));
      assert.deepEqual(await zipFiles(), ['pdf', 'zip'], 'The archive itself is downloaded, its PDF kept');
      const z3 = await runZip({ convertMode: 'none' }, 'archive there');
      assert.equal(z3.progress.completed, 0, JSON.stringify(z3.progress));

      // b) The original UDF is kept and the copy written next to it; the index links the copy.
      await useUdfFolder('UdfIkisi');
      const r2 = await runUdf({ convertMode: 'pdf', keepOriginals: true }, 'UDF run, both kept');
      assert.equal(r2.runStatus, 'COMPLETED', JSON.stringify(r2.recentLogs.slice(0, 10)));
      files = (await cdp.evalInSession(up, opfsList('UdfIkisi'))).map((f) => f.path);
      const udfOrig = files.find((p) => p.includes(`-${N('MOCK_DOC_P1_1')}`) && p.endsWith('.udf'));
      const zipOrig = files.find((p) => p.includes(`-${N('MOCK_ATT_P1_2_1')}`) && p.endsWith('.zip'));
      assert.ok(udfOrig && zipOrig, files.join(', '));
      assert.ok(files.includes(udfOrig.replace(/\.udf$/, '.pdf')) && files.includes(zipOrig.replace(/\.zip$/, '.pdf')), files.join(', '));
      assert.equal((await readOpfs('UdfIkisi', udfOrig)).head.slice(0, 2), 'PK', 'The original UDF is saved unchanged');
      assert.equal(r2.finishSummary.pdfCopy.made, 2, JSON.stringify(r2.finishSummary.pdfCopy));
      const dizin = files.find((p) => p.endsWith('dizin.html'));
      const dizinHtml = await cdp.evalInSession(up, `(async () => {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('UdfIkisi');
        const parts = ${JSON.stringify(String(dizin).split('/'))};
        for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
        return (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).text();
      })()`);
      assert.equal((dizinHtml.match(/class="pdfcopy"/g) || []).length, 2, 'The index links both copies');

      // c) A UDF already in the folder without a copy gets one at the end of the next run.
      const copyRel = udfOrig.replace(/\.udf$/, '.pdf');
      await cdp.evalInSession(up, `(async () => {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('UdfIkisi');
        const parts = ${JSON.stringify(copyRel.split('/'))};
        for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
        await d.removeEntry(parts[parts.length - 1]);
        return true;
      })()`);
      await bringToFront(cdp, 'sel=udfpdf');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${udfTab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
      const r3 = await waitRun(udfTab.tabId, 'UDF run, copy made afterwards');
      assert.equal(r3.progress.completed, 0, JSON.stringify(r3.progress));
      assert.equal(r3.finishSummary.pdfCopy.afterwards, 1, JSON.stringify(r3.finishSummary.pdfCopy));
      assert.ok((await readOpfs('UdfIkisi', copyRel)).katip >= 1);

      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${udfTab.tabId}, { type: 'UPDATE_SETTINGS', settings: { convertMode: 'none', keepOriginals: false } })`);
      await cdp.evalInSession(up, `UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
      await cdp.send('Target.closeTarget', { targetId: upId });
      console.log('   ok: UDF documents are saved as PDF or with a PDF copy; the copy is made later for a UDF already in the folder.');
    }

    // =========================================================================
    // SCENARIO 21: UYAP's error page for one document is not a session end
    // =========================================================================
    console.log('23. Testing Scenario 21: an error page for one document fails that document only; three in a row pause...');
    {
      const one = await openSelCase('docerr1', '&docError=MOCK_ATT_P1_2_2');
      await waitForCondition(async () => {
        const st = await getTabState(one.tabId);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'docError case ready');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${one.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      await bringToFront(cdp, 'sel=docerr1');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${one.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true, delayMs: 220, maxAutoRetries: 2 } })`);
      const r1 = await waitRun(one.tabId, 'run with one document error');
      assert.notEqual(r1.runStatus, 'PAUSED', `A document error does not pause: ${r1.warningBanner}`);
      assert.equal(r1.failedCount, 1, JSON.stringify(r1.failedPreview));
      assert.match(r1.failedPreview[0].error, /UYAP bu evrakı veremedi/);
      assert.match(r1.failedPreview[0].error, /vatandas@adalet\.gov\.tr/, 'UYAP’s own message is shown');
      assert.ok(r1.progress.completed >= 4, JSON.stringify(r1.progress));
      assert.ok(!r1.recentLogs.some((l) => /Oturum sona erdi/.test(l.message || l.text || JSON.stringify(l))), 'Not reported as a session end');
      assert.equal(listFilesRecursive(downloadsDir).filter((f) => /hata\.html?$/i.test(f)).length, 0, 'The error page is not kept');

      // UYAP's document store error: asked again after a wait, saved when the store gives it.
      const store = await openSelCase('storeerr', '&storeError=MOCK_ATT_P1_2_2:2&storeWaitMs=400');
      await waitForCondition(async () => {
        const st = await getTabState(store.tabId);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'storeError case ready');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${store.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      await bringToFront(cdp, 'sel=storeerr');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${store.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true, delayMs: 220, maxAutoRetries: 2 } })`);
      const rs = await waitRun(store.tabId, 'run with a document store error');
      assert.equal(rs.runStatus, 'COMPLETED', JSON.stringify({ st: rs.runStatus, f: rs.failedPreview, b: rs.warningBanner }));
      assert.equal(rs.failedCount, 0, JSON.stringify(rs.failedPreview));
      const waited = rs.recentLogs.filter((l) => /UYAP belge deposu bu evrakı veremedi.*sonra yeniden denenecek \(\d\/3\)/.test(l.text));
      assert.equal(waited.length, 2, JSON.stringify(rs.recentLogs.slice(0, 15)));

      // An answer named “Hata.html” whose address, read again, gives the document itself: not a page,
      // so the document is asked for again and nothing of its content is quoted.
      const named = await openSelCase('namederr', '&namedError=MOCK_ATT_P1_2_2:1&storeWaitMs=400');
      await waitForCondition(async () => {
        const st = await getTabState(named.tabId);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'namedError case ready');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${named.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      await bringToFront(cdp, 'sel=namederr');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${named.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true, delayMs: 220, maxAutoRetries: 2 } })`);
      const rn = await waitRun(named.tabId, 'run with a document sent under the name of the error page');
      assert.equal(rn.runStatus, 'COMPLETED', JSON.stringify({ st: rn.runStatus, f: rn.failedPreview, b: rn.warningBanner }));
      assert.equal(rn.failedCount, 0, JSON.stringify(rn.failedPreview));
      assert.equal(rn.recentLogs.filter((l) => /içeriği okunamadığı.*sonra yeniden denenecek \(1\/3\)/.test(l.text)).length, 1, JSON.stringify(rn.recentLogs.slice(0, 15)));
      assert.ok(!rn.recentLogs.some((l) => /%PDF|tanınmayan bir hata sayfası/.test(l.text)), 'nothing of the document is quoted');
      assert.equal(listFilesRecursive(downloadsDir).filter((f) => /hata\.html?$/i.test(f)).length, 0, 'The answer named as the error page is not kept');

      // The same with a document that reads as text (an HTML document): it bears no “Hata Mesajı” cell, so
      // it is no error page that can be told; asked for again, and not a word of it is quoted.
      const namedText = await openSelCase('namedtxt', '&namedError=MOCK_ATT_P1_2_2:1:metin&storeWaitMs=400');
      await waitForCondition(async () => {
        const st = await getTabState(namedText.tabId);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'namedError (text) case ready');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${namedText.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      await bringToFront(cdp, 'sel=namedtxt');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${namedText.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true, delayMs: 220, maxAutoRetries: 2 } })`);
      const rt = await waitRun(namedText.tabId, 'run with a text document sent under the name of the error page');
      assert.equal(rt.runStatus, 'COMPLETED', JSON.stringify({ st: rt.runStatus, f: rt.failedPreview, b: rt.warningBanner }));
      assert.equal(rt.failedCount, 0, JSON.stringify(rt.failedPreview));
      assert.equal(rt.recentLogs.filter((l) => /içeriği okunamadığı.*sonra yeniden denenecek \(1\/3\)/.test(l.text)).length, 1, JSON.stringify(rt.recentLogs.slice(0, 15)));
      assert.ok(!rt.recentLogs.some((l) => /SENTETİK|Örnek Kişi|tanınmayan bir hata sayfası/.test(l.text)), 'nothing of the document is quoted');
      assert.equal(listFilesRecursive(downloadsDir).filter((f) => /hata\.html?$/i.test(f)).length, 0, 'The answer named as the error page is not kept');

      const three = await openSelCase('docerr3', '&docError=MOCK_ATT_P1_2_1,MOCK_ATT_P1_2_2,MOCK_ATT_P1_2_3');
      await waitForCondition(async () => {
        const st = await getTabState(three.tabId);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'docError×3 case ready');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${three.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      await bringToFront(cdp, 'sel=docerr3');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${three.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true, delayMs: 220, maxAutoRetries: 2 } })`);
      const r3 = await waitRun(three.tabId, 'run with three document errors in a row');
      assert.equal(r3.runStatus, 'PAUSED', JSON.stringify({ st: r3.runStatus, f: r3.failedPreview }));
      assert.equal(r3.pauseReason, 'ERROR_STREAK');
      assert.match(r3.warningBanner, /art arda 3 evrak/);
      assert.equal(r3.failedCount, 2, 'The first two are failed; the third is waiting for the user');
      // The popup offers to go on with the next documents.
      const { targetId: popId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${three.tabId}` });
      const { sessionId: pop } = await cdp.send('Target.attachToTarget', { targetId: popId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(pop, `document.getElementById('skipFailingBtn') && !document.getElementById('skipFailingBtn').hidden && !document.getElementById('resumeBtn').hidden`), 10000, 200, '“Sonraki evrakları dene” shown');
      await cdp.send('Target.closeTarget', { targetId: popId });
      // “Sonraki evrakları dene”: the third fails too and the run ends without pausing again.
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${three.tabId}, { type: 'RESUME_BATCH', skipFailing: true })`);
      const r3b = await waitForCondition(async () => {
        const st = await getTabState(three.tabId);
        return st && st.runStatus !== 'RUNNING' && st.runStatus !== 'PAUSED' ? st : null;
      }, 30000, 250, 'run goes on to the end');
      assert.equal(r3b.failedCount, 3, JSON.stringify(r3b.failedPreview));
      // A new attempt pauses again after three error pages in a row.
      await bringToFront(cdp, 'sel=docerr3');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${three.tabId}, { type: 'RETRY_FAILED' })`);
      const r3c = await waitRun(three.tabId, 'retry with three document errors');
      assert.equal(r3c.runStatus, 'PAUSED');
      assert.equal(r3c.pauseReason, 'ERROR_STREAK');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${three.tabId}, { type: 'STOP_BATCH' })`);
      await waitForCondition(async () => {
        const st = await getTabState(three.tabId);
        return st && st.runStatus === 'STOPPED' ? st : null;
      }, 15000, 200, 'stopped');
      // UYAP refuses access (403), as seen when the session was over: paused at the first one, no
      // document is counted as failed, and it goes on after the login. Or the user goes on without it.
      const denied = await openSelCase('denied', '&sessionExpireAfter=2&sessionError=403');
      await waitForCondition(async () => {
        const st = await getTabState(denied.tabId);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'refused access case ready');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${denied.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
      await sleep(300);
      await bringToFront(cdp, 'sel=denied');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${denied.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true, delayMs: 220, maxAutoRetries: 2 } })`);
      const d1 = await waitRun(denied.tabId, 'run with refused access');
      assert.deepEqual([d1.runStatus, d1.pauseReason, d1.failedCount, d1.progress.completed], ['PAUSED', 'SESSION_MAYBE', 0, 2], JSON.stringify(d1.failedPreview));
      assert.match(d1.warningBanner, /Http\.status:403.*oturumu sona ermiş olabilir.*“Sonraki evrakları dene”/);
      const { targetId: popD } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${denied.tabId}` });
      const { sessionId: popDs } = await cdp.send('Target.attachToTarget', { targetId: popD, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(popDs, `document.body.textContent.includes('Oturum kapanmış olabilir') && !document.getElementById('skipFailingBtn').hidden && document.getElementById('resumeBtn').textContent === 'Devam et'`), 10000, 200, 'the popup tells that the session may be over');
      await cdp.send('Target.closeTarget', { targetId: popD });
      await bringToFront(cdp, 'sel=denied');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${denied.tabId}, { type: 'RESUME_BATCH', skipFailing: true })`);
      const d2 = await waitForCondition(async () => {
        const st = await getTabState(denied.tabId);
        return st && st.runStatus !== 'RUNNING' && st.runStatus !== 'PAUSED' ? st : null;
      }, 60000, 250, 'goes on without pausing again');
      assert.equal(d2.failedCount, d2.progress.total - 2, JSON.stringify(d2.progress));
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${denied.tabId}, { type: 'RETRY_FAILED' })`);
      const d3 = await waitForCondition(async () => {
        const st = await getTabState(denied.tabId);
        return st && st.runStatus === 'PAUSED' ? st : null;
      }, 30000, 250, 'a new attempt pauses at the first one again');
      assert.equal(d3.pauseReason, 'SESSION_MAYBE');
      await denied.inPage(`window.__uyapRelogin(); true`);
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${denied.tabId}, { type: 'RESUME_BATCH' })`);
      const d4 = await waitRun(denied.tabId, 'completed after the login');
      assert.deepEqual([d4.runStatus, d4.failedCount], ['COMPLETED', 0], JSON.stringify(d4.failedPreview));
      console.log('   ok: An error page for one document fails only that document; three in a row pause the download (not as a session end); “Sonraki evrakları dene” goes on.');
    }

    // =========================================================================
    // SCENARIO 22: conversion modes: every file as PDF with archives, repeating archives,
    // the documents' merged PDFs, the case merge page
    // =========================================================================
    console.log('24. Testing Scenario 22: every file as PDF, archives, repeating archives, merged PDFs, the case merge page...');
    {
      const { targetId: upId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: up } = await cdp.send('Target.attachToTarget', { targetId: upId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(up, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      const useFolder = (name) => cdp.evalInSession(up, `(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry(${JSON.stringify(name)}, { recursive: true }).catch(() => {});
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle(${JSON.stringify(name)}, { create: true }) });
        return true;
      })()`);
      const listOf = async (name) => (await cdp.evalInSession(up, opfsList(name))).map((x) => x.path);
      const readText = (name, rel) => cdp.evalInSession(up, `(async () => {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(name)});
        const parts = ${JSON.stringify(String(rel).split('/'))};
        for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
        return (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).text();
      })()`);
      const tab = await openSelCase('birlesik', '&archiveDoc=MOCK_ATT_P1_2_1:mixed,MOCK_ATT_P1_2_3:repeat&dblclick=1');
      await waitForCondition(async () => {
        const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'archive case ready');
      const run = async (settings, label) => {
        await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
        await sleep(300);
        await bringToFront(cdp, 'sel=birlesik');
        await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'START_BATCH', settings: ${JSON.stringify({ skipCompleted: true, delayMs: 220, ...settings })} })`);
        return waitRun(tab.tabId, label);
      };
      const att1 = N('MOCK_ATT_P1_2_1');
      const att3 = N('MOCK_ATT_P1_2_3');
      // Originals waiting for their merged PDF, in the extension's own file area
      const heldCount = () => cdp.evalInSession(up, `(async () => {
        try {
          const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('katip-ozgun');
          let n = 0;
          for await (const [k] of d.entries()) if (k.endsWith('.json')) n += 1;
          return n;
        } catch { return 0; }
      })()`);

      // a) Every file as PDF; an archive whose contents cannot all go in is left out as well once what
      //    could not go in has been written next to it; one that only repeats its document's files too.
      await useFolder('Donusum');
      // The page's progress card is never behind the popup: after the state is read, the card shows
      // at least those counts.
      const cardBehind = [];
      let cardSamples = 0;
      const watchCard = (async () => {
        for (let i = 0; i < 600; i++) {
          const st = await getTabState(tab.tabId);
          if (st && st.runStatus === 'RUNNING' && st.progress) {
            const p = st.progress;
            const done = (p.completed || 0) + (p.skipped || 0) + (p.failed || 0);
            const total = Math.max(done, p.total || 0);
            const card = await tab.inPage(`(() => { for (const el of document.querySelectorAll('div')) { const b = el.shadowRoot && el.shadowRoot.querySelector('#progressText b'); if (b) return b.textContent; } return null; })()`);
            const m = card && card.replace(/\./g, '').match(/(\d+)\s*\/\s*(\d+)/);
            if (m) {
              cardSamples += 1;
              if (Number(m[1]) < done || Number(m[2]) < total) cardBehind.push({ state: `${done} / ${total}`, card });
            }
          } else if (st && st.runStatus !== 'RUNNING' && cardSamples > 0) break;
          await sleep(120);
        }
      })();
      const r1 = await run({ convertMode: 'pdf', keepOriginals: false, extractArchives: 'unmerged', skipRepeatingArchives: true }, 'every file as PDF');
      await watchCard;
      assert.equal(r1.runStatus, 'COMPLETED', JSON.stringify(r1.recentLogs.slice(0, 12)));
      assert.ok(cardSamples > 0, 'The progress card was seen during the run');
      assert.deepEqual(cardBehind, [], 'The progress card shows the counts the popup shows');
      let files = await listOf('Donusum');
      const pdf1 = files.find((p) => p.includes(`-${att1}`) && p.endsWith('.pdf'));
      assert.ok(pdf1, files.join(', '));
      assert.ok(!files.some((p) => p.includes(`-${att1}`) && p.endsWith('.zip')), `The archive is covered by its PDF and the extracted file: ${files.join(', ')}`);
      assert.ok(r1.recentLogs.some((l) => /arşivin kendisi kaydedilmedi/.test(l.text)), JSON.stringify(r1.recentLogs.slice(0, 15)));
      assert.ok(files.includes(pdf1.replace(/\.pdf$/, '-001-video.mp4')), `What could not go in is extracted: ${files.join(', ')} | ${JSON.stringify(r1.recentLogs.slice(0, 15))} | ${JSON.stringify(r1.finishSummary || null)}`);
      assert.ok(!files.some((p) => p.includes(`-${att3}`) && p.endsWith('.zip')), `The repeating archive is not saved: ${files.join(', ')}`);
      const note = files.find((p) => p.includes(`-${att3}`) && p.endsWith('-yineleme.txt'));
      assert.ok(note, files.join(', '));
      assert.match(await readText('Donusum', note), /Yinelenen dosyalar:\r\n {2}- /);
      const pc1 = r1.finishSummary.pdfCopy;
      assert.deepEqual({ repeat: pc1.repeat, extracted: pc1.extracted, failed: pc1.failed }, { repeat: 1, extracted: 1, failed: 0 }, JSON.stringify(pc1));
      // The next run finds every document (PDFs, the note) and downloads nothing.
      await bringToFront(cdp, 'sel=birlesik');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
      const r1b = await waitRun(tab.tabId, 'every file as PDF, again');
      assert.equal(r1b.progress.completed, 0, JSON.stringify(r1b.progress));

      // b) Merged PDFs of the documents (main document with its attachments), linked from the index.
      await useFolder('EvrakBirlesik');
      const r2 = await run({ convertMode: 'document', skipRepeatingArchives: false }, 'documents merged');
      assert.equal(r2.runStatus, 'COMPLETED', JSON.stringify(r2.recentLogs.slice(0, 12)));
      files = await listOf('EvrakBirlesik');
      assert.ok(files.some((p) => /(^|\/|-)birlesik\.pdf$/.test(p)), `A document's merged PDF: ${files.join(', ')}`);
      assert.ok(r2.finishSummary.documentMerged && r2.finishSummary.documentMerged.made >= 1, JSON.stringify(r2.finishSummary.documentMerged));
      const dizin2 = files.find((p) => p.endsWith('/dizin.html'));
      assert.ok((await readText('EvrakBirlesik', dizin2)).includes('>Birleşik</a>'), 'The index links the merged PDF');
      // "Özgün dosyaları da kaydet" off: what is wholly in a merged PDF is not in the folder; an
      // archive whose left-out contents were extracted next to it is wholly kept (PDF + extracted
      // files) and not saved; nothing waits any more.
      assert.equal(await heldCount(), 0);
      assert.ok(files.some((p) => p.includes(`-${att1}`) && p.endsWith('-001-video.mp4')), `What could not go in is extracted: ${files.join(', ')}`);
      assert.ok(!files.some((p) => p.includes(`-${att1}`) && p.endsWith('.zip')), `The archive is covered by the PDF and the extracted file: ${files.join(', ')}`);
      assert.ok(!files.some((p) => p.includes(`-${att3}`)), `The archive wholly in the PDF is not saved: ${files.join(', ')}`);
      assert.ok(r2.recentLogs.some((l) => /klasöre ayrıca yazılmadı/.test(l.text || l.message || String(l))), JSON.stringify(r2.recentLogs.slice(0, 12)));
      // The next run finds them in the merged PDFs' lists and downloads nothing.
      await bringToFront(cdp, 'sel=birlesik');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true } })`);
      const r2b = await waitRun(tab.tabId, 'documents merged, again');
      assert.equal(r2b.progress.completed, 0, JSON.stringify(r2b.progress));

      // c) The case merge page, opened from the summary: the whole case in one PDF; the index lists it.
      const before = (await cdp.send('Target.getTargets')).targetInfos.filter((t) => t.url.includes('src/merge/merge.html')).length;
      assert.equal(before, 0);
      const { targetId: mergeId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/merge/merge.html?tabId=${tab.tabId}` });
      const { sessionId: mp } = await cdp.send('Target.attachToTarget', { targetId: mergeId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(mp, `(() => { const c = document.getElementById('optionsCard'); return Boolean(c && !c.hidden) || (document.getElementById('errorBox') && !document.getElementById('errorBox').hidden ? 'error: ' + document.getElementById('errorBox').textContent : false); })()`).then((v) => { if (typeof v === 'string') throw new Error(v); return v; }), 15000, 200, 'merge page ready').catch(async (err) => {
        const diag = await cdp.evalInSession(mp, `(() => ({ url: location.href, ready: document.readyState, ns: Boolean(globalThis.UyapDownloader), source: (document.getElementById('sourceText') || {}).textContent, error: (document.getElementById('errorBox') || {}).textContent, grant: !(document.getElementById('grantBtn') || {}).hidden, pick: !(document.getElementById('pickBtn') || {}).hidden, caseName: (document.getElementById('caseName') || {}).textContent }))()`).catch((e) => String(e));
        throw new Error(`${err.message} | ${JSON.stringify(diag)}`);
      });
      await cdp.evalInSession(mp, `document.getElementById('startBtn').click(), true`);
      const status = await waitForCondition(async () => cdp.evalInSession(mp, `(() => { const s = document.getElementById('statusText'); return s.dataset.tone ? { tone: s.dataset.tone, text: s.textContent } : null; })()`), 60000, 300, 'case merged');
      assert.equal(status.tone, 'ok', status.text);
      files = await listOf('EvrakBirlesik');
      assert.ok(files.some((p) => p.endsWith('/dava-dosyasi-birlesik.pdf')), files.join(', '));
      assert.ok((await readText('EvrakBirlesik', dizin2)).includes('Dava dosyasının birleşik PDF’i'), 'The index lists the case merge');
      // Nothing changed: it is not made again.
      await cdp.evalInSession(mp, `(document.getElementById('statusText').textContent = '', delete document.getElementById('statusText').dataset.tone, document.getElementById('startBtn').click(), true)`);
      const again = await waitForCondition(async () => cdp.evalInSession(mp, `(() => { const s = document.getElementById('statusText'); return s.dataset.tone ? s.textContent : null; })()`), 60000, 300, 'case merge again');
      assert.match(again, /zaten güncel/);
      await cdp.send('Target.closeTarget', { targetId: mergeId });
      // The documents' merged PDFs hold originals that are not in the folder: no later run makes them
      // again from what is left, although the case merged PDF lists the same files.
      const mergedHashes = () => cdp.evalInSession(up, `(async () => {
        const out = {};
        const walk = async (dir, prefix) => {
          for await (const [n, h] of dir.entries()) {
            if (h.kind === 'directory') await walk(h, prefix + n + '/');
            else if (/birlesik\\.pdf$/.test(n)) {
              const d = await crypto.subtle.digest('SHA-256', await (await h.getFile()).arrayBuffer());
              out[prefix + n] = [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
            }
          }
        };
        await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('EvrakBirlesik'), '');
        return out;
      })()`);
      const hashes = await mergedHashes();
      assert.ok(Object.keys(hashes).length >= 2, JSON.stringify(hashes));
      await bringToFront(cdp, 'sel=birlesik');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'START_BATCH', settings: { convertMode: 'document', skipCompleted: true } })`);
      const r2d = await waitRun(tab.tabId, 'documents merged, after the case merge');
      assert.equal(r2d.progress.completed, 0, JSON.stringify(r2d.progress));
      assert.deepEqual(await mergedHashes(), hashes, 'Merged PDFs are not made again without their originals');

      // b2) "Her dosyayı PDF’e çevir ve eki olan evrakları ekleriyle birleştir": documents with
      //     attachments are merged; the files of the others are saved as PDF (no UDF left).
      await useFolder('PdfVeBirlesik');
      const r2c = await run({ convertMode: 'pdfDocument', keepOriginals: false, skipRepeatingArchives: false }, 'PDF and documents merged');
      assert.equal(r2c.runStatus, 'COMPLETED', JSON.stringify(r2c.recentLogs.slice(0, 12)));
      const filesPd = await listOf('PdfVeBirlesik');
      assert.ok(filesPd.some((p) => /-birlesik\.pdf$/.test(p)), `A document's merged PDF: ${filesPd.join(', ')}`);
      assert.ok(r2c.finishSummary.documentMerged && r2c.finishSummary.documentMerged.made >= 1, JSON.stringify(r2c.finishSummary.documentMerged));
      assert.ok(r2c.finishSummary.pdfCopy && r2c.finishSummary.pdfCopy.enabled, JSON.stringify(r2c.finishSummary.pdfCopy));
      assert.ok(!filesPd.some((p) => /\.udf$/i.test(p)), `No UDF left: ${filesPd.join(', ')}`);
      assert.ok(!filesPd.some((p) => p.includes(`-${att1}`) && p.endsWith('.zip')), `The merged document's archive is covered: ${filesPd.join(', ')}`);
      assert.equal(await heldCount(), 0);

      // d) "Birleşik PDF (dava)": the merge page opens at the end of the run.
      await useFolder('DavaKipi');
      const r3 = await run({ convertMode: 'case' }, 'case mode');
      assert.equal(r3.runStatus, 'COMPLETED', JSON.stringify(r3.recentLogs.slice(0, 12)));
      const opened = await waitForCondition(async () => {
        const t = (await cdp.send('Target.getTargets')).targetInfos.find((x) => x.url.includes(`src/merge/merge.html?tabId=${tab.tabId}`));
        return t || null;
      }, 10000, 200, 'merge page opened');
      // Its originals wait for it; closing it writes them into the folder.
      assert.ok(await heldCount() > 0, 'Originals wait for the case merge');
      {
        const log = await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => l.tab === ${tab.tabId}).map((l) => l.text))`);
        assert.ok(log.some((t) => t.includes('birleşik PDF’i oluşturulana kadar eklentide bekler')), log.slice(-30).join('\n'));
        assert.ok(log.some((t) => /^İndirildi: .*\(birleşik PDF için bekliyor\)$/.test(t)), log.slice(-30).join('\n'));
      }
      // Closed once the page has taken them over (it says how many wait)
      const { sessionId: mpd } = await cdp.send('Target.attachToTarget', { targetId: opened.targetId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(mpd, "(() => { const t = document.getElementById('heldText'); return Boolean(t && !t.hidden); })()").catch(() => false), 15000, 200, 'merge page took over the waiting originals');
      await cdp.send('Target.closeTarget', { targetId: opened.targetId });
      await waitForCondition(async () => (await heldCount()) === 0, 20000, 300, 'waiting originals written after the merge page was closed');
      files = await listOf('DavaKipi');
      assert.ok(files.some((p) => p.includes(`-${att3}`)), `Written into the folder: ${files.join(', ')}`);

      // e) The case mode merged: the originals in the case PDF are dropped, the rest written.
      await useFolder('DavaOzgunsuz');
      const r4 = await run({ convertMode: 'case' }, 'case mode merged');
      assert.equal(r4.runStatus, 'COMPLETED', JSON.stringify(r4.recentLogs.slice(0, 12)));
      const opened4 = await waitForCondition(async () => {
        const t = (await cdp.send('Target.getTargets')).targetInfos.find((x) => x.url.includes(`src/merge/merge.html?tabId=${tab.tabId}`));
        return t || null;
      }, 10000, 200, 'merge page opened again');
      const { sessionId: mp4 } = await cdp.send('Target.attachToTarget', { targetId: opened4.targetId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(mp4, `(() => { const c = document.getElementById('optionsCard'); const h = document.getElementById('heldText'); return Boolean(c && !c.hidden && h && !h.hidden); })()`), 15000, 200, 'merge page ready with waiting originals');
      await cdp.evalInSession(mp4, `document.getElementById('startBtn').click(), true`);
      const status4 = await waitForCondition(async () => cdp.evalInSession(mp4, `(() => { const s = document.getElementById('statusText'); return s.dataset.tone ? { tone: s.dataset.tone, text: s.textContent } : null; })()`), 60000, 300, 'case merged from waiting originals');
      assert.equal(status4.tone, 'ok', status4.text);
      assert.equal(await heldCount(), 0);
      files = await listOf('DavaOzgunsuz');
      assert.ok(files.some((p) => p.endsWith('/dava-dosyasi-birlesik.pdf')), files.join(', '));
      assert.ok(!files.some((p) => p.includes(`-${att3}`)), `Wholly in the case PDF: not saved: ${files.join(', ')}`);
      assert.ok(files.some((p) => p.includes(`-${att1}`) && p.endsWith('-001-video.mp4')), `Not wholly in it: extracted: ${files.join(', ')}`);
      const dizin4 = files.find((p) => p.endsWith('/dizin.csv'));
      assert.match(await readText('DavaOzgunsuz', dizin4), /Birleşik PDF’te/);
      await cdp.send('Target.closeTarget', { targetId: opened4.targetId });

      // f) Later the portal lists a new document and no longer two that are only in the case PDF: the
      //    new one goes to its place among the old pages, the others keep their pages and are told.
      //    One of them was the only document outside "Tüm Evraklar": the names leave that folder out
      //    from now on, and what was saved with it is still found (nothing is downloaded again).
      const pdfNow = () => cdp.evalInSession(up, `(async () => {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle('DavaOzgunsuz');
        const parts = ${JSON.stringify(files.find((p) => p.endsWith('/dava-dosyasi-birlesik.pdf')).split('/'))};
        for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
        const file = await (await d.getFileHandle(parts[parts.length - 1])).getFile();
        const doc = await PDFLib.PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
        const { PDFName } = PDFLib;
        const titles = [];
        for (let n = doc.catalog.lookup(PDFName.of('Outlines')).lookup(PDFName.of('First')); n; n = n.lookup(PDFName.of('Next'))) titles.push(n.lookup(PDFName.of('Title')).decodeText());
        return { titles, pages: doc.getPageCount(), files: (await UyapDownloader.mergedPdf.readMergedFileList(file)).files.map((f) => f.path) };
      })()`);
      const waitMerge = async (sessionId, label) => waitForCondition(async () => cdp.evalInSession(sessionId, `(() => { const s = document.getElementById('statusText'); return s.dataset.tone ? { tone: s.dataset.tone, text: s.textContent, gone: [...document.querySelectorAll('#goneList li')].map((x) => x.textContent) } : null; })()`), 60000, 300, label);
      const pdfBefore = await pdfNow();
      const goneNo = N('MOCK_DOC_P1_1');
      assert.ok(pdfBefore.titles.some((t) => t.includes(goneNo)), pdfBefore.titles.join(' | '));
      // (The page before the reload may still answer for a moment: the new one is waited for.)
      await tab.inPage("window.__mockRevise(['MOCK_DOC_P1_1', 'MOCK_REC_ONLY']), window.__beforeReload = true, location.reload(), true");
      await waitForCondition(() => tab.inPage("typeof window.__beforeReload === 'undefined' && document.readyState === 'complete'").catch(() => false), 15000, 100, 'the page loaded again');
      await waitForCondition(async () => {
        const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'revised case ready');
      await bringToFront(cdp, 'sel=birlesik');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'START_BATCH', settings: { convertMode: 'case', keepOriginals: false, skipCompleted: true, delayMs: 220 } })`);
      const r5 = await waitRun(tab.tabId, 'case mode, the list revised');
      assert.equal(r5.runStatus, 'COMPLETED', JSON.stringify(r5.recentLogs.slice(0, 12)));
      assert.equal(r5.progress.completed, 2, `Only the new document and its attachment: ${JSON.stringify(r5.progress)}`);
      const opened5 = await waitForCondition(async () => {
        const t = (await cdp.send('Target.getTargets')).targetInfos.find((x) => x.url.includes(`src/merge/merge.html?tabId=${tab.tabId}`));
        return t || null;
      }, 10000, 200, 'merge page opened for the revised case');
      const { sessionId: mp5 } = await cdp.send('Target.attachToTarget', { targetId: opened5.targetId, flatten: true });
      // Told before anything is written
      const told = await waitForCondition(async () => cdp.evalInSession(mp5, `(() => { const a = document.getElementById('insertText'); const g = document.getElementById('goneText'); return a && !a.hidden && g && !g.hidden ? { insert: a.textContent, gone: g.textContent } : null; })()`), 15000, 200, 'what will be put in is told');
      assert.match(told.insert, /^1 yeni evrak eklenecek; birleşik PDF’in bütün bölümleri yeniden yazılacak\.$/);
      assert.match(told.gone, /2 evrak portalın evrak listesinde bulunamadı/);
      assert.ok(told.gone.includes(goneNo), told.gone);
      // The setting off for this merge: nothing is put in, and the page says so beforehand
      const offText = await cdp.evalInSession(mp5, "(() => { const b = document.getElementById('insertNewCheckbox'); b.click(); const t = document.getElementById('insertText').textContent; b.click(); return t; })()");
      assert.match(offText, /^1 yeni evrak birleşik PDF’e eklenmeyecek; klasörde/);
      await cdp.evalInSession(mp5, `document.getElementById('startBtn').click(), true`);
      const status5 = await waitMerge(mp5, 'case merged from its own pages');
      assert.equal(status5.tone, 'ok', status5.text);
      assert.match(status5.text, /1 yeni evrak tarih sırasındaki yerine eklendi\. 2 evrak portalın evrak listesinde bulunamadı/);
      assert.equal(status5.gone.length, 2, status5.gone.join(' | '));
      const pdfAfter = await pdfNow();
      const place = (no) => pdfAfter.titles.findIndex((t) => t.includes(no));
      assert.ok(place(goneNo) > 0 && place(goneNo) < place(N('MOCK_DOC_P1_2')) && place(N('MOCK_DOC_P1_2')) < place(N('MOCK_DOC_NEW_1')), pdfAfter.titles.join(' | '));
      assert.equal(pdfAfter.titles.length, pdfBefore.titles.length + 1, pdfAfter.titles.join(' | '));
      assert.ok(pdfAfter.pages > pdfBefore.pages);
      for (const p of pdfBefore.files) assert.ok(pdfAfter.files.includes(p), `Still in the PDF: ${p}`);
      files = await listOf('DavaOzgunsuz');
      assert.ok(!files.some((p) => p.endsWith('.yeni.pdf')), files.join(', '));
      assert.ok(!files.some((p) => p.includes(`-${N('MOCK_DOC_NEW_1')}`) && !p.endsWith('birlesik.pdf')), `The new document is in the PDF only: ${files.join(', ')}`);
      assert.equal(await heldCount(), 0);

      // g) One of the two is ticked to be taken out: asked first; refused, nothing changes.
      const boxes = () => cdp.evalInSession(mp5, "(() => { const b = document.getElementById('leaveOutBox'); return b.hidden ? null : [...document.querySelectorAll('#leaveOutList label')].map((x) => ({ text: x.textContent, on: x.querySelector('input').checked })); })()");
      const offered = await waitForCondition(boxes, 15000, 200, 'documents that can be taken out');
      assert.deepEqual(offered.map((x) => x.on), [false, false], 'None is ticked beforehand');
      const press = async (id) => {
        await cdp.evalInSession(mp5, "document.getElementById('statusText').textContent = '', delete document.getElementById('statusText').dataset.tone, document.getElementById('startBtn').click(), true");
        const asked = await waitForCondition(() => cdp.evalInSession(mp5, "document.getElementById('leaveOutDialog').open ? document.getElementById('leaveOutNames').textContent : ''"), 5000, 100, 'asked before taking out');
        await cdp.evalInSession(mp5, `document.getElementById('${id}').click(), true`);
        return asked;
      };
      await cdp.evalInSession(mp5, `[...document.querySelectorAll('#leaveOutList label')].find((x) => x.textContent.includes('${goneNo}')).querySelector('input').click(), true`);
      assert.ok((await press('leaveOutCancelBtn')).includes(goneNo));
      assert.equal(await cdp.evalInSession(mp5, "document.getElementById('leaveOutDialog').open || document.getElementById('startBtn').hidden"), false, 'Nothing started');
      assert.deepEqual(await pdfNow(), pdfAfter);
      await press('leaveOutOkBtn');
      const status6 = await waitMerge(mp5, 'case merged without the document taken out');
      assert.equal(status6.tone, 'ok', status6.text);
      assert.match(status6.text, /1 evrak birleşik PDF’ten çıkarıldı: /);
      assert.ok(status6.text.includes(goneNo), status6.text);
      const pdfLess = await pdfNow();
      assert.ok(!pdfLess.titles.some((t) => t.includes(goneNo)), pdfLess.titles.join(' | '));
      assert.equal(pdfLess.titles.length, pdfAfter.titles.length - 1, pdfLess.titles.join(' | '));
      assert.equal((await waitForCondition(boxes, 15000, 200, 'the other one is still offered')).length, 1);
      await cdp.send('Target.closeTarget', { targetId: opened5.targetId });

      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'UPDATE_SETTINGS', settings: { convertMode: 'none', keepOriginals: false, skipRepeatingArchives: false } })`);
      await cdp.evalInSession(up, `UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
      await cdp.send('Target.closeTarget', { targetId: upId });
      console.log('   ok: Every file as PDF with archives and repeating archives; merged PDFs of the documents; the case merge page (made once, listed in the index); the case mode opens it; originals not kept wait for the merged PDF and are written when it is closed; a new document goes into the case PDF among the old pages, those gone from the portal keep their place, are found without the “Tüm Evraklar” folder, and are taken out only when chosen.');
    }

    // =========================================================================
    // SCENARIO 23: the file types real cases have: TIFF, HTML, XLSX, e-Yazışma package,
    // UYAP evrak paketi; as PDF, merged, and without the data files
    // =========================================================================
    console.log('25. Testing Scenario 23: TIFF, HTML, XLSX, e-Yazışma package and UYAP evrak paketi as PDF and merged...');
    {
      const { targetId: upId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: up } = await cdp.send('Target.attachToTarget', { targetId: upId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(up, `Boolean(globalThis.PDFLib && globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      const useFolder = (name) => cdp.evalInSession(up, `(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry(${JSON.stringify(name)}, { recursive: true }).catch(() => {});
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle(${JSON.stringify(name)}, { create: true }) });
        return true;
      })()`);
      const listOf = async (name) => (await cdp.evalInSession(up, opfsList(name))).map((x) => x.path);
      // Page count and bookmarks ("title" indented by level) of a PDF in the folder, read with pdf-lib.
      const pdfInfo = (name, rel) => cdp.evalInSession(up, `(async () => {
        let d = await (await navigator.storage.getDirectory()).getDirectoryHandle(${JSON.stringify(name)});
        const parts = ${JSON.stringify(String(rel).split('/'))};
        for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
        const bytes = await (await (await d.getFileHandle(parts[parts.length - 1])).getFile()).arrayBuffer();
        const P = globalThis.PDFLib;
        const doc = await P.PDFDocument.load(bytes);
        const marks = [];
        const walk = (dict, level) => {
          for (let n = dict && dict.lookup(P.PDFName.of('First')); n; n = n.lookup(P.PDFName.of('Next'))) {
            marks.push('  '.repeat(level) + n.lookup(P.PDFName.of('Title')).decodeText());
            walk(n, level + 1);
          }
        };
        walk(doc.catalog.lookup(P.PDFName.of('Outlines')), 0);
        return { pages: doc.getPageCount(), marks };
      })()`);
      // A HTML main document without attachments, one with three attachments (TIFF, XLSX, a UYAP
      // package holding an e-Yazışma package and an HTML file), an e-Yazışma package on its own.
      const tab = await openSelCase('turler', '&fileDoc=MOCK_DOC_P1_1:html,MOCK_ATT_P1_2_1:tif,MOCK_ATT_P1_2_2:sheet,MOCK_ATT_P1_2_3:uyap,MOCK_REC_ONLY:eyp&dblclick=1');
      await waitForCondition(async () => {
        const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'SCAN_CURRENT_PAGE' }).then(r => r?.state).catch(() => null)`);
        return st && st.portalStatus === 'READY' && st.scanSummary && st.scanSummary.uniqueCount > 0 ? st : null;
      }, 30000, 300, 'file types case ready');
      const run = async (settings, label) => {
        await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'CLEAR_CASE_HISTORY' })`);
        await sleep(300);
        await bringToFront(cdp, 'sel=turler');
        await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'START_BATCH', settings: ${JSON.stringify({ skipCompleted: true, delayMs: 220, keepOriginals: false, includeDataFiles: false, extractArchives: 'off', skipPdfKinds: [], ...settings })} })`);
        const st = await waitRun(tab.tabId, label);
        assert.equal(st.runStatus, 'COMPLETED', `${label}: ${JSON.stringify(st.recentLogs.slice(0, 12))}`);
        return st;
      };
      /** What the folder holds for one evrak, after its number ("pdf", "zip", "-001-….eyp"). */
      const tails = (files, evrakId) => files.filter((p) => p.includes(`-${N(evrakId)}`)).map((p) => p.slice(p.indexOf(`-${N(evrakId)}`) + N(evrakId).length + 1)).sort();

      // a) Every file as PDF: the e-Yazışma package is a data file and stays as it is; the archive
      //    holding one is left out once what did not go into its PDF is next to it, whole.
      await useFolder('Turler');
      const a = await run({ convertMode: 'pdf', extractArchives: 'unmerged' }, 'file types as PDF');
      let files = await listOf('Turler');
      const seen = files.join(', ');
      assert.deepEqual(tails(files, 'MOCK_DOC_P1_1'), ['.pdf'], seen);
      assert.deepEqual(tails(files, 'MOCK_ATT_P1_2_1'), ['.pdf'], seen);
      assert.deepEqual(tails(files, 'MOCK_ATT_P1_2_2'), ['.pdf'], seen);
      assert.deepEqual(tails(files, 'MOCK_REC_ONLY'), ['-arakarar.eyp'], seen);
      const pack = tails(files, 'MOCK_ATT_P1_2_3');
      assert.equal(pack.length, 2, seen);
      assert.ok(pack.includes('.pdf') && pack.some((x) => /^-001-.*eyp.*\.eyp$/.test(x)), seen);
      const pathOf = (evrakId, ext) => files.find((p) => p.includes(`-${N(evrakId)}`) && p.endsWith(ext));
      assert.equal((await pdfInfo('Turler', pathOf('MOCK_ATT_P1_2_1', '.pdf'))).pages, 2, 'Both pages of the TIFF');
      assert.equal((await pdfInfo('Turler', pathOf('MOCK_ATT_P1_2_2', '.pdf'))).pages, 1);
      assert.equal((await pdfInfo('Turler', pathOf('MOCK_DOC_P1_1', '.pdf'))).pages, 1);
      assert.equal((await pdfInfo('Turler', pathOf('MOCK_ATT_P1_2_3', '.pdf'))).pages, 2, 'The package without the e-Yazışma package');
      assert.equal(a.finishSummary.pdfCopy.failed, 0, JSON.stringify(a.finishSummary.pdfCopy));

      // b) Documents merged, data files left out (default): the package is not wholly in the PDF, so
      //    its original is written into the folder; everything else of the document is only in the PDF.
      await useFolder('TurlerBirlesik');
      await run({ convertMode: 'document' }, 'file types merged');
      files = await listOf('TurlerBirlesik');
      assert.deepEqual(tails(files, 'MOCK_DOC_P1_1'), ['.html'], `No attachment: saved as sent: ${files.join(', ')}`);
      assert.deepEqual(tails(files, 'MOCK_ATT_P1_2_1'), [], files.join(', '));
      assert.deepEqual(tails(files, 'MOCK_ATT_P1_2_2'), [], files.join(', '));
      assert.deepEqual(tails(files, 'MOCK_ATT_P1_2_3'), ['.zip'], files.join(', '));
      const without = await pdfInfo('TurlerBirlesik', files.find((p) => p.endsWith('-birlesik.pdf')));
      assert.equal(without.pages, 6, JSON.stringify(without));
      assert.ok(without.marks.some((m) => /^\s*Ek 3 .*\(UYAP evrak paketi\)$/.test(m)), JSON.stringify(without.marks));
      assert.ok(!without.marks.some((m) => /gonderisi/.test(m)), JSON.stringify(without.marks));

      // c) Data files in the PDF as well: the e-Yazışma package's letter and attachment follow in its
      //    place, and no original of the document is left to save.
      await useFolder('TurlerVeri');
      await run({ convertMode: 'document', includeDataFiles: true }, 'file types merged with data files');
      files = await listOf('TurlerVeri');
      assert.deepEqual(tails(files, 'MOCK_ATT_P1_2_3'), [], files.join(', '));
      const withData = await pdfInfo('TurlerVeri', files.find((p) => p.endsWith('-birlesik.pdf')));
      assert.equal(withData.pages, 8, JSON.stringify(withData));
      const at = withData.marks.findIndex((m) => /gonderisi/.test(m));
      assert.ok(at > 0 && /UstYazi/.test(withData.marks[at + 1]) && /Ek_listesi/.test(withData.marks[at + 2]), JSON.stringify(withData.marks));
      // The next run finds the documents in the merged PDF and downloads nothing.
      await bringToFront(cdp, 'sel=turler');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'START_BATCH', settings: { skipCompleted: true, skipPdfKinds: [] } })`);
      const again = await waitRun(tab.tabId, 'file types merged, again');
      assert.equal(again.progress.completed, 0, JSON.stringify(again.progress));

      // d) Every file as PDF but web pages and tables: these are saved as UYAP sends them, without
      //    a warning; the settings line of the log names them.
      await useFolder('TurlerSecili');
      const d = await run({ convertMode: 'pdf', skipPdfKinds: ['html', 'table'] }, 'file types as PDF, some kinds left out');
      const picked = await listOf('TurlerSecili');
      assert.deepEqual(tails(picked, 'MOCK_DOC_P1_1'), ['.html'], picked.join(', '));
      assert.deepEqual(tails(picked, 'MOCK_ATT_P1_2_2'), ['.xlsx'], picked.join(', '));
      assert.deepEqual(tails(picked, 'MOCK_ATT_P1_2_1'), ['.pdf'], picked.join(', '));
      assert.equal(d.finishSummary.pdfCopy.failed, 0, JSON.stringify(d.finishSummary.pdfCopy));
      const dLogs = d.recentLogs.map((l) => l.message || l.text || '').join('\n');
      assert.match(dLogs, /PDF’e çevrilmeyen türler: elektronik tablolar, web sayfaları/, dLogs.slice(0, 1500));
      assert.doesNotMatch(dLogs, /PDF kopyası oluşturulamadı/, dLogs.slice(0, 1500));

      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${tab.tabId}, { type: 'UPDATE_SETTINGS', settings: { convertMode: 'none', keepOriginals: false, includeDataFiles: false, extractArchives: 'off' } })`);
      await cdp.evalInSession(up, `UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
      await cdp.send('Target.closeTarget', { targetId: upId });
      console.log('   ok: TIFF, HTML and XLSX become PDF pages; a package holding an e-Yazışma package keeps its original until that goes in as well.');
    }

    // =========================================================================
    // SCENARIO 24: a queue of cases — cases chosen from two result lists are downloaded one after
    // another into the chosen folder, each opened again from its own query
    // =========================================================================
    /**
     * “Tüm davaları listele” on a queue page: the kinds ticked (keys), the reading of the list of
     * cases in the UYAP tab (portalMark: its address), and the list shown again (label: the kinds named).
     */
    const listAllOn = (ui, portalMark) => async (keys, label) => {
      await ui(`(() => { const want = ${JSON.stringify(keys)}; const boxes = [...document.querySelectorAll('#kindList input')]; for (const b of boxes) if (!b.checked && want.includes(b.value)) b.click(); for (const b of boxes) if (b.checked && !want.includes(b.value)) b.click(); return true; })()`);
      await ui(`document.getElementById('allBtn').click(); true`);
      // The reminder of the page refresh setting when it is off: go on
      await sleep(800);
      await ui(`(() => { const h = [...document.querySelectorAll('body > *')].find((e) => e.shadowRoot && e.shadowRoot.querySelector('.card')); const b = h && [...h.shadowRoot.querySelectorAll('#r button')].find((x) => x.textContent === 'Devam et'); if (b) b.click(); return true; })()`);
      await bringToFront(cdp, portalMark);
      const runNow = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_takip_denetimi').then((s) => s.katip_takip_denetimi || null)`);
      await waitForCondition(async () => (await runNow()) !== null, 15000, 100, 'the list reading began');
      await waitForCondition(async () => (await runNow()) === null, 180000, 300, 'the list was read');
      await waitForCondition(() => ui(`document.getElementById('allBtn').disabled === false && document.getElementById('listSummary').textContent.startsWith('Dava listesi (${label};')`), 20000, 200, `the list of ${label} on the queue page`);
    };

    console.log('26. Testing Scenario 24: several cases chosen from the result lists are downloaded one after another...');
    {
      const { targetId: kqHelpId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: kqHelp } = await cdp.send('Target.attachToTarget', { targetId: kqHelpId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(kqHelp, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      await cdp.evalInSession(kqHelp, `(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry('Kuyruk', { recursive: true }).catch(() => {});
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle('Kuyruk', { create: true }) });
        return true;
      })()`);
      const kqFiles = async () => (await cdp.evalInSession(kqHelp, opfsList('Kuyruk'))).map((x) => x.path);
      const kqDocs = async (esas) => (await kqFiles()).filter((p) => p.includes(`${esas.replace('/', '-')} - `) && !isCaseOutput(p) && !/birle[sş]ik/i.test(p));

      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&multi=1&allStatus=1&locked=2023/109&dblclick=1&kq=1` });
      await sleep(900);
      const kqTab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*kq=1*' }).then(t => t[0]?.id)`);
      const kqPage = (await cdp.send('Target.attachToTarget', {
        targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('kq=1')).targetId, flatten: true
      })).sessionId;
      const inPortal = (expr) => cdp.evalInSession(kqPage, expr);
      const query = async (yargi, { closed = false, court = '' } = {}) => {
        await waitForCondition(() => inPortal(`Boolean(document.getElementById('a_15360'))`), 10000, 100, 'portal menu');
        await inPortal(`(() => { if (document.getElementById('sub_15360').style.display === 'none') document.getElementById('a_15360').click(); document.getElementById('a_12573').click(); return true; })()`);
        await sleep(500);
        await waitForCondition(() => inPortal(`Boolean(document.getElementById('yargiTuru'))`), 10000, 100, 'query page');
        await inPortal(`(() => { const s = document.getElementById('yargiTuru'); s.value = '${yargi}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
        await sleep(600);
        if (closed) {
          await inPortal(`document.querySelector('input[name="dosyaDurumu"][value="0"]').click(); true`);
          await sleep(600);
        }
        if (court) await inPortal(`(() => { const s = document.getElementById('mahkeme'); s.value = '${court}'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; })()`);
        await inPortal(`document.getElementById('btnQueryDoc').click(); true`);
        await waitForCondition(() => inPortal(`document.querySelectorAll('#dosya_listesi_result button').length > 0`), 10000, 100, 'result list');
      };

      // a) The popup offers the queue while a result list is on screen.
      await query('1');
      const { targetId: kqPopId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${kqTab}` });
      const { sessionId: kqPop } = await cdp.send('Target.attachToTarget', { targetId: kqPopId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(kqPop, `document.getElementById('multiBtn')?.hidden === false && document.getElementById('portalNoticeCard').hidden === false`), 10000, 150, '“Birden çok dava indir…” in the popup');
      await cdp.send('Target.closeTarget', { targetId: kqPopId });
      // A case opened from the list: the popup tells what its window shows, not the list behind it.
      for (const [esas, badge, text, button] of [['2023/101', 'Evrak sekmesi kapalı', 'Evrak sekmesine geçin', true], ['2023/109', 'Evraklar gösterilmiyor', 'UYAP bu davada Evrak sekmesini göstermiyor', false]]) {
        await inPortal(`(() => { Array.from(document.querySelectorAll('#dosya_listesi_result tr')).find((tr) => tr.textContent.includes('${esas}')).querySelector('button').click(); return true; })()`);
        await sleep(900);
        const { targetId: caseId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${kqTab}` });
        const { sessionId: casePop } = await cdp.send('Target.attachToTarget', { targetId: caseId, flatten: true });
        const shownNow = () => cdp.evalInSession(casePop, `({ badge: (document.getElementById('statusBadge') || {}).textContent, text: (document.getElementById('portalNoticeText') || {}).textContent, button: !(document.getElementById('activateEvrakTabBtn') || { hidden: true }).hidden })`);
        await waitForCondition(async () => (await shownNow()).badge === badge, 10000, 150, `“${badge}” in the popup`)
          .catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await shownNow())}`); });
        const now = await shownNow();
        assert.ok(now.text.includes(esas) && now.text.includes(text) && now.button === button, JSON.stringify(now));
        await cdp.send('Target.closeTarget', { targetId: caseId });
        await inPortal(`document.getElementById('mainModalCloseBtn').click(); true`);
        await sleep(500);
      }

      // b) The queue page reads the list of cases (both pages of a kind) and keeps the choice over another reading.
      const { targetId: kqUiId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/queue/queue.html?tabId=${kqTab}` });
      const { sessionId: kqUi } = await cdp.send('Target.attachToTarget', { targetId: kqUiId, flatten: true });
      const ui = (expr) => cdp.evalInSession(kqUi, expr);
      await bringToFront(cdp, 'kq=1');
      const rowsShown = () => ui(`Array.from(document.querySelectorAll('#caseList tr')).map((r) => r.textContent)`);
      const listAll = listAllOn(ui, 'kq=1');
      await waitForCondition(() => ui(`Boolean(document.getElementById('allBtn')) && document.querySelectorAll('#kindList input').length > 0`), 10000, 200, 'the queue page');
      await listAll(['1'], 'Hukuk');
      const listed = await rowsShown();
      assert.equal(listed.length, 13, `14 records, one case listed for two roles:\n${listed.join('\n')}`);
      assert.ok(listed.some((t) => t.includes('2023/101') && t.includes('Davacı, Müdahil')), listed.join('\n'));
      assert.ok(listed.some((t) => t.includes('01/02/2024')), 'A cell with its own sort value is read');
      assert.equal(await ui(`document.getElementById('listWarn').hidden`), true);
      // 2023/104 goes away from now on: the queue does not find it when it opens it again.
      await inPortal(`sessionStorage.setItem('mockGone', '2023/104'); true`);
      const pick = (esas, nth = 0) => ui(`(() => {
        const r = Array.from(document.querySelectorAll('#caseList tr')).filter((x) => x.children[3].textContent === '${esas}')[${nth}];
        r.querySelector('input').click();
        return r.querySelector('input').checked;
      })()`);
      const bar = () => ui(`({ text: document.getElementById('selectedText').textContent, disabled: document.getElementById('startBtn').disabled, clash: document.getElementById('clashNote').hidden ? '' : document.getElementById('clashNote').textContent })`);
      // Two kinds of file with the same number and court share a folder name: they are not queued together.
      await pick('2023/105', 0);
      await pick('2023/105', 1);
      let b = await bar();
      assert.ok(b.disabled && b.clash.includes('2023-105 - Örnek 1. Asliye Hukuk Mahkemesi'), JSON.stringify(b));
      await pick('2023/105', 0);
      await pick('2023/105', 1);
      for (const esas of ['2023/101', '2023/102', '2023/103', '2023/109', '2023/104']) assert.equal(await pick(esas), true);
      b = await bar();
      assert.deepEqual([b.text, b.disabled, b.clash], ['5 dava seçildi', false, '']);
      // Enter in the search box (which sends the form) keeps the page and the choice.
      await ui(`document.getElementById('filters').requestSubmit(); true`);
      await sleep(700);
      assert.deepEqual([(await bar()).text, await ui(`location.search`)], ['5 dava seçildi', `?tabId=${kqTab}`]);

      // The second reading (Ceza: an open and two closed cases) is read without the page's own table data.
      await inPortal(`sessionStorage.setItem('mockNoListApi', '1'); window.__mockNoListApi = true; true`);
      await listAll(['0'], 'Ceza');
      await waitForCondition(async () => { const r = await rowsShown(); return r.length === 3 && r.some((t) => t.includes('2021/6')); }, 30000, 200, 'second list');
      await inPortal(`sessionStorage.removeItem('mockNoListApi'); window.__mockNoListApi = false; true`);
      await pick('2021/6');
      assert.equal((await bar()).text, '6 dava seçildi');
      assert.equal(await ui(`document.querySelectorAll('#otherList tr').length`), 5);
      // The order of the download: dragged, and moved with Alt+↑ while a row has the focus.
      // (each case by the portal's full title; compared here by its esas no)
      const namesNow = () => ui(`Array.from(document.querySelectorAll('#orderList .queue-name')).map((x) => x.textContent.split(' · ')[0])`);
      const orderNow = async () => (await namesNow()).map((t) => t.split(' - ')[0]);
      assert.deepEqual((await namesNow())[0], '2023/101 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası', 'the full title, not shortened');
      assert.deepEqual(await orderNow(), ['2023/101', '2023/102', '2023/103', '2023/109', '2023/104', '2021/6']);
      await ui(`(() => {
        const rows = Array.from(document.querySelectorAll('#orderList li'));
        const by = (no) => rows.find((r) => r.textContent.includes(no));
        const from = by('2021/6');
        const to = by('2023/104');
        const dt = new DataTransfer();
        from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
        const y = to.getBoundingClientRect().top + 1;
        to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: y }));
        to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: y }));
        from.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
        return true;
      })()`);
      assert.deepEqual(await orderNow(), ['2023/101', '2023/102', '2023/103', '2023/109', '2021/6', '2023/104']);
      await ui(`(() => {
        const row = Array.from(document.querySelectorAll('#orderList li')).find((r) => r.textContent.includes('2021/6'));
        row.focus();
        row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true }));
        return document.activeElement && document.activeElement.textContent.includes('2021/6');
      })()`).then((kept) => assert.equal(kept, true, 'The moved row keeps the focus'));
      assert.deepEqual(await orderNow(), ['2023/101', '2023/102', '2023/103', '2021/6', '2023/109', '2023/104']);

      // c) The queue runs; the first case is put at the end while it is downloaded, then a pause.
      const queueOf = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_dava_kuyrugu').then((s) => s.katip_dava_kuyrugu || null)`);
      const queueWhen = (test, label, ms = 60000) => waitForCondition(async () => { const q = await queueOf(); return q && test(q) ? q : null; }, ms, 150, label)
        .catch(async (err) => {
          const st = await getTabState(kqTab);
          throw new Error(`${err.message}\n${JSON.stringify({ queue: await queueOf(), status: st && st.runStatus, action: st && st.currentActionText, logs: st && st.recentLogs.slice(0, 15).map((l) => l.text) }, null, 1)}`);
        });
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kqTab}, { type: 'UPDATE_SETTINGS', settings: ${JSON.stringify({ skipCompleted: true, delayMs: 700, maxConcurrency: 1, pageRefresh: true, convertMode: 'none' })} })`);
      await ui(`document.getElementById('startBtn').click(); true`);
      await queueWhen((q) => q.cases[0].status === 'running', 'first case under way');
      await bringToFront(cdp, 'kq=1');
      await waitForCondition(async () => { const st = await getTabState(kqTab); return st && st.progress && st.progress.completed >= 1; }, 40000, 100, 'first document of the first case');
      await waitForCondition(() => ui(`!document.getElementById('deferBtn').hidden`), 10000, 100, '“Bu davayı en sona bırak”');
      await ui(`document.getElementById('deferBtn').click(); true`);
      const deferred = await queueWhen((q) => q.cases[q.cases.length - 1].partial, 'first case at the end');
      assert.equal(deferred.state, 'running');
      await queueWhen((q) => q.cases.some((c) => c.status === 'running'), 'next case under way');
      await waitForCondition(() => ui(`!document.getElementById('pauseBtn').hidden`), 10000, 100, '“Duraklat”');
      await ui(`document.getElementById('pauseBtn').click(); true`);
      await queueWhen((q) => q.state === 'paused' && q.pauseReason === 'USER', 'queue paused');
      await waitForCondition(() => ui(`!document.getElementById('resumeBtn').hidden`), 10000, 100, '“Devam et”');
      await sleep(1200);
      // Waiting cases are put in another order while the queue is paused; the case under way is not
      // movable, and the list has no “En sona bırak” any more.
      const movable = () => ui(`Array.from(document.querySelectorAll('#queueList .queue-item[data-movable="true"] .queue-name')).map((x) => x.textContent.split(' · ')[0].split(' - ')[0])`);
      const movBefore = await movable();
      assert.ok(movBefore.length > 1 && movBefore.includes('2023/104'), JSON.stringify(movBefore));
      assert.equal(await ui(`Array.from(document.querySelectorAll('#queueList button')).some((x) => x.textContent === 'En sona bırak')`), false);
      assert.equal(await ui(`document.querySelector('#queueList .queue-item[data-status="running"]')?.dataset.movable || ''`), '');
      const down = movBefore.indexOf('2023/104') < movBefore.length - 1;
      await ui(`(() => {
        const row = Array.from(document.querySelectorAll('#queueList .queue-item')).find((x) => x.querySelector('.queue-name').textContent.startsWith('2023/104'));
        row.focus();
        row.dispatchEvent(new KeyboardEvent('keydown', { key: '${down ? 'ArrowDown' : 'ArrowUp'}', altKey: true, bubbles: true }));
        return true;
      })()`);
      const expected = [...movBefore];
      const at = expected.indexOf('2023/104');
      expected.splice(at, 1);
      expected.splice(at + (down ? 1 : -1), 0, '2023/104');
      await waitForCondition(async () => JSON.stringify(await movable()) === JSON.stringify(expected), 10000, 150, 'the new order on the queue page')
        .catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify({ before: movBefore, now: await movable() })}`); });
      await ui(`document.getElementById('resumeBtn').click(); true`);

      const done = await queueWhen((q) => q.state === 'done', 'queue finished', 150000);
      const kqText = JSON.stringify(done);
      assert.ok(!/Örnek|2023\/|2021\/6|MOCK_/.test(kqText), `No case name and no evrak_id in the queue's record:\n${kqText}`);
      const statusByCase = async () => Object.fromEntries((await waitForCondition(() => ui(`(() => {
        const li = Array.from(document.querySelectorAll('#queueList .queue-item'));
        return li.length ? li.map((x) => [x.querySelector('.queue-name').textContent.split(' · ')[0].split(' - ')[0], x.querySelector('.badge').textContent]) : null;
      })()`), 10000, 150, 'queue list')).map((x) => x));
      await waitForCondition(() => ui(`document.getElementById('queueStatus').textContent.startsWith('Bitti')`), 10000, 150, 'queue page shows the end');
      assert.deepEqual(await statusByCase(), {
        '2023/102': 'Evrak yok', '2023/103': 'Tamamlandı', '2023/109': 'Evraklar gösterilmiyor', '2023/104': 'İndirilemedi', '2021/6': 'Tamamlandı', '2023/101': 'Tamamlandı'
      }, JSON.stringify(done.cases, null, 1));
      assert.ok(done.cases.find((c) => c.status === 'failed').error.includes('bulunamadı'), kqText);
      // A case whose Evrak tab the portal hides: told under its name, not as a changed portal, and
      // the hidden tab was never pressed.
      const lockedLog = await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => l.c.startsWith('2023/109 - ') || (l.tab === ${kqTab} && /beklenen yapıda değil|Dava kuyruğu bitti/.test(l.text))).map((l) => l.text))`);
      assert.ok(lockedLog.some((t) => t.startsWith('UYAP bu davada Evrak sekmesini göstermiyor')), lockedLog.join('\n'));
      assert.ok(!lockedLog.some((t) => t.includes('beklenen yapıda değil')), lockedLog.join('\n'));
      assert.ok(lockedLog.some((t) => t.includes('1 tanesinin evraklarını UYAP göstermiyor')), lockedLog.join('\n'));
      assert.equal(await inPortal(`sessionStorage.getItem('mockHiddenTabPressed')`), null, 'The hidden tab is never pressed');
      assert.equal((await kqDocs('2023/101')).length, 2, (await kqFiles()).join('\n'));
      assert.equal((await kqDocs('2023/103')).length, 3, `The tree repeated on page 2 is not downloaded again:\n${(await kqFiles()).join('\n')}`);
      assert.equal((await kqDocs('2021/6')).length, 2);
      const kqIndexes = (await kqFiles()).filter((p) => p.endsWith('dizin.html'));
      assert.equal(kqIndexes.length, 3, kqIndexes.join('\n'));

      // d) Retry of the case that was not found; stopping keeps it, “sürdür” goes on with it.
      await ui(`document.getElementById('retryBtn').click(); true`);
      await queueWhen((q) => q.state === 'running' && q.cases.some((c) => c.status === 'running'), 'retry under way');
      await waitForCondition(() => ui(`!document.getElementById('stopBtn').hidden`), 10000, 100, '“Kuyruğu durdur”');
      // The work is told in the menu; stopping is asked about first, with “Vazgeç” in focus
      await waitForCondition(() => ui(`(() => { const s = document.getElementById('katipWorkStrip'); return !s.hidden && s.textContent.includes('Birden çok dava'); })()`), 5000, 100, 'the queue in the strip of the menu');
      await ui(`document.getElementById('stopBtn').click(); true`);
      const stopAsk = await waitForCondition(() => ui(`(() => { const d = document.querySelector('dialog.work-dialog[open]'); return d ? { title: d.querySelector('h2').textContent, focus: document.activeElement.textContent } : null; })()`), 5000, 50, 'the question before stopping');
      assert.deepEqual(stopAsk, { title: 'Kuyruk durdurulsun mu?', focus: 'Vazgeç' });
      assert.notEqual((await queueOf()).state, 'stopped', 'nothing is stopped before the answer');
      await ui(`document.querySelector('dialog.work-dialog [data-answer="yes"]').click(); true`);
      const stopped = await queueWhen((q) => q.state === 'stopped', 'queue stopped');
      assert.equal(stopped.cases.filter((c) => c.status === 'waiting').length, 1);
      await waitForCondition(() => cdp.evalInSession(swSession, `readLog().then((r) => r.lines.some((l) => l.text === 'Dava kuyruğu durduruldu; 1 dava bekliyor.'))`), 10000, 100, 'the stop in the log');
      await waitForCondition(() => ui(`!document.getElementById('resumeBtn').hidden && document.getElementById('resumeBtn').textContent.startsWith('Kalan 1')`), 10000, 100, 'remaining case can be gone on with');
      await ui(`document.getElementById('resumeBtn').click(); true`);
      const again = await queueWhen((q) => q.state === 'done', 'queue finished again', 90000);
      assert.equal(again.cases.filter((c) => c.status === 'failed').length, 1);
      await waitForCondition(() => ui(`!document.getElementById('clearBtn').hidden`), 10000, 100, '“Kuyruk listesini kaldır”');
      await ui(`document.getElementById('clearBtn').click(); true`);
      await waitForCondition(async () => (await queueOf()) === null, 5000, 100, 'record removed');

      // e) “Dava dosyasının tamamını birleştir”: the merge page of each case starts by itself, the
      //    queue waits for it, and the page closes when it is done.
      await listAll(['1'], 'Hukuk');
      await waitForCondition(async () => (await rowsShown()).length === 12, 30000, 200, 'list without the case that is gone');
      await pick('2023/106');
      await pick('2023/107');
      // The settings are on this page too: one line until opened; what is chosen is stored at once.
      const storedSettings = () => cdp.evalInSession(swSession, `chrome.storage.local.get(UyapDownloader.STORAGE_KEYS.SETTINGS).then((s) => s[UyapDownloader.STORAGE_KEYS.SETTINGS])`);
      assert.equal(await ui(`document.getElementById('settingsBlock').open`), false);
      assert.ok((await ui(`document.getElementById('settingsText').textContent`)).startsWith('İndirme yeri: “Kuyruk” · Klasör yapısı: '), await ui(`document.getElementById('settingsText').textContent`));
      const before = await storedSettings();
      await ui(`(() => {
        document.getElementById('settingsBlock').open = true;
        document.querySelector('input[name="convertMode"][value="case"]').click();
        document.querySelector('input[name="extractArchives"][value="unmerged"]').click();
        const d = document.getElementById('delayInput'); d.value = '250'; d.dispatchEvent(new Event('change'));
        return true;
      })()`);
      assert.equal(await ui(`Boolean(document.getElementById('delayInput').closest('#moreSettings') || document.getElementById('concurrencySelect').closest('#moreSettings'))`), false, 'The pace is shown without opening another block');
      // The opened form is far longer than the window: the column beside the list goes with the page
      // (scrolled in itself, it also overflowed sideways by the width its scroll bar took).
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, kqUi);
      const sideOf = () => ui(`(() => { const s = document.querySelector('.split-side'); const cs = getComputedStyle(s); return { two: getComputedStyle(document.querySelector('.split')).gridTemplateColumns.split(' ').length, cw: s.clientWidth, sw: s.scrollWidth, ch: s.clientHeight, sh: s.scrollHeight, pos: cs.position, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth }; })()`);
      const sideOpen = await sideOf();
      assert.equal(sideOpen.two, 2, 'the list and the column side by side');
      assert.deepEqual([sideOpen.pos, sideOpen.sw <= sideOpen.cw, sideOpen.sh <= sideOpen.ch, sideOpen.wide <= 0], ['static', true, true, true], JSON.stringify(sideOpen));
      await ui(`document.getElementById('settingsBlock').open = false; true`);
      const sideShut = await sideOf();
      assert.deepEqual([sideShut.pos, sideShut.sw <= sideShut.cw], ['sticky', true], JSON.stringify(sideShut));
      await ui(`document.getElementById('settingsBlock').open = true; true`);
      await cdp.send('Emulation.clearDeviceMetricsOverride', {}, kqUi);
      await waitForCondition(async () => { const s = await storedSettings(); return s.convertMode === 'case' && s.delayMs === 250 && s.extractArchives === 'unmerged'; }, 5000, 100, 'settings chosen on the queue page stored');
      assert.deepEqual(await storedSettings(), { ...before, convertMode: 'case', delayMs: 250, extractArchives: 'unmerged' }, 'Nothing else changed');
      assert.ok((await ui(`document.getElementById('settingsText').textContent`)).includes('birleştir'));
      // The user stays on the queue page: the UYAP tab is hidden from the first case to the last.
      await cdp.send('Target.activateTarget', { targetId: kqUiId });
      await ui(`document.getElementById('startBtn').click(); true`);
      // Meanwhile the page tells the case under way in detail.
      const now = await waitForCondition(() => ui(`(() => {
        const t = (id) => document.getElementById(id).textContent;
        return !document.getElementById('nowBlock').hidden && /\\d+ indirildi/.test(t('nowStats')) && document.querySelectorAll('#nowLogList li').length > 0
          ? { title: t('nowTitle'), count: t('nowCount'), action: t('queueNow') } : null;
      })()`), 60000, 100, 'details of the case under way');
      assert.deepEqual(await ui(`({ locked: document.querySelector('input[name="convertMode"]').disabled && document.getElementById('delayInput').disabled && document.getElementById('changeLocationBtn').disabled, mode: document.querySelector('input[name="convertMode"]:checked').value, note: document.getElementById('settingsNote').textContent.startsWith('Kuyruk, başlatıldığı') })`),
        { locked: true, mode: 'case', note: true }, 'A queue under way shows its settings, locked');
      // Another choice stored meanwhile is for later downloads: the merge pages of this queue as well
      // go on with what it was started with.
      const putSetting = (change) => cdp.evalInSession(swSession, `(async () => { const k = UyapDownloader.STORAGE_KEYS.SETTINGS; const s = (await chrome.storage.local.get(k))[k]; await chrome.storage.local.set({ [k]: { ...s, ...${JSON.stringify(change)} } }); return true; })()`);
      await putSetting({ extractArchives: 'off' });
      // the case by the portal's full title (not shortened)
      assert.ok(/^2023\/10[67] - Örnek [12]\. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası$/.test(now.title) && /evrak · %\d+$/.test(now.count), JSON.stringify(now));
      const merged = await queueWhen((q) => q.state === 'done', 'queue with merged PDFs finished', 150000);
      assert.equal(await inPortal('document.hidden'), true, 'The UYAP tab was never brought to the front');
      assert.deepEqual(merged.cases.map((c) => [c.status, c.merge && c.merge.ok]), [['done', true], ['done', true]], JSON.stringify(merged.cases, null, 1));
      const kqMerged = (await kqFiles()).filter((p) => /birle[sş]ik/i.test(p) && p.endsWith('.pdf'));
      assert.equal(kqMerged.length, 2, (await kqFiles()).join('\n'));
      await waitForCondition(async () => !(await cdp.send('Target.getTargets')).targetInfos.some((t) => t.url.includes('/merge/merge.html') && t.url.includes('kuyruk=')), 10000, 200, 'merge pages closed');
      const toldSettings = await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => /^2023\\/10[67] - /.test(l.c) && l.text.includes('yarlar')).map((l) => l.text))`);
      assert.deepEqual([toldSettings.filter((t) => t.startsWith('Bu indirmede uygulanan ayarlar (kuyruğun başladığı ayarlar): ')).length, toldSettings.filter((t) => t.startsWith('Dava dosyasının birleşik PDF’i oluşturuluyor. Uygulanan ayarlar: ')).length], [2, 2], toldSettings.join('\n'));
      assert.ok(toldSettings.every((t) => t.includes('arşiv içeriği: yalnızca PDF’e eklenemeyenler çıkarılır')), toldSettings.join('\n'));
      await putSetting({ extractArchives: 'unmerged' });
      // log.txt in each case folder: the case's own lines only, the merge page's as well
      const caseLogOf = (esas, file = 'log.txt') => cdp.evalInSession(kqHelp, `(async () => {
        const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('Kuyruk');
        for await (const [name, h] of top.entries()) {
          if (h.kind !== 'directory' || !name.startsWith('${esas.replace('/', '-')} - ')) continue;
          try { return await (await (await h.getFileHandle('${file}')).getFile()).text(); } catch { return ''; }
        }
        return null;
      })()`);
      for (const [esas, other] of [['2023/106', '2023/107'], ['2023/107', '2023/106']]) {
        const text = await waitForCondition(async () => { const t = await caseLogOf(esas); return t && t.includes('Birleşik PDF kaydedildi') ? t : null; }, 10000, 200, `log.txt of ${esas}`);
        assert.ok(text.startsWith(`Kâtip · İşlem kaydı · Dava dosyası: ${esas} - `), text);
        for (const part of ['Toplu indirme başlatıldı: ', 'Bu indirmede uygulanan ayarlar (kuyruğun başladığı ayarlar): ', 'İndirildi: ', 'Tüm evraklar tamamlandı!', 'Dava dosyasının birleşik PDF’i oluşturuluyor.']) assert.equal(text.split(part).length, part === 'İndirildi: ' ? 3 : 2, `${part}\n${text}`);
        assert.ok(!text.includes(other) && !text.includes('Dava kuyruğu b'), text);
      }

      // The settings stay as they were chosen, also in a popup opened over another tab than UYAP's;
      // a change made there touches nothing else.
      {
        await waitForCondition(() => ui(`!document.querySelector('input[name="convertMode"]').disabled`), 10000, 100, 'settings unlocked after the queue');
        const { targetId: offId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html` });
        const { sessionId: off } = await cdp.send('Target.attachToTarget', { targetId: offId, flatten: true });
        const inOff = (expr) => cdp.evalInSession(off, expr);
        await waitForCondition(() => inOff(`document.getElementById('portalNoticeCard')?.hidden === false && document.querySelector('input[name="convertMode"]:checked')?.value === 'case'`), 10000, 100, 'stored settings in a popup without a UYAP tab');
        const had = await storedSettings();
        await inOff(`document.querySelector('input[name="attachmentLayout"][value="perDocument"]').click(); true`);
        await waitForCondition(async () => (await storedSettings()).attachmentLayout === 'perDocument', 5000, 100, 'change stored');
        assert.deepEqual(await storedSettings(), { ...had, attachmentLayout: 'perDocument' });
        await waitForCondition(() => ui(`document.querySelector('input[name="attachmentLayout"]:checked').value === 'perDocument'`), 5000, 100, 'the queue page follows');
        await inOff(`document.querySelector('input[name="attachmentLayout"][value="${had.attachmentLayout}"]').click(); true`);
        await waitForCondition(async () => (await storedSettings()).attachmentLayout === had.attachmentLayout, 5000, 100, 'changed back');
        assert.equal(await inOff(`document.getElementById('historyBlock').hidden`), true, 'No history to reset without an open case');
        assert.equal(await inOff(`document.getElementById('logsSection').hidden`), false, 'The log can be opened from here');
        await cdp.send('Target.closeTarget', { targetId: offId });
      }

      // The log of every case is kept after the queue has ended and the page was reloaded.
      {
        const { targetId: logId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/log/log.html` });
        const { sessionId: logPg } = await cdp.send('Target.attachToTarget', { targetId: logId, flatten: true });
        const cases = await waitForCondition(() => cdp.evalInSession(logPg, `(() => { const o = Array.from(document.getElementById('caseSelect')?.options || []).map((x) => x.value); return o.length > 2 ? o : null; })()`), 10000, 100, 'cases in the log');
        for (const esas of ['2023/101', '2023/103', '2021/6', '2023/106', '2023/107']) assert.ok(cases.some((c) => c.startsWith(`${esas} - `)), `${esas} in ${cases.join(', ')}`);
        const one = cases.find((c) => c.startsWith('2023/106'));
        await cdp.evalInSession(logPg, `(() => { const s = document.getElementById('caseSelect'); s.value = ${JSON.stringify(one)}; s.dispatchEvent(new Event('change')); return true; })()`);
        await waitForCondition(() => cdp.evalInSession(logPg, `(() => { const r = Array.from(document.querySelectorAll('#logList tr')); return r.length > 0 && r.every((x) => x.cells[1].textContent === ${JSON.stringify(one)}); })()`), 10000, 100, 'the lines of the chosen case');
        const linesOf = await cdp.evalInSession(logPg, `Array.from(document.querySelectorAll('#logList tr')).map((l) => l.textContent)`);
        const row = await cdp.evalInSession(logPg, `({ head: Array.from(document.querySelectorAll('.log th')).map((x) => x.textContent), cells: Array.from(document.querySelector('#logList tr').cells).map((x) => x.textContent) })`);
        assert.deepEqual(row.head, ['Tarih ve saat', 'Dava', 'Açıklama']);
        assert.ok(row.cells.length === 3 && /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$/.test(row.cells[0]) && row.cells[1] === one, JSON.stringify(row));
        assert.ok(linesOf.length > 2 && linesOf.some((t) => t.includes('Toplu indirme başlatıldı: 2023/106')) && !linesOf.some((t) => t.includes('2023/107')), linesOf.join('\n'));
        // Nothing of it can be read on the disk; a line added comes to the open page
        assert.equal(await cdp.evalInSession(swSession, `folderStore.personalEntries('isl:').then((e) => e.length > 0 && e.every((x) => x.value.e.enc === 1) && !/Asliye|başlatıldı|2023/.test(JSON.stringify(e)))`), true, 'the log is sealed on the disk');
        await cdp.evalInSession(swSession, `appendLog([{ ts: Date.now(), level: 'info', text: 'sonradan gelen satır', c: ${JSON.stringify(one)} }]).then(() => true)`);
        await waitForCondition(() => cdp.evalInSession(logPg, `document.querySelector('#logList tr:last-child').textContent.includes('sonradan gelen satır')`), 10000, 100, 'the new line on the page');
        await cdp.send('Target.closeTarget', { targetId: logId });
      }

      // The last case's card leaves the popup with its window, and comes back with it.
      {
        const { targetId: cardId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${kqTab}` });
        const { sessionId: card } = await cdp.send('Target.attachToTarget', { targetId: cardId, flatten: true });
        await waitForCondition(() => cdp.evalInSession(card, `Boolean(document.getElementById('lastRunText'))`), 10000, 100, 'popup page');
        const shown = () => cdp.evalInSession(card, `({ card: !document.getElementById('caseCard').hidden, summary: !document.getElementById('finishSummary').hidden, last: document.getElementById('lastRunText').hidden ? '' : document.getElementById('lastRunText').textContent })`);
        const cardWhen = (test, label) => waitForCondition(async () => { const x = await shown(); return test(x) ? x : null; }, 15000, 150, label)
          .catch(async (err) => { throw new Error(`${err.message} ${JSON.stringify(await shown())}`); });
        await cardWhen((x) => x.card && x.summary, 'summary of the last case');
        await inPortal(`document.getElementById('mainModalCloseBtn').click(); true`);
        // Resetting the history asks first, and is there for an open case only.
        const histories = () => cdp.evalInSession(swSession, `Promise.all([knownDocs.raw(), chrome.storage.local.get(UyapDownloader.STORAGE_KEYS.COMPLETED_INDEX)]).then((s) => JSON.stringify(s))`);
        const history = await histories();
        const gone = await cardWhen((x) => !x.card && !x.summary, 'no card once the case window is closed');
        assert.equal(await cdp.evalInSession(card, `document.getElementById('historyBlock').hidden`), true);
        const refused = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kqTab}, { type: 'CLEAR_CASE_HISTORY' })`);
        assert.ok(refused && refused.ok === false && refused.error.includes('hiçbir indirme geçmişi silinmedi'), JSON.stringify(refused));
        assert.equal(await histories(), history, 'The history of the closed case is untouched');
        assert.ok(gone.last.startsWith('Son indirme: 2023/10'), JSON.stringify(gone));
        const esas = gone.last.match(/2023\/10\d/)[0];
        await inPortal(`Array.from(document.querySelectorAll('#dosya_listesi_result tr')).find((r) => r.textContent.includes('${esas}')).querySelector('button').click(); true`);
        // The portal opens the window on its first tab.
        await waitForCondition(() => cdp.evalInSession(card, `!document.getElementById('activateEvrakTabBtn').hidden`), 15000, 150, '“Evrak sekmesini aç”');
        assert.ok(await cdp.evalInSession(card, `!document.getElementById('historyBlock').hidden && document.getElementById('historyCase').textContent.includes('${esas}')`), 'The history can be reset without opening the Evrak tab');
        await cdp.evalInSession(card, `document.getElementById('activateEvrakTabBtn').click(); true`);
        await cardWhen((x) => x.card && x.summary, 'the card is back with the same case');
        await cdp.evalInSession(card, `document.getElementById('clearHistoryBtn').click(); true`);
        const asked = await cdp.evalInSession(card, `({ open: !document.getElementById('historyConfirm').hidden, title: document.getElementById('historyConfirmTitle').textContent, effect: document.getElementById('historyEffect').textContent })`);
        assert.ok(asked.open && asked.title.includes(esas) && asked.effect.includes('seçilen klasörde dosyası bulunan evraklar yine atlanır'), JSON.stringify(asked));
        await cdp.evalInSession(card, `document.getElementById('historyNoBtn').click(); true`);
        assert.equal(await histories(), history, 'Nothing goes without the confirmation');
        await cdp.evalInSession(card, RESET_HISTORY);
        await waitForCondition(() => cdp.evalInSession(card, `!document.getElementById('historyDone').hidden`), 10000, 100, 'the result is told');
        assert.notEqual(await histories(), history);
        // Another case opened in the same page, also before the closing of this one is noticed: the
        // portal leaves aria-expanded="true" on the Evrak tab, and it is not taken for an open tab.
        const openRow = (no) => inPortal(`Array.from(document.querySelectorAll('#dosya_listesi_result tr')).find((r) => r.textContent.includes('${no}')).querySelector('button').click(); true`);
        for (const no of ['2023/101', '2023/103']) {
          await inPortal(`document.getElementById('mainModalCloseBtn').click(); true`);
          await openRow(no);
          assert.equal(await inPortal(`document.getElementById('linkEvrakTab').getAttribute('aria-expanded')`), 'true');
          await waitForCondition(() => cdp.evalInSession(card, `!document.getElementById('activateEvrakTabBtn').hidden && !document.getElementById('historyBlock').hidden && document.getElementById('historyCase').textContent.includes('${no}')`), 12000, 150, `“Evrak sekmesini aç” and the history for ${no}`);
          await cdp.evalInSession(card, `document.getElementById('activateEvrakTabBtn').click(); true`);
          await cardWhen((x) => x.card, `card of ${no}`);
        }
        await cdp.send('Target.closeTarget', { targetId: cardId });
      }

      // e2) A case whose originals wait for the merged PDF is interrupted by a session end: they keep
      //     waiting and only the merged PDF is in the folder at the end.
      {
        const held = () => cdp.evalInSession(swSession, `UyapDownloader.heldOriginals.list().then((l) => l.length)`);
        await waitForCondition(() => ui(`!document.getElementById('clearBtn').hidden`), 10000, 100, 'queue can be removed');
        await ui(`document.getElementById('clearBtn').click(); true`);
        const again2 = (extra) => `${baseUrl}?portal=1&multi=1&gone=2023/104&dblclick=1&kq=1${extra}`;
        await cdp.send('Page.navigate', { url: again2('&sessionExpireAfter=1') }, kqPage);
        await sleep(1200);
        await listAll(['1'], 'Hukuk');
        await waitForCondition(async () => (await rowsShown()).length === 12, 30000, 200, 'list for the interrupted case');
        await pick('2023/110');
        // The user has moved the log of another case into this case's folder.
        const strayLog = await caseLogOf('2023/106');
        await cdp.evalInSession(kqHelp, `(async () => {
          const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('Kuyruk');
          const d = await top.getDirectoryHandle('2023-110 - Örnek 2. Asliye Hukuk Mahkemesi', { create: true });
          const w = await (await d.getFileHandle('log.txt', { create: true })).createWritable();
          await w.write(${JSON.stringify(strayLog)}); await w.close(); return true;
        })()`);
        await ui(`document.getElementById('startBtn').click(); true`);
        await bringToFront(cdp, 'kq=1');
        await queueWhen((q) => q.state === 'paused' && q.pauseReason === 'SESSION_EXPIRED', 'session ended during the case');
        assert.equal(await held(), 1);
        const told = await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.slice(-12).map((l) => l.text))`);
        assert.ok(told.some((t) => t.startsWith('Portalın o andaki durumu (oturum sona erdi): adres: /main/vatandas/index.jsp')), told.join('\n'));
        await cdp.send('Page.navigate', { url: again2('') }, kqPage);
        await sleep(1500);
        await waitForCondition(() => ui(`document.getElementById('resumeBtn').textContent === 'Giriş yaptım, devam et'`), 10000, 100, 'resume button');
        await ui(`document.getElementById('resumeBtn').click(); true`);
        const ended = await queueWhen((q) => q.state === 'done', 'interrupted case finished', 90000);
        assert.deepEqual(ended.cases.map((c) => [c.status, c.merge && c.merge.ok]), [['done', true]], JSON.stringify(ended.cases));
        assert.deepEqual(await kqDocs('2023/110'), [], 'No original next to the merged PDF');
        assert.equal((await kqFiles()).filter((p) => p.includes('2023-110 - ') && /birle[sş]ik/i.test(p)).length, 1, (await kqFiles()).join('\n'));
        assert.equal(await held(), 0);
        // Interrupted and gone on with: one log.txt, added to
        const text = await waitForCondition(async () => { const t = await caseLogOf('2023/110', 'log-2.txt'); return t && t.includes('Birleşik PDF kaydedildi') ? t : null; }, 10000, 200, 'log.txt of the interrupted case');
        assert.equal(text.split('\r\n').filter((l) => l.startsWith('Kâtip · İşlem kaydı · Dava dosyası: 2023/110 - ')).length, 2, `Each run begins with the case's name\n${text}`);
        assert.ok(!text.includes('2023/107') && text.includes('Dosyaya dokunulmadı; bu davanın kaydı log-2.txt dosyasına yazılıyor.'), text);
        assert.equal(await caseLogOf('2023/110'), strayLog, 'The log of the other case is untouched');
        assert.ok(text.indexOf('Oturum sona erdi') > 0 && text.indexOf('Oturum sona erdi') < text.lastIndexOf('Toplu indirme başlatıldı') && text.lastIndexOf('Toplu indirme başlatıldı') > text.indexOf('Toplu indirme başlatıldı'), text);
        assert.equal(text.split('\r\n').filter((l) => /^\d/.test(l)).length, new Set(text.split('\r\n').filter((l) => /^\d/.test(l))).size, `No line twice\n${text}`);
        assert.ok(text.split('Bu indirmede uygulanan ayarlar').length >= 3, text);
      }

      // f) The session ends in the middle of a case: the queue pauses; after a new login (the page is
      //    loaded again) it goes on with that case. Long paths are asked about at the end. The UYAP
      //    tab is closed: the queue goes on in another one, whose page is reloaded during a case.
      await waitForCondition(() => ui(`!document.getElementById('clearBtn').hidden`), 10000, 100, 'queue can be removed');
      await ui(`document.getElementById('clearBtn').click(); true`);
      await cdp.evalInSession(swSession, `chrome.storage.local.get(null).then((all) => chrome.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('katip_ad_kisaltma')))).then(() => true)`);
      const portalUrl = (extra) => `${baseUrl}?portal=1&multi=1&dblclick=1&longCourt=1&kq=1${extra}`;
      await inPortal(`sessionStorage.removeItem('mockGone'); true`);
      await cdp.send('Page.navigate', { url: portalUrl('&sessionExpireAfter=1') }, kqPage);
      await sleep(1200);
      await listAll(['1'], 'Hukuk');
      await waitForCondition(async () => (await rowsShown()).length === 13, 30000, 200, 'list for the second queue');
      await pick('2023/108');
      await pick('2024/999');
      await pick('2023/109');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kqTab}, { type: 'UPDATE_SETTINGS', settings: ${JSON.stringify({ convertMode: 'none', delayMs: 700 })} })`);
      await ui(`document.getElementById('startBtn').click(); true`);
      await bringToFront(cdp, 'kq=1');
      const expired = await queueWhen((q) => q.state === 'paused', 'queue paused when the session ended');
      assert.equal(expired.pauseReason, 'SESSION_EXPIRED', JSON.stringify(expired));
      assert.equal((await kqDocs('2023/108')).length, 1);
      await cdp.send('Page.navigate', { url: portalUrl('') }, kqPage);
      await sleep(1500);
      assert.equal((await queueOf()).state, 'paused', 'Nothing starts by itself after the login');
      await waitForCondition(() => ui(`document.getElementById('resumeBtn').textContent === 'Giriş yaptım, devam et'`), 10000, 100, 'resume button');
      await ui(`document.getElementById('resumeBtn').click(); true`);
      const left = await queueWhen((q) => q.cases.some((c) => c.status === 'decision'), 'long paths left to the end');
      assert.equal(left.cases[left.cases.length - 1].status, 'decision');
      assert.equal((await kqDocs('2023/108')).length, 2, (await kqFiles()).join('\n'));
      await queueWhen((q) => q.cases.some((c) => c.status === 'running'), 'last waiting case under way');
      await cdp.send('Target.closeTarget', { targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('kq=1')).targetId });
      const closedQ = await queueWhen((q) => q.state === 'paused', 'queue paused when its tab was closed');
      assert.equal(closedQ.pauseReason, 'TAB_CLOSED');

      await cdp.send('Target.createTarget', { url: portalUrl('b&refreshMs=9000') });
      await sleep(1500);
      const kqTab2 = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*kq=1b*' }).then(t => t[0]?.id)`);
      await waitForCondition(() => ui(`!document.getElementById('resumeBtn').hidden`), 10000, 100, 'resume button after the tab was closed');
      await bringToFront(cdp, 'kq=1b');
      await ui(`document.getElementById('resumeBtn').click(); true`);
      await queueWhen((q) => q.tabId === kqTab2, 'queue taken over by the other tab');
      await bringToFront(cdp, 'kq=1b');
      const asks = await waitForCondition(async () => {
        const st = await getTabState(kqTab2);
        return st && st.runStatus === 'AWAITING_DECISION' ? st : null;
      }, 90000, 250, 'the choice for long paths').catch(async (err) => { throw new Error(`${err.message} ${JSON.stringify(await queueOf())}`); });
      assert.ok(asks.namingDecision && asks.namingDecision.overflowCount > 0);
      const { targetId: kqPop2Id } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${kqTab2}` });
      const { sessionId: kqPop2 } = await cdp.send('Target.attachToTarget', { targetId: kqPop2Id, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(kqPop2, `document.getElementById('namingCard')?.hidden === false && (document.querySelector('#workStrips [data-kind="queue"]')?.textContent || '').includes('Birden çok dava') && document.getElementById('stopBtn').textContent === 'Kuyruğu durdur'`), 10000, 150, 'the choice and the queue in the popup');
      await cdp.evalInSession(kqPop2, `(() => {
        document.querySelector('input[name="namingMode"][value="caseFolder"]').click();
        document.getElementById('namingCaseFolderInput').value = '2024-999 Deniz İhtisas';
        document.getElementById('namingSubmitBtn').click();
        return true;
      })()`);
      await sleep(500);
      await cdp.send('Target.closeTarget', { targetId: kqPop2Id });
      await bringToFront(cdp, 'kq=1b');
      const last = await queueWhen((q) => q.state === 'done', 'second queue finished', 150000);
      assert.ok(last.cases.every((c) => c.status === 'done'), JSON.stringify(last.cases, null, 1));
      assert.equal(last.cases[2].counts.downloaded, 9, JSON.stringify(last.cases[2]));
      assert.ok((await kqFiles()).filter((p) => p.includes('2024-999 Deniz İhtisas/') && !isCaseOutput(p)).length === 9, (await kqFiles()).join('\n'));
      {
        // The page was reloaded during this case: its log.txt goes on to the end.
        const text = await cdp.evalInSession(kqHelp, `(async () => {
          const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('Kuyruk');
          return (await (await (await top.getDirectoryHandle('2024-999 Deniz İhtisas')).getFileHandle('log.txt')).getFile()).text();
        })()`);
        const told = text.split('\r\n').filter((l) => l.includes('İndirildi: ') || l.includes('zaten vardı'));
        assert.ok(text.split('Kâtip · İşlem kaydı').length === 2 && text.includes('Dava dosyası yeniden açıldı; indirme kaldığı yerden sürüyor.') && text.indexOf('Dava dosyası yeniden açıldı;') < text.lastIndexOf('İndirildi: ') && text.includes('Tüm evraklar tamamlandı!'), text);
        assert.equal(told.filter((l) => l.includes('İndirildi: ')).length, 9, text);
      }
      assert.deepEqual(await cdp.evalInSession(swSession, `chrome.storage.session.get(null).then((all) => Object.keys(all).filter((k) => k.startsWith('katip_yenile_surdur_')))`), []);
      const kqLoads = await cdp.evalInSession(swSession, `chrome.scripting.executeScript({ target: { tabId: ${kqTab2} }, func: () => Number(sessionStorage.getItem('mockLoads')) }).then((r) => r[0].result)`);
      assert.ok(kqLoads >= 4, `Reloaded before each case and once during the long one (${kqLoads} loads)`);

      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kqTab2}, { type: 'UPDATE_SETTINGS', settings: { convertMode: 'none', delayMs: 220 } })`);
      await cdp.evalInSession(kqHelp, `UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
      for (const targetId of [kqUiId, kqHelpId]) await cdp.send('Target.closeTarget', { targetId });
      console.log('   ok: Cases of two queries downloaded one after another (put at the end, paused, stopped, tried again); an empty case, a case not found and a repeated tree are told apart; merged PDFs are made in turn; the queue survives a session end, a closed tab and a reload during a case, and asks about long paths last.');
    }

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

    // Log page: the whole log (more than the popup's last lines), oldest first.
    {
      const st = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${uyapTabId}, { type: 'GET_STATE' }).then(r => r?.state)`);
      assert.ok(st.logCount >= st.recentLogs.length && st.logCount > 0, `logCount ${st.logCount}`);
      const { targetId: logId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/log/log.html` });
      const { sessionId: logPg } = await cdp.send('Target.attachToTarget', { targetId: logId, flatten: true });
      const lines = await waitForCondition(async () => cdp.evalInSession(logPg, `(() => {
        const n = document.querySelectorAll('#logList tr').length;
        return n > 0 ? { n, count: document.getElementById('countText').textContent, last: document.querySelector('#logList tr:last-child').textContent } : null;
      })()`), 10000, 200, 'log page lines');
      assert.ok(lines.n >= st.logCount, JSON.stringify({ lines, logCount: st.logCount }));
      assert.ok(lines.last.includes(st.recentLogs[0].text), JSON.stringify({ last: lines.last, newest: st.recentLogs[0].text }));
      await cdp.send('Target.closeTarget', { targetId: logId });
      console.log(`   ok: The log page shows the whole log (${lines.n} lines; the popup shows the last ${st.recentLogs.length}).`);
    }

    // =========================================================================
    // SCENARIO 25: hearings — Duruşma Sorgulama is asked in pieces of at most 30 days after the
    // user's approval; the hearings are filtered, chosen and saved as calendar, spreadsheet, CSV, text
    // =========================================================================
    console.log('27. Testing Scenario 25: hearings are queried piece by piece, chosen and saved in four kinds of file...');
    {
      const { targetId: drHelpId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: drHelp } = await cdp.send('Target.attachToTarget', { targetId: drHelpId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(drHelp, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      await cdp.evalInSession(drHelp, `(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry('Durusma', { recursive: true }).catch(() => {});
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle('Durusma', { create: true }) });
        return true;
      })()`);

      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&dr=1` });
      await sleep(900);
      const drTab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*dr=1*' }).then(t => t[0]?.id)`);
      const drPage = (await cdp.send('Target.attachToTarget', {
        targetId: (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('dr=1')).targetId, flatten: true
      })).sessionId;
      const inPortal = (expr) => cdp.evalInSession(drPage, expr);
      await waitForCondition(() => inPortal(`Boolean(document.getElementById('pageContent')?.textContent.includes('Hoş geldiniz'))`), 10000, 100, 'portal home page');

      // The popup leads to the hearings page.
      const { targetId: drPopId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${drTab}` });
      const { sessionId: drPop } = await cdp.send('Target.attachToTarget', { targetId: drPopId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(drPop, `document.getElementById('hearingsBtn')?.hidden === false`), 10000, 150, '“Duruşmalar” in the popup');
      await cdp.send('Target.closeTarget', { targetId: drPopId });

      const { targetId: drUiId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/hearings/hearings.html?tabId=${drTab}` });
      const { sessionId: drUi } = await cdp.send('Target.attachToTarget', { targetId: drUiId, flatten: true });
      const ui = (expr) => cdp.evalInSession(drUi, expr);
      await waitForCondition(() => ui(`Boolean(document.getElementById('aheadText')?.textContent.includes('sorgu'))`), 10000, 150, 'hearings page');
      // Ahead: one year by default, 13 queries
      assert.match(await ui(`document.getElementById('aheadText').textContent`), /: 13 sorgu, yaklaşık 2 dakika\.$/);
      // A range: 20 days ago to 45 days ahead — three queries; nothing is asked before the approval.
      const iso = (n) => `new Date(Date.now() + ${n} * 86400000 + 3 * 3600000).toISOString().slice(0, 10)`;
      await ui(`(() => {
        document.getElementById('fromDay').value = ${iso(-20)};
        document.getElementById('toDay').value = ${iso(45)};
        document.getElementById('toDay').dispatchEvent(new Event('input'));
        document.getElementById('rangeBtn').click();
        return true;
      })()`);
      const confirmText = await ui(`document.getElementById('confirmDialog').open && document.getElementById('confirmText').textContent`);
      assert.match(String(confirmText), /3 sorgu yapacak/, String(confirmText));
      assert.deepEqual(await inPortal(`window.__mockHearingQueries || []`), []);
      // Cancelled: nothing is asked
      await ui(`document.getElementById('cancelBtn').click(); true`);
      await sleep(600);
      assert.deepEqual(await inPortal(`window.__mockHearingQueries || []`), []);
      await ui(`document.getElementById('rangeBtn').click(); document.getElementById('confirmBtn').click(); true`);
      const runShown = () => ui(`({ status: document.getElementById('runStatus').textContent, now: document.getElementById('runNow').textContent })`);
      // While the queries run, a download asked for in that tab waits for them. (The menu link loads the
      // portal page anew, as on the portal; the run goes on from this page.)
      await waitForCondition(async () => / sorgulanıyor/.test((await runShown()).now), 20000, 100, 'queries under way')
        .catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await runShown())}`); });
      assert.equal(await inPortal(`new URLSearchParams(location.search).get('menuId')`), '12577', 'the portal page was loaded anew');
      const waits = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${drTab}, { type: 'START_BATCH' })`);
      assert.equal(waits && waits.ok && waits.queued && waits.queued.text, 'Dava indirme sıraya alındı: Duruşma sorgusu bitince başlayacak.', JSON.stringify(waits));
      assert.equal((await ui(`chrome.runtime.sendMessage({ type: 'WORK_CANCEL', id: ${JSON.stringify(waits.queued.id)} })`)).ok, true, 'taken out of the line');
      await waitForCondition(async () => (await runShown()).status === 'Tamamlandı', 120000, 300, 'queries done')
        .catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await runShown())}`); });
      const asked = await inPortal(`window.__mockHearingQueries`);
      assert.equal(asked.length, 3, JSON.stringify(asked));
      assert.ok(asked.every((q) => q.days >= 1 && q.days <= 30), JSON.stringify(asked));
      assert.equal(asked.reduce((n, q) => n + q.days, 0), 66, 'every day once');
      assert.match((await runShown()).now, /3 \/ 3 sorgu, 4 duruşma bulundu/);

      // By default every hearing is shown and chosen: the past one and the one that will not be held as well.
      const shown = () => ui(`Array.from(document.querySelectorAll('#hearingRows tr')).map((tr) => tr.textContent)`);
      let rows = await shown();
      assert.equal(rows.length, 4, rows.join('\n'));
      assert.equal(await ui(`document.getElementById('fUpcoming').checked`), false);
      assert.match(await ui(`document.getElementById('fResults').textContent`), /Düştü \(1\).*Günü Verildi \(3\)/);
      // Narrowed: the upcoming hearings that will be held ("Günü Verildi")
      await ui(`(() => { document.getElementById('fUpcoming').click(); Array.from(document.querySelectorAll('#fResults input')).forEach((b) => { if (!b.parentElement.textContent.startsWith('Günü Verildi')) b.click(); }); return true; })()`);
      rows = await shown();
      assert.equal(rows.length, 2, rows.join('\n'));
      assert.ok(rows[0].includes('2024/999') && rows[1].includes('2022/7'), rows.join('\n'));
      // Every hearing again
      await ui(`(() => { document.getElementById('fUpcoming').click(); Array.from(document.querySelectorAll('#fResults input')).forEach((b) => { if (!b.checked) b.click(); }); return true; })()`);
      rows = await shown();
      assert.equal(rows.length, 4, rows.join('\n'));
      // In a narrow page too no word of the table is cut in two
      assert.deepEqual(JSON.parse(await ui(`(() => { const main = document.querySelector('.main'); main.style.maxWidth = '700px'; const cut = [];
        for (const td of document.querySelectorAll('#hearingRows td')) for (const n of td.childNodes) if (n.nodeType === 3) for (const m of n.data.matchAll(/[^\\s-]+/g)) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); if (new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size > 1) cut.push(m[0]); }
        main.style.maxWidth = ''; return JSON.stringify(cut); })()`)), []);
      // One taken out by hand
      await ui(`(() => { Array.from(document.querySelectorAll('#hearingRows tr')).find((tr) => tr.textContent.includes('2023/102')).querySelector('input').click(); return true; })()`);
      assert.equal(await ui(`document.getElementById('selectedText').textContent`), '3 duruşma kaydedilecek');
      await ui(`(() => { document.querySelectorAll('input[name="format"]').forEach((b) => { if (!b.checked) b.click(); }); document.getElementById('saveBtn').click(); return true; })()`);
      const saved = await waitForCondition(() => ui(`!document.getElementById('savedText').hidden && document.getElementById('savedText').textContent`), 20000, 200, 'files saved')
        .catch(async (err) => { throw new Error(`${err.message}: ${await ui(`document.getElementById('globalError').textContent`)}`); });
      assert.match(saved, /3 duruşma “Durusma” klasörüne kaydedildi/);
      const files = (await cdp.evalInSession(drHelp, opfsList('Durusma'))).map((x) => x.path);
      assert.equal(files.length, 4, files.join(', '));
      assert.ok(files.every((f) => /^durusmalar-\d{8}-\d{8}\.(csv|ics|txt|xlsx)$/.test(f)), files.join(', '));
      const read = (ext) => cdp.evalInSession(drHelp, `(async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Durusma');
        for await (const [n, h] of dir.entries()) if (n.endsWith('.${ext}')) return (await h.getFile()).text();
        return '';
      })()`);
      const ics = await read('ics');
      assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 3, ics);
      assert.ok(!ics.includes('2023/102'), 'the hearing taken out is not in the calendar');
      assert.equal((await read('csv')).trim().split('\r\n').length, 4);
      // Saved again: the earlier files stay, the new ones are numbered.
      await ui(`document.getElementById('saveBtn').click(); true`);
      await waitForCondition(async () => (await cdp.evalInSession(drHelp, opfsList('Durusma'))).length === 8, 20000, 200, 'numbered copies');
      assert.ok((await cdp.evalInSession(drHelp, opfsList('Durusma'))).some((x) => / \(1\)\.ics$/.test(x.path)));

      // Stopped at once, even mid-query; then the tab takes other work again.
      await ui(`document.getElementById('aheadBtn').click(); document.getElementById('confirmBtn').click(); true`);
      await waitForCondition(async () => / sorgulanıyor/.test((await runShown()).now), 20000, 100, 'second run under way');
      await ui(`document.getElementById('stopBtn').click(); true`);
      await waitForCondition(() => ui(`document.querySelector('dialog.work-dialog[open] h2')?.textContent === 'Duruşma sorgusu durdurulsun mu?'`), 5000, 50, 'the question before stopping');
      await ui(`document.querySelector('dialog.work-dialog [data-answer="yes"]').click(); true`);
      await waitForCondition(async () => (await runShown()).status === 'Durduruldu', 5000, 100, 'run stopped')
        .catch(async (err) => { const then = await runShown(); await sleep(15000); throw new Error(`${err.message}: ${JSON.stringify([then, await runShown()])}`); });
      assert.equal(await ui(`document.getElementById('stopBtn').hidden`), true);
      await sleep(500);
      const afterStop = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${drTab}, { type: 'START_BATCH' })`);
      assert.ok(!(afterStop && /duruşmalar sorgulanıyor/i.test(afterStop.error || '')), JSON.stringify(afterStop));

      // The finished reading is kept, sealed; the one stopped did not take its place. The page opens with it.
      const keptNow = () => ui(`chrome.runtime.sendMessage({ type: 'HEARINGS_KEPT', op: 'get' }).then((r) => r.kept)`);
      const kept = await keptNow();
      assert.deepEqual([kept.rows.length, kept.queries], [4, 3], JSON.stringify(kept));
      assert.equal(await cdp.evalInSession(swSession, `folderStore.personalEntries('son:durusmalar').then((e) => e.length === 1 && e[0].value.enc === 1 && !/2024|Asliye|Verildi/.test(JSON.stringify(e)))`), true, 'sealed on the disk');
      // (One of the upcoming hearings is taken out of what is kept: the next look has it as new)
      const less = { ...kept, rows: kept.rows.filter((r) => r.no !== '2024/999') };
      assert.equal((await ui(`chrome.runtime.sendMessage({ type: 'HEARINGS_KEPT', op: 'save', kept: ${JSON.stringify(less)} })`)).ok, true);
      await ui(`document.getElementById('aheadUnit').value = 'day', document.getElementById('aheadAmount').value = '29', document.getElementById('aheadAmount').dispatchEvent(new Event('change')), true`);
      await cdp.send('Page.reload', {}, drUi);
      await waitForCondition(() => ui(`document.querySelectorAll('#hearingRows tr').length === 3`).catch(() => false), 15000, 150, 'the page opens with the reading kept');
      assert.equal(await ui(`document.getElementById('runBlock').hidden`), true, 'nothing was asked of the portal');
      assert.match(await ui(`document.getElementById('keptText').textContent`), /^Okuma tarihi: \d{2}\.\d{2}\.\d{4} \d{2}:\d{2}\. Bu bilgisayarda şifreli saklanır/);
      assert.match(await ui(`document.getElementById('againText').textContent`), /^Gelecek duruşmalar, .*\(30 gün\): 1 sorgu/);
      // One press: the hearings ahead are asked again and what is new is marked
      await ui(`document.getElementById('againBtn').click(); true`);
      await waitForCondition(async () => (await runShown()).status === 'Tamamlandı', 60000, 200, 'the look for new hearings')
        .catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await runShown())}`); });
      assert.match((await runShown()).now, /tarihli okumaya göre 1 yeni duruşma var/);
      const marked = await ui(`Array.from(document.querySelectorAll('#hearingRows tr')).filter((tr) => tr.querySelector('.fresh')).map((tr) => tr.textContent)`);
      assert.ok(marked.length === 1 && marked[0].includes('2024/999'), JSON.stringify(marked));
      const again = await waitForCondition(async () => { const k = await keptNow(); return k.at > kept.at ? k : null; }, 10000, 100, 'the new reading in the place of the one before');
      assert.deepEqual(again.rows.filter((r) => r.fresh).map((r) => r.no), ['2024/999']);
      await ui(`document.getElementById('forgetBtn').click(); true`);
      await waitForCondition(async () => (await keptNow()) === null, 10000, 100, 'deleted');
      assert.equal(await ui(`document.getElementById('resultBlock').hidden`), true);

      // The page's choices are kept in plain; no hearing is.
      const stored = await cdp.evalInSession(swSession, `Promise.all([chrome.storage.local.get(null), chrome.storage.session.get(null)]).then((a) => JSON.stringify(a))`);
      // (Case names are in the session log of the earlier scenarios; a hearing's result is in no record.)
      assert.ok(!stored.includes('Günü Verildi') && !stored.includes('Düştü'), 'no hearing in storage');
      assert.match(stored, /katip_durusma_tercihleri_v1/);

      await cdp.evalInSession(drHelp, `UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
      for (const id of [drUiId, drHelpId]) await cdp.send('Target.closeTarget', { targetId: id });
      console.log('   ok: Hearings are queried in pieces of at most 30 days after the approval, filtered, chosen and saved as .ics, .xlsx, .csv and .txt; the last reading is kept sealed, and one press tells what is new.');
    }

    console.log('28. Testing Scenario 26: watched cases are checked when the user says so, at the start of a UYAP session...');
    {
      // The query page is opened from the menu, which loads the page anew (menuReload=1, as on the
      // portal): a check goes on from its record after every load.
      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&multi=1&esas=1&menuReload=1&kw=1` });
      await sleep(900);
      const kwTab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*kw=1*' }).then(t => t[0]?.id)`);
      const kwTarget = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('kw=1')).targetId;
      const kwPage = (await cdp.send('Target.attachToTarget', { targetId: kwTarget, flatten: true })).sessionId;
      const inPortal = (expr) => cdp.evalInSession(kwPage, expr);
      await waitForCondition(() => inPortal(`Boolean(document.getElementById('a_15360'))`), 10000, 100, 'portal menu');
      await inPortal(`(() => { if (document.getElementById('sub_15360').style.display === 'none') document.getElementById('a_15360').click(); document.getElementById('a_12573').click(); return true; })()`);
      await sleep(1500);
      await waitForCondition(() => inPortal(`Boolean(document.getElementById('yargiTuru'))`), 15000, 100, 'query page after the menu reloaded it');
      await inPortal(`(() => { const s = document.getElementById('yargiTuru'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await sleep(700);
      await inPortal(`document.getElementById('btnQueryDoc').click(); true`);
      await waitForCondition(() => inPortal(`document.querySelectorAll('#dosya_listesi_result button').length > 0`), 10000, 100, 'result list');

      // The esas numbers and queries are kept sealed: the list is read as the background reads it.
      const listOf = () => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_dava_takibi_v2').then((s) => (s.katip_dava_takibi_v2 ? UyapDownloader.secureStore.unpackWatchList(s.katip_dava_takibi_v2) : null))`);
      const rawListOf = () => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_dava_takibi_v2').then((s) => s.katip_dava_takibi_v2 || null)`);
      const runOf = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_takip_denetimi').then((s) => s.katip_takip_denetimi || null)`);
      const listWhen = (test, label, ms = 150000) => waitForCondition(async () => { const w = await listOf(); return w && test(w) ? w : null; }, ms, 300, label)
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await listOf())}\n${JSON.stringify(await runOf())}`); });
      const watchLines = () => cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => /takip/i.test(l.text)).slice(-12).map((l) => l.text))`);
      const checkStarted = (label) => waitForCondition(async () => (await runOf()) !== null, 15000, 100, label)
        .catch(async (err) => { throw new Error(`${err.message}\n${(await watchLines()).join('\n')}`); });
      const checkOver = (label, ms = 180000) => waitForCondition(async () => (await runOf()) === null, ms, 300, label)
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await runOf())}\n${(await watchLines()).join('\n')}`); });
      const notice = `document.querySelector('[data-katip-takip]')`;
      const noticeText = () => inPortal(`${notice} ? ${notice}.shadowRoot.getElementById('d').textContent : ''`);
      // The moment a case is due is kept: it follows the last check, at the case's time of day.
      const setAt = (i, at) => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_dava_takibi_v2').then((s) => UyapDownloader.secureStore.unpackWatchList(s.katip_dava_takibi_v2)).then((w) => { const c = w.cases[${i}]; c.at = ${at}; c.skipAt = 0; c.due = UyapDownloader.caseWatch.dueAt(c.at, c.every, c.time); return UyapDownloader.secureStore.packWatchList(w).then((x) => chrome.storage.local.set({ katip_dava_takibi_v2: x })); }).then(() => true)`);
      const setDue = (i, due) => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_dava_takibi_v2').then((s) => UyapDownloader.secureStore.unpackWatchList(s.katip_dava_takibi_v2)).then((w) => { w.cases[${i}].due = ${due}; return UyapDownloader.secureStore.packWatchList(w).then((x) => chrome.storage.local.set({ katip_dava_takibi_v2: x })); }).then(() => true)`);
      const makeDue = (i) => setAt(i, Date.now() - 3 * 86400000);
      const ns26DueAfter = (base, every, time) => { const d = new Date(base); const [h, m] = time.split(':').map(Number); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + every, h, m).getTime(); };
      const press = (id) => inPortal(`(() => { const b = ${notice}.shadowRoot.querySelector('button[data-id="${id}"]'); b.click(); return true; })()`);

      // a) Three cases chosen on the queue page are taken into the watch; one of them is closed
      // before the first check, so its query no longer lists it.
      const { targetId: kwUiId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/queue/queue.html?tabId=${kwTab}` });
      const { sessionId: kwUi } = await cdp.send('Target.attachToTarget', { targetId: kwUiId, flatten: true });
      const ui = (expr) => cdp.evalInSession(kwUi, expr);
      await bringToFront(cdp, 'kw=1');
      const rowsShown = () => ui(`document.querySelectorAll('#caseList tr').length`);
      await waitForCondition(() => ui(`Boolean(document.getElementById('allBtn')) && document.querySelectorAll('#kindList input').length > 0`), 10000, 200, 'the queue page');
      await listAllOn(ui, 'kw=1')(['1'], 'Hukuk');
      await waitForCondition(async () => (await rowsShown()) > 0, 30000, 300, 'case list on the queue page');
      for (const esas of ['2023/106', '2023/107', '2023/108']) {
        assert.equal(await ui(`(() => { const r = Array.from(document.querySelectorAll('#caseList tr')).find((x) => x.children[3].textContent === '${esas}'); r.querySelector('input').click(); return r.querySelector('input').checked; })()`), true, esas);
      }
      assert.equal(await ui(`document.getElementById('watchBtn').disabled`), false);
      await inPortal(`__mockClose('2023/108')`);
      await ui(`document.getElementById('watchBtn').click(); true`);
      let w = await listWhen((x) => x.cases.length === 3, 'cases taken into the watch');
      // The titles are in the sealed part: none readable in what is stored
      assert.ok(!JSON.stringify(await rawListOf()).includes('Asliye'), 'no readable case name in the stored list');
      assert.deepEqual(w.cases.map((c) => [c.esas && c.esas.sira, c.every, c.time, c.due, c.status]), [['106', 1, '17:30', 0, 'waiting'], ['107', 1, '17:30', 0, 'waiting'], ['108', 1, '17:30', 0, 'waiting']], 'every day at 17:30 by default; due at once');
      const rawW = await rawListOf();
      assert.ok(rawW.enc === 1 && !('cases' in rawW) && !JSON.stringify(rawW).includes('2023') && !JSON.stringify(rawW).includes(w.cases[0].h), 'the list is sealed whole on disk');
      assert.equal(await runOf(), null, 'taking cases in checks nothing');
      const kwPageTarget = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('/src/watch/watch.html'));
      assert.ok(kwPageTarget, 'the watch page was opened');
      const { sessionId: kwWatch } = await cdp.send('Target.attachToTarget', { targetId: kwPageTarget.targetId, flatten: true });
      const page = (expr) => cdp.evalInSession(kwWatch, expr);
      await waitForCondition(() => page(`document.querySelectorAll('#caseList .watch-item').length === 3`), 10000, 200, 'watch page');
      const names = await page(`Array.from(document.querySelectorAll('#caseList .watch-name')).map((x) => x.textContent)`);
      assert.ok(names.every((n) => n.includes('Asliye Hukuk')), `names come from the session log: ${names.join(' | ')}`);
      assert.match(await page(`document.getElementById('watchStatus').textContent`), /3 davanın takip süresi doldu/);
      assert.match(await page(`document.getElementById('ownComputer').textContent`), /yalnızca kendi kullanımınızdaki, başkalarıyla paylaşılmayan bir cihazda/);
      assert.equal('lists' in w, false, 'no list of new cases per query (the list of cases)');
      // New cases are told by the list of cases (scenario 27); one setting, by yargı türü.
      const kwType = w.queries[0].fields.yargiTuru;
      await page(`(() => { const s = document.getElementById('newCasesSel'); s.value = 'some'; s.dispatchEvent(new Event('change')); return true; })()`);
      await waitForCondition(() => page(`!document.getElementById('newCasesTypes').hidden && Boolean(document.querySelector('#newCasesTypeList input[value="${kwType}"]'))`), 5000, 100, 'the yargı türleri are offered');
      await page(`(() => { document.querySelector('#newCasesTypeList input[value="${kwType}"]').click(); return true; })()`);
      await waitForCondition(async () => (await cdp.evalInSession(swSession, `chrome.storage.local.get('katip_takip_tercihleri_v2').then((s) => JSON.stringify(s.katip_takip_tercihleri_v2.newCases))`)) === JSON.stringify([kwType]), 5000, 100, 'the setting is kept');

      // b) A new UYAP session: the page asks; nothing starts until the user says so.
      await cdp.evalInSession(swSession, `chrome.storage.session.remove('katip_uyap_oturumu').then(() => true)`);
      await bringToFront(cdp, 'kw=1');
      await inPortal(`location.reload(); true`);
      await sleep(1500);
      await waitForCondition(async () => /Takip süresi dolan 3 dava var/.test(await noticeText()), 20000, 200, 'question at the session start');
      await sleep(2500);
      assert.equal(await runOf(), null, 'no check starts by itself');
      await press('go');
      await checkStarted('first check started');
      await checkOver('first check');
      // What it found is told on the watch page too (another tab).
      await waitForCondition(() => page(`/^Denetim bitti .*3 dava denetlendi/.test(document.getElementById('resultNotice').textContent)`), 15000, 200, 'the result on the watch page');
      w = await listOf();
      // (A case downloaded in an earlier scenario keeps that download's list as its baseline.)
      assert.deepEqual(w.cases.map((c) => [c.status, c.newCount]), [['checked', 0], ['checked', 0], ['checked', 0]], JSON.stringify(w.cases));
      assert.ok(w.cases.every((c) => c.total === 2), JSON.stringify(w.cases));
      assert.equal(w.cases[1].baseline, true, 'never downloaded: the list read now is the baseline');
      // The status of each watched case, as its query's list shows it, is noted (the first reading: no change).
      assert.deepEqual(w.cases.map((c) => [c.state, c.stateChange]), [['Açık', null], ['Açık', null], ['Kapalı', null]], JSON.stringify(w.cases));
      const asked = JSON.parse(await inPortal(`JSON.stringify(window.__mockQueries || [])`));
      assert.ok(asked.some((x) => x.esas === '2023/108' && x.durum === '0'), JSON.stringify(asked));
      const known = await cdp.evalInSession(swSession, `knownDocs.times().then((s) => Object.keys(s).length)`);
      assert.ok(known >= 3, 'the baselines are kept as known documents');
      await waitForCondition(async () => /3 dava denetlendi; yeni evrak yok/.test(await noticeText()), 15000, 200, 'what the check found, on the page');
      await press('close');
      assert.equal(await page(`(async () => { for (let i = 0; i < 40 && !/Takip süresi dolan dava yok/.test(document.getElementById('watchStatus').textContent); i++) await new Promise((r) => setTimeout(r, 250)); return document.getElementById('watchStatus').textContent; })()`), 'Takip süresi dolan dava yok');

      // c) The same UYAP session: loaded again with a case due before the question, the page does not
      // ask again; one that fell due after it (its time of day came) is asked about once.
      const checkedAt = (await listOf()).cases[0].at;
      const nextDue = (await listOf()).cases[0].due;
      const tomorrow = new Date(checkedAt);
      assert.equal(nextDue, new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate() + 1, 17, 30).getTime(), 'due the next day at 17:30, this computer’s time');
      assert.equal(await cdp.evalInSession(swSession, `chrome.alarms.get('katip-takip-saati').then((a) => a ? a.scheduledTime : 0)`), nextDue, 'the alarm is set for the next moment one falls due');
      await makeDue(0);
      await inPortal(`location.reload(); true`);
      await sleep(4000);
      assert.equal(await noticeText(), '', 'asked once per session');
      await setDue(0, Date.now() - 1000);
      await inPortal(`location.reload(); true`);
      await waitForCondition(async () => /Takip süresi dolan 1 dava var/.test(await noticeText()), 20000, 200, 'fell due after the question: asked once more');
      await press('later');
      await inPortal(`location.reload(); true`);
      await sleep(4000);
      assert.equal(await noticeText(), '', 'asked once for that moment');
      // The time of day comes while the tab is open (the alarm rings): the tab asks once, nothing starts.
      await setDue(0, Date.now() - 500);
      await bringToFront(cdp, 'kw=1');
      await cdp.evalInSession(swSession, `watchTimeCame({ name: 'katip-takip-saati', scheduledTime: Date.now() }).then(() => true)`);
      await waitForCondition(async () => /Takip süresi dolan 1 dava var/.test(await noticeText()), 20000, 200, 'the time came: asked in the open tab');
      await sleep(1500);
      assert.equal(await runOf(), null, 'the alarm starts no check');
      await press('later');
      await setAt(0, checkedAt);
      // The time of day of a case is chosen on the watch page (saved when the field is left).
      await page(`(() => { const i = document.querySelectorAll('#caseList .watch-item')[0].querySelector('input.every-time'); i.dispatchEvent(new Event('focus')); i.value = '08:15'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('blur')); return true; })()`);
      w = await listWhen((x) => x.cases[0].time === '08:15', 'the time of day of the case');
      assert.equal(w.cases[0].due, new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate() + 1, 8, 15).getTime());
      await waitForCondition(() => page(`/Sonraki denetim: \\d{2}\\.\\d{2}\\.\\d{4} 08:15/.test(document.querySelectorAll('#caseList .watch-item')[0].textContent)`), 10000, 200, 'the next check with its time');
      assert.equal(await page(`document.querySelector('#timeDefault input.every-time').value`), '17:30', 'the default for new cases');

      // d) A document is added; “Şimdi denetle” on the watch page checks every case (none is due).
      await inPortal(`__mockGrow('2023/107')`);
      await waitForCondition(async () => /tümü/.test(await page(`document.getElementById('nowBtn').textContent`)), 10000, 200, 'nothing due');
      await bringToFront(cdp, 'kw=1');
      await page(`document.getElementById('nowBtn').click(); true`);
      await checkStarted('check started from the watch page');
      await checkOver('second check');
      w = await listOf();
      assert.deepEqual(w.cases.map((c) => c.newCount), [0, 1, 0], JSON.stringify(w.cases));
      assert.equal(w.cases[1].total, 3);
      await waitForCondition(() => page(`document.getElementById('watchSummary').textContent.includes('1 yeni evrak')`), 10000, 200, 'new document on the watch page');
      await waitForCondition(async () => /1 davada toplam 1 yeni evrak var/.test(await noticeText()), 15000, 200, '“Yenileri indir” offered on the page');
      await press('close');

      // e) The reminder: a due case shows on the badge and in the popup; “Bu seferlik atla” and
      // “Tamam” answer it, “Takibi bırak” takes the due case out.
      await makeDue(0);
      const { targetId: kwPopId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html?tabId=${kwTab}` });
      const { sessionId: kwPop } = await cdp.send('Target.attachToTarget', { targetId: kwPopId, flatten: true });
      const pop = (expr) => cdp.evalInSession(kwPop, expr);
      await waitForCondition(() => pop(`document.getElementById('watchStrip')?.hidden === false && document.getElementById('watchStateText').textContent.includes('3 dava')`), 10000, 200, 'watch in the popup');
      await pop(`document.getElementById('watchCheckBtn').click(); true`);
      await waitForCondition(() => pop(`document.getElementById('watchRemind').hidden === false && /Takip süresi dolan 1 dava var/.test(document.getElementById('watchRemindText').textContent)`), 10000, 200, 'reminder in the popup');
      const badgeIs = (text, label) => waitForCondition(async () => (await cdp.evalInSession(swSession, `chrome.action.getBadgeText({})`)) === text, 10000, 200, label);
      await badgeIs('1', 'the badge counts the due cases');
      await pop(`document.getElementById('watchSkipBtn').click(); true`);
      w = await listWhen((x) => x.cases[0].skipAt > 0 && !('skipDay' in x.cases[0]), 'check left out this time');
      assert.equal(w.cases[0].due, ns26DueAfter(w.cases[0].skipAt, w.cases[0].every, w.cases[0].time), 'due a period later at its time');
      await waitForCondition(() => pop(`document.getElementById('watchRemind').hidden === true`), 10000, 200, 'reminder answered');
      await badgeIs('+1', 'nothing due: the new document is shown');
      await makeDue(2);
      await pop(`document.getElementById('watchCheckBtn').click(); true`);
      await waitForCondition(() => pop(`document.getElementById('watchRemind').hidden === false`), 10000, 200, 'reminder again');
      await pop(`document.getElementById('watchAckBtn').click(); true`);
      await waitForCondition(() => pop(`document.getElementById('watchRemind').hidden === true && /giriş yapıldığında sorulur/.test(document.getElementById('watchNote').textContent)`), 10000, 200, '“Tamam”');
      await pop(`document.getElementById('watchCheckBtn').click(); true`);
      await waitForCondition(() => pop(`document.getElementById('watchRemind').hidden === false`), 10000, 200, 'asked again after the button');
      await pop(`document.getElementById('watchDropBtn').click(); true`);
      await waitForCondition(() => pop(`document.getElementById('watchDropAsk').hidden === false`), 5000, 100, 'asked before taking out');
      await pop(`document.getElementById('watchDropYesBtn').click(); true`);
      w = await listWhen((x) => x.cases.length === 2, 'the due case taken out');
      assert.deepEqual(w.cases.map((c) => c.esas.sira), ['106', '107']);
      await cdp.send('Target.closeTarget', { targetId: kwPopId });

      // f) “Yenileri indir”: the case with a new document is downloaded by a queue, the new one only.
      const { targetId: kwHelpId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: kwHelp } = await cdp.send('Target.attachToTarget', { targetId: kwHelpId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(kwHelp, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      await cdp.evalInSession(kwHelp, `(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry('Takip', { recursive: true }).catch(() => {});
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle('Takip', { create: true }) });
        return true;
      })()`);
      await waitForCondition(() => page(`document.getElementById('newBtn').hidden === false && document.getElementById('newBtn').disabled === false`), 10000, 200, '“Yenileri indir” on the watch page');
      await page(`document.getElementById('newBtn').click(); true`);
      const queueOf = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_dava_kuyrugu').then((s) => s.katip_dava_kuyrugu || null)`);
      const q = await waitForCondition(async () => { const x = await queueOf(); return x && x.onlyNew === true && x.state === 'done' ? x : null; }, 120000, 300, 'queue of the new documents (not the one left from scenario 24)')
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await queueOf())}`); });
      assert.equal(q.onlyNew, true);
      assert.deepEqual(q.cases.map((c) => [c.h === w.cases[1].h, c.counts.downloaded]), [[true, 1]], JSON.stringify(q.cases));
      w = await listWhen((x) => x.cases[1].newCount === 0, 'downloaded: no new document left');
      const written = (await cdp.evalInSession(kwHelp, opfsList('Takip'))).map((x) => x.path).filter((p) => p.includes('2023-107 - ') && !isCaseOutput(p));
      assert.equal(written.length, 1, written.join(', '));
      await cdp.evalInSession(kwHelp, `UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
      await cdp.send('Target.closeTarget', { targetId: kwHelpId });
      for (const t of (await cdp.send('Target.getTargets')).targetInfos.filter((x) => x.type === 'page' && x.url.includes('/src/queue/queue.html'))) {
        await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
      }

      // g) The list stays when the tab is closed; it is removed from the watch page.
      await cdp.send('Target.closeTarget', { targetId: kwTarget });
      await sleep(1000);
      assert.equal((await listOf()).cases.length, 2, 'the list is kept on this computer');
      const lines = await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => /takib/i.test(l.text)).map((l) => l.text))`);
      assert.ok(lines.some((l) => l.includes('1 yeni evrak var')), lines.join('\n'));
      assert.ok(lines.some((l) => l.includes('esas numarasıyla yapılan aramada bulundu')), lines.join('\n'));

      await page(`document.getElementById('clearBtn').click(); true`);
      await page(`document.getElementById('clearYesBtn').click(); true`);
      await waitForCondition(async () => (await listOf()) === null, 10000, 200, 'list removed');
      await badgeIs('', 'no badge without a list');
      for (const id of [kwUiId, kwPageTarget.targetId]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
      console.log('   ok: Watched cases are kept, recalled and checked only when the user says so; new documents are found and downloaded with one click.');
    }

    console.log('29. Testing Scenario 27: the list of cases — every yargı türü, open and closed cases, changes, the limit of 1.000...');
    {
      // As on the portal today: no Açık/Kapalı choice, open and closed cases listed together; the
      // İcra list is longer than one answer and the portal's pager brings nothing new (dead).
      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&allStatus=1&bigList=1005&pager=dead&menuReload=1&kl=1` });
      await sleep(900);
      const klTab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*kl=1*' }).then(t => t[0]?.id)`);
      const klTarget = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('kl=1')).targetId;
      const klPage = (await cdp.send('Target.attachToTarget', { targetId: klTarget, flatten: true })).sessionId;
      const inPortal = (expr) => cdp.evalInSession(klPage, expr);
      await waitForCondition(() => inPortal(`Boolean(document.getElementById('a_15360'))`), 10000, 100, 'portal menu');
      await bringToFront(cdp, 'kl=1');
      const runOf = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_takip_denetimi').then((s) => s.katip_takip_denetimi || null)`);
      const recordOf = () => cdp.evalInSession(swSession, `readKept('katip_dava_listesi_v1').then((s) => s.katip_dava_listesi_v1 || null)`);
      const rowsOf = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_dava_listesi_satirlari').then((s) => s.katip_dava_listesi_satirlari || null)`);
      // The list read by the queue pages of the earlier scenarios is removed: this one starts with none.
      await cdp.evalInSession(swSession, `Promise.all([chrome.storage.local.remove('katip_dava_listesi_v1'), forgetCaseRows()]).then(() => true)`);
      const listLines = () => cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => /Dava listesi|dava listesi|durumu değişti/.test(l.text)).map((l) => l.text))`);
      const readingOver = (label) => waitForCondition(async () => {
        const r = await runOf();
        return r === null ? true : null;
      }, 180000, 300, label).catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await runOf())}\n${(await listLines()).join('\n')}`); });

      const { targetId: klWatchId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/watch/watch.html` });
      const { sessionId: klWatch } = await cdp.send('Target.attachToTarget', { targetId: klWatchId, flatten: true });
      const page = (expr) => cdp.evalInSession(klWatch, expr);
      await waitForCondition(() => page(`document.getElementById('listFetchBtn')?.disabled === false`), 10000, 200, '“Tüm davaların listesini al”');
      assert.equal(await page(`document.getElementById('listFetchBtn').textContent`), 'Tüm davaların listesini al');
      await bringToFront(cdp, 'kl=1');
      await page(`document.getElementById('listFetchBtn').click(); true`);
      await waitForCondition(async () => (await runOf()) !== null, 15000, 100, 'the reading began');
      await readingOver('the list was read');
      let rec = await recordOf();
      assert.ok(rec, (await listLines()).join('\n'));
      // Every yargı türü the form offers (Ceza, Hukuk, İcra) and Danıştay, open and closed cases; the İcra list stopped at 1.000.
      assert.deepEqual(Object.keys(rec.byType).sort(), ['0', '1', '2', 'danistay']);
      assert.deepEqual([rec.byType.danistay.open.length, rec.byType.danistay.closed.length], [1, 1], 'Danıştay: daire by daire');
      assert.deepEqual([rec.every, rec.on, rec.types], [30, true, 'all'], 'read once a month by default');
      { const d = new Date(rec.at); assert.deepEqual([rec.time, rec.due], ['17:30', new Date(d.getFullYear(), d.getMonth(), d.getDate() + 30, 17, 30).getTime()], 'due in a month at 17:30'); }
      await waitForCondition(() => page(`/^Sonraki yenileme: \\d{2}\\.\\d{2}\\.\\d{4} 17:30$/.test(document.getElementById('listStatus').textContent)`), 15000, 200, 'the next reading with its time');
      assert.equal(rec.byType['1'].open.length, 12, JSON.stringify(rec.byType['1']));
      assert.equal(rec.byType['2'].open.length + rec.byType['2'].closed.length, 1000);
      assert.equal(rec.byType['2'].closed.length, 100);
      assert.equal(rec.byType['2'].more, true, 'the pager brought nothing new: the rest could not be read');
      assert.ok(!/Asliye|İcra Dairesi|\d{4}\/\d/.test(JSON.stringify(rec)), 'the kept record holds no name and no esas no');
      let rows = await rowsOf();
      assert.equal(rows.byType['1'].rows.length, 12);
      assert.ok(rows.byType['1'].rows.every((r) => r.status === 'Açık' && !r.closed));
      assert.equal(rows.byType['1'].query.fields.yargiTuru, '1', 'the query of the kind is kept for taking cases into the watch');
      assert.deepEqual(rows.byType.danistay.rows.map((r) => [r.no, r.query && r.query.fields.danistayDairesi]).sort(), [['2023/77', '231'], ['2024/999', '230']], 'a Danıştay row has the query of its dairesi');
      // The lines of the log reach the session log a moment after the check has ended.
      let lines = await waitForCondition(async () => { const x = await listLines(); return x.some((l) => /ilk liste taban alındı/.test(l)) ? x : null; }, 10000, 200, 'the end of the reading in the log');
      assert.ok(lines.some((l) => l.includes('İcra: 1.000 dava dosyası listelendi; dahası olabilir, eklenti devamını göremiyor')), lines.join('\n'));
      const asked = JSON.parse(await inPortal(`JSON.stringify(window.__mockQueries || [])`));
      assert.ok(['0', '1', '2'].every((k) => asked.some((x) => x.yargi === k && x.court === '')), `every kind with every court: ${JSON.stringify(asked)}`);
      assert.ok(['230', '231'].every((d) => asked.some((x) => x.daire === d)), `every Danıştay dairesi: ${JSON.stringify(asked)}`);
      await waitForCondition(() => page(`/1\.000 dava dosyası listelendi/.test(document.getElementById('listNote').textContent)`), 10000, 200, 'the limit on the watch page');

      // A case of the list is taken into the watch from the watch page.
      // The table: open cases by default; filtered by kind and text, sorted by a column
      await waitForCondition(() => page(`!document.getElementById('listRowsBox').hidden && Array.from(document.querySelectorAll('#listRows tr')).some((tr) => tr.children[3].textContent === '2023/103')`), 10000, 200, 'rows on the watch page');
      assert.ok(await page(`document.querySelectorAll('#listRows td[data-closed="true"]').length > 0`), 'every status by default');
      await page(`(() => { const s = document.getElementById('listStatusSel'); s.value = 'open'; s.dispatchEvent(new Event('change')); return true; })()`);
      assert.equal(await page(`document.querySelectorAll('#listRows td[data-closed="true"]').length`), 0, 'open cases only when asked');
      await page(`(() => { const s = document.getElementById('listStatusSel'); s.value = ''; s.dispatchEvent(new Event('change')); return true; })()`);
      await page(`(() => { const s = document.getElementById('listKindSel'); s.value = 'danistay'; s.dispatchEvent(new Event('change')); return true; })()`);
      assert.deepEqual(JSON.parse(await page(`JSON.stringify(Array.from(document.querySelectorAll('#listRows tr')).map((tr) => tr.children[3].textContent).sort())`)), ['2023/77', '2024/999']);
      // Durum follows the yargı türü: what it offers, with its counts, is what the table has
      const byKind = JSON.parse(await page(`(() => { const k = document.getElementById('listKindSel'); const s = document.getElementById('listStatusSel');
        const out = [...k.options].map((o) => o.value).map((v) => { k.value = v; k.dispatchEvent(new Event('change')); const tds = [...document.querySelectorAll('#listRows tr')].map((tr) => tr.children[6].dataset.closed); return { v, offered: [...s.options].slice(1).map((o) => o.textContent.replace(/\\./g, '')).sort(), had: [['Açık', 'false'], ['Kapalı', 'true']].map(([n, c]) => [n, tds.filter((x) => x === c).length]).filter(([, n]) => n).map(([a, n]) => a + ' (' + n + ')').sort() }; });
        return JSON.stringify(out); })()`));
      assert.ok(byKind.length > 2 && new Set(byKind.map((x) => x.offered.join())).size > 1, JSON.stringify(byKind));
      for (const x of byKind) assert.deepEqual(x.offered, x.had, x.v);
      await page(`(() => { const s = document.getElementById('listKindSel'); s.value = ''; s.dispatchEvent(new Event('change')); const q = document.getElementById('listSearch'); q.value = '2023/103'; q.dispatchEvent(new Event('input')); return true; })()`);
      assert.equal(await page(`document.querySelectorAll('#listRows tr').length`), 1);
      await page(`(() => { const q = document.getElementById('listSearch'); q.value = ''; q.dispatchEvent(new Event('input')); const s = document.getElementById('listStatusSel'); s.value = 'open'; s.dispatchEvent(new Event('change')); document.querySelector('[data-sort="no"]').click(); return true; })()`);
      assert.equal(await page(`document.querySelector('[data-sort="no"]').closest('th').getAttribute('aria-sort')`), 'ascending');
      await page(`(() => { const tr = Array.from(document.querySelectorAll('#listRows tr')).find((x) => x.children[3].textContent === '2023/103'); tr.querySelector('input').click(); return true; })()`);
      await page(`document.getElementById('listWatchBtn').click(); true`);
      const watchOf = () => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_dava_takibi_v2').then((s) => (s.katip_dava_takibi_v2 ? UyapDownloader.secureStore.unpackWatchList(s.katip_dava_takibi_v2) : null))`);
      let w = await waitForCondition(async () => { const x = await watchOf(); return x && x.cases.length === 1 ? x : null; }, 10000, 200, 'taken into the watch');
      assert.deepEqual([w.cases[0].state, w.cases[0].esas], ['Açık', { yil: '2023', sira: '103' }]);

      // Changes: a new case, a closed one, a status changed inside “Açık”; then the list is read again.
      await cdp.evalInSession(swSession, `(async () => { const k = 'katip_takip_tercihleri_v2'; const p = (await chrome.storage.local.get(k))[k] || {}; await chrome.storage.local.set({ [k]: { ...p, newCases: 'all' } }); return true; })()`);
      await inPortal(`(__mockAddCase('2025/1'), __mockClose('2023/101'), __mockState('2023/103', 'Açık (Durdurulmuş : Takibe İtiraz)'))`);
      await bringToFront(cdp, 'kl=1');
      await page(`document.getElementById('listFetchBtn').click(); true`);
      await waitForCondition(async () => (await runOf()) !== null, 15000, 100, 'the second reading began');
      await readingOver('the list was read again');
      rec = await recordOf();
      const titles = (await rowsOf()).titles;
      const named = (list) => list.map((x) => titles[x.h]);
      assert.deepEqual(named(rec.changes.fresh), ['2025/1 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası']);
      assert.deepEqual(named(rec.changes.closed), ['2023/101 - Örnek 1. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası']);
      assert.deepEqual(rec.changes.gone, [], 'the İcra list stopped at the limit: nothing is told as gone');
      w = await watchOf();
      assert.deepEqual([w.cases.length, w.cases[0].state, w.cases[0].stateChange && w.cases[0].stateChange.from], [1, 'Açık (Durdurulmuş : Takibe İtiraz)', 'Açık'], 'the watched case stays; its change is told');
      lines = await waitForCondition(async () => { const x = await listLines(); return x.some((l) => l.includes('kapandı: 2023/101')) ? x : null; }, 10000, 200, 'the changes in the log').catch(() => listLines());
      for (const t of ['yeni dava: 2025/1', 'kapandı: 2023/101', 'durumu değişti: “Açık” → “Açık (Durdurulmuş : Takibe İtiraz)”']) assert.ok(lines.some((l) => l.includes(t)), `${t}\n${lines.join('\n')}`);
      await waitForCondition(() => page(`document.querySelectorAll('#listChanges li').length === 2 && /Durumu değişti/.test(document.getElementById('caseList').textContent)`), 10000, 200, 'the changes on the watch page');
      await page(`document.getElementById('listSeenBtn').click(); true`);
      await waitForCondition(async () => { const r = await recordOf(); return r && r.changes.fresh.length === 0 && r.changes.closed.length === 0; }, 10000, 200, 'changes seen');

      // The rows are kept on the disk, sealed; the shown ones are saved as files, in the order shown.
      const onDisk = () => cdp.evalInSession(swSession, `folderStore.personalGet('son:dava-listesi').then(async (v) => (v ? { sealed: v.enc === 1 && !/Asliye|2023/.test(JSON.stringify(v)), rows: await secureStore.open(v) } : null))`);
      let disk = await onDisk();
      assert.equal(disk.sealed, true);
      assert.deepEqual(disk.rows.byType, (await rowsOf()).byType);
      assert.equal(Object.keys(disk.rows.titles).length, Object.values(disk.rows.byType).reduce((n, t) => n + t.rows.length, 0), 'the names of the listed cases, no other');
      await page(`(async () => { const o = await navigator.storage.getDirectory(); await o.removeEntry('DavaListesi', { recursive: true }).catch(() => {}); await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await o.getDirectoryHandle('DavaListesi', { create: true }) }); return true; })()`);
      await page(`(() => { const s = document.getElementById('listStatusSel'); s.value = ''; s.dispatchEvent(new Event('change')); const k = document.getElementById('listKindSel'); k.value = '1'; k.dispatchEvent(new Event('change')); for (const b of document.querySelectorAll('#listFormats input')) if (!b.checked) b.click(); return true; })()`);
      const shownNos = JSON.parse(await page(`JSON.stringify(Array.from(document.querySelectorAll('#listRows tr')).map((tr) => tr.children[3].textContent))`));
      await waitForCondition(() => page(`document.getElementById('listSaveBtn').disabled === false`), 10000, 100, '“Gösterilenleri kaydet”');
      await page(`document.getElementById('listSaveBtn').click(); true`);
      const savedList = await waitForCondition(() => page(`!document.getElementById('listSaved').hidden && document.getElementById('listSaved').textContent`), 15000, 150, 'the list saved').catch(async (err) => { throw new Error(`${err.message} ${await page(`document.getElementById('globalError').textContent`)}`); });
      assert.match(savedList, new RegExp(`^${shownNos.length} dava “DavaListesi” klasörüne kaydedildi: dava-listesi-\\d{8}\\.xlsx, dava-listesi-\\d{8}\\.csv, dava-listesi-\\d{8}\\.txt\\.$`));
      const listCsv = await page(`(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('DavaListesi'); for await (const [n, h] of d.entries()) if (n.endsWith('.csv')) return (await h.getFile()).text(); return ''; })()`);
      assert.deepEqual(listCsv.trim().split('\r\n').slice(1).map((l) => l.split(';')[2]), shownNos);
      await waitForCondition(() => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_takip_tercihleri_v2').then((s) => (s.katip_takip_tercihleri_v2.listFiles || []).length === 3)`), 5000, 100, 'the kinds of file are remembered');
      await page(`UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
      // Deleted by the user: the rows go from the disk too, the counts that tell new cases stay
      await page(`document.getElementById('listForgetBtn').click(); true`);
      await waitForCondition(async () => (await onDisk()) === null && (await rowsOf()) === null, 10000, 100, 'the kept list deleted');
      assert.equal((await recordOf()).byType['1'].open.length > 0, true);
      await waitForCondition(() => page(`document.getElementById('listRowsBox').hidden`), 10000, 200, 'the table goes');

      // The queue page lists every case: “Tüm davaları listele” reads the list of cases again and shows it.
      const { targetId: klUiId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/queue/queue.html?tabId=${klTab}` });
      const { sessionId: klUi } = await cdp.send('Target.attachToTarget', { targetId: klUiId, flatten: true });
      const ui = (expr) => cdp.evalInSession(klUi, expr);
      await waitForCondition(() => ui(`Boolean(document.getElementById('allBtn')) && document.getElementById('pickBlock').hidden === false`), 10000, 200, 'queue page');
      // Opened over a list, the page reads it first; the whole list is asked for after that.
      await waitForCondition(() => ui(`document.getElementById('allBtn').disabled === false`), 60000, 200, 'the queue page is ready');
      await ui(`document.getElementById('allBtn').click(); true`);
      await waitForCondition(async () => (await runOf()) !== null, 15000, 100, 'the reading from the queue page began');
      await readingOver('the list was read from the queue page');
      await waitForCondition(() => ui(`document.getElementById('listSummary').textContent.startsWith('Dava listesi (bütün yargı türleri;')`), 20000, 200, 'the whole list on the queue page');
      assert.equal(await ui(`document.getElementById('fStatus').value`), '', 'every status by default');
      assert.ok(await ui(`Array.from(document.querySelectorAll('#caseList tr')).some((tr) => tr.children[1].textContent === 'Danıştay')`), 'Danıştay rows too');
      // The filters follow one another: a court leaves only its kinds, roles and statuses
      const linked = JSON.parse(await ui(`(() => {
        const [court, type, role, status] = ['fCourt', 'fType', 'fRole', 'fStatus'].map((id) => document.getElementById(id));
        const values = (s) => [...s.options].slice(1).map((o) => o.value).sort();
        const shown = () => [...document.querySelectorAll('#caseList tr')].filter((tr) => !tr.hidden).map((tr) => [...tr.children].map((td) => td.textContent));
        const set = (s, v) => { s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); };
        const own = (rows, i) => [...new Set(rows.map((r) => (i === 6 ? r[i].replace(/\\s*\\(.*$/, '') : r[i]) || 'Belirtilmemiş'))].sort();
        const all = { types: values(type).length, rows: shown().length };
        const out = [...court.options].slice(1).map((o) => { set(court, o.value); const rows = shown(); return { rows: rows.length, courts: own(rows, 2), court: o.value, types: [values(type), own(rows, 4)], roles: [values(role), own(rows, 7)], statuses: [values(status), own(rows, 6)] }; });
        set(court, '');
        const kinds = [...type.options].slice(1).map((o) => { set(type, o.value); const rows = shown(); return { type: o.value, roles: [values(role), own(rows, 7)], statuses: [values(status), own(rows, 6)] }; });
        set(type, '');
        return JSON.stringify({ all, out, kinds, after: { types: values(type).length, rows: shown().length } });
      })()`));
      assert.ok(linked.out.length > 1 && linked.out.some((x) => x.types[0].length < linked.all.types), JSON.stringify(linked.all));
      for (const x of linked.out) {
        assert.deepEqual(x.courts, [x.court]);
        for (const k of ['types', 'roles', 'statuses']) assert.deepEqual(x[k][0], x[k][1], `${x.court}: ${k}`);
      }
      assert.ok(linked.kinds.length > 1);
      for (const x of linked.kinds) for (const k of ['roles', 'statuses']) assert.deepEqual(x[k][0], x[k][1], `${x.type}: ${k}`);
      assert.deepEqual(linked.after, linked.all, 'every choice is back');
      assert.match(await ui(`document.getElementById('listWarn').textContent`), /İcra: 1\.000 dava dosyası listelendi/);

      // A live pager: the rest of the list is read (here through the queue page's reading of the list on screen).
      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&allStatus=1&bigList=1005&pager=live&kp=1` });
      await sleep(900);
      const kpTab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*kp=1*' }).then(t => t[0]?.id)`);
      const kpTarget = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('kp=1')).targetId;
      const kpPage = (await cdp.send('Target.attachToTarget', { targetId: kpTarget, flatten: true })).sessionId;
      const inKp = (expr) => cdp.evalInSession(kpPage, expr);
      await waitForCondition(() => inKp(`Boolean(document.getElementById('a_15360'))`), 10000, 100, 'portal menu');
      await inKp(`(() => { if (document.getElementById('sub_15360').style.display === 'none') document.getElementById('a_15360').click(); document.getElementById('a_12573').click(); return true; })()`);
      await waitForCondition(() => inKp(`Boolean(document.getElementById('yargiTuru'))`), 15000, 100, 'query page');
      await inKp(`(() => { const s = document.getElementById('yargiTuru'); s.value = '2'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      await sleep(700);
      await inKp(`document.getElementById('btnQueryDoc').click(); true`);
      await waitForCondition(() => inKp(`document.querySelectorAll('#dosya_listesi_result button').length > 0`), 10000, 100, 'İcra list');
      const kpList = await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kpTab}, { type: 'READ_CASE_LIST' }).then((r) => (r && r.state) || r)`);
      assert.equal(Array.isArray(kpList.rows) && kpList.rows.length, 1005, JSON.stringify({ err: kpList.error, more: kpList.more, n: kpList.rows && kpList.rows.length }));
      assert.equal(kpList.more, false, 'the pager brought the rest');

      for (const id of [klUiId, klWatchId, klTarget, kpTarget]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
      console.log('   ok: The list of cases is read for every kind, kept as hashes, compared (new, closed, status change), shown on the watch and queue pages; the limit of 1.000 is told.');
    }

    // =========================================================================
    // SCENARIO 33: one line for all the works — a queue gives way to the short works that wait between two
    // documents of its case and goes on by itself; a long work waits for its end; more cases go to its end
    // =========================================================================
    console.log('27b. Testing Scenario 33: short works asked for while a queue runs are done between two documents, the queue goes on by itself...');
    {
      const { targetId: srHelpId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/jobs/jobs.html` });
      const { sessionId: srJobs } = await cdp.send('Target.attachToTarget', { targetId: srHelpId, flatten: true });
      const jp = (expr) => cdp.evalInSession(srJobs, expr);
      const { targetId: srFolderId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: srFolder } = await cdp.send('Target.attachToTarget', { targetId: srFolderId, flatten: true });
      await waitForCondition(async () => cdp.evalInSession(srFolder, `Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      await cdp.evalInSession(srFolder, `(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry('Sira', { recursive: true }).catch(() => {});
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle('Sira', { create: true }) });
        return true;
      })()`);
      const srDocs = async (esas) => (await cdp.evalInSession(srFolder, opfsList('Sira'))).map((x) => x.path).filter((p) => p.includes(`${esas.replace('/', '-')} - `) && !isCaseOutput(p) && !/birle[sş]ik/i.test(p)).sort();

      const openPortal = async (mark) => {
        await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&multi=1&esas=1&menuReload=1&${mark}=1` });
        await sleep(900);
        const info = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes(`${mark}=1`));
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
        const tab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*${mark}=1*' }).then((t) => t[0]?.id)`);
        const run = (expr) => cdp.evalInSession(sessionId, expr).catch(() => null);
        await waitForCondition(() => run(`Boolean(document.getElementById('a_12573'))`), 10000, 100, 'portal menu');
        return { tab, targetId: info.targetId, run };
      };
      const sr = await openPortal('sira');
      const other = await openPortal('sirb');
      const COURT = 'Örnek 1. Asliye Hukuk Mahkemesi';
      const H = {};
      for (const no of ['2023/101', '2023/103', '2023/107']) H[no] = await cdp.evalInSession(swSession, `UyapDownloader.sha256Hex(UyapDownloader.buildCaseSignature('${no} - ${COURT} - Hukuk Dava Dosyası'))`);
      const q1 = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', yargiBirimi: '', mahkeme: '' }, radios: {} };
      const order = () => jp(`chrome.storage.session.get('katip_is_sirasi').then((s) => s.katip_is_sirasi || { jobs: [], done: [], turn: '' })`);
      const queueOf = () => jp(`chrome.storage.session.get('katip_dava_kuyrugu').then((s) => s.katip_dava_kuyrugu || null)`);
      const told = async (label) => { const st = await getTabState(sr.tab).catch(() => null); return `${label}\n${JSON.stringify({ order: await order(), queue: await queueOf(), action: st && st.currentActionText, logs: st && st.recentLogs.slice(0, 12).map((l) => l.text) }, null, 1)}`; };
      const when = (test, label, ms = 90000) => waitForCondition(async () => { const o = await order(); return test(o) ? o : null; }, ms, 100, label).catch(async (err) => { throw new Error(await told(err.message)); });
      const jobOf = (o, kind) => o.jobs.find((j) => j.kind === kind);
      const toTab = (tab, message) => jp(`chrome.tabs.sendMessage(${tab}, ${JSON.stringify(message)})`);

      await toTab(sr.tab, { type: 'UPDATE_SETTINGS', settings: { skipCompleted: true, delayMs: 2500, maxConcurrency: 1, pageRefresh: false, convertMode: 'none' } });
      await bringToFront(cdp, 'sira=1');
      const began = await toTab(sr.tab, { type: 'QUEUE_START', cases: [{ h: H['2023/101'], q: 0 }, { h: H['2023/103'], q: 0 }], queries: [q1] });
      assert.ok(began && began.ok && !began.queued, JSON.stringify(began).slice(0, 400));
      await waitForCondition(async () => { const q = await queueOf(); const st = await getTabState(sr.tab); return q && q.cases[0].status === 'running' && st && st.progress && st.progress.total > 0; }, 60000, 100, 'the first case under way').catch(async (err) => { throw new Error(await told(err.message)); });

      // a) Asked for while the first case is downloaded: a case is to be hidden. The queue gives way between
      //    two documents, and the portal's question comes while the user is still there.
      const hide = await jp(`chrome.runtime.sendMessage({ type: 'HIDE_JOB_START', kind: 'hide', items: [{ key: '1', no: '2023/109', court: '${COURT}', type: 'Hukuk Dava Dosyası', opened: '01/02/2024' }] })`);
      assert.equal(hide.queued && hide.queued.text, 'Dava dosyası gizleme sıraya alındı: Birden çok dava, süren evrak bitince ara verecek.', JSON.stringify(hide));
      const asks = await when((o) => jobOf(o, 'hide') && jobOf(o, 'hide').state === 'user', 'the portal’s question');
      assert.deepEqual([jobOf(asks, 'queue').state, jobOf(asks, 'queue').kept], ['yielded', true]);
      const qThen = await queueOf();
      assert.deepEqual([qThen.cases[0].status, qThen.current, qThen.state], ['running', H['2023/101'], 'running'], 'in the middle of the first case');
      assert.ok((await srDocs('2023/101')).length < 2, 'not after its last document');

      //    Meanwhile: a reading of the hidden cases, a hearings query on its page, and, in the other UYAP tab,
      //    a reading of the list wait for the question. A download is long: it waits for the end of the queue.
      const read = await jp(`chrome.runtime.sendMessage({ type: 'HIDE_JOB_START', kind: 'read', items: [] })`);
      assert.equal(read.queued && read.queued.text, 'Gizli dava dosyaları listesinin okunması sıraya alındı: Dava dosyası gizleme bitince başlayacak.', JSON.stringify(read));
      const { targetId: srHearId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/hearings/hearings.html?tabId=${sr.tab}` });
      const { sessionId: srHear } = await cdp.send('Target.attachToTarget', { targetId: srHearId, flatten: true });
      const hp = (expr) => cdp.evalInSession(srHear, expr);
      await waitForCondition(() => hp(`Boolean(document.getElementById('aheadBtn')) && Boolean(UyapDownloader.workTurn)`), 10000, 100, 'the hearings page');
      await hp(`(() => { document.getElementById('fromDay').value = new Date().toISOString().slice(0, 10); document.getElementById('toDay').value = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10); document.getElementById('toDay').dispatchEvent(new Event('input')); document.getElementById('rangeBtn').click(); document.getElementById('confirmBtn').click(); return true; })()`);
      await waitForCondition(() => hp(`document.getElementById('runNow').textContent.includes('Duruşma sorgusu sıraya alındı: Dava dosyası gizleme bitince başlayacak.')`), 10000, 100, 'the hearings page tells what it waits for')
        .catch(async (err) => { throw new Error(await told(`${err.message} ${await hp(`document.getElementById('runNow').textContent`)}`)); });
      const list = await toTab(other.tab, { type: 'WATCH_CHECK', list: 'only', types: ['1'] });
      assert.match(list.queued && list.queued.text, /^Dava listesinin okunması sıraya alındı: /, JSON.stringify(list).slice(0, 300));
      const scan = await toTab(other.tab, { type: 'SCAN_ALL_PAGES' });
      const dl = await toTab(other.tab, { type: 'START_BATCH', caseHash: H['2023/107'], query: q1 });
      assert.equal(dl.queued && dl.queued.text, 'Dava indirme sıraya alındı: Birden çok dava bitince başlayacak.', JSON.stringify(dl).slice(0, 300));
      // The İşler page: the works that wait, each with why; one is taken out of the line, nothing asked
      const waitingCards = () => jp(`[...document.querySelectorAll('[data-section="waiting"] .job')].map((c) => [c.querySelector('strong').textContent, c.querySelector('.job-state').textContent, [...c.querySelectorAll('button')].map((b) => b.textContent).join()])`);
      await waitForCondition(async () => (await waitingCards()).length === 5, 10000, 100, 'the waiting works on the İşler page').catch(async (err) => { throw new Error(await told(`${err.message} ${JSON.stringify(await waitingCards())}`)); });
      assert.deepEqual((await waitingCards()).map((c) => c[0]), ['Gizli dava dosyaları listesinin okunması', 'Duruşma sorgusu', 'Dava listesinin okunması', 'Evrakların sayılması', 'Dava indirme']);
      assert.ok((await waitingCards()).every((c) => c[1] === 'Bekliyor' && c[2] === 'Sıradan çıkar'), JSON.stringify(await waitingCards()));
      assert.match(await jp(`document.getElementById('katipWorkStrip').textContent`), /Dava dosyası gizleme.*5 iş bekliyor/);
      await jp(`document.querySelector('.job[data-id="${scan.queued.id}"] [data-act="leave"]').click(); true`);
      await waitForCondition(async () => (await waitingCards()).length === 4, 5000, 100, 'taken out of the line');
      // More cases go to the end of the queue under way
      const more = await toTab(sr.tab, { type: 'QUEUE_START', cases: [{ h: H['2023/107'], q: 0 }], queries: [q1] });
      assert.equal(more.ok && more.state.told, '1 dava süren dava kuyruğunun sonuna eklendi.', JSON.stringify(more).slice(0, 300));
      assert.equal(jobOf(await order(), 'queue').state, 'yielded', 'it waits on');

      // b) Answered: the short works are done one after another, in the order asked for
      const jobAt = (await jp(`chrome.runtime.sendMessage({ type: 'HIDE_JOB_GET' })`)).job.at;
      await jp(`chrome.runtime.sendMessage({ type: 'HIDE_JOB_CONSENT', yes: false, jobAt: ${jobAt} })`);
      await waitForCondition(() => jp(`document.querySelector('.job[data-kind="queue"] .job-state').textContent === 'Ara verdi'`), 5000, 50, 'told on the İşler page');
      await waitForCondition(() => hp(`document.getElementById('runStatus').textContent === 'Tamamlandı'`), 90000, 200, 'the hearings are queried').catch(async (err) => { throw new Error(await told(`${err.message} ${await hp(`document.getElementById('runNow').textContent`)}`)); });
      const back = await when((o) => { const q = jobOf(o, 'queue'); return q && q.state === 'running' && !q.starting; }, 'the queue goes on by itself');
      assert.deepEqual(back.done.slice(0, 4).map((j) => [j.kind, j.state]), [['list', 'done'], ['hearings', 'done'], ['hiddenList', 'done'], ['hide', 'done']], await told('the short works'));
      assert.deepEqual(back.jobs.filter((j) => j.state === 'waiting').map((j) => j.kind), ['download'], 'the long one waits on');

      // c) The queue ends with every case; then the download that waited: its case is opened in its own tab
      await when((o) => !jobOf(o, 'queue'), 'the queue ended', 150000);
      const qEnd = await queueOf();
      assert.deepEqual(qEnd.cases.map((c) => [c.h === H['2023/101'] ? 1 : c.h === H['2023/103'] ? 2 : 3, c.status]), [[1, 'done'], [2, 'done'], [3, 'done']], JSON.stringify(qEnd.cases));
      assert.equal(qEnd.cases[0].tries, qThen.cases[0].tries, 'the case that gave way was gone on with, not begun again');
      await when((o) => !o.jobs.length && o.done.some((j) => j.kind === 'download' && j.state === 'done'), 'the download that waited', 120000);
      const dlState = await getTabState(other.tab);
      assert.equal(dlState.caseHash, H['2023/107'], 'the case it was asked for');
      assert.ok(dlState.progress.skipped > 0 && dlState.progress.completed === 0, `downloaded by the queue already: ${JSON.stringify(dlState.progress)}`);
      assert.deepEqual([(await srDocs('2023/101')).length, (await srDocs('2023/103')).length], [2, 3], 'nothing is missing, nothing twice');
      assert.ok((await srDocs('2023/107')).length > 0);

      // d) A page that names its case is given that case, whichever is open in the tab by then
      const manifest = await jp(`(async () => {
        const id = crypto.randomUUID();
        const ask = () => chrome.tabs.sendMessage(${other.tab}, { type: 'BUILD_SYNC_MANIFEST', ticket: id, caseHash: '${H['2023/101']}', query: ${JSON.stringify(q1)} });
        const first = await ask();
        if (!first.queued) return { first };
        for (let i = 0; i < 200; i += 1) {
          const t = await chrome.runtime.sendMessage({ type: 'WORK_TICKET', id });
          if (t.state === 'ready') return ask();
          if (t.state === 'gone') return { gone: t.text };
          await new Promise((r) => setTimeout(r, 200));
        }
        return { late: true };
      })()`);
      assert.equal(manifest.ok && manifest.state.caseHash, H['2023/101'], JSON.stringify(manifest).slice(0, 400));
      await when((o) => !o.jobs.length, 'the line is empty', 10000);
      const text = JSON.stringify([await order(), await jp(`chrome.storage.session.get('katip_is_istekleri').then((s) => s.katip_is_istekleri || {})`)]);
      assert.ok(!/Asliye|2023\/1/.test(text), `no name of a case is kept: ${text}`);
      await jp(`chrome.runtime.sendMessage({ type: 'QUEUE_ACTION', action: { type: 'clear' } })`);
      for (const id of [srHelpId, srFolderId, srHearId, sr.targetId, other.targetId]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
      console.log('   ok: Works asked for meanwhile wait in one line; the queue gives way to the short ones between two documents and goes on by itself, the long ones follow it; every document is there once.');
    }

    // =========================================================================
    // SCENARIO 34: giving way in the middle of a case — a download, running or paused, and a check of the watch
    // let short works before them; what is saved is the same as without them
    // =========================================================================
    console.log('27c. Testing Scenario 34: a download that gives way (running, paused, for longer than its list may be kept) saves the same files; a check of the watch gives way to a reading of the list...');
    {
      const { targetId: arJobsId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/jobs/jobs.html` });
      const { sessionId: arJobs } = await cdp.send('Target.attachToTarget', { targetId: arJobsId, flatten: true });
      const jp = (expr) => cdp.evalInSession(arJobs, expr);
      const { targetId: arFolderId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: arFolder } = await cdp.send('Target.attachToTarget', { targetId: arFolderId, flatten: true });
      const fp = (expr) => cdp.evalInSession(arFolder, expr);
      await waitForCondition(() => fp(`Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&multi=1&esas=1&menuReload=1&dblclick=1&archiveDoc=MOCK_ATT_P1_2_3:repeat&ara=1` });
      await sleep(900);
      const arInfo = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('ara=1'));
      const { sessionId: arPage } = await cdp.send('Target.attachToTarget', { targetId: arInfo.targetId, flatten: true });
      const inPage = (expr) => cdp.evalInSession(arPage, expr).catch(() => null);
      const tab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*ara=1*' }).then((t) => t[0]?.id)`);
      await waitForCondition(() => inPage(`Boolean(document.getElementById('a_12573'))`), 10000, 100, 'portal menu');
      const COURT = 'Örnek 1. Asliye Hukuk Mahkemesi';
      const H = {};
      for (const no of ['2024/999', '2023/101', '2023/103', '2023/107']) H[no] = await cdp.evalInSession(swSession, `UyapDownloader.sha256Hex(UyapDownloader.buildCaseSignature('${no} - ${COURT} - Hukuk Dava Dosyası'))`);
      const q1 = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', yargiBirimi: '', mahkeme: '' }, radios: {} };
      const toTab = (message) => jp(`chrome.tabs.sendMessage(${tab}, ${JSON.stringify(message)})`);
      const toBg = (message) => jp(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
      const session = (key) => jp(`chrome.storage.session.get('${key}').then((s) => s['${key}'] || null)`);
      const RECORD = `katip_yenile_surdur_${tab}`;
      const order = async () => (await session('katip_is_sirasi')) || { jobs: [], done: [], turn: '' };
      const told = async (label) => { const st = await getTabState(tab).catch(() => null); return `${label}\n${JSON.stringify({ order: await order(), run: await session('katip_takip_denetimi'), status: st && st.runStatus, progress: st && st.progress, error: st && st.lastError, action: st && st.currentActionText, logs: st && st.recentLogs.slice(0, 25).map((l) => l.text) }, null, 1)}`; };
      const when = (test, label, ms = 90000) => waitForCondition(async () => { const o = await order(); return test(o) ? o : null; }, ms, 60, label).catch(async (err) => { throw new Error(await told(err.message)); });
      const jobOf = (o, kind) => o.jobs.find((j) => j.kind === kind);
      const loads = async () => Number(await inPage(`window.__mockLoads`)) || 0;
      const settings = { skipCompleted: false, delayMs: 700, maxConcurrency: 2, pageRefresh: false, convertMode: 'pdf', keepOriginals: true, extractArchives: 'unmerged', skipRepeatingArchives: true };

      /** The files of the folder with their digests; those that tell the time of the run apart. */
      const saved = async (name) => fp(`(async () => {
        let out = {};
        const hex = async (f) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
        const walk = async (dir, prefix) => {
          for await (const [n, h] of dir.entries()) {
            if (h.kind === 'directory') await walk(h, prefix + n + '/');
            else out[prefix + n] = await hex(await h.getFile());
          }
        };
        // (log.txt is written again after the end: a file of that writing may go while the folder is listed)
        for (let i = 1; ; i += 1) {
          out = {};
          try {
            await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('${name}'), '');
            return out;
          } catch (err) {
            if (err.name !== 'NotFoundError' || i === 5) throw err;
            await new Promise((r) => setTimeout(r, 300));
          }
        }
      })()`);
      const docsOf = (files) => Object.fromEntries(Object.entries(files).filter(([p]) => !isCaseOutput(p)).sort());
      const start = async (name) => {
        await fp(`(async () => {
          const opfs = await navigator.storage.getDirectory();
          await opfs.removeEntry('${name}', { recursive: true }).catch(() => {});
          await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle('${name}', { create: true }) });
          return true;
        })()`);
        await bringToFront(cdp, 'ara=1');
        const r = await toTab({ type: 'START_BATCH', caseHash: H['2024/999'], query: q1, settings });
        assert.ok(r && r.ok, JSON.stringify(r).slice(0, 300));
      };
      const partWay = (n) => waitForCondition(async () => { const st = await getTabState(tab); return st && st.runStatus === 'RUNNING' && st.progress && st.progress.completed >= n ? st : null; }, 60000, 60, `${n} documents saved`).catch(async (err) => { throw new Error(await told(err.message)); });
      const ended = async (label) => {
        await when((o) => !o.jobs.length && o.done[0] && o.done[0].kind === 'download', label, 150000);
        const st = await getTabState(tab);
        assert.equal(st.runStatus, 'COMPLETED', await told(label));
        return st;
      };

      // a) Without a break: what the others are compared with
      await start('AraYok');
      const plain = await ended('the download without a break');
      const files = await saved('AraYok');
      const docs = docsOf(files);
      assert.equal(plain.progress.completed, 9, JSON.stringify(plain.progress));
      assert.ok(Object.keys(docs).some((p) => /\.txt$/.test(p)) && !Object.keys(docs).some((p) => /\.zip$/.test(p)), `the archive that repeats its document’s files is a note: ${Object.keys(docs).join('\n')}`);
      const same = async (name, st, label) => {
        assert.deepEqual(docsOf(await saved(name)), docs, `${label}: the same files with the same content`);
        assert.deepEqual(Object.keys(await saved(name)).filter((p) => !/log/.test(p)).sort(), Object.keys(files).filter((p) => !/log/.test(p)).sort(), `${label}: index and report as well`);
        assert.deepEqual([st.progress.completed, st.progress.skipped, st.progress.failed], [9, 0, 0], `${label}: ${JSON.stringify(st.progress)}`);
        assert.deepEqual([st.finishSummary.main.downloaded, st.finishSummary.attachments.downloaded], [plain.finishSummary.main.downloaded, plain.finishSummary.attachments.downloaded]);
        assert.equal(await session(RECORD), null, `${label}: nothing is kept of the run`);
      };

      // b) Running: a short work asked for is done after the documents under way, then the download goes on. The
      //    page refresh setting is off all along.
      await start('AraVar');
      await partWay(4);
      const read = await toBg({ type: 'HIDE_JOB_START', kind: 'read', items: [] });
      assert.equal(read.queued && read.queued.text, 'Gizli dava dosyaları listesinin okunması sıraya alındı: Dava indirme, süren evrak bitince ara verecek.', JSON.stringify(read));
      await when((o) => jobOf(o, 'download') && jobOf(o, 'download').state === 'yielded', 'the download gave way');
      const kept = await session(RECORD);
      assert.ok(kept && Array.isArray(kept.items) && kept.items.filter((x) => x.runOutcome).length < 9, 'in the middle of the case');
      assert.ok(!JSON.stringify(kept).includes(`2024/999 - ${COURT}`) && !JSON.stringify(kept).includes('UYAP_Evraklar/'), 'no title of the case, no planned path');
      await waitForCondition(() => jp(`document.querySelector('.job[data-kind="download"] .job-state')?.textContent === 'Ara verdi'`), 5000, 50, 'told on the İşler page');
      await same('AraVar', await ended('the download that gave way'), 'gave way');
      const o1 = await order();
      assert.deepEqual(o1.done.slice(0, 2).map((j) => [j.kind, j.state]), [['download', 'done'], ['hiddenList', 'done']]);
      assert.equal((await getTabState(tab)).sessionRefresh.count, 0, 'not a page refresh of the setting');

      // c) Paused, its page given to a hearings query (which leaves the portal on another page), paused again; gone
      //    on with there: the portal's menu loads the page on the way to the case.
      await start('AraSurdur');
      await partWay(3);
      await toTab({ type: 'PAUSE_BATCH' });
      await when((o) => jobOf(o, 'download') && jobOf(o, 'download').state === 'paused', 'paused');
      const open = { type: 'HEARINGS_STEP', action: 'open', ticket: 'ara-sorgu' };
      assert.ok((await toTab(open)).queued);
      await waitForCondition(async () => (await toBg({ type: 'WORK_TICKET', id: 'ara-sorgu' })).state === 'ready', 60000, 100, 'the turn of the query').catch(async (err) => { throw new Error(await told(err.message)); });
      await waitForCondition(async () => { const r = await jp(`chrome.tabs.sendMessage(${tab}, ${JSON.stringify(open)}).catch(() => null)`); return r && r.ok && r.state && r.state.ready; }, 60000, 300, 'the page of the hearings').catch(async (err) => { throw new Error(await told(err.message)); });
      await toTab({ type: 'HEARINGS_STOP', end: true });
      await when((o) => jobOf(o, 'download') && jobOf(o, 'download').state === 'paused' && !jobOf(o, 'download').kept, 'paused again after the query');
      await waitForCondition(async () => { const r = await session(RECORD); return r && r.lean && r.paused; }, 15000, 100, 'only the lean record while it waits').catch(async (err) => { throw new Error(await told(err.message)); });
      assert.ok(!JSON.stringify(await session(RECORD)).includes('MOCK_DOC'));
      const resumed = await toTab({ type: 'RESUME_BATCH' });
      assert.ok(resumed && resumed.ok && !resumed.queued, JSON.stringify(resumed).slice(0, 300));
      await same('AraSurdur', await ended('the download gone on with after it was put back'), 'gone on with');

      // d) Paused by the user: the page is given to the short work and the run is paused again after it; nothing is
      //    done on the portal for it. A second one takes longer than the list may be kept.
      await start('AraDurak');
      await partWay(3);
      await toTab({ type: 'PAUSE_BATCH' });
      await when((o) => jobOf(o, 'download') && jobOf(o, 'download').state === 'paused', 'paused');
      // (A work asked for in this tab: one that names no tab is done in another UYAP tab, when there is one.)
      const again = await toTab({ type: 'WATCH_CHECK', list: 'only', types: ['1'] });
      assert.match(again.queued && again.queued.text, /: Dava indirme duraklatıldı; sekmesini bırakınca başlayacak\.$/, JSON.stringify(again));
      const paused = await when((o) => jobOf(o, 'download') && jobOf(o, 'download').state === 'paused' && !jobOf(o, 'download').kept && o.done[0].kind === 'list', 'paused again');
      assert.equal(paused.turn, '', 'it holds nothing up');
      const stPaused = await waitForCondition(async () => { const st = await getTabState(tab); return st && st.runStatus === 'PAUSED' ? st : null; }, 15000, 100, 'the page shows it paused').catch(async (err) => { throw new Error(await told(err.message)); });
      assert.deepEqual([stPaused.pauseReason, stPaused.progress.total], ['USER', 9]);
      await sleep(1500);
      assert.equal((await getTabState(tab)).runStatus, 'PAUSED');
      assert.ok(!JSON.stringify(await session(RECORD)).includes('MOCK_DOC'), 'its list is in the memory of its page again');
      const doneThen = Object.keys(docsOf(await saved('AraDurak'))).length;
      const step = { type: 'HEARINGS_STEP', action: 'open', ticket: 'ara-bilet' };
      const hearing = await toTab(step);
      assert.match(hearing.queued && hearing.queued.text, /sekmesini bırakınca başlayacak/, JSON.stringify(hearing).slice(0, 300));
      await waitForCondition(async () => (await toBg({ type: 'WORK_TICKET', id: 'ara-bilet' })).state === 'ready', 60000, 100, 'the turn of the second one').catch(async (err) => { throw new Error(await told(err.message)); });
      await jp(`chrome.storage.session.get('${RECORD}').then((s) => chrome.storage.session.set({ '${RECORD}': { ...s['${RECORD}'], savedAt: Date.now() - 20 * 60 * 1000 } }))`);
      assert.ok((await session(RECORD)).items.some((x) => x.inMemoryEvrakId));
      // Resumed meanwhile: it goes on by itself after the short work
      const on = await toTab({ type: 'RESUME_BATCH' });
      assert.match(on.queued && on.queued.text, /^Dava indirme sürdürülecek: Duruşma sorgusu bittikten sonra kendiliğinden sürecek\.$/, JSON.stringify(on).slice(0, 300));
      const loadsBefore = await loads();
      await toBg({ type: 'WORK_CANCEL', id: 'ara-bilet' });
      const lean = await waitForCondition(async () => { const r = await session(RECORD); return r && r.lean ? r : null; }, 20000, 20, 'the kept list is let go').catch(async (err) => { throw new Error(await told(err.message)); });
      assert.ok(lean.items === null && !JSON.stringify(lean).includes('MOCK_DOC'), 'no evrak id is left');
      const stEnd = await ended('the download that was paused');
      assert.ok(doneThen > 0 && loadsBefore >= 0);
      await same('AraDurak', stEnd, 'paused');

      // e) A check of the watch gives way between two cases, to a reading of the list (kept in the same record)
      await toBg({ type: 'WATCH_ACTION', action: { type: 'clear' } });
      await toBg({ type: 'WATCH_ACTION', action: { type: 'add', cases: ['2023/101', '2023/103', '2023/107'].map((no) => ({ h: H[no], q: 0, no })), queries: [q1], every: 1 } });
      const check = await toTab({ type: 'WATCH_CHECK', hs: ['2023/101', '2023/103', '2023/107'].map((no) => H[no]), list: false });
      assert.ok(check && check.ok && !check.queued, JSON.stringify(check).slice(0, 300));
      const first = await waitForCondition(async () => { const r = await session('katip_takip_denetimi'); return r && r.current ? r : null; }, 60000, 50, 'the first case of the check').catch(async (err) => { throw new Error(await told(err.message)); });
      const list = await toTab({ type: 'WATCH_CHECK', list: 'only', types: ['1'] });
      assert.equal(list.queued && list.queued.text, 'Dava listesinin okunması sıraya alındı: Takip denetimi, süren adım bitince ara verecek.', JSON.stringify(list).slice(0, 300));
      const gave = await waitForCondition(async () => { const r = await session('katip_takip_denetimi'); return r && r.before ? r : null; }, 90000, 50, 'the reading of the list in between').catch(async (err) => { throw new Error(await told(err.message)); });
      assert.deepEqual([gave.before.id, gave.before.away, gave.before.current, gave.before.done.length < 3], [first.id, true, '', true]);
      await when((o) => !o.jobs.length && o.done[0] && o.done[0].kind === 'watch', 'the check is over', 150000);
      const o2 = await order();
      assert.deepEqual(o2.done.slice(0, 2).map((j) => [j.kind, j.state]), [['watch', 'done'], ['list', 'done']], await told('the check and the reading'));
      assert.deepEqual([o2.done[0].progress.done, o2.done[0].progress.total], [3, 3], 'every case was looked at');
      await toBg({ type: 'WATCH_ACTION', action: { type: 'clear' } });
      for (const id of [arJobsId, arFolderId, arInfo.targetId]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
      console.log('   ok: A download that gave way between two documents, while running and while paused, saved the same files with the same content; nothing of it was kept past its time; the check of the watch went on after the reading of the list.');
    }

    // =========================================================================
    // SCENARIO 35: special cases of the line — a case to hide that waits in the queue or is being downloaded,
    // the UYAP session that ends while works wait, a UYAP tab that leaves the portal
    // =========================================================================
    console.log('27d. Testing Scenario 35: a case to hide that is in the queue is asked about; the line stops when the session ends or the tab leaves the portal, and goes on once the user says so...');
    {
      const openPage = async (path) => {
        const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/${path}` });
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
        return { targetId, run: (expr) => cdp.evalInSession(sessionId, expr) };
      };
      const jobs = await openPage('src/jobs/jobs.html');
      const folder = await openPage('src/sync/sync.html?tabId=1');
      const hidden = await openPage('src/hidden/hidden.html');
      const jp = jobs.run;
      await waitForCondition(() => folder.run(`Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore)`), 10000, 150, 'extension page');
      await waitForCondition(() => hidden.run(`Boolean(globalThis.UyapDownloader && UyapDownloader.startHideWork)`), 10000, 150, 'the page of the hidden cases');
      const useOwn = (name) => folder.run(`(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry('${name}', { recursive: true }).catch(() => {});
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle: await opfs.getDirectoryHandle('${name}', { create: true }) });
        return true;
      })()`);
      const docsIn = async (name, esas) => (await folder.run(opfsList(name))).map((x) => x.path).filter((p) => p.includes(`${esas.replace('/', '-')} - `) && !isCaseOutput(p) && !/birle[sş]ik/i.test(p)).sort();
      const portalUrl = `${baseUrl}?portal=1&multi=1&esas=1&menuReload=1&ozel=1`;
      await cdp.send('Target.createTarget', { url: portalUrl });
      await sleep(900);
      const info = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('ozel=1'));
      const { sessionId: page } = await cdp.send('Target.attachToTarget', { targetId: info.targetId, flatten: true });
      const inPage = (expr) => cdp.evalInSession(page, expr).catch(() => null);
      const tab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*ozel=1*' }).then((t) => t[0]?.id)`);
      await waitForCondition(() => inPage(`Boolean(document.getElementById('a_12573'))`), 10000, 100, 'portal menu');
      const COURT = 'Örnek 1. Asliye Hukuk Mahkemesi';
      const titleOf = (no) => `${no} - ${COURT} - Hukuk Dava Dosyası`;
      const H = {};
      for (const no of ['2023/101', '2023/103', '2023/107', '2023/109']) H[no] = await cdp.evalInSession(swSession, `UyapDownloader.sha256Hex(UyapDownloader.buildCaseSignature('${titleOf(no)}'))`);
      const q1 = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', yargiBirimi: '', mahkeme: '' }, radios: {} };
      const session = (key) => jp(`chrome.storage.session.get('${key}').then((s) => s['${key}'] || null)`);
      const order = async () => (await session('katip_is_sirasi')) || { jobs: [], done: [], notes: [], turn: '' };
      const queueOf = () => session('katip_dava_kuyrugu');
      const toTab = (message) => jp(`chrome.tabs.sendMessage(${tab}, ${JSON.stringify(message)})`);
      const toBg = (message) => jp(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
      const told = async (label) => { const st = await getTabState(tab).catch(() => null); return `${label}\n${JSON.stringify({ order: await order(), queue: await queueOf(), hide: (await toBg({ type: 'HIDE_JOB_GET' })).job, status: st && st.runStatus, action: st && st.currentActionText, logs: st && st.recentLogs.slice(0, 14).map((l) => l.text) }, null, 1)}`; };
      const when = (test, label, ms = 90000) => waitForCondition(async () => { const o = await order(); return test(o) ? o : null; }, ms, 60, label).catch(async (err) => { throw new Error(await told(err.message)); });
      const jobOf = (o, kind) => o.jobs.find((j) => j.kind === kind);
      const startQueue = async (name, nos) => {
        await useOwn(name);
        await toBg({ type: 'QUEUE_ACTION', action: { type: 'clear' } });
        await bringToFront(cdp, 'ozel=1');
        const r = await toTab({ type: 'QUEUE_START', cases: nos.map((no) => ({ h: H[no], q: 0 })), queries: [q1] });
        assert.ok(r && r.ok && !r.queued, JSON.stringify(r).slice(0, 300));
        await waitForCondition(async () => { const q = await queueOf(); const st = await getTabState(tab); return q && q.cases[0].status === 'running' && st && st.runStatus === 'RUNNING' && st.progress && st.progress.total > 0; }, 60000, 60, 'the first case under way').catch(async (err) => { throw new Error(await told(err.message)); });
      };
      const queueEnds = () => waitForCondition(async () => { const q = await queueOf(); return q && q.state === 'done' ? q : null; }, 150000, 200, 'the queue is done').catch(async (err) => { throw new Error(await told(err.message)); });
      /** “Gizle” of a page of Kâtip, up to the question about the cases in the queue; gives what it asks. */
      const askToHide = async (nos) => {
        await hidden.run(`(() => { window.__sonuc = null; UyapDownloader.startHideWork('hide', ${JSON.stringify(nos.map((no) => ({ h: H[no], key: '1', no, court: COURT, type: 'Hukuk Dava Dosyası', opened: '' })))}, ${JSON.stringify(nos.map(titleOf))}).then((r) => { window.__sonuc = { r }; }, (e) => { window.__sonuc = { error: e.message }; }); return true; })()`);
        return waitForCondition(() => hidden.run(`(() => { const d = document.querySelector('dialog.in-download[open]'); return d ? { title: d.querySelector('h2').textContent, items: [...d.querySelectorAll('li')].map((x) => x.textContent), text: [...d.querySelectorAll('p')].map((x) => x.textContent).join(' '), buttons: [...d.querySelectorAll('button')].map((b) => b.textContent), focus: document.activeElement.textContent } : null; })()`), 10000, 60, 'the question about the queue')
          .catch(async (err) => { throw new Error(await told(`${err.message} ${JSON.stringify(await hidden.run('window.__sonuc'))}`)); });
      };
      const choose = async (answer) => {
        await hidden.run(`document.querySelector('dialog.in-download[open] [data-answer="${answer}"]').click(); true`);
        return waitForCondition(() => hidden.run('window.__sonuc'), 15000, 60, 'what became of the answer');
      };
      const portalAsks = async () => { const o = await when((x) => jobOf(x, 'hide') && jobOf(x, 'hide').state === 'user', 'the portal’s question', 120000); return { o, job: (await toBg({ type: 'HIDE_JOB_GET' })).job }; };
      const agree = async (job) => {
        assert.equal((await toBg({ type: 'HIDE_JOB_CONSENT', yes: true, jobAt: job.at })).consent, 'yes');
        await when((o) => !jobOf(o, 'hide') && o.done.some((d) => d.kind === 'hide'), 'the hiding is over');
      };
      const settings = { skipCompleted: true, delayMs: 2500, maxConcurrency: 1, pageRefresh: false, convertMode: 'none' };
      await toTab({ type: 'UPDATE_SETTINGS', settings });

      // a) A case that waits in the queue: nothing is done until the user has chosen; “Önce indir, sonra gizle”
      await startQueue('OzelA', ['2023/101', '2023/103', '2023/107']);
      const one = await askToHide(['2023/103']);
      assert.deepEqual(one, {
        title: 'Gizlenecek davanın indirilmesi bitmedi', items: [], focus: 'Vazgeç',
        text: `${titleOf('2023/103')} dava kuyruğunda bekliyor. Gizlenen dava portal sorgularında listelenmeyebileceği için sonradan indirilemeyebilir.`,
        buttons: ['Vazgeç', 'Kuyruktan çıkar ve gizle', 'Önce indir, sonra gizle']
      });
      assert.equal(jobOf(await order(), 'hide'), undefined);
      assert.deepEqual(await choose('no'), { r: false });
      assert.equal(jobOf(await order(), 'hide'), undefined, '“Vazgeç”: nothing waits');
      await askToHide(['2023/103']);
      assert.deepEqual(await choose('after'), { r: 'queued' });
      assert.deepEqual([jobOf(await order(), 'hide').after, jobOf(await order(), 'queue').state], [[H['2023/103']], 'running']);
      const first = await portalAsks();
      const qThen = await queueOf();
      assert.equal(qThen.cases[1].status, 'done', `downloaded before the portal’s question: ${JSON.stringify(qThen.cases)}`);
      assert.equal(qThen.cases[2].status === 'done', false, 'the queue gave way with a case left');
      // The queue waits for the answer: two minutes, and every text says so
      assert.equal(first.job.consentMs, 120000);
      const left = jobOf(first.o, 'hide').until - Date.now();
      assert.ok(left > 90000 && left <= 120000, String(left));
      await waitForCondition(() => jp(`(() => { const b = document.querySelector('.job[data-kind="hide"] [data-act="ask"]'); if (b) b.click(); return Boolean(b); })()`), 10000, 60, 'the question is offered on the İşler page');
      const step = await waitForCondition(() => jp(`[...document.querySelectorAll('dialog.katip-hide[open] p')].map((p) => p.textContent).find((t) => t.includes('yanıt vermezseniz')) || ''`), 10000, 60, 'the portal’s question on the İşler page');
      assert.match(step, /Vazgeçerseniz ya da 2 dakika içinde yanıt vermezseniz/);
      await jp(`document.querySelector('dialog.katip-hide[open] .actions .btn-secondary').click(); true`);
      await when((o) => !jobOf(o, 'hide') && o.done.some((d) => d.kind === 'hide'), 'the hiding is over');
      const qA = await queueEnds();
      assert.deepEqual(qA.cases.map((c) => [c.status, Boolean(c.hiddenByUser)]), [['done', false], ['done', false], ['done', false]], 'what was downloaded stays so');
      assert.deepEqual(await inPage('__mockHiddenList()'), ['2023/103']);
      assert.equal((await docsIn('OzelA', '2023/103')).length, 3);

      // b) The case under way and one that waits: “Kuyruktan çıkar ve gizle”; the queue goes on with the rest
      await startQueue('OzelB', ['2023/101', '2023/107', '2023/109']);
      const two = await askToHide(['2023/101', '2023/109']);
      assert.deepEqual([two.title, two.items], ['Gizlenecek 2 davanın indirilmesi bitmedi', [`${titleOf('2023/101')}Şu anda indiriliyor.`, `${titleOf('2023/109')}Dava kuyruğunda bekliyor.`]]);
      assert.deepEqual(await choose('drop'), { r: 'queued' });
      assert.deepEqual((await queueOf()).cases.map((c) => c.status === 'skipped'), [true, false, true]);
      await agree((await portalAsks()).job);
      const qB = await queueEnds();
      // (The portal lists 2023/101 twice in that court: Kâtip does not hide it, and the queue does not say it was hidden.)
      assert.deepEqual(qB.cases.map((c) => [c.status, Boolean(c.hiddenByUser), c.error]), [['skipped', false, ''], ['done', false, ''], ['skipped', true, '']], await told('the queue after the hiding'));
      assert.ok((await docsIn('OzelB', '2023/107')).length > 0);
      assert.equal((await docsIn('OzelB', '2023/109')).length, 0);
      const queuePage = await openPage(`src/queue/queue.html?tabId=${tab}`);
      const badges = await waitForCondition(async () => { const b = await queuePage.run(`[...document.querySelectorAll('.queue-item .badge')].map((x) => x.textContent)`); return b && b.length === 3 ? b : null; }, 15000, 100, 'the queue on its page');
      assert.deepEqual(badges, ['Atlandı', 'Tamamlandı', 'Gizlendi, atlandı']);
      await cdp.send('Target.closeTarget', { targetId: queuePage.targetId }).catch(() => {});

      // c) The session ends while the queue gives way: the work whose turn comes finds the login page. Neither is
      //    begun or lost; after the login the user is asked once, “Sonra” is not asked again, and the İşler page
      //    goes on with both.
      const notice = (expr) => inPage(`(() => { const r = document.querySelector('[data-katip-takip]')?.shadowRoot; return r ? (${expr}) : null; })()`);
      const question = (label) => waitForCondition(() => notice(`{ title: r.querySelector('.title').textContent, text: r.querySelector('.text').textContent, buttons: [...r.querySelectorAll('button')].map((b) => b.textContent) }`), 30000, 100, label).catch(async (err) => { throw new Error(await told(err.message)); });
      await startQueue('OzelC', ['2023/107']);
      await inPage('__mockLogout()');
      const read = await toBg({ type: 'HIDE_JOB_START', kind: 'read', items: [] });
      assert.ok(read.queued, JSON.stringify(read));
      const stood = await when((o) => o.jobs.length === 2 && o.jobs.every((j) => j.held === 'session'), 'the line stopped');
      assert.deepEqual([stood.turn, jobOf(stood, 'queue').state, jobOf(stood, 'hiddenList').state], ['', 'yielded', 'waiting']);
      const record = await session(`katip_yenile_surdur_${tab}`);
      assert.ok(record && record.lean && !JSON.stringify(record).includes('MOCK_DOC'), 'nothing of the list is kept while nobody may come back');
      await waitForCondition(() => jp(`[...document.querySelectorAll('.job')].filter((c) => c.querySelector('.job-state').textContent === 'Sıra durdu' && c.querySelector('[data-act="release"]')).length === 2`), 10000, 100, 'told on the İşler page');
      await sleep(1500);
      assert.equal((await order()).turn, '', 'nothing is tried on the login page');
      await inPage(`sessionStorage.removeItem('mockOut'); location.reload(); true`);
      const asks = await question('the question after the login');
      assert.deepEqual(asks, { title: 'Kâtip: iş sırası', text: 'UYAP oturumu sona erdiği için iş sırası durdu: 2 iş bekliyor. Sürdürülsün mü?', buttons: ['Sonra', 'Sürdür'] });
      await notice(`r.querySelector('button[data-id="later"]').click()`);
      await waitForCondition(async () => (await order()).jobs.every((j) => j.told), 5000, 60, 'left for later');
      await inPage('location.reload(); true');
      await waitForCondition(() => inPage(`Boolean(document.getElementById('a_12573'))`), 15000, 100, 'the page again');
      await sleep(3500);
      assert.equal(await notice('true'), null, 'not asked again');
      assert.equal((await order()).turn, '', 'nothing by itself');
      await jp(`document.querySelector('.job[data-kind="hiddenList"] [data-act="release"]').click(); true`);
      const qC = await queueEnds();
      assert.deepEqual(qC.cases.map((c) => c.status), ['done']);
      const oC = await order();
      assert.deepEqual(oC.done.slice(0, 2).map((j) => [j.kind, j.state]), [['queue', 'done'], ['hiddenList', 'done']], await told('after the line went on'));
      assert.deepEqual((await docsIn('OzelC', '2023/107')), (await docsIn('OzelB', '2023/107')), 'the same documents');

      // d) A download that had given way, and its tab leaves the portal: nothing of it is lost
      await toBg({ type: 'QUEUE_ACTION', action: { type: 'clear' } });
      await useOwn('OzelD');
      const dl = await toTab({ type: 'START_BATCH', caseHash: H['2023/107'], query: q1, settings });
      assert.ok(dl && dl.ok, JSON.stringify(dl).slice(0, 300));
      await when((o) => jobOf(o, 'download') && jobOf(o, 'download').state === 'running' && jobOf(o, 'download').progress.total > 0, 'the download under way');
      // (A query led by a page of Kâtip: a work of the background would go on in another UYAP tab, when there is one.)
      const query = await toTab({ type: 'HEARINGS_STEP', action: 'open', ticket: 'ozel-bilet' });
      assert.ok(query.queued, JSON.stringify(query).slice(0, 300));
      await when((o) => jobOf(o, 'download') && jobOf(o, 'download').state === 'yielded', 'the download gave way');
      await cdp.send('Page.navigate', { url: 'data:text/html,baska%20site' }, page);
      const away = await when((o) => jobOf(o, 'download') && jobOf(o, 'download').held === 'left', 'the tab left the portal');
      assert.equal(jobOf(away, 'download').state, 'yielded');
      await when((o) => jobOf(o, 'hearings') && jobOf(o, 'hearings').held === 'left' && !o.turn, 'the query stays in the line as well');
      assert.equal((await toBg({ type: 'WORK_CANCEL', id: 'ozel-bilet' })).ok, true);
      await cdp.send('Page.navigate', { url: portalUrl }, page);
      const back = await question('the question when the tab is on the portal again');
      assert.match(back.text, /^UYAP sekmesi portaldan ayrıldığı için iş sırası durdu: 1 iş bekliyor\. Sürdürülsün mü\?$/);
      assert.notEqual(jobOf(await order(), 'download').state, 'running', 'not by itself');
      await notice(`r.querySelector('button[data-id="go"]').click()`);
      // The page refresh setting is off: told before every long work, here as well
      await waitForCondition(() => notice(`(() => { const b = [...r.querySelectorAll('button')].find((x) => x.textContent === 'Devam et'); if (b) b.click(); return Boolean(b); })()`), 10000, 60, 'the warning before a long work').catch(async (err) => { throw new Error(await told(err.message)); });
      await when((o) => !o.jobs.length && o.done.some((d) => d.kind === 'download' && d.state === 'done'), 'the download is complete', 150000);
      assert.deepEqual((await docsIn('OzelD', '2023/107')), (await docsIn('OzelB', '2023/107')), 'the same documents, each once');
      const text = JSON.stringify(await order());
      assert.ok(!/Asliye|2023\/1/.test(text), `no name of a case is kept: ${text}`);
      for (const id of [jobs.targetId, folder.targetId, hidden.targetId, info.targetId]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
      console.log('   ok: A case in the queue is hidden after its download or taken out of it; the line stops with the session and with the tab, loses nothing, and goes on once the user says so.');
    }

    // =========================================================================
    // SCENARIO 28: encrypted records, the case index page, downloaded cases, the check before the
    // first download of a case
    // =========================================================================
    {
      console.log('30. Testing Scenario 28: encrypted records, the case index page, downloaded cases and the check before a first download...');
      // Records of the earlier scenarios are kept sealed: the watch list without esas numbers and
      // queries, the long-path decisions as a whole.
      const raw = await cdp.evalInSession(swSession, `chrome.storage.local.get(['katip_dava_takibi_v2', 'katip_ad_kisaltma_kararlari_v1']).then((s) => s)`);
      const wl = raw.katip_dava_takibi_v2;
      if (wl) {
        assert.equal(wl.enc, 1, 'the watch list is sealed');
        assert.ok(!('cases' in wl) && !('queries' in wl), JSON.stringify(wl).slice(0, 400));
      }
      const nd = raw.katip_ad_kisaltma_kararlari_v1;
      assert.ok(!nd || nd.enc === 1, 'long-path decisions sealed');

      await cdp.send('Target.createTarget', { url: `${baseUrl}?singlePage=1&dz=1` });
      await sleep(700);
      const dzTab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*dz=1*' }).then((t) => t[0]?.id)`);
      const dzState = () => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${dzTab}, { type: 'GET_STATE' }).then((r) => r?.state).catch(() => null)`);
      await waitForCondition(async () => ((await dzState()) || {}).portalStatus === 'READY', 15000, 200, 'case tab ready');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${dzTab}, { type: 'CLEAR_CASE_HISTORY' }).then(() => true)`);
      await bringToFront(cdp, 'dz=1');

      // A page of the extension stands in for the user: the folder (OPFS) and the setting.
      const { targetId: dzCasesId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/cases/cases.html` });
      const { sessionId: dzCases } = await cdp.send('Target.attachToTarget', { targetId: dzCasesId, flatten: true });
      const onCases = (expr) => cdp.evalInSession(dzCases, expr);
      await waitForCondition(() => onCases(`Boolean(globalThis.UyapDownloader && UyapDownloader.folderStore && document.getElementById('rows'))`), 10000, 100, 'downloaded cases page');
      await onCases(`(async () => {
        const opfs = await navigator.storage.getDirectory();
        await opfs.removeEntry('DizinYeri', { recursive: true }).catch(() => {});
        const handle = await opfs.getDirectoryHandle('DizinYeri', { create: true });
        await UyapDownloader.folderStore.saveFolderRecord('root', { handle });
        const k = 'uyap_dl_settings_v1';
        const s = (await chrome.storage.local.get(k))[k] || {};
        await chrome.storage.local.set({ [k]: { ...s, openIndexAfterDownload: true, skipCompleted: true } });
        return true;
      })()`);
      const dzFiles = () => onCases(`(async () => {
        const out = [];
        const walk = async (dir, prefix) => {
          for await (const [n, h] of dir.entries()) {
            if (h.kind === 'directory') await walk(h, prefix + n + '/');
            else if (!n.endsWith('.crswap')) out.push(prefix + n);
          }
        };
        await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle('DizinYeri'), '');
        return out.sort();
      })()`);
      const startDz = (settings) => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${dzTab}, { type: 'START_BATCH', settings: ${JSON.stringify(settings)} }).then(() => true)`);
      const endOf = (label) => waitForCondition(async () => {
        const st = await dzState();
        return st && ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'STOPPED', 'ERROR'].includes(st.runStatus) ? st : null;
      }, 90000, 250, label);
      const preCheckOf = (label) => waitForCondition(async () => {
        const st = await dzState();
        return st && st.preCheck ? st : null;
      }, 60000, 150, label);
      const indexTargets = async () => (await cdp.send('Target.getTargets')).targetInfos.filter((t) => t.url.startsWith(`chrome-extension://${extId}/src/index/index.html`));

      // a) First download into the chosen folder (no case folder yet: no question); the case index
      //    opens on the extension's page and its links open the files of the case folder.
      preCheckAuto.on = false;
      for (const t of await indexTargets()) await cdp.send('Target.closeTarget', { targetId: t.targetId });
      await startDz({ skipCompleted: true });
      const dzFirst = await endOf('first download into the chosen folder');
      assert.equal(dzFirst.runStatus, 'COMPLETED', JSON.stringify(dzFirst.recentLogs.slice(0, 8)));
      const docCount = dzFirst.progress.completed;
      assert.ok(docCount > 0);
      const filesFirst = await dzFiles();
      const caseFolder = filesFirst[0].split('/')[0];
      assert.ok(filesFirst.includes(`${caseFolder}/dizin.html`), filesFirst.join('\n'));
      const idx = await waitForCondition(async () => (await indexTargets())[0] || null, 15000, 200, 'the case index opened by itself');
      const { sessionId: idxSession } = await cdp.send('Target.attachToTarget', { targetId: idx.targetId, flatten: true });
      const onIdx = (expr) => cdp.evalInSession(idxSession, expr);
      await waitForCondition(() => onIdx(`document.getElementById('viewFrame').hidden === false`), 15000, 200, 'the index shown in its frame')
        .catch(async (err) => { throw new Error(`${err.message}: ${await onIdx(`document.getElementById('statusBox').textContent`)}`); });
      assert.match(await onIdx(`document.getElementById('whereText').textContent`), /Klasör: DizinYeri\\/);
      // The sandboxed frame runs as a target of its own (an origin of its own).
      const frameTarget = await waitForCondition(async () => (await cdp.send('Target.getTargets')).targetInfos
        .find((t) => t.type === 'iframe' && t.url === `chrome-extension://${extId}/src/index/frame.html`) || null, 10000, 200, 'the isolated frame');
      const { sessionId: frameSession } = await cdp.send('Target.attachToTarget', { targetId: frameTarget.targetId, flatten: true });
      const inFrame = async (expr) => (await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true }, frameSession)).result.value;
      assert.equal(await inFrame(`(() => { try { return typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id; } catch (e) { return true; } })()`), true, 'no extension API in the frame');
      await waitForCondition(() => inFrame(`document.querySelectorAll('tbody#rows tr, table tbody tr').length > 0`), 10000, 200, 'rows of the index');
      const before = (await cdp.send('Target.getTargets')).targetInfos.length;
      assert.equal(await inFrame(`(() => { const a = Array.from(document.querySelectorAll('a[target="_blank"]')).find((x) => /\\.pdf$/i.test(x.getAttribute('href'))); if (!a) return false; a.click(); return true; })()`), true, 'a PDF link');
      const opened = await waitForCondition(async () => {
        const all = (await cdp.send('Target.getTargets')).targetInfos;
        return all.length > before ? all.find((t) => t.url.startsWith(`blob:chrome-extension://${extId}/`)) || null : null;
      }, 10000, 200, 'the PDF opened from the case folder');
      await cdp.send('Target.closeTarget', { targetId: opened.targetId }).catch(() => {});
      // A path out of the case folder is refused.
      await inFrame(`(() => { const a = document.createElement('a'); a.setAttribute('href', '../../disarisi.pdf'); document.body.append(a); a.click(); return true; })()`);
      await waitForCondition(() => onIdx(`document.getElementById('toastBox').textContent.includes('dışını')`), 5000, 100, 'refused');

      // An HTML document of the case is shown without its scripts and links, in a page whose address does not
      // tell the case (Chrome keeps addresses in its history).
      await onCases(`(async () => {
        const top = await (await navigator.storage.getDirectory()).getDirectoryHandle('DizinYeri');
        const dir = await top.getDirectoryHandle(${JSON.stringify(caseFolder)});
        const w = await (await dir.getFileHandle('kotu.html', { create: true })).createWritable();
        await w.write('<meta http-equiv="refresh" content="0;url=https://ornek.invalid/"><script>top.location = "about:blank"; parent.postMessage({ type: "katip-dizin-open", path: "dizin.html" }, "*")</' + 'script><p>Kötü belge</p><a href="https://ornek.invalid/">bağlantı</a>');
        await w.close();
        return true;
      })()`);
      await inFrame(`(() => { const a = document.createElement('a'); a.setAttribute('href', 'kotu.html'); document.body.append(a); a.click(); return true; })()`);
      const evil = await waitForCondition(async () => (await indexTargets()).find((t) => t.targetId !== idx.targetId) || null, 10000, 200, 'the HTML document opened');
      const { sessionId: evilSession } = await cdp.send('Target.attachToTarget', { targetId: evil.targetId, flatten: true });
      const shown = await waitForCondition(() => cdp.evalInSession(evilSession, `(() => { const f = document.getElementById('viewFrame'); const d = f && f.getAttribute('srcdoc'); return d ? { d, sandbox: f.getAttribute('sandbox'), url: location.href } : null; })()`), 10000, 200, 'the document in its frame');
      assert.equal(shown.sandbox, '');
      assert.match(shown.d, /Kötü belge/);
      assert.ok(!/<script|http-equiv="?refresh|href="https/i.test(shown.d), shown.d.slice(0, 600));
      assert.match(shown.url, /\?dava=[0-9a-f]{32}$/, 'no digest and no file name in the address');
      const count = (await indexTargets()).length;
      await sleep(700);
      assert.equal(await cdp.evalInSession(evilSession, `location.href`), shown.url, 'the page stays');
      assert.equal((await indexTargets()).length, count, 'nothing opened by itself');
      await cdp.send('Target.closeTarget', { targetId: evil.targetId }).catch(() => {});
      // The frame says only once that it is ready: opened again and again, the page shows the index every
      // time (a frame that was ready before the page listened left the page empty, with no word of it).
      for (let k = 0; k < 30; k += 1) {
        const { targetId: againId } = await cdp.send('Target.createTarget', { url: idx.url });
        const { sessionId: againSession } = await cdp.send('Target.attachToTarget', { targetId: againId, flatten: true });
        await waitForCondition(() => cdp.evalInSession(againSession, `document.getElementById('viewFrame').hidden === false`).catch(() => false),
          10000, 100, `the index shown when its page is opened again (${k + 1})`);
        await cdp.send('Target.closeTarget', { targetId: againId }).catch(() => {});
      }
      await waitForCondition(async () => (await indexTargets()).length === 1, 10000, 100, 'the pages opened again are closed');
      // “Yeniden oku” pressed twice in a row: each press gets a frame of its own, and the index is shown in
      // the last one (a “ready” of the frame left behind was taken for the new one's: an empty page again)
      const frameDocs = async () => (await cdp.send('Target.getTargets')).targetInfos.filter((t) => t.type === 'iframe' && t.url === `chrome-extension://${extId}/src/index/frame.html`);
      for (let k = 0; k < 8; k += 1) {
        await onIdx(`(() => { const b = document.getElementById('reloadBtn'); b.click(); b.click(); return true; })()`);
        await waitForCondition(() => onIdx(`document.getElementById('viewFrame').hidden === false`), 10000, 50, `the index shown after “Yeniden oku” pressed twice (${k + 1})`);
        const drawn = await waitForCondition(async () => {
          const docs = await frameDocs();
          if (docs.length !== 1) return null;
          const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: docs[0].targetId, flatten: true });
          const n = await cdp.send('Runtime.evaluate', { expression: `document.body ? document.body.textContent.trim().length : 0`, returnByValue: true }, sessionId).then((r) => r.result.value, () => 0);
          await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
          return n > 0 ? n : null;
        }, 10000, 100, `the index drawn in the frame after “Yeniden oku” pressed twice (${k + 1})`);
        assert.ok(drawn > 0);
      }
      await onCases(`navigator.storage.getDirectory().then((d) => d.getDirectoryHandle('DizinYeri')).then((d) => d.getDirectoryHandle(${JSON.stringify(caseFolder)})).then((d) => d.removeEntry('kotu.html')).then(() => true)`);

      // b) The encrypted record: no readable text on disk; the downloaded cases page shows the case.
      const sealed = await cdp.evalInSession(swSession, `chrome.storage.local.get('katip_indirilen_davalar_v1').then((s) => s.katip_indirilen_davalar_v1)`);
      assert.equal(sealed.enc, 1);
      assert.ok(!JSON.stringify(sealed).includes('Asliye') && !JSON.stringify(sealed).includes(caseFolder), 'no readable title or folder');
      await onCases(`location.reload(); true`);
      await sleep(500);
      const dzRow = await waitForCondition(() => onCases(`(() => { const tr = Array.from(document.querySelectorAll('#rows tr')).find((r) => r.children[2].textContent === ${JSON.stringify(caseFolder)}); return tr && tr.children[5].textContent !== 'Denetleniyor…' ? tr.children[5].textContent : null; })()`), 10000, 200, 'the case in the downloaded cases page');
      assert.equal(dzRow, 'Dizin var');
      // “Eşitle” opens the case with the query it was downloaded with; this one was opened without a
      // query (directly in the test portal), so the user is told how to do it.
      await onCases(`(() => { const tr = Array.from(document.querySelectorAll('#rows tr')).find((r) => r.children[2].textContent === ${JSON.stringify(caseFolder)}); Array.from(tr.querySelectorAll('button')).find((b) => b.textContent === 'Eşitle').click(); return true; })()`);
      await waitForCondition(() => onCases(`document.getElementById('errorBox').textContent.includes('hangi sorguyla açıldığı kayıtlı değil')`), 10000, 200, 'told how to sync');

      // c) Its history removed (files stay); downloaded again with “atla” off: the case folder is
      //    found and looked at first, nothing out of place, so nothing is asked and no “ (1)” copy.
      await onCases(`(() => { const tr = Array.from(document.querySelectorAll('#rows tr')).find((r) => r.children[2].textContent === ${JSON.stringify(caseFolder)}); tr.querySelector('input[type=checkbox]').click(); document.getElementById('removeBtn').click(); return true; })()`);
      assert.match(await onCases(`document.getElementById('confirmText').textContent`), /Dava klasörleri ve içindeki dosyalar silinmez/);
      await onCases(`document.getElementById('confirmYesBtn').click(); true`);
      await waitForCondition(() => onCases(`document.getElementById('infoBox').textContent.includes('indirme geçmişi silindi')`), 10000, 200, 'history removed');
      // (log.txt is written by the background a moment after a run; it may come after the first listing.)
      const noLog = (list) => list.filter((f) => !f.endsWith('/log.txt'));
      assert.deepEqual(noLog(await dzFiles()), noLog(filesFirst), 'the files stay');
      let asked = false;
      await startDz({ skipCompleted: false });
      const dzClean = await waitForCondition(async () => {
        const st = await dzState();
        if (st && st.preCheck) asked = true;
        return st && ['COMPLETED', 'COMPLETED_WITH_ERRORS', 'STOPPED', 'ERROR'].includes(st.runStatus) ? st : null;
      }, 90000, 150, 'download over the existing folder without history');
      assert.equal(asked, false, 'nothing to ask');
      assert.deepEqual([dzClean.runStatus, dzClean.progress.completed, dzClean.progress.skipped], ['COMPLETED', 0, docCount], JSON.stringify(dzClean.progress));
      assert.ok(dzClean.recentLogs.some((l) => /indirmeden önce tarandı/.test(l.text || l.message || '')));
      assert.deepEqual((await dzFiles()).filter((f) => / \(\d+\)\./.test(f)), [], 'no “ (1)” copy');

      // d) No history again, and a file of no document in the case folder: the run asks. “Vazgeç”
      //    starts nothing; “Yine de indir” skips what is there and leaves the strange file alone.
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${dzTab}, { type: 'CLEAR_CASE_HISTORY' }).then(() => true)`);
      await onCases(`(async () => {
        const d = await (await (await navigator.storage.getDirectory()).getDirectoryHandle('DizinYeri')).getDirectoryHandle(${JSON.stringify(caseFolder)});
        const w = await (await d.getFileHandle('yabanci-dosya.docx', { create: true })).createWritable();
        await w.write('x');
        await w.close();
        return true;
      })()`);
      await startDz({ skipCompleted: true });
      const q1 = await preCheckOf('asked before the download');
      assert.equal(q1.runStatus, 'AWAITING_DECISION');
      assert.equal(q1.preCheck.kind, 'folder');
      assert.match(q1.preCheck.text, /1 dosya bu davanın evrak listesiyle eşleşmiyor/);
      assert.deepEqual(q1.preCheck.buttons.map((b) => b.id), ['inspect', 'skip', 'download']);
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${dzTab}, { type: 'RESOLVE_PRECHECK', choice: 'skip' }).then(() => true)`);
      const dzSkip = await endOf('given up');
      assert.deepEqual([dzSkip.runStatus, dzSkip.currentActionText, dzSkip.progress.completed], ['STOPPED', 'İndirme başlatılmadı.', 0]);
      await startDz({ skipCompleted: true });
      await preCheckOf('asked again');
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${dzTab}, { type: 'RESOLVE_PRECHECK', choice: 'download' }).then(() => true)`);
      const dzAnyway = await endOf('downloaded anyway');
      assert.deepEqual([dzAnyway.runStatus, dzAnyway.progress.completed, dzAnyway.progress.skipped], ['COMPLETED', 0, docCount]);
      assert.ok((await dzFiles()).includes(`${caseFolder}/yabanci-dosya.docx`), 'the strange file is left alone');

      // e) Chrome's download folder: a case without history is told about before its download.
      await onCases(`UyapDownloader.folderStore.clearFolderRecord('root').then(() => true)`);
      await cdp.evalInSession(swSession, `chrome.storage.local.set({ katip_chrome_klasoru_onayi_v1: { confirmedAt: Date.now() } }).then(() => true)`);
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${dzTab}, { type: 'CLEAR_CASE_HISTORY' }).then(() => true)`);
      const dlBefore = listFilesRecursive(downloadsDir).length;
      await startDz({ skipCompleted: true });
      const q2 = await preCheckOf('asked before a download into Chrome’s download folder');
      assert.equal(q2.preCheck.kind, 'downloads');
      assert.match(q2.preCheck.text, /“ \(1\)” gibi ekli adlarla/);
      const notice = await waitForCondition(async () => {
        const tgt = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.url.includes('dz=1'));
        const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tgt.targetId, flatten: true });
        const r = await cdp.evalInSession(sessionId, `(() => { const r = document.querySelector('[data-katip-takip]')?.shadowRoot; return r ? Array.from(r.querySelectorAll('button')).map((b) => b.dataset.id) : null; })()`);
        await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => {});
        return r;
      }, 5000, 200, 'the question on the UYAP page');
      assert.deepEqual(notice.filter((id) => ['inspect', 'skip', 'download'].includes(id)).sort(), ['download', 'inspect', 'skip']);
      await cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${dzTab}, { type: 'RESOLVE_PRECHECK', choice: 'skip' }).then(() => true)`);
      await endOf('nothing downloaded into Chrome’s download folder');
      assert.equal(listFilesRecursive(downloadsDir).length, dlBefore, 'nothing was downloaded');

      preCheckAuto.on = true;
      await cdp.evalInSession(swSession, `(async () => { const k = 'uyap_dl_settings_v1'; const s = (await chrome.storage.local.get(k))[k] || {}; await chrome.storage.local.set({ [k]: { ...s, openIndexAfterDownload: false } }); return true; })()`);
      for (const t of await indexTargets()) await cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {});
      await cdp.send('Target.closeTarget', { targetId: dzCasesId }).catch(() => {});
      const dzTarget = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.url.includes('dz=1'));
      if (dzTarget) await cdp.send('Target.closeTarget', { targetId: dzTarget.targetId }).catch(() => {});
      console.log('   ok: Records are sealed; the case index opens on the extension page and opens files of the case folder only; the downloaded cases page shows and removes history; a case without history is looked at (or the user told) before its download.');
    }

    // =========================================================================
    // SCENARIO 29: cases no longer seen on the portal leave the watch (a hidden one told apart); cases
    // hidden and shown again from the extension's pages, each agreed to there and confirmed by the
    // user on the portal
    // =========================================================================
    {
      console.log('31. Testing Scenario 29: cases no longer on the portal leave the watch; hiding and showing again with one consent on the page...');
      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&multi=1&esas=1&menuReload=1&gz=1` });
      await sleep(900);
      const gzInfo = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('gz=1'));
      const gzPage = (await cdp.send('Target.attachToTarget', { targetId: gzInfo.targetId, flatten: true })).sessionId;
      // The page is loaded anew by the menu on the way: a question asked meanwhile gives nothing.
      const inPortal = (expr) => cdp.evalInSession(gzPage, expr).catch(() => null);
      await waitForCondition(() => inPortal(`Boolean(document.getElementById('a_30209'))`), 10000, 100, 'portal menu');
      const { targetId: gzWatchId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/watch/watch.html` });
      const { sessionId: gzWatch } = await cdp.send('Target.attachToTarget', { targetId: gzWatchId, flatten: true });
      const page = (expr) => cdp.evalInSession(gzWatch, expr);
      await waitForCondition(() => page(`Boolean(globalThis.UyapDownloader && UyapDownloader.askHideConsent && document.getElementById('listRows'))`), 10000, 100, 'watch page');
      const send = (msg) => page(`chrome.runtime.sendMessage(${JSON.stringify(msg)})`);
      const COURT = 'Örnek 1. Asliye Hukuk Mahkemesi';
      const titleOf = (no) => `${no} - ${COURT} - Hukuk Dava Dosyası`;
      const H = {};
      for (const no of ['2023/101', '2023/103', '2023/107', '2023/109']) H[no] = await page(`UyapDownloader.sha256Hex(UyapDownloader.buildCaseSignature(${JSON.stringify(titleOf(no))}))`);
      const q1 = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', yargiBirimi: '', mahkeme: '' }, radios: {} };
      // The rows of a reading of the list of cases in this session: the names and the table of the watch page
      const rows = Object.keys(H).map((no) => ({ h: H[no], court: COURT, no, type: 'Hukuk Dava Dosyası', opened: '01/02/2024', status: 'Açık', role: 'Davacı', closed: false }));
      const caseRows = { byType: { 1: { rows, more: false, listed: rows.length, at: Date.now(), query: q1 } }, titles: Object.fromEntries(Object.entries(H).map(([no, h]) => [h, titleOf(no)])) };
      await cdp.evalInSession(swSession, `chrome.storage.session.set({ katip_dava_listesi_satirlari: ${JSON.stringify(caseRows)} }).then(() => true)`);
      const watchNow = () => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_dava_takibi_v2').then((s) => (s.katip_dava_takibi_v2 ? UyapDownloader.secureStore.unpackWatchList(s.katip_dava_takibi_v2) : null))`);
      const runOf = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_takip_denetimi').then((s) => s.katip_takip_denetimi || null)`);
      const lines = (re) => cdp.evalInSession(swSession, `readLog().then((r) => r.lines.map((l) => l.text).filter((t) => ${re}.test(t)))`);
      await send({ type: 'WATCH_ACTION', action: { type: 'clear' } });
      await send({ type: 'WATCH_ACTION', action: { type: 'add', cases: ['2023/101', '2023/103', '2023/107'].map((no) => ({ h: H[no], q: 0, no })), queries: [q1], every: 1 } });
      let w = await waitForCondition(async () => { const x = await watchNow(); return x && x.cases.length === 3 ? x : null; }, 10000, 200, 'cases watched');

      // a) One case is hidden on the portal, another is no longer listed: neither its query nor its
      // esas no (open and closed) finds them. Both leave the watch at the end of the check, told only as
      // no longer seen on the portal (whether one was hidden is not looked at, nor told).
      await inPortal(`window.__mockHide('2023/101') && sessionStorage.setItem('mockGone', '2023/103') || true`);
      await bringToFront(cdp, 'gz=1');
      const started = await send({ type: 'WATCH_CHECK_NOW', hs: [H['2023/101'], H['2023/103']] });
      assert.ok(started && started.ok, JSON.stringify(started));
      await waitForCondition(async () => (await runOf()) !== null, 15000, 100, 'the check began');
      await waitForCondition(async () => (await runOf()) === null, 240000, 500, 'the check is over')
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await runOf())}\n${(await lines('/takip/i')).slice(-12).join('\n')}`); });
      w = await watchNow();
      assert.deepEqual(w.cases.map((c) => `${c.esas.yil}/${c.esas.sira}`), ['2023/107'], 'both left the watch');
      const info = await send({ type: 'GET_WATCH' });
      const notes = Object.fromEntries(info.removed.map((x) => [x.no, x]));
      for (const no of ['2023/101', '2023/103']) {
        assert.equal(notes[no].why, 'gone', JSON.stringify(info.removed));
        assert.equal(notes[no].text, `${titleOf(no)}: dava dosyası artık portal üzerinden görüntülenemediği için takibi durduruldu.`);
      }
      const card = await waitForCondition(() => inPortal(`(() => { const h = document.querySelector('[data-katip-takip]'); return h ? h.shadowRoot.getElementById('d').textContent : ''; })()`), 20000, 200, 'the result on the portal page');
      assert.match(card, /2 dava dosyası artık portal üzerinden görüntülenemediği için takipten çıkarıldı/);
      assert.match(card, /Takipten çıkarılan davalar:/);
      await waitForCondition(() => page(`!document.getElementById('removedBlock').hidden && document.querySelectorAll('#removedList li').length === 2`), 10000, 200, 'told on the watch page');
      const removedLines = await lines('/takibi durduruldu/');
      assert.ok(removedLines.some((t) => t.includes('2023/101')) && removedLines.some((t) => t.includes('2023/103')), removedLines.join('\n'));
      assert.deepEqual(await lines('/gizlendi|gizli dava dosyaları listesi|gizli dosyalar listesi/i'), [], 'nothing tells that a case was hidden, the list of hidden cases is not read');
      assert.equal(await inPortal(`window.__mockConfirms || 0`), 0, 'nothing asked on the portal');
      await inPortal(`(() => { const h = document.querySelector('[data-katip-takip]'); const b = h && h.shadowRoot.querySelector('button[data-id="close"]'); if (b) b.click(); return true; })()`);
      await page(`document.getElementById('removedSeenBtn').click(); true`);
      await waitForCondition(() => page(`document.getElementById('removedBlock').hidden`), 10000, 200, 'notes seen');

      // b) Two cases are hidden from the table of the watch page with one consent: the window shows the
      // portal's question of the first case, read in the UYAP tab (which is not brought to the front);
      // nothing is hidden before the user agrees there. Then the UYAP tab answers “Onayla” for both.
      await waitForCondition(() => page(`document.querySelectorAll('#listRows tr').length === 4`), 15000, 200, 'rows of the list');
      for (const no of ['2023/107', '2023/109']) {
        await page(`(() => { const tr = [...document.querySelectorAll('#listRows tr')].find((x) => x.children[3].textContent === '${no}'); tr.querySelector('input').click(); return true; })()`);
      }
      await waitForCondition(() => page(`document.getElementById('listHideBtn').disabled === false`), 10000, 200, 'the hide button');
      await page(`document.getElementById('listHideBtn').click(); true`);
      await waitForCondition(() => page(`Boolean(document.querySelector('dialog.katip-hide[open]'))`), 5000, 100, 'the consent window');
      const jobOf = () => send({ type: 'HIDE_JOB_GET' });
      const dlgOf = (ev) => `(() => { const d = document.querySelector('dialog.katip-hide[open]'); if (!d) return null; return { text: d.textContent, q: d.querySelector('blockquote') ? d.querySelector('blockquote').textContent : '', items: d.querySelectorAll('li').length, yes: !d.querySelector('.actions .btn-secondary').disabled, no: d.querySelector('.actions .btn-quiet').textContent }; })()`;
      const dlg = await waitForCondition(async () => { const x = await page(dlgOf()); return x && x.q ? x : null; }, 90000, 300, 'the portal’s question in the window')
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await jobOf())}`); });
      assert.equal(dlg.items, 2, 'every case named');
      assert.match(dlg.q, /^“Bu işlemi onayladığınız taktirde; ilgili dava dosyası, Vatandaş Portal Bilgi Sistemi ve E-Devlet üzerinden sorgulamalara KAPATILACAKTIR/);
      assert.match(dlg.text, /Portalın ilk dava dosyası için sorduğu onay sorusu:/);
      assert.match(dlg.text, /öteki dava dosyaları için sorduğu soru farklı olabilir/);
      assert.match(dlg.text, /portala bağlı öteki resmî uygulamalarda görünmeyebilir/);
      assert.equal(dlg.yes, true);
      const asked = () => inPortal(`Boolean(document.querySelector('.bootbox.bootbox-confirm'))`);
      assert.equal(await asked(), true, 'the portal’s question is open meanwhile');
      // While cases are being hidden, the works that would lead the portal page elsewhere wait for it in
      // the line; what only reads the tab's state is answered as always
      const gzTab = (await jobOf()).portalTabId;
      assert.equal(typeof gzTab, 'number');
      const lineNow = () => page(`chrome.storage.session.get('katip_is_sirasi').then((s) => s.katip_is_sirasi.jobs.filter((j) => j.state === 'waiting').map((j) => j.kind))`);
      const waitsForHiding = async (tab, type) => {
        const r = await page(`chrome.tabs.sendMessage(${tab}, { type: '${type}' })`);
        assert.equal(r && r.ok, true, `${type}: ${JSON.stringify(r)}`);
        assert.match(r.queued && r.queued.text, / sıraya alındı: Dava dosyası gizleme bitince başlayacak\.$/, `${type}: ${JSON.stringify(r)}`);
        assert.equal((await page(`chrome.runtime.sendMessage({ type: 'WORK_CANCEL', id: ${JSON.stringify(r.queued.id)} })`)).ok, true, type);
      };
      for (const type of ['START_BATCH', 'QUEUE_START', 'SCAN_ALL_PAGES', 'READ_CASE_LIST', 'WATCH_CHECK']) {
        await waitsForHiding(gzTab, type);
      }
      // The same work a second time does not wait beside the first one
      const listAsked = await page(`chrome.tabs.sendMessage(${gzTab}, { type: 'WATCH_CHECK', list: 'only', types: ['1'] })`);
      assert.match(listAsked.queued.text, /^Dava listesinin okunması sıraya alındı: Dava dosyası gizleme bitince başlayacak\.$/);
      const listTwice = await page(`chrome.tabs.sendMessage(${gzTab}, { type: 'WATCH_CHECK', list: 'only', types: ['1'] })`);
      assert.deepEqual([listTwice.ok, listTwice.error], [false, 'Dava listesinin okunması zaten sırada; yeniden eklenmedi.']);
      // …in whichever UYAP tab they are asked for: the hiding is known to the background, not to that page
      const { targetId: gzOtherId } = await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&multi=1&esas=1&gzOther=1` });
      const gzOtherTab = await waitForCondition(async () => {
        const tabs = await page(`chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*' }).then((ts) => ts.map((x) => ({ id: x.id, url: x.url || '' })))`);
        const tab = (tabs || []).find((x) => x.url.includes('gzOther=1'));
        if (!tab) return null;
        const there = await page(`chrome.tabs.sendMessage(${tab.id}, { type: 'PORTAL_SESSION' }).catch(() => null)`);
        return there && there.ok ? tab.id : null;
      }, 30000, 300, 'a second UYAP tab');
      assert.notEqual(gzOtherTab, gzTab);
      for (const type of ['START_BATCH', 'QUEUE_START', 'QUEUE_RESUME', 'WATCH_CHECK']) {
        await waitsForHiding(gzOtherTab, type);
      }
      await cdp.send('Target.closeTarget', { targetId: gzOtherId }).catch(() => {});
      assert.equal(await page(`chrome.storage.session.get('katip_gizleme_isi').then((r) => r.katip_gizleme_isi && r.katip_gizleme_isi.tabId)`), gzTab, 'the work stays in its own tab');
      const readOnly = await page(`chrome.tabs.sendMessage(${gzTab}, { type: 'PORTAL_SESSION' })`);
      assert.equal(readOnly && readOnly.ok, true, JSON.stringify(readOnly));
      assert.equal(await asked(), true, 'the waiting works did not take the portal’s question away');
      assert.deepEqual(await lineNow(), ['list'], 'the reading of the list waits');
      assert.equal(await runOf(), null, 'it has not begun');
      assert.equal((await jobOf()).job.state, 'running', 'the hiding goes on');
      await sleep(1500);
      assert.ok(!(await inPortal(`__mockHiddenList()`)).includes('2023/107'), 'not hidden before the user agrees');
      await page(`(() => { document.querySelector('dialog.katip-hide[open] .actions .btn-secondary').click(); return true; })()`);
      const hideJob = await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.state !== 'running' ? j.job : null; }, 120000, 300, 'the hiding work ended')
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await jobOf())}`); });
      assert.deepEqual(hideJob.results.map((r) => [r.no, r.outcome]), [['2023/107', 'done'], ['2023/109', 'done']], JSON.stringify(hideJob));
      assert.equal(hideJob.consent, 'yes');
      // The list that waited is read by itself once the hiding is over
      await waitForCondition(async () => !(await lineNow()).length, 20000, 100, 'the turn of the list');
      await waitForCondition(async () => { const l = await cdp.evalInSession(swSession, `chrome.storage.session.get('katip_is_sirasi').then((s) => s.katip_is_sirasi.done.find((j) => j.kind === 'list') || null)`); return l && l.state === 'done'; }, 90000, 300, 'the list read after the hiding');
      // (The rows this scenario works with, without the two cases just hidden)
      const hidDisk = await cdp.evalInSession(swSession, `folderStore.personalGet('son:dava-listesi').then((v) => secureStore.open(v)).then((v) => JSON.stringify(v))`);
      assert.ok(!hidDisk.includes('2023/107') && !hidDisk.includes('2023/109'), 'a case hidden through Kâtip is not on the disk any more');
      const rowsLeft = { ...caseRows, byType: { 1: { ...caseRows.byType[1], rows: rows.filter((r) => !['2023/107', '2023/109'].includes(r.no)) } } };
      await cdp.evalInSession(swSession, `chrome.storage.session.set({ katip_dava_listesi_satirlari: ${JSON.stringify(rowsLeft)} }).then(() => true)`);
      assert.equal(await inPortal(`window.__mockConfirms`), 2, 'the portal asked once for each case');
      assert.deepEqual((await inPortal(`__mockHiddenList()`)).sort(), ['2023/101', '2023/107', '2023/109']);
      assert.equal(await watchNow(), null, 'the hidden watched case left the watch');
      const info2 = await send({ type: 'GET_WATCH' });
      const n107 = info2.removed.find((x) => x.no === '2023/107');
      assert.ok(n107 && n107.why === 'hiddenByUser' && /dava dosyası artık portal üzerinden görüntülenemediği için takibi durduruldu\.$/.test(n107.text), JSON.stringify(info2.removed));
      await waitForCondition(() => page(`/2023\\/109 - Örnek 1\\. Asliye Hukuk Mahkemesi(?: - [^:]+)?: gizlendi\\./.test(document.getElementById('hideStatus').textContent)`), 10000, 200, 'the result on the watch page');

      // c) The list of hidden cases is read on its page. Showing one again is turned down in the window:
      // the portal's question is answered “İptal”, nothing changes. Then two are shown again with one consent.
      const { targetId: gzHiddenId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/hidden/hidden.html` });
      const { sessionId: gzHidden } = await cdp.send('Target.attachToTarget', { targetId: gzHiddenId, flatten: true });
      const hp = (expr) => cdp.evalInSession(gzHidden, expr);
      await waitForCondition(() => hp(`Boolean(document.getElementById('readBtn')) && document.getElementById('readBtn').disabled === false`), 10000, 200, 'the hidden cases page');
      await hp(`document.getElementById('readBtn').click(); true`);
      await waitForCondition(() => hp(`!document.getElementById('tableBox').hidden && document.querySelectorAll('#rows tr').length === 3`), 90000, 300, 'hidden cases read')
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await jobOf())}`); });
      const shown = await hp(`[...document.querySelectorAll('#rows tr')].map((tr) => [...tr.children].slice(1).map((td) => td.textContent))`);
      assert.deepEqual(shown.map((r) => r[1]).sort(), ['2023/101', '2023/107', '2023/109'], JSON.stringify(shown));
      assert.ok(shown.every((r) => r[0] === COURT && r[2] === 'Hukuk Dava Dosyası'), JSON.stringify(shown));
      const kept = await cdp.evalInSession(swSession, `chrome.storage.session.get('katip_gizli_dosyalar').then((s) => s.katip_gizli_dosyalar)`);
      assert.ok(kept.rows.every((r) => Object.keys(r).sort().join(',') === 'no,opened,type,unit'), JSON.stringify(kept.rows));
      assert.equal(await cdp.evalInSession(swSession, `chrome.storage.local.get(null).then((s) => Object.keys(s).some((k) => /gizl/.test(k)))`), false, 'kept in the session memory only');
      const pick = (nos) => hp(`(() => { for (const tr of document.querySelectorAll('#rows tr')) { const box = tr.querySelector('input'); if (box.checked !== ${JSON.stringify(nos)}.includes(tr.children[2].textContent)) box.click(); } return true; })()`);
      await pick(['2023/101']);
      await hp(`document.getElementById('unhideBtn').click(); true`);
      const dlg2 = await waitForCondition(async () => { const x = await hp(dlgOf()); return x && x.q ? x : null; }, 90000, 300, 'the portal’s question in the window (showing again)');
      assert.match(dlg2.q, /sorgulamalara açılacak ve görüntülenebilecektir/);
      assert.match(dlg2.text, /yeniden görüntülenebilir/);
      assert.doesNotMatch(dlg2.text, /öteki dava dosyaları/, 'one case: no note on the others');
      await hp(`(() => { document.querySelector('dialog.katip-hide[open] .actions .btn-quiet').click(); return true; })()`);
      const declined = await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.kind === 'unhide' && j.job.state !== 'running' ? j.job : null; }, 60000, 300, 'turned down');
      assert.deepEqual(declined.results.map((r) => [r.no, r.outcome]), [['2023/101', 'declined']], JSON.stringify(declined));
      await waitForCondition(async () => !(await asked()), 10000, 200, 'the portal’s question answered “İptal”');
      assert.ok((await inPortal(`__mockHiddenList()`)).includes('2023/101'), 'still hidden');
      await waitForCondition(() => hp(`/2023\\/101 - Örnek 1\\. Asliye Hukuk Mahkemesi(?: - [^:]+)?: onay verilmediği için gizliliği kaldırılmadı\\./.test(document.getElementById('statusBox').textContent)`), 10000, 200, 'told on the page');
      await pick(['2023/101', '2023/109']);
      await hp(`document.getElementById('unhideBtn').click(); true`);
      const dlg3 = await waitForCondition(async () => { const x = await hp(dlgOf()); return x && x.q ? x : null; }, 90000, 300, 'the portal’s question in the window (two cases)');
      assert.equal(dlg3.items, 2);
      assert.match(dlg3.text, /öteki dava dosyaları için sorduğu soru farklı olabilir/);
      await hp(`(() => { document.querySelector('dialog.katip-hide[open] .actions .btn-secondary').click(); return true; })()`);
      const showJob = await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.kind === 'unhide' && j.job.state !== 'running' && j.job.results.length === 2 ? j.job : null; }, 120000, 300, 'shown again');
      assert.deepEqual(showJob.results.map((r) => [r.no, r.outcome]), [['2023/101', 'done'], ['2023/109', 'done']], JSON.stringify(showJob));
      assert.deepEqual(await inPortal(`__mockHiddenList()`), ['2023/107']);
      await waitForCondition(() => hp(`document.querySelectorAll('#rows tr').length === 1`), 10000, 200, 'the page follows');

      // d) No answer in time: the background takes it as no (the time is shortened here by moving the
      // end of the work's answer time); the portal's question is answered “İptal”, and the window, still
      // open, tells why and keeps only “Kapat”.
      await pick(['2023/107']);
      await hp(`document.getElementById('unhideBtn').click(); true`);
      await waitForCondition(async () => { const x = await hp(dlgOf()); return x && x.q ? x : null; }, 90000, 300, 'the portal’s question in the window (no answer)');
      await cdp.evalInSession(swSession, `chrome.storage.session.get('katip_gizleme_isi').then((s) => chrome.storage.session.set({ katip_gizleme_isi: { ...s.katip_gizleme_isi, consentUntil: Date.now() - 1 } })).then(() => true)`);
      const expired = await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.kind === 'unhide' && j.job.state !== 'running' ? j.job : null; }, 60000, 300, 'the time ran out');
      assert.equal(expired.expired, true, JSON.stringify(expired));
      assert.deepEqual(expired.results.map((r) => [r.no, r.outcome]), [['2023/107', 'declined']], JSON.stringify(expired));
      await waitForCondition(async () => !(await asked()), 10000, 200, 'the portal’s question answered “İptal” (no answer)');
      const endDlg = await waitForCondition(() => hp(`(() => { const d = document.querySelector('dialog.katip-hide[open]'); const e = d && d.querySelector('.end'); return e && !e.hidden ? { end: e.textContent, yesHidden: d.querySelector('.actions .btn-secondary').hidden, no: d.querySelector('.actions .btn-quiet').textContent } : null; })()`), 10000, 200, 'the window tells the time ran out');
      assert.deepEqual(endDlg, { end: 'Onay süresi (5 dakika) doldu; portalda “İptal”e basıldı, hiçbir dava dosyasında işlem yapılmadı.', yesHidden: true, no: 'Kapat' });
      assert.deepEqual(await inPortal(`__mockHiddenList()`), ['2023/107'], 'still hidden');
      await hp(`(() => { document.querySelector('dialog.katip-hide[open] .actions .btn-quiet').click(); return true; })()`);
      await waitForCondition(() => hp(`!document.querySelector('dialog.katip-hide') && /2023\\/107 - Örnek 1\\. Asliye Hukuk Mahkemesi(?: - [^:]+)?: onay verilmediği için gizliliği kaldırılmadı\\./.test(document.getElementById('statusBox').textContent)`), 10000, 200, 'closed, told on the page');
      assert.ok((await lines('/onay süresi doldu/')).length >= 1, 'the log tells it');

      // e) The same page (Dosya gizliliği) hides cases too: chosen from the list of cases of this browser
      // session (no Danıştay; cases hidden through Kâtip left that list), with one consent to the
      // portal's question shown here.
      await waitForCondition(() => hp(`!document.getElementById('hideBox').hidden && document.querySelectorAll('#hideRows tr').length > 0`), 15000, 200, 'the list of cases on the page');
      assert.equal(await hp(`document.querySelector('h1').textContent`), 'Dosya gizliliği');
      const hideRowsNow = await hp(`[...document.querySelectorAll('#hideRows tr')].map((tr) => [tr.children[1].textContent, tr.children[3].textContent])`);
      assert.ok(hideRowsNow.every(([kind]) => kind !== 'Danıştay'), JSON.stringify(hideRowsNow));
      assert.ok(!hideRowsNow.some(([, no]) => no === '2023/107'), 'a case hidden through Kâtip left the list');
      // Filtered and sorted in the page itself; Enter in the search box does not load the page again
      // (One more row while that is looked at: another yargı türü, court and kind)
      const setRows = (value) => cdp.evalInSession(swSession, `chrome.storage.session.set({ katip_dava_listesi_satirlari: ${JSON.stringify(value)} }).then(() => true)`);
      await setRows({ ...rowsLeft, byType: { ...rowsLeft.byType, 2: { ...rowsLeft.byType[1], rows: [{ ...rowsLeft.byType[1].rows[0], h: 'e'.repeat(64), no: '2022/44', court: 'Örnek 3. İcra Dairesi', type: 'İcra Dosyası' }] } } });
      await waitForCondition(() => hp(`document.getElementById('hideRows').textContent.includes('2022/44')`), 10000, 100, 'the added row');
      const filtered = JSON.parse(await hp(`(() => {
        const $ = (id) => document.getElementById(id); const nos = () => [...document.querySelectorAll('#hideRows tr')].map((tr) => tr.children[3].textContent);
        const set = (id, v) => { $(id).value = v; $(id).dispatchEvent(new Event('input', { bubbles: true })); };
        const all = nos(); const court = $('hideCourt').options[1].value; set('hideCourt', court);
        const courts = [...new Set([...document.querySelectorAll('#hideRows tr')].map((tr) => tr.children[2].textContent))]; const fewer = nos();
        const types = [...$('hideType').options].slice(1).map((o) => o.value).sort(); const own = [...new Set([...document.querySelectorAll('#hideRows tr')].map((tr) => tr.children[4].textContent))].sort();
        set('hideCourt', ''); document.querySelector('#hideTable [data-sort="no"]').click(); const up = nos(); document.querySelector('#hideTable [data-sort="no"]').click(); const down = nos();
        const sent = $('hideFilters').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
        return JSON.stringify({ all, court, courts, fewer: fewer.length, types, own, up, down, sent });
      })()`));
      assert.deepEqual([filtered.courts, filtered.types, filtered.sent], [[filtered.court], filtered.own, false], JSON.stringify(filtered).slice(0, 900));
      assert.ok(filtered.fewer > 0 && filtered.fewer < filtered.all.length, JSON.stringify(filtered));
      assert.notDeepEqual(filtered.up, filtered.all);
      const noOrder = (list) => list.map((n) => n.split('/').map(Number)).map(([y, n]) => y * 1e7 + n);
      assert.deepEqual(noOrder(filtered.up), noOrder(filtered.all).sort((a, b) => a - b));
      assert.deepEqual(noOrder(filtered.down), noOrder(filtered.all).sort((a, b) => b - a));
      await setRows(rowsLeft);
      await waitForCondition(() => hp(`!document.getElementById('hideRows').textContent.includes('2022/44')`), 10000, 100, 'the added row gone');
      // The list of Dosya Gizleme has no Dosya Türü: 2023/101 is in it twice in the same court with the
      // same opening date (the user is listed in two roles). Which row is the case cannot be told, so
      // none is pressed and the page says why; the portal is asked nothing.
      assert.ok(hideRowsNow.some(([, no]) => no === '2023/101'), JSON.stringify(hideRowsNow));
      const confirmsBefore = await inPortal(`window.__mockConfirms || 0`);
      await hp(`(() => { for (const tr of document.querySelectorAll('#hideRows tr')) { const box = tr.querySelector('input'); if (box.checked !== (tr.children[3].textContent === '2023/101')) box.click(); } return true; })()`);
      await waitForCondition(() => hp(`document.getElementById('hideBtn').disabled === false`), 10000, 200, 'the hide button (two rows of one number)');
      await hp(`document.getElementById('hideBtn').click(); true`);
      const twoRows = await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.kind === 'hide' && j.job.state !== 'running' && j.job.results.length === 1 && j.job.results[0].no === '2023/101' ? j.job : null; }, 120000, 300, 'the case of two rows not hidden')
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await jobOf())}`); });
      assert.equal(twoRows.results[0].outcome, 'failed', JSON.stringify(twoRows));
      assert.match(twoRows.results[0].text, /^2023\/101 - Örnek 1\. Asliye Hukuk Mahkemesi - Hukuk Dava Dosyası: gizlenemedi \(Dosya Gizleme listesinde aynı mahkemede bu esas numarasıyla birden çok dava dosyası var .*hiçbiri gizlenmedi/, twoRows.results[0].text);
      const noQuestion = await waitForCondition(() => hp(`(() => { const d = document.querySelector('dialog.katip-hide[open]'); const w = d && d.querySelector('.question .warn'); return w ? { text: w.textContent, close: d.querySelector('.actions .btn-quiet').textContent } : null; })()`), 10000, 200, 'the window tells why');
      assert.match(noQuestion.text, /birden çok dava dosyası var/);
      assert.equal(noQuestion.close, 'Kapat');
      await hp(`(() => { document.querySelector('dialog.katip-hide[open] .actions .btn-quiet').click(); return true; })()`);
      assert.equal(await inPortal(`window.__mockConfirms || 0`), confirmsBefore, 'no “Dosyayı Gizle” pressed');
      assert.ok(!(await inPortal(`__mockHiddenList()`)).includes('2023/101'), 'not hidden');
      const toHide = hideRowsNow.map(([, no]) => no).find((no) => no !== '2023/101');
      assert.ok(toHide, JSON.stringify(hideRowsNow));
      await hp(`(() => { for (const tr of document.querySelectorAll('#hideRows tr')) { const box = tr.querySelector('input'); if (box.checked !== (tr.children[3].textContent === '${toHide}')) box.click(); } return true; })()`);
      await waitForCondition(() => hp(`document.getElementById('hideBtn').disabled === false`), 10000, 200, 'the hide button on the page');
      await hp(`document.getElementById('hideBtn').click(); true`);
      const dlg4 = await waitForCondition(async () => { const x = await hp(dlgOf()); return x && x.q ? x : null; }, 90000, 300, 'the portal’s question in the window (hiding on this page)')
        .catch(async (err) => { throw new Error(`${err.message}\n${JSON.stringify(await jobOf())}`); });
      assert.match(dlg4.q, /KAPATILACAKTIR/);
      await hp(`(() => { document.querySelector('dialog.katip-hide[open] .actions .btn-secondary').click(); return true; })()`);
      const hideJob2 = await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.kind === 'hide' && j.job.state !== 'running' ? j.job : null; }, 120000, 300, 'hidden on this page');
      assert.deepEqual(hideJob2.results.map((r) => [r.no, r.outcome]), [[toHide, 'done']], JSON.stringify(hideJob2));
      assert.deepEqual((await inPortal(`__mockHiddenList()`)).sort(), ['2023/107', toHide].sort());
      await waitForCondition(() => hp(`document.getElementById('statusBox').textContent.includes('${toHide} - ') && /: gizlendi\\./.test(document.getElementById('statusBox').textContent)`), 10000, 200, 'told on the page (hiding)');
      await waitForCondition(() => hp(`![...document.querySelectorAll('#hideRows tr')].some((tr) => tr.children[3].textContent === '${toHide}')`), 10000, 200, 'the hidden case left the list on the page');

      // f) The list of hidden cases is closed until it is asked for, also when it was read before.
      await hp(`location.reload(), true`).catch(() => {});
      await sleep(500);
      const toggle = await waitForCondition(() => hp(`(() => { const t = document.getElementById('tableToggle'); return t && !t.hidden ? { text: t.textContent, closed: document.getElementById('tableBox').hidden } : null; })()`), 15000, 200, 'the list kept, closed').catch(async () => {
        // Hiding a case lets the list read before go: read again, then the page is loaded anew
        await hp(`document.getElementById('readBtn').click(); true`);
        await waitForCondition(() => hp(`!document.getElementById('tableBox').hidden`), 90000, 300, 'hidden cases read again');
        await hp(`location.reload(), true`).catch(() => {});
        await sleep(500);
        return waitForCondition(() => hp(`(() => { const t = document.getElementById('tableToggle'); return t && !t.hidden ? { text: t.textContent, closed: document.getElementById('tableBox').hidden } : null; })()`), 15000, 200, 'the list kept, closed');
      });
      assert.deepEqual(toggle, { text: 'Listeyi göster (2)', closed: true });
      await hp(`document.getElementById('tableToggle').click(); true`);
      assert.equal(await hp(`!document.getElementById('tableBox').hidden && document.querySelectorAll('#rows tr').length === 2`), true);

      // g) The work on the İşler page: the portal's question waits there too, and the work is cancelled
      // from there; the open question is answered “İptal”, no case is touched, the first window tells it.
      const { targetId: gzJobsId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/jobs/jobs.html` });
      const { sessionId: gzJobs } = await cdp.send('Target.attachToTarget', { targetId: gzJobsId, flatten: true });
      const jp = (expr) => cdp.evalInSession(gzJobs, expr);
      await waitForCondition(() => jp(`Boolean(document.querySelector('[data-section="active"] .work-empty'))`), 10000, 100, 'no work on the İşler page');
      const hiddenBefore = (await inPortal(`__mockHiddenList()`)).sort();
      await pick(hiddenBefore);
      await hp(`document.getElementById('unhideBtn').click(); true`);
      const jobCard = await waitForCondition(() => jp(`(() => { const c = document.querySelector('[data-section="active"] .job[data-kind="unhide"][data-state="user"]'); const t = document.querySelector('.toast[data-tone="warn"]'); return c && t ? { state: c.querySelector('.job-state').textContent, acts: [...c.querySelectorAll('[data-act]')].map((b) => b.textContent), toast: t.textContent } : null; })()`), 90000, 300, 'the question told on the İşler page')
        .catch(async (err) => { throw new Error(`${err.message}\n${await jp(`document.getElementById('jobSections').textContent`)}\n${JSON.stringify(await jobOf())}`); });
      assert.match(jobCard.state, /^Onayınız bekleniyor · [45]:\d\d$/);
      assert.deepEqual(jobCard.acts, ['Soruyu göster', 'Dosya gizliliğini aç', 'İptal et…']);
      assert.match(jobCard.toast, /Gizliliği kaldırma: portalın sorusu onayınızı bekliyor\..*sonra “İptal” sayılır\./);
      await jp(`document.querySelector('.job[data-kind="unhide"] [data-act="stop"]').click(); true`);
      await waitForCondition(() => jp(`document.querySelector('dialog.work-dialog[open] h2')?.textContent === 'Gizliliği kaldırma iptal edilsin mi?'`), 5000, 50, 'the question before cancelling');
      assert.equal((await jobOf()).job.state, 'running');
      await jp(`document.querySelector('dialog.work-dialog [data-answer="yes"]').click(); true`);
      const cancelled = await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.state !== 'running' ? j.job : null; }, 30000, 200, 'the work cancelled');
      assert.deepEqual(cancelled.results.map((r) => r.outcome), ['cancelled', 'cancelled'], JSON.stringify(cancelled));
      await waitForCondition(async () => !(await asked()), 10000, 200, 'the portal’s question answered “İptal” (cancelled)');
      assert.deepEqual((await inPortal(`__mockHiddenList()`)).sort(), hiddenBefore, 'no case was touched');
      await waitForCondition(() => hp(`document.querySelector('dialog.katip-hide[open] .end')?.textContent.startsWith('İşlem iptal edildi')`), 10000, 200, 'the window tells it was cancelled');
      await hp(`(() => { document.querySelector('dialog.katip-hide[open] .actions .btn-quiet').click(); return true; })()`);
      await waitForCondition(() => jp(`document.querySelector('[data-section="ended"] .job[data-kind="unhide"] .job-state')?.textContent === 'Durduruldu' && !document.querySelector('.toast')`), 10000, 200, 'the ended work on the İşler page, its card gone');

      // h) The UYAP tab goes to another site in the middle of the work: the work ends at once, so that its
      // record does not refuse the other works until its time limit.
      // (The page opens the button again once it has done with the cancelled work; a closed one takes no press.)
      await waitForCondition(() => hp(`!document.getElementById('unhideBtn').disabled`), 15000, 100, 'the button open again');
      await hp(`document.getElementById('unhideBtn').click(); true`);
      await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.state === 'running' && j.job.question ? j.job : null; }, 90000, 300, 'the portal’s question once more');
      await cdp.send('Page.navigate', { url: 'about:blank' }, gzPage).catch(() => {});
      const gone = await waitForCondition(async () => { const j = await jobOf(); return j.job && j.job.state !== 'running' ? j.job : null; }, 15000, 200, 'the work ended as the tab left the portal');
      assert.deepEqual([gone.state, gone.error], ['failed', 'UYAP sekmesi portaldan ayrıldı.']);
      const order = await cdp.evalInSession(swSession, `chrome.storage.session.get('katip_is_sirasi').then((s) => s.katip_is_sirasi)`);
      assert.ok(order.jobs.every((j) => j.source !== 'hide') && order.done[0].kind === 'unhide', JSON.stringify(order));
      assert.ok(!/Asliye|2023\/1/.test(JSON.stringify(order)), `no name of a case in the order of works: ${JSON.stringify(order)}`);
      await cdp.send('Target.closeTarget', { targetId: gzJobsId }).catch(() => {});

      await cdp.evalInSession(swSession, `chrome.storage.session.remove(['katip_dava_listesi_satirlari', 'katip_gizli_dosyalar', 'katip_takipten_cikanlar', 'katip_gizleme_isi']).then(() => true)`);
      for (const id of [gzWatchId, gzHiddenId, gzInfo.targetId]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
      console.log('   ok: Cases neither their query nor their esas no finds leave the watch, never told as hidden; cases are hidden (on the watch page and on the Dosya gizliliği page) and shown again with one consent to the portal’s question shown on the page; turned down or not answered in time, nothing is done and the window says so.');
    }

    // =========================================================================
    // SCENARIO 30: Hakkında, the packaged documents, the look for a new version
    // =========================================================================
    {
      console.log('32. Testing Scenario 30: Hakkında page, packaged documents, looking for a new version...');
      const installed = await cdp.evalInSession(swSession, `chrome.runtime.getManifest().version`);
      await cdp.evalInSession(swSession, `(() => { __ghCalls.length = 0; __ghReply = [
        { tag_name: 'v99.0.0', draft: false, prerelease: true, html_url: 'https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/releases/tag/v99.0.0' },
        { tag_name: 'v98.0.0', draft: true, prerelease: false },
        { tag_name: 'v9.9.9', draft: false, prerelease: false, name: 'Kâtip 9.9.9', html_url: 'https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/releases/tag/v9.9.9', published_at: '2026-12-20T10:00:00Z' }
      ]; return chrome.storage.local.remove(['katip_guncelleme_durumu', 'katip_guncelleme_tercihi']).then(() => true); })()`);
      const { targetId: abId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/about/about.html` });
      const { sessionId: ab } = await cdp.send('Target.attachToTarget', { targetId: abId, flatten: true });
      const abv = (expr) => cdp.evalInSession(ab, expr);
      await waitForCondition(() => abv(`document.getElementById('updateCheckBtn') && document.getElementById('updateCheckBtn').disabled === false && document.getElementById('updatePref').value === 'weekly'`), 10000, 200, 'the Hakkında page');
      const facts = await abv(`({ name: document.getElementById('nameVersion').textContent, text: document.body.textContent, gh: [...document.querySelectorAll('a.gh')].map((a) => a.href), prefs: [...document.getElementById('updatePref').options].map((o) => o.textContent) })`);
      assert.equal(facts.name, `Kâtip ${installed}`);
      assert.match(facts.text, /Bu yazılım kamu yararına geliştirilmiştir; yalnızca gerçek kişilerin kişisel kullanımına açıktır\./);
      assert.match(facts.text, /Kamu Yararı Bireysel Kullanım Lisansı 1\.0/);
      assert.ok(facts.gh.every((h) => h.startsWith('https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/blob/main/')), facts.gh.join('\n'));
      assert.deepEqual(facts.prefs, ['Açık (haftada bir)', 'Açık (ayda bir)', 'Kapalı']);
      assert.equal(await cdp.evalInSession(swSession, `__ghCalls.length`), 0, 'opening the page asks nothing');
      await abv(`document.getElementById('updateCheckBtn').click(); true`);
      const newer = await waitForCondition(() => abv(`document.getElementById('newerBox').hidden ? null : { title: document.getElementById('newerTitle').textContent, page: document.getElementById('newerPage').href, lic: document.getElementById('newerLicence').href, ag: document.getElementById('newerAgreement').href, how: document.getElementById('installHow').textContent }`), 15000, 200, 'the new version told');
      assert.deepEqual({ title: newer.title, page: newer.page, lic: newer.lic, ag: newer.ag }, { title: 'Kâtip 9.9.9 yayımlandı.', page: 'https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/releases/tag/v9.9.9', lic: 'https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/blob/v9.9.9/LICENSE', ag: 'https://github.com/mtosun07/TSN.UyapVatandasWebDownloader/blob/v9.9.9/SOZLESME.md' });
      assert.match(newer.how, /kendini güncellemez|Chrome kendisi kurar/);
      const calls = await cdp.evalInSession(swSession, `__ghCalls`);
      assert.deepEqual(calls.map((c) => [c.url, c.credentials]), [['https://api.github.com/repos/mtosun07/TSN.UyapVatandasWebDownloader/releases?per_page=30', 'omit']]);
      // Turned off: opening the extension window looks no more; the new version is still told there
      await abv(`(() => { const s = document.getElementById('updatePref'); s.value = 'off'; s.dispatchEvent(new Event('change')); return true; })()`);
      await waitForCondition(() => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_guncelleme_tercihi').then((s) => s.katip_guncelleme_tercihi === 'off')`), 5000, 100, 'preference kept');
      await cdp.evalInSession(swSession, `chrome.storage.local.get('katip_guncelleme_durumu').then((s) => chrome.storage.local.set({ katip_guncelleme_durumu: { ...s.katip_guncelleme_durumu, checkedAt: Date.now() - 40 * 86400000 } })).then(() => true)`);
      const { targetId: upPopId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html` });
      const { sessionId: upPop } = await cdp.send('Target.attachToTarget', { targetId: upPopId, flatten: true });
      const notice = await waitForCondition(() => cdp.evalInSession(upPop, `(() => { const n = document.getElementById('updateNotice'); return n && !n.hidden ? n.textContent.replace(/\\s+/g, ' ').trim() : null; })()`), 10000, 200, 'the new version in the extension window');
      assert.match(notice, /Kâtip 9\.9\.9 yayımlandı/);
      assert.equal(await cdp.evalInSession(upPop, `Boolean(document.getElementById('aboutBtn')) && document.getElementById('updateCheckBtn').textContent`), 'Güncellemeleri denetle');
      await sleep(1500);
      assert.equal(await cdp.evalInSession(swSession, `__ghCalls.length`), 1, 'off: no look by itself');
      // Weekly again and due: the window looks once by itself
      await cdp.evalInSession(swSession, `chrome.storage.local.set({ katip_guncelleme_tercihi: 'weekly' }).then(() => true)`);
      await cdp.evalInSession(upPop, `location.reload(), true`).catch(() => {});
      await waitForCondition(() => cdp.evalInSession(swSession, `__ghCalls.length === 2`), 10000, 200, 'a due look from the window');
      await cdp.send('Target.closeTarget', { targetId: upPopId }).catch(() => {});
      // The documents of the package, without the network; nothing else can be asked for
      const { targetId: docId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/about/doc.html?f=GIZLILIK.md` });
      const { sessionId: dv } = await cdp.send('Target.attachToTarget', { targetId: docId, flatten: true });
      await waitForCondition(() => cdp.evalInSession(dv, `document.querySelectorAll('#docText table').length > 0 && /Gizlilik politikası/.test(document.getElementById('docText').textContent)`), 10000, 200, 'the privacy policy with its tables');
      await cdp.evalInSession(dv, `location.href = 'doc.html?f=../../manifest.json', true`).catch(() => {});
      await waitForCondition(() => cdp.evalInSession(dv, `!document.getElementById('loadError').hidden && /paketinde yok/.test(document.getElementById('loadError').textContent)`).catch(() => false), 10000, 200, 'only the documents of the package');
      for (const id of [abId, docId]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
      await cdp.evalInSession(swSession, `__ghReply = []; chrome.storage.local.remove(['katip_guncelleme_durumu', 'katip_guncelleme_tercihi']).then(() => true)`);
      console.log('   ok: Hakkında shows version, licence and documents; the look for a new version counts only full releases, asks only GitHub’s release list, follows its preference and tells the new version.');
    }

    // ---------- Personal reminders ----------
    {
      const { targetId: remPageId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/reminders/reminders.html` });
      const { sessionId: rp } = await cdp.send('Target.attachToTarget', { targetId: remPageId, flatten: true });
      await waitForCondition(() => cdp.evalInSession(rp, `Boolean(document.querySelector('#katipSide .nav') && window.UyapDownloader && UyapDownloader.remindersUi)`), 10000, 200, 'the reminders page');
      const send = (msg) => cdp.evalInSession(rp, `chrome.runtime.sendMessage(${JSON.stringify(msg)})`);
      const badgePart = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_rozet_parcalari').then((x) => (x.katip_rozet_parcalari || {}).reminders || 0)`);
      // A reminder whose time passed an hour ago (written as the worker would have) rings with the alarm: logged, counted on the badge
      await cdp.evalInSession(swSession, `(async () => {
        const R = UyapDownloader.reminders; const t = Date.now(); const p = (n) => String(n).padStart(2, '0');
        const d = new Date(t - 3600e3); const iso = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); const hm = p(d.getHours()) + ':' + p(d.getMinutes());
        const step = R.applyEdit(null, { title: 'E2E geçmiş hatırlatma', when: { start: iso, times: [hm], rule: null } }, t - 2 * 3600e3, 'e2e-hatirlatici-1');
        await folderStore.personalPut(R.PREFIX + step.rem.id, await R.toRecord(step.rem, (v) => secureStore.sealVerified(v)));
        await reminderTick();
        return true;
      })()`);
      await waitForCondition(async () => (await badgePart()) === 1, 10000, 200, 'the badge counts the reminder whose time came');
      // A daily one from tomorrow sets the reminders' own alarm; a snooze past its next time is refused
      const tomorrow = await cdp.evalInSession(rp, `(() => { const d = new Date(Date.now() + 86400e3); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })()`);
      const daily = await send({ type: 'REMINDER_SAVE', reminder: { title: 'E2E her gün', when: { start: tomorrow, times: ['09:00'], rule: { freq: 'daily', interval: 1 } } } });
      assert.equal(daily.ok, true, JSON.stringify(daily));
      await waitForCondition(async () => (await cdp.evalInSession(swSession, `chrome.alarms.get('katip-hatirlatici').then((a) => (a ? a.scheduledTime : 0))`)) === daily.reminder.occ.at, 10000, 200, 'the alarm of the reminders at the next time');
      const tooLong = await send({ type: 'REMINDER_ACT', id: daily.reminder.id, act: 'snooze', amount: 3, unit: 'd' });
      assert.equal(tooLong.ok, false);
      assert.equal(tooLong.code, 'SNOOZE_PAST_NEXT');
      const past = await send({ type: 'REMINDER_SAVE', reminder: { title: 'E2E geçmişte', when: { start: '2020-01-01', times: ['09:00'], rule: null } } });
      assert.equal(past.ok, false, 'a time in the past is refused');
      // The window shows the one that came; “Yapıldı” there ends it and the badge follows
      const { targetId: rpopId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/popup/popup.html` });
      const { sessionId: rpop } = await cdp.send('Target.attachToTarget', { targetId: rpopId, flatten: true });
      await waitForCondition(() => cdp.evalInSession(rpop, `!document.getElementById('remStrip').hidden && document.querySelectorAll('#remDueList .rem-card').length === 1 && /E2E geçmiş/.test(document.getElementById('remDueList').textContent)`), 10000, 200, 'the reminder in the extension window');
      await cdp.evalInSession(rpop, `document.querySelector('#remDueList .rem-done').click(), true`);
      await waitForCondition(() => cdp.evalInSession(rpop, `document.getElementById('remStrip').hidden`), 10000, 200, 'the card goes once done');
      await waitForCondition(async () => (await badgePart()) === 0, 10000, 200, 'no reminder on the badge');
      await cdp.send('Target.closeTarget', { targetId: rpopId }).catch(() => {});
      // A deleted note: the reminder bound to it stays, only the link goes
      const note = await send({ type: 'NOTE_SAVE', note: { text: 'E2E not' } });
      const linked = await send({ type: 'REMINDER_SAVE', reminder: { title: 'E2E nota bağlı', links: { notes: [{ id: note.note.id, line: 'E2E not' }] } } });
      assert.equal(linked.ok, true, JSON.stringify(linked));
      await send({ type: 'NOTE_DELETE', id: note.note.id });
      await waitForCondition(async () => {
        const r = await send({ type: 'REMINDERS_LIST' });
        const x = r.reminders.find((y) => y.id === linked.reminder.id);
        return x && x.links.notes.length === 0;
      }, 10000, 200, 'the note link taken away');
      // The page: done, upcoming and undated sections; the log has every event
      await cdp.evalInSession(rp, `location.reload(), true`).catch(() => {});
      await waitForCondition(() => cdp.evalInSession(rp, `document.querySelectorAll('#listDone .rem-card').length === 1 && document.querySelectorAll('#listUpcoming .rem-card').length === 1 && document.querySelectorAll('#listUndated .rem-card').length === 1`).catch(() => false), 10000, 200, 'the sections of the reminders page');
      const log = await send({ type: 'REMINDERS_LOG', limit: 50 });
      for (const ev of ['rung', 'done', 'created', 'unlinked']) assert.ok(log.entries.some((e) => e.ev === ev), `${ev} in the log`);
      // Sealed: no title in the stored records
      const plain = await cdp.evalInSession(swSession, `Promise.all([folderStore.personalEntries('hat:'), folderStore.personalEntries('hkay:')]).then((l) => JSON.stringify(l))`);
      // (Every title begins with “E2E ”. The space is looked for too: neither a key nor base64 text holds one,
      // while the three letters alone come up in the ciphertext by chance, about once in fifty runs.)
      const leak = /.{0,40}E2E .{0,40}/.exec(plain);
      assert.ok(!leak, `reminders and their log are sealed: ${leak && leak[0]}`);
      for (const id of ['e2e-hatirlatici-1', daily.reminder.id, linked.reminder.id]) await send({ type: 'REMINDER_DELETE', id });
      await cdp.send('Target.closeTarget', { targetId: remPageId }).catch(() => {});
      console.log('   ok: Reminders ring with their own alarm (logged, on the badge, in the window), refuse a snooze past the next time, keep their link to a deleted note away, and are kept sealed.');
    }

    // ---------- Backup and restore ----------
    {
      const { targetId: bkId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/backup/backup.html` });
      const { sessionId: bp } = await cdp.send('Target.attachToTarget', { targetId: bkId, flatten: true });
      await waitForCondition(() => cdp.evalInSession(bp, `document.querySelectorAll('#contentList li').length === 9`).catch(() => false), 15000, 200, 'the backup page with what goes in');
      const send = (msg) => cdp.evalInSession(bp, `chrome.runtime.sendMessage(${JSON.stringify(msg)})`);
      const PW = 'e2e-yedek-parolasi';
      // A note and a reminder of this profile go into a manual backup; nothing of them is readable in the file
      const note = await send({ type: 'NOTE_SAVE', note: { text: 'E2E yedeklenen not' } });
      const rem = await send({ type: 'REMINDER_SAVE', reminder: { title: 'E2E yedeklenen hatırlatıcı' } });
      assert.equal(note.ok && rem.ok, true, JSON.stringify([note, rem]));
      assert.equal((await send({ type: 'BACKUP_CREATE', kind: 'elle', password: 'kisa', again: 'kisa' })).ok, false, 'a short password is refused');
      const made = await send({ type: 'BACKUP_CREATE', kind: 'elle', password: PW, again: PW });
      assert.equal(made.ok, true, JSON.stringify(made).slice(0, 300));
      assert.match(made.name, /^katip-yedek-\d{14}\.tsnkatip\.backup$/);
      assert.ok(!Buffer.from(made.data, 'base64').includes(Buffer.from('E2E yedeklenen')), 'nothing readable in the file');
      assert.equal((await send({ type: 'BACKUP_PREVIEW', data: made.data, password: 'yanlis-parola-e2e' })).code, 'WRONG_PASSWORD');
      // Deleted here; merging the backup brings both back, sealed with this profile's key
      await send({ type: 'NOTE_DELETE', id: note.note.id });
      await send({ type: 'REMINDER_DELETE', id: rem.reminder.id });
      const pv = await send({ type: 'BACKUP_PREVIEW', data: made.data, password: PW });
      assert.equal(pv.ok, true, JSON.stringify(pv).slice(0, 300));
      assert.ok(pv.preview.merge.notes.added >= 1 && pv.preview.merge.reminders.added >= 1, JSON.stringify(pv.preview.merge));
      assert.equal((await send({ type: 'BACKUP_RESTORE', data: made.data, password: PW, mode: 'merge', categories: ['notes', 'reminders'] })).ok, false, 'never without the safety backup');
      const res = await send({ type: 'BACKUP_RESTORE', data: made.data, password: PW, mode: 'merge', categories: ['notes', 'reminders'], safetySaved: true });
      assert.equal(res.ok, true, JSON.stringify(res));
      assert.ok((await send({ type: 'NOTES_LIST' })).notes.some((n) => n.id === note.note.id && n.text === 'E2E yedeklenen not'), 'the note is back');
      assert.ok((await send({ type: 'REMINDERS_LIST' })).reminders.some((r) => r.id === rem.reminder.id), 'the reminder is back');
      assert.equal(await cdp.evalInSession(swSession, `folderStore.idbGet('geri-yukleme-oncesi').then((x) => x === null)`), true, 'no journal left after a restore');
      assert.ok(!/E2E yedeklenen/.test(await cdp.evalInSession(swSession, `folderStore.personalEntries('not:').then((l) => JSON.stringify(l))`)), 'sealed again');
      // Replace: a note written after the backup is deleted (told first in the preview)
      const later = await send({ type: 'NOTE_SAVE', note: { text: 'E2E sonradan yazılan' } });
      const pv2 = await send({ type: 'BACKUP_PREVIEW', data: made.data, password: PW });
      assert.ok(pv2.preview.replace.notes.removed >= 1, JSON.stringify(pv2.preview.replace.notes));
      assert.equal((await send({ type: 'BACKUP_RESTORE', data: made.data, password: PW, mode: 'replace', categories: ['notes'], safetySaved: true })).ok, true);
      assert.ok(!(await send({ type: 'NOTES_LIST' })).notes.some((n) => n.id === later.note.id));
      // A restore cut off is undone by writing the records back as they were
      const kept = await cdp.evalInSession(swSession, `(async () => { const raw = await readBackupRaw(); const n = await noteBook.save({ text: 'E2E geri alınacak' }); await writeBackRaw(raw); return (await noteBook.list()).notes.some((x) => x.id === n.id); })()`);
      assert.equal(kept, false, 'written back as it was');
      // Automatic backup into Chrome's download folder: the first at once, the chosen number kept, only its own files removed.
      // It is encrypted with the Kâtip password: none set yet, it is refused; the password set here is the one of Scenario 32.
      const KATIP_PW = 'senaryo-parola-1';
      assert.equal((await send({ type: 'BACKUP_AUTO_SET', on: true, password: KATIP_PW, place: 'downloads', freq: 'day', keep: 3 })).code, 'NO_KATIP_PASSWORD');
      assert.equal((await send({ type: 'PASSWORD_SET', password: KATIP_PW, again: KATIP_PW })).ok, true);
      assert.equal((await send({ type: 'BACKUP_AUTO_SET', on: true, password: PW, place: 'downloads', freq: 'day', keep: 3 })).code, 'WRONG_PASSWORD', 'only the Kâtip password');
      const on = await send({ type: 'BACKUP_AUTO_SET', on: true, password: KATIP_PW, place: 'downloads', freq: 'day', keep: 3 });
      assert.equal(on.ok, true, JSON.stringify(on));
      assert.equal(on.run && on.run.ok, true, JSON.stringify(on.run));
      const autoDir = path.join(downloadsDir, 'Kâtip Yedekleri');
      const autoFiles = () => (fs.existsSync(autoDir) ? fs.readdirSync(autoDir).filter((n) => /^katip-otomatik-yedek-\d{14}\.tsnkatip\.backup$/.test(n)).sort() : []);
      await waitForCondition(() => autoFiles().length === 1, 15000, 200, 'the first automatic backup');
      fs.writeFileSync(path.join(autoDir, 'katip-yedek-20260101000000.tsnkatip.backup'), 'elle');
      const same = await cdp.evalInSession(swSession, `(async () => { await saveAutoState({ ...(await readAutoBackup()).state, lastAt: 1, checkedAt: 1 }); return runAutoBackup(); })()`);
      assert.equal(same.skipped, 'unchanged', 'nothing changed: no backup');
      for (let i = 0; i < 3; i += 1) {
        await sleep(1100);
        const r = await send({ type: 'BACKUP_AUTO_NOW' });
        assert.equal(r.ok, true, JSON.stringify(r));
      }
      await waitForCondition(() => autoFiles().length === 3, 15000, 200, 'the last three kept');
      assert.ok(fs.existsSync(path.join(autoDir, 'katip-yedek-20260101000000.tsnkatip.backup')), 'a manual backup is never removed');
      const newest = fs.readFileSync(path.join(autoDir, autoFiles().pop())).toString('base64');
      const pv3 = await send({ type: 'BACKUP_PREVIEW', data: newest, password: KATIP_PW });
      assert.equal(pv3.ok, true, 'the automatic backup opens with the Kâtip password');
      assert.equal(pv3.header.kind, 'otomatik');
      assert.ok(await cdp.evalInSession(swSession, `chrome.alarms.get('katip-yedek').then((a) => (a ? a.scheduledTime : 0))`) > Date.now() + 20 * 3600e3, 'the next one a day later');
      assert.ok(!/E2E-yedek-parolasi|e2e-yedek-parolasi|senaryo-parola-1/.test(await cdp.evalInSession(swSession, `chrome.storage.local.get(null).then((x) => JSON.stringify(x))`)), 'the password is stored nowhere');
      // Off: the key goes, the files stay
      assert.equal((await send({ type: 'BACKUP_AUTO_SET', on: false })).ok, true);
      assert.equal(await cdp.evalInSession(swSession, `folderStore.idbGet('yedek-anahtari').then((x) => x === null)`), true);
      assert.equal(await cdp.evalInSession(swSession, `chrome.alarms.get('katip-yedek').then((a) => !a)`), true);
      assert.equal(autoFiles().length, 3);
      await send({ type: 'NOTE_DELETE', id: note.note.id });
      await send({ type: 'REMINDER_DELETE', id: rem.reminder.id });
      // On the page: a backup taken without any note, a note written later, “Değiştir”. The notes come
      // unticked with what ticking them would delete; ticked, the later note is gone
      for (const n of (await send({ type: 'NOTES_LIST' })).notes) await send({ type: 'NOTE_DELETE', id: n.id });
      const bare = await send({ type: 'BACKUP_CREATE', kind: 'elle', password: PW, again: PW });
      assert.equal(bare.ok, true, JSON.stringify(bare).slice(0, 300));
      const bareFile = path.join(tempRoot, bare.name);
      fs.writeFileSync(bareFile, Buffer.from(bare.data, 'base64'));
      await send({ type: 'NOTE_SAVE', note: { text: 'E2E yedekten sonra' } });
      const restoreOnPage = async (tick) => {
        await cdp.evalInSession(bp, `document.getElementById('tab-geri-yukle').click(), true`);
        const { root: docRoot } = await cdp.send('DOM.getDocument', {}, bp);
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: docRoot.nodeId, selector: '#fileInput' }, bp);
        await cdp.send('DOM.setFileInputFiles', { nodeId, files: [bareFile] }, bp);
        await cdp.evalInSession(bp, `(() => { const i = document.getElementById('openPw'); i.value = '${PW}'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        await waitForCondition(() => cdp.evalInSession(bp, `(() => { const b = document.getElementById('openBtn'); if (b.disabled) return false; b.click(); return true; })()`), 10000, 150, 'the backup can be opened');
        await waitForCondition(() => cdp.evalInSession(bp, `!document.getElementById('previewPanel').hidden`), 30000, 200, 'the preview');
        const row = `document.querySelector('#previewTable input[value="notes"]')`;
        await cdp.evalInSession(bp, `document.querySelector('input[name="mode"][value="merge"]').click(), true`);
        assert.equal(await cdp.evalInSession(bp, `${row}.disabled`), true, 'merge: nothing to take');
        const seen = await cdp.evalInSession(bp, `(() => { document.querySelector('input[name="mode"][value="replace"]').click(); const i = ${row}; return { off: i.disabled, on: i.checked, text: i.closest('tr').querySelector('.effect').textContent }; })()`);
        assert.deepEqual(seen, { off: false, on: false, text: 'Yedekte yok; işaretlenirse 1 kayıt silinir' });
        // Chrome's own “Farklı kaydet” window is answered here; the safety backup is written into the profile
        await cdp.evalInSession(bp, `(() => {
          for (const i of document.querySelectorAll('#previewTable tbody input:checked')) if (i.value !== 'settings') i.click();
          if (${tick}) ${row}.click();
          window.showSaveFilePicker = async (o) => (await navigator.storage.getDirectory()).getFileHandle(o.suggestedName, { create: true });
          document.getElementById('restoreBtn').click();
          return true;
        })()`);
        const asked = await waitForCondition(() => cdp.evalInSession(bp, `document.getElementById('askDialog').open ? document.getElementById('askBody').textContent : ''`), 10000, 150, 'asked before restoring');
        assert.equal(/Notlar: 1 kayıt silinecek/.test(asked), tick, asked);
        // The safety backup has a password of its own (never the one of the file being restored)
        assert.equal(await cdp.evalInSession(bp, `document.getElementById('askFields').hidden`), false, 'a password is asked');
        await cdp.evalInSession(bp, `(() => { const two = !document.getElementById('askPw2Row').hidden; const v = two ? 'E2E-guvenlik-parolasi-7' : '${KATIP_PW}'; document.getElementById('askPw').value = v; if (two) document.getElementById('askPw2').value = v; document.getElementById('askYes').click(); return true; })()`);
        await waitForCondition(() => cdp.evalInSession(bp, `/Geri yükleme tamamlandı/.test(document.getElementById('restoreResult').textContent)`), 40000, 200, 'restored');
        return (await send({ type: 'NOTES_LIST' })).notes.length;
      };
      assert.equal(await restoreOnPage(false), 1, 'left unticked, the later note stays');
      assert.equal(await restoreOnPage(true), 0, 'ticked, the notes are as in the backup: none');
      await cdp.send('Target.closeTarget', { targetId: bkId }).catch(() => {});
      console.log('   ok: A backup is sealed with its password, merged or replaced only after the safety backup, written back when cut off; the automatic one keeps the chosen number of its own files.');
    }

    // =========================================================================
    // SCENARIO 31: Kâtip's additions to the portal's pages, on pages built as the portal's are
    // (real=1): none with “Hiçbiri”, the screen switches, no doubles when the portal draws again, the
    // result list (choice across its pages, a note, the chosen ones into the queue), the Evrak tab
    // (marks, choice, download, reading a tree of more pages, a note in Kâtip's Notlar tab), the
    // hearings (calendar file, reminder), the home page and the hiding pages; a watched case of an
    // earlier build gets its name once the case is downloaded.
    // =========================================================================
    {
      console.log('33. Testing Scenario 31: Kâtip’s additions to the portal pages...');
      const PA = 'katip_portal_eklemeleri_v1';
      const setAdditions = (mode, screens = {}) => cdp.evalInSession(swSession, `chrome.storage.local.set({ ${PA}: { mode: '${mode}', screens: ${JSON.stringify(screens)}, asked: true, at: Date.now() } }).then(() => true)`);
      assert.equal(await cdp.evalInSession(swSession, `chrome.storage.local.get('${PA}').then((s) => s.${PA} && s.${PA}.mode)`), 'none', '“Hiçbiri” of scenario 0');
      await cdp.send('Target.createTarget', { url: `${baseUrl}?portal=1&real=1&multi=1&allStatus=1&dblclick=1&kx=1` });
      await sleep(900);
      const kxTarget = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('kx=1'));
      const kx = (await cdp.send('Target.attachToTarget', { targetId: kxTarget.targetId, flatten: true })).sessionId;
      const inKx = (expr) => cdp.evalInSession(kx, expr).catch(() => null);
      const kxTab = await cdp.evalInSession(swSession, `chrome.tabs.query({ url: '*://vatandas.uyap.gov.tr/*kx=1*' }).then(t => t[0]?.id)`);
      // A case never seen in this browser (for the watched case without a name)
      await waitForCondition(() => inKx(`typeof window.__mockAddCase === 'function'`), 10000, 100, 'portal page');
      await inKx(`window.__mockAddCase('2025/77') && (location.reload(), true)`);
      await sleep(1200);
      await waitForCondition(() => inKx(`Boolean(document.getElementById('duyuruPanelMainContainer'))`), 10000, 100, 'home page');

      const slots = async () => (await inKx(`(() => { const n = {}; for (const h of document.querySelectorAll('katip-ek')) { const k = h.getAttribute('data-katip-ek'); n[k] = (n[k] || 0) + 1; } return n; })()`)) || {};
      const slotsWhen = (test, label, ms = 15000) => waitForCondition(async () => { const s = await slots(); return test(s) ? s : null; }, ms, 150, label)
        .catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await slots())}`); });
      // In the shadow root of an addition (s): the body returns what is asked
      const inSlot = (key, body, i = 0) => inKx(`(() => { const h = document.querySelectorAll('katip-ek[data-katip-ek="${key}"]')[${i}]; if (!h) return null; const s = h.shadowRoot; ${body} })()`);
      const pressIn = (key, text, i = 0) => inSlot(key, `const b = [...s.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b || b.disabled) return false; b.click(); return true;`, i);
      // A row of the result list by its esas no (and type), and its addition
      const rowOf = (no, type = '') => `[...document.querySelectorAll('#dosya_listesi_result tr')].find((x) => x.children[2] && x.children[2].textContent === ${JSON.stringify(no)} && (${JSON.stringify(type)} === '' || x.children[3].textContent === ${JSON.stringify(type)}))`;
      const inRow = (no, body, type = '') => inKx(`(() => { const tr = ${rowOf(no, type)}; const h = tr && tr.querySelector('katip-ek[data-katip-ek="listRow"]'); if (!h) return null; const s = h.shadowRoot; ${body} })()`);
      // The card about the page refresh setting, when it is off: “Devam et”
      const goOn = async () => {
        for (let i = 0; i < 8; i += 1) {
          await sleep(250);
          await inKx(`(() => { const h = document.querySelector('[data-katip-takip]'); const b = h && [...h.shadowRoot.querySelectorAll('button')].find((x) => x.textContent === 'Devam et'); if (b) b.click(); return true; })()`);
        }
      };
      const queryHukuk = async () => {
        await inKx(`(() => { if (document.getElementById('sub_15360').style.display === 'none') document.getElementById('a_15360').click(); document.getElementById('a_12573').click(); return true; })()`);
        await waitForCondition(() => inKx(`Boolean(document.getElementById('yargiTuru') && document.getElementById('tab_genel_sorgula'))`), 10000, 100, 'Dosya Sorgulama');
        await inKx(`(() => { const s = document.getElementById('yargiTuru'); s.value = '1'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
        await sleep(700);
        await inKx(`document.getElementById('btnQueryDoc').click(); true`);
        await waitForCondition(() => inKx(`document.querySelectorAll('#dosya_listesi_result button').length === 10`), 10000, 100, 'the first page of the list');
      };
      const listPage = async (dir) => {
        const before = await inKx(`document.querySelector('#dosya_listesi_table_paginate li.active').textContent`);
        await inKx(`document.querySelector('#dosya_listesi_table_${dir} a').click(); true`);
        await waitForCondition(async () => (await inKx(`document.querySelector('#dosya_listesi_table_paginate li.active').textContent`)) !== before, 10000, 100, `list page ${dir}`);
        await sleep(400);
      };
      const openRow = async (no) => {
        await inKx(`${rowOf(no)}.querySelector('button.btn-default').click(); true`);
        await waitForCondition(() => inKx(`document.getElementById('dosya_goruntule_modal').classList.contains('in') && document.getElementById('dosyaTitle').textContent.startsWith(${JSON.stringify(no)})`), 10000, 100, `the case window of ${no}`);
        await inKx(`document.getElementById('linkEvrakTab').click(); true`);
        await waitForCondition(() => inKx(`Boolean(document.querySelector('#browser span.file[evrak_id]'))`), 15000, 100, `the Evrak tab of ${no}`);
      };
      const closeCase = async () => {
        await inKx(`document.getElementById('mainModalCloseBtn').click(); true`);
        await waitForCondition(() => inKx(`document.getElementById('dosya_goruntule_modal').style.display === 'none'`), 5000, 100, 'the case window closed');
      };
      const tabState = () => cdp.evalInSession(swSession, `chrome.tabs.sendMessage(${kxTab}, { type: 'GET_STATE' }).then(r => r?.state).catch(() => null)`);
      const extPage = async (part) => {
        const t = await waitForCondition(async () => (await cdp.send('Target.getTargets')).targetInfos.find((x) => x.type === 'page' && x.url.includes(`/${part}`)), 10000, 150, `the page ${part}`);
        return { id: t.targetId, s: (await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId };
      };
      const hashOf = (title) => cdp.evalInSession(swSession, `UyapDownloader.sha256Hex(UyapDownloader.buildCaseSignature(${JSON.stringify(title)}))`);
      const titleOf = (no, court) => `${no} - ${court} - Hukuk Dava Dosyası`;
      const C1 = 'Örnek 1. Asliye Hukuk Mahkemesi';
      const C2 = 'Örnek 2. Asliye Hukuk Mahkemesi';

      // a) “Hiçbiri”: nothing is added anywhere (the home page, the query, the list, the case window, the Evrak tab)
      assert.deepEqual(await slots(), {}, 'nothing on the home page');
      await queryHukuk();
      await openRow('2023/104');
      await sleep(1500);
      assert.deepEqual(await slots(), {}, 'nothing on the list, in the case window, in the Evrak tab');
      await closeCase();
      const portalCells = await inKx(`document.querySelectorAll('#dosya_listesi_result td').length`);

      // b) “Portala Kâtip özelliklerini ekle”: at once, without loading the page again, each with Kâtip's
      // mark; the portal's own cells stay as they were
      await setAdditions('add');
      let s = await slotsWhen((x) => x.listRow === 10 && x.listBar === 1 && x.menuBox === 1 && x.queryDosya === 1, 'the additions of the list');
      assert.deepEqual(Object.keys(s).sort(), ['listBar', 'listRow', 'menuBox', 'queryDosya'], JSON.stringify(s));
      const MARK = 'Kâtip eklentisi ekledi; portalın kendi özelliği değildir.';
      for (const key of Object.keys(s)) assert.equal(await inSlot(key, `return Boolean(s.querySelector('[title="${MARK}"]'));`), true, `the mark on ${key}`);
      assert.equal(await inKx(`document.querySelectorAll('#dosya_listesi_result td').length`), portalCells, 'no cell added to the portal’s table');
      assert.equal(await inKx(`document.querySelector('katip-ek[data-katip-ek="listBar"]').nextElementSibling.id`), 'dosya_listesi_table_wrapper', 'the bar above the list');

      // c) The portal draws its list again (its pages): each addition once
      await listPage('next');
      await slotsWhen((x) => x.listRow === 5 && x.listBar === 1, 'the second page of the list');
      await listPage('previous');
      s = await slotsWhen((x) => x.listRow === 10 && x.listBar === 1, 'the first page again');
      assert.equal(await inKx(`[...document.querySelectorAll('#dosya_listesi_result tr')].every((tr) => tr.querySelectorAll('katip-ek').length === 1)`), true, 'one addition a row');

      // d) A screen turned off on Ayarlar › Portal: only its additions go, at once
      await setAdditions('add', { list: false });
      s = await slotsWhen((x) => !x.listRow && !x.listBar && x.menuBox === 1 && x.queryDosya === 1, 'the list switched off');
      await setAdditions('add');
      await slotsWhen((x) => x.listRow === 10 && x.listBar === 1, 'the list switched on');

      // e) A watched case of an earlier build: no name, shown with its missing parts named. (Messages go
      // from a page without the menu: a page of the menu may be taken over by the next one opened.)
      const { targetId: kxHelpId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/sync/sync.html?tabId=1` });
      const { sessionId: kxHelp } = await cdp.send('Target.attachToTarget', { targetId: kxHelpId, flatten: true });
      await waitForCondition(() => cdp.evalInSession(kxHelp, `Boolean(globalThis.UyapDownloader && UyapDownloader.MSG)`).catch(() => false), 10000, 150, 'extension page');
      const sendW = (msg) => cdp.evalInSession(kxHelp, `chrome.runtime.sendMessage(${JSON.stringify(msg)})`);
      const T77 = titleOf('2025/77', C1);
      const H77 = await hashOf(T77);
      const q1 = { button: 'btnQueryDoc', menu: 'dosya', fields: { yargiTuru: '1', yargiBirimi: '', mahkeme: '' }, radios: {} };
      const added = await sendW({ type: 'WATCH_ACTION', action: { type: 'add', cases: [{ h: H77, q: 0, no: '2025/77' }], queries: [q1], every: 7 } });
      assert.ok(added && added.ok, JSON.stringify(added));
      const watched77 = async () => {
        const w = await cdp.evalInSession(swSession, `chrome.storage.local.get('katip_dava_takibi_v2').then((s) => (s.katip_dava_takibi_v2 ? UyapDownloader.secureStore.unpackWatchList(s.katip_dava_takibi_v2) : null))`);
        return w && w.cases ? w.cases.find((c) => c.h === H77) || null : null;
      };
      assert.ok(!(await watched77()).title, 'no name is known yet');
      const { targetId: kxWatchId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/watch/watch.html` });
      const { sessionId: kxWatch } = await cdp.send('Target.attachToTarget', { targetId: kxWatchId, flatten: true });
      await waitForCondition(() => cdp.evalInSession(kxWatch, `document.body.textContent.includes('Hukuk · mahkeme adı henüz bilinmiyor · 2025/77')`).catch(() => false), 15000, 200, 'the missing parts named on the watch page');
      await cdp.send('Target.closeTarget', { targetId: kxWatchId }).catch(() => {});

      // f) Cases chosen in the list: the choice is kept across the list's pages
      const pickRow = (no, type = '') => inRow(no, `const p = s.querySelector('input.k-pick'); if (p.disabled) return null; if (!p.checked) p.click(); return p.checked;`, type);
      await waitForCondition(() => pickRow('2023/106'), 10000, 150, 'a case chosen on the first page');
      await listPage('next');
      await waitForCondition(() => pickRow('2025/77'), 10000, 150, 'a case chosen on the second page');
      await listPage('previous');
      await waitForCondition(() => inRow('2023/106', `return s.querySelector('input.k-pick').checked;`), 10000, 150, 'still chosen');
      const bar = await waitForCondition(() => inSlot('listBar', `const t = s.textContent; return t.includes('2 dava seçildi') ? t : null;`), 10000, 150, 'the bar counts both');
      assert.match(bar, /Seçilenleri indir \(2\)/);

      // g) “Not ekle…” of a row: the Notlar page, its editor bound to that case (nothing in the address)
      await inRow('2023/108', `[...s.querySelectorAll('button')].find((b) => b.textContent.startsWith('Kâtip')).click(); [...s.querySelectorAll('button')].find((b) => b.textContent === 'Not ekle…').click(); return true;`);
      const notesPage = await extPage('src/notes/notes.html');
      const H108 = await hashOf(titleOf('2023/108', C2));
      const noteEditor = await waitForCondition(() => cdp.evalInSession(notesPage.s, `(() => { const d = document.querySelector('dialog.note-dialog[open]'); const sel = d && d.querySelector('.note-case-select'); return sel ? { value: sel.value, text: sel.selectedOptions[0].textContent, url: location.href } : null; })()`).catch(() => null), 15000, 200, 'the note editor of the row’s case');
      assert.equal(noteEditor.value, H108, JSON.stringify(noteEditor));
      assert.equal(noteEditor.text, titleOf('2023/108', C2));
      assert.ok(!noteEditor.url.includes('2023') && !noteEditor.url.includes(H108), 'nothing of the case in the address');
      await cdp.send('Target.closeTarget', { targetId: notesPage.id }).catch(() => {});

      // g2) “Seçerek indir…” of a row, its page left open: another row's case replaces the list shown,
      //     the same case again keeps the documents chosen
      const selectOf = async (no) => {
        await inKx(`document.getElementById('dosya_goruntule_modal').classList.contains('in') && document.getElementById('mainModalCloseBtn').click(); true`);
        await waitForCondition(() => inRow(no, `const all = [...s.querySelectorAll('button')]; const b = all.find((x) => x.textContent === 'Seçerek indir…'); if (!b || b.disabled) return false; all.find((x) => x.textContent.startsWith('Kâtip')).click(); b.click(); return true;`), 15000, 300, `“Seçerek indir…” of ${no}`);
      };
      const listShown = (s, no) => waitForCondition(() => cdp.evalInSession(s, `document.getElementById('caseNo').textContent === '${no}' && !document.getElementById('pickerBlock').hidden`).catch(() => false), 40000, 200, `the documents of ${no}`);
      await selectOf('2023/108');
      const selectPage = await extPage('src/select/select.html');
      await listShown(selectPage.s, '2023/108');
      await selectOf('2023/106');
      await listShown(selectPage.s, '2023/106');
      const chosenOn = () => cdp.evalInSession(selectPage.s, `document.querySelectorAll('.doc input:checked').length`);
      await cdp.evalInSession(selectPage.s, `document.getElementById('selectShown').click(), true`);
      const chosenBefore = await chosenOn();
      assert.ok(chosenBefore > 0);
      await selectOf('2023/106');
      await sleep(2500);
      await listShown(selectPage.s, '2023/106');
      assert.equal(await chosenOn(), chosenBefore, 'the choice of the same case stays');
      await cdp.send('Target.closeTarget', { targetId: selectPage.id }).catch(() => {});
      await inKx(`document.getElementById('mainModalCloseBtn').click(); true`);

      // h) “Seçilenleri indir”: the chosen cases go into the queue and are downloaded
      await pressIn('listBar', 'Seçilenleri indir');
      await goOn();
      const kxQueue = () => cdp.evalInSession(swSession, `chrome.storage.session.get('katip_dava_kuyrugu').then((s) => s.katip_dava_kuyrugu || null)`);
      // Told on the bar, which the page may replace at once by loading the first case: the queue of the
      // two is the proof then. Whatever the bar says is told when neither comes.
      await waitForCondition(async () => {
        const told = await inSlot('listBar', `return s.textContent.includes('2 dava indirme sırasına alındı') || null;`).catch(() => null);
        const q = await kxQueue();
        return told || (q && Array.isArray(q.cases) && q.cases.length === 2 ? 'queued' : null);
      }, 20000, 150, 'the chosen cases queued (told on the bar)')
        .catch(async (err) => { throw new Error(`${err.message}\nbar: ${await inSlot('listBar', 'return s.textContent;').catch((e) => String(e))}`); });
      const qDone = await waitForCondition(async () => { const q = await kxQueue(); return q && q.state === 'done' ? q : null; }, 180000, 300, 'the queue of the chosen cases')
        .catch(async (err) => { const st = await tabState(); throw new Error(`${err.message}\n${JSON.stringify({ queue: await kxQueue(), status: st && st.runStatus, logs: st && st.recentLogs.slice(0, 12).map((l) => l.text) }, null, 1)}`); });
      assert.equal(qDone.cases.length, 2, JSON.stringify(qDone.cases));
      assert.ok(qDone.cases.every((c) => c.status === 'done'), JSON.stringify(qDone.cases));
      // …and the watched case gets its name from the downloaded case (asked again at most every 20 s)
      const named = await waitForCondition(async () => {
        await sendW({ type: 'GET_WATCH' });
        const c = await watched77();
        return c && c.title ? c : null;
      }, 45000, 1500, 'the name of the watched case');
      assert.equal(named.title, T77);
      await sendW({ type: 'WATCH_ACTION', action: { type: 'remove', h: H77 } });
      await cdp.send('Target.closeTarget', { targetId: kxHelpId }).catch(() => {});

      // i) The Evrak tab of a tree of one page: the marks (Yeni, İndirildi), the choice of the new
      // ones and their download; Kâtip's additions leave the tab while Kâtip works in it
      await inKx(`window.__mockGrow('2023/106'), true`);
      await queryHukuk();
      await waitForCondition(() => inSlot('listBar', `return s.textContent.includes('Satırlardaki kutularla dava seçilebilir.') || null;`), 10000, 150, 'a new query: the earlier choice is gone');
      await openRow('2023/106');
      const evrakMarks = () => inKx(`[...document.querySelectorAll('katip-ek[data-katip-ek="evrakDoc"]')].map((h) => ({ label: (h.previousElementSibling || {}).textContent || '', shown: !h.shadowRoot.querySelector('.k-wrap').hidden, marks: [...h.shadowRoot.querySelectorAll('.k-badge')].map((b) => b.textContent) })).filter((x) => x.shown)`);
      let marks = await waitForCondition(async () => { const m = await evrakMarks(); return m && m.length === 3 && m.some((x) => x.marks.length) ? m : null; }, 20000, 200, 'the marks of the documents')
        .catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await evrakMarks())}`); });
      assert.equal((await slots()).evrakDoc, 6, 'every document row of the tree (those of “Son 20 Evrak” without marks)');
      assert.deepEqual(marks.map((m) => [m.label, m.marks.filter((x) => x === 'Yeni' || x === 'İndirildi')]), [
        ['Ara Karar 01/02/2024', ['İndirildi']], ['Ara Karar 02/02/2024', ['İndirildi']], ['Ara Karar 03/02/2024', ['Yeni']]
      ], JSON.stringify(marks));
      await pressIn('evrakBar', 'Yenileri seç');
      await waitForCondition(() => inSlot('evrakBar', `return s.textContent.includes('1 evrak seçildi (1 ana evrak, 0 ek)') || null;`), 5000, 150, 'the new one chosen');
      await pressIn('evrakBar', 'Seçilenleri indir (1)');
      await goOn();
      let gone = false;
      await waitForCondition(async () => {
        if (!(await slots()).evrakBar) gone = true;
        const st = await tabState();
        return gone && st && st.runStatus === 'COMPLETED' ? st : null;
      }, 60000, 100, 'the download of the chosen document');
      assert.ok(gone, 'the Evrak tab’s additions leave while Kâtip works in it');
      marks = await waitForCondition(async () => { const m = await evrakMarks(); return m && m.length === 3 && m.every((x) => x.marks.includes('İndirildi')) ? m : null; }, 20000, 200, 'back after the work, every document downloaded')
        .catch(async (err) => { throw new Error(`${err.message}: ${JSON.stringify(await evrakMarks())}`); });

      // j) Kâtip's Notlar tab: its pane opens under the tab bar with Kâtip's page for this case; a
      // document's “Not ekle” writes in it; one of the portal's tabs closes it
      assert.equal(await inSlot('caseTabs', `return [...s.querySelectorAll('.k-tab')].map((t) => t.textContent.trim()).join(',');`), 'Notlar,Hatırlatıcılar');
      await inSlot('caseTabs', `s.querySelector('.k-tab[data-k="notlar"]').click(); return true;`);
      const pane = await waitForCondition(() => inSlot('casePane', `const p = s.querySelector('.k-pane'); return p.hidden ? null : { src: s.querySelector('iframe').getAttribute('src'), title: s.querySelector('.k-title').textContent };`), 5000, 150, 'the Notlar pane');
      assert.equal(pane.title, 'Kâtip: notlar');
      assert.ok(pane.src.endsWith('/src/case-tab/case-tab.html?k=notlar') && !pane.src.includes('2023'), pane.src);
      const frameT = await waitForCondition(async () => (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'iframe' && t.url.includes('case-tab.html?k=notlar')), 10000, 200, 'the frame of the Notlar tab');
      const frame = (await cdp.send('Target.attachToTarget', { targetId: frameT.targetId, flatten: true })).sessionId;
      await waitForCondition(() => cdp.evalInSession(frame, `document.getElementById('waitBox').hidden && document.getElementById('addBtn').disabled === false`).catch(() => false), 15000, 200, 'the frame found the case');
      const firstDoc = await inKx(`[...document.querySelectorAll('katip-ek[data-katip-ek="evrakDoc"]')].findIndex((h) => !h.shadowRoot.querySelector('.k-wrap').hidden)`);
      await pressIn('evrakDoc', 'Not ekle', firstDoc);
      const docNote = await waitForCondition(() => cdp.evalInSession(frame, `(() => { const d = document.querySelector('dialog.note-dialog[open]'); return d ? d.textContent : null; })()`).catch(() => null), 15000, 200, 'the note of the document in the frame');
      assert.ok(docNote.includes('01.02.2024 · Ara Karar · birim evrak no 701'), docNote);
      await cdp.evalInSession(frame, `[...document.querySelectorAll('dialog.note-dialog[open] button')].find((b) => b.textContent === 'Vazgeç').click(), true`);
      await inKx(`document.getElementById('linkInfoTab').click(); true`);
      await waitForCondition(() => inSlot('casePane', `return s.querySelector('.k-pane').hidden;`), 5000, 150, 'a tab of the portal closes Kâtip’s pane');
      assert.equal(await inSlot('caseTabs', `return [...s.querySelectorAll('.k-tab')].some((t) => t.getAttribute('aria-selected') === 'true');`), false);
      await closeCase();

      // k) A tree of two pages: no marks before the whole list was read; “Evrak listesini oku” reads it
      await listPage('next');
      await openRow('2024/999');
      const before2 = await waitForCondition(() => inSlot('evrakBar', `const r = [...s.querySelectorAll('button')].find((b) => b.textContent === 'Evrak listesini oku'); return r && !r.hidden ? s.textContent : null;`), 15000, 200, 'the bar of a tree of two pages');
      assert.match(before2, /Evrak listesi birden çok sayfada/);
      assert.deepEqual(await evrakMarks(), [], 'no marks before the list was read');
      // Watched in the page: the reading of a short tree is over before goOn returns
      await inKx(`window.__barGone = false; new MutationObserver((_, o) => { if (!document.querySelector('katip-ek[data-katip-ek="evrakBar"]')) { window.__barGone = true; o.disconnect(); } }).observe(document.documentElement, { childList: true, subtree: true }); true`);
      await pressIn('evrakBar', 'Evrak listesini oku');
      await goOn();
      const readTold = await waitForCondition(async () => {
        return (await inKx('window.__barGone')) ? inSlot('evrakBar', `return s.textContent.includes('Evrak listesi okundu.') ? s.textContent : null;`) : null;
      }, 60000, 100, 'the list read');
      assert.ok(readTold);
      assert.ok((await evrakMarks()).length > 0, 'marks after the reading');
      assert.equal(await inSlot('evrakBar', `return [...s.querySelectorAll('button')].find((b) => b.textContent === 'Evrak listesini oku').hidden;`), true);
      await closeCase();

      // l) Duruşma Sorgulama: nothing in an empty result; every hearing gets its calendar file and reminder
      await inKx(`(() => { if (document.getElementById('sub_15360').style.display === 'none') document.getElementById('a_15360').click(); document.getElementById('a_12577').click(); return true; })()`);
      await sleep(1200);
      await waitForCondition(() => inKx(`Boolean(document.getElementById('hearingHost') && document.querySelector('.dataTables_empty'))`), 15000, 150, 'Duruşma Sorgulama');
      s = await slotsWhen((x) => x.hearingBar === 1 && x.menuBox === 1, 'the bar of Duruşma Sorgulama');
      assert.ok(!s.hearingRow, `nothing in the empty result: ${JSON.stringify(s)}`);
      const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
      const tr = (d) => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
      const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      await inKx(`document.getElementById('baslangicTarihi').value = '${tr(day(0))}'; document.getElementById('bitisTarihi').value = '${tr(day(29))}'; document.getElementById('btnQueryDoc').click(); true`);
      await slotsWhen((x) => x.hearingRow === 2, 'a row item for each hearing');
      const ourHearing = await inKx(`[...document.querySelectorAll('#dosya_listesi_result tr')].findIndex((r) => r.children[1].textContent === '2024/999')`);
      await pressIn('hearingRow', 'Takvime ekle', ourHearing);
      const hp1 = await extPage('src/hearings/hearings.html');
      const icsText = await waitForCondition(() => cdp.evalInSession(hp1.s, `document.getElementById('portalHearing').hidden ? null : document.getElementById('portalHearingText').textContent`).catch(() => null), 15000, 200, 'the calendar file on the Duruşmalar page');
      assert.match(icsText, /^Portaldaki duruşma/, icsText);
      assert.ok(icsText.includes(`2024/999 - ${C1} - Hukuk Dava Dosyası`), icsText);
      assert.match(icsText, /takvim dosyası olarak .*kaydedildi: .*\.ics\.$|Chrome’un izin sorusu için düğmeye basılmalıdır\.$/, icsText);
      await pressIn('hearingRow', 'Hatırlatıcı oluştur', ourHearing);
      const remPage = await extPage('src/reminders/reminders.html');
      const remEditor = await waitForCondition(() => cdp.evalInSession(remPage.s, `(() => { const d = document.querySelector('dialog.rem-dialog[open]'); return d ? { title: d.querySelector('.rem-title-input').value, start: d.querySelector('.rem-start').value, time: d.querySelector('.rem-time-input').value } : null; })()`).catch(() => null), 15000, 200, 'the reminder editor of the hearing');
      assert.deepEqual(remEditor, { title: `Duruşma: 2024/999 - ${C1} - Hukuk Dava Dosyası`, start: iso(day(2)), time: '09:00' }, 'one day before, at 09:00');
      for (const id of [hp1.id, remPage.id]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});

      // m) The home page and the hiding pages: their strips; the list of Dosya Gizleme gets nothing
      await inKx(`location.href = location.pathname + '?portal=1&real=1&multi=1&allStatus=1&kx=1', true`);
      await sleep(1200);
      s = await slotsWhen((x) => x.homeStrip === 1 && x.menuBox === 1, 'the strip of the home page');
      assert.equal(await inKx(`document.querySelector('.page-content').firstElementChild.getAttribute('data-katip-ek')`), 'homeStrip', 'above the content');
      await inKx(`(() => { document.getElementById('a_30209').click(); document.getElementById('a_15104').click(); return true; })()`);
      await sleep(1200);
      await waitForCondition(() => inKx(`Boolean(document.getElementById('mockHideGeneral'))`), 15000, 150, 'Dosya Gizleme');
      await slotsWhen((x) => x.hideBar === 1 && x.menuBox === 1, 'the strip of Dosya Gizleme');
      await inKx(`(() => { const s = document.getElementById('yargiTuru'); s.value = '1'; document.getElementById('mockHideGeneral').click(); return true; })()`);
      await waitForCondition(() => inKx(`document.querySelectorAll('#dosya_listesi_result button.btn-danger').length > 0`), 10000, 150, 'the list of Dosya Gizleme');
      await sleep(800);
      s = await slots();
      assert.deepEqual(Object.keys(s).sort(), ['hideBar', 'menuBox'], `nothing next to “Dosyayı Gizle”: ${JSON.stringify(s)}`);
      await inKx(`(() => { document.getElementById('a_21250').click(); return true; })()`);
      await sleep(1200);
      await waitForCondition(() => inKx(`Boolean(document.getElementById('btnView'))`), 15000, 150, 'Dosya Gizliliği Kaldırma');
      await slotsWhen((x) => x.hiddenBar === 1 && x.menuBox === 1 && !x.hideBar, 'the strip of Dosya Gizliliği Kaldırma');

      // n) “Hiçbiri” again: every addition goes at once
      await setAdditions('none');
      await slotsWhen((x) => Object.keys(x).length === 0, 'every addition taken away');
      // Only this tab: those the earlier scenarios left open have the mock's plain pages, without the
      // portal's frame, and rightly tell the places they lack once the additions are turned on
      const toldMissingItems = await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => l.tab === ${kxTab} && l.text.startsWith('Kâtip öğesi gösterilmedi')).map((l) => l.text))`);
      assert.deepEqual(toldMissingItems, [], 'every place found on pages built as the portal’s');
      await cdp.send('Target.closeTarget', { targetId: kxTarget.targetId }).catch(() => {});
      console.log('   ok: Kâtip’s additions only where chosen and each once; list, Evrak tab, Notlar tab, hearings, home and hiding pages work through Kâtip’s own pages; a watched case of an earlier build gets its name.');
    }

    // =========================================================================
    // SCENARIO 32: the activity log, the Kâtip password, the diagnostics file and resetting: the
    // log written all along (scenario 0 turned it on); no reading before a password; read on its page;
    // the password forgotten and an old segment moved back; a backup with the Kâtip password carries
    // the log; the diagnostics file holds no case; reset with the log kept, then everything gone and
    // the agreement asked again with both questions unanswered.
    // =========================================================================
    {
      console.log('34. Testing Scenario 32: activity log, Kâtip password, diagnostics, reset...');
      const { targetId: advId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/settings/settings.html#gelismis` });
      const adv = (await cdp.send('Target.attachToTarget', { targetId: advId, flatten: true })).sessionId;
      await waitForCondition(() => cdp.evalInSession(adv, `document.getElementById('logFacts') && document.getElementById('logFacts').children.length > 0`).catch(() => false), 15000, 150, 'Gelişmiş');
      const send = (m) => cdp.evalInSession(adv, `chrome.runtime.sendMessage(${JSON.stringify(m)})`);
      let info = await send({ type: 'ACTIVITY_INFO' });
      assert.equal(info.on, true);
      const z = info.chains.find((c) => c.current).z;
      assert.ok(info.chains.find((c) => c.current).count > 20, 'the scenarios before were written');
      // The Kâtip password was set in Scenario 30 (the automatic backup needs it): the log can be read
      assert.equal((await cdp.evalInSession(adv, `document.getElementById('logReadBtn').disabled`)), false, 'readable once a password is set');
      // The log holds the downloads of the scenarios before, by case and counts, and no document name
      const records = await send({ type: 'ACTIVITY_RECORDS', z, from: 0, limit: 5000 });
      assert.ok(!JSON.stringify(records.records).includes('Hukuk Dava'), 'nothing readable in the stored records');
      assert.equal((await send({ type: 'PASSWORD_SET', password: 'senaryo-parola-2', again: 'senaryo-parola-2' })).ok, false, 'set already: a new one only by changing it');
      const { targetId: rdId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/src/activity/activity.html` });
      const rd = (await cdp.send('Target.attachToTarget', { targetId: rdId, flatten: true })).sessionId;
      await waitForCondition(() => cdp.evalInSession(rd, `Boolean(document.getElementById('arPassword'))`).catch(() => false), 10000, 150, 'reading page');
      await cdp.evalInSession(rd, `document.getElementById('arPassword').value = 'senaryo-parola-1'; document.querySelector('.ar-unlock button').click(); true`);
      await waitForCondition(() => cdp.evalInSession(rd, `document.querySelectorAll('.ar-table tbody tr').length > 0`).catch(() => false), 30000, 200, 'lines opened');
      const lines = await cdp.evalInSession(rd, `(() => { window.__all = true; return Array.from(document.querySelectorAll('.ar-table tbody tr')).map((tr) => tr.innerText); })()`);
      assert.ok(lines.some((l) => /Dava indirmesi bitti/.test(l)), 'a download with its counts');
      assert.ok(lines.some((l) => /Örnek|Mahkemesi/.test(l)), 'the case by its title');
      assert.ok(!lines.some((l) => /senaryo-parola/.test(l)), 'no password');
      assert.equal(await cdp.evalInSession(rd, `document.querySelector('.ar-check').dataset.tone`), 'ok', 'the chain holds');
      // The offline reader, as written into the chosen folder and opened from the disk: the folder's own
      // files are found, the password is asked only then; without the keyring it says what is missing
      {
        const Z_KEPT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const Z_KEYLESS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        const foreignKeyring = { bicim: 'TSNKATIP-ETKINLIK', v: 1, zincirler: [{ v: 1, z: Z_KEPT, kesimler: { 1: { sarmalar: [{ kdf: 'PBKDF2-SHA-256', it: 600000, salt: 'c2FsdA==', iv: 'aXY=', w: 'dw==', at: '2026-01-01T00:00:00.000Z' }], pk: 'cGs=', at: '2026-01-01T00:00:00.000Z', neden: 'ilk', cihaz: { c: 1 } } } }] };
        const written = await cdp.evalInSession(adv, `(async () => {
          const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('EtkinlikKlasoru', { create: true });
          // The folder already holds the keyring of a chain written before (the extension put in again, another profile)
          const w = await (await dir.getFileHandle('katip-etkinlik-anahtarlik.json', { create: true })).createWritable();
          await w.write(${JSON.stringify(JSON.stringify(foreignKeyring))});
          await w.close();
          await UyapDownloader.folderStore.saveFolderRecord(UyapDownloader.folderStore.FOLDER_KEYS.ACTIVITY, { handle: dir });
          const r = await chrome.runtime.sendMessage({ type: 'ACTIVITY_FOLDER', on: true, chosen: true });
          const out = {};
          for await (const [name, h] of dir.entries()) out[name] = await (await h.getFile()).text();
          await chrome.runtime.sendMessage({ type: 'ACTIVITY_FOLDER', on: false });
          return { r: r.written, out };
        })()`);
        assert.equal(written.r && written.r.ok, true, JSON.stringify(written.r));
        const logDir = path.join(tempRoot, 'etkinlik');
        fs.mkdirSync(logDir);
        for (const [name, text] of Object.entries(written.out)) fs.writeFileSync(path.join(logDir, name), text);
        const month = Object.keys(written.out).find((n) => n.endsWith('.tsnlog'));
        assert.ok(month && written.out['katip-etkinlik-anahtarlik.json'], Object.keys(written.out).join(', '));
        // The keyring that was there is kept beside this profile's own (2.0.1; it was written over)
        const ringsNow = JSON.parse(written.out['katip-etkinlik-anahtarlik.json']).zincirler;
        assert.equal(ringsNow.length, 2, JSON.stringify(ringsNow.map((k) => k.z)));
        // (written in the order of the chains' names: this profile's own may come before or after)
        assert.deepEqual(ringsNow.find((k) => k.z === Z_KEPT), { v: 1, z: Z_KEPT, kesimler: { 1: { sarmalar: foreignKeyring.zincirler[0].kesimler[1].sarmalar, pk: 'cGs=', at: '2026-01-01T00:00:00.000Z', neden: 'ilk' } } }, 'kept, without what must not leave a profile');
        const ownRing = ringsNow.find((k) => k.z !== Z_KEPT);
        assert.ok(ownRing && ownRing.kesimler[1].sarmalar.length === 1, 'this profile’s own chain with its password wrap');
        assert.deepEqual(ringsNow.map((k) => k.z), ringsNow.map((k) => k.z).sort(), 'in the order of their names');
        // Records of a chain whose key is nowhere in the folder (a first record, with its true hash)
        const lone = { r: 'kesim', z: Z_KEYLESS, n: 0, ks: 1, alg: 'ML-KEM-768', pk: 'cGs=', neden: 'ilk', at: '2026-01-02T03:04:05.000Z', p: '0'.repeat(64) };
        lone.h = crypto.createHash('sha256').update(JSON.stringify(lone), 'utf8').digest('hex');
        written.out['katip-etkinlik-2026-01.tsnlog'] = `${JSON.stringify(lone)}\n`;
        fs.writeFileSync(path.join(logDir, 'katip-etkinlik-2026-01.tsnlog'), written.out['katip-etkinlik-2026-01.tsnlog']);
        const { targetId: offId } = await cdp.send('Target.createTarget', { url: `file:///${path.join(logDir, 'katip-etkinlik-okuyucu.html').replace(/\\/g, '/')}` });
        const off = (await cdp.send('Target.attachToTarget', { targetId: offId, flatten: true })).sessionId;
        await waitForCondition(() => cdp.evalInSession(off, `typeof window.showDirectoryPicker === 'function' && Boolean(document.getElementById('pickDirBtn'))`).catch(() => false), 10000, 150, 'offline reader');
        const pick = async (names) => {
          const { root: docRoot } = await cdp.send('DOM.getDocument', {}, off);
          const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: docRoot.nodeId, selector: '#pickFiles' }, off);
          await cdp.send('DOM.setFileInputFiles', { nodeId, files: names.map((n) => path.join(logDir, n)) }, off);
        };
        const told = (re) => waitForCondition(() => cdp.evalInSession(off, `${re}.test(document.getElementById('loaded').textContent)`), 10000, 100, `reader: ${re}`);
        await pick([month]);
        await told(/anahtarlık dosyası .* bulunamadı/);
        assert.equal(await cdp.evalInSession(off, `document.getElementById('stepRead').hidden`), true, 'no password asked for what cannot be opened');
        // The folder's window is Chrome's own: its answer is given here, with other files and a folder in it
        await cdp.evalInSession(off, `(() => {
          const file = (name, text) => ({ kind: 'file', name, getFile: async () => new File([text], name) });
          const list = [file('baska.txt', 'x'), { kind: 'directory', name: 'alt' }, ${JSON.stringify(['katip-etkinlik-2026-01.tsnlog', month, 'katip-etkinlik-anahtarlik.json'].map((n) => [n, written.out[n]]))}.map(([n, t]) => file(n, t))].flat();
          window.showDirectoryPicker = async () => ({ values: async function* () { yield* list; } });
          document.getElementById('pickDirBtn').click();
          return true;
        })()`);
        // Not the words of the step before (they begin alike and end with the missing key ring)
        await told(/^2 kayıt dosyası okundu \([^;]*\)\.$/);
        assert.equal(await cdp.evalInSession(off, `document.activeElement.id`), 'arPassword', 'the password is next');
        const openWith = (pw) => cdp.evalInSession(off, `document.getElementById('arPassword').value = '${pw}'; document.querySelector('.ar-unlock button').click(); true`);
        await openWith('yanlis-parola-1');
        await waitForCondition(() => cdp.evalInSession(off, `/hiçbir kesimi açmadı/.test(document.querySelector('.ar-status').textContent)`), 30000, 200, 'wrong password told');
        await openWith('senaryo-parola-1');
        await waitForCondition(() => cdp.evalInSession(off, `document.querySelectorAll('.ar-table tbody tr').length > 0`), 30000, 200, 'the offline reader opened the lines');
        assert.equal(await cdp.evalInSession(off, `document.querySelector('.ar-check').dataset.tone`), 'ok');
        // The chain whose key is not in the folder: told as it is — no password opens it, none is asked for
        assert.equal(await cdp.evalInSession(off, `document.querySelector('.ar-locked')`), null, 'nothing locked in the chain written now');
        await cdp.evalInSession(off, `(() => { const s = document.getElementById('arChain'); s.value = '${Z_KEYLESS}'; s.dispatchEvent(new Event('change')); return true; })()`);
        const keyless = await waitForCondition(() => cdp.evalInSession(off, `(() => { const b = document.querySelector('.ar-locked'); return b ? { text: b.textContent, olds: b.querySelectorAll('input').length, buttons: b.querySelectorAll('button').length, listed: b.querySelectorAll('.ar-keyless-list li').length, rows: document.querySelectorAll('.ar-table tbody tr').length, tone: document.querySelector('.ar-check').dataset.tone } : null; })()`), 10000, 100, 'the chain without a key');
        assert.match(keyless.text, /Bu kesimlerin okuma anahtarı burada yok; hiçbir parola açmaz\. Anahtar, kesim Kâtip parolası belirlenmeden açıldıysa klasöre hiç yazılmaz;.*Ayarlar › Gelişmiş › Kaydı oku… ile açılır/);
        assert.deepEqual([keyless.olds, keyless.buttons, keyless.listed, keyless.rows, keyless.tone], [0, 0, 1, 0, 'ok'], JSON.stringify(keyless));
        assert.doesNotMatch(keyless.text, /eski parolalar/);
        await cdp.send('Target.closeTarget', { targetId: offId }).catch(() => {});
      }
      // The folders taken together: kept inside the download location, and their permissions given again at once
      {
        const openPage = async (file, script = '') => {
          const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
          const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
          await cdp.send('Page.enable', {}, sessionId);
          if (script) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: script }, sessionId);
          await cdp.send('Page.navigate', { url: `chrome-extension://${extId}/${file}` }, sessionId);
          return { ev: (x) => cdp.evalInSession(sessionId, x), close: () => cdp.send('Target.closeTarget', { targetId }).catch(() => {}) };
        };
        const until = (p, x, label) => waitForCondition(() => p.ev(x).catch(() => false), 15000, 150, label);
        await cdp.evalInSession(adv, `(async () => { const s = UyapDownloader.folderStore; await s.clearFolderRecord('root'); await s.clearFolderRecord('etkinlik-kaydi'); return true; })()`);
        // Without a chosen download location nothing can be kept inside it, and the page tells why
        const bk = await openPage('src/backup/backup.html#otomatik');
        await until(bk, `document.getElementById('keepBtn').disabled && !document.getElementById('keepNote').hidden`, 'keeping inside needs a chosen folder');
        await cdp.evalInSession(adv, `navigator.storage.getDirectory().then((o) => o.getDirectoryHandle('KlasorIzni', { create: true })).then((handle) => UyapDownloader.folderStore.saveFolderRecord('root', { handle })).then(() => true)`);
        await bk.ev(`location.reload(), true`);
        await until(bk, `!document.getElementById('keepBtn').disabled && document.getElementById('keepNote').hidden`, 'keeping inside offered');
        await bk.ev(`document.getElementById('keepBtn').click(), true`);
        await until(bk, `document.getElementById('folderName').textContent === 'KlasorIzni › _katip › yedek'`, 'the backup kept inside');
        await bk.close();
        // The activity log: written from its start, and not once more when the button is pressed again
        const logLines = () => cdp.evalInSession(adv, `(async () => {
          let d = await navigator.storage.getDirectory();
          for (const n of ['KlasorIzni', '_katip', 'etkinlik-kaydi']) d = await d.getDirectoryHandle(n);
          const lines = [];
          for await (const [name, h] of d.entries()) if (name.endsWith('.tsnlog')) lines.push(...(await (await h.getFile()).text()).split('\\n').filter(Boolean).map((l) => { const r = JSON.parse(l); return r.z + ':' + r.n; }));
          return { count: lines.length, unique: new Set(lines).size, first: lines.some((l) => l.endsWith(':0')) };
        })()`).catch(() => null);
        await until({ ev: (x) => cdp.evalInSession(adv, x) }, `(document.dispatchEvent(new Event('visibilitychange')), !document.getElementById('logFolderKeep').disabled)`, 'keeping the log inside offered');
        const press = async (n) => {
          await cdp.evalInSession(adv, `document.getElementById('logFolderKeep').click(), true`);
          await sleep(1500);
          await waitForCondition(() => cdp.evalInSession(adv, `/KlasorIzni › _katip › etkinlik-kaydi.*Kayıt klasöre yazılıyor/.test(document.getElementById('logFolderState').textContent)`), 15000, 200, `the log kept inside (${n})`);
          const l = await logLines();
          assert.ok(l && l.count > 20 && l.first, JSON.stringify(l));
          assert.equal(l.count, l.unique, `each record once (${n}): ${JSON.stringify(l)}`);
        };
        await press(1);
        await press(2);
        // Deleted in the file manager, then asked for again: the copy is written from its start
        await cdp.evalInSession(adv, `navigator.storage.getDirectory().then((o) => o.getDirectoryHandle('KlasorIzni')).then((d) => d.removeEntry('_katip', { recursive: true })).then(() => true)`);
        await press(3);
        assert.equal(await cdp.evalInSession(adv, `(async () => { let d = await navigator.storage.getDirectory(); for (const n of ['KlasorIzni', '_katip', 'etkinlik-kaydi']) d = await d.getDirectoryHandle(n); return d.getFileHandle('katip-etkinlik-bicimi.txt').then(() => true, () => false); })()`), true, 'with the text of the format');
        // Chrome was closed: every permission is gone; one answer gives them all
        const gone = `window.__ok = false; window.__asked = 0;
          FileSystemHandle.prototype.queryPermission = async () => (window.__ok ? 'granted' : 'prompt');
          FileSystemHandle.prototype.requestPermission = async () => { window.__asked += 1; window.__ok = true; return 'granted'; };`;
        const fp = await openPage('src/folder/folder.html?renew=1', gone);
        await until(fp, `!document.getElementById('renewBtn').hidden`, 'renewing offered');
        const rows = () => fp.ev(`[...document.querySelectorAll('#placeList li')].slice(0, 4).map((li) => li.querySelector('.place-name').textContent + '|' + li.querySelector('.place-folder').firstChild.textContent + '|' + li.querySelector('.badge').textContent)`);
        // The backup is off: its folder is remembered, not written to
        assert.deepEqual(await rows(), ['İndirme yeri|KlasorIzni|İzin yenilenmeli', 'Otomatik yedek|KlasorIzni › _katip › yedek|Kullanılmıyor', 'Etkinlik kaydı|KlasorIzni › _katip › etkinlik-kaydi|İzin yenilenmeli', 'Hatırlatıcı kaydı|—|Seçilmedi']);
        assert.match(await fp.ev(`document.getElementById('permissionText').textContent`), /\(İndirme yeri, Etkinlik kaydı\)\. İzin yenilenmeden indirme başlatılmaz/);
        assert.equal(await fp.ev(`document.activeElement.id`), 'renewBtn');
        await fp.ev(`document.getElementById('renewBtn').click(), true`);
        await until(fp, `document.getElementById('renewBtn').hidden && /^Klasör izinleri yenilendi\\. İndirme/.test(document.getElementById('statusText').textContent)`, 'renewed');
        assert.equal(await fp.ev(`window.__asked`), 1, 'one question');
        assert.deepEqual((await rows()).map((r) => r.split('|')[2]), ['İzin var', 'Kullanılmıyor', 'İzin var', 'Seçilmedi']);
        await fp.close();
        // The popup: one line for all of them
        const pp = await openPage('src/popup/popup.html', gone);
        await until(pp, `!document.getElementById('foldersNotice').hidden`, 'the popup tells it');
        assert.equal(await pp.ev(`document.getElementById('foldersNoticeText').textContent`), 'Klasöre yazma izni yenilenmeli: İndirme yeri, Etkinlik kaydı.');
        assert.equal(await pp.ev(`document.getElementById('activityNotice').hidden && document.getElementById('backupNotice').hidden`), true, 'not told twice');
        await pp.ev(`document.getElementById('foldersNoticeBtn').click(), true`);
        await until(pp, `document.getElementById('foldersNotice').hidden`, 'the line goes');
        assert.equal(await pp.ev(`window.__asked`), 1);
        await pp.close();
        // The reminders' separate log
        const rm = await openPage('src/reminders/reminders.html#ayarlar');
        await until(rm, `!document.getElementById('fileKeepBtn').disabled && document.getElementById('fileState').textContent.length > 0`, 'reminders page');
        await rm.ev(`document.getElementById('fileKeepBtn').click(), true`);
        await until(rm, `/“KlasorIzni › _katip › hatirlatici-kaydi” klasöründeki/.test(document.getElementById('fileState').textContent)`, 'the reminders’ log kept inside');
        await rm.close();
        await send({ type: 'ACTIVITY_FOLDER', on: false });
        await cdp.evalInSession(adv, `(async () => { const s = UyapDownloader.folderStore; for (const k of ['root', 'yedek', 'etkinlik-kaydi', 'hatirlatici-kaydi']) await s.clearFolderRecord(k); await (await navigator.storage.getDirectory()).removeEntry('KlasorIzni', { recursive: true }); return true; })()`);
        console.log('   ok: Folders kept inside the download location; every permission given again with one question.');
      }
      // Forgotten: a new segment; the old one opened with the old password and moved back with one confirmation
      const forgot = await send({ type: 'PASSWORD_FORGOT', password: 'senaryo-parola-2', again: 'senaryo-parola-2' });
      assert.equal(forgot.segment.ks, 2);
      await cdp.evalInSession(rd, `location.reload(), true`);
      await sleep(800);
      await waitForCondition(() => cdp.evalInSession(rd, `Boolean(document.getElementById('arPassword'))`).catch(() => false), 10000, 150, 'reading page again');
      await cdp.evalInSession(rd, `document.getElementById('arPassword').value = 'senaryo-parola-2'; document.querySelector('.ar-unlock button').click(); true`);
      await waitForCondition(() => cdp.evalInSession(rd, `document.querySelector('.ar-locked') !== null`).catch(() => false), 30000, 200, 'old segment locked');
      await cdp.evalInSession(rd, `document.querySelector('.ar-old').value = 'senaryo-parola-1'; Array.from(document.querySelectorAll('.ar-locked button')).find((b) => /Eski parolalarla/.test(b.textContent)).click(); true`);
      await waitForCondition(() => cdp.evalInSession(rd, `document.querySelector('.ar-move button') !== null`).catch(() => false), 30000, 200, 'move offered');
      await cdp.evalInSession(rd, `window.confirm = () => true; document.querySelector('.ar-move button').click(); true`);
      await waitForCondition(() => cdp.evalInSession(rd, `/geçirildi/.test(document.querySelector('.ar-status').textContent)`).catch(() => false), 30000, 200, 'moved');
      // A backup with the Kâtip password carries the log; its preview counts it
      const backup = await send({ type: 'BACKUP_CREATE', kind: 'elle', password: 'senaryo-parola-2', useKatip: true });
      assert.equal(backup.ok, true, backup.error);
      const preview = await send({ type: 'BACKUP_PREVIEW', data: backup.data, password: 'senaryo-parola-2' });
      assert.ok(preview.activity.records > 20);
      // The diagnostics file: no case, no title
      const diag = await send({ type: 'DIAGNOSTICS' });
      assert.match(diag.text, /^# Kâtip tanılama dosyası/);
      assert.deepEqual(diag.text.split('\n').filter((l) => /Örnek|Mahkemesi|\d{4}\/\d+/.test(l)), [], 'no case in the diagnostics');
      // Reset, the log kept: the agreement goes, the log and its password stay
      const before = (await send({ type: 'ACTIVITY_INFO' })).chains.find((c) => c.current).count;
      await cdp.evalInSession(swSession, `Promise.all([writeLastReading('son:durusmalar', { x: 1 }), saveKnownDocs('${'c'.repeat(64)}', ['d1']), appendLog([{ ts: Date.now(), text: 'x' }])]).then(() => true)`);
      const personalKeys = () => cdp.evalInSession(swSession, `folderStore.personalKeys('')`);
      { const k = await personalKeys(); for (const p of ['isl:', 'islem-kaydi', 'kar:', 'kar-dizin', 'son:']) assert.ok(k.some((x) => x.startsWith(p)), `${p} is there before the reset: ${k.map((x) => x.slice(0, 12))}`); }
      assert.equal((await send({ type: 'RESET_ALL', confirm: 'yanlış', deleteLog: false })).ok, false, 'only with “sıfırla”');
      // Lines told while it is under way are not left behind
      await cdp.evalInSession(swSession, `(() => { globalThis.__lines = setInterval(() => { appendLog([{ ts: Date.now(), text: 'sıfırlama sürerken', c: '2024/999 - Örnek' }]).catch(() => {}); }, 5); return true; })()`);
      assert.equal((await send({ type: 'RESET_ALL', confirm: 'sıfırla', deleteLog: false })).ok, true);
      await sleep(1500);
      const left = await cdp.evalInSession(swSession, `chrome.storage.local.get(null).then((s) => Object.keys(s))`);
      assert.deepEqual(left, ['katip_etkinlik_v1']);
      assert.ok((await cdp.evalInSession(swSession, `UyapDownloader.folderStore.activityCount('${z}')`)) > before, 'the reset written into the kept log');
      assert.equal(await cdp.evalInSession(swSession, `UyapDownloader.folderStore.personalEntries('not:').then((e) => e.length)`), 0, 'notes gone');
      await cdp.evalInSession(swSession, `(clearInterval(globalThis.__lines), true)`);
      assert.deepEqual(await personalKeys(), [], 'the log of the works, the comparison lists and the last readings gone');
      // The agreement is asked again, both questions unanswered
      const agreementTab = await waitForCondition(async () => (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'page' && t.url.includes('agreement/agreement.html') && t.targetId !== agreementTarget.targetId), 10000, 200, 'agreement opened');
      const ag = (await cdp.send('Target.attachToTarget', { targetId: agreementTab.targetId, flatten: true })).sessionId;
      const asked = await waitForCondition(() => cdp.evalInSession(ag, `(() => { const r = [...document.querySelectorAll('input[name="portalMode"], input[name="logMode"]')]; return r.length === 4 && document.getElementById('acceptBlock').hidden === false ? { checked: r.filter((x) => x.checked).length } : null; })()`).catch(() => null), 10000, 200, 'questions asked again');
      assert.equal(asked.checked, 0);
      // Accepted again, the log answered "on": it goes on in the same chain
      assert.equal(await waitForCondition(() => cdp.evalInSession(ag, READ_TO_END).catch(() => false), 10000, 200, 'read to the end'), true);
      await cdp.evalInSession(ag, `
        const cb = document.getElementById('consentCheckbox'); cb.checked = true; cb.dispatchEvent(new Event('change'));
        for (const sel of ['input[name="portalMode"][value="none"]', 'input[name="logMode"][value="on"]']) { const r = document.querySelector(sel); r.checked = true; r.dispatchEvent(new Event('change')); }
        document.getElementById('acceptBtn').click(); true`);
      await waitForCondition(() => cdp.evalInSession(swSession, `chrome.storage.local.get('katip_sozlesme_onayi').then((s) => Boolean(s.katip_sozlesme_onayi))`), 5000, 150, 'accepted again');
      // Reset with the box ticked: the log goes too
      assert.equal((await send({ type: 'RESET_ALL', confirm: 'sıfırla', deleteLog: true })).ok, true);
      await sleep(1500);
      assert.deepEqual(await cdp.evalInSession(swSession, `chrome.storage.local.get(null).then((s) => Object.keys(s))`), []);
      assert.equal(await cdp.evalInSession(swSession, `UyapDownloader.folderStore.activityCount('${z}')`), 0);
      assert.equal(await cdp.evalInSession(swSession, `UyapDownloader.folderStore.idbGet('katip-parolasi')`), null);
      for (const id of [advId, rdId, agreementTab.targetId]) await cdp.send('Target.closeTarget', { targetId: id }).catch(() => {});
      console.log('   ok: the log written all along and read only with the Kâtip password; segments, backup, diagnostics and reset as expected.');
    }

    // What was left out of the counts as "being written" is gone once Chrome has finished.
    await waitForCondition(async () => !listFilesRecursive(downloadsDir, { generated: true }).some(isBeingWritten), 15000, 300, 'no unfinished download left')
      .catch((err) => { throw new Error(`${err.message}\n${listFilesRecursive(downloadsDir, { generated: true }).filter(isBeingWritten).join('\n')}`); });

    // Every screen of the mock portal holds what it should: only the tab of scenario 5 (open all the
    // while, so its line may come again) told a part as missing.
    const toldMissing = await cdp.evalInSession(swSession, `readLog().then((r) => r.lines.filter((l) => l.tab !== ${badDomTabId} && l.text.startsWith('UYAP sayfası beklenen yapıda değil')).map((l) => l.tab + ': ' + l.text))`);
    assert.deepEqual(toldMissing, []);

    const extErrors = cdp.exceptions
      .map((e) => `${(e.exception && e.exception.description) || e.text} @ ${e.url || ''}:${e.lineNumber}`);
    assert.deepEqual(extErrors, [], `Uncaught errors in the extension scripts:\n${extErrors.join('\n')}`);
    console.log('\nAll end-to-end checks passed.');
  } finally {
    preCheckAuto.running = false;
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
