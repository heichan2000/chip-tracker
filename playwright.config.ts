import { defineConfig, devices } from '@playwright/test';

// Own port so it never reuses another checkout's dev server on 1420.
const port = Number(process.env.E2E_PORT ?? 1430);

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'phone',
      testIgnore: /laptop[^/]*\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
    },
    {
      // The Windows app at the microscope desk: keyboard, mouse and a USB scanner (design/2026-11-24-laptop-v1).
      name: 'laptop',
      testMatch: /laptop[^/]*\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 768 } },
    },
  ],
  webServer: {
    // The production bundle, as shipped: no dev-server dependency optimizer reloading pages mid-test.
    command: `npm run build && npx vite preview --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
