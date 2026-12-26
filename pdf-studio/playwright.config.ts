import { defineConfig } from '@playwright/test'

// Needs `npm run build` first. On machines without Playwright's own browser: npx playwright install chromium
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  workers: 3,
  timeout: 30_000,
  expect: { timeout: 6_000 },
  use: {
    actionTimeout: 6_000,
    baseURL: 'http://localhost:4173', viewport: { width: 1360, height: 860 }, locale: 'ko-KR', acceptDownloads: true,
    // Without a UTF-8 locale Chromium on Linux drops Korean download names.
    launchOptions: { env: { ...process.env, LC_ALL: 'C.UTF-8' } as Record<string, string> },
  },
  webServer: { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: true },
})
