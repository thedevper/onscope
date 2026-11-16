import { defineConfig } from '@playwright/test';

const port = Number(process.env.PORT || 4173);
export default defineConfig({
  testDir: 'e2e',
  retries: 0,
  use: { baseURL: `http://127.0.0.1:${port}` },
  webServer: { command: 'node server.mjs', url: `http://127.0.0.1:${port}`, reuseExistingServer: false },
});
