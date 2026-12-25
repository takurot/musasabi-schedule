import { z } from 'zod';
import {
  currentPasswordInput,
  personalPassword,
} from '../../shared/personal-password';
import {
  failureCapacityAvailable,
  FailureCounterUnavailable,
  lockedUntil,
  recordFailure,
} from '../security/failure-limit';
import { type Ctx, failure, success } from '../security/http';
import {
  createCredential,
  matchesPassword,
  type Credential,
} from '../security/password';
import { currentSession, digest, sessionBindings } from '../security/session';
import { rateLimited } from './login';

const input = z.strictObject({
  currentPassword: currentPasswordInput,
  newPassword: personalPassword.refine((value) => !/[\r\n]/u.test(value)),
});

export const personalPasswordChange =
  (clock: () => number) => async (c: Ctx) => {
    const actor = c.get('principal');
    const accountId = actor.accountId;
    if (!accountId) return failure(c, 'FORBIDDEN');
    if (c.req.header('If-Match') !== `"${accountId}"`)
      return failure(c, 'VERSION_CONFLICT');
    const parsed = input.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return failure(c, 'INVALID_REQUEST');
    const { currentPassword, newPassword } = parsed.data;
    if (currentPassword === newPassword) return failure(c, 'INVALID_REQUEST');

    const db = c.env.DB;
    const key = await digest(
      JSON.stringify(['personal-password-change', accountId]),
    );
    const rateLimit = async (now: number) => {
      const lock = await lockedUntil(db, key, now);
      if (lock !== null) return rateLimited(c, (lock - now) / 1000);
      const available = await db
        .prepare(`SELECT ${failureCapacityAvailable} AS available`)
        .bind(key, now)
        .first('available');
      return available ? null : rateLimited(c, 60);
    };
    const blocked = await rateLimit(clock());
    if (blocked) return blocked;

    const stale = async (now: number) => {
      const active = await db
        .prepare(`SELECT ${currentSession} AS active`)
        .bind(...sessionBindings(actor, now))
        .first('active');
      return active ? rateLimit(now) : failure(c, 'UNAUTHORIZED');
    };
    const credential = await db
      .prepare(
        `SELECT password_hash,salt,iterations FROM personal_accounts WHERE id=? AND ${currentSession}`,
      )
      .bind(accountId, ...sessionBindings(actor, clock()))
      .first<Credential>();
    if (!credential) return failure(c, 'UNAUTHORIZED');
    if (!(await matchesPassword(currentPassword, credential))) {
      const now = clock();
      const lock = await recordFailure(
        db,
        key,
        now,
        sessionBindings(actor, now),
      ).catch((error: unknown) => {
        if (error instanceof FailureCounterUnavailable)
          return 'capacity' as const;
        throw error;
      });
      if (lock === 'capacity') return rateLimited(c, 60);
      if (lock === 'unauthorized') return failure(c, 'UNAUTHORIZED');
      return lock === null
        ? failure(c, 'FORBIDDEN', { reason: 'current_password' })
        : rateLimited(c, (lock - now) / 1000);
    }

    if (await matchesPassword(newPassword, credential))
      return (await stale(clock())) ?? failure(c, 'INVALID_REQUEST');
    const proposed = await createCredential(newPassword);
    const now = clock();
    const identity = sessionBindings(actor, now);
    const receipt = crypto.randomUUID();
    const audited = 'EXISTS (SELECT 1 FROM audit_logs WHERE id=?)';
    const [write] = await db.batch([
      db
        .prepare(
          `UPDATE personal_accounts SET password_hash=?,salt=?,iterations=?
       WHERE id=? AND password_hash=? AND salt=? AND iterations=? AND ${currentSession}
       AND NOT EXISTS (SELECT 1 FROM auth_failures WHERE key=? AND failures=5 AND expires_at>?)
       AND ${failureCapacityAvailable}`,
        )
        .bind(
          proposed.passwordHash,
          proposed.salt,
          proposed.iterations,
          accountId,
          credential.password_hash,
          credential.salt,
          credential.iterations,
          ...identity,
          key,
          now,
          key,
          now,
        ),
      db
        .prepare(
          `INSERT INTO audit_logs(id,team_id,login_id,operator_name,action,entity_type,entity_id,created_at)
       SELECT ?,?,?,?,'password_change','personal_account',?,? WHERE changes()=1`,
        )
        .bind(
          receipt,
          actor.teamId,
          actor.loginId,
          actor.loginName,
          accountId,
          new Date(now).toISOString(),
        ),
      db
        .prepare(`DELETE FROM sessions WHERE account_id=? AND ${audited}`)
        .bind(accountId, receipt),
      db
        .prepare(`DELETE FROM auth_failures WHERE key=? AND ${audited}`)
        .bind(key, receipt),
      db
        .prepare(
          `SELECT CASE WHEN EXISTS (SELECT 1 FROM personal_accounts WHERE id=? AND salt=?)
       AND (NOT ${audited} OR EXISTS (SELECT 1 FROM sessions WHERE account_id=?))
       THEN json('invalid') END`,
        )
        .bind(accountId, proposed.salt, receipt, accountId),
    ]);
    if (write.meta.changes !== 1)
      return (await stale(clock())) ?? failure(c, 'VERSION_CONFLICT');
    return success(c, { changed: true });
  };
