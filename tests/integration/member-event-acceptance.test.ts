import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.42' });
const token = 'a'.repeat(64);
const origin = 'https://schedule.test';
const draft = {
  title: 'Fixture event',
  eventType: 'practice',
  eventDate: '2026-12-15',
  targetType: 'grades',
  targetFilter: [1],
};
const request = (method: string, path: string, body?: unknown) =>
  app.request(
    origin + path,
    {
      method,
      headers: {
        Origin: origin,
        Cookie: `__Host-musasabi=${token}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );

beforeAll(async () => {
  await migrate(env.DB);
});

beforeEach(async () => {
  const tables = [
    'audit_logs',
    'sessions',
    'team_logins',
    'event_participants',
    'event_lunch_menus',
    'event_notifications',
    'events',
    'lunch_menus',
    'members',
    'teams',
  ];
  await env.DB.batch(
    tables.map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
  await seed(env.DB);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('admin','team-musasabi-demo','admin','fixture-admin','fixture','fixture',100000)",
    ),
    env.DB.prepare(
      "INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,'admin',?)",
    ).bind(await digest(token), new Date(now).toISOString()),
  ]);
});

it('TC-027/034 preserves past answers and summary when an answered member graduates and a newcomer joins', async () => {
  const eventId = 'demo-event-01';
  const memberId = 'demo-member-01';
  // Arrange a past, already answered event at the fixed test clock.
  await env.DB.batch([
    env.DB.prepare('UPDATE events SET event_date=? WHERE id=?').bind(
      '2026-11-01',
      eventId,
    ),
    env.DB.prepare(
      "UPDATE event_participants SET attendance='present',carpool='required',lunch_type=2,version=2 WHERE event_id=? AND member_id=?",
    ).bind(eventId, memberId),
  ]);
  const readHistory = async () => {
    const response = await request('GET', `/api/events/${eventId}/summary`);
    expect(response.status).toBe(200);
    const { results } = await env.DB.prepare(
      'SELECT * FROM event_participants WHERE event_id=? ORDER BY member_id',
    )
      .bind(eventId)
      .all();
    return { rows: results, summary: await response.json() };
  };
  const history = await readHistory();
  expect(history.rows).toHaveLength(30);
  expect(history.rows.find((row) => row.member_id === memberId)).toMatchObject({
    attendance: 'present',
    carpool: 'required',
    lunch_type: 2,
    version: 2,
    excluded_at: null,
  });
  expect(history.summary).toMatchObject({
    data: {
      total: 30,
      present: 1,
      absent: 0,
      unanswered: 29,
      carpool: { required: 1 },
      lunch: { total: 1, byType: [0, 1, 0, 0, 0] },
    },
  });

  expect(
    await env.DB.prepare('SELECT status FROM members WHERE id=?')
      .bind(memberId)
      .first('status'),
  ).toBe('active');
  expect(
    (
      await request('PATCH', `/api/members/${memberId}`, {
        status: 'graduated',
      })
    ).status,
  ).toBe(200);
  expect(
    await env.DB.prepare('SELECT status FROM members WHERE id=?')
      .bind(memberId)
      .first('status'),
  ).toBe('graduated');
  expect(await readHistory()).toEqual(history);

  const joined = await request('POST', '/api/members', {
    lastName: '架空',
    firstName: '新入団',
    grade: 1,
  });
  expect(joined.status).toBe(200);
  const {
    data: { id },
  } = await joined.json<{ data: { id: string } }>();
  expect(
    await env.DB.prepare('SELECT status FROM members WHERE id=?')
      .bind(id)
      .first('status'),
  ).toBe('active');
  expect(await readHistory()).toEqual(history);
});

const register = async (overrides: Record<string, unknown>) => {
  const response = await request('POST', '/api/events', {
    ...draft,
    ...overrides,
  });
  expect(response.status).toBe(200);
  return (await response.json<{ data: { id: string } }>()).data.id;
};

const answers = async (eventId: string) =>
  (
    await env.DB.prepare(
      'SELECT member_id, attendance, carpool, lunch_type, version FROM event_participants WHERE event_id=? ORDER BY member_id',
    )
      .bind(eventId)
      .all()
  ).results;

const demoIds = (numbers: number[]) =>
  numbers.map((number) => `demo-member-${String(number).padStart(2, '0')}`);

it('TC-005/006 creates exact participant sets and initial answers for all four target types', async () => {
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE members SET status='graduated' WHERE id='demo-member-01'",
    ),
    env.DB.prepare(
      "INSERT INTO teams(id,name) VALUES ('target-other','架空別隊')",
    ),
    env.DB.prepare(
      "INSERT INTO members(id,team_id,last_name,first_name,grade,group_name) VALUES ('target-other-01','target-other','架空','別隊',1,'赤')",
    ),
  ]);
  const roster = Array.from({ length: 29 }, (_, i) => i + 2);
  const cases = [
    { targetType: 'all', targetFilter: null, ids: demoIds(roster) },
    { targetType: 'grades', targetFilter: [1], ids: demoIds([7, 13, 19, 25]) },
    {
      targetType: 'groups',
      targetFilter: ['赤'],
      ids: demoIds(roster.filter((n) => n % 2 === 1)),
    },
    {
      targetType: 'members',
      targetFilter: demoIds([2, 11]),
      ids: demoIds([2, 11]),
    },
  ];
  for (const { targetType, targetFilter, ids } of cases) {
    const id = await register({
      title: `架空対象 ${targetType}`,
      targetType,
      targetFilter,
      carpoolEnabled: true,
      lunchEnabled: true,
    });
    expect(await answers(id)).toEqual(
      ids.map((member_id) => ({
        member_id,
        attendance: 'unanswered',
        carpool: 'unanswered',
        lunch_type: 0,
        version: 1,
      })),
    );
    const summary = await request('GET', `/api/events/${id}/summary`);
    expect(summary.status).toBe(200);
    expect(await summary.json()).toMatchObject({
      data: {
        total: ids.length,
        unanswered: ids.length,
        carpool: { required: 0, notRequired: 0, unanswered: 0 },
        lunch: { total: 0, byType: [0, 0, 0, 0, 0] },
      },
    });
  }
});

it('TC-021 keeps two same-day registered events and their saved answers independent', async () => {
  const member = 'demo-member-02';
  const target = {
    targetType: 'members',
    targetFilter: [member],
    eventDate: '2026-12-18',
  };
  const early = await register({
    ...target,
    title: '架空午前予定',
    startTime: '09:00',
  });
  const late = await register({
    ...target,
    title: '架空午後予定',
    startTime: '14:00',
  });
  expect(early).not.toBe(late);
  const read = async (id: string) => {
    const response = await request('GET', `/api/events/${id}`);
    expect(response.status).toBe(200);
    return response.json();
  };
  expect(await read(early)).toMatchObject({
    data: { eventDate: target.eventDate, startTime: '09:00' },
  });
  expect(await read(late)).toMatchObject({
    data: { eventDate: target.eventDate, startTime: '14:00' },
  });
  const answer = (id: string, body: object) =>
    request('PATCH', `/api/events/${id}/participants/${member}`, body);
  const a = {
    attendance: 'present',
    carpool: 'required',
    lunch_type: 2,
    version: 2,
  };
  const b = {
    attendance: 'present',
    carpool: 'not_required',
    lunch_type: 4,
    version: 2,
  };
  const lateBefore = await answers(late);
  expect(lateBefore).toEqual([
    {
      member_id: member,
      attendance: 'unanswered',
      carpool: 'unanswered',
      lunch_type: 0,
      version: 1,
    },
  ]);
  expect(
    (
      await answer(early, {
        version: 1,
        attendance: a.attendance,
        carpool: a.carpool,
        lunchType: a.lunch_type,
      })
    ).status,
  ).toBe(200);
  expect(await answers(early)).toEqual([{ member_id: member, ...a }]);
  expect(await answers(late)).toEqual(lateBefore);
  expect(
    (
      await answer(late, {
        version: 1,
        attendance: b.attendance,
        carpool: b.carpool,
        lunchType: b.lunch_type,
      })
    ).status,
  ).toBe(200);
  expect(await answers(late)).toEqual([{ member_id: member, ...b }]);
  expect(await answers(early)).toEqual([{ member_id: member, ...a }]);
});

it('copies the lunch master at registration and does not rewrite existing snapshots on a master rename', async () => {
  const setMasterName = (name: string) =>
    env.DB.prepare(
      "UPDATE lunch_menus SET name=? WHERE team_id='team-musasabi-demo' AND menu_number=2",
    )
      .bind(name)
      .run();
  const menuSnapshot = async (event: string) =>
    (
      await env.DB.prepare(
        'SELECT menu_number, name FROM event_lunch_menus WHERE event_id=? ORDER BY menu_number',
      )
        .bind(event)
        .all()
    ).results;
  // The MVP has no menu-master write endpoint; change only the local fixture master.
  expect((await setMasterName('架空旧メニュー')).meta.changes).toBe(1);
  const overrides = {
    targetType: 'members',
    targetFilter: ['demo-member-02'],
    lunchEnabled: true,
  };
  const previous = await register({
    ...overrides,
    title: '架空旧メニューの予定',
  });
  const before = await menuSnapshot(previous);
  expect(before.map((row) => row.menu_number)).toEqual([1, 2, 3, 4, 5]);
  expect(before[1]).toEqual({ menu_number: 2, name: '架空旧メニュー' });
  expect((await setMasterName('架空新メニュー')).meta.changes).toBe(1);
  const next = await register({ ...overrides, title: '架空新メニューの予定' });
  expect(await menuSnapshot(next)).toEqual(
    before.map((row) =>
      row.menu_number === 2 ? { ...row, name: '架空新メニュー' } : row,
    ),
  );
  expect(await menuSnapshot(previous)).toEqual(before);
});
