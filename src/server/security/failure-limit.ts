export const failureWindow = 15 * 60_000;
const capacity = 100_000;
export const failureCapacityAvailable = `(
  EXISTS (SELECT 1 FROM auth_failures WHERE key=?)
  OR EXISTS (SELECT 1 FROM auth_failures WHERE expires_at<=?)
  OR (SELECT count(*) FROM auth_failures)<${capacity}
)`;

export async function lockedUntil(db: D1Database, key: string, now: number) {
  return db
    .prepare(
      'SELECT expires_at FROM auth_failures WHERE key=? AND failures=5 AND expires_at>?',
    )
    .bind(key, now)
    .first<number>('expires_at');
}

import { currentSession, type sessionBindings } from './session';

export class FailureCounterUnavailable extends Error {}

export function recordFailure(
  db: D1Database,
  key: string,
  now: number,
): Promise<number | null>;
export function recordFailure(
  db: D1Database,
  key: string,
  now: number,
  identity: ReturnType<typeof sessionBindings>,
): Promise<number | null | 'unauthorized'>;
export async function recordFailure(
  db: D1Database,
  key: string,
  now: number,
  identity?: ReturnType<typeof sessionBindings>,
) {
  const sessionGuard = identity ? currentSession : '1';
  const [, inserted, active] = await db.batch<{
    failures: number;
    expires_at: number;
    active: number;
  }>([
    db
      .prepare(
        'DELETE FROM auth_failures WHERE key IN (SELECT key FROM auth_failures WHERE expires_at<=? ORDER BY expires_at LIMIT 100)',
      )
      .bind(now),
    db
      .prepare(
        `WITH limits AS (SELECT ?1 AS key, ?2 AS new_expiry, ?3 AS now)
      INSERT INTO auth_failures(key, failures, expires_at)
      SELECT key,1,new_expiry FROM limits WHERE (${sessionGuard})
      AND (EXISTS (SELECT 1 FROM auth_failures WHERE key=?1) OR (SELECT count(*) FROM auth_failures)<${capacity})
      ON CONFLICT(key) DO UPDATE SET
        failures=CASE WHEN expires_at<=?3 THEN 1 ELSE failures+1 END,
        expires_at=CASE WHEN expires_at<=?3 OR failures=4 THEN ?2 ELSE expires_at END
      WHERE failures<5 OR expires_at<=?3
      RETURNING failures,expires_at`,
      )
      .bind(key, now + failureWindow, now, ...(identity ?? [])),
    db.prepare(`SELECT ${sessionGuard} AS active`).bind(...(identity ?? [])),
  ]);
  if (!active.results[0]?.active) return 'unauthorized';
  const row = inserted.results[0];
  if (row) return row.failures === 5 ? row.expires_at : null;
  const lock = await lockedUntil(db, key, now);
  if (lock === null)
    throw new FailureCounterUnavailable('Failure counter unavailable');
  return lock;
}

export const clearFailureAfterWrite = (db: D1Database, key: string) =>
  db.prepare('DELETE FROM auth_failures WHERE key=? AND changes()=1').bind(key);
