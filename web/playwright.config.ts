import { defineConfig, devices } from '@playwright/test';

// Set PORT when another checkout's server already uses the default.
const PORT = Number(process.env.PORT) || 5299;

// Tests run headless (pass --headed to watch) in Playwright's bundled Chromium: run
// `npx playwright install chromium` once; PW_CHANNEL=chrome uses the installed Google Chrome. They
// load a production build served by `vite preview`, built in e2e mode so the app keeps its
// browser-test hook. Set PW_DEV=1 to run against the dev server instead.
const server = process.env.PW_DEV
  ? `npm run dev -- --port ${PORT} --strictPort`
  : `npm run wasm && vite build --mode e2e --outDir dist-e2e && vite preview --outDir dist-e2e --port ${PORT} --strictPort`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Two workers keep local and agent runs light; CI keeps Playwright's default.
  workers: process.env.CI ? undefined : 2,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: process.env.PW_CHANNEL,
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1600, height: 1000 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: server,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
