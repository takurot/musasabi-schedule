import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const release = () => import('../scripts/live-delivery.mjs');
const targets = {
  staging: {
    accountId: '1'.repeat(32),
    worker: 'musasabi-test-stage',
    database: 'musasabi-db-stage',
    databaseId: '11111111-1111-4111-8111-111111111111',
    lunchImagesBucket: 'musasabi-images-stage',
    namespace: '22',
    workersDev: false,
  },
  production: {
    accountId: '2'.repeat(32),
    worker: 'musasabi-test-prod',
    database: 'musasabi-db-prod',
    databaseId: '22222222-2222-4222-8222-222222222222',
    lunchImagesBucket: 'musasabi-images-prod',
    namespace: '23',
    workersDev: true,
  },
};
const payload = '/tmp/musasabi-build-fixture';
const migrations = ['0000_demo.sql', '0001_demo.sql'];

test('only explicit isolated targets select a Worker, DB, R2 bucket and rate limit namespace', async () => {
  const { selectTarget } = await release();
  assert.deepEqual(
    selectTarget('staging', JSON.stringify(targets)),
    targets.staging,
  );
  assert.deepEqual(
    selectTarget('production', JSON.stringify(targets)),
    targets.production,
  );
  for (const target of ['', 'local', 'constructor']) {
    assert.throws(
      () => selectTarget(target, JSON.stringify(targets)),
      /target/i,
    );
  }
  for (const input of [undefined, '', 'bad JSON', '{}']) {
    assert.throws(() => selectTarget('production', input), /target/i);
  }
  for (const key of [
    'accountId',
    'worker',
    'database',
    'databaseId',
    'lunchImagesBucket',
    'namespace',
  ]) {
    const invalid = structuredClone(targets);
    invalid.production[key] = invalid.staging[key];
    assert.throws(
      () => selectTarget('production', JSON.stringify(invalid)),
      /target/i,
    );
  }
  for (const extra of [
    { routes: ['*.test.invalid'] },
    { workersDev: false },
    { namespace: 23 },
    { databaseId: '00000000-0000-0000-0000-000000000001' },
    { database: 'musasabi-local' },
    { lunchImagesBucket: undefined },
    { lunchImagesBucket: 'musasabi-lunch-images-local' },
    { lunchImagesBucket: 'musasabi-lunch-images-e2e' },
    { lunchImagesBucket: 'musasabi-lunch-images-fixture-staging' },
    { lunchImagesBucket: 'musasabi-images/../other' },
  ]) {
    const invalid = {
      ...targets,
      production: { ...targets.production, ...extra },
    };
    assert.throws(
      () => selectTarget('production', JSON.stringify(invalid)),
      /target/i,
    );
  }
});

test('uses built Worker and assets and closes all version URLs', async () => {
  const { makeLiveConfig } = await release();
  for (const [environment, target] of Object.entries(targets)) {
    const config = makeLiveConfig(target, payload);
    assert.equal(config.name, target.worker);
    assert.equal(config.account_id, target.accountId);
    assert.equal(config.main, payload + '/dist/musasabi_schedule/index.js');
    assert.equal(config.no_bundle, true);
    assert.equal(config.assets.directory, payload + '/dist/client');
    assert.equal(config.assets.run_worker_first, true);
    assert.equal(config.workers_dev, environment === 'production');
    assert.equal(config.preview_urls, false);
    assert.deepEqual(config.routes, []);
    assert.equal(config.d1_databases[0].database_id, target.databaseId);
    assert.deepEqual(config.r2_buckets, [
      { binding: 'LUNCH_IMAGES', bucket_name: target.lunchImagesBucket },
    ]);
    assert.equal(config.ratelimits[0].namespace_id, target.namespace);
    assert.deepEqual(config.triggers, { crons: ['*/15 * * * *'] });
  }
});

test('reads D1 metadata and the exact migration ledger before delivery', async () => {
  const { verifyDatabase } = await release();
  const target = targets.production;
  const calls = [];
  const fetchFixture = async (url, options) => {
    calls.push([String(url), options]);
    return Response.json({
      success: true,
      result:
        calls.length === 1
          ? { uuid: target.databaseId, name: target.database }
          : [{ success: true, results: migrations.map((name) => ({ name })) }],
    });
  };
  await verifyDatabase(target, 'fixture-token', migrations, fetchFixture);
  const expected = `https://api.cloudflare.com/client/v4/accounts/${target.accountId}/d1/database/${target.databaseId}`;
  assert.deepEqual(
    calls.map(([url]) => url),
    [expected, expected + '/query'],
  );
  assert.equal(calls[0][1].redirect, 'error');
  assert.equal(calls[1][1].method, 'POST');
  assert.match(
    JSON.parse(calls[1][1].body).sql,
    /^SELECT name FROM d1_migrations/,
  );
});

test('refuses mismatched DB identity, failed ledger reads, missing or extra migrations', async () => {
  const { verifyDatabase } = await release();
  const target = targets.production;
  const metadata = { uuid: target.databaseId, name: target.database };
  /** @type {[typeof metadata, string[] | null][]} */
  const cases = [
    [{ ...metadata, name: 'other' }, migrations],
    [{ ...metadata, uuid: targets.staging.databaseId }, migrations],
    [metadata, []],
    [metadata, migrations.slice(0, 1)],
    [metadata, [...migrations, '0002_unexpected.sql']],
    [metadata, null],
  ];
  for (const [identity, ledger] of cases) {
    let calls = 0;
    const fetchFixture = async () => {
      calls++;
      if (calls === 1)
        return Response.json({ success: true, result: identity });
      if (!ledger) return Response.json({ success: false }, { status: 400 });
      return Response.json({
        success: true,
        result: [{ success: true, results: ledger.map((name) => ({ name })) }],
      });
    };
    await assert.rejects(
      verifyDatabase(target, 'fixture-token', migrations, fetchFixture),
      /D1/i,
    );
    if (identity !== metadata) assert.equal(calls, 1);
  }
});

test('verifies the account-scoped R2 bucket exists and has no public domains', async () => {
  const { verifyLunchImagesBucket } = await release();
  const target = targets.staging;
  const path = `https://api.cloudflare.com/client/v4/accounts/${target.accountId}/r2/buckets/${target.lunchImagesBucket}`;
  const bucket = { name: target.lunchImagesBucket, jurisdiction: 'default' };
  const managed = { enabled: false };
  const custom = { domains: [] };
  const fixture =
    (overrides, calls = []) =>
    async (url, options) => {
      calls.push(url);
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer fixture-token');
      const results = {
        [path]: bucket,
        [`${path}/domains/managed`]: managed,
        [`${path}/domains/custom`]: custom,
        ...overrides,
      };
      assert.ok(Object.hasOwn(results, url));
      const result = results[url];
      if (result instanceof Response) return result;
      return Response.json({ success: true, result });
    };

  const calls = [];
  await verifyLunchImagesBucket(target, 'fixture-token', fixture({}, calls));
  assert.deepEqual(calls.sort(), [
    path,
    `${path}/domains/custom`,
    `${path}/domains/managed`,
  ]);
  for (const override of [
    { [path]: { ...bucket, name: targets.production.lunchImagesBucket } },
    { [path]: { ...bucket, jurisdiction: 'eu' } },
    { [path]: { ...bucket, jurisdiction: null } },
    { [`${path}/domains/managed`]: { enabled: true } },
    { [`${path}/domains/managed`]: {} },
    { [`${path}/domains/custom`]: { domains: [{ enabled: true }] } },
    { [`${path}/domains/custom`]: { domains: [{ enabled: false }] } },
    { [`${path}/domains/custom`]: { domains: null } },
    { [`${path}/domains/custom`]: new Response('', { status: 403 }) },
    {
      [`${path}/domains/custom`]: Response.json({
        success: false,
        result: custom,
      }),
    },
  ]) {
    await assert.rejects(
      verifyLunchImagesBucket(target, 'fixture-token', fixture(override)),
      /R2.*did not match/i,
    );
  }
});

test('confirms active Worker version, URL exposure, D1, R2, rate limit and Cron', async () => {
  const { verifyWorker } = await release();
  const target = targets.production;
  const version = '33333333-3333-4333-8333-333333333333';
  const database = { name: 'DB', type: 'd1', database_id: target.databaseId };
  const bucket = {
    name: 'LUNCH_IMAGES',
    type: 'r2_bucket',
    bucket_name: target.lunchImagesBucket,
  };
  const limiter = {
    name: 'API_RATE_LIMITER',
    type: 'ratelimit',
    namespace_id: target.namespace,
    simple: { limit: 120, period: 60 },
  };
  const state = {
    subdomain: { enabled: true, previews_enabled: false },
    deployments: {
      deployments: [{ versions: [{ version_id: version, percentage: 100 }] }],
    },
    settings: { bindings: [database, limiter, bucket] },
    schedules: {
      schedules: [{ cron: '*/15 * * * *', created_on: '2026-12-01T00:00:00Z' }],
    },
  };
  const endpoints = [];
  const fetchFixture = (overrides) => async (url, options) => {
    const expectedBase = `https://api.cloudflare.com/client/v4/accounts/${target.accountId}/workers/scripts/${target.worker}/`;
    assert.ok(url.startsWith(expectedBase));
    assert.equal(options.method, 'GET');
    const endpoint = url.slice(expectedBase.length);
    assert.ok(Object.hasOwn(state, endpoint));
    endpoints.push(endpoint);
    const result = { ...state, ...overrides }[endpoint];
    if (result instanceof Response) return result;
    return Response.json({
      success: true,
      result,
    });
  };
  await verifyWorker(target, 'fixture-token', version, fetchFixture());
  assert.deepEqual(endpoints.sort(), [
    'deployments',
    'schedules',
    'settings',
    'subdomain',
  ]);
  for (const override of [
    { subdomain: { ...state.subdomain, previews_enabled: true } },
    {
      deployments: {
        deployments: [{ versions: [{ version_id: version, percentage: 50 }] }],
      },
    },
    {
      settings: {
        bindings: [
          { ...database, database_id: targets.staging.databaseId },
          limiter,
          bucket,
        ],
      },
    },
    { settings: { bindings: [database, bucket] } },
    {
      settings: {
        bindings: [database, { ...limiter, type: 'plain_text' }, bucket],
      },
    },
    {
      settings: {
        bindings: [
          database,
          limiter,
          { ...limiter, type: 'plain_text' },
          bucket,
        ],
      },
    },
    ...[
      { namespace_id: targets.staging.namespace },
      { simple: undefined },
      { simple: { ...limiter.simple, limit: 121 } },
      { simple: { ...limiter.simple, period: 10 } },
    ].map((wrongLimiter) => ({
      settings: {
        bindings: [database, { ...limiter, ...wrongLimiter }, bucket],
      },
    })),
    { settings: { bindings: [database, limiter] } },
    ...[
      [{ ...bucket, bucket_name: targets.staging.lunchImagesBucket }],
      [{ ...bucket, type: 'plain_text' }],
      [{ ...bucket, jurisdiction: 'eu' }],
      [{ ...bucket, jurisdiction: null }],
      [bucket, { name: 'ANOTHER_BUCKET', type: 'r2_bucket' }],
      [bucket, { name: bucket.name, type: 'plain_text' }],
    ].map((bindings) => ({
      settings: { bindings: [database, limiter, ...bindings] },
    })),
    { schedules: {} },
    { schedules: { schedules: [] } },
    { schedules: { schedules: ['*/15 * * * *'] } },
    { schedules: { schedules: [{ cron: '*/5 * * * *' }] } },
    {
      schedules: {
        schedules: [...state.schedules.schedules, { cron: '0 0 * * *' }],
      },
    },
  ]) {
    await assert.rejects(
      verifyWorker(target, 'fixture-token', version, fetchFixture(override)),
      /readback mismatch/i,
    );
  }
  await assert.rejects(
    verifyWorker(
      target,
      'fixture-token',
      version,
      fetchFixture({
        schedules: new Response('', { status: 403 }),
      }),
    ),
    /Cloudflare readback failed/i,
  );
});

test('manual release verifies artifact and SHA before environment secrets reach deploy', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/release.yml', import.meta.url),
    'utf8',
  );
  assert.match(workflow, /on:\s+workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^ {2}(push|pull_request|workflow_run):/m);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /inputs\.expected_sha == github\.sha/);
  const [build, deploy] = workflow.split(/^ {2}deploy:/m);
  for (const job of [build, deploy]) {
    assert.match(
      job,
      /- uses: actions\/setup-node@[a-f0-9]{40}\n {8}with:\n {10}node-version-file: \.node-version\n {10}package-manager-cache: false\n/,
    );
  }
  assert.ok(deploy, 'live delivery has a distinct deploy job');
  assert.doesNotMatch(build, /secrets\./);
  assert.match(build, /actions: read/);
  assert.match(build, /scripts\/live-delivery\.mjs --verify-environment/);
  assert.match(
    build,
    /RELEASE_TARGET: \$\{\{ inputs\.target \}\}\n\s+run: node scripts\/verify-delivery\.mjs "\$RELEASE_TARGET"/,
  );
  assert.match(deploy, /artifact-ids:[^\n]*\n\s+merge-multiple: true/);
  assert.match(deploy, /scripts\/live-delivery\.mjs --verify-approval/);
  assert.ok(
    deploy.indexOf('--verify-approval') <
      deploy.indexOf('secrets.CLOUDFLARE_API_TOKEN'),
  );
  assert.match(deploy, /environment: \$\{\{ inputs\.target \}\}/);
  assert.ok(
    deploy.indexOf('sha256sum --check') <
      deploy.indexOf('scripts/live-delivery.mjs'),
  );
  assert.match(
    deploy,
    /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/,
  );
  assert.doesNotMatch(workflow, /migrations apply/);
});

const environment = {
  id: 42,
  name: 'production',
  protection_rules: [
    {
      type: 'required_reviewers',
      prevent_self_review: true,
      reviewers: [{ type: 'User', reviewer: { id: 8, login: 'reviewer' } }],
    },
  ],
  deployment_branch_policy: {
    protected_branches: false,
    custom_branch_policies: true,
  },
};
const branchPolicies = {
  total_count: 1,
  branch_policies: [{ name: 'main', type: 'branch' }],
};
const run = {
  id: 100,
  run_attempt: 1,
  head_branch: 'main',
  head_sha: 'a'.repeat(40),
  event: 'workflow_dispatch',
  actor: { id: 1, login: 'initiator' },
  triggering_actor: { id: 2, login: 'dispatcher' },
};
const approval = {
  state: 'approved',
  user: { id: 8, login: 'reviewer' },
  environments: [{ id: environment.id, name: environment.name }],
};
const context = {
  repository: 'owner/repo',
  token: 'fixture-token',
  runId: String(run.id),
  attempt: '1',
  sha: run.head_sha,
};

function githubFixture(overrides = {}) {
  const results = {
    'environments/production': environment,
    'environments/production/deployment-branch-policies': branchPolicies,
    'actions/runs/100': run,
    'actions/runs/100/approvals': [approval],
    ...overrides,
  };
  const calls = [];
  const fetcher = async (url, options) => {
    const base = 'https://api.github.com/repos/owner/repo/';
    assert.ok(String(url).startsWith(base));
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    const endpoint = String(url).slice(base.length);
    calls.push(endpoint);
    return Object.hasOwn(results, endpoint) && results[endpoint] !== null
      ? Response.json(results[endpoint])
      : Response.json({}, { status: 404 });
  };
  return { calls, fetcher };
}

test('requires a precreated protected Environment before the deploy job can start', async () => {
  const { verifyReleaseProtection } = await release();
  const { calls, fetcher } = githubFixture();
  await verifyReleaseProtection('production', context, false, fetcher);
  assert.deepEqual(calls, [
    'environments/production',
    'environments/production/deployment-branch-policies',
  ]);
  for (const override of [
    { 'environments/production': null },
    { 'environments/production': { ...environment, protection_rules: [] } },
    {
      'environments/production': {
        ...environment,
        protection_rules: [
          { ...environment.protection_rules[0], prevent_self_review: false },
        ],
      },
    },
    {
      'environments/production': {
        ...environment,
        deployment_branch_policy: null,
      },
    },
    {
      'environments/production/deployment-branch-policies': {
        ...branchPolicies,
        total_count: 2,
      },
    },
    {
      'environments/production/deployment-branch-policies': {
        total_count: 1,
        branch_policies: [{ name: 'main', type: 'tag' }],
      },
    },
  ]) {
    await assert.rejects(
      verifyReleaseProtection(
        'production',
        context,
        false,
        githubFixture(override).fetcher,
      ),
      /Environment/i,
    );
  }
});

test('requires current-run approval for the selected Environment from an independent user', async () => {
  const { verifyReleaseProtection } = await release();
  await verifyReleaseProtection(
    'production',
    context,
    true,
    githubFixture().fetcher,
  );
  for (const override of [
    { 'actions/runs/100/approvals': [] },
    { 'actions/runs/100/approvals': [{ ...approval, state: 'pending' }] },
    { 'actions/runs/100/approvals': [{ ...approval, user: run.actor }] },
    {
      'actions/runs/100/approvals': [
        { ...approval, user: { ...run.triggering_actor, login: 'Dispatcher' } },
      ],
    },
    {
      'actions/runs/100/approvals': [
        { ...approval, environments: [{ id: 123, name: 'production' }] },
      ],
    },
    {
      'actions/runs/100/approvals': [
        {
          ...approval,
          environments: [{ id: environment.id, name: 'staging' }],
        },
      ],
    },
    { 'actions/runs/100': { ...run, head_sha: 'b'.repeat(40) } },
    { 'actions/runs/100': { ...run, triggering_actor: null } },
  ]) {
    await assert.rejects(
      verifyReleaseProtection(
        'production',
        context,
        true,
        githubFixture(override).fetcher,
      ),
      /approval/i,
    );
  }
  await assert.rejects(
    verifyReleaseProtection(
      'production',
      { ...context, attempt: '2' },
      true,
      githubFixture().fetcher,
    ),
    /approval/i,
  );
});
