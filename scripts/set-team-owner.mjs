import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { loginNamePattern } from '../src/server/security/password.ts';
import { cloudflareRequest, verifiedRemoteD1 } from './verified-remote-d1.mjs';

const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}\p{Cs}]+$/u);
const ownership = z
  .strictObject({
    teamId: z.string().regex(/^[-_a-zA-Z0-9]{1,80}$/),
    teamName: z.string().min(1).max(240),
    accountId: z.uuid(),
    loginName: z.string().regex(loginNamePattern),
    expectedOwnerId: z.uuid().nullable(),
    operator: label,
    approval: label,
    bootstrap: z.boolean().default(false),
  })
  .refine(
    ({ accountId, expectedOwnerId, bootstrap }) =>
      accountId !== expectedOwnerId && (!bootstrap || expectedOwnerId === null),
  );

const target = `FROM teams t JOIN account_team_memberships m ON m.team_id=t.id
  JOIN personal_accounts a ON a.id=m.account_id
  JOIN team_logins l ON l.id=m.login_id AND l.team_id=t.id
  WHERE t.id=? AND t.name=? AND a.id=? AND a.login_name=?`;

const noOtherAdmin = `NOT EXISTS (
  SELECT 1 FROM account_team_memberships m2 JOIN team_logins l2 ON l2.id=m2.login_id
  WHERE m2.team_id=t.id AND l2.role='admin' AND m2.account_id IS NOT nullif(?, '')
)`;

function ownerOperation({ bootstrap, expectedOwnerId }) {
  if (bootstrap)
    return {
      action: 'team_membership.bootstrap_admin',
      eligible: `l.role='general' AND t.shared_login_disabled_at IS NULL AND ${noOtherAdmin}
        AND EXISTS (SELECT 1 FROM team_logins WHERE team_id=t.id AND role='admin')
        AND NOT EXISTS (
          SELECT 1 FROM team_logins shared JOIN teams st ON st.id=shared.team_id
          WHERE shared.login_name=a.login_name AND st.shared_login_disabled_at IS NULL
        )`,
      bindings: [''],
    };
  return {
    action:
      expectedOwnerId === null
        ? 'team_membership.owner_setup'
        : 'team_membership.owner_recover',
    eligible: `(l.role='admin' OR (nullif(?, '') IS NOT NULL AND l.role='general' AND ${noOtherAdmin}))`,
    bindings: [expectedOwnerId ?? '', expectedOwnerId ?? ''],
  };
}

export async function applyOwnership(db, change) {
  const input = ownership.parse(change);
  const {
    teamId,
    teamName,
    accountId,
    loginName,
    expectedOwnerId,
    operator,
    approval,
    bootstrap,
  } = input;
  const audit = crypto.randomUUID();
  const marker = 'EXISTS (SELECT 1 FROM audit_logs WHERE id=?)';
  const affectedSessions = `account_id IN (?,?) AND login_id IN (SELECT id FROM team_logins WHERE team_id=?)`;
  const { action, eligible, bindings } = ownerOperation(input);
  const nextOwner = bootstrap ? null : accountId;
  const recorded = await db.batch([
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at)
       SELECT ?,t.id,l.id,?,?,'team_membership',a.id,json_object('ownerAccountId',?,'targetRole',l.role),?,? ${target}
       AND (SELECT account_id FROM team_owners WHERE team_id=t.id) IS ? AND ${eligible}`,
      )
      .bind(
        audit,
        '運用担当 ' + operator,
        action,
        expectedOwnerId,
        JSON.stringify({
          ownerAccountId: nextOwner,
          targetRole: 'admin',
          approval,
        }),
        new Date().toISOString(),
        teamId,
        teamName,
        accountId,
        loginName,
        expectedOwnerId,
        ...bindings,
      ),
    ...(bootstrap
      ? []
      : [
          db
            .prepare(
              `INSERT INTO team_owners(team_id,account_id) SELECT ?,? WHERE ${marker}
        ON CONFLICT(team_id) DO UPDATE SET account_id=excluded.account_id`,
            )
            .bind(teamId, accountId, audit),
        ]),
    db
      .prepare(
        `UPDATE account_team_memberships SET revision=?,
          login_id=CASE WHEN account_id=? THEN (SELECT id FROM team_logins WHERE team_id=? AND role='admin') ELSE login_id END
          WHERE team_id=? AND account_id IN (?,?) AND ${marker}`,
      )
      .bind(
        crypto.randomUUID(),
        accountId,
        teamId,
        teamId,
        accountId,
        expectedOwnerId,
        audit,
      ),
    db
      .prepare(
        `SELECT CASE WHEN changes()!=? AND ${marker} THEN json('invalid') END`,
      )
      .bind(expectedOwnerId === null ? 1 : 2, audit),
    db
      .prepare(`DELETE FROM sessions WHERE ${affectedSessions} AND ${marker}`)
      .bind(accountId, expectedOwnerId, teamId, audit),
    db
      .prepare(
        `SELECT CASE WHEN ${marker} AND (
        EXISTS (SELECT 1 FROM sessions WHERE ${affectedSessions})
        OR (SELECT account_id FROM team_owners WHERE team_id=?) IS NOT ?
      ) THEN json('invalid') END`,
      )
      .bind(audit, accountId, expectedOwnerId, teamId, teamId, nextOwner),
    db.prepare('SELECT id FROM audit_logs WHERE id=?').bind(audit),
  ]);
  return recorded.at(-1).results.length === 1 ? audit : null;
}

export async function readOwnershipStatus(query, change, audit) {
  const input = ownership.parse(change);
  const { action, eligible, bindings } = ownerOperation(input);
  const results = await query(
    `SELECT (SELECT account_id FROM team_owners WHERE team_id=t.id) AS owner, l.role, ${eligible} AS eligible,
       EXISTS (SELECT 1 FROM audit_logs
         WHERE team_id=t.id AND entity_id=a.id AND entity_type='team_membership'
           AND action=? AND operator_name=? AND (?='' OR id=?)
           AND json_extract(before_json,'$.ownerAccountId') IS nullif(?, '')
           AND json_extract(after_json,'$.approval')=?
       ) AS audited ${target}`,
    [
      ...bindings,
      action,
      '運用担当 ' + input.operator,
      audit ?? '',
      audit ?? '',
      input.expectedOwnerId ?? '',
      input.approval,
      input.teamId,
      input.teamName,
      input.accountId,
      input.loginName,
    ],
  );
  const row = results[0]?.results?.[0];
  if (results.length !== 1 || !results[0].success || !row)
    throw new Error('Team and candidate account not verified');
  if (
    row.role === 'admin' &&
    row.audited === 1 &&
    (input.bootstrap || row.owner === input.accountId)
  )
    return 'confirmed';
  if (row.owner === input.expectedOwnerId && row.eligible === 1)
    return 'pending';
  return 'changed';
}

async function run(args) {
  const [action, approvalFile, ...extra] = args;
  if (
    !['status', 'apply'].includes(action) ||
    extra.length ||
    !approvalFile ||
    !isAbsolute(approvalFile)
  )
    throw new Error('Invalid invocation');
  const approved = JSON.parse(await readFile(approvalFile, 'utf8'));
  const { database: approvedDatabase, ...change } = approved;
  const input = ownership.parse(change);
  const query = await verifiedRemoteD1(approvedDatabase);
  if (action === 'status') {
    process.stdout.write(
      JSON.stringify({ state: await readOwnershipStatus(query, input) }) + '\n',
    );
    return;
  }
  if (
    process.env.CLOUDFLARE_API_BASE_URL ||
    process.env.CF_API_BASE_URL ||
    (process.env.WRANGLER_API_ENVIRONMENT &&
      process.env.WRANGLER_API_ENVIRONMENT !== 'production') ||
    (process.env.CLOUDFLARE_COMPLIANCE_REGION &&
      process.env.CLOUDFLARE_COMPLIANCE_REGION !== 'public')
  )
    throw new Error('Wrangler API endpoint differs from verified D1 API');
  const database = query.target;
  const environmentAccount =
    process.env.CLOUDFLARE_ACCOUNT_ID ?? process.env.CF_ACCOUNT_ID;
  if (environmentAccount && environmentAccount !== database.accountId)
    throw new Error('Wrangler account differs from the approved account');
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!token) throw new Error('Missing Cloudflare API token');
  const workersDomain = /** @type {{ subdomain?: string } | null} */ (
    await cloudflareRequest(
      `https://api.cloudflare.com/client/v4/accounts/${database.accountId}/workers/subdomain`,
      token,
    )
  );
  if (!workersDomain?.subdomain)
    throw new Error('The account has no Workers preview subdomain');
  const folder = await mkdtemp(join(tmpdir(), 'musasabi-owner-'));
  let proxy;
  try {
    const configPath = join(folder, 'wrangler.json');
    await writeFile(
      configPath,
      JSON.stringify({
        name: 'musasabi-owner-operations',
        account_id: database.accountId,
        compatibility_date: '2026-03-01',
        workers_dev: false,
        preview_urls: false,
        d1_databases: [
          {
            binding: 'DB',
            database_id: database.databaseId,
            database_name: database.databaseName,
            remote: true,
          },
        ],
      }),
      { mode: 0o600 },
    );
    const { getPlatformProxy } = await import('wrangler');
    proxy = await getPlatformProxy({ configPath, persist: false });
    const audit = await applyOwnership(proxy.env.DB, input);
    if (!audit) throw new Error('Approved change did not commit');
    const current = await readOwnershipStatus(query, input, audit);
    if (current !== 'confirmed') throw new Error('Readback changed');
    process.stdout.write(JSON.stringify({ state: current }) + '\n');
  } finally {
    try {
      await proxy?.dispose();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
}

if (import.meta.main)
  run(process.argv.slice(2)).catch(() => {
    process.stderr.write(
      'Owner operation was not confirmed. Check status before retrying.\n',
    );
    process.exitCode = 1;
  });
