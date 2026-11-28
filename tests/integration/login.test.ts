import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { migrate, seed } from './fixtures';

const origin = 'https://schedule.test';
const password = 'fixture phrase for login';
const salt = '01'.repeat(16);
let now = Date.parse('2026-11-30T12:00:00Z');
const clock = () => now;
const ip = () => '192.0.2.1';
const app = createApp({ now: clock, ip });
const secondWorker = createApp({ now: clock, ip });
const bindings = {
  ...env,
  API_RATE_LIMITER: { limit: async () => ({ success: true }) },
};
const login = (
  loginName: string,
  supplied: string,
  worker = app,
  DB = env.DB,
) =>
  worker.request(
    `${origin}/api/auth/login`,
    {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginName, password: supplied }),
    },
    { ...bindings, DB },
  );

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bytes = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: new Uint8Array(16).fill(1),
        iterations: 100_000,
      },
      key,
      256,
    ),
  );
  const hash = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  await env.DB.prepare(
    "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('login-test','team-musasabi-demo','general','fixture-login',?,?,100000)",
  )
    .bind(hash, salt)
    .run();
});

it('TC-023/036 logs in, stores only a session digest, refreshes and expires at 30 days', async () => {
  const response = await login(' FIXTURE-LOGIN ', password);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const cookie = response.headers.get('Set-Cookie')!;
  expect(cookie).toMatch(
    /^__Host-musasabi=[0-9a-f]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000$/,
  );
  const token = cookie.split(';')[0].split('=')[1];
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)),
  );
  const hash = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(
    '',
  );
  expect(
    await env.DB.prepare(
      "SELECT id_hash FROM sessions WHERE login_id='login-test'",
    ).first('id_hash'),
  ).toBe(hash);
  expect(hash).not.toBe(token);
  const me = () =>
    app.request(
      `${origin}/api/me`,
      { headers: { Cookie: cookie.split(';')[0] } },
      bindings,
    );
  now += 30 * 86_400_000 - 1;
  expect((await me()).status).toBe(200);
  now += 30 * 86_400_000;
  expect((await me()).status).toBe(401);
});

it('TC-032 shares a strict five-failure lock across workers and does not distinguish unknown names', async () => {
  const unknown = await login('does-not-exist', 'wrong');
  const known = await login('fixture-login', 'wrong');
  expect(known.status).toBe(401);
  expect(unknown.status).toBe(401);
  expect(await unknown.json()).toEqual(await known.json());
  const failures = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      login('Fixture-Login', 'wrong', i % 2 ? app : secondWorker),
    ),
  );
  expect(failures.map((r) => r.status).sort()).toEqual([401, 401, 401, 429]);
  const locked = await login('fixture-login', password, secondWorker);
  expect(locked.status).toBe(429);
  expect(locked.headers.get('Retry-After')).toBe('900');
  now += 15 * 60_000;
  expect((await login('fixture-login', password)).status).toBe(200);
});

it('does not issue a session if the verified credential changed at commit', async () => {
  const sessionCount = () =>
    env.DB.prepare(
      "SELECT count(*) AS n FROM sessions WHERE login_id='login-test'",
    ).first('n');
  const before = await sessionCount();
  const db = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'batch')
        return async (queries: D1PreparedStatement[]) => {
          await target
            .prepare("UPDATE team_logins SET salt=? WHERE id='login-test'")
            .bind('02'.repeat(16))
            .run();
          return target.batch(queries);
        };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const response = await login('fixture-login', password, app, db);
  expect(response.status).toBe(401);
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(await sessionCount()).toBe(before);
});
