import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate } from './fixtures';

const origin = 'https://schedule.test';
const now = Date.parse('2026-12-07T00:00:00.000Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.31' });
const tokens = {
  admin: 'a'.repeat(64),
  general: 'b'.repeat(64),
  other: 'c'.repeat(64),
};
const entity = JSON.stringify(['event-1', 'member-1']);
const count = () =>
  env.DB.prepare('SELECT count(*) AS n FROM audit_logs').first('n');
const list = (query = '', role?: keyof typeof tokens) =>
  app.request(
    `${origin}/api/admin/audit-logs${query ? `?${query}` : ''}`,
    { headers: role ? { Cookie: `__Host-musasabi=${tokens[role]}` } : {} },
    {
      DB: env.DB,
      API_RATE_LIMITER: { limit: async () => ({ success: true }) },
    },
  );
const query = (values: Record<string, string>) =>
  new URLSearchParams(values).toString();
async function page(
  values: Record<string, string>,
  role: keyof typeof tokens = 'admin',
) {
  const response = await list(query(values), role);
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toContain('no-store');
  return (
    (await response.json()) as {
      data: {
        entries: { id: string; entityId: string }[];
        nextCursor?: string | null;
      };
    }
  ).data;
}

beforeAll(async () => {
  await migrate(env.DB);
  await env.DB.batch(
    ['team-a', 'team-b'].map((id) =>
      env.DB.prepare('INSERT INTO teams (id,name) VALUES (?,?)').bind(id, id),
    ),
  );
  for (const role of ['admin', 'general', 'other'] as const) {
    await env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,?,?,'fixture','fixture',100000)",
    )
      .bind(
        role,
        role === 'other' ? 'team-b' : 'team-a',
        role === 'general' ? 'general' : 'admin',
        `fixture-${role}`,
      )
      .run();
    await env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(await digest(tokens[role]), role, new Date(now).toISOString())
      .run();
  }
  const at = '2026-12-05T15:00:00.000Z';
  const rows = [
    ['a-start', 'admin', '架空担当', 'answer', entity, at],
    ['a-tie2', 'admin', '架空担当', 'answer', entity, at],
    ['a-tie3', 'admin', '架空担当', 'answer', entity, at],
    [
      'a-before',
      'admin',
      '架空担当',
      'answer',
      entity,
      '2026-12-05T14:59:59.999Z',
    ],
    [
      'a-nextday',
      'admin',
      '架空担当',
      'answer',
      entity,
      '2026-12-06T15:00:00.000Z',
    ],
    ['a-othername', 'admin', '架空担当別', 'answer', entity, at],
    [
      'a-otherentity',
      'admin',
      '架空担当',
      'answer',
      '["event-1","member-2"]',
      at,
    ],
    ['a-otherkind', 'admin', '架空担当', 'event', 'event-1', at],
    ['b-match', 'other', '架空担当', 'answer', entity, at],
    ['b-exclusive', 'other', '別チームのみ', 'event', 'exclusive', at],
  ];
  await env.DB.batch(
    rows.map(([id, login, operator, kind, key, createdAt]) =>
      env.DB.prepare(
        "INSERT INTO audit_logs (id,team_id,login_id,operator_name,action,entity_type,entity_id,before_json,after_json,created_at) VALUES (?,?,?,?,'update',?,?,?, ?,?)",
      ).bind(
        id,
        login === 'other' ? 'team-b' : 'team-a',
        login,
        operator,
        kind,
        key,
        '{"fixture":"not-public"}',
        '{"fixture":"not-public"}',
        createdAt,
      ),
    ),
  );
});

const matching = {
  operator: '架空担当',
  entityType: 'answer',
  entityId: entity,
  from: '2026-12-06',
  to: '2026-12-06',
  limit: '2',
};

it('retains the legacy entries-only contract and admin-only scope', async () => {
  expect((await list()).status).toBe(401);
  expect((await list('', 'general')).status).toBe(403);
  const payload = await page({});
  expect(Object.keys(payload)).toEqual(['entries']);
  expect(payload.entries).toHaveLength(8);
  expect(Object.keys(payload.entries[0]).sort()).toEqual([
    'action',
    'createdAt',
    'entityId',
    'entityType',
    'id',
    'loginId',
    'operatorName',
  ]);
});

it('AND combines exact operator, composite target and the inclusive JST date; walks timestamp ties without duplicates', async () => {
  const before = await count();
  const first = await page(matching);
  expect(first.entries.map((row) => row.id)).toEqual(['a-tie3', 'a-tie2']);
  expect(first.entries.every((row) => row.entityId === entity)).toBe(true);
  expect(first.nextCursor).toBeTypeOf('string');
  const inserted = 'a-new-after-first-page';
  await env.DB.prepare(
    `INSERT INTO audit_logs (id,team_id,login_id,operator_name,action,entity_type,entity_id,created_at)
    VALUES (?,'team-a','admin','架空担当','update','answer',?,'2026-12-05T15:00:01.000Z')`,
  )
    .bind(inserted, entity)
    .run();
  const next = await page({ ...matching, cursor: first.nextCursor! });
  expect(next.entries.map((row) => row.id)).toEqual(['a-start']);
  expect(next.nextCursor).toBeNull();
  expect((await page(matching, 'other')).entries.map((row) => row.id)).toEqual([
    'b-match',
  ]);
  expect(
    (await page({ operator: '別チームのみ', limit: '2' })).entries,
  ).toEqual([]);
  expect((await page(matching)).entries[0].id).toBe(inserted);
  expect(await count()).toBe(Number(before) + 1);
});

it('rejects invalid query and a cursor from another condition or team', async () => {
  const { nextCursor } = await page(matching);
  expect(nextCursor).toBeTypeOf('string');
  expect(
    (await list(query({ ...matching, cursor: nextCursor! }), 'other')).status,
  ).toBe(400);
  const invalid: Record<string, string>[] = [
    { ...matching, operator: '別', cursor: nextCursor! },
    { from: '2026-02-30' },
    { from: '2026-12-07', to: '2026-12-06' },
    { limit: '101' },
    { entityId: 'event-1' },
    { entityType: 'answer', entityId: 'event-1' },
    { cursor: 'test', limit: '2' },
    { teamId: 'team-b' },
  ];
  for (const values of invalid) {
    expect((await list(query(values), 'admin')).status).toBe(400);
  }
});

it.each([
  ['report', '2026-12', '2026-11'],
  ['event_driver', 'driver-fixture', 'another-driver'],
])(
  'filters %s by the exact target and the authenticated team',
  async (kind, id, otherId) => {
    const before = await count();
    await env.DB.batch(
      [
        [`${kind}-matched`, 'team-a', 'admin', id],
        [`${kind}-other-id`, 'team-a', 'admin', otherId],
        [`${kind}-other-team`, 'team-b', 'other', id],
      ].map(([logId, team, login, entityId]) =>
        env.DB.prepare(
          `INSERT INTO audit_logs (id,team_id,login_id,action,entity_type,entity_id,created_at)
         VALUES (?,?,?,'update',?,?,'2026-12-05T15:00:00.000Z')`,
        ).bind(logId, team, login, kind, entityId),
      ),
    );
    const filters = { entityType: kind, entityId: id, limit: '2' };
    expect((await page(filters)).entries.map(({ id }) => id)).toEqual([
      `${kind}-matched`,
    ]);
    expect((await page(filters, 'other')).entries.map(({ id }) => id)).toEqual([
      `${kind}-other-team`,
    ]);
    expect(
      (await list(query({ ...filters, entityId: 'invalid id' }), 'admin'))
        .status,
    ).toBe(400);
    expect(await count()).toBe(Number(before) + 3);
  },
);

it('records authenticated login names and preserves historical names', async () => {
  const personalToken = 'd'.repeat(64);
  const personalLogin = 'personal-admin-' + 'a'.repeat(65);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO personal_accounts (id,login_name,password_hash,salt,iterations) VALUES ('personal-admin',?,'fixture','fixture',100000)",
    ).bind(personalLogin),
    env.DB.prepare(
      "INSERT INTO account_team_memberships(account_id,team_id,login_id) VALUES ('personal-admin','team-a','admin')",
    ),
    env.DB.prepare(
      "INSERT INTO sessions(id_hash,login_id,last_used_at,account_id) VALUES (?,'admin',?,'personal-admin')",
    ).bind(await digest(personalToken), new Date(now).toISOString()),
  ]);

  for (const [token, loginName] of [
    [tokens.admin, 'fixture-admin'],
    [personalToken, personalLogin],
  ]) {
    const response = await app.request(
      origin + '/api/admin/settings',
      {
        method: 'PATCH',
        headers: {
          Cookie: '__Host-musasabi=' + token,
          Origin: origin,
          'X-Team-Context': 'team-a',
          'X-Operator-Name': '%0A',
        },
        body: JSON.stringify({ memberNameDisplay: 'last_name' }),
      },
      {
        DB: env.DB,
        API_RATE_LIMITER: { limit: async () => ({ success: true }) },
      },
    );
    expect(response.status).toBe(200);
    const result = await page({ operator: loginName });
    expect(result.entries).toEqual([
      expect.objectContaining({ operatorName: loginName, loginId: 'admin' }),
    ]);
  }
  expect((await page({ operator: '架空担当' })).entries).not.toHaveLength(0);
});
