import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { createCredential } from '../../src/server/security/password';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const origin = 'https://schedule.test';
const adminPassword = 'fixture admin phrase';
const generalPassword = 'fixture general phrase';
const replacement = 'fixture replacement phrase';
const tokens = {
  admin: 'a'.repeat(64),
  admin2: 'b'.repeat(64),
  general: 'c'.repeat(64),
  other: 'd'.repeat(64),
};
let now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.20' });
const bindings = {
  ...env,
  API_RATE_LIMITER: { limit: async () => ({ success: true }) },
};
const request = (path: string, token?: string, body?: object, method = 'PUT') =>
  app.request(
    origin + path,
    {
      method: body ? method : 'GET',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(token ? { Cookie: `__Host-musasabi=${token}` } : {}),
      },
      body: body && JSON.stringify(body),
    },
    bindings,
  );
const update = (target: string, token: string, currentPassword: string) =>
  request(`/api/admin/logins/${target}/password`, token, {
    currentPassword,
    newPassword: replacement,
  });
const me = (token: string) => request('/api/me', token);

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  await env.DB.prepare(
    "INSERT INTO teams(id,name) VALUES ('other','Other')",
  ).run();
  for (const [id, team, role, password, users] of [
    [
      'admin',
      'team-musasabi-demo',
      'admin',
      adminPassword,
      [tokens.admin, tokens.admin2],
    ],
    [
      'general',
      'team-musasabi-demo',
      'general',
      generalPassword,
      [tokens.general],
    ],
    ['other-admin', 'other', 'admin', adminPassword, [tokens.other]],
  ] as const) {
    const credential = await createCredential(password);
    await env.DB.prepare(
      'INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,?,?,?,?,?)',
    )
      .bind(
        id,
        team,
        role,
        `fixture-${id}`,
        credential.passwordHash,
        credential.salt,
        credential.iterations,
      )
      .run();
    for (const token of users)
      await env.DB.prepare(
        'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
      )
        .bind(await digest(token), id, new Date(now).toISOString())
        .run();
  }
});

it('TC-033 gates rotation by acting admin password and atomically isolates target and team', async () => {
  expect(
    (await update('general', tokens.general, generalPassword)).status,
  ).toBe(403);
  expect((await update('general', tokens.admin, 'wrong')).status).toBe(403);
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM audit_logs').first('n'),
  ).toBe(0);
  expect((await update('general', tokens.admin, adminPassword)).status).toBe(
    200,
  );
  expect((await me(tokens.general)).status).toBe(401);
  expect((await me(tokens.admin2)).status).toBe(200);
  expect((await me(tokens.other)).status).toBe(200);
  const oldLogin = await request(
    '/api/auth/login',
    undefined,
    { loginName: 'fixture-general', password: generalPassword },
    'POST',
  );
  expect(oldLogin.status).toBe(401);
  const newLogin = await request(
    '/api/auth/login',
    undefined,
    { loginName: 'fixture-general', password: replacement },
    'POST',
  );
  expect(newLogin.status).toBe(200);
  expect(
    await env.DB.prepare(
      'SELECT login_id,entity_id,before_json,after_json FROM audit_logs',
    ).first(),
  ).toEqual({
    login_id: 'admin',
    entity_id: 'general',
    before_json: null,
    after_json: null,
  });
});

it('TC-033 uses one reauthentication lock across sessions and targets and reissues only the changing admin', async () => {
  const parallel = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      update(
        i % 2 ? 'admin' : 'general',
        i % 2 ? tokens.admin : tokens.admin2,
        'wrong',
      ),
    ),
  );
  expect(parallel.map((r) => r.status).sort()).toEqual([
    403, 403, 403, 403, 429,
  ]);
  const locked = await update('admin', tokens.admin, adminPassword);
  expect(locked.status).toBe(429);
  expect(locked.headers.get('Retry-After')).toBe('900');
  expect((await me(tokens.admin)).status).toBe(200);
  expect((await update('admin', tokens.other, adminPassword)).status).toBe(200);
  now += 15 * 60_000;
  await env.DB.prepare(
    "CREATE TRIGGER fail_credential_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'fixture fault'); END",
  ).run();
  expect((await update('admin', tokens.admin, adminPassword)).status).toBe(500);
  expect((await me(tokens.admin2)).status).toBe(200);
  await env.DB.prepare('DROP TRIGGER fail_credential_audit').run();
  const changed = await update('admin', tokens.admin, adminPassword);
  expect(changed.status).toBe(200);
  expect((await me(tokens.admin)).status).toBe(401);
  expect((await me(tokens.admin2)).status).toBe(401);
  const latest = changed.headers.get('Set-Cookie')!.split(';')[0].split('=')[1];
  expect((await me(latest)).status).toBe(200);
});
