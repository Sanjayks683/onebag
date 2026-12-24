// Firefox, on computers and Android phones, runs the same files with a slightly different manifest.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../apps/extension');
const out = path.join(ext, 'dist-firefox');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(ext, 'dist'), out, { recursive: true });

const { minimum_chrome_version: _chrome, side_panel: panel, ...manifest } = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
// 142 is the first version on Android where the browser itself shows what an add-on collects
const oldest = '142.0';
Object.assign(manifest, {
  permissions: manifest.permissions.filter((p) => p !== 'sidePanel' && p !== 'favicon'),
  background: { scripts: [manifest.background.service_worker], type: 'module' },
  // No side panel on phones: the same screen opens from the browser's menu
  action: { ...manifest.action, default_popup: panel.default_path },
  // Private shopping must not end up in the normal bag
  incognito: 'not_allowed',
  browser_specific_settings: {
    gecko: { id: 'onebag@sanjayks683.github.io', strict_min_version: oldest, data_collection_permissions: { required: ['none'], optional: ['websiteContent', 'browsingActivity'] } },
    gecko_android: { strict_min_version: oldest },
  },
});
fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log('Built the Firefox version in apps/extension/dist-firefox');
