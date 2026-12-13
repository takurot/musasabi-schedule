import { randomUUID } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
process.env.MUSASABI_E2E_STATE ??= `e2e-${randomUUID()}`;

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  fullyParallel: false,
  use: {
    defaultBrowserType: 'chromium',
    browserName: 'chromium',
    channel: 'chromium',
    launchOptions: {
      args: [
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-background-timer-throttling',
      ],
    },
    baseURL: 'http://127.0.0.1:4173',
    timezoneId: 'America/Los_Angeles',
  },
  projects: [
    {
      name: 'mobile',
      use: {
        ...devices['iPhone 13'],
        defaultBrowserType: 'chromium',
        browserName: 'chromium',
      },
    },
    {
      name: 'desktop',
      testMatch:
        /(?:answer-fields|auth|event-answers|event-lunch-editor|event-manage|help|members|pwa-runtime|pwa-update|reports|session-recovery|team-audit)\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'sh tests/e2e/serve.sh',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    url: 'http://127.0.0.1:4173/api/health',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
