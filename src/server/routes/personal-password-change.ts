import { z } from 'zod';
import {
  currentPasswordInput,
  personalPassword,
} from '../../shared/personal-password';
import { lockedUntil, recordFailure } from '../security/failure-limit';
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
  newPassword: personalPassword,
});

export const personalPasswordChange =
  (clock: () => number) => async (c: Ctx) => {
    const actor = c.get('principal');
    const accountId = actor.accountId;
    if (!accountId) return failure(c, 'FORBIDDEN');
    const parsed = input.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return failure(c, 'INVALID_REQUEST');

    const db = c.env.DB;
    const key = await digest(
      JSON.stringify(['personal-password-change', accountId]),
    );
    const locked = await lockedUntil(db, key, clock());
    if (locked !== null) return rateLimited(c, (locked - clock()) / 1000);
    const credential = await db
      .prepare(
        'SELECT password_hash,salt,iterations FROM personal_accounts WHERE id=?',
      )
      .bind(accountId)
      .first<Credential>();
    if (!credential) return failure(c, 'UNAUTHORIZED');
    if (!(await matchesPassword(parsed.data.currentPassword, credential))) {
      const now = clock();
      const lock = await recordFailure(
        db,
        key,
        now,
        sessionBindings(actor, now),
      );
      if (lock === 'unauthorized') return failure(c, 'UNAUTHORIZED');
      return lock === null
        ? failure(c, 'FORBIDDEN')
        : rateLimited(c, (lock - now) / 1000);
    }

    if (parsed.data.currentPassword === parsed.data.newPassword)
      return failure(c, 'INVALID_REQUEST');
    const proposed = await createCredential(parsed.data.newPassword);
    const now = clock();
    const identity = sessionBindings(actor, now);
    const receipt = crypto.randomUUID();
    const audited = 'EXISTS (SELECT 1 FROM audit_logs WHERE id=?)';
    const [write] = await db.batch([
      db
        .prepare(
          `UPDATE personal_accounts SET password_hash=?,salt=?,iterations=?
       WHERE id=? AND password_hash=? AND salt=? AND iterations=? AND ${currentSession}
       AND NOT EXISTS (SELECT 1 FROM auth_failures WHERE key=? AND failures=5 AND expires_at>?)`,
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
    if (write.meta.changes !== 1) {
      const active = await db
        .prepare(`SELECT ${currentSession} AS active`)
        .bind(...identity)
        .first('active');
      if (!active) return failure(c, 'UNAUTHORIZED');
      const lock = await lockedUntil(db, key, now);
      return lock === null
        ? failure(c, 'VERSION_CONFLICT')
        : rateLimited(c, (lock - now) / 1000);
    }
    return success(c, { changed: true });
  };
