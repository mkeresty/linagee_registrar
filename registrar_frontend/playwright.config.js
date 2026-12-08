const { defineConfig } = require('@playwright/test');

const baseURL = 'http://localhost:3818';

module.exports = defineConfig({
  testDir: './tests',
  use: { baseURL },
  webServer: {
    command: 'npm run dev -- --port 3818',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
  },
});
