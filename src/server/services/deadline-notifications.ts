import type { z } from 'zod';
import {
  notificationFeedCutoff,
  type notificationFeed,
} from '../../shared/notifications';
import { eventDeadline } from '../security/answer-policy';
import type { Role } from '../security/session';

const day = 86_400_000;
const participants =
  'p.team_id=e.team_id AND p.event_id=e.id AND p.excluded_at IS NULL';
const unanswered = "p.attendance='unanswered'";
const pending = (reason: string, select: '1' | 'count(*)') =>
  `(SELECT ${select} FROM event_participants p WHERE ${participants} AND ${reason})`;

type Entry = z.infer<typeof notificationFeed>['entries'][number];

export const deadlineNotificationSql = `WITH events_with_cutoff AS (
       SELECT e.id,e.team_id,e.lunch_enabled,${eventDeadline} AS cutoff
       FROM events e
       WHERE e.status='scheduled' AND e.deleted_at IS NULL
         AND e.event_date >= coalesce(date(?1/1000.0,'unixepoch','+09:00','-5 days'),'')
     ), kinds(kind) AS (VALUES ('attendance_due'),('deadline_reached'),('lunch_confirmed'))
     INSERT INTO event_notifications(team_id,event_id,kind,source_key,created_at,deadline_at)
     SELECT e.team_id,e.id,k.kind,CAST(e.cutoff AS TEXT),?1,e.cutoff
     FROM events_with_cutoff e CROSS JOIN kinds k
     WHERE e.cutoff BETWEEN ?1-?2 AND ?1+?2
       AND CASE k.kind
         WHEN 'attendance_due' THEN e.cutoff>?1 AND EXISTS ${pending(unanswered, '1')}
         WHEN 'deadline_reached' THEN e.cutoff<=?1
         WHEN 'lunch_confirmed' THEN e.cutoff<=?1 AND e.lunch_enabled=1
       END
     ON CONFLICT(team_id,event_id,kind,source_key) DO NOTHING`;

export async function scanDeadlineNotifications(
  db: D1Database,
  scheduledTime: number,
) {
  await db.prepare(deadlineNotificationSql).bind(scheduledTime, day).run();
}

export async function getNotificationFeed(
  db: D1Database,
  team: string,
  role: Role,
  now: number,
) {
  const { results } = await db
    .prepare(
      `WITH visible AS (
       SELECT n.kind,e.id AS eventId,e.title,n.created_at AS createdAt,n.source_key AS sourceKey,
         CASE n.kind
           WHEN 'attendance_due' THEN ${pending(unanswered, 'count(*)')}
           ELSE NULL
         END AS count
       FROM event_notifications n JOIN events e ON e.team_id=n.team_id AND e.id=n.event_id
       WHERE n.team_id=?1 AND n.created_at BETWEEN ?2 AND ?3 AND e.deleted_at IS NULL
         AND (?4 OR n.kind NOT IN ('deadline_reached','lunch_confirmed'))
         AND n.kind <> 'carpool_due'
         AND (n.kind <> 'attendance_due' OR (
           e.status='scheduled' AND n.deadline_at>?3 AND n.deadline_at=(${eventDeadline})
         ))
     )
     SELECT kind,eventId,title,createdAt,count FROM visible
     WHERE count IS NULL OR count>0
     ORDER BY count IS NOT NULL DESC,createdAt DESC,eventId,kind,sourceKey LIMIT 30`,
    )
    .bind(team, notificationFeedCutoff(now), now, Number(role === 'admin'))
    .all<Omit<Entry, 'createdAt'> & { createdAt: number }>();
  return {
    entries: results.map((entry) => ({
      ...entry,
      createdAt: new Date(entry.createdAt).toISOString(),
    })),
  };
}
