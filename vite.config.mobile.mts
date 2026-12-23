import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Android (Capacitor) build: same React UI with the native bridge adapter.
export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    __F4C_MOBILE__: JSON.stringify(true),
  },
  build: {
    outDir: 'dist-mobile',
    assetsDir: 'assets',
    target: 'chrome100',
    emptyOutDir: true,
    sourcemap: false,
  },
});
