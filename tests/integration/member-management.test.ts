import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2026-12-01T00:00:00Z'),
  origin = 'https://schedule.test';
const app = createApp({ now: () => now, ip: () => '192.0.2.17' });
const tokens = {
  admin: 'a'.repeat(64),
  general: 'b'.repeat(64),
  history: 'c'.repeat(64),
  capacity: 'd'.repeat(64),
};
const call = (
  method: string,
  path: string,
  body?: object,
  role: keyof typeof tokens = 'admin',
  operationId?: string,
) =>
  app.request(
    origin + path,
    {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        Cookie: `__Host-musasabi=${tokens[role]}`,
        ...(operationId ? { 'X-Operation-Id': operationId } : {}),
      },
      body: body && JSON.stringify(body),
    },
    { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );
beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  for (const role of ['admin', 'general'] as const) {
    await env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,'team-musasabi-demo',?,?,'fixture','fixture',100000)",
    )
      .bind(role, role, role)
      .run();
    await env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(await digest(tokens[role]), role, new Date(now).toISOString())
      .run();
  }
});

it('TC-027/034 registers and edits without modifying existing participation and keeps admin data private', async () => {
  const before = await env.DB.prepare(
    'SELECT count(*) AS n FROM event_participants',
  ).first('n');
  expect(
    (
      await call(
        'POST',
        '/api/members',
        { lastName: '架空', firstName: '弟', grade: 2 },
        'general',
      )
    ).status,
  ).toBe(403);
  const created = await call('POST', '/api/members', {
    lastName: '架空',
    firstName: '弟',
    grade: 2,
    jerseyNumber: 10,
  });
  expect(created.status).toBe(200);
  const {
    data: { id },
  } = await created.json<{ data: { id: string } }>();
  expect(
    (await call('PATCH', `/api/members/${id}`, { status: 'inactive' })).status,
  ).toBe(200);
  expect(
    await env.DB.prepare('SELECT status,jersey_number FROM members WHERE id=?')
      .bind(id)
      .first(),
  ).toEqual({ status: 'inactive', jersey_number: 10 });
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM event_participants').first(
      'n',
    ),
  ).toBe(before);
  expect(
    await env.DB.prepare(
      'SELECT count(*) AS n FROM audit_logs WHERE entity_id=?',
    )
      .bind(id)
      .first('n'),
  ).toBe(2);
  expect((await call('GET', '/api/members', undefined, 'general')).status).toBe(
    403,
  );
});

it('TC-034 rejects invalid CSV, previews without mutation, then confirms one audited import', async () => {
  const header = '姓,名,学年';
  const count = () =>
    env.DB.prepare('SELECT count(*) AS n FROM members').first('n');
  const before = await count();
  const invalid = await call('POST', '/api/members/import', {
    csv: `${header}\n架空,誤り,9`,
    preview: true,
  });
  expect(invalid.status).toBe(422);
  expect(await invalid.json()).toMatchObject({
    error: { details: { rows: [{ row: 2 }] } },
  });
  const csv = `\uFEFF${header}\r\n"架空,姓","双子",2`;
  const result = await call('POST', '/api/members/import', {
    csv,
    preview: true,
  });
  expect(result.status).toBe(200);
  expect(await count()).toBe(before);
  expect(
    (await call('POST', '/api/members/import', { csv, preview: false })).status,
  ).toBe(200);
  expect(await count()).toBe(Number(before) + 1);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM audit_logs WHERE action='import'",
    ).first('n'),
  ).toBe(1);
});

it('only explicitly adds active members to future matching events and leaves grade six unchanged', async () => {
  const registered = await call('POST', '/api/members', {
    lastName: '架空',
    firstName: '新規',
    grade: 2,
  });
  const {
    data: { id },
  } = await registered.json<{ data: { id: string } }>();
  const addPath = `/api/members/${id}/future-events`;
  const pre = await call('POST', addPath, { preview: true });
  expect(pre.status).toBe(200);
  const {
    data: { confirmation, count },
  } = await pre.json<{ data: { confirmation: string; count: number } }>();
  expect(count).toBeGreaterThan(0);
  const futureKey = crypto.randomUUID();
  const commit = () =>
    call('POST', addPath, { preview: false, confirmation }, 'admin', futureKey);
  const result = await commit();
  expect(result.status).toBe(200);
  const saved = await result.json();
  expect(await (await commit()).json()).toEqual(saved);
  expect(
    await (await call('GET', `/api/admin/operations/${futureKey}`)).json(),
  ).toEqual(saved);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM audit_logs WHERE action='future' AND entity_id=? AND operation_key IS NOT NULL",
    )
      .bind(id)
      .first('n'),
  ).toBe(1);
  expect(
    await env.DB.prepare(
      'SELECT count(*) AS n FROM event_participants WHERE member_id=?',
    )
      .bind(id)
      .first('n'),
  ).toBe(count);
  const grades = await call('POST', '/api/members/advance-grades', {
    preview: true,
  });
  expect(grades.status).toBe(200);
  const data = (await grades.json<{ data: { confirmation: string } }>()).data;
  expect(
    (
      await call('POST', '/api/members/advance-grades', {
        preview: false,
        confirmation: data.confirmation,
      })
    ).status,
  ).toBe(200);
  expect(
    await env.DB.prepare(
      "SELECT grade FROM members WHERE id='demo-member-06'",
    ).first('grade'),
  ).toBe(6);
  expect(
    await env.DB.prepare('SELECT grade FROM members WHERE id=?')
      .bind(id)
      .first('grade'),
  ).toBe(3);
});

it('audits settings changes and exposes only surname and no full furigana for general users', async () => {
  expect(
    (
      await call(
        'PATCH',
        '/api/admin/settings',
        { memberNameDisplay: 'last_name' },
        'general',
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await call('PATCH', '/api/admin/settings', {
        memberNameDisplay: 'last_name',
      })
    ).status,
  ).toBe(200);
  const answers = await call(
    'GET',
    '/api/events/demo-event-01/participants',
    undefined,
    'general',
  );
  expect(await answers.json()).toMatchObject({
    data: {
      participants: expect.arrayContaining([
        expect.objectContaining({ name: '架空', furigana: null }),
      ]),
    },
  });
  expect(
    (await call('GET', '/api/account/member-choices', undefined, 'general'))
      .status,
  ).toBe(404);
  expect(
    (await call('GET', '/api/admin/audit-logs', undefined, 'general')).status,
  ).toBe(403);
  expect(
    await (await call('GET', '/api/admin/audit-logs')).json(),
  ).toMatchObject({
    data: {
      entries: expect.arrayContaining([
        expect.objectContaining({
          entityType: 'team_settings',
          action: 'update',
        }),
      ]),
    },
  });
});

it('reads back an import receipt and rejects reuse with different data', async () => {
  const key = '51ae7921-78be-4d0c-890b-d2131377b16b';
  const path = '/api/members/import';
  const payload = { csv: '姓,名,学年\n架空,受領,2', preview: false };
  const send = (body: object) =>
    app.request(
      origin + path,
      {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          Cookie: `__Host-musasabi=${tokens.admin}`,
          'X-Operation-Id': key,
        },
        body: JSON.stringify(body),
      },
      { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
    );
  const results = await Promise.all([send(payload), send(payload)]);
  expect(results.map((response) => response.status)).toEqual([200, 200]);
  const audits = await env.DB.prepare(
    "SELECT id,operation_key FROM audit_logs WHERE action='import' AND json_extract(after_json,'$.changes[0].firstName')='受領'",
  ).all<{ id: string; operation_key: string }>();
  expect(audits.results).toHaveLength(1);
  expect(audits.results[0].id).toMatch(/^[a-f0-9-]{36}$/);
  expect(audits.results[0].operation_key).toMatch(/^[a-f0-9]{64}$/);
  expect(
    (await send({ ...payload, csv: '姓,名,学年\n架空,異なる,2' })).status,
  ).toBe(409);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM members WHERE first_name='受領'",
    ).first('n'),
  ).toBe(1);
  expect(
    await (await call('GET', `/api/admin/operations/${key}`)).json(),
  ).toMatchObject({ data: { count: 1 } });
  expect(
    (await call('GET', `/api/admin/operations/${key}`, undefined, 'general'))
      .status,
  ).toBe(403);
});

async function rosterFixture(fixture: 'history' | 'capacity') {
  const team = `roster-${fixture}`;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO teams(id,name) VALUES (?,'架空別チーム')").bind(
      team,
    ),
    env.DB.prepare(
      `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
      VALUES (?,?,'admin',?,'fixture','fixture',100000)`,
    ).bind(fixture, team, fixture),
    env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    ).bind(await digest(tokens[fixture]), fixture, new Date(now).toISOString()),
  ]);
  return {
    team,
    request: (
      method: string,
      path: string,
      body?: object,
      operationId?: string,
    ) => call(method, path, body, fixture, operationId),
  };
}

it('pages historical players and retrieves active players independently', async () => {
  const { team, request } = await rosterFixture('history');
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO members(id,team_id,last_name,first_name,grade,display_order)
      VALUES ('history-active',?,'架空','現役',1,2)`,
    ).bind(team),
    env.DB.prepare(
      `WITH RECURSIVE numbers(n) AS (
      VALUES (1) UNION ALL SELECT n+1 FROM numbers WHERE n<501
    ) INSERT INTO members(id,team_id,last_name,first_name,grade,status,display_order)
      SELECT printf('000-history-%04d',n),?,'架空','卒団',1,'graduated',
        CASE WHEN n=500 THEN 1 ELSE 2 END FROM numbers`,
    ).bind(team),
  ]);
  type Page = {
    data: {
      members: { id: string; status: string }[];
      nextCursor: string | null;
    };
  };
  const read = async (query: string) => {
    const response = await request('GET', `/api/members${query}`);
    expect(response.status).toBe(200);
    return (await response.json<Page>()).data;
  };

  const first = await read('');
  expect(first.members).toHaveLength(500);
  expect(first.members[0]?.id).toBe('000-history-0500');
  expect(first.members.every((member) => member.status === 'graduated')).toBe(
    true,
  );
  if (!first.nextCursor) throw new Error('Expected another page of players');
  const second = await read(`?cursor=${encodeURIComponent(first.nextCursor)}`);
  expect(second.nextCursor).toBeNull();
  const all = [...first.members, ...second.members].map((member) => member.id);
  expect(new Set(all).size).toBe(all.length);
  expect(all).toContain('000-history-0501');
  expect(all).toContain('history-active');
  expect(all).not.toContain('demo-member-01');

  const active = await read('?status=active');
  expect(active.nextCursor).toBeNull();
  expect(active.members).toEqual([
    expect.objectContaining({ id: 'history-active', status: 'active' }),
  ]);
  expect((await request('GET', '/api/members?status=deleted')).status).toBe(
    400,
  );
  expect((await request('GET', '/api/members?cursor=')).status).toBe(400);
});

it('atomically enforces the active roster limit for imports, registrations and reactivation', async () => {
  const { team, request } = await rosterFixture('capacity');
  const activeCount = () =>
    env.DB.prepare(
      "SELECT count(*) AS n FROM members WHERE team_id=? AND status='active'",
    )
      .bind(team)
      .first<number>('n');
  await env.DB.prepare(
    `WITH RECURSIVE numbers(n) AS (
      VALUES (1) UNION ALL SELECT n+1 FROM numbers WHERE n<499
    ) INSERT INTO members(id,team_id,last_name,first_name,grade)
      SELECT printf('limit-%04d',n),?,'架空','在籍',1 FROM numbers`,
  )
    .bind(team)
    .run();
  expect(await activeCount()).toBe(499);

  const csv = {
    csv: '姓,名,学年,在籍状態\n架空,一括甲,1,active\n架空,一括乙,1,active\n架空,一括歴,1,graduated',
    preview: false,
  };
  const importKey = crypto.randomUUID();
  const auditCount = () =>
    env.DB.prepare(
      "SELECT count(*) AS n FROM audit_logs WHERE team_id=? AND entity_type='member'",
    )
      .bind(team)
      .first<number>('n');
  const before = await auditCount();
  const rejectedImport = await request(
    'POST',
    '/api/members/import',
    csv,
    importKey,
  );
  expect(rejectedImport.status).toBe(422);
  expect(await rejectedImport.json()).toMatchObject({
    error: { code: 'VALIDATION_ERROR', details: { activeMemberLimit: 500 } },
  });
  expect(await auditCount()).toBe(before);
  expect(
    (await request('GET', `/api/admin/operations/${importKey}`)).status,
  ).toBe(404);
  expect(
    await env.DB.prepare(
      "SELECT id FROM members WHERE team_id=? AND first_name LIKE '一括%'",
    )
      .bind(team)
      .first(),
  ).toBeNull();

  const payload = { lastName: '架空', firstName: '上限', grade: 1 };
  const key = crypto.randomUUID();
  const register = (operationId: string) =>
    request('POST', '/api/members', payload, operationId);
  const duplicate = await Promise.all([register(key), register(key)]);
  expect(duplicate.map((result) => result.status)).toEqual([200, 200]);
  expect(await duplicate[0].json()).toEqual(await duplicate[1].json());
  expect(await activeCount()).toBe(500);
  expect(await auditCount()).toBe(Number(before) + 1);
  expect((await register(crypto.randomUUID())).status).toBe(422);

  const history = await request('POST', '/api/members', {
    ...payload,
    status: 'inactive',
  });
  expect(history.status).toBe(200);
  const {
    data: { id },
  } = await history.json<{ data: { id: string } }>();
  const activePatch = { status: 'active' };
  const reactivation = () =>
    request('PATCH', `/api/members/${id}`, activePatch);
  expect((await reactivation()).status).toBe(422);
  expect(
    (await request('PATCH', '/api/members/limit-0001', { jerseyNumber: 14 }))
      .status,
  ).toBe(200);
  expect(
    (
      await request('PATCH', '/api/members/limit-0002', {
        status: 'graduated',
      })
    ).status,
  ).toBe(200);
  const reactivateKey = crypto.randomUUID();
  const retries = await Promise.all(
    Array.from({ length: 2 }, () =>
      request('PATCH', `/api/members/${id}`, activePatch, reactivateKey),
    ),
  );
  expect(retries.map((response) => response.status)).toEqual([200, 200]);
  expect(await retries[0].json()).toEqual(await retries[1].json());
  expect(await activeCount()).toBe(500);

  expect(
    (await request('PATCH', '/api/members/limit-0003', { status: 'withdrawn' }))
      .status,
  ).toBe(200);
  const race = await Promise.all([
    register(crypto.randomUUID()),
    register(crypto.randomUUID()),
  ]);
  expect(race.map((result) => result.status).sort()).toEqual([200, 422]);
  expect(await activeCount()).toBe(500);
});

it('keeps reads private and rejects invalid bulk preview and malformed CSV formats', async () => {
  expect(
    (await call('GET', '/api/admin/settings', undefined, 'general')).status,
  ).toBe(403);
  expect(await (await call('GET', '/api/admin/settings')).json()).toMatchObject(
    { data: { memberNameDisplay: 'last_name' } },
  );
  expect(
    (
      await call('PATCH', '/api/admin/settings', {
        memberNameDisplay: 'unsupported',
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await call('POST', '/api/members/nonexistent/future-events', {
        preview: true,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await call(
        'POST',
        '/api/members/advance-grades',
        { preview: true },
        'general',
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await call('POST', '/api/members/advance-grades', {
        preview: false,
        confirmation: 'a'.repeat(64),
      })
    ).status,
  ).toBe(409);
  for (const csv of [
    '姓,名,学年\n"unterminated',
    '氏名,学年\n架空,2',
    '姓,名,学年\n"架空"x,選手,2',
  ]) {
    expect(
      (await call('POST', '/api/members/import', { csv, preview: false }))
        .status,
    ).toBe(422);
  }
  expect((await call('GET', '/api/admin/operations/nope')).status).toBe(404);
  expect(
    (
      await call(
        'GET',
        '/api/admin/operations/338f62d8-7a68-4ec9-8071-eb081fd2f39d',
      )
    ).status,
  ).toBe(404);
});

it('bounds CSV writes at 80 rows without a partial apply over the limit', async () => {
  const make = (n: number) =>
    [
      '姓,名,学年',
      ...Array.from({ length: n }, (_, i) => `架空,境界${i},2`),
    ].join('\n');
  const count = () =>
    env.DB.prepare(
      "SELECT count(*) AS n FROM members WHERE first_name LIKE '境界%'",
    ).first('n');
  expect(
    (
      await call('POST', '/api/members/import', {
        csv: make(81),
        preview: false,
      })
    ).status,
  ).toBe(422);
  expect(await count()).toBe(0);
  expect(
    await (
      await call('POST', '/api/members/import', {
        csv: make(80),
        preview: false,
      })
    ).json(),
  ).toMatchObject({ data: { count: 80 } });
  expect(await count()).toBe(80);
});

it('ignores legacy child selections and uses the general answer window for either role', async () => {
  const deadline = new Date(now).toISOString();
  const participants = env.DB.prepare(
    `UPDATE event_participants SET attendance=?,carpool='unanswered',excluded_at=?
     WHERE team_id='team-musasabi-demo' AND event_id='demo-event-01' AND member_id=?`,
  );
  const cutoff = env.DB.prepare(
    "UPDATE events SET response_deadline=? WHERE team_id='team-musasabi-demo' AND id='demo-event-01'",
  );
  const expectMonth = async (
    role: 'admin' | 'general',
    responseOpen: boolean,
  ) => {
    const response = await call(
      'GET',
      '/api/events?month=2026-12&children=demo-member-01,demo-member-01,demo-member-02,demo-member-03,unknown',
      undefined,
      role,
    );
    expect(response.status).toBe(200);
    const listed = await response.json<{
      data: { events: Array<{ id: string }> };
    }>();
    const event = listed.data.events.find(({ id }) => id === 'demo-event-01');
    expect(event).toMatchObject({
      status: 'scheduled',
      responseOpen,
      present: 2,
    });
    expect(event).not.toHaveProperty('myUnanswered');
    expect(event).not.toHaveProperty('myCarpoolUnanswered');
  };
  try {
    await env.DB.batch([
      participants.bind('present', null, 'demo-member-01'),
      participants.bind('present', deadline, 'demo-member-03'),
      participants.bind('present', null, 'demo-member-04'),
    ]);
    await expectMonth('general', true);
    await cutoff.bind(deadline).run();
    await expectMonth('admin', false);
  } finally {
    await env.DB.batch([
      participants.bind('unanswered', null, 'demo-member-01'),
      participants.bind('unanswered', null, 'demo-member-03'),
      participants.bind('unanswered', null, 'demo-member-04'),
      cutoff.bind(null),
    ]);
  }
});

it('partial member edits keep inactive and withdrawn status; empty edits write no audit', async () => {
  for (const status of ['inactive', 'withdrawn']) {
    const response = await call('POST', '/api/members', {
      lastName: '架空',
      firstName: status,
      grade: 3,
      status,
    });
    expect(response.status).toBe(200);
    const {
      data: { id },
    } = await response.json<{ data: { id: string } }>();
    const path = `/api/members/${id}`;
    expect((await call('PATCH', path, { lastName: '訂正' })).status).toBe(200);
    expect(
      await env.DB.prepare('SELECT last_name,status FROM members WHERE id=?')
        .bind(id)
        .first(),
    ).toEqual({ last_name: '訂正', status });
    const audit = () =>
      env.DB.prepare('SELECT COUNT(*) AS n FROM audit_logs WHERE entity_id=?')
        .bind(id)
        .first('n');
    const before = await audit();
    expect((await call('PATCH', path, {})).status).toBe(400);
    expect(await audit()).toBe(before);
  }
});
