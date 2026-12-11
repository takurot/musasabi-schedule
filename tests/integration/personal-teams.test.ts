import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { createCredential } from '../../src/server/security/password';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const origin = 'https://schedule.test';
const password = 'a fixture-only password';
let now = Date.parse('2026-12-03T03:00:00Z');
let address = 0;
const app = createApp({ now: () => now, ip: () => `192.0.2.${address}` });
beforeEach(() => {
  address++;
});
const bindings = {
  ...env,
  API_RATE_LIMITER: { limit: async () => ({ success: true }) },
};

const request = (
  path: string,
  method = 'GET',
  body?: object,
  cookie?: string,
  team?: string,
  operation?: string,
  database = env.DB,
) =>
  app.request(
    origin + '/api' + path,
    {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(team ? { 'X-Team-Context': team } : {}),
        ...(operation ? { 'X-Operation-Id': operation } : {}),
      },
      body: body && JSON.stringify(body),
    },
    { ...bindings, DB: database },
  );

async function loginResult(result: Response) {
  expect(result.status).toBe(200);
  const session = (
    await result.json<{
      data: { teamId: string; role: string; personal?: boolean };
    }>()
  ).data;
  const cookie = result.headers.get('Set-Cookie')?.split(';')[0];
  expect(cookie).toMatch(/^__Host-musasabi=[a-f0-9]{64}$/);
  return { ...session, cookie: cookie! };
}

const signup = (loginName: string, destination: object) =>
  request('/auth/personal/signup', 'POST', {
    loginName,
    password,
    ...destination,
  });
const write = (
  path: string,
  session: { cookie: string; teamId: string },
  body: object,
) => request(path, 'POST', body, session.cookie, session.teamId);
async function invite(session: { cookie: string; teamId: string }) {
  const result = await write('/admin/team-invites', session, {});
  expect(result.status).toBe(200);
  return (await result.json<{ data: { code: string } }>()).data.code;
}

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  const credentials = await createCredential(password);
  await env.DB.prepare(
    "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('fixture-shared','team-musasabi-demo','admin','fixture-shared',?,?,?)",
  )
    .bind(credentials.passwordHash, credentials.salt, credentials.iterations)
    .run();
});

it('uses the unified login for a personal account and reserves active shared names', async () => {
  const credentials = { loginName: 'fixture-unified', password };
  const account = await loginResult(
    await signup(credentials.loginName, { teamName: '統合ログインチーム' }),
  );
  expect(
    await loginResult(await request('/auth/login', 'POST', credentials)),
  ).toMatchObject({ teamId: account.teamId, role: 'admin', personal: true });
  expect(
    (await signup('FIXTURE-SHARED', { teamName: '衝突チーム' })).status,
  ).toBe(409);
  expect(
    await env.DB.prepare(
      "SELECT id FROM teams WHERE name='衝突チーム'",
    ).first(),
  ).toBeNull();
});

it('keeps two login routes under one throttle and rejects existing name collisions', async () => {
  const personal = { loginName: 'fixture-collision', password };
  const { teamId } = await loginResult(
    await signup(personal.loginName, { teamName: '既存個人アカウント' }),
  );
  const credential = await createCredential(password);
  await env.DB.prepare(
    `UPDATE team_logins SET login_name=?,password_hash=?,salt=?,iterations=?
     WHERE team_id=? AND role='admin'`,
  )
    .bind(
      personal.loginName,
      credential.passwordHash,
      credential.salt,
      credential.iterations,
      teamId,
    )
    .run();
  const routes = ['/auth/login', '/auth/personal/login'];
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await request(
      routes[attempt % routes.length],
      'POST',
      personal,
    );
    expect(result.status).toBe(attempt === 4 ? 429 : 401);
    expect(result.headers.get('Set-Cookie')).toBeNull();
  }
  expect((await request(routes[1], 'POST', personal)).status).toBe(429);
});

it('retires only shared authentication for the selected team', async () => {
  const adminName = 'fixture-personal-retirement';
  const personal = await loginResult(
    await signup(adminName, { teamName: '移行対象の架空チーム' }),
  );
  const shared = { loginName: 'fixture-shared-retirement', password };
  const credential = await createCredential(password);
  await env.DB.prepare(
    `UPDATE team_logins SET login_name=?,password_hash=?,salt=?,iterations=?
     WHERE team_id=? AND role='admin'`,
  )
    .bind(
      shared.loginName,
      credential.passwordHash,
      credential.salt,
      credential.iterations,
      personal.teamId,
    )
    .run();
  const priorShared = await loginResult(
    await request('/auth/login', 'POST', shared),
  );
  expect(priorShared).toMatchObject({ teamId: personal.teamId, role: 'admin' });
  await env.DB.prepare('UPDATE teams SET shared_login_disabled_at=? WHERE id=?')
    .bind(new Date(now).toISOString(), personal.teamId)
    .run();

  expect(
    (await request('/me', 'GET', undefined, priorShared.cookie)).status,
  ).toBe(401);
  expect((await request('/me', 'GET', undefined, personal.cookie)).status).toBe(
    200,
  );
  expect((await request('/auth/login', 'POST', shared)).status).toBe(401);
  expect(
    await loginResult(
      await request('/auth/login', 'POST', { loginName: adminName, password }),
    ),
  ).toMatchObject({ teamId: personal.teamId, role: 'admin', personal: true });
  expect(
    await loginResult(
      await request('/auth/login', 'POST', {
        loginName: 'fixture-shared',
        password,
      }),
    ),
  ).toMatchObject({ teamId: 'team-musasabi-demo', role: 'admin' });
});

it('onboards a team, limits switch to memberships, and preserves the legacy shared login', async () => {
  const shared = await loginResult(
    await request('/auth/login', 'POST', {
      loginName: 'fixture-shared',
      password,
    }),
  );
  expect(shared).toMatchObject({ teamId: 'team-musasabi-demo', role: 'admin' });
  expect(shared.personal).toBeUndefined();
  const admin = await loginResult(
    await signup('personal-a', { teamName: '架空チーム A' }),
  );
  expect(admin).toMatchObject({ role: 'admin', personal: true });
  expect((await signup('PERSONAL-A', { teamName: '重複チーム' })).status).toBe(
    409,
  );
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM teams WHERE name='重複チーム'",
    ).first('n'),
  ).toBe(0);
  expect(
    (await write('/account/teams/switch', admin, { teamId: shared.teamId }))
      .status,
  ).toBe(404);

  const next = await loginResult(
    await write('/account/teams', admin, { teamName: '架空チーム B' }),
  );
  expect(next.teamId).not.toBe(admin.teamId);
  expect((await request('/me', 'GET', undefined, admin.cookie)).status).toBe(
    401,
  );
  expect(
    (await request('/members', 'GET', undefined, next.cookie, admin.teamId))
      .status,
  ).toBe(409);
  expect(
    (
      await request(
        '/account/teams',
        'POST',
        { teamName: '古いタブ' },
        next.cookie,
        admin.teamId,
      )
    ).status,
  ).toBe(409);
  expect(
    (
      await request(
        '/account/teams',
        'POST',
        { teamName: '文脈なし' },
        next.cookie,
      )
    ).status,
  ).toBe(409);
  expect(
    (await request('/me', 'GET', undefined, next.cookie, admin.teamId)).status,
  ).toBe(200);
  const list = await request(
    '/account/teams',
    'GET',
    undefined,
    next.cookie,
    next.teamId,
  );
  expect(
    (await list.json<{ data: { teams: { teamName: string }[] } }>()).data.teams
      .map((team) => team.teamName)
      .sort(),
  ).toEqual(['架空チーム A', '架空チーム B']);
  const restored = await loginResult(
    await write('/account/teams/switch', next, { teamId: admin.teamId }),
  );
  expect(restored.teamId).toBe(admin.teamId);
  expect((await request('/me', 'GET', undefined, shared.cookie)).status).toBe(
    200,
  );
  expect(
    (await request('/members', 'GET', undefined, shared.cookie, admin.teamId))
      .status,
  ).toBe(409);
  const invitesBefore = await env.DB.prepare(
    'SELECT count(*) AS n FROM team_invites',
  ).first('n');
  expect(
    (
      await request(
        '/admin/team-invites',
        'POST',
        {},
        shared.cookie,
        admin.teamId,
      )
    ).status,
  ).toBe(409);
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM team_invites').first('n'),
  ).toBe(invitesBefore);
});

it('redeems a general invitation only once, limits general authority, and revokes personal sessions', async () => {
  const admin = await loginResult(
    await signup('personal-owner', { teamName: '招待先' }),
  );
  const code = await invite(admin);
  const [left, right] = await Promise.all([
    signup('personal-member1', { inviteCode: code }),
    signup('personal-member2', { inviteCode: code }),
  ]);
  expect([left.status, right.status].sort()).toEqual([200, 404]);
  const member = await loginResult(left.ok ? left : right);
  expect(member).toMatchObject({
    teamId: admin.teamId,
    role: 'general',
    personal: true,
  });
  expect((await write('/admin/team-invites', member, {})).status).toBe(403);
  const list = await request(
    '/admin/team-memberships',
    'GET',
    undefined,
    admin.cookie,
    admin.teamId,
  );
  const { members } = (
    await list.json<{
      data: { members: { accountId: string; role: string }[] };
    }>()
  ).data;
  expect(members.map((item) => item.role).sort()).toEqual(['admin', 'general']);
  const accountId = members.find((item) => item.role === 'general')!.accountId;
  const expired = await invite(admin);
  now += 25 * 60 * 60 * 1000;
  expect(
    (await signup('personal-expired', { inviteCode: expired })).status,
  ).toBe(404);
  expect(
    (
      await request(
        '/admin/team-memberships/' + accountId,
        'DELETE',
        undefined,
        admin.cookie,
        admin.teamId,
      )
    ).status,
  ).toBe(200);
  expect((await request('/me', 'GET', undefined, member.cookie)).status).toBe(
    401,
  );
  const name = left.ok ? 'personal-member1' : 'personal-member2';
  expect(
    (
      await request('/auth/personal/login', 'POST', {
        loginName: name,
        password,
      })
    ).status,
  ).toBe(401);
  const rejoin = await invite(admin);
  expect(
    (
      await request('/auth/personal/signup', 'POST', {
        loginName: name,
        password: 'wrong but valid length',
        inviteCode: rejoin,
      })
    ).status,
  ).toBe(409);
  const readmitted = await loginResult(
    await signup(name, { inviteCode: rejoin }),
  );
  expect(readmitted).toMatchObject({ teamId: admin.teamId, role: 'general' });
  expect((await request('/me', 'GET', undefined, member.cookie)).status).toBe(
    401,
  );
});

it('lets an existing personal account join without exposing its other team to the inviter', async () => {
  const first = await loginResult(
    await signup('first-admin', { teamName: '第一チーム' }),
  );
  const second = await loginResult(
    await signup('second-admin', { teamName: '第二チーム' }),
  );
  const code = await invite(first);
  const joined = await loginResult(
    await write('/account/teams/join', second, { inviteCode: code }),
  );
  expect(joined).toMatchObject({ teamId: first.teamId, role: 'general' });
  const teams = await request(
    '/account/teams',
    'GET',
    undefined,
    first.cookie,
    first.teamId,
  );
  expect(
    (
      await teams.json<{ data: { teams: { teamId: string }[] } }>()
    ).data.teams.map((item) => item.teamId),
  ).toEqual([first.teamId]);
  const own = await loginResult(
    await write('/account/teams/switch', joined, { teamId: second.teamId }),
  );
  expect(own).toMatchObject({ role: 'admin', teamId: second.teamId });
  expect((await request('/me', 'GET', undefined, joined.cookie)).status).toBe(
    401,
  );
});

it('keeps personal and shared receipts distinct even when their team and role match', async () => {
  const administrator = await loginResult(
    await signup('receipt-owner', { teamName: '操作履歴チーム' }),
  );
  const credential = await createCredential(password);
  await env.DB.prepare(
    "UPDATE team_logins SET login_name=?,password_hash=?,salt=?,iterations=? WHERE team_id=? AND role='admin'",
  )
    .bind(
      'shared-receipt-admin',
      credential.passwordHash,
      credential.salt,
      credential.iterations,
      administrator.teamId,
    )
    .run();
  const shared = await loginResult(
    await request('/auth/login', 'POST', {
      loginName: 'shared-receipt-admin',
      password,
    }),
  );
  const key = crypto.randomUUID();
  const created = await request(
    '/members',
    'POST',
    { lastName: '架空', firstName: '操作履歴', grade: 1 },
    administrator.cookie,
    administrator.teamId,
    key,
  );
  expect(created.status).toBe(200);
  expect(
    (
      await request(
        '/admin/operations/' + key,
        'GET',
        undefined,
        administrator.cookie,
        administrator.teamId,
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await request(
        '/admin/operations/' + key,
        'GET',
        undefined,
        shared.cookie,
        shared.teamId,
      )
    ).status,
  ).toBe(404);
});

async function accountId(login: string) {
  return (await env.DB.prepare(
    'SELECT id FROM personal_accounts WHERE login_name=?',
  )
    .bind(login)
    .first<string>('id'))!;
}

it('promotes only a same-team general account and revokes only its selected-team sessions', async () => {
  const operator = 'promotion-owner';
  const targetLogin = 'promotion-target';
  const admin = await loginResult(
    await signup(operator, { teamName: '昇格の対象チーム' }),
  );
  const other = await loginResult(
    await signup('promotion-other-owner', { teamName: '昇格対象外のチーム' }),
  );
  const target = await loginResult(
    await signup(targetLogin, { inviteCode: await invite(admin) }),
  );
  const anotherSession = await loginResult(
    await request('/auth/login', 'POST', { loginName: targetLogin, password }),
  );
  const otherTeamSession = await loginResult(
    await write('/account/teams/join', anotherSession, {
      inviteCode: await invite(other),
    }),
  );
  const targetId = await accountId(targetLogin);
  const path = '/admin/team-memberships/' + targetId;
  const promote = (
    session: { cookie: string; teamId: string },
    body?: object,
  ) => request(path, 'PATCH', body, session.cookie, session.teamId);
  const auditRows = () =>
    env.DB.prepare(
      `SELECT operator_name,entity_id,before_json,after_json
       FROM audit_logs WHERE team_id=? AND entity_type='team_membership'
       AND action='team_membership.promote'`,
    )
      .bind(admin.teamId)
      .all();

  const sharedCredential = await createCredential(password);
  await env.DB.prepare(
    `UPDATE team_logins SET login_name=?,password_hash=?,salt=?,iterations=?
     WHERE team_id=? AND role='admin'`,
  )
    .bind(
      'promotion-shared',
      sharedCredential.passwordHash,
      sharedCredential.salt,
      sharedCredential.iterations,
      admin.teamId,
    )
    .run();
  const shared = await loginResult(
    await request('/auth/login', 'POST', {
      loginName: 'promotion-shared',
      password,
    }),
  );
  expect((await promote(target)).status).toBe(403);
  expect((await promote(shared)).status).toBe(403);
  expect(
    (await request(path, 'PATCH', undefined, admin.cookie, other.teamId))
      .status,
  ).toBe(409);
  expect(
    (await promote(admin, { role: 'admin', teamId: other.teamId })).status,
  ).toBe(400);
  for (const deniedId of [
    'invalid-account',
    crypto.randomUUID(),
    await accountId('promotion-other-owner'),
    await accountId(operator),
  ]) {
    expect(
      (
        await request(
          '/admin/team-memberships/' + deniedId,
          'PATCH',
          undefined,
          admin.cookie,
          admin.teamId,
        )
      ).status,
    ).toBe(404);
  }
  expect((await auditRows()).results).toEqual([]);

  const [a, b] = await Promise.all([promote(admin), promote(admin)]);
  expect([a.status, b.status].sort()).toEqual([200, 404]);
  expect(await (a.ok ? a : b).json()).toMatchObject({
    data: { role: 'admin' },
  });
  expect((await promote(admin)).status).toBe(404);
  expect((await auditRows()).results).toEqual([
    {
      operator_name: operator,
      entity_id: targetId,
      before_json: '{"role":"general"}',
      after_json: '{"role":"admin"}',
    },
  ]);
  const history = await request(
    '/admin/audit-logs?entityType=team_membership&entityId=' + targetId,
    'GET',
    undefined,
    admin.cookie,
    admin.teamId,
  );
  expect(history.status).toBe(200);
  expect(await history.json()).toMatchObject({
    data: {
      entries: [
        {
          operatorName: operator,
          action: 'team_membership.promote',
          entityType: 'team_membership',
          entityId: targetId,
        },
      ],
    },
  });

  expect((await request('/me', 'GET', undefined, target.cookie)).status).toBe(
    401,
  );
  const otherTeamRead = await request(
    '/me',
    'GET',
    undefined,
    otherTeamSession.cookie,
  );
  expect(otherTeamRead.status).toBe(200);
  expect(await otherTeamRead.json()).toMatchObject({
    data: { teamId: other.teamId, role: 'general' },
  });
  expect((await request('/me', 'GET', undefined, admin.cookie)).status).toBe(
    200,
  );
  const promoted = await loginResult(
    await request('/auth/login', 'POST', { loginName: targetLogin, password }),
  );
  expect(promoted).toMatchObject({ teamId: admin.teamId, role: 'admin' });
  const roster = await request(
    '/admin/team-memberships',
    'GET',
    undefined,
    promoted.cookie,
    admin.teamId,
  );
  expect(roster.status).toBe(200);
  expect(await roster.json()).toMatchObject({
    data: {
      members: [
        { loginName: operator, role: 'admin' },
        { loginName: targetLogin, role: 'admin' },
      ],
    },
  });
});

it('does not leave an audit, promoted membership or revoked session if the promotion write fails', async () => {
  const admin = await loginResult(
    await signup('promotion-rollback-admin', {
      teamName: '昇格失敗検証チーム',
    }),
  );
  const loginName = 'promotion-rollback-target';
  const target = await loginResult(
    await signup(loginName, { inviteCode: await invite(admin) }),
  );
  const targetId = await accountId(loginName);
  const path = '/admin/team-memberships/' + targetId;
  await env.DB.prepare(
    `CREATE TRIGGER fixture_promotion_write BEFORE UPDATE OF login_id ON account_team_memberships
     BEGIN SELECT RAISE(IGNORE); END`,
  ).run();
  try {
    expect(
      (await request(path, 'PATCH', undefined, admin.cookie, admin.teamId))
        .status,
    ).toBe(500);
  } finally {
    await env.DB.prepare('DROP TRIGGER fixture_promotion_write').run();
  }
  const me = await request('/me', 'GET', undefined, target.cookie);
  expect(me.status).toBe(200);
  expect(await me.json()).toMatchObject({ data: { role: 'general' } });
  expect(
    await env.DB.prepare(
      `SELECT id FROM audit_logs WHERE team_id=? AND entity_type='team_membership' AND entity_id=?`,
    )
      .bind(admin.teamId, targetId)
      .first(),
  ).toBeNull();
});

function beforeBatch(effect: () => Promise<void>) {
  return new Proxy(env.DB, {
    get(database, property) {
      if (property === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          await effect();
          return database.batch(statements);
        };
      }
      const value: unknown = Reflect.get(database, property);
      return typeof value === 'function' ? value.bind(database) : value;
    },
  });
}

it('audits a shared administrator removing a same-team general membership once', async () => {
  const admin = await loginResult(
    await request('/auth/login', 'POST', {
      loginName: 'fixture-shared',
      password,
    }),
  );
  const targetLogin = 'fixture-removal-shared-target';
  const target = await loginResult(
    await signup(targetLogin, { inviteCode: await invite(admin) }),
  );
  const targetId = await accountId(targetLogin);
  const path = '/admin/team-memberships/' + targetId;
  const remove = () =>
    request(path, 'DELETE', undefined, admin.cookie, admin.teamId);
  expect((await remove()).status).toBe(200);
  expect((await remove()).status).toBe(404);
  expect((await request('/me', 'GET', undefined, target.cookie)).status).toBe(
    401,
  );
  const audits = await env.DB.prepare(
    `SELECT login_id, operator_name, action, before_json, after_json FROM audit_logs
     WHERE team_id=? AND entity_type='team_membership' AND entity_id=?`,
  )
    .bind(admin.teamId, targetId)
    .all();
  expect(audits.results).toEqual([
    {
      login_id: 'fixture-shared',
      operator_name: 'fixture-shared',
      action: 'team_membership.remove',
      before_json: '{"role":"general"}',
      after_json: null,
    },
  ]);
});

it.each(['account_team_memberships', 'sessions'])(
  'rolls back membership, audit and session when deletion on %s is suppressed',
  async (table) => {
    const admin = await loginResult(
      await signup(`fixture-remove-${table}-admin`, {
        teamName: '削除失敗検証チーム',
      }),
    );
    const targetLogin = `fixture-remove-${table}-target`;
    const target = await loginResult(
      await signup(targetLogin, { inviteCode: await invite(admin) }),
    );
    const targetId = await accountId(targetLogin);
    await env.DB.prepare(
      `CREATE TRIGGER fixture_remove_write BEFORE DELETE ON ${table}
       BEGIN SELECT RAISE(IGNORE); END`,
    ).run();
    try {
      const removed = await request(
        '/admin/team-memberships/' + targetId,
        'DELETE',
        undefined,
        admin.cookie,
        admin.teamId,
      );
      expect(removed.status).toBe(500);
    } finally {
      await env.DB.prepare('DROP TRIGGER fixture_remove_write').run();
    }
    expect((await request('/me', 'GET', undefined, target.cookie)).status).toBe(
      200,
    );
    expect(
      await env.DB.prepare(
        "SELECT id FROM audit_logs WHERE team_id=? AND entity_type='team_membership' AND entity_id=?",
      )
        .bind(admin.teamId, targetId)
        .first(),
    ).toBeNull();
  },
);

it.each(['remove', 'switch'] as const)(
  'returns unauthorized when the acting session expires before %s commits',
  async (action) => {
    const admin = await loginResult(
      await signup(`fixture-expired-${action}-admin`, {
        teamName: '失効検証チーム',
      }),
    );
    const targetLogin = `fixture-expired-${action}-target`;
    const target = await loginResult(
      await signup(targetLogin, { inviteCode: await invite(admin) }),
    );
    const targetId = await accountId(targetLogin);
    const idHash = await digest(admin.cookie.split('=')[1]);
    const database = beforeBatch(async () => {
      await env.DB.prepare(
        "UPDATE sessions SET last_used_at='2000-01-01T00:00:00.000Z' WHERE id_hash=?",
      )
        .bind(idHash)
        .run();
    });
    const response = await request(
      action === 'remove'
        ? '/admin/team-memberships/' + targetId
        : '/account/teams/switch',
      action === 'remove' ? 'DELETE' : 'POST',
      action === 'remove' ? undefined : { teamId: admin.teamId },
      admin.cookie,
      admin.teamId,
      undefined,
      database,
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(await response.json()).toMatchObject({
      error: { code: 'UNAUTHORIZED' },
    });
    expect((await request('/me', 'GET', undefined, target.cookie)).status).toBe(
      200,
    );
    expect(
      await env.DB.prepare(
        "SELECT id FROM audit_logs WHERE team_id=? AND entity_type='team_membership' AND entity_id=?",
      )
        .bind(admin.teamId, targetId)
        .first(),
    ).toBeNull();
  },
);

it('returns the role attached to the new session when a switch races with a promotion', async () => {
  const admin = await loginResult(
    await signup('promotion-race-admin', { teamName: '切替競合の移動先' }),
  );
  const memberLogin = 'promotion-race-member';
  const source = await loginResult(
    await signup(memberLogin, { teamName: '切替競合の移動元' }),
  );
  const member = await loginResult(
    await write('/account/teams/join', source, {
      inviteCode: await invite(admin),
    }),
  );
  const sourceAgain = await loginResult(
    await write('/account/teams/switch', member, { teamId: source.teamId }),
  );
  const targetId = await accountId(memberLogin);
  const db = beforeBatch(async () => {
    const promoted = await request(
      '/admin/team-memberships/' + targetId,
      'PATCH',
      undefined,
      admin.cookie,
      admin.teamId,
    );
    expect(promoted.status).toBe(200);
  });
  const switched = await loginResult(
    await request(
      '/account/teams/switch',
      'POST',
      { teamId: admin.teamId },
      sourceAgain.cookie,
      source.teamId,
      undefined,
      db,
    ),
  );
  expect(switched).toMatchObject({ teamId: admin.teamId, role: 'admin' });
  expect(
    await (await request('/me', 'GET', undefined, switched.cookie)).json(),
  ).toMatchObject({ data: { teamId: admin.teamId, role: 'admin' } });
});

async function provisioningCounts() {
  const tables = [
    'teams',
    'personal_accounts',
    'team_logins',
    'lunch_menus',
    'account_team_memberships',
    'sessions',
  ];
  const results = await env.DB.batch<{ count: number }>(
    tables.map((table) =>
      env.DB.prepare(`SELECT count(*) AS count FROM ${table}`),
    ),
  );
  return Object.fromEntries(
    tables.map((table, index) => [table, results[index].results[0].count]),
  );
}

async function expectRateLimited(response: Response) {
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('3600');
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(await response.json()).toMatchObject({
    error: { code: 'RATE_LIMITED' },
  });
}

it('creation limits gate public signup before account lookup and preserve invitation and expiry', async () => {
  const owner = await loginResult(
    await signup('quota-owner', { teamName: '作成制限の架空チーム' }),
  );
  for (const attempt of [1, 2]) {
    await loginResult(
      await signup(`quota-public-${attempt}`, { teamName: '公開作成の枠' }),
    );
  }
  const before = await provisioningCounts();
  const db = new Proxy(env.DB, {
    get(database, property) {
      if (property === 'prepare')
        return (sql: string) => {
          expect(sql).not.toContain('personal_accounts');
          return database.prepare(sql);
        };
      const value: unknown = Reflect.get(database, property);
      return typeof value === 'function' ? value.bind(database) : value;
    },
  });
  await expectRateLimited(
    await request(
      '/auth/personal/signup',
      'POST',
      { loginName: 'quota-denied', password, teamName: '上限の架空チーム' },
      undefined,
      undefined,
      undefined,
      db,
    ),
  );
  expect(await provisioningCounts()).toEqual(before);
  const guest = await loginResult(
    await signup('quota-invite', { inviteCode: await invite(owner) }),
  );
  expect(guest).toMatchObject({ teamId: owner.teamId, role: 'general' });
  await loginResult(
    await write('/account/teams', owner, { teamName: '認証済みの作成枠' }),
  );

  now += 60 * 60_000;
  await loginResult(
    await signup('quota-expired', { teamName: '枠が再開した架空チーム' }),
  );
});

it('creation limits preserve stored rows and the session when signed-in creation is denied', async () => {
  let owner = await loginResult(
    await signup('quota-signed-in', { teamName: '作成元の架空チーム' }),
  );
  for (let attempt = 0; attempt < 5; attempt++) {
    owner = await loginResult(
      await write('/account/teams', owner, { teamName: '作成先の架空チーム' }),
    );
  }
  const before = await provisioningCounts();
  await expectRateLimited(
    await write('/account/teams', owner, { teamName: '上限の架空チーム' }),
  );
  expect(await provisioningCounts()).toEqual(before);
  expect((await request('/me', 'GET', undefined, owner.cookie)).status).toBe(
    200,
  );
});

it('creation limits gate concurrent creation at ten memberships and preserve invitation joins', async () => {
  const loginName = 'quota-cap';
  const owner = await loginResult(
    await signup(loginName, { teamName: '所属上限の架空チーム' }),
  );
  const otherSession = await loginResult(
    await request('/auth/login', 'POST', { loginName, password }),
  );
  const account = await accountId(loginName);
  const groups = Array.from({ length: 8 }, (_, i) => `quota-membership-${i}`);
  await env.DB.batch(
    groups.flatMap((id) => [
      env.DB.prepare('INSERT INTO teams(id,name) VALUES (?,?)').bind(id, id),
      env.DB.prepare(
        "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,'general',?,'','',100000)",
      ).bind(id, id, id),
      env.DB.prepare(
        'INSERT INTO account_team_memberships(account_id,team_id,login_id) VALUES (?,?,?)',
      ).bind(account, id, id),
    ]),
  );

  const before = await provisioningCounts();
  const sessions = [owner, otherSession];
  const attempts = await Promise.all(
    sessions.map((session) =>
      write('/account/teams', session, { teamName: '同時作成の架空チーム' }),
    ),
  );
  expect(attempts.map(({ status }) => status).sort()).toEqual([200, 403]);
  const deniedIndex = attempts.findIndex(({ status }) => status === 403);
  expect(await attempts[deniedIndex].json()).toMatchObject({
    error: { code: 'FORBIDDEN' },
  });
  expect(attempts[deniedIndex].headers.get('Set-Cookie')).toBeNull();
  expect(await provisioningCounts()).toEqual({
    ...before,
    teams: before.teams + 1,
    team_logins: before.team_logins + 2,
    lunch_menus: before.lunch_menus + 5,
    account_team_memberships: before.account_team_memberships + 1,
  });
  const invitationOwner = await loginResult(
    await signup('quota-inviting', { teamName: '招待元の架空チーム' }),
  );
  const joined = await loginResult(
    await write('/account/teams/join', sessions[deniedIndex], {
      inviteCode: await invite(invitationOwner),
    }),
  );
  expect(joined).toMatchObject({
    teamId: invitationOwner.teamId,
    role: 'general',
  });
});
