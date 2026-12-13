import { env } from 'cloudflare:workers';
import { beforeAll, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate } from './fixtures';

const now = Date.parse('2026-12-10T15:00:00Z');
const admin = 'a'.repeat(64);
const general = 'b'.repeat(64);
const revoked = 'c'.repeat(64);
const db = env.DB;
const app = createApp({ ip: () => '192.0.2.4', now: () => now });

function request(
  path: string,
  {
    token = admin,
    intent = true,
    method = 'GET',
    site,
  }: {
    token?: string;
    intent?: boolean;
    method?: string;
    site?: string;
  } = {},
) {
  return app.request(
    `https://example.test/api/${path}`,
    {
      method,
      headers: {
        ...(token ? { Cookie: `__Host-musasabi=${token}` } : {}),
        ...(intent ? { 'X-Musasabi-Export': '1' } : {}),
        ...(site ? { 'Sec-Fetch-Site': site } : {}),
        'X-Operator-Name': encodeURIComponent('架空 操作者'),
      },
    },
    { DB: db, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );
}

const daily = (type: string, id = 'practice') =>
  `events/${id}/export?type=${type}`;
const monthly = (type: string, month = '2026-12') =>
  `reports/export?month=${month}&type=${type}`;
const auditCount = () =>
  db
    .prepare("SELECT count(*) AS count FROM audit_logs WHERE action='export'")
    .first<number>('count');

beforeAll(async () => {
  await migrate(db);
  await db.batch([
    db.prepare(
      "INSERT INTO teams(id,name) VALUES ('demo','架空チーム'),('other','別チーム')",
    ),
    db.prepare(`INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
      VALUES ('csv-admin','demo','admin','csv-admin','fake','fake',1),
        ('csv-general','demo','general','csv-general','fake','fake',1)`),
    db
      .prepare(
        `INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES
      (?,'csv-admin',?), (?,'csv-general',?)`,
      )
      .bind(
        await digest(admin),
        new Date(now).toISOString(),
        await digest(general),
        new Date(now).toISOString(),
      ),
    db.prepare(`INSERT INTO members(id,team_id,last_name,first_name,grade)
      VALUES ('m1','demo','架空','選手一',3),('m2','demo','架空','選手二',4),
        ('m3','demo','架空','選手三',5),('m4','demo','除外','選手',6),
        ('other-player','other','別チーム','選手',3)`),
    db
      .prepare(
        `INSERT INTO events(id,team_id,event_date,title,event_type,status,deleted_at,carpool_enabled,lunch_enabled)
      VALUES ('practice','demo','2026-12-09',?,'practice','scheduled',NULL,1,1),
        ('second','demo','2026-12-09','別の練習','practice','scheduled',NULL,1,1),
        ('future','demo','2026-12-11','今後の練習','practice','scheduled',NULL,1,1),
        ('cancelled','demo','2026-12-10','中止の練習','practice','cancelled',NULL,1,1),
        ('deleted','demo','2026-12-10','削除済み練習','practice','scheduled','2026-12-10T00:00:00Z',1,1),
        ('disabled','demo','2026-11-29','設定無効','practice','scheduled',NULL,0,0),
        ('empty','demo','2026-11-29','参加者なし','practice','scheduled',NULL,1,1),
        ('foreign','other','2026-12-09','別チームの練習','practice','scheduled',NULL,1,1)`,
      )
      .bind('架空,「練習」"A"'),
    db.prepare(`INSERT INTO event_participants(team_id,event_id,member_id,attendance,carpool,lunch_type,excluded_at)
      VALUES ('demo','practice','m1','present','required',2,NULL),
        ('demo','practice','m2','absent','unanswered',0,NULL),
        ('demo','practice','m4','present','required',2,'2026-12-09T00:00:00Z'),
        ('demo','second','m1','absent','unanswered',0,NULL),
        ('demo','future','m3','unanswered','unanswered',0,NULL),
        ('demo','cancelled','m1','present','required',2,NULL),
        ('demo','deleted','m1','present','required',2,NULL),
        ('demo','disabled','m1','present','required',2,NULL),
        ('other','foreign','other-player','present','required',1,NULL)`),
  ]);
});

async function csv(path: string, filename: string) {
  const response = await request(path);
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
  expect(response.headers.get('Content-Disposition')).toBe(
    `attachment; filename="${filename}"`,
  );
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  return new TextDecoder().decode(bytes).trimEnd().split('\r\n');
}

it('TC-022 downloads all six CSVs and records only the target and selection in the audit', async () => {
  const before = await auditCount();
  const attendance = await csv(
    daily('attendance'),
    'event-2026-12-09-attendance.csv',
  );
  expect(attendance).toEqual([
    '選手名,学年,出欠,乗合,弁当',
    '架空 選手一,3,出席,必要（区分未指定）,2',
    '架空 選手二,4,欠席,—,不要',
  ]);
  expect(await csv(daily('carpool'), 'event-2026-12-09-carpool.csv')).toEqual([
    '選手名,学年,乗合',
    '架空 選手一,3,必要（区分未指定）',
  ]);
  expect(
    await csv(daily('lunch-orders'), 'event-2026-12-09-lunch-orders.csv'),
  ).toEqual(['選手名,学年,弁当,個数', '架空 選手一,3,2,1']);
  expect(
    await csv(daily('lunch-summary'), 'event-2026-12-09-lunch-summary.csv'),
  ).toEqual(['弁当,注文数', '1,0', '2,1', '3,0', '4,0', '5,0']);
  expect(
    await csv(monthly('attendance'), 'monthly-2026-12-attendance.csv'),
  ).toEqual([
    '開催日,予定名,選手名,学年,出欠',
    '2026-12-09,"架空,「練習」""A""",架空 選手一,3,出席',
    '2026-12-09,"架空,「練習」""A""",架空 選手二,4,欠席',
    '2026-12-09,別の練習,架空 選手一,3,欠席',
    '2026-12-11,今後の練習,架空 選手三,5,未回答',
  ]);
  expect(await csv(monthly('summary'), 'monthly-2026-12-summary.csv')).toEqual([
    '選手名,学年,対象予定数,出席,欠席,未回答,出席率,遅刻,早退',
    '架空 選手一,3,2,1,1,0,50%,0,0',
    '架空 選手二,4,1,0,1,0,0%,0,0',
    '架空 選手三,5,1,0,0,1,,0,0',
  ]);
  expect(await auditCount()).toBe(before! + 6);
  const { results } = await db
    .prepare(
      `SELECT team_id,login_id,operator_name,entity_type,entity_id,before_json,after_json
    FROM audit_logs WHERE action='export'`,
    )
    .all();
  const audit = {
    team_id: 'demo',
    login_id: 'csv-admin',
    operator_name: 'csv-admin',
    before_json: null,
  };
  expect(results).toEqual(
    expect.arrayContaining([
      {
        ...audit,
        entity_type: 'event',
        entity_id: 'practice',
        after_json: '{"type":"attendance"}',
      },
      {
        ...audit,
        entity_type: 'report',
        entity_id: '2026-12',
        after_json: '{"type":"summary"}',
      },
    ]),
  );
});

it('exports defaults for disabled options while retaining stored answers and cancelled history', async () => {
  expect(
    await csv(
      daily('attendance', 'disabled'),
      'event-2026-11-29-attendance.csv',
    ),
  ).toEqual(['選手名,学年,出欠,乗合,弁当', '架空 選手一,3,出席,—,不要']);
  expect(
    await csv(daily('attendance', 'empty'), 'event-2026-11-29-attendance.csv'),
  ).toEqual(['選手名,学年,出欠,乗合,弁当']);
  expect(
    await csv(daily('carpool', 'disabled'), 'event-2026-11-29-carpool.csv'),
  ).toEqual(['選手名,学年,乗合']);
  expect(
    await csv(
      daily('lunch-orders', 'disabled'),
      'event-2026-11-29-lunch-orders.csv',
    ),
  ).toEqual(['選手名,学年,弁当,個数']);
  expect(
    await csv(
      daily('lunch-summary', 'disabled'),
      'event-2026-11-29-lunch-summary.csv',
    ),
  ).toEqual(['弁当,注文数']);
  expect(
    await csv(daily('carpool', 'cancelled'), 'event-2026-12-10-carpool.csv'),
  ).toContain('架空 選手一,3,必要（区分未指定）');
  expect(
    await db
      .prepare(
        "SELECT carpool,lunch_type FROM event_participants WHERE event_id='disabled'",
      )
      .first(),
  ).toEqual({ carpool: 'required', lunch_type: 2 });
});

it('reports partial attendance, ride directions, the no-ride default, and lunch together', async () => {
  await db.batch([
    db.prepare(`INSERT INTO events(id,team_id,event_date,title,event_type,status,carpool_enabled,lunch_enabled)
      VALUES ('details','demo','2026-11-28','回答区分の集計','practice','scheduled',1,1)`),
    db.prepare(`INSERT INTO event_participants(team_id,event_id,member_id,attendance,attendance_detail,carpool,carpool_detail,lunch_type,lunch_quantity)
      VALUES ('demo','details','m1','present','late','required','outbound',2,3),
        ('demo','details','m2','present','early','required','return',0,NULL),
        ('demo','details','m3','present',NULL,'required','round_trip',0,NULL),
        ('demo','details','m4','present',NULL,'unanswered',NULL,0,NULL)`),
  ]);

  const summary = await request('events/details/summary');
  expect(summary.status).toBe(200);
  expect(await summary.json()).toMatchObject({
    data: {
      total: 4,
      present: 4,
      late: 1,
      early: 1,
      absent: 0,
      unanswered: 0,
      attendanceRate: 1,
      responseRate: 1,
      carpool: {
        required: 3,
        outbound: 1,
        returnOnly: 1,
        roundTrip: 1,
        notRequired: 1,
        unanswered: 0,
      },
      lunch: { total: 3 },
    },
  });
  expect(
    await csv(
      daily('attendance', 'details'),
      'event-2026-11-28-attendance.csv',
    ),
  ).toEqual([
    '選手名,学年,出欠,乗合,弁当',
    '架空 選手一,3,遅刻,行きのみ,2番 3個',
    '架空 選手二,4,早退,帰りのみ,不要',
    '架空 選手三,5,出席,往復,不要',
    '除外 選手,6,出席,不要,不要',
  ]);
  expect(
    await csv(daily('carpool', 'details'), 'event-2026-11-28-carpool.csv'),
  ).toEqual([
    '選手名,学年,乗合',
    '架空 選手一,3,行きのみ',
    '架空 選手二,4,帰りのみ',
    '架空 選手三,5,往復',
  ]);
  expect(
    await csv(
      daily('lunch-orders', 'details'),
      'event-2026-11-28-lunch-orders.csv',
    ),
  ).toContain('架空 選手一,3,2,3');
  expect(
    await csv(
      monthly('attendance', '2026-11'),
      'monthly-2026-11-attendance.csv',
    ),
  ).toContain('2026-11-28,回答区分の集計,架空 選手一,3,遅刻');
  expect(
    await csv(monthly('summary', '2026-11'), 'monthly-2026-11-summary.csv'),
  ).toContain('架空 選手二,4,1,0,0,0,100%,0,1');
});

it('TC-015-CSV rejects unauthorized and invalid requests without attachment or export audit', async () => {
  const before = await auditCount();
  const cases = [
    [daily('attendance'), { token: general }, 403],
    [monthly('summary'), { token: general }, 403],
    [daily('attendance'), { token: '' }, 401],
    [daily('attendance'), { token: revoked }, 401],
    [daily('attendance', 'foreign'), {}, 404],
    [daily('attendance', 'deleted'), {}, 404],
    [daily('invalid'), {}, 400],
    [daily('attendance&type=attendance'), {}, 400],
    [monthly('summary', '2026-13'), {}, 400],
    [monthly('summary', '2026-12&month=2026-12'), {}, 400],
    [daily('attendance'), { intent: false }, 403],
    [daily('attendance'), { method: 'HEAD' }, 403],
    [daily('attendance'), { site: 'cross-site' }, 403],
  ] as const;
  for (const [path, options, status] of cases) {
    const response = await request(path, options);
    expect(response.status, path).toBe(status);
    expect(response.headers.has('Content-Disposition')).toBe(false);
  }
  expect(await auditCount()).toBe(before);
});

it('fails closed if the export audit cannot be written', async () => {
  await db
    .prepare(
      `CREATE TRIGGER export_audit_failure BEFORE INSERT ON audit_logs
    WHEN NEW.action='export' BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END`,
    )
    .run();
  try {
    const before = await auditCount();
    const response = await request(monthly('summary'));
    expect(response.status).toBe(500);
    expect(response.headers.has('Content-Disposition')).toBe(false);
    expect(await auditCount()).toBe(before);
  } finally {
    await db.prepare('DROP TRIGGER export_audit_failure').run();
  }
});

it('correlates a 500 when the export audit writes no rows', async () => {
  await db
    .prepare(
      `CREATE TRIGGER export_audit_ignored BEFORE INSERT ON audit_logs
    WHEN NEW.action='export' BEGIN SELECT RAISE(IGNORE); END`,
    )
    .run();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const before = await auditCount();
    const response = await request(daily('attendance'));
    expect(response.status).toBe(500);
    expect(response.headers.get('Content-Disposition')).toBeNull();
    const body = await response.json<{
      error: { code: string; details: { correlationId: string } };
    }>();
    expect(body.error.code).toBe('INTERNAL_ERROR');
    const correlationId = body.error.details?.correlationId;
    expect(correlationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(log.mock.calls).toEqual([
      [
        {
          code: 'INTERNAL_ERROR',
          correlationId,
          source: 'http',
          route: '/api/events/:id/export',
          errorType: 'Error',
        },
      ],
    ]);
    expect(await auditCount()).toBe(before);
  } finally {
    log.mockRestore();
    await db.prepare('DROP TRIGGER export_audit_ignored').run();
  }
});
