import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import { migrate, seed } from './fixtures';

const now = Date.parse('2026-12-01T00:00:00Z');
const app = createApp({ now: () => now, ip: () => '192.0.2.46' });
const origin = 'https://schedule.test';
const token = 'a'.repeat(64);
const api = (method: string, path: string, body?: unknown) =>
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
  await seed(env.DB);
  await env.DB.prepare(
    "INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations) VALUES ('inline-admin','team-musasabi-demo','admin','fixture','fixture','fixture',100000)",
  ).run();
  await env.DB.prepare(
    "INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,'inline-admin',?)",
  )
    .bind(await digest(token), new Date(now).toISOString())
    .run();
});

it('protects excluded orders, checks confirmation against current counts, and retains stable slots', async () => {
  const created = await api('POST', '/api/events', {
    title: '架空の設定',
    eventType: 'practice',
    eventDate: '2026-12-05',
    lunchEnabled: true,
  });
  expect(created.status).toBe(200);
  const {
    data: { id },
  } = await created.json<{ data: { id: string } }>();
  const path = `/api/events/${id}/lunch-menus`;
  const order = (quantity: number) =>
    env.DB.prepare(
      `UPDATE event_participants SET attendance='present', attendance_detail='late',
        excluded_at='2026-12-02T00:00:00.000Z', lunch_type=1, lunch_quantity=?
        WHERE event_id=? AND member_id='demo-member-01'`,
    )
      .bind(quantity, id)
      .run();
  await order(2);
  const response = await api('GET', path);
  const { data } = await response.json<{
    data: {
      editBaseline: string;
      menus: {
        menuNumber: number;
        name: string | null;
        description: string | null;
        enabled: boolean;
        priceYen: number | null;
        protectedOrderQuantity: number;
        orderedQuantity: number;
      }[];
    };
  }>();
  expect(data.menus[0]).toMatchObject({
    orderedQuantity: 0,
    protectedOrderQuantity: 2,
  });
  const menus = data.menus.map(
    ({ menuNumber, name, description, enabled, priceYen }) => ({
      menuNumber,
      name,
      description,
      enabled,
      priceYen,
    }),
  );
  const write = (
    changes: Partial<(typeof menus)[number]>,
    inlineProtection: {
      removed: number[];
      priceConfirmations: { menuNumber: number; quantity: number }[];
    },
  ) =>
    api('PATCH', path, {
      editBaseline: data.editBaseline,
      menus: menus.map((menu) =>
        menu.menuNumber === 1 ? { ...menu, ...changes } : menu,
      ),
      inlineProtection,
    });
  const removed = await write(
    { enabled: false },
    { removed: [1], priceConfirmations: [] },
  );
  expect(removed.status).toBe(409);
  const unconfirmed = await write(
    { priceYen: 500 },
    { removed: [], priceConfirmations: [] },
  );
  expect(unconfirmed.status).toBe(409);
  await order(3);
  const stale = await write(
    { priceYen: 500 },
    {
      removed: [],
      priceConfirmations: [{ menuNumber: 1, quantity: 2 }],
    },
  );
  expect(stale.status).toBe(409);
  const confirmed = await write(
    { priceYen: 500 },
    {
      removed: [],
      priceConfirmations: [{ menuNumber: 1, quantity: 3 }],
    },
  );
  expect(confirmed.status).toBe(200);
  const actual = await api('GET', path);
  expect(await actual.json()).toMatchObject({
    data: {
      menus: expect.arrayContaining([
        expect.objectContaining({
          menuNumber: 1,
          enabled: true,
          priceYen: 500,
          protectedOrderQuantity: 3,
        }),
        expect.objectContaining({ menuNumber: 2 }),
      ]),
    },
  });
});
