import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { experimental_readRawConfig } from 'wrangler';

const root = new URL('../', import.meta.url);
// Deliberate hard allowlist: real account, host and resource input is unsupported.
const fixtures = {
  staging: {
    worker: 'musasabi-offline-staging',
    database: 'musasabi-fixture-staging',
    databaseId: '00000000-0000-4000-8000-000000000022',
    lunchImagesBucket: 'musasabi-lunch-images-fixture-staging',
    namespace: '22',
  },
  production: {
    worker: 'musasabi-offline-production',
    database: 'musasabi-fixture-production',
    databaseId: '00000000-0000-4000-8000-000000000023',
    lunchImagesBucket: 'musasabi-lunch-images-fixture-production',
    namespace: '23',
  },
};

// One safety contract feeds both the tracked-config comparison and the dry-run.
// Resource identities and emitted artifact paths intentionally differ.
const runtimeContract = {
  compatibility_date: '2026-03-01',
  workers_dev: false,
  preview_urls: false,
  triggers: { crons: ['*/15 * * * *'] },
  assets: {
    binding: 'ASSETS',
    run_worker_first: true,
    not_found_handling: 'single-page-application',
  },
};
const databaseContract = { binding: 'DB', migrations_dir: 'migrations' };
const lunchImagesContract = { binding: 'LUNCH_IMAGES' };
const limiterContract = {
  name: 'API_RATE_LIMITER',
  simple: { limit: 120, period: 60 },
};
const trackedContract = {
  ...runtimeContract,
  $schema: 'node_modules/wrangler/config-schema.json',
  name: 'musasabi-schedule',
  main: 'src/server/index.ts',
  d1_databases: [
    {
      ...databaseContract,
      database_name: 'musasabi-local',
      database_id: '00000000-0000-0000-0000-000000000001',
    },
  ],
  r2_buckets: [
    { ...lunchImagesContract, bucket_name: 'musasabi-lunch-images-local' },
  ],
  ratelimits: [{ ...limiterContract, namespace_id: '1001' }],
};

export function readTrackedConfig() {
  return experimental_readRawConfig(
    {
      config: fileURLToPath(new URL('wrangler.jsonc', root)),
    },
    { useRedirectIfAvailable: false },
  ).rawConfig;
}

export function makeConfig(target, descriptors, paths, tracked) {
  if (!Object.hasOwn(fixtures, target))
    throw new Error('Invalid target; select staging or production.');
  if (!isDeepStrictEqual(descriptors, fixtures))
    throw new Error('Invalid synthetic environment descriptors.');
  if (!isDeepStrictEqual(tracked, trackedContract))
    throw new Error(
      'Unexpected tracked Wrangler configuration; reconcile the delivery safety contract before dry-run.',
    );
  const selected = fixtures[target];
  return {
    ...runtimeContract,
    name: selected.worker,
    main: paths.main,
    assets: { ...runtimeContract.assets, directory: paths.assets },
    d1_databases: [
      {
        ...databaseContract,
        database_id: selected.databaseId,
        database_name: selected.database,
        migrations_dir: paths.migrations,
      },
    ],
    r2_buckets: [
      { ...lunchImagesContract, bucket_name: selected.lunchImagesBucket },
    ],
    ratelimits: [{ ...limiterContract, namespace_id: selected.namespace }],
  };
}

function validate(target) {
  const data = JSON.parse(
    readFileSync(new URL('config/delivery.example.json', root), 'utf8'),
  );
  const paths = Object.fromEntries(
    Object.entries({
      main: 'dist/musasabi_schedule/index.js',
      assets: 'dist/client',
      migrations: databaseContract.migrations_dir,
    }).map(([key, path]) => [key, fileURLToPath(new URL(path, root))]),
  );
  const config = makeConfig(target, data, paths, readTrackedConfig());
  if (
    !statSync(paths.main).isFile() ||
    !statSync(join(paths.assets, 'index.html')).isFile() ||
    !statSync(paths.migrations).isDirectory()
  )
    throw new Error('Missing local build or migration directory.');
  const workspace = mkdtempSync(join(tmpdir(), 'musasabi-delivery-'));
  try {
    const configPath = join(workspace, 'fixture.json');
    writeFileSync(configPath, JSON.stringify(config), {
      flag: 'wx',
      mode: 0o600,
    });
    // The shipped entry point has fixed cloud-inert arguments and a fresh home/cwd.
    // No auth/proxy settings, Process env or project `.dev.vars` are forwarded.
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL('node_modules/wrangler/bin/wrangler.js', root)),
        'deploy',
        '--dry-run',
        '--config',
        configPath,
        '--outdir',
        join(workspace, 'bundle'),
      ],
      {
        cwd: workspace,
        env: {
          PATH: process.env.PATH,
          HOME: workspace,
          TMPDIR: workspace,
          XDG_CONFIG_HOME: workspace,
          WRANGLER_SEND_METRICS: 'false',
        },
        stdio: 'inherit',
      },
    );
    console.log(`OPS-22-CONFIG: ${target} local dry-run only`);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv.length !== 3)
      throw new Error('Specify exactly one synthetic target.');
    validate(process.argv[2]);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Delivery validation failed.',
    );
    process.exitCode = 1;
  }
}
