import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import {
  applyOwnership,
  readOwnershipStatus,
} from '../scripts/set-team-owner.mjs';

const [old, replacement, other] = [
  crypto.randomUUID(),
  crypto.randomUUID(),
  crypto.randomUUID(),
];
const base = {
  teamId: 'fixture-team',
  teamName: '所有者試験',
  accountId: old,
  loginName: 'fixture-old',
  expectedOwnerId: null,
  operator: 'fixture-operator',
  approval: 'fixture-approval',
};

test('enrollment and recovery require the approved team and admin, and commit with scoped audit and revocation', async (t) => {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const directory = new URL('../migrations/', import.meta.url);
  for (const path of readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort())
    sql.exec(readFileSync(new URL(path, directory), 'utf8'));

  sql.exec(`
    INSERT INTO teams(id,name) VALUES ('fixture-team','所有者試験'),('other-team','別チーム');
    INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES
      ('fixture-admin','fixture-team','admin','!fixture-admin','','',1),
      ('fixture-general','fixture-team','general','!fixture-general','','',1),
      ('other-admin','other-team','admin','!other-admin','','',1);
  `);
  const addAccount = sql.prepare(
    "INSERT INTO personal_accounts VALUES (?,?,'','',1)",
  );
  addAccount.run(old, 'fixture-old');
  addAccount.run(replacement, 'fixture-new');
  addAccount.run(other, 'fixture-other');
  sql
    .prepare(
      "INSERT INTO account_team_memberships(account_id,team_id,login_id) VALUES (?,'fixture-team','fixture-admin'),(?,'fixture-team','fixture-general'),(?,'other-team','other-admin'),(?,'other-team','other-admin')",
    )
    .run(old, replacement, old, other);
  const db = {
    prepare(query) {
      return {
        bind:
          (...args) =>
          () => ({ results: sql.prepare(query).all(...args) }),
      };
    },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const owner = () =>
    sql
      .prepare(
        "SELECT account_id FROM team_owners WHERE team_id='fixture-team'",
      )
      .get()?.account_id;
  for (const wrong of [
    { teamName: '別チーム' },
    { accountId: other, loginName: 'fixture-other' },
    { accountId: replacement, loginName: 'fixture-new' },
  ]) {
    assert.equal(await applyOwnership(db, { ...base, ...wrong }), null);
  }
  assert.equal(owner(), undefined);
  assert.match(String(await applyOwnership(db, base)), /^[a-f0-9-]{36}$/);
  assert.equal(await applyOwnership(db, base), null);
  assert.equal(owner(), old);
  const query = async (statement, args) => [
    { success: true, results: sql.prepare(statement).all(...args) },
  ];
  assert.equal(await readOwnershipStatus(query, base), 'confirmed');
  assert.equal(
    await readOwnershipStatus(query, {
      ...base,
      approval: 'different-approval',
    }),
    'changed',
  );
  sql
    .prepare(
      "INSERT INTO sessions VALUES ('old-session','fixture-admin','2026-01-01',?),('new-session','fixture-general','2026-01-01',?),('other-session','other-admin','2026-01-01',?)",
    )
    .run(old, replacement, old);
  const change = {
    ...base,
    accountId: replacement,
    loginName: 'fixture-new',
    expectedOwnerId: old,
  };
  assert.equal(
    await applyOwnership(db, { ...change, expectedOwnerId: other }),
    null,
  );
  sql.exec(
    'CREATE TRIGGER deny_revocation BEFORE DELETE ON sessions BEGIN SELECT RAISE(IGNORE); END',
  );
  await assert.rejects(applyOwnership(db, change));
  assert.equal(owner(), old);
  sql.exec('DROP TRIGGER deny_revocation');
  assert.match(String(await applyOwnership(db, change)), /^[a-f0-9-]{36}$/);
  assert.equal(owner(), replacement);
  assert.equal(
    sql
      .prepare(
        "SELECT login_id FROM account_team_memberships WHERE team_id='fixture-team' AND account_id=?",
      )
      .get(replacement)?.login_id,
    'fixture-admin',
  );

  assert.equal(await applyOwnership(db, change), null);
  assert.deepEqual(
    sql
      .prepare('SELECT id_hash FROM sessions')
      .all()
      .map((row) => row.id_hash),
    ['other-session'],
  );
  sql.exec(`
    INSERT INTO teams(id,name) VALUES ('legacy-team','旧チーム');
    INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES
      ('legacy-admin','legacy-team','admin','!legacy-admin','','',1),
      ('legacy-general','legacy-team','general','!legacy-general','','',1);
  `);
  sql
    .prepare(
      "INSERT INTO account_team_memberships(account_id,team_id,login_id) VALUES (?,'legacy-team','legacy-general')",
    )
    .run(other);
  sql
    .prepare(
      "INSERT INTO sessions VALUES ('legacy-session','legacy-general','2026-01-01',?)",
    )
    .run(other);
  const legacy = {
    ...base,
    teamId: 'legacy-team',
    teamName: '旧チーム',
    accountId: other,
    loginName: 'fixture-other',
  };
  const bootstrap = {
    ...legacy,
    bootstrap: true,
    approval: 'legacy-bootstrap',
  };
  assert.equal(await readOwnershipStatus(query, bootstrap), 'pending');
  assert.equal(await applyOwnership(db, legacy), null);
  assert.match(String(await applyOwnership(db, bootstrap)), /^[a-f0-9-]{36}$/);
  assert.equal(await readOwnershipStatus(query, bootstrap), 'confirmed');
  assert.equal(await applyOwnership(db, bootstrap), null);
  assert.equal(
    sql
      .prepare("SELECT account_id FROM team_owners WHERE team_id='legacy-team'")
      .get(),
    undefined,
  );
  assert.equal(
    sql
      .prepare("SELECT id_hash FROM sessions WHERE id_hash='legacy-session'")
      .get(),
    undefined,
  );
  assert.match(String(await applyOwnership(db, legacy)), /^[a-f0-9-]{36}$/);
  const audits = sql
    .prepare(
      'SELECT action,operator_name,before_json,after_json FROM audit_logs ORDER BY rowid',
    )
    .all();
  assert.deepEqual(
    audits.map((row) => row.action),
    [
      'team_membership.owner_setup',
      'team_membership.owner_recover',
      'team_membership.bootstrap_admin',
      'team_membership.owner_setup',
    ],
  );
  assert.equal(audits[1].operator_name, '運用担当 fixture-operator');
  assert.equal(
    JSON.parse(String(audits[1].after_json)).approval,
    'fixture-approval',
  );
  assert.equal(JSON.parse(String(audits[1].before_json)).ownerAccountId, old);
});
