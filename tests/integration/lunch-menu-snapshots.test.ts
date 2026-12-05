import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const start = Date.parse('2026-12-01T00:00:00Z');
let now = start;
const app = createApp({ now: () => now, ip: () => '192.0.2.46' });
const origin = 'https://schedule.test';
const team = 'team-musasabi-demo';
const member = 'demo-member-01';
const sessions = {
  admin: 'a'.repeat(64),
  general: 'b'.repeat(64),
  other: 'c'.repeat(64),
};
const draft = {
  title: '架空の弁当予定',
  eventType: 'practice',
  eventDate: '2026-12-05',
  responseDeadline: '2026-12-04T12:00:00.000Z',
  targetType: 'members',
  targetFilter: [member],
};

const api = (
  method: string,
  path: string,
  role: keyof typeof sessions,
  body?: unknown,
) =>
  app.request(
    origin + path,
    {
      method,
      headers: {
        Origin: origin,
        Cookie: `__Host-musasabi=${sessions[role]}`,
        'Content-Type': 'application/json',
        'X-Musasabi-Export': '1',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { ...env, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
  );
const read = async (path: string, role: keyof typeof sessions = 'general') => {
  const response = await api('GET', path, role);
  expect(response.status).toBe(200);
  return response.json<{ data: unknown }>();
};
const create = async (event: object = draft) => {
  const response = await api('POST', '/api/events', 'admin', event);
  expect(response.status).toBe(200);
  const { data } = await response.json<{ data: { id: string } }>();
  return data.id;
};
const menus = (id: string) => `/api/events/${id}/lunch-menus`;
const summary = (id: string) => `/api/events/${id}/summary`;
const answer = (id: string) => `/api/events/${id}/participants/${member}`;
const catalog = (number: number, name: string, price: number, enabled = 1) =>
  env.DB.prepare(
    'UPDATE lunch_menus SET name=?,price_yen=?,enabled=? WHERE team_id=? AND menu_number=?',
  )
    .bind(name, price, enabled, team, number)
    .run();

beforeAll(async () => {
  await migrate(env.DB);
  await seed(env.DB);
  await env.DB.prepare(
    "INSERT INTO teams(id,name) VALUES ('lunch-other','架空の別チーム')",
  ).run();
  for (const [login, token] of Object.entries(sessions)) {
    await env.DB.prepare(
      "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES (?,?,?,?,'fixture','fixture',100000)",
    )
      .bind(
        login,
        login === 'other' ? 'lunch-other' : team,
        login === 'general' ? 'general' : 'admin',
        `lunch-${login}`,
      )
      .run();
    await env.DB.prepare(
      'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
    )
      .bind(await digest(token), login, new Date(start).toISOString())
      .run();
  }
});

it('keeps legacy snapshot prices unknown even when the current catalog has a price', async () => {
  const path = menus('demo-event-01');
  const legacy = await read(path);
  expect(legacy.data).toMatchObject({
    refreshAllowed: false,
    menus: [1, 2, 3, 4, 5].map((menuNumber) => ({
      menuNumber,
      enabled: true,
      priceYen: null,
    })),
  });
  await catalog(2, '後で設定した名前', 100);
  expect(await read(path)).toEqual(legacy);
  expect((await api('GET', path, 'other')).status).toBe(404);
  expect(
    (
      await api('PATCH', answer('demo-event-01'), 'general', {
        attendance: 'present',
        lunchType: 2,
        version: 1,
      })
    ).status,
  ).toBe(200);
  expect((await read(summary('demo-event-01'))).data).toMatchObject({
    lunch: { total: 1, pricing: { totalYen: null } },
  });
});

it('TC-030 preserves prior order prices, counts and versions until an authorized open-event refresh', async () => {
  await catalog(2, '古いメニュー', 650);
  const id = await create();
  expect(
    (
      await api('PATCH', answer(id), 'general', {
        attendance: 'present',
        lunchType: 2,
        version: 1,
      })
    ).status,
  ).toBe(200);
  const before = await read(summary(id));
  expect(before.data).toMatchObject({
    lunch: { total: 1, byType: [0, 1, 0, 0, 0], pricing: { totalYen: 650 } },
  });
  await catalog(2, '新しいメニュー', 700, 0);
  expect(await read(summary(id))).toEqual(before);
  expect((await api('POST', `${menus(id)}/refresh`, 'general')).status).toBe(
    403,
  );
  expect((await api('POST', `${menus(id)}/refresh`, 'other')).status).toBe(404);
  const refreshed = await api('POST', `${menus(id)}/refresh`, 'admin');
  expect(refreshed.status).toBe(200);
  expect((await refreshed.json<{ data: unknown }>()).data).toMatchObject({
    menus: expect.arrayContaining([
      expect.objectContaining({
        menuNumber: 2,
        name: '新しいメニュー',
        priceYen: 700,
        enabled: false,
      }),
    ]),
  });
  expect((await read(summary(id))).data).toMatchObject({
    lunch: { total: 1, byType: [0, 1, 0, 0, 0], pricing: { totalYen: 700 } },
  });
  expect((await read(`/api/events/${id}/participants`)).data).toMatchObject({
    participants: [
      expect.objectContaining({ memberId: member, lunchType: 2, version: 2 }),
    ],
  });
  expect(
    (
      await api('PATCH', answer(id), 'general', {
        carpool: 'required',
        version: 2,
      })
    ).status,
  ).toBe(200);
  expect(
    (await api('PATCH', answer(id), 'general', { lunchType: 0, version: 3 }))
      .status,
  ).toBe(200);
  expect(
    (await api('PATCH', answer(id), 'general', { lunchType: 2, version: 4 }))
      .status,
  ).toBe(422);
  now = Date.parse(draft.responseDeadline);
  try {
    expect((await api('POST', `${menus(id)}/refresh`, 'admin')).status).toBe(
      403,
    );
  } finally {
    now = start;
  }
});

it('rolls back a partially applied refresh and suppresses audit for an unchanged refresh', async () => {
  await catalog(4, '元の価格', 500);
  const id = await create({ ...draft, title: '架空の復旧予定' });
  const auditCount = () =>
    env.DB.prepare(
      "SELECT count(*) AS count FROM audit_logs WHERE entity_id=? AND action='refresh_lunch_menus'",
    )
      .bind(id)
      .first<number>('count');
  const refresh = () => api('POST', `${menus(id)}/refresh`, 'admin');
  expect((await refresh()).status).toBe(200);
  expect(await auditCount()).toBe(0);
  const original = await read(menus(id));
  await catalog(1, '差し替え', 400);
  await catalog(4, '無料メニュー', 0);
  await env.DB.prepare(
    `CREATE TRIGGER skip_fixture_lunch_refresh BEFORE UPDATE ON event_lunch_menus
    WHEN NEW.menu_number=4 AND EXISTS(SELECT 1 FROM events WHERE id=NEW.event_id AND title='架空の復旧予定')
    BEGIN SELECT RAISE(IGNORE); END`,
  ).run();
  try {
    expect((await refresh()).status).toBe(500);
    expect(await read(menus(id))).toEqual(original);
    expect(await auditCount()).toBe(0);
  } finally {
    await env.DB.prepare('DROP TRIGGER skip_fixture_lunch_refresh').run();
  }
  expect((await refresh()).status).toBe(200);
  expect(await auditCount()).toBe(1);
  expect(
    (
      await api('PATCH', answer(id), 'general', {
        attendance: 'present',
        lunchType: 4,
        version: 1,
      })
    ).status,
  ).toBe(200);
  expect((await read(summary(id))).data).toMatchObject({
    lunch: { total: 1, pricing: { totalYen: 0 } },
  });
});

it('takes snapshots for every occurrence on create and first enable, keeping previous menu values', async () => {
  await catalog(3, '売店弁当', 500);
  const recurring = {
    ...draft,
    recurrence: { frequency: 'weekly', weekdays: [6], endDate: '2026-12-12' },
  };
  const created = await create(recurring);
  const pending = await create({ ...recurring, lunchEnabled: false });
  const getScope = async (id: string) => {
    const result = await env.DB.prepare(
      `SELECT e.id FROM events e JOIN events anchor ON anchor.recurrence_id=e.recurrence_id WHERE anchor.id=? ORDER BY e.event_date`,
    )
      .bind(id)
      .all<{ id: string }>();
    return result.results.map(({ id }) => id);
  };
  const added = await getScope(created);
  expect(added).toHaveLength(2);
  for (const id of added) {
    expect((await read(menus(id))).data).toMatchObject({
      menus: expect.arrayContaining([
        expect.objectContaining({ menuNumber: 3, priceYen: 500 }),
      ]),
    });
  }
  const enable = async (flag: boolean) => {
    const response = await api(
      'GET',
      `/api/admin/events/${pending}?includeRecurrence=1`,
      'admin',
    );
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    const { recurrenceId: _series, ...input } = data;
    void _series;
    const result = await api('PATCH', `/api/events/${pending}`, 'admin', {
      ...input,
      lunchEnabled: flag,
      recurrenceScope: 'all',
    });
    expect(result.status).toBe(200);
  };
  await catalog(3, '初回有効化', 530);
  await enable(true);
  await enable(false);
  await catalog(3, '再有効化', 555);
  await enable(true);
  const enabled = await getScope(pending);
  expect(enabled).toHaveLength(2);
  for (const id of enabled) {
    expect((await read(menus(id))).data).toMatchObject({
      menus: expect.arrayContaining([
        expect.objectContaining({ menuNumber: 3, priceYen: 530 }),
      ]),
    });
  }
});

it('keeps legacy orders without snapshots unpriced when lunch is re-enabled', async () => {
  await catalog(1, '現行メニュー', 450);
  const id = await create({ ...draft, title: '旧形式の注文を持つ予定' });
  await env.DB.prepare(
    'DELETE FROM event_lunch_menus WHERE team_id=? AND event_id=?',
  )
    .bind(team, id)
    .run();
  expect(
    (
      await api('PATCH', answer(id), 'general', {
        attendance: 'present',
        lunchType: 1,
        version: 1,
      })
    ).status,
  ).toBe(200);
  for (const lunchEnabled of [false, true]) {
    expect(
      (
        await api('PATCH', `/api/events/${id}`, 'admin', {
          ...draft,
          title: '旧形式の注文を持つ予定',
          lunchEnabled,
        })
      ).status,
    ).toBe(200);
  }
  expect((await read(summary(id))).data).toMatchObject({
    lunch: { total: 1, pricing: { totalYen: null } },
  });
  expect((await api('POST', `${menus(id)}/refresh`, 'admin')).status).toBe(200);
  expect((await read(summary(id))).data).toMatchObject({
    lunch: { total: 1, pricing: { totalYen: 450 } },
  });
});

const options = (length: number) =>
  Array.from({ length }, (_, index) => ({
    menuNumber: index + 1,
    name: null,
    priceYen: null,
    description: null,
    enabled: true,
  }));
const forEdit = async (id: string) => {
  const response = await api(
    'GET',
    `/api/admin/events/${id}?includeRecurrence=1`,
    'admin',
  );
  expect(response.status).toBe(200);
  const { data } = await response.json<{ data: Record<string, unknown> }>();
  const { recurrenceId: _, ...values } = data;
  void _;
  return values;
};

it('explicit event options support number-only orders, price confirmation readback, and retained closed orders', async () => {
  const eventLunchMenus = options(7);
  const id = await create({ ...draft, eventLunchMenus });
  const sibling = await create();
  const onlyFive = await create({ ...draft, eventLunchMenus: options(5) });
  const update = (version: number, lunchType: number, lunchQuantity: number) =>
    api('PATCH', answer(id), 'general', {
      attendance: 'present',
      lunchType,
      lunchQuantity,
      version,
    });
  expect((await read(menus(id))).data).toMatchObject({
    menus: options(7).map((menu) => ({ ...menu, orderedQuantity: 0 })),
  });
  expect((await update(1, 8, 2)).status).toBe(422);
  expect(
    (
      await api('PATCH', answer(onlyFive), 'general', {
        attendance: 'present',
        lunchType: 6,
        lunchQuantity: 2,
        version: 1,
      })
    ).status,
  ).toBe(422);
  expect((await update(1, 7, 3)).status).toBe(200);
  expect((await read(summary(id))).data).toMatchObject({
    lunch: {
      total: 3,
      byType: [0, 0, 0, 0, 0, 0, 3],
      pricing: { totalYen: null },
    },
  });
  expect((await read(menus(id), 'admin')).data).toMatchObject({
    editAllowed: true,
    refreshAllowed: false,
    menus: expect.arrayContaining([
      expect.objectContaining({ menuNumber: 7, orderedQuantity: 3 }),
    ]),
  });
  const edit = await forEdit(id);
  const details = {
    ...edit,
    eventLunchMenus: eventLunchMenus.map((menu) =>
      menu.menuNumber === 7
        ? { ...menu, name: '季節のお弁当', priceYen: 630, enabled: false }
        : menu,
    ),
  };
  expect(
    (await api('PATCH', `/api/events/${id}`, 'general', details)).status,
  ).toBe(403);
  expect(
    (await api('PATCH', `/api/events/${id}`, 'other', details)).status,
  ).toBe(404);
  expect(
    (await api('PATCH', `/api/events/${id}`, 'admin', details)).status,
  ).toBe(200);
  expect(
    (await api('PATCH', `/api/events/${id}`, 'admin', details)).status,
  ).toBe(409);
  expect((await api('POST', `${menus(id)}/refresh`, 'admin')).status).toBe(403);
  expect(
    await env.DB.prepare(
      "SELECT count(*) AS total FROM event_notifications WHERE team_id=? AND event_id=? AND kind='event_changed'",
    )
      .bind(team, id)
      .first('total'),
  ).toBe(0);
  expect((await read(summary(id))).data).toMatchObject({
    lunch: {
      total: 3,
      byType: [0, 0, 0, 0, 0, 0, 3],
      pricing: { totalYen: 1890 },
    },
  });
  const orders = await api(
    'GET',
    `/api/events/${id}/export?type=lunch-orders`,
    'admin',
  );
  expect(orders.status).toBe(200);
  expect(await orders.text()).toMatch(/弁当,個数\r?\n[^\n]+,7,3/);
  const totals = await api(
    'GET',
    `/api/events/${id}/export?type=lunch-summary`,
    'admin',
  );
  expect(totals.status).toBe(200);
  expect(await totals.text()).toContain('7,3');
  expect((await read(summary(sibling))).data).toMatchObject({
    lunch: { total: 0, byType: [0, 0, 0, 0, 0] },
  });
  expect((await read(`/api/events/${id}/participants`)).data).toMatchObject({
    participants: [
      { memberId: member, lunchType: 7, lunchQuantity: 3, version: 2 },
    ],
  });
  expect((await update(2, 7, 4)).status).toBe(422);
  expect((await update(2, 7, 2)).status).toBe(200);
  expect((await update(3, 0, 0)).status).toBe(200);
  expect((await update(4, 7, 1)).status).toBe(422);
  const latest = await forEdit(id);
  expect(
    (
      await api('PATCH', `/api/events/${id}`, 'admin', {
        ...latest,
        eventLunchMenus: options(6),
      })
    ).status,
  ).toBe(422);
  now = Date.parse(draft.responseDeadline);
  try {
    expect((await read(menus(id), 'admin')).data).toMatchObject({
      editAllowed: false,
    });
    expect(
      (
        await api('PATCH', `/api/events/${id}`, 'admin', {
          ...latest,
          eventLunchMenus: options(7),
        })
      ).status,
    ).toBe(403);
  } finally {
    now = start;
  }
});

it('rolls back both the event and its settings when writing one of the lunch slots fails', async () => {
  await env.DB.prepare(
    `CREATE TRIGGER skip_event_lunch_insert BEFORE INSERT ON event_lunch_menus
     WHEN NEW.menu_number=6 BEGIN SELECT RAISE(IGNORE); END`,
  ).run();
  try {
    const title = '書き込みに失敗する選択肢のある予定';
    const response = await api('POST', '/api/events', 'admin', {
      ...draft,
      title,
      eventLunchMenus: options(6),
    });
    expect(response.status).toBe(500);
    expect(
      await env.DB.prepare('SELECT id FROM events WHERE title=?')
        .bind(title)
        .first(),
    ).toBeNull();
  } finally {
    await env.DB.prepare('DROP TRIGGER skip_event_lunch_insert').run();
  }
});

it('creates number-only slots with no team presets and scopes recurring menu edits to one occurrence', async () => {
  const blank = await api('POST', '/api/events', 'other', {
    ...draft,
    targetType: 'all',
    targetFilter: null,
    eventLunchMenus: options(5),
  });
  expect(blank.status).toBe(200);
  const {
    data: { id: blankId },
  } = await blank.json<{ data: { id: string } }>();
  expect((await read(menus(blankId), 'other')).data).toMatchObject({
    menus: options(5),
  });

  const eventLunchMenus = options(6);
  const id = await create({
    ...draft,
    recurrence: { frequency: 'weekly', weekdays: [6], endDate: '2026-12-12' },
    eventLunchMenus,
  });
  const sibling = await env.DB.prepare(
    'SELECT e.id FROM events e JOIN events anchor ON e.team_id=anchor.team_id AND e.recurrence_id=anchor.recurrence_id WHERE anchor.id=? AND e.id!=anchor.id',
  )
    .bind(id)
    .first<string>('id');
  expect(sibling).toBeTypeOf('string');
  const beforeSibling = await read(menus(sibling!));
  expect(beforeSibling.data).toMatchObject({ menus: eventLunchMenus });
  expect(
    (
      await api('PATCH', answer(id), 'general', {
        attendance: 'present',
        lunchType: 6,
        lunchQuantity: 2,
        version: 1,
      })
    ).status,
  ).toBe(200);

  const changes = {
    ...(await forEdit(id)),
    eventLunchMenus: eventLunchMenus.map((menu) =>
      menu.menuNumber === 6 ? { ...menu, priceYen: 550 } : menu,
    ),
  };
  expect(
    (
      await api('PATCH', `/api/events/${id}`, 'admin', {
        ...changes,
        recurrenceScope: 'all',
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await api('PATCH', `/api/events/${id}`, 'admin', {
        ...changes,
        recurrenceScope: 'single',
      })
    ).status,
  ).toBe(200);
  expect((await read(summary(id))).data).toMatchObject({
    lunch: { total: 2, pricing: { totalYen: 1100 } },
  });
  expect(await read(menus(sibling!))).toEqual(beforeSibling);
});
