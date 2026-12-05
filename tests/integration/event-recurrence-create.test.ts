import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.43' });
const origin = 'https://schedule.test';
const sessions = {
  admin: 'a'.repeat(64),
  general: 'b'.repeat(64),
  other: 'c'.repeat(64),
};
const draft = {
  title: 'Recurring fixture',
  eventType: 'practice',
  eventDate: '2026-12-01',
  responseDeadline: '2026-11-30T12:00:00.000Z',
  targetType: 'members',
  targetFilter: ['demo-member-01'],
  recurrence: { frequency: 'weekly', weekdays: [6], endDate: '2026-12-19' },
};

const api = (
  method: string,
  path: string,
  role: keyof typeof sessions,
  body?: unknown,
  operationId?: string,
) =>
  app.request(
    origin + path,
    {
      method,
      headers: {
        Origin: origin,
        Cookie: `__Host-musasabi=${sessions[role]}`,
        'Content-Type': 'application/json',
        ...(operationId ? { 'X-Operation-Id': operationId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  await env.DB.prepare(
    "INSERT INTO teams(id,name) VALUES ('recurrence-other','Other team')",
  ).run();
  for (const name of ['admin', 'general', 'other'] as const) {
    const team = name === 'other' ? 'recurrence-other' : 'team-musasabi-demo';
    const role = name === 'general' ? 'general' : 'admin';
    await env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,?,?,'fixture','fixture',100000)",
    )
      .bind(name, team, role, `recurrence-${name}`)
      .run();
    await env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(await digest(sessions[name]), name, new Date(now).toISOString())
      .run();
  }
});

const seriesSnapshot = () =>
  env.DB.batch(
    [
      'event_recurrences',
      'events',
      'event_participants',
      'event_lunch_menus',
      'audit_logs',
    ].map((table) => env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`)),
  ).then((results) => results.map(({ results }) => results));

it('creates independent occurrences with roster and lunch snapshots, anchored deadlines, and one replay receipt', async () => {
  const key = crypto.randomUUID();
  const created = await api('POST', '/api/events', 'admin', draft, key);
  expect(created.status).toBe(200);
  const response = await created.json<{ data: { id: string } }>();
  const occurrences = await env.DB.prepare(
    `SELECT e.id,e.recurrence_id,e.event_date,e.response_deadline,
      (SELECT count(*) FROM event_participants p WHERE p.event_id=e.id AND p.member_id='demo-member-01' AND p.attendance='unanswered' AND p.version=1) AS participants,
      (SELECT count(*) FROM event_lunch_menus l WHERE l.event_id=e.id) AS menus,
      (SELECT count(*) FROM audit_logs a WHERE a.entity_id=e.id AND action='create') AS audits
      FROM events e WHERE title=? ORDER BY event_date`,
  )
    .bind(draft.title)
    .all<{ id: string; recurrence_id: string }>();
  expect(occurrences.results[0]?.id).toBe(response.data.id);
  expect(new Set(occurrences.results.map(({ id }) => id)).size).toBe(3);
  const recurrenceId = occurrences.results[0].recurrence_id;
  expect(recurrenceId).toEqual(expect.any(String));
  expect(occurrences.results).toEqual(
    ['05', '12', '19'].map((day) => ({
      id: expect.any(String),
      recurrence_id: recurrenceId,
      event_date: `2026-12-${day}`,
      response_deadline: `2026-12-${String(Number(day) - 1).padStart(2, '0')}T12:00:00.000Z`,
      participants: 1,
      menus: 5,
      audits: 1,
    })),
  );
  expect(
    await env.DB.prepare(
      'SELECT team_id,frequency,weekdays,start_date,end_date FROM event_recurrences WHERE id=?',
    )
      .bind(recurrenceId)
      .first(),
  ).toEqual({
    team_id: 'team-musasabi-demo',
    frequency: 'weekly',
    weekdays: '[6]',
    start_date: '2026-12-01',
    end_date: '2026-12-19',
  });
  const before = await seriesSnapshot();
  expect(
    await (await api('POST', '/api/events', 'admin', draft, key)).json(),
  ).toEqual(response);
  expect(
    await (await api('GET', `/api/admin/operations/${key}`, 'admin')).json(),
  ).toEqual(response);
  expect(await seriesSnapshot()).toEqual(before);
  expect(
    (
      await api(
        'POST',
        '/api/events',
        'admin',
        { ...draft, title: 'different' },
        key,
      )
    ).status,
  ).toBe(409);
  expect(await seriesSnapshot()).toEqual(before);

  const managed = `/api/admin/events/${response.data.id}`;
  const baseline = await (
    await api('GET', managed, 'admin')
  ).json<{ data: object }>();
  expect(baseline.data).not.toHaveProperty('recurrenceId');
  const optInPath = `${managed}?includeRecurrence=1`;
  const optIn = await (await api('GET', optInPath, 'admin')).json();
  expect(optIn).toEqual({
    ...baseline,
    data: {
      ...baseline.data,
      recurrenceId,
      recurrenceDeadlines: [
        ['2026-12-05', '2026-12-04T12:00:00.000Z'],
        ['2026-12-12', '2026-12-11T12:00:00.000Z'],
        ['2026-12-19', '2026-12-18T12:00:00.000Z'],
      ],
      editBaseline: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
  });
  expect(await (await api('GET', optInPath, 'admin')).json()).toEqual(optIn);
  expect(
    (await api('GET', `${managed}?includeRecurrence=1`, 'other')).status,
  ).toBe(404);
});

it('does not add a recurrence field to old managed responses and opts in with null for a single event', async () => {
  const path = '/api/admin/events/demo-event-01';
  const legacy = await (
    await api('GET', path, 'admin')
  ).json<{ data: object }>();
  expect(legacy.data).not.toHaveProperty('recurrenceId');
  expect(legacy.data).not.toHaveProperty('editBaseline');
  expect(
    await (await api('GET', `${path}?includeRecurrence=1`, 'admin')).json(),
  ).toEqual({
    ...legacy,
    data: {
      ...legacy.data,
      recurrenceId: null,
      editBaseline: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
  });
});

it('rejects unauthorized or oversized and empty series without changing stored state', async () => {
  const before = await seriesSnapshot();
  expect((await api('POST', '/api/events', 'general', draft)).status).toBe(403);
  expect((await api('POST', '/api/events', 'other', draft)).status).toBe(422);
  for (const recurrence of [
    { frequency: 'weekly', weekdays: [6], endDate: '2026-12-02' },
    { frequency: 'weekly', weekdays: [6], endDate: '2027-12-02' },
    {
      frequency: 'weekly',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      endDate: '2027-06-01',
    },
  ]) {
    expect(
      (await api('POST', '/api/events', 'admin', { ...draft, recurrence }))
        .status,
    ).toBe(422);
  }
  expect(await seriesSnapshot()).toEqual(before);
});

it('rolls back recurrence, sibling records, snapshots and audit if an occurrence insert fails', async () => {
  const before = await seriesSnapshot();
  const key = crypto.randomUUID();
  const path = `/api/admin/operations/${key}`;
  await env.DB.prepare(
    "CREATE TRIGGER fixture_skip_occurrence BEFORE INSERT ON events WHEN NEW.event_date='2026-12-12' BEGIN SELECT RAISE(IGNORE); END",
  ).run();
  try {
    expect((await api('POST', '/api/events', 'admin', draft, key)).status).toBe(
      500,
    );
  } finally {
    await env.DB.prepare('DROP TRIGGER fixture_skip_occurrence').run();
  }
  expect(await seriesSnapshot()).toEqual(before);
  expect((await api('GET', path, 'admin')).status).toBe(404);
});

it('supports 100 events without exceeding the bound-parameter limit', async () => {
  const title = 'Maximum recurring series';
  const request = {
    ...draft,
    title,
    responseDeadline: null,
    lunchEnabled: false,
    recurrence: {
      frequency: 'weekly',
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      endDate: '2027-03-10',
    },
  };
  expect((await api('POST', '/api/events', 'admin', request)).status).toBe(200);
  expect(
    await env.DB.prepare(
      `SELECT count(*) AS event_count,
       count(DISTINCT recurrence_id) AS recurrence_count,
       count(response_deadline) AS deadline_count
       FROM events WHERE title=?`,
    )
      .bind(title)
      .first(),
  ).toEqual({ event_count: 100, recurrence_count: 1, deadline_count: 0 });
});
