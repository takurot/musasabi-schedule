import { digest } from './session';

const windowMs = 60 * 60_000;
const capacity = 10_000;
const attemptsPerWindow = { signup: 3, account: 5 } as const;

export async function reserveTeamCreation(
  db: D1Database,
  ip: string | null,
  scope: keyof typeof attemptsPerWindow,
  now: number,
): Promise<number | null> {
  if (!ip) throw new Error('Missing trusted IP');
  const key = await digest(JSON.stringify(['team-creation', scope, ip]));
  const limit = attemptsPerWindow[scope];
  const [, reservation] = await db.batch<{ attempts: number }>([
    db
      .prepare(
        `DELETE FROM team_creation_limits WHERE key IN (
          SELECT key FROM team_creation_limits WHERE expires_at<=? ORDER BY expires_at LIMIT 100
        )`,
      )
      .bind(now),
    db
      .prepare(
        `INSERT INTO team_creation_limits(key,attempts,expires_at)
         SELECT ?1,1,?2
         WHERE EXISTS (SELECT 1 FROM team_creation_limits WHERE key=?1)
           OR (SELECT count(*) FROM team_creation_limits)< ?3
         ON CONFLICT(key) DO UPDATE SET
           attempts=CASE WHEN expires_at<=?4 THEN 1 ELSE attempts+1 END,
           expires_at=CASE WHEN expires_at<=?4 THEN ?2 ELSE expires_at END
         WHERE expires_at<=?4 OR attempts<?5
         RETURNING attempts`,
      )
      .bind(key, now + windowMs, capacity, now, limit),
  ]);
  const entry = reservation.results[0];
  if (entry) {
    if (entry.attempts === limit)
      console.warn({ code: 'TEAM_CREATION_LIMIT_REACHED', scope });
    return null;
  }
  return (
    (await db
      .prepare(
        `SELECT coalesce(
          (SELECT expires_at FROM team_creation_limits WHERE key=?),
          (SELECT min(expires_at) FROM team_creation_limits)
        ) AS retryAt`,
      )
      .bind(key)
      .first<number>('retryAt')) ?? now + windowMs
  );
}
