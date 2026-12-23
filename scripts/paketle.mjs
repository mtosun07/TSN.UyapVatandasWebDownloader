// Builds the installable package katip-<version>.zip from the runtime files only (no tests or documents).
// Every library under vendor/ must be listed in UCUNCU-TARAF-LISANSLAR.md and carry its licence text.
// The package must not be written into the project root or into a folder that is itself packaged; it is
// kept out of version control (*.zip is ignored).
// Usage: node scripts/paketle.mjs [target-folder]   (default: ../katip-paket next to the project folder)

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INCLUDE = ['manifest.json', 'LICENSE', 'SOZLESME.md', 'GIZLILIK.md', 'CHANGELOG.md', 'UCUNCU-TARAF-LISANSLAR.md', '_locales', 'icons', 'src'];
// Packaged when present: third-party libraries, one folder per library (see UCUNCU-TARAF-LISANSLAR.md).
const OPTIONAL = ['vendor'];
const NOTICE_FILE = 'UCUNCU-TARAF-LISANSLAR.md';
const LICENSE_NAMES = /^(licen[cs]e|copying)(\.(md|txt))?$/i;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function listFiles(rel) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) throw new Error(`Eksik dosya veya klasör: ${rel}`);
  if (fs.statSync(full).isFile()) return [rel];
  return fs
    .readdirSync(full, { withFileTypes: true })
    .filter((e) => !e.name.startsWith('.'))
    .flatMap((e) => listFiles(path.posix.join(rel, e.name)));
}

function dosDateTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const { time, date } = dosDateTime(new Date());

  for (const rel of files) {
    const data = fs.readFileSync(path.join(ROOT, rel));
    const name = Buffer.from(rel.split(path.sep).join('/'), 'utf8');
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

/** Each vendor/<library>/ folder needs its licence text and an entry in the notice file. */
function checkThirdPartyNotices() {
  const vendorDir = path.join(ROOT, 'vendor');
  if (!fs.existsSync(vendorDir)) return [];
  const notice = fs.readFileSync(path.join(ROOT, NOTICE_FILE), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const problems = [];
  for (const entry of fs.readdirSync(vendorDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (!entry.isDirectory()) {
      problems.push(`vendor/${entry.name}: kütüphaneler vendor/<kütüphane-adı>/ klasörlerinde tutulmalıdır.`);
      continue;
    }
    const files = fs.readdirSync(path.join(vendorDir, entry.name));
    if (!files.some((f) => LICENSE_NAMES.test(f))) {
      problems.push(`vendor/${entry.name}/: lisans metni (LICENSE) yok.`);
    }
    if (!notice.includes(`vendor/${entry.name}/`)) {
      problems.push(`vendor/${entry.name}/: ${NOTICE_FILE} belgesinde listelenmemiş.`);
    }
  }
  return problems;
}

const problems = checkThirdPartyNotices();
if (problems.length > 0) {
  console.error(`Üçüncü taraf kütüphane bildirimi eksik:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}

// The setting of the browser tests (src/shared/constants.js) lets the portal's page reach Kâtip's elements
if (!/^\s*const TEST_BUILD = false;$/m.test(fs.readFileSync(path.join(ROOT, 'src/shared/constants.js'), 'utf8'))) {
  console.error('src/shared/constants.js: TEST_BUILD kapalı (false) olmadan paket yapılmaz.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const files = [...INCLUDE, ...OPTIONAL.filter((rel) => fs.existsSync(path.join(ROOT, rel)))].flatMap(listFiles).sort();
const outDir = path.resolve(process.argv[2] || path.join(ROOT, '..', 'katip-paket'));
const packagedDirs = [...INCLUDE, ...OPTIONAL].map((rel) => path.join(ROOT, rel));
if (outDir === ROOT || packagedDirs.some((dir) => outDir === dir || outDir.startsWith(dir + path.sep))) {
  console.error('Paket, proje kök klasörüne ya da pakete giren bir klasöre yazılamaz.');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `katip-${manifest.version}.zip`);
fs.writeFileSync(outFile, buildZip(files));

console.log(`${files.length} dosya paketlendi: ${outFile} (${(fs.statSync(outFile).size / 1024).toFixed(1)} KB)`);
