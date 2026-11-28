import { z } from 'zod';
import { type Ctx, failure, success } from '../security/http';
import {
  clearFailureAfterWrite,
  lockedUntil,
  recordFailure,
} from '../security/failure-limit';
import {
  type Credential,
  loginNamePattern,
  matchesPassword,
  normalizeLoginName,
} from '../security/password';
import {
  cookieValue,
  digest,
  newSession,
  type Role,
} from '../security/session';

const input = z.strictObject({
  loginName: z
    .string()
    .max(320)
    .transform(normalizeLoginName)
    .pipe(z.string().regex(loginNamePattern)),
  password: z.string().min(1).max(1024),
});
type Login = Credential & { id: string; team_id: string; role: Role };

export function rateLimited(c: Ctx, seconds: number) {
  c.header('Retry-After', String(Math.max(1, Math.ceil(seconds))));
  return failure(c, 'RATE_LIMITED');
}

export function loginHandler(
  clock: () => number,
  getIP: (request: Request) => string | null,
) {
  return async (c: Ctx) => {
    const ip = getIP(c.req.raw);
    if (!ip) throw new Error('Missing trusted IP');
    const parsed = input.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return failure(c, 'INVALID_REQUEST');
    const { loginName, password } = parsed.data;
    const db = c.env.DB;
    const key = await digest(JSON.stringify(['login', loginName, ip]));
    const earlyLock = await lockedUntil(db, key, clock());
    if (earlyLock !== null) return rateLimited(c, (earlyLock - clock()) / 1000);
    const login = await db
      .prepare(
        'SELECT id,team_id,role,password_hash,salt,iterations FROM team_logins WHERE login_name=?',
      )
      .bind(loginName)
      .first<Login>();
    if (!(await matchesPassword(password, login)) || !login) {
      const now = clock();
      const lock = await recordFailure(db, key, now);
      return lock === null
        ? failure(c, 'INVALID_CREDENTIALS')
        : rateLimited(c, (lock - now) / 1000);
    }

    const session = await newSession();
    const now = clock();
    const [inserted] = await db.batch([
      db
        .prepare(
          `INSERT INTO sessions(id_hash,login_id,last_used_at)
        SELECT ?,id,? FROM team_logins WHERE id=? AND team_id=? AND role=? AND login_name=?
          AND password_hash=? AND salt=? AND iterations=?
          AND NOT EXISTS (SELECT 1 FROM auth_failures WHERE key=? AND failures=5 AND expires_at>?)`,
        )
        .bind(
          session.idHash,
          new Date(now).toISOString(),
          login.id,
          login.team_id,
          login.role,
          loginName,
          login.password_hash,
          login.salt,
          login.iterations,
          key,
          now,
        ),
      clearFailureAfterWrite(db, key),
    ]);
    if (inserted.meta.changes !== 1) {
      const lock = await lockedUntil(db, key, now);
      return lock === null
        ? failure(c, 'INVALID_CREDENTIALS')
        : rateLimited(c, (lock - now) / 1000);
    }
    c.header('Set-Cookie', cookieValue(session.token));
    return success(c, { teamId: login.team_id, role: login.role });
  };
}

export function trustedClientIP(request: Request): string | null {
  if (typeof request.cf?.colo !== 'string') return null;
  const value = request.headers.get('CF-Connecting-IP');
  if (!value) return null;
  if (
    /^\d{1,3}(\.\d{1,3}){3}$/.test(value) &&
    value.split('.').every((part) => Number(part) <= 255)
  )
    return value.split('.').map(Number).join('.');
  if (!value.includes(':') || !/^[\da-f:.]+$/i.test(value)) return null;
  try {
    return new URL(`https://[${value}]/`).hostname;
  } catch {
    return null;
  }
}
