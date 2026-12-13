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
  const response = await fetch(origin + path);
  expect(response.status).toBe(200);
  return response.json();
};
const save = (member: string, value: unknown) =>
  fetch(`${origin}${participants}/${member}`, {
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
  return (await env.DB.batch<Record<string, unknown>>(queries)).map(
    ({ results }) => results,
  );
};

it('upgrades populated 0000 preserving old business data and adding nullable member and event fields', async () => {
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
  await db
    .prepare(
      "UPDATE event_participants SET attendance='present',carpool='required',lunch_type=2,version=2,updated_by_role='admin',updated_at='2026-11-30T15:00:00.000Z' WHERE event_id='demo-event-01' AND member_id='demo-member-01'",
    )
    .run();
  const before = await businessSnapshot();
  await migrate(db, 'after-initial');
  for (const table of [
    'team_logins',
    'sessions',
    'audit_logs',
    'team_settings',
    'auth_failures',
  ]) {
    expect(
      await db.prepare(`SELECT count(*) AS total FROM ${table}`).first('total'),
    ).toBe(0);
  }
  const [teams, members, ...rest] = await businessSnapshot();
  const [beforeTeams, beforeMembers, ...beforeRest] = before;
  expect(teams).toEqual(
    beforeTeams.map((team) => ({ ...team, shared_login_disabled_at: null })),
  );
  expect(members).toEqual(
    beforeMembers.map((member) => ({
      ...member,
      jersey_number: null,
      joined_at: null,
      left_at: null,
      display_order: null,
    })),
  );
  const [events, participantRows, menus, eventMenus, schema] = rest;
  const [
    beforeEvents,
    beforeParticipants,
    beforeMenus,
    beforeEventMenus,
    beforeSchema,
  ] = beforeRest;
  expect(events).toEqual(
    beforeEvents.map((row) => ({
      ...row,
      recurrence_id: null,
      lunch_menu_custom: 0,
      duty_surname: null,
      lunch_photo_1_key: null,
      lunch_photo_2_key: null,
    })),
  );
  expect(participantRows).toEqual(
    beforeParticipants.map((row) => ({
      ...row,
      attendance_detail: null,
      carpool_detail: null,
      lunch_quantity: null,
      lunch_orders: null,
      remarks: null,
    })),
  );
  const withMenuDefaults = (row: Record<string, unknown>) => ({
    ...row,
    price_yen: null,
    description: null,
    image_key: null,
    enabled: 1,
  });
  expect(menus).toEqual(beforeMenus.map(withMenuDefaults));
  expect(eventMenus).toEqual(beforeEventMenus.map(withMenuDefaults));
  const unchangedSchema = (rows: Record<string, unknown>[]) =>
    rows.filter(
      (row) =>
        !['members', 'event_participants', 'event_lunch_menus'].includes(
          String(row.name),
        ),
    );
  const afterSchema = unchangedSchema(schema);
  const addedIndexes = [
    ['events_team_recurrence_date', 'events'],
    ['events_scheduled_date', 'events'],
    ['events_lunch_photo_1_ref', 'events'],
    ['events_lunch_photo_2_ref', 'events'],
    ['lunch_menus_image_ref', 'lunch_menus'],
    ['event_lunch_menus_image_ref', 'event_lunch_menus'],
  ];
  for (const [name, table] of addedIndexes) {
    expect(afterSchema).toContainEqual(
      expect.objectContaining({ type: 'index', name, tbl_name: table }),
    );
  }
  const eventSchema = afterSchema.find((row) => row.name === 'events');
  const addedColumn = ', `recurrence_id` text REFERENCES event_recurrences(id)';
  expect(eventSchema?.sql).toContain(addedColumn);
  const newMenuFlag = ', `lunch_menu_custom` integer DEFAULT false NOT NULL';
  expect(eventSchema?.sql).toContain(newMenuFlag);
  const eventDisplayColumns =
    ', `duty_surname` text, `lunch_photo_1_key` text, `lunch_photo_2_key` text';
  expect(eventSchema?.sql).toContain(eventDisplayColumns);
  const menuColumns =
    ', `price_yen` integer, `description` text, `image_key` text, `enabled` integer DEFAULT true NOT NULL';
  const normalizedSchema = afterSchema
    .filter((row) => !addedIndexes.some(([name]) => row.name === name))
    .map((row) => {
      if (row.name === 'events')
        return {
          ...row,
          sql: String(row.sql)
            .replace(addedColumn, '')
            .replace(newMenuFlag, '')
            .replace(eventDisplayColumns, ''),
        };
      if (row.name === 'teams') {
        const disabledAt = ', `shared_login_disabled_at` text';
        expect(row.sql).toContain(disabledAt);
        return { ...row, sql: String(row.sql).replace(disabledAt, '') };
      }
      if (row.name === 'lunch_menus') {
        expect(row.sql).toContain(menuColumns);
        return { ...row, sql: String(row.sql).replace(menuColumns, '') };
      }
      return row;
    });
  expect(normalizedSchema).toEqual(unchangedSchema(beforeSchema));
  expect(await db.prepare('PRAGMA foreign_key_check').all()).toMatchObject({
    results: [],
  });
  const migrated = await businessSnapshot();
  await db
    .prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('fixture-admin','team-musasabi-demo','admin','fixture-admin','fixture','fixture',100000)",
    )
    .run();
  await db
    .prepare(
      "INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,'fixture-admin',?)",
    )
    .bind(await digest(token), new Date(clock()).toISOString())
    .run();
  const beforeApi = await Promise.all(
    ['/api/events?month=2026-12', event, participants, `${event}/summary`].map(
      read,
    ),
  );
  expect(beforeApi[2]).toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({
          memberId: 'demo-member-01',
          version: 2,
          attendance: 'present',
          lunchQuantity: 1,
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

  expect((await fetch(`${origin}/api/events/foreign`)).status).toBe(404);

  const update = {
    attendance: 'present',
    carpool: 'not_required',
    lunchType: 4,
  };
  const stale = await save('demo-member-01', { ...update, version: 1 });
  expect(stale.status).toBe(409);
  expect(await businessSnapshot()).toEqual(migrated);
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
    updated_by_name: 'fixture-admin',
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
