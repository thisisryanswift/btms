import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  // Each test starts its own browser; the build they load is shared and read-only
  fullyParallel: true,
  workers: 2,
  timeout: 30_000,
  reporter: 'list',
});
