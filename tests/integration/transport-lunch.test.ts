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

it('allocates active, eligible passengers once, respects capacity and invalidates old assignments', async () => {
  const plan = `${base}/carpool-plan`;
  expect((await api('GET', plan, 'general')).status).toBe(403);
  expect((await api('POST', plan, 'general')).status).toBe(403);
  expect((await api('GET', plan, 'foreign')).status).toBe(404);
  expect((await api('POST', plan, 'foreign')).status).toBe(404);
  const first = 'demo-member-02';
  const second = 'demo-member-03';
  await env.DB.prepare(
    "UPDATE event_participants SET attendance='present',carpool='required' WHERE event_id=? AND member_id IN (?,?)",
  )
    .bind(event, first, second)
    .run();
  const driver = await api('POST', `${base}/drivers`, 'admin', {
    displayName: '架空 運転手',
    seats: 1,
  });
  expect(driver.status).toBe(200);
  const {
    data: { id: driverId },
  } = await driver.json<{ data: { id: string } }>();
  const created = await api('POST', plan, 'admin');
  expect(created.status).toBe(200);
  const expected = {
    data: {
      status: 'current',
      drivers: [{ id: driverId, seats: 1, passengers: [{ id: first }] }],
      unassigned: [{ id: second }],
    },
  };
  expect(await created.json()).toMatchObject(expected);
  expect(await (await api('POST', plan, 'admin')).json()).toMatchObject(
    expected,
  );
  expect(await (await api('GET', plan, 'admin')).json()).toMatchObject(
    expected,
  );
  await answer(first, { version: 1, lunchType: 1, lunchQuantity: 2 });
  expect(await (await api('GET', plan, 'admin')).json()).toMatchObject(
    expected,
  );
  await answer(first, { version: 2, carpool: 'not_required' });
  const stale = await api('GET', plan, 'admin');
  expect(await stale.json()).toMatchObject({
    data: {
      status: 'stale',
      drivers: [{ id: driverId, passengers: [] }],
      unassigned: [{ id: second }],
    },
  });
  await answer(first, { version: 3, carpool: 'required' });
  expect(await (await api('GET', plan, 'admin')).json()).toMatchObject({
    data: { status: 'stale' },
  });
  await answer(first, { version: 4, carpool: 'not_required' });
  expect(await (await api('POST', plan, 'admin')).json()).toMatchObject({
    data: {
      status: 'current',
      drivers: [{ id: driverId, passengers: [{ id: second }] }],
      unassigned: [],
    },
  });
  const extra = await api('POST', `${base}/drivers`, 'admin', {
    displayName: '架空 追加運転手',
    seats: 1,
  });
  expect(extra.status).toBe(200);
  const {
    data: { id: extraId },
  } = await extra.json<{ data: { id: string } }>();
  expect(
    (
      await api('PATCH', `${base}/drivers/${extraId}`, 'admin', {
        version: 1,
        cancelled: true,
      })
    ).status,
  ).toBe(200);
  expect(await (await api('GET', plan, 'admin')).json()).toMatchObject({
    data: { status: 'stale' },
  });
  const cancel = await api('PATCH', `${base}/drivers/${driverId}`, 'admin', {
    version: 1,
    cancelled: true,
  });
  expect(cancel.status).toBe(200);
  expect(await (await api('GET', plan, 'admin')).json()).toMatchObject({
    data: { status: 'stale', drivers: [], unassigned: [{ id: second }] },
  });
});
