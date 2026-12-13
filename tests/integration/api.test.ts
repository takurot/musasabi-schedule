import { env } from 'cloudflare:workers';
import { expect, it, beforeAll, beforeEach, vi } from 'vitest';
import { migrate, seed } from './fixtures';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';

const base = 'http://localhost';
const teamId = 'team-musasabi-demo';
const token = 'a'.repeat(64);
const cookie = `__Host-musasabi=${token}`;
const app = createApp({
  ip: () => '192.0.2.4',
  now: () => Date.parse('2026-12-01T00:00:00Z'),
});
const bindings = {
  DB: env.DB,
  API_RATE_LIMITER: { limit: async () => ({ success: true }) },
};
const fetch = (path: string, options: RequestInit = {}) => {
  const headers = new Headers(options.headers);
  headers.set('Cookie', cookie);
  return app.request(path, { ...options, headers }, bindings);
};
const event = '/api/events/demo-event-01';
const answer = `${event}/participants/demo-member-01`;
const get = async (path: string) => fetch(base + path);
const patch = async (
  value: unknown,
  path = answer,
  headers: HeadersInit = {
    Origin: base,
    'Content-Type': 'application/json; charset=utf-8',
  },
) =>
  fetch(base + path, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(value),
  });
const read = async (path: string) => (await get(path)).json();

async function expectCorrelatedServerError(response: Response) {
  expect(response.status).toBe(500);
  const body = await response.json<{
    error: { details: { correlationId: string } };
  }>();
  expect(body).toEqual({
    success: false,
    data: null,
    error: {
      code: 'INTERNAL_ERROR',
      message: '処理できませんでした',
      details: {
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        ),
      },
    },
  });
  return body.error.details.correlationId;
}

beforeAll(async () => {
  await migrate(env.DB);
});
beforeEach(async () => {
  const tables = [
    'audit_logs',
    'sessions',
    'team_logins',
    'event_lunch_menus',
    'event_participants',
    'events',
    'lunch_menus',
    'members',
    'teams',
  ];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await seed(env.DB);
  await env.DB.prepare(
    "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('fixture-admin',?,'admin','fixture-admin','fixture','fixture',100000)",
  )
    .bind(teamId)
    .run();
  await env.DB.prepare(
    "INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,'fixture-admin','2026-12-01T00:00:00.000Z')",
  )
    .bind(await digest(token))
    .run();
});

it('MVP-API-ERR rejects unknown API paths with a private JSON envelope', async () => {
  const r = await get('/api/not-found');
  expect(r.status).toBe(404);
  expect(r.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await r.json()).toMatchObject({
    success: false,
    data: null,
    error: { code: 'NOT_FOUND' },
  });
});

it('TC-001/002/024 MVP-JST shows only the requested JST month and fixed team', async () => {
  await env.DB.batch([
    env.DB.prepare("insert into teams(id,name) values ('other','Other')"),
    env.DB.prepare(
      "insert into events(id,team_id,title,event_type,event_date) values ('foreign','other','Other','practice','2026-12-01'),('previous',?,'Previous','practice','2026-11-30'),('next',?,'Next','practice','2027-01-01')",
    ).bind(teamId, teamId),
    env.DB.prepare(
      "insert into events(id,team_id,title,event_type,event_date,deleted_at) values ('deleted',?,'Deleted','practice','2026-12-01','2026-11-01T00:00:00Z')",
    ).bind(teamId),
  ]);
  const r = await get('/api/events?month=2026-12');
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({
    success: true,
    data: {
      events: expect.arrayContaining([
        expect.objectContaining({
          id: 'demo-event-01',
          eventDate: '2026-12-06',
          present: 0,
          absent: 0,
          unanswered: 30,
        }),
      ]),
    },
    error: null,
  });
  expect(
    (
      (await read('/api/events?month=2026-12')) as {
        data: { events: unknown[] };
      }
    ).data.events,
  ).toHaveLength(12);
  for (const path of [
    '/api/events',
    '/api/events?month=2026-13',
    '/api/events?month=2026-1',
    '/api/events?month=2026-12&month=2027-01',
  ])
    expect((await get(path)).status).toBe(400);
  expect(await read('/api/events/foreign')).toEqual(
    await read('/api/events/deleted'),
  );
  expect(await read(event)).toMatchObject({
    data: { id: 'demo-event-01', carpoolEnabled: true, lunchEnabled: true },
  });
});

it('TC-008–012/024 MVP-ZERO lists editable rows and SQL sums including zero-person null rates', async () => {
  expect(await read(`${event}/participants`)).toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({
          memberId: 'demo-member-01',
          furigana: 'あお せんしゅ',
          editable: true,
        }),
      ]),
    },
  });
  expect(await read('/api/events/demo-event-04/summary')).toMatchObject({
    data: { total: 0, responseRate: null, attendanceRate: null },
  });
  expect(await read(`${event}/summary`)).toMatchObject({
    data: {
      total: 30,
      present: 0,
      absent: 0,
      unanswered: 30,
      responseRate: 0,
      attendanceRate: 0,
      carpool: { required: 0, notRequired: 0, unanswered: 0 },
      lunch: { total: 0, byType: [0, 0, 0, 0, 0] },
    },
  });
});

it('defaults confirmed riders to no ride without rewriting legacy blanks on read', async () => {
  const rawRide = (member: string) =>
    env.DB.prepare(
      "SELECT carpool FROM event_participants WHERE event_id='demo-event-01' AND member_id=?",
    )
      .bind(member)
      .first('carpool');
  await env.DB.prepare(
    "UPDATE event_participants SET attendance='present' WHERE event_id='demo-event-01' AND member_id='demo-member-01'",
  ).run();

  expect(await read(`${event}/participants`)).toMatchObject({
    data: {
      participants: expect.arrayContaining(
        [
          {
            memberId: 'demo-member-01',
            attendance: 'present',
            carpool: 'not_required',
          },
          {
            memberId: 'demo-member-02',
            attendance: 'unanswered',
            carpool: 'unanswered',
          },
        ].map((item) => expect.objectContaining(item)),
      ),
    },
  });
  expect(await rawRide('demo-member-01')).toBe('unanswered');
  expect(await read(`${event}/summary`)).toMatchObject({
    data: { carpool: { required: 0, notRequired: 1, unanswered: 0 } },
  });
  expect(
    await (await patch({ version: 2, attendance: 'late' })).json(),
  ).toMatchObject({
    error: { code: 'VERSION_CONFLICT', details: { carpool: 'not_required' } },
  });
  expect(
    await (await patch({ version: 1, attendance: 'late' })).json(),
  ).toMatchObject({
    data: {
      attendance: 'present',
      attendanceDetail: 'late',
      carpool: 'not_required',
    },
  });
  expect(await rawRide('demo-member-01')).toBe('not_required');
  expect(
    await env.DB.prepare(
      "SELECT json_extract(before_json,'$.carpool') AS before, json_extract(after_json,'$.carpool') AS after FROM audit_logs WHERE entity_id=json_array('demo-event-01','demo-member-01')",
    ).first(),
  ).toEqual({ before: 'unanswered', after: 'not_required' });

  const second = `${event}/participants/demo-member-02`;
  expect(
    await (await patch({ version: 1, attendance: 'early' }, second)).json(),
  ).toMatchObject({
    data: {
      attendance: 'present',
      attendanceDetail: 'early',
      carpool: 'not_required',
    },
  });
  expect(await rawRide('demo-member-02')).toBe('not_required');
  expect(
    await (await patch({ version: 2, carpool: 'unanswered' }, second)).json(),
  ).toMatchObject({
    data: { carpool: 'not_required', version: 3 },
  });

  await env.DB.prepare(
    "UPDATE events SET carpool_enabled=0 WHERE id='demo-event-01'",
  ).run();
  const third = `${event}/participants/demo-member-03`;
  expect(
    (
      await patch(
        { version: 1, attendance: 'present', carpool: 'outbound' },
        third,
      )
    ).status,
  ).toBe(422);
  expect(
    await (await patch({ version: 1, attendance: 'present' }, third)).json(),
  ).toMatchObject({
    data: { attendance: 'present', carpool: 'unanswered' },
  });
  expect(await rawRide('demo-member-03')).toBe('unanswered');
});

it('TC-013/017/028/031 serializes competing PATCHes, returns the winner, and resets dependent fields', async () => {
  const results = await Promise.all([
    patch({
      version: 1,
      attendance: 'present',
      carpool: 'required',
      lunchType: 3,
    }),
    patch({
      version: 1,
      attendance: 'present',
      carpool: 'not_required',
      lunchType: 4,
    }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  const ok = (await results.find((r) => r.status === 200)!.json()) as {
    data: { carpool: string; lunchType: number };
  };
  expect(ok.data).toMatchObject({ version: 2, attendance: 'present' });
  expect(await results.find((r) => r.status === 409)!.json()).toMatchObject({
    error: { code: 'VERSION_CONFLICT', details: ok.data },
  });
  expect(
    await env.DB.prepare(
      'select attendance,carpool,lunch_type,version,updated_by_role,updated_by_name from event_participants where event_id=? and member_id=?',
    )
      .bind('demo-event-01', 'demo-member-01')
      .first(),
  ).toEqual({
    attendance: 'present',
    carpool: ok.data.carpool,
    lunch_type: ok.data.lunchType,
    version: 2,
    updated_by_role: 'admin',
    updated_by_name: 'fixture-admin',
  });
  expect(await read(`${event}/summary`)).toMatchObject({
    data: { present: 1, lunch: { total: 1 } },
  });
  expect(
    await (await patch({ version: 2, attendance: 'absent' })).json(),
  ).toMatchObject({
    data: {
      attendance: 'absent',
      carpool: 'unanswered',
      lunchType: 0,
      version: 3,
    },
  });
  expect(await read(`${event}/summary`)).toMatchObject({
    data: { absent: 1, present: 0, lunch: { total: 0 } },
  });
});

it('MVP-PATCH/ORIGIN classifies invalid requests, cross-team/excluded rows, and semantic rejection without mutations', async () => {
  for (const headers of [
    {},
    { Origin: 'null' },
    { Origin: 'http://example.test', 'X-Forwarded-Host': 'localhost' },
    { Origin: base, 'X-Forwarded-Host': 'example.test' },
  ]) {
    // An untrusted forwarded value cannot change the origin or Content-Type validation.
    expect((await patch({}, answer, headers as HeadersInit)).status).toBe(
      headers.Origin === base ? 400 : 403,
    );
  }
  for (const invalid of [
    {},
    { version: 1 },
    { version: 1, unknown: true },
    null,
    [],
  ])
    expect((await patch(invalid)).status).toBe(400);
  for (const invalid of [
    { version: null, attendance: 'absent' },
    { version: 1, attendance: null },

    { version: 1, lunchType: '1' },
    { version: 1, lunchType: 2.5 },
  ])
    expect((await patch(invalid)).status).toBe(422);
  expect(
    (
      await patch(
        { version: 1, attendance: 'present', lunchType: 1 },
        '/api/events/demo-event-02/participants/demo-member-01',
      )
    ).status,
  ).toBe(422);
  expect(
    (
      await patch(
        { version: 1, attendance: 'present' },
        `${event}/participants/missing`,
      )
    ).status,
  ).toBe(404);
  expect(await read(`${event}/summary`)).toMatchObject({
    data: { present: 0, lunch: { total: 0 } },
  });
  expect((await patch({ version: 1, carpool: 'unanswered' })).status).toBe(200);
});

it('TC-029 real UPDATE failure is private and leaves version, DB rows and aggregate unchanged', async () => {
  const before = await read(`${event}/summary`);
  const original = await env.DB.prepare(
    "SELECT * FROM event_participants WHERE event_id='demo-event-01' and member_id='demo-member-01'",
  ).first();
  await env.DB.prepare(
    "CREATE TRIGGER fail_test_update BEFORE UPDATE ON event_participants BEGIN SELECT RAISE(ABORT, 'fixture opaque diagnostic'); END",
  ).run();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const r = await patch({ version: 1, attendance: 'present' });
    const correlationId = await expectCorrelatedServerError(r);
    expect(log.mock.calls).toEqual([
      [
        {
          code: 'INTERNAL_ERROR',
          correlationId,
          source: 'http',
          route: '/api/events/:id/participants/:memberId',
          errorType: 'Error',
        },
      ],
    ]);
    expect(await read(`${event}/summary`)).toEqual(before);
    expect(
      await env.DB.prepare(
        "SELECT * FROM event_participants WHERE event_id='demo-event-01' and member_id='demo-member-01'",
      ).first(),
    ).toEqual(original);
  } finally {
    log.mockRestore();
    await env.DB.prepare('DROP TRIGGER fail_test_update').run();
  }
});

it.each(['TypeError', 'NonError'])(
  'omits diagnostic and request sentinels for %s',
  async (errorType) => {
    const probe = createApp({ ip: () => '192.0.2.4' });
    probe.post('/api/diagnostic-probe/:id', () => {
      if (errorType === 'NonError')
        throw { raw: 'fixture person and password' };
      const error = new TypeError('fixture SQL parameter and password', {
        cause: new Error('fixture private cause and Cookie'),
      });
      error.name = 'fixture private error name';
      error.stack = 'fixture private stack';
      throw error;
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const response = await probe.request(
        `${base}/api/diagnostic-probe/fixture-private-id?name=fixture-person`,
        {
          method: 'POST',
          headers: { Origin: base, Cookie: 'fixture-private-cookie' },
          body: 'fixture-private-password',
        },
        bindings,
      );
      const correlationId = await expectCorrelatedServerError(response);
      expect(log.mock.calls).toEqual([
        [
          {
            code: 'INTERNAL_ERROR',
            correlationId,
            source: 'http',
            route: '/api/diagnostic-probe/:id',
            errorType,
          },
        ],
      ]);
    } finally {
      log.mockRestore();
    }
  },
);

it('MVP-TENANT rejects excluded rows and fails closed for absent or unknown sessions', async () => {
  const other = '/api/events/unknown';
  await env.DB.prepare(
    "UPDATE event_participants SET excluded_at='2026-11-01T00:00:00Z' WHERE event_id='demo-event-01' and member_id='demo-member-01'",
  ).run();
  expect(
    await (await patch({ version: 1, attendance: 'present' })).json(),
  ).toEqual(await read(other));
  expect(await read(`${event}/summary`)).toMatchObject({ data: { total: 29 } });
  expect(await read(`${event}/participants`)).not.toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({ memberId: 'demo-member-01' }),
      ]),
    },
  });
  for (const headers of [{}, { Cookie: `__Host-musasabi=${'b'.repeat(64)}` }]) {
    const response = await app.request(
      base + event,
      { headers: headers as HeadersInit },
      bindings,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      success: false,
      data: null,
      error: { code: 'UNAUTHORIZED' },
    });
  }
});

it('MVP-PERF does not add statements per event or participant', async () => {
  let prepared = 0;
  const counted = new Proxy(env.DB, {
    get(target, property, receiver) {
      if (property === 'prepare')
        return (sql: string) => {
          prepared++;
          return target.prepare(sql);
        };
      return Reflect.get(target, property, receiver);
    },
  });
  const paths = [
    '/api/events?month=2026-12',
    `${event}/participants`,
    `${event}/summary`,
  ];
  async function measure() {
    const sizes: number[] = [];
    const calls: number[] = [];
    for (const path of paths) {
      prepared = 0;
      const response = await app.request(
        base + path,
        { headers: { Cookie: cookie } },
        { ...bindings, DB: counted },
      );
      expect(response.status).toBe(200);
      const payload = (await response.json()) as {
        data: { events?: unknown[]; participants?: unknown[]; total?: number };
      };
      sizes.push(
        payload.data.events?.length ??
          payload.data.participants?.length ??
          payload.data.total ??
          -1,
      );
      calls.push(prepared);
    }
    return { sizes, calls };
  }
  const before = await measure();
  await env.DB.batch([
    env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 31 UNION ALL SELECT i+1 FROM n WHERE i<100)
      INSERT INTO members(id,team_id,last_name,first_name,grade) SELECT 'perf-member-'||i,?,'架空','測定',1 FROM n`,
    ).bind(teamId),
    env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 13 UNION ALL SELECT i+1 FROM n WHERE i<100)
      INSERT INTO events(id,team_id,title,event_type,event_date) SELECT 'perf-event-'||i,?,'測定','practice','2026-12-01' FROM n`,
    ).bind(teamId),
    env.DB.prepare(
      `INSERT INTO event_participants(team_id,event_id,member_id)
      SELECT team_id,'demo-event-01',id FROM members WHERE team_id=? AND id GLOB 'perf-member-*'`,
    ).bind(teamId),
  ]);
  const after = await measure();
  expect(before.sizes).toEqual([12, 30, 30]);
  expect(after.sizes).toEqual([100, 100, 100]);
  expect(after.calls).toEqual(before.calls);
});

it('MVP-ORIGIN rejects a valid update from a different or missing Origin without changing D1 or aggregates', async () => {
  const update = {
    version: 1,
    attendance: 'present',
    carpool: 'required',
    lunchType: 2,
  };
  const snapshot = async () => ({
    row: await env.DB.prepare(
      'SELECT * FROM event_participants WHERE event_id=? AND member_id=?',
    )
      .bind('demo-event-01', 'demo-member-01')
      .first(),
    summary: await read(`${event}/summary`),
    month: await read('/api/events?month=2026-12'),
  });
  const before = await snapshot();
  for (const origin of [undefined, 'null', 'http://localhost:8000']) {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (origin !== undefined) headers.set('Origin', origin);
    const response = await patch(update, answer, headers);
    expect(response.status).toBe(403);
    expect(await snapshot()).toEqual(before);
  }
  expect((await patch(update)).status).toBe(200);
  expect(
    (
      await patch(
        { version: 1, attendance: 'absent' },
        `${event}/participants/demo-member-02`,
      )
    ).status,
  ).toBe(200);
  expect((await snapshot()).row).toMatchObject({
    attendance: 'present',
    carpool: 'required',
    lunch_type: 2,
    version: 2,
  });
  expect(await read('/api/events?month=2026-12')).toMatchObject({
    data: {
      events: expect.arrayContaining([
        expect.objectContaining({
          id: 'demo-event-01',
          present: 1,
          absent: 1,
          unanswered: 28,
        }),
      ]),
    },
  });
});

it('MVP-TENANT treats a real second-team answer and missing resources identically under the configured team', async () => {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO teams(id,name) VALUES ('test-team-two','架空2')",
    ),
    env.DB.prepare(
      "INSERT INTO events(id,team_id,title,event_type,event_date) VALUES ('second-event','test-team-two','架空の別予定','practice','2026-12-06')",
    ),
    env.DB.prepare(
      "INSERT INTO members(id,team_id,last_name,first_name,grade) VALUES ('second-player','test-team-two','架空','二号',2)",
    ),
    env.DB.prepare(
      "INSERT INTO event_participants(team_id,event_id,member_id) VALUES ('test-team-two','second-event','second-player')",
    ),
  ]);
  const second = '/api/events/second-event',
    missing = '/api/events/not-present';
  const row = () =>
    env.DB.prepare(
      "SELECT * FROM event_participants WHERE team_id='test-team-two' AND member_id='second-player'",
    ).first();
  const own = () =>
    Promise.all(
      [
        '/api/events?month=2026-12',
        `${event}/participants`,
        `${event}/summary`,
      ].map(read),
    );
  const before = await row(),
    ownBefore = await own();
  expect(before).toMatchObject({ attendance: 'unanswered', version: 1 });
  for (const suffix of ['', '/participants', '/summary']) {
    const [denied, absent] = await Promise.all([
      get(second + suffix),
      get(missing + suffix),
    ]);
    expect([denied.status, absent.status]).toEqual([404, 404]);
    expect(await denied.json()).toEqual(await absent.json());
  }
  const [denied, absent] = await Promise.all(
    [second, missing].map((path) =>
      patch(
        { version: 1, attendance: 'present' },
        `${path}/participants/second-player`,
      ),
    ),
  );
  expect([denied.status, absent.status]).toEqual([404, 404]);
  expect(await denied.json()).toEqual(await absent.json());
  expect(await row()).toEqual(before);
  expect(await own()).toEqual(ownBefore);
});

it('F2/F4 rejects missing version, invalid explicit options for nonattendance, and updates under a deleted parent', async () => {
  const participant = () =>
    env.DB.prepare(
      'SELECT * FROM event_participants WHERE event_id=? AND member_id=?',
    )
      .bind('demo-event-01', 'demo-member-01')
      .first();
  const initial = await participant();
  const initialSummary = await read(`${event}/summary`);
  const rejected = await patch({ attendance: 'present' });
  expect(rejected.status).toBe(400);
  expect(await rejected.json()).toMatchObject({
    error: { code: 'INVALID_REQUEST' },
  });
  for (const value of [
    { attendance: 'absent', carpool: 'required' },
    { attendance: 'unanswered', lunchType: 2 },
  ]) {
    const response = await patch({ version: 1, ...value });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: 'VALIDATION_ERROR' },
    });
  }
  expect(await participant()).toEqual(initial);
  expect(await read(`${event}/summary`)).toEqual(initialSummary);
  await env.DB.prepare('UPDATE events SET deleted_at=? WHERE id=?')
    .bind('2026-11-01T00:00:00Z', 'demo-event-01')
    .run();
  const response = await patch({ version: 1, attendance: 'present' });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual(await read('/api/events/not-present'));
  expect(await participant()).toEqual(initial);
  expect((await get(`${event}/summary`)).status).toBe(404);
});
