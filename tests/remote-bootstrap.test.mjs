import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const command = fileURLToPath(
  new URL('../scripts/create-team-login.mjs', import.meta.url),
);
const target = {
  accountId: 'a'.repeat(32),
  databaseId: '11b5d32e-b638-4f16-951c-8e0c53d8926e',
  databaseName: 'fixture-database',
};
const token = 'synthetic-bootstrap-token';
const password = 'synthetic bootstrap password';

function run(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'musasabi-bootstrap-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = join(dir, 'config.json');
  writeFileSync(config, JSON.stringify(options.target ?? target));
  const fakeFetch = `
    import assert from 'node:assert/strict';
    const target = ${JSON.stringify(target)};
    let requests = 0;
    process.on('exit', () => {
      if (requests !== ${options.requests ?? 2}) process.exitCode = 9;
    });
    globalThis.fetch = async (url, init) => {
      const db = 'https://api.cloudflare.com/client/v4/accounts/' +
        target.accountId + '/d1/database/' + target.databaseId;
      assert.equal(init.redirect, 'error');
      assert.ok(init.signal instanceof AbortSignal);
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + ${JSON.stringify(token)});
      if (++requests === 1) {
        assert.equal(String(url), db);
        assert.equal(init.method ?? 'GET', 'GET');
        return Response.json({ success: true, result: {
          uuid: target.databaseId,
          name: ${options.wrongDatabase ? "'another-database'" : 'target.databaseName'}
        }});
      }
      assert.equal(String(url), db + '/query');
      assert.equal(init.method, 'POST');
      assert.equal(new Headers(init.headers).get('content-type'), 'application/json');
      const { sql, params } = JSON.parse(init.body);
      assert.match(sql, /INSERT INTO team_logins/);
      assert.ok(sql.includes('FROM teams WHERE id=?'));
      assert.match(sql, /RETURNING id/);
      assert.doesNotMatch(sql, /fixture-team|fixture-login|synthetic|UPDATE|REPLACE/i);
      const [id, role, login, hash, salt, iterations, team, checkedName] = params;
      assert.match(id, /^[0-9a-f-]{36}$/);
      assert.equal(role, 'admin');
      assert.equal(login, 'fixture-login');
      assert.match(hash, /^[0-9a-f]{64}$/);
      assert.match(salt, /^[0-9a-f]{32}$/);
      assert.equal(iterations, '100000');
      assert.equal(team, 'fixture-team');
      assert.equal(checkedName, login);
      assert.match(sql, /shared_login_disabled_at IS NULL/);
      assert.ok(sql.includes('NOT EXISTS (SELECT 1 FROM personal_accounts WHERE login_name=?)'));
      assert.ok(!init.body.includes(${JSON.stringify(password)}));
      return Response.json(${
        options.fault
          ? `{ success: false, errors: [{ message: hash + ' ' + salt + ' ' + ${JSON.stringify(token)} }] }`
          : `{
        success: true,
        result: [{ success: true, results: ${options.empty ? '[]' : '[{ id }]'}, meta: { changes: ${options.empty ? 0 : 1} } }]
      }`
      });
    };
  `;
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      'data:text/javascript,' + encodeURIComponent(fakeFetch),
      command,
      '--remote',
      config,
      'fixture-team',
      'admin',
      'Fixture-Login',
    ],
    {
      encoding: 'utf8',
      input: options.password ?? password + '\n',
      env: { ...process.env, CLOUDFLARE_API_TOKEN: options.token ?? token },
      timeout: 20_000,
    },
  );
  assert.ifError(child.error);
  assert.doesNotMatch(child.stdout + child.stderr, /[0-9a-f]{32,}|synthetic/i);
  return child;
}

test('verifies the exact D1 database and creates one login with a parameterized statement', (t) => {
  const child = run(t);
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout.trim(), 'Remote login created.');
  assert.equal(child.stderr, '');
});

test('rejects target drift, missing token and invalid stdin before the write', (t) => {
  for (const options of [
    { wrongDatabase: true, requests: 1 },
    { target: { ...target, extra: true }, requests: 0 },
    { token: '', requests: 0 },
    { password: 'short', requests: 1 },
  ]) {
    const child = run(t, options);
    assert.equal(child.status, 1, child.stderr);
    assert.equal(child.stdout, '');
    assert.match(child.stderr, /Remote login creation failed/);
  }
});

test('reports failure for a missing team and redacts Cloudflare diagnostics', (t) => {
  for (const options of [{ empty: true }, { fault: true }]) {
    const child = run(t, options);
    assert.equal(child.status, 1, child.stderr);
    assert.equal(child.stdout, '');
    assert.match(child.stderr, /Remote login creation failed/);
  }
});

test('moves a verified personal admin onto the retained role and retires only that team', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'musasabi-auth-migration-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbFile = join(dir, 'fixture.sqlite');
  const config = join(dir, 'target.json');
  writeFileSync(config, JSON.stringify(target));
  const db = new DatabaseSync(dbFile);
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE teams(id TEXT PRIMARY KEY, name TEXT, shared_login_disabled_at TEXT);
    CREATE TABLE team_logins(id TEXT PRIMARY KEY, team_id TEXT, role TEXT, login_name TEXT);
    CREATE TABLE personal_accounts(id TEXT PRIMARY KEY, login_name TEXT);
    CREATE TABLE account_team_memberships(account_id TEXT, team_id TEXT, login_id TEXT, revision TEXT DEFAULT '', PRIMARY KEY (account_id, team_id));
    CREATE TABLE team_owners(team_id TEXT PRIMARY KEY, account_id TEXT);
    CREATE TABLE sessions(id_hash TEXT PRIMARY KEY, login_id TEXT, account_id TEXT);
    INSERT INTO teams VALUES ('fixture-team','架空チーム',NULL),('other-team','別のチーム',NULL);
    INSERT INTO team_logins VALUES
      ('shared-admin','fixture-team','admin','old-admin'),
      ('shared-general','fixture-team','general','old-general'),
      ('other-admin','other-team','admin','other-login');
    INSERT INTO personal_accounts VALUES ('admin-account','actual-manager'),('general-account','general-person');
    INSERT INTO account_team_memberships(account_id,team_id,login_id) VALUES ('general-account','fixture-team','shared-general');
    INSERT INTO sessions VALUES
      ('shared-1','shared-admin',NULL), ('shared-2','shared-general',NULL),
      ('personal-1','shared-general','general-account'), ('other-1','other-admin',NULL);
  `);
  const fakeFetch = `
    import assert from 'node:assert/strict';
    import { DatabaseSync } from 'node:sqlite';
    const db = new DatabaseSync(${JSON.stringify(dbFile)});
    const target = ${JSON.stringify(target)};
    const base = 'https://api.cloudflare.com/client/v4/accounts/' + target.accountId + '/d1/database/' + target.databaseId;
    globalThis.fetch = async (url, init) => {
      assert.equal(init.redirect, 'error');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + ${JSON.stringify(token)});
      if (url === base && init.method === undefined)
        return Response.json({ success: true, result: { uuid: target.databaseId, name: target.databaseName }});
      assert.equal(url, base + '/query');
      assert.equal(init.method, 'POST');
      const { sql, params } = JSON.parse(init.body);
      assert.doesNotMatch(sql, /fixture-team|actual-manager|架空チーム/);
      const results = db.prepare(sql).all(...params);
      return Response.json({ success: true, result: [{ success: true, results }] });
    };
  `;
  const operator = fileURLToPath(
    new URL('../scripts/migrate-shared-team-login.mjs', import.meta.url),
  );
  function run(action, flags = [], team = '架空チーム') {
    const child = spawnSync(
      process.execPath,
      [
        '--import',
        'data:text/javascript,' + encodeURIComponent(fakeFetch),
        operator,
        action,
        config,
        'fixture-team',
        team,
        'Actual-Manager',
        ...flags,
      ],
      {
        encoding: 'utf8',
        env: { ...process.env, CLOUDFLARE_API_TOKEN: token },
        timeout: 20_000,
      },
    );
    assert.ifError(child.error);
    assert.doesNotMatch(
      child.stdout + child.stderr,
      /actual-manager|架空チーム|synthetic/i,
    );
    return child;
  }
  const confirm = ['--verified-personal-access'];
  assert.equal(run('attach-admin', [], '別のチーム').status, 1);
  assert.equal(run('retire', confirm).status, 1);
  db.exec(
    "INSERT INTO personal_accounts VALUES ('conflict-account','other-login')",
  );
  assert.equal(run('attach-admin').status, 1);
  db.exec("DELETE FROM personal_accounts WHERE id='conflict-account'");
  db.exec("INSERT INTO team_owners VALUES ('fixture-team','general-account')");
  assert.equal(run('attach-admin').status, 1);
  db.exec('DELETE FROM team_owners');
  const attached = run('attach-admin');
  assert.equal(attached.status, 0, attached.stderr);
  assert.equal(JSON.parse(attached.stdout).adminAttached, 1);
  assert.equal(
    db
      .prepare(
        "SELECT login_id FROM account_team_memberships WHERE account_id='admin-account'",
      )
      .get()?.login_id,
    'shared-admin',
  );
  assert.equal(run('retire').status, 1);
  const retired = run('retire', confirm);
  assert.equal(retired.status, 0, retired.stderr);
  assert.equal(JSON.parse(retired.stdout).retired, 1);
  assert.deepEqual(
    db
      .prepare('SELECT id_hash FROM sessions ORDER BY id_hash')
      .all()
      .map(({ id_hash }) => id_hash),
    ['other-1', 'personal-1'],
  );
  assert.equal(db.prepare('SELECT count(*) AS n FROM team_logins').get()?.n, 3);
  assert.equal(run('retire', confirm).status, 0);
  db.exec("INSERT INTO sessions VALUES ('leftover','shared-admin',NULL)");
  assert.equal(run('restore').status, 1);
  db.exec("DELETE FROM sessions WHERE id_hash='leftover'");
  const restored = run('restore');
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(JSON.parse(restored.stdout).retired, 0);
});
