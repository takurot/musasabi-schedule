import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
const state = `.wrangler/e2e-${randomUUID()}`;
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
        /(?:auth|product|pwa-update|event-lunch-editor|answer-fields|help)\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `npm run db:migrate:local -- --persist-to ${state} && npm run db:seed:local -- --persist-to ${state} && printf '%s\\n' 'synthetic e2e password' | node scripts/create-team-login.mjs --local '${resolve(state)}' team-musasabi-demo admin e2e-admin && printf '%s\\n' 'synthetic general password' | node scripts/create-team-login.mjs --local '${resolve(state)}' team-musasabi-demo general e2e-general && npx --no-install wrangler d1 execute DB --local --persist-to '${resolve(state)}' --file tests/e2e/session-team.sql && printf '%s\\n' 'synthetic second team password' | node scripts/create-team-login.mjs --local '${resolve(state)}' team-e2e-other general e2e-other && npx --no-install wrangler dev --config tests/e2e/wrangler.jsonc --local --persist-to '${resolve(state)}' --ip 127.0.0.1 --port 4173`,
    url: 'http://127.0.0.1:4173/api/health',
    reuseExistingServer: false,
    timeout: 60000,
  },
});
