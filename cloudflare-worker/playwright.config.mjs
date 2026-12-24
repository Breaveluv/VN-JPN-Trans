import { defineConfig } from '@playwright/test';

const baseURL = process.env.E2E_BASE_URL || 'http://127.0.0.1:8788';
const isExternal = Boolean(process.env.E2E_BASE_URL);

export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  expect: { timeout: 12000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL || (!process.env.CI && process.platform === 'win32' ? 'chrome' : undefined),
    headless: true,
    viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: isExternal
    ? undefined
    : {
      command: 'npx wrangler dev --port 8788 --local --ip 127.0.0.1',
      url: 'http://127.0.0.1:8788/manifest.json',
      reuseExistingServer: !process.env.CI,
      timeout: 90000,
    },
});
