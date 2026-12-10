import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const origin = 'https://schedule.test';
const base = '/api/events/demo-event-01';
const answer = `${base}/participants/demo-member-01`;
const roleToken = { admin: 'a'.repeat(64), general: 'b'.repeat(64) };
let now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.10' });
const api = (
  path: string,
  role: keyof typeof roleToken,
  patch?: object,
  name?: string,
  db = env.DB,
) =>
  app.request(
    origin + path,
    {
      method: patch ? 'PATCH' : 'GET',
      headers: {
        Origin: origin,
        Cookie: `__Host-musasabi=${roleToken[role]}`,
        'Content-Type': 'application/json',
        ...(name ? { 'X-Operator-Name': name } : {}),
      },
      body: patch && JSON.stringify(patch),
    },
    { DB: db, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  for (const role of ['admin', 'general'] as const) {
    await env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,'team-musasabi-demo',?,?,'fixture','fixture',100000)",
    )
      .bind(role, role, `fixture-${role}`)
      .run();
    await env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(await digest(roleToken[role]), role, new Date(now).toISOString())
      .run();
  }
});

it('TC-016/019/037 shares editability with write authorization and audits only the committed change', async () => {
  await env.DB.prepare(
    "UPDATE events SET response_deadline='2026-12-01T00:01:00.000Z' WHERE id='demo-event-01'",
  ).run();
  now += 60_000;
  const participants = await api(`${base}/participants`, 'general');
  expect(await participants.json()).toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({
          memberId: 'demo-member-01',
          editable: false,
          version: 1,
        }),
      ]),
    },
  });
  const input = {
    version: 1,
    attendance: 'present',
    carpool: 'required',
    lunchType: 2,
  };
  const denied = await api(answer, 'general', input);
  expect(denied.status).toBe(403);
  expect(await denied.json()).toMatchObject({
    error: { code: 'DEADLINE_EXCEEDED' },
  });
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM audit_logs').first('n'),
  ).toBe(0);
  const saved = await api(answer, 'admin', input, encodeURIComponent('佐藤父'));
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({
    data: { version: 2, attendance: 'present', lunchType: 2 },
  });
  const audit = await env.DB.prepare(
    "SELECT login_id,operator_name,json_extract(before_json,'$.version') AS beforeVersion,json_extract(after_json,'$.version') AS afterVersion FROM audit_logs",
  ).first();
  expect(audit).toEqual({
    login_id: 'admin',
    operator_name: 'fixture-admin',
    beforeVersion: 1,
    afterVersion: 2,
  });
});

it('rolls back the answer if the matching audit insert fails, then admits one competing CAS', async () => {
  await env.DB.prepare(
    "CREATE TRIGGER reject_fixture_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'test fault'); END",
  ).run();
  const input = { version: 2, attendance: 'absent' };
  const saved = await api(answer, 'admin', input);
  expect(saved.status).toBe(500);
  expect(
    await env.DB.prepare(
      "SELECT version FROM event_participants WHERE event_id='demo-event-01' AND member_id='demo-member-01'",
    ).first('version'),
  ).toBe(2);
  await env.DB.prepare('DROP TRIGGER reject_fixture_audit').run();
  const pair = await Promise.all([
    api(answer, 'admin', input),
    api(answer, 'admin', input),
  ]);
  expect(pair.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM audit_logs').first('n'),
  ).toBe(2);
});

it.each([
  [
    `UPDATE events SET status='cancelled' WHERE id='demo-event-01'`,
    'EVENT_CLOSED',
    403,
  ],
  [
    `UPDATE events SET deleted_at='2026-12-01T12:00:00.000Z' WHERE id='demo-event-01'`,
    'NOT_FOUND',
    404,
  ],
  [
    `UPDATE event_participants SET excluded_at='2026-12-01T12:00:00.000Z' WHERE event_id='demo-event-01' AND member_id='demo-member-02'`,
    'NOT_FOUND',
    404,
  ],
  [
    `UPDATE events SET lunch_enabled=0 WHERE id='demo-event-01'`,
    'VALIDATION_ERROR',
    422,
  ],
  [
    `UPDATE events SET response_deadline='2026-12-01T00:01:00.000Z' WHERE id='demo-event-01'`,
    'DEADLINE_EXCEEDED',
    403,
  ],
] as const)('rechecks an intervening change: %s', async (sql, code, status) => {
  await env.DB.prepare(
    "UPDATE events SET status='scheduled',deleted_at=NULL,lunch_enabled=1,response_deadline=NULL WHERE id='demo-event-01'",
  ).run();
  await env.DB.prepare(
    "UPDATE event_participants SET excluded_at=NULL WHERE event_id='demo-event-01' AND member_id='demo-member-02'",
  ).run();
  const count = () =>
    env.DB.prepare('SELECT count(*) AS n FROM audit_logs').first('n');
  const current = () =>
    env.DB.prepare(
      "SELECT * FROM event_participants WHERE event_id='demo-event-01' AND member_id='demo-member-02'",
    ).first();
  let reference;
  const before = await count();
  const db = atCommit(async () => {
    await env.DB.prepare(sql).run();
    reference = await current();
  });
  const denied = await api(
    `${base}/participants/demo-member-02`,
    'general',
    { version: 1, attendance: 'present', lunchType: 1 },
    undefined,
    db,
  );
  expect(denied.status).toBe(status);
  expect(await denied.json()).toMatchObject({ error: { code } });
  expect(await current()).toEqual(reference);
  expect(await count()).toBe(before);
});

function atCommit(effect: () => Promise<void>) {
  return new Proxy(env.DB, {
    get(target, key) {
      if (key === 'batch')
        return async (queries: D1PreparedStatement[]) => {
          await effect();
          return target.batch(queries);
        };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

it.each([false, true])(
  'returns the latest answer when the requested version appears during the write (previously excluded: %s)',
  async (excluded) => {
    const member = `${base}/participants/demo-member-02`;
    const row = () =>
      env.DB.prepare(
        "SELECT attendance, version FROM event_participants WHERE event_id='demo-event-01' AND member_id='demo-member-02'",
      ).first();
    const count = () =>
      env.DB.prepare('SELECT count(*) AS n FROM audit_logs').first('n');
    await env.DB.prepare(
      "UPDATE event_participants SET excluded_at=? WHERE event_id='demo-event-01' AND member_id='demo-member-02'",
    )
      .bind(excluded ? '2026-12-01T12:00:00.000Z' : null)
      .run();
    const before = await count();
    const db = atCommit(async () => {
      await env.DB.prepare(
        "UPDATE event_participants SET excluded_at=NULL, attendance='present', version=version+1 WHERE event_id='demo-event-01' AND member_id='demo-member-02'",
      ).run();
    });
    const version = Number((await row())?.version) + 1;
    const response = await api(
      member,
      'admin',
      { version, attendance: 'absent' },
      undefined,
      db,
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: {
        code: 'VERSION_CONFLICT',
        details: { attendance: 'present', version },
      },
    });
    expect(await row()).toEqual({ attendance: 'present', version });
    expect(await count()).toBe(before);
  },
);

it('rejects a write if the session is revoked at commit without restoring it', async () => {
  const hash = await digest(roleToken.general);
  const db = atCommit(async () => {
    await env.DB.prepare('DELETE FROM sessions WHERE id_hash=?')
      .bind(hash)
      .run();
  });
  const response = await api(
    `${base}/participants/demo-member-02`,
    'general',
    { version: 1, attendance: 'absent' },
    undefined,
    db,
  );
  expect(response.status).toBe(401);
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(
    await env.DB.prepare('SELECT id_hash FROM sessions WHERE id_hash=?')
      .bind(hash)
      .first(),
  ).toBeNull();
});
