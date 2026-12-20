import { defineConfig } from 'vite';

// The app loads from file:// inside Electron, so every path must be relative.
// The shared Vynoriq desktop design lives in src/shared.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
  server: { fs: { allow: ['..'] } },
});
