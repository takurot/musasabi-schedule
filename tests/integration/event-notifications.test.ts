import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.46' });
const origin = 'https://schedule.test';
const team = 'team-musasabi-demo';
const adminToken = 'd'.repeat(64);
const draft = {
  title: 'Fixture notification event',
  eventType: 'practice',
  eventDate: '2026-12-05',
  targetType: 'members',
  targetFilter: ['demo-member-01', 'demo-member-02'],
};
const recurrence = {
  frequency: 'weekly',
  weekdays: [6],
  endDate: '2026-12-19',
};
const eventPath = (id: string) => '/api/events/' + id;

function api(
  method: string,
  path: string,
  body?: unknown,
  operationId?: string,
) {
  return app.request(
    origin + path,
    {
      method,
      headers: {
        Origin: origin,
        Cookie: `__Host-musasabi=${adminToken}`,
        'Content-Type': 'application/json',
        ...(operationId ? { 'X-Operation-Id': operationId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );
}

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  await env.DB.prepare(
    "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('notice-admin',?,'admin','notice-admin','fixture','fixture',100000)",
  )
    .bind(team)
    .run();
  await env.DB.prepare(
    "INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,'notice-admin',?)",
  )
    .bind(await digest(adminToken), new Date(now).toISOString())
    .run();
});

async function create(body: unknown = draft, operationId?: string) {
  const response = await api('POST', '/api/events', body, operationId);
  expect(response.status).toBe(200);
  const { data } = await response.json<{ data: { id: string } }>();
  return data.id;
}

function notices(ids: string[]) {
  return env.DB.prepare(
    `SELECT n.event_id AS eventId,n.kind,n.created_at AS createdAt,a.action
      FROM event_notifications n JOIN audit_logs a ON a.id=n.source_key AND a.team_id=n.team_id AND a.entity_id=n.event_id
      WHERE n.team_id=? AND n.event_id IN (SELECT value FROM json_each(?))
      ORDER BY n.event_id,a.rowid`,
  )
    .bind(team, JSON.stringify(ids))
    .all<{ eventId: string; kind: string; createdAt: number; action: string }>()
    .then(({ results }) => results);
}

function notice(eventId: string, kind: string, action: string) {
  return { eventId, kind, createdAt: now, action };
}

it('records one notice per completed business change, including cancellation, without duplicating no-op or replay', async () => {
  const operationId = crypto.randomUUID();
  const id = await create(draft, operationId);
  expect(await create(draft, operationId)).toBe(id);
  expect(await notices([id])).toEqual([notice(id, 'event_created', 'create')]);

  const reordered = {
    ...draft,
    targetFilter: [...draft.targetFilter].reverse(),
  };
  expect(
    (await api('PATCH', eventPath(id), reordered, crypto.randomUUID())).status,
  ).toBe(200);
  expect(await notices([id])).toEqual([notice(id, 'event_created', 'create')]);

  const changed = { ...reordered, title: 'Edited fixture' };
  expect((await api('PATCH', eventPath(id), changed)).status).toBe(200);
  const cancelled = {
    ...changed,
    title: 'Cancelled fixture',
    status: 'cancelled',
  };
  const cancelKey = crypto.randomUUID();
  expect((await api('PATCH', eventPath(id), cancelled, cancelKey)).status).toBe(
    200,
  );
  expect((await api('PATCH', eventPath(id), cancelled, cancelKey)).status).toBe(
    200,
  );
  expect(
    (await api('PATCH', eventPath(id), cancelled, crypto.randomUUID())).status,
  ).toBe(200);
  expect((await api('DELETE', eventPath(id))).status).toBe(200);
  expect(await notices([id])).toEqual([
    notice(id, 'event_created', 'create'),
    notice(id, 'event_changed', 'update'),
    notice(id, 'event_cancelled', 'update'),
  ]);
});

it('notifies every created recurrence and only business changes across single and all edit scopes', async () => {
  const series = { ...draft, title: 'Fixture recurring notices', recurrence };
  const createKey = crypto.randomUUID();
  const firstId = await create(series, createKey);
  expect(await create(series, createKey)).toBe(firstId);
  const { results: events } = await env.DB.prepare(
    'SELECT e.id,e.event_date AS date FROM events e JOIN events a ON a.team_id=e.team_id AND a.recurrence_id=e.recurrence_id WHERE a.team_id=? AND a.id=? ORDER BY e.event_date',
  )
    .bind(team, firstId)
    .all<{ id: string; date: string }>();
  const ids = events.map(({ id }) => id);
  expect(ids).toHaveLength(3);
  const created = ids.map((id) => notice(id, 'event_created', 'create'));
  expect(await notices(ids)).toEqual(expect.arrayContaining(created));
  expect(await notices(ids)).toHaveLength(3);

  const second = events[1];
  const targetTitle = 'Fixture recurring title changed';
  expect(
    (
      await api('PATCH', eventPath(second.id), {
        ...draft,
        title: targetTitle,
        eventDate: second.date,
        recurrenceScope: 'single',
      })
    ).status,
  ).toBe(200);
  expect(await notices(ids)).toHaveLength(4);
  const loaded = await api(
    'GET',
    '/api/admin/events/' + firstId + '?includeRecurrence=1',
  );
  expect(loaded.status).toBe(200);
  const {
    data: { editBaseline },
  } = await loaded.json<{ data: { editBaseline: string } }>();
  const allChanges = {
    ...draft,
    title: targetTitle,
    recurrenceScope: 'all',
    editBaseline,
  };
  const editKey = crypto.randomUUID();
  expect(
    (await api('PATCH', eventPath(firstId), allChanges, editKey)).status,
  ).toBe(200);
  expect(
    (await api('PATCH', eventPath(firstId), allChanges, editKey)).status,
  ).toBe(200);
  const final = await notices(ids);
  expect(final).toHaveLength(6);
  expect(final).toEqual(
    expect.arrayContaining([
      ...created,
      ...ids.map((id) => notice(id, 'event_changed', 'update')),
    ]),
  );
});

it('rolls back every recurrence write and notice if any candidate notification fails to persist', async () => {
  const tables = [
    'events',
    'event_recurrences',
    'event_participants',
    'event_lunch_menus',
    'audit_logs',
    'event_notifications',
  ];
  const state = async () =>
    (
      await env.DB.batch(
        tables.map((table) =>
          env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1,2,3`),
        ),
      )
    ).map(({ results }) => results);
  const before = await state();
  await env.DB.prepare(
    `CREATE TRIGGER fixture_skip_event_notice BEFORE INSERT ON event_notifications
     WHEN NEW.kind='event_created' AND EXISTS(SELECT 1 FROM events WHERE id=NEW.event_id AND event_date='2026-12-12')
     BEGIN SELECT RAISE(IGNORE); END`,
  ).run();
  const operationId = crypto.randomUUID();
  try {
    expect(
      (await api('POST', '/api/events', { ...draft, recurrence }, operationId))
        .status,
    ).toBe(500);
  } finally {
    await env.DB.prepare('DROP TRIGGER fixture_skip_event_notice').run();
  }
  expect(await state()).toEqual(before);
  expect(
    (await api('GET', '/api/admin/operations/' + operationId)).status,
  ).toBe(404);
});
