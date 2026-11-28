import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { migrate, seed } from './fixtures';

it('TC-004/005/006 seed targets fixed fictional players and preserves saved answers when repeated', async () => {
  await migrate(env.DB);
  await seed(env.DB);
  expect(
    await env.DB.prepare('select count(*) as n from teams').first('n'),
  ).toBe(1);
  expect(
    await env.DB.prepare('select count(*) as n from members').first('n'),
  ).toBe(30);
  expect(
    await env.DB.prepare(
      'select count(*) as n from events where event_date = ?',
    )
      .bind('2026-12-06')
      .first('n'),
  ).toBe(2);
  expect(
    await env.DB.prepare(
      "select count(*) as n from event_participants where attendance != 'unanswered' or carpool != 'unanswered' or lunch_type != 0 or version != 1",
    ).first('n'),
  ).toBe(0);
  expect(
    await env.DB.prepare(
      "select count(*) as n from event_participants where event_id = 'demo-event-03'",
    ).first('n'),
  ).toBe(5);
  expect(
    await env.DB.prepare(
      "select count(*) as n from event_participants where event_id = 'demo-event-04'",
    ).first('n'),
  ).toBe(0);
  await env.DB.prepare(
    "update event_participants set attendance='present', version=2 where event_id='demo-event-01' and member_id='demo-member-01'",
  ).run();
  const sql =
    'select event_id,member_id,attendance,version from event_participants order by event_id,member_id';
  const before = await env.DB.prepare(sql).all();
  await seed(env.DB);
  expect((await env.DB.prepare(sql).all()).results).toEqual(before.results);
});
