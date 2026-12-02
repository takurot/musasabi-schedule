import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2026-12-01T00:00:00Z');
const at = new Date(now).toISOString();
const app = createApp({ now: () => now, ip: () => '192.0.2.46' });
const origin = 'https://schedule.test';
const team = 'team-musasabi-demo';
const roles = {
  admin: 'a'.repeat(64),
  general: 'b'.repeat(64),
  foreignAdmin: 'c'.repeat(64),
};
const draft = {
  title: 'Fixture series',
  eventType: 'practice',
  eventDate: '2026-12-15',
  meetingTime: '08:00',
  responseDeadline: '2026-12-14T09:00:00.000Z',
  location: 'Ground',
  targetType: 'all',
};

async function baseline(id: string): Promise<string | undefined> {
  const response = await app.request(
    `${origin}/api/admin/events/${id}?includeRecurrence=1`,
    { headers: { Cookie: `__Host-musasabi=${roles.admin}` } },
    { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );
  const { data } = await response.json<{ data?: { editBaseline?: string } }>();
  return data?.editBaseline;
}

async function edit(
  id: string,
  changes: { recurrenceScope?: string } & Record<string, unknown>,
  {
    role = 'admin',
    db = env.DB,
    operationId,
    editBaseline,
  }: {
    role?: keyof typeof roles;
    db?: D1Database;
    operationId?: string;
    editBaseline?: string | null;
  } = {},
) {
  const bulk = changes.recurrenceScope && changes.recurrenceScope !== 'single';
  const token =
    bulk && editBaseline !== null
      ? (editBaseline ?? (await baseline(id)))
      : undefined;
  return app.request(
    `${origin}/api/events/${id}`,
    {
      method: 'PATCH',
      headers: {
        Origin: origin,
        Cookie: `__Host-musasabi=${roles[role]}`,
        'Content-Type': 'application/json',
        ...(operationId ? { 'X-Operation-Id': operationId } : {}),
      },
      body: JSON.stringify({ ...changes, editBaseline: token }),
    },
    {
      ...env,
      DB: db,
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
    },
  );
}

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  await env.DB.prepare(
    "INSERT INTO teams(id,name) VALUES ('series-other-team','Other team')",
  ).run();
  for (const [key, roleTeam, role] of [
    ['admin', team, 'admin'],
    ['general', team, 'general'],
    ['foreignAdmin', 'series-other-team', 'admin'],
  ] as const) {
    await env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,?,?,'fixture','fixture',100000)",
    )
      .bind(key, roleTeam, role, `recurrence-${key}`)
      .run();
    await env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(await digest(roles[key]), key, at)
      .run();
  }
});

async function series() {
  const seriesId = crypto.randomUUID();
  const ids = ['previous', 'anchor', 'sameDay', 'later', 'deleted'].map(
    (part) => `${seriesId}-${part}`,
  );
  const [, , , later, deleted] = ids;
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO event_recurrences(id,team_id,frequency,weekdays,start_date,end_date) VALUES (?,?,'weekly','[2]','2026-12-08','2026-12-29')",
    ).bind(seriesId, team),
    ...ids.map((id, index) =>
      env.DB.prepare(
        "INSERT INTO events(id,team_id,title,event_type,event_date,meeting_time,response_deadline,location,recurrence_id,deleted_at) VALUES (?,?,?,'practice',?,'08:00',?,?,?,?)",
      ).bind(
        id,
        team,
        draft.title,
        ['2026-12-08', '2026-12-15', '2026-12-15', '2026-12-22', '2026-12-29'][
          index
        ],
        [
          '2026-12-07T07:15:00.000Z',
          draft.responseDeadline,
          '2026-12-13T10:00:00.000Z',
          '2026-12-18T11:00:00.000Z',
          null,
        ][index],
        id === later ? 'Individual venue' : draft.location,
        seriesId,
        id === deleted ? at : null,
      ),
    ),
    ...ids
      .slice(0, 4)
      .map((id, index) =>
        env.DB.prepare(
          "INSERT INTO event_participants(team_id,event_id,member_id,attendance,carpool,lunch_type,version,excluded_at) VALUES (?,?,'demo-member-01','present','required',2,?,?)",
        ).bind(team, id, index + 2, id === later ? at : null),
      ),
  ]);
  return {
    ids: ids as [string, string, string, string, string],
    events: () =>
      env.DB.prepare(
        'SELECT id,title,event_date,response_deadline,location,meeting_time,carpool_enabled FROM events WHERE team_id=? AND recurrence_id=? ORDER BY id',
      )
        .bind(team, seriesId)
        .all<{
          id: string;
          title: string;
          event_date: string;
          response_deadline: string | null;
          location: string;
          meeting_time: string;
          carpool_enabled: number;
        }>()
        .then(({ results }) =>
          Object.fromEntries(results.map((row) => [row.id, row])),
        ),
    participants: () =>
      env.DB.prepare(
        'SELECT * FROM event_participants WHERE team_id=? AND event_id IN (SELECT id FROM events WHERE team_id=? AND recurrence_id=?) ORDER BY event_id,member_id',
      )
        .bind(team, team, seriesId)
        .all()
        .then(({ results }) => results),
    audit: () =>
      env.DB.prepare(
        'SELECT entity_id,action FROM audit_logs WHERE team_id=? AND entity_id IN (SELECT id FROM events WHERE team_id=? AND recurrence_id=?) ORDER BY entity_id, rowid',
      )
        .bind(team, team, seriesId)
        .all()
        .then(({ results }) => results),
  };
}

it('rejects bulk edit for an existing standalone event', async () => {
  const response = await edit('demo-event-01', {
    ...draft,
    recurrenceScope: 'following',
  });
  expect(response.status).toBe(422);
});

it('rejects missing and stale anchor baselines before spreading stale form fields', async () => {
  const s = await series();
  const [, anchor] = s.ids;
  const alreadyLoaded = await baseline(anchor);
  expect(alreadyLoaded).toMatch(/^[a-f0-9]{64}$/);
  const request = { ...draft, meetingTime: '10:00', recurrenceScope: 'all' };
  expect((await edit(anchor, request, { editBaseline: null })).status).toBe(
    422,
  );
  expect(
    (await edit(anchor, { ...draft, title: 'New anchor title' })).status,
  ).toBe(200);
  const afterSingle = await s.events();
  expect(
    (await edit(anchor, request, { editBaseline: alreadyLoaded })).status,
  ).toBe(409);
  expect(await s.events()).toEqual(afterSingle);
  expect(await s.audit()).toEqual([{ entity_id: anchor, action: 'update' }]);
});

it('TC-035 shifts this date and following dates while preserving differences, IDs and answered rows', async () => {
  const s = await series();
  const [previous, anchor, sameDay, later, deleted] = s.ids;
  const before = await s.events();
  const answers = await s.participants();
  const operationId = crypto.randomUUID();
  const editBaseline = await baseline(anchor);
  const changes = {
    ...draft,
    title: 'Changed series',
    eventDate: '2026-12-16',
    carpoolEnabled: false,
    recurrenceScope: 'following',
  };
  const response = await edit(anchor, changes, { operationId, editBaseline });
  expect(await response.json()).toEqual({
    success: true,
    data: { id: anchor },
    error: null,
  });
  expect(
    await (await edit(anchor, changes, { operationId, editBaseline })).json(),
  ).toEqual({
    success: true,
    data: { id: anchor },
    error: null,
  });
  expect(
    (
      await edit(
        anchor,
        { ...changes, lunchEnabled: true },
        { operationId, editBaseline },
      )
    ).status,
  ).toBe(409);
  const after = await s.events();
  expect(Object.keys(after)).toEqual(Object.keys(before));
  expect(after[previous]).toEqual(before[previous]);
  expect(after[deleted]).toEqual(before[deleted]);
  for (const id of [anchor, sameDay, later]) {
    expect(after[id]).toMatchObject({
      title: 'Changed series',
      carpool_enabled: 0,
    });
    expect(after[id].location).toBe(before[id].location);
  }
  expect(
    [after[anchor], after[sameDay], after[later]].map(
      ({ event_date, response_deadline }) => [event_date, response_deadline],
    ),
  ).toEqual([
    ['2026-12-16', '2026-12-15T09:00:00.000Z'],
    ['2026-12-16', '2026-12-14T10:00:00.000Z'],
    ['2026-12-23', '2026-12-19T11:00:00.000Z'],
  ]);
  expect(await s.participants()).toEqual(answers);
  expect(await s.audit()).toEqual(
    [anchor, later, sameDay]
      .sort()
      .map((id) => ({ entity_id: id, action: 'reschedule' })),
  );
});

it('edits one occurrence by default and applies explicitly changed deadlines to all', async () => {
  const s = await series();
  const [previous, anchor, sameDay, later, deleted] = s.ids;
  const before = await s.events();
  const answers = await s.participants();
  const single = await edit(anchor, { ...draft, title: 'Only here' });
  expect(single.status).toBe(200);
  const one = await s.events();
  expect(one[anchor].title).toBe('Only here');
  for (const id of [previous, sameDay, later, deleted])
    expect(one[id]).toEqual(before[id]);
  const request = {
    ...draft,
    title: 'Only here',
    meetingTime: '10:00',
    responseDeadline: '2026-12-15T01:00:00.000Z',
    recurrenceScope: 'all',
  };
  expect((await edit(anchor, request)).status).toBe(200);
  const after = await s.events();
  expect(after[deleted]).toEqual(before[deleted]);
  expect(after[previous]).toMatchObject({
    response_deadline: '2026-12-08T01:00:00.000Z',
    meeting_time: '10:00',
    title: draft.title,
  });
  expect(after[sameDay]).toMatchObject({
    response_deadline: '2026-12-15T01:00:00.000Z',
    meeting_time: '10:00',
    title: draft.title,
  });
  expect(after[later]).toMatchObject({
    response_deadline: '2026-12-22T01:00:00.000Z',
    meeting_time: '10:00',
    location: 'Individual venue',
  });
  expect(
    (await edit(anchor, { ...request, responseDeadline: null })).status,
  ).toBe(200);
  for (const id of [previous, anchor, sameDay, later])
    expect((await s.events())[id].response_deadline).toBeNull();
  expect(await s.participants()).toEqual(answers);
});

it('rejects a different target, unauthorized editors and a concurrent sibling edit with no partial writes', async () => {
  const s = await series();
  const [, anchor, , later] = s.ids;
  const before = await s.events();
  const changes = { ...draft, title: 'Bulk change', recurrenceScope: 'all' };
  expect(
    (
      await edit(anchor, {
        ...changes,
        targetType: 'grades',
        targetFilter: [1],
      })
    ).status,
  ).toBe(422);
  expect((await edit(anchor, changes, { role: 'general' })).status).toBe(403);
  expect((await edit(anchor, changes, { role: 'foreignAdmin' })).status).toBe(
    404,
  );
  expect(await s.events()).toEqual(before);
  expect(await s.audit()).toEqual([]);

  let changed = false;
  const db = new Proxy(env.DB, {
    get(target, property) {
      if (property === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          if (!changed) {
            changed = true;
            await target
              .prepare('UPDATE events SET location=? WHERE team_id=? AND id=?')
              .bind('Concurrent change', team, later)
              .run();
          }
          return target.batch(statements);
        };
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  expect((await edit(anchor, changes, { db })).status).toBe(409);
  const after = await s.events();
  expect(after).toEqual({
    ...before,
    [later]: { ...before[later], location: 'Concurrent change' },
  });
  expect(await s.audit()).toEqual([]);
});

it('rolls back every occurrence when one sibling audit insert fails', async () => {
  const s = await series();
  const [, anchor] = s.ids;
  const before = await s.events();
  await env.DB.prepare(
    "CREATE TRIGGER fixture_sibling_edit_audit BEFORE INSERT ON audit_logs WHEN NEW.action = 'reschedule' AND NEW.entity_id LIKE '%-sameDay' BEGIN SELECT RAISE(ABORT,'fixture'); END",
  ).run();
  try {
    expect(
      (
        await edit(anchor, {
          ...draft,
          meetingTime: '11:00',
          recurrenceScope: 'all',
        })
      ).status,
    ).toBe(500);
  } finally {
    await env.DB.prepare('DROP TRIGGER fixture_sibling_edit_audit').run();
  }
  expect(await s.events()).toEqual(before);
  expect(await s.audit()).toEqual([]);
});
