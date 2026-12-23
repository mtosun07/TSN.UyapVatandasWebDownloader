/**
 * Synthetic load test of the merged PDF: how many pages and how many bytes one merged
 * PDF can hold in Chrome before merging becomes unreliable.
 *
 * The test runs in a Chrome page (same renderer limits as the extension's writer document) with the
 * packaged pdf-lib, and repeats what the merge step does: every document is a separate PDF (its own
 * buffer), loaded and its pages copied into one output document, which is then saved in one piece.
 * Pages are scan-like pictures (JPEG with noise, about the size of a scanned A4 page).
 *
 * Not part of the regular test run. Usage:
 *   node tests/merge-load.mjs [pagesPerStep=500] [maxPages=6000] [kbPerPage=350]
 * Prints, after every step, the pages and bytes merged so far, the time taken and the memory of the
 * Chrome processes, then the time and memory of saving; stops at the first failure.
 */
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHROME_BIN = process.env.CHROME_BIN || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : '/usr/bin/google-chrome');

const PAGES_PER_STEP = Number(process.argv[2]) || 500;
const MAX_PAGES = Number(process.argv[3]) || 6000;
const KB_PER_PAGE = Number(process.argv[4]) || 350;
const PAGES_PER_DOC = 8;

class Cdp {
  constructor(proc) {
    this.out = proc.stdio[3];
    this.pending = new Map();
    this.id = 1;
    let buf = '';
    proc.stdio[4].on('data', (c) => {
      buf += c.toString('utf8');
      let i;
      while ((i = buf.indexOf('\0')) !== -1) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!raw) continue;
        const msg = JSON.parse(raw);
        if (msg.id && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message));
          else p.resolve(msg.result);
        }
      }
    });
  }
  send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = this.id++;
      this.pending.set(id, { resolve, reject });
      this.out.write(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }) + '\0');
    });
  }
  async eval(sessionId, expression, timeoutMs = 30 * 60 * 1000) {
    const run = this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
    const timer = new Promise((_, rej) => setTimeout(() => rej(new Error('zaman aşımı')), timeoutMs));
    const res = await Promise.race([run, timer]);
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception ? res.exceptionDetails.exception.description : res.exceptionDetails.text);
    return res.result.value;
  }
}

/** Resident memory (MB) of Chrome's processes: total and the largest one. */
function chromeMemory(pid) {
  if (process.platform === 'win32') return { total: NaN, largest: NaN };
  try {
    const out = execSync(`ps -o pid=,ppid=,rss= -A`, { encoding: 'utf8' });
    const rows = out.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
    const kids = new Set([pid]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [p, pp] of rows) if (kids.has(pp) && !kids.has(p)) { kids.add(p); grew = true; }
    }
    const mine = rows.filter(([p]) => kids.has(p)).map(([, , rss]) => rss / 1024);
    return { total: Math.round(mine.reduce((a, b) => a + b, 0)), largest: Math.round(Math.max(...mine)) };
  } catch {
    return { total: NaN, largest: NaN };
  }
}

const PAGE = `<!doctype html><meta charset="utf-8"><script src="/vendor/pdf-lib/pdf-lib.min.js"></script><script>
window.load = {
  async init(kb) {
    // A few scan-like pictures (noise + lines of "text"), about kb kilobytes each.
    this.pics = [];
    // Small pages (black-and-white scans are often a few tens of kilobytes): a smaller, cleaner picture.
    const small = kb < 120;
    const w = small ? 827 : 1240, h = small ? 1169 : 1754;
    for (let n = 0; n < 6; n++) {
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d');
      g.fillStyle = '#f4f1ea'; g.fillRect(0, 0, w, h);
      const img = g.getImageData(0, 0, w, h);
      let seed = 1234 + n;
      for (let i = 0; i < img.data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const v = small ? (seed % 97 === 0 ? 120 : 250) : 225 + (seed % 30) - (seed % 7 === 0 ? 120 : 0);
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      }
      g.putImageData(img, 0, 0);
      g.fillStyle = '#222'; g.font = '22px serif';
      for (let y = 120; y < h - 100; y += 34) g.fillText('T.C. ESKİŞEHİR İCRA DAİRESİ — dosya ' + n + ' satır ' + y + ' ' + 'x'.repeat(40), 90, y);
      let q = 0.9, blob;
      for (let t = 0; t < 8; t++) {
        blob = await c.convertToBlob({ type: 'image/jpeg', quality: q });
        if (Math.abs(blob.size / 1024 - kb) < kb * 0.15) break;
        q = Math.max(0.05, Math.min(0.99, q * (blob.size / 1024 > kb ? 0.75 : 1.2)));
      }
      this.pics.push(new Uint8Array(await blob.arrayBuffer()));
    }
    this.out = await PDFLib.PDFDocument.create({ updateMetadata: false });
    this.docs = 0;
    this.inputBytes = 0;
    return this.pics.map((p) => p.length);
  },
  async addDocs(pages, perDoc) {
    const t0 = performance.now();
    for (let done = 0; done < pages; done += perDoc) {
      const d = await PDFLib.PDFDocument.create({ updateMetadata: false });
      for (let i = 0; i < perDoc; i++) {
        const pic = this.pics[(this.docs + i) % this.pics.length];
        const img = await d.embedJpg(pic.slice());
        d.addPage([595.28, 841.89]).drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
      }
      const bytes = await d.save({ useObjectStreams: false });
      const src = await PDFLib.PDFDocument.load(bytes, { updateMetadata: false });
      const copied = await this.out.copyPages(src, src.getPageIndices());
      for (const p of copied) this.out.addPage(p);
      this.inputBytes += bytes.length;
      this.docs += 1;
    }
    return { pages: this.out.getPageCount(), inputMB: Math.round(this.inputBytes / 1048576), ms: Math.round(performance.now() - t0),
      heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null };
  },
  async save() {
    const t0 = performance.now();
    const bytes = await this.out.save({ useObjectStreams: false });
    const ms = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const blobMs = Math.round(performance.now() - t1);
    return { outMB: Math.round(bytes.length / 1048576), ms, blobMs, blobMB: Math.round(blob.size / 1048576) };
  }
};
</script>`;

async function main() {
  const server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGE);
      return;
    }
    const file = path.join(ROOT, decodeURIComponent(req.url));
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/javascript' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'katip_load_'));
  const chrome = spawn(CHROME_BIN, [`--user-data-dir=${profile}`, '--remote-debugging-pipe', '--headless=new', '--no-first-run', '--no-default-browser-check', '--enable-precise-memory-info', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const cdp = new Cdp(chrome);
  const rows = [];
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Runtime.enable', {}, sessionId);
    for (let i = 0; i < 50; i++) {
      if (await cdp.eval(sessionId, 'Boolean(window.PDFLib && window.load)').catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    const sizes = await cdp.eval(sessionId, `load.init(${KB_PER_PAGE})`);
    console.log(`Sayfa görüntüleri (KB): ${sizes.map((s) => Math.round(s / 1024)).join(', ')}; ${PAGES_PER_DOC} sayfalık evraklar`);
    console.log(`Chrome ${chrome.pid}; ${os.totalmem() / 1073741824 | 0} GB bellek, ${os.cpus().length} çekirdek`);
    console.log('sayfa\tgirdi MB\tekleme sn\tyığın MB\tChrome MB (toplam/en büyük)');
    let pages = 0;
    while (pages < MAX_PAGES) {
      const r = await cdp.eval(sessionId, `load.addDocs(${PAGES_PER_STEP}, ${PAGES_PER_DOC})`);
      pages = r.pages;
      const mem = chromeMemory(chrome.pid);
      console.log(`${r.pages}\t${r.inputMB}\t${(r.ms / 1000).toFixed(1)}\t${r.heapMB}\t${mem.total}/${mem.largest}`);
      rows.push({ ...r, mem });
    }
    let peak = { total: 0, largest: 0 };
    const sampler = setInterval(() => {
      const m = chromeMemory(chrome.pid);
      if (m.total > peak.total) peak = m;
    }, 200);
    try {
      const s = await cdp.eval(sessionId, 'load.save()');
      console.log(`Kaydetme: ${s.outMB} MB, ${(s.ms / 1000).toFixed(1)} sn (Blob ${s.blobMs} ms); en yüksek Chrome belleği ${peak.total}/${peak.largest} MB`);
    } catch (err) {
      console.log(`Kaydetme BAŞARISIZ: ${err.message}; en yüksek Chrome belleği ${peak.total}/${peak.largest} MB`);
    } finally {
      clearInterval(sampler);
    }
  } catch (err) {
    console.log(`BAŞARISIZ: ${err.message}`);
  } finally {
    chrome.kill('SIGKILL');
    server.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0));
