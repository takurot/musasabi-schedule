import { env } from 'cloudflare:workers';
import { createScheduledController } from 'cloudflare:test';
import { beforeAll, expect, it } from 'vitest';
import { notificationCron } from '../../src/shared/notifications';
import worker from '../../src/server/index';
import { migrate } from './fixtures';

const db = env.DB;
const day = 86_400_000;
const tick = Date.parse('2040-02-01T00:00:00Z');
const sessionEnd = tick - 30 * day;
const notificationEnd = tick - 7 * day;
const iso = (value: number) => new Date(value).toISOString();

beforeAll(() => migrate(db));

function runCron(scheduledTime = tick, cron = notificationCron) {
  return worker.scheduled(
    createScheduledController({ scheduledTime, cron }),
    env,
  );
}

async function setup(team: string) {
  await db.batch([
    db.prepare('INSERT INTO teams(id,name) VALUES (?1,?1)').bind(team),
    db
      .prepare(
        `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
       VALUES (?1,?1,'admin',?1,'fixture','fixture',100000)`,
      )
      .bind(team),
    db
      .prepare(
        `INSERT INTO events(id,team_id,title,event_type,event_date)
       VALUES (?1,?1,?1,'practice','2039-01-01')`,
      )
      .bind(team),
  ]);
}

function insert(
  team: string,
  id: string,
  session: number,
  invite: number,
  notification: number,
) {
  return db.batch([
    db
      .prepare(
        'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
      )
      .bind(`${team}-${id}`, team, iso(session)),
    db
      .prepare(
        'INSERT INTO team_invites(token_hash,team_id,expires_at) VALUES (?,?,?)',
      )
      .bind(`${team}-${id}`, team, invite),
    db
      .prepare(
        `INSERT INTO event_notifications(team_id,event_id,kind,source_key,created_at)
       VALUES (?1,?1,'event_created',?2,?3)`,
      )
      .bind(team, id, notification),
  ]);
}

async function remaining(team: string) {
  const { results } = await db
    .prepare(
      `SELECT 'session' AS source, substr(id_hash,length(?1)+2) AS id FROM sessions WHERE login_id=?1
     UNION ALL
     SELECT 'invite', substr(token_hash,length(?1)+2) FROM team_invites WHERE team_id=?1
     UNION ALL
     SELECT 'notification', source_key FROM event_notifications WHERE team_id=?1
     ORDER BY source,id`,
    )
    .bind(team)
    .all<{ source: string; id: string }>();
  return results.map(({ source, id }) => `${source}:${id}`);
}

it('uses the scheduled time, preserves valid rows and the notification boundary, and leaves audit history', async () => {
  const team = 'retention-boundary';
  await setup(team);
  await insert(team, 'old', sessionEnd - 1, tick - 1, notificationEnd - 1);
  await insert(team, 'boundary', sessionEnd, tick, notificationEnd);
  await insert(
    team,
    'new',
    sessionEnd + day,
    tick + day,
    notificationEnd + day,
  );
  await db
    .prepare(
      `INSERT INTO audit_logs(id,team_id,login_id,action,entity_type,entity_id,created_at)
     VALUES (?1,?1,?1,'create','event',?1,?2)`,
    )
    .bind(team, iso(tick - 365 * day))
    .run();

  await runCron(tick, '0 3 * * *');
  expect(await remaining(team)).toHaveLength(9);
  await runCron();

  expect(await remaining(team)).toEqual([
    'invite:new',
    'notification:boundary',
    'notification:new',
    'session:new',
  ]);
  expect(
    await db
      .prepare('SELECT id FROM audit_logs WHERE team_id=?')
      .bind(team)
      .first('id'),
  ).toBe(team);
});

it('deletes at most 500 oldest rows per table and converges on later ticks', async () => {
  const team = 'retention-limit';
  await setup(team);
  const expired = `WITH RECURSIVE fixture(n) AS (
    VALUES(1) UNION ALL SELECT n+1 FROM fixture WHERE n<501
  )`;
  await db.batch([
    db
      .prepare(
        `${expired}
      INSERT INTO sessions(id_hash,login_id,last_used_at)
      SELECT ?1 || '-' || n,?1,CASE n WHEN 501 THEN ?2 ELSE ?3 END FROM fixture ORDER BY n`,
      )
      .bind(team, iso(sessionEnd - 2), iso(sessionEnd - 1)),
    db
      .prepare(
        `${expired}
      INSERT INTO team_invites(token_hash,team_id,expires_at)
      SELECT ?1 || '-' || n,?1,CASE n WHEN 501 THEN ?2 ELSE ?3 END FROM fixture ORDER BY n`,
      )
      .bind(team, tick - 2, tick - 1),
    db
      .prepare(
        `${expired}
      INSERT INTO event_notifications(team_id,event_id,kind,source_key,created_at)
      SELECT ?1,?1,'event_created',n,CASE n WHEN 501 THEN ?2 ELSE ?3 END FROM fixture ORDER BY n`,
      )
      .bind(team, notificationEnd - 2, notificationEnd - 1),
  ]);

  await runCron();
  expect(await remaining(team)).toEqual([
    'invite:500',
    'notification:500',
    'session:500',
  ]);
  await runCron(tick + 15 * 60_000);
  expect(await remaining(team)).toEqual([]);
  await runCron(tick + 30 * 60_000);
  expect(await remaining(team)).toEqual([]);
});

it('finishes retention and reports a failed deadline scan', async () => {
  const team = 'retention-scan-error';
  await setup(team);
  await insert(team, 'old', sessionEnd - 1, tick - 1, notificationEnd - 1);
  await db.batch([
    db
      .prepare(
        'UPDATE events SET event_date=?,response_deadline=?,lunch_enabled=0 WHERE id=?',
      )
      .bind('2040-02-01', iso(tick), team),
    db.prepare(
      `CREATE TRIGGER reject_deadline_notice BEFORE INSERT ON event_notifications
       WHEN NEW.event_id='retention-scan-error' AND NEW.kind='deadline_reached'
       BEGIN SELECT RAISE(ABORT,'fixture deadline scan failed'); END`,
    ),
  ]);

  try {
    await expect(runCron()).rejects.toThrow(
      /^Scheduled task failed \([a-f0-9-]{36}\)$/,
    );
    expect(await remaining(team)).toEqual([]);
  } finally {
    await db.prepare('DROP TRIGGER reject_deadline_notice').run();
  }
});

it('reports failed retention, rolls back its deletes, and still generates deadline notices', async () => {
  const team = 'retention-delete-error';
  await setup(team);
  await insert(team, 'old', sessionEnd - 1, tick - 1, notificationEnd - 1);
  await db.batch([
    db
      .prepare(
        'UPDATE events SET event_date=?,response_deadline=?,lunch_enabled=0 WHERE id=?',
      )
      .bind('2040-02-01', iso(tick), team),
    db.prepare(
      `CREATE TRIGGER reject_expired_invite BEFORE DELETE ON team_invites
       WHEN OLD.team_id='retention-delete-error'
       BEGIN SELECT RAISE(ABORT,'fixture retention failed'); END`,
    ),
  ]);

  try {
    await expect(runCron()).rejects.toThrow(
      /^Scheduled task failed \([a-f0-9-]{36}\)$/,
    );
    expect(await remaining(team)).toEqual([
      'invite:old',
      `notification:${tick}`,
      'notification:old',
      'session:old',
    ]);
  } finally {
    await db.prepare('DROP TRIGGER reject_expired_invite').run();
  }
});
