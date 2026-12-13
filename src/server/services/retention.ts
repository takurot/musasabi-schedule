import { notificationFeedCutoff } from '../../shared/notifications';
import { sessionCutoff } from '../security/session';

const batchSize = 500;

export async function pruneExpiredRows(db: D1Database, now: number) {
  await db.batch([
    db
      .prepare(
        `DELETE FROM sessions WHERE rowid IN (
           SELECT rowid FROM sessions WHERE last_used_at<=?
           ORDER BY last_used_at,rowid LIMIT ?
         )`,
      )
      .bind(sessionCutoff(now), batchSize),
    db
      .prepare(
        `DELETE FROM team_invites WHERE rowid IN (
           SELECT rowid FROM team_invites WHERE expires_at<=?
           ORDER BY expires_at,rowid LIMIT ?
         )`,
      )
      .bind(now, batchSize),
    db
      .prepare(
        `DELETE FROM event_notifications WHERE rowid IN (
           SELECT rowid FROM event_notifications WHERE created_at<?
           ORDER BY created_at,rowid LIMIT ?
         )`,
      )
      .bind(notificationFeedCutoff(now), batchSize),
  ]);
}
