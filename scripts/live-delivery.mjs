import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { readTrackedConfig } from './verify-delivery.mjs';

const environments = ['staging', 'production'];
const fields = [
  'accountId',
  'database',
  'databaseId',
  'lunchImagesBucket',
  'namespace',
  'worker',
  'workersDev',
];
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const resourceName = /^musasabi-[a-z0-9]+(?:-[a-z0-9]+)*$/;
const fixtureBucket = /^musasabi-lunch-images-(?:local|e2e|fixture-.+)$/;
const exactKeys = (value, keys) =>
  value !== null &&
  typeof value === 'object' &&
  isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
class DeliveryError extends Error {}

/**
 * @typedef {{ id: number, login: string }} GitHubUser
 * @typedef {{
 *   id: number,
 *   name: string,
 *   deployment_branch_policy?: { protected_branches: boolean, custom_branch_policies: boolean },
 *   protection_rules?: { type: string, prevent_self_review?: boolean, reviewers?: unknown[] }[],
 * }} GitHubEnvironment
 * @typedef {{ total_count: number, branch_policies?: { name: string, type: string }[] }} GitHubPolicies
 * @typedef {{
 *   id: number,
 *   run_attempt: number,
 *   event: string,
 *   head_branch: string,
 *   head_sha: string,
 *   actor: GitHubUser,
 *   triggering_actor: GitHubUser,
 * }} GitHubRun
 * @typedef {{ state: string, user: GitHubUser, environments?: Pick<GitHubEnvironment, 'id' | 'name'>[] }} GitHubReview
 */

export async function verifyReleaseProtection(
  environment,
  { repository, token, runId, attempt, sha },
  needsApproval,
  fetcher = fetch,
) {
  const protectionError = new DeliveryError(
    'GitHub Environment protection did not match the release.',
  );
  if (
    !environments.includes(environment) ||
    !/^[\w.-]+\/[\w.-]+$/.test(repository ?? '') ||
    !token
  )
    throw protectionError;

  /**
   * @template T
   * @param {string} path
   * @returns {Promise<T>}
   */
  const get = async (path) => {
    const response = await fetcher(
      `https://api.github.com/repos/${repository}/${path}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!response.ok) throw new Error('GitHub read failed.');
    return /** @type {T} */ (await response.json());
  };
  const environmentPath = `environments/${environment}`;
  /** @type {GitHubEnvironment} */
  let configured;
  try {
    configured = await get(environmentPath);
    if (
      configured?.name !== environment ||
      !Number.isSafeInteger(configured.id) ||
      configured.id <= 0 ||
      configured.deployment_branch_policy?.protected_branches !== false ||
      configured.deployment_branch_policy?.custom_branch_policies !== true ||
      !configured.protection_rules?.some(
        (rule) =>
          rule.type === 'required_reviewers' &&
          rule.prevent_self_review === true &&
          Array.isArray(rule.reviewers) &&
          rule.reviewers.length > 0,
      )
    )
      throw protectionError;
    /** @type {GitHubPolicies} */
    const policies = await get(`${environmentPath}/deployment-branch-policies`);
    if (
      policies?.total_count !== 1 ||
      policies.branch_policies?.length !== 1 ||
      policies.branch_policies[0]?.name !== 'main' ||
      policies.branch_policies[0]?.type !== 'branch'
    )
      throw protectionError;
  } catch {
    throw protectionError;
  }

  if (!needsApproval) return;
  const approvalError = new DeliveryError(
    'Independent approval for this workflow run could not be verified.',
  );
  // Review history is scoped to a run, so require a new dispatch for retries.
  if (
    attempt !== '1' ||
    !/^[1-9]\d*$/.test(runId ?? '') ||
    !/^[a-f0-9]{40}$/.test(sha ?? '')
  )
    throw approvalError;
  try {
    const runPath = `actions/runs/${runId}`;
    /** @type {[GitHubRun, GitHubReview[]]} */
    const [run, reviews] = await Promise.all([
      get(runPath),
      get(`${runPath}/approvals`),
    ]);
    const hasIdentity = (user) =>
      Number.isSafeInteger(user?.id) &&
      user.id > 0 &&
      typeof user.login === 'string' &&
      user.login.length > 0;
    const initiators = [run?.actor, run?.triggering_actor];
    if (
      String(run?.id) !== runId ||
      run.run_attempt !== 1 ||
      run.event !== 'workflow_dispatch' ||
      run.head_branch !== 'main' ||
      run.head_sha !== sha ||
      !initiators.every(hasIdentity) ||
      !reviews.some(
        (review) =>
          review.state === 'approved' &&
          hasIdentity(review.user) &&
          initiators.every(
            (user) =>
              user.id !== review.user.id &&
              user.login.toLowerCase() !== review.user.login.toLowerCase(),
          ) &&
          review.environments?.some(
            (item) => item.id === configured.id && item.name === environment,
          ),
      )
    )
      throw approvalError;
  } catch {
    throw approvalError;
  }
}

export function selectTarget(environment, json) {
  if (!environments.includes(environment))
    throw new DeliveryError('Invalid release target.');
  let targets;
  try {
    targets = JSON.parse(json);
  } catch {
    throw new DeliveryError('Missing or invalid private release target map.');
  }
  if (!exactKeys(targets, environments))
    throw new DeliveryError('Invalid release target map.');
  for (const key of environments) {
    const target = targets[key];
    if (
      !exactKeys(target, fields) ||
      fields.some(
        (field) => field !== 'workersDev' && typeof target[field] !== 'string',
      ) ||
      !/^(?!0+$)[a-f0-9]{32}$/.test(target.accountId) ||
      !uuid.test(target.databaseId) ||
      target.databaseId.startsWith('00000000-') ||
      !/^[1-9]\d*$/.test(target.namespace) ||
      ![target.worker, target.database, target.lunchImagesBucket].every(
        (name) =>
          typeof name === 'string' &&
          name.length <= 63 &&
          resourceName.test(name),
      ) ||
      target.database === 'musasabi-local' ||
      fixtureBucket.test(target.lunchImagesBucket) ||
      target.workersDev !== (key === 'production')
    )
      throw new DeliveryError('Invalid release target fields.');
  }
  if (
    fields.some((field) => targets.staging[field] === targets.production[field])
  )
    throw new DeliveryError(
      'Release targets must use distinct Cloudflare resources.',
    );
  return targets[environment];
}

export function makeLiveConfig(target, artifact) {
  const tracked = readTrackedConfig();
  const limiter = tracked.ratelimits?.[0];
  if (!limiter)
    throw new DeliveryError('Tracked Worker rate limit is missing.');
  return {
    account_id: target.accountId,
    name: target.worker,
    main: join(artifact, 'dist/musasabi_schedule/index.js'),
    compatibility_date: tracked.compatibility_date,
    no_bundle: true,
    workers_dev: target.workersDev,
    preview_urls: false,
    routes: [],
    triggers: tracked.triggers,
    assets: {
      binding: 'ASSETS',
      not_found_handling: 'single-page-application',
      run_worker_first: true,
      directory: join(artifact, 'dist/client'),
    },
    d1_databases: [
      {
        binding: 'DB',
        database_name: target.database,
        database_id: target.databaseId,
        migrations_dir: join(artifact, 'migrations'),
      },
    ],
    r2_buckets: [
      { binding: 'LUNCH_IMAGES', bucket_name: target.lunchImagesBucket },
    ],
    ratelimits: [
      {
        name: 'API_RATE_LIMITER',
        namespace_id: target.namespace,
        simple: limiter.simple,
      },
    ],
  };
}

async function api(target, token, path, fetcher, query) {
  const result = await fetcher(
    `https://api.cloudflare.com/client/v4/accounts/${target.accountId}/${path}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        ...(query ? { 'Content-Type': 'application/json' } : {}),
      },
      method: query ? 'POST' : 'GET',
      body: query ? JSON.stringify(query) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!result.ok) throw new Error('Cloudflare readback failed.');
  const value = await result.json();
  if (value.success !== true) throw new Error('Cloudflare readback failed.');
  return value.result;
}

export async function verifyDatabase(
  target,
  token,
  migrations,
  fetcher = fetch,
) {
  try {
    const path = `d1/database/${target.databaseId}`;
    const db = await api(target, token, path, fetcher);
    if (db?.uuid !== target.databaseId || db?.name !== target.database)
      throw new Error('Wrong database');
    const ledger = await api(target, token, `${path}/query`, fetcher, {
      sql: 'SELECT name FROM d1_migrations ORDER BY id',
    });
    if (
      migrations.length === 0 ||
      !Array.isArray(ledger) ||
      ledger.length !== 1 ||
      ledger[0].success !== true ||
      !Array.isArray(ledger[0].results) ||
      !isDeepStrictEqual(
        ledger[0].results.map((row) => row.name),
        migrations,
      )
    )
      throw new Error('Wrong migration ledger');
  } catch {
    throw new DeliveryError(
      'D1 identity or migration ledger did not match the release.',
    );
  }
}

export async function verifyLunchImagesBucket(target, token, fetcher = fetch) {
  const path = `r2/buckets/${target.lunchImagesBucket}`;
  try {
    const [bucket, managed, custom] = await Promise.all(
      ['', '/domains/managed', '/domains/custom'].map((suffix) =>
        api(target, token, `${path}${suffix}`, fetcher),
      ),
    );
    if (
      bucket?.name === target.lunchImagesBucket &&
      (bucket.jurisdiction === undefined ||
        bucket.jurisdiction === 'default') &&
      managed?.enabled === false &&
      Array.isArray(custom?.domains) &&
      custom.domains.length === 0
    )
      return;
  } catch {
    // Report a safe, resource-specific error without Cloudflare response data.
  }
  throw new DeliveryError(
    'R2 identity or private domains did not match the release.',
  );
}

export async function verifyWorker(target, token, version, fetcher = fetch) {
  const path = `workers/scripts/${target.worker}`;
  const [subdomain, deployed, settings, schedule] = await Promise.all(
    ['subdomain', 'deployments', 'settings', 'schedules'].map((resource) =>
      api(target, token, `${path}/${resource}`, fetcher),
    ),
  );
  const versions = deployed.deployments?.[0]?.versions;
  const database = settings.bindings?.find(
    (binding) => binding.type === 'd1' && binding.name === 'DB',
  );
  const limiterBindings = settings.bindings?.filter(
    (binding) => binding.name === 'API_RATE_LIMITER',
  );
  const limiter = limiterBindings?.[0];
  const r2Bindings = settings.bindings?.filter(
    (binding) =>
      binding.name === 'LUNCH_IMAGES' || binding.type === 'r2_bucket',
  );
  const bucket = r2Bindings?.[0];
  const { ratelimits, triggers } = readTrackedConfig();
  const configuredLimit = ratelimits?.[0];
  if (!configuredLimit || !triggers)
    throw new DeliveryError(
      'Tracked Worker rate limit or schedule is missing.',
    );
  const { limit, period } = configuredLimit.simple;
  if (
    subdomain.enabled !== target.workersDev ||
    subdomain.previews_enabled !== false ||
    versions?.length !== 1 ||
    versions[0].version_id !== version ||
    versions[0].percentage !== 100 ||
    (database?.database_id ?? database?.id) !== target.databaseId ||
    limiterBindings?.length !== 1 ||
    limiter?.type !== 'ratelimit' ||
    limiter?.namespace_id !== target.namespace ||
    limiter?.simple?.limit !== limit ||
    limiter?.simple?.period !== period ||
    r2Bindings?.length !== 1 ||
    bucket?.name !== 'LUNCH_IMAGES' ||
    bucket?.type !== 'r2_bucket' ||
    bucket?.bucket_name !== target.lunchImagesBucket ||
    (bucket.jurisdiction !== undefined && bucket.jurisdiction !== 'default') ||
    !Array.isArray(schedule?.schedules) ||
    !isDeepStrictEqual(
      schedule.schedules.map((entry) => entry?.cron),
      triggers.crons,
    )
  )
    throw new Error(
      'Deployment readback mismatch. Check the deployed Worker before retrying.',
    );
}

/** @param {string[]} args */
async function deploy([environment, artifact, ...extra]) {
  const {
    CLOUDFLARE_API_TOKEN: token,
    GITHUB_SHA: sha,
    MUSASABI_LIVE_TARGETS,
  } = process.env;
  if (
    extra.length ||
    !artifact ||
    !isAbsolute(artifact) ||
    !sha ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !token
  )
    throw new DeliveryError(
      'Expected a release target, verified artifact, source SHA and scoped Cloudflare token.',
    );
  const target = selectTarget(environment, MUSASABI_LIVE_TARGETS);
  const config = makeLiveConfig(target, artifact);
  const sourceSha = readFileSync(join(artifact, 'release-sha'), 'utf8').trim();
  if (
    sourceSha !== sha ||
    !statSync(config.main).isFile() ||
    !statSync(join(config.assets.directory, 'index.html')).isFile()
  )
    throw new DeliveryError('Artifact did not match the approved source.');
  const migrations = readdirSync(config.d1_databases[0].migrations_dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  await verifyDatabase(target, token, migrations);
  await verifyLunchImagesBucket(target, token);

  const workspace = mkdtempSync(join(tmpdir(), 'musasabi-live-'));
  let version;
  try {
    const configPath = join(workspace, 'wrangler.json');
    writeFileSync(configPath, JSON.stringify(config), {
      flag: 'wx',
      mode: 0o600,
    });
    const output = execFileSync(
      process.execPath,
      [
        fileURLToPath(
          new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url),
        ),
        'deploy',
        '--config',
        configPath,
        '--keep-vars',
        '--message',
        `musasabi ${sha}`,
      ],
      {
        cwd: workspace,
        env: {
          PATH: process.env.PATH,
          HOME: workspace,
          TMPDIR: workspace,
          XDG_CONFIG_HOME: workspace,
          CLOUDFLARE_API_TOKEN: token,
          CI: 'true',
          WRANGLER_SEND_METRICS: 'false',
        },
        timeout: 300000,
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
      },
    );
    version = output.match(/Current Version ID:\s+([a-f\d-]+)/)?.[1];
    if (!version || !uuid.test(version))
      throw new Error('No Worker version in response.');
  } catch {
    throw new DeliveryError(
      'Deployment could not be confirmed. Check the Worker status before retrying.',
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
  try {
    await verifyWorker(target, token, version);
    await verifyLunchImagesBucket(target, token);
  } catch {
    throw new DeliveryError(
      'Deployment readback did not pass. Check the Worker status before retrying.',
    );
  }
  console.log(`Verified ${environment} deployment of ${sha}.`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    const [command, environment] = args;
    if (
      args.length === 2 &&
      ['--verify-environment', '--verify-approval'].includes(command)
    ) {
      await verifyReleaseProtection(
        environment,
        {
          repository: process.env.GITHUB_REPOSITORY,
          token: process.env.GITHUB_TOKEN,
          runId: process.env.GITHUB_RUN_ID,
          attempt: process.env.GITHUB_RUN_ATTEMPT,
          sha: process.env.GITHUB_SHA,
        },
        command === '--verify-approval',
      );
    } else {
      await deploy(args);
    }
  } catch (error) {
    console.error(
      error instanceof DeliveryError ? error.message : 'Live delivery failed.',
    );
    process.exitCode = 1;
  }
}
