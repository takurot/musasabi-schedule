import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const root = new URL('../', import.meta.url);
const runtime = {
  main: 'src/backup/index.ts',
  compatibility_date: '2026-03-01',
  workers_dev: false,
  preview_urls: false,
  routes: [],
  logpush: false,
  observability: {
    enabled: false,
    logs: { enabled: false, invocation_logs: false },
    traces: { enabled: false },
  },
  triggers: { crons: ['0 18 * * *'] },
};

function syntheticResources(environment, suffix) {
  return {
    name: `musasabi-backup-fixture-${environment}`,
    vars: {
      D1_ACCOUNT_ID: `000000000000000000000000000000${suffix}`,
      D1_DATABASE_ID: `00000000-0000-4000-8000-0000000000${suffix}`,
      D1_DATABASE_NAME: `musasabi-backup-source-fixture-${environment}`,
    },
    r2_buckets: [
      {
        binding: 'BACKUP_BUCKET',
        bucket_name: `musasabi-backup-bucket-fixture-${environment}`,
      },
    ],
    workflows: [
      {
        binding: 'BACKUP_WORKFLOW',
        name: `musasabi-backup-workflow-fixture-${environment}`,
        class_name: 'D1Backup',
      },
    ],
  };
}

const fixtures = {
  staging: syntheticResources('staging', '31'),
  production: syntheticResources('production', '32'),
};
const trackedContract = {
  ...runtime,
  $schema: 'node_modules/wrangler/config-schema.json',
  name: 'musasabi-backup-fixture',
  env: fixtures,
};

export async function readTrackedBackupConfig() {
  const { experimental_readRawConfig } = await import('wrangler');
  return experimental_readRawConfig(
    { config: fileURLToPath(new URL('wrangler.backup.jsonc', root)) },
    { useRedirectIfAvailable: false },
  ).rawConfig;
}

export function makeBackupConfig(target, tracked) {
  if (!Object.hasOwn(fixtures, target))
    throw new Error(
      'Select one synthetic backup target: staging or production.',
    );
  if (!isDeepStrictEqual(tracked, trackedContract))
    throw new Error(
      'Unexpected tracked backup configuration; reconcile the fixture contract before dry-run.',
    );
  return {
    ...structuredClone(runtime),
    ...structuredClone(fixtures[target]),
    main: fileURLToPath(new URL(runtime.main, root)),
  };
}

async function validate(target) {
  const config = makeBackupConfig(target, await readTrackedBackupConfig());
  const scratch = mkdtempSync(join(tmpdir(), 'musasabi-backup-dry-run-'));
  try {
    const configPath = join(scratch, 'fixture.json');
    writeFileSync(configPath, JSON.stringify(config), {
      mode: 0o600,
      flag: 'wx',
    });
    // Only pinned Wrangler, this generated fixture and a clean environment are used.
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL('node_modules/wrangler/bin/wrangler.js', root)),
        'deploy',
        '--dry-run',
        '--config',
        configPath,
        '--outdir',
        join(scratch, 'bundle'),
      ],
      {
        cwd: scratch,
        env: {
          PATH: process.env.PATH,
          HOME: scratch,
          TMPDIR: scratch,
          XDG_CONFIG_HOME: scratch,
          XDG_CACHE_HOME: scratch,
          WRANGLER_SEND_METRICS: 'false',
        },
        stdio: 'inherit',
      },
    );
    console.log(
      `Backup configuration verified for ${target} in local dry-run.`,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv.length !== 3 || !Object.hasOwn(fixtures, process.argv[2]))
      throw new Error(
        'Specify exactly one synthetic backup target: staging or production.',
      );
    await validate(process.argv[2]);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Backup dry-run failed.',
    );
    process.exitCode = 1;
  }
}
