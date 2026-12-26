import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/tests',
  forbidOnly: !!process.env.CI,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 12_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.E2E_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 12_000,
  },
  projects: [
    ...(process.env.PILOT_BROWSERS === 'true' ? [
      {
        name: 'firefox-pilot',
        testMatch: '**/pilot-layout.spec.ts',
        use: { ...devices['Desktop Firefox'], browserName: 'firefox' as const },
      },
      {
        name: 'webkit-pilot',
        testMatch: '**/pilot-layout.spec.ts',
        use: {
          ...devices['Desktop Safari'], browserName: 'webkit' as const,
          baseURL: process.env.PILOT_HTTPS,
        },
      },
    ] : []),
    // Historical application revisions predate the opt-in diagnostics endpoint.
    ...(process.env.GITHUB_EVENT_NAME === 'pull_request'
      ? [{ name: 'chromium-diagnostics', testMatch: '**/diagnostics.pilot.ts' }] : []),
    { name: 'chromium', testIgnore: '**/two-rounds.spec.ts' },
    {
      name: 'chromium-game',
      testMatch: '**/two-rounds.spec.ts',
      repeatEach: process.env.CI ? 3 : 1,
    },
  ],
});
