import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate } from './fixtures';

const team = 'report-team';
const foreign = 'other-report-team';
const admin = 'a'.repeat(64);
const general = 'b'.repeat(64);
const route = '/api/reports/monthly';
const end = Date.parse('2026-12-10T14:59:00Z');

function report(query = '?month=2026-12', token = admin, now = end) {
  return createApp({ ip: () => '192.0.2.4', now: () => now }).request(
    `https://example.test${route}${query}`,
    { headers: token ? { Cookie: `__Host-musasabi=${token}` } : {} },
    {
      DB: env.DB,
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
    },
  );
}

beforeAll(async () => {
  await migrate(env.DB);
  const db = env.DB;
  await db.batch([
    db
      .prepare('INSERT INTO teams(id,name) VALUES (?,?),(?,?)')
      .bind(team, team, foreign, foreign),
    db
      .prepare(
        "INSERT INTO team_settings(team_id,member_name_display) VALUES (?,'last_name')",
      )
      .bind(team),
    db
      .prepare(
        `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
      VALUES ('report-admin',?,'admin','report-admin','fixture','fixture',1),
        ('report-general',?,'general','report-general','fixture','fixture',1)`,
      )
      .bind(team, team),
    db
      .prepare(
        "INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,'report-admin',?),(?,'report-general',?)",
      )
      .bind(
        await digest(admin),
        new Date(end).toISOString(),
        await digest(general),
        new Date(end).toISOString(),
      ),
    db
      .prepare(
        `INSERT INTO members(id,team_id,last_name,first_name,grade,status)
      VALUES ('one',?,'架空','一郎',3,'graduated'),
        ('two',?,'架空','次郎',3,'active'),
        ('three',?,'架空','三郎',4,'active'),
        ('unassigned',?,'架空','四郎',4,'active'),
        ('foreign-player',?,'別チーム','選手',3,'active')`,
      )
      .bind(team, team, team, team, foreign),
    ...(
      [
        ['past', team, '2026-12-09', null, 'scheduled', null],
        ['past-unanswered', team, '2026-12-09', null, 'scheduled', null],
        ['boundary', team, '2026-12-10', '23:59', 'scheduled', null],
        ['fallback', team, '2026-12-10', null, 'scheduled', null],
        ['future', team, '2026-12-11', null, 'scheduled', null],
        ['cancelled', team, '2026-12-09', null, 'cancelled', null],
        [
          'deleted',
          team,
          '2026-12-09',
          null,
          'scheduled',
          '2026-12-09T10:00:00Z',
        ],
        ['adjacent', team, '2026-11-30', null, 'scheduled', null],
        ['foreign-event', foreign, '2026-12-09', null, 'scheduled', null],
      ] as const
    ).map((event) =>
      db
        .prepare(
          `INSERT INTO events(id,team_id,event_date,end_time,status,deleted_at,event_type,title)
        VALUES (?,?,?,?,?,?,'practice','架空の予定')`,
        )
        .bind(...event),
    ),
    ...(
      [
        [team, 'past', 'one', 'present', null],
        [team, 'boundary', 'one', 'absent', null],
        [team, 'fallback', 'one', 'present', null],
        [team, 'past-unanswered', 'one', 'unanswered', null],
        [team, 'past', 'two', 'absent', null],
        [team, 'future', 'three', 'present', null],
        [team, 'cancelled', 'one', 'present', null],
        [team, 'deleted', 'one', 'present', null],
        [team, 'past', 'three', 'absent', '2026-12-09T10:00:00Z'],
        [team, 'adjacent', 'one', 'present', null],
        [foreign, 'foreign-event', 'foreign-player', 'present', null],
      ] as const
    ).map((participant) =>
      db
        .prepare(
          `INSERT INTO event_participants(team_id,event_id,member_id,attendance,excluded_at)
        VALUES (?,?,?,?,?)`,
        )
        .bind(...participant),
    ),
    db
      .prepare(
        "UPDATE event_participants SET attendance_detail='late' WHERE team_id=? AND event_id='past' AND member_id='one'",
      )
      .bind(team),
    db
      .prepare(
        "UPDATE event_participants SET attendance_detail='early' WHERE team_id=? AND event_id='fallback' AND member_id='one'",
      )
      .bind(team),
  ]);
});

it('counts eligible D1 assignments and limits the rate to answers on ended JST events', async () => {
  const response = await report();
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await response.json()).toEqual({
    success: true,
    error: null,
    data: {
      month: '2026-12',
      members: [
        {
          memberId: 'one',
          name: '架空 一郎',
          grade: 3,
          total: 4,
          present: 2,
          late: 1,
          early: 1,
          absent: 1,
          unanswered: 1,
          attendanceRate: 0.5,
        },
        {
          memberId: 'two',
          name: '架空 次郎',
          grade: 3,
          total: 1,
          present: 0,
          late: 0,
          early: 0,
          absent: 1,
          unanswered: 0,
          attendanceRate: 0,
        },
        {
          memberId: 'three',
          name: '架空 三郎',
          grade: 4,
          total: 1,
          present: 1,
          late: 0,
          early: 0,
          absent: 0,
          unanswered: 0,
          attendanceRate: null,
        },
      ],
    },
  });

  for (const [now, attendanceRate] of [
    [end - 1, 1],
    [end + 58_999, 0.5],
    [end + 59_000, 2 / 3],
  ] as const) {
    expect(await (await report(undefined, admin, now)).json()).toMatchObject({
      data: {
        members: expect.arrayContaining([
          {
            memberId: 'one',
            name: '架空 一郎',
            grade: 3,
            total: 4,
            present: 2,
            late: 1,
            early: 1,
            absent: 1,
            unanswered: 1,
            attendanceRate,
          },
        ]),
      },
    });
  }
});

it('requires a session and a single valid month and applies the team name setting', async () => {
  expect((await report(undefined, '')).status).toBe(401);
  for (const invalid of [
    '',
    '?month=2026-13',
    '?month=2026-1',
    '?month=2026-12&month=2026-11',
  ])
    expect((await report(invalid)).status).toBe(400);

  const response = await report(undefined, general);
  expect(response.status).toBe(200);
  const { data } = (await response.json()) as {
    data: { members: { memberId: string; name: string }[] };
  };
  expect(
    data.members.map(({ memberId, name }) => ({ memberId, name })),
  ).toEqual([
    { memberId: 'one', name: '架空' },
    { memberId: 'two', name: '架空' },
    { memberId: 'three', name: '架空' },
  ]);
  expect(await (await report('?month=2027-01', general)).json()).toMatchObject({
    data: { month: '2027-01', members: [] },
  });
});
