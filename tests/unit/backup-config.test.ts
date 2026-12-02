import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import {
  makeBackupConfig,
  readTrackedBackupConfig,
} from '../../scripts/verify-backup.mjs';

it('selects separate synthetic resources for the dedicated route-free worker', async () => {
  const tracked = await readTrackedBackupConfig();
  const staging = makeBackupConfig('staging', tracked);
  const production = makeBackupConfig('production', tracked);
  expect(tracked.main).toBe('src/backup/index.ts');
  expect(tracked.triggers).toEqual({ crons: ['0 18 * * *'] });
  for (const [environment, config] of Object.entries({ staging, production })) {
    expect(config.main).toBe(
      fileURLToPath(new URL('../../src/backup/index.ts', import.meta.url)),
    );
    expect(config).toMatchObject({
      name: `musasabi-backup-fixture-${environment}`,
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
    });
    expect(Object.keys(config.vars).sort()).toEqual([
      'D1_ACCOUNT_ID',
      'D1_DATABASE_ID',
      'D1_DATABASE_NAME',
    ]);
    expect(config).not.toHaveProperty('account_id');
    expect(config).not.toHaveProperty('assets');
    expect(config).not.toHaveProperty('env');
  }
  for (const key of [
    'D1_ACCOUNT_ID',
    'D1_DATABASE_ID',
    'D1_DATABASE_NAME',
  ] as const) {
    expect(staging.vars[key]).not.toBe(production.vars[key]);
  }
});

it('refuses extra bindings, release credentials, routes, or scheduling changes in a tracked fixture', async () => {
  const tracked = await readTrackedBackupConfig();
  for (const mutate of [
    (x: typeof tracked) => Object.assign(x, { account_id: '0'.repeat(32) }),
    (x: typeof tracked) =>
      Object.assign(x, { route: 'https://example.invalid/*' }),
    (x: typeof tracked) => {
      x.routes.push({
        pattern: 'example.invalid/*',
        zone_name: 'example.invalid',
      });
    },
    (x: typeof tracked) => {
      x.workers_dev = true;
    },
    (x: typeof tracked) => {
      x.preview_urls = true;
    },
    (x: typeof tracked) => Object.assign(x, { logpush: true }),
    (x: typeof tracked) => Reflect.deleteProperty(x, 'observability'),
    (x: typeof tracked) => Object.assign(x.observability, { enabled: true }),
    (x: typeof tracked) =>
      Object.assign(x.observability.logs, { enabled: true }),
    (x: typeof tracked) =>
      Object.assign(x.observability.logs, { invocation_logs: true }),
    (x: typeof tracked) =>
      Object.assign(x.observability.traces, { enabled: true }),
    (x: typeof tracked) => {
      x.main = 'src/server/index.ts';
    },
    (x: typeof tracked) => {
      x.triggers.crons = [];
    },
    (x: typeof tracked) => {
      x.triggers.crons[0] = '0 3 * * *';
    },
    (x: typeof tracked) => {
      x.triggers.crons.push('*/15 * * * *');
    },
    (x: typeof tracked) => Object.assign(x.env.staging, { routes: [] }),
    (x: typeof tracked) =>
      Object.assign(x.env.staging.vars, {
        D1_BACKUP_API_TOKEN: 'fixture-only',
      }),
    (x: typeof tracked) =>
      Object.assign(x.env.production.vars, { EXTRA: 'fixture-only' }),
    (x: typeof tracked) =>
      Object.assign(x.env.staging.workflows[0], { schedules: ['0 18 * * *'] }),
    (x: typeof tracked) =>
      Object.assign(x.env.staging.workflows[0], {
        script_name: 'different-worker',
      }),
    (x: typeof tracked) =>
      Object.assign(x.env.staging.r2_buckets[0], { remote: true }),
    (x: typeof tracked) => {
      x.env.staging.r2_buckets[0].bucket_name = 'musasabi-lunch-images-local';
    },
    (x: typeof tracked) => {
      x.env.staging.workflows[0].class_name = 'WrongClass';
    },
  ]) {
    const invalid = structuredClone(tracked);
    mutate(invalid);
    expect(() => makeBackupConfig('staging', invalid)).toThrow(
      /tracked backup/i,
    );
  }
});

it('validates both environments and refuses swapped or shared identities', async () => {
  const tracked = await readTrackedBackupConfig();
  for (const mutate of [
    (x: typeof tracked) => {
      [x.env.staging, x.env.production] = [x.env.production, x.env.staging];
    },
    (x: typeof tracked) => {
      x.env.production.name = x.env.staging.name;
    },
    (x: typeof tracked) => {
      x.env.production.vars = x.env.staging.vars;
    },
    (x: typeof tracked) => {
      x.env.production.r2_buckets = x.env.staging.r2_buckets;
    },
    (x: typeof tracked) => {
      x.env.production.workflows = x.env.staging.workflows;
    },
    (x: typeof tracked) => Reflect.deleteProperty(x.env, 'production'),
    (x: typeof tracked) => Object.assign(x.env, { local: x.env.staging }),
  ]) {
    const invalid = structuredClone(tracked);
    mutate(invalid);
    expect(() => makeBackupConfig('staging', invalid)).toThrow(
      /tracked backup/i,
    );
  }
});

it('rejects target fallbacks and any additional CLI arguments before invoking Wrangler', async () => {
  const tracked = await readTrackedBackupConfig();
  for (const target of ['', 'constructor', 'local', 'PRODUCTION']) {
    expect(() => makeBackupConfig(target, tracked)).toThrow(/target/i);
  }
  const cli = fileURLToPath(
    new URL('../../scripts/verify-backup.mjs', import.meta.url),
  );
  for (const args of [
    [],
    ['staging', '--remote'],
    ['production', '--config', 'elsewhere.json'],
  ]) {
    const result = spawnSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/synthetic backup target/i);
  }
});
