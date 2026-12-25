/**
 * Zero-dependency deterministic release packager for OneBag.
 * Packages Chrome, Firefox, and source release archives into release/ and prints SHA-256 checksums.
 */
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extDir = path.join(rootDir, 'apps/extension');
const chromeDistDir = path.join(extDir, 'dist');
const firefoxDistDir = path.join(extDir, 'dist-firefox');
const releaseDir = path.join(rootDir, 'release');

const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db']);

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function collectFiles(dir, baseDir = dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_NAMES.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full, baseDir));
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, full).split(path.sep).join('/'));
    }
  }
  return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function resolveEpochSeconds() {
  const fromEnv = Number(process.env.SOURCE_DATE_EPOCH);
  if (Number.isFinite(fromEnv) && fromEnv >= 315532800) return Math.floor(fromEnv);
  try {
    const gitTs = Number(execFileSync('git', ['log', '-1', '--format=%ct', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).trim());
    if (Number.isFinite(gitTs) && gitTs >= 315532800) return Math.floor(gitTs);
  } catch {
    // Fallback below if git metadata is unavailable
  }
  return 1704067200; // 2024-01-01T00:00:00Z
}

function hasSystemZip() {
  if (process.env.PACK_FORCE_NODE_ZIP === '1') return false;
  try {
    execFileSync('zip', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// IEEE 802.3 CRC32 for pure-Node deterministic ZIP fallback
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function toDosDateTime(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  const year = Math.max(1980, Math.min(2107, d.getUTCFullYear()));
  const dosDate = ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  const dosTime = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
  return { dosDate, dosTime };
}

function packWithNodeZip(srcDir, outZip, files, epochSeconds) {
  const { dosDate, dosTime } = toDosDateTime(epochSeconds);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const rel of files) {
    const raw = fs.readFileSync(path.join(srcDir, rel));
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const data = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);
    const nameBuf = Buffer.from(rel, 'utf8');

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // made by Unix, spec 2.0
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(data.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file rw-r--r--
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + data.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outZip, Buffer.concat([...localParts, centralDir, eocd]));
}

function packWithSystemZip(srcDir, outZip, files, epochSeconds) {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onebag-pack-'));
  const fixedTime = new Date(epochSeconds * 1000);
  try {
    for (const rel of files) {
      const dst = path.join(stageDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(srcDir, rel), dst);
      fs.chmodSync(dst, 0o644);
      fs.utimesSync(dst, fixedTime, fixedTime);
    }
    execFileSync('zip', ['-X', '-9', '-q', '-@', outZip], {
      cwd: stageDir,
      input: `${files.join('\n')}\n`,
      env: { ...process.env, TZ: 'UTC' },
    });
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

function packDirectory(srcDir, outZip, epochSeconds, useSystemZip) {
  const files = collectFiles(srcDir);
  if (files.length === 0) {
    throw new Error(`Refusing to package empty directory: ${srcDir}`);
  }
  fs.rmSync(outZip, { force: true });
  if (useSystemZip) {
    packWithSystemZip(srcDir, outZip, files, epochSeconds);
  } else {
    packWithNodeZip(srcDir, outZip, files, epochSeconds);
  }
  return files.length;
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(2)} KB`;
}

// 1. Preflight checks: dist/ and dist-firefox/ existence + version parity
for (const [label, dir] of [
  ['Chrome dist', chromeDistDir],
  ['Firefox dist-firefox', firefoxDistDir],
]) {
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) {
    throw new Error(`Missing ${label} (${path.relative(rootDir, dir)}/manifest.json). Run "npm run build:firefox" first.`);
  }
  if (fs.existsSync(path.join(dir, 'index.html'))) {
    throw new Error(`Dead file index.html found in ${path.relative(rootDir, dir)}. Rebuild before packaging.`);
  }
}

const rootVersion = readJson(path.join(rootDir, 'package.json')).version;
const extVersion = readJson(path.join(extDir, 'package.json')).version;
const chromeManifest = readJson(path.join(chromeDistDir, 'manifest.json'));
const firefoxManifest = readJson(path.join(firefoxDistDir, 'manifest.json'));

for (const [label, ver] of [
  ['apps/extension/package.json', extVersion],
  ['apps/extension/dist/manifest.json', chromeManifest.version],
  ['apps/extension/dist-firefox/manifest.json', firefoxManifest.version],
]) {
  if (ver !== rootVersion) {
    throw new Error(`Version mismatch: ${label} (${ver}) !== root package.json (${rootVersion})`);
  }
}

if (chromeManifest.browser_specific_settings !== undefined) {
  throw new Error('apps/extension/dist/manifest.json unexpectedly contains browser_specific_settings.');
}
if (!firefoxManifest.browser_specific_settings?.gecko?.id) {
  throw new Error('apps/extension/dist-firefox/manifest.json is missing browser_specific_settings.gecko.id.');
}

// 2. Package Chrome, Firefox, and source archives
fs.mkdirSync(releaseDir, { recursive: true });
const epochSeconds = resolveEpochSeconds();
const useSystemZip = hasSystemZip();

const chromeZip = path.join(releaseDir, `onebag-chrome-v${rootVersion}.zip`);
const firefoxZip = path.join(releaseDir, `onebag-firefox-v${rootVersion}.zip`);
const sourceZip = path.join(releaseDir, `onebag-source-v${rootVersion}.zip`);

const chromeFiles = packDirectory(chromeDistDir, chromeZip, epochSeconds, useSystemZip);
const firefoxFiles = packDirectory(firefoxDistDir, firefoxZip, epochSeconds, useSystemZip);

// Source archive via git archive HEAD (matches Mozilla AMO reproducible source submission)
let dirtyTree = false;
let headShort = 'HEAD';
try {
  headShort = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).trim();
  const porcelain = execFileSync('git', ['status', '--porcelain'], { cwd: rootDir, encoding: 'utf8' }).trim();
  dirtyTree = porcelain.length > 0;
} catch {
  // Ignore status inspection errors if git rev-parse/status fails; git archive below will surface any real error
}

fs.rmSync(sourceZip, { force: true });
execFileSync('git', ['archive', '--format=zip', `--prefix=onebag-v${rootVersion}/`, '-o', sourceZip, 'HEAD'], {
  cwd: rootDir,
});

// 3. Print SHA-256 checksums, sizes, and write release/SHA256SUMS.txt
const artifacts = [
  { path: chromeZip, detail: `${chromeFiles} files, ${useSystemZip ? 'zip -X' : 'node-zip'}` },
  { path: firefoxZip, detail: `${firefoxFiles} files, ${useSystemZip ? 'zip -X' : 'node-zip'}` },
  { path: sourceZip, detail: `git archive ${headShort}` },
];

const checksumLines = [];
console.log(`Packaged OneBag v${rootVersion} release artifacts (timestamp=${new Date(epochSeconds * 1000).toISOString()}):`);
for (const artifact of artifacts) {
  const bytes = fs.statSync(artifact.path).size;
  const digest = sha256File(artifact.path);
  const name = path.basename(artifact.path);
  checksumLines.push(`${digest}  ${name}`);
  console.log(`  ${name.padEnd(32)} ${formatSize(bytes).padStart(9)} (${bytes.toLocaleString('en-US')} B)  sha256:${digest}  [${artifact.detail}]`);
}

fs.writeFileSync(path.join(releaseDir, 'SHA256SUMS.txt'), `${checksumLines.join('\n')}\n`);

if (dirtyTree) {
  console.warn(`[warn] Working tree has uncommitted changes; ${path.basename(sourceZip)} reflects committed HEAD (${headShort}) only.`);
}
