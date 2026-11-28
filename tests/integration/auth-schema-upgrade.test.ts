import { env, exports } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { migrate, seed } from './fixtures';

const origin = 'http://localhost';
const event = '/api/events/demo-event-01';
const participants = `${event}/participants`;
const baseTables = [
  'teams',
  'members',
  'events',
  'event_participants',
  'lunch_menus',
  'event_lunch_menus',
];
const read = async (path: string) => {
  const response = await exports.default.fetch(origin + path);
  expect(response.status).toBe(200);
  return response.json();
};
const save = (member: string, value: unknown) =>
  exports.default.fetch(`${origin}${participants}/${member}`, {
    method: 'PATCH',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
const businessSnapshot = async () => {
  const queries = baseTables.map((table) =>
    env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`),
  );
  queries.push(
    env.DB.prepare(
      `SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE tbl_name IN (${baseTables.map(() => '?').join(',')}) ORDER BY name`,
    ).bind(...baseTables),
  );
  return (await env.DB.batch(queries)).map(({ results }) => results);
};

it('A0 upgrades populated 0000 without changing legacy schema, answers, exclusions, versions or fixed-team API behavior', async () => {
  const db = env.DB;
  await migrate(db, 'initial');
  await seed(db);
  await db.batch([
    db.prepare("INSERT INTO teams(id,name) VALUES ('other','Other Demo')"),
    db.prepare(
      "INSERT INTO events(id,team_id,title,event_type,event_date) VALUES ('foreign','other','Other Demo','practice','2026-12-01')",
    ),
    db.prepare(
      "UPDATE event_participants SET attendance='present',carpool='required',lunch_type=3,version=5,excluded_at='2026-11-30T15:00:00.000Z' WHERE event_id='demo-event-01' AND member_id='demo-member-03'",
    ),
  ]);
  const initialSave = await save('demo-member-01', {
    version: 1,
    attendance: 'present',
    carpool: 'required',
    lunchType: 2,
  });
  expect(initialSave.status).toBe(200);
  expect(await initialSave.json()).toMatchObject({
    data: { version: 2, attendance: 'present', lunchType: 2 },
  });
  const paths = [
    '/api/events?month=2026-12',
    event,
    participants,
    `${event}/summary`,
  ];
  const before = await businessSnapshot();
  const beforeApi = await Promise.all(paths.map(read));
  expect(beforeApi[2]).toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({
          memberId: 'demo-member-01',
          version: 2,
          attendance: 'present',
        }),
      ]),
    },
  });
  expect(beforeApi[2]).not.toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({ memberId: 'demo-member-03' }),
      ]),
    },
  });
  expect(beforeApi[3]).toMatchObject({
    data: {
      total: 29,
      present: 1,
      unanswered: 28,
      carpool: { required: 1 },
      lunch: { total: 1, byType: [0, 1, 0, 0, 0] },
    },
  });

  await migrate(db, 'after-initial');
  for (const table of [
    'team_logins',
    'sessions',
    'audit_logs',
    'team_settings',
  ]) {
    expect(
      await db.prepare(`SELECT count(*) AS total FROM ${table}`).first('total'),
    ).toBe(0);
  }
  expect(await businessSnapshot()).toEqual(before);
  expect(await Promise.all(paths.map(read))).toEqual(beforeApi);
  expect(
    (await exports.default.fetch(`${origin}/api/events/foreign`)).status,
  ).toBe(404);

  const update = {
    attendance: 'present',
    carpool: 'not_required',
    lunchType: 4,
  };
  const stale = await save('demo-member-01', { ...update, version: 1 });
  expect(stale.status).toBe(409);
  expect(await businessSnapshot()).toEqual(before);
  const saved = await save('demo-member-01', { ...update, version: 2 });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ data: { ...update, version: 3 } });
  expect(
    await db
      .prepare(
        "SELECT attendance,carpool,lunch_type,version,updated_by_name,updated_by_role FROM event_participants WHERE event_id='demo-event-01' AND member_id='demo-member-01'",
      )
      .first(),
  ).toEqual({
    attendance: 'present',
    carpool: 'not_required',
    lunch_type: 4,
    version: 3,
    updated_by_name: null,
    updated_by_role: 'admin',
  });
  expect(await read(`${event}/summary`)).toMatchObject({
    data: {
      total: 29,
      present: 1,
      unanswered: 28,
      carpool: { required: 0, notRequired: 1 },
      lunch: { total: 1, byType: [0, 0, 0, 1, 0] },
    },
  });
});
