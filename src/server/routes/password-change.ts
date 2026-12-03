import { z } from 'zod';
import { lockedUntil, recordFailure } from '../security/failure-limit';
import { type Ctx, failure, success } from '../security/http';
import {
  createCredential,
  matchesPassword,
  type Credential,
} from '../security/password';
import { operatorName } from '../security/answer-policy';
import {
  cookieValue,
  currentSession,
  digest,
  newSession,
  sessionBindings,
  tokenFrom,
} from '../security/session';
import { rateLimited } from './login';

const input = z.strictObject({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z
    .string()
    .min(1)
    .max(1024)
    .refine((s) => [...s].length >= 10),
});
type Identity = Credential & { id: string; role: 'admin' | 'general' };

export const passwordChange = (clock: () => number) => async (c: Ctx) => {
  const actor = c.get('principal');
  if (actor.role !== 'admin' || actor.accountId) return failure(c, 'FORBIDDEN');
  const role = c.req.param('role');
  if (role !== 'admin' && role !== 'general') return failure(c, 'NOT_FOUND');
  const body = input.safeParse(await c.req.json().catch(() => null));
  const name = operatorName(c.req.header('X-Operator-Name'));
  if (!body.success || name === undefined) return failure(c, 'INVALID_REQUEST');
  const key = await digest(
    JSON.stringify(['password-change-reauth', actor.teamId, actor.loginId]),
  );
  const db = c.env.DB;
  const locked = await lockedUntil(db, key, clock());
  if (locked !== null) return rateLimited(c, (locked - clock()) / 1000);
  const rows = await db
    .prepare(
      'SELECT id,role,password_hash,salt,iterations FROM team_logins WHERE team_id=?',
    )
    .bind(actor.teamId)
    .all<Identity>();
  const admin = rows.results.find((row) => row.id === actor.loginId) ?? null;
  const target = rows.results.find((row) => row.role === role);
  if (!admin || !target) return failure(c, 'NOT_FOUND');
  if (!(await matchesPassword(body.data.currentPassword, admin))) {
    const now = clock();
    const lock = await recordFailure(db, key, now, sessionBindings(actor, now));
    if (lock === 'unauthorized') return failure(c, 'UNAUTHORIZED');
    return lock === null
      ? failure(c, 'FORBIDDEN')
      : rateLimited(c, (lock - now) / 1000);
  }
  const proposed = await createCredential(body.data.newPassword);
  const self = target.id === actor.loginId;
  const replacement = self ? await newSession() : null;
  const now = clock(),
    at = new Date(now).toISOString(),
    receipt = crypto.randomUUID();
  const identity = sessionBindings(actor, now);
  const guarded = 'EXISTS (SELECT 1 FROM audit_logs WHERE id=?)';
  const [write] = await db.batch([
    db
      .prepare(
        `UPDATE team_logins SET password_hash=?,salt=?,iterations=? WHERE id=? AND team_id=? AND role=?
      AND password_hash=? AND salt=? AND iterations=? AND ${currentSession}
      AND EXISTS (SELECT 1 FROM team_logins WHERE id=? AND password_hash=? AND salt=? AND iterations=?)
      AND NOT EXISTS (SELECT 1 FROM auth_failures WHERE key=? AND failures=5 AND expires_at>?)`,
      )
      .bind(
        proposed.passwordHash,
        proposed.salt,
        proposed.iterations,
        target.id,
        actor.teamId,
        role,
        target.password_hash,
        target.salt,
        target.iterations,
        ...identity,
        admin.id,
        admin.password_hash,
        admin.salt,
        admin.iterations,
        key,
        now,
      ),
    db
      .prepare(
        `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,created_at)
      SELECT ?,?,?,?,'password_change','team_login',?,? WHERE changes()=1`,
      )
      .bind(
        receipt,
        actor.teamId,
        actor.loginId,
        name ?? '（未設定）',
        target.id,
        at,
      ),
    db
      .prepare(
        `DELETE FROM sessions WHERE login_id=? AND account_id IS NULL AND ${guarded}`,
      )
      .bind(target.id, receipt),
    db
      .prepare(
        `SELECT CASE WHEN ${guarded} AND EXISTS (SELECT 1 FROM sessions WHERE login_id=? AND account_id IS NULL) THEN json('invalid') END`,
      )
      .bind(receipt, target.id),
    ...(replacement
      ? [
          db
            .prepare(
              `INSERT INTO sessions(id_hash,login_id,last_used_at) SELECT ?,?,? WHERE ${guarded}`,
            )
            .bind(replacement.idHash, target.id, at, receipt),
          db
            .prepare(
              `SELECT CASE WHEN ${guarded} AND NOT EXISTS (SELECT 1 FROM sessions WHERE id_hash=? AND login_id=?) THEN json('invalid') END`,
            )
            .bind(receipt, replacement.idHash, target.id),
        ]
      : [
          db
            .prepare(
              `UPDATE sessions SET last_used_at=max(last_used_at,?) WHERE id_hash=? AND ${guarded}`,
            )
            .bind(at, actor.idHash, receipt),
        ]),
    db
      .prepare(`DELETE FROM auth_failures WHERE key=? AND ${guarded}`)
      .bind(key, receipt),
    db
      .prepare(
        `SELECT CASE WHEN NOT ${guarded} AND EXISTS (SELECT 1 FROM team_logins WHERE id=? AND salt=?) THEN json('invalid') END`,
      )
      .bind(receipt, target.id, proposed.salt),
  ]);
  if (write.meta.changes !== 1) {
    const active = await db
      .prepare(`SELECT ${currentSession} AS active`)
      .bind(...identity)
      .first('active');
    if (!active) return failure(c, 'UNAUTHORIZED');
    const latestLock = await lockedUntil(db, key, now);
    return latestLock === null
      ? failure(c, 'FORBIDDEN')
      : rateLimited(c, (latestLock - now) / 1000);
  }
  const token = replacement?.token ?? tokenFrom(c.req.raw);
  if (token) c.header('Set-Cookie', cookieValue(token));
  return success(c, { changed: true });
};
