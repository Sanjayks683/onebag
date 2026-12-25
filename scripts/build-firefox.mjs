// Firefox, on computers and Android phones, runs the same files with a slightly different manifest.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../apps/extension');
const src = path.join(ext, 'dist');
const out = path.join(ext, 'dist-firefox');
const srcManifestPath = path.join(src, 'manifest.json');

if (!fs.existsSync(srcManifestPath)) {
  throw new Error('Missing apps/extension/dist/manifest.json. Run "npm run build" before building Firefox.');
}

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });

const { minimum_chrome_version: _chrome, side_panel: panel, ...manifest } = JSON.parse(
  fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'),
);

if (!panel?.default_path) {
  throw new Error('Chrome manifest is missing side_panel.default_path required for Firefox action.default_popup.');
}
if (!manifest.background?.service_worker) {
  throw new Error('Chrome manifest is missing background.service_worker required for Firefox background.scripts.');
}

// 142 is the first version on Android where the browser itself shows what an add-on collects
const oldest = '142.0';
const chromeOnlyPermissions = new Set(['sidePanel', 'favicon']);

Object.assign(manifest, {
  // Keep activeTab alongside alarms and notifications; strip only Chrome-specific APIs
  permissions: (manifest.permissions ?? []).filter((p) => !chromeOnlyPermissions.has(p)),
  background: { scripts: [manifest.background.service_worker], type: 'module' },
  // No side panel on phones: the same screen opens from the browser's menu
  action: { ...manifest.action, default_popup: panel.default_path },
  // Private shopping must not end up in the normal bag
  incognito: 'not_allowed',
  browser_specific_settings: {
    gecko: {
      id: 'onebag@sanjayks683.github.io',
      strict_min_version: oldest,
      data_collection_permissions: {
        required: ['none'],
        optional: ['websiteContent', 'browsingActivity'],
      },
    },
    gecko_android: { strict_min_version: oldest },
  },
});

fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log('Built the Firefox version in apps/extension/dist-firefox');
