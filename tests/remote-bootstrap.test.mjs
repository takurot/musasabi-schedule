import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
      const [id, role, login, hash, salt, iterations, team] = params;
      assert.match(id, /^[0-9a-f-]{36}$/);
      assert.equal(role, 'admin');
      assert.equal(login, 'fixture-login');
      assert.match(hash, /^[0-9a-f]{64}$/);
      assert.match(salt, /^[0-9a-f]{32}$/);
      assert.equal(iterations, '100000');
      assert.equal(team, 'fixture-team');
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
