import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { seed } from './fixtures';

const migrations = import.meta.glob<string>('../../migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const apply = (source: string) =>
  env.DB.batch(
    source
      .split('--> statement-breakpoint')
      .filter((sql) => sql.trim())
      .map((sql) => env.DB.prepare(sql.trim())),
  );

it('upgrades populated lunch snapshots and participant rows without changing stored answers or audit history', async () => {
  const names = Object.keys(migrations).sort();
  for (const name of names.filter((name) => name < '../../migrations/0011'))
    await apply(migrations[name]);
  await seed(env.DB);
  await env.DB.batch([
    env.DB.prepare(`UPDATE event_lunch_menus SET name='お弁当',price_yen=620,
      description='季節の献立',enabled=0 WHERE event_id='demo-event-01' AND menu_number=2`),
    env.DB
      .prepare(`UPDATE event_participants SET attendance='present',carpool='required',
      lunch_type=2,lunch_quantity=3,version=5,updated_by_role='general',
      updated_by_name='架空さん',updated_at='2026-12-01T00:00:00Z'
      WHERE member_id='demo-member-01' AND event_id='demo-event-01'`),
    env.DB
      .prepare(`INSERT INTO team_logins (id,team_id,role,login_name,password_hash,salt,iterations)
      VALUES ('fixture-lunch-login','team-musasabi-demo','general','fixture-lunch','fixture','fixture',100000)`),
    env.DB.prepare(`INSERT INTO audit_logs
      (id,team_id,login_id,action,entity_type,entity_id,created_at,after_json)
      VALUES ('fixture-lunch-audit','team-musasabi-demo','fixture-lunch-login','update','event_participant',
      'demo-event-01','2026-12-01T00:00:00Z','{"lunchType":2,"lunchQuantity":3}')`),
  ]);
  const stored = async () => {
    const queries = [
      'SELECT id,team_id,title,lunch_enabled FROM events ORDER BY id',
      'SELECT * FROM event_lunch_menus ORDER BY event_id,menu_number',
      'SELECT * FROM event_participants ORDER BY event_id,member_id',
      'SELECT * FROM audit_logs ORDER BY id',
    ];
    return Promise.all(
      queries.map(async (query) => (await env.DB.prepare(query).all()).results),
    );
  };
  const previous = await stored();
  const change = names.find((name) =>
    name.startsWith('../../migrations/0011_'),
  );
  expect(change).toBeDefined();
  await apply(migrations[change!]);
  expect(await stored()).toEqual(previous);
  expect(
    (await env.DB.prepare('PRAGMA foreign_key_check').all()).results,
  ).toEqual([]);
  expect(
    (
      await env.DB.prepare('PRAGMA index_list(event_participants)').all<{
        name: string;
      }>()
    ).results.map(({ name }) => name),
  ).toEqual(
    expect.arrayContaining([
      'participants_attendance',
      'participants_carpool',
      'participants_lunch',
      'participants_member',
    ]),
  );
  const addMenu = (number: number) =>
    env.DB.prepare(
      `INSERT INTO event_lunch_menus (team_id,event_id,menu_number)
      VALUES ('team-musasabi-demo','demo-event-01',?)`,
    )
      .bind(number)
      .run();
  await expect(addMenu(7)).resolves.toMatchObject({ success: true });
  await expect(addMenu(8)).rejects.toThrow('CHECK');
  await expect(
    env.DB.prepare(
      `UPDATE event_participants SET lunch_type=8
    WHERE event_id='demo-event-01' AND member_id='demo-member-01'`,
    ).run(),
  ).rejects.toThrow('CHECK');
});
