import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { migrate } from './fixtures';

it('A0 fresh D1 stores isolated logins, sessions, audit records and settings', async () => {
  const db = env.DB;
  const statement = (sql: string, ...values: (string | number | null)[]) =>
    db.prepare(sql).bind(...values);
  await migrate(db, 'a0');
  expect(
    (
      await db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type='table' AND substr(name,1,1) != '_' ORDER BY name",
        )
        .all()
    ).results.map(({ name }) => name),
  ).toEqual([
    'audit_logs',
    'event_lunch_menus',
    'event_participants',
    'events',
    'lunch_menus',
    'members',
    'sessions',
    'team_logins',
    'team_settings',
    'teams',
  ]);

  await db
    .prepare("INSERT INTO teams(id,name) VALUES ('a','Demo A'),('b','Demo B')")
    .run();
  const login = (
    id: string,
    team: string,
    role: string | null,
    name: string,
    iterations: string | number | null = 100_000,
  ) =>
    statement(
      'INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,?,?,?,?,?)',
      id,
      team,
      role,
      name,
      `fake-hash-${id}`,
      `fake-salt-${id}`,
      iterations,
    ).run();
  await login('a-admin', 'a', 'admin', 'demo-a-admin');
  await login('a-general', 'a', 'general', 'demo-a-general');
  await login('b-admin', 'b', 'admin', 'demo-b-admin');
  expect(
    await db
      .prepare(
        "SELECT password_hash,salt,iterations FROM team_logins WHERE id='a-admin'",
      )
      .first(),
  ).toEqual({
    password_hash: 'fake-hash-a-admin',
    salt: 'fake-salt-a-admin',
    iterations: 100_000,
  });
  await expect(
    login('b-general', 'b', 'general', 'demo-a-general'),
  ).rejects.toThrow(/UNIQUE.*login_name/);
  await expect(login('a-admin-2', 'a', 'admin', 'other-name')).rejects.toThrow(
    /UNIQUE.*team_id.*role/,
  );
  await expect(login('bad', 'b', 'owner', 'bad-name')).rejects.toThrow(/CHECK/);
  await expect(login('bad', 'b', null, 'bad-name')).rejects.toThrow(/NOT NULL/);
  for (const invalid of [0, -1, 1.5, 'unknown', 9_007_199_254_740_992]) {
    await expect(
      login('bad', 'b', 'general', 'demo-b-general', invalid),
    ).rejects.toThrow(/CHECK/);
  }
  await expect(
    login('bad', 'b', 'general', 'demo-b-general', null),
  ).rejects.toThrow(/NOT NULL/);
  await expect(login('orphan', 'missing', 'admin', 'orphan')).rejects.toThrow(
    /FOREIGN KEY/,
  );
  await login('b-general', 'b', 'general', 'demo-b-general', 1);

  const session = (idHash: string, loginId: string) =>
    statement(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
      idHash,
      loginId,
      '2026-12-01T12:00:00.000Z',
    ).run();
  await session('fixture-digest-a', 'a-general');
  await session('fixture-digest-b', 'b-general');
  await expect(session('fixture-digest-a', 'b-general')).rejects.toThrow(
    /UNIQUE/,
  );
  await expect(session('fixture-digest-missing', 'missing')).rejects.toThrow(
    /FOREIGN KEY/,
  );
  expect(
    (
      await db
        .prepare(
          'SELECT id_hash,team_id,last_used_at FROM sessions JOIN team_logins ON login_id=id ORDER BY id_hash',
        )
        .all()
    ).results,
  ).toEqual([
    {
      id_hash: 'fixture-digest-a',
      team_id: 'a',
      last_used_at: '2026-12-01T12:00:00.000Z',
    },
    {
      id_hash: 'fixture-digest-b',
      team_id: 'b',
      last_used_at: '2026-12-01T12:00:00.000Z',
    },
  ]);

  const audit = (
    id: string,
    team: string,
    loginId: string,
    operatorName: string | null,
  ) =>
    statement(
      'INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json) VALUES (?,?,?,?,?,?,?,?,?)',
      id,
      team,
      loginId,
      operatorName,
      'update',
      'event',
      'demo-event',
      null,
      '{"title":"Fixture"}',
    ).run();
  await audit('log-a', 'a', 'a-general', '架空の保護者');
  await audit('log-b', 'b', 'b-admin', null);
  await expect(audit('cross-team', 'a', 'b-admin', null)).rejects.toThrow(
    /FOREIGN KEY/,
  );
  await expect(audit('orphan-login', 'a', 'missing', null)).rejects.toThrow(
    /FOREIGN KEY/,
  );
  await expect(
    audit('orphan-team', 'missing', 'a-general', null),
  ).rejects.toThrow(/FOREIGN KEY/);
  expect(
    (
      await db
        .prepare(
          'SELECT team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json FROM audit_logs ORDER BY id',
        )
        .all()
    ).results,
  ).toEqual([
    {
      team_id: 'a',
      login_id: 'a-general',
      operator_name: '架空の保護者',
      action: 'update',
      entity_type: 'event',
      entity_id: 'demo-event',
      before_json: null,
      after_json: '{"title":"Fixture"}',
    },
    {
      team_id: 'b',
      login_id: 'b-admin',
      operator_name: null,
      action: 'update',
      entity_type: 'event',
      entity_id: 'demo-event',
      before_json: null,
      after_json: '{"title":"Fixture"}',
    },
  ]);

  const setting = (team: string, display: string) =>
    statement(
      'INSERT INTO team_settings(team_id,member_name_display) VALUES (?,?)',
      team,
      display,
    ).run();
  await db.prepare("INSERT INTO team_settings(team_id) VALUES ('a')").run();
  await expect(setting('b', 'unknown')).rejects.toThrow(/CHECK/);
  await setting('b', 'last_name');
  await expect(setting('a', 'last_name')).rejects.toThrow(/UNIQUE/);
  await expect(setting('missing', 'full_name')).rejects.toThrow(/FOREIGN KEY/);
  expect(
    (await db.prepare('SELECT * FROM team_settings ORDER BY team_id').all())
      .results,
  ).toEqual([
    { team_id: 'a', member_name_display: 'full_name' },
    { team_id: 'b', member_name_display: 'last_name' },
  ]);
});
