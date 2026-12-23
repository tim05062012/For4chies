import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    __F4C_MOBILE__: JSON.stringify(false),
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: {
      // Keep the dev file watcher away from runtime data, test profiles and
      // build outputs (prevents EBUSY noise and transient file locks on Windows).
      ignored: [
        '**/tests/tmp/**',
        '**/.dev-data*/**',
        '**/engine-dist/**',
        '**/release/**',
        '**/.engine-cache/**',
        '**/.venv-dev/**',
        '**/.models/**',
        '**/engine/models/**',
        '**/samples/**',
      ],
    },
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'chrome130',
    emptyOutDir: true,
    sourcemap: false,
  },
});
