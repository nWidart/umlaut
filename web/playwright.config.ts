import { defineConfig, devices } from '@playwright/test';

// PORT lets several checkouts run their tests side by side.
const PORT = Number(process.env.PORT) || 5299;

// Runs against the dev server (which builds the wasm core first). Uses the installed Google
// Chrome by default; set PW_CHANNEL=chromium after `npx playwright install chromium` instead.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: process.env.PW_CHANNEL || 'chrome',
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1600, height: 1000 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
