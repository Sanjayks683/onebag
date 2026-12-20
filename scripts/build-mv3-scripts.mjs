import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const extSrc = path.join(root, 'apps/extension/src');
const outDir = path.join(root, 'apps/extension/dist');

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

await Promise.all([
  build({
    entryPoints: [path.join(extSrc, 'content/main-interceptor.ts')],
    outfile: path.join(outDir, 'main-interceptor.js'),
    bundle: true,
    format: 'iife',
    target: 'chrome120',
    minify: true,
    plugins: [aliasPlugin],
  }),
  build({
    entryPoints: [path.join(extSrc, 'content/content-bridge.ts')],
    outfile: path.join(outDir, 'content-bridge.js'),
    bundle: true,
    format: 'iife',
    target: 'chrome120',
    minify: true,
    plugins: [aliasPlugin],
  }),
  build({
    entryPoints: [path.join(extSrc, 'background.ts')],
    outfile: path.join(outDir, 'background.js'),
    bundle: true,
    format: 'esm',
    target: 'chrome120',
    minify: true,
    plugins: [aliasPlugin],
  }),
]);

console.log('Built MV3 scripts: main-interceptor.js, content-bridge.js, background.js');
