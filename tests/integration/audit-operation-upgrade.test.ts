import { env } from 'cloudflare:workers';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { expect, it } from 'vitest';
import { migrate, seed } from './fixtures';

const origin = 'http://localhost';
const clock = () => Date.parse('2026-12-01T00:00:00Z');
const token = 'a'.repeat(64);
const app = createApp({ ip: () => '192.0.2.2', now: clock });
const fetch = (input: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set('Cookie', `__Host-musasabi=${token}`);
  return app.request(
    input,
    { ...init, headers },
    {
      DB: env.DB,
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
    },
  );
};
const baseTables = [
  'teams',
  'members',
  'events',
  'event_participants',
  'lunch_menus',
  'event_lunch_menus',
];
const read = async (path: string) => {
  const response = await fetch(origin + path);
  expect(response.status).toBe(200);
  return response.json();
};
const businessSnapshot = async () =>
  (
    await env.DB.batch(
      baseTables.map((table) =>
        env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`),
      ),
    )
  ).map((r) => r.results);

it('keeps pre-upgrade audit data and operation result readable without assigning a new marker', async () => {
  await migrate(env.DB, 'before-audit-key');
  await seed(env.DB);
  const team = 'team-musasabi-demo';
  const login = 'fixture-legacy';
  await env.DB.prepare(
    "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,'admin',?,'fixture','fixture',100000)",
  )
    .bind(login, team, login)
    .run();
  await env.DB.prepare(
    'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
  )
    .bind(await digest(token), login, new Date(clock()).toISOString())
    .run();
  const key = crypto.randomUUID();
  const id = await digest(JSON.stringify(['management', team, login, key]));
  const after = JSON.stringify({
    operationDigest: await digest('fixture'),
    result: { id: 'demo-event-01' },
  });
  await env.DB.prepare(
    "INSERT INTO audit_logs(id,team_id,login_id,action,entity_type,entity_id,after_json,created_at) VALUES (?,?,?,'create','event','demo-event-01',?,?)",
  )
    .bind(id, team, login, after, new Date(clock()).toISOString())
    .run();
  const business = await businessSnapshot();
  await migrate(env.DB, 'audit-key');
  expect(await businessSnapshot()).toEqual(business);
  await migrate(env.DB, 'after-audit-key');
  expect(await read(`/api/admin/operations/${key}`)).toMatchObject({
    data: { id: 'demo-event-01' },
  });
  expect(
    await env.DB.prepare(
      'SELECT id,after_json,operation_key FROM audit_logs WHERE id=?',
    )
      .bind(id)
      .first(),
  ).toEqual({ id, after_json: after, operation_key: null });
});
