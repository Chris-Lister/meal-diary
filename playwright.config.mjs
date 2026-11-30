import { defineConfig, devices } from '@playwright/test';
const port = Number(process.env.MEALS_TEST_PORT || 8765);
export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 60000,
  expect: { timeout: 10000 },
  fullyParallel: true,
  workers: 2,
  retries: 0,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}/`, trace: 'retain-on-failure', screenshot: 'off' },
  projects: [
    { name: 'iPhone 13', use: { ...devices['iPhone 13'], browserName: 'webkit' } },
    { name: 'iPhone SE', use: { ...devices['iPhone SE'], browserName: 'webkit' }, testMatch: /app\.spec\.mjs/ },
  ],
  webServer: { command: `python3 -m http.server ${port} --bind 127.0.0.1`, url: `http://127.0.0.1:${port}/`, reuseExistingServer: false },
});
