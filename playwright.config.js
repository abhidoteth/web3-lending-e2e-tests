// @ts-check
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  globalSetup: './tests/global-setup.js',
  fullyParallel: true, // each worker has its own chain and each test undoes its changes, so order doesn't matter
  workers: 2, // a worker is a browser, two small chains and a web server
  forbidOnly: !!process.env.CI, // a forgotten test.only must not quietly skip the rest in CI
  retries: 0, // everything runs on this computer, so a flaky test is a bug to look at, not to retry away
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    viewport: { width: 1280, height: 800 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
