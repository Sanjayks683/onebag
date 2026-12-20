import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../apps/extension/dist');

const required = ['manifest.json', 'background.js', 'main-interceptor.js', 'content-bridge.js', 'dashboard.html', 'sidepanel.html', 'icons/16.png', 'icons/48.png', 'icons/128.png'];
for (const file of required) {
  const full = path.join(distDir, file);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing required MV3 artifact: ${file}`);
  }
}

const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) throw new Error('manifest_version must be 3');

for (const html of ['dashboard.html', 'sidepanel.html']) {
  const content = fs.readFileSync(path.join(distDir, html), 'utf8');
  if (/https?:\/\/fonts\.googleapis\.com|https?:\/\/cdn\./i.test(content)) {
    throw new Error(`External CDN reference detected in ${html}`);
  }
}

console.log('MV3 bundle audit PASSED: all required files present, local fonts only, manifest v3 valid.');
