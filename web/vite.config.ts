import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The app imports the sample diagram from ../fixtures.
  server: { fs: { allow: ['..'] } },
});
