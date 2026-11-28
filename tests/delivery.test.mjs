import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const verifier = () => import('../scripts/verify-delivery.mjs');

test('only a manually dispatched, read-only, validation-only workflow exists', async () => {
  const workflow = await read('.github/workflows/deploy.yml');
  const tokens = workflow
    .split('\n')
    .filter((line) => line.trim() && !line.trimStart().startsWith('#'));
  assert.deepEqual(tokens, [
    'name: Validate delivery configuration (no deploy)',
    'on:',
    '  workflow_dispatch:',
    '    inputs:',
    '      target:',
    '        description: Synthetic environment to validate (no cloud access)',
    '        required: true',
    '        type: choice',
    '        options:',
    '          - staging',
    '          - production',
    'permissions:',
    '  contents: read',
    'jobs:',
    '  verify:',
    '    runs-on: ubuntu-latest',
    '    timeout-minutes: 10',
    '    env:',
    "      WRANGLER_SEND_METRICS: 'false'",
    '      DELIVERY_TARGET: ${{ inputs.target }}',
    '    steps:',
    '      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683',
    '        with:',
    '          persist-credentials: false',
    '      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
    '        with:',
    '          node-version-file: .node-version',
    '      - run: npm ci',
    '      - run: node --test tests/delivery.test.mjs',
    '      - run: npm run build',
    '      - run: node scripts/verify-delivery.mjs "$DELIVERY_TARGET"',
  ]);
});

const fixture = async () =>
  JSON.parse(await read('config/delivery.example.json'));

test('the CLI rejects config or remote overrides before invoking Wrangler', () => {
  const entry = fileURLToPath(new URL('scripts/verify-delivery.mjs', root));
  for (const args of [
    [],
    ['staging', '--remote'],
    ['production', '--config', 'elsewhere.json'],
    ['false'],
  ]) {
    const run = spawnSync(process.execPath, [entry, ...args], {
      encoding: 'utf8',
    });
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /target/i);
  }
});

test('validates distinct synthetic environments and produces no public route', async () => {
  const { makeConfig } = await verifier();
  const data = await fixture();
  const paths = {
    main: '/fixture/worker.js',
    assets: '/fixture/assets',
    migrations: '/fixture/migrations',
  };
  const stage = makeConfig('staging', data, paths);
  const prod = makeConfig('production', data, paths);
  for (const config of [stage, prod]) {
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assert.equal(config.assets.run_worker_first, true);
    assert.equal(config.main, paths.main);
    assert.equal(config.d1_databases[0].binding, 'DB');
    assert.equal(config.ratelimits[0].name, 'API_RATE_LIMITER');
    assert.ok(!('routes' in config));
    assert.ok(!('account_id' in config));
    assert.ok(!('vars' in config));
  }
  assert.notEqual(stage.name, prod.name);
  assert.notEqual(
    stage.d1_databases[0].database_id,
    prod.d1_databases[0].database_id,
  );
  assert.notEqual(
    stage.ratelimits[0].namespace_id,
    prod.ratelimits[0].namespace_id,
  );
});

test('fails closed on wrong target, swapped records, next-best fallback or extra keys', async () => {
  const { makeConfig } = await verifier();
  const paths = {
    main: '/fixture/worker.js',
    assets: '/fixture/assets',
    migrations: '/fixture/migrations',
  };
  const data = await fixture();
  for (const input of [undefined, '', '--remote', 'PRODUCTION', 'local']) {
    assert.throws(() => makeConfig(input, data, paths), /target/i);
  }
  for (const mutate of [
    (input) => {
      delete input.production;
    },
    (input) => {
      [input.production, input.staging] = [input.staging, input.production];
    },
    (input) => {
      input.production.databaseId = input.staging.databaseId;
    },
    (input) => {
      input.production.databaseId = '00000000-0000-0000-0000-000000000001';
    },
    (input) => {
      input.production.databaseId = '10000000-1111-4222-8333-012345678999';
    },
    (input) => {
      input.production.namespace = input.staging.namespace;
    },
    (input) => {
      input.production.routes = ['*.example.invalid'];
    },
    (input) => {
      input.production.remote = true;
    },
  ]) {
    const invalid = structuredClone(data);
    mutate(invalid);
    assert.throws(() => makeConfig('staging', invalid, paths), /synthetic/i);
  }
});
