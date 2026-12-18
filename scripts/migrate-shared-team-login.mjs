import { isAbsolute } from 'node:path';
import {
  loginNamePattern,
  normalizeLoginName,
} from '../src/server/security/password.ts';
import { verifiedRemoteD1 } from './verified-remote-d1.mjs';

const identity = 't.id=? AND t.name=?';
const personalAdmin = `EXISTS (
  SELECT 1 FROM personal_accounts a JOIN account_team_memberships m ON m.account_id=a.id
  JOIN team_logins l ON l.id=m.login_id AND l.team_id=m.team_id
  WHERE m.team_id=t.id AND l.role='admin' AND a.login_name=?
)`;
const personalGeneral = `EXISTS (
  SELECT 1 FROM account_team_memberships m
  JOIN team_logins l ON l.id=m.login_id AND l.team_id=m.team_id
  WHERE m.team_id=t.id AND l.role='general'
)`;
const sharedSessions = `SELECT 1 FROM sessions s JOIN team_logins l ON l.id=s.login_id
  WHERE l.team_id=t.id AND s.account_id IS NULL`;
const nameCollisions = `SELECT 1 FROM team_logins l JOIN teams team ON team.id=l.team_id
  JOIN personal_accounts a ON a.login_name=l.login_name
  WHERE team.shared_login_disabled_at IS NULL OR l.team_id=t.id`;

async function singleStatement(query, sql, params) {
  const result = await query(sql, params);
  if (
    !Array.isArray(result) ||
    result.length !== 1 ||
    result[0]?.success !== true ||
    !Array.isArray(result[0].results)
  )
    throw new Error('D1 statement not confirmed');
  return result[0].results;
}

async function run(args) {
  const [action, config, teamId, teamName, rawLogin, confirmation] = args;
  const admin = normalizeLoginName(rawLogin ?? '');
  if (
    !['status', 'attach-admin', 'retire', 'restore'].includes(action) ||
    args.length !== (action === 'retire' ? 6 : 5) ||
    (action === 'retire' && confirmation !== '--verified-personal-access') ||
    !isAbsolute(config) ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(teamId) ||
    !teamName?.trim() ||
    [...teamName].length > 80 ||
    /[\p{Cc}\p{Cs}]/u.test(teamName) ||
    !loginNamePattern.test(admin)
  )
    throw new Error('Invalid invocation');

  const query = await verifiedRemoteD1(config);
  const inspect = async () => {
    const [row] = await singleStatement(
      query,
      `SELECT t.shared_login_disabled_at IS NOT NULL AS retired,
        ${personalAdmin} AS adminAttached, ${personalGeneral} AS generalAttached,
        EXISTS (${sharedSessions}) AS sharedSessions, EXISTS (${nameCollisions}) AS nameCollisions
       FROM teams t WHERE ${identity}`,
      [admin, teamId, teamName],
    );
    if (
      !row ||
      ![
        'retired',
        'adminAttached',
        'generalAttached',
        'sharedSessions',
        'nameCollisions',
      ].every((key) => row[key] === 0 || row[key] === 1)
    )
      throw new Error('Target team not confirmed');
    return row;
  };
  const before = await inspect();

  if (action === 'attach-admin') {
    if (before.retired || before.nameCollisions)
      throw new Error('Migration prerequisites unmet');
    if (!before.adminAttached)
      await singleStatement(
        query,
        `INSERT INTO account_team_memberships(account_id,team_id,login_id,revision)
         SELECT a.id,t.id,l.id,? FROM personal_accounts a
         JOIN teams t ON ${identity} JOIN team_logins l ON l.team_id=t.id AND l.role='admin'
         WHERE a.login_name=? AND t.shared_login_disabled_at IS NULL AND NOT EXISTS (${nameCollisions})
           AND NOT EXISTS (SELECT 1 FROM team_owners o WHERE o.team_id=t.id)
           AND NOT EXISTS (SELECT 1 FROM account_team_memberships m WHERE m.team_id=t.id AND m.login_id=l.id)
         ON CONFLICT(account_id,team_id) DO NOTHING`,
        [crypto.randomUUID(), teamId, teamName, admin],
      );
  }
  if (action === 'retire') {
    if (
      !before.retired &&
      (!before.adminAttached ||
        !before.generalAttached ||
        before.nameCollisions)
    )
      throw new Error('Migration prerequisites unmet');
    if (!before.retired)
      await singleStatement(
        query,
        `UPDATE teams AS t SET shared_login_disabled_at=?
         WHERE ${identity} AND t.shared_login_disabled_at IS NULL
           AND ${personalAdmin} AND ${personalGeneral} AND NOT EXISTS (${nameCollisions})`,
        [new Date().toISOString(), teamId, teamName, admin],
      );
    // The team flag blocks all existing shared sessions before this separate cleanup.
    await singleStatement(
      query,
      `DELETE FROM sessions WHERE account_id IS NULL AND login_id IN (
        SELECT l.id FROM team_logins l JOIN teams t ON t.id=l.team_id
        WHERE ${identity} AND t.shared_login_disabled_at IS NOT NULL
      )`,
      [teamId, teamName],
    );
  }
  if (action === 'restore') {
    if (before.retired && (before.sharedSessions || before.nameCollisions))
      throw new Error('Restore prerequisites unmet');
    if (before.retired)
      await singleStatement(
        query,
        `UPDATE teams AS t SET shared_login_disabled_at=NULL
         WHERE ${identity} AND t.shared_login_disabled_at IS NOT NULL
           AND NOT EXISTS (${sharedSessions}) AND NOT EXISTS (${nameCollisions})`,
        [teamId, teamName],
      );
  }

  const after = action === 'status' ? before : await inspect();
  if (
    (action === 'attach-admin' && (!after.adminAttached || after.retired)) ||
    (action === 'retire' && (!after.retired || after.sharedSessions)) ||
    (action === 'restore' && after.retired)
  )
    throw new Error('Target state not confirmed');
  console.log(JSON.stringify(after));
}

try {
  await run(process.argv.slice(2));
} catch {
  console.error(
    'Shared-login migration failed or could not be confirmed. Check the target, prerequisites and current status before retrying. See docs/deployment.md.',
  );
  process.exitCode = 1;
}
