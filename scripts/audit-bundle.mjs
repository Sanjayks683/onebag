import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extDir = path.join(rootDir, 'apps/extension');
const chromeDistDir = path.join(extDir, 'dist');
const firefoxDistDir = path.join(extDir, 'dist-firefox');

const requireFirefox = process.env.AUDIT_FIREFOX === '1' || process.argv.includes('--firefox');
const auditFirefox = requireFirefox || fs.existsSync(firefoxDistDir);

const REQUIRED_FILES = [
  'manifest.json',
  'background.js',
  'main-interceptor.js',
  'content-bridge.js',
  'dashboard.html',
  'sidepanel.html',
  'icons/16.png',
  'icons/48.png',
  'icons/128.png',
];

const FORBIDDEN_FILES = ['index.html'];

const FORBIDDEN_CDN_PATTERN =
  /(?:fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;

const REMOTE_ASSET_IN_MARKUP_PATTERNS = [
  /<script\b[^>]*\bsrc\s*=\s*["']https?:\/\//i,
  /<link\b[^>]*\bhref\s*=\s*["']https?:\/\//i,
  /\burl\(\s*["']?https?:\/\//i,
];

const MV3_SCRIPTS = ['main-interceptor.js', 'content-bridge.js', 'background.js'];

const RCE_PATTERNS = [
  { label: 'eval(', regex: /\beval\s*\(/ },
  { label: 'new Function(', regex: /\bnew\s+Function\s*\(/ },
];

// Byte budgets for emitted MV3 scripts.
// Note: main-interceptor.js runs all_frames:true at document_start so its budget is kept <= 20 KB.
// content-bridge.js uses the lightweight CONTENT_STRINGS dictionary (i18n/content.ts) so the full
// dashboard dictionaries (hi/es/fr) are tree-shaken out, keeping it comfortably under 135 KB.
// background.js bundles Dexie + full EN/HI/ES/FR notification dictionaries (~93 KB).
const SCRIPT_BUDGETS = {
  'main-interceptor.js': 20 * 1024,
  'content-bridge.js': 135 * 1024,
  'background.js': 320 * 1024,
};

const MAX_UI_CHUNK_BYTES = 500 * 1024;

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function walkFiles(dir, baseDir = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      results.push({ full, rel: path.relative(baseDir, full).split(path.sep).join('/') });
    }
  }
  return results.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`;
}

const failures = [];
const fail = (scope, msg) => failures.push(`[${scope}] ${msg}`);

// 1. Version parity across source manifests and package.json files
const rootPkg = readJson(path.join(rootDir, 'package.json'));
const extPkg = readJson(path.join(extDir, 'package.json'));
const srcManifest = readJson(path.join(extDir, 'public/manifest.json'));
const expectedVersion = rootPkg.version;

if (!expectedVersion || typeof expectedVersion !== 'string') {
  fail('version', 'Root package.json is missing a valid version string.');
}
if (extPkg.version !== expectedVersion) {
  fail('version', `apps/extension/package.json (${extPkg.version}) !== root package.json (${expectedVersion})`);
}
if (srcManifest.version !== expectedVersion) {
  fail('version', `apps/extension/public/manifest.json (${srcManifest.version}) !== root package.json (${expectedVersion})`);
}

function auditDist(target, distDir) {
  if (!fs.existsSync(distDir)) {
    fail(target, `Missing build directory: ${path.relative(rootDir, distDir)}`);
    return null;
  }

  for (const file of REQUIRED_FILES) {
    if (!fs.existsSync(path.join(distDir, file))) {
      fail(target, `Missing required MV3 artifact: ${file}`);
    }
  }

  for (const file of FORBIDDEN_FILES) {
    if (fs.existsSync(path.join(distDir, file))) {
      fail(target, `Dead file must not be shipped in production dist: ${file}`);
    }
  }

  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return null;
  const manifest = readJson(manifestPath);

  if (manifest.version !== expectedVersion) {
    fail(target, `manifest.json version (${manifest.version}) !== expected (${expectedVersion})`);
  }
  if (manifest.manifest_version !== 3) {
    fail(target, `manifest_version must be 3 (got ${manifest.manifest_version})`);
  }
  if (manifest.incognito !== 'not_allowed') {
    fail(target, `manifest.incognito must be "not_allowed" (got ${JSON.stringify(manifest.incognito)})`);
  }

  const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  for (const requiredPerm of ['activeTab', 'alarms', 'notifications']) {
    if (!perms.includes(requiredPerm)) {
      fail(target, `manifest.permissions missing "${requiredPerm}"`);
    }
  }

  const csp = manifest.content_security_policy;
  if (csp && /unsafe-eval/i.test(JSON.stringify(csp))) {
    fail(target, 'manifest.content_security_policy must not permit unsafe-eval');
  }

  const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  const mainCs = scripts.find((s) => Array.isArray(s.js) && s.js.includes('main-interceptor.js'));
  const bridgeCs = scripts.find((s) => Array.isArray(s.js) && s.js.includes('content-bridge.js'));
  if (!mainCs || mainCs.world !== 'MAIN' || mainCs.run_at !== 'document_start' || mainCs.all_frames !== true) {
    fail(target, 'content_scripts entry for main-interceptor.js must set world="MAIN", run_at="document_start", all_frames=true');
  }
  if (!bridgeCs || bridgeCs.world !== 'ISOLATED' || bridgeCs.run_at !== 'document_idle') {
    fail(target, 'content_scripts entry for content-bridge.js must set world="ISOLATED", run_at="document_idle"');
  }

  if (target === 'chrome') {
    if (!manifest.minimum_chrome_version) {
      fail(target, 'Chrome manifest must declare minimum_chrome_version');
    }
    if (!perms.includes('sidePanel')) fail(target, 'Chrome manifest.permissions must include "sidePanel"');
    if (!perms.includes('favicon')) fail(target, 'Chrome manifest.permissions must include "favicon"');
    if (manifest.side_panel?.default_path !== 'sidepanel.html') {
      fail(target, 'Chrome manifest.side_panel.default_path must be "sidepanel.html"');
    }
    if (manifest.background?.service_worker !== 'background.js' || manifest.background?.type !== 'module') {
      fail(target, 'Chrome manifest.background must declare service_worker="background.js" with type="module"');
    }
    if (manifest.browser_specific_settings !== undefined) {
      fail(target, 'Chrome manifest must not include Firefox browser_specific_settings');
    }
  } else if (target === 'firefox') {
    if (manifest.minimum_chrome_version !== undefined) {
      fail(target, 'Firefox manifest must not include Chrome-only minimum_chrome_version');
    }
    if (manifest.side_panel !== undefined) {
      fail(target, 'Firefox manifest must not include Chrome-only side_panel');
    }
    if (perms.includes('sidePanel')) fail(target, 'Firefox manifest.permissions must not include "sidePanel"');
    if (perms.includes('favicon')) fail(target, 'Firefox manifest.permissions must not include "favicon"');
    if (manifest.background?.service_worker !== undefined) {
      fail(target, 'Firefox manifest.background must use scripts[], not service_worker');
    }
    if (!Array.isArray(manifest.background?.scripts) || !manifest.background.scripts.includes('background.js') || manifest.background?.type !== 'module') {
      fail(target, 'Firefox manifest.background must declare scripts:["background.js"] with type="module"');
    }
    if (manifest.action?.default_popup !== 'sidepanel.html') {
      fail(target, 'Firefox manifest.action.default_popup must be "sidepanel.html"');
    }
    const gecko = manifest.browser_specific_settings?.gecko;
    const geckoAndroid = manifest.browser_specific_settings?.gecko_android;
    if (!gecko?.id || !gecko?.strict_min_version) {
      fail(target, 'Firefox manifest must declare browser_specific_settings.gecko.id and strict_min_version');
    }
    const requiredData = gecko?.data_collection_permissions?.required;
    const optionalData = gecko?.data_collection_permissions?.optional;
    if (!Array.isArray(requiredData) || !requiredData.includes('none')) {
      fail(target, 'Firefox gecko.data_collection_permissions.required must include "none"');
    }
    if (!Array.isArray(optionalData) || !optionalData.includes('websiteContent') || !optionalData.includes('browsingActivity')) {
      fail(target, 'Firefox gecko.data_collection_permissions.optional must include "websiteContent" and "browsingActivity"');
    }
    if (!geckoAndroid?.strict_min_version) {
      fail(target, 'Firefox manifest must declare browser_specific_settings.gecko_android.strict_min_version');
    }
  }

  // Recursive scan of all emitted .html, .css, and .js files
  const allFiles = walkFiles(distDir);
  let scannedCount = 0;

  for (const { full, rel } of allFiles) {
    const ext = path.extname(rel).toLowerCase();
    if (ext !== '.html' && ext !== '.css' && ext !== '.js') continue;
    scannedCount += 1;
    const content = fs.readFileSync(full, 'utf8');

    const cdnMatch = content.match(FORBIDDEN_CDN_PATTERN);
    if (cdnMatch) {
      fail(target, `External CDN/font URL "${cdnMatch[0]}" detected in ${rel}`);
    }

    if (ext === '.html' || ext === '.css') {
      for (const pattern of REMOTE_ASSET_IN_MARKUP_PATTERNS) {
        const hit = content.match(pattern);
        if (hit) {
          fail(target, `Remote asset reference "${hit[0]}" detected in ${rel}`);
        }
      }
    }

    if (rel.startsWith('assets/') && ext === '.js') {
      const size = fs.statSync(full).size;
      if (size > MAX_UI_CHUNK_BYTES) {
        fail(target, `UI chunk ${rel} exceeds ${formatKb(MAX_UI_CHUNK_BYTES)} budget (${formatKb(size)})`);
      }
    }
  }

  // Check MV3 scripts for RCE patterns and strict byte-size budgets
  const scriptSizes = {};
  for (const script of MV3_SCRIPTS) {
    const full = path.join(distDir, script);
    if (!fs.existsSync(full)) continue;
    const content = fs.readFileSync(full, 'utf8');
    const bytes = fs.statSync(full).size;
    scriptSizes[script] = bytes;

    for (const { label, regex } of RCE_PATTERNS) {
      if (regex.test(content)) {
        fail(target, `Forbidden remote/dynamic code execution pattern "${label}" detected in ${script}`);
      }
    }

    const budget = SCRIPT_BUDGETS[script];
    if (budget !== undefined && bytes > budget) {
      fail(target, `${script} exceeds byte budget: ${formatKb(bytes)} (${bytes} B) > ${formatKb(budget)} (${budget} B)`);
    }
  }

  return { scannedCount, scriptSizes, totalFiles: allFiles.length };
}

const chromeStats = auditDist('chrome', chromeDistDir);
const firefoxStats = auditFirefox ? auditDist('firefox', firefoxDistDir) : null;

if (failures.length > 0) {
  console.error(`Bundle audit FAILED (${failures.length} issue${failures.length === 1 ? '' : 's'}):`);
  for (const msg of failures) {
    console.error(`  - ${msg}`);
  }
  process.exit(1);
}

const targets = auditFirefox ? ['chrome (dist)', 'firefox (dist-firefox)'] : ['chrome (dist)'];
console.log(`OneBag bundle audit PASSED (v${expectedVersion}) — targets: ${targets.join(', ')}`);
if (chromeStats) {
  console.log(`Scanned ${chromeStats.scannedCount} code/markup files per target (${chromeStats.totalFiles} total files in dist):`);
  for (const script of MV3_SCRIPTS) {
    const bytes = chromeStats.scriptSizes[script];
    const budget = SCRIPT_BUDGETS[script];
    console.log(
      `  ${script.padEnd(20)} ${formatKb(bytes).padStart(9)} / ${formatKb(budget).padStart(9)} (${bytes.toLocaleString('en-US')} B)`,
    );
  }
}
if (firefoxStats) {
  console.log(`Firefox dist-firefox verified (${firefoxStats.totalFiles} files, Gecko/Android 142.0+, incognito=not_allowed).`);
}
