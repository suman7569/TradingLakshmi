import { defineConfig } from '@playwright/test';

// E2E tests load the built extension (dist/) into Chromium (TEST_STRATEGY 3.4).
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' },
});
