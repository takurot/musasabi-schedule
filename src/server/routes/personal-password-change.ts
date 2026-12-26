import { z } from 'zod';
import {
  currentPasswordInput,
  personalPassword,
} from '../../shared/personal-password';
import {
  failureCapacityAvailable,
  FailureCounterUnavailable,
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

type WriteState = { active: number; lock: number | null; available: number };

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
    const activeLock =
      'SELECT expires_at FROM auth_failures WHERE key=? AND failures=5 AND expires_at>?';
    const readState = (now: number) =>
      db
        .prepare(
          `SELECT ${currentSession} AS active, (${activeLock}) AS lock,
       ${failureCapacityAvailable} AS available`,
        )
        .bind(...sessionBindings(actor, now), key, now, key, now);
    const rejected = (state: WriteState | null | undefined, now: number) => {
      if (!state?.active) return failure(c, 'UNAUTHORIZED');
      if (state.lock !== null) return rateLimited(c, (state.lock - now) / 1000);
      return state.available ? null : rateLimited(c, 60);
    };
    const checkedAt = clock();
    const blocked = rejected(
      await readState(checkedAt).first<WriteState>(),
      checkedAt,
    );
    if (blocked) return blocked;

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

    if (await matchesPassword(newPassword, credential)) {
      const now = clock();
      return (
        rejected(await readState(now).first<WriteState>(), now) ??
        failure(c, 'INVALID_REQUEST')
      );
    }
    const proposed = await createCredential(newPassword);
    const now = clock();
    const identity = sessionBindings(actor, now);
    const receipt = crypto.randomUUID();
    const audited = 'EXISTS (SELECT 1 FROM audit_logs WHERE id=?)';
    const [state, write] = await db.batch<WriteState>([
      readState(now),
      db
        .prepare(
          `UPDATE personal_accounts SET password_hash=?,salt=?,iterations=?
       WHERE id=? AND password_hash=? AND salt=? AND iterations=? AND ${currentSession}
       AND NOT EXISTS (${activeLock})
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
      return rejected(state.results[0], now) ?? failure(c, 'VERSION_CONFLICT');
    return success(c, { changed: true });
  };
