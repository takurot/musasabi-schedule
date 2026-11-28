import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
// Deliberate hard allowlist: real account, host and resource input is unsupported.
const fixtures = {
  staging: {
    worker: 'musasabi-offline-staging',
    database: 'musasabi-fixture-staging',
    databaseId: '00000000-0000-4000-8000-000000000022',
    namespace: '22',
  },
  production: {
    worker: 'musasabi-offline-production',
    database: 'musasabi-fixture-production',
    databaseId: '00000000-0000-4000-8000-000000000023',
    namespace: '23',
  },
};

export function makeConfig(target, descriptors, paths) {
  if (!Object.hasOwn(fixtures, target))
    throw new Error('Invalid target; select staging or production.');
  if (!isDeepStrictEqual(descriptors, fixtures))
    throw new Error('Invalid synthetic environment descriptors.');
  const selected = fixtures[target];
  return {
    name: selected.worker,
    main: paths.main,
    compatibility_date: '2026-03-01',
    workers_dev: false,
    preview_urls: false,
    assets: {
      directory: paths.assets,
      binding: 'ASSETS',
      run_worker_first: true,
      not_found_handling: 'single-page-application',
    },
    d1_databases: [
      {
        binding: 'DB',
        database_id: selected.databaseId,
        database_name: selected.database,
        migrations_dir: paths.migrations,
      },
    ],
    ratelimits: [
      {
        name: 'API_RATE_LIMITER',
        namespace_id: selected.namespace,
        simple: { limit: 120, period: 60 },
      },
    ],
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
      migrations: 'migrations',
    }).map(([key, path]) => [key, fileURLToPath(new URL(path, root))]),
  );
  const config = makeConfig(target, data, paths);
  if (
    !statSync(paths.main).isFile() ||
    !statSync(join(paths.assets, 'index.html')).isFile() ||
    !statSync(paths.migrations).isDirectory()
  )
    throw new Error('Missing local build or migration directory.');
  const workspace = mkdtempSync(join(tmpdir(), 'musasabi-delivery-'));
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
  console.log(
    `OPS-22-CONFIG: ${target} local dry-run only; scratch dir: ${workspace}`,
  );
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
