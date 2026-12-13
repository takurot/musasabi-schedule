import { builtinModules } from 'node:module';
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import jsxA11y from 'eslint-plugin-jsx-a11y-x';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      'dist/**',
      'coverage/**',
      'node_modules/**',
      'test-results/**',
      'playwright-report/**',
      '.wrangler/**',
      'worker-configuration.d.ts',
      'src/client/styles/musasabi*',
    ],
  },
  { files: ['**/*.{js,mjs}'], extends: [js.configs.recommended] },
  {
    files: ['eslint.config.mjs', 'scripts/*.{js,mjs}', 'tests/*.test.mjs'],
    ignores: ['scripts/pwa-service-worker.js'],
    languageOptions: { globals: globals.nodeBuiltin },
  },
  {
    files: ['scripts/pwa-service-worker.js'],
    languageOptions: {
      globals: {
        ...globals.serviceworker,
        ASSET_PATHS: 'readonly',
        CACHE_NAME: 'readonly',
      },
      sourceType: 'script',
    },
  },
  { files: ['**/*.{ts,tsx}'], extends: tseslint.configs.recommended },
  {
    files: ['src/client/**/*.tsx'],
    extends: [jsxA11y.configs.recommended],
    plugins: {
      'react-hooks': { meta: reactHooks.meta, rules: reactHooks.rules },
    },
    rules: {
      // Tailwind removes list markers, which otherwise hides list semantics in Safari.
      'jsx-a11y-x/no-redundant-roles': ['error', { ul: ['list'] }],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'tests/e2e/worker.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: builtinModules,
          patterns: [
            {
              group: ['node:*'],
              message: 'Node APIs are unavailable at runtime.',
            },
          ],
        },
      ],
    },
  },
);
