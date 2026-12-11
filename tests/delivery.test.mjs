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
    '      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    '        with:',
    '          persist-credentials: false',
    '      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
    '        with:',
    '          node-version-file: .node-version',
    '          package-manager-cache: false',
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

const paths = {
  main: '/fixture/worker.js',
  assets: '/fixture/assets',
  migrations: '/fixture/migrations',
};

test('validates distinct synthetic environments and produces no public route', async () => {
  const { makeConfig, readTrackedConfig } = await verifier();
  const data = await fixture();
  const tracked = readTrackedConfig();
  const stage = makeConfig('staging', data, paths, tracked);
  const prod = makeConfig('production', data, paths, tracked);
  assert.deepEqual(tracked.triggers, { crons: ['*/15 * * * *'] });
  for (const config of [stage, prod]) {
    assert.equal(config.workers_dev, false);
    assert.equal(config.preview_urls, false);
    assert.equal(config.assets.run_worker_first, true);
    assert.equal(config.main, paths.main);
    assert.equal(config.d1_databases[0].binding, 'DB');
    assert.equal(config.ratelimits[0].name, 'API_RATE_LIMITER');
    assert.deepEqual(config.triggers, { crons: ['*/15 * * * *'] });
    assert.ok(!('routes' in config));
    assert.ok(!('account_id' in config));
    assert.ok(!('vars' in config));
  }
  assert.notEqual(stage.name, prod.name);
  assert.deepEqual(tracked.r2_buckets, [
    { binding: 'LUNCH_IMAGES', bucket_name: 'musasabi-lunch-images-local' },
  ]);
  for (const [environment, config] of Object.entries({
    staging: stage,
    production: prod,
  })) {
    assert.deepEqual(config.r2_buckets, [
      {
        binding: 'LUNCH_IMAGES',
        bucket_name: `musasabi-lunch-images-fixture-${environment}`,
      },
    ]);
  }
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
  const { makeConfig, readTrackedConfig } = await verifier();
  const tracked = readTrackedConfig();
  const data = await fixture();
  for (const input of [undefined, '', '--remote', 'PRODUCTION', 'local']) {
    assert.throws(() => makeConfig(input, data, paths, tracked), /target/i);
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
      input.production.lunchImagesBucket = input.staging.lunchImagesBucket;
    },
    (input) => {
      input.production.lunchImagesBucket = 'musasabi-lunch-images-local';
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
    assert.throws(
      () => makeConfig('staging', invalid, paths, tracked),
      /synthetic/i,
    );
  }
});

test('rejects drift in the tracked runtime config rather than validating the fixtures alone', async () => {
  const { makeConfig, readTrackedConfig } = await verifier();
  const tracked = readTrackedConfig();
  const data = await fixture();
  assert.doesNotThrow(() => makeConfig('production', data, paths, tracked));
  for (const mutate of [
    (x) => {
      x.assets.binding = 'WRONG_ASSETS';
    },
    (x) => {
      x.assets.run_worker_first = false;
    },
    (x) => {
      x.assets.not_found_handling = 'none';
    },
    (x) => {
      x.d1_databases[0].binding = 'WRONG_DB';
    },
    (x) => {
      x.d1_databases[0].migrations_dir = 'other-migrations';
    },
    (x) => {
      x.d1_databases[0].remote = true;
    },
    (x) => {
      x.r2_buckets[0].remote = true;
    },
    (x) => {
      x.r2_buckets[0].binding = 'WRONG_BUCKET';
    },
    (x) => {
      delete x.triggers;
    },
    (x) => {
      x.triggers = { crons: [] };
    },
    (x) => {
      x.triggers = { crons: ['*/5 * * * *'] };
    },
    (x) => {
      x.triggers = { crons: ['*/15 * * * *', '0 0 * * *'] };
    },
    (x) => {
      x.ratelimits[0].name = 'WRONG_LIMITER';
    },
    (x) => {
      x.ratelimits[0].simple.limit = 999;
    },
    (x) => {
      x.main = 'other.js';
    },
    (x) => {
      x.compatibility_date = '2026-06-01';
    },
    (x) => {
      x.workers_dev = true;
    },
    (x) => {
      x.preview_urls = true;
    },
    (x) => {
      x.routes = [];
    },
    (x) => {
      x.env = {};
    },
  ]) {
    const drift = structuredClone(tracked);
    mutate(drift);
    assert.throws(
      () => makeConfig('production', data, paths, drift),
      /tracked wrangler configuration/i,
    );
  }
});
