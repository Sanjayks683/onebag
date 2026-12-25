import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    alias: {
      '@onebag/tokens': path.resolve(__dirname, '../../packages/tokens/src'),
      '@onebag/core': path.resolve(__dirname, '../../packages/core/src'),
      '@onebag/ui': path.resolve(__dirname, '../../packages/ui/src'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        dashboard: path.resolve(__dirname, 'dashboard.html'),
        sidepanel: path.resolve(__dirname, 'sidepanel.html'),
      },
      output: {
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
            return 'react-vendor';
          }
          if (/[\\/]node_modules[\\/](dexie|dexie-react-hooks)[\\/]/.test(id)) {
            return 'dexie-vendor';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    open: false,
    fs: {
      allow: [path.resolve(__dirname, '../..')],
    },
  },
});
