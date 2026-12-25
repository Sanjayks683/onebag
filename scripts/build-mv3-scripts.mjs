import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const extSrc = path.join(root, 'apps/extension/src');
const outDir = path.join(root, 'apps/extension/dist');
const target = ['chrome114', 'firefox142'];

const aliasPlugin = {
  name: 'onebag-alias',
  setup(b) {
    b.onResolve({ filter: /^@onebag\/core$/ }, () => ({
      path: path.join(root, 'packages/core/src/index.ts'),
    }));
    b.onResolve({ filter: /^@onebag\/tokens$/ }, () => ({
      path: path.join(root, 'packages/tokens/src/index.ts'),
    }));
  },
};

const common = {
  bundle: true,
  target,
  minify: true,
  charset: 'utf8',
  plugins: [aliasPlugin],
};

await Promise.all([
  build({
    ...common,
    entryPoints: [path.join(extSrc, 'content/main-interceptor.ts')],
    outfile: path.join(outDir, 'main-interceptor.js'),
    format: 'iife',
  }),
  build({
    ...common,
    entryPoints: [path.join(extSrc, 'content/content-bridge.ts')],
    outfile: path.join(outDir, 'content-bridge.js'),
    format: 'iife',
  }),
  build({
    ...common,
    entryPoints: [path.join(extSrc, 'background.ts')],
    outfile: path.join(outDir, 'background.js'),
    format: 'esm',
  }),
]);

const sizes = ['main-interceptor.js', 'content-bridge.js', 'background.js'].map((file) => {
  const bytes = fs.statSync(path.join(outDir, file)).size;
  return `${file} (${(bytes / 1024).toFixed(2)} KB)`;
});
console.log(`Built MV3 scripts [${target.join(', ')}]: ${sizes.join(', ')}`);
