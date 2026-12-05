import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.69' });
const origin = 'https://schedule.test';
const team = 'team-musasabi-demo';
const event = 'demo-event-01';
const member = 'demo-member-01';
const base = `/api/events/${event}`;
const tokens = {
  admin: 'a'.repeat(64),
  general: 'b'.repeat(64),
  foreign: 'c'.repeat(64),
};

function api(
  method: string,
  path: string,
  role: keyof typeof tokens,
  body?: unknown,
) {
  return app.request(
    origin + path,
    {
      method,
      headers: {
        Origin: origin,
        Cookie: `__Host-musasabi=${tokens[role]}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );
}

async function answer(id: string, patch: object, status = 200) {
  const response = await api(
    'PATCH',
    `${base}/participants/${id}`,
    'general',
    patch,
  );
  expect(response.status).toBe(status);
  return response.json();
}

beforeAll(async () => {
  const db = env.DB;
  await migrate(db, 'through-audit-key');
  await seed(db);
  await db.batch([
    db
      .prepare(
        'UPDATE events SET carpool_enabled=1, lunch_enabled=1 WHERE id=?',
      )
      .bind(event),
    db
      .prepare(
        "UPDATE event_participants SET attendance='present', lunch_type=2 WHERE event_id=? AND member_id=?",
      )
      .bind(event, member),
    db.prepare(
      "INSERT INTO teams(id,name) VALUES('transport-foreign','架空別チーム')",
    ),
    ...Object.keys(tokens).map((key) =>
      db
        .prepare(
          "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES(?,?,?,?,'fixture','fixture',100000)",
        )
        .bind(
          key,
          key === 'foreign' ? 'transport-foreign' : team,
          key === 'general' ? 'general' : 'admin',
          `transport-${key}`,
        ),
    ),
  ]);
  await migrate(db, 'after-audit-key');
  for (const [role, token] of Object.entries(tokens)) {
    await db
      .prepare(
        'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES(?,?,?)',
      )
      .bind(await digest(token), role, new Date(now).toISOString())
      .run();
  }
});

it('migrates a legacy order to one and atomically saves, prices and exports multiple lunches', async () => {
  const read = await api('GET', `${base}/participants`, 'general');
  expect(await read.json()).toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({
          memberId: member,
          lunchType: 2,
          lunchQuantity: 1,
        }),
      ]),
    },
  });
  await env.DB.prepare(
    'UPDATE event_lunch_menus SET price_yen=350 WHERE team_id=? AND event_id=? AND menu_number=2',
  )
    .bind(team, event)
    .run();
  expect(await answer(member, { version: 1, lunchQuantity: 3 })).toMatchObject({
    data: { lunchType: 2, lunchQuantity: 3, version: 2 },
  });
  const totals = await api('GET', `${base}/summary`, 'general');
  expect(await totals.json()).toMatchObject({
    data: {
      lunch: {
        total: 3,
        byType: [0, 3, 0, 0, 0],
        pricing: { totalYen: 1050 },
      },
    },
  });
  const csv = await app.request(
    origin + `${base}/export?type=lunch-orders`,
    {
      headers: {
        Cookie: `__Host-musasabi=${tokens.admin}`,
        'X-Musasabi-Export': '1',
      },
    },
    { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );
  expect(csv.status).toBe(200);
  expect(await csv.text()).toMatch(/弁当,個数\r?\n[^\n]+,2,3/);
  await answer(member, { version: 1, lunchQuantity: 7 }, 409);
  await answer(member, { version: 2, lunchQuantity: 11 }, 422);
  await answer(member, { version: 2, lunchQuantity: 0 }, 422);
  await env.DB.prepare(
    'UPDATE event_lunch_menus SET enabled=0 WHERE team_id=? AND event_id=? AND menu_number=2',
  )
    .bind(team, event)
    .run();
  await answer(member, { version: 2, lunchQuantity: 4 }, 422);
  await answer(member, { version: 2, lunchQuantity: 2 });
  await env.DB.prepare('UPDATE events SET lunch_enabled=0 WHERE id=?')
    .bind(event)
    .run();
  expect(
    await answer(member, { version: 3, carpool: 'required' }),
  ).toMatchObject({
    data: { lunchType: 2, lunchQuantity: 2, version: 4 },
  });
  expect(
    await answer(member, { version: 4, attendance: 'absent' }),
  ).toMatchObject({
    data: { lunchType: 0, lunchQuantity: 0, version: 5 },
  });
  await env.DB.prepare('UPDATE events SET lunch_enabled=1 WHERE id=?')
    .bind(event)
    .run();
});

it('retires driver and allocation routes while keeping historical records and ride answers', async () => {
  const historicalInput = '{"historical":true}';
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO event_drivers(id,team_id,event_id,display_name,seats) VALUES('legacy-driver',?,?,?,2)",
    ).bind(team, event, '架空 運転手'),
    env.DB.prepare(
      'INSERT INTO event_carpool_plans(team_id,event_id,input) VALUES(?,?,?)',
    ).bind(team, event, historicalInput),
  ]);
  for (const [method, path] of [
    ['GET', 'drivers'],
    ['POST', 'drivers'],
    ['PATCH', 'drivers/legacy-driver'],
    ['GET', 'carpool-plan'],
    ['POST', 'carpool-plan'],
  ]) {
    expect((await api(method, `${base}/${path}`, 'admin')).status).toBe(404);
  }

  const id = 'demo-member-02';
  expect(
    await answer(id, {
      version: 1,
      attendance: 'present',
      carpool: 'required',
    }),
  ).toMatchObject({ data: { attendance: 'present', carpool: 'required' } });
  expect(
    await (await api('GET', `${base}/summary`, 'general')).json(),
  ).toMatchObject({ data: { carpool: { required: 1 } } });
  expect(
    await env.DB.prepare(
      'SELECT input FROM event_carpool_plans WHERE team_id=? AND event_id=?',
    )
      .bind(team, event)
      .first('input'),
  ).toBe(historicalInput);
  expect(
    await env.DB.prepare(
      "SELECT seats FROM event_drivers WHERE id='legacy-driver'",
    ).first('seats'),
  ).toBe(2);
});
