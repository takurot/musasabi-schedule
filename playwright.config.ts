import { randomUUID } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
const state = `.wrangler/e2e-${randomUUID()}`;
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  fullyParallel: false,
  use: {
    ...devices['iPhone 13'],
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
  webServer: {
    env: { MUSASABI_LOCAL_STATE: state },
    command: `npm run db:migrate:local -- --persist-to ${state} && npm run db:seed:local -- --persist-to ${state} && npm run dev:preview -- --port 4173 --strictPort`,
    url: 'http://127.0.0.1:4173/api/health',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
