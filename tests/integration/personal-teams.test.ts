import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { createCredential } from '../../src/server/security/password';
import { migrate, seed } from './fixtures';

const origin = 'https://schedule.test';
const password = 'a fixture-only password';
let now = Date.parse('2026-12-03T03:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.1' });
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
    bindings,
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
