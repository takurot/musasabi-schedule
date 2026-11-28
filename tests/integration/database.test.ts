import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';

const sources = import.meta.glob<string>('../../migrations/*.sql', {
  eager: true,
  query: '?raw',
  import: 'default',
});

it('MVP-DB creates all six team-owned tables and rejects cross-team and invalid answers', async () => {
  for (const name of Object.keys(sources).sort()) {
    const statements = sources[name]
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    await env.DB.batch(statements.map((s) => env.DB.prepare(s)));
  }
  const tables = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name",
  ).all();
  expect(tables.results.map(({ name }) => name)).toEqual([
    'event_lunch_menus',
    'event_participants',
    'events',
    'lunch_menus',
    'members',
    'teams',
  ]);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO teams(id,name) VALUES ('a','Demo A'),('b','Demo B')",
    ),
    env.DB.prepare(
      "INSERT INTO events(id,team_id,title,event_type,event_date) VALUES ('e','a','Demo','practice','2026-12-01')",
    ),
    env.DB.prepare(
      "INSERT INTO members(id,team_id,last_name,first_name,grade) VALUES ('m','a','架空','一郎',1),('x','b','架空','二郎',2)",
    ),
  ]);
  await expect(
    env.DB.prepare(
      "INSERT INTO event_participants(team_id,event_id,member_id) VALUES ('a','e','x')",
    ).run(),
  ).rejects.toThrow(/FOREIGN KEY/);
  await expect(
    env.DB.prepare(
      "INSERT INTO event_participants(team_id,event_id,member_id,attendance,carpool) VALUES ('a','e','m','absent','required')",
    ).run(),
  ).rejects.toThrow(/CHECK/);
  await expect(
    env.DB.prepare(
      "INSERT INTO event_participants(team_id,event_id,member_id,attendance,lunch_type) VALUES ('a','e','m','present',1.5)",
    ).run(),
  ).rejects.toThrow(/CHECK/);
  await env.DB.prepare(
    "INSERT INTO event_participants(team_id,event_id,member_id) VALUES ('a','e','m')",
  ).run();
  expect(
    await env.DB.prepare(
      'SELECT attendance,carpool,lunch_type,version FROM event_participants',
    ).first(),
  ).toEqual({
    attendance: 'unanswered',
    carpool: 'unanswered',
    lunch_type: 0,
    version: 1,
  });
});
