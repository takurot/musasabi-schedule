import tseslint from 'typescript-eslint';

export default tseslint.config(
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
  { files: ['**/*.{ts,tsx}'], extends: tseslint.configs.recommended },
);
