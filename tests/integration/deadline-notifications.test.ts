import { env } from 'cloudflare:workers';
import { createScheduledController } from 'cloudflare:test';
import { beforeAll, expect, it, vi } from 'vitest';
import worker, { createApp } from '../../src/server/index';
import { digest } from '../../src/server/security/session';
import {
  deadlineNotificationSql,
  scanDeadlineNotifications,
} from '../../src/server/services/deadline-notifications';
import { migrate } from './fixtures';

const day = 86_400_000;
const end = Date.parse('2026-12-10T00:00:00Z');
const at = new Date(end).toISOString();
const db = env.DB;

beforeAll(async () => {
  await migrate(db);
});

async function fixture(team: string) {
  await db
    .prepare('INSERT INTO teams(id,name) VALUES (?,?)')
    .bind(team, team)
    .run();
  const tokens = {
    admin: await digest(`${team}-a`),
    general: await digest(`${team}-b`),
  };
  for (const role of ['admin', 'general'] as const) {
    const id = `${team}-${role}`;
    await db
      .prepare(
        `INSERT INTO team_logins(id,team_id,role,login_name,password_hash,salt,iterations)
      VALUES (?,?,?,?,'fixture','fixture',100000)`,
      )
      .bind(id, team, role, id)
      .run();
    await db
      .prepare(
        'INSERT INTO sessions(id_hash,login_id,last_used_at) VALUES (?,?,?)',
      )
      .bind(await digest(tokens[role]), id, at)
      .run();
  }
  const members = ['unanswered', 'present', 'absent', 'excluded'] as const;
  await db.batch(
    members.map((member) =>
      db
        .prepare(
          `INSERT INTO members(id,team_id,last_name,first_name,grade,status)
      VALUES (?,?,'Private fixture','Member',1,?)`,
        )
        .bind(
          `${team}-${member}`,
          team,
          member === 'unanswered' ? 'inactive' : 'active',
        ),
    ),
  );
  const event = async (
    label: string,
    {
      deadline = null,
      date = '2026-12-10',
      endTime = '09:00',
      lunch = 1,
      ride = 1,
      status = 'scheduled',
      deleted = null,
      attendees = true,
    }: {
      deadline?: string | null;
      date?: string;
      endTime?: string | null;
      lunch?: 0 | 1;
      ride?: 0 | 1;
      status?: 'scheduled' | 'cancelled';
      deleted?: string | null;
      attendees?: boolean;
    } = {},
  ) => {
    const id = `${team}-${label}`;
    await db.batch([
      db
        .prepare(
          `INSERT INTO events(id,team_id,title,event_type,event_date,end_time,response_deadline,lunch_enabled,carpool_enabled,status,deleted_at)
        VALUES (?,?,?,'practice',?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          team,
          label,
          date,
          endTime,
          deadline,
          lunch,
          ride,
          status,
          deleted,
        ),
      ...(!attendees
        ? []
        : members.map((member) =>
            db
              .prepare(
                `INSERT INTO event_participants(team_id,event_id,member_id,attendance,excluded_at)
        VALUES (?,?,?,?,?)`,
              )
              .bind(
                team,
                id,
                `${team}-${member}`,
                member === 'excluded' ? 'unanswered' : member,
                member === 'excluded' ? at : null,
              ),
          )),
    ]);
    return id;
  };
  const notices = async () =>
    (
      await db
        .prepare(
          `SELECT event_id AS eventId,kind,source_key AS sourceKey,created_at AS createdAt,deadline_at AS deadline
    FROM event_notifications WHERE team_id=? ORDER BY event_id,kind`,
        )
        .bind(team)
        .all<{
          eventId: string;
          kind: string;
          sourceKey: string;
          createdAt: number;
          deadline: number;
        }>()
    ).results;
  const feed = async (now: number, role?: keyof typeof tokens) => {
    const app = createApp({ now: () => now, ip: () => '192.0.2.30' });
    return app.request(
      'https://schedule.test/api/notifications',
      {
        headers: role ? { Cookie: `__Host-musasabi=${tokens[role]}` } : {},
      },
      { DB: db, API_RATE_LIMITER: { limit: async () => ({ success: true }) } },
    );
  };
  return { event, notices, feed };
}

it('dispatches a real Workers scheduled controller only for the notification trigger', async () => {
  const s = await fixture('handler');
  await s.event('scheduled', { deadline: at });
  const trigger = { scheduledTime: end - 15 * 60_000 };
  await worker.scheduled(
    createScheduledController({ ...trigger, cron: '0 3 * * *' }),
    env,
  );
  expect(await s.notices()).toHaveLength(0);
  await worker.scheduled(
    createScheduledController({ ...trigger, cron: '*/15 * * * *' }),
    env,
  );
  expect((await s.notices()).map(({ kind }) => kind)).toEqual([
    'attendance_due',
  ]);
});

it('logs a safe diagnostic and rejects a failed notification tick without the SQL error', async () => {
  const s = await fixture('failure');
  await s.event('scheduled', { deadline: at });
  await db
    .prepare(
      "CREATE TRIGGER fail_test_notification BEFORE INSERT ON event_notifications BEGIN SELECT RAISE(ABORT, 'fixture private SQL parameter'); END",
    )
    .run();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const failure: unknown = await worker
      .scheduled(
        createScheduledController({
          scheduledTime: end - 15 * 60_000,
          cron: '*/15 * * * *',
        }),
        env,
      )
      .catch((error: unknown) => error);
    expect(log).toHaveBeenCalledOnce();
    const record: unknown = log.mock.calls[0][0];
    expect(record).toEqual({
      code: 'INTERNAL_ERROR',
      source: 'scheduled',
      task: 'deadline-notifications',
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      errorType: 'Error',
    });
    const correlationId = (record as { correlationId: string }).correlationId;
    expect(failure).toBeInstanceOf(Error);
    expect(failure).toHaveProperty(
      'message',
      `Scheduled task failed (${correlationId})`,
    );
    expect(failure).not.toHaveProperty('cause');
    expect((failure as Error).stack).not.toContain(
      'fixture private SQL parameter',
    );
    expect(await s.notices()).toEqual([]);
  } finally {
    log.mockRestore();
    await db.prepare('DROP TRIGGER fail_test_notification').run();
  }
});

it('deduplicates exact-time reminders and closing notices across overlapping ticks', async () => {
  const s = await fixture('boundary');
  const deadline = Date.parse('2026-12-09T03:00:00.250Z');
  const id = await s.event('explicit', {
    deadline: new Date(deadline).toISOString(),
  });
  await scanDeadlineNotifications(db, deadline - day - 1);
  expect(await s.notices()).toEqual([]);
  await Promise.all([
    scanDeadlineNotifications(db, deadline - day),
    scanDeadlineNotifications(db, deadline - day),
  ]);
  await scanDeadlineNotifications(db, deadline - 1);
  expect((await s.notices()).map(({ kind }) => kind)).toEqual([
    'attendance_due',
  ]);
  await scanDeadlineNotifications(db, deadline);
  await scanDeadlineNotifications(db, deadline + 15 * 60_000);
  const rows = await s.notices();
  expect(
    rows.map(({ eventId, kind, deadline: cutoff, createdAt }) => [
      eventId,
      kind,
      cutoff,
      createdAt,
    ]),
  ).toEqual([
    [id, 'attendance_due', deadline, deadline - day],
    [id, 'deadline_reached', deadline, deadline],
    [id, 'lunch_confirmed', deadline, deadline],
  ]);
});

it('catches up using the earliest deadline or JST event end, and ignores old, invalid, disabled and removed candidates', async () => {
  const s = await fixture('catchup');
  await s.event('a-ended', {
    deadline: '2026-12-20T12:00:00Z',
    attendees: false,
  });
  await s.event('b-no-lunch', { lunch: 0 });
  await s.event('c-cancelled', { status: 'cancelled' });
  await s.event('d-deleted', { deleted: at });
  await s.event('e-old', { date: '2026-12-09' });
  await s.event('f-invalid-end', { endTime: '25:00' });
  await s.event('g-no-ride', { date: '2026-12-11', ride: 0 });
  const defaultEnd = Date.parse('2026-12-10T14:59:59Z');
  await s.event('h-default-end', { endTime: null });
  await scanDeadlineNotifications(db, end + 15 * 60_000);
  const rows = await s.notices();
  expect(
    rows.map(({ eventId, kind, deadline }) => [eventId, kind, deadline]),
  ).toEqual([
    ['catchup-a-ended', 'deadline_reached', end],
    ['catchup-a-ended', 'lunch_confirmed', end],
    ['catchup-b-no-lunch', 'deadline_reached', end],
    ['catchup-g-no-ride', 'attendance_due', end + day],
    ['catchup-h-default-end', 'attendance_due', defaultEnd],
  ]);
});

it('searches the active event date index without visiting the whole history', async () => {
  const s = await fixture('history');
  await s.event('recent');
  await db
    .prepare(
      `WITH RECURSIVE history(n) AS (
         VALUES (1) UNION ALL SELECT n+1 FROM history WHERE n<2000
       )
       INSERT INTO events(id,team_id,title,event_type,event_date)
       SELECT 'history-event-' || n,'history','Historical fixture','practice','2020-01-01'
       FROM history`,
    )
    .run();
  const { results } = await db
    .prepare(`EXPLAIN QUERY PLAN ${deadlineNotificationSql}`)
    .bind(end, day)
    .all<{ detail: string }>();
  expect(results.map(({ detail }) => detail)).toContainEqual(
    expect.stringMatching(/SEARCH e USING INDEX .* \(event_date>\?\)/),
  );
  await scanDeadlineNotifications(db, end);
  expect((await s.notices()).map(({ eventId }) => eventId)).toEqual([
    'history-recent',
    'history-recent',
  ]);
});

it('preserves exact cutoff boundaries for stored dates SQLite normalizes and far-future events', async () => {
  const s = await fixture('range');
  const normalizedEnd = Date.parse('2027-03-03T14:59:00Z');
  const tick = normalizedEnd + day;
  await s.event('normalized', {
    date: '2027-02-31',
    endTime: '23:59',
    lunch: 0,
  });
  await s.event('stale', { date: '2027-02-31', endTime: '23:58' });
  await s.event('far-future', {
    date: '2028-01-01',
    deadline: new Date(tick + day).toISOString(),
  });
  await scanDeadlineNotifications(db, tick);
  expect(
    (await s.notices()).map(({ eventId, kind, deadline }) => [
      eventId,
      kind,
      deadline,
    ]),
  ).toEqual([
    ['range-far-future', 'attendance_due', tick + day],
    ['range-normalized', 'deadline_reached', normalizedEnd],
  ]);
});

type FeedEntry = {
  kind: string;
  eventId: string;
  title: string;
  createdAt: string;
  count: number | null;
};
async function entries(response: Response): Promise<FeedEntry[]> {
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return (await response.json<{ data: { entries: FeedEntry[] } }>()).data
    .entries;
}

it('requires a team session, scopes closed notifications to admins and drops reminders once they are obsolete', async () => {
  const s = await fixture('feed');
  const foreign = await fixture('foreign');
  const now = end - 60_000;
  const id = await s.event('active');
  const rescheduled = await s.event('rescheduled');
  const disabled = await s.event('ride-disabled-later');
  const cancelled = await s.event('cancelled-later');
  const deleted = await s.event('deleted-later');
  await s.event('already-closed', {
    deadline: new Date(now - 60_000).toISOString(),
    attendees: false,
  });
  await foreign.event('another-team');
  // An existing reminder no longer applies when an omitted ride defaults to no ride.
  await db.batch([
    db
      .prepare(
        "UPDATE event_participants SET attendance_detail='late' WHERE event_id=? AND member_id='feed-present'",
      )
      .bind(id),
    db
      .prepare(
        "INSERT INTO event_notifications(team_id,event_id,kind,source_key,created_at,deadline_at) VALUES ('feed',?,'carpool_due',?,?,?)",
      )
      .bind(id, String(end), now, end),
  ]);
  await scanDeadlineNotifications(db, now);
  expect((await s.feed(now)).status).toBe(401);
  const admin = await entries(await s.feed(now, 'admin'));
  const general = await entries(await s.feed(now, 'general'));
  expect(
    general
      .filter(({ eventId }) => eventId === id)
      .map(({ kind, count }) => [kind, count]),
  ).toEqual([['attendance_due', 1]]);
  expect(
    admin.filter(({ count }) => count === null).map(({ kind }) => kind),
  ).toEqual(['deadline_reached', 'lunch_confirmed']);
  expect(general.every(({ kind }) => kind === 'attendance_due')).toBe(true);
  expect(admin.every(({ eventId }) => eventId.startsWith('feed-'))).toBe(true);
  expect(Object.keys(general[0]).sort()).toEqual([
    'count',
    'createdAt',
    'eventId',
    'kind',
    'title',
  ]);
  expect(general[0].createdAt).toBe(new Date(now).toISOString());
  await db.batch([
    db
      .prepare(
        "UPDATE event_participants SET attendance='absent' WHERE event_id=? AND member_id='feed-unanswered'",
      )
      .bind(id),
    db
      .prepare("UPDATE events SET end_time='10:00' WHERE id=?")
      .bind(rescheduled),
    db.prepare('UPDATE events SET carpool_enabled=0 WHERE id=?').bind(disabled),
    db
      .prepare("UPDATE events SET status='cancelled' WHERE id=?")
      .bind(cancelled),
    db.prepare('UPDATE events SET deleted_at=? WHERE id=?').bind(at, deleted),
  ]);
  expect(
    (await entries(await s.feed(now, 'general'))).map(({ eventId, kind }) => [
      eventId,
      kind,
    ]),
  ).toEqual([[disabled, 'attendance_due']]);
  expect(await entries(await s.feed(end, 'general'))).toEqual([]);
});

it('keeps actionable reminders ahead of newer activity and caps the feed at 30 within seven days', async () => {
  const s = await fixture('bounded');
  const now = end - 60_000;
  const active = await s.event('active');
  const historical = await s.event('past', {
    date: '2026-12-01',
    attendees: false,
  });
  await scanDeadlineNotifications(db, now - 15 * 60_000);
  const add = (source: string, createdAt: number) =>
    db
      .prepare(
        `INSERT INTO event_notifications(team_id,event_id,kind,source_key,created_at)
    VALUES ('bounded',?,'event_created',?,?)`,
      )
      .bind(historical, source, createdAt);
  await db.batch([
    ...Array.from({ length: 32 }, (_, i) =>
      add(`activity-${i}`, now - 1000 - i),
    ),
    add('obsolete', now - 7 * day - 1),
  ]);
  const result = await entries(await s.feed(now, 'general'));
  expect(result).toHaveLength(30);
  expect(
    result.slice(0, 1).map(({ eventId, kind }) => [eventId, kind]),
  ).toEqual([[active, 'attendance_due']]);
  expect(
    result
      .slice(1)
      .every(
        ({ eventId, kind }) =>
          eventId === historical && kind === 'event_created',
      ),
  ).toBe(true);
  expect(result.at(-1)?.createdAt).toBe(new Date(now - 1028).toISOString());
  expect(await entries(await s.feed(now + 7 * day, 'general'))).toEqual([]);
});
