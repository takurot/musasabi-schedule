import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    maxWorkers: 1,
    fileParallelism: false,
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.{ts,tsx}'] } },
      {
        plugins: [
          cloudflareTest({ wrangler: { configPath: './wrangler.jsonc' } }),
        ],
        test: { name: 'd1', include: ['tests/integration/**/*.test.ts'] },
      },
    ],
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.d.ts'],
      thresholds: { lines: 80, branches: 80 },
    },
  },
});
