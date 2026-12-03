import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2027-01-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.42' });
const origin = 'https://schedule.test';
const team = 'team-musasabi-demo';
const event = 'demo-event-01';
const path = `/api/events/${event}/drivers`;
const tokens = { admin: 'a'.repeat(64), general: 'b'.repeat(64) };
const driver = { displayName: '架空 運転手', seats: 4 };

function request(
  method: string,
  path: string,
  role?: keyof typeof tokens,
  body?: unknown,
  operationId?: string,
  db = env.DB,
) {
  const headers: Record<string, string> = {
    Origin: origin,
    'Content-Type': 'application/json',
    'X-Operator-Name': encodeURIComponent('架空 管理者'),
  };
  if (role) headers.Cookie = `__Host-musasabi=${tokens[role]}`;
  if (operationId) headers['X-Operation-Id'] = operationId;
  return app.request(
    origin + path,
    {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    {
      ...env,
      DB: db,
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
    },
  );
}

const get = (path: string) => request('GET', path, 'admin');
const post = (path: string, body: unknown, key?: string) =>
  request('POST', path, 'admin', body, key);
const patch = (path: string, body: unknown, key?: string, db?: D1Database) =>
  request('PATCH', path, 'admin', body, key, db);
const eventPath = (id: string) => `/api/events/${id}/drivers`;
const audit = (id: string) =>
  env.DB.prepare(
    "SELECT team_id AS teamId, login_id AS loginId, operator_name AS operator, action FROM audit_logs WHERE entity_type='event_driver' AND entity_id=? ORDER BY rowid",
  )
    .bind(id)
    .all()
    .then(({ results }) => results);
const legacyRows = () =>
  env.DB.batch<Record<string, unknown>>(
    ['events', 'event_participants', 'audit_logs'].map((table) =>
      env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`),
    ),
  ).then((results) => results.map((r) => r.results));

beforeAll(async () => {
  const db = env.DB;
  await migrate(db, 'through-audit-key');
  await seed(db);
  await db.batch([
    db.prepare(
      "INSERT INTO teams (id,name) VALUES ('driver-fixture-other','架空 別チーム')",
    ),
    db
      .prepare(
        `INSERT INTO events (id,team_id,title,event_type,event_date,carpool_enabled,status,deleted_at)
      VALUES ('driver-disabled',?,'架空','practice','2026-12-20',0,'scheduled',NULL),
        ('driver-cancelled',?,'架空','practice','2026-12-20',1,'cancelled',NULL),
        ('driver-deleted',?,'架空','practice','2026-12-20',1,'scheduled','2026-12-19T00:00:00Z'),
        ('driver-foreign','driver-fixture-other','架空','practice','2026-12-20',1,'scheduled',NULL)`,
      )
      .bind(team, team, team),
    ...(['admin', 'general'] as const).map((role) =>
      db
        .prepare(
          `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
        VALUES (?,?,?,?,'fixture','fixture',100000)`,
        )
        .bind(role, team, role, `fixture-${role}`),
    ),
  ]);
  for (const role of ['admin', 'general'] as const)
    await db
      .prepare(
        'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
      )
      .bind(await digest(tokens[role]), role, new Date(now).toISOString())
      .run();
  const [events, ...before] = await legacyRows();
  await migrate(db, 'after-audit-key');
  expect(await legacyRows()).toEqual([
    events.map((row) => ({ ...row, recurrence_id: null })),
    before[0].map((row) => ({ ...row, lunch_quantity: null })),
    before[1],
  ]);
});

it('upgrades existing D1 and records an idempotent, versioned registration lifecycle', async () => {
  const empty = await get(path);
  expect(empty.status).toBe(200);
  expect(empty.headers.get('Cache-Control')).toBe('private, no-store');
  expect((await empty.json<{ data: unknown }>()).data).toEqual({
    editable: true,
    drivers: [],
  });

  const key = crypto.randomUUID();
  const created = await post(
    path,
    { ...driver, displayName: ` ${driver.displayName} ` },
    key,
  );
  expect(created.status).toBe(200);
  const {
    data: { id },
  } = await created.json<{ data: { id: string } }>();
  const replay = await post(path, driver, key);
  expect(replay.status).toBe(200);
  expect((await replay.json<{ data: unknown }>()).data).toEqual({ id });
  const receipt = await get(`/api/admin/operations/${key}`);
  expect((await receipt.json<{ data: unknown }>()).data).toEqual({ id });
  expect((await post(path, { ...driver, seats: 5 }, key)).status).toBe(409);
  expect((await (await get(path)).json<{ data: unknown }>()).data).toEqual({
    editable: true,
    drivers: [{ id, ...driver, version: 1 }],
  });

  const editKey = crypto.randomUUID();
  const duplicateEdit = { version: 1, ...driver, seats: 5 };
  expect((await patch(`${path}/${id}`, duplicateEdit, editKey)).status).toBe(
    200,
  );
  expect((await patch(`${path}/${id}`, duplicateEdit, editKey)).status).toBe(
    200,
  );
  const updates = await Promise.all(
    [6, 7].map((seats) =>
      patch(`${path}/${id}`, { version: 2, ...driver, seats }),
    ),
  );
  expect(updates.map((r) => r.status).sort()).toEqual([200, 409]);
  const updated = await (
    await get(path)
  ).json<{
    data: { drivers: { seats: number; version: number }[] };
  }>();
  expect([6, 7]).toContain(updated.data.drivers[0].seats);
  expect(updated.data.drivers[0].version).toBe(3);

  expect(
    (await patch(`${path}/${id}`, { version: 2, cancelled: true })).status,
  ).toBe(409);
  const cancelKey = crypto.randomUUID();
  const cancellation = { version: 3, cancelled: true };
  let releaseCommits = () => {};
  const bothCancels = new Promise<void>((resolve) => {
    releaseCommits = resolve;
  });
  let atCommit = 0;
  const concurrent = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          if (++atCommit === 2) releaseCommits();
          await bothCancels;
          return target.batch(statements);
        };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const cancellations = await Promise.all([
    patch(`${path}/${id}`, cancellation, cancelKey, concurrent),
    patch(`${path}/${id}`, cancellation, cancelKey, concurrent),
  ]);
  for (const response of cancellations) {
    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual({ id });
  }
  expect(
    (await patch(`${path}/${id}`, cancellation, crypto.randomUUID())).status,
  ).toBe(404);
  expect((await (await get(path)).json<{ data: unknown }>()).data).toEqual({
    editable: true,
    drivers: [],
  });
  expect(
    await env.DB.prepare(
      'SELECT cancelled_at AS cancelledAt,version FROM event_drivers WHERE id=?',
    )
      .bind(id)
      .first(),
  ).toEqual({ cancelledAt: new Date(now).toISOString(), version: 4 });
  expect(await audit(id)).toEqual(
    ['create', 'update', 'update', 'cancel'].map((action) => ({
      teamId: team,
      loginId: 'admin',
      operator: '架空 管理者',
      action,
    })),
  );
});

it('enforces driver scope, role, and validated fields without creating extra audit records', async () => {
  expect((await request('GET', path)).status).toBe(401);
  expect((await request('GET', path, 'general')).status).toBe(403);
  expect((await request('POST', path, 'general', driver)).status).toBe(403);
  const before = await env.DB.prepare(
    "SELECT count(*) AS n FROM audit_logs WHERE entity_type='event_driver'",
  ).first('n');
  for (const id of ['driver-foreign', 'driver-deleted']) {
    expect((await get(eventPath(id))).status).toBe(404);
    expect((await post(eventPath(id), driver)).status).toBe(404);
  }
  for (const id of ['driver-disabled', 'driver-cancelled']) {
    expect(
      (await (await get(eventPath(id))).json<{ data: unknown }>()).data,
    ).toEqual({
      editable: false,
      drivers: [],
    });
    expect((await post(eventPath(id), driver)).status).toBe(403);
  }
  for (const input of [
    { ...driver, seats: 0 },
    { ...driver, seats: 1.5 },
    { ...driver, seats: Number.MAX_SAFE_INTEGER + 1 },
    { ...driver, displayName: '  ' },
    { ...driver, displayName: '不正\n名前' },
    { ...driver, contact: 'unused' },
  ])
    expect((await post(path, input)).status).toBe(400);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS n FROM audit_logs WHERE entity_type='event_driver'",
    ).first('n'),
  ).toBe(before);

  const created = await post(path, driver);
  expect(created.status).toBe(200);
  const {
    data: { id },
  } = await created.json<{ data: { id: string } }>();
  const input = { ...driver, version: 1, seats: 3 };
  expect(
    (await request('PATCH', `${path}/${id}`, 'general', input)).status,
  ).toBe(403);
  expect(
    (await patch(`${eventPath('demo-event-02')}/${id}`, input)).status,
  ).toBe(404);
  const db = env.DB;
  await db
    .prepare('UPDATE events SET carpool_enabled=0 WHERE team_id=? AND id=?')
    .bind(team, event)
    .run();
  expect((await patch(`${path}/${id}`, input)).status).toBe(403);
  expect((await (await get(path)).json<{ data: unknown }>()).data).toEqual({
    editable: false,
    drivers: [{ id, ...driver, version: 1 }],
  });
  await db
    .prepare(
      "UPDATE events SET carpool_enabled=1,status='cancelled' WHERE team_id=? AND id=?",
    )
    .bind(team, event)
    .run();
  expect((await patch(`${path}/${id}`, input)).status).toBe(403);
  await db
    .prepare("UPDATE events SET status='scheduled' WHERE team_id=? AND id=?")
    .bind(team, event)
    .run();
  expect((await (await get(path)).json<{ data: unknown }>()).data).toEqual({
    editable: true,
    drivers: [{ id, ...driver, version: 1 }],
  });
  expect(await audit(id)).toHaveLength(1);
});

it('rolls back driver changes and audit receipts together when a write fails', async () => {
  const db = env.DB;
  const read = async () =>
    (await (await get(path)).json<{ data: unknown }>()).data;
  const initialDrivers = await read();
  const initialAudit = await db
    .prepare(
      "SELECT count(*) AS n FROM audit_logs WHERE entity_type='event_driver'",
    )
    .first('n');
  for (const table of ['event_drivers', 'audit_logs']) {
    await db
      .prepare(
        `CREATE TRIGGER driver_fixture_write_failure BEFORE INSERT ON ${table}
        BEGIN SELECT RAISE(ABORT,'intentional fixture'); END`,
      )
      .run();
    try {
      const key = crypto.randomUUID();
      expect((await post(path, driver, key)).status).toBe(500);
      expect((await get(`/api/admin/operations/${key}`)).status).toBe(404);
      expect(await read()).toEqual(initialDrivers);
      expect(
        await db
          .prepare(
            "SELECT count(*) AS n FROM audit_logs WHERE entity_type='event_driver'",
          )
          .first('n'),
      ).toBe(initialAudit);
    } finally {
      await db.prepare('DROP TRIGGER driver_fixture_write_failure').run();
    }
  }
});
