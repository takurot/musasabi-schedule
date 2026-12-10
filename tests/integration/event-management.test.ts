import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.42' });
const roles = { admin: 'a'.repeat(64), general: 'b'.repeat(64) };
const origin = 'https://schedule.test';
const draft = {
  title: 'Fixture event',
  eventType: 'practice',
  eventDate: '2026-12-15',
  targetType: 'grades',
  targetFilter: [1],
};
const api = (
  method: string,
  path: string,
  role: keyof typeof roles,
  body?: unknown,
  operationId?: string,
  db = env.DB,
) =>
  app.request(
    origin + path,
    {
      method,
      headers: {
        Origin: origin,
        Cookie: `__Host-musasabi=${roles[role]}`,
        'Content-Type': 'application/json',
        ...(operationId ? { 'X-Operation-Id': operationId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    {
      ...env,
      DB: db,
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
    },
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
      .bind(await digest(roles[role]), role, new Date(now).toISOString())
      .run();
  }
});

const snapshot = () =>
  env.DB.batch(
    ['events', 'event_participants', 'event_lunch_menus', 'audit_logs'].map(
      (table) => env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`),
    ),
  ).then((results) => results.map((r) => r.results));

it.each([
  ['PATCH', '/api/members/:id', 'demo-member-01', { lastName: '架空' }],
  [
    'POST',
    '/api/members/:id/future-events',
    'demo-member-01',
    { preview: true },
  ],
  ['DELETE', '/api/events/:id', 'demo-event-01', undefined],
  ['GET', '/api/admin/events/:id', 'demo-event-01', undefined],
  ['PATCH', '/api/events/:id', 'demo-event-01', draft],
  ['POST', '/api/events/:id/lunch-menus/refresh', 'demo-event-01', undefined],
] as const)(
  'denies %s %s to general users before accessing endpoint data',
  async (method, path, existingId, body) => {
    const prepared: string[] = [];
    const db = new Proxy(env.DB, {
      get(database, property) {
        if (property === 'prepare')
          return (sql: string) => {
            prepared.push(sql);
            return database.prepare(sql);
          };
        const value: unknown = Reflect.get(database, property);
        return typeof value === 'function' ? value.bind(database) : value;
      },
    });
    const missingId = 'fixture-missing';
    const authQuery = /^(?:SELECT s\.id_hash AS idHash|UPDATE sessions AS s)/;
    for (const id of [existingId, missingId]) {
      prepared.length = 0;
      const denied = await api(
        method,
        path.replace(':id', id),
        'general',
        body,
        undefined,
        db,
      );
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({
        error: { code: 'FORBIDDEN' },
      });
      expect(prepared).toEqual([expect.stringMatching(authQuery)]);
    }
    const missing = await api(
      method,
      path.replace(':id', missingId),
      'admin',
      body,
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
  },
);

it('TC-015 restricts real create/delete, preserves denied snapshots, and permits admin controls', async () => {
  const before = await snapshot();
  const summaryBefore = await (
    await api('GET', '/api/events/demo-event-01/summary', 'admin')
  ).json();
  expect((await api('POST', '/api/events', 'general', draft)).status).toBe(403);
  expect(
    (await api('DELETE', '/api/events/demo-event-01', 'general')).status,
  ).toBe(403);
  expect(await snapshot()).toEqual(before);
  expect(
    await (
      await api('GET', '/api/events/demo-event-01/summary', 'admin')
    ).json(),
  ).toEqual(summaryBefore);
  const created = await api('POST', '/api/events', 'admin', draft);
  expect(created.status).toBe(200);
  const {
    data: { id },
  } = await created.json<{ data: { id: string } }>();
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM event_participants WHERE event_id=? AND attendance='unanswered'",
    )
      .bind(id)
      .first('n'),
  ).toBe(5);
  expect(
    await env.DB.prepare(
      'SELECT count(*) AS n FROM event_lunch_menus WHERE event_id=?',
    )
      .bind(id)
      .first('n'),
  ).toBe(5);
  expect((await api('DELETE', `/api/events/${id}`, 'admin')).status).toBe(200);
  expect((await api('GET', `/api/events/${id}`, 'admin')).status).toBe(404);
  expect(
    await env.DB.prepare(
      'SELECT count(*) AS n FROM event_participants WHERE event_id=?',
    )
      .bind(id)
      .first('n'),
  ).toBe(5);
  expect(
    (
      await env.DB.prepare(
        'SELECT action FROM audit_logs WHERE entity_id=? ORDER BY rowid',
      )
        .bind(id)
        .all()
    ).results,
  ).toEqual([{ action: 'create' }, { action: 'delete' }]);
});

it('rolls back event, participants, and lunch snapshot if the audit fails', async () => {
  const before = await snapshot();
  await env.DB.prepare(
    "CREATE TRIGGER fixture_event_audit BEFORE INSERT ON audit_logs BEGIN SELECT RAISE(ABORT,'fixture'); END",
  ).run();
  try {
    expect((await api('POST', '/api/events', 'admin', draft)).status).toBe(500);
  } finally {
    await env.DB.prepare('DROP TRIGGER fixture_event_audit').run();
  }
  expect(await snapshot()).toEqual(before);
});

it('TC-020/021 confirms answered exclusions, rejects stale review and restores saved data', async () => {
  const target = '/api/events/demo-event-01';
  const make = {
    ...draft,
    targetType: 'members',
    targetFilter: ['demo-member-02'],
  };
  await env.DB.prepare(
    "UPDATE event_participants SET attendance='present',version=2,lunch_type=2 WHERE event_id='demo-event-01' AND member_id='demo-member-01'",
  ).run();
  const preview = await api('PATCH', target, 'admin', make);
  expect(preview.status).toBe(409);
  const {
    error: {
      details: { confirmation },
    },
  } = await preview.json<{ error: { details: { confirmation: string } } }>();
  const stored = () =>
    env.DB.prepare(
      "SELECT attendance,lunch_type,version,excluded_at FROM event_participants WHERE event_id='demo-event-01' AND member_id='demo-member-01'",
    ).first();
  expect(await stored()).toMatchObject({
    attendance: 'present',
    version: 2,
    excluded_at: null,
  });
  await env.DB.prepare(
    "UPDATE event_participants SET version=3 WHERE event_id='demo-event-01' AND member_id='demo-member-01'",
  ).run();
  const stale = await api('PATCH', target, 'admin', { ...make, confirmation });
  expect(stale.status).toBe(409);
  const updated = await stale.json<{
    error: { details: { confirmation: string } };
  }>();
  expect(
    (
      await api('PATCH', target, 'admin', {
        ...make,
        confirmation: updated.error.details.confirmation,
      })
    ).status,
  ).toBe(200);
  expect(await stored()).toMatchObject({
    attendance: 'present',
    lunch_type: 2,
    version: 3,
    excluded_at: expect.any(String),
  });
  expect(
    (
      await api('PATCH', target, 'admin', {
        ...make,
        targetType: 'all',
        targetFilter: null,
      })
    ).status,
  ).toBe(200);
  expect(await stored()).toMatchObject({
    attendance: 'present',
    lunch_type: 2,
    version: 3,
    excluded_at: null,
  });
});

it('rejects invalid date, URL scheme, duplicate targets and missing members without writing', async () => {
  const before = await snapshot();
  for (const body of [
    { ...draft, eventDate: '2026-02-30' },
    { ...draft, mapUrl: 'javascript:alert(1)' },
    { ...draft, startTime: '12:00', endTime: '11:00' },
  ]) {
    expect((await api('POST', '/api/events', 'admin', body)).status).toBe(400);
  }
  expect(
    (
      await api('POST', '/api/events', 'admin', {
        ...draft,
        targetType: 'groups',
        targetFilter: null,
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await api('POST', '/api/events', 'admin', {
        ...draft,
        targetFilter: [1, 1],
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await api('POST', '/api/events', 'admin', {
        ...draft,
        targetType: 'members',
        targetFilter: ['none'],
      })
    ).status,
  ).toBe(422);
  expect((await api('GET', '/api/admin/events/nope', 'admin')).status).toBe(
    404,
  );
  expect(
    (await api('GET', '/api/admin/events/demo-event-01', 'general')).status,
  ).toBe(403);
  expect(
    (await api('GET', '/api/admin/events/demo-event-01', 'admin')).status,
  ).toBe(200);
  expect(
    (await api('PATCH', '/api/events/demo-event-01', 'general', draft)).status,
  ).toBe(403);
  expect(await snapshot()).toEqual(before);
});

it('stores a reschedule audit transition for the later notification consumer', async () => {
  await env.DB.prepare(
    "UPDATE events SET event_date='2026-12-15' WHERE id='demo-event-01'",
  ).run();
  expect(
    (
      await api('PATCH', '/api/events/demo-event-01', 'admin', {
        ...draft,
        eventDate: '2026-12-21',
        targetType: 'all',
        targetFilter: null,
      })
    ).status,
  ).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT json_extract(before_json,'$.eventDate') AS previous,json_extract(after_json,'$.eventDate') AS next FROM audit_logs WHERE entity_id='demo-event-01' AND action='reschedule' ORDER BY rowid DESC",
    ).first(),
  ).toEqual({ previous: '2026-12-15', next: '2026-12-21' });
});

it('does not silently add a newly joined player on a metadata-only edit', async () => {
  await env.DB.prepare(
    "INSERT INTO members(id,team_id,last_name,first_name,grade) VALUES ('new-active','team-musasabi-demo','架空','新規',1)",
  ).run();
  expect(
    (
      await api('PATCH', '/api/events/demo-event-01', 'admin', {
        ...draft,
        title: 'changed metadata',
        targetType: 'all',
        targetFilter: null,
      })
    ).status,
  ).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM event_participants WHERE member_id='new-active'",
    ).first('n'),
  ).toBe(0);
});

it('retries a committed create and edit as readback, not another business update', async () => {
  const createKey = crypto.randomUUID();
  const created = await api('POST', '/api/events', 'admin', draft, createKey);
  expect(created.status).toBe(200);
  const result = await created.json<{ data: { id: string } }>();
  const { id } = result.data;
  const afterCreate = await snapshot();
  expect(
    await (await api('POST', '/api/events', 'admin', draft, createKey)).json(),
  ).toEqual(result);
  expect(await snapshot()).toEqual(afterCreate);
  const editKey = crypto.randomUUID();
  const path = `/api/events/${id}`;
  const edit = { ...draft, title: 'Revised fixture' };
  const changes = await api('PATCH', path, 'admin', edit, editKey);
  expect(changes.status).toBe(200);
  const committed = await changes.json();
  const afterEdit = await snapshot();
  expect(
    await (await api('PATCH', path, 'admin', edit, editKey)).json(),
  ).toEqual(committed);
  expect(
    await (
      await api('GET', `/api/admin/operations/${editKey}`, 'admin')
    ).json(),
  ).toEqual(committed);
  expect(await snapshot()).toEqual(afterEdit);
  expect(
    (
      await env.DB.prepare(
        'SELECT id,operation_key,after_json FROM audit_logs WHERE entity_id=? ORDER BY rowid',
      )
        .bind(id)
        .all<{ id: string; operation_key: string; after_json: string }>()
    ).results.map((row) => ({
      independent: row.id !== row.operation_key,
      title: JSON.parse(row.after_json).title,
    })),
  ).toEqual([
    { independent: true, title: draft.title },
    { independent: true, title: edit.title },
  ]);
});

it('does not save a new receipt when its staged business write cannot apply', async () => {
  const before = await snapshot();
  const operationId = crypto.randomUUID();
  await env.DB.prepare(
    'CREATE TRIGGER fixture_event_write BEFORE INSERT ON events BEGIN SELECT RAISE(IGNORE); END',
  ).run();
  try {
    expect(
      (await api('POST', '/api/events', 'admin', draft, operationId)).status,
    ).toBe(500);
  } finally {
    await env.DB.prepare('DROP TRIGGER fixture_event_write').run();
  }
  expect(await snapshot()).toEqual(before);
  expect(
    (await api('GET', `/api/admin/operations/${operationId}`, 'admin')).status,
  ).toBe(404);
  expect(
    (await api('POST', '/api/events', 'admin', draft, operationId)).status,
  ).toBe(200);
});
it('preserves an omitted end time and moves an omitted deadline with the event date', async () => {
  const legacy = {
    ...draft,
    endTime: '14:00',
    responseDeadline: '2026-12-14T08:00:00.000Z',
  };
  const created = await api('POST', '/api/events', 'admin', legacy);
  const {
    data: { id },
  } = await created.json<{ data: { id: string } }>();
  const path = `/api/events/${id}`;
  const moved = await api('PATCH', path, 'admin', {
    ...draft,
    eventDate: '2026-12-17',
    deadlinePreview: [['2026-12-17', '2026-12-16T08:00:00.000Z']],
  });
  expect(moved.status).toBe(200);
  expect(await (await api('GET', path, 'admin')).json()).toMatchObject({
    data: {
      endTime: '14:00',
      responseDeadline: '2026-12-16T08:00:00.000Z',
    },
  });
  expect(
    (
      await api('PATCH', path, 'admin', {
        ...draft,
        eventDate: '2026-12-18',
        deadlinePreview: [],
      })
    ).status,
  ).toBe(409);
});

it('saves one event menu without overwriting a concurrent schedule edit', async () => {
  const created = await api('POST', '/api/events', 'admin', draft);
  const {
    data: { id },
  } = await created.json<{ data: { id: string } }>();
  const path = `/api/events/${id}`;
  const menuPath = `${path}/lunch-menus`;
  const { data } = await (
    await api('GET', menuPath, 'admin')
  ).json<{
    data: {
      editBaseline: string;
      menus: {
        menuNumber: number;
        name: string | null;
        priceYen: number | null;
        description: string | null;
        enabled: boolean;
      }[];
    };
  }>();
  const menus = data.menus.map(
    ({ menuNumber, name, priceYen, description, enabled }) => ({
      menuNumber,
      name,
      priceYen,
      description,
      enabled,
    }),
  );
  menus[0].name = '弁当A';
  const body = { editBaseline: data.editBaseline, menus };
  expect(
    (await api('PATCH', path, 'admin', { ...draft, meetingTime: '10:00' }))
      .status,
  ).toBe(200);
  expect((await api('PATCH', menuPath, 'general', body)).status).toBe(403);
  expect((await api('PATCH', menuPath, 'admin', body)).status).toBe(200);
  expect((await api('PATCH', menuPath, 'admin', body)).status).toBe(409);
  expect(await (await api('GET', path, 'admin')).json()).toMatchObject({
    data: { meetingTime: '10:00' },
  });
  expect(await (await api('GET', menuPath, 'admin')).json()).toMatchObject({
    data: {
      menus: expect.arrayContaining([
        expect.objectContaining({ name: '弁当A' }),
      ]),
    },
  });
});

it('rejects target expansion beyond the single operation bound without modifying previous data', async () => {
  await env.DB.prepare(
    `WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<501)
    INSERT INTO members(id,team_id,last_name,first_name,grade,group_name) SELECT 'extra-'||n,'team-musasabi-demo','架空','境界',1,'extra' FROM nums`,
  ).run();
  const before = await snapshot();
  const path = '/api/events/demo-event-02';
  const response = await api('PATCH', path, 'admin', {
    ...draft,
    targetType: 'groups',
    targetFilter: ['extra'],
  });
  expect(response.status).toBe(422);
  expect(await snapshot()).toEqual(before);
});
