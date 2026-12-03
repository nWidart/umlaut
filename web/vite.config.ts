import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative asset paths, so the same build works in the desktop app and under any path on a static
  // host (GitHub Pages serves it at /umlaut/). Routes live in the hash, so every page is index.html.
  base: './',
  // The app imports the sample diagram from ../fixtures.
  server: { fs: { allow: ['..'] } },
});
